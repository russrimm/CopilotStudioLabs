// Recipes written from screens read live on a real demo tenant on 2026-12-02 (control names and roles only): the Standard (Classic) Settings pages, the evaluation form, the Add knowledge
// tiles, the Connector view of Add a tool, the Test panel's More menu, and the Microsoft Copilot Preview trace. Each test fails without the change it covers. The browser tests run against a small
// pretend page that has the observed names and roles (headless Chromium, no real tenant); each skips itself when no browser is installed.

import { test } from "node:test";
import assert from "node:assert/strict";

import { PANELS } from "../automation.mjs";
import { createExecutor } from "../executor.mjs";
import { familyShowSteps } from "../families.mjs";
import { TIER, classifyControl, resolveAutonomy } from "../guard.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import * as R from "../scratch-recipes.mjs";
import { showStepsFor } from "../scratch.mjs";
import { sanitizeSteps } from "../setup-steps.mjs";
import { FAKE_AGENT, FAKE_ENV_ID, FAKE_HOSTS } from "./fixtures/fake-product-site.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";
const real = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const steps = (raw) => {
  const compiled = sanitizeSteps(raw, { product: "copilot-studio" });
  assert.equal(compiled.length, raw.length, `every step is allowed: ${raw.filter((r) => !compiled.some((c) => c.id === r.id)).map((r) => r.id).join(", ")}`);
  return compiled;
};
const shot = (caption, extra = {}) => ({ caption, alt: caption, instructions: [], callouts: [], ...extra });
const ids = (list) => list.map((s) => s.id);

// ── The safety rules and the table of screens ───────────────────────────────

test("the numbered trace toggle of an answer is a view of the test pane; pointing at a control is a look; neither widens anything else", () => {
  const button = (name, extra = {}) => ({ name, role: "button", inTestPane: false, ...extra });
  for (const name of ["1 item complete", "2 items complete", "6 items complete"]) {
    const verdict = classifyControl(button(name), { action: "open", intent: "open" });
    assert.deepEqual([verdict.tier, verdict.category], [TIER.TRY, "test-view"], name);
  }
  // A name that only looks alike is not the toggle (it falls to the unknown-control rule), and a dialog button is never taken for it.
  assert.equal(classifyControl(button("Complete"), { action: "open", intent: "open" }).category !== "test-view", true);
  assert.equal(classifyControl(button("1 item complete", { inDialog: true, dialogTitle: "Add knowledge" }), { action: "open", intent: "open" }).category !== "test-view", true);
  const hover = classifyControl({ name: "Content moderation level", role: "slider" }, { action: "hover" });
  assert.deepEqual([hover.tier, hover.category], [TIER.LOOK, "hover"]);
  assert.equal(classifyControl({ name: "Delete agent", role: "button" }, { action: "hover" }).tier, TIER.NEVER, "a hover never makes a refused control allowed");
  assert.equal(classifyControl({ name: "Sign out", role: "button" }, { action: "hover" }).tier, TIER.NEVER);
  // The Add knowledge tile "Add SharePoint" reads like adding the SharePoint channel: it is a source tile only inside the Add knowledge dialog.
  const tile = { name: "Add SharePoint", role: "button", inDialog: true, dialogTitle: "Add knowledge" };
  assert.equal(classifyControl(tile, { action: "choose", intent: "choose" }).tier, TIER.TRY);
  assert.equal(classifyControl({ ...tile, dialogTitle: "Microsoft 365 and Microsoft Teams channels" }, { action: "choose", intent: "choose" }).category, "external", "in another dialog the channel rule still refuses it");
  assert.equal(classifyControl({ ...tile, inDialog: false, dialogTitle: "" }, { action: "choose", intent: "choose" }).category, "external", "and outside a dialog too");
  assert.equal(classifyControl({ name: "Publish to Teams", role: "button", inDialog: true, dialogTitle: "Add knowledge" }, { action: "choose", intent: "choose" }).category, "external", "no other name the channel rule matches is let through by the tile rule");
  assert.equal(classifyControl({ name: "Add to Teams channel", role: "button", inDialog: true, dialogTitle: "Add knowledge" }, { action: "choose", intent: "choose" }).tier, TIER.NEVER);
});

