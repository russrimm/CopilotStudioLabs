// Round two of the capture playbook (companion 1.8.12), from the first real run of 1.8.11 on the demo tenant (2026-12-02): the Test panel's More menu was left open after its picture and stopped the
// next two slots, and the Preview trace picture was taken without the Thought process because the answer was not finished when the trace button was looked for, and because the lab's own question
// made an answer with no steps (so there was no button at all). Each browser test runs against a small pretend page with the observed names and roles (headless Chromium, no real tenant) and fails
// without the change it covers; each skips itself when no browser is installed.

import { test } from "node:test";
import assert from "node:assert/strict";

import { createExecutor } from "../executor.mjs";
import { familyShowSteps } from "../families.mjs";
import { TIER, classifyControl, resolveAutonomy } from "../guard.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import * as R from "../scratch-recipes.mjs";
import { sanitizeSteps } from "../setup-steps.mjs";
import { FAKE_AGENT, FAKE_ENV_ID, FAKE_HOSTS } from "./fixtures/fake-product-site.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";
const real = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BASE = `/environments/${FAKE_ENV_ID}/bots/${FAKE_AGENT.id}`;
const MC = `/environments/${FAKE_ENV_ID}/agents/${FAKE_AGENT.id}`;

const steps = (raw) => {
  const compiled = sanitizeSteps(raw, { product: "copilot-studio" });
  assert.equal(compiled.length, raw.length, `every step is allowed: ${raw.filter((r) => !compiled.some((c) => c.id === r.id)).map((r) => r.id).join(", ")}`);
  return compiled;
};

async function withPage(html, path, options, fn) {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(`https://${FAKE_HOSTS.previewStudio}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  try {
    const page = await context.newPage();
    await page.goto(`https://${FAKE_HOSTS.previewStudio}${path}`);
    const autonomy = resolveAutonomy({ consented: true, level: "practice", practiceEnvironmentUrl: `https://${FAKE_HOSTS.studio}/environments/${FAKE_ENV_ID}/home` }, { allowPracticeWrites: true });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", practice: { agentId: FAKE_AGENT.id, envId: FAKE_ENV_ID }, inputs: { question: "What can you help me with?" }, sleep: real, findMs: 2500, effectMs: 2000, answerMs: 20_000, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 }, ...options });
    await fn({ page, executor });
  } finally {
    await browser.close();
  }
}

// ── The Debug mode switch is a view of the page ─────────────────────────────

test("the Debug mode switch of the Preview tab is a view, not a setting: it is allowed on its own name and role, and no other switch is widened", () => {
  const verdict = classifyControl({ name: "Debug mode", role: "switch", inDialog: false }, { action: "choose", intent: "choose" });
  assert.deepEqual([verdict.tier, verdict.category], [TIER.TRY, "test-view"]);
  assert.equal(classifyControl({ name: "Enable memory (preview)", role: "switch", inDialog: false }, { action: "choose", intent: "choose" }).tier, TIER.PRACTICE, "a setting of the agent still needs the practice agent");
  assert.notEqual(classifyControl({ name: "Debug mode", role: "switch", inDialog: true, dialogTitle: "Add knowledge" }, { action: "choose", intent: "choose" }).category, "test-view", "inside a dialog the rule does not apply");
  assert.notEqual(classifyControl({ name: "Debug mode", role: "button", inDialog: false }, { action: "click", intent: "click" }).category, "test-view", "only a switch");
});

// ── A menu the picture left open is closed, even after the capture took the focus off the page ──

