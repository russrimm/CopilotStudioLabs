/**
 * Static checks on the data-protection changes: the Bicep text, the parameter file, the Dockerfile, Dependabot, the
 * workflow fix, SECURITY.md and the recovery guide. Nothing here talks to Azure. The Bicep itself is validated with
 * `bicep build` by hand (see docs/data-protection-and-recovery.md); these tests keep the properties a live deployment
 * depends on from drifting: defaults equal to today's behavior, no budget until it is asked for, probes that tolerate
 * the startup restore, and a pinned base image.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...parts) => readFileSync(path.join(REPO_ROOT, ...parts), "utf8").replace(/\r\n/g, "\n");

const storage = read("infra", "modules", "storage.bicep");
const main = read("infra", "main.bicep");
const containerApp = read("infra", "modules", "container-app.bicep");
const monitoring = read("infra", "modules", "monitoring.bicep");
const budget = read("infra", "modules", "budget.bicep");
const diagnostics = read("infra", "modules", "diagnostics.bicep");
const parameters = JSON.parse(read("infra", "main.parameters.json")).parameters;

/** The default expression of `param <name> <type> = <default>`, or null when the parameter has none. */
function paramDefault(text, name) {
  const match = text.match(new RegExp(`^param ${name} [^=\\n]+(?:= (.+))?$`, "m"));
  assert.ok(match, `param ${name} is declared`);
  return match[1]?.trim() ?? null;
}

// ── Storage durability ───────────────────────────────────────────────────────

test("blob soft delete, container soft delete and versioning are on, and the retention days default to 14", () => {
  const blobServices = storage.match(/resource blobServices [\s\S]*?\n}\n/)[0];
  assert.match(blobServices, /deleteRetentionPolicy: \{\s+enabled: true\s+days: blobSoftDeleteDays\s+\}/);
  assert.match(blobServices, /containerDeleteRetentionPolicy: \{\s+enabled: true\s+days: containerSoftDeleteDays\s+\}/);
  assert.match(blobServices, /isVersioningEnabled: enableBlobVersioning/);
  assert.equal(paramDefault(storage, "blobSoftDeleteDays"), "14");
  assert.equal(paramDefault(storage, "containerSoftDeleteDays"), "14");
  assert.equal(paramDefault(storage, "enableBlobVersioning"), "true");
  assert.match(storage, /storageAccounts\/blobServices@2023-05-01/, "an API version that has these properties");
  assert.ok(!/allowPermanentDelete/.test(storage), "soft-deleted data cannot be purged early");
});

test("the storage account itself is untouched: same SKU, no shared keys, no public blobs, secured by the perimeter", () => {
  const account = storage.match(/resource storageAccount [\s\S]*?\n}\n/)[0];
  assert.match(account, /name: 'Standard_LRS'/);
  assert.match(account, /allowSharedKeyAccess: false/);
  assert.match(account, /allowBlobPublicAccess: false/);
  assert.match(account, /publicNetworkAccess: 'SecuredByPerimeter'/);
  assert.match(account, /minimumTlsVersion: 'TLS1_2'/);
  assert.match(storage, /allow-same-subscription/);
});

