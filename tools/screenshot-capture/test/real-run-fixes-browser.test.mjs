// Fixes from the first real-tenant matrix run (2026-12-01), each reproduced against the pretend Copilot Studio in a headless Chromium (no real tenant, no visible window):
//   - a classic Agents list that draws "More create options" before it answers clicks: the first click opens nothing, and the practice agent could not be created;
//   - a classic Test panel whose message box takes no typing for several seconds: the sample question could not be typed in the time the step gave itself.
// Each test skips itself when no browser is installed.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createExecutor } from "../executor.mjs";
import { createCaptureSession, runCaptureShot } from "../capture-run.mjs";
import { resolveAutonomy } from "../guard.mjs";
import { workPageOf } from "../harness-run.mjs";
import { detectBrowserAvailability, loadPlaywrightModule, verifyCapturedImageBuffer } from "../lab-runner.mjs";
import { createPracticeRegistry } from "../practice.mjs";
import * as R from "../scratch-recipes.mjs";
import { matchBuiltinRecipe } from "../recipes-builtin.mjs";
import { sanitizeSteps } from "../setup-steps.mjs";
import { FAKE_AGENT, FAKE_ENV_ID, FAKE_HOSTS, FAKE_PRACTICE_ENV_URL, createFakeProductSite } from "./fixtures/fake-product-site.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";
const real = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gateOk = () => ({ failed: null, async ensureSignedIn() { return { ok: true }; } });
const CONTEXT = { labTitle: "Team Assistant", key: "lab-a", questions: ["What can you help me with?"] };

function agentShot(filename, harness) {
  return {
    filename,
    moduleTitle: "Create the agent",
    product: "copilot-studio",
    harness,
    featureId: "mc-create-agent",
    section: "build",
    kind: "after",
    caption: "The new agent",
    alt: "The new agent",
    instructions: [],
    viewport: { width: 1280, height: 720 },
    callouts: [],
    capture: {
      version: 1,
      mode: "auto",
      why: "",
      needs: ["copilot-studio-agent"],
      agentNeeds: ["copilot-studio-agent"],
      missing: [],
      ready: true,
      route: { kind: "copilot-studio", screen: "overview", scope: "agent" },
      screen: { id: "overview", label: "the agent's Overview page" },
      path: ["Copilot Studio", "your agent", "Overview"],
      expect: { family: "copilot-studio", scope: "agent", paths: ["overview"], label: "the agent's Overview page", strict: true },
      reveal: [],
      landmarks: [],
      guide: [],
    },
  };
}

