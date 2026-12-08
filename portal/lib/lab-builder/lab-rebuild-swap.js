/**
 * File work for the bulk lab rebuild (tools/lab-builder/rebuild-labs.mjs): copy a folder and prove the copy is whole, back up the
 * generated-labs folder before anything in it changes, and swap one rebuilt lab in for the old one without losing the old one.
 *
 * Nothing here deletes a lab. A lab that is replaced is first renamed aside (one atomic step inside the labs folder, so a reader
 * sees the old lab or the new lab, never half of either), and only then copied to its dated "replaced" folder and checked there.
 * The aside folder is removed only after that check passes.
 *
 * Every folder this file makes inside the labs folder starts with ".blob-tmp-rebuild-": the list, the lab routes, the exports and
 * the Azure Blob mirror all skip names like that.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { renameWithRetry, sleepSync, writeJsonAtomic } from "../concurrency/atomic-file.js";
import { TRASH_PREFIX } from "./lab-state.js";

export const TEMP_PREFIX = ".blob-tmp-rebuild-";
export const BACKUP_MANIFEST = "backup-manifest.json";
export const BACKUP_LABS_DIR = "generated-labs";
const LAB_ID = /^[a-z0-9-]{1,100}$/i;
const COPY_ATTEMPTS = 3;
const SWAP_ATTEMPTS = 4;

export class RebuildFileError extends Error {}

/** Whether `child` is `parent` or sits inside it. */
export function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

/**
 * What a folder holds: file count, total bytes, and a hash of every relative path with its size. Two folders with the same
 * numbers hold the same files, so a copy is proven by comparing them. A single file gives its own size and content hash.
 */
export function treeStats(target) {
  const info = fs.lstatSync(target);
  if (!info.isDirectory()) {
    return { files: 1, bytes: info.size, hash: sha256(fs.readFileSync(target)) };
  }
  const lines = [];
  let files = 0;
  let bytes = 0;
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort(byName)) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        lines.push(`${rel}/`);
        walk(full, rel);
      } else if (entry.isFile()) {
        const size = fs.statSync(full).size;
        files += 1;
        bytes += size;
        lines.push(`${rel}\t${size}`);
      } else {
        lines.push(`${rel}\tlink`);
      }
    }
  };
  walk(target, "");
  return { files, bytes, hash: sha256(lines.join("\n")) };
}

const sameStats = (a, b) => a.files === b.files && a.bytes === b.bytes && a.hash === b.hash;
const describeStats = (s) => `${s.files} file(s), ${s.bytes} byte(s)`;

