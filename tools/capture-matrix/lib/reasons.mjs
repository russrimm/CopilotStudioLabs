// A failed shot carries a sentence from the companion or the portal. The runner never saves that sentence (it can name an agent or a
// control from the owner's tenant). It reads it once, in memory, and keeps only a short key from this fixed list, so the report can
// still say "the create menu was not on the Agents list" without a word of the sentence. Each pattern matches the fixed words of a
// sentence written in the companion's source, never the names inside its quotation marks.

import { BLOCKERS } from "../../screenshot-capture/walkthrough.mjs";
import { CLASSIC_UNSEEN_SLOTS, TRACE_MISSING } from "../../screenshot-capture/scratch-recipes.mjs";
import { AGENT_BUILDER_UNSEEN_SLOTS } from "../../screenshot-capture/recipes-builtin.mjs";
import { REQUIREMENTS } from "../../screenshot-capture/targets.mjs";
import { CAUSES } from "../../screenshot-capture/causes.mjs";

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lead = (text, length = 100) => new RegExp(escapeRegExp(String(text).slice(0, length)), "i");
const slotName = (file) => String(file).replace(/\.[a-z]+$/i, "");

/** The companion's own named stops (a person builds it, files, credits, another product, never seen...): matched by the first words of the sentence the source defines. */
const BLOCKER_KEYS = Object.entries(BLOCKERS).map(([id, info]) => [`stops-${id}`, new RegExp(escapeRegExp(String(info.reason).slice(0, 48)), "i"), `Stops on purpose (${id.replace(/-/g, " ")})`]);

// The settings a screenshot waits for: one key per requirement the portal knows, built from the very table it reads ("This screenshot needs your <noun>. Add it in Capture settings"),
// so a new address the portal asks for is named the day it is added.
const SETTING_KEYS = Object.values(REQUIREMENTS).map((req) => [`setting:${req.id}`, new RegExp(`needs your ${escapeRegExp(req.noun)}\\b`, "i"), `Not set in Capture settings: ${req.noun}`]);

// The screens the companion stops on because no recipe was ever read from a real tenant: one key per slot, built from the very table the companion reads, so a new slot is named
// the day it is added and nothing in a report is ever "a reason this tool does not know".
const STANDARD_UNSEEN_KEYS = Object.entries(CLASSIC_UNSEEN_SLOTS).map(([file, sentence]) => [`standard-unseen:${slotName(file)}`, lead(sentence), `Standard: this screen was never seen in the product (${slotName(file)})`]);
const AGENT_BUILDER_UNSEEN_KEYS = Object.entries(AGENT_BUILDER_UNSEEN_SLOTS).map(([file, sentence]) => [`agent-builder-unseen:${slotName(file)}`, lead(sentence), `Agent Builder: this screen was never seen in the product (${slotName(file)})`]);

