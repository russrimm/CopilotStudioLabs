/**
 * Design QA for generated decks. The QA reads the finished PowerPoint files (slide XML) and fails on text that overflows its
 * shape, text under the minimum size, text that lands on other text, a picture, diagram, or table with no alt text (or a
 * text-less shape that is not marked decorative), and text under 4.5:1 against the color behind it.
 *
 * First the QA itself is checked on hand-made slides (it must catch each defect and pass a clean slide). Then every kind of
 * deck the portal draws (the pre-lab training decks and the lab decks with screenshots) must pass it, with the default look and
 * with brand colors that start too light or fonts that run wide. Offline and synthetic: Contoso and Fabrikam only.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { generateLab } from "../lib/lab-builder/generator.js";
import { renderMarkdownToPptxBuffer } from "../lib/lab-builder/pptx-builder.js";
import { buildTrainingPlan } from "../lib/lab-builder/training-plan.js";
import { planDecks } from "../lib/lab-builder/training-decks.js";
import { renderTrainingDeck } from "../lib/lab-builder/training-pptx.js";
import { auditPptx, auditSlide, formatQaProblems, parseSlide } from "../../tools/lab-builder/lib/deck-qa.mjs";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { SAMPLE_LABS } from "./fixtures/training-labs.js";
import { makeLogoPng } from "./fixtures/pptx-layout.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const offline = { write: false, useLearnMcp: false, useLlm: false };
const BRANDS = {
  default: undefined,
  navyBlue: { companyName: "Fabrikam Learning", primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri", footerText: "Fabrikam internal training", logoBuffer: makeLogoPng() },
  lightYellow: { primaryColor: "#ffd400", secondaryColor: "#f6e05e", font: "verdana" },
  wine: { primaryColor: "#7a1f5c", font: "georgia" },
};
const MIXED = ["mc-harness-choice", "dlp-governance", "create-agent", "agent-instructions", "knowledge-sharepoint", "mc-create-agent", "mc-instructions", "mc-knowledge", "mc-memory", "alm-solutions"];
const cleanups = [];
const ctx = {};
const here = fileURLToPath(new URL(".", import.meta.url));

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "deck-qa-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  ctx.root = root;
  ctx.labs = {};
  for (const name of ["level100", "level200"]) ctx.labs[name] = await generateLab({ ...SAMPLE_LABS[name] }, offline);
  ctx.labs.both = await generateLab({ harnessMode: "both", products: ["copilot-studio"], industry: "retail", includeKnowledgeCheck: false, title: "Contoso Retail Agents Lab", features: MIXED }, offline);
});

after(() => {
  for (const clean of cleanups.reverse()) clean();
});

// ── The QA on hand-made slides ────────────────────────────────────────────────

function shape({ id = 2, name = "Text", x = 640080, y = 1220000, cx = 4000000, cy = 800000, fill = null, runs = [], decorative = false, insets = 91440 }) {
  const mark = decorative ? '<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>' : "";
  const body = runs.length
    ? runs.map((r) => `<a:p><a:pPr algn="l"><a:lnSpc><a:spcPct val="118000"/></a:lnSpc><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" sz="${Math.round((r.size || 14) * 100)}"${r.bold ? ' b="1"' : ""}><a:solidFill><a:srgbClr val="${r.color || "1E293B"}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr><a:t>${r.text}</a:t></a:r></a:p>`).join("")
    : '<a:p><a:endParaRPr lang="en-US" sz="400"/></a:p>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}">${mark}</p:cNvPr><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : "<a:noFill/>"}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${insets}" tIns="${insets}" rIns="${insets}" bIns="${insets}" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

const picture = (descr, { x = 640080, y = 3000000, cx = 3000000, cy = 1800000 } = {}) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Screenshot 9"${descr ? ` descr="${descr}"` : ""}/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`;

const slide = (...parts) => `<p:sld><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg><p:spTree>${parts.join("")}</p:spTree></p:cSld></p:sld>`;
const rulesOf = (xml) => [...new Set(auditSlide(xml, "test").problems.map((p) => p.rule))].sort();

test("the QA passes a clean slide and catches each kind of defect", () => {
  const clean = slide(shape({ runs: [{ text: "A clear sentence at a readable size.", size: 16 }] }), picture("A screenshot of the Agents page with the More create options menu open."), shape({ id: 4, name: "Bar", y: 0, cx: 12192000, cy: 68580, fill: "0F6CBD", decorative: true }));
  assert.deepEqual(auditSlide(clean, "clean").problems, []);

  assert.deepEqual(rulesOf(slide(shape({ runs: [{ text: "Small body text", size: 10 }] }))), ["font"], "text under 12 pt");
  assert.deepEqual(rulesOf(slide(shape({ cy: 300000, runs: [{ text: "This sentence is much too long for the little box it was put in, so it needs more lines than the box can hold.", size: 18 }] }))), ["overflow"]);
  assert.deepEqual(
    rulesOf(slide(shape({ id: 2, name: "First", runs: [{ text: "First box of text", size: 16 }] }), shape({ id: 3, name: "Second", y: 1300000, runs: [{ text: "Second box on top of it", size: 16 }] }))),
    ["overlap"],
    "two text boxes whose text lands on the same place",
  );
  assert.deepEqual(rulesOf(slide(shape({ runs: [{ text: "Text", size: 16 }] }), picture(""))), ["alt"], "a picture with no alt text");
  assert.deepEqual(rulesOf(slide(shape({ runs: [{ text: "Text", size: 16 }] }), shape({ id: 5, name: "Bar", y: 0, cx: 12192000, cy: 68580, fill: "0F6CBD" }))), ["alt"], "a shape with no text that is not marked decorative");
  assert.deepEqual(rulesOf(slide(shape({ runs: [{ text: "Pale text", size: 16, color: "BBBBBB" }] }))), ["contrast"]);
  assert.deepEqual(rulesOf(slide(shape({ fill: "FFD400", runs: [{ text: "White on yellow", size: 16, color: "FFFFFF" }] }))), ["contrast"], "contrast is judged against the shape's own fill");
  // Small caps labels and the footer may be 10 pt; body text may not.
  assert.deepEqual(rulesOf(slide(shape({ name: "Footer Context", y: 6492240, cy: 250000, insets: 0, runs: [{ text: "Contoso Lab", size: 10 }] }))), []);
});

test("the QA reads a real deck's slides, and a deck with no problems says so", () => {
  const lab = ctx.labs.level100;
  const buffer = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest });
  const report = auditPptx(buffer);
  assert.ok(report.slides > 20, `${report.slides} slides audited`);
  assert.deepEqual(report.problems, [], formatQaProblems(report.problems));
  const xml = readZipStrict(buffer, { opc: false }).entries.get("ppt/slides/slide2.xml").toString("utf8");
  assert.ok(parseSlide(xml).items.some((i) => i.type === "text" && i.name === "Slide Title"), "shapes are read in slide coordinates");
});

// ── Every deck the portal draws passes ────────────────────────────────────────

test("every pre-lab training deck passes the design QA, with the default look and with brand colors and fonts", () => {
  const problems = [];
  let decks = 0;
  for (const [labName, lab] of Object.entries(ctx.labs)) {
    const plan = buildTrainingPlan({ markdown: lab.markdown, manifest: lab.manifest, labId: `qa-${labName}` });
    const all = planDecks(plan);
    for (const brand of Object.keys(BRANDS)) {
      // The complete deck and the foundations deck carry every slide kind; one topic deck per lab covers the rest.
      const chosen = brand === "default" ? all : all.filter((d) => d.descriptor.kind !== "topic" || d.descriptor.key === "1");
      for (const deck of chosen) {
        decks += 1;
        const report = auditPptx(renderTrainingDeck(deck.spec, { branding: BRANDS[brand] }).buffer);
        for (const p of report.problems) problems.push({ ...p, slide: `${labName}/${deck.descriptor.key}/${brand} ${p.slide}` });
      }
    }
  }
  assert.ok(decks > 40, `${decks} decks audited`);
  assert.deepEqual(problems, [], formatQaProblems(problems));
});

test("every lab deck, with screenshots, passes the design QA with the default look and with brand colors and fonts", () => {
  const png = makeLogoPng(1280, 720, [40, 80, 140]);
  const problems = [];
  let slides = 0;
  let pictures = 0;
  for (const [labName, lab] of Object.entries(ctx.labs)) {
    for (const brand of Object.keys(BRANDS)) {
      const buffer = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, branding: BRANDS[brand], resolveImageBuffer: () => png });
      const report = auditPptx(buffer);
      slides += report.slides;
      pictures += [...readZipStrict(buffer, { opc: false }).entries.keys()].filter((n) => /^ppt\/media\//.test(n)).length;
      for (const p of report.problems) problems.push({ ...p, slide: `${labName}/${brand} ${p.slide}` });
    }
  }
  assert.ok(slides > 600 && pictures > 0, `${slides} slides audited, ${pictures} pictures embedded`);
  assert.deepEqual(problems, [], formatQaProblems(problems));
});

// ── What the QA is there to protect ───────────────────────────────────────────

test("a lab deck shows its screenshot large, framed, with the lab's own alt text, and never repeats a list across slides", () => {
  const lab = ctx.labs.level100;
  const png = makeLogoPng(1280, 720, [40, 80, 140]);
  const buffer = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, resolveImageBuffer: () => png });
  const zip = readZipStrict(buffer, { opc: false });
  const names = [...zip.entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const pics = [];
  const listed = new Map();
  for (const name of names) {
    const { items } = parseSlide(zip.entries.get(name).toString("utf8"));
    for (const item of items) {
      if (item.type === "pic" && item.name.startsWith("Screenshot")) pics.push(item);
      if (item.name === "Troubleshooting Card" || item.name === "Check Your Work Card") {
        for (const p of item.paragraphs.slice(1)) if (p.text.length > 20) listed.set(p.text, (listed.get(p.text) || 0) + 1);
      }
    }
  }
  assert.ok(pics.length >= 4, `${pics.length} screenshots on slides`);
  for (const pic of pics) {
    assert.ok(pic.cx >= 4400000, `a screenshot is ${Math.round(pic.cx / 914400 * 10) / 10} in wide, large enough to read`);
    assert.ok(pic.descr.length >= 25 && pic.descr !== "Topic screenshot", `alt text is the lab's own description: "${pic.descr}"`);
  }
  assert.deepEqual([...listed].filter(([, n]) => n > 1).map(([text]) => text), [], "no check or troubleshooting item is shown on two slides");
});

test("a deck of mostly short content is set larger, not small in a big card", () => {
  const lab = ctx.labs.level100;
  const report = auditPptx(renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest }));
  const sizes = report.stats.slides.length;
  assert.ok(sizes > 20);
  // Body text on the topic slides reaches at least 14 pt on most slides: the old decks set it at 11 to 12 pt.
  const zip = readZipStrict(renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest }), { opc: false });
  let large = 0;
  let total = 0;
  for (const name of [...zip.entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const { items } = parseSlide(zip.entries.get(name).toString("utf8"));
    const body = items.filter((i) => i.type === "text" && /Card$|Steps$/.test(i.name));
    if (!body.length) continue;
    total += 1;
    const biggest = Math.max(...body.flatMap((i) => i.paragraphs.flatMap((p) => p.runs.map((r) => r.sizePt))));
    if (biggest >= 14) large += 1;
  }
  assert.ok(total > 10 && large / total > 0.8, `${large} of ${total} card slides reach 14 pt`);
});

test("the check-deck-design command exits 0 for a clean deck and 1 for a missing one", () => {
  const lab = ctx.labs.level100;
  const file = join(ctx.root, "clean.pptx");
  writeFileSync(file, renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest }));
  const run = (arg) => spawnSync(process.execPath, [join(here, "../../tools/lab-builder/check-deck-design.mjs"), arg], { encoding: "utf8" });
  const ok = run(file);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /1 deck\(s\) checked, 0 with problems/);
  assert.equal(run(join(ctx.root, "missing.pptx")).status, 1);
});
