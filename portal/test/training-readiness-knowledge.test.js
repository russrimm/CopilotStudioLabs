/**
 * Training readiness, knowledge canary (docs/training-readiness-top-10.md, item 4): a sample file whose one phrase exists
 * nowhere else, the question that asks for it, the walkthrough for when the agent does not return it, the administrator
 * items, and the trainer's checks. The phrase must be the same in the ZIP's sample file, the facilitator guide, and the
 * administrator guide. Every case fails without the change.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import { generateLab } from "../lib/lab-builder/generator.js";
import { exportGeneratedLab } from "../lib/exporter.js";
import { buildAdminPrerequisites } from "../lib/lab-builder/admin-prereqs.js";
import { buildAdministratorSetupGuide, renderAdministratorSetupGuideMarkdown } from "../lib/lab-builder/admin-guide.js";
import { buildPrerequisitesChecklist, leakedBuilderContent, renderPrerequisitesChecklistMarkdown } from "../lib/lab-builder/prereq-checklist.js";
import { buildFacilitatorGuideModel, renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { buildModuleSampleFiles } from "../lib/lab-builder/module-samples.js";
import { CANARY_DESCRIPTION_PREFIX, canaryForLab, isCanaryModule } from "../lib/lab-builder/knowledge-canary.js";
import { readinessAdminItems, readinessT24Items, readinessWalkthroughs } from "../lib/lab-builder/readiness-content.js";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const NOW = new Date("2026-12-07T12:00:00Z");
const TITLE = "A knowledge source says Ready but the agent answers nothing";
const cleanups = [];
const labs = {};
let root = "";

before(async () => {
  root = join(mkdtempSync(join(tmpdir(), "readiness-knowledge-")), "labs");
  cleanups.push(() => rmSync(join(root, ".."), { recursive: true, force: true }));
  mkdirSync(root, { recursive: true });
  const build = (request) => generateLab({ industry: "retail", includeCore: false, ...request }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  labs.std = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint", "publish-agent"] });
  labs.files = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-files-web"] });
  labs.mc = await build({ products: ["copilot-studio"], harness: "microsoft-copilot", features: ["mc-create-agent", "mc-knowledge"] });
  labs.none = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "publish-agent"] });
  labs.aihub = await build({ products: ["power-platform-ai-hub"], features: ["learn-ai-builder-use-model"] });
});

after(() => {
  for (const fn of cleanups.reverse()) {
    try {
      fn();
    } catch {
      /* best effort */
    }
  }
});

const labOf = (key) => ({
  dir: labs[key].outputDir,
  labId: labs[key].labId,
  manifest: JSON.parse(readFileSync(join(labs[key].outputDir, "manifest.json"), "utf8")),
  markdown: readFileSync(join(labs[key].outputDir, "index.md"), "utf8"),
});

const itemsOf = (model) => model.sections.flatMap((s) => s.items);

async function zipEntries(labId) {
  const chunks = [];
  const sink = new Writable({
    write(chunk, _enc, done) {
      chunks.push(chunk);
      done();
    },
  });
  await exportGeneratedLab(root, labId, {}, sink, { formats: "html" });
  return readZipStrict(Buffer.concat(chunks), { opc: false }).entries;
}

test("the canary is the same for the same lab, differs between labs, ignores the title, and holds its phrase once", () => {
  const a = canaryForLab({ slug: "lab-alpha", title: "One title" });
  assert.deepEqual(canaryForLab({ slug: "lab-alpha", title: "A different title" }), a, "derived from the lab id only");
  assert.notEqual(canaryForLab({ slug: "lab-beta" }).phrase, a.phrase);
  assert.match(a.phrase, /^[A-Z][a-z]+ [A-Z][a-z]+ \d{4}$/);
  assert.equal(a.content.split(a.phrase).length - 1, 1, "the file states the phrase exactly once");
  assert.ok(a.content.includes(a.question) && a.description.includes(a.question) && a.description.includes(a.phrase));
  assert.ok(a.description.startsWith(CANARY_DESCRIPTION_PREFIX));
  assert.ok(["knowledge-sharepoint", "knowledge-files-web", "knowledge-tuning", "mc-knowledge"].every((id) => isCanaryModule({ id })));
  assert.ok(!["knowledge-dataverse", "knowledge-public-websites", "create-agent", "cc-knowledge"].some((id) => isCanaryModule({ id })));
});

