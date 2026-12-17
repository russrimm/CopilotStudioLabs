import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { healSnapshot, healTopics, holdsFailure } from "../lib/lab-builder/topic-heal.js";
import { listHash, validateSnapshot } from "../lib/lab-builder/topic-snapshot.js";
import { topicId } from "../lib/lab-builder/topic-sanitize.js";
import { createTopicService, loadBest, resetTopicSource, topicConfig } from "../lib/lab-builder/topic-store.js";
import { topicsPayload } from "../lib/lab-builder/topic-api.js";
import { describeHealth, topicHealth } from "../lib/lab-builder/topic-health.js";

const SENTENCE = "The provided URL points to a page that could not be retrieved (possibly a 404 or network error).";
const PRODUCT = "sharepoint-ai";
const ROOT = "https://learn.microsoft.com/sharepoint";
const NOW = Date.parse("2026-12-17T12:00:00Z");

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "topic-heal-"));
  resetTopicSource();
});
afterEach(() => {
  resetTopicSource();
  fs.rmSync(dir, { recursive: true, force: true });
});

function topic(slug, summary, extra = {}) {
  const url = `${ROOT}/${slug}`;
  return {
    id: topicId(url),
    title: slug.replace(/-/g, " "),
    product: PRODUCT,
    summary,
    urls: [url],
    harnesses: [],
    conceptId: "uncategorized",
    availability: null,
    status: "new",
    featureIds: [],
    level: 200,
    firstSeen: "2026-12-16",
    lastSeen: "2026-12-16",
    changedAt: null,
    contentHash: "0123456789abcdef",
    ...extra,
  };
}

function snapshotOf(topics, extra = {}) {
  const snapshot = { schemaVersion: 1, generatedAt: "2026-12-16T22:49:03.000Z", source: "test", product: PRODUCT, catalogVersion: "test", partial: false, topics, catalog: [], pageHashes: {}, ...extra };
  snapshot.listHash = listHash(snapshot);
  return snapshot;
}

const REAL = "Copilot in SharePoint helps people find, summarize, and work with the content in their sites and libraries.";

/** The shape of the owner's Power Apps cache: dead topics, and a dead page with a live companion merged under it. */
function ownerLikeTopics() {
  const merged = topic("canvas-apps/intro-maker-portal", SENTENCE, {
    urls: [`${ROOT}/canvas-apps/intro-maker-portal`, `${ROOT}/maker/canvas-apps/intro-maker-portal`],
    subtopics: [{ id: topicId(`${ROOT}/maker/canvas-apps/intro-maker-portal`), title: "Get started with Power Apps", url: `${ROOT}/maker/canvas-apps/intro-maker-portal`, summary: REAL, level: 200 }],
  });
  const hub = topic("hub", REAL, {
    urls: [`${ROOT}/hub`, `${ROOT}/canvas-apps/ai-overview`, `${ROOT}/maker/canvas-apps/ai-overview`],
    subtopics: [
      { id: topicId(`${ROOT}/canvas-apps/ai-overview`), title: "Copilot in Power Apps", url: `${ROOT}/canvas-apps/ai-overview`, summary: SENTENCE, level: 200 },
      { id: topicId(`${ROOT}/maker/canvas-apps/ai-overview`), title: "Copilot in Power Apps", url: `${ROOT}/maker/canvas-apps/ai-overview`, summary: REAL, level: 200 },
    ],
  });
  return [topic("canvas-apps/app-from-sharepoint", SENTENCE), topic("maker/canvas-apps/app-from-sharepoint", REAL), merged, hub, topic("fine", REAL)];
}

// ── The pure healing ───────────────────────────────────────────────────────────

