/**
 * Structural check of a built lab document (PDF, Word, or paged HTML): the rules of docs/lab-document-style.md that a
 * program can test. It reads the finished file, not the builder's data, so it also catches a builder bug.
 *
 *   required sections   Learning objectives, Agenda or Time estimate, Before you start (or Prerequisites), Steps,
 *                       Troubleshooting, Clean up, References; and a Validation summary whenever the document says what was validated
 *   headings            a heading, a bold label, or a table header row is never the last thing on a PDF page; in Word every
 *                       heading style and every bold label carries keep-with-next
 *   pictures            every picture has a caption; in Word and HTML every picture also has alt text
 *   tables              every table has a header row (Word: a repeating header row; HTML: th cells)
 *   text size           nothing under 8.5 pt in the body (8 pt only in the running header and footer); HTML nothing under 10 px
 *   page furniture      a running header and a "Page N" footer on every PDF page; header and footer parts in Word
 *
 * Pure Node (node:zlib only). The PDF reader understands the PDFs this portal writes (standard fonts, one content
 * stream per page); it is not a general PDF parser.
 */

import { inflateRawSync, inflateSync } from "node:zlib";
import { LAB_DOC_SECTIONS, LAB_DOC_TYPE } from "./lab-document-style.js";

const HEADING_MIN_PT = 11; // bold text this size or larger is a heading or a label
const BODY_TOP = 745; // baselines above this are the running header
const BODY_BOTTOM = 40; // baselines below this are the footer

export const LAB_DOC_CHECK_CODES = Object.freeze([
  "missing-section",
  "missing-validation-summary",
  "heading-at-page-foot",
  "table-header-at-page-foot",
  "heading-without-keep-with-next",
  "picture-without-caption",
  "picture-without-alt",
  "table-without-header",
  "text-too-small",
  "missing-running-header",
  "missing-footer",
  "unreadable-document",
]);

const norm = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

function missingSections(headingTexts) {
  const texts = headingTexts.map(norm);
  return LAB_DOC_SECTIONS.filter((section) => !section.headings.map(norm).some((h) => texts.some((t) => t === h || t.startsWith(`${h} `)))).map((section) => ({
    code: "missing-section",
    message: `The document has no "${section.label}" section.`,
    where: section.id,
  }));
}

function sectionProblems(headingTexts, wholeText, sections) {
  if (!sections) return [];
  const problems = missingSections(headingTexts);
  if (/what was validated/i.test(wholeText) && !headingTexts.some((t) => /^validation summary\b/i.test(t.trim()))) {
    problems.push({ code: "missing-validation-summary", message: 'The document says "What was validated" but has no "Validation summary" table.', where: "validation-summary" });
  }
  return problems;
}

// ── PDF ──────────────────────────────────────────────────────────────────────

function readPdfObjects(buffer) {
  const text = buffer.toString("latin1");
  const objects = new Map();
  const header = /(\d+) 0 obj\n/g;
  let pos = 0;
  for (;;) {
    header.lastIndex = pos;
    const m = header.exec(text);
    if (!m) break;
    const bodyStart = m.index + m[0].length;
    // The dictionary of a stream object ends with ">>\nstream\n" before the object ends; look no further than the object's end.
    const objectEnd = text.indexOf("\nendobj", bodyStart);
    const window = text.slice(bodyStart, Math.min(bodyStart + 600, objectEnd < 0 ? text.length : objectEnd));
    const streamHead = window.match(/^(<<[\s\S]*?>>)\nstream\n/);
    if (streamHead) {
      const length = Number(streamHead[1].match(/\/Length (\d+)/)?.[1] || 0);
      const dataStart = bodyStart + streamHead[0].length;
      objects.set(Number(m[1]), { dict: streamHead[1], data: buffer.subarray(dataStart, dataStart + length) });
      pos = dataStart + length;
    } else {
      objects.set(Number(m[1]), { dict: text.slice(bodyStart, objectEnd < 0 ? text.length : objectEnd), data: null });
      pos = objectEnd < 0 ? text.length : objectEnd + 7;
    }
  }
  return objects;
}

function decodePdfString(raw) {
  return raw
    .replace(/\\([0-7]{3})/g, (_m, oct) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\([()\\])/g, "$1");
}

