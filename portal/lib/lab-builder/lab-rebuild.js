/**
 * Bulk rebuild of generated labs (the library behind tools/lab-builder/rebuild-labs.mjs).
 *
 * Labs on disk were built by whatever generator was current that day, so the lab gate flags the ones built before a fix. A rebuild
 * writes the lab again from the choices recorded in its manifest. This file decides which labs are flagged, rebuilds them one at a
 * time into a work folder (phase A, which never touches the labs folder), checks every result against the old lab, and only then
 * swaps the accepted labs in (phase B, see lab-rebuild-swap.js). A lab that cannot be rebuilt, or whose rebuild is worse in any way
 * that matters, is left exactly as it was and reported.
 *
 * Nothing here calls a portal route: the routes are rate limited and need a signed-in person, and this runs on one computer against
 * its own folder. It builds the same way server.js does (generateLab with the choices from selectionsFromManifest) and never starts
 * the screenshot companion.
 */

import fs from "node:fs";
import path from "node:path";

import { readJsonOr, writeFileAtomic, writeJsonAtomic } from "../concurrency/atomic-file.js";
import { findProfile, resolveLabBrand } from "../branding-profiles.js";
import { effectiveDeckTheme } from "./deck-theme.js";
import { generateLab } from "./generator.js";
import { learnLookupsEnabled } from "./learn-switch.js";
import { learnThrottleCount } from "./learn-mcp.js";
import { LEARN_HOSTS, createLinkChecker } from "./linkcheck.js";
import { selectionsFromManifest } from "./generated-labs.js";
import { GATE_VERSION, scanLabDirectory } from "./lab-gate.js";
import { refreshGeneratedLabOutputs, readLabConfirmations, readLabVerification, recordLabShotCaptured, writeLabConfirmation, writeLabVerificationRecord } from "./lab-screenshots.js";
import { capturedImage } from "./captured.js";
import { planLab } from "./planner.js";
import { swapLabIn, recoverInterruptedSwaps, treeStats, TEMP_PREFIX } from "./lab-rebuild-swap.js";

const LAB_ID = /^[a-z0-9-]{1,100}$/i;
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/i;
export const STATE_FILE = "rebuild-state.json";
export const REBUILD_VERSION = 1;

/**
 * The gate rules a rebuild with the current generator fixes. A lab is flagged when it has any gap, or any finding with one of
 * these codes. The reason each one is here is the text next to it.
 */
export const REBUILD_FIXES = Object.freeze({
  "shared-agent-name": "The current build gives every learner a marker to add to the names they create, and a cleanup table, so learners do not collide.",
  "wait-not-flagged": "The current build puts a heads-up line before every step that waits (provisioning, indexing, publishing).",
  "stale-build": "The age of a lab is counted from its build, so a rebuild starts the count again.",
  "harness-quote-mismatch": "The current build keeps the other harness's articles out of a Standard module's sources.",
  "wrong-source-link": "The current build keeps developer pages out of a maker module's sources.",
  "scenario-source-mismatch": "The current build writes scenario data and sample files that match each module's own sources.",
  "question-unanswerable": "The current build adds a knowledge canary file and sample data so every sample question can be answered.",
  "credits-not-mentioned": "The current build states Copilot Credits in the Prerequisites of a Microsoft Copilot harness lab.",
  "trial-publish-claim": "The current build no longer says a free trial is enough to publish.",
  "connector-id": "The current build shows a connector by its display name, never its internal name.",
  "run-on-substeps": "The current build writes each sub-step on its own line.",
});

/** The blockers that mean Microsoft Learn had a bad moment (not that a module has no usable page). A rebuild waits and tries again. */
const TRANSIENT_BLOCKERS = new Set(["learn-mcp-unavailable", "steps-fetch-failed"]);

/** Rules a rebuild cannot fix. They never flag a lab by themselves (a gap still does). */
export const NEVER_FLAGS = Object.freeze({
  "not-rehearsed": "Only a person's rehearsal on a real screen clears it.",
  "catalog-steps-share": "A note: some modules use curated steps by nature.",
});

// ── Reading labs ─────────────────────────────────────────────────────────────

/** The ids of the finished labs in a folder: a real folder with an index.md and a manifest.json and no build marker. */
export function listLabIds(root) {
  const rootAbs = path.resolve(root);
  return fs
    .readdirSync(rootAbs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && LAB_ID.test(entry.name))
    .map((entry) => entry.name)
    .filter((id) => {
      const dir = path.join(rootAbs, id);
      return fs.existsSync(path.join(dir, "manifest.json")) && fs.existsSync(path.join(dir, "index.md")) && !fs.existsSync(path.join(dir, ".building"));
    })
    .sort();
}

