/**
 * Lab discovery and metadata extraction.
 *
 * Scans the labs/ directory, parses each index.md for its metadata table,
 * and returns structured lab objects for the portal API.
 */

import { readFileSync, readdirSync, existsSync, statSync, promises as fsp } from "fs";
import { join, resolve, sep } from "path";

const LABS_DIR = resolve(import.meta.dirname, "..", "..", "labs");
const LABS_DIR_PREFIX = `${LABS_DIR}${sep}`;
const LAB_ID_RE = /^[a-z0-9-]+$/i;
const IGNORED_LAB_DIRECTORIES = new Set(["dist", "node_modules"]);

export function isValidLabId(labId) {
  return typeof labId === "string" && LAB_ID_RE.test(labId);
}

export function shouldSkipLabDirectory(name) {
  return name.startsWith(".") || IGNORED_LAB_DIRECTORIES.has(name);
}

/** Extract the value from a Markdown metadata‐table row like `| ⭐ **DIFFICULTY** | Intermediate |` */
function extractMeta(content, label) {
  const re = new RegExp(`\\|[^|]*\\*\\*${label}\\*\\*[^|]*\\|\\s*(.+?)\\s*\\|`, "i");
  const m = content.match(re);
  return m ? m[1].trim() : null;
}

/** Extract the first H1 heading */
function extractTitle(content) {
  const m = content.match(/^#\s+(.+)$/m);
  return m ? m[1].replace(/^[^\w]*/, "").trim() : "Untitled Lab";
}

/** Extract the overview/description paragraph (first paragraph after ## Overview) */
function extractOverview(content) {
  const m = content.match(/## Overview\s*\n\n([\s\S]*?)(?:\n\n---|\n\n##)/);
  if (m) return m[1].trim().split("\n")[0];
  // fallback: first paragraph after front-matter table
  const fallback = content.match(/\|\s*\n\n---\s*\n\n([\s\S]*?)(?:\n\n---|\n\n##)/);
  return fallback ? fallback[1].trim().split("\n")[0] : "";
}

/** List image files in a lab's assets folder */
function listImages(labDir) {
  const assetsDir = join(labDir, "assets");
  if (!existsSync(assetsDir)) return [];
  return readdirSync(assetsDir)
    .filter((f) => /\.(png|jpg|jpeg|gif|svg|webp)$/i.test(f))
    .map((f) => join("assets", f));
}

/** List all .md files in the lab directory (recursive) */
function listDocs(labDir) {
  const results = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (shouldSkipLabDirectory(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) results.push(full);
    }
  }
  walk(labDir);
  return results;
}

/** One lab's entry for the portal list, from what was read from its folder. Shared by the synchronous and asynchronous scans so they cannot drift apart. */
function describeLab(id, content, images, docs, sizeBytes) {
  const tags = extractMeta(content, "TAGS");
  return {
    id,
    title: extractTitle(content),
    overview: extractOverview(content),
    difficulty: extractMeta(content, "DIFFICULTY") || "Unknown",
    time: extractMeta(content, "TIME") || "Unknown",
    products: extractMeta(content, "PRODUCTS") || "",
    tags: tags ? tags.split(",").map((t) => t.trim()) : [],
    industry: extractMeta(content, "INDUSTRIES") || extractMeta(content, "INDUSTRY") || "General",
    status: extractMeta(content, "STATUS") || "Active",
    images,
    docs,
    sizeBytes,
    available: true,
  };
}

const relativeDoc = (labDir, file) => file.replace(labDir + "\\", "").replace(labDir + "/", "");
const IMAGE_FILE = /\.(png|jpg|jpeg|gif|svg|webp)$/i;

/** Every lab under `dir`, read synchronously: one blocking pass over every file. See discoverLabs and listLabs for the cached ways in. */
function scanLabsSync(dir) {
  if (!existsSync(dir)) return [];

  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && isValidLabId(d.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => {
      const labDir = join(dir, d.name);
      const indexPath = join(labDir, "index.md");

      if (!existsSync(indexPath)) {
        return { id: d.name, title: d.name, available: false };
      }

      const content = readFileSync(indexPath, "utf-8");
      const images = listImages(labDir);
      const docs = listDocs(labDir).map((f) => relativeDoc(labDir, f));

      // Get folder size
      let sizeBytes = 0;
      function walkSize(current) {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          if (shouldSkipLabDirectory(entry.name)) continue;
          const full = join(current, entry.name);
          if (entry.isDirectory()) walkSize(full);
          else sizeBytes += statSync(full).size;
        }
      }
      walkSize(labDir);

      return describeLab(d.name, content, images, docs, sizeBytes);
    });
}

// ── The same scan without blocking the server ──────────────────────────────
// Reading about 40 lab folders (thousands of files) took 1.3 s on one thread, and 7 s the first time, and every page load asked for
// it: nothing else was answered meanwhile, including /healthz. The asynchronous scan below returns the same entries, lets other
// requests run between file reads, and its answer is kept for a short time, so most page loads read no folder at all.

const LABS_SCAN_PARALLEL = 6;

async function readDirectory(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return [];
    throw err;
  }
}

async function listImagesAsync(labDir) {
  const names = await readDirectory(join(labDir, "assets"));
  return names.filter((entry) => IMAGE_FILE.test(entry.name)).map((entry) => join("assets", entry.name));
}

/** The .md files of a lab folder in the same order the synchronous walk finds them, with each folder's file sizes added up. */
async function walkLabAsync(labDir) {
  const docs = [];
  let sizeBytes = 0;
  async function walk(dir) {
    const entries = await readDirectory(dir);
    const sizes = await Promise.all(
      entries
        .filter((entry) => !shouldSkipLabDirectory(entry.name) && !entry.isDirectory())
        .map((entry) => fsp.stat(join(dir, entry.name)).then((info) => info.size, () => 0)),
    );
    sizeBytes += sizes.reduce((sum, size) => sum + size, 0);
    for (const entry of entries) {
      if (shouldSkipLabDirectory(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".md")) docs.push(relativeDoc(labDir, full));
    }
  }
  await walk(labDir);
  return { docs, sizeBytes };
}

async function scanLabsAsync(dir) {
  const top = await readDirectory(dir);
  const folders = top.filter((d) => d.isDirectory() && isValidLabId(d.name)).sort((a, b) => a.name.localeCompare(b.name));
  const labs = new Array(folders.length);
  let next = 0;
  async function worker() {
    while (next < folders.length) {
      const index = next++;
      const name = folders[index].name;
      const labDir = join(dir, name);
      let content;
      try {
        content = await fsp.readFile(join(labDir, "index.md"), "utf-8");
      } catch {
        labs[index] = { id: name, title: name, available: false };
        continue;
      }
      const [images, { docs, sizeBytes }] = await Promise.all([listImagesAsync(labDir), walkLabAsync(labDir)]);
      labs[index] = describeLab(name, content, images, docs, sizeBytes);
    }
  }
  await Promise.all(Array.from({ length: Math.min(LABS_SCAN_PARALLEL, folders.length) }, worker));
  return labs;
}

const labCaches = new Map();

function cacheEntry(dir) {
  let entry = labCaches.get(dir);
  if (!entry) {
    entry = { labs: null, at: 0, refreshing: null };
    labCaches.set(dir, entry);
  }
  return entry;
}

/** How long a scan is reused, in milliseconds (PORTAL_LABS_CACHE_MS; 0 scans every time). */
function labsCacheMs() {
  const raw = Number.parseInt(String(process.env.PORTAL_LABS_CACHE_MS ?? ""), 10);
  return Number.isInteger(raw) && raw >= 0 ? raw : 30_000;
}

/** Scan the labs again without blocking, and keep the answer. Several callers at once share one scan. */
export function refreshLabs(dir = LABS_DIR) {
  const entry = cacheEntry(dir);
  if (!entry.refreshing) {
    entry.refreshing = scanLabsAsync(dir)
      .then((labs) => {
        entry.labs = labs;
        entry.at = Date.now();
        return labs;
      })
      .finally(() => {
        entry.refreshing = null;
      });
  }
  return entry.refreshing;
}

/**
 * The labs, without blocking the server. A recent scan is returned as it is; an older one is returned at once while a fresh scan
 * runs in the background, so one request is never the one that waits (only the very first request after a start, if nothing has
 * warmed the list, waits for the first scan). The returned list is shared: read it, do not change it.
 * @param {{dir?: string, maxAgeMs?: number}} [options] `maxAgeMs: 0` always waits for a fresh scan.
 */
export async function listLabs({ dir = LABS_DIR, maxAgeMs = labsCacheMs() } = {}) {
  const entry = cacheEntry(dir);
  if (maxAgeMs <= 0 || !entry.labs) return refreshLabs(dir);
  if (Date.now() - entry.at >= maxAgeMs) refreshLabs(dir).catch(() => {});
  return entry.labs;
}

/**
 * Discover all labs and return structured metadata, synchronously (for the callers that need the list in the middle of other work).
 * It answers from the same short-lived cache as listLabs, so after the first scan it no longer reads a single file; only a
 * call that finds nothing cached scans the folders itself.
 * @returns {Array<Object>} Array of lab metadata objects (a copy: change it freely)
 */
export function discoverLabs({ dir = LABS_DIR } = {}) {
  const entry = cacheEntry(dir);
  const maxAgeMs = labsCacheMs();
  if (maxAgeMs > 0 && entry.labs) {
    if (Date.now() - entry.at >= maxAgeMs) refreshLabs(dir).catch(() => {});
    return structuredClone(entry.labs);
  }
  const labs = scanLabsSync(dir);
  if (maxAgeMs > 0) {
    entry.labs = labs;
    entry.at = Date.now();
  }
  return structuredClone(labs);
}

/**
 * Get full Markdown content for a specific lab.
 * @param {string} labId - The lab folder name
 * @returns {string|null} The index.md content or null
 */
export function getLabContent(labId) {
  const labPath = getLabPath(labId);
  if (!labPath) return null;
  const indexPath = join(labPath, "index.md");
  if (!existsSync(indexPath)) return null;
  return readFileSync(indexPath, "utf-8");
}

/**
 * Get the absolute path to a lab directory.
 * @param {string} labId - The lab folder name
 * @returns {string|null} Absolute path, or null for an invalid id
 */
export function getLabPath(labId) {
  if (!isValidLabId(labId)) return null;
  const labPath = resolve(LABS_DIR, labId);
  return labPath.startsWith(LABS_DIR_PREFIX) ? labPath : null;
}
