/**
 * The rehearsal record: proof that a person ran the lab, as a learner, before the room did.
 *
 * Generated labs are checked against Microsoft Learn text only (docs/step-validation.md: running the steps in a
 * tenant is not implemented), so nothing in the portal can say whether a step works on a real screen. This module is the
 * human complement:
 *
 *   buildRehearsalSheet   one row for every numbered step and every final test question of a lab
 *   renderRehearsalSheet  that sheet as a printable Markdown document
 *   initRehearsal         writes rehearsal/rehearsal.json and rehearsal/rehearsal-sheet.md into the lab folder
 *   recordRehearsal       totals a filled sheet into manifest.json as { date, counts } and nothing else
 *   summarizeRehearsal    the first-page line of the facilitator guide ("Rehearsed on DATE: N pass, N fix, N not run")
 *   rehearsalFindings     the lab gate rules not-rehearsed and rehearsal-stale (polish)
 *   rehearsalGuideSection the walkthrough the facilitator guide prints (see guide-sections.js)
 *
 * The status words follow the validation records of the owner's reference labs: PASS, PARTIAL, NOT-RUN, LIMITATION.
 * PARTIAL and LIMITATION both count as "fix" in the one-line summary; the record keeps all four counts apart.
 *
 * Privacy: the manifest travels with the lab, so only a date and four counts are ever written to it. Notes, minutes and
 * anything a person types stay in the rehearsal folder of the lab, which is never part of an export.
 *
 * Pure Node, no network, US English. Importing this file reads nothing from disk.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { updateJsonFileSync } from "../concurrency/json-update.js";
import { writeFileAtomic, writeJsonAtomic } from "../concurrency/atomic-file.js";
import { plainText as withoutEmoji } from "./plain-text.js";

export const REHEARSAL_SCHEMA_VERSION = 1;
/** A rehearsal older than this many days no longer proves the lab works today (a policy default, not a Microsoft figure). */
export const REHEARSAL_STALE_DAYS = 14;
/** The folder inside a lab folder that holds the working files. Exports skip it. */
export const REHEARSAL_FOLDER = "rehearsal";
export const REHEARSAL_JSON = "rehearsal.json";
export const REHEARSAL_SHEET = "rehearsal-sheet.md";

export const REHEARSAL_STATUSES = Object.freeze(["PASS", "PARTIAL", "NOT-RUN", "LIMITATION"]);

/** What each status means and what to do with it; the sheet and the facilitator guide both print this. */
export const STATUS_GUIDE = Object.freeze([
  {
    status: "PASS",
    when: "The step matched your screen and you got the result the lab describes.",
    action: "Nothing. Write the minutes if the step made you wait.",
  },
  {
    status: "PARTIAL",
    when: "The step worked, but a label, button, or result differed from the lab text, or only part of it worked.",
    action: "A FIX row. Write the exact label or result that differed. Open the Microsoft Learn page cited under the step, check whether a tenant setting explains it, and correct your copy of the lab or tell the lab owner. Repeat it the day before class.",
  },
  {
    status: "NOT RUN",
    when: "You skipped the step or could not reach it. A blank row counts as NOT RUN.",
    action: "Do not teach it blind. Run it before class, take it out of the class plan, or demonstrate it yourself. Send the list to the lab owner.",
  },
  {
    status: "LIMITATION",
    when: "The step cannot work in this tenant for a reason you can name (a missing license, a policy, full storage, a feature that is not available).",
    action: "A FIX row. Write the reason. Ask the administrator to remove the limit, give learners a plan B, or demonstrate the step yourself.",
  },
]);

const STATUS_LOOKUP = new Map([
  ["PASS", "PASS"],
  ["PARTIAL", "PARTIAL"],
  ["NOT-RUN", "NOT-RUN"],
  ["NOTRUN", "NOT-RUN"],
  ["LIMITATION", "LIMITATION"],
]);

