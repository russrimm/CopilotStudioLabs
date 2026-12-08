import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateLab } from "../lib/lab-builder/generator.js";
import { scanLabMarkdown, scanLabDirectory } from "../lib/lab-builder/lab-gate.js";
import { rankResults, scoreResult } from "../lib/lab-builder/relevance.js";
import { troubleshootingBlock } from "../lib/lab-builder/teaching.js";
import { featureWantsCode, isDeveloperCodePage, isMicrosoftCopilotHarnessPage, sourceFitsModule } from "../lib/lab-builder/source-fit.js";
import { STALE_GAP_DAYS, STALE_POLISH_DAYS, freshnessLine, labFreshness } from "../lib/lab-builder/lab-freshness.js";
import { renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";

const AGENT_FRAMEWORK = "https://learn.microsoft.com/agent-framework/integrations/by-component/agent-services/copilot-studio";
const MC_OVERVIEW = "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/overview";
const OPTS = { write: false, useLearnMcp: false, useLlm: false, checkLinks: false };

const createAgent = {
  id: "create-agent",
  name: "Create an agent",
  summary: "Create a new Copilot Studio agent from a natural-language description or the blank agent option.",
  harness: ["standard"],
  docUrls: ["https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot", "https://learn.microsoft.com/microsoft-copilot-studio/fundamentals-get-started"],
};

function module(label, title, extra = "") {
  return `### ${label} - ${title}

*Level 100 · about 15 minutes*

**What you are doing.** Do the thing.

**Do this**

1. Select **Create**.

**What you should see.** After the last numbered step:

- Expected outcome: it works.

**Check your work**

- [ ] The agent appears on the **Build** tab.

**Troubleshooting**

- **Printer is on fire.** Unplug it.${extra}

![The Build tab](assets/build-tab.png)
`;
}

const lab = (...modules) => `# Retail: Store Support Assistant\n\n## Overview\n\nHello.\n\n## Step-by-Step\n\n${modules.join("\n")}\n## Validation / Success Criteria\n\n- done\n`;
const codes = (result) => result.findings.map((f) => f.code);

test("a developer page for code and the other harness's article do not fit a module that is not about them", () => {
  const agentFramework = { url: AGENT_FRAMEWORK, title: "Copilot Studio (programming-language-csharp)" };
  assert.ok(isDeveloperCodePage(agentFramework));
  assert.ok(isDeveloperCodePage({ url: "https://learn.microsoft.com/en-us/dotnet/api/x" }));
  assert.ok(isDeveloperCodePage({ url: "https://learn.microsoft.com/azure/x?pivots=programming-language-python" }));
  assert.ok(!isDeveloperCodePage({ url: "https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot", title: "Quickstart" }));
  assert.ok(isMicrosoftCopilotHarnessPage(MC_OVERVIEW));
  assert.ok(!isMicrosoftCopilotHarnessPage("https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-sharepoint"));

  assert.equal(sourceFitsModule(agentFramework, createAgent), false);
  assert.equal(sourceFitsModule({ url: MC_OVERVIEW }, createAgent), false, "a Standard-only module never cites a Microsoft Copilot harness article");
  assert.equal(sourceFitsModule({ url: MC_OVERVIEW }, { ...createAgent, harness: ["microsoft-copilot"] }), true);
  assert.equal(sourceFitsModule({ url: MC_OVERVIEW }, { ...createAgent, harness: ["standard", "microsoft-copilot"] }), true, "a module for both harnesses may cite either");

  const sdk = { id: "mc-sdk-agent", name: "Build with the Agents SDK", docUrls: ["https://learn.microsoft.com/microsoft-365/agents-sdk/x"] };
  assert.ok(featureWantsCode({ ...sdk, name: "Build with the SDK" }));
  assert.equal(sourceFitsModule(agentFramework, { ...sdk, harness: ["microsoft-copilot"] }), true, "a code module may cite a code page");
});

test("search ranking scores the Agent Framework page and a wrong-harness article as off-product for a maker module", () => {
  const results = [
    { title: "Copilot Studio (programming-language-csharp)", url: AGENT_FRAMEWORK, excerpt: "Create a Copilot Studio agent. Learn how to create an agent." },
    { title: "Create an agent in Microsoft Copilot Studio (Microsoft Copilot)", url: MC_OVERVIEW, excerpt: "Create a new Copilot Studio agent from a natural-language description." },
    { title: "Quickstart: Create and deploy an agent", url: "https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot", excerpt: "Create a new Copilot Studio agent from a description." },
  ];
  const { kept, dropped } = rankResults(results, createAgent);
  assert.deepEqual(kept.map((r) => r.url), ["https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot"]);
  assert.deepEqual(dropped.map((r) => r.url).sort(), [AGENT_FRAMEWORK, MC_OVERVIEW].sort());
  assert.ok(scoreResult(results[0], createAgent).score < 0.1);
  // The same pages stay eligible where they fit.
  const forMicrosoftCopilot = rankResults(results, { ...createAgent, harness: ["microsoft-copilot"], docUrls: [MC_OVERVIEW] });
  assert.ok(forMicrosoftCopilot.kept.some((r) => r.url === MC_OVERVIEW));
});

test("troubleshooting never links a developer page, even when one reaches the module's sources", () => {
  const u = { scrub: (s) => String(s ?? ""), esc: (s) => String(s ?? ""), lowerFirst: (s) => s, bullets: (items) => items.map((item) => `- ${item}`).join("\n") };
  const grounding = {
    sources: [
      { title: "Copilot Studio (programming-language-csharp)", url: AGENT_FRAMEWORK },
      { title: "Quickstart: Create and deploy an agent", url: "https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot" },
    ],
  };
  const text = troubleshootingBlock({ ...createAgent, concepts: [], troubleshooting: [], validation: [] }, u, grounding).join("\n");
  assert.doesNotMatch(text, /agent-framework|programming-language/);
  assert.match(text, /authoring-first-bot/);
  const onlyCode = troubleshootingBlock({ ...createAgent, docUrls: [], concepts: [], troubleshooting: [], validation: [] }, u, { sources: [grounding.sources[0]] }).join("\n");
  assert.doesNotMatch(onlyCode, /agent-framework/);
  assert.match(onlyCode, /the Microsoft Learn page for this module/);
});

test("wrong-source-link is a gap for a developer page in a maker module, and not for a code module", () => {
  const link = `\n- **Watch for this.** See [Copilot Studio (programming-language-csharp)](${AGENT_FRAMEWORK}).`;
  const wrong = scanLabMarkdown(lab(module("Step 1", "Create an agent", link)), { moduleIds: ["create-agent"] });
  const gap = wrong.findings.find((f) => f.code === "wrong-source-link");
  assert.equal(gap?.severity, "gap");
  assert.equal(gap.module, "Step 1");
  assert.match(gap.message, /page for developer code/);
  const clean = scanLabMarkdown(lab(module("Step 1", "Create an agent", "\n- See [Quickstart](https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot).")), { moduleIds: ["create-agent"] });
  assert.ok(!codes(clean).includes("wrong-source-link"));
  assert.ok(!codes(scanLabMarkdown(lab(module("Step 1", "Agents SDK", link)), { moduleIds: ["mc-sdk-agent"] })).includes("wrong-source-link"), "a module about code may link code");
});

test("harness-quote-mismatch is a gap when a Standard lab links a Microsoft Copilot harness article", () => {
  const quote = `\n- **Microsoft Learn warns.** The agent is created. See [Create an agent (Microsoft Copilot)](${MC_OVERVIEW}).`;
  const standard = { request: { harness: "standard" } };
  const found = scanLabMarkdown(lab(module("Step 1", "Create an agent", quote)), { moduleIds: ["create-agent"], manifest: { ...standard, modules: [{ id: "create-agent" }] } });
  const gap = found.findings.find((f) => f.code === "harness-quote-mismatch");
  assert.equal(gap?.severity, "gap");
  assert.match(gap.message, /Standard harness/);
  const onMicrosoftCopilot = scanLabMarkdown(lab(module("Step 1", "Create an agent", quote)), { moduleIds: ["mc-create-agent"], manifest: { request: { harness: "microsoft-copilot" }, modules: [{ id: "mc-create-agent" }] } });
  assert.ok(!codes(onMicrosoftCopilot).includes("harness-quote-mismatch"));
  const differenceLine = `\n\n**On the Microsoft Copilot harness.** Create an agent from the Build tab. [More](${MC_OVERVIEW})`;
  const difference = scanLabMarkdown(lab(module("Step 1", "Create an agent", differenceLine)), { moduleIds: ["create-agent"], manifest: { ...standard, modules: [{ id: "create-agent" }] } });
  assert.ok(!codes(difference).includes("harness-quote-mismatch"), "a how-this-differs line names the other harness on purpose");
  const both = scanLabMarkdown(lab(module("Step 1", "Create an agent", quote)), { moduleIds: ["create-agent"], manifest: { request: { harness: "standard", harnessMode: "combined" }, modules: [{ id: "create-agent" }] } });
  assert.ok(!codes(both).includes("harness-quote-mismatch"), "a lab that covers both harnesses cites both");
});

test("a lab is polish after two weeks and a gap after two months since it was built or last checked, counted from the build", () => {
  const manifest = (extra = {}) => ({ generatedAt: "2026-01-01T00:00:00.000Z", verifiedAt: null, modules: [{ id: "create-agent" }], ...extra });
  const scan = (now, m = manifest()) => scanLabMarkdown(lab(module("Step 1", "Create an agent")), { moduleIds: ["create-agent"], manifest: m, now: new Date(now) });
  assert.equal(STALE_POLISH_DAYS, 14);
  assert.equal(STALE_GAP_DAYS, 60);
  assert.ok(!codes(scan("2026-01-15T00:00:00Z")).includes("stale-build"), "14 days is still fresh");
  const polish = scan("2026-01-16T00:00:00Z").findings.find((f) => f.code === "stale-build");
  assert.equal(polish?.severity, "polish");
  assert.match(polish.message, /was built on 2026-01-01 and has not been checked against Microsoft Learn since, 15 days ago/);
  assert.match(polish.message, /no class date/);
  assert.equal(scan("2026-03-02T00:00:00Z").findings.find((f) => f.code === "stale-build").severity, "polish", "60 days is still polish");
  assert.equal(scan("2026-03-03T00:00:00Z").findings.find((f) => f.code === "stale-build").severity, "gap");
  const checked = scan("2026-03-06T00:00:00Z", manifest({ verifiedAt: "2026-03-01T00:00:00.000Z" }));
  assert.ok(!codes(checked).includes("stale-build"), "a recent check resets the age");
  assert.ok(!codes(scanLabMarkdown(lab(module("Step 1", "Create an agent")), { moduleIds: ["create-agent"], now: new Date("2027-01-01") })).includes("stale-build"), "no build date, no age");
});

test("a Check against Microsoft Learn recorded in the lab folder counts as a check", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "teach-gate-"));
  fs.mkdirSync(path.join(root, "screenshots"), { recursive: true });
  fs.writeFileSync(path.join(root, "index.md"), lab(module("Step 1", "Create an agent")));
  fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({ generatedAt: "2026-01-01T00:00:00.000Z", modules: [{ id: "create-agent" }] }));
  const old = scanLabDirectory(root, { now: new Date("2026-03-20T00:00:00Z") });
  assert.equal(old.findings.find((f) => f.code === "stale-build")?.severity, "gap");
  fs.writeFileSync(path.join(root, "screenshots", "learn-state.json"), JSON.stringify({ lastRevalidatedAt: "2026-03-18T00:00:00.000Z" }));
  assert.ok(!codes(scanLabDirectory(root, { now: new Date("2026-03-20T00:00:00Z") })).includes("stale-build"));
  fs.rmSync(root, { recursive: true, force: true });
});

