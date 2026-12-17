import { test } from "node:test";
import assert from "node:assert/strict";

import { discoverSnapshot } from "../lib/lab-builder/topic-discovery.js";
import { createMoveIndex, pickSearchMatch, resolveMovedPage, rootOf, slugWords } from "../lib/lab-builder/topic-resolve.js";
import { validateSnapshot } from "../lib/lab-builder/topic-snapshot.js";
import { topicHealth } from "../lib/lab-builder/topic-health.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const PRODUCT = "power-platform-ai-hub";
const ROOT = "https://learn.microsoft.com/ai-builder";
const ROOTS = [ROOT];

// Learn's fetch tool answers a page it cannot give with these sentences, not with an error.
const UNRETRIEVABLE = "The provided URL points to a page that could not be retrieved (possibly a 404 or network error).";
const NOT_DOCUMENTATION = "The provided URL is not a valid Microsoft documentation webpage link.";
const LANDING = "Documentation index: https://learn.microsoft.com/llms.txt\n\n# Build with answers in reach\n\nDive into official documentation, practical answers, and expert guidance.\n\n## Popular technical resources and training\n\n- Azure";

const page = (title, body) => `# ${title}\n\n${body || `${title} explains how to work with this feature in a short, plain article.`}\n`;

/** A scripted Microsoft Learn: a path (no locale, no trailing slash) maps to text or to a function; everything else is a dead page. */
function fakeLearn(pages, { search = () => [], dead = UNRETRIEVABLE } = {}) {
  const calls = { fetch: [], search: [] };
  return {
    calls,
    session: {
      ok: true,
      call: async (name, args) => {
        if (name === "microsoft_docs_search") {
          calls.search.push(args.query);
          return { content: [{ type: "text", text: JSON.stringify({ results: search(args.query) }) }] };
        }
        calls.fetch.push(args.url);
        const path = new URL(args.url).pathname.replace(/^\/[a-z]{2}-[a-z]{2}(?=\/)/, "").replace(/\/+$/, "");
        const entry = pages[path];
        return { content: [{ type: "text", text: typeof entry === "function" ? entry() : entry ?? dead }] };
      },
    },
  };
}

const run = (session, { previous = null, limits = {} } = {}) =>
  discoverSnapshot({ session, product: PRODUCT, catalog: { features: [], concepts: [] }, previous, limits: { minTopics: 1, concurrency: 1, ...limits }, now: () => NOW });

const urlsOf = (snapshot) => snapshot.topics.flatMap((topic) => topic.urls);
const FAILURE = /could not be retrieved|not a valid microsoft documentation|possibly a 404/i;

// ── Links on a folder page are read against the folder ───────────────────────