function readManifest(labDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(labDir, "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * What the lab gate says about a lab, in the compact form this tool compares. The grade and the rules come from a gate that sees
 * only the lab's own pictures (an empty shared library), so the answer does not depend on whose computer runs it. The picture
 * counts also come from the shared library the portal uses (`shown`), because that is what the owner sees.
 */
export function inspectLab(labDir, { now, withLibrary = true } = {}) {
  const scan = (capturedDir) => scanLabDirectory(labDir, { ...(capturedDir === undefined ? {} : { capturedDir }), ...(now ? { now } : {}) });
  const rulesOf = (result) => {
    const rules = {};
    for (const finding of result.findings) {
      const rule = (rules[finding.code] ||= { severity: finding.severity, count: 0 });
      rule.count += finding.count || 1;
    }
    return rules;
  };
  const own = scan([]);
  const shown = withLibrary ? scan(undefined) : own;
  return {
    grade: own.grade,
    gaps: own.totals.gaps,
    polish: own.totals.polish,
    notes: own.totals.notes,
    modules: own.totals.modules,
    quizQuestions: own.totals.quizQuestions,
    rules: rulesOf(own),
    // The same lab as the portal shows it, with the shared picture library: a picture copied from the library is proven to be of the
    // right harness only there, so the comparison between an old and a rebuilt lab uses this view.
    rulesShown: rulesOf(shown),
    gapsShown: shown.totals.gaps,
    pictures: {
      total: own.totals.pictures,
      own: own.totals.pictures - own.totals.pendingPictures,
      shown: shown.totals.pictures - shown.totals.pendingPictures,
      pending: shown.totals.pendingPictures,
    },
  };
}

/** Why a lab is flagged: its gap rules first, then the rules a rebuild fixes. Empty means it is not flagged. */
export function flagReasons(inspected) {
  const gaps = Object.entries(inspected.rules).filter(([, rule]) => rule.severity === "gap").map(([code]) => code);
  const fixable = Object.keys(inspected.rules).filter((code) => REBUILD_FIXES[code] && !gaps.includes(code));
  return [...gaps, ...fixable].sort();
}

// ── The request ──────────────────────────────────────────────────────────────

/**
 * The generate request the wizard sends for a set of saved selections (lbRequest in public/lab-builder-wizard.js): the saved
 * `customTitle` goes out as `title`, and a field is left out when it was never chosen. A rebuild must send what a person pressing
 * "Edit selections" and then "Build" would send.
 */
export function requestFromSelections(selections) {
  const s = selections;
  return {
    ...(s.industry ? { industry: s.industry } : {}),
    roles: s.roles,
    products: s.products,
    ...(s.level ? { level: s.level } : {}),
    features: s.features,
    excluded: s.excluded,
    ...(s.excludedSubtopics?.length ? { excludedSubtopics: s.excludedSubtopics } : {}),
    ...(s.moduleOrder?.length ? { moduleOrder: s.moduleOrder } : {}),
    includeCore: false,
    ...(s.targetMinutes ? { targetMinutes: s.targetMinutes } : {}),
    ...(s.customTitle ? { title: s.customTitle } : {}),
    ...(s.agentName ? { agentName: s.agentName } : {}),
    ...(s.sharepointSiteName ? { sharepointSiteName: s.sharepointSiteName } : {}),
    ...(s.sharepointSiteUrl ? { sharepointSiteUrl: s.sharepointSiteUrl } : {}),
    useLearnMcp: s.useLearnMcp,
    useLlm: s.useLlm,
    includeKnowledgeCheck: s.includeKnowledgeCheck,
    ...(s.ai ? { ai: s.ai } : {}),
    ...(s.deckTheme && s.deckTheme !== "auto" ? { deckTheme: s.deckTheme } : {}),
    ...(s.harnessMode === "both"
      ? { harnessMode: "both", harnesses: s.harnesses }
      : s.harness
        ? { harness: s.harness, ...(s.differencesFor ? { differencesFor: s.differencesFor } : {}) }
        : {}),
  };
}

/**
 * Everything needed to rebuild one lab from its manifest, or the reason it cannot be: `{request, useLearnMcp, notes}` or `{error}`.
 * The lab keeps its title: when the generator would now title the same choices differently, the old title is sent as a custom title.
 *
 * @param {object} manifest the old lab's manifest
 * @param {{learn?: "on"|"off"}} [options]
 */
export function prepareRebuild(manifest, { learn = "on" } = {}) {
  const selections = selectionsFromManifest(manifest);
  if (!selections) return { error: "The manifest does not record the choices the lab was built from, so it cannot be rebuilt here." };
  const notes = [];
  // Lookups are always on. "off" exists for the library's own tests, and the operator's LAB_BUILDER_LEARN=off (an offline trial) wins.
  const useLearnMcp = learn !== "off" && learnLookupsEnabled();
  const request = requestFromSelections({ ...selections, useLearnMcp });

  if (request.deckTheme) {
    try {
      const check = effectiveDeckTheme(request.deckTheme, resolveLabBrand(manifest));
      request.deckTheme = check.theme;
      if (check.message) notes.push(check.message);
    } catch (err) {
      return { error: `The PowerPoint theme recorded for the lab cannot be used: ${err.message}` };
    }
  }

  const customization = manifest.customization && typeof manifest.customization === "object" ? manifest.customization : null;
  if (customization?.profileId && !findProfile(customization.profileId)) {
    notes.push("The brand profile this lab used no longer exists. The lab keeps the copy of it saved inside the lab.");
  }

  let planned;
  try {
    planned = planLab({ ...request });
  } catch (err) {
    if (/Unknown feature id/i.test(err.message)) {
      return { error: `${err.message} The lab names a topic the catalog no longer has. Open the lab in the portal, choose Edit selections, pick a replacement topic, and build it there.` };
    }
    return { error: err.message };
  }
  const oldTitle = typeof manifest.title === "string" ? manifest.title.trim() : "";
  if (oldTitle && planned.title !== oldTitle) {
    request.title = oldTitle;
    notes.push(`The lab keeps its title; the generator would now title these choices "${planned.title}".`);
  }
  return { request, useLearnMcp, selections, notes };
}

// ── Pictures ─────────────────────────────────────────────────────────────────

function assetNamesIn(markdown) {
  return new Set([...String(markdown).matchAll(/assets\/([A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp))/gi)].map((m) => m[1]));
}

/**
 * Carry the old lab's own real pictures into the rebuilt lab where the rebuilt lab uses the same picture name and has only the
 * placeholder there. The picture file, its saved check, its confirmation and its callouts move together. A picture the new lab
 * already holds its own version of is left alone, and a picture the new lab no longer uses stays in the old lab's folder (which is
 * kept whole).
 *
 * @returns {{carried: string[], skipped: {name: string, why: string}[]}}
 */
export function carryPictures({ oldDir, newDir, labId, now = () => new Date() }) {
  const oldAssets = path.join(oldDir, "assets");
  const newAssets = path.join(newDir, "assets");
  const result = { carried: [], skipped: [] };
  let names = [];
  try {
    names = fs.readdirSync(oldAssets).filter((name) => ASSET_NAME.test(name));
  } catch {
    return result;
  }
  const used = assetNamesIn(fs.readFileSync(path.join(newDir, "index.md"), "utf8"));
  const records = readLabVerification(oldDir);
  const confirmations = readLabConfirmations(oldDir);
  for (const name of names) {
    if (!capturedImage(oldAssets, name)) continue;
    if (capturedImage(newAssets, name)) continue;
    if (!used.has(name)) {
      result.skipped.push({ name, why: "the rebuilt lab does not use this picture name" });
      continue;
    }
    const bytes = fs.readFileSync(path.join(oldAssets, name));
    writeFileAtomic(path.join(newAssets, name), bytes);
    const sidecar = `${name.replace(/\.[^.]+$/, "")}.callouts.json`;
    const sidecarFile = path.join(oldDir, "screenshots", sidecar);
    if (fs.existsSync(sidecarFile)) writeFileAtomic(path.join(newDir, "screenshots", sidecar), fs.readFileSync(sidecarFile));
    if (records[name]) writeLabVerificationRecord(newDir, name, records[name]);
    if (confirmations[name]) writeLabConfirmation(newDir, name, confirmations[name]);
    recordLabShotCaptured(newDir, { labId, filename: name, source: records[name]?.source || "carried", capturedAt: records[name]?.acceptedAt || now().toISOString() });
    result.carried.push(name);
  }
  return result;
}

// ── Deciding whether a rebuilt lab is better ─────────────────────────────────

const subsequence = (small, big) => {
  let at = 0;
  for (const item of big) if (item === small[at]) at += 1;
  return at === small.length;
};

const sumChecks = (checks, key, field) => Number(checks?.[key]?.[field] || 0);

/**
 * Whether the rebuilt lab may replace the old one. Pure: it compares what was measured.
 *
 * Rejected when the rebuilt lab still has a gap, shows a finding rule the old lab did not have (a note or not-rehearsed does not
 * count), changes the module list other than by dropping modules, shows fewer real pictures, changes the brand profile or title, or
 * is worse on the office, deck or document checks. The office, deck and document checks are compared with the old lab, so a problem
 * both labs share does not block anything.
 *
 * @returns {{accepted: boolean, reasons: string[], differences: string[]}}
 */
export function evaluateRebuild({ before, after, oldModuleIds = [], newModuleIds = [], oldTitle, newTitle, oldProfileId = null, newProfileId = null, checksBefore = null, checksAfter = null, oldManifest = null, newManifest = null, requireLearn = false }) {
  const reasons = [];
  const differences = [];
  const afterRules = after.rulesShown || after.rules;
  const beforeRules = before.rulesShown || before.rules;

  const afterGaps = Math.max(after.gaps, after.gapsShown ?? 0);
  if (afterGaps > 0) {
    const codes = Object.entries(afterRules).filter(([, rule]) => rule.severity === "gap").map(([code]) => code);
    reasons.push(`The rebuilt lab still has ${afterGaps} gap finding(s): ${[...new Set([...codes, ...Object.entries(after.rules).filter(([, rule]) => rule.severity === "gap").map(([code]) => code)])].join(", ")}.`);
  }

  // The generator copies the shared library's picture for every slot into a new lab, and a copied picture whose slot needs a harness has no
  // harness recorded when the library holds it under its plain name (from before harnesses were recorded). So every lab the current
  // generator builds has this finding for such a picture, whereas a lab built earlier showed the library's picture without owning it. The
  // finding is allowed for as many pictures as the rebuilt lab newly holds or shows, and reported.
  const newlyHeld = Math.max(0, after.pictures.shown - before.pictures.shown, after.pictures.own - before.pictures.own);
  const allowedFresh = (code) => code === "harness-not-recorded" && (afterRules[code]?.count || 0) <= newlyHeld;
  const freshRules = Object.entries(afterRules)
    .filter(([code, rule]) => rule.severity !== "note" && !beforeRules[code] && code !== "not-rehearsed")
    .map(([code]) => code);
  const fresh = freshRules.filter((code) => !allowedFresh(code));
  if (freshRules.some(allowedFresh)) {
    differences.push(`${afterRules["harness-not-recorded"].count} picture(s) copied from the shared library have no harness recorded. Confirm them in the Screenshot Center.`);
  }
  if (fresh.length) reasons.push(`The rebuilt lab has finding rule(s) the old lab did not have: ${fresh.join(", ")}.`);

  if (oldModuleIds.join("\n") !== newModuleIds.join("\n")) {
    const dropped = oldModuleIds.filter((id) => !newModuleIds.includes(id));
    if (newModuleIds.length < oldModuleIds.length && subsequence(newModuleIds, oldModuleIds)) {
      differences.push(`The generator dropped ${dropped.length} module(s): ${dropped.join(", ")}.`);
    } else {
      reasons.push(`The module list changed (old ${oldModuleIds.length}, new ${newModuleIds.length}) other than by dropping modules.`);
    }
  }
  if (after.quizQuestions < before.quizQuestions) differences.push(`The rebuilt lab has ${before.quizQuestions - after.quizQuestions} fewer quiz question(s).`);

  if (after.pictures.shown < before.pictures.shown) reasons.push(`The rebuilt lab shows fewer real pictures (${after.pictures.shown} instead of ${before.pictures.shown}).`);
  else if (after.pictures.own < before.pictures.own) reasons.push(`The rebuilt lab holds fewer of its own real pictures (${after.pictures.own} instead of ${before.pictures.own}).`);

  if ((oldProfileId || null) !== (newProfileId || null)) reasons.push("The brand profile of the lab changed.");
  if (oldTitle !== newTitle) reasons.push(`The title changed from "${oldTitle}" to "${newTitle}".`);

  // A rebuild that must use Microsoft Learn is accepted only if it did, read at least as many modules from a live page as the old lab,
  // and kept the lab's deck theme, agent name, harness and level.
  if (requireLearn) {
    const was = learnReading(oldManifest);
    const now = learnReading(newManifest);
    if (!now.on) reasons.push("The rebuilt lab was not built with Microsoft Learn lookups on, or its manifest does not say so.");
    // A module whose page is conceptual keeps verified curated steps (checked against the page that build confirmed live), which is as good as
    // steps read from it, and better than steps an older reader pieced together from two procedures; it counts here.
    if (now.checkedAgainstLearn < was.checkedAgainstLearn) reasons.push(`Fewer modules were read from, or checked against, a live Microsoft Learn page (${now.checkedAgainstLearn} instead of ${was.checkedAgainstLearn}).`);
    reasons.push(...identityChanges(oldManifest, newManifest));
    if (now.readFromLearn !== was.readFromLearn || now.verifiedCurated !== was.verifiedCurated) differences.push(`Modules whose steps were read from a live Microsoft Learn page: ${was.readFromLearn} before, ${now.readFromLearn} now, of ${now.modules}${now.verifiedCurated !== was.verifiedCurated ? `; verified curated steps for a conceptual page: ${was.verifiedCurated} before, ${now.verifiedCurated} now` : ""}.`);
  }

  if (checksBefore || checksAfter) {
    for (const [key, field, label] of [
      ["office", "problems", "Office package problem(s)"],
      ["decks", "hard", "deck hard problem(s)"],
      ["decks", "fidelityFailed", "deck(s) failing the design standard"],
      ["documents", "problems", "document problem(s)"],
    ]) {
      const was = sumChecks(checksBefore, key, field);
      const now = sumChecks(checksAfter, key, field);
      if (now > was) reasons.push(`The rebuilt lab has more ${label} than the old lab (${now} instead of ${was}).`);
    }
  }
  return { accepted: reasons.length === 0, reasons, differences };
}

// ── One lab ──────────────────────────────────────────────────────────────────

const timestamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");

function patchManifest(labDir, change) {
  const file = path.join(labDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  change(manifest);
  writeJsonAtomic(file, manifest);
  return manifest;
}

const moduleIdsOf = (manifest) => (Array.isArray(manifest?.modules) ? manifest.modules.map((m) => String(m?.id ?? "")) : []);

/**
 * How a lab was built with respect to Microsoft Learn, from its manifest: whether lookups were on and connected, how many modules had
 * their steps read from a live Learn page (or written from one and verified), how many use verified curated steps because their page
 * was confirmed live but is conceptual, how many cite a live search, and which modules did not come from a page, with the recorded reason.
 */
export function learnReading(manifest) {
  const modules = Array.isArray(manifest?.modules) ? manifest.modules : [];
  const fromPage = (m) => m?.steps?.source === "doc-derived" || m?.steps?.source === "llm-verified";
  const verifiedCurated = modules.filter((m) => !fromPage(m) && m?.steps?.reason === "conceptual-page-curated" && m?.steps?.canonicalVerified === true).length;
  return {
    on: manifest?.options?.useLearnMcp === true && manifest?.grounding?.connected === true,
    modules: modules.length,
    readFromLearn: modules.filter(fromPage).length,
    verifiedCurated,
    // Steps read from a live page, or curated steps checked against a page that was confirmed live on that build.
    checkedAgainstLearn: modules.filter(fromPage).length + verifiedCurated,
    citedFromSearch: modules.filter((m) => m?.learnVerified === true).length,
    citedFromCatalog: Array.isArray(manifest?.grounding?.citedFromCatalog) ? manifest.grounding.citedFromCatalog.length : 0,
    notRead: modules.filter((m) => !fromPage(m)).map((m) => ({ id: m.id, name: m.name, reason: m.steps?.reason || null })),
  };
}

/** What a rebuild must keep about a lab: its deck theme, agent name, harness and level (null when the lab does not record one). */
export function identityOf(manifest) {
  const selections = selectionsFromManifest(manifest);
  const request = manifest?.request || {};
  const both = request.harnessMode === "both" && Array.isArray(request.harnesses) ? request.harnesses.join("+") : null;
  return {
    deckTheme: selections ? selections.deckTheme : null,
    agentName: manifest?.deliverable?.agentName ?? manifest?.options?.agentName ?? null,
    harness: manifest?.labHarness?.id ?? both ?? request.harness ?? null,
    level: Number.isFinite(manifest?.level) ? manifest.level : null,
  };
}

/** The identity facts the old lab records that the rebuilt lab does not keep, in plain words. */
export function identityChanges(oldManifest, newManifest) {
  const was = identityOf(oldManifest);
  const now = identityOf(newManifest);
  const notes = [];
  for (const [key, label] of [["deckTheme", "PowerPoint theme"], ["agentName", "agent name"], ["harness", "harness"], ["level", "level"]]) {
    if (was[key] !== null && was[key] !== now[key]) notes.push(`The ${label} changed from "${was[key]}" to "${now[key]}".`);
  }
  return notes;
}

function harnessLabel(manifest) {
  const request = manifest?.request || {};
  if (request.harnessMode === "both" && Array.isArray(request.harnesses)) return request.harnesses.join(" + ");
  return request.harness || manifest?.labHarness?.id || manifest?.harness || "";
}

/** The facts about one lab that every report row starts from. */
export function labFacts(root, id) {
  const dir = path.join(path.resolve(root), id);
  const manifest = readManifest(dir);
  return {
    id,
    dir,
    manifest,
    title: typeof manifest?.title === "string" ? manifest.title : id,
    harness: harnessLabel(manifest),
    learn: manifest?.options?.useLearnMcp !== false,
    ai: manifest?.options?.ai?.enabled === true,
    rebuilt: Boolean(manifest?.rebuild?.rebuiltAt),
    profileId: manifest?.customization?.profileId || null,
  };
}

function emptyEntry(facts, before, flagged) {
  return {
    id: facts.id,
    title: facts.title,
    harness: facts.harness,
    learn: facts.learn,
    learnWas: facts.learn,
    ai: facts.ai,
    flagged,
    outcome: null,
    why: [],
    differences: [],
    notes: [],
    gradeBefore: before.grade,
    gradeAfter: before.grade,
    rulesBefore: Object.fromEntries(Object.entries(before.rules).map(([code, rule]) => [code, rule.severity])),
    rulesAfter: null,
    picturesBefore: before.pictures,
    picturesAfter: null,
    modulesBefore: before.modules,
    modulesAfter: null,
    checksBefore: null,
    checksAfter: null,
    learnBefore: null,
    learnAfter: null,
    attempts: 0,
    durationMs: 0,
  };
}

const severityMap = (inspected) => Object.fromEntries(Object.entries(inspected.rules).map(([code, rule]) => [code, rule.severity]));

/**
 * Rebuild one lab into `<outDir>/labs/<id>` and decide whether it is accepted. Never touches the old lab. Returns the lab's report
 * row; `outcome` is `accepted` (waiting to be applied), `kept-old` (built, but not better), `failed` (not built), or `skipped-ai`.
 */
export async function rebuildOne({ root, outDir, facts, before, flagged, options = {}, deps = {} }) {
  const generate = deps.generate || generateLab;
  const now = deps.now || (() => new Date());
  const started = Date.now();
  const entry = emptyEntry(facts, before, flagged);
  const finish = (outcome, why = []) => {
    entry.outcome = outcome;
    entry.why = [].concat(why);
    entry.durationMs = Date.now() - started;
    return entry;
  };

  if (facts.ai && !options.includeAi) {
    return finish("skipped-ai", "Written with AI. A rebuild spends AI prompts and changes the wording, so it is skipped unless you pass --include-ai (AI writing must be on in the portal's settings; the recorded model and parts are reused).");
  }
  const prepared = prepareRebuild(facts.manifest, { learn: options.learn || "on" });
  if (prepared.error) return finish("failed", prepared.error);
  entry.notes.push(...prepared.notes);
  entry.learn = prepared.useLearnMcp;
  // What the old lab looked like when the rebuild started: the swap refuses to replace a lab someone edited since.
  const oldFingerprint = treeStats(facts.dir).hash;

  const workRoot = path.join(outDir, "labs");
  const labOut = path.join(workRoot, facts.id);
  if (fs.existsSync(labOut)) {
    const parked = path.join(outDir, "superseded", `${facts.id}-${timestamp(now())}`);
    fs.mkdirSync(path.dirname(parked), { recursive: true });
    fs.renameSync(labOut, parked);
  }
  fs.mkdirSync(workRoot, { recursive: true });

  const controller = new AbortController();
  const stop = () => controller.abort("Stopped");
  options.signal?.addEventListener?.("abort", stop, { once: true });
  const timeoutMs = Number(options.labTimeoutMs) > 0 ? Number(options.labTimeoutMs) : 10 * 60 * 1000;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort("Timed out");
  }, timeoutMs);
  timer.unref?.();
  const throttleNow = deps.throttleCount || learnThrottleCount;
  const throttledBefore = throttleNow();
  let writer = null;
  try {
    if (facts.ai) {
      if (!deps.authorizeAi) return finish("failed", "AI writing is not available to this tool.");
      writer = await deps.authorizeAi(prepared.selections.ai);
    }
    const build = (decisions) =>
      generate(
        { ...prepared.request, captureScreenshots: false },
        {
          outputRoot: workRoot,
          labDirName: facts.id,
          useLearnMcp: prepared.useLearnMcp,
          useLlm: prepared.request.useLlm,
          captureScreenshots: false,
          decisions,
          decisionSource: "bulk-rebuild",
          signal: controller.signal,
          maxConcurrency: options.learnConcurrency || 2,
          ...(options.checkLink ? { checkLink: options.checkLink } : {}),
          ai: writer,
          onProgress: options.onProgress,
        },
      );
    let result = await build({});
    // A topic found only on Microsoft Learn has no reviewed steps to fall back to. When its page has no procedure at all, the build asks
    // whether to go on with the pointer step the lab labels as unverified. With --accept-learn-topic-gaps the tool says yes for exactly that
    // case (every module in the block is such a topic) and lists them; any other module in the block still needs a person.
    if (options.acceptLearnTopicGaps && result.status === "blocked" && (result.blockers || []).length) {
      const blockers = result.blockers;
      const only = blockers.every((b) => b.code === "steps-not-derived" && (b.detail?.modules || []).length > 0 && b.detail.modules.every((m) => /^learn-/.test(String(m.id))));
      if (only) {
        const names = blockers.flatMap((b) => b.detail.modules.map((m) => m.name));
        result = await build({ "steps-not-derived": "proceed-catalog" });
        entry.acceptedGaps = names;
        entry.differences.push(`No procedure on the Microsoft Learn page of ${names.join(", ")} (a Learn-only topic): the lab labels each as unverified.`);
        entry.notes.push(`Microsoft Learn has a page for ${names.join(", ")} but no procedure on it, and the topic has no reviewed steps. The lab labels each one as unverified and points to the Learn article; their steps are not read from Learn.`);
      }
    }
    if (result.status !== "complete") {
      const needs = (result.blockers || []).map((b) => b.title || b.code).join("; ");
      // Microsoft Learn being unreachable, or a page that could not be read, is waited out and tried again; the lab is never built on
      // curated steps because Learn had a bad minute.
      const codes = (result.blockers || []).map((b) => b.code);
      if (codes.length && codes.every((code) => TRANSIENT_BLOCKERS.has(code))) {
        entry.transient = true;
        return finish("failed", `Microsoft Learn could not be reached, or a page could not be read: ${needs}. The lab is built again after a wait.`);
      }
      return finish("failed", `The generator stopped for a decision that needs a person: ${needs || result.status}.`);
    }

    const newDir = result.outputDir;
    const newId = result.labId;
    patchManifest(newDir, (manifest) => {
      if (facts.manifest.customization && typeof facts.manifest.customization === "object") manifest.customization = facts.manifest.customization;
      if (typeof facts.manifest.notes === "string" && facts.manifest.notes) manifest.notes = facts.manifest.notes;
    });

    const carry = carryPictures({ oldDir: facts.dir, newDir, labId: newId, now });
    if (carry.carried.length) {
      refreshGeneratedLabOutputs(newDir, { labId: newId });
      entry.notes.push(`Carried ${carry.carried.length} of the old lab's own picture(s) into the rebuilt lab.`);
    }
    const unused = carry.skipped.map((s) => s.name);
    if (unused.length) entry.notes.push(`${unused.length} picture(s) of the old lab are not used by the rebuilt lab and stay in the old lab's folder: ${unused.join(", ")}.`);

    const rebuilt = patchManifest(newDir, (manifest) => {
      manifest.rebuild = {
        version: REBUILD_VERSION,
        rebuiltAt: now().toISOString(),
        tool: "rebuild-labs",
        fromLabId: facts.id,
        previousGeneratedAt: facts.manifest.generatedAt || null,
        generator: manifest.generator || null,
        gateVersion: GATE_VERSION,
        topicDocumentsVersion: manifest.topicDocumentsVersion ?? null,
      };
    });

    // A lab built while Learn was answering "slow down" whose references fell back to curated links is not accepted: it is built again
    // after a wait, because those fallbacks are the throttling's doing and not the module's.
    const throttled = throttleNow() - throttledBefore;
    entry.learnBefore = learnReading(facts.manifest);
    entry.learnAfter = learnReading(rebuilt);
    if (prepared.useLearnMcp && throttled > 0 && entry.learnAfter.citedFromCatalog > 0) {
      entry.transient = true;
      entry.throttled = throttled;
      return finish("failed", `Microsoft Learn asked this build to slow down ${throttled} time(s), and ${entry.learnAfter.citedFromCatalog} module(s) cite curated links instead of a live search. The lab is built again after a wait.`);
    }
    if (throttled > 0) entry.notes.push(`Microsoft Learn asked this build to slow down ${throttled} time(s); every module was still read from Learn.`);

    const after = inspectLab(newDir, { now: options.now });
    entry.gradeAfter = after.grade;
    entry.rulesAfter = severityMap(after);
    entry.picturesAfter = after.pictures;
    entry.modulesAfter = after.modules;
    entry.checksBefore = deps.fileChecks ? deps.fileChecks(facts.dir) : null;
    entry.checksAfter = deps.fileChecks ? deps.fileChecks(newDir) : null;
    const verdict = evaluateRebuild({
      before,
      after,
      oldModuleIds: moduleIdsOf(facts.manifest),
      newModuleIds: moduleIdsOf(rebuilt),
      oldTitle: facts.manifest.title,
      newTitle: rebuilt.title,
      oldProfileId: facts.profileId,
      newProfileId: rebuilt.customization?.profileId || null,
      checksBefore: entry.checksBefore,
      checksAfter: entry.checksAfter,
      oldManifest: facts.manifest,
      newManifest: rebuilt,
      requireLearn: prepared.useLearnMcp,
    });
    entry.differences.push(...verdict.differences);
    if (!verdict.accepted) {
      entry.gradeAfter = before.grade;
      return finish("kept-old", verdict.reasons);
    }
    entry.newDir = newDir;
    entry.oldFingerprint = oldFingerprint;
    return finish("accepted");
  } catch (err) {
    const message = timedOut ? `The build took longer than ${Math.round(timeoutMs / 60000)} minute(s) and was stopped.` : options.signal?.aborted ? "Stopped by the person running the tool." : err.message;
    entry.gradeAfter = before.grade;
    return finish("failed", message);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener?.("abort", stop);
    writer?.release?.();
  }
}

// ── The run ──────────────────────────────────────────────────────────────────

/**
 * Look at every lab in the folder and say what a rebuild would do. Builds and writes nothing.
 *
 * @param {object} input
 * @param {string} input.root
 * @param {"flagged"|"all"|"learn-off"|string[]} [input.which] `learn-off` selects every lab whose manifest records Microsoft Learn lookups off, even one rebuilt before
 * @param {boolean} [input.includeAi]
 * @param {boolean} [input.force] rebuild labs that already carry a rebuild record
 * @returns {{labs: object[], unknown: string[]}} one row per lab, with `action`: rebuild, skip-ai, already-rebuilt, cannot, or not-selected
 */
export function planRebuild({ root, which = "flagged", includeAi = false, force = false, now }) {
  const ids = listLabIds(root);
  const wanted = Array.isArray(which) ? new Set(which) : null;
  const unknown = wanted ? [...wanted].filter((id) => !ids.includes(id)) : [];
  const labs = ids.map((id) => {
    const facts = labFacts(root, id);
    let before;
    let reasons = [];
    let problem = null;
    try {
      before = inspectLab(facts.dir, { now });
      reasons = flagReasons(before);
    } catch (err) {
      problem = `The lab cannot be read: ${err.message}`;
    }
    const selected = wanted ? wanted.has(id) : which === "all" ? true : which === "learn-off" ? facts.learn === false : reasons.length > 0;
    let action = "not-selected";
    let note = "";
    if (selected) {
      if (problem || !facts.manifest) {
        action = "cannot";
        note = problem || "manifest.json cannot be read.";
      } else if (facts.rebuilt && !force && which !== "learn-off") {
        action = "already-rebuilt";
        note = `Already rebuilt on ${facts.manifest.rebuild.rebuiltAt}. Pass --force to rebuild it again.`;
      } else if (facts.ai && !includeAi) {
        action = "skip-ai";
        note = "Written with AI: skipped (pass --include-ai to rebuild it with the recorded model and parts).";
      } else if (!selectionsFromManifest(facts.manifest)) {
        action = "cannot";
        note = "The manifest does not record the choices the lab was built from.";
      } else {
        action = "rebuild";
      }
    }
    return { id, facts, before, reasons, action, note };
  });
  return { labs, unknown };
}

export function loadState(outDir) {
  const state = readJsonOr(path.join(outDir, STATE_FILE), null);
  return state && state.version === REBUILD_VERSION && state.labs ? state : { version: REBUILD_VERSION, startedAt: new Date().toISOString(), labs: {} };
}

export function saveState(outDir, state) {
  fs.mkdirSync(outDir, { recursive: true });
  writeJsonAtomic(path.join(outDir, STATE_FILE), state);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait `ms`, but give up early (returning false) as soon as `shouldStop` says so. Checked every second. */
export async function interruptibleSleep(ms, shouldStop) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (shouldStop?.()) return false;
    await sleep(Math.min(1000, Math.max(0, until - Date.now())));
  }
  return true;
}

