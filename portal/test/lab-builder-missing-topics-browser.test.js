/**
 * A topic that left the topic list while it was still selected, in a real headless Chromium against a throwaway portal
 * (throwaway storage, topic lists, and user-products file; Microsoft Learn off; AI off). Nothing here touches a visible
 * window, a tenant, or the computer's own portal data.
 *
 * The portal's Microsoft 365 Copilot list was "refreshed" and no longer has a topic a saved draft still names. The page has to
 * take that topic out, say which one in plain words, keep Review and build correct, send a request without it, and, when a
 * stale page still sends it, offer one button that removes it and builds again.
 *
 * The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { listHash } from "../lib/lab-builder/topic-snapshot.js";
import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const here = dirname(fileURLToPath(import.meta.url));
const SHIPPED = resolve(here, "..", "lib", "lab-builder", "learn-topics.m365-copilot-agent-builder.snapshot.json");
const GONE_ID = "learn-microsoft-365-copilot-extensibility-agents-overview";
const GONE_TITLE = "Compare declarative and custom engine agents";
const PRODUCTS = ["copilot-studio", "m365-copilot-agent-builder"];
const cleanups = [];
const ctx = {};

before(async () => {
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const lists = tmp("missing-topic-lists-");
  // The Microsoft 365 Copilot list was refreshed after the committed one and no longer has the topic.
  const list = JSON.parse(readFileSync(SHIPPED, "utf8"));
  list.topics = list.topics.filter((topic) => topic.id !== GONE_ID);
  list.generatedAt = new Date().toISOString();
  list.listHash = listHash(list);
  writeFileSync(join(lists, "topics-cache-m365-copilot-agent-builder.json"), JSON.stringify(list));
  const { base } = await startPortal({
    storageRoot: join(tmp("missing-topic-storage-"), "storage"),
    tmp,
    cleanups,
    env: {
      LAB_BUILDER_USER_PRODUCTS: join(tmp("missing-topic-products-"), "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(tmp("missing-topic-mine-"), "user-topics.json"),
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

async function openPage({ viewport = { width: 1440, height: 900 }, theme = "light" } = {}) {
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
  await page.goto(`${ctx.base}/#labbuilder`);
  await page.waitForSelector("#lb-product-options input");
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  return { context, page, errors, sent };
}

/** Choose the products, accept the suggested topics, and stand on Review and build. */
async function toReview(page) {
  for (const id of PRODUCTS) await page.click(`#lb-product-options label:has(input[value="${id}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#lb-level-options .lb-seg-count").length === 3);
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page.waitForSelector("#lb-topic-groups details.lb-group");
  await page.waitForFunction(() => /^Suggested lab: \d+ topics?/.test(document.getElementById("lb-topic-summary").textContent));
  await page.click("#lb-pane-3 .lb-nav-next");
  await page.waitForSelector("#lb-pane-4", { state: "visible" });
  await page.click("#lb-pane-4 .lb-nav-next");
  await page.waitForSelector("#lb-pane-5", { state: "visible" });
  await page.waitForFunction(() => document.querySelector("#lb-preview input[data-outline-module]"));
}

/** Save the wizard as a draft that also names the missing topic, the way a draft made before the refresh would. */
async function saveOlderDraft(page, { label }) {
  return page.evaluate(
    async ({ goneId, title }) => {
      const content = lbDraftContent();
      content.selections.features = [...content.selections.features, goneId];
      content.wizard.picked = [...(content.wizard.picked || content.selections.features), goneId];
      if (title) content.labels[goneId] = title;
      const data = await lbDraftCall("", "POST", { name: "Older draft", content });
      return { id: data.draft.id, features: content.selections.features.filter((id) => id !== goneId) };
    },
    { goneId: GONE_ID, title: label },
  );
}

async function resumeDraft(page, id) {
  await page.reload();
  await page.waitForSelector("#lb-drafts-details", { state: "attached" });
  await page.evaluate(() => {
    document.getElementById("lb-drafts-details").open = true;
  });
  await page.waitForSelector(`#lb-drafts-list [data-draft-id="${id}"] [data-draft-action="resume"]`);
  await page.click(`#lb-drafts-list [data-draft-id="${id}"] [data-draft-action="resume"]`);
  await page.waitForFunction(() => labBuilder.step === 5 && document.querySelector("#lb-preview input[data-outline-module]"));
}

const calm = (page) =>
  page.evaluate(() => ({
    visibleStatus: [...document.querySelectorAll("#lb-status-slot > .lb-status")].filter((node) => node.getClientRects().length && getComputedStyle(node).display !== "none").map((node) => node.id),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));

for (const [name, viewport, theme] of [
  ["wide, light", { width: 1440, height: 900 }, "light"],
  ["narrow, dark", { width: 390, height: 800 }, "dark"],
]) {
  test(`a resumed draft drops the missing topic and Review and build says so once, with a way back (${name})`, async (t) => {
    if (ctx.skipReason) return t.skip(ctx.skipReason);
    const { context, page, errors, sent } = await openPage({ viewport, theme });
    try {
      await toReview(page);
      const draft = await saveOlderDraft(page, { label: "Agents overview" });
      await resumeDraft(page, draft.id);
      await page.route("**/api/lab-builder/generate", (route) => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 400, json: { error: "stubbed: no lab is built in this test" } });
      });

      assert.equal(await page.evaluate((id) => labBuilder.picked.has(id), GONE_ID), false, "the missing topic is out of the selection");
      const draftNotice = await page.textContent("#lb-draft-notice");
      assert.match(draftNotice, /1 topic you chose is no longer listed in the catalog or on Microsoft Learn, so it was left out: "Agents overview"\./);

      const line = await page.textContent("#lb-missing-note");
      assert.match(line, /^The topic "Agents overview" is no longer in the Microsoft Learn topic list, so it was taken out of your lab\. Pick another topic if you still need that subject\./);
      assert.ok(await page.isVisible("#lb-missing-note [data-missing-choose]"), "the link to Topics is there");
      assert.doesNotMatch(await page.textContent("#lb-preview"), new RegExp(GONE_ID), "no id is shown on Review and build");
      const state = await calm(page);
      assert.ok(state.visibleStatus.length <= 1, `one status message at most (${state.visibleStatus.join(", ")})`);
      assert.ok(state.overflow <= 0, `the page does not scroll sideways (${state.overflow}px)`);

      // Build sends the request it always did, without the missing topic.
      await page.click("#lb-generate-btn");
      await page.waitForFunction(() => !document.getElementById("lb-generate-btn").disabled);
      assert.equal(sent.length, 1);
      assert.ok(!sent[0].features.includes(GONE_ID), "the request does not name the missing topic");
      assert.deepEqual([...sent[0].features].sort(), [...draft.features].sort(), "and still names every other topic");

      await page.click("#lb-missing-note [data-missing-choose]");
      await page.waitForSelector("#lb-pane-3", { state: "visible" });
      assert.equal(await page.isVisible("#lb-missing-note"), false, "the line is gone once it has been acted on");
      assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-heading-3", "focus follows to the Topics step");
      assert.deepEqual(errors, [], "no script errors");
    } finally {
      await context.close();
    }
  });
}