test("a link on a folder page stays in the folder, so a page that exists is not turned into a 404", async () => {
  const { session, calls } = fakeLearn({
    "/ai-builder/overview": page("AI Builder overview"),
    "/ai-builder": "# AI Builder documentation\n\n- [Prompts](prompts/overview)\n- [Maker home](maker/)\n",
    "/ai-builder/prompts/overview": page("Prompts overview"),
    "/ai-builder/maker": "# Maker home\n\nWhere makers start building with AI Builder.\n\n- [Start a canvas](canvas/start)\n",
    "/ai-builder/maker/canvas/start": page("Start a canvas"),
  });
  const snapshot = await run(session);
  assert.deepEqual(validateSnapshot(snapshot), []);
  const urls = urlsOf(snapshot);
  // `prompts/overview` on the root page is /ai-builder/prompts/overview, not /prompts/overview.
  assert.ok(urls.includes(`${ROOT}/prompts/overview`), urls.join("\n"));
  // `canvas/start` on the folder page maker/ is /ai-builder/maker/canvas/start, not /ai-builder/canvas/start.
  assert.ok(urls.includes(`${ROOT}/maker/canvas/start`), urls.join("\n"));
  assert.ok(!calls.fetch.some((url) => /\/ai-builder\/canvas\/start|learn\.microsoft\.com\/prompts\//.test(url)), "no address made of the wrong folder was requested");
  assert.equal(snapshot.stats.health.dropped, 0);
});

// ── A page that moved is found again, and one that is gone is left out and counted ──

test("a page Learn moved is listed at its current address; the first move teaches the rest of its folder; a page that is gone is counted", async () => {
  const { session, calls } = fakeLearn({
    "/ai-builder/overview": page("AI Builder overview"),
    "/ai-builder": [
      "# AI Builder documentation",
      "",
      "- [User one](user/one)",
      "- [User two](user/two)",
      "- [User three](user/three)",
      "- [Maker overview](maker/overview)",
      "- [Choose a model](models/choose-a-model)",
      "- [Deploy a model](models/deploy-a-model)",
      "- [Retired feature](retired/old-feature)",
    ].join("\n"),
    "/ai-builder/user/one": page("User one"),
    "/ai-builder/user/two": page("User two"),
    "/ai-builder/user/three": page("User three"),
    "/ai-builder/maker/overview": page("Maker overview"),
    // The two model articles moved under maker/. The old addresses answer with Learn's failure sentence.
    "/ai-builder/maker/models/choose-a-model": page("Choose a model", "Pick the model that fits the work you want the app to do for the people who use it."),
    "/ai-builder/maker/models/deploy-a-model": page("Deploy a model", "Deploy the model you chose so that apps and flows in the environment can call it."),
  });
  const snapshot = await run(session);
  const urls = urlsOf(snapshot);
  assert.ok(urls.includes(`${ROOT}/maker/models/choose-a-model`));
  assert.ok(urls.includes(`${ROOT}/maker/models/deploy-a-model`));
  assert.ok(!urls.includes(`${ROOT}/models/choose-a-model`) && !urls.includes(`${ROOT}/retired/old-feature`));
  const choose = snapshot.topics.find((topic) => topic.urls[0].endsWith("/maker/models/choose-a-model"));
  assert.match(choose.summary, /Pick the model that fits the work/, "the summary is the real article, not Learn's failure sentence");
  assert.doesNotMatch(JSON.stringify(snapshot), FAILURE);

  const health = snapshot.stats.health;
  assert.equal(health.moved, 2);
  assert.equal(health.dropped, 1);
  assert.equal(health.unverified, 0);
  assert.deepEqual(health.moves.map((move) => [move.from.replace(ROOT, ""), move.to.replace(ROOT, "")]), [
    ["/models/choose-a-model", "/maker/models/choose-a-model"],
    ["/models/deploy-a-model", "/maker/models/deploy-a-model"],
  ]);
  assert.equal(health.listed, snapshot.topics.length);
  assert.ok(health.checked >= 10);

  // The first move (after a wrong guess in the busiest folder) taught the second one, which went straight to the right folder.
  assert.ok(calls.fetch.includes(`${ROOT}/user/models/choose-a-model`), "the first page tried the busiest folder first");
  assert.ok(!calls.fetch.includes(`${ROOT}/user/models/deploy-a-model`), "the second page used what the first one taught");
  assert.equal(calls.fetch.filter((url) => url === `${ROOT}/maker/models/deploy-a-model`).length, 1);
});

test("a page that moved to a folder no guess reaches is found by searching Learn for its name, and only the same page of the same product is taken", async () => {
  const { session, calls } = fakeLearn(
    {
      "/ai-builder/overview": page("AI Builder overview"),
      "/ai-builder": "# AI Builder documentation\n\n- [A thing](old/thing)\n",
      "/ai-builder/newplace/thing": page("A thing that moved", "This article moved to a folder nothing else in the product lives in, so only a search can find it."),
      "/ai-builder/newplace/other": page("Something else"),
    },
    {
      search: (query) =>
        /thing/.test(query)
          ? [
              { title: "Something else", url: `${ROOT}/newplace/other`, content: "A different article with another slug, which must not be taken." },
              { title: "Another product", url: "https://learn.microsoft.com/azure/thing", content: "The same slug in another product, which must not be taken." },
              { title: "A thing that moved", url: `${ROOT}/newplace/thing#top`, content: "This article moved to a folder nothing else in the product lives in." },
            ]
          : [],
    },
  );
  const snapshot = await run(session);
  assert.ok(urlsOf(snapshot).includes(`${ROOT}/newplace/thing`));
  assert.ok(!urlsOf(snapshot).includes("https://learn.microsoft.com/azure/thing"));
  assert.ok(!calls.fetch.includes("https://learn.microsoft.com/azure/thing"), "a page of another product is never requested");
  assert.ok(calls.search.some((query) => /Power Platform|AI Builder/i.test(query) && /old|thing/.test(query)), calls.search.join(" | "));
  assert.equal(snapshot.stats.health.moved, 1);
});

// ── Learn's failure answers never become a title, a summary, or a stored value ──

const ANSWERS = [
  ["the current wording", UNRETRIEVABLE, "missing"],
  ["the earlier wording", NOT_DOCUMENTATION, "missing"],
  ["a redirect to Learn's home page", LANDING, "missing"],
  ["a timeout", "The request timed out. Please try again later.", "unread"],
  ["a refusal", "Access denied.", "unread"],
  ["nothing at all", "", "unread"],
];

for (const [name, answer, outcome] of ANSWERS) {
  test(`${name} is never stored as the article: ${outcome === "missing" ? "the topic is left out and counted" : "the topic is listed unread, with no summary made from the answer"}`, async () => {
    const { session } = fakeLearn({
      "/ai-builder/overview": page("AI Builder overview"),
      "/ai-builder": "# AI Builder documentation\n\n- [Fine page](fine/page)\n- [Broken page](broken/page)\n",
      "/ai-builder/fine/page": page("Fine page"),
      "/ai-builder/broken/page": answer,
    });
    const snapshot = await run(session);
    assert.deepEqual(validateSnapshot(snapshot), []);
    assert.doesNotMatch(JSON.stringify(snapshot.topics), FAILURE);
    assert.doesNotMatch(JSON.stringify(snapshot.topics), /Build with answers in reach|timed out|Access denied/);
    const broken = snapshot.topics.find((topic) => topic.urls.includes(`${ROOT}/broken/page`));
    if (outcome === "missing") {
      assert.equal(broken, undefined);
      assert.equal(snapshot.stats.health.dropped, 1);
    } else {
      assert.equal(broken.summary, "Broken page: see the linked Microsoft Learn article.");
      assert.equal(snapshot.stats.health.unverified, 1);
    }
  });
}

test("a page whose first answer was a busy sentence is asked for again and kept when the second answer is the article", async () => {
  let asked = 0;
  const { session } = fakeLearn({
    "/ai-builder/overview": page("AI Builder overview"),
    "/ai-builder": "# AI Builder documentation\n\n- [Flaky page](flaky/page)\n",
    "/ai-builder/flaky/page": () => (++asked === 1 ? UNRETRIEVABLE : page("Flaky page", "This article was slow to answer the first time but is there, so it is listed with its own summary.")),
  });
  const snapshot = await run(session);
  const topic = snapshot.topics.find((entry) => entry.urls.includes(`${ROOT}/flaky/page`));
  assert.match(topic.summary, /slow to answer the first time/);
  assert.equal(snapshot.stats.health.dropped, 0);
  assert.equal(asked, 2);
});

test("a saved topic whose summary is Learn's failure sentence is read again: it is fixed when its page is live and left out when it is not", async () => {
  const site = {
    "/ai-builder/overview": page("AI Builder overview"),
    "/ai-builder": "# AI Builder documentation\n\n- [Alive](alive/page)\n- [Dead](dead/page)\n",
    "/ai-builder/alive/page": page("Alive page", "This page is live and its summary should come from the article itself, not from what was saved."),
  };
  const first = await run(fakeLearn({ ...site, "/ai-builder/dead/page": page("Dead page") }).session);
  const saved = structuredClone(first);
  for (const topic of saved.topics) if (/\/(alive|dead)\/page$/.test(topic.urls[0])) topic.summary = UNRETRIEVABLE;
  assert.equal(saved.topics.filter((topic) => topic.summary === UNRETRIEVABLE).length, 2);

  const second = await run(fakeLearn(site).session, { previous: saved });
  assert.doesNotMatch(JSON.stringify(second.topics), FAILURE);
  assert.match(second.topics.find((topic) => topic.urls[0].endsWith("/alive/page")).summary, /live and its summary should come from the article/);
  assert.equal(second.topics.some((topic) => topic.urls[0].endsWith("/dead/page")), false, "a page nobody can read is not offered with an error for a summary");

  // Still dropped when Learn is only busy: the saved sentence says nothing about the page, so there is nothing to keep.
  const busy = await run(fakeLearn({ ...site, "/ai-builder/dead/page": "Request timed out." }).session, { previous: saved });
  assert.equal(busy.topics.some((topic) => topic.urls[0].endsWith("/dead/page")), false);
  assert.doesNotMatch(JSON.stringify(busy.topics), FAILURE);
});

test("the health figures flag a list in which a large share could not be verified, and stay quiet for a healthy one", async () => {
  const links = Array.from({ length: 10 }, (_, i) => `- [Page ${i}](area/page-${i})`).join("\n");
  const healthy = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`/ai-builder/area/page-${i}`, page(`Page ${i}`)]));
  const ok = await run(fakeLearn({ "/ai-builder/overview": page("AI Builder overview"), "/ai-builder": `# Docs\n\n${links}`, ...healthy }).session);
  assert.equal(topicHealth(ok).warn, false);

  const mostlyGone = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`/ai-builder/area/page-${i}`, i < 3 ? page(`Page ${i}`) : UNRETRIEVABLE]));
  const bad = await run(fakeLearn({ "/ai-builder/overview": page("AI Builder overview"), "/ai-builder": `# Docs\n\n${links}`, ...mostlyGone }).session);
  const health = topicHealth(bad);
  assert.equal(health.dropped, 7);
  assert.equal(health.warn, true);
  assert.ok(health.share > 0.1);
});

