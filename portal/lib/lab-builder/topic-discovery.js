/**
 * Topic discovery: enumerate the current Copilot Studio documentation on
 * Microsoft Learn and compare it with the static catalog.
 *
 * The walk starts at the documentation hub and the harness overview pages,
 * follows their links, runs targeted searches for each concept, and reads each
 * page once. Every page contributes a title, a summary, availability when the
 * page states it, and a content hash so a later run can tell what changed.
 *
 * Each discovered topic is classified against the catalog:
 *   covered  its page is one of a catalog feature's documentation pages
 *   new      it is not in the catalog; the wizard offers it as "New from Learn"
 * and each catalog feature is checked the other way round:
 *   stale    every one of its documentation pages is gone from Learn
 *   updated  a page it cites changed since the last run
 *
 * Everything fetched is untrusted text. It is sanitized and capped on the way
 * in (see topic-sanitize.js) and is only ever stored and displayed as data.
 * Learn answers a page it cannot give with a sentence, not an error, so every
 * answer is checked first (learn-page-status.js): a failure is never a title or
 * a summary, a page that is gone is looked for at its current address
 * (topic-resolve.js) before it is left out, and what the run found is recorded
 * as `stats.health` (topic-health.js).
 * The run has a call budget and a deadline; if either runs out the result is
 * flagged `partial` and earlier topics are carried forward instead of dropped.
 * A run that cannot reach Learn at all throws, so a failure is never stored.
 */

import {
  LEARN_HOST,
  MAX_SUMMARY,
  MAX_TITLE,
  cleanText,
  contentHash,
  isProductDoc,
  matchKey,
  normalizeLearnUrl,
  topicId,
} from "./topic-sanitize.js";
import { DEFAULT_HARNESS_IDS, SNAPSHOT_SCHEMA_VERSION, UNCATEGORIZED, listHash } from "./topic-snapshot.js";
import { consolidateTopics, isBoilerplateSummary } from "./topic-consolidate.js";
import { conceptProducts } from "./coverage.js";
import { DEFAULT_PRODUCT, getProduct, productOf } from "./products.js";
import { isFailureSummary, learnFailure } from "./learn-page-status.js";
import { createMoveIndex, resolveMovedPage } from "./topic-resolve.js";

export const LEARN_DOCS_HUB = `https://${LEARN_HOST}/en-us/microsoft-copilot-studio/`;

const SEEDS = [
  LEARN_DOCS_HUB,
  `https://${LEARN_HOST}/microsoft-copilot-studio/harnesses-overview`,
  `https://${LEARN_HOST}/microsoft-copilot-studio/agents-experience/overview`,
  `https://${LEARN_HOST}/microsoft-copilot-studio/agents-experience/overview-customer-conversation`,
];

const CUSTOMER_CONVERSATION_QUERIES = [
  "Copilot Studio Customer Conversation harness overview",
  "Copilot Studio Customer Assist Agent build a new agent Customer Conversation harness",
  "Copilot Studio Customer Conversation harness deploy agent voice chat",
  "Copilot Studio Customer Conversation harness evaluate and monitor",
];

export const DEFAULT_LIMITS = {
  maxCalls: 500,
  maxTopicPages: 250,
  maxTopics: 400,
  concurrency: 4,
  deadlineMs: 4 * 60000,
  maxConsecutiveErrors: 8,
  minTopics: 10,
  // Searches spent looking for where a missing page moved, after the cheaper guesses fail.
  maxResolveSearches: 30,
};

export class DiscoveryError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "DiscoveryError";
    this.reason = reason;
  }
}

class BudgetStop extends Error {}

// How many moved pages a snapshot names (from and to), so the figures stay small however much moved.
const MAX_MOVES_KEPT = 50;

// Pages that are not something a lab can teach: release notes, adoption and guidance material, samples, and compliance pages.
const EXCLUDED_PATH =
  /\/(whats-new|release-plans?|troubleshoot[\w-]*|faq[\w-]*|toc|index|guidance|apps-experience)(\/|$)|\/(adoption-[\w-]+|kit-[\w-]+|agent-samples|fundamentals-support|admin-certification|data-location|geo-data-residency)$/;

