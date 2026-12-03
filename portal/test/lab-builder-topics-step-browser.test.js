/**
 * The Topics step (Step 3) in a real headless Chromium against a throwaway portal (throwaway storage and user-products file,
 * Microsoft Learn and the language model off, no real build). What it keeps:
 *
 *  - the topics come in priority groups (Suggested for your lab, Also relevant, Refreshers, Optional connectors), the suggestion
 *    is open and the rest closed behind a plain count, and the counts match the data;
 *  - one summary stays docked while the page scrolls, and Review selection lists exactly what is selected and lets a topic go;
 *  - a group can be selected or cleared in one press, a search shows matches across the groups with working checkboxes, a
 *    shift-click selects a range, and the keyboard reaches every row;
 *  - the step is short and calm: the summary and the first suggested topics are on screen when it opens, the realistic job
 *    (drop two suggested topics, add four from different groups, check the result) takes one scroll at most and no more clicks
 *    than before, nothing is cut off, and no box sits inside another;
 *  - nothing changed for the server: the request that Build sends holds exactly the topics that are selected.
 *
 * The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const cleanups = [];
const ctx = {};

/**
 * What the realistic job costs at 1440x900 for one product at Level 200, measured on the step before and after it was redesigned
 * (see docs/lab-builder.md). Before: 13 clicks and 5 scroll gestures, with every group closed. These are the most it may cost now.
 */
const TASK_CLICKS_BEFORE = 13;
const TASK_MAX_CLICKS = 8;
const TASK_MAX_SCROLLS = 1;
/** On arrival at 1440x900 the docked summary and at least this many suggested topics are on screen with no scrolling (none were before). */
const MIN_TOPICS_ON_SCREEN = 6;
/** The step may be at most this many windows tall by default, with Also relevant and the others closed (it was 1.29). */
const MAX_STEP_WINDOWS = 1.3;

