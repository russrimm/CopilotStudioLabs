import { test } from "node:test";
import assert from "node:assert/strict";

import { CAUSES } from "../../screenshot-capture/causes.mjs";
import { REQUIREMENTS } from "../../screenshot-capture/targets.mjs";
import { CAUSE_CLASS, CLASSES, PSEUDO_CAUSES, classOfCause, judgeShot, remediationOf, reviewReasonsOf, titleOfCause } from "../lib/classify.mjs";
import { fallbackKeyOf, reasonKeyOf, reasonLabel, reviewKeyOf, stepIdOf } from "../lib/reasons.mjs";
import { CLASSIC_UNSEEN_SLOTS, classicGapFor } from "../../screenshot-capture/scratch-recipes.mjs";
import { AGENT_BUILDER_UNSEEN_SLOTS } from "../../screenshot-capture/recipes-builtin.mjs";
import { PASS_GROUP, PASS_OVERALL, computeStats, computeVerdict, groupOf, percent } from "../lib/stats.mjs";
import { plannedMapOf, practiceAgentsOf, secondsOf, shotsFromJob } from "../lib/runner.mjs";
import { renderReport } from "../lib/report.mjs";
import { shotRow } from "./fixtures/fake-portal.mjs";

/** A finished slot as results.json holds it. */
const slot = (name, outcome, extra = {}) => ({
  slot: `${name}.png`,
  product: "copilot-studio",
  harness: "standard",
  status: outcome === "success" ? "captured" : "failed",
  outcome,
  class: outcome === "success" ? null : outcome === "fail" || outcome === "not-run" ? "fixable" : outcome,
  cause: outcome === "success" ? null : outcome === "fail" ? "automation-failed" : outcome === "by-design" ? "needs-you" : outcome === "configuration" ? "no-address" : outcome === "interrupted" ? "browser-closed" : null,
  attempts: 1,
  seconds: 5,
  review: [],
  ...extra,
});
const many = (prefix, outcome, count, extra) => Array.from({ length: count }, (_, i) => slot(`${prefix}-${outcome}-${i}`, outcome, extra));
const combo = (id, shots, status = "finished") => ({ id, status, shots });

test("every cause the portal can report has a class and a reason, and every class is one of the four", () => {
  for (const code of Object.keys(CAUSES)) assert.ok(CAUSE_CLASS[code], `cause ${code} needs a line in CAUSE_CLASS`);
  for (const [code, [klass, why]] of Object.entries(CAUSE_CLASS)) {
    assert.ok(CLASSES.includes(klass), `${code}: ${klass}`);
    assert.ok(CAUSES[code] || PSEUDO_CAUSES[code] || code === "harness-gap", `${code} is a cause the portal knows, or one this tool adds`);
    assert.ok(why.length > 20, `${code} has its reasoning written down`);
  }
  for (const code of Object.keys(CAUSES)) if (classOfCause(code) === "fixable") assert.ok(remediationOf(code).length > 5, `${code} names a kind of remedy`);
});

