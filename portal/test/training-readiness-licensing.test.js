/**
 * Training readiness, licensing and credits (docs/training-readiness-top-10.md, items 1 and 2).
 *
 * Builds real labs into a throwaway folder and checks the corrected licensing text, the administrator items, the
 * walkthroughs in the administrator guide and the facilitator guide, the credit budget, the trainer's T-24h checks,
 * and the two lab-gate rules (credits-not-mentioned and trial-publish-claim). Every case fails without the change.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { generateLab } from "../lib/lab-builder/generator.js";
import { buildAdminPrerequisites } from "../lib/lab-builder/admin-prereqs.js";
import { buildAdministratorSetupGuide, renderAdministratorSetupGuideMarkdown } from "../lib/lab-builder/admin-guide.js";
import { renderAdministratorSetupGuideHtml } from "../lib/lab-builder/admin-guide-html.js";
import { renderAdministratorSetupGuidePdfMarkdown } from "../lib/lab-builder/admin-guide-pdf.js";
import { renderAdministratorSetupGuideDocxBuffer } from "../lib/lab-builder/admin-guide-docx.js";
import { buildPrerequisitesChecklist, leakedBuilderContent, renderPrerequisitesChecklistMarkdown } from "../lib/lab-builder/prereq-checklist.js";
import { buildFacilitatorGuideModel, renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { scanLabMarkdown } from "../lib/lab-builder/lab-gate.js";
import { describeReadiness, isPublishModule, readinessWalkthroughs } from "../lib/lab-builder/readiness-content.js";
import { checkDocxPackage, readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const here = dirname(fileURLToPath(import.meta.url));
const NOW = new Date("2026-12-07T12:00:00Z");
const OLD_SENTENCE = "is enough for everything here";
const cleanups = [];
const labs = {};

const tmp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

before(async () => {
  const root = join(tmp("readiness-licensing-"), "labs");
  mkdirSync(root, { recursive: true });
  const build = (request) => generateLab({ industry: "retail", includeCore: false, ...request }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  labs.mc = await build({ products: ["copilot-studio"], harness: "microsoft-copilot", features: ["mc-create-agent", "mc-preview-test", "mc-evaluate", "mc-publish-agent"] });
  labs.std = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint", "publish-agent", "channel-teams"] });
  labs.stdNoPublish = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint"] });
  labs.stdPrompt = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "prompt-tools"] });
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
  manifest: JSON.parse(readFileSync(join(labs[key].outputDir, "manifest.json"), "utf8")),
  markdown: readFileSync(join(labs[key].outputDir, "index.md"), "utf8"),
});

const adminIds = (key) => {
  const { manifest, markdown } = labOf(key);
  const admin = buildAdminPrerequisites({ manifest, markdown });
  return ["connectors", "dlpAndAcp", "environmentSettings", "tenantAndCloud"].flatMap((group) => admin[group].map((item) => item.id));
};

const NEW_PUBLISH_IDS = ["copilot-studio-authors-group", "publish-bots-with-ai-features", "no-copilot-studio-viral-trial"];

test("the free-trial sentence is gone: a trial can create and test but cannot publish, and the billing link is the licensing page", () => {
  for (const file of ["composer.js", "products.json"]) {
    assert.ok(!readFileSync(join(here, "..", "lib", "lab-builder", file), "utf8").includes(OLD_SENTENCE), `${file} no longer says a trial is enough`);
  }
  for (const key of ["std", "mc"]) {
    const { markdown } = labOf(key);
    assert.ok(!markdown.includes(OLD_SENTENCE), `${key}: the lab does not say a trial is enough`);
    assert.match(markdown, /you cannot publish an agent with a trial/);
    assert.match(markdown, /\(https:\/\/learn\.microsoft\.com\/microsoft-copilot-studio\/billing-licensing\)/);
    assert.ok(!markdown.includes("agent-usage-estimator"), `${key}: the licensing link is not the usage estimator page`);
  }
});

test("a Microsoft Copilot harness lab tells learners the environment needs Copilot Credits; a Standard lab with publish steps says billing starts after publishing", () => {
  const prerequisites = (markdown) => /## Prerequisites[\s\S]*?(?=\n## )/.exec(markdown)[0];
  assert.match(prerequisites(labOf("mc").markdown), /\*\*Copilot Credits\.\*\* On the Microsoft Copilot harness, creating, previewing, testing, and evaluating an agent spend Copilot Credits from the first build/);
  assert.match(prerequisites(labOf("std").markdown), /\*\*Copilot Credits\.\*\* On the Standard harness, billing starts after you publish/);
  assert.doesNotMatch(prerequisites(labOf("stdNoPublish").markdown), /Copilot Credits/, "a Standard lab with no publish step is not told about credits it never spends");
  assert.doesNotMatch(prerequisites(labOf("aihub").markdown), /On the Microsoft Copilot harness/, "other products are untouched");
});

test("the gate flags a Microsoft Copilot harness lab whose Prerequisites never say Copilot Credits, and not one that does", () => {
  const { manifest, markdown } = labOf("mc");
  const ids = manifest.modules.map((m) => m.id);
  const scan = (text) => scanLabMarkdown(text, { manifest, moduleIds: ids });
  assert.ok(!scan(markdown).findings.some((f) => f.code === "credits-not-mentioned"), "a freshly built lab is clean");
  const stripped = markdown.split("\n").filter((line) => !line.startsWith("- **Copilot Credits.**")).join("\n");
  assert.notEqual(stripped, markdown);
  const found = scan(stripped).findings.find((f) => f.code === "credits-not-mentioned");
  assert.ok(found, "the missing mention is reported");
  assert.equal(found.severity, "gap");
  assert.match(found.message, /Prerequisites never mention Copilot Credits/);
  // A Standard lab, and a hand-written lab, are not held to the rule.
  const std = labOf("std");
  assert.ok(!scanLabMarkdown(std.markdown.replace(/Copilot Credits/g, "credits"), { manifest: std.manifest, moduleIds: std.manifest.modules.map((m) => m.id) }).findings.some((f) => f.code === "credits-not-mentioned"));
  assert.ok(!scanLabMarkdown(stripped, {}).findings.some((f) => f.code === "credits-not-mentioned"));
});

test("the gate flags a lab with a publish module that says a free trial is enough", () => {
  const { manifest, markdown } = labOf("std");
  const ids = manifest.modules.map((m) => m.id);
  assert.ok(ids.some((id) => isPublishModule({ id })), "the lab has a publish module");
  const claim = markdown.replace(/A free trial lets you create agents[^\n]*?pay-as-you-go billing/, "A free trial is enough for everything here");
  assert.notEqual(claim, markdown);
  const found = scanLabMarkdown(claim, { manifest, moduleIds: ids }).findings.find((f) => f.code === "trial-publish-claim");
  assert.ok(found, "the claim is reported");
  assert.equal(found.severity, "gap");
  assert.match(found.message, /a trial cannot publish an agent/);
  assert.ok(!scanLabMarkdown(markdown, { manifest, moduleIds: ids }).findings.some((f) => f.code === "trial-publish-claim"), "the corrected text is clean");
  const noPublish = labOf("stdNoPublish");
  const noPublishClaim = noPublish.markdown.replace(/A free trial lets you create agents[^\n]*?pay-as-you-go billing/, "A free trial is enough for everything here");
  assert.notEqual(noPublishClaim, noPublish.markdown);
  assert.ok(!scanLabMarkdown(noPublishClaim, { manifest: noPublish.manifest, moduleIds: noPublish.manifest.modules.map((m) => m.id) }).findings.some((f) => f.code === "trial-publish-claim"), "a lab with no publish module is not held to it");
});

test("the administrator items follow the harness and the publish modules, and credits are never listed twice", () => {
  const mc = adminIds("mc");
  assert.ok(mc.includes("copilot-credits-class-environment"));
  for (const id of [...NEW_PUBLISH_IDS, "copilot-studio-tenant-licensing"]) assert.ok(!mc.includes(id), `Microsoft Copilot harness only: ${id} is a Standard-harness cause on Learn`);

  const std = adminIds("std");
  for (const id of ["copilot-credits-class-environment", "copilot-studio-tenant-licensing", ...NEW_PUBLISH_IDS]) assert.equal(std.filter((x) => x === id).length, 1, `${id} once`);

  const noPublish = adminIds("stdNoPublish");
  assert.ok(noPublish.includes("copilot-studio-tenant-licensing") && noPublish.includes("copilot-credits-class-environment"));
  for (const id of NEW_PUBLISH_IDS) assert.ok(!noPublish.includes(id), `no publish module, so no ${id}`);

  const prompt = adminIds("stdPrompt");
  assert.equal(prompt.filter((id) => /credits/.test(id)).length, 1, "the prompt module's old credits item is folded into the workshop item");
  assert.ok(prompt.includes("copilot-credits-class-environment"));

  const hub = adminIds("aihub");
  assert.equal(hub.filter((id) => /credits/.test(id)).length, 1, "an AI hub lab keeps its one existing credits item");
  assert.ok(hub.includes("copilot-credits-ai-builder-capacity"));
  for (const id of [...NEW_PUBLISH_IDS, "copilot-studio-tenant-licensing", "copilot-credits-class-environment"]) assert.ok(!hub.includes(id));

  const status = (key, id) => {
    const { manifest, markdown } = labOf(key);
    const admin = buildAdminPrerequisites({ manifest, markdown });
    return [...admin.environmentSettings, ...admin.tenantAndCloud].find((item) => item.id === id).status;
  };
  assert.equal(status("mc", "copilot-credits-class-environment"), "Required");
  assert.equal(status("std", "copilot-credits-class-environment"), "Required if learners publish agents");
});

test("the checklist and the administrator guide say each item once, with a way to check it and only Learn links", () => {
  for (const key of ["mc", "std"]) {
    const { manifest, markdown } = labOf(key);
    const checklist = buildPrerequisitesChecklist({ manifest, markdown, now: NOW });
    const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
    const expected = ["copilot-credits-class-environment", ...(key === "std" ? [...NEW_PUBLISH_IDS, "copilot-studio-tenant-licensing"] : [])];
    for (const model of [checklist.sections, guide.sections]) {
      const items = model.flatMap((s) => s.items);
      for (const id of expected) {
        const hits = items.filter((i) => i.adminId === id);
        assert.equal(hits.length, 1, `${key}: ${id} appears once`);
        assert.ok(hits[0].why.length > 30 && hits[0].check.length > 60, `${id} has a why and a way to check`);
        assert.match(hits[0].learn?.url ?? "", /^https:\/\/learn\.microsoft\.com\//);
        const links = [...hits[0].check.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]);
        assert.ok(links.length >= 1 && links.every((u) => u.startsWith("https://learn.microsoft.com/")), `${id} check links only to Learn`);
      }
    }
    assert.deepEqual(leakedBuilderContent(renderPrerequisitesChecklistMarkdown(checklist)), []);
    assert.deepEqual(leakedBuilderContent(renderAdministratorSetupGuideMarkdown(guide)), []);
  }
  const { manifest, markdown } = labOf("std");
  const authors = buildAdministratorSetupGuide({ manifest, markdown, now: NOW }).sections.flatMap((s) => s.items).find((i) => i.adminId === "copilot-studio-authors-group");
  assert.match(authors.condition, /^Only if attendees rely on pay-as-you-go billing/);
  assert.deepEqual(authors.steps.slice(0, 2), ["Open the Power Platform admin center.", "Go to Manage > Tenant settings > Copilot Studio authors."]);
});

const officeText = (buffer) =>
  [...readZipStrict(buffer).entries]
    .filter(([name]) => /^word\/document\.xml$/.test(name))
    .map(([, data]) => [...data.toString("utf8").matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(""))
    .join("\n")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

test("the administrator guide carries the credits and publish walkthroughs in every format, and an AI hub lab carries none", () => {
  const { manifest, markdown } = labOf("std");
  const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
  assert.deepEqual(guide.walkthroughs.map((w) => w.id), ["credits", "publish", "policy", "knowledge"]);
  for (const walkthrough of guide.walkthroughs) {
    assert.ok(walkthrough.steps.length >= 4);
    for (const step of walkthrough.steps) assert.ok(step.doThis && step.expect && step.ifNot, `row ${step.n} has what to do, what to expect, and what to do if not`);
    assert.ok(walkthrough.detectEarly.length === 3 && walkthrough.sources.every((s) => s.url.startsWith("https://learn.microsoft.com/")));
  }
  const md = renderAdministratorSetupGuideMarkdown(guide);
  const html = renderAdministratorSetupGuideHtml(guide).replace(/<[^>]+>/g, " ");
  const docx = renderAdministratorSetupGuideDocxBuffer(guide);
  assert.deepEqual(checkDocxPackage(docx), []);
  const pdfMd = renderAdministratorSetupGuidePdfMarkdown(guide);
  const texts = { md, html, docx: officeText(docx), pdf: pdfMd };
  for (const [format, text] of Object.entries(texts)) {
    for (const needle of ["Walkthroughs: prove it works, and fix it fast", "Copilot Credits are missing, unassigned, or used up", "A learner cannot create or publish", "If it does not match", "Manage Capacity", "Copilot Studio authors", "error 7604"]) {
      assert.ok(text.includes(needle) || text.includes(needle.replace("error 7604", "7604")), `${format} contains "${needle}"`);
    }
    assert.doesNotMatch(text, /\bStep \d+\b/, `${format}: rows are named "row N", never "step N"`);
    assert.deepEqual(leakedBuilderContent(text), [], `${format} leaks nothing`);
  }
  const hub = labOf("aihub");
  const hubGuide = buildAdministratorSetupGuide({ manifest: hub.manifest, markdown: hub.markdown, now: NOW });
  assert.deepEqual(hubGuide.walkthroughs, []);
  assert.ok(!renderAdministratorSetupGuideMarkdown(hubGuide).includes("Walkthroughs:"));
  assert.ok(!renderAdministratorSetupGuideHtml(hubGuide).includes("walkthroughs-heading"));
});

test("a Microsoft Copilot harness lab has only the walkthrough rows Learn describes for it", () => {
  const { manifest, markdown } = labOf("mc");
  const walkthroughs = buildAdministratorSetupGuide({ manifest, markdown, now: NOW }).walkthroughs;
  assert.deepEqual(walkthroughs.map((w) => w.id), ["credits", "publish", "policy"]);
  const publish = walkthroughs.find((w) => w.id === "publish");
  assert.equal(publish.steps.length, 3, "tenant licensing, maker role, and the publish test");
  assert.doesNotMatch(JSON.stringify(publish.steps), /authors security group|viral trial/);
  assert.match(publish.intro, /Learn describes the per-user license, authors group, and viral trial causes for the Standard harness/);
  assert.match(JSON.stringify(walkthroughs[0].steps[3]), /Preview/, "the trainer check is a Preview message");
  assert.ok(readinessWalkthroughs({ products: ["copilot-studio"], harnesses: ["standard"], modules: [{ id: "create-agent", product: "copilot-studio" }] }).length === 3, "a Standard lab with no publish module still gets the licensing and policy walkthroughs");
  assert.ok(describeReadiness({ products: ["copilot-studio"], harnesses: ["customer-conversation"] }).creditsFromFirstBuild);
});

test("the facilitator guide adds the T-24h checks, a credit budget with no rates, and both walkthroughs", () => {
  const { dir } = labOf("mc");
  const model = buildFacilitatorGuideModel(dir);
  const checks = model.readinessRunbook.twentyFourHourChecklist.join("\n");
  assert.match(checks, /capacity summary shows Copilot Credits allocated to the workshop environment/);
  assert.match(checks, /Publish a blank agent with the attendee test account/);
  const budget = model.readinessRunbook.creditBudget;
  assert.ok(budget.rows.some((r) => /Evaluation run/.test(r.spends)) && budget.rows.some((r) => /Preview and test/.test(r.spends)));
  assert.equal(budget.estimator.url, "https://microsoft.github.io/copilot-studio-estimator/");

  const md = renderFacilitatorGuideMarkdown(dir);
  const html = renderFacilitatorGuideHtml(dir);
  for (const text of [md, html]) {
    for (const needle of ["Credit budget", "Walkthrough: Copilot Credits are missing, unassigned, or used up", "Walkthrough: A learner cannot create or publish", "copilot-studio-estimator", "Read on Microsoft Learn (2026-12-07)"]) {
      assert.ok(text.includes(needle), `contains "${needle}"`);
    }
    assert.doesNotMatch(text, /\b\d+ credits (?:per|for|each)\b|\bcosts? \d+ credits\b/i, "no credit rate is stated");
  }
  assert.ok(md.indexOf("### Credit budget") < md.indexOf("## 2. Pre-Delivery"), "the budget sits in section 1");
  assert.ok(md.indexOf("## 2. Pre-Delivery") < md.indexOf("### Walkthrough: Copilot Credits") && md.indexOf("### Walkthrough: A learner cannot") < md.indexOf("## 3. Per-Module"), "the walkthroughs sit in section 2");

  const std = buildFacilitatorGuideModel(labOf("std").dir);
  assert.match(std.readinessRunbook.twentyFourHourChecklist.join("\n"), /billing starts when learners publish/);
  assert.deepEqual(std.readinessRunbook.creditBudget.rows.map((r) => r.spends), ["Publish, then test the published agent", "Publish, then test the published agent"]);

  const hub = buildFacilitatorGuideModel(labOf("aihub").dir);
  assert.deepEqual(hub.readinessRunbook.walkthroughs, []);
  assert.equal(hub.readinessRunbook.creditBudget, null);
  assert.ok(!renderFacilitatorGuideMarkdown(labOf("aihub").dir).includes("Credit budget"));
});