test("catalog-steps-share is a note with the share of curated-step modules, and a lab with only that note is still ready", () => {
  const manifest = {
    modules: [
      { id: "create-agent", stepLabel: "Step 1", steps: { source: "catalog-fallback" } },
      { id: "agent-instructions", stepLabel: "Step 2", steps: { source: "doc-derived" } },
      { id: "test-agent", stepLabel: "Step 3", steps: { source: "catalog-fallback" } },
      { id: "topics", stepLabel: "Step 4", steps: { source: "catalog-fallback" } },
    ],
  };
  const result = scanLabMarkdown(lab(module("Step 1", "Create an agent")), { moduleIds: manifest.modules.map((m) => m.id), manifest });
  const note = result.findings.find((f) => f.code === "catalog-steps-share");
  assert.equal(note?.severity, "note");
  assert.equal(note.count, 3);
  assert.match(note.message, /3 of 4 modules \(75 percent\) use curated catalog steps/);
  assert.equal(result.summary, "Ready to teach: nothing found.", "a curated-step note is not a not-confirmed line");
  const none = scanLabMarkdown(lab(module("Step 1", "Create an agent")), { moduleIds: ["create-agent"], manifest: { modules: [{ id: "create-agent", steps: { source: "doc-derived" } }] } });
  assert.ok(!codes(none).includes("catalog-steps-share"));
});

