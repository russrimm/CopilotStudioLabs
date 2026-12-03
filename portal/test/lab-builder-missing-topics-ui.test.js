/**
 * A topic that left the topic list while it was still selected: the real wizard, drafts, and missing-topics scripts, running in
 * node:vm against the fake DOM and the real markup of the Lab Builder panel. The recommendation and the preview come from the
 * real code over made-up Microsoft Learn topics, and the portal's own title lookup (the committed lists) is the real one.
 * Nothing touches a browser or a network.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";
import express from "express";

import { getFeaturesByCategory, getHarnesses } from "../lib/lab-builder/catalog.js";
import { defaultDifferencesFor } from "../lib/lab-builder/differences.js";
import { getProducts } from "../lib/lab-builder/products.js";
import { recommend } from "../lib/lab-builder/recommend.js";
import { planLab } from "../lib/lab-builder/planner.js";
import { UnknownTopicsError, withUnknownTopicDetails } from "../lib/lab-builder/missing-topics.js";
import { listHash } from "../lib/lab-builder/topic-snapshot.js";
import { resetTopicSource, setTopicSource } from "../lib/lab-builder/topic-store.js";
import { topicId } from "../lib/lab-builder/topic-sanitize.js";
import { registerDraftRoutes } from "../lib/lab-builder/drafts-api.js";
import { createRateLimiter, positiveIntFromEnv } from "../lib/rate-limit.js";
import { getIndustries, getRoles } from "../lib/scenarios.js";
import { createFakeDom } from "./fixtures/fake-dom.js";
import { installInnerHtml, parseHtml } from "./fixtures/fake-html.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const portalRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (name) => readFileSync(join(portalRoot, "public", name), "utf8");
const WIZARD = read("lab-builder-wizard.js");
const DRAFTS = read("lab-builder-drafts.js");
const MISSING = read("lab-builder-missing-topics.js");
const HTML = read("index.html");
const STAGE = HTML.slice(HTML.indexOf('<div class="lb-wizard-stage"'), HTML.indexOf('<div class="panel" id="lb-result-panel"'));
const DRAFTS_SECTION = HTML.slice(HTML.indexOf('<section class="lb-generated-section" id="lb-drafts-section"'), HTML.indexOf("</section>", HTML.indexOf('id="lb-drafts-section"')) + "</section>".length);

const PRODUCT = "m365-copilot-agent-builder";
const BASE = "https://learn.microsoft.com/microsoft-365/copilot/extensibility";
const NOW = Date.parse("2026-11-18T12:00:00Z");

function topic(slug, title) {
  const url = `${BASE}/${slug}`;
  return {
    id: topicId(url),
    title,
    product: PRODUCT,
    summary: `${title} is a topic from Microsoft Learn.`,
    urls: [url],
    harnesses: [],
    conceptId: "create-agent",
    availability: null,
    status: "new",
    featureIds: [],
    level: 100,
    firstSeen: "2026-11-01",
    lastSeen: "2026-11-13",
    changedAt: null,
    contentHash: "aaaaaaaaaaaaaaaa",
  };
}

const KEEP = topic("keep-this-one", "Keep this one");
const SIMILAR = topic("agents-compare", "Compare declarative agents and custom engine agents");
const UNRELATED = topic("publish-to-the-store", "Publish an agent to the store");
// The committed list has this topic under the title below; the lists in these tests do not.
const GONE_ID = "learn-microsoft-365-copilot-extensibility-agents-overview";
const GONE_TITLE = "Compare declarative and custom engine agents";
const NEVER_SEEN = "learn-never-seen-before-article";

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => clone(payload), headers: { get: () => null } });

const cleanups = [];
after(() => {
  for (const clean of cleanups.reverse()) clean();
});

async function startDrafts() {
  const dir = mkdtempSync(join(tmpdir(), "lb-missing-ui-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const app = express();
  app.use("/api/lab-builder/drafts", express.json({ limit: "320kb" }));
  registerDraftRoutes(app, { dataDir: dir, createRateLimiter, positiveIntFromEnv });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  cleanups.push(() => server.close());
  return { base: `http://127.0.0.1:${server.address().port}` };
}

/** One page load over a list of topics the test can change while the page stays open. */
async function makePage(t, drafts, initialTopics) {
  const state = { topics: initialTopics, generateCalls: [], refused: null };
  const install = () => {
    const snapshot = { schemaVersion: 1, generatedAt: "2026-11-13T12:00:00Z", source: "test", catalogVersion: "test", topics: state.topics, catalog: [], pageHashes: {} };
    snapshot.listHash = listHash(snapshot);
    setTopicSource({ source: "cache", snapshot });
    state.learn = { topics: snapshot.topics, checks: [], updatedWindowDays: 30, now: NOW };
  };
  install();
  t.after(() => resetTopicSource());

  const dom = createFakeDom();
  installInnerHtml(dom);
  const { document, FakeEvent } = dom;
  for (const node of parseHtml(`${STAGE}${DRAFTS_SECTION}`, document)) document.body.appendChild(node);

  const h = { document, FakeEvent, toasts: [], previewCalls: [], recommendCalls: [], state };
  const harnesses = getHarnesses();
  const plan = (request) => {
    const p = planLab(request);
    return {
      title: p.title, slug: p.slug, difficulty: p.difficulty, duration: p.duration, totalMinutes: p.totalMinutes, estimate: p.estimate,
      agentName: p.profile.agentName,
      scenario: { problem: p.profile.problem, outcome: p.profile.outcome, sampleQuestions: p.profile.sampleQuestions },
      modules: p.features.map((f) => ({
        id: f.id, order: f.order, stepOrder: f.stepOrder ?? null, recapOrder: f.recapOrder ?? null, stepLabel: f.stepLabel, name: f.name,
        category: f.category, level: f.level, role: f.prerequisite ? "prerequisite" : "level", minutes: f.minutes, summary: f.summary,
        docUrls: f.docUrls || [], learnLinks: f.learnLinks || [],
      })),
      level: p.level, products: p.products, productNames: p.productNames, harness: p.harness,
      includeKnowledgeCheck: Boolean(p.includeKnowledgeCheck), requiresSharepointSite: false,
      sharepointSite: { name: null, url: null, label: null, configured: false },
      droppedOutOfLevel: [], moduleOrder: [], excludedSubtopics: p.request.excludedSubtopics || [],
      deferred: [], assumedPrereqs: [], relatedLabs: [], warnings: p.warnings,
    };
  };
  const listPayload = () => ({
    source: "cache", refreshedAt: "2026-11-30T00:00:00.000Z", ageMs: 1000, stale: false, refreshing: false, offline: false, disabled: false, partial: false, products: {}, harnesses: [],
    topics: state.topics.map((topic) => ({ id: topic.id, title: topic.title, source: "learn", product: topic.product, status: "new", harnesses: topic.harnesses, level: topic.level })),
  });
  const context = vm.createContext({
    console,
    document,
    window: { scrollTo() {}, addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CSS: { escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    URL,
    Blob,
    setTimeout,
    escapeHtml: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    toast: (message, type) => h.toasts.push({ message, type }),
    setActiveTab() {},
    // app.js is not loaded: the test records what a build would have sent.
    lbGenerate: async () => {
      state.generateCalls.push(vm.runInContext("lbRequest()", context));
    },
    fetch: async (url, init = {}) => {
      if (String(url).startsWith("/api/lab-builder/drafts")) return fetch(`${drafts.base}${url}`, init);
      const request = init.body ? JSON.parse(init.body) : {};
      if (url === "/api/lab-builder/recommend") {
        h.recommendCalls.push(request);
        try {
          return reply(200, withUnknownTopicDetails(recommend(request, state.learn), state.learn));
        } catch (err) {
          return reply(400, { error: err.message });
        }
      }
      if (url === "/api/lab-builder/preview") {
        h.previewCalls.push(request);
        try {
          return reply(200, plan(request));
        } catch (err) {
          if (err instanceof UnknownTopicsError) return reply(422, { error: err.message, unknownTopics: err.unknownTopics });
          return reply(400, { error: err.message });
        }
      }
      if (url === "/api/lab-builder/topics/refresh") return reply(200, { ...listPayload(), refresh: { ok: true, changed: true } });
      if (url === "/api/lab-builder/topics") return reply(200, listPayload());
      if (String(url).startsWith("/api/lab-builder/")) return reply(200, { topics: [], checks: [], labs: [] });
      throw new Error(`Unexpected fetch ${url}`);
    },
  });
  vm.runInContext(WIZARD, context, { filename: "lab-builder-wizard.js" });
  vm.runInContext(DRAFTS, context, { filename: "lab-builder-drafts.js" });
  vm.runInContext(MISSING, context, { filename: "lab-builder-missing-topics.js" });
  context.__seed = {
    products: getProducts(),
    harnesses,
    categories: getFeaturesByCategory(),
    industries: getIndustries(),
    roles: getRoles(),
    levels: [{ level: 100, label: "Beginner" }, { level: 200, label: "Intermediate" }, { level: 300, label: "Advanced" }],
    differenceDefaults: Object.fromEntries(harnesses.map((x) => [x.id, defaultDifferencesFor(x.id)])),
    learn: { topics: state.topics, checks: [] },
  };
  vm.runInContext("Object.assign(labBuilder, __seed); labBuilder.loaded = true; lbBindTopicEvents(); lbRenderAllSteps();", context);
  h.context = context;
  h.run = (code) => vm.runInContext(code, context);
  h.value = (expr) => clone(vm.runInContext(`(${expr})`, context));
  h.settle = async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  h.byId = (id) => document.getElementById(id);
  h.text = (id) => h.byId(id).textContent;
  h.click = async (el) => {
    assert.ok(el, "the control exists");
    el.click();
    await h.settle();
  };
  /** Change the topic list under a page that is already open, the way a refresh or another tab would. */
  h.setTopics = (topics) => {
    state.topics = topics;
    install();
  };
  return h;
}

/** A draft that names one topic the list has and the ones in `extra`. */
function draftContent({ extra = [], step = 5, labels = {} } = {}) {
  return {
    selections: {
      products: [PRODUCT], industry: null, roles: [], level: 100, harness: null, differencesFor: null, features: [KEEP.id], excluded: [], excludedSubtopics: [], moduleOrder: [],
      targetMinutes: null, customTitle: null, agentName: null, sharepointSiteName: null, sharepointSiteUrl: null, useLearnMcp: true, useLlm: true, includeKnowledgeCheck: false, brandProfileId: null, brandOverrides: {},
    },
    wizard: { step, furthest: step, chosenSteps: ["product", "tailor", "topics"], picked: [KEEP.id, ...extra], removed: [] },
    labels,
  };
}

const resume = (h, content) => h.run(`lbDraftApply(${JSON.stringify(content)}, { id: null, name: "Older draft", headline: 'Resumed "Older draft".' })`);
const note = (h) => h.byId("lb-missing-note");
const slot = (h) => h.text("lb-draft-status");

test("a resumed draft drops the missing topic, names it in the draft's notice, and Review and build shows one plain line with a way back", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, UNRELATED]);
  const { lines } = await resume(h, draftContent({ extra: [GONE_ID], labels: { [GONE_ID]: "Agents overview" } }));
  await h.settle();

  assert.deepEqual(h.value("[...labBuilder.picked]"), [KEEP.id], "the missing topic is out of the selection");
  assert.deepEqual(h.value("labBuilder.rec.selectedIds"), [KEEP.id]);
  assert.match(lines.join(" "), /1 topic you chose is no longer listed in the catalog or on Microsoft Learn, so it was left out: "Agents overview"\. Pick another topic if you still need that subject\./);
  assert.equal(h.value("labBuilder.step"), 5, "the draft still opens where it was left");
  assert.equal(h.byId("lb-draft-notice").hidden, false, "the draft's own notice says it once");
  assert.equal(slot(h), "", "nothing else is said in the status slot");

  assert.equal(note(h).hidden, false);
  assert.match(note(h).textContent, /^The topic "Agents overview" is no longer in the Microsoft Learn topic list, so it was taken out of your lab\. Pick another topic if you still need that subject\. Choose another topic$/);
  assert.equal(h.value("lbSelectedCount()"), 1, "the count follows the selection");
  assert.equal(h.value("labBuilder.rec.totals.selectedCount"), 1, "so do the totals behind the time estimate");
  h.run("lbGoToStep(LB_STEP.tailor)");
  assert.match(h.text("lb-summary"), /Topics: 1 topic, about/, "and Your lab so far");
  h.run("lbGoToStep(LB_STEP.review)");
  await h.settle();
  assert.equal(note(h).hidden, false, "Review and build shows the line again after a visit elsewhere");
  assert.doesNotMatch(h.text("lb-topic-warnings") + note(h).textContent, /learn-microsoft-365/, "no id is shown to a person");

  await h.click(note(h).querySelector("[data-missing-choose]"));
  assert.equal(h.value("labBuilder.step"), 3, "the link goes to the Topics step");
  assert.equal(note(h).hidden, true, "and the line is gone once it has been acted on");
  assert.deepEqual(h.value("[...labBuilder.picked]"), [KEEP.id], "the rest of the selection is untouched");
});

