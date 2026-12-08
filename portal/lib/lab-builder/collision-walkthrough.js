/**
 * The walkthrough for risk 9 in docs/training-readiness-top-10.md, "learners collide with each other, or leave a mess": how the
 * trainer gives each learner a marker before class, how the room keeps to it, and how the trainer and the administrator clean up by
 * the marker afterward. Generated from the lab, so the table lists the objects this lab's modules create and where each one is
 * deleted for the lab's harness (see learner-marker.js for the Learn pages and for what is not confirmed).
 *
 * Confirmed on Learn (2026-12-07):
 *   https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/agents-page   the search box lists agents whose names contain
 *     the text; delete from the three dots next to the agent; a deletion can fail when other components depend on the agent
 *   https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot             Standard harness delete, 42 character name limit,
 *     and a Conditional Access policy can block deleting an agent
 *   https://learn.microsoft.com/microsoft-copilot-studio/admin-api-delete                admin delete with the Power Platform API (global,
 *     AI, or Power Platform administrator)
 *   https://learn.microsoft.com/microsoft-copilot-studio/environments-first-run-experience   a trial environment expires after 30 days
 */

import { getFeature } from "./catalog.js";
import {
  AGENT_NAME_LIMIT_AGENT_BUILDER,
  AGENT_NAME_LIMIT_STANDARD,
  MARKER_EXAMPLE,
  agentNameTooLong,
  cleanupRows,
  deletePlaces,
  escapeName,
  hasMarkerBlock,
  isAgentBuilderLab,
  learnerObjectsFor,
} from "./learner-marker.js";

const AGENTS_PAGE_URL = "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/agents-page";
const ADMIN_DELETE_URL = "https://learn.microsoft.com/microsoft-copilot-studio/admin-api-delete";
const TRIAL_ENVIRONMENT_URL = "https://learn.microsoft.com/microsoft-copilot-studio/environments-first-run-experience";
const AGENT_BUILDER_SHARE_URL = "https://learn.microsoft.com/plugins/agent-builder-share-manage-agents";
const AGENT_BUILDER_BUILD_URL = "https://learn.microsoft.com/plugins/agent-builder-build-agents";

const MARKER_LINE = /for example,\s+\*\*(.+?) - [A-Z0-9]{1,4}\*\*/;

