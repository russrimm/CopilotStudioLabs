#!/usr/bin/env node
/**
 * Class readiness check, layer 1: run it on a computer like a learner's, on the workshop network, before the workshop.
 * It checks three things and prints PASS, FIX, or NOT RUN for each, with the Microsoft Learn page behind it:
 *
 *   1. The browser: Copilot Studio needs Microsoft Edge or Google Chrome 122 or later, Firefox 127 or later, or Safari 17
 *      or later (Learn: Get access to Copilot Studio, read 2026-12-07).
 *   2. The hosts: that the computer can open a secure connection (TLS on port 443) to the sign-in and service addresses
 *      Learn names, and to the addresses the lab's checklist lists.
 *   3. A WebSocket: that a WebSocket connection can open from this network, to an address you give.
 *
 * It needs only Node 22 or later. It is one file: copy it to the computer you want to test. It reads and writes nothing
 * except what it prints, and it sends nothing anywhere but the TLS handshake to each host (and the WebSocket you name).
 *
 *   node tools/lab-builder/class-readiness.mjs
 *   node tools/lab-builder/class-readiness.mjs --lab path/to/lab-folder --host contoso.sharepoint.com
 *   node tools/lab-builder/class-readiness.mjs --browser "Edge 131" --websocket-url wss://example.test/echo --json
 *
 * IMPORTANT. The Copilot Studio allow list for the commercial cloud is NOT confirmed complete on Microsoft Learn: the
 * addresses below are the ones Learn names (the Copilot Studio service addresses on the US Government page, shown
 * "for contextual reference", and the Microsoft 365 sign-in and Graph addresses), so a PASS here does not prove that nothing
 * else is blocked. Node does not read your browser's proxy settings, so on a network that needs a proxy a FIX here can
 * differ from what the browser sees: confirm in a browser.
 *
 * Flags:
 *   --lab <folder>          a generated lab's folder: also check the addresses its Prerequisites checklist lists
 *   --host <name>           another address to check (repeat it), for example your tenant's SharePoint address
 *   --browser <text>        the browser and version, when it cannot be detected, for example "Chrome 124.0"
 *   --websocket-url <url>   a ws:// or wss:// address to open a WebSocket to
 *   --timeout <ms>          wait this long for each check (default 8000)
 *   --json                  print the results as JSON
 *   --help
 *
 * Exit code: 0 when nothing is FIX, 1 when something is FIX, 2 for a usage error.
 */

import dns from "node:dns/promises";
import tls from "node:tls";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CHECKED_ON = "2026-12-07";
export const LEARN = Object.freeze({
  browsers: "https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-subscriptions",
  serviceUrls: "https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-gcc",
  m365Urls: "https://learn.microsoft.com/microsoft-365/enterprise/urls-and-ip-address-ranges",
});

/** The smallest version each browser needs (Learn: Get access to Copilot Studio, Prerequisites). */
export const BROWSER_MINIMUMS = Object.freeze([
  { id: "edge", name: "Microsoft Edge", min: 122 },
  { id: "chrome", name: "Google Chrome", min: 122 },
  { id: "firefox", name: "Mozilla Firefox", min: 127 },
  { id: "safari", name: "Apple Safari", min: 17 },
]);

/**
 * The addresses Learn names for signing in and for Copilot Studio. Each carries the page it comes from.
 * The Learn table also lists api.powerva.microsoft.com, but on 2026-12-07 a DNS query for that bare name answered "does not
 * exist", so testing it would give a false FIX. Allow it in the proxy as Learn says; add the exact name your tenant's
 * agents use with --host to test it.
 */
