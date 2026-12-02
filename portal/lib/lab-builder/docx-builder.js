/**
 * Pure-Node OOXML Word (.docx) builder for generated lab guides and modules.
 *
 * Zero npm packages: uses only Node.js `node:zlib` and `node:buffer` to build a
 * spec-compliant PKZIP archive containing `[Content_Types].xml`, `_rels/.rels`,
 * `docProps/core.xml`, `docProps/app.xml`, `word/document.xml`,
 * `word/_rels/document.xml.rels`, `word/styles.xml`, `word/numbering.xml`, and
 * embedded `word/media/*` PNG/JPEG images.
 */

import { deflateRawSync } from "node:zlib";
import {
  ARCHITECTURE_FENCE_LANG,
  renderArchitectureDocumentMarkdown,
} from "./architecture-overview.js";
import { cleanText, getBrandFont } from "./brand-theme.js";
import { LAB_DOC_FOOTER_NOTE, LAB_DOC_PAGE, LAB_DOC_TYPE, calloutKindForLead, resolveLabDocStyle, splitStepHeading, wordHex } from "./lab-document-style.js";
import { contentColumnWidths } from "./pdf-builder.js";
import { PRODUCT_NAME } from "../product-name.js";
import { plainText } from "./plain-text.js";
import { stripEmbeddedHtml } from "./html-fragments.js";
import { isSubStepStart, normalizeSubSteps, takeSubSteps } from "./sub-steps.js";

// Left edge of a lettered sub-step's text: the step's own text starts at 540, so the sub-steps sit one level in.
const SUB_STEP_INDENT_DXA = 1000;

// Page measurements in twentieths of a point (the PDF's 54 pt margin is 1080), and the width of the text column.
const MARGIN_DXA = LAB_DOC_PAGE.marginX * 20;
const TEXT_WIDTH_DXA = (LAB_DOC_PAGE.width - LAB_DOC_PAGE.marginX * 2) * 20;
const TYPE_HALF_PT = (pt) => Math.round(pt * 2);

// Precompute IEEE 802.3 CRC-32 lookup table.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date("2026-01-15T12:00:00Z")) {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

/**
 * Write an array of `{ name, data, store }` entries into a valid PKZIP Buffer.
 */
export function buildZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime();

  for (const entry of entries) {
    const nameBuf = Buffer.from(String(entry.name).replace(/\\/g, "/"), "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ""), "utf8");
    const useStore = Boolean(entry.store) || rawBuf.length === 0;
    const compBuf = useStore ? rawBuf : deflateRawSync(rawBuf, { level: 9 });
    const method = useStore ? 0 : 8;
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0); // signature PK\x03\x04
    lfh.writeUInt16LE(20, 4); // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename bit
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    localChunks.push(lfh, compBuf);

    // Central directory file header (46 bytes + filename)
    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0); // signature PK\x01\x02
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 filename bit
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra len
    cdh.writeUInt16LE(0, 32); // comment len
    cdh.writeUInt16LE(0, 34); // disk start
    cdh.writeUInt16LE(0, 36); // internal attrs
    cdh.writeUInt32LE(0, 38); // external attrs
    cdh.writeUInt32LE(offset, 42); // local header offset
    nameBuf.copy(cdh, 46);

    centralChunks.push(cdh);
    offset += lfh.length + compBuf.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // PK\x05\x06
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

const ILLEGAL_XML_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Remove characters that are illegal in XML 1.0 (C0 controls except tab/LF/CR,
 * U+FFFE/U+FFFF and lone surrogates). Word and PowerPoint reject a package that
 * contains any of them.
 */
export function stripIllegalXmlChars(value) {
  // Every text run of a Word or PowerPoint file passes through here: it never carries an emoji.
  return plainText(String(value ?? "")).replace(ILLEGAL_XML_CHARS, "");
}

function xmlEscape(value) {
  return stripIllegalXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** A rough text width for sizing table columns: Word wraps the text itself, this only picks the column proportions. */
function estimateTextPt(text, fontSize, key) {
  let em = 0;
  for (const ch of String(text ?? "")) {
    if (ch >= "A" && ch <= "Z") em += 0.7;
    else if (ch >= "0" && ch <= "9") em += 0.56;
    else if (ch === " ") em += 0.28;
    else if ("il.,:;|!'tfjr()".includes(ch)) em += 0.3;
    else if ("mwMW".includes(ch)) em += 0.82;
    else em += 0.53;
  }
  return em * fontSize * (key === "F2" ? 1.08 : 1);
}

/**
 * Inspect PNG or JPEG header bytes to determine pixel dimensions and MIME/ext.
 */
export function inspectImageDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf.toString("ascii", 12, 16) === "IHDR"
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) {
      return { ext: "png", contentType: "image/png", width, height };
    }
  }

  // JPEG signature: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < buf.length) {
      if (buf[pos] !== 0xff) {
        pos += 1;
        continue;
      }
      const marker = buf[pos + 1];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        pos += 2;
        continue;
      }
      if (pos + 4 > buf.length) break;
      const segLen = buf.readUInt16BE(pos + 2);
      if (segLen < 2 || pos + 2 + segLen > buf.length) break;
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buf.readUInt16BE(pos + 5);
        const width = buf.readUInt16BE(pos + 7);
        if (width > 0 && height > 0) {
          return { ext: "jpeg", contentType: "image/jpeg", width, height };
        }
      }
      pos += 2 + segLen;
    }
  }

  return null;
}