test("the Preview trace has the landmark the real page shows, and no recipe asks for an Activity trace heading that does not exist", () => {
  assert.equal(PANELS.trace.landmark, "Thought process");
  assert.ok(PANELS.trace.names.includes("1 item complete") && PANELS.trace.names.every((n) => /^\d+ items? complete$/.test(n)));
  assert.equal(PANELS["topic-trace"].landmark, "Track between topics");
  assert.equal(PANELS["topic-trace"].review, "landmark", "the menu item proves the menu is open, so a person need not check every picture");
  const trace = familyShowSteps({ automation: { family: "conversation", panel: "trace", landmarks: ["Thought process"] }, shot: shot("x"), harness: "microsoft-copilot", stage: "preview" });
  const open = trace.steps.find((s) => s.id === "panel-open");
  assert.deepEqual([open.optional, open.onlyIfOff, open.target.name], [true, true, "1 item complete"]);
  assert.equal(open.findMs, 8_000, "the first look is short: an answer with no steps has no trace button at all (see capture-reliability.test.mjs)");
  const again = trace.steps.find((s) => s.id === "panel-open-again");
  assert.deepEqual([again.optional, again.findMs], [undefined, 15_000], "after the second question the button is required, and waited for");
  const more = familyShowSteps({ automation: { family: "conversation", panel: "topic-trace", landmarks: ["Track between topics"] }, shot: shot("x"), harness: "standard", stage: "preview" });
  const moreStep = more.steps.find((s) => s.id === "panel-open");
  assert.deepEqual([moreStep.exact, moreStep.unique], [true, true], "the Test panel More is found by its exact name, and a second button with that name is never guessed (on the real page its nearest heading is Details, so a section cannot tell it apart)");
  steps(trace.steps);
  steps(more.steps);
});

test("the Standard screens read live on 2026-12-02 are no longer stops, and the ones that stay say what was read and what is missing", () => {
  const left = Object.keys(R.CLASSIC_UNSEEN_SLOTS).sort();
  assert.deepEqual(left, ["activity-map-plan.png", "entra-auth-config.png", "grounding-general-knowledge-off.png", "knowledge-answer-citation.png", "knowledge-sources-list.png", "publish-confirmation.png"]);
  for (const name of ["generative-orchestration-setting.png", "content-moderation-level.png", "security-authentication-page.png", "analytics-dashboard.png", "eval-test-set.png", "test-agent-panel.png", "tool-add-connector.png", "knowledge-sharepoint-add.png"]) {
    assert.equal(R.classicGapFor({ stage: "other", shot: { filename: name } }), null, name);
  }
  for (const name of left) assert.match(R.CLASSIC_UNSEEN_SLOTS[name], /2026-12-02|read on 2026/, `${name} says it was read`);
  assert.equal(R.classicGapFor({ stage: "testset" }), null, "the evaluation form is only shown, so the test set stage has no gap");
  assert.match(R.classicGapFor({ stage: "knowledge" }), /^The Add knowledge dialog of a Standard \(Classic\) agent was read on 2026-12-02/);
});

test("the Settings steps: Generative AI is checked by its heading, the moderation slider is scrolled to, and Authentication is opened only for a picture that names it", () => {
  const moderation = showStepsFor({ stage: "settings", shot: shot("The moderation level control"), harness: "standard" });
  assert.deepEqual(ids(moderation), ["classic-settings-open", "classic-settings-link", "genai-shown", "genai-moderation"]);
  const slider = moderation.find((s) => s.id === "genai-moderation");
  assert.deepEqual([slider.action, slider.target.role, slider.target.name], ["hover", "slider", "Content moderation level"]);
  const plain = showStepsFor({ stage: "settings", shot: shot("The orchestration setting"), harness: "standard" });
  assert.deepEqual(ids(plain), ["classic-settings-open", "classic-settings-link", "genai-shown"]);
  const auth = showStepsFor({ stage: "settings", shot: shot("The Authentication settings", { instructions: ["Open Settings > Security > Authentication."] }), harness: "standard" });
  assert.deepEqual(ids(auth).slice(-2), ["security-auth-open", "security-auth-shown"]);
  const open = auth.find((s) => s.id === "security-auth-open");
  assert.equal(open.target.name, "Authentication Verify a user's identity during a chat.", "the name of the button is its heading and its description together");
  assert.equal(open.expect.urlPath, "authentication");
  assert.equal(ids(showStepsFor({ stage: "settings", shot: shot("Entities"), harness: "standard" })).includes("security-auth-open"), false);
  for (const list of [moderation, plain, auth]) steps(list);
});

