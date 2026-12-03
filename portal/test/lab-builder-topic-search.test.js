import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";

import { getFeatures } from "../lib/lab-builder/catalog.js";
import { setCustomProducts } from "../lib/lab-builder/products.js";
import { registerTopicRoutes } from "../lib/lab-builder/topic-api.js";
import { MAX_QUERY_LENGTH, buildTopicIndex, createSearchCache, normalizeQuery, searchIndex, tokensOf } from "../lib/lab-builder/topic-search.js";
import { createRateLimiter, positiveIntFromEnv } from "../lib/rate-limit.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const QUOKKA = {
  id: "learn-azure-foundry-quokka-agents",
  title: "Quokka agents in Microsoft Foundry",
  summary: "Build a quokka agent and test it in the Foundry playground.",
  product: "ai-foundry",
  level: 200,
  urls: ["https://learn.microsoft.com/azure/foundry/quokka-agents"],
  harnesses: [],
  status: "new",
};
const UNKNOWN_LEVEL = { id: "learn-azure-foundry-wombat", title: "Wombat notes", summary: "", product: "ai-foundry", urls: ["https://learn.microsoft.com/azure/foundry/wombat"], harnesses: [], status: "new" };

function stubService(extra = {}) {
  return { config: {}, view: () => ({ snapshot: { topics: [QUOKKA, UNKNOWN_LEVEL], catalog: [] } }), views: () => [], userTopics: () => [], ...extra };
}

/** A real catalog topic and one of its pages, so a live result for the same page can be told apart. */
const CATALOG_TOPIC = getFeatures().find((feature) => feature.docUrls?.length && feature.product === "power-platform-ai-hub");