const MENU_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend Standard agent</title></head><body><main><section><h2>Test your agent</h2><button type="button" id="more" aria-haspopup="menu">More</button><textarea aria-label="Ask a question or describe what you need, Agent"></textarea></section></main>
<div role="menu" id="menu" aria-label="More options" hidden style="position:fixed;left:40px;top:120px;width:260px;height:140px;background:#fff;border:1px solid #475569"><div role="menuitem" tabindex="-1">Show activity map when testing</div><div role="menuitem" tabindex="-1">Track between topics</div></div>
<script>
const menu = document.getElementById("menu");
document.getElementById("more").addEventListener("click", () => { menu.hidden = false; menu.querySelector("[role=menuitem]").focus(); });
// Like the real menu: the key closes it only when it reaches the menu, which it does only while the focus is inside.
menu.addEventListener("keydown", (e) => { if (e.key === "Escape") menu.hidden = true; });
</script></body></html>`;

test("the Test panel's menu that a picture left open is closed by the cleanup after the capture took the focus off the page (it stopped the next two slots of the first real run)", { skip, timeout: 90_000 }, async () => {
  await withPage(MENU_PAGE, `${BASE}/overview`, {}, async ({ page, executor }) => {
    const panel = { names: ["More"], label: "Test panel menu", exact: true };
    const result = await executor.run(steps(R.panelSteps(panel.names, panel.label, { exact: panel.exact })));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    assert.equal(await page.locator("#menu").isVisible(), true, "the menu is open for the picture");
    // What the capture does before the picture: nothing is focused and the pointer is out of the way.
    await executor.prepareForCapture();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    const cleaned = await executor.cleanup();
    assert.deepEqual(cleaned, { closed: true, left: 0 });
    assert.equal(await page.locator("#menu").isVisible(), false);
  });
});

// ── Round three (companion 1.8.13): an overlay that Escape does not close ──
// The second real run (1.8.12) still stopped two slots after `test-agent-panel.png` with "A dialog from the last picture would not close": the cleanup took the slow path (8.5 seconds) and something stayed open.
// What stayed open could not be reproduced on the demo tenant, so the cleanup now tries more ways and says exactly what stayed open, and a leftover no longer stops the run by itself (see scratch-browser.test.mjs).

const STUBBORN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend page</title></head><body><main><p>Plain text</p>
<button type="button" id="more" aria-label="More" aria-haspopup="menu" aria-expanded="false">...</button>
<button type="button" id="share" aria-label="Share" aria-haspopup="menu" aria-expanded="true" hidden>S</button>
<div role="menu" id="menu" aria-label="More options" hidden style="position:fixed;left:40px;top:120px;width:260px;height:140px;background:#fff;border:1px solid #475569"><div role="menuitem" tabindex="-1">Show activity map when testing</div><div role="menuitem" tabindex="-1">Track between topics</div></div>
<div role="dialog" id="stuck" aria-label="Unplanned prompt" hidden style="position:fixed;left:40px;top:300px;width:300px;height:120px;background:#fff;border:1px solid #475569"><p>Waiting</p></div>
</main><script>
window.__clicks = [];
const q = new URLSearchParams(location.search);
const more = document.getElementById("more"), menu = document.getElementById("menu"), share = document.getElementById("share");
more.addEventListener("click", () => { const open = menu.hidden; menu.hidden = !open; more.setAttribute("aria-expanded", String(open)); });
share.addEventListener("click", () => window.__clicks.push("share"));
// Nothing here closes on Escape: the key is swallowed before any handler of the page sees it.
window.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
if (q.get("share")) { menu.hidden = false; share.hidden = false; }
if (q.get("stuck")) document.getElementById("stuck").hidden = false;
</script></body></html>`;

const withTrace = () => {
  const events = [];
  return { events, trace: { event: (name, data) => events.push({ event: name, ...data }) } };
};

test("a menu that Escape cannot close is closed by clicking the button that opened it again, through the same rules as every click", { skip, timeout: 90_000 }, async () => {
  const { events, trace } = withTrace();
  await withPage(STUBBORN_PAGE, `${BASE}/overview`, { trace, shot: "test-agent-panel.png" }, async ({ page, executor }) => {
    const result = await executor.run(steps(R.panelSteps(["More"], "Test panel menu", { exact: true })));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    assert.equal(await page.locator("#menu").isVisible(), true);
    await executor.prepareForCapture();
    const cleaned = await executor.cleanup();
    assert.deepEqual(cleaned, { closed: true, left: 0 });
    assert.equal(await page.locator("#menu").isVisible(), false);
    const gate = events.find((e) => e.event === "gate" && e.strategy === "opener");
    assert.deepEqual([gate.category, gate.allowed], ["close-popup", true]);
  });
});

test("the button of an open menu is clicked only when the rules allow it: a Share button is never clicked, and what stayed open is named", { skip, timeout: 90_000 }, async () => {
  const { events, trace } = withTrace();
  await withPage(STUBBORN_PAGE, `${BASE}/overview?share=1`, { trace, shot: "test-agent-panel.png" }, async ({ page, executor }) => {
    const cleaned = await executor.cleanup();
    assert.equal(cleaned.closed, false);
    assert.equal(cleaned.left, 1);
    assert.deepEqual(await page.evaluate(() => window.__clicks), [], "Share was not clicked");
    assert.deepEqual(cleaned.overlays.map((o) => [o.kind, o.role, o.name]), [["menu", "menu", "More options"]]);
    assert.ok(cleaned.overlays[0].controls.includes("Track between topics"), "the control names say which menu it is");
    assert.ok(cleaned.tried.includes("escape-each"));
    const gate = events.find((e) => e.event === "gate" && e.strategy === "opener");
    assert.deepEqual([gate.category, gate.allowed, gate.denied], ["external", false, "never"]);
    const left = events.find((e) => e.event === "overlay-left-open");
    assert.deepEqual([left.shot, left.left, left.overlays], ["test-agent-panel.png", 1, ["menu:menu:More options"]], "the trace says exactly what stayed open");
    assert.ok(left.controls.includes("0:Track between topics"), "and the names of the controls in it");
  });
});