export const NAMED_HOSTS = Object.freeze([
  { host: "login.microsoftonline.com", why: "sign-in", learn: LEARN.m365Urls },
  { host: "login.microsoft.com", why: "sign-in", learn: LEARN.m365Urls },
  { host: "graph.microsoft.com", why: "Microsoft Graph", learn: LEARN.m365Urls },
  { host: "copilotstudio.microsoft.com", why: "the Copilot Studio site", learn: LEARN.serviceUrls },
  { host: "make.powerapps.com", why: "Power Apps, where agents and flows are made", learn: LEARN.serviceUrls },
  { host: "flow.microsoft.com", why: "Power Automate flows", learn: LEARN.serviceUrls },
  { host: "admin.powerplatform.microsoft.com", why: "the Power Platform admin center", learn: LEARN.serviceUrls },
]);

const HOST_RE = /^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;

const result = (fields) => ({ status: "notrun", detail: "", fix: "", learn: "", ...fields });

// ── Browser ─────────────────────────────────────────────────────────────────

/** "Edge 131.0.2903.51", "Google Chrome 124.0.6367.60", or "Mozilla Firefox 128.0": the browser and its major version, or null. */
export function parseBrowserVersion(text) {
  const raw = String(text || "");
  const match = /(edge|edg|chrome|chromium|firefox|safari)\D{0,12}?(\d{1,3})(?:[.\d]*)/i.exec(raw);
  if (!match) return null;
  const word = match[1].toLowerCase();
  const id = word === "edg" ? "edge" : word === "chromium" ? "chrome" : word;
  return { id, major: Number(match[2]), text: raw.trim() };
}

const run = (file, args, timeoutMs = 4000) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => resolve(err ? "" : String(stdout)));
  });

/**
 * The browsers this computer has, found the way the system keeps them: the Windows registry, the macOS application
 * bundles, or the command on the path. It can miss a browser: say it with --browser when it does.
 *
 * @param {object} [options] `{ platform, exec }` (`exec(file, args)` resolves to the command's output); both are replaceable for tests
 */
export async function detectBrowsers({ platform = process.platform, exec = run } = {}) {
  const found = [];
  const add = (id, text) => {
    const parsed = parseBrowserVersion(`${id} ${text}`);
    if (parsed && parsed.major) found.push({ id, major: parsed.major, text: String(text).trim() });
  };
  if (platform === "win32") {
    const reg = async (key, value) => {
      const out = await exec("reg", ["query", key, "/v", value]);
      return /REG_SZ\s+(.+)/.exec(out)?.[1]?.trim() || "";
    };
    const edge = (await reg("HKCU\\Software\\Microsoft\\Edge\\BLBeacon", "version")) || (await reg("HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{56EB18F8-B008-4CBD-B6D2-8C97FE7E9062}", "pv"));
    if (edge) add("edge", edge);
    const chrome = await reg("HKCU\\Software\\Google\\Chrome\\BLBeacon", "version");
    if (chrome) add("chrome", chrome);
    const firefox = (await reg("HKLM\\SOFTWARE\\Mozilla\\Mozilla Firefox", "CurrentVersion")) || (await reg("HKCU\\SOFTWARE\\Mozilla\\Mozilla Firefox", "CurrentVersion"));
    if (firefox) add("firefox", firefox);
  } else if (platform === "darwin") {
    const bundles = [
      ["edge", "/Applications/Microsoft Edge.app/Contents/Info.plist"],
      ["chrome", "/Applications/Google Chrome.app/Contents/Info.plist"],
      ["firefox", "/Applications/Firefox.app/Contents/Info.plist"],
      ["safari", "/Applications/Safari.app/Contents/Info.plist"],
    ];
    for (const [id, plist] of bundles) {
      const version = (await exec("defaults", ["read", plist, "CFBundleShortVersionString"])).trim();
      if (version) add(id, version);
    }
  } else {
    for (const [id, command] of [["edge", "microsoft-edge"], ["chrome", "google-chrome"], ["chrome", "chromium"], ["firefox", "firefox"]]) {
      const out = (await exec(command, ["--version"])).trim();
      if (out) add(id, out);
    }
  }
  return found;
}

