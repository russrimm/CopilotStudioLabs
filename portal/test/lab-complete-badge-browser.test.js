/**
 * The "Final page reached" badge, in a real browser (headless Chromium, a throwaway profile, a throwaway port, synthetic data only).
 *
 * The owner's report: the green "Final page reached" pill showed in the lower right corner of every page of the paged lab. The
 * page script set the `hidden` attribute correctly, but the badge's own class set `display: inline-flex`, which beats the
 * browser's built-in `[hidden] { display: none }`, so the attribute did nothing. These tests read the computed style and the
 * real box (never just the attribute) on both places the paged viewer exists:
 *   - the standalone lab page (portal/lib/lab-builder/html-lab.js), the downloaded or exported HTML, and
 *   - the portal's own preview (portal/public/app.js with the CSS in portal/public/index.html), for a lab in the labs folder
 *     (Preview tab) and for a lab the person just built (Lab Builder result).
 * They check page 1, a middle page, the last page, Previous, Show all pages and back, in the light and the dark theme at 1440,
 * 768 and 360 wide, and that the badge on the last page does not overflow or sit on top of the buttons beside it.
 * Two more tests remove the fix from the stylesheet and show the same check does see the old bug.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { renderStandaloneLabHtml } from "../lib/lab-builder/html-lab.js";
import { buildSampleLab, launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const WIDTHS = [1440, 768, 360];
const THEMES = ["light", "dark"];
const SECTIONS = ["Overview", "Scenario", "Prerequisites", "Step-by-Step", "Validation", "Recap"];
const FIX_RULE = /\.lab-complete-badge\[hidden\]\s*\{\s*display:\s*none;\s*\}/;
const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = {};

const sectionsMarkdown = (titles) =>
  `# Contoso Sample Lab\n\n${titles.map((title) => `## ${title}\n\nText for the ${title} page.\n\n- First point.\n- Second point.\n`).join("\n")}`;

/** The same walk for each viewer: where the badge and the page controls are. `scope` limits the portal's selectors to one preview. */
const standalone = {
  name: "standalone lab page",
  realClicks: true,
  badge: "#lab-complete-badge",
  next: "#lab-next-btn",
  prev: "#lab-prev-btn",
  select: "#lab-page-select",
  viewAll: "#lab-view-all-btn",
  status: "#lab-bottom-status",
  nav: ".lab-pagination-bottom",
};
const portalViewer = (name, scope) => ({
  name,
  badge: `${scope} [data-lab-complete]`,
  next: `${scope} [data-lab-bottom-next]`,
  prev: `${scope} [data-lab-bottom-prev]`,
  select: `${scope} [data-lab-page-select]`,
  viewAll: `${scope} [data-lab-view-all]`,
  status: `${scope} [data-lab-bottom-status]`,
  nav: `${scope} .lab-pagination-bottom`,
});

before(async () => {
  const launched = await launchChromium(cleanups);
  ctx.browser = launched.browser;
  ctx.skip = launched.skip;
  if (!ctx.browser) return;

  const dir = tmp("lab-badge-");
  const html = renderStandaloneLabHtml(sectionsMarkdown(SECTIONS), { title: "Contoso Sample Lab", labId: "contoso-sample-lab" });
  ctx.standaloneHtml = html;
  ctx.standaloneUrl = writePage(dir, "paged.html", html);
  ctx.oldStandaloneUrl = writePage(dir, "paged-without-fix.html", html.replace(FIX_RULE, ""));
  ctx.removedFix = html !== html.replace(FIX_RULE, "");
  ctx.singleUrl = writePage(dir, "single.html", renderStandaloneLabHtml(sectionsMarkdown(["Overview"]), { title: "One page", labId: "one-page" }));

  const storageRoot = join(tmp("lab-badge-storage-"), "storage");
  ctx.labId = await buildSampleLab(join(storageRoot, "generated-labs"));
  ctx.portal = await startPortal({ storageRoot, tmp, cleanups });
});

after(async () => {
  await runCleanups(cleanups);
});

function writePage(dir, name, html) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, html, "utf8");
  return pathToFileURL(file).href;
}

