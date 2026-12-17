// Plans are data (plans/*.json). This module loads one, checks it, fills in the defaults, and turns one combination into the
// requests the portal's own wizard and Screenshot Center would send. Nothing here talks to the network.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLANS_DIR = path.join(HERE, "..", "plans");

export const HARNESSES = Object.freeze(["standard", "microsoft-copilot", "both"]);
export const LEVELS = Object.freeze([100, 200, 300]);
export const PICKS = Object.freeze(["suggested", "first", "large", "ids"]);
export const SCOPES = Object.freeze(["all", "missing"]);
export const AGENT_SOURCES = Object.freeze(["created", "own"]);
export const MODES = Object.freeze(["autonomous", "smart"]);

const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PRODUCT_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const TOPIC_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const COMBO_KEYS = new Set(["id", "title", "products", "harness", "level", "topics", "captureOnBuild", "hideBrowser", "agentSource", "scope", "mode", "industry", "roles", "estimatedMinutes"]);
const PLAN_KEYS = new Set(["schema", "name", "title", "description", "expectedMinutes", "defaults", "combinations"]);
const DEFAULT_KEYS = new Set(["industry", "roles", "scope", "captureOnBuild", "hideBrowser", "agentSource", "mode"]);

export class PlanError extends Error {
  constructor(message, problems = []) {
    super(message);
    this.name = "PlanError";
    this.problems = problems;
  }
}

/** The plan files that ship with the tool (names without the extension). */
export function listPlans(plansDir = PLANS_DIR) {
  try {
    return fs.readdirSync(plansDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
  } catch {
    return [];
  }
}

/** A plan by name (`quick`, `full`) or by the path of a JSON file. */
export function loadPlan(nameOrPath, { plansDir = PLANS_DIR } = {}) {
  const wanted = String(nameOrPath || "").trim();
  if (!wanted) throw new PlanError("Name a plan (quick or full) or give the path of a plan file.");
  let file = null;
  if (/^[a-z0-9-]+$/.test(wanted) && fs.existsSync(path.join(plansDir, `${wanted}.json`))) file = path.join(plansDir, `${wanted}.json`);
  else if (fs.existsSync(path.resolve(wanted))) file = path.resolve(wanted);
  if (!file) throw new PlanError(`There is no plan named "${wanted.slice(0, 60)}". Plans that ship with the tool: ${listPlans(plansDir).join(", ") || "none"}.`);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new PlanError(`The plan file is not valid JSON: ${String(err.message).slice(0, 120)}`);
  }
  return normalizePlan(raw);
}

function isObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

