/**
 * Training readiness for labs about Agent Builder in Microsoft 365 Copilot (docs/training-readiness-top-10.md, items
 * 1, 2, 4, and 6 for this product).
 *
 * The readiness content in `readiness-content.js` and `knowledge-canary.js` was written for Copilot Studio: Dataverse
 * search, the Power Platform data policies, the authors group, and a Markdown verification file. None of that applies
 * to an agent built in Agent Builder, and the things that do apply (the Agents settings in the Microsoft 365 admin
 * center, the Allow web search in Copilot policy, the Preparing state of a knowledge source, the supported file types,
 * the pay-as-you-go billing policy for SharePoint files) were not in any lab. This module is the Agent Builder version.
 *
 * Every claim was read on Microsoft Learn on AGENT_BUILDER_CONFIRMED_ON; the page is named beside it in AB_LEARN.
 * Nothing here states a credit rate or a limit that Learn does not state. Pure and dependency-free apart from
 * `knowledge-canary.js`, so the offline CLI can use it.
 */

import { canaryForLab } from "./knowledge-canary.js";

export const AGENT_BUILDER_PRODUCT = "m365-copilot-agent-builder";
export const AGENT_BUILDER_CONFIRMED_ON = "2026-12-08";

export const AB_LEARN = Object.freeze({
  overview: {
    label: "Agent Builder overview",
    url: "https://learn.microsoft.com/plugins/agent-builder",
  },
  build: {
    label: "Build agents in Agent Builder",
    url: "https://learn.microsoft.com/plugins/agent-builder-build-agents",
  },
  knowledge: {
    label: "Add knowledge sources to an agent in Agent Builder",
    url: "https://learn.microsoft.com/plugins/agent-builder-add-knowledge",
  },
  share: {
    label: "Share and manage agents built in Agent Builder",
    url: "https://learn.microsoft.com/plugins/agent-builder-share-manage-agents",
  },
  licensing: {
    label: "Agent capabilities and licensing models",
    url: "https://learn.microsoft.com/plugins/prerequisites",
  },
  agentSettings: {
    label: "Agent settings in Microsoft 365 admin center",
    url: "https://learn.microsoft.com/microsoft-agent-365/admin/agent-settings",
  },
  webSearch: {
    label: "Data, privacy, and security for web search in Microsoft Copilot and Microsoft Copilot Chat",
    url: "https://learn.microsoft.com/copilot/plan/manage-public-web-access",
  },
  payAsYouGo: {
    label: "Set up pay-as-you-go for Microsoft 365 Copilot",
    url: "https://learn.microsoft.com/copilot/implement/setup-pay-as-you-go",
  },
  restrictedSearch: {
    label: "Restricted SharePoint Search",
    url: "https://learn.microsoft.com/sharepoint/restricted-sharepoint-search",
  },
  billingRates: {
    label: "Billing rates and management",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/requirements-messages-management",
  },
});

const link = (ref) => `[${ref.label}](${ref.url})`;

// ── Which modules ───────────────────────────────────────────────────────────

/** A module of the Agent Builder product that is not built with the Agents Toolkit (those are the `dca-toolkit-*` modules). */
export function isAgentBuilderModule(mod = {}) {
  const id = String(mod.id || "");
  if (/^dca-toolkit-/.test(id)) return false;
  return mod.product === AGENT_BUILDER_PRODUCT || /^dca-(?:agent-builder|write-agent|declarative-agents)/.test(id);
}

/** The module where learners add a library, a file, or a site as knowledge in Agent Builder. */
export function isAgentBuilderKnowledgeModule(mod = {}) {
  return String(mod.id || "") === "dca-agent-builder-knowledge";
}

/** The module where learners share the agent or set who can share it. */
export function isAgentBuilderShareModule(mod = {}) {
  return /^dca-agent-builder-share/.test(String(mod.id || ""));
}

// ── The verification file (the knowledge canary) ────────────────────────────

