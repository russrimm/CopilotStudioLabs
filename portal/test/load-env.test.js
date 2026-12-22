/**
 * The portal reads portal/.env with Node's own loader (lib/load-env.js, imported first by server.js) instead of the dotenv
 * package: a file in the folder the portal is started in is loaded, a missing file is fine, a variable the shell already set
 * wins over the file, and a file that cannot be read is an error, not silence.
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort } from "./fixtures/free-port.mjs";

const PORTAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOAD_ENV_URL = pathToFileURL(path.join(PORTAL_ROOT, "lib", "load-env.js")).href;
const cleanups = [];

after(() => {
  for (const clean of cleanups.reverse()) {
    try {
      clean();
    } catch {
      /* best effort */
    }
  }
});

function tempDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Import lib/load-env.js in a fresh process started in `cwd`, and print three variables. */
function loadIn(cwd, shell = {}) {
  const env = { ...process.env, FROM_FILE: undefined, FROM_BOTH: undefined, ...shell };
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(LOAD_ENV_URL)}); console.log(JSON.stringify([process.env.FROM_FILE ?? null, process.env.FROM_BOTH ?? null]));`],
    { cwd, env, encoding: "utf8" },
  );
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr };
}

describe("lib/load-env.js", () => {
  test("loads .env from the folder it is started in", () => {
    const dir = tempDir("load-env-file-");
    writeFileSync(path.join(dir, ".env"), "FROM_FILE=from the file\nFROM_BOTH=from the file\n");
    const run = loadIn(dir);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), ["from the file", "from the file"]);
  });

  test("a variable the shell already set wins over the file", () => {
    const dir = tempDir("load-env-shell-");
    writeFileSync(path.join(dir, ".env"), "FROM_FILE=from the file\nFROM_BOTH=from the file\n");
    const run = loadIn(dir, { FROM_BOTH: "from the shell" });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), ["from the file", "from the shell"]);
  });

  test("a missing .env is fine", () => {
    const run = loadIn(tempDir("load-env-missing-"));
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [null, null]);
  });

  test("a .env that cannot be read is an error, not silence", () => {
    const dir = tempDir("load-env-unreadable-");
    mkdirSync(path.join(dir, ".env"));
    const run = loadIn(dir);
    assert.notEqual(run.status, 0);
    assert.doesNotMatch(run.stderr, /ENOENT/);
  });
});

describe("server.js", () => {
  test("reads .env before it reads its own settings: the port comes from the file in the folder it is started in", async () => {
    const cwd = tempDir("load-env-server-cwd-");
    const root = tempDir("load-env-server-data-");
    const localAppData = path.join(root, "localappdata");
    mkdirSync(localAppData, { recursive: true });
    const port = await freePort();
    writeFileSync(path.join(cwd, ".env"), `PORT=${port}\n`);

    const env = {
      ...process.env,
      PORT: undefined,
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      AZURE_STORAGE_BLOB_ENDPOINT: "",
      LOCALAPPDATA: localAppData,
      PORTAL_STORAGE_ROOT: path.join(root, "storage"),
      PORTAL_DATA_DIR: path.join(root, "storage", "data"),
      LAB_BUILDER_OUTPUT_DIR: path.join(root, "storage", "generated-labs"),
      FEATURE_TOUR_SCREENSHOTS_DIR: path.join(root, "storage", "screenshots"),
      LAB_BUILDER_LINK_CHECK: "off",
      LAB_BUILDER_LEARN: "off",
      LAB_BUILDER_LLM: "off",
      CAPTURE_STARTUP_SCAN: "off",
    };
    const child = spawn(process.execPath, [path.join(PORTAL_ROOT, "server.js")], { cwd, env, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (c) => (stderr = (stderr + c).slice(-1500)));
    cleanups.push(() => child.kill());

    const deadline = Date.now() + 90000;
    for (;;) {
      if (child.exitCode !== null) assert.fail(`the portal exited early (${child.exitCode}): ${stderr}`);
      try {
        if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) assert.fail(`the portal did not listen on the port from .env (${port}): ${stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });
});
