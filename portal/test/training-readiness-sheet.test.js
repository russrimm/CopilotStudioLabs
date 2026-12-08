/**
 * Training readiness, the class readiness check, layer 0 (docs/training-readiness-top-10.md, "The class readiness check"):
 * the generated Readiness sheet. One row per checklist item with PASS, FIX, or NOT RUN, where to look, what PASS looks like,
 * the fix, and a date; the web page totals GO or NO-GO in the browser and sends nothing anywhere.
 *
 * Builds real labs into a throwaway folder. The page's script is run in a real headless Chromium when one is available.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

import { generateLab } from "../lib/lab-builder/generator.js";
import { buildPrerequisitesChecklist, leakedBuilderContent } from "../lib/lab-builder/prereq-checklist.js";
import {
  LOCAL_CHECK_COMMAND,
  TENANT_CHECK_COMMAND,
  READINESS_STATE_LABELS,
  buildReadinessSheet,
  readinessSheetBaseName,
  readinessVerdict,
  renderReadinessSheetMarkdown,
} from "../lib/lab-builder/readiness-sheet.js";
import { READINESS_SHEET_CSP, readinessSheetScript, renderReadinessSheetHtml } from "../lib/lab-builder/readiness-sheet-html.js";
import { READINESS_SHEET_FORMATS, normalizeReadinessSheetFormat, renderReadinessSheetDocxBuffer, renderReadinessSheetPdfBuffer } from "../lib/lab-builder/readiness-sheet-render.js";
import { renderGeneratedLabReadinessSheet } from "../lib/exporter.js";
import { checkDocxPackage } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { launchChromium, makeTmp, runCleanups } from "./fixtures/headless-portal.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const here = dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = resolve(here, "..");
const REPO_ROOT = resolve(PORTAL_ROOT, "..");
const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = { labs: {} };

const labOf = (key) => ({
  dir: ctx.labs[key].outputDir,
  manifest: JSON.parse(readFileSync(join(ctx.labs[key].outputDir, "manifest.json"), "utf8")),
  markdown: readFileSync(join(ctx.labs[key].outputDir, "index.md"), "utf8"),
});
const sheetOf = (key) => buildReadinessSheet(labOf(key));
const rowsOf = (model) => model.sections.flatMap((s) => s.rows);

before(async () => {
  ctx.storageRoot = join(tmp("readiness-sheet-"), "storage");
  ctx.generatedRoot = join(ctx.storageRoot, "generated-labs");
  mkdirSync(ctx.generatedRoot, { recursive: true });
  const build = (request) => generateLab({ industry: "retail", includeCore: false, ...request }, { outputRoot: ctx.generatedRoot, useLearnMcp: false, useLlm: false });
  ctx.labs.std = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint", "publish-agent", "channel-teams"] });
  ctx.labs.mc = await build({ products: ["copilot-studio"], harness: "microsoft-copilot", features: ["mc-create-agent", "mc-preview-test", "mc-evaluate", "mc-publish-agent"] });
  ctx.labs.aihub = await build({ products: ["power-platform-ai-hub"], features: ["learn-ai-builder-use-model"] });
});

after(async () => {
  await runCleanups(cleanups);
});

// ── The total ───────────────────────────────────────────────────────────────

test("the verdict is GO only when every item that applies is PASS and nothing is FIX", () => {
  const row = (state, optional = false) => ({ state, optional });
  assert.equal(readinessVerdict([]).go, false, "an empty sheet is not GO");
  assert.equal(readinessVerdict([row("notrun"), row("notrun")]).go, false, "nothing marked is not GO");
  assert.equal(readinessVerdict([row("pass"), row("pass")]).go, true);
  assert.equal(readinessVerdict([row("pass"), row("notrun", true)]).go, true, "an item that applies only in some organizations may stay NOT RUN");
  assert.equal(readinessVerdict([row("pass"), row("notrun", false)]).go, false, "a required item may not stay NOT RUN");
  assert.equal(readinessVerdict([row("pass"), row("fix", true)]).go, false, "a FIX blocks GO even on an optional item");
  const mixed = readinessVerdict([row("pass"), row("fix"), row("notrun"), row("notrun", true)]);
  assert.deepEqual([mixed.pass, mixed.fix, mixed.notRun, mixed.total, mixed.blocking], [1, 1, 2, 4, 2]);
  assert.equal(mixed.summary, "NO-GO: 1 to fix, 2 not run.");
  assert.match(readinessVerdict([row("pass")]).summary, /^GO:/);
});

// ── The sheet ───────────────────────────────────────────────────────────────

test("the sheet has one row for each checklist item, in order, plus the local and tenant check rows", () => {
  for (const key of ["std", "mc", "aihub"]) {
    const { manifest, markdown } = labOf(key);
    const checklist = buildPrerequisitesChecklist({ manifest, markdown });
    const expected = checklist.sections.filter((s) => s.id !== "knowledge").reduce((sum, s) => sum + s.items.length, 0);
    const model = sheetOf(key);
    const rows = rowsOf(model);
    assert.equal(rows.length, expected + 2, `${key}: a row for each item, the local check, and the tenant check`);
    assert.deepEqual(rows.map((r) => r.n), rows.map((_, i) => i + 1), `${key}: numbered in order`);
    assert.equal(model.itemCount, rows.length);
    for (const r of rows) {
      for (const field of ["title", "who", "where", "pass", "fix"]) assert.ok(String(r[field] || "").trim().length > 5, `${key} row ${r.n} has ${field}`);
    }
    assert.ok(!model.sections.some((s) => s.id === "knowledge"), `${key}: the knowledge rows belong to the lab, not the sheet`);
    assert.equal(rows.at(-2).adminId, "local-readiness-check");
    assert.match(rows.at(-2).where, new RegExp(LOCAL_CHECK_COMMAND.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.equal(rows.at(-1).adminId, "tenant-readiness-check");
    assert.equal(rows.at(-1).optional, true, "the tenant script needs a token, so it may stay NOT RUN");
    assert.equal(rows.at(-2).optional, false);
    assert.ok(TENANT_CHECK_COMMAND.startsWith("node tools/lab-builder/tenant-readiness.mjs"));
  }
});

test("the sheet follows the lab: the Standard publish items appear for a Standard lab and not for the Microsoft Copilot harness", () => {
  const std = rowsOf(sheetOf("std"));
  const mc = rowsOf(sheetOf("mc"));
  const byId = (rows, id) => rows.find((r) => r.adminId === id);
  assert.ok(byId(std, "no-copilot-studio-viral-trial"), "the viral trial item is on a Standard lab");
  assert.equal(byId(std, "no-copilot-studio-viral-trial").optional, false);
  assert.ok(!byId(mc, "no-copilot-studio-viral-trial"), "Learn says not to apply it to the Microsoft Copilot harness");
  assert.equal(byId(std, "copilot-studio-authors-group").optional, true, "the authors group matters only under pay-as-you-go");
  assert.ok(std.some((r) => /Copilot Credits/i.test(r.title)), "credits are on the sheet");
  assert.ok(mc.some((r) => /Copilot Credits/i.test(r.title)));
});

test("the sheet and every format of it carry no builder content, and the links go only to Microsoft", () => {
  const model = sheetOf("std");
  const markdown = renderReadinessSheetMarkdown(model);
  assert.deepEqual(leakedBuilderContent(markdown), []);
  assert.deepEqual(leakedBuilderContent(renderReadinessSheetHtml(model).replace(/<script>[\s\S]*?<\/script>/, "")), []);
  assert.doesNotMatch(markdown, /[\u{1F300}-\u{1FAFF}\u2705\u274C]/u, "no emoji");
  for (const r of rowsOf(model)) {
    if (r.learn) assert.match(new URL(r.learn.url).hostname, /(^|\.)microsoft\.com$/, `row ${r.n} links to Microsoft Learn`);
  }
  assert.match(readinessSheetBaseName("Fabrikam: Copilot / Lab?"), /^Fabrikam Copilot Lab - Readiness sheet$/, "a file name Windows accepts");
});

test("the Markdown version has a PASS, FIX, NOT RUN, and date cell for every row and the GO rule", () => {
  const model = sheetOf("aihub");
  const markdown = renderReadinessSheetMarkdown(model);
  assert.match(markdown, /^# Readiness sheet/);
  assert.equal((markdown.match(/\u2610 PASS/g) || []).length, model.itemCount);
  assert.equal((markdown.match(/\u2610 FIX/g) || []).length, model.itemCount);
  assert.equal((markdown.match(/\u2610 NOT RUN/g) || []).length, model.itemCount);
  assert.equal((markdown.match(/Date: _{10} \|/g) || []).length, model.itemCount, "a date line in every result cell (the sign-off line is separate)");
  assert.ok(markdown.includes(model.goRule));
  assert.ok(markdown.includes(READINESS_STATE_LABELS.notrun));
});

// ── The web page ────────────────────────────────────────────────────────────

test("the web page sends nothing anywhere: a CSP with no connection, and no network call, form, or outside file in its script", () => {
  const html = renderReadinessSheetHtml(sheetOf("std"));
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${READINESS_SHEET_CSP}">`));
  assert.match(READINESS_SHEET_CSP, /default-src 'none'/);
  assert.doesNotMatch(READINESS_SHEET_CSP, /connect-src|frame-src|font-src|https?:/, "nothing is allowed to connect, frame, or load from the network");
  const script = readinessSheetScript();
  for (const banned of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /EventSource/, /localStorage/, /sessionStorage/, /document\.cookie/, /\.submit\s*\(/, /import\s*\(/]) assert.doesNotMatch(script, banned, String(banned));
  assert.doesNotMatch(html, /<form\b|<iframe\b|<script[^>]+src=|<link\b|<img[^>]+src="https?:|@import|url\(\s*["']?https?:/i);
  assert.equal((html.match(/<script>/g) || []).length, 1);
});

test("the web page has a row with three marks and a date for each item, all starting at NOT RUN, and a GO or NO-GO bar", () => {
  const model = sheetOf("std");
  const html = renderReadinessSheetHtml(model);
  assert.equal((html.match(/<tr data-row /g) || []).length, model.itemCount);
  assert.equal((html.match(/type="radio"/g) || []).length, model.itemCount * 3);
  assert.equal((html.match(/value="notrun" checked/g) || []).length, model.itemCount);
  assert.equal((html.match(/type="date"/g) || []).length, model.itemCount);
  assert.equal((html.match(/data-optional="1"/g) || []).length, model.optionalCount);
  for (const id of ['id="verdict"', 'id="reset-sheet"', 'id="print-sheet"', 'id="decision-result"']) assert.ok(html.includes(id), id);
  assert.match(html, /aria-label="Date checked, item 1"/);
});

test("the verdict function inside the page is the one the tests run", () => {
  const script = readinessSheetScript();
  const source = /var readinessVerdict = (function readinessVerdict[\s\S]*?\n\});/.exec(script)?.[1];
  assert.ok(source, "the function is written into the script");
  const inPage = vm.runInNewContext(`(${source})`);
  for (const rows of [[], [{ state: "pass" }], [{ state: "pass" }, { state: "fix" }], [{ state: "pass" }, { state: "notrun", optional: true }], [{ state: "notrun" }]]) {
    assert.deepEqual(JSON.parse(JSON.stringify(inPage(rows))), readinessVerdict(rows));
  }
});

test("in a real browser the page totals NO-GO, then GO, then NO-GO again, and makes no outside request", async (t) => {
  const launched = await launchChromium(cleanups);
  if (!launched.browser) return t.skip(launched.skip);
  const dir = tmp("readiness-sheet-page-");
  const file = join(dir, "sheet.html");
  writeFileSync(file, renderReadinessSheetHtml(sheetOf("std")), "utf8");
  const context = await launched.browser.newContext();
  const page = await context.newPage();
  const outside = [];
  page.on("request", (req) => {
    if (!/^(file|data|about):/.test(req.url())) outside.push(req.url());
  });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  try {
    await page.goto(pathToFileURL(file).href);
    const bar = page.locator("#verdict");
    assert.match(await bar.innerText(), /^NO-GO: \d+ not run/);
    assert.equal(await page.locator("#decision-result").innerText(), "NO-GO");

    const rows = page.locator("tr[data-row]");
    const count = await rows.count();
    for (let i = 0; i < count; i += 1) {
      const row = rows.nth(i);
      if ((await row.getAttribute("data-optional")) === "1") continue;
      await row.locator('input[value="pass"]').check();
    }
    assert.match(await bar.innerText(), /^GO: every item that applies is PASS\./);
    assert.equal(await page.locator("#decision-result").innerText(), "GO");
    assert.equal(await bar.getAttribute("class"), "verdict go");
    assert.match(await rows.first().locator("input.date").inputValue(), /^\d{4}-\d{2}-\d{2}$/, "marking an item fills today's date");

    await rows.nth(0).locator('input[value="fix"]').check();
    assert.match(await bar.innerText(), /^NO-GO: 1 to fix/);
    assert.equal(await rows.nth(0).getAttribute("data-state"), "fix");

    await page.locator("#reset-sheet").click();
    assert.match(await bar.innerText(), /^NO-GO/);
    assert.equal(await rows.first().locator("input.date").inputValue(), "");

    const blocked = await page.evaluate(() => fetch("http://127.0.0.1:9/").then(() => "sent", () => "blocked"));
    assert.equal(blocked, "blocked", "the page's own policy refuses a connection");
    assert.deepEqual(outside, [], "no request left the page");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

// ── Word and PDF ────────────────────────────────────────────────────────────

test("the Word and PDF versions are valid files", () => {
  const model = sheetOf("std");
  assert.deepEqual(checkDocxPackage(renderReadinessSheetDocxBuffer(model)), []);
  const pdf = renderReadinessSheetPdfBuffer(model);
  assert.match(pdf.subarray(0, 8).toString("latin1"), /^%PDF-1\.4/);
  assert.deepEqual([...READINESS_SHEET_FORMATS], ["docx", "pdf", "html", "md"]);
  assert.equal(normalizeReadinessSheetFormat("markdown"), "md");
  assert.equal(normalizeReadinessSheetFormat("xlsx"), null);
});

// ── The export function, the route, and the command line ────────────────────

test("renderGeneratedLabReadinessSheet makes each format, applies replacements, and refuses an unknown format or lab", () => {
  const labId = ctx.labs.std.labId;
  const types = { docx: /wordprocessingml/, pdf: /application\/pdf/, html: /text\/html/, md: /text\/markdown/ };
  for (const [format, type] of Object.entries(types)) {
    const out = renderGeneratedLabReadinessSheet(ctx.generatedRoot, labId, format);
    assert.equal(out.status, 200, format);
    assert.match(out.contentType, type);
    assert.equal(out.ext, format);
    assert.match(out.baseName, / - Readiness sheet$/);
  }
  const md = renderGeneratedLabReadinessSheet(ctx.generatedRoot, labId, "md", { Retail: "Fabrikam Stores" });
  assert.match(md.text, /Fabrikam Stores/);
  assert.equal(renderGeneratedLabReadinessSheet(ctx.generatedRoot, labId, "xlsx").status, 400);
  assert.equal(renderGeneratedLabReadinessSheet(ctx.generatedRoot, "no-such-lab", "md").status, 404);
});

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

async function startServer(storageRoot) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let stderr = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", PORTAL_AUTH_DISABLED: "true", AZURE_KEYVAULT_URL: "", PORTAL_STORAGE_ROOT: storageRoot, FEATURE_TOUR_SCREENSHOTS_DIR: "", LAB_BUILDER_LINK_CHECK: "off", LAB_BUILDER_LLM: "off" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  cleanups.push(() => child.kill());
  const deadline = Date.now() + 90000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${stderr.slice(-800)}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
  return base;
}

test("the export route serves each Readiness sheet format and validates the format and the lab", async () => {
  const base = await startServer(ctx.storageRoot);
  const labId = ctx.labs.std.labId;
  const url = (format, id = labId, prefix = "/api/lab-builder/generated") => `${base}${prefix}/${encodeURIComponent(id)}/export?format=${format}`;
  const expected = {
    "readiness-sheet-docx": [/wordprocessingml\.document/, "docx"],
    "readiness-sheet-pdf": [/application\/pdf/, "pdf"],
    "readiness-sheet-html": [/text\/html/, "html"],
    "readiness-sheet-md": [/text\/markdown/, "md"],
    "readiness-sheet-markdown": [/text\/markdown/, "md"],
  };
  for (const prefix of ["/api/lab-builder/generated", "/api/generated-labs"]) {
    for (const [format, [type, ext]] of Object.entries(expected)) {
      const res = await fetch(url(format, labId, prefix));
      assert.equal(res.status, 200, `${prefix} ${format}`);
      assert.match(res.headers.get("content-type") || "", type);
      assert.match(res.headers.get("content-disposition") || "", new RegExp(`Readiness sheet\\.${ext}`));
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      const body = Buffer.from(await res.arrayBuffer());
      if (ext === "docx") assert.deepEqual(checkDocxPackage(body), []);
      if (ext === "pdf") assert.match(body.subarray(0, 8).toString("latin1"), /^%PDF-1\.4/);
      if (ext === "html") assert.match(body.toString("utf8"), /Content-Security-Policy/);
      if (ext === "md") assert.match(body.toString("utf8"), /^# Readiness sheet/);
    }
  }
  const bad = await fetch(url("readiness-sheet-xlsx"));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /readiness-sheet-docx/);
  assert.equal((await fetch(url("readiness-sheet-"))).status, 400);
  assert.equal((await fetch(url("readiness-sheet-docx", "no-such-lab"))).status, 404);
  assert.equal((await fetch(url("readiness-sheet-docx", "bad%20id"))).status, 400);
  assert.equal((await fetch(url("admin-guide-md"))).status, 200, "the administrator guide route is unchanged");
});

test("the lab panel's 'For the administrator' group offers the Readiness sheet, and its button downloads the chosen format", async () => {
  const toasts = [];
  const downloads = [];
  const fetches = [];
  const context = vm.createContext({
    window: {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async (url) => {
      fetches.push(String(url));
      return { ok: true, status: 200, blob: async () => new Blob(["x"], { type: "text/html" }), json: async () => ({}) };
    },
    escapeHtml: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    toast: (message, kind) => toasts.push([message, kind]),
    lbDownloadText: (name, data, mime) => downloads.push([name, mime]),
    URL, Blob, console, setTimeout, clearTimeout,
  });
  vm.runInContext(readFileSync(join(PORTAL_ROOT, "public", "generated-labs.js"), "utf8"), context);
  vm.runInContext("globalThis.__ui = { lbGeneratedActionButtonsHtml, lbDownloadReadinessSheet, lbReadinessSheetFormatFor };", context);
  const ui = context.__ui;
  const html = ui.lbGeneratedActionButtonsHtml("my-lab-slug", "Fabrikam Copilot Readiness Lab", { scopePrefix: "lb-zip-fmt-item" });
  const visible = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(visible, /Readiness sheet Mark each checklist item PASS, FIX, or NOT RUN/);
  assert.match(visible, /Download readiness sheet/);
  assert.equal((html.match(/data-gen-action="export-readiness-sheet"/g) || []).length, 1);
  const adminGroup = /aria-labelledby="lb-zip-fmt-item-admin-my-lab-slug-title"[\s\S]*?<\/section>|aria-labelledby="lb-zip-fmt-item-admin-my-lab-slug-title"[\s\S]*$/.exec(html)?.[0] || "";
  assert.match(adminGroup, /lb-readiness-group/, "the sheet sits in the administrator group");
  const picker = html.match(/<select[^>]*data-readiness-format-select[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...picker.matchAll(/<option value="([a-z]+)">/g)].map((m) => m[1]), ["html", "docx", "pdf", "md"]);
  assert.doesNotMatch(visible, /my-lab-slug/, "no id in the visible words");

  await ui.lbDownloadReadinessSheet("my-lab-slug", "pdf");
  assert.match(fetches.at(-1), /\/my-lab-slug\/export\?format=readiness-sheet-pdf$/);
  assert.deepEqual(downloads.at(-1).slice(0, 1), ["Lab - Readiness sheet.pdf"]);
  assert.equal(toasts.at(-1)[1], "success");
  await ui.lbDownloadReadinessSheet("my-lab-slug", "nope");
  assert.match(fetches.at(-1), /format=readiness-sheet-html$/, "an unknown format falls back to the web page");
  assert.equal(ui.lbReadinessSheetFormatFor({ closest: () => ({ querySelector: () => ({ value: "DOCX" }) }) }), "docx");
  assert.equal(ui.lbReadinessSheetFormatFor({ closest: () => ({ querySelector: () => ({ value: "exe" }) }) }), "html");
});

test("the command line writes the sheet in each format and fails plainly", () => {
  const cli = join(REPO_ROOT, "tools", "lab-builder", "export-readiness-sheet.mjs");
  const out = tmp("readiness-sheet-cli-");
  const dir = ctx.labs.std.outputDir;
  const before = readFileSync(join(dir, "index.md"), "utf8");
  const run = (args) => execFileSync(process.execPath, [cli, ...args], { cwd: REPO_ROOT, encoding: "buffer", env: { ...process.env, LAB_BUILDER_LINK_CHECK: "off" }, stdio: ["ignore", "pipe", "pipe"] });
  const fails = (args) => {
    try {
      run(args);
    } catch (err) {
      return { status: err.status, stderr: err.stderr.toString("utf8") };
    }
    return { status: 0, stderr: "" };
  };
  const docx = join(out, "sheet.docx");
  run(["--lab", dir, "--out", docx]);
  assert.deepEqual(checkDocxPackage(readFileSync(docx)), []);
  assert.match(run(["--lab", dir, "--format", "html", "--out", "-"]).toString("utf8"), /<!DOCTYPE html>[\s\S]*Content-Security-Policy/);
  assert.match(run(["--lab", dir, "--format", "md", "--out", "-"]).toString("utf8"), /^# Readiness sheet/);
  assert.equal(readFileSync(join(dir, "index.md"), "utf8"), before, "nothing is written to the lab");
  assert.match(fails([]).stderr, /--lab is required/);
  assert.match(fails(["--lab", dir, "--format", "xlsx"]).stderr, /--format must be one of docx, pdf, html, md/);
  assert.match(fails(["--nope"]).stderr, /Unknown flag --nope/);
});