test("a dialog that nothing closes is left alone and named by its role and name, with nothing clicked", { skip, timeout: 90_000 }, async () => {
  const { events, trace } = withTrace();
  await withPage(STUBBORN_PAGE, `${BASE}/overview?stuck=1`, { trace, shot: "x.png" }, async ({ page, executor }) => {
    const cleaned = await executor.cleanup();
    assert.equal(cleaned.left, 1);
    assert.deepEqual(cleaned.overlays.map((o) => [o.kind, o.role, o.tag, o.name]), [["dialog", "dialog", "div", "Unplanned prompt"]]);
    assert.ok(events.some((e) => e.event === "overlay-left-open" && e.overlays[0] === "dialog:dialog:Unplanned prompt"));
    assert.deepEqual(await page.evaluate(() => window.__clicks), []);
  });
});

test("the button of a menu that is open is a toggle for a close step only, and only when no rule refuses its name", () => {
  const toggle = { name: "More", role: "button", hasPopup: true, expanded: true, inDialog: false };
  const verdict = classifyControl(toggle, { action: "close", intent: "close" });
  assert.deepEqual([verdict.tier, verdict.category], [TIER.TRY, "close-popup"]);
  assert.notEqual(classifyControl(toggle, { action: "click", intent: "click" }).category, "close-popup", "a click that is not a close step is judged as before");
  assert.notEqual(classifyControl({ ...toggle, expanded: false }, { action: "close", intent: "close" }).category, "close-popup", "a menu that is not open has nothing to close");
  assert.notEqual(classifyControl({ ...toggle, hasPopup: false }, { action: "close", intent: "close" }).category, "close-popup");
  assert.notEqual(classifyControl({ ...toggle, inDialog: true, dialogTitle: "Add knowledge" }, { action: "close", intent: "close" }).category, "close-popup", "inside a dialog the rule does not apply");
  for (const name of ["Share", "Delete agent", "Open account menu for Someone", "Publish"]) {
    assert.notEqual(classifyControl({ ...toggle, name }, { action: "close", intent: "close" }).category, "close-popup", name);
  }
  assert.equal(classifyControl({ ...toggle, name: "Share" }, { action: "close", intent: "close" }).tier, TIER.NEVER);
});

// ── The answer is waited for until it is really there, and the trace is opened from it ──

