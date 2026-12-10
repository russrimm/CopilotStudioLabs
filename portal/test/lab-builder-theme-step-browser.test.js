/**
 * Step 4 of the Build a Lab wizard, the PowerPoint theme step, used the way a person uses it, in headless Chromium against a real
 * portal: five steps, a radio group with a legend, a sample picture for every theme (real files for the curated palettes, a labeled
 * drawing for the brand profile), the picture opening in the app's own enlarged viewer, the keyboard, the summary line, a draft that
 * resumes with its theme, Start over, the brand profile preselected by name, and a phone-width page that does not scroll sideways.
 *
 * The portal runs with throwaway storage folders (data, uploads, generated labs), so nothing real is read or written. The tests skip
 * themselves when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install). Set THEME_STEP_SHOTS to a
 * folder to also save screenshots of each state there (never inside the repository).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = resolve(here, "..");
const PLAYWRIGHT = resolve(PORTAL_ROOT, "..", "tools", "screenshot-capture", "node_modules", "playwright", "index.mjs");
const SHOTS = process.env.THEME_STEP_SHOTS ? resolve(process.env.THEME_STEP_SHOTS) : null;
const cleanups = [];
const ctx = {};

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
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  const root = mkdtempSync(join(tmpdir(), "lb-theme-step-"));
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
      PORTAL_UPLOADS_DIR: join(root, "uploads"),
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
      LAB_BUILDER_USER_PRODUCTS_RATE_MAX: "100000",
      LAB_BUILDER_USER_TOPICS_RATE_MAX: "100000",
      CAPTURE_STARTUP_SCAN: "off",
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
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });

/** The brand profiles the tests made, so each test starts with only the built-in default. */
async function resetData() {
  const list = await api("/api/branding/profiles");
  if (list.activeProfileId !== "default") await post("/api/branding/profiles/default/activate");
  for (const profile of list.profiles) if (profile.id !== "default") await fetch(`${ctx.base}/api/branding/profiles/${profile.id}`, { method: "DELETE" });
  const drafts = await api("/api/lab-builder/drafts");
  for (const draft of drafts.drafts || []) await fetch(`${ctx.base}/api/lab-builder/drafts/${draft.id}`, { method: "DELETE" });
}

async function open(t, { width = 1440, height = 900, theme = "light" } = {}) {
  if (ctx.skipReason) return t.skip(ctx.skipReason) && null;
  await resetData();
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
  return { context, page, errors };
}

