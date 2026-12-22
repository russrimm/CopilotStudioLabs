/**
 * The real portal with many people at once: lab builds wait in a fair line instead of failing, the page can ask where it
 * stands, a person who leaves the line frees their place, and limits count each visitor separately even when the ingress
 * shows every visitor from one address. The portal runs in a child process with throwaway folders, sign-in off, no
 * language model, and no Learn (useLearnMcp is false), on a port the operating system picks.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./fixtures/free-port.mjs";

const PORTAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cleanups = [];
const ctx = {};

after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean();
    } catch {
      /* best effort */
    }
  }
});

// How long a real build takes depends on the computer, so a test must not guess it. The first portal below is started with
// LAB_BUILDER_TEST_HOLD_FILE (a hook in server.js that does nothing when the variable is not set): while that file exists, a
// build that has its turn waits before it starts. holdBuilds() creates the file, release() removes it, and the test looks at
// the build queue itself (build-queue/:ticket says running, queued or unknown) instead of sleeping and hoping.
function holdBuilds() {
  writeFileSync(ctx.holdFile, "held");
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      rmSync(ctx.holdFile, { force: true });
    },
  };
}

/** Poll until `check()` returns something truthy; say what was being waited for if it never happens. */
async function until(check, what, ms = 60000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Gave up waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function startPortal(env) {
  const root = mkdtempSync(path.join(tmpdir(), "lb-queue-server-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dirs = { storage: path.join(root, "storage"), localAppData: path.join(root, "localappdata") };
  mkdirSync(dirs.localAppData, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...process.env,
      LOCALAPPDATA: dirs.localAppData,
      PORT: String(port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      AZURE_STORAGE_BLOB_ENDPOINT: "",
      PORTAL_STORAGE_ROOT: dirs.storage,
      PORTAL_DATA_DIR: path.join(dirs.storage, "data"),
      LAB_BUILDER_OUTPUT_DIR: path.join(dirs.storage, "generated-labs"),
      FEATURE_TOUR_SCREENSHOTS_DIR: path.join(dirs.storage, "screenshots"),
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LAB_BUILDER_TOPICS_DISABLED: "1",
      LAB_BUILDER_TEST_HOLD_FILE: "",
      ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr = (stderr + c).slice(-1500)));
  cleanups.push(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`The portal exited early (${child.exitCode}): ${stderr}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`The portal did not start: ${stderr}`);
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return { base, child };
}

const BIG = { products: ["copilot-studio"], features: ["create-agent", "agent-instructions", "topics", "power-fx", "knowledge-sharepoint"], harness: "standard", includeCore: false, useLearnMcp: false, useLlm: false };
const id = (letter) => `${letter}`.repeat(22).slice(0, 22);

function person(base, clientId, address = "10.2.0.1") {
  const headers = (extra = {}) => ({ "Content-Type": "application/json", "X-Client-Id": clientId, "X-Forwarded-For": address, ...extra });
  return {
    generate: (body = BIG, { ticket, signal } = {}) => fetch(`${base}/api/lab-builder/generate`, { method: "POST", headers: headers(ticket ? { "X-Build-Ticket": ticket } : {}), body: JSON.stringify(body), signal }),
    queue: (ticket) => fetch(`${base}/api/lab-builder/build-queue/${ticket}`, { headers: headers() }).then((r) => r.json()),
  };
}

before(async () => {
  ctx.holdFile = path.join(mkdtempSync(path.join(tmpdir(), "lb-queue-hold-")), "hold");
  cleanups.push(() => rmSync(path.dirname(ctx.holdFile), { recursive: true, force: true }));
  ctx.one = await startPortal({ LAB_BUILDER_MAX_ACTIVE: "1", LAB_BUILDER_MAX_PER_PERSON: "2", LAB_BUILDER_MAX_WAITING: "50", LAB_BUILDER_QUEUE_WAIT_MS: "120000", LAB_BUILDER_TEST_HOLD_FILE: ctx.holdFile });
});

test("builds wait in a fair line instead of failing: the page sees its place, and everyone's lab is built in order", async () => {
  const { base } = ctx.one;
  const ann = person(base, id("a"), "10.2.0.1");
  const ben = person(base, id("b"), "10.2.0.2");
  const cy = person(base, id("c"), "10.2.0.3");
  const hold = holdBuilds();
  try {
    const first = ann.generate(BIG, { ticket: "ticket-ann-000001" });
    // Ann's build has the one place and is held there, so everyone after her has to wait.
    await until(async () => (await ann.queue("ticket-ann-000001")).state === "running", "Ann's build to start");
    const second = ben.generate(BIG, { ticket: "ticket-ben-000002" });
    const sawBen = await until(async () => {
      const s = await ben.queue("ticket-ben-000002");
      return s.state === "queued" && s;
    }, "Ben to be shown as waiting");
    const third = cy.generate(BIG, { ticket: "ticket-cy-0000003" });
    const sawCy = await until(async () => {
      const s = await cy.queue("ticket-cy-0000003");
      return s.state === "queued" && s;
    }, "Cy to be shown as waiting");
    assert.equal(sawBen.position, 1);
    assert.equal(sawBen.ahead, 0, "Ben is next in line");
    assert.equal(sawCy.position, 2);
    assert.equal(sawCy.running, 1);
    assert.equal((await ann.queue("ticket-ann-000001")).state, "running", "Ann is still building, holding her place");

    hold.release();
    const results = await Promise.all([first, second, third].map(async (p) => ({ status: (await p).status, body: await (await p).clone().json() })));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200], "nobody was turned away");
    assert.ok(results.every((r) => r.body.status === "complete"));
    assert.equal(new Set(results.map((r) => r.body.labId)).size, 3, "three distinct labs");
    const after = await ann.queue("ticket-cy-0000003");
    assert.ok(["finished", "unknown"].includes(after.state));
  } finally {
    hold.release();
  }
});

test("one person may hold two places; a third is refused at once with a plain message and a Retry-After", async () => {
  const { base } = ctx.one;
  const dan = person(base, id("d"), "10.2.0.4");
  const hold = holdBuilds();
  try {
    const slow = [dan.generate(BIG, { ticket: "ticket-dan-000001" }), dan.generate(BIG, { ticket: "ticket-dan-000002" })];
    // Both of Dan's builds are in the line (one building, held; one waiting) before the third one is asked for.
    await until(async () => (await Promise.all(["ticket-dan-000001", "ticket-dan-000002"].map((t) => dan.queue(t)))).every((s) => s.state === "running" || s.state === "queued"), "both of Dan's builds to be in the line");
    const refused = await dan.generate(BIG, { ticket: "ticket-dan-000003" });
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get("retry-after")) > 0);
    const body = await refused.json();
    assert.equal(body.code, "owner-limit");
    assert.match(body.error, /You already have 2 labs building or waiting/);
    hold.release();
    assert.deepEqual((await Promise.all(slow)).map((r) => r.status), [200, 200]);
  } finally {
    hold.release();
  }
});

test("a person who leaves the line frees their place and the next build starts", async () => {
  const { base } = ctx.one;
  const eve = person(base, id("e"), "10.2.0.5");
  const fay = person(base, id("f"), "10.2.0.6");
  const gus = person(base, id("g"), "10.2.0.7");
  const hold = holdBuilds();
  try {
    const running = eve.generate(BIG, { ticket: "ticket-eve-000001" });
    await until(async () => (await eve.queue("ticket-eve-000001")).state === "running", "Eve's build to start");
    const controller = new AbortController();
    const leaver = fay.generate(BIG, { ticket: "ticket-fay-000001", signal: controller.signal }).catch((err) => err);
    await until(async () => (await fay.queue("ticket-fay-000001")).state === "queued", "Fay to be waiting");
    const staying = gus.generate(BIG, { ticket: "ticket-gus-000001" });
    const before = await until(async () => {
      const s = await gus.queue("ticket-gus-000001");
      return s.state === "queued" && s;
    }, "Gus to be waiting");
    assert.equal(before.position, 2, "Gus is behind Fay");
    controller.abort();
    const gone = await leaver;
    assert.equal(gone.name, "AbortError");
    const moved = await until(async () => {
      const s = await gus.queue("ticket-gus-000001");
      return s.state === "queued" && s.position === 1 && s;
    }, "Gus to move up when Fay left");
    assert.equal(moved.ahead, 0);
    hold.release();
    assert.equal((await running).status, 200);
    assert.equal((await staying).status, 200);
  } finally {
    hold.release();
  }
});

test("limits count each visitor separately even when the ingress shows everyone from one address", async () => {
  const limited = await startPortal({ LAB_BUILDER_RATE_MAX: "2", LAB_BUILDER_RATE_ADDRESS_MULTIPLIER: "3" });
  const office = "203.0.113.77";
  const attempt = (who) => who.generate({ ...BIG, replaceLabId: "no-such-lab" }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const ann = person(limited.base, id("h"), office);
  const ben = person(limited.base, id("i"), office);
  const cy = person(limited.base, id("j"), office);

  // The cheap way to spend rate-limit hits: a request that is refused for a lab that does not exist, after the limit check.
  assert.equal((await attempt(ann)).status, 400);
  assert.equal((await attempt(ann)).status, 400);
  const third = await attempt(ann);
  assert.equal(third.status, 429, "Ann is over her own limit of 2");
  assert.match(third.body.error, /Lab generation rate limit exceeded/);
  assert.equal((await attempt(ben)).status, 400, "Ben, from the same address, still has his own");
  assert.equal((await attempt(ben)).status, 400);
  // 2 + 2 = 4 of the address's 6 hits used (limit 2 x multiplier 3): two more people fit, then the address is full.
  assert.equal((await attempt(cy)).status, 400);
  assert.equal((await attempt(cy)).status, 400);
  const flood = person(limited.base, id("k"), office);
  assert.equal((await attempt(flood)).status, 429, "a new id from the same address cannot flood past the address cap");
  assert.equal((await attempt(person(limited.base, id("l"), "203.0.113.78"))).status, 400, "another address is unaffected");
});

test("the connection limits are set on purpose, and a stop signal ends the portal cleanly", async () => {
  const { base, child } = ctx.one;
  const res = await fetch(`${base}/healthz`, { headers: { "X-Forwarded-For": "10.2.0.9" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("keep-alive"), "timeout=65", "keep-alive outlasts the ingress's idle timer");
  if (process.platform !== "win32") {
    child.kill("SIGTERM");
    const code = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(code, 0);
  }
});