async function startApi(t, { service = stubService(), learn, env = {} } = {}) {
  const calls = [];
  const client = learn && { search: async (query, options) => (calls.push({ query, options }), learn(query)), page: async () => assert.fail("a search never reads a page") };
  const app = express();
  app.use(express.json({ limit: "1kb" }));
  app.use("/api", (req, res, next) => (req.headers.authorization ? next() : res.status(401).json({ error: "Authentication required" })));
  const saved = {};
  for (const [name, value] of Object.entries(env)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  registerTopicRoutes(app, { getService: () => service, createRateLimiter, positiveIntFromEnv, learn: client });
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const search = (body, { auth = "user-1" } = {}) =>
    fetch(`${base}/api/lab-builder/topics/search`, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { search, calls };
}

test("the portal's own results come from the catalog and every product's list, each with its product, level, and description", async (t) => {
  setCustomProducts([]);
  t.after(() => setCustomProducts(undefined));
  const { search } = await startApi(t);

  const quokka = await (await search({ query: "quokka agent", scope: "portal" })).json();
  assert.equal(quokka.live, undefined, "the portal scope asks Microsoft Learn nothing");
  assert.deepEqual(quokka.local.results.map((r) => r.id), [QUOKKA.id]);
  assert.deepEqual(
    { title: quokka.local.results[0].title, productName: quokka.local.results[0].productName, productKind: quokka.local.results[0].productKind, level: quokka.local.results[0].level, summary: quokka.local.results[0].summary, source: quokka.local.results[0].source },
    { title: QUOKKA.title, productName: "Microsoft Foundry", productKind: "curated", level: 200, summary: QUOKKA.summary, source: "learn" },
  );

  // A topic whose level could not be worked out says so with null, never a made-up level, and a missing description stays empty.
  const wombat = (await (await search({ query: "wombat", scope: "portal" })).json()).local.results[0];
  assert.deepEqual([wombat.level, wombat.summary], [null, ""]);

  // The reviewed catalog is searched too, for every product, not only the one the wizard opens with.
  const words = CATALOG_TOPIC.name.split(/\s+/).slice(0, 2).join(" ");
  const found = (await (await search({ query: words, scope: "portal" })).json()).local;
  const hit = found.results.find((r) => r.id === CATALOG_TOPIC.id);
  assert.ok(hit, `"${words}" finds ${CATALOG_TOPIC.id}`);
  assert.deepEqual([hit.source, hit.productKind, hit.product], ["catalog", "curated", "power-platform-ai-hub"]);

  assert.deepEqual((await (await search({ query: "zzzz nothing matches this", scope: "portal" })).json()).local, { results: [], total: 0 });
});

test("a live Microsoft Learn search keeps only documentation pages of the products in the list, and says what each belongs to", async (t) => {
  setCustomProducts([]);
  t.after(() => setCustomProducts(undefined));
  const seen = CATALOG_TOPIC.docUrls[0];
  const { search, calls } = await startApi(t, {
    learn: async () => [
      { title: "Agent flows overview", url: "https://learn.microsoft.com/microsoft-copilot-studio/quokka-flows-overview", excerpt: "Agent flows overview. Agent flows are flows that an agent starts and that return a result to it." },
      { title: "Build a flow with Power Automate", url: "https://learn.microsoft.com/en-us/power-automate/getting-started?view=x#top", excerpt: "Start with a template and add a trigger to run a flow of your own." },
      { title: "A page the portal has", url: seen, excerpt: "This page is already a topic in the portal's own list so it is not listed twice." },
      { title: "A question", url: "https://learn.microsoft.com/answers/questions/12345/flows", excerpt: "Someone asked a question about flows in the Microsoft Q&A forum." },
      { title: "Virtual machines", url: "https://learn.microsoft.com/azure/virtual-machines/overview", excerpt: "A page about virtual machines that no product in the list covers at all." },
      { title: "Not Learn", url: "https://learn.microsoft.com.evil.example/microsoft-copilot-studio/x", excerpt: "A page on another host whose name starts like the Learn host name does." },
      { title: "Plain http", url: "http://learn.microsoft.com/microsoft-copilot-studio/x", excerpt: "A page on an address that is not https so it can never be listed." },
      { title: "Script", url: "javascript:alert(1)", excerpt: "A script address that must never become a result of any kind at all." },
      { title: "Teams platform", url: "https://learn.microsoft.com/microsoftteams/platform/concepts/build-and-test/teams-developer-portal", excerpt: "The Teams platform is covered by a reviewed product, so it cannot be added alone." },
    ],
  });

  const body = await (await search({ query: "agent flows", scope: "learn" })).json();
  assert.equal(body.local, undefined, "the learn scope returns only the live search");
  assert.equal(body.live.status, "ok");
  const byTitle = Object.fromEntries(body.live.results.map((r) => [r.title, r]));
  assert.deepEqual(Object.keys(byTitle).sort(), ["Agent flows overview", "Build a flow with Power Automate"]);
  assert.deepEqual(
    [byTitle["Agent flows overview"].product, byTitle["Agent flows overview"].productKind, byTitle["Agent flows overview"].url],
    ["copilot-studio", "curated", "https://learn.microsoft.com/microsoft-copilot-studio/quokka-flows-overview"],
  );
  assert.equal(byTitle["Agent flows overview"].summary, "Agent flows are flows that an agent starts and that return a result to it.", "the title is not repeated in the description");
  const picklist = byTitle["Build a flow with Power Automate"];
  assert.deepEqual([picklist.product, picklist.productKind, picklist.picklist], [null, "picklist", { name: "Microsoft Power Automate", root: "https://learn.microsoft.com/power-automate" }]);
  assert.equal(picklist.url, "https://learn.microsoft.com/power-automate/getting-started", "locale, query, and fragment are removed");
  assert.deepEqual([body.live.inList, body.live.notDocumentation], [1, 1]);
  assert.ok(body.live.outside >= 3, "a product outside the list, another host, and a script are counted, never listed");
  assert.deepEqual(calls.map((c) => c.query), ["agent flows"]);
});

test("the same words are not sent to Microsoft Learn twice, and the page can ask for the portal's results first", async (t) => {
  const { search, calls } = await startApi(t, { learn: async () => [] });
  await search({ query: "Dataverse", scope: "portal" });
  assert.equal(calls.length, 0);
  await search({ query: "Dataverse", scope: "learn" });
  await search({ query: "  dataverse ", scope: "all" });
  assert.equal(calls.length, 1, "the answer is remembered, whatever the spacing and case");
});

test("when Microsoft Learn cannot be searched, the portal's results still come back with a plain sentence", async (t) => {
  const { search } = await startApi(t, { learn: async () => { throw new Error("Microsoft Learn could not be reached."); } });
  const res = await search({ query: "quokka", scope: "all" });
  assert.equal(res.status, 200, "a down Learn is never an error response");
  const body = await res.json();
  assert.deepEqual(body.local.results.map((r) => r.id), [QUOKKA.id]);
  assert.equal(body.live.status, "unavailable");
  assert.match(body.live.message, /could not be searched just now, so these are only the topics the portal already knows/);
  assert.deepEqual(body.live.results, []);

  const off = await startApi(t, { service: stubService({ config: { disabled: true } }), learn: async () => assert.fail("turned off") });
  const offBody = await (await off.search({ query: "quokka" })).json();
  assert.equal(offBody.live.status, "off");
  assert.equal(offBody.local.results.length, 1);
});

test("a search needs 2 to 100 characters of text, a known scope, and signs in like every other route", async (t) => {
  const { search } = await startApi(t, { learn: async () => [] });
  for (const body of [{}, { query: 5 }, { query: "a" }, { query: "   " }, { query: "x".repeat(MAX_QUERY_LENGTH + 1) }, { query: "agents", scope: "everything" }, { query: ["a", "b"] }]) {
    const res = await search(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
    assert.match((await res.json()).error, /characters|scope/);
  }
  assert.equal((await search("{ nope")).status, 400);
  assert.equal((await search({ query: "x".repeat(MAX_QUERY_LENGTH) })).status, 200, "the longest allowed text is fine");
  assert.equal((await search({ query: "quokka" }, { auth: null })).status, 401);
});

test("searches are limited per person, and a used-up live limit keeps the portal's results", async (t) => {
  const { search, calls } = await startApi(t, {
    learn: async () => [],
    env: { LAB_BUILDER_TOPIC_SEARCH_RATE_MAX: "4", LAB_BUILDER_TOPIC_SEARCH_LIVE_RATE_MAX: "1" },
  });
  const first = await (await search({ query: "quokka agents" })).json();
  assert.equal(first.live.status, "ok");
  const second = await search({ query: "quokka playground" });
  assert.equal(second.status, 200, "the live limit is not an error");
  const limited = await second.json();
  assert.equal(limited.live.status, "limited");
  assert.ok(limited.live.retryAfterSec > 0 && /paused/.test(limited.live.message));
  assert.equal(limited.local.results.length, 1, "the portal's own results still come back");
  assert.equal(calls.length, 1, "Microsoft Learn was asked once");
  assert.equal((await (await search({ query: "quokka agents" })).json()).live.status, "ok", "a remembered answer needs no live search");

  assert.equal((await search({ query: "quokka" })).status, 200);
  const over = await search({ query: "quokka" });
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
});

test("ranking: every word must match, a title with the whole phrase comes first, and the reviewed catalog comes before topics read from Learn", () => {
  const entry = (id, title, summary, source = "learn") => ({ id, title, summary, product: "p", productName: "Product", productKind: "curated", level: 100, source, userAdded: false, harnesses: [], urls: [] });
  const index = buildTopicIndex({ features: [], discovered: [] }).concat(
    ...[
      entry("a", "Use agent flows with Dataverse", "x"),
      entry("b", "Flows", "How an agent starts a flow", "catalog"),
      entry("c", "Agent flows", "The basics", "learn"),
      entry("d", "Agent flows", "The basics", "catalog"),
      entry("e", "Something else", "Nothing about it"),
    ].map((item) => ({ ...item, lower: { title: item.title.toLowerCase(), summary: item.summary.toLowerCase(), product: item.productName.toLowerCase() } })),
  );
  const { results, total } = searchIndex(index, "agent flows");
  assert.equal(total, 4, "the topic with none of the words is left out");
  assert.deepEqual(results.map((r) => r.id), ["d", "c", "a", "b"]);
  assert.deepEqual(searchIndex(index, "agent-flows").results.map((r) => r.id), ["d", "c", "a", "b"], "a hyphen or a space is the same");
  assert.equal(searchIndex(index, "agent zzz").total, 0, "one word that matches nothing leaves nothing");
  assert.deepEqual(searchIndex(index, "agent flows", 2).results.length, 2);
  assert.deepEqual(tokensOf("  MCP, Dataverse! "), ["mcp", "dataverse"]);
});

test("the text typed is single-spaced and free of control characters, and the remembered answers expire and stay few", () => {
  assert.equal(normalizeQuery("  agent \t flows\u0000\n"), "agent flows");
  assert.equal(normalizeQuery(7), null);
  let now = 0;
  const cache = createSearchCache({ ttlMs: 100, max: 2, now: () => now });
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("c", 3);
  assert.deepEqual([cache.get("a"), cache.get("b"), cache.get("c"), cache.size], [undefined, 2, 3, 2], "the oldest goes first");
  now = 101;
  assert.equal(cache.get("b"), undefined, "an old answer expires");
});
