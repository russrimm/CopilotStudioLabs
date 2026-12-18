// Calls to the portal that survive a restart (portal-retry.mjs), and a running job that survives one (companion 1.8.14).
import test from "node:test";
import assert from "node:assert/strict";

import { PORTAL_RETRY_BUDGET_MS, isRetryablePortalError, retryPortal } from "../portal-retry.mjs";

class PortalError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = "PortalError";
    this.kind = kind;
    Object.assign(this, extra);
  }
}

const fakeClock = () => {
  const pauses = [];
  return { pauses, sleepFn: async (ms) => void pauses.push(ms) };
};

test("a call that fails while the portal restarts is tried again and succeeds, and the person reads one line when it went down and one when it was back", async () => {
  const { pauses, sleepFn } = fakeClock();
  const lines = [];
  let calls = 0;
  const result = await retryPortal(
    async () => {
      calls += 1;
      if (calls <= 3) throw new PortalError("unreachable", "Cannot reach the portal (ECONNREFUSED)");
      return { ok: true };
    },
    { sleepFn, log: (line) => lines.push(line), what: "a status update" },
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(calls, 4);
  assert.deepEqual(pauses, [1000, 2000, 5000], "the pauses grow");
  assert.equal(lines.filter((l) => /not answering/.test(l)).length, 1);
  assert.equal(lines.filter((l) => /answering again/.test(l)).length, 1);
});

test("a server error and a rate limit are waited out; a refused pairing and a refused request are not", async () => {
  for (const kind of ["server", "rate-limited"]) {
    const { sleepFn } = fakeClock();
    let calls = 0;
    await retryPortal(async () => { calls += 1; if (calls === 1) throw new PortalError(kind, "x", { retryAfterSec: 2 }); return 1; }, { sleepFn });
    assert.equal(calls, 2, kind);
  }
  for (const kind of ["auth", "client", "pair"]) {
    const { pauses, sleepFn } = fakeClock();
    let calls = 0;
    await assert.rejects(() => retryPortal(async () => { calls += 1; throw new PortalError(kind, "no"); }, { sleepFn }), (err) => err.kind === kind);
    assert.equal(calls, 1, `${kind} is not tried again`);
    assert.deepEqual(pauses, []);
  }
  assert.equal(isRetryablePortalError(new Error("plain")), false);
});

test("a portal that never comes back ends the call after the budget, and a job that was canceled stops waiting at once", async () => {
  const { pauses, sleepFn } = fakeClock();
  await assert.rejects(() => retryPortal(async () => { throw new PortalError("unreachable", "down"); }, { sleepFn, budgetMs: 10_000 }), (err) => err.kind === "unreachable");
  assert.ok(pauses.reduce((a, b) => a + b, 0) <= 10_000, "the waits stay inside the budget");
  assert.ok(PORTAL_RETRY_BUDGET_MS >= 10 * 60 * 1000, "the default budget covers a deploy");
  let stop = false;
  let calls = 0;
  await assert.rejects(() => retryPortal(async () => { calls += 1; stop = true; throw new PortalError("unreachable", "down"); }, { sleepFn: async () => {}, shouldStop: () => stop }));
  assert.equal(calls, 1);
});

test("once a call has run out of its budget the portal counts as gone: later calls are tried once, and the first answer ends it", async () => {
  const { pauses, sleepFn } = fakeClock();
  const state = { down: false };
  const gone = () => { throw new PortalError("unreachable", "Cannot reach the portal"); };
  await assert.rejects(retryPortal(gone, { sleepFn, budgetMs: 30, schedule: [10], state }), /Cannot reach/);
  assert.equal(state.exhausted, true);
  const before = pauses.length;
  await assert.rejects(retryPortal(gone, { sleepFn, budgetMs: 30, schedule: [10], state }), /Cannot reach/);
  assert.equal(pauses.length, before, "the second call did not wait");
  const lines = [];
  assert.deepEqual(await retryPortal(async () => ({ ok: true }), { sleepFn, state, log: (l) => lines.push(l) }), { ok: true });
  assert.equal(state.exhausted, false);
  assert.match(lines.join("\n"), /answering again/);
});

test("a server error that stays is given up on after five minutes, not fifteen", async () => {
  const { pauses, sleepFn } = fakeClock();
  await assert.rejects(retryPortal(async () => { throw new PortalError("server", "HTTP 500"); }, { sleepFn, schedule: [60_000] }), /HTTP 500/);
  assert.ok(pauses.reduce((a, b) => a + b, 0) <= 5 * 60_000);
  assert.ok(pauses.length >= 3, "it did try again for a while");
});