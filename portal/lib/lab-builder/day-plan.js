/**
 * The day plan: breaks, a warning when the day is longer than a room can stay with, and a cut list.
 *
 * The facilitator guide adds up the training and the hands-on time but, before this, never judged it: the training block had
 * no breaks, no warning said "this is a long day", and the trainer had to decide on the spot what to cut. This module takes
 * what the guide already knows (the training minutes of every deck, the pre-flight, the hands-on minutes of every module) and
 * lays out the whole day, training first and then the labs, as the guide already delivers it:
 *
 *   - a suggested break after every `breakAfterMinutes` of continuous content (and one at the change from training to labs),
 *   - one longer break at the first break after `longBreakAfterMinutes` of content in a day,
 *   - the day split into days of at most `dayContactLimitMinutes` of training plus hands-on time, with a warning when the
 *     total is over that,
 *   - a cut list: what to drop first when time is short, ranked from fields the plan already has (recap, core, level, and
 *     what other modules build on).
 *
 * Where the numbers come from (read on Microsoft Learn on 2026-12-07; none of this is a research finding):
 *   - Learn, "Microsoft Fabric adoption roadmap maturity assessment", section "Plan the format and timing"
 *     (https://learn.microsoft.com/power-bi/guidance/fabric-adoption-roadmap-maturity-assessment): "Include breaks. People
 *     lose focus faster in virtual meetings, and a short break can help re-energize the group." It splits a five to seven
 *     hour workshop into sessions of two or three hours, and says: "Include a break of at least 10 minutes in each
 *     three-hour session." That page is written for a different kind of workshop, so it supports the defaults below; it
 *     does not set a rule for a Copilot Studio class. It is the only Microsoft guidance on workshop length and breaks that
 *     was found.
 *   - The short break (10 minutes) is that Learn minimum, and what the hands-on schedule already used.
 *   - 65 minutes between breaks is the interval the hands-on schedule already used; the research notes suggest 60 to 75.
 *   - The 30-minute longer break and the 5-hour day (300 minutes of training plus hands-on time) are this portal's own
 *     policy defaults. No source was found for either. They are stated as defaults the trainer can change.
 *
 * Pure: no I/O, no imports. The sections it returns are plain data for guide-sections.js.
 */

/** The defaults, all in minutes. Pass `options` to `buildDayPlan` to change any of them for one lab. */
export const DAY_PLAN_DEFAULTS = Object.freeze({
  breakAfterMinutes: 65,
  breakMinutes: 10,
  longBreakAfterMinutes: 180,
  longBreakMinutes: 30,
  dayContactLimitMinutes: 300,
  /** No break is added when less than this much content is left in the day. */
  minRemainingForBreak: 20,
});

export const LEARN_WORKSHOP_TIMING_URL = "https://learn.microsoft.com/power-bi/guidance/fabric-adoption-roadmap-maturity-assessment";

