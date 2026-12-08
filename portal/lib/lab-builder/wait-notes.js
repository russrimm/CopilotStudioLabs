/**
 * Expected waits: the steps of a lab that sit for minutes with nothing to do.
 *
 * A catalog feature may carry a `waits` list. Each entry says what waits, how long it can take, and where that came from,
 * so no timing is ever invented:
 *
 *   {
 *     "id": "evaluation-run",                 unique within the feature
 *     "what": "the evaluation run",           a noun phrase; the lab says "This step can take ... (the evaluation run)."
 *     "canStartEarly": true,                  the trainer can start it before the module begins
 *     "beforeClass": false,                   optional: it takes hours, so it is done before class, not in the room
 *     "lag": false,                           optional: the result shows up later on its own (you do not "start" it)
 *     "learn": {                              what Microsoft Learn says (use this when Learn says something)
 *       "says": "An evaluation takes a few minutes to run.",   the sentence on the page, word for word
 *       "url": "https://learn.microsoft.com/...",
 *       "checked": "2026-12-07",
 *       "duration": "a few minutes",          the words the lab uses for it
 *       "minutes": 60, "upTo": true           optional, only when Learn gives a number ("up to an hour")
 *     },
 *     "observed": { "minutes": 13, "note": "five test cases" }   one reference run, never a published figure
 *   }
 *
 * At least one of `learn` and `observed` is required. A figure that came from a reference run is always printed with the
 * words "observed in a reference run, not a published figure". A wait shorter than a minute is recorded but never
 * flagged in a lab (a spinner is not a wait worth a warning).
 *
 * This file has no imports from the catalog, so the catalog validator, the composer, the lab gate and the facilitator
 * guide can all use it without a cycle. Pure functions, US English, no I/O.
 */

/** A wait shorter than this many minutes is not flagged in the lab or listed in the guide. */
export const HEADS_UP_MIN_MINUTES = 1;
/** The label every reference-run figure carries wherever it is printed. */
export const OBSERVED_LABEL = "observed in a reference run, not a published figure";
/** A heads-up line in a lab starts like this; the lab gate looks for it. */
export const WAIT_HEADS_UP_RE = /^>\s*\*\*This step can take\b/;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const WAIT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LEARN_HOST = /^https:\/\/learn\.microsoft\.com\//i;

/** "about 1 minute", "13 minutes", "1 hour", "1 hour 30 minutes", "under a minute". */
export function formatWaitMinutes(minutes) {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1) return "under a minute";
  const total = Math.round(n);
  if (total < 60) return `${total} minute${total === 1 ? "" : "s"}`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  const hourLabel = `${hours} hour${hours === 1 ? "" : "s"}`;
  return rest ? `${hourLabel} ${rest} minutes` : hourLabel;
}

/**
 * Problems with the `waits` of a list of catalog features (the catalog validator calls this). A feature with no `waits`
 * has none. Nothing here fetches anything: it checks the shape, the source, and that a date is a real day.
 *
 * @param {object[]} features
 * @param {{now?: number}} [options]
 * @returns {string[]}
 */
