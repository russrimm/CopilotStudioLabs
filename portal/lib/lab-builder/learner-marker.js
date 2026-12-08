/**
 * Per-learner markers and the cleanup table (training readiness, risk 9: "learners collide with each other, or leave a mess").
 *
 * Every learner in a shared environment used to build an agent with the same name from the same lab text, so nobody could tell
 * which agent was theirs, two learners could overwrite each other's files or rows, and the end-of-class cleanup was one generic
 * sentence. The lab now gives each learner a marker (their initials, or a number the trainer gives them), tells them to add it to
 * every object they create, and ends with a table of each kind of object the lab's modules create: what to name it, where to delete
 * it, and what must not be deleted. The administrator cleans up by the marker. Only Copilot Studio agent labs and Agent Builder labs
 * are changed (the Agent Builder objects and delete path are below; the Learn pages are named beside them).
 *
 * The capture companion uses the same idea for its practice agents (a fixed prefix and a short code, and a report of what it
 * created and how to delete it, tools/screenshot-capture/practice.mjs); it is read here for the idea and never edited.
 *
 * Confirmed on Learn (read 2026-12-07):
 *   Standard harness, agent name: up to 42 characters, no angle brackets; rename in the Details section of the Overview page: Edit,
 *     enter the name, Save (microsoft-copilot-studio/authoring-first-bot, "Edit your agent's basic features").
 *   Delete an agent, Standard: select the agent on the Agents page, open the three dots next to Settings, select Delete, enter the
 *     agent's name, and select Delete agent (authoring-first-bot, "Delete an agent").
 *   Microsoft Copilot harness: enter the name in the name field before the first save (the last name entered before the first save
 *     sets the schema name); on the Agents page open the three dots next to the agent's name, select Delete, and confirm in the Delete
 *     agent dialog. A deleted agent cannot be recovered, and the deletion fails while other components depend on the agent
 *     (microsoft-copilot-studio/agents-experience/build-new-agent and agents-page).
 *   The Agents page search box lists the agents whose names contain the text you enter (agents-page).
 *   An agent in a managed solution cannot be deleted (authoring-solutions-overview). A trial environment expires after 30 days and
 *     its agents are deleted (environments-first-run-experience).
 * Not confirmed on Learn: whether Copilot Studio rejects two agents with the same name (a Microsoft Q&A answer says it allows them,
 * which is not product documentation), and the agent name limit on the Microsoft Copilot harness. The marker makes every name
 * different, so the lab works either way, and the learner text states only the Standard limit.
 */

import { DELIVERABLE_MODES, describeDeliverable } from "./deliverable.js";
import { isAgentBuilderModule } from "./agent-builder-readiness.js";

export const AGENT_NAME_LIMIT_STANDARD = 42;
/** Agent Builder: the Name field on the Configure tab takes up to 30 characters (Learn: Build agents in Agent Builder, read 2026-12-08). */
export const AGENT_NAME_LIMIT_AGENT_BUILDER = 30;
export const MARKER_EXAMPLE = "AB";
/** The marker as the lab names it in a pattern, so every name reads the same. */
export const MARKER_WORDS = "your marker";
/** The words that open the marker block of Step-by-Step; the lab gate looks for them to tell a lab that has the convention. */
export const MARKER_BLOCK_START = "**Your marker.**";
export const hasMarkerBlock = (markdown) => String(markdown || "").includes(MARKER_BLOCK_START);

// Each delete path reads "short form: how", so a slide can use the part before the first colon (lab-deck-lab.js).
const AGENTS_PAGE_LEAD = "Delete it from the Copilot Studio **Agents** page";
const STANDARD_DELETE = "select the agent, open the three dots next to **Settings**, select **Delete**, enter the agent's name, and select **Delete agent**";
const MICROSOFT_COPILOT_DELETE = "open the three dots next to the agent's name, select **Delete**, and confirm in the **Delete agent** dialog";
const CONNECTIONS_AND_FLOWS = "Delete the connections and flows you created for testing, and revoke any test credentials you shared";

