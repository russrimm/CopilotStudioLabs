#!/usr/bin/env node
/**
 * Visual quality gate for PowerPoint decks: renders each deck to pictures with PowerPoint (through render-deck-png.ps1,
 * which takes a machine-wide lock so sessions render in turns), measures the pictures, writes a contact sheet per deck,
 * and prints PASS or FAIL with the reasons. It is a local Windows QA aid: it needs desktop PowerPoint, and the portal
 * never calls it (the portal stays pure Node). The structural gate, which needs no PowerPoint, is check-deck-design.mjs.
 *
 *   node tools/lab-builder/visual-qa.mjs path/to/deck.pptx --out C:\temp\qa
 *   node tools/lab-builder/visual-qa.mjs path/to/folder --out C:\temp\qa --width 1280
 *   node tools/lab-builder/visual-qa.mjs --from-png C:\temp\png\DeckName --out C:\temp\qa     pictures already rendered
 *
 * What it measures on each slide picture (numbers in reference/deck-profile.json, measured from the reference decks):
 * the largest blank rectangle in the content area, content density, text or lines against the slide edge, and content
 * running into the footer line. Contact sheets are written to <out>/<deck>-sheet-<n>.png (nine slides each, the slide
 * number in the corner, a red frame on a slide that failed); open them and LOOK before you claim how a deck looks.
 *
 * Exit code 1 when any deck fails, or when a render fails (for example PowerPoint is open on someone's screen).
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createImage, decodePng, encodePng, blit, drawNumber, fillRect, resizeImage, strokeRect } from "./lib/png-tools.mjs";
import { analyzeSlide, judgeDeck } from "./lib/visual-metrics.mjs";
import { loadDeckProfile } from "./lib/deck-fidelity.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const valueOf = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const flagged = (name) => args.includes(name);
const valueFlags = new Set(["--out", "--width", "--from-png"]);
const targets = args.filter((a, i) => !a.startsWith("--") && !valueFlags.has(args[i - 1]));
const outDir = path.resolve(valueOf("--out", path.join(process.cwd(), "visual-qa")));
const width = Number(valueOf("--width", 1280));
const fromPng = valueOf("--from-png");

if (flagged("--help") || (!targets.length && !fromPng)) {
  console.log("Usage: node tools/lab-builder/visual-qa.mjs <deck.pptx|folder>... --out <folder> [--width 1280] [--json]\n       node tools/lab-builder/visual-qa.mjs --from-png <folder with Slide1.PNG...> --out <folder>");
  process.exit(targets.length || fromPng ? 0 : 1);
}

function decksUnder(target) {
  const full = path.resolve(target);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return /\.pptx$/i.test(full) ? [full] : [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" ? [] : decksUnder(path.join(full, e.name))));
}

function render(deck) {
  const base = path.basename(deck, path.extname(deck));
  const pngRoot = path.join(outDir, "png");
  fs.mkdirSync(pngRoot, { recursive: true });
  const run = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "render-deck-png.ps1"), "-InDir", path.dirname(deck), "-OutDir", pngRoot, "-Files", path.basename(deck), "-Width", String(width)], { encoding: "utf8", timeout: 25 * 60 * 1000 });
  if (run.status !== 0) throw new Error(`render failed for ${path.basename(deck)}: ${(run.stderr || run.stdout || "").trim().split(/\r?\n/).slice(-3).join(" ")}`);
  return path.join(pngRoot, base);
}

function slidePictures(folder) {
  return fs
    .readdirSync(folder)
    .filter((n) => /^Slide\d+\.png$/i.test(n))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((n) => ({ number: Number(n.match(/\d+/)[0]), file: path.join(folder, n) }));
}

/** Nine slides to a sheet, three across, like a printed handout; failing slides get a red frame. */
function writeSheets(name, pictures, failing) {
  const per = 9;
  const thumbW = 640;
  const thumbH = 360;
  const gap = 8;
  const sheets = [];
  for (let start = 0; start < pictures.length; start += per) {
    const batch = pictures.slice(start, start + per);
    const rows = Math.ceil(batch.length / 3);
    const sheet = createImage(gap + 3 * (thumbW + gap), gap + rows * (thumbH + gap), [120, 120, 120]);
    batch.forEach((p, i) => {
      const x = gap + (i % 3) * (thumbW + gap);
      const y = gap + Math.floor(i / 3) * (thumbH + gap);
      blit(sheet, resizeImage(p.image, thumbW, thumbH), x, y);
      if (failing.has(p.number)) strokeRect(sheet, x, y, thumbW, thumbH, [214, 40, 40], 5);
      drawNumber(sheet, p.number, x + Math.floor(thumbW / 2) - 16, y + thumbH - 32, { scale: 3, bg: failing.has(p.number) ? [214, 40, 40] : [20, 20, 20] });
    });
    const file = path.join(outDir, `${name}-sheet-${start / per + 1}.png`);
    fs.writeFileSync(file, encodePng(sheet));
    sheets.push(file);
  }
  return sheets;
}

fs.mkdirSync(outDir, { recursive: true });
const profile = loadDeckProfile();
const jobs = fromPng
  ? [{ name: path.basename(fromPng), folder: path.resolve(fromPng) }]
  : targets.flatMap(decksUnder).map((deck) => ({ name: path.basename(deck, path.extname(deck)), deck }));
if (!jobs.length) {
  console.error("No .pptx files found.");
  process.exit(1);
}

let failed = 0;
const report = [];
for (const job of jobs) {
  const safe = job.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  try {
    const folder = job.folder || render(job.deck);
    const pictures = slidePictures(folder).map((p) => ({ ...p, image: decodePng(fs.readFileSync(p.file)) }));
    if (!pictures.length) throw new Error("no slide pictures were produced");
    const slides = pictures.map((p, index) => ({ number: p.number, first: index === 0, ...analyzeSlide(p.image, { first: index === 0 }) }));
    const verdict = judgeDeck(slides, profile);
    const sheets = writeSheets(safe, pictures, new Set(verdict.failing));
    if (!verdict.pass) failed += 1;
    report.push({ deck: job.name, pass: verdict.pass, slides: slides.length, summary: verdict.summary, reasons: verdict.reasons, sheets, perSlide: slides.map(({ number, density, blank, largestBlank, edgeInk, footerInk }) => ({ number, density, blank, largestBlank, edgeInk, footerInk })) });
    if (!flagged("--json")) {
      console.log(`${verdict.pass ? "PASS" : "FAIL"} ${job.name}: ${slides.length} slides, density ${verdict.summary.density.toFixed(2)}, blank ${Math.round(verdict.summary.blank * 100)}%, largest blank block ${Math.round(verdict.summary.largestBlank * 100)}% (averages)`);
      for (const reason of verdict.reasons.slice(0, 12)) console.log(`  ${reason}`);
      if (verdict.reasons.length > 12) console.log(`  ...and ${verdict.reasons.length - 12} more`);
      console.log(`  contact sheet(s): ${sheets.join(", ")}`);
    }
  } catch (error) {
    failed += 1;
    report.push({ deck: job.name, pass: false, error: error.message });
    if (!flagged("--json")) console.log(`FAIL ${job.name}: ${error.message}`);
  }
}
if (flagged("--json")) console.log(JSON.stringify(report, null, 2));
else console.log(`${jobs.length} deck(s) judged, ${failed} failed.`);
process.exit(failed ? 1 : 0);
