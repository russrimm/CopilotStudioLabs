/**
 * The product groups of Step 1 as a person uses them, in a headless Chromium against a throwaway portal (throwaway storage, Microsoft
 * Learn off, nothing leaves this computer). What it keeps:
 *
 *  - every group is collapsed on first load, a heading with one button (aria-expanded, aria-controls) that shows the name and the count;
 *  - the button opens and closes a group by mouse, Enter, and Space, shows a focus mark, turns its chevron, and respects reduced motion;
 *  - a collapsed header says how many of its products are chosen, and a chosen product stays listed by name above the groups;
 *  - the filter opens the groups that match and gives the person's own open and closed groups back when it is cleared;
 *  - Expand all and Collapse all open and close every group;
 *  - the open and closed groups survive Back and Next, and a topic search or a resumed draft opens the group of the product it chooses;
 *  - nothing sticks out of the page from 1440 to 360 pixels wide, collapsed or expanded, in the light and dark themes.
 *
 * CI runs this file in the browser job because it names the "playwright" package (see docs/ci.md). It skips itself when Playwright or a
 * Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const cleanups = [];
const ctx = {};

const GROUPS = ["Agents and Copilot", "Power Platform", "Microsoft 365 and SharePoint", "Azure AI and Foundry", "Dynamics 365", "Data and security"];
const WIDTHS = [1440, 1024, 768, 480, 360];

before(async () => {
  const tmp = makeTmp(cleanups);
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skipReason = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  const { base } = await startPortal({
    storageRoot: join(tmp("product-groups-storage-"), "storage"),
    tmp,
    cleanups,
    env: {
      LAB_BUILDER_USER_PRODUCTS: join(tmp("product-groups-products-"), "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(tmp("product-groups-topics-"), "user-topics.json"),
      LAB_BUILDER_LEARN: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LAB_BUILDER_TOPIC_SEARCH_RATE_MAX: "100000",
    },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

const api = async (path, init) => (await fetch(`${ctx.base}${path}`, init)).json();

async function openStep(t, { width = 1280, height = 900, theme = "light", reducedMotion = "no-preference" } = {}) {
  if (ctx.skipReason) return t.skip(ctx.skipReason) && null;
  const context = await ctx.browser.newContext({ viewport: { width, height }, reducedMotion });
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
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  return { context, page, errors };
}

const toggle = (page, name) => page.locator(`#lb-product-options .lb-pgroup-toggle:has-text("${name} (")`);
const expandedStates = (page) => page.$$eval("#lb-product-options .lb-pgroup-toggle", (buttons) => buttons.map((b) => b.getAttribute("aria-expanded")));
const visibleBoxes = (page) => page.locator("#lb-product-options input[type=checkbox]:visible").count();
const headerTexts = (page) => page.$$eval("#lb-product-options .lb-pgroup-title", (els) => els.map((el) => el.textContent.replace(/\s+/g, " ").trim()));

test("every product group is collapsed on first load: a heading with a button that has aria-expanded, aria-controls, the name, and the count", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    assert.deepEqual(await headerTexts(page), GROUPS.map((name, index) => `${name} (${[5, 3, 2, 8, 3, 4][index]})`));
    assert.deepEqual(await expandedStates(page), Array(6).fill("false"));
    assert.equal(await visibleBoxes(page), 0, "no card can be seen or reached on arrival");
    assert.equal(await page.locator("#lb-product-options input[type=checkbox]").count(), 25, "every card is still there, folded away");
    assert.equal(await page.locator("#lb-product-options").getByRole("heading", { level: 4 }).count(), 6, "each group is a heading");
    const button = page.getByRole("button", { name: "Agents and Copilot (5)" });
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    const panelId = await button.getAttribute("aria-controls");
    assert.ok(panelId && (await page.locator(`#${panelId}`).count()) === 1, "aria-controls names an element on the page");
    assert.equal(await page.locator(`#${panelId}`).isHidden(), true);
    assert.equal((await page.textContent("#lb-product-count")).trim(), "None selected yet.");
    assert.equal(await page.locator("#lb-product-chosen").isHidden(), true);
    assert.equal(await page.getByRole("button", { name: "Expand all" }).isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "Collapse all" }).isVisible(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a group opens and closes by mouse, Enter, and Space; the button keeps the focus, shows a focus mark, and its chevron turns", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const button = toggle(page, "Agents and Copilot");
    const chevron = button.locator(".lb-pgroup-chevron");
    const turn = () => chevron.evaluate((el) => getComputedStyle(el).transform);
    const folded = await turn();

    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await visibleBoxes(page), 5, "the five cards of the group are on screen");
    assert.deepEqual(await expandedStates(page), ["true", ...Array(5).fill("false")], "the other groups stay closed");
    await page.waitForTimeout(300);
    assert.notEqual(await turn(), folded, "the chevron turns");
    assert.match(await page.locator('#lb-product-options label:has(input[value="copilot-studio"])').innerText(), /Microsoft Copilot Studio/);

    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    assert.equal(await visibleBoxes(page), 0);

    // The keyboard: Tab reaches the button, Enter opens it, Space closes it, and the focus stays on it with a visible mark.
    await page.focus("#lb-product-filter");
    for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement?.hasAttribute("data-pg-toggle"))); i += 1) await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "Agents and Copilot (5)", "the first group button is reached by Tab");
    const ring = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
    });
    assert.ok(ring.style !== "none" && ring.width >= 2, "the focused group button has a visible focus mark");
    await page.keyboard.press("Enter");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-pg-toggle")), true, "the focus stays on the button");
    await page.keyboard.press("Space");
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    await page.keyboard.press("Space");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), "Agents and Copilot (5)", "still the same button after the changes");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a person who prefers reduced motion gets no transition on the chevron, and the state still changes", async (t) => {
  const opened = await openStep(t, { reducedMotion: "reduce" });
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const button = toggle(page, "Power Platform");
    assert.equal(await button.locator(".lb-pgroup-chevron").evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)), 0);
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await visibleBoxes(page), 3);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a collapsed header counts the chosen products and a chosen product stays listed by name, even with its group closed", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toggle(page, "Agents and Copilot").click();
    await page.click('#lb-product-options label:has(input[value="copilot-studio"])');
    await page.click('#lb-product-options label:has(input[value="m365-copilot-agent-builder"])');
    assert.equal((await page.textContent("#lb-product-count")).trim(), "2 products selected.");

    await toggle(page, "Agents and Copilot").click();
    assert.equal(await visibleBoxes(page), 0, "the group is closed");
    assert.equal((await headerTexts(page))[0], "Agents and Copilot (5) - 2 selected", "the collapsed header says how many are chosen");
    assert.equal((await headerTexts(page))[1], "Power Platform (3)");
    assert.equal((await page.textContent("#lb-product-count")).trim(), "2 products selected.");
    const listed = await page.$$eval("#lb-product-chosen .lb-product-chosen-item", (els) => els.map((el) => el.textContent.trim()));
    assert.deepEqual(listed, ["Microsoft Copilot Studio", "Agent Builder and declarative agents for Microsoft 365 Copilot"]);
    assert.equal(await page.locator("#lb-product-chosen").isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "Agents and Copilot (5) - 2 selected" }).count(), 1, "a screen reader hears the count in the button's name");

    await toggle(page, "Agents and Copilot").click();
    assert.equal(await page.locator('#lb-product-options input[value="copilot-studio"]').isChecked(), true, "opening it again shows the product still chosen");

    // Unchoosing the last one in that group drops the count from the header.
    await page.click('#lb-product-options label:has(input[value="copilot-studio"])');
    await page.click('#lb-product-options label:has(input[value="m365-copilot-agent-builder"])');
    assert.equal((await headerTexts(page))[0], "Agents and Copilot (5)");
    assert.equal(await page.locator("#lb-product-chosen").isHidden(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the filter opens the groups that match and shows only the matches; clearing it gives back the groups the person had open", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toggle(page, "Azure AI and Foundry").click();
    await page.fill("#lb-product-filter", "dynamics");
    assert.deepEqual(await headerTexts(page), ["Dynamics 365 (3)"], "a group with no match is not shown");
    assert.deepEqual(await expandedStates(page), ["true"], "the group with matches is open");
    assert.equal(await visibleBoxes(page), 3, "and shows only the matching cards");
    assert.equal((await page.textContent("#lb-product-filter-status")).trim(), "3 of 25 products shown.");

    await page.keyboard.press("Escape");
    assert.equal(await page.inputValue("#lb-product-filter"), "");
    assert.deepEqual(await headerTexts(page), GROUPS.map((name, index) => `${name} (${[5, 3, 2, 8, 3, 4][index]})`));
    assert.deepEqual(await expandedStates(page), ["false", "false", "false", "true", "false", "false"], "the person's own open group is back, and the one the filter opened is closed again");
    assert.equal(await visibleBoxes(page), 8);

    // A filter with no match says so, and a chosen product is still listed.
    await page.click('#lb-product-options label:has(input[value="ai-foundry"])');
    await page.fill("#lb-product-filter", "zzz nothing");
    assert.match(await page.textContent("#lb-product-options"), /No product matches "zzz nothing"/);
    assert.equal(await page.locator("#lb-product-chosen .lb-product-chosen-item").count(), 1, "the chosen product stays listed while the filter hides every group");
    await page.fill("#lb-product-filter", "");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("Expand all opens every group and Collapse all closes every group, and each says so", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await page.getByRole("button", { name: "Expand all" }).click();
    assert.deepEqual(await expandedStates(page), Array(6).fill("true"));
    assert.equal(await visibleBoxes(page), 25, "every card can be reached");
    assert.equal((await page.textContent("#lb-pgroups-status")).trim(), "All 6 product groups are expanded.");

    await page.getByRole("button", { name: "Collapse all" }).click();
    assert.deepEqual(await expandedStates(page), Array(6).fill("false"));
    assert.equal(await visibleBoxes(page), 0);
    assert.equal((await page.textContent("#lb-pgroups-status")).trim(), "All 6 product groups are collapsed.");

    // Collapse all never hides a choice: the count, the header, and the list by name all remain.
    await page.getByRole("button", { name: "Expand all" }).click();
    await page.click('#lb-product-options label:has(input[value="sharepoint-ai"])');
    await page.getByRole("button", { name: "Collapse all" }).click();
    assert.equal((await headerTexts(page))[2], "Microsoft 365 and SharePoint (2) - 1 selected");
    assert.deepEqual(await page.$$eval("#lb-product-chosen .lb-product-chosen-item", (els) => els.map((el) => el.textContent.trim())), ["SharePoint AI features"]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the open and closed groups survive Back and Next between the wizard steps", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toggle(page, "Power Platform").click();
    await page.click('#lb-product-options label:has(input[value="power-platform-ai-hub"])');
    await toggle(page, "Dynamics 365").click();
    await toggle(page, "Dynamics 365").click();

    await page.click("#lb-pane-1 [data-lb-step-footer] .lb-nav-next");
    await page.waitForSelector("#lb-pane-2", { state: "visible" });
    await page.click("#lb-pane-2 [data-lb-step-footer] .lb-nav-back");
    await page.waitForSelector("#lb-pane-1", { state: "visible" });

    assert.deepEqual(await expandedStates(page), ["false", "true", "false", "false", "false", "false"], "only the group the person opened is open");
    assert.equal(await page.locator('#lb-product-options input[value="power-platform-ai-hub"]').isChecked(), true);
    assert.equal((await headerTexts(page))[1], "Power Platform (3) - 1 selected");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("choosing a topic in the search opens the group of its product, so the ticked card is in view", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const features = (await api("/api/lab-builder/features")).categories.flatMap((category) => category.features);
    const feature = features.find((f) => (f.product || "copilot-studio") === "copilot-studio" && f.level === 200 && f.harness?.length === 1 && f.name.split(/\s+/).length >= 2 && f.name.length > 14);
    assert.ok(feature, "the catalog has a level 200 Copilot Studio topic with one harness");
    assert.deepEqual(await expandedStates(page), Array(6).fill("false"));

    await page.fill("#lb-tsearch-input", feature.name);
    const use = page.locator(`[data-ts-use="${feature.id}"]`);
    await use.waitFor({ timeout: 15000 });
    await use.click();
    await page.waitForFunction(() => document.getElementById("lb-tsearch-notice").textContent.includes("Selected Microsoft Copilot Studio"));

    assert.deepEqual(await expandedStates(page), ["true", "false", "false", "false", "false", "false"], "the group of the chosen product opened, and no other");
    assert.equal(await page.locator('#lb-product-options input[value="copilot-studio"]').isVisible(), true);
    assert.equal(await page.locator('#lb-product-options input[value="copilot-studio"]').isChecked(), true);
    assert.equal((await headerTexts(page))[0], "Agents and Copilot (5) - 1 selected");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a resumed draft opens the group of every product it chooses and leaves the others closed; a page without a draft starts collapsed", async (t) => {
  const opened = await openStep(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toggle(page, "Power Platform").click();
    await page.click('#lb-product-options label:has(input[value="power-platform-ai-hub"])');
    await toggle(page, "Azure AI and Foundry").click();
    await page.click('#lb-product-options label:has(input[value="ai-foundry"])');
    await page.click("#lb-save-draft");
    await page.fill("#lb-draft-name", "Collapsed groups draft");
    await page.click("#lb-draft-name-save");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("lb-draft-status").textContent));

    // A fresh page: collapsed, nothing chosen, until the draft is resumed.
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25);
    assert.deepEqual(await expandedStates(page), Array(6).fill("false"));
    assert.equal((await page.textContent("#lb-product-count")).trim(), "None selected yet.");

    const drafts = await page.evaluate(async () => (await fetch("/api/lab-builder/drafts")).json());
    assert.equal(drafts.drafts.length, 1);
    await page.evaluate((id) => lbDraftResume(id, { confirmed: true }), drafts.drafts[0].id);
    await page.waitForFunction(() => labBuilder.selectedProducts.size === 2);
    assert.deepEqual(await expandedStates(page), ["false", "true", "false", "true", "false", "false"], "a restored choice is never folded away; the groups it does not touch stay closed");
    assert.deepEqual((await headerTexts(page)).filter((text) => /selected/.test(text)), ["Power Platform (3) - 1 selected", "Azure AI and Foundry (8) - 1 selected"]);
    assert.equal(await page.locator('#lb-product-options input[value="ai-foundry"]').isChecked(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const theme of ["light", "dark"]) {
  test(`the groups stay inside the page from 1440 to 360 wide, collapsed and expanded, with a tap-sized focusable button each (${theme})`, async (t) => {
    const opened = await openStep(t, { width: WIDTHS[0], theme });
    if (!opened) return;
    const { context, page, errors } = opened;
    const measure = () =>
      page.evaluate(() => {
        const box = (el) => {
          const b = el.getBoundingClientRect();
          return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, height: b.height };
        };
        const pane = box(document.getElementById("lb-pane-1"));
        return {
          theme: document.documentElement.getAttribute("data-theme"),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          pane,
          buttons: [...document.querySelectorAll("#lb-product-options .lb-pgroup-toggle")].map(box),
          cards: [...document.querySelectorAll("#lb-product-options .lb-pcard")].filter((el) => el.offsetParent).map(box),
          tools: ["lb-pgroups-expand-all", "lb-pgroups-collapse-all"].map((id) => box(document.getElementById(id))),
        };
      });
    const inside = (part, whole) => part.left >= whole.left - 1 && part.right <= whole.right + 1;
    const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    try {
      for (const state of ["collapsed", "expanded"]) {
        if (state === "expanded") await page.getByRole("button", { name: "Expand all" }).click();
        for (const width of WIDTHS) {
          const where = `${theme}, ${state}, ${width}px`;
          await page.setViewportSize({ width, height: 900 });
          const step = await measure();
          assert.equal(step.theme, theme, `${where}: the theme is applied`);
          assert.ok(step.overflow <= 0, `${where}: the page is ${step.overflow}px wider than the window`);
          assert.equal(step.buttons.length, 6, `${where}: a button for every group`);
          step.buttons.forEach((button, index) => {
            assert.ok(inside(button, step.pane), `${where}: group button ${index} sticks out of the step`);
            assert.ok(button.height >= 40, `${where}: group button ${index} is ${button.height}px tall, too small to tap`);
          });
          assert.equal(step.cards.length, state === "expanded" ? 25 : 0, `${where}: the cards that are on screen`);
          step.cards.forEach((card, index) => assert.ok(inside(card, step.pane), `${where}: card ${index} sticks out of the step`));
          assert.ok(!intersects(step.tools[0], step.tools[1]), `${where}: Expand all and Collapse all overlap`);
          step.tools.forEach((tool) => assert.ok(inside(tool, step.pane), `${where}: a button sticks out of the step`));
        }
        await page.setViewportSize({ width: WIDTHS[0], height: 900 });
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}
