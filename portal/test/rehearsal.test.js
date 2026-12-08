/**
 * The rehearsal record: the sheet, the totals saved in the manifest, the first-page line of the facilitator guide, and the
 * two lab gate rules. Fixtures are fictional and offline; everything is written into throwaway folders.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  REHEARSAL_STALE_DAYS,
  buildRehearsalSheet,
  initRehearsal,
  normalizeStatus,
  parseFilledSheetMarkdown,
  readFilledFile,
  recordRehearsal,
  renderRehearsalSheet,
  summarizeRehearsal,
  tallyRows,
} from "../lib/lab-builder/rehearsal.js";
import { scanLabDirectory, scanLabMarkdown } from "../lib/lab-builder/lab-gate.js";
import { buildFacilitatorGuideModel, renderFacilitatorGuideHtml, renderFacilitatorGuideMarkdown } from "../lib/lab-builder/facilitator-guide.js";
import { exportGeneratedLab } from "../lib/exporter.js";
import { learnerSafeManifest } from "../lib/lab-builder/learner-guide.js";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { buildExportSampleLabs } from "./fixtures/export-labs.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const MARKDOWN = `# Retail: Store Assistant

## Overview

Hello.

## Step-by-Step

### Step 1 - Create an agent

*Level 100 · about 15 minutes*

**What you are doing.** Create it.

**Do this**

1. Sign in to [Copilot Studio](https://copilotstudio.microsoft.com/).
2. Choose from:
   a. On the **Home** page, select **Agent**.
   b. On the **Agents** page, select **Create blank agent**.
3. Name it **Store Assistant**.

\`\`\`text
1. a numbered line inside a code fence is not a step
\`\`\`

**What you should see.** After the last numbered step:

- Expected outcome: The agent appears on the **Agents** page.

<details>
<summary>How this differs</summary>

1. a numbered line inside a details block is not a step

</details>

### Recap 1 - Test your agent

*Level 100 · about 10 minutes*

**Do this**

1. Open the test pane.

## Validation / Success Criteria

- [ ] **Create an agent:** The agent appears.

**End-to-end test**

- Ask the agent "What is our return policy?" and confirm the answer is grounded.
- Ask the agent "Who do I contact?" and confirm the answer cites a source.

If a check fails, start with the module that owns it.

## Cleanup

Remove the agent.
`;

function manifestOf(extra = {}) {
  return {
    slug: "retail-store-assistant",
    title: "Retail: Store Assistant",
    generatedAt: "2026-11-01T10:00:00.000Z",
    verifiedAt: "2026-11-01T10:00:05.000Z",
    request: { harness: "standard" },
    modules: [
      { id: "create-agent", name: "Create an agent", order: 1, minutes: 15 },
      { id: "test-agent", name: "Test your agent", order: 2, minutes: 10, role: "prerequisite" },
    ],
    ...extra,
  };
}

function makeLab(manifestExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rehearsal-test-"));
  writeFileSync(join(dir, "index.md"), MARKDOWN);
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifestOf(manifestExtra), null, 2)}\n`);
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const readManifest = (dir) => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const day = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0);

test("the sheet has one row for every numbered step and every final test question, and nothing else", () => {
  const { dir, cleanup } = makeLab();
  try {
    const sheet = buildRehearsalSheet(dir);
    assert.deepEqual(
      sheet.rows.map((r) => r.id),
      ["1.1", "1.2", "1.3", "R1.1", "Q1", "Q2"],
    );
    assert.deepEqual(sheet.totals, { modules: 2, steps: 4, questions: 2, rows: 6, plannedMinutes: 25 });
    assert.match(sheet.rows[1].text, /^Choose from: \(2 sub-steps\)$/);
    assert.equal(sheet.rows[0].text, "Sign in to Copilot Studio.");
    assert.equal(sheet.rows[4].text, 'Ask the agent "What is our return policy?" and confirm the answer is grounded.');
    assert.ok(sheet.rows.every((r) => r.status === "" && r.minutes === null && r.note === ""), "every row starts blank");
    assert.equal(sheet.modules[0].plannedMinutes, 15);
    assert.match(sheet.modules[0].expected[0], /^Expected outcome: The agent appears on the Agents page\.$/);
    assert.ok(sheet.rows.every((r) => !/code fence|details block/.test(r.text)));
  } finally {
    cleanup();
  }
});

test("the printable sheet lists every row with the four statuses and tells you what to do with each", () => {
  const { dir, cleanup } = makeLab();
  try {
    const md = renderRehearsalSheet(buildRehearsalSheet(dir));
    for (const status of ["PASS", "PARTIAL", "NOT RUN", "LIMITATION"]) assert.match(md, new RegExp(`\\*\\*${status}\\*\\*`));
    assert.match(md, /This sheet has 6 rows: 4 numbered steps in 2 modules and 2 final test questions\./);
    assert.match(md, /\| 1\.2 \| Choose from: \(2 sub-steps\) \|/);
    assert.match(md, /## Final test questions/);
    assert.doesNotMatch(md, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
  } finally {
    cleanup();
  }
});

test("status words read in any case and with a space or hyphen; a typo is refused, not counted", () => {
  assert.equal(normalizeStatus("pass"), "PASS");
  assert.equal(normalizeStatus("**Partial**"), "PARTIAL");
  assert.equal(normalizeStatus("not run"), "NOT-RUN");
  assert.equal(normalizeStatus("NOT_RUN"), "NOT-RUN");
  assert.equal(normalizeStatus("Limitation"), "LIMITATION");
  assert.equal(normalizeStatus("  "), "");
  assert.equal(normalizeStatus("passed it"), null);
  assert.deepEqual(tallyRows([{ id: "1.1", status: "PASS" }, { id: "1.2", status: "" }, { id: "1.3", status: "partial" }, { id: "1.4", status: "limitation" }]), {
    pass: 1,
    partial: 1,
    limitation: 1,
    notRun: 1,
  });
  assert.throws(() => tallyRows([{ id: "1.1", status: "fine" }]), /1\.1 \("fine"\)/);
});

test("init writes the working files into a rehearsal folder and never overwrites a file someone filled in", () => {
  const { dir, cleanup } = makeLab();
  try {
    const first = initRehearsal(dir);
    assert.equal(first.written.length, 2);
    assert.ok(existsSync(join(dir, "rehearsal", "rehearsal.json")));
    assert.ok(existsSync(join(dir, "rehearsal", "rehearsal-sheet.md")));

    const file = join(dir, "rehearsal", "rehearsal.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    data.rows[0].status = "PASS";
    writeFileSync(file, JSON.stringify(data));
    const second = initRehearsal(dir);
    assert.equal(second.written.length, 0);
    assert.equal(second.kept.length, 2);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).rows[0].status, "PASS");

    const forced = initRehearsal(dir, { force: true });
    assert.equal(forced.written.length, 2);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).rows[0].status, "");
  } finally {
    cleanup();
  }
});

test("recording totals a filled sheet into the manifest as a date and counts, with no names or notes", () => {
  const { dir, cleanup } = makeLab({ somethingElse: { keep: true } });
  try {
    initRehearsal(dir);
    const file = join(dir, "rehearsal", "rehearsal.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    data.rows[0].status = "PASS";
    data.rows[1].status = "Partial";
    data.rows[1].note = "Pat Example says the button moved";
    data.rows[2].status = "limitation";
    data.rows[3].status = "PASS";
    data.rows[4].status = "not run";
    // rows[5] stays blank, which counts as not run
    writeFileSync(file, JSON.stringify(data));

    const filled = readFilledFile(file);
    const record = recordRehearsal(dir, { counts: tallyRows(filled.rows), date: "2026-12-05", now: day(2026, 12, 7) });
    assert.deepEqual(record, { date: "2026-12-05", counts: { total: 6, pass: 2, partial: 1, limitation: 1, notRun: 2 } });

    const manifest = readManifest(dir);
    assert.deepEqual(Object.keys(manifest.rehearsal).sort(), ["counts", "date"]);
    assert.deepEqual(manifest.rehearsal, record);
    assert.doesNotMatch(JSON.stringify(manifest), /Pat Example|button moved/);
    assert.deepEqual(manifest.somethingElse, { keep: true }, "the rest of the manifest is untouched");
    assert.equal(manifest.title, "Retail: Store Assistant");
  } finally {
    cleanup();
  }
});

test("a sheet filled in as Markdown is read from its Status column, and recording refuses a bad or future date", () => {
  const { dir, cleanup } = makeLab();
  try {
    const sheet = renderRehearsalSheet(buildRehearsalSheet(dir))
      .replace("| 1.1 | Sign in to Copilot Studio. |  |  |  |", "| 1.1 | Sign in to Copilot Studio. | PASS | 1 | fine |")
      .replace("**Rehearsal date:** ____-__-__", "**Rehearsal date:** 2026-12-03");
    const parsed = parseFilledSheetMarkdown(sheet);
    assert.equal(parsed.date, "2026-12-03");
    assert.equal(parsed.rows.length, 6);
    assert.deepEqual(tallyRows(parsed.rows), { pass: 1, partial: 0, limitation: 0, notRun: 5 });

    const counts = { pass: 1, partial: 0, limitation: 0, notRun: 5 };
    assert.throws(() => recordRehearsal(dir, { counts, date: "2026-13-40", now: day(2026, 12, 7) }), /not a day/);
    assert.throws(() => recordRehearsal(dir, { counts, date: "2026-12-08", now: day(2026, 12, 7) }), /in the future/);
    assert.throws(() => recordRehearsal(dir, { counts: { ...counts, pass: -1 }, now: day(2026, 12, 7) }), /whole number/);
    assert.equal(readManifest(dir).rehearsal, undefined, "a refused record writes nothing");
  } finally {
    cleanup();
  }
});

test("the summary reads NOT REHEARSED, then the counts with fix as partial plus limitation", () => {
  const lab = { verifiedAt: "2026-11-01T10:00:05.000Z", generatedAt: "2026-11-01T10:00:00.000Z", now: day(2026, 12, 7) };
  const none = summarizeRehearsal(undefined, lab);
  assert.equal(none.rehearsed, false);
  assert.equal(none.line, "NOT REHEARSED");
  assert.equal(summarizeRehearsal({ date: "yesterday", counts: { pass: 1 } }, lab).line, "NOT REHEARSED", "an unreadable record is not trusted");

  const some = summarizeRehearsal({ date: "2026-12-05", counts: { total: 9, pass: 6, partial: 1, limitation: 1, notRun: 1 } }, lab);
  assert.equal(some.line, "Rehearsed on 2026-12-05: 6 pass, 2 fix, 1 not run");
  assert.equal(some.stale, null);
  assert.equal(summarizeRehearsal({ date: "2026-12-05", counts: { pass: 4, partial: 0, limitation: 0, notRun: 0 } }, lab).detail, "Every row was run and passed.");
});

test("a rehearsal is stale when the lab is newer than it, or when it is older than the limit in days", () => {
  const counts = { pass: 5, partial: 0, limitation: 0, notRun: 0 };
  const lab = { verifiedAt: "2026-11-20T08:00:00.000Z", generatedAt: "2026-11-20T07:59:00.000Z" };
  const newerLab = summarizeRehearsal({ date: "2026-11-19", counts }, { ...lab, now: day(2026, 11, 22) });
  assert.equal(newerLab.stale?.reason, "lab-changed");
  assert.equal(summarizeRehearsal({ date: "2026-11-20", counts }, { ...lab, now: day(2026, 11, 22) }).stale, null, "the same day is not older");

  assert.equal(REHEARSAL_STALE_DAYS, 14);
  assert.equal(summarizeRehearsal({ date: "2026-11-25", counts }, { ...lab, now: day(2026, 12, 9) }).stale, null, "14 days old is still current");
  const old = summarizeRehearsal({ date: "2026-11-25", counts }, { ...lab, now: day(2026, 12, 10) });
  assert.equal(old.stale?.reason, "too-old");
  assert.match(old.detail, /15 days old.*Rehearse again/);

  const noVerified = summarizeRehearsal({ date: "2026-11-19", counts }, { generatedAt: "2026-11-20T07:59:00.000Z", now: day(2026, 11, 22) });
  assert.equal(noVerified.stale?.reason, "lab-changed", "a lab with no link check falls back to its build date");
});

test("the lab gate reports not-rehearsed, then nothing once rehearsed, then rehearsal-stale as it ages (polish each)", () => {
  const { dir, cleanup } = makeLab();
  try {
    const now = day(2026, 12, 7);
    const codes = (result) => result.findings.filter((f) => f.code === "not-rehearsed" || f.code === "rehearsal-stale");

    const before = scanLabDirectory(dir, { now });
    const missing = codes(before);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].code, "not-rehearsed");
    assert.equal(missing[0].severity, "polish");
    assert.match(missing[0].fix, /PASS, PARTIAL, NOT RUN, or LIMITATION/);

    recordRehearsal(dir, { counts: { pass: 6, partial: 0, limitation: 0, notRun: 0 }, date: "2026-12-05", now });
    assert.deepEqual(codes(scanLabDirectory(dir, { now })), []);

    const aged = codes(scanLabDirectory(dir, { now: day(2026, 12, 30) }));
    assert.equal(aged.length, 1);
    assert.equal(aged[0].code, "rehearsal-stale");
    assert.equal(aged[0].severity, "polish");
    assert.match(aged[0].message, /25 days old/);

    const changed = readManifest(dir);
    changed.verifiedAt = "2026-12-06T09:00:00.000Z";
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(changed));
    const newer = codes(scanLabDirectory(dir, { now }));
    assert.equal(newer[0].code, "rehearsal-stale");
    assert.match(newer[0].message, /built or verified on 2026-12-06/);
  } finally {
    cleanup();
  }
});

test("the rules apply only to a generated lab read from its folder, never to a lab being built or a hand-written one", () => {
  const atBuild = scanLabMarkdown(MARKDOWN, { moduleIds: ["create-agent", "test-agent"], manifest: { title: "x", request: {} } });
  assert.ok(!atBuild.findings.some((f) => f.code === "not-rehearsed"));
  const handWritten = scanLabMarkdown(MARKDOWN, {});
  assert.ok(!handWritten.findings.some((f) => f.code === "not-rehearsed"));
});

test("the facilitator guide says NOT REHEARSED, then the counts, on its first page, and carries the walkthrough", async () => {
  const { root, labs, cleanup } = await buildExportSampleLabs(["single"]);
  try {
    const labDir = labs.single.outputDir;

    const before = renderFacilitatorGuideMarkdown(labDir);
    const firstPage = before.split("## 1. Workshop Overview")[0];
    assert.match(firstPage, /\*\*Rehearsal record:\*\* NOT REHEARSED\./);
    assert.match(before, /### Rehearse the Lab One Week Before \(the Rehearsal Record\)/);
    const sheet = buildRehearsalSheet(labDir);
    assert.ok(sheet.totals.steps > 0 && sheet.totals.questions > 0, "a generated lab has steps and final test questions");
    assert.ok(before.includes(`This lab has ${sheet.totals.steps} numbered step`), "the walkthrough counts this lab's own steps");
    assert.match(before, /\*\*LIMITATION\*\* \|/);
    assert.match(before, /rehearsal\.mjs --lab [^ ]+ --init/);
    assert.match(before, /- \[ \] The rehearsal record on the first page of this guide/);

    const today = new Date();
    const counts = { pass: sheet.totals.rows - 3, partial: 1, limitation: 1, notRun: 1 };
    recordRehearsal(labDir, { counts, now: today });
    const after = renderFacilitatorGuideMarkdown(labDir);
    const label = new RegExp(`\\*\\*Rehearsal record:\\*\\* Rehearsed on \\d{4}-\\d{2}-\\d{2}: ${sheet.totals.rows - 3} pass, 2 fix, 1 not run\\.`);
    assert.match(after.split("## 1. Workshop Overview")[0], label);
    assert.doesNotMatch(after.split("## 1. Workshop Overview")[0], /NOT REHEARSED/);

    const html = renderFacilitatorGuideHtml(labDir);
    assert.match(html, /<strong>Rehearsal record:<\/strong> Rehearsed on/);
    assert.match(html, /<h3>Rehearse the Lab One Week Before \(the Rehearsal Record\)<\/h3>/);
    assert.match(html, /<code>node tools\/lab-builder\/rehearsal\.mjs --lab [^<]+ --init<\/code>/);

    const model = buildFacilitatorGuideModel(labDir);
    assert.equal(model.rehearsal.rehearsed, true);
    assert.equal(model.rehearsal.fix, 2);
  } finally {
    cleanup();
    void root;
  }
});

test("the rehearsal folder and record never reach a learner package", async () => {
  const { root, labs, cleanup } = await buildExportSampleLabs(["single"]);
  try {
    const { labId, outputDir } = labs.single;
    initRehearsal(outputDir);
    const file = join(outputDir, "rehearsal", "rehearsal.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    data.rows[0].note = "private note for the trainer";
    writeFileSync(file, JSON.stringify(data));
    recordRehearsal(outputDir, { counts: { pass: 1, partial: 0, limitation: 0, notRun: 0 } });

    const chunks = [];
    const sink = new Writable({ write(chunk, _enc, done) { chunks.push(chunk); done(); } });
    await exportGeneratedLab(root, labId, {}, sink, {});
    const zip = readZipStrict(Buffer.concat(chunks), { opc: false });
    assert.deepEqual(zip.problems, []);
    const names = [...zip.entries.keys()];
    assert.ok(names.length > 5);
    assert.ok(!names.some((n) => /rehearsal/i.test(n)), "no rehearsal file is exported");
    const manifestEntry = names.find((n) => /\/manifest\.json$/.test(n));
    assert.ok(manifestEntry, "the lab manifest is exported");
    assert.equal("rehearsal" in JSON.parse(zip.entries.get(manifestEntry).toString("utf8")), false, "and its copy carries no record");
    for (const name of names) assert.doesNotMatch(zip.entries.get(name).toString("latin1"), /private note for the trainer/);
  } finally {
    cleanup();
  }
});

test("a learner copy of a manifest drops the rehearsal record and keeps the rest", () => {
  const copy = learnerSafeManifest({ title: "Lab", rehearsal: { date: "2026-12-05", counts: { total: 1, pass: 1, partial: 0, limitation: 0, notRun: 0 } }, adminPrerequisites: { x: 1 } });
  assert.equal(copy.title, "Lab");
  assert.ok(!("rehearsal" in copy));
  assert.ok(!("adminPrerequisites" in copy));
});
