import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { UsageError, parseArgs, tenantFromEnv } from "../lib/args.mjs";
import { PlanError, generateRequest, jobRequest, jobTargets, labTitle, listPlans, loadPlan, normalizePlan, pickTopics, recommendRequests, selectCombinations } from "../lib/plan.mjs";
import { ClientError, describePortal } from "../lib/portal-client.mjs";

const quick = loadPlan("quick");
const full = loadPlan("full");

test("the plans that ship with the tool load, and are data files", () => {
  assert.deepEqual(listPlans(), ["full", "quick"]);
  assert.equal(quick.combinations.length, 10, "the quick plan has about ten combinations");
  assert.ok(full.combinations.length >= 25 && full.combinations.length <= 30, `the full plan has about 28 combinations (${full.combinations.length})`);
  assert.ok(quick.expectedMinutes <= 90, "the quick plan is meant to finish inside about 90 minutes");
  for (const plan of [quick, full]) {
    assert.equal(new Set(plan.combinations.map((c) => c.id)).size, plan.combinations.length, "ids are unique");
  }
});

test("the quick plan covers every product and both Copilot Studio harnesses, and every dimension the owner named", () => {
  const products = new Set(quick.combinations.flatMap((c) => c.products));
  for (const id of ["copilot-studio", "m365-copilot-agent-builder", "ai-foundry", "sharepoint-ai"]) assert.ok(products.has(id), `quick covers ${id}`);
  const harnesses = new Set(quick.combinations.map((c) => c.harness).filter(Boolean));
  assert.deepEqual([...harnesses].sort(), ["microsoft-copilot", "standard"]);
  assert.deepEqual([...new Set(quick.combinations.map((c) => c.level))].sort(), [100, 200, 300]);
  assert.ok(quick.combinations.some((c) => c.captureOnBuild) && quick.combinations.some((c) => !c.captureOnBuild));
  assert.ok(quick.combinations.some((c) => c.hideBrowser) && quick.combinations.some((c) => !c.hideBrowser));
  assert.ok(quick.combinations.some((c) => c.agentSource === "own") && quick.combinations.some((c) => c.agentSource === "created"));
  assert.ok(quick.combinations.some((c) => c.topics.pick === "ids" && c.topics.ids.length === 1), "a single topic");
  assert.ok(quick.combinations.some((c) => c.topics.pick === "suggested"), "the suggested set");
});

test("the full plan adds the large set, only-missing, both harnesses at once, and every product", () => {
  const products = new Set(full.combinations.flatMap((c) => c.products));
  for (const id of ["copilot-studio", "m365-copilot-agent-builder", "ai-foundry", "sharepoint-ai", "power-platform-ai-hub", "m365-copilot-hub"]) assert.ok(products.has(id), `full covers ${id}`);
  assert.ok(full.combinations.some((c) => c.harness === "both"));
  assert.ok(full.combinations.some((c) => c.topics.pick === "large"));
  assert.ok(full.combinations.some((c) => c.scope === "missing" && !c.captureOnBuild), "only missing without capture on build");
  assert.ok(full.combinations.some((c) => c.scope === "all"));
  for (const level of [100, 200, 300]) for (const harness of ["standard", "microsoft-copilot"]) assert.ok(full.combinations.some((c) => c.level === level && c.harness === harness), `level ${level} ${harness}`);
});

test("a plan that breaks a rule is refused with every problem named", () => {
  const base = { schema: 1, name: "t", combinations: [{ id: "a", products: ["copilot-studio"], harness: "standard", level: 100, topics: { pick: "suggested" } }] };
  assert.doesNotThrow(() => normalizePlan(base));
  const bad = (change) => assert.throws(() => normalizePlan(change(structuredClone(base))), PlanError);
  bad((p) => ((p.combinations[0].level = 150), p));
  bad((p) => ((p.combinations[0].harness = null), p));
  bad((p) => ((p.combinations[0].topics = { pick: "ids", ids: [] }), p));
  bad((p) => ((p.combinations[0].topics = { pick: "first" }), p));
  bad((p) => (p.combinations.push({ ...p.combinations[0] }), p));
  bad((p) => ((p.combinations[0].surprise = true), p));
  bad((p) => ((p.combinations[0].products = ["sharepoint-ai"]), p));
  bad((p) => ((p.schema = 2), p));
  // Capture on build always runs the plain request: only what is missing, a visible window, the lab's own agent choice.
  bad((p) => ((p.combinations[0].captureOnBuild = true), p));
  bad((p) => (Object.assign(p.combinations[0], { captureOnBuild: true, scope: "missing", hideBrowser: true }), p));
  bad((p) => (Object.assign(p.combinations[0], { captureOnBuild: true, scope: "missing", agentSource: "own" }), p));
  assert.doesNotThrow(() => normalizePlan({ ...base, combinations: [{ ...base.combinations[0], captureOnBuild: true, scope: "missing" }] }));
});