/** How long a rebuild waits before it builds a lab again after Microsoft Learn was unreachable or throttling: 2, 5 and 10 minutes. */
export const DEFAULT_THROTTLE_WAITS_MS = Object.freeze([2 * 60 * 1000, 5 * 60 * 1000, 10 * 60 * 1000]);

/**
 * A link checker for a long run: one request at a time per Microsoft host with a gap between them, more retries, and one answer per
 * address for the whole run (most labs cite the same pages), so a 50-lab run asks Learn far less than 50 separate builds would.
 */
export function politeLinkChecker({ gapMs = 400, fetchImpl, sleep: sleepImpl } = {}) {
  const check = createLinkChecker({
    hostConcurrency: Object.fromEntries(LEARN_HOSTS.map((host) => [host, 1])),
    minHostIntervalMs: Object.fromEntries(LEARN_HOSTS.map((host) => [host, gapMs])),
    maxRetries: 3,
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(sleepImpl ? { sleep: sleepImpl } : {}),
  });
  const answers = new Map();
  return async (url) => {
    const known = answers.get(url);
    if (known) return known;
    const record = await check(url);
    // An answer that says nothing about the page (a timeout, a throttle, a refusal) is asked again next time.
    if (record.ok || (record.status >= 400 && record.status < 500 && record.status !== 408 && record.status !== 425 && record.status !== 429)) answers.set(url, record);
    return record;
  };
}

