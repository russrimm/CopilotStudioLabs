/**
 * What Microsoft Learn's fetch tool says when it cannot hand over a page, and the one function that recognizes it.
 *
 * The tool does not raise an error for a page it cannot read. It answers with a sentence ("The provided URL points to a
 * page that could not be retrieved (possibly a 404 or network error)."), and a caller that reads the answer as an article
 * stores the sentence as a title, a summary, a step, or a quiz line. Every place that reads Learn text asks this module
 * first: the page reader in learn-mcp.js (the lab build, the step validator, adding a topic or a product), topic
 * discovery, search excerpts, and the saved topic lists.
 *
 * Recognized shapes, by `kind`:
 *   gone           Learn says the page does not exist ("not a valid Microsoft documentation webpage link", "page not found")
 *   unretrievable  the current wording; it says "possibly", so it may be a 404 or a network problem: ask again once
 *   transient      a timeout, a rate limit, a server error, or a network error: nothing is known about the page
 *   blocked        access denied, forbidden, unauthorized
 *   landing        the address was sent to Learn's home or search page, so the article is not there
 *   empty          nothing readable came back
 *
 * A failure answer is short and has no heading, so the sentence shapes are only believed for short text without a
 * Markdown heading: an article that talks about timeouts is never mistaken for one.
 */

/** A failure answer is a sentence or two. Longer text is an article, whatever it says. */
export const MAX_FAILURE_TEXT = 600;

/** The kinds that are worth one more request before the answer is believed. */
const RETRYABLE = new Set(["unretrievable", "transient", "empty"]);

/**
 * `tool` marks the sentences Learn's own tool is known to send. Only those are believed inside a stored summary, where an
 * article about rate limits must never be mistaken for a failure; the rest are believed only as the whole answer to a request.
 */
const SENTENCE_SHAPES = [
  { id: "unretrievable", kind: "unretrievable", tool: true, pattern: /\bpage that could not be retrieved\b/i },
  { id: "not-documentation", kind: "gone", tool: true, pattern: /\bnot a valid microsoft documentation (?:web)?page(?: link)?\b/i },
  { id: "not-found", kind: "gone", tool: false, pattern: /\b(?:page|article|document) (?:was )?not found\b|\b404 not found\b|\bcould not (?:find|be found)\b|\bdoes not exist\b|\bno longer (?:exists|available)\b/i },
  { id: "rate-limit", kind: "transient", tool: false, pattern: /\brate[- ]?limit(?:ed)?\b|\btoo many requests\b|\b429\b/i },
  { id: "timeout", kind: "transient", tool: false, pattern: /\btimed? ?out\b|\btimeout\b/i },
  { id: "server-error", kind: "transient", tool: false, pattern: /\b(?:temporarily|currently) unavailable\b|\bservice unavailable\b|\bbad gateway\b|\bgateway time-?out\b|\binternal server error\b|\bhttp 50[0234]\b|\btry again (?:later|in)\b/i },
  { id: "network", kind: "transient", tool: false, pattern: /\bnetwork error\b|\bconnection (?:was )?(?:reset|refused|closed|failed)\b|\bfailed to fetch\b|\bfetch failed\b|\bsocket hang up\b|\bENOTFOUND\b|\bECONN\w+\b/i },
  { id: "tool-error", kind: "transient", tool: false, pattern: /^(?:error|an error occurred|tool (?:call|execution) failed|failed to)\b/i },
  { id: "blocked", kind: "blocked", tool: false, pattern: /\baccess denied\b|\bforbidden\b|\bunauthorized\b|\bhttp 40[13]\b/i },
];

// The first heading of Learn's home page, its search page, and its error pages: a redirect lands there when the article is gone.
const LANDING_HEADING = /^(?:build with answers in reach|microsoft learn(?:\s*[:|\u2013-].*)?|search(?: results)?(?:\s*\|\s*microsoft learn)?|page not found.*|404.*|sorry.*(?:find|found).*|we couldn.?t find.*)$/i;

/** The first Markdown heading in the first lines of a page, without its mark. */
function firstHeading(text) {
  for (const line of text.split(/\r?\n/).slice(0, 8)) {
    const heading = /^#{1,2}\s+(.+?)\s*#*\s*$/.exec(line.trim());
    if (heading) return heading[1].trim();
  }
  return "";
}

/** True when the text holds any Markdown heading: an answer that has one is an article, not a failure sentence. */
function hasHeading(text) {
  return /^#{1,6}\s+\S/m.test(text);
}

/**
 * Whether Learn's answer is a failure and not a page.
 *
 * @param {unknown} text what the fetch tool answered, or a summary read back from a saved list
 * @param {{ summary?: boolean }} [options] `summary` believes only the sentences Learn's own tool sends
 * @returns {{ kind: string, id: string, retryable: boolean } | null} null when the text is usable
 */
export function learnFailure(text, { summary = false } = {}) {
  const value = typeof text === "string" ? text : "";
  const trimmed = value.trim();
  if (!summary && !/[\p{L}\p{N}]/u.test(trimmed)) return { kind: "empty", id: "empty", retryable: true };
  if (!trimmed) return null;
  if (!summary && LANDING_HEADING.test(firstHeading(trimmed))) return { kind: "landing", id: "landing", retryable: false };
  if (trimmed.length > MAX_FAILURE_TEXT || hasHeading(trimmed)) return null;
  for (const shape of SENTENCE_SHAPES) {
    if (summary && !shape.tool) continue;
    if (shape.pattern.test(trimmed)) return { kind: shape.kind, id: shape.id, retryable: RETRYABLE.has(shape.kind) };
  }
  return null;
}

/** True when the text is Learn saying it could not give a page. */
export function isLearnFailure(text, options) {
  return learnFailure(text, options) !== null;
}

/** True when a stored title or summary is a failure sentence that was saved as if it described a topic. */
export function isFailureSummary(text) {
  return isLearnFailure(text, { summary: true });
}

/** The text when it is a page, otherwise an empty string, so a caller that wants a page never receives an answer that is not one. */
export function usableLearnText(text) {
  return typeof text === "string" && !isLearnFailure(text) ? text : "";
}

const NOTES = {
  gone: "Microsoft Learn says this page does not exist.",
  unretrievable: "Microsoft Learn could not retrieve this page (it may not exist, or the network may have failed).",
  transient: "Microsoft Learn was busy or could not be reached for this page.",
  blocked: "Microsoft Learn refused the request for this page.",
  landing: "Microsoft Learn sent this address to its home or search page, so the article is not there.",
  empty: "Microsoft Learn returned nothing for this page.",
};

/** A plain sentence for a failure kind, for a log line, a blocker, or a status message. */
export function learnFailureNote(kind) {
  return NOTES[kind] || NOTES.transient;
}

/** Every kind this module can report, for tests and documentation. */
export const LEARN_FAILURE_KINDS = Object.freeze(Object.keys(NOTES));
