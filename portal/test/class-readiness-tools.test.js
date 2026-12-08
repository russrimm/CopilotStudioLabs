/**
 * Training readiness, the class readiness check, layers 1 and 2 (docs/training-readiness-top-10.md, "The class readiness check"):
 *
 *   tools/lab-builder/class-readiness.mjs   run on a learner-like computer: browser, hosts, WebSocket (layer 1)
 *   tools/lab-builder/tenant-readiness.mjs  read the tenant through Microsoft Graph (layer 2, only what Learn confirms)
 *
 * No test touches a real network or tenant: lookups, connections, and Graph requests are replaced, and the WebSocket test
 * talks to a server on this computer's loopback address.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ALLOW_LIST_NOTE,
  BROWSER_MINIMUMS,
  NAMED_HOSTS,
  checkBrowser,
  checkHost,
  checkWebSocket,
  detectBrowsers,
  formatReport,
  parseArgs,
  parseBrowserVersion,
  runChecks,
  summarize,
} from "../../tools/lab-builder/class-readiness.mjs";
import {
  MANUAL_ITEMS,
  SKU,
  checkAuthorsGroup,
  checkLicenses,
  formatReport as formatTenantReport,
  graphRequest,
  parseArgs as parseTenantArgs,
  runTenantChecks,
} from "../../tools/lab-builder/tenant-readiness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "..", "..");
const TOOLS = join(REPO_ROOT, "tools", "lab-builder");

// ── Layer 1: the browser ────────────────────────────────────────────────────

test("a browser and its major version are read from the text each browser gives", () => {
  assert.deepEqual(parseBrowserVersion("Edge 131.0.2903.51"), { id: "edge", major: 131, text: "Edge 131.0.2903.51" });
  assert.equal(parseBrowserVersion("Google Chrome 124.0.6367.60").id, "chrome");
  assert.equal(parseBrowserVersion("Mozilla Firefox 128.0").major, 128);
  assert.equal(parseBrowserVersion("Safari 17.4").id, "safari");
  assert.equal(parseBrowserVersion("Edg/131.0").id, "edge");
  assert.equal(parseBrowserVersion("not a browser"), null);
  assert.equal(parseBrowserVersion(""), null);
  assert.deepEqual(BROWSER_MINIMUMS.map((b) => `${b.id} ${b.min}`), ["edge 122", "chrome 122", "firefox 127", "safari 17"], "the minimums Learn gives");
});

test("the browser check is PASS at or above the minimum, FIX when everything found is too old, NOT RUN when nothing is found", () => {
  assert.equal(checkBrowser({ detected: [{ id: "edge", major: 122 }] }).status, "pass");
  assert.equal(checkBrowser({ detected: [{ id: "edge", major: 121 }, { id: "chrome", major: 130 }] }).status, "pass", "one good browser is enough");
  const old = checkBrowser({ detected: [{ id: "firefox", major: 126 }, { id: "safari", major: 16 }] });
  assert.equal(old.status, "fix");
  assert.match(old.detail, /Firefox 126 \(needs 127\)/);
  assert.match(old.fix, /Edge or Google Chrome 122 or later/);
  const none = checkBrowser({ detected: [] });
  assert.equal(none.status, "notrun");
  assert.match(none.fix, /--browser/);
  assert.equal(checkBrowser({ stated: { id: "chrome", major: 124 } }).status, "pass", "a stated browser replaces detection");
  assert.match(checkBrowser({ detected: [] }).learn, /^https:\/\/learn\.microsoft\.com\//);
});

test("the Windows registry answers are read into browsers", async () => {
  const answers = { "HKCU\\Software\\Microsoft\\Edge\\BLBeacon": "131.0.2903.51", "HKCU\\Software\\Google\\Chrome\\BLBeacon": "100.0.1.1" };
  const exec = async (_file, args) => (answers[args[1]] ? `\n    ${args[3]}    REG_SZ    ${answers[args[1]]}\n` : "");
  const found = await detectBrowsers({ platform: "win32", exec });
  assert.deepEqual(found.map((b) => `${b.id} ${b.major}`).sort(), ["chrome 100", "edge 131"]);
  assert.deepEqual(await detectBrowsers({ platform: "win32", exec: async () => "" }), []);
});

// ── Layer 1: the hosts ──────────────────────────────────────────────────────

test("a host is PASS when a secure connection opens, and each way it fails says what to ask for", async () => {
  const ok = await checkHost({ host: "login.microsoftonline.com", lookup: async () => ({}), connect: async () => ({ ms: 12 }) });
  assert.equal(ok.status, "pass");
  assert.match(ok.detail, /12 ms/);

  const unresolved = await checkHost({ host: "blocked.example.com", lookup: async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" })), connect: async () => assert.fail("no connection without a name") });
  assert.equal(unresolved.status, "fix");
  assert.match(unresolved.detail, /does not resolve \(ENOTFOUND\)/);
  assert.match(unresolved.fix, /HTTPS \(port 443\)/);

  const cert = await checkHost({ host: "inspected.example.com", lookup: async () => ({}), connect: async () => Promise.reject(Object.assign(new Error("x"), { code: "SELF_SIGNED_CERT_IN_CHAIN" })) });
  assert.equal(cert.status, "fix");
  assert.match(cert.detail, /certificate was not trusted/);

  const slow = await checkHost({ host: "slow.example.com", lookup: async () => ({}), connect: async () => Promise.reject(Object.assign(new Error("x"), { code: "ETIMEDOUT" })) });
  assert.equal(slow.status, "fix");
  assert.match(slow.fix, /allow outbound HTTPS/);
});

test("a wildcard address or a name that is not an address is NOT RUN, never a false FIX", async () => {
  const wild = await checkHost({ host: "*.sharepoint.com", lookup: async () => assert.fail("not looked up"), connect: async () => assert.fail("not connected") });
  assert.equal(wild.status, "notrun");
  assert.match(wild.fix, /--host <your name>\.sharepoint\.com/);
  assert.equal((await checkHost({ host: "not an address" })).status, "notrun");
});

// ── Layer 1: the WebSocket ──────────────────────────────────────────────────

test("without an address the WebSocket check is NOT RUN and says Learn names no test address", async () => {
  const none = await checkWebSocket({ url: "" });
  assert.equal(none.status, "notrun");
  assert.match(none.detail, /Learn names no public WebSocket test address/);
  assert.equal((await checkWebSocket({ url: "https://example.test/" })).status, "notrun");
  assert.equal((await checkWebSocket({ url: "wss://example.test/", WebSocketImpl: null })).status, "notrun");
});

test("a WebSocket opens to a server that accepts it, and fails against one that does not", async () => {
  const server = createServer((_req, res) => res.writeHead(426).end());
  const sockets = new Set();
  server.on("upgrade", (req, socket) => {
    sockets.add(socket);
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  try {
    const open = await checkWebSocket({ url: `ws://127.0.0.1:${port}/`, timeoutMs: 5000 });
    assert.equal(open.status, "pass", open.detail);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((done) => server.close(done));
  }
  const closed = await checkWebSocket({ url: `ws://127.0.0.1:${port}/`, timeoutMs: 3000 });
  assert.equal(closed.status, "fix");
  assert.match(closed.fix, /allow WebSocket connections/);
});

// ── Layer 1: the whole run ──────────────────────────────────────────────────

test("a run checks the browser, the addresses Learn names, the lab's own addresses without repeats, and the WebSocket", async () => {
  const looked = [];
  const report = await runChecks({
    browser: "Edge 131",
    labHosts: ["contoso.sharepoint.com", "login.microsoftonline.com", "*.dynamics.com"],
    hosts: ["Contoso.SharePoint.com", "extra.example.com"],
    io: { lookup: async (host) => looked.push(host), connect: async () => ({ ms: 1 }), WebSocketImpl: null },
  });
  const ids = report.results.map((r) => r.id);
  assert.equal(ids[0], "browser");
  assert.equal(ids.at(-1), "websocket");
  for (const named of NAMED_HOSTS) assert.ok(ids.includes(`host:${named.host}`), named.host);
  assert.equal(ids.filter((id) => id === "host:login.microsoftonline.com").length, 1, "a host listed twice is checked once");
  assert.equal(ids.filter((id) => id.toLowerCase() === "host:contoso.sharepoint.com").length, 1, "and the case of the name does not matter");
  assert.ok(ids.includes("host:*.dynamics.com") && report.results.find((r) => r.id === "host:*.dynamics.com").status === "notrun");
  assert.ok(!looked.includes("*.dynamics.com"));
  assert.equal(report.results.find((r) => r.id === "websocket").status, "notrun");
  assert.equal(report.summary.fix, 0);
  assert.equal(report.summary.go, true);
  assert.equal(summarize([{ status: "fix" }, { status: "pass" }]).go, false);
  assert.equal(summarize([{ status: "notrun" }]).go, false, "nothing proved is not GO");
  assert.equal(report.checkedOn, "2026-12-07");
});

test("a browser that is not one this check knows is NOT RUN with how to say it", async () => {
  const report = await runChecks({ browser: "Netscape", io: { lookup: async () => ({}), connect: async () => ({ ms: 1 }), WebSocketImpl: null } });
  assert.equal(report.results[0].status, "notrun");
  assert.match(report.results[0].fix, /"Edge 131"/);
});

test("the report says the Copilot Studio allow list is not confirmed complete, and names a Learn page for the checks", async () => {
  const report = await runChecks({ browser: "Chrome 124", io: { lookup: async () => Promise.reject(Object.assign(new Error("x"), { code: "ENOTFOUND" })), connect: async () => ({ ms: 1 }), WebSocketImpl: null } });
  const text = formatReport(report);
  assert.match(ALLOW_LIST_NOTE, /NOT confirmed complete on Microsoft Learn/);
  assert.ok(text.includes(ALLOW_LIST_NOTE));
  assert.match(text, /FIX +Address login\.microsoftonline\.com/);
  assert.match(text, /NO-GO for this computer/);
  assert.match(text, /proxy/);
  for (const url of text.match(/https:\/\/\S+/g) || []) assert.match(new URL(url).hostname, /^learn\.microsoft\.com$/, url);
  assert.doesNotMatch(text, /[\u{1F300}-\u{1FAFF}\u2705\u274C]/u, "no emoji");
});

test("the local check's command line validates its flags and exits 2 for a usage error", () => {
  assert.deepEqual(parseArgs(["--host", "a.example.com", "--host=b.example.com", "--json"]), { hosts: ["a.example.com", "b.example.com"], json: true });
  assert.throws(() => parseArgs(["--nope"]), /Unknown flag --nope/);
  assert.throws(() => parseArgs(["--host"]), /--host needs a value/);
  assert.throws(() => parseArgs(["stray"]), /Unexpected argument/);
  assert.throws(() => parseArgs(["--timeout", "5"]), /between 500 and 120000/);
  const run = (args) => {
    try {
      return { status: 0, stdout: execFileSync(process.execPath, [join(TOOLS, "class-readiness.mjs"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "" };
    } catch (err) {
      return { status: err.status, stdout: String(err.stdout), stderr: String(err.stderr) };
    }
  };
  assert.equal(run(["--help"]).status, 0);
  const bad = run(["--timeout", "5"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--timeout must be between/);
  assert.equal(run(["--lab", "no-such-folder"]).status, 2);
});

// ── Layer 2: Graph ──────────────────────────────────────────────────────────

const BASE = "https://graph.test";
const TOKEN = "token-that-must-never-appear";
const GROUP = "11111111-2222-3333-4444-555555555555";
const json = (status, body) => ({ status, json: async () => body });

/** A Graph stand-in that records every request and answers from `routes`. */
function fakeGraph(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", headers: init.headers, body: init.body });
    for (const [pattern, answer] of routes) if (pattern.test(String(url))) return typeof answer === "function" ? answer(String(url), init) : answer;
    return json(404, { error: { code: "Request_ResourceNotFound" } });
  };
  return { calls, fetchImpl };
}
const licenses = (...skus) => json(200, { value: skus.map((skuPartNumber) => ({ skuPartNumber })) });

