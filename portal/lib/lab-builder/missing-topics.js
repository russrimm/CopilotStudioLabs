/**
 * Topics a person selected that the topic list no longer has.
 *
 * A topic leaves the list when Microsoft Learn moves or removes its article, and a selection saved earlier (a draft, an
 * open tab) can still name it. This module says which topics those are in plain words: the title, never just the id, and
 * a current topic to offer in its place when one clearly covers the same subject.
 */

import { getFeatures } from "./catalog.js";
import { matchKey, normalizeLearnUrl } from "./topic-sanitize.js";
import { findKnownTopic } from "./topic-store.js";

const STOP_WORDS = new Set(["a", "an", "and", "or", "the", "of", "to", "in", "for", "with", "on", "your", "you", "how", "use", "using", "about"]);
const SIMILAR_ENOUGH = 0.75;

const pageKey = (url) => matchKey(normalizeLearnUrl(url) || url);

/** A readable name from a topic id when no title is known: "learn-agents-overview" becomes "Agents overview". */
export function slugTitle(id) {
  const words = String(id || "").replace(/^learn-/, "").split("-").filter(Boolean);
  if (!words.length) return "";
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function titleWords(title) {
  return new Set(
    String(title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word && !STOP_WORDS.has(word))
      .map((word) => (word.length > 3 ? word.replace(/(es|s)$/, "") : word)),
  );
}

function similarity(a, b) {
  const left = titleWords(a);
  const right = titleWords(b);
  const shared = [...left].filter((word) => right.has(word)).length;
  if (shared < 2) return 0;
  const different = left.size + right.size - 2 * shared;
  // One title holds every word of the other and adds at most two ("Agents overview" and "Agents and extensibility overview").
  if (shared === Math.min(left.size, right.size) && different <= 2) return 1;
  return shared / new Set([...left, ...right]).size;
}

function pagesOf(topic) {
  return [...(topic.urls || []), ...(topic.subtopics || []).map((sub) => sub.url)].filter(Boolean).map(pageKey);
}

/**
 * A current topic that clearly covers the same subject as `old`, or null: one that now holds the same article (merged or
 * covered by the catalog), or one from the same product whose title says nearly the same thing.
 */
export function findReplacement(old, { topics = [], features = getFeatures() } = {}) {
  if (!old) return null;
  const oldPages = new Set((old.urls || []).map(pageKey));
  const holdsPage = (pages) => pages.some((page) => oldPages.has(page));
  const byPage = topics.find((topic) => topic.id !== old.id && topic.status === "new" && holdsPage(pagesOf(topic)));
  if (byPage) return { id: byPage.id, title: byPage.title };
  const covering = features.find((feature) => holdsPage((feature.docUrls || []).map(pageKey)));
  if (covering) return { id: covering.id, title: covering.name };
  let best = null;
  for (const topic of topics) {
    if (topic.id === old.id || topic.status !== "new" || (topic.product || "copilot-studio") !== (old.product || "copilot-studio")) continue;
    const score = similarity(old.title, topic.title);
    if (score >= SIMILAR_ENOUGH && (!best || score > best.score)) best = { id: topic.id, title: topic.title, score };
  }
  return best ? { id: best.id, title: best.title } : null;
}

/**
 * What to tell a person about topic ids the list does not have.
 * `title` is the topic's own title when a snapshot ever had it, otherwise a readable name made from the id (`known` is false).
 *
 * @param {string[]} ids
 * @param {{topics?: object[], features?: object[]}} [current] the topics and catalog features the list has now
 * @returns {{id: string, title: string|null, known: boolean, replacement?: {id: string, title: string}}[]}
 */
export function describeUnknownTopics(ids, current = {}) {
  return [...new Set(ids)].map((id) => {
    const old = findKnownTopic(id);
    const replacement = findReplacement(old, current);
    return {
      id,
      title: old?.title || (id.startsWith("learn-") ? slugTitle(id) : null),
      known: Boolean(old),
      ...(replacement ? { replacement } : {}),
    };
  });
}

/**
 * The recommendation lists the ids it ignored (`unknownSelected`); the portal answers with their titles and any
 * replacement, so the page can say which topics went and offer another.
 */
export function withUnknownTopicDetails(rec, learn = {}) {
  if (!rec?.unknownSelected?.length) return rec;
  return { ...rec, unknownSelected: describeUnknownTopics(rec.unknownSelected, { topics: learn.topics || [] }) };
}

/** "A", "A and B", "A, B, and C". */
function nameList(names) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/** The sentence the build gives when a selected topic is no longer in the list. */
export function unknownTopicsMessage(items) {
  const names = nameList(items.map((item) => item.title || item.id));
  return items.length === 1
    ? `This topic is no longer in the Microsoft Learn topic list: ${names}. Remove it and build again.`
    : `These topics are no longer in the Microsoft Learn topic list: ${names}. Remove them and build again.`;
}

/** Thrown when a lab request names only topics from Microsoft Learn that the list no longer has. The portal answers it with HTTP 422. */
export class UnknownTopicsError extends Error {
  constructor(items) {
    super(unknownTopicsMessage(items));
    this.name = "UnknownTopicsError";
    this.unknownTopics = items.map(({ id, title }) => ({ id, ...(title ? { title } : {}) }));
  }
}