/**
 * The canonical status for what a person typed: "pass", "Not run", "NOT_RUN" and "**PASS**" all read. A blank cell is "".
 * Anything else is null, so a typo is reported instead of being counted as something.
 */
export function normalizeStatus(raw) {
  const text = String(raw ?? "")
    .replace(/[*_`]/g, " ")
    .trim()
    .toUpperCase()
    .replace(/[\s]+/g, "-");
  if (!text) return "";
  return STATUS_LOOKUP.get(text) ?? null;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumber(day) {
  const m = DAY_RE.exec(String(day ?? ""));
  if (!m) return null;
  const [year, month, date] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(year, month - 1, date);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  return Math.round(ms / 86400000);
}

function localDay(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isoDay(value) {
  const day = String(value ?? "").slice(0, 10);
  return dayNumber(day) === null ? null : day;
}

/** Whether `value` is a calendar day written YYYY-MM-DD. */
export function isRehearsalDay(value) {
  return dayNumber(value) !== null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the lab

function maskFences(markdown) {
  const out = [];
  let fence = null;
  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      out.push("");
      continue;
    }
    if (m) {
      fence = m[1];
      out.push("");
      continue;
    }
    out.push(line);
  }
  return out;
}

function maskDetails(lines) {
  let depth = 0;
  return lines.map((line) => {
    if (/<details\b/i.test(line)) depth += 1;
    const keep = depth === 0 ? line : "";
    if (/<\/details>/i.test(line)) depth = Math.max(0, depth - 1);
    return keep;
  });
}

function plain(text) {
  return withoutEmoji(
    String(text ?? "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

const MODULE_HEADING = /^###\s+(Step|Recap|Part|Exercise|Task|Section)\s+(\d+)\s*(?:[-\u2013\u2014:.]\s*)?(.*)$/i;
const BOLD_LABEL = /^\*\*[^*]+\*\*\s*$/;
const SECTION_END = /^\*\*(?:What you should see|In your scenario|Sample|Knowledge check)/;

function bulletsAfter(lines, labelPattern, limit = 3) {
  const start = lines.findIndex((line) => labelPattern.test(line));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length && out.length < limit; i += 1) {
    const line = lines[i];
    if (!line.trim()) {
      if (out.length) break;
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!bullet) {
      if (out.length || BOLD_LABEL.test(line)) break;
      continue;
    }
    const text = plain(bullet[1].replace(/^\[[ xX]\]\s*/, ""));
    if (text) out.push(text);
  }
  return out;
}

function stepsOf(bodyLines) {
  const start = bodyLines.findIndex((line) => /^\*\*Do this\*\*/.test(line));
  const scope = [];
  if (start >= 0) {
    for (let i = start + 1; i < bodyLines.length; i += 1) {
      if (BOLD_LABEL.test(bodyLines[i]) || SECTION_END.test(bodyLines[i])) break;
      scope.push(bodyLines[i]);
    }
  } else {
    scope.push(...bodyLines);
  }
  const steps = [];
  for (const line of scope) {
    const numbered = /^\d+\.\s+(.*)$/.exec(line);
    if (numbered) {
      steps.push({ text: plain(numbered[1]), subSteps: 0 });
      continue;
    }
    if (steps.length && /^\s{2,}[a-z]\.\s/.test(line)) steps[steps.length - 1].subSteps += 1;
  }
  return steps.filter((step) => step.text);
}

function minutesOf(bodyLines, manifestModule) {
  const fromManifest = Number(manifestModule?.minutes);
  if (Number.isFinite(fromManifest) && fromManifest > 0) return fromManifest;
  const line = bodyLines.slice(0, 6).find((l) => /about\s+\d+\s+minutes?/i.test(l));
  const m = line ? /about\s+(\d+)\s+minutes?/i.exec(line) : null;
  return m ? Number(m[1]) : null;
}

function finalQuestions(lines) {
  const start = lines.findIndex((line) => /^\*\*End-to-end test\*\*\s*$/.test(line));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(lines[i]);
    if (bullet) {
      const text = plain(bullet[1]);
      if (text) out.push(text);
      continue;
    }
    if (!lines[i].trim() && !out.length) continue;
    break;
  }
  return out;
}

function fingerprintOf(rows) {
  const hash = crypto.createHash("sha1");
  for (const row of rows) hash.update(`${row.id}\u0001${row.text}\u0002`);
  return hash.digest("hex").slice(0, 12);
}

function readLabFiles(labDir) {
  const dir = path.resolve(labDir);
  const markdown = fs.readFileSync(path.join(dir, "index.md"), "utf8");
  let manifest = {};
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  } catch {
    manifest = {};
  }
  return { dir, markdown, manifest };
}

/**
 * The rehearsal sheet of a lab: one row for every numbered step and one for every final test question.
 *
 * @param {string} [labDir] a generated lab folder (its index.md and manifest.json are read)
 * @param {{markdown?: string, manifest?: object, labId?: string}} [options] give these instead of a folder (the facilitator guide does)
 */
export function buildRehearsalSheet(labDir, options = {}) {
  const files = labDir && options.markdown === undefined ? readLabFiles(labDir) : { dir: labDir ? path.resolve(labDir) : "", markdown: options.markdown ?? "", manifest: options.manifest || {} };
  const manifest = options.manifest || files.manifest || {};
  const lines = maskDetails(maskFences(files.markdown));
  const labId = options.labId || manifest.slug || (files.dir ? path.basename(files.dir) : "");

  const start = lines.findIndex((line) => /^##\s+Step-by-Step\b/i.test(line));
  let end = lines.length;
  for (let i = start + 1; start >= 0 && i < lines.length; i += 1) {
    if (/^##\s+\S/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const region = lines.slice(Math.max(start, 0), end);

  const headings = [];
  region.forEach((line, index) => {
    const m = MODULE_HEADING.exec(line);
    if (m) headings.push({ index, kind: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), number: Number(m[2]), title: m[3].trim() });
  });

  const manifestModules = Array.isArray(manifest.modules) ? manifest.modules : [];
  const used = new Set();
  const modules = [];
  const rows = [];
  headings.forEach((heading, i) => {
    const body = region.slice(heading.index + 1, i + 1 < headings.length ? headings[i + 1].index : region.length);
    const label = `${heading.kind} ${heading.number}`;
    const isRecap = heading.kind === "Recap" || /^recap:\s*/i.test(heading.title);
    const title = plain(heading.title.replace(/^recap:\s*/i, "")) || label;
    const prefix = heading.kind === "Step" ? "" : heading.kind[0];
    modules.push({
      label,
      title,
      isRecap,
      plannedMinutes: minutesOf(body, manifestModules[i]),
      expected: bulletsAfter(body, /^\*\*What you should see\.?\*\*/),
    });
    stepsOf(body).forEach((step, n) => {
      let id = `${prefix}${heading.number}.${n + 1}`;
      for (let k = 2; used.has(id); k += 1) id = `${prefix}${heading.number}.${n + 1}-${k}`;
      used.add(id);
      rows.push({
        id,
        kind: "step",
        module: label,
        title,
        text: step.subSteps ? `${step.text} (${step.subSteps} sub-step${step.subSteps === 1 ? "" : "s"})` : step.text,
        status: "",
        minutes: null,
        note: "",
      });
    });
  });

  finalQuestions(lines).forEach((text, n) => {
    rows.push({ id: `Q${n + 1}`, kind: "question", module: "Final test", title: "Final test", text, status: "", minutes: null, note: "" });
  });

  const steps = rows.filter((r) => r.kind === "step").length;
  const questions = rows.length - steps;
  return {
    schemaVersion: REHEARSAL_SCHEMA_VERSION,
    lab: { id: labId, title: plain(manifest.title || /^#\s+(.+)$/m.exec(files.markdown)?.[1] || labId) },
    built: { generatedAt: manifest.generatedAt || null, verifiedAt: manifest.verifiedAt || null },
    date: "",
    statuses: [...REHEARSAL_STATUSES],
    modules,
    rows,
    totals: {
      modules: modules.length,
      steps,
      questions,
      rows: rows.length,
      plannedMinutes: modules.reduce((sum, m) => sum + (m.plannedMinutes || 0), 0),
    },
    fingerprint: fingerprintOf(rows),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The printable sheet

const cell = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\s*\r?\n\s*/g, " ").trim();

/** The sheet as Markdown. Print it, or fill the Status, Minutes, and Note columns in any editor. */
export function renderRehearsalSheet(sheet) {
  const lines = [
    `# Rehearsal sheet: ${cell(sheet.lab?.title || sheet.lab?.id || "Lab")}`,
    "",
    "Run the lab as a learner, in order, in a clean browser profile, with a non-admin attendee test account in the class environment. Mark every row. Stopwatch any wait longer than about 20 seconds and write the minutes.",
    "",
    "**Rehearsal date:** ____-__-__",
    "",
    "The date and the counts are the only things saved in the lab's record. Do not write names in this sheet; it stays in the lab folder and is not part of any export.",
    "",
    "## Status key",
    "",
    "| Status | Mark it when | What to do with it |",
    "| --- | --- | --- |",
    ...STATUS_GUIDE.map((s) => `| **${s.status}** | ${cell(s.when)} | ${cell(s.action)} |`),
    "",
    `This sheet has ${sheet.totals.rows} row${sheet.totals.rows === 1 ? "" : "s"}: ${sheet.totals.steps} numbered step${sheet.totals.steps === 1 ? "" : "s"} in ${sheet.totals.modules} module${sheet.totals.modules === 1 ? "" : "s"} and ${sheet.totals.questions} final test question${sheet.totals.questions === 1 ? "" : "s"}.`,
  ];

  for (const mod of sheet.modules) {
    const rows = sheet.rows.filter((r) => r.kind === "step" && r.module === mod.label);
    lines.push("", `## ${cell(mod.label)}: ${cell(mod.title)}`, "");
    const facts = [mod.plannedMinutes ? `Planned time: about ${mod.plannedMinutes} minutes.` : null, mod.expected.length ? `At the end you should see: ${mod.expected.map(cell).join(" ")}` : null].filter(Boolean);
    if (facts.length) lines.push(facts.join(" "), "");
    lines.push("| Row | Step | Status | Minutes | Note |", "| --- | --- | --- | --- | --- |");
    if (!rows.length) lines.push("| | This module has no numbered steps. | | | |");
    for (const row of rows) lines.push(`| ${cell(row.id)} | ${cell(row.text)} |  |  |  |`);
  }

  const questions = sheet.rows.filter((r) => r.kind === "question");
  if (questions.length) {
    lines.push(
      "",
      "## Final test questions",
      "",
      "Ask each question in the finished agent. In Note, write the answer you got next to the answer the lab expects, and whether it named a source.",
      "",
      "| Row | Question | Status | Minutes | Note |",
      "| --- | --- | --- | --- | --- |",
      ...questions.map((row) => `| ${cell(row.id)} | ${cell(row.text)} |  |  |  |`),
    );
  }

  lines.push(
    "",
    "## When you are done",
    "",
    "1. Send every PARTIAL, LIMITATION, and NOT RUN row, with its note, to the lab owner and the administrator.",
    "2. Record the counts in the lab: `node tools/lab-builder/rehearsal.mjs --lab <lab folder> --record`.",
    "3. One day before class, repeat only the PARTIAL and LIMITATION rows and Step 1 of the lab.",
    "",
  );
  return lines.join("\n");
}

/**
 * Create the working files in the lab's rehearsal folder. An existing file is never overwritten (it may hold a person's
 * notes) unless `force` is set; it is reported in `kept`.
 */
export function initRehearsal(labDir, { force = false } = {}) {
  const sheet = buildRehearsalSheet(labDir);
  const dir = path.join(path.resolve(labDir), REHEARSAL_FOLDER);
  const jsonFile = path.join(dir, REHEARSAL_JSON);
  const sheetFile = path.join(dir, REHEARSAL_SHEET);
  const written = [];
  const kept = [];
  if (force || !fs.existsSync(jsonFile)) {
    writeJsonAtomic(jsonFile, sheet);
    written.push(jsonFile);
  } else {
    kept.push(jsonFile);
  }
  if (force || !fs.existsSync(sheetFile)) {
    writeFileAtomic(sheetFile, renderRehearsalSheet(sheet));
    written.push(sheetFile);
  } else {
    kept.push(sheetFile);
  }
  return { dir, written, kept, sheet };
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a filled sheet and totalling it

/** Row id, status, and the date a filled Markdown sheet carries. Only the first three cells of a row are read. */
export function parseFilledSheetMarkdown(markdown) {
  const rows = [];
  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
    if (cells.length < 3 || !/^(?:[A-Za-z]?\d+\.\d+(?:-\d+)?|Q\d+)$/.test(cells[0])) continue;
    rows.push({ id: cells[0], status: cells[2] });
  }
  const date = /\*\*Rehearsal date:\*\*\s*(\d{4}-\d{2}-\d{2})/.exec(String(markdown ?? ""))?.[1] || "";
  return { rows, date };
}

/** The statuses and date of a filled rehearsal.json or sheet file. */
export function readFilledFile(file) {
  const text = fs.readFileSync(file, "utf8");
  if (/\.json$/i.test(file)) {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.rows)) throw new Error("This file has no rows. Make it with --init.");
    return { rows: data.rows.map((r) => ({ id: String(r.id ?? ""), status: r.status ?? "" })), date: typeof data.date === "string" ? data.date : "" , fingerprint: data.fingerprint || null };
  }
  return { ...parseFilledSheetMarkdown(text), fingerprint: null };
}

