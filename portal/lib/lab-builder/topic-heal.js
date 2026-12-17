/**
 * Cleaning a saved topic list that was written while Microsoft Learn's failure answers were read as articles.
 *
 * Learn's fetch tool answers a page it cannot give with a sentence ("The provided URL points to a page that could not be
 * retrieved ..."). Earlier discovery stored that sentence as the topic's summary, and the topic (a page that is not there)
 * was offered with a link to a 404. A list saved like that is not thrown away: this reads it, takes out every topic or
 * sub-topic whose summary is such a sentence, and gives back the live pages that were merged under one. The result is what
 * the wizard serves, so the picker is clean on the next load even when Learn cannot be reached. A refresh then reads the
 * list again and brings back the pages that exist (at their current address when Learn moved them).
 *
 * Pure and idempotent: a clean list comes back as the same object.
 */

import { isFailureSummary } from "./learn-page-status.js";
import { standaloneFromSubtopic } from "./topic-consolidate.js";
import { listHash } from "./topic-snapshot.js";

/** True when a stored topic or sub-topic holds a failure sentence as its summary. */
export function holdsFailure(entry) {
  return isFailureSummary(entry?.summary);
}

/**
 * @param {object[]} topics a saved list's topics
 * @returns {{ topics: object[], removed: number, salvaged: number }} `removed` counts topics and sub-topics taken out;
 *   `salvaged` counts live sub-topics that were merged under a dead page and come back as topics of their own
 */
export function healTopics(topics) {
  if (!Array.isArray(topics) || !topics.some((topic) => holdsFailure(topic) || (topic?.subtopics || []).some(holdsFailure))) {
    return { topics, removed: 0, salvaged: 0 };
  }
  let removed = 0;
  let salvaged = 0;
  const healed = [];
  const seen = new Set();
  const keep = (topic) => {
    if (seen.has(topic.id)) return;
    seen.add(topic.id);
    healed.push(topic);
  };
  for (const topic of topics) {
    const subs = Array.isArray(topic.subtopics) ? topic.subtopics : [];
    const live = subs.filter((sub) => !holdsFailure(sub));
    if (holdsFailure(topic)) {
      removed += 1 + (subs.length - live.length);
      for (const sub of live) {
        salvaged += 1;
        keep(standaloneFromSubtopic(topic, sub));
      }
      continue;
    }
    if (live.length === subs.length) {
      keep(topic);
      continue;
    }
    removed += subs.length - live.length;
    const urls = (topic.urls || []).filter((url, index) => index === 0 || live.some((sub) => sub.url === url));
    const { subtopics: _subtopics, ...rest } = topic;
    keep({ ...rest, urls, ...(live.length ? { subtopics: live } : {}) });
  }
  return { topics: healed, removed, salvaged };
}

/** A snapshot without its failure topics, with `listHash` recomputed so it still validates. */
export function healSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.topics)) return { snapshot, removed: 0, salvaged: 0 };
  const { topics, removed, salvaged } = healTopics(snapshot.topics);
  if (!removed) return { snapshot, removed: 0, salvaged: 0 };
  const next = { ...snapshot, topics };
  if (typeof snapshot.listHash === "string") next.listHash = listHash(next);
  return { snapshot: next, removed, salvaged };
}
