/**
 * The "Readiness sheet": one sheet per lab where the trainer or the administrator marks each checklist item PASS, FIX,
 * or NOT RUN before the workshop, with where to look, what PASS looks like, what to do when it does not, and a date.
 * It totals into GO or NO-GO (layer 0 of the class readiness check, docs/class-readiness.md).
 *
 * It reads the same model as the Prerequisites checklist (`buildPrerequisitesChecklist`), so it never disagrees with it:
 * every item the checklist asks an administrator, the content owner, or an attendee to do is a row here. The hints below
 * say what PASS looks like and what to do for the items this builder knows well; any other item gets a plain default, and
 * its own text is the fix.
 *
 * Nothing leaves the browser: the web page has no form, no network call, and a Content Security Policy that forbids both.
 * Pure and dependency-free apart from sibling lab-builder modules, so the offline CLI can use it.
 */

import { buildPrerequisitesChecklist, checklistPlainText } from "./prereq-checklist.js";
import { READINESS_CONFIRMED_ON } from "./readiness-content.js";
import { AGENT_BUILDER_PRODUCT } from "./agent-builder-readiness.js";

export const READINESS_SHEET_SCHEMA_VERSION = 1;
export const READINESS_SHEET_TITLE = "Readiness sheet";
export const READINESS_SHEET_BANNER = "Check every item before the workshop. Mark PASS, FIX, or NOT RUN.";
export const READINESS_STATES = Object.freeze(["pass", "fix", "notrun"]);
export const READINESS_STATE_LABELS = Object.freeze({ pass: "PASS", fix: "FIX", notrun: "NOT RUN" });

/** The command that runs the local checks (layer 1) on a computer like a learner's. */
export const LOCAL_CHECK_COMMAND = "node tools/lab-builder/class-readiness.mjs";
/** The command that reads the tenant (layer 2). It needs a delegated Graph token in GRAPH_ACCESS_TOKEN. */
export const TENANT_CHECK_COMMAND = "node tools/lab-builder/tenant-readiness.mjs --user <attendee test account>";

/**
 * GO or NO-GO from the marks. An item that applies only in some organizations ("optional") may stay NOT RUN; every other
 * item must be PASS, and nothing may be FIX. This function is also written into the web page's script (its source text is
 * embedded), so the page and the tests run the same code. It must stay self-contained.
 *
 * @param {Array<{ state: "pass"|"fix"|"notrun", optional?: boolean }>} rows
 */
export function readinessVerdict(rows) {
  var pass = 0;
  var fix = 0;
  var notRun = 0;
  var blocking = 0;
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    if (row.state === "pass") pass += 1;
    else if (row.state === "fix") fix += 1;
    else notRun += 1;
    if (row.state === "fix" || (row.state !== "pass" && !row.optional)) blocking += 1;
  }
  var total = rows.length;
  var go = total > 0 && blocking === 0;
  var summary;
  if (go) summary = "GO: every item that applies is PASS.";
  else {
    var parts = [];
    if (fix) parts.push(fix + " to fix");
    if (notRun) parts.push(notRun + " not run");
    summary = "NO-GO: " + (parts.length ? parts.join(", ") : "nothing marked yet") + ".";
  }
  return { pass: pass, fix: fix, notRun: notRun, total: total, blocking: blocking, go: go, summary: summary };
}

// ── What PASS looks like and what to do, for the items this builder knows ───

