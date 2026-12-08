/**
 * Rebuilding the labs that were built with Microsoft Learn lookups off (rebuild-labs --lab learn-off): which labs are selected, when a
 * rebuilt lab is accepted, and what happens when Learn is unreachable or throttling (the lab is built again after a wait and is never
 * accepted on curated fallbacks). The generator is a stand-in that builds the offline lab and then writes what a Learn build would record.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIBRARY = mkdtempSync(join(tmpdir(), "rebuild-learn-library-"));
process.env.FEATURE_TOUR_SCREENSHOTS_DIR = LIBRARY;
process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const { generateLab } = await import("../lib/lab-builder/generator.js");
const { SAMPLE_LABS } = await import("./fixtures/training-labs.js");
const rebuild = await import("../lib/lab-builder/lab-rebuild.js");
const swap = await import("../lib/lab-builder/lab-rebuild-swap.js");

const scratch = [];
const folder = (label) => {
  const dir = mkdtempSync(join(tmpdir(), `rebuild-learn-${label}-`));
  scratch.push(dir);
  return dir;
};
after(() => {
  for (const dir of [...scratch, LIBRARY]) rmSync(dir, { recursive: true, force: true });
});

const readManifest = (root, id) => JSON.parse(readFileSync(join(root, id, "manifest.json"), "utf8"));
const writeManifest = (root, id, manifest) => writeFileSync(join(root, id, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

/** Run `body` as an operator who has not switched Learn off (the test setup sets LAB_BUILDER_LEARN=off for every test). */
async function withLearnOn(body) {
  const saved = process.env.LAB_BUILDER_LEARN;
  delete process.env.LAB_BUILDER_LEARN;
  try {
    return await body();
  } finally {
    if (saved !== undefined) process.env.LAB_BUILDER_LEARN = saved;
  }
}

/**
 * A generator that builds the offline lab and then records what a Learn build records: lookups on and connected, and the given modules read
 * from a page. `read` is how many modules show steps read from a live page; `cited` lists modules that cite curated links.
 */
function learnGenerate({ read = 0, cited = [], on = true, bump = () => {} } = {}) {
  const calls = { count: 0 };
  const generate = async (request, options) => {
    calls.count += 1;
    bump();
    const result = await generateLab(request, { ...options, useLearnMcp: false });
    const manifest = readManifest(options.outputRoot, result.labId);
    manifest.options.useLearnMcp = on;
    manifest.grounding = { ...manifest.grounding, connected: on, citedFromCatalog: cited };
    manifest.modules.forEach((module, index) => {
      module.steps = { ...module.steps, source: index < read ? "doc-derived" : "catalog-fallback", reason: index < read ? null : "not-derivable" };
    });
    writeManifest(options.outputRoot, result.labId, manifest);
    return result;
  };
  return { generate, calls };
}

let oldRoot;
const lab = {};
before(async () => {
  oldRoot = folder("labs");
  lab.a = (await generateLab({ ...SAMPLE_LABS.copilotHarness }, { outputRoot: oldRoot, useLearnMcp: false, useLlm: false })).labId;
  lab.b = (await generateLab({ ...SAMPLE_LABS.level100 }, { outputRoot: oldRoot, useLearnMcp: false, useLlm: false })).labId;
});

function copyRoot() {
  const root = folder("copy");
  for (const name of readdirSync(oldRoot)) swap.copyVerified(join(oldRoot, name), join(root, name));
  return root;
}

test("--lab learn-off selects every lab recorded with lookups off, even one rebuilt before, and no lab recorded on", () => {
  const root = copyRoot();
  const a = readManifest(root, lab.a);
  a.rebuild = { rebuiltAt: "2026-12-01T00:00:00.000Z", fromLabId: lab.a };
  writeManifest(root, lab.a, a);
  const b = readManifest(root, lab.b);
  b.options.useLearnMcp = true;
  writeManifest(root, lab.b, b);

  const plan = rebuild.planRebuild({ root, which: "learn-off" });
  assert.equal(plan.labs.find((row) => row.id === lab.a).action, "rebuild", "a lab rebuilt earlier with Learn off is rebuilt again");
  assert.equal(plan.labs.find((row) => row.id === lab.b).action, "not-selected", "a lab already recorded with lookups on is left alone");
  assert.equal(rebuild.planRebuild({ root, which: "flagged" }).labs.find((row) => row.id === lab.a).action === "rebuild", false, "other selections still skip a lab rebuilt earlier");

  const ai = readManifest(root, lab.a);
  ai.options.ai = { enabled: true, provider: "test", model: "m", scope: ["lab"] };
  writeManifest(root, lab.a, ai);
  assert.equal(rebuild.planRebuild({ root, which: "learn-off" }).labs.find((row) => row.id === lab.a).action, "skip-ai", "the AI-written lab is skipped and listed");
  assert.match(rebuild.dryRunLines(plan.labs).join("\n"), /built with Learn lookups off|\(built with Learn lookups off\)/);
});