// The chat of the Microsoft Copilot Preview tab, as it was read: the sent message appears at once, a line "Thinking" (when there is one) comes a little later, the answer after that, and a numbered
// button ("1 item complete") only on an answer that took steps and only while Debug mode is on. Which answers take steps, when each part comes, and Debug mode's first state are set by the address.
const CHAT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend Preview</title></head><body><main><h1>Agent</h1>
<div role="tablist" aria-label="Designer sections"><button role="tab" aria-selected="false">Build</button><button role="tab" aria-selected="true">Preview</button></div>
<div><input type="checkbox" role="switch" id="dbg"><label for="dbg">Debug mode</label></div>
<div role="region" aria-label="Preview chat"><div id="log"></div><textarea id="box" aria-label="Message Agent Chat message input"></textarea><button type="button" id="send">Send</button></div></main><script>
const q = new URLSearchParams(location.search);
const takesSteps = q.get("steps") || "none";
const thinkAt = q.get("think") === "late" ? 1200 : q.get("think") === "none" ? -1 : 100;
const answerAt = Number(q.get("answer") || 400);
const dbg = document.getElementById("dbg");
dbg.checked = q.get("debug") !== "off";
window.__asks = [];
const log = document.getElementById("log");
document.getElementById("send").addEventListener("click", () => {
  const box = document.getElementById("box");
  const text = box.value.trim();
  if (!text) return;
  box.value = "";
  window.__asks.push(text);
  const n = window.__asks.length;
  const you = document.createElement("p");
  you.textContent = "You said " + text;
  log.appendChild(you);
  let think = null;
  if (thinkAt >= 0) setTimeout(() => { think = document.createElement("div"); think.textContent = "Thinking"; log.appendChild(think); }, thinkAt);
  setTimeout(() => {
    if (think) think.remove();
    const p = document.createElement("p");
    p.textContent = "Here is the answer number " + n + ".";
    log.appendChild(p);
    const hasSteps = (takesSteps === "first" && n === 1) || (takesSteps === "second" && n === 2);
    if (hasSteps && dbg.checked) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-expanded", "false");
      b.textContent = "1 item complete";
      const body = document.createElement("div");
      body.hidden = true;
      body.innerHTML = '<button type="button">Thought process</button> <span>Used tool: web_search</span>';
      b.addEventListener("click", () => { const open = b.getAttribute("aria-expanded") !== "true"; b.setAttribute("aria-expanded", String(open)); body.hidden = !open; });
      log.appendChild(b);
      log.appendChild(body);
    }
  }, answerAt);
});
</script></body></html>`;

const traceSteps = () => {
  const shot = { caption: "The activity trace of an answer", alt: "The activity trace", instructions: [], callouts: [] };
  const planned = familyShowSteps({ automation: { family: "conversation", panel: "trace", question: "question", landmarks: ["Thought process"] }, shot, harness: "microsoft-copilot", stage: "preview" });
  return planned.steps;
};
const asks = (page) => page.evaluate(() => window.__asks.slice());

test("the answer is waited for until it is there: a sent message and a late Thinking line are not an answer (the first real run took the picture 1.7 seconds after sending)", { skip, timeout: 90_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?think=late&answer=3200`, {}, async ({ page, executor }) => {
    const result = await executor.run(steps(R.askSteps({ question: "question" })));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    assert.equal(await page.getByText("Here is the answer number 1.").count(), 1, "the answer is on the page when the wait ends");
  });
});

test("an answer that is never seen working is waited for by a quiet period, not by the sent message alone", { skip, timeout: 90_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?think=none&answer=2600`, {}, async ({ page, executor }) => {
    const result = await executor.run(steps(R.askSteps({ question: "question" })));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps));
    assert.equal(await page.getByText("Here is the answer number 1.").count(), 1);
  });
});

test("the trace of an answer with steps is opened from the first answer, and nothing more is asked", { skip, timeout: 90_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?steps=first`, { answerQuietMs: 700 }, async ({ page, executor }) => {
    const result = await executor.run(steps(traceSteps()));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
    assert.deepEqual((await asks(page)).length, 1, "one question");
    assert.equal(await page.getByRole("button", { name: "Thought process" }).isVisible(), true);
    assert.equal(await page.getByRole("switch", { name: "Debug mode" }).isVisible(), true, "Debug mode is on screen for the picture");
  });
});

test("a first answer with no steps leaves no trace button: one question about the agent's knowledge is asked, and its trace is opened", { skip, timeout: 120_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?steps=second`, { answerQuietMs: 700 }, async ({ page, executor }) => {
    const result = await executor.run(steps(traceSteps()));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
    const questions = await asks(page);
    assert.equal(questions.length, 2);
    assert.equal(questions[1], R.TRACE_QUESTION, "the second question is the one made for the trace");
    assert.equal(await page.getByRole("button", { name: "Thought process" }).isVisible(), true);
  });
});

test("Debug mode that is off is switched on before the question is asked, so the answer carries its trace", { skip, timeout: 90_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?steps=first&debug=off`, { answerQuietMs: 700 }, async ({ page, executor }) => {
    assert.equal(await page.getByRole("switch", { name: "Debug mode" }).isChecked(), false);
    const result = await executor.run(steps(traceSteps()));
    assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
    assert.equal(await page.getByRole("switch", { name: "Debug mode" }).isChecked(), true);
    assert.equal(await page.getByRole("button", { name: "Thought process" }).isVisible(), true);
  });
});

test("when neither answer took steps the recipe stops with a plain reason instead of leaving a picture without the Thought process", { skip, timeout: 120_000 }, async () => {
  await withPage(CHAT_PAGE, `${MC}/preview?steps=none`, { answerQuietMs: 700, findMs: 1500 }, async ({ page, executor }) => {
    const result = await executor.run(steps(traceSteps()));
    assert.equal(result.ok, false, "the run does not go on to the picture");
    assert.equal(result.failed.id, "panel-open-again");
    assert.equal(result.steps.find((s) => s.id === "panel-open-again").note, R.TRACE_MISSING);
    assert.equal((await asks(page)).length, 2, "one more question, never a third");
    assert.equal(await page.getByRole("button", { name: "Thought process" }).count(), 0);
  });
});