/** Which concept a new topic belongs to, by its URL and title. The first matching rule wins. */
const CONCEPT_RULES = [
  ["choose-harness", /harness(es)?-overview|choose[- ]your[- ]harness|which[- ]harness/],
  ["mcp", /\bmcp\b|model[- ]context[- ]protocol/],
  ["hooks", /\bhooks?\b/],
  ["skills", /\bskills?\b|prompt[- ](tool|node)|custom[- ]prompt/],
  ["memory", /\bmemory\b/],
  ["files-code", /created[- ]files|code[- ]interpreter|code[- ]execution|\bfiles?\b/],
  ["subagents", /sub-?agents?|connected[- ]agents?|agent[- ]to[- ]agent|add[- ](?:other[- ])?agents?|task[- ]agents?/],
  ["triggers", /\btriggers?\b/],
  ["workflows", /workflows?|\bflows?\b/],
  ["knowledge", /knowledge|sharepoint|foundry[- ]iq|grounding|generative[- ]answers/],
  ["billing", /billing|credits?|licens|usage[- ]estimator|capacity/],
  ["testing", /\btest|evaluat|debug|activity[- ]trace|preview[- ]/],
  ["monitor", /analytics|monitor|transcripts?|insights|conversation[- ]history/],
  ["publish", /publish|channels?|deploy|\bshare\b|teams|whatsapp|facebook|telephony|voice|website|sms/],
  ["security", /authenticat|security|content[- ]moderation|safety|single[- ]sign|\bsso\b|\bauth\b/],
  ["governance", /govern|data[- ]loss|\bdlp\b|\balm\b|solutions?|admin|environment|compliance|inventory|identit/],
  ["integrations", /integrat|salesforce|servicenow|\bsap\b|jira|gateway|microsoft[- ]365|work[- ]iq|dataverse|power[- ]automate/],
  ["sdk", /\bsdk\b|extension|\bapi\b|visual[- ]studio|vs[- ]code|developer/],
  ["tools", /connectors?|\btools?\b|plugins?|actions?|computer[- ]use/],
  ["conversation-design", /topics?|entit|slot|adaptive[- ]card|power[- ]fx|variables?|\bnodes?\b|trigger[- ]phrase|conversation/],
  ["instructions", /instructions?/],
  ["model-orchestration", /\bmodels?\b|orchestrat|generative/],
  ["create-agent", /create|build|get[- ]started|first[- ]bot|quickstart|overview|what[- ]is/],
];

const INTRO_LEVEL = /overview|what-is|get-started|build-new|quickstart|first-bot|about/;
const ADVANCED_LEVEL = /govern|admin|security|vnet|\bsdk\b|\balm\b|\bdlp\b|network|custom-connector/;

// ── Parsing ──────────────────────────────────────────────────────────────────

// Lead-in sentences that appear on many pages and say nothing about the topic.
const BOILERPLATE = /powered by the (standard|microsoft copilot|customer conversation) harness\.?$|^applies to\b|^this article (applies to|is|was) (multiple harnesses|updated|archived)/i;

/**
 * Every `[text](url)` link with the headings in force where it appears, so a section can say which harness a link belongs to.
 * `dir` is true when the link names a folder (it ends with a slash), because the links on that page are then read against
 * the folder: `canvas-apps/start` on `/power-apps/maker/` is `/power-apps/maker/canvas-apps/start`, while the same link on a
 * page without the slash would drop the last segment of the address and point at a page that is not there.
 */
export function extractLinks(markdown, baseUrl) {
  const links = [];
  let h2 = "";
  let h3 = "";
  for (const line of String(markdown || "").split(/\r?\n/)) {
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      if (heading[1].length <= 2) {
        h2 = heading[2];
        h3 = "";
      } else if (heading[1].length === 3) h3 = heading[2];
      continue;
    }
    for (const match of line.matchAll(/(!?)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (match[1]) continue;
      const url = normalizeLearnUrl(match[3], baseUrl);
      if (url) links.push({ url, text: cleanText(match[2], MAX_TITLE), heading: `${h2} ${h3}`, dir: endsWithSlash(match[3], baseUrl) });
    }
  }
  return links;
}

