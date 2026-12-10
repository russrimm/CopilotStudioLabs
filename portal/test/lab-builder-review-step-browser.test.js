/**
 * Review and build (Step 5) is a short, linear review: the topics by product, the few options that matter as plain rows, and
 * everything else behind one "More options". This file checks it in a real headless Chromium against a throwaway portal
 * (throwaway storage, throwaway user-products file, Microsoft Learn, AI and capture answers stubbed or off, no real build).
 *
 * Two promises are kept here:
 *  - the page is calm: Build is always reachable, the step stays short, nothing is boxed or cut off, and every option
 *    is still there when it is opened (More options, the topic groups);
 *  - nothing changed for the server: the request the Build button sends is the same for the same choices.
 *
 * The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REQUESTS_FILE = resolve(here, "fixtures", "review-step-requests.json");
const cleanups = [];
const ctx = {};

const THREE = ["copilot-studio", "m365-copilot-agent-builder", "ai-foundry"];
const LONG_NAME = "Contoso Corporation Advanced Artificial Intelligence and Machine Learning Foundry Platform for Enterprise Document Understanding";
const READY = {
  mode: "local-user", state: "ready", possible: true, available: true, reason: "ready", message: "Signed in as octo-trainer.", signedIn: true, signedInAs: "octo-trainer", needsSignIn: false, provider: "GitHub Copilot",
  sends: "AI sees only the lab's topic text from Microsoft Learn and the catalog, and the scenario fields you typed.",
};
const MODELS = {
  provider: "GitHub Copilot",
  models: [
    { id: "gpt-fast", name: "GPT Fast", cost: "Uses 0.33 of a premium request for each prompt", warning: null },
    { id: "gpt-smart", name: "GPT Smart", cost: "Uses 1 premium request for each prompt", warning: null },
  ],
};
const CONNECTED = {
  companion: { connected: true, lastSeenAt: new Date().toISOString(), connectedCount: 1, deviceCount: 1, busy: false, signedInProducts: [], devices: [{ id: "dev_0123456789ab", name: "Ada PC", platform: "win32", connected: true, busy: false, lastSeenAt: new Date().toISOString(), signedInProducts: [] }], downloadUrl: "/api/capture/companion.zip", onlineWindowSec: 90 },
  serverBrowser: { available: false },
  tenantUrls: { set: false, names: [] },
  sharedLibrary: { location: "persistent", persistent: true, total: 20, captured: 0, missing: 20, needsReview: 0 },
  jobs: { queued: 0, active: 0 },
  pairing: { codeTtlSec: 600 },
  limits: { maxUploadBytes: 8 * 1024 * 1024, acceptedTypes: ["image/png", "image/jpeg", "image/webp"] },
};

before(async () => {
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const { base } = await startPortal({
    storageRoot: join(tmp("review-step-storage-"), "storage"),
    tmp,
    cleanups,
    env: { LAB_BUILDER_USER_PRODUCTS: join(tmp("review-step-products-"), "user-products.json"), LAB_BUILDER_VENDOR_DOCS: "off" },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

/**
 * Opens the wizard, picks the products, and goes to Review and build. `stubs` turns on the AI and capture answers; the
 * generate route records what the page sends and answers with an error, so nothing is ever built.
 */
