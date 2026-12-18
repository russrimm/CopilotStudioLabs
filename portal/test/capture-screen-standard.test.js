/**
 * The strict screen standard in the portal (companion 1.8.15): a Learn-only slot is planned against the whole procedure of its module, a picture whose page was not the
 * screen the step describes is never kept, two different steps never keep the same picture, and the read-only audit lists what is wrong. Everything runs against throwaway
 * folders with a small Power Apps lab shaped like the owner's (the first step of four topics says "Sign in to Power Apps.").
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildLabJobPlan } from "../lib/capture/plan.js";
import { createScreenshotStore } from "../lib/capture/screenshot-store.js";
import { makePng } from "../../tools/screenshot-capture/test/fixtures/png.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "..", "..");
const LAB = "power-apps-pilot";
const APPS = "custom-microsoft-power-apps";
const cleanups = [];
const ctx = {};

const topics = [
  { id: "learn-power-apps-maker-canvas-apps-create-blank-app", name: "Create a blank canvas app from scratch", steps: ["Sign in to [Power Apps](https://make.powerapps.com/).", "In the left navigation pane, select **Create**, and then select **Create from blank**.", "In the **Start with a blank canvas** dialog, choose the app size."] },
  { id: "learn-power-apps-maker-canvas-apps-add-screen-context-variables", name: "Add and navigate screens in canvas apps", steps: ["Sign in to [Power Apps](https://make.powerapps.com/).", "Create a canvas app or open one for editing.", "On the [command bar](https://learn.microsoft.com/x), select **New screen**, and then select a screen layout."] },
  { id: "learn-power-apps-maker-canvas-apps-app-from-sharepoint", name: "Create a canvas app with data from a list", steps: ["Sign in to [Power Apps](https://make.powerapps.com/).", "From the home screen, select **Start with data**.", "On the **Create an app** page, select **SharePoint**."] },
  { id: "learn-power-apps-maker-canvas-apps-customize-forms-sharepoint", name: "Customize forms in canvas apps", steps: ["Sign in to [Power Apps](https://make.powerapps.com/), and then open the app that you generated and customized.", "In the left navigation bar, type or paste **D** in the search bar."] },
];

function buildLab(root) {
  const dir = join(root, LAB);
  mkdirSync(join(dir, "assets"), { recursive: true });
  const modules = topics.map((t, i) => ({ id: t.id, name: t.name, product: APPS, order: i + 1, stepOrder: i + 1, stepLabel: `Step ${i + 1}`, role: "level", level: 200, minutes: 20, sources: [], steps: { source: "doc-derived" } }));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ title: "Pilot", product: APPS, products: [APPS], generatedAt: "2026-12-18T00:00:00.000Z", modules }));
  const md = topics.map((t, i) => `### Step ${i + 1} - ${t.name}\n\n**Do this**\n\n${t.steps.map((s, n) => `${n + 1}. ${s}`).join("\n")}\n`).join("\n");
  writeFileSync(join(dir, "index.md"), `# Pilot\n\n${md}`);
  const shots = topics.flatMap((t, i) => [
    {
      id: i + 1,
      slot: `${t.id}-start`,
      feature: t.id,
      filename: `${t.id}-start.png`,
      section: "learn",
      labSection: `Step ${i + 1} - ${t.name}`,
      instructions: [`Follow step 1 of this module: ${t.steps[0].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")}`, "Stop on the screen it opens and capture it."],
      alt: `The screen where the "${t.name}" procedure starts, with the control named in its first step visible.`,
      caption: `Where "${t.name}" starts`,
      kind: "ui-location",
      figure: `${i + 1}.1`,
      status: "pending",
      product: APPS,
    },
  ]);
  writeFileSync(join(dir, "shots.json"), JSON.stringify({ lab: LAB, startUrl: "https://make.powerapps.com/", assetsDir: "assets", shots }));
  // The audit reads the lab's saved shot list where a built lab keeps it.
  mkdirSync(join(dir, "screenshots"), { recursive: true });
  writeFileSync(join(dir, "screenshots", "shots.json"), JSON.stringify({ lab: LAB, startUrl: "https://make.powerapps.com/", assetsDir: "assets", shots }));
  return dir;
}

before(() => {
  ctx.root = mkdtempSync(join(tmpdir(), "capture-screen-standard-"));
  cleanups.push(() => rmSync(ctx.root, { recursive: true, force: true }));
  ctx.generatedRoot = join(ctx.root, "generated-labs");
  ctx.dataDir = join(ctx.root, "data");
  ctx.libDir = join(ctx.root, "screenshots");
  mkdirSync(ctx.generatedRoot, { recursive: true });
  mkdirSync(join(ctx.dataDir, "capture"), { recursive: true });
  mkdirSync(ctx.libDir, { recursive: true });
  ctx.labDir = buildLab(ctx.generatedRoot);
  ctx.plan = buildLabJobPlan({ generatedRoot: ctx.generatedRoot, labId: LAB, scope: { mode: "all", filenames: [], featureIds: [] }, capturedDir: [ctx.libDir] });
  ctx.store = createScreenshotStore({ generatedRoot: ctx.generatedRoot, captureDir: join(ctx.dataDir, "capture"), capturedDirs: () => ({ primary: ctx.libDir, search: [ctx.libDir] }) });
});

after(() => {
  for (const fn of cleanups.reverse()) {
    try {
      fn();
    } catch {
      /* best effort */
    }
  }
});