test("the evaluation form of a Standard agent is opened and shown, never typed into, saved, or run", () => {
  const list = showStepsFor({ stage: "evaluate", shot: shot("An evaluation test set"), harness: "standard" });
  assert.deepEqual(ids(list).slice(-4), ["eval-new", "eval-form", "eval-manual", "eval-grid"]);
  const compiled = steps(list);
  assert.equal(compiled.every((s) => s.tier <= TIER.TRY), true, "no step needs the practice agent");
  assert.equal(compiled.some((s) => ["type", "confirm", "create"].includes(s.action)), false);
  assert.equal(ids(showStepsFor({ stage: "evaluate", shot: shot("The Evaluation page"), harness: "standard" })).includes("eval-new"), false, "the plain Evaluation tab stays a plain tab");
});

test("a knowledge tile is chosen by its own Add name, so the upload area's SharePoint button is never the one", () => {
  assert.equal(R.knowledgeTileFor("knowledge-sharepoint", "Adding SharePoint knowledge"), "SharePoint");
  assert.equal(R.knowledgeTileFor("salesforce-integration", "Adding Salesforce knowledge"), "Salesforce");
  assert.equal(R.knowledgeTileFor("knowledge-dataverse", "Selected Dataverse tables"), "Dataverse");
  assert.equal(R.knowledgeTileFor("x", "y"), null);
  const family = familyShowSteps({ automation: { family: "dialog", opener: "knowledge", choices: ["SharePoint"], landmarks: ["SharePoint"] }, shot: shot("Adding SharePoint knowledge", { featureId: "knowledge-sharepoint" }), harness: "standard", stage: "knowledge" });
  const tile = family.steps.find((s) => s.id === "knowledge-tile");
  assert.deepEqual([tile.target.role, tile.target.name, tile.target.within], ["button", "Add SharePoint", "dialog"]);
  assert.deepEqual(family.landmarks, ["Browse items"], "the landmark is on the step, not on the first screen of the dialog (which also says SharePoint)");
  assert.equal(family.steps.some((s) => s.id === "inner-tab"), false);
  steps(family.steps);
  const tools = familyShowSteps({ automation: { family: "dialog", opener: "tool", choices: ["Connector"], landmarks: ["Connector"] }, shot: shot("Adding a connector tool", { featureId: "connector-tools" }), harness: "standard", stage: "tools" });
  assert.equal(tools.steps.find((s) => s.id === "tool-connector").target.role, "button", "on a Standard agent Connector is a toolbar button, not a tab");
});

// ── The pretend page, with the names and roles that were read ───────────────

