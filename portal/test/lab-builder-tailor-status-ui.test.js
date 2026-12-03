/**
 * Tailor it (Step 2) is never a blank page, and the counts it shows agree with the Product step and the Topics step.
 *
 * The browser script runs inside node:vm against the fake DOM, the real markup of the Lab Builder stage from index.html, and a
 * fetch that answers from the real recommend code. Nothing touches a network or a browser. Only made-up names appear.
 *
 * What a person must see:
 *  - a product added from Learn shows its topics at each level (not "No topics yet"), with one sentence that says how many it has;
 *  - a check that fails says what happened in plain words and offers Try again, and Continue still works;
 *  - a product with no topics at any level says so in one sentence and offers Continue to Topics;
 *  - without the list of levels the step says so and offers Try again;
 *  - a reviewed product's card says how many more topics Microsoft Learn gave it;
 *  - Topics opens the group of topics when nothing is suggested, so the first thing on screen is the topics.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

import { getFeaturesByCategory, getHarnesses } from "../lib/lab-builder/catalog.js";
import { defaultDifferencesFor } from "../lib/lab-builder/differences.js";
import { getProducts, setCustomProducts } from "../lib/lab-builder/products.js";
import { recommend } from "../lib/lab-builder/recommend.js";
import { normalizeLearnUrl, topicId } from "../lib/lab-builder/topic-sanitize.js";
import { buildUserProduct } from "../lib/lab-builder/user-products.js";
import { getIndustries, getRoles } from "../lib/scenarios.js";
import { createFakeDom } from "./fixtures/fake-dom.js";
import { installInnerHtml, parseHtml } from "./fixtures/fake-html.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const portalRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (name) => readFileSync(join(portalRoot, "public", name), "utf8");
const WIZARD = read("lab-builder-wizard.js");
const HTML = read("index.html");
const STAGE = HTML.slice(HTML.indexOf('<div class="lb-wizard-stage"'), HTML.indexOf('<div class="panel" id="lb-result-panel"'));

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const reply = (status, payload) => ({ ok: status >= 200 && status < 300, status, json: async () => clone(payload) });

const LEVELS = [{ level: 100, label: "Beginner" }, { level: 200, label: "Intermediate" }, { level: 300, label: "Advanced" }];
const CUSTOM = buildUserProduct({ name: "Contoso Agent Builder", root: "https://learn.microsoft.com/contoso-agent-builder" });

after(() => setCustomProducts(undefined));

/** Topics Learn gave the added product: real concept ids (none of which names it), spread over the three levels. */
function addedTopics(count = 12) {
  const concepts = ["tools", "skills", "integrations", "publish", "governance", "monitor"];
  return Array.from({ length: count }, (_, index) => {
    const url = normalizeLearnUrl(`https://learn.microsoft.com/contoso-agent-builder/page-${index}`);
    return {
      id: topicId(url), title: `Contoso page ${index}`, product: CUSTOM.id, summary: `Contoso page ${index} explains one part of the product.`,
      urls: [url], harnesses: [], conceptId: concepts[index % concepts.length], availability: null, status: "new", featureIds: [],
      level: [100, 200, 200, 300][index % 4], firstSeen: "2026-11-20", lastSeen: "2026-11-20", changedAt: null, contentHash: "0123456789abcdef",
    };
  });
}

