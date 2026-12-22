/**
 * The Azure deploy and Key Vault tools run the `az` CLI. The portal is one Node process, so a blocking call stopped
 * everything while `az deployment sub create` ran (up to five minutes): no pages, no /healthz, no progress poll.
 *
 * Every test here uses a stand-in `az` (fixtures/fake-az.mjs, chosen with PORTAL_AZ_BIN and PORTAL_AZ_BIN_ARGS), so nothing
 * reaches Azure.
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

const FAKE_AZ = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-az.mjs");
const FAKE_ENV = { PORTAL_AZ_BIN: process.execPath, PORTAL_AZ_BIN_ARGS: JSON.stringify([FAKE_AZ]) };
const work = mkdtempSync(join(tmpdir(), "az-cli-test-"));

// The modules below read these when they load or when they run; set them before anything is imported.
process.env.AZURE_KEYVAULT_URL = "https://test-kv.vault.azure.net";
Object.assign(process.env, FAKE_ENV);
for (const name of ["AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"]) delete process.env[name];

const { runAz } = await import("../lib/az-cli.js");
const provisioner = await import("../lib/provisioner.js");
const keyvault = await import("../lib/keyvault.js");

after(async () => {
  await stopAll();
  rmSync(work, { recursive: true, force: true });
});

/** Run fn with the fake az set up as `fakeEnv` says, then put the environment back. */
async function withFake(fakeEnv, fn) {
  const saved = {};
  for (const [name, value] of Object.entries(fakeEnv)) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** Start fn while a 20 ms timer runs; a blocked event loop shows as one huge gap and almost no ticks. */
async function watchEventLoop(fn) {
  let last = performance.now();
  let maxGap = 0;
  let ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
    ticks += 1;
  }, 20);
  const started = performance.now();
  try {
    const value = await fn();
    // A call that blocked from start to finish never let the timer fire, so the last gap counts too.
    maxGap = Math.max(maxGap, performance.now() - last);
    return { value, maxGap, ticks, took: performance.now() - started };
  } finally {
    clearInterval(timer);
  }
}

describe("runAz: the same results and errors as before, without blocking", () => {
  const options = { timeout: 10000, maxBuffer: 1024 * 1024 };

  test("returns the text, or the parsed JSON", async () => {
    await withFake({ FAKE_AZ_MODE: "text", FAKE_AZ_TEXT: "azure-cli 2.0\n" }, async () => {
      assert.equal(await runAz(["--version"], options), "azure-cli 2.0\n");
    });
    await withFake({ FAKE_AZ_MODE: "json", FAKE_AZ_JSON: '{"name":"Sub","id":"abc"}' }, async () => {
      assert.deepEqual(await runAz(["account", "show"], { ...options, parseJson: true }), { name: "Sub", id: "abc" });
    });
  });

  test("passes every argument through as one argument, never through a shell", async () => {
    const log = join(work, "args.log");
    const tricky = ["group", "show", "--name", "rg-a; echo injected && exit 1", "--query", "{name:name}", "has space", "$HOME", "%PATH%"];
    await withFake({ FAKE_AZ_LOG: log }, async () => {
      await runAz(tricky, options);
    });
    assert.deepEqual(JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)), tricky);
  });

  test("a command that exits non-zero rejects, and its message is in err.stderr", async () => {
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      await assert.rejects(runAz(["group", "delete"], options), (err) => {
        assert.match(err.stderr, /fake az refused this command/);
        assert.match(err.message, /fake az refused this command/);
        return true;
      });
    });
  });

  test("output that is not JSON rejects when JSON was asked for", async () => {
    await withFake({ FAKE_AZ_MODE: "badjson" }, async () => {
      await assert.rejects(runAz(["account", "show"], { ...options, parseJson: true }), SyntaxError);
    });
  });

  test("a command that runs past its timeout is stopped and rejects with ETIMEDOUT", async () => {
    await withFake({ FAKE_AZ_MODE: "hang" }, async () => {
      const started = Date.now();
      await assert.rejects(runAz(["deployment", "sub", "create"], { ...options, timeout: 400 }), (err) => err.code === "ETIMEDOUT" && /did not finish/.test(err.message));
      assert.ok(Date.now() - started < 8000, "the hung command was stopped");
    });
  });

  test("a missing program rejects with ENOENT", async () => {
    await withFake({ PORTAL_AZ_BIN: join(work, "no-such-az"), PORTAL_AZ_BIN_ARGS: "" }, async () => {
      await assert.rejects(runAz(["--version"], options), (err) => err.code === "ENOENT");
    });
  });

  test("the command gets no input: a program that waits for stdin is released at once", async () => {
    await withFake({ FAKE_AZ_MODE: "stdin" }, async () => {
      assert.equal(await runAz(["login"], { ...options, timeout: 5000 }), "eof");
    });
  });

  test("a bad PORTAL_AZ_BIN_ARGS is refused with a plain message", async () => {
    for (const bad of ["not json", '{"a":1}', "[1,2]"]) {
      await withFake({ PORTAL_AZ_BIN_ARGS: bad }, async () => {
        await assert.rejects(runAz(["--version"], options), /PORTAL_AZ_BIN_ARGS must be a JSON array of strings/);
      });
    }
  });
});

