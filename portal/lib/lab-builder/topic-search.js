/**
 * Searching the topics a person can build a lab from: the topics the portal already knows (the reviewed catalog, the
 * topic lists read from Microsoft Learn for every product, and the topics a person added) and, on top of them, pages a
 * live Microsoft Learn search found inside the documentation of the products in the product list.
 *
 * Everything here is pure: the route in topic-api.js reads the portal's lists, calls the Learn MCP client, and hands the
 * results to these functions. Text from Learn is untrusted, so it is cleaned and capped, and an address that is not
 * https on learn.microsoft.com never becomes a result.
 */

import { repairConnectorNames } from "./connector-names.js";
import { resolveTopicLevel } from "./levels.js";
import { getProduct } from "./products.js";
import { nonDocumentationKind } from "./product-scopes.js";
import { MAX_SUMMARY, MAX_TITLE, cleanText, normalizeLearnUrl, tidySummary } from "./topic-sanitize.js";

export const MIN_QUERY_LENGTH = 2;
export const MIN_LIVE_LENGTH = 3;
export const MAX_QUERY_LENGTH = 100;
export const MAX_LOCAL_RESULTS = 30;
export const MAX_LIVE_RESULTS = 10;

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** The text a person typed, single-spaced and without control characters; null when it is not text. */
export function normalizeQuery(value) {
  if (typeof value !== "string") return null;
  return value.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
}

