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
    assert.match(module, /name: 'PORTAL_ALLOW_OPEN'\s+value: portalAllowOpen \? 'true' : 'false'/);
    assert.match(module, /name: 'PORTAL_AUTH_DISABLED'\s+value: portalAuthDisabled \? 'true' : 'false'/);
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