function splitTableCells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, "|").trim());
}

/**
 * Render a Markdown document into a complete Word `.docx` Buffer.
 *
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {object} [options.branding] `{ companyName, tagline, primaryColor, secondaryColor, font, coverSubtitle, footerText, logoBuffer }`
 * @param {(src: string) => Buffer | null} [options.resolveImageBuffer]
 * @returns {Buffer}
 */
export function renderMarkdownToDocxBuffer(markdown, options = {}) {
  const style = resolveLabDocStyle({ branding: options.branding, palette: options.palette });
  const INK = wordHex(style.ink);
  const NAVY = wordHex(style.navy);
  const STRUCT_TEXT = wordHex(style.structureText);
  const STRUCT_FILL = wordHex(style.structureFill);
  const BAND = wordHex(style.band);
  const MUTED = wordHex(style.muted);
  const BORDER = wordHex(style.border);
  const CODE_BG = wordHex(style.codeBg);
  const T = LAB_DOC_TYPE;
  const brandFontName = getBrandFont(options.branding?.font).office || "Segoe UI";
  const footerText = cleanText(options.branding?.footerText);
  const coverSubtitle = cleanText(options.branding?.coverSubtitle);
  const docTitle = String(options.title || "Lab Guide").trim();
  const hyperlinks = [];
  const images = [];
  let orderedListCount = 0;
  let docPrId = 1;
  let afterTitle = false; // the next paragraph may be the subtitle line under the document title

  const registerHyperlink = (url) => {
    const clean = String(url || "").trim();
    if (!/^https?:\/\/|^mailto:/i.test(clean)) return null;
    const rId = `rIdLink${hyperlinks.length + 1}`;
    hyperlinks.push({ rId, target: clean });
    return rId;
  };

  const registerImage = (buf, altText, maxWidthInches = TEXT_WIDTH_DXA / 1440) => {
    const meta = inspectImageDimensions(buf);
    if (!meta) return null;
    const index = images.length + 1;
    const rId = `rIdImg${index}`;
    const mediaName = `image${index}.${meta.ext === "jpeg" ? "jpg" : meta.ext}`;
    images.push({ rId, mediaName, ext: meta.ext, data: buf });

    // 1 inch = 914400 EMUs; assume 96 DPI when computing natural size. A picture fills the text column unless it is
    // small (then it keeps its own size) or tall (then it is scaled to the picture height limit of the PDF).
    const naturalWidthIn = meta.width / 96;
    const naturalHeightIn = meta.height / 96;
    const maxHeightIn = LAB_DOC_PAGE.imageMaxHeight / 72;
    const scale = Math.min(maxWidthInches / naturalWidthIn, maxHeightIn / naturalHeightIn, Math.max(1, 1.2 / naturalWidthIn));
    const widthIn = Math.max(0.5, naturalWidthIn * scale);
    const heightIn = Math.max(0.3, naturalHeightIn * scale);
    const cx = Math.round(widthIn * 914400);
    const cy = Math.round(heightIn * 914400);
    const drawingId = docPrId++;
    const safeAlt = xmlEscape(altText || "Lab illustration");

    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawingId}" name="Picture ${drawingId}" descr="${safeAlt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${drawingId}" name="${xmlEscape(mediaName)}" descr="${safeAlt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };

  const makeRun = (text, props = {}) => {
    const cleaned = String(text ?? "").replace(/\\([\\`*_[\]<>|~#+-])/g, "$1");
    if (!cleaned) return "";
    // Child order follows the WordprocessingML schema (rFonts, b, i, color, sz, szCs, u, shd).
    const rPr = [];
    if (props.code) rPr.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
    if (props.bold) rPr.push("<w:b/>");
    if (props.italic) rPr.push("<w:i/>");
    if (props.color) rPr.push(`<w:color w:val="${props.color}"/>`);
    if (props.code) rPr.push(`<w:sz w:val="${TYPE_HALF_PT(T.code + 0.5)}"/><w:szCs w:val="${TYPE_HALF_PT(T.code + 0.5)}"/>`);
    else if (props.sizeHalfPt) rPr.push(`<w:sz w:val="${props.sizeHalfPt}"/><w:szCs w:val="${props.sizeHalfPt}"/>`);
    if (props.underline) rPr.push('<w:u w:val="single"/>');
    if (props.code) rPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${CODE_BG}"/>`);
    const rPrXml = rPr.length ? `<w:rPr>${rPr.join("")}</w:rPr>` : "";
    return `<w:r>${rPrXml}<w:t xml:space="preserve">${xmlEscape(cleaned)}</w:t></w:r>`;
  };

  const renderInlineRuns = (rawText, baseProps = {}) => {
    const text = String(rawText ?? "");
    const tokenRe =
      /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`\n]+)`|(?<!\\)(<br\s*\/?>)|\*\*([^*]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)/gi;
    const out = [];
    let lastIdx = 0;
    let match;

    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIdx) {
        out.push(makeRun(text.slice(lastIdx, match.index), baseProps));
      }
      if (match[1] !== undefined && match[2] !== undefined) {
        // Image ![alt](src)
        const alt = match[1];
        const src = match[2];
        const imgBuf =
          typeof options.resolveImageBuffer === "function" ? options.resolveImageBuffer(src) : null;
        const drawingXml = imgBuf ? registerImage(imgBuf, alt) : null;
        if (drawingXml) {
          out.push(drawingXml);
        } else {
          out.push(makeRun(`[Figure: ${alt || src}]`, { ...baseProps, italic: true, color: MUTED }));
        }
      } else if (match[3] !== undefined && match[4] !== undefined) {
        // Hyperlink [label](href)
        const label = match[3].replace(/[*_`]/g, "");
        const href = match[4];
        const rId = registerHyperlink(href);
        if (rId) {
          out.push(
            `<w:hyperlink r:id="${rId}">${makeRun(label, {
              ...baseProps,
              color: STRUCT_TEXT,
              underline: true,
            })}</w:hyperlink>`,
          );
        } else {
          out.push(makeRun(label, baseProps));
        }
      } else if (match[5] !== undefined) {
        out.push(makeRun(match[5], { ...baseProps, code: true }));
      } else if (match[6] !== undefined) {
        out.push("<w:r><w:br/></w:r>");
      } else if (match[7] !== undefined) {
        // Emphasis can wrap a link, so its content is rendered as inline Markdown rather than as plain text.
        // The bold lead-in that opens a callout takes the callout kind's color.
        const lead = baseProps.lead && !baseProps.lead.used && match.index === 0 ? baseProps.lead : null;
        if (lead) lead.used = true;
        out.push(renderInlineRuns(match[7], { ...baseProps, bold: true, ...(lead ? { color: lead.color } : {}) }));
      } else if (match[8] !== undefined) {
        out.push(renderInlineRuns(match[8], { ...baseProps, italic: true }));
      }
      lastIdx = tokenRe.lastIndex;
    }

    if (lastIdx < text.length) {
      out.push(makeRun(text.slice(lastIdx), baseProps));
    }

    return out.join("");
  };

  const makeParagraph = (runsXml, pProps = {}) => {
    // Child order follows the WordprocessingML schema (pStyle, keepNext, keepLines, numPr, pBdr, shd, spacing, ind, jc).
    const pPr = [];
    if (pProps.style) pPr.push(`<w:pStyle w:val="${pProps.style}"/>`);
    if (pProps.keepNext) pPr.push("<w:keepNext/>");
    if (pProps.keepLines) pPr.push("<w:keepLines/>");
    if (pProps.numId) {
      pPr.push(`<w:numPr><w:ilvl w:val="${pProps.ilvl || 0}"/><w:numId w:val="${pProps.numId}"/></w:numPr>`);
    }
    if (pProps.callout) {
      const kind = style.callout[pProps.callout] || style.callout.info;
      pPr.push(
        `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${wordHex(kind.bar)}"/></w:pBdr>`,
        `<w:shd w:val="clear" w:color="auto" w:fill="${BAND}"/>`,
      );
    } else if (pProps.codeBlock) {
      // A border in the fill color pads the block without drawing a line.
      pPr.push(
        `<w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${CODE_BG}"/><w:left w:val="single" w:sz="4" w:space="8" w:color="${CODE_BG}"/><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${CODE_BG}"/><w:right w:val="single" w:sz="4" w:space="8" w:color="${CODE_BG}"/></w:pBdr>`,
        `<w:shd w:val="clear" w:color="auto" w:fill="${CODE_BG}"/>`,
      );
    } else if (pProps.placeholder) {
      pPr.push(
        `<w:pBdr><w:top w:val="dashed" w:sz="6" w:space="14" w:color="${BORDER}"/><w:left w:val="dashed" w:sz="6" w:space="8" w:color="${BORDER}"/><w:bottom w:val="dashed" w:sz="6" w:space="14" w:color="${BORDER}"/><w:right w:val="dashed" w:sz="6" w:space="8" w:color="${BORDER}"/></w:pBdr>`,
        `<w:shd w:val="clear" w:color="auto" w:fill="${BAND}"/>`,
      );
    } else if (pProps.bottomRule) {
      pPr.push(`<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="${BORDER}"/></w:pBdr>`);
    }
    if (pProps.codeBlock) {
      pPr.push('<w:spacing w:before="100" w:after="100" w:line="260" w:lineRule="auto"/><w:ind w:left="160" w:right="160"/>');
    } else if (pProps.placeholder) {
      pPr.push('<w:spacing w:before="200" w:after="60"/><w:ind w:left="240" w:right="240"/>');
    } else if (pProps.spacingBefore || pProps.spacingAfter) {
      pPr.push(
        `<w:spacing w:before="${pProps.spacingBefore || 0}" w:after="${pProps.spacingAfter || 120}"/>`,
      );
    }
    if (pProps.callout) pPr.push('<w:ind w:left="240" w:right="160"/>');
    else if (pProps.indentLeft) pPr.push(`<w:ind w:left="${pProps.indentLeft}"/>`);
    if (pProps.align) pPr.push(`<w:jc w:val="${pProps.align}"/>`);
    const pPrXml = pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : "";
    return `<w:p>${pPrXml}${runsXml}</w:p>`;
  };

  const renderBlocks = (mdText, blockOpts = {}) => {
    const lines = String(mdText ?? "").replace(/\r\n/g, "\n").split("\n");
    const blocks = [];
    let i = 0;
    let lastKept = false; // the previous block is a heading or a label that must stay with what follows
    // The bold lead-in that opens a callout takes the callout kind's color; only the first paragraph can carry it.
    const inline = (text, extra = {}) => {
      const lead = blockOpts.lead && !blockOpts.lead.used ? blockOpts.lead : null;
      const xml = renderInlineRuns(text, lead ? { ...extra, lead } : extra);
      if (blockOpts.lead) blockOpts.lead.used = true;
      return xml;
    };

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Fenced code block
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9_-]*)\s*$/);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const lang = fenceMatch[2];
        const closeRe = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
        const codeLines = [];
        i += 1;
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        if (String(lang || "").trim().toLowerCase() === ARCHITECTURE_FENCE_LANG) {
          const archMd = renderArchitectureDocumentMarkdown(codeLines.join("\n"));
          if (archMd) {
            blocks.push(...renderBlocks(archMd, blockOpts));
            continue;
          }
        }
        const codeRuns = codeLines
          .map(
            (cl, idx) =>
              `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:color w:val="${INK}"/><w:sz w:val="${TYPE_HALF_PT(T.code)}"/><w:szCs w:val="${TYPE_HALF_PT(T.code)}"/></w:rPr>${
                idx > 0 ? "<w:br/>" : ""
              }<w:t xml:space="preserve">${xmlEscape(cl)}</w:t></w:r>`,
          )
          .join("");
        blocks.push(makeParagraph(codeRuns || makeRun(" ", { code: true }), { codeBlock: true, keepLines: codeLines.length <= 14 }));
        lastKept = false;
        continue;
      }

      // Expandable <details> block: one callout, the summary as its bold lead-in
      if (/^\s*<details>\s*$/i.test(line)) {
        i += 1;
        let summaryText = "Additional Guidance";
        if (i < lines.length) {
          const sumMatch = lines[i].match(/^\s*<summary>([\s\S]*?)<\/summary>\s*$/i);
          if (sumMatch) {
            summaryText = sumMatch[1].trim();
            i += 1;
          }
        }
        const innerLines = [];
        let depth = 1;
        while (i < lines.length && depth > 0) {
          if (/^\s*<details>\s*$/i.test(lines[i])) depth += 1;
          else if (/^\s*<\/details>\s*$/i.test(lines[i])) {
            depth -= 1;
            if (depth === 0) {
              i += 1;
              break;
            }
          }
          innerLines.push(lines[i]);
          i += 1;
        }
        const kind = blockOpts.callout || "info";
        blocks.push(
          makeParagraph(renderInlineRuns(summaryText, { bold: true, color: wordHex(style.callout[kind]?.lead || style.callout.info.lead) }), {
            callout: kind,
            keepNext: true,
            spacingBefore: 120,
            spacingAfter: 60,
          }),
        );
        blocks.push(...renderBlocks(innerLines.join("\n"), { callout: kind }));
        lastKept = false;
        continue;
      }

      // Standalone image line `![alt](src)`, with the italic "Figure" line under it as its caption
      const imgLineMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
      if (imgLineMatch) {
        const alt = imgLineMatch[1];
        const src = imgLineMatch[2];
        let next = i + 1;
        while (next < lines.length && !lines[next].trim()) next += 1;
        const capMatch = next < lines.length ? lines[next].trim().match(/^\*(?!\*)(Figure\b.*?)\*$/) : null;
        const caption = capMatch ? capMatch[1] : alt ? `Figure: ${alt}` : "";
        const imgBuf = typeof options.resolveImageBuffer === "function" ? options.resolveImageBuffer(src) : null;
        const drawingXml = imgBuf ? registerImage(imgBuf, alt) : null;
        if (drawingXml) {
          blocks.push(makeParagraph(drawingXml, { align: "center", keepNext: Boolean(caption), spacingBefore: 120, spacingAfter: 60 }));
        } else {
          // A picture that is not captured yet: a dashed frame that says so, never a blank hole.
          blocks.push(
            makeParagraph(makeRun(`[Figure: ${alt || src}]`, { italic: true, color: MUTED, sizeHalfPt: TYPE_HALF_PT(T.minBodyText + 0.5) }), {
              placeholder: true,
              align: "center",
              keepNext: Boolean(caption),
            }),
          );
        }
        if (caption) {
          blocks.push(
            makeParagraph(renderInlineRuns(caption, { italic: true, color: MUTED, sizeHalfPt: TYPE_HALF_PT(T.caption) }), {
              align: "center",
              spacingBefore: 20,
              spacingAfter: 160,
            }),
          );
        }
        i = capMatch ? next + 1 : i + 1;
        lastKept = false;
        continue;
      }

      // ATX Heading
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (headingMatch) {
        const level = Math.min(4, headingMatch[1].length);
        const headingText = headingMatch[2];
        const step = level === 3 ? splitStepHeading(headingText) : null;
        const runs = step
          ? makeRun(`${step.word} ${step.number}.`, { color: STRUCT_TEXT }) + makeRun("  ") + renderInlineRuns(step.title)
          : renderInlineRuns(headingText);
        blocks.push(makeParagraph(runs, { style: `Heading${level}` }));
        afterTitle = level === 1;
        lastKept = true;
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:[-*_]\s*){3,}\s*$/.test(line)) {
        blocks.push(makeParagraph("", { bottomRule: true, spacingBefore: 80, spacingAfter: 120 }));
        i += 1;
        continue;
      }

      // Pipe table
      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
      ) {
        const headers = splitTableCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          rows.push(splitTableCells(lines[i]));
          i += 1;
        }
        const colCount = Math.max(1, headers.length);
        const cellHalfPt = TYPE_HALF_PT(colCount >= 5 ? T.tableWide : T.table);
        const cellPt = cellHalfPt / 2;
        const widthsPt = contentColumnWidths(headers, rows, colCount, cellPt, TEXT_WIDTH_DXA / 20, estimateTextPt);
        const widths = widthsPt.map((w) => Math.floor(w * 20));
        widths[widths.length - 1] += TEXT_WIDTH_DXA - widths.reduce((a, b) => a + b, 0);
        const gridCols = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
        const cellXml = (text, cIdx, { header = false, fill = "", keep = false } = {}) =>
          `<w:tc><w:tcPr><w:tcW w:w="${widths[cIdx]}" w:type="dxa"/>${
            header ? `<w:shd w:val="clear" w:color="auto" w:fill="${STRUCT_FILL}"/>` : fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""
          }</w:tcPr>${makeParagraph(
            renderInlineRuns(text, header ? { bold: true, color: "FFFFFF", sizeHalfPt: cellHalfPt } : { sizeHalfPt: cellHalfPt }),
            { keepNext: header || keep, spacingBefore: 30, spacingAfter: 30 },
          )}</w:tc>`;
        // The header row repeats on every page, rows never split across pages, and the header stays with the first body
        // row. A short table (12 rows or fewer) stays on one page.
        const keepWhole = rows.length <= 12;
        const headerRowXml = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${headers.map((h, cIdx) => cellXml(h, cIdx, { header: true })).join("")}</w:tr>`;
        const bodyRowsXml = rows
          .map(
            (row, rIdx) =>
              `<w:tr><w:trPr><w:cantSplit/></w:trPr>${headers
                .map((_h, cIdx) => cellXml(row[cIdx] ?? "", cIdx, { fill: rIdx % 2 === 1 ? BAND : "", keep: keepWhole && rIdx < rows.length - 1 }))
                .join("")}</w:tr>`,
          )
          .join("");
        const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${BORDER}"/>`;
        blocks.push(
          `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_WIDTH_DXA}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${gridCols}</w:tblGrid>${headerRowXml}${bodyRowsXml}</w:tbl>`,
        );
        blocks.push(makeParagraph("", { spacingBefore: 0, spacingAfter: 80 }));
        lastKept = false;
        continue;
      }

      // Blockquote: a callout; a bold lead-in ("From the docs:") picks its color
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        let kind = blockOpts.callout;
        if (!kind) {
          const lead = quoteLines.find((ql) => ql.trim())?.trim().match(/^\*\*([^*]+?)\*\*/);
          kind = calloutKindForLead(lead ? lead[1] : "");
        }
        blocks.push(...renderBlocks(quoteLines.join("\n"), { callout: kind, lead: blockOpts.lead || { color: wordHex(style.callout[kind].lead), used: false } }));
        lastKept = false;
        continue;
      }

      // Unordered / task list
      if (/^\s*[-*+]\s+/.test(line)) {
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          let itemText = lines[i].replace(/^\s*[-*+]\s+/, "");
          i += 1;
          while (
            i < lines.length &&
            lines[i].trim() &&
            !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) &&
            !/^(?:#{1,6}\s+|```|~~~|>\s?|<details>|\s*(?:[-*_]\s*){3,})/i.test(lines[i])
          ) {
            itemText += ` ${lines[i].trim()}`;
            i += 1;
          }
          const taskMatch = itemText.match(/^\[([ xX])\]\s+([\s\S]*)$/);
          if (taskMatch) {
            const box = taskMatch[1].toLowerCase() === "x" ? "☑ " : "☐ ";
            blocks.push(
              makeParagraph(makeRun(box, { bold: true, color: STRUCT_TEXT }) + renderInlineRuns(taskMatch[2]), {
                callout: blockOpts.callout,
                spacingBefore: 30,
                spacingAfter: 60,
              }),
            );
          } else {
            blocks.push(
              makeParagraph(renderInlineRuns(itemText), {
                numId: 1,
                callout: blockOpts.callout,
                spacingBefore: 30,
                spacingAfter: 60,
              }),
            );
          }
        }
        lastKept = false;
        continue;
      }

      // Ordered list (each ordered list gets its own numId starting at 1)
      if (/^\s*\d+\.\s+/.test(line)) {
        orderedListCount += 1;
        const listNumId = 1 + orderedListCount;
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          let itemText = lines[i].replace(/^\s*\d+\.\s+/, "");
          i += 1;
          while (
            i < lines.length &&
            lines[i].trim() &&
            !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) &&
            !/^(?:#{1,6}\s+|```|~~~|>\s?|<details>|\s*(?:[-*_]\s*){3,})/i.test(lines[i]) &&
            !isSubStepStart(lines, i)
          ) {
            itemText += ` ${lines[i].trim()}`;
            i += 1;
          }
          const sub = takeSubSteps(lines, i);
          i = sub.next;
          blocks.push(
            makeParagraph(renderInlineRuns(itemText), {
              numId: listNumId,
              callout: blockOpts.callout,
              spacingBefore: 40,
              spacingAfter: sub.items.length ? 40 : 80,
            }),
          );
          // Sub-steps are a real second list level (lettered a, b, c in numbering.xml), not typed letters.
          sub.items.forEach((text, subIndex) => {
            const last = subIndex === sub.items.length - 1 && !sub.note;
            blocks.push(
              makeParagraph(renderInlineRuns(text), {
                numId: listNumId,
                ilvl: 1,
                callout: blockOpts.callout,
                spacingBefore: 0,
                spacingAfter: last ? 80 : 30,
              }),
            );
          });
          if (sub.note) {
            blocks.push(
              makeParagraph(renderInlineRuns(sub.note, { italic: true }), {
                callout: blockOpts.callout,
                indentLeft: SUB_STEP_INDENT_DXA,
                spacingBefore: 0,
                spacingAfter: 80,
              }),
            );
          }
        }
        lastKept = false;
        continue;
      }

      // Paragraph
      const paraLines = [line.trim()];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(?:#{1,6}\s+|\s*(`{3,}|~{3,})|\s*>\s?|\s*[-*+]\s+|\s*\d+\.\s+|\s*<details>|\s*(?:[-*_]\s*){3,}\s*$)/i.test(
          lines[i],
        ) &&
        !(
          lines[i].includes("|") &&
          i + 1 < lines.length &&
          /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1])
        )
      ) {
        paraLines.push(lines[i].trim());
        i += 1;
      }
      const paraText = paraLines.join(" ");
      const italicOnly = /^\*(?!\*)[^*]+\*$/.test(paraText);
      const boldOnly = /^\*\*[^*]+\*\*:?$/.test(paraText) && paraText.length <= 90;
      if (afterTitle && italicOnly && !blockOpts.callout) {
        // The tagline under the document title reads as the subtitle line.
        blocks.push(
          makeParagraph(renderInlineRuns(paraText.slice(1, -1), { color: MUTED, sizeHalfPt: TYPE_HALF_PT(T.subtitle) }), {
            spacingBefore: 0,
            spacingAfter: 160,
          }),
        );
        lastKept = false;
      } else if (boldOnly) {
        blocks.push(
          makeParagraph(renderInlineRuns(paraText, { sizeHalfPt: TYPE_HALF_PT(T.label) }), {
            callout: blockOpts.callout,
            keepNext: true,
            spacingBefore: 120,
            spacingAfter: 40,
          }),
        );
        lastKept = true;
      } else {
        // An intro line ("After the last numbered step:"), a one-line italic note, or a lead-in to a table stays with what follows it.
        let nextAt = i;
        while (nextAt < lines.length && !lines[nextAt].trim()) nextAt += 1;
        const leadsTable =
          nextAt + 1 < lines.length &&
          lines[nextAt].includes("|") &&
          /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[nextAt + 1]);
        const introLine = /:\s*$/.test(paraText) || leadsTable || (italicOnly && lastKept && paraText.length < 160);
        blocks.push(
          makeParagraph(inline(paraText), {
            callout: blockOpts.callout,
            keepNext: introLine,
            keepLines: paraText.length < 400,
            spacingBefore: 40,
            spacingAfter: introLine ? 60 : 120,
          }),
        );
        lastKept = introLine;
      }
      afterTitle = false;
    }

    return blocks;
  };

  const bodyBlocks = [];
  if (options.branding && (options.branding.companyName || options.branding.tagline || options.branding.logoBuffer)) {
    const brandRuns = [];
    if (options.branding.logoBuffer) {
      const logoXml = registerImage(options.branding.logoBuffer, options.branding.companyName || "Logo", 1.5);
      if (logoXml) brandRuns.push(logoXml, makeRun("  "));
    }
    if (options.branding.companyName) {
      brandRuns.push(makeRun(options.branding.companyName, { bold: true, color: STRUCT_TEXT, sizeHalfPt: TYPE_HALF_PT(T.label) }));
    }
    if (options.branding.tagline) {
      brandRuns.push(
        makeRun(options.branding.companyName ? ` — ${options.branding.tagline}` : options.branding.tagline, {
          italic: true,
          color: MUTED,
          sizeHalfPt: TYPE_HALF_PT(T.minBodyText + 0.5),
        }),
      );
    }
    if (brandRuns.length) {
      bodyBlocks.push(makeParagraph(brandRuns.join(""), { spacingBefore: 0, spacingAfter: coverSubtitle ? 40 : 140 }));
      if (coverSubtitle) {
        bodyBlocks.push(
          makeParagraph(makeRun(coverSubtitle, { italic: true, color: MUTED, sizeHalfPt: TYPE_HALF_PT(T.minBodyText + 0.5) }), {
            spacingBefore: 0,
            spacingAfter: 140,
          }),
        );
      }
    }
  }

  bodyBlocks.push(...renderBlocks(stripEmbeddedHtml(normalizeSubSteps(markdown))));

  // Running header (the lab title, small, right aligned) and footer ("<note>. Page N", centered) on every page.
  const runStyle = `<w:color w:val="${MUTED}"/><w:sz w:val="${TYPE_HALF_PT(T.runningText)}"/><w:szCs w:val="${TYPE_HALF_PT(T.runningText)}"/>`;
  const footerNote = [options.branding?.companyName, footerText || LAB_DOC_FOOTER_NOTE].filter(Boolean).join("  |  ").replace(/[.\s]+$/, "");
  const headerLabel = docTitle.length > 110 ? `${docTitle.slice(0, 107)}...` : docTitle;
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:p>
    <w:pPr><w:jc w:val="right"/></w:pPr>
    <w:r><w:rPr>${runStyle}</w:rPr><w:t xml:space="preserve">${xmlEscape(headerLabel)}</w:t></w:r>
  </w:p>
