// Opening Edge or Chrome the way a person does, then connecting to it.
//
// Playwright's own launcher starts the browser with automation switches (one that shows the "controlled by automated
// test software" bar, one that turns extensions off, a fresh profile, and more). Some organizations' device-based sign-in
// (Conditional Access that wants a managed or compliant device, Windows account single sign-on) does not work in a
// browser started that way, so the sign-in bounces. This launcher ("attach") starts the installed browser as an ordinary
// process with its own dedicated profile folder and a debugging port that listens only on this computer, then connects
// Playwright to it over that port. The person signs in by hand in a normal window.
//
// This is not a disguise: it does not hide automation, change what the browser reports about itself, or work around
// any protection. It just does not add switches that change how a managed browser behaves.
//
// Safety: the port is random, bound to 127.0.0.1, and closed when the browser exits; a profile folder is used by one
// companion at a time; the browser process is ended when the companion closes it, stops, or crashes; and while it runs the
// profile folder holds a small record of the browser's process number and port (see profile-guard.mjs), which is how a
// browser left behind by a crash is recognized as this companion's own and used again instead of started twice.
//
// Why a port and not a pipe (security finding S16, decided): Playwright's own launcher (--launch=playwright) talks to its browser over
// --remote-debugging-pipe and opens no port, but it refuses any other debugging switch and starts the browser with the automation
// switches this launcher exists to avoid. `connectOverCDP` can only connect to an address, so an ordinary browser process needs a
// debugging port. The port is picked by the operating system on every start, listens on this computer only, is never opened to web pages
// (no --remote-allow-origins), and goes away with the browser. A person who does not want a port runs with --launch=playwright.

import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

import { COMPANION_LOCK_FILE, PROFILE_IN_USE_EXIT_CODE, clearBrowserRecord, pidIsAlive, writeBrowserRecord } from "./profile-guard.mjs";

export const LAUNCH_CHOICES = Object.freeze(["auto", "attach", "playwright"]);
export const LOCK_FILE = COMPANION_LOCK_FILE;
export { pidIsAlive };

export function parseLaunchChoice(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return { ok: false, error: "--launch needs a value: auto, attach, or playwright." };
  return LAUNCH_CHOICES.includes(text) ? { ok: true, launch: text } : { ok: false, error: `--launch must be auto, attach, or playwright (got "${value}").` };
}

export class AttachError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AttachError";
    this.code = code;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A free port on this computer's loopback address (a random one, picked by the operating system). */
