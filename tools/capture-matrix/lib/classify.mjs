// How a finished shot is judged, and why. The split between "by design" and "fixable" is written down here, in one table,
// so the owner can read the reasoning and change it in one place. Nothing in this file touches a tenant or a page.
//
// The classes:
//   by-design      The computer stops on purpose. A person has to do the step, a safety rule forbids it, or no recipe reaches the
//                  screen yet. These are not failures of the capture; they are the boundary of what it is allowed to do.
//   configuration  The shot was held back (or could not start) because a setting is missing: an address, the agent's name, the
//                  consent to build a practice agent. One setting fixes it. Nothing was attempted, so the slot is outside the
//                  "attempted" view, but a trainer would expect it to work once the setting is there, so it counts in the third view.
//   interrupted    Somebody stopped the capture, or the browser window closed. The slot is not a result either way.
//   fixable        The computer was expected to take this picture by itself, tried, and did not succeed. These are the failures the
//                  remediation work is for: a recipe, a matcher, a wait, a retry, or a sentence that tells the trainer what to do.

import { CAUSES } from "../../screenshot-capture/causes.mjs";

export const CLASSES = Object.freeze(["by-design", "configuration", "interrupted", "fixable"]);

/** Every cause code the portal can report, with its class and the reason for it. A test fails when a new cause is added without a line here. */
export const CAUSE_CLASS = Object.freeze({
  // Settings the owner can supply.
  "no-agent": ["configuration", "The shot shows an agent and no agent address or name was set."],
  "no-site": ["configuration", "The shot needs the SharePoint site address."],
  "no-address": ["configuration", "The shot needs a tenant address (Foundry project, Power Platform environment, an admin center)."],
  "agent-not-found": ["configuration", "The agent name or address in Capture settings matches no agent."],
  "address-blocked": ["configuration", "The address is not on a Microsoft product site, so the computer will not open it."],
  "scratch-off": ["configuration", "This computer has not agreed to build a practice agent."],
  "needs-practice-agent": ["configuration", "The shot needs a practice agent and consent for one was not given."],
  "no-environment": ["configuration", "Copilot Studio opened no environment (or a different one) for the account."],
  // Stops on purpose.
  manual: ["by-design", "The screen is outside the browser (a terminal, an editor)."],
  "needs-you": ["by-design", "A guided screen: the computer does not set it up in automatic mode."],
  "needs-connection": ["by-design", "The computer never creates connections or signs in to other services."],
  "needs-files": ["by-design", "The computer never uploads files."],
  "needs-credits": ["by-design", "The computer does not spend Copilot Credits."],
  "needs-channel": ["by-design", "The computer only publishes to the agent's own default channel."],
  "needs-admin": ["by-design", "The computer never opens or changes tenant, admin, security, or billing settings."],
  "needs-other-product": ["by-design", "The screen is in another product the recipe does not cover."],
  "blocked-by-safety": ["by-design", "The step is one the computer never does on its own (delete, share, publish elsewhere)."],
  "unexpected-effect": ["by-design", "A click did something unexpected, so the capture stopped on purpose."],
  "harness-gap": ["by-design", "The module is not written for the lab's harness, so no picture is taken in another harness."],
  "no-recipe": ["by-design", "No steps reach this screen yet, and the computer does not photograph a start page for a deeper screen."],
  "needs-changes": ["by-design", "The screen shows the result of changes (something created, saved, published, or run), and the computer makes changes only in its own practice agent in Copilot Studio."],
  "no-path": ["by-design", "The lab's step names no page, menu, or control the computer can open, and the computer does not guess where a step leads."],
  "no-start": ["by-design", "The computer does not know where this product starts, so it opens nothing there."],
  "duplicate-picture": ["by-design", "The picture was the same as the one kept for another step of the lab, so it was not kept: two different steps cannot show the reader the same picture."],
  "person-checks": ["by-design", "A picture was taken, and the recipe asks a person to confirm this kind of screen every time (a test trace, a citation, a refusal)."],
  "needs-sign-in": ["configuration", "Every slot that started ended on a sign-in page: the saved sign-in no longer works. A person signs in once on the computer that runs the companion. No recipe can fix that, so these slots are counted in views B and C and left out of view A, like a product with no saved sign-in at all."],
  "skipped-by-you": ["interrupted", "The person skipped this screen."],
  // Interrupted.
  stopped: ["interrupted", "The person stopped the capture."],
  "browser-closed": ["interrupted", "The browser window was closed; the rest is paused and can resume."],
  "browser-busy": ["interrupted", "A window from an earlier capture holds the browser profile; the rest waits and can resume."],
  // The computer should have managed these.
  "sign-in": ["fixable", "The browser was asked to sign in. A saved sign-in should make this rare."],
  "needs-account": ["fixable", "The browser is signed in with an account that does not own the agent or site."],
  "wrong-screen": ["fixable", "The page that opened was not the screen the lab describes."],
  "control-not-found": ["fixable", "A step could not find its control (a tab, a button, a menu item)."],
  "blank-page": ["fixable", "The page did not finish drawing, even after a longer wait."],
  "navigation-failed": ["fixable", "The page could not be opened (a reset, a timeout, an interrupted request)."],
  "wrong-harness": ["fixable", "The page was in a different harness than the picture needs."],
  "harness-unproven": ["fixable", "The computer could not prove which harness the page was in."],
  "harness-switch-failed": ["fixable", "The switch to the classic experience did not work."],
  "automation-failed": ["fixable", "A recipe step failed on a screen the computer should be able to set up."],
  "run-stopped": ["fixable", "An unexpected prompt (license, permission, sign-in, quota, error) stopped the run."],
  "agent-create-failed": ["fixable", "The practice agent could not be built."],
  "agent-unavailable": ["fixable", "The shot waited for a practice agent that was not available."],
  rejected: ["fixable", "The picture failed a check and was not accepted."],
  unknown: ["fixable", "The capture did not finish and no cause was reported."],
});

