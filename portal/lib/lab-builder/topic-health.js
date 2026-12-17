/**
 * The health of a topic list: the figures that say whether the list can be trusted, and the sentence for them.
 *
 * Discovery reads every page it lists (see topic-discovery.js) and records, in `stats.health`:
 *   checked     pages read from Microsoft Learn in the run
 *   moved       addresses that were out of date and were found again at the page's current address
 *   dropped     topics left out because Learn has no such page and no current address was found
 *   unverified  topics listed although their page could not be read this time (Learn was busy, or the budget ran out)
 *   listed      topics in the list
 * A list saved by an older version, read back, also reports `healed`: topics taken out because their summary was Learn's failure sentence.
 */

/** More than this share of a list dropped or unverified is worth telling the person. */
export const HEALTH_WARN_SHARE = 0.1;
/** ... but only when it is at least this many topics, so a list of a handful is not alarming over one page. */
export const HEALTH_WARN_MIN = 3;

const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/** The figures for a snapshot, or null when it has none (a committed baseline from before discovery recorded them). */
export function topicHealth(snapshot, { healed = 0 } = {}) {
  const raw = snapshot?.stats?.health;
  const fixed = count(healed);
  if (!raw && !fixed) return null;
  const health = {
    checked: count(raw?.checked),
    moved: count(raw?.moved),
    dropped: count(raw?.dropped),
    unverified: count(raw?.unverified),
    listed: count(raw?.listed) || (Array.isArray(snapshot?.topics) ? snapshot.topics.length : 0),
    healed: fixed,
  };
  const unsure = health.dropped + health.unverified;
  health.share = unsure / Math.max(1, health.listed + health.dropped);
  health.warn = unsure >= HEALTH_WARN_MIN && health.share > HEALTH_WARN_SHARE;
  return health;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** One plain line for a log or a command-line summary. */
export function describeHealth(health) {
  if (!health) return "no health figures";
  const parts = [`checked ${plural(health.checked, "page", "pages")}`];
  if (health.moved) parts.push(`${plural(health.moved, "address", "addresses")} moved and fixed`);
  if (health.dropped) parts.push(`${plural(health.dropped, "page", "pages")} left out because Microsoft Learn no longer has them`);
  if (health.unverified) parts.push(`${plural(health.unverified, "topic", "topics")} listed without being read this time`);
  if (health.healed) parts.push(`${plural(health.healed, "saved topic", "saved topics")} taken out because their page was never read`);
  return parts.join(", ");
}