test("a rebuild that must use Learn is accepted only if it did, read as many modules from live pages, and kept the lab's identity", () => {
  const pictures = { total: 2, own: 0, shown: 0, pending: 2 };
  const base = { rules: {}, gaps: 0, quizQuestions: 0, pictures };
  const manifest = (over = {}) => ({
    level: 100,
    request: { harness: "standard", features: ["x"] },
    options: { agentName: "Orbit", useLearnMcp: true },
    labHarness: { id: "standard" },
    deliverable: { agentName: "Orbit" },
    grounding: { connected: true },
    modules: [{ id: "a", steps: { source: "doc-derived" } }, { id: "b", steps: { source: "catalog-fallback", reason: "not-derivable" } }],
    ...over,
  });
  const check = (newManifest, oldManifest = manifest()) =>
    rebuild.evaluateRebuild({ before: base, after: base, oldModuleIds: ["a", "b"], newModuleIds: ["a", "b"], oldTitle: "T", newTitle: "T", oldManifest, newManifest, requireLearn: true });

  assert.equal(check(manifest()).accepted, true);
  const off = check(manifest({ options: { agentName: "Orbit", useLearnMcp: false }, grounding: { connected: false } }));
  assert.equal(off.accepted, false);
  assert.match(off.reasons[0], /not built with Microsoft Learn lookups on/);
  const fewer = check(manifest({ modules: [{ id: "a", steps: { source: "catalog-fallback", reason: "fetch-failed" } }, { id: "b", steps: { source: "catalog-fallback" } }] }));
  assert.match(fewer.reasons.join(" "), /Fewer modules were read from, or checked against, a live Microsoft Learn page \(0 instead of 1\)/);
  // Verified curated steps for a conceptual page, confirmed live on that build, count as checked: an older reader's mashup of two procedures is not better.
  const verified = check(manifest({ modules: [{ id: "a", steps: { source: "catalog-fallback", reason: "conceptual-page-curated", canonicalVerified: true } }, { id: "b", steps: { source: "catalog-fallback", reason: "not-derivable" } }] }));
  assert.equal(verified.accepted, true, verified.reasons.join(" "));
  assert.match(verified.differences.join(" "), /verified curated steps for a conceptual page: 0 before, 1 now/);
  assert.equal(check(manifest({ modules: [{ id: "a", steps: { source: "catalog-fallback", reason: "conceptual-page-curated", canonicalVerified: false } }, { id: "b", steps: { source: "catalog-fallback" } }] })).accepted, false, "unconfirmed curated steps do not count");
  assert.match(check(manifest({ deliverable: { agentName: "Other" } })).reasons.join(" "), /agent name changed from "Orbit" to "Other"/);
  assert.match(check(manifest({ labHarness: { id: "microsoft-copilot" } })).reasons.join(" "), /harness changed/);
  assert.match(check(manifest({ level: 200 })).reasons.join(" "), /level changed/);
  const more = check(manifest({ modules: [{ id: "a", steps: { source: "doc-derived" } }, { id: "b", steps: { source: "doc-derived" } }] }));
  assert.equal(more.accepted, true);
  assert.match(more.differences.join(" "), /1 before, 2 now, of 2/);
  // An old lab built with lookups off has nothing read from Learn, so any Learn build keeps at least as many.
  assert.equal(check(manifest(), manifest({ options: { useLearnMcp: false }, grounding: { connected: false }, modules: [{ id: "a", steps: { source: "catalog-fallback" } }, { id: "b", steps: { source: "catalog-fallback" } }] })).accepted, true);
  assert.equal(rebuild.evaluateRebuild({ before: base, after: base, oldModuleIds: [], newModuleIds: [], oldTitle: "T", newTitle: "T" }).accepted, true, "without requireLearn nothing about Learn is checked");
});