async function newPage(width, theme) {
  const context = await ctx.browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript(() => {
    // Show every state at once: no transition or animation to wait for.
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }";
      document.head.appendChild(style);
    });
  });
  return { context, page, errors };
}

const setTheme = (page, theme) => page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);

/** What the person sees of the badge: the computed style and the real box, not the attribute. */
const readBadge = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return { hiddenAttribute: el.hidden, display: style.display, visibility: style.visibility, checkVisibility: el.checkVisibility(), width: box.width, height: box.height, text: el.textContent.trim() };
  }, selector);
const isShown = (reading) => Boolean(reading) && reading.display !== "none" && reading.visibility === "visible" && reading.checkVisibility && reading.width > 0 && reading.height > 0;

async function assertBadge(page, viewer, expectShown, where) {
  const reading = await readBadge(page, viewer.badge);
  assert.ok(reading, `${where}: the badge element exists`);
  assert.equal(isShown(reading), expectShown, `${where}: the badge ${expectShown ? "shows" : "is not visible"} (display ${reading.display}, ${reading.width}x${reading.height}, hidden attribute ${reading.hiddenAttribute})`);
  if (expectShown) assert.equal(reading.text, "Final page reached", `${where}: the badge text`);
}

const pageNumbers = async (page, viewer) => {
  const text = (await page.locator(viewer.status).textContent()).trim();
  const match = /Page (\d+) of (\d+)/.exec(text);
  return match ? { current: Number(match[1]), total: Number(match[2]), text } : { current: 0, total: 0, text };
};

/** The badge on the last page must stay inside its bar and the screen, beside the other controls, never on top of them. */
async function assertBadgeLayout(page, viewer, where, overflowAtStart) {
  const layout = await page.evaluate(({ badgeSelector, navSelector }) => {
    const badge = document.querySelector(badgeSelector).getBoundingClientRect();
    const nav = document.querySelector(navSelector);
    const bar = nav.getBoundingClientRect();
    const others = [...nav.children]
      .filter((child) => !child.matches(badgeSelector))
      .map((child) => ({ style: getComputedStyle(child), box: child.getBoundingClientRect() }))
      .filter((child) => child.style.display !== "none" && child.box.width > 0 && child.box.height > 0);
    const overlaps = others.some(({ box }) => badge.left < box.right - 0.5 && badge.right > box.left + 0.5 && badge.top < box.bottom - 0.5 && badge.bottom > box.top + 0.5);
    // The portal's Preview tab keeps a fixed-width contents list beside the lab, so on a phone the lab is a sliver and even the
    // Previous button hangs out of the bar. That is the page's own layout, not the badge's; there the badge is only held to adding
    // no sideways scrolling.
    const cramped = others.some(({ box }) => box.left < bar.left - 0.5 || box.right > bar.right + 0.5);
    const root = document.documentElement;
    return {
      cramped,
      insideBar: badge.left >= bar.left - 0.5 && badge.right <= bar.right + 0.5 && badge.top >= bar.top - 0.5 && badge.bottom <= bar.bottom + 0.5,
      insideScreen: badge.left >= -0.5 && badge.right <= window.innerWidth + 0.5,
      overlaps,
      overflow: root.scrollWidth - root.clientWidth,
      neighbors: others.length,
    };
  }, { badgeSelector: viewer.badge, navSelector: viewer.nav });
  assert.ok(layout.neighbors >= 2, `${where}: the Previous button and the page status are beside the badge`);
  assert.ok(layout.overflow <= overflowAtStart, `${where}: the badge adds no sideways scrolling (${layout.overflow}px, ${overflowAtStart}px on page 1)`);
  if (layout.cramped) {
    assert.ok(viewer.mayBeCramped, `${where}: the page controls fit in their bar`);
    return;
  }
  assert.ok(layout.insideBar, `${where}: the badge stays inside the bottom bar`);
  assert.ok(layout.insideScreen, `${where}: the badge stays on the screen`);
  assert.ok(!layout.overlaps, `${where}: the badge does not sit on top of another control`);
}

const overflowNow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * A press of one of the page controls. The standalone page gets real mouse clicks. In the portal the click is the element's own
 * click, because a lab page with a long line of code can make the portal's column wider than the window and push the bar out of
 * reach (a separate layout matter); this test is about what the badge does after each press.
 */
