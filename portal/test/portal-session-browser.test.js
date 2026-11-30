/**
 * Sign-in as the page shows it, in headless Chromium against a real server running in Container Apps mode
 * (PORTAL_AUTH_MODE=container-apps) with throwaway storage. The platform's identity headers are faked by the test: no
 * Azure, no tenant and no visible window is involved. Skips itself when Playwright or a Chromium build is not installed
 * (tools/screenshot-capture: npm install).
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { TENANT, principalHeaders } from "./fixtures/easy-auth.js";

const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = {};

before(async () => {
  const portal = await startPortal({
    storageRoot: tmp("portal-session-browser-"),
    tmp,
    cleanups,
    env: { PORTAL_AUTH_DISABLED: "", PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT },
  });
  ctx.base = portal.base;
  Object.assign(ctx, await launchChromium(cleanups));
});

after(() => runCleanups(cleanups));

async function openPage({ signedIn }) {
  const context = await ctx.browser.newContext({ viewport: { width: 1280, height: 800 } });
  if (signedIn) {
    // What the platform does: add the identity to every request that reaches the portal.
    await context.route(`${ctx.base}/**`, (route) => route.continue({ headers: { ...route.request().headers(), ...principalHeaders({ name: "Ada Example" }) } }));
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(ctx.base, { waitUntil: "domcontentloaded" });
  return { context, page, errors };
}

test("without a session the page says so in one sentence with a Sign in link, not 'Request failed (401)'", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openPage({ signedIn: false });
  try {
    await page.waitForSelector("#portal-signin-notice", { timeout: 30000 });
    assert.match(await page.locator("#portal-signin-notice").innerText(), /Your sign-in has ended\./);
    assert.match(await page.locator("#portal-signin-link").getAttribute("href"), /^\/\.auth\/login\/aad\?post_login_redirect_uri=/);
    // Let the app's own startup calls fail too, then read the whole page.
    await page.waitForTimeout(1500);
    const text = await page.locator("body").innerText();
    assert.doesNotMatch(text, /Request failed \(401\)/);
    assert.equal(await page.locator("#portal-user").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("with a session the page loads, shows the name and Sign out, and a same-site write is not refused", async (t) => {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openPage({ signedIn: true });
  try {
    await page.waitForSelector("#portal-user", { timeout: 30000 });
    assert.equal(await page.locator("#portal-user").innerText(), "Ada Example");
    assert.equal(await page.locator("#portal-sign-out").getAttribute("href"), "/.auth/logout");
    assert.equal(await page.locator("#portal-signin-notice").count(), 0);
    // A write from the page itself: Chromium marks it same-origin, so the cross-site guard lets it reach the route
    // (which answers 400 for the missing field, not 403).
    const status = await page.evaluate(async () => (await fetch("/api/scenarios/configure", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status);
    assert.equal(status, 400);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