test("the license check is PASS with the user license, FIX with the viral trial (even beside the user license), and NOT RUN with neither", async () => {
  const run = async (answer) => {
    const g = fakeGraph([[/licenseDetails/, answer]]);
    return { result: await checkLicenses({ user: "attendee1@example.test", token: TOKEN, base: BASE, fetchImpl: g.fetchImpl }), g };
  };
  const pass = await run(licenses("VIRTUAL_AGENT_USL", "ENTERPRISEPACK"));
  assert.equal(pass.result.status, "pass");
  assert.equal(pass.g.calls[0].method, "GET");
  assert.equal(pass.g.calls[0].url, `${BASE}/v1.0/users/attendee1%40example.test/licenseDetails?$select=skuPartNumber`);
  assert.equal(pass.g.calls[0].headers.Authorization, `Bearer ${TOKEN}`);

  const trial = await run(licenses("virtual_agent_usl", "CCIBOTS_PRIVPREV_VIRAL"));
  assert.equal(trial.result.status, "fix", "the viral trial overrides the user license");
  assert.match(trial.result.detail, /cannot publish/);
  assert.match(trial.result.fix, /remove the viral trial license/);

  const neither = await run(licenses("ENTERPRISEPACK"));
  assert.equal(neither.result.status, "notrun");
  assert.match(neither.result.detail, /pay-as-you-go/);
  assert.deepEqual(SKU, { viralTrial: "CCIBOTS_PRIVPREV_VIRAL", userLicense: "VIRTUAL_AGENT_USL" });
});

