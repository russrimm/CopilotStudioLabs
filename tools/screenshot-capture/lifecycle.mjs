// What goes wrong around the browser, not on the page: the person closes the window, a navigation is
// interrupted, a tab crashes. Each is told apart from a page problem so the companion can stop once with one
// clear message, retry what is worth retrying, or open a fresh tab, instead of failing every remaining shot.
//
// Navigation here is also where the companion stays out of the way of a sign-in: it never navigates a page that is
// on a sign-in host, and never retries a navigation once the browser has been sent there. Every navigation is
// written to the trace with its reason.

import { classifyUrl, currentAddress, redactedAddress } from "./signin-url.mjs";
import { blockedAddressMessage, checkAddress, hostOf, judgeNavigation } from "./host-allowlist.mjs";

const BROWSER_CLOSED_RE = /Target page, context or browser has been closed|Target closed|Browser has been closed|browser has been closed|has disconnected|Protocol error \([^)]*\): (?:Target|Session) closed|Connection closed|Browser closed/i;
const PAGE_CRASH_RE = /Target crashed|Page crashed|page crashed|Aw, Snap/i;
const TRANSIENT_RE = /net::ERR_(?:ABORTED|CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_REFUSED|NETWORK_CHANGED|TIMED_OUT|EMPTY_RESPONSE|HTTP2_PROTOCOL_ERROR|SOCKET_NOT_CONNECTED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|FAILED)|Navigation (?:failed|interrupted)|interrupted by another navigation|frame was detached|Timeout \d+ms exceeded|NS_BINDING_ABORTED/i;

export class BrowserClosedError extends Error {
  constructor(message = "The browser window was closed.") {
    super(message);
    this.name = "BrowserClosedError";
    this.code = "BROWSER_CLOSED";
  }
}

/** The computer would not open an address, or closed a page that was sent to an address, that is not a Microsoft product site (see host-allowlist.mjs). */
export class NavigationBlockedError extends Error {
  constructor(host, { how = "asked", reason = "host-not-allowed" } = {}) {
    super(blockedAddressMessage(host, { how }));
    this.name = "NavigationBlockedError";
    this.code = "NAVIGATION_BLOCKED";
    this.host = host;
    this.reason = reason;
  }
}

/** "browser-closed", "page-crashed", "transient" (worth trying again), "blocked" (an address that is not allowed), or "other". */
export function classifyBrowserError(err) {
  if (err instanceof NavigationBlockedError) return "blocked";
  const text = String(err?.message || err || "");
  if (err instanceof BrowserClosedError || BROWSER_CLOSED_RE.test(text)) return "browser-closed";
  if (PAGE_CRASH_RE.test(text)) return "page-crashed";
  if (TRANSIENT_RE.test(text)) return "transient";
  return "other";
}

export const isBrowserClosedError = (err) => classifyBrowserError(err) === "browser-closed";

/** The first line of a browser error, without the call log, for messages a person reads. */
export function briefError(err) {
  return String(err?.message || err || "").split("\n")[0].replace(/\s+/g, " ").trim().slice(0, 240);
}

/**
 * Remember that a browser context closed, whether the person closed the window or the browser stopped.
 * Returns `{ closed(): boolean }`.
 */
export function watchContext(context) {
  const state = { closed: false, crashed: new WeakSet() };
  try {
    context?.on?.("close", () => {
      state.closed = true;
    });
  } catch {
    // A driver without events: the next call that fails tells us.
  }
  return {
    closed: () => state.closed || context?.isCompanionClosed?.() === true,
    watchPage(page) {
      try {
        page?.on?.("crash", () => state.crashed.add(page));
      } catch {
        // Not every driver has page events.
      }
    },
    crashed: (page) => state.crashed.has(page),
  };
}

const lastNavigation = new WeakMap();

// ── Where the browser may go ────────────────────────────────────────────────
// The computer opens only Microsoft product sites (see host-allowlist.mjs). An address is checked before it is opened, and the
// route it took is checked after: every address a redirect passed through, and the page the browser ended on. A page that was sent
// somewhere else is blanked and the job step stops with one plain sentence. A step that starts on a Microsoft sign-in page may go on to a
// company's own identity provider (that is how federated sign-in works); nothing else may leave the list.
//
// Requests are not intercepted (turning interception on switches the browser's cache off for every page the computer opens), so a redirect
// is judged as soon as the browser reports it: while the computer itself is navigating, the page is stopped on the spot; the check after
// the navigation is the one that cannot be missed. A person who navigates by hand in a guided capture is not interrupted.