test("a plan is loaded by name or by file, and only selects the ids it has", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matrix-plan-"));
  try {
    const file = path.join(dir, "mine.json");
    fs.writeFileSync(file, JSON.stringify({ schema: 1, name: "mine", combinations: [{ id: "x", products: ["sharepoint-ai"], level: 200, topics: { pick: "first", count: 2 } }] }));
    assert.equal(loadPlan(file).name, "mine");
    assert.throws(() => loadPlan("nope"), /no plan named/);
    fs.writeFileSync(file, "{ not json");
    assert.throws(() => loadPlan(file), /not valid JSON/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(selectCombinations(quick, ["cs-mc-100-suggested"]).map((c) => c.id), ["cs-mc-100-suggested"]);
  assert.throws(() => selectCombinations(quick, ["missing-one"]), /no combination named/);
  assert.equal(selectCombinations(quick, null).length, quick.combinations.length);
});

test("a combination turns into the request the wizard sends, with the harness and the options in their places", () => {
  const std = quick.combinations.find((c) => c.id === "cs-std-100-suggested");
  const gen = generateRequest(std, { ids: ["create-agent", "agent-instructions"], label: "Matrix test" });
  assert.equal(gen.title, "Matrix test - cs-std-100-suggested");
  assert.deepEqual(gen.products, ["copilot-studio"]);
  assert.equal(gen.harness, "standard");
  assert.equal(gen.level, 100);
  assert.deepEqual(gen.features, ["create-agent", "agent-instructions"]);
  assert.equal(gen.captureScreenshots, false);
  assert.equal("useLearnMcp" in gen, false, "Learn lookups are always on in the portal, so the request does not mention them");
  assert.equal(gen.useLlm, false);
  assert.equal(gen.includeCore, false);
  assert.equal(labTitle("Matrix test", std), gen.title);

  const onBuild = quick.combinations.find((c) => c.id === "cs-mc-200-three-on-build");
  assert.equal(generateRequest(onBuild, { ids: ["mc-skills"], label: "L" }).captureScreenshots, true, "capture on build is the build request's flag");

  const both = full.combinations.find((c) => c.harness === "both");
  const bothRequest = generateRequest(both, { ids: ["x"], label: "L" });
  assert.equal(bothRequest.harnessMode, "both");
  assert.deepEqual(bothRequest.harnesses, ["standard", "microsoft-copilot"]);
  assert.equal("harness" in bothRequest, false);
  assert.deepEqual(recommendRequests(both).map((r) => r.harness), ["standard", "microsoft-copilot"], "a lab for both harnesses reads both topic lists");

  const noHarness = quick.combinations.find((c) => c.id === "foundry-100-suggested");
  assert.equal("harness" in generateRequest(noHarness, { ids: ["x"], label: "L" }), false, "only a Copilot Studio lab has a harness");
  assert.equal("harness" in recommendRequests(noHarness)[0], false);
});

test("the capture request carries the scope, the hidden window, the agent source, and only the settings the owner supplied", () => {
  const hidden = quick.combinations.find((c) => c.id === "cs-std-200-three-hidden");
  const job = jobRequest(hidden, { labId: "lab-1" });
  assert.deepEqual(job.target, { type: "lab", labId: "lab-1" });
  assert.deepEqual(job.scope, { mode: "all" });
  assert.equal(job.options.background, true, "Hide the browser window while capturing");
  assert.equal(job.options.mode, "autonomous");
  assert.equal(job.options.agentSource, "created");
  assert.equal(job.options.redact, true);
  assert.equal("targets" in job, false, "nothing is sent that the owner did not supply");

  const visible = quick.combinations.find((c) => c.id === "cs-std-100-suggested");
  assert.equal("background" in jobRequest(visible, { labId: "lab-1" }).options, false);

  const own = quick.combinations.find((c) => c.id === "cs-std-100-own-agent");
  assert.equal(jobRequest(own, { labId: "l" }).options.agentSource, "own");
  assert.deepEqual(jobTargets(own, { agentName: "Example agent" }), { copilotStudioAgentName: "Example agent" });
  assert.deepEqual(jobTargets(own, { agentName: "Example agent", agentUrl: "https://example.com/agent" }), { copilotStudioAgentUrl: "https://example.com/agent" }, "an address wins over a name");
  assert.deepEqual(jobTargets(visible, { agentName: "Example agent" }), {}, "a created-agent combination never carries the owner's agent");

  const sp = quick.combinations.find((c) => c.id === "sharepoint-ai-100-suggested");
  assert.deepEqual(jobTargets(sp, { sharepointSiteUrl: "https://example.com/sites/demo", foundryUrl: "https://example.com/f" }), { sharepointSiteUrl: "https://example.com/sites/demo" });
  assert.deepEqual(jobRequest(visible, { labId: "l", filenames: ["a.png", "b.png"] }).scope, { mode: "selected", filenames: ["a.png", "b.png"] }, "a second pass asks for the failed slots only");
  assert.equal(generateRequest(sp, { ids: ["x"], label: "L", tenant: { sharepointSiteUrl: "https://example.com/sites/demo" } }).sharepointSiteUrl, "https://example.com/sites/demo");
});

test("topics are picked by the plan's rule from the portal's own list", () => {
  const answer = {
    recommendedIds: ["s1", "s2", "s3"],
    concepts: [{ topics: [{ id: "s1" }, { id: "s2" }, { id: "s3" }, { id: "o1" }, { id: "o2" }, { id: "tp", thirdPartyConnector: true }, { id: "ln", source: "learn" }] }],
  };
  const combo = (topics) => ({ topics });
  assert.deepEqual(pickTopics(combo({ pick: "suggested" }), [answer]).ids, ["s1", "s2", "s3"]);
  assert.deepEqual(pickTopics(combo({ pick: "first", count: 2 }), [answer]).ids, ["s1", "s2"]);
  assert.deepEqual(pickTopics(combo({ pick: "large", count: 5 }), [answer]).ids, ["s1", "s2", "s3", "o1", "o2"], "a large set fills from the whole list, never from third-party connectors or Learn-only topics");
  const ids = pickTopics(combo({ pick: "ids", ids: ["o2", "gone"] }), [answer]);
  assert.deepEqual(ids.ids, ["o2"]);
  assert.deepEqual(ids.unknown, ["gone"]);
  const merged = pickTopics(combo({ pick: "suggested" }), [{ recommendedIds: ["a", "b"] }, { recommendedIds: ["b", "c"] }]);
  assert.deepEqual(merged.ids, ["a", "b", "c"], "two harness lists are merged without repeats");
});

test("arguments: defaults, every option, and clear refusals", () => {
  const d = parseArgs([]);
  assert.equal(d.command, "run");
  assert.equal(d.options.portal, "http://127.0.0.1:3005");
  assert.equal(d.options.plan, "quick");
  assert.equal(d.options.label, "Matrix test");
  assert.equal(d.options.dry, false);
  const all = parseArgs(["--portal=http://localhost:3999", "--plan", "full", "--out", "o", "--dry", "--only", "a, b", "--max-minutes", "30", "--label", "Try", "--retake-failed", "--learn", "--poll-seconds", "5", "--allow-remote"]);
  assert.deepEqual(all.options.only, ["a", "b"]);
  assert.equal(all.options.maxMinutes, 30);
  assert.equal(all.options.pollSeconds, 5);
  assert.equal(all.options.allowRemote, true);
  assert.equal(all.options.retakeFailed && all.options.learn && all.options.dry, true);
  assert.equal(parseArgs(["cleanup", "--out", "o", "--yes"]).command, "cleanup");
  for (const bad of [["--nope"], ["--portal"], ["--dry", "--plan-only"], ["--resume"], ["cleanup"], ["--max-minutes", "0"], ["--dry=1"], ["stray"]]) assert.throws(() => parseArgs(bad), UsageError, bad.join(" "));
  const tenant = tenantFromEnv({ CAPTURE_MATRIX_AGENT_NAME: " Example agent ", CAPTURE_MATRIX_CLIENT_ID: "abc", OTHER: "x" });
  assert.equal(tenant.agentName, "Example agent");
  assert.equal(tenant.clientId, "abc");
  assert.equal(tenant.foundryUrl, "");
});

test("the tool only talks to a portal on this computer unless told otherwise", () => {
  assert.deepEqual(describePortal("http://127.0.0.1:3005"), { origin: "http://127.0.0.1:3005", kind: "loopback", port: 3005 });
  assert.equal(describePortal("http://localhost:3999").kind, "loopback");
  assert.throws(() => describePortal("https://portal.example.com"), ClientError);
  assert.equal(describePortal("https://portal.example.com", { allowRemote: true }).kind, "remote");
  assert.throws(() => describePortal("ftp://127.0.0.1"), ClientError);
  assert.throws(() => describePortal("not a url"), ClientError);
});
