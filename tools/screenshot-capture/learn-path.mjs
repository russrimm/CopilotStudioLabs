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
import { definingLabels, isGenericNavLabel, sanitizeExpectation } from "./screen-match.mjs";

export const LEARN_PATH_VERSION = 2;

const NAV_SUFFIX = ", press right arrow to navigate more options";

/** The names on the start pages of the maker portals that are not on any deeper screen: a picture that shows them is still the start page. */
const HOME_SIGNATURE = Object.freeze(["Learning for every level"]);

/** A menu of the canvas app editor, opened to show its list (never to pick from it). It follows the step that opens the editor. */
const menuStep = (id, name, { landmarks = [] } = {}) => ({
  id: `menu-${id}`,
  action: "open-menu",
  intent: "open",
  say: `Opening the ${name} menu of the editor`,
  target: { name, within: "any" },
  expect: landmarks.length ? { text: landmarks.slice(0, 2) } : undefined,
  timeoutMs: 15_000,
  findMs: 20_000,
});

/** A new, unsaved item in its editor (see learn-screens.mjs): a blank canvas app, a new cloud flow. Nothing is saved, and leaving the page discards it. */
const newItemStep = (id, name, { landmarks = [] } = {}) => ({
  id: `new-${id}`,
  action: "open-new",
  intent: "navigate",
  say: `Opening ${name === "canvas app" ? "a new blank canvas app in the editor" : "a new cloud flow in the designer"} (nothing is saved)`,
  target: { name, within: "any" },
  expect: landmarks.length ? { text: landmarks.slice(0, 2) } : undefined,
  timeoutMs: 60_000,
});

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
        start: true,
        aliases: ["sign in to power apps", "log in to power apps", "sign in to make powerapps com", "log in to make powerapps com", "go to make powerapps com", "open power apps", "power apps home", "home page", "home screen", "maker portal", "start with a design", "start with design", "start with data", "start with a plan", "welcome to power apps"],
        steps: [],
        landmarks: ["Start with design", "Start with data", "Start with a plan"],
      },
      {
        id: "create",
        label: "Create",
        aliases: ["select create", "create a blank canvas app", "create a blank app", "create a canvas app", "create a model driven app", "create an app", "create from blank", "blank canvas", "start with a page design", "start from design", "start from data", "start with data from", "select start with data", "select start with design", "select start with a design", "select start with a page design", "choose start with data", "choose start with design", "on the create an app page", "create an app page"],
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
        aliases: ["select tables", "go to tables", "tables page", "list of tables", "dataverse tables", "select dataverse", "select data", "in the tables area", "tables area"],
        steps: [navStep("tables", "Tables", { landmarks: ["Recommended"] })],
        landmarks: ["Recommended", "Custom"],
      },
      // The Dataverse table designer, on a new unsaved table (read live 2026-12-18): opened from the Tables page card; nothing is kept until Save and exit, which the computer never presses.
      {
        id: "table-designer",
        label: "the table designer",
        aliases: ["table designer", "select new table", "create a table", "create a new table", "create and edit tables", "start with a blank table", "new table", "blank table", "add a table"],
        steps: [navStep("tables", "Tables", { landmarks: ["Recommended"] }), cardStep("blank-table", "Start with a blank table", { landmarks: ["Existing table"] })],
        landmarks: ["Existing table", "Create relationships", "Save and exit"],
      },
      {
        id: "solutions",
        label: "Solutions",
        aliases: ["select solutions", "go to solutions", "open solutions", "solutions page", "solutions area", "list of solutions", "default solution"],
        steps: [navStep("solutions", "Solutions", { landmarks: ["Unmanaged"] })],
        landmarks: ["Unmanaged", "Managed"],
      },
      // The New solution panel (read live 2026-12-18): opened from the toolbar and cancelled after the picture.
      {
        id: "new-solution",
        label: "the New solution panel",
        aliases: ["select new solution", "choose new solution", "new solution", "create a solution", "create a new solution"],
        steps: [navStep("solutions", "Solutions", { landmarks: ["Unmanaged"] }), menuStep("new-solution", "New solution", { landmarks: ["Select a Publisher"] })],
        landmarks: ["Select a Publisher", "Add new publisher"],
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
      // The canvas app editor, on a new unsaved blank app (read live 2026-12-18: the editor is drawn in a frame; its names are the Tree view, the Properties pane, and the command bar).
      {
        id: "studio",
        label: "Power Apps Studio",
        aliases: ["power apps studio", "welcome to power apps studio", "authoring menu", "command bar", "tree view", "formula bar", "properties tab", "properties pane", "right hand pane", "open one for editing", "open it for editing", "for editing", "edit your app", "open the app", "open the app that you", "canvas app for editing", "select the screen", "select a control", "with screen1 selected", "screen1", "screen2"],
        steps: [newItemStep("canvas-app", "canvas app", { landmarks: ["Tree view", "Properties"] })],
        landmarks: ["Tree view", "Properties", "Add data"],
      },
      {
        id: "studio-new-screen",
        label: "the New screen menu of Power Apps Studio",
        aliases: ["select new screen", "choose new screen", "new screen and then select a screen layout", "select a screen layout", "screen layout", "add a new screen", "add a screen"],
        steps: [newItemStep("canvas-app", "canvas app", { landmarks: ["Tree view", "Properties"] }), menuStep("new-screen", "New screen", { landmarks: ["Layouts"] })],
        landmarks: ["Tree view", "Layouts", "Blank"],
      },
      {
        id: "studio-insert",
        label: "the Insert menu of Power Apps Studio",
        aliases: ["select insert", "choose insert", "insert menu", "insert pane", "insert a control", "add a control from the insert"],
        steps: [newItemStep("canvas-app", "canvas app", { landmarks: ["Tree view", "Properties"] }), menuStep("insert", "Insert", { landmarks: ["Recommended"] })],
        landmarks: ["Tree view", "Recommended", "Text input"],
      },
      {
        id: "studio-add-data",
        label: "the data source picker of Power Apps Studio",
        aliases: ["select add data", "choose add data", "add data pane", "data source picker", "select a data source", "add a data source", "connect to data"],
        steps: [newItemStep("canvas-app", "canvas app", { landmarks: ["Tree view", "Properties"] }), menuStep("add-data", "Add data", { landmarks: ["Create new tables"] })],
        landmarks: ["Tree view", "Create new tables", "Connectors"],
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
        start: true,
        aliases: ["sign in to power automate", "log in to power automate", "sign in to make powerautomate com", "log in to make powerautomate com", "go to make powerautomate com", "open power automate", "power automate home", "home page", "home screen", "welcome to power automate"],
        steps: [],
        landmarks: ["Create from blank", "Start from a template", "Learning for every level"],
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
      // The flow designer, on a new unsaved flow (read live 2026-12-18): the flow's name, the trigger to add, and Save and Test.
      {
        id: "flow-designer",
        label: "the cloud flow designer",
        aliases: ["flow designer", "the designer", "new designer", "add a trigger", "choose a trigger", "add an action", "add a new action", "new step", "the flow canvas", "open the flow for editing", "edit your flow"],
        steps: [newItemStep("cloud-flow", "cloud flow", { landmarks: ["Add a trigger"] })],
        landmarks: ["Add a trigger", "Untitled flow"],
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
    // Where the last alias the sentence holds ENDS: two screens that end a sentence together (the Home card "Start with data" and the step "select Start with data", which opens the Create page) are told apart by the longer phrase.
    let end = -1;
    let length = 0;
    for (const alias of screen.aliases) {
      const found = haystack.lastIndexOf(` ${alias} `);
      if (found < 0) continue;
      const stop = found + alias.length + 1;
      if (stop > end || (stop === end && alias.length > length)) {
        end = stop;
        length = alias.length;
      }
    }
    // A bold label that names the screen's own navigation item ("Select **Solutions**").
    const own = normalizeText(screen.label);
    if (own && labels.includes(own) && screen.steps.length) {
      const found = haystack.lastIndexOf(` ${own} `);
      if (found >= 0 && found + own.length + 1 > end) {
        end = found + own.length + 1;
        length = own.length;
      }
    }
    if (end < 0) continue;
    const better = !best || end > best.end || (end === best.end && (length > best.length || (length === best.length && screen.steps.length > best.screen.steps.length)));
    if (better) best = { screen, end, length };
  }
  return best?.screen || null;
}

// A step that only signs in to the product (or says to switch to the right environment) names no screen of its own: the first step that does is the one a picture shows.
const SIGN_IN_RE = /^(?:if you haven t already done so |if you haven t done so |first )?(?:sign in|log in|go to|browse to|navigate to|open|start)(?: to)?(?: the)?(?: microsoft)? (?:power apps|power automate|make powerapps com|make powerautomate com|maker portal)(?: maker portal| home page| home screen| website| site| portal)?/;
const ENVIRONMENT_ONLY_RE = /^(?:if necessary |if needed |if you need to )?(?:switch|change|select|choose)(?: to)?(?: the)? (?:appropriate|correct|right|your|target)? ?environment/;

/**
 * Split a step into its sign-in preamble and what it asks for next.
 * @returns {{preamble: boolean, rest: string}} `preamble` is true when the step says nothing beyond signing in; `rest` is the step without the sign-in clause (original words and bold markers kept)
 */
export function splitPreamble(text) {
  const original = String(text ?? "").trim();
  const plain = normalizeStep(original);
  const match = plain.match(SIGN_IN_RE);
  if (!match) return { preamble: false, rest: original };
  const tail = plain.slice(match[0].length).replace(/^(?:\s|and|then)+/, "").replace(/^\(?\s*/, "").trim();
  if (!tail || ENVIRONMENT_ONLY_RE.test(tail.replace(/^if necessary /, "if necessary "))) return { preamble: true, rest: "" };
  // The words after "and then" / "then", in the step's own spelling.
  const cut = original.search(/(?:,|;)?\s*(?:and\s+)?then\s+/i);
  const rest = cut >= 0 ? original.slice(cut).replace(/^[,;\s]*(?:and\s+)?then\s+/i, "").trim() : "";
  return rest ? { preamble: false, rest } : { preamble: false, rest: original };
}

const REASON_DETAIL = Object.freeze({
  "changes-first": "This screen shows the result of changes (something created, saved, published, or run), and the computer makes changes only in its own practice agent in Copilot Studio, so it does not make them here.",
  "no-path": "The lab's step does not name a page, a menu, or a control that the computer can open here, so it does not guess where to go.",
  "no-start": "The computer does not know where this product starts, so it opens nothing there.",
  "other-product": "This step is in another product or surface (Microsoft Lists, SharePoint, Teams, Outlook, Excel, or a desktop app), and the computer opens only the product the lab is about.",
  admin: "This step is in an admin center or about a tenant or environment policy, and the computer never opens or changes those.",
});

const stepList = (procedure) => (Array.isArray(procedure) ? procedure : []).map((s) => String(s ?? "").trim()).filter(Boolean).slice(0, 40);

/**
 * What a Learn slot of a product should do, and the screen its picture must show. `kind` is "start" (the screen the procedure's first real step opens) or "result" (what it ends on).
 *
 * `procedure` is the lab's numbered steps for the module. A start picture shows the screen of the FIRST step that does more than sign in: a lab whose step 1 says "Sign in to Power Apps" and
 * whose next step is about the editor needs a picture of the editor, not of the start page. Without the procedure only step 1 is known, so a step that only signs in cannot be told from a
 * procedure that is about signing in: its picture is never accepted as proved (it is saved for a person to look at).
 *
 * @returns {{ok: true, portal: object, screen: {id: string, label: string}, steps: object[], landmarks: string[], extra: string[], verified: boolean, via: "screen"|"labels", expectation: object}
 *   | {ok: false, reason: "changes-first"|"no-path"|"no-start"|"other-product"|"admin", detail: string}}
 */
export function planLearnShot({ productId, learnRoots = [], kind = "start", text = "", procedure = [] } = {}) {
  const portal = makerPortalFor(productId, learnRoots) || MAKER_PORTALS[OWN_PRODUCT_PORTAL[productId]] || null;
  if (!portal) return { ok: false, reason: "no-start", detail: REASON_DETAIL["no-start"] };
  const result = kind === "result";
  const steps = stepList(procedure);
  // The step whose screen the picture shows.
  let decisive = text;
  let startPageStep = false;
  const known = steps.length > 0;
  if (!result) {
    if (steps.length) {
      const index = steps.findIndex((s) => !splitPreamble(s).preamble);
      if (index >= 0) decisive = splitPreamble(steps[index]).rest;
      else {
        decisive = steps[0];
        startPageStep = true;
      }
    } else {
      const split = splitPreamble(text);
      if (split.preamble) startPageStep = true;
      else decisive = split.rest;
    }
  }
  const sentence = normalizeStep(decisive);
  // Names that create, change, or publish something are never followed (the safety rules refuse them too); only the others are. Every name the step marks is still a name to LOOK for on the picture.
  const seenLabels = stepLabels(decisive);
  const labels = seenLabels.filter((label) => !blockedLabelReason(label));
  const screen = startPageStep ? portal.screens.find((s) => s.start) : screenForStep(portal, decisive);
  // The result of a procedure is a state the procedure made. A sentence that does something is never reached by looking, and an editor's result is the app or flow that was built in it, not a new blank one.
  if (result && (CHANGE_RE.test(sentence) || /^(?:studio|flow-designer|table-designer|new-solution)/.test(screen?.id || ""))) return { ok: false, reason: "changes-first", detail: REASON_DETAIL["changes-first"] };
  if (!screen) {
    for (const [reason, re] of OTHER_SURFACES) if (re.test(sentence)) return { ok: false, reason, detail: REASON_DETAIL[reason] };
    // A sentence that adds, types, names, or sets something names the controls it works on, not a screen to open: they are never followed.
    if (CHANGE_RE.test(sentence)) return { ok: false, reason: "changes-first", detail: REASON_DETAIL["changes-first"] };
    // A step that names controls only: they are followed by name, and the picture is never proved.
    const named = definingLabels(labels, { max: 3 });
    if (named.length) {
      const follow = labels.slice(0, 3).map((label, index) => ({
        id: `follow-${index + 1}`,
        action: "follow",
        intent: "navigate",
        say: `Opening ${label}`,
        optional: true,
        target: { name: label, within: "any" },
        timeoutMs: 8000,
        findMs: 5000,
      }));
      const expectation = sanitizeExpectation({ screen: { id: "path", label: labels.join(" > ") }, deep: true, start: false, defining: named.slice(-2), absent: HOME_SIGNATURE, why: "The step names these controls but no screen the computer has read.", source: "step" });
      return { ok: true, portal, screen: { id: "path", label: labels.join(" > ") }, steps: follow, landmarks: expectation.defining, extra: labels, verified: false, via: "labels", expectation };
    }
    return { ok: false, reason: "no-path", detail: REASON_DETAIL["no-path"] };
  }
  const own = (list) => list.some((l) => normalizeText(l) === normalizeText(screen.label));
  // The step's own names that are not the screen's: shown on the picture when they are on the page, reported when they are not, never what decides a match.
  const extra = definingLabels(seenLabels.filter((label) => !own([label]) && !screen.landmarks.some((l) => normalizeText(l) === normalizeText(label))), { max: 4 });
  const deep = !screen.start;
  const expectation = sanitizeExpectation({
    screen: { id: screen.id, label: screen.label },
    deep,
    start: Boolean(screen.start),
    defining: screen.landmarks,
    focus: extra,
    absent: deep ? HOME_SIGNATURE : [],
    why: startPageStep ? "The lab's procedure only signs in to the product." : result ? "The screen the last step of the procedure ends on." : "The screen the first step of the procedure that does more than sign in opens.",
    source: known ? "procedure" : "step",
  });
  // A start page is the right picture only when the whole procedure is about it; with a single known step, a step that only signs in may be followed by the real work, so it is never proved.
  const proved = !result && !(startPageStep && !known);
  return { ok: true, portal, screen: { id: screen.id, label: screen.label }, steps: screen.steps.map(strip), landmarks: [...expectation.defining], extra, verified: proved, via: "screen", expectation };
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
    : `The computer could not prove that this is the screen the lab's step describes (${plan.screen.label}).`;
  return `${how} ${saw} Check that this is the screen the lab describes, then accept it or retake it.`.replace(/\s+/g, " ").trim();
}
