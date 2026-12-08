/**
 * Training readiness for tenant policy (docs/training-readiness-top-10.md, item 6): a data policy, a Conditional
 * Access policy, or a Teams app policy blocks a tool, a connector, or a channel, and nothing proves otherwise until a
 * learner tries it.
 *
 * Self-contained on purpose: `readiness-content.js` calls these functions with the facts it already worked out, so
 * this file imports nothing. Every claim was read on Microsoft Learn on 2026-12-07 (the page is named beside it):
 *   - Add a tool to an agent (Microsoft Copilot): a tool that a data policy blocks shows as unavailable in the Add a tool
 *     dialog with a cross icon, or an info icon in some environments that opens a "Blocked by policy" explanation.
 *   - Troubleshoot data policy enforcement for Copilot Studio: the Channels tab shows data policy violations, Download
 *     gives an Excel workbook with "DLP violations" and "Blocked channels" sheets, and with every channel blocked you
 *     cannot publish.
 *   - Troubleshoot Conditional Access policy issues: when a Conditional Access policy blocks the token, agents do not
 *     start a conversation or respond; a user sees a blank chat or an "agent isn't available" message; the Entra
 *     sign-in logs can be filtered on Application contains Copilot Studio and Conditional Access Failure.
 *   - Use setup policies to manage, install and pin agents and apps (Teams): after you edit or assign a policy it can take
 *     a few hours to take effect. Prepare your Microsoft 365 tenant (Teams platform): it can take up to 24 hours for custom
 *     app upload to be active. Manage custom apps in the Teams admin center: an admin-uploaded app is available after a few
 *     hours, and a maker-shared agent installation link is treated as in preview, governed by the org-wide setting
 *     "Let users interact with custom apps in preview".
 * Not confirmed on Learn, so not stated: how long a data policy change takes to apply, and any Conditional Access timing.
 */

export const POLICY_LEARN = Object.freeze({
  addTool: {
    label: "Add a tool to an agent (Microsoft Copilot)",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/add-tools-custom-agent",
  },
  dlpTroubleshooting: {
    label: "Troubleshoot data policy enforcement for Copilot Studio",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/admin-dlp-troubleshooting",
  },
  conditionalAccess: {
    label: "Troubleshoot Conditional Access policy issues",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/security-conditional-access",
  },
  teamsSetupPolicies: {
    label: "Use setup policies to manage, install and pin agents and apps for users",
    url: "https://learn.microsoft.com/microsoftteams/teams-app-setup-policies",
  },
  teamsPrepareTenant: {
    label: "Prepare your Microsoft 365 tenant",
    url: "https://learn.microsoft.com/microsoftteams/platform/concepts/build-and-test/prepare-your-o365-tenant",
  },
  teamsCustomApps: {
    label: "Manage custom apps in Microsoft Teams admin center",
    url: "https://learn.microsoft.com/microsoftteams/teams-custom-app-policies-and-settings",
  },
});

/** The one lead-time rule the guides and the checklist repeat. */
export const LEAD_TIME_NOTE =
  "Make tenant, data policy, and Teams policy changes at least 24 hours before the workshop, and do not change policies on the workshop day. Learn says an edited Teams policy can take a few hours to take effect, and custom app upload can take up to 24 hours to become active.";

/** The items the lead-time rule is about; the checklist and the guide print the rule when one of them is present. */
export const LEAD_TIME_ITEM_IDS = new Set(["m365-copilot-and-teams-sideloading", "conditional-access-copilot-studio", "attendee-policy-probe"]);

const link = (ref) => `[${ref.label}](${ref.url})`;

/** A module that puts the agent in Teams, so the Teams policies matter. */
export function usesTeamsChannel(mod = {}) {
  const id = String(mod.id || "");
  const name = String(mod.name || mod.title || "");
  return /channel-teams|m365-channels/.test(id) || (/\bteams\b/i.test(name) && /publish|channel|deploy/i.test(name));
}

/** "Microsoft Dataverse; SharePoint; Microsoft Teams" for a short list of names (some names hold commas); empty when there are none. */
function nameList(names, max = 6) {
  const list = [...new Set((names || []).map((n) => String(n || "").trim()).filter(Boolean))];
  if (!list.length) return "";
  const shown = list.slice(0, max);
  const extra = list.length - shown.length;
  return extra > 0 ? `${shown.join("; ")}; and ${extra} more` : shown.join("; ");
}

