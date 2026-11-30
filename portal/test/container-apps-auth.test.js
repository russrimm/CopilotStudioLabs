import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { parseClientPrincipal } from "../lib/identity.js";
import { createAuth, isCrossSiteWrite } from "../lib/require-auth.js";
import { visitorKey } from "../lib/concurrency/visitor.js";
import { OID_A, OID_B, TENANT, principalHeaders } from "./fixtures/easy-auth.js";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

describe("identity from the platform's headers", () => {
  test("a good principal gives the person's id, tenant, name, roles and groups (long or short claim names)", () => {
    for (const longNames of [true, false]) {
      const result = parseClientPrincipal(principalHeaders({ longNames, roles: ["Portal.Admin"], groups: ["g1", "g2"] }), { tenantId: TENANT });
      assert.equal(result.ok, true, `longNames=${longNames}`);
      assert.deepEqual(
        { oid: result.user.oid, tid: result.user.tid, upn: result.user.upn, name: result.user.name, roles: result.user.roles, groups: result.user.groups, source: result.user.source },
        { oid: OID_A, tid: TENANT, upn: "ada@example.test", name: "Ada Example", roles: ["Portal.Admin"], groups: ["g1", "g2"], source: "container-apps" },
      );
    }
  });

  test("a missing, malformed or foreign principal is refused, with a reason", () => {
    const good = principalHeaders();
    const encode = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8").toString("base64");
    const cases = [
      ["no header", {}, "missing"],
      ["not base64", { "x-ms-client-principal": "not base64 !!" }, "invalid"],
      ["not JSON", { "x-ms-client-principal": encode("{nope") }, "invalid"],
      ["JSON without claims", { "x-ms-client-principal": encode({ auth_typ: "aad" }) }, "invalid"],
      ["another provider", { "x-ms-client-principal": encode({ auth_typ: "github", claims: [] }) }, "unsupported"],
      ["no object id", { "x-ms-client-principal": encode({ auth_typ: "aad", claims: [{ typ: "name", val: "x" }] }) }, "invalid"],
      ["object id that is not a GUID", { "x-ms-client-principal": encode({ auth_typ: "aad", claims: [{ typ: "oid", val: "admin" }] }) }, "invalid"],
      ["id header that disagrees", { ...good, "x-ms-client-principal-id": OID_B }, "invalid"],
      ["tenant of someone else", principalHeaders({ tid: "99999999-9999-4999-8999-999999999999" }), "wrong-tenant"],
      ["a value too big to be the platform's", { "x-ms-client-principal": "A".repeat(20000) }, "invalid"],
      ["the header sent twice (joined with a comma)", { "x-ms-client-principal": `${good["x-ms-client-principal"]},${good["x-ms-client-principal"]}` }, "invalid"],
    ];
    for (const [label, headers, reason] of cases) {
      const result = parseClientPrincipal(headers, { tenantId: TENANT });
      assert.deepEqual({ label, ok: result.ok, reason: result.reason }, { label, ok: false, reason });
    }
  });

  test("a person in too many groups is flagged, because their groups cannot be read from the token", () => {
    const result = parseClientPrincipal(principalHeaders({ overage: true }), { tenantId: TENANT });
    assert.equal(result.ok, true);
    assert.equal(result.user.groupsOverage, true);
    assert.deepEqual(result.user.groups, []);
  });

  test("the tenant is only checked when one is configured", () => {
    assert.equal(parseClientPrincipal(principalHeaders({ tid: "99999999-9999-4999-8999-999999999999" })).ok, true);
  });

  test("the rate-limit and ownership key is the signed-in person, not the browser id", () => {
    const { user } = parseClientPrincipal(principalHeaders(), { tenantId: TENANT });
    const key = visitorKey({ user, headers: { "x-client-id": "A".repeat(30) }, get: () => "A".repeat(30), socket: { remoteAddress: "10.0.0.1" } });
    assert.match(key, /^u:/);
    const other = parseClientPrincipal(principalHeaders({ oid: OID_B }), { tenantId: TENANT }).user;
    assert.notEqual(visitorKey({ user: other, headers: {}, get: () => undefined, socket: {} }), key);
  });
});

