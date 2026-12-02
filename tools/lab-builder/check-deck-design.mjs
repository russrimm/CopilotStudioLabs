#!/usr/bin/env node
/**
 * Deck design check: the two structural gates for a PowerPoint deck, in one command. Pure Node; nothing is rendered,
 * written, or fetched.
 *
 *   1. Hard checks (deck-qa.mjs): text overflow, text under the minimum size, overlapping text, missing alt text, low contrast.
 *   2. Fidelity (deck-fidelity.mjs): how close the deck is to the owner's reference decks: slide roles, action titles,
 *      layout variety, fill, notes, no cut text or raw markdown, footer and number, palette.
 *
 *   node tools/lab-builder/check-deck-design.mjs path/to/deck.pptx
 *   node tools/lab-builder/check-deck-design.mjs path/to/lab-folder        every .pptx in training/ and topics/
 *   node tools/lab-builder/check-deck-design.mjs path --strict             a fidelity failure also fails the run
 *   node tools/lab-builder/check-deck-design.mjs path --family lab|training|auto --warnings --json --metrics
 *
 * Exit code 1 when any file has a hard problem, or (with --strict) fails fidelity. Without --strict the fidelity verdict is
 * printed but only the hard problems fail the run. Warnings never fail it. Rendered pictures are a separate gate:
 * tools/lab-builder/visual-qa.mjs.
 */

import fs from "node:fs";
import path from "node:path";
import { auditPptx, formatQaProblems } from "./lib/deck-qa.mjs";
import { guessFamily, readDeck, scoreDeck, formatFidelity } from "./lib/deck-fidelity.mjs";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--") && !/^--family=/.test(a)));
const familyArg = (() => {
  const eq = args.find((a) => /^--family=/.test(a));
  if (eq) return eq.split("=")[1];
  const i = args.indexOf("--family");
  return i >= 0 ? args[i + 1] : "auto";
})();
const valueOfFamily = args.indexOf("--family");
const targets = args.filter((a, i) => !a.startsWith("--") && !(valueOfFamily >= 0 && i === valueOfFamily + 1));
if (flags.has("--help") || !targets.length) {
  console.log("Usage: node tools/lab-builder/check-deck-design.mjs <deck.pptx|folder>... [--strict] [--family training|lab|auto] [--json] [--warnings] [--metrics] [--no-fidelity]");
  process.exit(targets.length ? 0 : 1);
}

function decksUnder(target) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return /\.pptx$/i.test(full) ? [full] : [];
  return fs
    .readdirSync(full, { withFileTypes: true })
    .flatMap((entry) => (entry.name === "node_modules" ? [] : decksUnder(path.join(full, entry.name))));
}

const files = targets.flatMap(decksUnder);
if (!files.length) {
  console.error("No .pptx files found.");
  process.exit(1);
}

let failed = 0;
const report = [];
for (const file of files) {
  const buffer = fs.readFileSync(file);
  const result = auditPptx(buffer);
  let fidelity = null;
  if (!flags.has("--no-fidelity")) {
    const deck = readDeck(buffer);
    const family = familyArg === "auto" ? guessFamily(file, deck) : familyArg;
    fidelity = scoreDeck(deck, { family });
  }
  const failsFidelity = Boolean(fidelity && !fidelity.pass && flags.has("--strict"));
  report.push({ file, slides: result.slides, problems: result.problems, warnings: result.warnings, fidelity: fidelity && { family: fidelity.family, score: fidelity.score, pass: fidelity.pass, failures: fidelity.failures, warnings: fidelity.warnings, metrics: flags.has("--metrics") ? fidelity.metrics : undefined } });
  if (result.problems.length || failsFidelity) failed += 1;
  if (!flags.has("--json")) {
    const status = result.problems.length ? `${result.problems.length} problem(s)` : "ok";
    console.log(`${path.basename(file)}: ${result.slides} slides, ${status}, ${result.warnings.length} warning(s)`);
    if (result.problems.length) console.log(formatQaProblems(result.problems).replace(/^/gm, "  "));
    if (flags.has("--warnings")) for (const w of result.warnings) console.log(`  ${w.slide}: [${w.rule}] ${w.message}`);
    if (fidelity) console.log(formatFidelity(fidelity, { warnings: flags.has("--warnings") }).replace(/^/gm, "  "));
    if (fidelity && flags.has("--metrics")) console.log(JSON.stringify(fidelity.metrics, null, 2).replace(/^/gm, "  "));
  }
}
if (flags.has("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(`${files.length} deck(s) checked, ${failed} with problems.`);
process.exit(failed ? 1 : 0);
