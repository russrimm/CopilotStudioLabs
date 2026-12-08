/**
 * The smoke test for a running portal (scripts/smoke-portal.mjs): it passes on a healthy portal, it catches the failures it exists
 * to catch (an open portal when sign-in is required, missing headers, a leaking error, a portal that is down), and its exit
 * codes say so. The real portal is started twice (open on this computer, and with Container Apps sign-in); stub servers stand in for
 * the broken ones.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { formatReport, runSmoke } from "../../scripts/smoke-portal.mjs";

const PORTAL_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/smoke-portal.mjs", import.meta.url));
const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function launchPortal(extraEnv) {
  const port = await freePort();
  const storage = mkdtempSync(join(tmpdir(), "smoke-portal-"));
  cleanups.push(() => rmSync(storage, { recursive: true, force: true }));
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    AZURE_KEYVAULT_URL: "",
    PORTAL_STORAGE_ROOT: join(storage, "storage"),
    LOCALAPPDATA: join(storage, "local"),
    LAB_BUILDER_LINK_CHECK: "off",
    CAPTURE_STARTUP_SCAN: "off",
    ...extraEnv,
  };
  for (const key of Object.keys(extraEnv)) if (extraEnv[key] === undefined) delete env[key];
  const child = spawn(process.execPath, ["server.js"], { cwd: PORTAL_ROOT, env, stdio: "ignore" });
  cleanups.push(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return base;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** A server whose answers the test chooses: `routes` maps "METHOD path" to [status, headers, body]. */
