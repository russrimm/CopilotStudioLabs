// The strict standard for "is this picture the screen the lab describes": one shared rule, used by the portal (to plan a slot and to judge a picture it
// is handed) and by the companion (to judge the page before it takes the picture). Pure functions and data only: no files, no browser.
//
// A picture is right when a reader of the lab text who sees it recognizes the screen the text is describing at that step. The computer cannot read the
// reader's mind, so it asks for evidence that can be checked: the screen's own names (its title and the labels the step tells the reader to look at or click),
// and, for a screen deeper than the product's start page, that the start page is not what the page shows.
//
//   - A name that is on every page of a maker portal (Home, Create, Apps, Solutions, the header, the account control) is never evidence of a screen. It can
//     appear in a list of expected labels, but it is dropped before any judgment, so a start page can never match a step about a deeper screen.
//   - Every screen-defining name must show for a match. Some of them: a partial match is kept only for a person to look at, with the missing names said in words.
//   - No screen-defining name at all, or the start page's own names on a step about a deeper screen: a mismatch, and the picture is not kept.
//   - Two different slots never hold the same picture, unless both describe the same screen and that screen is not the product's start page.

import { distance, isFingerprint, NEAR_DISTANCE } from "./fingerprint.mjs";
import { cleanExpectedLabel, normalizeText, significantTokens, tokenize, wordsMatch } from "./labels.mjs";

export const SCREEN_MATCH_VERSION = 1;

/** The verdicts of a judgment, from the best to the worst. */
export const VERDICTS = Object.freeze(["match", "partial", "mismatch"]);

// Names that are on nearly every page of a maker portal (the left navigation, the header, the account control, and the words every page repeats).
// Seeing one of them proves nothing about which screen is open. Normalized the way `normalizeText` writes them.
const GENERIC_NAV = [
  "home", "create", "learn", "plans", "apps", "ai hub", "tables", "flows", "my flows", "solutions", "agents", "more", "power platform", "templates",
  "approvals", "automation center", "process mining", "monitor", "connections", "dataflows", "data", "environments", "environment", "settings", "help", "search", "notifications",
  "back", "new", "new app", "import app", "power apps", "power automate", "copilot studio", "sign in", "skip to main content", "app launcher", "account manager",
  "left navigation panel", "click to send feedback", "install menu", "feedback", "tools", "knowledge", "overview", "topics", "channels", "analytics", "documentation", "support",
  "community", "blog", "pricing", "partners", "gateway", "connectors", "dashboard", "dashboards", "discover", "explore", "recent", "pinned", "favorites", "shared", "sort", "filter",
  "list", "grid", "name", "modified", "owner", "type", "status", "actions", "close", "cancel", "done", "ok", "next", "previous", "save", "edit", "delete", "share", "run", "test", "publish",
];
const GENERIC_SET = new Set(GENERIC_NAV.map(normalizeText));

/** Whether a label is one of those names that sit on every page, so it can never prove a screen on its own. */
export function isGenericNavLabel(label) {
  const key = normalizeText(label);
  if (!key) return true;
  if (GENERIC_SET.has(key)) return true;
  // "Home page", "Settings menu", "Create button": a generic name with a word that only says what kind of control it is.
  const stripped = key.replace(/\b(?:page|menu|button|link|tab|pane|panel|list|navigation|nav|item)\b/g, " ").replace(/\s+/g, " ").trim();
  return !stripped || GENERIC_SET.has(stripped);
}

/** The labels that can define a screen: cleaned, de-duplicated, with every generic name left out. */
export function definingLabels(labels, { max = 8 } = {}) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(labels) ? labels : []) {
    const label = cleanExpectedLabel(raw);
    if (!label || isGenericNavLabel(label)) continue;
    const key = normalizeText(label);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= max) break;
  }
  return out;
}

const lineTokens = (line) => new Set(tokenize(line));
const tokenIn = (set, token) => {
  if (set.has(token)) return true;
  if (token.length < 4) return false;
  for (const word of set) if (wordsMatch(token, word)) return true;
  return false;
};

/**
 * Whether a label is shown by ONE control or heading of the page: every meaningful word of it is in the same visible line. (The words of a label spread over
 * the whole page, a "Create" in the navigation and an "app" in a card, are not the label.)
 */
