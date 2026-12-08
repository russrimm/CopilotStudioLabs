#!/usr/bin/env node
/**
 * Class readiness check, layer 2: the tenant checks that can be read through Microsoft Graph, run by an administrator
 * before the workshop. Each check prints PASS, FIX, or NOT RUN with the Microsoft Learn page behind it. It only reads:
 * it never changes the tenant.
 *
 * It does only the checks whose request and permission are written on Microsoft Learn (read 2026-12-07):
 *
 *   1. Licenses of an attendee test account: GET /users/{id}/licenseDetails
 *      Permission (delegated): LicenseAssignment.Read.All, and the signed-in account needs an Entra role such as License
 *      Administrator, User Administrator, Directory Readers, Directory Writers, or Guest Inviter.
 *      https://learn.microsoft.com/graph/api/user-list-licensedetails
 *      A Microsoft Copilot Studio Viral Trial license (CCIBOTS_PRIVPREV_VIRAL) is FIX: it overrides the assigned user license and a
 *      trial cannot publish. A Microsoft Copilot Studio User License (VIRTUAL_AGENT_USL) is PASS. The names come from
 *      https://learn.microsoft.com/entra/identity/users/licensing-service-plan-reference
 *   2. Membership of the Copilot Studio authors group: POST /users/{id}/checkMemberGroups
 *      Permission (delegated): GroupMember.Read.All. https://learn.microsoft.com/graph/api/directoryobject-checkmembergroups
 *
 * Everything else stays a manual item on the readiness sheet. For these, no request or cmdlet that could decide PASS or FIX
 * was confirmed on Learn, so each one is printed as NOT RUN with its manual path: the Copilot Credits balance, the "Publish
 * bots with AI features" setting, data policies, Conditional Access, Teams app policies, and the SharePoint Restricted
 * Search mode (a SharePoint Online Management Shell cmdlet, not a Graph request).
 *
 * It does not sign in. Give it a delegated Microsoft Graph access token in the environment variable GRAPH_ACCESS_TOKEN
 * (never on the command line, where the shell keeps it). The token is sent only to the Graph address, never printed, and
 * never written anywhere.
 *
 *   node tools/lab-builder/tenant-readiness.mjs --user <attendee test account> [--user <another>] [--authors-group-id <object id>]
 *   node tools/lab-builder/tenant-readiness.mjs --user <attendee test account> --harness microsoft-copilot
 *
 * Flags:
 *   --user <name>              an attendee test account (its user principal name or object id); repeat for more
 *   --authors-group-id <id>    the object id of the group assigned to the Copilot Studio authors setting
 *   --harness <standard|microsoft-copilot>
 *                              standard (default): the license and authors-group checks apply. microsoft-copilot: Learn tells you
 *                              not to apply them to agents built on the Microsoft Copilot harness, so they are NOT RUN
 *   --graph-base <url>         the Graph address (default https://graph.microsoft.com)
 *   --timeout <ms>             wait this long for each request (default 15000)
 *   --json                     print the results as JSON
 *   --help
 *
 * Exit code: 0 when nothing is FIX, 1 when something is FIX, 2 for a usage error.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";

export const CHECKED_ON = "2026-12-07";
export const LEARN = Object.freeze({
  licenseDetails: "https://learn.microsoft.com/graph/api/user-list-licensedetails",
  checkMemberGroups: "https://learn.microsoft.com/graph/api/directoryobject-checkmembergroups",
  skuReference: "https://learn.microsoft.com/entra/identity/users/licensing-service-plan-reference",
  viralSignups: "https://learn.microsoft.com/microsoft-copilot-studio/admin-block-viral-signups",
  restrictedSearch: "https://learn.microsoft.com/sharepoint/restricted-sharepoint-search-admin-scripts",
});

/** The license names Learn lists in the service plan reference (string ID column). */
export const SKU = Object.freeze({ viralTrial: "CCIBOTS_PRIVPREV_VIRAL", userLicense: "VIRTUAL_AGENT_USL" });

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_RE = /^[^\s/\\?#%]{1,256}$/;
const MAX_PAGES = 10;
const HARNESSES = new Set(["standard", "microsoft-copilot"]);

const result = (fields) => ({ status: "notrun", detail: "", fix: "", learn: "", ...fields });

/** The Entra roles Learn lists as the least privileged for licenseDetails. */
const LICENSE_ROLES = "Guest Inviter, Directory Readers, Directory Writers, License Administrator, or User Administrator";

/**
 * One request to Graph. It returns `{ status, json }` or `{ error }` and never includes the token in anything it returns.
 *
 * @param {object} input `{ method, url, token, body, timeoutMs, fetchImpl }`; `fetchImpl` is replaceable for tests
 */
export async function graphRequest({ method = "GET", url, token, body, timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
  try {
    const response = await fetchImpl(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, json };
  } catch (err) {
    return { error: err && err.name === "TimeoutError" ? "no answer in time" : "the request could not be sent" };
  }
}

/** Turn a Graph answer that is not a success into a NOT RUN result with the permission that Learn says it needs. */
function notSuccess(base, response, permission) {
  const code = response.json?.error?.code ? ` (${String(response.json.error.code).slice(0, 80)})` : "";
  if (response.error) return result({ ...base, detail: `Graph could not be reached: ${response.error}.`, fix: "Check the network and --graph-base, then run this again." });
  if (response.status === 401) return result({ ...base, detail: `Graph did not accept the access token${code}.`, fix: "Get a new delegated access token and set GRAPH_ACCESS_TOKEN again." });
  if (response.status === 403) return result({ ...base, detail: `The signed-in account is not allowed to read this${code}.`, fix: permission });
  if (response.status === 404) return result({ ...base, detail: `Graph did not find that user${code}.`, fix: "Check the user principal name or object id." });
  return result({ ...base, detail: `Graph answered with status ${response.status}${code}.`, fix: "Run this again, or check the item by hand on the readiness sheet." });
}

/** Read every license name of a user, following next-page links that stay on the Graph address. */
async function readSkus({ user, token, base, timeoutMs, fetchImpl }) {
  const skus = [];
  let url = `${base}/v1.0/users/${encodeURIComponent(user)}/licenseDetails?$select=skuPartNumber`;
  for (let page = 0; page < MAX_PAGES && url; page += 1) {
    const response = await graphRequest({ url, token, timeoutMs, fetchImpl });
    if (response.error || response.status !== 200) return { response };
    for (const entry of response.json?.value || []) if (entry?.skuPartNumber) skus.push(String(entry.skuPartNumber));
    const next = response.json?.["@odata.nextLink"];
    url = typeof next === "string" && next.startsWith(`${base}/`) ? next : "";
  }
  return { skus };
}

/**
 * PASS when the account has the Copilot Studio User License and no viral trial; FIX when it has the viral trial (it overrides
 * the user license and cannot publish). When it has neither, the license cannot say: the tenant may bill by pay-as-you-go, so it is NOT RUN.
 */
export async function checkLicenses({ user, token, base = "https://graph.microsoft.com", timeoutMs = 15000, fetchImpl } = {}) {
  const id = `licenses:${user}`;
  const label = `Licenses of ${user}`;
  const common = { id, label, learn: LEARN.licenseDetails };
  const { skus, response } = await readSkus({ user, token, base, timeoutMs, fetchImpl });
  if (response) return notSuccess(common, response, `Sign in with an account that has an Entra role (${LICENSE_ROLES}) and the delegated permission LicenseAssignment.Read.All, then run this again.`);
  const names = skus.map((s) => s.toUpperCase());
  if (names.includes(SKU.viralTrial)) {
    return result({
      ...common,
      status: "fix",
      detail: "The account has the Microsoft Copilot Studio Viral Trial license. It overrides the assigned user license, and a trial can create and test agents but cannot publish them.",
      fix: `In the Microsoft 365 admin center, remove the viral trial license from this account. To stop new self-service trials, see ${LEARN.viralSignups}`,
      learn: LEARN.skuReference,
    });
  }
  if (names.includes(SKU.userLicense)) {
    return result({ ...common, status: "pass", detail: "The account has the Microsoft Copilot Studio User License and no viral trial license.", learn: LEARN.skuReference });
  }
  return result({
    ...common,
    status: "notrun",
    detail: "The account has neither the Microsoft Copilot Studio User License nor the viral trial. That can be right when the tenant bills Copilot Studio by pay-as-you-go, so licenses alone cannot say.",
    fix: "Confirm in the Power Platform admin center (Licensing, Copilot Studio) that the tenant has Copilot Credits or a pay-as-you-go billing plan for this environment.",
    learn: LEARN.skuReference,
  });
}

/** PASS when the user is a member of the authors group; FIX when not. Only the Standard harness under pay-as-you-go needs the group. */
export async function checkAuthorsGroup({ user, groupId, token, base = "https://graph.microsoft.com", timeoutMs = 15000, fetchImpl } = {}) {
  const common = { id: `authors-group:${user}`, label: `Copilot Studio authors group, ${user}`, learn: LEARN.checkMemberGroups };
  if (!groupId) {
    return result({ ...common, detail: "No group was given. The authors group matters only when attendees rely on pay-as-you-go billing.", fix: "Run this again with --authors-group-id <the group's object id> from the Copilot Studio authors setting." });
  }
  const response = await graphRequest({
    method: "POST",
    url: `${base}/v1.0/users/${encodeURIComponent(user)}/checkMemberGroups`,
    token,
    body: { groupIds: [groupId] },
    timeoutMs,
    fetchImpl,
  });
  if (response.error || response.status !== 200) return notSuccess(common, response, "Sign in with an account that has the delegated permission GroupMember.Read.All, then run this again.");
  const member = (response.json?.value || []).some((v) => String(v).toLowerCase() === groupId.toLowerCase());
  return member
    ? result({ ...common, status: "pass", detail: "The account is a member of the authors group." })
    : result({
        ...common,
        status: "fix",
        detail: "The account is not a member of the authors group. Under pay-as-you-go billing it cannot publish. (A group whose membership is hidden is left out of the answer, and so also reads as not a member.)",
        fix: "Add the account to the group assigned to the Copilot Studio authors setting, then run this again.",
      });
}

/** The items this tool leaves to the readiness sheet: no request or cmdlet that could decide PASS or FIX was confirmed on Learn. */
const NOT_CONFIRMED = "Not read by this tool: nothing was confirmed on Learn that would let it read this and call it PASS or FIX.";
export const MANUAL_ITEMS = Object.freeze([
  { id: "manual:credits", label: "Copilot Credits balance and overage setting", where: "Power Platform admin center: Licensing, Copilot Studio, Summary tab, then the Environments tab. See the Licensing and credits rows of the sheet." },
  { id: "manual:publish-setting", label: "The \"Publish bots with AI features\" tenant setting", where: "Power Platform admin center: Tenant settings. See the sheet." },
  { id: "manual:data-policies", label: "Data policies for the tools and connectors the lab uses", where: "Power Platform admin center: Policies. See the tenant policy rows of the sheet." },
  { id: "manual:conditional-access", label: "Conditional Access for the workshop sign-in", where: "Sign in as an attendee test account and try it (the probe row of the sheet): a policy list alone cannot say PASS or FIX." },
  { id: "manual:teams-policies", label: "Teams app setup and permission policies", where: "Teams admin center, then the probe row of the sheet. A change takes hours to apply." },
  {
    id: "manual:restricted-search",
    label: "SharePoint Restricted Search mode",
    detail: "Not read by this tool: it is a cmdlet of the SharePoint Online Management Shell, not a Graph request.",
    where: "In the SharePoint Online Management Shell, as a SharePoint Administrator, run Get-SPOTenantRestrictedSearchMode: the answer is Enabled or Disabled. Learn says Restricted SharePoint Search is retiring and new enablement is blocked from July 31, 2026.",
    learn: LEARN.restrictedSearch,
  },
]);

export function summarize(results) {
  const count = (status) => results.filter((r) => r.status === status).length;
  const pass = count("pass");
  const fix = count("fix");
  return { pass, fix, notRun: count("notrun"), total: results.length, go: fix === 0 && pass > 0 };
}

/**
 * @param {object} input
 * @param {string[]} input.users attendee test accounts
 * @param {string} [input.authorsGroupId]
 * @param {string} [input.harness] "standard" or "microsoft-copilot"
 * @param {string} input.token a delegated Graph access token; it is only sent to `graphBase`
 */
export async function runTenantChecks({ users = [], authorsGroupId = "", harness = "standard", token = "", graphBase = "https://graph.microsoft.com", timeoutMs = 15000, fetchImpl } = {}) {
  const results = [];
  const base = String(graphBase).replace(/\/+$/, "");
  for (const user of users) {
    if (harness === "microsoft-copilot") {
      results.push(result({ id: `licenses:${user}`, label: `Licenses of ${user}`, detail: "Not checked: Learn says the per-user license, authors group, and viral trial causes do not apply to the Microsoft Copilot harness.", fix: "Check the Copilot Studio and environment permissions and the credits instead (the Licensing and credits rows of the sheet).", learn: LEARN.skuReference }));
      continue;
    }
    results.push(await checkLicenses({ user, token, base, timeoutMs, fetchImpl }));
    results.push(await checkAuthorsGroup({ user, groupId: authorsGroupId, token, base, timeoutMs, fetchImpl }));
  }
  for (const item of MANUAL_ITEMS) results.push(result({ id: item.id, label: item.label, detail: item.detail || NOT_CONFIRMED, fix: item.where, learn: item.learn || "" }));
  return { checkedOn: CHECKED_ON, harness, results, summary: summarize(results) };
}

/** The report as plain text. */
export function formatReport(report) {
  const label = { pass: "PASS   ", fix: "FIX    ", notrun: "NOT RUN" };
  const lines = ["Class readiness check (tenant). It only reads; it changes nothing.", ""];
  for (const r of report.results) {
    lines.push(`${label[r.status]} ${r.label}`);
    if (r.detail) lines.push(`        ${r.detail}`);
    if (r.fix && r.status !== "pass") lines.push(`        ${r.status === "notrun" && r.id.startsWith("manual:") ? "By hand" : "To fix"}: ${r.fix}`);
    if (r.learn) lines.push(`        Learn: ${r.learn}`);
  }
  const s = report.summary;
  lines.push(
    "",
    `${s.pass} PASS, ${s.fix} FIX, ${s.notRun} NOT RUN, of ${s.total}.`,
    s.fix ? "NO-GO for the tenant checks: fix the lines above, then run it again." : "Nothing is FIX. The NOT RUN lines are still for you to check by hand on the readiness sheet.",
    "",
    "This tool checks only what Microsoft Learn confirms it can read. Every NOT RUN line is a row of the readiness sheet with its manual path.",
  );
  return `${lines.join("\n")}\n`;
}

// ── Command line ────────────────────────────────────────────────────────────

const FLAGS = new Set(["user", "authors-group-id", "harness", "graph-base", "timeout", "json", "help"]);

export function parseArgs(argv) {
  const out = { users: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument "${token}".`);
    const eq = token.indexOf("=");
    const key = eq > -1 ? token.slice(2, eq) : token.slice(2);
    if (!FLAGS.has(key)) throw new Error(`Unknown flag --${key}. Run with --help.`);
    if (key === "help" || key === "json") {
      out[key] = true;
      continue;
    }
    const value = eq > -1 ? token.slice(eq + 1) : argv[(i += 1)];
    if (value === undefined || (eq === -1 && value.startsWith("--"))) throw new Error(`--${key} needs a value.`);
    if (key === "user") {
      if (!USER_RE.test(value.trim())) throw new Error("--user must be a user principal name or an object id.");
      out.users.push(value.trim());
    } else out[key] = value.trim();
  }
  if (out["authors-group-id"] !== undefined && !GUID_RE.test(out["authors-group-id"])) throw new Error("--authors-group-id must be the group's object id.");
  if (out.harness !== undefined && !HARNESSES.has(out.harness)) throw new Error("--harness must be standard or microsoft-copilot.");
  if (out["graph-base"] !== undefined && !/^https:\/\/[^/\s]+\/?$/i.test(out["graph-base"])) throw new Error("--graph-base must be an https address with no path.");
  if (out.timeout !== undefined && !(Number(out.timeout) >= 1000 && Number(out.timeout) <= 120000)) throw new Error("--timeout must be between 1000 and 120000 (milliseconds).");
  return out;
}

async function main() {
  let flags;
  try {
    flags = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  if (flags.help) {
    console.log("Read the tenant before the workshop: an attendee test account's licenses and authors-group membership, and the items to check by hand.\nSee the top of this file for the flags. Set GRAPH_ACCESS_TOKEN to a delegated Microsoft Graph access token.");
    return 0;
  }
  if (!flags.users.length) {
    console.error("Error: give at least one attendee test account with --user.");
    return 2;
  }
  const token = process.env.GRAPH_ACCESS_TOKEN || "";
  if (!token && (flags.harness || "standard") === "standard") {
    console.error("Error: set the environment variable GRAPH_ACCESS_TOKEN to a delegated Microsoft Graph access token. This tool does not sign in.");
    return 2;
  }
  const report = await runTenantChecks({
    users: flags.users,
    authorsGroupId: flags["authors-group-id"] || "",
    harness: flags.harness || "standard",
    token,
    graphBase: flags["graph-base"] || "https://graph.microsoft.com",
    timeoutMs: flags.timeout ? Number(flags.timeout) : 15000,
  });
  process.stdout.write(flags.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report));
  return report.summary.fix ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main();
}
