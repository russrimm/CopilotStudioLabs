// The strict standard for "is this picture the screen the lab describes" (screen-match.mjs): generic navigation names never prove a screen, a deeper screen is never the
// start page, a partial match is only ever shown to a person, and two different steps never keep the same picture.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { fingerprintPicture } from "../fingerprint.mjs";
import { makePng, pngChunk } from "./fixtures/png.mjs";
import {
  checkReportedMatch,
  definingLabels,
  describeAccepted,
  duplicateCheck,
  expectationKey,
  isGenericNavLabel,
  judgeScreen,
  judgeUploadedScreen,
  labelOnALine,
  matchEvidence,
  sanitizeExpectation,
  screenKeyOf,
} from "../screen-match.mjs";
import { planLearnShot } from "../learn-path.mjs";

const HOME_PAGE = ["Home", "Create", "Learn", "Plans", "Apps", "AI hub", "Tables", "Flows", "Solutions", "Agents", "More", "Welcome, Russ!", "Start with design", "Start with data", "Start with a plan", "Create an app", "Learning for every level"];
const CREATE_PAGE = ["Home", "Create", "Apps", "Solutions", "Create an app", "Start from design", "Start from data", "Create from blank"];
const STUDIO_PAGE = ["Back", "Insert", "Add data", "New screen", "Tree view", "Screens", "Components", "Properties", "Screen1", "Preview the app (F5)", "Save (Ctrl+S)", "Publish (Ctrl+Shift+P)"];

const studioExpectation = () => planLearnShot({ productId: "custom-microsoft-power-apps", kind: "start", text: "Sign in to Power Apps.", procedure: ["Sign in to Power Apps.", "Create a canvas app or open one for editing.", "On the command bar, select **New screen**."] }).expectation;

test("names that sit on every page never prove a screen", () => {
  for (const name of ["Home", "Create", "Apps", "Solutions", "AI hub", "Settings", "Learn", "More", "Home page", "Create button", "Power Platform", "Search"]) assert.equal(isGenericNavLabel(name), true, name);
  for (const name of ["Tree view", "Create an app", "Start from data", "Add a trigger", "Three ways to make a flow"]) assert.equal(isGenericNavLabel(name), false, name);
  assert.deepEqual(definingLabels(["Home", "Create", "Tree view", "Apps", "Properties"]), ["Tree view", "Properties"]);
  assert.deepEqual(definingLabels(["Home", "Apps", "Settings"]), [], "an expectation made only of generic names has nothing to look for");
});

test("a label counts only when ONE control or heading shows all of its words", () => {
  assert.equal(labelOnALine("Tree view", ["Tree view", "Screens"]), true);
  assert.equal(labelOnALine("Tree view", ["Tree", "view all"]), false, "words spread over the page are not the label");
  assert.equal(labelOnALine("Create an app", ["Create", "Apps", "an"]), false);
  assert.equal(labelOnALine("Start with data", ["Start with data, Pick a source or create tables to power your app."]), true);
});

test("the home page is never a match for a step about the editor (the owner's four identical pictures)", () => {
  const expectation = studioExpectation();
  assert.equal(expectation.screen.id, "studio");
  const onHome = judgeScreen(expectation, HOME_PAGE);
  assert.equal(onHome.verdict, "mismatch");
  assert.equal(onHome.reason, "start-page", "the page still shows the start page's own names");
  assert.deepEqual(onHome.matched, []);
  const onStudio = judgeScreen(expectation, STUDIO_PAGE);
  assert.equal(onStudio.verdict, "match");
  assert.deepEqual(onStudio.matched, ["Tree view", "Properties", "Add data"]);
  const onCreate = judgeScreen(expectation, CREATE_PAGE);
  assert.equal(onCreate.verdict, "mismatch", "the Create page is not the editor either");
});