before(async () => {
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const { base } = await startPortal({
    storageRoot: join(tmp("topics-step-storage-"), "storage"),
    tmp,
    cleanups,
    env: { LAB_BUILDER_USER_PRODUCTS: join(tmp("topics-step-products-"), "user-products.json"), LAB_BUILDER_VENDOR_DOCS: "off" },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

/** Badges the shipped catalog lacks, added to the answer of the recommend route: a few updated and moved topics and one added by the person. */
async function markLearnStatus(route) {
  const response = await route.fetch();
  const data = await response.json();
  if (!data.concepts) return route.fulfill({ response, json: data });
  const topics = data.concepts.flatMap((c) => c.topics);
  topics.forEach((t, index) => {
    if (!t.learn && index % 6 === 1) t.learn = { status: "updated", changedAt: "2026-11-01" };
    else if (!t.learn && index % 8 === 3) t.learn = { status: "stale", missing: ["https://learn.microsoft.com/missing"] };
  });
  return route.fulfill({ response, json: data });
}

/** Opens the wizard and goes to Topics. `sent` collects what the page sends to build, which is answered with an error so nothing is built. */
async function openTopics({ viewport = { width: 1440, height: 900 }, theme = "light", level = 200, products = ["copilot-studio"], badges = false } = {}) {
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
  // `settled` waits for the recommendation the page asks for after each pick, however slow the machine is.
  page.pendingRecommends = 0;
  const isRecommend = (request) => request.url().includes("/api/lab-builder/recommend");
  page.on("request", (request) => isRecommend(request) && page.pendingRecommends++);
  page.on("requestfinished", (request) => isRecommend(request) && page.pendingRecommends--);
  page.on("requestfailed", (request) => isRecommend(request) && page.pendingRecommends--);
  if (badges) await page.route("**/api/lab-builder/recommend", markLearnStatus);
  await page.route("**/api/lab-builder/generate", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: "stubbed: no lab is built in this test" } });
  });
  await page.goto(`${ctx.base}/#labbuilder`);
  await page.waitForSelector("#lb-product-options input");
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  // The first-run banner belongs to a fresh install only; the page is the same without it.
  await page.waitForSelector("#rh-banner:not([hidden])", { timeout: 3000 }).catch(() => {});
  if (await page.$("#rh-banner:not([hidden])")) {
    await page.click("#rh-banner-dismiss");
    await page.waitForTimeout(150);
  }
  for (const id of products) await page.click(`#lb-product-options label:has(input[value="${id}"])`);
  await page.click("#lb-pane-1 .lb-nav-next");
  await page.waitForSelector("#lb-pane-2", { state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#lb-level-options .lb-seg-count").length === 3);
  await page.evaluate((l) => lbSelectLevel(l), level);
  await page.click("#lb-pane-2 .lb-nav-next");
  await page.waitForSelector("#lb-pane-3", { state: "visible" });
  await page.waitForFunction(() => labBuilder.step === 3 && labBuilder.pickedAuto === true && labBuilder.rec && document.querySelector("#lb-topic-groups input[data-topic]"), null, { timeout: 15000 });
  await page.waitForTimeout(250);
  return { context, page, errors, sent };
}

const groupKeys = (page) => page.$$eval("#lb-topic-groups details[data-group]", (els) => els.map((el) => el.dataset.group));
const isOpen = (page, key) => page.$eval(`#lb-topic-groups details[data-group="${key}"]`, (el) => el.open);
const selectedIds = (page) => page.evaluate(() => [...labBuilder.rec.selectedIds].sort());
const request = (page) => page.evaluate(() => lbRequest());

/** Waits for the page to settle after a change: the recommendation answers, the list is drawn again. */
async function settled(page) {
  await page.waitForTimeout(160);
  while (page.pendingRecommends > 0) await page.waitForTimeout(50);
  await page.waitForTimeout(60);
  await page.waitForFunction(() => labBuilder.rec && !document.querySelector("#lb-topic-groups .scenario-empty:not([class*='x'])")?.textContent?.startsWith("Loading"));
}

/** Pick topics for the job the way the page itself would: a topic that no other selected topic needs, so removing it sticks. */
const planFor = (page) =>
  page.evaluate(() => {
    const order = [];
    labBuilder.rec.concepts.forEach((c) => c.topics.forEach((t) => order.push({ ...t, concept: c.id })));
    const suggested = order.filter((t) => t.recommended && t.selected && !(t.related?.requiredBy || []).some((r) => r.state === "selected"));
    const adds = [];
    const seen = new Set();
    for (const t of order) {
      if (adds.length >= 4) break;
      if (t.recommended || t.selected || t.thirdPartyConnector || seen.has(t.concept)) continue;
      adds.push(t.id);
      seen.add(t.concept);
    }
    return { removes: [suggested[0].id, suggested[Math.floor(suggested.length / 2)].id], adds };
  });

// ── The groups ───────────────────────────────────────────────────────────────────────────────────

for (const [name, viewport, theme] of [
  ["wide, light", { width: 1440, height: 900 }, "light"],
  ["wide, dark", { width: 1440, height: 900 }, "dark"],
  ["tablet, light", { width: 768, height: 1024 }, "light"],
  ["phone, dark", { width: 390, height: 844 }, "dark"],
]) {
  test(`topics come in priority groups, the suggestion open and the rest closed behind a plain count (${name})`, async (t) => {
    if (ctx.skipReason) return t.skip(ctx.skipReason);
    const { context, page, errors } = await openTopics({ viewport, theme });
    try {
      assert.deepEqual(await groupKeys(page), ["suggested", "also", "refreshers", "connectors", "muted"], "the groups come in order of importance");
      assert.equal(await isOpen(page, "suggested"), true, "Suggested for your lab starts open");
      for (const key of ["also", "refreshers", "connectors", "muted"]) assert.equal(await isOpen(page, key), false, `${key} starts closed`);

      // Each group is a heading with its count and one list; every checkbox has a label.
      const facts = await page.evaluate(() => {
        const { groups } = lbPriorityGroups(labBuilder.rec);
        const count = (key) => document.querySelector(`details[data-group="${key}"] .lb-group-count`)?.textContent;
        const rows = (key) => groups[key].length;
        const picked = (key) => groups[key].filter((r) => r.selected).length;
        return {
          titles: [...document.querySelectorAll("#lb-topic-groups details[data-group] > summary h4")].map((h) => h.textContent),
          suggested: { count: count("suggested"), rows: rows("suggested"), picked: picked("suggested") },
          also: { count: count("also"), rows: rows("also") },
          refreshers: { count: count("refreshers"), rows: rows("refreshers"), picked: picked("refreshers") },
          connectors: { count: count("connectors"), rows: rows("connectors"), picked: picked("connectors") },
          lists: [...document.querySelectorAll("#lb-topic-groups details[data-group] > ul")].map((ul) => ({ labelled: Boolean(document.getElementById(ul.getAttribute("aria-labelledby"))), role: ul.getAttribute("role") })),
          unlabelled: [...document.querySelectorAll("#lb-topic-groups input[type=checkbox]")].filter((box) => !box.closest("label")).length,
          mutedText: document.querySelector('details[data-group="muted"] summary')?.textContent,
        };
      });
      assert.deepEqual(facts.titles.slice(0, 4), ["Suggested for your lab", "Also relevant", "Refreshers", "Optional connectors"]);
      assert.equal(facts.suggested.count, `${facts.suggested.picked} of ${facts.suggested.rows} selected`);
      assert.equal(facts.also.count, `${facts.also.rows} more topics you can add`);
      assert.match(facts.refreshers.count, new RegExp(`^${facts.refreshers.rows} short recaps?, included automatically`));
      assert.equal(facts.refreshers.picked, facts.refreshers.rows, "refreshers are included automatically");
      assert.equal(facts.connectors.count, `${facts.connectors.rows} 3rd-party connectors, never selected for you`);
      assert.equal(facts.connectors.picked, 0, "optional connectors are never preselected");
      assert.match(facts.mutedText, /^\d+ more groups? (has|have) nothing for these answers$/);
      assert.ok(facts.lists.every((list) => list.labelled && list.role === "list"), "each list is named by its heading");
      assert.equal(facts.unlabelled, 0, "every checkbox has a label");

      // Calm: nothing wider than the window, no text cut off, no side stripe, one frame.
      const layout = await page.evaluate(() => {
        const pane = document.getElementById("lb-pane-3");
        const visible = (el) => el.checkVisibility() && el.getBoundingClientRect().width > 0;
        const clipped = [...pane.querySelectorAll(".lb-row-title, .lb-row-sub, .lb-group-title, .lb-group-count, .lb-topic-summary, .lb-link-btn, .lb-row-toggle, .btn")]
          .filter(visible)
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1 || el.getBoundingClientRect().left < -1)
          .map((el) => `${el.className}: ${el.textContent.trim().slice(0, 40)}`);
        const stripes = [...pane.querySelectorAll("*")].filter((el) => ["Left", "Right"].some((side) => parseFloat(getComputedStyle(el)[`border${side}Width`]) > 1 && getComputedStyle(el)[`border${side}Style`] !== "none" && el.tagName !== "INPUT" && el.tagName !== "SELECT" && !el.matches("button, .btn, .lb-badge, .lb-search"))).map((el) => el.className);
        return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, clipped, stripes, focus: document.activeElement?.id };
      });
      assert.ok(layout.overflow <= 0, `${name}: the page is ${layout.overflow}px wider than the window`);
      assert.deepEqual(layout.clipped, [], `${name}: no text is cut off`);
      assert.deepEqual(layout.stripes, [], `${name}: no side stripes`);
      assert.deepEqual(errors, [], "no script errors on the page");
    } finally {
      await context.close();
    }
  });
}

test("the step takes focus at its heading, and the heading names the step", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-heading-3", "the heading holds focus on arrival");
    assert.equal(await page.getAttribute("#lb-heading-3", "tabindex"), "-1");
    assert.match(await page.textContent("#lb-heading-3"), /^Step 3 of 5:/);
  } finally {
    await context.close();
  }
});