test("without a saved title, the committed list names the topic", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openPage();
  try {
    await toReview(page);
    const draft = await saveOlderDraft(page, { label: null });
    await resumeDraft(page, draft.id);
    assert.match(await page.textContent("#lb-missing-note"), new RegExp(`^The topic "${GONE_TITLE}" is no longer in the Microsoft Learn topic list`));
  } finally {
    await context.close();
  }
});

test("a stale page that still sends the topic gets one button: Remove it and build", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, errors, sent } = await openPage();
  try {
    await toReview(page);
    await page.evaluate(() => {
      document.getElementById("lb-use-learn").checked = false;
    });
    const selected = await page.evaluate(() => [...labBuilder.rec.selectedIds]);
    assert.ok(selected.length >= 2, "there is more than one topic, so one can go");
    const [stale, ...rest] = selected;
    const title = await page.evaluate((id) => lbMissing.titles.get(id) || id, stale);
    let calls = 0;
    await page.route("**/api/lab-builder/generate", (route) => {
      sent.push(route.request().postDataJSON());
      calls += 1;
      // The first build is refused as a page that is a little behind would be; the next one goes to the real portal.
      if (calls === 1) {
        return route.fulfill({
          status: 422,
          json: { error: `This topic is no longer in the Microsoft Learn topic list: ${title}. Remove it and build again.`, unknownTopics: [{ id: stale, title }] },
        });
      }
      return route.continue();
    });

    await page.click("#lb-generate-btn");
    await page.waitForSelector("#lb-missing-note [data-missing-remove]", { state: "visible" });
    const text = await page.textContent("#lb-missing-note p");
    assert.equal(text, `This topic is no longer in the Microsoft Learn topic list: ${title}. Remove it and build again.`);
    assert.equal(await page.textContent("#lb-missing-note [data-missing-remove]"), "Remove it and build");
    assert.equal(await page.textContent("#lb-missing-note [data-missing-choose]"), "Choose another topic");
    assert.equal(await page.evaluate(() => document.querySelector("#lb-missing-note p").getAttribute("role")), "alert", "a refused build is announced");
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-missing-remove")), true, "focus is on the one button");
    assert.equal(await page.evaluate(() => document.getElementById("lb-status").textContent), "", "no leftover progress message");
    assert.equal(await page.isDisabled("#lb-generate-btn"), false);

    await page.click("#lb-missing-note [data-missing-remove]");
    await page.waitForSelector("#lb-result-panel", { state: "visible", timeout: 90000 });
    assert.equal(calls, 2, "it built again, once");
    assert.ok(!sent[1].features.includes(stale), "without the refused topic");
    assert.deepEqual([...sent[1].features].sort(), [...rest].sort(), "and with nothing else changed");
    assert.equal(await page.isVisible("#lb-missing-note"), false);
    assert.deepEqual(errors, [], "no script errors");
  } finally {
    await context.close();
  }
});