/** The pages of a PDF this portal wrote: `{ items, images }` per page, text items with font, size, position, and color. */
export function readPdfPages(buffer) {
  const objects = readPdfObjects(buffer);
  const pagesObj = [...objects.values()].find((o) => /\/Type \/Pages\b/.test(o.dict));
  if (!pagesObj) throw new Error("no page tree");
  const kids = [...(pagesObj.dict.match(/\/Kids \[([^\]]*)\]/)?.[1] || "").matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  return kids.map((id) => {
    const page = objects.get(id);
    const contentId = Number(page?.dict.match(/\/Contents (\d+) 0 R/)?.[1]);
    const stream = objects.get(contentId);
    if (!stream?.data) return { items: [], images: [] };
    let content;
    try {
      content = inflateSync(stream.data).toString("latin1");
    } catch {
      content = stream.data.toString("latin1");
    }
    const items = [];
    const images = [];
    let order = 0;
    for (const line of content.split("\n")) {
      const t = line.match(/^BT \/F(\d) ([\d.]+) Tf ([\d.]+) ([\d.]+) ([\d.]+) rg ([-\d.]+) ([-\d.]+) Td \((.*)\) Tj ET$/);
      if (t) {
        const text = decodePdfString(t[8]);
        if (text.trim()) {
          items.push({ order: order++, font: `F${t[1]}`, size: Number(t[2]), color: [Number(t[3]), Number(t[4]), Number(t[5])], x: Number(t[6]), y: Number(t[7]), text });
        }
        continue;
      }
      const im = line.match(/^q ([\d.]+) 0 0 ([\d.]+) ([-\d.]+) ([-\d.]+) cm \/Im\d+ Do Q$/);
      if (im) images.push({ order: order++, width: Number(im[1]), height: Number(im[2]), x: Number(im[3]), y: Number(im[4]) });
    }
    return { items, images };
  });
}

const isWhite = (color) => color.every((c) => c >= 0.99);

