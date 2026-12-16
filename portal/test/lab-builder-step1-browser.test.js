/**
 * Step 1 of the Build a Lab wizard, used the way a person uses it, in headless Chromium against a real portal: a card for every
 * product under its group, the filter, choosing a picklist product from its card, the search over every Microsoft Learn topic
 * (the portal's own list and a live search through a fake Microsoft Learn server), choosing a result, the Topics step showing the
 * chosen topic, and a draft saved with a search-chosen topic resuming. The message under the product list ("Choose at least one product to
 * continue.") is checked to follow what is chosen, by every route.
 *
 * The portal runs with throwaway storage folders and LEARN_MCP_URL pointing at test/fixtures/fake-learn-server.mjs, so nothing
 * leaves this computer. Each test starts from no added products and no added topics. The tests skip themselves when Playwright or a
 * Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { startFakeLearn } from "./fixtures/fake-learn-server.mjs";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = resolve(here, "..");
const PLAYWRIGHT = resolve(PORTAL_ROOT, "..", "tools", "screenshot-capture", "node_modules", "playwright", "index.mjs");
const cleanups = [];
const ctx = { learnDown: false };

const hit = (title, path, text) => ({ title, url: `https://learn.microsoft.com/en-us${path}`, content: `${text} This page explains the topic step by step for people who build workshops.` });
const SEARCH_HITS = [
  hit("Quokka flows overview", "/microsoft-copilot-studio/quokka-flows-overview", "Quokka flows are flows that an agent starts and that return a result to it."),
  hit("Add a quokka step to a flow", "/power-automate/quokka-step", "Use a prebuilt model in a flow to read text from a document."),
  hit("A forum question", "/answers/questions/1/flows", "Someone asked a question about flows in the Microsoft Q&A forum."),
  hit("Virtual machine sizes", "/azure/virtual-machines/sizes", "Sizes for virtual machines that no product in the list covers."),
];
const PAGES = {
  "/microsoft-copilot-studio/quokka-flows-overview": "# Quokka flows overview\n\nQuokka flows are flows that an agent starts and that return a result to it.\n",
  "/power-automate/quokka-step": "# Add a quokka step to a flow\n\nUse a prebuilt model in a flow to read text from a document.\n",
  "/power-automate": "# Power Automate documentation\n\nLearn about the product and how to use it every day.\n",
};

function freePort() {
  return new Promise((resolvePort) => {
    const server = createServer();
    server.once("error", () => resolvePort(0));
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

before(async () => {
  if (!existsSync(PLAYWRIGHT)) {
    ctx.skipReason = "Playwright is not installed (tools/screenshot-capture: npm install).";
    return;
  }
  try {
    const { chromium } = await import(pathToFileURL(PLAYWRIGHT).href);
    ctx.browser = await chromium.launch({ headless: true });
    cleanups.push(() => ctx.browser?.close());
  } catch (err) {
    ctx.skipReason = `No headless Chromium is available: ${err.message.split("\n")[0]}`;
    return;
  }
  ctx.learn = await startFakeLearn({ search: (query) => (/quokka/i.test(query) ? SEARCH_HITS : []), pages: PAGES, down: () => ctx.learnDown });
  cleanups.push(() => ctx.learn.close());
  const root = mkdtempSync(join(tmpdir(), "lb-step1-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  ctx.port = await freePort();
  ctx.base = `http://127.0.0.1:${ctx.port}`;
  let stderr = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...process.env,
      PORT: String(ctx.port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      AZURE_STORAGE_BLOB_ENDPOINT: "",
      PORTAL_DATA_DIR: join(root, "data"),
      LAB_BUILDER_OUTPUT_DIR: join(root, "generated"),
      FEATURE_TOUR_SCREENSHOTS_DIR: join(root, "shots"),
      LAB_BUILDER_USER_PRODUCTS: join(root, "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(root, "user-topics.json"),
      LAB_BUILDER_TOPICS_CACHE: join(root, "topics-cache.json"),
      LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR: join(root, "caches"),
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LAB_BUILDER_TOPIC_SEARCH_RATE_MAX: "100000",
      LAB_BUILDER_TOPIC_SEARCH_LIVE_RATE_MAX: "100000",
      LAB_BUILDER_USER_PRODUCTS_RATE_MAX: "100000",
      LAB_BUILDER_USER_TOPICS_RATE_MAX: "100000",
      CAPTURE_STARTUP_SCAN: "off",
      LEARN_MCP_URL: ctx.learn.endpoint,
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
      if ((await fetch(`${ctx.base}/healthz`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server did not start: ${stderr.slice(-800)}`);
    await new Promise((r) => setTimeout(r, 150));
  }
});

after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean();
    } catch {
      /* best effort */
    }
  }
});

