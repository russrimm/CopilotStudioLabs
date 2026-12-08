/**
 * Training readiness for knowledge (docs/training-readiness-top-10.md, item 4): a knowledge source says Ready but the
 * agent answers nothing. Indexing and permission trimming fail silently, so the fix is a canary: a short sample file
 * whose one unique phrase appears nowhere else, a question only that file can answer, and a checklist for when the
 * agent does not return it.
 *
 * Self-contained on purpose (no imports): `module-samples.js` writes the file, `readiness-content.js` aggregates the
 * walkthrough and the administrator items, and the facilitator guide prints the checks. Every claim was read on
 * Microsoft Learn on 2026-12-07 (the page is named beside it):
 *   - SharePoint knowledge sources don't return results in Copilot Studio (troubleshoot/power-platform/copilot-studio/
 *     knowledge/sharepoint-no-response): the "I'm not sure how to help with that" message; only the top three search
 *     results are used; recently uploaded files may not be indexed yet; verify with a unique keyword in the SharePoint
 *     search bar; wait, or a site administrator can re-index (Site Information, View all site settings, Search and offline
 *     availability, Re-index site); a user without read permission gets no results and no error; a file with an encrypting
 *     sensitivity label, Double Key Encryption, or a password can show Ready and still return nothing; Restricted SharePoint
 *     Search blocks SharePoint knowledge unless the site is on its allowed list; 7 MB per file without a Microsoft 365
 *     Copilot license in the same tenant and 200 MB with one; lists need Dataverse search, and more than 35,000 rows degrade
 *     results; filters under Edit, Advanced settings can exclude content.
 *   - Upload files as a knowledge source (microsoft-copilot-studio/knowledge-add-file-upload): text and Markdown files are
 *     supported, no encrypted files, files up to 512 MB, Dataverse search is required.
 *   - Test your agent's knowledge sources (microsoft-copilot-studio/knowledge-test): Ready, In progress (file upload and
 *     Dataverse sources), Unknown, Error.
 *   - Add knowledge sources to an agent, Microsoft Copilot harness (microsoft-copilot-studio/agents-experience/
 *     knowledge-add-existing-copilot): same source categories, file upload always available, a source blocked by the
 *     "Knowledge sources for agents" setting shows disabled with a cross icon, test in Preview.
 * Not confirmed on Learn, so not stated: how long indexing takes (Learn says only that it depends and may not be done).
 */

export const CANARY_LEARN = Object.freeze({
  sharepointNoResponse: {
    label: "SharePoint knowledge sources don't return results in Copilot Studio",
    url: "https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/knowledge/sharepoint-no-response",
  },
  fileUpload: {
    label: "Upload files as a knowledge source",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-file-upload",
  },
  knowledgeTest: {
    label: "Test your agent's knowledge sources",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/knowledge-test",
  },
  addKnowledgeMicrosoftCopilot: {
    label: "Add knowledge sources to an agent (Microsoft Copilot)",
    url: "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/knowledge-add-existing-copilot",
  },
});

/** Copilot Studio modules where learners add a file, a library, or a SharePoint site as knowledge. */
const CANARY_MODULE_IDS = new Set(["knowledge-sharepoint", "knowledge-files-web", "knowledge-tuning", "mc-knowledge"]);

export function isCanaryModule(mod = {}) {
  return CANARY_MODULE_IDS.has(String(typeof mod === "string" ? mod : mod.id || ""));
}

/** Description prefix that marks the canary file in a module's sample-files list. */
export const CANARY_DESCRIPTION_PREFIX = "Knowledge canary:";

const ADJECTIVES = ["Amber", "Cobalt", "Juniper", "Saffron", "Indigo", "Willow", "Granite", "Ember", "Teal", "Sorrel", "Quartz", "Maple"];
const NOUNS = ["Heron", "Lantern", "Compass", "Anchor", "Orchard", "Harbor", "Meadow", "Falcon", "Cedar", "Ridge", "Marlin", "Thistle"];

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The canary for a lab: the same phrase every time for the same lab, so the sample file and the guides agree, and a
 * different phrase for a different lab. It is derived from the lab's id only, never from its title or customer name.
 *
 * @param {object} [manifest] the lab's manifest (`slug` or `labId`)
 * @returns {{ phrase: string, question: string, filenameSuffix: string, description: string, content: string }}
 */