test("the license check follows next-page links on the Graph address only, and never sends the token elsewhere", async () => {
  const g = fakeGraph([
    [/licenseDetails\?\$select/, json(200, { value: [{ skuPartNumber: "A" }], "@odata.nextLink": `${BASE}/v1.0/users/u/licenseDetails?$skiptoken=2` })],
    [/skiptoken=2/, json(200, { value: [{ skuPartNumber: "VIRTUAL_AGENT_USL" }], "@odata.nextLink": "https://evil.test/steal" })],
  ]);
  const result = await checkLicenses({ user: "u", token: TOKEN, base: BASE, fetchImpl: g.fetchImpl });
  assert.equal(result.status, "pass", "the second page was read");
  assert.equal(g.calls.length, 2);
  assert.ok(g.calls.every((c) => c.url.startsWith(`${BASE}/`)), "no request to another address");
});

test("a Graph error becomes NOT RUN with the permission Learn says is needed, never a FIX and never the token", async () => {
  const cases = [
    [401, /did not accept the access token/, /GRAPH_ACCESS_TOKEN/],
    [403, /not allowed to read/, /LicenseAssignment\.Read\.All/],
    [404, /did not find that user/, /user principal name/],
    [500, /status 500/, /by hand/],
  ];
  for (const [status, detail, fix] of cases) {
    const g = fakeGraph([[/licenseDetails/, json(status, { error: { code: "Some_Code", message: `secret ${TOKEN}` } })]]);
    const result = await checkLicenses({ user: "u", token: TOKEN, base: BASE, fetchImpl: g.fetchImpl });
    assert.equal(result.status, "notrun", String(status));
    assert.match(result.detail, detail);
    assert.match(result.fix, fix);
    assert.ok(!JSON.stringify(result).includes(TOKEN), "the answer's message is not copied");
  }
  assert.match((await checkLicenses({ user: "u", token: TOKEN, base: BASE, fetchImpl: async () => json(403, {}) })).fix, /License Administrator/);
  const down = await graphRequest({ url: `${BASE}/x`, token: TOKEN, fetchImpl: async () => Promise.reject(new Error(`boom ${TOKEN}`)) });
  assert.deepEqual(down, { error: "the request could not be sent" }, "a network error does not carry the token");
  const timeout = await graphRequest({ url: `${BASE}/x`, token: TOKEN, fetchImpl: async () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })) });
  assert.equal(timeout.error, "no answer in time");
});

