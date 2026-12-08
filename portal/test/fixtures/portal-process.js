/**
 * Starts the real portal server as a child process for the sign-in and access tests. Everything it touches is
 * throwaway: its own storage folder, LOCALAPPDATA and products file, a free port, no Key Vault, no link checks, no
 * capture start-up scan. Nothing here reads the computer's own portal data or contacts a tenant.
 *
 * `launchPortal(env)` waits until /healthz answers (or, with `{ expectExit: true }`, until the process stops) and
 * returns the address, the output so far and a `stop()`. Call `stopAll()` in an `after()` hook.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const PORTAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cleanups = [];

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

function throwaway(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * @param {Record<string, string>} env  added to (or replacing) the defaults: HOST=127.0.0.1, PORTAL_AUTH_DISABLED=true
 * @param {{expectExit?: boolean}} options  expectExit: the server is expected to refuse to start
 */
export async function launchPortal(env = {}, { expectExit = false } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = "";
  const baseEnv = { ...process.env };
  // A variable the surrounding shell set must never decide what a test sees.
  for (const name of Object.keys(baseEnv)) {
    if (/^(PORTAL_|ENABLE_|AZURE_|PP_|AI_|MAIL_|SMTP_|EMAIL_)/.test(name)) delete baseEnv[name];
  }
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...baseEnv,
      PORT: String(port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      PORTAL_STORAGE_ROOT: throwaway("portal-access-storage-"),
      LOCALAPPDATA: throwaway("portal-access-localappdata-"),
      LAB_BUILDER_USER_PRODUCTS: join(throwaway("portal-access-products-"), "user-products.json"),
      FEATURE_TOUR_SCREENSHOTS_DIR: "",
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LEARN: "off",
      LAB_BUILDER_LLM: "off",
      CAPTURE_STARTUP_SCAN: "off",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  // "close", not "exit": it comes after the output pipes are drained, so a server that refuses to start has said why by then.
  const exited = new Promise((done) => child.once("close", (code) => done(code)));
  const stop = () => {
    child.kill();
    return Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  };
  cleanups.push(stop);

  if (expectExit) {
    const code = await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error(`server kept running: ${output.slice(-400)}`)), 120000))]);
    return { code, output: () => output };
  }

  const deadline = Date.now() + 60000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${output.slice(-800)}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
  await new Promise((r) => setTimeout(r, 150));
  if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${output.slice(-800)}`);
  // The server's log goes through a pipe that can be read after a request's answer arrives, so a test that looks for a line
  // a request caused waits for it here instead of reading the output at once.
  const waitForOutput = async (pattern, ms = 10000) => {
    const deadline = Date.now() + ms;
    while (!pattern.test(output) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    return output;
  };
  return { base, port, output: () => output, waitForOutput, stop };
}

/**
 * A request with full control of the headers (fetch refuses some, such as Host). Resolves to
 * `{ status, headers, body, json }`.
 */
export function rawRequest(base, path, { method = "GET", headers = {}, body } = {}) {
  const url = new URL(path, base);
  // The path is sent exactly as given: a URL object would resolve ".." and "%2e%2e" before the server ever saw them.
  const target = path.startsWith("/") ? path : url.pathname + url.search;
  return new Promise((resolveRequest, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, path: target, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* not JSON */
        }
        resolveRequest({ status: res.statusCode, headers: res.headers, body: text, json });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

/** Stop every portal this file started and remove its throwaway folders. */
export async function stopAll() {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
}
