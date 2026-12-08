/**
 * The generated guidance the facilitator guide adds about time and readiness, in one place.
 *
 * `buildGuideExtras` gathers the sections built from the lab's own data (the rehearsal record and the steps that wait; the
 * day plan is added here too), so the guide itself calls one function and prints what comes back:
 *
 *   rehearsal   the summary behind the line on the guide's first page
 *   readiness   sections printed after the T-24h readiness runbook (section 2)
 *   pacing      sections printed after the run-of-show pacing table (section 1)
 *   checklist   lines added to the end of the T-24h checklist
 *
 * Pure: no I/O. The sections are plain data for guide-sections.js.
 */

import { getFeature } from "./catalog.js";
import { buildRehearsalSheet, rehearsalChecklist, rehearsalGuideSection, summarizeRehearsal } from "./rehearsal.js";
import { buildWaitGuide } from "./wait-notes.js";

/**
 * @param {{markdown: string, manifest: object, labId: string, modules?: object[], now?: Date}} input the lab as the guide reads it; `modules` are the guide's module playbook entries
 */
export function buildGuideExtras({ markdown, manifest, labId, modules = [], now = new Date() }) {
  const rehearsal = summarizeRehearsal(manifest?.rehearsal, { verifiedAt: manifest?.verifiedAt, generatedAt: manifest?.generatedAt, now });
  const sheet = buildRehearsalSheet(null, { markdown, manifest, labId });
  const waits = buildWaitGuide({ modules, featureOf: (id) => getFeature(id) });
  return {
    rehearsal,
    readiness: [rehearsalGuideSection({ sheet, summary: rehearsal, labId })],
    pacing: [...(waits.section ? [waits.section] : [])],
    checklist: [...rehearsalChecklist(), ...waits.checklist],
    waits: waits.rows,
  };
}

/** The line printed on the first page of the guide: the record, and what it means for the class. */
export function rehearsalFirstPageLine(rehearsal) {
  return `**Rehearsal record:** ${rehearsal.line}. ${rehearsal.detail}`;
}