const trails = new WeakMap();
const watchedPages = new WeakSet();
const guardedContexts = new WeakMap();

function trailOf(page) {
  let trail = trails.get(page);
  if (!trail) {
    trail = { chain: new Set(), prev: "", blocked: null, active: 0 };
    trails.set(page, trail);
  }
  return trail;
}

async function blankPage(page) {
  try {
    await page.goto("about:blank", { timeout: 5000 });
  } catch {
    // The page is gone or busy: there is nothing left to blank.
  }
}

async function stopLoading(page) {
  try {
    await page.evaluate(() => window.stop());
  } catch {
    // The page was already replaced.
  }
}

function watchPage(page) {
  if (!page || typeof page.on !== "function" || watchedPages.has(page)) return;
  watchedPages.add(page);
  const trail = trailOf(page);
  trail.prev = currentAddress(page);
  const judge = (url, from) => {
    const verdict = judgeNavigation({ url, from, chain: trail.chain });
    if (!verdict.allow && !trail.blocked) trail.blocked = { host: verdict.host, reason: verdict.reason };
    return verdict;
  };
  try {
    page.on("request", (request) => {
      let main = false;
      let from = trail.prev;
      try {
        main = request.isNavigationRequest() && request.frame() === page.mainFrame();
        from = request.redirectedFrom()?.url() || from;
      } catch {
        return;
      }
      if (!main) return;
      const verdict = judge(request.url(), from);
      if (!verdict.allow && trail.active > 0) void stopLoading(page);
    });
    page.on("framenavigated", (frame) => {
      try {
        if (frame !== page.mainFrame()) return;
        const url = frame.url();
        judge(url, trail.prev);
        trail.prev = url;
      } catch {
        // A frame that went away is not a navigation.
      }
    });
  } catch {
    // A driver without page events: the check after each navigation still runs.
  }
}

/**
 * Watch every tab of a browser context (and the tabs it opens later) so a redirect to an address that is not allowed is noticed.
 * Safe to call twice. A driver without events (a test double) is left alone.
 */
export function guardBrowserContext(context) {
  if (!context || typeof context.on !== "function") return null;
  if (guardedContexts.has(context)) return guardedContexts.get(context);
  const state = { guarded: true };
  guardedContexts.set(context, state);
  try {
    for (const page of context.pages?.() || []) watchPage(page);
    context.on("page", (page) => watchPage(page));
  } catch {
    // Pages are watched as they are navigated instead.
  }
  return state;
}

/** The address a navigation may start with: https, a Microsoft product site, no user name, no port. */
export function checkNavigationTarget(url) {
  if (/^about:blank$/i.test(String(url ?? "").trim())) return { ok: true, host: "about:blank" };
  const checked = checkAddress(url, {});
  return checked.ok ? checked : { ...checked, host: checked.host || hostOf(url) };
}

async function stopForAddress(page, verdict, { trace = null, log = null } = {}) {
  trace?.event("navigation-blocked", { host: verdict.host, rule: verdict.reason, how: "redirected" });
  log?.(`  ${blockedAddressMessage(verdict.host, { how: "redirected" })}`);
  await blankPage(page);
  const trail = trailOf(page);
  trail.blocked = null;
  return new NavigationBlockedError(verdict.host, { how: "redirected", reason: verdict.reason });
}

/**
 * Check the page the browser is on, and anything it went through since the computer last navigated: when it is not a Microsoft product
 * site (or a sign-in step from one), blank it and throw `NavigationBlockedError`.
 */
export async function assertPageAllowed(page, { trace = null, log = null } = {}) {
  const trail = trailOf(page);
  let verdict = trail.blocked ? { allow: false, ...trail.blocked } : null;
  if (!verdict) {
    const now = judgeNavigation({ url: currentAddress(page), from: trail.prev, chain: trail.chain });
    if (!now.allow) verdict = now;
  }
  if (verdict) throw await stopForAddress(page, verdict, { trace, log });
}

