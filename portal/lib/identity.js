/**
 * Who is calling, when the portal sits behind Azure Container Apps built-in authentication ("Easy Auth").
 *
 * With that feature on, the platform signs the person in and then adds identity headers to every request it passes to the
 * portal: X-MS-CLIENT-PRINCIPAL (the whole identity, base64 JSON), X-MS-CLIENT-PRINCIPAL-ID and X-MS-CLIENT-PRINCIPAL-NAME.
 * The platform does not let a caller send those headers itself, so they can be believed, but only when the portal really is
 * behind that feature. That is why this code is used only when PORTAL_AUTH_MODE=container-apps; in every other mode the
 * headers are ignored, because anyone could type them.
 *
 * Reference: https://learn.microsoft.com/azure/container-apps/authentication
 */

/** The app role that makes someone a portal administrator (assign it to the people or groups in the Entra app registration). */
export const ADMIN_ROLE = "Portal.Admin";

const PRINCIPAL_HEADER = "x-ms-client-principal";
const PRINCIPAL_ID_HEADER = "x-ms-client-principal-id";
// The headers a request may carry total about 16 KB in Node, so a bigger value is not from the platform.
const MAX_PRINCIPAL_CHARS = 16 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The platform names a claim the way the token does ("roles") or with its long schema address.
const CLAIM_NAMES = {
  oid: ["oid", "http://schemas.microsoft.com/identity/claims/objectidentifier"],
  tid: ["tid", "http://schemas.microsoft.com/identity/claims/tenantid"],
  upn: [
    "preferred_username",
    "upn",
    "email",
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/upn",
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
  ],
  name: ["name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"],
  roles: ["roles", "role", "http://schemas.microsoft.com/ws/2008/06/identity/claims/role"],
  groups: ["groups"],
};

function headerValue(headers, name) {
  const raw = headers?.[name];
  return Array.isArray(raw) ? raw.join(",") : raw;
}

function claimValues(claims, names) {
  const wanted = new Set(names);
  const values = [];
  for (const claim of claims) {
    if (!claim || typeof claim.typ !== "string" || typeof claim.val !== "string" || !wanted.has(claim.typ)) continue;
    // A multi-valued claim normally arrives as several entries; one JSON array is accepted too.
    if (claim.val.startsWith("[")) {
      try {
        const list = JSON.parse(claim.val);
        if (Array.isArray(list)) {
          values.push(...list.filter((item) => typeof item === "string"));
          continue;
        }
      } catch {
        /* a plain value that happens to start with [ */
      }
    }
    values.push(claim.val);
  }
  return values;
}

/**
 * Read the identity the platform put on a request.
 *
 * @param {Record<string, string | string[] | undefined>} headers  lower-case header names, as Node gives them
 * @param {{tenantId?: string}} [options]  when a tenant id is given, a person from any other tenant is refused
 * @returns {{ok: true, user: {oid: string, tid: string|null, upn: string|null, name: string|null, roles: string[], groups: string[], groupsOverage: boolean, source: "container-apps"}} | {ok: false, reason: string}}
 */
export function parseClientPrincipal(headers, { tenantId = "" } = {}) {
  const raw = headerValue(headers, PRINCIPAL_HEADER);
  if (!raw) return { ok: false, reason: "missing" };
  if (raw.length > MAX_PRINCIPAL_CHARS || !BASE64_RE.test(raw)) return { ok: false, reason: "invalid" };

  let principal;
  try {
    principal = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!principal || typeof principal !== "object" || !Array.isArray(principal.claims)) return { ok: false, reason: "invalid" };
  if (String(principal.auth_typ || "").toLowerCase() !== "aad") return { ok: false, reason: "unsupported" };

  const claims = principal.claims;
  const [oid] = claimValues(claims, CLAIM_NAMES.oid);
  if (!oid || !GUID_RE.test(oid)) return { ok: false, reason: "invalid" };
  // The platform also sends the id on its own; the two must agree.
  const idHeader = headerValue(headers, PRINCIPAL_ID_HEADER);
  if (idHeader && String(idHeader).toLowerCase() !== oid.toLowerCase()) return { ok: false, reason: "invalid" };

  const [tid] = claimValues(claims, CLAIM_NAMES.tid);
  if (tenantId) {
    if (!tid || tid.toLowerCase() !== String(tenantId).toLowerCase()) return { ok: false, reason: "wrong-tenant" };
  }

  const [upn] = claimValues(claims, CLAIM_NAMES.upn);
  const [name] = claimValues(claims, CLAIM_NAMES.name);
  return {
    ok: true,
    user: {
      oid,
      tid: tid || null,
      upn: upn || null,
      name: name || null,
      roles: claimValues(claims, CLAIM_NAMES.roles),
      groups: claimValues(claims, CLAIM_NAMES.groups),
      // A person in too many groups gets a pointer instead of a list; the groups cannot be checked from the token.
      groupsOverage: claims.some((claim) => claim && (claim.typ === "_claim_names" || claim.typ === "hasgroups")),
      source: "container-apps",
    },
  };
}

/** The identity an Entra access token carries, in the same shape (used by the bearer-token path). */
export function userFromTokenPayload(payload) {
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : typeof value === "string" ? [value] : []);
  return {
    oid: payload.oid,
    tid: payload.tid,
    upn: payload.preferred_username || payload.upn || payload.email || null,
    name: payload.name || null,
    roles: list(payload.roles),
    groups: list(payload.groups),
    groupsOverage: Boolean(payload._claim_names),
    source: "bearer",
  };
}