test("each suggested row says why or what, how long it takes, and which group of topics it belongs to", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const rows = await page.$$eval('#lb-topic-groups details[data-group="suggested"] li.lb-row', (els) =>
      els.map((li) => ({ title: li.querySelector(".lb-row-title")?.textContent, sub: li.querySelector(".lb-row-sub")?.textContent.trim(), meta: li.querySelector(".lb-row-meta")?.textContent, group: li.querySelector(".lb-row-concept")?.textContent, checked: li.querySelector("input")?.checked })),
    );
    assert.ok(rows.length >= 5, "the suggestion lists its topics");
    for (const row of rows) {
      assert.ok(row.title && row.sub, `${row.title}: a title and one line`);
      assert.match(row.meta, /^about \d+ min$/);
      assert.ok(row.group, `${row.title}: the group of topics it comes from`);
      assert.equal(row.checked, true, `${row.title}: suggested topics start selected`);
    }
    // A row is plain text on the page, not a boxed card: it has no full border of its own.
    const boxed = await page.$$eval("#lb-topic-groups li.lb-row", (els) =>
      els.filter((li) => li.checkVisibility()).filter((li) => ["Top", "Right", "Bottom", "Left"].every((side) => getComputedStyle(li)[`border${side}Style`] !== "none" && getComputedStyle(li)[`border${side}Color`] !== "rgba(0, 0, 0, 0)")).length,
    );
    assert.equal(boxed, 0, "no row is drawn as a card");
  } finally {
    await context.close();
  }
});

// ── The docked summary and Review selection ──────────────────────────────────────────────────────

test("the summary stays on screen while the page scrolls, and Review selection lists exactly the selected topics and lets one go", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const inView = () =>
      page.evaluate(() => {
        const r = document.getElementById("lb-topic-summary").getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, hit: Boolean(hit?.closest("#lb-topic-dock")) };
      });
    for (const y of [0, 500, 1200, 100000]) {
      await page.evaluate((to) => window.scrollTo(0, to), y);
      const at = await inView();
      assert.ok(at.top >= 0 && at.bottom <= at.vh && at.hit, `scrolled to ${y}: the summary is on screen (${JSON.stringify(at)})`);
    }
    await page.evaluate(() => window.scrollTo(0, 0));

    assert.match(await page.textContent("#lb-topic-summary"), /^Suggested lab: \d+ topics?, about .+\.$/);
    assert.equal(await page.getAttribute("#lb-topic-summary", "role"), "status");
    assert.equal(await page.getAttribute("#lb-topic-summary", "aria-live"), "polite");
    assert.equal(await page.getAttribute("#lb-topic-review-toggle", "aria-expanded"), "false");
    assert.equal(await page.isHidden("#lb-topic-review"), true, "the list is closed until it is asked for");

    await page.click("#lb-topic-review-toggle");
    assert.equal(await page.getAttribute("#lb-topic-review-toggle", "aria-expanded"), "true");
    const expected = await page.evaluate(() => [...labBuilder.rec.selectedIds, ...labBuilder.rec.prerequisites.selectedIds].sort());
    const listed = () => page.$$eval("#lb-topic-review input[type=checkbox]", (els) => els.map((el) => el.dataset.topic || el.dataset.prerequisite).sort());
    assert.deepEqual(await listed(), expected, "Review selection is exactly the selected topics and the refreshers");
    assert.equal(await page.$$eval("#lb-topic-review input[type=checkbox]", (els) => els.every((el) => el.checked)), true);

    // A topic that nothing else needs can be removed right there; the list, the summary, and the plan follow.
    const target = (await planFor(page)).removes[0];
    const summaryBefore = await page.textContent("#lb-topic-summary");
    await page.focus(`#lb-topic-review input[data-topic="${target}"]`);
    await page.keyboard.press("Space");
    await page.waitForFunction((id) => !labBuilder.rec.selectedIds.includes(id), target);
    await settled(page);
    assert.equal((await listed()).includes(target), false, "the removed topic leaves the list");
    assert.deepEqual(await listed(), (await page.evaluate(() => [...labBuilder.rec.selectedIds, ...labBuilder.rec.prerequisites.selectedIds].sort())));
    assert.notEqual(await page.textContent("#lb-topic-summary"), summaryBefore);
    assert.match(await page.textContent("#lb-topic-summary"), /^Your lab: /, "the line says Your lab once the person changes a pick");
    assert.equal(await page.evaluate(() => document.activeElement?.closest("#lb-topic-review") !== null), true, "keyboard focus stays in the list");
    assert.equal((await request(page)).features.includes(target), false, "and the plan no longer has it");
    assert.equal(await page.isChecked(`#lb-topic-groups input[data-topic="${target}"]`), false, "the list below shows it unchecked");

    await page.click("#lb-topic-review-toggle");
    assert.equal(await page.isHidden("#lb-topic-review"), true);
  } finally {
    await context.close();
  }
});

// ── Select and clear, in a group and in view ─────────────────────────────────────────────────────