/**
 * Phase A: rebuild the selected labs one at a time into `<outDir>/labs`, check each, and record the outcome in
 * `<outDir>/rebuild-state.json`. A lab already accepted in an earlier run is not built again (unless `force`). The labs folder is only read.
 *
 * @param {object} input
 * @param {object[]} input.plan rows from planRebuild
 * @param {{shouldStop?: () => boolean, log?: (line: string) => void, pauseMs?: number}} [input.control]
 * @returns {Promise<{state: object, stopped: boolean}>}
 */
export async function buildPhase({ root, outDir, plan, options = {}, deps = {}, control = {} }) {
  const log = control.log || (() => {});
  const state = loadState(outDir);
  let stopped = false;
  let consecutiveTransient = 0;
  const todo = plan.filter((row) => ["rebuild", "skip-ai", "cannot", "already-rebuilt"].includes(row.action));
  let index = 0;
  for (const row of todo) {
    index += 1;
    const done = state.labs[row.id];
    if (row.action === "rebuild" && done && ["accepted", "applied"].includes(done.outcome) && !options.force) {
      log(`[${index}/${todo.length}] ${row.id}: already ${done.outcome} in an earlier run, skipped.`);
      continue;
    }
    if (row.action !== "rebuild") {
      // A lab already swapped in by an earlier run keeps its "applied" record.
      if (row.action === "already-rebuilt" && done?.outcome === "applied") continue;
      const outcome = row.action === "skip-ai" ? "skipped-ai" : row.action === "already-rebuilt" ? "skipped-rebuilt" : "failed";
      const entry = emptyEntry(row.facts, row.before || { grade: null, rules: {}, pictures: null, modules: null }, row.reasons);
      entry.outcome = outcome;
      entry.why = [row.note];
      state.labs[row.id] = entry;
      log(`[${index}/${todo.length}] ${row.id}: ${outcome}. ${row.note}`);
      continue;
    }
    if (control.shouldStop?.()) {
      stopped = true;
      log(`Stopping before ${row.id}: ${todo.length - index + 1} lab(s) were not started. Run the tool again to continue.`);
      break;
    }
    log(`[${index}/${todo.length}] ${row.id}: rebuilding (Learn ${prepareLearnLabel(row.facts, options)})...`);
    const waits = options.throttleWaitsMs || DEFAULT_THROTTLE_WAITS_MS;
    let entry;
    let tries = 0;
    for (;;) {
      tries += 1;
      entry = await rebuildOne({ root, outDir, facts: row.facts, before: row.before, flagged: row.reasons, options, deps });
      entry.attempts = tries;
      if (!entry.transient || tries > waits.length || control.shouldStop?.()) break;
      const wait = waits[tries - 1];
      log(`    ${entry.why.join(" ")}`);
      log(`    Waiting ${Math.round(wait / 1000)} s before build ${tries + 1} of ${waits.length + 1} (nothing is accepted on curated fallbacks).`);
      if (!(await (deps.sleep || interruptibleSleep)(wait, control.shouldStop))) break;
    }
    if (entry.transient) entry.why.push(`Built ${tries} time(s); Microsoft Learn did not recover in time. The old lab is untouched: run the tool again later to continue.`);
    state.labs[row.id] = entry;
    saveState(outDir, state);
    log(`    ${entry.outcome}${entry.why.length ? `: ${entry.why.join(" ")}` : ""} (${Math.round(entry.durationMs / 1000)} s)`);
    consecutiveTransient = entry.transient ? consecutiveTransient + 1 : 0;
    if (consecutiveTransient >= (options.maxConsecutiveTransient || 3)) {
      stopped = true;
      log(`Stopping: Microsoft Learn was unreachable or throttling for ${consecutiveTransient} labs in a row, after waiting between builds. Nothing was accepted on curated fallbacks. Run the same command again later: labs already accepted are skipped, and this one is built again.`);
      break;
    }
    if (options.pauseMs && entry.learn) await sleep(options.pauseMs);
  }
  saveState(outDir, state);
  return { state, stopped };
}

