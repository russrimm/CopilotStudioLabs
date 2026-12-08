/**
 * Feature catalog for every product the Dynamic Microsoft Training and Lab Generator covers.
 *
 * Loads `features.json` (Copilot Studio) plus `catalog/<product>.json` for each
 * other product, and exposes lookup / dependency helpers used by the lab
 * planner, the portal wizard, and the CLI.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readCatalogFile } from "./catalog-source.js";
import { getConcepts, getKnownCoverageGaps, getRecommendations, validateConcepts } from "./concepts.js";
import { extractFeatureLearnLinks } from "./learn-citations.js";
import { getBuiltInProducts, getProductGroups, harnessProduct, productOf, validateProducts } from "./products.js";
import { getDifferences, validateDifferences } from "./differences.js";
import { validateScreenshotSlots } from "./slots.js";
import { getDynamicFeature, resolveLearnedTopicId } from "./topic-store.js";
import { validateWaits } from "./wait-notes.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.join(__dirname, "features.json");

let cached = null;

function index(raw) {
  const categories = raw.categories || [];
  const features = raw.features || [];

  const byId = new Map(features.map((f) => [f.id, f]));
  const categoryIds = new Set(categories.map((c) => c.id));

  return {
    version: raw.version,
    product: raw.product,
    vendorHosts: raw.vendorHosts || [],
    harnesses: (raw.harnesses || []).map((h) => ({ ...h, product: harnessProduct(h) })),
    categories,
    features,
    byId,
    categoryIds,
  };
}

function load() {
  if (cached) return cached;
  cached = index(readCatalogFile(CATALOG_PATH));
  return cached;
}

/**
 * The learner level each feature targets. `level` is one of these numbers:
 * 100 is the basics of making an agent and testing it, 200 adds tools, skills,
 * and MCP servers, and 300 covers custom connectors, ALM, governance, and the
 * other advanced topics.
 */
export const LEVELS = [
  { level: 100, label: "Beginner", description: "Make an agent and test it." },
  { level: 200, label: "Intermediate", description: "Add tools, skills, MCP servers, and workflows." },
  { level: 300, label: "Advanced", description: "Custom connectors, ALM, governance, and enterprise integration." },
];

export const AVAILABILITY_VALUES = ["ga", "preview", "retired"];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