/** An app with only the sign-in middleware in front of a handler that says who the caller is. */
async function listen(env) {
  const auth = createAuth({ AZURE_TENANT_ID: TENANT, ...env });
  const app = express();
  app.use("/api", auth.middleware());
  app.use((req, res) => res.json({ reached: true, user: req.user || null, isAdmin: auth.isAdmin(req) }));
  const server = await new Promise((done) => {
    const listening = app.listen(0, "127.0.0.1", () => done(listening));
  });
  return { auth, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

describe("sign-in behind Container Apps (PORTAL_AUTH_MODE=container-apps)", () => {
  let gate;
  before(async () => {
    gate = await listen({ PORTAL_AUTH_MODE: "container-apps" });
  });
  after(() => gate.close());

  test("no identity: 401 with a code the page understands", async () => {
    const res = await rawRequest(gate.base, "/api/labs");
    assert.equal(res.status, 401);
    assert.equal(res.json.code, "portal-sign-in-required");
    assert.equal(res.json.signInUrl, "/.auth/login/aad");
  });

  test("the platform's identity is accepted and becomes req.user", async () => {
    const res = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ roles: ["Portal.Admin"] }) });
    assert.equal(res.status, 200);
    assert.equal(res.json.user.oid, OID_A);
    assert.equal(res.json.user.upn, "ada@example.test");
    assert.equal(res.json.isAdmin, true, "the Portal.Admin role makes an administrator");
  });

  test("a forged, malformed or other-tenant identity is not accepted", async () => {
    assert.equal((await rawRequest(gate.base, "/api/labs", { headers: { "x-ms-client-principal": "e30=" } })).status, 401);
    assert.equal((await rawRequest(gate.base, "/api/labs", { headers: { "x-ms-client-principal-id": OID_A, "x-ms-client-principal-name": "ada@example.test" } })).status, 401, "the plain id and name headers are not an identity");
    const foreign = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ tid: "99999999-9999-4999-8999-999999999999" }) });
    assert.equal(foreign.status, 403);
  });

  test("the exact routes that prove themselves, and the companion, skip sign-in; nothing else does", async () => {
    for (const [method, path] of [["GET", "/api/pp/approval-callback?x=1"], ["POST", "/api/pp/approval-callback"], ["GET", "/api/ai/auth/callback?code=c"], ["POST", "/api/capture/companion/heartbeat"], ["GET", "/api/capture/companion/next"]]) {
      assert.equal((await rawRequest(gate.base, path, { method })).status, 200, `${method} ${path}`);
    }
    for (const [method, path] of [["GET", "/api/pp/approval-callback/x"], ["POST", "/api/ai/auth/callback"], ["GET", "/api/capture/devices"], ["GET", "/api/capture/companion.zip"], ["GET", "/api/me"]]) {
      assert.equal((await rawRequest(gate.base, path, { method })).status, 401, `${method} ${path}`);
    }
  });

  test("a write that a browser says came from another site is refused, even with a valid session", async () => {
    const headers = principalHeaders();
    for (const site of ["cross-site", "same-site"]) {
      const res = await rawRequest(gate.base, "/api/labs", { method: "POST", headers: { ...headers, "sec-fetch-site": site } });
      assert.equal(res.status, 403, site);
      assert.equal(res.json.code, "cross-site");
    }
    for (const site of ["same-origin", "none"]) {
      assert.equal((await rawRequest(gate.base, "/api/labs", { method: "POST", headers: { ...headers, "sec-fetch-site": site } })).status, 200, site);
    }
    // curl, the companion and webhooks send no Sec-Fetch-Site, and a read is never refused for it.
    assert.equal((await rawRequest(gate.base, "/api/labs", { method: "POST", headers })).status, 200);
    assert.equal((await rawRequest(gate.base, "/api/labs", { headers: { ...headers, "sec-fetch-site": "cross-site" } })).status, 200);
  });

  test("an older browser's write is judged by its Origin", () => {
    const request = (origin, host) => ({ method: "DELETE", headers: { origin, host } });
    assert.equal(isCrossSiteWrite(request("https://portal.example.test", "portal.example.test")), false);
    assert.equal(isCrossSiteWrite(request("https://evil.example", "portal.example.test")), true);
    assert.equal(isCrossSiteWrite(request("null", "portal.example.test")), true);
    assert.equal(isCrossSiteWrite({ method: "DELETE", headers: { host: "portal.example.test" } }), false);
  });
});

