/**
 * Blob soft delete and blob versioning (infra/modules/storage.bicep) must not change what the portal's Blob mirror sees.
 * The fake store here keeps every overwritten or deleted copy as an earlier version, the way a storage account with
 * versioning and soft delete does, and answers the list call the way Azure does by default: current blobs only.
 *
 * Hermetic: no network, throwaway storage roots, fake token. The restore step is what an owner does with
 * `az storage blob copy start` from a version or `az storage blob undelete`; see docs/data-protection-and-recovery.md.
 */

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createBlobPersistence } from "../lib/blob-persistence.js";

const FAKE_ENDPOINT = "https://fake-account.blob.invalid";
const cleanups = [];

afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

function createVersionedBlobStore() {
  const current = new Map();
  const earlier = new Map();
  const listQueries = [];
  const stats = { deletes: 0, puts: 0 };

  function keepEarlier(name) {
    if (!earlier.has(name)) earlier.set(name, []);
    earlier.get(name).push(current.get(name));
  }

  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url);
    const method = init.method || "GET";
    if (parsed.searchParams.get("comp") === "list") {
      listQueries.push(parsed.search);
      const names = [...current.keys()].sort().map((name) => `<Blob><Name>${name}</Name></Blob>`).join("");
      return new Response(`<EnumerationResults><Blobs>${names}</Blobs><NextMarker></NextMarker></EnumerationResults>`, { status: 200 });
    }
    const name = decodeURIComponent(parsed.pathname.split("/").slice(2).join("/"));
    if (method === "PUT") {
      stats.puts += 1;
      if (current.has(name)) keepEarlier(name);
      current.set(name, Buffer.from(init.body));
      return new Response(null, { status: 201 });
    }
    if (method === "DELETE") {
      if (!current.has(name)) return new Response(null, { status: 404 });
      stats.deletes += 1;
      keepEarlier(name);
      current.delete(name);
      return new Response(null, { status: 202 });
    }
    return current.has(name) ? new Response(current.get(name), { status: 200 }) : new Response(null, { status: 404 });
  }

  return {
    current,
    earlier,
    listQueries,
    stats,
    fetchImpl,
    /** What the owner does: make the newest earlier version the current blob again. */
    restoreNewestEarlierVersion(name) {
      current.set(name, earlier.get(name).pop());
    },
  };
}

function newMirror(store) {
  const root = mkdtempSync(join(tmpdir(), "blob-versioning-"));
  const mirror = createBlobPersistence({
    env: { PORTAL_STORAGE_ROOT: root, AZURE_STORAGE_BLOB_ENDPOINT: FAKE_ENDPOINT },
    fetchImpl: store.fetchImpl,
    tokenProvider: () => "test-token",
    retryBaseDelayMs: 0,
    maxRetries: 0,
  });
  cleanups.push(() => {
    mirror.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return { root, mirror };
}

function writeLocal(root, relPath, content) {
  const file = join(root, ...relPath.split("/"));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

const LAB_FILE = "generated-labs/lab-one/index.html";

test("an overwrite and a delete leave earlier versions behind, and the portal still sees only the current blob", async () => {
  const store = createVersionedBlobStore();
  const { root, mirror } = newMirror(store);
  await mirror.hydrateFromBlob();

  const file = writeLocal(root, LAB_FILE, "<p>lab, first draft</p>");
  await mirror.syncToBlob();
  assert.equal(store.current.get(LAB_FILE).toString(), "<p>lab, first draft</p>");

  writeFileSync(file, "<p>lab, second and longer draft</p>");
  await mirror.syncToBlob();
  assert.equal(store.current.get(LAB_FILE).toString(), "<p>lab, second and longer draft</p>");
  assert.equal(store.earlier.get(LAB_FILE).length, 1, "the overwrite kept the first draft as an earlier version");

  rmSync(file);
  await mirror.syncToBlob();
  assert.equal(store.stats.deletes, 1, "the portal deletes with a plain DELETE, which versioning turns into an earlier version");
  assert.ok(!store.current.has(LAB_FILE), "a deleted lab is gone from the current listing");
  assert.equal(store.earlier.get(LAB_FILE).length, 2, "both drafts are still recoverable on the Blob side");
});

test("listing never asks for earlier versions or soft-deleted blobs, so soft delete and versioning change nothing the portal reads", async () => {
  const store = createVersionedBlobStore();
  const { root, mirror } = newMirror(store);
  await mirror.hydrateFromBlob();
  writeLocal(root, LAB_FILE, "<p>lab</p>");
  await mirror.syncToBlob();
  rmSync(join(root, ...LAB_FILE.split("/")));
  await mirror.syncToBlob();
  await mirror.hydrateFromBlob();

  assert.ok(store.listQueries.length >= 2);
  for (const query of store.listQueries) {
    const params = new URLSearchParams(query);
    assert.equal(params.get("restype"), "container");
    assert.equal(params.get("comp"), "list");
    assert.ok(!params.has("include"), `list must not pass include= (found ${query}); that would return versions or deleted blobs`);
    assert.ok(!params.has("versionid") && !params.has("snapshot"));
  }
});

test("a restart after the owner restores a deleted lab brings it back, and a still-deleted lab is not resurrected", async () => {
  const store = createVersionedBlobStore();
  const first = newMirror(store);
  await first.mirror.hydrateFromBlob();
  writeLocal(first.root, LAB_FILE, "<p>lab worth keeping</p>");
  await first.mirror.syncToBlob();
  rmSync(join(first.root, ...LAB_FILE.split("/")));
  await first.mirror.syncToBlob();
  assert.ok(!store.current.has(LAB_FILE));

  // New container while the lab is still deleted: nothing comes back by itself.
  const stillDeleted = newMirror(store);
  await stillDeleted.mirror.hydrateFromBlob();
  assert.ok(!existsSync(join(stillDeleted.root, ...LAB_FILE.split("/"))));
  await stillDeleted.mirror.syncToBlob();
  assert.ok(!store.current.has(LAB_FILE), "a sync pass in a container that never had the lab does not delete or recreate anything");

  // The owner restores the newest earlier version; the next container start downloads it.
  store.restoreNewestEarlierVersion(LAB_FILE);
  const restored = newMirror(store);
  const status = await restored.mirror.hydrateFromBlob();
  assert.equal(status.hydrated, true);
  assert.equal(readFileSync(join(restored.root, ...LAB_FILE.split("/")), "utf8"), "<p>lab worth keeping</p>");
});
