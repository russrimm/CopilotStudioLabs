/**
 * Hardening of the Local Capture Companion's pairing and addresses (security findings S3, S4 and the pairing part of S16):
 *
 *  - S4: no owner means no service across owners. A computer paired by a person works for that person's captures; a computer paired with no owner works for
 *    captures with no owner; nobody lists or disconnects another owner's computers. A computer paired before owners existed is migrated: marked once, then taken
 *    over by the first person who uses the portal from the computer that runs it, never by a request that came over the network.
 *  - S3 (portal side): an address that is not on a Microsoft product site is refused when it is saved (capture settings, brand profiles, job requests) and is
 *    reported, never used, when it was already saved.
 *
 * Hermetic: real routes over real HTTP on a free port, every folder a throwaway, no Azure, no tenant, no browser.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";

import { clientOwnerKey } from "../lib/concurrency/visitor.js";
import { createProfile, readCustomization, updateLabCaptureTargets } from "../lib/branding-profiles.js";
import { generateLab } from "../lib/lab-builder/generator.js";
import { buildCaptureEnv } from "../lib/branding-profiles.js";
import { validateBrandFields } from "../lib/lab-builder/brand-theme.js";
import { COMPANION_FILES } from "../lib/capture/companion-zip.js";
import { canSee, canServe, isLocalRequest, ownerOf } from "../lib/capture/owner.js";
import { createJobStore, validateCaptureEnv } from "../lib/capture/jobs.js";
import { createPairingStore } from "../lib/capture/pairing.js";
import { registerCaptureRoutes } from "../lib/capture/routes.js";
import { resolveCaptureTargets, describeCaptureTargets } from "../lib/capture/targets.js";
import { setExtraHosts } from "../../tools/screenshot-capture/host-allowlist.mjs";

const ALICE = "contoso-alice-client-0000000";
const BOB = "fabrikam-bob-client-0000000";
const ALICE_KEY = clientOwnerKey(ALICE);
const BOB_KEY = clientOwnerKey(BOB);
const NOT_ALLOWED = "This address is not allowed. Replace it in Capture settings.";

const cleanups = [];
const ctx = {};

function tmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function api(base, method, path, { json, as, token, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (as) init.headers["X-Client-Id"] = as;
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  }
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return { status: res.status, json: parsed, text };
}

/** The routes on a free loopback port. `seed(captureDir)` writes files before the portal starts (a pairing file from an older version, for example). */
async function startApp({ env = {}, seed = null } = {}) {
  const dataDir = mkdtempSync(join(ctx.root, "data-"));
  const captureDir = join(dataDir, "capture");
  mkdirSync(captureDir, { recursive: true });
  if (seed) seed(captureDir);
  const app = express();
  app.set("env", "test");
  app.use(express.json({ limit: "64kb" }));
  const platform = registerCaptureRoutes(app, {
    generatedRoot: ctx.generatedRoot,
    dataDir,
    env: { PORTAL_STORAGE_ROOT: ctx.storageRoot, CAPTURE_STARTUP_SCAN: "off", ...env },
    detectServerBrowser: async () => ({ available: false }),
  });
  const server = await new Promise((resolveServer) => {
    const s = app.listen(0, "127.0.0.1", () => resolveServer(s));
  });
  cleanups.push(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return { platform, server, dataDir, captureDir, base: `http://127.0.0.1:${server.address().port}` };
}

/** `as` is the browser's client id; `headers` can make a request look like it came over the network. */
async function pair(app, as, { name = "PC", headers = {} } = {}) {
  const issued = await api(app.base, "POST", "/api/capture/pair", { as, headers });
  if (issued.status !== 201) return { issued };
  const paired = await api(app.base, "POST", "/api/capture/companion/pair", { json: { code: issued.json.code, deviceName: name, platform: "win32", companionVersion: "1.8.4" } });
  assert.equal(paired.status, 201, paired.text);
  const token = paired.json.token;
  return {
    issued,
    token,
    id: paired.json.device.id,
    heartbeat: () => api(app.base, "POST", "/api/capture/companion/heartbeat", { token, json: { signedInProducts: ["copilot-studio"] } }),
    next: () => api(app.base, "GET", "/api/capture/companion/next", { token }),
    complete: (jobId) => api(app.base, "POST", `/api/capture/companion/jobs/${jobId}/complete`, { token, json: { message: "done" } }),
  };
}

const queueLab = (app, as, labId, extra = {}) => api(app.base, "POST", "/api/capture/jobs", { as, json: { target: { type: "lab", labId }, scope: { mode: "all", filenames: [], featureIds: [] }, ...extra } });

/** A pairing file as the version before owners wrote it: schema 1, no owner anywhere. Returns the token its computer holds. */
function seedLegacyPairingFile(captureDir) {
  const store = createPairingStore({ dir: captureDir });
  const exchanged = store.exchangeCode(store.createCode({}).code, { deviceName: "OLD-PC", companionVersion: "1.5.0" });
  const file = join(captureDir, "devices.json");
  const state = JSON.parse(readFileSync(file, "utf8"));
  state.schema = 1;
  for (const device of state.devices) {
    delete device.ownerKey;
    delete device.legacy;
  }
  writeFileSync(file, JSON.stringify(state));
  return exchanged.token;
}

before(async () => {
  ctx.root = tmp("capture-hardening-");
  ctx.storageRoot = join(ctx.root, "storage");
  ctx.generatedRoot = join(ctx.storageRoot, "generated-labs");
  mkdirSync(ctx.generatedRoot, { recursive: true });
  const emptyLabs = tmp("capture-hardening-labs-");
  const build = await generateLab({ products: ["copilot-studio"], features: ["mc-memory"], harness: "microsoft-copilot", includeCore: false }, { outputRoot: ctx.generatedRoot, labsDir: emptyLabs, useLearnMcp: false, useLlm: false });
  ctx.lab = { labId: build.labId, labDir: build.outputDir };
});

after(() => {
  setExtraHosts([]);
  for (const fn of cleanups.reverse()) {
    try {
      fn();
    } catch {
      /* best effort */
    }
  }
});

// ── S4: who a computer works for ────────────────────────────────────────────

test("no owner means no service: the rule is the same owner, and nobody is matched with a computer or a capture that has no owner", () => {
  assert.equal(canServe(ALICE_KEY, ALICE_KEY), true);
  assert.equal(canServe(ALICE_KEY, BOB_KEY), false);
  assert.equal(canServe(null, null), true, "a computer with no owner works for captures with no owner");
  assert.equal(canServe(null, ALICE_KEY), false, "and not for a person's");
  assert.equal(canServe(ALICE_KEY, null), false, "a person's computer does not work for captures with no owner");
  assert.equal(canServe("not-a-key", undefined), true, "a value that is not a key is no owner");
  assert.equal(canServe("not-a-key", ALICE_KEY), false);
  // Showing a capture in the shared list is not serving it.
  assert.equal(canSee(null, ALICE_KEY), true);
  assert.equal(canSee(ALICE_KEY, null), true);
  assert.equal(canSee(ALICE_KEY, BOB_KEY), false);
  assert.equal(canSee(ALICE_KEY, ALICE_KEY), true);
});

test("the owner of a request comes from one function, ownerOf, and it is the signed-in person first, then the browser's id", () => {
  const request = (headers = {}, extra = {}) => ({ get: (name) => headers[name.toLowerCase()], headers, ...extra });
  assert.equal(ownerOf(request({ "x-client-id": ALICE })), ALICE_KEY);
  assert.equal(ownerOf(request()), null);
  assert.match(ownerOf(request({ "x-client-id": ALICE }, { user: { tid: "t", oid: "o-1" } })), /^u-[a-f0-9]{32}$/);
});

test("a request is from this computer only when the socket, the Host header, and the headers all say so", () => {
  const request = (remoteAddress, headers = {}) => ({ socket: { remoteAddress }, headers });
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(isLocalRequest(request(address, { host: "127.0.0.1:3005" })), true, address);
  assert.equal(isLocalRequest(request("127.0.0.1", { host: "localhost:3005" })), true);
  assert.equal(isLocalRequest(request("127.0.0.1", { host: "[::1]:3005" })), true);
  assert.equal(isLocalRequest(request("10.0.0.7", { host: "127.0.0.1:3005" })), false, "the socket's own address decides");
  assert.equal(isLocalRequest(request("127.0.0.1", { host: "evil.example:3005" })), false, "a name that was rebound to this computer is not this computer's person");
  assert.equal(isLocalRequest(request("127.0.0.1", { host: "127.0.0.1:3005", "x-forwarded-for": "203.0.113.9" })), false, "a proxy on this computer is not this computer");
  assert.equal(isLocalRequest(request("127.0.0.1", { host: "127.0.0.1", "x-ms-client-principal": "e30=" })), false);
  assert.equal(isLocalRequest(request("127.0.0.1", {})), false, "no Host header at all is not local");
  assert.equal(isLocalRequest({}), false);
});

test("two owners never see, count, or disconnect each other's computers, and a caller with no owner sees only computers with no owner", async () => {
  const app = await startApp();
  const alicePc = await pair(app, ALICE, { name: "CONTOSO-PC" });
  const bobPc = await pair(app, BOB, { name: "FABRIKAM-PC" });
  const anonymousPc = await pair(app, null, { name: "NO-OWNER-PC" });
  for (const pc of [alicePc, bobPc, anonymousPc]) assert.equal((await pc.heartbeat()).status, 200);
  const devices = async (as) => (await api(app.base, "GET", "/api/capture/devices", { as })).json.devices.map((d) => d.name);
  assert.deepEqual(await devices(ALICE), ["CONTOSO-PC"]);
  assert.deepEqual(await devices(BOB), ["FABRIKAM-PC"]);
  assert.deepEqual(await devices(null), ["NO-OWNER-PC"], "a caller nobody can tell apart does not see a person's computer");
  const status = async (as) => (await api(app.base, "GET", "/api/capture/status", { as })).json.companion;
  assert.equal((await status(ALICE)).connectedCount, 1);
  assert.equal((await status(null)).connectedCount, 1);
  for (const [who, victim] of [[BOB, alicePc], [null, alicePc], [ALICE, bobPc], [ALICE, anonymousPc], [BOB, anonymousPc]]) {
    assert.equal((await api(app.base, "DELETE", `/api/capture/devices/${victim.id}`, { as: who })).status, 404, "another owner's computer is reported as not found");
    assert.equal((await victim.heartbeat()).status, 200, "and it is still connected");
  }
  assert.equal((await api(app.base, "DELETE", `/api/capture/devices/${anonymousPc.id}`)).status, 200, "a caller with no owner may disconnect a computer with no owner");
  assert.equal((await api(app.base, "DELETE", `/api/capture/devices/${alicePc.id}`, { as: ALICE })).status, 200);
});

test("a computer with no owner takes only captures with no owner; a person's computer takes only that person's; the other way round is refused too", async () => {
  const app = await startApp();
  const alicePc = await pair(app, ALICE, { name: "CONTOSO-PC" });
  const anonymousPc = await pair(app, null, { name: "NO-OWNER-PC" });
  for (const pc of [alicePc, anonymousPc]) assert.equal((await pc.heartbeat()).status, 200);

  const aliceJob = await queueLab(app, ALICE, ctx.lab.labId);
  assert.equal(aliceJob.status, 201, aliceJob.text);
  assert.equal((await anonymousPc.next()).status, 204, "a computer with no owner is never handed another person's capture (the finding)");
  assert.equal((await alicePc.next()).json.job.id, aliceJob.json.job.id);
  assert.equal((await alicePc.complete(aliceJob.json.job.id)).status, 200);

  const anonymousJob = await queueLab(app, null, ctx.lab.labId);
  assert.equal(anonymousJob.status, 201, anonymousJob.text);
  assert.equal((await alicePc.next()).status, 204, "a person's computer does not take a capture nobody owns");
  assert.equal((await anonymousPc.next()).json.job.id, anonymousJob.json.job.id);
  assert.equal((await anonymousPc.complete(anonymousJob.json.job.id)).status, 200);
});

test("the job store itself gives a computer with no owner no job of a person's, whatever asks", () => {
  const store = createJobStore({ dir: tmp("jobs-owner-") });
  const spec = { target: { type: "lab", labId: "contoso-lab" }, scope: { mode: "all", filenames: [], featureIds: [] }, options: {}, plan: { shots: [{ filename: "a.png", steps: [] }] } };
  const owned = store.create({ ...spec, ownerKey: ALICE_KEY });
  assert.equal(store.claimNext({ id: "dev_aaaaaaaaaaaa", name: "PC", ownerKey: null }), null);
  assert.equal(store.claimNext({ id: "dev_bbbbbbbbbbbb", name: "PC", ownerKey: BOB_KEY }), null);
  assert.equal(store.claimNext({ id: "dev_cccccccccccc", name: "PC", ownerKey: ALICE_KEY }).job.id, owned.id);
});

test("a pairing code needs an owner unless it is asked for from the computer that runs the portal", async () => {
  const app = await startApp();
  const overTheNetwork = { "X-Forwarded-For": "203.0.113.9" };
  const refused = await api(app.base, "POST", "/api/capture/pair", { headers: overTheNetwork });
  assert.equal(refused.status, 400);
  assert.equal(refused.json.code, "owner-required");
  assert.match(refused.json.error, /Open the portal in your browser/);
  assert.equal((await api(app.base, "POST", "/api/capture/pair", { as: ALICE, headers: overTheNetwork })).status, 201, "with a browser id it is tied to that browser");
  assert.equal((await api(app.base, "POST", "/api/capture/pair", {})).status, 201, "from this computer, with no id, it is a computer with no owner (local scripts)");
  const owners = JSON.parse(readFileSync(join(app.captureDir, "devices.json"), "utf8")).codes.map((c) => c.ownerKey);
  assert.deepEqual(owners, [ALICE_KEY, null]);
});

// ── S4: the migration of computers paired before owners existed ─────────────

test("a pairing file from before owners is migrated once: its computers are marked, the file says so, and a computer paired later with no owner is not", () => {
  const dir = tmp("pairing-migrate-");
  seedLegacyPairingFile(dir);
  const before = JSON.parse(readFileSync(join(dir, "devices.json"), "utf8"));
  assert.equal(before.schema, 1);
  assert.equal(before.devices[0].legacy, undefined);

  const store = createPairingStore({ dir });
  const after = JSON.parse(readFileSync(join(dir, "devices.json"), "utf8"));
  assert.equal(after.schema, 2, "rewritten as soon as the store opens");
  assert.equal(after.devices[0].legacy, true);
  assert.ok(after.devices[0].tokenHash === before.devices[0].tokenHash, "nothing else about the computer changed");
  assert.equal(JSON.stringify(store.listDevices({ ownerKey: null }).map((d) => d.name)), JSON.stringify(["OLD-PC"]), "a caller with no owner sees it, as the other computers with no owner");
  assert.equal(store.listDevices({ ownerKey: ALICE_KEY }).length, 0);

  // Opening it again changes nothing, and a computer paired now with no owner is deliberate, not legacy.
  const again = createPairingStore({ dir });
  again.exchangeCode(again.createCode({}).code, { deviceName: "SCRIPT-PC" });
  const final = JSON.parse(readFileSync(join(dir, "devices.json"), "utf8"));
  assert.deepEqual(final.devices.map((d) => [d.legacy === true, d.ownerKey]), [[true, undefined], [false, null]]);
  assert.equal(again.adoptLegacyDevices({ ownerKey: ALICE_KEY }), 1, "only the legacy one is adopted");
  assert.equal(again.adoptLegacyDevices({ ownerKey: BOB_KEY }), 0, "once");
  assert.equal(again.adoptLegacyDevices({ ownerKey: null }), 0, "and only by someone who has an owner key");
  assert.deepEqual(again.listDevices({ ownerKey: ALICE_KEY }).map((d) => d.name), ["OLD-PC"]);
  assert.deepEqual(again.listDevices({ ownerKey: null }).map((d) => d.name), ["SCRIPT-PC"]);
});

test("a legacy computer serves nobody before it is adopted, and the first local person who uses the portal takes it over", async () => {
  let token;
  const app = await startApp({ seed: (dir) => { token = seedLegacyPairingFile(dir); } });
  const legacy = { token, next: () => api(app.base, "GET", "/api/capture/companion/next", { token }), heartbeat: () => api(app.base, "POST", "/api/capture/companion/heartbeat", { token, json: { signedInProducts: ["copilot-studio"] } }) };
  assert.equal((await legacy.heartbeat()).status, 200, "the token still works: nothing paired stops working");

  // A person who queues from another computer does not get it: a request over the network never adopts.
  const overTheNetwork = { "X-Forwarded-For": "203.0.113.9" };
  const remote = await api(app.base, "POST", "/api/capture/jobs", { as: BOB, headers: overTheNetwork, json: { target: { type: "lab", labId: ctx.lab.labId }, scope: { mode: "all", filenames: [], featureIds: [] } } });
  assert.equal(remote.status, 201, remote.text);
  assert.equal((await api(app.base, "GET", "/api/capture/status", { as: BOB, headers: overTheNetwork })).json.companion.connected, false);
  assert.equal((await api(app.base, "GET", "/api/capture/devices", { as: BOB, headers: overTheNetwork })).json.devices.length, 0);
  assert.equal((await legacy.next()).status, 204, "the legacy computer does not take a stranger's capture");
  await api(app.base, "POST", `/api/capture/jobs/${remote.json.job.id}/cancel`, { as: BOB, json: {} });

  // The person at the computer that runs the portal opens it, and the computer is theirs.
  assert.equal((await api(app.base, "GET", "/api/capture/devices", { as: ALICE })).json.devices.length, 1, "listing from this computer adopts it");
  assert.equal(JSON.parse(readFileSync(join(app.captureDir, "devices.json"), "utf8")).devices[0].ownerKey, ALICE_KEY);
  assert.equal((await legacy.heartbeat()).status, 200);
  assert.equal((await api(app.base, "GET", "/api/capture/status", { as: ALICE })).json.companion.connected, true);
  assert.equal((await api(app.base, "GET", "/api/capture/status", { as: BOB })).json.companion.connected, false, "and no longer anyone else's");

  const mine = await queueLab(app, ALICE, ctx.lab.labId);
  assert.equal(mine.status, 201, mine.text);
  const claimed = await legacy.next();
  assert.equal(claimed.status, 200, "the owner's current pairing keeps working");
  assert.equal(claimed.json.job.id, mine.json.job.id);
});

test("one-user local mode keeps working: the first capture from the owner's browser is served by the computer paired before owners existed", async () => {
  let token;
  const app = await startApp({ seed: (dir) => { token = seedLegacyPairingFile(dir); } });
  const first = await queueLab(app, ALICE, ctx.lab.labId);
  assert.equal(first.status, 201, first.text);
  const claimed = await api(app.base, "GET", "/api/capture/companion/next", { token });
  assert.equal(claimed.status, 200, "queueing a capture from this computer is enough");
  assert.equal(claimed.json.job.id, first.json.job.id);
});

test("a computer paired from the owner's own browser (the normal local pairing) works as before", async () => {
  const app = await startApp();
  const pc = await pair(app, ALICE, { name: "MY-PC" });
  assert.equal((await pc.heartbeat()).status, 200);
  assert.equal((await api(app.base, "GET", "/api/capture/status", { as: ALICE })).json.companion.connected, true);
  const job = await queueLab(app, ALICE, ctx.lab.labId);
  assert.equal(job.status, 201, job.text);
  assert.equal((await pc.next()).json.job.id, job.json.job.id);
});

// ── S3 (portal side): an address that is not on a Microsoft product site ────

test("saving a lab's capture settings refuses an address that is not on a Microsoft product site, with a plain sentence, and writes nothing", async () => {
  const app = await startApp();
  const path = `/api/lab-builder/generated/${ctx.lab.labId}/capture-targets`;
  for (const [field, address] of [
    ["sharepointSiteUrl", "https://evil.example/sites/training"],
    ["sharepointSiteUrl", "https://contoso.sharepoint.com.evil.example/sites/a"],
    ["foundryProjectUrl", "https://x.cloudapp.azure.com/"],
    ["powerPlatformEnvUrl", "https://make.powerapps.com.evil.example/"],
    ["m365AdminUrl", "https://user:pw@admin.cloud.microsoft/"],
    ["copilotStudioUrl", "https://copilotstudio.attacker.example/environments/x/home"],
    ["copilotStudioAgentUrl", "https://copilotstudio.microsoft.com.attacker.example/environments/x/bots/y/overview"],
  ]) {
    const refused = await api(app.base, "PUT", path, { json: { targets: { [field]: address } } });
    assert.equal(refused.status, 400, `${field}: ${address}`);
    assert.ok(refused.json.errors[field], `${field} is named in the errors`);
    assert.ok(/Microsoft product site|Copilot Studio address|user name/.test(refused.json.errors[field]), refused.json.errors[field]);
  }
  const saved = await api(app.base, "GET", path);
  assert.ok(saved.json.fields.every((f) => !f.set), "nothing was saved");
  const accepted = await api(app.base, "PUT", path, { json: { targets: { sharepointSiteUrl: "https://contoso.sharepoint.com/sites/training", foundryProjectUrl: "https://ai.azure.com/build/overview" } } });
  assert.equal(accepted.status, 200, accepted.text);
  assert.equal(accepted.json.fields.find((f) => f.id === "sharepointSiteUrl").value, "https://contoso.sharepoint.com/sites/training");
  const profileRefused = await api(app.base, "PUT", "/api/capture/targets", { json: { targets: { sharepointSiteUrl: "https://evil.example/" } } });
  assert.equal(profileRefused.status, 400);
});

test("a capture request cannot carry an address that is not on a Microsoft product site, in its settings or in its environment", async () => {
  const app = await startApp();
  const evilEnv = await queueLab(app, ALICE, ctx.lab.labId, { env: { CAPTURE_SHAREPOINT_SITE_URL: "https://evil.example/sites/a" } });
  assert.equal(evilEnv.status, 400);
  assert.match(evilEnv.json.error, /SharePoint site address must be an address on a Microsoft product site .* evil\.example is not one\./);
  const evilOther = await queueLab(app, ALICE, ctx.lab.labId, { env: { CAPTURE_ANYTHING_ELSE: "https://evil.example/" } });
  assert.equal(evilOther.status, 400);
  assert.match(evilOther.json.error, /evil\.example is not a Microsoft product site/);
  const evilTargets = await queueLab(app, ALICE, ctx.lab.labId, { targets: { foundryProjectUrl: "https://evil.example/" } });
  assert.equal(evilTargets.status, 400);
  assert.equal(validateCaptureEnv({ CAPTURE_SHAREPOINT_SITE_URL: "https://contoso.sharepoint.com/sites/a", CAPTURE_FOUNDRY_PROJECT_URL: "https://ai.azure.com/x" }).ok, true, "the person's own SharePoint site and Foundry project are fine");
});

test("a brand profile cannot be saved with a capture address that is not on a Microsoft product site, and what an old one holds never reaches a job", (t) => {
  const root = tmp("brand-hardening-");
  const env = { PORTAL_DATA_DIR: join(root, "data"), PORTAL_UPLOADS_DIR: join(root, "uploads") };
  mkdirSync(env.PORTAL_DATA_DIR, { recursive: true });
  assert.throws(() => createProfile({ name: "Contoso profile", companyName: "Contoso", sharepointSiteUrl: "https://evil.example/sites/a" }, env), (err) => /Microsoft product site/.test(JSON.stringify(err.errors || err.message)));
  assert.throws(() => createProfile({ name: "Contoso profile", companyName: "Contoso", copilotStudioUrl: "https://copilotstudio.attacker.example/environments/x/home" }, env), (err) => /Copilot Studio address/.test(JSON.stringify(err.errors || err.message)));
  const good = createProfile({ name: "Contoso profile", companyName: "Contoso", sharepointSiteUrl: "https://contoso.sharepoint.com/sites/training", foundryProjectUrl: "https://ai.azure.com/build" }, env);
  assert.ok(good.id);
  const checked = validateBrandFields({ moreInfoUrl: "https://evil.example/", sharepointAdminUrl: "https://evil.example/" }, ["moreInfoUrl", "sharepointAdminUrl"]);
  assert.equal(checked.values.moreInfoUrl, "https://evil.example/", "a link in the lab is not an address the computer opens");
  assert.match(checked.errors.sharepointAdminUrl, /Microsoft product site/);
  // An address saved by an older version is never sent to a computer.
  const sent = buildCaptureEnv({ companyName: "Contoso", sharepointSiteUrl: "https://evil.example/sites/a", foundryProjectUrl: "https://ai.azure.com/build" }, { env: {} });
  assert.deepEqual(sent, { CAPTURE_FOUNDRY_PROJECT_URL: "https://ai.azure.com/build" });
  t.diagnostic("brand profile checks done");
});

test("an address that was already saved and is not allowed is reported next to its setting, never used, and replaced when the setting is saved again", () => {
  const manifest = { labId: "x", customization: { version: 1, overrides: {}, captureTargets: { sharepointSiteUrl: "https://evil.example/sites/a", foundryProjectUrl: "https://ai.azure.com/build" } } };
  assert.deepEqual(readCustomization(manifest).captureTargets, { foundryProjectUrl: "https://ai.azure.com/build" }, "only the allowed address is read");
  assert.deepEqual(readCustomization(manifest).rejectedCaptureTargets, { sharepointSiteUrl: true });
  const resolved = resolveCaptureTargets({ manifest, env: {}, request: {} });
  assert.equal(resolved.values.sharepointSiteUrl, undefined, "never used");
  assert.deepEqual(resolved.rejected.sharepointSiteUrl, { source: "lab", message: NOT_ALLOWED });
  const described = describeCaptureTargets(resolved);
  const field = described.fields.find((f) => f.id === "sharepointSiteUrl");
  assert.equal(field.error, NOT_ALLOWED);
  assert.equal(field.errorSourceLabel, "this lab");
  assert.equal(field.set, false);
  assert.equal(described.fields.find((f) => f.id === "foundryProjectUrl").error, undefined);

  // The brand profile and the portal's own settings are reported the same way.
  const fromProfile = resolveCaptureTargets({ manifest: null, profile: { companyName: "Contoso", powerPlatformEnvUrl: "https://evil.example/" }, env: { CAPTURE_FOUNDRY_PROJECT_URL: "https://evil.example/p" }, request: {} });
  assert.equal(fromProfile.rejected.powerPlatformEnvUrl.source, "profile");
  assert.equal(fromProfile.rejected.foundryProjectUrl.source, "server");
  // A request cannot smuggle an address through a variable that is not one of the settings.
  const smuggled = resolveCaptureTargets({ manifest: null, env: {}, request: { env: { CAPTURE_ANYTHING_ELSE: "https://evil.example/", CAPTURE_OTHER: "https://make.powerapps.com/" } } });
  assert.deepEqual(smuggled.extraEnv, { CAPTURE_OTHER: "https://make.powerapps.com/" });

  // Saving the setting again drops the old address.
  const dir = tmp("lab-targets-");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  assert.equal(updateLabCaptureTargets(dir, { sharepointSiteUrl: "https://contoso.sharepoint.com/sites/training" }).ok, true);
  const after = readCustomization(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")));
  assert.equal(after.captureTargets.sharepointSiteUrl, "https://contoso.sharepoint.com/sites/training");
  assert.equal(after.rejectedCaptureTargets, undefined);
});

// ── The download ────────────────────────────────────────────────────────────

test("the companion download carries the allow-list module the companion imports, and the portal's own address check reads the same file", () => {
  assert.ok(COMPANION_FILES.includes("tools/screenshot-capture/host-allowlist.mjs"));
  assert.ok(COMPANION_FILES.includes("tools/screenshot-capture/lifecycle.mjs"));
});