/** "3 h 32 min", "45 min", "2 h". */
export function formatLength(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** The time on a day's clock: 0 is the start of the day, so 95 is "1:35". */
export function formatClock(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function settingsFrom(options = {}) {
  const out = { ...DAY_PLAN_DEFAULTS };
  for (const key of Object.keys(DAY_PLAN_DEFAULTS)) {
    if (options[key] === undefined) continue;
    const value = Number(options[key]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a number of minutes above zero.`);
    out[key] = Math.round(value);
  }
  return out;
}

const levelOf = (mod, feature) => {
  if (Number.isFinite(feature?.level)) return feature.level;
  const m = /(\d{3})/.exec(String(mod?.levelLabel ?? ""));
  return m ? Number(m[1]) : 200;
};

/**
 * What to drop first when time is short, in order, with the minutes each cut saves.
 *
 *   1. Recap modules and their refresher decks (a refresher by design; the lab says to skip it if you know the topic).
 *   2. Modules that are not core and that no other module in the lab builds on, lowest level first, later modules before
 *      earlier ones (the module and its deck).
 *   3. The training deck of any other module, for a topic the room already knows (the lab stays), then the foundations
 *      decks.
 *
 * Core modules and modules another module builds on are never in the list: they are the "keep" list.
 *
 * @param {{modules: object[], trainingRows: object[], featureOf: (id: string) => object|null}} input
 */
export function buildCutList({ modules = [], trainingRows = [], featureOf = () => null }) {
  const deckOf = new Map(trainingRows.filter((r) => r.kind !== "foundations").map((r) => [`${r.stepLabel}|${r.title}`, r.trainingMinutes || 0]));
  const labIds = new Set(modules.map((m) => m.id).filter(Boolean));
  const dependedOn = new Set();
  for (const mod of modules) {
    for (const prereq of featureOf(mod.id)?.prereqs || []) if (labIds.has(prereq)) dependedOn.add(prereq);
  }

  const entry = (mod, tier, extra) => {
    const trainingMinutes = deckOf.get(`${mod.stepLabel}|${mod.title}`) || 0;
    return { tier, order: mod.order, module: `${mod.stepLabel}: ${mod.title}`, trainingMinutes, handsOnMinutes: 0, ...extra };
  };

  const items = [];
  const recaps = modules.filter((m) => m.isRecap);
  for (const mod of recaps) {
    items.push(entry(mod, 1, { what: `Skip ${mod.stepLabel}: ${mod.title}, the deck and the module`, handsOnMinutes: mod.targetMinutes || 0, why: "A recap is a refresher by design. The lab text already says to skip it if learners know the topic." }));
  }

  const rest = modules.filter((m) => !m.isRecap);
  const keep = [];
  const optional = [];
  for (const mod of rest) {
    const feature = featureOf(mod.id);
    if (feature?.core) keep.push({ module: `${mod.stepLabel}: ${mod.title}`, why: "A core topic." });
    else if (dependedOn.has(mod.id)) keep.push({ module: `${mod.stepLabel}: ${mod.title}`, why: "Another module in this lab builds on it." });
    else optional.push({ mod, level: levelOf(mod, feature) });
  }
  optional.sort((a, b) => a.level - b.level || b.mod.order - a.mod.order);
  for (const { mod, level } of optional) {
    items.push(entry(mod, 2, { what: `Skip ${mod.stepLabel}: ${mod.title}, the deck and the module`, handsOnMinutes: mod.targetMinutes || 0, why: `Not a core topic, and nothing else in this lab builds on it (Level ${level}).` }));
  }

  const cutIds = new Set(optional.map(({ mod }) => mod.order));
  const decks = rest
    .filter((m) => !cutIds.has(m.order))
    .map((mod) => ({ mod, level: levelOf(mod, featureOf(mod.id)) }))
    .sort((a, b) => a.level - b.level || b.mod.order - a.mod.order);
  for (const { mod } of decks) {
    const item = entry(mod, 3, { what: `Skip the training deck for ${mod.stepLabel}: ${mod.title}, and keep the lab`, why: "Only if the room already knows the topic. Ask first; the hands-on time stays." });
    if (item.trainingMinutes > 0) items.push(item);
  }
  for (const row of trainingRows.filter((r) => r.kind === "foundations")) {
    items.push({ tier: 3, order: Number.MAX_SAFE_INTEGER, module: row.title, what: `Skip the foundations deck for ${row.title}`, trainingMinutes: row.trainingMinutes || 0, handsOnMinutes: 0, why: "Only if the room already works with this product." });
  }

  let running = 0;
  const ranked = items.map((item, index) => {
    const saves = item.trainingMinutes + item.handsOnMinutes;
    running += saves;
    return { ...item, rank: index + 1, saves, runningTotal: running };
  });
  return { items: ranked, keep, totalSavable: running };
}

/**
 * Lay out the day.
 *
 * @param {object} input
 * @param {Array<{kind: string, stepLabel: string, title: string, trainingMinutes: number}>} input.trainingRows the pre-lab session rows
 * @param {number} input.preFlightMinutes the pre-flight before the first module
 * @param {Array<{id?: string, order: number, stepLabel: string, title: string, targetMinutes: number, isRecap?: boolean, levelLabel?: string}>} input.modules the module playbook entries
 * @param {(id: string) => object|null} [input.featureOf]
 * @param {number} [input.waitMinutes] the waits that have a figure and happen in the room (shown, not added)
 * @param {Partial<typeof DAY_PLAN_DEFAULTS>} [input.options]
 */
export function buildDayPlan({ trainingRows = [], preFlightMinutes = 15, modules = [], featureOf = () => null, waitMinutes = 0, options = {} }) {
  const settings = settingsFrom(options);
  const units = [
    ...trainingRows.map((r) => ({ block: "training", label: `${r.kind === "foundations" ? "Foundations" : r.stepLabel}: ${r.title}`, minutes: r.trainingMinutes || 0, note: r.kind === "recap" ? "Training deck (refresher)" : "Training deck" })),
    ...(trainingRows.length && modules.length ? [{ junction: true }] : []),
    ...(modules.length ? [{ block: "handson", label: "Pre-flight: sign-in, environment, and sample files", minutes: preFlightMinutes, note: "Hands-on block starts" }] : []),
    ...modules.map((m) => ({ block: "handson", label: `${m.stepLabel}: ${m.title}`, minutes: m.targetMinutes || 0, note: m.isRecap ? "Lab recap" : "Lab module (demo, then hands-on)" })),
  ].filter((u) => u.junction || u.minutes > 0);

  const trainingMinutes = trainingRows.reduce((sum, r) => sum + (r.trainingMinutes || 0), 0);
  const handsOnMinutes = modules.reduce((sum, m) => sum + (m.targetMinutes || 0), 0);
  const contactMinutes = trainingMinutes + (modules.length ? preFlightMinutes : 0) + handsOnMinutes;

  // Split into days at a segment boundary, so no deck or module is cut in half.
  const parts = [[]];
  let dayContact = 0;
  for (const unit of units) {
    if (unit.junction) {
      parts[parts.length - 1].push(unit);
      continue;
    }
    if (dayContact > 0 && dayContact + unit.minutes > settings.dayContactLimitMinutes) {
      parts.push([]);
      dayContact = 0;
    }
    parts[parts.length - 1].push(unit);
    dayContact += unit.minutes;
  }

  const days = parts
    .map((dayUnits) => {
      const unitsInDay = dayUnits.filter((u, i) => !(u.junction && (i === 0 || i === dayUnits.length - 1)));
      const rows = [];
      let clock = 0;
      let since = 0;
      let contact = 0;
      let breaks = 0;
      let hadLong = false;
      let lastBlock = "training";
      const pushBreak = (reason) => {
        const long = !hadLong && contact >= settings.longBreakAfterMinutes;
        const minutes = long ? settings.longBreakMinutes : settings.breakMinutes;
        hadLong = hadLong || long;
        const note =
          reason === "junction"
            ? "Training is done. After this break the hands-on block starts with the pre-flight."
            : lastBlock === "handson"
              ? "Stretch, and use the last 3 minutes to unblock anyone who is behind."
              : "Stretch and rest.";
        rows.push({ kind: "break", start: clock, minutes, label: long ? "Longer break (meal or rest)" : "Break", note });
        clock += minutes;
        breaks += minutes;
        since = 0;
      };
      unitsInDay.forEach((unit, index) => {
        const remaining = unitsInDay.slice(index + 1).reduce((sum, u) => sum + (u.junction ? 0 : u.minutes), 0);
        if (unit.junction) {
          if (contact > 0 && remaining > 0) pushBreak("junction");
          return;
        }
        lastBlock = unit.block;
        rows.push({ kind: unit.block, start: clock, minutes: unit.minutes, label: unit.label, note: unit.note });
        clock += unit.minutes;
        since += unit.minutes;
        contact += unit.minutes;
        if (since >= settings.breakAfterMinutes && remaining >= settings.minRemainingForBreak) pushBreak("interval");
      });
      return { contactMinutes: contact, breakMinutes: breaks, endMinutes: clock, rows };
    })
    .filter((day) => day.rows.length)
    .map((day, index) => ({ ...day, n: index + 1 }));

  const overLimit = contactMinutes > settings.dayContactLimitMinutes;
  const totals = {
    trainingMinutes,
    preFlightMinutes: modules.length ? preFlightMinutes : 0,
    handsOnMinutes,
    contactMinutes,
    breakMinutes: days.reduce((sum, d) => sum + d.breakMinutes, 0),
    waitMinutes,
  };
  totals.withBreaksMinutes = totals.contactMinutes + totals.breakMinutes;

  const cutList = buildCutList({ modules, trainingRows, featureOf });
  const over = contactMinutes - settings.dayContactLimitMinutes;
  let fitsAt = null;
  if (overLimit) fitsAt = cutList.items.find((item) => item.runningTotal >= over)?.rank ?? null;

  return { settings, totals, days, overLimit, overMinutes: Math.max(0, over), cutList, fitsAtRank: fitsAt };
}

// ---------------------------------------------------------------------------------------------------------------
// The guide

const phrase = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The day plan as guide sections (see guide-sections.js). Empty when there is nothing to plan. */
export function dayPlanSections(plan) {
  if (!plan.days.length) return [];
  const { settings: s, totals: t } = plan;
  const blocks = [
    {
      type: "p",
      text:
        `This lab has **${formatLength(t.trainingMinutes)}** of training, a **${formatLength(t.preFlightMinutes)}** pre-flight, and **${formatLength(t.handsOnMinutes)}** of hands-on modules: **${formatLength(t.contactMinutes)}** of content, about **${formatLength(t.withBreaksMinutes)}** with the suggested breaks. ` +
        (t.waitMinutes ? `The waits that have a figure add up to about ${formatLength(t.waitMinutes)} more if nobody uses them (see Steps That Wait). ` : "") +
        "The training comes first, then the labs, as in the tables above.",
    },
  ];
  if (plan.overLimit) {
    const cut = plan.fitsAtRank
      ? `Cutting the first ${phrase(plan.fitsAtRank, "item")} of the cut list below saves enough to fit one day.`
      : "Even cutting everything in the cut list would not fit one day, so split it.";
    blocks.push({
      type: "p",
      text: `**Warning: this is more than the default of ${formatLength(s.dayContactLimitMinutes)} of training plus hands-on time in one day.** It is over by ${formatLength(plan.overMinutes)}. The plan below splits it into ${phrase(plan.days.length, "day")}, each at most ${formatLength(s.dayContactLimitMinutes)} of content. ${cut}`,
    });
  } else {
    blocks.push({ type: "p", text: `This fits in one day: ${formatLength(t.contactMinutes)} of content against the default of ${formatLength(s.dayContactLimitMinutes)}.` });
  }

  for (const day of plan.days) {
    blocks.push(
      { type: "p", text: `**Day ${day.n} of ${plan.days.length}: ${formatLength(day.contactMinutes)} of content plus ${formatLength(day.breakMinutes)} of breaks, ${formatLength(day.endMinutes)} from start to end.**` },
      {
        type: "table",
        head: ["Starts", "Segment", "Min", "Note"],
        rows: day.rows.map((r) => [formatClock(r.start), r.kind === "break" ? `**${r.label}**` : r.label, String(r.minutes), r.note]),
      },
    );
  }

  blocks.push({
    type: "p",
    text:
      `**Where these defaults come from.** The break timing counts from the start of each day, across the training and the labs, so its positions can differ a little from the hands-on table above, which counts from the start of the labs. ` +
      `Microsoft Learn's guidance for a different kind of workshop (a Fabric adoption roadmap assessment: ${LEARN_WORKSHOP_TIMING_URL}, read 2026-12-07) says to include breaks because people lose focus faster in virtual meetings, to split a five to seven hour workshop into sessions of two or three hours, and to include a break of at least 10 minutes in each three-hour session. That is supporting guidance, not a rule for this class. ` +
      `The 10-minute break is that minimum. The other numbers are this portal's own defaults, not Microsoft or research figures: a break after every ${s.breakAfterMinutes} minutes of continuous content, a ${s.longBreakMinutes}-minute longer break at the first break after ${formatLength(s.longBreakAfterMinutes)} of content in a day, and at most ${formatLength(s.dayContactLimitMinutes)} of training plus hands-on time per day. You can change them: they are \`DAY_PLAN_DEFAULTS\` in \`day-plan.js\`.`,
  });

  const cut = plan.cutList;
  const cutBlocks = [
    {
      type: "p",
      text: "Decide the cut at the first break where you are more than 10 minutes behind, not at the end of the day. Work down this list from the top. The order is a default: recaps are refreshers by design, the lowest-level optional topics are the ones a room is most likely to know already, and decks go before labs because the hands-on time is what learners came for. Change the order if your room differs.",
    },
    {
      type: "table",
      head: ["Cut", "What to skip", "Saves", "Total saved", "Why it can go"],
      rows: cut.items.map((item) => [String(item.rank), item.what, formatLength(item.saves), formatLength(item.runningTotal), item.why]),
    },
  ];
  if (!cut.items.length) cutBlocks.pop();
  if (cut.keep.length) {
    cutBlocks.push({ type: "p", text: `**Do not cut:** ${cut.keep.map((k) => `${k.module} (${k.why.replace(/\.$/, "").toLowerCase()})`).join("; ")}.` });
  }

  const walkthrough = {
    type: "table",
    head: ["Step", "Do this", "Expect", "If it does not match"],
    rows: [
      ["1", "One week before, add the training minutes, the pre-flight, the hands-on minutes, the breaks, and the waits from this guide.", "A total in hours, as at the top of this section.", `Over about ${formatLength(s.dayContactLimitMinutes)} of content in a day: split it into days (the plan does) or cut.`],
      ["2", "Ask the customer for the hard end time of each day (room booking, travel, shift change) and compare it with the day lengths in the plan.", "A written end time for every day.", "The plan runs past it: move the cut list items you can live without out of the class before it starts, not during it."],
      ["3", `Put a break after every ${s.breakAfterMinutes} minutes of talk, and add one short hands-on task to the training block each hour: have learners do the first step of the lab module that matches the topic you just taught.`, "Learners do something every hour.", "A learner falls behind on the task: pair them with a neighbor and move on."],
      ["4", "Write the cut order down, and tell the customer sponsor which items it cuts first.", "No surprise on the day.", "The sponsor wants an item kept: move it to the Do not cut list and cut the next one."],
      ["5", "One day before, confirm the end time with the customer again and print the day plan.", "The same end time.", "It changed: rebuild the plan with the new length and re-check the cut list."],
      ["6", "At the start of the day, say the end time and the break times out loud.", "The room knows the plan.", "None."],
      ["7", "At every break, compare the clock with the plan. More than 10 minutes behind: cut the next item on the list now.", "A decision at a fixed point, not at the end.", "Still behind after the cut: cut the next item at the next break."],
      ["8", "To catch up, let learners who finish a module late use the break to finish it (the break keeps its last 3 minutes for that). Learners more than one module behind watch your screen for the next module and rejoin at the one after.", "The room is back together after one module.", "A later module builds on the one a learner skipped (see Do not cut): have them finish it at the next break."],
    ],
  };

  return [
    { id: "day-plan", heading: "The Day Plan: Breaks and Length", level: 3, blocks },
    { id: "cut-list", heading: "If You Are Running Late: the Cut List", level: 3, blocks: cutBlocks },
    { id: "fit-the-day", heading: "Fit the Day to the Room (Walkthrough)", level: 3, blocks: [walkthrough] },
  ];
}