test("the freshness line says when the lab was built, how many modules use curated steps, and when it was last checked", () => {
  const manifest = {
    generatedAt: "2026-02-03T10:00:00.000Z",
    verifiedAt: "2026-02-10T09:00:00.000Z",
    modules: [{ id: "a", steps: { source: "catalog-fallback" } }, { id: "b", steps: { source: "doc-derived" } }],
  };
  const f = labFreshness({ manifest, now: new Date("2026-02-20T09:00:00Z") });
  assert.equal(f.ageDays, 10);
  assert.equal(f.basis, "check");
  assert.equal(freshnessLine(f), "Built 2026-02-03; 1 of 2 modules use curated steps (50 percent), which were not read from a live Microsoft Learn page; checked against Microsoft Learn 2026-02-10. Re-check against Microsoft Learn within 7 days of class.");
  assert.match(freshnessLine(labFreshness({ manifest: { ...manifest, verifiedAt: null } })), /not checked against Microsoft Learn since the build/);
  assert.equal(freshnessLine(labFreshness({ manifest: {} })), "");
});

test("the facilitator guide opens with the freshness line and carries the one-week-before walkthrough", async () => {
  const { markdown, manifest } = await generateLab({ industry: "retail", features: ["create-agent", "agent-instructions", "knowledge-sharepoint"], includeCore: false }, OPTS);
  const guide = renderFacilitatorGuideMarkdown({ markdown, manifest });
  const firstPage = guide.slice(0, guide.indexOf("### Pre-Lab Training Session"));
  assert.match(firstPage, /\*\*Lab freshness:\*\* Built \d{4}-\d{2}-\d{2}; 3 of 3 modules use curated steps \(100 percent\)/);
  assert.match(firstPage, /Re-check against Microsoft Learn within 7 days of class\./);
  const walkthrough = guide.slice(guide.indexOf("### Walkthrough: Check the lab against the product one week before class"));
  assert.match(walkthrough, /Under Finish your lab, choose Check now on Check against Microsoft Learn/);
  assert.match(walkthrough, /Update this lab from Microsoft Learn/);
  assert.match(walkthrough, /\*\*Modules that use curated steps \(rehearse these first\)\*\*/);
  assert.match(walkthrough, /\| Step 1 Create an agent \|/);
  assert.match(walkthrough, /\*\*Troubleshooting links in Step 1 to 3 \(open each one\)\*\*/);
  const html = renderFacilitatorGuideHtml({ markdown, manifest });
  assert.match(html, /Lab freshness:<\/strong> Built \d{4}-\d{2}-\d{2}/);
  assert.match(html, /<h3>Walkthrough: Check the lab against the product one week before class<\/h3>/);
});

