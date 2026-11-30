/**
 * A topic the wizard still lists must still build.
 *
 * The planner reads topics from the topic registry; the wizard reads them from the topic service. A refresh of the Copilot
 * Studio list used to leave the registry knowing only that list, so every topic of another product (and every topic a person
 * added) was listed in the wizard but refused at build time with "Unknown feature id". These tests keep the two in step,
 * keep a refresh from shrinking the list because of a temporary problem, and check what the portal says when a selected topic
 * really is gone. Every list here is a copy in a throwaway folder; nothing calls Microsoft Learn.
 */

import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getFeature } from "../lib/lab-builder/catalog.js";
import { UnknownTopicsError, describeUnknownTopics, findReplacement, slugTitle, withUnknownTopicDetails } from "../lib/lab-builder/missing-topics.js";
import { normalizeLabRequest } from "../lib/lab-builder/planner.js";
import { recommend } from "../lib/lab-builder/recommend.js";
import { listHash } from "../lib/lab-builder/topic-snapshot.js";
import { createTopicService, findKnownTopic, getNewTopics, resetTopicSource, shrinkProblem, topicConfig } from "../lib/lab-builder/topic-store.js";
import { writeUserTopics } from "../lib/lab-builder/user-topics.js";
import { buildUserTopic } from "../lib/lab-builder/user-topic-build.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = path.resolve(here, "..");
const SHIPPED_DIR = path.join(PORTAL_ROOT, "lib", "lab-builder");
const shipped = (name) => JSON.parse(fs.readFileSync(path.join(SHIPPED_DIR, name), "utf8"));

// A topic of the Microsoft 365 Copilot product that the committed list has.
const M365_ID = "learn-microsoft-365-copilot-extensibility-agents-overview";
const M365_TITLE = "Compare declarative and custom engine agents";
const M365_FILE = "learn-topics.m365-copilot-agent-builder.snapshot.json";
const M365_CACHE = "topics-cache-m365-copilot-agent-builder.json";

const cleanups = [];
afterEach(() => resetTopicSource());
after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean();
    } catch {
      /* best effort */
    }
  }
});

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A copy of a committed snapshot with `change` applied, stamped `at` and given the list hash that goes with it. */
function altered(base, change, at = new Date().toISOString()) {
  const copy = structuredClone(base);
  change(copy);
  copy.generatedAt = at;
  copy.listHash = listHash(copy);
  return copy;
}

function serviceFor(dir, discover, extra = {}) {
  let clock = Date.parse("2026-12-01T00:00:00Z");
  const service = createTopicService({
    discover,
    now: () => clock,
    config: { ...topicConfig(), cachePath: path.join(dir, "topics-cache.json"), productCacheDir: dir, userTopicsPath: path.join(dir, "user-topics.json"), minRefreshIntervalMs: 1, ...extra },
  });
  return { service, tick: () => (clock += 60000) };
}

test("the committed list names the topic these tests use", () => {
  assert.equal(findKnownTopic(M365_ID)?.title, M365_TITLE);
  assert.equal(getFeature(M365_ID)?.id, M365_ID, "it builds before any refresh");
});

test("refreshing the Copilot Studio list keeps the topics of every other product that the wizard lists", async () => {
  const dir = tempDir("lb-missing-registry-");
  const { service } = serviceFor(dir, async () => altered(shipped("learn-topics.snapshot.json"), () => {}));
  assert.equal(getFeature(M365_ID)?.id, M365_ID);
  const before = getNewTopics().length;

  const result = await service.refresh();
  assert.equal(result.ok, true);

  assert.equal(getFeature(M365_ID)?.id, M365_ID, "the topic the wizard still lists still builds");
  assert.equal(getNewTopics().length, before, "no other list was dropped");
  assert.doesNotThrow(() => normalizeLabRequest({ features: [M365_ID] }));
});