/** Check a plan and return it with every default filled in. Throws a PlanError that lists every problem. */
export function normalizePlan(raw) {
  const problems = [];
  if (!isObject(raw)) throw new PlanError("The plan must be a JSON object.");
  for (const key of Object.keys(raw)) if (!PLAN_KEYS.has(key)) problems.push(`Unknown plan field "${key}".`);
  if (raw.schema !== 1) problems.push("The plan's schema must be 1.");
  const name = String(raw.name || "");
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) problems.push("The plan needs a short name (letters, digits, hyphens).");
  const defaultsIn = isObject(raw.defaults) ? raw.defaults : {};
  for (const key of Object.keys(defaultsIn)) if (!DEFAULT_KEYS.has(key)) problems.push(`Unknown default "${key}".`);
  const defaults = {
    industry: defaultsIn.industry ?? "energy-resources",
    roles: defaultsIn.roles ?? [],
    scope: defaultsIn.scope ?? "all",
    captureOnBuild: defaultsIn.captureOnBuild ?? false,
    hideBrowser: defaultsIn.hideBrowser ?? false,
    agentSource: defaultsIn.agentSource ?? "created",
    mode: defaultsIn.mode ?? "autonomous",
  };
  const list = Array.isArray(raw.combinations) ? raw.combinations : [];
  if (!list.length) problems.push("The plan needs at least one combination.");
  const seen = new Set();
  const combinations = [];
  list.forEach((item, index) => {
    const where = `Combination ${index + 1}${isObject(item) && item.id ? ` (${String(item.id).slice(0, 48)})` : ""}`;
    if (!isObject(item)) return problems.push(`${where} must be an object.`);
    for (const key of Object.keys(item)) if (!COMBO_KEYS.has(key)) problems.push(`${where}: unknown field "${key}".`);
    const combo = { ...defaults, ...item };
    if (!ID_RE.test(String(combo.id || ""))) problems.push(`${where}: the id must be lowercase letters, digits, and hyphens.`);
    else if (seen.has(combo.id)) problems.push(`${where}: the id is used twice.`);
    else seen.add(combo.id);
    if (!Array.isArray(combo.products) || !combo.products.length || combo.products.length > 3 || !combo.products.every((p) => PRODUCT_RE.test(String(p)))) problems.push(`${where}: products must be one to three product ids.`);
    const hasHarnessProduct = Array.isArray(combo.products) && combo.products.includes("copilot-studio");
    if (hasHarnessProduct && !HARNESSES.includes(combo.harness)) problems.push(`${where}: a Copilot Studio lab needs a harness (${HARNESSES.join(", ")}).`);
    if (!hasHarnessProduct && combo.harness != null) problems.push(`${where}: only a Copilot Studio lab has a harness.`);
    if (!LEVELS.includes(combo.level)) problems.push(`${where}: the level must be 100, 200, or 300.`);
    const topics = isObject(combo.topics) ? combo.topics : null;
    if (!topics || !PICKS.includes(topics.pick)) problems.push(`${where}: topics.pick must be one of ${PICKS.join(", ")}.`);
    else if (topics.pick === "ids" && !(Array.isArray(topics.ids) && topics.ids.length && topics.ids.length <= 40 && topics.ids.every((t) => TOPIC_RE.test(String(t))))) problems.push(`${where}: topics.ids must list one to forty topic ids.`);
    else if ((topics.pick === "first" || topics.pick === "large") && !(Number.isInteger(topics.count) && topics.count >= 1 && topics.count <= 40)) problems.push(`${where}: topics.count must be a whole number from 1 to 40.`);
    for (const key of ["captureOnBuild", "hideBrowser"]) if (typeof combo[key] !== "boolean") problems.push(`${where}: ${key} must be true or false.`);
    if (!SCOPES.includes(combo.scope)) problems.push(`${where}: scope must be all or missing.`);
    if (!AGENT_SOURCES.includes(combo.agentSource)) problems.push(`${where}: agentSource must be created or own.`);
    if (!MODES.includes(combo.mode)) problems.push(`${where}: mode must be autonomous or smart.`);
    if (typeof combo.industry !== "string" || !/^[a-z0-9-]{1,40}$/.test(combo.industry)) problems.push(`${where}: industry must be an industry id.`);
    if (!Array.isArray(combo.roles) || !combo.roles.every((r) => /^[a-z0-9-]{1,40}$/.test(String(r)))) problems.push(`${where}: roles must be a list of role ids.`);
    // The portal's capture on build always runs the plain request: scope missing, a visible window, and the lab's own agent choice.
    if (combo.captureOnBuild) {
      if (combo.scope !== "missing") problems.push(`${where}: capture on build only captures what is missing, so scope must be missing.`);
      if (combo.hideBrowser) problems.push(`${where}: capture on build does not use the hidden window option, so hideBrowser must be false.`);
      if (combo.agentSource !== "created") problems.push(`${where}: capture on build takes the lab's saved agent choice, so agentSource must be created.`);
    }
    combinations.push({
      id: String(combo.id),
      title: String(combo.title || combo.id).slice(0, 160),
      products: Array.isArray(combo.products) ? combo.products.map(String) : [],
      harness: hasHarnessProduct ? combo.harness : null,
      level: combo.level,
      topics: topics ? { ...topics } : { pick: "suggested" },
      captureOnBuild: combo.captureOnBuild === true,
      hideBrowser: combo.hideBrowser === true,
      agentSource: combo.agentSource,
      scope: combo.scope,
      mode: combo.mode,
      industry: combo.industry,
      roles: Array.isArray(combo.roles) ? combo.roles.map(String) : [],
      estimatedMinutes: Number.isFinite(combo.estimatedMinutes) ? combo.estimatedMinutes : 8,
    });
  });
  if (problems.length) throw new PlanError(`The plan has ${problems.length} problem${problems.length === 1 ? "" : "s"}: ${problems.slice(0, 6).join(" ")}`, problems);
  return {
    schema: 1,
    name,
    title: String(raw.title || name).slice(0, 120),
    description: String(raw.description || "").slice(0, 600),
    expectedMinutes: Number.isFinite(raw.expectedMinutes) ? raw.expectedMinutes : combinations.reduce((sum, c) => sum + c.estimatedMinutes, 0),
    combinations,
  };
}

