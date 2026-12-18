// Captures one shot the way its plan says (the plan's `capture` descriptor): open the product, go straight to
// the screen with the agent and environment that are known, bring the labels the lab points at into view with
// read-only clicks, wait until the page is really ready, and only then take the picture. Whenever a required
// step cannot be done, the shot stops with a precise reason instead of photographing whatever page happens to
// be open.
//
// Two ways to reach a screen, in this order: its address (the environment and agent come from the capture
// settings, or are learned from where the product sends the browser), and, when the address does not land
// there, the product's own navigation by exact name. Nothing here types, creates, publishes, or deletes.

import fs from "node:fs";
import path from "node:path";

import { buildSidecar, resolveCallouts, sidecarName } from "./callouts.mjs";
import { needsAgent, preparePractice, runShotSetup } from "./autonomous.mjs";
import { overlayLine } from "./executor.mjs";
import { noteRecipeFailure, prepareScratchShot } from "./scratch.mjs";
import { PANELS, landmarkNote } from "./automation.mjs";
import { scoreLabels } from "./image-verify.mjs";
import { cleanExpectedLabels } from "./labels.mjs";
import { MAKER_PORTALS, learnNote } from "./learn-path.mjs";
import { definingLabels, explainJudgement, judgeScreen, matchEvidence, sanitizeExpectation } from "./screen-match.mjs";
import { resolveAutonomy } from "./guard.mjs";
import { briefError, BrowserClosedError, checkNavigationTarget, classifyBrowserError, navigateWithSignIn, settleAddress } from "./lifecycle.mjs";
import { blockedAddressMessage, ignoredAddressMessage } from "./host-allowlist.mjs";
import { recipeKeyForShot, toSharePayload, validateSharedRecipe } from "./recipes.mjs";
import { startRecorder } from "./recorder.mjs";
import { findControls, openNavigationItem, revealLabel } from "./locator.mjs";
import { removeGuidedToolbar, waitForGuidedAction } from "./guided.mjs";
import { readinessBudgets, waitUntilReady } from "./readiness.mjs";
import { collectVisibleLabels, readPageSignals } from "./redact.mjs";
import { redactedAddress } from "./auth.mjs";
import { CUSTOMER_CONVERSATION, HARNESS_LABELS, MICROSOFT_COPILOT, STANDARD, harnessHostProof, harnessPlan, sanitizeHarnessReached } from "./harness.mjs";
import { chooseAgentFix, ensureClassicExperience, ensureDefaultExperience, harnessEvidence, harnessGapMessage, harnessScopeOf, harnessState, hostAndVia, proveHarness, proveWithRecovery, provedLine, readAgentHarness, takingLine, wantedHarness, wrongHarness } from "./harness-run.mjs";
import { CUSTOMER_AGENT_MESSAGE } from "./practice.mjs";
import { normalizeAgentSource, resolveAutomation } from "./walkthrough.mjs";
import {
  COPILOT_STUDIO_SCREENS,
  REQUIREMENTS,
  addressForHarness,
  assessLanding,
  checkEnvAddress,
  describePage,
  maskedPath,
  missingRequirements,
  parseCopilotStudioAddress,
  targetEnvProduct,
  targetValuesFromJob,
  withoutOwnAgent,
} from "./targets.mjs";

const DEFAULT_START = "https://copilotstudio.microsoft.com/";
const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What a job knows about where it is capturing, shared by every shot of a product in the job.
 * `agentSource` is the job's choice of agent ("created": the practice agent made or reused first in this job, "own": the person's own agent; `null`
 * from a portal that does not say, which keeps the older behavior). `accountId` is the sign-in marker of the browser profile (see `agentAccountState`).
 */
export function createCaptureSession({ env = {}, targets = {}, autonomy = null, registry = null, recipes = null, home = null, terms = [], companionVersion = "", agentSource = null, accountId = null, writeGapMs = undefined, effectMs = undefined, findMs = undefined, landmarkMs = undefined, landmarkSettleMs = undefined, promptMs = undefined, switchWaitMs = undefined, switchTabMs = undefined, createMenuMs = undefined, agentListMs = undefined } = {}) {
  const source = normalizeAgentSource(agentSource);
  // With the agent handed over from the creation step, no other agent is ever reachable: the person's own agent address and name are not kept at all.
  const values = source === "created" ? withoutOwnAgent(targetValuesFromJob(env, targets)) : targetValuesFromJob(env, targets);
  return {
    values,
    cs: { envBase: null, agentBase: null, agentSource: null },
    // What the computer may do on its own in this job (see guard.mjs), and the local stores it may use.
    autonomy: autonomy || resolveAutonomy(null),
    registry,
    recipes,
    home,
    terms,
    companionVersion,
    agentSource: source,
    accountId: typeof accountId === "string" && accountId ? accountId : null,
    practiceAgent: null,
    // Test knobs: how long writes are spaced apart, and how long a click waits for its effect or a control to appear.
    writeGapMs,
    effectMs,
    findMs,
    // Test knobs for the harness proof: how long the landmarks are waited for, and how long a feedback prompt is waited for after the switch.
    landmarkMs,
    landmarkSettleMs,
    promptMs,
    // Test knobs for the switch: how long the "More options" button is waited for (a real page takes 15 to 30 seconds to draw it), and how long the new tab is waited for.
    switchWaitMs,
    switchTabMs,
    // Test knobs for creating the practice agent: how long the Agents list is waited for to draw "More create options" (a real list takes 15 to 30 seconds), and how long
    // the list is waited for to show an agent that was just created (it can lag behind the new agent).
    createMenuMs,
    agentListMs,
  };
}

function failure(status, cause, error, extra = {}) {
  return { status, cause, error, ...extra };
}

/**
 * Keep what the person showed: the recipe is stored on this computer, and sent to the portal only when the person
 * chose to share it and it passes the same checks the portal runs.
 */
async function saveRecording({ shot, session, recorded, log, trace }) {
  const out = { steps: recorded.steps.length, skipped: recorded.skipped.length, saved: false, shared: false };
  if (!recorded.steps.length) {
    log?.("  Nothing could be recorded from what you did, so the computer has nothing new to learn here.");
    return out;
  }
  const key = recipeKeyForShot(shot);
  const recipe = { key, title: `Set up ${shot.filename}`, steps: recorded.steps };
  if (session.recipes?.put(recipe)) {
    out.saved = true;
    log?.(`  Saved ${recorded.steps.length} step${recorded.steps.length === 1 ? "" : "s"} on this computer. The computer will do this itself next time.`);
  }
  if (session.record?.share && session.shareRecipe) {
    const payload = toSharePayload(recipe);
    const checked = validateSharedRecipe(payload);
    if (!checked.ok) {
      log?.(`  This recipe was not shared: ${checked.errors[0]}`);
    } else {
      try {
        await session.shareRecipe(checked.recipe);
        session.recipes?.markShared(key);
        out.shared = true;
        log?.("  Shared the recipe anonymously (control names only), so every lab can use it.");
      } catch (err) {
        log?.(`  The recipe could not be shared: ${briefError(err)}`);
      }
    }
  }
  trace?.event("recipe-recorded", { shot: shot.filename, steps: out.steps, skipped: out.skipped, shared: out.shared });
  return out;
}

