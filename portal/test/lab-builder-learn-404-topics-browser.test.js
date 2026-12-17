/**
 * The Topics step (Step 3) for a product added from Microsoft Learn, in a real headless Chromium against a throwaway portal.
 *
 * The portal starts with a saved topic list written by an earlier version: Learn's fetch tool had answered "The provided URL
 * points to a page that could not be retrieved (possibly a 404 or network error)." for pages that moved, and that sentence had
 * been saved as the summary of those topics, so the picker showed it as their description and linked to a 404. Learn is
 * never contacted here (LAB_BUILDER_TOPICS_DISABLED), so what the page shows comes from the saved list alone.
 *
 * The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { expandAllProducts } from "./fixtures/product-groups.mjs";
import { listHash, validateSnapshot } from "../lib/lab-builder/topic-snapshot.js";
import { topicId } from "../lib/lab-builder/topic-sanitize.js";

const cleanups = [];
const ctx = {};

const SENTENCE = "The provided URL points to a page that could not be retrieved (possibly a 404 or network error).";
const PRODUCT = "custom-microsoft-power-apps";
const ROOT = "https://learn.microsoft.com/power-apps";

const REAL_LIST = "Transform your Microsoft Lists or SharePoint data into a powerful mobile and web app in minutes with no coding required.";
const REAL_START = "Get started with Power Apps to build your first app quickly and efficiently from the home page.";
const REAL_HUB = "Discover how to make the most of Power Apps with online training courses, docs, and videos covering product capabilities.";

function topic(path, title, summary, extra = {}) {
  const url = `${ROOT}/${path}`;
  return {
    id: topicId(url),
    title,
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

/** The shape of the owner's Power Apps list: dead topics holding the sentence, a dead page with a live companion merged under it, and live pages. */
function savedList() {
  const live = `${ROOT}/maker/canvas-apps/intro-maker-portal`;
  const topics = [
    topic("canvas-apps/app-from-sharepoint", "From a SharePoint list", SENTENCE),
    topic("canvas-apps/create-blank-app", "From a blank canvas", SENTENCE),
    topic("canvas-apps/intro-maker-portal", "Sign in to Power Apps for the first time", SENTENCE, {
      urls: [`${ROOT}/canvas-apps/intro-maker-portal`, live],
      subtopics: [{ id: topicId(live), title: "Get started with Power Apps", url: live, summary: REAL_START, level: 200 }],
    }),
    topic("maker/canvas-apps/app-from-sharepoint", "Create a canvas app with data from a list", REAL_LIST),
    topic("powerapps-overview", "Microsoft Power Apps documentation", REAL_HUB),
  ];
  const snapshot = { schemaVersion: 1, generatedAt: "2026-12-16T22:49:03.000Z", source: "microsoft-learn-mcp", product: PRODUCT, catalogVersion: "test", partial: false, topics, catalog: [], pageHashes: {} };
  snapshot.listHash = listHash(snapshot);
  return snapshot;
}

const USER_PRODUCTS = {
  schemaVersion: 1,
  products: [
    {
      id: PRODUCT,
      name: "Microsoft Power Apps",
      shortName: "Microsoft Power Apps",
      order: 1000,
      summary: "Microsoft Power Apps documentation on Microsoft Learn.",
      learnHubUrl: ROOT,
      learnRoots: [ROOT],
      levels: [100, 200, 300],
      hasHarnesses: false,
      agentNoun: "solution",
      labPrerequisites: ["Access to Microsoft Power Apps in an environment where you can try the steps."],
      licenseNote: "Licensing for Microsoft Power Apps is Not confirmed in Microsoft Learn by this builder; check the product's documentation.",
      custom: true,
      addedAt: "2026-12-16T22:48:24.714Z",
    },
  ],
};