/**
 * The canary for an Agent Builder lab: the same phrase and question as `canaryForLab`, in a plain-text file. Agent
 * Builder reads Word, PowerPoint, PDF, text, and Excel files (and HTML from SharePoint) but not Markdown or CSV, so the
 * Copilot Studio file would be refused or ignored here.
 */
export function agentBuilderCanaryForLab(manifest = {}) {
  const base = canaryForLab(manifest);
  const { phrase, question } = base;
  return {
    ...base,
    filenameSuffix: "knowledge-canary.txt",
    description: `Knowledge canary: put it in the workshop SharePoint library or upload it to the agent with the other sample documents, wait until the Preparing label next to it is gone, then ask "${question}". The answer must contain "${phrase}" and cite this file; no other file holds it. Delete it after the workshop.`,
    content: [
      "Workshop verification sheet",
      "",
      "Internal non-production training sample. This file exists only to prove that knowledge retrieval works before the workshop.",
      "",
      "Verification code",
      "",
      `The workshop verification code is ${phrase}.`,
      "",
      `Anyone who asks "${question}" should get that exact phrase back, with this file as the source.`,
      "",
      "Notes",
      "",
      "- The code appears in no other file of the workshop. If the agent returns it, the agent read this file.",
      "- If the agent cannot find the information, the knowledge source may still show Preparing, or retrieval is not working yet: see the knowledge walkthrough in the facilitator guide.",
      "- Delete this file when the workshop is over.",
      "",
    ].join("\n"),
  };
}

// ── Administrator items ─────────────────────────────────────────────────────

/**
 * The administrator items an Agent Builder lab needs, each with the modules that need it.
 *
 * @param {object} input
 * @param {object[]} [input.modules] every module of the lab, with the catalog's `validation` lines when known
 * @param {object[]} [input.sharepointModules] the lab's modules that use a SharePoint site
 * @returns {Array<{ group: "environment"|"tenant", entry: object, mods: object[] }>}
 */