test("a topic's title comes from the draft, then from the committed list, then from its id", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP]);
  await resume(h, draftContent({ extra: [GONE_ID, NEVER_SEEN], labels: { [NEVER_SEEN]: "Seen in the draft" } }));
  await h.settle();
  const titles = h.value("lbMissing.items.map((item) => item.title)");
  assert.deepEqual(titles, [GONE_TITLE, "Seen in the draft"], "the committed list names a topic an older draft did not label");

  const other = await makePage(t, await startDrafts(), [KEEP]);
  await resume(other, draftContent({ extra: ["learn-nothing-ever-listed-this"] }));
  await other.settle();
  assert.deepEqual(other.value("lbMissing.items.map((item) => item.title)"), ["Nothing ever listed this"], "a readable name made from the id is the last resort");
});

test("a replacement is offered, never added on its own, and joins the selection only when accepted", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, SIMILAR, UNRELATED]);
  await resume(h, draftContent({ extra: [GONE_ID] }));
  await h.settle();
  assert.ok(!h.value("labBuilder.picked.has('" + SIMILAR.id + "')"), "nothing is added silently");
  assert.match(note(h).textContent, /Add "Compare declarative agents and custom engine agents" instead\? Add it/);

  await h.click(note(h).querySelector("[data-missing-add]"));
  assert.ok(h.value("labBuilder.picked.has('" + SIMILAR.id + "')"), "accepted: it is in the selection");
  assert.deepEqual(h.value("labBuilder.rec.selectedIds").sort(), [KEEP.id, SIMILAR.id].sort());
  assert.doesNotMatch(note(h).textContent, /instead\?/, "the offer is gone once taken");

  const none = await makePage(t, await startDrafts(), [KEEP, UNRELATED]);
  await resume(none, draftContent({ extra: [GONE_ID] }));
  await none.settle();
  assert.doesNotMatch(note(none).textContent, /instead\?/, "no offer when nothing clearly covers the same subject");
});

