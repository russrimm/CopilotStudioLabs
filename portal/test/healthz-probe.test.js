/**
 * The container health probes (infra/modules/container-app.bicep) lean on GET /healthz. This runs the real portal in a
 * child process against a local stand-in for Azure Blob (no Azure, no real storage, throwaway folders, ports 3241 to
 * 3245) and checks what the probe timings assume:
 *
 *  - /healthz is cheap: it answers from memory and local disk and never calls Blob, so a slow or failing storage
 *    account cannot make a probe fail and restart the only replica.
 *  - While the startup restore from Blob is running the portal may not be listening yet (that is why the startup probe
 *    waits about five minutes); it must never answer 200 before the restore has finished, and once it answers, the
 *    restore is complete and /healthz says so.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORTAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cleanups = [];

after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean();
    } catch {
      /* best effort */
    }
  }
});

function probePort(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(0));
    probe.listen(port, "127.0.0.1", () => {
      const { port: bound } = probe.address();
      probe.close(() => resolve(bound));
    });
  });
}

async function freePort() {
  for (let port = 3241; port <= 3245; port += 1) {
    const got = await probePort(port);
    if (got) return got;
  }
  return probePort(0);
}

/** Just enough of the Blob REST API for a hydrate: one list page and downloads. The list can be held open. */
async function startFakeBlob({ blobCount, getDelayMs = 0 }) {
  const names = Array.from({ length: blobCount }, (_, index) => `generated-labs/lab-${String(index).padStart(4, "0")}/index.html`);
  const stats = { list: 0, get: 0, other: 0 };
  let release = () => {};
  let gate = Promise.resolve();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.searchParams.get("comp") === "list") {
      stats.list += 1;
      await gate;
      const items = names.map((name) => `<Blob><Name>${name}</Name></Blob>`).join("");
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(`<EnumerationResults><Blobs>${items}</Blobs><NextMarker></NextMarker></EnumerationResults>`);
      return;
    }
    if (req.method === "GET") {
      stats.get += 1;
      if (getDelayMs) await new Promise((resolve) => setTimeout(resolve, getDelayMs));
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<p>lab</p>");
      return;
    }
    stats.other += 1;
    req.resume();
    res.writeHead(req.method === "PUT" ? 201 : 202);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return {
    stats,
    endpoint: `http://127.0.0.1:${server.address().port}`,
    holdList() {
      gate = new Promise((resolve) => {
        release = resolve;
      });
    },
    releaseList: () => release(),
  };
}

function startPortal(blobEndpoint, port) {
  const root = mkdtempSync(path.join(tmpdir(), "healthz-probe-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const storage = path.join(root, "storage");
  const localAppData = path.join(root, "localappdata");
  mkdirSync(localAppData, { recursive: true });
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...process.env,
      LOCALAPPDATA: localAppData,
      PORT: String(port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      PORTAL_STORAGE_ROOT: storage,
      PORTAL_DATA_DIR: path.join(storage, "data"),
      LAB_BUILDER_OUTPUT_DIR: path.join(storage, "generated-labs"),
      FEATURE_TOUR_SCREENSHOTS_DIR: path.join(storage, "screenshots"),
      PORTAL_STORAGE_BACKEND: "azure-blob",
      AZURE_STORAGE_BLOB_ENDPOINT: blobEndpoint,
      AZURE_STORAGE_BLOB_CONTAINER: "portalstate",
      AZURE_STORAGE_BEARER_TOKEN: "test-token",
      AZURE_STORAGE_SYNC_DEBOUNCE_MS: "40",
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LAB_BUILDER_TOPICS_DISABLED: "1",
      CAPTURE_STARTUP_SCAN: "off",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-1500)));
  cleanups.push(() => child.kill());
  return { child, stderr: () => stderr, base: `http://127.0.0.1:${port}` };
}

async function tryHealthz(base) {
  try {
    const started = performance.now();
    const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2000) });
    return { status: res.status, body: await res.json(), ms: performance.now() - started };
  } catch {
    return null;
  }
}

test("/healthz never answers before the startup restore from Blob is done, and then says it is done", async () => {
  const blob = await startFakeBlob({ blobCount: 24, getDelayMs: 20 });
  blob.holdList();
  const port = await freePort();
  const portal = startPortal(blob.endpoint, port);

  // The restore is held at its first request, so every probe in this window is a startup-probe attempt.
  const heldUntil = Date.now() + 1500;
  const during = [];
  while (Date.now() < heldUntil) {
    assert.equal(portal.child.exitCode, null, `the portal exited early: ${portal.stderr()}`);
    const answer = await tryHealthz(portal.base);
    if (answer) during.push(answer);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const answer of during) {
    assert.equal(answer.body.storage.blobSync.hydrated, false, "an answer before the restore finished must not claim it did");
  }
  assert.equal(blob.stats.get, 0, "nothing was downloaded while the list request was held");

  blob.releaseList();
  const deadline = Date.now() + 30000;
  let ready = null;
  while (!ready) {
    assert.equal(portal.child.exitCode, null, `the portal exited early: ${portal.stderr()}`);
    assert.ok(Date.now() < deadline, `the portal never became healthy: ${portal.stderr()}`);
    const answer = await tryHealthz(portal.base);
    if (answer?.status === 200 && answer.body.storage.blobSync.hydrated) ready = answer;
    else await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready.body.status, "ok");
  assert.equal(ready.body.storage.blobSync.enabled, true);
  assert.equal(ready.body.storage.blobSync.hydratedFiles, 24, "every blob was restored before the first healthy answer");
  assert.equal(blob.stats.get, 24);
});

test("/healthz is cheap: it answers fast and makes no Blob request, so a slow storage account cannot fail a probe", async () => {
  const blob = await startFakeBlob({ blobCount: 3 });
  const port = await freePort();
  const portal = startPortal(blob.endpoint, port);
  const deadline = Date.now() + 30000;
  for (;;) {
    assert.equal(portal.child.exitCode, null, `the portal exited early: ${portal.stderr()}`);
    assert.ok(Date.now() < deadline, `the portal did not start: ${portal.stderr()}`);
    if ((await tryHealthz(portal.base))?.status === 200) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // Let any startup sync pass finish so the baseline is quiet.
  let quietSince = Date.now();
  let last = JSON.stringify(blob.stats);
  while (Date.now() - quietSince < 700) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = JSON.stringify(blob.stats);
    if (now !== last) {
      last = now;
      quietSince = Date.now();
    }
  }
  const before = { ...blob.stats };

  // From here Blob answers nothing: a probe that depended on it would now hang or fail.
  blob.holdList();
  const timings = [];
  for (let call = 0; call < 40; call += 1) {
    const answer = await tryHealthz(portal.base);
    assert.equal(answer?.status, 200);
    assert.equal(answer.body.status, "ok");
    timings.push(answer.ms);
  }
  blob.releaseList();
  assert.deepEqual(blob.stats, before, "forty probes caused no Blob request of any kind");
  assert.ok(Math.max(...timings) < 1000, `the slowest of 40 probes took ${Math.round(Math.max(...timings))} ms; the probes allow 5 s`);
});
