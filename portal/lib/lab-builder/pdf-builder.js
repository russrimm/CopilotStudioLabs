/**
 * Pure-Node Adobe PDF 1.4 (.pdf) builder for generated lab guides and modules.
 *
 * Zero npm packages: uses only Node.js `node:zlib` and `node:buffer` to build a
 * spec-compliant `%PDF-1.4` binary with multi-page US Letter layout, Standard
 * Type1 fonts (`Helvetica`, `Helvetica-Bold`, `Helvetica-Oblique`, `Courier`),
 * safe Unicode-to-WinAnsi normalization, styled headings, numbered steps,
 * checklists, banded tables with a header row, callout boxes, full-width embedded
 * PNG/JPEG pictures with centered captions, a running header and a centered
 * "Page N" footer on every page, and an exact byte-offset `xref` table.
 *
 * The look (colors by role, sizes, page measurements) comes from `lab-document-style.js`,
 * the same file the Word and HTML lab builders read. A heading, a bold label, or a table
 * header row is never left alone at the foot of a page: it moves to the next page with the
 * content it introduces. See docs/lab-document-style.md.
 */

import { deflateSync, inflateSync } from "node:zlib";
import {
  ARCHITECTURE_FENCE_LANG,
  renderArchitectureDocumentMarkdown,
} from "./architecture-overview.js";
import { cleanText, getBrandFont } from "./brand-theme.js";
import { LAB_DOC_FOOTER_NOTE, LAB_DOC_PAGE, LAB_DOC_TYPE, calloutKindForLead, pdfRgb, resolveLabDocStyle, splitStepHeading } from "./lab-document-style.js";
import { PRODUCT_NAME } from "../product-name.js";
import { plainText } from "./plain-text.js";
import { stripEmbeddedHtml } from "./html-fragments.js";
import { isSubStepStart, normalizeSubSteps, subStepLabel, takeSubSteps } from "./sub-steps.js";

const PAGE_WIDTH = LAB_DOC_PAGE.width; // 8.5 in * 72 pt
const PAGE_HEIGHT = LAB_DOC_PAGE.height; // 11.0 in * 72 pt
const MARGIN_X = LAB_DOC_PAGE.marginX;
const MARGIN_TOP = LAB_DOC_PAGE.marginTop;
const MARGIN_BOTTOM = LAB_DOC_PAGE.marginBottom;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 504 pt
const T = LAB_DOC_TYPE;

const UNICODE_REPLACEMENTS = new Map([
  ["\u2018", "\x91"], // ‘
  ["\u2019", "\x92"], // ’
  ["\u201C", "\x93"], // “
  ["\u201D", "\x94"], // ”
  ["\u2022", "\x95"], // •
  ["\u2013", "\x96"], // –
  ["\u2014", "\x97"], // —
  ["\u2026", "\x85"], // …
  ["\u2122", "\x99"], // ™
  ["\u20AC", "\x80"], // €
  ["\u00A0", " "],
  ["\u2192", "->"],
  ["\u2190", "<-"],
  ["\u2610", "[ ]"],
  ["\u2611", "[x]"],
  ["\uFE0F", ""],
]);

const WINANSI_EXTENDED_CODES = new Set([0x80, 0x85, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x99]);

/**
 * Normalize arbitrary UTF-8 Markdown prose to single-byte WinAnsi characters so
 * Type1 PDF text operators never render garbled bytes. Idempotent if called
 * again on already-normalized WinAnsi tokens.
 */
