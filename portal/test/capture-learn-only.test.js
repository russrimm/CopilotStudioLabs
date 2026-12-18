import test from "node:test";
import assert from "node:assert/strict";

import { classifyShot, describeShotCapture } from "../lib/capture/classify.js";
import { slotDepth } from "../lib/capture/picture-integrity.js";
import { sanitizeCaptureDescriptor } from "../lib/capture/plan.js";
import { buildSetupPlan } from "../lib/capture/setup-plan.js";
import { derivedSlotsForTopic } from "../lib/lab-builder/slots.js";

// A slot of a topic that comes only from Microsoft Learn, in a product a person added from a Learn hub page (custom-*).
const learnShot = (text, { kind = "ui-location", product = "custom-microsoft-power-apps", filename = "learn-x-start.png" } = {}) => ({
  filename,
  product,
  section: "learn",
  kind,
  caption: "Where it starts",
  alt: "The screen where it starts.",
  instructions: [kind === "after" ? "Complete every numbered step of this module." : "Follow step 1 of this module: " + text, kind === "after" ? `Capture the screen after the last step: ${text}` : "Stop on the screen it opens and capture it."],
  callouts: [],
});

test("a Learn-only slot keeps the bold names of its step, and a cut never leaves one bold marker alone", () => {
  const long = `Select **Create** > **Start with a page design**, and then pick the layout you want from the list of layouts that Power Apps shows you, which takes a moment to draw, then wait until the **Blank canvas app** card appears at the very start of the list that is shown`;
  const slots = derivedSlotsForTopic({ id: "learn-power-apps-x", name: "Create a canvas app", learnTopic: true, product: "custom-microsoft-power-apps" }, { source: "doc-derived", steps: [long, "Select **Save**."] });
  assert.equal(slots.length, 2);
  const [first] = slots[0].instructions;
  assert.match(first, /\*\*Create\*\*/);
  assert.match(first, /\*\*Start with a page design\*\*/);
  assert.equal((first.match(/\*\*/g) || []).length % 2, 0, "every bold name is closed");
  assert.match(slots[1].instructions[1], /\*\*Save\*\*/);
});

test("a Learn-only slot of a Power Apps product opens Power Apps, by the name in its step, and the plan says it is saved only when the screen is proved", () => {
  const capture = classifyShot(learnShot("Select **Create**, and then **Create from blank**."));
  assert.equal(capture.mode, "auto");
  assert.equal(capture.route.url, "https://make.powerapps.com/");
  assert.equal(capture.expect.host, "make.powerapps.com");
  assert.equal(capture.expect.strict, true);
  assert.equal(capture.learn.ok, true);
  assert.equal(capture.learn.screen, "create");
  assert.equal(capture.learn.profile, "power-platform-ai-hub");
  assert.ok(capture.landmarks.includes("Create an app"));
  assert.equal(capture.missing.length, 0, "no address and no agent are needed");
  const described = describeShotCapture(learnShot("Select **Create**, and then **Create from blank**."), {});
  assert.equal(described.automation.state, "automatic");
  assert.equal(described.automation.family, "navigate");
  assert.equal(described.automation.review, "learn");
  assert.equal(described.automation.verified, true);
  assert.equal(described.automation.learn.screen, "create");
});

test("a Learn-only step that only says to sign in is the portal's own home page, which the picture check does not mistake for a start page of a deeper screen", () => {
  const capture = classifyShot(learnShot("Sign in to Power Apps."));
  assert.equal(capture.learn.screen, "home");
  assert.equal(slotDepth(capture, { section: "learn" }), "landing");
  assert.equal(slotDepth(classifyShot(learnShot("Select **Solutions**.")), { section: "learn" }), "page");
  assert.equal(slotDepth({ mode: "auto", product: "custom-other", section: "learn", screen: { id: "learn" } }, { section: "learn" }), "page", "a slot with no Learn plan keeps its older depth");
});

test("a result that exists only after changes, a step that names no screen, and a product with no known start page are each left to a person, with their own plain reason", () => {
  const changed = describeShotCapture(learnShot("Select **Publish this version**.", { kind: "after", filename: "learn-x-result.png" }), {});
  assert.equal(changed.automation.state, "person");
  assert.equal(changed.automation.reason, "changes-first");
  assert.match(changed.automation.why, /practice agent in Copilot Studio/);
  const nameless = describeShotCapture(learnShot("Canvas: The canvas is where you build your flow.", { kind: "after", filename: "learn-x-result.png", product: "custom-microsoft-power-automate" }), {});
  assert.equal(nameless.automation.reason, "no-path");
  const unknown = classifyShot(learnShot("Sign in to the product.", { product: "custom-microsoft-dynamics" }));
  assert.equal(unknown.route.kind, "none", "a product with no known start page opens nothing, and never Copilot Studio");
  assert.equal(unknown.mode, "guided");
  assert.equal(describeShotCapture(learnShot("Sign in to the product.", { product: "custom-microsoft-dynamics" }), {}).automation.reason, "no-start");
});

test("the plan carries the steps that reach the screen, and nothing for a screen a person must do", () => {
  const shot = learnShot("Sign in to Power Automate, and then select **My flows**.", { product: "custom-microsoft-power-automate" });
  const setup = buildSetupPlan(shot, { capture: classifyShot(shot) });
  assert.match(setup.source, /^derived:learn-path/);
  assert.deepEqual(setup.steps.map((s) => [s.action, s.target.name, s.tier]), [["open-nav", "My flows", 0]]);
  assert.equal(setup.needsPractice, false);
  const home = learnShot("Sign in to Power Apps.");
  assert.equal(buildSetupPlan(home, { capture: classifyShot(home) }), null, "the start page needs no step");
  const result = learnShot("Select **Add**.", { kind: "after", filename: "learn-x-result.png" });
  assert.equal(buildSetupPlan(result, { capture: classifyShot(result) }), null);
});

test("what a plan says about a Learn-only slot is bounded: known fields only, and no address but the portal's own start page", () => {
  const shot = learnShot("Select **Create**.");
  const cleaned = sanitizeCaptureDescriptor({ ...classifyShot(shot), learn: { ...classifyShot(shot).learn, start: "https://make.powerapps.com/", secret: "x", extra: ["Start from design", "x".repeat(200), "", "d", "e", "f"] } });
  assert.deepEqual(Object.keys(cleaned.learn).sort(), ["expectation", "extra", "kind", "ok", "portal", "profile", "screen", "screenLabel", "start", "verified", "version", "via"].sort());
  assert.ok(cleaned.learn.extra.length <= 4);
  assert.ok(cleaned.learn.extra.every((l) => l.length <= 60));
  const refused = sanitizeCaptureDescriptor({ ...classifyShot(shot), learn: { ok: true, start: "http://evil.example/" } });
  assert.equal(refused.learn.start, undefined);
});

test("the causes a Learn-only attempt can end with have a title and one fix, and a job keeps them", async () => {
  const { CAUSES, describeCause } = await import("../../tools/screenshot-capture/causes.mjs");
  for (const code of ["needs-changes", "no-path", "no-start", "wrong-screen"]) {
    assert.ok(CAUSES[code], `${code} is a known cause, so the portal keeps it on the shot`);
    const info = describeCause(code);
    assert.ok(info.title && info.fix, `${code} has a plain title and fix`);
    assert.doesNotMatch(`${info.title} ${info.fix}`, /undefined|\bTODO\b/);
  }
});