/** `pass` and `fix` by administrator item id. `where` replaces the item's own location when the item has none. */
const HINTS = {
  "copilot-credits-class-environment": {
    pass: "The workshop environment shows credits allocated and is within capacity, and a test account gets a reply in Preview.",
    fix: "Allocate credits with Manage Capacity, or choose an overage option. See the credits walkthrough in the Administrator setup guide.",
  },
  "copilot-studio-tenant-licensing": {
    pass: "A test user opens Copilot Studio and sees the home page, not only a splash screen.",
    fix: "Set up Copilot Studio Credits, a message pack, or pay-as-you-go billing. Error code 7604 in the address means it is missing.",
  },
  "copilot-studio-authors-group": {
    pass: "Every attendee is a member of the group assigned to the Copilot Studio authors setting.",
    fix: "Add the missing attendees to the group, then ask them to sign out and in.",
  },
  "publish-bots-with-ai-features": {
    pass: "The tenant setting is on.",
    fix: "Turn on Publish bots with AI features under Tenant settings.",
  },
  "no-copilot-studio-viral-trial": {
    pass: "No attendee account has the Copilot Studio viral trial license.",
    fix: "Remove the viral trial license under Manage product licenses for each affected account.",
  },
  "conditional-access-copilot-studio": {
    pass: "An attendee test account chats with an agent from a device and network like the workshop's.",
    fix: "Find the blocking policy in the Microsoft Entra sign-in logs (Application contains Copilot Studio, Conditional Access Failure) and change its scope.",
  },
  "attendee-policy-probe": {
    pass: "Every tool, connector, and channel the workshop uses works for an attendee test account.",
    fix: "Send each blocked name to the administrator. Make the change at least 24 hours before the workshop.",
  },
  "m365-copilot-and-teams-sideloading": {
    pass: "Upload custom apps is on, the change is more than 24 hours old, and an agent installs in Teams for a test account.",
    fix: "Correct the setting, note the time, and check again after a few hours. Do not change policies on the workshop day.",
  },
  "dlp-business-group-alignment": {
    pass: "The workshop connectors are in one data group in every policy for the environment, and none is blocked.",
    fix: "Move the workshop connectors into the same group in each data policy.",
  },
  "dataverse-database-and-storage": {
    pass: "The environment has a Dataverse database and at least 1 GB of free storage.",
    fix: "Free storage or add capacity for the environment.",
  },
  "alm-and-security-roles": {
    pass: "An attendee test account can create an agent in the workshop environment.",
    fix: "Give each attendee the Environment Maker role in the workshop environment.",
  },
  "restricted-sharepoint-search-off": {
    pass: "Restricted SharePoint Search is off, or the workshop site is on its allowed list.",
    fix: "Turn it off for the tenant, or add the workshop site to the allowed list.",
  },
  "knowledge-sample-files-unprotected": {
    pass: "The sample files open without a password, and a search for the verification file's code finds it.",
    fix: "Replace protected or oversized files, then wait for indexing or ask a site administrator to re-index the site.",
  },
  "dataverse-search-for-knowledge": {
    pass: "A test account can add a small file as knowledge to an agent.",
    fix: "Ask the administrator to turn on Dataverse search in the workshop environment.",
  },
  "attendee-test-account-without-site-access": {
    pass: "The second account is refused by the site and gets no content from the agent.",
    fix: "Create the account, or correct the site's permissions.",
  },
  "agent-builder-agent-access": {
    pass: "An attendee test account can open New agent in Microsoft 365 Copilot, and User access includes the attendees.",
    fix: "Add the attendees to User access under Agents, Settings, then ask them to sign out and in.",
  },
  "agent-builder-service-address": {
    pass: "From a network like the workshop's, a test agent described in Agent Builder fills in its Configure tab.",
    fix: "Ask the network team to allow *.api.powerplatform.com over HTTPS.",
  },
  "agent-builder-payg-billing": {
    pass: "An attendee test account creates an agent, adds a SharePoint file as knowledge, and gets an answer from it.",
    fix: "Connect the billing policy to the SharePoint agents service, and add the attendee to the policy's security group.",
  },
  "agent-builder-org-sharing": {
    pass: "The Org-wide sharing for chat access toggle behaves the way the lab expects for an attendee test account.",
    fix: "Change the Sharing setting under Agents, Settings, or tell attendees to use the direct-sharing steps only.",
  },
  "agent-builder-web-search-policy": {
    pass: "A public website added as knowledge returns an answer for an attendee test account.",
    fix: "Leave the Allow web search in Copilot policy unset or enabled, or skip the public website step.",
  },
  "agent-builder-sample-files": {
    pass: "Every sample file is a Word, PowerPoint, PDF, text, or Excel file that opens without a password.",
    fix: "Replace Markdown, CSV, and protected files with supported, unprotected copies.",
  },
  "agent-builder-restricted-sharepoint-search": {
    pass: "Restricted SharePoint Search is off, or the workshop site is on its allowed list.",
    fix: "Turn it off for the tenant, or add the workshop site to the allowed list.",
  },
  "agent-builder-second-account": {
    pass: "The second account is refused by the site and gets no content from the agent.",
    fix: "Create the account, or correct the site's permissions.",
  },
};