export function labelOnALine(label, lines) {
  const tokens = significantTokens(label);
  if (!tokens.length) return false;
  for (const line of Array.isArray(lines) ? lines : []) {
    const set = lineTokens(line);
    if (tokens.every((token) => tokenIn(set, token))) return true;
  }
  return false;
}

const clean = (value, max = 80) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const idOf = (value, max = 40) => clean(value, max).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * An expectation as the plan carries it: bounded text and known fields only.
 * @param {object} raw
 * @returns {null | {version: number, screen: {id: string, label: string}, deep: boolean, start: boolean, defining: string[], absent: string[], why: string, source: string}}
 */
export function sanitizeExpectation(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const list = (value, max) => (Array.isArray(value) ? value.slice(0, max).map((v) => clean(v, 80)).filter(Boolean) : []);
  const id = idOf(raw.screen?.id);
  if (!id) return null;
  return {
    version: SCREEN_MATCH_VERSION,
    screen: { id, label: clean(raw.screen?.label, 80) || id },
    deep: raw.deep === true,
    start: raw.start === true,
    defining: definingLabels(list(raw.defining, 12), { max: 8 }),
    // The step's own names (bold in the lab text) that are not part of the screen's definition: shown on the picture when they are on the page, reported when they are not, never what decides the verdict.
    focus: definingLabels(list(raw.focus, 6), { max: 4 }),
    absent: list(raw.absent, 6),
    why: clean(raw.why, 240),
    source: ["procedure", "step", "screen"].includes(raw.source) ? raw.source : "step",
  };
}

/**
 * Judge what the page shows against the expectation.
 * @param {object} expectation from `sanitizeExpectation`
 * @param {string[]} visible the visible control names and headings of the page (every frame)
 * @returns {{verdict: "match"|"partial"|"mismatch", matched: string[], missing: string[], absentSeen: string[], proven: boolean, reason: string}}
 *   `reason` is a short code: "all-shown", "some-missing", "focus-missing", "nothing-shown", "start-page", "no-label".
 */
export function judgeScreen(expectation, visible) {
  const exp = sanitizeExpectation(expectation);
  const lines = Array.isArray(visible) ? visible : [];
  if (!exp) return { verdict: "partial", matched: [], missing: [], absentSeen: [], focusSeen: [], focusMissing: [], proven: false, reason: "no-label" };
  const matched = [];
  const missing = [];
  for (const label of exp.defining) (labelOnALine(label, lines) ? matched : missing).push(label);
  const absentSeen = exp.absent.filter((label) => labelOnALine(label, lines));
  const focusSeen = exp.focus.filter((label) => labelOnALine(label, lines));
  const focusMissing = exp.focus.filter((label) => !focusSeen.includes(label));
  const base = { matched, missing, absentSeen, focusSeen, focusMissing };
  // A screen with no name of its own to look for cannot be proved by looking: it is only ever shown to a person.
  if (!exp.defining.length) return { ...base, verdict: "partial", proven: false, reason: "no-label" };
  // A step about a deeper screen, and the page shows the start page's own names: it never left the start page.
  if (exp.deep && absentSeen.length) return { ...base, verdict: "mismatch", proven: true, reason: "start-page" };
  if (!matched.length) return { ...base, verdict: "mismatch", proven: true, reason: "nothing-shown" };
  if (missing.length) return { ...base, verdict: "partial", proven: true, reason: "some-missing" };
  // The screen's own names are all there, but the step points at controls or objects (a trigger, a form, a field) and none of them is on the page: it is the right place, not yet the picture the step describes.
  if (exp.focus.length && !focusSeen.length) return { ...base, verdict: "partial", proven: true, reason: "focus-missing" };
  return { ...base, verdict: "match", proven: true, reason: "all-shown" };
}

const quoted = (list) => list.map((l) => `“${l}”`).join(", ").replace(/, (“[^”]*”)$/, " and $1");

