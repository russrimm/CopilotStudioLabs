#!/usr/bin/env node
// Read-only check of the pictures in every generated lab: which pictures cannot be the screen their step describes.
//
//   node tools/lab-builder/check-picture-screens.mjs --root=<generated-labs folder>                       list them
//   node tools/lab-builder/check-picture-screens.mjs --root=<folder> --report=<file.md> --json-file=<file>    write the report (outside this repository)
//   node tools/lab-builder/check-picture-screens.mjs --root=<folder> --retake-list=<file.json>               the labs and slots to retake, as data
//   node tools/lab-builder/check-picture-screens.mjs --root=<folder> --fail                                  exit 1 when any picture is suspect
//
// It never writes, moves, or deletes a picture and never touches the portal. For each lab it finds:
//   duplicate     two different steps of one lab hold the same picture (the same bytes, or a picture that looks the same), and the two steps do not describe the
//                 same screen (a start page is never a screen two steps share). The later step is the suspect.
//   start-page    the saved check says the computer took the product's start page, but the step describes a screen deeper than that
//   unproven      a step that describes a deeper screen has a picture with no saved evidence that the page showed that screen's own names (a picture from before the
//                 screen standard, or one put in by hand): it may be right, but nothing proves it
// To retake what it lists, use the Screenshot Center (Advanced > Pictures that look wrong > Retake the pictures of this lab), or the portal's own mechanics:
// move the pictures to the kept pictures list (restorable for 90 days) and queue Capture N missing screenshots. This tool only proposes; see docs/lab-builder.md.
//
// Where things live: --root=<generated-labs folder> (default: the portal's own), --data=<portal data folder> (its saved checks). Reports are never written into
// this repository: real pictures can show names and account details.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const portalLib = path.resolve(repoRoot, "portal/lib");

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

if (flag("help") || flag("h")) {
  console.error("Usage: node tools/lab-builder/check-picture-screens.mjs [--root=<folder>] [--data=<folder>] [--lab=<id>] [--report=<file.md>] [--json-file=<file>] [--retake-list=<file.json>] [--json] [--fail]");
  process.exit(0);
}

const { resolveGeneratedLabsDir, resolvePortalDataDir } = await import(pathToFileURL(path.join(portalLib, "storage-config.js")).href);
const { createPictureScanner } = await import(pathToFileURL(path.join(portalLib, "capture/picture-inventory.js")).href);
const { canExpect, reachOf } = await import(pathToFileURL(path.join(portalLib, "capture/picture-integrity.js")).href);
const { duplicateCheck, sanitizeMatchEvidence } = await import(pathToFileURL(path.join(repoRoot, "tools/screenshot-capture/screen-match.mjs")).href);

const root = path.resolve(value("root") || resolveGeneratedLabsDir());
const dataDir = path.resolve(value("data") || resolvePortalDataDir());
const only = value("lab");
if (!fs.existsSync(root)) {
  console.error(`No generated labs folder at ${root}.`);
  process.exit(2);
}
for (const kind of ["report", "json-file", "retake-list"]) {
  const file = value(kind);
  if (!file) continue;
  const rel = path.relative(repoRoot, path.resolve(file));
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    console.error(`Refusing to write the ${kind} inside this repository (${path.resolve(file)}). Real pictures can show names and account details: choose a folder outside it.`);
    process.exit(2);
  }
}

const scanner = createPictureScanner({ generatedRoot: root, captureDir: path.join(dataDir, "capture"), capturedDirs: () => ({ primary: path.join(root, ".no-library"), search: [] }) });
const { pictures } = scanner.inventory({ library: false, labIds: only ? [only] : null });

const byLab = new Map();
for (const picture of pictures) {
  if (picture.scope !== "lab") continue;
  if (!byLab.has(picture.labId)) byLab.set(picture.labId, { title: picture.labTitle, pictures: [] });
  byLab.get(picture.labId).pictures.push(picture);
}

const findings = [];
const add = (lab, picture, kind, level, reason) => findings.push({ labId: lab, title: byLab.get(lab).title, filename: picture.filename, slot: picture.slot?.label || picture.filename, kind, level, reason });

