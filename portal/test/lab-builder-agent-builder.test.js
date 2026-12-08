import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateLab } from "../lib/lab-builder/generator.js";
import { assessLab } from "../lib/lab-builder/qa.js";
import { getFeature, getFeatures, validateCatalog } from "../lib/lab-builder/catalog.js";
import { getKnownCoverageGaps } from "../lib/lab-builder/concepts.js";
import { getSlotMeta } from "../lib/lab-builder/slots.js";
import { buildAdminPrerequisites } from "../lib/lab-builder/admin-prereqs.js";
import { buildPrerequisitesChecklist } from "../lib/lab-builder/prereq-checklist.js";
import { buildReadinessSheet } from "../lib/lab-builder/readiness-sheet.js";
import { readinessWalkthroughs } from "../lib/lab-builder/readiness-content.js";
import { buildModuleSampleFiles } from "../lib/lab-builder/module-samples.js";
import { buildCollisionWalkthrough } from "../lib/lab-builder/collision-walkthrough.js";
import { renderGeneratedLabFacilitatorMarkdown } from "../lib/exporter.js";
import { docPathPrefixes, rankResults } from "../lib/lab-builder/relevance.js";
import { getBuiltInProducts, getProduct, labPrerequisitesFor, validateProducts } from "../lib/lab-builder/products.js";

const PRODUCT = "m365-copilot-agent-builder";
const mine = () => getFeatures().filter((f) => f.product === PRODUCT);

test("Agent Builder has a curriculum across all three levels and a clean catalog", () => {
  const features = mine();
  assert.ok(features.length >= 12 && features.length <= 20, `${features.length} features`);
  for (const level of [100, 200, 300]) assert.ok(features.some((f) => f.level === level), `level ${level}`);
  assert.deepEqual(validateCatalog(), []);
  assert.ok(!getKnownCoverageGaps().includes(`tools:${PRODUCT}`), "the tools gap is filled");
});

test("every Agent Builder feature has screenshot slots with curated alt text", () => {
  const meta = getSlotMeta();
  for (const f of mine()) {
    assert.ok(f.screenshots?.length, `${f.id} has no screenshot slots`);
    for (const slot of f.screenshots) {
      assert.ok(slot.filename.startsWith("dca-"), slot.filename);
      assert.ok(meta[slot.filename], `${slot.filename} has no alt text entry`);
    }
  }
});

test("availability is stated only where Learn states it", () => {
  const withAvailability = mine().filter((f) => f.availability);
  assert.deepEqual(withAvailability.map((f) => f.id), ["dca-agent-builder-skills"]);
  assert.equal(withAvailability[0].availability, "preview");
});

test("a multi-module Agent Builder lab never prints an undefined sample prompt and passes QA", async () => {
  const { markdown, status } = await generateLab(
    {
      features: ["dca-write-agent-instructions", "dca-agent-builder-knowledge", "dca-agent-builder-capabilities", "dca-agent-builder-skills", "dca-toolkit-api-plugin-typespec"],
      products: [PRODUCT],
      level: 200,
    },
    { write: false, useLearnMcp: false, useLlm: false, checkLinks: false },
  );
  assert.equal(status, "complete");
  assert.doesNotMatch(markdown, /undefined/);
  assert.doesNotMatch(markdown, /Microsoft Copilot harness/);
  assert.ok(assessLab(markdown, {}).score >= 85);
});

// ── A lab about Agent Builder only (no Agents Toolkit, no Copilot Studio) ──────────────────────────────────────────

const MAKER_FEATURES = ["dca-agent-builder-first-agent", "dca-agent-builder-knowledge", "dca-agent-builder-share-agent"];
const offline = { write: false, useLearnMcp: false, useLlm: false, checkLinks: false };
const makerLab = () => generateLab({ features: MAKER_FEATURES, products: [PRODUCT], industry: "energy-resources" }, offline);

test("Microsoft Learn moved these pages under /plugins/, and the catalog and the relevance filter follow", () => {
  // A search result at the new address scored 0.07 against the old /microsoft-365/copilot/extensibility prefix and was dropped,
  // so every Agent Builder module quietly fell back to curated links.
  const feature = getFeature("dca-agent-builder-first-agent");
  assert.ok(docPathPrefixes(feature).some((prefix) => prefix[0] === "plugins"), "the module expects its pages under /plugins/");
  const result = {
    title: "Build agents in Agent Builder",
    url: "https://learn.microsoft.com/plugins/agent-builder-build-agents",
    excerpt: "Agent Builder provides a simple interface that you can use to quickly build declarative agents by using natural language.",
  };
  const { kept, dropped } = rankResults([result], feature);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 0);
  for (const f of mine().filter((x) => /^dca-(?:agent-builder|write-agent|declarative-agents)/.test(x.id))) {
    for (const url of [...(f.docUrls || []), f.verifiedAgainst]) {
      assert.doesNotMatch(url, /\/microsoft-365\/copilot\/extensibility\/(?:agent-|declarative-agent|overview-declarative|prerequisites|copilot-studio-experience|copy-agent|code-interpreter)/, `${f.id} cites a page that moved: ${url}`);
    }
  }
});