/** Check a PDF the portal wrote. */
export function checkPdfDocument(buffer, { sections = true } = {}) {
  let pages;
  try {
    pages = readPdfPages(buffer);
  } catch (err) {
    return { format: "pdf", problems: [{ code: "unreadable-document", message: `The PDF could not be read: ${err.message}`, where: "file" }], stats: {} };
  }
  const problems = [];
  const headingTexts = [];
  let pictureCount = 0;
  let minBody = Infinity;
  const all = [];

  pages.forEach((page, index) => {
    const n = index + 1;
    const body = page.items.filter((it) => it.y > BODY_BOTTOM && it.y < BODY_TOP);
    const furniture = page.items.filter((it) => it.y <= BODY_BOTTOM || it.y >= BODY_TOP);
    all.push(...body);

    if (!furniture.some((it) => it.y >= BODY_TOP && it.font === "F1")) {
      problems.push({ code: "missing-running-header", message: `Page ${n} has no running header.`, where: `page ${n}` });
    }
    if (!furniture.some((it) => it.y <= BODY_BOTTOM && new RegExp(`\\bPage ${n}$`).test(it.text))) {
      problems.push({ code: "missing-footer", message: `Page ${n} has no "Page ${n}" footer.`, where: `page ${n}` });
    }

    for (const it of body) {
      minBody = Math.min(minBody, it.size);
      if (it.size < LAB_DOC_TYPE.caption - 0.01) {
        problems.push({ code: "text-too-small", message: `Page ${n}: "${it.text.slice(0, 40)}" is ${it.size} pt; the body minimum is ${LAB_DOC_TYPE.caption} pt.`, where: `page ${n}` });
      }
      if (it.font === "F2" && it.size >= HEADING_MIN_PT) headingTexts.push(it.text);
    }
    for (const it of furniture) {
      if (it.size < LAB_DOC_TYPE.minText - 0.01) {
        problems.push({ code: "text-too-small", message: `Page ${n}: running text "${it.text.slice(0, 40)}" is ${it.size} pt; the minimum is ${LAB_DOC_TYPE.minText} pt.`, where: `page ${n}` });
      }
    }

    // The last thing on the page body must not introduce something that is not there.
    if (body.length && index < pages.length - 1) {
      const lowest = Math.min(...body.map((it) => it.y));
      const last = body.filter((it) => it.y - lowest < 2);
      const picturesBelow = page.images.some((img) => img.y < lowest);
      if (!picturesBelow) {
        const headingWords = last.filter((it) => it.font === "F2" && it.size >= HEADING_MIN_PT);
        if (headingWords.length) {
          const text = last.map((it) => it.text).join(" ");
          problems.push({ code: "heading-at-page-foot", message: `Page ${n} ends with the heading "${text.slice(0, 60)}"; it belongs on the next page with its content.`, where: `page ${n}` });
        } else if (last.every((it) => it.font === "F2" && isWhite(it.color))) {
          problems.push({ code: "table-header-at-page-foot", message: `Page ${n} ends with a table header row and none of the table.`, where: `page ${n}` });
        }
      }
    }

    // Every picture is followed, in drawing order, by a centered italic caption of the caption size.
    for (const img of page.images) {
      pictureCount += 1;
      const next = page.items.find((it) => it.order > img.order);
      const captioned = next && next.font === "F3" && Math.abs(next.size - LAB_DOC_TYPE.caption) < 0.2;
      if (!captioned) {
        problems.push({ code: "picture-without-caption", message: `Page ${n}: a picture has no caption under it.`, where: `page ${n}` });
      }
    }
    if (!page.images.length) {
      // A dashed placeholder frame is drawn without an image: its "[Figure: ...]" line must also have a caption after it.
      const placeholders = body.filter((it) => /^\[Figure: /.test(it.text));
      for (const ph of placeholders) {
        pictureCount += 1;
        const next = page.items.find((it) => it.order > ph.order && it.font === "F3" && Math.abs(it.size - LAB_DOC_TYPE.caption) < 0.2);
        if (!next) problems.push({ code: "picture-without-caption", message: `Page ${n}: a placeholder picture has no caption under it.`, where: `page ${n}` });
      }
    }
  });

  const wholeText = all.map((it) => it.text).join("\n");
  // Words are drawn one at a time; join the neighbors on a baseline into lines to read headings.
  const lineTexts = [];
  for (const it of all) {
    const prev = lineTexts[lineTexts.length - 1];
    if (prev && Math.abs(prev.y - it.y) < 0.6 && prev.font === it.font && Math.abs(prev.size - it.size) < 0.05) prev.text += ` ${it.text}`;
    else lineTexts.push({ text: it.text, y: it.y, font: it.font, size: it.size });
  }
  const headings = lineTexts.filter((l) => l.font === "F2" && l.size >= 10.5).map((l) => l.text);
  problems.push(...sectionProblems(headings, wholeText, sections));
  return { format: "pdf", problems, stats: { pages: pages.length, pictures: pictureCount, minBodyPt: Number.isFinite(minBody) ? minBody : null } };
}

// ── Word ─────────────────────────────────────────────────────────────────────

/** The entries of a ZIP (the PKZIP files this portal writes): `Map<name, Buffer>`. */
export function readZipEntries(buffer) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a ZIP file");
  const total = buffer.readUInt16LE(eocd + 10);
  let cd = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < total; n += 1) {
    const method = buffer.readUInt16LE(cd + 10);
    const compSize = buffer.readUInt32LE(cd + 20);
    const nameLen = buffer.readUInt16LE(cd + 28);
    const extraLen = buffer.readUInt16LE(cd + 30);
    const commentLen = buffer.readUInt16LE(cd + 32);
    const local = buffer.readUInt32LE(cd + 42);
    const name = buffer.subarray(cd + 46, cd + 46 + nameLen).toString("utf8");
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    entries.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    cd += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const xmlText = (xml) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** Check a Word document the portal wrote. */
export function checkDocxDocument(buffer, { sections = true } = {}) {
  let files;
  try {
    files = readZipEntries(buffer);
  } catch (err) {
    return { format: "docx", problems: [{ code: "unreadable-document", message: `The Word file could not be read: ${err.message}`, where: "file" }], stats: {} };
  }
  const doc = files.get("word/document.xml")?.toString("utf8") || "";
  const styles = files.get("word/styles.xml")?.toString("utf8") || "";
  const problems = [];

  // Paragraphs outside tables (a table cell can hold a bold name that is not a label).
  const outsideTables = doc.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, "");
  const paragraphs = [...outsideTables.matchAll(/<w:p>([\s\S]*?)<\/w:p>|<w:p [^>]*>([\s\S]*?)<\/w:p>/g)].map((m) => m[1] ?? m[2] ?? "");
  const para = (xml) => ({
    xml,
    text: xmlText(xml),
    style: xml.match(/<w:pStyle w:val="([^"]+)"/)?.[1] || "",
    keepNext: /<w:keepNext\/>/.test(xml),
    center: /<w:jc w:val="center"\/>/.test(xml),
    italic: /<w:i\/>/.test(xml),
    hasPicture: /<w:drawing>/.test(xml),
    allBold: (() => {
      const runs = [...xml.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].map((m) => m[1]).filter((r) => /<w:t[ >]/.test(r));
      return runs.length > 0 && runs.every((r) => /<w:b\/>/.test(r));
    })(),
  });
  const list = paragraphs.map(para);

  const headingTexts = list.filter((p) => /^Heading[1-4]$/.test(p.style)).map((p) => p.text);
  // Bold-only paragraphs that are not list items are labels ("Troubleshooting", "Check your work").
  const labels = list.filter((p) => !p.style && p.text && p.text.length <= 90 && p.allBold && !p.hasPicture && !/<w:numPr>/.test(p.xml));
  for (const label of labels) headingTexts.push(label.text);

  for (const level of [1, 2, 3, 4]) {
    const style = styles.match(new RegExp(`<w:style [^>]*w:styleId="Heading${level}">[\\s\\S]*?</w:style>`))?.[0] || "";
    if (!/<w:keepNext\/>/.test(style)) {
      problems.push({ code: "heading-without-keep-with-next", message: `The Heading ${level} style does not keep a heading with the paragraph after it.`, where: `styles Heading${level}` });
    }
  }
  for (const label of labels) {
    if (!label.keepNext) {
      problems.push({ code: "heading-without-keep-with-next", message: `The label "${label.text.slice(0, 40)}" is not kept with the paragraph after it.`, where: "label" });
    }
  }

  // Pictures: alt text on the picture, and a centered italic caption in the paragraph after it.
  const pictureParagraphs = list.map((p, i) => ({ p, i })).filter(({ p }) => p.hasPicture);
  for (const { p, i } of pictureParagraphs) {
    const descr = p.xml.match(/<wp:docPr [^>]*descr="([^"]*)"/)?.[1] || "";
    if (descr.trim().length < 5 || /^lab illustration$/i.test(descr.trim())) {
      problems.push({ code: "picture-without-alt", message: `A picture${p.text ? "" : ""} has no alt text.`, where: `paragraph ${i + 1}` });
    }
    const next = list[i + 1];
    if (!(next && next.italic && next.center && next.text.trim())) {
      problems.push({ code: "picture-without-caption", message: "A picture has no centered italic caption under it.", where: `paragraph ${i + 1}` });
    }
  }
  list.forEach((p, i) => {
    if (/^\[Figure: /.test(p.text) && !(list[i + 1]?.italic && list[i + 1]?.center)) {
      problems.push({ code: "picture-without-caption", message: "A placeholder picture has no caption under it.", where: `paragraph ${i + 1}` });
    }
  });

  // Tables: a repeating header row first.
  const tables = [...doc.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map((m) => m[1]);
  tables.forEach((tbl, i) => {
    const firstRow = tbl.match(/<w:tr>([\s\S]*?)<\/w:tr>/)?.[1] || "";
    if (!/<w:tblHeader\/>/.test(firstRow)) {
      problems.push({ code: "table-without-header", message: `Table ${i + 1} has no repeating header row.`, where: `table ${i + 1}` });
    }
  });

  // Text size: every explicit size in the body is at least 8.5 pt (17 half-points).
  const sizes = [...doc.matchAll(/<w:sz w:val="(\d+)"\/>/g)].map((m) => Number(m[1]));
  const smallest = sizes.length ? Math.min(...sizes) : null;
  if (smallest !== null && smallest < LAB_DOC_TYPE.caption * 2 - 0.01) {
    problems.push({ code: "text-too-small", message: `The document has text of ${smallest / 2} pt; the body minimum is ${LAB_DOC_TYPE.caption} pt.`, where: "document.xml" });
  }
  for (const name of ["word/header1.xml", "word/footer1.xml"]) {
    const part = files.get(name)?.toString("utf8");
    if (!part) {
      problems.push({ code: name.includes("header") ? "missing-running-header" : "missing-footer", message: `The document has no ${name.includes("header") ? "running header" : "footer"} part.`, where: name });
      continue;
    }
    const small = [...part.matchAll(/<w:sz w:val="(\d+)"\/>/g)].map((m) => Number(m[1])).filter((v) => v < LAB_DOC_TYPE.minText * 2);
    if (small.length) problems.push({ code: "text-too-small", message: `${name} has text under ${LAB_DOC_TYPE.minText} pt.`, where: name });
    if (name.includes("footer") && !/ PAGE /.test(part)) problems.push({ code: "missing-footer", message: "The footer has no page number field.", where: name });
  }
  if (!/<w:headerReference /.test(doc) || !/<w:footerReference /.test(doc)) {
    problems.push({ code: "missing-footer", message: "The section does not reference the header and footer parts.", where: "sectPr" });
  }

  problems.push(...sectionProblems(headingTexts, list.map((p) => p.text).join("\n"), sections));
  return { format: "docx", problems, stats: { paragraphs: list.length, tables: tables.length, pictures: pictureParagraphs.length, minPt: smallest === null ? null : smallest / 2 } };
}

// ── HTML ─────────────────────────────────────────────────────────────────────

const stripTags = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

/** Check a paged HTML lab the portal wrote. */
export function checkHtmlDocument(html, { sections = true } = {}) {
  const source = String(html ?? "");
  const problems = [];
  const body = source.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "");

  const headingTexts = [...body.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)].map((m) => stripTags(m[1]));
  for (const m of body.matchAll(/<p\b[^>]*>\s*<strong>([^<]{1,90})<\/strong>\s*<\/p>/gi)) headingTexts.push(stripTags(m[1]));

  const images = [...body.matchAll(/<img\b([^>]*)>/gi)];
  images.forEach((m, i) => {
    const alt = m[1].match(/\balt="([^"]*)"/i)?.[1] ?? "";
    if (alt.trim().length < 3) problems.push({ code: "picture-without-alt", message: `Picture ${i + 1} has no alt text.`, where: `picture ${i + 1}` });
  });
  for (const m of body.matchAll(/<p class="lab-figure">[\s\S]*?<\/p>(\s*)(<p class="lab-caption">)?/g)) {
    if (!m[2]) problems.push({ code: "picture-without-caption", message: "A picture has no centered caption under it.", where: "figure" });
  }
  // A picture outside the figure paragraph markup (the pending-picture card has its own caption) still needs a caption line.
  const bareImages = [...body.matchAll(/<p>\s*<img\b[^>]*>\s*<\/p>/gi)].length;
  if (bareImages) problems.push({ code: "picture-without-caption", message: `${bareImages} picture(s) are not marked up as a figure with a caption.`, where: "figure" });

  const tables = [...body.matchAll(/<table\b[\s\S]*?<\/table>/gi)];
  tables.forEach((m, i) => {
    if (!/<th\b/i.test(m[0])) problems.push({ code: "table-without-header", message: `Table ${i + 1} has no header cells.`, where: `table ${i + 1}` });
  });

  const small = [...source.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1])).filter((v) => v < 10);
  if (small.length) problems.push({ code: "text-too-small", message: `The page styles text at ${Math.min(...small)} px; the minimum is 10 px.`, where: "style" });

  problems.push(...sectionProblems(headingTexts, stripTags(body), sections));
  return { format: "html", problems, stats: { headings: headingTexts.length, tables: tables.length, pictures: images.length } };
}

/**
 * Check a built lab document.
 * @param {Buffer|string} content the file's bytes (HTML may be a string)
 * @param {{ format: "pdf"|"docx"|"html", sections?: boolean }} options `sections: false` skips the required-section list (for a document that is not a whole lab)
 */
export function checkLabDocument(content, { format, sections = true } = {}) {
  if (format === "pdf") return checkPdfDocument(Buffer.from(content), { sections });
  if (format === "docx") return checkDocxDocument(Buffer.from(content), { sections });
  if (format === "html") return checkHtmlDocument(Buffer.isBuffer(content) ? content.toString("utf8") : content, { sections });
  throw new Error(`unknown format "${format}"`);
}
