/**
 * Training readiness content for licensing, credits, and publishing (research items 1 and 2 in
 * docs/training-readiness-top-10.md). One place holds the facts, the administrator items, the walkthroughs, and the
 * trainer checks, so the Administrator setup guide, the Prerequisites checklist, the facilitator guide, and the
 * lab gate all say the same thing.
 *
 * Every product claim here was read on Microsoft Learn on READINESS_CONFIRMED_ON (the page is named beside the claim).
 * Learn says "Microsoft Copilot harness" in some pages and "GitHub Copilot harness" in others for the same harness;
 * this builder keeps the name the rest of the lab uses. Nothing here states a credit rate or a limit that Learn does
 * not state.
 *
 * Pure and dependency-free apart from sibling lab-builder modules, so the offline CLI can use it.
 */

import { labHarnesses } from "./harness-parts.js";
import { labRequiresSharepointSite } from "./sharepoint-site.js";
import { canaryAdminCopy, canaryAdminItems, canaryForLab, canaryVerificationSteps, isCanaryModule, knowledgeWalkthrough } from "./knowledge-canary.js";
import {
  agentBuilderAdminCopy,
  agentBuilderAdminItems,
  agentBuilderCanaryVerificationSteps,
  agentBuilderKnowledgeWalkthrough,
  agentBuilderLicensingWalkthrough,
  isAgentBuilderKnowledgeModule,
  isAgentBuilderModule,
} from "./agent-builder-readiness.js";
import { policyAdminCopy, policyAdminItems, policyT24Items, policyWalkthrough } from "./readiness-policy.js";

export const READINESS_CONFIRMED_ON = "2026-12-07";

/**
 * The readiness input for a saved lab: its products, harnesses, and modules, read from `manifest.json` and, for an
 * older lab with no module list, from the Step headings in `index.md`.
 */
