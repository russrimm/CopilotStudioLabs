import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { getFeatures, getHarnesses, getFeaturesByCategory } from "../lib/lab-builder/catalog.js";
import { LEVEL_VALUES, LEVEL_LABELS } from "../lib/lab-builder/levels.js";
import { getProducts } from "../lib/lab-builder/products.js";
import { recommend } from "../lib/lab-builder/recommend.js";
import { planLab } from "../lib/lab-builder/planner.js";
import { generateLab } from "../lib/lab-builder/generator.js";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const wizardSource = readFileSync(new URL("../public/lab-builder-wizard.js", import.meta.url), "utf8");
const reviewPane = html.match(/id="lb-pane-5"[\s\S]*?<div class="panel" id="lb-result-panel"/)?.[0] || "";

function previewPayload(request) {
  const plan = planLab(request);
  return {
    title: plan.title,
    slug: plan.slug,
    level: plan.level,
    difficulty: plan.difficulty,
    duration: plan.duration,
    totalMinutes: plan.totalMinutes,
    estimate: plan.estimate,
    harness: plan.harness,
    products: plan.products,
    productNames: plan.productNames,
    includeKnowledgeCheck: Boolean(plan.includeKnowledgeCheck),
    requiresSharepointSite: plan.requiresSharepointSite,
    sharepointSite: {
      name: plan.sharepointSite.name,
      url: plan.sharepointSite.url,
      label: plan.sharepointSite.label,
      configured: plan.sharepointSite.configured,
    },
    agentName: plan.profile.agentName,
    scenario: {
      problem: plan.profile.problem,
      outcome: plan.profile.outcome,
      sampleQuestions: plan.profile.sampleQuestions,
    },
    droppedOutOfLevel: plan.request.droppedOutOfLevel || [],
    deferred: plan.deferred,
    assumedPrereqs: plan.assumedPrereqs,
    relatedLabs: plan.relatedLabs,
    modules: plan.features.map((f) => ({
      id: f.id,
      order: f.order,
      stepOrder: f.stepOrder,
      recapOrder: f.recapOrder,
      stepLabel: f.stepLabel,
      name: f.name,
      category: f.category,
      level: f.level,
      role: f.prerequisite ? "prerequisite" : "level",
      minutes: f.minutes,
      summary: f.summary,
      docUrls: f.docUrls || [],
      learnLinks: f.learnLinks || [],
    })),
    warnings: plan.warnings,
  };
}