test("select all and clear work for a group, for the toolbar, and for what a search leaves in view", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const group = (key) => `#lb-topic-groups details[data-group="${key}"]`;
    const checkedIn = (key) => page.$$eval(`${group(key)} input[data-topic]`, (els) => els.filter((el) => el.checked).length);
    const totalIn = (key) => page.$$eval(`${group(key)} input[data-topic]`, (els) => els.length);

    // A group: clear the suggestion, then select it again.
    await page.click(`${group("suggested")} button[data-group-action="clear"]`);
    await page.waitForFunction(() => labBuilder.rec.recommendedIds.every((id) => !labBuilder.rec.selectedIds.includes(id)));
    await settled(page);
    assert.equal(await checkedIn("suggested"), 0, "Clear this group clears the group");
    assert.equal(await page.textContent("#lb-topic-summary"), "No topics selected yet. Check a topic to add it.");
    await page.click(`${group("suggested")} button[data-group-action="select"]`);
    await page.waitForFunction(() => labBuilder.rec.recommendedIds.every((id) => labBuilder.rec.selectedIds.includes(id)));
    await settled(page);
    assert.equal(await checkedIn("suggested"), await totalIn("suggested"), "Select all in this group selects it all");

    // Also relevant is closed behind its count; opening it shows the group's own buttons.
    await page.click(`${group("also")} > summary`);
    assert.equal(await isOpen(page, "also"), true);
    await page.evaluate(() => {
      labBuilder.showAllGroups.add("also");
      lbRenderTopics();
    });
    await page.click(`${group("also")} button[data-group-action="select"]`);
    await settled(page);
    assert.equal(await checkedIn("also"), await totalIn("also"), "the other group selects on its own");
    assert.equal(await checkedIn("suggested"), await totalIn("suggested"), "and leaves this one as it was");
    await page.click(`${group("also")} button[data-group-action="clear"]`);
    await settled(page);
    assert.equal(await checkedIn("also"), 0);

    // The toolbar: Clear empties the lab, Select all takes every topic of the level, Back to suggested restores the suggestion.
    await page.click('#lb-topic-tools button:text-is("Clear")');
    await settled(page);
    assert.equal((await selectedIds(page)).length, 0);
    await page.click('#lb-topic-tools button:text-is("Select all")');
    await settled(page);
    assert.equal(await page.evaluate(() => labBuilder.rec.concepts.flatMap((c) => c.topics).every((t) => t.selected)), true, "Select all selects every topic of the level");
    await page.click('#lb-topic-tools button:text-is("Back to suggested")');
    await settled(page);
    assert.equal(await page.evaluate(() => labBuilder.pickedAuto && JSON.stringify([...labBuilder.picked].sort()) === JSON.stringify([...labBuilder.rec.recommendedIds].sort())), true, "Back to suggested restores the suggestion");

    // In view: with a search on, Select all and Clear touch only what the search shows.
    const before = await selectedIds(page);
    await page.fill("#lb-topic-search", "mcp");
    await page.waitForTimeout(150);
    const shown = await page.$$eval("#lb-topic-groups li.lb-row", (els) => els.filter((li) => li.checkVisibility()).map((li) => li.querySelector("input[data-topic]")?.dataset.topic).filter(Boolean));
    assert.ok(shown.length >= 2, "the search shows several topics");
    assert.match(await page.getAttribute('#lb-topic-tools button:text-is("Select all")', "aria-label"), /^Select all: the \d+ topics? shown$/);
    await page.click('#lb-topic-tools button:text-is("Select all")');
    await settled(page);
    const after = await selectedIds(page);
    for (const id of shown) assert.ok(after.includes(id), `${id} is selected by Select all in view`);
    for (const id of before) assert.ok(after.includes(id), `${id} stays selected: Select all in view changes nothing else`);
    assert.equal(after.length < (await page.evaluate(() => labBuilder.rec.concepts.flatMap((c) => c.topics).length)), true, "and it did not take the whole level");
    await page.click('#lb-topic-tools button:text-is("Clear")');
    await settled(page);
    const cleared = await selectedIds(page);
    for (const id of shown) assert.equal(cleared.includes(id), false, `${id} is cleared by Clear in view`);
  } finally {
    await context.close();
  }
});

test("shift-click selects every row between the last one clicked and this one, and shift-clicking back clears them", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    await page.click('#lb-topic-groups details[data-group="also"] > summary');
    const ids = await page.$$eval('#lb-topic-groups details[data-group="also"] li.lb-row:not([hidden]) input[data-topic]', (els) => els.map((el) => el.dataset.topic));
    assert.ok(ids.length >= 6, "the open group shows several rows");
    const box = (id) => `#lb-topic-groups input[data-topic="${id}"]`;
    await page.click(box(ids[1]));
    await settled(page);
    await page.click(box(ids[4]), { modifiers: ["Shift"] });
    await page.waitForFunction((id) => labBuilder.rec.selectedIds.includes(id), ids[3]);
    await settled(page);
    const selected = await selectedIds(page);
    for (const id of ids.slice(1, 5)) assert.ok(selected.includes(id), `${id} is inside the range`);
    for (const id of [ids[0], ids[5]]) assert.equal(selected.includes(id), false, `${id} is outside the range`);

    // The last row clicked is the new start: shift-clicking back at the first one clears the whole range.
    await page.click(box(ids[1]), { modifiers: ["Shift"] });
    await page.waitForFunction((id) => !labBuilder.rec.selectedIds.includes(id), ids[2]);
    await settled(page);
    for (const id of ids.slice(1, 5)) assert.equal(await page.isChecked(box(id)), false, `${id} is cleared with the range`);
  } finally {
    await context.close();
  }
});

// ── Search and filters ───────────────────────────────────────────────────────────────────────────

test("a search shows its matches grouped by priority, each with a working checkbox, and leaves the groups as they were when it is cleared", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    await page.fill("#lb-topic-search", "agent");
    await page.waitForTimeout(200);
    const groups = await page.$$eval("#lb-topic-groups details[data-group]", (els) =>
      els.map((el) => ({ key: el.dataset.group, open: el.open, rows: [...el.querySelectorAll("li.lb-row")].filter((li) => li.checkVisibility()).length, count: el.querySelector(".lb-group-count").textContent })),
    );
    assert.ok(groups.length >= 2, "matches come from more than one group");
    for (const g of groups) {
      assert.equal(g.open, true, `${g.key} shows its matches`);
      assert.equal(g.count, `${g.rows} shown`);
    }
    assert.equal(groups.some((g) => g.key === "muted"), false, "the note about groups with nothing is out of the way");
    const matched = await page.$$eval("#lb-topic-groups li.lb-row", (els) => els.map((li) => (li.textContent + li.querySelector("input")?.dataset.topic).toLowerCase()));
    assert.ok(matched.every((text) => text.includes("agent")), "every shown row matches the search");

    // A match that is not selected can be added right there.
    const target = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#lb-topic-groups details[data-group="also"] li.lb-row')].find((li) => li.checkVisibility() && !li.querySelector("input").checked);
      return row?.querySelector("input").dataset.topic;
    });
    assert.ok(target, "a topic that is not in the lab matches");
    await page.check(`#lb-topic-groups input[data-topic="${target}"]`);
    await page.waitForFunction((id) => labBuilder.rec.selectedIds.includes(id), target);
    assert.equal((await request(page)).features.includes(target), true, "it is in the plan");

    // The count is announced once typing pauses, not on every keystroke.
    await page.fill("#lb-topic-search", "");
    await page.waitForTimeout(700);
    await page.evaluate(() => {
      window.__countChanges = 0;
      new MutationObserver(() => (window.__countChanges += 1)).observe(document.getElementById("lb-topic-count"), { childList: true, characterData: true, subtree: true });
    });
    await page.type("#lb-topic-search", "knowledge", { delay: 40 });
    assert.equal(await page.evaluate(() => window.__countChanges), 0, "nothing is announced while the person types");
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => window.__countChanges), 1, "the count is said once when typing stops");
    assert.match(await page.textContent("#lb-topic-count"), /^Showing \d+ topics? .*that match your search or filter/);
    assert.equal(await page.getAttribute("#lb-topic-count", "aria-live"), "polite");

    await page.fill("#lb-topic-search", "");
    await page.waitForTimeout(200);
    assert.equal(await isOpen(page, "suggested"), true);
    assert.equal(await isOpen(page, "connectors"), false, "the groups are as they were before the search");
  } finally {
    await context.close();
  }
});