/** The judgment in plain words, for the companion's message, the portal's card, and the picture's record. */
export function explainJudgement(expectation, judgement) {
  const label = clean(expectation?.screen?.label, 80) || "the screen the lab describes";
  const focus = judgement.focusSeen?.length ? ` It also shows ${quoted(judgement.focusSeen)}, which the step names.` : "";
  const focusLost = judgement.focusMissing?.length ? ` The step also names ${quoted(judgement.focusMissing)}, which was not on the page.` : "";
  switch (judgement.reason) {
    case "all-shown":
      return `Matched ${label}: the page shows ${quoted(judgement.matched)}.${focus}${focusLost}`;
    case "some-missing":
      return `Partly matched ${label}: the page shows ${quoted(judgement.matched)}, but not ${quoted(judgement.missing)}. Check that this is the screen the lab describes.`;
    case "focus-missing":
      return `Partly matched ${label}: the page shows ${quoted(judgement.matched)}, but none of what the step names (${quoted(judgement.focusMissing)}) is on it. Check that this is the screen the lab describes.`;
    case "start-page":
      return `The page is still the product's start page (it shows ${quoted(judgement.absentSeen)}), but the lab's step is about ${label}.`;
    case "nothing-shown":
      return `The page does not show ${label}: none of ${quoted(judgement.missing)} was on it.`;
    default:
      return `The lab's step names no label the computer can look for on ${label}, so it cannot prove this is the screen.`;
  }
}

/** What a picture records about how it was judged: names only, never page text. */
export function matchEvidence(expectation, judgement) {
  const exp = sanitizeExpectation(expectation);
  return {
    version: SCREEN_MATCH_VERSION,
    verdict: judgement.verdict,
    reason: judgement.reason,
    screen: exp ? { id: exp.screen.id, label: exp.screen.label } : null,
    deep: exp?.deep === true,
    start: exp?.start === true,
    expected: exp ? exp.defining.slice(0, 8) : [],
    matched: judgement.matched.slice(0, 8).map((l) => clean(l, 80)),
    missing: judgement.missing.slice(0, 8).map((l) => clean(l, 80)),
    absentSeen: judgement.absentSeen.slice(0, 4).map((l) => clean(l, 80)),
    focusSeen: (judgement.focusSeen || []).slice(0, 4).map((l) => clean(l, 80)),
    focusMissing: (judgement.focusMissing || []).slice(0, 4).map((l) => clean(l, 80)),
    text: explainJudgement(exp || expectation, judgement).slice(0, 420),
  };
}

/** Read an evidence record back, with known fields only (it travels from a companion to the portal and is checked again there). */
export function sanitizeMatchEvidence(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!VERDICTS.includes(raw.verdict)) return null;
  const list = (value, max) => (Array.isArray(value) ? value.slice(0, max).map((v) => clean(v, 80)).filter(Boolean) : []);
  return {
    version: SCREEN_MATCH_VERSION,
    verdict: raw.verdict,
    reason: ["all-shown", "some-missing", "focus-missing", "nothing-shown", "start-page", "no-label"].includes(raw.reason) ? raw.reason : "no-label",
    screen: raw.screen && typeof raw.screen === "object" ? { id: idOf(raw.screen.id), label: clean(raw.screen.label, 80) } : null,
    deep: raw.deep === true,
    start: raw.start === true,
    expected: list(raw.expected, 8),
    matched: list(raw.matched, 8),
    missing: list(raw.missing, 8),
    absentSeen: list(raw.absentSeen, 4),
    focusSeen: list(raw.focusSeen, 4),
    focusMissing: list(raw.focusMissing, 4),
    text: clean(raw.text, 420),
  };
}

/**
 * The portal's own check of what a companion reports: a picture of a slot with an expectation counts as a true match only when the evidence names
 * the same screen, says "match", and its matched labels are all of the plan's screen-defining labels. Anything else is at most "partial".
 * @returns {{verdict: "match"|"partial"|"mismatch", message: string}}
 */
