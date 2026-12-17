import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { listHash } from "../lib/lab-builder/topic-snapshot.js";
import { topicId } from "../lib/lab-builder/topic-sanitize.js";

const run = promisify(execFile);
const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "tools", "lab-builder", "check-topic-urls.mjs");
const SENTENCE = "The provided URL points to a page that could not be retrieved (possibly a 404 or network error).";

function entry(slug, summary) {
  const url = `https://learn.microsoft.com/sharepoint/${slug}`;
  return { id: topicId(url), title: slug, product: "sharepoint-ai", summary, urls: [url], harnesses: [], conceptId: "uncategorized", availability: null, status: "new", featureIds: [], level: 200, firstSeen: "2026-12-16", lastSeen: "2026-12-16", changedAt: null, contentHash: "0123456789abcdef" };
}

function cacheFolder(t, topics) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check-topic-urls-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const snapshot = { schemaVersion: 1, generatedAt: "2026-12-16T22:49:03.000Z", source: "test", product: "sharepoint-ai", catalogVersion: "test", partial: false, topics, catalog: [], pageHashes: {} };
  snapshot.listHash = listHash(snapshot);
  fs.writeFileSync(path.join(dir, "topics-cache-sharepoint-ai.json"), JSON.stringify(snapshot));
  return dir;
}

const offline = (dir, ...extra) => run(process.execPath, [TOOL, "--cache-dir", dir, "--no-snapshots", "--no-catalog", ...extra], { env: { ...process.env, LAB_BUILDER_LEARN: "off" } });

test("the address check counts the topics that hold Learn's failure sentence in a cache, offline, and can fail a build on them", async (t) => {
  const dir = cacheFolder(t, [entry("one", SENTENCE), entry("two", SENTENCE), entry("three", "Copilot in SharePoint helps people work with the content in their sites and libraries.")]);
  const before = fs.readFileSync(path.join(dir, "topics-cache-sharepoint-ai.json"), "utf8");
  const { stdout } = await offline(dir);
  assert.match(stdout, /offline: nothing was requested/);
  assert.match(stdout, /topics-cache-sharepoint-ai\.json: 3 addresses, 2 topics whose summary is a Learn failure sentence/);
  assert.match(stdout, /2 topics holding a failure sentence/);
  assert.equal(fs.readFileSync(path.join(dir, "topics-cache-sharepoint-ai.json"), "utf8"), before, "the cache is only read");

  await assert.rejects(offline(dir, "--fail-on-dead"), (err) => err.code === 1);
});

test("a clean cache passes the address check", async (t) => {
  const dir = cacheFolder(t, [entry("fine", "Copilot in SharePoint helps people work with the content in their sites and libraries.")]);
  const { stdout } = await offline(dir, "--fail-on-dead");
  assert.match(stdout, /0 topics holding a failure sentence/);
});
