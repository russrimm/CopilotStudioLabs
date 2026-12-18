// Companion 1.8.14, browser tests on small pretend pages shaped like what the demo tenant showed on 2026-12-17 (headless Chromium, no real tenant, no real address). Each one fails without
// the change it covers and skips itself when no Chromium is installed:
//  - a Learn-only screen is reached through the maker portal's left navigation by exact name, and its labels are WAITED for (a single page app draws them after its address settles);
//  - a notice titled "What's new" whose notes mention publishing, sharing, and admins is dismissed, so it no longer covers the control the next step needs;
//  - an answer that is complete but still has an element named like a loader on the page is finished after its text stops changing.

import { test } from "node:test";
import assert from "node:assert/strict";

import { judgeFamilyScreen } from "../capture-run.mjs";
import { createExecutor } from "../executor.mjs";
import { resolveAutonomy } from "../guard.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import { planLearnShot } from "../learn-path.mjs";
import { collectVisibleLabels } from "../redact.mjs";
import * as R from "../scratch-recipes.mjs";
import { sanitizeSteps } from "../setup-steps.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";
const real = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PRODUCT = "power-platform-ai-hub";
const HOST = "make.powerapps.com";

// The left navigation items are menu items whose accessible names carry a suffix; a page draws its labels after a short pause, like the real single page app.
const MAKER_PAGE = (drawMs) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Power Apps</title></head><body>
<header><button type="button" aria-label="Settings">S</button></header>
<nav aria-label="Left navigation"><div role="menuitem" tabindex="0" aria-label="Home" data-go="home">Home</div><div role="menuitem" tabindex="0" aria-label="Create" data-go="create">Create</div>
<div role="menuitem" tabindex="0" aria-label="Apps, press right arrow to navigate more options" data-go="apps">Apps</div></nav>
<main id="main"><h1>Welcome</h1><button type="button">Apps</button></main>
<script>
const pages = { home: "<h1>Welcome</h1><button>Start with design</button><button>Start with data</button>", create: "<h1>Create an app</h1><h2>Start from design</h2><h2>Start from data</h2>", apps: "<div role=tablist><button role=tab>My apps</button><button role=tab>Shared with me</button></div>" };
document.querySelectorAll("[data-go]").forEach((item) => item.addEventListener("click", () => {
  const main = document.getElementById("main");
  main.setAttribute("aria-busy", "true");
  main.innerHTML = "<p>Loading</p>";
  history.pushState({}, "", "/environments/e1/" + item.dataset.go);
  setTimeout(() => { main.removeAttribute("aria-busy"); main.innerHTML = pages[item.dataset.go]; }, ${drawMs});
}));
</script></body></html>`;

async function withMaker(drawMs, fn) {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(`https://${HOST}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: MAKER_PAGE(drawMs) }));
  try {
    const page = await context.newPage();
    await page.goto(`https://${HOST}/environments/e1/home`);
    const executor = createExecutor({ page, autonomy: resolveAutonomy({ consented: true, level: "read-only" }), product: PRODUCT, inputs: {}, sleep: real, findMs: 3000, effectMs: 4000, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    await fn({ page, executor });
  } finally {
    await browser.close();
  }
}

const planFor = (text, kind = "start") => planLearnShot({ productId: "custom-microsoft-power-apps", kind, text });
const family = (plan) => ({ id: "navigate", verified: plan.verified, review: "learn", landmarks: plan.landmarks.slice(0, 4), learn: { kind: "start", portal: plan.portal.id, screen: plan.screen.id, screenLabel: plan.screen.label, verified: plan.verified, via: plan.via, extra: [] } });
const compile = (plan) => {
  const steps = sanitizeSteps(plan.steps, { product: PRODUCT });
  assert.equal(steps.length, plan.steps.length, "every step is allowed by the safety rules");
  return steps;
};

test("a Learn-only step that names a navigation item opens that item by its exact name and waits for the screen's own labels", { skip, timeout: 60_000 }, async () => {
  await withMaker(900, async ({ page, executor }) => {
    const plan = planFor("Sign in to Power Apps, and then select **Apps**.");
    assert.equal(plan.screen.id, "apps");
    const result = await executor.run(compile(plan));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    assert.match(page.url(), /\/environments\/e1\/apps$/);
    // The main area has a button named Apps too: only the navigation item was used.
    assert.equal(await page.locator("#main button", { hasText: /^Apps$/ }).count(), 0, "the page was replaced by the Apps screen");
    const judged = await judgeFamilyScreen({ page, family: family(plan), collect: (p) => collectVisibleLabels(p, {}), sleep: real, waitMs: 5000 });
    assert.equal(judged, null, "every label of a screen read on the real tenant shows, so the picture is accepted");
  });
});

test("the labels of a screen are waited for before it is judged (the page draws them 1.5 seconds after its address changes)", { skip, timeout: 60_000 }, async () => {
  await withMaker(1500, async ({ page, executor }) => {
    const plan = planFor("Select **Create**.");
    // Only the address change is waited for by the step itself here, so the labels are not drawn yet when the step ends.
    const [step] = compile(plan);
    const result = await executor.run([{ ...step, expect: undefined }]);
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    const collect = (p) => collectVisibleLabels(p, {});
    const early = await judgeFamilyScreen({ page, family: family(plan), collect, sleep: real, waitMs: 0 });
    assert.ok(early && early.fatal, "judged at once, the labels are missing and nothing proves the screen");
    const waited = await judgeFamilyScreen({ page, family: family(plan), collect, sleep: real, waitMs: 6000 });
    assert.equal(waited, null, "judged after waiting for them, they show");
  });
});

test("a Learn-only path followed by name whose last name never shows is not photographed, and one that shows only some names is saved for review with a note", { skip, timeout: 60_000 }, async () => {
  await withMaker(100, async ({ page }) => {
    const collect = (p) => collectVisibleLabels(p, {});
    const generic = planFor("Select **Advanced options** and then **Preview features**.");
    assert.equal(generic.verified, false);
    const missed = await judgeFamilyScreen({ page, family: family(generic), collect, sleep: real, waitMs: 300 });
    assert.equal(missed.fatal, true);
    assert.equal(missed.code, "learn-unmatched");
    assert.match(missed.message, /no picture was kept/);
    const known = planFor("Sign in to Power Apps.");
    const partial = await judgeFamilyScreen({ page, family: { ...family(known), landmarks: ["Welcome", "Nothing like this anywhere"] }, collect, sleep: real, waitMs: 300 });
    assert.equal(partial.code, "recipe-review", "some of the names show, so the picture is taken and a person looks at it");
    assert.equal(partial.fatal, undefined);
    assert.match(partial.message, /Partly matched Home: the page shows “Welcome”, but not “Nothing like this anywhere”/);
  });
});

const NOTICE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend home</title></head><body>
<nav><button type="button" id="more" aria-label="More options">...</button></nav><main><h1>Home</h1><a href="#agents">Agents</a></main>
<div role="dialog" aria-label="What's new in Copilot Studio" id="notice" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10">
<div style="margin:60px auto;width:520px;background:#fff;padding:20px"><h2>What's new in Copilot Studio</h2>
<p>Publish your agent to more channels, share it with your team, ask your admin to connect it to another environment, and install new tools from the tenant catalog.</p>
<a href="#notes">Release notes, opens in a new tab</a><button type="button" aria-label="Close what's new dialog">x</button><button type="button" id="gotit">Got it</button></div></div>
<script>document.getElementById("gotit").addEventListener("click", () => document.getElementById("notice").remove());</script></body></html>`;

test("a notice titled What's new is dismissed even though its notes talk about publishing, sharing, and admins, so it no longer covers the next control (it stopped the switch to the classic experience on the real tenant)", { skip, timeout: 60_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("https://copilotstudio.microsoft.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: NOTICE_PAGE }));
  try {
    const page = await context.newPage();
    await page.goto("https://copilotstudio.microsoft.com/environments/e1/home");
    const executor = createExecutor({ page, autonomy: resolveAutonomy({ consented: true, level: "read-only" }), product: "copilot-studio", inputs: {}, sleep: real, findMs: 2000, effectMs: 1500, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    const [step] = sanitizeSteps([{ id: "agents", action: "open-nav", target: { role: "link", name: "Agents", within: "any" } }], { product: "copilot-studio" });
    const result = await executor.run([step]);
    assert.equal(await page.locator("#notice").count(), 0, "the notice was dismissed");
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
  } finally {
    await browser.close();
  }
});

const ANSWER_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend test pane</title></head><body><main><section><h2>Test your agent</h2>
<textarea aria-label="Message Agent Chat message input"></textarea><button type="button" id="send">Send</button><div id="log"></div></section></main>
<script>
document.getElementById("send").addEventListener("click", () => {
  const log = document.getElementById("log");
  document.querySelector("textarea").value = "";
  log.innerHTML = "<p>You: hello</p>";
  setTimeout(() => { log.innerHTML += "<p>Here is a complete answer that cites its sources and then stops changing.</p><span class='rationale-loading-dots' style='display:inline-block;width:8px;height:8px;background:#999'></span>"; }, 300);
});
</script></body></html>`;

test("an answer that is complete but has an element named like a loader left on the page is finished once its text stops changing (it timed out after 45 seconds on the real tenant)", { skip, timeout: 60_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("https://copilotstudio.preview.microsoft.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: ANSWER_PAGE }));
  try {
    const page = await context.newPage();
    await page.goto("https://copilotstudio.preview.microsoft.com/environments/e1/bots/b1/overview");
    const autonomy = resolveAutonomy({ consented: true, level: "practice", practiceEnvironmentUrl: "https://copilotstudio.microsoft.com/environments/e1/home" }, { allowPracticeWrites: true });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", practice: { agentId: "b1", envId: "e1" }, inputs: { question: "What can you help me with?" }, sleep: real, findMs: 2000, effectMs: 1500, answerMs: 12_000, answerWeakStableMs: 1200, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    const steps = sanitizeSteps(R.askSteps({ question: "question" }), { product: "copilot-studio" });
    const started = Date.now();
    const result = await executor.run(steps);
    assert.equal(result.ok, true, JSON.stringify(result.steps.map((s) => ({ id: s.id, st: s.status, note: s.note, attempts: s.attempts }))));
    assert.ok(Date.now() - started < 10_000, "it did not wait for the whole answer time");
    assert.match(result.steps.find((s) => s.id === "ask-wait").effect, /loader-like element/);
  } finally {
    await browser.close();
  }
});

const WELCOME_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend home</title></head><body>
<main><h1>Home</h1><a href="#agents">Agents</a></main>
<div role="dialog" aria-label="Welcome to the product" id="notice" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10">
<div style="margin:60px auto;width:520px;background:#fff;padding:20px"><h2>Welcome to the product</h2>
<p>Share what is new with your team, invite colleagues, and connect more environments to this product.</p>
<button type="button" id="accept">Accept</button><button type="button" id="closer">Close</button></div></div>
<script>window.accepted = false;
document.getElementById("accept").addEventListener("click", () => { window.accepted = true; document.getElementById("notice").remove(); });
document.getElementById("closer").addEventListener("click", () => document.getElementById("notice").remove());</script></body></html>`;

test("a notice judged by its title is closed with a plain dismissal and never with Accept, whatever its body asks", { skip, timeout: 60_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("https://copilotstudio.microsoft.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: WELCOME_PAGE }));
  try {
    const page = await context.newPage();
    await page.goto("https://copilotstudio.microsoft.com/environments/e1/home");
    const executor = createExecutor({ page, autonomy: resolveAutonomy({ consented: true, level: "read-only" }), product: "copilot-studio", inputs: {}, sleep: real, findMs: 2000, effectMs: 1500, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    const [step] = sanitizeSteps([{ id: "agents", action: "open-nav", target: { role: "link", name: "Agents", within: "any" } }], { product: "copilot-studio" });
    await executor.run([step]);
    assert.equal(await page.evaluate(() => window.accepted), false, "Accept was never pressed");
    assert.equal(await page.locator("#notice").count(), 0, "the plain Close dismissed it");
  } finally {
    await browser.close();
  }
});

const SLOW_ANSWER_PAGE = ANSWER_PAGE.replace("}, 300);", "}, 3000);").replace("log.innerHTML = \"<p>You: hello</p>\";", "log.innerHTML = \"<p>You: hello</p><span class='rationale-loading-dots' style='display:inline-block;width:8px;height:8px;background:#999'></span>\";");

test("a loader-like element is not taken for a finished answer while the first words are still on their way (a slow first token)", { skip, timeout: 60_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("https://copilotstudio.preview.microsoft.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: SLOW_ANSWER_PAGE }));
  try {
    const page = await context.newPage();
    await page.goto("https://copilotstudio.preview.microsoft.com/environments/e1/bots/b1/overview");
    const autonomy = resolveAutonomy({ consented: true, level: "practice", practiceEnvironmentUrl: "https://copilotstudio.microsoft.com/environments/e1/home" }, { allowPracticeWrites: true });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", practice: { agentId: "b1", envId: "e1" }, inputs: { question: "What can you help me with?" }, sleep: real, findMs: 2000, effectMs: 1500, answerMs: 20_000, answerWeakStableMs: 1200, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    const steps = sanitizeSteps(R.askSteps({ question: "question" }), { product: "copilot-studio" });
    const result = await executor.run(steps);
    assert.equal(result.ok, true, JSON.stringify(result.steps.map((s) => ({ id: s.id, st: s.status, note: s.note }))));
    assert.match(await page.locator("#log").innerText(), /complete answer/, "the answer had arrived when the step ended");
  } finally {
    await browser.close();
  }
});