/** Lower-case words of a query: letters and digits, so "agent-flows" and "agent flows" match the same topics. */
export function tokensOf(query) {
  return String(query || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function productInfo(id) {
  const product = getProduct(id);
  return { product: id, productName: product?.name || id, productKind: product?.custom ? "added" : "curated" };
}

/**
 * One searchable entry for every topic the portal knows.
 * @param {{features: object[], discovered: object[], now?: number}} input `features` are the reviewed catalog features,
 *   `discovered` the topics found on Microsoft Learn (status "new"), whatever product they belong to
 */
export function buildTopicIndex({ features = [], discovered = [] }) {
  const entries = new Map();
  for (const feature of features) {
    const id = String(feature?.id || "");
    if (!id || entries.has(id)) continue;
    entries.set(id, {
      id,
      title: String(feature.name || id),
      summary: String(feature.summary || ""),
      ...productInfo(feature.product || "copilot-studio"),
      level: Number.isFinite(feature.level) ? feature.level : null,
      levelBasis: "declared",
      source: "catalog",
      userAdded: false,
      harnesses: Array.isArray(feature.harness) ? feature.harness : [],
      urls: Array.isArray(feature.docUrls) ? feature.docUrls : [],
    });
  }
  for (const topic of discovered) {
    const id = String(topic?.id || "");
    if (!id || entries.has(id)) continue;
    const level = resolveTopicLevel(topic);
    entries.set(id, {
      id,
      title: repairConnectorNames(cleanText(String(topic.title || ""), MAX_TITLE)) || id,
      summary: repairConnectorNames(tidySummary(cleanText(String(topic.summary || ""), MAX_SUMMARY))),
      ...productInfo(topic.product || "copilot-studio"),
      level: level.level,
      levelBasis: level.basis,
      source: "learn",
      userAdded: Boolean(topic.userAdded),
      harnesses: Array.isArray(topic.harnesses) ? topic.harnesses : [],
      urls: [...(Array.isArray(topic.urls) ? topic.urls : []), ...(topic.subtopics || []).map((sub) => sub?.url)].filter(Boolean),
    });
  }
  return [...entries.values()].map((entry) => ({
    ...entry,
    lower: { title: entry.title.toLowerCase(), summary: entry.summary.toLowerCase(), product: entry.productName.toLowerCase() },
  }));
}

/** Every normalized address the index's topics read from, to tell a live result the portal already has. */
export function indexUrls(index) {
  const urls = new Set();
  for (const entry of index) for (const raw of entry.urls) {
    const url = normalizeLearnUrl(String(raw || ""));
    if (url) urls.add(url);
  }
  return urls;
}

function scoreEntry(entry, query, tokens) {
  const { title, summary, product } = entry.lower;
  let score = 0;
  for (const token of tokens) {
    const inTitle = title.includes(token);
    if (!inTitle && !summary.includes(token) && !product.includes(token)) return 0;
    if (inTitle) score += new RegExp(`(^|[^\\p{L}\\p{N}])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(title) ? 4 : 2;
    else if (product.includes(token)) score += 1;
    if (summary.includes(token)) score += 1;
  }
  if (title.includes(query)) score += 6;
  return score;
}

/**
 * The topics whose title, description, or product name contain every word of the query, best first: a title with the
 * whole phrase, then titles that start a word with it, then the reviewed catalog before topics read from Learn.
 * @returns {{results: object[], total: number}} `results` holds at most `limit` entries, without the lower-case copies
 */
export function searchIndex(index, query, limit = MAX_LOCAL_RESULTS) {
  const tokens = tokensOf(query);
  if (!tokens.length) return { results: [], total: 0 };
  const phrase = tokens.join(" ");
  const scored = [];
  for (const entry of index) {
    const score = scoreEntry(entry, phrase, tokens);
    if (score > 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || (a.entry.source === b.entry.source ? 0 : a.entry.source === "catalog" ? -1 : 1) || a.entry.title.localeCompare(b.entry.title, "en-US"));
  return {
    results: scored.slice(0, limit).map(({ entry }) => {
      const { lower, urls, ...shown } = entry;
      const url = normalizeLearnUrl(String(urls[0] || ""));
      return { ...shown, ...(url ? { url } : {}) };
    }),
    total: scored.length,
  };
}

/**
 * Microsoft Learn search hits, kept only when they are pages a lab can use: https on learn.microsoft.com, product
 * documentation (not a Q&A thread or a training module), under the documentation of a product in the product list, and not
 * already a topic the portal has. Each says which product it belongs to and whether that product is already in the list.
 * @param {object[]} found `{ title, url, excerpt }` hits from the Learn MCP client
 * @param {{localUrls: Set<string>, productFor: (url: string) => ({product: string, productName: string, productKind: string}|{picklist: {name: string, root: string}}|null)}} context
 */
export function shapeLiveResults(found, { localUrls, productFor, limit = MAX_LIVE_RESULTS }) {
  const results = [];
  const seen = new Set();
  const left = { inList: 0, outside: 0, notDocumentation: 0 };
  for (const item of Array.isArray(found) ? found : []) {
    const url = normalizeLearnUrl(String(item?.url || ""));
    if (!url) {
      left.outside += 1;
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    if (nonDocumentationKind(url)) {
      left.notDocumentation += 1;
      continue;
    }
    if (localUrls.has(url)) {
      left.inList += 1;
      continue;
    }
    const where = productFor(url);
    if (!where) {
      left.outside += 1;
      continue;
    }
    const title = cleanText(String(item?.title || ""), MAX_TITLE) || url;
    // A search excerpt often starts with the page title; the result already shows it.
    const excerpt = cleanText(String(item?.excerpt || ""), MAX_SUMMARY * 2);
    const summary = tidySummary(cleanText(excerpt.startsWith(title) ? excerpt.slice(title.length).replace(/^[\s.:;,|\u2013\u2014-]+/, "") : excerpt, 220));
    results.push({
      title,
      url,
      summary,
      ...(where.picklist
        ? { product: null, productName: where.picklist.name, productKind: "picklist", picklist: { name: where.picklist.name, root: where.picklist.root } }
        : { product: where.product, productName: where.productName, productKind: where.productKind }),
    });
    if (results.length >= limit) break;
  }
  return { results, ...left };
}

/** A small time-limited memory of Learn answers, so typing the same words again does not ask Learn again. */
export function createSearchCache({ ttlMs = 10 * 60000, max = 100, now = Date.now } = {}) {
  const entries = new Map();
  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (now() - hit.at > ttlMs) {
        entries.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, { at: now(), value });
      while (entries.size > max) entries.delete(entries.keys().next().value);
    },
    get size() {
      return entries.size;
    },
  };
}
