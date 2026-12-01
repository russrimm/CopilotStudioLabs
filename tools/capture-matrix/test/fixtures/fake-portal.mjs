// An in-memory stand-in for the portal, with a virtual clock, so the runner's bookkeeping (the report math, resume, the time budget, Ctrl+C, a job nobody
// claims, a job that stalls, the build limit, privacy) is tested in milliseconds and the same every time. The browser-backed tests use the real portal.
//
// Every value here is made up: example.com addresses, made-up names, and random-looking identifiers that do not belong to anyone.

/** A clock that only moves when the code under test sleeps. */
export function createClock(start = Date.parse("2026-12-01T10:00:00.000Z")) {
  let time = start;
  return {
    now: () => time,
    advance(ms) {
      time += ms;
    },
    async sleep(ms, signal) {
      if (signal?.aborted) return;
      time += Math.max(0, ms);
      await Promise.resolve();
    },
  };
}

const iso = (ms) => new Date(ms).toISOString();

/** A job row in the shape `GET /api/capture/jobs/:id` returns. */
export function shotRow(filename, status, extra = {}) {
  return {
    filename,
    shotId: filename.replace(/\.png$/, ""),
    featureId: "demo-topic",
    product: "copilot-studio",
    harness: "standard",
    harnessLabel: "Standard (Classic) harness",
    status,
    attempts: status === "pending" ? 0 : 1,
    startedAt: "2026-12-01T10:00:00.000Z",
    finishedAt: "2026-12-01T10:00:05.000Z",
    message: null,
    error: null,
    verification: null,
    mode: "autonomous",
    cause: null,
    steps: [],
    setup: null,
    ...extra,
  };
}

/** A whole job. */
export function jobFrame(id, status, shots, extra = {}) {
  return {
    id,
    status,
    createdAt: "2026-12-01T10:00:00.000Z",
    progress: { total: shots.length, done: shots.filter((s) => !["pending", "running"].includes(s.status)).length, running: shots.filter((s) => s.status === "running").length },
    claim: status === "queued" ? null : { deviceId: "dev_demo", lastActivityAt: "2026-12-01T10:00:01.000Z" },
    events: [],
    shots,
    result: null,
    ...extra,
  };
}

/**
 * @param {object} script
 * @param {object} script.clock the virtual clock
 * @param {boolean} [script.companionConnected]
 * @param {string|null} [script.consentLevel]
 * @param {(request: object) => object} [script.recommend] answers a recommend request
 * @param {(combo: {title: string}) => {status: number, body: object}} [script.generate]
 * @param {(labId: string) => object} [script.dryPlan] the dry plan of a lab
 * @param {(labId: string, request: object) => {status: number, body: object}} [script.createJob]
 * @param {(jobId: string, call: number) => object} [script.job] the job snapshot for the nth read of it
 */
export function createFakePortal(script) {
  const { clock } = script;
  const calls = [];
  const labs = new Map();
  const jobs = new Map();
  const canceled = new Set();
  let labCounter = 0;
  let jobCounter = 0;
  const record = (name, detail) => calls.push({ name, detail, at: clock.now() });

  const defaultRecommend = (request) => ({
    recommendedIds: ["topic-a", "topic-b", "topic-c", "topic-d"],
    concepts: [{ id: "c1", topics: ["topic-a", "topic-b", "topic-c", "topic-d", "topic-e", "topic-f"].map((id) => ({ id, thirdPartyConnector: false, source: "catalog" })) }],
    answers: request,
  });

  const api = {
    calls,
    labs,
    jobs,
    canceled,
    hasClientId: false,
    portal: { origin: "http://127.0.0.1:3005", kind: "loopback", port: 3005 },
    async health() {
      return { status: 200, body: { ok: true } };
    },
    async status() {
      record("status");
      return {
        status: 200,
        body: { companion: { connected: script.companionConnected !== false, devices: [{ connected: script.companionConnected !== false, companionVersion: "1.8.6" }], signedInProducts: ["copilot-studio"] } },
      };
    },
    async consent() {
      return { status: 200, body: script.consentLevel === null ? { consented: false } : { consented: true, level: script.consentLevel || "scratch" } };
    },
    async recommend(request) {
      record("recommend", request);
      return { status: 200, body: (script.recommend || defaultRecommend)(request) };
    },
    async generate(body) {
      record("generate", { title: body.title, features: body.features, captureScreenshots: body.captureScreenshots });
      const custom = script.generate?.(body, calls.filter((c) => c.name === "generate").length);
      if (custom) return { retryAfterSec: null, ...custom };
      labCounter += 1;
      const labId = `matrix-lab-${labCounter}`;
      labs.set(labId, { labId, title: body.title });
      const onBuild = body.captureScreenshots === true;
      let captured = {};
      if (onBuild) {
        const queued = script.createJob?.(labId, { onBuild: true }) || { status: 201, body: { job: { id: `job_${String(++jobCounter).padStart(16, "0")}` } } };
        captured = queued.body?.job?.id ? { captureQueued: true, captureJobId: queued.body.job.id } : { captureQueued: false, captureReason: queued.body?.reason || "not-queued" };
        if (queued.body?.job?.id) jobs.set(queued.body.job.id, { labId, reads: 0 });
      }
      return { status: 200, body: { status: "complete", labId, title: body.title, ...captured } };
    },
    async dryPlan(labId, scope) {
      record("dry-plan", { labId, scope });
      const plan = script.dryPlan?.(labId) ?? { totals: { total: 4, automatic: 3, needYou: 1 }, automatic: [], manual: [], reasons: [] };
      return { status: 200, body: { dryPlan: plan } };
    },
    async createJob(body) {
      record("create-job", { labId: body.target?.labId, scope: body.scope, options: body.options, targets: body.targets ? Object.keys(body.targets) : [] });
      const custom = script.createJob?.(body.target.labId, body);
      if (custom) return { retryAfterSec: null, ...custom };
      const id = `job_${String(++jobCounter).padStart(16, "0")}`;
      jobs.set(id, { labId: body.target.labId, reads: 0, body });
      return { status: 201, body: { job: { id } } };
    },
    async getJob(jobId) {
      const entry = jobs.get(jobId);
      if (!entry) return { status: 404, body: { error: "Job not found." } };
      entry.reads += 1;
      if (canceled.has(jobId)) {
        const frame = script.job(jobId, entry.reads, { labId: entry.labId, canceled: true });
        return { status: 200, body: { job: { ...frame, status: "cancelled" } } };
      }
      return { status: 200, body: { job: script.job(jobId, entry.reads, { labId: entry.labId, canceled: false }) } };
    },
    async cancelJob(jobId) {
      record("cancel-job", { jobId });
      canceled.add(jobId);
      return { status: 200, body: { job: { id: jobId } } };
    },
    async listLabs() {
      return { status: 200, body: { labs: [...labs.values()] } };
    },
    async deleteLab(labId) {
      record("delete-lab", { labId });
      labs.delete(labId);
      return { status: 200, body: { deleted: true } };
    },
  };
  return api;
}