/** True when the address a link resolves to ends with a slash (the link names a folder). */
function endsWithSlash(raw, baseUrl) {
  try {
    return new URL(raw.trim(), baseUrl).pathname.endsWith("/");
  } catch {
    return false;
  }
}

/** The address a page's own links are read against: a folder page gets its slash back. */
function linkBase(url, dir) {
  return dir && !url.endsWith("/") ? `${url}/` : url;
}

export function parsePage(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const titleIndex = lines.findIndex((line) => /^#\s+\S/.test(line));
  const rawTitle = titleIndex >= 0 ? lines[titleIndex].replace(/^#\s+/, "") : "";
  let summary = "";
  for (const line of lines.slice(titleIndex + 1)) {
    const text = line.trim();
    if (!text) continue;
    if (/^(#|>|\||!\[|[-*]\s|\d+\.\s|\[This article|(?:Note|Important|Tip|Caution|Warning|Applies to)\b)/i.test(text)) continue;
    const cleaned = cleanText(text, MAX_SUMMARY);
    if (BOILERPLATE.test(cleaned) || isBoilerplateSummary(cleaned)) continue;
    if (cleaned.length >= 40) {
      summary = cleaned;
      break;
    }
  }
  const head = lines.slice(0, 12).join(" ");
  return { title: cleanText(rawTitle, MAX_TITLE), rawTitle, summary, head };
}

/** Availability only when the page says so. Silence is `null`, never a guess. */
export function availabilityOf(rawTitle, head) {
  if (/\(retired\)|\(deprecated\)/i.test(rawTitle)) return "retired";
  if (/(this (feature|article|connector|capability)|it)\b.{0,40}\b(has been|was|is) (retired|deprecated)\b/i.test(head)) return "retired";
  if (/\(preview\)/i.test(rawTitle) || /\b(?:prerelease|preview) documentation\b/i.test(head)) return "preview";
  return null;
}

function hintFromHeading(heading) {
  const hints = new Set();
  if (/customer conversation/i.test(heading)) hints.add("customer-conversation");
  if (/(microsoft|github) copilot harness/i.test(heading)) hints.add("microsoft-copilot");
  if (/standard harness/i.test(heading)) hints.add("standard");
  return hints;
}

/** The harnesses a topic belongs to, from the sections that link it, its path, and its title. */
export function harnessesFor({ url, title = "", hints = new Set() }) {
  const found = new Set(hints);
  const path = matchKey(new URL(url).pathname);
  const key = `${path} ${title}`.toLowerCase();
  if (/customer-conversation|customer conversation/.test(key)) found.add("customer-conversation");
  else if (/\/(agents|workflows)-experience\//.test(path) || /\(microsoft copilot\)|\bin the (?:microsoft|github) copilot harness\b/i.test(title)) found.add("microsoft-copilot");
  if (/standard harness/i.test(title)) found.add("standard");
  if (!found.size) found.add("standard");
  return DEFAULT_HARNESS_IDS.filter((id) => found.has(id));
}

export function conceptFor({ url, title = "" }) {
  const key = `${matchKey(new URL(url).pathname).replace(/^\/microsoft-copilot-studio\//, "")} ${title}`.toLowerCase();
  for (const [concept, pattern] of CONCEPT_RULES) if (pattern.test(key)) return concept;
  return UNCATEGORIZED;
}

function medianLevel(levels) {
  if (!levels.length) return 200;
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function levelFor({ url, conceptId }, conceptLevels) {
  const slug = matchKey(new URL(url).pathname);
  if (INTRO_LEVEL.test(slug)) return 100;
  if (ADVANCED_LEVEL.test(slug)) return 300;
  return conceptLevels.get(conceptId) || 200;
}

/** The level a page's address suggests (the same rule discovery uses when no concept level is known). */
export function levelForUrl(url, conceptId = UNCATEGORIZED) {
  return levelFor({ url, conceptId }, new Map());
}

function parseSearch(result) {
  const text = (result?.content || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
  try {
    const parsed = JSON.parse(text);
    const items = Array.isArray(parsed) ? parsed : parsed?.results || [];
    return items.map((item) => ({
      title: String(item?.title || ""),
      url: String(item?.contentUrl || item?.url || ""),
      excerpt: String(item?.content || ""),
    }));
  } catch {
    return [];
  }
}

// ── Budgeted access to the Learn MCP server ─────────────────────────────────

function abortError(reason) {
  return new DOMException(String(reason || "Operation cancelled"), "AbortError");
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function createContext({ session, limits, signal, now }) {
  const ctx = {
    session,
    limits,
    signal,
    calls: 0,
    errors: 0,
    consecutive: 0,
    partial: null,
    deadlineAt: now() + limits.deadlineMs,
    now,
    pages: new Map(),
  };

  ctx.call = async (name, args) => {
    if (signal?.aborted) throw abortError(signal.reason);
    if (ctx.partial) throw new BudgetStop(ctx.partial);
    if (ctx.calls >= limits.maxCalls) {
      ctx.partial = "call-budget";
      throw new BudgetStop(ctx.partial);
    }
    if (ctx.now() >= ctx.deadlineAt) {
      ctx.partial = "deadline";
      throw new BudgetStop(ctx.partial);
    }
    ctx.calls += 1;
    try {
      const result = await session.call(name, args);
      ctx.consecutive = 0;
      return result;
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      ctx.errors += 1;
      ctx.consecutive += 1;
      if (ctx.consecutive >= limits.maxConsecutiveErrors) {
        ctx.partial = "errors";
        throw new BudgetStop(ctx.partial);
      }
      throw err;
    }
  };

  const fetchText = async (url) => {
    const result = await ctx.call("microsoft_docs_fetch", { url });
    return (result?.content || []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
  };

  /**
   * Read one page once per run. Learn answers a page it cannot give with a sentence, not an error, so the answer is
   * checked before it is read as an article (see learn-page-status.js). `missing` means the page is not there (Learn said
   * so, or sent the address to a landing page); `error` is anything transient or unreadable; `skipped` means the budget ran out.
   */
  ctx.page = async (url) => {
    if (ctx.pages.has(url)) return ctx.pages.get(url);
    let page;
    try {
      let text = await fetchText(url);
      let failure = learnFailure(text);
      // "possibly a 404 or network error" and a busy server say nothing sure about the page, so ask once more before believing it.
      if (failure?.retryable) {
        text = await fetchText(url);
        failure = learnFailure(text);
      }
      if (!failure) page = { state: "ok", markdown: text, hash: contentHash(text) };
      else if (["gone", "unretrievable", "landing"].includes(failure.kind)) page = { state: "missing", markdown: "", failure: failure.kind };
      else page = { state: "error", markdown: "", failure: failure.kind };
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      page = { state: err instanceof BudgetStop ? "skipped" : "error", markdown: "" };
    }
    // A failed read is not remembered as a result: only the run's own pages map holds it, for this run.
    ctx.pages.set(url, page);
    return page;
  };

  ctx.search = async (query) => {
    try {
      return parseSearch(await ctx.call("microsoft_docs_search", { query }));
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      return [];
    }
  };
  return ctx;
}

// ── The run ──────────────────────────────────────────────────────────────────

function day(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * @param {object} options
 * @param {{ok:boolean, call:Function}} options.session an open Learn MCP session
 * @param {{features:object[], concepts:object[], version?:string, endpoint?:string}} options.catalog
 * @param {string} [options.product] the product to discover topics for (default Copilot Studio). Discovery starts at
 *   that product's Learn hub, follows only links under its Learn roots, and compares only its own catalog features.
 * @param {object|null} [options.previous] the last good snapshot, for change detection
 * @returns {Promise<object>} a snapshot (see topic-snapshot.js)
 */
export async function discoverSnapshot({
  session,
  catalog,
  product = DEFAULT_PRODUCT,
  previous = null,
  limits: limitOverrides = {},
  signal,
  now = Date.now,
  onProgress,
}) {
  if (!session?.ok) throw new DiscoveryError(`Microsoft Learn is not reachable${session?.error ? `: ${session.error}` : ""}`, "unreachable");
  const productDef = getProduct(product);
  const keywordRule = productDef?.topicKeywords?.length
    ? new RegExp(`\\b(?:${productDef.topicKeywords.map((word) => String(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:s|es)?\\b`, "i")
    : null;
  if (!productDef) throw new DiscoveryError(`Unknown product "${product}".`, "unknown-product");
  const isDefault = product === DEFAULT_PRODUCT;
  const roots = productDef.learnRoots.map((root) => normalizeLearnUrl(root)).filter(Boolean);
  const hubUrl = isDefault ? LEARN_DOCS_HUB : productDef.learnHubUrl;
  const seeds = isDefault ? SEEDS : [...new Set([productDef.learnHubUrl, ...productDef.learnRoots])];
  const limits = { ...DEFAULT_LIMITS, ...limitOverrides };
  const ctx = createContext({ session, limits, signal, now });
  const today = day(now());
  const features = (catalog.features || []).filter((f) => productOf(f) === product);
  const concepts = (catalog.concepts || []).filter((c) => conceptProducts(c).includes(product));

  const levelsByConcept = new Map();
  for (const concept of concepts) {
    levelsByConcept.set(concept.id, medianLevel((concept.features || []).map((id) => features.find((f) => f.id === id)?.level).filter(Boolean)));
  }
  const conceptOfFeature = new Map(concepts.flatMap((c) => (c.features || []).map((id) => [id, c.id])));

  // Which catalog features cite which page. The old harness name in a URL matches the new one.
  const featuresByPage = new Map();
  const catalogUrls = new Map();
  for (const feature of features) {
    for (const raw of feature.docUrls || []) {
      const url = normalizeLearnUrl(raw);
      if (!url) continue;
      const key = matchKey(url);
      if (!featuresByPage.has(key)) featuresByPage.set(key, new Set());
      featuresByPage.get(key).add(feature.id);
      catalogUrls.set(key, url);
    }
  }

  const candidates = new Map();
  const addCandidate = (url, { title = "", hints = new Set(), excerpt = "", priority, retain = false, dir = false, movedFrom = null }) => {
    if (!isProductDoc(url, roots) || EXCLUDED_PATH.test(url) || candidates.size >= limits.maxTopics * 2) return;
    const key = matchKey(url);
    const existing = candidates.get(key);
    if (existing) {
      for (const hint of hints) existing.hints.add(hint);
      existing.priority = Math.min(existing.priority, priority);
      existing.retain = existing.retain || retain;
      existing.dir = existing.dir || dir;
      existing.movedFrom = existing.movedFrom || movedFrom;
      if (!existing.title && title) existing.title = title;
      if (!existing.excerpt && excerpt) existing.excerpt = excerpt;
      return;
    }
    candidates.set(key, { url, title, hints: new Set(hints), excerpt, priority, retain, dir, movedFrom });
  };

  // A. Section index pages. A seed that is a product root or ends with a slash is a folder page, so its links stay in its folder.
  onProgress?.(`Reading the ${productDef.shortName} documentation index`);
  let hubOk = false;
  for (const seed of seeds) {
    const page = await ctx.page(seed);
    if (page.state !== "ok") continue;
    if (seed === hubUrl) hubOk = true;
    const seedUrl = normalizeLearnUrl(seed);
    const seedIsFolder = seed.endsWith("/") || roots.includes(seedUrl);
    if (seedUrl) addCandidate(seedUrl, { priority: 0, dir: seedIsFolder });
    for (const link of extractLinks(page.markdown, linkBase(seed, seedIsFolder))) {
      addCandidate(link.url, { title: link.text, hints: hintFromHeading(link.heading), priority: 0, dir: link.dir });
    }
  }
  if (!hubOk) throw new DiscoveryError(`The ${productDef.shortName} documentation index could not be read from Microsoft Learn.`, "index-unavailable");

  // B. Targeted searches, so pages the index does not link are still found.
  onProgress?.("Searching Microsoft Learn for each concept");
  const queries = isDefault
    ? [
        ...concepts.flatMap((concept) => [
          `Microsoft Copilot Studio ${concept.name} Microsoft Copilot harness`,
          `Microsoft Copilot Studio ${concept.name} standard harness`,
        ]),
        ...CUSTOMER_CONVERSATION_QUERIES,
      ]
    : concepts.length
    ? concepts.map((concept) => `${productDef.name} ${concept.name}`)
    : // A product added from Learn has no concepts of its own, so a few general searches stand in for them.
      [`${productDef.name} overview`, `${productDef.name} get started`, `${productDef.name} AI and Copilot`];
  const found = await mapLimit(queries, limits.concurrency, (query) => ctx.search(query));
  found.forEach((items) => {
    for (const item of items) {
      const url = normalizeLearnUrl(item.url);
      if (url) addCandidate(url, { title: cleanText(item.title, MAX_TITLE), excerpt: cleanText(item.excerpt, MAX_SUMMARY), priority: 1, dir: endsWithSlash(item.url) });
    }
  });

  // Topics from the last good run are re-read directly, so a search that happens to return different results
  // cannot make a topic flap in and out of the list. A topic leaves only when Learn says its page is gone.
  for (const before of previous?.topics || []) {
    const subByUrl = new Map((before.subtopics || []).map((s) => [s.url, s]));
    for (const url of before.urls || []) {
      const sub = subByUrl.get(url);
      addCandidate(url, {
        title: sub?.title || before.title,
        excerpt: sub?.summary || before.summary,
        hints: new Set(before.harnesses),
        priority: 2,
        retain: true,
      });
    }
  }

  // C. The pages the catalog cites, to see which still exist and which changed.
  onProgress?.("Checking the pages the catalog cites");
  await mapLimit([...catalogUrls.values()], limits.concurrency, (url) => ctx.page(url));

  // D. Every candidate page, index-linked ones first, then search hits, then pages they link to.
  onProgress?.("Reading the discovered pages");
  const processed = new Set();
  let pagesRead = 0;
  while (pagesRead < limits.maxTopicPages && !ctx.partial) {
    const batch = [...candidates.values()]
      .filter((c) => !processed.has(matchKey(c.url)) && !ctx.pages.has(c.url))
      .sort((a, b) => a.priority - b.priority)
      .slice(0, Math.min(limits.concurrency * 4, limits.maxTopicPages - pagesRead));
    if (!batch.length) break;
    await mapLimit(batch, limits.concurrency, async (candidate) => {
      processed.add(matchKey(candidate.url));
      const page = await ctx.page(candidate.url);
      pagesRead += 1;
      if (page.state === "ok" && candidate.priority < 2) {
        for (const link of extractLinks(page.markdown, linkBase(candidate.url, candidate.dir))) addCandidate(link.url, { title: link.text, priority: 2, dir: link.dir });
      }
    });
  }

  // D2. A page Learn says is gone is looked for at its current address before it is left out: Learn moves articles between
  // folders, and an address that came from an older list or from a link read against the wrong folder is a 404 even though
  // the article is still there.
  onProgress?.("Looking for pages that moved");
  const health = { checked: 0, moved: 0, dropped: 0, unverified: 0, listed: 0, moves: [] };
  const moveIndex = createMoveIndex();
  for (const [url, page] of ctx.pages) {
    const canonical = normalizeLearnUrl(url);
    if (page.state === "ok" && canonical) moveIndex.noteLive(canonical, roots);
  }
  let resolveSearches = 0;
  const resolveSearch = (query) => {
    resolveSearches += 1;
    return ctx.search(query);
  };
  const resolveGone = async (url, title) => {
    if (ctx.partial) return null;
    const resolved = await resolveMovedPage({
      url,
      roots,
      index: moveIndex,
      readPage: (candidateUrl) => ctx.page(candidateUrl),
      search: resolveSearch,
      canSearch: () => resolveSearches < limits.maxResolveSearches,
      productName: productDef.name,
    });
    if (resolved) {
      health.moved += 1;
      if (health.moves.length < MAX_MOVES_KEPT) health.moves.push({ from: url, to: resolved.url });
    }
    return resolved;
  };
  const gone = [...candidates.values()]
    .filter((c) => ctx.pages.get(c.url)?.state === "missing" && (c.priority < 2 || c.retain))
    .sort((a, b) => a.priority - b.priority || a.url.localeCompare(b.url));
  for (const candidate of gone) {
    const resolved = await resolveGone(candidate.url, candidate.title);
    if (!resolved) continue;
    candidate.resolvedTo = resolved.url;
    // The article lives at its new address now. Add it as a candidate of its own (it may already be one).
    addCandidate(resolved.url, { title: candidate.title, hints: candidate.hints, excerpt: candidate.excerpt, priority: candidate.priority, retain: candidate.retain, movedFrom: candidate.url });
    if (!candidates.has(matchKey(resolved.url))) candidate.resolvedTo = null;
  }
  // A catalog page that moved still counts for its feature, so the feature is not reported as gone.
  const catalogMoved = new Map();
  for (const url of catalogUrls.values()) {
    if (ctx.pages.get(url)?.state !== "missing") continue;
    const known = candidates.get(matchKey(url))?.resolvedTo;
    const resolved = known ? { url: known, page: ctx.pages.get(known) } : await resolveGone(url, "");
    if (resolved) catalogMoved.set(url, resolved);
  }

  // E. Build topics.
  const previousTopics = new Map();
  for (const before of previous?.topics || []) {
    previousTopics.set(before.id, before);
    for (const sub of before.subtopics || []) {
      if (!previousTopics.has(sub.id)) previousTopics.set(sub.id, { ...before, id: sub.id, contentHash: null });
    }
  }
  const topics = [];
  const seenIds = new Set();
  for (const candidate of candidates.values()) {
    // A page that moved is listed at its new address, which is a candidate of its own.
    if (candidate.resolvedTo) continue;
    const page = ctx.pages.get(candidate.url);
    if (page?.state === "missing") {
      if (candidate.priority < 2 || candidate.retain) health.dropped += 1;
      continue;
    }
    // A page only linked from another article has nothing but link text to go on, which is too thin to offer as a topic.
    if (page?.state !== "ok" && candidate.priority >= 2 && !candidate.retain) continue;
    // A saved summary that is Learn's failure sentence says nothing about the page, and the page cannot be read to replace it.
    if (page?.state !== "ok" && isFailureSummary(candidate.excerpt)) {
      health.dropped += 1;
      continue;
    }
    const parsed = page?.state === "ok" ? parsePage(page.markdown) : null;
    const title = parsed?.title || candidate.title;
    if (!title) continue;
    const id = topicId(candidate.url);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const summary = parsed?.summary || (!isBoilerplateSummary(candidate.excerpt) ? candidate.excerpt : "") || `${title}: see the linked Microsoft Learn article.`;
    const harnesses = productDef.hasHarnesses ? harnessesFor({ url: candidate.url, title: parsed?.rawTitle || title, hints: candidate.hints }) : [];
    const coveredBy = [...(featuresByPage.get(matchKey(candidate.url)) || [])];
    // A product whose Learn roots are broader than its AI features (SharePoint) keeps only pages that mention them.
    if (!coveredBy.length && keywordRule && !keywordRule.test(`${title} ${summary} ${candidate.url}`)) continue;
    const conceptId = coveredBy.length ? conceptOfFeature.get(coveredBy[0]) || UNCATEGORIZED : conceptFor({ url: candidate.url, title });
    const hash = page?.state === "ok" ? page.hash : contentHash(`${title}\n${summary}`);
    const before = previousTopics.get(id) || (candidate.movedFrom ? previousTopics.get(topicId(candidate.movedFrom)) : undefined);
    // Listed without its page having been read this time (Learn was busy, or the budget ran out).
    if (page?.state !== "ok") health.unverified += 1;
    topics.push({
      id,
      title,
      // Only a topic of another product names its product, so a Copilot Studio snapshot is unchanged.
      ...(isDefault ? {} : { product }),
      summary: cleanText(summary, MAX_SUMMARY),
      urls: [candidate.url],
      harnesses,
      conceptId,
      availability: parsed ? availabilityOf(parsed.rawTitle, parsed.head) : null,
      status: coveredBy.length ? "covered" : "new",
      featureIds: coveredBy.sort(),
      level: levelFor({ url: candidate.url, conceptId }, levelsByConcept),
      firstSeen: before?.firstSeen || today,
      lastSeen: today,
      changedAt: before?.contentHash && before.contentHash !== hash ? today : before?.changedAt ?? null,
      contentHash: hash,
    });
    if (topics.length >= limits.maxTopics) break;
  }

  // A partial run keeps what earlier runs knew instead of silently dropping it.
  if (ctx.partial) {
    for (const before of previous?.topics || []) {
      const anySeen = seenIds.has(before.id) || (before.subtopics || []).some((s) => seenIds.has(s.id));
      if (!anySeen && !isFailureSummary(before.summary)) topics.push(before);
    }
  }
  if (topics.length < limits.minTopics) {
    throw new DiscoveryError(`Only ${topics.length} topic(s) were found, which is too few to trust, so the list was not updated.`, "too-few");
  }

  const consolidatedTopics = consolidateTopics(topics, {
    catalogFeatures: features,
    catalogConcepts: concepts,
  }).map((topic) => {
    const before = previous?.topics?.find((t) => t.id === topic.id);
    if (!before) return topic;
    return {
      ...topic,
      changedAt: before.contentHash !== topic.contentHash ? today : before.changedAt ?? null,
    };
  });

  // F. Catalog features checked against what Learn still serves.
  const previousChecks = new Map((previous?.catalog || []).map((c) => [c.featureId, c]));
  const checks = features.map((feature) => {
    const urls = [...new Set((feature.docUrls || []).map((u) => normalizeLearnUrl(u)).filter(Boolean))];
    const pages = urls.map((url) => {
      const own = catalogUrls.get(matchKey(url)) || url;
      return { url, page: catalogMoved.get(own)?.page || ctx.pages.get(own) };
    });
    const ok = pages.filter((p) => p.page?.state === "ok");
    const missing = pages.filter((p) => p.page?.state === "missing").map((p) => p.url);
    const before = previousChecks.get(feature.id);
    if (!urls.length || (!ok.length && missing.length !== urls.length)) {
      return { featureId: feature.id, status: before?.status === "stale" ? "stale" : "unknown", contentHash: before?.contentHash ?? null, changedAt: before?.changedAt ?? null, missing: before?.missing || [] };
    }
    if (!ok.length) return { featureId: feature.id, status: "stale", contentHash: null, changedAt: before?.changedAt ?? null, missing: missing.sort() };
    const combined = contentHash(ok.map((p) => `${p.url}:${p.page.hash}`).sort().join("|"));
    const changed = Boolean(before?.contentHash) && before.contentHash !== combined;
    return {
      featureId: feature.id,
      status: changed ? "updated" : before?.status === "updated" && before.contentHash === combined ? "updated" : "current",
      contentHash: combined,
      changedAt: changed ? today : before?.changedAt ?? null,
      missing: missing.sort(),
    };
  });

  const pageHashes = {};
  for (const [url, page] of [...ctx.pages].sort(([a], [b]) => a.localeCompare(b))) if (page.state === "ok" && normalizeLearnUrl(url) === url) pageHashes[url] = page.hash;

  // The figures a person can check the list against: how many pages were read, how many of the addresses were out of date and
  // found again, how many were left out because Learn has no such page, and how many are listed without being read this time.
  health.checked = ctx.pages.size;
  health.listed = consolidatedTopics.length;

  const snapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    generatedAt: new Date(now()).toISOString(),
    source: "microsoft-learn-mcp",
    ...(isDefault ? {} : { product }),
    catalogVersion: catalog.version ?? null,
    partial: Boolean(ctx.partial),
    partialReason: ctx.partial,
    stats: { calls: ctx.calls, errors: ctx.errors, pagesRead, searches: queries.length, health },
    topics: consolidatedTopics,
    catalog: checks.sort((a, b) => a.featureId.localeCompare(b.featureId)),
    pageHashes,
  };
  snapshot.listHash = listHash(snapshot);
  return snapshot;
}