async function openReview({ products = ["copilot-studio"], viewport = { width: 1440, height: 900 }, theme = "light", ai = false, capture = false, topics = null, longName = false } = {}) {
  const context = await ctx.browser.newContext({ viewport });
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("portal-theme", value);
    } catch {
      /* storage unavailable */
    }
  }, theme);
  const page = await context.newPage();
  const errors = [];
  const sent = [];
  page.on("pageerror", (err) => errors.push(err.message));
  if (ai) {
    await page.route("**/api/ai/status", (route) => route.fulfill({ json: READY }));
    await page.route("**/api/ai/models", (route) => route.fulfill({ json: MODELS }));
  }
  await page.route("**/api/capture/status", (route) => (capture ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CONNECTED) }) : route.continue()));
  await page.route("**/api/lab-builder/generate", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: "stubbed: no lab is built in this test" } });
  });
  await page.goto(`${ctx.base}/#labbuilder`);
  await expandAllProducts(page);
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  if (longName) {
    await page.evaluate((name) => {
      const product = labBuilder.products.find((p) => p.id === "ai-foundry");
      product.name = name;
      product.shortName = name;
      lbRenderProducts();
    }, LONG_NAME);
  }
  for (const id of products) await page.click(`#lb-product-options label:has(input[value="${id}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#lb-level-options .lb-seg-count").length === 3);
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page.waitForSelector("#lb-topic-groups details.lb-group");
  await page.waitForFunction(() => /^Suggested lab: \d+ topics?/.test(document.getElementById("lb-topic-summary").textContent));
  if (topics) await pickTopics(page, topics);
  await page.click("#lb-pane-3 .lb-nav-next");
  await page.waitForSelector("#lb-pane-4", { state: "visible" });
  await page.click("#lb-pane-4 .lb-nav-next");
  await page.waitForSelector("#lb-pane-5", { state: "visible" });
  await page.waitForFunction(() => {
    const el = document.getElementById("lb-preview");
    return el && !/Planning your lab/.test(el.textContent) && el.textContent.trim().length > 20 && document.querySelector("#lb-preview input[data-outline-module]");
  });
  if (ai) await page.waitForFunction(() => typeof labBuilderAi !== "undefined" && labBuilderAi.status?.available === true);
  // The computer check answers last; the Screenshots row is complete once it has.
  await page.waitForFunction(() => document.getElementById("lb-capture-on-build-status").textContent.length > 20);
  if (capture) await page.waitForFunction(() => !document.getElementById("lb-capture-on-build").disabled);
  return { context, page, errors, sent };
}

/** Chooses `count` topics from the Topics step (spread over the chosen products), or all of them with "all". Learn-refreshed topics are left out: they can vanish between the list and the plan. */
async function pickTopics(page, count) {
  await page.evaluate(async (want) => {
    const owner = new Map(lbFeatureList().map((f) => [f.id, f.product || "copilot-studio"]));
    const byProduct = new Map();
    for (const id of (labBuilder.rec?.concepts || []).flatMap((c) => c.topics.map((t) => t.id)).filter((id) => !id.startsWith("learn-"))) {
      const key = owner.get(id) || "copilot-studio";
      if (!byProduct.has(key)) byProduct.set(key, []);
      byProduct.get(key).push(id);
    }
    const chosen = [];
    for (let round = 0; round < 80 && (want === "all" || chosen.length < want); round += 1) {
      for (const ids of byProduct.values()) if (ids[round] && (want === "all" || chosen.length < want)) chosen.push(ids[round]);
    }
    labBuilder.picked = new Set(chosen);
    labBuilder.pickedAuto = false;
    labBuilder.chosenSteps.add("topics");
    await lbRefresh();
  }, count);
}

/** Opens every closed group and More options in the step, and the brand fields, the way a person who wants to see everything would. */
async function openEverything(page) {
  await page.evaluate(() => document.querySelectorAll("#lb-pane-5 details").forEach((d) => (d.open = true)));
  if (await page.locator("#lb-customize-card").isHidden()) await page.click("#lb-brand-change");
}

/** The request one click of Build sends, with the topic lists swapped for a sentinel (they follow the catalog, not this step). */
async function pressBuild(page, sent) {
  const before = sent.length;
  await page.click("#lb-generate-btn");
  await page.waitForFunction(() => !document.getElementById("lb-generate-btn").disabled);
  assert.equal(sent.length, before + 1, "one request per click");
  return sent[sent.length - 1];
}

function normalize(body, expectedExcluded) {
  assert.ok(Array.isArray(body.features) && body.features.length > 0 && body.features.every((id) => typeof id === "string"), "the request lists the chosen topics");
  assert.deepEqual(body.excluded, expectedExcluded, "the excluded list holds exactly the modules that were unchecked");
  return { ...body, features: "<topics>", excluded: "<excluded>" };
}

const SCENARIOS = [
  {
    id: "default",
    title: "one built-in product, defaults",
    open: {},
    act: async () => {},
  },
  {
    id: "three-products",
    title: "three products, about 12 topics",
    open: { products: THREE, topics: 12 },
    act: async () => {},
  },
  {
    id: "typed-options",
    title: "every option on this step set by hand",
    open: {},
    act: async (page) => {
      await openEverything(page);
      await page.fill("#lb-time", "180");
      await page.fill("#lb-title", "Contoso onboarding lab");
      await page.fill("#lb-agent-name", "Ada");
      await page.uncheck("#lb-use-llm");
      await page.check("#lb-include-knowledge-check");
      await page.fill("#lb-sharepoint-site-name", "Contoso Operations Hub");
      await page.fill("#lb-sharepoint-site-url", "https://contoso.sharepoint.com/sites/OperationsHub");
      await page.fill("#lb-ov-companyName", "Contoso");
      await page.fill("#lb-ov-tagline", "Learn by doing");
    },
  },
  {
    id: "one-module-unchecked",
    title: "one module unchecked on this step",
    open: {},
    act: async (page, run) => {
      await openEverything(page);
      const id = await page.evaluate(() => document.querySelector('#lb-preview input[data-outline-module][data-outline-role="level"]').dataset.outlineModule);
      await page.uncheck(`#lb-preview input[data-outline-module="${id}"]`);
      await page.waitForFunction((moduleId) => labBuilder.excluded.has(moduleId) && !document.querySelector(`#lb-preview input[data-outline-module="${moduleId}"]:checked`), id);
      run.excluded = [id];
    },
  },
  {
    id: "ai-writing",
    title: "AI writing on, with a model",
    open: { ai: true },
    act: async (page) => {
      await openEverything(page);
      await page.check("#lb-ai-enabled");
      await page.waitForFunction(() => labBuilderAi.models.length > 0);
      await page.selectOption("#lb-ai-model", "gpt-smart");
      await page.uncheck("#lb-ai-scope-labday");
    },
  },
  {
    id: "capture-after-build",
    title: "a connected computer, screenshots right after the build",
    open: { capture: true },
    act: async (page) => {
      await page.check("#lb-capture-on-build");
    },
  },
  {
    id: "capture-later",
    title: "a connected computer, screenshots later (the default)",
    open: { capture: true },
    act: async () => {},
  },
  {
    id: "replace-lab",
    title: "editing a lab and choosing to replace it",
    open: {},
    act: async (page) => {
      await page.evaluate(() => lbSetEditing({ labId: "demo-lab", title: "Demo lab" }));
      await page.check('input[name="lb-save-mode"][value="replace"]');
    },
  },
  {
    id: "edit-save-as-new",
    title: "editing a lab and keeping the save as a new lab",
    open: {},
    act: async (page) => {
      await page.evaluate(() => lbSetEditing({ labId: "demo-lab", title: "Demo lab" }));
    },
  },
  {
    id: "sharepoint-product",
    title: "a product that needs a SharePoint site, left blank",
    open: { products: ["sharepoint-ai"] },
    act: async () => {},
  },
];