test("a draft whose every topic is gone says so once, opens on Topics, and still opens", async (t) => {
  const h = await makePage(t, await startDrafts(), [UNRELATED]);
  const content = draftContent({ extra: [GONE_ID], step: 3, labels: { [GONE_ID]: "Agents overview", [KEEP.id]: "Keep this one" } });
  content.wizard.picked = [GONE_ID, KEEP.id];
  const { lines } = await resume(h, content);
  await h.settle();
  // KEEP is not in this page's list either.
  assert.equal(h.value("lbSelectedCount()"), 0);
  assert.equal(h.value("labBuilder.step"), 3, "it opens on the Topics step");
  assert.deepEqual(Array.from(lines), ['None of the topics in this draft are in the Microsoft Learn topic list anymore ("Agents overview", "Keep this one"). Choose a topic to continue.'], "one plain sentence");

  // Left on a later step, the draft also says where it opened (an older sentence), and names the topics once.
  const late = await makePage(t, await startDrafts(), [UNRELATED]);
  const lateContent = draftContent({ extra: [GONE_ID], step: 5, labels: { [GONE_ID]: "Agents overview" } });
  lateContent.wizard.picked = [GONE_ID];
  const result = await resume(late, lateContent);
  assert.equal(late.value("labBuilder.step"), 3);
  assert.match(Array.from(result.lines).join(" "), /"Agents overview"\. Pick another topic if you still need that subject\. This draft was on Step 5 of 5: Review and build, but none of its topics are left, so it opened on the Topics step\./);
});