test("the How this differs block compares the harnesses on purpose, so its links are not a quote of the other harness", () => {
  const block = `\n\n<details>\n<summary>How this differs on the Microsoft Copilot harness</summary>\n\n**Sources (checked 2026-11-12).**\n\n- [About agents powered by the Microsoft Copilot harness](${MC_OVERVIEW})\n\n</details>`;
  const manifest = { request: { harness: "standard" }, modules: [{ id: "create-agent" }] };
  const inBlock = scanLabMarkdown(lab(module("Step 1", "Create an agent", block)), { moduleIds: ["create-agent"], manifest });
  assert.ok(!codes(inBlock).includes("harness-quote-mismatch"));
  const afterBlock = scanLabMarkdown(lab(module("Step 1", "Create an agent", `${block}\n\n- See [About agents powered by the Microsoft Copilot harness](${MC_OVERVIEW}).`)), { moduleIds: ["create-agent"], manifest });
  assert.ok(codes(afterBlock).includes("harness-quote-mismatch"), "a link after the block is still a quote of the other harness");
});

const FRESH_LABS = {
  "a Standard lab of three modules": { industry: "retail", features: ["create-agent", "agent-instructions", "knowledge-sharepoint"], includeCore: false },
  "a Standard level 200 lab whose tool module has no matching source": { industry: "manufacturing", products: ["copilot-studio"], harness: "standard", level: 200, features: ["generative-orchestration", "connector-tools"] },
  "an Energy and Resources Standard lab of eight modules": {
    industry: "energy-resources",
    products: ["copilot-studio"],
    harness: "standard",
    features: ["create-agent", "agent-instructions", "knowledge-sharepoint", "knowledge-files-web", "topics", "test-agent", "publish-agent", "channel-teams"],
  },
  "a Microsoft Copilot harness lab": { industry: "retail", harness: "microsoft-copilot", products: ["copilot-studio"], features: ["mc-create-agent", "mc-publish-agent"], includeCore: false },
};