test("a lab that has no Agents Toolkit module does not ask for the Agents Toolkit, and one that has one still does", () => {
  const agentBuilder = getProduct(PRODUCT);
  assert.ok(labPrerequisitesFor(agentBuilder, MAKER_FEATURES.map(getFeature)).every((line) => !/Agents Toolkit|Visual Studio Code/.test(line)));
  assert.ok(labPrerequisitesFor(agentBuilder, [getFeature("dca-agent-builder-first-agent"), getFeature("dca-toolkit-typespec-agent")]).some((line) => /Agents Toolkit: Visual Studio Code/.test(line)));
  const broken = { ...getBuiltInProducts().find((p) => p.id === PRODUCT), labPrerequisites: [{ text: "Scoped line.", categories: [] }] };
  assert.ok(validateProducts({ products: [broken], features: [] }).some((problem) => /categories/.test(problem)));
  const fine = { ...broken, labPrerequisites: ["Plain line.", { text: "Scoped line.", categories: ["dca-agents-toolkit"] }] };
  assert.ok(!validateProducts({ products: [fine], features: [] }).some((problem) => /labPrerequisites|categories/.test(problem)));
});

test("an Agent Builder lab hands out one Word file for its SharePoint source and names no table or live service it cannot supply", async () => {
  const { markdown, manifest, status } = await makerLab();
  assert.equal(status, "complete");
  assert.doesNotMatch(markdown.slice(markdown.indexOf("## Prerequisites"), markdown.indexOf("## The Scenario")), /Agents Toolkit|Visual Studio Code|Upload custom apps/);
  const data = manifest.scenarioData;
  assert.equal(data.mode, "data", "the knowledge module adds data, so the lab promises only what it can hand out");
  assert.deepEqual(data.sources.map((s) => s.kind), ["documents"]);
  assert.match(data.sources[0].file, /\.docx$/);
  assert.ok(data.questions.length >= 1 && data.questions.every((q) => q.answerable === true && q.kind === "documents"));
  assert.deepEqual(data.dropped.sources.map((s) => s.kind).sort(), ["table", "web-service"]);
  assert.doesNotMatch(markdown.slice(markdown.indexOf("## Prerequisites"), markdown.indexOf("## The Scenario")), /Dataverse|weather/i);
  assert.doesNotMatch(markdown.slice(markdown.indexOf("## Prerequisites"), markdown.indexOf("## The Scenario")), /Copilot Studio|owns that environment/);
  assert.match(markdown.slice(markdown.indexOf("## Prerequisites"), markdown.indexOf("## The Scenario")), /pay-as-you-go billing for Microsoft 365 Copilot Chat/);
});

test("the administrator and checklist documents for an Agent Builder lab name the Agent Builder settings, not Power Platform data policies or Teams custom app upload", async () => {
  const { markdown, manifest } = await makerLab();
  const admin = buildAdminPrerequisites({ manifest, markdown });
  const ids = [...admin.tenantAndCloud, ...admin.environmentSettings, ...admin.dlpAndAcp, ...admin.connectors].map((item) => item.id);
  for (const id of ["agent-builder-agent-access", "agent-builder-service-address", "agent-builder-payg-billing", "agent-builder-org-sharing", "agent-builder-web-search-policy", "agent-builder-sample-files", "agent-builder-restricted-sharepoint-search"]) {
    assert.ok(ids.includes(id), `${id} is listed`);
  }
  for (const id of ["sharepoint", "dlp-business-group-alignment", "m365-copilot-and-teams-sideloading", "dataverse-search-for-knowledge", "copilot-credits-class-environment"]) {
    assert.ok(!ids.includes(id), `${id} is Copilot Studio or Agents Toolkit content`);
  }
  assert.equal(admin.connectors.length, 0);
  const checklist = buildPrerequisitesChecklist({ manifest, markdown });
  const text = JSON.stringify(checklist.sections);
  assert.match(text, /Agents > Settings > User access/);
  assert.match(text, /\*\.api\.powerplatform\.com/);
  assert.doesNotMatch(text, /Power Platform admin|Dataverse|Environment Maker|viral trial/);
  const toolkit = await generateLab({ features: ["dca-toolkit-typespec-agent"], products: [PRODUCT], industry: "energy-resources" }, offline);
  const toolkitAdmin = buildAdminPrerequisites({ manifest: toolkit.manifest, markdown: toolkit.markdown });
  assert.ok(toolkitAdmin.tenantAndCloud.some((item) => item.id === "m365-copilot-and-teams-sideloading"), "the Agents Toolkit still needs custom app upload");
});