test("the perimeter access mode is a parameter whose default is today's Learning, and an IP rule exists only when ranges are given", () => {
  assert.equal(paramDefault(storage, "perimeterAccessMode"), "'Learning'");
  assert.equal(paramDefault(main, "storagePerimeterAccessMode"), "'Learning'");
  assert.match(storage, /accessMode: perimeterAccessMode/);
  assert.ok(!/accessMode: '/.test(storage), "no literal access mode is left in the association");
  assert.equal(paramDefault(storage, "perimeterAllowedIpRanges"), "[]");
  assert.equal(paramDefault(main, "storagePerimeterAllowedIpRanges"), "[]");
  assert.match(storage, /accessRules@2024-10-01' = if \(!empty\(perimeterAllowedIpRanges\)\)/);
  assert.match(main, /perimeterAccessMode: storagePerimeterAccessMode/);
  assert.match(main, /perimeterAllowedIpRanges: storagePerimeterAllowedIpRanges/);
  // Only the two documented values can be chosen.
  assert.match(main, /@allowed\(\[\s+'Learning'\s+'Enforced'\s+\]\)\s+@description\([^\n]+\)\s+param storagePerimeterAccessMode/);
  assert.equal(parameters.storagePerimeterAccessMode.value, "Learning");
});

test("the parameter file mirrors the Bicep defaults, so editing it is the only way a value changes", () => {
  assert.equal(parameters.blobSoftDeleteDays.value, Number(paramDefault(main, "blobSoftDeleteDays")));
  assert.equal(parameters.containerSoftDeleteDays.value, Number(paramDefault(main, "containerSoftDeleteDays")));
  assert.equal(parameters.enableBlobVersioning.value, paramDefault(main, "enableBlobVersioning") === "true");
  assert.equal(parameters.logRetentionDays.value, Number(paramDefault(main, "logRetentionDays")));
  assert.equal(parameters.budgetAmount.value, Number(paramDefault(main, "budgetAmount")));
  assert.deepEqual(parameters.budgetAlertEmails.value, []);
  // The existing entries are still there.
  for (const name of ["environmentName", "location", "portalAuthDisabled", "aiGeneration", "portalImageName"]) {
    assert.ok(name in parameters, `${name} is still in the parameter file`);
  }
});

// ── Budget, retention, diagnostics ───────────────────────────────────────────

test("a budget is created only when an amount and at least one email are both set", () => {
  assert.equal(paramDefault(main, "budgetAmount"), "0");
  assert.equal(paramDefault(main, "budgetAlertEmails"), "[]");
  assert.match(main, /module budget '\.\/modules\/budget\.bicep' = if \(budgetAmount > 0 && !empty\(budgetAlertEmails\)\)/);
  assert.equal(paramDefault(budget, "budgetAmount"), "0");
  assert.equal(paramDefault(budget, "budgetAlertEmails"), "[]");
  assert.match(budget, /var createBudget = budgetAmount > 0 && !empty\(budgetAlertEmails\)/);
  assert.match(budget, /Microsoft\.Consumption\/budgets@[\d-]+' = if \(createBudget\)/);
  assert.match(budget, /targetScope = 'resourceGroup'/);
  assert.ok(!/@/.test(parameters.budgetAlertEmails.value.join("")), "no address is committed");
});

test("log retention keeps today's 30 days by default, and diagnostics go to the existing workspace", () => {
  assert.equal(paramDefault(monitoring, "logRetentionDays"), "30");
  assert.match(monitoring, /retentionInDays: logRetentionDays/);
  assert.match(main, /logRetentionDays: logRetentionDays/);
  assert.match(main, /workspaceId: monitoring\.outputs\.logAnalyticsWorkspaceId/);
  for (const category of ["StorageWrite", "StorageDelete", "ContainerRegistryLoginEvents", "ContainerRegistryRepositoryEvents"]) {
    assert.ok(diagnostics.includes(`category: '${category}'`), `${category} is logged`);
  }
  assert.match(diagnostics, /categoryGroup: 'allLogs'/);
  assert.match(diagnostics, /= if \(enableDiagnostics\)/);
  assert.match(diagnostics, /= if \(enablePerimeterAccessLogs\)/);
  // Console and system logs already reach the workspace through the environment: no second copy.
  assert.ok(!/managedEnvironments/.test(diagnostics));
  assert.match(containerApp, /appLogsConfiguration/);
});

// ── Container Apps probes ────────────────────────────────────────────────────

function probes() {
  const block = containerApp.match(/probes: \[([\s\S]*?)\n          \]/)[1];
  return Object.fromEntries(
    [...block.matchAll(/type: '(\w+)'([\s\S]*?)(?=\n            \{|$)/g)].map(([, type, body]) => {
      const number = (key) => Number(body.match(new RegExp(`${key}: (\\d+)`))?.[1]);
      return [type, { path: body.match(/path: '([^']+)'/)?.[1], port: number("port"), initialDelay: number("initialDelaySeconds"), period: number("periodSeconds"), timeout: number("timeoutSeconds"), failures: number("failureThreshold") }];
    }),
  );
}

test("startup, liveness and readiness probes call /healthz on the ingress port, within the documented limits", () => {
  const all = probes();
  assert.deepEqual(Object.keys(all).sort(), ["Liveness", "Readiness", "Startup"]);
  const targetPort = Number(containerApp.match(/targetPort: (\d+)/)[1]);
  for (const [type, probe] of Object.entries(all)) {
    assert.equal(probe.path, "/healthz", type);
    assert.equal(probe.port, targetPort, `${type} probes the port the ingress targets`);
    assert.ok(probe.initialDelay >= 1 && probe.initialDelay <= 60, `${type} initial delay is within 1 to 60`);
    assert.ok(probe.period >= 1 && probe.period <= 240, `${type} period is within 1 to 240`);
    assert.ok(probe.timeout >= 1 && probe.timeout <= 240, `${type} timeout is within 1 to 240`);
    assert.ok(probe.failures >= 1 && probe.failures <= 10, `${type} failure threshold is within the documented 1 to 10`);
  }
});

test("the startup probe waits longer than the 4 minutes of the default TCP probe, and liveness is patient with a single replica", () => {
  const all = probes();
  const startupBudget = all.Startup.initialDelay + all.Startup.period * all.Startup.failures;
  assert.ok(startupBudget >= 240, `startup allows ${startupBudget} s; the default TCP startup probe allowed 240 s`);
  assert.ok(all.Liveness.period * all.Liveness.failures >= 120, "a busy server is not restarted within two minutes");
  assert.ok(all.Readiness.period * all.Readiness.failures >= 30);
});

test("replicas, ingress and identity are as they were: one replica, public https ingress on 3005, both identities", () => {
  assert.match(containerApp, /minReplicas: 1\s+maxReplicas: 1/);
  assert.match(containerApp, /external: true\s+targetPort: 3005\s+transport: 'auto'\s+allowInsecure: false/);
  assert.match(containerApp, /type: 'SystemAssigned, UserAssigned'/);
});

// ── Image, Dependabot, workflow, SECURITY.md ─────────────────────────────────

test("the Dockerfile base image is pinned to an exact Node 24 release, an Alpine release and a digest", () => {
  const dockerfile = read("portal", "Dockerfile");
  const from = dockerfile.match(/^FROM (\S+)$/m)[1];
  assert.match(from, /^node:24\.\d+\.\d+-alpine\d+\.\d+@sha256:[0-9a-f]{64}$/);
  assert.ok(!/latest/.test(from));
  const engines = JSON.parse(read("portal", "package.json")).engines.node;
  assert.equal(engines, ">=24.0.0", "the pinned major matches the engines range");
  assert.match(read(".github", "workflows", "validate-content.yml"), /node-version: "24"/, "CI tests on the same major");
});

test("Dependabot covers the Docker image and the Python scripts and keeps every earlier ecosystem", () => {
  const text = read(".github", "dependabot.yml");
  const entries = [...text.matchAll(/- package-ecosystem: (\S+)\n\s+directory: (\S+)/g)].map(([, ecosystem, directory]) => `${ecosystem} ${directory}`);
  for (const wanted of ["docker /portal", "pip /scripts", "github-actions /", "npm /portal", "npm /tools/lab-accuracy", "npm /tools/lab-pdf", "npm /tools/screenshot-capture", "npm /labs/32-embed-agent-web-sdk/sample"]) {
    assert.ok(entries.includes(wanted), `${wanted} is listed`);
  }
  assert.ok(existsSync(path.join(REPO_ROOT, "scripts", "requirements.txt")), "the pip entry points at a folder with a manifest");
});

test("the doc changelog workflow never uses a fixed heredoc delimiter for values that contain file names", () => {
  const workflow = read(".github", "workflows", "doc-changelog.yml");
  assert.ok(!/<<EOF/.test(workflow) && !/<<CHANGELOG_EOF/.test(workflow));
  assert.ok(!/echo "EOF"/.test(workflow) && !/echo "CHANGELOG_EOF"/.test(workflow));
  assert.equal([...workflow.matchAll(/kernel\/random\/uuid/g)].length, 2, "both outputs use a random delimiter");
  assert.match(workflow, /permissions:\s+contents: read\s+pull-requests: write/, "permissions are untouched");
});

test("SECURITY.md tells people to use private reporting and holds no personal data", () => {
  const security = read("SECURITY.md");
  assert.match(security, /Report a vulnerability/);
  assert.match(security, /github\.com\/russrimm\/CopilotStudioLabs\/security/);
  assert.match(security, /Supported versions/);
  assert.ok(!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(security), "no email address");
});

// ── Lab provisioning template (portal/infra) ─────────────────────────────────

test("the lab provisioning template uses a supported Node runtime and grants the Key Vault role to a principal id", () => {
  const appService = read("portal", "infra", "modules", "app-service.bicep");
  const infraMain = read("portal", "infra", "main.bicep");
  const keyVault = read("portal", "infra", "modules", "keyvault.bicep");
  assert.equal(paramDefault(appService, "nodeVersion"), "'24-lts'");
  assert.ok(!/20-lts|~20/.test(appService));
  assert.match(appService, /identity: \{\s+type: 'SystemAssigned'\s+\}/);
  assert.match(appService, /output principalId string = app\.identity\.principalId/);
  assert.match(infraMain, /secretsOfficerPrincipalId: portal\.outputs\.principalId/);
  assert.ok(!/secretsOfficerPrincipalId: portal\.outputs\.appId/.test(infraMain));
  assert.equal(paramDefault(keyVault, "enablePurgeProtection"), "false");
  assert.match(keyVault, /enablePurgeProtection: enablePurgeProtection \? true : null/, "false is never sent, because the setting cannot be undone");
  assert.equal(paramDefault(infraMain, "enableKeyVaultPurgeProtection"), "false");
});

// ── Documentation ────────────────────────────────────────────────────────────

test("the recovery guide exists, is linked from both READMEs, and every relative link in it resolves", () => {
  const guide = "docs/data-protection-and-recovery.md";
  assert.ok(existsSync(path.join(REPO_ROOT, guide)));
  assert.match(read("README.md"), /\]\(\.\/docs\/data-protection-and-recovery\.md\)/);
  assert.match(read("portal", "README.md"), /\]\(\.\.\/docs\/data-protection-and-recovery\.md\)/);

  const text = read(guide);
  for (const [, target] of text.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g)) {
    const file = target.split("#")[0];
    assert.ok(existsSync(path.resolve(REPO_ROOT, "docs", file)), `${target} resolves`);
  }
  // Every in-page link points at a heading that exists.
  const slugs = new Set([...text.matchAll(/^#{2,3} (.+)$/gm)].map(([, heading]) => heading.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-")));
  for (const [, anchor] of text.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(slugs.has(anchor), `#${anchor} is a heading`);

  for (const needle of ["az storage blob copy start", "az storage blob list", "--include dv", "az storage container restore", "az deployment sub what-if", "azcopy sync", "az consumption budget list", "retentionInDays", "az role assignment list", "az acr show", "az network perimeter association list", "Make current version"]) {
    assert.ok(text.includes(needle), `the guide shows ${needle}`);
  }
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(text), "no subscription or tenant ids in the guide");
});