/** A timestamp's calendar date as YYYY-MM-DD in UTC. */
function isoDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The pages a feature may claim to have been verified against: its own curated
 * Microsoft Learn links and its own vendor sources (issue #39). A URL from
 * anywhere else would let a feature borrow another page's freshness.
 */
export function verificationSources(feature) {
  const vendor = Array.isArray(feature?.thirdPartySources)
    ? feature.thirdPartySources.map((source) => source?.url).filter((url) => typeof url === "string")
    : [];
  return [...new Set([...(feature?.docUrls || []), ...vendor])];
}

/**
 * Freshness problems for one feature (issue #42).
 *
 * `lastVerified` is the day someone last compared the feature's steps against
 * `verifiedAgainst`. Both are required so a stale step list is detectable, and
 * both are checked strictly because the builder quotes them to learners.
 * A date one day ahead of UTC is tolerated so a maintainer east of UTC can
 * stamp their own "today".
 */
export function freshnessProblems(feature, now = Date.now()) {
  const problems = [];
  const id = feature?.id || "(unnamed feature)";
  const day = feature?.lastVerified;
  const dayMs = typeof day === "string" && ISO_DAY.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;

  if (day === undefined || day === null || day === "") {
    problems.push(`${id}: missing lastVerified (the YYYY-MM-DD date its steps were last checked against verifiedAgainst)`);
  } else if (Number.isNaN(dayMs) || isoDay(dayMs) !== day) {
    // The round trip rejects dates JavaScript would silently roll over, such as 2026-02-30.
    problems.push(`${id}: lastVerified "${day}" is not a valid YYYY-MM-DD date`);
  } else if (day > isoDay(now + DAY_MS)) {
    problems.push(`${id}: lastVerified ${day} is in the future`);
  }

  const url = feature?.verifiedAgainst;
  if (url === undefined || url === null || url === "") {
    problems.push(`${id}: missing verifiedAgainst (the documentation URL its steps were checked against)`);
    return problems;
  }

  let parsed = null;
  try {
    parsed = new URL(String(url));
  } catch {
    /* reported below */
  }
  if (!parsed || parsed.protocol !== "https:") {
    problems.push(`${id}: verifiedAgainst "${url}" must be an https URL`);
  } else if (!verificationSources(feature).includes(url)) {
    problems.push(`${id}: verifiedAgainst ${url} is not one of this feature's docUrls or thirdPartySources`);
  }
  return problems;
}

export function getCatalog() {
  return load();
}

export function getCategories() {
  const { categories, features } = load();
  return categories.map((cat) => ({
    ...cat,
    products: categoryProducts(cat),
    featureCount: features.filter((f) => f.category === cat.id).length,
  }));
}

export function getFeatures() {
  return load().features;
}

/** The harnesses a feature can be tagged with, in display order. */
export function getHarnesses() {
  return load().harnesses;
}

/**
 * A catalog feature, or a topic discovered on Microsoft Learn (including merged companion IDs).
 * `excludedSubtopics` leaves sub-topics out of a discovered topic; it has no effect on a catalog feature.
 */
export function getFeature(id, { harness = null, excludedSubtopics = null } = {}) {
  const data = load();
  if (data.byId.has(id)) return data.byId.get(id);
  const dynamic = getDynamicFeature(id, { excludedSubtopics });
  if (dynamic) return dynamic;
  const coveredId = resolveLearnedTopicId(id, { harness, allowCoveredFeature: true });
  return coveredId ? data.byId.get(coveredId) || null : null;
}

export function getCoreFeatures() {
  return load().features.filter((f) => f.core);
}

/** Features grouped by category, in catalog order — the shape the wizard renders. */
export function getFeaturesByCategory() {
  const { categories, features } = load();
  return categories.map((cat) => ({
    ...cat,
    products: categoryProducts(cat),
    features: features
      .filter((f) => f.category === cat.id)
      .map((f) => ({
        id: f.id,
        name: f.name,
        product: productOf(f),
        level: f.level,
        minutes: f.minutes,
        core: Boolean(f.core),
        thirdPartyConnector: Boolean(f.thirdPartyConnector),
        summary: f.summary,
        harness: f.harness || [],
        availability: f.availability || null,
        harnessNote: f.harnessNote || null,
        prereqs: f.prereqs || [],
        relatedLabs: f.relatedLabs || [],
        docUrls: f.docUrls || [],
        learnLinks: extractFeatureLearnLinks(f),
      })),
  }));
}

/**
 * Expand a set of feature ids to include every transitive prerequisite.
 * Unknown ids are dropped. Returns ids only.
 */
export function expandPrereqs(ids) {
  const { byId } = load();
  const out = new Set();

  const visit = (id, seen) => {
    const feature = byId.get(id);
    if (!feature || out.has(id) || seen.has(id)) return;
    seen.add(id);
    for (const prereq of feature.prereqs || []) visit(prereq, seen);
    out.add(id);
  };

  for (const id of ids || []) visit(id, new Set());
  return [...out];
}

/**
 * Topologically order feature ids so prerequisites always come first, then by
 * level, then by catalog order. Assumes ids are already prereq-expanded.
 */
export function orderFeatures(ids) {
  const { byId, features, categories } = load();
  // Topics discovered on Learn have no catalog position; they sort after the catalog's own features.
  const lookup = (id) => byId.get(id) || getDynamicFeature(id);
  const catalogOrder = new Map(features.map((f, i) => [f.id, i]));
  const categoryOrder = new Map(categories.map((c, i) => [c.id, i]));
  const phaseWeight = { build: 0, deploy: 1 };
  const wanted = new Set(ids.filter((id) => lookup(id)));

  const ordered = [];
  const placed = new Set();
  const visiting = new Set();

  const rank = (id) => {
    const f = lookup(id);
    return [
      phaseWeight[f.phase] ?? 0,
      categoryOrder.get(f.category) ?? 99,
      f.level,
      catalogOrder.get(id) ?? features.length,
    ];
  };

  const candidates = [...wanted].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i += 1) {
      if (ra[i] !== rb[i]) return ra[i] - rb[i];
    }
    return 0;
  });

  const visit = (id) => {
    if (placed.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const feature = lookup(id);
    for (const prereq of feature.prereqs || []) {
      if (wanted.has(prereq)) visit(prereq);
    }
    visiting.delete(id);
    placed.add(id);
    ordered.push(id);
  };

  for (const id of candidates) visit(id);
  return ordered;
}

