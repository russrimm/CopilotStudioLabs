import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { FEATURES, createGates, featureEnabled } from "../lib/access.js";
import { createAuth } from "../lib/require-auth.js";
import { installServerErrorMask, sendServerError, serverErrorHandler } from "../lib/server-errors.js";
import { adminEnvironmentUrl, getPendingDeviceCode, isValidEnvironmentId, recordDeviceCode, runForCaller } from "../lib/powerplatform.js";
import { OID_B, TENANT, principalHeaders } from "./fixtures/easy-auth.js";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

const SIGN_IN = { PORTAL_AUTH_DISABLED: "", PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT };
const json = (body) => ({ headers: { "content-type": "application/json" }, body });
const call = (portal, [method, path, body], headers = {}) => rawRequest(portal.base, path, { method, headers: { ...(body === undefined ? {} : json(body).headers), ...headers }, body });

const ADA = principalHeaders({ name: "Ada Example" }); // a signed-in person who is not an administrator
const ADMIN = principalHeaders({ upn: "root@example.test", name: "Root Admin", roles: ["Portal.Admin"] });

/** The administrator routes, by group. Method, path and (for a write) a body. */
const ADMIN_ROUTES = {
  provision: [
    ["GET", "/api/provision/resources"],
    ["GET", "/api/provision/resources/lab-01"],
    ["GET", "/api/provision/prerequisites"],
    ["POST", "/api/provision/deploy", { labs: ["lab-01"] }],
    ["GET", "/api/provision/progress/abc"],
    ["POST", "/api/provision/destroy", { baseName: "copilot-labs" }],
    ["GET", "/api/provision/status/copilot-labs"],
  ],
  keyvault: [
    ["GET", "/api/keyvault/status"],
    ["POST", "/api/keyvault/provision", { resourceGroup: "rg-x" }],
    ["POST", "/api/keyvault/sync", {}],
  ],
  "power platform": [
    ["GET", "/api/pp/auth/status"],
    ["POST", "/api/pp/auth/logout", {}],
    ["GET", "/api/pp/environments"],
    ["GET", "/api/pp/environments/abc-123"],
    ["POST", "/api/pp/environments", { displayName: "Lab env" }],
    ["DELETE", "/api/pp/environments/abc-123"],
    ["GET", "/api/pp/secure-score"],
    ["GET", "/api/pp/recommendations"],
    ["POST", "/api/pp/remediate", { recommendationId: "enable-dlp-enforcement" }],
    ["GET", "/api/pp/tenant-settings"],
  ],
  "approvals (settings, requests and decisions)": [
    ["GET", "/api/pp/approval-config"],
    ["POST", "/api/pp/approval-config", { method: "none" }],
    ["POST", "/api/pp/approval-requests", { displayName: "Lab env" }],
    ["GET", "/api/pp/approval-requests"],
    ["GET", "/api/pp/approval-requests/req-1"],
    ["POST", "/api/pp/approval-requests/req-1/approve", {}],
    ["POST", "/api/pp/approval-requests/req-1/reject", {}],
  ],
  "assistant connection (writes)": [
    ["POST", "/api/agent-chat/config", { tokenEndpoint: "https://example.test/token", agentName: "X" }],
    ["DELETE", "/api/agent-chat/config"],
  ],
};