describe("the provisioning and Key Vault functions leave the event loop free while az runs", () => {
  const SLOW = { FAKE_AZ_MS: "1000" };
  const assertFree = (watched, label) => {
    assert.ok(watched.took >= 900, `${label}: the fake az really ran for about a second (${Math.round(watched.took)} ms)`);
    assert.ok(watched.maxGap < 500, `${label}: the event loop was blocked for ${Math.round(watched.maxGap)} ms`);
    assert.ok(watched.ticks >= 10, `${label}: only ${watched.ticks} timer ticks in ${Math.round(watched.took)} ms`);
  };

  test("provision: the Bicep deployment", async () => {
    const outputs = '{"properties":{"outputs":{"webAppUrl":{"value":"https://x.example"}}}}';
    await withFake({ ...SLOW, FAKE_AZ_JSON: outputs }, async () => {
      const watched = await watchEventLoop(() => provisioner.provision({ labIds: ["07-agent-analytics-evaluations"], location: "eastus", baseName: "lab-test" }));
      assertFree(watched, "provision");
      assert.deepEqual(watched.value.failed, []);
      assert.deepEqual(watched.value.success, ["bicep-deploy"]);
      assert.deepEqual(watched.value.outputs, { webAppUrl: { value: "https://x.example" } });
    });
  });

  test("provision: a failed deployment is reported with az's own message", async () => {
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      const steps = [];
      const result = await provisioner.provision({ labIds: ["07-agent-analytics-evaluations"], location: "eastus", baseName: "lab-test", onProgress: (s) => steps.push(s) });
      assert.equal(result.failed.length, 1);
      assert.equal(result.failed[0].step, "bicep-deploy");
      assert.match(result.failed[0].error, /fake az refused this command/);
      assert.ok(steps.some((s) => s.step === "bicep-deploy" && s.status === "failed"), "the failed step was reported to the page");
    });
  });

  test("provision: a deployment that prints something that is not JSON is a failed step, not a crash", async () => {
    await withFake({ FAKE_AZ_MODE: "badjson" }, async () => {
      const result = await provisioner.provision({ labIds: ["07-agent-analytics-evaluations"], location: "eastus", baseName: "lab-test" });
      assert.equal(result.failed[0].step, "bicep-deploy");
    });
  });

  test("deprovision", async () => {
    await withFake(SLOW, async () => {
      const watched = await watchEventLoop(() => provisioner.deprovision({ baseName: "lab-test" }));
      assertFree(watched, "deprovision");
      assert.equal(watched.value.success, true);
    });
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      const result = await provisioner.deprovision({ baseName: "lab-test" });
      assert.equal(result.success, false);
      assert.match(result.error, /fake az refused this command/);
    });
  });

  test("getProvisioningStatus", async () => {
    await withFake({ FAKE_AZ_MS: "500", FAKE_AZ_JSON: '{"name":"rg-lab-test"}' }, async () => {
      const watched = await watchEventLoop(() => provisioner.getProvisioningStatus("lab-test"));
      assert.ok(watched.maxGap < 400, `blocked for ${Math.round(watched.maxGap)} ms`);
      assert.equal(watched.value.exists, true);
      assert.deepEqual(watched.value.resourceGroup, { name: "rg-lab-test" });
    });
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      assert.deepEqual(await provisioner.getProvisioningStatus("lab-test"), { exists: false });
    });
  });

  test("checkPrerequisites", async () => {
    await withFake({ FAKE_AZ_MS: "250", FAKE_AZ_JSON: '{"name":"Sub","id":"abc"}' }, async () => {
      const watched = await watchEventLoop(() => provisioner.checkPrerequisites());
      assert.ok(watched.maxGap < 400, `blocked for ${Math.round(watched.maxGap)} ms`);
      assert.equal(watched.value.checks.length, 4);
      assert.equal(watched.value.ready, true);
      assert.equal(watched.value.checks.find((c) => c.id === "az-login").detail, "Sub (abc)");
    });
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      const result = await provisioner.checkPrerequisites();
      assert.equal(result.ready, false);
      assert.ok(result.checks.every((c) => c.ok === false));
    });
  });

  test("provisionKeyVault", async () => {
    await withFake(SLOW, async () => {
      const watched = await watchEventLoop(() => keyvault.provisionKeyVault({ baseName: "lab-test", resourceGroup: "rg-lab-test", location: "eastus" }));
      assertFree(watched, "provisionKeyVault");
      assert.deepEqual(watched.value, { success: true, vaultName: "lab-test-kv", vaultUrl: "https://lab-test-kv.vault.azure.net" });
    });
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      await assert.rejects(keyvault.provisionKeyVault({ baseName: "lab-test", resourceGroup: "rg-lab-test", location: "eastus" }), /Failed to create Key Vault: .*fake az refused this command/s);
    });
  });

  test("setSecret and syncSecretsToKeyVault", async () => {
    await withFake(SLOW, async () => {
      const watched = await watchEventLoop(() => keyvault.setSecret("smtp-password", "s3cret-value"));
      assertFree(watched, "setSecret");
      assert.deepEqual(watched.value, { success: true, secretName: "smtp-password" });
    });
    await withFake({ FAKE_AZ_MODE: "fail" }, async () => {
      await assert.rejects(keyvault.setSecret("smtp-password", "s3cret-value"), /Failed to store secret 'smtp-password'/);
    });
    const saved = process.env.SMTP_PASS;
    process.env.SMTP_PASS = "from-env";
    try {
      await withFake({ FAKE_AZ_MODE: "text", FAKE_AZ_TEXT: "" }, async () => {
        const results = await keyvault.syncSecretsToKeyVault();
        assert.deepEqual(results.find((r) => r.envVar === "SMTP_PASS"), { envVar: "SMTP_PASS", secretName: "smtp-password", status: "stored" });
      });
    } finally {
      if (saved === undefined) delete process.env.SMTP_PASS;
      else process.env.SMTP_PASS = saved;
    }
  });
});

