/**
 * Which areas of the page a person is offered, in headless Chromium against real servers with throwaway storage. The
 * platform's identity headers are faked by the test (no Azure, no tenant, no visible window). The server refuses what a person
 * may not use whatever the page does (see admin-gate.test.js); this checks that the page does not offer it.
 *
 * Skips itself when Playwright or a Chromium build is not installed (tools/screenshot-capture: npm install).
 */

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { launchChromium, makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";
import { TENANT, principalHeaders } from "./fixtures/easy-auth.js";

const cleanups = [];
const tmp = makeTmp(cleanups);
const ctx = {};

const SIGN_IN = { PORTAL_AUTH_DISABLED: "", PORTAL_AUTH_MODE: "container-apps", AZURE_TENANT_ID: TENANT };
const ADA = principalHeaders({ name: "Ada Example" });
const ADMIN = principalHeaders({ upn: "root@example.test", name: "Root Admin", roles: ["Portal.Admin"] });

before(async () => {
  Object.assign(ctx, await launchChromium(cleanups));
  if (!ctx.browser) return;
  ctx.allOn = (await startPortal({ storageRoot: tmp("tabs-on-"), tmp, cleanups, env: { ...SIGN_IN, ENABLE_AZURE_DEPLOY: "true", ENABLE_GRAPH_EMAIL: "true" } })).base;
  ctx.defaults = (await startPortal({ storageRoot: tmp("tabs-defaults-"), tmp, cleanups, env: SIGN_IN })).base;
  ctx.local = (await startPortal({ storageRoot: tmp("tabs-local-"), tmp, cleanups })).base;
});

after(() => runCleanups(cleanups));

async function openAs(base, identity, hash = "") {
  const context = await ctx.browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (identity) {
    await context.route(`${base}/**`, (route) => route.continue({ headers: { ...route.request().headers(), ...identity } }));
  }
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(`${base}/${hash}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => window.portalSession.ready);
  return { context, page, errors };
}

const groupsShown = (page) => page.evaluate(() => [...document.querySelectorAll(".tab-group")].filter((button) => !button.closest("li").hidden).map((button) => button.dataset.group));

async function tabsOfGroup(page, group) {
  await page.click(`.tab-group[data-group="${group}"]`);
  return page.evaluate(() => [...document.querySelectorAll(".tab")].filter((tab) => !tab.hidden).map((tab) => tab.dataset.tab));
}

async function withPage(t, base, identity, check, hash) {
  if (!ctx.browser) return t.skip(ctx.skip);
  const { context, page, errors } = await openAs(base, identity, hash);
  try {
    await check(page);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
  return undefined;
}

describe("areas offered to an administrator, to someone else, and on your own computer", () => {
  test("an administrator (Azure, email on) sees every area", (t) =>
    withPage(t, ctx.allOn, ADMIN, async (page) => {
      assert.deepEqual(await groupsShown(page), ["build", "check", "deploy", "settings"]);
      assert.deepEqual(await tabsOfGroup(page, "deploy"), ["provision", "azure", "powerplatform", "email"]);
      assert.equal(await page.locator("#portal-user").innerText(), "Root Admin");
      await page.click(`.tab-group[data-group="settings"]`);
      assert.ok(await page.locator("#config-status").isVisible(), "the deployment configuration");
      assert.ok(await page.locator("#cfg-smtp-host").isVisible(), "the email settings");
      assert.ok(await page.locator("#cfg-webapp").isVisible(), "the deployment targets");
      assert.ok(await page.locator("#brand-profiles-panel").isVisible());
      await page.evaluate(() => setActiveTab("agent"));
      assert.ok(await page.locator("#agent-config-section").isVisible(), "the assistant's connection form");
    }));

  test("someone else sees Build, Preview, Lab setup, Email (when it is on) and Settings, but no administrator area", (t) =>
    withPage(t, ctx.allOn, ADA, async (page) => {
      assert.deepEqual(await groupsShown(page), ["build", "check", "deploy", "settings"]);
      assert.deepEqual(await tabsOfGroup(page, "deploy"), ["provision", "email"], "Lab setup (chapters and export) and Email are left in Deploy and share");
      assert.equal(await page.locator("#portal-user").innerText(), "Ada Example");
      assert.equal(await page.locator("#portal-sign-out").getAttribute("href"), "/.auth/logout");
      await page.click(`.tab-group[data-group="settings"]`);
      assert.ok(!(await page.locator("#config-status").isVisible()), "no deployment configuration");
      assert.ok(!(await page.locator("#cfg-keyvault-url").isVisible()), "no Key Vault settings");
      assert.ok(!(await page.locator("#cfg-tenant").isVisible()), "no Azure / Entra ID settings");
      assert.ok(!(await page.locator("#cfg-smtp-host").isVisible()), "no mail host");
      assert.ok(!(await page.locator("#cfg-webapp").isVisible()), "no app or resource group names");
      assert.ok(await page.locator("#brand-profiles-panel").isVisible(), "brand profiles are for everyone");
      await page.evaluate(() => setActiveTab("agent"));
      assert.ok(!(await page.locator("#agent-config-section").isVisible()), "no assistant connection form");
      assert.ok(await page.locator("#panel-agent").isVisible(), "the assistant itself is for everyone");
    }));

  test("an address that points at an administrator tab opens the first tab instead", (t) =>
    withPage(
      t,
      ctx.allOn,
      ADA,
      async (page) => {
        assert.equal(await page.evaluate(() => document.querySelector(".tab.active").dataset.tab), "labbuilder");
        assert.ok(!(await page.locator("#panel-azure").isVisible()));
      },
      "#azure",
    ));

  test("deployed with the defaults, someone else keeps only Lab setup in Deploy and share; an administrator also keeps Power Platform", async (t) => {
    await withPage(t, ctx.defaults, ADA, async (page) => {
      assert.deepEqual(await groupsShown(page), ["build", "check", "deploy", "settings"]);
      assert.deepEqual(await tabsOfGroup(page, "deploy"), ["provision"], "Azure resources, Power Platform and Email are not offered");
    });
    await withPage(t, ctx.defaults, ADMIN, async (page) => {
      assert.deepEqual(await groupsShown(page), ["build", "check", "deploy", "settings"]);
      assert.deepEqual(await tabsOfGroup(page, "deploy"), ["provision", "powerplatform"], "Azure and email are switched off");
    });
  });

  test("your own computer, sign-in off: every area is there, as before, and no name or Sign out is shown", (t) =>
    withPage(t, ctx.local, undefined, async (page) => {
      assert.deepEqual(await groupsShown(page), ["build", "check", "deploy", "settings"]);
      assert.deepEqual(await tabsOfGroup(page, "deploy"), ["provision", "azure", "powerplatform", "email"]);
      await page.click(`.tab-group[data-group="settings"]`);
      assert.ok(await page.locator("#config-status").isVisible());
      assert.ok(await page.locator("#cfg-smtp-host").isVisible());
      await page.evaluate(() => setActiveTab("agent"));
      assert.ok(await page.locator("#agent-config-section").isVisible());
      assert.equal(await page.locator("#portal-user").count(), 0);
      assert.equal(await page.locator("#portal-sign-out").count(), 0);
    }));
});