/** PASS when a supported browser at or above its minimum is present; FIX when browsers were found but all are too old; NOT RUN when none could be told. */
export function checkBrowser({ detected = [], stated = null } = {}) {
  const learn = LEARN.browsers;
  const list = stated ? [stated] : detected;
  const need = "Copilot Studio needs Microsoft Edge or Google Chrome 122 or later, Firefox 127 or later, or Safari 17 or later.";
  if (!list.length) {
    return result({
      id: "browser",
      label: "Browser",
      status: "notrun",
      detail: `No supported browser could be detected. ${need}`,
      fix: "Open edge://version or chrome://version, or run this with --browser \"Edge 131\" to say which one learners use.",
      learn,
    });
  }
  const verdicts = list.map((b) => {
    const rule = BROWSER_MINIMUMS.find((m) => m.id === b.id);
    return { b, rule, ok: Boolean(rule) && b.major >= rule.min };
  });
  const good = verdicts.find((v) => v.ok);
  if (good) {
    return result({ id: "browser", label: "Browser", status: "pass", detail: `${good.rule.name} ${good.b.major} is installed (it needs ${good.rule.min} or later).`, learn });
  }
  const old = verdicts.map((v) => (v.rule ? `${v.rule.name} ${v.b.major} (needs ${v.rule.min})` : `${v.b.id} (not a supported browser)`)).join("; ");
  return result({ id: "browser", label: "Browser", status: "fix", detail: `Every browser found is too old or not supported: ${old}.`, fix: `Update the browser. ${need}`, learn });
}

// ── Hosts ───────────────────────────────────────────────────────────────────

const tlsConnect = ({ host, port, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = tls.connect({ host, port, servername: host }, () => {
      const ms = Date.now() - started;
      socket.end();
      resolve({ ms });
    });
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(Object.assign(new Error("no answer in time"), { code: "ETIMEDOUT" }));
    });
    socket.on("error", reject);
  });

const CERT_CODES = new Set(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_HAS_EXPIRED", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID"]);

/**
 * Can this computer open a secure connection (TLS, port 443) to the address? A name with a wildcard cannot be tested without
 * the part the wildcard stands for, so it is NOT RUN, with the way to test it.
 *
 * @param {object} input `{ host, why, learn, port, timeoutMs, lookup, connect }`; `lookup` and `connect` are replaceable for tests
 */
export async function checkHost({ host, why = "", learn = "", port = 443, timeoutMs = 8000, lookup = dns.lookup, connect = tlsConnect } = {}) {
  const base = { id: `host:${host}`, label: `Address ${host}${why ? ` (${why})` : ""}`, learn };
  if (!HOST_RE.test(host)) return result({ ...base, status: "notrun", detail: "This is not an address that can be tested.", fix: "" });
  if (host.startsWith("*.")) {
    return result({ ...base, status: "notrun", detail: "This address has a wildcard, so it cannot be tested without the part the wildcard stands for.", fix: `Run this again with --host <your name>${host.slice(1)} to test your own address.` });
  }
  try {
    await lookup(host);
  } catch (err) {
    return result({ ...base, status: "fix", detail: `The name does not resolve (${err.code || err.message}).`, fix: `Ask the network contact to let this computer resolve and reach ${host} over HTTPS (port 443).` });
  }
  try {
    const { ms } = await connect({ host, port, timeoutMs });
    return result({ ...base, status: "pass", detail: `A secure connection opened in ${ms} ms.` });
  } catch (err) {
    const code = err.code || err.message;
    const cert = CERT_CODES.has(code);
    return result({
      ...base,
      status: "fix",
      detail: cert ? `The address answered, but its certificate was not trusted (${code}). A network device that inspects traffic can cause this.` : `No secure connection opened (${code}).`,
      fix: cert ? `Ask the network contact to let ${host} through without changing its certificate.` : `Ask the network contact to allow outbound HTTPS (port 443) to ${host}.`,
    });
  }
}

// ── WebSocket ───────────────────────────────────────────────────────────────

