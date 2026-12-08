/**
 * Every lab is built with Microsoft Learn lookups on. Nothing in the wizard, a request, a saved draft or a saved lab can turn them off;
 * only the operator's LAB_BUILDER_LEARN=off can, for tests, CI and an offline demo, and the server says so at start-up.
 *
 * The servers and command-line builds here talk to a fake Learn server on a free port, never to Microsoft.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { LEARN_SWITCH_NAME, learnLookupsEnabled, learnSwitchNotice } from "../lib/lab-builder/learn-switch.js";
import { selectionsFromManifest } from "../lib/lab-builder/generated-labs.js";
import { DRAFT_SCHEMA_VERSION, createDraftStore, migrateDraftRecord, normalizeDraftContent } from "../lib/lab-builder/drafts.js";
import { citedFromCatalogWarning, modulesCitedFromCatalog, modulesNotReadFromLearn, notReadWarning, whyNotRead } from "../lib/lab-builder/steps-provenance.js";
import { generateLab } from "../lib/lab-builder/generator.js";
import { startFakeLearn } from "./fixtures/fake-learn-server.mjs";
import { launchPortal, stopAll } from "./fixtures/portal-process.js";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "..", "..");
const BUILD = join(REPO_ROOT, "tools", "lab-builder", "build.mjs");
const run = promisify(execFile);

const scratch = [];
const fakes = [];
const folder = (label) => {
  const dir = mkdtempSync(join(tmpdir(), `learn-on-${label}-`));
  scratch.push(dir);
  return dir;
};
after(async () => {
  await stopAll();
  for (const fake of fakes) fake.close();
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});
async function fakeLearn() {
  const fake = await startFakeLearn();
  fakes.push(fake);
  return fake;
}

const BODY = { products: ["copilot-studio"], features: ["create-agent"], harness: "standard", includeCore: false, useLlm: false };
const PROCEED = { "steps-not-derived": "proceed-catalog", "steps-fetch-failed": "proceed-catalog" };

async function generate(base, body) {
  const res = await fetch(`${base}/api/lab-builder/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

// ── The switch ───────────────────────────────────────────────────────────────────────────────────

test("lookups are on unless the operator sets LAB_BUILDER_LEARN=off, and the notice says so only then", () => {
  assert.equal(LEARN_SWITCH_NAME, "LAB_BUILDER_LEARN");
  for (const value of [undefined, "", "on", "1", "true", "no", "offline"]) assert.equal(learnLookupsEnabled({ [LEARN_SWITCH_NAME]: value }), true, `value ${JSON.stringify(value)}`);
  for (const value of ["off", "OFF", " Off "]) assert.equal(learnLookupsEnabled({ [LEARN_SWITCH_NAME]: value }), false, `value ${JSON.stringify(value)}`);
  assert.equal(learnSwitchNotice({}), null);
  assert.match(learnSwitchNotice({ [LEARN_SWITCH_NAME]: "off" }), /^LAB_BUILDER_LEARN=off: Microsoft Learn lookups are switched off for every build here/);
});

// ── Nothing saved can say "off" ─────────────────────────────────────────────────────────────────

test("a lab recorded with Learn off opens in Edit selections, and is rebuilt, with Learn on", () => {
  const request = { industry: "retail", roles: [], products: ["copilot-studio"], features: ["create-agent"], level: 100, excluded: [] };
  for (const options of [{ useLearnMcp: false, useLlm: true }, { useLearnMcp: true }, {}, undefined]) {
    assert.equal(selectionsFromManifest({ request, ...(options ? { options } : {}) }).useLearnMcp, true, JSON.stringify(options));
  }
});

test("a draft saved with Learn off resumes with it on, at version 6, and never saves an off again", () => {
  assert.equal(DRAFT_SCHEMA_VERSION, 6);
  const dir = folder("drafts");
  const store = createDraftStore({ dir });
  const content = { selections: { products: ["copilot-studio"], features: ["create-agent"], useLearnMcp: false, useLlm: false }, wizard: { step: 5, furthest: 5 }, labels: {} };
  assert.equal(normalizeDraftContent(content).selections.useLearnMcp, true, "a client that still sends false is overruled");

  const draft = store.create("local", { name: "Saved with the old checkbox cleared", content });
  const file = join(dir, "local", `${draft.id}.json`);
  const record = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...record, schemaVersion: 5, content: { ...record.content, selections: { ...record.content.selections, useLearnMcp: false } } }));
  const before = readFileSync(file, "utf8");
  assert.equal(JSON.parse(before).content.selections.useLearnMcp, false, "the file is shaped the way version 5 wrote it");

  const read = store.get("local", draft.id);
  assert.equal(read.schemaVersion, 6);
  assert.equal(read.content.selections.useLearnMcp, true, "it resumes with Learn lookups on");
  assert.equal(read.content.selections.useLlm, false, "every other choice is untouched");
  assert.equal(readFileSync(file, "utf8"), before, "reading never rewrites the file");

  assert.equal(migrateDraftRecord({ schemaVersion: 5, content: { selections: { useLearnMcp: false } } }).content.selections.useLearnMcp, true);
});

test("the wizard has no control for Learn lookups, and says once where the steps and sources come from", () => {
  const read = (...parts) => readFileSync(join(REPO_ROOT, "portal", "public", ...parts), "utf8");
  const html = read("index.html");
  assert.doesNotMatch(html, /lb-use-learn/);
  assert.equal(html.match(/Steps and sources are read from Microsoft Learn\./g)?.length, 1, "the sentence appears once");
  for (const file of ["lab-builder-wizard.js", "lab-builder-drafts.js"]) {
    const source = read(file);
    assert.doesNotMatch(source, /lb-use-learn/, `${file} does not read the control`);
    assert.doesNotMatch(source, /useLearnMcp/, `${file} neither sends nor saves a Learn setting`);
  }
});

// ── The portal route ─────────────────────────────────────────────────────────────────────────────

test("the route ignores useLearnMcp false: the build reads Learn, and the manifest says so", async () => {
  const fake = await fakeLearn();
  const portal = await launchPortal({ LAB_BUILDER_LEARN: "", LEARN_MCP_URL: fake.endpoint, LAB_BUILDER_VENDOR_DOCS: "off" });
  const sent = await generate(portal.base, { ...BODY, useLearnMcp: false, decisions: PROCEED });
  assert.equal(sent.status, 200, JSON.stringify(sent.body).slice(0, 400));
  assert.equal(sent.body.status, "complete");
  assert.ok(fake.calls.fetch.length > 0, "the page of each module was asked for");
  assert.equal(sent.body.manifest.options.useLearnMcp, true);
  assert.equal(sent.body.manifest.grounding.connected, true);
  assert.doesNotMatch(portal.output(), /LAB_BUILDER_LEARN=off/, "no start-up notice when the switch is not set");
  assert.doesNotMatch(sent.body.warnings.join("\n"), /grounding was skipped/);
});

test("when Learn has no usable page for a module the build asks first, then the lab and the summary say so in plain words", async () => {
  const fake = await fakeLearn();
  const portal = await launchPortal({ LAB_BUILDER_LEARN: "", LEARN_MCP_URL: fake.endpoint, LAB_BUILDER_VENDOR_DOCS: "off" });

  const asked = await generate(portal.base, BODY);
  assert.equal(asked.body.status, "blocked", "no silent fallback to curated steps");
  assert.ok(asked.body.blockers.some((b) => b.code === "steps-not-derived"), JSON.stringify(asked.body.blockers.map((b) => b.code)));

  const done = await generate(portal.base, { ...BODY, decisions: PROCEED });
  assert.equal(done.body.status, "complete");
  const manifest = done.body.manifest;
  assert.equal(manifest.options.useLearnMcp, true);
  assert.equal(manifest.modules[0].steps.source, "catalog-fallback");
  const unread = manifest.grounding.notReadFromLearn;
  assert.ok(unread.length >= 1, "the manifest lists the modules that were not read from a Learn page");
  assert.match(unread[0].why, /^no procedure on its documentation page matched/);
  const summary = done.body.warnings.find((w) => /were not read from a live Microsoft Learn page/.test(w));
  assert.ok(summary, `the build summary names them: ${done.body.warnings.join(" | ")}`);
  assert.ok(summary.includes(unread[0].name) && summary.includes(unread[0].why));
  assert.match(done.body.markdown, /These steps come from this repository's curated catalog, because no procedure on its documentation page matched/, "the lab says so in its own text");
});

test("LAB_BUILDER_LEARN=off builds every lab offline, even for a request that asks for Learn, and the server says so once at start-up", async () => {
  const fake = await fakeLearn();
  const portal = await launchPortal({ LAB_BUILDER_LEARN: "off", LEARN_MCP_URL: fake.endpoint });
  const sent = await generate(portal.base, { ...BODY, useLearnMcp: true });
  assert.equal(sent.body.status, "complete");
  assert.equal(sent.body.manifest.options.useLearnMcp, false);
  assert.deepEqual(fake.calls, { search: [], fetch: [] }, "Microsoft Learn was never contacted");
  const output = await portal.waitForOutput(/LAB_BUILDER_LEARN=off: Microsoft Learn lookups are switched off/);
  assert.equal(output.match(/LAB_BUILDER_LEARN=off/g).length, 1, "one plain line");
});

// ── The command-line builder ─────────────────────────────────────────────────────────────────────

async function cli(args, env) {
  const out = folder("cli");
  try {
    const result = await run(process.execPath, [BUILD, "--features", "create-agent", "--harnesses", "standard", "--no-llm", "--non-interactive", "--out", out, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, LAB_BUILDER_LINK_CHECK: "off", LAB_BUILDER_VENDOR_DOCS: "off", ...env },
      timeout: 120000,
    });
    return { code: 0, stdout: result.stdout, stderr: result.stderr, out };
  } catch (err) {
    return { code: err.code, stdout: err.stdout || "", stderr: err.stderr || "", out };
  }
}
const manifestIn = (out) => JSON.parse(readFileSync(join(out, readdirSync(out)[0], "manifest.json"), "utf8"));

test("a lab built by the command line records Learn on; LAB_BUILDER_LEARN=off turns it off for the CLI, and --no-learn is gone", async () => {
  const fake = await fakeLearn();
  const on = await cli(["--decide", "steps-not-derived=proceed-catalog"], { LAB_BUILDER_LEARN: "", LEARN_MCP_URL: fake.endpoint });
  assert.equal(on.code, 0, `${on.stderr}\n${on.stdout}`);
  assert.equal(manifestIn(on.out).options.useLearnMcp, true);
  assert.ok(fake.calls.fetch.length > 0, "the build read Learn pages");

  const reads = fake.calls.fetch.length;
  const off = await cli([], { LAB_BUILDER_LEARN: "off", LEARN_MCP_URL: fake.endpoint });
  assert.equal(off.code, 0, `${off.stderr}\n${off.stdout}`);
  assert.equal(manifestIn(off.out).options.useLearnMcp, false);
  assert.match(off.stderr, /LAB_BUILDER_LEARN=off: Microsoft Learn lookups are switched off/);
  assert.equal(fake.calls.fetch.length, reads, "an offline build contacts nothing");

  const flag = await cli(["--no-learn"], { LAB_BUILDER_LEARN: "" });
  assert.equal(flag.code, 1);
  assert.match(flag.stderr, /--no-learn was removed\. Labs are always built from Microsoft Learn\./);
  assert.match(flag.stderr, /LAB_BUILDER_LEARN=off/);
});

// ── The library keeps its own option ─────────────────────────────────────────────────────────────

test("generateLab keeps useLearnMcp: false for tests and fixtures, and records what happened", async () => {
  const root = folder("library");
  const offline = await generateLab({ ...BODY }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  assert.equal(offline.status, "complete");
  assert.equal(offline.manifest.options.useLearnMcp, false);
  assert.ok(offline.plan.warnings.some((w) => /grounding was skipped/.test(w)));
});

// ── Which modules were not read from Learn ───────────────────────────────────────────────────────

test("the build summary names the modules whose steps and references did not come from Learn, with a plain reason each", () => {
  const features = [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }, { id: "c", name: "Gamma" }, { id: "d", name: "Delta" }];
  const steps = new Map([
    ["a", { source: "doc-derived", reason: null }],
    ["b", { source: "catalog-fallback", reason: "fetch-failed" }],
    ["c", { source: "catalog-fallback", reason: "conceptual-page-curated" }],
    ["d", { source: "catalog-fallback", reason: "no-doc-url" }],
  ]);
  const list = modulesNotReadFromLearn(features, steps);
  assert.deepEqual(list.map((item) => [item.id, item.reason]), [["b", "fetch-failed"], ["c", "conceptual-page-curated"], ["d", "no-doc-url"]]);
  const text = notReadWarning(list, 4);
  assert.equal(text, "The steps for 3 of 4 modules were not read from a live Microsoft Learn page and come from the curated catalog instead; the lab says so for each one: Beta (its documentation page could not be read); Gamma (its documentation page is conceptual guidance, so the curated steps checked against it are used); Delta (no documentation page is on file for it).");
  assert.equal(notReadWarning([], 4), null);
  assert.match(whyNotRead("something-new"), /no procedure/);

  const grounding = new Map([["a", { learnVerified: true }], ["b", { learnVerified: false }], ["c", { learnVerified: true }]]);
  const cited = modulesCitedFromCatalog(features, grounding);
  assert.deepEqual(cited.map((item) => item.id), ["b", "d"]);
  assert.equal(citedFromCatalogWarning(cited, 4), "The references for 2 of 4 modules are curated catalog links, because the Microsoft Learn search returned nothing relevant for them: Beta, Delta.");
  assert.equal(citedFromCatalogWarning([], 4), null);
});