function loadReviewHarness() {
  const elements = new Map();
  const stepButtons = [1, 2, 3, 4].map((n) => {
    const li = { hidden: false };
    const span = { textContent: String(n) };
    return {
      dataset: { lbStep: String(n) },
      disabled: n > 1,
      closest: (sel) => (sel === "li" ? li : null),
      querySelector: (sel) => (sel === "span[aria-hidden]" ? span : null),
      setAttribute() {},
      removeAttribute() {},
      classList: { toggle() {}, add() {}, remove() {} },
    };
  });
  const summaryMirror = { innerHTML: "" };
  const previewCalls = [];

  const element = (id) => {
    if (!elements.has(id)) {
      const listeners = new Map();
      let focused = null;
      const node = {
        id,
        innerHTML: "",
        textContent: id.startsWith("lb-heading-") ? `Step ${id.slice(-1)} of 5: Heading` : "",
        value: "",
        type: id === "lb-use-learn" || id === "lb-use-llm" ? "checkbox" : "text",
        checked: id === "lb-use-learn" || id === "lb-use-llm",
        hidden: false,
        disabled: false,
        style: {},
        contains: () => false,
        focus: () => {
          focused = id;
        },
        get lastFocused() {
          return focused;
        },
        clearFocus: () => {
          focused = null;
        },
        querySelector: (selector) => {
          if (selector === 'button[data-outline-action="toggle-edit"]' && node.innerHTML.includes('data-outline-action="toggle-edit"')) {
            return {
              focus: () => {
                focused = "toggle-edit";
              },
            };
          }
          const matchMod = selector.match(/input\[data-outline-module="([^"]+)"\]/);
          if (matchMod) {
            const modId = matchMod[1];
            if (node.innerHTML.includes(`data-outline-module="${modId}"`)) {
              return {
                focus: () => {
                  focused = modId;
                },
              };
            }
            return null;
          }
          if (selector === "input[data-outline-module]" && node.innerHTML.includes("data-outline-module=")) {
            return {
              focus: () => {
                focused = "first-module";
              },
            };
          }
          return null;
        },
        querySelectorAll: () => [],
        addEventListener: (type, handler) => {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(handler);
        },
        dispatch: async (type, target) => {
          for (const handler of listeners.get(type) || []) {
            await handler({ target });
          }
        },
        setAttribute() {},
        removeAttribute() {},
        classList: { toggle() {}, add() {}, remove() {} },
      };
      elements.set(id, node);
    }
    return elements.get(id);
  };

  for (const id of [
    "lb-summary",
    "lb-preview",
    "lb-topic-groups",
    "lb-topic-intro",
    "lb-topic-count",
    "lb-topic-warnings",
    "lb-topic-error",
    "lb-review-error",
    "lb-sticky-next",
    "lb-generate-btn",
    "lb-time",
    "lb-title",
    "lb-agent-name",
    "lb-use-learn",
    "lb-use-llm",
  ]) {
    element(id);
  }

  const context = {
    document: {
      getElementById: element,
      querySelector: () => null,
      querySelectorAll: (selector) => {
        if (selector === "#lb-steps [data-lb-step]") return stepButtons;
        if (selector === "[data-lb-step-summary]") return [summaryMirror];
        return [];
      },
      activeElement: { dataset: {} },
    },
    CSS: { escape: (s) => s },
    escapeHtml: (s) =>
      String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    toast: () => {},
    fetch: async (url, init) => {
      const body = JSON.parse(init.body || "{}");
      if (url === "/api/lab-builder/recommend") {
        return { ok: true, status: 200, json: async () => recommend({ ...body, selected: body.selected }) };
      }
      if (url === "/api/lab-builder/preview") {
        previewCalls.push(body);
        try {
          const payload = previewPayload(body);
          return { ok: true, status: 200, json: async () => payload };
        } catch (err) {
          return { ok: false, status: 400, json: async () => ({ error: err.message }) };
        }
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    },
    setTimeout,
    console,
  };

  vm.createContext(context);
  vm.runInContext(wizardSource, context);
  const run = (code) => vm.runInContext(code, context);

  context.__seed = {
    products: getProducts(),
    harnesses: getHarnesses(),
    levels: LEVEL_VALUES.map((level) => ({ level, label: LEVEL_LABELS[level] })),
    categories: getFeaturesByCategory(),
  };
  run(`
    labBuilder.products = __seed.products;
    labBuilder.harnesses = __seed.harnesses;
    labBuilder.levels = __seed.levels;
    labBuilder.categories = __seed.categories;
    labBuilder.selectedProducts = new Set([LB_DEFAULT_PRODUCT]);
    labBuilder.chosenSteps = new Set(["product", "tailor", "topics"]);
    labBuilder.level = 200;
    labBuilder.harness = "standard";
  `);

  return { run, context, element, stepButtons, summaryMirror, previewCalls };
}

function activeOutlineModuleIds(previewHtml) {
  // Several tables when the review is grouped (one per group), one when Edit order is on.
  const tableHtml = [...previewHtml.matchAll(/<table class="lb-outline">[\s\S]*?<\/table>/g)].map((m) => m[0]).join("");
  return [...tableHtml.matchAll(/<input\b[^>]*data-outline-module="([^"]+)"/g)].map((m) => m[1]);
}

function removedSectionModuleIds(previewHtml) {
  const sectionHtml = previewHtml.match(/<section class="lb-removed-section"[\s\S]*?<\/section>/)?.[0] || "";
  return [...sectionHtml.matchAll(/data-outline-module="([^"]+)"/g)].map((m) => m[1]);
}

/** Press the Edit order / Done button the way the delegated click handler on #lb-preview sees it. */
async function clickEditOrder(element) {
  await element("lb-preview").dispatch("click", {
    closest: (sel) => (sel === "button[data-outline-action]" ? { dataset: { outlineAction: "toggle-edit" } } : null),
  });
}

test("Review and build markup explains module deselection, clarifies time guidance, and exposes accessible review controls", () => {
  assert.ok(reviewPane, "the Review and build pane exists");
  assert.match(reviewPane, /Uncheck any module you do not want\. Then build\./);
  assert.match(reviewPane, /id="lb-review-error"[^>]*role="alert"/);
  assert.match(reviewPane, /id="lb-generate-btn"[^>]*>Build my lab<\/button>/);
  assert.doesNotMatch(reviewPane, /id="lb-next-from-review"|id="lb-next-from-level"/, "Build my lab is the one primary button");
  assert.match(reviewPane, /Time guidance never drops modules: every module kept in your outline stays in the lab\./);
  assert.doesNotMatch(reviewPane, /Nothing is removed: every topic you choose stays in the lab/);
});

test("deselecting modules and prerequisite recaps on Review and build removes them everywhere and omits them from generated labs", async () => {
  const { run, context, element, summaryMirror } = loadReviewHarness();

  // Start with Level 200 Connector tools, which pulls in Generative orchestration (200)
  // plus two Level 100 prerequisite recaps (Create an agent, Write agent instructions).
  run(`labBuilder.picked = new Set(["connector-tools"]);`);
  // Part and Refresher numbers live in the Part column, which only Edit order shows.
  run("labBuilder.editOrder = true");
  element("lb-time").value = "30";
  await context.lbRefresh();
  context.lbGoToStep(5);
  await new Promise((r) => setImmediate(r));

  let previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(activeOutlineModuleIds(previewHtml), [
    "create-agent",
    "agent-instructions",
    "generative-orchestration",
    "connector-tools",
  ]);
  const initialStepLabels = [...previewHtml.matchAll(/<\/td><td>([^<]+)<\/td><th scope="row">/g)].map((m) => m[1]);
  assert.deepEqual(initialStepLabels, ["Refresher 1", "Refresher 2", "Part 1", "Part 2"]);
  assert.match(previewHtml, /2 modules \+ 2 refreshers, about 55 minutes/);
  assert.match(previewHtml, /Optional session 2:/, "55 min against 30 min target suggests a split initially");
  assert.equal(removedSectionModuleIds(previewHtml).length, 0);

  // 1) Uncheck same-level required module "generative-orchestration" via delegated change event on #lb-preview.
  await element("lb-preview").dispatch("change", {
    closest: (sel) =>
      sel === "input[data-outline-module]"
        ? { dataset: { outlineModule: "generative-orchestration" }, checked: false }
        : null,
  });

  previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(
    activeOutlineModuleIds(previewHtml),
    ["create-agent", "agent-instructions", "connector-tools"],
    "single uncheck removes generative-orchestration while keeping un-excluded transitive recaps",
  );
  // Refreshers stay Refresher 1..2 while the remaining main module renumbers cleanly to Part 1.
  const stepCellsAfterFirst = [...previewHtml.matchAll(/<\/td><td>([^<]+)<\/td><th scope="row">/g)].map((m) => m[1]);
  assert.deepEqual(stepCellsAfterFirst, ["Refresher 1", "Refresher 2", "Part 1"]);
  assert.match(previewHtml, /1 module \+ 2 refreshers, about 35 minutes/);
  assert.doesNotMatch(previewHtml, /Total \(estimate\)/, "the total is said once, in the facts line");
  assert.deepEqual(removedSectionModuleIds(previewHtml), ["generative-orchestration"]);
  assert.equal(element("lb-preview").lastFocused, "generative-orchestration", "keyboard focus stays on the toggled module");

  // Sticky summary bar and its step summary mirror agree. Topics and Review and build say the count on the screen itself, so the bar
  // repeats it only on the other steps (it says "refreshers" there too); the Topics checkboxes match Review and build.
  assert.doesNotMatch(element("lb-summary").innerHTML, /topic|refresher/i, "the bar does not repeat the count on Review and build");
  assert.equal(summaryMirror.innerHTML, element("lb-summary").innerHTML);
  run("labBuilder.step = LB_STEP.tailor; lbRenderSummary()");
  assert.match(element("lb-summary").innerHTML, /1 topic \+ 2 refreshers, about 35 min/);
  assert.equal(summaryMirror.innerHTML, element("lb-summary").innerHTML);
  run("labBuilder.step = LB_STEP.review; lbRenderSummary()");
  context.lbRenderTopics();
  const topicsHtmlAfterFirst = element("lb-topic-groups").innerHTML;
  assert.match(topicsHtmlAfterFirst, /data-topic="connector-tools"[^>]*checked/);
  assert.doesNotMatch(topicsHtmlAfterFirst, /data-topic="generative-orchestration"[^>]*checked/);

  // 2) Uncheck lower-level prerequisite recap "agent-instructions" on Review and build.
  await context.lbSetOutlineModule("agent-instructions", false);
  previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(activeOutlineModuleIds(previewHtml), ["create-agent", "connector-tools"]);
  const stepCellsAfterSecond = [...previewHtml.matchAll(/<\/td><td>([^<]+)<\/td><th scope="row">/g)].map((m) => m[1]);
  assert.deepEqual(stepCellsAfterSecond, ["Refresher 1", "Part 1"]);
  assert.match(previewHtml, /1 module \+ 1 refresher, about 30 minutes/);
  assert.doesNotMatch(previewHtml, /Total \(estimate\)/, "the total is said once, in the facts line");
  assert.doesNotMatch(previewHtml, /Optional session 2:/, "30 min now fits the 30 min target without split parts");
  assert.deepEqual(removedSectionModuleIds(previewHtml), ["generative-orchestration", "agent-instructions"]);
  run("labBuilder.step = LB_STEP.tailor; lbRenderSummary()");
  assert.match(element("lb-summary").innerHTML, /1 topic \+ 1 refresher, about 30 min/);
  run("labBuilder.step = LB_STEP.review; lbRenderSummary()");

  context.lbRenderTopics();
  const topicsHtmlAfterSecond = element("lb-topic-groups").innerHTML;
  assert.match(topicsHtmlAfterSecond, /data-prerequisite="create-agent"[^>]*checked/);
  assert.doesNotMatch(topicsHtmlAfterSecond, /data-prerequisite="agent-instructions"[^>]*checked/);

  // 3) Building the lab uses ONLY the remaining active curriculum modules; excluded prerequisites never sneak back in.
  const req = JSON.parse(run("JSON.stringify(lbRequest())"));
  assert.deepEqual(req.features, ["connector-tools"]);
  assert.deepEqual(req.excluded.sort(), ["agent-instructions", "generative-orchestration"]);
  const built = await generateLab(req, { useLearnMcp: false, useLlm: false, write: false });
  assert.equal(built.status, "complete");
  assert.deepEqual(
    built.manifest.modules.map((m) => m.id),
    ["create-agent", "connector-tools"],
  );
  assert.equal(built.manifest.totalMinutes, 30);
  assert.doesNotMatch(built.markdown, /### (?:Step|Recap) \d+ - (?:Recap: )?Generative orchestration/);
  assert.doesNotMatch(built.markdown, /### (?:Step|Recap) \d+ - (?:Recap: )?Write agent instructions/);
  assert.match(built.markdown, /### Recap 1 - Create an agent/);
  assert.match(built.markdown, /### Step 1 - Connector tools/);
  assert.match(built.markdown, /- \*\*Step 1 - Connector tools:\*\*/);

  // 4) Re-select a prerequisite recap individually on Review and build without flagging off-level dropped selections, then Restore all.
  await context.lbSetOutlineModule("agent-instructions", true);
  assert.deepEqual(run("labBuilder.rec.filter.droppedSelections"), []);
  assert.deepEqual(activeOutlineModuleIds(element("lb-preview").innerHTML), [
    "create-agent",
    "agent-instructions",
    "connector-tools",
  ]);
  assert.deepEqual(removedSectionModuleIds(element("lb-preview").innerHTML), ["generative-orchestration"]);

  await element("lb-preview").dispatch("click", {
    closest: (sel) => (sel === "button[data-outline-action]" ? { dataset: { outlineAction: "restore-all" } } : null),
  });
  previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(activeOutlineModuleIds(previewHtml), [
    "create-agent",
    "agent-instructions",
    "generative-orchestration",
    "connector-tools",
  ]);
  assert.equal(removedSectionModuleIds(previewHtml).length, 0);
});

test("unchecking the last remaining module on Review and build keeps the learner on Review, blocks Build, and lets them re-select immediately", async () => {
  const { run, context, element, previewCalls } = loadReviewHarness();

  run(`labBuilder.picked = new Set(["connector-tools"]);`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await new Promise((r) => setImmediate(r));
  assert.equal(run("labBuilder.step"), 5);
  const callsBeforeEmpty = previewCalls.length;

  // Uncheck the sole picked level module.
  await context.lbSetOutlineModule("connector-tools", false);

  assert.equal(run("labBuilder.step"), 5, "must stay on Review and build rather than bouncing back to Topics");
  assert.equal(previewCalls.length, callsBeforeEmpty, "empty curriculum renders client-side without a 400 preview call");
  const emptyHtml = element("lb-preview").innerHTML;
  assert.match(emptyHtml, /No modules remain in your curriculum\./);
  assert.match(emptyHtml, /Re-select at least one module below or go back to Topics\./);
  assert.deepEqual(removedSectionModuleIds(emptyHtml), ["connector-tools"]);
  assert.doesNotMatch(element("lb-summary").innerHTML, /topic/i, "the outline says so; the bar does not repeat it on Review and build");
  run("labBuilder.step = LB_STEP.tailor; lbRenderSummary()");
  assert.match(element("lb-summary").innerHTML, /No topics selected yet/, "the other steps' bar still says so");
  run("labBuilder.step = LB_STEP.review; lbRenderSummary()");
  assert.equal(element("lb-generate-btn").disabled, true, "Build my lab is blocked while 0 modules remain");
  assert.equal(element("lb-sticky-next").textContent, "Build my lab");
  assert.equal(element("lb-sticky-next").disabled, true, "the sticky copy of Build my lab is blocked too");

  // Choosing Review and build again from the step list while empty keeps the learner there, with a plain reason.
  context.lbGoToStep(5);
  assert.equal(run("labBuilder.step"), 5);
  assert.equal(element("lb-review-error").textContent, "Keep or re-select at least one module before building your lab.");

  // Meanwhile, the Topics -> Review and build guard with 0 topics still stays on Topics as before.
  context.lbGoToStep(3);
  assert.equal(run("labBuilder.step"), 3);
  context.lbGoToStep(5);
  assert.equal(run("labBuilder.step"), 3);
  assert.match(element("lb-topic-error").textContent, /Choose at least one topic before you review the lab\./);

  // Return to Review and build after re-checking there: simulate re-selecting from the empty state.
  run(`labBuilder.picked = new Set(["connector-tools"]); labBuilder.excluded.clear();`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await new Promise((r) => setImmediate(r));
  await context.lbSetOutlineModule("connector-tools", false);
  assert.equal(element("lb-sticky-next").disabled, true);

  // Re-check connector-tools right on Review and build.
  await context.lbSetOutlineModule("connector-tools", true);
  assert.equal(element("lb-sticky-next").disabled, false);
  assert.equal(element("lb-generate-btn").disabled, false);
  assert.equal(element("lb-review-error").textContent, "");
  assert.deepEqual(activeOutlineModuleIds(element("lb-preview").innerHTML), [
    "create-agent",
    "agent-instructions",
    "generative-orchestration",
    "connector-tools",
  ]);
});

test("deselecting prerequisite refreshers on Review and build preserves Part 1..M numbering for all main modules", async () => {
  const { context, element, run } = loadReviewHarness();

  run(`labBuilder.picked = new Set(["generative-orchestration", "connector-tools"]);`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await new Promise((r) => setImmediate(r));

  const stepCellsOf = (htmlSnippet) =>
    [...htmlSnippet.matchAll(/<\/td><td>([^<]+)<\/td><th scope="row">/g)].map((m) => m[1]);

  assert.deepEqual(stepCellsOf(element("lb-preview").innerHTML), [], "the Part column is hidden until Edit order is on");
  await clickEditOrder(element);
  assert.deepEqual(stepCellsOf(element("lb-preview").innerHTML), ["Refresher 1", "Refresher 2", "Part 1", "Part 2"]);

  // Uncheck first refresher: the remaining one becomes Refresher 1, main modules stay Part 1, Part 2.
  await context.lbSetOutlineModule("create-agent", false);
  assert.deepEqual(activeOutlineModuleIds(element("lb-preview").innerHTML), [
    "agent-instructions",
    "generative-orchestration",
    "connector-tools",
  ]);
  assert.deepEqual(stepCellsOf(element("lb-preview").innerHTML), ["Refresher 1", "Part 1", "Part 2"]);

  // Uncheck second refresher too: main modules still stay Part 1, Part 2.
  await context.lbSetOutlineModule("agent-instructions", false);
  assert.deepEqual(activeOutlineModuleIds(element("lb-preview").innerHTML), [
    "generative-orchestration",
    "connector-tools",
  ]);
  assert.deepEqual(stepCellsOf(element("lb-preview").innerHTML), ["Part 1", "Part 2"]);
});

const settle = () => new Promise((resolve) => setImmediate(resolve));
const escaped = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const headerTexts = (previewHtml) =>
  [...(previewHtml.match(/<thead\b[^>]*>[\s\S]*?<\/thead>/)?.[0] || "").matchAll(/<th\b[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);

test("Review rows show only Include, the title, and the time; Edit order adds order, part, description, and Learn links, and Done hides them again with focus on the toggle", async () => {
  const { run, context, element } = loadReviewHarness();
  const summary = getFeatures().find((f) => f.id === "connector-tools").summary;

  run(`labBuilder.picked = new Set(["connector-tools"]);`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await settle();
  const preview = element("lb-preview");

  // Default: Include, Module, Estimated time, and nothing else.
  let previewHtml = preview.innerHTML;
  assert.deepEqual(headerTexts(previewHtml), ["Include", "Module", "Estimated time"]);
  assert.equal(run("labBuilder.editOrder"), false);
  assert.doesNotMatch(previewHtml, /data-outline-move|lb-outline-order-controls|lb-outline-order-col/, "no move buttons");
  assert.doesNotMatch(previewHtml, /<td>(?:Part|Refresher) \d+<\/td>/, "no Part column");
  assert.doesNotMatch(previewHtml, /lb-learn-source|lb-learn-links/, "no Microsoft Learn links");
  assert.doesNotMatch(previewHtml, /lb-feature-summary|lb-outline-desc-/, "no description");
  assert.ok(!previewHtml.includes(escaped(summary)), "the module description is not in the row");
  assert.match(previewHtml, /<td>about \d+ min<\/td>/);
  // The rows come in a group named for the product, with its count; the column titles are for a screen reader only.
  assert.match(previewHtml, /<details class="lb-outline-group" data-outline-group="product:[^"]+" data-outline-default="open" open>/, "one small group starts open");
  assert.match(previewHtml, /<span class="lb-outline-group-count">\d+ of \d+ topics? · about \d+ min<\/span>/);
  assert.match(previewHtml, /<thead class="sr-only">/);
  assert.match(previewHtml, /<caption class="sr-only">Lab outline with estimated time per module<\/caption>/);
  assert.doesNotMatch(previewHtml, /Total \(estimate\)/, "the total is said once, in the facts line");
  assert.match(previewHtml, /data-outline-action="toggle-edit" aria-expanded="false">Edit order<\/button>/);

  // Edit order brings back the Order and Part columns, each module's description, and its Microsoft Learn links.
  preview.clearFocus();
  await clickEditOrder(element);
  previewHtml = preview.innerHTML;
  assert.equal(run("labBuilder.editOrder"), true);
  assert.deepEqual(headerTexts(previewHtml), ["Include", "Order", "Part", "Module", "Estimated time"]);
  assert.match(previewHtml, /data-outline-move="up"[^>]*data-outline-module="create-agent"/);
  assert.match(previewHtml, /data-outline-move="down"[^>]*data-outline-module="connector-tools"/);
  assert.match(previewHtml, /<td>Refresher 1<\/td>/);
  assert.match(previewHtml, /<td>Part 1<\/td>/);
  assert.doesNotMatch(previewHtml, /<td>(?:Step|Recap) \d+<\/td>/, "the manifest's Step and Recap labels are not shown as they are");
  assert.match(previewHtml, /id="lb-outline-desc-connector-tools" class="lb-feature-summary"/);
  assert.ok(previewHtml.includes(escaped(summary)), "the module description is shown");
  assert.match(previewHtml, /class="lb-learn-source"/, "Microsoft Learn links are shown");
  assert.doesNotMatch(previewHtml, /class="lb-outline-group"/, "Edit order shows the one order the lab follows, not groups");
  assert.doesNotMatch(previewHtml, /<thead class="sr-only">/, "the Order and Part titles are shown while the controls are");
  assert.match(previewHtml, /data-outline-action="toggle-edit" aria-expanded="true">Done<\/button>/);
  assert.equal(preview.lastFocused, "toggle-edit", "focus stays on the toggle after the table changes");

  // Done hides them again, and focus is still on the toggle.
  preview.clearFocus();
  await clickEditOrder(element);
  previewHtml = preview.innerHTML;
  assert.equal(run("labBuilder.editOrder"), false);
  assert.deepEqual(headerTexts(previewHtml), ["Include", "Module", "Estimated time"]);
  assert.doesNotMatch(previewHtml, /data-outline-move|lb-learn-source|lb-feature-summary|<td>(?:Part|Refresher) \d+<\/td>/);
  assert.match(previewHtml, /data-outline-action="toggle-edit" aria-expanded="false">Edit order<\/button>/);
  assert.equal(preview.lastFocused, "toggle-edit");
});

test("a custom module order still shows 'Custom module order active' with Reset default order while Edit order is off", async () => {
  const { run, context, element, previewCalls } = loadReviewHarness();

  run(`labBuilder.picked = new Set(["generative-orchestration", "connector-tools"]);`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await settle();
  assert.doesNotMatch(element("lb-preview").innerHTML, /lb-outline-order-bar|Custom module order active/, "the default order shows no bar");

  // Moving a module is an Edit order action, but the order it leaves behind is shown whether or not Edit order is open.
  await context.lbMoveOutlineModule("connector-tools", "up");
  await settle();
  assert.equal(run("labBuilder.editOrder"), false);
  const order = JSON.parse(run("JSON.stringify(labBuilder.moduleOrder)"));
  assert.ok(order.indexOf("connector-tools") < order.indexOf("generative-orchestration"), "the order was changed");
  assert.deepEqual(JSON.parse(JSON.stringify(previewCalls.at(-1).moduleOrder)), order, "and is sent with the preview");
  let previewHtml = element("lb-preview").innerHTML;
  assert.match(previewHtml, /<div class="lb-outline-order-bar"><span class="lb-outline-order-status">Custom module order active<\/span>/);
  assert.match(previewHtml, /data-outline-action="reset-order">Reset default order<\/button>/);
  assert.doesNotMatch(previewHtml, /data-outline-move/, "the move buttons stay hidden");

  await element("lb-preview").dispatch("click", {
    closest: (sel) => (sel === "button[data-outline-action]" ? { dataset: { outlineAction: "reset-order" } } : null),
  });
  previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(JSON.parse(run("JSON.stringify(labBuilder.moduleOrder)")), []);
  assert.doesNotMatch(previewHtml, /lb-outline-order-bar|Custom module order active/, "Reset default order puts the default order back");
});

test("the outline is a title and one facts line, without the old pills or the scenario paragraph", async () => {
  const { run, context, element, previewCalls } = loadReviewHarness();

  // Everything the old pills reported is on: a knowledge check, an agent name, and a SharePoint site.
  run(`labBuilder.level = 100; labBuilder.picked = new Set(["create-agent", "knowledge-sharepoint"]); labBuilder.includeKnowledgeCheck = true;`);
  element("lb-agent-name").value = "Contoso Assistant";
  element("lb-sharepoint-site-name").value = "Contoso Team";
  element("lb-sharepoint-site-url").value = "https://contoso.sharepoint.com/sites/team";
  await context.lbRefresh();
  context.lbGoToStep(5);
  await settle();
  const request = previewCalls.at(-1);
  assert.equal(request.includeKnowledgeCheck, true);
  assert.equal(request.sharepointSiteName, "Contoso Team");
  assert.equal(request.agentName, "Contoso Assistant");

  const previewHtml = element("lb-preview").innerHTML;
  assert.match(previewHtml, /<div class="lb-outline-title">[^<]+<\/div>/);
  assert.match(
    previewHtml,
    /<p class="lb-outline-facts">\d+ modules?(?: \+ \d+ refreshers?)?, about [^<·]+\.<\/p>/,
    "the facts are the count and the time; the level is in Your lab so far, and the page says once that times are estimates",
  );
  assert.doesNotMatch(previewHtml, /scenario-pill/, "no pills");
  assert.doesNotMatch(previewHtml, /Agent: |mini-quizzes|SharePoint site:|estimate, not a limit/);
  assert.doesNotMatch(previewHtml, /<th scope="col">Level<\/th>/, "no Level column");
  const problem = planLab(JSON.parse(JSON.stringify(request))).profile.problem;
  assert.ok(problem && !previewHtml.includes(escaped(problem)), "no scenario paragraph");
});

test("sub-topic rows read 'Sub-topic: title', say 'left out' when unchecked, and show their Microsoft Learn link only with Edit order", async () => {
  const { run, context, element } = loadReviewHarness();
  const learn = "https://learn.microsoft.com/microsoft-copilot-studio";
  const realFetch = context.fetch;
  context.fetch = async (url, init) => {
    const res = await realFetch(url, init);
    if (url !== "/api/lab-builder/preview") return res;
    const payload = await res.json();
    payload.modules.find((m) => m.id === "connector-tools").subtopics = [
      { id: "learn-sub-overview", title: "Connector tools overview", url: `${learn}/connector-tools-overview`, included: true, minutes: 5 },
      { id: "learn-sub-limits", title: "Connector tools limits", url: `${learn}/connector-tools-limits`, included: false, minutes: 5 },
    ];
    return { ok: true, status: 200, json: async () => payload };
  };

  run(`labBuilder.picked = new Set(["connector-tools"]);`);
  await context.lbRefresh();
  context.lbGoToStep(5);
  await settle();

  const subRowTexts = (previewHtml) =>
    [...previewHtml.matchAll(/<tr class="lb-outline-subrow[^"]*">[\s\S]*?<\/tr>/g)].map((m) => m[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  let previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(subRowTexts(previewHtml), [
    "Sub-topic: Connector tools overview about 5 min",
    "Sub-topic: Connector tools limits left out",
  ]);
  assert.match(previewHtml, /<tr class="lb-outline-subrow lb-outline-subrow-off">/, "a left-out sub-topic is dimmed");
  assert.match(previewHtml, /data-outline-subtopic="learn-sub-overview"[^>]*checked/);
  assert.doesNotMatch(previewHtml, /data-outline-subtopic="learn-sub-limits"[^>]*checked/);
  assert.match(previewHtml, /1 of 2 sub-topics included/);
  assert.doesNotMatch(previewHtml, /lb-learn-source/, "no Microsoft Learn links until Edit order");

  await clickEditOrder(element);
  previewHtml = element("lb-preview").innerHTML;
  assert.deepEqual(subRowTexts(previewHtml).map((text) => text.replace(/ Microsoft Learn$/, "").replace(/ Microsoft Learn /, " ")), [
    "Sub-topic: Connector tools overview about 5 min",
    "Sub-topic: Connector tools limits left out",
  ]);
  assert.match(previewHtml, new RegExp(`href="${learn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/connector-tools-overview"`));
});