function prepareLearnLabel(_facts, options) {
  return options.learn === "off" ? "off" : "on";
}

/**
 * Phase B: swap every accepted lab into the labs folder, one at a time, moving the old lab to `replacedDir`. A lab whose old
 * folder changed since it was rebuilt is not swapped (someone edited it), and says so.
 *
 * @returns {{applied: string[], refused: {id: string, why: string}[], recovered: object}}
 */
export function applyPhase({ root, outDir, replacedDir, state, deps = {}, log = () => {}, only = null }) {
  const recovered = recoverInterruptedSwaps(root);
  for (const id of recovered.restored) log(`Put back ${id} from a cut-off swap.`);
  const applied = [];
  const refused = [];
  for (const [id, entry] of Object.entries(state.labs)) {
    if (entry.outcome !== "accepted" || (only && !only.includes(id))) continue;
    const labDir = path.join(path.resolve(root), id);
    if (entry.oldFingerprint && treeStats(labDir).hash !== entry.oldFingerprint) {
      entry.outcome = "kept-old";
      entry.why = ["The lab changed after it was rebuilt (someone edited it), so the rebuild was not applied. Run the tool again for this lab with --force."];
      refused.push({ id, why: entry.why[0] });
      log(`${id}: not applied. ${entry.why[0]}`);
      continue;
    }
    const swap = swapLabIn({ root, id, newDir: entry.newDir, replacedDir, log });
    if (!swap.ok) {
      entry.outcome = "kept-old";
      entry.why = [swap.error];
      refused.push({ id, why: swap.error });
      log(`${id}: not applied. ${swap.error}`);
      continue;
    }
    entry.outcome = "applied";
    entry.appliedAt = new Date().toISOString();
    entry.replacedTo = swap.replacedTo;
    if (swap.warning) entry.notes.push(swap.warning);
    applied.push(id);
    saveState(outDir, state);
    log(`${id}: applied.`);
  }
  return { applied, refused, recovered };
}

