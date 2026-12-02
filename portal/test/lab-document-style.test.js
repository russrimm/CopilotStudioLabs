import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

import { contrastRatio } from "../lib/lab-builder/brand-theme.js";
import {
  DEFAULT_LAB_DOC_PALETTE,
  LAB_DOC_PALETTES,
  calloutKindForLead,
  resolveLabDocStyle,
  splitStepHeading,
} from "../lib/lab-builder/lab-document-style.js";
import { prepareLabDocumentMarkdown, summarizeLabValidation, validationSummaryMarkdown } from "../lib/lab-builder/lab-document.js";
import { checkDocxDocument, checkHtmlDocument, checkLabDocument, checkPdfDocument, readZipEntries } from "../lib/lab-builder/lab-document-check.js";
import { renderMarkdownToPdfBuffer } from "../lib/lab-builder/pdf-builder.js";
import { buildZipBuffer, renderMarkdownToDocxBuffer } from "../lib/lab-builder/docx-builder.js";
import { renderStandaloneLabHtml } from "../lib/lab-builder/html-lab.js";
import { renderLabMarkdown } from "../lib/markdown.js";
import { renderGeneratedLabDocx, renderGeneratedLabHtml, renderGeneratedLabPdf } from "../lib/exporter.js";
import { buildExportSampleLabs } from "./fixtures/export-labs.js";
import { homePage } from "./fixtures/block-pictures.js";

const codes = (report) => report.problems.map((p) => p.code);

// ── The style ────────────────────────────────────────────────────────────────

test("every palette keeps its text roles at 4.5:1 and white header text on the header fill", () => {
  for (const palette of Object.keys(LAB_DOC_PALETTES)) {
    const style = resolveLabDocStyle({ palette });
    assert.ok(contrastRatio("#ffffff", style.structureFill) >= 4.5, `${palette}: white on the header fill`);
    for (const [name, color] of Object.entries({ structureText: style.structureText, emphasisText: style.emphasisText, warnText: style.warnText, muted: style.muted, ink: style.ink })) {
      for (const surface of ["#ffffff", style.band]) assert.ok(contrastRatio(color, surface) >= 4.5, `${palette}: ${name} on ${surface}`);
    }
    for (const [kind, colors] of Object.entries(style.callout)) assert.ok(contrastRatio(colors.lead, style.band) >= 4.5, `${palette}: the ${kind} lead-in on the callout band`);
  }
});

test("the default is the reference purple; a brand's primary replaces it, the portal default blue does not, and a dark brand color stays readable", () => {
  assert.equal(DEFAULT_LAB_DOC_PALETTE, "purple-pink");
  assert.equal(resolveLabDocStyle().structure, "#7b3fe4");
  assert.equal(resolveLabDocStyle({ branding: { primaryColor: "#4f8ff7" } }).structure, "#7b3fe4", "the portal's own default color is no brand");
  assert.equal(resolveLabDocStyle({ palette: "teal-amber" }).structure, "#13827c");
  const brand = resolveLabDocStyle({ branding: { primaryColor: "#ffff00", secondaryColor: "#c2410c" } });
  assert.equal(brand.structure, "#ffff00");
  assert.equal(brand.emphasis, "#c2410c");
  assert.ok(contrastRatio("#ffffff", brand.structureFill) >= 4.5, "white header text on a yellow brand color");
  assert.ok(contrastRatio(brand.structureText, "#ffffff") >= 4.5, "links in a yellow brand color");
});

test("step headings and callout lead-ins are recognised", () => {
  assert.deepEqual(splitStepHeading("Step 3 - Test your agent"), { word: "Step", number: "3", title: "Test your agent" });
  assert.equal(splitStepHeading("Solution Architecture"), null);
  assert.equal(calloutKindForLead("From the docs:"), "docs");
  assert.equal(calloutKindForLead("What was validated."), "validated");
  assert.equal(calloutKindForLead("Why this wording?"), "why");
  assert.equal(calloutKindForLead("Sample input."), "info");
});