test("the authors-group check asks Graph for the one group and is PASS for a member, FIX for a non-member, NOT RUN without a group", async () => {
  const member = fakeGraph([[/checkMemberGroups/, json(200, { value: [GROUP.toUpperCase()] })]]);
  const pass = await checkAuthorsGroup({ user: "u@example.test", groupId: GROUP, token: TOKEN, base: BASE, fetchImpl: member.fetchImpl });
  assert.equal(pass.status, "pass", "group ids are compared without regard to case");
  assert.equal(member.calls[0].method, "POST");
  assert.equal(member.calls[0].url, `${BASE}/v1.0/users/u%40example.test/checkMemberGroups`);
  assert.deepEqual(JSON.parse(member.calls[0].body), { groupIds: [GROUP] });

  const outside = fakeGraph([[/checkMemberGroups/, json(200, { value: [] })]]);
  const fix = await checkAuthorsGroup({ user: "u", groupId: GROUP, token: TOKEN, base: BASE, fetchImpl: outside.fetchImpl });
  assert.equal(fix.status, "fix");
  assert.match(fix.fix, /Add the account to the group/);

  const none = await checkAuthorsGroup({ user: "u", token: TOKEN, base: BASE, fetchImpl: () => assert.fail("no request without a group") });
  assert.equal(none.status, "notrun");
  assert.match(none.detail, /pay-as-you-go/);

  const denied = await checkAuthorsGroup({ user: "u", groupId: GROUP, token: TOKEN, base: BASE, fetchImpl: async () => json(403, {}) });
  assert.match(denied.fix, /GroupMember\.Read\.All/);
});

