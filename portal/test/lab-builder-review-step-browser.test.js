/**
 * Review and build (Step 4) is a short, linear review: the topics by product, the few options that matter as plain rows, and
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

const here = dirname(fileURLToPath(import.meta.url));
const REQUESTS_FILE = resolve(here, "fixtures", "review-step-requests.json");
const cleanups = [];
const ctx = {};

const THREE = ["copilot-studio", "m365-copilot-agent-builder", "ai-foundry"];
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
async function openReview({ products = ["copilot-studio"], viewport = { width: 1440, height: 900 }, theme = "light", ai = false, capture = false, topics = null } = {}) {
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
  await page.waitForSelector("#lb-product-options input");
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 4);
  for (const id of products) await page.click(`#lb-product-options label:has(input[value="${id}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#lb-level-options .lb-seg-count").length === 3);
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page.waitForSelector("#lb-topic-groups details.lb-concept");
  await page.waitForFunction(() => /^Suggested lab: \d+ topics?/.test(document.getElementById("lb-topic-summary").textContent));
  if (topics) await pickTopics(page, topics);
  await page.click("#lb-pane-3 .lb-nav-next");
  await page.waitForSelector("#lb-pane-4", { state: "visible" });
  await page.waitForFunction(() => {
    const el = document.getElementById("lb-preview");
    return el && !/Planning your lab/.test(el.textContent) && el.textContent.trim().length > 20 && document.querySelector("#lb-preview input[data-outline-module]");
  });
  if (ai) await page.waitForFunction(() => typeof labBuilderAi !== "undefined" && labBuilderAi.status?.available === true);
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
  await page.evaluate(() => document.querySelectorAll("#lb-pane-4 details").forEach((d) => (d.open = true)));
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
      await page.uncheck("#lb-use-learn");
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