before(async () => {
  assert.deepEqual(validateSnapshot(savedList()), [], "the saved list the test starts from is one an earlier version could have written");
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const data = join(tmp("learn-404-data-"), "lab-builder");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "user-products.json"), JSON.stringify(USER_PRODUCTS));
  writeFileSync(join(data, `topics-cache-${PRODUCT}.json`), JSON.stringify(savedList()));
  ctx.cacheFile = join(data, `topics-cache-${PRODUCT}.json`);
  const { base } = await startPortal({
    storageRoot: join(tmp("learn-404-storage-"), "storage"),
    tmp,
    cleanups,
    env: {
      LAB_BUILDER_USER_PRODUCTS: join(data, "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(data, "user-topics.json"),
      LAB_BUILDER_TOPICS_CACHE: join(data, "topics-cache.json"),
      LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR: data,
      LAB_BUILDER_TOPICS_DISABLED: "true",
      LAB_BUILDER_VENDOR_DOCS: "off",
    },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

async function openTopics({ viewport = { width: 1440, height: 900 }, theme = "light" } = {}) {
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
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${ctx.base}/#labbuilder`);
  await expandAllProducts(page);
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  await page.waitForSelector("#rh-banner:not([hidden])", { timeout: 3000 }).catch(() => {});
  if (await page.$("#rh-banner:not([hidden])")) {
    await page.click("#rh-banner-dismiss");
    await page.waitForTimeout(150);
  }
  await page.click(`#lb-product-options label:has(input[value="${PRODUCT}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#lb-level-options .lb-seg-count").length === 3);
  await page.evaluate(() => lbSelectLevel(200));
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page
    .waitForFunction(() => labBuilder.step === 3 && labBuilder.rec && document.querySelector("#lb-topic-groups input[data-topic]"), null, { timeout: 15000 })
    .catch(async (err) => {
      const seen = await page.evaluate(() => ({ step: labBuilder.step, rec: Boolean(labBuilder.rec), text: document.querySelector("#lb-pane-3")?.textContent.replace(/\s+/g, " ").slice(0, 600) }));
      throw new Error(`${err.message}\n${JSON.stringify(seen)}`);
    });
  await page.waitForTimeout(250);
  return { context, page, errors };
}

test("the Topics step never shows Learn's failure sentence as a description, and the topics that exist show their real summaries", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  for (const theme of ["light", "dark"]) {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 360, height: 800 }]) {
      const { context, page, errors } = await openTopics({ viewport, theme });
      try {
        const text = await page.$eval("#lb-pane-3", (el) => el.textContent.replace(/\s+/g, " "));
        const where = `${theme} ${viewport.width}px`;
        assert.doesNotMatch(text, /could not be retrieved|possibly a 404|network error/i, `${where}: a description is Learn's failure sentence`);
        assert.doesNotMatch(text, /From a SharePoint list|From a blank canvas|Sign in to Power Apps for the first time/, `${where}: a topic whose page was never read is still offered`);
        assert.ok(text.includes("Create a canvas app with data from a list"), `${where}: the live page is offered`);
        assert.ok(text.includes(REAL_LIST), `${where}: with its real summary`);
        assert.ok(text.includes("Get started with Power Apps"), `${where}: a live page that was merged under a dead one is a topic again`);
        assert.ok(text.includes(REAL_START));
        assert.deepEqual(errors, [], where);
      } finally {
        await context.close();
      }
    }
  }
});

test("the status line says that saved topics were taken out, in plain words, and the server reports the same", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const status = await page.$eval("#lb-learn-status", (el) => el.textContent.replace(/\s+/g, " "));
    assert.match(status, /Microsoft Power Apps: .*Last refreshed from Microsoft Learn/);
    assert.match(status, /3 saved topics whose pages could not be read from Microsoft Learn were taken out of the Microsoft Power Apps list\./);
    assert.doesNotMatch(status, /could not be retrieved|possibly a 404/);

    const payload = await (await fetch(`${ctx.base}/api/lab-builder/topics`)).json();
    assert.doesNotMatch(JSON.stringify(payload.topics), /could not be retrieved|possibly a 404/);
    assert.equal(payload.products[PRODUCT].health.healed, 3);
    assert.equal(payload.products[PRODUCT].needsRefresh, true);
    assert.equal(payload.products[PRODUCT].newTopics, 3, "the hub, the live page, and the live page that was merged under a dead one");
  } finally {
    await context.close();
  }
});