export function agentBuilderAdminItems({ modules = [], sharepointModules = [] } = {}) {
  const mine = modules.filter(isAgentBuilderModule);
  if (!mine.length) return [];
  const knowledge = mine.filter(isAgentBuilderKnowledgeModule);
  const sharing = mine.filter(isAgentBuilderShareModule);
  const sharepoint = knowledge.filter((m) => sharepointModules.some((s) => s.id === m.id));
  const out = [];

  out.push({
    group: "tenant",
    mods: mine,
    entry: {
      id: "agent-builder-agent-access",
      title: "Agents Are Available to Every Attendee",
      adminPath: "Microsoft 365 admin center > Agents > Settings > User access",
      status: "Required",
      details:
        "Confirm the User access setting includes every attendee: All users (the default), or Specific users or groups with the attendees in it. Agent Builder is part of Microsoft 365 Copilot when agents are enabled, and an administrator cannot turn off agent creation in Agent Builder separately while keeping agents enabled. The setting controls who can access and install agents and plugins, not Agent Builder creation on its own, so set it so attendees can open and chat with the agents they and their classmates share.",
    },
  });

  out.push({
    group: "tenant",
    mods: mine,
    entry: {
      id: "agent-builder-service-address",
      title: "Agent Builder Service Address Is Allowed on the Network",
      adminPath: "Network firewall or proxy allow list",
      status: "Required",
      details:
        "Allow outbound HTTPS to *.api.powerplatform.com in addition to the standard Microsoft 365 URLs and IP address ranges. Agent Builder uses it for agent authoring, configuration, publishing, and sharing.",
    },
  });

  out.push({
    group: "tenant",
    mods: mine,
    entry: {
      id: "agent-builder-payg-billing",
      title: "Pay-as-You-Go Billing Policy Covers SharePoint Files for Attendees",
      adminPath: "Microsoft 365 admin center",
      status: "Required if attendees rely on pay-as-you-go billing",
      details:
        "Attendees need a Microsoft 365 Copilot license or a tenant with pay-as-you-go billing enabled, which is consumed as Copilot Credits. Under pay-as-you-go, agents grounded in tenant data (SharePoint files, Copilot connectors, embedded files) are billed, an Azure subscription and a billing policy are required, the billing policy must be connected to the SharePoint agents service for SharePoint files, and each attendee must be in the security group assigned to the billing policy. Agents grounded only in public data or instructions are free to use.",
    },
  });

  if (sharing.length) {
    out.push({
      group: "tenant",
      mods: sharing,
      entry: {
        id: "agent-builder-org-sharing",
        title: "Org-Wide Sharing Is Set the Way the Lab Expects",
        adminPath: "Microsoft 365 admin center > Agents > Settings > Sharing",
        status: "Required",
        details:
          "Choose who can share agents built in Agent Builder with the organization: All users (the default), Specific users or groups, or No users. With No users the Org-wide sharing for chat access toggle is grayed out, but attendees can still share directly with specific people. A change applies only to new sharing actions; agents already shared stay shared. Publishing to the org catalog is a separate path that needs administrator approval.",
      },
    });
  }

  if (knowledge.length) {
    out.push({
      group: "tenant",
      mods: knowledge,
      entry: {
        id: "agent-builder-web-search-policy",
        title: "Web Search Is Allowed If the Lab Uses a Public Website",
        adminPath: "Microsoft 365 Apps admin center > Cloud Policy > Allow web search in Copilot",
        status: "Required if learners add a public website as knowledge",
        details:
          "When the Allow web search in Copilot policy disables web search, Microsoft 365 Copilot blocks web content as a knowledge source even though the Web content toggle in the Knowledge pane still shows. Leave the policy unset or enabled for the attendees, or tell them to skip the website step.",
      },
    });
    out.push({
      group: "environment",
      mods: knowledge,
      entry: {
        id: "agent-builder-sample-files",
        title: "Sample Documents Are a Supported Type, Unprotected, and Include the Verification File",
        adminPath: "",
        status: "Required",
        details:
          "Put the workshop's sample documents, including the verification file, where attendees can reach them. Agent Builder reads Word, PowerPoint, PDF, text, and Excel files (HTML only from SharePoint), not Markdown or CSV. Use files with no password, no Double Key Encryption, and no sensitivity label with user-defined permissions or extract rights disabled: Learn says such a file is not used as knowledge or makes agent creation fail without an error message.",
      },
    });
  }
  if (sharepoint.length) {
    out.push({
      group: "tenant",
      mods: sharepoint,
      entry: {
        id: "agent-builder-restricted-sharepoint-search",
        title: "Restricted SharePoint Search Is Off, or the Workshop Site Is on Its Allowed List",
        adminPath: "SharePoint admin center",
        status: "Required",
        details:
          "When Restricted SharePoint Search is enabled, SharePoint cannot be used as a knowledge source in Agent Builder. Turn it off for the tenant, or put the workshop site on its allowed list.",
      },
    });
    const needsSecondAccount = modules.some((m) => (Array.isArray(m.validation) ? m.validation : []).some((v) => /without access/i.test(String(v))));
    if (needsSecondAccount) {
      out.push({
        group: "environment",
        mods: sharepoint,
        entry: {
          id: "agent-builder-second-account",
          title: "A Second Attendee Test Account Without Access to the SharePoint Site",
          adminPath: "",
          status: "Required",
          details:
            "Create a second test account that has no access to the workshop SharePoint site. Agent Builder respects each user's existing permissions, and one of the lab's checks asks what an agent returns to a user without access.",
        },
      });
    }
  }
  return out;
}

