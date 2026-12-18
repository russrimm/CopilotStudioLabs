// The numbered steps of each module of a generated lab, read from the lab's own text (index.md), so a Learn-only slot can be planned against the WHOLE procedure and not
// only its first step. A slot carries just step 1 ("Follow step 1 of this module: Sign in to Power Apps."), which says nothing about the screen the lab's procedure is
// really about; the steps that follow do. Reads only; nothing here changes a lab.

import fs from "node:fs";
import path from "node:path";

import { extractModuleStepsFromMarkdown } from "../lab-builder/lab-screenshots.js";

const cache = new Map();
const LINK = /\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g;
const MAX_STEPS = 40;
const MAX_STEP = 400;

/** A step with its link targets removed and its bold names kept. */
const readable = (step) => String(step ?? "").replace(LINK, "$1").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_STEP);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The steps of every module of a lab, by module id.
 * @param {string} labDir the folder of one generated lab
 * @returns {Map<string, string[]>} empty when the lab has no readable text
 */
export function readLabProcedures(labDir) {
  const indexFile = path.join(labDir, "index.md");
  let key;
  try {
    const info = fs.statSync(indexFile);
    key = `${path.resolve(indexFile)}|${info.size}|${info.mtimeMs}`;
  } catch {
    return new Map();
  }
  const hit = cache.get(key);
  if (hit) return hit;
  const procedures = new Map();
  const manifest = readJson(path.join(labDir, "manifest.json"));
  let markdown = "";
  try {
    markdown = fs.readFileSync(indexFile, "utf8");
  } catch {
    markdown = "";
  }
  for (const mod of Array.isArray(manifest?.modules) ? manifest.modules : []) {
    if (!mod?.id) continue;
    let steps = null;
    try {
      steps = extractModuleStepsFromMarkdown(markdown, mod);
    } catch {
      steps = null;
    }
    const list = (steps || []).map(readable).filter(Boolean).slice(0, MAX_STEPS);
    if (list.length) procedures.set(mod.id, list);
  }
  if (cache.size > 40) cache.clear();
  cache.set(key, procedures);
  return procedures;
}

/** The shot with its module's procedure when it is a Learn slot and the lab has one. */
export function withProcedure(shot, procedures) {
  if (!shot || String(shot.section || "").toLowerCase() !== "learn" || !procedures?.size) return shot;
  const steps = procedures.get(shot.featureId || shot.feature);
  return steps?.length ? { ...shot, procedure: steps } : shot;
}
