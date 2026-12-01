// The matrix runner against a pretend tenant: a real portal (random port, throwaway data folder), the real Local Capture Companion running in
// this process with a headless Chromium, and the repository's pretend Copilot Studio. No visible window is ever opened, the real data folders
// are never read, and the browser can only reach the pretend hosts. Every name and address here is made up.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { main } from "../run.mjs";
import { loadPlan } from "../lib/plan.mjs";
import { createPortalClient } from "../lib/portal-client.mjs";
import { findLeaks } from "../lib/redact.mjs";
import { createResultsStore } from "../lib/results-store.mjs";
import { runMatrix } from "../lib/runner.mjs";
import { browserAvailable, startOfflineTenant } from "./fixtures/offline-tenant.mjs";

const skip = !(await browserAvailable()) && "Playwright with Chromium is not installed";

const PLAN = {
  schema: 1,
  name: "offline",
  description: "Small labs that the pretend tenant can finish quickly.",
  combinations: [
    { id: "ok-mc", products: ["copilot-studio"], harness: "microsoft-copilot", level: 100, topics: { pick: "ids", ids: ["mc-create-agent", "mc-preview-test"] } },
    { id: "mixed-std", products: ["copilot-studio"], harness: "standard", level: 100, topics: { pick: "ids", ids: ["topics"] } },
    { id: "blocked-create", products: ["copilot-studio"], harness: "microsoft-copilot", level: 100, topics: { pick: "ids", ids: ["mc-create-agent"] } },
    { id: "on-build-mc", products: ["copilot-studio"], harness: "microsoft-copilot", level: 100, topics: { pick: "ids", ids: ["mc-instructions"] }, captureOnBuild: true, scope: "missing" },
    { id: "hidden-mc", products: ["copilot-studio"], harness: "microsoft-copilot", level: 100, topics: { pick: "ids", ids: ["mc-create-agent"] }, hideBrowser: true },
  ],
};

const behavior = ({ title }) => {
  if (title.includes("blocked-create")) return { site: { layout: "newer", createDisabled: true }, run: { createMenuMs: 2500 } };
  return {};
};

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writePlan(dir, combinations) {
  const file = path.join(dir, "p.json");
  fs.writeFileSync(file, JSON.stringify({ ...PLAN, combinations }));
  return file;
}