const harnessOf = (feature, plan) => {
  if (typeof feature?.harness === "string") return feature.harness;
  if (Array.isArray(feature?.harness) && feature.harness.length === 1) return feature.harness[0];
  return plan?.harness || "standard";
};
const harnessList = (plan) => (Array.isArray(plan?.harnesses) && plan.harnesses.length ? plan.harnesses : plan?.harnessParts?.order || (plan?.harness ? [plan.harness] : []));
const includesStandard = (plan) => {
  const list = harnessList(plan);
  return !list.length || list.includes("standard");
};

/**
 * Each kind of object a module creates. `modules` are the catalog ids that create it; `name` is the pattern the learner follows,
 * `moduleLine` is the line the creating module adds after its steps, `where` says where it is deleted, and `keep` says what must not be.
 */
const OBJECTS = [
  {
    id: "agent",
    label: "Your agent",
    always: true,
    modules: ["create-agent", "mc-create-agent", "cc-create-agent"],
    name: (base) => `${base} - ${MARKER_WORDS}`,
    moduleLine: (base, feature, plan) => {
      const harness = harnessOf(feature, plan);
      const name = `**${base} - ${MARKER_EXAMPLE}**`;
      if (harness === "microsoft-copilot") {
        return `Enter ${name} in the name field of the new agent (use your own marker instead of ${MARKER_EXAMPLE}) before you save it for the first time: the last name you enter before the first save also sets the agent's schema name.`;
      }
      if (harness === "customer-conversation") return `Name your agent ${name}, with your own marker instead of ${MARKER_EXAMPLE}.`;
      return `Once the agent exists, open its **Overview** page, select **Edit** in the **Details** section, enter ${name} (use your own marker instead of ${MARKER_EXAMPLE}), and select **Save**. An agent name can have up to ${AGENT_NAME_LIMIT_STANDARD} characters and cannot include angle brackets.`;
    },
    where: { standard: STANDARD_DELETE, "microsoft-copilot": MICROSOFT_COPILOT_DELETE },
    whereLead: AGENTS_PAGE_LEAD,
    keep: "Any agent whose name does not end with your marker, including the trainer's demo agent. An agent that belongs to a managed solution cannot be deleted, and a deletion fails while other components use the agent.",
  },
  {
    id: "topics",
    label: "Topics you add",
    modules: ["topics"],
    name: () => "No marker needed: a topic is part of your agent",
    moduleLine: null,
    where: { default: "Nothing to delete on their own: topics belong to your agent and go when you delete it" },
    keep: "Topics of an agent that is not yours.",
  },
  {
    id: "flows",
    label: "Flows and workflows you build",
    modules: ["agent-flows", "flow-prompt-nodes", "flow-async", "mc-workflows-tool", "mc-triggers", "cc-workflow-tool"],
    categories: ["automation"],
    name: () => `Flow name - ${MARKER_WORDS}`,
    moduleLine: () => `End the name of each flow you create with your marker, for example **Look up a record - ${MARKER_EXAMPLE}**.`,
    where: { default: CONNECTIONS_AND_FLOWS },
    keep: "Flows and connections that belong to someone else or to the trainer.",
  },
  {
    id: "connections",
    label: "Connections and tools you add",
    modules: ["connector-tools", "custom-connectors", "mcp-servers", "mc-tools", "mc-tools-mcp", "cc-add-tools", "cc-mcp-server", "servicenow-integration", "snowflake-integration", "sap-integration", "salesforce-integration", "jira-integration", "epic-fhir-integration", "shopify-integration"],
    categories: ["tools", "integrations"],
    name: () => `Connection name - ${MARKER_WORDS}`,
    moduleLine: () => `Where the product lets you name a connection or a tool, end its name with your marker, for example **Weather - ${MARKER_EXAMPLE}**.`,
    where: { default: CONNECTIONS_AND_FLOWS },
    keep: "Connections that belong to someone else or to the trainer.",
  },
  {
    id: "app-registration",
    label: "A Microsoft Entra app registration",
    modules: ["authentication", "cc-authentication", "channel-web-sdk"],
    name: () => `App registration name - ${MARKER_WORDS}`,
    moduleLine: () => `End the display name of the app registration you create with your marker, for example **Lab app - ${MARKER_EXAMPLE}**.`,
    where: { default: "Delete the Microsoft Entra app registration you created for the lab, or remove its test secret" },
    keep: "App registrations that do not carry your marker.",
  },
  {
    id: "solutions",
    label: "A solution you create",
    modules: ["alm-solutions"],
    name: () => `Solution name - ${MARKER_WORDS}`,
    moduleLine: () => `End the display name of the solution you create with your marker, for example **Lab solution - ${MARKER_EXAMPLE}**.`,
    where: { default: "Delete the unmanaged solution you created for the lab, after you have deleted your agent" },
    keep: "Solutions that do not carry your marker, and any managed solution (an agent in a managed solution cannot be deleted).",
  },
  {
    id: "sharepoint-files",
    label: "Any extra file you add to the shared library",
    modules: ["knowledge-sharepoint"],
    name: () => `File name - ${MARKER_WORDS}`,
    moduleLine: null,
    where: { default: "Delete from the shared SharePoint library: only the files whose names end with your marker" },
    keep: "The trainer's sample set, and any file without your marker.",
  },
  {
    id: "table-rows",
    label: "Rows you add to the shared table",
    modules: ["knowledge-dataverse"],
    name: () => `Record name - ${MARKER_WORDS}`,
    moduleLine: null,
    where: { default: "Delete from the shared table: only the rows you added, which carry your marker" },
    keep: "The table itself, its columns, and every row without your marker.",
  },
  {
    id: "gateway",
    label: "The on-premises data gateway",
    modules: ["onprem-data-gateway"],
    name: () => "",
    moduleLine: null,
    where: { default: "Uninstall the on-premises data gateway from the test machine if you installed it only for this lab" },
    keep: "A gateway that other work uses.",
  },
  {
    id: "vnet",
    label: "A virtual network and subnet delegation",
    modules: ["vnet-private-connectivity"],
    name: () => "",
    moduleLine: null,
    where: { default: "Remove the virtual network and subnet delegation you created for the lab, if they are not used by anything else" },
    keep: "A network that anything else uses.",
  },
  {
    id: "published",
    label: "Where you published or shared your agent",
    modules: ["publish-agent", "mc-publish-agent", "channel-teams", "cc-deploy-channels", "voice-agents"],
    name: () => "",
    moduleLine: null,
    where: { default: "Delete or unpublish your agent first, then check with your trainer that no Teams entry or shared link for it is left" },
    keep: "Channels, links, and Teams entries for agents that are not yours.",
  },
];