// ── Administrator items ─────────────────────────────────────────────────────

/**
 * @param {object} input
 * @param {object} input.facts what `describeReadiness` returned
 * @param {object[]} input.scope the Copilot Studio modules (or all modules when there are none)
 * @returns {Array<{ group: "environment"|"tenant", entry: object, mods: object[] }>}
 */
export function policyAdminItems({ facts, scope }) {
  if (!facts?.hasCopilotStudio) return [];
  return [
    {
      group: "tenant",
      mods: scope,
      entry: {
        id: "conditional-access-copilot-studio",
        title: "Conditional Access Does Not Block Copilot Studio for Workshop Users",
        adminPath: "Microsoft Entra admin center > Identity > Monitoring & health > Audit logs",
        status: "Required if Enforced in Tenant",
        details:
          "Confirm that no Conditional Access policy blocks the token Copilot Studio agents need, for the workshop users, on the network and devices they will use. When one does, agents do not start a conversation or respond, and users see a blank chat or a message that the agent is not available. You might also need to allow the IP addresses and ranges that Copilot Studio and Power Platform use.",
      },
    },
    {
      group: "environment",
      mods: scope,
      entry: {
        id: "attendee-policy-probe",
        title: "Probe Every Tool, Connector, and Channel With an Attendee Test Account Before the Workshop",
        adminPath: "",
        status: "Required",
        details:
          "Sign in with an account that has an attendee's licenses, roles, and group membership but no administrator role, and try each tool, connector, and channel the workshop uses, at least 24 hours before the workshop. A data policy, Conditional Access, or Teams policy problem shows up here instead of in the room.",
      },
    },
  ];
}

/** The customer-facing wording, keyed by the same ids (`readiness-content.js` merges it into the rest). */
export function policyAdminCopy() {
  const L = POLICY_LEARN;
  return {
    "conditional-access-copilot-studio": {
      section: "tenant",
      role: "identity-admin",
      order: 12.5,
      title: "Conditional Access does not block Copilot Studio for workshop users",
      text: "Check that no Conditional Access policy blocks Copilot Studio agents for the workshop users, from the network and devices they will use, and allow the IP addresses and ranges that Copilot Studio and Power Platform use if your policies need it.",
      check: `Sign in to the Microsoft Entra admin center as at least a Reports Reader, select Monitoring & health, then Audit logs, add the filter Application contains Copilot Studio and the Conditional Access filter set to Failure, and read the Conditional Access tab of each entry (${link(L.conditionalAccess)}). Then confirm the probe below passes: an agent answers from a workshop-like device and network.`,
      why: "When Conditional Access blocks the token, agents do not start a conversation or respond. Users see a blank chat or a message that the agent is not available.",
      learn: L.conditionalAccess,
    },
    "attendee-policy-probe": {
      section: "environment",
      role: "workshop-host",
      order: 90,
      title: "Try every tool, connector, and channel with an attendee test account before the workshop",
      text: "With an account that has an attendee's licenses, roles, and group membership but no administrator role, try each tool, connector, and channel the workshop uses, at least 24 hours before the workshop, and send anything that is blocked to the administrator.",
      check: `Open an agent in the workshop environment and select Add a tool. On the Microsoft Copilot harness, a tool that a data policy blocks shows a cross icon, and hovering over it (or selecting the info icon) explains why (${link(L.addTool)}). Open the agent's Channels page: a data policy violation shows a warning, and Download gives a workbook with the blocked connectors and channels (${link(L.dlpTroubleshooting)}). If every channel is blocked you cannot publish. Then chat with the agent from a workshop-like device and network, and, if the workshop uses Teams, open the agent there.`,
      why: "The checklist says what to set, but only a try with a non-admin account proves the settings took effect. Some Teams changes take hours.",
      learn: L.dlpTroubleshooting,
    },
  };
}

// ── Walkthrough ─────────────────────────────────────────────────────────────

/**
 * Research item 6: a tenant policy blocks a tool, connector, or channel.
 *
 * @param {object} facts what `describeReadiness` returned
 * @param {object} [input]
 * @param {object[]} [input.modules] the lab's modules (`{ id, name }`)
 * @param {string[]} [input.connectorNames] display names of the connectors the lab uses
 */