// ── The record-based parts ───────────────────────────────────────────────────

const RECORD = {
  manifest: {
    verifiedAt: "2026-11-21T10:00:00Z",
    linkCheck: { enabled: true, verifiedAt: "2026-11-21T10:00:00Z", checked: 10, ok: 10, broken: 0, unreachable: 0 },
    validation: { passed: 24, failed: 0, checkedAt: "2026-11-28T03:00:00Z" },
    modules: [
      { name: "Create an agent", stepLabel: "Step 1", steps: { source: "doc-derived", fetchedAt: "2026-11-21T09:00:00Z" } },
      { name: "Test your agent", stepLabel: "Step 2", steps: { source: "doc-derived", fetchedAt: "2026-11-21T09:00:00Z" } },
      { name: "Publish the agent", stepLabel: "Step 3", steps: { source: "catalog-fallback" }, catalog: { lastVerified: "2026-11-14" } },
    ],
  },
  shots: [
    { filename: "a.png", labSection: "Step 1 - Create an agent", status: "captured" },
    { filename: "b.png", labSection: "Step 1 - Create an agent", status: "captured" },
    { filename: "c.png", labSection: "Step 2 - Test your agent", status: "pending" },
    { filename: "d.png", labSection: "Step 3 - Publish the agent", status: "captured" },
  ],
  hasPicture: (name) => name !== "c.png",
};

test("a step is PASS only when its steps were read from Learn and every picture is captured", () => {
  const summary = summarizeLabValidation(RECORD);
  assert.deepEqual(summary.rows.map((r) => [r.id, r.status]), [["1", "PASS"], ["2", "NOT-RUN"], ["3", "NOT-RUN"]]);
  assert.match(summary.rows[1].observed, /0 of 1 picture captured, 1 pending/);
  assert.match(summary.rows[2].observed, /Curated steps, last verified 2026-11-14/);
  assert.equal(summary.passed, 1);
  // A reused picture is another lab's, so it never earns PASS.
  const reused = summarizeLabValidation({ ...RECORD, shots: RECORD.shots.map((s) => (s.filename === "a.png" ? { ...s, status: "reused" } : s)) });
  assert.equal(reused.rows[0].status, "NOT-RUN");
  // No picture planned: nothing was captured, so nothing passes.
  assert.equal(summarizeLabValidation({ ...RECORD, shots: [] }).rows[0].status, "NOT-RUN");
});