const isAgentLab = (plan) => describeDeliverable(plan).mode === DELIVERABLE_MODES.COPILOT_STUDIO_AGENT;

// ── Agent Builder ───────────────────────────────────────────────────────────
// Confirmed on Learn (read 2026-12-08, plugins/agent-builder-share-manage-agents and plugins/agent-builder-build-agents):
//   Delete: select All agents in the left pane (or New agent, then View all agents), select the More ellipses next to the agent, and
//     select Delete. Deleting is permanent, and the agent is no longer available to other owners or to the users it was shared with.
//   The My agents list shows only agents you own or have Can edit access to; any owner can delete an agent.
//   The agent Name field takes up to 30 characters. An uploaded file is removed with the X next to it and Remove.
const AGENT_BUILDER_DELETE =
  "Delete it from the Agents area of Microsoft 365 Copilot: select **All agents** in the left pane (or select **New agent**, then **View all agents**), select the **More** ellipses (...) next to the agent, and select **Delete**. Deleting an agent is permanent";

const AGENT_BUILDER_OBJECTS = [
  {
    id: "agent",
    label: "Your agent",
    always: true,
    modules: ["dca-agent-builder-first-agent", "dca-agent-builder-templates-icon-mode"],
    name: (base) => `${base} - ${MARKER_WORDS}`,
    moduleLine: (base) =>
      `On the **Configure** tab, set the **Name** to **${base} - ${MARKER_EXAMPLE}** (use your own marker instead of ${MARKER_EXAMPLE}) before you select **Create**. A name can have up to ${AGENT_NAME_LIMIT_AGENT_BUILDER} characters, so keep the whole name, marker included, within that.`,
    where: { default: AGENT_BUILDER_DELETE },
    keep: "Any agent whose name does not end with your marker, including the trainer's demo agent and any agent a classmate shared with you as an owner (**Can edit**): any owner can delete an agent, and deleting it is permanent.",
  },
  {
    id: "sharing",
    label: "Sharing you set up",
    modules: ["dca-agent-builder-share-agent", "dca-agent-builder-share-and-catalog"],
    name: () => "No marker needed: sharing belongs to your agent",
    moduleLine: null,
    where: {
      default:
        "Deleting your agent ends everyone's access to it. If you keep the agent, open **Share** and select **Remove** next to each person you added, and turn off **Org-wide sharing for chat access** if you turned it on",
    },
    keep: "The sharing of an agent that is not yours.",
  },
  {
    id: "knowledge-files",
    label: "Files you add as knowledge",
    modules: ["dca-agent-builder-knowledge"],
    name: () => `File name - ${MARKER_WORDS}`,
    moduleLine: null,
    where: {
      default:
        "Remove a file you uploaded to your agent with the X next to it under **Uploaded files** and select **Remove**; in a shared SharePoint library, delete only the files whose names end with your marker",
    },
    keep: "The trainer's sample set, and any file without your marker.",
  },
];