test("a saved list that holds Learn's failure sentence is cleaned: dead topics go, live pages merged under them come back, dead sub-topics go", () => {
  const input = ownerLikeTopics();
  const { topics, removed, salvaged } = healTopics(input);
  assert.equal(removed, 3, "two dead topics and one dead sub-topic");
  assert.equal(salvaged, 1, "the live page that was merged under the dead one is a topic of its own again");
  assert.doesNotMatch(JSON.stringify(topics), /could not be retrieved/);
  assert.deepEqual(
    topics.map((entry) => entry.urls[0].replace(ROOT, "")).sort(),
    ["/fine", "/hub", "/maker/canvas-apps/app-from-sharepoint", "/maker/canvas-apps/intro-maker-portal"],
  );
  const hub = topics.find((entry) => entry.urls[0].endsWith("/hub"));
  assert.deepEqual(hub.urls, [`${ROOT}/hub`, `${ROOT}/maker/canvas-apps/ai-overview`], "the dead address is gone from the topic's pages");
  assert.equal(hub.subtopics.length, 1);
  assert.equal(topics.every((entry) => !holdsFailure(entry) && !(entry.subtopics || []).some(holdsFailure)), true);
  assert.deepEqual(validateSnapshot(snapshotOf(topics)), [], "what is left is still a valid list");
});

test("healing is idempotent, leaves a clean list untouched, and recomputes the list hash of a snapshot", () => {
  const clean = [topic("fine", REAL), topic("also-fine", "Learn how service protection limits work, and what to do when a request times out or is rate limited.")];
  const same = healTopics(clean);
  assert.equal(same.topics, clean, "the same array, not a copy");
  assert.equal(same.removed, 0);

  const snapshot = snapshotOf(ownerLikeTopics());
  const first = healSnapshot(snapshot);
  assert.equal(first.removed, 3);
  assert.equal(first.snapshot.listHash, listHash(first.snapshot));
  assert.deepEqual(validateSnapshot(first.snapshot), []);
  const second = healSnapshot(first.snapshot);
  assert.equal(second.removed, 0);
  assert.equal(second.snapshot, first.snapshot);
});

// ── Loading the owner's cache ──────────────────────────────────────────────────────

test("a cache saved with the failure sentence is clean when it is loaded, the file is left as it was, and the load says how many were taken out", () => {
  const cachePath = path.join(dir, "topics-cache-sharepoint-ai.json");
  const raw = JSON.stringify(snapshotOf(ownerLikeTopics()));
  fs.writeFileSync(cachePath, raw);
  const best = loadBest({ cachePath, snapshotPath: path.join(dir, "none.json") });
  assert.equal(best.source, "cache");
  assert.equal(best.healed, 3);
  assert.doesNotMatch(JSON.stringify(best.snapshot), /could not be retrieved/);
  assert.deepEqual(validateSnapshot(best.snapshot), []);
  assert.equal(fs.readFileSync(cachePath, "utf8"), raw, "loading never rewrites the owner's file; a refresh does");
});

function serviceFor(discover, overrides = {}) {
  const logged = [];
  const config = {
    ...topicConfig({}),
    cachePath: path.join(dir, "topics-cache.json"),
    snapshotPath: path.join(dir, "snapshot.json"),
    productCacheDir: dir,
    productSnapshotDir: path.join(dir, "no-baselines"),
    userTopicsPath: path.join(dir, "user-topics.json"),
    ttlMs: 24 * 3600 * 1000,
    minRefreshIntervalMs: 0,
    ...overrides,
  };
  // The Copilot Studio list is fresh, so only the list under test can ask for a read.
  const url = "https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot";
  const { product: _product, ...own } = topic("x", REAL);
  const fresh = snapshotOf([{ ...own, id: topicId(url), urls: [url], harnesses: ["standard"] }], { product: undefined, generatedAt: new Date(NOW).toISOString() });
  delete fresh.product;
  fresh.listHash = listHash(fresh);
  fs.writeFileSync(config.cachePath, JSON.stringify(fresh));
  const service = createTopicService({ config, now: () => NOW, discover, log: (line) => logged.push(line) });
  return { service, config, logged };
}