export function validateWaits(features, { now = Date.now() } = {}) {
  const problems = [];
  const today = new Date(now + 86400000).toISOString().slice(0, 10);
  for (const feature of features || []) {
    if (feature?.waits === undefined) continue;
    const id = feature?.id || "(unnamed feature)";
    if (!Array.isArray(feature.waits) || !feature.waits.length) {
      problems.push(`${id}: waits must be a list with at least one entry (leave it out when there is no wait)`);
      continue;
    }
    const seen = new Set();
    feature.waits.forEach((wait, index) => {
      const at = `${id}: waits[${index}]`;
      if (!wait || typeof wait !== "object") {
        problems.push(`${at} must be an object`);
        return;
      }
      if (typeof wait.id !== "string" || !WAIT_ID.test(wait.id)) problems.push(`${at}: id must be lowercase words joined by hyphens`);
      else if (seen.has(wait.id)) problems.push(`${at}: duplicate wait id "${wait.id}"`);
      else seen.add(wait.id);
      if (typeof wait.what !== "string" || !wait.what.trim()) problems.push(`${at}: what must say, in a few words, what waits`);
      if (typeof wait.canStartEarly !== "boolean") problems.push(`${at}: canStartEarly must be true or false`);
      for (const flag of ["beforeClass", "lag"]) {
        if (wait[flag] !== undefined && typeof wait[flag] !== "boolean") problems.push(`${at}: ${flag} must be true or false`);
      }
      if (wait.beforeClass === true && wait.canStartEarly !== true) problems.push(`${at}: a beforeClass wait must also be canStartEarly`);
      if (!wait.learn && !wait.observed) problems.push(`${at}: needs a source: learn (a Microsoft Learn page) or observed (a reference run)`);

      if (wait.learn !== undefined) {
        const learn = wait.learn;
        if (!learn || typeof learn !== "object") problems.push(`${at}: learn must be an object`);
        else {
          if (typeof learn.says !== "string" || learn.says.trim().length < 10) problems.push(`${at}: learn.says must be the sentence on the Learn page, word for word`);
          if (typeof learn.duration !== "string" || !learn.duration.trim()) problems.push(`${at}: learn.duration must be the words the lab uses ("a few minutes")`);
          if (typeof learn.url !== "string" || !LEARN_HOST.test(learn.url)) problems.push(`${at}: learn.url must be an https://learn.microsoft.com/ address`);
          const checkedMs = typeof learn.checked === "string" && ISO_DAY.test(learn.checked) ? Date.parse(`${learn.checked}T00:00:00Z`) : NaN;
          // The round trip rejects dates JavaScript would silently roll over, such as 2026-02-31.
          if (Number.isNaN(checkedMs) || new Date(checkedMs).toISOString().slice(0, 10) !== learn.checked) {
            problems.push(`${at}: learn.checked must be the YYYY-MM-DD day the page was read`);
          } else if (learn.checked > today) problems.push(`${at}: learn.checked ${learn.checked} is in the future`);
          if (learn.minutes !== undefined && !(Number.isFinite(learn.minutes) && learn.minutes > 0)) problems.push(`${at}: learn.minutes must be a positive number`);
          if (learn.upTo !== undefined && typeof learn.upTo !== "boolean") problems.push(`${at}: learn.upTo must be true or false`);
          if (learn.upTo !== undefined && learn.minutes === undefined) problems.push(`${at}: learn.upTo only makes sense with learn.minutes`);
        }
      }
      if (wait.observed !== undefined) {
        const observed = wait.observed;
        if (!observed || typeof observed !== "object") problems.push(`${at}: observed must be an object`);
        else {
          if (!(Number.isFinite(observed.minutes) && observed.minutes > 0 && observed.minutes <= 600)) problems.push(`${at}: observed.minutes must be a number of minutes above zero and at most 600`);
          if (observed.note !== undefined && (typeof observed.note !== "string" || !observed.note.trim())) problems.push(`${at}: observed.note must be a few words, or left out`);
        }
      }
    });
  }
  return problems;
}

/** The planning minutes of a wait: the observed figure, else the number Learn gives, else null (Learn only says "a few minutes"). */
export function planMinutesOf(wait) {
  if (Number.isFinite(wait?.observed?.minutes)) return wait.observed.minutes;
  if (Number.isFinite(wait?.learn?.minutes)) return wait.learn.minutes;
  return null;
}

/** Whether the lab and the guide say anything about this wait: Learn stated it, or it lasts at least HEADS_UP_MIN_MINUTES. */
export function isFlagged(wait) {
  if (wait?.learn) return true;
  const minutes = planMinutesOf(wait);
  return minutes !== null && minutes >= HEADS_UP_MIN_MINUTES;
}

/** How long, in the words a lab uses: "about 13 minutes", "a few minutes", "up to an hour". */
export function durationPhrase(wait) {
  if (Number.isFinite(wait?.observed?.minutes)) return `about ${formatWaitMinutes(wait.observed.minutes)}`;
  return String(wait?.learn?.duration || "").trim();
}