/** The customer-facing wording, keyed by the same ids (`readiness-content.js` merges it into the rest). */
export function agentBuilderAdminCopy() {
  const L = AB_LEARN;
  return {
    "agent-builder-agent-access": {
      section: "tenant",
      role: "tenant-admin",
      order: 12,
      title: "Agents are available to every attendee",
      text: "In the Microsoft 365 admin center, open Agents, then Settings, then User access, and confirm every attendee can use agents.",
      check: `Open Agents, Settings, User access. All users (the default) is enough; with Specific users or groups, confirm the attendees are in it. Then sign in as an attendee test account, select New agent in Microsoft 365 Copilot, and confirm Agent Builder opens (${link(L.agentSettings)}).`,
      why: "An administrator cannot turn off agent creation in Agent Builder separately, but User access decides who can access and install agents, including the ones attendees share with each other.",
      learn: L.agentSettings,
    },
    "agent-builder-service-address": {
      section: "network",
      role: "network-admin",
      order: 9,
      title: "Agent Builder service address",
      text: "Allow outbound secure web traffic (HTTPS, port 443) to *.api.powerplatform.com, in addition to the standard Microsoft 365 URLs and IP address ranges.",
      check: `Learn lists *.api.powerplatform.com as required for agent authoring, configuration, publishing, and sharing (${link(L.overview)}). From a network like the attendees', open Microsoft 365 Copilot, select New agent, and describe a test agent: Agent Builder should respond and fill in its Configure tab.`,
      why: "A blocked address stops the lab's authoring and sharing steps.",
      learn: L.overview,
    },
    "agent-builder-payg-billing": {
      section: "licenses",
      role: "tenant-admin",
      order: 7,
      title: "Pay-as-you-go billing policy covers SharePoint files for attendees",
      text: "If attendees rely on pay-as-you-go billing instead of a Microsoft 365 Copilot license, connect the billing policy to the SharePoint agents service and put every attendee in the security group assigned to the billing policy.",
      check: `Open the billing policy in the Microsoft 365 admin center and confirm it is connected to the SharePoint agents service and that each attendee is in its security group (${link(L.payAsYouGo)}; ${link(L.licensing)}). Then sign in as an attendee test account, create an agent, add one SharePoint file as knowledge, and ask a question about it.`,
      why: "Without it, an agent that uses SharePoint files as knowledge does not work for attendees who have no full license. Copilot Credits are consumed, so size the allowance before class.",
      learn: L.licensing,
    },
    "agent-builder-org-sharing": {
      section: "tenant",
      role: "tenant-admin",
      order: 13,
      title: "Org-wide sharing is set the way the lab expects",
      text: "In the Microsoft 365 admin center, open Agents, then Settings, then Sharing, and choose who can share agents built in Agent Builder with the organization.",
      check: `All users (the default) lets every attendee turn on Org-wide sharing for chat access. With No users the toggle is grayed out, and attendees can still share with specific people. A change applies only to new sharing actions (${link(L.share)}; ${link(L.agentSettings)}).`,
      why: "The sharing module has attendees share an agent. If the setting hides org-wide sharing, they need the direct-sharing steps only.",
      learn: L.share,
    },
    "agent-builder-web-search-policy": {
      section: "tenant",
      role: "tenant-admin",
      order: 14,
      title: "Web search is allowed if the lab uses a public website",
      text: "Leave the Allow web search in Copilot policy unset or enabled for the attendees, or tell them to skip the public website step.",
      check: `In the Microsoft 365 Apps admin center, open Cloud Policy and look for the Allow web search in Copilot policy. When it disables web search, Microsoft 365 Copilot blocks web content as a knowledge source even though the Web content toggle still shows (${link(L.overview)}; ${link(L.webSearch)}).`,
      why: "The policy takes precedence over the toggle in the Knowledge pane, so a public website added as knowledge returns nothing.",
      learn: L.webSearch,
    },
    "agent-builder-sample-files": {
      section: "data",
      role: "content-owner",
      order: 11,
      title: "Sample documents are a supported type, unprotected, and include the verification file",
      text: "Put the sample documents, including the verification file, where attendees can reach them. Use Word, PowerPoint, PDF, text, or Excel files with no password, no Double Key Encryption, and no sensitivity label with user-defined permissions or extract rights disabled.",
      check: `Open each file directly. Learn says a password-protected file shows an error beside it in the agent, a file with user-defined permissions or extract rights disabled makes agent creation fail without an error message, and a Double Key Encryption file is not used as knowledge (${link(L.knowledge)}). Markdown and CSV files are not supported.`,
      why: "A file of an unsupported type or with a protected label can be added without a visible error and still return nothing.",
      learn: L.knowledge,
    },
    "agent-builder-restricted-sharepoint-search": {
      section: "tenant",
      role: "sharepoint-admin",
      order: 14.6,
      title: "Restricted SharePoint Search is off, or the workshop site is on its allowed list",
      text: "Confirm Restricted SharePoint Search is not turned on for the tenant, or add the workshop site to its allowed list.",
      check: `Learn says that when Restricted SharePoint Search is enabled you cannot use SharePoint as a knowledge source in Agent Builder (${link(L.knowledge)}; ${link(L.restrictedSearch)}). Ask a test account to add the site as knowledge and ask the verification question.`,
      why: "When it is on, SharePoint knowledge is blocked, whatever else is configured.",
      learn: L.knowledge,
    },
    "agent-builder-second-account": {
      section: "data",
      role: "workshop-host",
      order: 12.5,
      title: "A second attendee test account without access to the SharePoint site",
      text: "Create a test account that has no access to the workshop SharePoint site and its files.",
      check: `Sign in as that account and open the site: it should be refused. Agent Builder respects each user's existing permissions and sensitivity labels, so the agent returns no content from the site to that account (${link(L.knowledge)}).`,
      why: "One of the lab's checks asks what an agent returns to a user without access. Only a second account can show it.",
      learn: L.knowledge,
    },
  };
}

