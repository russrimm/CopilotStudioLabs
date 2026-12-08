/**
 * Lab gate rule for learner collisions (training readiness, risk 9: "learners collide with each other, or leave a mess").
 *
 *   shared-agent-name   polish: a Copilot Studio agent lab that has learners create an agent but gives them no marker to add to its
 *                       name, so everyone in a shared environment builds an agent with the same name and cannot tell theirs from
 *                       the others when they test, share, or clean up. Labs built before the marker convention carry this finding;
 *                       a rebuild adds the marker block, a naming line in each module that creates a named object, and a cleanup
 *                       table.
 */

import { DELIVERABLE_MODES } from "./deliverable.js";
import { MARKER_BLOCK_START, hasMarkerBlock } from "./learner-marker.js";

const CREATES_AGENT = new Set(["create-agent", "mc-create-agent", "cc-create-agent"]);

export function learnerMarkerFindings({ markdown, manifest, ids, isGenerated }) {
  if (!isGenerated || manifest?.deliverable?.mode !== DELIVERABLE_MODES.COPILOT_STUDIO_AGENT) return [];
  if (!(ids || []).some((id) => CREATES_AGENT.has(id))) return [];
  if (hasMarkerBlock(markdown)) return [];
  return [
    {
      code: "shared-agent-name",
      severity: "polish",
      module: null,
      moduleTitle: null,
      count: 1,
      message: `Learners create an agent in this lab but are given no marker to add to its name (no "${MARKER_BLOCK_START}" paragraph in Step-by-Step), so everyone who builds it in the same environment ends up with an agent of the same name, and nobody can tell whose is whose when they test, share, or clean up.`,
      fix: "Rebuild the lab: the build now gives each learner a marker, names it in every module that creates an agent, a flow, or a connection, and ends with a cleanup table. The facilitator guide has the walkthrough for the trainer and the administrator.",
    },
  ];
}
