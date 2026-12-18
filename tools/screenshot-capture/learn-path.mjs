// Learn-only screens: how a slot whose screen comes from a Microsoft Learn step (and no hand-written recipe) is taken.
//
// A topic that comes only from Microsoft Learn has slots such as `learn-power-apps-maker-canvas-apps-create-component-start`: where the
// procedure starts, and what it ends on. The lab carries the Learn step text for each. This module reads that text, decides which screen
// of the product's maker portal it names, and returns the read-only steps that reach the screen and the labels that prove it:
//
//   - the screens listed here were READ ON THE DEMO TENANT (control names and headings, never page text), so a picture of one whose
//     labels are all showing is a verified screen;
//   - a screen the step names that is not listed is followed by its bold labels only, never proved, so its picture is always saved for
//     a person to look at, with a note that says what matched;
//   - a screen that only exists after the procedure's changes (a saved app, a published flow, a created item) is never reached: the
//     computer creates, saves, and publishes only in its own practice agent in Copilot Studio, so it says so, once, for the group.
//
// Pure functions and data only: no files, no browser. The portal reads it to plan a shot and to tell the person what to expect, and
// the companion reads it again before it touches a page, so a plan cannot ask for more than this module allows.

import { blockedLabelReason } from "./guard.mjs";
import { cleanExpectedLabels, normalizeText } from "./labels.mjs";

export const LEARN_PATH_VERSION = 1;

const NAV_SUFFIX = ", press right arrow to navigate more options";

/** One left navigation item of a maker portal: its plain name, and the longer name some items carry in the accessibility tree. */
const navStep = (id, name, { long = true, landmarks = [], timeoutMs = 20_000 } = {}) => ({
  id: `nav-${id}`,
  action: "open-nav",
  intent: "navigate",
  say: `Opening ${name}`,
  target: { role: "menuitem", name, ...(long ? { alt: [`${name}${NAV_SUFFIX}`] } : {}), within: "nav" },
  exact: true,
  expect: landmarks.length ? { text: landmarks.slice(0, 2) } : undefined,
  timeoutMs,
  findMs: 25_000,
});

/** A control of the page that opens another page (a link in the More panel). */
const linkStep = (id, name, { landmarks = [], timeoutMs = 20_000 } = {}) => ({
  id: `open-${id}`,
  action: "open-nav",
  intent: "navigate",
  say: `Opening ${name}`,
  target: { role: "link", name, within: "any" },
  exact: true,
  expect: landmarks.length ? { text: landmarks.slice(0, 2) } : undefined,
  timeoutMs,
  findMs: 25_000,
});

/** A card of a page that opens another page (the AI hub's cards). It is followed by its name, and only when its name is not one that creates or changes something. */
const cardStep = (id, name, { landmarks = [], timeoutMs = 20_000 } = {}) => ({
  id: `follow-${id}`,
  action: "follow",
  intent: "navigate",
  say: `Opening ${name}`,
  target: { role: "button", name, within: "main" },
  expect: landmarks.length ? { text: landmarks.slice(0, 2) } : undefined,
  timeoutMs,
  findMs: 25_000,
});

const strip = (step) => JSON.parse(JSON.stringify(step));

/**
 * The maker portals, and the screens of each that were read live on the demo tenant on 2026-12-17 (1440 by 900, the Power Apps and Power
 * Automate pages that sign in with the demo account). `aliases` are phrases of a Learn step (lowercase, punctuation as single spaces) that
 * name a screen; the one named last in a sentence is the one the sentence leads to. `landmarks` are control names and headings that were on
 * the screen (never a person's name or an item of the tenant).
 */