// A search that answers with a page of every harness, and a page about code, for every module.
const LEARN_PAGES = [
  ["Create and delete agents", "https://learn.microsoft.com/microsoft-copilot-studio/authoring-first-bot"],
  ["About agents powered by the Microsoft Copilot harness", MC_OVERVIEW],
  ["Create an agent (Customer Conversation)", "https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/build-new-agent-customer-conversation"],
  ["Copilot Studio (programming-language-csharp)", AGENT_FRAMEWORK],
  ["Publish an agent", "https://learn.microsoft.com/microsoft-copilot-studio/publication-fundamentals-publish-channels"],
].map(([title, url]) => ({
  title,
  url,
  content: "Select Create, then New agent, and describe the agent you want in natural language, review the generated name and instructions, then publish it to a channel and test the knowledge and tools you added.",
}));
let fakeLearnCount = 0;
const fakeLearn = () => {
  fakeLearnCount += 1;
  return { ok: true, endpoint: `https://learn.teach-readiness-${fakeLearnCount}.test`, async call() { return { content: [{ type: "text", text: JSON.stringify(LEARN_PAGES) }] }; } };
};

for (const [name, request] of Object.entries(FRESH_LABS)) {
  test(`${name} passes the lab gate with no gaps when it is freshly built, with Microsoft Learn off and with a Learn that answers with pages of every harness`, async () => {
    const off = await generateLab({ ...request }, OPTS);
    const learn = await generateLab({ ...request }, { ...OPTS, useLearnMcp: true, connect: async () => fakeLearn(), decisions: { "steps-not-derived": "proceed-catalog" } });
    for (const [label, built] of [["Learn off", off], ["Learn on", learn]]) {
      const result = scanLabMarkdown(built.markdown, { moduleIds: built.manifest.modules.map((m) => m.id), manifest: built.manifest });
      const gaps = result.findings.filter((f) => f.severity === "gap").map((f) => `${f.code}: ${f.message}`);
      assert.deepEqual(gaps, [], `${label}: a freshly built lab has no gaps`);
    }
  });
}