test("a page that still shows the start page's own names is the start page even when a few of the screen's names also show", () => {
  const expectation = sanitizeExpectation({ screen: { id: "studio", label: "Power Apps Studio" }, deep: true, defining: ["Tree view", "Properties"], absent: ["Learning for every level"] });
  const both = judgeScreen(expectation, [...HOME_PAGE, "Properties"]);
  assert.equal(both.verdict, "mismatch");
  assert.equal(both.reason, "start-page");
  assert.match(matchEvidence(expectation, both).text, /still the product's start page/);
});

test("a start page matches only a step that is about the start page", () => {
  const sign = planLearnShot({ productId: "custom-microsoft-power-apps", kind: "start", text: "Sign in to Power Apps.", procedure: ["Sign in to Power Apps."] }).expectation;
  assert.equal(sign.start, true);
  assert.equal(judgeScreen(sign, HOME_PAGE).verdict, "match");
  assert.equal(judgeScreen(sign, STUDIO_PAGE).verdict, "mismatch");
});

test("generic navigation names alone never match: an expectation with nothing but them is never proved", () => {
  const expectation = sanitizeExpectation({ screen: { id: "x", label: "Apps" }, deep: false, defining: ["Home", "Create", "Apps", "Solutions"] });
  assert.deepEqual(expectation.defining, []);
  const judged = judgeScreen(expectation, ["Home", "Create", "Apps", "Solutions"]);
  assert.equal(judged.verdict, "partial");
  assert.equal(judged.proven, false);
  assert.equal(judged.reason, "no-label");
});

test("a partial match is saved for review with the missing names in words, and shows which labels matched", () => {
  const expectation = sanitizeExpectation({ screen: { id: "studio", label: "Power Apps Studio" }, deep: true, defining: ["Tree view", "Properties", "Add data"] });
  const judged = judgeScreen(expectation, ["Tree view", "Screens"]);
  assert.equal(judged.verdict, "partial");
  assert.deepEqual(judged.missing, ["Properties", "Add data"]);
  const text = matchEvidence(expectation, judged).text;
  assert.match(text, /Partly matched Power Apps Studio/);
  assert.match(text, /“Tree view”/);
  assert.match(text, /not “Properties” and “Add data”/);
  assert.match(describeAccepted({ screenMatch: matchEvidence(expectation, judgeScreen(expectation, STUDIO_PAGE)) }), /^Captured\. Matched Power Apps Studio: the page shows “Tree view”, “Properties” and “Add data”\./);
});

test("a page with the screen's own names but none of the controls the step names is saved for review, not kept as the screen the step describes", () => {
  const expectation = sanitizeExpectation({ screen: { id: "create", label: "Create" }, deep: false, defining: ["Create an app", "Start from design"], focus: ["When a new email arrives"] });
  const judged = judgeScreen(expectation, CREATE_PAGE);
  assert.equal(judged.verdict, "partial");
  assert.equal(judged.reason, "focus-missing");
  assert.match(matchEvidence(expectation, judged).text, /none of what the step names \(“When a new email arrives”\) is on it/);
  assert.equal(judgeScreen(expectation, [...CREATE_PAGE, "When a new email arrives (V3)"]).verdict, "match");
});

test("'Captured' without label evidence never says verified", () => {
  assert.doesNotMatch(describeAccepted({}), /verified/i);
  assert.match(describeAccepted({}), /no label of the screen was checked/);
  assert.match(describeAccepted({ labels: { expected: 4, matched: 3 } }), /3 of the 4 labels/);
});

test("the companion judges a Learn-only page by the strict standard: the home page for an editor step is stopped, a full match is kept, a part is saved for review", async () => {
  const { judgeLearnScreen, judgeFamilyScreen } = await import("../capture-run.mjs");
  const plan = planLearnShot({ productId: "custom-microsoft-power-apps", kind: "start", text: "Sign in to Power Apps.", procedure: ["Sign in to Power Apps.", "Create a canvas app or open one for editing.", "On the command bar, select **New screen**."] });
  const family = { id: "navigate", verified: plan.verified, review: "learn", landmarks: plan.landmarks, learn: { kind: "start", portal: "power-apps", screen: plan.screen.id, screenLabel: plan.screen.label, verified: plan.verified, expectation: plan.expectation } };
  const judge = (labels) => judgeLearnScreen({ page: {}, family, collect: async () => labels, sleep: async () => {}, waitMs: 0 });
  const onHome = await judge(HOME_PAGE);
  assert.equal(onHome.outcome, "stop", "no picture is kept for a step about the editor when the page is the home page");
  assert.match(onHome.message, /So no picture was kept/);
  const onStudio = await judge(STUDIO_PAGE);
  assert.equal(onStudio.outcome, "accept");
  assert.deepEqual(onStudio.match.matched, ["Tree view", "Properties", "Add data"]);
  const part = await judge(["Back", "Tree view"]);
  assert.equal(part.outcome, "review");
  assert.match(part.message, /Partly matched/);
  // A product screen checked only by names that are on every page is saved for review, never accepted by them.
  const generic = await judgeFamilyScreen({ page: {}, family: { review: "landmark", landmarks: ["Apps"] }, collect: async () => ["Apps", "Home"], sleep: async () => {}, waitMs: 0 });
  assert.equal(generic.code, "landmarks-generic");
  assert.match(generic.message, /on every page of the product/);
  const own = await judgeFamilyScreen({ page: {}, family: { review: "landmark", landmarks: ["Discover an AI capability"] }, collect: async () => ["Discover an AI capability"], sleep: async () => {}, waitMs: 0 });
  assert.equal(own, null, "a name of the screen's own is accepted when it shows");
});

test("the portal judges the page's names against its own plan, whatever the companion says it matched", () => {
  const expectation = studioExpectation();
  const wrong = judgeUploadedScreen({ expectation, visibleText: HOME_PAGE, verified: true });
  assert.equal(wrong.level, "fail");
  assert.equal(wrong.code, "wrong-screen");
  assert.match(wrong.message, /So no picture was kept/);
  assert.equal(judgeUploadedScreen({ expectation, visibleText: STUDIO_PAGE, verified: true }).level, "pass");
  assert.equal(judgeUploadedScreen({ expectation, visibleText: STUDIO_PAGE, verified: false }).code, "screen-unproven", "a result, or a screen nobody has read, is never accepted by names alone");
  assert.equal(judgeUploadedScreen({ expectation, visibleText: [], verified: true }).code, "screen-unproven", "no names reported: not proved");
  assert.equal(judgeUploadedScreen({ expectation: null, visibleText: HOME_PAGE }), null, "a slot with no plan expectation is judged as before");
  // A companion that claims a match is no evidence by itself.
  const claimed = { verdict: "match", reason: "all-shown", screen: { id: "studio", label: "Power Apps Studio" }, expected: ["Tree view"], matched: ["Tree view"], missing: [], absentSeen: [], text: "ok" };
  assert.equal(checkReportedMatch(expectation, claimed).verdict, "partial", "not all of the plan's defining names were reported as matched");
  assert.equal(checkReportedMatch(expectation, null).verdict, "partial");
});

test("the same picture under two different steps is not kept, unless both describe the same screen that is not the start page", () => {
  const same = (seed) => ({ sha256: `sha-${seed}`, fingerprint: null, near: true });
  const home = { filename: "a-start.png", keys: ["home"], start: true, ...same("home"), label: "Where A starts" };
  const homeToo = { filename: "b-start.png", keys: ["home"], start: true, ...same("home"), label: "Where B starts" };
  const first = duplicateCheck(homeToo, [home]);
  assert.equal(first.ok, false);
  assert.equal(first.identical, true);
  assert.match(first.message, /the product's start page/);
  // Two steps on the same screen that is not the start page may share a picture.
  const createA = { filename: "a.png", keys: ["create|x"], start: false, ...same("create") };
  const createB = { filename: "b.png", keys: ["create|x"], start: false, ...same("create") };
  assert.equal(duplicateCheck(createB, [createA]).ok, true);
  // The same bytes under different screens: demoted.
  const studio = { filename: "c.png", keys: ["studio|y"], start: false, ...same("create") };
  assert.equal(duplicateCheck(studio, [createA]).ok, false);
  // Any one shared key is enough (the screen, or the caption).
  assert.equal(duplicateCheck({ ...studio, keys: ["studio|y", "caption|x"] }, [{ ...createA, keys: ["create|x", "caption|x"] }]).ok, true);
  // Different bytes are never a duplicate.
  assert.equal(duplicateCheck({ ...studio, sha256: "other" }, [createA]).ok, true);
  assert.equal(duplicateCheck(createA, [createA]).ok, true, "a slot is never a duplicate of itself");
});

test("a picture that only LOOKS the same counts for Learn-only slots, whose screens differ clearly; the other slots are left to the picture checks", () => {
  // Same pixels, different bytes (an extra text chunk): the fingerprint is equal and the hash is not.
  const text = pngChunk("tEXt", Buffer.from("Comment\0look-alike", "latin1"));
  const one = makePng({ mode: "ui", seed: 1 });
  const two = makePng({ mode: "ui", seed: 1, extraChunks: [text] });
  assert.notDeepEqual(one, two);
  const item = (filename, bytes, extra) => ({ filename, keys: [filename], start: false, sha256: createHash("sha256").update(bytes).digest("hex"), fingerprint: fingerprintPicture(bytes), ...extra });
  const learnA = item("a.png", one, { near: true });
  const learnB = item("b.png", two, { near: true });
  const lookAlike = duplicateCheck(learnB, [learnA]);
  assert.equal(lookAlike.ok, false);
  assert.equal(lookAlike.identical, false);
  assert.match(lookAlike.message, /looks the same as/);
  assert.equal(duplicateCheck(item("d.png", two, { near: false }), [item("c.png", one, { near: false })]).ok, true, "look-alikes of other slots are left to the picture check's own warning");
  assert.equal(duplicateCheck(item("e.png", one, { near: false }), [item("f.png", one, { near: false })]).ok, true, "a catalog slot's pictures are left to the picture checks: its pages and dialogs can legitimately look the same");
});

test("a Learn slot's key is its plan's expectation; any other slot is keyed by its screen (and kind only for a dialog, a test answer, or an error), and by its caption", () => {
  const learn = { learn: { ok: true, expectation: studioExpectation() } };
  assert.equal(screenKeyOf(learn).key, expectationKey(studioExpectation()));
  assert.equal(screenKeyOf(learn).start, false);
  assert.equal(screenKeyOf(learn).near, true);
  const cs = (id) => ({ product: "copilot-studio", screen: { id }, landmarks: [] });
  const keysOf = (capture, shot) => screenKeyOf(capture, shot).keys;
  assert.deepEqual(screenKeyOf(cs("overview"), { kind: "ui-location" }).near, false);
  const overviewA = keysOf(cs("overview"), { kind: "ui-location", caption: "The agent's Overview page" });
  const overviewB = keysOf(cs("overview"), { kind: "ui-location", caption: "The agent's Instructions" });
  assert.ok(overviewA.some((k) => overviewB.includes(k)), "two slots on one screen of the product describe the same screen");
  const knowledge = keysOf(cs("knowledge"), { kind: "ui-location", caption: "Knowledge" });
  assert.ok(!overviewA.some((k) => knowledge.includes(k)), "different screens do not");
  const moderation = (section) => keysOf(cs(section), { kind: "settings", caption: "The moderation level control" });
  assert.ok(moderation("agents").some((k) => moderation("settings").includes(k)), "a lab that uses one screen in two modules has both slots with one caption");
  assert.deepEqual(screenKeyOf(null).keys, []);
  const settingsPage = keysOf(cs("overview"), { kind: "settings", caption: "A" });
  assert.ok(overviewA.some((k) => settingsPage.includes(k)), "the page and its settings are one screen");
  assert.ok(!overviewA.some((k) => keysOf(cs("overview"), { kind: "dialog", caption: "B" }).includes(k)), "a dialog on the screen is not the screen");
});

test("two Learn slots that nothing says what they show are not judged by their bytes alone, and a catalog slot is never judged by the duplicate guard", () => {
  const bytes = makePng({ mode: "ui", seed: 5 });
  const hash = createHash("sha256").update(bytes).digest("hex");
  assert.equal(duplicateCheck({ filename: "a.png", keys: ["x"], near: false, sha256: hash }, [{ filename: "b.png", keys: ["y"], near: false, sha256: hash }]).ok, true);
  assert.equal(duplicateCheck({ filename: "a.png", keys: ["x"], near: true, sha256: hash }, [{ filename: "b.png", keys: ["y"], near: false, sha256: hash }]).ok, true);
  assert.equal(duplicateCheck({ filename: "a.png", keys: ["x"], near: true, sha256: hash }, [{ filename: "b.png", keys: ["y"], near: true, sha256: hash }]).ok, false);
});