export function canaryForLab(manifest = {}) {
  const key = String(manifest?.slug || manifest?.labId || "workshop");
  const hash = fnv1a(`canary:${key}`);
  const phrase = `${ADJECTIVES[hash % ADJECTIVES.length]} ${NOUNS[Math.floor(hash / 16) % NOUNS.length]} ${String(1000 + (Math.floor(hash / 256) % 9000))}`;
  const question = "What is the workshop verification code?";
  return {
    phrase,
    question,
    filenameSuffix: "knowledge-canary.md",
    description: `${CANARY_DESCRIPTION_PREFIX} upload it with the other sample documents, wait until the knowledge source is ready, then ask "${question}". The answer must contain "${phrase}" and cite this file; no other file holds it. Delete it after the workshop.`,
    content: [
      "# Workshop verification sheet",
      "",
      "Internal non-production training sample. This file exists only to prove that knowledge retrieval works before the workshop.",
      "",
      "## Verification code",
      "",
      `The workshop verification code is **${phrase}**.`,
      "",
      `Anyone who asks "${question}" should get that exact phrase back, with this file as the citation.`,
      "",
      "## Notes",
      "",
      "- The code appears in no other file of the workshop. If an agent returns it, the agent read this file.",
      "- If the agent answers that it is not sure how to help, retrieval is not working yet: see the Knowledge canary walkthrough in the facilitator guide.",
      "- Delete this file when the workshop is over.",
      "",
    ].join("\n"),
  };
}

const link = (ref) => `[${ref.label}](${ref.url})`;

// ── Administrator items ─────────────────────────────────────────────────────

/**
 * @param {object} input
 * @param {object} input.facts what `describeReadiness` returned (`canaryModules`)
 * @param {object[]} [input.sharepointModules] the lab's modules that use a SharePoint site
 * @param {object[]} [input.modules] every module, with the catalog's `validation` lines when known
 * @returns {Array<{ group: "environment"|"tenant", entry: object, mods: object[] }>}
 */
export function canaryAdminItems({ facts, sharepointModules = [], modules = [] }) {
  const mods = facts?.canaryModules || [];
  if (!mods.length) return [];
  const out = [
    {
      group: "environment",
      mods,
      entry: {
        id: "dataverse-search-for-knowledge",
        title: "Dataverse Search Is On for the Workshop Environment",
        adminPath: "",
        status: "Required",
        details:
          "Turn on Dataverse search in the workshop environment. Copilot Studio agents need it to use uploaded files and SharePoint lists as knowledge, and without it those sources cannot be queried.",
      },
    },
    {
      group: "environment",
      mods,
      entry: {
        id: "knowledge-sample-files-unprotected",
        title: "Sample Documents Are Unprotected, Small Enough, and Include the Verification File",
        adminPath: "",
        status: "Required",
        details:
          "Put the workshop's sample documents, including the verification file, where attendees can reach them. Use files with no encrypting sensitivity label, Double Key Encryption, or password: such a file can show Ready and still return nothing. For SharePoint, keep each file under 7 MB unless a Microsoft 365 Copilot license is in the same tenant as the agent (the limit is then 200 MB).",
      },
    },
  ];
  if (sharepointModules.length) {
    out.push({
      group: "tenant",
      mods: sharepointModules,
      entry: {
        id: "restricted-sharepoint-search-off",
        title: "Restricted SharePoint Search Is Off, or the Workshop Site Is on Its Allowed List",
        adminPath: "",
        status: "Required",
        details:
          "Restricted SharePoint Search must be off for the tenant, or the workshop site must be on its allowed list. When it is on, using SharePoint as a knowledge source is blocked and no results are returned, whatever else is configured.",
      },
    });
    const needsSecondAccount = modules.some((m) => (Array.isArray(m.validation) ? m.validation : []).some((v) => /without access/i.test(String(v))));
    if (needsSecondAccount) {
      out.push({
        group: "environment",
        mods: sharepointModules,
        entry: {
          id: "attendee-test-account-without-site-access",
          title: "A Second Attendee Test Account Without Access to the SharePoint Site",
          adminPath: "",
          status: "Required",
          details:
            "Create a second test account that is not a member of the workshop SharePoint site and has no access to its files. One of the lab's checks asks what an agent returns to a user without access, and only a second account can show it.",
        },
      });
    }
  }
  return out;
}

