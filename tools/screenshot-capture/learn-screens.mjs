// The screens of the maker portals that are deeper than the start page, and how the companion reaches them without making anything in the tenant.
//
// Observed LIVE on the demo tenant (2026-12-18, 1440 by 900), control names and headings only, never page text:
//
//   - Power Apps Studio opens on a NEW, UNSAVED blank canvas app at `/e/<environment>/canvas?action=new-blank&form-factor=tablet`. Nothing is kept in the tenant until
//     someone presses Save, and the computer never does. The editor is drawn in a frame (an `authoring...powerapps.com` host), so its labels are in a child frame. It opens on a
//     "Welcome to Power Apps Studio" dialog (Skip closes it).
//   - The Power Automate flow designer opens on a NEW, UNSAVED flow at `/environments/<environment>/flows/new?v3=true`: "Untitled flow", "Add a trigger", Save, Test. Two
//     teaching callouts (Maybe later, Got it) sit over it.
//
// So no practice app and no practice flow is needed to photograph these two editors, and nothing is left behind to clean up.
//
// Pure data and functions: the plan reads the names and labels, and the companion builds the address from the page it is on, never from a plan.

const ENV_ID = /^[A-Za-z0-9][A-Za-z0-9-]{6,80}$/;

/** The kinds of new item the editors open for, by the normalized name `open-new` steps carry. */
export const NEW_ITEMS = Object.freeze({
  "canvas app": {
    id: "canvas-app",
    label: "a new blank canvas app in Power Apps Studio (not saved)",
    host: "make.powerapps.com",
    build: (env) => `https://make.powerapps.com/e/${env}/canvas?action=new-blank&form-factor=tablet`,
    // Names of the editor itself, in its frame: the Tree view, the Properties pane, and the command bar's Add data.
    ready: ["Tree view", "Properties"],
  },
  "cloud flow": {
    id: "cloud-flow",
    label: "a new cloud flow in the designer (not saved)",
    host: "make.powerautomate.com",
    build: (env) => `https://make.powerautomate.com/environments/${env}/flows/new?v3=true`,
    ready: ["Add a trigger"],
  },
});

/** The environment a maker portal page is in, from its address (`/environments/<id>/...` or `/e/<id>/...`), or null. */
export function environmentOf(url, host) {
  let parsed;
  try {
    parsed = new URL(String(url || ""));
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== host) return null;
  const segments = parsed.pathname.split("/").filter(Boolean);
  const at = segments.findIndex((s) => s === "environments" || s === "e");
  const env = at >= 0 ? segments[at + 1] : "";
  return env && ENV_ID.test(env) ? env : null;
}

/**
 * The address of the new-item page for a kind (`name` is the step's target name, such as "canvas app"), in the environment the current page is in.
 * @returns {string|null} null when the kind is unknown or the current page is not a page of that portal in an environment
 */
export function newItemAddress(name, currentUrl) {
  const kind = NEW_ITEMS[String(name || "").toLowerCase().replace(/[^a-z]+/g, " ").trim()];
  if (!kind) return null;
  const env = environmentOf(currentUrl, kind.host);
  return env ? kind.build(env) : null;
}

/** The notices that sit over these screens and what closes each, by the name on the button. A name that confirms, accepts, or starts something is never in the list. */
export const NOTICE_BUTTONS = Object.freeze(["Skip", "Maybe later", "Got it", "Dismiss", "Not now"]);
