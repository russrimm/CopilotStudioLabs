// The matrix itself: for each combination, build the lab through the portal's own routes, queue the capture the way the Screenshot Center
// (or capture on build) would, wait for the paired companion to finish it, and record what happened to every slot.
//
// What this module never does: touch the tenant (the companion on the owner's computer is the only thing that does), delete anything,
// change the owner's consent or capture settings, copy a picture, or keep any text from a page.

import { CAUSES } from "../../screenshot-capture/causes.mjs";
import { judgeShot, reviewReasonsOf, titleOfCause } from "./classify.mjs";
import { generateRequest, jobRequest, needsOf, pickTopics, recommendRequests } from "./plan.mjs";
import { safeCode, safeFilename, safePracticeName, scrub } from "./redact.mjs";
import { fallbackKeyOf, reasonKeyOf, reviewKeyOf, stepIdOf } from "./reasons.mjs";
import { RESUME_DONE } from "./results-store.mjs";

const TERMINAL_JOB = new Set(["done", "failed", "cancelled"]);

export class PreflightError extends Error {
  constructor(message) {
    super(message);
    this.name = "PreflightError";
  }
}

const realSleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener?.("abort", done);
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener?.("abort", done, { once: true });
  });

const isoOf = (ms) => new Date(ms).toISOString();

