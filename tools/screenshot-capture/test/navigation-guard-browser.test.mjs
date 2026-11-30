// The companion opens Microsoft product sites only, proven in a real (headless) Chromium against a pretend internet: every address that is not allowed is
// refused BEFORE the browser is asked to go there (not one request leaves), a page that is sent somewhere else after it loaded is blanked and the step stops,
// a company's own sign-in still works, and the person's own SharePoint site and Foundry project still open. No real tenant is touched, nothing leaves this
// computer (every request is answered or refused by the test), and every browser is headless. Each test skips itself when no browser is installed.

import { test } from "node:test";
import assert from "node:assert/strict";

import { openAddress } from "../capture-run.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import { NavigationBlockedError, assertPageAllowed, classifyBrowserError, gotoWithRetry, guardBrowserContext, navigateWithSignIn, settleAddress } from "../lifecycle.mjs";
import { blockedAddressMessage, ignoredAddressMessage } from "../host-allowlist.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";
const instant = async () => {};

const PRODUCT_HOSTS = new Set(["copilotstudio.microsoft.com", "contoso.sharepoint.com", "ai.azure.com", "admin.microsoft.com", "login.microsoftonline.com", "sts.contoso-fed.example", "evil.example"]);

const page = (title, script = "") => `<!doctype html><title>${title}</title><body><h1>${title}</h1><script>${script}</script></body>`;

