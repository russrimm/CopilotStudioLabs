/**
 * Walkthrough PDFs for the built-in labs (`labs/<id>/index.md`), behind `GET /api/labs/:id/pdf`.
 *
 * A PDF comes from one of two places, tried in this order:
 *   1. a PDF made ahead of time into the PDF folder (`dist/lab-pdfs/<id>-walkthrough.pdf`, see tools/lab-pdf), when it is
 *      newer than the lab's text and pictures;
 *   2. a PDF the portal builds on demand with its own zero-dependency PDF builder (the one that makes a generated lab's
 *      PDF) and keeps in a cache folder. The cache name carries a fingerprint of the lab's text and pictures, so a lab that
 *      changes is built again and an unchanged lab is built once. No browser is needed, so this works in the deployed image.
 *
 * Building runs in the export worker pool (one at a time, with a time limit and a waiting-line limit), is rate limited per
 * visitor, and is shared: many people asking for the same lab at once cause one build. Every message a person can read is
 * plain language: no commands, no folders.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { isValidLabId } from "./labs.js";
import { renderMarkdownToPdfBuffer } from "./lab-builder/pdf-builder.js";
import { plainText } from "./lab-builder/plain-text.js";
import { isPlaceholder } from "./lab-builder/placeholder-detect.js";
import { MIN_CAPTURED_BYTES } from "./lab-builder/slots.js";

export const LAB_NOT_FOUND = "That lab could not be found.";
export const LAB_ID_INVALID = "That lab link is not valid.";
export const PDF_NOT_AVAILABLE = "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser.";
export const PDF_BUSY = "PDFs are being prepared for other people right now. Try again in a minute, or use Print / Save PDF to make one from your browser.";
export const PDF_TOO_SLOW = "That PDF took too long to prepare. Try again in a minute, or use Print / Save PDF to make one from your browser.";
export const PDF_FAILED = "The PDF for this lab could not be prepared. Use Print / Save PDF to make one from your browser.";

const PICTURE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g)$/i;
const PICTURE_SRC = /^(?:\.\/)?assets\/([A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g))$/i;
/** How long a lab whose PDF could not be built is reported as "not available" before the build is tried again. */
const FAILURE_MEMORY_MS = 5 * 60 * 1000;

/** The PDF builder's own files, so a change to how PDFs are drawn also changes every cached file's name. */
const RENDERER_STAMP = [new URL("./lab-builder/pdf-builder.js", import.meta.url), new URL(import.meta.url)]
  .map((url) => {
    try {
      const stat = statSync(url);
      return `${stat.size}:${Math.round(stat.mtimeMs)}`;
    } catch {
      return "unknown";
    }
  })
  .join("|");

/** A lab's folder, only when the id is well formed and the folder is directly inside the labs folder. */
function resolveLabDir(labsRoot, labId) {
  if (!isValidLabId(labId)) return null;
  const root = resolve(labsRoot);
  const labDir = resolve(root, labId);
  return labDir.startsWith(`${root}${sep}`) ? labDir : null;
}