test("a tenant run checks each account, skips the Standard-only checks for the Microsoft Copilot harness, and lists what stays manual", async () => {
  const g = fakeGraph([
    [/licenseDetails/, licenses("VIRTUAL_AGENT_USL")],
    [/checkMemberGroups/, json(200, { value: [GROUP] })],
  ]);
  const standard = await runTenantChecks({ users: ["a@example.test", "b@example.test"], authorsGroupId: GROUP, token: TOKEN, graphBase: BASE, fetchImpl: g.fetchImpl });
  const ids = standard.results.map((r) => r.id);
  assert.deepEqual(ids.slice(0, 4), ["licenses:a@example.test", "authors-group:a@example.test", "licenses:b@example.test", "authors-group:b@example.test"]);
  assert.deepEqual(ids.slice(4), MANUAL_ITEMS.map((m) => m.id));
  assert.ok(standard.results.slice(4).every((r) => r.status === "notrun"), "a manual item is never called PASS or FIX");
  assert.deepEqual([standard.summary.pass, standard.summary.fix], [4, 0]);

  const copilot = await runTenantChecks({ users: ["a@example.test"], harness: "microsoft-copilot", token: "", graphBase: BASE, fetchImpl: () => assert.fail("no Graph request for the Microsoft Copilot harness") });
  assert.equal(copilot.results[0].status, "notrun");
  assert.match(copilot.results[0].detail, /do not apply to the Microsoft Copilot harness/);
  assert.equal(copilot.results.length, 1 + MANUAL_ITEMS.length);

  const manual = MANUAL_ITEMS.find((m) => m.id === "manual:restricted-search");
  assert.match(manual.where, /Get-SPOTenantRestrictedSearchMode/);
  assert.match(manual.where, /retiring/);
  for (const id of ["manual:credits", "manual:publish-setting", "manual:data-policies", "manual:conditional-access", "manual:teams-policies"]) assert.ok(MANUAL_ITEMS.some((m) => m.id === id), id);
  assert.ok(!JSON.stringify(standard).includes(TOKEN), "the token is not in the report");
});

test("the tenant report marks what is by hand, names only Learn pages, and keeps the sheet as the place for the rest", async () => {
  const g = fakeGraph([[/licenseDetails/, licenses("CCIBOTS_PRIVPREV_VIRAL")]]);
  const report = await runTenantChecks({ users: ["a@example.test"], token: TOKEN, graphBase: BASE, fetchImpl: g.fetchImpl });
  const text = formatTenantReport(report);
  assert.match(text, /FIX +Licenses of a@example\.test/);
  assert.match(text, /By hand: .*Get-SPOTenantRestrictedSearchMode/);
  assert.match(text, /NO-GO for the tenant checks/);
  assert.match(text, /readiness sheet/);
  for (const url of text.match(/https:\/\/\S+/g) || []) assert.match(new URL(url).hostname, /^learn\.microsoft\.com$/, url);
  assert.ok(!text.includes(TOKEN));
});

test("the tenant check's command line refuses a token on the command line, a bad group id, and a missing token", () => {
  assert.deepEqual(parseTenantArgs(["--user", "a@example.test", "--user=b@example.test", "--authors-group-id", GROUP, "--harness", "standard"]).users, ["a@example.test", "b@example.test"]);
  assert.throws(() => parseTenantArgs(["--token", TOKEN]), /Unknown flag --token/);
  assert.throws(() => parseTenantArgs(["--authors-group-id", "not-a-guid"]), /object id/);
  assert.throws(() => parseTenantArgs(["--harness", "other"]), /standard or microsoft-copilot/);
  assert.throws(() => parseTenantArgs(["--graph-base", "http://graph.test"]), /https address/);
  assert.throws(() => parseTenantArgs(["--user", "has space"]), /user principal name/);
  assert.throws(() => parseTenantArgs(["--timeout", "10"]), /between 1000 and 120000/);
  const run = (args, env = {}) => {
    try {
      return { status: 0, stdout: execFileSync(process.execPath, [join(TOOLS, "tenant-readiness.mjs"), ...args], { encoding: "utf8", env: { ...process.env, GRAPH_ACCESS_TOKEN: "", ...env }, stdio: ["ignore", "pipe", "pipe"] }), stderr: "" };
    } catch (err) {
      return { status: err.status, stdout: String(err.stdout), stderr: String(err.stderr) };
    }
  };
  assert.equal(run(["--help"]).status, 0);
  assert.match(run([]).stderr, /at least one attendee test account/);
  const noToken = run(["--user", "a@example.test"]);
  assert.equal(noToken.status, 2);
  assert.match(noToken.stderr, /GRAPH_ACCESS_TOKEN/);
  const copilot = run(["--user", "a@example.test", "--harness", "microsoft-copilot"]);
  assert.equal(copilot.status, 0, "no token is needed when no Graph request is made");
  assert.match(copilot.stdout, /NOT RUN +Licenses of a@example\.test/);
});