const HOST_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const LEARN_HOST = "learn.microsoft.com";
const SOURCE_FIELDS = ["vendor", "title", "url", "stability"];

/**
 * Check the vendor allowlist and every feature's `thirdPartySources` against it.
 *
 * The allowlist is the builder's whole trust boundary for non-Microsoft
 * content, so it is held tight: exact host names only, each with a reason, and
 * no entry that no feature uses.
 */
function validateVendorSources(features, vendorHosts, problems) {
  const allowed = new Map();
  if (!Array.isArray(vendorHosts)) {
    problems.push("vendorHosts must be an array of { host, reason } entries");
    vendorHosts = [];
  }
  vendorHosts.forEach((entry, position) => {
    const host = typeof entry?.host === "string" ? entry.host : "";
    if (!HOST_NAME.test(host)) {
      problems.push(`vendorHosts[${position}]: "${host}" must be a lower-case host name with no scheme, port, path, or wildcard`);
      return;
    }
    if (host === LEARN_HOST) {
      problems.push(`vendorHosts: ${host} is Microsoft Learn; cite it through docUrls, not as a vendor host`);
      return;
    }
    if (allowed.has(host)) problems.push(`vendorHosts: duplicate host ${host}`);
    if (typeof entry.reason !== "string" || !entry.reason.trim()) problems.push(`vendorHosts: ${host} needs a reason`);
    allowed.set(host, 0);
  });

  for (const f of features) {
    if (f.thirdPartySources === undefined) continue;
    if (!Array.isArray(f.thirdPartySources)) {
      problems.push(`${f.id}: thirdPartySources must be an array`);
      continue;
    }
    const urls = new Set();
    f.thirdPartySources.forEach((source, position) => {
      const label = `${f.id}: thirdPartySources[${position}]`;
      for (const field of SOURCE_FIELDS) {
        if (typeof source?.[field] !== "string" || !source[field].trim()) problems.push(`${label} needs a ${field}`);
      }
      if (typeof source?.title === "string" && /^https?:\/\//i.test(source.title.trim())) {
        problems.push(`${label}: title becomes the link text, so it must name the page rather than repeat a URL`);
      }
      if (typeof source?.url !== "string") return;

      let url;
      try {
        url = new URL(source.url);
      } catch {
        problems.push(`${label}: "${source.url}" is not a valid URL`);
        return;
      }
      if (url.protocol !== "https:") problems.push(`${label}: ${source.url} must use https`);
      if (url.username || url.password) problems.push(`${label}: ${source.url} must not carry credentials`);
      if (url.port) problems.push(`${label}: ${source.url} must use the default port`);
      if (url.hostname === LEARN_HOST) problems.push(`${label}: Microsoft Learn pages belong in docUrls`);
      else if (!allowed.has(url.hostname)) problems.push(`${label}: ${url.hostname} is not in vendorHosts`);
      else allowed.set(url.hostname, allowed.get(url.hostname) + 1);
      if (urls.has(source.url)) problems.push(`${label}: duplicate url ${source.url}`);
      urls.add(source.url);
    });
  }

  for (const [host, uses] of allowed) {
    if (!uses) problems.push(`vendorHosts: ${host} is not used by any feature's thirdPartySources; remove it`);
  }
}