const shotFor = (id) => ctx.plan.shots.find((s) => s.filename === `${id}-start.png`);
const evidence = (visibleText, finalUrl = "https://make.powerapps.com/environments/00000000-0000-0000-0000-000000000000/home") => ({
  version: 2,
  finalUrl,
  title: "Power Apps",
  visibleText,
  redaction: { applied: true, masked: 2, controls: 1, lists: 0, listsMasked: 0 },
  signals: { signInVisible: false, accountControl: true },
  capturedAt: new Date().toISOString(),
  executedSteps: 2,
  mode: "autonomous",
});
const HOME = ["Home", "Create", "Learn", "Apps", "Welcome, Russ!", "Start with design", "Start with data", "Start with a plan", "Learning for every level"];
const CREATE = ["Home", "Create", "Apps", "Create an app", "Start from design", "Start from data", "Create from blank"];
const STUDIO = ["Back", "Insert", "Add data", "New screen", "Tree view", "Screens", "Components", "Properties", "Screen1"];

/** What the upload route passes: the plan's own expectation for the slot, never what the companion says. */
function upload(id, bytes, visibleText) {
  const planned = shotFor(id);
  return ctx.store.submit(ctx.store.lab(LAB), planned.filename, bytes, {
    evidence: evidence(visibleText),
    source: "companion",
    defer: true,
    requireEvidence: true,
    requireRedaction: true,
    requireProof: true,
    expect: planned.capture.expect,
    expectedLabels: planned.expectedLabels,
    screenExpectation: planned.capture.learn?.ok ? planned.capture.learn.expectation : null,
    screenVerified: planned.capture.learn?.verified === true && planned.capture.learn?.kind !== "result",
  });
}

test("the plan reads the whole procedure of each topic: the screen of the first step that does more than sign in, never the home page for the owner's four topics", () => {
  const screens = Object.fromEntries(topics.map((t) => [t.id.replace("learn-power-apps-maker-canvas-apps-", ""), shotFor(t.id).capture.learn]));
  assert.equal(screens["create-blank-app"].screen, "create");
  assert.equal(screens["add-screen-context-variables"].screen, "studio");
  assert.equal(screens["app-from-sharepoint"].screen, "create");
  assert.equal(screens["customize-forms-sharepoint"].screen, "studio");
  for (const learn of Object.values(screens)) {
    assert.equal(learn.ok, true);
    assert.equal(learn.expectation.start, false, "none of these steps is about the start page");
    assert.ok(learn.expectation.defining.length >= 2);
  }
  assert.deepEqual(screens["add-screen-context-variables"].expectation.absent, ["Learning for every level"]);
});

test("a picture of the home page for a step about the editor is not kept: the owner's four identical pictures end with none kept", () => {
  const studio = topics[1].id;
  const home = makePng({ mode: "ui", seed: 7 });
  const rejected = upload(studio, home, HOME);
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.outcome, "rejected");
  assert.equal(rejected.body.code, "wrong-screen");
  assert.match(rejected.body.message, /still the product's start page/);
  // Nothing was written for the slot: it stays a placeholder.
  const stored = ctx.store.lab(LAB).state().shots.find((s) => s.filename === `${studio}-start.png`);
  assert.equal(stored.captured, false);
  // Four slots, one picture of the home page: not one of them is kept.
  for (const t of topics) assert.equal(upload(t.id, home, HOME).body.outcome, "rejected", t.id);
});