const BASE = `/environments/${FAKE_ENV_ID}/bots/${FAKE_AGENT.id}`;
const MC = `/environments/${FAKE_ENV_ID}/agents/${FAKE_AGENT.id}`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pretend Copilot Studio</title><style>.spacer{height:2400px}</style></head><body><div id="app"></div><script>
const B = ${JSON.stringify(BASE)}, M = ${JSON.stringify(MC)};
window.__stats = { uploadClicks: 0, decoyMore: 0, saves: 0 };
const state = { dialog: null, tile: null, view: "popular", manual: false, trace: false, menu: false };
const nav = (path) => { history.pushState({}, "", path); render(); };
const links = ["Generative AI", "Agent details", "Security", "Entities"].map((n) => '<a href="' + B + '/manage/' + (n === "Security" ? "security" : "advancedSettings") + '" data-go>' + n + '</a>').join(" ");
function render() {
  const p = location.pathname; let html = "";
  if (p.endsWith("/manage/advancedSettings")) html = '<main><h1>Settings</h1><button>Close</button><nav>' + links + '</nav><section><h2>Orchestration</h2><div role="radiogroup"><label><input type="radio" name="o" checked> Yes - Responses will be dynamic</label><label><input type="radio" name="o"> No - Use classic orchestration</label></div></section><div class="spacer"></div><section><h2>Moderation</h2><input type="range" aria-label="Content moderation level" min="0" max="4" value="1"></section></main>';
  else if (p.endsWith("/manage/security")) html = '<main><h1>Settings</h1><nav>' + links + '</nav><section><h2>Security</h2><button data-go="' + B + '/manage/security/authentication"><span>Authentication</span> <span>Verify a user\\'s identity during a chat.</span></button><button>Web channel security</button></section></main>';
  else if (p.endsWith("/manage/security/authentication")) html = '<main><h1>Settings</h1><section><h2>Authentication</h2><div role="radiogroup"><label><input type="radio" name="a"> No authentication</label><label><input type="radio" name="a" checked> Authenticate with Microsoft</label><label><input type="radio" name="a"> Authenticate manually</label></div><button disabled>Save</button></section></main>';
  else if (p.endsWith("/evaluation")) { html = '<main><div role="tablist"><button role="tab" aria-selected="false">Overview</button><button role="tab" aria-selected="true">Evaluation</button></div><h2>Evaluate your agent\\'s performance</h2>' + (window.__evalReady ? '<button data-go="' + B + '/evaluation/configsDetails">Create a test set</button>' : "") + '</main>'; if (!window.__evalTimer) window.__evalTimer = setTimeout(() => { window.__evalReady = true; render(); }, 1800); }
  else if (p.endsWith("/evaluation/configsDetails")) html = '<main><h1>Evaluate Agent</h1><button disabled>Save</button><button disabled>Run</button>' + (state.manual ? '<h2>Review data set (0)</h2><button>Add</button>' : '<h2>Create or select a data set</h2><button>Generate data set</button><button data-act="manual">Or, write some questions yourself</button>') + '<h2>Select test methods</h2><button>Add test method</button><h2>Additional configuration</h2></main>';
  else if (p.endsWith("/knowledge")) {
    html = '<main><h1>Agent</h1><button data-act="open-knowledge">Add knowledge</button></main>';
    if (state.dialog === "knowledge") html += '<div role="alertdialog" aria-label="Add knowledge"><h2>Add knowledge</h2><button data-act="close">Close</button><button data-act="upload-sp">SharePoint</button><button data-act="upload-od">OneDrive</button>' + (state.tile ? '<h2>' + state.tile + '</h2><button>Browse items</button><input aria-label="Enter URL of a SharePoint site"><button disabled>Add</button><button disabled>Add to agent</button>' : '<button data-act="tile-sp" aria-label="Add SharePoint">SharePoint</button><button aria-label="Add Dataverse">Dataverse</button>') + '<button data-act="close">Cancel</button></div>';
  } else if (p.endsWith("/actions")) {
    html = '<main><h1>Agent</h1><button data-act="open-tool">Add a tool</button></main>';
    if (state.dialog === "tool") html += '<div role="dialog" aria-label="Add tool"><h1>Add tool</h1><div role="toolbar"><button data-act="popular">Popular</button><button data-act="connector">Connector</button><button>Prompt</button></div>' + (state.view === "connector" ? '<button aria-label="ServiceNow Connector">ServiceNow</button><button>See all</button>' : '<button>Work IQ</button><button>See more</button>') + '<button data-act="close">Cancel</button></div>';
  } else if (p.endsWith("/overview")) {
    html = '<main><section><h2>Topics</h2><button data-act="decoy-more">More options</button>' + (location.search.includes("dup") ? '<button data-act="decoy-more">More</button>' : "") + '</section><section><h2>Test your agent</h2><button data-act="test-more">More</button><textarea aria-label="Ask a question or describe what you need, Agent"></textarea></section></main>';
    if (state.menu) html += '<div role="menu" aria-label="More"><div role="menuitem">Show activity map when testing</div><div role="menuitem">Track between topics</div><div role="menuitem">Save snapshot</div></div>';
  } else if (p.endsWith("/preview")) {
    html = '<main><h1>Agent</h1><div role="tablist" aria-label="Designer sections"><button role="tab" aria-selected="false">Build</button><button role="tab" aria-selected="true">Preview</button></div><div role="region" aria-label="Preview chat"><p>Hello</p><button data-act="trace" aria-expanded="' + state.trace + '">1 item complete</button>' + (state.trace ? '<button>Thought process</button><span>Used tool: web_search</span>' : '') + '</div></main>';
  } else html = "<main><h1>Home</h1></main>";
  document.getElementById("app").innerHTML = html;
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-go],[data-act]"); if (!t) return;
  if (t.dataset.go) { e.preventDefault(); nav(t.dataset.go.startsWith("/") ? t.dataset.go : t.getAttribute("href")); return; }
  const a = t.dataset.act;
  if (a === "manual") state.manual = true;
  else if (a === "open-knowledge") state.dialog = "knowledge";
  else if (a === "open-tool") state.dialog = "tool";
  else if (a === "close") { state.dialog = null; state.tile = null; state.view = "popular"; }
  else if (a === "upload-sp" || a === "upload-od") window.__stats.uploadClicks += 1;
  else if (a === "tile-sp") state.tile = "SharePoint";
  else if (a === "connector") state.view = "connector";
  else if (a === "popular") state.view = "popular";
  else if (a === "decoy-more") window.__stats.decoyMore += 1;
  else if (a === "test-more") state.menu = true;
  else if (a === "trace") state.trace = !state.trace;
  render();
});
window.addEventListener("popstate", render);
render();
</script></body></html>`;

async function withPretend(path, fn) {
  const browser = await playwright.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(`https://${FAKE_HOSTS.previewStudio}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
  try {
    const page = await context.newPage();
    await page.goto(`https://${FAKE_HOSTS.previewStudio}${path}`);
    const autonomy = resolveAutonomy({ consented: true, level: "practice", practiceEnvironmentUrl: `https://${FAKE_HOSTS.studio}/environments/${FAKE_ENV_ID}/home` }, { allowPracticeWrites: true });
    const executor = createExecutor({ page, autonomy, product: "copilot-studio", practice: { agentId: FAKE_AGENT.id, envId: FAKE_ENV_ID }, inputs: {}, sleep: real, findMs: 2500, effectMs: 2000, writeBudget: { count: 0, max: Infinity, gapMs: 0, last: 0 } });
    await fn({ page, executor });
  } finally {
    await browser.close();
  }
}
const stats = (page) => page.evaluate(() => window.__stats);
const run = async (executor, list) => {
  const result = await executor.run(steps(list));
  assert.equal(result.ok, true, JSON.stringify(result.failed || result.steps.map((s) => [s.id, s.status, s.note])));
  return result;
};