test("a selected topic that leaves the list while the wizard is open is taken out and named once in the status slot", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, SIMILAR, UNRELATED]);
  h.run(`labBuilder.selectedProducts = new Set([${JSON.stringify(PRODUCT)}]); labBuilder.level = 100; labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]); labBuilder.picked = new Set([${JSON.stringify(KEEP.id)}, ${JSON.stringify(UNRELATED.id)}]);`);
  await h.run("lbRefresh()");
  await h.run("lbGoToStep(LB_STEP.topics)");
  await h.settle();
  assert.equal(h.value("lbSelectedCount()"), 2);
  assert.equal(slot(h), "", "nothing is wrong yet");

  // Another tab (or a refresh) takes a topic out of the list; the next time this page asks, it hears about it.
  h.setTopics([KEEP, SIMILAR]);
  await h.run("lbRefresh()");
  await h.settle();
  assert.equal(slot(h), 'The topic "Publish an agent to the store" is no longer in the Microsoft Learn topic list, so it was taken out of your lab. Pick another topic if you still need that subject.');
  assert.equal(h.value("lbSelectedCount()"), 1);
  assert.doesNotMatch(h.text("lb-topic-warnings"), /Unknown topic|learn-microsoft-365/, "the raw warning is not repeated");
  assert.match(h.text("lb-topic-summary"), /1 topic/);
  assert.ok(!h.value("labBuilder.picked.has('" + UNRELATED.id + "')"));

  await h.run("lbRefresh()");
  await h.settle();
  assert.equal(h.value("lbMissing.items.length"), 1, "asking again does not add it a second time");
  assert.deepEqual(h.toasts, [], "and no second message appears anywhere");

  // On Review and build the same words are one plain line instead of a second message in the slot.
  await h.run("lbGoToStep(LB_STEP.review)");
  await h.settle();
  assert.equal(slot(h), "", "the slot gives way to the line");
  assert.match(note(h).textContent, /^The topic "Publish an agent to the store" is no longer in the Microsoft Learn topic list/);
});

