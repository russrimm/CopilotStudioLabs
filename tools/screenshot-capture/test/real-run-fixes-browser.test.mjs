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