/**
 * Take pictures at the same size in every browser: 1440 by 900 CSS pixels at a device pixel ratio of 1. Windows display
 * scaling (125% or 150%) otherwise makes a window's pictures 1.25 or 1.5 times larger (measured: 1542 by 1362 pixels in Edge
 * at 150%). Setting the viewport turns that scaling off for the page; this looks that it did, writes what it saw to the
 * trace, and sets it once more when it did not.
 */
export async function normalizeViewport(page, viewport, trace = null) {
  if (typeof page.setViewportSize !== "function") return null;
  await page.setViewportSize(viewport).catch(() => {});
  if (typeof page.evaluate !== "function") return null;
  let seen = null;
  try {
    seen = await page.evaluate(() => ({ dpr: window.devicePixelRatio, width: window.innerWidth, height: window.innerHeight }));
  } catch {
    return null;
  }
  if (!seen || typeof seen.dpr !== "number") return null;
  const normalized = Math.abs(seen.dpr - 1) < 0.01 && seen.width === viewport.width && seen.height === viewport.height;
  trace?.event("viewport", { width: seen.width, height: seen.height, dpr: Math.round(seen.dpr * 100) / 100, normalized });
  if (!normalized) {
    await page.setViewportSize({ width: viewport.width + 1, height: viewport.height }).catch(() => {});
    await page.setViewportSize(viewport).catch(() => {});
  }
  return { ...seen, normalized };
}

function record(steps, entry) {
  steps.push(entry);
  if (steps.length > 14) steps.shift();
  return entry;
}

const NEWER_LAYOUT_TABS = Object.freeze(["Build", "Preview", "Evaluate", "Monitor"]);
/** In the newer agent layout only these screens are tabs. The other classic screens are cards on Build, not pages of their own. */
const NEWER_LAYOUT_SCREEN_TAB = Object.freeze({ overview: "Build", evaluations: "Evaluate", analytics: "Monitor" });

/**
 * Whether an agent page has the newer layout's tab strip (Build, Preview, Evaluate, Monitor), and which tab is open.
 * Measured on a real agent: an address such as `.../knowledge` is kept in the address bar but the page shows Build, so
 * the address alone cannot prove which screen is showing. Only control roles and names are read, never page text.
 */
/** Whether the agent page has the newer layout's tab strip (Build, Preview, Evaluate, Monitor), and which tab is open. This is a landmark reader for the harness proof (harness-run.mjs), not a decision about which harness the agent is in. */
export async function readAgentTabs(page) {
  let present = 0;
  let open = null;
  for (const name of NEWER_LAYOUT_TABS) {
    const found = (await findControls(page, name, { roles: ["tab"] })).filter((c) => !c.off);
    if (!found.length) continue;
    present += 1;
    if (!open && found.some((c) => c.selected)) open = name;
  }
  return present === NEWER_LAYOUT_TABS.length ? { newer: true, open } : { newer: false, open: null };
}

/** In the newer layout, open the tab the screen belongs to. `classicOnly` is true for a screen that has no page there. */
async function alignAgentLayout({ page, screen, sleep, trace, steps, readiness, shot }) {
  // The tab strip is drawn after the address settles: look once the page has been still.
  await waitUntilReady(page, { budgets: readinessBudgets(readiness), sleep, trace, shot });
  const layout = await readAgentTabs(page);
  if (!layout.newer) return null;
  const tab = NEWER_LAYOUT_SCREEN_TAB[screen.id];
  trace?.event("agent-layout", { layout: "newer", screen: screen.id, tab: tab || null, open: layout.open });
  if (!tab) return { newer: true, classicOnly: true, open: layout.open };
  if (layout.open !== tab) {
    const step = await openNavigationItem(page, tab, { roles: ["tab"], regions: ["nav", "header"], sleep, trace, action: "navigate" });
    record(steps, step);
  }
  return { newer: true, classicOnly: false, open: tab };
}

const newerLayoutMessage = (screen, harness = null) =>
  harness
    ? `This agent is in the ${HARNESS_LABELS[harness]} (Build, Preview, Evaluate, and Monitor tabs), which has no separate ${screen.short} page: the picture would show the Build tab instead. Use “Retake guided”, or “Show me once” so the computer learns this screen.`
    : `This agent uses the newer Copilot Studio layout (Build, Preview, Evaluate, and Monitor tabs), which has no separate ${screen.short} page: the picture would show the Build tab instead. Use “Retake guided”, or “Show me once” so the computer learns this screen.`;

const needMessage = (ids) => {
  const nouns = ids.map((id) => REQUIREMENTS[id]?.noun).filter(Boolean);
  const list = nouns.length > 1 ? `${nouns.slice(0, -1).join(", ")} and ${nouns.at(-1)}` : nouns[0] || "an address";
  return `This screenshot needs your ${list}. Add it in Capture settings, then retake.`;
};

/** Why a shot that should have used the practice agent is waiting: the reason the agent is not there, then what the person can do. */
const waitingForAgent = (reason) => `${String(reason || "").trim().replace(/\.+$/, "") || "The practice agent could not be created"}, so this screenshot needs an agent address.`;

/**
 * The control that opens an agent from the Agents list, by the agent's exact name: the row's "Open <name>" button (observed 2026-11-24; the top bar also has
 * "Open account menu for <person>", which is a different name and never matches), or, in an older build, a link named like the agent.
 */
async function agentOpeners(page, name) {
  const buttons = (await findControls(page, `Open ${name}`, { roles: ["button", "link"], regions: ["main", "other"] })).filter((c) => !c.off);
  if (buttons.length) return buttons;
  return (await findControls(page, name, { roles: ["link"], regions: ["main", "other"] })).filter((c) => !c.off);
}

