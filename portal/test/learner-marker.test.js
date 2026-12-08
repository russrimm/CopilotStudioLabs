import { test } from "node:test";
import assert from "node:assert/strict";
import { generateLab } from "../lib/lab-builder/generator.js";
import { scanLabMarkdown } from "../lib/lab-builder/lab-gate.js";
import { renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { AGENT_NAME_LIMIT_STANDARD, cleanupRows, cleanupTableLines, learnerObjectsFor, markerLines, markerModuleLines } from "../lib/lab-builder/learner-marker.js";
import { buildCollisionWalkthrough } from "../lib/lab-builder/collision-walkthrough.js";

const OPTS = { write: false, useLearnMcp: false, useLlm: false, checkLinks: false };
const codes = (result) => result.findings.map((f) => f.code);

const plan = (ids, extra = {}) => ({
  deliverable: { mode: "copilot-studio-agent", isAgent: true },
  harness: "standard",
  profile: { agentName: "Store Assistant" },
  features: ids.map((id) => ({ id, prerequisite: false, category: "foundations" })),
  ...extra,
});

test("every learner gets a marker block, and the module that creates the agent says how to name it", async () => {
  const { markdown } = await generateLab({ industry: "retail", features: ["create-agent", "topics", "knowledge-sharepoint", "publish-agent"], includeCore: false }, OPTS);
  const stepByStep = markdown.slice(markdown.indexOf("## Step-by-Step"));
  assert.ok(stepByStep.indexOf("**Your marker.**") > 0 && stepByStep.indexOf("**Your marker.**") < stepByStep.indexOf("### Step 1"), "the marker comes before the first step");
  assert.match(stepByStep, /Your marker is your initials, or the number your trainer gives you \(add a digit if two people share initials\)/);
  assert.match(stepByStep, /Never edit or delete anything that does not carry your marker\. In a shared library or table, add new files or rows/);
  const step1 = stepByStep.slice(stepByStep.indexOf("### Step 1"), stepByStep.indexOf("### Step 2"));
  assert.match(step1, /\*\*Name it with your marker\.\*\* Once the agent exists, open its \*\*Overview\*\* page, select \*\*Edit\*\* in the \*\*Details\*\* section, enter \*\*.+ - AB\*\*/);
  assert.match(step1, new RegExp(`up to ${AGENT_NAME_LIMIT_STANDARD} characters and cannot include angle brackets`));
  assert.doesNotMatch(markdown, /Not confirmed in Microsoft Learn/, "the open question about duplicate names stays out of the learner text");
  assert.doesNotMatch(markdown, /agent names? (?:must|have to) be unique/i, "the lab never claims a rule Learn does not state");
});

test("the Cleanup section is a table with a row for each kind of object the lab creates, and the generic list is gone", async () => {
  const { markdown } = await generateLab({ industry: "retail", features: ["create-agent", "knowledge-sharepoint", "agent-flows", "authentication", "publish-agent"], includeCore: false }, OPTS);
  const cleanup = markdown.slice(markdown.indexOf("\n## Cleanup\n"), markdown.indexOf("\n## Glossary"));
  assert.match(cleanup, /\| What you created \| Name it like this \| Where to delete it \| Do not delete \|/);
  assert.match(cleanup, /\| Your agent \| .+ - your marker \| Delete it from the Copilot Studio \*\*Agents\*\* page: select the agent, open the three dots next to \*\*Settings\*\*, select \*\*Delete\*\*, enter the agent's name, and select \*\*Delete agent\*\*\./);
  assert.match(cleanup, /\| Any extra file you add to the shared library \|/);
  assert.match(cleanup, /\| Flows and workflows you build \| Flow name - your marker \|/);
  assert.match(cleanup, /\| A Microsoft Entra app registration \| App registration name - your marker \|/);
  assert.match(cleanup, /\| Where you published or shared your agent \|/);
  assert.doesNotMatch(cleanup, /Nothing in this lab needs to stay running\. When you are finished:/);
  assert.match(cleanup, /Keep the sample documents and test records/);
  for (const line of cleanup.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| ---"))) {
    assert.equal(line.split(/(?<!\\)\|/).length, 6, `four columns in: ${line.slice(0, 60)}`);
  }
});

test("a module that creates a flow or a connection adds its own naming line, and one that creates nothing named adds none", () => {
  const p = plan(["create-agent", "agent-flows", "connector-tools", "test-agent"]);
  assert.match(markerModuleLines({ id: "agent-flows" }, p).join(" "), /End the name of each flow you create with your marker, for example \*\*Look up a record - AB\*\*/);
  assert.match(markerModuleLines({ id: "connector-tools" }, p).join(" "), /end its name with your marker/);
  assert.deepEqual(markerModuleLines({ id: "test-agent" }, p), []);
  assert.deepEqual(markerModuleLines({ id: "create-agent", prerequisite: true }, p), [], "a prerequisite is not built in the lab");
});

test("the delete path and the naming path follow the harness, and a lab for both harnesses gets both", () => {
  const standard = plan(["create-agent"]);
  assert.match(cleanupRows(standard)[0][2], /three dots next to \*\*Settings\*\*/);
  assert.match(markerModuleLines({ id: "create-agent", harness: ["standard"] }, standard).join(" "), /\*\*Overview\*\* page, select \*\*Edit\*\*/);

  const mc = plan(["mc-create-agent"], { harness: "microsoft-copilot" });
  const mcText = cleanupRows(mc)[0][2];
  assert.match(mcText, /three dots next to the agent's name, select \*\*Delete\*\*, and confirm in the \*\*Delete agent\*\* dialog/);
  assert.doesNotMatch(mcText, /next to \*\*Settings\*\*/);
  assert.match(markerModuleLines({ id: "mc-create-agent", harness: ["microsoft-copilot"] }, mc).join(" "), /name field of the new agent .* before you save it for the first time/);
  assert.doesNotMatch(markerLines(mc).join(" "), /42 characters/, "the Standard limit is not claimed for the other harness");
  assert.match(markerLines(mc).join(" "), /Keep the whole name short/);

  const both = plan(["create-agent", "mc-create-agent"], { harness: null, harnesses: ["standard", "microsoft-copilot"], harnessParts: { order: ["standard", "microsoft-copilot"] } });
  const bothText = cleanupRows(both)[0][2];
  assert.match(bothText, /Delete it from the Copilot Studio \*\*Agents\*\* page: in the Standard part, .*next to \*\*Settings\*\*/);
  assert.match(bothText, /; in the Microsoft Copilot part, .*confirm in the \*\*Delete agent\*\* dialog/);
});

test("an agent name too long for the Standard limit with a marker is called out", () => {
  const long = plan(["create-agent"], { profile: { agentName: "Regional Field Operations Coordination Assistant" } });
  assert.match(markerLines(long).join(" "), /is long: shorten it so the name with your marker still fits/);
  assert.doesNotMatch(markerLines(plan(["create-agent"])).join(" "), /is long/);
});

test("an agent name with Markdown characters stays plain text in the marker block, the naming line, and the cleanup table", () => {
  const odd = plan(["create-agent"], { profile: { agentName: "Bot ``` <b>x</b> | y" } });
  const text = [...markerLines(odd), ...markerModuleLines({ id: "create-agent", harness: ["standard"] }, odd), cleanupTableLines(odd)].join("\n");
  assert.doesNotMatch(text, /(^|[^\\])```/);
  assert.doesNotMatch(text, /(^|[^\\])<b>/);
  assert.match(text, /\*\*Bot \\`\\`\\` \\<b\\>x\\<\/b\\> \\\| y - AB\*\*/);
  const rows = cleanupTableLines(odd).split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| ---"));
  for (const line of rows) assert.equal(line.split(/(?<!\\)\|/).length, 6, "an escaped pipe in a name does not add a column");
});

test("a lab that is not a Copilot Studio agent lab keeps its own cleanup list and gets no marker", () => {
  const declarative = { ...plan(["create-agent"]), deliverable: { mode: "declarative-agent", isAgent: true } };
  assert.deepEqual(learnerObjectsFor(declarative), []);
  assert.deepEqual(markerLines(declarative), []);
  assert.equal(cleanupTableLines(declarative), null);
});

test("shared-agent-name is polish for an agent lab that gives learners no marker, and not for a lab that does", async () => {
  const built = await generateLab({ industry: "retail", features: ["create-agent", "agent-instructions"], includeCore: false }, OPTS);
  const manifest = { ...built.manifest, deliverable: { mode: "copilot-studio-agent" } };
  const withMarker = scanLabMarkdown(built.markdown, { moduleIds: ["create-agent", "agent-instructions"], manifest });
  assert.ok(!codes(withMarker).includes("shared-agent-name"));

  const old = built.markdown.replace(/\*\*Your marker\.\*\*/g, "**Your agent.**");
  const found = scanLabMarkdown(old, { moduleIds: ["create-agent", "agent-instructions"], manifest });
  const finding = found.findings.find((f) => f.code === "shared-agent-name");
  assert.equal(finding?.severity, "polish");
  assert.match(finding.message, /no marker to add to its name/);
  assert.match(finding.fix, /Rebuild the lab/);

  const noAgent = scanLabMarkdown(old, { moduleIds: ["test-agent"], manifest });
  assert.ok(!codes(noAgent).includes("shared-agent-name"), "a lab with no module that creates an agent has nothing to name");
  const declarative = scanLabMarkdown(old, { moduleIds: ["create-agent"], manifest: { ...manifest, deliverable: { mode: "declarative-agent" } } });
  assert.ok(!codes(declarative).includes("shared-agent-name"));
});

test("the facilitator guide carries the collision walkthrough, with a roster, what each learner creates, and the administrator's cleanup", async () => {
  const { markdown, manifest } = await generateLab({ industry: "retail", features: ["create-agent", "agent-instructions", "knowledge-sharepoint"], includeCore: false }, OPTS);
  const guide = renderFacilitatorGuideMarkdown({ markdown, manifest });
  const walkthrough = guide.slice(guide.indexOf("### Walkthrough: Keep learners from colliding, and clean up after class"));
  assert.ok(walkthrough.length > 100, "the walkthrough is in the guide");
  assert.match(walkthrough, /\*\*Roster \(copy this table and fill it in before class\)\*\*/);
  assert.match(walkthrough, /\| Learner \| Marker \| Agent name \| Cleaned up \|/);
  assert.match(walkthrough, /\*\*What each learner creates, and where it is deleted\*\*/);
  assert.match(walkthrough, /same initials as Alex Bell, so a digit is added/);
  assert.match(walkthrough, /enters each learner's marker in the search box/);
  assert.match(walkthrough, /agents whose names contain the text, so a short marker also lists other agents/);
  assert.match(walkthrough, /Global, AI, or Power Platform administrator role/);
  assert.match(walkthrough, /A trial environment expires after 30 days/);
  assert.match(walkthrough, /Not confirmed on Microsoft Learn: whether Copilot Studio rejects a second agent with the same name, and the agent name limit in the Microsoft Copilot harness/);
  assert.doesNotMatch(walkthrough.slice(0, walkthrough.indexOf("## 3.")), /This lab was built before the marker convention/);
  const html = renderFacilitatorGuideHtml({ markdown, manifest });
  assert.match(html, /<h3>Walkthrough: Keep learners from colliding, and clean up after class<\/h3>/);
});

test("a real lab for each harness, and for both, shows the right naming and delete paths", async () => {
  const mc = await generateLab({ industry: "retail", harness: "microsoft-copilot", products: ["copilot-studio"], features: ["mc-create-agent", "mc-publish-agent"], includeCore: false }, OPTS);
  assert.match(mc.markdown, /\*\*Your marker\.\*\*/);
  assert.match(mc.markdown, /name field of the new agent .* before you save it for the first time/);
  assert.doesNotMatch(mc.markdown, /42 characters/, "a Microsoft Copilot lab never states the Standard name limit");
  assert.match(mc.markdown.slice(mc.markdown.indexOf("\n## Cleanup\n")), /confirm in the \*\*Delete agent\*\* dialog/);

  const both = await generateLab({ industry: "retail", harnessMode: "both", products: ["copilot-studio"], features: ["create-agent", "mc-create-agent"], includeCore: false }, OPTS);
  const cleanup = both.markdown.slice(both.markdown.indexOf("\n## Cleanup\n"));
  assert.match(cleanup, /in the Standard part, .*next to \*\*Settings\*\*/);
  assert.match(cleanup, /in the Microsoft Copilot part, .*Delete agent\*\* dialog/);
  assert.match(both.markdown, /In the Standard harness an agent name can have up to 42 characters/);
  const guide = renderFacilitatorGuideMarkdown({ markdown: both.markdown, manifest: both.manifest });
  assert.match(guide, /in the Standard part, .*in the Microsoft Copilot part, /s);
});

test("the walkthrough for a lab built before the markers says so, and a lab that is not an agent lab has none", async () => {
  const { markdown, manifest } = await generateLab({ industry: "retail", features: ["create-agent", "agent-instructions"], includeCore: false }, OPTS);
  const old = markdown.replace(/\*\*Your marker\.\*\*/g, "**Your agent.**");
  const walkthrough = buildCollisionWalkthrough({ manifest, markdown: old });
  assert.match(walkthrough.intro.join(" "), /This lab was built before the marker convention/);
  assert.equal(walkthrough.steps.length, 6);
  assert.equal(buildCollisionWalkthrough({ manifest: { ...manifest, deliverable: { mode: "declarative-agent" } }, markdown }), null);
  assert.equal(buildCollisionWalkthrough({ manifest: null, markdown }), null);
});