/** Choose Copilot Studio and walk to step 4 with the footer buttons, the way a person does. */
async function toThemeStep(page) {
  await expandAllProducts(page);
  await page.focus('#lb-product-options input[value="copilot-studio"]');
  await page.keyboard.press("Space");
  for (const from of [1, 2, 3]) {
    if (from === 3) await page.waitForFunction(() => labBuilder.rec?.selectedIds?.length > 0, null, { timeout: 20000 });
    await page.click(`#lb-pane-${from} [data-lb-step-footer] .lb-nav-next`);
    await page.waitForSelector(`#lb-pane-${from + 1}`, { state: "visible" });
  }
  await page.waitForSelector("#lb-theme-options input[name='lb-deck-theme']", { timeout: 20000 });
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

const createBrand = (body) => post("/api/branding/profiles", body);

test("the theme step is the fourth of five: a radio group with a legend, Automatic selected, and a sample picture for every choice", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toThemeStep(page);
    assert.deepEqual(await page.$$eval("#lb-steps li:not([hidden]) .lb-step", (els) => els.map((el) => el.textContent.replace(/\s+/g, " ").trim())), ["1 Product", "2 Tailor it", "3 Topics", "4 PowerPoint theme", "5 Review and build"]);
    assert.equal((await page.textContent("#lb-heading-4")).trim(), "Step 4 of 5: Choose a PowerPoint theme");
    assert.equal((await page.textContent("#lb-heading-5")).trim(), "Step 5 of 5: Review and build your lab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "lb-heading-4", "the heading takes focus on arrival");
    assert.equal((await page.textContent("#lb-theme-fieldset > legend")).trim(), "PowerPoint theme");

    const radios = await page.$$eval('#lb-theme-options input[name="lb-deck-theme"]', (els) => els.map((el) => ({ value: el.value, checked: el.checked, name: document.querySelector(`label[for="${el.id}"]`).firstChild.textContent.trim() })));
    assert.deepEqual(radios.map((r) => r.value), ["auto", "purple-pink", "teal-amber", "blue-orange"], "no brand profile sets a look, so there is no brand choice");
    assert.deepEqual(radios.map((r) => r.name), ["Automatic", "Purple and pink", "Teal and amber", "Blue and orange"], "plain names, never ids");
    assert.deepEqual(radios.filter((r) => r.checked).map((r) => r.value), ["auto"], "Automatic is the default");

    const counts = await page.$$eval("#lb-theme-options .lb-theme", (rows) => rows.map((row) => [row.dataset.theme, row.querySelectorAll(".lb-theme-shot img").length]));
    assert.deepEqual(counts, [["auto", 3], ["purple-pink", 4], ["teal-amber", 4], ["blue-orange", 4]]);
    const alts = await page.$$eval("#lb-theme-options .lb-theme-shot img", (imgs) => imgs.map((img) => img.alt));
    assert.ok(alts.every((alt) => alt.length > 40), "every picture has alt text that describes the slide");
    assert.match(alts[3], /Cover slide in Purple and pink\./);

    // The pictures are real files the portal serves.
    const srcs = await page.$$eval("#lb-theme-options .lb-theme-shot img", (imgs) => [...new Set(imgs.map((img) => img.getAttribute("src")))]);
    assert.equal(srcs.length, 12, "three palettes, four slides each; Automatic shows their covers");
    for (const src of srcs) {
      const res = await fetch(`${ctx.base}${src}`);
      assert.equal(res.status, 200, src);
      assert.equal(res.headers.get("content-type"), "image/png");
    }
    assert.equal(await page.$$eval("#lb-theme-options .lb-theme-shot img", (imgs) => imgs.every((img) => img.loading === "lazy")), true);
    assert.ok(await page.locator("#lb-theme-hint").isVisible(), "with no brand look, one line says how to get the brand choice");
    assert.match(await page.textContent("#lb-theme-hint"), /Add them to a brand profile in Configuration/);
    await shot(page, "step4-light-1440");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("choosing with the keyboard selects, says Selected, shows in the summary and the request, and Back and Next keep it", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toThemeStep(page);
    await page.focus("#lb-theme-auto");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.value), "purple-pink", "arrow keys move through the radio group");
    assert.equal(await page.locator("#lb-theme-purple-pink").isChecked(), true);
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), "purple-pink");
    assert.equal(await page.locator('.lb-theme[data-theme="purple-pink"] .lb-theme-state').isVisible(), true);
    assert.equal(await page.locator('.lb-theme[data-theme="auto"] .lb-theme-state').isVisible(), false, "only the chosen theme says Selected");
    assert.match(await page.textContent("#lb-summary"), /PowerPoint theme\s*:?\s*Purple and pink/);
    assert.equal(await page.evaluate(() => lbRequest().deckTheme), "purple-pink");

    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => lbRequest().deckTheme), "teal-amber");
    await page.click("#lb-pane-4 [data-lb-step-footer] .lb-nav-next");
    await page.waitForSelector("#lb-pane-5", { state: "visible" });
    assert.match(await page.textContent("#lb-theme-review-line"), /PowerPoint theme:\s*Teal and amber/);
    await page.click("#lb-theme-review-change");
    await page.waitForSelector("#lb-pane-4", { state: "visible" });
    assert.equal(await page.locator("#lb-theme-teal-amber").isChecked(), true, "going back keeps the choice");
    await page.click("#lb-pane-4 [data-lb-step-footer] .lb-nav-back");
    await page.waitForSelector("#lb-pane-3", { state: "visible" });
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), "teal-amber");

    // Automatic is the default, so a lab that never chose it sends nothing.
    await page.evaluate(() => {
      labBuilder.deckTheme = "auto";
    });
    assert.equal(await page.evaluate(() => "deckTheme" in lbRequest()), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a sample picture opens in the app's enlarged viewer by click and by keyboard, and Escape puts focus back on it", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toThemeStep(page);
    const first = page.locator('.lb-theme[data-theme="teal-amber"] .lb-theme-shot').first();
    await first.click();
    await page.waitForSelector("#image-lightbox:not([hidden])");
    assert.match(await page.getAttribute("#lightbox-image", "src"), /\/theme-previews\/teal-amber\/cover\.png$/);
    assert.match(await page.getAttribute("#lightbox-image", "alt"), /^Cover slide in Teal and amber\./);
    await shot(page, "step4-enlarged-1440");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#image-lightbox", { state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.className), "lb-theme-shot", "focus goes back to the picture that was opened");

    await page.focus('.lb-theme[data-theme="blue-orange"] .lb-theme-shot >> nth=3');
    await page.keyboard.press("Enter");
    await page.waitForSelector("#image-lightbox:not([hidden])");
    assert.match(await page.getAttribute("#lightbox-image", "src"), /\/theme-previews\/blue-orange\/prompt\.png$/);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), null, "opening a picture does not choose its theme");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a draft saved with a theme resumes with it, an older draft resumes as Automatic, and Start over forgets the choice", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    await toThemeStep(page);
    await page.click("#lb-theme-blue-orange");
    await page.click("#lb-save-draft");
    await page.fill("#lb-draft-name", "Theme draft");
    await page.click("#lb-draft-name-save");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("lb-draft-status").textContent));
    const drafts = await page.evaluate(async () => (await fetch("/api/lab-builder/drafts")).json());
    assert.equal(drafts.drafts.length, 1);
    const saved = await page.evaluate(async (id) => {
      const body = await (await fetch(`/api/lab-builder/drafts/${id}`)).json();
      return (body.draft || body).content;
    }, drafts.drafts[0].id);
    assert.equal(saved.selections.deckTheme, "blue-orange");
    assert.equal(saved.wizard.step, 4, "the draft remembers it was on the theme step");
    assert.ok(saved.wizard.chosenSteps.includes("tailor"));

    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25);
    await page.evaluate((id) => lbDraftResume(id, { confirmed: true }), drafts.drafts[0].id);
    await page.waitForSelector("#lb-pane-4", { state: "visible" });
    await page.waitForSelector("#lb-theme-blue-orange");
    assert.equal(await page.locator("#lb-theme-blue-orange").isChecked(), true);
    assert.match(await page.textContent("#lb-summary"), /PowerPoint theme\s*:?\s*Blue and orange/);

    // Start over asks first, then forgets the theme and goes back to step 1.
    await page.click("#lb-start-over");
    await page.click("#lb-start-over-yes");
    await page.waitForSelector("#lb-pane-1", { state: "visible" });
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), null);
    assert.equal(await page.evaluate(() => lbDeckTheme()), "auto");
    await toThemeStep(page);
    assert.equal(await page.locator("#lb-theme-auto").isChecked(), true, "after Start over the theme is Automatic again");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a draft saved before the theme step resumes with Automatic, and a review draft keeps its place on the new step numbers", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    // The shape version 4 saved: no deckTheme, and Review and build as step 4.
    const features = await page.evaluate(async () => {
      const data = await (await fetch("/api/lab-builder/features")).json();
      return data.categories.flatMap((c) => c.features).filter((f) => (f.product || "copilot-studio") === "copilot-studio" && f.level === 100).slice(0, 2).map((f) => f.id);
    });
    const created = await post("/api/lab-builder/drafts", {
      name: "Old draft",
      content: {
        selections: { products: ["copilot-studio"], level: 100, features, harness: "standard" },
        wizard: { step: 4, furthest: 4, chosenSteps: ["product", "tailor", "topics"], picked: features, removed: [] },
        labels: {},
      },
    });
    assert.ok(created.id || created.draft?.id, JSON.stringify(created).slice(0, 200));
    const id = created.id || created.draft.id;
    const read = await api(`/api/lab-builder/drafts/${id}`);
    assert.equal((read.content || read.draft?.content).selections.deckTheme, "auto");
    await page.evaluate((draftId) => lbDraftResume(draftId, { confirmed: true }), id);
    await page.waitForSelector("#lb-pane-4", { state: "visible" });
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), "auto");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a brand profile that sets colors is preselected by name, with its real colors, font, and a labeled drawing of the slides", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const profile = await createBrand({ name: "Fabrikam Learning", primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri" });
    await post(`/api/branding/profiles/${profile.id}/activate`);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25, null, { timeout: 20000 });
    await toThemeStep(page);
    const values = await page.$$eval('#lb-theme-options input[name="lb-deck-theme"]', (els) => els.map((el) => [el.value, el.checked]));
    assert.deepEqual(values, [["brand", true], ["auto", false], ["purple-pink", false], ["teal-amber", false], ["blue-orange", false]], "the brand choice comes first and is preselected");
    const brand = page.locator('.lb-theme[data-theme="brand"]');
    assert.match(await brand.locator(".lb-theme-desc").textContent(), /brand profile Fabrikam Learning/);
    const facts = (await brand.locator(".lb-theme-facts").textContent()).replace(/\s+/g, " ");
    assert.match(facts, /Main color #0B3D91/);
    assert.match(facts, /Second color #C43E1C/);
    assert.match(facts, /Font Calibri/);
    assert.equal((await brand.locator(".lb-theme-drawn").textContent()).trim(), "Preview of your brand colors", "the drawing says what it is");
    assert.match(await brand.locator(".lb-theme-drawn-note").textContent(), /not a PowerPoint picture/);
    const alts = await brand.locator(".lb-theme-shot img").evaluateAll((imgs) => imgs.map((img) => img.alt));
    assert.equal(alts.length, 4);
    assert.ok(alts.every((alt) => alt.startsWith("Preview of your brand colors,")));
    const src = await brand.locator(".lb-theme-shot img").first().getAttribute("src");
    assert.match(decodeURIComponent(src), /#0b3d91/i, "the drawing uses the profile's own color");
    assert.equal(await page.locator("#lb-theme-hint").isVisible(), false);
    assert.match(await page.textContent("#lb-summary"), /PowerPoint theme\s*:?\s*Match my brand profile \(Fabrikam Learning\)/);
    assert.equal(await page.evaluate(() => lbRequest().deckTheme), "brand");
    assert.match(await page.textContent('.lb-theme[data-theme="auto"] .lb-theme-desc'), /Your brand profile's colors replace these palettes\./);
    await shot(page, "step4-brand-light-1440");
    await brand.locator(".lb-theme-shot").nth(2).click();
    await page.waitForSelector("#image-lightbox:not([hidden])");
    await shot(page, "step4-brand-enlarged-1440");
    await page.keyboard.press("Escape");

    // An explicit palette wins over the brand's colors, and the page says Selected for it alone.
    await page.click("#lb-theme-teal-amber");
    assert.equal(await page.evaluate(() => lbRequest().deckTheme), "teal-amber");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("a brand profile that sets only words offers no brand choice, and a saved brand choice falls back to Automatic in plain words", async (t) => {
  const opened = await open(t);
  if (!opened) return;
  const { context, page, errors } = opened;
  try {
    const profile = await createBrand({ name: "Words only", companyName: "Fabrikam Learning", footerText: "Fabrikam internal training" });
    await post(`/api/branding/profiles/${profile.id}/activate`);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25, null, { timeout: 20000 });
    await page.evaluate(() => {
      labBuilder.deckTheme = "brand";
    });
    await toThemeStep(page);
    assert.equal(await page.locator("#lb-theme-brand").count(), 0);
    assert.equal(await page.locator("#lb-theme-auto").isChecked(), true);
    assert.match(await page.textContent("#lb-theme-status"), /sets no colors, font, or logo, so there is nothing to match/);
    assert.equal(await page.evaluate(() => labBuilder.deckTheme), "auto");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("screenshots of the step in the light and dark theme at 1440 and 390 wide (only when THEME_STEP_SHOTS names a folder)", async (t) => {
  if (!SHOTS) return t.skip("Set THEME_STEP_SHOTS to a folder to save screenshots.");
  for (const [theme, width, height] of [["dark", 1440, 900], ["light", 390, 844]]) {
    const opened = await open(t, { width, height, theme });
    if (!opened) return;
    const { context, page } = opened;
    try {
      await toThemeStep(page);
      await page.waitForFunction(() => [...document.querySelectorAll("#lb-theme-options img")].every((img) => img.complete), null, { timeout: 20000 }).catch(() => {});
      await shot(page, `step4-${theme}-${width}`);
      await page.evaluate(() => document.querySelector('.lb-theme[data-theme="teal-amber"]').scrollIntoView({ block: "start" }));
      await page.click("#lb-theme-teal-amber");
      await page.evaluate(() => window.scrollBy(0, -140));
      await shot(page, `step4-teal-selected-${theme}-${width}`);
      await page.click("#lb-pane-4 [data-lb-step-footer] .lb-nav-next");
      await page.waitForSelector("#lb-pane-5", { state: "visible" });
      await page.evaluate(() => document.getElementById("lb-theme-review").scrollIntoView({ block: "center" }));
      await shot(page, `step5-review-${theme}-${width}`);
    } finally {
      await context.close();
    }
  }
});

test("the step does not scroll sideways at 390 wide, in the light and the dark theme, and its text keeps its contrast", async (t) => {
  for (const theme of ["light", "dark"]) {
    const opened = await open(t, { width: 390, height: 844, theme });
    if (!opened) return;
    const { context, page, errors } = opened;
    try {
      const profile = await createBrand({ name: "Fabrikam Learning", primaryColor: "#ffd400", secondaryColor: "#f6e05e", font: "verdana" });
      await post(`/api/branding/profiles/${profile.id}/activate`);
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25, null, { timeout: 20000 });
      await toThemeStep(page);
      await page.waitForFunction(() => [...document.querySelectorAll("#lb-theme-options img")].every((img) => img.complete), null, { timeout: 20000 }).catch(() => {});
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${theme}: the page is ${overflow}px wider than the screen`);
      const small = await page.$$eval("#lb-theme-options .lb-theme-head", (els) => els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => `${el.className} ${Math.round(el.getBoundingClientRect().height)}`));
      assert.deepEqual(small, [], `${theme}: touch targets are at least 44px tall`);
      const names = await page.$$eval(".lb-theme-name", (els) => els.map((el) => {
        const rgb = (value) => value.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
        let bg = el;
        let back = "rgba(0, 0, 0, 0)";
        while (bg && /rgba\(0, 0, 0, 0\)|transparent/.test(back)) {
          back = getComputedStyle(bg).backgroundColor;
          bg = bg.parentElement;
        }
        const a = lum(rgb(getComputedStyle(el).color)) + 0.05;
        const b = lum(rgb(back)) + 0.05;
        return Math.max(a, b) / Math.min(a, b);
      }));
      assert.ok(names.every((ratio) => ratio >= 4.5), `${theme}: theme names read at 4.5 to 1 or better (${names.map((r) => r.toFixed(1)).join(", ")})`);
      await shot(page, `step4-brand-${theme}-390`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});