// ── Walkthroughs ────────────────────────────────────────────────────────────

const steps = (rows) => rows.map(([doThis, expect, ifNot], i) => ({ n: i + 1, doThis, expect, ifNot }));

/** Licensing and Copilot Credits for an agent built in Agent Builder (research items 1 and 2, for this product). */
export function agentBuilderLicensingWalkthrough() {
  const L = AB_LEARN;
  return {
    id: "agent-builder-licensing",
    confirmedOn: AGENT_BUILDER_CONFIRMED_ON,
    title: "A learner cannot create an agent, or the agent cannot use the knowledge",
    intro:
      "What an agent can use as knowledge depends on the attendee's license. Web search, instructions, code interpreter, and image generator work in Microsoft 365 Copilot Chat. SharePoint data, embedded files, and Copilot connectors need a Microsoft 365 Copilot license or pay-as-you-go billing (Copilot Credits). Email, people, and Teams data need a full Microsoft 365 Copilot license. Check this before class, per account.",
    steps: steps([
      [
        "Administrator: in the Microsoft 365 admin center, open each attendee account and check it has a Microsoft 365 Copilot license (Microsoft 365 Copilot add-on, Microsoft 365 Copilot Business, or Microsoft 365 E7), or confirm the tenant has pay-as-you-go billing enabled.",
        "Every attendee has a license, or the tenant has pay-as-you-go billing.",
        "An attendee with only Microsoft 365 and no Copilot license may see Copilot Chat entry points but has limited or no access to agent authoring (Learn: Agent capabilities and licensing models).",
      ],
      [
        "Administrator, only for pay-as-you-go: confirm an Azure subscription and a billing policy exist, the billing policy is connected to the SharePoint agents service, and every attendee is in the security group assigned to the billing policy.",
        "The billing policy is connected and the attendees are in its group.",
        "SharePoint files as knowledge fail for an attendee outside the group (Learn: Agent capabilities and licensing models, usage-based billing row).",
      ],
      [
        "Trainer, with a non-admin attendee test account: in Microsoft 365 Copilot select New agent, describe a test agent, and add one SharePoint file as knowledge.",
        "Agent Builder opens, fills in the Configure tab, and accepts the file.",
        "No New agent option: check User access under Agents, Settings in the Microsoft 365 admin center, then the license. A knowledge source that is missing from the list usually needs a different license (Learn: capability table).",
      ],
      [
        "Trainer: read the capability table in the Learn page for the license your attendees have, and cut any step that needs a source they cannot use (email, people, and Teams data need a full Microsoft 365 Copilot license).",
        "Every source in the lab is available to every attendee, or the step is marked skip.",
        "An attendee sees an error when using an agent whose capabilities their license does not include (Learn: Share and manage agents built in Agent Builder).",
      ],
      [
        "Trainer, under pay-as-you-go: tell the administrator how many attendees will test, and have them watch consumption after the first module. Read the current rates on the Learn billing rates page and the usage the admin center shows, not a guess.",
        "The administrator can see usage and the allowance covers the day.",
        "Usage runs ahead of the allowance: raise it, or pause the modules that use tenant data and keep the public-website steps.",
      ],
    ]),
    detectEarly: [
      { when: "One week before", what: "Every attendee account is checked by name against the license list or the billing policy group." },
      { when: "One day before", what: "The attendee test account in row 3 creates an agent and adds a SharePoint file." },
      { when: "Thirty minutes before", what: "Open New agent once more with the attendee test account." },
    ],
    sources: [L.licensing, L.overview, L.share, L.payAsYouGo, L.billingRates, L.agentSettings],
  };
}

