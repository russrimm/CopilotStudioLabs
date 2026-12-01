// report.md: plain US English, no emojis, built only from fields that results.json holds (slot ids, statuses, cause codes, short reasons).

import { CAUSES } from "../../screenshot-capture/causes.mjs";
import { computeStats, percent, reasoningFor, UNMEASURED_STATUSES } from "./stats.mjs";

const cell = (value) => String(value ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const row = (...cells) => `| ${cells.map(cell).join(" | ")} |`;
const head = (...cells) => [row(...cells), `| ${cells.map(() => "---").join(" | ")} |`];
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} seconds`;
  return minutes < 90 ? `${minutes} minutes` : `${Math.floor(minutes / 60)} hours ${minutes % 60} minutes`;
}

function viewRow(name, view, note) {
  return row(name, view.slots, view.success, percent(view.rate), note);
}

/** The whole report as Markdown text. */
export function renderReport(results) {
  const stats = results.stats || computeStats(results.combinations || [], { dry: results.dry === true });
  const out = [];
  const o = stats.overall;
  out.push("# Capture matrix report", "");
  out.push(`Plan: ${cell(results.plan?.name)} (${plural((results.combinations || []).length, "combination")}). Label: ${cell(results.label)}.`);
  const timing = [`Started ${cell(results.startedAt)}`];
  if (results.finishedAt) timing.push(`finished ${cell(results.finishedAt)}`, `took ${formatDuration(Date.parse(results.finishedAt) - Date.parse(results.startedAt))}`);
  out.push(`${timing.join(", ")}. ${results.complete ? "The run finished." : `The run stopped early (${cell(results.stoppedBy || "unknown")}); the numbers cover what ran.`}`);
  if (results.portal) out.push(`Portal: ${cell(results.portal.kind)}${results.portal.port ? `, port ${results.portal.port}` : ""}. Companion: ${results.companion?.connected ? `connected, version ${cell(results.companion.version || "unknown")}` : results.dry ? "not used (dry run)" : "not connected"}${results.companion?.signedInProducts?.length ? `, signed in to ${results.companion.signedInProducts.map(cell).join(", ")}` : ""}. Automatic capture consent: ${cell(results.consent?.level || "none")}.`);
  out.push("");
  out.push(`**Verdict: ${cell(stats.verdict.line)}**`, "");

  out.push("## Capture success rate, three views", "");
  out.push(...head("View", "Slots counted", "Captured", "Success rate", "What is counted"));
  out.push(viewRow("A. Attempted and automatic", o.attempted, "Slots the computer was expected to take by itself and tried. Leaves out slots that stop by design, slots held back for a missing setting, and interrupted slots."));
  out.push(viewRow("B. All slots in the lab", o.all, "Every slot the capture covered."));
  out.push(viewRow("C. Slots a trainer would expect to work", o.expected, "View A plus slots held back for a missing setting (an address, the agent, consent), because one setting makes them work."));
  out.push("");
  out.push(`Success means the picture was accepted without a person. In view A, ${plural(o.review, "picture")} ${o.review === 1 ? "was" : "were"} taken but needs a person to accept ${o.review === 1 ? "it" : "them"}, so the rate of pictures taken (captured plus needs review) is ${percent(o.attempted.takenRate)}.`, "");
  out.push(`Slot outcomes: ${o.success} captured, ${o.review} need review, ${o.fail} failed, ${o.notRun} did not run, ${o.byDesign} stop by design, ${o.configuration} held back for a missing setting, ${o.interrupted} interrupted.`, "");

  out.push("## By combination", "");
  out.push(...head("Combination", "Status", "Slots", "A", "B", "C", "Captured", "Review", "Failed", "By design", "Setting", "Interrupted"));
  for (const c of stats.byCombination) {
    out.push(row(c.id, c.status, c.total, percent(c.attempted.rate), percent(c.all.rate), percent(c.expected.rate), c.success, c.review, c.fail + c.notRun, c.byDesign, c.configuration, c.interrupted));
  }
  out.push("");

  out.push("## By product and harness", "");
  out.push(...head("Product and harness", "Slots", "A: attempted", "A: captured", "A: rate", "B: rate", "C: rate", "Needs review"));
  for (const g of stats.byGroup) {
    const small = g.attempted.slots > 0 && g.attempted.slots < 3 ? " (small sample)" : "";
    out.push(row(g.key, g.total, g.attempted.slots, g.success, `${percent(g.attempted.rate)}${small}`, percent(g.all.rate), percent(g.expected.rate), g.review));
  }
  out.push("");

  out.push("## Why slots did not succeed, by cause", "");
  if (!stats.causes.length) out.push("Every slot was captured.", "");
  else {
    out.push(...head("Cause", "Class", "Slots", "Example slot", "Where", "Reasons seen"));
    for (const c of stats.causes) {
      out.push(row(`${c.cause}: ${c.title}`, c.class, c.count, c.example, c.products.join(", "), c.reasonKeys.map((r) => `${r.label} (${r.count})`).join("; ") || "none reported"));
    }
    out.push("");
  }

  const reviewCodes = new Map();
  for (const combo of results.combinations || []) for (const shot of combo.shots || []) if (shot.outcome === "review") for (const code of shot.review || []) reviewCodes.set(code, (reviewCodes.get(code) || 0) + 1);
  if (reviewCodes.size) {
    out.push("### Why pictures need review", "", ...head("Picture check", "Pictures"));
    for (const [code, count] of [...reviewCodes.entries()].sort((a, b) => b[1] - a[1])) out.push(row(code, count));
    out.push("");
  }

  out.push("## Fixable versus by design", "");
  out.push("The split decides what counts against the computer. It is the table `CAUSE_CLASS` in `tools/capture-matrix/lib/classify.mjs`; change a line there and rerun the report if you disagree.", "");
  out.push(...head("Class", "Slots", "Meaning"));
  out.push(row("Fixable", stats.split.fixable, "The computer should have taken this picture by itself and did not. These count against the success rate and are what remediation is for."));
  out.push(row("Needs review", stats.split.review, "A picture exists. A person accepts it, or the picture check is tuned."));
  out.push(row("By design", stats.split.byDesign, "Stops on purpose: a person has to do the step, a safety rule forbids it, or no recipe reaches the screen yet."));
  out.push(row("Missing setting", stats.split.configuration, "Held back until an address, the agent, or consent is set. One setting fixes it."));
  out.push(row("Interrupted", stats.split.interrupted, "Stopped by a person, a closed window, or a busy browser profile. Not a result."));
  out.push("");
  const reasoning = reasoningFor(stats.causes.map((c) => c.cause));
  if (reasoning.length) {
    out.push(...head("Cause seen", "Class", "Reasoning"));
    for (const item of reasoning) out.push(row(item.cause, item.class, item.why));
    out.push("");
  }

  out.push("## Slowest slots", "");
  if (!stats.slowest.length) out.push("No slot timings were reported.", "");
  else {
    out.push(...head("Slot", "Combination", "Where", "Seconds", "Outcome"));
    for (const s of stats.slowest) out.push(row(s.slot, s.combination, s.group, s.seconds, s.outcome));
    out.push("");
  }

  out.push("## Retries", "");
  const r = stats.retries;
  out.push(`The portal counts each time the computer starts a slot. ${r.started} slots started; the average was ${r.averageAttempts === null ? "n/a" : r.averageAttempts.toFixed(2)} starts per slot; ${r.retriedSlots} started more than once and ${r.retriedThenSucceeded} of those were captured. Retries inside one start (a longer wait, a new tab) are the companion's own and are not counted by the portal.`);
  if (r.secondPass.slots) out.push(`Second pass: ${r.secondPass.slots} failed slots were queued again once; ${r.secondPass.recovered} were captured the second time. Slots that recover are timing problems; slots that do not are deterministic.`);
  out.push("");

  const incomplete = (results.combinations || []).filter((c) => !["finished", "dry", "nothing-to-capture"].includes(c.status));
  out.push("## Combinations that did not run to a result", "");
  if (!incomplete.length) out.push("Every combination ran to a result.", "");
  else {
    out.push(...head("Combination", "Status", "Notes"));
    for (const c of incomplete) out.push(row(c.id, c.status + (UNMEASURED_STATUSES.includes(c.status) ? " (unmeasured)" : ""), (c.notes || []).join(" ")));
    out.push("");
  }

  out.push("## What the run created", "");
  const agents = new Map();
  for (const c of results.combinations || []) for (const name of c.practiceAgents || []) agents.set(name, c.id);
  out.push("**Practice agents in the demo tenant (names only; the tool never deletes anything, so delete these yourself):**", "");
  if (!agents.size) out.push("None were reported.", "");
  else {
    for (const [name, id] of agents) out.push(`- ${cell(name)} (combination ${cell(id)})`);
    out.push("");
  }
  const labs = (results.combinations || []).filter((c) => c.labId);
  out.push(`**Labs in the portal (${labs.length}):** ${labs.length ? labs.map((c) => cell(c.labId)).join(", ") : "none"}. Remove them with \`node tools/capture-matrix/run.mjs cleanup --out <folder>\` (it lists them first and deletes only with --yes).`, "");

  out.push("## How to read this", "");
  out.push("Rates are slot counts divided by slot counts, and results.json holds every slot so any number can be recomputed. A PASS needs view A at 80 percent or more overall and 60 percent or more in every product and harness group, with no combination left unmeasured.");
  if (results.redactions) out.push("", `The last-chance privacy check changed ${results.redactions} line${results.redactions === 1 ? "" : "s"} before this file was written. Nothing sensitive is expected here; if you see this, tell the maintainers which cause produced it.`);
  out.push("");
  return out.join("\n");
}

/** Slot titles for causes, used by the console summary. */
export function causeTitle(code) {
  return CAUSES[code]?.title || CAUSES.unknown.title;
}