/** Opens a WebSocket to the address you give. With no address, or with no WebSocket in this Node, it says so (NOT RUN). */
export function checkWebSocket({ url = "", timeoutMs = 8000, WebSocketImpl = globalThis.WebSocket } = {}) {
  const base = { id: "websocket", label: "WebSocket" };
  if (!url) {
    return Promise.resolve(
      result({ ...base, status: "notrun", detail: "No address was given. Learn names no public WebSocket test address for Copilot Studio.", fix: "Run this again with --websocket-url wss://<an address that accepts WebSocket connections>, such as a test endpoint of your own." }),
    );
  }
  if (!/^wss?:\/\//i.test(url)) return Promise.resolve(result({ ...base, status: "notrun", detail: "The address must start with ws:// or wss://." }));
  if (typeof WebSocketImpl !== "function") {
    return Promise.resolve(result({ ...base, status: "notrun", detail: "This version of Node has no WebSocket client.", fix: "Use Node 22 or later." }));
  }
  return new Promise((resolve) => {
    let settled = false;
    let socket;
    const done = (fields) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        /* already closed */
      }
      resolve(result({ ...base, ...fields }));
    };
    const timer = setTimeout(() => done({ status: "fix", detail: "No WebSocket opened in time.", fix: "Ask the network contact to allow WebSocket connections (an HTTP upgrade on port 443) to the address." }), timeoutMs);
    try {
      socket = new WebSocketImpl(url);
    } catch (err) {
      return done({ status: "fix", detail: `The WebSocket could not start (${err.message}).`, fix: "Check the address." });
    }
    socket.addEventListener("open", () => done({ status: "pass", detail: "A WebSocket connection opened." }));
    socket.addEventListener("error", () => done({ status: "fix", detail: "The WebSocket connection failed.", fix: "Ask the network contact to allow WebSocket connections (an HTTP upgrade on port 443) to the address." }));
    socket.addEventListener("close", () => done({ status: "fix", detail: "The WebSocket closed before it opened.", fix: "Ask the network contact to allow WebSocket connections to the address." }));
  });
}

// ── The run ─────────────────────────────────────────────────────────────────

/** Add up the results. `go` is true only when nothing is FIX and nothing is NOT RUN that the run was asked to cover. */
export function summarize(results) {
  const count = (status) => results.filter((r) => r.status === status).length;
  const pass = count("pass");
  const fix = count("fix");
  const notRun = count("notrun");
  return { pass, fix, notRun, total: results.length, go: fix === 0 && pass > 0 };
}

/**
 * @param {object} input
 * @param {string[]} [input.hosts] extra addresses to check
 * @param {string[]} [input.labHosts] addresses the lab's checklist lists (wildcards included)
 * @param {string} [input.browser] a browser the person states, for example "Chrome 124"
 * @param {string} [input.websocketUrl]
 * @param {number} [input.timeoutMs]
 * @param {object} [input.io] replaceable pieces for tests: `{ detect, lookup, connect, WebSocketImpl }`
 */
