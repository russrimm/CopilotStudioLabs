// Masks account details and draws numbered callout markers on the live page,
// right before the companion takes a screenshot. Everything here is an overlay
// drawn on top of the page (nothing is typed, clicked, or edited in the tenant
// UI) and every overlay is removed again after the screenshot.

import {
  ACCOUNT_KEEP_SOURCE,
  ACCOUNT_REGION_SELECTORS,
  DATE_WORD_SOURCE,
  NAME_FROM_LABEL_SOURCE,
  NAME_SHAPE_SOURCE,
  NON_PERSON_HEADER_SOURCE,
  PEOPLE_KEEP_SOURCE,
  PEOPLE_LIST_HEADING_SOURCE,
  PERSON_HEADER_SOURCE,
  PERSON_HOOK_SOURCE,
  PERSON_MEDIA_SELECTORS,
  PERSON_PLACEHOLDER_SOURCE,
  PERSON_REGION_SELECTORS,
  RELATIVE_WORD_SOURCE,
  TIME_HEADER_SOURCE,
} from "./person-rules.mjs";

/** Controls that show who is signed in: the Microsoft 365 account manager, profile pictures, persona badges. */
export const ACCOUNT_CONTROL_SELECTORS = Object.freeze([
  "#O365_MainLink_Me",
  "#meControl",
  "#mectrl_main_trigger",
  "[id^='mectrl_']",
  "[data-testid='mectrl_headerPicture']",
  "[data-id='mectrl_headerPicture']",
  "[data-automation-id='meControl']",
  "[data-testid='AccountManager']",
  "[data-testid='account-manager']",
  "[data-testid*='persona' i]",
  "button[aria-label*='Account manager' i]",
  "[aria-label^='Account manager for']",
  "[aria-label^='Open account menu' i]",
  // The environment picker's label carries the environment's name ("Switch environment (current: <name>)").
  "[aria-label^='Switch environment' i]",
  "[aria-label*='current environment' i]",
  "button[aria-label*='profile' i][aria-label*='account' i]",
  // The side bar of Microsoft 365 Copilot ends with a button named "<the person>, Work account" (also School and Personal), which shows the signed-in person's name.
  "[aria-label$=', Work account' i]",
  "[aria-label$=', School account' i]",
  "[aria-label$=', Personal account' i]",
  "img[alt*='profile picture' i]",
  "[class*='userPhoto' i]",
  "[class*='AccountManager' i]",
  "[class*='ProfileButton' i]",
]);

/** Regular-expression sources (kept as strings so they can be sent into the page). */
export const UPN_SOURCE = "[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+";
export const TENANT_SOURCE = "[A-Za-z0-9-]+\\.onmicrosoft\\.com|[A-Za-z0-9-]+-admin\\.sharepoint\\.com|[A-Za-z0-9-]+-my\\.sharepoint\\.com";

const escapeRe = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One regular expression covering email addresses, tenant host names, and any extra terms to hide. */
export function buildSensitiveRegExp(terms = []) {
  const extra = terms.map((t) => String(t || "").trim()).filter((t) => t.length >= 3).map(escapeRe);
  return new RegExp([UPN_SOURCE, TENANT_SOURCE, ...extra].join("|"), "gi");
}

/** The pieces of `text` that must be hidden. */
export function findSensitiveSpans(text, terms = []) {
  const re = buildSensitiveRegExp(terms);
  const spans = [];
  const value = String(text ?? "");
  let match;
  while ((match = re.exec(value)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length, text: match[0] });
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return spans;
}

/** A greeting that names the signed-in person ("Hey Ada, ready to ...", "Welcome, Ada!", "Hello, Ada", "Good morning, Ada"): group 1 is the name. */
export const GREETING_SOURCE = "\\b(?:[Hh]ey|[Hh]i|[Hh]ello|[Ww]elcome(?: back)?|[Gg]ood (?:morning|afternoon|evening)),?\\s+(\\p{Lu}[\\p{L}'’.-]*(?:\\s+\\p{Lu}[\\p{L}'’.-]*)?)(?=\\s*[,!.?]|\\s*$)";

/** An account chip whose whole text names the person: "Work Ada", "Personal Ada Lovelace", "School Ada". */
export const ACCOUNT_CHIP_SOURCE = "^(?:Work|Personal|School)\\s+\\p{Lu}[\\p{L}'’.-]*(?:\\s+\\p{Lu}[\\p{L}'’.-]*)?$";

/** A license or plan chip beside the account ("M365 Copilot (Premium)", "Copilot (Pro)"). */
export const PLAN_CHIP_SOURCE = "^.{0,40}\\((?:Premium|Pro|Free|Basic|Plus|Business|Enterprise|Standard|Trial)\\)$";

/** An environment display name as the Power Platform shows it ("Contoso (default)"). */
export const ENVIRONMENT_NAME_SOURCE = "^.{1,60}\\s\\([Dd]efault\\)$";

/** The heading of a list of a person's own items or chats: Recent, Your recent, Last opened, Pinned, Chat history, the dated groups of a history. */
export const LIST_HEADING_SOURCE = "^(?:recents?|your recent(?: \\w+)?|recent (?:chats|agents|apps|items|files|conversations|searches)|recently (?:opened|used|visited)|last opened|pinned(?: chats| agents| items)?|chat history|conversation history|your chats|chats|conversations|yesterday|previous \\d+ days|last \\d+ days|earlier)$";

/** The heading of a list of a person's own items that only counts inside a navigation landmark (a side bar): Copilot's Projects. Elsewhere "Projects" is an ordinary page heading. */
export const NAV_LIST_HEADING_SOURCE = "^(?:projects|your projects)$";

/** Replace anything sensitive in a string (used before text is sent to the portal as evidence). */
export function scrubSensitiveText(text, terms = []) {
  return String(text ?? "")
    .replace(buildSensitiveRegExp(terms), "[hidden]")
    .replace(new RegExp(GREETING_SOURCE, "gu"), (whole, name) => `${whole.slice(0, whole.lastIndexOf(name))}[hidden]`)
    .replace(new RegExp(ACCOUNT_CHIP_SOURCE, "u"), "[hidden]")
    .replace(new RegExp(ENVIRONMENT_NAME_SOURCE, "u"), "[hidden]");
}

