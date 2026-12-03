#!/usr/bin/env node
/**
 * Regenerate the pre-lab training decks that are stored with generated labs, with the current deck code, and run the
 * quality gates on every deck. Generated labs are local data (the generated-labs folder is not committed), so this is a
 * local refresh, never a commit.
 *
 *   node tools/lab-builder/regenerate-decks.mjs --lab <lab-id|id,id|all> --root <generated-labs folder> --out <folder>
 *   node tools/lab-builder/regenerate-decks.mjs --lab all --root D:\repos\CopilotStudioLabs\generated-labs --out C:\temp\decks
 *   node tools/lab-builder/regenerate-decks.mjs --lab <id> --root <folder> --in-place        write into <lab>/training/
 *
 * By default the decks are written to a new folder (--out, default ./regenerated-decks-<time>) and the labs are not
 * touched. --in-place refreshes <lab>/training/ through the portal's own writer (decks plus training.json) and is the only
 * way this tool writes into a lab. The root is --root, then the GENERATED_LABS_DIR variable, then <repo>/generated-labs.
 * A new output folder inside the labs root is refused.
 *
 * Gates, on every regenerated deck (the same two structural gates as check-deck-design.mjs, no PowerPoint needed):
 *   hard checks (overflow, minimum size, overlap, alt text, contrast) and fidelity to the reference standard.
 * A deck whose only fidelity failure is a missing validation date is counted as a data gap, not a layout problem: it
 * fails the run only with --strict. The visual gate needs desktop PowerPoint; run it on the output folder, or pass
 * --visual to run it here:
 *   node tools/lab-builder/visual-qa.mjs <out> --out <out>\visual-qa
 *
 * Exit code 1 when any deck has a hard problem or a fidelity failure (other than a data gap), or when a lab cannot be built.
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { auditPptx, formatQaProblems } from "./lib/deck-qa.mjs";
import { guessFamily, readDeck, scoreDeck } from "./lib/deck-fidelity.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const args = process.argv.slice(2);
const valueOf = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(name);

if (flag("--help") || !valueOf("--lab")) {
  console.log("Usage: node tools/lab-builder/regenerate-decks.mjs --lab <id|id,id|all> [--root <generated-labs>] [--out <folder> | --in-place] [--theme <auto|purple-pink|teal-amber|blue-orange|brand>] [--strict] [--visual] [--json]");
  process.exit(valueOf("--lab") ? 0 : 1);
}

// --theme builds the decks in another PowerPoint theme than the lab's own, into a new folder: the lab is never changed, so it cannot be combined with --in-place.
const themeFlag = valueOf("--theme");
if (themeFlag && flag("--in-place")) {
  console.error("--theme writes new decks to --out and never changes a lab, so it cannot be used with --in-place.");
  process.exit(1);
}

const root = path.resolve(valueOf("--root") || process.env.GENERATED_LABS_DIR || path.join(repo, "generated-labs"));
if (!fs.existsSync(root)) {
  console.error(`The generated labs folder was not found: ${root}\nPass --root <folder> or set GENERATED_LABS_DIR.`);
  process.exit(1);
}
const inPlace = flag("--in-place");
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const out = path.resolve(valueOf("--out") || path.join(process.cwd(), `regenerated-decks-${stamp}`));
const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
if (!inPlace && inside(out, root)) {
  console.error(`Refusing to write the new decks inside the labs folder (${out}). Choose another --out, or pass --in-place to refresh the labs themselves.`);
  process.exit(1);
}

const portal = (name) => import(pathToFileURL(path.join(repo, "portal", "lib", "lab-builder", name)).href);
const { buildLabTrainingDecks, writeGeneratedLabTrainingDecks, TRAINING_STATE_FILE } = await portal("training-decks.js");
const { normalizeDeckTheme } = await portal("deck-theme.js");
let theme = null;
if (themeFlag) {
  try {
    theme = normalizeDeckTheme(themeFlag, "--theme");
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

const wanted = valueOf("--lab");
const labDirs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(root, e.name, "index.md")) && fs.existsSync(path.join(root, e.name, "manifest.json")))
  .map((e) => e.name)
  .filter((name) => wanted === "all" || wanted.split(",").map((s) => s.trim()).includes(name));
const missing = wanted === "all" ? [] : wanted.split(",").map((s) => s.trim()).filter((id) => !labDirs.includes(id));
if (missing.length) console.error(`Not found under ${root}: ${missing.join(", ")}`);
if (!labDirs.length) {
  console.error("No labs matched.");
  process.exit(1);
}

const totals = { labs: 0, decks: 0, pass: 0, dataGap: 0, fail: 0, buildErrors: 0 };
const report = [];
for (const labId of labDirs) {
  const labDir = path.join(root, labId);
  const folder = inPlace ? path.join(labDir, "training") : path.join(out, labId);
  const entry = { lab: labId, folder, decks: [] };
  report.push(entry);
  try {
    let files;
    if (inPlace) {
      const { summary } = writeGeneratedLabTrainingDecks(labDir, { force: true });
      files = summary.decks.map((d) => path.join(folder, d.fileName));
    } else {
      const manifest = theme ? { ...JSON.parse(fs.readFileSync(path.join(labDir, "manifest.json"), "utf8")) } : null;
      if (manifest) manifest.request = { ...(manifest.request || {}), deckTheme: theme };
      const { decks } = buildLabTrainingDecks(labDir, manifest ? { manifest } : {});
      fs.mkdirSync(folder, { recursive: true });
      files = decks.map((d) => {
        const file = path.join(folder, d.descriptor.fileName);
        fs.writeFileSync(file, d.buffer);
        return file;
      });
    }
    totals.labs += 1;
    for (const file of files) {
      const buffer = fs.readFileSync(file);
      const qa = auditPptx(buffer);
      const deck = readDeck(buffer);
      const fidelity = scoreDeck(deck, { family: guessFamily(file, deck) });
      const dataGapOnly = !fidelity.pass && fidelity.failures.every((f) => f.rule === "accuracy-date");
      const status = qa.problems.length || (!fidelity.pass && !dataGapOnly) ? "fail" : dataGapOnly ? "data-gap" : "pass";
      totals.decks += 1;
      totals[status === "fail" ? "fail" : status === "data-gap" ? "dataGap" : "pass"] += 1;
      entry.decks.push({ file: path.basename(file), slides: qa.slides, status, hard: qa.problems.length, score: fidelity.score, family: fidelity.family, failures: fidelity.failures.map((f) => `${f.rule}: ${f.message}`) });
      if (!flag("--json") && status !== "pass") {
        console.log(`  ${status.toUpperCase()} ${labId} / ${path.basename(file)}: hard ${qa.problems.length}, fidelity ${fidelity.score}/100`);
        if (qa.problems.length) console.log(formatQaProblems(qa.problems, 6).replace(/^/gm, "      "));
        for (const f of fidelity.failures) console.log(`      ${f.rule}: ${f.message}`);
      }
    }
    if (!flag("--json")) console.log(`${labId}: ${entry.decks.length} deck(s) ${inPlace ? "refreshed in place" : `written to ${folder}`}, ${entry.decks.filter((d) => d.status === "pass").length} pass`);
  } catch (error) {
    totals.buildErrors += 1;
    entry.error = String(error?.message || error);
    console.error(`${labId}: could not build the decks: ${entry.error}`);
  }
}

if (!inPlace) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "regeneration-report.json"), `${JSON.stringify({ builtAt: new Date().toISOString(), root, totals, labs: report }, null, 2)}\n`);
}

if (flag("--visual")) {
  const target = inPlace ? labDirs.map((id) => path.join(root, id, "training")) : [out];
  for (const folder of target) {
    const run = spawnSync(process.execPath, [path.join(here, "visual-qa.mjs"), folder, "--out", path.join(inPlace ? path.dirname(folder) : out, "visual-qa")], { stdio: "inherit" });
    if (run.status) totals.fail += 1;
  }
}

if (flag("--json")) console.log(JSON.stringify({ root, out: inPlace ? null : out, totals, labs: report }, null, 2));
else {
  console.log(`\n${totals.labs} lab(s), ${totals.decks} deck(s): ${totals.pass} pass, ${totals.dataGap} with a data gap only (no validation date), ${totals.fail} fail, ${totals.buildErrors} lab(s) could not be built.`);
  if (!flag("--visual")) console.log(`Visual gate (needs PowerPoint): node tools/lab-builder/visual-qa.mjs "${inPlace ? "<lab>\\training" : out}" --out "${inPlace ? "<lab>" : out}\\visual-qa"`);
}
process.exit(totals.fail || totals.buildErrors || (flag("--strict") && totals.dataGap) ? 1 : 0);