// ── The resolver on its own, with a fake reader and a fake search ─────────────────

const reader = (live) => {
  const asked = [];
  return { asked, readPage: async (url) => (asked.push(url), { state: live.has(url) ? "ok" : "missing" }) };
};

test("the resolver tries a known folder first and learns a move, so the next page in that folder costs one request", async () => {
  const index = createMoveIndex();
  for (const url of [`${ROOT}/user/a`, `${ROOT}/user/b`, `${ROOT}/maker/a`]) index.noteLive(url, ROOTS);
  assert.deepEqual(index.knownFolders(ROOT), ["user", "maker"]);

  const live = new Set([`${ROOT}/maker/models/one`, `${ROOT}/maker/models/two`]);
  const first = reader(live);
  const one = await resolveMovedPage({ url: `${ROOT}/models/one`, roots: ROOTS, index, readPage: first.readPage });
  assert.deepEqual(one && [one.url, one.how], [`${ROOT}/maker/models/one`, "folder"]);
  assert.deepEqual(first.asked, [`${ROOT}/user/models/one`, `${ROOT}/maker/models/one`]);

  const second = reader(live);
  const two = await resolveMovedPage({ url: `${ROOT}/models/two`, roots: ROOTS, index, readPage: second.readPage });
  assert.equal(two.url, `${ROOT}/maker/models/two`);
  assert.deepEqual(second.asked, [`${ROOT}/maker/models/two`], "one request, from the learned move");
});