const recording = process.env.RECORD_REQUESTS === "1";

test("the build request is the same for the same choices in every state of this step", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const golden = recording ? {} : JSON.parse(readFileSync(REQUESTS_FILE, "utf8"));
  const recorded = {};
  for (const scenario of SCENARIOS) {
    const { context, page, errors, sent } = await openReview(scenario.open);
    try {
      const run = { excluded: [] };
      await scenario.act(page, run);
      const body = normalize(await pressBuild(page, sent), run.excluded);
      recorded[scenario.id] = body;
      if (!recording) {
        assert.equal(JSON.stringify(body), JSON.stringify(golden[scenario.id]), `${scenario.title}: the request body (key order included)`);
      }
      assert.deepEqual(errors, [], `${scenario.title}: no script errors`);
    } finally {
      await context.close();
    }
  }
  if (recording) writeFileSync(REQUESTS_FILE, `${JSON.stringify(recorded, null, 2)}\n`);
});

// ── The page is calm ─────────────────────────────────────────────────────────────────────────────

/**
 * How tall the step may be, in windows of its own height, at 1440x900 and at 390x844. They come from measuring the old and the
 * new step (see docs/lab-builder.md): the default step went from 1.45 to 0.89 windows wide and from 2.03 to 1.43 narrow, and
 * three products went from 1.63 to 0.99 wide and from 2.53 to 1.62 narrow; each limit keeps about 10 percent over what the
 * new step measures. `blocks` is the most fieldsets, groups and sections shown at once (the groups of topics count).
 * Build must be in reach without scrolling in every one of them: the step footer sticks to the bottom of the window, and
 * the header's own Build button is there while the footer is not.
 */
