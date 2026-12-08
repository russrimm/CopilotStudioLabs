/**
 * Expected waits: the catalog field and its validator, the heads-up line in the lab, the lab gate rule, and the
 * facilitator guide's section about steps that wait. Fictional, offline, throwaway folders only.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  HEADS_UP_MIN_MINUTES,
  OBSERVED_LABEL,
  WAIT_HEADS_UP_RE,
  buildWaitGuide,
  flaggedWaits,
  formatWaitMinutes,
  planMinutesOf,
  validateWaits,
  waitHeadsUpLine,
  waitHeadsUpLines,
} from "../lib/lab-builder/wait-notes.js";
import { getFeature, getFeatures, validateCatalog } from "../lib/lab-builder/catalog.js";
import { scanLabMarkdown } from "../lib/lab-builder/lab-gate.js";
import { generateLab } from "../lib/lab-builder/generator.js";
import { renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const NOW = Date.parse("2026-12-07T12:00:00Z");

const learnWait = (extra = {}) => ({
  id: "publishing",
  what: "publishing the agent",
  canStartEarly: false,
  learn: { says: "Publishing can take a few minutes.", url: "https://learn.microsoft.com/microsoft-copilot-studio/publication-fundamentals-publish-channels", checked: "2026-12-07", duration: "a few minutes" },
  ...extra,
});

const problemsOf = (waits) => validateWaits([{ id: "demo", waits }], { now: NOW });

test("the shipped catalog validates with its waits, and every wait has a source", () => {
  assert.deepEqual(validateCatalog(), []);
  const withWaits = getFeatures().filter((f) => f.waits);
  assert.ok(withWaits.length >= 10, "the seed set of waits is in the catalog");
  for (const feature of withWaits) {
    for (const wait of feature.waits) {
      assert.ok(wait.learn || wait.observed, `${feature.id}/${wait.id} has a source`);
      if (wait.learn) assert.match(wait.learn.url, /^https:\/\/learn\.microsoft\.com\//);
    }
  }
});

test("a wait with no source, a bad address, a future date, or a duplicate id is a catalog problem", () => {
  assert.deepEqual(problemsOf([learnWait()]), []);
  assert.deepEqual(problemsOf([{ id: "x-run", what: "the run", canStartEarly: true, observed: { minutes: 13, note: "five test cases" } }]), []);

  assert.match(problemsOf([{ id: "x", what: "the run", canStartEarly: true }]).join("\n"), /needs a source/);
  assert.match(problemsOf([learnWait({ learn: { ...learnWait().learn, url: "https://example.com/page" } })]).join("\n"), /learn\.url must be an https:\/\/learn\.microsoft\.com\//);
  assert.match(problemsOf([learnWait({ learn: { ...learnWait().learn, checked: "2026-12-30" } })]).join("\n"), /in the future/);
  assert.match(problemsOf([learnWait({ learn: { ...learnWait().learn, checked: "2026-02-31" } })]).join("\n"), /YYYY-MM-DD/);
  assert.match(problemsOf([learnWait({ learn: { ...learnWait().learn, says: "" } })]).join("\n"), /word for word/);
  assert.match(problemsOf([learnWait(), learnWait()]).join("\n"), /duplicate wait id "publishing"/);
  assert.match(problemsOf([learnWait({ beforeClass: true })]).join("\n"), /beforeClass wait must also be canStartEarly/);
  assert.match(problemsOf([learnWait({ learn: { ...learnWait().learn, upTo: true } })]).join("\n"), /upTo only makes sense with learn\.minutes/);
  assert.match(problemsOf([{ id: "x", what: "the run", canStartEarly: true, observed: { minutes: 0 } }]).join("\n"), /observed\.minutes/);
  assert.match(problemsOf([]).join("\n"), /at least one entry/);
  assert.match(problemsOf([{ id: "Bad Id", what: "", canStartEarly: "yes", observed: { minutes: 1 } }]).join("\n"), /id must be lowercase/);
});

test("only a wait Learn states, or one of at least a minute, is flagged; planning minutes never come from nowhere", () => {
  const short = { id: "provisioning", what: "the agent being created", canStartEarly: false, observed: { minutes: 0.75 } };
  const lab = { id: "feature", waits: [short, learnWait(), { id: "eval", what: "the run", canStartEarly: true, observed: { minutes: 13 }, learn: { ...learnWait().learn, duration: "several minutes" } }] };
  const flagged = flaggedWaits(lab);
  assert.deepEqual(flagged.map((w) => w.id), ["publishing", "eval"]);
  assert.equal(HEADS_UP_MIN_MINUTES, 1);

  assert.equal(planMinutesOf(learnWait()), null, "'a few minutes' is not turned into a number");
  assert.equal(planMinutesOf(flagged[1]) ?? flagged[1].planMinutes, 13, "an observed figure is the planning figure");
  assert.equal(planMinutesOf({ learn: { ...learnWait().learn, minutes: 60, upTo: true } }), 60);

  assert.equal(formatWaitMinutes(0.75), "under a minute");
  assert.equal(formatWaitMinutes(13), "13 minutes");
  assert.equal(formatWaitMinutes(60), "1 hour");
  assert.equal(formatWaitMinutes(90), "1 hour 30 minutes");
});

test("the heads-up line quotes Learn, labels a reference-run figure, and never makes up a number", () => {
  const [learnOnly] = flaggedWaits({ waits: [learnWait()] });
  const line = waitHeadsUpLine(learnOnly);
  assert.match(line, /^> \*\*This step can take a few minutes \(publishing the agent\)\.\*\* Microsoft Learn says: "Publishing can take a few minutes\."/);
  assert.ok(WAIT_HEADS_UP_RE.test(line));
  assert.ok(!line.includes(OBSERVED_LABEL), "no reference-run label when there is no reference-run figure");
  assert.doesNotMatch(line.split("Microsoft Learn says")[0], /\d/, "the headline holds no figure Learn did not give");

  const [both] = flaggedWaits({ waits: [{ id: "eval", what: "the evaluation run", canStartEarly: true, learn: { ...learnWait().learn, says: "An evaluation takes a few minutes to run.", duration: "a few minutes" }, observed: { minutes: 13, note: "five test cases" } }] });
  const bothLine = waitHeadsUpLine(both);
  assert.match(bothLine, /This step can take about 13 minutes \(the evaluation run\)/);
  assert.match(bothLine, /In one reference run, five test cases took about 13 minutes \(observed in a reference run, not a published figure\)\./);

  const [lag] = flaggedWaits({ waits: [learnWait({ lag: true, beforeClass: true, canStartEarly: true })] });
  assert.match(waitHeadsUpLine(lag), /carry on and check again later/);
  assert.doesNotMatch(waitHeadsUpLine(lag), /Start it, then read/);
});

test("every reference-run figure in the shipped catalog prints with its label, and every Learn wait with its quote", () => {
  for (const feature of getFeatures().filter((f) => f.waits)) {
    for (const wait of flaggedWaits(feature)) {
      const line = waitHeadsUpLine(wait);
      assert.equal(line.includes(OBSERVED_LABEL), Boolean(wait.observed), `${feature.id}/${wait.id}: label only with an observed figure`);
      if (wait.learn) assert.ok(line.includes(wait.learn.says), `${feature.id}/${wait.id}: the Learn sentence is printed as written`);
    }
  }
});

test("the lab gate flags a module that has a wait but no heads-up line (polish), and nothing else", () => {
  const module = (label, title, withLine) => `### ${label} - ${title}

*Level 100 · about 10 minutes*

**What you are doing.** Publish it.

**Do this**
${withLine ? `\n${waitHeadsUpLines(getFeature("publish-agent")).join("\n")}\n` : ""}
1. Select **Publish**.

**What you should see.** After the last numbered step:

- Expected outcome: it is published.

**Check your work**

- [ ] The agent is published.

**Troubleshooting**

- **Printer is on fire.** Unplug it.

![The Publish dialog](assets/publish.png)
`;
  const lab = (body) => `# Lab\n\n## Overview\n\nHi.\n\n## Step-by-Step\n\n${body}\n## Validation / Success Criteria\n\n- done\n`;
  const without = scanLabMarkdown(lab(module("Step 1", "Publish the agent", false)), { moduleIds: ["publish-agent"] });
  const hit = without.findings.find((f) => f.code === "wait-not-flagged");
  assert.ok(hit, "the finding is reported");
  assert.equal(hit.severity, "polish");
  assert.match(hit.message, /publishing the agent/);

  const withLine = scanLabMarkdown(lab(module("Step 1", "Publish the agent", true)), { moduleIds: ["publish-agent"] });
  assert.ok(!withLine.findings.some((f) => f.code === "wait-not-flagged"));
  const shortOnly = scanLabMarkdown(lab(module("Step 1", "Create an agent", false)), { moduleIds: ["create-agent"] });
  assert.ok(!shortOnly.findings.some((f) => f.code === "wait-not-flagged"), "a wait under a minute needs no warning");
  const unknown = scanLabMarkdown(lab(module("Step 1", "Something", false)), { moduleIds: ["no-such-topic"] });
  assert.ok(!unknown.findings.some((f) => f.code === "wait-not-flagged"));
  const handWritten = scanLabMarkdown(lab(module("Step 1", "Publish", false)), {});
  assert.ok(!handWritten.findings.some((f) => f.code === "wait-not-flagged"), "a hand-written lab has no catalog topic to compare with");
});

test("the guide totals only the waits that have a figure, keeps hours-long waits out of the room, and flags a heavy module", () => {
  const modules = [
    { id: "a", order: 1, stepLabel: "Step 1", title: "Run it", targetMinutes: 20, validationAndDebrief: { discussionQuestion: "What did **you** see?" } },
    { id: "b", order: 2, stepLabel: "Step 2", title: "Teams", targetMinutes: 20, validationAndDebrief: { discussionQuestion: "Q?" } },
    { id: "c", order: 3, stepLabel: "Recap 1", title: "Old", targetMinutes: 10, isRecap: true },
  ];
  const features = {
    a: { waits: [{ id: "run", what: "the run", canStartEarly: true, observed: { minutes: 13 }, learn: { ...learnWait().learn, duration: "several minutes" } }] },
    b: { waits: [learnWait({ id: "policy", what: "a policy change", lag: true, beforeClass: true, canStartEarly: true, learn: { ...learnWait().learn, duration: "a few hours" } })] },
    c: { waits: [learnWait()] },
  };
  const out = buildWaitGuide({ modules, featureOf: (id) => features[id] });
  assert.equal(out.rows.length, 2, "a recap is not listed");
  const text = JSON.stringify(out.section);
  assert.match(text, /grows by about 13 minutes/);
  assert.match(text, /waits about 13 minutes of its 20 minutes/);
  assert.match(text, /What did you see\?/, "the debrief question is the filler, without Markdown marks");
  assert.match(text, /Not a classroom wait/);
  assert.equal(out.checklist.length, 1);
  assert.match(out.checklist[0], /^Do ahead \(Step 2: Teams\): a policy change can take a few hours\./);
  assert.deepEqual(buildWaitGuide({ modules, featureOf: () => null }), { rows: [], section: null, checklist: [] });
});

test("a generated lab carries the heads-up under Do this and the guide plans for it; a lab with no waits has neither", async () => {
  const root = mkdtempSync(join(tmpdir(), "waits-test-"));
  try {
    const built = await generateLab(
      { title: "Wait Test Lab", industry: "retail", includeCore: false, products: ["copilot-studio"], harness: "standard", level: 100, features: ["create-agent", "publish-agent", "channel-teams"] },
      { outputRoot: root, useLearnMcp: false, useLlm: false },
    );
    const lines = readFileSync(join(built.outputDir, "index.md"), "utf8").split("\n");
    const heads = lines.map((l, i) => ({ l, i })).filter(({ l }) => WAIT_HEADS_UP_RE.test(l));
    assert.equal(heads.length, 2, "publish and Teams are flagged; creating an agent (under a minute) is not");
    for (const { i } of heads) {
      const doThis = lines.lastIndexOf("**Do this**", i);
      const firstStep = lines.findIndex((l, j) => j > i && /^1\.\s/.test(l));
      assert.ok(doThis >= 0 && doThis < i && i < firstStep, "the line sits under Do this, before the numbered steps");
    }
    assert.ok(built.manifest.gate.polish >= 0);

    const md = renderFacilitatorGuideMarkdown(built.outputDir);
    assert.match(md, /### Steps That Wait \(Plan for Them\)/);
    assert.match(md, /Do ahead \(Step 3: Publish to Teams & Microsoft 365\)/);
    assert.match(md, /Microsoft Learn \(checked 2026-12-07\)/);
    const html = renderFacilitatorGuideHtml(built.outputDir);
    assert.match(html, /<h3>Steps That Wait \(Plan for Them\)<\/h3>/);

    const plain = await generateLab(
      { title: "No Wait Lab", industry: "retail", includeCore: false, products: ["copilot-studio"], harness: "standard", level: 100, features: ["create-agent"] },
      { outputRoot: root, useLearnMcp: false, useLlm: false },
    );
    assert.ok(!readFileSync(join(plain.outputDir, "index.md"), "utf8").split("\n").some((l) => WAIT_HEADS_UP_RE.test(l)));
    assert.doesNotMatch(renderFacilitatorGuideMarkdown(plain.outputDir), /Steps That Wait/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