const press = (page, viewer, selector) => (viewer.realClicks ? page.locator(selector).click() : page.locator(selector).evaluate((el) => el.click()));

/** Page 1, a middle page, the last page, Previous, Show all pages and back: the badge shows on the last page only. */
async function walkThroughPages(page, viewer, label) {
  let numbers = await pageNumbers(page, viewer);
  assert.equal(numbers.current, 1, `${label}: starts on page 1`);
  assert.ok(numbers.total >= 4, `${label}: the lab has several pages (${numbers.text})`);
  const last = numbers.total;
  const overflowAtStart = await overflowNow(page);
  await assertBadge(page, viewer, false, `${label}: page 1 of ${last}`);

  // A middle page, reached from the list of pages.
  await page.selectOption(viewer.select, "2");
  numbers = await pageNumbers(page, viewer);
  assert.equal(numbers.current, 3, `${label}: the list jumps to page 3`);
  await assertBadge(page, viewer, false, `${label}: page 3 of ${last}`);

  // Next, page by page, up to the one before the last: never shown on the way.
  while ((await pageNumbers(page, viewer)).current < last - 1) {
    await press(page, viewer, viewer.next);
    const now = await pageNumbers(page, viewer);
    if (now.current < last) await assertBadge(page, viewer, false, `${label}: page ${now.current} of ${last}`);
  }
  assert.equal((await pageNumbers(page, viewer)).current, last - 1, `${label}: on the page before the last`);

  // The last page: shown, and the Next button is gone.
  await press(page, viewer, viewer.next);
  assert.equal((await pageNumbers(page, viewer)).current, last, `${label}: on the last page`);
  await assertBadge(page, viewer, true, `${label}: page ${last} of ${last}`);
  const nextDisplay = await page.locator(viewer.next).evaluate((el) => getComputedStyle(el).display);
  assert.equal(nextDisplay, "none", `${label}: no Next button on the last page`);
  await assertBadgeLayout(page, viewer, `${label}: last page`, overflowAtStart);

  // Previous hides it again.
  await press(page, viewer, viewer.prev);
  assert.equal((await pageNumbers(page, viewer)).current, last - 1, `${label}: Previous goes back one page`);
  await assertBadge(page, viewer, false, `${label}: after Previous`);

  // The list jumps straight to the last page.
  await page.selectOption(viewer.select, String(last - 1));
  await assertBadge(page, viewer, true, `${label}: the list jumped to the last page`);

  // Show all pages hides it; going back to the paged view on the last page shows it again.
  await press(page, viewer, viewer.viewAll);
  assert.equal((await page.locator(viewer.viewAll).textContent()).trim(), "Paged view", `${label}: the toggle now offers the paged view`);
  await assertBadge(page, viewer, false, `${label}: Show all pages`);
  await press(page, viewer, viewer.viewAll);
  assert.equal((await pageNumbers(page, viewer)).current, last, `${label}: the paged view returns to the last page`);
  await assertBadge(page, viewer, true, `${label}: paged view on the last page`);

  // From the first page, Show all pages and back keeps it hidden.
  await page.selectOption(viewer.select, "0");
  await assertBadge(page, viewer, false, `${label}: back on page 1`);
  await press(page, viewer, viewer.viewAll);
  await assertBadge(page, viewer, false, `${label}: Show all pages from page 1`);
  await press(page, viewer, viewer.viewAll);
  await assertBadge(page, viewer, false, `${label}: paged view on page 1`);
}

const backgroundBrightness = (page) =>
  page.evaluate(() => {
    const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g).map(Number);
    return (r + g + b) / 3;
  });

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`standalone lab page, ${theme} theme, ${width} wide: the badge shows on the last page only`, async (t) => {
      if (!ctx.browser) return t.skip(ctx.skip);
      const { context, page, errors } = await newPage(width, theme);
      try {
        await page.goto(ctx.standaloneUrl);
        await setTheme(page, theme);
        const brightness = await backgroundBrightness(page);
        assert.ok(theme === "dark" ? brightness < 90 : brightness > 200, `the ${theme} theme is applied (page brightness ${brightness})`);
        assert.equal(await page.locator(".lab-page").count(), SECTIONS.length, "the sample lab has six pages");
        await walkThroughPages(page, standalone, `standalone ${theme} ${width}`);
        assert.deepEqual(errors, [], "no script error on the page");
      } finally {
        await context.close();
      }
    });
  }
}

