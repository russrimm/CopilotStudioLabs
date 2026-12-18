// Learn-only screens (learn-path.mjs): which screen of a maker portal a Learn step names, and what is never done for it.
import test from "node:test";
import assert from "node:assert/strict";

import { MAKER_PORTALS, isResultSlot, learnNote, learnStepText, makerPortalFor, planLearnShot, screenForStep, stepLabels } from "../learn-path.mjs";
import { sanitizeSteps } from "../setup-steps.mjs";
import { TIER, classifyControl } from "../guard.mjs";

const APPS = "custom-microsoft-power-apps";
const FLOWS = "custom-microsoft-power-automate";

test("a product added from a Learn hub opens in its own maker portal, never in Copilot Studio", () => {
  assert.equal(makerPortalFor(APPS).id, "power-apps");
  assert.equal(makerPortalFor(FLOWS).id, "power-automate");
  assert.equal(makerPortalFor("custom-power-apps-code").id, "power-apps");
  assert.equal(makerPortalFor("custom-something-else"), null);
  assert.equal(makerPortalFor("custom-x", ["https://learn.microsoft.com/power-automate"]).id, "power-automate");
  assert.equal(makerPortalFor("copilot-studio"), null);
  for (const portal of Object.values(MAKER_PORTALS)) assert.match(portal.start, /^https:\/\/make\.power(?:apps|automate)\.com\/$/);
});

test("a step that only says to sign in names the portal's own home page", () => {
  const plan = planLearnShot({ productId: APPS, kind: "start", text: "Sign in to Power Apps." });
  assert.equal(plan.ok, true);
  assert.equal(plan.screen.id, "home");
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.verified, true);
  assert.ok(plan.landmarks.includes("Start with data"));
});

test("a step that names a navigation item opens it by its exact name, and the screen is proved by what was read on the real tenant", () => {
  const plan = planLearnShot({ productId: FLOWS, kind: "start", text: "Sign in to Power Automate, and then select **My flows**." });
  assert.equal(plan.screen.id, "my-flows");
  const [step] = plan.steps;
  assert.equal(step.action, "open-nav");
  assert.equal(step.target.role, "menuitem");
  assert.equal(step.target.within, "nav");
  assert.equal(step.exact, true, "a navigation item is found by its exact name only");
  assert.deepEqual(step.expect.text, ["Cloud flows"], "the step waits for the screen's own labels, not for a fixed time");
  assert.equal(plan.verified, true);
});

test("navigation items whose accessible name carries a suffix are found by that name too", () => {
  const plan = planLearnShot({ productId: APPS, kind: "start", text: "Select **Solutions**." });
  assert.deepEqual(plan.steps[0].target.alt, ["Solutions, press right arrow to navigate more options"]);
});

test("the title of an element before a colon or an arrow decides the screen, not the words that describe it", () => {
  const text = "Start with a design →: Pick a layout or start with blank canvas app and design your app.";
  assert.equal(screenForStep(MAKER_PORTALS["power-apps"], text).id, "home");
  assert.equal(planLearnShot({ productId: APPS, kind: "start", text: "Create a blank canvas app." }).screen.id, "create");
});

test("a result is the state a procedure made: a sentence that changes something is never reached, and no result is accepted by its labels alone", () => {
  for (const text of ["Select **Publish this version**.", "Save and publish your app.", "Near the upper-left corner, select Save and Close.", "Select Add."]) {
    const plan = planLearnShot({ productId: APPS, kind: "result", text });
    assert.equal(plan.ok, false, text);
    assert.equal(plan.reason, "changes-first", text);
  }
  const viewed = planLearnShot({ productId: APPS, kind: "result", text: "Open **Solutions** to see the list." });
  assert.equal(viewed.ok, true);
  assert.equal(viewed.verified, false, "a result is always saved for a person to look at");
});