/** Research item 4 for Agent Builder: a knowledge source is added but the agent answers nothing. */
export function agentBuilderKnowledgeWalkthrough({ sharepoint = false, canary = agentBuilderCanaryForLab(), canaryFile = "" } = {}) {
  const L = AB_LEARN;
  const file = canaryFile ? `the verification file (${canaryFile})` : "the verification file";
  const rows = [];
  if (sharepoint) {
    rows.push([
      "SharePoint administrator, at least 24 hours before class: confirm Restricted SharePoint Search is not turned on for the tenant, or that the workshop site is on its allowed list.",
      "It is off, or the site is listed.",
      "Learn says that when Restricted SharePoint Search is enabled you cannot use SharePoint as a knowledge source in Agent Builder, whatever else is configured.",
    ]);
  }
  rows.push([
    sharepoint
      ? `Content owner: put the sample documents, including ${file}, in the workshop library. Use Word, PowerPoint, PDF, text, or Excel files with no password, no Double Key Encryption, and no sensitivity label with user-defined permissions or extract rights disabled. Do not use Markdown or CSV.`
      : `Content owner: keep the sample documents, including ${file}, ready to upload to the agent (up to 20 files). Use Word, PowerPoint, PDF, text, or Excel files with no password and no encrypting label. Do not use Markdown or CSV.`,
    "Each file opens normally, with no password prompt.",
    "Replace a protected file with an unprotected copy. Learn says a password-protected file shows an error beside it, a file with user-defined permissions or extract rights disabled makes agent creation fail without an error message, and a Double Key Encryption file is embedded but not used as knowledge.",
  ]);
  rows.push([
    sharepoint
      ? `Trainer, with a non-admin attendee test account: in Microsoft 365 Copilot select New agent, select Skip to configure, and in the Knowledge section enter the workshop library URL (or browse to the file). Watch the source: a newly added SharePoint or OneDrive file shows Preparing next to it. Wait until it is gone, and select the refresh button above the Knowledge section if it does not clear.`
      : `Trainer, with a non-admin attendee test account: in Microsoft 365 Copilot select New agent, select Skip to configure, and upload ${file} in the Knowledge section. It appears under Uploaded files, gray until it is fully uploaded.`,
    "The source is listed with no Preparing label.",
    "Wait: Learn says new SharePoint and OneDrive content can take up to several minutes, and the agent does not use a source until it is ready, though you can test while it prepares. A file that never leaves Preparing is usually one of the unsupported cases in row 2.",
  ]);
  rows.push([
    `On the Try it tab (the knowledge article calls it Preview), ask: "${canary.question}"`,
    `The answer contains "${canary.phrase}" and cites the verification file.`,
    "Work through the causes in order: the source is still Preparing; the account has no permission on the file or site (the agent respects each user's permissions and sensitivity labels, and gives no content without access); the file type or protection; the Only use specified sources setting. Learn says that setting prioritizes your sources and does not block general knowledge, so a general question can be answered without them: use the question above.",
  ]);
  if (sharepoint) {
    rows.push([
      "Trainer, with a second account that has no access to the site: ask the same question.",
      "No content from the site.",
      "If it answers, the site is shared more widely than the lab's security check assumes. Fix the site permissions, or do that check as a demonstration from your own screen.",
    ]);
  }
  rows.push([
    "Trainer, if the lab adds a public website as knowledge: add one site with at most two path levels and no query parameters (up to four URLs), and ask a question only that page answers.",
    "The answer uses the page.",
    "Nothing returned: ask the administrator whether the Allow web search in Copilot policy disables web search. It takes precedence over the Web content toggle, which still shows.",
  ]);
  rows.push([
    `Plan B for the day: keep ${file} and the other sample documents ready to upload directly to the agent (Knowledge section, Upload; up to 20 files, folders are not accepted).`,
    "The file appears under Uploaded files and the agent answers from it.",
    "Anyone who can open the agent can receive answers grounded in an uploaded file, so use only synthetic files, and remove an unsupported one with the X next to it.",
  ]);
  return {
    id: "agent-builder-knowledge",
    confirmedOn: AGENT_BUILDER_CONFIRMED_ON,
    title: "A knowledge source is added but the agent answers nothing",
    intro:
      "A source can be added without any visible error while the agent still cannot use it: it can be Preparing, blocked by Restricted SharePoint Search, an unsupported file, or outside the user's permissions. The canary is one sentence that exists only in the verification file. Ask for it after the knowledge is added, with a learner-like account, at least 24 hours before class and again 30 minutes before.",
    steps: steps(rows),
    detectEarly: [
      { when: "One week before", what: sharepoint ? "The site exists and the verification file opens with the attendee test account." : "The sample files are ready and the code is known." },
      { when: "One day before", what: "The attendee test account answers the verification question." },
      { when: "Thirty minutes before", what: "Ask the verification question once more." },
    ],
    sources: [L.knowledge, L.overview, L.licensing, L.webSearch],
  };
}

