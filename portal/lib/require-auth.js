/**
 * Who may call /api, and who they are.
 *
 * Two ways to sign in, chosen with PORTAL_AUTH_MODE:
 *   bearer (default)   an Entra ID access token in `Authorization: Bearer <token>`, checked against the tenant's keys.
 *                      Rejects with 401 when there is no valid token and 403 when the caller is not on the optional
 *                      user/group allow-lists. For API callers; the browser page sends no token.
 *   container-apps     the portal runs behind Azure Container Apps built-in authentication (Easy Auth). The platform signs
 *                      the person in (cookie session for the browser, or a bearer token it checks itself) and adds the
 *                      identity headers X-MS-CLIENT-PRINCIPAL*, which are read here (lib/identity.js). Those headers are
 *                      trusted ONLY in this mode; in every other mode they are ignored because anyone could send them.
 *
 * Configuration (env vars):
 *   PORTAL_AUTH_DISABLED     — "true" turns sign-in off. Local development, or a demo that PORTAL_ALLOW_OPEN=true accepts.
 *   PORTAL_AUTH_MODE         — "bearer" (default) or "container-apps".
 *   AZURE_TENANT_ID          — bearer: required, the tenant to validate tokens for. container-apps: when set, a person
 *                              from any other tenant is refused.
 *   PORTAL_API_AUDIENCE      — bearer: required, the expected `aud` claim (`api://<app-id>` or the app's client id).
 *                              Falls back to AZURE_CLIENT_ID if unset. Not used in container-apps mode.
 *   PORTAL_ALLOWED_USERS     — optional. Comma-separated UPNs allowed to call.
 *   PORTAL_ALLOWED_GROUPS    — optional. Comma-separated group object IDs allowed.
 *   PORTAL_ADMIN_USERS       — optional. Comma-separated UPNs that are portal administrators.
 *   PORTAL_ADMIN_GROUPS      — optional. Comma-separated group object IDs whose members are administrators.
 *                              The app role Portal.Admin makes anyone an administrator too.
 */

import { createRemoteJWKSet, jwtVerify } from "jose";
import { isLoopbackRequest } from "./ai/access.js";
import { ADMIN_ROLE, parseClientPrincipal, userFromTokenPayload } from "./identity.js";

const AUTH_MODES = ["bearer", "container-apps"];
export const SIGN_IN_URL = "/.auth/login/aad";
export const SIGN_OUT_URL = "/.auth/logout";

function list(raw, { lower = false } = {}) {
  return new Set(
    String(raw || "")
      .split(",")
      .map((item) => (lower ? item.trim().toLowerCase() : item.trim()))
      .filter(Boolean),
  );
}

/** The sign-in settings in an environment (process.env unless a test passes its own). */
export function readAuthConfig(env = process.env) {
  const disabled = String(env.PORTAL_AUTH_DISABLED || "").toLowerCase() === "true";
  const requestedMode = String(env.PORTAL_AUTH_MODE || "").trim().toLowerCase();
  const mode = requestedMode || "bearer";
  const problems = [];
  if (!AUTH_MODES.includes(mode)) {
    problems.push(`PORTAL_AUTH_MODE must be "bearer" or "container-apps" (it is "${requestedMode}").`);
  } else if (disabled && mode === "container-apps") {
    problems.push("PORTAL_AUTH_DISABLED=true cannot be combined with PORTAL_AUTH_MODE=container-apps.");
  }
  return {
    disabled,
    mode,
    problems,
    bindHost: env.HOST || "127.0.0.1",
    tenantId: env.AZURE_TENANT_ID || env.PP_TENANT_ID || "",
    audience: env.PORTAL_API_AUDIENCE || env.AZURE_CLIENT_ID || env.PP_CLIENT_ID || "",
    allowedUsers: list(env.PORTAL_ALLOWED_USERS, { lower: true }),
    allowedGroups: list(env.PORTAL_ALLOWED_GROUPS),
    adminUsers: list(env.PORTAL_ADMIN_USERS, { lower: true }),
    adminGroups: list(env.PORTAL_ADMIN_GROUPS),
  };
}

/** The allow-lists apply the same way to a token and to the platform's identity headers. */
function checkAllowLists(user, config) {
  if (config.allowedUsers.size > 0) {
    const upn = String(user.upn || "").toLowerCase();
    if (!upn || !config.allowedUsers.has(upn)) return { ok: false, error: "User is not authorized to use this portal." };
  }
  if (config.allowedGroups.size > 0) {
    // A person in too many groups has no group list in the token, so membership cannot be shown. Refuse, and say how to fix it.
    if (user.groupsOverage && user.groups.length === 0) {
      return { ok: false, error: "Your sign-in lists too many groups to check. Ask an administrator to use PORTAL_ALLOWED_USERS or an app role instead." };
    }
    if (!user.groups.some((group) => config.allowedGroups.has(String(group)))) {
      return { ok: false, error: "User is not in an authorized group." };
    }
  }
  return { ok: true };
}