const LAYOUT_STATES = [
  { id: "default", title: "one built-in product, defaults", open: {}, limits: [0.95, 1.6], blocks: 5 },
  { id: "three-products", title: "three products, about 12 topics, every group closed", open: { products: THREE, topics: 12 }, limits: [1.1, 1.8], blocks: 7, groups: 3 },
  { id: "ai", title: "AI writing available", open: { ai: true }, limits: [1.0, 1.7], blocks: 5 },
  { id: "sharepoint", title: "a product that needs a SharePoint site", open: { products: ["sharepoint-ai"] }, limits: [1.15, 1.9], blocks: 5 },
  { id: "capture", title: "a connected computer", open: { capture: true }, limits: [1.15, 1.7], blocks: 6 },
  { id: "editing", title: "editing an existing lab", open: {}, editing: true, limits: [1.15, 1.9], blocks: 6 },
  { id: "stress", title: "a long product name and many topics", open: { products: THREE, topics: "all", longName: true }, limits: [1.3, 2.1], blocks: 8, groups: 3 },
];
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/** Runs in the page: the step's height, what is boxed, whether Build is in reach, and anything cut off or too faint to read. It reads the page where a person finds it on arriving at the step (the step's heading has just taken focus), not at the top of the page. */
function inspectStep() {
  const pane = document.getElementById("lb-pane-5");
  const vh = innerHeight;
  const shown = (node) => {
    for (let n = node; n && n !== document.documentElement; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (n.hidden || style.display === "none" || style.visibility === "hidden") return false;
      const parent = n.parentElement;
      if (parent && parent.tagName === "DETAILS" && !parent.open && n.tagName !== "SUMMARY") return false;
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };
  const label = (node) => `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${typeof node.className === "string" && node.className.trim() ? `.${node.className.trim().split(/\s+/).join(".")}` : ""}`;
  const transparent = (value) => value === "rgba(0, 0, 0, 0)" || value === "transparent";
  const controlTags = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY", "A", "LABEL", "OPTION", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION", "FIELDSET", "LEGEND", "SPAN", "STRONG", "SMALL"]);
  const effectiveBackground = (node) => {
    for (let n = node; n; n = n.parentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (!transparent(bg)) return bg;
    }
    return "";
  };
  const isBox = (node) => {
    if (controlTags.has(node.tagName)) return false;
    const style = getComputedStyle(node);
    if (style.display.startsWith("inline") || style.display === "contents") return false;
    const fullBorder = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none");
    const ownFill = !transparent(style.backgroundColor) && style.backgroundColor !== effectiveBackground(node.parentElement);
    return fullBorder || (ownFill && parseFloat(style.paddingTop) + parseFloat(style.paddingLeft) > 0);
  };
  const all = [...pane.querySelectorAll("*")].filter(shown);

  // Cut off or running outside the window.
  const clipped = [];
  for (const node of all) {
    if (node.closest(".sr-only") || ["INPUT", "SELECT", "TEXTAREA", "OPTION", "svg"].includes(node.tagName)) continue;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    if (rect.left < -0.5 || rect.right > innerWidth + 0.5) clipped.push(`${label(node)} runs outside the window (${Math.round(rect.left)} to ${Math.round(rect.right)} of ${innerWidth})`);
    if (style.textOverflow === "ellipsis") clipped.push(`${label(node)} shortens its text with an ellipsis`);
    if (node.clientWidth > 0 && style.overflowX !== "visible" && node.scrollWidth > node.clientWidth + 1) clipped.push(`${label(node)} is cut off sideways`);
    if (node.clientHeight > 0 && style.overflowY !== "visible" && node.scrollHeight > node.clientHeight + 1) clipped.push(`${label(node)} is cut off above or below`);
  }

  // Contrast of every piece of text, the way a reader sees it (opacity included).
  const parse = (value) => {
    // A mixed color comes back as color(srgb 0.1 0.2 0.3 / 0.12) rather than rgb().
    const mixed = /^color\(srgb ([^)]+)\)/.exec(value);
    if (mixed) {
      const [r, g, b, a = 1] = mixed[1].split(/[ /]+/).filter(Boolean).map(Number);
      return [r * 255, g * 255, b * 255, a];
    }
    const m = /rgba?\(([^)]+)\)/.exec(value);
    if (!m) return [255, 255, 255, 1];
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a];
  };
  const backdrop = (node) => {
    let base = [255, 255, 255];
    const chain = [];
    for (let n = node; n; n = n.parentElement) chain.push(parse(getComputedStyle(n).backgroundColor));
    for (const [r, g, b, a] of chain.reverse()) base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)];
    return base;
  };
  const luminance = ([r, g, b]) => {
    const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const faint = [];
  for (const node of all) {
    const own = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim());
    if (!own || ["INPUT", "SELECT", "TEXTAREA", "OPTION"].includes(node.tagName) || node.closest(".sr-only") || node.disabled) continue;
    let opacity = 1;
    for (let n = node; n; n = n.parentElement) opacity *= parseFloat(getComputedStyle(n).opacity);
    const [r, g, b, a] = parse(getComputedStyle(node).color);
    const bg = backdrop(node);
    const alpha = a * opacity;
    const fg = [r * alpha + bg[0] * (1 - alpha), g * alpha + bg[1] * (1 - alpha), b * alpha + bg[2] * (1 - alpha)];
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < 4.5) faint.push(`${label(node)} "${node.textContent.trim().slice(0, 40)}" has contrast ${ratio.toFixed(2)}:1`);
  }

  // Build in reach: the step footer's own button, or the header's, in the window with no scrolling.
  const inWindow = (node) => Boolean(node) && shown(node) && node.getBoundingClientRect().top >= 0 && node.getBoundingClientRect().bottom <= vh;
  const first = all.find((node) => node.matches(".lb-outline-group > summary"));
  const rect = pane.getBoundingClientRect();
  const where = (node) => {
    if (!node) return "missing";
    const r = node.getBoundingClientRect();
    return `${shown(node) ? "shown" : "not shown"} at ${Math.round(r.top)} to ${Math.round(r.bottom)} of ${vh}`;
  };
  // Where Build sits at the end of the step, as it would without the footer sticking to the window.
  const footer = pane.querySelector("[data-lb-step-footer]");
  const stuck = footer.style.position;
  footer.style.position = "static";
  const atEnd = document.getElementById("lb-generate-btn").getBoundingClientRect();
  footer.style.position = stuck;
  return {
    buildAtEndInWindow: atEnd.top >= 0 && atEnd.bottom <= vh,
    buildWhere: `footer button ${where(document.getElementById("lb-generate-btn"))}; header button ${where(document.getElementById("lb-sticky-next"))}`,
    viewports: rect.height / vh,
    height: Math.round(rect.height),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    boxes: all.filter(isBox).map(label),
    blocks: all.filter((node) => node.matches("fieldset, details, section")).map(label),
    groups: all.filter((node) => node.matches("details.lb-outline-group")).length,
    openGroups: all.filter((node) => node.matches("details.lb-outline-group[open]")).length,
    buildInReach: inWindow(document.getElementById("lb-generate-btn")) || inWindow(document.getElementById("lb-sticky-next")),
    firstGroupInWindow: first ? first.getBoundingClientRect().bottom <= vh : null,
    clipped,
    faint,
  };
}