describe("allow-lists apply to the platform's identity", () => {
  test("PORTAL_ALLOWED_USERS", async () => {
    const gate = await listen({ PORTAL_AUTH_MODE: "container-apps", PORTAL_ALLOWED_USERS: "Ada@Example.test, grace@example.test" });
    try {
      assert.equal((await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ upn: "ADA@example.test" }) })).status, 200);
      const other = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ upn: "mallory@example.test" }) });
      assert.equal(other.status, 403);
      assert.match(other.json.error, /not authorized/);
    } finally {
      await gate.close();
    }
  });

  test("PORTAL_ALLOWED_GROUPS, including a person whose group list was too long to send", async () => {
    const gate = await listen({ PORTAL_AUTH_MODE: "container-apps", PORTAL_ALLOWED_GROUPS: "group-allowed" });
    try {
      assert.equal((await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ groups: ["x", "group-allowed"] }) })).status, 200);
      const missing = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ groups: ["x"] }) });
      assert.equal(missing.status, 403);
      assert.match(missing.json.error, /authorized group/);
      const overage = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ overage: true }) });
      assert.equal(overage.status, 403);
      assert.match(overage.json.error, /too many groups/);
    } finally {
      await gate.close();
    }
  });
});

describe("the platform's headers mean nothing outside container-apps mode", () => {
  test("bearer mode ignores a forged identity and never reflects the token library's message", async () => {
    const gate = await listen({ PORTAL_API_AUDIENCE: "api://test" });
    try {
      const forged = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ roles: ["Portal.Admin"] }) });
      assert.equal(forged.status, 401);
      assert.equal(forged.json.error, "Missing bearer token");
      const garbage = await rawRequest(gate.base, "/api/labs", { headers: { authorization: "Bearer not.a.jwt", ...principalHeaders() } });
      assert.equal(garbage.status, 401);
      assert.equal(garbage.json.error, "Invalid bearer token.");
    } finally {
      await gate.close();
    }
  });

  test("with sign-in off the headers are not read: nobody becomes signed in or an administrator on an open portal", async () => {
    const gate = await listen({ PORTAL_AUTH_DISABLED: "true", HOST: "0.0.0.0" });
    try {
      const res = await rawRequest(gate.base, "/api/labs", { headers: principalHeaders({ roles: ["Portal.Admin"] }) });
      assert.equal(res.status, 200);
      assert.equal(res.json.user, null);
      assert.equal(res.json.isAdmin, false);
    } finally {
      await gate.close();
    }
  });

  test("a bad PORTAL_AUTH_MODE, or sign-in off together with container-apps, is a startup problem", () => {
    assert.match(createAuth({ PORTAL_AUTH_MODE: "easyauth" }).summary.problems[0], /bearer.*container-apps/);
    assert.match(createAuth({ PORTAL_AUTH_MODE: "container-apps", PORTAL_AUTH_DISABLED: "true" }).summary.problems[0], /cannot be combined/);
    assert.equal(createAuth({ PORTAL_AUTH_MODE: "container-apps" }).summary.ready, true);
    assert.equal(createAuth({}).summary.ready, false, "bearer mode needs a tenant and an audience");
  });
});

describe("administrators", () => {
  const request = (user, { socketAddress = "10.1.1.1" } = {}) => ({ user, socket: { remoteAddress: socketAddress }, headers: {}, get: () => undefined });
  const person = (extra = {}) => ({ oid: OID_A, tid: TENANT, upn: "ada@example.test", name: "Ada", roles: [], groups: [], ...extra });

  test("the Portal.Admin role, PORTAL_ADMIN_USERS or PORTAL_ADMIN_GROUPS make an administrator; nothing else does", () => {
    const { isAdmin } = createAuth({ PORTAL_AUTH_MODE: "container-apps", PORTAL_ADMIN_USERS: "Grace@example.test", PORTAL_ADMIN_GROUPS: "g-admin" });
    assert.equal(isAdmin(request(person())), false);
    assert.equal(isAdmin(request(person({ roles: ["Reader"] }))), false);
    assert.equal(isAdmin(request(person({ roles: ["Portal.Admin"] }))), true);
    assert.equal(isAdmin(request(person({ roles: ["portal.admin"] }))), false, "role names are exact");
    assert.equal(isAdmin(request(person({ upn: "GRACE@example.test" }))), true);
    assert.equal(isAdmin(request(person({ groups: ["g-other", "g-admin"] }))), true);
    assert.equal(isAdmin(request(undefined)), false);
  });

  test("sign-in off: the person at the computer that runs the portal is the administrator, nobody else", () => {
    const local = createAuth({ PORTAL_AUTH_DISABLED: "true", HOST: "127.0.0.1" });
    const fromThisComputer = { socket: { remoteAddress: "127.0.0.1" }, headers: { host: "127.0.0.1:3005" }, get(name) { return this.headers[name.toLowerCase()]; } };
    assert.equal(local.isAdmin(fromThisComputer), true);
    assert.equal(local.isAdmin({ ...fromThisComputer, socket: { remoteAddress: "10.1.1.1" } }), false, "another computer");
    assert.equal(local.isAdmin({ ...fromThisComputer, headers: { host: "evil.example" } }), false, "another site's name for this computer");
    assert.equal(local.isAdmin({ ...fromThisComputer, headers: { host: "127.0.0.1:3005", "x-forwarded-for": "1.2.3.4" } }), false, "through a proxy");
    assert.equal(local.isAdmin({ ...fromThisComputer, headers: { host: "127.0.0.1:3005", "sec-fetch-site": "cross-site" } }), false, "a page on another site");
    const open = createAuth({ PORTAL_AUTH_DISABLED: "true", HOST: "0.0.0.0", PORTAL_ALLOW_OPEN: "true" });
    assert.equal(open.isAdmin(fromThisComputer), false, "an open portal on a reachable address has no administrator");
  });
});

