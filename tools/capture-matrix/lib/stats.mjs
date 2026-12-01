// The numbers in the report. Every rate is a count of slots divided by a count of slots, and each view says exactly which slots are in
// its denominator, so the owner can recompute it by hand from results.json.
//
//   success     A picture the portal accepted without a person (status "captured").
//   review      A picture was taken but a person has to accept it (status "needs-review"). Not a success, not a failure: counted apart.
//
//   View A  "attempted and automatic": slots the computer was expected to take by itself and did start, or tried to start. It leaves out
//           slots that stop by design (a person has to do the step, a safety rule, no recipe yet), slots held back for a missing
//           setting, and slots somebody interrupted. success / (success + review + fail + not-run).
//   View B  "all slots": every slot the capture covered. success / all.
//   View C  "slots a trainer would expect to work": view A plus the slots held back for a missing setting (an address, the agent, consent),
//           because one setting makes them work. success / (view A slots + configuration slots).
//
// The verdict uses view A.

import { CAUSES } from "../../screenshot-capture/causes.mjs";
import { CAUSE_CLASS, classOfCause, remediationOf } from "./classify.mjs";
import { reasonLabel } from "./reasons.mjs";

export const PASS_OVERALL = 0.8;
export const PASS_GROUP = 0.6;
/** A combination that never produced slot results because the run itself broke (not because a slot failed). */
export const UNMEASURED_STATUSES = Object.freeze(["build-failed", "not-queued", "not-claimed", "timed-out", "stalled", "job-failed", "error"]);

const ATTEMPTED = new Set(["success", "review", "fail", "not-run"]);