/**
 * Check the harness definitions and every feature's harness tag against them.
 *
 * A catalog that declares no harnesses (a small test fixture, for example) is
 * not checked, so the tag stays optional until a catalog opts in. Once it
 * opts in, every feature must say which harness its steps and checks apply to.
 */
function validateHarnesses(features, harnesses, problems, products = getBuiltInProducts()) {
  if (!Array.isArray(harnesses) || !harnesses.length) return;
  const productsById = new Map(products.map((p) => [p.id, p]));
  const ids = new Set();
  harnesses.forEach((entry, position) => {
    const label = `harnesses[${position}]`;
    if (typeof entry?.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(entry.id)) {
      problems.push(`${label}: id must be a lower-case slug`);
      return;
    }
    if (ids.has(entry.id)) problems.push(`${label}: duplicate harness id ${entry.id}`);
    ids.add(entry.id);
    if (typeof entry.name !== "string" || !entry.name.trim()) problems.push(`${label}: ${entry.id} needs a name`);
    if (typeof entry.description !== "string" || !entry.description.trim()) problems.push(`${label}: ${entry.id} needs a description`);
    let url = null;
    try {
      url = new URL(String(entry.learnUrl));
    } catch {
      /* reported below */
    }
    if (!url || url.protocol !== "https:" || url.hostname !== LEARN_HOST) {
      problems.push(`${label}: ${entry.id} needs a learnUrl on ${LEARN_HOST}`);
    }
  });

  for (const f of features) {
    // A harness is a Copilot Studio idea. A feature of a product without harnesses carries no tag, and validateProducts rejects one that does.
    const harnessProductId = productOf(f);
    const owner = productsById.get(harnessProductId);
    if (owner && !owner.hasHarnesses) continue;
    const ofProduct = new Set(harnesses.filter((h) => harnessProduct(h) === harnessProductId).map((h) => h.id));
    if (!Array.isArray(f.harness) || !f.harness.length) {
      problems.push(`${f.id}: harness must list at least one of ${[...ofProduct].join(", ")}`);
    } else {
      for (const tag of f.harness) {
        if (!ids.has(tag)) problems.push(`${f.id}: unknown harness "${tag}"`);
        else if (!ofProduct.has(tag)) problems.push(`${f.id}: harness "${tag}" does not belong to product ${harnessProductId}`);
      }
      if (new Set(f.harness).size !== f.harness.length) problems.push(`${f.id}: harness lists a value twice`);
    }
    if (f.availability !== undefined && !AVAILABILITY_VALUES.includes(f.availability)) {
      problems.push(`${f.id}: availability must be one of ${AVAILABILITY_VALUES.join(", ")}`);
    }
    if (f.harnessNote !== undefined && (typeof f.harnessNote !== "string" || !f.harnessNote.trim())) {
      problems.push(`${f.id}: harnessNote must be a non-empty string`);
    }
  }
}

/** A category belongs to one or more products (default Copilot Studio); a feature's category must belong to the feature's product. */
export function categoryProducts(category) {
  return Array.isArray(category?.products) && category.products.length ? category.products : [productOf(null)];
}

function validateCategories({ categories, features, products }) {
  const problems = [];
  const productIds = new Set(products.map((p) => p.id));
  const byId = new Map(categories.map((c) => [c.id, c]));
  for (const category of categories) {
    for (const id of categoryProducts(category)) {
      if (!productIds.has(id)) problems.push(`category ${category.id}: unknown product "${id}"`);
    }
  }
  for (const f of features) {
    const category = byId.get(f.category);
    if (category && !categoryProducts(category).includes(productOf(f))) {
      problems.push(`${f.id}: category ${f.category} does not belong to product ${productOf(f)}`);
    }
  }
  return problems;
}

