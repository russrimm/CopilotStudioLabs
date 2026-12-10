/**
 * Step 1 of the Build a Lab wizard in headless Chromium, in both themes from 1440 down to 360 wide: the search box, the filter, the
 * grouped product cards, and the closed "Add another Microsoft product from Microsoft Learn" panel (which now holds only the
 * search of Microsoft Learn for a product that is not on the list). It checks that nothing makes the page scroll sideways, every
 * card and control stays inside the step, the panel's search row lines up (side by side when wide, under its label when narrow),
 * and that the controls show a focus ring when reached with the keyboard.
 *
 * It runs against a real server with throwaway storage folders, Microsoft Learn and the language model off. It skips itself when
 * Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expandAllProducts } from "./fixtures/product-groups.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = resolve(here, "..");
const PLAYWRIGHT = resolve(PORTAL_ROOT, "..", "tools", "screenshot-capture", "node_modules", "playwright", "index.mjs");
/** The panel shows its search row side by side above this width and stacks it under its label at or below it. */
const SIDE_BY_SIDE_FROM = 768;
const WIDTHS = [1440, 1024, 768, 390, 360];
const EDGE = 0.5;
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
  const root = mkdtempSync(join(tmpdir(), "lb-step1-layout-"));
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
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      CAPTURE_STARTUP_SCAN: "off",
      LEARN_MCP_URL: "http://127.0.0.1:9/",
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

/** Runs in the page: the box of every part of Step 1, how many cards and headings there are, and how far the focus ring of the focused control reaches. */
function measureStep() {
  const box = (el) => {
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
  };
  const byId = (id) => document.getElementById(id);
  const focused = document.activeElement;
  const outline = focused ? getComputedStyle(focused) : null;
  const options = byId("lb-product-options");
  return {
    theme: document.documentElement.getAttribute("data-theme"),
    pane: box(byId("lb-pane-1")),
    search: box(byId("lb-tsearch-input")),
    filter: box(byId("lb-product-filter")),
    options: box(options),
    cards: [...options.querySelectorAll(".lb-pcard")].map(box),
    headings: [...options.querySelectorAll(".lb-pgroup-title")].map((h) => h.textContent.trim()),
    panel: box(byId("lb-addprod")),
    panelOpen: byId("lb-addprod").open,
    panelRow: byId("lb-addprod").open
      ? { label: box(document.querySelector('label[for="lb-addprod-input"]')), input: box(byId("lb-addprod-input")), go: box(byId("lb-addprod-go")) }
      : null,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    focusedId: focused?.id || "",
    ring: outline && outline.outlineStyle !== "none" ? parseFloat(outline.outlineWidth) + parseFloat(outline.outlineOffset) : 0,
  };
}

const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const inside = (part, whole) => part.left >= whole.left - EDGE && part.right <= whole.right + EDGE;

async function openStep(viewport, theme) {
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
  await page.waitForFunction(() => document.querySelectorAll("#lb-product-options .lb-pcard").length >= 25, null, { timeout: 20000 });
  await expandAllProducts(page);
  await page.waitForFunction(() => document.querySelectorAll("#lb-steps li:not([hidden])").length === 5);
  return { context, page, errors };
}

/** Moves focus with the keyboard first, so the browser draws the focus ring the way it does for a person tabbing. */
async function focusByKeyboard(page, selector) {
  await page.keyboard.press("Tab");
  await page.evaluate((target) => document.querySelector(target).focus(), selector);
  return page.evaluate(measureStep);
}

for (const theme of ["light", "dark"]) {
  test(`Step 1 stays inside the page from 1440 to 360 wide, with a card for every product under six headings (${theme})`, async (t) => {
    if (ctx.skipReason) return t.skip(ctx.skipReason);
    const { context, page, errors } = await openStep({ width: WIDTHS[0], height: 900 }, theme);
    try {
      await page.click("#lb-addprod > summary");
      await page.waitForSelector("#lb-addprod-input", { state: "visible" });
      for (const width of WIDTHS) {
        const where = `${theme}, ${width}px`;
        await page.setViewportSize({ width, height: 900 });
        const step = await page.evaluate(measureStep);
        assert.equal(step.theme, theme, `${where}: the ${theme} theme is applied`);
        assert.equal(step.cards.length, 25, `${where}: a card for every product`);
        assert.deepEqual(step.headings, ["Agents and Copilot (5)", "Power Platform (3)", "Microsoft 365 and SharePoint (2)", "Azure AI and Foundry (8)", "Dynamics 365 (3)", "Data and security (4)"], `${where}: the groups, in order`);
        assert.ok(step.pageOverflow <= 0, `${where}: the page is ${step.pageOverflow}px wider than the window`);
        for (const [name, part] of [["search box", step.search], ["filter", step.filter], ["cards", step.options], ["panel", step.panel]]) {
          assert.ok(inside(part, step.pane), `${where}: the ${name} sticks out of the step`);
        }
        step.cards.forEach((card, index) => assert.ok(inside(card, step.options), `${where}: card ${index} sticks out of the list`));
        // No two cards sit on each other.
        for (let i = 0; i < step.cards.length; i += 1) {
          for (let j = i + 1; j < step.cards.length; j += 1) assert.ok(!intersects(step.cards[i], step.cards[j]), `${where}: cards ${i} and ${j} overlap`);
        }
        assert.ok(step.search.right - step.search.left >= Math.min(300, step.pane.right - step.pane.left - 80), `${where}: the search box is wide enough to type in`);

        // The panel's one search row: side by side when wide, the input and button under the label when narrow.
        const { label, input, go } = step.panelRow;
        assert.ok(!intersects(input, go), `${where}: the search box and its button overlap`);
        if (width >= SIDE_BY_SIDE_FROM) assert.ok(label.right <= input.left + EDGE && go.left >= input.right - EDGE, `${where}: the label, box, and button sit in one row`);
        else assert.ok(input.top >= label.bottom - EDGE && go.top >= input.bottom - EDGE, `${where}: the box and button are under the label`);

        // Every control shows a focus ring when reached with the keyboard.
        for (const selector of ["#lb-tsearch-input", "#lb-product-filter", '#lb-product-options input[type="checkbox"]', "#lb-addprod-input", "#lb-addprod-go"]) {
          const focused = await focusByKeyboard(page, selector);
          assert.ok(focused.ring > 0, `${where}: ${selector} shows a focus ring`);
        }
      }
      assert.deepEqual(errors, [], "no script errors on the page");
    } finally {
      await context.close();
    }
  });
}