async function setTheme(page, theme) {
  // No transition may be half-way when the colors are read.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  await page.evaluate((value) => {
    document.documentElement.setAttribute("data-theme", value);
    document.body.setAttribute("data-theme", value);
  }, theme);
  await page.waitForTimeout(100);
}

for (const state of LAYOUT_STATES) {
  test(`Review and build is short, calm, and cut off nowhere, and Build is in reach, in light and dark at 1440 and 390 wide (${state.title})`, async (t) => {
    if (ctx.skipReason) return t.skip(ctx.skipReason);
    for (const [index, viewport] of VIEWPORTS.entries()) {
      const { context, page, errors } = await openReview({ ...state.open, viewport });
      try {
        if (state.editing) {
          // A lab opened for editing arrives the same way: the banner first, then the step's heading takes focus.
          await page.evaluate(() => {
            lbSetEditing({ labId: "demo-lab", title: "Demo lab" });
            document.getElementById("lb-heading-5").focus();
          });
        }
        await page.waitForTimeout(500);
        for (const theme of ["light", "dark"]) {
          await setTheme(page, theme);
          const where = `${state.id}, ${viewport.width} wide, ${theme}`;
          const seen = await page.evaluate(inspectStep);
          assert.ok(seen.viewports <= state.limits[index], `${where}: the step is ${seen.viewports.toFixed(2)} windows tall (${seen.height}px); the limit is ${state.limits[index]}`);
          assert.ok(seen.blocks.length <= state.blocks, `${where}: ${seen.blocks.length} blocks (${seen.blocks.join(", ")}); the limit is ${state.blocks}`);
          assert.deepEqual(seen.boxes.filter((box) => !/lb-warning|lb-removed-section/.test(box)), [], `${where}: nothing in the step is boxed`);
          assert.ok(seen.overflow <= 0, `${where}: the page is ${seen.overflow}px wider than the window`);
          assert.deepEqual(seen.clipped, [], `${where}: no text is cut off`);
          assert.deepEqual(seen.faint, [], `${where}: every piece of text has 4.5:1 contrast`);
          assert.equal(seen.buildInReach, true, `${where}: Build my lab is in the window with no scrolling (${seen.buildWhere})`);
          if (state.groups) {
            assert.equal(seen.groups, state.groups, `${where}: one group per product`);
            assert.equal(seen.openGroups, 0, `${where}: every group starts closed`);
          }
          if (state.id === "default" && viewport.width === 1440) {
            assert.equal(seen.firstGroupInWindow, true, `${where}: the first group of topics is in the window on arriving`);
          }
        }
        assert.deepEqual(errors, [], `${state.id}: no script errors`);
      } finally {
        await context.close();
      }
    }
  });
}

// ── Everything is still there, one step away ─────────────────────────────────────────────────────

const visible = (page, selector) => page.locator(selector).first().isVisible();