// ── Report ───────────────────────────────────────────────────────────────────

const countBy = (items, keyOf) => items.reduce((acc, item) => ({ ...acc, [keyOf(item)]: (acc[keyOf(item)] || 0) + 1 }), {});

/** Totals for the report: lab counts by outcome, grades before and after, and how many labs show each rule before and after. */
export function summarizeRun({ plan, state }) {
  const entries = Object.values(state.labs);
  const gradeAfterOf = (row) => {
    const entry = state.labs[row.id];
    return entry && ["accepted", "applied"].includes(entry.outcome) ? entry.gradeAfter : row.before?.grade;
  };
  const rulesAfterOf = (row) => {
    const entry = state.labs[row.id];
    return entry && ["accepted", "applied"].includes(entry.outcome) && entry.rulesAfter ? Object.keys(entry.rulesAfter) : Object.keys(row.before?.rules || {});
  };
  const rulesBefore = {};
  const rulesAfter = {};
  for (const row of plan) {
    for (const code of Object.keys(row.before?.rules || {})) rulesBefore[code] = (rulesBefore[code] || 0) + 1;
    for (const code of rulesAfterOf(row)) rulesAfter[code] = (rulesAfter[code] || 0) + 1;
  }
  const outcomes = countBy(entries, (entry) => entry.outcome);
  // Microsoft Learn across the whole folder: how many labs record lookups on, and how many modules had their steps read from a live page.
  const swapped = (row) => {
    const entry = state.labs[row.id];
    return entry && ["accepted", "applied"].includes(entry.outcome) && entry.learnAfter ? entry : null;
  };
  const learn = { labsOnBefore: 0, labsOnAfter: 0, modules: 0, readBefore: 0, readAfter: 0, curatedBefore: 0, curatedAfter: 0 };
  for (const row of plan) {
    if (!row.facts?.manifest) continue;
    const was = learnReading(row.facts.manifest);
    const entry = swapped(row);
    const now = entry ? entry.learnAfter : was;
    learn.labsOnBefore += row.facts.learn ? 1 : 0;
    learn.labsOnAfter += (entry ? now.on : row.facts.learn) ? 1 : 0;
    learn.modules += now.modules;
    learn.readBefore += was.readFromLearn;
    learn.readAfter += now.readFromLearn;
    learn.curatedBefore += was.modules - was.readFromLearn;
    learn.curatedAfter += now.modules - now.readFromLearn;
  }
  return {
    learn,
    labsInFolder: plan.length,
    flagged: plan.filter((row) => row.reasons.length).length,
    selected: plan.filter((row) => row.action !== "not-selected").length,
    rebuilt: (outcomes.accepted || 0) + (outcomes.applied || 0),
    applied: outcomes.applied || 0,
    keptOld: outcomes["kept-old"] || 0,
    skippedAi: outcomes["skipped-ai"] || 0,
    skippedAlreadyRebuilt: outcomes["skipped-rebuilt"] || 0,
    failed: outcomes.failed || 0,
    gradesBefore: countBy(plan, (row) => row.before?.grade || "unknown"),
    gradesAfter: countBy(plan, (row) => gradeAfterOf(row) || "unknown"),
    rulesBefore,
    rulesAfter,
  };
}

