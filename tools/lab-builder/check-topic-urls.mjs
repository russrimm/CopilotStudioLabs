#!/usr/bin/env node
/**
 * Find the Microsoft Learn addresses the lab builder lists that do not work.
 *
 *   node tools/lab-builder/check-topic-urls.mjs                       offline: the topic caches, the committed snapshots, the catalog
 *   node tools/lab-builder/check-topic-urls.mjs --online              also ask Microsoft Learn for every address (GET, polite pace)
 *   node tools/lab-builder/check-topic-urls.mjs --online --suggest    also look for where each missing page moved
 *   node tools/lab-builder/check-topic-urls.mjs --online --fix-catalog  rewrite the catalog addresses that moved (exact quoted strings only)
 *
 * Offline it reads each topic list and counts what the lists themselves already know is wrong: a topic whose summary is
 * Learn's failure sentence ("The provided URL points to a page that could not be retrieved ..."), and the catalog pages that
 * the last discovery run recorded as gone. Online it requests every listed address and reports the ones Learn answers with
 * a 4xx (broken), the ones it could not reach (unreachable: nothing is known), and the rest (ok).
 *
 * Options:
 *   --cache-dir <folder>   the folder with topics-cache*.json (default: where this checkout's portal keeps them; read only)
 *   --no-caches --no-snapshots --no-catalog   leave a source out
 *   --only <text>          keep only the sources whose name contains the text (for example a product id)
 *   --concurrency <n>      requests in flight (default 2)
 *   --json <file>          write the full report
 *   --fail-on-dead         exit 1 when anything broken or holding a failure sentence was found
 *
 * Nothing is written to a cache or a snapshot. Fix a list by refreshing it (npm run refresh-topics, or Refresh from
 * Microsoft Learn in the wizard), which resolves moved pages and leaves out the ones that are gone.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const lib = (name) => import(new URL(`../../portal/lib/lab-builder/${name}`, import.meta.url));

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

// Products a person added from Learn live next to their topic caches; read them from the cache folder named on the command line.
const namedCacheDir = option("--cache-dir");
if (namedCacheDir && !process.env.LAB_BUILDER_USER_PRODUCTS && fs.existsSync(path.join(path.resolve(namedCacheDir), "user-products.json"))) {
  process.env.LAB_BUILDER_USER_PRODUCTS = path.join(path.resolve(namedCacheDir), "user-products.json");
}

const { readSnapshot } = await lib("topic-snapshot.js");
const { holdsFailure } = await lib("topic-heal.js");
const { topicConfig } = await lib("topic-store.js");
const { getFeatures } = await lib("catalog.js");
const { getProducts } = await lib("products.js");
const { createLinkChecker, verifyUrls, classify } = await lib("linkcheck.js");
const { normalizeLearnUrl } = await lib("topic-sanitize.js");

const online = flag("--online") || flag("--suggest") || flag("--fix-catalog");
const suggest = flag("--suggest") || flag("--fix-catalog");
const concurrency = Number.parseInt(option("--concurrency") || "2", 10) || 2;
const modelDir = path.join(root, "portal", "lib", "lab-builder");
const cacheDir = path.resolve(option("--cache-dir") || path.dirname(topicConfig().cachePath));

/** @type {Array<{ kind: string, name: string, topics?: number, urls: string[], failureSummaries: string[], knownGone: string[] }>} */
const sources = [];

function snapshotSource(kind, file) {
  const snapshot = readSnapshot(file);
  const name = path.basename(file);
  if (!snapshot) {
    sources.push({ kind, name, unreadable: true, urls: [], failureSummaries: [], knownGone: [] });
    return;
  }
  const urls = new Set();
  const failureSummaries = [];
  for (const topic of snapshot.topics) {
    for (const url of topic.urls || []) urls.add(url);
    if (holdsFailure(topic)) failureSummaries.push(topic.urls[0]);
    for (const sub of topic.subtopics || []) if (holdsFailure(sub)) failureSummaries.push(sub.url);
  }
  const knownGone = (snapshot.catalog || []).flatMap((check) => check.missing || []);
  sources.push({ kind, name, topics: snapshot.topics.length, urls: [...urls], failureSummaries, knownGone: [...new Set(knownGone)] });
}

if (!flag("--no-caches") && fs.existsSync(cacheDir)) {
  for (const file of fs.readdirSync(cacheDir).filter((f) => /^topics-cache(-.+)?\.json$/.test(f)).sort()) snapshotSource("cache", path.join(cacheDir, file));
}
if (!flag("--no-snapshots")) {
  for (const file of fs.readdirSync(modelDir).filter((f) => /^learn-topics.*\.snapshot\.json$/.test(f)).sort()) snapshotSource("snapshot", path.join(modelDir, file));
}
if (!flag("--no-catalog")) {
  const urls = new Set();
  for (const feature of getFeatures()) {
    for (const url of [...(feature.docUrls || []), feature.verifiedAgainst]) {
      const canonical = typeof url === "string" ? normalizeLearnUrl(url) : null;
      if (canonical) urls.add(canonical);
    }
  }
  sources.push({ kind: "catalog", name: "built-in catalog (features.json and catalog/*.json)", topics: getFeatures().length, urls: [...urls], failureSummaries: [], knownGone: [] });
}