test("every option is still reachable: the rows that matter are shown, the rest opens with More options, and the closed summary says what was changed", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, errors } = await openReview({ ai: true, capture: true });
  try {
    await page.evaluate(() => lbSetEditing({ labId: "demo-lab", title: "Demo lab" }));
    // The options that matter are plain rows, each with its own label.
    for (const selector of ["#lb-include-knowledge-check", "#lb-ai-enabled", "#lb-sharepoint-site-name", "#lb-sharepoint-site-url", "#lb-capture-on-build", "#lb-capture-later", 'input[name="lb-save-mode"][value="new"]', 'input[name="lb-save-mode"][value="replace"]', "#lb-generate-btn"]) {
      assert.equal(await visible(page, selector), true, `${selector} is shown without opening anything`);
    }
    assert.equal(await page.locator("#lb-save-mode legend").innerText(), "How should this be saved?");
    assert.equal(await page.locator('label:has(input[name="lb-save-mode"][value="replace"])').innerText().then((text) => /Replace "Demo lab"/.test(text)), true, "the save choice names the lab it would replace");

    // Everything else waits behind More options, and so do the topics behind their group.
    const hidden = ["#lb-time", "#lb-agent-name", "#lb-title", "#lb-use-llm", "#lb-brand-change", "#lb-brand-profile", "#lb-preview input[data-outline-module]"];
    for (const selector of hidden) assert.equal(await visible(page, selector), false, `${selector} is closed away`);
    assert.equal(await page.evaluate(() => document.getElementById("lb-more-options").open), false, "More options starts closed");
    const quiet = "Brand, lab title, length, agent name, and the language model";
    assert.equal(await page.locator("#lb-use-learn").count(), 0, "there is no control to turn Microsoft Learn lookups off");
    assert.equal(await page.locator("#lb-more-options-note").innerText(), quiet, "the closed summary says what is inside");

    await page.click("#lb-more-options > summary");
    for (const selector of ["#lb-time", "#lb-agent-name", "#lb-title", "#lb-use-llm", "#lb-brand-change", "#lb-brand-summary"]) {
      assert.equal(await visible(page, selector), true, `${selector} is there once More options is open`);
    }
    assert.equal(await visible(page, "#lb-customize-card"), false, "the brand fields wait for Change");
    assert.equal(await page.locator("#lb-learn-note").innerText(), "Steps and sources are read from Microsoft Learn.", "More options says once where the steps and sources come from");
    await page.click("#lb-brand-change");
    for (const selector of ["#lb-brand-profile", "#lb-ov-companyName", "#lb-ov-tagline", "#lb-ov-moreInfoUrl", "#lb-ov-moreInfoLabel", "#lb-ov-supportName", "#lb-ov-supportEmail", "#lb-ov-footerText", "#lb-customize-preview"]) {
      assert.equal(await page.locator(selector).first().count(), 1, `${selector} exists`);
    }
    assert.equal(await visible(page, "#lb-brand-profile"), true);
    assert.equal(await page.getAttribute("#lb-brand-change", "aria-expanded"), "true");

    // What is changed shows in the summary, so nothing set in there is out of sight when you build.
    await page.fill("#lb-title", "Contoso onboarding");
    assert.equal(await page.locator("#lb-more-options-note").innerText(), "Changed: lab title");
    await page.fill("#lb-time", "120");
    await page.uncheck("#lb-use-llm");
    assert.equal(await page.locator("#lb-more-options-note").innerText(), "Changed: lab title, length, language model");
    await page.fill("#lb-ov-companyName", "Contoso");
    assert.match(await page.locator("#lb-more-options-note").innerText(), /^Changed: brand, lab title, length/);
    await page.fill("#lb-title", "");
    await page.fill("#lb-time", "");
    await page.check("#lb-use-llm");
    await page.fill("#lb-ov-companyName", "");
    assert.equal(await page.locator("#lb-more-options-note").innerText(), quiet, "and says so no more when it is all back to usual");

    // The topics wait behind their group, every one of them, with its checkbox.
    const modules = await page.evaluate(() => labBuilder.previewModules.length);
    await page.click("#lb-preview .lb-outline-group > summary");
    assert.equal(await page.locator("#lb-preview input[data-outline-module]:visible").count(), modules, "every module is a checkbox in the group");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("topics are grouped by product and closed with a count, a small single group starts open, and a person's own choice survives every change", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const many = await openReview({ products: THREE, topics: 12 });
  try {
    const { page } = many;
    const groups = await page.evaluate(() => [...document.querySelectorAll("#lb-preview details.lb-outline-group")].map((d) => ({ key: d.dataset.outlineGroup, open: d.open, text: d.querySelector("summary").textContent.replace(/\s+/g, " ").trim(), rows: d.querySelectorAll("input[data-outline-module]").length })));
    assert.equal(groups.length, 3, "one group per product");
    assert.deepEqual(groups.map((g) => g.open), [false, false, false], "several groups start closed");
    for (const group of groups) {
      const match = /^(.+?) (\d+) of (\d+) topics?( · about .+)$/.exec(group.text);
      assert.ok(match, `a group's heading is its name, its count, and its time: "${group.text}"`);
      assert.equal(Number(match[2]), group.rows, `${match[1]}: the count is the number of topics inside`);
      assert.equal(match[2], match[3], `${match[1]}: nothing is left out yet`);
    }
    assert.equal(groups.reduce((sum, g) => sum + g.rows, 0), await page.evaluate(() => labBuilder.previewModules.length), "every module is in exactly one group");
    assert.deepEqual(new Set(groups.map((g) => g.key)).size, 3);

    // Closed means closed to the keyboard and to a screen reader as well, and the state is announced.
    const cdp = await many.context.newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const expandedOf = async (name) => {
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const node = nodes.find((n) => !n.ignored && String(n.name?.value || "").startsWith(name) && n.properties?.some((p) => p.name === "expanded"));
      return node ? node.properties.find((p) => p.name === "expanded").value.value : undefined;
    };
    const first = groups[0].text.split(" ")[0];
    assert.equal(await expandedOf(first), false, "a closed group announces that it is collapsed");
    assert.equal(await page.locator("#lb-preview input[data-outline-module]:visible").count(), 0, "no topic is reachable inside a closed group");
    await page.click("#lb-preview details.lb-outline-group:first-of-type > summary");
    assert.equal(await expandedOf(first), true, "and that it is expanded once opened");
    assert.equal(await page.locator("#lb-preview input[data-outline-module]:visible").count(), groups[0].rows);

    // Unchecking a topic keeps the group open, updates its count, and leaves the others as they were.
    const id = await page.evaluate(() => document.querySelector('#lb-preview details.lb-outline-group[open] input[data-outline-role="level"]').dataset.outlineModule);
    await page.uncheck(`#lb-preview input[data-outline-module="${id}"]`);
    await page.waitForFunction((moduleId) => labBuilder.excluded.has(moduleId) && document.querySelector(".lb-removed-section"), id);
    const after = await page.evaluate(() => [...document.querySelectorAll("#lb-preview details.lb-outline-group")].map((d) => ({ open: d.open, text: d.querySelector(".lb-outline-group-count").textContent })));
    assert.deepEqual(after.map((g) => g.open), [true, false, false], "the group you opened stays open and the others stay closed");
    assert.match(after[0].text, new RegExp(`^${groups[0].rows - 1} of ${groups[0].rows} topics?`), "the count says one is left out");
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.outlineModule), id, "keyboard focus stays on the topic you changed");
    assert.match(await page.locator(".lb-removed-section").innerText(), /Removed from curriculum \(1\)/);

    // Edit order shows the one order the lab follows, and Done brings the groups back as they were.
    await page.click('#lb-preview button[data-outline-action="toggle-edit"]');
    await page.waitForSelector("#lb-preview button[data-outline-move]", { state: "visible" });
    assert.equal(await page.locator("#lb-preview details.lb-outline-group").count(), 0, "the order is one list, with its move buttons");
    await page.click('#lb-preview button[data-outline-action="toggle-edit"]');
    await page.waitForSelector("#lb-preview details.lb-outline-group");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#lb-preview details.lb-outline-group")].map((d) => d.open)), [true, false, false]);

    // Putting the topic back puts the count back.
    await page.check(`.lb-removed-section input[data-outline-module="${id}"]`);
    await page.waitForFunction(() => !document.querySelector(".lb-removed-section"));
    assert.match(await page.locator("#lb-preview .lb-outline-group-count").first().innerText(), new RegExp(`^${groups[0].rows} of ${groups[0].rows} topics?`));
    assert.deepEqual(many.errors, []);
  } finally {
    await many.context.close();
  }

  // One product with a few topics: its one group starts open, so nothing is hidden that needs no hiding.
  const small = await openReview({ products: ["sharepoint-ai"] });
  try {
    const seen = await small.page.evaluate(() => [...document.querySelectorAll("#lb-preview details.lb-outline-group")].map((d) => ({ open: d.open, rows: d.querySelectorAll("input[data-outline-module]").length })));
    assert.equal(seen.length, 1);
    assert.ok(seen[0].rows <= 6 && seen[0].open, `a single group of ${seen[0].rows} topics starts open`);
    assert.equal(await small.page.locator("#lb-preview input[data-outline-module]:visible").count(), seen[0].rows);
  } finally {
    await small.context.close();
  }
});

