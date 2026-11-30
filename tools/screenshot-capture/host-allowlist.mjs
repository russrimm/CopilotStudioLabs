// Which web addresses the Local Capture Companion may open: Microsoft product sites only.
//
// One list, read by both sides. The portal uses it when an address is SAVED (capture settings, brand profiles, job
// requests), and the companion uses it before every navigation it starts and on every page the browser ends up on. An
// address the portal sends is only a request: this list decides, on the person's own computer, whether it is opened.
//
// Pure functions only: no files, no network, no browser, no imports. It is listed in the companion download.
//
// Rules for a host:
//   - https only, no user name or password, no port (the default one), no spaces.
//   - Compared as a whole host name, lowercase, after the address parser has turned any non-ASCII name into its
//     punycode form. An entry matches at label boundaries only: "copilotstudio.microsoft.com" matches that host and
//     (for a "tree" entry) its subdomains, never "evilcopilotstudio.microsoft.com" or "copilotstudio.microsoft.com.evil.example".
//   - An address with an IP number, a name with one label, or a trailing dot is not a product site.
//
// A person on a sovereign cloud (for example .us or .cn hosts) adds hosts on their own computer with COMPANION_EXTRA_HOSTS or
// --allow-host (see setExtraHosts). The portal can never change that list.

const MAX_ADDRESS_LENGTH = 2048;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** An entry for a name and everything below it: "x.example" and "*.x.example". */
const tree = (...names) => names.flatMap((name) => [name, `*.${name}`]);

/** The Microsoft sign-in pages. A page the browser is sent to for signing in is fine; an address the portal supplies is never one of these. */
export const SIGN_IN_HOSTS = Object.freeze([
  ...tree("login.microsoftonline.com", "login.live.com", "login.microsoft.com", "login.windows.net", "account.microsoft.com", "account.live.com", "aadcdn.msauth.net", "aadcdn.msftauth.net", "logincdn.msauth.net"),
]);

/**
 * Microsoft's public pages. A product that is not signed in can send the browser to one of them (a marketing or documentation page); the
 * computer follows that, and the page is then recognized as "not signed in". Never an address the portal may ask the computer to open.
 */
export const PUBLIC_PAGE_HOSTS = Object.freeze(["www.microsoft.com", "microsoft.com", "learn.microsoft.com", "support.microsoft.com", "azure.microsoft.com", "go.microsoft.com"]);

/**
 * The hosts each product's screens are on. "copilot-studio-address" is only for the two Copilot Studio address settings
 * (the environment and the agent), which must be on Copilot Studio itself.
 */
export const PRODUCT_HOSTS = Object.freeze({
  "copilot-studio-address": Object.freeze([...tree("copilotstudio.microsoft.com", "copilotstudio.preview.microsoft.com")]),
  "copilot-studio": Object.freeze([
    ...tree("copilotstudio.microsoft.com", "copilotstudio.preview.microsoft.com", "web.powerva.microsoft.com", "powerva.microsoft.com", "make.powerapps.com", "make.preview.powerapps.com", "make.powerautomate.com", "make.preview.powerautomate.com"),
  ]),
  "m365-copilot-agent-builder": Object.freeze([
    ...tree("m365.cloud.microsoft", "copilot.cloud.microsoft", "microsoft365.com", "office.com", "copilot.microsoft.com", "teams.microsoft.com"),
  ]),
  "m365-copilot-hub": Object.freeze([
    ...tree("m365.cloud.microsoft", "admin.cloud.microsoft", "admin.microsoft.com", "copilot.cloud.microsoft", "microsoft365.com", "office.com", "purview.microsoft.com", "admin.teams.microsoft.com"),
  ]),
  "sharepoint-ai": Object.freeze(["*.sharepoint.com", "*.sharepoint-df.com", ...tree("admin.microsoft.com", "admin.cloud.microsoft", "m365.cloud.microsoft", "microsoft365.com")]),
  "power-platform-ai-hub": Object.freeze([
    ...tree("make.powerapps.com", "make.preview.powerapps.com", "make.powerautomate.com", "make.preview.powerautomate.com", "admin.powerplatform.microsoft.com", "copilotstudio.microsoft.com", "powerapps.com", "powerplatform.microsoft.com"),
  ]),
  "ai-foundry": Object.freeze([...tree("ai.azure.com", "oai.azure.com", "portal.azure.com", "copilotstudio.microsoft.com", "m365.cloud.microsoft")]),
});

export const PRODUCT_IDS = Object.freeze(Object.keys(PRODUCT_HOSTS).filter((id) => id !== "copilot-studio-address"));

/** Suffixes that belong to many different owners: a wildcard on one of these is refused in the extra hosts. */
const PUBLIC_SUFFIXES = new Set(["co.uk", "org.uk", "gov.uk", "ac.uk", "com.au", "net.au", "org.au", "com.cn", "net.cn", "org.cn", "gov.cn", "co.jp", "com.br", "co.in", "com.sg", "co.kr", "com.mx", "com.tw", "com.hk", "co.za", "co.nz"]);

