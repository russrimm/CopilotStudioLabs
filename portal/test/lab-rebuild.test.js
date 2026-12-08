import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Pictures: no shared library at all, so every lab shows exactly the pictures it holds itself, on any computer.
const LIBRARY = mkdtempSync(join(tmpdir(), "rebuild-library-"));
process.env.FEATURE_TOUR_SCREENSHOTS_DIR = LIBRARY;
process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const { generateLab } = await import("../lib/lab-builder/generator.js");
const { SAMPLE_LABS } = await import("./fixtures/training-labs.js");
const { deckThemeOf } = await import("../lib/lab-builder/deck-theme.js");
const { capturedImage } = await import("../lib/lab-builder/captured.js");
const rebuild = await import("../lib/lab-builder/lab-rebuild.js");
const swap = await import("../lib/lab-builder/lab-rebuild-swap.js");

const scratch = [];
function folder(label) {
  const dir = mkdtempSync(join(tmpdir(), `rebuild-${label}-`));
  scratch.push(dir);
  return dir;
}
after(() => {
  for (const dir of [...scratch, LIBRARY]) rmSync(dir, { recursive: true, force: true });
});

async function build(root, request) {
  const result = await generateLab({ ...request }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  assert.equal(result.status, "complete");
  return result.labId;
}

const readManifest = (root, id) => JSON.parse(readFileSync(join(root, id, "manifest.json"), "utf8"));
const writeManifest = (root, id, manifest) => writeFileSync(join(root, id, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

/** Make a lab look like one built before the credits fix: the Prerequisites never say Copilot Credits. */
function dropCreditsText(root, id) {
  const file = join(root, id, "index.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(/Copilot Credits/g, "capacity"));
}

// A real-looking screenshot: the PNG signature and enough bytes, not the generated "pending" picture.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(9000, 7)]);

const lab = {};
let oldRoot;
before(async () => {
  oldRoot = folder("labs");
  lab.broken = await build(oldRoot, SAMPLE_LABS.copilotHarness);
  dropCreditsText(oldRoot, lab.broken);
  lab.fresh = await build(oldRoot, SAMPLE_LABS.level100);
});

/** A copy of the old labs in a new folder, so each test changes its own. */
function copyRoot() {
  const root = folder("copy");
  for (const name of readdirSync(oldRoot)) swap.copyVerified(join(oldRoot, name), join(root, name));
  return root;
}

const noGenerate = () => {
  throw new Error("The generator must not be called here.");
};

test("flagged means a gap or a finding a rebuild fixes; not-rehearsed and catalog steps alone never flag a lab", () => {
  assert.deepEqual(rebuild.flagReasons({ rules: { "not-rehearsed": { severity: "polish" }, "catalog-steps-share": { severity: "note" }, "pending-picture": { severity: "polish" } } }), []);
  assert.deepEqual(rebuild.flagReasons({ rules: { "cut-off-step": { severity: "gap" } } }), ["cut-off-step"]);
  assert.deepEqual(rebuild.flagReasons({ rules: { "shared-agent-name": { severity: "polish" }, "not-rehearsed": { severity: "polish" } } }), ["shared-agent-name"]);

  const plan = rebuild.planRebuild({ root: oldRoot });
  const broken = plan.labs.find((row) => row.id === lab.broken);
  const fresh = plan.labs.find((row) => row.id === lab.fresh);
  assert.ok(broken.reasons.includes("credits-not-mentioned"));
  assert.equal(broken.action, "rebuild");
  assert.deepEqual(fresh.reasons, [], "a lab the current generator built is not flagged");
  assert.equal(fresh.action, "not-selected");
  assert.ok(fresh.before.rules["not-rehearsed"], "the fresh lab does have the not-rehearsed finding");

  assert.equal(rebuild.planRebuild({ root: oldRoot, which: "all" }).labs.filter((row) => row.action === "rebuild").length, 2);
  assert.equal(rebuild.planRebuild({ root: oldRoot, which: [lab.fresh] }).labs.find((row) => row.id === lab.fresh).action, "rebuild");
  assert.deepEqual(rebuild.planRebuild({ root: oldRoot, which: ["no-such-lab"] }).unknown, ["no-such-lab"]);
});

test("planning builds nothing and writes nothing", () => {
  const root = copyRoot();
  const before = swap.treeStats(root);
  const plan = rebuild.planRebuild({ root });
  assert.ok(rebuild.dryRunLines(plan.labs).length >= 1);
  assert.deepEqual(swap.treeStats(root), before);
  assert.equal(existsSync(join(root, "rebuild-state.json")), false);
});

test("a rebuild sends what the wizard would send: the saved choices, title, agent name, harness, level, theme, brand profile and notes survive", async () => {
  const root = folder("roundtrip");
  const id = await build(root, { ...SAMPLE_LABS.level100, title: "Contoso Round Trip Lab", agentName: "Orbit", deckTheme: "teal-amber", targetMinutes: 90 });
  const manifest = readManifest(root, id);
  manifest.customization = { version: 1, profileId: "brand-that-was-deleted", profileName: "Contoso", profileSnapshot: { id: "brand-that-was-deleted", name: "Contoso", primaryColor: "#112233" }, overrides: { tagline: "Hello" }, updatedAt: "2026-01-01T00:00:00.000Z" };
  manifest.notes = "Use in the March class.";
  writeManifest(root, id, manifest);
  dropCreditsText(root, id);

  const prepared = rebuild.prepareRebuild(readManifest(root, id));
  assert.equal(prepared.request.title, "Contoso Round Trip Lab");
  assert.equal(prepared.request.agentName, "Orbit");
  assert.equal(prepared.request.harness, "standard");
  assert.equal(prepared.request.level, 100);
  assert.equal(prepared.request.deckTheme, "teal-amber");
  assert.equal(prepared.request.includeCore, false);
  assert.ok(prepared.notes.some((note) => /no longer exists/.test(note)), "a deleted brand profile is reported");

  const out = folder("roundtrip-out");
  const entry = await rebuild.rebuildOne({ root, outDir: out, facts: rebuild.labFacts(root, id), before: rebuild.inspectLab(join(root, id)), flagged: [], options: {} });
  assert.equal(entry.outcome, "accepted", entry.why.join(" "));
  const next = readManifest(join(out, "labs"), id);
  assert.deepEqual(next.request, manifest.request);
  assert.equal(next.title, manifest.title);
  assert.deepEqual(next.options, manifest.options);
  assert.equal(deckThemeOf(next), "teal-amber");
  assert.deepEqual(next.customization, manifest.customization, "the brand profile and its overrides are kept, with the copy saved in the lab");
  assert.equal(next.notes, "Use in the March class.");
  assert.equal(next.rebuild.fromLabId, id);
  assert.match(next.rebuild.rebuiltAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(JSON.stringify(next.rebuild).includes("@"), false, "the rebuild record holds no personal data");
});

test("a lab written with AI is skipped and left alone", async () => {
  const root = copyRoot();
  const manifest = readManifest(root, lab.broken);
  manifest.options = { ...manifest.options, ai: { enabled: true, provider: "test", model: "test-model", scope: ["lab"] } };
  writeManifest(root, lab.broken, manifest);
  const before = swap.treeStats(join(root, lab.broken));
  const out = folder("ai-out");
  const plan = rebuild.planRebuild({ root, which: [lab.broken] });
  assert.equal(plan.labs.find((row) => row.id === lab.broken).action, "skip-ai");
  const { state } = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate: noGenerate } });
  assert.equal(state.labs[lab.broken].outcome, "skipped-ai");
  assert.match(state.labs[lab.broken].why[0], /--include-ai/);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), before);
});