test("refreshing from Microsoft Learn says which selected topics are no longer listed", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, UNRELATED]);
  h.run(`labBuilder.selectedProducts = new Set([${JSON.stringify(PRODUCT)}]); labBuilder.level = 100; labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]); labBuilder.picked = new Set([${JSON.stringify(KEEP.id)}, ${JSON.stringify(UNRELATED.id)}]);`);
  await h.run("lbLoadLearn()");
  await h.run("lbRefresh()");
  await h.run("lbGoToStep(LB_STEP.topics)");
  await h.settle();
  h.setTopics([KEEP]);
  await h.run("lbRefreshLearn()");
  await h.settle();
  assert.match(slot(h), /^The topic "Publish an agent to the store" is no longer in the Microsoft Learn topic list, so it was taken out of your lab\./);
  assert.equal(h.value("lbSelectedCount()"), 1);
});

test("a build the server refused for missing topics offers one button that removes exactly those topics and builds again", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, UNRELATED]);
  h.run(`labBuilder.selectedProducts = new Set([${JSON.stringify(PRODUCT)}]); labBuilder.level = 100; labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]); labBuilder.picked = new Set([${JSON.stringify(KEEP.id)}, ${JSON.stringify(UNRELATED.id)}]);`);
  await h.run("lbRefresh()");
  await h.run("lbGoToStep(LB_STEP.review)");
  await h.settle();
  assert.equal(h.value("lbSelectedCount()"), 2);

  h.run(`lbMissingOnBuildProblem({ error: "x", unknownTopics: [{ id: ${JSON.stringify(UNRELATED.id)}, title: "Server title" }] })`);
  assert.equal(note(h).hidden, false);
  assert.equal(note(h).querySelector("p").getAttribute("role"), "alert", "a refused build is announced");
  assert.equal(note(h).querySelector("p").textContent, 'This topic is no longer in the Microsoft Learn topic list: Publish an agent to the store. Remove it and build again.', "the title the person knew wins over the server's");
  assert.equal(note(h).querySelectorAll("button").length, 2, "one button and one quiet link");
  assert.equal(note(h).querySelector("[data-missing-remove]").textContent, "Remove it and build");
  assert.equal(note(h).querySelector("[data-missing-choose]").textContent, "Choose another topic");

  await h.click(note(h).querySelector("[data-missing-remove]"));
  assert.equal(h.value("lbMissing.problem"), null);
  assert.deepEqual(h.value("[...labBuilder.picked]"), [KEEP.id], "exactly the refused topic was removed");
  assert.equal(h.state.generateCalls.length, 1, "the same build ran again");
  assert.deepEqual(h.state.generateCalls[0].features, [KEEP.id], "and without the topic");
  assert.equal(note(h).hidden, true);
});