/** Open a Copilot Studio screen. Returns `{ok, ...}` or a failure result. `harness` is the harness the shot needs (null when it has none). */
async function openCopilotStudio({ page, shot, session, env, effectiveMode, gate, trace, log, sleep, steps, controlOptions, harness = null }) {
  const capture = shot.capture;
  const screen = COPILOT_STUDIO_SCREENS[capture.route.screen];
  const cs = session.cs;
  const agentCfg = parseCopilotStudioAddress(session.values.copilotStudioAgentUrl || "");
  const envCfg = parseCopilotStudioAddress(session.values.copilotStudioUrl || "");
  if (!cs.envBase) cs.envBase = agentCfg.envBase || envCfg.envBase || null;
  if (!cs.agentBase && (agentCfg.agentBase || envCfg.agentBase)) {
    cs.agentBase = agentCfg.agentBase || envCfg.agentBase;
    cs.agentSource = "address";
  }
  const origin = agentCfg.origin || envCfg.origin || DEFAULT_START.replace(/\/$/, "");
  // Each harness is taken on its own host: Standard (Classic) on the preview host (where Standard agents live, at /bots/<id>/...), Microsoft Copilot on the
  // default one. A person's address on the other host is opened on the right one; a shot with no harness keeps the address as it is.
  const go = async (url, label) => {
    const target = addressForHarness(url, harness);
    log?.(`  → Opening ${redactedAddress(target)}`);
    const before = maskedPath(page.url());
    const nav = await navigateWithSignIn({ page, url: target, gate, sleep, trace, log, reason: "open-copilot-studio-screen" });
    if (!nav.ok) return { signIn: nav.signIn };
    const after = await settleAddress(page, { sleep });
    record(steps, { action: "open", label, ok: true, found: true, urlBefore: before, urlAfter: maskedPath(after) });
    return { url: after };
  };

  // 1. The environment: learn it from where the product sends the browser when it is not configured.
  if (!cs.envBase) {
    const opened = await go(envCfg.ok ? `${origin}/` : DEFAULT_START, "Copilot Studio");
    if (opened.signIn) return { signIn: opened.signIn };
    const learned = parseCopilotStudioAddress(opened.url);
    if (learned.envBase) cs.envBase = learned.envBase;
    else if (effectiveMode === "auto") {
      return failure("failed", "navigation-failed", "Copilot Studio did not open an environment. Check that you are signed in, or add your environment address in Capture settings.", { currentUrl: maskedPath(opened.url) });
    }
  }

  // 2. The agent, for an agent screen: its address, or its name from the Agents list.
  if (screen.scope === "agent" && !cs.agentBase) {
    const name = session.values.copilotStudioAgentName;
    if (name && cs.envBase) {
      const list = await go(`${cs.envBase}/agents`, "the list of agents");
      if (list.signIn) return { signIn: list.signIn };
      await waitUntilReady(page, { budgets: readinessBudgets(controlOptions.readiness), sleep, trace, shot: shot.filename });
      // The Agents list names the harness of each agent (its "Agent harness" column): an agent in another harness is not opened for this picture.
      const listed = harness ? await readAgentHarness(page, name) : null;
      trace?.event("harness-agent-row", { wanted: harness, found: listed });
      if (harness && listed && listed !== harness) {
        return failure("needs-you", "wrong-harness", `${wrongHarness(listed, harness)} ${chooseAgentFix(harness)}`, { currentUrl: maskedPath(page.url()), detail: { harness: { wanted: harness, wantedLabel: HARNESS_LABELS[harness], found: listed, foundLabel: HARNESS_LABELS[listed], via: "agent-harness-column" } } });
      }
      const links = await agentOpeners(page, name);
      const entry = { action: "open-agent", label: name.length > 60 ? `${name.slice(0, 57)}...` : name, found: links.length > 0, ok: false, urlBefore: maskedPath(page.url()), urlAfter: maskedPath(page.url()), tried: 0 };
      record(steps, entry);
      if (!links.length) {
        if (effectiveMode === "auto") return failure("failed", "agent-not-found", `No agent named “${name}” was found in this environment. Check the agent name in Capture settings; it must match exactly.`, { currentUrl: maskedPath(page.url()) });
      } else {
        entry.tried = 1;
        await links[0].locator.click({ timeout: 4000 }).catch((err) => {
          if (classifyBrowserError(err) === "browser-closed") throw new BrowserClosedError();
        });
        const landed = await settleAddress(page, { sleep });
        const parsed = parseCopilotStudioAddress(landed);
        entry.urlAfter = maskedPath(landed);
        if (parsed.agentBase) {
          cs.agentBase = parsed.agentBase;
          cs.agentSource = "name";
          entry.ok = true;
        } else if (effectiveMode === "auto") {
          return failure("failed", "agent-not-found", `Selecting “${name}” did not open an agent. Add the agent's address in Capture settings instead.`, { currentUrl: maskedPath(landed) });
        }
      }
    } else if (effectiveMode === "auto") {
      return failure("skipped", "no-agent", "No agent is open. Add the agent's address or name in Capture settings, then retake.", { needs: ["copilot-studio-agent"] });
    }
  }

  // 3. The screen itself.
  const wantsAgent = screen.scope === "agent";
  const base = wantsAgent ? cs.agentBase : cs.envBase;
  if (!base) {
    // Guided: the closest page there is. The person opens the rest.
    if (cs.envBase) await go(`${cs.envBase}/agents`, "the list of agents");
    return { ok: true, partial: true };
  }
  const target = `${base}/${screen.paths[0]}`;
  const opened = await go(target, screen.short);
  if (opened.signIn) return { signIn: opened.signIn };
  let landing = assessLanding(opened.url, { ...capture.expect, strict: effectiveMode === "auto" });
  if (landing.state === "mismatch" && wantsAgent && effectiveMode === "auto" && screen.id !== "overview") {
    // The address did not land there: use the product's own navigation, by exact name, inside the navigation.
    for (const label of screen.navLabels || [screen.short]) {
      const step = await openNavigationItem(page, label, { roles: ["link", "tab", "treeitem", "menuitem"], regions: ["nav"], sleep, trace, action: "navigate" });
      record(steps, step);
      if (!step.ok) continue;
      const landed = await settleAddress(page, { sleep });
      landing = assessLanding(landed, { ...capture.expect, strict: true });
      if (landing.state !== "mismatch") break;
    }
  }
  if (landing.state === "mismatch" && effectiveMode === "auto") {
    return failure("failed", "wrong-screen", `The browser ended on ${landing.page}, not ${landing.expected}. ${wantsAgent ? "Check the agent address in Capture settings, or use “Retake guided”." : "Use “Retake guided”."}`, { currentUrl: maskedPath(page.url()), landing });
  }
  const layout = wantsAgent && effectiveMode === "auto" ? await alignAgentLayout({ page, screen, sleep, trace, steps, readiness: controlOptions.readiness, shot: shot.filename }) : null;
  return { ok: true, landing, layout };
}

