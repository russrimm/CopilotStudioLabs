/**
 * Loading a saved lab (Edit selections) must land on Review even when the page's own catalog request and the recommendation are
 * slow, as they are on a busy server. The catalog used to be requested once by the page and once more by the loader; the later
 * answer drew the page again and asked for a new recommendation, which replaced the loader's own and left the wizard on Topics
 * with Review hidden. Real portal, headless Chromium, a throwaway profile and port, synthetic data only. The test skips itself
 * when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort } from "./fixtures/free-port.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = resolve(here, "..");
const PLAYWRIGHT = resolve(PORTAL_ROOT, "..", "tools", "screenshot-capture", "node_modules", "playwright", "index.mjs");
const SELECTIONS = { industry: null, roles: [], products: ["copilot-studio"], features: ["create-agent"], excluded: [], moduleOrder: [], excludedSubtopics: [], harness: "standard", level: 100, differencesFor: null, targetMinutes: null, customTitle: null, agentName: null, sharepointSiteName: "", sharepointSiteUrl: "", useLearnMcp: false, useLlm: false, includeKnowledgeCheck: false };
const SLOW_MS = 900;
const cleanups = [];
const ctx = {};

before(async (t) => {
  if (!existsSync(PLAYWRIGHT)) return t.skip("Playwright is not installed (tools/screenshot-capture: npm install).");
  const { chromium } = await import(pathToFileURL(PLAYWRIGHT).href);
  try {
    ctx.browser = await chromium.launch({ headless: true });
  } catch (err) {
    return t.skip(`No headless Chromium is available: ${err.message.split("\n")[0]}`);
  }
  cleanups.push(() => ctx.browser?.close());

  const root = mkdtempSync(join(tmpdir(), "load-race-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const port = await freePort();
  ctx.base = `http://127.0.0.1:${port}`;
  let output = "";
  const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", PORTAL_AUTH_DISABLED: "true", AZURE_KEYVAULT_URL: "", PORTAL_STORAGE_ROOT: join(root, "storage"), FEATURE_TOUR_SCREENSHOTS_DIR: "", LAB_BUILDER_LINK_CHECK: "off", LAB_BUILDER_LLM: "off", CAPTURE_STARTUP_SCAN: "off", LOCALAPPDATA: join(root, "localappdata") };
  const child = spawn(process.execPath, ["server.js"], { cwd: PORTAL_ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  cleanups.push(() => child.kill());
  const deadline = Date.now() + 40000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${output.slice(-800)}`);
    try {
      if ((await fetch(`${ctx.base}/healthz`)).ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
});

after(async () => {
  for (const fn of cleanups.reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
});

test("loading a saved lab reaches Review when the catalog and the recommendation are slow, and asks for the catalog once", async (t) => {
  if (!ctx.browser) return t.skip("no browser");
  const context = await ctx.browser.newContext({ viewport: { width: 390, height: 1000 } });
  try {
    const page = await context.newPage();
    let catalogRequests = 0;
    await page.route("**/api/lab-builder/features", async (route) => {
      catalogRequests += 1;
      if (catalogRequests === 1) await new Promise((r) => setTimeout(r, SLOW_MS));
      await route.continue();
    });
    await page.route("**/api/lab-builder/recommend", async (route) => {
      await new Promise((r) => setTimeout(r, SLOW_MS));
      await route.continue();
    });
    await page.goto(`${ctx.base}/#labbuilder`);
    await page.waitForFunction(() => typeof lbLoadSelections === "function");
    await page.evaluate(async (selections) => {
      await lbLoadSelections({ title: "Load race check", selections });
    }, SELECTIONS);
    // Let any late answer arrive before looking, so a late redraw cannot hide behind the check.
    await page.waitForTimeout(SLOW_MS + 1000);
    assert.equal(await page.evaluate(() => labBuilder.step), 5, "the wizard is on Review and build");
    assert.equal(await page.locator("#lb-pane-5").isVisible(), true);
    assert.equal(await page.evaluate(() => labBuilder.rec?.selectedIds?.length > 0), true, "the recommendation arrived");
    assert.equal(catalogRequests, 1, "the catalog is requested once, however many callers need it");
  } finally {
    await context.close();
  }
});