/** What kind of work would fix a cause, for the verdict line. */
export const REMEDIATION = Object.freeze({
  "needs-sign-in": "a one-time sign-in (run the companion with --setup-account, then run again with --resume)",
  "sign-in": "sign-in readiness (check the saved sign-in before the first shot and say so plainly)",
  "needs-account": "account readiness (check the account before the run)",
  "wrong-screen": "navigation (fix the recipe or the address the shot opens)",
  "control-not-found": "recipe or matcher (the control name changed or is drawn late)",
  "blank-page": "waits and readiness (wait for the specific control, not a fixed delay)",
  "navigation-failed": "one safe retry with a fresh page",
  "wrong-harness": "harness switch (prove the harness before the picture)",
  "harness-unproven": "harness switch (prove the harness before the picture)",
  "harness-switch-failed": "harness switch (the classic experience tab)",
  "automation-failed": "recipe or matcher (name the failing step, then fix or retry it)",
  "run-stopped": "unexpected prompts (handle or explain the prompt)",
  "agent-create-failed": "practice agent creation (menu, name, save, list lag)",
  "agent-unavailable": "practice agent creation (reuse or rebuild the agent)",
  rejected: "picture checks (review what the check rejected)",
  unknown: "diagnostics (collect the companion trace for these shots)",
});

export function classOfCause(code) {
  const entry = CAUSE_CLASS[code];
  return entry ? entry[0] : "fixable";
}

export function remediationOf(code) {
  return REMEDIATION[code] || "diagnostics (collect the companion trace for these shots)";
}

/** Causes this tool adds to the portal's own (a result the portal reports as a review, which this tool judges apart). */
export const PSEUDO_CAUSES = Object.freeze({
  "person-checks": "A picture was taken, and a person always confirms this kind of screen",
  "needs-sign-in": "The saved sign-in no longer works: a one-time sign-in is needed",
});