/** Open a screen that is an address of its own (admin centers, a SharePoint site, a project). */
export async function openAddress({ page, shot, env, gate, trace, log, sleep, steps }) {
  const route = shot.capture.route;
  const candidate = route.urlEnv ? env?.[route.urlEnv] : null;
  // The person's own address (a tenant's SharePoint site, a Foundry project) is used only when it is on a Microsoft product site for what it is for.
  const checked = candidate ? checkEnvAddress(route.urlEnv, candidate) : null;
  const override = checked?.ok && /^https:\/\/\S+$/.test(candidate) ? candidate : null;
  if (candidate && !override) {
    log?.(`  ${ignoredAddressMessage({ label: checked?.label, host: checked?.host })}`);
    trace?.event("address-ignored", { setting: route.urlEnv, host: checked?.host || "" });
  }
  const url = override || route.url;
  if (!url || !/^https:\/\//i.test(url)) return { ok: true, partial: true };
  const target = checkNavigationTarget(url);
  if (!target.ok) {
    trace?.event("navigation-blocked", { reason: "open-product-address", host: target.host, rule: target.reason, how: "asked" });
    return failure("failed", "address-blocked", blockedAddressMessage(target.host), {});
  }
  log?.(`  → Opening ${redactedAddress(url)}`);
  const before = maskedPath(page.url());
  const nav = await navigateWithSignIn({ page, url, gate, sleep, trace, log, reason: "open-product-address" });
  if (!nav.ok) return { signIn: nav.signIn };
  const landed = await settleAddress(page, { sleep, trace, log });
  record(steps, { action: "open", label: shot.capture.path?.[0] || "the page", ok: true, found: true, urlBefore: before, urlAfter: maskedPath(landed) });
  let expect = shot.capture.expect;
  if (override && expect) {
    // The expected host comes from the product table, never from the address that was used: a different address cannot change what counts as the right place.
    const product = targetEnvProduct(route.urlEnv) || String(shot.capture.product || shot.product || shot.authProfile || "");
    const { host: _planHost, ...rest } = expect;
    expect = { ...rest, product };
  }
  return { ok: true, landing: assessLanding(landed, expect ? { ...expect, strict: true } : null) };
}

/**
 * The recipe families judge their own screen. A family whose screen the computer can check (its landmarks) is accepted only when they show; one
 * whose screen it cannot check (a citation, a refusal) is always saved for a person to look at. Nothing here changes the page. The landmarks are
 * waited for (a page that draws after its address settles, a screen behind a skeleton), never decided on the first look, and a failed check is
 * never retried: the picture is taken and saved as "Needs review" with a plain reason.
 *
 * A Learn-only screen (`review: "learn"`, see learn-path.mjs) is accepted only when it was read in the real product and every label shows. Any other
 * Learn-only picture is saved for review with a note of what showed. A path that was followed by name and whose last label never showed is not
 * photographed at all (`fatal`): the page that happens to be open is not the screen the lab describes.
 * @returns {Promise<{code: string, message: string, fatal?: boolean}|null>} null when the screen is what the family expects (or it does not judge)
 */
export async function judgeFamilyScreen({ page, family, collect, sleep = sleepDefault, waitMs = 0, pollMs = 500 }) {
  if (!family || !family.review || family.review === "never") return null;
  if (family.review === "always") return { code: "recipe-review", message: PANELS[family.panel]?.note || "The computer cannot check this screen itself. Check the picture." };
  if (family.review === "learn") {
    const judged = await judgeLearnScreen({ page, family, collect, sleep, waitMs, pollMs });
    return judged.outcome === "accept" ? null : { code: judged.code, message: judged.message, ...(judged.outcome === "stop" ? { fatal: true } : {}) };
  }
  const landmarks = Array.isArray(family.landmarks) ? family.landmarks.filter(Boolean) : [];
  if (!landmarks.length) return null;
  // The names a screen is checked by must belong to that screen: a name that is on every page of the product (Home, Create, Apps, Solutions) proves nothing, so a screen whose only
  // names are those is never accepted by them. It is saved for review, with the reason said in words.
  if (family.review === "landmark") {
    const own = definingLabels(landmarks);
    if (!own.length) return { code: "landmarks-generic", message: `The only ${landmarks.length === 1 ? "name" : "names"} the computer could check this screen by (${landmarks.map((l) => `“${l}”`).join(", ")}) ${landmarks.length === 1 ? "is" : "are"} on every page of the product, so seeing ${landmarks.length === 1 ? "it" : "them"} proves nothing. Check that the picture shows the screen the lab describes.` };
  }
  let score = null;
  for (let waited = 0; ; waited += pollMs) {
    const visible = await Promise.resolve(collect(page)).catch(() => []);
    score = scoreLabels(landmarks, Array.isArray(visible) ? visible : []);
    if (score && score.matched >= score.expected) break;
    if (waited >= waitMs) break;
    await sleep(pollMs);
  }
  const all = Boolean(score) && score.matched >= score.expected;
  return all ? null : { code: "landmarks-missing", message: landmarkNote(score ? score.missing : landmarks) };
}

/**
 * Judge a Learn-only screen by the strict standard (screen-match.mjs): the screen the lab's step names must show ALL of its screen-defining names, and a
 * names-on-every-page label (Home, Create, Apps, ...) never counts. A deeper screen that still shows the start page is a mismatch.
 *   accept  every screen-defining name shows, and the screen was read in the real product (a start picture): the picture is kept as a match
 *   review  a partial match, or a screen that no list of names proves (a result): the picture is kept only for a person to look at
 *   stop    a mismatch: no picture is kept
 * @returns {Promise<{outcome: "accept"|"review"|"stop", code: string, message: string, match: object}>}
 */
export async function judgeLearnScreen({ page, family, collect, sleep = sleepDefault, waitMs = 0, pollMs = 500 }) {
  const learn = family.learn || {};
  const portalLabel = MAKER_PORTALS[learn.portal]?.label || "the product";
  const plan = { portal: { label: portalLabel }, screen: { id: learn.screen, label: learn.screenLabel || "the screen the lab names" }, verified: family.verified !== false && learn.verified !== false };
  // A plan from an older portal carries no expectation: its landmarks are the names to look for, and a screen other than the start page must not be the start page.
  const expectation = sanitizeExpectation(learn.expectation) || sanitizeExpectation({
    screen: { id: learn.screen || "path", label: learn.screenLabel || "the screen the lab names" },
    deep: learn.screen !== "home",
    start: learn.screen === "home",
    defining: Array.isArray(family.landmarks) ? family.landmarks : [],
    absent: learn.screen !== "home" ? ["Learning for every level"] : [],
    source: "step",
  });
  let judgement = null;
  for (let waited = 0; ; waited += pollMs) {
    const visible = await Promise.resolve(collect(page)).catch(() => []);
    judgement = judgeScreen(expectation, Array.isArray(visible) ? visible : []);
    if (judgement.verdict === "match" || waited >= waitMs) break;
    await sleep(pollMs);
  }
  const match = matchEvidence(expectation, judgement);
  if (judgement.verdict === "mismatch") {
    return { outcome: "stop", code: "learn-unmatched", match, message: `${explainJudgement(expectation, judgement)} So no picture was kept. Use “Retake guided”, or upload the picture.` };
  }
  if (judgement.verdict === "match" && plan.verified && learn.kind !== "result") return { outcome: "accept", code: "matched", message: match.text, match };
  const note = judgement.verdict === "match" ? learnNote(plan, { matched: judgement.matched, missing: [] }) : explainJudgement(expectation, judgement);
  return { outcome: "review", code: "recipe-review", message: note, match };
}

/**
 * Capture one shot from its `capture` descriptor.
 * @param {object} options
 * @param {object} options.page
 * @param {object} options.shot a plan shot with `capture`
 * @param {object} options.session `createCaptureSession()`: what the job knows (settings, the learned agent)
 * @param {"auto"|"guided"} options.effectiveMode how this shot is run now
 * @param {object} options.gate the sign-in gate for the product
 * @param {(bytes: Buffer, ext: string) => {ok: boolean, reason?: string, bytes?: number}} options.verifyBuffer
 */
export async function runCaptureShot({
  page,
  shot,
  session,
  effectiveMode = "auto",
  env = process.env,
  gate,
  assetsDir,
  screenshotsDir,
  hooks = null,
  trace = null,
  log = null,
  sleep = sleepDefault,
  readiness = {},
  guided = {},
  attempt = 1,
  verifyBuffer,
  stepTimeoutMs = 3000,
}) {
  const capture = shot.capture;
  // A lab's slot whose feature is not written for the lab's harness is never taken, and never taken in the other harness either.
  const gapMessage = harnessGapMessage(shot);
  if (gapMessage) {
    trace?.event("harness-gap", { shot: shot.filename });
    return { executedSteps: [], ...failure("needs-you", "harness-gap", gapMessage, { detail: { mode: effectiveMode, path: capture.path || [], screen: capture.screen?.label || null, harness: { gap: true, lab: shot.harnessGap?.lab || null } } }) };
  }
  const steps = [];
  const viewport = { width: Number(shot.viewport?.width || 1440), height: Number(shot.viewport?.height || 900) };
  await normalizeViewport(page, viewport, trace);
  const outputFile = path.resolve(assetsDir, shot.filename);
  const needsSignIn = (result) => failure("auth-required", "sign-in", result.error, { code: result.code, currentUrl: redactedAddress(typeof page.url === "function" ? page.url() : ""), executedSteps: steps });
  const done = (result) => ({ executedSteps: steps, ...result });
  const detail = { mode: effectiveMode, path: capture.path || [], screen: capture.screen?.label || null };
  // The harness the picture needs (Copilot Studio only): enforced before the screen is opened and proven before the picture is taken.
  const wanted = wantedHarness(shot);
  const harnessScope = wanted ? harnessScopeOf(shot) : null;
  if (wanted) detail.harness = { wanted, wantedLabel: HARNESS_LABELS[wanted] };
  trace?.event("shot-plan", { shot: shot.filename, mode: effectiveMode, classified: capture.mode, screen: capture.screen?.id || null, route: capture.route?.kind || null, attempt, harness: wanted });
  const autonomous = effectiveMode === "autonomous";
  const strict = effectiveMode === "auto" || autonomous;
  let setupRun = null;
  let lastCleanup = null;
  const stopSetup = async () => {
    lastCleanup = (await setupRun?.executor?.cleanup?.().catch(() => null)) ?? lastCleanup;
    return lastCleanup;
  };

  // A page the practice agent needs is reached by address, with the same sign-in check as every other page. From scratch, an address
  // opened a moment ago is not opened again (the real pages take many seconds to draw), and `reload` is the one deliberate way to do it.
  // Each harness is taken on its own host (Standard on the preview host, Microsoft Copilot on the default one), so an address is opened on the host the
  // harness needs; `exact` opens it as it is (the start of the switch is the default address) and `on` names another tab (the switch works on two tabs).
  const goTo = async (url, label, { reload = false, on = null, exact = false } = {}) => {
    const target = exact ? url : addressForHarness(url, wanted);
    const tab = on || page;
    log?.(`  → ${reload ? "Opening again" : "Opening"} ${redactedAddress(target)}`);
    const before = maskedPath(tab.url());
    const nav = await navigateWithSignIn({ page: tab, url: target, gate, sleep, trace, log, reason: "open-practice-screen", settleMs: session.autonomy?.scratch === true ? 45_000 : 0, reload });
    if (!nav.ok) return { signIn: nav.signIn };
    const after = await settleAddress(tab, { sleep });
    record(steps, { action: "open", label, ok: true, found: true, urlBefore: before, urlAfter: maskedPath(after) });
    return { url: after };
  };
  // The page in use can change: the click that switches to the classic experience opens a NEW TAB, and the rest of the picture is taken in that tab.
  const setPage = (next) => {
    if (next && next !== page) page = next;
  };

  if (gate.failed) return needsSignIn({ error: gate.failed.message, code: gate.failed.code });

  // 0a. The harness. A Standard (Classic) picture starts with the switch to the classic experience, which opens a new tab on the preview host that is followed
  // from here on; a Microsoft Copilot picture starts in the default experience (a classic tab from an earlier picture is closed). Neither is a guess from
  // whatever page the agent opens in: the landmarks prove it below.
  const stopForHarness = (result, { ownAgent = false } = {}) => {
    const cause = ["wrong-harness", "harness-unproven", "harness-switch-failed", "run-stopped"].includes(result.code) ? result.code : "wrong-harness";
    const fix = ownAgent && cause === "wrong-harness" ? ` ${chooseAgentFix(wanted)}` : "";
    trace?.event("shot-needs-you", { shot: shot.filename, cause, harness: wanted, found: result.found || null });
    return done(failure("needs-you", cause, `${result.message}${fix}`, { detail: { ...detail, harness: { ...detail.harness, found: result.found || null, foundLabel: result.found ? HARNESS_LABELS[result.found] : null, ...(result.recovered ? { recovered: true } : {}) } }, currentUrl: maskedPath(page.url()) }));
  };
  let reusedSwitch = false;
  if (wanted === STANDARD) {
    const switched = await ensureClassicExperience({ page, session, go: goTo, trace, log, sleep, readiness, deps: session.harnessDeps || null, setPage });
    if (switched.signIn) return needsSignIn(switched.signIn);
    reusedSwitch = switched.reused === true;
    if (!switched.ok) {
      // A person who sets the screen up (guided) is told what to do instead of being stopped: they switch themselves.
      if (effectiveMode === "guided") log?.(`  ${switched.error}`);
      else return stopForHarness({ code: switched.cause, message: switched.error });
    } else {
      setPage(switched.page);
      // The new tab is the page in use from here on: it is sized like every other page the pictures are taken in.
      await normalizeViewport(page, viewport, trace);
    }
  } else if (wanted === MICROSOFT_COPILOT) {
    const back = await ensureDefaultExperience({ page, session, go: goTo, trace, log, sleep, readiness, setPage });
    if (back.signIn) return needsSignIn(back.signIn);
    setPage(back.page);
  }

  // 0. Autonomous: a shot whose steps need a practice agent runs inside it (found or created), only when this job allows one.
  // Building from scratch goes further: every agent screen of the lab is shown on a practice agent the computer builds itself.
  let practiceInfo = null;
  let practiceError = "";
  let practiceCause = "";
  let routeSession = session;
  let scratchRun = null;
  const scratchJob = session.autonomy?.scratch === true && String(capture.product || shot.product || "copilot-studio") === "copilot-studio";
  if (scratchJob && (autonomous || effectiveMode === "guided")) {
    const prepared = await prepareScratchShot({ page, shot, session, go: goTo, trace, log, sleep, terms: session.terms, home: session.home, companion: session.companionVersion, readiness, guided: effectiveMode === "guided", harness: wanted });
    if (prepared.signIn) return needsSignIn(prepared.signIn);
    if (!prepared.ok) {
      trace?.event("scratch-stopped", { shot: shot.filename, cause: prepared.cause, blocker: prepared.blocker || "" });
      if (effectiveMode === "guided") log?.(`  ${prepared.error}`);
      else return done(failure("needs-you", prepared.cause, prepared.error, { detail: { ...detail, blocker: prepared.blocker || undefined, reason: prepared.reason || undefined }, currentUrl: maskedPath(page.url()), diagnostic: prepared.diagnostic ? { failedStep: { diagnostic: prepared.diagnostic } } : null }));
    } else if (!prepared.passthrough) {
      scratchRun = prepared;
      practiceInfo = { ...prepared.agent, ok: true };
      routeSession = { ...session, cs: { envBase: prepared.agent.envBase, agentBase: prepared.agent.agentBase, agentSource: "practice" } };
      detail.practice = { name: prepared.agent.name, reused: prepared.agent.reused === true, ...(wanted ? { harness: wanted } : {}) };
      detail.scratch = { stage: prepared.stage, layout: prepared.layout };
    }
  } else if (autonomous) {
    const prepared = await preparePractice({ page, shot, session, go: goTo, trace, log, sleep, terms: session.terms, home: session.home, companion: session.companionVersion, harness: wanted, readiness });
    if (prepared.signIn) return needsSignIn(prepared.signIn);
    practiceError = prepared.error;
    practiceCause = prepared.cause || "";
    if (practiceError) log?.(`  ${practiceError}`);
    if (prepared.info) {
      practiceInfo = prepared.info;
      routeSession = { ...session, cs: { envBase: prepared.info.envBase, agentBase: prepared.info.agentBase, agentSource: "practice" } };
      detail.practice = { name: prepared.info.name, reused: prepared.info.reused === true, ...(wanted ? { harness: wanted } : {}) };
    }
  }

  // 1. What this shot cannot do without. A shot that runs in the practice agent does not need the person's own agent.
  if (strict) {
    const needed = autonomous ? [...new Set([...(capture.needs || []), ...(capture.agentNeeds || [])])] : capture.needs;
    const missing = missingRequirements(needed, session.values).filter((id) => !(practiceInfo && id === "copilot-studio-agent"));
    // The agent is handed over from the creation step: when it is not there, the shot waits with a plain reason. It never goes to another agent, even one whose address is known.
    const handedOver = autonomous && !scratchJob && !practiceInfo && session.agentSource === "created" && String(capture.product || shot.product || "copilot-studio") === "copilot-studio" && needsAgent(shot);
    if (handedOver) {
      // The computer does not build Customer Conversation agents, and an agent that turned out to be in another harness is never used: those are plain reasons for a person, not a wait.
      if (wanted === CUSTOMER_CONVERSATION || ["wrong-harness", "harness-unproven", "harness-switch-failed"].includes(practiceCause)) {
        const cause = wanted === CUSTOMER_CONVERSATION ? "needs-you" : practiceCause;
        trace?.event("shot-needs-you", { shot: shot.filename, cause, harness: wanted });
        return done(failure("needs-you", cause, wanted === CUSTOMER_CONVERSATION ? CUSTOMER_AGENT_MESSAGE : practiceError, { detail }));
      }
      trace?.event("shot-skipped", { shot: shot.filename, cause: "agent-unavailable", needs: "copilot-studio-agent" });
      return done(failure("skipped", "agent-unavailable", waitingForAgent(practiceError), { needs: ["copilot-studio-agent"], detail }));
    }
    if (missing.length) {
      // Built from scratch, a screen the walkthrough does not put on the practice agent is not held back for the person's own agent: it is left, with a plain reason.
      if (scratchJob && !practiceInfo && missing.every((id) => id === "copilot-studio-agent")) {
        trace?.event("scratch-stopped", { shot: shot.filename, cause: "needs-you", blocker: "not-built" });
        return done(failure("needs-you", "needs-you", "This screen is about an agent but is not one the computer builds on the practice agent, so it was left. Use “Retake guided”, or upload the picture.", { detail }));
      }
      const cause = REQUIREMENTS[missing[0]]?.cause || "no-address";
      trace?.event("shot-skipped", { shot: shot.filename, cause, needs: missing.join(",") });
      return done(failure("skipped", cause, needMessage(missing), { needs: missing, detail }));
    }
  }

  // 2. Get to the screen. A from-scratch shot is already on the practice agent; its own steps open the screen and prove it by what the page shows.
  const controlOptions = { readiness };
  const openScreen = () => openCopilotStudio({ page, shot, session: routeSession, env, effectiveMode: strict ? "auto" : effectiveMode, gate, trace, log, sleep, steps, controlOptions, harness: wanted });
  let opened;
  if (scratchRun) opened = { ok: true, landing: null };
  else if (capture.route?.kind === "copilot-studio") opened = await openScreen();
  else if (capture.route?.kind === "url") opened = await openAddress({ page, shot, env, gate, trace, log, sleep, steps });
  else opened = { ok: true, partial: true };
  if (opened.signIn) return needsSignIn(opened.signIn);
  if (opened.status) return done({ ...opened, detail: { ...detail, ...(opened.detail || {}) } });
  detail.landing = opened.landing ? { state: opened.landing.state, page: opened.landing.page } : null;

  // 2b. The harness is proven as soon as the agent page is open, before any step touches it: a page in the wrong harness stops here. A page that
  // is in the wrong harness after the switch is made again once when this shot reused an earlier switch (the page fell back), and never fixed otherwise.
  let harnessProof = null;
  let harnessReached = null;
  const ownAgent = !scratchRun && !practiceInfo && harnessScope === "agent";
  if (wanted && scratchRun?.proof && scratchRun.proof.found === wanted) {
    const where = hostAndVia(page, session, wanted);
    harnessProof = { ok: true, found: wanted, landmarks: scratchRun.proof.landmarks, proof: harnessEvidence({ id: wanted, landmarks: scratchRun.proof.landmarks, switched: wanted === STANDARD && harnessState(session, page).switches > 0, wanted, host: where.host, via: where.via }) };
    log?.(`  ${provedLine(harnessProof.found, harnessProof.landmarks)}`);
  }
  if (wanted && strict && !scratchRun && !opened.partial && capture.route?.kind === "copilot-studio" && harnessScope === "agent") {
    const early = await proveWithRecovery({ page, session, wanted, scope: harnessScope, allowClicks: true, go: goTo, reopen: async () => {
      const again = await openScreen();
      return again.signIn ? { signIn: again.signIn } : { ok: !again.status };
    }, reusedSwitch, trace, log, sleep, readiness, deps: session.harnessDeps || null, setPage });
    if (early.signIn) return needsSignIn(early.signIn);
    if (!early.ok) return stopForHarness(early, { ownAgent });
    harnessProof = early;
    log?.(`  ${provedLine(early.found, early.landmarks)}`);
  }

  // 3a. Autonomous: put the screen into the state the shot needs (open a dialog, ask the test pane, select a tab).
  if (autonomous) {
    setupRun = await runShotSetup({ page, shot, session, practiceInfo, practiceError, scratch: scratchRun, trace, log, sleep, terms: session.terms, home: session.home, companion: session.companionVersion, readiness });
    detail.setup = setupRun.setup;
    for (const step of setupRun.setup.steps || []) record(steps, { action: step.action, label: step.note || step.id, found: step.status !== "skipped", ok: step.status === "ok", note: step.why || step.strategy || "" });
    if (!setupRun.ok) {
      await stopSetup();
      trace?.event("shot-needs-you", { shot: shot.filename, cause: setupRun.cause, step: setupRun.setup.failedStep?.id || "", layout: opened.layout?.classicOnly ? "newer" : null });
      // The same recipe is tried again for another shot at most once more in this job: a changed screen costs two tries, never a loop.
      if (scratchRun?.family) trace?.event("recipe-failed", { shot: shot.filename, family: scratchRun.family.id, count: noteRecipeFailure(session, scratchRun.family.key) });
      const layoutHint = opened.layout?.classicOnly ? (wanted ? `This agent is in the ${HARNESS_LABELS[wanted]}, which has no separate ${COPILOT_STUDIO_SCREENS[capture.route.screen].short} page. ` : `This agent uses the newer Copilot Studio layout, which has no separate ${COPILOT_STUDIO_SCREENS[capture.route.screen].short} page. `) : "";
      return done(failure("needs-you", setupRun.cause, `${layoutHint}${setupRun.error}`, { detail, currentUrl: maskedPath(page.url()), diagnostic: setupRun.setup.failedStep ? setupRun.setup : null }));
    }
    detail.landing = detail.landing || null;
    // A recipe family judges its own screen before the picture counts (see judgeFamilyScreen).
    const automation = scratchRun ? null : resolveAutomation(shot);
    const family = scratchRun?.family || (automation?.state === "automatic" && automation.via === "family" ? { id: automation.family, verified: automation.verified, review: automation.review, landmarks: automation.landmarks, panel: automation.panel, ...(automation.learn ? { learn: automation.learn } : {}) } : null);
    // A family's labels are waited for before the screen is judged: a single page app draws them after the address settles. A Learn-only screen is waited for longer, because the page behind it is the product's own start page.
    const collectLabelsFor = (p) => (hooks?.collectLabels ? hooks.collectLabels(p) : collectVisibleLabels(p, {}));
    let review;
    if (family?.review === "learn") {
      // A Learn-only screen: the page is waited for (it is a single page app that draws its names late), and the names that matched travel with the picture.
      const judged = await judgeLearnScreen({ page, family, collect: collectLabelsFor, sleep, waitMs: readiness.maxMs ?? 20_000 });
      detail.match = judged.match;
      review = judged.outcome === "accept" ? null : { code: judged.code, message: judged.message, ...(judged.outcome === "stop" ? { fatal: true } : {}) };
    } else {
      review = await judgeFamilyScreen({ page, family, collect: collectLabelsFor, sleep, waitMs: family?.review === "landmark" ? Math.min(readiness.maxMs ?? 10_000, 10_000) : 0 });
    }
    if (review?.fatal) {
      await stopSetup();
      trace?.event("learn-unmatched", { shot: shot.filename, screen: family.learn?.screen || null });
      return done(failure("needs-you", "wrong-screen", review.message, { detail: { ...detail, family: { id: family.id, verified: family.verified !== false, review: review.code } }, currentUrl: maskedPath(page.url()) }));
    }
    if (family) detail.family = { id: family.id, verified: family.verified !== false, ...(review ? { review: review.code } : {}) };
    if (review) {
      detail.setup = { ...(detail.setup || {}), review };
      trace?.event("recipe-review", { shot: shot.filename, family: family.id, code: review.code });
    }
    if (family && scratchRun?.family && review?.code === "landmarks-missing") noteRecipeFailure(session, family.key);
  }

  // 3b. Bring the labels the lab points at into view (read-only: a tab, a navigation item).
  if (effectiveMode === "auto") {
    for (const step of capture.reveal || []) {
      const collect = async (p) => (hooks?.collectLabels ? hooks.collectLabels(p) : collectVisibleLabels(p, {}));
      const result = await revealLabel(page, step.label, { required: step.required, collect, sleep, trace, stepTimeoutMs });
      record(steps, result);
      if (!result.ok && step.required) {
        return done(failure("failed", "control-not-found", `Could not find “${step.label}” ${capture.screen?.label ? `on ${capture.screen.label}` : "on the page"}. Use “Retake guided” and open it yourself.`, { currentUrl: maskedPath(page.url()), detail }));
      }
    }
  }

  // 3c. A screen that has no page in the newer agent layout would be a picture of the Build tab. Say so instead of passing it off as the screen.
  if (strict && opened.layout?.classicOnly) {
    const changedScreen = autonomous ? (setupRun?.setup?.steps || []).some((s) => s.status === "ok") : (capture.reveal || []).some((r) => steps.some((s) => s.action === "reveal" && s.ok && s.tried > 0 && s.label === r.label));
    if (!changedScreen) {
      await stopSetup();
      trace?.event("shot-wrong-layout", { shot: shot.filename, screen: capture.screen?.id || null });
      return done(failure("failed", "wrong-screen", newerLayoutMessage(COPILOT_STUDIO_SCREENS[capture.route.screen], wanted), { currentUrl: maskedPath(page.url()), detail }));
    }
  }

  // 4. Guided: the person sets the screen up and captures it. With "Show me once" the computer also learns the steps.
  if (effectiveMode === "guided") {
    const recording = Boolean(session.record);
    const harnessLine = wanted ? [`This picture needs the ${HARNESS_LABELS[wanted]}. ${harnessPlan(wanted).switchStep}`] : [];
    const config = {
      title: shot.moduleTitle ? `${String(shot.moduleTitle).slice(0, 60)}: ${shot.filename}` : `Set up ${shot.filename}`,
      lines: recording ? [...harnessLine, "Show me once: set the screen up the way you normally would.", "The computer records your clicks, never what you type, so it can do this itself next time.", "Then press Capture this screen."] : [...harnessLine, ...(capture.guide || [])],
    };
    let recorder = null;
    if (recording) recorder = await startRecorder(page, { product: capture.product || shot.product || "", log, sleep, practiceAgentId: session.scratch?.agent?.botId || null }).catch((err) => {
      log?.(`  Recording could not start: ${briefError(err)}`);
      return null;
    });
    log?.(`  Waiting for you in the browser window: set up the screen, then press Capture this screen (${shot.filename}).`);
    // A hook for tests and automation: something that plays the person while the toolbar is shown.
    if (typeof guided.onWaiting === "function") void Promise.resolve(guided.onWaiting({ shot, config, page })).catch(() => {});
    const action = await waitForGuidedAction(page, { config, timeoutMs: guided.timeoutMs ?? 120_000, shouldStop: guided.shouldStop, sleep: guided.sleep || sleep });
    trace?.event("guided-result", { shot: shot.filename, action });
    if (recorder) {
      const recorded = await recorder.stop().catch(() => ({ steps: [], skipped: [] }));
      if (action === "capture") detail.recorded = await saveRecording({ shot, session, recorded, log, trace });
    }
    if (action === "closed") throw new BrowserClosedError();
    if (action === "skip") return done(failure("skipped", "skipped-by-you", "You skipped this screen.", { detail }));
    if (action === "stop") return done(failure("paused", "stopped", "You stopped the capture.", { detail, stopJob: true }));
    if (action === "timeout") return done(failure("needs-you", "needs-you", "Nobody pressed Capture this screen in time, so this screen is waiting for you. Use “Retake guided” when you are at the computer.", { detail, timedOut: true }));
    if (action === "cancelled") return done(failure("cancelled", "stopped", "The job was canceled.", { detail }));
    detail.landing = { ...assessLanding(typeof page.url === "function" ? page.url() : "", { ...capture.expect, strict: false }) };
    try {
      await removeGuidedToolbar(page);
    } catch (err) {
      return done(failure("failed", "unknown", briefError(err), { detail }));
    }
  }

  // 5. Ready, then the picture.
  try {
  const stillSignedIn = await gate.ensureSignedIn(page, { phase: "screenshot" });
  if (!stillSignedIn.ok) return needsSignIn(stillSignedIn);
  // A quiet screen: no blinking caret, no hover tooltip, and nothing half-loaded.
  if (autonomous) await setupRun?.executor?.prepareForCapture({ keepPointer: (setupRun.setup.steps || []).at(-1)?.action === "hover" });
  await waitUntilReady(page, { budgets: readinessBudgets(readiness, attempt), sleep, trace, shot: shot.filename, attempt });
  // The product's own public page (a Sign in button at the top and no account anywhere) is not the product: stop here, so the
  // job pauses with a plain reason instead of a picture of a marketing page.
  const signals = await readPageSignals(page);
  if (signals?.signedOut) {
    trace?.event("signed-out-page", { shot: shot.filename, product: capture.product || shot.product || null });
    return needsSignIn({ error: `You are not signed in to ${capture.path?.[0] || "the product"}. The page offers a Sign in button and shows no account.`, code: "signed-out-page" });
  }

  // The harness gate, right before the pixels: the landmarks are read once more (a picture is never taken on an assumption), the harness that was
  // PROVEN is what the picture carries, and a page in another harness is never saved as a picture of this one. A person who set the screen up
  // (guided) is not clicked for: the landmarks are only read, and a page that cannot be read leaves the picture without a harness stamp.
  if (wanted) {
    const guidedRun = effectiveMode === "guided";
    // A screen built on the practice agent is an agent page whatever the plan calls its screen (the plan may name Home for a dialog the agent shows).
    const final = await proveHarness({ page, session, wanted, scope: scratchRun ? "agent" : harnessScope, allowClicks: !guidedRun, switched: wanted === STANDARD && harnessState(session, page).switches > 0, sleep, trace, log, deps: session.harnessDeps || null });
    if (final.ok && final.reached) {
      // A screen outside the agent (Home, the Agents list) shows nothing that proves a harness. It was taken on the host that matches the harness, and that host
      // and how the page was reached travel with the picture; the portal accepts that host proof for such a screen (see harnessHostProof) and sends any other picture of it to review.
      harnessReached = sanitizeHarnessReached(final.reached);
      const hostProof = harnessHostProof({ wanted, reached: harnessReached, finalUrl: typeof page.url === "function" ? page.url() : "" });
      log?.(`  This screen is outside the agent, so what it shows cannot prove the harness. It was taken on ${final.reached.host} (the ${HARNESS_LABELS[wanted]} experience, reached by ${final.reached.via === "click-path" ? "the click path" : final.reached.via === "preview-address" ? "the preview address" : "the default address"}) ${hostProof ? "and the host of that experience is the proof." : "and is saved for review."}`);
    } else if (final.ok) {
      if (!harnessProof || harnessProof.found !== final.found) log?.(`  ${provedLine(final.found, final.landmarks)}`);
      harnessProof = final;
    } else if (final.code === "wrong-harness") {
      return stopForHarness(final, { ownAgent });
    } else if (harnessProof) {
      trace?.event("harness-proof-kept", { shot: shot.filename, harness: harnessProof.found });
    } else if (guidedRun) {
      detail.harness = { ...detail.harness, proven: null, reason: final.message };
      log?.(`  ${final.message} The picture is saved without a harness recorded, so the portal sends it to review.`);
    } else {
      return stopForHarness(final, { ownAgent });
    }
    if (typeof page.evaluate === "function") await page.evaluate(() => { const active = document.activeElement; if (active && active !== document.body && typeof active.blur === "function") active.blur(); }).catch(() => {});
    // One plain line before the picture: the harness, the host, the agent, and what proves it.
    log?.(`  ${takingLine({ wanted, address: typeof page.url === "function" ? page.url() : "", agentName: practiceInfo?.name || "", landmarks: harnessProof?.landmarks || [], outsideAgent: Boolean(harnessReached) })}`);
  }

  let callouts = null;
  if (Array.isArray(shot.callouts) && shot.callouts.length && typeof page.getByText === "function") {
    callouts = await resolveCallouts(page, shot.callouts, viewport).catch(() => null);
    if (callouts && screenshotsDir) {
      fs.mkdirSync(screenshotsDir, { recursive: true });
      fs.writeFileSync(path.join(screenshotsDir, sidecarName(shot.filename)), `${JSON.stringify(buildSidecar(shot.filename, viewport, callouts), null, 2)}\n`);
    }
  }
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  if (typeof hooks?.beforeScreenshot === "function") await hooks.beforeScreenshot({ page, shot, viewport, callouts });
  let raw;
  try {
    raw = await page.screenshot({ path: outputFile, fullPage: false });
  } finally {
    if (typeof hooks?.afterScreenshot === "function") await Promise.resolve(hooks.afterScreenshot({ page, shot })).catch(() => {});
  }
  const check = verifyBuffer(Buffer.isBuffer(raw) ? raw : fs.readFileSync(outputFile), path.extname(outputFile));
  if (!check.ok) return done(failure("failed", "blank-page", check.reason, { detail }));
  if (Buffer.isBuffer(raw) && !fs.existsSync(outputFile)) fs.writeFileSync(outputFile, raw);
  record(steps, { action: "screenshot", ok: true, found: true, urlBefore: maskedPath(page.url()), urlAfter: maskedPath(page.url()) });

  const finalUrl = typeof page.url === "function" ? page.url() : null;
  detail.finalPage = finalUrl ? describePage(finalUrl) : null;
  if (wanted) {
    detail.harness = { ...detail.harness, proven: harnessProof?.found || null, provenLabel: harnessProof?.found ? HARNESS_LABELS[harnessProof.found] : null, landmarks: harnessProof?.landmarks || [], switched: harnessProof?.proof?.switched === true, ...(harnessReached ? { reached: { host: harnessReached.host, via: harnessReached.via }, notProvenByContent: true } : {}) };
    trace?.event("harness-stamp", { shot: shot.filename, wanted, proven: harnessProof?.found || null, reachedHost: harnessReached?.host || null });
  }
  return {
    status: "captured",
    bytes: check.bytes,
    outputPath: shot.outputPath,
    filePath: outputFile,
    capturedAt: new Date().toISOString(),
    finalUrl,
    callouts,
    executedSteps: steps,
    detail,
    // What the page was PROVEN to be in: never the harness the shot asked for.
    harness: harnessProof?.proof || null,
    // A screen outside the agent: the host it was taken on and how the page was reached. Not a proof.
    harnessReached: harnessReached ? { ...harnessReached } : null,
  };
  } finally {
    // What the steps opened is closed again, so the next screen starts clean. Something that will not close does not stop the run here: the next picture's start closes it
    // again and, when it still stays, opens the practice agent's page once more on purpose (scratch.mjs, clearLeftovers). Only a dialog that stays after that stops the run.
    const cleaned = await stopSetup();
    if (scratchRun?.family && cleaned && cleaned.left > 0 && session.scratch) {
      trace?.event("dialog-left-open", { shot: shot.filename, family: scratchRun.family.id, left: cleaned.left, tried: cleaned.tried || [], overlays: (cleaned.overlays || []).map(overlayLine), recovery: "next-shot" });
    }
  }
}
