/**
 * Shared set-up for the headless browser tests that need a real page: a headless Chromium, a throwaway portal on a free
 * port with its own storage folder and its own LOCALAPPDATA, and one synthetic generated lab. Nothing here opens a visible
 * window, touches a real tenant, or reads the computer's own portal data.
 *
 * The tests skip themselves (each checks `ctx.browser`) when Playwright or a Chromium build is not installed
 * (tools/screenshot-capture: npm install).
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { generateLab } from "../../lib/lab-builder/generator.js";

const here = dirname(fileURLToPath(import.meta.url));
export const PORTAL_ROOT = resolve(here, "..", "..");
export const PLAYWRIGHT = resolve(PORTAL_ROOT, "..", "tools", "screenshot-capture", "node_modules", "playwright", "index.mjs");

/** A throwaway folder that is removed when the test file finishes. */
export function makeTmp(cleanups) {
  return (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
}

/** A headless Chromium, or the reason there is none. */
export async function launchChromium(cleanups) {
  if (!existsSync(PLAYWRIGHT)) return { skip: "Playwright is not installed (tools/screenshot-capture: npm install)." };
  const { chromium } = await import(pathToFileURL(PLAYWRIGHT).href);
  try {
    const browser = await chromium.launch({ headless: true });
    cleanups.push(() => browser.close());
    return { browser };
  } catch (err) {
    return { skip: `No headless Chromium is available: ${err.message.split("\n")[0]}` };
  }
}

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

/** One synthetic lab, built into a throwaway folder (no network, no AI). */
export async function buildSampleLab(generatedRoot) {
  mkdirSync(generatedRoot, { recursive: true });
  process.env.LAB_BUILDER_LINK_CHECK = "off";
  process.env.LAB_BUILDER_VENDOR_DOCS = "off";
  const built = await generateLab(
    {
      products: ["copilot-studio", "sharepoint-ai"],
      harness: "standard",
      features: ["create-agent", "knowledge-sharepoint", "connector-tools"],
      includeCore: false,
      industry: "manufacturing",
    },
    { outputRoot: generatedRoot, useLearnMcp: false, useLlm: false },
  );
  return built.labId;
}

/** The portal on a free port, using only throwaway storage. `env` adds or replaces environment variables. Stopped when the test file finishes. */
export async function startPortal({ storageRoot, tmp, cleanups, env: extraEnv = {} }) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = "";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: PORTAL_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      PORTAL_STORAGE_ROOT: storageRoot,
      FEATURE_TOUR_SCREENSHOTS_DIR: "",
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LLM: "off",
      CAPTURE_STARTUP_SCAN: "off",
      LOCALAPPDATA: tmp("headless-portal-localappdata-"),
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  cleanups.push(() => child.kill());
  const deadline = Date.now() + 40000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${output.slice(-800)}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) {
        // The answer must come from this server, not one that already held the port.
        await new Promise((r) => setTimeout(r, 200));
        if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode}): ${output.slice(-800)}`);
        return { base, port };
      }
    } catch (err) {
      if (/server exited early/.test(err.message)) throw err;
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** Run the cleanups in reverse order, ignoring failures. */
export async function runCleanups(cleanups) {
  for (const fn of cleanups.splice(0).reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
}