/** The combinations to run, in plan order. `only` is a list of ids; an id the plan does not have is an error. */
export function selectCombinations(plan, only = null) {
  if (!only || !only.length) return plan.combinations;
  const known = new Set(plan.combinations.map((c) => c.id));
  const unknown = only.filter((id) => !known.has(id));
  if (unknown.length) throw new PlanError(`The plan "${plan.name}" has no combination named ${unknown.map((u) => `"${String(u).slice(0, 48)}"`).join(", ")}. Known: ${[...known].join(", ")}.`);
  const wanted = new Set(only);
  return plan.combinations.filter((c) => wanted.has(c.id));
}

/** What a combination needs from the owner's tenant that the plan cannot say itself. Values come from the environment, never the plan. */
export function needsOf(combo) {
  return {
    ownAgent: combo.agentSource === "own",
    sharepointSite: combo.products.includes("sharepoint-ai"),
    foundryProject: combo.products.includes("ai-foundry"),
    powerPlatformEnvironment: combo.products.includes("power-platform-ai-hub"),
    agentBuilderName: combo.products.includes("m365-copilot-agent-builder"),
  };
}

/** The harnesses whose suggested topics make up a combination's selection (a lab for both has two). */
export function harnessesOf(combo) {
  if (combo.harness === "both") return ["standard", "microsoft-copilot"];
  return combo.harness ? [combo.harness] : [null];
}

/** The body of `POST /api/lab-builder/recommend`, one per harness the combination covers. */
export function recommendRequests(combo) {
  return harnessesOf(combo).map((harness) => ({
    industry: combo.industry,
    roles: combo.roles,
    products: combo.products,
    level: combo.level,
    ...(harness ? { harness } : {}),
  }));
}

/**
 * Pick a combination's topic ids from the recommend answers (one per harness). The plan says how; the portal's list says which.
 * @param {object} combo a normalized combination
 * @param {object[]} answers the `POST /api/lab-builder/recommend` bodies, in the order of `recommendRequests`
 * @returns {{ids: string[], unknown: string[], available: number}}
 */
export function pickTopics(combo, answers) {
  const suggested = [];
  const everything = [];
  for (const answer of answers) {
    for (const id of Array.isArray(answer?.recommendedIds) ? answer.recommendedIds : []) if (!suggested.includes(id)) suggested.push(id);
    for (const concept of Array.isArray(answer?.concepts) ? answer.concepts : []) {
      for (const topic of Array.isArray(concept?.topics) ? concept.topics : []) {
        if (topic?.thirdPartyConnector === true || topic?.source === "learn" || !topic?.id) continue;
        if (!everything.includes(topic.id)) everything.push(topic.id);
      }
    }
  }
  const { pick } = combo.topics;
  if (pick === "ids") {
    // A topic that comes from Microsoft Learn is not in the recommendation lists above (they hold the reviewed catalog), so a plan may name one by its `learn-` id and the build says if the portal does not know it.
    const ids = combo.topics.ids.filter((id) => everything.includes(id) || suggested.includes(id) || /^learn-[a-z0-9-]+$/.test(id));
    return { ids, unknown: combo.topics.ids.filter((id) => !ids.includes(id)), available: everything.length };
  }
  if (pick === "suggested") return { ids: suggested, unknown: [], available: everything.length };
  const count = combo.topics.count;
  // A small subset starts from what the portal suggests and fills from the rest of the list; so does a large set, which only differs in how many it takes.
  const ordered = [...suggested, ...everything.filter((id) => !suggested.includes(id))];
  return { ids: ordered.slice(0, count), unknown: [], available: everything.length };
}

