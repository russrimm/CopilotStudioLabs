#!/usr/bin/env node
/**
 * The rehearsal record of a generated lab: a sheet to fill in while you run the lab as a learner, and a tool that saves
 * the result (a date and counts, never a name) in the lab's manifest.json.
 *
 *   node tools/lab-builder/rehearsal.mjs --lab my-lab-slug --init
 *   node tools/lab-builder/rehearsal.mjs --lab my-lab-slug --record
 *   node tools/lab-builder/rehearsal.mjs --lab my-lab-slug --record --counts pass=40,partial=2,limitation=1,not-run=3
 *   node tools/lab-builder/rehearsal.mjs --lab path/to/lab-folder --status
 *
 * --init writes rehearsal/rehearsal.json and rehearsal/rehearsal-sheet.md into the lab folder (one row for every
 * numbered step and every final test question), and never overwrites a file you have already filled in (add --force to
 * start over). Fill in the Status, Minutes, and Note columns of the sheet, or the status fields of rehearsal.json, with
 * PASS, PARTIAL, NOT RUN, or LIMITATION. A blank row counts as NOT RUN.
 *
 * --record totals the filled file and saves { date, counts } under "rehearsal" in manifest.json. The facilitator guide
 * then prints "Rehearsed on DATE: N pass, N fix, N not run" on its first page, and the lab gate stops reporting
 * not-rehearsed. Notes and minutes stay in the rehearsal folder, which is never part of an export.
 *
 * Nothing is fetched and no tenant is touched.
 *
 * Flags:
 *   --lab <id|folder>   a generated lab's id (under --root) or the path of its folder (required)
 *   --root <dir>        the folder that holds generated labs (default: generated-labs/)
 *   --init              write the sheet and rehearsal.json
 *   --record            total the filled file into the lab's manifest
 *   --status            print the lab's rehearsal record and exit
 *   --force             with --init: replace files that already exist
 *   --from <file>       with --record: the filled rehearsal.json or sheet (default: the lab's rehearsal folder)
 *   --counts <list>     with --record: counts from a paper sheet, e.g. pass=40,partial=2,limitation=1,not-run=3 (rows you do not count are NOT RUN)
 *   --date <YYYY-MM-DD> with --record: the day you rehearsed (default: the date in the file, else today)
 *   --help
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lib = (name) => import(pathToFileURL(path.join(REPO_ROOT, "portal", "lib", name)).href);

const {
  REHEARSAL_FOLDER,
  REHEARSAL_JSON,
  REHEARSAL_SHEET,
  buildRehearsalSheet,
  initRehearsal,
  readFilledFile,
  recordRehearsal,
  summarizeRehearsal,
  tallyRows,
} = await lib("lab-builder/rehearsal.js");

const VALUE_FLAGS = new Set(["lab", "root", "from", "counts", "date"]);
const SWITCH_FLAGS = new Set(["init", "record", "status", "force", "help"]);
const SAFE_LAB_ID = /^[a-z0-9][a-z0-9-]{0,99}$/i;

function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument "${token}".`);
    const eq = token.indexOf("=");
    const key = eq > -1 ? token.slice(2, eq) : token.slice(2);
    if (SWITCH_FLAGS.has(key)) {
      out[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) throw new Error(`Unknown flag --${key}. Run with --help.`);
    const value = eq > -1 ? token.slice(eq + 1) : argv[(i += 1)];
    if (value === undefined || (eq === -1 && value.startsWith("--"))) throw new Error(`--${key} needs a value.`);
    out[key] = value;
  }
  return out;
}

function usage() {
  return `Record a rehearsal of a generated lab.

Usage:
  node tools/lab-builder/rehearsal.mjs --lab <id|folder> --init [--force]
  node tools/lab-builder/rehearsal.mjs --lab <id|folder> --record [--from <file>] [--counts pass=N,partial=N,limitation=N,not-run=N] [--date YYYY-MM-DD]
  node tools/lab-builder/rehearsal.mjs --lab <id|folder> --status

Flags:
  --lab <id|folder>     a generated lab's id (under --root) or the path of its folder (required)
  --root <dir>          the folder that holds generated labs (default: generated-labs/)
  --init                write ${REHEARSAL_FOLDER}/${REHEARSAL_SHEET} and ${REHEARSAL_FOLDER}/${REHEARSAL_JSON} into the lab folder
  --record              total the filled file and save { date, counts } in manifest.json (no names, no notes)
  --status              print the lab's rehearsal record
  --force               with --init: replace files that already exist
  --from <file>         with --record: the filled ${REHEARSAL_JSON} or sheet
  --counts <list>       with --record: counts from a paper sheet; rows you do not count are NOT RUN
  --date <YYYY-MM-DD>   with --record: the day you rehearsed (default: the date in the file, else today)
  --help                show this message

Statuses: PASS, PARTIAL, NOT RUN, LIMITATION. A blank row counts as NOT RUN.`;
}

function findLabFolder(lab, root) {
  const asPath = path.resolve(lab);
  if (fs.existsSync(path.join(asPath, "index.md")) && fs.existsSync(path.join(asPath, "manifest.json"))) return asPath;
  if (!SAFE_LAB_ID.test(lab)) throw new Error(`"${lab}" is neither a lab folder nor a lab id.`);
  const dir = path.resolve(root, lab);
  if (!fs.existsSync(path.join(dir, "index.md")) || !fs.existsSync(path.join(dir, "manifest.json"))) {
    throw new Error(`No generated lab "${lab}" was found in ${root}.`);
  }
  return dir;
}

function parseCounts(text) {
  const counts = { pass: 0, partial: 0, limitation: 0, notRun: 0 };
  const keys = { pass: "pass", partial: "partial", limitation: "limitation", "not-run": "notRun", notrun: "notRun", "not_run": "notRun" };
  for (const part of String(text).split(",")) {
    const m = /^\s*([A-Za-z_-]+)\s*=\s*(\d+)\s*$/.exec(part);
    const key = m ? keys[m[1].toLowerCase()] : null;
    if (!key) throw new Error(`"${part.trim()}" is not a count. Write it as pass=40,partial=2,limitation=1,not-run=3.`);
    counts[key] = Number(m[2]);
  }
  return counts;
}

function showRecord(labDir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(labDir, "manifest.json"), "utf8"));
  const summary = summarizeRehearsal(manifest.rehearsal, { verifiedAt: manifest.verifiedAt, generatedAt: manifest.generatedAt });
  console.log(`${summary.line}.`);
  console.log(summary.detail);
}

let flags;
try {
  flags = parse(process.argv.slice(2));
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
if (flags.help) {
  console.log(usage());
  process.exit(0);
}

try {
  if (!flags.lab) throw new Error("--lab is required. Run with --help.");
  const modes = ["init", "record", "status"].filter((mode) => flags[mode]);
  if (modes.length !== 1) throw new Error("Choose one of --init, --record, or --status. Run with --help.");
  const root = flags.root ? path.resolve(flags.root) : path.join(REPO_ROOT, "generated-labs");
  const labDir = findLabFolder(flags.lab, root);

  if (flags.status) {
    showRecord(labDir);
  } else if (flags.init) {
    const result = initRehearsal(labDir, { force: Boolean(flags.force) });
    const t = result.sheet.totals;
    console.log(`${t.rows} rows (${t.steps} steps in ${t.modules} modules, ${t.questions} final test questions).`);
    for (const file of result.written) console.log(`Wrote ${path.relative(process.cwd(), file) || file}`);
    for (const file of result.kept) console.log(`Kept ${path.relative(process.cwd(), file) || file} (it already exists; add --force to replace it).`);
  } else {
    const sheet = buildRehearsalSheet(labDir);
    let counts;
    let date = flags.date || "";
    if (flags.counts) {
      counts = parseCounts(flags.counts);
      const counted = counts.pass + counts.partial + counts.limitation + counts.notRun;
      if (counted > sheet.totals.rows) throw new Error(`You counted ${counted} rows, but this lab has ${sheet.totals.rows}.`);
      if (counted < sheet.totals.rows) {
        counts.notRun += sheet.totals.rows - counted;
        console.error(`${sheet.totals.rows - counted} row${sheet.totals.rows - counted === 1 ? "" : "s"} you did not count ${sheet.totals.rows - counted === 1 ? "was" : "were"} recorded as NOT RUN.`);
      }
    } else {
      const dir = path.join(labDir, REHEARSAL_FOLDER);
      const file = flags.from ? path.resolve(flags.from) : [path.join(dir, REHEARSAL_JSON), path.join(dir, REHEARSAL_SHEET)].find((f) => fs.existsSync(f));
      if (!file || !fs.existsSync(file)) throw new Error(`No filled sheet was found. Run --init first, fill in the statuses, then run --record (or pass --from or --counts).`);
      const filled = readFilledFile(file);
      if (!filled.rows.length) throw new Error(`${path.basename(file)} has no rows to count.`);
      counts = tallyRows(filled.rows);
      date = date || filled.date;
      const known = new Set(sheet.rows.map((r) => r.id));
      const differs = filled.rows.filter((r) => !known.has(r.id)).length + sheet.rows.filter((r) => !filled.rows.some((f) => f.id === r.id)).length;
      if (differs || (filled.fingerprint && filled.fingerprint !== sheet.fingerprint)) {
        console.error("Warning: the lab has changed since this sheet was made, so the counts may not describe it. Run --init --force for a new sheet.");
      }
    }
    const record = recordRehearsal(labDir, { counts, date });
    console.log(`Saved to manifest.json: ${record.date}, ${record.counts.total} rows (${record.counts.pass} pass, ${record.counts.partial} partial, ${record.counts.limitation} limitation, ${record.counts.notRun} not run).`);
    showRecord(labDir);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
