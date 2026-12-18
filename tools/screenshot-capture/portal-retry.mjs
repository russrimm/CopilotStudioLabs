// Calls to the portal that must survive the portal being restarted (a deploy, a crash, a lost connection) in the middle of a job.
//
// A job that is running has already opened a browser, taken pictures, and perhaps built a practice agent. One report that cannot reach the
// portal for a minute must not end it: the call is tried again, with growing pauses, for as long as the job is still wanted, and the person
// is told once that the portal is not answering and once that it is back. Only a pairing the portal rejects ("auth") or a request it refuses
// ("client") ends a call at once, because trying again cannot change those.
//
// Pure: the pause and the log are passed in, so a test runs it without waiting.

/** Pauses, in milliseconds, between tries: short at first (a blip), then up to a minute (a restart). */
export const PORTAL_RETRY_SCHEDULE = Object.freeze([1000, 2000, 5000, 10_000, 20_000, 30_000, 60_000]);
/** The longest a single call is retried: long enough for a deploy, short enough that a portal that is gone does not hold the computer forever. */
export const PORTAL_RETRY_BUDGET_MS = 15 * 60 * 1000;

const RETRYABLE = new Set(["unreachable", "server", "rate-limited"]);

/** Whether trying the same call again can help. */
export function isRetryablePortalError(err) {
  return Boolean(err) && err.name === "PortalError" && RETRYABLE.has(err.kind);
}

/** The longest a `server` error (a 5xx) is retried: a restart shows as a refused connection or a short 502 or 503, while a 5xx that stays is a fault trying again will not clear. */
export const PORTAL_SERVER_ERROR_BUDGET_MS = 5 * 60 * 1000;

/**
 * Run `call`, trying again while the portal is down.
 * @param {() => Promise<any>} call
 * @param {{what?: string, sleepFn?: (ms: number) => Promise<void>, log?: (line: string) => void, shouldStop?: () => boolean, budgetMs?: number, schedule?: number[], onRestored?: () => void, state?: {down: boolean, exhausted?: boolean}}} [options]
 *   `state` is shared by the calls of one job so the person reads one "not answering" line and one "back" line, not one per call. It also remembers that a call ran out of its budget
 *   (`exhausted`): the portal is then treated as gone, and every later call is tried once and no more, so a job does not wait 15 minutes again for each picture left.
 */
export async function retryPortal(call, { what = "the portal", sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = () => {}, shouldStop = () => false, budgetMs = PORTAL_RETRY_BUDGET_MS, schedule = PORTAL_RETRY_SCHEDULE, state = { down: false } } = {}) {
  let waited = 0;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const result = await call();
      if (state.down || state.exhausted) {
        state.down = false;
        state.exhausted = false;
        log("  The portal is answering again. Going on.");
      }
      return result;
    } catch (err) {
      if (!isRetryablePortalError(err) || shouldStop() || state.exhausted) throw err;
      const pause = err.kind === "rate-limited" && err.retryAfterSec ? Math.min(Math.max(1000, err.retryAfterSec * 1000), 60_000) : schedule[Math.min(attempt, schedule.length - 1)];
      const budget = err.kind === "server" ? Math.min(budgetMs, PORTAL_SERVER_ERROR_BUDGET_MS) : budgetMs;
      if (waited + pause > budget) {
        state.exhausted = true;
        throw err;
      }
      if (!state.down) {
        state.down = true;
        log(`  The portal is not answering (${err.kind === "rate-limited" ? "it asked for a pause" : "it may be restarting"}). The capture keeps going; I will keep trying for ${what} and nothing is lost.`);
      }
      await sleepFn(pause);
      waited += pause;
    }
  }
}