async function stub(routes) {
  const server = http.createServer((req, res) => {
    const [status = 404, headers = {}, body = ""] = routes[`${req.method} ${req.url}`] || routes[`${req.method} *`] || [];
    res.writeHead(status, headers);
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

const byName = (report, name) => report.results.find((r) => r.name === name);

test("a healthy portal on this computer passes every check, and says it is open", async () => {
  const base = await launchPortal({ PORTAL_AUTH_DISABLED: "true" });
  const report = await runSmoke(base);
  assert.deepEqual(report.results.filter((r) => r.status === "fail"), [], formatReport(report));
  assert.equal(report.ok, true);
  assert.equal(report.signIn, "open", "an address on this computer is allowed to be open");
  assert.equal(byName(report, "Sign-in is enforced").status, "warn", "but it is reported");
  assert.equal(byName(report, "The page loads").status, "pass");
  assert.equal(byName(report, "Answers are compressed").status, "pass");
  assert.equal(byName(report, "Security headers are present").status, "pass");
  assert.equal(byName(report, "The companion routes ask for a token").status, "pass");
  assert.equal(byName(report, "Errors do not leak paths or stacks").status, "pass");

  const strict = await runSmoke(base, { signIn: "require" });
  assert.equal(strict.ok, false, "the same open portal fails when sign-in is required");
  assert.equal(byName(strict, "Sign-in is enforced").status, "fail");
  assert.match(byName(strict, "Sign-in is enforced").detail, /open to anyone who has its address/);
  assert.equal(byName(strict, "Sign-in mode").status, "fail");
  assert.equal(byName(strict, "Administrator areas are closed to a stranger").status, "fail");
});

test("a portal behind Container Apps sign-in passes when sign-in is required", async () => {
  const base = await launchPortal({ PORTAL_AUTH_DISABLED: undefined, PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: "00000000-0000-4000-8000-000000000000" });
  const report = await runSmoke(base, { signIn: "require" });
  assert.deepEqual(report.results.filter((r) => r.status === "fail"), [], formatReport(report));
  assert.equal(byName(report, "Sign-in is enforced").status, "pass");
  assert.match(byName(report, "Sign-in is enforced").detail, /refused \(401/);
  assert.equal(byName(report, "Administrator areas are closed to a stranger").status, "pass");
});

test("a portal that is down fails at once, and --wait keeps trying until the time is up", async () => {
  const port = await freePort();
  const started = Date.now();
  const down = await runSmoke(`http://127.0.0.1:${port}`, { timeoutMs: 2000 });
  assert.equal(down.ok, false);
  assert.equal(down.results.length, 1);
  assert.match(down.results[0].detail, /no answer from/);
  assert.ok(Date.now() - started < 5000);

  const waited = Date.now();
  await runSmoke(`http://127.0.0.1:${port}`, { timeoutMs: 1000, waitSeconds: 2 });
  assert.ok(Date.now() - waited >= 2000, "it tried until the wait was over");
});

test("a stub with the wrong title, no headers and an open API fails the checks that matter", async () => {
  const base = await stub({
    "GET /healthz": [200, { "Content-Type": "application/json" }, JSON.stringify({ status: "ok", storage: { writable: false } })],
    "GET /": [200, { "Content-Type": "text/html", "X-Powered-By": "Express" }, "<html><head><title>Another app</title></head></html>"],
    "GET /app.js": [200, { "Content-Type": "text/javascript" }, "x"],
    "GET /api/labs": [200, { "Content-Type": "application/json" }, JSON.stringify({ labs: [] })],
    "GET /api/me": [200, { "Content-Type": "application/json" }, JSON.stringify({ authMode: "none" })],
    "POST /api/capture/companion/heartbeat": [200, {}, "{}"],
    "GET /api/lab-builder/generated/..%2f..%2fpackage.json": [200, {}, '{"name":"x"}'],
    "GET /api/provision/resources": [200, { "Content-Type": "application/json" }, "{}"],
    "POST /api/lab-builder/generate": [500, { "Content-Type": "application/json" }, JSON.stringify({ error: "SyntaxError at JSON.parse (C:\\app\\node_modules\\body-parser\\index.js:1:1)" })],
  });
  const report = await runSmoke(base, { signIn: "require" });
  const failed = report.results.filter((r) => r.status === "fail").map((r) => r.name).sort();
  assert.deepEqual(failed, [
    "Administrator areas are closed to a stranger",
    "Errors do not leak paths or stacks",
    "Security headers are present",
    "Sign-in is enforced",
    "Sign-in mode",
    "Storage is writable",
    "The companion routes ask for a token",
    "The page loads",
  ]);
  assert.match(byName(report, "The page loads").detail, /Another app/);
  assert.match(byName(report, "Security headers are present").detail, /X-Powered-By/);
  assert.match(byName(report, "Errors do not leak paths or stacks").detail, /path or a stack/);
});

test("behind the platform sign-in the page is skipped, not failed, and a refusal is what is expected", async () => {
  const refuse = [302, { Location: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1" }, ""];
  const base = await stub({
    "GET /healthz": [200, { "Content-Type": "application/json" }, JSON.stringify({ status: "ok", storage: { writable: true, blobSync: { enabled: true, healthy: true, hydrated: true } } })],
    "GET *": refuse,
    "POST /api/capture/companion/heartbeat": [401, {}, "{}"],
    "POST *": refuse,
  });
  const report = await runSmoke(base, { signIn: "require" });
  assert.equal(report.ok, true, formatReport(report));
  assert.match(byName(report, "Sign-in is enforced").detail, /sent to sign in/);
  assert.equal(byName(report, "The page loads").status, "skip");
  assert.equal(byName(report, "Errors do not leak paths or stacks").status, "skip");
  assert.match(byName(report, "Storage is writable").detail, /Azure Blob copy is healthy/);
});

test("the command line: exit 0 for a pass, 1 for a failure, 2 for a bad call, and --json is parseable", async () => {
  const run = (args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (c) => (out += c));
      child.stderr.on("data", (c) => (err += c));
      child.on("close", (code) => resolve({ code, out, err }));
    });
  const good = await stub({
    "GET /healthz": [200, { "Content-Type": "application/json" }, JSON.stringify({ status: "ok" })],
    "GET *": [401, {}, "{}"],
    "POST *": [401, {}, "{}"],
  });
  const ok = await run([good, "--sign-in", "require", "--json"]);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(JSON.parse(ok.out).target, good);

  const open = await stub({ "GET /healthz": [200, {}, JSON.stringify({ status: "ok" })], "GET *": [200, { "Content-Type": "application/json" }, '{"labs":[]}'], "POST *": [200, {}, "{}"] });
  assert.equal((await run([open, "--sign-in", "require"])).code, 1);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["not an address"])).code, 2);
  assert.equal((await run([good, "--sign-in", "sometimes"])).code, 2);
  assert.equal((await run([good, "--header", "no colon"])).code, 2);
});