test("a shot row is judged by its status, its cause, whether it started, and what the plan promised", () => {
  const j = (row, planned) => judgeShot(row, planned);
  assert.equal(j(shotRow("a.png", "captured")).outcome, "success");
  assert.equal(j(shotRow("a.png", "needs-review")).outcome, "review");
  assert.equal(j(shotRow("a.png", "manual-required", { attempts: 0, cause: "manual" })).class, "by-design");
  assert.equal(j(shotRow("a.png", "cancelled")).outcome, "interrupted");
  assert.equal(j(shotRow("a.png", "paused", { cause: "browser-busy" })).cause, "browser-busy");
  assert.equal(j(shotRow("a.png", "pending", { attempts: 0 })).outcome, "not-run");
  // A guided screen the plan never promised is by design, whether or not the computer looked at it.
  assert.equal(j(shotRow("a.png", "needs-you", { cause: "needs-you" }), { automatic: false }).outcome, "by-design");
  assert.equal(j(shotRow("a.png", "needs-you", { cause: "needs-you", attempts: 0 }), { automatic: true }).outcome, "by-design");
  // One the plan called automatic, the computer started, and it still ended on a person: the recipe failed.
  const stuck = j(shotRow("a.png", "needs-you", { cause: "needs-you" }), { automatic: true });
  assert.equal(stuck.outcome, "fail");
  assert.equal(stuck.cause, "automation-failed");
  // A named rule is a rule, even for an automatic slot.
  assert.equal(j(shotRow("a.png", "needs-you", { cause: "needs-credits" }), { automatic: true }).outcome, "by-design");
  assert.equal(j(shotRow("a.png", "skipped", { attempts: 0, cause: "no-site" })).outcome, "configuration");
  assert.equal(j(shotRow("a.png", "skipped", { attempts: 0, cause: "unknown" })).outcome, "not-run");
  assert.equal(j(shotRow("a.png", "failed", { cause: "blank-page" })).outcome, "fail");
  assert.equal(j(shotRow("a.png", "failed", { cause: "address-blocked" })).outcome, "configuration");
  assert.equal(j(shotRow("a.png", "auth-required")).cause, "sign-in");
  assert.equal(j(shotRow("a.png", "needs-account")).cause, "needs-account");
  assert.equal(j(shotRow("a.png", "failed")).cause, "unknown");
  assert.equal(j(shotRow("a.png", "failed", { cause: "made-up-cause" })).cause, "unknown", "a cause the portal does not know is treated as unknown");
  // Every status and every cause gives an answer.
  for (const status of ["pending", "running", "captured", "needs-review", "failed", "auth-required", "needs-account", "manual-required", "skipped", "cancelled", "needs-you", "paused"]) {
    for (const cause of [null, ...Object.keys(CAUSES)]) assert.ok(judgeShot(shotRow("a.png", status, { cause }), {}).outcome, `${status}/${cause}`);
  }
  assert.deepEqual(reviewReasonsOf({ verification: { reasons: [{ code: "labels-missing", message: "text that is never kept" }, { code: "labels-missing" }, { code: "Not A Code" }] } }), ["labels-missing"]);
});

test("the three success rates count exactly the slots the report says", () => {
  const shots = [
    ...many("a", "success", 6),
    ...many("a", "review", 2, { status: "needs-review" }),
    ...many("a", "fail", 2),
    ...many("a", "not-run", 1, { cause: "unknown" }),
    ...many("a", "by-design", 3),
    ...many("a", "configuration", 2),
    ...many("a", "interrupted", 1),
  ];
  const stats = computeStats([combo("one", shots)]);
  const o = stats.overall;
  assert.equal(o.total, 17);
  // View A: the slots the computer was expected to take by itself and tried: 6 + 2 + 2 + 1 = 11.
  assert.equal(o.attempted.slots, 11);
  assert.equal(o.attempted.success, 6);
  assert.equal(o.attempted.rate, 6 / 11);
  assert.equal(o.attempted.takenRate, 8 / 11, "a picture that needs review is taken, not accepted");
  // View B: every slot in the lab.
  assert.equal(o.all.slots, 17);
  assert.equal(o.all.rate, 6 / 17);
  // View C: view A plus the slots held back for a missing setting: 11 + 2 = 13. By-design and interrupted slots are in neither.
  assert.equal(o.expected.slots, 13);
  assert.equal(o.expected.rate, 6 / 13);
  assert.deepEqual(stats.split, { fixable: 3, byDesign: 3, configuration: 2, interrupted: 1, review: 2 });
  assert.equal(percent(o.attempted.rate), "54.5%");
  assert.equal(percent(null), "n/a");
  assert.equal(stats.byCombination[0].attempted.rate, 6 / 11);
  assert.equal(groupOf({ product: "copilot-studio", harness: "standard" }), "copilot-studio / standard");
  assert.equal(groupOf({ product: "copilot-studio", harness: "either" }), "copilot-studio");
  assert.equal(groupOf({ product: "sharepoint-ai", harness: null }), "sharepoint-ai");
  assert.equal(computeStats([]).overall.attempted.rate, null, "no slots, no rate");
});