export const MAKER_PORTALS = Object.freeze({
  "power-apps": {
    id: "power-apps",
    label: "Power Apps",
    start: "https://make.powerapps.com/",
    host: "make.powerapps.com",
    profile: "power-platform-ai-hub",
    learnRoot: "power-apps",
    productHints: ["power-apps", "power apps"],
    screens: [
      {
        id: "home",
        label: "Home",
        aliases: ["sign in to power apps", "log in to power apps", "sign in to make powerapps com", "log in to make powerapps com", "go to make powerapps com", "open power apps", "power apps home", "home page", "maker portal", "start with a design", "start with design", "start with data", "start with a plan", "welcome to power apps"],
        steps: [],
        landmarks: ["Start with design", "Start with data", "Start with a plan"],
      },
      {
        id: "create",
        label: "Create",
        aliases: ["select create", "create a blank canvas app", "create a blank app", "create a canvas app", "create a model driven app", "create an app", "create from blank", "blank canvas", "start with a page design", "start from design", "start from data", "start with data from"],
        steps: [navStep("create", "Create", { long: false, landmarks: ["Create an app"] })],
        landmarks: ["Create an app", "Start from design", "Start from data"],
      },
      {
        id: "apps",
        label: "Apps",
        aliases: ["select apps", "go to apps", "apps page", "apps list", "list of apps", "my apps", "all apps"],
        steps: [navStep("apps", "Apps", { landmarks: ["My apps"] })],
        landmarks: ["My apps", "Shared with me"],
      },
      {
        id: "tables",
        label: "Tables",
        aliases: ["select tables", "go to tables", "tables page", "list of tables", "dataverse tables", "select dataverse", "select data"],
        steps: [navStep("tables", "Tables", { landmarks: ["Recommended"] })],
        landmarks: ["Recommended", "Custom"],
      },
      {
        id: "solutions",
        label: "Solutions",
        aliases: ["select solutions", "go to solutions", "open solutions", "solutions page", "solutions area", "list of solutions", "new solution", "default solution"],
        steps: [navStep("solutions", "Solutions", { landmarks: ["Unmanaged"] })],
        landmarks: ["Unmanaged", "Managed"],
      },
      {
        id: "ai-hub",
        label: "AI hub",
        aliases: ["ai hub", "ai builder"],
        steps: [navStep("ai-hub", "AI hub", { landmarks: ["Discover an AI capability"] })],
        landmarks: ["Discover an AI capability", "AI models", "Prompts"],
      },
      {
        id: "ai-models",
        label: "AI models",
        aliases: ["ai models"],
        steps: [navStep("ai-hub", "AI hub", { landmarks: ["Discover an AI capability"] }), cardStep("ai-models", "AI models", { landmarks: ["Most popular"] })],
        landmarks: ["AI models", "Most popular", "Documents"],
      },
      {
        id: "prompts",
        label: "Prompts",
        aliases: ["ai hub prompts", "prompts page"],
        steps: [navStep("ai-hub", "AI hub", { landmarks: ["Discover an AI capability"] }), cardStep("prompts", "Prompts", { landmarks: ["Popular templates"] })],
        landmarks: ["Prompts", "Popular templates"],
      },
      {
        id: "connections",
        label: "Connections",
        aliases: ["select connections", "go to connections", "connections page", "list of connections", "manage connections", "new connection"],
        steps: [navStep("more", "More", { long: false }), linkStep("connections", "Connections", { landmarks: ["New connection"] })],
        landmarks: ["New connection"],
      },
    ],
  },
  "power-automate": {
    id: "power-automate",
    label: "Power Automate",
    start: "https://make.powerautomate.com/",
    host: "make.powerautomate.com",
    profile: "power-platform-ai-hub",
    learnRoot: "power-automate",
    productHints: ["power-automate", "power automate"],
    screens: [
      {
        id: "home",
        label: "Home",
        aliases: ["sign in to power automate", "log in to power automate", "sign in to make powerautomate com", "log in to make powerautomate com", "go to make powerautomate com", "open power automate", "power automate home", "home page", "welcome to power automate"],
        steps: [],
        landmarks: ["Create from blank", "Start from a template"],
      },
      {
        id: "create",
        label: "Create",
        aliases: ["select create", "create a cloud flow", "create a flow", "start from blank", "instant cloud flow", "automated cloud flow", "scheduled cloud flow", "three ways to make a flow", "build a flow"],
        steps: [navStep("create", "Create", { long: false, landmarks: ["Three ways to make a flow"] })],
        landmarks: ["Three ways to make a flow", "Start from blank"],
      },
      {
        id: "templates",
        label: "Templates",
        aliases: ["select templates", "use a template", "start from a template", "among the templates", "search for your scenario among the templates", "templates page", "browse templates"],
        steps: [navStep("templates", "Templates", { long: false })],
        landmarks: ["Templates"],
      },
      {
        id: "my-flows",
        label: "My flows",
        aliases: ["select my flows", "go to my flows", "my flows", "list of flows", "flows page", "cloud flows"],
        steps: [navStep("my-flows", "My flows", { long: false, landmarks: ["Cloud flows"] })],
        landmarks: ["Cloud flows", "Desktop flows"],
      },
      {
        id: "approvals",
        label: "Approvals",
        aliases: ["select approvals", "go to approvals", "approvals page", "approvals center", "received approvals"],
        steps: [navStep("approvals", "Approvals", { landmarks: ["Approvals"] })],
        landmarks: ["Received", "Sent"],
      },
      {
        id: "solutions",
        label: "Solutions",
        aliases: ["select solutions", "go to solutions", "open solutions", "solutions page", "solutions area", "list of solutions", "new solution"],
        steps: [navStep("solutions", "Solutions", { landmarks: ["Unmanaged"] })],
        landmarks: ["Unmanaged", "Managed"],
      },
      {
        id: "process-mining",
        label: "Process mining",
        aliases: ["process mining"],
        steps: [navStep("process-mining", "Process mining", { landmarks: ["Process mining"] })],
        landmarks: ["Process mining"],
      },
      {
        id: "ai-hub",
        label: "AI hub",
        aliases: ["ai hub", "ai builder"],
        steps: [navStep("ai-hub", "AI hub", { landmarks: ["Discover an AI capability"] })],
        landmarks: ["Discover an AI capability", "AI models", "Prompts"],
      },
    ],
  },
});