/**
 * Validate catalog integrity. Returns an array of human-readable problems.
 *
 * Checks the shipped catalog by default; tests pass a parsed catalog and a
 * fixed `now` to exercise individual rules.
 *
 * @param {object} [raw] a parsed catalog to check instead of features.json
 * @param {{now?: number}} [options]
 */
export function validateCatalog(raw, { now = Date.now() } = {}) {
  const { features, byId, categoryIds, vendorHosts, harnesses } = raw ? index(raw) : load();
  const problems = [];
  const seen = new Set();

  for (const f of features) {
    if (seen.has(f.id)) problems.push(`Duplicate feature id: ${f.id}`);
    seen.add(f.id);

    if (!categoryIds.has(f.category)) problems.push(`${f.id}: unknown category "${f.category}"`);
    if (![100, 200, 300].includes(f.level)) problems.push(`${f.id}: level must be 100, 200, or 300`);
    if (!Number.isFinite(f.minutes) || f.minutes <= 0) problems.push(`${f.id}: minutes must be positive`);
    if (!f.summary) problems.push(`${f.id}: missing summary`);
    if (!f.whyItMatters) problems.push(`${f.id}: missing whyItMatters`);
    if (!f.concepts?.length) problems.push(`${f.id}: needs at least one concept`);
    if (!f.steps?.length) problems.push(`${f.id}: needs at least one step`);
    if (!f.validation?.length) problems.push(`${f.id}: needs at least one validation check`);
    if (!f.learnQueries?.length) problems.push(`${f.id}: needs at least one learnQuery`);
    if (!f.docUrls?.length) problems.push(`${f.id}: needs at least one docUrl fallback`);
    if (f.thirdPartyConnector !== undefined && typeof f.thirdPartyConnector !== "boolean") {
      problems.push(`${f.id}: thirdPartyConnector must be a boolean`);
    }
    problems.push(...freshnessProblems(f, now));

    for (const prereq of f.prereqs || []) {
      if (!byId.has(prereq)) problems.push(`${f.id}: unknown prereq "${prereq}"`);
      if (prereq === f.id) problems.push(`${f.id}: is its own prereq`);
      const required = byId.get(prereq);
      if (required && required.level > f.level) {
        problems.push(`${f.id}: level ${f.level} feature requires ${prereq}, which is level ${required.level}`);
      }
      if (required && required.thirdPartyConnector && !f.thirdPartyConnector) {
        problems.push(`${f.id}: 1st-party feature cannot require third-party connector "${prereq}"`);
      }
    }
  }

  // Detect prerequisite cycles.
  const state = new Map();
  const walk = (id, trail) => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "open") {
      problems.push(`Prerequisite cycle: ${[...trail, id].join(" -> ")}`);
      return;
    }
    state.set(id, "open");
    for (const prereq of byId.get(id)?.prereqs || []) {
      if (byId.has(prereq)) walk(prereq, [...trail, id]);
    }
    state.set(id, "done");
  };
  for (const f of features) walk(f.id, []);

  validateVendorSources(features, vendorHosts, problems);
  validateHarnesses(features, harnesses, problems);
  problems.push(...validateWaits(features, { now }));

  // The concept layer describes the shipped catalog, so a parsed fixture is not held to it.
  if (!raw) {
    problems.push(
      ...validateProducts({ products: getBuiltInProducts(), features, harnesses, groups: getProductGroups() }),
      ...validateCategories({ categories: load().categories, features, products: getBuiltInProducts() }),
      ...validateConcepts({
        concepts: getConcepts(),
        recommendations: getRecommendations(),
        features,
        harnesses,
        products: getBuiltInProducts(),
        knownGaps: getKnownCoverageGaps(),
      }),
      ...validateDifferences({ records: getDifferences(), concepts: getConcepts(), harnesses }),
      ...validateScreenshotSlots({ features }),
    );
  }

  return problems;
}
