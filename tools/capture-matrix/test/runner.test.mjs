import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { cleanup, main } from "../run.mjs";
import { normalizePlan } from "../lib/plan.mjs";
import { createPortalClient } from "../lib/portal-client.mjs";
import { findLeaks, guardText, safeFilename, scrub } from "../lib/redact.mjs";
import { createResultsStore, RESUME_DONE } from "../lib/results-store.mjs";
import { UNMEASURED_STATUSES } from "../lib/stats.mjs";
import { PreflightError, preflight, runMatrix } from "../lib/runner.mjs";
import { createClock, createFakePortal, jobFrame, shotRow } from "./fixtures/fake-portal.mjs";

const SECRETS = {
  email: "jane.doe@example.com",
  guid: "3f2a9c1e-1111-4222-8333-444455556666",
  capture: "cap_abcdef1234567890abcdef",
  bearer: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmF0dXJl",
  address: "https://contoso.example.com/sites/secret-project?sig=abc123",
  agent: "Secret Agent Name",
  cookie: "Cookie: session=abcdef123456",
};

const plan = normalizePlan({
  schema: 1,
  name: "stub",
  combinations: ["a", "b", "c"].map((id) => ({ id, products: ["copilot-studio"], harness: "standard", level: 100, topics: { pick: "first", count: 2 } })),
});
const planWith = (patch) =>
  normalizePlan({ schema: 1, name: "stub", combinations: Object.entries(patch).map(([id, extra]) => ({ id, products: ["copilot-studio"], harness: "standard", level: 100, topics: { pick: "first", count: 2 }, ...extra })) });

const DRY = { totals: { total: 5, automatic: 4, needYou: 1 }, automatic: ["s1", "s2", "s3", "s4"].map((n) => ({ filename: `${n}.png`, family: null, harness: "standard" })), manual: [{ filename: "s5.png", reason: "admin" }], reasons: [{ reason: "admin", count: 1 }] };
const finalRows = (overrides = {}) => [
  shotRow("s1.png", "captured"),
  shotRow("s2.png", "captured"),
  shotRow("s3.png", "captured"),
  shotRow("s4.png", "failed", { cause: "agent-create-failed", error: `The computer clicked Save, but 2 agents are named “${SECRETS.agent}”, so it did not open any of them. Contact ${SECRETS.email} ${SECRETS.bearer}` }),
  shotRow("s5.png", "needs-you", { cause: "needs-you", attempts: 1 }),
].map((row) => ({ ...row, ...(overrides[row.filename] || {}) }));

/** Three frames: waiting for a computer, running, finished. */
const normalJob = (rows = finalRows, extra = {}) => (jobId, call) =>
  call <= 1 ? jobFrame(jobId, "queued", rows().map((r) => ({ ...r, status: "pending", attempts: 0 })))
    : call === 2 ? jobFrame(jobId, "running", rows().map((r) => ({ ...r, status: "pending" })).map((r, i) => (i === 0 ? { ...r, status: "captured" } : r)))
      : jobFrame(jobId, "done", rows(), { result: { created: [{ kind: "agent", name: "Classic shots - Matrix ab12", what: "Created", reused: false }, { kind: "agent", name: `Copilot shots - ${SECRETS.email}`, what: "x" }] }, ...extra });