const jwksByTenant = new Map();
function getJwks(tenantId) {
  if (!tenantId) {
    throw new Error("AZURE_TENANT_ID is required to validate portal API tokens.");
  }
  if (!jwksByTenant.has(tenantId)) {
    jwksByTenant.set(
      tenantId,
      createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/discovery/v2.0/keys`)),
    );
  }
  return jwksByTenant.get(tenantId);
}

function expectedIssuers(tenantId) {
  return [
    `https://login.microsoftonline.com/${tenantId}/v2.0`,
    `https://sts.windows.net/${tenantId}/`,
  ];
}

/**
 * Routes that MUST remain reachable without a bearer token because they carry their own proof (a capability token or a
 * one-time `state`), listed as full paths with the methods that may skip the check. Everything else needs sign-in.
 *   - /api/pp/approval-callback: approval links and webhooks delivered out of band; the request carries a callback token.
 *   - /api/ai/auth/callback: GitHub sends a visitor back here after they approve AI writing sign-in. The request proves
 *     itself with a one-time `state` this server issued and the browser's own session cookie (portal/lib/ai/github-auth.js).
 */
const AUTH_EXEMPT_ROUTES = new Map([
  ["/api/pp/approval-callback", new Set(["GET", "POST"])],
  ["/api/ai/auth/callback", new Set(["GET"])],
]);

/** The full path of a request, without the query string. `req.path` is relative to the mount point (`/api`), so it never carries the prefix. */
function fullPath(req) {
  return String(req.originalUrl || `${req.baseUrl || ""}${req.path || ""}`).split("?")[0];
}

/** True only for the exact routes above (one trailing slash allowed), with the listed methods. */
export function isAuthExempt(req) {
  const path = fullPath(req);
  const methods = AUTH_EXEMPT_ROUTES.get(path.length > 1 ? path.replace(/\/$/, "") : path);
  return Boolean(methods && methods.has(String(req.method || "").toUpperCase()));
}

/**
 * The Local Capture Companion runs on a person's own computer and cannot sign
 * in with Entra. Its endpoints authenticate with a scoped, revocable capture
 * token (`Authorization: Bearer cap_...`) that portal/lib/capture/routes.js
 * verifies itself. Only these exact routes skip the Entra check; a capture
 * token is rejected everywhere else because it is not an Entra JWT.
 */
const CAPTURE_COMPANION_PREFIX = "/api/capture/companion/";
const CAPTURE_COMPANION_METHODS = new Set(["GET", "POST", "PUT"]);
const CAPTURE_COMPANION_PATH_RE = /^\/api\/capture\/companion\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/;

export function isCaptureCompanionRequest(req) {
  if (!CAPTURE_COMPANION_METHODS.has(String(req.method || "").toUpperCase())) return false;
  const pathname = fullPath(req);
  return pathname.startsWith(CAPTURE_COMPANION_PREFIX) && CAPTURE_COMPANION_PATH_RE.test(pathname) && !pathname.includes("..");
}

export function authConfigSummary(env = process.env) {
  const config = readAuthConfig(env);
  const enabled = !config.disabled;
  const bearerReady = Boolean(config.tenantId && config.audience);
  return {
    enabled,
    mode: config.mode,
    tenantConfigured: !!config.tenantId,
    audienceConfigured: !!config.audience,
    userAllowlistSize: config.allowedUsers.size,
    groupAllowlistSize: config.allowedGroups.size,
    adminUserCount: config.adminUsers.size,
    adminGroupCount: config.adminGroups.size,
    problems: config.problems,
    // Sign-in is on and the server can really tell who is calling (bearer needs a tenant and an audience).
    ready: enabled && config.problems.length === 0 && (config.mode === "container-apps" || bearerReady),
  };
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * A browser that holds the platform's sign-in cookie sends it with every request to the portal, including one a page on
 * another site triggers. So in container-apps mode a write that a browser marks as coming from another site is refused.
 * Requests with no Sec-Fetch-Site header (curl, the companion, a webhook) are not browsers acting for a signed-in person
 * and are unaffected. This is not needed in bearer mode, where no cookie carries the identity.
 */
export function isCrossSiteWrite(req) {
  if (!MUTATING_METHODS.has(String(req.method || "").toUpperCase())) return false;
  const site = String(req.headers?.["sec-fetch-site"] || "").toLowerCase();
  if (site) return site !== "same-origin" && site !== "none";
  const origin = req.headers?.origin;
  if (!origin) return false;
  let originHost = "";
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return true;
  }
  const hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(Boolean).map((value) => String(value).toLowerCase());
  return !hosts.includes(originHost);
}

/**
 * The sign-in machinery for one environment: the middleware for /api, the settings summary, and the administrator check.
 * `requireAuth()` and `authConfigSummary()` below use process.env; a test can build its own from a plain object.
 */
export function createAuth(env = process.env) {
  const config = readAuthConfig(env);
  const summary = authConfigSummary(env);

  /** True for a portal administrator: the Portal.Admin role, PORTAL_ADMIN_USERS or PORTAL_ADMIN_GROUPS. */
  function isAdmin(req) {
    // Sign-in off: the person at the keyboard of the computer that runs the portal is the administrator. Nobody else is,
    // so an open demo on a reachable address has no administrator.
    if (config.disabled) return isLoopbackRequest(req, { bindHost: config.bindHost });
    const user = req.user;
    if (!user) return false;
    if (Array.isArray(user.roles) && user.roles.includes(ADMIN_ROLE)) return true;
    if (user.upn && config.adminUsers.has(String(user.upn).toLowerCase())) return true;
    return Array.isArray(user.groups) && user.groups.some((group) => config.adminGroups.has(String(group)));
  }

  function middleware() {
    if (config.disabled) {
      console.warn(
        "PORTAL_AUTH_DISABLED=true: API sign-in is OFF. " +
        "This is for your own computer or a short demo, never for anything shared.",
      );
      return (_req, _res, next) => next();
    }

    const bearerReady = Boolean(config.tenantId && config.audience);
    if (config.problems.length > 0 || (config.mode === "bearer" && !bearerReady)) {
      // Fail closed: refuse every /api/* request if we can't tell who is calling.
      console.error(
        config.problems.length > 0
          ? `Portal auth misconfigured: ${config.problems.join(" ")} All /api/* requests will be rejected.`
          : "Portal auth misconfigured: AZURE_TENANT_ID and PORTAL_API_AUDIENCE " +
            "(or AZURE_CLIENT_ID) are required. All /api/* requests will be rejected.",
      );
      return (req, res, next) => {
        if (isAuthExempt(req) || isCaptureCompanionRequest(req)) return next();
        (res.locals ||= {}).plainError = true;
        res.status(500).json({ error: "Portal authentication is not configured on the server." });
      };
    }

    if (config.mode === "container-apps") {
      return (req, res, next) => {
        if (isCaptureCompanionRequest(req)) return next();
        if (isCrossSiteWrite(req)) {
          return res.status(403).json({ error: "This request came from another site, so it was refused.", code: "cross-site" });
        }
        const parsed = parseClientPrincipal(req.headers, { tenantId: config.tenantId });
        if (isAuthExempt(req)) {
          // The route proves itself (a token or a one-time state); the person is only looked up when the platform named them.
          if (parsed.ok) req.user = parsed.user;
          return next();
        }
        if (!parsed.ok) {
          if (parsed.reason === "wrong-tenant") {
            return res.status(403).json({ error: "This portal is for people in its own organization.", code: "wrong-tenant" });
          }
          return res.status(401).json({ error: "Sign in to use the portal.", code: "portal-sign-in-required", signInUrl: SIGN_IN_URL });
        }
        const allowed = checkAllowLists(parsed.user, config);
        if (!allowed.ok) return res.status(403).json({ error: allowed.error });
        req.user = parsed.user;
        return next();
      };
    }

    const issuers = expectedIssuers(config.tenantId);
    const jwkSet = getJwks(config.tenantId);

    return async (req, res, next) => {
      if (isAuthExempt(req) || isCaptureCompanionRequest(req)) return next();

      const header = req.headers.authorization || "";
      const [scheme, token] = header.split(" ");
      if (!token || !/^Bearer$/i.test(scheme)) {
        res.set("WWW-Authenticate", `Bearer realm="portal", error="invalid_request"`);
        return res.status(401).json({ error: "Missing bearer token" });
      }

      let user;
      try {
        const { payload } = await jwtVerify(token, jwkSet, {
          audience: config.audience,
          issuer: issuers,
        });
        user = userFromTokenPayload(payload);
      } catch {
        // The library's own message says which check failed; that is for a log, not for a caller.
        res.set("WWW-Authenticate", `Bearer realm="portal", error="invalid_token"`);
        return res.status(401).json({ error: "Invalid bearer token." });
      }

      const allowed = checkAllowLists(user, config);
      if (!allowed.ok) return res.status(403).json({ error: allowed.error });
      req.user = user;
      return next();
    };
  }

  return { config, summary, middleware, isAdmin };
}

let defaultAuth = null;
/** The sign-in machinery for this process, built from process.env the first time it is needed. */
export function portalAuth() {
  defaultAuth ??= createAuth(process.env);
  return defaultAuth;
}

export function requireAuth() {
  return portalAuth().middleware();
}