/** How many seconds a slot took, from the start and finish times the portal recorded (null when either is missing). */
export function secondsOf(row) {
  const start = Date.parse(row?.startedAt || "");
  const end = Date.parse(row?.finishedAt || "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round(((end - start) / 1000) * 10) / 10 : null;
}

/** What the dry plan says about each slot: whether the computer takes it by itself, and the reason code when a person must. */
export function plannedMapOf(dryPlan) {
  const map = new Map();
  for (const item of dryPlan?.automatic || []) map.set(item.filename, { automatic: true, family: safeCode(item.family, null) });
  for (const item of dryPlan?.manual || []) map.set(item.filename, { automatic: false, reason: safeCode(item.reason, null) });
  return map;
}

/** The key of a picture that needs a person: its first picture check (a fixed code list), else what its notes say. */
function checkKeyOrNotes(row, notes) {
  const key = reviewKeyOf(reviewReasonsOf(row));
  return key === "none" ? reasonKeyOf(...notes) : key;
}

/** Every failure is named: a sentence on the list, else the step that failed, else the portal's cause code. Only a shot with none of the three stays "other". */
function reasonKeyFor(row, judged, notes, step) {
  if (judged.outcome === "success") return null;
  const key = judged.outcome === "review" || judged.cause === "person-checks" ? checkKeyOrNotes(row, notes) : reasonKeyOf(...notes);
  if (key !== "other" && key !== "none") return key;
  const fallback = fallbackKeyOf({ step, cause: judged.cause });
  return fallback === "other" ? key : fallback;
}

/** The result rows of one job: only slot ids, statuses, cause codes, fixed-vocabulary reasons, counts, and seconds. */
export function shotsFromJob(job, planned = new Map()) {
  return (Array.isArray(job?.shots) ? job.shots : []).map((row) => {
    const plan = planned.get(row.filename) || null;
    const judged = judgeShot(row, plan || {});
    const notes = [row.message, row.error, row.setup?.failedStep?.note];
    const step = judged.outcome === "success" ? null : stepIdOf(row);
    return {
      slot: safeFilename(row.filename),
      product: safeCode(row.product, "unknown"),
      harness: row.harness ? safeCode(row.harness, null) : null,
      status: safeCode(row.status, "unknown"),
      outcome: judged.outcome,
      class: judged.class,
      cause: judged.cause ? safeCode(judged.cause, "unknown") : null,
      reason: judged.cause ? titleOfCause(judged.cause) : null,
      reasonKey: reasonKeyFor(row, judged, notes, step),
      step,
      review: judged.outcome === "review" ? reviewReasonsOf(row) : [],
      attempted: judged.attempted,
      attempts: Number.isFinite(row.attempts) ? row.attempts : 0,
      seconds: secondsOf(row),
      planned: plan ? { automatic: plan.automatic, reason: plan.reason ?? null, family: plan.family ?? null } : null,
    };
  });
}

/**
 * A job whose every started slot ended on a sign-in page (or that stopped before any slot because the browser was not signed in) is a product that needs a one-time sign-in on the
 * computer that runs the companion. No recipe can fix a sign-in that expired, so the combination is reported as needs-sign-in, like one that is not started for lack of a saved
 * sign-in: its slots stay in views B and C, they leave view A, and a later --resume run tries it again. A job where only some slots hit a sign-in page is left alone: that is the
 * computer misjudging a page, which stays a failure.
 */
function signInCombination(entry, job) {
  const tried = entry.shots.filter((s) => s.attempted);
  const everySlot = tried.length > 0 && tried.every((s) => s.cause === "sign-in");
  const beforeAnySlot = tried.length === 0 && Boolean(job?.result?.needsSignIn);
  if (!everySlot && !beforeAnySlot) return false;
  for (const shot of tried) Object.assign(shot, { outcome: "configuration", class: "configuration", cause: "needs-sign-in", reason: titleOfCause("needs-sign-in") });
  entry.status = "needs-sign-in";
  entry.notes.push(`${everySlot ? `All ${tried.length} slot${tried.length === 1 ? "" : "s"} that started ended on a sign-in page` : "The job stopped before any slot because the browser was not signed in"}. Sign in once on the computer that runs the companion (start it with --setup-account, then use the product's page once), then run again with --resume. This is a saved sign-in that no longer works, so no recipe change can fix it; these slots are counted in views B and C and left out of view A.`);
  return true;
}

/** The practice agents a job reports it created (names only, and only names shaped like the companion's own). */
export function practiceAgentsOf(job) {
  const names = [];
  for (const item of job?.result?.created || []) {
    if (item?.kind !== "agent") continue;
    const name = safePracticeName(item.name);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function emptyCombination(combo) {
  return {
    id: combo.id,
    title: combo.title,
    status: "not-run",
    options: {
      products: combo.products,
      harness: combo.harness,
      level: combo.level,
      topics: combo.topics.pick,
      captureOnBuild: combo.captureOnBuild,
      hideBrowser: combo.hideBrowser,
      agentSource: combo.agentSource,
      scope: combo.scope,
      mode: combo.mode,
    },
    labId: null,
    jobId: null,
    topicCount: 0,
    startedAt: null,
    finishedAt: null,
    seconds: null,
    planned: null,
    practiceAgents: [],
    shots: [],
    notes: [],
  };
}

/**
 * Run a plan.
 * @param {object} opts
 * @param {object} opts.client the portal client
 * @param {object} opts.plan a normalized plan
 * @param {object[]} opts.combos the combinations to run
 * @param {object} opts.store the results store
 * @param {string} opts.label prefix of the labs the run builds
 * @param {object} [opts.tenant] what the owner supplied for their tenant (names and addresses, held in memory only)
 * @param {boolean} [opts.dry] build labs and read their dry plans, but queue no capture and need no companion
 * @param {boolean} [opts.planOnly] only read the portal's topic lists and print the selection; build nothing
 * @param {boolean} [opts.resume] skip combinations a previous run in this folder finished
 * @param {number|null} [opts.maxMinutes] stop cleanly after this long
 * @param {boolean} [opts.retakeFailed] queue each combination's failed slots once more and record whether they recover
 * @param {boolean} [opts.grounding] kept for old command lines: the portal always builds labs from Microsoft Learn
 * @param {AbortSignal} [opts.signal] aborts the run (Ctrl+C)
 * @param {(line: string) => void} [opts.log]
 * @param {{now: () => number, sleep: (ms: number, signal?: AbortSignal) => Promise<void>}} [opts.clock]
 */
export async function runMatrix(opts) {
  const {
    client, plan, combos, store, label, tenant = {}, dry = false, planOnly = false, resume = false, maxMinutes = null,
    retakeFailed = false, grounding = false, signal = null, log = () => {}, clock = { now: Date.now, sleep: realSleep },
    pollMs = 3000, claimTimeoutMs = 3 * 60_000, stallMs = 12 * 60_000, cancelWaitMs = 90_000, jobTimeoutMs = null, portalInfo = null, minStartMs = 90_000,
  } = opts;
  const now = clock.now;
  const sleep = clock.sleep;
  const startedMs = now();
  const deadline = maxMinutes ? startedMs + maxMinutes * 60_000 : Infinity;
  const say = (line) => {
    const text = scrub(line, 300);
    store.log(`${isoOf(now())} ${text}`);
    log(text);
  };

  const previous = resume ? store.load() : null;
  if (resume && !previous) say("No earlier results were found in this folder, so this is a fresh run.");
  const previousById = new Map((previous?.combinations || []).map((c) => [c.id, c]));

  const results = {
    schema: 1,
    tool: "capture-matrix",
    plan: { name: plan.name, title: plan.title },
    label,
    startedAt: previous?.startedAt || isoOf(startedMs),
    resumedAt: [...(previous?.resumedAt || []), ...(previous ? [isoOf(startedMs)] : [])],
    finishedAt: null,
    complete: false,
    stoppedBy: null,
    dry,
    planOnly,
    portal: portalInfo,
    companion: null,
    consent: null,
    settings: {
      ownAgent: Boolean(tenant.agentName || tenant.agentUrl),
      sharepointSite: Boolean(tenant.sharepointSiteUrl),
      foundryProject: Boolean(tenant.foundryUrl),
      powerPlatformEnvironment: Boolean(tenant.powerPlatformUrl),
      m365AdminCenter: Boolean(tenant.m365AdminUrl),
      agentBuilderName: Boolean(tenant.agentBuilderName),
      callerId: Boolean(client.hasClientId),
    },
    options: { only: combos.length === plan.combinations.length ? null : combos.map((c) => c.id), resume, maxMinutes, retakeFailed, grounding },
    combinations: combos.map((c) => (previousById.has(c.id) && RESUME_DONE.includes(previousById.get(c.id).status) ? previousById.get(c.id) : emptyCombination(c))),
    redactions: 0,
  };
  const slotOf = (id) => results.combinations.find((c) => c.id === id);
  const stopReason = () => (signal?.aborted ? "interrupted" : now() >= deadline ? "budget" : null);

  // ── Before anything is built: is the capture path ready? ──
  if (!dry && !planOnly) {
    const ready = await preflight(client, combos);
    results.companion = ready.companion;
    results.consent = ready.consent;
    for (const warning of ready.warnings) say(`Note: ${warning}`);
  } else if (!planOnly) {
    results.companion = { connected: false, version: null, signedInProducts: [] };
  }
  store.save(results);

  for (const combo of combos) {
    const entry = slotOf(combo.id);
    if (previousById.has(combo.id) && RESUME_DONE.includes(previousById.get(combo.id).status)) {
      say(`${combo.id}: already has a result from the earlier run (${entry.status}), skipping.`);
      continue;
    }
    const stop = stopReason();
    if (stop) {
      results.stoppedBy = results.stoppedBy || stop;
      entry.notes.push(stop === "budget" ? "Not started: the time budget ran out." : "Not started: the run was interrupted.");
      continue;
    }
    if (Number.isFinite(deadline) && deadline - now() < minStartMs) {
      results.stoppedBy = "budget";
      entry.notes.push("Not started: not enough of the time budget was left to start another combination.");
      continue;
    }
    say(`${combo.id}: starting (${combo.title}).`);
    entry.startedAt = isoOf(now());
    try {
      await runCombination({ combo, entry });
    } catch (err) {
      entry.status = "error";
      entry.notes.push(`The tool hit an unexpected error: ${scrub(err?.message, 160)}`);
      say(`${combo.id}: error: ${scrub(err?.message, 160)}`);
    }
    // A request that was cut short by Ctrl+C or the budget is a combination that did not run, not one that failed.
    if (stopReason() && !entry.jobId && ["build-failed", "not-queued", "error"].includes(entry.status)) {
      results.stoppedBy = results.stoppedBy || stopReason();
      entry.status = "not-run";
      entry.notes.push("The run was stopped before this combination got going.");
    }
    entry.finishedAt = isoOf(now());
    entry.seconds = Math.round((Date.parse(entry.finishedAt) - Date.parse(entry.startedAt)) / 1000);
    say(`${combo.id}: ${entry.status}${entry.shots.length ? `, ${entry.shots.filter((s) => s.outcome === "success").length} of ${entry.shots.length} slots captured` : ""}.`);
    store.save(results);
  }

  results.stoppedBy = results.stoppedBy || stopReason();
  results.complete = !results.stoppedBy && results.combinations.every((c) => c.status !== "not-run");
  results.finishedAt = isoOf(now());
  return store.save(results);

  // ── helpers that close over the run ──

  async function runCombination({ combo, entry }) {
    const need = needsOf(combo);
    if (!dry && !planOnly && need.ownAgent && !(tenant.agentName || tenant.agentUrl)) {
      entry.status = "skipped";
      entry.notes.push("Skipped: this combination uses your own existing agent, and no agent name or address was supplied (set CAPTURE_MATRIX_AGENT_NAME or CAPTURE_MATRIX_AGENT_URL).");
      return;
    }

    // A product with no saved sign-in on the companion's computer would make its job wait for a person at a browser window (up to ten minutes before the first shot), and then
    // fail, so the combination is not started: it needs a one-time sign-in first, and a later --resume run picks it up.
    // A product that is not on the reviewed list (a Learn-only product a person added, whose id starts with `custom-`) has no profile of its own: the capture plan names the profile its shots use, so the job itself says when a sign-in is missing.
    const unsigned = !dry && !planOnly && results.companion?.connected ? combo.products.filter((p) => !p.startsWith("custom-") && !results.companion.signedInProducts.includes(p)) : [];
    if (unsigned.length) {
      entry.status = "needs-sign-in";
      entry.notes.push(`Not started: the companion has no saved sign-in for ${unsigned.join(", ")}. Sign in once on the computer that runs the companion (start it with --setup-account, or capture one screenshot of that product by hand), then run again with --resume. Starting it now would hold the browser for up to ten minutes and end with every slot failing to sign in.`);
      return;
    }

    // 1. Which topics: the plan says how, the portal's own list says which.
    const answers = [];
    for (const request of recommendRequests(combo)) {
      const res = await client.recommend(request, { signal });
      if (res.status !== 200 || !res.body) {
        entry.status = "build-failed";
        entry.notes.push(`The portal could not list topics (HTTP ${res.status}${res.error ? `, ${res.error}` : ""}).`);
        return;
      }
      answers.push(res.body);
    }
    const picked = pickTopics(combo, answers);
    entry.topicCount = picked.ids.length;
    if (picked.unknown.length) entry.notes.push(`${picked.unknown.length} topic id${picked.unknown.length === 1 ? "" : "s"} in the plan ${picked.unknown.length === 1 ? "is" : "are"} not in the portal's list for this level, so ${picked.unknown.length === 1 ? "it was" : "they were"} left out.`);
    if (!picked.ids.length) {
      entry.status = "build-failed";
      entry.notes.push("No topics were selected, so no lab was built.");
      return;
    }
    if (planOnly) {
      entry.status = "dry";
      entry.notes.push(`Plan only: ${picked.ids.length} topics would be selected. Nothing was built.`);
      return;
    }

    // 2. Build the lab, the way the wizard's Build button does.
    const built = await build({ combo, entry, ids: picked.ids });
    if (!built) return;
    const labId = built.labId;
    entry.labId = safeCode(labId, null, 100);

    // 3. What would the computer do with it?
    const scope = combo.scope;
    const dryResponse = await client.dryPlan(labId, scope, { signal });
    const dryPlan = dryResponse.status === 200 ? dryResponse.body?.dryPlan : null;
    const planned = plannedMapOf(dryPlan);
    if (dryPlan) {
      entry.planned = {
        total: dryPlan.totals?.total ?? null,
        automatic: dryPlan.totals?.automatic ?? null,
        needYou: dryPlan.totals?.needYou ?? null,
        reasons: (dryPlan.reasons || []).map((r) => ({ reason: safeCode(r.reason, "unknown"), count: Number(r.count) || 0 })),
      };
    } else entry.notes.push("The dry plan could not be read.");
    if (dry) {
      entry.status = "dry";
      return;
    }

    // 4. Queue the capture: on build, the portal already did; otherwise the Screenshot Center's request.
    let jobId = null;
    if (combo.captureOnBuild) {
      if (built.captureQueued && built.captureJobId) jobId = built.captureJobId;
      else {
        const reason = safeCode(built.captureReason, "not-queued");
        if (reason === "nothing-to-capture") {
          entry.status = "nothing-to-capture";
          entry.notes.push("Capture on build found nothing missing: every slot already has a picture.");
          return;
        }
        entry.notes.push(`Capture on build queued nothing (reason: ${reason}).`);
        if (reason === "needs-address") return markNeedsAddress(entry, dryPlan, combo);
        entry.status = "not-queued";
        return;
      }
    } else {
      const queued = await client.createJob(jobRequest(combo, { labId, tenant }), { signal });
      const body = queued.body || {};
      if (queued.status === 409) {
        entry.status = "not-queued";
        entry.notes.push(`The portal said another capture of this lab is running (${safeCode(body.code, "busy")}).`);
        return;
      }
      if (queued.status >= 400 || !queued.body) {
        entry.status = "not-queued";
        entry.notes.push(`The portal refused the capture (HTTP ${queued.status}${queued.error ? `, ${queued.error}` : ""}).`);
        return;
      }
      if (body.needsConsent || body.needsNewerCompanion) {
        entry.status = "not-queued";
        entry.notes.push(body.needsConsent ? "Automatic capture is not allowed yet in the Screenshot Center." : "The connected companion is too old for this capture.");
        return;
      }
      if (body.nothingToCapture) {
        entry.status = "nothing-to-capture";
        entry.notes.push("The portal said there is nothing to capture: every slot already has a picture.");
        return;
      }
      if (body.needsAddress) return markNeedsAddress(entry, dryPlan, combo);
      if (!body.job?.id) {
        entry.status = "not-queued";
        entry.notes.push("The portal queued no job.");
        return;
      }
      jobId = body.job.id;
      if (body.downgraded) entry.notes.push("The portal downgraded the capture mode because the companion is too old.");
    }
    entry.jobId = safeCode(jobId, null, 40);

    // 5. Wait for the companion to finish it.
    const slots = planned.size || entry.planned?.total || 10;
    const outcome = await waitForJob({ jobId, entry, timeoutMs: jobTimeoutMs ?? Math.min(60, 12 + 2.5 * (entry.planned?.automatic ?? slots)) * 60_000 });
    if (!outcome.job) {
      entry.status = outcome.status;
      return;
    }
    entry.shots = shotsFromJob(outcome.job, planned);
    entry.practiceAgents = practiceAgentsOf(outcome.job);
    entry.status = outcome.status;
    const needsSignIn = signInCombination(entry, outcome.job);
    if (!needsSignIn && outcome.job.status === "failed" && !entry.shots.some((s) => s.attempted)) {
      entry.status = entry.status === "finished" ? "job-failed" : entry.status;
      entry.notes.push("The job failed before any slot started.");
    }
    if (outcome.job.result?.needsSignIn && !needsSignIn) entry.notes.push("Slots ended because the browser was not signed in.");

    // 6. Optional second pass: the same failed slots, once more, to tell a timing problem from a deterministic one.
    if (retakeFailed && outcome.status === "finished" && !needsSignIn && !stopReason()) await secondPass({ combo, entry, labId, planned });
  }

  async function build({ combo, entry, ids }) {
    const body = generateRequest(combo, { ids, label, tenant, grounding });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await client.generate(body, { signal });
      if (res.status === 429) {
        const wait = Math.min(res.retryAfterSec ?? 60, 3700);
        if (now() + wait * 1000 > deadline) {
          entry.status = "build-failed";
          entry.notes.push(`The portal's build limit is reached and it asks for ${wait} seconds, which is more than the time budget allows. Raise LAB_BUILDER_RATE_MAX on the portal or run fewer combinations per hour.`);
          return null;
        }
        say(`${combo.id}: the portal's build limit was reached; waiting ${wait} seconds.`);
        const until = now() + wait * 1000;
        while (now() < until && !stopReason()) await sleep(Math.min(5000, until - now()), signal);
        if (stopReason()) {
          entry.status = "not-run";
          entry.notes.push("Stopped while waiting for the portal's build limit.");
          return null;
        }
        continue;
      }
      if (res.status !== 200 || !res.body) {
        entry.status = "build-failed";
        const unknown = Array.isArray(res.body?.unknownTopics) ? ` ${res.body.unknownTopics.length} topic(s) are no longer in the portal's list.` : "";
        entry.notes.push(`The portal refused to build the lab (HTTP ${res.status}${res.error ? `, ${res.error}` : ""}).${unknown}`);
        return null;
      }
      if (res.body.status !== "complete") {
        entry.status = "build-failed";
        entry.notes.push(`The build ended as "${safeCode(res.body.status, "unknown")}" and not as complete (it may need a decision the tool does not make).`);
        return null;
      }
      return res.body;
    }
    entry.status = "build-failed";
    entry.notes.push("The portal kept asking the tool to wait, so the lab was not built.");
    return null;
  }

  /** Every slot waits for an address. Nothing was queued; the slots the dry plan calls automatic are counted as held back for a setting. */
  function markNeedsAddress(entry, dryPlan, combo) {
    entry.status = "needs-address";
    entry.notes.push("Every slot is waiting for an address or the agent in Capture settings. Nothing was queued.");
    entry.shots = (dryPlan?.automatic || []).map((item) => ({
      slot: safeFilename(item.filename),
      product: safeCode(combo.products[0], "unknown"),
      harness: item.harness ? safeCode(item.harness, null) : null,
      status: "skipped",
      outcome: "configuration",
      class: "configuration",
      cause: "no-address",
      reason: CAUSES["no-address"].title,
      reasonKey: null,
      step: null,
      review: [],
      attempted: false,
      attempts: 0,
      seconds: null,
      planned: { automatic: true, reason: null, family: safeCode(item.family, null) },
    }));
  }

  /**
   * Poll a job until it ends. The run's stop signal, the time budget, a job nobody claims, a job that stops moving, and a job that takes too
   * long each cancel it (the companion stops after the current shot) and wait a short while for it to end.
   * @returns {Promise<{job: object|null, status: string}>}
   */
  async function waitForJob({ jobId, entry, timeoutMs }) {
    const began = now();
    let lastSignature = "";
    let lastChange = began;
    let failures = 0;
    let last = null;
    for (;;) {
      const stop = stopReason();
      if (stop) {
        const job = await cancelAndDrain(jobId);
        entry.notes.push(stop === "budget" ? "Stopped when the time budget ran out; the job was canceled after its current slot." : "Interrupted; the job was canceled after its current slot.");
        results.stoppedBy = results.stoppedBy || stop;
        return { job: job || last, status: "cancelled" };
      }
      const res = await client.getJob(jobId, { signal });
      if (res.status === 200 && res.body?.job) {
        failures = 0;
        last = res.body.job;
        if (TERMINAL_JOB.has(last.status)) return { job: last, status: last.status === "cancelled" ? "cancelled" : "finished" };
        const signature = `${last.status}|${last.progress?.done}|${last.progress?.running}|${last.claim?.lastActivityAt || ""}|${(last.events || []).length}`;
        if (signature !== lastSignature) {
          lastSignature = signature;
          lastChange = now();
        }
        if (last.status === "queued" && now() - began > claimTimeoutMs) {
          const job = await cancelAndDrain(jobId);
          entry.notes.push(`No companion picked the job up within ${Math.round(claimTimeoutMs / 60000)} minutes. Is the companion running and paired with the same caller id?`);
          return { job: job || last, status: "not-claimed" };
        }
        if (now() - lastChange > stallMs) {
          const job = await cancelAndDrain(jobId);
          entry.notes.push(`The job made no progress for ${Math.round(stallMs / 60000)} minutes and was canceled.`);
          return { job: job || last, status: "stalled" };
        }
        if (now() - began > timeoutMs) {
          const job = await cancelAndDrain(jobId);
          entry.notes.push(`The job took longer than ${Math.round(timeoutMs / 60000)} minutes and was canceled.`);
          return { job: job || last, status: "timed-out" };
        }
      } else {
        failures += 1;
        if (failures >= 5) {
          entry.notes.push("The portal stopped answering while the job ran.");
          return { job: last, status: "error" };
        }
      }
      await sleep(pollMs, signal);
    }
  }

  async function cancelAndDrain(jobId) {
    await client.cancelJob(jobId);
    const until = now() + cancelWaitMs;
    let job = null;
    while (now() < until) {
      const res = await client.getJob(jobId);
      if (res.status === 200 && res.body?.job) {
        job = res.body.job;
        if (TERMINAL_JOB.has(job.status)) return job;
      }
      await sleep(Math.min(2000, pollMs));
    }
    return job;
  }

  async function secondPass({ combo, entry, labId, planned }) {
    const failed = entry.shots.filter((s) => s.outcome === "fail" || s.outcome === "not-run").map((s) => s.slot).filter((name) => name !== "(unnamed slot)");
    if (!failed.length) return;
    say(`${combo.id}: queuing ${failed.length} failed slot${failed.length === 1 ? "" : "s"} once more.`);
    const queued = await client.createJob(jobRequest(combo, { labId, tenant, filenames: failed }), { signal });
    if (queued.status >= 400 || !queued.body?.job?.id) {
      entry.notes.push("The second pass could not be queued.");
      return;
    }
    const outcome = await waitForJob({ jobId: queued.body.job.id, entry, timeoutMs: Math.min(40, 8 + failed.length * 3) * 60_000 });
    const second = new Map(shotsFromJob(outcome.job, planned).map((s) => [s.slot, s]));
    for (const shot of entry.shots) {
      const again = second.get(shot.slot);
      if (again && failed.includes(shot.slot)) shot.second = { status: again.status, outcome: again.outcome, cause: again.cause };
    }
    entry.notes.push(`Second pass: ${failed.filter((n) => second.get(n)?.outcome === "success").length} of ${failed.length} failed slots were captured the second time.`);
  }
}

/** Is the capture path ready? The tool changes nothing here: it reads the portal's status and consent and says what is missing. */
export async function preflight(client, combos) {
  const health = await client.health();
  if (health.status !== 200) throw new PreflightError("The portal did not answer. Is it running at that address?");
  const status = await client.status();
  if (status.status !== 200 || !status.body) throw new PreflightError(`The portal's capture status could not be read (HTTP ${status.status}).`);
  const companion = status.body.companion || {};
  const device = (companion.devices || []).find((d) => d.connected) || (companion.devices || [])[0] || null;
  const info = {
    connected: companion.connected === true,
    version: device?.companionVersion ? scrub(device.companionVersion, 20) : null,
    signedInProducts: (Array.isArray(companion.signedInProducts) ? companion.signedInProducts : []).map((p) => safeCode(p, null)).filter(Boolean),
  };
  if (!info.connected) {
    throw new PreflightError(
      client.hasClientId
        ? "No Local Capture Companion is connected for this caller. Start the companion and check it shows Companion connected in the Screenshot Center."
        : "No Local Capture Companion is connected for this caller. If the companion was paired from your browser, it only takes captures from that browser: set CAPTURE_MATRIX_CLIENT_ID to the browser's private id (the labBuilder.clientId.v1 entry in the portal page's local storage). Never paste that id into a chat or a file.",
    );
  }
  const consentRes = await client.consent();
  const level = consentRes.body?.consented ? safeCode(consentRes.body.level, "unknown") : null;
  const warnings = [];
  const needsAutomatic = combos.some((c) => c.mode === "autonomous");
  if (needsAutomatic && !level) throw new PreflightError("Automatic capture is not allowed yet. Allow it once in the Screenshot Center (this tool never changes consent), then run again.");
  const needsCreated = combos.some((c) => c.mode === "autonomous" && c.agentSource === "created");
  if (needsCreated && level !== "scratch") warnings.push(`Consent is "${level}", not "scratch", so the computer cannot build a practice agent; slots that show an agent will wait for an agent address.`);
  return { companion: info, consent: { level }, warnings };
}