test("the next use of a cache that held the sentence cleans the picker, reads the list again on its own, and leaves a clean cache with health figures", async () => {
  fs.writeFileSync(path.join(dir, `topics-cache-${PRODUCT}.json`), JSON.stringify(snapshotOf(ownerLikeTopics())));
  const live = snapshotOf([topic("canvas-apps/app-from-sharepoint-moved", REAL), topic("fine", REAL)], {
    generatedAt: "2026-12-17T12:00:00.000Z",
    stats: { calls: 40, errors: 0, pagesRead: 39, searches: 3, health: { checked: 39, moved: 15, dropped: 8, unverified: 0, listed: 2, moves: [] } },
  });
  let asked = 0;
  const { service, logged } = serviceFor(async ({ previous, product }) => {
    asked += 1;
    assert.equal(product, PRODUCT);
    assert.doesNotMatch(JSON.stringify(previous), /could not be retrieved/, "the refresh starts from the cleaned list");
    return live;
  });

  // Before any refresh: clean, and told how many were taken out.
  const view = service.view(PRODUCT);
  assert.equal(view.needsRefresh, true);
  assert.equal(view.health.healed, 3);
  const before = topicsPayload(service);
  assert.doesNotMatch(JSON.stringify(before.topics), /could not be retrieved/, "no description in the picker holds the sentence");
  assert.equal(before.products[PRODUCT].health.healed, 3);
  assert.equal(before.products[PRODUCT].needsRefresh, true);

  // A request for the topic list starts the read again, with no one deleting a file.
  assert.equal(service.revalidateIfStale(), true);
  await service.refresh({ product: PRODUCT });
  assert.equal(asked, 1, "one read: the background one is shared");

  const after = service.view(PRODUCT);
  assert.equal(after.needsRefresh, false);
  assert.equal(after.source, "cache");
  assert.deepEqual(after.health, topicHealth(live));
  assert.equal(after.health.moved, 15);
  const written = JSON.parse(fs.readFileSync(path.join(dir, `topics-cache-${PRODUCT}.json`), "utf8"));
  assert.doesNotMatch(JSON.stringify(written), /could not be retrieved/);
  assert.equal(written.topics.length, 2);
  assert.equal(service.revalidateIfStale(), false, "nothing more to read");
  assert.ok(logged.some((line) => line.includes(PRODUCT) && /15 addresses moved and fixed/.test(line) && /8 pages left out because Microsoft Learn no longer has them/.test(line)), logged.join("\n"));
});

test("an ordinary old list of another product does not start a refresh by itself; only a cleaned one does", async () => {
  fs.writeFileSync(path.join(dir, `topics-cache-${PRODUCT}.json`), JSON.stringify(snapshotOf([topic("fine", REAL)], { generatedAt: "2026-01-01T00:00:00.000Z" })));
  const { service } = serviceFor(async () => assert.fail("an old list of another product is not read again on its own"));
  assert.equal(service.revalidateIfStale(), false);
  assert.equal(service.view(PRODUCT).needsRefresh, false);
});

test("the picker also never offers a topic a person added whose page was never read", () => {
  const added = topic("added-page", SENTENCE, { userAdded: true });
  fs.writeFileSync(path.join(dir, "user-topics.json"), JSON.stringify({ schemaVersion: 1, topics: [added, topic("added-fine", REAL, { userAdded: true })] }));
  const { service } = serviceFor(async () => assert.fail("no refresh"));
  assert.equal(service.userTopics().length, 2, "saved as it was");
  const payload = topicsPayload(service);
  assert.doesNotMatch(JSON.stringify(payload.topics), /could not be retrieved/);
  assert.ok(payload.topics.some((entry) => entry.id === topicId(`${ROOT}/added-fine`) && entry.userAdded));
  assert.equal(payload.topics.some((entry) => entry.id === added.id), false);
});

// ── The health figures ─────────────────────────────────────────────────────────────

test("health figures: a plain sentence, no figures for a baseline that has none, and a warning only for a large share", () => {
  assert.equal(topicHealth({ stats: {}, topics: [] }), null);
  assert.equal(topicHealth(null), null);
  const small = topicHealth({ stats: { health: { checked: 100, moved: 4, dropped: 1, unverified: 0, listed: 95 } }, topics: [] });
  assert.equal(small.warn, false);
  assert.equal(describeHealth(small), "checked 100 pages, 4 addresses moved and fixed, 1 page left out because Microsoft Learn no longer has them");
  const large = topicHealth({ stats: { health: { checked: 100, moved: 0, dropped: 20, unverified: 5, listed: 75 } }, topics: [] });
  assert.equal(large.warn, true);
  assert.equal(topicHealth({ stats: {}, topics: [] }, { healed: 3 }).healed, 3);
  // A list of a handful is not alarming over one page.
  assert.equal(topicHealth({ stats: { health: { checked: 5, moved: 0, dropped: 1, unverified: 0, listed: 3 } }, topics: [] }).warn, false);
});