test("an end-to-end run measures successes, slots that stop by design, and a deliberate failure, and writes a report that holds up", { skip, timeout: 600_000 }, async () => {
  const dir = tempDir("matrix-e2e-");
  const planFile = path.join(dir, "offline.json");
  fs.writeFileSync(planFile, JSON.stringify(PLAN));
  const out = path.join(dir, "out");
  const tenant = await startOfflineTenant({ behavior });
  const printed = [];
  try {
    const code = await main(["--portal", tenant.base, "--plan", planFile, "--out", out, "--poll-seconds", "1"], { env: {}, print: (l) => printed.push(l) });
    const results = JSON.parse(fs.readFileSync(path.join(out, "results.json"), "utf8"));
    const report = fs.readFileSync(path.join(out, "report.md"), "utf8");
    const byId = Object.fromEntries(results.combinations.map((c) => [c.id, c]));

    assert.equal(results.complete, true);
    assert.equal(results.portal.kind, "loopback");
    assert.equal(results.companion.connected, true);
    assert.equal(results.consent.level, "scratch");
    for (const c of results.combinations) {
      assert.equal(c.status, "finished", `${c.id}: ${c.status} ${c.notes.join(" ")}`);
      assert.ok(c.labId && c.jobId && c.shots.length > 0, `${c.id} built a lab, ran a job, and has slots`);
      assert.equal(c.planned.total, c.shots.length, `${c.id}: the dry plan and the job agree on the slot count`);
    }

    // A Microsoft Copilot lab on a tenant that behaves: every slot captured, and a practice agent made for it.
    assert.ok(byId["ok-mc"].shots.length >= 2);
    assert.ok(byId["ok-mc"].shots.every((s) => s.outcome === "success"), JSON.stringify(byId["ok-mc"].shots.map((s) => [s.slot, s.outcome, s.cause])));
    assert.ok(byId["ok-mc"].practiceAgents.some((n) => /^Copilot shots - /.test(n)), `the practice agent is named: ${byId["ok-mc"].practiceAgents}`);

    // A Standard lab with screens a person has to set up: those stop by design and are not held against the rate.
    const byDesign = byId["mixed-std"].shots.filter((s) => s.outcome === "by-design");
    assert.ok(byDesign.length >= 1, "a slot stopped by design");
    assert.ok(byDesign.every((s) => s.planned?.automatic === false), "and the dry plan had said so");
    assert.ok(byId["mixed-std"].practiceAgents.some((n) => /^Classic shots - /.test(n)));

    // A tenant that cannot create agents: the failure carries a cause code from the portal's list and counts against the rate.
    const blocked = byId["blocked-create"].shots;
    assert.ok(blocked.some((s) => s.outcome === "fail"), JSON.stringify(blocked.map((s) => [s.slot, s.outcome, s.cause])));
    const failure = blocked.find((s) => s.outcome === "fail");
    assert.ok(["agent-create-failed", "agent-unavailable", "automation-failed", "control-not-found"].includes(failure.cause), failure.cause);
    assert.ok(failure.reason && failure.reason.length > 5, "a short reason from the portal's own vocabulary");
    assert.equal(byId["blocked-create"].practiceAgents.length, 0, "nothing was created");

    // The numbers add up, and the verdict follows them.
    const o = results.stats.overall;
    assert.equal(o.total, results.combinations.reduce((n, c) => n + c.shots.length, 0));
    assert.equal(o.success + o.review + o.fail + o.notRun + o.byDesign + o.configuration + o.interrupted, o.total, "every slot is in exactly one outcome");
    assert.equal(o.attempted.success, o.success);
    assert.ok(o.attempted.rate > 0 && o.attempted.rate < 1);
    assert.equal(results.stats.verdict.result, o.attempted.rate >= 0.8 && results.stats.byGroup.every((g) => g.attempted.slots === 0 || g.attempted.rate >= 0.6) ? "PASS" : "FAIL");
    assert.equal(code, results.stats.verdict.pass ? 0 : 2);
    assert.match(report, /Capture success rate, three views/);
    assert.match(report, /ok-mc/);

    // The tenant saw real work, and only inside the practice agents.
    assert.equal(tenant.jobs.length, 5);
    for (const job of tenant.jobs) assert.deepEqual(job.site.stats.dangers, [], "no never-do control was touched");

    // The options reach the portal the way the Screenshot Center and the build would send them.
    const jobOf = async (id) => (await tenant.call("GET", `/api/capture/jobs/${byId[id].jobId}`)).body.job;
    const onBuild = await jobOf("on-build-mc");
    assert.equal(onBuild.scope.mode, "missing", "capture on build captures what is missing");
    assert.notEqual(onBuild.options.background, true, "and never hides the window");
    assert.equal(onBuild.options.mode, "autonomous");
    const hidden = await jobOf("hidden-mc");
    assert.equal(hidden.options.background, true, "Hide the browser window while capturing reached the job");
    assert.equal(hidden.scope.mode, "all");
    assert.equal((await jobOf("ok-mc")).options.agentSource, "created");
    assert.ok(byId["on-build-mc"].shots.every((s) => s.outcome === "success"), "the capture queued by the build ran to the end");

    // Privacy: nothing sensitive in the printed output, the log, the results, or the report, and no picture was copied.
    for (const text of [printed.join("\n"), fs.readFileSync(path.join(out, "run.log"), "utf8"), JSON.stringify(results), report]) {
      assert.deepEqual(findLeaks(text), []);
      assert.ok(!/127\.0\.0\.1:\d{4,5}/.test(text.replace(/port \d+/g, "")), "no address of the portal is saved");
      assert.ok(!/copilotstudio\.microsoft\.com|preview\.microsoft\.com/.test(text), "no address of a product page");
    }
    assert.deepEqual(fs.readdirSync(out).sort(), ["report.md", "results.json", "run.log"]);
    assert.ok(printed.some((l) => /Practice agents created/.test(l)), "the practice agents are printed at the end");
    assert.ok(printed.some((l) => /Copilot shots - /.test(l)));
  } finally {
    await tenant.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a dry run through the command line builds the labs and reads their plans without queuing a capture", { skip, timeout: 180_000 }, async () => {
  const dir = tempDir("matrix-dry-");
  const out = path.join(dir, "out");
  const tenant = await startOfflineTenant({ behavior, companion: false, consent: null });
  const printed = [];
  try {
    const code = await main(["--portal", tenant.base, "--plan", "quick", "--only", "cs-std-100-suggested,agent-builder-100-suggested,foundry-100-suggested", "--dry", "--out", out], { env: {}, print: (l) => printed.push(l) });
    assert.equal(code, 0, printed.join("\n"));
    const results = JSON.parse(fs.readFileSync(path.join(out, "results.json"), "utf8"));
    assert.deepEqual(results.combinations.map((c) => c.status), ["dry", "dry", "dry"]);
    assert.equal(tenant.jobs.length, 0, "nothing was queued and no companion ran");
    const jobs = (await tenant.call("GET", "/api/capture/jobs")).body.jobs;
    assert.equal(jobs.length, 0, "the portal has no capture job");
    const std = results.combinations[0];
    assert.ok(std.planned.total >= 10 && std.planned.automatic >= 5 && std.planned.needYou >= 1, JSON.stringify(std.planned));
    assert.ok(std.planned.reasons.every((r) => /^[a-z-]+$/.test(r.reason)), "reasons are codes from the plan's list");
    assert.equal(results.stats.verdict.result, "NOT MEASURED");
    const labs = (await tenant.call("GET", "/api/lab-builder/generated")).body.labs;
    assert.equal(labs.length, 3);
    assert.ok(labs.every((l) => l.title.startsWith("Matrix test - ")), "the labs carry the label, so the owner can find them");
  } finally {
    await tenant.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Ctrl+C in the middle of a real capture cancels the job at the portal, the companion stops after its current slot, and the partial results are saved", { skip, timeout: 300_000 }, async () => {
  const dir = tempDir("matrix-cancel-");
  const controller = new AbortController();
  const tenant = await startOfflineTenant({ behavior });
  try {
    const plan = loadPlan(writePlan(dir, PLAN.combinations.slice(0, 2)));
    const store = createResultsStore(path.join(dir, "out"));
    const client = createPortalClient({ base: tenant.base });
    // Stop as soon as the companion has finished one slot.
    const watcher = (async () => {
      for (let i = 0; i < 600; i += 1) {
        const job = tenant.jobs[0];
        if (job) {
          const list = (await tenant.call("GET", "/api/capture/jobs?limit=1")).body.jobs;
          if (list[0] && list[0].progress.captured + list[0].progress.needsReview >= 1) return controller.abort();
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    const results = await runMatrix({ client, plan, combos: plan.combinations, store, label: "Matrix test", signal: controller.signal, pollMs: 500, cancelWaitMs: 60_000 });
    await watcher;
    assert.equal(results.stoppedBy, "interrupted");
    assert.equal(results.complete, false);
    assert.equal(results.combinations[0].status, "cancelled");
    assert.equal(results.combinations[1].status, "not-run");
    const job = (await tenant.call("GET", `/api/capture/jobs/${results.combinations[0].jobId}`)).body.job;
    assert.equal(job.status, "cancelled", "the portal says the job was canceled");
    assert.ok(results.combinations[0].shots.some((s) => s.outcome === "success"), "the slot that finished before the stop is kept");
    assert.ok(results.combinations[0].shots.some((s) => s.outcome === "interrupted"), "the slots that did not run are interrupted, not failed");
    assert.equal(tenant.jobs.length, 1, "no second capture was started");
    assert.ok(fs.existsSync(store.reportPath));
  } finally {
    await tenant.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a companion that is connected but never takes the job, and one that takes it and goes silent, are both reported and canceled", { skip, timeout: 120_000 }, async () => {
  const dir = tempDir("matrix-stuck-");
  const onePlan = loadPlan(writePlan(dir, PLAN.combinations.slice(0, 1)));
  try {
    for (const [mode, options, expected] of [["never claims", { claimTimeoutMs: 4000 }, "not-claimed"], ["goes silent", { stallMs: 4000 }, "stalled"]]) {
      const tenant = await startOfflineTenant({ behavior: () => ({ hang: true }) });
      try {
        if (mode === "never claims") tenant.pauseClaiming();
        const store = createResultsStore(path.join(dir, expected));
        const results = await runMatrix({ client: createPortalClient({ base: tenant.base }), plan: onePlan, combos: onePlan.combinations, store, label: "Matrix test", pollMs: 500, cancelWaitMs: 5000, ...options });
        assert.equal(results.combinations[0].status, expected, mode);
        assert.equal(results.stats.verdict.result, "FAIL");
        const job = (await tenant.call("GET", `/api/capture/jobs/${results.combinations[0].jobId}`)).body.job;
        assert.ok(["cancelled", "queued", "claimed", "running"].includes(job.status));
        assert.ok(job.cancelRequested === true || job.status === "cancelled", `${mode}: the portal was asked to cancel the job`);
      } finally {
        await tenant.stop();
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