const arrow = (a, b) => (a === b ? `${a}` : `${a} to ${b}`);

/** The report as Markdown: a summary and one table row per lab. No emoji, no personal data. */
export function reportMarkdown(report) {
  const s = report.summary;
  const lines = [
    "# Bulk rebuild report",
    "",
    `Mode: ${report.mode}. Generated ${report.generatedAt}.`,
    "",
    "## Summary",
    "",
    `- Labs in the folder: ${s.labsInFolder}. Flagged: ${s.flagged}. Selected: ${s.selected}.`,
    `- Rebuilt: ${s.rebuilt} (applied to the folder: ${s.applied}). Kept old: ${s.keptOld}. Skipped AI-written: ${s.skippedAi}. Failed: ${s.failed}. Already rebuilt earlier: ${s.skippedAlreadyRebuilt}.`,
    `- Grades before: ${JSON.stringify(s.gradesBefore)}. After: ${JSON.stringify(s.gradesAfter)}.`,
    ...(s.learn ? [`- Labs recording Microsoft Learn lookups on: ${s.learn.labsOnBefore} before, ${s.learn.labsOnAfter} after, of ${s.labsInFolder}.`, `- Modules whose steps were read from a live Learn page: ${s.learn.readBefore} before, ${s.learn.readAfter} after (curated: ${s.learn.curatedBefore} before, ${s.learn.curatedAfter} after).`] : []),
    "",
    "| Rule | Labs before | Labs after |",
    "| --- | ---: | ---: |",
    ...[...new Set([...Object.keys(s.rulesBefore), ...Object.keys(s.rulesAfter)])].sort().map((code) => `| ${code} | ${s.rulesBefore[code] || 0} | ${s.rulesAfter[code] || 0} |`),
    "",
  ];
  if (report.backup) {
    lines.push("## Backup", "", `- Folder: ${report.backup.dir}`, `- ${report.backup.entries} entries, ${report.backup.files} files, ${report.backup.bytes} bytes, verified.`, `- Restore: ${report.backup.restore}`, "");
  }
  lines.push("## Labs", "", "| Lab | Title | Harness | Flagged for | Grade | Findings after | Pictures (shown) | Learn (modules read) | Outcome | Why | Seconds |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---: |");
  const cell = (value) => String(value ?? "").replace(/\|/g, "/").replace(/\r?\n/g, " ");
  for (const lab of report.labs) {
    lines.push(
      `| ${cell(lab.id)} | ${cell(lab.title)} | ${cell(lab.harness)} | ${cell((lab.flagged || []).join(", "))} | ${cell(arrow(lab.gradeBefore, lab.gradeAfter))} | ${cell(lab.rulesAfter ? Object.keys(lab.rulesAfter).join(", ") : "")} | ${cell(lab.picturesBefore && lab.picturesAfter ? arrow(lab.picturesBefore.shown, lab.picturesAfter.shown) : lab.picturesBefore ? lab.picturesBefore.shown : "")} | ${cell(lab.learnAfter ? `${lab.learnWas === false ? "off" : "on"} to ${lab.learnAfter.on ? "on" : "off"}; ${arrow(lab.learnBefore?.readFromLearn ?? 0, lab.learnAfter.readFromLearn)} of ${lab.learnAfter.modules}` : "")} | ${cell(lab.outcome)} | ${cell([...(lab.why || []), ...(lab.differences || [])].join(" "))} | ${Math.round((lab.durationMs || 0) / 1000)} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

/** Write rebuild-report.json and rebuild-report.md to `dir`. */
export function writeReport(dir, report) {
  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(path.join(dir, "rebuild-report.json"), report);
  writeFileAtomic(path.join(dir, "rebuild-report.md"), reportMarkdown(report));
}

/** The labs a dry run lists: one row per lab with what a rebuild would do. */
export function dryRunLines(plan) {
  return plan
    .filter((row) => row.action !== "not-selected")
    .map((row) => {
      const reasons = row.reasons.length ? row.reasons.join(", ") : row.facts.learn === false ? "(built with Learn lookups off)" : "(selected by name)";
      const what =
        row.action === "rebuild"
          ? `would rebuild in place as the same id with Learn lookups on (recorded: ${row.facts.learn ? "on" : "off"}), keeping title, brand profile, notes and deck theme`
          : row.note;
      return `${row.id}  [${row.before?.grade || "?"}]  ${reasons}\n    ${what}`;
    });
}

export { TEMP_PREFIX, LAB_ID };
