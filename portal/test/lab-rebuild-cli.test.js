import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const LIBRARY = mkdtempSync(join(tmpdir(), "rebuild-cli-library-"));
process.env.FEATURE_TOUR_SCREENSHOTS_DIR = LIBRARY;
process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const { generateLab } = await import("../lib/lab-builder/generator.js");
const { SAMPLE_LABS } = await import("./fixtures/training-labs.js");
const { treeStats } = await import("../lib/lab-builder/lab-rebuild-swap.js");

const CLI = fileURLToPath(new URL("../../tools/lab-builder/rebuild-labs.mjs", import.meta.url));
const scratch = [LIBRARY];
const folder = (label) => {
  const dir = mkdtempSync(join(tmpdir(), `rebuild-cli-${label}-`));
  scratch.push(dir);
  return dir;
};
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const data = folder("data");
const cwd = folder("cwd");
const run = (...args) =>
  spawnSync(process.execPath, [CLI, "--data-dir", data, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 240_000,
    env: { ...process.env, LAB_BUILDER_LINK_CHECK: "off", LAB_BUILDER_LEARN: "off", LAB_BUILDER_VENDOR_DOCS: "off", FEATURE_TOUR_SCREENSHOTS_DIR: LIBRARY },
  });

let root;
let broken;
before(async () => {
  root = folder("labs");
  const built = await generateLab({ ...SAMPLE_LABS.copilotHarness }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  broken = built.labId;
  const file = join(root, broken, "index.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(/Copilot Credits/g, "capacity"));
  await generateLab({ ...SAMPLE_LABS.level100 }, { outputRoot: root, useLearnMcp: false, useLlm: false });
});

test("a dry run lists the flagged labs and why, and builds and writes nothing", () => {
  const before = treeStats(root);
  const result = run("--root", root, "--json");
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.mode, "dry");
  assert.equal(out.flagged, 1);
  assert.equal(out.labs, 2);
  assert.ok(out.flaggedRules["credits-not-mentioned"]);
  assert.deepEqual(out.plan.filter((row) => row.action === "rebuild").map((row) => row.id), [broken]);
  assert.deepEqual(treeStats(root), before, "the labs folder is untouched");
  assert.deepEqual(readdirSync(cwd), [], "nothing was written anywhere else");
  assert.match(run("--root", root).stdout, /Nothing was built or written/);
});

test("writing into the labs folder is refused without a verified backup, and a backup inside the labs folder is refused", () => {
  const before = treeStats(root);
  const none = run("--root", root, "--in-place");
  assert.equal(none.status, 1);
  assert.match(none.stderr, /Refusing to write into the labs folder without a verified backup/);

  const apply = run("--root", root, "--out", folder("apply-out"), "--apply");
  assert.equal(apply.status, 1);
  assert.match(apply.stderr, /Refusing/);

  const inside = run("--root", root, "--in-place", "--backup-dir", join(root, "backup"));
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /outside the generated labs folder/);

  const work = run("--root", root, "--out", join(root, "work"));
  assert.equal(work.status, 1);
  assert.match(work.stderr, /inside the labs folder/);
  assert.deepEqual(treeStats(root), before);
});

test("a trial run builds into the work folder only, and a later apply swaps the accepted lab in after a verified backup", () => {
  const before = treeStats(join(root, broken));
  const standalone = join(folder("standalone-parent"), "backup");
  const only = run("--root", root, "--backup-only", "--backup-dir", standalone);
  assert.equal(only.status, 0, only.stderr);
  assert.match(only.stdout, /Backup made and verified/);
  assert.deepEqual(treeStats(join(standalone, "generated-labs", broken)), before);
  assert.deepEqual(treeStats(join(root, broken)), before);
  const out = folder("trial-out");
  const trial = run("--root", root, "--out", out);
  assert.equal(trial.status, 0, trial.stderr);
  assert.deepEqual(treeStats(join(root, broken)), before, "a trial never changes the labs folder");
  assert.ok(existsSync(join(out, "labs", broken, "manifest.json")));
  const report = JSON.parse(readFileSync(join(out, "rebuild-report.json"), "utf8"));
  assert.equal(report.summary.rebuilt, 1);
  assert.equal(report.labs[0].outcome, "accepted");
  assert.match(readFileSync(join(out, "rebuild-report.md"), "utf8"), /Bulk rebuild report/);

  const backup = join(folder("backup-parent"), "backup");
  const apply = run("--root", root, "--out", out, "--apply", "--backup-dir", backup);
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(apply.stdout, /robocopy/, "the restore command is printed");
  assert.ok(existsSync(join(backup, "backup-manifest.json")));
  const manifest = JSON.parse(readFileSync(join(root, broken, "manifest.json"), "utf8"));
  assert.equal(manifest.rebuild.fromLabId, broken);
  const replaced = readdirSync(join(backup, "replaced"));
  assert.deepEqual(treeStats(join(backup, "replaced", replaced[0], broken)), before, "the old lab is kept whole");
  assert.equal(JSON.parse(run("--root", root, "--json").stdout).flagged, 0, "nothing is flagged any more");

  const restore = run("--root", root, "--restore", "--backup-dir", backup, "--lab", broken);
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(treeStats(join(root, broken)), before, "the restore puts the old lab back exactly");
});