test("a page that shows every name of the screen is kept, with the matched names on its record, and the Create page is not the editor", () => {
  const studio = topics[1].id;
  const wrongPage = upload(studio, makePng({ mode: "ui", seed: 11 }), CREATE);
  assert.equal(wrongPage.body.outcome, "rejected", "the Create page is not Power Apps Studio");
  const kept = upload(studio, makePng({ mode: "ui", seed: 12 }), STUDIO);
  assert.ok(["accepted", "needs-review"].includes(kept.body.outcome), JSON.stringify(kept.body).slice(0, 300));
  assert.equal(kept.body.verification.screenMatch.verdict, "match");
  assert.deepEqual(kept.body.verification.screenMatch.matched, ["Tree view", "Properties", "Add data"]);
  assert.match(kept.body.verification.screenMatch.text, /^Matched Power Apps Studio: the page shows “Tree view”/);
});

test("two different steps never keep the same picture; the later one is not kept, with the reason, unless both describe the same screen", () => {
  const same = makePng({ mode: "ui", seed: 21 });
  // The Create page for "Create from blank", and the same bytes for the editor step: two different screens, so the second is not kept.
  const one = upload(topics[0].id, same, CREATE);
  assert.ok(["accepted", "needs-review"].includes(one.body.outcome), JSON.stringify(one.body).slice(0, 300));
  const other = upload(topics[1].id, same, STUDIO);
  assert.equal(other.body.outcome, "rejected");
  assert.equal(other.body.code, "duplicate-picture");
  assert.match(other.body.message, /Two different steps cannot show the reader the same picture/);
  const heldNow = readFileSync(join(ctx.labDir, "assets", `${topics[1].id}-start.png`));
  assert.notDeepEqual(heldNow, same, "the later step does not hold the duplicate (it holds the editor picture from the earlier test, or nothing)");
  // "Start with data" is also the Create page: the same screen for a different step may share the picture.
  const sharing = upload(topics[2].id, same, CREATE);
  assert.ok(["accepted", "needs-review"].includes(sharing.body.outcome), JSON.stringify(sharing.body).slice(0, 300));
});

test("the audit lists the duplicates and the start pages held for deeper steps, writes nothing, and proposes the labs to retake", () => {
  const dir = join(ctx.root, "audit-labs");
  mkdirSync(dir, { recursive: true });
  const labDir = buildLab(dir);
  const home = makePng({ mode: "ui", seed: 31 });
  for (const t of topics) writeFileSync(join(labDir, "assets", `${t.id}-start.png`), home);
  const retake = join(ctx.root, "out", "retake.json");
  const run = spawnSync(process.execPath, ["tools/lab-builder/check-picture-screens.mjs", `--root=${dir}`, `--data=${ctx.dataDir}`, "--json", `--retake-list=${retake}`, "--fail"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(run.status, 1, "the exit code says something is suspect");
  const report = JSON.parse(run.stdout);
  assert.equal(report.summary.pictures, 4);
  const duplicates = report.findings.filter((f) => f.kinds.includes("duplicate"));
  assert.equal(duplicates.length, 3, "three of the four hold the picture the first one holds");
  assert.ok(report.findings.every((f) => f.level === "definite" || f.kinds.includes("unproven")));
  const proposal = JSON.parse(readFileSync(retake, "utf8"));
  assert.equal(proposal.labs[0].labId, LAB);
  assert.ok(proposal.labs[0].filenames.length >= 3);
  assert.match(proposal.proposal, /Nothing was changed/);
  // Read only: the pictures are still there, unchanged.
  assert.deepEqual(readFileSync(join(labDir, "assets", `${topics[0].id}-start.png`)), home);
  const refused = spawnSync(process.execPath, ["tools/lab-builder/check-picture-screens.mjs", `--root=${dir}`, `--data=${ctx.dataDir}`, `--report=${join(REPO_ROOT, "x-report.md")}`], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(refused.status, 2, "a report is never written inside the repository");
});