/** Every address the navigation passed through, in order, then the one it ended on. */
async function assertRouteAllowed(page, response, from, { trace, log }) {
  const trail = trailOf(page);
  const hops = [];
  try {
    for (let request = response?.request?.(); request; request = request.redirectedFrom?.()) hops.unshift(request.url());
  } catch {
    // A response that cannot name its requests: the page it ended on is still checked.
  }
  const ended = currentAddress(page);
  if (ended && hops[hops.length - 1] !== ended) hops.push(ended);
  let previous = from;
  for (const hop of hops) {
    const verdict = judgeNavigation({ url: hop, from: previous, chain: trail.chain });
    if (!verdict.allow) throw await stopForAddress(page, verdict, { trace, log });
    previous = hop;
  }
  if (trail.blocked) throw await stopForAddress(page, { allow: false, ...trail.blocked }, { trace, log });
}

/** Whether the document of the page is still loading (a plain read; a page that cannot be asked counts as loaded). */
async function stillLoading(page) {
  if (typeof page?.evaluate !== "function") return false;
  try {
    return ["loading", "interactive"].includes(await page.evaluate(() => document.readyState));
  } catch {
    return false;
  }
}

/**
 * Go to an address, trying again when the navigation was interrupted (ERR_ABORTED), reset, or timed out.
 * A closed browser is never retried: it throws `BrowserClosedError` at once.
 *
 * It stays passive around sign-in: when the page is already on a sign-in host it does not navigate at all (it
 * returns `{ skipped: "sign-in" }`), and a navigation that ended on a sign-in host is never retried, because the
 * browser was sent there on purpose and a person may be typing. `reason` says why the navigation happens (for the trace).
 *
 * Navigation guard: an address that is already loading is never opened again (a restart only makes a slow page slower), and with
 * `settleMs` the same address is not opened again within that many milliseconds of the last time. Both return `{ skipped: "same-address" }`
 * and are written to the trace; `reload: true` is the one deliberate way to open the address again.
 */
export async function gotoWithRetry(page, url, { waitUntil = "domcontentloaded", timeout = 30_000, retries = 2, backoffMs = [1000, 3000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), trace = null, log = null, reason = "open-address", force = false, settleMs = 0, reload = false } = {}) {
  // The first rule: an address that is not a Microsoft product site is never opened, whoever asked for it.
  const allowed = checkNavigationTarget(url);
  if (!allowed.ok) {
    trace?.event("navigation-blocked", { reason, host: allowed.host, rule: allowed.reason, how: "asked" });
    log?.(`  ${blockedAddressMessage(allowed.host)}`);
    throw new NavigationBlockedError(allowed.host, { how: "asked", reason: allowed.reason });
  }
  const from = currentAddress(page);
  if (!force && classifyUrl(from).kind === "sign-in") {
    trace?.event("navigation-skipped", { reason, why: "the page is on a sign-in page, so the companion only watches", from: redactedAddress(from), to: redactedAddress(url) });
    return { skipped: "sign-in" };
  }
  if (!reload && from && from !== "about:blank" && sameAddress(from, url)) {
    const last = lastNavigation.get(page);
    const recent = settleMs > 0 && last && sameAddress(last.url, url) && Date.now() - last.at < settleMs;
    if (recent || (await stillLoading(page))) {
      trace?.event("navigation-skipped", { reason, why: recent ? "the same address was opened a moment ago, so the page is given time instead of being opened again" : "the page is still loading", from: redactedAddress(from), to: redactedAddress(url) });
      return { skipped: "same-address" };
    }
  }
  trace?.event("navigation", { reason: reload ? `${reason} (reload)` : reason, from: redactedAddress(from), to: redactedAddress(url) });
  lastNavigation.set(page, { url, at: Date.now() });
  const trail = trailOf(page);
  trail.blocked = null;
  trail.active += 1;
  let attempt = 0;
  try {
    for (;;) {
      try {
        const response = await page.goto(url, { waitUntil, timeout });
        await assertRouteAllowed(page, response, from, { trace, log });
        return response;
      } catch (err) {
        if (err instanceof NavigationBlockedError) throw err;
        const kind = classifyBrowserError(err);
        if (kind === "browser-closed") throw new BrowserClosedError();
        if (kind === "page-crashed") throw err;
        if (kind !== "transient" || attempt >= retries) throw err;
        // An interrupted navigation can still have landed: a page that is already at the address is a success.
        try {
          const now = currentAddress(page);
          if (now && now !== "about:blank" && sameAddress(now, url)) return null;
          // The browser was sent to a sign-in page (that is what interrupted the navigation): leave it alone.
          if (classifyUrl(now).kind === "sign-in") {
            trace?.event("navigation-retry-skipped", { reason, why: "the browser is on a sign-in page", at: redactedAddress(now) });
            return { skipped: "sign-in" };
          }
        } catch {
          // Fall through and retry.
        }
        const wait = backoffMs[Math.min(attempt, backoffMs.length - 1)] ?? 1000;
        attempt += 1;
        trace?.event("navigation-retry", { attempt, reason, why: briefError(err).replace(/Call log.*$/i, ""), waitMs: wait });
        log?.(`  The page did not open (${briefError(err).replace(/^page\.goto: /, "").replace(/ at https?:.*$/i, "")}). Trying again.`);
        await sleep(wait);
        // Look again after the pause: a sign-in page may have opened meanwhile.
        if (!force && classifyUrl(currentAddress(page)).kind === "sign-in") {
          trace?.event("navigation-retry-skipped", { reason, why: "a sign-in page opened while waiting", at: redactedAddress(currentAddress(page)) });
          return { skipped: "sign-in" };
        }
      }
    }
  } finally {
    trail.active -= 1;
  }
}