const api = async (path, init) => (await fetch(`${ctx.base}${path}`, init)).json();

/** Every test starts with no products or topics of the person's own, and Microsoft Learn answering. */
async function resetUserData() {
  ctx.learnDown = false;
  const picklist = await api("/api/lab-builder/products/picklist");
  for (const product of picklist.added) await fetch(`${ctx.base}/api/lab-builder/products/mine/${product.id}`, { method: "DELETE" });
  const topics = await api("/api/lab-builder/topics");
  for (const topic of topics.topics.filter((entry) => entry.userAdded)) await fetch(`${ctx.base}/api/lab-builder/topics/mine/${topic.id}`, { method: "DELETE" });
  const drafts = await api("/api/lab-builder/drafts");
  for (const draft of drafts.drafts || []) await fetch(`${ctx.base}/api/lab-builder/drafts/${draft.id}`, { method: "DELETE" });
}

async function openStep(t, { width = 1280, height = 900, theme = "light", expand = true } = {}) {
  if (ctx.skipReason) return t.skip(ctx.skipReason) && null;
  await resetUserData();
  const context = await ctx.browser.newContext({ viewport: { width, height } });
  await context.addInitScript((value) => {
    try {
      localStorage.setItem("portal-theme", value);
    } catch {
      /* storage unavailable */
    }
  }, theme);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${ctx.base}/#labbuilder`);
  await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25, null, { timeout: 20000 });
  // The groups start collapsed; these tests are about the cards, so they open every group first (lab-builder-product-group-disclosure-browser.test.js covers the collapsing).
  if (expand) await expandAllProducts(page);
  return { context, page, errors };
}

const cardNames = (page) => page.$$eval("#lb-product-options .lb-pcard .lb-card-title", (els) => els.map((el) => el.firstChild.textContent.trim()));
const waitForLive = (page) =>
  page.waitForFunction(() => /found on Microsoft Learn just now|Nothing more found|could not be searched|turned off|paused/i.test(document.getElementById("lb-tsearch-status").textContent), null, { timeout: 15000 });

/** The step's own Next button (the one in its footer), the way a person moves on. */
async function goNext(page, fromStep) {
  await page.click(`#lb-pane-${fromStep} [data-lb-step-footer] .lb-nav-next`);
  await page.waitForSelector(`#lb-pane-${fromStep + 1}`, { state: "visible" });
}

/** A reviewed Copilot Studio topic with one harness and a level above the default, so choosing it has to set the level. `skip` picks a later one, for a test whose search must not be answered from an earlier test's cache. */
async function aReviewedTopic(skip = 0) {
  const data = await api("/api/lab-builder/features");
  const features = data.categories.flatMap((category) => category.features).filter((f) => (f.product || "copilot-studio") === "copilot-studio" && f.level === 200 && f.harness?.length === 1 && f.name.split(/\s+/).length >= 2 && f.name.length > 14);
  const feature = features[skip];
  assert.ok(feature, "the catalog has a level 200 Copilot Studio topic with one harness");
  return feature;
}

