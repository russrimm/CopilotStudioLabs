/**
 * Walkthroughs for the trainer, generated from the lab itself and printed in the facilitator guide.
 *
 * Each walkthrough answers one readiness risk from docs/training-readiness-top-10.md with steps in the same table shape:
 * what to do, what to expect, and what to do if it does not match. A builder returns plain data
 * ({ id, title, intro, tables, steps, detect }); `buildReadinessSections` turns it into the generic sections that guide-sections.js
 * prints in the Markdown guide (and so the Word and PDF files) and in the HTML guide, after the T-24h readiness runbook.
 *
 * Register a builder in WALKTHROUGH_BUILDERS; a builder returns a walkthrough, or null when the lab has nothing to say.
 */

import { buildScenarioDataWalkthrough } from "./scenario-walkthrough.js";
import { buildFreshnessWalkthrough } from "./teach-walkthrough.js";
import { buildCollisionWalkthrough } from "./collision-walkthrough.js";

const WALKTHROUGH_BUILDERS = [buildScenarioDataWalkthrough, buildFreshnessWalkthrough, buildCollisionWalkthrough];

/** The walkthroughs for a lab. `ctx` is { manifest, markdown, labDir }. */
export function buildReadinessWalkthroughs(ctx) {
  return WALKTHROUGH_BUILDERS.map((build) => build(ctx)).filter(Boolean);
}

/** One walkthrough as a generic guide section (see guide-sections.js). */
export function walkthroughSection(walkthrough) {
  const blocks = [];
  for (const paragraph of walkthrough.intro || []) blocks.push({ type: "p", text: paragraph });
  for (const table of walkthrough.tables || []) {
    if (table.title) blocks.push({ type: "p", text: `**${table.title}**` });
    blocks.push({ type: "table", head: table.headers, rows: table.rows });
  }
  blocks.push({
    type: "table",
    head: ["Step", "Do this", "Expect", "If it does not match"],
    rows: (walkthrough.steps || []).map((s, i) => [i + 1, s.doThis, s.expect, s.ifNot]),
  });
  if (walkthrough.detect) blocks.push({ type: "p", text: `**Detect early.** ${walkthrough.detect}` });
  return { heading: `Walkthrough: ${walkthrough.title}`, level: 3, blocks };
}

/** The walkthroughs of a lab as guide sections, ready for `model.extraSections.readiness`. */
export function buildReadinessSections(ctx) {
  return buildReadinessWalkthroughs(ctx).map(walkthroughSection);
}
