/**
 * The deck fidelity scorer and the visual gate. The scorer must pass the owner's reference decks (read in place from the folder
 * named by DECK_REFERENCE_DIR; the test skips cleanly when they are absent, as in CI) and must fail a deliberately poor deck
 * for the reasons the standard names. The pixel metrics are checked on synthetic pictures, so no PowerPoint is needed.
 * Offline and synthetic.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildZipBuffer } from "../lib/lab-builder/docx-builder.js";
import { loadDeckProfile, scoreDeck } from "../../tools/lab-builder/lib/deck-fidelity.mjs";
import { createImage, decodePng, encodePng, fillRect } from "../../tools/lab-builder/lib/png-tools.mjs";
import { analyzeSlide, judgeDeck } from "../../tools/lab-builder/lib/visual-metrics.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const referenceDir = process.env.DECK_REFERENCE_DIR || "";

function box({ id, name, x, y, cx, cy, text, size = 14, color = "1B2630", fill = null, anchor = "t" }) {
  const body = text
    ? `<a:p><a:r><a:rPr lang="en-US" sz="${size * 100}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr><a:t>${text}</a:t></a:r></a:p>`
    : '<a:p><a:endParaRPr lang="en-US" sz="400"/></a:p>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : "<a:noFill/>"}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

const slideXml = (bg, ...parts) => `<p:sld><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill></p:bgPr></p:bg><p:spTree>${parts.join("")}</p:spTree></p:cSld></p:sld>`;

/** The kind of deck the standard exists to prevent: label titles, one title repeated, half-blank, cut text, raw markdown, no notes. */
function poorDeck() {
  const entries = [
    { name: "ppt/slides/slide1.xml", data: slideXml("10303F", box({ id: 2, name: "Title", x: 640080, y: 1500000, cx: 7000000, cy: 1200000, text: "Create an agent", size: 40, color: "FFFFFF" })) },
  ];
  for (let n = 2; n <= 6; n += 1) {
    entries.push({
      name: `ppt/slides/slide${n}.xml`,
      data: slideXml(
        "F4F8FA",
        box({ id: 2, name: "Title", x: 640080, y: 500000, cx: 10800000, cy: 600000, text: "Create an agent - Essential Topic Takeaways", size: 22 }),
        box({ id: 3, name: "Card", x: 640080, y: 1300000, cx: 10800000, cy: 4800000, fill: "FFFFFF", text: `Read from [Learn](https://learn.microsoft.com/x). The agent object is the part everything else in Copilot Studio hangs off, and describing it in plain words lets the product draft a starting name, instructions, and suggestions for\u2026`, size: 12 }),
      ),
    });
  }
  return buildZipBuffer(entries);
}

test("the fidelity scorer fails a deliberately poor deck and names each reason", () => {
  const result = scoreDeck(poorDeck(), { family: "training" });
  assert.equal(result.pass, false);
  const failed = new Set(result.failures.map((c) => c.rule));
  for (const rule of ["roles", "title-unique", "title-action", "layout-variety", "notes", "no-cut-text", "no-raw-markup", "footer"]) {
    assert.ok(failed.has(rule), `${rule} should fail; failed: ${[...failed].join(", ")}`);
  }
  assert.ok(result.score < 70, `score ${result.score}`);
  const titles = result.failures.find((c) => c.rule === "title-action");
  assert.match(titles.message, /slot label|stem/);
});

/** A lab deck: a cover, an objectives slide, the lab's own verification slide and/or a quiz, and the sources. */
function labDeck({ verify = false, quiz = false } = {}) {
  const title = (text, size = 24) => box({ id: 2, name: "Title", x: 640080, y: 700000, cx: 10800000, cy: 600000, text, size });
  const eyebrow = (text) => box({ id: 3, name: "Eyebrow", x: 640080, y: 380000, cx: 8000000, cy: 260000, text, size: 11 });
  const body = box({ id: 4, name: "Body", x: 640080, y: 1500000, cx: 10800000, cy: 3000000, text: "The agent appears on the Agents page of your lab environment.", size: 18 });
  const slides = [
    slideXml("10303F", box({ id: 2, name: "Title", x: 640080, y: 1500000, cx: 7000000, cy: 1200000, text: "Create an agent", size: 40, color: "FFFFFF" })),
    slideXml("F4F8FA", eyebrow("OBJECTIVES"), title("What you will learn in this lab"), body),
    ...(verify ? [slideXml("F4F8FA", eyebrow("STEP 1 - CHECK YOUR WORK - 1 MIN"), title("Check your work: the agent appears on the Agents page"), body)] : []),
    ...(quiz ? [slideXml("F4F8FA", eyebrow("KNOWLEDGE CHECK"), title("Check your understanding"), body)] : []),
    slideXml("F4F8FA", eyebrow("SOURCES"), title("Sources"), body),
  ];
  return buildZipBuffer(slides.map((data, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data })));
}