export function policyWalkthrough(facts, { modules = [], connectorNames = [] } = {}) {
  const L = POLICY_LEARN;
  const teams = modules.some(usesTeamsChannel);
  const names = nameList(connectorNames);
  const rows = [
    [
      `Trainer, with a non-admin attendee test account: open an agent in the workshop environment and add each tool or connector the workshop uses${names ? ` (here: ${names})` : ""}.`,
      "Each one can be selected and added.",
      "On the Microsoft Copilot harness, a blocked tool shows a cross icon in the Add a tool dialog. Hover over it, or select the info icon, to read the Blocked by policy explanation (Learn: Add a tool to an agent). Send the tool or connector name to the administrator for the data policy item.",
    ],
  ];
  if (facts.hasPublish) {
    rows.push([
      "Trainer: open the agent's Channels page.",
      "No data policy violation warning.",
      "A warning lists violations. Select Details, then Download, and send the workbook (it has a DLP violations sheet and a Blocked channels sheet) to the administrator. If every channel is blocked you cannot publish (Learn: Troubleshoot data policy enforcement for Copilot Studio).",
    ]);
  }
  if (teams) {
    rows.push([
      "Administrator: apply the Teams settings the workshop needs (Upload custom apps in the app setup policy, and Let users interact with custom apps in preview under Org-wide app settings), and note the time.",
      "The settings are saved.",
      `Check again in a few hours. ${LEAD_TIME_NOTE}`,
    ]);
  }
  rows.push([
    "Trainer, from a device and network like the workshop's: sign in with the attendee test account and chat with the test agent.",
    "An answer arrives.",
    "A blank chat or a message that the agent is not available points to Conditional Access (Learn: Troubleshoot Conditional Access policy issues). Ask the administrator to filter the Entra sign-in logs on Application contains Copilot Studio and Conditional Access Failure, and to review the policy for the workshop users.",
  ]);
  if (teams) {
    rows.push([
      "Trainer: share the agent's installation link with the attendee test account and open it in Teams.",
      "The agent installs.",
      "Repeat the Teams settings row and wait. Do not change policies on the workshop day.",
    ]);
  }
  return {
    id: "policy",
    title: "A tenant policy blocks a tool, connector, or channel",
    intro:
      "A data policy can make a tool unavailable or block publishing, a Conditional Access policy can stop an agent from answering, and a Teams policy change can take hours to apply. None of these shows in a checklist until someone tries with a non-admin account, so try before the workshop.",
    steps: rows.map(([doThis, expect, ifNot], i) => ({ n: i + 1, doThis, expect, ifNot })),
    detectEarly: [
      { when: "One week before", what: "The probe passes." },
      { when: "One day before", what: teams ? "The Teams row is checked again because it can lag." : "The probe is repeated." },
      { when: "Thirty minutes before", what: "One workshop-like sign-in and one chat." },
    ],
    sources: [L.addTool, L.dlpTroubleshooting, L.conditionalAccess, ...(teams ? [L.teamsSetupPolicies, L.teamsPrepareTenant, L.teamsCustomApps] : [])],
  };
}

// ── Trainer check ───────────────────────────────────────────────────────────

/**
 * The T-24h line that runs the probe. Plain text, no links.
 *
 * @param {object} facts what `describeReadiness` returned
 * @param {object} [input] same as `policyWalkthrough`
 */
export function policyT24Items(facts, { modules = [], connectorNames = [] } = {}) {
  if (!facts?.hasCopilotStudio) return [];
  const names = nameList(connectorNames);
  const channels = nameList(facts.publishModules.map((m) => m.name || m.title || m.label));
  const actions = [
    `try each tool and connector the workshop uses${names ? ` (${names})` : ""}`,
    facts.hasPublish ? `open the agent's Channels page and look for data policy violations${channels ? ` (the workshop publishes in: ${channels})` : ""}` : "",
    modules.some(usesTeamsChannel) ? "open the agent in Teams" : "",
    "chat with the agent",
  ].filter(Boolean);
  return [
    `Run the policy probe at least 24 hours before class, with a non-admin attendee test account on a device and network like the workshop's: ${actions.join("; ")}. Send anything blocked to the administrator and use the policy walkthrough in section 2. Do not change policies on the day.`,
  ];
}