export function freeLoopbackPort({ netModule = net } = {}) {
  return new Promise((resolve, reject) => {
    const server = netModule.createServer();
    server.unref?.();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * The command-line switches for a browser that is started as a normal process with a debugging port.
 * The three "do not slow down hidden windows" switches are there because a window that another window covers is
 * throttled, and a picture of a throttled window can hang (measured with Chrome; Edge was not affected). They change
 * nothing about how the browser identifies itself. `--inprivate` opens Microsoft Edge InPrivate, which has no profile
 * and so does not carry the Windows work account (see browsers.mjs).
 */
export function attachArgs({ dir, port, headless = false, inPrivate = false }) {
  return [
    `--user-data-dir=${dir}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    ...(inPrivate ? ["--inprivate"] : []),
    ...(headless ? ["--headless=new"] : []),
    "about:blank",
  ];
}

// ── One companion per profile ──────────────────────────────────────────────

/**
 * Claim a profile folder for this process. A second companion on the same profile is refused (a browser started on a
 * profile that is already open would just hand the request to the first one and exit).
 */
export function acquireProfileLock(dir, { pid = process.pid, isAlive = pidIsAlive, now = () => Date.now() } = {}) {
  const file = path.join(dir, LOCK_FILE);
  const key = path.resolve(dir);
  fs.mkdirSync(dir, { recursive: true });
  let existing = null;
  try {
    existing = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    existing = null;
  }
  const heldHere = heldDirs.has(key);
  if (heldHere || (existing && Number.isInteger(existing.pid) && existing.pid !== pid && isAlive(existing.pid))) {
    throw new AttachError("PROFILE_IN_USE", "Another companion window is already using this sign-in profile. Close that window (or stop that companion), then try again.");
  }
  heldDirs.add(key);
  fs.writeFileSync(file, JSON.stringify({ pid, startedAt: new Date(now()).toISOString() }), { mode: 0o600 });
  return {
    release() {
      heldDirs.delete(key);
      try {
        const current = JSON.parse(fs.readFileSync(file, "utf8"));
        if (current?.pid === pid) fs.rmSync(file, { force: true });
      } catch {
        // Nothing to release.
      }
    },
  };
}

const heldDirs = new Set();

// ── Starting and stopping ──────────────────────────────────────────────────

const live = new Set();
let exitHookInstalled = false;

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // The last chance: if the companion stops or crashes, do not leave a browser with a debugging port behind.
  process.on("exit", () => {
    for (const entry of [...live]) entry.killNow();
  });
  // Closing the console window (SIGHUP on Windows) and a plain stop request (SIGTERM) end the process without a normal exit.
  for (const [signal, code] of [["SIGHUP", 129], ["SIGTERM", 143]]) {
    process.on(signal, () => {
      for (const entry of [...live]) entry.killNow();
      process.exit(code);
    });
  }
}

/** Whether this Playwright module can connect to a running browser. */
export function attachSupported(playwright) {
  return typeof playwright?.chromium?.connectOverCDP === "function";
}

/** Whether attach should be used for this browser: Edge or Chrome, installed, with a Playwright that can connect. */
export function wantsAttach({ launch = "auto", kind, playwright, executable }) {
  if (launch === "playwright") return false;
  if (kind !== "edge" && kind !== "chrome") return false;
  if (!executable) return false;
  return attachSupported(playwright);
}

async function waitForEndpoint({ port, fetchFn, sleep, timeoutMs, pollMs, exited, slackMs = 2000 }) {
  // The wait is bounded by the real clock too: a port that accepts connections but never answers must not stretch it.
  const startedAt = Date.now();
  for (let waited = 0; waited <= timeoutMs && Date.now() - startedAt <= timeoutMs + slackMs; waited += pollMs) {
    const gone = exited();
    if (gone) {
      throw Object.assign(new AttachError("BROWSER_EXITED", `${gone.error ? "The browser could not be started." : "The browser closed right away."} This computer may not allow a browser to listen on a debugging port.`), { exitCode: gone.code ?? null, profileInUse: gone.code === PROFILE_IN_USE_EXIT_CODE });
    }
    try {
      const response = await fetchFn(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout?.(1500) });
      if (response?.ok) {
        const body = await response.json();
        const wsUrl = String(body?.webSocketDebuggerUrl || "");
        const parsed = new URL(wsUrl);
        if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) || Number(parsed.port) !== port) {
          throw new AttachError("NOT_LOOPBACK", "The browser's debugging address was not on this computer, so it was not used.");
        }
        return { wsUrl };
      }
    } catch (err) {
      if (err instanceof AttachError) throw err;
      // Not listening yet.
    }
    await sleep(pollMs);
  }
  throw new AttachError("NO_DEBUG_PORT", "The browser did not open its debugging port in time.");
}

/**
 * A browser with a brand-new profile opens, closes, and replaces its own first tabs during its first seconds. A page
 * picked up in that moment can be closed under the companion ("Target page ... has been closed"). Wait until the number
 * of open tabs has stopped changing, so the page the companion picks is one that stays.
 */
export async function settleTabs(context, { sleep = defaultSleep, stableMs = 1500, maxMs = 6000, stepMs = 250, trace = null } = {}) {
  const count = () => {
    try {
      return context.pages().filter((p) => !(typeof p.isClosed === "function" && p.isClosed())).length;
    } catch {
      return -1;
    }
  };
  let last = count();
  let quiet = 0;
  let waited = 0;
  while (waited < maxMs && quiet < stableMs) {
    await sleep(stepMs);
    waited += stepMs;
    const now = count();
    quiet = now === last ? quiet + stepMs : 0;
    last = now;
  }
  trace?.event("attach-tabs-settled", { tabs: last, waitedMs: waited, settled: quiet >= stableMs });
  return { tabs: last, settled: quiet >= stableMs };
}

/**
 * Close the tabs a browser opened on its own (its welcome and what's-new pages, a new tab page) so the person and the
 * capture only see the page the companion uses. It never closes a page of the web (a sign-in popup, a product tab):
 * only pages whose address is the browser's own (edge:, chrome:, about:) and that are not `keep`.
 */
export async function closeStrayTabs(context, keep, { trace = null } = {}) {
  let closed = 0;
  let pages = [];
  try {
    pages = context.pages();
  } catch {
    return { closed };
  }
  for (const page of pages) {
    if (page === keep) continue;
    let address = "";
    try {
      address = String(page.url() || "");
    } catch {
      continue;
    }
    if (!/^(?:edge|chrome|about):/i.test(address)) continue;
    try {
      await page.close();
      closed += 1;
    } catch {
      // Already gone.
    }
  }
  if (closed) trace?.event("stray-tabs-closed", { count: closed });
  return { closed };
}

/**
 * Make the visible window big enough for the viewport the pictures are taken at (1440 by 900), as far as the screen
 * allows. A browser that is started the normal way opens at the operating system's size, and the page is laid out at the
 * larger size inside it, so a person setting up a screen would see it cropped. Best effort: a browser that will not
 * resize is left alone.
 */
export async function fitWindow(context, { width = 1440, height = 900, trace = null } = {}) {
  try {
    const page = context.pages().find((p) => !(typeof p.isClosed === "function" && p.isClosed()));
    if (!page) return { fitted: false };
    const m = await page.evaluate(() => ({ ow: window.outerWidth, oh: window.outerHeight, iw: window.innerWidth, ih: window.innerHeight, aw: screen.availWidth, ah: screen.availHeight }));
    if (![m.ow, m.oh, m.iw, m.ih, m.aw, m.ah].every((n) => Number.isFinite(n) && n > 0)) return { fitted: false };
    const session = await context.newCDPSession(page);
    try {
      const { windowId } = await session.send("Browser.getWindowForTarget");
      const want = { width: Math.round(Math.min(width + Math.max(0, m.ow - m.iw), m.aw)), height: Math.round(Math.min(height + Math.max(0, m.oh - m.ih), m.ah)) };
      await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal", ...want } });
      trace?.event("window-fit", { width: want.width, height: want.height });
      return { fitted: true, ...want };
    } finally {
      await session.detach?.().catch(() => {});
    }
  } catch {
    return { fitted: false };
  }
}

/**
 * Start the installed browser as a normal process and connect to it.
 * @returns {Promise<{context: object, browser: object, port: number, close: () => Promise<void>}>}
 *   `context.close()` closes the browser and ends its process.
 */
export async function launchAttached({ playwright, kind, dir, executable, headless = false, inPrivate = false, spawnFn = nodeSpawn, fetchFn = globalThis.fetch, portFn = freeLoopbackPort, sleep = defaultSleep, timeoutMs = 25_000, pollMs = 150, trace = null, isAlive = pidIsAlive, exitWaitMs = 15_000, tabSettle = {}, endpointSlackMs = 2000 } = {}) {
  if (!executable) throw new AttachError("NO_EXECUTABLE", "The browser program was not found.");
  if (!attachSupported(playwright)) throw new AttachError("UNSUPPORTED", "This Playwright cannot connect to a running browser.");
  installExitHook();
  const lock = acquireProfileLock(dir, { isAlive });
  let child = null;
  let browser = null;
  let exited = null;
  let closed = false;
  let port = 0;
  const entry = {
    killNow() {
      try {
        child?.kill?.();
      } catch {
        // Already gone.
      }
      if (Number.isInteger(child?.pid)) clearBrowserRecord(dir, child.pid);
      lock.release();
    },
  };
  const waitForExit = async (ms) => {
    for (let waited = 0; !exited && waited < ms; waited += 50) await sleep(50);
    return Boolean(exited);
  };
  const close = async () => {
    if (closed) return;
    closed = true;
    live.delete(entry);
    try {
      const session = await browser?.newBrowserCDPSession?.();
      await Promise.race([session?.send?.("Browser.close"), sleep(2000)]);
    } catch {
      // The browser may already be closing.
    }
    try {
      await browser?.close?.();
    } catch {
      // Disconnecting from a browser that is gone is fine.
    }
    if (child && !(await waitForExit(exitWaitMs))) {
      entry.killNow();
      await waitForExit(2000);
    }
    lock.release();
    trace?.event("attach-closed", { browser: kind });
  };

  try {
    port = await portFn();
    child = spawnFn(executable, attachArgs({ dir, port, headless, inPrivate }), { stdio: "ignore", windowsHide: false });
    live.add(entry);
    // The proof that this companion started this browser: its process number and debugging port, kept until it exits.
    if (Number.isInteger(child.pid)) writeBrowserRecord(dir, { pid: child.pid, port, kind, headless: Boolean(headless), inPrivate: Boolean(inPrivate), companionPid: process.pid, startedAt: new Date().toISOString() });
    child.once?.("exit", (code, signal) => {
      exited = { code, signal };
      if (Number.isInteger(child.pid)) clearBrowserRecord(dir, child.pid);
      trace?.event("attach-process-exit", { browser: kind, code: code ?? null, signal: signal ?? null });
    });
    child.once?.("error", (error) => {
      exited = { error };
    });
    trace?.event("attach-start", { browser: kind, headless: Boolean(headless), inPrivate: Boolean(inPrivate), port: "loopback" });
    const { wsUrl } = await waitForEndpoint({ port, fetchFn, sleep, timeoutMs, pollMs, exited: () => exited, slackMs: endpointSlackMs });
    browser = await playwright.chromium.connectOverCDP(wsUrl);
    const context = browser.contexts?.()[0];
    if (!context) throw new AttachError("NO_CONTEXT", "The browser opened without a profile to use.");
    let disconnected = false;
    browser.on?.("disconnected", () => {
      disconnected = true;
      live.delete(entry);
      lock.release();
    });
    context.isCompanionClosed = () => closed || disconnected || Boolean(exited);
    context.companionPid = child.pid;
    context.close = close;
    await settleTabs(context, { sleep, trace, ...tabSettle });
    return { context, browser, port, close };
  } catch (err) {
    closed = false;
    try {
      await close();
    } catch {
      entry.killNow();
    }
    throw err;
  }
}

/**
 * Connect to a browser this companion started earlier and that is still running (it answered on its debugging port, and a
 * record plus its command line prove the companion started it). Nothing is launched. Closing it later asks it to quit and
 * waits; it is never ended by force while it is only being used again, and never unless it is still connected at exit.
 * @returns {Promise<{context: object, browser: object, port: number, close: () => Promise<void>, reused: true}>}
 */
export async function reconnectAttached({ playwright, kind, dir, record, wsUrl, sleep = defaultSleep, trace = null, isAlive = pidIsAlive, exitWaitMs = 15_000 } = {}) {
  if (!record || !wsUrl) throw new AttachError("NO_RECORD", "There is no earlier browser to connect to.");
  if (!attachSupported(playwright)) throw new AttachError("UNSUPPORTED", "This Playwright cannot connect to a running browser.");
  installExitHook();
  const lock = acquireProfileLock(dir, { isAlive });
  let browser = null;
  let closed = false;
  let disconnected = false;
  const entry = {
    killNow() {
      // Only a browser that is still connected is the one that was proven; one that went away may have given its number to another program.
      try {
        if (!disconnected && isAlive(record.pid)) process.kill(record.pid);
      } catch {
        // Already gone.
      }
      clearBrowserRecord(dir, record.pid);
      lock.release();
    },
  };
  const close = async () => {
    if (closed) return;
    closed = true;
    live.delete(entry);
    try {
      const session = await browser?.newBrowserCDPSession?.();
      await Promise.race([session?.send?.("Browser.close"), sleep(2000)]);
    } catch {
      // The browser may already be closing.
    }
    try {
      await browser?.close?.();
    } catch {
      // Disconnecting from a browser that is gone is fine.
    }
    let gone = !isAlive(record.pid);
    for (let waited = 0; !gone && waited < exitWaitMs; waited += 50) {
      await sleep(50);
      gone = !isAlive(record.pid);
    }
    if (gone) clearBrowserRecord(dir, record.pid);
    lock.release();
    trace?.event("attach-closed", { browser: kind, reused: true, gone });
  };
  try {
    browser = await playwright.chromium.connectOverCDP(wsUrl);
    const context = browser.contexts?.()[0];
    if (!context) throw new AttachError("NO_CONTEXT", "The browser has no profile to use.");
    live.add(entry);
    browser.on?.("disconnected", () => {
      disconnected = true;
      live.delete(entry);
      lock.release();
    });
    context.isCompanionClosed = () => closed || disconnected || !isAlive(record.pid);
    context.companionPid = record.pid;
    context.close = close;
    trace?.event("attach-reconnect", { browser: kind, port: "loopback" });
    return { context, browser, port: record.port, close, reused: true };
  } catch (err) {
    lock.release();
    try {
      await browser?.close?.();
    } catch {
      // Not connected.
    }
    throw err;
  }
}

/**
 * Ask a browser this companion started earlier to quit (when it cannot be used as it is, for example a hidden one when a
 * window is needed). It is asked, never ended by force. Returns whether it is gone.
 */
export async function closeEarlierBrowser({ playwright, record, wsUrl, dir, sleep = defaultSleep, isAlive = pidIsAlive, exitWaitMs = 15_000, trace = null } = {}) {
  if (!record || !wsUrl || !attachSupported(playwright)) return false;
  let browser = null;
  try {
    browser = await playwright.chromium.connectOverCDP(wsUrl);
    const session = await browser.newBrowserCDPSession?.();
    await Promise.race([session?.send?.("Browser.close"), sleep(2000)]);
  } catch {
    // The browser may already be closing.
  }
  try {
    await browser?.close?.();
  } catch {
    // Disconnecting from a browser that is gone is fine.
  }
  let gone = !isAlive(record.pid);
  for (let waited = 0; !gone && waited < exitWaitMs; waited += 50) {
    await sleep(50);
    gone = !isAlive(record.pid);
  }
  if (gone) clearBrowserRecord(dir, record.pid);
  trace?.event("attach-closed-earlier", { gone });
  return gone;
}

/** Close every browser this process started with attach. Safe to call more than once. */
export async function closeAllAttached() {
  for (const entry of [...live]) entry.killNow();
  live.clear();
}

/** Test hook: how many attached browsers this process is holding open. */
export const attachedCount = () => live.size;