/** A lab whose modules are about Agent Builder (and is not a Copilot Studio agent lab, which has its own objects). */
export const isAgentBuilderLab = (plan) =>
  !isAgentLab(plan) && Boolean(plan?.features?.some((f) => !f.prerequisite && isAgentBuilderModule(f)));

const objectListFor = (plan) => (isAgentLab(plan) ? OBJECTS : isAgentBuilderLab(plan) ? AGENT_BUILDER_OBJECTS : []);

/** The kinds of object this lab's modules create, in the order the lab teaches them (Copilot Studio agent labs and Agent Builder labs). */
export function learnerObjectsFor(plan) {
  const list = objectListFor(plan);
  if (!plan?.features || !list.length) return [];
  const ids = new Set(plan.features.filter((f) => !f.prerequisite).map((f) => f.id));
  const categories = new Set(plan.features.filter((f) => !f.prerequisite).map((f) => f.category));
  return list.filter((object) => object.always || object.modules.some((id) => ids.has(id)) || (object.categories || []).some((c) => categories.has(c)));
}

const rawName = (plan) => String(plan?.profile?.agentName || "Agent").trim();
/** Escape the characters that give text structure in Markdown, as the composer does for a name the person typed (composer.js escapeMarkdown). */
export const escapeName = (text) => String(text).replace(/[\\`*_[\]<>|~]/g, "\\$&");
const baseName = (plan) => escapeName(rawName(plan));

/** Where to delete an object, for the lab's harness; a lab that covers both harnesses gets both paths. */
export function deletePlaces(object, plan) {
  const list = harnessList(plan);
  const bothHarnesses = list.includes("standard") && list.includes("microsoft-copilot");
  let text;
  if (object.whereLead) {
    if (bothHarnesses && object.where.standard && object.where["microsoft-copilot"]) {
      text = `${object.whereLead}: in the Standard part, ${object.where.standard}; in the Microsoft Copilot part, ${object.where["microsoft-copilot"]}`;
    } else {
      const how = object.where[plan?.harness] || (includesStandard(plan) ? object.where.standard : object.where["microsoft-copilot"]);
      text = how ? `${object.whereLead}: ${how}` : object.whereLead;
    }
  } else {
    text = object.where[plan?.harness] || object.where.default;
  }
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** True when the whole agent name, with a four character marker, would pass the name limit (Agent Builder: 30, Standard harness: 42). */
export function agentNameTooLong(plan) {
  if (isAgentBuilderLab(plan)) return `${rawName(plan)} - ${MARKER_EXAMPLE}12`.length > AGENT_NAME_LIMIT_AGENT_BUILDER;
  return includesStandard(plan) && `${rawName(plan)} - ${MARKER_EXAMPLE}12`.length > AGENT_NAME_LIMIT_STANDARD;
}

/** The block that opens Step-by-Step: the marker and the naming rule. Empty for a lab that is not an agent lab. */
export function markerLines(plan) {
  const objects = learnerObjectsFor(plan);
  if (!objects.length) return [];
  const base = baseName(plan);
  const shared = objects.some((o) => o.id === "sharepoint-files" || o.id === "table-rows" || o.id === "knowledge-files") ? " In a shared library or table, add new files or rows and leave the trainer's sample set alone." : "";
  if (isAgentBuilderLab(plan)) {
    const limit = ` In Agent Builder an agent name can have up to ${AGENT_NAME_LIMIT_AGENT_BUILDER} characters, so keep the whole name, marker included, within that.${agentNameTooLong(plan) ? ` **${base}** is long: shorten it so the name with your marker still fits.` : ""}`;
    return [
      `${MARKER_BLOCK_START} Several people may build this lab in the same tenant, and the agents you share with each other appear side by side, so the name of every agent you create carries a marker that tells yours from everyone else's. Your marker is your initials, or the number your trainer gives you (add a digit if two people share initials). Add it after a dash to the name of your agent: for example, **${base} - ${MARKER_EXAMPLE}**.`,
      "",
      `Never edit or delete anything that does not carry your marker. In a shared library, add new files and leave the trainer's sample set alone.${limit}`,
      "",
    ];
  }
  const limit = includesStandard(plan)
    ? ` In the Standard harness an agent name can have up to ${AGENT_NAME_LIMIT_STANDARD} characters, so keep the whole name, marker included, within that.${agentNameTooLong(plan) ? ` **${base}** is long: shorten it so the name with your marker still fits.` : ""}`
    : " Keep the whole name short, marker included.";
  return [
    `${MARKER_BLOCK_START} Several people may build this lab in the same environment, so everything you create carries a marker that tells yours from everyone else's. Your marker is your initials, or the number your trainer gives you (add a digit if two people share initials). Add it after a dash to the name of every agent, flow, or connection you create: for example, **${base} - ${MARKER_EXAMPLE}**.`,
    "",
    `Never edit or delete anything that does not carry your marker.${shared}${limit}`,
    "",
  ];
}