/**
 * The maker portal a product opens in. A product the person added from a Learn hub page has the id `custom-<name>` and a Learn root such
 * as https://learn.microsoft.com/power-apps; the portal's own product (the AI hub) opens in Power Apps. Anything else has no start page here.
 */
export function makerPortalFor(productId, learnRoots = []) {
  const id = String(productId || "").toLowerCase();
  const roots = (Array.isArray(learnRoots) ? learnRoots : []).map((r) => String(r || "").toLowerCase());
  for (const portal of Object.values(MAKER_PORTALS)) {
    // A product added from a Learn hub is `custom-<name>`: its name holds the product's own words ("custom-microsoft-power-apps").
    const named = portal.productHints.some((hint) => id === hint || (id.startsWith("custom-") && id.includes(hint)));
    if (named || roots.some((root) => root.includes(`/${portal.learnRoot}`))) return portal;
  }
  return null;
}

/** A start page and profile for a product that already has its own capture settings (the AI hub opens in Power Apps). */
export const OWN_PRODUCT_PORTAL = Object.freeze({ "power-platform-ai-hub": "power-apps" });

// ── Reading a Learn step ────────────────────────────────────────────────────

const BOLD_RE = /\*\*([^*]{1,80})\*\*/g;

/** The text of a step without emphasis or link targets. */
export function plainStep(text) {
  return String(text ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The UI names a step marks in bold, in the order it names them, cleaned. */
export function stepLabels(text) {
  const raw = [];
  for (const match of String(text ?? "").matchAll(BOLD_RE)) raw.push(match[1]);
  return cleanExpectedLabels(raw, { max: 6 });
}

/** The step a Learn slot carries: the sentence after "Follow step 1 of this module:" or "Capture the screen after the last step:". */
export function learnStepText(instructions) {
  for (const line of Array.isArray(instructions) ? instructions : []) {
    const match = String(line ?? "").match(/^(?:Follow step 1 of this module|Capture the screen after the last step):\s*([\s\S]+)$/);
    if (match) return match[1].trim();
  }
  return "";
}

/** Whether a slot is the picture of where a procedure ends (not where it starts). */
export function isResultSlot(shot) {
  return String(shot?.kind || "").toLowerCase() === "after" || /-result\.(?:png|jpe?g|webp)$/i.test(String(shot?.filename || ""));
}

// A sentence that does something in the product (creates, saves, publishes, adds, runs, types, drags): the screen it leads to exists only after the change.
const CHANGE_RE = /\b(?:save|publish|republish|add|create|delete|remove|submit|send|run|test|enable|disable|turn on|turn off|share|rename|import|export|upload|download|resubmit|apply|configure|enter|type|drag|set|change|edit|update|insert|rebuild|connect|grant|approve|assign|copy|paste|follow the prompts|resubmit|you receive|is created|was created)\b/;
// Screens in another product, or in an admin center, are not on a maker portal.
const OTHER_SURFACES = [
  ["admin", /\b(?:admin center|power platform admin|tenant|dlp|data loss prevention|data policy|data policies|environment strategy|billing|license|licence)\b/],
  ["other-product", /\b(?:microsoft lists|sharepoint|teams|outlook|excel|power bi|visual studio|vs code|desktop app|power automate desktop|azure|dynamics 365|onedrive|forms|planner|word|powerpoint)\b/],
];

/** Sentences and phrases of the step with every character that is not a letter or a digit as one space. */
export const normalizeStep = (text) => normalizeText(plainStep(text));

/**
 * The screen of a portal a step names: the one whose alias comes last in the sentence. A bold label that is the name of a left navigation item
 * counts as the alias of that item. Returns null when the step names none.
 */
export function screenForStep(portal, text) {
  // A step that opens with the title of an element and then describes it ("Start with a design →: Pick a layout or start with blank canvas...") is about the element: the title is read first.
  const title = String(text ?? "").split(/\s*(?:→|->|:)\s/)[0];
  const scoped = title && title.length >= 8 && title.length < String(text ?? "").length ? screenIn(portal, title) : null;
  return scoped || screenIn(portal, text);
}

function screenIn(portal, text) {
  const haystack = ` ${normalizeStep(text)} `;
  const labels = stepLabels(text).map((l) => normalizeText(l));
  let best = null;
  for (const screen of portal.screens) {
    let at = -1;
    for (const alias of screen.aliases) {
      const found = haystack.lastIndexOf(` ${alias} `);
      if (found > at) at = found;
    }
    // A bold label that names the screen's own navigation item ("Select **Solutions**").
    const own = normalizeText(screen.label);
    if (own && labels.includes(own) && screen.steps.length) at = Math.max(at, haystack.lastIndexOf(` ${own} `));
    if (at >= 0 && (!best || at > best.at || (at === best.at && screen.steps.length > best.screen.steps.length))) best = { screen, at };
  }
  return best?.screen || null;
}

const REASON_DETAIL = Object.freeze({
  "changes-first": "This screen shows the result of changes (something created, saved, published, or run), and the computer makes changes only in its own practice agent in Copilot Studio, so it does not make them here.",
  "no-path": "The lab's step does not name a page, a menu, or a control that the computer can open here, so it does not guess where to go.",
  "no-start": "The computer does not know where this product starts, so it opens nothing there.",
  "other-product": "This step is in another product or surface (Microsoft Lists, SharePoint, Teams, Outlook, Excel, or a desktop app), and the computer opens only the product the lab is about.",
  admin: "This step is in an admin center or about a tenant or environment policy, and the computer never opens or changes those.",
});

/**
 * What a Learn slot of a product should do. `kind` is "start" (where the procedure starts) or "result" (what it ends on).
 * @returns {{ok: true, portal: object, screen: {id: string, label: string}, steps: object[], landmarks: string[], extra: string[], verified: boolean, via: "screen"|"labels"}
 *   | {ok: false, reason: "changes-first"|"no-path"|"no-start"|"other-product"|"admin", detail: string}}
 */
export function planLearnShot({ productId, learnRoots = [], kind = "start", text = "" } = {}) {
  const portal = makerPortalFor(productId, learnRoots) || MAKER_PORTALS[OWN_PRODUCT_PORTAL[productId]] || null;
  if (!portal) return { ok: false, reason: "no-start", detail: REASON_DETAIL["no-start"] };
  const sentence = normalizeStep(text);
  // Names that create, change, or publish something are never followed (the safety rules refuse them too); only the others are.
  const labels = stepLabels(text).filter((label) => !blockedLabelReason(label));
  const screen = screenForStep(portal, text);
  const result = kind === "result";
  // The result of a procedure is a state the procedure made. A sentence that does something is never reached by looking.
  if (result && CHANGE_RE.test(sentence)) return { ok: false, reason: "changes-first", detail: REASON_DETAIL["changes-first"] };
  if (!screen) {
    for (const [reason, re] of OTHER_SURFACES) if (re.test(sentence)) return { ok: false, reason, detail: REASON_DETAIL[reason] };
    // A sentence that adds, types, names, or sets something names the controls it works on, not a screen to open: they are never followed.
    if (CHANGE_RE.test(sentence)) return { ok: false, reason: "changes-first", detail: REASON_DETAIL["changes-first"] };
    // A step that names controls only: they are followed by name, and the picture is never proved.
    if (labels.length) {
      const steps = labels.slice(0, 3).map((label, index) => ({
        id: `follow-${index + 1}`,
        action: "follow",
        intent: "navigate",
        say: `Opening ${label}`,
        optional: true,
        target: { name: label, within: "any" },
        timeoutMs: 8000,
        findMs: 5000,
      }));
      return { ok: true, portal, screen: { id: "path", label: labels.join(" > ") }, steps, landmarks: labels.slice(-2), extra: labels, verified: false, via: "labels" };
    }
    return CHANGE_RE.test(sentence) ? { ok: false, reason: "changes-first", detail: REASON_DETAIL["changes-first"] } : { ok: false, reason: "no-path", detail: REASON_DETAIL["no-path"] };
  }
  const extra = labels.filter((label) => !normalizeText(screen.label).includes(normalizeText(label)) && !screen.landmarks.some((l) => normalizeText(l) === normalizeText(label)));
  // A screen read on the real tenant proves where a procedure STARTS. What it ENDS on is a state the procedure made, which no list of names proves, so a result is always looked at.
  return { ok: true, portal, screen: { id: screen.id, label: screen.label }, steps: screen.steps.map(strip), landmarks: [...screen.landmarks], extra, verified: !result, via: "screen" };
}

/**
 * The plain note a picture of a Learn slot carries: what the computer opened, what it saw of the labels it looked for, and what to check.
 * @param {{portal: object, screen: {label: string}, verified: boolean}} plan
 * @param {{matched?: string[], missing?: string[]}} seen the landmarks found on the page and the ones not found
 */
export function learnNote(plan, { matched = [], missing = [] } = {}) {
  const where = `${plan.portal.label}${plan.screen?.id && plan.screen.id !== "home" ? `, ${plan.screen.label}` : ""}`;
  const saw = matched.length ? `It saw ${matched.map((m) => `“${m}”`).join(", ")}${missing.length ? ` and did not see ${missing.map((m) => `“${m}”`).join(", ")}` : ""}.` : missing.length ? `It did not see ${missing.map((m) => `“${m}”`).join(", ")}.` : "";
  const how = plan.verified
    ? `The lab's step names ${where}, which the computer has read in the real product.`
    : `The computer followed the names in the lab's step (${plan.screen.label}) without having seen that screen in the real product.`;
  return `${how} ${saw} Check that this is the screen the lab describes, then accept it or retake it.`.replace(/\s+/g, " ").trim();
}