/**
 * Runs inside the page. Draws a solid block over every account control, over every piece of visible text that matches `pattern`, and
 * over the personal text a page shows beside the product: the name in a greeting ("Welcome, Ada!"), an account chip ("Work Ada"), a
 * license chip ("M365 Copilot (Premium)"), the environment's display name, a profile picture or initials avatar, and the items of
 * lists of the person's own things (Recent, Last opened, Pinned, chat history): the item text is covered and the layout stays.
 *
 * With `people` (the rules in person-rules.mjs) it also covers the names of people by role: the cells under a column whose header
 * means a person (Owner, Modified by, Last modified ...), a label's value (Owner: ...), people pickers, shared-with lists, personas,
 * comment authors, the name beside the account control, and any other place the page repeats a name it showed in one of those roles.
 *
 * With `watch` it keeps the page covered: every change to the page (a grid that is redrawn or virtualized, a row that scrolls in)
 * covers the blocks again in the same task, before the browser paints, until `clearOverlaysInPage` stops it. It waits two frames
 * before it answers, so that what the page draws right after it is covered too.
 *
 * Returns what it found and covered, including `people` (regions of names found), `peopleMasked` (regions fully covered),
 * `unrecognized` (a column or label of people in a layout it does not understand: it covers what it can and reports it), and `failed`
 * (1 when the people rules could not run or the page changed too often to keep covered). It must stay self-contained: Playwright
 * serializes it into the browser.
 */