/** The lines a module that creates a named object adds after its steps. Empty for any other module. */
export function markerModuleLines(feature, plan) {
  if (!feature || feature.prerequisite || !learnerObjectsFor(plan).length) return [];
  const object = objectListFor(plan).find((o) => o.moduleLine && o.modules.includes(feature.id));
  if (!object) return [];
  return ["", `**Name it with your marker.** ${object.moduleLine(baseName(plan), feature, plan)}`];
}

/** The rows of the cleanup table, one per kind of object the lab creates. */
export function cleanupRows(plan) {
  return learnerObjectsFor(plan).map((object) => [
    object.label,
    object.name(baseName(plan)) || "Nothing to name",
    deletePlaces(object, plan),
    object.keep,
  ]);
}

/**
 * The lab's Cleanup section as a table of what the lab creates, or null when the lab is not a Copilot Studio agent lab
 * (its own cleanup list is then kept).
 */
export function cleanupTableLines(plan) {
  const rows = cleanupRows(plan);
  if (!rows.length) return null;
  const cell = (text) => String(text).replace(/(?<!\\)\|/g, "\\|").replace(/\s*\r?\n\s*/g, " ").trim();
  return [
    "## Cleanup",
    "",
    isAgentBuilderLab(plan)
      ? "Nothing in this lab needs to stay running. Work down the table and delete only what carries your marker (or, for something with no name, only what you created for this lab). If you shared your agent with others, remove their access first or delete the agent, which ends everyone's access. If you are not sure that something is yours, leave it and tell your trainer."
      : "Nothing in this lab needs to stay running. Work down the table and delete only what carries your marker (or, for something with no name, only what you created for this lab). If you shared your agent through a test channel, remove it from that channel first. If you are not sure that something is yours, leave it and tell your trainer.",
    "",
    "| What you created | Name it like this | Where to delete it | Do not delete |",
    "| --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
    "",
    "Keep the sample documents and test records if you plan to extend the lab; they contain no production data.",
  ].join("\n");
}
