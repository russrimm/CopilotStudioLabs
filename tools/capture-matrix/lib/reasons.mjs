// A failed shot carries a sentence from the companion or the portal. The runner never saves that sentence (it can name an agent or a
// control from the owner's tenant). It reads it once, in memory, and keeps only a short key from this fixed list, so the report can
// still say "the create menu was not on the Agents list" without a word of the sentence. Each pattern matches the fixed words of a
// sentence written in the companion's source, never the names inside its quotation marks.

import { BLOCKERS } from "../../screenshot-capture/walkthrough.mjs";

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The companion's own named stops (a person builds it, files, credits, another product, never seen...): matched by the first words of the sentence the source defines. */
const BLOCKER_KEYS = Object.entries(BLOCKERS).map(([id, info]) => [`stops-${id}`, new RegExp(escapeRegExp(String(info.reason).slice(0, 48)), "i"), `Stops on purpose (${id.replace(/-/g, " ")})`]);

export const REASON_KEYS = Object.freeze([
  ...BLOCKER_KEYS,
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
  return found ? found[2] : "A reason this tool does not know yet";
}

/** A recipe step id the companion reports (`failedStep.id`): a short code the recipes define, or nothing. */
export function stepIdOf(row) {
  const id = String(row?.setup?.failedStep?.id || "");
  return /^[a-z][a-z0-9-]{1,23}$/.test(id) ? id : null;
}