describe("optional parts: the switches", () => {
  const cases = [
    // [description, env, authMode, bindHost, expected]
    ["unset on your own computer", {}, "bearer", "127.0.0.1", true],
    ["unset on localhost", {}, "bearer", "localhost", true],
    ["unset when deployed (reachable address)", {}, "bearer", "0.0.0.0", false],
    ["unset behind Container Apps sign-in, even on loopback", {}, "container-apps", "127.0.0.1", false],
    ["explicit true wins when deployed", { ENABLE_AZURE_DEPLOY: "true", ENABLE_GRAPH_EMAIL: "true" }, "container-apps", "0.0.0.0", true],
    ["explicit false wins on your own computer", { ENABLE_AZURE_DEPLOY: "false", ENABLE_GRAPH_EMAIL: "false" }, "bearer", "127.0.0.1", false],
    ["anything but the word true or false is ignored", { ENABLE_AZURE_DEPLOY: "1", ENABLE_GRAPH_EMAIL: "yes" }, "bearer", "0.0.0.0", false],
  ];
  for (const [description, env, authMode, bindHost, expected] of cases) {
    test(`${description}: ${expected ? "on" : "off"}`, () => {
      for (const name of Object.keys(FEATURES)) assert.equal(featureEnabled(name, { env, authMode, bindHost }), expected, name);
    });
  }

  test("the gates answer 404 for a switched-off route and 403 for a caller who is not an administrator", async () => {
    const auth = createAuth({ PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT, PORTAL_ADMIN_USERS: "root@example.test" });
    const gates = createGates({ auth, env: { ENABLE_AZURE_DEPLOY: "true" } });
    const app = express();
    app.use(auth.middleware());
    app.use("/off", gates.requireFeature("graphEmail"), (_req, res) => res.json({ ok: true }));
    app.use("/admin", gates.requireFeature("azureDeploy"), gates.requireAdmin, (_req, res) => res.json({ ok: true }));
    app.use("/write", gates.requireAdminToWrite, (_req, res) => res.json({ ok: true }));
    const server = await new Promise((done) => {
      const listening = app.listen(0, "127.0.0.1", () => done(listening));
    });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const off = await rawRequest(base, "/off", { headers: ADA });
      assert.equal(off.status, 404);
      assert.equal(off.json.code, "feature-off");
      assert.match(off.json.error, /not turned on/);
      assert.equal((await rawRequest(base, "/admin", { headers: ADA })).status, 403);
      assert.equal((await rawRequest(base, "/admin", { headers: principalHeaders({ upn: "root@example.test" }) })).status, 200);
      assert.equal((await rawRequest(base, "/write", { headers: ADA })).status, 200, "a read is open to everyone signed in");
      assert.equal((await rawRequest(base, "/write", { method: "POST", headers: ADA })).status, 403);
      assert.equal((await rawRequest(base, "/write", { method: "POST", headers: ADMIN })).status, 200, "the Portal.Admin role also makes an administrator");
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

describe("server errors", () => {
  test("a 500 says one plain sentence and a request id; the detail goes to the log under the same id", async () => {
    const logged = [];
    const app = express();
    installServerErrorMask(app, { log: (line) => logged.push(line) });
    app.get("/raw", (_req, res) => res.status(500).json({ error: "ENOENT: no such file C:\\secret\\place\\file.json" }));
    app.get("/plain", (_req, res) => {
      res.locals.plainError = true;
      res.status(500).json({ error: "Could not do the thing." });
    });
    app.get("/bad", (_req, res) => res.status(400).json({ error: "Name is required." }));
    app.get("/busy", (_req, res) => res.status(503).json({ error: "Busy. Try again soon." }));
    app.get("/throws", async () => {
      throw new Error("boom with C:\\secret\\path");
    });
    app.get("/text", (req, res) => sendServerError(req, res, new Error("text detail"), { text: true, log: (line) => logged.push(line) }));
    app.use(serverErrorHandler({ log: (line) => logged.push(line) }));
    const server = await new Promise((done) => {
      const listening = app.listen(0, "127.0.0.1", () => done(listening));
    });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const raw = await rawRequest(base, "/raw");
      assert.equal(raw.status, 500);
      assert.match(raw.json.error, /^Something went wrong on the server\./);
      assert.match(raw.json.requestId, /^[0-9a-f]{8}$/);
      assert.ok(raw.json.error.includes(raw.json.requestId));
      assert.doesNotMatch(raw.body, /secret|ENOENT/);
      assert.ok(logged.some((line) => line.includes(`[${raw.json.requestId}]`) && line.includes("ENOENT: no such file")), "the detail is in the log");

      assert.equal((await rawRequest(base, "/plain")).json.error, "Could not do the thing.", "a plain 500 is left alone");
      assert.equal((await rawRequest(base, "/bad")).json.error, "Name is required.", "a 400 keeps its message");
      assert.equal((await rawRequest(base, "/busy")).json.error, "Busy. Try again soon.", "a 503 keeps its message");

      const thrown = await rawRequest(base, "/throws");
      assert.equal(thrown.status, 500);
      assert.doesNotMatch(thrown.body, /boom|secret/);
      assert.ok(logged.some((line) => line.includes("boom with")));

      const text = await rawRequest(base, "/text");
      assert.equal(text.status, 500);
      assert.match(text.body, /request id [0-9a-f]{8}/);
      assert.doesNotMatch(text.body, /text detail/);
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

describe("Power Platform helpers", () => {
  test("an environment id is checked and encoded before it goes into an address", () => {
    assert.ok(isValidEnvironmentId("Default-0a1b2c3d-1111-2222-3333-444455556666"));
    assert.ok(isValidEnvironmentId("0a1b2c3d-1111-2222-3333-444455556666"));
    for (const bad of ["", "..", ".", "a/b", "a?b=c", "a#b", "a b", "a%2fb", "../../tenantsettings", "x".repeat(101), undefined, 7]) {
      assert.equal(isValidEnvironmentId(bad), false, String(bad));
      assert.throws(() => adminEnvironmentUrl(bad, "api-version=1"), /Invalid environment id/);
    }
    const url = adminEnvironmentUrl("Default-abc", "api-version=2021-04-01");
    assert.equal(url, "https://api.bap.microsoft.com/providers/Microsoft.BusinessAppPlatform/scopes/admin/environments/Default-abc?api-version=2021-04-01");
  });

  test("a sign-in code goes only to the administrator whose request started it, once", () => {
    const code = { userCode: "ABC123", verificationUri: "https://microsoft.com/devicelogin", message: "Go sign in", expiresInSeconds: 900 };
    runForCaller("admin-a", () => recordDeviceCode(code));
    assert.equal(runForCaller("admin-b", () => getPendingDeviceCode()), null, "another administrator who polls does not get it");
    assert.equal(getPendingDeviceCode(), null, "a caller outside any request does not get it");
    assert.equal(runForCaller("admin-b", () => getPendingDeviceCode()), null);
    const mine = runForCaller("admin-a", () => getPendingDeviceCode());
    assert.equal(mine.userCode, "ABC123");
    assert.equal(runForCaller("admin-a", () => getPendingDeviceCode()), null, "it is handed over once");

    runForCaller("admin-a", () => recordDeviceCode({ ...code, expiresInSeconds: -5 }));
    assert.equal(runForCaller("admin-a", () => getPendingDeviceCode()), null, "an expired code is dropped");
  });
});

describe("the administrator gate on a real server", () => {
  after(stopAll);

  test("a signed-in person who is not an administrator gets 403 on every administrator route; an administrator gets in", async () => {
    const portal = await launchPortal({
      ...SIGN_IN,
      HOST: "0.0.0.0",
      ENABLE_AZURE_DEPLOY: "true",
      ENABLE_GRAPH_EMAIL: "true",
      PORTAL_ADMIN_USERS: "grace@example.test",
      PORTAL_ADMIN_GROUPS: "g-admins",
      SMTP_HOST: "smtp.secret-host.test",
      MAIL_FROM: "sender@secret-host.test",
      AZURE_RESOURCE_GROUP: "rg-secret-test",
      AZURE_WEBAPP_NAME: "app-secret-test",
    });

    for (const [group, routes] of Object.entries(ADMIN_ROUTES)) {
      for (const route of routes) {
        const denied = await call(portal, route, ADA);
        assert.equal(denied.status, 403, `${group}: ${route[0]} ${route[1]} (non-administrator)`);
        assert.equal(denied.json.code, "admin-required", `${group}: ${route[1]}`);
        assert.equal(denied.json.error, "This needs a portal administrator.");
        assert.equal((await call(portal, route)).status, 401, `${group}: ${route[1]} without a session`);
      }
    }

    // The assistant's connection can be read by everyone (the chat panel needs it).
    assert.equal((await call(portal, ["GET", "/api/agent-chat/config"], ADA)).status, 200);

    // An administrator, by role, by name, or by group, gets past the gate (only routes that touch no Azure tool are called).
    const admins = [ADMIN, principalHeaders({ upn: "GRACE@example.test", name: "Grace" }), principalHeaders({ upn: "heidi@example.test", name: "Heidi", groups: ["g-other", "g-admins"] })];
    for (const identity of admins) {
      for (const route of [["GET", "/api/provision/resources"], ["GET", "/api/keyvault/status"], ["GET", "/api/pp/auth/status"], ["GET", "/api/pp/approval-config"], ["GET", "/api/pp/approval-requests"]]) {
        assert.equal((await call(portal, route, identity)).status, 200, `${route[1]} as ${identity["x-ms-client-principal-name"]}`);
      }
    }
    const saved = await call(portal, ["POST", "/api/agent-chat/config", { tokenEndpoint: "", agentName: "Lab Assistant" }], ADMIN);
    assert.equal(saved.status, 200);
    assert.equal((await call(portal, ["DELETE", "/api/agent-chat/config"], ADMIN)).status, 200);
    assert.equal((await call(portal, ["GET", "/api/pp/environments/%2e%2e"], ADMIN)).status, 400);
    assert.equal((await call(portal, ["DELETE", "/api/pp/environments/abc%2Fdef"], ADMIN)).status, 400);

    // The approval link carries its own token: it is not an administrator route, and it is not blocked for anyone.
    for (const identity of [{}, ADA]) {
      const callback = await call(portal, ["GET", "/api/pp/approval-callback?decision=approved&requestId=nope&callbackToken=x"], identity);
      assert.equal(callback.status, 404, "it reaches its own handler (request not found), not the administrator gate");
    }

    // /api/me and /api/config.
    const adaMe = (await call(portal, ["GET", "/api/me"], ADA)).json;
    assert.equal(adaMe.isAdmin, false);
    assert.deepEqual(adaMe.features, { azureDeploy: true, graphEmail: true });
    assert.equal((await call(portal, ["GET", "/api/me"], ADMIN)).json.isAdmin, true);

    const trimmed = await call(portal, ["GET", "/api/config"], ADA);
    assert.equal(trimmed.status, 200);
    assert.equal(trimmed.json.admin, false);
    for (const secret of ["secret-host", "rg-secret-test", "app-secret-test", "smtpHost", "resourceGroup", "webAppName", "storage", "keyVault", TENANT]) {
      assert.ok(!trimmed.body.includes(secret), `a non-administrator does not see ${secret}`);
    }
    const full = await call(portal, ["GET", "/api/config"], ADMIN);
    assert.equal(full.json.email.smtpHost, "smtp.secret-host.test");
    assert.equal(full.json.email.from, "sender@secret-host.test");
    assert.equal(full.json.deployment.resourceGroup, "rg-secret-test");
    assert.equal(full.json.deployment.webAppName, "app-secret-test");
  });

  test("email uses the caller's own sign-in, not whichever account last signed in to the Power Platform tools", async () => {
    const portal = await launchPortal({ ...SIGN_IN, HOST: "0.0.0.0", ENABLE_GRAPH_EMAIL: "true" });
    const labs = (await call(portal, ["GET", "/api/labs"], ADA)).json.labs;
    const labId = labs.find((lab) => lab.available)?.id;
    assert.ok(labId, "the built-in labs are there");
    // Anyone signed in may use email when it is on (it is not an administrator route) ...
    assert.equal((await call(portal, ["POST", "/api/email", {}], ADA)).status, 400, "no labs chosen: past the sign-in check, into the request's own checks");
    // ... but only to themselves (or an allow-listed address): the caller is Ada, whoever else is signed in to the portal.
    const other = await call(portal, ["POST", "/api/email", { labs: [labId], to: ["someone.else@example.test"] }], ADA);
    assert.equal(other.status, 403);
    assert.match(other.json.error, /Recipients are restricted/);
    assert.equal((await call(portal, ["POST", "/api/email", { labs: [labId] }])).status, 401, "no identity, no email");
  });

  test("a caller who has sent EMAIL_RATE_MAX emails in the window is told to wait; another person is not", async () => {
    const portal = await launchPortal({ ...SIGN_IN, HOST: "0.0.0.0", ENABLE_GRAPH_EMAIL: "true", EMAIL_RATE_MAX: "2" });
    const GRACE = principalHeaders({ oid: OID_B, upn: "grace@example.test", name: "Grace Example" });
    // An empty request still counts: the limit is checked before the request's own checks (400, no labs chosen).
    for (let send = 1; send <= 2; send += 1) assert.equal((await call(portal, ["POST", "/api/email", {}], ADA)).status, 400, `send ${send} of 2`);
    const limited = await call(portal, ["POST", "/api/email", {}], ADA);
    assert.equal(limited.status, 429);
    assert.match(limited.json.error, /^Email send rate limit exceeded\. Try again in \d+s\.$/);
    assert.ok(Number(limited.headers["retry-after"]) >= 1, "Retry-After says when to come back");
    assert.equal((await call(portal, ["POST", "/api/email", {}], GRACE)).status, 400, "each caller has their own window");
  });

  test("deployed with the defaults the Azure, Key Vault and email routes are off, whoever asks", async () => {
    const portal = await launchPortal({ ...SIGN_IN, HOST: "0.0.0.0" });
    const routes = [["GET", "/api/provision/resources"], ["POST", "/api/provision/deploy", { labs: ["x"] }], ["GET", "/api/keyvault/status"], ["POST", "/api/keyvault/sync", {}], ["POST", "/api/email", {}]];
    for (const identity of [ADA, ADMIN]) {
      for (const route of routes) {
        const res = await call(portal, route, identity);
        assert.equal(res.status, 404, `${route[1]}`);
        assert.equal(res.json.code, "feature-off");
        assert.match(res.json.error, /^[A-Z][^.]*not turned on for this portal\.$/, "one plain sentence");
      }
    }
    assert.deepEqual((await call(portal, ["GET", "/api/me"], ADMIN)).json.features, { azureDeploy: false, graphEmail: false });
    // Power Platform and approvals are not behind a switch, only behind the administrator check.
    assert.equal((await call(portal, ["GET", "/api/pp/approval-config"], ADA)).status, 403);
    assert.equal((await call(portal, ["GET", "/api/pp/approval-config"], ADMIN)).status, 200);
  });

  test("an open portal on a reachable address has no administrator, and says nothing it should not", async () => {
    const portal = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "true", PORTAL_ALLOW_OPEN: "true", ENABLE_AZURE_DEPLOY: "true", SMTP_HOST: "smtp.secret-host.test" });
    for (const group of Object.keys(ADMIN_ROUTES)) {
      for (const route of ADMIN_ROUTES[group]) {
        assert.equal((await call(portal, route)).status, 403, `${group}: ${route[0]} ${route[1]}`);
      }
    }
    const me = (await call(portal, ["GET", "/api/me"])).json;
    assert.equal(me.isAdmin, false);
    assert.equal(me.signedIn, false);
    const config = await call(portal, ["GET", "/api/config"]);
    assert.equal(config.json.admin, false);
    assert.ok(!config.body.includes("secret-host"));
    // The rest of the portal is as open as it always was.
    assert.equal((await call(portal, ["GET", "/api/labs"])).status, 200);
    assert.equal((await call(portal, ["GET", "/api/agent-chat/config"])).status, 200);
  });

  test("your own computer, sign-in off, nothing set: every administrator route still answers as before, and a failure is masked", async () => {
    const portal = await launchPortal({});
    for (const route of [["GET", "/api/provision/resources"], ["GET", "/api/keyvault/status"], ["GET", "/api/pp/auth/status"], ["GET", "/api/pp/approval-config"], ["GET", "/api/pp/approval-requests"]]) {
      assert.equal((await call(portal, route)).status, 200, route[1]);
    }
    assert.equal((await call(portal, ["POST", "/api/provision/deploy", {}])).status, 400, "the route's own validation, as before");
    const me = (await call(portal, ["GET", "/api/me"])).json;
    assert.equal(me.isAdmin, true);
    assert.deepEqual(me.features, { azureDeploy: true, graphEmail: true });
    const config = await call(portal, ["GET", "/api/config"]);
    assert.ok(config.json.email && config.json.deployment && config.json.storage, "the full configuration view, as before");

    // A failure inside a route: one plain sentence and an id; the detail is in the log.
    const failed = await call(portal, ["GET", "/api/pp/environments"]);
    assert.equal(failed.status, 500);
    assert.match(failed.json.error, /^Something went wrong on the server\./);
    assert.doesNotMatch(failed.body, /AZURE_CLIENT_ID/);
    assert.match(failed.json.requestId, /^[0-9a-f]{8}$/);
    const logged = new RegExp(`\\[${failed.json.requestId}\\] GET /api/pp/environments answered 500: AZURE_CLIENT_ID and AZURE_TENANT_ID are required`);
    assert.match(await portal.waitForOutput(logged), logged);

    // A request from another computer's name for this one is not an administrator's.
    const rebound = await rawRequest(portal.base, "/api/provision/resources", { headers: { host: `127.0.0.1:${portal.port}`, "sec-fetch-site": "cross-site" } });
    assert.equal(rebound.status, 403, "a page on another site cannot use the administrator routes of a local portal");
  });

  test("the owner's own command (loopback, sign-in off, AI local-user, nothing else set) starts and works as before", async () => {
    const portal = await launchPortal({ HOST: "127.0.0.1", PORTAL_AUTH_DISABLED: "true", AI_GENERATION: "local-user" });
    assert.doesNotMatch(portal.output(), /Refusing to start|OPEN MODE/);
    const me = (await call(portal, ["GET", "/api/me"])).json;
    assert.equal(me.isAdmin, true);
    assert.equal(me.authMode, "none");
    for (const route of [["GET", "/api/labs"], ["GET", "/api/scenarios"], ["GET", "/api/lab-builder/features"], ["GET", "/api/provision/resources"], ["GET", "/api/config"], ["GET", "/api/agent-chat/config"]]) {
      assert.equal((await call(portal, route)).status, 200, route[1]);
    }
    assert.equal((await rawRequest(portal.base, "/", { headers: { host: `localhost:${portal.port}` } })).status, 200, "localhost works too");
  });

  test("an explicit false switches a route off even on your own computer", async () => {
    const portal = await launchPortal({ ENABLE_AZURE_DEPLOY: "false", ENABLE_GRAPH_EMAIL: "false" });
    assert.equal((await call(portal, ["GET", "/api/provision/resources"])).status, 404);
    assert.equal((await call(portal, ["GET", "/api/keyvault/status"])).status, 404);
    assert.equal((await call(portal, ["POST", "/api/email", {}])).status, 404);
  });
});