/** The customer-facing wording, keyed by the same ids (`readiness-content.js` merges it into the rest). */
export function canaryAdminCopy() {
  const L = CANARY_LEARN;
  return {
    "dataverse-search-for-knowledge": {
      section: "environment",
      role: "power-platform-admin",
      order: 13.5,
      title: "Dataverse search is on for the workshop environment",
      text: "Turn on Dataverse search in the workshop environment so agents can use uploaded files and SharePoint lists as knowledge.",
      check: `Ask an attendee test account to add a small file as knowledge to a test agent. If the file cannot be added, ask the administrator to turn on Dataverse search (${link(L.fileUpload)}). A SharePoint list needs it too (${link(L.sharepointNoResponse)}).`,
      why: "Without Dataverse search, uploaded files and SharePoint lists cannot be queried, so the agent returns nothing.",
      learn: L.fileUpload,
    },
    "knowledge-sample-files-unprotected": {
      section: "data",
      role: "content-owner",
      order: 11,
      title: "Sample documents are unprotected, small enough, and include the verification file",
      text: "Put the sample documents, including the verification file, where attendees can reach them. Use files with no encrypting sensitivity label, Double Key Encryption, or password. For SharePoint, keep each file under 7 MB unless a Microsoft 365 Copilot license is in the same tenant (the limit is then 200 MB).",
      check: `Open each file directly. A password prompt or an encrypting sensitivity label means the agent cannot read it, even when the knowledge source shows Ready (${link(L.sharepointNoResponse)}). Upload the verification file and search for its code in the SharePoint search bar: the file appears once it is indexed.`,
      why: "A protected or oversized file can show Ready and still return nothing, and a file uploaded just before the workshop may not be indexed yet.",
      learn: L.sharepointNoResponse,
    },
    "restricted-sharepoint-search-off": {
      section: "tenant",
      role: "sharepoint-admin",
      order: 14.5,
      title: "Restricted SharePoint Search is off, or the workshop site is on its allowed list",
      text: "Confirm Restricted SharePoint Search is not turned on for the tenant, or add the workshop site to its allowed list.",
      check: `If Restricted SharePoint Search is on, SharePoint knowledge returns nothing for any agent until the site is on the allowed list (${link(L.sharepointNoResponse)}). Ask a test account to add the site as knowledge and ask the verification question.`,
      why: "When it is on, SharePoint as a knowledge source is blocked and no results are returned, whatever else is configured.",
      learn: L.sharepointNoResponse,
    },
    "attendee-test-account-without-site-access": {
      section: "data",
      role: "workshop-host",
      order: 12,
      title: "A second attendee test account without access to the SharePoint site",
      text: "Create a test account that is not a member of the workshop SharePoint site and has no access to its files.",
      check: `Sign in as that account and open the site: it should be refused. A user without permission gets no results and no error from the agent, so the account shows the security check working (${link(L.sharepointNoResponse)}).`,
      why: "One of the lab's checks asks what an agent returns to a user without access. Only a second account can show it.",
      learn: L.sharepointNoResponse,
    },
  };
}

// ── Walkthrough ─────────────────────────────────────────────────────────────

/**
 * Research item 4: a knowledge source says Ready but the agent answers nothing.
 *
 * @param {object} facts what `describeReadiness` returned
 * @param {object} input
 * @param {boolean} [input.sharepoint] the lab uses a SharePoint site
 * @param {{ phrase: string, question: string }} [input.canary] from `canaryForLab`
 * @param {string} [input.canaryFile] the canary file's name when the guide knows it
 */