async function withTenant(options, fn) {
  const site = createFakeProductSite({ harnessMode: true, defaultDelayMs: 40, chatDelayMs: 80, ...options });
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await site.attach(context);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "real-run-fixes-"));
  const home = path.join(dir, "home");
  const registry = createPracticeRegistry(home);
  const lines = [];
  try {
    const page = await context.newPage();
    const autonomy = resolveAutonomy({ consented: true, level: "scratch", practiceEnvironmentUrl: FAKE_PRACTICE_ENV_URL, scratchContext: CONTEXT }, { allowPracticeWrites: true });
    const session = createCaptureSession({ autonomy, registry, home, agentSource: "created", writeGapMs: 0, effectMs: 2500, findMs: 4000, landmarkMs: 4000, landmarkSettleMs: 150, promptMs: 1200, switchWaitMs: 4000, switchTabMs: 6000, ...(options.session || {}) });
    const shoot = (shot) =>
      runCaptureShot({
        page: workPageOf(session, page),
        shot,
        session,
        effectiveMode: "autonomous",
        env: {},
        gate: gateOk(),
        assetsDir: path.join(dir, "a"),
        screenshotsDir: path.join(dir, "s"),
        sleep: real,
        log: (line) => lines.push(String(line)),
        verifyBuffer: verifyCapturedImageBuffer,
        readiness: { maxMs: 3000, answerMs: 10000 },
      });
    await fn({ site, registry, shoot, lines });
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("a classic Agents list that ignores the first clicks on More create options: the click is tried again, the menu opens, and the practice agent is made (both harnesses)", { skip, timeout: 300_000 }, async () => {
  for (const [harness, kind, prefix] of [["standard", "standard", /^Classic shots - /], ["microsoft-copilot", "copilot", /^Copilot shots - /]]) {
    await withTenant({ createMenuDeadMs: 7000, session: { createMenuMs: 20_000, agentListMs: 4000 } }, async ({ site, shoot }) => {
      const result = await shoot(agentShot(`agent.${harness}.png`, harness));
      assert.equal(result.status, "captured", `${harness}: ${result.error || result.message}`);
      assert.deepEqual(site.stats.createPicks, [kind], `${harness}: it chose the right create option`);
      assert.equal(site.practiceAgents().length, 1, `${harness}: one practice agent was made, not two`);
      assert.match(site.practiceAgents()[0].name, prefix);
      assert.deepEqual(site.stats.dangers, [], `${harness}: nothing off-limits was touched`);
      assert.equal(site.stats.accountOpens, 0, `${harness}: the lower left More options button was never clicked`);
    });
  }
});

test("the create-menu step tries a click that opened nothing again, with a short wait each time, and the option choice is still tried once", () => {
  const plan = R.createAgentOpenPlan("standard");
  const menu = plan.menu.find((s) => s.id === "create-menu");
  const option = plan.menu.find((s) => s.id === "create-option");
  assert.ok(menu.retries >= 3 && menu.timeoutMs <= 8000, "a swallowed click is tried again after a short wait");
  assert.equal(menu.findMs, 60_000, "the button itself is still waited for up to 60 seconds");
  assert.equal(option.retries, 0, "the choice that starts the form is never repeated");
  assert.equal(menu.exact, true, "and the menu is still found by its exact name only");
});

test("the patient flag survives step sanitizing on a type step only, and the ask-type step carries it with a long wait", () => {
  const [typed] = sanitizeSteps([{ id: "ask-type", action: "type", target: { role: "textbox", name: "Ask a question" }, text: { sample: "question" }, patient: true, findMs: 25000 }], { product: "copilot-studio" });
  assert.equal(typed.patient, true);
  assert.equal(typed.findMs, 25000);
  const [clicked] = sanitizeSteps([{ id: "x", action: "open", target: { role: "button", name: "Details" }, patient: true }], { product: "copilot-studio" });
  assert.equal(clicked.patient, undefined, "only typing is waited for this way");
  const ask = sanitizeSteps(R.askSteps({ classic: true }), { product: "copilot-studio" }).find((s) => s.id === "ask-type");
  assert.equal(ask.patient, true);
  assert.ok(ask.findMs >= 20_000);
});

const steps = (raw) => {
  const compiled = sanitizeSteps(raw, { product: "copilot-studio" });
  assert.equal(compiled.length, raw.length, "every step is allowed");
  return compiled;
};

async function withStandardPage(options, fn) {
  const site = createFakeProductSite({ harnessMode: true, realStandard: true, defaultDelayMs: 30, chatDelayMs: 60, chatStreamMs: 60, ...options });
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await site.attach(context);
  try {
    const page = await context.newPage();
    await page.goto(`https://${FAKE_HOSTS.previewStudio}/environments/${FAKE_ENV_ID}/bots/${FAKE_AGENT.id}/overview`);
    const autonomy = resolveAutonomy({ consented: true, level: "practice", practiceEnvironmentUrl: `https://${FAKE_HOSTS.studio}/environments/${FAKE_ENV_ID}/home` }, { allowPracticeWrites: true });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", practice: { agentId: FAKE_AGENT.id, envId: FAKE_ENV_ID }, inputs: { question: "What can you help me with?" }, sleep: real, findMs: 3000, effectMs: 2500, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    await fn({ site, page, executor });
  } finally {
    await browser.close();
  }
}

test("a classic Test panel whose box takes no typing for several seconds: the sample question is typed once it does, and the answer is waited for", { skip, timeout: 120_000 }, async () => {
  await withStandardPage({ chatBoxDeadMs: 9000 }, async ({ site, executor, page }) => {
    const result = await executor.run(steps(R.askSteps({ openTest: true, classic: true })));
    assert.equal(result.ok, true, JSON.stringify(result.failed));
    assert.equal(site.stats.answers, 1);
    assert.match(await page.locator("#chat").innerText(), /Agent: Here is an answer/);
  });
});

test("the old ask-type step (7 seconds, no more tries) gave up on the same slow box, which is what the real run showed", { skip, timeout: 120_000 }, async () => {
  await withStandardPage({ chatBoxDeadMs: 9000 }, async ({ executor }) => {
    const old = R.askSteps({ openTest: true, classic: true }).map((s) => (s.id === "ask-type" ? { ...s, findMs: undefined, patient: undefined } : s));
    const result = await executor.run(steps(old));
    assert.equal(result.ok, false, "without the longer wait the step runs out of time");
    assert.equal(result.failed?.id, "ask-type");
  });
});

// ── Run 2 (2026-12-01, bundles of a real run) ───────────────────────────────

test("a click on Test that the page swallows opens no pane: the pane's heading is the proof, the click is tried again, and the question is asked (the real run waited 25 seconds for a box that never came)", { skip, timeout: 120_000 }, async () => {
  await withStandardPage({ testPaneClosed: true, testToggleDeadMs: 4000 }, async ({ site, executor, page }) => {
    const result = await executor.run(steps(R.askSteps({ openTest: true, classic: true })));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
    assert.equal(site.stats.answers, 1);
    assert.equal(await page.locator("#test-pane").isVisible(), true);
    const open = result.steps.find((s) => s.id === "test-open");
    assert.equal(open.status, "ok");
    assert.ok(open.attempts.filter((a) => a.tried).length >= 2, "the click was made again");
  });
});

test("the Test step of the first real run (no proof that the pane opened) took the swallowed click for a success and then waited for a box that never came", { skip, timeout: 120_000 }, async () => {
  await withStandardPage({ testPaneClosed: true, testToggleDeadMs: 60_000 }, async ({ executor }) => {
    const old = R.askSteps({ openTest: true, classic: true }).map((s) => {
      if (s.id === "test-open") {
        const { expect: _expect, timeoutMs: _t, retries: _r, ...rest } = s;
        return rest;
      }
      return s.id === "ask-type" ? { ...s, findMs: 3000 } : s;
    });
    const result = await executor.run(steps(old));
    assert.equal(result.ok, false);
    assert.equal(result.failed?.id, "ask-type", "the pane never opened, so there was no box");
  });
});

test("a Test pane that is already open is not clicked again (the button toggles it)", { skip, timeout: 120_000 }, async () => {
  await withStandardPage({ testPaneClosed: true }, async ({ site, executor, page }) => {
    const first = await executor.run(steps(R.askSteps({ openTest: true, classic: true })));
    assert.equal(first.ok, true, JSON.stringify(first.failed));
    const second = await executor.run(steps(R.askSteps({ openTest: true, classic: true })));
    assert.equal(second.ok, true, JSON.stringify(second.failed));
    assert.equal(second.steps.find((s) => s.id === "test-open").effect, "already there");
    assert.equal(await page.locator("#test-pane").isVisible(), true, "the pane is still open");
    assert.equal(site.stats.answers, 2);
  });
});

/** The Agents list of the pretend Copilot Studio, with the recipe of the Agents list picture (the built-in one) on it. */
async function withAgentsList(options, fn) {
  const site = createFakeProductSite({ harnessMode: true, defaultDelayMs: 30, ...options });
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await site.attach(context);
  try {
    const page = await context.newPage();
    await page.goto(`https://${FAKE_HOSTS.previewStudio}/environments/${FAKE_ENV_ID}/agents`);
    const autonomy = resolveAutonomy({ consented: true, level: "read-only" });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", inputs: {}, sleep: real, findMs: 3000, effectMs: 2500, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    await fn({ site, page, executor });
  } finally {
    await browser.close();
  }
}

const AGENTS_LIST_SHOT = { filename: "create-agent-describe.png", product: "copilot-studio", section: "agents", kind: "ui-location", caption: "Where a Standard agent is created", alt: "The Agents page with the More create options menu open.", instructions: ["Select **More create options**."] };

test("an Agents list that draws More create options late and then ignores the first clicks: the picture's recipe still opens the menu (the real run failed after 6 seconds with one click)", { skip, timeout: 120_000 }, async () => {
  await withAgentsList({ createMenuLateMs: 2500, createMenuDeadMs: 7000 }, async ({ site, executor, page }) => {
    const recipe = matchBuiltinRecipe(AGENTS_LIST_SHOT);
    assert.equal(recipe.id, "cs.agents.create-options");
    const result = await executor.run(steps(recipe.rawSteps));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
    const open = result.steps.find((s) => s.id === "create-options-open");
    assert.ok(open.attempts.filter((a) => a.tried).length >= 2, "the first click was swallowed and a second one was made");
    assert.equal(site.stats.createMenuOpens, 1, "the menu was opened once");
    assert.equal(await page.getByRole("menuitem", { name: "Agent, Standard" }).isVisible(), true);
    assert.equal(site.stats.accountOpens, 0, "the lower left More options button was never clicked");
    assert.deepEqual(site.stats.createPicks, [], "nothing was chosen: nothing was created");
    assert.deepEqual(site.stats.dangers, []);
  });
});

test("waiting for a control to be drawn does not use up the clicks: the practice agent is made on a list that draws More create options late and swallows the first clicks", { skip, timeout: 300_000 }, async () => {
  await withTenant({ createMenuLateMs: 2500, createMenuDeadMs: 7500, session: { createMenuMs: 30_000, agentListMs: 4000 } }, async ({ site, shoot }) => {
    const result = await shoot(agentShot("agent.standard.png", "standard"));
    assert.equal(result.status, "captured", `${result.error || result.message}`);
    assert.deepEqual(site.stats.createPicks, ["standard"]);
    assert.equal(site.practiceAgents().length, 1, "one practice agent, not two");
    assert.equal(site.stats.accountOpens, 0);
  });
});

test("a menu that is already showing the option is not clicked again (the button toggles it)", { skip, timeout: 120_000 }, async () => {
  await withAgentsList({}, async ({ site, executor, page }) => {
    const recipe = matchBuiltinRecipe(AGENTS_LIST_SHOT);
    const first = await executor.run(steps(recipe.rawSteps));
    assert.equal(first.ok, true, JSON.stringify(first.failed));
    const second = await executor.run(steps(recipe.rawSteps));
    assert.equal(second.ok, true, JSON.stringify(second.failed));
    assert.equal(second.steps.find((s) => s.id === "create-options-open").effect, "already there");
    assert.equal(site.stats.createMenuOpens, 1, "the second run did not close the menu");
    assert.equal(await page.getByRole("menuitem", { name: "Agent, Standard" }).isVisible(), true);
  });
});
