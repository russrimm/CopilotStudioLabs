/**
 * Entra ID (Azure AD) bearer-token authentication middleware.
 *
 * Validates a JWT in the `Authorization: Bearer <token>` header against the
 * tenant's JWKS endpoint. Rejects requests with 401 when no token is present
 * and 403 when the token is present but invalid, expired, or the caller is
 * not on the optional user/group allowlist.
 *
 * Configuration (env vars):
 *   AZURE_TENANT_ID          — required. Tenant to validate tokens for.
 *   PORTAL_API_AUDIENCE      — required. Expected `aud` claim.
 *                              Typically `api://<app-id>` or the app's client id.
 *                              Falls back to AZURE_CLIENT_ID if unset.
 *   PORTAL_ALLOWED_USERS     — optional. Comma-separated UPNs allowed to call.
 *   PORTAL_ALLOWED_GROUPS    — optional. Comma-separated group object IDs allowed.
 *   PORTAL_AUTH_DISABLED     — optional. Set to "true" to bypass auth entirely.
 *                              Only intended for local development; logs a loud
 *                              warning at startup.
 */

import { createRemoteJWKSet, jwtVerify } from "jose";

const AUTH_DISABLED = String(process.env.PORTAL_AUTH_DISABLED || "").toLowerCase() === "true";
const TENANT_ID = process.env.AZURE_TENANT_ID || process.env.PP_TENANT_ID;
const AUDIENCE = process.env.PORTAL_API_AUDIENCE || process.env.AZURE_CLIENT_ID || process.env.PP_CLIENT_ID;

const ALLOWED_USERS = new Set(
  (process.env.PORTAL_ALLOWED_USERS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
const ALLOWED_GROUPS = new Set(
  (process.env.PORTAL_ALLOWED_GROUPS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

let jwks = null;
function getJwks() {
  if (jwks) return jwks;
  if (!TENANT_ID) {
    throw new Error("AZURE_TENANT_ID is required to validate portal API tokens.");
  }
  jwks = createRemoteJWKSet(
    new URL(`https://login.microsoftonline.com/${encodeURIComponent(TENANT_ID)}/discovery/v2.0/keys`),
  );
  return jwks;
}

function expectedIssuers() {
  return [
    `https://login.microsoftonline.com/${TENANT_ID}/v2.0`,
    `https://sts.windows.net/${TENANT_ID}/`,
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

export function authConfigSummary() {
  return {
    enabled: !AUTH_DISABLED,
    tenantConfigured: !!TENANT_ID,
    audienceConfigured: !!AUDIENCE,
    userAllowlistSize: ALLOWED_USERS.size,
    groupAllowlistSize: ALLOWED_GROUPS.size,
  };
}

export function requireAuth() {
  if (AUTH_DISABLED) {
    console.warn(
      "⚠️  PORTAL_AUTH_DISABLED=true — API auth middleware is OFF. " +
      "This must NEVER be used outside local development.",
    );
    return (_req, _res, next) => next();
  }

  if (!TENANT_ID || !AUDIENCE) {
    // Fail closed: refuse every /api/* request if we can't validate tokens.
    console.error(
      "❌ Portal auth misconfigured: AZURE_TENANT_ID and PORTAL_API_AUDIENCE " +
      "(or AZURE_CLIENT_ID) are required. All /api/* requests will be rejected.",
    );
    return (req, res, next) => {
      if (isAuthExempt(req) || isCaptureCompanionRequest(req)) return next();
      res.status(500).json({ error: "Portal authentication is not configured on the server." });
    };
  }

  const issuers = expectedIssuers();
  const jwkSet = getJwks();

  return async (req, res, next) => {
    if (isAuthExempt(req) || isCaptureCompanionRequest(req)) return next();

    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (!token || !/^Bearer$/i.test(scheme)) {
      res.set("WWW-Authenticate", `Bearer realm="portal", error="invalid_request"`);
      return res.status(401).json({ error: "Missing bearer token" });
    }

    try {
      const { payload } = await jwtVerify(token, jwkSet, {
        audience: AUDIENCE,
        issuer: issuers,
      });

      // Optional allowlists
      if (ALLOWED_USERS.size > 0) {
        const upn = String(payload.preferred_username || payload.upn || payload.email || "").toLowerCase();
        if (!upn || !ALLOWED_USERS.has(upn)) {
          return res.status(403).json({ error: "User is not authorized to use this portal." });
        }
      }
      if (ALLOWED_GROUPS.size > 0) {
        const groups = Array.isArray(payload.groups) ? payload.groups : [];
        if (!groups.some((g) => ALLOWED_GROUPS.has(String(g)))) {
          return res.status(403).json({ error: "User is not in an authorized group." });
        }
      }

      req.user = {
        oid: payload.oid,
        tid: payload.tid,
        upn: payload.preferred_username || payload.upn || payload.email || null,
        name: payload.name || null,
      };
      next();
    } catch (err) {
      res.set("WWW-Authenticate", `Bearer realm="portal", error="invalid_token"`);
      return res.status(401).json({ error: `Invalid bearer token: ${err.message}` });
    }
  };
}