/**
 * The lines the facilitator guide adds to its SharePoint readiness checks (or its T-24h checklist when the lab uses no
 * SharePoint site). Plain text, no links.
 */
export function agentBuilderCanaryVerificationSteps({ sharepoint = false, canary = agentBuilderCanaryForLab(), canaryFile = "" } = {}) {
  const file = canaryFile ? ` (${canaryFile})` : "";
  const out = [];
  if (sharepoint) {
    out.push(
      "Confirm with the SharePoint administrator that Restricted SharePoint Search is not turned on, or that the workshop site is on its allowed list. When it is on, SharePoint cannot be used as a knowledge source in Agent Builder.",
      "Check every sample document before you upload it: a Word, PowerPoint, PDF, text, or Excel file (not Markdown or CSV), no password, no Double Key Encryption, and no sensitivity label with user-defined permissions or extract rights disabled.",
      "Make sure each attendee test account can open the site and its files. Agent Builder respects each user's permissions, so a user without access gets no content from it.",
    );
  }
  out.push(
    `Knowledge canary: with the attendee test account, add the knowledge to a test agent, wait until the Preparing label is gone, and ask "${canary.question}" The answer must contain "${canary.phrase}" and cite the verification file${file}. If it does not, use the knowledge walkthrough in section 2.`,
    `Plan B: keep the verification file${file} and the same sample documents ready to upload directly to the agent, and do not start the knowledge module until the source is ready.`,
  );
  return out;
}