// ── Host names ──────────────────────────────────────────────────────────────

/**
 * A host name in the one form it is compared in, or "" when it is not a plain DNS name. Lowercase; an address that
 * is an IP number, a single label ("localhost"), has an empty label (a trailing dot, "a..b"), or a character outside
 * letters, digits and hyphens is refused. Non-ASCII names must already be in their punycode form (the address parser
 * does that), so a look-alike with a foreign letter is a different, unlisted name.
 */
export function normalizeHost(raw) {
  const host = String(raw ?? "").trim().toLowerCase();
  if (!host || host.length > 253) return "";
  const labels = host.split(".");
  if (labels.length < 2) return "";
  if (!labels.every((label) => LABEL_RE.test(label))) return "";
  // 127.0.0.1 and numeric tails such as 2130706433 or 0x7f are numbers, not names.
  if (/^(?:\d+|0x[0-9a-f]*)$/.test(labels[labels.length - 1])) return "";
  return host;
}

function entryMatches(host, entry) {
  if (entry.startsWith("*.")) {
    const base = entry.slice(2);
    return host.length > base.length + 1 && host.endsWith(`.${base}`);
  }
  return host === entry;
}

// ── The person's own extra hosts ────────────────────────────────────────────

let extraEntries = Object.freeze([]);

/**
 * Parse a list of extra hosts: names or "*.name" patterns separated by commas, semicolons, or spaces. A pattern needs a
 * real domain (not "*.com" or "*.co.uk"). Returns the entries that can be used and the ones that were refused.
 * @returns {{entries: string[], rejected: string[]}}
 */
export function parseExtraHosts(value) {
  const parts = (Array.isArray(value) ? value : String(value ?? "").split(/[\s,;]+/)).map((p) => String(p).trim().toLowerCase()).filter(Boolean);
  const entries = [];
  const rejected = [];
  for (const part of parts) {
    const wildcard = part.startsWith("*.");
    const core = normalizeHost(wildcard ? part.slice(2) : part);
    if (!core || (wildcard && PUBLIC_SUFFIXES.has(core))) {
      rejected.push(part);
      continue;
    }
    const entry = wildcard ? `*.${core}` : core;
    if (!entries.includes(entry)) entries.push(entry);
  }
  return { entries, rejected };
}

/**
 * Set the hosts a person allowed on their own computer (the companion: COMPANION_EXTRA_HOSTS and --allow-host; the
 * portal: PORTAL_EXTRA_CAPTURE_HOSTS in its own environment). Replaces the earlier list. Nothing a job, a request, or a
 * saved setting says can reach this: only the process's own startup calls it.
 * @returns {{entries: string[], rejected: string[]}}
 */
export function setExtraHosts(value) {
  const parsed = parseExtraHosts(value);
  extraEntries = Object.freeze([...parsed.entries]);
  return parsed;
}

export const getExtraHosts = () => extraEntries;

// ── Questions ───────────────────────────────────────────────────────────────

/** Whether a host is on a Microsoft sign-in page. */
export function isSignInHost(host) {
  const name = normalizeHost(host);
  return Boolean(name) && SIGN_IN_HOSTS.some((entry) => entryMatches(name, entry));
}

/**
 * Whether a host is one of a product's own hosts (or one the person added). `product` is a product id; an empty or unknown
 * product asks "is it any product's host". Sign-in pages are not product hosts.
 */
export function isProductHost(host, product = "", { extraHosts = extraEntries } = {}) {
  const name = normalizeHost(host);
  if (!name) return false;
  const list = PRODUCT_HOSTS[product] || PRODUCT_IDS.flatMap((id) => PRODUCT_HOSTS[id]);
  return list.some((entry) => entryMatches(name, entry)) || extraHosts.some((entry) => entryMatches(name, entry));
}

/** Whether a host belongs to a product or to Microsoft sign-in. */
export function isAllowedHost(host, product = "", options = {}) {
  return isProductHost(host, product, options) || isSignInHost(host);
}

/** The hosts a product allows, for messages and tests (patterns as written; the person's own hosts are not included). */
export function allowedHostsFor(product = "") {
  return [...new Set(PRODUCT_HOSTS[product] || PRODUCT_IDS.flatMap((id) => PRODUCT_HOSTS[id]))];
}

// ── Addresses ───────────────────────────────────────────────────────────────

/**
 * Check one address a person or the portal supplied, to be opened or saved.
 * `product` limits it to that product's hosts (empty: any product's). Sign-in pages are never accepted here: an
 * address the portal supplies must not start on one (a sign-in page can send the browser on to another site).
 * @returns {{ok: true, url: string, host: string} | {ok: false, reason: string, host: string, message: string}}
 */
