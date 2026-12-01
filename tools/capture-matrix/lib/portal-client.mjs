// A small client for the portal's own routes: the ones the Build a Lab wizard and the Screenshot Center call. It never keeps or prints a
// header, a cookie, or a body it did not ask for. The portal's private caller id (the `X-Client-Id` the browser sends, which decides whose
// companion may take a capture) is held in memory and sent as a header, and nowhere else.

import { scrub } from "./redact.mjs";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export class ClientError extends Error {
  constructor(message) {
    super(message);
    this.name = "ClientError";
  }
}

/** Check a portal address. Only the computer's own portal is allowed unless the caller says otherwise on purpose. */
export function describePortal(raw, { allowRemote = false } = {}) {
  let url;
  try {
    url = new URL(String(raw || ""));
  } catch {
    throw new ClientError("The portal address is not a web address. Use something like http://127.0.0.1:3005.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new ClientError("The portal address must start with http:// or https://.");
  const loopback = LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
  if (!loopback && !allowRemote) throw new ClientError("This tool only talks to a portal running on this computer. Pass --allow-remote if you really mean another one.");
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return { origin: url.origin, kind: loopback ? "loopback" : "remote", port: loopback ? port : null };
}

/**
 * @param {{base: string, clientId?: string|null, fetchImpl?: typeof fetch, timeoutMs?: number, allowRemote?: boolean}} options
 */
export function createPortalClient({ base, clientId = null, fetchImpl = globalThis.fetch, timeoutMs = 60_000, allowRemote = false }) {
  const portal = describePortal(base, { allowRemote });

  /** @returns {Promise<{status: number, body: object|null, retryAfterSec: number|null, error?: string}>} status 0 means the portal could not be reached */
  async function call(method, route, json, { timeoutMs: limit = timeoutMs, signal = null } = {}) {
    const headers = { Accept: "application/json" };
    if (json !== undefined) headers["Content-Type"] = "application/json";
    if (clientId) headers["X-Client-Id"] = clientId;
    const signals = [AbortSignal.timeout(limit), ...(signal ? [signal] : [])];
    try {
      const res = await fetchImpl(`${portal.origin}${route}`, {
        method,
        headers,
        body: json === undefined ? undefined : JSON.stringify(json),
        signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
      });
      let body = null;
      try {
        body = JSON.parse(await res.text());
      } catch {
        body = null;
      }
      const retry = Number.parseInt(res.headers?.get?.("retry-after") ?? "", 10);
      return { status: res.status, body: body && typeof body === "object" ? body : null, retryAfterSec: Number.isFinite(retry) ? retry : null };
    } catch (err) {
      return { status: 0, body: null, retryAfterSec: null, error: scrub(err?.name === "TimeoutError" ? "The portal did not answer in time." : err?.name === "AbortError" ? "The request was stopped." : "The portal could not be reached.", 120) };
    }
  }

  const enc = encodeURIComponent;
  return {
    portal,
    hasClientId: Boolean(clientId),
    health: () => call("GET", "/healthz", undefined, { timeoutMs: 8000 }),
    status: () => call("GET", "/api/capture/status", undefined, { timeoutMs: 15_000 }),
    consent: () => call("GET", "/api/capture/consent", undefined, { timeoutMs: 15_000 }),
    recommend: (body, opts) => call("POST", "/api/lab-builder/recommend", body, { timeoutMs: 30_000, ...opts }),
    generate: (body, opts) => call("POST", "/api/lab-builder/generate", body, { timeoutMs: 15 * 60_000, ...opts }),
    dryPlan: (labId, scope = "all", opts) => call("POST", "/api/capture/dry-plan", { target: { type: "lab", labId }, scope: { mode: scope } }, { timeoutMs: 30_000, ...opts }),
    createJob: (body, opts) => call("POST", "/api/capture/jobs", body, { timeoutMs: 60_000, ...opts }),
    getJob: (jobId, opts) => call("GET", `/api/capture/jobs/${enc(jobId)}`, undefined, { timeoutMs: 20_000, ...opts }),
    cancelJob: (jobId, opts) => call("POST", `/api/capture/jobs/${enc(jobId)}/cancel`, {}, { timeoutMs: 20_000, ...opts }),
    listLabs: (opts) => call("GET", "/api/lab-builder/generated", undefined, { timeoutMs: 30_000, ...opts }),
    deleteLab: (labId, opts) => call("DELETE", `/api/lab-builder/generated/${enc(labId)}`, undefined, { timeoutMs: 60_000, ...opts }),
  };
}