test("a start step that adds, types, or names something is left to a person, and a step with no screen says so", () => {
  assert.equal(planLearnShot({ productId: APPS, kind: "start", text: "On a blank screen, add a **Drop down** control, and name it **ChooseProduct**." }).reason, "changes-first");
  assert.equal(planLearnShot({ productId: FLOWS, kind: "result", text: "Canvas: The canvas is where you build your flow." }).reason, "no-path");
  assert.equal(planLearnShot({ productId: FLOWS, kind: "start", text: "Create a list in Microsoft Lists with at least one DateTime column." }).reason, "other-product");
  assert.equal(planLearnShot({ productId: FLOWS, kind: "start", text: "Confirm the need for a DLP enforcement change and investigate it." }).reason, "admin");
  assert.equal(planLearnShot({ productId: "custom-unknown", kind: "start", text: "Sign in to the product." }).reason, "no-start");
});

test("controls named in a step that no screen covers are followed by name, never proved, and never when their name changes something", () => {
  const plan = planLearnShot({ productId: APPS, kind: "start", text: "On the command bar, select **Settings** and then **Advanced**." });
  assert.equal(plan.ok, true);
  assert.equal(plan.verified, false);
  assert.equal(plan.via, "labels");
  assert.deepEqual(plan.steps.map((s) => s.action), ["follow", "follow"]);
  assert.ok(plan.steps.every((s) => s.optional === true));
  const none = planLearnShot({ productId: APPS, kind: "start", text: "On the command bar, select **Publish**." });
  assert.equal(none.ok, false, "a name that publishes is not followed");
});

test("every step a plan produces passes the same checks as a recorded recipe, and none needs a practice agent", () => {
  for (const portal of Object.values(MAKER_PORTALS)) {
    for (const screen of portal.screens) {
      const steps = sanitizeSteps(screen.steps, { product: "power-platform-ai-hub" });
      assert.equal(steps.length, screen.steps.length, `${portal.id}/${screen.id}: every step is accepted`);
      assert.ok(steps.every((s) => s.tier === TIER.LOOK), `${portal.id}/${screen.id}: every step only looks`);
    }
  }
});

test("a followed control is refused when its name creates or changes something, unless it is a navigation item", () => {
  const verdict = (desc) => classifyControl({ role: "button", inNav: false, ...desc }, { action: "follow", intent: "navigate" });
  assert.equal(verdict({ name: "AI models" }).tier, TIER.LOOK);
  assert.equal(verdict({ name: "Create app" }).tier, TIER.PRACTICE, "a button that creates is not followed from a lab's words");
  assert.equal(verdict({ name: "Add form" }).tier, TIER.PRACTICE);
  assert.equal(verdict({ name: "Save" }).tier, TIER.PRACTICE);
  assert.equal(verdict({ name: "Create", role: "menuitem", inNav: true, inNavLandmark: true }).tier, TIER.LOOK, "Create in the left navigation is a page");
  assert.equal(verdict({ name: "Add", role: "menuitem", inNav: true, inNavLandmark: false }).tier, TIER.PRACTICE, "a pop-up menu's Add is not a page");
  assert.equal(verdict({ name: "Turn on", role: "menuitem", inNav: true }).tier, TIER.PRACTICE, "a pop-up menu's Turn on changes a setting");
  assert.equal(verdict({ name: "Auto save", role: "switch", tag: "button" }).tier, TIER.PRACTICE, "a switch is never followed");
  assert.equal(verdict({ name: "Auto save", role: "checkbox", tag: "input", inputType: "checkbox" }).tier, TIER.PRACTICE, "a box is never followed");
  assert.equal(verdict({ name: "Notifications", checked: true }).tier, TIER.PRACTICE, "a control that is on is a setting");
  assert.ok(verdict({ name: "Search", role: "textbox", tag: "input", editable: true }).tier > TIER.LOOK, "a field is typed in, not followed");
  assert.equal(verdict({ name: "Settings", role: "tab" }).tier, TIER.LOOK, "a tab is opened");
  assert.equal(verdict({ name: "Templates", role: "link" }).tier, TIER.LOOK);
  assert.equal(verdict({ name: "Delete flow", role: "link" }).tier, TIER.NEVER);
});