for (const [labId, lab] of [...byLab.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const kept = lab.pictures.map((p) => ({ filename: p.filename, label: p.slot?.label || p.filename, keys: p.slot?.screenKeys || [], start: p.slot?.startScreen === true, near: p.slot?.nearScreen === true, sha256: p.sha256, fingerprint: p.fingerprint }));
  for (const picture of lab.pictures) {
    if (picture.confirmed) continue;
    const mine = kept.find((k) => k.filename === picture.filename);
    // The later step of two that hold the same picture is the suspect; the earlier one is what the later one copies.
    const earlier = kept.filter((k) => k.filename < picture.filename);
    const same = duplicateCheck(mine, earlier);
    if (!same.ok) add(labId, picture, "duplicate", "definite", same.message);
    const depth = picture.slot?.depth;
    const reach = reachOf(picture.record);
    if (depth && reach.reach !== "unknown" && !canExpect(depth, reach.reach)) add(labId, picture, "start-page", "definite", `The saved check says ${reach.why.toLowerCase()} The step describes a screen deeper than that.`);
    else if (picture.slot?.learn?.ok && picture.slot.learn.screen && picture.slot.learn.screen !== "home") {
      const match = sanitizeMatchEvidence(picture.record?.screenMatch);
      if (!match) add(labId, picture, "unproven", "probable", "This step describes a screen deeper than the start page, and the picture has no saved evidence of that screen's own names.");
      else if (match.verdict === "mismatch") add(labId, picture, "start-page", "definite", match.text);
    }
  }
}

// A picture can have more than one finding: one entry per picture, the most certain first.
const merged = new Map();
for (const f of findings) {
  const key = `${f.labId}/${f.filename}`;
  const entry = merged.get(key) || { labId: f.labId, title: f.title, filename: f.filename, slot: f.slot, level: f.level, kinds: [], reasons: [] };
  if (f.level === "definite") entry.level = "definite";
  if (!entry.kinds.includes(f.kind)) entry.kinds.push(f.kind);
  entry.reasons.push(f.reason);
  merged.set(key, entry);
}
const list = [...merged.values()].sort((a, b) => (a.level === b.level ? a.labId.localeCompare(b.labId) || a.filename.localeCompare(b.filename) : a.level === "definite" ? -1 : 1));
const labsWith = new Map();
for (const f of list) {
  if (!labsWith.has(f.labId)) labsWith.set(f.labId, { labId: f.labId, title: f.title, definite: 0, probable: 0, filenames: [] });
  const row = labsWith.get(f.labId);
  row[f.level] += 1;
  row.filenames.push(f.filename);
}
const summary = {
  checkedAt: new Date().toISOString(),
  labs: byLab.size,
  pictures: pictures.filter((p) => p.scope === "lab").length,
  suspect: list.length,
  definite: list.filter((f) => f.level === "definite").length,
  probable: list.filter((f) => f.level === "probable").length,
  labsWithSuspects: labsWith.size,
};
const retake = [...labsWith.values()].sort((a, b) => b.definite - a.definite || a.labId.localeCompare(b.labId)).map(({ labId, title, filenames }) => ({ labId, title, filenames }));

const markdown = () => {
  const out = ["# Pictures that cannot be the screen their step describes", "", `Checked ${summary.pictures} pictures in ${summary.labs} labs: ${summary.suspect} suspect (${summary.definite} definite, ${summary.probable} unproven) in ${summary.labsWithSuspects} labs.`, ""];
  for (const row of retake) {
    out.push(`## ${row.title || row.labId}`, "", `Lab \`${row.labId}\``, "");
    for (const f of list.filter((x) => x.labId === row.labId)) out.push(`- \`${f.filename}\` (${f.level}; ${f.kinds.join(", ")}): ${f.reasons[0]}`);
    out.push("");
  }
  return `${out.join("\n")}\n`;
};

if (value("report")) {
  fs.mkdirSync(path.dirname(path.resolve(value("report"))), { recursive: true });
  fs.writeFileSync(path.resolve(value("report")), markdown());
}
if (value("json-file")) {
  fs.mkdirSync(path.dirname(path.resolve(value("json-file"))), { recursive: true });
  fs.writeFileSync(path.resolve(value("json-file")), `${JSON.stringify({ summary, findings: list }, null, 2)}\n`);
}
if (value("retake-list")) {
  fs.mkdirSync(path.dirname(path.resolve(value("retake-list"))), { recursive: true });
  fs.writeFileSync(path.resolve(value("retake-list")), `${JSON.stringify({ proposal: "Move these pictures to the kept pictures list, then queue Capture N missing screenshots for each lab. Nothing was changed.", labs: retake }, null, 2)}\n`);
}

if (flag("json")) {
  process.stdout.write(`${JSON.stringify({ summary, findings: list }, null, 2)}\n`);
} else {
  console.log(`${summary.pictures} pictures in ${summary.labs} labs checked (read only). ${summary.suspect} suspect: ${summary.definite} definite, ${summary.probable} unproven, in ${summary.labsWithSuspects} labs.`);
  for (const row of retake) console.log(`  ${row.labId}: ${row.filenames.length} picture${row.filenames.length === 1 ? "" : "s"}`);
  for (const f of list) console.log(`    [${f.level}] ${f.labId}/${f.filename} (${f.kinds.join(", ")}): ${f.reasons[0]}`);
}
process.exit(flag("fail") && summary.suspect ? 1 : 0);