test("a lab that cannot be rebuilt is left untouched and the reason is reported", async () => {
  const root = copyRoot();
  const before = swap.treeStats(join(root, lab.broken));
  const out = folder("fail-out");
  const plan = rebuild.planRebuild({ root, which: [lab.broken] });

  const thrown = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate: async () => { throw new Error("The model said no."); } } });
  assert.equal(thrown.state.labs[lab.broken].outcome, "failed");
  assert.match(thrown.state.labs[lab.broken].why[0], /The model said no/);

  const blocked = await rebuild.buildPhase({ root, outDir: folder("blocked-out"), plan: plan.labs, deps: { generate: async () => ({ status: "blocked", blockers: [{ code: "x", title: "Microsoft Learn is unreachable" }] }) }, options: { force: true } });
  assert.match(blocked.state.labs[lab.broken].why[0], /needs a person: Microsoft Learn is unreachable/);

  assert.deepEqual(swap.treeStats(join(root, lab.broken)), before, "a failed build never touches the lab");

  // A topic the catalog no longer has: the real generator refuses, and says what to do.
  const manifest = readManifest(root, lab.broken);
  manifest.request.features = [...manifest.request.features, "a-topic-that-was-removed"];
  writeManifest(root, lab.broken, manifest);
  const edited = swap.treeStats(join(root, lab.broken));
  const gone = await rebuild.buildPhase({ root, outDir: folder("gone-out"), plan: rebuild.planRebuild({ root, which: [lab.broken] }).labs });
  assert.equal(gone.state.labs[lab.broken].outcome, "failed");
  assert.match(gone.state.labs[lab.broken].why[0], /no longer has[\s\S]*Edit selections/);

  assert.equal(rebuild.applyPhase({ root, outDir: out, replacedDir: folder("replaced"), state: gone.state }).applied.length, 0);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), edited);
  assert.equal(existsSync(join(out, "labs", lab.broken)), false, "nothing half built is left behind");
});