function sentence(text) {
  const t = String(text ?? "").trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** Where each figure came from, as plain words for a table cell. */
export function basisText(wait) {
  const parts = [];
  if (wait?.learn) parts.push(`Microsoft Learn (checked ${wait.learn.checked})`);
  if (wait?.observed) parts.push(`${OBSERVED_LABEL.replace(/^./, (c) => c.toUpperCase())}`);
  return parts.join("; ");
}

/**
 * The waits of a catalog feature that a lab flags, with what the lab and the guide print.
 *
 * @param {object} feature a catalog feature (or a plan feature, which carries the same `waits`)
 */
export function flaggedWaits(feature) {
  return (Array.isArray(feature?.waits) ? feature.waits : [])
    .filter(isFlagged)
    .map((wait) => ({
      ...wait,
      planMinutes: planMinutesOf(wait),
      duration: durationPhrase(wait),
      basis: basisText(wait),
    }));
}

/** The one-line heads-up for a wait, as a Markdown block quote. It never claims more than the wait's own sources say. */
export function waitHeadsUpLine(wait) {
  const detail = [];
  if (wait.learn) detail.push(`Microsoft Learn says: "${sentence(wait.learn.says)}"`);
  if (wait.observed) {
    const subject = wait.observed.note ? `${wait.observed.note} took` : "this took";
    detail.push(`In one reference run, ${subject} about ${formatWaitMinutes(wait.observed.minutes)} (${OBSERVED_LABEL}).`);
  }
  const action = wait.lag
    ? "The result can show up well after you act, so if it is not there yet, carry on and check again later."
    : "Start it, then read the **What you should see** and **Check your work** lists below while it runs.";
  return `> **This step can take ${wait.duration} (${wait.what}).** ${detail.join(" ")} ${action}`;
}

/** The heads-up lines to print under **Do this** for a feature: a blank line, then one block quote per flagged wait. */
export function waitHeadsUpLines(feature) {
  const out = [];
  for (const wait of flaggedWaits(feature)) out.push("", waitHeadsUpLine(wait));
  return out;
}

/** Whether a module's lines already carry a heads-up line. */
export function hasWaitHeadsUp(lines) {
  return lines.some((line) => WAIT_HEADS_UP_RE.test(line));
}

/**
 * The lab gate finding for a module that has flagged waits and no heads-up line (polish), or null.
 *
 * @param {{where: string, feature: object, lines: string[]}} input
 */
export function waitNotFlaggedMessage({ where, feature, lines }) {
  const waits = flaggedWaits(feature);
  if (!waits.length || hasWaitHeadsUp(lines)) return null;
  return {
    message: `${where}: ${waits.length === 1 ? "a step" : `${waits.length} steps`} can wait for minutes (${waits.map((w) => w.what).join("; ")}), but the module does not warn the learner.`,
    fix: 'Rebuild the lab so the module carries a "This step can take ..." line (the catalog now knows these waits), or add the line by hand.',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The facilitator guide

const stripInline = (text) =>
  String(text ?? "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/**
 * What the guide prints about waits.
 *
 * @param {{modules: Array<{id?: string, order: number, stepLabel: string, title: string, targetMinutes: number, isRecap?: boolean, validationAndDebrief?: {discussionQuestion?: string}}>, featureOf: (id: string) => object|null}} input
 * @returns {{rows: object[], section: object|null, checklist: string[]}}
 */
export function buildWaitGuide({ modules, featureOf }) {
  const rows = [];
  for (const mod of modules) {
    if (mod.isRecap) continue;
    const feature = mod.id ? featureOf(mod.id) : null;
    for (const wait of flaggedWaits(feature)) {
      const question = stripInline(mod.validationAndDebrief?.discussionQuestion);
      rows.push({
        module: `${mod.stepLabel}: ${mod.title}`,
        order: mod.order,
        moduleMinutes: mod.targetMinutes,
        wait,
        filler: wait.beforeClass
          ? "Not a classroom wait. Do it before class and check it at the start of the module."
          : wait.lag
            ? "Carry on with the module and check again when you return to it."
            : question
              ? `Ask the room: ${question}`
              : "Read the next module's concepts together.",
      });
    }
  }
  if (!rows.length) return { rows, section: null, checklist: [] };

  const inRoom = rows.filter((r) => !r.wait.beforeClass);
  const quantified = inRoom.filter((r) => r.wait.planMinutes !== null);
  const unquantified = inRoom.length - quantified.length;
  const worstCase = quantified.reduce((sum, r) => sum + r.wait.planMinutes, 0);
  const heavy = quantified.filter((r) => r.wait.planMinutes >= r.moduleMinutes / 2);

  const phrase = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const blocks = [
    {
      type: "p",
      text: `${phrase(rows.length, "step")} in this lab can wait for minutes or longer. Each is also flagged in the lab itself, under **Do this**, as "This step can take ...". A figure that comes from a reference run is the owner's own observation from one run in one tenant; it is not a published rate or limit, and it is labeled that way wherever it is printed.`,
    },
    {
      type: "table",
      head: ["Module", "What waits", "How long", "Source", "Start early?", "While you wait"],
      rows: rows.map((r) => [
        `**${r.module}**`,
        r.wait.what,
        r.wait.duration,
        r.wait.basis,
        r.wait.beforeClass ? "Yes, before class" : r.wait.canStartEarly ? "Yes" : "No",
        r.filler,
      ]),
    },
    {
      type: "p",
      text:
        `**Effect on the schedule.** The module minutes in this guide are fixed catalog figures and were not set with these waits in mind. ` +
        (quantified.length
          ? `If nobody uses the waits for anything, the hands-on window grows by about ${formatWaitMinutes(worstCase)} (the waits that have a figure: ${phrase(quantified.length, "wait")}).`
          : "No wait in this lab has a figure to add up.") +
        (unquantified ? ` ${phrase(unquantified, "wait")} ${unquantified === 1 ? "has" : "have"} only Microsoft Learn's wording (such as "a few minutes"), so ${unquantified === 1 ? "it is" : "they are"} not added in.` : "") +
        (heavy.length ? ` ${heavy.map((r) => `${r.module} waits about ${formatWaitMinutes(r.wait.planMinutes)} of its ${r.moduleMinutes} minutes`).join("; ")}: start that wait first, or put the module before a break.` : ""),
    },
  ];

  const early = rows.filter((r) => r.wait.canStartEarly && !r.wait.beforeClass);
  if (early.length) {
    blocks.push(
      { type: "p", text: "**Start these early** (in the 15-minute pre-flight, or before the training block, so they are done when learners reach the module):" },
      { type: "checklist", items: early.map((r) => `Before ${r.module}: ${r.wait.what} (${r.wait.duration}). Start it before the module so it has finished when learners arrive.`) },
    );
  }

  blocks.push(
    { type: "p", text: "**How to run a wait.**" },
    {
      type: "table",
      head: ["Step", "Do this", "Expect", "If it does not match"],
      rows: [
        ["1", "During your rehearsal, time every wait and write the minutes in the rehearsal sheet.", "A real number for each wait in your tenant.", "A wait with no number: ask the administrator whether this tenant is slower than usual."],
        ["2", "For each wait over two minutes, decide what the room does meanwhile: the debrief question in the table above, or reading the next module's concepts.", "A named filler for every wait.", "A wait with no filler: move that step before the break."],
        ["3", "Start long things first: add the knowledge sources before the lecture, start an evaluation run before the talk, and make Teams and tenant changes a day early.", "Knowledge shows Ready before learners ask questions; the run is finished when you come back.", "Still In progress: upload the same files directly to the agent as plan B, and do not start the module until Ready shows."],
        ["4", "Add the waits to your time plan and compare with the hands-on window and the end time.", "Modules plus waits fit.", "Over the window: use the cut list in the day plan."],
        ["5", "Say the wait out loud to the room before it starts: \"this takes about five minutes, here is what we do.\"", "Learners stay with you.", "None."],
        ["6", "To tell a wait from a failure: the page or panel still shows a status such as In progress, a spinner, or a running counter, and nothing shows an error. Wait for the time in the table, then check the status again.", "The status changes on its own.", "Past the time in the table, or an error appears: stop waiting. Use the module's troubleshooting section, and tell the administrator if a setting could explain it (credits, a policy, indexing)."],
      ],
    },
  );

  const checklist = rows
    .filter((r) => r.wait.beforeClass)
    .map((r) => `Do ahead (${r.module}): ${r.wait.what} can take ${r.wait.duration}. Make the change at least a day before class and check it at the start of the module.`);

  return { rows, section: { id: "waits", heading: "Steps That Wait (Plan for Them)", level: 3, blocks }, checklist };
}