/** Bytes free on the volume that holds `target` (or its nearest existing parent); null when the platform cannot say. */
export function freeBytes(target) {
  let dir = path.resolve(target);
  while (!fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  try {
    const stat = fs.statfsSync(dir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return null;
  }
}

/**
 * Copy `src` to a new `dest` and prove the copy: the source must not change while it is copied, and the copy must hold the same
 * files. A failed attempt removes only the partial copy this call made, then tries again.
 *
 * @returns {{files: number, bytes: number, hash: string}} what was copied
 */
export function copyVerified(src, dest, { attempts = COPY_ATTEMPTS } = {}) {
  if (fs.existsSync(dest)) throw new RebuildFileError(`The copy target already exists: ${dest}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let lastProblem = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const before = treeStats(src);
      fs.cpSync(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      const copied = treeStats(dest);
      const after = treeStats(src);
      if (!sameStats(before, after)) lastProblem = "the source changed while it was being copied";
      else if (!sameStats(before, copied)) lastProblem = `the copy holds ${describeStats(copied)} but the source holds ${describeStats(before)}`;
      else return before;
    } catch (err) {
      lastProblem = err.message;
    }
    fs.rmSync(dest, { recursive: true, force: true });
    if (attempt < attempts) sleepSync(250 * attempt);
  }
  throw new RebuildFileError(`Could not make a verified copy of ${src}: ${lastProblem}.`);
}

const skipsBackup = (name) => name.startsWith(TRASH_PREFIX) || name.startsWith(TEMP_PREFIX);

/** The top-level entries of the labs folder a backup holds: every lab folder and any file, but not trash or this tool's temporary folders. */
export function backupEntries(root) {
  return fs
    .readdirSync(path.resolve(root), { withFileTypes: true })
    .filter((entry) => (entry.isDirectory() || entry.isFile()) && !skipsBackup(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function readBackupManifest(backupDir) {
  const file = path.join(path.resolve(backupDir), BACKUP_MANIFEST);
  try {
    const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
    return manifest && manifest.version === 1 && manifest.entries && typeof manifest.entries === "object" ? manifest : null;
  } catch {
    return null;
  }
}

/**
 * Check a finished backup against the numbers saved when it was made: every entry must still hold the same files.
 * Pass `only` (a list of lab ids) to check just those.
 *
 * @returns {{ok: boolean, problems: string[], entries: number, files: number, bytes: number, manifest: object|null}}
 */
export function verifyBackup(backupDir, { only = null } = {}) {
  const manifest = readBackupManifest(backupDir);
  if (!manifest) return { ok: false, problems: [`No readable ${BACKUP_MANIFEST} in ${backupDir}.`], entries: 0, files: 0, bytes: 0, manifest: null };
  const labsDir = path.join(path.resolve(backupDir), BACKUP_LABS_DIR);
  const problems = [];
  let files = 0;
  let bytes = 0;
  let entries = 0;
  const wanted = only ? new Set(only) : null;
  for (const [name, saved] of Object.entries(manifest.entries)) {
    if (wanted && !wanted.has(name)) continue;
    entries += 1;
    try {
      const now = treeStats(path.join(labsDir, name));
      files += now.files;
      bytes += now.bytes;
      if (!sameStats(now, saved)) problems.push(`${name}: the backup holds ${describeStats(now)}, but ${describeStats(saved)} were saved.`);
    } catch (err) {
      problems.push(`${name}: ${err.code === "ENOENT" ? "missing from the backup" : err.message}`);
    }
  }
  if (wanted) for (const id of wanted) if (!manifest.entries[id]) problems.push(`${id}: not in the backup.`);
  return { ok: problems.length === 0, problems, entries, files, bytes, manifest };
}

/**
 * Copy the whole labs folder to `backupDir` and prove it, once, before anything in the folder changes. A backup folder that already
 * holds a finished backup is checked and reused; a non-empty folder with no backup in it is refused.
 *
 * @returns {{ok: true, created: boolean, dir: string, entries: number, files: number, bytes: number, createdAt: string}}
 */
export function createBackup({ root, backupDir, now = () => new Date(), log = () => {} }) {
  const rootAbs = path.resolve(root);
  const backupAbs = path.resolve(backupDir);
  if (isInside(backupAbs, rootAbs) || isInside(rootAbs, backupAbs)) {
    throw new RebuildFileError("The backup folder must be outside the generated labs folder, and the labs folder must not be inside it.");
  }
  if (!fs.existsSync(rootAbs)) throw new RebuildFileError(`The generated labs folder was not found: ${rootAbs}`);

  if (readBackupManifest(backupAbs)) {
    const checked = verifyBackup(backupAbs);
    if (!checked.ok) throw new RebuildFileError(`The backup in ${backupAbs} does not match what was saved when it was made: ${checked.problems.slice(0, 3).join(" ")}`);
    log(`Backup ${backupAbs} was made earlier and still checks out (${checked.entries} entries, ${checked.files} files, ${checked.bytes} bytes).`);
    return { ok: true, created: false, dir: backupAbs, entries: checked.entries, files: checked.files, bytes: checked.bytes, createdAt: checked.manifest.createdAt };
  }
  if (fs.existsSync(backupAbs) && fs.readdirSync(backupAbs).length) {
    throw new RebuildFileError(`The backup folder ${backupAbs} is not empty and holds no finished backup. Choose a new folder.`);
  }

  const names = backupEntries(rootAbs);
  const sizes = names.map((name) => treeStats(path.join(rootAbs, name)));
  const totalBytes = sizes.reduce((sum, s) => sum + s.bytes, 0);
  const free = freeBytes(backupAbs);
  const needed = Math.ceil(totalBytes * 1.05) + 64 * 1024 * 1024;
  if (free !== null && free < needed) {
    throw new RebuildFileError(`Not enough free disk space for the backup: ${totalBytes} bytes of labs need about ${needed} bytes, and ${free} are free.`);
  }

  const labsDir = path.join(backupAbs, BACKUP_LABS_DIR);
  fs.mkdirSync(labsDir, { recursive: true });
  const entries = {};
  names.forEach((name, index) => {
    entries[name] = copyVerified(path.join(rootAbs, name), path.join(labsDir, name));
    if ((index + 1) % 10 === 0 || index + 1 === names.length) log(`Backed up ${index + 1} of ${names.length} entries...`);
  });
  const files = Object.values(entries).reduce((sum, s) => sum + s.files, 0);
  const bytes = Object.values(entries).reduce((sum, s) => sum + s.bytes, 0);
  const createdAt = now().toISOString();
  writeJsonAtomic(path.join(backupAbs, BACKUP_MANIFEST), { version: 1, createdAt, sourceRoot: rootAbs, totals: { entries: names.length, files, bytes }, entries });

  // The saved numbers are checked against what is on disk now, not against the copy step's own bookkeeping.
  const checked = verifyBackup(backupAbs);
  if (!checked.ok || checked.files !== files || checked.bytes !== bytes) {
    throw new RebuildFileError(`The backup could not be verified: ${checked.problems.slice(0, 3).join(" ") || "the totals differ"}`);
  }
  return { ok: true, created: true, dir: backupAbs, entries: names.length, files, bytes, createdAt };
}

/** The PowerShell lines that put every lab back exactly as the backup holds it (one robocopy mirror per lab folder). */
export function restoreCommand({ backupDir, root }) {
  const labs = path.join(path.resolve(backupDir), BACKUP_LABS_DIR);
  return `Get-ChildItem -LiteralPath "${labs}" -Directory | ForEach-Object { robocopy $_.FullName (Join-Path "${path.resolve(root)}" $_.Name) /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS }`;
}

/**
 * Recover from a swap that was cut off. A lab folder set aside whose id has no lab in the labs folder is put back; one whose lab is
 * in place is reported and left where it is (its copy to the "replaced" folder did not finish, and nothing is deleted).
 *
 * @returns {{restored: string[], leftover: string[]}}
 */
export function recoverInterruptedSwaps(root) {
  const rootAbs = path.resolve(root);
  const restored = [];
  const leftover = [];
  for (const entry of fs.readdirSync(rootAbs, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(`${TEMP_PREFIX}old-`)) continue;
    const id = entry.name.slice(`${TEMP_PREFIX}old-`.length);
    const aside = path.join(rootAbs, entry.name);
    if (LAB_ID.test(id) && !fs.existsSync(path.join(rootAbs, id))) {
      renameWithRetry(aside, path.join(rootAbs, id));
      restored.push(id);
    } else {
      leftover.push(aside);
    }
  }
  return { restored, leftover };
}

function uniqueDest(dir, id) {
  let candidate = path.join(dir, id);
  for (let n = 2; fs.existsSync(candidate); n += 1) candidate = path.join(dir, `${id}-${n}`);
  return candidate;
}

function isCrossDevice(err) {
  return err?.code === "EXDEV";
}

/** Move a folder: a rename when the volumes match, otherwise a verified copy and then removal of the source. */
function moveVerified(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    renameWithRetry(from, to);
    return;
  } catch (err) {
    if (!isCrossDevice(err)) throw err;
  }
  copyVerified(from, to);
  fs.rmSync(from, { recursive: true, force: true });
}

function labFolderProblem(dir) {
  if (!fs.existsSync(path.join(dir, "manifest.json")) || !fs.existsSync(path.join(dir, "index.md"))) return "it has no manifest.json and index.md";
  if (fs.existsSync(path.join(dir, ".building"))) return "it is still marked as being built";
  return null;
}

/**
 * Put `newDir` in place as lab `id` in the labs folder and move the old lab to `replacedDir/<id>`.
 *
 *  1. copy the new lab next to the labs (same volume) and prove the copy;
 *  2. rename the old lab aside, then rename the copy to the lab's id (a reader sees the old lab or the new lab);
 *  3. move the old lab to the replaced folder, verified, and only then remove the aside folder.
 *
 * A failure before step 2 changes nothing. A failure in step 2 puts the old lab back. A failure in step 3 leaves the old lab in the
 * aside folder and says so.
 *
 * @returns {{ok: boolean, error?: string, replacedTo?: string|null, warning?: string}}
 */
export function swapLabIn({ root, id, newDir, replacedDir, log = () => {} }) {
  if (!LAB_ID.test(String(id))) return { ok: false, error: `${id} is not a lab id.` };
  const rootAbs = path.resolve(root);
  const target = path.join(rootAbs, id);
  const incoming = path.join(rootAbs, `${TEMP_PREFIX}in-${id}`);
  const aside = path.join(rootAbs, `${TEMP_PREFIX}old-${id}`);
  const problem = labFolderProblem(newDir);
  if (problem) return { ok: false, error: `The new lab cannot be used: ${problem}.` };
  if (fs.existsSync(aside)) return { ok: false, error: `A cut-off swap left ${aside}. The apply step puts a missing lab back from such a folder first; check what is there, then run it again.` };
  // A partial copy of a lab that still exists in the work folder holds nothing that is not somewhere else.
  fs.rmSync(incoming, { recursive: true, force: true });

  try {
    copyVerified(newDir, incoming);
  } catch (err) {
    fs.rmSync(incoming, { recursive: true, force: true });
    return { ok: false, error: err.message };
  }

  const hadOld = fs.existsSync(target);
  let swapped = false;
  let lastError = "";
  for (let attempt = 1; attempt <= SWAP_ATTEMPTS && !swapped; attempt += 1) {
    try {
      if (hadOld) renameWithRetry(target, aside);
    } catch (err) {
      lastError = `the old lab could not be moved aside (${err.code || err.message}); it may be in use`;
      sleepSync(1000 * attempt);
      continue;
    }
    try {
      renameWithRetry(incoming, target);
      swapped = true;
    } catch (err) {
      lastError = `the new lab could not be put in place (${err.code || err.message})`;
      if (hadOld) renameWithRetry(aside, target);
      sleepSync(1000 * attempt);
    }
  }
  if (!swapped) {
    fs.rmSync(incoming, { recursive: true, force: true });
    return { ok: false, error: `Left the old lab in place: ${lastError}.` };
  }
  if (!hadOld) return { ok: true, replacedTo: null };

  const dest = uniqueDest(path.resolve(replacedDir), id);
  try {
    moveVerified(aside, dest);
    return { ok: true, replacedTo: dest };
  } catch (err) {
    log(`The old lab ${id} stays in ${aside} (${err.message}).`);
    return { ok: true, replacedTo: aside, warning: `The new lab is in place, but the old lab could not be moved to the replaced folder (${err.message}). It is in ${aside}; nothing was deleted.` };
  }
}

/**
 * Put labs back from a backup made by createBackup: each lab is swapped in like a rebuilt one, and the lab it replaces (the
 * rebuilt one) goes to `replacedDir`. Checks the backup first. Without `ids`, every lab folder in the backup is restored.
 *
 * @returns {{restored: string[], failed: {id: string, why: string}[]}}
 */
export function restoreFromBackup({ root, backupDir, ids = null, replacedDir, log = () => {} }) {
  const checked = verifyBackup(backupDir, { only: ids });
  if (!checked.ok) throw new RebuildFileError(`The backup does not check out: ${checked.problems.slice(0, 3).join(" ")}`);
  const labsDir = path.join(path.resolve(backupDir), BACKUP_LABS_DIR);
  const names = (ids || Object.keys(checked.manifest.entries)).filter((name) => LAB_ID.test(name) && fs.statSync(path.join(labsDir, name)).isDirectory());
  const restored = [];
  const failed = [];
  for (const id of names) {
    const swap = swapLabIn({ root, id, newDir: path.join(labsDir, id), replacedDir, log });
    if (swap.ok) restored.push(id);
    else failed.push({ id, why: swap.error });
  }
  return { restored, failed };
}