/**
 * Open an address and make sure the product (not a sign-in page) is showing, waiting for the person to sign in
 * when it is not. When the navigation was skipped because sign-in was already in progress, the address is
 * opened once the sign-in is done.
 * @returns {Promise<{ok: true, waited: boolean} | {ok: false, signIn: object}>}
 */
export async function navigateWithSignIn({ page, url, gate, sleep, trace = null, log = null, reason = "open-address", waitUntil = "domcontentloaded", timeout, settleMs = 0, reload = false }) {
  const first = await gotoWithRetry(page, url, { sleep, trace, log, waitUntil, reason, settleMs, reload, ...(timeout ? { timeout } : {}) });
  let signedIn = await gate.ensureSignedIn(page, { phase: "navigate", target: url });
  if (!signedIn.ok) return { ok: false, signIn: signedIn };
  const skipped = first?.skipped === "sign-in";
  const deepTarget = (() => {
    try {
      return new URL(url).pathname.replace(/\/$/, "") !== "";
    } catch {
      return false;
    }
  })();
  // Real products land on their home page after a fresh sign-in, not on the address that was asked for.
  const landedElsewhere = signedIn.waited === true && deepTarget;
  if ((skipped || landedElsewhere) && !sameAddress(currentAddress(page), url)) {
    await gotoWithRetry(page, url, { sleep, trace, log, waitUntil, reason: `${reason} (after sign-in)`, ...(timeout ? { timeout } : {}) });
    signedIn = await gate.ensureSignedIn(page, { phase: "navigate", target: url });
    if (!signedIn.ok) return { ok: false, signIn: signedIn };
  }
  await assertPageAllowed(page, { trace, log });
  return { ok: true, waited: signedIn.waited === true };
}

/** Wait for the address to stop changing (single-page apps redirect after they load), and return it. A page that ended somewhere that is not a Microsoft product site is blanked and `NavigationBlockedError` is thrown. */
export async function settleAddress(page, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), stableMs = 700, maxMs = 8000, stepMs = 150, trace = null, log = null } = {}) {
  let last = typeof page.url === "function" ? page.url() : "";
  let stable = 0;
  let waited = 0;
  while (waited < maxMs) {
    await sleep(stepMs);
    waited += stepMs;
    const now = page.url();
    if (now !== last) {
      last = now;
      stable = 0;
    } else {
      stable += stepMs;
      if (stable >= stableMs) break;
    }
  }
  await assertPageAllowed(page, { trace, log });
  return last;
}

function sameAddress(a, b) {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "");
  } catch {
    return false;
  }
}

/**
 * A page that can be used: the same one when it is open, a new tab in the same browser when it was closed or
 * crashed, and `BrowserClosedError` when the whole browser is gone.
 */
export async function ensureLivePage(context, page, { watcher = null, trace = null } = {}) {
  if (watcher?.closed()) throw new BrowserClosedError();
  const closed = typeof page?.isClosed === "function" ? page.isClosed() : false;
  const crashed = Boolean(page && watcher?.crashed(page));
  if (page && !closed && !crashed) return page;
  try {
    const fresh = await context.newPage();
    watcher?.watchPage(fresh);
    await fresh.bringToFront?.().catch(() => {});
    trace?.event("page-reopened", { why: crashed ? "crashed" : "closed" });
    return fresh;
  } catch (err) {
    throw classifyBrowserError(err) === "browser-closed" || watcher?.closed() ? new BrowserClosedError() : err;
  }
}