export const REASON_KEYS = Object.freeze([
  ...BLOCKER_KEYS,
  ...STANDARD_UNSEEN_KEYS,
  ...AGENT_BUILDER_UNSEEN_KEYS,
  ...SETTING_KEYS,
  // The run's own "no agent is open" (capture-run.mjs)
  ["setting:no-agent-open", /No agent is open\./i, "No agent is open and none is set in Capture settings"],
  // Agent Builder's start page and the screens a recipe checks after a step (autonomous.mjs, automation.mjs)
  ["agent-builder-start-not-shown", /none of its start-screen controls|neither its heading/i, "Agent Builder: the New agent page showed none of its start controls"],
  ["screen-did-not-match", /screen did not show what the computer expected/i, "The screen did not show the labels the recipe expected"],
  // The create menu on the Agents list (executor.mjs `menuWhy`)
  ["create-menu-did-not-open", /no menu opened, so/i, "The create menu did not open when its button was used"],
  // The other sentences `classicGapFor` and the practice-agent run give for a Standard screen they stop on (scratch-recipes.mjs, scratch.mjs)
  ["standard-harness-tag-error", /written for the Build, Preview, Evaluate, and Monitor tabs|Memory is a feature of the Microsoft Copilot harness|belongs to the Microsoft Copilot harness/i, "The screenshot is written for the other harness (a catalog tag error)"],
  ["standard-evaluation-form-unseen", /new evaluation form of a Standard/i, "Standard: the new evaluation form was never seen in the product"],
  ["standard-knowledge-add-unrun", /adding a source to a Standard agent was never run end to end/i, "Standard: adding a knowledge source was never run end to end"],
  ["standard-monitor-sessions-unseen", /sessions list of a Standard/i, "Standard: the Monitor sessions list was never seen in the product"],
  ["no-recipe-for-screen", /has not seen how to put this screen on the practice agent/i, "No recipe puts this screen on the practice agent"],
  ["customer-agent-not-built", /does not build Customer Conversation/i, "The computer does not build a Customer Conversation agent"],
  // Plan says automatic, the recipe has not seen the screen (scratch.mjs, automation.mjs)
  ["edit-instructions-missing", /Edit Instructions button was not found/i, "The Edit Instructions button was not found"],
  ["menu-items-unread", /menu items were never read/i, "A menu's items have never been read on this agent type"],
  ["publish-never-clicked", /Publish button .* never clicked/i, "The Publish step has never been seen"],
  ["dialog-never-seen", /has not been seen yet|not been seen in the real product|never seen/i, "The screen or dialog has not been seen in the real product yet"],
  ["needs-source-first", /needs a (?:SharePoint )?knowledge source on the practice agent|needs documents and a public website already listed/i, "The picture needs knowledge the practice agent does not have yet"],
  // Making the practice agent (scratch.mjs, scratch-recipes.mjs)
  ["create-menu-not-found", /was not on the Agents list after waiting/i, "The create menu was not on the Agents list in time"],
  ["create-menu-not-opened", /“[^”]*” could not be opened|menu was not open when/i, "The create menu would not open"],
  ["create-option-not-chosen", /could not be chosen|does not list/i, "The create option could not be chosen from the menu"],
  ["account-flyout-opened", /a dialog named “?Account|flyout/i, "The account flyout opened instead of the menu"],
  ["old-create-button-failed", /older “?New agent”? button did not work/i, "The older New agent button did not work either"],
  ["create-start-failed", /could not start creating the practice agent/i, "Creating the practice agent could not start"],
  ["create-failed-no-fallback", /practice agent could not be created .*needs an agent address/i, "The practice agent could not be built, and no agent address is set to use instead"],
  ["create-control-not-found", /could not find a way to create an agent/i, "No way to create an agent was found"],
  ["name-field-not-found", /could not find the Name field/i, "The Name field was not found"],
  ["save-button-not-found", /could not find its Save button/i, "The Save button was not found"],
  ["name-collision", /so it did not open any of them/i, "Several agents share the practice agent's name"],
  ["save-stayed-on-form", /page stayed on the new agent form/i, "Save left the page on the new agent form"],
  ["agent-address-unreadable", /its address could not be read/i, "The new agent's address could not be read"],
  ["earlier-create-unrecorded", /stopped before it could write down which one it is/i, "An earlier run did not record its agent"],
  ["practice-agent-unopenable", /practice agent could not be opened/i, "The practice agent could not be opened"],
  ["practice-not-allowed", /did not allow the computer to build a practice agent/i, "This job did not allow a practice agent"],
  ["no-environment", /did not open an environment|different environment/i, "No usable environment opened"],
  // Switching to the classic experience (harness-run.mjs)
  ["classic-feedback-no-skip", /no Skip feedback button/i, "The feedback prompt has no Skip feedback button"],
  ["classic-feedback-skip-failed", /could not skip it with Skip feedback/i, "The feedback prompt could not be skipped"],
  ["classic-tab-not-opened", /classic experience did not open/i, "The classic experience did not open"],
  ["classic-menu-item-not-clicked", /could not click Open classic experience/i, "Open classic experience could not be clicked"],
  ["classic-switch-not-found", /could not find the ellipsis in the lower left/i, "The lower left switch was not found"],
  ["harness-not-proven", /could not (?:prove|tell) which harness|harness (?:was|could) not (?:be )?proven/i, "The harness could not be proven"],
  // The Preview trace recipe stops, on purpose, when neither answer took steps (scratch-recipes.mjs TRACE_MISSING): the picture would not show the Thought process
  ["trace-not-shown", lead(TRACE_MISSING), "The answers took no steps, so there was no trace button and the picture was not taken"],
  // Steps inside a recipe (executor.mjs, scratch.mjs)
  ["control-not-on-page", /was not on the page after waiting/i, "A control was not on the page in time"],
  ["control-ambiguous", /controls are named .* did not guess/i, "Several controls share a name"],
  ["text-field-read-only", /is read-only, so no text was typed/i, "A text box is read-only"],
  ["text-not-registered", /text did not register/i, "Typed text did not register"],
  ["instructions-editor-not-open", /Edit Instructions was clicked but the editor did not open/i, "The Instructions editor did not open"],
  ["knowledge-address-rejected", /did not accept the website address/i, "The product rejected the website address"],
  ["unexpected-prompt", /that the computer was not expecting/i, "An unexpected prompt stopped the run"],
  ["leftover-dialog", /dialog opened for a picture would not close/i, "A dialog from the last picture would not close"],
  ["recipe-repeated-failure", /tried this kind of screen twice/i, "A recipe failed twice and was not tried again"],
  ["agent-not-selected", /did not open an agent/i, "Choosing the agent by name did not open it"],
  ["run-stopped-earlier", /run stopped earlier/i, "An earlier shot stopped the run"],
  // Signing in, pages, and pictures
  ["sign-in-needed", /not signed in|sign in to|signed out/i, "The product asked for a sign-in"],
  ["wrong-account", /different account|wrong account/i, "The browser is signed in with a different account"],
  ["page-blank", /blank|did not finish loading/i, "The page did not finish loading"],
  ["navigation-failed", /could not be opened|net::ERR|timed out|timeout/i, "The page could not be opened"],
  ["window-closed", /browser (?:window )?(?:was )?closed/i, "The browser window was closed"],
  ["newer-layout", /newer Copilot Studio layout/i, "The agent uses the newer layout with no separate page"],
]);

