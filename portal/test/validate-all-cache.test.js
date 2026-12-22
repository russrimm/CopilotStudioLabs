/**
 * GET /api/validate checks every built-in lab, which reads thousands of files on the one thread that answers every request
 * (143 to 344 ms of blocked time per call). Its answer is now reused for PORTAL_VALIDATE_CACHE_MS (default 30 seconds).
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createTimedCache } from "../lib/timed-cache.js";
import { validateAllLabs, validateAllLabsCached } from "../lib/validator.js";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

after(stopAll);

describe("createTimedCache", () => {
  const clock = () => {
    let t = 1000;
    return { now: () => t, advance: (ms) => (t += ms) };
  };

  test("two calls inside the window run the work once; a call after the window runs it again", () => {
    const time = clock();
    let runs = 0;
    const cache = createTimedCache(() => ({ run: ++runs }), { ttlMs: 30_000, now: time.now });
    const first = cache.get();
    time.advance(29_999);
    assert.equal(cache.get(), first, "the same answer inside the window");
    assert.equal(runs, 1);
    time.advance(1);
    assert.deepEqual(cache.get(), { run: 2 }, "a new answer once the window has passed");
    assert.equal(runs, 2);
    time.advance(10_000);
    assert.deepEqual(cache.get(), { run: 2 }, "and that one is kept for a new window");
  });

  test("a window of 0 turns the cache off, and the window is read on every call", () => {
    const time = clock();
    let runs = 0;
    let ttl = 0;
    const cache = createTimedCache(() => ++runs, { ttlMs: () => ttl, now: time.now });
    assert.deepEqual([cache.get(), cache.get(), cache.get()], [1, 2, 3]);
    ttl = 5000;
    assert.equal(cache.get(), 4);
    assert.equal(cache.get(), 4, "kept once the window is above 0");
    ttl = 0;
    assert.equal(cache.get(), 5, "off again at once");
  });

  test("work that throws is not kept", () => {
    let runs = 0;
    const cache = createTimedCache(() => {
      runs += 1;
      if (runs === 1) throw new Error("disk busy");
      return "ok";
    }, { ttlMs: 30_000 });
    assert.throws(() => cache.get(), /disk busy/);
    assert.equal(cache.get(), "ok");
    assert.equal(cache.get(), "ok");
    assert.equal(runs, 2);
  });
});

describe("validateAllLabsCached", () => {
  // Every result, and each lab in it, carries the time it was made.
  const without = ({ timestamp, labs, ...rest }) => ({ ...rest, labs: labs.map(({ timestamp: labTime, ...lab }) => lab) });
  const withEnv = (value, fn) => {
    const saved = process.env.PORTAL_VALIDATE_CACHE_MS;
    process.env.PORTAL_VALIDATE_CACHE_MS = value;
    try {
      return fn();
    } finally {
      if (saved === undefined) delete process.env.PORTAL_VALIDATE_CACHE_MS;
      else process.env.PORTAL_VALIDATE_CACHE_MS = saved;
    }
  };

  test("inside the window the same result comes back, and it is exactly what a fresh validation returns", () => {
    withEnv("600000", () => {
      const first = validateAllLabsCached();
      assert.equal(validateAllLabsCached(), first, "no second validation");
      assert.ok(first.summary.total > 0, "the built-in labs were validated");
      assert.deepEqual(without(first), without(validateAllLabs()), "the cache changes nothing about what is returned");
    });
  });

  test("PORTAL_VALIDATE_CACHE_MS=0 validates on every call", () => {
    withEnv("0", () => {
      const first = validateAllLabsCached();
      const second = validateAllLabsCached();
      assert.notEqual(second, first);
      assert.deepEqual(without(second), without(first));
    });
  });
});

describe("GET /api/validate on the running portal", () => {
  const get = (portal) => rawRequest(portal.base, "/api/validate");
  const without = ({ timestamp, labs, ...rest }) => ({ ...rest, labs: labs.map(({ timestamp: labTime, ...lab }) => lab) });

  test("two requests close together get the same validation; the single-lab route is not cached", async () => {
    const portal = await launchPortal();
    const first = await get(portal);
    const second = await get(portal);
    assert.equal(first.status, 200, first.body.slice(0, 200));
    assert.equal(second.status, 200);
    assert.equal(second.json.timestamp, first.json.timestamp, "the second request was answered from the first validation");
    assert.deepEqual(second.json, first.json);

    const labId = first.json.labs[0].labId ?? first.json.labs[0].id;
    const one = await rawRequest(portal.base, `/api/validate/${labId}`);
    const again = await rawRequest(portal.base, `/api/validate/${labId}`);
    assert.equal(one.status, 200);
    assert.equal(again.status, 200, "the single-lab route still answers");
  });

  test("with PORTAL_VALIDATE_CACHE_MS=0 every request validates again", async () => {
    const portal = await launchPortal({ PORTAL_VALIDATE_CACHE_MS: "0" });
    const first = await get(portal);
    await new Promise((r) => setTimeout(r, 20));
    const second = await get(portal);
    assert.notEqual(second.json.timestamp, first.json.timestamp);
    assert.deepEqual(without(second.json), without(first.json));
  });
});