test("refreshing the Copilot Studio list keeps the topics a person added", async (t) => {
  const dir = tempDir("lb-missing-mine-");
  const mine = buildUserTopic({
    url: "https://learn.microsoft.com/microsoft-365/copilot/extensibility/a-page-i-added",
    markdown: "# A page I added\n\nThis article explains something a person wanted in their own list of topics.\n",
    product: "m365-copilot-agent-builder",
  });
  const file = path.join(dir, "user-topics.json");
  writeUserTopics(file, [mine]);
  // The portal reads the saved topics from this file when it starts, which is the moment a refresh used to make them vanish.
  const previous = process.env.LAB_BUILDER_USER_TOPICS;
  process.env.LAB_BUILDER_USER_TOPICS = file;
  t.after(() => {
    if (previous === undefined) delete process.env.LAB_BUILDER_USER_TOPICS;
    else process.env.LAB_BUILDER_USER_TOPICS = previous;
    resetTopicSource();
  });
  resetTopicSource();
  const { service } = serviceFor(dir, async () => altered(shipped("learn-topics.snapshot.json"), () => {}));
  assert.equal(getFeature(mine.id)?.id, mine.id);

  assert.equal((await service.refresh()).ok, true);

  assert.equal(getFeature(mine.id)?.id, mine.id, "a topic added from Microsoft Learn still builds after a refresh");
});

test("refreshing one other product keeps the rest", async () => {
  const dir = tempDir("lb-missing-product-");
  const { service, tick } = serviceFor(dir, async ({ product }) =>
    product ? altered(shipped(M365_FILE), () => {}) : altered(shipped("learn-topics.snapshot.json"), () => {}),
  );
  assert.equal((await service.refresh()).ok, true);
  tick();
  assert.equal((await service.refresh({ product: "m365-copilot-agent-builder" })).ok, true);
  assert.equal(getFeature(M365_ID)?.id, M365_ID);
  const hubTopic = shipped("learn-topics.m365-copilot-hub.snapshot.json").topics.find((topic) => topic.status === "new");
  assert.equal(getFeature(hubTopic.id)?.id, hubTopic.id, "a product that was not refreshed keeps its list");
});

test("a refresh that loses most of the list is not saved, and the same smaller list a second time is", async () => {
  const dir = tempDir("lb-missing-shrink-");
  const base = shipped("learn-topics.snapshot.json");
  const keep = new Set(base.topics.slice(0, Math.ceil(base.topics.length * 0.3)).map((topic) => topic.id));
  const smaller = () => altered(base, (copy) => (copy.topics = copy.topics.filter((topic) => keep.has(topic.id))));
  const { service, tick } = serviceFor(dir, async () => smaller());
  const cachePath = path.join(dir, "topics-cache.json");

  const first = await service.refresh();
  assert.equal(first.ok, false);
  assert.match(first.error, /would have removed \d+ of the \d+ topics/);
  assert.ok(!fs.existsSync(cachePath), "nothing was written");
  assert.equal(service.view().source, "snapshot", "the last good list is still in use");
  assert.equal(service.view().snapshot.topics.length, base.topics.length);

  tick();
  const second = await service.refresh();
  assert.equal(second.ok, true, "the same smaller list twice is believed");
  assert.equal(service.view().snapshot.topics.length, keep.size);
});

test("a small change to the list is saved at once, and a failed refresh leaves the list alone", async () => {
  const dir = tempDir("lb-missing-small-");
  const base = shipped("learn-topics.snapshot.json");
  let fail = false;
  const { service, tick } = serviceFor(dir, async () => {
    if (fail) throw new Error("Microsoft Learn is not reachable");
    return altered(base, (copy) => copy.topics.splice(0, 3));
  });
  assert.equal(shrinkProblem(base, altered(base, (copy) => copy.topics.splice(0, 3))), null);
  assert.equal((await service.refresh()).ok, true);
  assert.equal(service.view().snapshot.topics.length, base.topics.length - 3);

  tick();
  fail = true;
  const failed = await service.refresh();
  assert.equal(failed.ok, false);
  assert.equal(service.view().snapshot.topics.length, base.topics.length - 3, "an unreachable Microsoft Learn changes nothing");
});

test("a topic only a Microsoft Learn id names gets its own title, or a readable name made from the id", () => {
  assert.equal(slugTitle("learn-agents-overview"), "Agents overview");
  const [known, unknown, mistyped] = describeUnknownTopics([M365_ID, "learn-never-seen-before", "no-such-topic"]);
  assert.equal(known.title, M365_TITLE);
  assert.equal(known.known, true);
  assert.equal(unknown.title, "Never seen before");
  assert.equal(unknown.known, false);
  assert.equal(mistyped.title, null, "an id that is not from Microsoft Learn has no readable name");
});