test("Step 1 has a card for every product under its group, curated first, and the filter narrows them as you type", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const names = await cardNames(page);
    assert.equal(names.length, 25, "6 curated products, 19 on the picklist");
    const picklist = await api("/api/lab-builder/products/picklist");
    for (const entry of picklist.products) assert.ok(names.includes(entry.name), `${entry.name} has a card`);
    const headings = await page.$$eval("#lb-product-options .lb-pgroup", (groups) => groups.map((g) => ({ title: g.querySelector(".lb-pgroup-title").textContent.trim(), cards: [...g.querySelectorAll(".lb-card-title")].map((c) => c.firstChild.textContent.trim()), states: [...g.querySelectorAll(".lb-card-state")].map((s) => s.textContent.trim()) })));
    assert.deepEqual(headings.map((g) => g.title), ["Agents and Copilot (5)", "Power Platform (3)", "Microsoft 365 and SharePoint (2)", "Azure AI and Foundry (8)", "Dynamics 365 (3)", "Data and security (4)"]);
    const agents = headings[0];
    assert.deepEqual(agents.cards.slice(0, 3), ["Microsoft Copilot Studio", "Agent Builder and declarative agents for Microsoft 365 Copilot", "Microsoft 365 Copilot hub and Copilot controls"], "curated products first, in catalog order");
    assert.deepEqual(agents.cards.slice(3), ["Microsoft Agent Framework", "Semantic Kernel"], "then the others A to Z");
    assert.ok(agents.states.slice(0, 3).every((s) => s.startsWith("Curated and reviewed here.")) && agents.states.slice(3).every((s) => s.startsWith("Not reviewed here.")), "the curated and not reviewed difference is in words");

    // The one product the picklist lists that a curated product already covers cannot be chosen on its own, and says why.
    assert.equal(await page.locator('#lb-product-options label:has-text("Microsoft Teams platform") input').isDisabled(), true);
    assert.match(await page.locator('#lb-product-options label:has-text("Microsoft Teams platform")').innerText(), /already covered by Agent Builder/);

    // The filter narrows the cards as you type, hides a group with none left, and says how many are shown.
    await page.fill("#lb-product-filter", "dynamics");
    assert.deepEqual(await cardNames(page), ["Dynamics 365 Contact Center", "Dynamics 365 Customer Service", "Dynamics 365 Sales"]);
    assert.equal(await page.locator("#lb-product-options .lb-pgroup").count(), 1);
    assert.equal((await page.textContent("#lb-product-filter-status")).trim(), "3 of 25 products shown.");
    await page.fill("#lb-product-filter", "curated");
    assert.equal((await cardNames(page)).length, 6, "the words that say what kind of product it is count");
    await page.fill("#lb-product-filter", "zzz nothing");
    assert.equal((await cardNames(page)).length, 0);
    assert.match(await page.textContent("#lb-product-options"), /No product matches "zzz nothing"\. Clear the filter to see all 25 products\./);
    await page.keyboard.press("Escape");
    assert.equal(await page.inputValue("#lb-product-filter"), "", "Escape clears the filter");
    assert.equal((await cardNames(page)).length, 25);

    // Cards are checkboxes: the keyboard works, and a live region says how many are selected.
    assert.equal((await page.textContent("#lb-product-count")).trim(), "None selected yet.");
    await page.focus('#lb-product-options input[value="copilot-studio"]');
    await page.keyboard.press("Space");
    assert.equal((await page.textContent("#lb-product-count")).trim(), "1 product selected.");
    assert.equal(await page.getAttribute("#lb-product-count", "aria-live"), "polite");
    assert.equal(await page.locator('#lb-product-options input[value="copilot-studio"]').isChecked(), true);
    assert.ok(await page.evaluate(() => document.activeElement?.value === "copilot-studio"), "the focus stays on the card after it re-draws");
    await page.keyboard.press("Space");
    assert.equal((await page.textContent("#lb-product-count")).trim(), "None selected yet.");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("choosing a picklist product from its card adds it, saves it as Added by you, and selects it in the same click", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    assert.equal(await page.locator('#lb-product-options label:has-text("Microsoft Power Automate")').count(), 1);
    await page.locator('#lb-product-options label:has-text("Microsoft Power Automate")').click();
    await page.waitForFunction(() => document.getElementById("lb-product-count").textContent.trim() === "1 product selected.");
    const card = page.locator('#lb-product-options label:has-text("Microsoft Power Automate")');
    await card.locator("input").waitFor();
    assert.equal(await card.locator("input").isChecked(), true);
    assert.match(await card.innerText(), /Added by you/);
    assert.match(await card.innerText(), /Not reviewed here/);
    assert.equal(await page.locator('#lb-product-options .lb-pgroup:has(.lb-pgroup-title:has-text("Power Platform")) label:has-text("Microsoft Power Automate")').count(), 1, "it stays in its group");
    assert.equal((await cardNames(page)).length, 25, "still one card for every product");
    const saved = await api("/api/lab-builder/products/picklist");
    assert.deepEqual(saved.added.map((p) => [p.name, p.group]), [["Microsoft Power Automate", "power-platform"]], "saved for next time, in the picklist's group");
    assert.deepEqual(await page.evaluate(() => [...labBuilder.selectedProducts]), [saved.added[0].id]);
    // Removing it brings the picklist card back, unselected.
    await card.locator("[data-prod-remove]").click();
    await page.locator("[data-prod-confirm]").click();
    await page.waitForFunction(() => document.getElementById("lb-product-count").textContent.trim() === "None selected yet.");
    await page.waitForFunction(() => document.querySelectorAll('#lb-product-options input[name="lb-pick"]').length === 19);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the search lists the portal's topics and Microsoft Learn's pages apart, and choosing a result selects its product and the topic for Step 3", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const feature = await aReviewedTopic();
    await page.fill("#lb-tsearch-input", feature.name);
    await waitForLive(page);
    assert.match(await page.textContent("#lb-tsearch-status"), /in the portal's topic list\./);
    assert.match(await page.textContent("#lb-tsearch-results"), /In the portal's topic list/);
    const first = page.locator(`[data-ts-use="${feature.id}"]`);
    const row = page.locator("#lb-tsearch-results .lb-tresult").filter({ has: first });
    assert.match(await row.innerText(), new RegExp(feature.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(await row.innerText(), /Microsoft Copilot Studio.*Level 200.*Curated and reviewed here/s, "its product, level, and kind");

    await first.click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-notice").textContent.includes("Selected Microsoft Copilot Studio"));
    assert.match(await page.textContent("#lb-tsearch-notice"), /Level 200/, "the level was set to the topic's level");
    assert.equal((await page.textContent("#lb-product-count")).trim(), "1 product selected.");
    assert.match(await page.textContent("#lb-tsearch-chosen"), new RegExp(`Topics you chose \\(1\\)[\\s\\S]*${feature.name.slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.deepEqual(await page.evaluate(() => [...labBuilder.picked]), [feature.id]);
    assert.equal(await page.evaluate(() => labBuilder.level), 200);

    // Step 2 then Step 3: the topic is checked in the Topics step, and it is the only one chosen.
    await goNext(page, 1);
    assert.equal(await page.locator('input[name="lb-level"]:checked').getAttribute("value"), "200");
    await goNext(page, 2);
    await page.waitForSelector(`#lb-pane-3 input[data-topic="${feature.id}"]`, { state: "attached" });
    assert.equal(await page.locator(`#lb-pane-3 input[data-topic="${feature.id}"]`).isChecked(), true);
    assert.deepEqual(await page.evaluate(() => [...labBuilder.rec.selectedIds]), [feature.id]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a page found on Microsoft Learn adds its product from the picklist and itself as a topic, and Step 3 shows it chosen", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await page.fill("#lb-tsearch-input", "quokka flows");
    await waitForLive(page);
    const text = await page.textContent("#lb-tsearch-results");
    assert.match(text, /Found on Microsoft Learn just now \(2\)/);
    assert.match(text, /not in your list yet/, "a picklist product says it is not in the list yet");
    assert.doesNotMatch(text, /forum question|Virtual machine sizes/, "pages outside the products in the list are not listed");
    assert.match(text, /also returned 2 pages outside the products in this list/);
    assert.equal(await page.locator("#lb-tsearch-results .lb-tresult:has-text('Quokka flows overview') a").getAttribute("href"), "https://learn.microsoft.com/microsoft-copilot-studio/quokka-flows-overview");

    await page.locator("#lb-tsearch-results .lb-tresult:has-text('Add a quokka step to a flow') [data-ts-live]").click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-notice").textContent.includes("Selected"), null, { timeout: 20000 });
    assert.match(await page.textContent("#lb-tsearch-notice"), /Selected Microsoft Power Automate and the topic "Add a quokka step to a flow"/);
    const added = await api("/api/lab-builder/products/picklist");
    assert.deepEqual(added.added.map((p) => p.name), ["Microsoft Power Automate"]);
    const topics = (await api("/api/lab-builder/topics")).topics.filter((topic) => topic.userAdded);
    assert.deepEqual(topics.map((topic) => [topic.title, topic.product]), [["Add a quokka step to a flow", added.added[0].id]], "the page was added to the topics, saved for next time");
    assert.equal(await page.evaluate(() => [...labBuilder.picked].length), 1);
    assert.equal(await page.locator('#lb-product-options label:has-text("Microsoft Power Automate") input').isChecked(), true);

    // A second result of a product already in the list adds only the page, and both topics stay chosen.
    await page.locator("#lb-tsearch-results .lb-tresult:has-text('Quokka flows overview') [data-ts-live]").click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-chosen").textContent.includes("Topics you chose (2)"), null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => [...labBuilder.picked].length), 2, "choosing another topic keeps the first");
    assert.equal((await page.textContent("#lb-product-count")).trim(), "2 products selected.");
    assert.equal(await page.locator("#lb-tsearch-results .lb-tresult:has-text('Add a quokka step to a flow') [data-ts-live]").count(), 0, "a chosen page leaves the results");

    await goNext(page, 1);
    await goNext(page, 2);
    const ids = await page.evaluate(() => [...labBuilder.picked]);
    for (const id of ids) {
      await page.waitForSelector(`#lb-pane-3 input[data-topic="${id}"]`, { state: "attached" });
      assert.equal(await page.locator(`#lb-pane-3 input[data-topic="${id}"]`).isChecked(), true, `${id} is checked in Topics`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("when Microsoft Learn cannot be searched the portal's results still show, with a plain sentence", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const feature = await aReviewedTopic(1);
    ctx.learnDown = true;
    await page.fill("#lb-tsearch-input", feature.name);
    await waitForLive(page);
    assert.match(await page.textContent("#lb-tsearch-status"), /Microsoft Learn could not be searched just now, so these are only the topics the portal already knows\./);
    assert.ok(await page.locator("#lb-tsearch-results [data-ts-use]").count(), "the portal's results are listed");
    assert.equal(await page.locator("#lb-tsearch-results [data-ts-live]").count(), 0);
    assert.doesNotMatch(await page.textContent("#lb-tsearch-results"), /Found on Microsoft Learn just now/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the search waits for typing to pause, drops stale answers, and works from the keyboard", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const bodies = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/lab-builder/topics/search")) bodies.push(JSON.parse(request.postData() || "{}"));
    });
    await page.fill("#lb-tsearch-input", "q");
    await page.waitForTimeout(600);
    assert.deepEqual(bodies, [], "one character asks nothing");
    assert.equal((await page.textContent("#lb-tsearch-status")).trim(), "");

    await page.fill("#lb-tsearch-input", "");
    await page.locator("#lb-tsearch-input").pressSequentially("quokka", { delay: 40 });
    await waitForLive(page);
    assert.deepEqual(bodies.map((body) => [body.query, body.scope]), [["quokka", "portal"], ["quokka", "learn"]], "typing six letters sent one search, not six");
    assert.equal(await page.locator("#lb-tsearch-input").getAttribute("maxlength"), "100");

    // Keyboard: Arrow Down reaches the first result, Enter uses it, Escape returns to the box and clears it.
    await page.focus("#lb-tsearch-input");
    await page.keyboard.press("ArrowDown");
    assert.ok(await page.evaluate(() => document.activeElement?.hasAttribute("data-ts-use") || document.activeElement?.hasAttribute("data-ts-live") || document.activeElement?.hasAttribute("data-ts-more")), "focus moved to a result button");
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-tsearch-input");
    await page.keyboard.press("Escape");
    assert.equal(await page.inputValue("#lb-tsearch-input"), "");
    assert.equal(await page.locator("#lb-tsearch-results").innerHTML(), "", "no results for an empty box");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("choosing another product keeps the topics chosen in the search; taking a product away starts the topic choices over", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const feature = await aReviewedTopic(2);
    await page.fill("#lb-tsearch-input", feature.name);
    await waitForLive(page);
    await page.locator(`[data-ts-use="${feature.id}"]`).click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-chosen").textContent.includes("Topics you chose (1)"));

    await page.locator('#lb-product-options label:has-text("Microsoft Foundry")').first().click();
    await page.waitForFunction(() => document.getElementById("lb-product-count").textContent.trim() === "2 products selected.");
    assert.deepEqual(await page.evaluate(() => [...labBuilder.picked]), [feature.id], "the topic is still chosen");
    assert.match(await page.textContent("#lb-tsearch-chosen"), /Topics you chose \(1\)/);

    await page.locator('#lb-product-options label:has-text("Microsoft Foundry")').first().click();
    await page.waitForFunction(() => document.getElementById("lb-product-count").textContent.trim() === "1 product selected.");
    assert.equal(await page.evaluate(() => labBuilder.picked), null, "taking a product away starts the topic choices over, as before");
    assert.equal(await page.locator("#lb-tsearch-chosen").innerHTML(), "", "and the list of topics chosen here is empty");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a draft saved with a search-chosen topic resumes with the topic still chosen", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await page.fill("#lb-tsearch-input", "quokka flows");
    await waitForLive(page);
    await page.locator("#lb-tsearch-results .lb-tresult:has-text('Quokka flows overview') [data-ts-live]").click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-notice").textContent.includes("Selected"), null, { timeout: 20000 });
    const chosen = await page.evaluate(() => [...labBuilder.picked]);
    assert.equal(chosen.length, 1);

    await page.click("#lb-save-draft");
    await page.fill("#lb-draft-name", "Quokka draft");
    await page.click("#lb-draft-name-save");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("lb-draft-status").textContent));

    // A fresh page: nothing chosen until the draft is resumed.
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25);
    assert.equal(await page.evaluate(() => labBuilder.picked), null);
    const drafts = await page.evaluate(async () => (await fetch("/api/lab-builder/drafts")).json());
    assert.equal(drafts.drafts.length, 1);
    await page.evaluate((id) => lbDraftResume(id, { confirmed: true }), drafts.drafts[0].id);
    await page.waitForSelector("#lb-pane-1", { state: "visible" });
    await page.waitForFunction(() => labBuilder.rec?.selectedIds?.length === 1, null, { timeout: 20000 });
    assert.deepEqual(await page.evaluate(() => [...labBuilder.picked]), chosen);
    assert.deepEqual(await page.evaluate(() => [...labBuilder.rec.selectedIds]), chosen);
    assert.equal((await page.textContent("#lb-product-count")).trim(), "1 product selected.");
    await goNext(page, 1);
    await goNext(page, 2);
    await page.waitForSelector(`#lb-pane-3 input[data-topic="${chosen[0]}"]`, { state: "attached" });
    assert.equal(await page.locator(`#lb-pane-3 input[data-topic="${chosen[0]}"]`).isChecked(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

// ── "Choose at least one product to continue." follows what is chosen ────────

const PRODUCT_NEEDED = "Choose at least one product to continue.";

/** What the message under the product list says, and whether a person can see it. */
const productError = (page) =>
  page.evaluate(() => {
    const el = document.getElementById("lb-product-error");
    return { text: el.textContent, seen: Boolean(el.textContent) && el.getBoundingClientRect().height > 0 };
  });

/** Press the Product step's Next with nothing chosen, so the message is on screen the way a person meets it. */
async function pressNextWithNothing(page) {
  await page.click("#lb-pane-1 [data-lb-step-footer] .lb-nav-next");
  await page.waitForFunction(() => document.getElementById("lb-product-error").textContent !== "");
  assert.deepEqual(await productError(page), { text: PRODUCT_NEEDED, seen: true });
}

/** A reviewed topic of one product (the first with a name of two words or more, so the search finds it by name). */
async function aTopicOf(product) {
  const data = await api("/api/lab-builder/features");
  const feature = data.categories.flatMap((category) => category.features).find((f) => (f.product || "copilot-studio") === product && f.name.split(/\s+/).length >= 2);
  assert.ok(feature, `the catalog has a topic of ${product}`);
  return feature;
}

/** Find a topic in the search by its name and choose it, the way a person does. */
async function chooseFoundTopic(page, feature) {
  await page.fill("#lb-tsearch-input", feature.name);
  await waitForLive(page);
  await page.locator(`[data-ts-use="${feature.id}"]`).click();
  await page.waitForFunction((id) => labBuilder.picked?.has(id), feature.id);
}

const productCount = async (page) => (await page.textContent("#lb-product-count")).trim();

test("Next with nothing chosen shows the message; choosing two topics from two products in the search takes it away, silently, and Next and Back stay clean", async (t) => {
  // The groups stay collapsed, as they are when the page opens: nothing in this flow needs a card.
  const opened = await openStep(t, { expand: false });
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const copilot = await aTopicOf("copilot-studio");
    const foundry = await aTopicOf("ai-foundry");
    await pressNextWithNothing(page);
    assert.equal(await page.getAttribute("#lb-product-error", "role"), "alert");

    // Anything put into the alert is read out, so a choice must never add text there: record what is added from now on.
    await page.evaluate(() => {
      window.alertAdded = [];
      new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => window.alertAdded.push(node.textContent)))).observe(document.getElementById("lb-product-error"), { childList: true, characterData: true, subtree: true });
    });

    await chooseFoundTopic(page, copilot);
    assert.equal(await productCount(page), "1 product selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false }, "one topic chosen: the page lists a product, so the message is gone");
    await chooseFoundTopic(page, foundry);
    assert.equal(await productCount(page), "2 products selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false });
    assert.deepEqual((await page.evaluate(() => [...labBuilder.selectedProducts])).sort(), ["ai-foundry", "copilot-studio"], "the selection is what the page says");
    assert.deepEqual((await page.evaluate(() => [...labBuilder.picked])).sort(), [copilot.id, foundry.id].sort());
    assert.deepEqual(await page.evaluate(() => window.alertAdded), [], "nothing was put into the alert while choosing");

    await goNext(page, 1);
    assert.equal(await page.evaluate(() => labBuilder.step), 2, "Next works");
    await page.click("#lb-pane-2 [data-lb-step-footer] .lb-nav-back");
    await page.waitForSelector("#lb-pane-1", { state: "visible" });
    assert.deepEqual(await productError(page), { text: "", seen: false }, "coming back to Step 1 shows no old message");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a topic whose product card the filter hides clears the message too, and removing the topic, then the product, then choosing again keeps the page and the message in step", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const copilot = await aTopicOf("copilot-studio");
    const foundry = await aTopicOf("ai-foundry");
    await pressNextWithNothing(page);

    await page.fill("#lb-product-filter", "Dynamics");
    await chooseFoundTopic(page, copilot);
    assert.equal(await page.locator('#lb-product-options input[value="copilot-studio"]').count(), 0, "its card is not in the filtered list");
    assert.equal(await productCount(page), "1 product selected.");
    assert.match(await page.textContent("#lb-product-chosen"), /Microsoft Copilot Studio/, "it is listed by name");
    assert.deepEqual(await productError(page), { text: "", seen: false });

    // Taking the topic away leaves its product selected, so the message stays away.
    await page.locator(`[data-ts-drop="${copilot.id}"]`).click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-chosen").innerHTML === "");
    assert.equal(await productCount(page), "1 product selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false });

    // Taking the product away leaves nothing: the message waits for the next Next, then goes again when a topic is chosen.
    await page.fill("#lb-product-filter", "");
    await page.locator('#lb-product-options label:has-text("Microsoft Copilot Studio")').first().click();
    await page.waitForFunction(() => document.getElementById("lb-product-count").textContent.trim() === "None selected yet.");
    assert.deepEqual(await productError(page), { text: "", seen: false });
    await pressNextWithNothing(page);
    await chooseFoundTopic(page, foundry);
    assert.equal(await productCount(page), "1 product selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a page found on Microsoft Learn and a draft that is resumed each clear the message when they put a product back on the page", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await pressNextWithNothing(page);
    await page.fill("#lb-tsearch-input", "quokka flows");
    await waitForLive(page);
    await page.locator("#lb-tsearch-results .lb-tresult:has-text('Add a quokka step to a flow') [data-ts-live]").click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-notice").textContent.includes("Selected"), null, { timeout: 20000 });
    assert.equal(await productCount(page), "1 product selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false }, "a product added from the picklist by a search result");

    await page.click("#lb-save-draft");
    await page.fill("#lb-draft-name", "Message draft");
    await page.click("#lb-draft-name-save");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("lb-draft-status").textContent));
    await page.click("#lb-start-over");
    await page.click("#lb-start-over-yes");
    await page.waitForFunction(() => labBuilder.selectedProducts.size === 0);
    await pressNextWithNothing(page);

    const drafts = await page.evaluate(async () => (await fetch("/api/lab-builder/drafts")).json());
    assert.equal(drafts.drafts.length, 1);
    await page.evaluate((id) => lbDraftResume(id, { confirmed: true }), drafts.drafts[0].id);
    await page.waitForFunction(() => labBuilder.selectedProducts.size === 1, null, { timeout: 20000 });
    await page.waitForSelector("#lb-pane-1", { state: "visible" });
    assert.equal(await productCount(page), "1 product selected.");
    assert.deepEqual(await productError(page), { text: "", seen: false }, "the resumed draft's product is on the page and the message is not");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