test("the tables split by product and harness, and the cause table counts, classifies, and gives an example", () => {
  const stats = computeStats([
    combo("std", [...many("s", "success", 4), ...many("s", "fail", 1, { reasonKey: "create-menu-not-found" })]),
    combo("mc", [...many("m", "success", 1, { harness: "microsoft-copilot" }), ...many("m", "fail", 3, { harness: "microsoft-copilot", cause: "agent-create-failed", reasonKey: "name-collision" })]),
    combo("sp", [...many("p", "success", 2, { product: "sharepoint-ai", harness: null }), ...many("p", "configuration", 2, { product: "sharepoint-ai", harness: null, cause: "no-site" })]),
  ]);
  const group = Object.fromEntries(stats.byGroup.map((g) => [g.key, g]));
  assert.deepEqual(Object.keys(group).sort(), ["copilot-studio / microsoft-copilot", "copilot-studio / standard", "sharepoint-ai"]);
  assert.equal(group["copilot-studio / standard"].attempted.rate, 4 / 5);
  assert.equal(group["copilot-studio / microsoft-copilot"].attempted.rate, 1 / 4);
  assert.equal(group["sharepoint-ai"].attempted.rate, 1, "the two held-back slots are not in view A");
  assert.equal(group["sharepoint-ai"].expected.rate, 2 / 4, "but they are in view C");
  const byProduct = Object.fromEntries(stats.byProduct.map((g) => [g.key, g]));
  assert.equal(byProduct["copilot-studio"].attempted.slots, 9);
  const causes = Object.fromEntries(stats.causes.map((c) => [c.cause, c]));
  assert.equal(causes["agent-create-failed"].count, 3);
  assert.equal(causes["agent-create-failed"].class, "fixable");
  assert.equal(causes["agent-create-failed"].example, "m-fail-0.png");
  assert.equal(causes["agent-create-failed"].reasonKeys[0].key, "name-collision");
  assert.equal(causes["no-site"].class, "configuration");
  assert.equal(stats.causes[0].cause, "agent-create-failed", "the biggest cause comes first");
  assert.equal(stats.slowest.length, 10, "the slowest slots are listed");
});

test("the verdict: PASS needs 80 percent overall and 60 percent in every product, and says why it fails", () => {
  const verdictOf = (list, options) => computeStats(list, options).verdict;
  assert.equal(PASS_OVERALL, 0.8);
  assert.equal(PASS_GROUP, 0.6);
  const group = (id, ok, bad, extra = {}) => combo(id, [...many(id, "success", ok, extra), ...many(id, "fail", bad, extra)]);

  assert.equal(verdictOf([group("a", 9, 1)]).result, "PASS");
  assert.equal(verdictOf([group("a", 8, 2)]).result, "PASS", "exactly 80 percent passes");
  assert.equal(verdictOf([group("a", 79, 21)]).result, "FAIL", "79 percent fails");
  // A good overall rate does not hide a product that does not work.
  const hidden = verdictOf([group("a", 18, 2), group("b", 1, 2, { product: "sharepoint-ai", harness: null })]);
  assert.equal(hidden.result, "FAIL");
  assert.match(hidden.line, /sharepoint-ai 33\.3% below 60\.0%/);
  assert.equal(hidden.failing[0].group, "sharepoint-ai");
  assert.equal(verdictOf([group("a", 9, 1), group("b", 3, 2, { product: "sharepoint-ai", harness: null })]).result, "PASS", "exactly 60 percent in a product passes");
  assert.equal(verdictOf([group("a", 9, 1), group("b", 2, 1, { harness: "microsoft-copilot" })]).result, "PASS", "a harness is judged on its own group");
  assert.equal(verdictOf([group("a", 9, 1), group("b", 1, 3, { harness: "microsoft-copilot" })]).result, "FAIL");
  // By-design and held-back slots do not count against a PASS.
  assert.equal(verdictOf([combo("a", [...many("a", "success", 9), ...many("a", "fail", 1), ...many("a", "by-design", 40), ...many("a", "configuration", 5), ...many("a", "interrupted", 3)])]).result, "PASS");
  // A combination that never produced results blocks a PASS.
  const unmeasured = verdictOf([group("a", 10, 0), combo("b", [], "not-claimed")]);
  assert.equal(unmeasured.result, "FAIL");
  assert.match(unmeasured.line, /1 combination could not be measured/);
  assert.equal(unmeasured.topCauses[0].cause, "combination-not-claimed");
  // Nothing attempted is not a PASS.
  assert.equal(verdictOf([combo("a", many("a", "by-design", 4))]).result, "FAIL");
  assert.match(verdictOf([combo("a", many("a", "by-design", 4))]).line, /no slot was attempted/);
  // A dry run measures nothing.
  assert.equal(verdictOf([group("a", 10, 0)], { dry: true }).result, "NOT MEASURED");
  assert.equal(computeVerdict({ overall: computeStats([]).overall, byGroup: [], causes: [] }).result, "FAIL");
});