// ── Online: ask Microsoft Learn for every address ────────────────────────────
const onlyName = option("--only");
if (onlyName) for (let at = sources.length - 1; at >= 0; at -= 1) if (!sources[at].name.includes(onlyName)) sources.splice(at, 1);
const records = new Map();
if (online) {
  const unique = [...new Set(sources.flatMap((source) => source.urls))].sort();
  console.error(`[check-topic-urls] requesting ${unique.length} addresses from Microsoft Learn (${concurrency} at a time)...`);
  await verifyUrls(unique, { concurrency, checkLink: createLinkChecker(), cache: records });
}
const verdictOf = (url) => (records.has(url) ? classify(records.get(url)) : null);

for (const source of sources) {
  source.ok = source.urls.filter((url) => verdictOf(url) === "ok");
  source.broken = source.urls.filter((url) => verdictOf(url) === "broken");
  source.unreachable = source.urls.filter((url) => verdictOf(url) === "unreachable");
}

// ── Suggest: where did the missing pages move ────────────────────────────────
const suggestions = new Map();
if (suggest) {
  const { connect, fetchDocPage, searchDocs } = await lib("learn-mcp.js");
  const { createMoveIndex, resolveMovedPage, rootOf } = await lib("topic-resolve.js");
  const session = await connect({});
  if (!session.ok) console.error(`[check-topic-urls] Microsoft Learn MCP is not reachable (${session.error}); no suggestions.`);
  else {
    const known = getProducts().flatMap((product) => (product.learnRoots || []).map((r) => normalizeLearnUrl(r)).filter(Boolean));
    // An address under no product's roots is read against its first folder (https://learn.microsoft.com/<folder>).
    const firstFolder = (url) => `https://learn.microsoft.com/${new URL(url).pathname.split("/").filter(Boolean)[0]}`;
    const roots = [...new Set([...known, ...[...records.keys()].map(firstFolder)])];
    const index = createMoveIndex();
    for (const [url, record] of records) if (classify(record) === "ok") index.noteLive(url, roots);
    const dead = [...new Set(sources.flatMap((source) => source.broken))].sort();
    for (const url of dead) {
      const owner = rootOf(url, roots);
      if (!owner) continue;
      const product = getProducts().find((p) => (p.learnRoots || []).some((r) => normalizeLearnUrl(r) === owner));
      const found = await resolveMovedPage({
        url,
        // A page is looked for only inside the product it was listed under.
        roots: [owner],
        index,
        productName: product?.name || "",
        readPage: async (candidate) => {
          const page = await fetchDocPage(session, candidate);
          return { state: page.markdown ? "ok" : page.error ? "error" : "missing" };
        },
        search: async (query) => searchDocs(session, query, { limit: 10 }),
      });
      if (found) suggestions.set(url, found.url);
    }
  }
}

// ── Fix the catalog: exact quoted addresses only ─────────────────────────────
const fixed = [];
if (flag("--fix-catalog") && suggestions.size) {
  const files = [path.join(modelDir, "features.json"), ...fs.readdirSync(path.join(modelDir, "catalog")).filter((f) => f.endsWith(".json")).map((f) => path.join(modelDir, "catalog", f))];
  for (const file of files) {
    let text = fs.readFileSync(file, "utf8");
    let changed = 0;
    for (const [from, to] of suggestions) {
      const quoted = new RegExp(`"${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "gi");
      text = text.replace(quoted, () => {
        changed += 1;
        return `"${to}"`;
      });
    }
    if (changed) {
      JSON.parse(text);
      fs.writeFileSync(file, text, "utf8");
      fixed.push({ file: path.relative(root, file), replaced: changed });
    }
  }
}

// ── Report ───────────────────────────────────────────────────────────────────
const line = (text) => console.log(text);
line(`Microsoft Learn addresses the lab builder lists (${online ? "checked online" : "offline: nothing was requested"})`);
line("");
for (const source of sources) {
  if (source.unreadable) {
    line(`${source.kind.padEnd(8)} ${source.name}: could not be read or is not a valid topic list`);
    continue;
  }
  const parts = [`${source.urls.length} addresses`];
  if (source.failureSummaries.length) parts.push(`${source.failureSummaries.length} topics whose summary is a Learn failure sentence`);
  if (source.knownGone.length) parts.push(`${source.knownGone.length} catalog pages its last discovery run recorded as gone`);
  if (online) parts.push(`${source.broken.length} broken (4xx)`, `${source.unreachable.length} unreachable`);
  line(`${source.kind.padEnd(8)} ${source.name}: ${parts.join(", ")}`);
  for (const url of source.broken) line(`           broken: ${url}${suggestions.has(url) ? `  ->  moved to ${suggestions.get(url)}` : ""}`);
}
const brokenTotal = new Set(sources.flatMap((s) => s.broken)).size;
const failureTotal = sources.reduce((sum, s) => sum + s.failureSummaries.length, 0);
line("");
line(`Totals: ${brokenTotal} distinct broken addresses${online ? "" : " (not checked: run with --online)"}, ${failureTotal} topics holding a failure sentence.`);
if (suggest) line(`Moved pages found: ${suggestions.size}. ${fixed.length ? `Catalog files rewritten: ${fixed.map((f) => `${f.file} (${f.replaced})`).join(", ")}.` : "No catalog file was rewritten."}`);

const jsonFile = option("--json");
if (jsonFile) {
  fs.writeFileSync(
    path.resolve(jsonFile),
    JSON.stringify({ generatedAt: new Date().toISOString(), online, sources: sources.map((s) => ({ ...s, ok: s.ok?.length, broken: s.broken, unreachable: s.unreachable })), suggestions: Object.fromEntries(suggestions), fixed }, null, 2),
    "utf8",
  );
}
if (flag("--fail-on-dead") && (brokenTotal || failureTotal)) process.exit(1);