test("a Learn slot's step text is read from its instructions, with its bold names", () => {
  const text = learnStepText(["Follow step 1 of this module: Select **Create** > **Start with a page design**.", "Stop on the screen it opens and capture it."]);
  assert.deepEqual(stepLabels(text), ["Start with a page design"], "a one word label like Create shows on every page and proves nothing");
  assert.equal(learnStepText(["Complete every numbered step of this module.", "Capture the screen after the last step: Select Add."]), "Select Add.");
  assert.equal(isResultSlot({ kind: "after" }), true);
  assert.equal(isResultSlot({ filename: "x-result.png" }), true);
  assert.equal(isResultSlot({ filename: "x-start.png", kind: "ui-location" }), false);
});

test("the note a picture carries says what the computer opened, what it saw, and what the person should check", () => {
  const plan = planLearnShot({ productId: FLOWS, kind: "start", text: "Select **My flows**." });
  const note = learnNote(plan, { matched: ["Cloud flows"], missing: ["Desktop flows"] });
  assert.match(note, /Power Automate, My flows/);
  assert.match(note, /read in the real product/);
  assert.match(note, /“Cloud flows”/);
  assert.match(note, /did not see “Desktop flows”/);
  const generic = planLearnShot({ productId: APPS, kind: "start", text: "Select **Settings** and then **Advanced**." });
  assert.match(learnNote(generic), /without having seen that screen in the real product/);
});

test("the AI hub pictures are taken by built-in recipes that open the page by its navigation label and wait for what it shows", async () => {
  const { matchBuiltinRecipe } = await import("../recipes-builtin.mjs");
  const hub = matchBuiltinRecipe({ product: "power-platform-ai-hub", filename: "ppai-ai-hub-menu.png", section: "ai-hub" });
  assert.equal(hub?.id, "ppai.ai-hub.page");
  assert.ok(hub.steps.length >= 1, "the steps passed the same checks as every recorded recipe");
  assert.ok(hub.steps.every((step) => step.intent === "navigate" || step.action === "open-nav" || step.action === "follow"), "it only opens pages");
  const models = matchBuiltinRecipe({ product: "power-platform-ai-hub", filename: "ppai-ai-models-page.png" });
  assert.equal(models?.id, "ppai.ai-models.page");
  assert.ok(models.steps.length > hub.steps.length, "AI models is one more move from the hub");
  assert.equal(matchBuiltinRecipe({ product: "power-platform-ai-hub", filename: "ppai-sentiment-explore.png" }), null, "a screen nobody read is not guessed");
  assert.equal(matchBuiltinRecipe({ product: "copilot-studio", filename: "ppai-ai-hub-menu.png" }), null, "another product's slot never gets it");
});

test("an AI hub screen that is an editor needs something built first, even when the step names the button that opens it", async () => {
  const { describeAutomation } = await import("../walkthrough.mjs");
  const shot = (filename, section, instruction) => ({ filename, product: "power-platform-ai-hub", section, kind: "ui-location", caption: "The prompt builder", instructions: [instruction] });
  const editor = describeAutomation(shot("ppai-prompt-builder-editor.png", "prompt-builder", "Select **Build your own prompt**."), { capture: { product: "power-platform-ai-hub", mode: "guided" } });
  assert.equal(editor.state, "person");
  assert.equal(editor.reason, "build-first");
  const hub = describeAutomation(shot("ppai-ai-hub-menu.png", "ai-hub", "Open **AI hub**."), { capture: { product: "power-platform-ai-hub", mode: "guided" } });
  assert.equal(hub.state, "automatic", "a page reached by a navigation label is still tried");
});