test("the step reads in order from the keyboard: topics, the options that matter, More options, Back, Build; groups and More options open with Enter and Space", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, errors } = await openReview();
  try {
    assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-heading-5", "arriving puts focus on the step's heading");
    assert.equal(await page.getAttribute("#lb-heading-5", "tabindex"), "-1");
    const tokenOf = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (el.id) return el.id;
        if (el.matches("summary")) return `summary:${el.textContent.replace(/\s+/g, " ").trim()}`;
        return `${el.tagName.toLowerCase()}:${el.textContent.trim()}`;
      });
    const seen = [];
    for (let i = 0; i < 20; i += 1) {
      await page.keyboard.press("Tab");
      seen.push(await tokenOf());
      if (seen.at(-1) === "lb-generate-btn") break;
    }
    const expected = ["button:Edit order", /^summary:.+ \d+ of \d+ topics? · about /, "lb-theme-review-change", "lb-include-knowledge-check", "lb-sharepoint-site-name", "lb-sharepoint-site-url", "lb-capture-on-build-setup", /^summary:More options /, "button:← Back", "lb-generate-btn"];
    assert.equal(seen.length, expected.length, `the tab stops are ${seen.join(" | ")}`);
    expected.forEach((want, index) => {
      if (want instanceof RegExp) assert.match(seen[index], want, `tab stop ${index + 1}`);
      else assert.equal(seen[index], want, `tab stop ${index + 1}`);
    });

    // A group and More options open from the keyboard, and the next Tab goes into what opened.
    await page.focus("#lb-preview .lb-outline-group > summary");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.querySelector("#lb-preview .lb-outline-group").open), true, "Enter opens a group");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.matches("input[data-outline-module]")), true, "the next Tab is the first topic");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Space");
    assert.equal(await page.evaluate(() => document.querySelector("#lb-preview .lb-outline-group").open), false, "Space closes it again");
    await page.focus("#lb-more-options > summary");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "lb-brand-change", "the next Tab is the first thing inside More options");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("while a build runs the progress list takes the place of the review: one flat line per stage, Cancel, and everything back when it ends", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, errors } = await openReview();
  try {
    let release;
    const held = new Promise((resolveHeld) => {
      release = resolveHeld;
    });
    await page.route("**/api/lab-builder/generate", async (route) => {
      await held;
      await route.fulfill({ status: 400, json: { error: "stubbed: no lab is built in this test" } });
    });
    assert.equal(await visible(page, "#lb-review-body"), true);
    await page.click("#lb-generate-btn");
    await page.waitForSelector("#lb-generating-card", { state: "visible" });
    assert.equal(await visible(page, "#lb-review-body"), false, "the topics and options give way to the progress");
    assert.equal(await visible(page, ".lb-review-intro"), false, "and so does the line that said what to do");
    assert.equal(await visible(page, "#lb-cancel-btn"), true, "Cancel is there");
    assert.equal(await page.isDisabled("#lb-generate-btn"), true, "and Build waits");
    const stages = await page.evaluate(() =>
      [...document.querySelectorAll("#lb-generating-stages li")].map((li) => {
        const style = getComputedStyle(li);
        const flat = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(style[`border${side}Width`]) === 0) && (style.backgroundColor === "rgba(0, 0, 0, 0)" || style.backgroundColor === "transparent");
        return { text: li.textContent.replace(/\s+/g, " ").trim(), active: li.classList.contains("active"), flat, shown: li.getBoundingClientRect().height > 0 };
      }),
    );
    assert.equal(stages.length, 4, "the four stages are still named");
    assert.ok(stages.every((s) => s.flat && s.shown), "each is a line, not a box");
    assert.ok(stages[0].active, "the first is under way");
    assert.match(await page.locator("#lb-generating-phase").innerText(), /\S/);
    release();
    await page.waitForFunction(() => !document.getElementById("lb-generate-btn").disabled);
    assert.equal(await visible(page, "#lb-review-body"), true, "the review is back when the build ends");
    assert.equal(await page.evaluate(() => document.getElementById("lb-generating-card").hidden), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("while a lab is edited, the save choice sits right above Build and the other options sit above it", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, errors } = await openReview();
  try {
    assert.equal(await visible(page, "#lb-save-mode"), false, "a new lab has no save choice");
    await page.evaluate(() => lbSetEditing({ labId: "demo-lab", title: "Demo lab" }));
    assert.equal(await visible(page, "#lb-save-mode"), true);
    const order = await page.evaluate(() => {
      const after = (a, b) => Boolean(document.getElementById(a).compareDocumentPosition(document.getElementById(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { optionsBeforeMore: after("lb-capture-on-build-wrap", "lb-more-options"), moreBeforeSave: after("lb-more-options", "lb-save-mode"), saveBeforeBuild: after("lb-save-mode", "lb-generate-btn") };
    });
    assert.deepEqual(order, { optionsBeforeMore: true, moreBeforeSave: true, saveBeforeBuild: true });
    assert.equal(await page.isChecked('input[name="lb-save-mode"][value="new"]'), true, "keeping the original is the default");
    await page.evaluate(() => lbStopEditing(true));
    assert.equal(await visible(page, "#lb-save-mode"), false, "and it goes when editing stops");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
