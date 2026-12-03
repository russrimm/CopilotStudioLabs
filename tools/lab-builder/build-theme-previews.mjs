#!/usr/bin/env node
/**
 * Build the sample pictures of the wizard's PowerPoint theme step: for every palette in deck-palettes.js, a small deck of
 * fictional sample slides (cover, cards, table, prompt) is drawn by the real training-deck renderer, rendered to pictures
 * with desktop PowerPoint, and written to portal/public/theme-previews/<palette id>/<slide>.png. The pictures are committed;
 * the portal serves them as static files and never needs PowerPoint.
 *
 *   node tools/lab-builder/build-theme-previews.mjs              # every palette (Windows, desktop PowerPoint, PowerPoint not open)
 *   node tools/lab-builder/build-theme-previews.mjs --only teal-amber
 *   node tools/lab-builder/build-theme-previews.mjs --check      # no PowerPoint: fail when a palette has no pictures
 *
 * Flags:
 *   --only <id>[,<id>]   build these palettes only
 *   --out <dir>          where the pictures go (default: portal/public/theme-previews)
 *   --width <pixels>     picture width (default 1280; each picture must stay under 120 KB, so it is reduced when it does not)
 *   --check              only report palettes that have no pictures; exits 1 when one is missing
 *   --help
 *
 * Rendering goes through tools/lab-builder/render-deck-png.ps1, which takes a machine-wide lock and refuses to run when
 * PowerPoint is already open: it never closes anyone's PowerPoint. If it refuses, wait for the other render or close
 * PowerPoint yourself, then run this again.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodePng, encodePng, resizeImage } from "./lib/png-tools.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const lib = (name) => import(pathToFileURL(path.join(repo, "portal", "lib", "lab-builder", name)).href);

const MAX_BYTES = 120 * 1024;
const WIDTHS = [1280, 1200, 1120, 1024, 960];
const FLAGS = new Set(["only", "out", "width", "check", "help"]);

function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument "${token}".`);
    const eq = token.indexOf("=");
    const key = eq > -1 ? token.slice(2, eq) : token.slice(2);
    if (!FLAGS.has(key)) throw new Error(`Unknown flag --${key}. Run with --help.`);
    if (key === "help" || key === "check") {
      out[key] = true;
      continue;
    }
    const value = eq > -1 ? token.slice(eq + 1) : argv[(i += 1)];
    if (value === undefined || (eq === -1 && value.startsWith("--"))) throw new Error(`--${key} needs a value.`);
    out[key] = value;
  }
  return out;
}

let flags;
try {
  flags = parse(process.argv.slice(2));
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
if (flags.help) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*?\n?/, "").replace(/^ \* ?/gm, ""));
  process.exit(0);
}

try {
  const { PALETTE_IDS, THEME_PREVIEW_DIR, PREVIEW_SLIDES, buildPreviewSpec, missingPreviews } = await lib("theme-previews.js");
  const wanted = flags.only ? String(flags.only).split(",").map((s) => s.trim()).filter(Boolean) : PALETTE_IDS;
  const unknown = wanted.filter((id) => !PALETTE_IDS.includes(id));
  if (unknown.length) throw new Error(`Unknown palette id(s): ${unknown.join(", ")}. The palettes are: ${PALETTE_IDS.join(", ")}.`);

  if (flags.check) {
    const missing = missingPreviews(wanted);
    if (missing.length) {
      for (const m of missing) console.error(`Missing: ${m.palette}/${m.slide}.png`);
      console.error(`\n${new Set(missing.map((m) => m.palette)).size} palette(s) have no sample pictures. Run: node tools/lab-builder/build-theme-previews.mjs`);
      process.exit(1);
    }
    console.log(`Every palette (${wanted.join(", ")}) has its ${PREVIEW_SLIDES.length} sample pictures.`);
    process.exit(0);
  }

  if (process.platform !== "win32") throw new Error("Rendering the pictures needs Windows with desktop PowerPoint. Use --check to verify the committed pictures.");
  const outDir = path.resolve(flags.out || THEME_PREVIEW_DIR);
  const firstWidth = flags.width ? Number(flags.width) : WIDTHS[0];
  if (!Number.isInteger(firstWidth) || firstWidth < 640 || firstWidth > 1920) throw new Error("--width must be a whole number from 640 to 1920.");

  const { renderTrainingDeck } = await lib("training-pptx.js");
  const { loadTrainingLibrary } = await lib("training-library.js");
  const library = loadTrainingLibrary();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "theme-previews-"));
  const deckDir = path.join(work, "decks");
  const pngDir = path.join(work, "png");
  fs.mkdirSync(deckDir, { recursive: true });
  try {
    for (const id of wanted) {
      const { buffer, overflow } = renderTrainingDeck(buildPreviewSpec(id), { library });
      if (overflow.length) throw new Error(`The sample slides of ${id} do not fit: ${overflow.map((o) => `${o.slide} / ${o.shape}`).join("; ")}`);
      fs.writeFileSync(path.join(deckDir, `${id}.pptx`), buffer);
    }
    const run = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "render-deck-png.ps1"), "-InDir", deckDir, "-OutDir", pngDir, "-Width", "1600"], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`PowerPoint could not render the sample decks.\n${(run.stderr || run.stdout || "").trim()}`);

    let total = 0;
    for (const id of wanted) {
      fs.mkdirSync(path.join(outDir, id), { recursive: true });
      for (const [index, slide] of PREVIEW_SLIDES.entries()) {
        const source = path.join(pngDir, id, `Slide${index + 1}.PNG`);
        if (!fs.existsSync(source)) throw new Error(`PowerPoint wrote no picture for ${id}, slide ${index + 1}.`);
        const image = decodePng(fs.readFileSync(source));
        let written = null;
        for (const width of [firstWidth, ...WIDTHS.filter((w) => w < firstWidth)]) {
          const picture = encodePng(resizeImage(image, width, Math.round((width * 9) / 16)));
          written = { width, picture };
          if (picture.length <= MAX_BYTES) break;
        }
        if (written.picture.length > MAX_BYTES) throw new Error(`${id}/${slide.id}.png is ${Math.round(written.picture.length / 1024)} KB at ${written.width} pixels wide, over the 120 KB limit.`);
        fs.writeFileSync(path.join(outDir, id, `${slide.id}.png`), written.picture);
        total += written.picture.length;
        console.log(`${id}/${slide.id}.png  ${written.width} x ${Math.round((written.width * 9) / 16)}  ${Math.round(written.picture.length / 1024)} KB`);
      }
    }
    console.log(`\nWrote ${wanted.length * PREVIEW_SLIDES.length} pictures to ${outDir} (${Math.round(total / 1024)} KB in all).`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