export function readinessInputFromLab({ manifest = {}, markdown = "" } = {}) {
  const man = manifest && typeof manifest === "object" ? manifest : {};
  const products = Array.isArray(man.products) && man.products.length ? man.products : man.product ? [man.product] : ["copilot-studio"];
  let modules = (Array.isArray(man.modules) ? man.modules : [])
    .filter((m) => m && !(m.prerequisite === true || m.role === "prerequisite"))
    .map((m) => ({
      id: m.id || "",
      name: m.name || "",
      label: m.stepLabel ? `${m.stepLabel} - ${m.name || m.id}` : m.name || m.id || "",
      product: m.product || products[0],
    }));
  if (!modules.length) {
    modules = [...String(markdown || "").matchAll(/^###\s+Step\s+(\d+)\s+[\u2014\u2013-]\s+(.+?)\s*$/gim)]
      .filter((m) => !/^recap:\s+/i.test(m[2]))
      .map((m) => ({ id: "", name: m[2].trim(), label: `Step ${m[1]} - ${m[2].trim()}`, product: products[0] }));
  }
  return {
    products,
    harnesses: labHarnesses(man),
    modules,
    sharepoint: labRequiresSharepointSite({ products, features: modules }),
    canary: canaryForLab(man),
  };
}

/** Microsoft Learn pages these claims rest on. Each was read on READINESS_CONFIRMED_ON. */
export const READINESS_LEARN = Object.freeze({
  creditsCapacity: {
    label: "Manage Copilot Credits and capacity for Copilot Studio",
    url: "https://learn.microsoft.com/power-platform/admin/manage-copilot-studio-copilot-credits-capacity",
  },
  creditsEnforcement: {
    label: "Enforcement policy for agents consuming Copilot Credits",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/enforcement-policy-credits",
  },
  creditsBilling: {
    label: "Overview of usage-based billing",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/billing-credit-overview",
  },
  creditsDisplay: {
    label: "Understand estimated credit usage",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/billing-credit-understand-display",
  },
  throttling: {
    label: "Copilot Studio usage limit and agent unavailable errors",
    url: "https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/licensing/throttling-errors-agents",
  },
  licensing: {
    label: "Copilot Studio licensing",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing",
  },
  assignLicenses: {
    label: "Assign licenses and manage access to Copilot Studio",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing",
  },
  trial: {
    label: "Get access to Copilot Studio",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-subscriptions",
  },
  publishError: {
    label: "License errors when publishing or accessing Copilot Studio",
    url: "https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/licensing/publish-license-error",
  },
  authorsAccess: {
    label: "Copilot Studio access persists outside the authors security group",
    url: "https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/licensing/authors-access",
  },
  blockSignups: {
    label: "Block unauthorized self-service sign-ups and purchases",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/admin-block-viral-signups",
  },
  payAsYouGoSetup: {
    label: "Set up pay-as-you-go for Copilot Studio",
    url: "https://learn.microsoft.com/power-platform/admin/pay-as-you-go-set-up",
  },
});

/** Named on the Learn billing pages as the way to estimate credits. Not a Learn page itself. */
export const CREDIT_ESTIMATOR = Object.freeze({
  label: "Copilot Studio agent-use estimator",
  url: "https://microsoft.github.io/copilot-studio-estimator/",
});

const ENFORCEMENT_MESSAGE = "You need credits to continue. This environment doesn't have credits available right now.";
const UNAVAILABLE_MESSAGE = "This agent is currently unavailable. It has reached its usage limit. Please try again later.";
const PUBLISH_ERROR = "You currently do not have a user license that allows you to publish in Copilot Studio.";

const link = (ref) => `[${ref.label}](${ref.url})`;

// ── What the lab covers ─────────────────────────────────────────────────────

/** A module that publishes an agent or puts it on a channel. Matches the catalog's ids, and the module name for older labs. */
export function isPublishModule(mod = {}) {
  const id = String(mod.id || "");
  if (/(^|-)publish(-|$)|^channel-|deploy-channels/.test(id)) return true;
  return /\bpublish/i.test(String(mod.name || mod.title || ""));
}

/**
 * The facts the readiness content depends on.
 *
 * @param {object} input
 * @param {string[]} [input.products] product ids of the lab
 * @param {string[]} [input.harnesses] harness ids of the lab (one, or two for a combined lab); empty means unknown
 * @param {object[]} [input.modules] `{ id, name, product }` for each module
 */
export function describeReadiness({ products = [], harnesses = [], modules = [] } = {}) {
  const mods = Array.isArray(modules) ? modules : [];
  const hasCopilotStudio = products.includes("copilot-studio") || mods.some((m) => m.product === "copilot-studio");
  const list = (harnesses || []).filter(Boolean);
  const microsoftCopilot = list.includes("microsoft-copilot");
  const customerConversation = list.includes("customer-conversation");
  // A lab with no recorded harness is a Standard lab, the way the rest of the builder reads it.
  const standard = list.length === 0 || list.includes("standard");
  const publishModules = mods.filter(isPublishModule);
  // The knowledge canary applies to the Copilot Studio modules where a learner adds a file, a library, or a SharePoint site as knowledge.
  const canaryModules = hasCopilotStudio ? mods.filter(isCanaryModule) : [];
  // Agent Builder has its own readiness content (agent-builder-readiness.js): its settings, files, and knowledge differ from Copilot Studio's.
  const agentBuilderModules = mods.filter(isAgentBuilderModule);
  const agentBuilderCanaryModules = agentBuilderModules.filter(isAgentBuilderKnowledgeModule);
  return {
    hasCopilotStudio,
    hasAgentBuilder: agentBuilderModules.length > 0,
    agentBuilderCanaryModules,
    hasAgentBuilderCanary: agentBuilderCanaryModules.length > 0,
    microsoftCopilot,
    customerConversation,
    standard,
    // Learn describes the per-user license, authors group, viral trial, and "Publish bots with AI features" causes for agents built on the Standard harness.
    standardLicensing: hasCopilotStudio && standard,
    // The Microsoft Copilot harness charges credits from the first build; so does Customer Conversation for conversations.
    creditsFromFirstBuild: hasCopilotStudio && (microsoftCopilot || customerConversation),
    publishModules,
    hasPublish: publishModules.length > 0,
    canaryModules,
    hasCanary: canaryModules.length > 0,
  };
}

// ── Administrator items (admin-prereqs.js adds them; prereq-checklist.js words them) ──

/**
 * The administrator prerequisites for licensing, credits, and publishing.
 *
 * @returns {Array<{ group: "environment"|"tenant", entry: object, mods: object[] }>} `entry` is an admin-prereqs item
 */
export function readinessAdminItems({ modules = [], harnessList = [], hasCopilotStudio = false, sharepointModules = [] } = {}) {
  const facts = describeReadiness({ products: hasCopilotStudio ? ["copilot-studio"] : [], harnesses: harnessList, modules });
  const agentBuilder = agentBuilderAdminItems({ modules, sharepointModules });
  if (!facts.hasCopilotStudio) return agentBuilder;
  const csMods = modules.filter((m) => m.product === "copilot-studio");
  const scope = csMods.length ? csMods : modules;
  const publishMods = facts.publishModules.length ? facts.publishModules : scope;
  const out = [];

  out.push({
    group: "environment",
    mods: facts.creditsFromFirstBuild || !facts.hasPublish ? scope : publishMods,
    entry: {
      id: "copilot-credits-class-environment",
      title: "Copilot Credits Assigned to the Workshop Environment",
      adminPath: "Power Platform admin center > Licensing > Copilot Studio > Summary",
      status: facts.creditsFromFirstBuild ? "Required" : "Required if learners publish agents",
      details: facts.creditsFromFirstBuild
        ? "Allocate Copilot Credits to the workshop environment, or link it to a pay-as-you-go billing plan. On the Microsoft Copilot harness, creating an agent with natural language, previewing and testing it, and generating and creating evaluations all spend credits from the first build. When the environment has none, agents stop responding and makers cannot do those things."
        : "Allocate Copilot Credits to the workshop environment, or link it to a pay-as-you-go billing plan. On the Standard harness, billing starts after publishing, so this matters once learners publish and test a published agent. When the environment has no credits, agents stop responding.",
    },
  });

  if (facts.standardLicensing) {
    out.push({
      group: "tenant",
      mods: scope,
      entry: {
        id: "copilot-studio-tenant-licensing",
        title: "Copilot Studio Tenant-Level Licensing Is in Place",
        adminPath: "Microsoft 365 admin center > Billing > Purchase services",
        status: "Required",
        details:
          "A user license alone is not enough: Learn says both a tenant-level license and a user-level license are required. Set up Copilot Studio Credits, a message pack, or pay-as-you-go billing. Without it, a user sees only the splash screen with error code 7604 in the address.",
      },
    });
  }

  if (facts.standardLicensing && facts.hasPublish) {
    out.push(
      {
        group: "tenant",
        mods: publishMods,
        entry: {
          id: "copilot-studio-authors-group",
          title: "Copilot Studio Authors Security Group Contains Every Attendee",
          adminPath: "Power Platform admin center > Manage > Tenant settings > Copilot Studio authors",
          status: "Required if attendees rely on pay-as-you-go billing",
          details:
            "Create or choose a Microsoft Entra security group, assign it to the Copilot Studio authors tenant setting, and add every attendee. Under pay-as-you-go billing a user who is not in the group fails to publish even though billing is enabled.",
        },
      },
      {
        group: "tenant",
        mods: publishMods,
        entry: {
          id: "publish-bots-with-ai-features",
          title: "Publish Bots with AI Features Is On",
          adminPath: "Power Platform admin center > Manage > Tenant settings",
          status: "Required",
          details: "Confirm the Publish bots with AI features tenant setting is enabled. When it is off, publishing can fail even for a user with a valid license.",
        },
      },
      {
        group: "tenant",
        mods: publishMods,
        entry: {
          id: "no-copilot-studio-viral-trial",
          title: "No Copilot Studio Viral Trial License on Attendee Accounts",
          adminPath: "Microsoft 365 admin center > Users > Active users",
          status: "Required",
          details:
            "Remove the Microsoft Copilot Studio viral trial license from every attendee account. When it is present it overrides the assigned user license, and a trial can create and test agents but cannot publish them.",
        },
      },
    );
  }
  out.push(...policyAdminItems({ facts, scope }));
  out.push(...canaryAdminItems({ facts, sharepointModules, modules }));
  out.push(...agentBuilder);
  return out;
}
/** The customer-facing wording for those items, keyed by the same ids (prereq-checklist.js merges it into ADMIN_COPY). */
export function readinessAdminCopy() {
  const L = READINESS_LEARN;
  return {
    ...policyAdminCopy(),
    ...canaryAdminCopy(),
    ...agentBuilderAdminCopy(),
    "copilot-credits-class-environment": {
      section: "licenses",
      role: "power-platform-admin",
      order: 19,
      title: "Copilot Credits assigned to the workshop environment",
      text: "Allocate Copilot Credits to the workshop environment, or link it to a pay-as-you-go billing plan, and choose what the environment does when its credits run out.",
      check: `In the Power Platform admin center, select Licensing, select Copilot Studio under Products, and open the Summary tab. Select Manage Capacity on the Prepaid capacity card (or Manage Copilot Credits under the Copilot Studio heading), choose the workshop environment, and enter the number of Copilot Credits. Under Capacity overages choose Draw from the available capacity in my tenant or Bill to my pay-as-you-go billing plan. Then open the Environments tab and confirm the workshop environment shows it is within capacity (${link(L.creditsCapacity)}).`,
      why: "When an environment has no credits, agents stop responding, and makers cannot use natural language to author, preview and test agents, or generate and create evaluations.",
      learn: L.creditsCapacity,
    },
    "copilot-studio-tenant-licensing": {
      section: "licenses",
      role: "tenant-admin",
      order: 20,
      title: "Copilot Studio tenant-level licensing is in place",
      text: "Set up Copilot Studio Credits, a message pack, or pay-as-you-go billing for the tenant, on top of each attendee's own license.",
      check: `Ask a test user without administrator rights to open copilotstudio.microsoft.com. A Copilot Studio home page means tenant-level licensing exists. Only a splash screen with error code 7604 in the address means it does not (${link(L.publishError)}). To see what the tenant holds, open Billing, then Subscriptions in the Microsoft 365 admin center; Learn says you should see both Copilot Studio and Copilot Studio User License (${link(L.assignLicenses)}).`,
      why: "A user license alone is not enough. Without tenant-level licensing, attendees cannot open Copilot Studio.",
      learn: L.assignLicenses,
    },
    "copilot-studio-authors-group": {
      section: "tenant",
      role: "power-platform-admin",
      order: 21,
      title: "Copilot Studio authors security group contains every attendee",
      text: "Assign a Microsoft Entra security group to the Copilot Studio authors tenant setting and add every attendee to it.",
      check: `In the Power Platform admin center, select Manage, then Tenant settings, then Copilot Studio authors. Confirm a security group is selected and that each attendee is a member. Ask each attendee to sign out and in again, open an agent, and publish (${link(L.publishError)}).`,
      why: `Under pay-as-you-go billing, a user who is not in the group fails to publish with "${PUBLISH_ERROR}"`,
      learn: L.publishError,
    },
    "publish-bots-with-ai-features": {
      section: "tenant",
      role: "power-platform-admin",
      order: 22,
      title: "Publish bots with AI features is on",
      text: "Confirm the Publish bots with AI features tenant setting is enabled.",
      check: `In the Power Platform admin center, select Manage, then Tenant settings, and confirm Publish bots with AI features is enabled. Ask the affected user to sign out and in, then publish again (${link(L.publishError)}).`,
      why: "When it is off, publishing can fail even for a user with a valid license.",
      learn: L.publishError,
    },
    "no-copilot-studio-viral-trial": {
      section: "tenant",
      role: "tenant-admin",
      order: 23,
      title: "No Copilot Studio viral trial license on attendee accounts",
      text: "Remove the Microsoft Copilot Studio viral trial license from every attendee account, and ask attendees not to sign up for their own trial for this workshop.",
      check: `In the Microsoft 365 admin center, expand Users, select Active users, select an attendee, and select Manage product licenses. The Microsoft Copilot Studio viral trial license is not checked; the Copilot Studio user license is (${link(L.assignLicenses)}). To stop new self-service trials, see ${link(L.blockSignups)}.`,
      why: "A trial license can create and test agents but cannot publish them, and a viral trial license overrides the assigned user license.",
      learn: L.publishError,
    },
  };
}

// ── Walkthroughs (the administrator guide and the facilitator guide print these) ──

const steps = (rows) => rows.map(([doThis, expect, ifNot], i) => ({ n: i + 1, doThis, expect, ifNot }));

/** Walkthrough for research item 1: Copilot Credits are missing, unassigned, or used up. */
export function creditsWalkthrough(facts) {
  const L = READINESS_LEARN;
  const trainerCheck = facts.creditsFromFirstBuild
    ? [
        "Trainer, with a non-admin attendee test account: create or open an agent in the workshop environment, open Preview, and send one message.",
        "A reply arrives, and Preview shows a running estimate of the Copilot Credits used in the session.",
        `No reply, or the message "${ENFORCEMENT_MESSAGE}": the environment has no credits. Return to row 2.`,
      ]
    : [
        "Trainer, with a non-admin attendee test account: after the publish test in the publishing walkthrough, send one message to the published agent.",
        "A reply arrives.",
        `"${UNAVAILABLE_MESSAGE}" means the environment is in overage. Return to row 2.`,
      ];
  return {
    id: "credits",
    title: "Copilot Credits are missing, unassigned, or used up",
    intro: facts.creditsFromFirstBuild
      ? "On the Microsoft Copilot harness, creating, previewing, testing, and evaluating an agent spend Copilot Credits from the first build. When the environment has none left, agents stop responding and makers cannot preview and test or create evaluations."
      : "On the Standard harness, billing starts after publishing. When the environment has no credits left, agents stop responding.",
    steps: steps([
      [
        "Administrator: in the Power Platform admin center, select Licensing, select Copilot Studio under Products, and open the Summary tab.",
        "The Capacity summary shows the Pay-as-you-go credits card and the Prepaid capacity card for the tenant.",
        "Nothing to assign means the tenant has no credits yet. Buy a Copilot Credits pack or set up pay-as-you-go first (Learn: Copilot Studio licensing).",
      ],
      [
        "Administrator: select Manage Capacity on the Prepaid capacity card (or Manage Copilot Credits under the Copilot Studio heading), choose the workshop environment, and enter the number of Copilot Credits.",
        "The workshop environment shows the allocation. On the Environments tab it shows whether it is within capacity or in overage.",
        "No Prepaid capacity card or nothing to allocate: the tenant may be on pay-as-you-go only. Go to row 3.",
      ],
      [
        "Administrator: under Capacity overages, choose what the environment does when its allocation runs out: Draw from the available capacity in my tenant, or Bill to my pay-as-you-go billing plan.",
        "An overage option is selected for the workshop environment.",
        "No billing plan to choose: ask the Azure subscription owner to create a billing policy linked to the Azure subscription (Learn: Set up pay-as-you-go for Copilot Studio).",
      ],
      trainerCheck,
      [
        facts.creditsFromFirstBuild
          ? `Trainer: size the workshop with the ${CREDIT_ESTIMATOR.label}, then multiply the Preview estimate from row 4 by the messages each learner will send and by the number of learners.`
          : `Trainer: size the workshop with the ${CREDIT_ESTIMATOR.label}, then multiply its estimate for one learner's use of the published agent by the number of learners.`,
        "A number you can compare with the allocation. Learn gives no fixed credit rate for a message, so use the estimate you read, not a guess.",
        "The allocation is short: raise it, or drop the evaluation and workflow modules for this workshop.",
      ],
      [
        "Workshop day, after every long module: open the Environments tab again and look at the workshop environment. Preview and Evaluate show near-real-time estimates; the Monitor page can lag by a few hours.",
        "The credits left are more than the next module needs.",
        `"${UNAVAILABLE_MESSAGE}" or "${ENFORCEMENT_MESSAGE}" in the room: the environment is in overage. Ask the administrator to allocate more credits, or under Capacity overages choose Draw from the available capacity in my tenant, then wait up to 15 minutes for availability to refresh (Learn: usage limit and agent unavailable errors).`,
      ],
    ]),
    detectEarly: [
      { when: "One week before", what: "The administrator shows the allocation on the Environments tab." },
      { when: "One day before", what: facts.creditsFromFirstBuild ? "The test-account message in row 4 works and the estimate is read." : "The test-account message in row 4 gets a reply." },
      { when: "Thirty minutes before", what: "The capacity summary shows more than the workshop budget." },
    ],
    sources: [L.creditsCapacity, L.creditsEnforcement, L.creditsBilling, L.creditsDisplay, L.throttling, L.licensing],
  };
}

/** Walkthrough for research item 2: a learner cannot create or publish. */
export function publishWalkthrough(facts) {
  const L = READINESS_LEARN;
  const tenantRow = [
    "Administrator: confirm the tenant has tenant-level licensing: Copilot Studio Credits, a message pack, or pay-as-you-go billing (see the credits walkthrough).",
    "A test user who opens Copilot Studio sees the home page, not only a splash screen.",
    "Error code 7604 in the address means tenant-level licensing is missing (cause 4 on the Learn page).",
  ];
  const makerRow = [
    "Administrator: give each attendee the Environment Maker role in the workshop environment.",
    "The attendee can create an agent there.",
    "No create option: check the role, and check the attendee is working in the workshop environment (Learn: the Environment Maker role lets a user author agents).",
  ];
  const testRow = [
    "Trainer, with a non-admin attendee test account: create a blank agent in the workshop environment and publish it.",
    "Publish completes with no license error.",
    "Match the error text to the causes on the Learn page and fix that one.",
  ];
  const standardRows = [
    [
      "Administrator: in the Power Platform admin center, select Manage, then Tenant settings, then Copilot Studio authors. Select or create a Microsoft Entra security group and add every attendee.",
      "The setting is saved and every attendee is a member.",
      `Publishing fails with "${PUBLISH_ERROR}" even under pay-as-you-go (cause 1 on the Learn page).`,
    ],
    [
      "Administrator: in the Microsoft 365 admin center, expand Users, select Active users, select an attendee, select Manage product licenses, check Copilot Studio user license, and save. Use member accounts: Learn says guest users of the tenant cannot access Copilot Studio. Ask each attendee to sign out and in.",
      "The license shows on the user.",
      "Cause 2 on the Learn page: the account has no Copilot Studio per-user license.",
    ],
    [
      "Administrator: remove any Microsoft Copilot Studio viral trial license from attendee accounts. In Tenant settings, confirm Publish bots with AI features is enabled.",
      "No viral trial license, and the setting is on.",
      "Cause 3 on the Learn page: a viral trial license overrides the assigned user license.",
    ],
    tenantRow,
    makerRow,
    [
      `Tell attendees not to sign up for their own Copilot Studio trial for this workshop. An administrator can block self-service sign-up (Learn: ${L.blockSignups.label}).`,
      "No attendee holds a trial license.",
      "An attendee with a trial can test an agent but never publish it. Remove the viral trial license as in row 3.",
    ],
    testRow,
  ];
  const microsoftCopilotRows = [tenantRow, makerRow, testRow];
  return {
    id: "publish",
    title: "A learner cannot create or publish",
    intro: facts.standardLicensing
      ? "Copilot Studio can open to a splash screen with error 7604 in the address, or publishing can fail with a license message, or a learner on a free trial can test but never publish. The same message has four causes on the Standard harness, so work through the rows in order."
      : "On the Microsoft Copilot harness, the ability to create, edit, and publish agents depends on the Copilot Studio and environment permissions, and on credits in the environment. Learn describes the per-user license, authors group, and viral trial causes for the Standard harness, so they are not listed here.",
    steps: steps(facts.standardLicensing ? standardRows : microsoftCopilotRows),
    detectEarly: [
      { when: "One week before", what: "The test-account publish in the last row passes." },
      { when: "One day before", what: "Every attendee account is checked by name against the authors group and the license list." },
      { when: "Thirty minutes before", what: "The first pre-flight task is to publish a blank agent, so a learner finds out in the first five minutes." },
    ],
    sources: [L.publishError, L.authorsAccess, L.assignLicenses, L.trial, L.blockSignups, L.licensing],
  };
}

/**
 * The walkthroughs that apply to a lab.
 *
 * @param {object} input same as `describeReadiness`
 * @returns {object[]} `{ id, title, intro, steps, detectEarly, sources }` for each that applies
 */
export function readinessWalkthroughs(input = {}) {
  const facts = describeReadiness(input);
  const out = [];
  if (facts.hasAgentBuilder) out.push(agentBuilderLicensingWalkthrough());
  if (facts.hasCopilotStudio) {
    out.push(creditsWalkthrough(facts));
    if (facts.hasPublish || facts.standardLicensing) out.push(publishWalkthrough(facts));
    out.push(policyWalkthrough(facts, input));
    if (facts.hasCanary) out.push(knowledgeWalkthrough(facts, input));
  }
  if (facts.hasAgentBuilderCanary) out.push(agentBuilderKnowledgeWalkthrough(input));
  return out;
}

// ── Trainer checks and the credit budget (the facilitator guide prints these) ──

/** The one line the learner guide's licensing block says about Copilot Credits (empty when the lab needs none). */
export function learnerCreditsNote(input = {}) {
  const facts = describeReadiness(input);
  if (!facts.hasCopilotStudio) return "";
  const page = link(READINESS_LEARN.creditsBilling);
  if (facts.creditsFromFirstBuild) {
    return `**Copilot Credits.** On the Microsoft Copilot harness, creating, previewing, testing, and evaluating an agent spend Copilot Credits from the first build, so your administrator must have credits assigned to your environment. If you see "You need credits to continue", tell your trainer. See ${page}.`;
  }
  if (facts.hasPublish) {
    return `**Copilot Credits.** On the Standard harness, billing starts after you publish, so publishing and testing the published agent needs Copilot Credits or pay-as-you-go billing in your environment. See ${page}.`;
  }
  return "";
}

/** The canary lines for the SharePoint readiness block (empty when the lab has no canary module or no SharePoint site). */
export function canarySharepointSteps(input = {}) {
  const facts = describeReadiness(input);
  if (!input.sharepoint) return [];
  return [
    ...(facts.hasCanary ? canaryVerificationSteps({ sharepoint: true, canary: input.canary, canaryFile: input.canaryFile }) : []),
    ...(facts.hasAgentBuilderCanary ? agentBuilderCanaryVerificationSteps({ sharepoint: true, canary: input.canary, canaryFile: input.canaryFile }) : []),
  ];
}

/** Lines for the T-24h checklist. Plain text, no links, so every format reads them the same way. */
export function readinessT24Items(input = {}) {
  const facts = describeReadiness(input);
  const items = [];
  if (facts.hasAgentBuilder) {
    items.push(
      "Sign in with a non-admin attendee test account, select New agent in Microsoft 365 Copilot, describe a test agent, and add one sample file as knowledge. A license, billing-policy, or User access problem shows up here within minutes. If it fails, use the walkthrough in section 2.",
    );
  }
  if (facts.hasAgentBuilderCanary && !input.sharepoint) {
    items.push(...agentBuilderCanaryVerificationSteps({ sharepoint: false, canary: input.canary, canaryFile: input.canaryFile }));
  }
  if (!facts.hasCopilotStudio) return items;
  items.push(
    facts.creditsFromFirstBuild
      ? "Open Licensing, then Copilot Studio, in the Power Platform admin center (or ask the administrator to) and confirm the capacity summary shows Copilot Credits allocated to the workshop environment, and that the amount covers the Credit budget in section 1. Then send one Preview message with the attendee test account and note the credit estimate it shows."
      : "Open Licensing, then Copilot Studio, in the Power Platform admin center (or ask the administrator to) and confirm the capacity summary shows Copilot Credits or a pay-as-you-go plan for the workshop environment, because billing starts when learners publish.",
  );
  if (facts.hasPublish) {
    items.push(
      "Publish a blank agent with the attendee test account in the workshop environment. A license, permission, or tenant-licensing problem shows up here within minutes. If it fails, use the walkthrough in section 2 and match the error text to its cause.",
    );
  }
  items.push(...policyT24Items(facts, input));
  // A lab with no SharePoint site has no SharePoint readiness block, so the canary checks go on this list instead.
  if (facts.hasCanary && !input.sharepoint) items.push(...canaryVerificationSteps({ sharepoint: false, canary: input.canary, canaryFile: input.canaryFile }));
  return items;
}

const SPENDS = [
  [/evaluat/i, "Evaluation run"],
  [/workflow|\bflows?\b|trigger/i, "Workflow or flow run"],
  [/preview|\btest/i, "Preview and test"],
];

/**
 * The credit budget block: which modules spend credits and a blank to fill in from the rehearsal. No rates are stated.
 *
 * @returns {{ lead: string, rows: Array<{ label: string, spends: string }>, formula: string, estimator: object, sources: object[] }|null}
 */
export function creditBudget({ products = [], harnesses = [], modules = [] } = {}) {
  const facts = describeReadiness({ products, harnesses, modules });
  if (!facts.hasCopilotStudio) return null;
  const rows = [];
  for (const mod of modules) {
    const text = `${mod.id || ""} ${mod.name || mod.title || ""}`;
    const label = String(mod.label || mod.name || mod.title || "").trim();
    if (!label) continue;
    if (facts.creditsFromFirstBuild) {
      if (/(^|\b)mc-create-agent\b/.test(String(mod.id || ""))) {
        rows.push({ label, spends: "Creating the agent with natural language" });
        continue;
      }
      const hit = SPENDS.find(([re]) => re.test(text));
      if (hit) rows.push({ label, spends: hit[1] });
    } else if (isPublishModule(mod)) {
      rows.push({ label, spends: "Publish, then test the published agent" });
    }
  }
  const L = READINESS_LEARN;
  return {
    lead: facts.creditsFromFirstBuild
      ? "On the Microsoft Copilot harness, creating an automated solution with natural language, previewing and testing an agent, and generating and creating evaluations all spend Copilot Credits, from the first build. Learn gives no fixed amount per message, so read the estimate in Preview and Evaluate during your rehearsal and use it here."
      : "On the Standard harness, billing starts after publishing. Learn gives no fixed amount per message, so publish a test agent, read the estimate, and use it here.",
    rows,
    empty: "No module in this lab matches a credit-spending activity by name. Read the estimate in Preview after each module you rehearse and add it to the total.",
    formula: "Credits to allocate = learners x credits one learner uses across the modules above (from your rehearsal). Add a margin for retries.",
    estimator: CREDIT_ESTIMATOR,
    sources: [L.creditsBilling, L.creditsDisplay, L.creditsCapacity],
  };
}

// ── Rendering shared by Markdown and HTML ───────────────────────────────────

const cell = (text) => String(text ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();

/**
 * One walkthrough as Markdown lines: a heading, a short intro, a table (step, do this, expect, if it does not match),
 * the early-detection schedule, and the Learn pages.
 */
export function walkthroughMarkdown(walkthrough, { headingLevel = 3, audience = "admin" } = {}) {
  const h = "#".repeat(headingLevel);
  const lines = [`${h} Walkthrough: ${walkthrough.title}`, "", walkthrough.intro, ""];
  lines.push("| Row | Do this | Expect | If it does not match |", "| --- | --- | --- | --- |");
  for (const step of walkthrough.steps) lines.push(`| ${step.n} | ${cell(step.doThis)} | ${cell(step.expect)} | ${cell(step.ifNot)} |`);
  lines.push("", "**Detect it early.** " + walkthrough.detectEarly.map((d) => `${d.when}: ${d.what}`).join(" "), "");
  const sources = [...walkthrough.sources];
  if (audience === "facilitator" && walkthrough.id === "credits") sources.push(CREDIT_ESTIMATOR);
  lines.push(`**Read on Microsoft Learn (${walkthrough.confirmedOn || READINESS_CONFIRMED_ON}):** ${sources.map(link).join("; ")}.`, "");
  return lines;
}

/** The credit budget as Markdown lines (a table to fill in during the rehearsal). */
export function creditBudgetMarkdown(budget, { headingLevel = 3 } = {}) {
  if (!budget) return [];
  const h = "#".repeat(headingLevel);
  const lines = [`${h} Credit budget`, "", budget.lead, ""];
  if (budget.rows.length) {
    lines.push("| Module | What spends credits | Credits per learner (from your rehearsal) |", "| --- | --- | --- |");
    for (const row of budget.rows) lines.push(`| ${cell(row.label)} | ${cell(row.spends)} |  |`);
    lines.push("");
  } else {
    lines.push(budget.empty, "");
  }
  lines.push(
    `- **Learners:** ______`,
    `- ${budget.formula}`,
    `- **Estimate it:** ${link(budget.estimator)} (named on the Learn billing overview page).`,
    `- **Read on Microsoft Learn (${READINESS_CONFIRMED_ON}):** ${budget.sources.map(link).join("; ")}.`,
    "",
  );
  return lines;
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

function sourcesHtml(sources) {
  return sources.map((s) => `<a href="${escHtml(s.url)}" rel="noopener noreferrer" target="_blank">${escHtml(s.label)}</a>`).join("; ");
}

/** One walkthrough as an HTML fragment (headings, a table, and a list of Learn pages). Every string is escaped. */
export function walkthroughHtml(walkthrough, { audience = "admin", headingTag = "h3" } = {}) {
  const sources = [...walkthrough.sources];
  if (audience === "facilitator" && walkthrough.id === "credits") sources.push(CREDIT_ESTIMATOR);
  return `<${headingTag}>Walkthrough: ${escHtml(walkthrough.title)}</${headingTag}>
<p>${escHtml(walkthrough.intro)}</p>
<table class="walkthrough">
<thead><tr><th scope="col">Row</th><th scope="col">Do this</th><th scope="col">Expect</th><th scope="col">If it does not match</th></tr></thead>
<tbody>
${walkthrough.steps.map((s) => `<tr><td>${s.n}</td><td>${escHtml(s.doThis)}</td><td>${escHtml(s.expect)}</td><td>${escHtml(s.ifNot)}</td></tr>`).join("\n")}
</tbody></table>
<p><strong>Detect it early.</strong> ${escHtml(walkthrough.detectEarly.map((d) => `${d.when}: ${d.what}`).join(" "))}</p>
<p><strong>Read on Microsoft Learn (${walkthrough.confirmedOn || READINESS_CONFIRMED_ON}):</strong> ${sourcesHtml(sources)}.</p>`;
}

/** The credit budget as an HTML fragment. */
export function creditBudgetHtml(budget, { headingTag = "h3" } = {}) {
  if (!budget) return "";
  const table = budget.rows.length
    ? `<table>
<thead><tr><th scope="col">Module</th><th scope="col">What spends credits</th><th scope="col">Credits per learner (from your rehearsal)</th></tr></thead>
<tbody>
${budget.rows.map((r) => `<tr><td>${escHtml(r.label)}</td><td>${escHtml(r.spends)}</td><td></td></tr>`).join("\n")}
</tbody></table>`
    : `<p>${escHtml(budget.empty)}</p>`;
  return `<${headingTag}>Credit budget</${headingTag}>
<p>${escHtml(budget.lead)}</p>
${table}
<ul>
<li><strong>Learners:</strong> ______</li>
<li>${escHtml(budget.formula)}</li>
<li><strong>Estimate it:</strong> ${sourcesHtml([budget.estimator])} (named on the Learn billing overview page).</li>
<li><strong>Read on Microsoft Learn (${READINESS_CONFIRMED_ON}):</strong> ${sourcesHtml(budget.sources)}.</li>
</ul>`;
}
