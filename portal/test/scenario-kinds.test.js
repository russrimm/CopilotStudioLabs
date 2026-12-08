import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateLab } from "../lib/lab-builder/generator.js";
import { composeScenarioProfile, getScenarioProfile } from "../lib/lab-builder/planner.js";
import { buildModuleSampleFiles } from "../lib/lab-builder/module-samples.js";
import { renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { canaryForLab } from "../lib/lab-builder/knowledge-canary.js";
import { scanLabMarkdown } from "../lib/lab-builder/lab-gate.js";
import {
  SOURCE_KINDS,
  attachScenarioSampleData,
  pickQuestionText,
  pickSourceText,
  planScenarioData,
  readLabScenario,
  sampleFileStem,
  validateScenarioProfiles,
} from "../lib/lab-builder/scenario-kinds.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const profiles = attachScenarioSampleData(JSON.parse(fs.readFileSync(path.join(here, "../lib/lab-builder/scenario-profiles.json"), "utf8")));
const ids = (list) => list.map((id, i) => ({ id, order: i + 1 }));
const ENERGY_STANDARD_8 = ["create-agent", "agent-instructions", "knowledge-sharepoint", "knowledge-files-web", "topics", "test-agent", "publish-agent", "channel-teams"];
const OPTS = { write: false, useLearnMcp: false, useLlm: false, checkLinks: false };

test("every shipped scenario profile has a kind for each source, a source for each question, and sample data to match", () => {
  assert.deepEqual(validateScenarioProfiles(profiles), []);
  for (const group of ["industries", "departments"]) {
    for (const profile of Object.values(profiles[group])) {
      assert.ok(profile.knowledgeSourceKinds.every((kind) => SOURCE_KINDS.includes(kind)));
      assert.equal(profile.knowledgeSourceKinds.length, profile.knowledgeSources.length);
    }
  }
});

test("the validator names each way the kinds, pointers, answers, and tables can disagree", () => {
  const bad = structuredClone(profiles);
  const energy = bad.industries["energy-resources"];
  energy.knowledgeSourceKinds = ["documents", "web-service"];
  energy.sampleQuestionSources[1] = 7;
  const retail = bad.industries.retail;
  retail.knowledgeSourceKinds[1] = "spreadsheet";
  bad.industries.education.sampleAnswers[0] = "";
  bad.industries.nonprofit.sampleTables[2].rows = bad.industries.nonprofit.sampleTables[2].rows.slice(0, 1);
  const problems = validateScenarioProfiles(bad).join("\n");
  assert.match(problems, /energy-resources: knowledgeSourceKinds must give one kind for each of the 3 knowledgeSources/);
  assert.match(problems, /energy-resources: sampleQuestionSources\[1\] must be null or the index of a knowledge source/);
  assert.match(problems, /retail: knowledgeSourceKinds\[1\] is "spreadsheet"/);
  assert.match(problems, /education: sampleAnswers\[0\] is empty/);
  assert.match(problems, /nonprofit: sampleTables\[2\] needs columns/);
});

test("a lab with several departments keeps the source of every question it picks", () => {
  for (const departments of [["sales", "finance", "it"], ["executives", "marketing", "legal"], ["sustainability", "operations", "accessibility"], ["hr", "customer-service"]]) {
    const profile = composeScenarioProfile("energy-resources", departments, departments);
    assert.equal(profile.knowledgeSourceKinds.length, profile.knowledgeSources.length, departments.join());
    assert.equal(profile.sampleQuestionSources.length, profile.sampleQuestions.length);
    for (const pointer of profile.sampleQuestionSources) {
      if (pointer !== null) assert.ok(profile.knowledgeSources[pointer], `a question's source is in the list for ${departments.join()}`);
    }
    for (const [index, kind] of profile.knowledgeSourceKinds.entries()) {
      if (kind === "table") assert.ok(profile.sampleTables[index]?.rows.length >= 3, "a table source carries its sample rows");
    }
  }
});

test("the Energy and Resources Standard lab: documents for SharePoint, the table as a sample file, and the weather question left out", () => {
  const { data, profileFields } = planScenarioData(getScenarioProfile("energy-resources"), ids(ENERGY_STANDARD_8));
  assert.equal(data.mode, "data");
  const [documents, table] = data.sources;
  assert.equal(documents.kind, "documents");
  assert.equal(documents.file, "safety-procedures-site-records.docx");
  assert.deepEqual(documents.via[0], { module: "knowledge-sharepoint", route: "connect" });
  assert.equal(table.kind, "table");
  assert.equal(table.file, "sites-outages-field-reports.csv");
  assert.deepEqual(table.via, [{ module: "knowledge-files-web", route: "upload" }]);
  assert.deepEqual(data.dropped.sources.map((s) => s.kind), ["web-service"]);
  assert.deepEqual(data.dropped.questions.map((q) => q.kind), ["web-service"]);
  assert.ok(data.questions.every((q) => q.answerable === true));
  assert.equal(profileFields.knowledgeSources.length, 2);
  assert.ok(!profileFields.sampleQuestions.some((q) => /weather/i.test(q)));
});

test("a Dataverse module connects the table itself, and a tool module brings the live service and its question back", () => {
  const dataverse = planScenarioData(getScenarioProfile("energy-resources"), ids(["knowledge-sharepoint", "knowledge-dataverse"])).data;
  const table = dataverse.sources.find((s) => s.kind === "table");
  assert.deepEqual(table.via, [{ module: "knowledge-dataverse", route: "connect" }]);
  assert.equal(dataverse.questions.find((q) => q.kind === "table").route, "connect");

  const tools = planScenarioData(getScenarioProfile("energy-resources"), ids(["knowledge-sharepoint", "connector-tools"])).data;
  const weather = tools.questions.find((q) => q.kind === "web-service");
  assert.ok(weather?.answerable, "a tool module can answer the live-service question");
  assert.equal(tools.sources.find((s) => s.kind === "web-service").file, null, "no file is made for a live service");
  assert.equal(tools.dropped.questions.length, 1, "the table question has no module here and is left out");
});

test("a lab with no data module only has test prompts, so nothing is dropped and nothing is promised", () => {
  const { data, profileFields } = planScenarioData(getScenarioProfile("energy-resources"), ids(["create-agent", "agent-instructions", "test-agent"]));
  assert.equal(data.mode, "prompts-only");
  assert.equal(profileFields.sampleQuestions.length, 3);
  assert.ok(data.questions.every((q) => q.answerable === null));
  assert.deepEqual(data.dropped, { sources: [], questions: [] });
  assert.deepEqual(data.sources.map((s) => s.file), [null, null, null]);
});

test("when no module can use any source of the scenario, the questions are kept as test prompts and promise no data", () => {
  const { data, profileFields } = planScenarioData(getScenarioProfile("retail"), ids(["connector-tools"]));
  assert.equal(data.unmatched, true);
  assert.equal(data.mode, "data");
  assert.equal(data.questions.length, 3);
  assert.ok(data.questions.every((q) => q.answerable === null), "nothing is graded as unanswerable");
  assert.deepEqual(data.dropped, { sources: [], questions: [] });
  assert.equal(profileFields.sampleQuestions.length, 3);
});

test("a module is given a source and a question of the kind it uses, never one picked by its position", () => {
  const energy = getScenarioProfile("energy-resources");
  // The doc's bug: a SharePoint module in position 5 got the second source, the weather service.
  assert.equal(pickSourceText(energy, { id: "knowledge-sharepoint", order: 5 }), "A SharePoint library of safety procedures and site records");
  assert.equal(pickSourceText(energy, { id: "knowledge-files-web", order: 6 }), "A SharePoint library of safety procedures and site records");
  assert.equal(pickSourceText(energy, { id: "knowledge-dataverse", order: 6 }), "A Dataverse table of sites, outages, and field reports");
  assert.equal(pickSourceText(energy, { id: "connector-tools" }), "A public weather or grid-status service");
  assert.equal(pickQuestionText(energy, { id: "knowledge-dataverse" }), "Show me the last three outages for feeder 8.");
  assert.equal(pickQuestionText(energy, { id: "connector-tools" }), "What is the weather at the Willow Creek site right now?");
  assert.equal(sampleFileStem("A SharePoint site holding returns, pricing, and promotion policies"), "returns-pricing-promotion-policies");
});

test("a module that adds data never names a source of a kind it cannot connect: a connector in a scenario with no live service gets neutral wording", async () => {
  // The customer-service scenario has documents, a website and a table, but no live service.
  const profile = composeScenarioProfile("energy-resources", ["customer-service"], ["customer-service"]);
  assert.ok(!profile.knowledgeSourceKinds.includes("web-service"));
  assert.equal(pickSourceText(profile, { id: "connector-tools" }), "the live service your trainer names");
  assert.equal(pickSourceText(profile, { id: "connector-tools" }, null), null, "a caller that passes its own fallback keeps it");
  assert.equal(pickSourceText({ knowledgeSources: ["A Dataverse table of cases"], knowledgeSourceKinds: ["table"], sampleTables: [{ columns: ["a"], rows: [["1"]] }] }, { id: "knowledge-sharepoint" }), "your approved SharePoint library");
  assert.equal(pickSourceText(profile, { id: "knowledge-dataverse" }), "A Dataverse table of cases, customers, and resolutions");
  assert.match(pickSourceText(profile, { id: "agent-flows" }), /SharePoint library/, "a module that adds no data keeps the older choice");

  // The lab the bulk rebuild kept: a Foundry-led lab for energy customer service, with a connector module and no module that adds
  // documents or a table. Its Step 2 used to name the SharePoint library (and, with the Dataverse module, the table): a gap.
  const small = await generateLab(
    { industry: "energy-resources", roles: ["customer-service"], products: ["copilot-studio", "ai-foundry"], features: ["fdy-create-prompt-agent", "fdy-agent-ai-search", "fdy-evaluate-agent", "connector-tools"], level: 200, harness: "standard", includeCore: false },
    OPTS,
  );
  const gate = scanLabMarkdown(small.markdown, { moduleIds: small.plan.features.map((f) => f.id), manifest: small.manifest });
  assert.deepEqual(gate.findings.filter((f) => f.severity === "gap"), []);
  assert.match(small.markdown, /live service your trainer names/, "the connector module says a trainer names the service");
});

test("a fresh lab with the same settings as the lab the bulk rebuild kept passes the gate with no gap", async () => {
  const lab = await generateLab(
    {
      industry: "energy-resources",
      roles: ["customer-service"],
      products: ["copilot-studio", "m365-copilot-agent-builder", "sharepoint-ai", "ai-foundry", "power-platform-ai-hub"],
      features: [
        "fdy-create-prompt-agent", "generative-orchestration", "knowledge-dataverse", "dca-agent-builder-knowledge", "spai-agent-sharepoint-knowledge-sources", "fdy-agent-ai-search",
        "connector-tools", "spai-autofill-columns", "spai-prebuilt-document-processing", "ppai-document-processing-model", "ppai-category-classification-model", "ppai-prediction-model",
        "agent-flows", "ppai-use-prompt-in-flow-and-app", "fdy-evaluate-agent", "fdy-trace-agent", "fdy-monitor-agent-dashboard", "dca-agent-builder-share-agent", "ppai-human-review-prompt-output",
      ],
      level: 200,
      harness: "standard",
      differencesFor: ["microsoft-copilot"],
      includeCore: false,
    },
    OPTS,
  );
  const gate = scanLabMarkdown(lab.markdown, { moduleIds: lab.plan.features.map((f) => f.id), manifest: lab.manifest });
  assert.deepEqual(gate.findings.filter((f) => f.severity === "gap"), []);
});

test("a rebuilt Energy and Resources Standard lab names a document source in Step 5 and a sample file in Step 6, and passes its own gate", async () => {
  const { markdown, manifest } = await generateLab(
    { industry: "energy-resources", products: ["copilot-studio"], harness: "standard", features: ENERGY_STANDARD_8 },
    OPTS,
  );
  const step = (n) => markdown.split(new RegExp(`^### Step ${n} - `, "m"))[1].split(/^### Step /m)[0];
  const five = step(5);
  const six = step(6);
  assert.match(five, /\*\*In your scenario\.\*\* Use the sample file `safety-procedures-site-records\.docx` in a SharePoint library of safety procedures and site records\. Your trainer adds it to the shared library once, so do not upload another copy/);
  assert.match(five, /\*\*Sample data\.\*\* Use `safety-procedures-site-records\.docx`/);
  assert.match(six, /\*\*In your scenario\.\*\* Upload the sample file `sites-outages-field-reports\.csv`/);
  assert.match(six, /should say: The last three outages on feeder 8 are OUT-2230/);
  assert.doesNotMatch(`${five}\n${six}`, /weather|grid-status/i);
  assert.match(markdown, /- A SharePoint library of safety procedures and site records\. Sample file: `safety-procedures-site-records\.docx`, in the sample-files folder of the SharePoint knowledge module\./);
  assert.match(markdown, /Sample file: `sites-outages-field-reports\.csv`, in the sample-files folder of the File uploads & public websites module\. It is uploaded as a file there, so no table is needed\./);
  assert.doesNotMatch(markdown, /A public weather or grid-status service/);
  assert.doesNotMatch(markdown, /What is the weather at the Willow Creek/);

  assert.equal(manifest.scenarioData.mode, "data");
  const gate = scanLabMarkdown(markdown, { moduleIds: ENERGY_STANDARD_8, manifest });
  assert.deepEqual(gate.findings.filter((f) => /scenario|question-/.test(f.code)), []);
});

test("the sample-files folders hand out a Word file for the documents and a CSV for the table, in place of the generic handbook", async () => {
  const { manifest } = await generateLab(
    { industry: "energy-resources", products: ["copilot-studio"], harness: "standard", features: ENERGY_STANDARD_8 },
    OPTS,
  );
  const filesOf = (id) => buildModuleSampleFiles({ id, name: id, order: 5 }, { manifest });
  const sharepoint = filesOf("knowledge-sharepoint");
  const docx = sharepoint.find((f) => f.filename === "safety-procedures-site-records.docx");
  assert.ok(Buffer.isBuffer(docx.content));
  assert.equal(docx.content.subarray(0, 2).toString("latin1"), "PK");
  assert.ok(!sharepoint.some((f) => /-policy-handbook\.md$/.test(f.filename)), "the generic handbook is not added next to the lab's own file");
  const upload = filesOf("knowledge-files-web");
  const csv = upload.find((f) => f.filename === "sites-outages-field-reports.csv");
  assert.match(csv.content, /^Outage number,Site id,Feeder,Start,Duration minutes,Cause\n/);
  assert.equal(csv.content.split("\n").filter((line) => /Feeder 8/.test(line)).length, 4);
  assert.ok(!upload.some((f) => f.filename === "safety-procedures-site-records.docx"), "the same Word file is not handed out twice");
  assert.match(upload.find((f) => f.filename === "README.txt").content, /sites-outages-field-reports\.csv: Sample records \(CSV\)/);
});

test("the knowledge canary file and the scenario sample files sit side by side, and the canary question is never flagged", async () => {
  const { markdown, manifest } = await generateLab(
    { industry: "energy-resources", products: ["copilot-studio"], harness: "standard", features: ENERGY_STANDARD_8 },
    OPTS,
  );
  const canary = canaryForLab(manifest);
  for (const [id, scenarioFile] of [["knowledge-sharepoint", "safety-procedures-site-records.docx"], ["knowledge-files-web", "sites-outages-field-reports.csv"]]) {
    const names = buildModuleSampleFiles({ id, name: id, order: 5 }, { manifest }).map((f) => f.filename);
    assert.ok(names.includes(scenarioFile), `${id} hands out ${scenarioFile}`);
    assert.ok(names.some((n) => n.endsWith(`-${canary.filenameSuffix}`)), `${id} still hands out the canary file`);
  }
  const withCanaryQuestion = `${markdown}\n\n- "${canary.question}"\n`;
  const gate = scanLabMarkdown(withCanaryQuestion, { moduleIds: ENERGY_STANDARD_8, manifest });
  assert.ok(!gate.findings.some((f) => /scenario-source-mismatch|question-unanswerable/.test(f.code)), "the canary question is not a scenario question");
  assert.ok(readLabScenario({ markdown: withCanaryQuestion, moduleIds: ENERGY_STANDARD_8, manifest: { modules: manifest.modules } }).promised.every((q) => q.text !== canary.question));
});

test("a lab with no scenario data keeps the generic handbook and prints no sample file line", async () => {
  const { markdown, manifest } = await generateLab({ industry: "retail", features: ["create-agent", "agent-instructions"], includeCore: false }, OPTS);
  assert.equal(manifest.scenarioData.mode, "prompts-only");
  assert.doesNotMatch(markdown, /Sample file: `/);
  const withoutData = { ...manifest };
  delete withoutData.scenarioData;
  const handbook = buildModuleSampleFiles({ id: "knowledge-sharepoint", name: "SharePoint knowledge", order: 1 }, { manifest: withoutData });
  assert.ok(handbook.some((f) => /-policy-handbook\.md$/.test(f.filename)));
});

test("the facilitator guide has the trainer's walkthrough with the lab's own question map", async () => {
  const { markdown, manifest } = await generateLab(
    { industry: "energy-resources", products: ["copilot-studio"], harness: "standard", features: ENERGY_STANDARD_8 },
    OPTS,
  );
  const guide = renderFacilitatorGuideMarkdown({ markdown, manifest });
  const walkthrough = guide.slice(guide.indexOf("### Walkthrough: Check that the lab can pass its own final test"), guide.indexOf("## 3. Per-Module Facilitator Playbook"));
  assert.ok(walkthrough.length > 500);
  assert.match(walkthrough, /\| "Show me the last three outages for feeder 8\." \| a table \| Step 6 \| Sample file sites-outages-field-reports\.csv \| Has a source \|/);
  assert.match(walkthrough, /The build left out 1 question because no module in this lab adds the data to answer it: "What is the weather at the Willow Creek site right now\?"/);
  assert.match(walkthrough, /select Create with external data, select File \(Excel, \.CSV\)/);
  assert.match(walkthrough, /\*\*Detect early\.\*\*/);
  const html = renderFacilitatorGuideHtml({ markdown, manifest });
  assert.match(html, /<h3>Walkthrough: Check that the lab can pass its own final test<\/h3>/);
});

test("a lab built before the data was recorded is read from its text, and its unanswerable questions show in the walkthrough", () => {
  const text = '## The Scenario\n\n- "What is the safe approach distance for substation 12?"\n- "What is the weather at the Willow Creek site right now?"\n- "Show me the last three outages for feeder 8."\n';
  const lab = readLabScenario({ markdown: text, manifest: { modules: [{ id: "knowledge-sharepoint" }, { id: "knowledge-files-web" }] } });
  assert.equal(lab.source, "markdown");
  assert.deepEqual(lab.promised.map((q) => [q.kind, q.answerable]), [["documents", true], ["web-service", false], ["table", false]]);
});

test("a freshly built lab whose only data module has no matching source asks test prompts, says so in the walkthrough, and is not graded as unanswerable", async () => {
  const { markdown, manifest } = await generateLab({ industry: "manufacturing", products: ["copilot-studio"], harness: "standard", level: 200, features: ["generative-orchestration", "connector-tools"] }, { write: false, useLearnMcp: false, useLlm: false, checkLinks: false });
  assert.equal(manifest.scenarioData.unmatched, true);
  assert.ok(manifest.scenarioData.questions.length > 0 && manifest.scenarioData.questions.every((q) => q.answerable === null));
  const result = scanLabMarkdown(markdown, { moduleIds: manifest.modules.map((m) => m.id), manifest });
  assert.deepEqual(result.findings.filter((f) => /^(?:scenario-source-mismatch|question-unanswerable)$/.test(f.code)), []);
  const guide = renderFacilitatorGuideMarkdown({ markdown, manifest });
  const walkthrough = guide.slice(guide.indexOf("### Walkthrough: Check that the lab can pass its own final test"));
  assert.match(walkthrough, /No module in this lab can use any source of its scenario .*so the questions are test prompts only and the lab promises no data/);
  assert.doesNotMatch(walkthrough, /Every question has a source in this lab/);
});
