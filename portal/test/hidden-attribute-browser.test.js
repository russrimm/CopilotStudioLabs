/**
 * Everything the app marks `hidden` is really hidden, in a real browser (headless Chromium, a throwaway profile, a throwaway port,
 * synthetic data only).
 *
 * The bug class: a script or a page sets the `hidden` attribute, but the element's own CSS sets `display` (flex, inline-flex,
 * grid, block...), and an author rule beats the browser's built-in `[hidden] { display: none }`. The element stays on screen. The
 * "Final page reached" badge showed on every page that way, and so did the Use Case Builder's filter bar and its "Polish
 * wording with AI" check box before any results existed. The fix for each is a `.thing[hidden] { display: none; }` rule; this
 * file catches the whole class: it loads every page the app generates or serves, in the states a person can reach, finds every
 * element that has the `hidden` attribute, and checks that its computed display is `none`.
 *
 * Pages covered: the standalone lab page (paged, Show all pages, quiz blocks checked and reset), the Instructor guide, the
 * Administrator setup guide and the Prerequisites checklist (each role in the filter), the feature tour site (every filter
 * result), and the portal itself (every tab, the Lab Builder steps, and a generated lab open in the paged preview).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

import { generateLab } from "../lib/lab-builder/generator.js";
import { renderStandaloneLabHtml } from "../lib/lab-builder/html-lab.js";
import { renderLabMarkdown, sanitizeLabHtml } from "../lib/markdown.js";
import { renderGeneratedLabAdminGuide, renderGeneratedLabFacilitatorHtml, renderGeneratedLabPrerequisites } from "../lib/exporter.js";
import { DEFAULTS, generate, readJson, writeSite } from "../../tools/feature-tour/lib/build.mjs";
import { buildSampleLab, launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = { counts: new Map() };

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png" };

/** A throwaway static server for a folder of generated pages. */
function serveFolder(folder) {
  const root = resolve(folder);
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = resolve(root, `.${path.endsWith("/") ? `${path}index.html` : path}`);
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    let body;
    try {
      body = readFileSync(file);
    } catch {
      return res.writeHead(404).end();
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
  });
  return new Promise((resolveStart) => {
    server.listen(0, "127.0.0.1", () => {
      cleanups.push(() => new Promise((done) => server.close(done)));
      resolveStart(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

before(async () => {
  const launched = await launchChromium(cleanups);
  ctx.browser = launched.browser;
  ctx.skip = launched.skip;
  if (!ctx.browser) return;

  const storageRoot = join(tmp("hidden-attr-storage-"), "storage");
  const generatedRoot = join(storageRoot, "generated-labs");
  ctx.labId = await buildSampleLab(generatedRoot);
  // A second lab with the knowledge checks the lesson steps carry at level 200, so the page has quiz answers that start hidden.
  const quizLab = await generateLab(
    { industry: "healthcare", roles: ["it-admin"], harness: "standard", level: 200, features: ["create-agent", "adaptive-cards"], includeKnowledgeCheck: true },
    { outputRoot: generatedRoot, useLearnMcp: false, useLlm: false },
  );

  ctx.quizLabId = quizLab.labId;
  const pages = tmp("hidden-attr-pages-");
  const write = (name, text) => writeFileSync(join(pages, name), text, "utf8");
  // The standalone page from the lab's own Markdown, the way the lab-layout test renders it (the learner export may drop the checks).
  write("lab.html", renderStandaloneLabHtml(readFileSync(join(quizLab.outputDir, "index.md"), "utf8"), { title: quizLab.manifest.title, labId: quizLab.slug, renderMarkdown: renderLabMarkdown }));
  write("facilitator.html", renderGeneratedLabFacilitatorHtml(generatedRoot, ctx.labId).html);
  write("admin-guide.html", renderGeneratedLabAdminGuide(generatedRoot, ctx.labId, "html").text);
  write("prerequisites.html", renderGeneratedLabPrerequisites(generatedRoot, ctx.labId, "html").text);

  // The feature tour site, built into a throwaway folder from the shipped catalog (no screenshots).
  const site = join(tmp("hidden-attr-tour-"), "site");
  const noScreenshots = tmp("hidden-attr-no-shots-");
  const built = generate({ catalog: readJson(DEFAULTS.catalog), overlay: readJson(DEFAULTS.overlay), screenshotsDir: noScreenshots });
  writeSite(built, { out: site, assetsDir: DEFAULTS.assetsDir, screenshotsDir: noScreenshots });

  ctx.pagesBase = await serveFolder(pages);
  ctx.tourBase = await serveFolder(site);
  ctx.portal = await startPortal({ storageRoot, tmp, cleanups });
});

after(async () => {
  await runCleanups(cleanups);
});

/** Every `[hidden]` element in the page that is still displayed. */
const readHidden = (page) =>
  page.evaluate(() => {
    const describe = (el) => {
      const id = el.id ? `#${el.id}` : "";
      const classes = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
      return `${el.tagName.toLowerCase()}${id}${classes}`;
    };
    const marked = [...document.querySelectorAll("[hidden]")].filter((el) => el.getAttribute("hidden") !== "until-found");
    return { total: marked.length, shown: marked.filter((el) => getComputedStyle(el).display !== "none").map((el) => `${describe(el)} (display: ${getComputedStyle(el).display})`) };
  });

async function assertAllHidden(page, where) {
  const { total, shown } = await readHidden(page);
  ctx.counts.set(where, total);
  assert.deepEqual(shown, [], `${where}: every element with the hidden attribute is really hidden (${total} checked)`);
}

/** A quiz answer must not show before the question is checked: each one is marked hidden and computes to display none. */
async function assertQuizAnswersHidden(page, where) {
  const answers = await page.evaluate(() => [...document.querySelectorAll("[data-quiz-explanation]")].map((el) => ({ marked: el.hasAttribute("hidden"), display: getComputedStyle(el).display })));
  assert.ok(answers.length >= 2, `${where}: the lab has quiz answers to check (${answers.length})`);
  assert.deepEqual(answers.filter((answer) => !answer.marked || answer.display !== "none"), [], `${where}: no quiz answer shows before the question is checked`);
}

async function openPage(width = 1440) {
  const context = await ctx.browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return { context, page, errors };
}

test("the lab sanitizer keeps the hidden attribute on a quiz answer (an empty hidden was dropped by sanitize-html 2.18, so the answer showed at once)", () => {
  const html = sanitizeLabHtml('<div class="lab-quiz-explanation" data-quiz-explanation hidden><p><strong>Correct answer: B.</strong></p></div>');
  assert.match(html, /<div class="lab-quiz-explanation" data-quiz-explanation hidden(="")?>/);
});

test("the standalone lab page: paged, on the last page, Show all pages, and quiz blocks checked and reset", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openPage();
  try {
    await page.goto(`${ctx.pagesBase}/lab.html`);
    await assertAllHidden(page, "lab page 1");
    await assertQuizAnswersHidden(page, "lab page");
    assert.ok(ctx.counts.get("lab page 1") >= 3, `the lab page has hidden elements to check: the badge and the quiz answers (${ctx.counts.get("lab page 1")})`);
    const last = (await page.locator("#lab-page-select option").count()) - 1;
    await page.selectOption("#lab-page-select", String(last));
    await assertAllHidden(page, "lab last page");
    await page.locator("#lab-view-all-btn").click();
    await assertAllHidden(page, "lab show all pages");
    await page.locator("#lab-view-all-btn").click();
    await page.evaluate(() => document.querySelectorAll("[data-quiz-check-all]").forEach((button) => button.click()));
    await assertAllHidden(page, "lab after Check quiz");
    await page.evaluate(() => document.querySelectorAll("[data-quiz-reset]").forEach((button) => button.click()));
    await assertAllHidden(page, "lab after Reset quiz");
    await assertQuizAnswersHidden(page, "lab page after Reset quiz");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the instructor guide, the administrator setup guide and the prerequisites checklist", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openPage();
  try {
    await page.goto(`${ctx.pagesBase}/facilitator.html`);
    await assertAllHidden(page, "instructor guide");
    for (const name of ["admin-guide", "prerequisites"]) {
      await page.goto(`${ctx.pagesBase}/${name}.html`);
      await assertAllHidden(page, `${name} at load`);
      const roles = await page.locator("#role-filter option").evaluateAll((options) => options.map((option) => option.value));
      assert.ok(roles.length >= 3, `${name}: the role filter lists roles`);
      for (const role of roles) {
        await page.selectOption("#role-filter", role);
        await assertAllHidden(page, `${name}, role ${role}`);
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the feature tour site: the overview with each filter result, a feature page, and the tour", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openPage();
  try {
    await page.goto(`${ctx.tourBase}/index.html`);
    await assertAllHidden(page, "feature tour overview");
    await page.fill("#f-q", "zzzz no feature matches this");
    await assertAllHidden(page, "feature tour, nothing matches");
    assert.ok(ctx.counts.get("feature tour, nothing matches") >= 2, "the no-results note and the emptied groups are marked hidden or shown");
    await page.fill("#f-q", "agent");
    await assertAllHidden(page, "feature tour, some cards match");
    assert.ok(ctx.counts.get("feature tour, some cards match") >= 1, "the cards that do not match are hidden");
    await page.fill("#f-q", "");
    await assertAllHidden(page, "feature tour, filter cleared");
    const feature = await page.locator(".card a").first().getAttribute("href");
    await page.goto(new URL(feature, `${ctx.tourBase}/index.html`).href);
    await assertAllHidden(page, "feature tour, a feature page");
    await page.goto(`${ctx.tourBase}/tour.html`);
    await assertAllHidden(page, "feature tour, the tour");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("the portal: every tab, the Lab Builder steps, the Use Case Builder, and a generated lab in the paged preview", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  for (const width of [1440, 390]) {
    for (const theme of ["light", "dark"]) {
      const { context, page } = await openPage(width);
      try {
        await page.goto(`${ctx.portal.base}/`);
        await expandAllProducts(page);
        await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
        const where = `portal ${theme} ${width}`;
        await assertAllHidden(page, `${where}, at load`);
        assert.ok(ctx.counts.get(`${where}, at load`) >= 20, "the portal page marks many elements hidden");

        const tabs = await page.evaluate(() => [...document.querySelectorAll("[data-tab]")].map((tab) => tab.dataset.tab));
        for (const tab of tabs) {
          await page.evaluate((name) => setActiveTab(name), tab);
          await page.waitForTimeout(150);
          await assertAllHidden(page, `${where}, tab ${tab}`);
        }

        await page.evaluate(() => setActiveTab("labbuilder"));
        await page.evaluate(() => document.querySelector("#lb-product-options input")?.click());
        for (const step of [2, 3, 4, 1]) {
          await page.evaluate((value) => lbGoToStep(value), step);
          await page.waitForTimeout(200);
          await assertAllHidden(page, `${where}, Lab Builder step ${step}`);
        }

        await page.evaluate(async (labId) => {
          await lbLoadGenerated();
          await lbOpenGenerated(labId);
        }, ctx.labId);
        await page.locator("#lb-result-preview .lab-pagination-bottom").waitFor({ timeout: 20000 });
        await assertAllHidden(page, `${where}, generated lab open`);
        await page.evaluate(() => {
          const select = document.querySelector("#lb-result-preview [data-lab-page-select]");
          select.value = String(select.options.length - 1);
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await assertAllHidden(page, `${where}, generated lab last page`);
        await page.evaluate(() => document.querySelector("#lb-result-preview [data-lab-view-all]").click());
        await assertAllHidden(page, `${where}, generated lab show all pages`);

        await page.evaluate(async (labId) => {
          await lbOpenGenerated(labId);
        }, ctx.quizLabId);
        await page.locator("#lb-result-preview .lab-quiz").first().waitFor({ state: "attached", timeout: 20000 });
        await assertAllHidden(page, `${where}, a lab with knowledge checks`);
        await assertQuizAnswersHidden(page, `${where}, a lab with knowledge checks`);

        await page.evaluate(async () => {
          await refreshLabs();
          await selectLab(labs[0].id);
        });
        await page.locator("#preview-area .lab-pagination-bottom").waitFor({ timeout: 20000 });
        await assertAllHidden(page, `${where}, labs-folder preview`);
      } finally {
        await context.close();
      }
    }
  }
});
