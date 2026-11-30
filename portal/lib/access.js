/**
 * Who may use the administrator parts of the portal, and which optional parts are switched on.
 *
 * Administrator routes (Azure provisioning, Key Vault, Power Platform, approval decisions, the assistant's connection
 * settings, the full configuration view) answer 403 to anyone who is not a portal administrator (see isAdmin in
 * lib/require-auth.js: the Portal.Admin role, PORTAL_ADMIN_USERS, PORTAL_ADMIN_GROUPS; on your own computer with sign-in off,
 * you).
 *
 * Two routes also need a switch, because they spend the portal's own Azure or mail credentials:
 *   ENABLE_AZURE_DEPLOY   Azure provisioning (/api/provision) and Key Vault (/api/keyvault)
 *   ENABLE_GRAPH_EMAIL    sending labs by email (/api/email)
 * An explicit true or false always wins. Left unset, a switch is ON only for a portal that listens on a loopback address
 * (your own computer) and is not behind Container Apps sign-in, and OFF for anything deployed. A route that is switched off
 * answers 404 with one sentence, whoever asks.
 */

import { isLoopbackBind } from "./ai/access.js";
import { envFlag } from "./open-guard.js";

export const FEATURES = {
  azureDeploy: { env: "ENABLE_AZURE_DEPLOY", off: "Azure provisioning is not turned on for this portal." },
  graphEmail: { env: "ENABLE_GRAPH_EMAIL", off: "Sending labs by email is not turned on for this portal." },
};

/** Is an optional part on? `explicit` is the environment value, `local` whether this is a portal on its owner's computer. */
export function featureEnabled(name, { env = process.env, authMode = "bearer", bindHost } = {}) {
  const feature = FEATURES[name];
  if (!feature) throw new Error(`Unknown feature: ${name}`);
  const explicit = envFlag(env[feature.env]);
  if (explicit !== undefined) return explicit;
  return isLoopbackBind(bindHost ?? env.HOST ?? "127.0.0.1") && authMode !== "container-apps";
}

/**
 * The gates for one portal. `auth` is the object createAuth() returns.
 * @param {{auth: {config: {mode: string, disabled: boolean}, isAdmin: (req: object) => boolean}, env?: object}} options
 */
export function createGates({ auth, env = process.env }) {
  const bindHost = env.HOST ?? "127.0.0.1";
  const enabled = (name) => featureEnabled(name, { env, authMode: auth.config.mode, bindHost });

  const adminRequired = (res) => res.status(403).json({ error: "This needs a portal administrator.", code: "admin-required" });

  function requireAdmin(req, res, next) {
    if (auth.isAdmin(req)) return next();
    return adminRequired(res);
  }

  /** Middleware: the route needs the switch on (404 and one sentence when it is off). */
  function requireFeature(name) {
    return (_req, res, next) => {
      if (enabled(name)) return next();
      return res.status(404).json({ error: FEATURES[name].off, code: "feature-off" });
    };
  }

  /** Middleware: anyone signed in may read, only an administrator may change. */
  function requireAdminToWrite(req, res, next) {
    if (req.method === "GET" || req.method === "HEAD") return next();
    return requireAdmin(req, res, next);
  }

  return {
    enabled,
    features: () => ({ azureDeploy: enabled("azureDeploy"), graphEmail: enabled("graphEmail") }),
    isAdmin: (req) => auth.isAdmin(req),
    /** The person at the keyboard of the computer that runs the portal, with sign-in off. */
    isLocalAdmin: (req) => auth.config.disabled && auth.isAdmin(req),
    requireAdmin,
    requireAdminToWrite,
    requireFeature,
  };
}