test("the resolver also tries removing the folder a page used to live in, and never accepts an address outside the product", async () => {
  const index = createMoveIndex();
  index.noteLive(`${ROOT}/maker/a`, ROOTS);
  const removed = reader(new Set([`${ROOT}/models/three`]));
  const found = await resolveMovedPage({ url: `${ROOT}/maker/models/three`, roots: ROOTS, index, readPage: removed.readPage });
  assert.equal(found.url, `${ROOT}/models/three`);

  const outside = reader(new Set(["https://learn.microsoft.com/azure/thing"]));
  const none = await resolveMovedPage({
    url: `${ROOT}/old/thing`,
    roots: ROOTS,
    index: createMoveIndex(),
    readPage: outside.readPage,
    search: async () => [{ url: "https://learn.microsoft.com/azure/thing" }],
  });
  assert.equal(none, null);
  assert.deepEqual(outside.asked, [], "a page outside the product's roots is never read");
});

test("the resolver stops at a spent budget, and skips the search when the run's search allowance is used up", async () => {
  const index = createMoveIndex();
  index.noteLive(`${ROOT}/maker/a`, ROOTS);
  const budget = { askedAt: 0 };
  const stopped = await resolveMovedPage({ url: `${ROOT}/models/four`, roots: ROOTS, index, readPage: async () => (budget.askedAt++, { state: "skipped" }) });
  assert.equal(stopped, null);
  assert.equal(budget.askedAt, 1, "no further guess after the budget ran out");

  let searched = 0;
  const none = await resolveMovedPage({ url: `${ROOT}/models/five`, roots: ROOTS, index: createMoveIndex(), readPage: async () => ({ state: "missing" }), search: async () => (searched++, []), canSearch: () => false });
  assert.equal(none, null);
  assert.equal(searched, 0);
});

test("helpers: the root of an address, the words of its name, and which search result is the same page", () => {
  assert.equal(rootOf(`${ROOT}/a/b`, [ROOT, "https://learn.microsoft.com"]), ROOT, "the longest root wins");
  assert.equal(rootOf("https://learn.microsoft.com/azure/x", ROOTS), null);
  assert.equal(slugWords(`${ROOT}/canvas-apps/app-from-sharepoint`), "app from sharepoint");
  const results = [{ url: `${ROOT}/z/thing` }, { url: `${ROOT}/maker/thing` }, { url: `${ROOT}/maker/other` }, { url: `${ROOT}/old/thing` }];
  assert.equal(pickSearchMatch(`${ROOT}/old/thing`, results, ROOTS, ["maker"]), `${ROOT}/maker/thing`, "not the missing address, same last segment, a known folder first");
  assert.equal(pickSearchMatch(`${ROOT}/old/nothing`, results, ROOTS), null);
});