test("a lab with one page has no page controls, so the badge is not shown (there is no page to reach)", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  for (const theme of THEMES) {
    const { context, page } = await newPage(1440, theme);
    try {
      await page.goto(ctx.singleUrl);
      await setTheme(page, theme);
      assert.equal(await page.locator(".lab-page").count(), 1);
      await assertBadge(page, standalone, false, `one-page lab, ${theme}`);
      for (const nav of [".lab-pagination-top", ".lab-pagination-bottom"]) {
        assert.equal(await page.locator(nav).evaluate((el) => el.checkVisibility()), false, `one-page lab, ${theme}: ${nav} is not shown`);
      }
    } finally {
      await context.close();
    }
  }
});

test("without the fix in the stylesheet the same check sees the bug: the badge shows on page 1 of the standalone page", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page } = await newPage(1440, "dark");
  try {
    assert.ok(ctx.removedFix, "the standalone stylesheet carries the fix this test removes for the comparison");
    await page.goto(ctx.oldStandaloneUrl);
    const reading = await readBadge(page, standalone.badge);
    assert.equal(reading.hiddenAttribute, true, "the script and the markup did set the hidden attribute");
    assert.ok(isShown(reading), `the badge was shown anyway (display ${reading.display})`);
  } finally {
    await context.close();
  }
});

/** The portal page with the lab open in `host`, ready to walk through. */
async function openPortalPreview(page, kind) {
  await page.goto(`${ctx.portal.base}/`);
  await page.waitForFunction(() => typeof selectLab === "function" && typeof lbOpenGenerated === "function");
  if (kind === "labs") {
    await page.evaluate(async () => {
      await refreshLabs();
      await selectLab(labs[0].id);
    });
    await page.locator("#preview-area .lab-pagination-bottom").waitFor({ timeout: 20000 });
  } else {
    await page.evaluate(async (labId) => {
      await lbLoadGenerated();
      await lbOpenGenerated(labId);
    }, ctx.labId);
    await page.locator("#lb-result-preview .lab-pagination-bottom").waitFor({ timeout: 20000 });
  }
}

const PORTAL_VIEWERS = {
  labs: { ...portalViewer("portal preview of a lab in the labs folder", "#preview-area"), mayBeCramped: true },
  generated: portalViewer("portal preview of a lab just built", "#lb-result-preview"),
};

for (const [kind, viewer] of Object.entries(PORTAL_VIEWERS)) {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`${viewer.name}, ${theme} theme, ${width} wide: the badge shows on the last page only`, async (t) => {
        if (!ctx.browser) return t.skip(ctx.skip);
        const { context, page, errors } = await newPage(width, theme);
        try {
          await openPortalPreview(page, kind);
          await setTheme(page, theme);
          const brightness = await backgroundBrightness(page);
          assert.ok(theme === "dark" ? brightness < 90 : brightness > 200, `the ${theme} theme is applied (page brightness ${brightness})`);
          await walkThroughPages(page, viewer, `${kind} ${theme} ${width}`);
          assert.deepEqual(errors, [], "no script error on the page");
        } finally {
          await context.close();
        }
      });
    }
  }
}

test("without the fix in the portal stylesheet the same check sees the bug: the badge shows on page 1 of the preview", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page } = await newPage(1440, "dark");
  try {
    let removed = false;
    await page.route(`${ctx.portal.base}/`, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      removed = FIX_RULE.test(body);
      await route.fulfill({ response, body: body.replace(FIX_RULE, "") });
    });
    await openPortalPreview(page, "labs");
    assert.ok(removed, "the portal stylesheet carries the fix this test removes for the comparison");
    const reading = await readBadge(page, PORTAL_VIEWERS.labs.badge);
    assert.equal(reading.hiddenAttribute, true, "the script did set the hidden attribute");
    assert.ok(isShown(reading), `the badge was shown anyway (display ${reading.display})`);
  } finally {
    await context.close();
  }
});