</w:hdr>`;
  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:p>
    <w:pPr><w:jc w:val="center"/></w:pPr>
    <w:r><w:rPr>${runStyle}</w:rPr><w:t xml:space="preserve">${xmlEscape(footerNote)}. Page </w:t></w:r>
    <w:r><w:rPr>${runStyle}</w:rPr><w:fldChar w:fldCharType="begin"/></w:r>
    <w:r><w:rPr>${runStyle}</w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>
    <w:r><w:rPr>${runStyle}</w:rPr><w:fldChar w:fldCharType="separate"/></w:r>
    <w:r><w:rPr>${runStyle}</w:rPr><w:t>1</w:t></w:r>
    <w:r><w:rPr>${runStyle}</w:rPr><w:fldChar w:fldCharType="end"/></w:r>
  </w:p>
</w:ftr>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    ${bodyBlocks.join("\n    ")}
    <w:sectPr>
      <w:headerReference w:type="default" r:id="rIdHeader1"/>
      <w:footerReference w:type="default" r:id="rIdFooter1"/>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="${LAB_DOC_PAGE.marginTop * 20 - 100}" w:right="${MARGIN_DXA}" w:bottom="${LAB_DOC_PAGE.marginBottom * 20}" w:left="${MARGIN_DXA}" w:header="${LAB_DOC_PAGE.headerY * 20 - 300}" w:footer="${LAB_DOC_PAGE.footerY * 20 - 100}" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${xmlEscape(brandFontName)}" w:hAnsi="${xmlEscape(brandFontName)}" w:cs="${xmlEscape(brandFontName)}"/>
        <w:color w:val="${INK}"/>
        <w:sz w:val="${TYPE_HALF_PT(T.body)}"/>
        <w:szCs w:val="${TYPE_HALF_PT(T.body)}"/>
        <w:lang w:val="en-US"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="120" w:after="100"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="${NAVY}"/><w:sz w:val="${TYPE_HALF_PT(T.title)}"/><w:szCs w:val="${TYPE_HALF_PT(T.title)}"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="${STRUCT_TEXT}"/><w:sz w:val="${TYPE_HALF_PT(T.section)}"/><w:szCs w:val="${TYPE_HALF_PT(T.section)}"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="220" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="${INK}"/><w:sz w:val="${TYPE_HALF_PT(T.step)}"/><w:szCs w:val="${TYPE_HALF_PT(T.step)}"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="${INK}"/><w:sz w:val="${TYPE_HALF_PT(T.label)}"/><w:szCs w:val="${TYPE_HALF_PT(T.label)}"/></w:rPr>
  </w:style>
</w:styles>`;

  const orderedNumsXml = Array.from(
    { length: orderedListCount },
    (_, idx) =>
      `<w:num w:numId="${2 + idx}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`,
  ).join("\n  ");

  const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="bullet"/>
      <w:lvlText w:val="•"/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="540" w:hanging="280"/></w:pPr>
    </w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="decimal"/>
      <w:lvlText w:val="%1."/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="540" w:hanging="280"/></w:pPr>
      <w:rPr><w:b/><w:color w:val="${STRUCT_TEXT}"/></w:rPr>
    </w:lvl>
    <w:lvl w:ilvl="1">
      <w:start w:val="1"/>
      <w:numFmt w:val="lowerLetter"/>
      <w:lvlText w:val="%2."/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="${SUB_STEP_INDENT_DXA}" w:hanging="300"/></w:pPr>
      <w:rPr><w:b/><w:color w:val="${STRUCT_TEXT}"/></w:rPr>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  ${orderedNumsXml}