test("a replacement is offered only when a current topic holds the same article or says nearly the same thing", () => {
  const old = { id: "learn-old", title: "Compare declarative and custom engine agents", urls: ["https://learn.microsoft.com/microsoft-365/copilot/extensibility/agents-overview"], product: "m365-copilot-agent-builder" };
  const topic = (id, title, extra = {}) => ({ id, title, status: "new", product: "m365-copilot-agent-builder", urls: [`https://learn.microsoft.com/microsoft-365/copilot/extensibility/${id}`], ...extra });

  const samePage = findReplacement(old, { topics: [topic("learn-merged", "Agents for Microsoft 365 Copilot", { subtopics: [{ id: "learn-old", title: "x", url: old.urls[0] }] })], features: [] });
  assert.equal(samePage.id, "learn-merged", "the article now sits inside another topic");

  const similar = findReplacement(old, { topics: [topic("learn-new", "Compare declarative agents and custom engine agents")], features: [] });
  assert.equal(similar.id, "learn-new");

  assert.equal(findReplacement(old, { topics: [topic("learn-other", "Publish an agent to the Teams store")], features: [] }), null, "an unrelated topic is not offered");
  assert.equal(findReplacement(old, { topics: [topic("learn-convert", "Convert your declarative agent to a custom engine agent")], features: [] }), null, "nor one that shares some words but is about something else");
  assert.equal(findReplacement({ ...old, title: "Agents overview" }, { topics: [topic("learn-wider", "Agents and extensibility overview")], features: [] })?.id, "learn-wider", "a title that only adds a word or two is the same subject");
  assert.equal(findReplacement(old, { topics: [topic("learn-other-product", "Compare declarative agents and custom engine agents", { product: "ai-foundry" })], features: [] }), null, "nor one from another product");
  assert.equal(findReplacement(old, { topics: [], features: [{ id: "catalog-feature", name: "Agents compared", docUrls: [old.urls[0]] }] })?.id, "catalog-feature", "a catalog feature that now covers the article is offered");
});

test("the recommendation lists the selected topics it ignored, and the portal adds their titles", () => {
  const learn = { topics: [] };
  const rec = recommend({ products: ["m365-copilot-agent-builder"], selected: ["learn-never-seen-before"] }, learn);
  assert.deepEqual(rec.unknownSelected, ["learn-never-seen-before"]);
  assert.match(rec.warnings.join(" "), /Unknown topic "learn-never-seen-before" was ignored\./, "the older warning is kept for callers that read it");
  const detailed = withUnknownTopicDetails(rec, learn);
  assert.equal(detailed.unknownSelected[0].title, "Never seen before");
  assert.deepEqual(recommend({ products: ["m365-copilot-agent-builder"] }).unknownSelected, [], "nothing is ignored when nothing is selected");
});

test("a request that names only topics Microsoft Learn no longer lists says which, by title, and offers no dead-end advice", () => {
  const dir = tempDir("lb-missing-planner-");
  const without = altered(shipped(M365_FILE), (copy) => (copy.topics = copy.topics.filter((topic) => topic.id !== M365_ID)));
  fs.writeFileSync(path.join(dir, M365_CACHE), JSON.stringify(without));
  const previous = { ...process.env };
  process.env.LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR = dir;
  process.env.LAB_BUILDER_TOPICS_CACHE = path.join(dir, "topics-cache.json");
  try {
    resetTopicSource();
    assert.equal(getFeature(M365_ID), null, "the refreshed list no longer has the topic");
    assert.throws(
      () => normalizeLabRequest({ features: [M365_ID] }),
      (error) => {
        assert.ok(error instanceof UnknownTopicsError);
        assert.equal(error.message, `This topic is no longer in the Microsoft Learn topic list: ${M365_TITLE}. Remove it and build again.`);
        assert.deepEqual(error.unknownTopics, [{ id: M365_ID, title: M365_TITLE }]);
        assert.doesNotMatch(error.message, /Refresh from Microsoft Learn|select the topics again/);
        return true;
      },
    );
    assert.throws(
      () => normalizeLabRequest({ features: [M365_ID, "learn-also-gone"] }),
      (error) => error instanceof UnknownTopicsError && /^These topics are no longer in the Microsoft Learn topic list: .+ and Also gone\. Remove them and build again\.$/.test(error.message),
    );
    assert.throws(
      () => normalizeLabRequest({ features: ["create-agent", "no-such-topic"] }),
      (error) => !(error instanceof UnknownTopicsError) && /^Unknown feature id\(s\): no-such-topic\.$/.test(error.message),
      "a mistyped id keeps the plain error",
    );
    assert.throws(
      () => normalizeLabRequest({ features: [M365_ID, "no-such-topic"] }),
      (error) => !(error instanceof UnknownTopicsError) && /^Unknown feature id\(s\): .*no-such-topic\.$/.test(error.message),
      "one mistyped id among them keeps the plain error",
    );
  } finally {
    for (const name of ["LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR", "LAB_BUILDER_TOPICS_CACHE"]) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    resetTopicSource();
  }
});