test("a FAIL names the three biggest fixable causes with a kind of remedy", () => {
  const verdict = computeStats([
    combo("a", [
      ...many("a", "success", 2),
      ...many("a", "fail", 5, { cause: "automation-failed" }),
      ...many("b", "fail", 4, { cause: "blank-page" }),
      ...many("c", "fail", 3, { cause: "harness-switch-failed" }),
      ...many("d", "fail", 2, { cause: "sign-in" }),
      ...many("e", "by-design", 30),
      ...many("f", "review", 1, { status: "needs-review" }),
    ]),
  ]).verdict;
  assert.equal(verdict.result, "FAIL");
  assert.deepEqual(verdict.topCauses.map((c) => c.cause), ["automation-failed", "blank-page", "harness-switch-failed"], "by-design slots are never a cause of failure, however many there are");
  assert.match(verdict.line, /automation-failed \(5; remedy: recipe or matcher/);
  assert.match(verdict.line, /blank-page \(4; remedy: waits and readiness/);
});

test("retries and the second pass are counted from the portal's own numbers", () => {
  const rows = [
    slot("a", "success", { attempts: 1 }),
    slot("b", "success", { attempts: 2 }),
    slot("c", "fail", { attempts: 3, second: { status: "captured", outcome: "success" } }),
    slot("d", "fail", { attempts: 1, second: { status: "failed", outcome: "fail" } }),
    slot("e", "by-design", { attempts: 0 }),
  ];
  const stats = computeStats([combo("x", rows)]);
  assert.equal(stats.retries.started, 4);
  assert.equal(stats.retries.attemptsTotal, 7);
  assert.equal(stats.retries.averageAttempts, 7 / 4);
  assert.equal(stats.retries.retriedSlots, 2);
  assert.equal(stats.retries.retriedThenSucceeded, 1);
  assert.deepEqual(stats.retries.secondPass, { slots: 2, recovered: 1 });
});

test("a job becomes result rows with only slot ids, statuses, cause codes, and fixed-vocabulary reasons", () => {
  const job = {
    status: "done",
    shots: [
      shotRow("agent-overview.png", "captured"),
      shotRow("agent-instructions.png", "needs-you", { cause: "needs-you", message: "Set the instructions: The Edit Instructions button was not found on the agent's Overview page.", attempts: 3, startedAt: "2026-12-01T10:00:00.000Z", finishedAt: "2026-12-01T10:00:09.500Z" }),
      shotRow("topics-overview.png", "needs-you", { cause: "needs-you", attempts: 1 }),
      shotRow("home.png", "needs-review", { verification: { reasons: [{ code: "harness-unproven", message: "never kept" }] } }),
      shotRow("a.png", "failed", { cause: "agent-create-failed", error: "The computer clicked Save, but 2 agents in your Agents list are named “Secret Agent Name”, so it did not open any of them.", setup: { failedStep: { id: "create-save", note: "free text that is never kept" } } }),
    ],
    result: { created: [{ kind: "agent", name: "Classic shots - Matrix ab12", what: "x" }, { kind: "agent", name: "Somebody's real agent", what: "x" }, { kind: "change", name: "Classic shots - Matrix ab12", what: "y" }, { kind: "agent", name: "Copilot shots - jane@example.com", what: "x" }] },
  };
  const planned = plannedMapOf({ automatic: [{ filename: "agent-instructions.png", family: "item" }, { filename: "agent-overview.png", family: null }], manual: [{ filename: "topics-overview.png", reason: "unseen" }] });
  const shots = shotsFromJob(job, planned);
  const by = Object.fromEntries(shots.map((s) => [s.slot, s]));
  assert.equal(by["agent-overview.png"].outcome, "success");
  assert.equal(by["agent-instructions.png"].outcome, "fail", "planned automatic, started, ended on a person");
  assert.equal(by["agent-instructions.png"].cause, "automation-failed");
  assert.equal(by["agent-instructions.png"].reasonKey, "edit-instructions-missing");
  assert.equal(by["agent-instructions.png"].seconds, 9.5);
  assert.equal(by["agent-instructions.png"].attempts, 3);
  assert.equal(by["topics-overview.png"].outcome, "by-design", "the plan never promised this one");
  assert.deepEqual(by["home.png"].review, ["harness-unproven"]);
  assert.equal(by["a.png"].reasonKey, "name-collision");
  assert.equal(by["a.png"].step, "create-save");
  assert.equal(by["a.png"].reason, CAUSES["agent-create-failed"].title, "the reason is the portal's own title for the cause");
  const text = JSON.stringify(shots);
  for (const never of ["Secret Agent Name", "Edit Instructions button was not found", "never kept", "free text"]) assert.ok(!text.includes(never), `${never} is not kept`);
  assert.deepEqual(practiceAgentsOf(job), ["Classic shots - Matrix ab12"], "only names shaped like the companion's own practice agents are kept");
  assert.equal(secondsOf({ startedAt: "2026-12-01T10:00:10.000Z", finishedAt: "2026-12-01T10:00:00.000Z" }), null);
  assert.equal(secondsOf({}), null);
});

test("failure sentences become short keys from a fixed list, and unknown sentences become other", () => {
  const cases = {
    "“More create options” was not on the Agents list after waiting 60 seconds (the list may still have been loading)": "create-menu-not-found",
    "The computer clicked Save, but 2 agents in your Agents list are named “X”, so it did not open any of them.": "name-collision",
    "The computer clicked Save, but the page stayed on the new agent form and “X” did not show in your Agents list within 45 seconds, so it stopped.": "save-stayed-on-form",
    "The classic experience did not open: neither the click path nor the address copilotstudio.preview.microsoft.com led to a classic page.": "classic-tab-not-opened",
    "A feedback prompt appeared after Open classic experience, but it has no Skip feedback button.": "classic-feedback-no-skip",
    "Edit Instructions was clicked but the editor did not open: Save and Cancel are not on the page, so nothing was typed.": "instructions-editor-not-open",
    "Set the instructions: The Edit Instructions button was not found on the agent's Overview page, so the instructions were not set.": "edit-instructions-missing",
    "The product showed a license prompt that the computer was not expecting, so it stopped instead of guessing.": "unexpected-prompt",
    "Name field was not on the page after waiting 7 seconds": "control-not-on-page",
    "The answer took no steps, so there was no trace button to open and no Thought process to show.": "trace-not-shown",
    "The computer could not find a way to create an agent in this environment (x).": "create-control-not-found",
    "Copilot Studio did not open an environment for this account, so there is nowhere to build the practice agent.": "no-environment",
    "This screen is in another product (Power Automate, Teams, Microsoft Foundry, Visual Studio Code), not in the agent.": "stops-other-product",
    "The computer has not seen this screen in the real product yet, so it does not guess which controls to use.": "stops-unseen",
    "Running or generating an evaluation uses Copilot Credits, and the computer does not spend credits for you.": "stops-credits",
    "Something nobody wrote a pattern for": "other",
  };
  for (const [text, key] of Object.entries(cases)) assert.equal(reasonKeyOf(text), key, text);
  assert.equal(reasonKeyOf(null, ""), "none");
  assert.equal(reasonKeyOf(null, "", "Name field was not on the page after waiting 3 seconds"), "control-not-on-page", "the first sentence that matches wins, from any field");
  assert.ok(reasonLabel("create-menu-not-found").length > 10);
  assert.match(reasonLabel("other"), /does not know/);
  assert.equal(stepIdOf({ setup: { failedStep: { id: "create-save" } } }), "create-save");
  assert.equal(stepIdOf({ setup: { failedStep: { id: "Has Spaces And Text" } } }), null);
});

test("the sentences of the real run 2 that were once a reason this tool did not know are each named, and a failure with no listed sentence still names its step or its cause", () => {
  const real = {
    "This screenshot needs your Foundry project address. Add it in Capture settings, then retake.": "setting:foundry-project",
    "This screenshot needs your SharePoint site address. Add it in Capture settings, then retake.": "setting:sharepoint-site",
    "This screenshot needs your SharePoint admin center address. Add it in Capture settings, then retake.": "setting:sharepoint-admin",
    "This screenshot needs your Power Platform environment address. Add it in Capture settings, then retake.": "setting:power-platform-environment",
    "This screenshot needs your admin center address. Add it in Capture settings, then retake.": "setting:m365-admin",
    "No agent is open. Add the agent's address or name in Capture settings, then retake.": "setting:no-agent-open",
    "The practice agent could not be created: after the computer used “More create options”, no menu opened, so “Agent, uses Copilot Credits” was not offered. Nothing was created, so this screenshot needs an agent address.": "create-menu-did-not-open",
    "The practice agent could not be created (the page did something new), so this screenshot needs an agent address. Add it in Capture settings, then retake.": "create-failed-no-fallback",
    "The address is the New agent page, but none of its start-screen controls (the message box “What would you like help with”, or the “Add and manage sources” button) is showing, so the computer did not take a picture of it.": "agent-builder-start-not-shown",
    "The screen did not show what the computer expected (missing: Activity trace). The picture was saved so you can check it.": "screen-did-not-match",
  };
  for (const [text, key] of Object.entries(real)) {
    assert.equal(reasonKeyOf(text), key, text);
    assert.doesNotMatch(reasonLabel(key), /does not know/, key);
  }
  // Every requirement the portal can wait for has its own key, built from the table the portal reads.
  for (const req of Object.values(REQUIREMENTS)) assert.equal(reasonKeyOf(`This screenshot needs your ${req.noun}. Add it in Capture settings, then retake.`), `setting:${req.id}`, req.id);

  // A failure whose sentence is new is named by its recipe step, else by the portal's cause, and only a shot with neither stays unnamed.
  const row = (extra) => shotsFromJob({ shots: [shotRow("a.png", "failed", { cause: "automation-failed", attempts: 1, ...extra })] })[0];
  const byStep = row({ error: "Something the tool has never read", setup: { failedStep: { id: "ask-type" } } });
  assert.equal(byStep.reasonKey, "step:ask-type");
  assert.match(reasonLabel(byStep.reasonKey), /step “ask-type”/);
  const byCause = row({ error: "Something the tool has never read" });
  assert.equal(byCause.reasonKey, "cause:automation-failed");
  assert.match(reasonLabel(byCause.reasonKey), /^A recipe step failed on a screen the computer should be able to set up|no more detail was reported/);
  assert.doesNotMatch(reasonLabel(byCause.reasonKey), /does not know/);
  const none = row({ cause: "unknown", status: "failed", error: "Something the tool has never read" });
  assert.equal(none.reasonKey, "other", "no step and no known cause: nothing better to say");
  assert.ok(!JSON.stringify([byStep, byCause]).includes("never read"), "the sentence itself is not kept");
  assert.equal(fallbackKeyOf({ step: "Has Spaces", cause: "Not A Code" }), "other");
});

test("every screen the companion stops on for lack of a recipe is named by its own key, never as a reason this tool does not know", () => {
  // The messages of a stopped slot are the table's sentence plus "Use Retake guided, or upload the picture" (a row keeps at most 300 characters).
  const tail = " Use “Retake guided”, or upload the picture.";
  const keys = new Set();
  for (const [file, sentence] of Object.entries(CLASSIC_UNSEEN_SLOTS)) {
    const key = reasonKeyOf(`${sentence}${tail}`.slice(0, 300));
    assert.equal(key, `standard-unseen:${file.replace(/\.png$/, "")}`, file);
    assert.match(reasonLabel(key), /Standard: this screen was never seen/);
    keys.add(key);
  }
  assert.equal(keys.size, Object.keys(CLASSIC_UNSEEN_SLOTS).length, "one key per slot, none shared");
  for (const [file, sentence] of Object.entries(AGENT_BUILDER_UNSEEN_SLOTS)) {
    const key = reasonKeyOf(`${sentence}${tail}`.slice(0, 300));
    assert.ok(/^(?:agent-builder-unseen:|stops-)/.test(key), `${file}: ${key}`);
  }
  // The sentence the plan and the run share for a screen outside the table is named too.
  for (const [stage, shot] of [["monitor", { filename: "x.png", caption: "A session transcript" }], ["knowledge", { filename: "x.png", caption: "The Knowledge tab" }], ["settings", { filename: "x.png", caption: "Memory settings" }]]) {
    const gap = classicGapFor({ stage, shot });
    assert.ok(gap && reasonKeyOf(gap) !== "other", `${stage}: ${reasonKeyOf(gap)}`);
  }
});

test("a picture that was taken is named by its first picture check, and one the recipe always asks a person about is the computer's boundary", () => {
  assert.equal(reviewKeyOf(["labels-missing", "recipe-review"]), "check:labels-missing");
  assert.equal(reviewKeyOf(["recipe-review"]), "check:recipe-review");
  assert.equal(reviewKeyOf(["harness-unproven", "labels-missing"]), "check:harness-unproven");
  assert.equal(reviewKeyOf([]), "none");
  assert.equal(reviewKeyOf(["Not A Code"]), "none");
  for (const key of ["check:harness-unproven", "check:labels-missing", "check:recipe-review", "check:screen-unproven"]) assert.doesNotMatch(reasonLabel(key), /does not know/, key);
  const j = (codes, status = "needs-review") => judgeShot(shotRow("a.png", status, { verification: { reasons: codes.map((code) => ({ code })) } }), { automatic: true });
  const always = j(["recipe-review"]);
  assert.deepEqual([always.outcome, always.class, always.cause], ["by-design", "by-design", "person-checks"]);
  assert.equal(titleOfCause("person-checks"), PSEUDO_CAUSES["person-checks"]);
  // Anything else a check found is still a picture a person has to look at, and counts against the computer.
  assert.equal(j(["labels-missing", "recipe-review"]).outcome, "review");
  assert.equal(j(["harness-unproven"]).outcome, "review");
  assert.equal(j([]).outcome, "review");
  const [row] = shotsFromJob({ shots: [shotRow("a.png", "needs-review", { verification: { reasons: [{ code: "labels-missing", message: "never kept" }, { code: "recipe-review", message: "never kept" }] } })] });
  assert.deepEqual([row.outcome, row.reasonKey, row.review], ["review", "check:labels-missing", ["labels-missing", "recipe-review"]]);
  const [boundary] = shotsFromJob({ shots: [shotRow("b.png", "needs-review", { verification: { reasons: [{ code: "recipe-review", message: "never kept" }] } })] });
  assert.deepEqual([boundary.outcome, boundary.cause, boundary.reason, boundary.reasonKey], ["by-design", "person-checks", PSEUDO_CAUSES["person-checks"], "check:recipe-review"]);
  assert.ok(!JSON.stringify([row, boundary]).includes("never kept"));
});

test("the report is plain text with the verdict, the three views, the tables, and no emojis", () => {
  const shots = [...many("a", "success", 3), ...many("a", "fail", 1, { reasonKey: "create-menu-not-found" }), ...many("a", "by-design", 2), ...many("a", "review", 1, { status: "needs-review", review: ["labels-missing"] })];
  const results = {
    plan: { name: "quick" },
    label: "Matrix test",
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:40:00.000Z",
    complete: true,
    portal: { kind: "loopback", port: 3005 },
    companion: { connected: true, version: "1.8.6", signedInProducts: ["copilot-studio"] },
    consent: { level: "scratch" },
    combinations: [{ ...combo("one", shots), practiceAgents: ["Classic shots - Matrix ab12"], labId: "lab-1", notes: [] }, { ...combo("two", [], "not-claimed"), notes: ["No companion picked the job up."] }],
  };
  const report = renderReport(results);
  for (const heading of ["# Capture matrix report", "## Capture success rate, three views", "## By combination", "## By product and harness", "## Why slots did not succeed, by cause", "## Fixable versus by design", "## Slowest slots", "## Retries", "## What the run created"]) assert.ok(report.includes(heading), heading);
  assert.match(report, /\*\*Verdict: FAIL/);
  assert.match(report, /A\. Attempted and automatic \| 5 \| 3 \| 60\.0%/);
  assert.match(report, /B\. All slots in the lab \| 7 \| 3 \| 42\.9%/);
  assert.match(report, /Classic shots - Matrix ab12/);
  assert.match(report, /two \| not-claimed \(unmeasured\)/);
  assert.match(report, /labels-missing \| 1/);
  assert.doesNotMatch(report, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u, "no emojis");
  assert.doesNotMatch(report, /[|]\s*[|]\s*[|]\s*[|]\s*[|]\s*$/m);
});