test("a rebuilt lab that still has a gap is not swapped in", async () => {
  const root = copyRoot();
  const before = swap.treeStats(join(root, lab.broken));
  const out = folder("gap-out");
  const generate = async (request, options) => {
    const result = await generateLab(request, options);
    dropCreditsText(options.outputRoot, result.labId);
    return result;
  };
  const plan = rebuild.planRebuild({ root, which: [lab.broken] });
  const { state } = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate } });
  assert.equal(state.labs[lab.broken].outcome, "kept-old");
  assert.match(state.labs[lab.broken].why.join(" "), /still has \d+ gap finding/);
  const applied = rebuild.applyPhase({ root, outDir: out, replacedDir: folder("replaced"), state });
  assert.deepEqual(applied.applied, []);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), before);
});

test("an accepted lab keeps its id, the old lab is moved and not deleted, and a second run skips it", async () => {
  const root = copyRoot();
  const ids = readdirSync(root).sort();
  const old = swap.treeStats(join(root, lab.broken));
  const out = folder("apply-out");
  const replaced = folder("apply-replaced");
  let calls = 0;
  const generate = async (...args) => {
    calls += 1;
    return generateLab(...args);
  };
  const plan = rebuild.planRebuild({ root });
  const { state } = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate } });
  assert.equal(calls, 1, "only the flagged lab was built");
  assert.equal(state.labs[lab.broken].outcome, "accepted", state.labs[lab.broken].why.join(" "));
  assert.equal(state.labs[lab.broken].gradeBefore === state.labs[lab.broken].gradeAfter, false);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), old, "phase A never touches the labs folder");

  const applied = rebuild.applyPhase({ root, outDir: out, replacedDir: replaced, state });
  assert.deepEqual(applied.applied, [lab.broken]);
  assert.deepEqual(readdirSync(root).sort(), ids, "the same lab ids are in the folder: no id changed and nothing is left over");
  assert.equal(readManifest(root, lab.broken).rebuild.fromLabId, lab.broken);
  assert.equal(rebuild.inspectLab(join(root, lab.broken)).gaps, 0, "the lab in the folder now has no gap");
  assert.deepEqual(swap.treeStats(join(replaced, lab.broken)), old, "the old lab is whole in the replaced folder");
  assert.equal(readdirSync(root).some((name) => name.startsWith(swap.TEMP_PREFIX)), false);

  // Resume: the same plan builds nothing more, and the swapped lab is now reported as already rebuilt.
  const again = await rebuild.buildPhase({ root, outDir: out, plan: rebuild.planRebuild({ root, which: [lab.broken] }).labs, deps: { generate: noGenerate } });
  assert.equal(again.state.labs[lab.broken].outcome, "applied");
  assert.equal(rebuild.planRebuild({ root, which: [lab.broken] }).labs.find((row) => row.id === lab.broken).action, "already-rebuilt");
  assert.equal(rebuild.planRebuild({ root, which: [lab.broken], force: true }).labs.find((row) => row.id === lab.broken).action, "rebuild");
});

