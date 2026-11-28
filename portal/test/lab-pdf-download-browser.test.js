/**
 * The Lab Preview ("Labs") tab and its walkthrough PDF button, in the real portal and a real browser (headless Chromium, a
 * throwaway portal on a free port, throwaway storage and LOCALAPPDATA, synthetic data only).
 *
 * The portal runs with on-demand PDF building turned off and one made-ahead PDF in a throwaway folder, so the built-in labs are
 * in the two states a trainer can meet: lab 01 has a PDF (the button shows and downloads it) and lab 02 has none (the button is
 * gone and one plain sentence points to Print / Save PDF). Checked at 1440 and 360 wide, in the light and dark themes: no developer
 * text anywhere on the tab, no sideways scroll, and the sentence fits the screen. Set LAB_PDF_SHOTS_DIR to keep a screenshot of
 * every state. The tests skip themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = {};
const SHOTS = process.env.LAB_PDF_SHOTS_DIR ? resolve(process.env.LAB_PDF_SHOTS_DIR) : null;

const WITH_PDF = "01-intro-workshop";
const WITHOUT_PDF = "02-conversational-design-fundamentals";
const SENTENCE = "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser.";
const DEVELOPER_TEXT = /npm\s+run|npx\b|tools[\\/]|`|--lab=|dist[\\/]/i;
const PDF_BYTES = Buffer.from("%PDF-1.4\n% a PDF made ahead of time for the browser test\n%%EOF\n");

before(async () => {
  const launched = await launchChromium(cleanups);
  if (launched.skip) {
    ctx.skip = launched.skip;
    return;
  }
  ctx.browser = launched.browser;
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  const pdfRoot = tmp("lab-pdf-browser-pdfs-");
  const file = join(pdfRoot, `${WITH_PDF}-walkthrough.pdf`);
  writeFileSync(file, PDF_BYTES);
  const later = new Date(Date.now() + 3600 * 1000);
  utimesSync(file, later, later);

  const { base } = await startPortal({
    storageRoot: join(tmp("lab-pdf-browser-"), "storage"),
    tmp,
    cleanups,
    env: { PORTAL_LAB_PDF_DIR: pdfRoot, PORTAL_LAB_PDF_BUILD: "off", PORTAL_LAB_PDF_CACHE_DIR: tmp("lab-pdf-browser-cache-") },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

async function openLabsTab({ width, theme }) {
  const context = await ctx.browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript((value) => {
    try {
      localStorage.setItem("portal-theme", value);
    } catch {
      /* sandboxed frames have no storage */
    }
  }, theme);
  await page.goto(ctx.base);
  await page.waitForFunction(() => typeof setActiveTab === "function" && typeof selectLab === "function");
  await page.evaluate(() => setActiveTab("preview"));
  await page.waitForFunction((id) => document.querySelector(`#preview-lab-select option[value="${id}"]`), WITH_PDF);
  return { context, page, errors };
}

async function choose(page, labId) {
  await page.selectOption("#preview-lab-select", labId);
  await page.locator("#preview-print-button").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.getElementById("preview-area").textContent.trim().length > 200, undefined, { timeout: 20000 });
  // The button and the sentence wait for the server's answer: give it a moment to settle.
  await page.waitForFunction(() => {
    const button = document.getElementById("pdf-download-button");
    const status = document.getElementById("pdf-download-status");
    return (button && button.style.display !== "none") || (status && status.textContent.trim() !== "");
  });
}

async function shot(page, name) {
  if (!SHOTS) return;
  await page.evaluate(() => {
    const picker = document.querySelector(".preview-picker");
    if (picker) window.scrollTo(0, picker.getBoundingClientRect().top + window.scrollY - 110);
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

const VIEWS = [
  { width: 1440, theme: "light" },
  { width: 1440, theme: "dark" },
  { width: 360, theme: "light" },
  { width: 360, theme: "dark" },
];

for (const view of VIEWS) {
  const label = `${view.theme} ${view.width}`;

  test(`a lab with a PDF shows the button and downloads it, with no developer text (${label})`, async (t) => {
    if (ctx.skip) return t.skip(ctx.skip);
    const { context, page, errors } = await openLabsTab(view);
    try {
      await choose(page, WITH_PDF);
      const button = page.locator("#pdf-download-button");
      assert.equal(await button.isVisible(), true);
      assert.equal((await button.innerText()).trim(), "Download walkthrough PDF");
      assert.equal((await page.locator("#pdf-download-status").innerText()).trim(), "");
      assert.equal(await page.locator("#preview-print-button").isVisible(), true);

      const actions = (await page.locator(".preview-actions").innerText()).trim();
      assert.doesNotMatch(actions, DEVELOPER_TEXT);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "no sideways scroll");
      await shot(page, `labs-tab-with-pdf-${view.theme}-${view.width}`);

      const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
      assert.equal(download.suggestedFilename(), "Lab 01 Copilot Studio Introductory Workshop - Walkthrough.pdf");
      assert.deepEqual(readFileSync(await download.path()), PDF_BYTES);
      await page.waitForFunction(() => document.getElementById("pdf-download-status").textContent === "PDF download started.");
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });

  test(`a lab without a PDF has no button, one plain sentence, and no developer text (${label})`, async (t) => {
    if (ctx.skip) return t.skip(ctx.skip);
    const { context, page, errors } = await openLabsTab(view);
    try {
      await choose(page, WITHOUT_PDF);
      assert.equal(await page.locator("#pdf-download-button").isVisible(), false);
      const sentence = page.locator("#pdf-download-status");
      assert.equal((await sentence.innerText()).trim(), SENTENCE);
      assert.equal(await page.locator("#preview-print-button").isVisible(), true, "Print / Save PDF is still offered");

      const box = await sentence.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= view.width + 1, "the sentence fits the screen");
      const panel = await page.locator("#panel-preview").innerText();
      assert.doesNotMatch(panel.split("Lab to preview")[1]?.split("\n").slice(0, 8).join("\n") ?? "", DEVELOPER_TEXT);
      assert.doesNotMatch((await page.locator(".preview-actions").innerText()), DEVELOPER_TEXT);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "no sideways scroll");
      await shot(page, `labs-tab-without-pdf-${view.theme}-${view.width}`);

      // Going back to the lab that has one brings the button back; going on to another without one takes it away again.
      await choose(page, WITH_PDF);
      assert.equal(await page.locator("#pdf-download-button").isVisible(), true);
      assert.equal((await sentence.innerText()).trim(), "");
      await choose(page, WITHOUT_PDF);
      assert.equal(await page.locator("#pdf-download-button").isVisible(), false);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test("the download route says the same plain sentence when the button is bypassed", async (t) => {
  if (ctx.skip) return t.skip(ctx.skip);
  const res = await fetch(`${ctx.base}/api/labs/${WITHOUT_PDF}/pdf`);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: SENTENCE });
});
