// A pretend tenant for the matrix runner: a real portal on a random port with a throwaway data folder, and a real Local Capture Companion
// (its own runJob, in this process) driving a headless Chromium against the repository's pretend Copilot Studio and SharePoint
// (tools/screenshot-capture/test/fixtures/fake-product-site.mjs). Nothing leaves this computer: the browser may only reach the pretend
// hosts. It never opens a visible window and never reads the real %LOCALAPPDATA% (the companion's data folder is a temp folder).
//
// The tenant behaves like a computer that keeps a companion running: it checks in, claims a queued job, runs it, and checks in again.
// A test says how each lab should behave (which pretend-site faults to turn on, or not to claim the job at all) with `behavior`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "..", "..", "..", "..");
const SC = path.join(REPO, "tools", "screenshot-capture");
const url = (...parts) => pathToFileURL(path.join(SC, ...parts)).href;

// Nothing here may touch the real user data: the companion and the portal get a throwaway LOCALAPPDATA. The browsers Playwright
// installed are found first, while LOCALAPPDATA still points at the real folder.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.LOCALAPPDATA) process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(process.env.LOCALAPPDATA, "ms-playwright");
if (process.env.LOCALAPPDATA) process.env.LOCALAPPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-localappdata-"));

const scenarios = await import(url("test", "fixtures", "capture-scenarios.mjs"));
const fake = await import(url("test", "fixtures", "fake-product-site.mjs"));
const companion = await import(url("companion.mjs"));
const labRunner = await import(url("lab-runner.mjs"));

export const { call } = scenarios;

/** Whether a headless browser is installed for these tests. */
export async function browserAvailable() {
  const found = await labRunner.detectBrowserAvailability();
  return found.available === true;
}

const RUN_DEFAULTS = { headless: true, waitForSignIn: true, signInWaitSec: 6, callouts: "none", localOptIn: true, writeGapMs: 0, effectMs: 1500, findMs: 3500, agentListMs: 4000, createMenuMs: 4000, readiness: { maxMs: 3000, answerMs: 20000 } };
const SITE_DEFAULTS = { harnessMode: true, defaultDelayMs: 40, chatDelayMs: 100, chatStreamMs: 100 };

/**
 * @param {object} [options]
 * @param {(job: {labId: string, jobId: string}) => {site?: object, run?: object, hang?: boolean}} [options.behavior] how the tenant treats each job
 * @param {"scratch"|"practice"|"read-only"|null} [options.consent] the consent the person gave (null: none)
 * @param {boolean} [options.companion] whether a companion is connected at all
 * @param {number} [options.rateMax] the portal's lab build limit per hour
 * @param {object} [options.portalEnv] more environment for the portal
 */
export async function startOfflineTenant({ behavior = () => ({}), consent = "scratch", companion: withCompanion = true, rateMax = 500, portalEnv = {} } = {}) {
  const playwright = await labRunner.loadPlaywrightModule(REPO);
  if (!playwright?.chromium) throw new Error("Playwright is not installed.");
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-tenant-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-home-"));
  const portal = await scenarios.startPortal({ repoDir: REPO, storageRoot, env: { LAB_BUILDER_RATE_MAX: String(rateMax), ...portalEnv } });
  const api = (method, route, json) => scenarios.call(portal.base, method, route, json);
  if (consent) {
    const saved = await api("PUT", "/api/capture/consent", { consented: true, level: consent });
    if (saved.status !== 200) throw new Error(`The pretend consent was not saved (${saved.status}).`);
  }

  const state = { stopped: false, behavior, jobs: [], claiming: true, wrapped: [], sites: [], current: null };
  let client = null;

  async function pair() {
    const code = (await api("POST", "/api/capture/pair")).body;
    const paired = await companion.createPortalClient({ portal: portal.base }).pair({ code: code.code, deviceName: "MATRIX-TEST-PC" });
    client = companion.createPortalClient({ portal: portal.base, token: paired.token });
  }

  async function runClaimed(claimed) {
    const labId = claimed.job?.target?.labId || "";
    const listed = (await api("GET", "/api/lab-builder/generated")).body;
    const title = String((listed?.labs || []).find((l) => l.labId === labId)?.title || "");
    const how = state.behavior({ labId, title, jobId: claimed.job.id }) || {};
    const site = how.siteInstance || fake.createFakeProductSite({ ...SITE_DEFAULTS, ...(how.site || {}) });
    const wrapped = fake.withFakeProductSite(playwright, site, {});
    state.sites.push(site);
    state.wrapped.push(wrapped);
    const record = { jobId: claimed.job.id, labId, title, site, startedAt: Date.now(), finishedAt: null };
    state.jobs.push(record);
    state.current = record;
    if (how.hang) {
      // A companion that took the job and then went silent: it never reports, so the portal sees a claimed job that does not move.
      await new Promise((resolve) => {
        const timer = setInterval(() => {
          if (state.stopped) {
            clearInterval(timer);
            resolve();
          }
        }, 100);
      });
      return;
    }
    try {
      await companion.runJob({ client, claimed, home, playwright: wrapped, options: { ...RUN_DEFAULTS, ...(how.run || {}) }, log: () => {}, heartbeatMs: 60_000 });
    } finally {
      record.finishedAt = Date.now();
      state.current = null;
      await Promise.all(wrapped.contexts.map((c) => c.close().catch(() => {})));
    }
  }

  async function loop() {
    while (!state.stopped) {
      try {
        if (!client) {
          await new Promise((r) => setTimeout(r, 100));
          continue;
        }
        await client.heartbeat({ busy: Boolean(state.current), signedInProducts: ["copilot-studio", "sharepoint-ai"] });
        if (state.claiming) {
          const claimed = await client.next();
          if (claimed) {
            await runClaimed(claimed);
            continue;
          }
        }
      } catch {
        // A pretend computer that loses the portal for a moment just tries again.
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  if (withCompanion) await pair();
  const loopDone = loop();

  return {
    base: portal.base,
    port: portal.port,
    storageRoot,
    home,
    call: api,
    state,
    jobs: state.jobs,
    /** Stop claiming jobs (the companion stays connected and keeps checking in). */
    pauseClaiming() {
      state.claiming = false;
    },
    resumeClaiming() {
      state.claiming = true;
    },
    /** The pretend sites that were used, in the order of the jobs. */
    sites: state.sites,
    async stop() {
      state.stopped = true;
      await loopDone.catch(() => {});
      portal.stop();
      await Promise.all(state.wrapped.flatMap((w) => w.contexts).map((c) => c.close().catch(() => {})));
      for (const dir of [storageRoot, home]) {
        try {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        } catch {
          // A browser can hold a file a moment longer on Windows; the folder is in the temp directory.
        }
      }
    },
  };
}