/** The portal's own title for a cause, or this tool's title for the causes it adds. */
export function titleOfCause(code) {
  return PSEUDO_CAUSES[code] || CAUSES[code]?.title || CAUSES.unknown.title;
}

/** Whether the portal knows this cause code. */
export function isKnownCause(code) {
  return Object.prototype.hasOwnProperty.call(CAUSES, code);
}

/**
 * The outcome of one shot row, and the class a non-success belongs to.
 *
 * `outcome` is one of: success (accepted by the checks), review (a picture was taken but a person must accept it), fail (an
 * attempt that did not give a picture), by-design, configuration, interrupted, not-run.
 *
 * `attempted` is true when the computer actually started the slot (the portal counts a start in `attempts`, and a shot that
 * ended with an upload, a failure, or a needs-you from the run has been through the computer). A shot settled when the job
 * was queued (outside the browser, waiting for an address, a guided screen in automatic mode) was never attempted.
 *
 * @param {object} row a shot as `GET /api/capture/jobs/:id` returns it
 * @param {{automatic?: boolean, reason?: string|null}} [planned] what the dry plan said about this slot
 */
export function judgeShot(row, planned = {}) {
  const status = String(row?.status || "pending");
  const cause = isKnownCause(row?.cause) ? row.cause : null;
  const attempted = Number(row?.attempts || 0) > 0;
  const base = { status, attempted };
  const settle = (code) => {
    const klass = classOfCause(code);
    return { ...base, cause: code, class: klass, outcome: klass === "fixable" ? "fail" : klass };
  };
  if (status === "captured") return { ...base, cause: null, class: null, outcome: "success" };
  // A picture was taken but a person has to accept it. It is its own outcome, counted apart from both success and failure.
  // One whose only check is the recipe's own request for a person (a test trace, a citation, a refusal: the computer cannot read these) is the computer's boundary, not a failure.
  if (status === "needs-review") {
    const checks = reviewReasonsOf(row);
    if (checks.length && checks.every((c) => c === "recipe-review")) return { ...base, cause: "person-checks", class: "by-design", outcome: "by-design" };
    return { ...base, cause: cause || "rejected", class: null, outcome: "review" };
  }
  if (status === "manual-required") return settle(cause || "manual");
  if (status === "cancelled") return settle("stopped");
  if (status === "paused") return settle(cause === "browser-busy" ? "browser-busy" : cause === "stopped" ? "stopped" : "browser-closed");
  // The job ended before the shot ran (the computer went away, or the job was closed): the shot did not get its turn.
  if (status === "pending" || status === "running") return { ...base, cause: "unknown", class: "fixable", outcome: "not-run" };
  if (status === "needs-you") {
    const code = cause || "needs-you";
    const klass = classOfCause(code);
    // A screen settled when the job was queued, or one the plan never promised, is by design.
    if (!attempted || planned.automatic === false) return { ...base, cause: code, class: klass === "fixable" ? "by-design" : klass, outcome: klass === "fixable" ? "by-design" : klass };
    // The computer tried a screen it should reach by itself and ended on a person: that is the recipe failing, unless the stop is a named rule.
    if (code === "needs-you") return settle("automation-failed");
    return settle(code);
  }
  if (status === "skipped") {
    const code = cause || "unknown";
    const klass = classOfCause(code);
    if (klass === "configuration" || klass === "by-design" || klass === "interrupted") return settle(code);
    return { ...base, cause: "unknown", class: "fixable", outcome: "not-run" };
  }
  // failed, auth-required, needs-account
  return settle(cause || (status === "auth-required" ? "sign-in" : status === "needs-account" ? "needs-account" : "unknown"));
}

/** The picture check reasons of a shot that needs review: codes from the portal's fixed list, never its sentences. */
export function reviewReasonsOf(row) {
  const codes = Array.isArray(row?.verification?.reasons) ? row.verification.reasons.map((r) => String(r?.code || "")) : [];
  return [...new Set(codes.filter((c) => /^[a-z][a-z0-9-]{1,40}$/.test(c)))].slice(0, 6);
}