test("a stop request lets the lab in progress finish, starts no more, and a second run continues", async () => {
  const root = copyRoot();
  const out = folder("stop-out");
  let calls = 0;
  const generate = async (...args) => {
    calls += 1;
    return generateLab(...args);
  };
  const plan = rebuild.planRebuild({ root, which: "all" });
  const first = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate }, control: { shouldStop: () => calls >= 1 } });
  assert.equal(first.stopped, true);
  assert.equal(calls, 1);
  assert.equal(Object.keys(first.state.labs).length, 1, "one lab finished and the report can be written");

  const second = await rebuild.buildPhase({ root, outDir: out, plan: plan.labs, deps: { generate } });
  assert.equal(second.stopped, false);
  assert.equal(calls, 2, "the lab built before the stop is not built again");
  assert.equal(Object.keys(second.state.labs).length, 2);
});

test("a lab someone edited after its rebuild is not swapped", async () => {
  const root = copyRoot();
  const out = folder("edited-out");
  const { state } = await rebuild.buildPhase({ root, outDir: out, plan: rebuild.planRebuild({ root }).labs });
  writeFileSync(join(root, lab.broken, "extra-note.txt"), "added by hand");
  const applied = rebuild.applyPhase({ root, outDir: out, replacedDir: folder("replaced"), state });
  assert.deepEqual(applied.applied, []);
  assert.match(applied.refused[0].why, /changed after it was rebuilt/);
  assert.equal(existsSync(join(root, lab.broken, "extra-note.txt")), true);
});

test("the old lab's own real pictures are carried into the rebuilt lab", async () => {
  const root = copyRoot();
  const markdown = readFileSync(join(root, lab.broken, "index.md"), "utf8");
  const name = markdown.match(/assets\/([A-Za-z0-9][A-Za-z0-9._-]*\.png)/)[1];
  writeFileSync(join(root, lab.broken, "assets", name), PNG);
  const before = rebuild.inspectLab(join(root, lab.broken));
  assert.equal(before.pictures.own, 1);

  const out = folder("pictures-out");
  const { state } = await rebuild.buildPhase({ root, outDir: out, plan: rebuild.planRebuild({ root, which: [lab.broken] }).labs });
  const entry = state.labs[lab.broken];
  assert.equal(entry.outcome, "accepted", entry.why.join(" "));
  assert.ok(capturedImage(join(out, "labs", lab.broken, "assets"), name), "the picture is in the rebuilt lab");
  assert.ok(entry.picturesAfter.own >= entry.picturesBefore.own);
  assert.match(entry.notes.join(" "), /Carried 1/);
});

test("evaluateRebuild accepts a better lab and names every way a rebuild can be worse", () => {
  const pictures = { total: 6, own: 3, shown: 3, pending: 3 };
  const rule = (severity, count = 1) => ({ severity, count });
  const base = { rules: { "pending-picture": rule("polish"), "not-rehearsed": rule("polish") }, gaps: 0, quizQuestions: 4, pictures };
  const good = { oldModuleIds: ["a", "b", "c"], newModuleIds: ["a", "b", "c"], oldTitle: "T", newTitle: "T", oldProfileId: "p", newProfileId: "p" };
  const check = (changes) => rebuild.evaluateRebuild({ before: base, after: base, ...good, ...changes });

  assert.equal(check({}).accepted, true);
  assert.equal(check({ after: { ...base, rules: { ...base.rules, "shared-agent-name": rule("polish") } } }).accepted, false, "a new finding rule");
  assert.equal(check({ after: { ...base, rules: { ...base.rules, "unverified": rule("note") } } }).accepted, true, "a new note is not a finding");
  assert.equal(check({ after: { ...base, gaps: 1, rules: { ...base.rules, "cut-off-step": rule("gap") } } }).accepted, false, "a gap");
  assert.equal(check({ after: { ...base, pictures: { ...pictures, shown: 2 } } }).accepted, false, "fewer real pictures");
  assert.equal(check({ after: { ...base, pictures: { ...pictures, own: 2 } } }).accepted, false, "fewer of the lab's own pictures");
  assert.equal(check({ newProfileId: "other" }).accepted, false, "another brand profile");
  assert.equal(check({ newTitle: "Other" }).accepted, false, "another title");
  assert.equal(check({ newModuleIds: ["a", "c", "b"] }).accepted, false, "a reordered module list");
  assert.equal(check({ newModuleIds: ["a", "b", "c", "d"] }).accepted, false, "an added module");
  const dropped = check({ newModuleIds: ["a", "c"], after: { ...base, quizQuestions: 3 } });
  assert.equal(dropped.accepted, true, "a dropped module is allowed");
  assert.equal(dropped.differences.length, 2, "and reported, with the missing quiz question");

  const checks = (problems) => ({ office: { problems }, decks: { hard: 0, fidelityFailed: 0 }, documents: { problems: 0 } });
  assert.equal(check({ checksBefore: checks(2), checksAfter: checks(2) }).accepted, true, "a problem both labs share does not block");
  assert.equal(check({ checksBefore: checks(2), checksAfter: checks(3) }).accepted, false, "a new Office problem blocks");

  // A copied library picture whose harness is not recorded is the generator's own behavior, so it is allowed for each newly held picture.
  const copied = { ...base, rules: { ...base.rules, "harness-not-recorded": rule("polish", 2) }, pictures: { ...pictures, own: 5 } };
  assert.equal(check({ after: copied }).accepted, true);
  assert.equal(check({ after: { ...copied, pictures } }).accepted, false);
});