const SECTION_PASS = {
  licenses: "The license or capacity shows in the admin center, and a test account can use the product.",
  tenant: "The setting is on, and a test account sees its effect.",
  environment: "The setting is in place in the workshop environment, checked with a test account.",
  connectors: "A test account can use the connector in the workshop environment.",
  data: "The content is in place and opens with a test account.",
  attendees: "Each attendee account meets this before the workshop.",
  network: "The address answers from a network like the workshop's (the local check below tests it).",
};

/** A short name for an item that has no title of its own: the first clause of its text. */
function shortName(text, max = 90) {
  const clean = checklistPlainText(String(text || "")).replace(/\s+/g, " ").trim();
  const sentence = clean.match(/^.+?[.!?](?=\s|$)/)?.[0] || clean;
  const body = sentence.replace(/[.!?]+$/, "");
  if (body.length <= max) return body;
  const cut = body.slice(0, max - 1);
  const wordEnd = cut.lastIndexOf(" ");
  return `${(wordEnd > max * 0.6 ? cut.slice(0, wordEnd) : cut).trim()}\u2026`;
}

/** The base name of the downloaded file: "<Lab title> - Readiness sheet". */
export function readinessSheetBaseName(title) {
  const clean = String(title || "Workshop").replace(/[<>:"/\\|?*\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/g, "");
  const capped = (clean.length > 80 ? clean.slice(0, 80).trim() : clean) || "Workshop";
  return `${capped} - ${READINESS_SHEET_TITLE}`;
}

/**
 * @param {object} input the same input as `buildPrerequisitesChecklist`
 * @returns {object} the sheet model: sections of rows, plus the cover, the rule for GO, and the local-check row
 */
export function buildReadinessSheet(input = {}) {
  const checklist = buildPrerequisitesChecklist(input);
  const sections = [];
  let n = 0;
  for (const section of checklist.sections) {
    if (section.id === "knowledge") continue;
    const rows = [];
    for (const item of section.items) {
      n += 1;
      const hint = HINTS[item.adminId] || {};
      const title = item.title || shortName(item.text);
      rows.push({
        n,
        adminId: item.adminId || "",
        title,
        who: item.roleLabel,
        where: item.where || `Ask: ${item.roleLabel}`,
        pass: hint.pass || SECTION_PASS[section.id] || "Done as written, and confirmed by the person who owns it.",
        fix: hint.fix || (item.text && item.text !== title ? item.text : `Do what this item says: ${title}.`),
        optional: Boolean(item.condition),
        condition: item.condition || "",
        learn: item.learn || null,
      });
    }
    if (rows.length) sections.push({ id: section.id, title: section.title, rows });
  }
  // The local checks (layer 1) run on a learner-like computer, so they are a row of their own.
  n += 1;
  const local = {
    n,
    adminId: "local-readiness-check",
    title: "Run the local check on a computer like a learner's",
    who: "Workshop host",
    where: `Run: ${LOCAL_CHECK_COMMAND}`,
    pass: "Every line prints PASS: the browser is current, the sign-in and service addresses answer, and a WebSocket connects.",
    fix: "Do what each FIX line says. The output names the Microsoft Learn page for each check.",
    optional: false,
    condition: "",
    learn: null,
  };
  sections.push({ id: "local", title: "Check from a learner's computer", rows: [local] });
  // The tenant checks (layer 2) read only what Learn confirms: the Copilot Studio user license, the viral trial, and the authors group.
  // A lab that is only about Agent Builder has nothing for them to read, so the row is left out there.
  const labProducts = Array.isArray(input.manifest?.products) && input.manifest.products.length ? input.manifest.products : input.manifest?.product ? [input.manifest.product] : [];
  if (!(labProducts.length && labProducts.every((id) => id === AGENT_BUILDER_PRODUCT))) {
    n += 1;
    const tenant = {
      n,
      adminId: "tenant-readiness-check",
      title: "Run the tenant check for an attendee test account",
      who: "Administrator",
      where: `Run: ${TENANT_CHECK_COMMAND}`,
      pass: "The license line prints PASS (a Copilot Studio user license and no viral trial) and, if attendees rely on pay-as-you-go billing, the authors-group line prints PASS.",
      fix: "Do what each FIX line says. Every NOT RUN line in its output is a row of this sheet to check by hand.",
      optional: true,
      condition: "Only if you can get a Microsoft Graph access token with the permissions the tool names",
      learn: null,
    };
    sections.push({ id: "tenant", title: "Check the tenant by script (optional)", rows: [tenant] });
  }

  const itemCount = n;
  const optionalCount = sections.reduce((sum, s) => sum + s.rows.filter((r) => r.optional).length, 0);
  const brand = input.brand && typeof input.brand === "object" ? input.brand : {};
  return {
    schemaVersion: READINESS_SHEET_SCHEMA_VERSION,
    documentTitle: READINESS_SHEET_TITLE,
    banner: READINESS_SHEET_BANNER,
    title: checklist.title,
    products: checklist.products,
    audience: checklist.audience,
    dateText: checklist.dateText,
    customerName: checklist.customerName,
    summary: `${itemCount} item${itemCount === 1 ? "" : "s"} to check before the workshop "${checklist.title}". Mark each PASS, FIX, or NOT RUN, with the date you checked it. GO means every item that applies is PASS.`,
    howToUse: [
      "Open the items in order, or give each person their own part: the Who column says who owns each item.",
      "Mark PASS only after you have seen it work with an attendee test account, not your own administrator account.",
      "An item marked \"Only if\" applies to some organizations. It may stay NOT RUN when it does not apply to you.",
      "GO means every item that applies is PASS and none is FIX. Anything else is NO-GO until it is fixed and checked again.",
      "In the web page, nothing you enter leaves your browser. Print it or save it as a PDF to keep your marks.",
    ],
    sections,
    itemCount,
    optionalCount,
    goRule: "GO: every item that applies is PASS and none is FIX. NO-GO: anything else.",
    confirmedOn: READINESS_CONFIRMED_ON,
    contact: checklist.contact,
    footerText: checklist.footerText || String(brand.footerText || ""),
  };
}

// ── Markdown (also the source of the PDF and Word versions) ─────────────────

const cell = (text) => String(text ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();

/** The result cell: three boxes and a date line. Drawn the same way in every format. */
export const RESULT_CELL = "\u2610 PASS<br>\u2610 FIX<br>\u2610 NOT RUN<br>Date: __________";

/** The sheet as Markdown: a table per section with blank boxes for the mark and the date, and a GO or NO-GO line at the end. */
export function renderReadinessSheetMarkdown(model) {
  const lines = [`# ${model.documentTitle}`, "", `**${cell(model.title)}**`, "", `_${model.banner}_`, ""];
  lines.push(`- **Products:** ${model.products.map(cell).join("; ")}`);
  lines.push(`- **Date:** ${model.dateText}`);
  if (model.customerName) lines.push(`- **Prepared for:** ${cell(model.customerName)}`);
  lines.push("", model.summary, "", "## How to use this sheet", "", ...model.howToUse.map((line) => `- ${line}`), "");
  for (const section of model.sections) {
    lines.push(`## ${section.title}`, "");
    lines.push("| # | Check and who | Where to look, and what PASS looks like | If FIX | Result and date |", "| --- | --- | --- | --- | --- |");
    for (const row of section.rows) {
      const check = `**${cell(row.title)}**<br>${cell(row.who)}${row.condition ? `<br>*${cell(row.condition)}*` : ""}`;
      lines.push(`| ${row.n} | ${check} | *Where:* ${cell(row.where)}<br>*PASS:* ${cell(row.pass)} | ${cell(row.fix)} | ${RESULT_CELL} |`);
    }
    lines.push("");
  }
  lines.push("## Decision", "", `${model.goRule}`, "", "- Result: \u2610 GO   \u2610 NO-GO", "- Checked by (name): ____________", "- Date: ____________", "");
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}