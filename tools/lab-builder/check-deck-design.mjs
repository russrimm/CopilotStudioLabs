#!/usr/bin/env node
/**
 * Deck design check: audits PowerPoint files (or every .pptx under a folder) for text overflow, text under the minimum
 * size, overlapping text, missing alt text, and low contrast. Pure Node; nothing is rendered, written, or fetched.
 *
 *   node tools/lab-builder/check-deck-design.mjs path/to/deck.pptx
 *   node tools/lab-builder/check-deck-design.mjs path/to/lab-folder        every .pptx in training/ and topics/
 *   node tools/lab-builder/check-deck-design.mjs path --json --warnings
 *
 * Exit code 1 when any file has a problem. Warnings (sparse or dense slides, missing notes) never fail the check.
 */

import fs from "node:fs";
import path from "node:path";
import { auditPptx, formatQaProblems } from "./lib/deck-qa.mjs";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const targets = args.filter((a) => !a.startsWith("--"));
if (flags.has("--help") || !targets.length) {
  console.log("Usage: node tools/lab-builder/check-deck-design.mjs <deck.pptx|folder>... [--json] [--warnings]");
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
  const result = auditPptx(fs.readFileSync(file));
  report.push({ file, slides: result.slides, problems: result.problems, warnings: result.warnings });
  if (result.problems.length) failed += 1;
  if (!flags.has("--json")) {
    const status = result.problems.length ? `${result.problems.length} problem(s)` : "ok";
    console.log(`${path.basename(file)}: ${result.slides} slides, ${status}, ${result.warnings.length} warning(s)`);
    if (result.problems.length) console.log(formatQaProblems(result.problems).replace(/^/gm, "  "));
    if (flags.has("--warnings")) for (const w of result.warnings) console.log(`  ${w.slide}: [${w.rule}] ${w.message}`);
  }
}
if (flags.has("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(`${files.length} deck(s) checked, ${failed} with problems.`);
process.exit(failed ? 1 : 0);
