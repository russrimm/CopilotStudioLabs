#!/usr/bin/env node
// Capture matrix: build labs through the portal's own routes, queue captures for the paired Local Capture Companion, and measure how
// often screenshots succeed. See docs/capture-matrix.md. This file only wires the command line to lib/runner.mjs.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { HELP, UsageError, parseArgs, tenantFromEnv } from "./lib/args.mjs";
import { PlanError, loadPlan, selectCombinations } from "./lib/plan.mjs";
import { ClientError, createPortalClient } from "./lib/portal-client.mjs";
import { scrub } from "./lib/redact.mjs";
import { createResultsStore, RESULTS_FILE } from "./lib/results-store.mjs";
import { PreflightError, runMatrix } from "./lib/runner.mjs";

function stamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
}

/** Delete the labs a run built (only those it recorded, only with a matching title, only with --yes). */
export async function cleanup({ client, outDir, label, yes, print }) {
  const file = path.join(outDir, RESULTS_FILE);
  let recorded;
  try {
    recorded = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new UsageError("There is no results.json in that folder.");
  }
  const wanted = new Set((recorded.combinations || []).map((c) => c.labId).filter(Boolean));
  const prefix = `${recorded.label || label} - `;
  const listed = await client.listLabs();
  if (listed.status !== 200) throw new PreflightError("The portal's lab list could not be read.");
  const labs = (Array.isArray(listed.body) ? listed.body : listed.body?.labs || []).filter((lab) => wanted.has(lab.labId) && String(lab.title || "").startsWith(prefix));
  print(`${labs.length} of the ${wanted.size} labs this run built still exist in the portal.`);
  for (const lab of labs) print(`  ${scrub(lab.labId, 100)}`);
  if (!labs.length) return 0;
  if (!yes) {
    print("Nothing was deleted. Add --yes to delete them. The portal keeps each lab's real pictures first, as it does for any delete. Practice agents in the tenant are never touched.");
    return 0;
  }
  let removed = 0;
  for (const lab of labs) {
    const res = await client.deleteLab(lab.labId);
    if (res.status === 200) removed += 1;
    else print(`  Could not delete ${scrub(lab.labId, 100)} (HTTP ${res.status}).`);
  }
  print(`Deleted ${removed} of ${labs.length} labs.`);
  return removed === labs.length ? 0 : 1;
}

/**
 * @param {string[]} argv
 * @param {object} [deps] injected for tests
 * @returns {Promise<number>} the exit code
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const { env = process.env, print = (line) => console.log(line), fetchImpl = globalThis.fetch, clock = undefined, signal = null, now = () => new Date() } = deps;
  let parsed;
  try {
    parsed = parseArgs(argv);
    if (parsed.options.help) {
      print(HELP);
      return 0;
    }
    const o = parsed.options;
    const tenant = tenantFromEnv(env);
    const client = createPortalClient({ base: o.portal, clientId: tenant.clientId || null, fetchImpl, allowRemote: o.allowRemote });

    if (parsed.command === "cleanup") return await cleanup({ client, outDir: path.resolve(o.out), label: o.label, yes: o.yes, print });

    const plan = loadPlan(o.plan);
    const combos = selectCombinations(plan, o.only);
    const outDir = path.resolve(o.out || path.join("capture-matrix-results", `${plan.name}-${stamp(now())}`));
    const store = createResultsStore(outDir);
    print(`Capture matrix: plan "${plan.name}", ${combos.length} combination${combos.length === 1 ? "" : "s"}${o.dry ? " (dry run: labs are built, nothing is captured)" : o.planOnly ? " (plan only: nothing is built)" : ""}.`);
    print(`Results go to ${outDir}. Press Ctrl+C once to stop cleanly after the current slot.`);

    const controller = new AbortController();
    const external = signal;
    if (external) external.addEventListener("abort", () => controller.abort(), { once: true });
    let presses = 0;
    const onSigint = () => {
      presses += 1;
      if (presses > 1) process.exit(130);
      print("Stopping: the running job is canceled after its current slot, and what finished is saved. Press Ctrl+C again to quit now.");
      controller.abort();
    };
    process.on("SIGINT", onSigint);
    let results;
    try {
      results = await runMatrix({
        client, plan, combos, store, label: o.label, tenant, dry: o.dry, planOnly: o.planOnly, resume: o.resume, maxMinutes: o.maxMinutes,
        retakeFailed: o.retakeFailed, grounding: o.learn, signal: controller.signal, log: print, ...(clock ? { clock } : {}),
        pollMs: o.pollSeconds * 1000, jobTimeoutMs: o.jobTimeoutMinutes ? o.jobTimeoutMinutes * 60_000 : null,
        portalInfo: client.portal.kind === "loopback" ? { kind: "loopback", port: client.portal.port } : { kind: "remote", port: null },
      });
    } finally {
      process.off("SIGINT", onSigint);
    }

    print("");
    print(results.stats.verdict.line);
    print(`Report: ${store.reportPath}`);
    print(`Results: ${store.resultsPath}`);
    const agents = [...new Set(results.combinations.flatMap((c) => c.practiceAgents || []))];
    if (agents.length) {
      print("Practice agents created in the demo tenant (names only; this tool never deletes anything, so delete them yourself):");
      for (const name of agents) print(`  ${name}`);
    } else print("No practice agents were reported.");
    const labs = results.combinations.filter((c) => c.labId).length;
    if (labs) print(`${labs} lab${labs === 1 ? "" : "s"} built in the portal. List or remove them with: node tools/capture-matrix/run.mjs cleanup --out "${outDir}"`);
    if (results.stoppedBy === "interrupted") return 130;
    return results.stats.verdict.pass === false ? 2 : 0;
  } catch (err) {
    if (err instanceof UsageError || err instanceof PlanError || err instanceof ClientError || err instanceof PreflightError) {
      print(`${err.message}`);
      return 1;
    }
    print(`The capture matrix stopped with an unexpected error: ${scrub(err?.message, 200)}`);
    return 1;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().then((code) => process.exit(code));
}