test("every filter still works: selected, suggested, new, updated, docs moved, and optional 3rd-party connectors", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics({ badges: true });
  try {
    const rowsFor = async (value) => {
      await page.selectOption("#lb-topic-filter", value);
      await page.waitForTimeout(150);
      return page.evaluate(() => {
        const rec = labBuilder.rec;
        const byId = new Map([...rec.concepts.flatMap((c) => c.topics), ...rec.prerequisites.topics].map((t) => [t.id, t]));
        return [...document.querySelectorAll("#lb-topic-groups li.lb-row")]
          .filter((li) => li.checkVisibility())
          .map((li) => ({ id: li.querySelector("input").dataset.topic || li.querySelector("input").dataset.prerequisite, group: li.closest("details").dataset.group, topic: byId.get(li.querySelector("input").dataset.topic || li.querySelector("input").dataset.prerequisite) }));
      });
    };
    const selected = await rowsFor("selected");
    assert.ok(selected.length > 0 && selected.every((r) => r.topic.selected), "Selected topics shows only what is in the lab");
    const suggested = await rowsFor("recommended");
    assert.ok(suggested.length > 0 && suggested.every((r) => r.topic.recommended && r.group === "suggested"), "Suggested topics shows only the suggestion");
    const thirdParty = await rowsFor("third-party");
    assert.ok(thirdParty.length > 0 && thirdParty.every((r) => r.topic.thirdPartyConnector && r.group === "connectors"), "Optional 3rd-party connectors shows only the connectors group");
    assert.equal(await page.$$eval("#lb-topic-groups input[data-topic]", (els) => els.filter((el) => el.checkVisibility() && el.checked).length), 0, "and none of them is selected");
    const fresh = await rowsFor("new");
    assert.ok(fresh.length > 0 && fresh.every((r) => r.topic.learn?.status === "new"), "New from Learn shows the topics found on Learn");
    const updated = await rowsFor("updated");
    assert.ok(updated.length > 0 && updated.every((r) => r.topic.learn?.status === "updated" || r.topic.learn?.updated), "Updated shows the updated topics");
    assert.ok(updated.some((r) => r.topic.learn?.status === "updated"));
    const moved = await rowsFor("moved");
    assert.ok(moved.length > 0 && moved.every((r) => r.topic.learn?.status === "stale"), `Docs moved shows the topics whose pages moved (${moved.length} shown: ${moved.map((r) => `${r.id}=${r.topic.learn?.status}`).join(", ")})`);
    assert.equal(await page.$$eval("#lb-topic-groups li.lb-row .lb-row-head .lb-badge-moved", (els) => els.length), moved.length, "each is badged in words");
    await page.selectOption("#lb-topic-filter", "all");
    await page.waitForTimeout(150);
    assert.deepEqual(await groupKeys(page), ["suggested", "also", "refreshers", "connectors", "muted"]);
    const badges = await page.$$eval("#lb-topic-groups .lb-row-head .lb-badge", (els) => [...new Set(els.map((el) => el.textContent))].sort());
    assert.ok(badges.includes("Updated") && badges.includes("Docs moved") && badges.includes("New from Learn"), `the Learn badges are all there: ${badges}`);
  } finally {
    await context.close();
  }
});

// ── Sub-topics, refreshers, and the single notice ────────────────────────────────────────────────

test("sub-topics stay closed behind a quiet toggle on the row, and open as an indented checklist", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, sent } = await openTopics();
  try {
    const parent = await page.evaluate(() => lbTopicRows().find((t) => (t.learn?.subtopics || []).length >= 1 && !t.thirdPartyConnector)?.id);
    assert.ok(parent, "a topic with sub-topics exists at Level 200");
    await page.evaluate(() => {
      for (const key of ["also"]) {
        labBuilder.groupOpen.set(key, true);
        labBuilder.showAllGroups.add(key);
      }
      lbRenderTopics();
    });
    const toggle = `#lb-topic-groups button[data-subtopic-toggle="${parent}"]`;
    const heightOpenGroup = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.equal(await page.getAttribute(toggle, "aria-expanded"), "false");
    assert.match(await page.textContent(toggle), /^\d+ sub-topics?$/);
    assert.equal(await page.isHidden(`#lb-row-subs-${parent}`), true, "sub-topics never expand the page by default");
    await page.click(toggle);
    assert.equal(await page.getAttribute(toggle, "aria-expanded"), "true");
    assert.equal(await page.isVisible(`#lb-row-subs-${parent}`), true);
    assert.ok((await page.evaluate(() => document.documentElement.scrollHeight)) > heightOpenGroup, "opening them is what makes the page longer");
    const indent = await page.evaluate((id) => {
      const row = document.querySelector(`input[data-topic="${id}"]`).closest("label").getBoundingClientRect();
      const sub = document.querySelector(`#lb-row-subs-${id} input[data-subtopic]`).getBoundingClientRect();
      return sub.left - row.left;
    }, parent);
    assert.ok(indent >= 16, `the sub-topics are indented under the topic (${indent}px)`);

    // Each is its own checkbox; leaving one out shows the mixed state and goes to the server as an exclusion.
    const subs = await page.$$eval(`#lb-row-subs-${parent} input[data-subtopic]`, (els) => els.map((el) => el.dataset.subtopic));
    await page.check(`#lb-topic-groups input[data-topic="${parent}"]`);
    await settled(page);
    assert.equal(await page.$$eval(`#lb-row-subs-${parent} input[data-subtopic]:checked`, (els) => els.length), subs.length, "selecting the topic includes every sub-topic");
    await page.uncheck(`#lb-row-subs-${parent} input[data-subtopic="${subs[0]}"]`);
    await page.waitForSelector(`#lb-topic-groups input[data-topic="${parent}"][data-subtopic-state="some"]`);
    assert.equal(await page.$eval(`#lb-topic-groups input[data-topic="${parent}"]`, (el) => el.indeterminate), true);
    assert.deepEqual((await request(page)).excludedSubtopics, [subs[0]]);
    assert.equal(await page.isVisible(`#lb-row-subs-${parent}`), true, "the list stays open while it is worked in");
    assert.match(await page.textContent(toggle), /^\d+ of \d+ sub-topics?$/);
    assert.equal(sent.length, 0);
  } finally {
    await context.close();
  }
});