// ── The real server ─────────────────────────────────────────────────────────

const server = {};

function freePort() {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.once("error", () => resolvePort(0));
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

before(async () => {
  const root = tempDir("lb-missing-server-");
  const cacheDir = path.join(root, "lists");
  fs.mkdirSync(cacheDir, { recursive: true });
  // The Microsoft 365 Copilot list was refreshed after the committed one and no longer has the topic.
  fs.writeFileSync(path.join(cacheDir, M365_CACHE), JSON.stringify(altered(shipped(M365_FILE), (copy) => (copy.topics = copy.topics.filter((topic) => topic.id !== M365_ID)))));
  server.port = await freePort();
  server.base = `http://127.0.0.1:${server.port}`;
  let stderr = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...process.env,
      PORT: String(server.port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      AZURE_STORAGE_BLOB_ENDPOINT: "",
      PORTAL_DATA_DIR: path.join(root, "data"),
      LAB_BUILDER_OUTPUT_DIR: path.join(root, "generated"),
      FEATURE_TOUR_SCREENSHOTS_DIR: path.join(root, "shots"),
      LAB_BUILDER_TOPICS_CACHE: path.join(root, "lists", "topics-cache.json"),
      LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR: cacheDir,
      LAB_BUILDER_TOPICS_DISABLED: "true",
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      CAPTURE_STARTUP_SCAN: "off",
      LEARN_MCP_URL: "http://127.0.0.1:9/",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  cleanups.push(() => child.kill());
  const deadline = Date.now() + 40000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${stderr.slice(-800)}`);
    try {
      if ((await fetch(`${server.base}/healthz`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server did not start: ${stderr.slice(-800)}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
});

async function post(route, body) {
  const res = await fetch(`${server.base}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

const lab = (features) => ({ products: ["m365-copilot-agent-builder"], level: 100, features, includeCore: false });

test("the build answers 422 with the titles of the topics that are gone, and the preview does too", async () => {
  for (const route of ["/api/lab-builder/generate", "/api/lab-builder/preview"]) {
    const { status, body } = await post(route, lab([M365_ID]));
    assert.equal(status, 422, route);
    assert.equal(body.error, `This topic is no longer in the Microsoft Learn topic list: ${M365_TITLE}. Remove it and build again.`);
    assert.deepEqual(body.unknownTopics, [{ id: M365_ID, title: M365_TITLE }]);
  }
});

test("a mistyped topic id keeps the plain 400", async () => {
  const { status, body } = await post("/api/lab-builder/generate", lab(["no-such-topic"]));
  assert.equal(status, 400);
  assert.equal(body.error, "Unknown feature id(s): no-such-topic.");
  assert.equal(body.unknownTopics, undefined);
});

test("the recommendation names the selected topic it ignored, with its title", async () => {
  const { status, body } = await post("/api/lab-builder/recommend", { products: ["m365-copilot-agent-builder"], level: 100, selected: [M365_ID] });
  assert.equal(status, 200);
  assert.deepEqual(body.unknownSelected.map(({ id, title, known }) => ({ id, title, known })), [{ id: M365_ID, title: M365_TITLE, known: true }]);
  assert.ok(!body.selectedIds.includes(M365_ID), "the ignored topic is not part of the selection");
});