test("a file or SharePoint knowledge module gets the canary file, and the phrase is in no other sample file of the module", () => {
  const { manifest } = labOf("std");
  const canary = canaryForLab(manifest);
  for (const id of ["knowledge-sharepoint", "knowledge-files-web", "knowledge-tuning", "mc-knowledge"]) {
    const files = buildModuleSampleFiles({ id, name: "Knowledge", order: 2 }, { manifest });
    const holders = files.filter((f) => f.content.includes(canary.phrase) || f.description.includes(canary.phrase));
    const canaryFile = files.find((f) => f.description.startsWith(CANARY_DESCRIPTION_PREFIX));
    assert.ok(canaryFile, `${id} has the canary file`);
    assert.match(canaryFile.filename, /-knowledge-canary\.md$/);
    assert.ok(canaryFile.content.includes(canary.phrase));
    const readme = files.find((f) => f.filename === "README.txt");
    assert.ok(readme.content.includes(canaryFile.filename) && readme.content.includes(canary.question), `${id}: the README names the file and the question`);
    assert.deepEqual(holders.map((f) => f.filename).sort(), [canaryFile.filename, "README.txt"].sort(), `${id}: only the canary file and the README that lists it hold the phrase`);
  }
  for (const id of ["knowledge-dataverse", "create-agent", "publish-agent"]) {
    assert.ok(!buildModuleSampleFiles({ id, name: "Other", order: 2 }, { manifest }).some((f) => f.description.startsWith(CANARY_DESCRIPTION_PREFIX)), `${id} gets no canary`);
  }
});

test("the ZIP's sample file, the facilitator guide, and the administrator guide carry the same phrase", async () => {
  const std = labOf("std");
  const canary = canaryForLab(std.manifest);
  const entries = await zipEntries(std.labId);
  const canaryEntry = [...entries].filter(([name]) => /sample-files\/.*-knowledge-canary\.md$/.test(name));
  assert.equal(canaryEntry.length, 1, "one knowledge module, one canary file in the ZIP");
  assert.ok(canaryEntry[0][1].toString("utf8").includes(canary.phrase));

  const facilitator = renderFacilitatorGuideMarkdown(std.dir);
  const guideMd = renderAdministratorSetupGuideMarkdown(buildAdministratorSetupGuide({ manifest: std.manifest, markdown: std.markdown, now: NOW }));
  for (const [name, text] of [["facilitator guide", facilitator], ["administrator guide", guideMd]]) {
    assert.ok(text.includes(canary.phrase), `the ${name} names the phrase`);
    assert.ok(text.includes(canary.question), `the ${name} names the question`);
  }
  assert.ok(facilitator.includes("-knowledge-canary.md"), "the facilitator guide names the file as the lab writes it");
});

test("the administrator items follow the knowledge modules: four for SharePoint knowledge, two for file knowledge, none without a knowledge module", () => {
  const ids = (key) => {
    const { manifest, markdown } = labOf(key);
    const admin = buildAdminPrerequisites({ manifest, markdown });
    return ["connectors", "dlpAndAcp", "environmentSettings", "tenantAndCloud"].flatMap((group) => admin[group].map((item) => item.id));
  };
  const SP = ["restricted-sharepoint-search-off", "attendee-test-account-without-site-access"];
  const ALWAYS = ["dataverse-search-for-knowledge", "knowledge-sample-files-unprotected"];
  const std = ids("std");
  for (const id of [...SP, ...ALWAYS]) assert.equal(std.filter((x) => x === id).length, 1, `std: ${id} once`);
  const files = ids("files");
  for (const id of [...SP, ...ALWAYS]) assert.ok(files.includes(id), `files: ${id} (the lab recaps SharePoint knowledge, so it is a SharePoint lab)`);
  for (const key of ["none", "aihub"]) for (const id of [...SP, ...ALWAYS]) assert.ok(!ids(key).includes(id), `${key}: no ${id}`);
  assert.ok(ids("mc").includes("dataverse-search-for-knowledge"));
  // File knowledge with no SharePoint site needs only the file items.
  const fileOnly = readinessAdminItems({ modules: [{ id: "knowledge-files-web", name: "File uploads", product: "copilot-studio" }], harnessList: ["standard"], hasCopilotStudio: true, sharepointModules: [] }).map((i) => i.entry.id);
  for (const id of ALWAYS) assert.ok(fileOnly.includes(id));
  for (const id of SP) assert.ok(!fileOnly.includes(id));

  const { manifest, markdown } = labOf("std");
  const roles = { "restricted-sharepoint-search-off": "sharepoint-admin", "attendee-test-account-without-site-access": "workshop-host", "dataverse-search-for-knowledge": "power-platform-admin", "knowledge-sample-files-unprotected": "content-owner" };
  const checklist = buildPrerequisitesChecklist({ manifest, markdown, now: NOW });
  const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
  for (const model of [checklist, guide]) {
    const items = itemsOf(model);
    for (const [id, role] of Object.entries(roles)) {
      const item = items.find((i) => i.adminId === id);
      assert.ok(item, `${id} is in the document`);
      assert.equal(item.role, role);
      assert.ok(item.why.length > 30 && item.check.length > 60, `${id} has a why and a way to check`);
      const links = [...item.check.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]);
      assert.ok(links.length >= 1 && links.every((u) => u.startsWith("https://learn.microsoft.com/")), `${id} links only to Learn`);
      assert.match(item.learn.url, /^https:\/\/learn\.microsoft\.com\//);
    }
  }
  assert.match(itemsOf(checklist).find((i) => i.adminId === "knowledge-sample-files-unprotected").text, /7 MB.*200 MB/);
  assert.deepEqual(leakedBuilderContent(renderPrerequisitesChecklistMarkdown(checklist)), []);
  assert.deepEqual(leakedBuilderContent(renderAdministratorSetupGuideMarkdown(guide)), []);
});

