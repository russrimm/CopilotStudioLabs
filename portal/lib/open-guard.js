/**
 * The two checks that keep an open portal from being exposed by accident.
 *
 * 1. Open-mode guard. "Open" means sign-in is off (PORTAL_AUTH_DISABLED=true). That is fine on the computer you work on
 *    (the server listens on a loopback address, so only that computer can reach it). It is not fine on an address other
 *    computers can reach, because anyone who finds the address can read, change and delete every lab. So the server
 *    refuses to start in that combination unless the person running it names the risk on purpose with
 *    PORTAL_ALLOW_OPEN=true.
 * 2. Host check. When the server listens on a loopback address only, a web page on the internet can still try to reach it
 *    through DNS rebinding (its own name is made to point at 127.0.0.1). Such a request carries the attacker's name in the
 *    Host header, so only localhost, 127.0.0.1 and [::1] are answered. A tunnel or proxy name can be added on purpose with
 *    PORTAL_ALLOWED_HOSTS.
 */

import { isLoopbackBind } from "./ai/access.js";

/** true or false for the words "true" and "false" (any case), otherwise undefined. */
export function envFlag(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "true") return true;
  if (text === "false") return false;
  return undefined;
}

/**
 * Where the portal stands on sign-in, given where it listens.
 *
 * @returns {{state: "signed-in" | "local" | "open" | "refused", ok: boolean, message: string}}
 *   `state` is "signed-in" (sign-in is on), "local" (sign-in is off, loopback only), "open" (sign-in is off, reachable,
 *   and PORTAL_ALLOW_OPEN=true was set) or "refused" (sign-in is off, reachable, and nothing says that is on purpose).
 */
export function evaluateOpenMode({ host, authDisabled, allowOpen }) {
  const listensOn = String(host ?? "").trim() || "127.0.0.1";
  if (!authDisabled) return { state: "signed-in", ok: true, message: "" };
  if (isLoopbackBind(listensOn)) return { state: "local", ok: true, message: "" };
  if (allowOpen === true) {
    return {
      state: "open",
      ok: true,
      message:
        `OPEN MODE: sign-in is off and the portal listens on ${listensOn}, which other computers can reach. ` +
        "Anyone who has the address can read, change and delete every lab and picture, and can pair a computer to capture pictures. " +
        "PORTAL_ALLOW_OPEN=true is set, so this is allowed. Use it for a short demo only, and turn sign-in on for anything else " +
        "(see docs/portal-sign-in-runbook.md).",
    };
  }
  return {
    state: "refused",
    ok: false,
    message:
      `Refusing to start: sign-in is off (PORTAL_AUTH_DISABLED=true) and the portal would listen on ${listensOn}, ` +
      "which other computers can reach. Anyone who has the address could read, change and delete every lab. " +
      "Pick one: turn sign-in on, listen on 127.0.0.1 (HOST=127.0.0.1), or, for a demo that you accept is open to " +
      "anyone with the address, set PORTAL_ALLOW_OPEN=true.",
  };
}

/** The extra Host values a person allowed on purpose (PORTAL_ALLOWED_HOSTS, comma-separated names, with or without a port). */
export function parseAllowedHosts(raw) {
  return String(raw ?? "")
    .split(",")
    .map((item) => hostnameOf(item))
    .filter(Boolean);
}

/** The name in a Host header: lower case, no port, no brackets around an IPv6 address. */
export function hostnameOf(hostHeader) {
  const value = String(hostHeader ?? "").trim().toLowerCase();
  if (!value) return "";
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracket) return bracket[1];
  return value.replace(/:\d+$/, "");
}

const LOOPBACK_HOST_NAMES = new Set(["localhost", "127.0.0.1", "::1"]);

/** True when the Host header names this computer (or a name the person allowed on purpose). */
export function isAllowedHostHeader(hostHeader, extraHosts = []) {
  const name = hostnameOf(hostHeader);
  if (!name) return false;
  return LOOPBACK_HOST_NAMES.has(name) || extraHosts.includes(name);
}

/**
 * Express middleware: when the server listens on loopback only, answer a request only if its Host header names this
 * computer. Does nothing on a reachable address, where the Host header is the platform's business.
 */
export function createHostGuard({ bindHost, extraHosts = [] }) {
  if (!isLoopbackBind(bindHost)) return (_req, _res, next) => next();
  return (req, res, next) => {
    if (isAllowedHostHeader(req.headers.host, extraHosts)) return next();
    return res.status(421).json({
      error: "This portal only answers to localhost, 127.0.0.1 and [::1]. Open it from the computer that runs it.",
    });
  };
}