export function checkReportedMatch(expectation, reported) {
  const exp = sanitizeExpectation(expectation);
  if (!exp) return { verdict: "match", message: "" };
  const evidence = sanitizeMatchEvidence(reported);
  if (!evidence) return { verdict: "partial", message: "The computer did not report which names of the screen it saw, so this picture is not proved to be the screen the lab describes." };
  if (evidence.screen?.id && evidence.screen.id !== exp.screen.id) return { verdict: "partial", message: `The computer checked ${evidence.screen.label || evidence.screen.id}, not ${exp.screen.label}, so this picture is not proved to be the screen the lab describes.` };
  if (evidence.verdict === "mismatch") return { verdict: "mismatch", message: evidence.text || `The page was not ${exp.screen.label}.` };
  const matchedKeys = new Set(evidence.matched.map(normalizeText));
  const allShown = exp.defining.length > 0 && exp.defining.every((label) => matchedKeys.has(normalizeText(label)));
  if (evidence.verdict === "match" && allShown && !evidence.absentSeen.length) return { verdict: "match", message: evidence.text };
  const missing = exp.defining.filter((label) => !matchedKeys.has(normalizeText(label)));
  return { verdict: "partial", message: evidence.verdict === "partial" && evidence.text ? evidence.text : `The picture is only partly proved: ${missing.length ? `${quoted(missing)} ${missing.length === 1 ? "was" : "were"} not reported as shown` : "the screen's names were not all reported"}.` };
}

// ── What a kept picture says about itself ───────────────────────────────────

/**
 * The plain sentence for a picture that was kept as captured. It always says what the computer saw: the names of the screen that matched, or that the check was
 * only of the page address and the labels the lab names. It never says "verified" on its own.
 * @param {{screenMatch?: object|null, labels?: {expected?: number, matched?: number, missing?: string[]}|null}} verification the saved check of the picture
 */
export function describeAccepted(verification) {
  const match = sanitizeMatchEvidence(verification?.screenMatch);
  if (match?.verdict === "match" && match.text) return `Captured. ${match.text}`;
  const labels = verification?.labels;
  if (labels && Number(labels.expected) > 0) {
    const found = Array.isArray(labels.found) ? labels.found.filter(Boolean).slice(0, 6) : [];
    const names = found.length ? `: ${found.map((l) => `“${l}”`).join(", ").replace(/, (“[^”]*”)$/, " and $1")}` : "";
    return `Captured. The page showed ${Number(labels.matched) || 0} of the ${Number(labels.expected)} labels the lab names${names}, and its address is the expected one.`;
  }
  return "Captured. Its address is the expected one; no label of the screen was checked.";
}

// ── Pictures that must not be the same ──────────────────────────────────────

/**
 * The portal's own judgment of a picture it is handed: the names the page showed (the companion's report of every visible control and heading, scrubbed) against the plan's own
 * expectation. What the companion says it matched is never what decides this.
 * @param {{expectation: object, visibleText: string[], verified?: boolean}} input `verified` is false for a screen no list of names can prove (a result, or a step the computer has not read in the real product)
 * @returns {null | {verdict: "match"|"partial"|"mismatch", level: "pass"|"warn"|"fail", code: string, message: string, record: object|null}} null when the slot has no expectation
 */
export function judgeUploadedScreen({ expectation, visibleText, verified = true } = {}) {
  const exp = sanitizeExpectation(expectation);
  if (!exp) return null;
  const lines = Array.isArray(visibleText) ? visibleText : [];
  if (!lines.length) return { verdict: "partial", level: "warn", code: "screen-unproven", message: "The computer did not report the names on the page, so this picture is not proved to be the screen the lab describes.", record: null };
  const judged = judgeScreen(exp, lines);
  const record = matchEvidence(exp, judged);
  if (judged.verdict === "mismatch") return { verdict: "mismatch", level: "fail", code: "wrong-screen", message: `${record.text} So no picture was kept.`, record };
  if (judged.verdict === "partial") return { verdict: "partial", level: "warn", code: "screen-partial", message: record.text, record };
  if (!verified) return { verdict: "partial", level: "warn", code: "screen-unproven", message: `${record.text} No list of names can prove this screen on its own, so check that it is the screen the lab describes.`, record };
  return { verdict: "match", level: "pass", code: "screen-match", message: record.text, record };
}

/** A short key for what a slot expects to show: two slots with the same key describe the same screen (the step's own focus names are what the step points at on it, not another screen). */
export function expectationKey(expectation) {
  const exp = sanitizeExpectation(expectation);
  if (!exp) return "";
  return `${exp.screen.id}|${exp.defining.map(normalizeText).sort().join(",")}`;
}