/** `topics` is what Learn gave the added product; `levels` is the list of levels the page was sent. */
function makeWizard({ topics = addedTopics(), levels = LEVELS } = {}) {
  setCustomProducts([CUSTOM]);
  const dom = createFakeDom();
  installInnerHtml(dom);
  const { document, FakeEvent } = dom;
  for (const node of parseHtml(STAGE, document)) document.body.appendChild(node);

  const h = { document, FakeEvent, mode: "ok", recommendCalls: 0, featuresCalls: 0 };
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
    toast: () => {},
    setActiveTab() {},
    fetch: async (url, init = {}) => {
      if (url === "/api/lab-builder/recommend") {
        h.recommendCalls += 1;
        if (h.mode === "network") throw new TypeError("Failed to fetch");
        if (h.mode === "server") return reply(500, { error: "Something went wrong on our side. Try again in a moment.", requestId: "r1" });
        try {
          return reply(200, recommend(JSON.parse(init.body), { topics, checks: [] }));
        } catch (err) {
          return reply(400, { error: err.message });
        }
      }
      if (url === "/api/lab-builder/features") {
        h.featuresCalls += 1;
        return reply(200, { levels: LEVELS, products: [] });
      }
      if (String(url).startsWith("/api/lab-builder/")) return reply(200, { topics: [], checks: [], labs: [] });
      throw new Error(`Unexpected fetch ${url}`);
    },
  });
  vm.runInContext(WIZARD, context, { filename: "lab-builder-wizard.js" });
  const harnesses = getHarnesses();
  context.__seed = {
    products: getProducts(),
    harnesses,
    categories: getFeaturesByCategory(),
    industries: getIndustries(),
    roles: getRoles(),
    levels,
    differenceDefaults: Object.fromEntries(harnesses.map((x) => [x.id, defaultDifferencesFor(x.id)])),
    learn: { topics: [], checks: [] },
  };
  vm.runInContext("Object.assign(labBuilder, __seed); labBuilder.loaded = true; lbBindTopicEvents(); lbRenderAllSteps();", context);
  h.run = (code) => vm.runInContext(code, context);
  h.state = (expr) => clone(vm.runInContext(`(${expr})`, context));
  h.settle = async () => {
    for (let i = 0; i < 16; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  h.byId = (id) => document.getElementById(id);
  h.text = (id) => h.byId(id).textContent.replace(/\s+/g, " ").trim();
  h.all = (selector) => [...document.querySelectorAll(selector)];
  h.choose = async (id) => {
    const box = h.all("#lb-product-options input").find((input) => input.getAttribute("value") === id);
    assert.ok(box, `the card for ${id} exists`);
    // The fake DOM does not read a control's value from its attribute the way a browser does.
    box.value = id;
    box.checked = true;
    box.dispatchEvent(new FakeEvent("change"));
    await h.settle();
  };
  h.toTailor = async (id = CUSTOM.id) => {
    await h.choose(id);
    h.run("lbNextStep()");
    await h.settle();
  };
  h.levelCounts = () => h.all("#lb-level-options .lb-seg-count").map((el) => el.textContent.replace(/\s+/g, " ").trim());
  return h;
}

test("a product added from Learn: Tailor it counts its topics at each level and says how many it has", async () => {
  const topics = addedTopics(12);
  const h = makeWizard({ topics });
  await h.toTailor();
  assert.equal(h.state("labBuilder.step"), 2);
  const counts = h.levelCounts();
  assert.deepEqual(counts, ["Beginner · 3 topics", "Intermediate · 6 topics", "Advanced · 3 topics"]);
  assert.equal(h.text("lb-level-found"), "Contoso Agent Builder: 12 topics, 3 at Level 100, 6 at Level 200, and 3 at Level 300.");
  assert.equal(h.byId("lb-tailor-status").hidden, true, "nothing is wrong, so no notice");
});

test("a check that fails says what happened in plain words, offers Try again, and Continue still works", async () => {
  const h = makeWizard();
  h.mode = "server";
  await h.toTailor();
  const status = h.byId("lb-tailor-status");
  assert.equal(status.hidden, false);
  assert.match(h.text("lb-tailor-status"), /^We could not check which topics each level has for Contoso Agent Builder\. Something went wrong on our side\. Try again in a moment\. You can still continue to Topics\. Try again$/);
  assert.equal(h.all("#lb-level-options input").length, 3, "the three levels can still be chosen");

  h.mode = "ok";
  const before = h.recommendCalls;
  status.querySelector("[data-tailor-retry]").click();
  await h.settle();
  assert.ok(h.recommendCalls > before, "Try again asks again");
  assert.equal(h.byId("lb-tailor-status").hidden, true);
  assert.deepEqual(h.levelCounts(), ["Beginner · 3 topics", "Intermediate · 6 topics", "Advanced · 3 topics"]);
});

test("a portal that does not answer is told in plain words, not as a script error", async () => {
  const h = makeWizard();
  h.mode = "network";
  await h.toTailor();
  assert.match(h.text("lb-tailor-status"), /for Contoso Agent Builder\. The portal did not answer as expected\. You can still continue to Topics\./);
  assert.ok(!/TypeError|fetch/i.test(h.text("lb-tailor-status")));
});

test("a product with no topics at any level says there is nothing to tailor and offers Continue to Topics", async () => {
  const h = makeWizard({ topics: [] });
  await h.toTailor();
  assert.equal(h.byId("lb-tailor-status").hidden, false);
  assert.equal(h.text("lb-tailor-status"), "There is nothing to tailor yet: there are no topics at any level for Contoso Agent Builder. Continue to Topics");
  assert.equal(h.text("lb-level-found"), "");
  assert.deepEqual(h.levelCounts(), ["Beginner · No topics yet", "Intermediate · No topics yet", "Advanced · No topics yet"]);
  h.byId("lb-tailor-status").querySelector("[data-tailor-continue]").click();
  await h.settle();
  assert.equal(h.state("labBuilder.step"), 3, "the one button goes on to Topics");
});

test("without the list of levels the step says so and Try again brings it back", async () => {
  const h = makeWizard({ levels: [] });
  await h.toTailor();
  assert.equal(h.text("lb-tailor-status"), "The list of levels did not load. You can still continue to Topics. Try again");
  assert.equal(h.all("#lb-level-options input").length, 0);
  h.byId("lb-tailor-status").querySelector("[data-tailor-retry]").click();
  await h.settle();
  assert.equal(h.featuresCalls, 1);
  assert.equal(h.all("#lb-level-options input").length, 3);
  assert.equal(h.byId("lb-tailor-status").hidden, true);
});

test("a reviewed product's card says how many more topics Microsoft Learn gave it, so the card and the next steps agree", async () => {
  const h = makeWizard();
  const card = () => h.all("#lb-product-options label").find((label) => label.querySelector("input")?.getAttribute("value") === "m365-copilot-agent-builder");
  assert.ok(!/plus \d+ from Microsoft Learn/.test(card().textContent), "nothing is said until the list is known");
  h.run('lbApplyLearn({ topics: [], products: { "m365-copilot-agent-builder": { newTopics: 38 }, "copilot-studio": { newTopics: 1 } } })');
  assert.match(card().textContent.replace(/\s+/g, " "), /Curated and reviewed here\. \d+ topics, plus 38 from Microsoft Learn \(not reviewed\)\./);
  const studio = h.all("#lb-product-options label").find((label) => label.querySelector("input")?.getAttribute("value") === "copilot-studio");
  assert.match(studio.textContent.replace(/\s+/g, " "), /plus 1 from Microsoft Learn \(not reviewed\)/);
});

test("Topics opens the one group when nothing is suggested, and names it for the level", async () => {
  const h = makeWizard();
  await h.toTailor();
  h.run("lbNextStep()");
  await h.settle();
  assert.equal(h.state("labBuilder.step"), 3);
  const group = h.all("#lb-topic-groups details[data-group]");
  assert.deepEqual(group.map((el) => el.dataset.group), ["also"], "nothing is suggested for a product with no reviewed topics");
  assert.equal(group[0].open, true, "the topics are on screen, not behind a count");
  assert.equal(h.text("lb-group-title-also"), "Topics for this level");
  assert.equal(group[0].querySelectorAll("input[data-topic]").length, 3, "the three Level 100 topics");
  assert.ok(!/not yet grouped/.test(group[0].textContent), "the badge says New from Learn; the group name is not repeated on every row");
});
