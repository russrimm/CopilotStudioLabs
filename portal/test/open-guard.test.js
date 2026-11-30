import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { evaluateOpenMode, envFlag, isAllowedHostHeader, parseAllowedHosts } from "../lib/open-guard.js";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

describe("open-mode guard (rules)", () => {
  const cases = [
    // host, authDisabled, allowOpen, expected state
    ["127.0.0.1", true, false, "local"],
    [undefined, true, false, "local"],
    ["", true, false, "local"],
    ["localhost", true, false, "local"],
    ["::1", true, false, "local"],
    ["127.0.0.2", true, false, "local"],
    ["0.0.0.0", true, false, "refused"],
    ["::", true, false, "refused"],
    ["192.168.1.20", true, false, "refused"],
    ["portal.example.com", true, false, "refused"],
    ["0.0.0.0", true, true, "open"],
    ["127.0.0.1", true, true, "local"],
    ["0.0.0.0", false, false, "signed-in"],
    ["0.0.0.0", false, true, "signed-in"],
  ];
  for (const [host, authDisabled, allowOpen, state] of cases) {
    test(`host=${JSON.stringify(host)} sign-in ${authDisabled ? "off" : "on"} allowOpen=${allowOpen} -> ${state}`, () => {
      const result = evaluateOpenMode({ host, authDisabled, allowOpen });
      assert.equal(result.state, state);
      assert.equal(result.ok, state !== "refused");
    });
  }

  test("the refusal and the open-mode notice say plainly what they mean", () => {
    const refused = evaluateOpenMode({ host: "0.0.0.0", authDisabled: true, allowOpen: false });
    assert.match(refused.message, /Refusing to start/);
    assert.match(refused.message, /PORTAL_ALLOW_OPEN=true/);
    assert.match(refused.message, /read, change and delete every lab/);
    const open = evaluateOpenMode({ host: "0.0.0.0", authDisabled: true, allowOpen: true });
    assert.match(open.message, /OPEN MODE/);
    assert.match(open.message, /Anyone who has the address/);
    assert.match(open.message, /demo only/i);
  });

  test("only the word true turns the open flag on", () => {
    assert.equal(envFlag("true"), true);
    assert.equal(envFlag(" TRUE "), true);
    assert.equal(envFlag("false"), false);
    for (const other of ["1", "yes", "on", "", undefined, "truee"]) assert.equal(envFlag(other), undefined, String(other));
  });
});

describe("Host check (rules)", () => {
  test("only this computer's own names are accepted, with or without a port", () => {
    for (const ok of ["localhost", "localhost:3005", "LOCALHOST:3231", "127.0.0.1", "127.0.0.1:3005", "[::1]", "[::1]:3005"]) {
      assert.equal(isAllowedHostHeader(ok), true, ok);
    }
    for (const bad of ["", undefined, "evil.example", "evil.example:3005", "127.0.0.1.evil.example", "localhost.evil.example", "127.0.0.2", "0.0.0.0", "evil.localhost", "localhost@evil.example"]) {
      assert.equal(isAllowedHostHeader(bad), false, String(bad));
    }
  });

  test("a name added on purpose is accepted, nothing else changes", () => {
    const extra = parseAllowedHosts("my-tunnel.example.net, Other.example:8443,,");
    assert.deepEqual(extra, ["my-tunnel.example.net", "other.example"]);
    assert.equal(isAllowedHostHeader("my-tunnel.example.net", extra), true);
    assert.equal(isAllowedHostHeader("other.example:443", extra), true);
    assert.equal(isAllowedHostHeader("evil.example", extra), false);
  });
});

process.env.PORTAL_AUTH_DISABLED = "";
process.env.AZURE_TENANT_ID = "00000000-0000-0000-0000-000000000000";
process.env.PORTAL_API_AUDIENCE = "api://test-audience";
const { requireAuth } = await import("../lib/require-auth.js");

describe("requireAuth exemptions (sign-in on)", () => {
  let gateServer;
  let gateBase;
  before(async () => {
    // Mounted exactly like server.js mounts it, so req.path is relative to /api.
    const gate = express();
    gate.use("/api", requireAuth());
    gate.use((req, res) => res.status(200).json({ reached: true, path: req.originalUrl }));
    gateServer = await new Promise((done) => {
      const listening = gate.listen(0, "127.0.0.1", () => done(listening));
    });
    gateBase = `http://127.0.0.1:${gateServer.address().port}`;
  });
  after(() => new Promise((done) => gateServer.close(done)));
  const exempt = [
    ["GET", "/api/pp/approval-callback?requestId=x&decision=approved"],
    ["POST", "/api/pp/approval-callback"],
    ["GET", "/api/pp/approval-callback/"],
    ["GET", "/api/ai/auth/callback?code=c&state=s"],
    ["POST", "/api/capture/companion/pair"],
    ["POST", "/api/capture/companion/heartbeat"],
    ["GET", "/api/capture/companion/next"],
    ["PUT", "/api/capture/companion/jobs/job_abc/shots/step-1.png"],
  ];
  for (const [method, path] of exempt) {
    test(`${method} ${path} works without sign-in`, async () => {
      const res = await rawRequest(gateBase, path, { method });
      assert.equal(res.status, 200);
    });
  }

  const notExempt = [
    ["GET", "/api/config"],
    ["GET", "/api/scenarios"],
    ["GET", "/api/labs"],
    ["GET", "/api/lab-builder/generated"],
    ["GET", "/api/provision/resources"],
    ["GET", "/api/pp/environments"],
    ["POST", "/api/pp/approval-requests"],
    ["POST", "/api/ai/auth/callback"],
    ["GET", "/api/ai/auth/start"],
    ["POST", "/api/ai/auth/start"],
    ["GET", "/api/pp/approval-callback/extra"],
    ["GET", "/api/pp/approval-callback-evil"],
    ["GET", "/api/PP/approval-callback"],
    ["GET", "/api/pp/approval-callback%2f..%2fenvironments"],
    ["DELETE", "/api/pp/approval-callback"],
    ["GET", "/api/capture/companion"],
    ["GET", "/api/capture/companion/"],
    ["DELETE", "/api/capture/companion/jobs/job_abc"],
    ["GET", "/api/capture/companion/../devices"],
    ["GET", "/api/capture/devices"],
    ["POST", "/api/capture/pair"],
    ["GET", "/api/capture/companion.zip"],
  ];
  for (const [method, path] of notExempt) {
    test(`${method} ${path} needs sign-in`, async () => {
      const res = await rawRequest(gateBase, path, { method });
      assert.equal(res.status, 401, res.body);
    });
  }
});