function harness(script = {}, { thePlan = plan, only = null } = {}) {
  const clock = createClock();
  const portal = createFakePortal({ clock, dryPlan: () => DRY, job: normalJob(), ...script });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-stub-"));
  const store = createResultsStore(dir);
  const lines = [];
  const combos = only ? thePlan.combinations.filter((c) => only.includes(c.id)) : thePlan.combinations;
  const run = (opts = {}) => runMatrix({ client: portal, plan: thePlan, combos, store, label: "Matrix test", clock, log: (l) => lines.push(l), pollMs: 1000, minStartMs: 0, ...opts });
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  return { clock, portal, dir, store, lines, run, read, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("a run records every slot, the labs it built, and the practice agents, and never deletes or copies anything", async () => {
  const h = harness();
  try {
    const results = await h.run();
    assert.equal(results.complete, true);
    assert.equal(results.combinations.length, 3);
    for (const c of results.combinations) {
      assert.equal(c.status, "finished");
      assert.equal(c.shots.length, 5);
      assert.ok(c.labId && c.jobId);
      assert.deepEqual(c.planned, { total: 5, automatic: 4, needYou: 1, reasons: [{ reason: "admin", count: 1 }] });
      assert.deepEqual(c.practiceAgents, ["Classic shots - Matrix ab12"]);
    }
    assert.equal(results.stats.overall.attempted.rate, 9 / 12);
    assert.equal(results.stats.verdict.result, "FAIL", "75 percent overall");
    assert.equal(h.portal.calls.filter((c) => c.name === "delete-lab").length, 0, "the run never deletes a lab");
    assert.ok(!fs.readdirSync(h.dir).some((f) => /\.(png|jpe?g|webp)$/i.test(f)), "no picture is written");
    assert.deepEqual(fs.readdirSync(h.dir).sort(), ["report.md", "results.json", "run.log"]);
    // The build request is what the wizard sends: the title carries the label, topics are the portal's own, and capture on build is off.
    const gen = h.portal.calls.find((c) => c.name === "generate");
    assert.equal(gen.detail.title, "Matrix test - a");
    assert.deepEqual(gen.detail.features, ["topic-a", "topic-b"]);
    assert.equal(gen.detail.captureScreenshots, false);
    const job = h.portal.calls.find((c) => c.name === "create-job");
    assert.equal(job.detail.options.mode, "autonomous");
    assert.deepEqual(job.detail.scope, { mode: "all" });
    assert.match(h.read("report.md"), /Verdict: FAIL/);
  } finally {
    h.done();
  }
});

test("nothing sensitive is printed or saved, whatever the portal and the companion say", async () => {
  const h = harness({
    generate: (body, n) => (n === 2 ? { status: 400, body: { error: `Refused for ${SECRETS.email} at ${SECRETS.address}`, blockers: [SECRETS.bearer] }, error: undefined } : null),
    job: (jobId, call, ctx) =>
      normalJob(() => finalRows({ "s5.png": { message: `Open ${SECRETS.address} ${SECRETS.cookie} ${SECRETS.capture} ${SECRETS.guid}`, setup: { failedStep: { id: "create-save", note: `${SECRETS.email} ${SECRETS.agent}` } } } }), { result: { message: `Done for ${SECRETS.email}`, created: [{ kind: "agent", name: `Classic shots - ${SECRETS.email} ${SECRETS.guid}`, what: SECRETS.address }, { kind: "agent", name: `Classic shots - Matrix ab12`, what: "x" }] } })(jobId, call),
  });
  // An unexpected failure that carries sensitive text must not reach the output either.
  const original = h.portal.recommend;
  h.portal.recommend = async (request) => {
    if (h.portal.calls.filter((c) => c.name === "recommend").length === 2) throw new Error(`boom ${SECRETS.email} ${SECRETS.guid} ${SECRETS.bearer} ${SECRETS.address}`);
    return original(request);
  };
  try {
    const results = await h.run();
    const files = { results: h.read("results.json"), report: h.read("report.md"), log: h.read("run.log"), printed: h.lines.join("\n") };
    for (const [name, text] of Object.entries(files)) {
      assert.deepEqual(findLeaks(text), [], `${name} has no email address, id, token, address, or cookie`);
      for (const [kind, secret] of Object.entries(SECRETS)) assert.ok(!text.includes(secret.slice(0, 18)), `${name} does not contain the made-up ${kind}`);
      assert.ok(!text.includes("Secret Agent"), `${name} does not name an agent`);
      assert.ok(!/session=abcdef/.test(text), `${name} has no cookie`);
    }
    assert.ok(results.combinations.some((c) => c.status === "error"), "the unexpected failure was recorded as an error");
    assert.ok(results.combinations.some((c) => c.status === "build-failed"), "the refusal was recorded as a build failure");
    const names = results.combinations.flatMap((c) => c.practiceAgents);
    assert.ok(names.every((n) => n === "Classic shots - Matrix ab12"), `only names shaped like the companion's own are kept: ${names.join(", ")}`);
    const saved = JSON.parse(files.results);
    assert.deepEqual(Object.keys(saved.settings).sort(), ["agentBuilderName", "callerId", "foundryProject", "m365AdminCenter", "ownAgent", "powerPlatformEnvironment", "sharepointSite"], "tenant settings are recorded as yes or no, never as values");
    assert.ok(Object.values(saved.settings).every((v) => typeof v === "boolean"));
    assert.equal(saved.redactions, 0, "the fields were already built from a fixed vocabulary, so the last-chance check had nothing to change");
  } finally {
    h.done();
  }
});

test("the last-chance check scrubs a line that still holds a sensitive shape, and says how many it changed", () => {
  assert.deepEqual(guardText("a clean line\nanother").changed, 0);
  const { text, changed } = guardText(`ok\nmail ${SECRETS.email}\nid ${SECRETS.guid} and ${SECRETS.capture}\nfine`);
  assert.equal(changed, 2);
  assert.deepEqual(findLeaks(text), []);
  assert.match(text, /^ok\n/);
  assert.equal(scrub(`${SECRETS.bearer} ${SECRETS.address}`, 200).includes("eyJ"), false);
  assert.equal(scrub("x".repeat(500), 40).length, 40);
  assert.equal(safeFilename("../../etc/passwd"), "(unnamed slot)");
  assert.equal(safeFilename("agent-overview.png"), "agent-overview.png");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-store-"));
  try {
    const store = createResultsStore(dir);
    const saved = store.save({ plan: { name: "x" }, label: `Matrix ${SECRETS.email}`, startedAt: "2026-12-01T10:00:00.000Z", combinations: [] });
    assert.ok(saved.redactions >= 1, "a label with an email address was caught by the last check");
    assert.deepEqual(findLeaks(fs.readFileSync(store.resultsPath, "utf8") + fs.readFileSync(store.reportPath, "utf8")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the portal caller id travels as a header and nowhere else", async () => {
  const id = "AbCdEf0123456789AbCdEf";
  const seen = [];
  const client = createPortalClient({
    base: "http://127.0.0.1:3005",
    clientId: id,
    fetchImpl: async (url, init) => {
      seen.push(init.headers);
      throw Object.assign(new Error(`connect failed with ${id}`), { name: "TypeError" });
    },
  });
  const res = await client.status();
  assert.equal(seen[0]["X-Client-Id"], id);
  assert.equal(res.status, 0);
  assert.ok(!JSON.stringify(res).includes(id), "an error never repeats the caller id");
  const printed = [];
  const code = await main(["--plan", "quick", "--only", "cs-mc-100-suggested", "--out", path.join(os.tmpdir(), "matrix-never-written")], { env: { CAPTURE_MATRIX_CLIENT_ID: id }, print: (l) => printed.push(l), fetchImpl: async () => { throw new Error(`down ${id}`); } });
  assert.equal(code, 1);
  assert.ok(!printed.join("\n").includes(id));
  fs.rmSync(path.join(os.tmpdir(), "matrix-never-written"), { recursive: true, force: true });
});

test("when the time budget runs out the running job is canceled cleanly, nothing else starts, and a resumed run skips what finished", async () => {
  const h = harness();
  try {
    // 2 seconds per combination in this script: a budget of 3 seconds ends during the second one.
    const first = await h.run({ maxMinutes: 0.05 });
    assert.equal(first.stoppedBy, "budget");
    assert.equal(first.complete, false);
    const byId = Object.fromEntries(first.combinations.map((c) => [c.id, c]));
    assert.equal(byId.a.status, "finished");
    assert.equal(byId.b.status, "cancelled", "the job that was running was canceled");
    assert.equal(byId.c.status, "not-run", "the next one never started");
    assert.equal(h.portal.canceled.size, 1);
    assert.ok(byId.b.notes.some((n) => /time budget/.test(n)));
    assert.ok(fs.existsSync(path.join(h.dir, "report.md")), "the report was written");
    assert.equal(byId.b.shots.every((s) => s.outcome !== "success" || s.attempted), true);

    const buildsBefore = h.portal.calls.filter((c) => c.name === "generate").length;
    const second = await h.run({ resume: true });
    assert.equal(second.complete, true);
    assert.equal(second.stoppedBy, null);
    assert.deepEqual(second.combinations.map((c) => c.status), ["finished", "finished", "finished"]);
    assert.equal(second.combinations[0].labId, byId.a.labId, "the finished combination kept its lab and its result");
    assert.equal(h.portal.calls.filter((c) => c.name === "generate").length - buildsBefore, 2, "only the two unfinished combinations were built again");
    assert.equal(second.resumedAt.length, 1);
    assert.equal(second.startedAt, first.startedAt, "a resumed run keeps its first start time");
  } finally {
    h.done();
  }
});

test("Ctrl+C cancels the running job after its current slot, saves what finished, and starts nothing more", async () => {
  const controller = new AbortController();
  const h = harness({
    job: (jobId, call, ctx) => {
      if (ctx.labId === "matrix-lab-2" && call === 2) controller.abort();
      return normalJob()(jobId, call);
    },
  });
  try {
    const results = await h.run({ signal: controller.signal });
    assert.equal(results.stoppedBy, "interrupted");
    assert.equal(results.complete, false);
    assert.deepEqual(results.combinations.map((c) => c.status), ["finished", "cancelled", "not-run"]);
    assert.equal(h.portal.canceled.size, 1, "the job was asked to stop, and nothing was deleted");
    assert.ok(results.combinations[1].notes.some((n) => /Interrupted/.test(n)));
    assert.equal(h.portal.calls.filter((c) => c.name === "generate").length, 2, "the third combination was never built");
    assert.ok(JSON.parse(h.read("results.json")).combinations[0].shots.length > 0, "what finished was saved");
  } finally {
    h.done();
  }
});

test("a job nobody claims, a job that stops moving, and a job that never ends are canceled and recorded as unmeasured, each with its own status", async () => {
  const stuck = (status) => (jobId, call) => jobFrame(jobId, status, finalRows().map((r) => ({ ...r, status: "pending", attempts: 0 })));
  for (const [name, job, options, expected] of [
    ["not-claimed", stuck("queued"), { claimTimeoutMs: 5000 }, "not-claimed"],
    ["stalled", stuck("running"), { stallMs: 5000 }, "stalled"],
    ["timed-out", (jobId, call) => ({ ...jobFrame(jobId, "running", finalRows().map((r) => ({ ...r, status: "pending" }))), progress: { total: 5, done: call, running: 1 } }), { jobTimeoutMs: 10_000 }, "timed-out"],
  ]) {
    const h = harness({ job }, { only: ["a"] });
    try {
      const results = await h.run(options);
      const c = results.combinations.find((x) => x.id === "a");
      assert.equal(c.status, expected, name);
      assert.equal(h.portal.canceled.size, 1, `${name}: the job was canceled`);
      assert.equal(results.stats.verdict.result, "FAIL", `${name}: an unmeasured combination is never a PASS`);
      assert.deepEqual(results.stats.unmeasured, [{ id: "a", status: expected }]);
      assert.ok(c.notes.length, `${name}: says why`);
    } finally {
      h.done();
    }
  }
});

test("slots held back for an address are counted as a missing setting; nothing to capture and not queued are recorded as they are", async () => {
  const h = harness({ createJob: () => ({ status: 200, body: { job: null, needsAddress: true, missing: [{ noun: "agent address" }] } }) }, { only: ["a"] });
  try {
    const results = await h.run();
    const c = results.combinations[0];
    assert.equal(c.status, "needs-address");
    assert.equal(c.shots.length, 4, "the slots the dry plan calls automatic");
    assert.ok(c.shots.every((s) => s.outcome === "configuration" && s.cause === "no-address"));
    assert.equal(results.stats.overall.attempted.slots, 0, "they are outside view A");
    assert.equal(results.stats.overall.expected.slots, 4, "and inside view C");
  } finally {
    h.done();
  }
  for (const [reply, status] of [[{ status: 200, body: { nothingToCapture: true } }, "nothing-to-capture"], [{ status: 409, body: { code: "lab-busy", error: SECRETS.email } }, "not-queued"], [{ status: 200, body: { needsConsent: true } }, "not-queued"], [{ status: 200, body: { needsNewerCompanion: { min: "1.6.2" } } }, "not-queued"], [{ status: 500, body: null }, "not-queued"]]) {
    const g = harness({ createJob: () => reply }, { only: ["a"] });
    try {
      assert.equal((await g.run()).combinations[0].status, status);
    } finally {
      g.done();
    }
  }
});

test("a combination that needs the owner's own agent is skipped, with the way to supply it, until one is supplied", async () => {
  const thePlan = planWith({ mine: { agentSource: "own" } });
  const without = harness({}, { thePlan });
  try {
    const results = await without.run();
    assert.equal(results.combinations[0].status, "skipped");
    assert.match(results.combinations[0].notes[0], /CAPTURE_MATRIX_AGENT_NAME/);
    assert.equal(without.portal.calls.filter((c) => c.name === "generate").length, 0, "no lab was built for it");
  } finally {
    without.done();
  }
  const withAgent = harness({}, { thePlan });
  try {
    const results = await withAgent.run({ tenant: { agentName: "Example agent" } });
    assert.equal(results.combinations[0].status, "finished");
    const job = withAgent.portal.calls.find((c) => c.name === "create-job");
    assert.deepEqual(job.detail.targets, ["copilotStudioAgentName"]);
    assert.equal(job.detail.options.agentSource, "own");
    assert.equal(results.settings.ownAgent, true);
    assert.ok(!JSON.stringify(results).includes("Example agent"), "the agent's name is not saved");
  } finally {
    withAgent.done();
  }
});

test("a combination for a product the companion has no saved sign-in for is not started, says what to do, and is tried again on resume", async () => {
  // The pretend companion reports a saved sign-in for copilot-studio only.
  const thePlan = planWith({ fdy: { products: ["ai-foundry"], harness: null }, cs: {} });
  const run = harness({}, { thePlan });
  try {
    const results = await run.run();
    const byId = Object.fromEntries(results.combinations.map((c) => [c.id, c]));
    assert.equal(byId.fdy.status, "needs-sign-in");
    assert.match(byId.fdy.notes[0], /no saved sign-in for ai-foundry/);
    assert.match(byId.fdy.notes[0], /--setup-account/);
    assert.equal(byId.cs.status, "finished", "a signed-in product is measured as usual");
    assert.equal(run.portal.calls.filter((c) => c.name === "generate").length, 1, "no lab was built for the one that cannot sign in");
    assert.ok(!UNMEASURED_STATUSES.includes("needs-sign-in"), "it is a missing setting, not a broken run");
    assert.ok(!RESUME_DONE.includes("needs-sign-in"), "a resumed run tries it again");
  } finally {
    run.done();
  }
});

test("a combination whose every started slot ended on a sign-in page is needs-sign-in: its slots leave view A, stay in views B and C, and a resume tries it again; a few sign-in slots among others stay failures", async () => {
  const thePlan = planWith({ a: {}, b: {} });
  const signedOut = (rows = finalRows) => (jobId, call) => (call <= 1 ? jobFrame(jobId, "queued", rows().map((r) => ({ ...r, status: "pending", attempts: 0 }))) : jobFrame(jobId, "done", rows(), { result: { needsSignIn: true } }));
  const allOut = () => ["s1.png", "s2.png", "s3.png", "s4.png"].map((f) => shotRow(f, "auth-required", { cause: "sign-in", attempts: 1, error: `You are not signed in to Microsoft Foundry. The page offers a Sign in button and shows no account. ${SECRETS.email}` })).concat([shotRow("s5.png", "needs-you", { cause: "needs-you", attempts: 0 })]);
  const some = () => finalRows({ "s1.png": { status: "auth-required", cause: "sign-in", error: "You are not signed in to Microsoft Copilot Studio." } });
  let which = "all";
  const run = harness({ job: (jobId, call, ctx) => signedOut(which === "all" ? allOut : some)(jobId, call) }, { thePlan, only: ["a"] });
  try {
    const results = await run.run();
    const a = results.combinations[0];
    assert.equal(a.status, "needs-sign-in");
    assert.match(a.notes.join(" "), /All 4 slots that started ended on a sign-in page/);
    assert.match(a.notes.join(" "), /--setup-account/);
    assert.match(a.notes.join(" "), /--resume/);
    const tried = a.shots.filter((s) => s.attempted);
    assert.equal(tried.length, 4);
    assert.ok(tried.every((s) => s.outcome === "configuration" && s.cause === "needs-sign-in" && s.class === "configuration"));
    assert.ok(tried.every((s) => s.reasonKey === "sign-in-needed"), "the sentence is still named, not hidden");
    assert.equal(results.stats.overall.attempted.slots, 0, "view A has none of them");
    assert.equal(results.stats.overall.all.slots, 5, "view B counts every slot of the lab");
    assert.ok(results.stats.causes.find((c) => c.cause === "needs-sign-in" && c.class === "configuration" && c.count === 4));
    assert.ok(!RESUME_DONE.includes(a.status), "a resumed run builds it again");
    assert.equal(run.portal.calls.filter((c) => c.name === "create-job").length, 1, "no second pass is queued for it");
    assert.ok(!UNMEASURED_STATUSES.includes(a.status));
    assert.deepEqual(findLeaks(run.read("report.md")), []);
    assert.doesNotMatch(run.read("report.md") + run.read("results.json"), /jane\.doe/);
  } finally {
    run.done();
  }
  // One slot that hit a sign-in page among slots that worked is the computer misjudging a page: it stays a failure and stays in view A.
  which = "some";
  const mixed = harness({ job: normalJob(some) }, { thePlan, only: ["a"] });
  try {
    const a = (await mixed.run()).combinations[0];
    assert.equal(a.status, "finished");
    const hit = a.shots.find((s) => s.slot === "s1.png");
    assert.deepEqual([hit.outcome, hit.cause], ["fail", "sign-in"]);
  } finally {
    mixed.done();
  }
  // A job that stopped before any slot because the browser was not signed in is the same state, not a broken run.
  const before = harness({ job: (jobId, call) => (call <= 1 ? jobFrame(jobId, "queued", finalRows().map((r) => ({ ...r, status: "pending", attempts: 0 }))) : jobFrame(jobId, "failed", finalRows().map((r) => ({ ...r, status: "pending", attempts: 0 })), { result: { needsSignIn: true } })) }, { thePlan, only: ["a"] });
  try {
    assert.equal((await before.run()).combinations[0].status, "needs-sign-in");
  } finally {
    before.done();
  }
});

test("capture on build follows the portal's own queue, and reports why it queued nothing", async () => {
  const thePlan = planWith({ onbuild: { captureOnBuild: true, scope: "missing" } });
  const queued = harness({}, { thePlan });
  try {
    const results = await queued.run();
    assert.equal(results.combinations[0].status, "finished");
    assert.equal(queued.portal.calls.filter((c) => c.name === "create-job").length, 0, "the build queued the job itself, so the tool did not");
    assert.equal(queued.portal.calls.find((c) => c.name === "generate").detail.captureScreenshots, true);
    assert.deepEqual(queued.portal.calls.find((c) => c.name === "dry-plan").detail.scope, "missing");
  } finally {
    queued.done();
  }
  for (const [reason, status] of [["nothing-to-capture", "nothing-to-capture"], ["needs-address", "needs-address"], ["no-companion", "not-queued"]]) {
    const g = harness({ createJob: (labId, request) => (request?.onBuild ? { status: 200, body: { reason } } : null) }, { thePlan });
    try {
      const results = await g.run();
      assert.equal(results.combinations[0].status, status, reason);
      assert.ok(results.combinations[0].notes.length);
    } finally {
      g.done();
    }
  }
});

test("a dry run builds the labs and reads their plans, but queues nothing and needs no companion; plan only builds nothing", async () => {
  const dry = harness({ companionConnected: false, consentLevel: null });
  try {
    const results = await dry.run({ dry: true });
    assert.deepEqual(results.combinations.map((c) => c.status), ["dry", "dry", "dry"]);
    assert.equal(dry.portal.calls.filter((c) => c.name === "create-job").length, 0);
    assert.equal(dry.portal.calls.filter((c) => c.name === "status").length, 0, "the companion is not even asked about");
    assert.equal(results.combinations[0].planned.automatic, 4);
    assert.equal(results.stats.verdict.result, "NOT MEASURED");
    assert.match(dry.read("report.md"), /NOT MEASURED/);
  } finally {
    dry.done();
  }
  const planOnly = harness({});
  try {
    const results = await planOnly.run({ planOnly: true });
    assert.equal(planOnly.portal.calls.filter((c) => c.name === "generate").length, 0);
    assert.ok(results.combinations.every((c) => c.status === "dry" && c.topicCount === 2));
  } finally {
    planOnly.done();
  }
});

test("the portal's build limit is waited out when the budget allows, and said plainly when it does not", async () => {
  const limited = (retry) => ({ generate: (body, n) => (n === 1 ? { status: 429, body: { error: "slow down" }, retryAfterSec: retry } : null) });
  const waits = harness(limited(120), { only: ["a"] });
  try {
    const t0 = waits.clock.now();
    const results = await waits.run();
    assert.equal(results.combinations[0].status, "finished");
    assert.ok(waits.clock.now() - t0 >= 120_000, "it waited the 120 seconds the portal asked for");
  } finally {
    waits.done();
  }
  const short = harness(limited(3600), { only: ["a"] });
  try {
    const results = await short.run({ maxMinutes: 10 });
    assert.equal(results.combinations[0].status, "build-failed");
    assert.match(results.combinations[0].notes[0], /LAB_BUILDER_RATE_MAX/);
  } finally {
    short.done();
  }
});

test("a second pass queues only the failed slots once more and records whether they recover", async () => {
  let second = 0;
  const h = harness({
    job: (jobId, call, ctx) => {
      const isSecond = h.portal.calls.filter((c) => c.name === "create-job").length > 1;
      if (isSecond) {
        second += 1;
        return jobFrame(jobId, call < 2 ? "running" : "done", [shotRow("s4.png", call < 2 ? "pending" : "captured")]);
      }
      return normalJob()(jobId, call);
    },
  }, { only: ["a"] });
  try {
    const results = await h.run({ retakeFailed: true });
    const jobs = h.portal.calls.filter((c) => c.name === "create-job");
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs[1].detail.scope, { mode: "selected", filenames: ["s4.png"] });
    const s4 = results.combinations[0].shots.find((s) => s.slot === "s4.png");
    assert.equal(s4.outcome, "fail", "the first result stays the first result");
    assert.equal(s4.second.status, "captured");
    assert.deepEqual(results.stats.retries.secondPass, { slots: 1, recovered: 1 });
    assert.ok(second > 0);
  } finally {
    h.done();
  }
});

test("a job that ends before any slot started is a failed job, not a measurement", async () => {
  const h = harness({ job: (jobId, call) => jobFrame(jobId, call < 2 ? "running" : "failed", finalRows().map((r) => ({ ...r, status: "pending", attempts: 0 })), { error: "x" }) }, { only: ["a"] });
  try {
    const results = await h.run();
    assert.equal(results.combinations[0].status, "job-failed");
    assert.equal(results.stats.unmeasured.length, 1);
  } finally {
    h.done();
  }
});

test("before anything is built the tool checks the companion and the consent, changes neither, and says what is missing", async () => {
  const clock = createClock();
  const mk = (script) => createFakePortal({ clock, ...script, job: normalJob() });
  await assert.rejects(() => preflight(mk({ companionConnected: false }), plan.combinations), (err) => err instanceof PreflightError && /CAPTURE_MATRIX_CLIENT_ID/.test(err.message) && /Never paste/.test(err.message));
  await assert.rejects(() => preflight(mk({ consentLevel: null }), plan.combinations), /Allow it once in the Screenshot Center/);
  const ok = await preflight(mk({ consentLevel: "practice" }), plan.combinations);
  assert.equal(ok.companion.connected, true);
  assert.equal(ok.companion.version, "1.8.6");
  assert.match(ok.warnings[0], /practice agent/);
  const scratch = await preflight(mk({}), plan.combinations);
  assert.deepEqual(scratch.warnings, []);
  assert.equal(scratch.consent.level, "scratch");
  const portal = mk({});
  await preflight(portal, plan.combinations);
  assert.deepEqual([...new Set(portal.calls.map((c) => c.name))], ["status"], "only reads: no consent or settings were written");
});

test("every cause code the portal can report is counted, classified, and explained in the report", async () => {
  const { CAUSES } = await import("../../screenshot-capture/causes.mjs");
  const codes = Object.keys(CAUSES);
  const rows = [shotRow("ok.png", "captured"), ...codes.map((code, i) => shotRow(`slot-${i}.png`, code === "manual" ? "manual-required" : "failed", { cause: code, attempts: code === "manual" ? 0 : 1 }))];
  const h = harness({ job: (jobId, call) => jobFrame(jobId, call < 2 ? "running" : "done", call < 2 ? rows.map((r) => ({ ...r, status: "pending" })) : rows), dryPlan: () => DRY }, { only: ["a"] });
  try {
    const results = await h.run();
    const report = h.read("report.md");
    const seen = Object.fromEntries(results.stats.causes.map((c) => [c.cause, c]));
    for (const code of codes) {
      assert.ok(seen[code], `the cause table has ${code}`);
      assert.equal(seen[code].count, 1);
      assert.ok(report.includes(`| ${code}: ${CAUSES[code].title} |`), `the report names ${code} and its title`);
      assert.ok(["by-design", "configuration", "interrupted", "fixable"].includes(seen[code].class), `${code} has a class`);
    }
    const counted = results.stats.overall;
    assert.equal(counted.total, codes.length + 1, "every slot is in the totals");
    assert.equal(counted.success, 1);
    assert.equal(counted.success + counted.review + counted.fail + counted.notRun + counted.byDesign + counted.configuration + counted.interrupted, counted.total, "and in exactly one outcome");
    assert.match(report, /## Fixable versus by design/);
  } finally {
    h.done();
  }
});

test("cleanup lists the labs a run built, and deletes only those, only with --yes", async () => {
  const h = harness({}, { only: ["a", "b"] });
  try {
    await h.run();
    h.portal.labs.set("someone-elses-lab", { labId: "someone-elses-lab", title: "Matrix test - but never built by this run" });
    h.portal.labs.set("unrelated", { labId: "unrelated", title: "A real lab" });
    const printed = [];
    const outDir = h.dir;
    const first = await cleanup({ client: h.portal, outDir, label: "Matrix test", yes: false, print: (l) => printed.push(l) });
    assert.equal(first, 0);
    assert.equal(h.portal.calls.filter((c) => c.name === "delete-lab").length, 0, "without --yes nothing is deleted");
    assert.match(printed.join("\n"), /2 of the 2 labs/);
    await cleanup({ client: h.portal, outDir, label: "Matrix test", yes: true, print: (l) => printed.push(l) });
    assert.deepEqual(h.portal.calls.filter((c) => c.name === "delete-lab").map((c) => c.detail.labId).sort(), ["matrix-lab-1", "matrix-lab-2"]);
    assert.ok(h.portal.labs.has("someone-elses-lab") && h.portal.labs.has("unrelated"), "labs the run did not build are left alone");
  } finally {
    h.done();
  }
});