test("a refresher can be turned off when learners already know it, and the lab then assumes it", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    await page.click('#lb-topic-groups details[data-group="refreshers"] > summary');
    assert.equal(await page.getAttribute("#lb-prereq-group", "id"), "lb-prereq-group");
    const refresher = await page.$eval("#lb-prereq-group input[data-prerequisite]", (el) => el.dataset.prerequisite);
    assert.equal(await page.isChecked(`#lb-prereq-group input[data-prerequisite="${refresher}"]`), true);
    await page.uncheck(`#lb-prereq-group input[data-prerequisite="${refresher}"]`);
    await page.waitForFunction((id) => labBuilder.excluded.has(id), refresher);
    await settled(page);
    assert.equal((await request(page)).excluded.includes(refresher), true);
    assert.equal(await isOpen(page, "refreshers"), true, "the group stays open while it is worked in");
    assert.match(await page.textContent('#lb-prereq-group .lb-group-count'), /^\d+ of \d+ included/);
    assert.equal(await page.$$eval("#lb-topic-review-toggle, #lb-topic-summary", (els) => els.length), 2);
  } finally {
    await context.close();
  }
});

test("one notice shows at a time above the list, the most important first, and an error is announced as an alert", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const shown = () => page.$$eval("#lb-topic-notices > *", (els) => els.filter((el) => el.checkVisibility() && el.textContent.trim()).map((el) => el.id));
    assert.deepEqual(await shown(), [], "nothing to say, nothing shown");
    assert.equal(await page.getAttribute("#lb-topic-error", "role"), "alert");

    await page.evaluate(() => {
      labBuilder.prereqNotice = "Generative orchestration is required by Connector tools. Uncheck it first.";
      lbRenderTopics();
    });
    assert.deepEqual(await shown(), ["lb-topic-warnings"], "a note about the selection");
    await page.evaluate(() => {
      document.getElementById("lb-level-notice-3").innerHTML = '<div class="lb-warning">The level changed.</div>';
    });
    assert.deepEqual(await shown(), ["lb-level-notice-3"], "a notice about the level comes before it");
    await page.evaluate(() => {
      document.getElementById("lb-topic-error").textContent = "Choose at least one topic before you review the lab.";
    });
    assert.deepEqual(await shown(), ["lb-topic-error"], "an error comes first");
    assert.equal(await page.evaluate(() => document.querySelectorAll("#lb-topic-notices .lb-warning, #lb-topic-notices .lb-error").length >= 2), true, "the others wait in the page for assistive technology");

    // Clearing everything and pressing Next says why Next did not go on, once.
    await page.evaluate(() => {
      document.getElementById("lb-topic-error").textContent = "";
      document.getElementById("lb-level-notice-3").innerHTML = "";
      labBuilder.prereqNotice = null;
    });
    await page.click('#lb-topic-tools button:text-is("Clear")');
    await settled(page);
    await page.click("#lb-pane-3 .lb-nav-next");
    await page.waitForFunction(() => document.getElementById("lb-topic-error").textContent.length > 0);
    assert.deepEqual(await shown(), ["lb-topic-error"]);
    assert.equal(await page.evaluate(() => labBuilder.step), 3, "and the person stays on Topics");
  } finally {
    await context.close();
  }
});

test("a topic that left the list is named in the status slot, and its replacement offer shows as the one notice on Topics", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const replacement = await page.evaluate(() => {
      const row = labBuilder.rec.concepts.flatMap((c) => c.topics).find((topic) => !topic.selected && !topic.thirdPartyConnector);
      lbMissingOnRec({ ...labBuilder.rec, unknownSelected: [{ id: "learn-gone-topic", title: "A topic that went away", replacement: { id: row.id, title: row.name } }] });
      lbRenderTopics();
      return row.id;
    });
    assert.match(await page.textContent("#lb-draft-status"), /"A topic that went away" is no longer in the Microsoft Learn topic list/, "the status slot says which topic went");
    const notice = await page.$$eval("#lb-topic-notices > *", (els) => els.filter((el) => el.checkVisibility() && el.textContent.trim()).map((el) => el.id));
    assert.deepEqual(notice, ["lb-topic-warnings"], "the offer is the one notice above the list");
    await page.click("#lb-topic-warnings [data-missing-add]");
    await page.waitForFunction((id) => labBuilder.rec.selectedIds.includes(id), replacement);
    await settled(page);
    assert.equal(await page.$eval(`#lb-topic-groups input[data-topic="${replacement}"]`, (el) => el.checked), true, "Add it selects the replacement");
    assert.equal(await page.$$eval("#lb-topic-warnings [data-missing-add]", (els) => els.length), 0, "and the offer goes away");
  } finally {
    await context.close();
  }
});

// ── The keyboard ─────────────────────────────────────────────────────────────────────────────────

