#!/usr/bin/env node
/**
 * Check built lab documents (PDF, Word, paged HTML) against the lab document style.
 *
 *   node tools/lab-builder/check-lab-document.mjs "Lab.pdf" "Lab.docx" "Lab.html"
 *   node tools/lab-builder/check-lab-document.mjs --no-sections "Administrator setup guide.pdf"
 *   node tools/lab-builder/check-lab-document.mjs --json Lab.pdf
 *
 * It fails (exit code 1) when a document lacks a required section, ends a PDF page with a heading or a table header
 * row, has a picture without a caption (or, in Word and HTML, without alt text), has a table without a header row, or
 * has text under the minimum size. The rules are in docs/lab-document-style.md; the checks are in
 * portal/lib/lab-builder/lab-document-check.js. Nothing is written and nothing needs a browser or Office.
 *
 * Flags:
 *   --no-sections   skip the required-section list (for a document that is not a whole lab)
 *   --json          print a machine-readable report
 *   --help
 */

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { checkLabDocument } from "../../portal/lib/lab-builder/lab-document-check.js";

const args = process.argv.slice(2);
if (!args.length || args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node tools/lab-builder/check-lab-document.mjs [--no-sections] [--json] <file.pdf|file.docx|file.html>...");
  process.exit(args.length ? 0 : 2);
}

const sections = !args.includes("--no-sections");
const asJson = args.includes("--json");
const files = args.filter((a) => !a.startsWith("--"));
const FORMATS = { ".pdf": "pdf", ".docx": "docx", ".html": "html", ".htm": "html" };

const reports = [];
for (const file of files) {
  const format = FORMATS[extname(file).toLowerCase()];
  if (!format) {
    reports.push({ file, format: null, problems: [{ code: "unreadable-document", message: "Only .pdf, .docx, and .html files can be checked.", where: "file" }], stats: {} });
    continue;
  }
  try {
    reports.push({ file, ...checkLabDocument(readFileSync(file), { format, sections }) });
  } catch (err) {
    reports.push({ file, format, problems: [{ code: "unreadable-document", message: err.message, where: "file" }], stats: {} });
  }
}

const failed = reports.filter((r) => r.problems.length);
if (asJson) {
  console.log(JSON.stringify({ ok: !failed.length, reports }, null, 2));
} else {
  for (const r of reports) {
    console.log(`${r.problems.length ? "FAIL" : "PASS"}  ${r.file}  ${JSON.stringify(r.stats)}`);
    for (const p of r.problems.slice(0, 40)) console.log(`      ${p.code}: ${p.message} (${p.where})`);
    if (r.problems.length > 40) console.log(`      ... and ${r.problems.length - 40} more`);
  }
  console.log(failed.length ? `\n${failed.length} of ${reports.length} document(s) failed.` : `\nAll ${reports.length} document(s) pass.`);
}
process.exit(failed.length ? 1 : 0);