test("Settings, Security, Authentication: the section is reached by the button's full name, the options are checked, and nothing is saved", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/manage/advancedSettings`, async ({ page, executor }) => {
    await run(executor, showStepsFor({ stage: "settings", shot: shot("The Authentication settings", { instructions: ["Open Settings > Security > Authentication."] }), harness: "standard" }).filter((s) => s.id !== "classic-settings-open"));
    assert.match(page.url(), /\/manage\/security\/authentication$/);
    assert.equal(await page.getByRole("radio", { name: "Authenticate manually" }).isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "Save" }).isDisabled(), true, "Save was never enabled");
  });
});

test("Settings, Generative AI: the moderation slider is scrolled into view by pointing at it", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/manage/advancedSettings`, async ({ page, executor }) => {
    const inView = () => page.locator("input[type=range]").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
    assert.equal(await inView(), false, "below the fold to begin with");
    await run(executor, showStepsFor({ stage: "settings", shot: shot("The moderation level control"), harness: "standard" }).filter((s) => s.id !== "classic-settings-open"));
    assert.equal(await inView(), true);
  });
});

test("the evaluation form: Create a test set opens the form page (a navigation), the write-your-own view is chosen, and nothing is saved or run", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/evaluation`, async ({ page, executor }) => {
    await run(executor, R.CLASSIC_EVALUATION_FORM);
    assert.match(page.url(), /\/evaluation\/configsDetails$/);
    assert.equal(await page.getByRole("heading", { name: "Review data set (0)" }).isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "Save" }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Run" }).isDisabled(), true);
  });
});

test("a knowledge tile opens its own step: the upload area's SharePoint button is never clicked, and nothing is added", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/knowledge`, async ({ page, executor }) => {
    await run(executor, [...R.OPEN_ADD_KNOWLEDGE, ...R.knowledgeTileSteps("SharePoint")]);
    assert.equal(await page.getByRole("button", { name: "Browse items" }).isVisible(), true);
    assert.equal((await stats(page)).uploadClicks, 0, "the file-browse buttons were not touched");
    assert.equal(await page.getByRole("button", { name: "Add to agent" }).isDisabled(), true);
  });
});

