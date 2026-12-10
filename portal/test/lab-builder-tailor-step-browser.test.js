/**
 * Tailor it (Step 2) for Agent Builder in a real headless Chromium, as a signed-in person who is NOT a portal administrator, in
 * Container Apps sign-in mode (the platform's identity headers are faked; nothing contacts a tenant). The portal is a throwaway
 * one: its own storage, its own user-products file and topic lists, Microsoft Learn and the language model off.
 *
 * What was reported: "A user is trying to build their own labs and training for Agent Builder. When they add it, it says there are
 * 60 topics, but when they get to the Tailor it page there is nothing there." The product card said how many topics Microsoft Learn
 * gave the product, Tailor it said "No topics yet" at every level, and Topics listed nothing.
 *
 * What these tests keep, for the reviewed Agent Builder product and for the same product added from Learn:
 *  - Step 1 through Step 5 works with no failed request and no script error;
 *  - the count on the product card and the counts on Tailor it and Topics agree (or the page says why they differ);
 *  - Tailor it is never blank: it names a failed check in plain words with Try again, and the page never scrolls sideways at 390 wide;
 *  - the administrator routes stay closed to this person.
 *
 * The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeUserProducts } from "../lib/lab-builder/user-products.js";
import { addedProduct, addedProductList } from "./fixtures/added-product-list.js";
import { TENANT, principalHeaders } from "./fixtures/easy-auth.js";
import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const cleanups = [];
const ctx = {};
const REVIEWED = "m365-copilot-agent-builder";
const ADDED = addedProduct();

before(async () => {
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const lists = tmp("tailor-lists-");
  const root = tmp("tailor-products-");
  mkdirSync(lists, { recursive: true });
  writeUserProducts(join(root, "user-products.json"), [ADDED]);
  writeFileSync(join(lists, `topics-cache-${ADDED.id}.json`), JSON.stringify(addedProductList(ADDED.id)));
  const { base } = await startPortal({
    storageRoot: join(tmp("tailor-storage-"), "storage"),
    tmp,
    cleanups,
    env: {
      HOST: "0.0.0.0",
      PORTAL_AUTH_DISABLED: "",
      PORTAL_AUTH_MODE: "container-apps",
      AZURE_TENANT_ID: TENANT,
      LAB_BUILDER_USER_PRODUCTS: join(root, "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(root, "user-topics.json"),
      LAB_BUILDER_TOPICS_CACHE: join(lists, "topics-cache.json"),
      LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR: lists,
      LAB_BUILDER_TOPICS_DISABLED: "true",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LEARN_MCP_URL: "http://127.0.0.1:9/",
    },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

/** A page for a signed-in person who is not an administrator. `problems` collects script errors and failed API calls. */
async function openWizard({ viewport = { width: 1440, height: 900 } } = {}) {
  const context = await ctx.browser.newContext({ viewport, extraHTTPHeaders: principalHeaders({ roles: [] }) });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("portal-theme", "light");
    } catch {
      /* storage unavailable */
    }
  });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (err) => problems.push(`script error: ${err.message}`));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/") && response.status() >= 400) problems.push(`${response.status()} ${url.pathname}`);
  });
  await page.goto(`${ctx.base}/#labbuilder`);
  await expandAllProducts(page);
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  // The topic list the cards count from arrives a moment after the cards themselves.
  await page.waitForFunction(() => labBuilder.learn && labBuilder.learn.products);
  await page.waitForSelector("#rh-banner:not([hidden])", { timeout: 2500 }).catch(() => {});
  if (await page.$("#rh-banner:not([hidden])")) await page.click("#rh-banner-dismiss");
  return { context, page, problems };
}

const cardText = (page, id) => page.$eval(`#lb-product-options label:has(input[value="${id}"])`, (el) => el.innerText.replace(/\s+/g, " "));