test("the keyboard reaches every row: Down and Up move between checkboxes, Space checks, Home and End jump, and Details opens from the keyboard", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page } = await openTopics();
  try {
    const first = await page.$eval('#lb-topic-groups details[data-group="suggested"] li.lb-row input[data-topic]', (el) => el.dataset.topic);
    await page.focus(`#lb-topic-groups input[data-topic="${first}"]`);
    const active = () => page.evaluate(() => document.activeElement?.dataset?.topic || document.activeElement?.dataset?.prerequisite || document.activeElement?.id || document.activeElement?.tagName);
    const order = await page.$$eval("#lb-topic-groups details[open] li.lb-row:not([hidden]) input[data-topic]", (els) => els.map((el) => el.dataset.topic));
    assert.ok(order.length >= 4);
    await page.keyboard.press("ArrowDown");
    assert.equal(await active(), order[1], "Down moves to the next row");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    assert.equal(await active(), order[1]);
    await page.keyboard.press("End");
    assert.equal(await active(), order.at(-1), "End goes to the last row");
    await page.keyboard.press("Home");
    assert.equal(await active(), order[0], "Home goes to the first");
    await page.keyboard.press("ArrowUp");
    assert.equal(await active(), order[0], "Up at the first row stays");

    // Space checks and unchecks, as for any checkbox, and focus stays on the row after the list is drawn again.
    const target = (await planFor(page)).removes[0];
    await page.focus(`#lb-topic-groups input[data-topic="${target}"]`);
    await page.keyboard.press("Space");
    await page.waitForFunction((id) => !labBuilder.rec.selectedIds.includes(id), target);
    await settled(page);
    assert.equal(await active(), target, "focus is still on the row that was changed");
    await page.keyboard.press("Space");
    await page.waitForFunction((id) => labBuilder.rec.selectedIds.includes(id), target);

    // Tab goes on to the row's own buttons; Enter opens its details and sets aria-expanded.
    await page.focus(`#lb-topic-groups input[data-topic="${target}"]`);
    await page.keyboard.press("Tab");
    const toggle = await page.evaluate(() => document.activeElement?.dataset?.rowToggle || document.activeElement?.dataset?.subtopicToggle);
    assert.ok(toggle, "Tab lands on a button of the same row");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-expanded")), "true");

    // Summaries open from the keyboard too, and the toolbar is in the tab order before the list.
    await page.focus('#lb-topic-groups details[data-group="also"] > summary');
    await page.keyboard.press("Enter");
    assert.equal(await isOpen(page, "also"), true);
    await page.focus("#lb-topic-search");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-topic-filter", "Tab goes from the search to the filter");
  } finally {
    await context.close();
  }
});

// ── Cost: the job, the first screen, the height, the boxes ───────────────────────────────────────

/** Counts clicks and scroll gestures the way a person would: a gesture scrolls up to 85 percent of a window, and only as far as needed. */
function meterFor(page, viewport) {
  const meter = { clicks: 0, scrolls: 0 };
  const step = Math.round(viewport.height * 0.85);
  const state = (selector) =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 12), r.top + Math.min(r.height / 2, 14));
      return { ok: Boolean(hit) && (hit === el || el.contains(hit) || Boolean(hit.closest("label")?.contains(el))), top: r.top };
    }, selector);
  meter.reach = async (selector) => {
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    for (let i = 0; i < 30; i += 1) {
      const st = await state(selector);
      if (st.ok) return;
      const dy = Math.max(-step, Math.min(step, st.top - Math.round(viewport.height * 0.4)));
      await page.mouse.wheel(0, Math.abs(dy) < 40 ? (dy < 0 ? -40 : 40) : dy);
      meter.scrolls += 1;
      await page.waitForTimeout(60);
    }
    throw new Error(`cannot reach ${selector}`);
  };
  meter.click = async (selector, wait = false) => {
    await meter.reach(selector);
    const answer = wait ? page.waitForResponse((r) => r.url().includes("/api/lab-builder/recommend")) : null;
    await page.click(selector);
    meter.clicks += 1;
    if (answer) await answer;
    await page.waitForTimeout(90);
  };
  return meter;
}

test("the job (drop two suggested topics, add four from different groups, check the result) takes one scroll at most and fewer clicks than before", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const viewport = { width: 1440, height: 900 };
  const { context, page, sent } = await openTopics({ viewport });
  try {
    const plan = await planFor(page);
    const expected = await page.evaluate(({ removes, adds }) => [...new Set([...labBuilder.rec.selectedIds.filter((id) => !removes.includes(id)), ...adds])].sort(), plan);
    const meter = meterFor(page, viewport);
    for (const id of plan.removes) await meter.click(`#lb-topic-groups input[data-topic="${id}"]`, true);
    await meter.click('#lb-topic-groups details[data-group="also"] > summary');
    for (const id of plan.adds) {
      if (!(await page.isVisible(`#lb-topic-groups input[data-topic="${id}"]`))) await meter.click('#lb-topic-groups button[data-group-more="also"]');
      await meter.click(`#lb-topic-groups input[data-topic="${id}"]`, true);
    }
    await meter.click("#lb-topic-review-toggle");
    const listed = await page.$$eval("#lb-topic-review input[data-topic]", (els) => els.map((el) => el.dataset.topic).sort());
    for (const id of expected) assert.ok(listed.includes(id), `${id} is in the list the person checks`);
    for (const id of plan.removes) assert.equal(listed.includes(id), false, `${id} was dropped`);
    assert.ok(meter.clicks <= TASK_MAX_CLICKS, `the job took ${meter.clicks} clicks; the most is ${TASK_MAX_CLICKS} (it took ${TASK_CLICKS_BEFORE} before)`);
    assert.ok(meter.clicks < TASK_CLICKS_BEFORE, "and no more than before");
    assert.ok(meter.scrolls <= TASK_MAX_SCROLLS, `the job took ${meter.scrolls} scroll gestures; the most is ${TASK_MAX_SCROLLS}`);
    assert.equal(sent.length, 0);
  } finally {
    await context.close();
  }
});

