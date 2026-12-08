/**
 * The day plan: breaks, the per-day limit and its warning, the cut list, and their place in the facilitator guide.
 * Fixtures are fictional; the guide test builds a throwaway lab.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { DAY_PLAN_DEFAULTS, buildCutList, buildDayPlan, dayPlanSections, formatClock, formatLength } from "../lib/lab-builder/day-plan.js";
import { buildFacilitatorGuideModel, renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { buildExportSampleLabs } from "./fixtures/export-labs.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const FEATURES = {
  a: { id: "a", level: 100, core: true },
  b: { id: "b", level: 100 },
  c: { id: "c", level: 200, prereqs: ["b"] },
  d: { id: "d", level: 200 },
  e: { id: "e", level: 100 },
};

function lab({ topics = 8, trainingEach = 25, handsOnEach = 20, recaps = 0 } = {}) {
  const trainingRows = [{ kind: "foundations", stepLabel: "Foundations", title: "Copilot Studio", trainingMinutes: 12 }];
  const modules = [];
  for (let i = 1; i <= recaps; i += 1) {
    trainingRows.push({ kind: "recap", stepLabel: `Recap ${i}`, title: `Recap: Basics ${i}`, trainingMinutes: 20 });
    modules.push({ id: `r${i}`, order: i, stepLabel: `Recap ${i}`, title: `Recap: Basics ${i}`, targetMinutes: 10, isRecap: true, levelLabel: "Level 100 (Recap)" });
  }
  for (let i = 1; i <= topics; i += 1) {
    const title = `Topic ${i}`;
    trainingRows.push({ kind: "topic", stepLabel: `Step ${i}`, title, trainingMinutes: trainingEach });
    modules.push({ id: `t${i}`, order: recaps + i, stepLabel: `Step ${i}`, title, targetMinutes: handsOnEach, levelLabel: "Level 100" });
  }
  return { trainingRows, modules };
}

test("the defaults are the documented ones and cannot be changed by accident", () => {
  assert.deepEqual({ ...DAY_PLAN_DEFAULTS }, { breakAfterMinutes: 65, breakMinutes: 10, longBreakAfterMinutes: 180, longBreakMinutes: 30, dayContactLimitMinutes: 300, minRemainingForBreak: 20 });
  assert.ok(Object.isFrozen(DAY_PLAN_DEFAULTS));
  assert.equal(formatLength(212), "3 h 32 min");
  assert.equal(formatLength(45), "45 min");
  assert.equal(formatLength(120), "2 h");
  assert.equal(formatClock(95), "1:35");
  assert.throws(() => buildDayPlan({ ...lab(), options: { breakAfterMinutes: 0 } }), /breakAfterMinutes must be a number of minutes above zero/);
});

test("a break comes after every stretch of continuous content, never at the end, once at the change to labs, and one longer break per day", () => {
  const plan = buildDayPlan({ ...lab({ topics: 4, trainingEach: 25, handsOnEach: 20 }), options: { dayContactLimitMinutes: 10000 } });
  assert.equal(plan.days.length, 1);
  const rows = plan.days[0].rows;
  let run = 0;
  let longBreaks = 0;
  rows.forEach((row, i) => {
    if (row.kind === "break") {
      if (row.minutes === DAY_PLAN_DEFAULTS.longBreakMinutes) longBreaks += 1;
      run = 0;
      assert.ok(i < rows.length - 1, "no break after the last segment");
      return;
    }
    run += row.minutes;
    assert.ok(run < DAY_PLAN_DEFAULTS.breakAfterMinutes + 25, `no stretch of content runs past the interval plus one segment (${run})`);
  });
  const junction = rows.filter((r) => r.kind === "break" && /Training is done/.test(r.note));
  assert.equal(junction.length, 1, "one break between the training and the labs");
  assert.ok(rows.findIndex((r) => r === junction[0]) === rows.findIndex((r) => r.kind === "handson") - 1, "and it sits right before the pre-flight");
  assert.equal(longBreaks, 1, "exactly one longer break in the day");
  const firstLong = rows.findIndex((r) => r.minutes === DAY_PLAN_DEFAULTS.longBreakMinutes && r.kind === "break");
  const contactBefore = rows.slice(0, firstLong).filter((r) => r.kind !== "break").reduce((s, r) => s + r.minutes, 0);
  assert.ok(contactBefore >= DAY_PLAN_DEFAULTS.longBreakAfterMinutes, "the longer break is the first one after three hours of content");
  assert.ok(!rows.slice(0, firstLong).some((r) => r.kind === "break" && r.minutes === DAY_PLAN_DEFAULTS.longBreakMinutes));
  assert.ok(rows.filter((r) => r.kind === "break" && r.note.startsWith("Stretch and rest")).length >= 1, "a break in the training block does not mention unblocking learners");
  assert.ok(rows.filter((r) => r.kind === "break" && /unblock/.test(r.note)).every((r) => rows.indexOf(r) > rows.findIndex((x) => x.kind === "handson")), "that note only appears in the hands-on block");
});

test("a short lab needs no break at all, and a break is never added when only a little content is left", () => {
  const tiny = buildDayPlan(lab({ topics: 2, trainingEach: 12, handsOnEach: 10 }));
  assert.equal(tiny.days[0].rows.filter((r) => r.kind === "break").length, 1, "only the change from training to labs");
  const edge = buildDayPlan({ trainingRows: [{ kind: "topic", stepLabel: "Step 1", title: "A", trainingMinutes: 70 }, { kind: "topic", stepLabel: "Step 2", title: "B", trainingMinutes: 15 }], modules: [], options: {} });
  assert.equal(edge.days[0].rows.filter((r) => r.kind === "break").length, 0, "15 minutes left is under the 20-minute floor");
});

test("a day over the limit is split at a segment boundary, each day starts at 0:00, and nothing is lost or repeated", () => {
  const input = lab({ topics: 8, trainingEach: 25, handsOnEach: 20 });
  const plan = buildDayPlan(input);
  const total = input.trainingRows.reduce((s, r) => s + r.trainingMinutes, 0) + 15 + input.modules.reduce((s, m) => s + m.targetMinutes, 0);
  assert.equal(plan.totals.contactMinutes, total);
  assert.ok(plan.overLimit && plan.days.length >= 2);
  for (const day of plan.days) {
    assert.ok(day.contactMinutes <= DAY_PLAN_DEFAULTS.dayContactLimitMinutes, `day ${day.n} stays within the limit`);
    assert.equal(day.rows[0].start, 0);
    assert.notEqual(day.rows[0].kind, "break");
    assert.notEqual(day.rows[day.rows.length - 1].kind, "break");
  }
  assert.equal(plan.days.reduce((s, d) => s + d.contactMinutes, 0), total);
  const labels = plan.days.flatMap((d) => d.rows.filter((r) => r.kind !== "break").map((r) => `${r.kind}|${r.label}`));
  assert.equal(new Set(labels).size, labels.length, "each segment appears once");
  assert.equal(plan.overMinutes, total - DAY_PLAN_DEFAULTS.dayContactLimitMinutes);
  assert.equal(plan.totals.withBreaksMinutes, total + plan.totals.breakMinutes);
});

test("the warning names how far over the day is, how many days the plan uses, and how much of the cut list fits it; a short day says it fits", () => {
  const over = dayPlanSections(buildDayPlan(lab({ topics: 8 })));
  const text = JSON.stringify(over);
  assert.match(text, /Warning: this is more than the default of 5 h of training plus hands-on time in one day/);
  assert.match(text, /It is over by \d/);
  assert.match(text, /splits it into \d days/);
  assert.match(text, /Cutting the first \d+ items? of the cut list/);
  assert.deepEqual(over.map((s) => s.id), ["day-plan", "cut-list", "fit-the-day"]);

  const small = dayPlanSections(buildDayPlan(lab({ topics: 2, trainingEach: 12, handsOnEach: 10 })));
  assert.match(JSON.stringify(small), /This fits in one day/);
  assert.doesNotMatch(JSON.stringify(small), /Warning: this is more than/);
  assert.deepEqual(dayPlanSections(buildDayPlan({ trainingRows: [], modules: [] })), []);
});

const tierTwoOrOne = (item) => item.tier === 1 || item.tier === 2;

test("the cut list drops recaps first, then optional modules lowest level first, then decks, then foundations, and never core or depended-on modules", () => {
  const modules = [
    { id: "r1", order: 1, stepLabel: "Recap 1", title: "Recap: Basics", targetMinutes: 10, isRecap: true },
    { id: "a", order: 2, stepLabel: "Step 1", title: "Core", targetMinutes: 15, levelLabel: "Level 100" },
    { id: "b", order: 3, stepLabel: "Step 2", title: "Builds-on", targetMinutes: 20, levelLabel: "Level 100" },
    { id: "c", order: 4, stepLabel: "Step 3", title: "Needs b", targetMinutes: 20, levelLabel: "Level 200" },
    { id: "d", order: 5, stepLabel: "Step 4", title: "Advanced extra", targetMinutes: 30, levelLabel: "Level 200" },
    { id: "e", order: 6, stepLabel: "Step 5", title: "Basic extra", targetMinutes: 10, levelLabel: "Level 100" },
  ];
  const trainingRows = [
    { kind: "foundations", stepLabel: "Foundations", title: "Copilot Studio", trainingMinutes: 12 },
    { kind: "recap", stepLabel: "Recap 1", title: "Recap: Basics", trainingMinutes: 20 },
    ...modules.filter((m) => !m.isRecap).map((m) => ({ kind: "topic", stepLabel: m.stepLabel, title: m.title, trainingMinutes: 25 })),
  ];
  const { items, keep, totalSavable } = buildCutList({ modules, trainingRows, featureOf: (id) => FEATURES[id] || null });

  assert.deepEqual(items.map((i) => i.what), [
    "Skip Recap 1: Recap: Basics, the deck and the module",
    "Skip Step 5: Basic extra, the deck and the module",
    "Skip Step 4: Advanced extra, the deck and the module",
    "Skip Step 3: Needs b, the deck and the module",
    "Skip the training deck for Step 2: Builds-on, and keep the lab",
    "Skip the training deck for Step 1: Core, and keep the lab",
    "Skip the foundations deck for Copilot Studio",
  ]);
  assert.deepEqual(items.map((i) => i.tier), [1, 2, 2, 2, 3, 3, 3]);
  assert.deepEqual(items.map((i) => i.saves), [30, 35, 55, 45, 25, 25, 12]);
  assert.equal(items[items.length - 1].runningTotal, totalSavable);
  assert.equal(totalSavable, 30 + 35 + 55 + 45 + 25 + 25 + 12);
  assert.ok(items.every((i, n) => i.rank === n + 1 && (n === 0 || i.runningTotal >= items[n - 1].runningTotal)));
  assert.deepEqual(keep.map((k) => k.module), ["Step 1: Core", "Step 2: Builds-on"]);
  assert.match(keep[1].why, /builds on it/);
  assert.ok(!items.some((i) => tierTwoOrOne(i) && /Core|Builds-on/.test(i.what)), "a core or depended-on module is never cut whole");
});

test("changing a default changes the plan, and the guide says where the numbers come from", () => {
  const input = lab({ topics: 4 });
  const base = buildDayPlan(input);
  const tight = buildDayPlan({ ...input, options: { breakAfterMinutes: 30 } });
  assert.ok(tight.totals.breakMinutes > base.totals.breakMinutes, "a shorter interval gives more breaks");
  const longDay = buildDayPlan({ ...input, options: { dayContactLimitMinutes: 120 } });
  assert.ok(longDay.days.length > base.days.length);

  const text = JSON.stringify(dayPlanSections(base));
  assert.match(text, /at least 10 minutes in each three-hour session/);
  assert.match(text, /fabric-adoption-roadmap-maturity-assessment/);
  assert.match(text, /not Microsoft or research figures/);
  assert.match(text, /different kind of workshop/);
});

test("a generated lab's facilitator guide carries the day plan, the cut list and the walkthrough, and the minutes match its own tables", async () => {
  const { labs, cleanup } = await buildExportSampleLabs(["single"]);
  try {
    const labDir = labs.single.outputDir;
    const model = buildFacilitatorGuideModel(labDir);
    const plan = model.dayPlan;
    assert.equal(plan.totals.trainingMinutes, model.preLab.totalMinutes, "the training minutes are the ones in the pre-lab table");
    assert.equal(plan.totals.handsOnMinutes, model.pacing.modulesMinutes, "the hands-on minutes are the ones in the pacing table");
    assert.equal(plan.totals.preFlightMinutes, model.pacing.preFlightBufferMinutes);
    assert.ok(plan.overLimit, "a six-module lab with a training block first is over the five-hour default");
    for (const day of plan.days) assert.ok(day.contactMinutes <= plan.settings.dayContactLimitMinutes);

    const md = renderFacilitatorGuideMarkdown(labDir);
    assert.match(md, /### The Day Plan: Breaks and Length/);
    assert.match(md, /\*\*Warning: this is more than the default of 5 h/);
    assert.match(md, /### If You Are Running Late: the Cut List/);
    assert.match(md, /### Fit the Day to the Room \(Walkthrough\)/);
    assert.match(md, /confirm the end time with the customer/);
    assert.ok(md.indexOf("### The Day Plan") > md.indexOf("### Run-of-Show Pacing Table (Hands-On)"), "it follows the pacing table");
    assert.ok(md.indexOf("### The Day Plan") < md.indexOf("## 2. Pre-Delivery"), "and stays in section 1");
    assert.doesNotMatch(md, /[\u{1F300}-\u{1FAFF}]/u);

    const html = renderFacilitatorGuideHtml(labDir);
    assert.match(html, /<h3>The Day Plan: Breaks and Length<\/h3>/);
    assert.match(html, /<h3>If You Are Running Late: the Cut List<\/h3>/);
  } finally {
    cleanup();
  }
});