export function knowledgeWalkthrough(facts, { sharepoint = false, canary = canaryForLab(), canaryFile = "" } = {}) {
  const L = CANARY_LEARN;
  const file = canaryFile ? `the verification file (${canaryFile})` : "the verification file";
  const rows = [];
  if (sharepoint) {
    rows.push([
      "SharePoint administrator, at least 24 hours before class: confirm Restricted SharePoint Search is not turned on for the tenant, or that the workshop site is on its allowed list.",
      "It is off, or the site is listed.",
      "SharePoint knowledge returns nothing at all until this is fixed, whatever else is configured (Learn: SharePoint knowledge sources don't return results).",
    ]);
  }
  rows.push([
    sharepoint
      ? `Content owner: put the sample documents, including ${file}, in the workshop library. Use files with no encrypting sensitivity label, Double Key Encryption, or password, and keep each file under 7 MB unless a Microsoft 365 Copilot license is in the same tenant as the agent (the limit is then 200 MB).`
      : `Content owner: keep the sample documents, including ${file}, ready to upload to the agent. Use files with no encrypting sensitivity label or password. Learn says an uploaded file can be up to 512 MB, and text and Markdown files are supported.`,
    "Each file opens normally, with no password prompt.",
    "Replace a protected file with an unprotected copy, or shrink an oversized one. A protected file can show Ready and still return nothing.",
  ]);
  if (sharepoint) {
    rows.push([
      `In the SharePoint search bar, search for the code "${canary.phrase}".`,
      "The verification file appears in the results.",
      "Indexing is not finished, or the file was uploaded very recently. Wait for the automated indexing cycle. For something urgent, a site administrator can re-index the site: Site Information, View all site settings, Search and offline availability, Re-index site.",
    ]);
  }
  rows.push([
    `Trainer, with a non-admin attendee test account: add the knowledge to a test agent, wait until the source is ready (on the Standard harness the Knowledge page shows Ready; on the Microsoft Copilot harness test in Preview), and ask: "${canary.question}"`,
    `The answer contains "${canary.phrase}" and cites the verification file.`,
    "Work through the causes on the Learn page in order: the account's permission on the site and file (no permission means no results and no error), protected files, then filters on the source (Knowledge page, Edit, Advanced settings). If the source is disabled with a cross icon in the Add knowledge panel, the Knowledge sources for agents setting blocks it: ask the administrator. Learn says the agent uses only the top three search results, so a very general question can miss the file; use the question above.",
  ]);
  if (sharepoint) {
    rows.push([
      "Trainer, with a second account that has no access to the site: ask the same question.",
      "No content from the site, and no error.",
      "If it answers, the site is shared more widely than the lab's security check assumes. Fix the site permissions, or do that check as a demonstration from your own screen.",
    ]);
  }
  rows.push([
    "Administrator: confirm Dataverse search is on in the workshop environment, and, if the workshop uses a SharePoint list as knowledge, that the list has fewer than 35,000 rows.",
    "Dataverse search is on.",
    "Uploaded files and SharePoint lists cannot be queried until it is on, and a list over 35,000 rows can degrade results (Learn: SharePoint knowledge sources don't return results).",
  ]);
  rows.push([
    `Plan B for the day: keep ${file} and the other sample documents ready to upload directly to the agent (Add knowledge, then upload).`,
    "The upload shows In progress, then Ready.",
    "Do not start the knowledge module until the source is ready. A file with a sensitivity label that encrypts it, or a password, is not supported for upload.",
  ]);
  return {
    id: "knowledge",
    title: "A knowledge source says Ready but the agent answers nothing",
    intro:
      "Indexing and permission trimming fail silently: a source can show Ready while the agent answers \"I'm not sure how to help with that. Can you try rephrasing?\" The canary is one sentence that exists only in the verification file. Ask for it after the knowledge is added, with a learner-like account, at least 24 hours before class and again 30 minutes before.",
    steps: rows.map(([doThis, expect, ifNot], i) => ({ n: i + 1, doThis, expect, ifNot })),
    detectEarly: [
      { when: "One week before", what: sharepoint ? "The site exists and the search for the code finds the file." : "The sample files are ready and the code is known." },
      { when: "One day before", what: "The attendee test account answers the verification question." },
      { when: "Thirty minutes before", what: "Ask the verification question once more." },
    ],
    sources: [L.sharepointNoResponse, L.fileUpload, L.knowledgeTest, L.addKnowledgeMicrosoftCopilot],
  };
}

// ── Trainer checks ──────────────────────────────────────────────────────────

/**
 * The lines the facilitator guide adds to its SharePoint readiness checks (or its T-24h checklist when the lab uses no
 * SharePoint site). Plain text, no links.
 */
export function canaryVerificationSteps({ sharepoint = false, canary = canaryForLab(), canaryFile = "" } = {}) {
  const file = canaryFile ? ` (${canaryFile})` : "";
  const steps = [];
  if (sharepoint) {
    steps.push(
      "Confirm with the SharePoint administrator that Restricted SharePoint Search is not turned on, or that the workshop site is on its allowed list. When it is on, SharePoint knowledge returns nothing for every attendee.",
      "Check every sample document before you upload it: no encrypting sensitivity label, no Double Key Encryption, no password (such a file can show Ready and still return nothing), and under 7 MB unless a Microsoft 365 Copilot license is in the same tenant as the agent.",
      `Upload the sample documents, including the verification file${file}, and search for the code "${canary.phrase}" in the SharePoint search bar. If the file does not appear, indexing is not finished: wait, or ask a site administrator to re-index the site.`,
      "Make sure each attendee test account has at least read permission on the site and its files. A user without permission gets no results and no error.",
    );
  }
  steps.push(
    `Knowledge canary: with the attendee test account, add the knowledge to a test agent, wait until it is ready, and ask "${canary.question}" The answer must contain "${canary.phrase}" and cite the verification file${file}. If it does not, use the knowledge walkthrough in section 2.`,
    `Plan B: keep the verification file${file} and the same sample documents ready to upload directly to the agent, and do not start the knowledge module until the source is ready.`,
  );
  return steps;
}
