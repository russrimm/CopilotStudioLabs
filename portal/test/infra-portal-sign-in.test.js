import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

/** A local Bicep CLI, if there is one (it compiles offline; nothing here touches Azure). */
function findBicep() {
  const candidates = [process.env.BICEP_PATH, join(process.env.USERPROFILE || process.env.HOME || "", ".azure", "bin", process.platform === "win32" ? "bicep.exe" : "bicep")];
  for (const candidate of candidates) if (candidate && existsSync(candidate)) return candidate;
  const lookup = spawnSync(process.platform === "win32" ? "where" : "which", ["bicep"], { encoding: "utf8" });
  if (lookup.status === 0) return lookup.stdout.split(/\r?\n/).find(Boolean) || null;
  return null;
}

/** The generated ARM template for infra/main.bicep, parsed, or null without a Bicep CLI. */
function compileMain() {
  const bicep = findBicep();
  if (!bicep) return null;
  const dir = mkdtempSync(join(tmpdir(), "bicep-build-"));
  try {
    const out = join(dir, "main.json");
    const run = spawnSync(bicep, ["build", join(ROOT, "infra", "main.bicep"), "--outfile", out], { encoding: "utf8", timeout: 120000 });
    assert.equal(run.status, 0, `bicep build failed: ${run.stderr || run.stdout}`);
    return JSON.parse(readFileSync(out, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const compiled = compileMain();
const skipBuild = compiled ? false : "No Bicep CLI on this computer (set BICEP_PATH or install Bicep); the text checks above still ran.";

/** Every property named `name` anywhere inside a value, depth first. */
function collect(value, name, found = []) {
  if (Array.isArray(value)) value.forEach((item) => collect(item, name, found));
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      if (key === name) found.push(inner);
      collect(inner, name, found);
    }
  }
  return found;
}

describe("portal deployment: sign-in and open mode (infra/)", () => {
  const params = JSON.parse(read("infra", "main.parameters.json")).parameters;

  test("the parameter file passes the sign-in switches through azd instead of a literal", () => {
    assert.equal(params.portalAuthDisabled.value, "${AZURE_PORTAL_AUTH_DISABLED=true}");
    assert.equal(params.portalAllowOpen.value, "${AZURE_PORTAL_ALLOW_OPEN=true}");
  });

  test("portalAllowOpen defaults to true for now and its description says demo only", () => {
    const main = read("infra", "main.bicep");
    assert.match(main, /@description\('DEMO ONLY\.[^']*'\)\s*param portalAllowOpen bool = true/);
    assert.match(main, /portalAllowOpen: portalAllowOpen/);
    assert.match(main, /param portalAuthDisabled bool = true/);
  });

  test("the container gets PORTAL_ALLOW_OPEN and PORTAL_AUTH_DISABLED as explicit settings", () => {
    const module = read("infra", "modules", "container-app.bicep");
    assert.match(module, /name: 'PORTAL_ALLOW_OPEN'\s+value: effectiveAllowOpen \? 'true' : 'false'/);
    assert.match(module, /name: 'PORTAL_AUTH_DISABLED'\s+value: effectiveAuthDisabled \? 'true' : 'false'/);
    assert.match(module, /var effectiveAuthDisabled = portalAuthDisabled && !entraEnabled/);
  });

  test("the generated template carries both switches with the defaults that keep today's deployment working", { skip: skipBuild }, () => {
    assert.equal(compiled.parameters.portalAuthDisabled.defaultValue, true);
    assert.equal(compiled.parameters.portalAllowOpen.defaultValue, true);
    assert.match(compiled.parameters.portalAllowOpen.metadata.description, /DEMO ONLY/);
    const names = collect(compiled, "name").filter((value) => typeof value === "string");
    assert.ok(names.includes("PORTAL_ALLOW_OPEN"), "PORTAL_ALLOW_OPEN is set on the container");
    assert.ok(names.includes("PORTAL_AUTH_DISABLED"), "PORTAL_AUTH_DISABLED is set on the container");
  });
});

describe("portal deployment: Microsoft Entra sign-in (Container Apps built-in authentication)", () => {
  const params = JSON.parse(read("infra", "main.parameters.json")).parameters;
  const moduleText = read("infra", "modules", "container-app.bicep");

  test("the parameter file passes the Entra values through azd, with no value of its own", () => {
    assert.equal(params.entraClientId.value, "${AZURE_ENTRA_CLIENT_ID}");
    assert.equal(params.entraTenantId.value, "${AZURE_ENTRA_TENANT_ID}");
    assert.equal(params.entraClientSecret.value, "${AZURE_ENTRA_CLIENT_SECRET}");
    assert.equal(params.portalAllowedUsers.value, "${AZURE_PORTAL_ALLOWED_USERS}");
    assert.equal(params.portalAllowedGroups.value, "${AZURE_PORTAL_ALLOWED_GROUPS}");
  });

  test("the sign-in configuration exists only when an app registration is named, and excludes only the probe and the companion", () => {
    assert.match(moduleText, /var entraEnabled = !empty\(entraClientId\)/);
    assert.match(moduleText, /resource portalAuth 'Microsoft\.App\/containerApps\/authConfigs@[\d-]+' = if \(entraEnabled\)/);
    const excluded = /var entraExcludedPaths = \[([^\]]*)\]/.exec(moduleText)[1].split(/\s+/).filter(Boolean);
    assert.deepEqual(excluded, ["'/healthz'", "'/api/capture/companion/*'"]);
    assert.match(moduleText, /unauthenticatedClientAction: 'RedirectToLoginPage'/);
    assert.match(moduleText, /requireHttps: true/);
  });

  test("every container probe path is excluded from sign-in, so a revision's probes never meet the login redirect", () => {
    const excluded = /var entraExcludedPaths = \[([^\]]*)\]/.exec(moduleText)[1].split(/\s+/).filter(Boolean).map((item) => item.replace(/'/g, ""));
    const probePaths = [...moduleText.matchAll(/path: '([^']+)'/g)].map((match) => match[1]);
    assert.ok(probePaths.length >= 3, "startup, liveness and readiness probes are declared");
    for (const path of probePaths) assert.ok(excluded.includes(path), `${path} is excluded from sign-in`);
  });

  test("the client secret is a Container Apps secret referenced by name, and is never written into the template", () => {
    assert.match(moduleText, /@secure\(\)\s*@description\('[^']*'\)\s*param entraClientSecret string = ''/);
    assert.match(moduleText, /clientSecretSettingName: entraSecretName/);
    assert.doesNotMatch(moduleText, /clientSecret:/);
  });

  test("the portal is told to trust the platform's identity only when the sign-in configuration is created", () => {
    assert.match(moduleText, /name: 'PORTAL_AUTH_MODE'\s+value: entraEnabled \? 'container-apps' : 'bearer'/);
    assert.match(moduleText, /var effectiveAuthDisabled = portalAuthDisabled && !entraEnabled/);
    assert.match(moduleText, /var effectiveAllowOpen = portalAllowOpen && !entraEnabled/);
  });

  test("the template names administrators and keeps the Azure and email routes off by default", () => {
    assert.equal(params.portalAdminUsers.value, "${AZURE_PORTAL_ADMIN_USERS}");
    assert.equal(params.portalAdminGroups.value, "${AZURE_PORTAL_ADMIN_GROUPS}");
    assert.equal(params.enableAzureDeploy.value, "${AZURE_ENABLE_AZURE_DEPLOY=false}");
    assert.equal(params.enableGraphEmail.value, "${AZURE_ENABLE_GRAPH_EMAIL=false}");
    assert.match(moduleText, /param enableAzureDeploy bool = false/);
    assert.match(moduleText, /param enableGraphEmail bool = false/);
    assert.match(moduleText, /name: 'ENABLE_AZURE_DEPLOY'\s+value: enableAzureDeploy \? 'true' : 'false'/);
    assert.match(moduleText, /name: 'ENABLE_GRAPH_EMAIL'\s+value: enableGraphEmail \? 'true' : 'false'/);
    assert.match(moduleText, /name: 'PORTAL_ADMIN_USERS'\s+value: portalAdminUsers/);
    assert.match(moduleText, /name: 'PORTAL_ADMIN_GROUPS'\s+value: portalAdminGroups/);
  });

  test("the generated template: authConfigs is conditional on entraClientId, the defaults create none, and the secret is a secure parameter", { skip: skipBuild }, () => {
    assert.equal(compiled.parameters.enableAzureDeploy.defaultValue, false);
    assert.equal(compiled.parameters.enableGraphEmail.defaultValue, false);
    assert.equal(compiled.parameters.entraClientId.defaultValue, "");
    assert.equal(compiled.parameters.entraClientSecret.type, "securestring");
    const portal = compiled.resources.find((resource) => resource.name === "portal");
    const template = portal.properties.template;
    assert.equal(template.variables.entraEnabled, "[not(empty(parameters('entraClientId')))]");
    const auth = template.resources.filter((resource) => resource.type === "Microsoft.App/containerApps/authConfigs");
    assert.equal(auth.length, 1);
    assert.equal(auth[0].condition, "[variables('entraEnabled')]");
    assert.match(auth[0].name, /'current'/);
    assert.equal(auth[0].properties.platform.enabled, true);
    assert.equal(auth[0].properties.globalValidation.unauthenticatedClientAction, "RedirectToLoginPage");
    assert.deepEqual(template.variables.entraExcludedPaths, ["/healthz", "/api/capture/companion/*"]);
    assert.equal(auth[0].properties.httpSettings.requireHttps, true);
    const registration = auth[0].properties.identityProviders.azureActiveDirectory.registration;
    assert.match(registration, /clientSecretSettingName/);
    assert.doesNotMatch(JSON.stringify(auth[0]), /"clientSecret"/);
    assert.match(registration, /openIdIssuer/);
    // The container gets the mode, and the secret list only gains the Entra secret when a secret was given.
    assert.ok(collect(template, "name").includes("PORTAL_AUTH_MODE"));
    assert.equal(template.variables.entraUseSecret, "[and(variables('entraEnabled'), not(empty(parameters('entraClientSecret'))))]");
  });
});