test("on arrival the docked summary and the first suggested topics are on screen, the step is short, and only the list and the summary are boxed", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const viewport = { width: 1440, height: 900 };
  const { context, page } = await openTopics({ viewport });
  try {
    const report = await page.evaluate(() => {
      const pane = document.getElementById("lb-pane-3");
      const vh = innerHeight;
      const hits = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 12), r.top + r.height / 2);
        return Boolean(hit) && (hit === el || el.contains(hit) || Boolean(hit.closest("label")?.contains(el)));
      };
      const topics = [...pane.querySelectorAll('details[data-group="suggested"] li.lb-row input[data-topic]')].filter((el) => el.checkVisibility() && hits(el));
      const summary = document.getElementById("lb-topic-summary");
      const transparent = (v) => v === "rgba(0, 0, 0, 0)" || v === "transparent";
      const effective = (node) => {
        for (let n = node; n; n = n.parentElement) if (!transparent(getComputedStyle(n).backgroundColor)) return getComputedStyle(n).backgroundColor;
        return "";
      };
      // A box is a block with a full border or a fill of its own that is not a control, a row, or a message (the rule the containers test uses).
      const controls = new Set(["BUTTON", "INPUT", "SELECT", "SPAN", "A", "LABEL", "SUMMARY", "H3", "H4", "P"]);
      const boxes = [];
      const walk = (node, inside) => {
        for (const child of node.children) {
          if (!child.checkVisibility()) continue;
          const s = getComputedStyle(child);
          const full = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none");
          const fill = !transparent(s.backgroundColor) && s.backgroundColor !== effective(child.parentElement) && parseFloat(s.paddingTop) + parseFloat(s.paddingLeft) > 0;
          const isBox = !controls.has(child.tagName) && !s.display.startsWith("inline") && (full || fill) && !child.matches(".lb-row, .lb-warning, .lb-error, [role='alert']");
          if (isBox && !inside) boxes.push(`${child.tagName.toLowerCase()}.${child.className}`);
          walk(child, inside || isBox);
        }
      };
      walk(pane, false);
      const sr = summary.getBoundingClientRect();
      return {
        topicsOnScreen: topics.length,
        summaryOnScreen: sr.top >= 0 && sr.bottom <= vh && hits(summary),
        stepWindows: pane.getBoundingClientRect().height / vh,
        boxes,
        suggested: document.querySelectorAll('details[data-group="suggested"] li.lb-row').length,
      };
    });
    assert.equal(report.summaryOnScreen, true, "the summary is on screen with no scrolling");
    assert.ok(report.topicsOnScreen >= MIN_TOPICS_ON_SCREEN, `${report.topicsOnScreen} suggested topics are on screen on arrival; at least ${MIN_TOPICS_ON_SCREEN} (none before)`);
    assert.ok(report.stepWindows <= MAX_STEP_WINDOWS, `the step is ${report.stepWindows.toFixed(2)} windows tall; the most is ${MAX_STEP_WINDOWS}`);
    assert.ok(report.boxes.length <= 2, `${report.boxes.length} boxes inside the step (${report.boxes.join(", ")}); the list and the summary are the most`);
  } finally {
    await context.close();
  }
});

// ── Nothing changed for the server ───────────────────────────────────────────────────────────────

test("Build sends exactly the topics that are selected, and the same request as the server's own plan for them", async (t) => {
  if (ctx.skipReason) return t.skip(ctx.skipReason);
  const { context, page, sent } = await openTopics();
  try {
    const plan = await planFor(page);
    // A group with a pick in it opens itself, so a click on its summary could close it. Open it by state instead.
    await page.evaluate(() => {
      labBuilder.groupOpen.set("also", true);
      labBuilder.showAllGroups.add("also");
      lbRenderTopics();
    });
    for (const id of plan.removes) {
      await page.click(`#lb-topic-groups input[data-topic="${id}"]`);
      await settled(page);
    }
    for (const id of plan.adds) {
      await page.click(`#lb-topic-groups input[data-topic="${id}"]`);
      await settled(page);
    }
    await page.click('#lb-topic-groups details[data-group="refreshers"] > summary');
    const refresher = await page.$eval("#lb-prereq-group input[data-prerequisite]", (el) => el.dataset.prerequisite);
    await page.uncheck(`#lb-prereq-group input[data-prerequisite="${refresher}"]`);
    await settled(page);
    const body = await request(page);
    const expected = await page.evaluate(async (answers) => {
      const res = await fetch("/api/lab-builder/recommend", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answers) });
      return (await res.json()).selectedIds;
    }, { ...(await page.evaluate(() => lbAnswers())), selected: [...(await page.evaluate(() => [...labBuilder.picked]))], excluded: [refresher] });
    assert.deepEqual([...body.features].sort(), [...expected].sort(), "the request holds the topics the server plans for these picks");
    assert.deepEqual(body.features.filter((id) => plan.removes.includes(id)), [], "dropped topics are not in it");
    for (const id of plan.adds) assert.ok(body.features.includes(id), `${id} is in it`);
    assert.deepEqual(body.excluded, [refresher], "the refresher turned off is the one excluded topic");
    assert.equal(body.includeCore, false);
    assert.equal(body.features.length, (await selectedIds(page)).length, "and nothing is added behind the person's back");

    // Next, then Build: the same list goes out.
    await page.click("#lb-pane-3 .lb-nav-next");
    await page.waitForSelector("#lb-pane-4", { state: "visible" });
    await page.click("#lb-pane-4 .lb-nav-next");
    await page.waitForSelector("#lb-pane-5", { state: "visible" });
    await page.waitForSelector("#lb-preview .lb-outline-group");
    await page.evaluate(() => {
      document.getElementById("lb-use-learn").checked = false;
      document.getElementById("lb-use-llm").checked = false;
    });
    await page.click("#lb-generate-btn");
    await page.waitForFunction(() => !document.getElementById("lb-generate-btn").disabled);
    assert.equal(sent.length, 1);
    assert.deepEqual([...sent[0].features].sort(), [...body.features].sort(), "Build sends the same topics");
    assert.deepEqual(sent[0].excluded, body.excluded);
  } finally {
    await context.close();
  }
});
