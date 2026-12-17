/**
 * Finding where a Microsoft Learn page went.
 *
 * Learn moves articles between folders (the Power Apps canvas-apps articles went from /power-apps/canvas-apps/ to
 * /power-apps/maker/canvas-apps/, the Agent Builder articles to /plugins/), and a list built from an older address or from
 * a link that was resolved against the wrong folder then points at a 404. Instead of dropping the page, this module looks
 * for its current address, in this order:
 *
 *   1. a folder move already seen in this run (the first page that moved teaches the rest of its folder)
 *   2. the same article with one folder added or removed after the product's root, using the folders the pages that did
 *      answer are in (a few tries, the most common folder first)
 *   3. a Microsoft Learn search for the article's name, accepting only a page of the same product whose last path segment
 *      is the same as the missing page's
 *
 * A candidate counts only when it is read and is a page (see learn-page-status.js). Everything is pure apart from the two
 * functions it is given, so a test can run it with a fake reader and a fake search.
 */

import { LEARN_HOST, normalizeLearnUrl } from "./topic-sanitize.js";

const MAX_GENERIC_TRIES = 3;

const segmentsOf = (url) => new URL(url).pathname.split("/").filter(Boolean);
const urlOf = (segments) => `https://${LEARN_HOST}/${segments.join("/")}`;

/** The longest of `roots` (normalized, no trailing slash) that `url` is, or sits beneath. */
export function rootOf(url, roots) {
  let best = null;
  for (const root of roots || []) {
    const base = String(root).replace(/\/+$/, "");
    if ((url === base || url.startsWith(`${base}/`)) && (!best || base.length > best.length)) best = base;
  }
  return best;
}

/** What this run has learned about where a product's pages live: the folders of the pages that answered, and the moves it found. */
export function createMoveIndex() {
  const folders = new Map(); // root -> Map(folder -> pages that answered from it)
  const rules = new Map(); // "head|folder" -> the segments the head becomes
  const noted = new Set();

  return {
    /** A page that answered: count the folder right under its root. */
    noteLive(url, roots) {
      const root = rootOf(url, roots);
      if (!root || noted.has(url)) return;
      noted.add(url);
      const rest = segmentsOf(url).slice(segmentsOf(root).length);
      if (rest.length < 2) return;
      const counts = folders.get(root) || new Map();
      counts.set(rest[0], (counts.get(rest[0]) || 0) + 1);
      folders.set(root, counts);
    },

    /** A missing page found at its new address: remember which folder moved and where to. */
    noteMove(from, to) {
      const before = segmentsOf(from);
      const after = segmentsOf(to);
      let common = 0;
      while (common < before.length && common < after.length && before[before.length - 1 - common] === after[after.length - 1 - common]) common += 1;
      if (common < 1 || common >= before.length) return;
      const head = before.slice(0, before.length - common);
      const next = before[before.length - common];
      rules.set(`${head.join("/")}|${next}`, after.slice(0, after.length - common));
    },

    /** The folders right under a root that pages answered from, most common first. */
    knownFolders(root) {
      return [...(folders.get(root) || new Map())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([folder]) => folder);
    },

    /** Other addresses the missing page may have, best first. */
    candidates(url, roots, limit = MAX_GENERIC_TRIES) {
      const found = [];
      const add = (segments) => {
        const candidate = urlOf(segments);
        if (candidate !== url && normalizeLearnUrl(candidate) === candidate && !found.includes(candidate)) found.push(candidate);
      };
      const segments = segmentsOf(url);
      for (let at = 1; at < segments.length; at += 1) {
        const target = rules.get(`${segments.slice(0, at).join("/")}|${segments[at]}`);
        if (target) add([...target, ...segments.slice(at)]);
      }
      const root = rootOf(url, roots);
      if (!root) return found;
      const rootSegments = segmentsOf(root);
      const rest = segments.slice(rootSegments.length);
      const known = this.knownFolders(root);
      const generic = [];
      if (rest.length >= 2 && known.includes(rest[0])) generic.push([...rootSegments, ...rest.slice(1)]);
      for (const folder of known) if (folder !== rest[0] && rest.length >= 1) generic.push([...rootSegments, folder, ...rest]);
      for (const candidate of generic.slice(0, limit)) add(candidate);
      return found;
    },
  };
}

/** Plain words made from the last segment of a page address: "app-from-sharepoint" becomes "app from sharepoint". */
export function slugWords(url) {
  const last = segmentsOf(url).pop() || "";
  return last.replace(/[-_]+/g, " ").trim();
}

/** The search result that is the missing page at a new address: same product, same last segment, not the address that is missing. */
export function pickSearchMatch(missingUrl, results, roots, folders = []) {
  const wanted = segmentsOf(missingUrl).pop();
  const matches = [];
  for (const item of results || []) {
    const url = normalizeLearnUrl(String(item?.url || ""));
    if (!url || url === missingUrl || !rootOf(url, roots)) continue;
    if (segmentsOf(url).pop() !== wanted || matches.includes(url)) continue;
    matches.push(url);
  }
  if (!matches.length) return null;
  // A page in a folder that other pages answered from is the likelier home.
  const rank = (url) => {
    const folder = segmentsOf(url)[segmentsOf(rootOf(url, roots)).length];
    const at = folders.indexOf(folder);
    return at < 0 ? folders.length : at;
  };
  return matches.sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * Look for the current address of a page that Learn says is gone.
 *
 * @param {object} options
 * @param {string} options.url the missing page, canonical
 * @param {string[]} options.roots the product's Learn roots; a page outside them is never accepted
 * @param {ReturnType<typeof createMoveIndex>} options.index what this run has learned, updated on success
 * @param {(url:string) => Promise<{state:string}>} options.readPage reads one page (state `ok` means it is a page)
 * @param {(query:string) => Promise<Array<{url:string}>>} [options.search] a Learn search; omit to skip step 3
 * @param {string} [options.productName] put in front of the search words
 * @param {() => boolean} [options.canSearch] false once the run's search allowance is spent
 * @returns {Promise<{url:string, page:object, how:"folder"|"search"}|null>}
 */
export async function resolveMovedPage({ url, roots, index, readPage, search, productName = "", canSearch = () => true }) {
  const attempts = index.candidates(url, roots);
  for (const candidate of attempts) {
    const page = await readPage(candidate);
    if (page.state === "ok") {
      index.noteMove(url, candidate);
      return { url: candidate, page, how: "folder" };
    }
    if (page.state === "skipped") return null;
  }
  if (search && canSearch()) {
    const words = slugWords(url);
    const root = rootOf(url, roots);
    if (words && root) {
      const results = await search(`${productName} ${words}`.trim());
      const picked = pickSearchMatch(url, results, roots, index.knownFolders(root));
      if (picked && !attempts.includes(picked)) {
        const page = await readPage(picked);
        if (page.state === "ok") {
          index.noteMove(url, picked);
          return { url: picked, page, how: "search" };
        }
      }
    }
  }
  return null;
}