export function checkAddress(raw, { product = "", extraHosts = extraEntries } = {}) {
  const fail = (reason, host = "") => ({ ok: false, reason, host, message: reasonMessage(reason, host) });
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text || text.length > MAX_ADDRESS_LENGTH || /[\s\u0000-\u001f\u007f]/.test(text)) return fail("not-a-url");
  let url;
  try {
    url = new URL(text);
  } catch {
    return fail("not-a-url");
  }
  if (url.protocol !== "https:") return fail("not-https");
  if (url.username || url.password) return fail("userinfo", url.hostname);
  if (url.port) return fail("port", url.hostname);
  const host = normalizeHost(url.hostname);
  if (!host) return fail("not-a-host-name", url.hostname.replace(/^\[|\]$/g, ""));
  if (!isProductHost(host, product, { extraHosts })) return fail("host-not-allowed", host);
  return { ok: true, url: url.href, host };
}

/** Plain-language reason for a refused address. */
export function reasonMessage(reason, host = "") {
  const where = host ? ` (${host})` : "";
  switch (reason) {
    case "not-https":
      return "The address must start with https://.";
    case "userinfo":
      return "Remove the user name and password from the address.";
    case "port":
      return `The address must not name a port${where}.`;
    case "not-a-host-name":
      return `The address must use a Microsoft product site name, not an IP number or a made-up name${where}.`;
    case "host-not-allowed":
      return `${host || "That address"} is not a Microsoft product site.`;
    default:
      return "That is not a web address.";
  }
}

/** What a person reads when the portal asked the computer to open an address that is not allowed. The host only: never a path or query. */
export function blockedAddressMessage(host, { how = "asked" } = {}) {
  const name = host || "unknown";
  return how === "redirected"
    ? `The page was sent to an address that is not a Microsoft product site (${name}). It was closed.`
    : `The portal asked the computer to open an address that is not a Microsoft product site (${name}). It was not opened.`;
}

/** The one sentence a person reads when an address the portal sent was left out. The host only: never the path or the query. */
export function ignoredAddressMessage({ label = "", host = "" } = {}) {
  return `Ignored the ${label || "address"} the portal sent: ${host || "that address"} is not a Microsoft product site. Replace it in Capture settings.`;
}

/** What a person reads for a saved address that is no longer allowed. */
export const SAVED_ADDRESS_NOT_ALLOWED = "This address is not allowed. Replace it in Capture settings.";

/** The host of an address for a message ("" when it has none), without a path or query. */
export function hostOf(raw) {
  try {
    const url = new URL(String(raw ?? ""));
    return url.protocol === "about:" ? "about:blank" : url.hostname || `${url.protocol}`;
  } catch {
    return "";
  }
}

// ── Pages the browser ends up on ────────────────────────────────────────────

const NEUTRAL_SCHEME_RE = /^(?:about:|chrome-error:|chrome:|edge:)/i;

/**
 * Judge one step of where the browser is going (a redirect, a link, a popup, a script), after the portal's address passed its own check.
 * Allowed: an address on a product's hosts or Microsoft sign-in, a Microsoft public page, the browser's own pages, and a step that STARTS on a Microsoft
 * sign-in page or on a page that sign-in sent the browser to (companies sign in with their own identity provider; the computer
 * follows that, and only that, off the list). `chain` is the set of such hosts for this tab; a followed host is added to it.
 * @param {{url: string, from?: string, product?: string, chain?: Set<string>, extraHosts?: readonly string[]}} step
 * @returns {{allow: true, viaSignIn?: boolean} | {allow: false, host: string, reason: string}}
 */
export function judgeNavigation({ url, from = "", product = "", chain = new Set(), extraHosts = extraEntries }) {
  const text = String(url ?? "");
  if (!text || NEUTRAL_SCHEME_RE.test(text)) return { allow: true };
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { allow: false, host: "", reason: "not-a-url" };
  }
  if (parsed.protocol !== "https:") return { allow: false, host: hostOf(text), reason: "not-https" };
  const host = normalizeHost(parsed.hostname);
  if (!host || parsed.username || parsed.password || parsed.port) return { allow: false, host: parsed.hostname, reason: "not-a-host-name" };
  if (isAllowedHost(host, product, { extraHosts })) return { allow: true };
  if (PUBLIC_PAGE_HOSTS.includes(host)) return { allow: true };
  if (chain.has(host)) return { allow: true, viaSignIn: true };
  const fromHost = (() => {
    try {
      return normalizeHost(new URL(String(from || "")).hostname);
    } catch {
      return "";
    }
  })();
  if (fromHost && (isSignInHost(fromHost) || chain.has(fromHost))) {
    chain.add(host);
    return { allow: true, viaSignIn: true };
  }
  return { allow: false, host, reason: "host-not-allowed" };
}