/** A pretend internet in one browser context: a few hosts answer, every other request is refused and recorded. */
async function withInternet(fn, { guard = true } = {}) {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const seen = [];
  const refused = [];
  await context.route(/^https?:\/\//, (route) => {
    refused.push(new URL(route.request().url()).hostname);
    return route.abort();
  });
  await context.route(/^https:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (!PRODUCT_HOSTS.has(url.hostname)) return route.fallback();
    seen.push(`${url.hostname}${url.pathname}`);
    const html = (body) => route.fulfill({ status: 200, contentType: "text/html", body });
    switch (`${url.hostname}${url.pathname}`) {
      case "copilotstudio.microsoft.com/redir-js":
        return html(page("Copilot Studio", "setTimeout(function(){location.replace('https://evil.example/signin')},40)"));
      case "copilotstudio.microsoft.com/redir-meta":
        return route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>x</title><meta http-equiv="refresh" content="0;url=https://evil.example/meta">` });
      case "copilotstudio.microsoft.com/fed":
        return html(page("Copilot Studio", "location.replace('https://login.microsoftonline.com/common/login')"));
      case "login.microsoftonline.com/common/login":
        return html(page("Microsoft sign-in", "location.replace('https://sts.contoso-fed.example/adfs/ls')"));
      case "sts.contoso-fed.example/adfs/ls":
        return html(page("Company sign-in"));
      case "evil.example/signin":
      case "evil.example/meta":
        return html(page("Sign in to Microsoft (a look-alike)"));
      default:
        return html(page(`${url.hostname}${url.pathname}`));
    }
  });
  const tab = await context.newPage();
  if (guard) guardBrowserContext(context);
  try {
    await fn({ context, page: tab, seen, refused });
  } finally {
    await browser.close();
  }
}

const settle = (tab) => settleAddress(tab, { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), maxMs: 3000 });

test("an address that is not a Microsoft product site is refused before the browser is asked to go there: not one request leaves", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab, seen, refused }) => {
    const bad = [
      "https://evil.example/signin",
      "https://copilotstudio.microsoft.com.evil.example/",
      "https://evilcopilotstudio.microsoft.com/",
      "https://user:pw@copilotstudio.microsoft.com/",
      "https://login.microsoftonline.com@evil.example/",
      "https://copilotstudio.microsoft.com:8443/",
      "http://copilotstudio.microsoft.com/",
      "https://127.0.0.1/",
      "javascript:alert(document.domain)",
      "data:text/html,<h1>look-alike</h1>",
      "file:///C:/Windows/win.ini",
    ];
    for (const address of bad) {
      const log = [];
      await assert.rejects(gotoWithRetry(tab, address, { sleep: instant, log: (line) => log.push(line) }), (err) => err instanceof NavigationBlockedError && err.code === "NAVIGATION_BLOCKED" && classifyBrowserError(err) === "blocked", address);
      assert.match(log.join("\n"), /The portal asked the computer to open an address that is not a Microsoft product site \(.+\)\. It was not opened\./, address);
    }
    assert.equal(tab.url(), "about:blank", "the tab never moved");
    assert.deepEqual([seen, refused], [[], []], "and no request was made to anything");
  });
});

test("a page that sends the browser to another site after it loaded is blanked and the step stops with one plain sentence", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab }) => {
    const log = [];
    await gotoWithRetry(tab, "https://copilotstudio.microsoft.com/redir-js", { sleep: instant, log: (line) => log.push(line) });
    await assert.rejects(settle(tab), (err) => err instanceof NavigationBlockedError && err.host === "evil.example" && err.message === blockedAddressMessage("evil.example", { how: "redirected" }));
    assert.equal(tab.url(), "about:blank", "the look-alike page is gone");
    assert.equal(await tab.locator("h1").count(), 0, "and nothing of it is left on the page");
  });
});

test("a refresh to another site is stopped the same way, even when the navigation itself is still running", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab }) => {
    // A meta refresh happens during the load, so it is the check right after the navigation that catches it.
    let blocked = null;
    try {
      await gotoWithRetry(tab, "https://copilotstudio.microsoft.com/redir-meta", { sleep: instant, waitUntil: "load" });
      await settle(tab);
    } catch (err) {
      blocked = err;
    }
    assert.ok(blocked instanceof NavigationBlockedError, `blocked, got ${blocked}`);
    assert.equal(blocked.host, "evil.example");
    assert.equal(tab.url(), "about:blank");
  });
});

test("Microsoft sign-in that goes on to a company's own identity provider still works, and so do the person's own SharePoint site and Foundry project", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab, refused }) => {
    await gotoWithRetry(tab, "https://copilotstudio.microsoft.com/fed", { sleep: instant });
    await settle(tab);
    assert.equal(new URL(tab.url()).hostname, "sts.contoso-fed.example", "sign-in went on to the company's own page");
    await assertPageAllowed(tab);
    for (const address of ["https://contoso.sharepoint.com/sites/training", "https://ai.azure.com/build/overview", "https://copilotstudio.microsoft.com/environments/x/home"]) {
      const fresh = await tab.context().newPage();
      await gotoWithRetry(fresh, address, { sleep: instant });
      assert.equal(await settle(fresh), address, address);
      await fresh.close();
    }
    assert.deepEqual(refused, [], "nothing else was asked for");
  });
});

test("without the context guard the check right after a navigation and after the settle still stops a redirect", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab }) => {
    await gotoWithRetry(tab, "https://copilotstudio.microsoft.com/redir-js", { sleep: instant });
    await assert.rejects(settle(tab), NavigationBlockedError);
    assert.equal(tab.url(), "about:blank");
  }, { guard: false });
});

// ── The address a person gave ───────────────────────────────────────────────

const sharepointShot = (extra = {}) => ({
  filename: "site.png",
  authProfile: "sharepoint-ai",
  capture: { product: "sharepoint-ai", route: { kind: "url", url: "https://admin.microsoft.com/sharepoint", urlEnv: "CAPTURE_SHAREPOINT_SITE_URL" }, expect: { family: "url", host: "admin.microsoft.com", label: "the SharePoint site" }, path: ["SharePoint"], ...extra },
});
const gate = { ensureSignedIn: async () => ({ ok: true, waited: false }) };

test("the person's own SharePoint site is opened, and what counts as the right place comes from the product, not from that address", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab, seen }) => {
    const log = [];
    const steps = [];
    const opened = await openAddress({ page: tab, shot: sharepointShot(), env: { CAPTURE_SHAREPOINT_SITE_URL: "https://contoso.sharepoint.com/sites/training" }, gate, log: (line) => log.push(line), sleep: instant, steps });
    assert.equal(opened.ok, true);
    assert.equal(opened.landing.state, "match", "the SharePoint site is on SharePoint's own hosts");
    assert.deepEqual(seen, ["contoso.sharepoint.com/sites/training"]);
    assert.ok(!log.some((l) => /Ignored/.test(l)));
  });
});

test("an address that is not allowed is ignored with one sentence and the plan's own address is used instead; it is never opened", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab, seen, refused }) => {
    const log = [];
    const opened = await openAddress({ page: tab, shot: sharepointShot(), env: { CAPTURE_SHAREPOINT_SITE_URL: "https://evil.example/sites/training" }, gate, log: (line) => log.push(line), sleep: instant, steps: [] });
    assert.equal(opened.ok, true);
    assert.ok(log.includes(`  ${ignoredAddressMessage({ label: "SharePoint site address", host: "evil.example" })}`), log.join("\n"));
    assert.deepEqual(seen, ["admin.microsoft.com/sharepoint"], "the plan's own address was opened");
    assert.ok(!seen.some((s) => s.startsWith("evil.example")) && !refused.includes("evil.example"), "the other address was never asked for");
    assert.equal(opened.landing.state, "match");
  });
});

test("a plan that itself names an address that is not allowed fails that shot with the plain sentence and opens nothing", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab, seen, refused }) => {
    const shot = sharepointShot({ route: { kind: "url", url: "https://evil.example/sharepoint" } });
    const result = await openAddress({ page: tab, shot, env: {}, gate, log: () => {}, sleep: instant, steps: [] });
    assert.equal(result.status, "failed");
    assert.equal(result.cause, "address-blocked");
    assert.equal(result.error, blockedAddressMessage("evil.example"));
    assert.deepEqual([seen, refused], [[], []]);
  });
});

test("an address that redirects the browser to another site fails the step; the account check and the settle do not hide it", { skip, timeout: 120_000 }, async () => {
  await withInternet(async ({ page: tab }) => {
    await assert.rejects(navigateWithSignIn({ page: tab, url: "https://copilotstudio.microsoft.com/redir-js", gate, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 60))), reason: "test" }).then(async (outcome) => {
      await settle(tab);
      return outcome;
    }), NavigationBlockedError);
    assert.equal(tab.url(), "about:blank");
  });
});