function labPictures(labDir) {
  const assetsDir = join(labDir, "assets");
  if (!existsSync(assetsDir)) return [];
  return readdirSync(assetsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && PICTURE_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function labTitle(markdown, labId) {
  const match = String(markdown).match(/^#\s+(.+)$/m);
  const title = match ? match[1].replace(/^[^\p{L}\p{N}]*/u, "").trim() : "";
  return title || labId;
}

/**
 * What the PDF is made from: the lab's text, its title, and a fingerprint of the text plus every picture's name, size, and
 * change time. Returns null when the lab does not exist and `{ empty: true }` when it has no text.
 */
export function inspectLab(labsRoot, labId) {
  const labDir = resolveLabDir(labsRoot, labId);
  if (!labDir) return null;
  const indexPath = join(labDir, "index.md");
  if (!existsSync(indexPath)) return null;
  const markdown = readFileSync(indexPath, "utf8");
  const hash = createHash("sha256").update(RENDERER_STAMP).update("\0").update(markdown);
  for (const name of labPictures(labDir)) {
    const stat = statSync(join(labDir, "assets", name));
    hash.update(`\0${name}:${stat.size}:${Math.round(stat.mtimeMs)}`);
  }
  return {
    labId,
    labDir,
    indexPath,
    markdown,
    title: labTitle(markdown, labId),
    empty: !markdown.trim(),
    fingerprint: hash.digest("hex").slice(0, 24),
  };
}

/**
 * A screenshot the lab refers to as `assets/<name>` or `./assets/<name>`, or null. Nothing outside the lab's assets folder is
 * read, and a placeholder picture is no screenshot, so the PDF shows a "Figure" caption in its place (as every other export does).
 */
function readLabPicture(labDir, src) {
  const match = String(src || "").trim().match(PICTURE_SRC);
  if (!match) return null;
  const file = resolve(labDir, "assets", match[1]);
  if (!file.startsWith(`${resolve(labDir, "assets")}${sep}`) || !existsSync(file)) return null;
  try {
    const bytes = readFileSync(file);
    return bytes.length < MIN_CAPTURED_BYTES || isPlaceholder(bytes) ? null : bytes;
  } catch {
    return null;
  }
}

/**
 * Build a built-in lab's walkthrough PDF. Runs in the export worker (see exports/render-worker.js), so it only takes and
 * returns plain data and Buffers.
 * @returns {{status: 200, labId: string, title: string, buffer: Buffer} | {status: number, error: string}}
 */
export function renderBuiltInLabPdf(labsRoot, labId) {
  const lab = inspectLab(labsRoot, labId);
  if (!lab) return { status: 404, error: LAB_NOT_FOUND };
  if (lab.empty) return { status: 404, error: PDF_NOT_AVAILABLE };
  // The built-in labs carry callout emoji. Turning them into words here, a line at a time, keeps "Tip:" and "Important:"
  // right; the PDF builder alone would see each symbol by itself and print "Partial".
  const buffer = renderMarkdownToPdfBuffer(plainText(lab.markdown), {
    title: lab.title,
    resolveImageBuffer: (src) => readLabPicture(lab.labDir, src),
  });
  return { status: 200, labId, title: lab.title, buffer };
}

function fileNameFor(title, labId) {
  const base = String(title || "")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return `${base || labId} - Walkthrough.pdf`;
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The ready-made PDF in the PDF folder, but only while it is newer than the lab's text and pictures. */
function freshMadeAheadPdf(pdfRoot, lab) {
  if (!pdfRoot) return null;
  const file = join(pdfRoot, `${lab.labId}-walkthrough.pdf`);
  if (!isFile(file)) return null;
  const madeAt = statSync(file).mtimeMs;
  if (statSync(lab.indexPath).mtimeMs > madeAt) return null;
  const pictures = labPictures(lab.labDir);
  return pictures.every((name) => statSync(join(lab.labDir, "assets", name)).mtimeMs <= madeAt) ? file : null;
}

/**
 * @param {object} options
 * @param {string} options.labsRoot the labs folder
 * @param {string} [options.pdfRoot] the folder of PDFs made ahead of time
 * @param {string} options.cacheDir where PDFs built on demand are kept
 * @param {(name: string, args: unknown[]) => Promise<any>} [options.render] runs a named renderer (the export service)
 * @param {boolean} [options.generate] false turns on-demand building off; only made-ahead PDFs are offered
 * @param {() => number} [options.now] clock, injectable for tests
 */
export function createLabPdfService({ labsRoot, pdfRoot = null, cacheDir, render, generate = true, now = Date.now }) {
  const building = new Map();
  const failures = new Map();

  const canBuild = Boolean(generate && typeof render === "function");

  function failedRecently(lab) {
    const until = failures.get(lab.fingerprint);
    if (!until) return false;
    if (until > now()) return true;
    failures.delete(lab.fingerprint);
    return false;
  }

  function cachePath(lab) {
    return join(cacheDir, `${lab.labId}-${lab.fingerprint}.pdf`);
  }

  /** Where the PDF is now without building anything: `{ file, source }`, or null. */
  function locate(lab) {
    const madeAhead = freshMadeAheadPdf(pdfRoot, lab);
    if (madeAhead) return { file: madeAhead, source: "made-ahead" };
    const cached = cachePath(lab);
    if (isFile(cached)) return { file: cached, source: "cache" };
    return null;
  }

  /** Is there a PDF for this lab, or can one be built now? Fast: it never builds. */
  function status(labId) {
    const lab = inspectLab(labsRoot, labId);
    if (!lab) return { status: isValidLabId(labId) ? 404 : 400, error: isValidLabId(labId) ? LAB_NOT_FOUND : LAB_ID_INVALID };
    const fileName = fileNameFor(lab.title, lab.labId);
    if (lab.empty) return { status: 200, available: false, ready: false, fileName: null, message: PDF_NOT_AVAILABLE };
    const found = locate(lab);
    if (found) return { status: 200, available: true, ready: true, source: found.source, fileName };
    if (canBuild && !failedRecently(lab)) return { status: 200, available: true, ready: false, source: "on-demand", fileName };
    return { status: 200, available: false, ready: false, fileName: null, message: PDF_NOT_AVAILABLE };
  }

  function writeCache(lab, buffer) {
    try {
      mkdirSync(cacheDir, { recursive: true });
      const target = cachePath(lab);
      const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(temp, buffer);
      renameSync(temp, target);
      for (const entry of readdirSync(cacheDir)) {
        if (entry.startsWith(`${lab.labId}-`) && entry.endsWith(".pdf") && join(cacheDir, entry) !== target && /^[a-z0-9-]+-[0-9a-f]{24}\.pdf$/i.test(entry)) {
          rmSync(join(cacheDir, entry), { force: true });
        }
      }
      return target;
    } catch {
      return null;
    }
  }

  /**
   * Get the PDF to send. `allowBuild(lab)` is asked only when the PDF has to be built, so serving a PDF that is ready never
   * counts against anyone's limit; it returns null to go ahead or `{ status, error, retryAfterSec }` to refuse.
   * @returns {Promise<{status: 200, file?: string, buffer?: Buffer, fileName: string, disposition: string, source: string} | {status: number, error: string, retryAfterSec?: number}>}
   */
  async function get(labId, { allowBuild } = {}) {
    const lab = inspectLab(labsRoot, labId);
    if (!lab) return { status: isValidLabId(labId) ? 404 : 400, error: isValidLabId(labId) ? LAB_NOT_FOUND : LAB_ID_INVALID };
    if (lab.empty) return { status: 404, error: PDF_NOT_AVAILABLE };
    const fileName = fileNameFor(lab.title, lab.labId);
    const disposition = contentDisposition(fileName);

    const found = locate(lab);
    if (found) return { status: 200, file: found.file, fileName, disposition, source: found.source };
    if (!canBuild || failedRecently(lab)) return { status: 404, error: PDF_NOT_AVAILABLE };

    let pending = building.get(lab.fingerprint);
    if (!pending) {
      const refusal = typeof allowBuild === "function" ? allowBuild(lab) : null;
      if (refusal) return refusal;
      pending = (async () => {
        const rendered = await render("renderBuiltInLabPdf", [labsRoot, lab.labId]);
        if (!rendered || rendered.status !== 200 || !rendered.buffer?.length) {
          const error = new Error(rendered?.error || PDF_FAILED);
          error.status = rendered?.status || 500;
          throw error;
        }
        return { buffer: rendered.buffer, file: writeCache(lab, rendered.buffer) };
      })();
      building.set(lab.fingerprint, pending);
      const forget = () => building.delete(lab.fingerprint);
      pending.then(forget, forget);
    }

    try {
      const built = await pending;
      return built.file
        ? { status: 200, file: built.file, fileName, disposition, source: "on-demand" }
        : { status: 200, buffer: built.buffer, fileName, disposition, source: "on-demand" };
    } catch (err) {
      const status = Number(err?.status);
      if (status === 503 || status === 504 || err?.code === "queue-full" || err?.code === "timeout") {
        return { status: 503, error: status === 504 || err?.code === "timeout" ? PDF_TOO_SLOW : PDF_BUSY, retryAfterSec: 30 };
      }
      if (status === 404) return { status: 404, error: PDF_NOT_AVAILABLE };
      if (status === 410) return { status: 503, error: PDF_BUSY, retryAfterSec: 5 };
      failures.set(lab.fingerprint, now() + FAILURE_MEMORY_MS);
      return { status: 500, error: PDF_FAILED };
    }
  }

  return { status, get };
}
