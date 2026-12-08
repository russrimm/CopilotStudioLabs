/**
 * The generated guidance the facilitator guide adds about time and readiness, in one place.
 *
 * `buildGuideExtras` gathers the sections built from the lab's own data (the rehearsal record today; the waits and the day
 * plan are added here too), so the guide itself calls one function and prints what comes back:
 *
 *   rehearsal   the summary behind the line on the guide's first page
 *   readiness   sections printed after the T-24h readiness runbook (section 2)
 *   pacing      sections printed after the run-of-show pacing table (section 1)
 *   checklist   lines added to the end of the T-24h checklist
 *
 * Pure: no I/O. The sections are plain data for guide-sections.js.
 */

import { buildRehearsalSheet, rehearsalChecklist, rehearsalGuideSection, summarizeRehearsal } from "./rehearsal.js";

/**
 * @param {{markdown: string, manifest: object, labId: string, now?: Date}} input the lab as the guide reads it
 */
export function buildGuideExtras({ markdown, manifest, labId, now = new Date() }) {
  const rehearsal = summarizeRehearsal(manifest?.rehearsal, { verifiedAt: manifest?.verifiedAt, generatedAt: manifest?.generatedAt, now });
  const sheet = buildRehearsalSheet(null, { markdown, manifest, labId });
  return {
    rehearsal,
    readiness: [rehearsalGuideSection({ sheet, summary: rehearsal, labId })],
    pacing: [],
    checklist: [...rehearsalChecklist()],
  };
}

/** The line printed on the first page of the guide: the record, and what it means for the class. */
export function rehearsalFirstPageLine(rehearsal) {
  return `**Rehearsal record:** ${rehearsal.line}. ${rehearsal.detail}`;
}