/** The key of the first known sentence in `text`, or "other". The sentence itself is never returned. */
export function reasonKeyOf(...texts) {
  const joined = texts.filter((t) => typeof t === "string" && t).join(" \n ").slice(0, 2000);
  if (!joined) return "none";
  for (const [key, pattern] of REASON_KEYS) if (pattern.test(joined)) return key;
  return "other";
}

/** The plain label of a key (used in the report). */
export function reasonLabel(key) {
  if (key === "none") return "No reason was reported";
  if (key === "other") return "A reason this tool does not know yet";
  const found = REASON_KEYS.find(([k]) => k === key);
  if (found) return found[2];
  if (typeof key === "string" && key.startsWith("check:") && CHECK_LABELS[key.slice(6)]) return CHECK_LABELS[key.slice(6)];
  if (typeof key === "string" && key.startsWith("step:") && SAFE_CODE.test(key.slice(5))) return `The recipe stopped at its step “${key.slice(5)}” (the sentence it gave is not one this tool lists)`;
  if (typeof key === "string" && key.startsWith("cause:") && SAFE_CODE.test(key.slice(6))) return `${CAUSES[key.slice(6)]?.title || CAUSES.unknown.title} (no more detail was reported)`;
  return "A reason this tool does not know yet";
}

const SAFE_CODE = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * A key for a failure whose sentence is not on the list above, so no failure in a report is ever "a reason this tool does not know":
 * the recipe step that failed when the companion names one, else the portal's cause code. Both are short codes from fixed lists, never a sentence.
 */
export function fallbackKeyOf({ step, cause } = {}) {
  if (typeof step === "string" && SAFE_CODE.test(step)) return `step:${step}`;
  if (typeof cause === "string" && SAFE_CODE.test(cause) && cause !== "unknown") return `cause:${cause}`;
  return "other";
}

/** The picture checks the portal reports for a picture that was taken but needs a person (its fixed code list), in plain words. */
export const CHECK_LABELS = Object.freeze({
  "harness-unproven": "The harness of the picture was not proven",
  "wrong-harness": "The picture was taken in the other harness",
  "labels-missing": "The labels the lab names were not visible on the screen",
  "screen-unproven": "Nothing on the page proved this is the screen the lab describes",
  "recipe-review": "A person always confirms this kind of screen (the recipe asks for it)",
  "wrong-screen": "The page that opened is not the screen the lab describes",
  "needs-practice-agent": "The picture shows only what is possible without a practice agent",
  "signed-out-page": "The page showed a Sign in button instead of the product",
  "sign-in-page": "The page was a sign-in page",
  "not-redacted": "The companion did not report masking account details",
  "list-not-masked": "A list of recent items or chats was not hidden",
  "people-not-masked": "Some names on the page may not be hidden",
  "old-companion": "An older companion cannot prove the screen",
  "no-evidence": "The companion reported no evidence for the picture",
  blank: "The picture is blank",
  "near-uniform": "The picture is almost a single color",
  placeholder: "The picture is a placeholder",
});

/** The order the checks are read in when a picture has several: the one a person has to deal with first names the picture. */
const CHECK_ORDER = ["wrong-harness", "signed-out-page", "sign-in-page", "wrong-screen", "harness-unproven", "labels-missing", "screen-unproven", "needs-practice-agent", "people-not-masked", "not-redacted", "list-not-masked", "old-companion", "no-evidence", "recipe-review"];

/** The key of a picture that needs a person, from the codes of its checks (a fixed list): "check:<first code in the order above>", or "none" when it has no check. */
export function reviewKeyOf(codes) {
  const list = Array.isArray(codes) ? codes.filter((c) => typeof c === "string" && /^[a-z][a-z0-9-]{1,40}$/.test(c)) : [];
  if (!list.length) return "none";
  const first = CHECK_ORDER.find((c) => list.includes(c)) || list[0];
  return `check:${first}`;
}

/** A recipe step id the companion reports (`failedStep.id`): a short code the recipes define, or nothing. */
export function stepIdOf(row) {
  const id = String(row?.setup?.failedStep?.id || "");
  return /^[a-z][a-z0-9-]{1,23}$/.test(id) ? id : null;
}
