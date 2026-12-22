/**
 * Runs the `az` CLI without blocking the portal.
 *
 * The portal is one Node process, so a synchronous child process (execFileSync) stops everything while it runs: no page,
 * no /healthz, no progress poll. `az deployment sub create` can take minutes. This runs the same command with the async
 * execFile, so the event loop keeps answering other requests while `az` works.
 *
 * Arguments are passed as an array, never as a shell string, so an untrusted value cannot add commands or flags.
 *
 * Which program runs is read at call time:
 *   PORTAL_AZ_BIN       the program to run (default: `az`, or `az.cmd` on Windows)
 *   PORTAL_AZ_BIN_ARGS  optional JSON array of arguments placed before the `az` arguments (for a wrapper such as
 *                       `node fake-az.mjs`; the tests use it)
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_BIN = process.platform === "win32" ? "az.cmd" : "az";

function azCommand() {
  const bin = process.env.PORTAL_AZ_BIN || DEFAULT_BIN;
  const raw = process.env.PORTAL_AZ_BIN_ARGS;
  if (!raw) return { bin, leading: [] };
  let leading;
  try {
    leading = JSON.parse(raw);
  } catch {
    throw new Error("PORTAL_AZ_BIN_ARGS must be a JSON array of strings");
  }
  if (!Array.isArray(leading) || leading.some((item) => typeof item !== "string")) {
    throw new Error("PORTAL_AZ_BIN_ARGS must be a JSON array of strings");
  }
  return { bin, leading };
}

/**
 * @param {string[]} args  the arguments after `az`
 * @param {{timeout: number, maxBuffer: number, parseJson?: boolean}} options
 * @returns {Promise<string|object>} stdout, or the parsed JSON when parseJson is set. Rejects when `az` is missing, exits
 *   non-zero (err.stderr has its message), runs past the timeout (err.code "ETIMEDOUT"), or prints bad JSON.
 */
export async function runAz(args, { timeout, maxBuffer, parseJson = false }) {
  const { bin, leading } = azCommand();
  const pending = execFileAsync(bin, [...leading, ...args], {
    encoding: "utf-8",
    timeout,
    shell: false,
    windowsHide: true,
    maxBuffer,
  });
  // The old synchronous call gave the child no input; an open pipe could leave a prompting command waiting until the timeout.
  pending.child?.stdin?.end();

  let stdout;
  try {
    ({ stdout } = await pending);
  } catch (err) {
    // Node stops a child that runs too long with SIGTERM and no error code; the synchronous call named it ETIMEDOUT.
    if (err.killed && err.signal === "SIGTERM" && typeof err.code !== "string") {
      err.code = "ETIMEDOUT";
      err.message = `az did not finish within ${Math.round(timeout / 1000)} seconds`;
    }
    throw err;
  }
  return parseJson ? JSON.parse(stdout) : stdout;
}
