/**
 * How fresh a generated lab is, in the words the trainer needs (training readiness, risk 8).
 *
 * A lab is a snapshot of Microsoft Learn on the day it was built, and about half of its modules use curated catalog steps that
 * were never read from a live page. This reads when the lab was built, when it was last checked against Microsoft Learn, and how many
 * modules use curated steps, from manifest.json and screenshots/learn-state.json. The lab gate (teach-gate.js) and the facilitator
 * guide (its first-page line and its walkthrough) share it.
 *
 * The lab has no class date: nothing in a lab's data says when it will be taught. Age is therefore measured from the build, or from the
 * last Check against Microsoft Learn when there is one, and the text says so. Adding a class date to the wizard is a separate change.
 */

import fs from "node:fs";
import path from "node:path";

/** Policy: a lab last built or checked more than this many days ago is polish, and more than the second figure is a gap to fix. */
export const STALE_POLISH_DAYS = 14;
export const STALE_GAP_DAYS = 60;
/** Policy: re-run Check against Microsoft Learn this many days before class. */
export const RECHECK_BEFORE_CLASS_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

const isoDay = (value) => {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(String(value ?? ""));
  return match ? match[0] : "";
};

const latest = (values) => values.filter((v) => isoDay(v) && Number.isFinite(Date.parse(v))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;

/** The Check against Microsoft Learn record of a lab folder, or null. */
export function readLearnState(labDir) {
  if (!labDir) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(labDir, "screenshots", "learn-state.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * @param {object} args
 * @param {object} args.manifest the lab's manifest.json
 * @param {object|null} [args.learnState] screenshots/learn-state.json (see readLearnState)
 * @param {Date} [args.now]
 * @returns {{builtOn: string, checkedOn: string, ageDays: number|null, basis: "check"|"build"|null, modules: number, curated: number,
 *            curatedPercent: number, curatedLabels: string[], hasData: boolean}}
 */
export function labFreshness({ manifest, learnState = null, now = new Date() } = {}) {
  const builtAt = manifest?.generatedAt || null;
  const checkedAt = latest([manifest?.verifiedAt, learnState?.lastRevalidatedAt]);
  const since = checkedAt || builtAt;
  const ageDays = since && Number.isFinite(Date.parse(since)) ? Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / DAY_MS)) : null;
  const records = (Array.isArray(manifest?.modules) ? manifest.modules : []).filter((m) => m?.steps && typeof m.steps === "object");
  const curatedModules = records.filter((m) => m.steps.source === "catalog-fallback");
  return {
    builtOn: isoDay(builtAt),
    checkedOn: isoDay(checkedAt),
    ageDays,
    basis: checkedAt ? "check" : builtAt ? "build" : null,
    modules: records.length,
    curated: curatedModules.length,
    curatedPercent: records.length ? Math.round((curatedModules.length / records.length) * 100) : 0,
    curatedLabels: curatedModules.map((m) => m.stepLabel || m.name || m.id).filter(Boolean),
    hasData: Boolean(builtAt) || records.length > 0,
  };
}

/** The first-page line of the facilitator guide. Empty when the lab carries no dates or step records. */
export function freshnessLine(freshness) {
  if (!freshness?.hasData) return "";
  const parts = [];
  parts.push(freshness.builtOn ? `Built ${freshness.builtOn}` : "Build date not recorded");
  if (freshness.modules) {
    parts.push(`${freshness.curated} of ${freshness.modules} modules use curated steps (${freshness.curatedPercent} percent), which were not read from a live Microsoft Learn page`);
  }
  parts.push(freshness.checkedOn ? `checked against Microsoft Learn ${freshness.checkedOn}` : "not checked against Microsoft Learn since the build");
  return `${parts.join("; ")}. Re-check against Microsoft Learn within ${RECHECK_BEFORE_CLASS_DAYS} days of class.`;
}
