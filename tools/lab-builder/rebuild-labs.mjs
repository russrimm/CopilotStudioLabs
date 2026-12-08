#!/usr/bin/env node
/**
 * Bulk rebuild of the generated labs the lab gate flags.
 *
 * Labs on disk were built by the generator of the day, so the gate flags the ones built before a fix (credits text, the
 * per-learner marker, scenario data, wait heads-up lines, the right source, the knowledge canary). This tool writes those labs
 * again from the choices recorded in their manifests, with the current generator, and keeps every old lab until the new one is
 * proven better. It never starts the screenshot companion and never calls a portal route, so it can run while the portal is up.
 *
 *   node tools/lab-builder/rebuild-labs.mjs                                      dry run: which labs are flagged, and why (writes nothing)
 *   node tools/lab-builder/rebuild-labs.mjs --out <folder>                       trial: build into <folder>, check, report. The labs folder is only read.
 *   node tools/lab-builder/rebuild-labs.mjs --out <folder> --apply --backup-dir <folder>
 *                                                                                swap the labs a trial accepted into the labs folder
 *   node tools/lab-builder/rebuild-labs.mjs --in-place --backup-dir <folder>     back up, build, check, and swap in one run
 *   node tools/lab-builder/rebuild-labs.mjs --restore --backup-dir <folder>      put labs back from a backup (all, or --lab <id,id>)
 *   node tools/lab-builder/rebuild-labs.mjs --backup-only --backup-dir <folder>  only copy the labs folder to <folder> and verify the copy
 *
 * Options
 *   --root <folder>        the generated labs folder (default: LAB_BUILDER_OUTPUT_DIR, then PORTAL_STORAGE_ROOT, then <repo>/generated-labs)
 *   --data-dir <folder>    the portal's data folder (brand profiles, added products and topics). Default: PORTAL_DATA_DIR, else the
 *                          portal/data folder next to the labs folder when there is one, else this checkout's portal/data.
 *   --lab <ids|all|flagged|learn-off>  which labs (default flagged). Named labs are rebuilt whether or not they are flagged. learn-off
 *                          selects every lab whose manifest records Microsoft Learn lookups off, even one rebuilt before: it is rebuilt
 *                          with the lookups on, and accepted only if every module that could be read from a Learn page was.
 *   --out <folder>         the work folder: rebuilt labs, rebuild-state.json, and the report. Never inside the labs folder.
 *   --in-place             write accepted labs into the labs folder (needs --backup-dir, or --no-backup)
 *   --apply                only swap accepted labs from a trial in --out into the labs folder (no building)
 *   --backup-dir <folder>  where the whole labs folder is copied before anything in it changes, and where replaced labs are moved
 *   --no-backup            write into the labs folder without a backup (replaced labs still go to a dated folder, never deleted)
 *   --include-ai           also rebuild labs written with AI (spends AI prompts; AI writing must be on in the portal's settings)
 *   --learn on             Microsoft Learn lookups for the builds. They are always on (the default), whatever a lab was built with before.
 *                          For an offline trial set the environment variable LAB_BUILDER_LEARN=off; the tool then refuses to change the labs folder.
 *   --force                rebuild labs already rebuilt, and labs accepted in an earlier run
 *   --max-minutes <n>      stop starting new labs after n minutes (the lab in progress finishes)
 *   --lab-timeout-min <n>  stop one build after n minutes (default 10)
 *   --pause-ms <n>         pause between builds that use Microsoft Learn (default 1500)
 *   --learn-concurrency <n>  modules read from Microsoft Learn at the same time within one lab (default 1: polite to Learn for a long run)
 *   --learn-gap-ms <n>     minimum gap between two Microsoft Learn requests (default 300; LAB_BUILDER_LEARN_MIN_GAP_MS)
 *   --link-gap-ms <n>      minimum gap between two link checks to a Microsoft host (default 400); answers are shared by all labs in the run
 *   --throttle-waits <s,s,s>  seconds to wait before building a lab again when Learn was unreachable or throttling (default 120,300,600).
 *                          A lab is never accepted on curated fallbacks because Learn had a bad minute: it is built again, then reported.
 *   --max-failures-in-a-row <n>  stop the run when this many labs in a row could not be built because Learn was unreachable (default 3)
 *   --accept-learn-topic-gaps  go on when the only modules without a procedure on their Learn page are topics found only on Learn (no reviewed
 *                          steps exist for them): the lab labels each as unverified and the report lists them. Any other module still needs a person.
 *   --report-dir <folder>  where rebuild-report.json and rebuild-report.md go (default: the work folder)
 *   --skip-file-checks     skip the Office, deck and document checks
 *   --json                 print the report as JSON
 *
 * Ctrl+C once finishes the lab in progress, writes the report and stops; twice stops the build at once. Run the same command again to continue:
 * labs already accepted or applied are skipped.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const lib = (name) => import(pathToFileURL(path.join(repo, "portal", "lib", "lab-builder", name)).href);

const args = process.argv.slice(2);
const valueOf = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(name);

if (flag("--help") || flag("-h")) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").match(/\/\*\*([\s\S]*?)\*\//)[1].replace(/^ \* ?/gm, ""));
  process.exit(0);
}

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const { resolveGeneratedLabsDir, resolvePortalDataDir } = await import(pathToFileURL(path.join(repo, "portal", "lib", "storage-config.js")).href);

const root = path.resolve(valueOf("--root") || resolveGeneratedLabsDir());
if (!fs.existsSync(root)) fail(`The generated labs folder was not found: ${root}\nPass --root <folder>.`);

// The portal keeps brand profiles, added products and topics in its data folder, which is the portal folder of whichever checkout runs it. A
// rebuild must see the same ones, so a data folder next to the labs folder is used unless one is chosen. This is set before the portal code loads.
const dataDirArg = valueOf("--data-dir");
if (dataDirArg) process.env.PORTAL_DATA_DIR = path.resolve(dataDirArg);
else if (!process.env.PORTAL_DATA_DIR && !process.env.PORTAL_STORAGE_ROOT) {
  const beside = path.join(path.dirname(root), "portal", "data");
  if (fs.existsSync(beside)) process.env.PORTAL_DATA_DIR = beside;
}
const rebuild = await lib("lab-rebuild.js");
const swap = await lib("lab-rebuild-swap.js");
const { learnLookupsEnabled, learnSwitchNotice } = await lib("learn-switch.js");

const restore = flag("--restore");
const inPlace = flag("--in-place");
const apply = flag("--apply");
const outArg = valueOf("--out");
const backupArg = valueOf("--backup-dir");
const noBackup = flag("--no-backup");
const writesRoot = restore || inPlace || apply;
const mode = restore ? "restore" : inPlace ? "in-place" : apply ? "apply" : outArg ? "trial" : "dry";

if ([restore, inPlace, apply].filter(Boolean).length > 1) fail("Use only one of --restore, --in-place and --apply.");
if (apply && !outArg) fail("--apply needs --out <folder> (the work folder of a trial that accepted labs).");
if ((inPlace || apply || restore) && !backupArg && !noBackup) {
  fail("Refusing to write into the labs folder without a verified backup. Pass --backup-dir <folder> (a new folder outside the labs folder), or --no-backup if you accept that.");
}
if (restore && !backupArg) fail("--restore needs --backup-dir <folder> (the backup to restore from).");

const which = (() => {
  const raw = (valueOf("--lab", "flagged") || "flagged").trim();
  if (raw === "flagged" || raw === "all" || raw === "learn-off") return raw;
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
})();
const learn = valueOf("--learn", "on");
if (learn !== "on") fail('--learn only accepts "on": every lab is rebuilt with Microsoft Learn lookups on, whatever it was built with before. For an offline trial set the environment variable LAB_BUILDER_LEARN=off.');
const numberOf = (name, fallback) => {
  const raw = valueOf(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) fail(`${name} needs a number.`);
  return n;
};
const maxMinutes = numberOf("--max-minutes", 0);
const labTimeoutMs = numberOf("--lab-timeout-min", 10) * 60 * 1000;
const pauseMs = numberOf("--pause-ms", 1500);
const learnConcurrency = Math.max(1, Math.floor(numberOf("--learn-concurrency", 1)));
const learnGapMs = numberOf("--learn-gap-ms", 300);
const linkGapMs = numberOf("--link-gap-ms", 400);
const maxFailuresInARow = Math.max(1, Math.floor(numberOf("--max-failures-in-a-row", 3)));
const throttleWaitsMs = (() => {
  const raw = valueOf("--throttle-waits");
  if (raw === null) return undefined;
  const seconds = raw.split(",").map((s) => Number(s.trim()));
  if (!seconds.length || seconds.some((n) => !Number.isFinite(n) || n < 0)) fail("--throttle-waits needs seconds separated by commas, for example 120,300,600.");
  return seconds.map((n) => n * 1000);
})();
// A long run is polite to Microsoft Learn: the Learn client keeps a gap between requests unless the operator chose otherwise.
if (!process.env.LAB_BUILDER_LEARN_MIN_GAP_MS && learnGapMs > 0) process.env.LAB_BUILDER_LEARN_MIN_GAP_MS = String(Math.round(learnGapMs));
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const json = flag("--json");
const say = (line = "") => {
  if (!json) console.log(line);
};

const backupDir = backupArg ? path.resolve(backupArg) : null;
if (backupDir && (swap.isInside(backupDir, root) || swap.isInside(root, backupDir))) {
  fail("The backup folder must be outside the generated labs folder, and the labs folder must not be inside it.");
}
const outDir = path.resolve(outArg || (backupDir && inPlace ? path.join(backupDir, "rebuild-work") : path.join(os.tmpdir(), `rebuild-labs-${stamp}`)));
if (mode !== "dry" && !restore && swap.isInside(outDir, root)) fail(`Refusing to use a work folder inside the labs folder (${outDir}). Choose another --out.`);
const reportDir = path.resolve(valueOf("--report-dir") || outDir);
if (swap.isInside(reportDir, root) && mode !== "dry") fail(`Refusing to write the report inside the labs folder (${reportDir}).`);

// ── Stop control: Ctrl+C once finishes the lab in progress, twice stops it ───────────────────────
const abort = new AbortController();
let stopRequested = false;
let interrupts = 0;
process.on("SIGINT", () => {
  interrupts += 1;
  stopRequested = true;
  if (interrupts === 1) console.error("\nStopping after the lab in progress. Press Ctrl+C again to stop the build now.");
  else abort.abort("Stopped");
});
const startedAt = Date.now();
const shouldStop = () => stopRequested || (maxMinutes > 0 && Date.now() - startedAt > maxMinutes * 60 * 1000);

// ── Restore ───────────────────────────────────────────────────────────────────────────────────
if (restore) {
  const replacedDir = path.join(backupDir, "replaced-by-restore", stamp);
  const ids = Array.isArray(which) ? which : null;
  const result = swap.restoreFromBackup({ root, backupDir, ids, replacedDir, log: say });
  console.log(`Restored ${result.restored.length} lab(s) from ${backupDir}. The labs they replaced are in ${replacedDir}.`);
  for (const item of result.failed) console.error(`Not restored: ${item.id}: ${item.why}`);
  process.exit(result.failed.length ? 1 : 0);
}

// ── Back up only ──────────────────────────────────────────────────────────────────────────────
if (flag("--backup-only")) {
  if (!backupDir) fail("--backup-only needs --backup-dir <folder>.");
  try {
    const made = swap.createBackup({ root, backupDir, log: say });
    console.log(`Backup ${made.created ? "made" : "reused"} and verified: ${backupDir}\n  ${made.entries} entries, ${made.files} files, ${made.bytes} bytes.\nRestore everything exactly as it was:\n  ${swap.restoreCommand({ backupDir, root })}`);
  } catch (err) {
    fail(`Backup failed: ${err.message}`);
  }
  process.exit(0);
}

// ── Look at the labs ─────────────────────────────────────────────────────────────────────────
say(`Labs folder: ${root}`);
{
  const notice = learnSwitchNotice();
  if (notice) say(notice);
}
say(`Mode: ${mode}. Looking at every lab with the lab gate (an empty picture library, so the answer is the same on any computer)...`);
const plan = rebuild.planRebuild({ root, which, includeAi: flag("--include-ai"), force: flag("--force") });
if (plan.unknown.length) fail(`No such lab in ${root}: ${plan.unknown.join(", ")}`);
const flaggedRows = plan.labs.filter((row) => row.reasons.length);
const ruleCounts = {};
for (const row of plan.labs) for (const code of Object.keys(row.before?.rules || {})) ruleCounts[code] = (ruleCounts[code] || 0) + 1;

if (mode === "dry") {
  const lines = rebuild.dryRunLines(plan.labs);
  const byAction = plan.labs.reduce((acc, row) => ({ ...acc, [row.action]: (acc[row.action] || 0) + 1 }), {});
  const grades = plan.labs.reduce((acc, row) => ({ ...acc, [row.before?.grade || "unknown"]: (acc[row.before?.grade || "unknown"] || 0) + 1 }), {});
  const flaggedRules = {};
  for (const row of flaggedRows) for (const code of row.reasons) flaggedRules[code] = (flaggedRules[code] || 0) + 1;
  if (json) {
    console.log(JSON.stringify({ mode, root, labs: plan.labs.length, flagged: flaggedRows.length, actions: byAction, grades, flaggedRules, plan: plan.labs.map((row) => ({ id: row.id, title: row.facts.title, harness: row.facts.harness, grade: row.before?.grade, flaggedFor: row.reasons, action: row.action, note: row.note })) }, null, 2));
  } else {
    for (const line of lines) console.log(line);
    console.log(`\n${plan.labs.length} lab(s) in the folder, ${flaggedRows.length} flagged. Grades now: ${JSON.stringify(grades)}.`);
    console.log(`Would do: ${JSON.stringify(byAction)}.`);
    console.log(`Flagged for: ${JSON.stringify(flaggedRules)}.`);
    console.log("Nothing was built or written. Add --out <folder> for a trial run.");
  }
  process.exit(0);
}

// A rebuild that writes into the labs folder must read Microsoft Learn; the operator switch is for trials and offline demos.
if (inPlace && !learnLookupsEnabled()) fail("LAB_BUILDER_LEARN=off is set, so labs would be rebuilt without Microsoft Learn. Unset it, or run a trial with --out and apply it later.");

// ── Back up before anything in the labs folder can change ──────────────────────────────────────
let backup = null;
if (writesRoot && !noBackup) {
  say(`Backing up the labs folder to ${backupDir} (verified by file count, size and a hash of every path and size)...`);
  try {
    backup = swap.createBackup({ root, backupDir, log: say });
  } catch (err) {
    fail(`Backup failed, so nothing was changed: ${err.message}`);
  }
  backup.restore = swap.restoreCommand({ backupDir, root });
  say(`Backup ${backup.created ? "made" : "reused"}: ${backup.entries} entries, ${backup.files} files, ${backup.bytes} bytes.`);
}

// ── Phase A: build and check ─────────────────────────────────────────────────────────────────
let state = rebuild.loadState(outDir);
let stopped = false;
if (mode !== "apply") {
  const { checkLabFiles } = flag("--skip-file-checks") ? { checkLabFiles: null } : await import(pathToFileURL(path.join(here, "lib", "lab-file-checks.mjs")).href);
  const deps = { fileChecks: checkLabFiles ? (dir) => checkLabFiles(dir) : null };
  if (flag("--include-ai")) {
    let ai = null;
    deps.authorizeAi = async (choice) => {
      const { createAi, localRequest } = await import(pathToFileURL(path.join(repo, "portal", "lib", "ai", "index.js")).href);
      ai ||= createAi({ env: process.env, dataDir: resolvePortalDataDir() });
      return ai.service.authorize(localRequest(), choice);
    };
  }
  say(`\nPhase A: building ${plan.labs.filter((row) => row.action === "rebuild").length} lab(s), one at a time, into ${path.join(outDir, "labs")}`);
  const built = await rebuild.buildPhase({
    root,
    outDir,
    plan: plan.labs,
    options: {
      learn,
      force: flag("--force"),
      includeAi: flag("--include-ai"),
      labTimeoutMs,
      pauseMs,
      learnConcurrency,
      throttleWaitsMs,
      maxConsecutiveTransient: maxFailuresInARow,
      acceptLearnTopicGaps: flag("--accept-learn-topic-gaps"),
      checkLink: learnLookupsEnabled() ? rebuild.politeLinkChecker({ gapMs: linkGapMs }) : undefined,
      signal: abort.signal,
    },
    deps,
    control: { shouldStop, log: say },
  });
  state = built.state;
  stopped = built.stopped;
}

// ── Phase B: swap accepted labs into the labs folder ────────────────────────────────────────────
let applied = null;
if (writesRoot && !stopped) {
  const replacedDir = path.join(backupDir || outDir, "replaced", stamp);
  say(`\nPhase B: swapping accepted labs into ${root}, one at a time. Replaced labs are moved to ${replacedDir}`);
  applied = rebuild.applyPhase({ root, outDir, replacedDir, state, log: say });
  rebuild.saveState(outDir, state);
} else if (writesRoot && stopped) {
  say("\nStopped before phase B. Run the same command again to continue; labs already accepted are not built again.");
}

// ── Report ───────────────────────────────────────────────────────────────────────────────────
const summary = rebuild.summarizeRun({ plan: plan.labs, state });
const selectedIds = new Set(plan.labs.filter((row) => row.action !== "not-selected").map((row) => row.id));
const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  mode,
  root,
  outDir: mode === "dry" ? null : outDir,
  backup: backup ? { dir: backup.dir, entries: backup.entries, files: backup.files, bytes: backup.bytes, createdAt: backup.createdAt, restore: backup.restore } : null,
  options: { which, learn, includeAi: flag("--include-ai"), force: flag("--force") },
  stopped,
  summary,
  labs: Object.values(state.labs)
    .filter((entry) => selectedIds.has(entry.id))
    .map(({ newDir: _newDir, oldFingerprint: _fingerprint, ...rest }) => rest),
};
rebuild.writeReport(reportDir, report);

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const s = summary;
  console.log("\nSummary");
  console.log(`  flagged ${s.flagged}, rebuilt ${s.rebuilt} (applied ${s.applied}), kept old ${s.keptOld}, skipped AI ${s.skippedAi}, failed ${s.failed}, already rebuilt ${s.skippedAlreadyRebuilt}`);
  console.log(`  grades before ${JSON.stringify(s.gradesBefore)}`);
  console.log(`  grades after  ${JSON.stringify(s.gradesAfter)}${applied ? "" : " (if every accepted lab is applied)"}`);
  const codes = [...new Set([...Object.keys(s.rulesBefore), ...Object.keys(s.rulesAfter)])].sort();
  console.log("  rule                              labs before  labs after");
  for (const code of codes) console.log(`  ${code.padEnd(34)}${String(s.rulesBefore[code] || 0).padStart(11)}${String(s.rulesAfter[code] || 0).padStart(12)}`);
  console.log(`\nReport: ${path.join(reportDir, "rebuild-report.md")}`);
  if (backup) console.log(`Restore everything exactly as it was:\n  ${backup.restore}\nOr restore labs with this tool: node tools/lab-builder/rebuild-labs.mjs --restore --backup-dir "${backupDir}" --root "${root}" [--lab id,id]`);
  if (mode === "trial") console.log(`\nTo apply the accepted labs: node tools/lab-builder/rebuild-labs.mjs --root "${root}" --out "${outDir}" --apply --backup-dir <new backup folder>`);
}
process.exit(0);