describe("the running portal keeps answering while a deployment runs", () => {
  test("/healthz and the progress route answer during az deployment sub create", async () => {
    const portal = await launchPortal({
      ...FAKE_ENV,
      ENABLE_AZURE_DEPLOY: "true",
      FAKE_AZ_MS: "2500",
      FAKE_AZ_JSON: '{"properties":{"outputs":{}}}',
    });
    const started = await rawRequest(portal.base, "/api/provision/deploy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: { labs: ["07-agent-analytics-evaluations"], location: "eastus", baseName: "lab-test" },
    });
    assert.equal(started.status, 202, started.body);
    const { jobId } = started.json;

    // While the fake az sleeps for 2.5 seconds, ask the portal for something every 100 ms. A blocked portal answers none of
    // these until az is done.
    const answers = [];
    const until = Date.now() + 2000;
    while (Date.now() < until) {
      const sent = Date.now();
      const health = await rawRequest(portal.base, "/healthz");
      const progress = await rawRequest(portal.base, `/api/provision/progress/${jobId}`);
      answers.push({ ms: Date.now() - sent, health: health.status, progress: progress.status, state: progress.json?.status });
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(answers.length >= 8, `only ${answers.length} rounds of requests got answers in 2 seconds`);
    assert.ok(answers.every((a) => a.health === 200 && a.progress === 200), JSON.stringify(answers));
    assert.ok(Math.max(...answers.map((a) => a.ms)) < 1000, `slowest answer ${Math.max(...answers.map((a) => a.ms))} ms`);
    assert.ok(answers.some((a) => a.state === "running"), "the job was still running while the portal answered");

    const deadline = Date.now() + 20000;
    let final;
    do {
      await new Promise((r) => setTimeout(r, 200));
      final = (await rawRequest(portal.base, `/api/provision/progress/${jobId}`)).json;
    } while (final.status === "running" && Date.now() < deadline);
    assert.equal(final.status, "done", JSON.stringify(final));
  });
});