test("a backup is proven by file count and size, reused when it still checks out, and refused when it was changed or is in the wrong place", () => {
  const root = copyRoot();
  const backupDir = join(folder("backup"), "b");
  const made = swap.createBackup({ root, backupDir });
  assert.equal(made.created, true);
  assert.equal(made.files, swap.treeStats(root).files);
  assert.equal(made.bytes, swap.treeStats(root).bytes);
  assert.equal(swap.verifyBackup(backupDir).ok, true);
  assert.equal(swap.createBackup({ root, backupDir }).created, false, "a finished backup is reused");
  assert.match(swap.restoreCommand({ backupDir, root }), /robocopy/);

  assert.throws(() => swap.createBackup({ root, backupDir: join(root, "inside") }), /outside/);
  const other = folder("not-empty");
  writeFileSync(join(other, "something.txt"), "x");
  assert.throws(() => swap.createBackup({ root, backupDir: other }), /not empty/);

  writeFileSync(join(backupDir, "generated-labs", lab.broken, "index.md"), "changed");
  assert.equal(swap.verifyBackup(backupDir).ok, false);
  assert.throws(() => swap.createBackup({ root, backupDir }), /does not match/);
});

test("a swap that cannot start changes nothing, a cut-off swap is put back, and a restore brings the old lab back", () => {
  const root = copyRoot();
  const before = swap.treeStats(join(root, lab.broken));
  const empty = folder("not-a-lab");
  const refused = swap.swapLabIn({ root, id: lab.broken, newDir: empty, replacedDir: folder("replaced") });
  assert.equal(refused.ok, false);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), before);

  // A lab left aside by a swap that stopped before the new one was in place is put back.
  const fresh = swap.treeStats(join(root, lab.fresh));
  swap.copyVerified(join(root, lab.fresh), join(root, `${swap.TEMP_PREFIX}old-${lab.fresh}`));
  rmSync(join(root, lab.fresh), { recursive: true });
  const recovered = swap.recoverInterruptedSwaps(root);
  assert.deepEqual(recovered.restored, [lab.fresh]);
  assert.deepEqual(swap.treeStats(join(root, lab.fresh)), fresh);

  // One left aside after the new lab was put in place is reported and kept, and blocks the next swap of that lab.
  const aside = join(root, `${swap.TEMP_PREFIX}old-${lab.broken}`);
  swap.copyVerified(join(root, lab.broken), aside);
  assert.deepEqual(swap.recoverInterruptedSwaps(root), { restored: [], leftover: [aside] });
  assert.equal(swap.swapLabIn({ root, id: lab.broken, newDir: join(root, lab.fresh), replacedDir: folder("replaced") }).ok, false);
  assert.equal(existsSync(aside), true, "nothing is deleted");
  rmSync(aside, { recursive: true });
  const backupDir = join(folder("restore-backup"), "b");
  swap.createBackup({ root, backupDir });
  writeFileSync(join(root, lab.broken, "index.md"), "damaged");
  const restored = swap.restoreFromBackup({ root, backupDir, ids: [lab.broken], replacedDir: folder("restore-replaced") });
  assert.deepEqual(restored.restored, [lab.broken]);
  assert.deepEqual(swap.treeStats(join(root, lab.broken)), before);
});