describe("the real server", () => {
  after(stopAll);

  test("a reachable address with sign-in off is refused unless PORTAL_ALLOW_OPEN=true", async () => {
    const refused = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "true" }, { expectExit: true });
    assert.notEqual(refused.code, 0);
    assert.match(refused.output(), /Refusing to start/);
    assert.match(refused.output(), /PORTAL_ALLOW_OPEN=true/);

    const almost = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "true", PORTAL_ALLOW_OPEN: "1" }, { expectExit: true });
    assert.notEqual(almost.code, 0, "only the word true counts");

    const falseFlag = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "true", PORTAL_ALLOW_OPEN: "false" }, { expectExit: true });
    assert.notEqual(falseFlag.code, 0);
  });

  test("with PORTAL_ALLOW_OPEN=true it starts and the log says what open mode means; Host is not restricted there", async () => {
    const portal = await launchPortal({ HOST: "0.0.0.0", PORTAL_AUTH_DISABLED: "true", PORTAL_ALLOW_OPEN: "true" });
    assert.match(portal.output(), /OPEN MODE/);
    assert.match(portal.output(), /read, change and delete every lab/);
    const res = await rawRequest(portal.base, "/api/scenarios", { headers: { host: "portal.example.com" } });
    assert.equal(res.status, 200);
  });

  test("a loopback address starts open without any new setting, and the Host check answers 421 to other names", async () => {
    const portal = await launchPortal({ HOST: "127.0.0.1", PORTAL_AUTH_DISABLED: "true" });
    assert.doesNotMatch(portal.output(), /OPEN MODE/);
    for (const host of [`127.0.0.1:${portal.port}`, `localhost:${portal.port}`, `[::1]:${portal.port}`]) {
      const ok = await rawRequest(portal.base, "/api/scenarios", { headers: { host } });
      assert.equal(ok.status, 200, host);
    }
    for (const host of ["evil.example", `evil.example:${portal.port}`, `127.0.0.1.evil.example:${portal.port}`]) {
      for (const path of ["/", "/healthz", "/api/scenarios", "/api/provision/prerequisites"]) {
        const bad = await rawRequest(portal.base, path, { headers: { host } });
        assert.equal(bad.status, 421, `${host} ${path}`);
        assert.match(bad.json.error, /only answers to localhost/);
      }
    }
  });

  test("PORTAL_ALLOWED_HOSTS lets a tunnel name through on loopback", async () => {
    const portal = await launchPortal({ PORTAL_ALLOWED_HOSTS: "my-tunnel.example.net" });
    assert.equal((await rawRequest(portal.base, "/api/scenarios", { headers: { host: "my-tunnel.example.net" } })).status, 200);
    assert.equal((await rawRequest(portal.base, "/api/scenarios", { headers: { host: "evil.example" } })).status, 421);
  });

  test("X-Powered-By is gone, and HSTS is sent only to a request that arrived over https", async () => {
    const portal = await launchPortal();
    const plain = await rawRequest(portal.base, "/healthz");
    assert.equal(plain.headers["x-powered-by"], undefined);
    assert.equal(plain.headers["strict-transport-security"], undefined);
    assert.match(plain.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.match(plain.headers["content-security-policy"], /object-src 'none'/);
    const secure = await rawRequest(portal.base, "/healthz", { headers: { "x-forwarded-proto": "https" } });
    assert.match(secure.headers["strict-transport-security"], /max-age=31536000/);
    assert.equal(secure.headers["x-powered-by"], undefined);
  });

  test("sign-in on: /healthz and the page are open, the API is 401, and the exempt callbacks reach their own handlers", async () => {
    const portal = await launchPortal({
      HOST: "0.0.0.0",
      PORTAL_AUTH_DISABLED: "",
      AZURE_TENANT_ID: "00000000-0000-0000-0000-000000000000",
      PORTAL_API_AUDIENCE: "api://test-audience",
    });
    assert.equal((await fetch(`${portal.base}/healthz`)).status, 200);
    assert.equal((await fetch(`${portal.base}/`)).status, 200);
    assert.equal((await fetch(`${portal.base}/api/scenarios`)).status, 401);
    assert.equal((await fetch(`${portal.base}/api/config`)).status, 401);
    // Past the sign-in check, into the route's own validation (not a 401 from the middleware).
    const approval = await fetch(`${portal.base}/api/pp/approval-callback?decision=maybe`);
    assert.equal(approval.status, 400);
    const ai = await fetch(`${portal.base}/api/ai/auth/callback?code=c&state=s`);
    assert.equal(ai.status, 404);
  });
});