test("a lab rebuilt with Learn on is accepted and counted, and the report says how many labs and modules moved", async () => {
  await withLearnOn(async () => {
    const root = copyRoot();
    const { generate, calls } = learnGenerate({ read: 2 });
    const out = folder("on-out");
    const plan = rebuild.planRebuild({ root, which: "learn-off" });
    const { state, stopped } = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate }, options: { pauseMs: 0 } });
    assert.equal(stopped, false);
    assert.equal(calls.count, 2);
    for (const id of [lab.a, lab.b]) {
      assert.equal(state.labs[id].outcome, "accepted", state.labs[id].why.join(" "));
      assert.equal(state.labs[id].learnWas, false);
      assert.equal(state.labs[id].learnAfter.on, true);
      assert.equal(state.labs[id].learnAfter.readFromLearn, 2);
    }
    const summary = rebuild.summarizeRun({ plan: plan.labs, state });
    assert.equal(summary.learn.labsOnBefore, 0);
    assert.equal(summary.learn.labsOnAfter, 2);
    assert.equal(summary.learn.readBefore, 0);
    assert.equal(summary.learn.readAfter, 4);
    const markdown = rebuild.reportMarkdown({ mode: "trial", generatedAt: "2026-12-08T00:00:00Z", summary, labs: Object.values(state.labs) });
    assert.match(markdown, /Labs recording Microsoft Learn lookups on: 0 before, 2 after, of 2\./);
    assert.match(markdown, /off to on; 0 to 2 of /);

    // A stand-in that did not build with Learn on is not accepted.
    const offline = learnGenerate({ on: false });
    const rejected = await rebuild.buildPhase({ root, outDir: folder("off-out"), plan: plan.labs, deps: { generate: offline.generate }, options: { pauseMs: 0 } });
    assert.equal(rejected.state.labs[lab.a].outcome, "kept-old");
    assert.match(rejected.state.labs[lab.a].why.join(" "), /not built with Microsoft Learn lookups on/);
  });
});

