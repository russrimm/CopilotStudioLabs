#!/usr/bin/env node
/**
 * Deck fidelity check: scores finished .pptx files against the owner's reference decks (see docs/deck-design-guide.md and
 * tools/lab-builder/reference/deck-profile.json). Pure Node. Exit code 1 when any deck fails.
 *
 *   node tools/lab-builder/deck-fidelity.mjs path/to/deck.pptx
 *   node tools/lab-builder/deck-fidelity.mjs path/to/folder --family training --warnings
 *   node tools/lab-builder/deck-fidelity.mjs path --json --metrics
 *
 * `check-deck-design.mjs --strict` runs this and the hard checks (overflow, font size, overlap, alt text, contrast) together.
 */

import fs from "node:fs";
import path from "node:path";
import { guessFamily, readDeck, scoreDeck, formatFidelity } from "./lib/deck-fidelity.mjs";

const args = process.argv.slice(2);
const familyAt = args.indexOf("--family");
const familyArg = familyAt >= 0 ? args[familyAt + 1] : "auto";
const flags = new Set(args.filter((a) => a.startsWith("--")));
const targets = args.filter((a, i) => !a.startsWith("--") && !(familyAt >= 0 && i === familyAt + 1));
if (flags.has("--help") || !targets.length) {
  console.log("Usage: node tools/lab-builder/deck-fidelity.mjs <deck.pptx|folder>... [--family training|lab|auto] [--warnings] [--metrics] [--json]");
  process.exit(targets.length ? 0 : 1);
}

function decksUnder(target) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return /\.pptx$/i.test(full) ? [full] : [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : decksUnder(path.join(full, e.name))));
}

const files = targets.flatMap(decksUnder);
if (!files.length) {
  console.error("No .pptx files found.");
  process.exit(1);
}
let failed = 0;
const out = [];
for (const file of files) {
  const deck = readDeck(fs.readFileSync(file));
  const family = familyArg === "auto" ? guessFamily(file, deck) : familyArg;
  const result = scoreDeck(deck, { family });
  if (!result.pass) failed += 1;
  out.push({ file, ...result, metrics: flags.has("--metrics") ? result.metrics : undefined });
  if (!flags.has("--json")) {
    console.log(`${path.basename(file)}: ${formatFidelity(result, { warnings: flags.has("--warnings") })}`);
    if (flags.has("--metrics")) console.log(JSON.stringify(result.metrics, null, 2).replace(/^/gm, "  "));
  }
}
if (flags.has("--json")) console.log(JSON.stringify(out, null, 2));
else console.log(`${files.length} deck(s) scored, ${failed} failed fidelity.`);
process.exit(failed ? 1 : 0);