test("a lab deck needs its Check your work slide, not a quiz: the verify role", () => {
  const roles = (options) => scoreDeck(labDeck(options), { family: "lab" }).checks.find((c) => c.rule === "roles");
  assert.equal(roles({ verify: true }).ok, true, "a Check your work slide and no quiz passes the roles rule");
  assert.equal(roles({ verify: true, quiz: true }).ok, true, "a quiz on top of it is allowed");
  const neither = roles({});
  assert.equal(neither.ok, false);
  assert.match(neither.message, /verify/);
  assert.equal(roles({ quiz: true }).ok, false, "a quiz does not stand in for the lab's own verification slide");
  // The training family keeps its quiz slide required.
  assert.match(scoreDeck(labDeck({ verify: true }), { family: "training" }).checks.find((c) => c.rule === "roles").message, /check/);
});

test("the owner's reference decks pass the fidelity scorer (skipped when they are not on this machine)", (t) => {
  const decks = ["Deck1", "Deck2", "Deck3", "Deck4"].map((n) => join(referenceDir, `${n}.pptx`));
  if (!referenceDir || !decks.every((d) => existsSync(d))) return t.skip("set DECK_REFERENCE_DIR to a folder with Deck1.pptx to Deck4.pptx");
  for (const file of decks) {
    const result = scoreDeck(readFileSync(file), { family: "training" });
    assert.equal(result.pass, true, `${file}: ${result.failures.map((c) => `${c.rule}: ${c.message}`).join(" | ")}`);
  }
});

test("check-deck-design prints the fidelity verdict, and --strict makes a fidelity failure fail the run", () => {
  const dir = mkdtempSync(join(tmpdir(), "deck-fidelity-"));
  try {
    const file = join(dir, "poor.pptx");
    writeFileSync(file, poorDeck());
    const run = (...extra) => spawnSync(process.execPath, [join(here, "../../tools/lab-builder/check-deck-design.mjs"), file, ...extra], { encoding: "utf8" });
    const plain = run("--family", "training");
    assert.match(plain.stdout, /fidelity \d+\/100 \(training, 6 slides\): FAIL/);
    assert.equal(run("--family", "training", "--strict").status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── The visual gate, on synthetic pictures ────────────────────────────────────

/** A slide picture with a title strip, a footer strip, and (when `filled`) lines of "text" across the whole content area. */
function picture({ filled }) {
  const image = createImage(1280, 720, [243, 247, 251]);
  fillRect(image, 60, 50, 700, 26, [30, 38, 51]);
  fillRect(image, 60, 694, 500, 8, [102, 114, 122]);
  if (filled) for (let y = 150; y < 640; y += 9) fillRect(image, 60, y, 1160, 2, [30, 38, 51]);
  return image;
}

test("the pixel gate passes a filled slide, fails a half-blank one, and the PNG reader round-trips what the sheets write", () => {
  const profile = loadDeckProfile();
  const judge = (filled) => judgeDeck([1, 2, 3, 4].map((number) => ({ number, first: number === 1, ...analyzeSlide(picture({ filled }), { first: number === 1 }) })), profile);
  assert.equal(judge(true).pass, true, judge(true).reasons.join("; "));
  const blank = judge(false);
  assert.equal(blank.pass, false);
  assert.match(blank.reasons.join(" "), /blank block takes/);

  const image = picture({ filled: true });
  const again = decodePng(encodePng(image));
  assert.equal(again.width, 1280);
  assert.deepEqual([...again.data.slice(0, 3000)], [...image.data.slice(0, 3000)]);
});