export async function maskSensitiveInPage({ selectors, pattern, flags, greetingSource, chipSource, planSource, environmentSource, listHeadingSource, navListHeadingSource = "^$", people = null, watch = false }) {
  const FILL = "#6b7280";
  const KEY = Symbol.for("capture.redaction.watch");
  const HEADER = 150;
  const MAX_PASSES = 400;
  const MAX_SPENT_MS = 8000;
  const SKIP_TAG = /^(?:SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/;
  if (window[KEY]) window[KEY].stop();
  // Names the page showed in a role of a person; kept between passes, because a row that scrolled away can still be named elsewhere.
  const names = new Set();
  let blocks = [];
  const visible = (rect) => rect.width > 0 && rect.height > 0;
  const small = (rect) => rect.width * rect.height < innerWidth * innerHeight * 0.4;

  const pass = () => {
    for (const block of blocks) block.remove();
    blocks = [];
    let masked = 0;
    let controls = 0;
    let texts = 0;
    let lists = 0;
    let listsMasked = 0;
    let peopleFound = 0;
    let peopleMasked = 0;
    let unrecognized = 0;
    let failedPeople = 0;
    const covered = new Map();
    // Content that an ancestor clips (a row scrolled out of a grid's view, text cut off by an ellipsis) is not in the picture, so no block is drawn there.
    const styles = new Map();
    const styleOf = (el) => {
      let found = styles.get(el);
      if (!found) {
        const s = getComputedStyle(el);
        found = { clips: s.overflowX !== "visible" || s.overflowY !== "visible", position: s.position };
        styles.set(el, found);
      }
      return found;
    };
    const clipRect = (rect, from) => {
      let { left, top, right, bottom } = rect;
      let escaping = false;
      for (let el = from; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        const s = styleOf(el);
        if (escaping) {
          if (s.position === "static") continue;
          escaping = false;
        }
        if (s.clips) {
          const box = el.getBoundingClientRect();
          left = Math.max(left, box.left);
          top = Math.max(top, box.top);
          right = Math.min(right, box.right);
          bottom = Math.min(bottom, box.bottom);
        }
        if (s.position === "fixed") break;
        if (s.position === "absolute") escaping = true;
      }
      return right > left && bottom > top ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
    };
    const overlay = (rect, kind, source = null) => {
      const box = rect && source ? clipRect(rect, source) : rect;
      if (!box || box.width < 2 || box.height < 2) return false;
      if (box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) return false;
      const block = document.createElement("div");
      block.setAttribute("data-capture-overlay", kind);
      block.setAttribute("aria-hidden", "true");
      block.style.cssText =
        `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;` +
        `background:${FILL};z-index:2147483647;pointer-events:none;border-radius:4px;`;
      document.documentElement.appendChild(block);
      blocks.push(block);
      masked += 1;
      return true;
    };
    const coverNode = (node, start, end) => {
      const done = covered.get(node) || [];
      if (done.some(([from, to]) => from <= start && to >= end)) return true;
      done.push([start, end]);
      covered.set(node, done);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      let drawn = false;
      for (const rect of range.getClientRects()) drawn = overlay(rect, "text", node.parentElement) || drawn;
      return drawn;
    };

    const marked = new Set();
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (visible(rect) && small(rect) && !marked.has(node)) {
          marked.add(node);
          overlay(rect, "control");
          controls += 1;
        }
      }
    }

    // A profile picture or an initials avatar near the top right: a small round or square button, an image, or one to three letters.
    const everything = Array.from(document.querySelectorAll("button,[role='button'],a,div,span,img")).slice(0, 4000);
    for (const node of everything) {
      const rect = node.getBoundingClientRect();
      if (!visible(rect) || rect.top > 110 || rect.right < innerWidth - 240 || rect.width < 18 || rect.width > 64 || rect.height < 18 || rect.height > 64 || Math.abs(rect.width - rect.height) > 6) continue;
      if ([...marked].some((m) => m.contains(node) || node.contains(m))) continue;
      const style = getComputedStyle(node);
      const radius = parseFloat(style.borderTopLeftRadius) || 0;
      const round = /%/.test(style.borderTopLeftRadius) ? radius >= 40 : radius >= Math.min(rect.width, rect.height) * 0.4;
      const initials = /^[\p{L}]{1,3}$/u.test((node.textContent || "").trim()) && node.children.length === 0;
      const picture = node.tagName === "IMG" || (style.backgroundImage && style.backgroundImage !== "none");
      const isButton = node.tagName === "BUTTON" || node.getAttribute("role") === "button";
      if ((round && (initials || picture)) || (initials && isButton)) {
        marked.add(node);
        overlay(rect, "control");
        controls += 1;
      }
    }

    const re = new RegExp(pattern, flags);
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!parent || SKIP_TAG.test(parent.tagName)) continue;
      if (node.nodeValue && node.nodeValue.trim()) nodes.push(node);
    }
    for (const node of nodes) {
      const value = node.nodeValue;
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(value)) !== null) {
        if (coverNode(node, match.index, match.index + match[0].length)) texts += 1;
        if (match[0].length === 0) re.lastIndex += 1;
      }
    }
    for (const input of document.querySelectorAll("input, textarea")) {
      re.lastIndex = 0;
      if (input.value && re.test(String(input.value))) {
        overlay(input.getBoundingClientRect(), "input");
        texts += 1;
      }
    }
    // A greeting that names the signed-in person ("Hey Ada, ready to ..."): the name is covered, the rest stays.
    const greeting = new RegExp(greetingSource, "gu");
    for (const node of nodes) {
      const value = node.nodeValue;
      greeting.lastIndex = 0;
      let match;
      while ((match = greeting.exec(value)) !== null) {
        const at = match.index + match[0].lastIndexOf(match[1]);
        if (coverNode(node, at, at + match[1].length)) texts += 1;
      }
    }

    // Chips beside the account: the whole short text names the person, the plan, or the environment, so all of it is covered.
    const chip = new RegExp(chipSource, "u");
    const plan = new RegExp(planSource, "u");
    const environment = new RegExp(environmentSource, "u");
    for (const node of nodes) {
      const text = node.nodeValue.trim();
      if (text.length > 64) continue;
      const top = node.parentElement.getBoundingClientRect().top;
      if ((chip.test(text) && top < HEADER) || (plan.test(text) && top < HEADER + 60) || (environment.test(text) && top < HEADER)) {
        if (coverNode(node, 0, node.nodeValue.length)) texts += 1;
      }
    }

    // Lists of the person's own items: cover the item text and keep the layout (the heading, the rows, and the spacing stay).
    const headingRe = new RegExp(listHeadingSource, "i");
    const navHeadingRe = new RegExp(navListHeadingSource, "i");
    const HEADING_TAG = /^H[1-6]$/;
    const isHeading = (el) => HEADING_TAG.test(el.tagName) || el.getAttribute("role") === "heading";
    const KEEP = /^(?:see all|view all|show more|show less|more|clear|new chat|new agent|new project|add project(?: here)?|search|filter)$/i;
    const issues = new Set();
    const coverTexts = (container, from, stopAtHeading = true, keep = KEEP, headingMatch = headingRe) => {
      let found = 0;
      let drawn = false;
      let started = !from;
      const inner = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      while (inner.nextNode()) {
        const node = inner.currentNode;
        const value = node.nodeValue;
        if (!value || !value.trim()) continue;
        if (!started) {
          if (node === from) started = true;
          continue;
        }
        const parent = node.parentElement;
        if (!parent || SKIP_TAG.test(parent.tagName)) continue;
        if (stopAtHeading && parent !== from.parentElement && isHeading(parent) && !headingMatch.test(value.trim())) break;
        if (keep.test(value.trim())) continue;
        found += 1;
        drawn = coverNode(node, 0, value.length) || drawn;
      }
      return { found, drawn };
    };
    const IN_TABLE = "td,th,[role='cell'],[role='gridcell'],[role='columnheader']";
    // The items under a list heading: null for a heading inside a table (a table's own column heading and its cells are handled with the table).
    const listUnder = (node, keep, headingMatch) => {
      const heading = node.parentElement;
      if (heading.closest(IN_TABLE)) return null;
      let container = heading.parentElement;
      for (let up = 0; up < 4 && container && container !== document.body; up += 1) {
        const items = container.querySelectorAll("li,[role='listitem'],[role='option'],[role='treeitem'],a[href],tr,[role='row'],button");
        const count = Array.from(items).filter((el) => !heading.contains(el)).length;
        if (count >= 2) break;
        container = container.parentElement;
      }
      // A heading with no items under it (an empty Recent list) has nothing to hide. A list too big to cover safely is left, and counted as not hidden.
      const coverable = container && container !== document.body && small(container.getBoundingClientRect());
      return coverable ? coverTexts(container, node, true, keep, headingMatch) : { found: 1, drawn: false };
    };
    // The rows that follow a list heading, read in the order the page shows them, wherever they sit in the page's markup: a heading in a side bar is often several wrappers away from its
    // rows, so the nearest wrapper that holds two items is not always the list. A row is a link, a list item, a tree item, or an option; the walk stops at the next list heading, at
    // a control that is not a row (the footer of a side bar), and at any other text. It reports whether it ended somewhere that proves the list is over, and how many of the rows
    // that are in the picture it covered.
    const LANDMARK = "nav,[role='navigation'],aside,[role='complementary']";
    const ROW = "a[href],[role='link'],li,[role='listitem'],[role='treeitem'],[role='option'],[role='menuitem']";
    const CONTROL = "button,[role='button'],input,select,summary,[role='switch'],[role='tab']";
    // Whether the text of a node is in the picture: it has a box (a hidden element has none), what an ancestor clips is left out, and the box is inside the window.
    const textBox = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return clipRect(range.getBoundingClientRect(), node.parentElement);
    };
    const inPictureBox = (box) => Boolean(box) && box.width >= 2 && box.height >= 2 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
    const inPicture = (node) => inPictureBox(textBox(node));
    // Text that a block already covers (the account button at the foot of a side bar, with its initials, its name, and its plan): nothing of it shows, and it is not a row.
    const alreadyCovered = (box) =>
      Boolean(box) &&
      blocks.some((block) => {
        const r = block.getBoundingClientRect();
        const w = Math.min(box.right, r.right) - Math.max(box.left, r.left);
        const h = Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top);
        return w > 0 && h > 0 && w * h >= 0.9 * box.width * box.height;
      });
    // An account control (the account manager, a profile picture, a button named "<person>, Work account") is where a side bar's list of chats ends.
    const isAccountControl = (el) =>
      selectors.some((selector) => {
        try {
          return Boolean(el.closest(selector));
        } catch {
          return false;
        }
      });
    const HEADINGS = "h1,h2,h3,h4,h5,h6,[role='heading']";
    const tagCode = (el) => String(el.tagName || "x").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 16) || "x";
    const rowsAfter = (headNode, scope) => {
      const out = { found: 0, viewFound: 0, viewCovered: 0, clean: false, end: "" };
      let stopped = false;
      const stop = (clean, end) => {
        out.clean = clean;
        out.end = end;
        stopped = true;
      };
      // Whether the next text that shows after position `from` is a row (a heading between two groups of rows is a label of the list, not its end).
      const rowFollows = (from) => {
        for (let j = from + 1; j < nodes.length; j += 1) {
          const next = nodes[j];
          const nextText = next.nodeValue.trim();
          if (KEEP.test(nextText) || !inPicture(next)) continue;
          return !headingRe.test(nextText) && !navHeadingRe.test(nextText) && Boolean(next.parentElement.closest(ROW)) && !next.parentElement.closest(HEADINGS) && (!scope || scope.contains(next));
        }
        return false;
      };
      for (let i = nodes.indexOf(headNode) + 1; i < nodes.length; i += 1) {
        if (out.found >= 80) {
          stop(false, "walk-capped");
          break;
        }
        const node = nodes[i];
        const text = node.nodeValue.trim();
        const parent = node.parentElement;
        if (scope && !scope.contains(node)) {
          stop(true, "left-landmark");
          break;
        }
        if (headingRe.test(text) || navHeadingRe.test(text)) {
          stop(true, "next-list");
          break;
        }
        if (KEEP.test(text)) continue;
        const inHeading = Boolean(parent.closest(HEADINGS));
        if (!parent.closest(ROW)) {
          const box = textBox(node);
          // Text nobody can see (hidden, a screen reader's live region, scrolled out) is not part of the picture, and text a block already covers is not a row.
          if (!inPictureBox(box) || alreadyCovered(box)) continue;
          if (isAccountControl(parent)) {
            stop(true, "account-control");
            break;
          }
          const control = inHeading ? null : parent.closest(CONTROL);
          if (control) {
            // A symbol, or a button inside a row that has one link, belongs to that row. A button with a word of its own among many links (Settings and more, an account button) is the footer of a side bar: the list is over.
            const links = control.parentElement ? control.parentElement.querySelectorAll("a[href],[role='link']").length : 0;
            if (!/\p{L}{3,}/u.test(text) || links === 1) continue;
            stop(true, "control");
            break;
          }
          if (inHeading) {
            // Inside a side bar a heading between two groups of rows labels the group (Last month): the rows after it are part of the list. Anywhere else, rows right after a heading are not
            // taken for part of it (a heading and a list of the page's own content), so the end is not proven; a heading with other content after it is where the list ends.
            if (rowFollows(i)) {
              if (scope) continue;
              stop(false, "heading-then-rows");
              break;
            }
            stop(true, "heading");
            break;
          }
          // Any other text (a paragraph, a label) may or may not belong to the list, so the list is not proven to be over.
          stop(false, `text-in-${tagCode(parent)}`);
          break;
        }
        const visibleNow = inPicture(node);
        const drawn = coverNode(node, 0, node.nodeValue.length);
        out.found += 1;
        if (visibleNow) {
          out.viewFound += 1;
          if (drawn) out.viewCovered += 1;
        }
      }
      // The page ended: nothing follows the last row.
      if (!stopped) {
        out.clean = true;
        out.end = "end-of-page";
      }
      return out;
    };
    const rowsUnder = (node) => {
      const scope = node.parentElement.closest(LANDMARK);
      const bounded = rowsAfter(node, scope);
      // Rows that sit outside the landmark that holds the heading (a heading in one region, its list in the next) are looked for in the page.
      return scope && !bounded.found ? rowsAfter(node, null) : bounded;
    };
    for (const node of nodes) {
      const text = node.nodeValue.trim();
      const isList = headingRe.test(text);
      // "Projects" is a list of the person's own items in a side bar (Copilot), and a page heading elsewhere (the Foundry projects list), so it counts only inside a navigation landmark.
      const isNavList = !isList && navHeadingRe.test(text) && Boolean(node.parentElement.closest(LANDMARK)) && !node.parentElement.closest(IN_TABLE);
      if (!isList && !isNavList) continue;
      const old = isList ? listUnder(node, KEEP, headingRe) : null;
      if (isList && !old) continue;
      const walk = rowsUnder(node);
      const oldFound = Boolean(old && old.found);
      // An empty list (a heading with only its own action under it, such as Add project here, before the next heading) has no rows to hide.
      if (!walk.viewFound && !oldFound) continue;
      // A list that is not in the picture (a hidden one, one scrolled out of the window) has nothing to hide there.
      if (!walk.viewFound && !inPicture(node) && !(old && old.drawn)) continue;
      // Which list it is, for the trace: the first word of its own heading (a fixed list of words, never a page's text).
      const kind = String(text.toLowerCase().match(/^[a-z]+/)?.[0] || "list").slice(0, 12);
      lists += 1;
      let masked;
      let code = "";
      if (walk.viewFound) {
        masked = walk.viewCovered === walk.viewFound && (walk.clean || Boolean(old && old.drawn));
        if (walk.viewCovered < walk.viewFound) code = `${kind}-rows-not-covered`;
        else if (!masked) code = `${kind}-ended-${walk.end}`;
      } else {
        masked = Boolean(old.drawn);
        if (!masked) code = `${kind}-no-rows-reached`;
      }
      if (masked) listsMasked += 1;
      else issues.add(code.replace(/[^a-z0-9-]/g, "-").slice(0, 40));
    }
    // A table that lists the person's agents or files by when they were last opened: every body cell is covered, the header stays.
    for (const table of document.querySelectorAll("table,[role='grid'],[role='table']")) {
      const heads = Array.from(table.querySelectorAll("th,[role='columnheader']"));
      if (!heads.some((h) => /^last opened$/i.test((h.textContent || "").replace(/\s+/g, " ").trim()))) continue;
      let found = 0;
      let drawn = false;
      for (const cell of table.querySelectorAll("td,[role='gridcell'],[role='cell']")) {
        const cellWalker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        while (cellWalker.nextNode()) {
          const node = cellWalker.currentNode;
          if (node.nodeValue && node.nodeValue.trim()) {
            found += 1;
            drawn = coverNode(node, 0, node.nodeValue.length) || drawn;
          }
        }
      }
      if (!found) continue;
      lists += 1;
      if (drawn) listsMasked += 1;
    }
    // A navigation or list the page itself names as the person's recent items or chat history.
    for (const region of document.querySelectorAll("[aria-label]")) {
      if (!/\b(?:chat history|recent chats|recent items|recent agents|conversation history|pinned chats)\b/i.test(region.getAttribute("aria-label") || "")) continue;
      if (!visible(region.getBoundingClientRect()) || !small(region.getBoundingClientRect())) continue;
      const result = coverTexts(region, null, false);
      if (!result.found) continue;
      lists += 1;
      if (result.drawn) listsMasked += 1;
    }

    // People, by role. Nothing here knows a name: a column whose header means a person, a label that names one, a picker, a persona, a
    // list of who has access, the name beside the account control, and the places the page repeats a name it showed in one of those roles.
    if (people) {
      try {
        const rx = (source, f = "u") => new RegExp(source, f);
        const personRe = rx(people.personHeader);
        const timeRe = rx(people.timeHeader);
        const nonPersonRe = rx(people.nonPersonHeader);
        const placeholderRe = rx(people.placeholder, "iu");
        const dateWordRe = rx(people.dateWord, "iu");
        const relativeRe = rx(people.relativeWord, "iu");
        const nameShape = rx(people.nameShape);
        const peopleHeadingRe = rx(people.listHeading);
        const peopleKeepRe = rx(people.keep, "iu");
        const accountKeepRe = rx(people.accountKeep, "iu");
        const fromLabelRe = rx(people.nameFromLabel, "iu");
        const hookRe = rx(people.hook, "i");
        const mediaSelector = people.media.join(",");
        const GRID = "table,[role='grid'],[role='table'],[role='treegrid'],.ag-root,.ms-DetailsList";
        const HEAD = "th,[role='columnheader'],.ag-header-cell";
        const CONTROL = "button,[role='button'],[role='tab'],[role='menuitem'],[role='option'],option,select,summary";

        const norm = (text) => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        const boxOf = (node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return clipRect(range.getBoundingClientRect(), node.parentElement) || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        };
        const inView = (rect) => rect.width > 1 && rect.height > 1 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
        const overlapX = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const textNodesIn = (root) => {
          const out = [];
          const inner = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          while (inner.nextNode()) {
            const node = inner.currentNode;
            if (node.parentElement && !SKIP_TAG.test(node.parentElement.tagName) && node.nodeValue && node.nodeValue.trim()) out.push(node);
          }
          return out;
        };
        // A region is one place that names people (a column, a picker, a label's value); it counts as covered when every visible piece of it was.
        const region = (work) => {
          const tally = { found: 0, drawn: 0 };
          work(tally);
          if (!tally.found) return;
          peopleFound += 1;
          if (tally.drawn >= tally.found) peopleMasked += 1;
        };
        const cover = (tally, node, start, end) => {
          if (!inView(boxOf(node))) return;
          tally.found += 1;
          if (coverNode(node, start, end)) tally.drawn += 1;
        };
        const noteName = (text) => {
          const t = String(text).trim();
          if (t.length >= 5 && t.length <= 60 && /\s/.test(t) && nameShape.test(t)) names.add(t);
        };
        const trimmed = (node) => {
          const value = node.nodeValue;
          return [value.length - value.trimStart().length, value.trimEnd().length];
        };
        const coverPerson = (tally, node) => {
          const text = node.nodeValue.trim();
          if (placeholderRe.test(text)) return;
          noteName(text);
          const [start, end] = trimmed(node);
          cover(tally, node, start, end);
        };
        // The parts of a time column's text that are not a date, a time, or a relative time ("Nov 5, 2025 by Ada Lovelace": the name).
        const timeSpans = (value) => {
          const tokens = [];
          const tokenRe = /\S+/g;
          let match;
          while ((match = tokenRe.exec(value)) !== null) tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
          const word = (t) => t.text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
          const dated = tokens.some((t) => /\d/.test(t.text) || relativeRe.test(word(t)));
          const spans = [];
          let open = null;
          for (const t of tokens) {
            const w = word(t);
            if (!/\p{L}/u.test(t.text) || /\d/.test(t.text) || w === "by" || (dated && (dateWordRe.test(w) || dateWordRe.test(`${w}.`)))) {
              open = null;
              continue;
            }
            if (open) open.end = t.end;
            else {
              open = { start: t.start, end: t.end };
              spans.push(open);
            }
          }
          return spans.map((s) => [s.start, s.end]);
        };
        const coverTime = (tally, node) => {
          for (const [start, end] of timeSpans(node.nodeValue)) {
            noteName(node.nodeValue.slice(start, end));
            cover(tally, node, start, end);
          }
        };
        const coverKind = (tally, node, kind) => (kind === "person" ? coverPerson(tally, node) : coverTime(tally, node));
        const headerText = (cell) => {
          const parts = [];
          for (const node of textNodesIn(cell)) {
            if (node.parentElement.closest("[aria-hidden='true']")) continue;
            const box = boxOf(node);
            if (box.width > 1 && box.height > 1) parts.push(node.nodeValue.trim());
          }
          return parts.join(" ") || cell.getAttribute("aria-label") || cell.getAttribute("title") || "";
        };
        // What a header or a label means: "skip" (never a person), "person", "time" (a date that may also name who did it), or null.
        const classify = (text) => {
          const h = norm(String(text).replace(/:\s*$/, "").replace(/\b(?:sorted|sort|filtered|filter|column header|press|click)\b.*$/i, ""));
          if (!h || h.length > 40) return null;
          if (nonPersonRe.test(h)) return "skip";
          if (personRe.test(h)) return "person";
          if (timeRe.test(h)) return "time";
          return null;
        };
        const mediaDone = [];
        const coverMedia = (tally, el) => {
          if (mediaDone.some((done) => done.contains(el))) return;
          const box = el.getBoundingClientRect();
          if (!inView(box) || box.width > 96 || box.height > 96) return;
          mediaDone.push(el);
          tally.found += 1;
          if (overlay(box, "person", el.parentElement)) tally.drawn += 1;
        };

        // Tables and grids (table, ARIA grid, Fluent DetailsList, ag-grid): the cells under a column whose header means a person.
        // A cell belongs to a column by where it is drawn, so it works for any structure and again after the grid is redrawn.
        const grids = new Map();
        for (const cell of document.querySelectorAll(HEAD)) {
          const rect = cell.getBoundingClientRect();
          if (!visible(rect)) continue;
          const row = cell.closest("tr,[role='row'],.ag-header-row");
          const root = cell.closest(GRID) || (row && row.parentElement && row.parentElement.parentElement);
          if (!root || root === document.body || root === document.documentElement) continue;
          if (!grids.has(root)) grids.set(root, []);
          grids.get(root).push({ cell, rect });
        }
        for (const [root, cells] of grids) {
          const columns = [];
          let headerTop = Infinity;
          for (const { cell, rect } of cells) {
            headerTop = Math.min(headerTop, rect.top);
            const kind = classify(headerText(cell));
            if (kind === "person" || kind === "time") columns.push({ kind, left: rect.left, right: rect.right });
          }
          if (!columns.length) continue;
          // The cells under the header: in the grid itself or, when the header is drawn apart from its rows (a sticky header), in the block around it.
          const cellsUnder = (scope) => {
            const found = [];
            for (const node of textNodesIn(scope)) {
              const parent = node.parentElement;
              const owner = parent.closest(GRID);
              if (parent.closest(HEAD) || (owner && owner !== root && grids.has(owner))) continue;
              const rect = boxOf(node);
              if (!inView(rect) || rect.top < headerTop - 2) continue;
              const column = columns.find((c) => overlapX(rect, c) >= Math.min(rect.width, c.right - c.left) * 0.5);
              if (!column) continue;
              const cellEl = parent.closest("td,[role='gridcell'],[role='cell'],[role='rowheader']");
              // A cell that spans several columns (a group heading) is not a cell of this column.
              if (cellEl && cellEl.getBoundingClientRect().width > (column.right - column.left) * 1.6 + 8) continue;
              found.push({ node, column });
            }
            return found;
          };
          let scope = root;
          let under = cellsUnder(scope);
          for (let up = 0; up < 3 && !under.length && scope.parentElement && scope.parentElement !== document.body; up += 1) {
            scope = scope.parentElement;
            under = cellsUnder(scope);
          }
          region((tally) => {
            for (const { node, column } of under) coverKind(tally, node, column.kind);
            for (const el of scope.querySelectorAll(mediaSelector)) {
              const box = el.getBoundingClientRect();
              const middle = box.left + box.width / 2;
              if (el.closest(HEAD) || box.top < headerTop - 2 || !columns.some((c) => c.kind === "person" && middle >= c.left && middle <= c.right)) continue;
              coverMedia(tally, el);
            }
          });
        }

        // The items under a heading that names a list of people (Shared with, Members): names and addresses are covered, roles and actions stay.
        for (const node of nodes) {
          if (!peopleHeadingRe.test(norm(node.nodeValue)) || node.parentElement.closest(HEAD)) continue;
          const result = listUnder(node, peopleKeepRe, peopleHeadingRe);
          if (!result || !result.found) continue;
          peopleFound += 1;
          if (result.drawn) peopleMasked += 1;
        }

        // Places the page marks as people: pickers, persona and author parts, the account menu and the controls around it.
        const keepFor = new Map();
        const mark = (el, keep) => {
          if (!keepFor.has(el)) keepFor.set(el, keep);
        };
        for (const selector of people.accountSelectors) {
          try {
            for (const el of document.querySelectorAll(selector)) mark(el, accountKeepRe);
          } catch {
            // A selector the browser does not know is skipped.
          }
        }
        for (const selector of people.regionSelectors) {
          try {
            for (const el of document.querySelectorAll(selector)) mark(el, peopleKeepRe);
          } catch {
            // A selector the browser does not know is skipped.
          }
        }
        for (const el of Array.from(document.querySelectorAll("[class],[data-testid],[data-automation-id]")).slice(0, 6000)) {
          if (hookRe.test(`${el.getAttribute("class") || ""} ${el.getAttribute("data-testid") || ""} ${el.getAttribute("data-automation-id") || ""}`)) mark(el, peopleKeepRe);
        }
        const accepted = [];
        const ordered = [...keepFor.keys()].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
        for (const el of ordered) {
          const rect = el.getBoundingClientRect();
          if (!visible(rect) || !small(rect) || el.closest("[data-capture-overlay]")) continue;
          if (accepted.some((a) => a.contains(el)) || [...marked].some((m) => m.contains(el))) continue;
          accepted.push(el);
          const keep = keepFor.get(el);
          region((tally) => {
            for (const node of textNodesIn(el)) {
              const text = node.nodeValue.trim();
              if (keep.test(text) || placeholderRe.test(text)) continue;
              noteName(text);
              const [start, end] = trimmed(node);
              cover(tally, node, start, end);
            }
            for (const media of el.querySelectorAll(mediaSelector)) coverMedia(tally, media);
            for (const field of [el, ...el.querySelectorAll("input,textarea")]) {
              if (/^(?:INPUT|TEXTAREA)$/.test(field.tagName) && field.value && inView(field.getBoundingClientRect())) {
                tally.found += 1;
                if (overlay(field.getBoundingClientRect(), "input", field.parentElement)) tally.drawn += 1;
              }
            }
          });
        }

        // The signed-in person's own name: said by the label of an account control or a picture ("Account manager for ..."), and drawn beside the control.
        for (const el of Array.from(document.querySelectorAll("[aria-label],[title],img[alt]")).slice(0, 3000)) {
          const match = fromLabelRe.exec(el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "");
          if (match) noteName(match[1]);
        }
        let viewCache = null;
        const view = () => {
          if (!viewCache) {
            viewCache = [];
            for (const node of nodes) {
              const box = boxOf(node);
              if (inView(box)) viewCache.push({ node, box });
            }
          }
          return viewCache;
        };
        for (const control of marked) {
          const box = control.getBoundingClientRect();
          if (box.top > HEADER) continue;
          region((tally) => {
            for (const { node, box: textBox } of view()) {
              const text = node.nodeValue.trim();
              if (control.contains(node) || !/\s/.test(text) || !nameShape.test(text)) continue;
              if (Math.abs(textBox.top + textBox.height / 2 - (box.top + box.height / 2)) < 28 && textBox.right <= box.left + 8 && box.left - textBox.right < 320) {
                noteName(text);
                const [start, end] = trimmed(node);
                cover(tally, node, start, end);
              }
            }
          });
        }

        // A label that names a person beside its value ("Owner  Ada Lovelace"), and a column of people in a layout that is not a table. The value
        // and the column are covered; the column is also reported as not understood, so the picture is saved for review.
        const interactive = (node) => Boolean(node.parentElement.closest(CONTROL));
        const labelLike = (text) => /:\s*$/.test(text) || classify(text) !== null;
        for (const node of nodes) {
          const text = node.nodeValue.trim();
          if (text.length > 40) continue;
          const kind = classify(text);
          if (kind !== "person" && kind !== "time") continue;
          if (node.parentElement.closest(HEAD) || interactive(node) || peopleHeadingRe.test(norm(text))) continue;
          const box = boxOf(node);
          if (!inView(box)) continue;
          const others = view().filter((v) => v.node !== node && !v.node.parentElement.closest(HEAD) && !interactive(v.node));
          // The values lined up under a text, a row at a time (the column a header would head): the same left edge or the same center.
          const alignedBelow = (from) => {
            const found = others
              .filter((v) => v.box.top >= from.bottom - 2 && v.box.top - from.bottom < 700 && (Math.abs(v.box.left - from.left) < 12 || Math.abs(v.box.left + v.box.width / 2 - (from.left + from.width / 2)) < 12) && !labelLike(v.node.nodeValue.trim()))
              .sort((a, b) => a.box.top - b.box.top);
            const rows = [];
            for (const v of found) {
              const last = rows[rows.length - 1];
              if (last && Math.abs(last.top - v.box.top) < 6) last.items.push(v);
              else if (!last || v.box.top - last.bottom < 140) rows.push({ top: v.box.top, bottom: v.box.bottom, items: [v] });
              else break;
            }
            return rows;
          };
          const middle = box.top + box.height / 2;
          const peers = others.filter((v) => Math.abs(v.box.top + v.box.height / 2 - middle) < Math.max(box.height, v.box.height) * 0.7 && v.node.nodeValue.trim().length <= 40);
          // A header row: the text has values under it, and so has another text on its row.
          const rows = alignedBelow(box);
          if (rows.length >= 2 && peers.some((p) => alignedBelow(p.box).length >= 2)) {
            unrecognized += 1;
            region((tally) => {
              for (const row of rows) for (const v of row.items) coverKind(tally, v.node, kind);
            });
            continue;
          }
          const sameRow = others
            .filter((v) => Math.abs(v.box.top + v.box.height / 2 - middle) < Math.max(box.height, v.box.height) * 0.7 && v.box.left >= box.right - 2 && v.box.left - box.right < 360 && !labelLike(v.node.nodeValue.trim()))
            .sort((a, b) => a.box.left - b.box.left);
          const nextLine = others
            .filter((v) => v.box.top >= box.bottom - 2 && v.box.top - box.bottom < 28 && Math.abs(v.box.left - box.left) < 40 && !labelLike(v.node.nodeValue.trim()))
            .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);
          const values = [];
          for (const v of sameRow.length ? sameRow : nextLine.slice(0, 1)) {
            const last = values[values.length - 1];
            if (!last || v.box.left - last.box.right < 28 || Math.abs(v.box.top - last.box.top) < 6) values.push(v);
            else break;
          }
          if (!values.length) continue;
          region((tally) => {
            for (const v of values) coverKind(tally, v.node, kind);
          });
        }

        // Anywhere else the page repeats a name it showed in one of those roles (a comment, a details pane, a tooltip).
        if (names.size) {
          const known = [...names].map((n) => n.toLowerCase());
          region((tally) => {
            for (const node of nodes) {
              const lower = node.nodeValue.toLowerCase();
              for (const name of known) {
                let at = lower.indexOf(name);
                while (at !== -1) {
                  if (!/\p{L}/u.test(lower[at - 1] || "") && !/\p{L}/u.test(lower[at + name.length] || "")) cover(tally, node, at, at + name.length);
                  at = lower.indexOf(name, at + name.length);
                }
              }
            }
          });
        }
      } catch {
        failedPeople = 1;
      }
    }
    return { masked, controls, texts, lists, listsMasked, people: peopleFound, peopleMasked, unrecognized, failed: failedPeople, listIssues: [...issues] };
  };

  // Keeping the page covered: any change covers again in the same task (a microtask runs before the browser paints), so no frame
  // that reaches the picture shows a name the blocks no longer cover.
  let result = pass();
  if (!watch) return result;
  let observer = null;
  let scheduled = false;
  let stopped = false;
  let passes = 1;
  let spent = 0;
  let overloaded = false;
  const observe = () => observer.observe(document, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden", "aria-hidden", "aria-expanded", "aria-selected", "aria-rowindex", "aria-colindex"] });
  const refresh = () => {
    scheduled = false;
    if (stopped) return;
    observer.disconnect();
    passes += 1;
    if (passes > MAX_PASSES || spent > MAX_SPENT_MS) {
      overloaded = true;
      return;
    }
    const started = performance.now();
    try {
      result = pass();
    } catch {
      overloaded = true;
    }
    spent += performance.now() - started;
    if (!stopped) observe();
  };
  const schedule = () => {
    if (scheduled || stopped) return;
    scheduled = true;
    Promise.resolve().then(refresh);
  };
  observer = new MutationObserver(schedule);
  observe();
  addEventListener("scroll", schedule, true);
  addEventListener("resize", schedule);
  const stop = () => {
    stopped = true;
    observer.disconnect();
    removeEventListener("scroll", schedule, true);
    removeEventListener("resize", schedule);
    for (const block of blocks) block.remove();
    blocks = [];
    if (window[KEY] === control) delete window[KEY];
  };
  const control = { stop, final: () => ({ ...result, failed: result.failed || overloaded ? 1 : 0, passes }) };
  window[KEY] = control;
  // Two frames (or a moment, in a page that does not draw): what the page draws right after the first pass is covered before the answer.
  await new Promise((resolve) => {
    setTimeout(resolve, 150);
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
  return control.final();
}

/**
 * Runs inside the page, draws nothing: whether the page offers a Sign in button at the top and whether any account control (the account
 * manager, a profile picture, an initials avatar) is showing. Self-contained like `maskSensitiveInPage` (Playwright serializes it).
 */
export function pageSignalsInPage({ selectors }) {
  const visible = (rect) => rect.width > 0 && rect.height > 0;
  let accountControl = false;
  for (const selector of selectors) {
    let found;
    try {
      found = document.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const node of found) {
      const rect = node.getBoundingClientRect();
      if (visible(rect) && rect.width * rect.height < innerWidth * innerHeight * 0.4) accountControl = true;
    }
    if (accountControl) break;
  }
  if (!accountControl) {
    for (const node of Array.from(document.querySelectorAll("button,[role='button'],a,div,span,img")).slice(0, 4000)) {
      const rect = node.getBoundingClientRect();
      if (!visible(rect) || rect.top > 110 || rect.right < innerWidth - 240 || rect.width < 18 || rect.width > 64 || rect.height < 18 || rect.height > 64 || Math.abs(rect.width - rect.height) > 6) continue;
      const style = getComputedStyle(node);
      const radius = parseFloat(style.borderTopLeftRadius) || 0;
      const round = /%/.test(style.borderTopLeftRadius) ? radius >= 40 : radius >= Math.min(rect.width, rect.height) * 0.4;
      const initials = /^[\p{L}]{1,3}$/u.test((node.textContent || "").trim()) && node.children.length === 0;
      const picture = node.tagName === "IMG" || (style.backgroundImage && style.backgroundImage !== "none");
      const isButton = node.tagName === "BUTTON" || node.getAttribute("role") === "button";
      if ((round && (initials || picture)) || (initials && isButton)) {
        accountControl = true;
        break;
      }
    }
  }
  let signInVisible = false;
  for (const node of document.querySelectorAll("button,a,[role='button'],[role='link']")) {
    const rect = node.getBoundingClientRect();
    if (!visible(rect) || rect.top > 120) continue;
    if (/^(?:sign in|log in|sign in now)$/i.test((node.innerText || node.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim())) {
      signInVisible = true;
      break;
    }
  }
  return { signInVisible, accountControl };
}

/** Runs inside the page: draws an outline and a numbered badge for each resolved callout. */
export function drawCalloutMarkersInPage({ callouts, width, height }) {
  let drawn = 0;
  for (const callout of callouts) {
    if (!callout.rect) continue;
    const left = callout.rect.x * width;
    const top = callout.rect.y * height;
    const box = document.createElement("div");
    box.setAttribute("data-capture-overlay", "callout");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText =
      `position:fixed;left:${left}px;top:${top}px;width:${callout.rect.w * width}px;height:${callout.rect.h * height}px;` +
      "border:2px solid #d13438;border-radius:4px;z-index:2147483646;pointer-events:none;box-sizing:border-box;";
    const badge = document.createElement("div");
    badge.textContent = String(callout.n);
    badge.style.cssText =
      "position:absolute;left:-12px;top:-12px;width:22px;height:22px;border-radius:50%;background:#d13438;color:#fff;" +
      "font:700 13px/22px Segoe UI,Arial,sans-serif;text-align:center;";
    box.appendChild(badge);
    document.documentElement.appendChild(box);
    drawn += 1;
  }
  return drawn;
}

/** Runs inside the page: stops keeping the page covered and removes every overlay this module drew. Returns what the last pass covered, or null when nothing was keeping it covered. */
export function clearOverlaysInPage() {
  const watch = window[Symbol.for("capture.redaction.watch")];
  let final = null;
  if (watch) {
    final = watch.final();
    watch.stop();
  }
  for (const node of document.querySelectorAll("[data-capture-overlay]")) node.remove();
  return final;
}

/** Runs inside the page: the visible labels of controls and headings, for label matching. */
export function collectVisibleLabelsInPage() {
  const seen = new Set();
  const out = [];
  const add = (raw) => {
    const key = raw.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(raw);
  };
  const nodes = document.querySelectorAll("[role='tab'],[role='menuitem'],[role='treeitem'],[role='heading'],button,a,h1,h2,h3,label,[aria-label]");
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    let raw = (node.innerText || node.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    // A card or a tile (a template, a layout, a way to start) is named by its first line; the rest is its description.
    if (raw.length > 80 && rect.width >= 120 && rect.height >= 70) {
      const first = String(node.innerText || "").split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).find(Boolean) || "";
      if (first && first.length <= 80) raw = first;
    }
    if (!raw || raw.length > 80) continue;
    add(raw);
    if (out.length >= 250) break;
  }
  return out;
}

async function everyFrame(page, fn, arg) {
  const frames = typeof page.frames === "function" ? page.frames() : [page];
  const results = [];
  for (const frame of frames) {
    try {
      results.push(await frame.evaluate(fn, arg));
    } catch {
      // A frame that navigated away or blocks scripts is skipped.
    }
  }
  return results;
}

/** The person rules sent into the page (see person-rules.mjs). */
const PEOPLE_ARGS = Object.freeze({
  personHeader: PERSON_HEADER_SOURCE,
  timeHeader: TIME_HEADER_SOURCE,
  nonPersonHeader: NON_PERSON_HEADER_SOURCE,
  placeholder: PERSON_PLACEHOLDER_SOURCE,
  dateWord: DATE_WORD_SOURCE,
  relativeWord: RELATIVE_WORD_SOURCE,
  nameShape: NAME_SHAPE_SOURCE,
  listHeading: PEOPLE_LIST_HEADING_SOURCE,
  keep: PEOPLE_KEEP_SOURCE,
  accountKeep: ACCOUNT_KEEP_SOURCE,
  nameFromLabel: NAME_FROM_LABEL_SOURCE,
  hook: PERSON_HOOK_SOURCE,
  media: [...PERSON_MEDIA_SELECTORS],
  accountSelectors: [...ACCOUNT_REGION_SELECTORS],
  regionSelectors: [...PERSON_REGION_SELECTORS],
});

const MASK_ARGS = (terms, watch) => {
  const re = buildSensitiveRegExp(terms);
  return {
    selectors: [...ACCOUNT_CONTROL_SELECTORS],
    pattern: re.source,
    flags: re.flags,
    greetingSource: GREETING_SOURCE,
    chipSource: ACCOUNT_CHIP_SOURCE,
    planSource: PLAN_CHIP_SOURCE,
    environmentSource: ENVIRONMENT_NAME_SOURCE,
    listHeadingSource: LIST_HEADING_SOURCE,
    navListHeadingSource: NAV_LIST_HEADING_SOURCE,
    people: { ...PEOPLE_ARGS },
    watch,
  };
};

/** What the frames reported, added up: counts are summed, `failed` is set when any frame could not run the people rules. */
const sumRedaction = (results) => {
  const total = (key) => results.reduce((sum, r) => sum + Number(r?.[key] || 0), 0);
  // Short codes that say why a list was not covered (a fixed list written in the page script); they go to the companion's trace, never to the portal.
  const listIssues = [...new Set(results.flatMap((r) => (Array.isArray(r?.listIssues) ? r.listIssues : [])).filter((code) => /^[a-z][a-z0-9-]{2,39}$/.test(code)))].slice(0, 6);
  return { masked: total("masked"), controls: total("controls"), lists: total("lists"), listsMasked: total("listsMasked"), people: total("people"), peopleMasked: total("peopleMasked"), unrecognized: total("unrecognized"), failed: results.some((r) => r?.failed) ? 1 : 0, listIssues };
};

/**
 * Mask account controls, greetings, chips, avatars, lists of the person's recent items, the names of people by role (table and grid
 * columns whose header means a person, labels, pickers, shared-with lists, personas, the name beside the account control), and any
 * email address or tenant name on the page. By default the mask then keeps the page covered until `clearOverlays` (a grid that is
 * redrawn or virtualized is covered again before the browser paints). Returns what the companion reports as evidence: whether
 * masking ran, how much it covered, how many account controls the page had, how many list-type regions and regions of people it found
 * and covered, how many layouts of people it did not understand (`unrecognized`), and whether the people rules failed (`failed`).
 */
export async function applyRedaction(page, { terms = [], watch = true } = {}) {
  const results = await everyFrame(page, maskSensitiveInPage, MASK_ARGS(terms, watch));
  return { applied: results.length > 0, ...sumRedaction(results) };
}

/**
 * What the page says about who is signed in, read without changing it: whether it offers a Sign in button at the top and whether any
 * account control (the account manager, a profile picture, an initials avatar) is showing. `signedOut` is true only when it offers
 * Sign in and shows no account: the product's own public page, not the product. Returns null when the page could not be read.
 */
export async function readPageSignals(page) {
  const frame = typeof page.mainFrame === "function" ? page.mainFrame() : page;
  let found = null;
  try {
    found = await frame.evaluate(pageSignalsInPage, { selectors: [...ACCOUNT_CONTROL_SELECTORS] });
  } catch {
    return null;
  }
  if (!found || typeof found !== "object" || typeof found.accountControl !== "boolean") return null;
  const signInVisible = found.signInVisible === true;
  return { signInVisible, accountControl: found.accountControl, signedOut: signInVisible && !found.accountControl };
}

/** Draw numbered callout markers into the page so they are part of the screenshot. */
export async function burnCalloutMarkers(page, callouts, viewport) {
  const frame = typeof page.mainFrame === "function" ? page.mainFrame() : page;
  try {
    return Number(await frame.evaluate(drawCalloutMarkersInPage, { callouts, width: viewport.width, height: viewport.height })) || 0;
  } catch {
    return 0;
  }
}

/** Stop keeping the page covered and remove every overlay. Returns what the last pass covered (what the picture showed), or null. */
export async function clearOverlays(page) {
  const results = (await everyFrame(page, clearOverlaysInPage)).filter((r) => r && typeof r === "object");
  return results.length ? sumRedaction(results) : null;
}

/** The visible labels on the page, in every frame (the canvas app editor and other editors are drawn in a child frame), with any account detail scrubbed out. */
export async function collectVisibleLabels(page, { terms = [] } = {}) {
  const frames = typeof page.frames === "function" && page.frames().length ? page.frames() : typeof page.mainFrame === "function" ? [page.mainFrame()] : [page];
  const seen = new Set();
  const labels = [];
  for (const frame of frames) {
    let found = [];
    try {
      found = await frame.evaluate(collectVisibleLabelsInPage);
    } catch {
      found = [];
    }
    for (const label of Array.isArray(found) ? found : []) {
      const key = String(label).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(label);
    }
  }
  return labels.map((l) => scrubSensitiveText(l, terms)).filter(Boolean).slice(0, 250);
}