/** The plan fields learner-marker.js reads, rebuilt from a lab's manifest and text. */
function planFromLab(manifest, markdown) {
  const modules = (Array.isArray(manifest?.modules) ? manifest.modules : []).filter((m) => m?.id);
  const features = modules.map((m) => {
    let feature = null;
    try {
      feature = getFeature(m.id);
    } catch {
      feature = null;
    }
    return { ...(feature || { id: m.id }), id: m.id, prerequisite: m.role === "prerequisite", ...(typeof m.harness === "string" ? { harness: m.harness } : {}) };
  });
  const combined = Boolean(manifest?.request?.harnessMode || manifest?.harnessParts);
  const harnesses = manifest?.request?.harnesses || manifest?.harnessParts?.order || [];
  const named = MARKER_LINE.exec(String(markdown || ""))?.[1]?.replace(/\\([\\`*_[\]<>|~])/g, "$1");
  const agentName = named || manifest?.scenarioData?.scenario?.agentName || manifest?.options?.agentName || manifest?.request?.agentName || manifest?.profile?.agentName || "Workshop Agent";
  return {
    deliverable: manifest?.deliverable,
    products: manifest?.products || manifest?.request?.products,
    harness: combined ? null : manifest?.request?.harness || manifest?.differences?.labHarness || null,
    ...(harnesses.length ? { harnesses } : {}),
    ...(manifest?.harnessParts ? { harnessParts: manifest.harnessParts } : {}),
    profile: { agentName: String(agentName).trim() },
    features,
  };
}

/** The walkthrough for an Agent Builder lab: agents are private to their creator, so the collisions are names and shared edits, not one shared environment. */
function agentBuilderCollisionWalkthrough({ plan, objects, hasConvention }) {
  const rawBase = plan.profile.agentName;
  const base = escapeName(rawBase);
  const fullName = `${rawBase} - ${MARKER_EXAMPLE}12`;
  const roster = {
    title: "Roster (copy this table and fill it in before class)",
    headers: ["Learner", "Marker", "Agent name", "Cleaned up"],
    rows: [
      ["Alex Bell (example)", MARKER_EXAMPLE, `${base} - ${MARKER_EXAMPLE}`, "Yes"],
      ["Sam Chen (example)", "SC", `${base} - SC`, "Not yet"],
      ["Alex Brown (example: same initials as Alex Bell, so a digit is added)", `${MARKER_EXAMPLE}2`, `${base} - ${MARKER_EXAMPLE}2`, "Not yet"],
    ],
  };
  const created = {
    title: "What each learner creates, and where it is deleted",
    headers: ["What they create", "Name pattern", "Where it is deleted", "Never delete"],
    rows: cleanupRows(plan),
  };
  const intro = [
    "A new agent in Agent Builder is private to the person who creates it, so learners do not overwrite each other by default. The collisions start when learners share agents with each other: the share list, the agents list, and the Agent Store show names side by side, and anyone added as an owner (Can edit) can edit or delete the agent. The lab gives each learner a marker (their initials, or a number you give them) to add to the name of their agent, and ends with a cleanup table. The tables below were generated from this lab's modules.",
    ...(hasConvention
      ? []
      : ["This lab was built before the Agent Builder marker convention, so its text does not tell learners to add a marker and its cleanup is a short list. Rebuild the lab to get the marker block, the naming line in the first module, and the cleanup table, or give the rule yourself in your opening and use the tables below."]),
    `Confirmed on Microsoft Learn (2026-12-08): the agent Name field takes up to ${AGENT_NAME_LIMIT_AGENT_BUILDER} characters ([Build agents in Agent Builder](${AGENT_BUILDER_BUILD_URL})); any owner can delete an agent, and deleting it is permanent ([Share and manage agents built in Agent Builder](${AGENT_BUILDER_SHARE_URL})).`,
  ];
  const steps = [
    {
      doThis: `Before class, give every learner a marker and write it in the roster above: their initials, or a number from you, with a digit added when two learners share initials. Then check the longest agent name: "${fullName}" is ${fullName.length} characters.`,
      expect: `No two learners share a marker. Every full agent name fits the Agent Builder limit of ${AGENT_NAME_LIMIT_AGENT_BUILDER} characters.`,
      ifNot: agentNameTooLong(plan)
        ? `The agent name "${base}" is long: shorten it in the lab, or use a one-character marker, so the name with the marker fits in ${AGENT_NAME_LIMIT_AGENT_BUILDER} characters.`
        : "Give the second learner a number instead of initials.",
    },
    {
      doThis: "At the start of class, say the rule aloud and point to \"Your marker\" at the start of Step-by-Step: the name of your agent ends with your marker, and you never edit or delete anything that does not.",
      expect: "Every learner can tell you their marker, and the first agent they create carries it.",
      ifNot: "Write the markers on the board or the slide, and ask each learner to read their agent name back to you before they go on.",
    },
    {
      doThis: "In the sharing module, have learners share with a partner, and watch the agent name in the share list. A learner added as an owner (Can edit) may open the partner's agent to look, but must not edit or delete it.",
      expect: "Each learner edits only the agent whose name ends with their own marker.",
      ifNot: "Ask the learner to open All agents and find the agent that ends with their marker. Deleting an agent is permanent, so stop the learner before any delete.",
    },
    {
      doThis: "In the last 10 minutes, have every learner work down the Cleanup table at the end of the lab and tick their roster row when they are done.",
      expect: "Each learner has deleted what carries their marker, and nothing without it.",
      ifNot: "A learner who is unsure leaves it as it is and tells you. Never delete something that does not carry a marker or that you did not create.",
    },
    {
      doThis: "After class, ask each learner to open All agents in the left pane and confirm no agent that ends with their marker is left.",
      expect: "No agent that ends with a roster marker is left, and every agent without one is untouched.",
      ifNot: `Only an owner can delete an agent. If the owner has left or cannot sign in, an administrator can assign a new owner ([Share and manage agents built in Agent Builder](${AGENT_BUILDER_SHARE_URL})), after which the new owner deletes it.`,
    },
  ];
  return {
    id: "learner-collisions",
    title: "Keep learners from colliding, and clean up after class",
    intro,
    tables: [roster, created],
    steps,
    detect: `Ask a learner to read you the name of their agent in the first 10 minutes: a name with no marker means the rule did not land. Afterward, a learner who finds an agent that is not theirs, or a missing file in a shared library, is the first sign of a collision. ${objects.length > 1 ? `This lab creates ${objects.length} kinds of object (${objects.map((o) => o.label.toLowerCase()).join("; ")}), so the cleanup table has a row for each.` : ""}`.trim(),
  };
}

/** @returns {object|null} a walkthrough (see readiness-walkthroughs.js), or null for a lab that is not an agent lab */
export function buildCollisionWalkthrough({ manifest = null, markdown = "" } = {}) {
  if (!manifest) return null;
  const plan = planFromLab(manifest, markdown);
  const objects = learnerObjectsFor(plan);
  if (!objects.length) return null;
  if (isAgentBuilderLab(plan)) return agentBuilderCollisionWalkthrough({ plan, objects, hasConvention: hasMarkerBlock(markdown) });

  const rawBase = plan.profile.agentName;
  const base = escapeName(rawBase);
  const hasConvention = hasMarkerBlock(markdown);
  const sharedFiles = objects.some((o) => o.id === "sharepoint-files" || o.id === "table-rows");
  const fullName = `${rawBase} - ${MARKER_EXAMPLE}12`;

  const roster = {
    title: "Roster (copy this table and fill it in before class)",
    headers: ["Learner", "Marker", "Agent name", "Cleaned up"],
    rows: [
      ["Alex Bell (example)", MARKER_EXAMPLE, `${base} - ${MARKER_EXAMPLE}`, "Yes"],
      ["Sam Chen (example)", "SC", `${base} - SC`, "Not yet"],
      ["Alex Brown (example: same initials as Alex Bell, so a digit is added)", `${MARKER_EXAMPLE}2`, `${base} - ${MARKER_EXAMPLE}2`, "Not yet"],
    ],
  };
  const created = {
    title: "What each learner creates, and where it is deleted",
    headers: ["What they create", "Name pattern", "Where it is deleted", "Never delete"],
    rows: cleanupRows(plan),
  };

  const intro = [
    "Everyone who builds this lab in the same environment follows the same text. Without a rule, learners create agents with the same name and cannot tell theirs from the others when they test or share, one learner edits or deletes a file or a row someone else needs, and nobody knows what to delete after class. The lab gives each learner a marker (their initials, or a number you give them) to add to the name of everything they create, and ends with a cleanup table. The tables below were generated from this lab's modules.",
    ...(hasConvention
      ? []
      : ["This lab was built before the marker convention, so its text does not tell learners to add a marker and its cleanup is a short list. Rebuild the lab to get the marker block, the naming line in each module, and the cleanup table, or give the rule yourself in your opening and use the tables below."]),
    `Not confirmed on Microsoft Learn: whether Copilot Studio rejects a second agent with the same name, and the agent name limit in the Microsoft Copilot harness. The marker makes every name different, so the lab works either way. Confirmed on Learn: an agent name in the Standard harness can have up to ${AGENT_NAME_LIMIT_STANDARD} characters and cannot include angle brackets ([Create and delete agents](https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot)).`,
  ];

  const deleteAgent = deletePlaces(objects.find((o) => o.id === "agent"), plan);

  const steps = [
    {
      doThis: `Before class, give every learner a marker and write it in the roster above: their initials, or a number from you, with a digit added when two learners share initials. Then check the longest agent name: "${fullName}" is ${fullName.length} characters.`,
      expect: `No two learners share a marker.${plan.harness === "microsoft-copilot" ? "" : ` Every full agent name fits the Standard harness limit of ${AGENT_NAME_LIMIT_STANDARD} characters.`}`,
      ifNot: agentNameTooLong(plan)
        ? `The agent name "${base}" is long: shorten it in the lab, or use a one-character marker, so the name with the marker fits in ${AGENT_NAME_LIMIT_STANDARD} characters.`
        : "Give the second learner a number instead of initials.",
    },
    {
      doThis: "At the start of class, say the rule aloud and point to \"Your marker\" at the start of Step-by-Step: everything you create ends with your marker, and you never edit or delete anything that does not.",
      expect: "Every learner can tell you their marker, and the first agent they create carries it.",
      ifNot: "Write the markers on the board or the slide, and ask each learner to read their agent name back to you before they go on.",
    },
    {
      doThis: sharedFiles
        ? "In a shared SharePoint library or a shared table, tell learners to add their own files or rows and never to edit or delete the sample set you put there. Add the sample file to the shared library once yourself."
        : "Watch the early steps for a learner who builds on someone else's agent: the agent name on screen should end with the learner's own marker.",
      expect: sharedFiles ? "The sample set is unchanged at the end of class." : "Each learner works only in their own agent.",
      ifNot: sharedFiles
        ? "Upload the sample file again from the lab's sample-files folder, or create the table again from the sample file as the module's step says."
        : "Ask the learner to open the Agents page and find the agent that ends with their marker.",
    },
    {
      doThis: "In the last 10 minutes, have every learner work down the Cleanup table at the end of the lab and tick their roster row when they are done.",
      expect: "Each learner has deleted what carries their marker, and nothing without it.",
      ifNot: "A learner who is unsure leaves it as it is and tells you. Never delete something that does not carry a marker or that you did not create.",
    },
    {
      doThis: `After class the administrator opens the Copilot Studio Agents page and enters each learner's marker in the search box ([Manage agents from the Agents page](${AGENTS_PAGE_URL})). The list shows the agents whose names contain the text, so a short marker also lists other agents: delete only the names that end with a roster marker. ${deleteAgent}`,
      expect: "No agent that ends with a roster marker is left, and every agent without one is untouched.",
      ifNot: `A deletion can fail when other components, such as agents or workflows, depend on the agent: remove the agent from those components and try again. A Conditional Access policy can also block the deletion of an agent, and an agent in a managed solution cannot be deleted. To remove many agents, an administrator with the Global, AI, or Power Platform administrator role can use the delete operation of the Power Platform API ([Delete agents programmatically](${ADMIN_DELETE_URL})).`,
    },
    {
      doThis: "Finish the cleanup that is not an agent: connections and flows, app registrations, a solution, a gateway or a virtual network, anything shared outside the environment, and any test account or trial environment you made only for this class.",
      expect: "The cleanup table is clear for every object type the lab created.",
      ifNot: `A trial environment expires after 30 days and its agents are deleted with it ([Work with Power Platform environments](${TRIAL_ENVIRONMENT_URL})); delete a trial environment yourself when the class is over, or convert it if you need the agents. Deleting an agent also deletes its Microsoft Entra Agent ID, so there is nothing more to remove for it.`,
    },
  ];

  return {
    id: "learner-collisions",
    title: "Keep learners from colliding, and clean up after class",
    intro,
    tables: [roster, created],
    steps,
    detect: `Ask a learner to read you the name of their agent in the first 10 minutes: a name with no marker means the rule did not land. The lab gate reports shared-agent-name for a lab whose text gives learners no marker. Afterward, a learner who finds an agent that is not theirs, or a missing file or row in a shared place, is the first sign of a collision. ${objects.length > 1 ? `This lab creates ${objects.length} kinds of object (${objects.map((o) => o.label.toLowerCase()).join("; ")}), so the cleanup table has a row for each.` : ""}`.trim(),
  };
}