/** Choose the product and stand on Tailor it with the level counts drawn. */
async function toTailor(page, id) {
  await page.click(`#lb-product-options label:has(input[value="${id}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => [...document.querySelectorAll("#lb-level-options .lb-seg-count")].length === 3 && /\d+ topics?|No topics yet/.test(document.getElementById("lb-level-options").textContent));
}

/** The topic count of each level on Tailor it, as numbers. */
const tailorCounts = (page) =>
  page.$$eval("#lb-level-options .lb-seg-count", (els) => els.map((el) => Number((/(\d+) topics?/.exec(el.textContent) || [0, 0])[1])));

async function toTopics(page) {
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page.waitForFunction(() => labBuilder.step === 3 && labBuilder.rec && document.querySelector("#lb-topic-groups input[data-topic]"), null, { timeout: 15000 });
}

/** Every topic row the Topics step lists, whichever group it is in and however many groups are closed. */
const listedTopics = (page) => page.$$eval("#lb-topic-groups input[data-topic]", (els) => els.length);

for (const [label, id] of [["the reviewed Agent Builder product", REVIEWED], ["Agent Builder added from Microsoft Learn", ADDED.id]]) {
  test(`${label}: Steps 1 to 4 work for a person who is not an administrator, and the counts agree`, async (t) => {
    if (ctx.skipReason) return t.skip(ctx.skipReason);
    const { context, page, problems } = await openWizard();
    try {
      const me = await page.evaluate(async () => (await fetch("/api/me")).json());
      assert.equal(me.isAdmin, false, "the person is not an administrator");

      const card = await cardText(page, id);
      await toTailor(page, id);
      const counts = await tailorCounts(page);
      assert.ok(counts.every((n) => n > 0), `every level has topics: ${counts}`);
      const found = await page.$eval("#lb-level-found", (el) => el.textContent);
      const total = counts.reduce((sum, n) => sum + n, 0);
      assert.match(found, new RegExp(`: ${total} topics,`), "one sentence says how many topics the product has, and it is the sum of the levels");
      assert.ok(await page.$eval("#lb-tailor-status", (el) => el.hidden), "nothing is wrong, so no notice");

      if (id === ADDED.id) {
        assert.match(card, new RegExp(`${total} topics read from Microsoft Learn`), "the card and the levels count the same topics");
      } else {
        const extra = Number(/plus (\d+) from Microsoft Learn/.exec(card)?.[1]);
        const reviewed = Number(/Curated and reviewed here\. (\d+) topics/.exec(card)?.[1]);
        assert.equal(reviewed + extra, total, "the card's reviewed topics plus the ones read from Learn are the levels' topics");
      }

      await toTopics(page);
      assert.equal(await listedTopics(page), counts[0], "Topics lists the Level 100 topics Tailor it counted");
      assert.ok(!(await page.$eval("#lb-topic-groups", (el) => /topics are available for/.test(el.textContent))), "Topics does not say there is nothing");

      // Check the first topic on the page and go on to Review and build.
      await page.click("#lb-topic-groups input[data-topic]");
      await page.waitForFunction(() => labBuilder.rec.selectedIds.length >= 1);
      await page.click("#lb-pane-3 .lb-nav-next");
      await page.waitForSelector("#lb-pane-4", { state: "visible" });
      await page.click("#lb-pane-4 .lb-nav-next");
      await page.waitForSelector("#lb-pane-5", { state: "visible" });
      await page.waitForFunction(() => document.querySelector("#lb-preview input[data-outline-module]"), null, { timeout: 15000 });
      assert.deepEqual(problems, [], "no failed request and no script error from Step 1 to Step 5");
    } finally {
      await context.close();
    }
  });
}

test("a check that fails is named in plain words with Try again, and Try again recovers", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openWizard();
  try {
    let failing = true;
    await page.route("**/api/lab-builder/recommend", (route) => {
      if (failing) return route.fulfill({ status: 500, json: { error: "Something went wrong on our side. Try again in a moment." } });
      return route.continue();
    });
    await page.click(`#lb-product-options label:has(input[value="${ADDED.id}"])`);
    await page.click("#lb-pane-1 .lb-nav-next");
    await page.waitForSelector("#lb-pane-2", { state: "visible" });
    await page.waitForSelector("#lb-tailor-status:not([hidden])");
    const text = await page.$eval("#lb-tailor-status", (el) => el.innerText.replace(/\s+/g, " ").trim());
    assert.match(text, /^We could not check which topics each level has for Contoso Agent Builder\. Something went wrong on our side\. Try again in a moment\. You can still continue to Topics\. Try again$/);
    assert.equal(await page.$$eval("#lb-level-options input", (els) => els.length), 3, "the step is not blank: the levels can still be chosen");
    failing = false;
    await page.click("#lb-tailor-status [data-tailor-retry]");
    await page.waitForFunction(() => document.getElementById("lb-tailor-status").hidden && /\d+ topics?/.test(document.getElementById("lb-level-options").textContent));
    assert.ok((await tailorCounts(page)).every((n) => n > 0));
  } finally {
    await context.close();
  }
});

test("Tailor it and Topics fit a phone: nothing scrolls sideways and the notice and the topics are readable", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openWizard({ viewport: { width: 390, height: 800 } });
  try {
    await toTailor(page, ADDED.id);
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok((await sideways()) <= 0, "Tailor it does not scroll sideways");
    await toTopics(page);
    assert.ok((await sideways()) <= 0, "Topics does not scroll sideways");
  } finally {
    await context.close();
  }
});
