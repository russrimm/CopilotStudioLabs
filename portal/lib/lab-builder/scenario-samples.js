/**
 * The sample files a scenario's sources need (see scenario-kinds.js): a Word document for a documents source and a CSV for
 * a table source. Both are fictional training data built from the lab's own recorded scenario data (manifest.scenarioData),
 * so a lab's files always match the questions and sources its text names, whatever the profiles say later.
 *
 * Word is used for the document because the Learn page on Copilot Studio limits (requirements-quotas, read 2026-12-07)
 * lists Word, PowerPoint, and PDF files as the types a SharePoint site can supply as knowledge; a Markdown file would not qualify.
 * The same Word file can also be uploaded as a file (knowledge-add-file-upload lists Word).
 */

import { buildZipBuffer, stripIllegalXmlChars } from "./docx-builder.js";
import { CREATE_TABLE_FROM_FILE_URL, sourceTitle, sourcesForModule } from "./scenario-kinds.js";

const xml = (value) =>
  stripIllegalXmlChars(String(value ?? ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function paragraph(text, { bold = false, size = 22, after = 120 } = {}) {
  const props = `${bold ? "<w:b/>" : ""}<w:sz w:val="${size}"/>`;
  return `<w:p><w:pPr><w:spacing w:after="${after}"/></w:pPr><w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
}

/** A small, valid Word file: a title and paragraphs. */
export function buildSampleDocx({ title, paragraphs }) {
  const body = [
    paragraph(title, { bold: true, size: 36, after: 240 }),
    ...paragraphs.map((p) => (typeof p === "string" ? paragraph(p) : paragraph(p.text, p))),
  ].join("");
  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return buildZipBuffer([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rels },
    { name: "word/document.xml", data: document },
  ]);
}

function csvCell(value) {
  const str = String(value ?? "");
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function buildSampleCsv(columns, rows) {
  return `${[columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

const lowerFirst = (text) => (text ? `${String(text)[0].toLowerCase()}${String(text).slice(1)}` : "");

/**
 * The sample files one module hands out, from the lab's recorded scenario data.
 * @returns {Array<{ filename: string, description: string, content: Buffer|string }>}
 */
export function scenarioSampleFilesFor(data, moduleId) {
  if (!data?.version) return [];
  const out = [];
  const questions = data.questions || [];
  for (const source of sourcesForModule(data, moduleId)) {
    const index = data.sources.indexOf(source);
    if (source.kind === "documents") {
      const own = questions.filter((q) => q.source === index && q.answer);
      const paragraphs = [
        "This is a synthetic training sample. Every name, number, and rule in it is made up for the lab: do not use it as a real procedure or policy.",
        `Lab scenario: ${data.scenario?.agentName || "the lab agent"}${data.scenario?.domain ? `, for ${data.scenario.domain}` : ""}.`,
        { text: "Questions and answers", bold: true, size: 28, after: 160 },
        ...(own.length
          ? own.flatMap((q) => [{ text: `Question: ${q.text}`, bold: true }, `Answer: ${q.answer}`])
          : ["This file holds background content for the lab. Replace it with your own approved content when you reuse the lab."]),
      ];
      out.push({
        filename: source.file,
        description: `Sample Word document for ${lowerFirst(source.text)}. Put it in the SharePoint library or upload it as a file; it holds ${own.length ? `the answer to ${own.map((q) => `"${q.text}"`).join(" and ")}` : "background content for the lab"}.`,
        content: buildSampleDocx({ title: sourceTitle(source.text), paragraphs }),
      });
    } else if (source.kind === "table" && source.table) {
      out.push({
        filename: source.file,
        description: `Sample records (CSV) for ${lowerFirst(source.text)}. To create the table from it, in Power Apps open Tables, select New table, select Create with external data, select File (Excel, .CSV), upload this file, and select Create (${CREATE_TABLE_FROM_FILE_URL}). You can also upload the file itself as knowledge.`,
        content: buildSampleCsv(source.table.columns, source.table.rows),
      });
    }
  }
  return out;
}