export async function runChecks({ hosts = [], labHosts = [], browser = "", websocketUrl = "", timeoutMs = 8000, io = {} } = {}) {
  const results = [];
  const stated = browser ? parseBrowserVersion(browser) : null;
  if (browser && !stated) {
    results.push(result({ id: "browser", label: "Browser", status: "notrun", detail: `"${browser}" is not a browser and version this check knows.`, fix: "Say it like \"Edge 131\", \"Chrome 124\", \"Firefox 128\", or \"Safari 17\".", learn: LEARN.browsers }));
  } else {
    const detected = stated ? [] : await (io.detect ? io.detect() : detectBrowsers());
    results.push(checkBrowser({ detected, stated }));
  }
  const seen = new Set();
  const list = [
    ...NAMED_HOSTS,
    ...labHosts.map((host) => ({ host, why: "listed in the lab's Prerequisites checklist", learn: "" })),
    ...hosts.map((host) => ({ host, why: "added with --host", learn: "" })),
  ].filter((h) => {
    const key = String(h.host).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const entry of list) results.push(await checkHost({ ...entry, timeoutMs, lookup: io.lookup || dns.lookup, connect: io.connect || tlsConnect }));
  results.push(await checkWebSocket({ url: websocketUrl, timeoutMs, WebSocketImpl: io.WebSocketImpl || globalThis.WebSocket }));
  return { checkedOn: CHECKED_ON, results, summary: summarize(results) };
}

export const ALLOW_LIST_NOTE =
  "The Copilot Studio allow list for the commercial cloud is NOT confirmed complete on Microsoft Learn. These are the addresses Learn names, so a PASS here does not prove that nothing else is blocked.";

/** The report as plain text: one line per check, the fix and the Learn page under it, then the total. */
export function formatReport(report) {
  const label = { pass: "PASS   ", fix: "FIX    ", notrun: "NOT RUN" };
  const lines = ["Class readiness check (local). Run it on a computer like a learner's, on the workshop network.", ""];
  for (const r of report.results) {
    lines.push(`${label[r.status]} ${r.label}`);
    if (r.detail) lines.push(`        ${r.detail}`);
    if (r.fix && r.status !== "pass") lines.push(`        To fix: ${r.fix}`);
    if (r.learn) lines.push(`        Learn: ${r.learn}`);
  }
  const s = report.summary;
  lines.push("", `${s.pass} PASS, ${s.fix} FIX, ${s.notRun} NOT RUN, of ${s.total}.`, s.go ? "GO for this computer: nothing to fix." : s.fix ? "NO-GO for this computer: fix the lines above, then run it again." : "Nothing is FIX, but too little was checked to say GO.", "", ALLOW_LIST_NOTE, "Node does not read your browser's proxy settings; on a network that needs a proxy, confirm a FIX in a browser.");
  return `${lines.join("\n")}\n`;
}

// ── Command line ────────────────────────────────────────────────────────────

const FLAGS = new Set(["lab", "host", "browser", "websocket-url", "timeout", "json", "help"]);

export function parseArgs(argv) {
  const out = { hosts: [] };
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
    if (key === "host") out.hosts.push(value.trim());
    else out[key] = value;
  }
  if (out.timeout !== undefined && !(Number(out.timeout) >= 500 && Number(out.timeout) <= 120000)) throw new Error("--timeout must be between 500 and 120000 (milliseconds).");
  return out;
}

/** The addresses a lab's Prerequisites checklist lists, read with the portal's own builder when this file sits in the repository. */
async function labHostsFrom(folder) {
  const dir = path.resolve(folder);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const markdown = fs.readFileSync(path.join(dir, "index.md"), "utf8");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const modulePath = path.resolve(here, "..", "..", "portal", "lib", "lab-builder", "prereq-checklist.js");
  if (!fs.existsSync(modulePath)) throw new Error("--lab needs this file to sit in the repository (tools/lab-builder), next to portal/lib.");
  const { buildPrerequisitesChecklist } = await import(pathToFileURL(modulePath).href);
  const checklist = buildPrerequisitesChecklist({ manifest, markdown });
  return checklist.sections.filter((s) => s.id === "network").flatMap((s) => s.items.map((i) => i.title)).filter((t) => HOST_RE.test(t));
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
    console.log("Check that this computer is ready for the workshop: its browser, the addresses it must reach, and a WebSocket.\nRun with no flags, or see the top of this file for the flags.");
    return 0;
  }
  let labHosts = [];
  try {
    if (flags.lab) labHosts = await labHostsFrom(flags.lab);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 2;
  }
  const report = await runChecks({ hosts: flags.hosts, labHosts, browser: flags.browser || "", websocketUrl: flags["websocket-url"] || "", timeoutMs: flags.timeout ? Number(flags.timeout) : 8000 });
  process.stdout.write(flags.json ? `${JSON.stringify({ ...report, platform: os.platform(), note: ALLOW_LIST_NOTE }, null, 2)}\n` : formatReport(report));
  return report.summary.fix ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main();
}
