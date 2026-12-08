/**
 * Training readiness, tenant policy (docs/training-readiness-top-10.md, item 6): the lead-time guidance, the Conditional
 * Access and Teams policy notes, the attendee-account probe, and the walkthrough, in the administrator guide, the
 * Prerequisites checklist, and the facilitator guide. Every case fails without the change.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateLab } from "../lib/lab-builder/generator.js";
import { buildAdministratorSetupGuide, renderAdministratorSetupGuideMarkdown } from "../lib/lab-builder/admin-guide.js";
import { renderAdministratorSetupGuideHtml } from "../lib/lab-builder/admin-guide-html.js";
import { renderAdministratorSetupGuidePdfMarkdown } from "../lib/lab-builder/admin-guide-pdf.js";
import { renderAdministratorSetupGuideDocxBuffer } from "../lib/lab-builder/admin-guide-docx.js";
import { buildPrerequisitesChecklist, leakedBuilderContent, renderPrerequisitesChecklistMarkdown } from "../lib/lab-builder/prereq-checklist.js";
import { buildFacilitatorGuideModel, renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { readinessWalkthroughs } from "../lib/lab-builder/readiness-content.js";
import { LEAD_TIME_NOTE, usesTeamsChannel } from "../lib/lab-builder/readiness-policy.js";
import { checkDocxPackage, readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const NOW = new Date("2026-12-07T12:00:00Z");
const TITLE = "A tenant policy blocks a tool, connector, or channel";
const cleanups = [];
const labs = {};

before(async () => {
  const root = join(mkdtempSync(join(tmpdir(), "readiness-policy-")), "labs");
  cleanups.push(() => rmSync(join(root, ".."), { recursive: true, force: true }));
  mkdirSync(root, { recursive: true });
  const build = (request) => generateLab({ industry: "retail", includeCore: false, ...request }, { outputRoot: root, useLearnMcp: false, useLlm: false });
  labs.mc = await build({ products: ["copilot-studio"], harness: "microsoft-copilot", features: ["mc-create-agent", "mc-preview-test", "mc-publish-agent"] });
  labs.std = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint", "publish-agent", "channel-teams"] });
  labs.stdNoPublish = await build({ products: ["copilot-studio"], harness: "standard", features: ["create-agent", "knowledge-sharepoint"] });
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

const itemsOf = (model) => model.sections.flatMap((s) => s.items);

const docxText = (buffer) =>
  [...readZipStrict(buffer).entries]
    .filter(([name]) => name === "word/document.xml")
    .map(([, data]) => [...data.toString("utf8").matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(""))
    .join("\n")
    .replace(/&amp;/g, "&");

test("a Copilot Studio lab gets the Conditional Access item and the attendee probe, once each, and an AI hub lab gets neither", () => {
  for (const key of ["mc", "std", "stdNoPublish"]) {
    const { manifest, markdown } = labOf(key);
    const checklist = buildPrerequisitesChecklist({ manifest, markdown, now: NOW });
    const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
    for (const model of [checklist, guide]) {
      const items = itemsOf(model);
      const ca = items.filter((i) => i.adminId === "conditional-access-copilot-studio");
      const probe = items.filter((i) => i.adminId === "attendee-policy-probe");
      assert.equal(ca.length, 1, `${key}: Conditional Access once`);
      assert.equal(probe.length, 1, `${key}: probe once`);
      assert.equal(ca[0].role, "identity-admin");
      assert.match(ca[0].condition, /^Only if your tenant enforces this/);
      assert.match(ca[0].check, /Reports Reader/);
      assert.match(ca[0].check, /Application contains Copilot Studio/);
      assert.equal(probe[0].role, "workshop-host");
      assert.match(probe[0].text, /at least 24 hours before the workshop/);
      assert.match(probe[0].check, /Blocked by policy|cross icon/);
      assert.match(probe[0].check, /Channels page/);
      for (const item of [ca[0], probe[0]]) {
        const links = [...item.check.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]);
        assert.ok(links.length >= 1 && links.every((u) => u.startsWith("https://learn.microsoft.com/")), `${item.adminId} links only to Learn`);
        assert.match(item.learn.url, /^https:\/\/learn\.microsoft\.com\//);
      }
    }
    assert.deepEqual(leakedBuilderContent(renderPrerequisitesChecklistMarkdown(checklist)), []);
    assert.deepEqual(leakedBuilderContent(renderAdministratorSetupGuideMarkdown(guide)), []);
  }
  const hub = labOf("aihub");
  const hubGuide = buildAdministratorSetupGuide({ manifest: hub.manifest, markdown: hub.markdown, now: NOW });
  assert.ok(!itemsOf(hubGuide).some((i) => ["conditional-access-copilot-studio", "attendee-policy-probe"].includes(i.adminId)));
  assert.ok(!hubGuide.howToUse.includes(LEAD_TIME_NOTE), "no lead-time line without a Teams or policy item");
});

test("the Teams custom app item carries the lead time and the org-wide setting, and the lead-time rule is printed once in each document", () => {
  const { manifest, markdown } = labOf("std");
  const checklist = buildPrerequisitesChecklist({ manifest, markdown, now: NOW });
  const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
  for (const model of [checklist, guide]) {
    const teams = itemsOf(model).find((i) => i.adminId === "m365-copilot-and-teams-sideloading");
    assert.match(teams.text, /Make the Teams changes at least 24 hours before the workshop/);
    assert.match(teams.text, /a few hours/);
    assert.match(teams.text, /up to 24 hours/);
    assert.match(teams.check, /Let users interact with custom apps in preview/);
    assert.match(teams.check, /Org-wide app settings/);
    assert.equal(model.howToUse.filter((line) => line === LEAD_TIME_NOTE).length, 1, "the lead-time rule is in the how-to-use box once");
  }
  assert.match(LEAD_TIME_NOTE, /do not change policies on the workshop day/);
});

test("the policy walkthrough follows what the lab uses: a channel row only with a publish module, Teams rows only with a Teams module", () => {
  const rows = (key) => {
    const { manifest, markdown } = labOf(key);
    const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
    const walkthrough = guide.walkthroughs.find((w) => w.id === "policy");
    assert.ok(walkthrough, `${key} has the policy walkthrough`);
    assert.equal(walkthrough.title, TITLE);
    for (const step of walkthrough.steps) assert.ok(step.doThis && step.expect && step.ifNot, `row ${step.n} is complete`);
    return walkthrough.steps.map((s) => s.doThis).join("\n");
  };
  const std = rows("std");
  assert.match(std, /Channels page/);
  assert.match(std, /Upload custom apps/);
  assert.match(std, /installation link/);
  assert.match(std, /here: Microsoft Dataverse; SharePoint/, "the lab's own connectors are named");
  const noPublish = rows("stdNoPublish");
  assert.doesNotMatch(noPublish, /Channels page|Upload custom apps|installation link/);
  assert.match(noPublish, /chat with the test agent/);
  const mc = labOf("mc");
  assert.ok(!mc.manifest.modules.some(usesTeamsChannel), "the Microsoft Copilot lab has no Teams module");
  assert.doesNotMatch(rows("mc"), /Upload custom apps/);
  const hub = labOf("aihub");
  assert.deepEqual(buildAdministratorSetupGuide({ manifest: hub.manifest, markdown: hub.markdown, now: NOW }).walkthroughs, []);
  assert.ok(readinessWalkthroughs({ products: ["copilot-studio"], harnesses: ["standard"], modules: [{ id: "channel-teams", name: "Add the Teams channel", product: "copilot-studio" }] }).some((w) => w.id === "policy"));
});

test("the policy walkthrough says only what Learn says: no data policy timing, and the Conditional Access log filter by name", () => {
  const { manifest, markdown } = labOf("std");
  const walkthrough = buildAdministratorSetupGuide({ manifest, markdown, now: NOW }).walkthroughs.find((w) => w.id === "policy");
  const all = JSON.stringify(walkthrough);
  assert.doesNotMatch(all, /data policy (?:change|update)s? (?:takes?|can take)/i, "Learn gives no timing for a data policy change");
  assert.match(all, /Application contains Copilot Studio and Conditional Access Failure/);
  assert.match(all, /blank chat or a message that the agent is not available/);
  assert.match(all, /DLP violations sheet and a Blocked channels sheet/);
  assert.match(all, /If every channel is blocked you cannot publish/);
  assert.ok(walkthrough.sources.every((s) => s.url.startsWith("https://learn.microsoft.com/")));
  assert.ok(walkthrough.sources.some((s) => /teams-app-setup-policies/.test(s.url)) && walkthrough.sources.some((s) => /prepare-your-o365-tenant/.test(s.url)));
});

test("the administrator guide prints the policy walkthrough in every format", () => {
  const { manifest, markdown } = labOf("std");
  const guide = buildAdministratorSetupGuide({ manifest, markdown, now: NOW });
  const docx = renderAdministratorSetupGuideDocxBuffer(guide);
  assert.deepEqual(checkDocxPackage(docx), []);
  const texts = {
    md: renderAdministratorSetupGuideMarkdown(guide),
    html: renderAdministratorSetupGuideHtml(guide).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&"),
    docx: docxText(docx),
    pdf: renderAdministratorSetupGuidePdfMarkdown(guide),
  };
  for (const [format, text] of Object.entries(texts)) {
    assert.ok(text.includes(`Walkthrough: ${TITLE}`), `${format} has the walkthrough`);
    assert.ok(text.includes("Conditional Access"), `${format} mentions Conditional Access`);
    assert.doesNotMatch(text, /\bStep \d+\b/, `${format}: rows are never called steps`);
    assert.deepEqual(leakedBuilderContent(text), [], `${format} leaks nothing`);
  }
});

test("the facilitator guide adds the probe to the T-24h checklist, names the lab's connectors and channels, and prints the walkthrough", () => {
  const { dir } = labOf("std");
  const model = buildFacilitatorGuideModel(dir);
  const probe = model.readinessRunbook.twentyFourHourChecklist.find((line) => line.startsWith("Run the policy probe"));
  assert.ok(probe, "the probe is on the T-24h checklist");
  assert.match(probe, /at least 24 hours before class, with a non-admin attendee test account/);
  assert.match(probe, /try each tool and connector the workshop uses \(Microsoft Dataverse; SharePoint/);
  assert.match(probe, /open the agent's Channels page and look for data policy violations \(the workshop publishes in: .*Publish/);
  assert.match(probe, /open the agent in Teams/);
  assert.match(probe, /Do not change policies on the day/);
  const md = renderFacilitatorGuideMarkdown(dir);
  const html = renderFacilitatorGuideHtml(dir);
  for (const text of [md, html]) assert.ok(text.includes(`Walkthrough: ${TITLE}`));
  assert.ok(md.indexOf("## 2. Pre-Delivery") < md.indexOf(`### Walkthrough: ${TITLE}`) && md.indexOf(`### Walkthrough: ${TITLE}`) < md.indexOf("## 3. Per-Module"));

  const noPublish = buildFacilitatorGuideModel(labOf("stdNoPublish").dir).readinessRunbook.twentyFourHourChecklist.find((line) => line.startsWith("Run the policy probe"));
  assert.ok(noPublish && !/Channels page|Teams/.test(noPublish), "a lab with no publish step is not asked to probe channels");
  const hub = buildFacilitatorGuideModel(labOf("aihub").dir).readinessRunbook.twentyFourHourChecklist;
  assert.ok(!hub.some((line) => line.startsWith("Run the policy probe")));
});