/**
 * What a slot says about the screen it shows, for the duplicate guard: keys (two slots that share a key describe the same screen), whether that screen is the product's
 * start page, and whether a picture that only LOOKS the same (not the same bytes) counts as a duplicate for it. A Learn-only slot has the plan's own expectation, and the
 * maker portals' pages are different enough that a look-alike is a duplicate. Any other slot is keyed by its product, screen, and kind, and by its caption (a lab that
 * uses one screen in two modules has both slots with one caption); only the same bytes count there, because two screens of one product share most of their layout.
 * @param {object|null} capture the slot's `capture` descriptor (see classify.js)
 * @param {{kind?: string, section?: string, caption?: string}} [shot]
 * @returns {{key: string, keys: string[], start: boolean, near: boolean}}
 */
export function screenKeyOf(capture, shot = {}) {
  const learn = capture?.learn;
  if (learn?.ok === true && learn.expectation) {
    const exp = sanitizeExpectation(learn.expectation);
    if (exp) {
      const key = expectationKey(exp);
      return { key, keys: [key], start: exp.start === true, near: true };
    }
  }
  if (!capture?.screen?.id) return { key: "", keys: [], start: false, near: false };
  const product = capture.product || shot.product || "";
  // A dialog, a test answer, or an error state is something on top of a screen; any other kind of picture of the screen (its settings, the page itself) is the same screen.
  const kind = String(shot.kind || "").toLowerCase();
  const keys = [["screen", product, capture.screen.id, ["dialog", "test-result", "error-state"].includes(kind) ? kind : ""].join("|")];
  const caption = normalizeText(shot.caption || "");
  if (caption) keys.push(["caption", product, caption].join("|"));
  return { key: keys[0], keys, start: false, near: false };
}

/**
 * Whether a picture may be kept next to the pictures of the other slots of the same lab (and job). The same bytes, or a picture that looks the same
 * (fingerprint), under two different slots is allowed only when both slots expect the same screen AND that screen is not the product's start page: a start
 * page shown twice in one lab shows the reader the same picture for two steps.
 * @param {{filename: string, keys?: string[], key?: string, start?: boolean, near?: boolean, sha256?: string, fingerprint?: object|null}} candidate
 * @param {Array<{filename: string, label?: string, keys?: string[], key?: string, start?: boolean, near?: boolean, sha256?: string, fingerprint?: object|null}>} peers pictures already kept for other slots
 * @returns {{ok: true} | {ok: false, with: {filename: string, label: string}, identical: boolean, message: string}}
 */
export function duplicateCheck(candidate, peers) {
  const keysOf = (item) => (Array.isArray(item.keys) && item.keys.length ? item.keys : item.key ? [item.key] : []);
  for (const peer of Array.isArray(peers) ? peers : []) {
    if (!peer || peer.filename === candidate.filename) continue;
    const identical = Boolean(candidate.sha256) && candidate.sha256 === peer.sha256;
    const gap = isFingerprint(candidate.fingerprint) && isFingerprint(peer.fingerprint) ? distance(candidate.fingerprint, peer.fingerprint) : null;
    // A look-alike counts only for slots whose screens are known to differ clearly from each other (a Learn-only slot of a maker portal).
    const similar = gap !== null && gap <= NEAR_DISTANCE && candidate.near === true && peer.near === true;
    if (!identical && !similar) continue;
    // Only Learn-only slots are judged: their screens are named by the plan from the lab's own steps. A catalog slot's picture is checked by the picture checks that already compare it with the slot's own screen (the slot table's pages and dialogs can legitimately look the same).
    if (candidate.near !== true || peer.near !== true) continue;
    const theirs = new Set(keysOf(peer));
    const sameScreen = keysOf(candidate).some((key) => theirs.has(key));
    const startPage = Boolean(candidate.start || peer.start);
    if (sameScreen && !startPage) continue;
    const name = clean(peer.label || peer.filename, 100);
    return {
      ok: false,
      with: { filename: peer.filename, label: name },
      identical,
      message: `This ${identical ? "is the same picture as" : "looks the same as"} the one kept for “${name}”${startPage && sameScreen ? " (the product's start page)" : ""}. Two different steps cannot show the reader the same picture, so it was not kept.`,
    };
  }
  return { ok: true };
}