function toWinAnsiString(raw) {
  // Emoji never reach the page: they become words or are dropped before the characters are encoded.
  const input = plainText(String(raw ?? ""));
  let out = "";
  for (const ch of input) {
    if (UNICODE_REPLACEMENTS.has(ch)) {
      out += UNICODE_REPLACEMENTS.get(ch);
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === 0x09) {
      out += "  ";
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if ((code >= 0xa0 && code <= 0xff) || WINANSI_EXTENDED_CODES.has(code)) {
      out += String.fromCharCode(code);
    } else if (code > 0xff) {
      // Skip unsupported emoji/pictographs cleanly instead of emitting '?' noise.
      continue;
    }
  }
  return out;
}

/**
 * Escape a WinAnsi string as a PDF literal `(...)` byte string.
 */
function pdfLiteralString(text) {
  const win = toWinAnsiString(text);
  let escaped = "(";
  for (let i = 0; i < win.length; i += 1) {
    const code = win.charCodeAt(i);
    if (code === 0x28) escaped += "\\(";
    else if (code === 0x29) escaped += "\\)";
    else if (code === 0x5c) escaped += "\\\\";
    else if (code < 0x20 || code > 0x7e) {
      escaped += `\\${code.toString(8).padStart(3, "0")}`;
    } else {
      escaped += win[i];
    }
  }
  escaped += ")";
  return escaped;
}

// Helvetica and Helvetica-Bold advance widths (per 1000 em) for U+0020 to U+007E, from the Adobe font metrics. The
// oblique face has the regular widths. They make centered and right-aligned text land where it should.
const HELVETICA_WIDTHS =
  "278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584"
    .split(",")
    .map(Number);
const HELVETICA_BOLD_WIDTHS =
  "278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584"
    .split(",")
    .map(Number);

function measureCharWidthFactor(ch, fontKey, serif = false) {
  if (fontKey === "F4") return 0.6; // Monospace Courier
  const code = ch.charCodeAt(0);
  if (!serif && code >= 0x20 && code <= 0x7e) {
    return (fontKey === "F2" ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS)[code - 0x20] / 1000;
  }
  if ("il.,:;|!I'’`".includes(ch)) return 0.28;
  if ("ftrj()[]{}-".includes(ch)) return 0.36;
  if ("mwMW@%&QGO".includes(ch)) return 0.82;
  if (ch >= "A" && ch <= "Z") return 0.68;
  return fontKey === "F2" ? 0.56 : 0.52;
}

let measureSerif = false;

function measureTextPt(text, fontSize, fontKey = "F1") {
  const win = toWinAnsiString(text);
  let sum = 0;
  for (let i = 0; i < win.length; i += 1) {
    sum += measureCharWidthFactor(win[i], fontKey, measureSerif) * fontSize;
  }
  return sum;
}

function parseInlineSegments(rawText, defaultStyle = "regular") {
  const cleanedImages = String(rawText ?? "").replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (_m, alt) => `[Figure: ${alt || "screenshot"}]`,
  );

  const tokenRe =
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`\n]+)`|\*\*([^*]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
  const segments = [];
  let lastIdx = 0;
  let match;

  const pushPlain = (txt, style, href = null) => {
    const unescaped = txt.replace(/\\([\\`*_[\]<>|~#+-])/g, "$1");
    if (unescaped) segments.push(href ? { text: unescaped, style, href } : { text: unescaped, style });
  };

  while ((match = tokenRe.exec(cleanedImages)) !== null) {
    if (match.index > lastIdx) {
      pushPlain(cleanedImages.slice(lastIdx, match.index), defaultStyle);
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1].replace(/[*_`]/g, "");
      const rawHref = match[2].trim();
      const safeHref = /^https?:\/\/|^mailto:/i.test(rawHref) ? rawHref : null;
      pushPlain(label, defaultStyle, safeHref);
    } else if (match[3] !== undefined) pushPlain(match[3], "code");
    // Emphasis can wrap a link, so its content is parsed as inline Markdown rather than drawn as plain text.
    else if (match[4] !== undefined) segments.push(...parseInlineSegments(match[4], "bold"));
    else if (match[5] !== undefined) segments.push(...parseInlineSegments(match[5], "italic"));
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < cleanedImages.length) {
    pushPlain(cleanedImages.slice(lastIdx), defaultStyle);
  }
  return segments;
}

function fontForStyle(style) {
  if (style === "bold") return "F2";
  if (style === "italic") return "F3";
  if (style === "code") return "F4";
  return "F1";
}

/**
 * Split inline Markdown text on explicit `<br>` / `<br/>` tags while preserving
 * literal `<br>` inside inline backtick code spans or backslash-escaped `\<br>`.
 */
function splitHtmlLineBreaks(rawText) {
  const input = String(rawText ?? "");
  if (!/<br\s*\/?>/i.test(input)) return [input];
  const codeSpans = [];
  const masked = input.replace(/`[^`\n]+`/g, (span) => {
    const token = `\u0000C${codeSpans.length}\u0000`;
    codeSpans.push(span);
    return token;
  });
  return masked
    .split(/(?<!\\)<br\s*\/?>/gi)
    .map((part) => part.replace(/\u0000C(\d+)\u0000/g, (_m, idx) => codeSpans[Number(idx)] ?? "").trim());
}

function wrapInlineMarkdown(rawText, defaultStyle, fontSize, maxWidthPt) {
  const logicalLines = splitHtmlLineBreaks(rawText);
  if (logicalLines.length <= 1) {
    return wrapSegments(parseInlineSegments(rawText, defaultStyle), fontSize, maxWidthPt);
  }
  const allWrapped = [];
  for (const logicalLine of logicalLines) {
    if (!logicalLine) {
      allWrapped.push([]);
      continue;
    }
    const wrapped = wrapSegments(parseInlineSegments(logicalLine, defaultStyle), fontSize, maxWidthPt);
    if (wrapped.length) {
      allWrapped.push(...wrapped);
    } else {
      allWrapped.push([]);
    }
  }
  return allWrapped;
}

/**
 * Word-wrap styled inline segments into lines constrained to `maxWidthPt`.
 */
function wrapSegments(segments, fontSize, maxWidthPt) {
  const tokens = [];
  for (const seg of segments) {
    const fontKey = fontForStyle(seg.style);
    const parts = toWinAnsiString(seg.text).split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      tokens.push({
        text: part,
        style: seg.style,
        fontKey,
        href: seg.href || null,
        isSpace: /^\s+$/.test(part),
      });
    }
  }

  const lines = [];
  let current = [];
  let currentWidth = 0;

  const flush = () => {
    while (current.length && current[current.length - 1].isSpace) current.pop();
    if (current.length) lines.push(current);
    current = [];
    currentWidth = 0;
  };

  for (const tok of tokens) {
    if (!current.length && tok.isSpace) continue;
    const size = tok.style === "code" ? Math.max(T.minBodyText, fontSize - 0.8) : fontSize;
    const width = measureTextPt(tok.text, size, tok.fontKey);

    if (current.length && currentWidth + width > maxWidthPt) {
      flush();
      if (tok.isSpace) continue;
    }

    // Hard-break single ultra-long tokens (such as URLs or identifiers) so they never overflow margins.
    if (width > maxWidthPt && tok.text.length > 8) {
      const approxChars = Math.max(8, Math.floor((maxWidthPt / width) * tok.text.length) - 1);
      let rest = tok.text;
      while (rest.length > 0) {
        const slice = rest.slice(0, approxChars);
        rest = rest.slice(approxChars);
        const sliceW = measureTextPt(slice, size, tok.fontKey);
        if (current.length && currentWidth + sliceW > maxWidthPt) flush();
        current.push({ ...tok, text: slice, size, width: sliceW });
        currentWidth += sliceW;
        if (rest.length > 0) flush();
      }
      continue;
    }

    current.push({ ...tok, size, width });
    currentWidth += width;
  }

  flush();
  return lines.length ? lines : [[{ text: " ", style: "regular", fontKey: "F1", size: fontSize, width: 0 }]];
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode a JPEG or 8-bit non-interlaced PNG Buffer into a PDF Image XObject descriptor.
 */
function preparePdfImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;

  // JPEG (DCTDecode)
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
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const bits = buf[pos + 4];
        const height = buf.readUInt16BE(pos + 5);
        const width = buf.readUInt16BE(pos + 7);
        const components = buf[pos + 9];
        if (bits === 8 && width > 0 && height > 0 && (components === 1 || components === 3)) {
          return {
            width,
            height,
            colorSpace: components === 1 ? "/DeviceGray" : "/DeviceRGB",
            bitsPerComponent: 8,
            filter: "/DCTDecode",
            streamData: buf,
          };
        }
        return null;
      }
      pos += 2 + segLen;
    }
    return null;
  }

  // PNG (8-bit RGB, RGBA, or Grayscale, non-interlaced)
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    try {
      let offset = 8;
      let width = 0;
      let height = 0;
      let bitDepth = 0;
      let colorType = 0;
      let interlace = 0;
      const idatChunks = [];

      while (offset + 8 <= buf.length) {
        const len = buf.readUInt32BE(offset);
        const type = buf.toString("ascii", offset + 4, offset + 8);
        const dataStart = offset + 8;
        const dataEnd = dataStart + len;
        if (dataEnd + 4 > buf.length) break;

        if (type === "IHDR") {
          width = buf.readUInt32BE(dataStart);
          height = buf.readUInt32BE(dataStart + 4);
          bitDepth = buf[dataStart + 8];
          colorType = buf[dataStart + 9];
          interlace = buf[dataStart + 12];
        } else if (type === "IDAT") {
          idatChunks.push(buf.subarray(dataStart, dataEnd));
        } else if (type === "IEND") {
          break;
        }
        offset = dataEnd + 4;
      }

      if (
        !width ||
        !height ||
        bitDepth !== 8 ||
        interlace !== 0 ||
        ![0, 2, 6].includes(colorType) ||
        !idatChunks.length ||
        width * height > 12_000_000
      ) {
        return null;
      }

      const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
      const stride = width * bpp;
      const inflated = inflateSync(Buffer.concat(idatChunks));
      if (inflated.length < height * (stride + 1)) return null;

      const unfiltered = Buffer.alloc(height * stride);
      for (let y = 0; y < height; y += 1) {
        const srcRow = y * (stride + 1);
        const filterType = inflated[srcRow];
        const dstRow = y * stride;
        const prevRow = (y - 1) * stride;

        for (let x = 0; x < stride; x += 1) {
          const raw = inflated[srcRow + 1 + x];
          const a = x >= bpp ? unfiltered[dstRow + x - bpp] : 0;
          const b = y > 0 ? unfiltered[prevRow + x] : 0;
          const c = x >= bpp && y > 0 ? unfiltered[prevRow + x - bpp] : 0;
          let recon = raw;
          if (filterType === 1) recon = (raw + a) & 0xff;
          else if (filterType === 2) recon = (raw + b) & 0xff;
          else if (filterType === 3) recon = (raw + ((a + b) >> 1)) & 0xff;
          else if (filterType === 4) recon = (raw + paethPredictor(a, b, c)) & 0xff;
          unfiltered[dstRow + x] = recon;
        }
      }

      let pixelData = unfiltered;
      let colorSpace = colorType === 0 ? "/DeviceGray" : "/DeviceRGB";
      if (colorType === 6) {
        // Composite RGBA onto white so PDF renders crisp screenshots without separate SMask objects.
        const rgb = Buffer.alloc(width * height * 3);
        for (let p = 0, j = 0; p < unfiltered.length; p += 4, j += 3) {
          const alpha = unfiltered[p + 3] / 255;
          rgb[j] = Math.round(unfiltered[p] * alpha + 255 * (1 - alpha));
          rgb[j + 1] = Math.round(unfiltered[p + 1] * alpha + 255 * (1 - alpha));
          rgb[j + 2] = Math.round(unfiltered[p + 2] * alpha + 255 * (1 - alpha));
        }
        pixelData = rgb;
        colorSpace = "/DeviceRGB";
      }

      return {
        width,
        height,
        colorSpace,
        bitsPerComponent: 8,
        filter: "/FlateDecode",
        streamData: deflateSync(pixelData, { level: 6 }),
      };
    } catch {
      return null;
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

/** A code or prompt line broken at spaces (an indented line keeps its indent); a word longer than a line is cut. */
function wrapCodeLine(line, maxChars) {
  if (line.length <= maxChars) return [line];
  const indent = (line.match(/^ */) || [""])[0].slice(0, Math.floor(maxChars / 3));
  const out = [];
  let rest = line;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut < indent.length + 12) cut = maxChars;
    out.push(rest.slice(0, cut));
    rest = indent + rest.slice(cut).replace(/^ +/, "");
  }
  out.push(rest);
  return out;
}

/** The words of a table cell as plain text (inline Markdown removed), for measuring. */
function cellPlainText(cell) {
  return parseInlineSegments(cell, "regular")
    .map((seg) => seg.text)
    .join("");
}

/**
 * Column widths that fit each column to its content: no column is narrower than its longest word, a column whose text
 * fits on one line gets that width, and the room left over goes to the columns with the most text. They always add up
 * to `total`, so a short "Level" column no longer takes as much room as a long description.
 */
export function contentColumnWidths(headers, rows, colCount, fontSize, total, measure = measureTextPt) {
  const pad = 12;
  const minW = Array(colCount).fill(0);
  const natW = Array(colCount).fill(0);
  const allRows = [{ cells: headers, bold: true }, ...rows.map((cells) => ({ cells, bold: false }))];
  for (const { cells, bold } of allRows) {
    for (let c = 0; c < colCount; c += 1) {
      const text = cellPlainText(cells[c] ?? "");
      const key = bold ? "F2" : "F1";
      const longestWord = Math.max(0, ...text.split(/\s+/).map((word) => measure(word, fontSize, key)));
      const whole = Math.max(0, ...text.split(/\n/).map((part) => measure(part, fontSize, key)));
      minW[c] = Math.max(minW[c], longestWord + pad);
      natW[c] = Math.max(natW[c], whole + pad);
    }
  }
  for (let c = 0; c < colCount; c += 1) natW[c] = Math.max(natW[c], minW[c]);
  const sumMin = minW.reduce((a, b) => a + b, 0);
  const sumNat = natW.reduce((a, b) => a + b, 0);
  if (sumNat <= total) {
    return natW.map((w) => (w / sumNat) * total);
  }
  if (sumMin >= total) {
    return minW.map((w) => (w / sumMin) * total);
  }
  const wants = natW.map((w, c) => w - minW[c]);
  const sumWants = wants.reduce((a, b) => a + b, 0);
  const spare = total - sumMin;
  return minW.map((w, c) => w + (sumWants > 0 ? (wants[c] / sumWants) * spare : spare / colCount));
}

/**
 * Render a Markdown document into a complete multi-page `%PDF-1.4` Buffer.
 *
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {object} [options.branding] `{ companyName, tagline, primaryColor, secondaryColor, font, coverSubtitle, footerText }`
 * @param {(src: string) => Buffer | null} [options.resolveImageBuffer]
 * @returns {Buffer}
 */
export function renderMarkdownToPdfBuffer(markdown, options = {}) {
  const style = resolveLabDocStyle({ branding: options.branding, palette: options.palette });
  const INK = pdfRgb(style.ink);
  const NAVY = pdfRgb(style.navy);
  const STRUCT_TEXT = pdfRgb(style.structureText);
  const STRUCT_FILL = pdfRgb(style.structureFill);
  const BAND = pdfRgb(style.band);
  const MUTED = pdfRgb(style.muted);
  const BORDER = pdfRgb(style.border);
  const CODE_BG = pdfRgb(style.codeBg);
  const WHITE = [1, 1, 1];
  const rgbOp = (c) => `${c[0]} ${c[1]} ${c[2]}`;
  const useSerifFont = getBrandFont(options.branding?.font).pdf === "serif";
  measureSerif = useSerifFont;
  const footerText = cleanText(options.branding?.footerText);
  const coverSubtitle = cleanText(options.branding?.coverSubtitle);
  const docTitle = String(options.title || "Lab Guide").trim();
  const pages = [];
  const pageAnnots = [];
  const xObjects = new Map(); // cache key -> { name, img }
  let currentOps = [];
  let currentAnnots = [];
  let cursorY = PAGE_HEIGHT - MARGIN_TOP;
  const PAGE_TOP = PAGE_HEIGHT - MARGIN_TOP;

  // The callout being drawn (one tinted box for all of its paragraphs) and the headings waiting for their first content.
  let callout = null; // { kind, opsIndex, topY, leadUsed }
  let keepChain = []; // { opsStart, annotsStart, draw }: a heading, label, or intro line that must share a page with what follows
  let movingChain = false;
  let afterTitle = false; // the next paragraph may be the subtitle line under the document title

  const paintCallout = () => {
    if (!callout) return;
    const height = callout.topY - cursorY;
    if (height <= 1) return;
    const kind = style.callout[callout.kind] || style.callout.info;
    const bar = pdfRgb(kind.bar);
    currentOps.splice(
      callout.opsIndex,
      0,
      `q ${rgbOp(BAND)} rg ${MARGIN_X} ${(cursorY).toFixed(2)} ${CONTENT_WIDTH} ${height.toFixed(2)} re f ${rgbOp(bar)} rg ${MARGIN_X} ${cursorY.toFixed(2)} 3.2 ${height.toFixed(2)} re f Q`,
    );
  };

  const flushPage = () => {
    if (currentOps.length) {
      pages.push(currentOps);
      pageAnnots.push(currentAnnots);
    }
    currentOps = [];
    currentAnnots = [];
    cursorY = PAGE_TOP;
  };

  const startNewPage = () => {
    // A heading with nothing under it yet moves to the next page with the content it introduces (inside a callout too).
    if (!movingChain && keepChain.length && keepChain[0].opsStart > (callout ? callout.opsIndex : 0)) {
      const chain = keepChain;
      currentOps.length = chain[0].opsStart;
      currentAnnots.length = chain[0].annotsStart;
      cursorY = chain[0].startY;
      paintCallout();
      flushPage();
      if (callout) {
        callout.opsIndex = 0;
        callout.topY = cursorY;
        cursorY -= 3;
      }
      movingChain = true;
      for (const entry of chain) {
        entry.opsStart = currentOps.length;
        entry.annotsStart = currentAnnots.length;
        entry.startY = cursorY;
        entry.draw();
      }
      movingChain = false;
      return;
    }
    keepChain = [];
    paintCallout();
    flushPage();
    if (callout) {
      callout.opsIndex = 0;
      callout.topY = cursorY;
      cursorY -= 3;
    }
  };

  const ensureSpace = (neededPt) => {
    if (cursorY - neededPt < MARGIN_BOTTOM) {
      startNewPage();
    }
  };

  const releaseKeep = () => {
    keepChain = [];
  };

  const beginCallout = (kind) => {
    if (callout) return;
    ensureSpace(46);
    callout = { kind: style.callout[kind] ? kind : "info", opsIndex: currentOps.length, topY: cursorY, leadUsed: false };
    cursorY -= 5;
  };

  const endCallout = () => {
    if (!callout) return;
    cursorY -= 1;
    paintCallout();
    callout = null;
    cursorY -= 8;
  };

  const drawWrappedLine = (lineTokens, x, baselineY, defaultColor = INK) => {
    let curX = x;
    for (const tok of lineTokens) {
      if (tok.style === "code" && !tok.isSpace) {
        currentOps.push(
          `q ${rgbOp(CODE_BG)} rg ${(curX - 1.5).toFixed(2)} ${(baselineY - 2.5).toFixed(2)} ${(tok.width + 3).toFixed(
            2,
          )} ${(tok.size + 3.5).toFixed(2)} re f Q`,
        );
      }
      const [r, g, b] = tok.color || (tok.href ? STRUCT_TEXT : defaultColor);
      currentOps.push(
        `BT /${tok.fontKey} ${tok.size.toFixed(2)} Tf ${r} ${g} ${b} rg ${curX.toFixed(2)} ${baselineY.toFixed(
          2,
        )} Td ${pdfLiteralString(tok.text)} Tj ET`,
      );
      if (tok.href && tok.width > 0) {
        if (!tok.isSpace) {
          currentOps.push(
            `q ${r} ${g} ${b} RG 0.55 w ${curX.toFixed(2)} ${(baselineY - 1.3).toFixed(2)} m ${(
              curX + tok.width
            ).toFixed(2)} ${(baselineY - 1.3).toFixed(2)} l S Q`,
          );
        }
        const prev = currentAnnots[currentAnnots.length - 1];
        if (prev && prev.uri === tok.href && Math.abs(prev.baselineY - baselineY) < 0.5 && Math.abs(prev.x2 - curX) < 3) {
          prev.x2 = curX + tok.width;
        } else if (!tok.isSpace) {
          currentAnnots.push({
            uri: tok.href,
            baselineY,
            x1: curX,
            y1: baselineY - 2,
            x2: curX + tok.width,
            y2: baselineY + tok.size + 1,
          });
        }
      }
      curX += tok.width;
    }
  };

  /**
   * Draw one wrapped paragraph. Two lines stay together at the top and the foot of a page (no single line alone), and a
   * paragraph marked `keepNext` (a heading, a bold label, an intro line) moves to the next page, with what it introduces,
   * when nothing fits under it. Inside a callout the text is inset from the bar.
   */
  const emitStyledParagraph = (rawText, opts = {}) => {
    const fontSize = opts.fontSize || T.body;
    const lineHeight = opts.lineHeight || fontSize * LAB_DOC_PAGE.lineHeight;
    const indentLeft = (opts.indentLeft || 0) + (callout ? 12 : 0);
    const prefix = opts.checkbox ? "" : opts.prefix || "";
    const prefixWidth = opts.checkbox ? 14 : prefix ? measureTextPt(prefix, fontSize, "F2") + 5 : 0;
    const availWidth = Math.max(80, CONTENT_WIDTH - indentLeft - prefixWidth - (opts.padRight || 0) - (callout ? 8 : 0));
    const wrapped = wrapInlineMarkdown(rawText, opts.style || "regular", fontSize, availWidth);
    const color = opts.color || INK;
    const lineCount = wrapped.length;

    // The bold lead-in of a callout takes the callout kind's color.
    let leadColor = opts.leadColor || null;
    if (callout && !callout.leadUsed) {
      callout.leadUsed = true;
      leadColor = pdfRgb(style.callout[callout.kind].lead);
    }
    if (leadColor && wrapped[0]) {
      for (const tok of wrapped[0]) {
        if (tok.style !== "bold") break;
        tok.color = leadColor;
      }
    }

    if (opts.keepNext && !opts.redraw) {
      ensureSpace((opts.spaceBefore || 0) + lineCount * lineHeight + 2);
      keepChain.push({
        opsStart: currentOps.length,
        annotsStart: currentAnnots.length,
        startY: cursorY,
        draw: () => emitStyledParagraph(rawText, { ...opts, redraw: true }),
      });
    }
    const spaceBefore = opts.spaceBefore && cursorY < PAGE_TOP - 0.5 ? opts.spaceBefore : 0;
    cursorY -= spaceBefore;

    wrapped.forEach((lineTokens, idx) => {
      const need = idx === 0 ? (lineCount <= 3 ? lineCount : 2) : idx === lineCount - 2 && lineCount > 3 ? 2 : 1;
      ensureSpace(need * lineHeight + 2);
      const baselineY = cursorY - fontSize;
      if (idx === 0 && opts.checkbox) {
        currentOps.push(
          `q ${rgbOp(STRUCT_TEXT)} RG 0.9 w ${(MARGIN_X + indentLeft + 1).toFixed(2)} ${(baselineY - 1).toFixed(2)} 8 8 re S Q`,
        );
      } else if (idx === 0 && prefix) {
        const [pr, pg, pb] = opts.prefixColor || color;
        currentOps.push(
          `BT /F2 ${fontSize.toFixed(2)} Tf ${pr} ${pg} ${pb} rg ${(MARGIN_X + indentLeft).toFixed(
            2,
          )} ${baselineY.toFixed(2)} Td ${pdfLiteralString(prefix)} Tj ET`,
        );
      }
      let startX = MARGIN_X + indentLeft + prefixWidth;
      if (opts.align === "center") {
        const lineWidth = lineTokens.reduce((sum, tok) => sum + tok.width, 0);
        startX = MARGIN_X + indentLeft + Math.max(0, (availWidth - lineWidth) / 2);
      }
      drawWrappedLine(lineTokens, startX, baselineY, color);
      cursorY -= lineHeight;
      if (idx === 0 && !opts.keepNext) releaseKeep();
    });

    cursorY -= opts.spaceAfter ?? 5;
  };

  // Opt-in brand logo above the banner (other exports keep the text-only banner).
  if (options.drawLogo && options.branding?.logoBuffer) {
    const logo = preparePdfImage(options.branding.logoBuffer);
    if (logo) {
      const drawH = Math.min(34, logo.height * 0.75, (150 * logo.height) / logo.width);
      const drawW = (drawH * logo.width) / logo.height;
      const entry = { name: `Im${xObjects.size + 1}`, img: logo };
      xObjects.set("__brand-logo__", entry);
      currentOps.push(`q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${MARGIN_X.toFixed(2)} ${(cursorY - drawH).toFixed(2)} cm /${entry.name} Do Q`);
      cursorY -= drawH + 8;
    }
  }

  // Optional branding banner at top of Page 1
  if (options.branding && (options.branding.companyName || options.branding.tagline)) {
    const label = [options.branding.companyName, options.branding.tagline].filter(Boolean).join(" — ");
    emitStyledParagraph(label, {
      fontSize: T.label,
      style: "bold",
      color: STRUCT_TEXT,
      spaceAfter: coverSubtitle ? 3 : 8,
    });
    if (coverSubtitle) {
      emitStyledParagraph(coverSubtitle, {
        fontSize: T.minBodyText,
        style: "italic",
        color: MUTED,
        spaceAfter: 8,
      });
    }
  }

  const renderMarkdownBlocks = (mdText, nestedOpts = {}) => {
    const lines = String(mdText ?? "").replace(/\r\n/g, "\n").split("\n");
    let i = 0;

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
            renderMarkdownBlocks(archMd, nestedOpts);
            continue;
          }
        }

        const codeSize = T.code;
        const codeLineH = 12.4;
        const wrappedCode = [];
        const maxChars = Math.floor((CONTENT_WIDTH - 24 - (callout ? 20 : 0)) / (0.6 * codeSize));
        for (const rawCl of codeLines) {
          const cl = toWinAnsiString(rawCl);
          if (!cl.length) {
            wrappedCode.push("");
            continue;
          }
          wrappedCode.push(...wrapCodeLine(cl, maxChars));
        }

        cursorY -= 2;
        let idx = 0;
        while (idx < wrappedCode.length) {
          ensureSpace(Math.min(wrappedCode.length - idx, 3) * codeLineH + 16);
          const availLines = Math.max(1, Math.floor((cursorY - MARGIN_BOTTOM - 12) / codeLineH));
          const chunk = wrappedCode.slice(idx, idx + availLines);
          const boxH = chunk.length * codeLineH + 12;
          const boxX = MARGIN_X + (callout ? 12 : 0);
          const boxW = CONTENT_WIDTH - (callout ? 20 : 0);
          currentOps.push(
            `q ${rgbOp(CODE_BG)} rg ${boxX.toFixed(2)} ${(cursorY - boxH).toFixed(2)} ${boxW.toFixed(2)} ${boxH.toFixed(2)} re f Q`,
          );
          cursorY -= 6;
          for (const cl of chunk) {
            const baselineY = cursorY - codeSize;
            currentOps.push(
              `BT /F4 ${codeSize.toFixed(2)} Tf ${rgbOp(INK)} rg ${(boxX + 10).toFixed(2)} ${baselineY.toFixed(
                2,
              )} Td ${pdfLiteralString(cl)} Tj ET`,
            );
            cursorY -= codeLineH;
          }
          cursorY -= 8;
          idx += chunk.length;
          releaseKeep();
        }
        continue;
      }

      // Expandable <details> block: one callout box, the summary as its bold lead-in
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
        const outer = callout;
        if (!outer) beginCallout("info");
        emitStyledParagraph(`**${summaryText.replace(/\*+/g, "")}**`, { spaceAfter: 3 });
        renderMarkdownBlocks(innerLines.join("\n"), { callout: true });
        if (!outer) endCallout();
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
        const imgBuf =
          typeof options.resolveImageBuffer === "function" ? options.resolveImageBuffer(src) : null;
        let xObjEntry = xObjects.get(src);
        if (!xObjEntry && imgBuf) {
          const decoded = preparePdfImage(imgBuf);
          if (decoded) {
            xObjEntry = { name: `Im${xObjects.size + 1}`, img: decoded };
            xObjects.set(src, xObjEntry);
          }
        }
        const boxWidth = CONTENT_WIDTH - (callout ? 20 : 0);
        const capLines = caption ? wrapInlineMarkdown(caption, "italic", T.caption, boxWidth - 24).length : 0;
        const capHeight = capLines ? capLines * (T.caption * 1.4) + 8 : 0;
        let drawW = boxWidth;
        let drawH = 64;
        if (xObjEntry) {
          const scale = Math.min(boxWidth / xObjEntry.img.width, LAB_DOC_PAGE.imageMaxHeight / xObjEntry.img.height, 1);
          drawW = Math.max(80, xObjEntry.img.width * scale);
          drawH = Math.max(40, xObjEntry.img.height * scale);
        }
        ensureSpace(drawH + capHeight + 10);
        cursorY -= 4;
        const imgX = MARGIN_X + (callout ? 12 : 0) + (boxWidth - drawW) / 2;
        const imgBottomY = cursorY - drawH;
        if (xObjEntry) {
          currentOps.push(
            `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${imgX.toFixed(2)} ${imgBottomY.toFixed(2)} cm /${
              xObjEntry.name
            } Do Q`,
            `q ${rgbOp(BORDER)} RG 0.5 w ${imgX.toFixed(2)} ${imgBottomY.toFixed(2)} ${drawW.toFixed(2)} ${drawH.toFixed(
              2,
            )} re S Q`,
          );
        } else {
          // A picture that is not captured yet: a dashed frame that says so, so the page never shows a blank hole.
          currentOps.push(
            `q ${rgbOp(BAND)} rg ${rgbOp(BORDER)} RG 0.7 w [3 2] 0 d ${imgX.toFixed(2)} ${imgBottomY.toFixed(2)} ${drawW.toFixed(2)} ${drawH.toFixed(2)} re B Q`,
          );
          const label = `[Figure: ${alt || src}]`;
          const labelLines = wrapInlineMarkdown(label, "italic", T.minBodyText + 0.5, drawW - 24);
          let labelY = imgBottomY + drawH / 2 + (labelLines.length * 13) / 2 - 10;
          for (const lt of labelLines.slice(0, 3)) {
            const width = lt.reduce((sum, tok) => sum + tok.width, 0);
            drawWrappedLine(lt, imgX + (drawW - width) / 2, labelY, MUTED);
            labelY -= 13;
          }
        }
        cursorY = imgBottomY - 5;
        if (caption) {
          emitStyledParagraph(caption, {
            fontSize: T.caption,
            lineHeight: T.caption * 1.4,
            style: "italic",
            color: MUTED,
            align: "center",
            indentLeft: 12,
            padRight: 12,
            spaceAfter: 8,
          });
        }
        releaseKeep();
        i = capMatch ? next + 1 : i + 1;
        continue;
      }

      // ATX Heading
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (headingMatch) {
        const level = Math.min(4, headingMatch[1].length);
        const text = headingMatch[2];
        if (level === 1) {
          emitStyledParagraph(text, {
            fontSize: T.title,
            lineHeight: 23,
            style: "bold",
            color: NAVY,
            keepNext: true,
            spaceBefore: 8,
            spaceAfter: 5,
          });
          afterTitle = true;
        } else if (level === 2) {
          emitStyledParagraph(text, {
            fontSize: T.section,
            lineHeight: 18.5,
            style: "bold",
            color: STRUCT_TEXT,
            keepNext: true,
            spaceBefore: 14,
            spaceAfter: 5,
          });
        } else if (level === 3) {
          const step = splitStepHeading(text);
          emitStyledParagraph(step ? step.title : text, {
            fontSize: T.step,
            lineHeight: 16.5,
            style: "bold",
            color: INK,
            prefix: step ? `${step.word} ${step.number}.` : "",
            prefixColor: STRUCT_TEXT,
            keepNext: true,
            spaceBefore: 11,
            spaceAfter: 3,
          });
        } else {
          emitStyledParagraph(text, {
            fontSize: T.label,
            lineHeight: 15,
            style: "bold",
            color: INK,
            keepNext: true,
            spaceBefore: 8,
            spaceAfter: 3,
          });
        }
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:[-*_]\s*){3,}\s*$/.test(line)) {
        ensureSpace(14);
        cursorY -= 4;
        currentOps.push(
          `q ${rgbOp(BORDER)} RG 0.5 w ${MARGIN_X.toFixed(2)} ${cursorY.toFixed(2)} m ${(MARGIN_X + CONTENT_WIDTH).toFixed(
            2,
          )} ${cursorY.toFixed(2)} l S Q`,
        );
        cursorY -= 8;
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
        const cellFontSize = colCount >= 5 ? T.tableWide : T.table;
        const cellLineH = cellFontSize * 1.35;
        // Opt-in column weights for a table whose first column is the checkbox column (for example { 5: [5, 40, 14, 29, 12] });
        // every other table sizes its columns to its content.
        const weights = headers[0].trim() === "" ? options.tableColumnWeights?.[colCount] : null;
        const weightTotal = Array.isArray(weights) && weights.length === colCount ? weights.reduce((a, b) => a + b, 0) : 0;
        const colWidths =
          weightTotal > 0
            ? weights.map((w) => (w / weightTotal) * CONTENT_WIDTH)
            : contentColumnWidths(headers, rows, colCount, cellFontSize, CONTENT_WIDTH - (callout ? 20 : 0));
        const tableX = MARGIN_X + (callout ? 12 : 0);
        const colOffsets = colWidths.map((_w, idx) => colWidths.slice(0, idx).reduce((a, b) => a + b, 0));
        const tableW = colWidths.reduce((a, b) => a + b, 0);

        const layoutRow = (cells, isHeader) =>
          headers.map((_h, idx) =>
            wrapInlineMarkdown(cells[idx] ?? "", isHeader ? "bold" : "regular", cellFontSize, Math.max(40, colWidths[idx] - 10)),
          );
        const rowHeight = (cellLines) => Math.max(1, ...cellLines.map((cl) => cl.length)) * cellLineH + 8;

        const drawTableRow = (cells, isHeader, rowNumber = 0) => {
          const cellLines = layoutRow(cells, isHeader);
          const maxLines = Math.max(1, ...cellLines.map((cl) => cl.length));
          const maxLinesPerPage = Math.max(
            10,
            Math.floor((PAGE_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM - 14) / cellLineH),
          );

          for (let offset = 0; offset < maxLines; offset += maxLinesPerPage) {
            const sliceCount = Math.min(maxLinesPerPage, maxLines - offset);
            const rowH = sliceCount * cellLineH + 8;
            const pagesBefore = pages.length;
            ensureSpace(rowH + 4);
            // A table that continues on the next page repeats its header row.
            if (options.repeatTableHeader !== false && !isHeader && pages.length !== pagesBefore) drawTableRow(headers, true);
            const topY = cursorY;
            const bottomY = topY - rowH;

            if (isHeader) {
              currentOps.push(`q ${rgbOp(STRUCT_FILL)} rg ${tableX.toFixed(2)} ${bottomY.toFixed(2)} ${tableW.toFixed(2)} ${rowH.toFixed(2)} re f Q`);
            } else if (rowNumber % 2 === 1) {
              currentOps.push(`q ${rgbOp(BAND)} rg ${tableX.toFixed(2)} ${bottomY.toFixed(2)} ${tableW.toFixed(2)} ${rowH.toFixed(2)} re f Q`);
            }

            currentOps.push(
              `q ${rgbOp(BORDER)} RG 0.5 w ${tableX.toFixed(2)} ${bottomY.toFixed(2)} ${tableW.toFixed(2)} ${rowH.toFixed(2)} re S Q`,
            );

            for (let c = 0; c < colCount; c += 1) {
              const cellX = tableX + colOffsets[c];
              if (c > 0) {
                currentOps.push(
                  `q ${rgbOp(BORDER)} RG 0.5 w ${cellX.toFixed(2)} ${bottomY.toFixed(2)} m ${cellX.toFixed(2)} ${topY.toFixed(2)} l S Q`,
                );
              }
              if (options.drawCheckboxCells && !isHeader && String(cells[c] ?? "").trim() === "\u2610") {
                const boxX = cellX + (colWidths[c] - 10) / 2;
                currentOps.push(`q ${rgbOp(INK)} RG 1 w ${boxX.toFixed(2)} ${(topY - 17).toFixed(2)} 10 10 re S Q`);
                continue;
              }
              const linesInCell = cellLines[c].slice(offset, offset + sliceCount);
              linesInCell.forEach((lt, lIdx) => {
                const baselineY = topY - 4 - cellFontSize - lIdx * cellLineH;
                drawWrappedLine(lt, cellX + 5, baselineY, isHeader ? WHITE : INK);
              });
            }

            cursorY = bottomY;
          }
        };

        cursorY -= 3;
        // The header row and the first body row are never split from each other, and a short table stays on one page.
        const tableHeights = [rowHeight(layoutRow(headers, true)), ...rows.map((r) => rowHeight(layoutRow(r, false)))];
        const tableTotal = tableHeights.reduce((a, b) => a + b, 0);
        const shortTable = tableTotal <= (PAGE_HEIGHT - MARGIN_TOP - MARGIN_BOTTOM) * 0.45;
        ensureSpace(shortTable ? tableTotal + 6 : tableHeights[0] + (tableHeights[1] || 0) + 6);
        drawTableRow(headers, true);
        rows.forEach((r, rowIdx) => {
          drawTableRow(r, false, rowIdx);
          if (rowIdx === 0) releaseKeep();
        });
        releaseKeep();
        cursorY -= 8;
        continue;
      }

      // Blockquote: one callout box; a bold lead-in ("From the docs:") picks its color
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        const outer = callout;
        if (!outer) {
          const lead = quoteLines.find((ql) => ql.trim())?.trim().match(/^\*\*([^*]+?)\*\*/);
          beginCallout(calloutKindForLead(lead ? lead[1] : ""));
        }
        renderMarkdownBlocks(quoteLines.join("\n"), { callout: true });
        if (!outer) endCallout();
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
            const checked = taskMatch[1].toLowerCase() === "x";
            emitStyledParagraph(taskMatch[2], {
              fontSize: T.list,
              indentLeft: 6,
              prefix: checked ? "[x]" : "",
              checkbox: !checked,
              prefixColor: STRUCT_TEXT,
              spaceAfter: 3,
            });
          } else {
            emitStyledParagraph(itemText, {
              fontSize: T.list,
              indentLeft: 6,
              prefix: "\x95",
              spaceAfter: 3,
            });
          }
        }
        cursorY -= 3;
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        let stepNum = 1;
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
          emitStyledParagraph(itemText, {
            fontSize: T.list,
            indentLeft: 6,
            prefix: `${stepNum}.`,
            prefixColor: STRUCT_TEXT,
            spaceAfter: sub.items.length ? 2 : 4,
          });
          sub.items.forEach((text, subIndex) => {
            emitStyledParagraph(text, {
              fontSize: T.list - 0.3,
              indentLeft: 6 + 18,
              prefix: `${subStepLabel(subIndex)}.`,
              prefixColor: STRUCT_TEXT,
              spaceAfter: subIndex === sub.items.length - 1 && !sub.note ? 4 : 2,
            });
          });
          if (sub.note) {
            emitStyledParagraph(sub.note, {
              fontSize: T.minBodyText + 0.5,
              indentLeft: 6 + 18,
              style: "italic",
              spaceAfter: 4,
            });
          }
          stepNum += 1;
        }
        cursorY -= 3;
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
      if (afterTitle && italicOnly && !callout) {
        // The tagline under the document title reads as the subtitle line.
        emitStyledParagraph(paraText.slice(1, -1), { fontSize: T.subtitle, lineHeight: 16, color: MUTED, spaceAfter: 8 });
      } else if (boldOnly) {
        emitStyledParagraph(paraText, { fontSize: T.label, lineHeight: 15, keepNext: true, spaceBefore: 6, spaceAfter: 3 });
      } else {
        // An intro line ("After the last numbered step:"), a one-line italic note, or a lead-in to a table stays with what follows it.
        let nextAt = i;
        while (nextAt < lines.length && !lines[nextAt].trim()) nextAt += 1;
        const leadsTable =
          nextAt + 1 < lines.length &&
          lines[nextAt].includes("|") &&
          /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[nextAt + 1]);
        const introLine = /:\s*$/.test(paraText) || leadsTable || (italicOnly && keepChain.length > 0 && paraText.length < 160);
        emitStyledParagraph(paraText, { keepNext: introLine, spaceAfter: introLine ? 3 : 6 });
      }
      afterTitle = false;
    }
  };

  renderMarkdownBlocks(stripEmbeddedHtml(normalizeSubSteps(markdown)));
  if (currentOps.length || !pages.length) {
    pages.push(currentOps);
    pageAnnots.push(currentAnnots);
  }

  // Assemble PDF 1.4 objects
  // 1: Catalog, 2: Info, 3: Pages, 4..7: Fonts F1..F4
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length; // 1-based PDF object id
  };

  addObject(""); // placeholder 1: Catalog
  addObject(""); // placeholder 2: Info
  addObject(""); // placeholder 3: Pages
  const f1Id = addObject(`<< /Type /Font /Subtype /Type1 /BaseFont /${useSerifFont ? "Times-Roman" : "Helvetica"} /Encoding /WinAnsiEncoding >>`);
  const f2Id = addObject(`<< /Type /Font /Subtype /Type1 /BaseFont /${useSerifFont ? "Times-Bold" : "Helvetica-Bold"} /Encoding /WinAnsiEncoding >>`);
  const f3Id = addObject(`<< /Type /Font /Subtype /Type1 /BaseFont /${useSerifFont ? "Times-Italic" : "Helvetica-Oblique"} /Encoding /WinAnsiEncoding >>`);
  const f4Id = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");

  const xObjIds = [];
  for (const { name, img } of xObjects.values()) {
    const dict = `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace ${img.colorSpace} /BitsPerComponent ${img.bitsPerComponent} /Filter ${img.filter} /Length ${img.streamData.length} >>`;
    const id = addObject({ dict, stream: img.streamData });
    xObjIds.push(`/${name} ${id} 0 R`);
  }

  const xObjectDict = xObjIds.length ? ` /XObject << ${xObjIds.join(" ")} >>` : "";
  const resourcesDict = `<< /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >>${xObjectDict} >>`;

  const pageIds = [];
  const headerFull = docTitle.length > 110 ? `${docTitle.slice(0, 107)}...` : docTitle;
  let headerLabel = headerFull;
  while (headerLabel.length > 4 && measureTextPt(headerLabel, T.runningText, "F1") > CONTENT_WIDTH) {
    headerLabel = `${headerLabel.slice(0, -4)}...`;
  }

  pages.forEach((ops, idx) => {
    const pageNum = idx + 1;
    const footerLeft =
      typeof options.footerLabel === "string" && options.footerLabel
        ? options.footerLabel
        : [options.branding?.companyName, footerText || LAB_DOC_FOOTER_NOTE].filter(Boolean).join("  |  ");
    const footerMaxWidth = CONTENT_WIDTH - 70;
    let footerLabel = footerLeft.replace(/[.\s]+$/, "");
    while (footerLabel.length > 4 && measureTextPt(footerLabel, T.runningText, "F1") > footerMaxWidth) {
      footerLabel = `${footerLabel.slice(0, -4)}...`;
    }
    const footerLine = `${footerLabel}. Page ${pageNum}`;
    const headerX = PAGE_WIDTH - MARGIN_X - measureTextPt(headerLabel, T.runningText, "F1");
    const footerX = (PAGE_WIDTH - measureTextPt(footerLine, T.runningText, "F1")) / 2;
    const hfOps = [
      // Running header: the lab title, small, right aligned, on every page
      `BT /F1 ${T.runningText} Tf ${rgbOp(MUTED)} rg ${headerX.toFixed(2)} ${(PAGE_HEIGHT - LAB_DOC_PAGE.headerY).toFixed(2)} Td ${pdfLiteralString(headerLabel)} Tj ET`,
      // Footer: centered "<note>. Page N"
      `BT /F1 ${T.runningText} Tf ${rgbOp(MUTED)} rg ${footerX.toFixed(2)} ${LAB_DOC_PAGE.footerY} Td ${pdfLiteralString(footerLine)} Tj ET`,
    ];

    const streamText = [...hfOps, ...ops].join("\n") + "\n";
    const streamBytes = Buffer.from(streamText, "latin1");
    const compressed = deflateSync(streamBytes, { level: 6 });
    const contentId = addObject({
      dict: `<< /Filter /FlateDecode /Length ${compressed.length} >>`,
      stream: compressed,
    });
    const annotsForPage = pageAnnots[idx] || [];
    const annotIds = annotsForPage.map((annot) =>
      addObject(
        `<< /Type /Annot /Subtype /Link /Rect [${annot.x1.toFixed(2)} ${annot.y1.toFixed(2)} ${annot.x2.toFixed(
          2,
        )} ${annot.y2.toFixed(2)}] /Border [0 0 0] /A << /Type /Action /S /URI /URI ${pdfLiteralString(annot.uri)} >> >>`,
      ),
    );
    const annotsEntry = annotIds.length ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(" ")}]` : "";
    const pageId = addObject(
      `<< /Type /Page /Parent 3 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources ${resourcesDict} /Contents ${contentId} 0 R${annotsEntry} >>`,
    );
    pageIds.push(pageId);
  });

  objects[0] = "<< /Type /Catalog /Pages 3 0 R >>";
  objects[1] = `<< /Title ${pdfLiteralString(docTitle)} /Creator ${pdfLiteralString(
    options.branding?.companyName || PRODUCT_NAME,
  )} /Producer ${pdfLiteralString(`${PRODUCT_NAME} PDF builder`)} >>`;
  objects[2] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;

  // Serialize binary PDF with exact byte offsets
  const chunks = [];
  let byteOffset = 0;
  const pushBuf = (b) => {
    const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1");
    chunks.push(buf);
    byteOffset += buf.length;
  };

  pushBuf(Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1"));
  const offsets = [0]; // index 0 is free object 0

  objects.forEach((obj, i) => {
    const id = i + 1;
    offsets.push(byteOffset);
    pushBuf(`${id} 0 obj\n`);
    if (typeof obj === "string") {
      pushBuf(`${obj}\nendobj\n`);
    } else {
      pushBuf(`${obj.dict}\nstream\n`);
      pushBuf(obj.stream);
      pushBuf("\nendstream\nendobj\n");
    }
  });

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= objects.length; id += 1) {
    xrefLines.push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  pushBuf(xrefLines.join(""));
  pushBuf(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 2 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return Buffer.concat(chunks);
}

export const buildPdfFromLabMarkdown = renderMarkdownToPdfBuffer;