describe("the real server behind Container Apps sign-in", () => {
  after(stopAll);

  test("the page and /healthz are served, /api needs the platform's identity, and /api/me says who you are", async () => {
    const portal = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "", PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT });
    assert.match(portal.output(), /platform sign-in \(PORTAL_AUTH_MODE=container-apps/);
    assert.equal((await rawRequest(portal.base, "/healthz")).status, 200);
    assert.equal((await rawRequest(portal.base, "/")).status, 200);
    assert.equal((await rawRequest(portal.base, "/api/scenarios")).status, 401);

    const unsigned = await rawRequest(portal.base, "/api/me");
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.json.code, "portal-sign-in-required");

    const me = await rawRequest(portal.base, "/api/me", { headers: principalHeaders({ roles: [] }) });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json, { signedIn: true, name: "Ada Example", isAdmin: false, authMode: "container-apps", signInUrl: "/.auth/login/aad", signOutUrl: "/.auth/logout", features: { azureDeploy: false, graphEmail: false } });
    assert.equal(me.headers["cache-control"], "no-store");

    assert.equal((await rawRequest(portal.base, "/api/scenarios", { headers: principalHeaders() })).status, 200);
    assert.equal((await rawRequest(portal.base, "/api/me", { headers: principalHeaders({ tid: "99999999-9999-4999-8999-999999999999" }) })).status, 403);
  });

  test("the companion's own routes reach their own token check, not the sign-in check", async () => {
    const portal = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "", PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT });
    for (const [method, path] of [["POST", "/api/capture/companion/heartbeat"], ["GET", "/api/capture/companion/next"], ["POST", "/api/capture/companion/jobs/job_abc123/progress"], ["POST", "/api/capture/companion/jobs/job_abc123/complete"], ["POST", "/api/capture/companion/recipes"]]) {
      const res = await rawRequest(portal.base, path, { method });
      assert.equal(res.status, 401, `${method} ${path}`);
      assert.equal(res.json.code, "token-missing", `${method} ${path} answers from the companion check`);
    }
    const pair = await rawRequest(portal.base, "/api/capture/companion/pair", { method: "POST", headers: { "content-type": "application/json" }, body: { code: "WRONG-CODE" } });
    assert.equal(pair.status, 401);
    assert.match(pair.json.code, /^pair-/);
  });

  test("without PORTAL_AUTH_MODE the same headers do nothing (a local open portal)", async () => {
    const portal = await launchPortal({});
    const me = await rawRequest(portal.base, "/api/me", { headers: principalHeaders({ roles: ["Portal.Admin"], name: "Mallory" }) });
    assert.equal(me.status, 200);
    assert.equal(me.json.signedIn, false);
    assert.equal(me.json.name, "");
    assert.equal(me.json.authMode, "none");
    assert.equal(me.json.signInUrl, null);
  });

  test("a bad PORTAL_AUTH_MODE stops the server with one sentence", async () => {
    const bad = await launchPortal({ PORTAL_AUTH_MODE: "easyauth" }, { expectExit: true });
    assert.notEqual(bad.code, 0);
    assert.match(bad.output(), /PORTAL_AUTH_MODE must be "bearer" or "container-apps"/);
    const both = await launchPortal({ PORTAL_AUTH_MODE: "container-apps", PORTAL_AUTH_DISABLED: "true" }, { expectExit: true });
    assert.notEqual(both.code, 0);
    assert.match(both.output(), /cannot be combined/);
  });
});