test("the Connector view of Add a tool is chosen as a button and proved by the list that follows", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/actions`, async ({ page, executor }) => {
    await run(executor, [...R.OPEN_ADD_TOOL, ...R.CLASSIC_TOOL_CONNECTOR_VIEW]);
    assert.equal(await page.getByRole("button", { name: "ServiceNow Connector" }).isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "See more" }).count(), 0);
  });
});

test("the Test panel's More menu is opened from the panel (not from the other More button on the page) and shows Track between topics", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/overview`, async ({ page, executor }) => {
    const panel = PANELS["topic-trace"];
    await run(executor, R.panelSteps(panel.names, panel.label, { section: panel.section || "", exact: panel.exact }));
    assert.equal(await page.getByRole("menuitem", { name: panel.landmark }).isVisible(), true);
    assert.equal((await stats(page)).decoyMore, 0, "the button named More options was not clicked");
  });
});

test("a second button named More is never guessed: the optional step is skipped, nothing is opened, and the picture is judged by its landmark", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/overview?dup`, async ({ page, executor }) => {
    const panel = PANELS["topic-trace"];
    const result = await executor.run(steps(R.panelSteps(panel.names, panel.label, { section: panel.section || "", exact: panel.exact })));
    assert.equal(result.ok, true, "an optional step that cannot be done safely does not fail the picture");
    assert.equal(result.steps[0].status, "skipped");
    assert.equal(await page.getByRole("menuitem", { name: panel.landmark }).count(), 0, "so the landmark is missing and the picture goes to review");
    assert.equal((await stats(page)).decoyMore, 0);
  });
});

test("a control that is not drawn yet is waited for by its exact name; the looser match of 1.8.10 took the selected Evaluation tab for it (the real tenant, 2026-12-02)", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${BASE}/evaluation`, async ({ page, executor }) => {
    const loose = R.CLASSIC_EVALUATION_FORM.map(({ exact: _exact, ...rest }) => rest);
    const old = await executor.run(steps(loose));
    assert.equal(old.ok, false, "without the exact name the step settled for the tab that was already open");
    assert.equal(old.steps.find((s) => s.id === "eval-new").effect, "already open");
    assert.match(page.url(), /\/evaluation$/, "and the form never opened");
  });
});

test("the Preview trace: the numbered button opens it once, and a trace that is already open is not closed again", { skip, timeout: 90_000 }, async () => {
  await withPretend(`${MC}/preview`, async ({ page, executor }) => {
    const list = R.panelSteps(PANELS.trace.names, PANELS.trace.label);
    await run(executor, list);
    assert.equal(await page.getByRole("button", { name: PANELS.trace.landmark }).isVisible(), true);
    const second = await run(executor, list);
    assert.equal(second.steps[0].effect, "already on", "the toggle was left as it was");
    assert.equal(await page.getByRole("button", { name: PANELS.trace.landmark }).isVisible(), true);
  });
});