test("when Learn is unreachable the lab is built again after a wait, never accepted on curated steps, and the run stops after labs fail in a row", async () => {
  await withLearnOn(async () => {
    const root = copyRoot();
    const plan = rebuild.planRebuild({ root, which: "learn-off" });
    const slept = [];
    const sleep = async (ms) => {
      slept.push(ms);
      return true;
    };

    // Unreachable once, then fine: built twice, waited once, accepted.
    const real = learnGenerate({ read: 1 });
    let first = true;
    const flaky = async (...args) => {
      if (first) {
        first = false;
        return { status: "blocked", blockers: [{ code: "learn-mcp-unavailable", title: "Microsoft Learn is unreachable" }] };
      }
      return real.generate(...args);
    };
    const options = { pauseMs: 0, throttleWaitsMs: [11, 22] };
    const logs = [];
    const ok = await rebuild.buildPhase({ root, outDir: folder("flaky-out"), plan: plan.labs.filter((row) => row.id === lab.a), deps: { generate: flaky, sleep }, options, control: { log: (line) => logs.push(line) } });
    assert.equal(ok.state.labs[lab.a].outcome, "accepted", ok.state.labs[lab.a].why.join(" "));
    assert.equal(ok.state.labs[lab.a].attempts, 2);
    assert.deepEqual(slept, [11], "one wait before the second build");
    assert.match(logs.join("\n"), /Waiting 0 s before build 2 of 3|Waiting \d+ s before build 2 of 3/);
    assert.match(logs.join("\n"), /nothing is accepted on curated fallbacks/);

    // A page that cannot be read is the same: wait, then build again.
    slept.length = 0;
    let reads = 0;
    const unreadable = async (...args) => {
      reads += 1;
      return reads < 3 ? { status: "blocked", blockers: [{ code: "steps-fetch-failed", title: "Some documentation pages could not be read" }] } : real.generate(...args);
    };
    const third = await rebuild.buildPhase({ root, outDir: folder("unreadable-out"), plan: plan.labs.filter((row) => row.id === lab.b), deps: { generate: unreadable, sleep }, options });
    assert.equal(third.state.labs[lab.b].outcome, "accepted");
    assert.deepEqual(slept, [11, 22]);

    // A module with no matching procedure is not a bad moment: that is reported at once, with no wait.
    slept.length = 0;
    const noProcedure = async () => ({ status: "blocked", blockers: [{ code: "steps-not-derived", title: "Some modules' steps could not be read from the documentation" }] });
    const stuck = await rebuild.buildPhase({ root, outDir: folder("stuck-out"), plan: plan.labs.filter((row) => row.id === lab.a), deps: { generate: noProcedure, sleep }, options });
    assert.equal(stuck.state.labs[lab.a].outcome, "failed");
    assert.match(stuck.state.labs[lab.a].why[0], /needs a person: Some modules' steps could not be read/);
    assert.deepEqual(slept, []);

    // Learn never comes back: every try fails, the lab is reported untouched, and the run stops after two labs in a row.
    slept.length = 0;
    const before = swap.treeStats(join(root, lab.a));
    const down = async () => ({ status: "blocked", blockers: [{ code: "learn-mcp-unavailable", title: "Microsoft Learn is unreachable" }] });
    const lines = [];
    const gone = await rebuild.buildPhase({ root, outDir: folder("down-out"), plan: plan.labs, deps: { generate: down, sleep }, options: { ...options, maxConsecutiveTransient: 2 }, control: { log: (line) => lines.push(line) } });
    assert.equal(gone.stopped, true);
    assert.equal(gone.state.labs[lab.a].outcome, "failed");
    assert.equal(gone.state.labs[lab.a].transient, true);
    assert.equal(gone.state.labs[lab.a].attempts, 3, "the first build and one more after each wait");
    assert.match(gone.state.labs[lab.a].why.join(" "), /did not recover in time.*run the tool again later/);
    assert.match(lines.join("\n"), /Stopping: Microsoft Learn was unreachable or throttling for 2 labs in a row/);
    assert.deepEqual(swap.treeStats(join(root, lab.a)), before, "the old lab is untouched");
    assert.deepEqual(rebuild.applyPhase({ root, outDir: folder("down-apply"), replacedDir: folder("down-replaced"), state: gone.state }).applied, []);
  });
});

test("a lab built while Learn was throttling whose references fell back to curated links is built again, and a calm build is accepted", async () => {
  await withLearnOn(async () => {
    const root = copyRoot();
    const plan = rebuild.planRebuild({ root, which: "learn-off" }).labs.filter((row) => row.id === lab.a);
    let throttles = 0;
    const slept = [];
    const sleep = async (ms) => {
      slept.push(ms);
      return true;
    };
    // The first build is throttled and cites curated links; the second is calm.
    let builds = 0;
    const calm = learnGenerate({ read: 1 });
    const throttled = learnGenerate({ read: 1, cited: [{ id: "x", name: "X" }], bump: () => { throttles += 3; } });
    const generate = async (...args) => {
      builds += 1;
      return (builds === 1 ? throttled : calm).generate(...args);
    };
    const { state } = await rebuild.buildPhase({ root, outDir: folder("throttle-out"), plan, deps: { generate, sleep, throttleCount: () => throttles }, options: { pauseMs: 0, throttleWaitsMs: [5] } });
    assert.equal(builds, 2);
    assert.deepEqual(slept, [5]);
    assert.equal(state.labs[lab.a].outcome, "accepted", state.labs[lab.a].why.join(" "));

    // Throttled every time: never accepted, even though a lab was built.
    builds = 0;
    const always = async (...args) => {
      builds += 1;
      return throttled.generate(...args);
    };
    const refused = await rebuild.buildPhase({ root, outDir: folder("throttle-out-2"), plan, deps: { generate: always, sleep, throttleCount: () => throttles }, options: { pauseMs: 0, throttleWaitsMs: [5] } });
    assert.equal(builds, 2);
    assert.equal(refused.state.labs[lab.a].outcome, "failed");
    assert.match(refused.state.labs[lab.a].why.join(" "), /asked this build to slow down 3 time\(s\), and 1 module\(s\) cite curated links/);

    // Throttled but every module was still read from Learn: accepted, with a note.
    const noisy = learnGenerate({ read: 1, bump: () => { throttles += 1; } });
    const fine = await rebuild.buildPhase({ root, outDir: folder("throttle-out-3"), plan, deps: { generate: noisy.generate, sleep, throttleCount: () => throttles }, options: { pauseMs: 0, throttleWaitsMs: [5] } });
    assert.equal(fine.state.labs[lab.a].outcome, "accepted");
    assert.match(fine.state.labs[lab.a].notes.join(" "), /asked this build to slow down 1 time\(s\); every module was still read from Learn/);
  });
});

test("a Learn-only topic whose page has no procedure is accepted with --accept-learn-topic-gaps, and only then; any other module still needs a person", async () => {
  await withLearnOn(async () => {
    const root = copyRoot();
    const plan = rebuild.planRebuild({ root, which: "learn-off" }).labs.filter((row) => row.id === lab.a);
    const real = learnGenerate({ read: 2 });
    const blockedOn = (modules) => ({ status: "blocked", blockers: [{ code: "steps-not-derived", title: "Some modules' steps could not be read from the documentation", detail: { modules } }] });
    const decisionsSeen = [];
    const generateFor = (modules) => async (request, options) => {
      decisionsSeen.push(options.decisions);
      return options.decisions["steps-not-derived"] === "proceed-catalog" ? real.generate(request, options) : blockedOn(modules);
    };
    const topic = [{ id: "learn-ai-builder-use-model", name: "Use your AI model", reason: "not-derivable" }];

    const without = await rebuild.buildPhase({ root, outDir: folder("gap-out-1"), plan, deps: { generate: generateFor(topic) }, options: { pauseMs: 0 } });
    assert.equal(without.state.labs[lab.a].outcome, "failed", "off by default");
    assert.deepEqual(decisionsSeen, [{}]);

    decisionsSeen.length = 0;
    const withFlag = await rebuild.buildPhase({ root, outDir: folder("gap-out-2"), plan, deps: { generate: generateFor(topic) }, options: { pauseMs: 0, acceptLearnTopicGaps: true } });
    const entry = withFlag.state.labs[lab.a];
    assert.equal(entry.outcome, "accepted", entry.why.join(" "));
    assert.deepEqual(entry.acceptedGaps, ["Use your AI model"]);
    assert.match(entry.notes.join(" "), /page for Use your AI model but no procedure on it, and the topic has no reviewed steps/);
    assert.deepEqual(decisionsSeen, [{}, { "steps-not-derived": "proceed-catalog" }]);

    // A module of the reviewed catalog in the same block is a different matter: it still needs a person.
    decisionsSeen.length = 0;
    const mixed = [...topic, { id: "connector-tools", name: "Connector tools", reason: "not-derivable" }];
    const stuck = await rebuild.buildPhase({ root, outDir: folder("gap-out-3"), plan, deps: { generate: generateFor(mixed) }, options: { pauseMs: 0, acceptLearnTopicGaps: true } });
    assert.equal(stuck.state.labs[lab.a].outcome, "failed");
    assert.deepEqual(decisionsSeen, [{}], "no second build");
  });
});

test("an interrupted wait stops the run and leaves the lab for the next run", async () => {
  await withLearnOn(async () => {
    const root = copyRoot();
    const plan = rebuild.planRebuild({ root, which: "learn-off" }).labs.filter((row) => row.id === lab.a);
    let stop = false;
    const down = async () => {
      stop = true;
      return { status: "blocked", blockers: [{ code: "learn-mcp-unavailable", title: "Microsoft Learn is unreachable" }] };
    };
    const { state } = await rebuild.buildPhase({ root, outDir: folder("stop-wait-out"), plan, deps: { generate: down }, options: { throttleWaitsMs: [60000] }, control: { shouldStop: () => stop } });
    assert.equal(state.labs[lab.a].outcome, "failed");
    assert.equal(state.labs[lab.a].attempts, 1, "Ctrl+C during a wait does not start another build");
    assert.equal(await rebuild.interruptibleSleep(60000, () => true), false, "a sleep checks the stop request");
    assert.equal(await rebuild.interruptibleSleep(5, () => false), true);
  });
});

test("the link checker for a long run asks Learn once per address for the whole run, one request at a time, and asks again after a throttle", async () => {
  let hits = 0;
  const answer = (status) => ({ status, ok: status >= 200 && status < 300, url: "x", headers: { get: () => null }, body: null });
  const answers = new Map([["https://learn.microsoft.com/en-us/a", 200], ["https://learn.microsoft.com/en-us/gone", 404], ["https://learn.microsoft.com/en-us/busy", 429]]);
  const fetchImpl = async (url) => {
    hits += 1;
    return answer(answers.get(String(url)) ?? 200);
  };
  const check = rebuild.politeLinkChecker({ gapMs: 0, fetchImpl, sleep: async () => {} });
  assert.equal((await check("https://learn.microsoft.com/en-us/a")).status, 200);
  assert.equal((await check("https://learn.microsoft.com/en-us/a")).status, 200);
  assert.equal(hits, 1, "the second lab cites the same page and costs nothing");
  assert.equal((await check("https://learn.microsoft.com/en-us/gone")).status, 404);
  await check("https://learn.microsoft.com/en-us/gone");
  assert.equal(hits, 2, "a page that is gone is remembered too");
  hits = 0;
  assert.equal((await check("https://learn.microsoft.com/en-us/busy")).rateLimited, true);
  const first = hits;
  await check("https://learn.microsoft.com/en-us/busy");
  assert.equal(hits, first * 2, "a throttle says nothing about the page, so it is asked again next time");
  assert.equal(first, 4, "with the polite retries: the first try and three more");
});