/** Counts from rows with statuses. A blank status is NOT-RUN; a status that is not one of the four throws. */
export function tallyRows(rows) {
  const counts = { pass: 0, partial: 0, limitation: 0, notRun: 0 };
  const bad = [];
  for (const row of rows) {
    const status = normalizeStatus(row.status);
    if (status === null) {
      bad.push(`${row.id || "?"} ("${String(row.status).slice(0, 20)}")`);
      continue;
    }
    if (status === "PASS") counts.pass += 1;
    else if (status === "PARTIAL") counts.partial += 1;
    else if (status === "LIMITATION") counts.limitation += 1;
    else counts.notRun += 1;
  }
  if (bad.length) throw new Error(`These rows have a status that is not PASS, PARTIAL, NOT RUN, or LIMITATION: ${bad.slice(0, 8).join(", ")}${bad.length > 8 ? ", ..." : ""}.`);
  return counts;
}

const sumCounts = (c) => c.pass + c.partial + c.limitation + c.notRun;

/**
 * Save the record in the lab's manifest.json: a date and counts, never a name or a note. Returns what was saved.
 *
 * @param {string} labDir
 * @param {{counts: {pass: number, partial: number, limitation: number, notRun: number}, date?: string, now?: Date}} input
 */
export function recordRehearsal(labDir, { counts, date, now = new Date() } = {}) {
  const day = date || localDay(now);
  if (dayNumber(day) === null) throw new Error(`The date "${day}" is not a day. Write it as YYYY-MM-DD.`);
  if (dayNumber(day) > dayNumber(localDay(now))) throw new Error(`The date ${day} is in the future.`);
  const clean = {};
  for (const key of ["pass", "partial", "limitation", "notRun"]) {
    const value = counts?.[key];
    if (!Number.isInteger(value) || value < 0) throw new Error(`The ${key} count must be a whole number of zero or more.`);
    clean[key] = value;
  }
  const record = { date: day, counts: { total: sumCounts(clean), ...clean } };
  const file = path.join(path.resolve(labDir), "manifest.json");
  if (!fs.existsSync(file)) throw new Error(`${file} was not found. Is this a generated lab folder?`);
  updateJsonFileSync(file, (manifest) => {
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("manifest.json could not be read, so nothing was changed.");
    return { ...manifest, rehearsal: record };
  });
  return record;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the record

function readRecord(record) {
  if (!record || typeof record !== "object") return null;
  if (dayNumber(record.date) === null) return null;
  const c = record.counts;
  if (!c || typeof c !== "object") return null;
  const counts = { pass: c.pass, partial: c.partial, limitation: c.limitation, notRun: c.notRun };
  if (Object.values(counts).some((v) => !Number.isInteger(v) || v < 0)) return null;
  return { date: record.date, ...counts };
}

/**
 * What the facilitator guide and the lab gate say about a lab's rehearsal.
 *
 * @param {object|null} record manifest.rehearsal
 * @param {{verifiedAt?: string, generatedAt?: string, now?: Date}} [lab] when the lab was last built or its links last verified, and today
 */
export function summarizeRehearsal(record, { verifiedAt = null, generatedAt = null, now = new Date() } = {}) {
  const read = readRecord(record);
  if (!read) {
    return { rehearsed: false, stale: null, line: "NOT REHEARSED", detail: "No one has recorded a run of this lab as a learner, so nobody knows which steps work on a real screen." };
  }
  const fix = read.partial + read.limitation;
  const total = read.pass + fix + read.notRun;
  const line = `Rehearsed on ${read.date}: ${read.pass} pass, ${fix} fix, ${read.notRun} not run`;
  const labDay = isoDay(verifiedAt) || isoDay(generatedAt);
  const age = dayNumber(localDay(now)) - dayNumber(read.date);
  let stale = null;
  if (labDay && dayNumber(read.date) < dayNumber(labDay)) {
    stale = { reason: "lab-changed", message: `The lab was built or verified on ${labDay}, after this rehearsal, so the steps may have changed.` };
  } else if (age > REHEARSAL_STALE_DAYS) {
    stale = { reason: "too-old", message: `This rehearsal is ${age} days old, which is more than ${REHEARSAL_STALE_DAYS} days.` };
  }
  return {
    rehearsed: true,
    date: read.date,
    total,
    pass: read.pass,
    fix,
    partial: read.partial,
    limitation: read.limitation,
    notRun: read.notRun,
    stale,
    line,
    detail: stale ? `${stale.message} Rehearse again.` : fix || read.notRun ? "Repeat the FIX rows and run the NOT RUN rows before class." : "Every row was run and passed.",
  };
}

/** The lab gate findings for a generated lab's manifest. */
export function rehearsalFindings(manifest, { now = new Date() } = {}) {
  const summary = summarizeRehearsal(manifest?.rehearsal, { verifiedAt: manifest?.verifiedAt, generatedAt: manifest?.generatedAt, now });
  const base = { module: null, moduleTitle: null, count: 1, severity: "polish" };
  const how = "Run the lab as a learner in a clean browser profile in a test tenant, mark each step PASS, PARTIAL, NOT RUN, or LIMITATION, and record the counts (tools/lab-builder/rehearsal.mjs). The facilitator guide has the walkthrough.";
  if (!summary.rehearsed) {
    return [{ ...base, code: "not-rehearsed", message: "Nobody has recorded a rehearsal of this lab, so no one knows whether its steps work on a real screen.", fix: how }];
  }
  if (summary.stale) {
    return [{ ...base, code: "rehearsal-stale", message: `${summary.stale.message} The record says ${summary.line.replace(/^Rehearsed on /, "it was rehearsed on ")}.`, fix: how }];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------------------------
// The facilitator guide

/**
 * The "rehearse the lab" walkthrough for the facilitator guide, as a section for guide-sections.js. It comes from the
 * lab's own sheet (its row counts and planned minutes) and the record, so it never describes a lab it does not have.
 *
 * @param {{sheet: object, summary: object, labId: string}} input
 */
export function rehearsalGuideSection({ sheet, summary, labId }) {
  const { totals } = sheet;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const command = `node tools/lab-builder/rehearsal.mjs --lab ${labId || "<lab folder>"}`;
  return {
    id: "rehearsal",
    heading: "Rehearse the Lab One Week Before (the Rehearsal Record)",
    level: 3,
    blocks: [
      {
        type: "p",
        text: "The portal checks the lab's text against Microsoft Learn, but it does not run the steps in a tenant, so only a person can tell whether a step works on a real screen. A rehearsal is one full run of the lab as a learner, before anyone else sees it. It is how you find the steps that do not match, while you can still fix them.",
      },
      {
        type: "p",
        text: `This lab has ${plural(totals.steps, "numbered step")} in ${plural(totals.modules, "module")} and ${plural(totals.questions, "final test question")}, so the rehearsal sheet has ${plural(totals.rows, "row")}. The lab plans ${totals.plannedMinutes} minutes of hands-on time; set aside at least that long, plus time to write notes and to time the waits.`,
      },
      { type: "p", text: `**Rehearsal record:** ${summary.line}. ${summary.detail}` },
      {
        type: "p",
        text: `**Make the sheet.** From the repository folder run \`${command} --init\`. It writes \`rehearsal/${REHEARSAL_SHEET}\` (print it) and \`rehearsal/${REHEARSAL_JSON}\` into the lab folder. **Record the result.** When you are done run \`${command} --record\`. It saves the date and the counts only, never a name or a note, in the lab's manifest, and this guide then shows them on its first page. The sheet and its notes stay in the lab folder and are not part of the learner package.`,
      },
      { type: "table", head: ["Status", "Mark it when", "What to do with it"], rows: STATUS_GUIDE.map((s) => [`**${s.status}**`, s.when, s.action]) },
      {
        type: "table",
        head: ["Step", "Do this", "Expect", "If it does not match"],
        rows: [
          ["1", "One week before class, sign in with a non-admin attendee test account in the class environment (not your own admin account), in a clean browser profile.", "You land where learners will land.", "You cannot create an agent: stop and fix the licensing and publishing prerequisites first."],
          ["2", "Do every numbered step of the lab, in order, and mark each row PASS, PARTIAL, NOT RUN, or LIMITATION.", "Each \"What you should see\" matches your screen.", "Write the exact label or button that differs. Open the Microsoft Learn page cited under the step, and note whether an administrator setting explains it."],
          ["3", "Stopwatch every wait longer than about 20 seconds and write the minutes in the sheet.", "A real timing for each wait.", "Anything over two minutes goes into your time plan, and the room needs something to do while it runs."],
          ["4", "Ask each final test question and write the answer you got next to the expected one.", "The answer is grounded and cites a source.", "No source cited: check the knowledge source before class (it may still be indexing, or the test account may lack access)."],
          ["5", "Do the Cleanup section and check that nothing is left.", "The agent and its test data are gone.", "List what remains and add it to the cleanup steps."],
          ["6", "Send the PARTIAL, LIMITATION, and NOT RUN rows to the lab owner and the administrator.", "A dated list.", "None."],
          ["7", "One day before class, repeat only the PARTIAL and LIMITATION rows and Step 1 of the lab.", "All PASS.", "A row that still fails is either cut from the class or demonstrated by you instead of done by learners."],
        ],
      },
    ],
  };
}

/** The T-24h checklist lines that belong to the rehearsal. */
export function rehearsalChecklist() {
  return [
    `The rehearsal record on the first page of this guide shows a rehearsal from the last ${REHEARSAL_STALE_DAYS} days that is newer than the lab, and no PARTIAL or LIMITATION row is left open: each one is fixed, cut from the class, or yours to demonstrate. If not, rehearse again (see "Rehearse the Lab One Week Before").`,
    "Repeat the PARTIAL and LIMITATION rows of your rehearsal, and Step 1 of the lab, in a clean browser profile with the attendee test account.",
  ];
}