const rate = (n, d) => (d > 0 ? n / d : null);
export const percent = (value) => (value === null || value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`);

/** The group a slot belongs to in the tables: the product, and for Copilot Studio the harness the picture is taken in. */
export function groupOf(shot) {
  const product = String(shot.product || "unknown");
  const harness = shot.harness && shot.harness !== "either" ? String(shot.harness) : null;
  return product === "copilot-studio" && harness ? `${product} / ${harness}` : product;
}

function tally(rows) {
  const out = { total: rows.length, success: 0, review: 0, fail: 0, notRun: 0, byDesign: 0, configuration: 0, interrupted: 0 };
  for (const row of rows) {
    if (row.outcome === "success") out.success += 1;
    else if (row.outcome === "review") out.review += 1;
    else if (row.outcome === "fail") out.fail += 1;
    else if (row.outcome === "not-run") out.notRun += 1;
    else if (row.outcome === "by-design") out.byDesign += 1;
    else if (row.outcome === "configuration") out.configuration += 1;
    else if (row.outcome === "interrupted") out.interrupted += 1;
  }
  const a = rows.filter((r) => ATTEMPTED.has(r.outcome));
  const c = rows.filter((r) => ATTEMPTED.has(r.outcome) || r.outcome === "configuration");
  return {
    ...out,
    attempted: { slots: a.length, success: out.success, rate: rate(out.success, a.length), takenRate: rate(out.success + out.review, a.length) },
    all: { slots: rows.length, success: out.success, rate: rate(out.success, rows.length) },
    expected: { slots: c.length, success: out.success, rate: rate(out.success, c.length) },
  };
}

/** Every slot of every combination, with the combination it came from. */
export function flattenShots(combinations) {
  const rows = [];
  for (const combo of combinations) for (const shot of combo.shots || []) rows.push({ ...shot, combination: combo.id });
  return rows;
}

function table(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([key, list]) => ({ key, ...tally(list) }));
}

/**
 * Everything the report shows, computed from the combinations in results.json.
 * @param {object[]} combinations
 * @param {{dry?: boolean}} [options]
 */
export function computeStats(combinations, { dry = false } = {}) {
  const rows = flattenShots(combinations);
  const overall = tally(rows);
  const byCombination = combinations.map((combo) => ({ id: combo.id, status: combo.status, ...tally(combo.shots || []) }));
  const byGroup = table(rows, groupOf);
  const byProduct = table(rows, (r) => String(r.product || "unknown"));

  // Why slots did not succeed, one row per cause, with how many, the class, and an example slot.
  const causeRows = new Map();
  for (const row of rows) {
    if (row.outcome === "success") continue;
    const key = row.outcome === "review" ? "needs-review" : row.cause || "unknown";
    if (!causeRows.has(key)) causeRows.set(key, { cause: key, title: key === "needs-review" ? "A picture was taken and needs a person to accept it" : (CAUSES[key]?.title || CAUSES.unknown.title), class: key === "needs-review" ? "review" : classOfCause(key), count: 0, example: row.slot, products: new Set(), reasonKeys: new Map() });
    const entry = causeRows.get(key);
    entry.count += 1;
    entry.products.add(groupOf(row));
    if (row.reasonKey && row.reasonKey !== "none") entry.reasonKeys.set(row.reasonKey, (entry.reasonKeys.get(row.reasonKey) || 0) + 1);
  }
  const causes = [...causeRows.values()]
    .map((c) => ({ ...c, products: [...c.products].sort(), reasonKeys: [...c.reasonKeys.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: reasonLabel(key), count })) }))
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause));

  const slowest = rows.filter((r) => Number.isFinite(r.seconds)).sort((a, b) => b.seconds - a.seconds).slice(0, 10).map((r) => ({ slot: r.slot, combination: r.combination, group: groupOf(r), seconds: r.seconds, outcome: r.outcome }));

  const started = rows.filter((r) => Number(r.attempts) > 0);
  const retried = started.filter((r) => r.attempts > 1);
  const second = rows.filter((r) => r.second);
  const retries = {
    started: started.length,
    attemptsTotal: started.reduce((sum, r) => sum + r.attempts, 0),
    averageAttempts: started.length ? started.reduce((sum, r) => sum + r.attempts, 0) / started.length : null,
    retriedSlots: retried.length,
    retriedThenSucceeded: retried.filter((r) => r.outcome === "success").length,
    secondPass: { slots: second.length, recovered: second.filter((r) => r.second.status === "captured").length },
  };

  // Fixable versus by design: what the non-successes are made of.
  const split = { fixable: 0, byDesign: 0, configuration: 0, interrupted: 0, review: 0 };
  for (const row of rows) {
    if (row.outcome === "fail" || row.outcome === "not-run") split.fixable += 1;
    else if (row.outcome === "by-design") split.byDesign += 1;
    else if (row.outcome === "configuration") split.configuration += 1;
    else if (row.outcome === "interrupted") split.interrupted += 1;
    else if (row.outcome === "review") split.review += 1;
  }

  const unmeasured = combinations.filter((c) => UNMEASURED_STATUSES.includes(c.status)).map((c) => ({ id: c.id, status: c.status }));
  const verdict = computeVerdict({ overall, byGroup, causes, unmeasured, dry, combinations });
  return { overall, byCombination, byGroup, byProduct, causes, slowest, retries, split, unmeasured, verdict };
}

/** PASS when view A is at least 80 percent overall and at least 60 percent in every product group, and every combination was measured. */
export function computeVerdict({ overall, byGroup, causes, unmeasured = [], dry = false, combinations = [] }) {
  if (dry) return { result: "NOT MEASURED", pass: null, line: "NOT MEASURED: this was a dry run, so nothing was captured. Run without --dry to measure.", failing: [], topCauses: [] };
  const attempted = overall.attempted;
  const groups = byGroup.filter((g) => g.attempted.slots > 0);
  const failingGroups = groups.filter((g) => g.attempted.rate < PASS_GROUP).map((g) => ({ group: g.key, rate: g.attempted.rate, slots: g.attempted.slots }));
  const overallOk = attempted.slots > 0 && attempted.rate >= PASS_OVERALL;
  const pass = overallOk && failingGroups.length === 0 && unmeasured.length === 0;
  const detail = `${percent(attempted.rate)} of ${attempted.slots} attempted automatic slots were captured (needed ${percent(PASS_OVERALL)} overall and ${percent(PASS_GROUP)} in every product)`;
  if (pass) return { result: "PASS", pass: true, line: `PASS: ${detail}.`, failing: [], topCauses: [] };

  const ranked = causes.filter((c) => c.class === "fixable" || c.class === "review").slice(0, 3).map((c) => ({ cause: c.cause, count: c.count, remediation: c.cause === "needs-review" ? "picture checks (look at what the check flagged and fix the matcher or the evidence)" : remediationOf(c.cause) }));
  for (const item of unmeasured.slice(0, 3 - ranked.length)) ranked.push({ cause: `combination-${item.status}`, count: 1, remediation: item.status === "not-claimed" ? "companion connection (start the companion and pair it before the run)" : item.status === "build-failed" ? "lab build (the portal refused the selection)" : "run health (see the combination's notes)" });
  const why = [];
  if (attempted.slots === 0) why.push("no slot was attempted");
  else if (!overallOk) why.push(`overall ${percent(attempted.rate)} is below ${percent(PASS_OVERALL)}`);
  if (failingGroups.length) why.push(`${failingGroups.map((g) => `${g.group} ${percent(g.rate)}`).join(", ")} below ${percent(PASS_GROUP)}`);
  if (unmeasured.length) why.push(`${unmeasured.length} combination${unmeasured.length === 1 ? "" : "s"} could not be measured`);
  const causeText = ranked.length ? ` Biggest causes: ${ranked.map((c) => `${c.cause} (${c.count}; remedy: ${c.remediation})`).join("; ")}.` : "";
  return { result: "FAIL", pass: false, line: `FAIL: ${detail}; ${why.join("; ")}.${causeText}`, failing: failingGroups, topCauses: ranked };
}

/** The one-line reasoning for each cause seen, for the report's fixable-versus-by-design section. */
export function reasoningFor(causeCodes) {
  return causeCodes
    .filter((code) => code !== "needs-review")
    .map((code) => ({ cause: code, class: classOfCause(code), why: CAUSE_CLASS[code]?.[1] || "No reasoning is written for this cause; it is treated as fixable." }));
}