test("the knowledge walkthrough has one row per check Learn confirms, and fewer rows when the lab uses no SharePoint site", () => {
  const walkthrough = (key) => {
    const { manifest, markdown } = labOf(key);
    return buildAdministratorSetupGuide({ manifest, markdown, now: NOW }).walkthroughs.find((w) => w.id === "knowledge");
  };
  const std = walkthrough("std");
  assert.equal(std.title, TITLE);
  assert.equal(std.steps.length, 7);
  const all = JSON.stringify(std);
  for (const needle of ["Restricted SharePoint Search", "7 MB", "200 MB", "Re-index site", "35,000", "top three search results", "no results and no error", "Knowledge sources for agents setting", "I'm not sure how to help with that"]) {
    assert.ok(all.includes(needle), `mentions ${needle}`);
  }
  assert.ok(std.steps.every((s) => s.doThis && s.expect && s.ifNot));
  assert.ok(std.sources.every((s) => s.url.startsWith("https://learn.microsoft.com/")));
  assert.doesNotMatch(all, /indexing (?:takes|can take) \d|within \d+ (?:minutes|hours) of upload/i, "Learn gives no indexing time, so none is stated");

  const files = readinessWalkthroughs({
    products: ["copilot-studio"],
    harnesses: ["standard"],
    modules: [{ id: "knowledge-files-web", name: "File uploads", product: "copilot-studio" }],
    sharepoint: false,
    canary: canaryForLab({ slug: "no-site" }),
  }).find((w) => w.id === "knowledge");
  assert.equal(files.steps.length, 4, "no SharePoint rows without a SharePoint site");
  assert.match(JSON.stringify(files), /up to 512 MB/);
  assert.doesNotMatch(JSON.stringify(files), /Restricted SharePoint Search|search bar/);
  assert.equal(walkthrough("none"), undefined);
  assert.equal(walkthrough("aihub"), undefined);
});

test("the facilitator guide adds the canary to the SharePoint checks (or the T-24h list without a site), names plan B, and prints the walkthrough", () => {
  const std = buildFacilitatorGuideModel(labOf("std").dir);
  const steps = std.readinessRunbook.sharepointReadiness.verificationSteps.join("\n");
  const canary = canaryForLab(labOf("std").manifest);
  assert.match(steps, /Restricted SharePoint Search is not turned on/);
  assert.match(steps, /no encrypting sensitivity label, no Double Key Encryption, no password/);
  assert.match(steps, new RegExp(`search for the code "${canary.phrase}"`));
  assert.match(steps, /Knowledge canary: with the attendee test account/);
  assert.match(steps, /Plan B: keep the verification file \(.*-knowledge-canary\.md\) and the same sample documents ready to upload directly to the agent/);
  assert.ok(!std.readinessRunbook.twentyFourHourChecklist.some((line) => line.startsWith("Knowledge canary")), "a SharePoint lab keeps the canary in the SharePoint block");

  // A lab with no SharePoint site has no SharePoint block, so the canary lines go on the T-24h list.
  const t24 = readinessT24Items({
    products: ["copilot-studio"],
    harnesses: ["standard"],
    modules: [{ id: "knowledge-files-web", name: "File uploads", product: "copilot-studio" }],
    sharepoint: false,
    canary: canary,
    canaryFile: "team-knowledge-canary.md",
  }).join("\n");
  assert.match(t24, /Knowledge canary: with the attendee test account/);
  assert.match(t24, /\(team-knowledge-canary\.md\)/);
  assert.match(t24, /Plan B/);
  assert.doesNotMatch(t24, /Restricted SharePoint Search/);
  for (const text of [renderFacilitatorGuideMarkdown(labOf("std").dir), renderFacilitatorGuideHtml(labOf("std").dir)]) {
    assert.ok(text.includes(`Walkthrough: ${TITLE}`));
    assert.ok(text.includes(canary.phrase));
  }
  const none = buildFacilitatorGuideModel(labOf("none").dir);
  assert.ok(!none.readinessRunbook.walkthroughs.some((w) => w.id === "knowledge"));
  const hub = buildFacilitatorGuideModel(labOf("aihub").dir);
  assert.ok(!hub.readinessRunbook.twentyFourHourChecklist.some((line) => line.includes("Knowledge canary")));
});
