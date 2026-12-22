/**
 * Keeps one computed value for a while, so a request that is asked often does not repeat slow synchronous work.
 *
 * `ttlMs` is a number or a function returning one (read on every call, so an environment setting can change it). A value of
 * 0 or less turns the cache off: every call computes. A value that throws is not kept. `now` is the clock, replaceable in a test.
 */
export function createTimedCache(compute, { ttlMs, now = Date.now } = {}) {
  let value;
  let storedAt = 0;
  let stored = false;
  return {
    get() {
      const ttl = typeof ttlMs === "function" ? ttlMs() : ttlMs;
      if (ttl > 0 && stored && now() - storedAt < ttl) return value;
      const fresh = compute();
      stored = ttl > 0;
      value = stored ? fresh : undefined;
      storedAt = stored ? now() : 0;
      return fresh;
    },
  };
}