/** The title a matrix lab gets. The label is the prefix the owner uses to find the labs afterward. */
export function labTitle(label, combo) {
  return `${label} - ${combo.id}`.slice(0, 120);
}

/**
 * The body of `POST /api/lab-builder/generate`, the one the wizard sends (plus the choices a person would not change here: no AI rewording
 * by default, so a build is the same every time). Microsoft Learn lookups are always on in the portal, so the body does not mention them.
 * @param {object} combo
 * @param {{ids: string[], label: string, tenant?: object}} options
 */
export function generateRequest(combo, { ids, label, tenant = {} }) {
  const body = {
    industry: combo.industry,
    roles: combo.roles,
    products: combo.products,
    level: combo.level,
    features: ids,
    excluded: [],
    includeCore: false,
    title: labTitle(label, combo),
    useLlm: false,
    includeKnowledgeCheck: false,
    captureScreenshots: combo.captureOnBuild === true,
    decisions: {},
  };
  if (combo.harness === "both") {
    body.harnessMode = "both";
    body.harnesses = ["standard", "microsoft-copilot"];
  } else if (combo.harness) {
    body.harness = combo.harness;
  }
  if (combo.products.includes("sharepoint-ai") && tenant.sharepointSiteUrl) {
    body.sharepointSiteUrl = tenant.sharepointSiteUrl;
    body.sharepointSiteName = "Matrix test site";
  }
  return body;
}

/** The capture settings that belong to a job of this combination and that the owner supplied (names and addresses; they travel to the portal only). */
export function jobTargets(combo, tenant = {}) {
  const targets = {};
  if (combo.agentSource === "own") {
    if (tenant.agentUrl) targets.copilotStudioAgentUrl = tenant.agentUrl;
    else if (tenant.agentName) targets.copilotStudioAgentName = tenant.agentName;
  }
  if (combo.products.includes("sharepoint-ai") && tenant.sharepointSiteUrl) targets.sharepointSiteUrl = tenant.sharepointSiteUrl;
  if (combo.products.includes("ai-foundry") && tenant.foundryUrl) targets.foundryProjectUrl = tenant.foundryUrl;
  if (combo.products.includes("power-platform-ai-hub") && tenant.powerPlatformUrl) targets.powerPlatformEnvUrl = tenant.powerPlatformUrl;
  if (combo.products.includes("m365-copilot-hub") && tenant.m365AdminUrl) targets.m365AdminUrl = tenant.m365AdminUrl;
  if (combo.products.includes("m365-copilot-agent-builder") && tenant.agentBuilderName) targets.agentBuilderAgentName = tenant.agentBuilderName;
  return targets;
}

/**
 * The body of `POST /api/capture/jobs`, the one the Screenshot Center sends for **Capture all screenshots automatically**: the lab, the scope, the
 * mode, side-car callouts, redaction on, the hidden window when it was chosen, and the agent the pictures use. A lab captured on build never sends
 * this (the portal queues its own plain job), so the request is for the other combinations.
 */
export function jobRequest(combo, { labId, tenant = {}, filenames = null }) {
  const targets = jobTargets(combo, tenant);
  const body = {
    target: { type: "lab", labId },
    scope: filenames ? { mode: "selected", filenames } : { mode: combo.scope },
    options: {
      callouts: "sidecar",
      redact: true,
      mode: combo.mode,
      agentSource: combo.agentSource,
      ...(combo.hideBrowser && combo.mode !== "guided" ? { background: true } : {}),
    },
  };
  if (Object.keys(targets).length) body.targets = targets;
  return body;
}