test("the validated callout, the Terms table, and the Validation summary come from the record, in order", () => {
  const md = [
    "# Lab",
    "",
    "## Overview",
    "",
    "Text.",
    "",
    "## Prerequisites",
    "",
    "- A thing.",
    "",
    "## The Scenario",
    "",
    "Scenario.",
    "",
    "## Cleanup",
    "",
    "- Remove it.",
    "",
    "## Glossary",
    "",
    "The terms this lab introduces, in one line each.",
    "",
    "- **Create an agent:** The agent object.",
    "- **Test | pipe:** A term with a pipe.",
    "",
    "## Where to Go Next",
    "",
    "- Read.",
    "",
  ].join("\n");
  const out = prepareLabDocumentMarkdown(md, RECORD);
  const at = (heading) => out.indexOf(heading);
  assert.ok(at("> **What was validated.**") > 0 && at("> **What was validated.**") < at("## Overview"));
  assert.match(out, /On 2026-11-21, 10 of 10 Microsoft Learn links in this lab were confirmed to resolve\./);
  assert.match(out, /The steps in 2 of 3 modules were read from the current Microsoft Learn page on 2026-11-21; 1 module uses curated steps that were not re-read\./);
  assert.match(out, /3 of 4 pictures were captured from the product \(1 not captured yet\)\./);
  assert.match(out, /passed 24 of 24 on 2026-11-28/);
  assert.ok(at("## Prerequisites") < at("## Terms") && at("## Terms") < at("## The Scenario"), "the Terms table follows the prerequisites");
  assert.doesNotMatch(out, /## Glossary/);
  assert.match(out, /\| Term \| Meaning in this lab \|\n\|---\|---\|\n\| Create an agent \| The agent object\. \|\n\| Test \\\| pipe \| A term with a pipe\. \|/);
  assert.ok(at("## Cleanup") < at("## Validation summary") && at("## Validation summary") < at("## Where to Go Next"));
  assert.match(out, /\| 1 \| Create an agent \| PASS \|/);
  assert.match(validationSummaryMarkdown(summarizeLabValidation(RECORD)), /1 of 3 steps is marked PASS/);
});

test("nothing is added when there is no record, and the glossary is left alone when it is not a plain list", () => {
  const md = "# Lab\n\n## Overview\n\nText.\n\n## Glossary\n\nFree text, not a list.\n";
  assert.equal(prepareLabDocumentMarkdown(md, {}), md);
  assert.equal(prepareLabDocumentMarkdown(md, { manifest: { modules: [] } }), md);
});

// ── The checker on documents the builders write ─────────────────────────────

/** A whole-lab Markdown with every required section, many steps, and a picture, so page breaks fall in many places. */
function sampleLab(extraWords) {
  const filler = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const steps = Array.from({ length: 14 }, (_, i) => [
    `### Step ${i + 1} - Do thing number ${i + 1}`,
    "",
    `*Level 100 - about ${10 + i} minutes*`,
    "",
    `**What you are doing.** ${filler(40 + extraWords * (i % 5))}`,
    "",
    "> **From the docs:** A quoted passage that is long enough to wrap on to a second line of the callout box on the page.",
    "",
    "**Do this**",
    "",
    "1. Open the page.",
    "2. Select **Create**.",
    "",
    `![The page for step ${i + 1}.](assets/p${i}.png)`,
    "",
    `*Figure ${i + 1}.1. The page for step ${i + 1}.*`,
    "",
    "**Check your work**",
    "",
    "- [ ] The thing exists.",
    "",
    "**Troubleshooting**",
    "",
    "- **Watch for this.** It might not show.",
    "",
  ]).flat();
  return [
    "# Sample lab",
    "",
    "*A sample for the structure check.*",
    "",
    "| Field | Details |",
    "|---|---|",
    "| LEVEL | 100 |",
    "",
    "## Overview",
    "",
    "Overview text.",
    "",
    "## Learning Objectives",
    "",
    "- Do the thing.",
    "",
    "## Time Estimate",
    "",
    "| Step | Module | Estimated time |",
    "|---|---|---|",
    "| Step 1 | Do thing number 1 | about 10 min |",
    "",
    "## Prerequisites",
    "",
    "- A browser.",
    "",
    "## Step-by-Step",
    "",
    ...steps,
    "## Cleanup",
    "",
    "- Remove it.",
    "",
    "## Where to Go Next",
    "",
    "- [Learn](https://learn.microsoft.com/)",
    "",
  ].join("\n");
}

const picture = homePage();
const options = { title: "Sample lab", resolveImageBuffer: () => picture };

test("built PDF, Word, and HTML documents pass the structure check at many page-break positions", () => {
  for (const extra of [0, 7, 19, 33, 52]) {
    const md = sampleLab(extra);
    const pdf = checkLabDocument(renderMarkdownToPdfBuffer(md, options), { format: "pdf" });
    assert.deepEqual(pdf.problems, [], `PDF with ${extra} extra words`);
    assert.ok(pdf.stats.pages > 5 && pdf.stats.pictures === 14, "the sample is long and holds all pictures");
    const docx = checkLabDocument(renderMarkdownToDocxBuffer(md, options), { format: "docx" });
    assert.deepEqual(docx.problems, [], `Word with ${extra} extra words`);
  }
  const html = checkLabDocument(renderStandaloneLabHtml(sampleLab(0), { ...options, renderMarkdown: renderLabMarkdown, resolveImageSrc: () => "data:image/png;base64,AAAA" }), { format: "html" });
  assert.deepEqual(html.problems, []);
});

test("a built lab from the generator passes the structure check in every format", async (t) => {
  const built = await buildExportSampleLabs(["single"]);
  t.after(() => built.cleanup());
  const { labId } = built.labs.single;
  const pdf = checkLabDocument(renderGeneratedLabPdf(built.root, labId).buffer, { format: "pdf" });
  const docx = checkLabDocument(renderGeneratedLabDocx(built.root, labId).buffer, { format: "docx" });
  const html = checkLabDocument(renderGeneratedLabHtml(built.root, labId).html, { format: "html" });
  assert.deepEqual(pdf.problems, [], "PDF");
  assert.deepEqual(docx.problems, [], "Word");
  assert.deepEqual(html.problems, [], "HTML");
});

// ── The checker finds what it should ─────────────────────────────────────────

/** A PDF in the shape the portal writes, from per-page operator lists. */
function fakePdf(pages) {
  const chunks = [Buffer.from("%PDF-1.4\n")];
  const kids = [];
  let id = 3;
  const body = [];
  for (const ops of pages) {
    const content = deflateSync(Buffer.from(`${ops.join("\n")}\n`, "latin1"));
    const contentId = id++;
    const pageId = id++;
    body.push(Buffer.from(`${contentId} 0 obj\n<< /Filter /FlateDecode /Length ${content.length} >>\nstream\n`), content, Buffer.from("\nendstream\nendobj\n"));
    body.push(Buffer.from(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R >>\nendobj\n`));
    kids.push(pageId);
  }
  chunks.push(Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"), Buffer.from(`2 0 obj\n<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>\nendobj\n`), ...body);
  return Buffer.concat(chunks);
}
const text = (font, size, y, value, color = "0.13 0.17 0.2") => `BT /${font} ${size} Tf ${color} rg 54 ${y} Td (${value}) Tj ET`;
const furniture = (n) => [text("F1", 8, 759, "Sample lab", "0.35 0.4 0.44"), text("F1", 8, 28, `Fictional training content. Page ${n}`, "0.35 0.4 0.44")];

test("a heading, a table header row, a picture without a caption, and small text in a PDF are found", () => {
  const clean = checkPdfDocument(fakePdf([[...furniture(1), text("F1", 10.5, 700, "Body text."), text("F1", 10.5, 100, "More body text.")], [...furniture(2), text("F1", 10.5, 700, "Next page.")]]), { sections: false });
  assert.deepEqual(clean.problems, []);

  const heading = checkPdfDocument(fakePdf([[...furniture(1), text("F1", 10.5, 700, "Body."), text("F2", 13.6, 80, "A heading")], [...furniture(2), text("F1", 10.5, 700, "Content.")]]), { sections: false });
  assert.deepEqual(codes(heading), ["heading-at-page-foot"]);

  const tableHeader = checkPdfDocument(fakePdf([[...furniture(1), text("F1", 10.5, 700, "Body."), text("F2", 9.5, 80, "Step", "1 1 1")], [...furniture(2), text("F1", 10.5, 700, "Rows.")]]), { sections: false });
  assert.deepEqual(codes(tableHeader), ["table-header-at-page-foot"]);

  const noCaption = checkPdfDocument(fakePdf([[...furniture(1), "q 400 0 0 200 54 300 cm /Im1 Do Q", text("F1", 10.5, 250, "Body under the picture.")]]), { sections: false });
  assert.deepEqual(codes(noCaption), ["picture-without-caption"]);
  const caption = checkPdfDocument(fakePdf([[...furniture(1), "q 400 0 0 200 54 300 cm /Im1 Do Q", text("F3", 8.5, 290, "Figure 1.1. A caption.")]]), { sections: false });
  assert.deepEqual(caption.problems, []);

  const small = checkPdfDocument(fakePdf([[...furniture(1), text("F1", 7, 600, "Tiny body text.")]]), { sections: false });
  assert.deepEqual(codes(small), ["text-too-small"]);

  const noFurniture = checkPdfDocument(fakePdf([[text("F1", 10.5, 700, "Body.")]]), { sections: false });
  assert.deepEqual(codes(noFurniture).sort(), ["missing-footer", "missing-running-header"]);
});

test("missing sections, and a validated callout without a Validation summary, are found", () => {
  const md = "# Lab\n\n## Overview\n\nText.\n";
  const report = checkLabDocument(renderMarkdownToPdfBuffer(md, { title: "Lab" }), { format: "pdf" });
  assert.deepEqual(
    report.problems.map((p) => p.where),
    ["objectives", "agenda", "before-you-start", "steps", "troubleshooting", "cleanup", "references"],
  );
  assert.deepEqual(checkLabDocument(renderMarkdownToPdfBuffer(md, { title: "Lab" }), { format: "pdf", sections: false }).problems, []);
  const callout = checkLabDocument(renderMarkdownToDocxBuffer("# Lab\n\n> **What was validated.** Something.\n", { title: "Lab" }), { format: "docx" });
  assert.ok(codes(callout).includes("missing-validation-summary"));
});

test("Word and HTML pictures without alt text, tables without a header row, and headings that do not keep with the next paragraph are found", () => {
  const md = "# Lab\n\n## Overview\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n![A described picture.](assets/p.png)\n\n*Figure 1.1. A described picture.*\n\n**Troubleshooting**\n\n- Check.\n";
  const good = renderMarkdownToDocxBuffer(md, options);
  assert.deepEqual(checkDocxDocument(good, { sections: false }).problems, []);

  const entries = readZipEntries(good);
  const rebuild = (edit) => {
    const changed = new Map(entries);
    edit(changed);
    return buildZipBuffer([...changed].map(([name, data]) => ({ name, data })));
  };
  const xml = (name) => entries.get(name).toString("utf8");

  const noAlt = rebuild((files) => files.set("word/document.xml", xml("word/document.xml").replace(/descr="[^"]*"/g, 'descr=""')));
  assert.ok(codes(checkDocxDocument(noAlt, { sections: false })).includes("picture-without-alt"));
  const noHeader = rebuild((files) => files.set("word/document.xml", xml("word/document.xml").replace(/<w:tblHeader\/>/g, "")));
  assert.deepEqual(codes(checkDocxDocument(noHeader, { sections: false })), ["table-without-header"]);
  const noKeep = rebuild((files) => files.set("word/styles.xml", xml("word/styles.xml").replace(/(styleId="Heading2">[\s\S]*?)<w:keepNext\/>/, "$1")));
  assert.ok(codes(checkDocxDocument(noKeep, { sections: false })).includes("heading-without-keep-with-next"));
  const noCaption = rebuild((files) => files.set("word/document.xml", xml("word/document.xml").replace(/<w:i\/>/g, "")));
  assert.ok(codes(checkDocxDocument(noCaption, { sections: false })).includes("picture-without-caption"));
  const small = rebuild((files) => files.set("word/document.xml", xml("word/document.xml").replace(/<w:sz w:val="19"\/>/, '<w:sz w:val="14"/>')));
  assert.ok(codes(checkDocxDocument(small, { sections: false })).includes("text-too-small"));

  const html = renderStandaloneLabHtml(md, { ...options, renderMarkdown: renderLabMarkdown, resolveImageSrc: () => "data:image/png;base64,AAAA" });
  assert.deepEqual(checkHtmlDocument(html, { sections: false }).problems, []);
  assert.ok(codes(checkHtmlDocument(html.replace(/ alt="[^"]*"/g, ""), { sections: false })).includes("picture-without-alt"));
  assert.ok(codes(checkHtmlDocument(html.replace(/<th\b/g, "<td").replace(/<\/th>/g, "</td>"), { sections: false })).includes("table-without-header"));
  assert.ok(codes(checkHtmlDocument(html.replace('<p class="lab-caption">', "<p>"), { sections: false })).includes("picture-without-caption"));
});