test("the Agent Builder knowledge module gets a plain-text verification file and a walkthrough that says what Learn says about Agent Builder", async () => {
  const { manifest } = await makerLab();
  const files = buildModuleSampleFiles({ id: "dca-agent-builder-knowledge", name: "Ground an agent with knowledge sources", order: 3 }, { manifest });
  const canary = files.find((file) => /^Knowledge canary:/.test(file.description));
  assert.ok(canary, "the verification file is handed out");
  assert.match(canary.filename, /knowledge-canary\.txt$/);
  assert.ok(files.some((file) => /\.docx$/.test(file.filename)), "the scenario's Word file is handed out");
  assert.ok(!files.some((file) => /policy-handbook\.md$|reference-records\.csv$/.test(file.filename)), "Agent Builder reads Word, PowerPoint, PDF, text, and Excel files, not a Markdown handbook or a CSV");
  const tight = buildModuleSampleFiles({ id: "dca-agent-builder-knowledge", name: "Ground an agent with knowledge sources", order: 3 }, { manifest, fileNameMax: 24 });
  assert.ok(tight.some((file) => file.filename === "knowledge-canary.txt"), "a tight path budget keeps what the file is, not the industry prefix");
  const starter = files.find((file) => /^starter-inputs/.test(file.filename));
  assert.ok(starter, "the module hands out starter prompts");
  assert.match(starter.content, /safe approach distance for substation 12/);
  assert.doesNotMatch(starter.content, /Willow Creek|feeder 8|Dataverse|weather/i, "no prompt for a table or a live service the lab does not supply");
  const input = {
    products: [PRODUCT],
    sharepoint: true,
    modules: manifest.modules.map((m) => ({ id: m.id, name: m.name, product: m.product })),
  };
  const walkthroughs = readinessWalkthroughs(input);
  assert.deepEqual(walkthroughs.map((w) => w.id), ["agent-builder-licensing", "agent-builder-knowledge"]);
  const text = JSON.stringify(walkthroughs);
  assert.match(text, /Preparing/);
  assert.match(text, /Restricted SharePoint Search/);
  assert.match(text, /Allow web search in Copilot/);
  assert.doesNotMatch(text, /Dataverse|Power Platform|Copilot Studio authors|viral trial/);
});

test("the readiness sheet for an Agent Builder lab has no Copilot Studio tenant script row", async () => {
  const { markdown, manifest } = await makerLab();
  const rows = buildReadinessSheet({ manifest, markdown }).sections.flatMap((section) => section.rows);
  assert.ok(!rows.some((row) => row.adminId === "tenant-readiness-check"));
  assert.ok(rows.some((row) => row.adminId === "local-readiness-check"));
  assert.ok(rows.some((row) => row.adminId === "agent-builder-agent-access" && /User access/.test(row.pass)));
});

test("an Agent Builder lab gives learners a marker and a cleanup table that names the real Agent Builder delete path", async () => {
  const { markdown, manifest } = await makerLab();
  assert.match(markdown, /\*\*Your marker\.\*\*/);
  assert.match(markdown, /up to 30 characters/);
  assert.match(markdown, /\*\*Name it with your marker\.\*\* On the \*\*Configure\*\* tab, set the \*\*Name\*\* to \*\*[^*]+ - AB\*\*/);
  const cleanup = markdown.slice(markdown.indexOf("## Cleanup"), markdown.indexOf("## Glossary"));
  assert.match(cleanup, /\| What you created \| Name it like this \| Where to delete it \| Do not delete \|/);
  assert.match(cleanup, /select \*\*All agents\*\* in the left pane \(or select \*\*New agent\*\*, then \*\*View all agents\*\*\)/);
  assert.match(cleanup, /\*\*Delete\*\*/);
  assert.doesNotMatch(cleanup, /Agents Toolkit|Copilot Studio|Settings\*\*, select \*\*Delete/);
  const walkthrough = buildCollisionWalkthrough({ manifest, markdown });
  assert.ok(walkthrough, "the facilitator guide gets the collision walkthrough");
  assert.doesNotMatch(JSON.stringify(walkthrough), /Copilot Studio Agents page|Standard harness|Power Platform API|trial environment/);
  assert.match(JSON.stringify(walkthrough), /30 characters/);
});

test("the facilitator guide for an Agent Builder lab names no harness and carries the Agent Builder walkthroughs", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ab-guide-"));
  try {
    const built = await generateLab({ features: MAKER_FEATURES, products: [PRODUCT], industry: "energy-resources" }, { ...offline, write: true, outputRoot: root });
    const guide = renderGeneratedLabFacilitatorMarkdown(root, built.manifest.slug, {}, {});
    assert.equal(guide.status, 200);
    assert.match(guide.markdown, /\| \*\*Products\*\* \| Agent Builder and declarative agents for Microsoft 365 Copilot \|/);
    assert.doesNotMatch(guide.markdown, /\(Standard\)|Dataverse search|Copilot Studio authors|Power Platform admin/);
    assert.match(guide.markdown, /A knowledge source is added but the agent answers nothing/);
    assert.match(guide.markdown, /Keep learners from colliding, and clean up after class/);
    assert.match(guide.markdown, /Rehearsal record:\*\* NOT REHEARSED/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});