test("when every topic was refused there is nothing to build: the person is taken to Topics and told so", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP]);
  h.run(`labBuilder.selectedProducts = new Set([${JSON.stringify(PRODUCT)}]); labBuilder.level = 100; labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]); labBuilder.picked = new Set([${JSON.stringify(KEEP.id)}]);`);
  await h.run("lbRefresh()");
  await h.run("lbGoToStep(LB_STEP.review)");
  await h.settle();
  h.run(`lbMissingOnBuildProblem({ unknownTopics: [{ id: ${JSON.stringify(KEEP.id)} }] })`);
  await h.click(note(h).querySelector("[data-missing-remove]"));
  assert.equal(h.state.generateCalls.length, 0, "no empty lab is requested");
  assert.equal(h.value("labBuilder.step"), 3);
  assert.equal(slot(h), "That topic is no longer available, and no other topic is selected. Choose a topic to continue.");
});

test("a preview the server refused takes the topics out and plans again without a dead end", async (t) => {
  const h = await makePage(t, await startDrafts(), [KEEP, UNRELATED]);
  h.run(`labBuilder.selectedProducts = new Set([${JSON.stringify(PRODUCT)}]); labBuilder.level = 100; labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]); labBuilder.picked = new Set([${JSON.stringify(KEEP.id)}, ${JSON.stringify(UNRELATED.id)}]);`);
  await h.run("lbRefresh()");
  await h.settle();
  // The planner's list changed after the recommendation was made: only the planner no longer has the topic.
  h.setTopics([KEEP]);
  h.state.learn = { ...h.state.learn, topics: [KEEP, UNRELATED] };
  await h.run("lbGoToStep(LB_STEP.review)");
  await h.settle();
  assert.deepEqual(h.value("labBuilder.previewModules.map((m) => m.id)"), [KEEP.id], "the preview came back without the topic");
  assert.equal(h.previewCalls.length, 2, "it asked again once");
  assert.match(note(h).textContent, /^The topic "Publish an agent to the store" is no longer in the Microsoft Learn topic list/);
  assert.doesNotMatch(h.text("lb-preview"), /Unknown feature|Refresh from Microsoft Learn/);
});