</w:numbering>`;

  const docRelsItems = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>',
    '<Relationship Id="rIdHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>',
    '<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>',
    ...hyperlinks.map(
      (h) =>
        `<Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(
          h.target,
        )}" TargetMode="External"/>`,
    ),
    ...images.map(
      (img) =>
        `<Relationship Id="${img.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${xmlEscape(
          img.mediaName,
        )}"/>`,
    ),
  ];

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${docRelsItems.join("\n  ")}
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const nowIso = new Date().toISOString();
  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
                   xmlns:dc="http://purl.org/dc/elements/1.1/"
                   xmlns:dcterms="http://purl.org/dc/terms/"
                   xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${xmlEscape(docTitle)}</dc:title>
  <dc:creator>${xmlEscape(options.branding?.companyName || PRODUCT_NAME)}</dc:creator>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>${xmlEscape(PRODUCT_NAME)}</Application>
</Properties>`;

  const zipEntries = [
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: rootRelsXml },
    { name: "docProps/core.xml", data: coreXml },
    { name: "docProps/app.xml", data: appXml },
    { name: "word/document.xml", data: documentXml },
    { name: "word/_rels/document.xml.rels", data: docRelsXml },
    { name: "word/styles.xml", data: stylesXml },
    { name: "word/numbering.xml", data: numberingXml },
    { name: "word/header1.xml", data: headerXml },
    { name: "word/footer1.xml", data: footerXml },
    ...images.map((img) => ({
      name: `word/media/${img.mediaName}`,
      data: img.data,
      store: true,
    })),
  ];

  return buildZipBuffer(zipEntries);
}

export const buildDocxFromLabMarkdown = renderMarkdownToDocxBuffer;

