/**
 * Pure-Node, zero-dependency OOXML (.pptx) PresentationML builder for
 * generated labs and standalone per-topic slide decks.
 *
 * Produces a spec-compliant PKZIP PresentationML archive with widescreen 16:9
 * slides (12192000 x 6858000 EMUs), ECMA-376 Speaker Notes (`notesMaster1.xml`
 * and `notesSlideN.xml`) for PowerPoint Presenter View, theme accents honoring
 * lab branding, paginated click-by-click walkthrough slides, embedded PNG/JPEG
 * screenshots, DrawingML tables, copy-ready prompt/code cards, Check Your Work
 * & Troubleshooting cards, non-spoiler Knowledge Check quiz slides with answer
 * keys in speaker notes, and clickable external Microsoft Learn hyperlinks.
 *
 * Strictly uses Node built-in modules and local lab-builder helpers only.
 */

import { buildZipBuffer, inspectImageDimensions, stripIllegalXmlChars } from "./docx-builder.js";
import {
  ARCHITECTURE_FENCE_LANG,
  renderArchitectureDocumentMarkdown,
} from "./architecture-overview.js";
import { splitGeneratedLabModules } from "./module-samples.js";
import { resolveTopicTrainingDigest } from "./topic-training.js";
import { getBrandFont, getBrandInfoModel } from "./brand-theme.js";
import { stripEmbeddedHtml } from "./html-fragments.js";
import { learnerGuideMarkdown } from "./learner-guide.js";
import { PRODUCT_NAME } from "../product-name.js";
import { normalizeSubSteps, subStepLabel, takeSubSteps } from "./sub-steps.js";
import { fitHeading, fitSingleLine, linesHeightEmu, paragraphsHeightEmu, wrapText } from "./pptx-text-fit.js";
import { fillForWhiteText, readableOn } from "./color-contrast.js";
import { moduleReadingHarness } from "./harness-parts.js";
import { appendLabSources, appendLabTopicSlides } from "./lab-deck-slides.js";
import { appendLabClosing, appendLabOpening } from "./lab-deck-lab.js";

const SLIDE_CX = 12192000; // 13.333 in * 914400 EMU/in (16:9 widescreen)
const SLIDE_CY = 6858000;  // 7.500 in * 914400 EMU/in
const NOTES_CX = 6858000;
const NOTES_CY = 9144000;
const SLIDE_THEME_NAME = "Copilot Studio Lab Theme";
const NOTES_THEME_NAME = "Copilot Studio Lab Notes Theme";

// Heading/body typefaces are module-level because dozens of slide builders reference them.
// Deck assembly is fully synchronous, and every deck resets them in its constructor,
// so a brand font never leaks from one render into the next.
const DEFAULT_FONT_HEADING = "Segoe UI Semibold";
const DEFAULT_FONT_BODY = "Segoe UI";
let FONT_HEADING = DEFAULT_FONT_HEADING;
let FONT_BODY = DEFAULT_FONT_BODY;
const FONT_CODE = "Consolas";

// The header of an ordinary lab slide (EMU), laid out from one budget so its parts never touch: the kicker and the
// badge share the band above the title, the title is anchored to the top of its box and grows only downward, and the
// divider sits below the title. Body content starts at 1220000 or lower. A one-line title keeps its look (21 pt, divider
// at 1060000); a longer one steps down to two lines at 20 or 18 pt and pushes the divider down, and past that it is shortened.
const HEADER_KICKER_Y = 205740;
const HEADER_KICKER_H = 220000;
const HEADER_BADGE_Y = 192000;
const HEADER_BADGE_H = 270000;
const HEADER_TITLE_Y = 468000;
const HEADER_TITLE_LIMIT = 1130000;
const HEADER_DIVIDER_Y = 1060000;
const HEADER_DIVIDER_GAP = 40000;
const HEADER_TITLE_STEPS = [
  { sizePt: 21, spacingPct: 118000, maxLines: 1 },
  { sizePt: 20, spacingPct: 95000, maxLines: 2 },
  { sizePt: 18, spacingPct: 95000, maxLines: 2 },
];
// A logo on a title slide sits at the top right; lines beside it stay one line and clear of it.
const HERO_LOGO_CLEAR = 1850000;


/**
 * Fit the text stack of a topic title slide (lab line, badge line, topic title, subtitle, summary) into its panel.
 * The lab and badge lines stay on one line, clear of the logo. If the stack is too tall the topic title steps down
 * from 26 pt first, then the summary is trimmed, and only then is the title shortened (the full text goes to the notes).
 */
function fitHeroPanel({ labLine, badgeLine, title, subtitle, summary, widthEmu, heightEmu, logoClearEmu }) {
  const lab = fitSingleLine({ text: labLine, fontName: FONT_HEADING, widthEmu: widthEmu - logoClearEmu, sizes: [12, 11, 10] });
  const badge = fitSingleLine({ text: badgeLine, fontName: FONT_HEADING, widthEmu: widthEmu - logoClearEmu, sizes: [14, 13, 12] });
  const summaryText = (chars) => (summary && chars ? stripMarkdownFormatting(truncateText(summary, chars)) : "");
  const stackHeight = (titleFit, chars) =>
    paragraphsHeightEmu(
      [
        { text: lab.text, sizePt: lab.sizePt, fontName: FONT_HEADING, bold: true },
        { text: badge.text, sizePt: badge.sizePt, fontName: FONT_HEADING, bold: true },
        { text: titleFit.text, sizePt: titleFit.sizePt, fontName: FONT_HEADING, bold: true, spaceAfterPt: 8 },
        ...(subtitle ? [{ text: subtitle, sizePt: 13, fontName: FONT_BODY, spaceAfterPt: 6 }] : []),
        ...(summaryText(chars) ? [{ text: summaryText(chars), sizePt: 14, fontName: FONT_BODY }] : []),
      ],
      widthEmu,
    );
  const titleAt = (sizePt) => fitHeading({ text: title, fontName: FONT_HEADING, widthEmu, maxHeightEmu: Infinity, steps: [{ sizePt, spacingPct: 118000 }] });
  const notes = [];
  if (lab.shortened) notes.push(`FULL LAB TITLE: ${lab.fullText}`);
  const result = (titleFit, summaryChars) => {
    if (titleFit.shortened) notes.unshift(`FULL TITLE: ${titleFit.fullText}`);
    return { lab, badge, title: titleFit, summaryChars: summaryText(summaryChars) ? summaryChars : 0, notes };
  };
  for (const chars of [300, 220, 150, 100, 0]) {
    for (const sizePt of [34, 32, 30, 28, 26, 24, 22]) {
      const fit = titleAt(sizePt);
      if (stackHeight(fit, chars) <= heightEmu) return result(fit, chars);
    }
  }
  const fixedHeight = paragraphsHeightEmu(
    [
      { text: lab.text, sizePt: lab.sizePt, fontName: FONT_HEADING, bold: true },
      { text: badge.text, sizePt: badge.sizePt, fontName: FONT_HEADING, bold: true },
      ...(subtitle ? [{ text: subtitle, sizePt: 13, fontName: FONT_BODY, spaceAfterPt: 6 }] : []),
    ],
    widthEmu,
  );
  const room = heightEmu - fixedHeight - 8 * 12700;
  const shortened = fitHeading({ text: title, fontName: FONT_HEADING, widthEmu, maxHeightEmu: Math.max(room, linesHeightEmu(1, 22, FONT_HEADING, 118000)), steps: [{ sizePt: 22, spacingPct: 118000 }] });
  return result(shortened, 0);
}

const COLORS = Object.freeze({
  canvasBg: "F8FAFC",
  cardBg: "FFFFFF",
  subtleBg: "F1F5F9",
  codeBg: "0F172A",
  codeBorder: "334155",
  codeText: "F8FAFC",
  ink: "0F172A",
  body: "1E293B",
  muted: "475569",
  border: "CBD5E1",
  borderLight: "E2E8F0",
  white: "FFFFFF",
  successAccent: "15803D",
  successBg: "F0FDF4",
  successBorder: "86EFAC",
  warnAccent: "B45309",
  warnBg: "FFFBEB",
  warnBorder: "FCD34D",
  quizAccent: "6D28D9",
  quizBg: "FAF5FF",
  quizBorder: "D8B4FE",
});

function sanitizeXmlChars(value) {
  return stripIllegalXmlChars(value);
}

function xmlEscape(value) {
  return sanitizeXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeHexColor(input, fallback = "0F6CBD") {
  const cleaned = String(input || "")
    .trim()
    .replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split("")
      .map((ch) => ch + ch)
      .join("")
      .toUpperCase();
  }
  return fallback;
}

function blendHex(hexA, hexB, weightB = 0.5) {
  const a = normalizeHexColor(hexA);
  const b = normalizeHexColor(hexB);
  const w = Math.max(0, Math.min(1, Number(weightB) || 0));
  const ch = (offset) => {
    const va = Number.parseInt(a.slice(offset, offset + 2), 16);
    const vb = Number.parseInt(b.slice(offset, offset + 2), 16);
    return Math.round(va * (1 - w) + vb * w)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  };
  return `${ch(0)}${ch(2)}${ch(4)}`;
}

function stripMarkdownFormatting(text) {
  return sanitizeXmlChars(text)
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/(^|[^_])_([^_\n]+)_/g, "$1$2")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Fixes the stray punctuation that synthesized sentences carry: ".," between sentences, ":." at the end, and a doubled period. */
function tidySentence(text) {
  return String(text || "")
    .replace(/\.,(?=\S)/g, ". ")
    .replace(/:\.(\s|$)/g, ".$1")
    .replace(/(?<!\.)\.\.(?!\.)/g, ".");
}

function truncateText(text, maxChars = 220) {
  const clean = sanitizeXmlChars(text).replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  let cut = Math.max(16, maxChars - 1);
  // Never slice inside a Markdown `[label](url)` link — either include the complete
  // link when we are already inside it, or trim cleanly before it.
  const linkRe = /\[(?:\\.|[^\]])*\]\([^)\s]+\)/g;
  let m;
  while ((m = linkRe.exec(clean)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (cut > start && cut < end) {
      cut = end <= maxChars + 260 ? end : start;
      break;
    }
  }
  if (cut >= clean.length) return clean;
  const sliced = clean.slice(0, cut);
  if (sliced.endsWith(")")) return `${sliced}...`;
  const wordBoundary = sliced.lastIndexOf(" ");
  const trimmed = wordBoundary >= Math.floor(maxChars * 0.6) ? sliced.slice(0, wordBoundary) : sliced;
  return `${trimmed.replace(/[,:;.\-\s]+$/, "")}...`;
}

// ── Readable type scale and measured fit for topic and lab slides ─────────────
//
// Body text on a content slide is never set below 12 pt, and it grows toward 18 pt when the card has room, so a card with
// two bullets reads from the back of a room and a card with eight steps still fits. Text is measured with the same width
// table the titles use (pptx-text-fit.js). A card that cannot hold its text at 12 pt is a layout bug, not something to
// shrink: the slide builders split the content across slides with `packByFit` before they draw it.

/** Body sizes a card may use, largest first. */
const BODY_LADDER = [20, 18, 17, 16, 15, 14, 13, 12];
const BODY_FLOOR = 12;
const EMU_PER_PT = 12700;
const FIT_MAX_PT = 22;
const CARD_INSETS = Object.freeze({ l: 205740, t: 160020, r: 205740, b: 160020 });
const BULLET_INDENT_EMU = 251460;

function paragraphPlainText(p) {
  if (Array.isArray(p.runs) && p.runs.length) return p.runs.map((r) => r.text || "").join("");
  if (p.markdown !== undefined) return `${p.prefix || ""}${parseInlineTokens(p.markdown).map((t) => t.text).join("")}`;
  return p.text || "";
}

/** The size a paragraph is drawn at: its own, else the largest of its runs, else the 13 pt the renderer defaults to. */
function paragraphSizePt(p) {
  return Number(p.sizePt) || Math.max(0, ...(p.runs || []).map((r) => Number(r.sizePt) || 0)) || 13;
}

function paragraphIsHeading(p) {
  return Boolean(p.bold) || (Boolean(p.font) && p.font === FONT_HEADING && FONT_HEADING !== FONT_BODY);
}

/** The share (0 to 1) of a paragraph's characters that are drawn bold, so a line with a few bold words is not measured as all bold. */
function paragraphBoldRatio(p) {
  if (paragraphIsHeading(p)) return 1;
  if (Array.isArray(p.runs) && p.runs.length) {
    const total = p.runs.reduce((sum, r) => sum + (r.text || "").length, 0) || 1;
    return p.runs.filter((r) => r.bold || (r.font && r.font === FONT_HEADING && FONT_HEADING !== FONT_BODY)).reduce((sum, r) => sum + (r.text || "").length, 0) / total;
  }
  if (p.markdown !== undefined) {
    const tokens = parseInlineTokens(p.markdown);
    const prefix = (p.prefix || "").length;
    const total = prefix + tokens.reduce((sum, t) => sum + t.text.length, 0) || 1;
    return (prefix + tokens.filter((t) => t.type === "bold" || t.type === "code").reduce((sum, t) => sum + t.text.length, 0)) / total;
  }
  return 0;
}

/** The face most of a paragraph is drawn in: its own, else the code face when most of its text is inline code, else the body face. */
function paragraphFontName(p) {
  if (p.font) return p.font;
  if (p.markdown !== undefined) {
    const tokens = parseInlineTokens(p.markdown);
    const total = tokens.reduce((sum, t) => sum + t.text.length, 0) || 1;
    if (tokens.filter((t) => t.type === "code").reduce((sum, t) => sum + t.text.length, 0) / total > 0.5) return FONT_CODE;
  }
  return FONT_BODY;
}

/** Height in EMU of one paragraph in a box `widthEmu` wide (insets already taken off). */
function measureParagraphEmu(p, widthEmu) {
  const text = paragraphPlainText(p);
  const font = paragraphFontName(p);
  const sizePt = paragraphSizePt(p);
  const indent = p.bulletChar ? BULLET_INDENT_EMU : p.marginLeftEmu ? p.marginLeftEmu + (p.hangEmu ?? 205740) : 0;
  const lines = text ? wrapText(text, Math.max(widthEmu - indent, 200000), sizePt, font, { bold: paragraphBoldRatio(p) }).length : 1;
  return linesHeightEmu(lines, sizePt, font, p.lineSpacingPct || 118000) + Math.round(((p.spaceAfterPt ?? 4) + (p.spaceBeforePt || 0)) * EMU_PER_PT);
}

/** Height in EMU of a stack of paragraphs; the last paragraph's space-after is not counted, since nothing follows it. */
function measureStackEmu(paragraphs, widthEmu) {
  let total = 0;
  for (const p of paragraphs) total += measureParagraphEmu(p, widthEmu);
  const last = paragraphs[paragraphs.length - 1];
  return total - (last ? Math.round((last.spaceAfterPt ?? 4) * EMU_PER_PT) : 0);
}

/** The size most of the stack's text is set in: the size with the most characters among the non-heading paragraphs. */
function referenceSizePt(paragraphs) {
  const weight = new Map();
  for (const p of paragraphs) {
    if (paragraphIsHeading(p) && paragraphs.length > 1) continue;
    const size = paragraphSizePt(p);
    weight.set(size, (weight.get(size) || 0) + Math.max(1, paragraphPlainText(p).length));
  }
  if (!weight.size) return paragraphSizePt(paragraphs[0] || {});
  return [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** The same paragraphs with every size (and every run's own size) scaled so the reference text is `targetPt`, never under a paragraph's own floor. */
function scaleParagraphs(paragraphs, targetPt) {
  const ref = referenceSizePt(paragraphs);
  const factor = targetPt / ref;
  return paragraphs.map((p) => {
    const floor = p.minPt ?? BODY_FLOOR;
    // A card's heading stays a step above its body text.
    if (p.isHeading) return { ...p, sizePt: Math.max(Math.max(floor, 14), Math.min(FIT_MAX_PT, targetPt + 3)) };
    const scale = (size) => Math.max(floor, Math.min(FIT_MAX_PT, Math.round(size * factor * 2) / 2));
    const scaled = { ...p, sizePt: scale(paragraphSizePt(p)) };
    if (Array.isArray(p.runs)) scaled.runs = p.runs.map((r) => (r.sizePt ? { ...r, sizePt: scale(r.sizePt) } : r));
    return scaled;
  });
}

/**
 * Choose the largest body size (down to the 12 pt floor) at which the paragraphs fit `heightEmu`. `fits` is false only
 * when even the floor overflows; the floor-size paragraphs are returned in that case so the caller can split the content.
 */
function fitParagraphStack(paragraphs, { widthEmu, heightEmu, maxBodyPt = 18 }) {
  const ladder = BODY_LADDER.filter((t) => t <= maxBodyPt);
  let scaled = paragraphs;
  let needed = Infinity;
  for (const target of ladder.length ? ladder : [BODY_FLOOR]) {
    scaled = scaleParagraphs(paragraphs, target);
    needed = measureStackEmu(scaled, widthEmu);
    if (needed <= heightEmu) return { paragraphs: scaled, fits: true, needed, bodyPt: target };
  }
  return { paragraphs: scaled, fits: false, needed, bodyPt: BODY_FLOOR };
}

/**
 * Split `items` across slides by what each slide really holds. `toParagraphs(item)` gives an item's paragraphs; items
 * are packed greedily while the stack still fits `heightEmu` at `comfortPt`, then the split is evened out so the last
 * slide is not a stub. A single item too tall for a slide still gets a slide of its own.
 */
function packByFit(items, toParagraphs, { widthEmu, heightEmu, comfortPt = 15, maxPerChunk = Infinity }) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [];
  const heightOf = (chunk) => measureStackEmu(scaleParagraphs(chunk.flatMap(toParagraphs), comfortPt), widthEmu);
  const greedy = () => {
    const chunks = [];
    let chunk = [];
    for (const item of list) {
      if (chunk.length && (chunk.length >= maxPerChunk || heightOf([...chunk, item]) > heightEmu)) {
        chunks.push(chunk);
        chunk = [];
      }
      chunk.push(item);
    }
    if (chunk.length) chunks.push(chunk);
    return chunks;
  };
  const first = greedy();
  if (first.length < 2) return first;
  // Even out: the same number of slides, each filled toward an equal share of the text.
  const total = list.reduce((sum, item) => sum + heightOf([item]), 0);
  const share = total / first.length;
  const balanced = [];
  let chunk = [];
  let used = 0;
  list.forEach((item, index) => {
    const own = heightOf([item]);
    const remainingSlides = first.length - balanced.length;
    const mustSplit = chunk.length && (chunk.length >= maxPerChunk || heightOf([...chunk, item]) > heightEmu);
    const overShare = chunk.length && used + own / 2 > share && remainingSlides > 1 && list.length - index >= remainingSlides - 1;
    if (mustSplit || overShare) {
      balanced.push(chunk);
      chunk = [];
      used = 0;
    }
    chunk.push(item);
    used += own;
  });
  if (chunk.length) balanced.push(chunk);
  return balanced.length <= first.length ? balanced : first;
}

const TABLE_SIZES = [15, 14, 13, 12];
const TABLE_LINE_PCT = 110000;
const TABLE_CELL_MARGIN = Object.freeze({ l: 114300, r: 114300, t: 68580, b: 68580 });
const TABLE_MIN_ROW_EMU = 411480;

/**
 * Column widths, row heights, and the type size of a table, from the text in it: the largest size from 15 down to the
 * 12 pt floor at which every row, wrapped at its column's width, fits `maxCy`. `total` is the height the rows add up to.
 */
function tableLayout({ headers, rows, cx, maxCy = 4700000, cellMaxChars = 260, colRatios = null, sizes = TABLE_SIZES, minRowEmu = TABLE_MIN_ROW_EMU }) {
  const colCount = Math.max(1, headers?.length || 0, ...(rows || []).map((r) => r.length));
  const totalCx = Math.round(cx);
  let colWidths;
  if (Array.isArray(colRatios) && colRatios.length === colCount) {
    const ratioSum = colRatios.reduce((acc, n) => acc + (Number(n) || 0), 0) || 1;
    colWidths = colRatios.map((r) => Math.max(457200, Math.floor((totalCx * Number(r)) / ratioSum)));
    const usedExcludingLast = colWidths.slice(0, -1).reduce((a, b) => a + b, 0);
    colWidths[colCount - 1] = Math.max(457200, totalCx - usedExcludingLast);
  } else {
    const evenWidth = Math.floor(totalCx / colCount);
    colWidths = Array.from({ length: colCount }, (_v, idx) => (idx === colCount - 1 ? totalCx - evenWidth * (colCount - 1) : evenWidth));
  }
  const allRows = [headers || [], ...(rows || [])];
  const heightsAt = (sizePt) =>
    allRows.map((cells, r) => {
      let tallest = 0;
      for (let c = 0; c < colCount; c += 1) {
        const text = stripMarkdownFormatting(truncateText(cells[c] ?? "", cellMaxChars));
        const lines = wrapText(text, colWidths[c] - TABLE_CELL_MARGIN.l - TABLE_CELL_MARGIN.r, sizePt, FONT_BODY, { bold: r === 0 }).length;
        tallest = Math.max(tallest, linesHeightEmu(lines, sizePt, FONT_BODY, TABLE_LINE_PCT));
      }
      return Math.max(minRowEmu, tallest + TABLE_CELL_MARGIN.t + TABLE_CELL_MARGIN.b);
    });
  let sizePt = sizes[sizes.length - 1];
  let heights = heightsAt(sizePt);
  for (const candidate of sizes) {
    const h = heightsAt(candidate);
    if (h.reduce((a, b) => a + b, 0) <= maxCy) {
      sizePt = candidate;
      heights = h;
      break;
    }
  }
  return { colCount, colWidths, allRows, heights, sizePt, total: heights.reduce((a, b) => a + b, 0), fits: heights.reduce((a, b) => a + b, 0) <= maxCy };
}

/** Split table rows across slides so each slide's table fits `maxCy` at 13 pt or larger. */
function packTableRows(headers, rows, options) {
  const list = Array.isArray(rows) ? rows : [];
  const chunks = [];
  let chunk = [];
  for (const row of list) {
    if (chunk.length && !tableLayout({ headers, rows: [...chunk, row], ...options, sizes: [13] }).fits) {
      chunks.push(chunk);
      chunk = [];
    }
    chunk.push(row);
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

/** The slide paragraphs for one numbered step: the step, its lettered sub-steps indented under it, and its note. */
function stepParagraphs(step, { numberText, primaryHex, sizePt, leadChars, subChars, spaceAfterPt }) {
  const subs = step.subSteps || [];
  const out = [
    {
      prefix: numberText,
      prefixColorHex: primaryHex,
      markdown: truncateText(step.text, leadChars),
      sizePt,
      spaceAfterPt: subs.length ? 3 : spaceAfterPt,
    },
  ];
  subs.forEach((sub, index) => {
    const last = index === subs.length - 1 && !step.note;
    out.push({
      prefix: `${subStepLabel(index)}. `,
      prefixColorHex: primaryHex,
      markdown: truncateText(sub, subChars),
      sizePt: Math.max(10, sizePt - 1),
      marginLeftEmu: 320040,
      spaceAfterPt: last ? spaceAfterPt : 2,
    });
  });
  if (step.note) {
    out.push({
      markdown: step.note,
      italic: true,
      sizePt: Math.max(9.5, sizePt - 1.5),
      marginLeftEmu: 525780,
      hangEmu: 0,
      spaceAfterPt,
    });
  }
  return out;
}

function expandArchitectureBlocks(markdown) {
  const fenceRe = new RegExp(
    "```" + ARCHITECTURE_FENCE_LANG + "\\s*\\r?\\n([\\s\\S]*?)\\r?\\n```",
    "g"
  );
  return String(markdown || "").replace(fenceRe, (_whole, rawJson) => {
    try {
      const model = JSON.parse(rawJson);
      return renderArchitectureDocumentMarkdown(model);
    } catch {
      return "";
    }
  });
}

function isExternalHttpUrl(url) {
  return /^https?:\/\/\S+$/i.test(String(url || "").trim());
}

/**
 * Tokenize inline Markdown (`**bold**`, `*italic*`, `_italic_`, `` `code` ``,
 * `[label](url)`) so slide text runs preserve emphasis, inline UI paths, and
 * clickable external links.
 */
function parseInlineTokens(text) {
  const tokens = [];
  const src = sanitizeXmlChars(text);
  const pattern =
    /(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*|_([^_\n]+)_)/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(src)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: src.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined && match[3] !== undefined) {
      tokens.push({
        type: "link",
        text: stripMarkdownFormatting(match[2]) || match[3],
        url: match[3].trim(),
      });
    } else if (match[4] !== undefined) {
      tokens.push({ type: "code", text: match[4] });
    } else if (match[5] !== undefined || match[6] !== undefined) {
      tokens.push({ type: "bold", text: match[5] ?? match[6] });
    } else if (match[7] !== undefined || match[8] !== undefined) {
      tokens.push({ type: "italic", text: match[7] ?? match[8] });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < src.length) {
    tokens.push({ type: "text", text: src.slice(lastIndex) });
  }
  return tokens.length ? tokens : [{ type: "text", text: src }];
}

function extractMarkdownLinks(text) {
  const found = [];
  const src = sanitizeXmlChars(text);
  const re = /(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    const label = stripMarkdownFormatting(m[1]).trim();
    const url = m[2].trim();
    if (url) {
      found.push({ title: label || url, url });
    }
  }
  return found;
}

function dedupeLinks(links) {
  const seen = new Set();
  const out = [];
  for (const item of links || []) {
    if (!item || !isExternalHttpUrl(item.url)) continue;
    const key = item.url.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      title: stripMarkdownFormatting(item.title || item.url) || item.url,
      url: item.url.trim(),
      category: item.category || (key.includes("learn.microsoft.com") ? "Microsoft Learn" : "Reference"),
    });
  }
  return out;
}

function splitTableCells(line) {
  return String(line || "")
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(String(line || ""));
}

/** The labeled lines of a "How this differs on ..." block: `**Label.** text` pairs, their bullets, and the Learn sources with the date they were checked. */
function parseHarnessDiff(block, heading) {
  const items = [];
  const sources = [];
  let checkedOn = "";
  let current = null;
  let inSources = false;
  for (const raw of String(block || "").split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    const label = t.match(/^\*\*([^*]+?)\*\*\s*(.*)$/);
    if (label) {
      const name = label[1].replace(/[.:]+$/, "").trim();
      const dated = name.match(/^Sources\s*\(checked\s+(\d{4}-\d{2}-\d{2})\)/i);
      if (dated) {
        checkedOn = dated[1];
        inSources = true;
        current = null;
        continue;
      }
      inSources = false;
      current = { label: name, text: label[2].trim(), bullets: [] };
      items.push(current);
      continue;
    }
    const bullet = t.match(/^[-*+]\s+(.+)$/);
    if (bullet) {
      if (inSources) sources.push(...extractMarkdownLinks(bullet[1]));
      else if (current) current.bullets.push(bullet[1].trim());
      continue;
    }
    if (current) current.text = `${current.text} ${t}`.trim();
  }
  return { heading: stripMarkdownFormatting(heading || ""), items, sources, checkedOn };
}

/**
 * Parse a standalone topic module Markdown (as generated by `composer.js` /
 * `splitGeneratedLabModules`) into structured pedagogical sections for rich
 * multi-slide presentation rendering.
 */
export function parseTopicMarkdownStructure(markdown, hints = {}) {
  const expanded = expandArchitectureBlocks(stripEmbeddedHtml(normalizeSubSteps(markdown)));
  const lines = expanded.replace(/\r\n/g, "\n").split("\n");

  const meta = {
    labTitle: hints.labTitle || "",
    stepLabel: hints.stepLabel || "",
    moduleText: "",
    topicTitle: hints.topicTitle || "",
    levelText: hints.levelText || "",
    estimatedTime: hints.estimatedTime || "",
    products: hints.products || "",
    agentName: hints.agentName || "",
  };

  let headingConsumed = false;
  let idx = 0;

  while (idx < lines.length && !lines[idx].trim()) idx += 1;
  if (idx < lines.length) {
    const hMatch = lines[idx].match(/^#{1,3}\s+(.+?)\s*$/);
    if (hMatch) {
      headingConsumed = true;
      const rawHeading = stripMarkdownFormatting(hMatch[1]);
      const stepMatch = rawHeading.match(
        /^(?:Prerequisite\s+)?(Step\s+\d+|Recap\s+\d+)\s*(?:-|–|—|:)\s*(.+)$/i
      );
      if (stepMatch) {
        if (!meta.stepLabel) meta.stepLabel = stepMatch[1].replace(/\s+/g, " ").trim();
        if (!meta.topicTitle) meta.topicTitle = stepMatch[2].trim();
      } else if (!meta.topicTitle) {
        meta.topicTitle = rawHeading;
      }
      idx += 1;
    }
  }

  // Parse optional `*Part of lab: <Lab Title>*` line emitted by `splitGeneratedLabModules`
  while (idx < lines.length && !lines[idx].trim()) idx += 1;
  if (idx < lines.length) {
    const partOfLabMatch = lines[idx].trim().match(/^\*Part of lab:\s*(.+?)\*$/i);
    if (partOfLabMatch) {
      if (!meta.labTitle) meta.labTitle = stripMarkdownFormatting(partOfLabMatch[1]);
      idx += 1;
    }
  }

  // Parse optional top metadata table (`| **LAB** | ... |`, optionally preceded by `| Field | Details |`)
  let tableSharepointSite = "";
  while (idx < lines.length && !lines[idx].trim()) idx += 1;
  if (
    idx + 1 < lines.length &&
    lines[idx].trim().startsWith("|") &&
    isTableSeparator(lines[idx + 1])
  ) {
    const candidateRows = [splitTableCells(lines[idx])];
    let tIdx = idx + 2;
    while (tIdx < lines.length && lines[tIdx].trim().startsWith("|")) {
      candidateRows.push(splitTableCells(lines[tIdx]));
      tIdx += 1;
    }
    const looksLikeModuleMeta = candidateRows.some((r) =>
      /^(LAB|MODULE|LEVEL|ESTIMATED TIME|PRODUCTS|SHAREPOINT SITE|DURATION|DIFFICULTY|SAMPLE FILES)$/i.test(
        stripMarkdownFormatting(r[0] || "")
      )
    );
    if (looksLikeModuleMeta) {
      for (const [kRaw, vRaw] of candidateRows) {
        const key = stripMarkdownFormatting(kRaw || "").toUpperCase();
        const val = stripMarkdownFormatting(vRaw || "");
        if (!val || key === "FIELD") continue;
        if (key === "SHAREPOINT SITE" && vRaw) {
          tableSharepointSite = String(vRaw).trim();
          continue;
        }
        if (key === "LAB" && !meta.labTitle) meta.labTitle = val;
        else if (key === "MODULE") {
          meta.moduleText = val;
          const fullModMatch = val.match(/^(Step\s+\d+|Recap\s+\d+)\s*(?:—|–|-|:)\s*(.+)$/i);
          if (fullModMatch) {
            if (!meta.stepLabel) meta.stepLabel = fullModMatch[1].replace(/\s+/g, " ").trim();
            if (!hints.topicTitle) meta.topicTitle = fullModMatch[2].replace(/^Recap:\s*/i, "").trim();
          } else if (!meta.stepLabel) {
            const sm = val.match(/^(Step\s+\d+|Recap\s+\d+)/i);
            if (sm) meta.stepLabel = sm[1];
          }
        } else if ((key === "LEVEL" || key === "DIFFICULTY") && !meta.levelText) {
          meta.levelText = val;
        } else if ((key === "ESTIMATED TIME" || key === "DURATION") && !meta.estimatedTime) {
          meta.estimatedTime = val;
        } else if (key === "PRODUCTS" && !meta.products) {
          meta.products = val;
        }
      }
      idx = tIdx;
      // Skip optional horizontal rule + repeated H2 display title right after metadata table
      while (idx < lines.length && (!lines[idx].trim() || /^---+$/.test(lines[idx].trim()))) {
        idx += 1;
      }
      if (idx < lines.length && /^##\s+/.test(lines[idx].trim())) {
        idx += 1;
      }
    }
  }

  // Extract `<details>...</details>` blocks (Troubleshooting & Knowledge check answers)
  const bodyText = lines.slice(idx).join("\n");
  const troubleshooting = [];
  const quizAnswerByNumber = new Map();
  const extraLearnLinks = [];
  let harnessDiff = null;
  let checkedOn = "";
  let readOn = "";
  const troubleItems = [];
  const sourceRefs = [];

  const withoutDetails = bodyText.replace(
    /<details\b[^>]*>([\s\S]*?)<\/details>/gi,
    (_whole, inner) => {
      const summaryMatch = inner.match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
      const summary = summaryMatch ? stripMarkdownFormatting(summaryMatch[1]) : "";
      const rest = summaryMatch ? inner.slice(summaryMatch[0].length).trim() : inner.trim();
      for (const l of extractMarkdownLinks(rest)) extraLearnLinks.push(l);

      const qMatch = summary.match(/Question\s+(\d+)\s+answer/i);
      const isGenericAnswer = !qMatch && /\banswer\b/i.test(summary);
      if (qMatch || isGenericAnswer) {
        const qNum = qMatch ? Number.parseInt(qMatch[1], 10) : quizAnswerByNumber.size + 1;
        let answerLetter = "";
        let explanation = "";
        const learnLinks = extractMarkdownLinks(rest);
        for (const rawLine of rest.split("\n")) {
          const t = rawLine.trim();
          if (!t) continue;
          const ansMatch =
            t.match(/^\*\*Correct answer:\s*([A-D])\.?\*\*\s*(.*)$/i) ||
            t.match(/^\*\*Correct answer:?\*\*\s*([A-D])(?:\s*[.):—–-]\s*|\s+)(.*)$/i);
          if (ansMatch) {
            answerLetter = ansMatch[1].toUpperCase();
            explanation = ansMatch[2].trim();
          } else if (!/^\*\*Microsoft Learn reference:/i.test(t)) {
            explanation = explanation ? `${explanation} ${t}` : t;
          }
        }
        quizAnswerByNumber.set(qNum, {
          correctLetter: answerLetter,
          explanation,
          learnLinks: dedupeLinks(learnLinks),
        });
        return "";
      }

      if (/troubleshooting/i.test(summary)) {
        for (const rawLine of rest.split("\n")) {
          const bullet = rawLine.trim().match(/^[-*+]\s+(.+)$/);
          if (bullet) troubleshooting.push(bullet[1].trim());
        }
        return "";
      }

      // "How this differs on the other harness": its labeled lines become structured differences, never loose bullets.
      if (/^how this differs/i.test(summary)) {
        harnessDiff = parseHarnessDiff(rest, summary);
        if (harnessDiff.checkedOn) checkedOn = harnessDiff.checkedOn;
        for (const src of harnessDiff.sources) sourceRefs.push(src);
        return "";
      }

      // Preserve any other details block as note lines
      return rest;
    }
  );

  const whatYouAreDoing = [];
  let whyItMatters = "";
  let fromTheDocs = "";
  let inYourScenario = "";
  let sharepointSite = typeof tableSharepointSite === "string" ? tableSharepointSite : "";
  let provenance = "";
  const concepts = [];
  const steps = [];
  const expectedResults = [];
  const differenceNotes = [];
  const checkYourWork = [];
  const codeSnippets = [];
  const tables = [];
  const images = [];
  const learnReferences = [];
  const vendorReferences = [];
  const knowledgeChecks = [];
  const otherBullets = [];

  let section = "intro";
  let currentQuiz = null;
  let pendingSampleLabel = "";
  let pendingSampleIntro = "";
  let whatYouAreDoingLead = "";
  let fromTheDocsLink = null;
  const labelMeta = { levelText: "", minutes: "" };

  const remLines = withoutDetails.split("\n");
  for (let i = 0; i < remLines.length; i += 1) {
    const raw = remLines[i];
    const trimmed = raw.trim();

    if (!trimmed || /^---+$/.test(trimmed)) continue;

    // Fenced code blocks
    const fenceOpen = trimmed.match(/^(`{3,}|~{3,})([^\s`~]*)/);
    if (fenceOpen) {
      const marker = fenceOpen[1];
      const lang = fenceOpen[2] || "text";
      const codeLines = [];
      i += 1;
      while (i < remLines.length && !remLines[i].trim().startsWith(marker)) {
        codeLines.push(remLines[i]);
        i += 1;
      }
      if (codeLines.join("\n").trim()) {
        codeSnippets.push({
          label: pendingSampleLabel || (lang && lang !== "text" ? `${lang.toUpperCase()} snippet` : "Sample input / prompt"),
          language: lang,
          code: codeLines.join("\n"),
          intro: pendingSampleIntro,
        });
        pendingSampleLabel = "";
        pendingSampleIntro = "";
      }
      continue;
    }

    // Markdown tables inside module body
    if (
      trimmed.startsWith("|") &&
      i + 1 < remLines.length &&
      isTableSeparator(remLines[i + 1])
    ) {
      const headers = splitTableCells(trimmed);
      const rows = [];
      i += 2;
      while (i < remLines.length && remLines[i].trim().startsWith("|")) {
        rows.push(splitTableCells(remLines[i]));
        i += 1;
      }
      i -= 1;
      tables.push({
        title: pendingSampleLabel || "Configuration & Reference Values",
        headers,
        rows,
      });
      pendingSampleLabel = "";
      continue;
    }

    // Standalone image line
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
    if (imgMatch) {
      // The caption is the italic line after the picture; a blank line may sit between them, and a "Figure N." caption
      // belongs to the picture above it. A trailing "Reused from lab ..." note is the lab's own bookkeeping, not slide text.
      let caption = "";
      let peek = i + 1;
      while (peek < remLines.length && !remLines[peek].trim()) peek += 1;
      if (peek < remLines.length) {
        const nextTrimmed = remLines[peek].trim();
        const capMatch = nextTrimmed.match(/^_([^_]+)_\s*$/) || nextTrimmed.match(/^\*([^*]+)\*\s*$/);
        if (capMatch && (peek === i + 1 || /^Figure\s+\d/i.test(capMatch[1].trim()))) {
          caption = capMatch[1].trim();
          i = peek;
        }
      }
      const figureMatch = caption.match(/^(Figure\s+\d+(?:\.\d+)?)\.?\s*(.*)$/i);
      const figure = figureMatch ? figureMatch[1] : "";
      if (figureMatch) caption = figureMatch[2].trim();
      caption = caption.replace(/\s*Reused from lab\b.*$/i, "").trim();
      images.push({
        alt: imgMatch[1].trim() || "Topic screenshot",
        src: imgMatch[2].trim(),
        caption,
        figure,
        afterStep: steps.length,
      });
      continue;
    }

    // Collect any inline links for reference fallback
    for (const l of extractMarkdownLinks(trimmed)) extraLearnLinks.push(l);

    // Blockquotes
    if (trimmed.startsWith(">")) {
      const quoteLines = [];
      while (i < remLines.length && remLines[i].trim().startsWith(">")) {
        quoteLines.push(remLines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      i -= 1;
      const quoteText = quoteLines.join(" ").trim();
      if (/^\*\*Why this matters:\*\*/i.test(quoteText)) {
        whyItMatters = quoteText.replace(/^\*\*Why this matters:\*\*\s*/i, "").trim();
      } else if (/^\*\*From the (?:documentation|docs):\*\*/i.test(quoteText)) {
        const docsText = quoteText.replace(/^\*\*From the (?:documentation|docs):\*\*\s*/i, "").trim();
        const docsLink = docsText.match(/\s*[—–-]\s*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\s*$/);
        fromTheDocs = docsLink ? docsText.slice(0, docsLink.index).trim() : docsText;
        if (docsLink) fromTheDocsLink = { title: docsLink[1].trim(), url: docsLink[2].trim() };
      } else if (/^\*\*In your scenario:\*\*/i.test(quoteText)) {
        inYourScenario = quoteText.replace(/^\*\*In your scenario:\*\*\s*/i, "").trim();
        if (!meta.agentName) {
          const boldMatch = inYourScenario.match(/\*\*([^*]{2,80})\*\*/);
          if (boldMatch) meta.agentName = boldMatch[1].trim();
        }
      } else if (/^\*\*Target SharePoint site:\*\*/i.test(quoteText)) {
        sharepointSite = quoteText.replace(/^\*\*Target SharePoint site:\*\*\s*/i, "").trim();
      } else if (
        section === "quiz" &&
        currentQuiz &&
        /^\*\*(?:Correct\s+)?Answer:?\*\*/i.test(quoteText)
      ) {
        const inlineAns =
          quoteText.match(/^\*\*(?:Correct\s+)?Answer:\s*([A-D])\.?\*\*\s*(.*)$/i) ||
          quoteText.match(
            /^\*\*(?:Correct\s+)?Answer:?\*\*\s*([A-D])\b(?:\s*[.):—–-]\s*|\s+)?(.*)$/i
          );
        if (inlineAns) {
          currentQuiz.correctLetter = inlineAns[1].toUpperCase();
          currentQuiz.explanation = inlineAns[2].trim();
        } else {
          currentQuiz.explanation = quoteText
            .replace(/^\*\*(?:Correct\s+)?Answer:?\*\*\s*/i, "")
            .trim();
        }
        const quoteLinks = extractMarkdownLinks(quoteText);
        if (quoteLinks.length > 0) {
          currentQuiz.learnLinks = dedupeLinks([
            ...(currentQuiz.learnLinks || []),
            ...quoteLinks,
          ]);
        }
      } else {
        differenceNotes.push(quoteText);
      }
      continue;
    }

    // Explicit section markers
    if (/^\*\*(?:Concepts before you click|Key concepts):?\*\*$/i.test(trimmed)) {
      section = "concepts";
      continue;
    }
    if (/^\*\*Why (?:this|it) matters[.:]?\*\*\s+/i.test(trimmed)) {
      whyItMatters = trimmed.replace(/^\*\*Why (?:this|it) matters[.:]?\*\*\s+/i, "").trim();
      continue;
    }
    if (/^\*\*What you are doing[.:]?\*\*\s+/i.test(trimmed)) {
      whatYouAreDoingLead = trimmed.replace(/^\*\*What you are doing[.:]?\*\*\s+/i, "").trim();
      whatYouAreDoing.push(whatYouAreDoingLead);
      continue;
    }
    if (/^\*\*In your scenario[.:]?\*\*\s+/i.test(trimmed)) {
      inYourScenario = trimmed.replace(/^\*\*In your scenario[.:]?\*\*\s+/i, "").trim();
      if (!meta.agentName) {
        const boldMatch = inYourScenario.match(/\*\*([^*]{2,80})\*\*/);
        if (boldMatch) meta.agentName = boldMatch[1].trim();
      }
      continue;
    }
    if (/^\*Level\s+\d+[^*]*\*$/i.test(trimmed)) {
      labelMeta.levelText = (trimmed.match(/Level\s+\d+/i) || [""])[0];
      labelMeta.minutes = (trimmed.match(/(?:about\s+)?(\d+)\s+min/i) || ["", ""])[1];
      continue;
    }
    if (/^\*{0,2}_?Read from\b/i.test(trimmed)) {
      provenance = trimmed;
      const readDate = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
      if (readDate) readOn = readDate[1];
      for (const l of extractMarkdownLinks(trimmed)) sourceRefs.push(l);
      continue;
    }
    if (/^\*\*Sources\s*\(checked\s+(\d{4}-\d{2}-\d{2})\)[.:]?\*\*/i.test(trimmed)) {
      checkedOn = trimmed.match(/(\d{4}-\d{2}-\d{2})/)[1];
      section = "references";
      continue;
    }
    if (/^\*\*Troubleshooting[.:]?\*\*$/i.test(trimmed)) {
      section = "troubleshooting";
      continue;
    }
    if (/^\*\*Do this:?\*\*$/i.test(trimmed)) {
      section = "steps";
      continue;
    }
    if (/^\*\*What you should see[.:]?\*\*/i.test(trimmed)) {
      // The lead-in ("After the last numbered step:") only introduces the bullets that follow, so it is not a result.
      const inline = trimmed.replace(/^\*\*What you should see[.:]?\*\*\s*/i, "").trim();
      if (inline && !/^(?:after|once|when)\b[^.]*:\s*$/i.test(inline)) expectedResults.push(inline);
      section = "expected";
      continue;
    }
    if (/^\*\*Check your work[.:]?\*\*$/i.test(trimmed)) {
      section = "check";
      continue;
    }
    if (/^(?:\*\*Knowledge check:?|#{2,4}\s+Knowledge check\b)/i.test(trimmed)) {
      section = "quiz";
      continue;
    }
    if (/^\*\*(?:Microsoft Learn references|Further reading on Microsoft Learn|References)[.:]?\*\*$/i.test(trimmed)) {
      section = "references";
      continue;
    }
    if (/^\*\*Microsoft Learn:\*\*/i.test(trimmed)) {
      for (const l of extractMarkdownLinks(trimmed)) {
        learnReferences.push({ ...l, category: "Microsoft Learn" });
      }
      continue;
    }
    if (/^\*\*Vendor documentation:\*\*/i.test(trimmed)) {
      for (const l of extractMarkdownLinks(trimmed)) {
        vendorReferences.push({ ...l, category: "Vendor documentation" });
      }
      continue;
    }
    if (/^_Steps adapted from\s+/i.test(trimmed)) {
      provenance = trimmed.replace(/^_|_$/g, "").trim();
      continue;
    }

    // Quiz questions & options
    if (section === "quiz") {
      const qPromptMatch =
        trimmed.match(/^\*\*Question(?:\s+(\d+))?[.:]\*\*\s*(.+)$/i) ||
        trimmed.match(/^(\d+)\.\s+(.+)$/);
      if (qPromptMatch) {
        const qNum = qPromptMatch[1]
          ? Number.parseInt(qPromptMatch[1], 10)
          : knowledgeChecks.length + 1;
        const answerInfo = quizAnswerByNumber.get(qNum) || {
          correctLetter: "",
          explanation: "",
          learnLinks: [],
        };
        currentQuiz = {
          number: qNum,
          prompt: qPromptMatch[2].trim(),
          options: [],
          correctLetter: answerInfo.correctLetter,
          explanation: answerInfo.explanation,
          learnLinks: answerInfo.learnLinks,
        };
        knowledgeChecks.push(currentQuiz);
        continue;
      }
      const optMatch = trimmed.match(
        /^[-*+]\s+(?:\*\*([A-D])[.)]\*\*|([A-D])[.)])\s+(.+)$/
      );
      if (optMatch && currentQuiz) {
        const optLetter = (optMatch[1] || optMatch[2] || "").toUpperCase();
        const rawOptBody = optMatch[3].trim();
        if (/\(\s*Correct\s*\)\s*$/i.test(rawOptBody) && !currentQuiz.correctLetter) {
          currentQuiz.correctLetter = optLetter;
        }
        const cleanOptBody = rawOptBody.replace(/\s*\(\s*Correct\s*\)\s*$/i, "").trim();
        currentQuiz.options.push(`${optLetter}. ${cleanOptBody}`);
        continue;
      }
      if (/^\*Test your understanding/i.test(trimmed)) {
        continue;
      }
    }

    // Sample prompt / configuration intro labels
    if (/^\*\*Sample\s+[^*]+\.\*\*/i.test(trimmed)) {
      const labelMatch = trimmed.match(/^\*\*([^*]+?)\.\*\*\s*(.*)$/);
      if (labelMatch) {
        pendingSampleLabel = labelMatch[1].trim();
        let ahead = i + 1;
        while (ahead < remLines.length && !remLines[ahead].trim()) ahead += 1;
        const codeFollows = /^(`{3,}|~{3,})/.test(remLines[ahead]?.trim() || "");
        if (labelMatch[2] && codeFollows) {
          pendingSampleIntro = labelMatch[2].trim();
        } else if (labelMatch[2]) {
          inYourScenario = inYourScenario
            ? `${inYourScenario} ${trimmed}`
            : trimmed;
        }
      }
      continue;
    }

    // Task checklist items
    const taskMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch) {
      checkYourWork.push({
        checked: taskMatch[1].toLowerCase() === "x",
        text: taskMatch[2].trim(),
      });
      continue;
    }

    // Numbered steps
    const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      const step = {
        number: Number.parseInt(orderedMatch[1], 10),
        text: orderedMatch[2].trim(),
        subSteps: [],
        note: "",
      };
      // Lettered sub-steps under the step belong to it; they are never separate steps or prose.
      const sub = takeSubSteps(remLines, i + 1);
      if (sub.items.length) {
        step.subSteps = sub.items;
        step.note = sub.note;
        i = sub.next - 1;
      }
      steps.push(step);
      section = "steps";
      continue;
    }

    // Unordered bullets
    const bulletMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (bulletMatch) {
      const itemText = bulletMatch[1].trim();
      if (section === "references") {
        for (const l of extractMarkdownLinks(itemText)) {
          learnReferences.push({ ...l, category: "Microsoft Learn" });
          sourceRefs.push(l);
        }
      } else if (section === "concepts") concepts.push(itemText);
      else if (section === "expected") expectedResults.push(itemText);
      else if (section === "check") checkYourWork.push({ checked: false, text: itemText });
      else if (section === "troubleshooting") {
        troubleItems.push(itemText);
        troubleshooting.push(itemText);
      } else otherBullets.push(itemText);
      continue;
    }

    // Subheadings inside generic markdown
    const subHeading = trimmed.match(/^#{2,6}\s+(.+)$/);
    if (subHeading) {
      const hTitle = stripMarkdownFormatting(subHeading[1]);
      if (/knowledge check|quiz/i.test(hTitle)) section = "quiz";
      else if (/reference|further reading/i.test(hTitle)) section = "references";
      else if (/check your work|validation/i.test(hTitle)) section = "check";
      else if (/concept|overview|why/i.test(hTitle)) section = "concepts";
      else if (/step|walkthrough|procedure|do this/i.test(hTitle)) section = "steps";
      else pendingSampleLabel = hTitle;
      continue;
    }

    // Plain prose paragraphs
    if (section === "intro") {
      whatYouAreDoing.push(trimmed);
    } else if (section === "expected") {
      expectedResults.push(trimmed);
    } else if (whatYouAreDoing.length === 0) {
      whatYouAreDoing.push(trimmed);
    } else {
      otherBullets.push(trimmed);
    }
  }

  const allReferences = dedupeLinks([
    ...learnReferences,
    ...vendorReferences,
    ...extraLearnLinks,
    ...(hints.references || []),
  ]);

  const isStructuredTopic = Boolean(
    steps.length > 0 ||
      checkYourWork.length > 0 ||
      whyItMatters ||
      inYourScenario ||
      knowledgeChecks.length > 0 ||
      meta.stepLabel
  );

  return {
    headingConsumed,
    isStructuredTopic,
    meta: {
      labTitle: meta.labTitle || hints.labTitle || "Hands-On Lab",
      stepLabel: meta.stepLabel || hints.stepLabel || "",
      moduleText: meta.moduleText || meta.stepLabel || "",
      topicTitle: meta.topicTitle || hints.topicTitle || "Lab Topic",
      levelText: meta.levelText || hints.levelText || labelMeta.levelText || "",
      estimatedTime: meta.estimatedTime || hints.estimatedTime || (labelMeta.minutes ? `~${labelMeta.minutes} min` : ""),
      products: meta.products || hints.products || "",
      agentName: meta.agentName || hints.agentName || "",
    },
    whatYouAreDoing,
    whatYouAreDoingLead,
    whyItMatters,
    fromTheDocs,
    fromTheDocsLink,
    inYourScenario,
    sharepointSite,
    provenance,
    validatedOn: checkedOn || readOn || "",
    harnessDiff,
    troubleItems,
    sourceLinks: dedupeLinks([
      ...learnReferences,
      ...vendorReferences,
      ...sourceRefs,
      ...(fromTheDocsLink ? [fromTheDocsLink] : []),
      ...(hints.references || []),
    ]),
    concepts,
    steps,
    expectedResults,
    differenceNotes,
    checkYourWork,
    troubleshooting,
    knowledgeChecks,
    codeSnippets,
    tables,
    images,
    otherBullets,
    references: allReferences,
  };
}

/**
 * Presentation state collector that assigns slide shapes, deduplicates embedded
 * media buffers, and tracks per-slide external hyperlink and image relationships.
 */
class PptxDeckAssembler {
  constructor(options = {}) {
    const branding = options.branding || {};
    // The brand's own color is for bars, dividers, and fills that carry no text (and the theme). Every color that carries
    // text on a light slide (kickers, links, bullets, numbers, headings) is that color darkened only as far as it takes to
    // read at 4.5:1 on white and on the tints, so a light brand color (yellow) never makes text unreadable. A table header
    // that carries white text gets its own fill the same way.
    this.primaryBrandHex = normalizeHexColor(branding.primaryColor, "0F6CBD");
    this.primaryTintHex = blendHex(this.primaryBrandHex, "FFFFFF", 0.9);
    this.primaryBorderHex = blendHex(this.primaryBrandHex, "FFFFFF", 0.65);
    const lightGrounds = ["FFFFFF", this.primaryTintHex, COLORS.canvasBg, COLORS.subtleBg];
    this.primaryHex = readableOn(this.primaryBrandHex, lightGrounds);
    this.primaryDarkHex = readableOn(blendHex(this.primaryBrandHex, "0A2540", 0.38), lightGrounds);
    this.primaryFillHex = fillForWhiteText(this.primaryBrandHex);
    this.secondaryHex = branding.secondaryColor ? normalizeHexColor(branding.secondaryColor, "") : "";
    const brandFont = getBrandFont(branding.font).office;
    this.brandFont = brandFont || null;
    FONT_HEADING = brandFont || DEFAULT_FONT_HEADING;
    FONT_BODY = brandFont || DEFAULT_FONT_BODY;
    this.organizationName = sanitizeXmlChars(
      branding.companyName || branding.organizationName || ""
    ).trim();
    this.footerText = sanitizeXmlChars(
      branding.footerText || branding.tagline || ""
    ).trim();
    this.coverSubtitle = sanitizeXmlChars(branding.coverSubtitle || "").trim();
    this.brandInfo = getBrandInfoModel(branding);
    this.title = sanitizeXmlChars(options.title || "Hands-On Lab").trim() || "Hands-On Lab";
    this.resolveImageBuffer =
      typeof options.resolveImageBuffer === "function" ? options.resolveImageBuffer : null;

    this.mediaByKey = new Map();
    this.mediaItems = [];
    this.slides = [];

    this.logoMedia = null;
    if (Buffer.isBuffer(branding.logoBuffer)) {
      this.logoMedia = this.registerMediaBuffer("branding:logo", branding.logoBuffer);
    }
  }

  registerMediaBuffer(cacheKey, buf) {
    if (!Buffer.isBuffer(buf) || !buf.length) return null;
    if (cacheKey && this.mediaByKey.has(cacheKey)) {
      return this.mediaByKey.get(cacheKey);
    }
    const dim = inspectImageDimensions(buf);
    const mediaKind = String(dim?.ext || dim?.type || "").toLowerCase();
    if (!dim || (mediaKind !== "png" && mediaKind !== "jpeg" && mediaKind !== "jpg")) return null;
    const index = this.mediaItems.length + 1;
    const ext = mediaKind === "png" ? "png" : "jpeg";
    const entry = {
      index,
      fileName: `image${index}.${ext}`,
      data: buf,
      widthPx: Math.max(1, dim.width || 800),
      heightPx: Math.max(1, dim.height || 450),
      type: ext,
    };
    this.mediaItems.push(entry);
    if (cacheKey) this.mediaByKey.set(cacheKey, entry);
    return entry;
  }

  resolveTopicImage(src) {
    if (!src || !this.resolveImageBuffer) return null;
    const key = `src:${src}`;
    if (this.mediaByKey.has(key)) return this.mediaByKey.get(key);
    let buf = null;
    try {
      buf = this.resolveImageBuffer(src);
    } catch {
      buf = null;
    }
    if (!Buffer.isBuffer(buf)) return null;
    return this.registerMediaBuffer(key, buf);
  }

  createSlide(meta = {}) {
    const slide = new SlideBuilder(this, meta);
    this.slides.push(slide);
    return slide;
  }

  toPptxBuffer() {
    if (this.slides.length === 0) {
      const empty = this.createSlide({ kicker: "OVERVIEW", title: this.title });
      empty.addCard({
        x: 685800,
        y: 1500000,
        cx: SLIDE_CX - 1371600,
        cy: 2400000,
        paragraphs: [{ text: this.title, sizePt: 18, bold: true }],
      });
      empty.setNotes([
        `FACILITATOR OVERVIEW: ${this.title}`,
        "PACING CUE: Confirm every attendee can sign in to the target environment before starting hands-on steps.",
      ]);
    }

    const totalSlides = this.slides.length;
    const notesEntries = [];
    this.slides.forEach((slide, idx) => {
      const slideNum = idx + 1;
      slide.noteFullTitle();
      slide.finalizeChrome(slideNum, totalSlides);
      if (slide.hasNotes()) {
        notesEntries.push({
          slide,
          slideNum,
          notesNum: notesEntries.length + 1,
        });
      }
    });
    const notesNumBySlideNum = new Map(
      notesEntries.map((entry) => [entry.slideNum, entry.notesNum])
    );

    const entries = [
      { name: "[Content_Types].xml", data: this.renderContentTypesXml(notesEntries) },
      { name: "_rels/.rels", data: this.renderRootRelsXml() },
      { name: "docProps/core.xml", data: this.renderCorePropsXml() },
      { name: "docProps/app.xml", data: this.renderAppPropsXml(notesEntries.length) },
      { name: "ppt/presentation.xml", data: this.renderPresentationXml() },
      { name: "ppt/_rels/presentation.xml.rels", data: this.renderPresentationRelsXml() },
      { name: "ppt/presProps.xml", data: this.renderPresPropsXml() },
      { name: "ppt/viewProps.xml", data: this.renderViewPropsXml() },
      { name: "ppt/tableStyles.xml", data: this.renderTableStylesXml() },
      { name: "ppt/theme/theme1.xml", data: this.renderThemeXml(SLIDE_THEME_NAME) },
      // PowerPoint rejects a package whose notes master shares the slide master's theme part.
      { name: "ppt/theme/theme2.xml", data: this.renderThemeXml(NOTES_THEME_NAME) },
      { name: "ppt/slideMasters/slideMaster1.xml", data: this.renderSlideMasterXml() },
      { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: this.renderSlideMasterRelsXml() },
      { name: "ppt/slideLayouts/slideLayout1.xml", data: this.renderSlideLayoutXml() },
      { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: this.renderSlideLayoutRelsXml() },
      { name: "ppt/notesMasters/notesMaster1.xml", data: this.renderNotesMasterXml() },
      { name: "ppt/notesMasters/_rels/notesMaster1.xml.rels", data: this.renderNotesMasterRelsXml() },
    ];

    this.slides.forEach((slide, idx) => {
      const num = idx + 1;
      const notesNum = notesNumBySlideNum.get(num) || null;
      entries.push({ name: `ppt/slides/slide${num}.xml`, data: slide.renderXml() });
      entries.push({
        name: `ppt/slides/_rels/slide${num}.xml.rels`,
        data: slide.renderRelsXml(notesNum),
      });
    });

    for (const entry of notesEntries) {
      entries.push({
        name: `ppt/notesSlides/notesSlide${entry.notesNum}.xml`,
        data: entry.slide.renderNotesXml(entry.slideNum),
      });
      entries.push({
        name: `ppt/notesSlides/_rels/notesSlide${entry.notesNum}.xml.rels`,
        data: entry.slide.renderNotesRelsXml(entry.slideNum),
      });
    }

    for (const media of this.mediaItems) {
      entries.push({ name: `ppt/media/${media.fileName}`, data: media.data });
    }

    return buildZipBuffer(entries);
  }

  renderContentTypesXml(notesEntries = []) {
    const overrides = [
      `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>`,
      `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>`,
      `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`,
      `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>`,
      `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
      `<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`,
      `<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>`,
      `<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>`,
      `<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>`,
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>`,
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>`,
      ...this.slides.map(
        (_s, idx) =>
          `<Override PartName="/ppt/slides/slide${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
      ),
      ...notesEntries.map(
        (entry) =>
          `<Override PartName="/ppt/notesSlides/notesSlide${entry.notesNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
      ),
    ];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  ${overrides.join("\n  ")}
</Types>`;
  }

  renderRootRelsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
  }

  renderCorePropsXml() {
    const nowIso = new Date().toISOString();
    const creator = this.organizationName || PRODUCT_NAME;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:dcmitype="http://purl.org/dc/dcmitype/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${xmlEscape(this.title)}</dc:title>
  <dc:creator>${xmlEscape(creator)}</dc:creator>
  <cp:lastModifiedBy>${xmlEscape(creator)}</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>
</cp:coreProperties>`;
  }

  renderAppPropsXml(notesCount = 0) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"
  xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>${xmlEscape(PRODUCT_NAME)}</Application>
  <PresentationFormat>Widescreen</PresentationFormat>
  <Slides>${this.slides.length}</Slides>
  <Notes>${notesCount}</Notes>
  <HiddenSlides>0</HiddenSlides>
  <MMClips>0</MMClips>
  <ScaleCrop>false</ScaleCrop>
  <Company>${xmlEscape(this.organizationName)}</Company>
  <LinksUpToDate>false</LinksUpToDate>
  <SharedDoc>false</SharedDoc>
  <HyperlinksChanged>false</HyperlinksChanged>
  <AppVersion>16.0000</AppVersion>
</Properties>`;
  }

  renderPresentationXml() {
    const sldIds = this.slides
      .map((_s, idx) => `<p:sldId id="${256 + idx}" r:id="rIdSlide${idx + 1}"/>`)
      .join("\n    ");
    const lvlStyles = Array.from({ length: 9 }, (_v, i) => {
      const marL = i * 342900;
      const sz = Math.max(1100, 1800 - i * 100);
      return `<a:lvl${i + 1}pPr marL="${marL}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">
      <a:defRPr sz="${sz}" kern="1200">
        <a:solidFill><a:schemeClr val="tx1"/></a:solidFill>
        <a:latin typeface="+mn-lt"/>
        <a:ea typeface="+mn-ea"/>
        <a:cs typeface="+mn-cs"/>
      </a:defRPr>
    </a:lvl${i + 1}pPr>`;
    }).join("\n    ");

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  saveSubsetFonts="1">
  <p:sldMasterIdLst>
    <p:sldMasterId id="2147483648" r:id="rIdMaster1"/>
  </p:sldMasterIdLst>
  <p:notesMasterIdLst>
    <p:notesMasterId r:id="rIdNotesMaster1"/>
  </p:notesMasterIdLst>
  <p:sldIdLst>
    ${sldIds}
  </p:sldIdLst>
  <p:sldSz cx="${SLIDE_CX}" cy="${SLIDE_CY}"/>
  <p:notesSz cx="${NOTES_CX}" cy="${NOTES_CY}"/>
  <p:defaultTextStyle>
    <a:defPPr>
      <a:defRPr lang="en-US"/>
    </a:defPPr>
    ${lvlStyles}
  </p:defaultTextStyle>
</p:presentation>`;
  }

  renderPresentationRelsXml() {
    const slideRels = this.slides
      .map(
        (_s, idx) =>
          `<Relationship Id="rIdSlide${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`
      )
      .join("\n  ");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rIdNotesMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>
  <Relationship Id="rIdPresProps" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>
  <Relationship Id="rIdViewProps" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>
  <Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  <Relationship Id="rIdTableStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>
  ${slideRels}
</Relationships>`;
  }

  renderPresPropsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentationPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  }

  renderViewPropsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:viewPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:normalViewPr>
    <p:restoredLeft sz="15620"/>
    <p:restoredTop sz="94660"/>
  </p:normalViewPr>
  <p:slideViewPr>
    <p:cSldViewPr>
      <p:cViewPr varScale="1">
        <p:scale>
          <a:sx n="100" d="100"/>
          <a:sy n="100" d="100"/>
        </p:scale>
        <p:origin x="0" y="0"/>
      </p:cViewPr>
    </p:cSldViewPr>
  </p:slideViewPr>
</p:viewPr>`;
  }

  renderTableStylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`;
  }

  renderThemeXml(themeName = SLIDE_THEME_NAME) {
    const headingFont = xmlEscape(FONT_HEADING);
    const bodyFont = xmlEscape(FONT_BODY);
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${xmlEscape(themeName)}">
  <a:themeElements>
    <a:clrScheme name="Copilot Studio">
      <a:dk1><a:srgbClr val="${COLORS.ink}"/></a:dk1>
      <a:lt1><a:srgbClr val="${COLORS.white}"/></a:lt1>
      <a:dk2><a:srgbClr val="${COLORS.body}"/></a:dk2>
      <a:lt2><a:srgbClr val="${COLORS.subtleBg}"/></a:lt2>
      <a:accent1><a:srgbClr val="${this.primaryBrandHex}"/></a:accent1>
      <a:accent2><a:srgbClr val="${this.secondaryHex || this.primaryDarkHex}"/></a:accent2>
      <a:accent3><a:srgbClr val="${COLORS.successAccent}"/></a:accent3>
      <a:accent4><a:srgbClr val="${COLORS.warnAccent}"/></a:accent4>
      <a:accent5><a:srgbClr val="${COLORS.quizAccent}"/></a:accent5>
      <a:accent6><a:srgbClr val="0284C7"/></a:accent6>
      <a:hlink><a:srgbClr val="${this.primaryHex}"/></a:hlink>
      <a:folHlink><a:srgbClr val="${this.primaryDarkHex}"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Segoe UI">
      <a:majorFont>
        <a:latin typeface="${headingFont}"/>
        <a:ea typeface=""/>
        <a:cs typeface=""/>
      </a:majorFont>
      <a:minorFont>
        <a:latin typeface="${bodyFont}"/>
        <a:ea typeface=""/>
        <a:cs typeface=""/>
      </a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Standard">
      <a:fillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:fillStyleLst>
      <a:lnStyleLst>
        <a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>
        <a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>
        <a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>
      </a:lnStyleLst>
      <a:effectStyleLst>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
      </a:effectStyleLst>
      <a:bgFillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
  <a:objectDefaults/>
  <a:extraClrSchemeLst/>
</a:theme>`;
  }

  renderSlideMasterXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgRef idx="1001">
        <a:schemeClr val="bg1"/>
      </p:bgRef>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst>
    <p:sldLayoutId id="2147483649" r:id="rIdLayout1"/>
  </p:sldLayoutIdLst>
  <p:txStyles>
    <p:titleStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="2800" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr>
    </p:titleStyle>
    <p:bodyStyle>
      <a:lvl1pPr marL="228600" indent="-228600" algn="l"><a:defRPr sz="1600"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>
    </p:bodyStyle>
    <p:otherStyle>
      <a:lvl1pPr algn="l"><a:defRPr sz="1400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>
    </p:otherStyle>
  </p:txStyles>
</p:sldMaster>`;
  }

  renderSlideMasterRelsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;
  }

  renderSlideLayoutXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  type="blank" preserve="1">
  <p:cSld name="Blank">
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr>
    <a:masterClrMapping/>
  </p:clrMapOvr>
</p:sldLayout>`;
  }

  renderSlideLayoutRelsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;
  }

  renderNotesMasterXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgRef idx="1001">
        <a:schemeClr val="bg1"/>
      </p:bgRef>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Slide Image Placeholder 1"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="sldImg"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="685800" y="685800"/>
            <a:ext cx="5486400" cy="3086100"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="3" name="Notes Placeholder 2"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="body" idx="1"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="685800" y="4000500"/>
            <a:ext cx="5486400" cy="4343400"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/>
          <a:lstStyle/>
          <a:p>
            <a:pPr lvl="0"/>
            <a:endParaRPr lang="en-US"/>
          </a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="4" name="Slide Number Placeholder 3"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="sldNum" sz="quarter" idx="10"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="3884613" y="8685213"/>
            <a:ext cx="2287587" cy="457200"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="b"/>
          <a:lstStyle/>
          <a:p>
            <a:fld id="{7F8B6D52-4A9E-4B1D-9C1E-2A4F8E3C0010}" type="slidenum">
              <a:rPr lang="en-US" smtClean="0"/>
              <a:t>#</a:t>
            </a:fld>
            <a:endParaRPr lang="en-US"/>
          </a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:notesStyle>
    <a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">
      <a:defRPr sz="1150" kern="1200">
        <a:solidFill><a:schemeClr val="tx1"/></a:solidFill>
        <a:latin typeface="+mn-lt"/>
        <a:ea typeface="+mn-ea"/>
        <a:cs typeface="+mn-cs"/>
      </a:defRPr>
    </a:lvl1pPr>
  </p:notesStyle>
</p:notesMaster>`;
  }

  renderNotesMasterRelsXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme2.xml"/>
</Relationships>`;
  }
}

class SlideBuilder {
  constructor(deck, meta = {}) {
    this.deck = deck;
    this.meta = meta;
    this.nextShapeId = 2; // id=1 is reserved for spTree nvGrpSpPr
    this.chromeXml = [];
    this.elementsXml = [];
    this.hyperlinksByUrl = new Map();
    this.imagesByMediaIndex = new Map();
    this.nextRelSeq = 2; // rId1 is reserved for slideLayout1.xml
    this.notesParagraphs = [];
    // Chrome that must be read last (the footer and slide number) when a deck asks for it with `footerLast`.
    this.trailingXml = [];
    this.shortenedTitle = null;

    if (meta.notes) {
      this.setNotes(meta.notes);
    }

    if (!meta.isHero) {
      this.buildStandardHeader();
    }
  }

  setNotes(notesInput) {
    this.notesParagraphs = [];
    this.appendNotes(notesInput);
    return this;
  }

  appendNotes(notesInput) {
    const items = Array.isArray(notesInput)
      ? notesInput
      : String(notesInput ?? "").split(/\r?\n/);
    for (const rawItem of items) {
      if (rawItem === null || rawItem === undefined) continue;
      if (typeof rawItem === "object") {
        const text = sanitizeXmlChars(stripMarkdownFormatting(rawItem.text || "")).trim();
        const heading = sanitizeXmlChars(stripMarkdownFormatting(rawItem.heading || "")).trim();
        if (!text && !heading) continue;
        this.notesParagraphs.push({
          heading,
          text,
          bullet: Boolean(rawItem.bullet),
        });
        continue;
      }
      const cleaned = sanitizeXmlChars(stripMarkdownFormatting(String(rawItem))).trim();
      if (!cleaned) continue;
      const bulletMatch = cleaned.match(/^(?:[-•*])\s+(.+)$/);
      const bodyLine = bulletMatch ? bulletMatch[1].trim() : cleaned;
      const labelMatch = bodyLine.match(/^([A-Z][A-Z0-9 /&()'–—-]{2,48}:)\s*(.*)$/);
      if (labelMatch) {
        this.notesParagraphs.push({
          heading: labelMatch[1],
          text: labelMatch[2].trim(),
          bullet: Boolean(bulletMatch),
        });
      } else {
        this.notesParagraphs.push({
          heading: "",
          text: bodyLine,
          bullet: Boolean(bulletMatch),
        });
      }
    }
    return this;
  }

  hasNotes() {
    return this.notesParagraphs.length > 0;
  }

  allocateShapeId() {
    const id = this.nextShapeId;
    this.nextShapeId += 1;
    return id;
  }

  registerHyperlink(url) {
    const clean = String(url || "").trim();
    if (!isExternalHttpUrl(clean)) return null;
    if (this.hyperlinksByUrl.has(clean)) return this.hyperlinksByUrl.get(clean);
    const rId = `rId${this.nextRelSeq++}`;
    this.hyperlinksByUrl.set(clean, rId);
    return rId;
  }

  registerImage(mediaEntry) {
    if (!mediaEntry) return null;
    if (this.imagesByMediaIndex.has(mediaEntry.index)) {
      return this.imagesByMediaIndex.get(mediaEntry.index).rId;
    }
    const rId = `rId${this.nextRelSeq++}`;
    this.imagesByMediaIndex.set(mediaEntry.index, { rId, mediaEntry });
    return rId;
  }

  buildStandardHeader() {
    // Top branding accent bar
    this.chromeXml.push(
      this.renderShapeXml({
        name: "Brand Bar",
        decorative: true,
        x: 0,
        y: 0,
        cx: SLIDE_CX,
        cy: 68580,
        fillHex: this.deck.primaryBrandHex,
        paragraphs: [{ text: "", sizePt: 4 }],
      })
    );
    if (this.deck.secondaryHex) {
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Brand Bar Secondary",
          decorative: true,
          x: 0,
          y: 68580,
          cx: SLIDE_CX,
          cy: 27432,
          fillHex: this.deck.secondaryHex,
          paragraphs: [{ text: "", sizePt: 2 }],
        })
      );
    }

    if (this.meta.kicker) {
      // One line, clear of the badge when there is one.
      const kickerW = this.meta.badge ? 8450000 : 9600000;
      const kicker = fitSingleLine({
        text: String(this.meta.kicker).toUpperCase(),
        fontName: FONT_HEADING,
        widthEmu: kickerW,
        sizes: [11, 10],
      });
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Kicker",
          x: 640080,
          y: HEADER_KICKER_Y,
          cx: kickerW,
          cy: HEADER_KICKER_H,
          paragraphs: [
            {
              text: kicker.text,
              sizePt: kicker.sizePt,
              bold: true,
              colorHex: this.deck.primaryHex,
              font: FONT_HEADING,
            },
          ],
          insets: { l: 0, t: 0, r: 0, b: 0 },
        })
      );
    }

    if (this.meta.badge) {
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Badge",
          x: SLIDE_CX - 640080 - 2200000,
          y: HEADER_BADGE_Y,
          cx: 2200000,
          cy: HEADER_BADGE_H,
          geom: "roundRect",
          fillHex: this.deck.primaryTintHex,
          borderHex: this.deck.primaryBorderHex,
          align: "ctr",
          anchor: "ctr",
          paragraphs: [
            {
              text: truncateText(this.meta.badge, 28),
              sizePt: 10,
              bold: true,
              colorHex: this.deck.primaryDarkHex,
              align: "ctr",
            },
          ],
          insets: { l: 68580, t: 22860, r: 68580, b: 22860 },
        })
      );
    }

    let titleBottom = HEADER_TITLE_Y;
    if (this.meta.title) {
      const fit = fitHeading({
        text: sanitizeXmlChars(String(this.meta.title)),
        fontName: FONT_HEADING,
        widthEmu: SLIDE_CX - 1280160,
        maxHeightEmu: HEADER_TITLE_LIMIT - HEADER_TITLE_Y,
        steps: HEADER_TITLE_STEPS,
      });
      // The full title is kept in the speaker notes (see noteFullTitle) and in the shape's alt text when it was shortened.
      if (fit.shortened) this.shortenedTitle = fit.fullText;
      titleBottom = HEADER_TITLE_Y + fit.heightEmu;
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Title",
          descr: fit.shortened ? fit.fullText : undefined,
          x: 640080,
          y: HEADER_TITLE_Y,
          cx: SLIDE_CX - 1280160,
          cy: fit.heightEmu,
          anchor: "t",
          paragraphs: [
            {
              text: fit.text,
              sizePt: fit.sizePt,
              bold: true,
              colorHex: COLORS.ink,
              font: FONT_HEADING,
              lineSpacingPct: fit.spacingPct,
              spaceAfterPt: 0,
            },
          ],
          insets: { l: 0, t: 0, r: 0, b: 0 },
        })
      );
    }

    // Subtle divider below header
    this.chromeXml.push(
      this.renderShapeXml({
        name: "Header Divider",
        decorative: true,
        x: 640080,
        y: Math.max(HEADER_DIVIDER_Y, titleBottom + HEADER_DIVIDER_GAP),
        cx: SLIDE_CX - 1280160,
        cy: 12700,
        fillHex: COLORS.borderLight,
        paragraphs: [{ text: "", sizePt: 2 }],
      })
    );
  }

  /** A title that had to be shortened is added in full to the speaker notes, so nothing the author wrote is lost. */
  noteFullTitle() {
    if (!this.shortenedTitle || this.notesParagraphs.some((p) => p.heading === "FULL TITLE:")) return;
    this.notesParagraphs.push({ heading: "FULL TITLE:", text: this.shortenedTitle, bullet: false });
  }

  finalizeChrome(slideNumber, totalSlides) {
    const brandingText = this.deck.footerText || this.deck.organizationName || "";
    const contextText = truncateText(this.meta.footerContext || this.deck.title, 76);
    const footerLeft = truncateText(
      [brandingText, contextText]
        .filter((part, idx, arr) => part && arr.indexOf(part) === idx)
        .join("  ·  "),
      115,
    );
    const footerTarget = this.meta.footerLast ? this.trailingXml : this.chromeXml;
    footerTarget.push(
      this.renderShapeXml({
        name: "Footer Context",
        x: 640080,
        y: SLIDE_CY - 365760,
        cx: 8800000,
        cy: 250000,
        paragraphs: [
          {
            text: footerLeft,
            sizePt: 10,
            colorHex: this.meta.footerHex || COLORS.muted,
          },
        ],
        insets: { l: 0, t: 0, r: 0, b: 0 },
      })
    );
    footerTarget.push(
      this.renderShapeXml({
        name: "Slide Counter",
        x: SLIDE_CX - 2400000,
        y: SLIDE_CY - 365760,
        cx: 1760000,
        cy: 250000,
        paragraphs: [
          {
            text: `Slide ${slideNumber} of ${totalSlides}`,
            sizePt: 10,
            colorHex: this.meta.footerHex || COLORS.muted,
            align: "r",
          },
        ],
        insets: { l: 0, t: 0, r: 0, b: 0 },
      })
    );
  }

  renderRunXml(runSpec) {
    const text = sanitizeXmlChars(runSpec.text ?? "");
    if (!text) return "";
    const sz = Math.round((Number(runSpec.sizePt) || 13) * 100);
    const font = runSpec.font || FONT_BODY;
    // A brand font has no semibold weight, so a run that asks for the heading face is set bold. Body text is not:
    // under a brand font both faces carry the same name, so the name alone cannot tell them apart.
    const headingFace = Boolean(runSpec.font) && runSpec.font === FONT_HEADING;
    const boldAttr = runSpec.bold || (this.deck.brandFont && headingFace) ? ` b="1"` : "";
    const italicAttr = runSpec.italic ? ` i="1"` : "";
    const underlineAttr = runSpec.underline || runSpec.url ? ` u="sng"` : "";
    const trackingAttr = runSpec.tracking ? ` spc="${Math.round(runSpec.tracking)}"` : "";
    const colorHex = normalizeHexColor(
      runSpec.colorHex || (runSpec.url ? this.deck.primaryHex : COLORS.body)
    );
    const hlinkId = runSpec.url ? this.registerHyperlink(runSpec.url) : null;
    const hlinkXml = hlinkId
      ? `<a:hlinkClick r:id="${hlinkId}" tooltip="${xmlEscape(runSpec.url)}"/>`
      : "";

    // Strict ECMA-376 CT_TextCharacterProperties child element order:
    // solidFill -> latin -> ea -> cs -> hlinkClick
    return `<a:r>
            <a:rPr lang="en-US" sz="${sz}"${boldAttr}${italicAttr}${underlineAttr}${trackingAttr} dirty="0">
              <a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill>
              <a:latin typeface="${xmlEscape(font)}"/>
              <a:ea typeface="${xmlEscape(font)}"/>
              <a:cs typeface="${xmlEscape(font)}"/>
              ${hlinkXml}
            </a:rPr>
            <a:t>${xmlEscape(text)}</a:t>
          </a:r>`;
  }

  renderParagraphXml(pSpec) {
    const baseSizePt = Number(pSpec.sizePt) || 13;
    const baseColor = pSpec.colorHex || COLORS.body;
    const baseFont = pSpec.font;
    const align = pSpec.align || "l";
    const spaceBeforePt = Number(pSpec.spaceBeforePt) || 0;
    const spaceAfterPt = pSpec.spaceAfterPt !== undefined ? Number(pSpec.spaceAfterPt) : 4;
    const lineSpacingPct = Number(pSpec.lineSpacingPct) || 118000;

    let marLAttr = "";
    let indentAttr = "";
    let bulletXml = `<a:buNone/>`;
    if (pSpec.marginLeftEmu) {
      // A lettered sub-step: indented under its step, with the letter hanging so wrapped lines align.
      const hang = pSpec.hangEmu ?? 205740;
      marLAttr = ` marL="${Math.round(pSpec.marginLeftEmu + hang)}"`;
      indentAttr = hang ? ` indent="-${Math.round(hang)}"` : "";
    }
    if (pSpec.bulletChar) {
      marLAttr = ` marL="251460"`;
      indentAttr = ` indent="-251460"`;
      const buColor = normalizeHexColor(pSpec.bulletColorHex || this.deck.primaryHex);
      bulletXml = `<a:buClr><a:srgbClr val="${buColor}"/></a:buClr>
            <a:buFont typeface="${FONT_BODY}"/>
            <a:buChar char="${xmlEscape(pSpec.bulletChar)}"/>`;
    }

    // Strict CT_TextParagraphProperties child element order:
    // lnSpc -> spcBef -> spcAft -> buClr -> buFont -> buNone/buChar
    const pPrXml = `<a:pPr${marLAttr}${indentAttr} algn="${align}">
            <a:lnSpc><a:spcPct val="${lineSpacingPct}"/></a:lnSpc>
            ${spaceBeforePt > 0 ? `<a:spcBef><a:spcPts val="${Math.round(spaceBeforePt * 100)}"/></a:spcBef>` : ""}
            ${spaceAfterPt > 0 ? `<a:spcAft><a:spcPts val="${Math.round(spaceAfterPt * 100)}"/></a:spcAft>` : ""}
            ${bulletXml}
          </a:pPr>`;

    let runs = [];
    if (Array.isArray(pSpec.runs) && pSpec.runs.length > 0) {
      runs = pSpec.runs.map((r) =>
        this.renderRunXml({
          sizePt: baseSizePt,
          colorHex: baseColor,
          font: baseFont,
          bold: Boolean(pSpec.bold),
          italic: Boolean(pSpec.italic),
          ...r,
        })
      );
    } else if (pSpec.markdown !== undefined) {
      const prefixRuns = pSpec.prefix
        ? [
            this.renderRunXml({
              text: pSpec.prefix,
              sizePt: baseSizePt,
              bold: true,
              colorHex: pSpec.prefixColorHex || this.deck.primaryHex,
              font: FONT_HEADING,
            }),
          ]
        : [];
      const inlineTokens = parseInlineTokens(pSpec.markdown);
      runs = [
        ...prefixRuns,
        ...inlineTokens.map((tok) => {
          if (tok.type === "bold") {
            return this.renderRunXml({
              text: tok.text,
              sizePt: baseSizePt,
              bold: true,
              colorHex: COLORS.ink,
              font: FONT_HEADING,
            });
          }
          if (tok.type === "italic") {
            return this.renderRunXml({
              text: tok.text,
              sizePt: baseSizePt,
              italic: true,
              colorHex: baseColor,
              font: baseFont,
            });
          }
          if (tok.type === "code") {
            return this.renderRunXml({
              text: tok.text,
              sizePt: Math.max(Math.min(baseSizePt, BODY_FLOOR), baseSizePt - 0.5),
              bold: true,
              colorHex: this.deck.primaryDarkHex,
              font: FONT_CODE,
            });
          }
          if (tok.type === "link") {
            return this.renderRunXml({
              text: tok.text,
              url: isExternalHttpUrl(tok.url) ? tok.url : undefined,
              sizePt: baseSizePt,
              colorHex: isExternalHttpUrl(tok.url) ? this.deck.primaryHex : baseColor,
              underline: isExternalHttpUrl(tok.url),
              font: baseFont,
            });
          }
          return this.renderRunXml({
            text: tok.text,
            sizePt: baseSizePt,
            bold: Boolean(pSpec.bold),
            italic: Boolean(pSpec.italic),
            colorHex: baseColor,
            font: baseFont,
          });
        }),
      ];
    } else if (pSpec.text) {
      runs = [
        this.renderRunXml({
          text: pSpec.text,
          url: pSpec.url,
          sizePt: baseSizePt,
          bold: Boolean(pSpec.bold),
          italic: Boolean(pSpec.italic),
          tracking: pSpec.tracking,
          colorHex: baseColor,
          font: baseFont,
        }),
      ];
    }

    const joinedRuns = runs.filter(Boolean).join("\n          ");
    const endSz = Math.round(baseSizePt * 100);
    return `<a:p>
          ${pPrXml}
          ${joinedRuns}
          <a:endParaRPr lang="en-US" sz="${endSz}" dirty="0"/>
        </a:p>`;
  }

  renderShapeXml(spec) {
    const id = this.allocateShapeId();
    const x = Math.max(0, Math.round(spec.x || 0));
    const y = Math.max(0, Math.round(spec.y || 0));
    const cx = Math.max(12700, Math.round(spec.cx || 914400));
    const cy = Math.max(12700, Math.round(spec.cy || 457200));
    const geom = spec.geom || "rect";
    const adj = Number.isFinite(spec.adj) ? Math.round(spec.adj) : null;
    const avLst =
      adj !== null
        ? `<a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst>`
        : geom === "roundRect"
          ? `<a:avLst><a:gd name="adj" fmla="val 6500"/></a:avLst>`
          : `<a:avLst/>`;
    const fillXml = spec.fillHex
      ? `<a:solidFill><a:srgbClr val="${normalizeHexColor(spec.fillHex)}"/></a:solidFill>`
      : `<a:noFill/>`;
    const borderXml = spec.borderHex
      ? `<a:ln w="${Math.round(spec.borderWidthEmu || 12700)}"><a:solidFill><a:srgbClr val="${normalizeHexColor(spec.borderHex)}"/></a:solidFill></a:ln>`
      : `<a:ln><a:noFill/></a:ln>`;
    const insets = {
      l: spec.insets?.l ?? 182880,
      t: spec.insets?.t ?? 137160,
      r: spec.insets?.r ?? 182880,
      b: spec.insets?.b ?? 137160,
    };
    const anchor = spec.anchor || "t";
    const descrAttr = spec.descr ? ` descr="${xmlEscape(spec.descr)}"` : "";
    // A purely decorative shape is marked so a screen reader skips it (the PowerPoint 2019 "decorative" flag).
    const cNvPr = spec.decorative
      ? `<p:cNvPr id="${id}" name="${xmlEscape(spec.name || `Shape ${id}`)}"${descrAttr}><a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst></p:cNvPr>`
      : `<p:cNvPr id="${id}" name="${xmlEscape(spec.name || `Shape ${id}`)}"${descrAttr}/>`;
    const paragraphs = (spec.paragraphs?.length ? spec.paragraphs : [{ text: "", sizePt: 10 }])
      .map((p) => this.renderParagraphXml(p))
      .join("\n        ");

    return `<p:sp>
      <p:nvSpPr>
        ${cNvPr}
        ${spec.placeholder ? `<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` : `<p:cNvSpPr txBox="1"/>`}
        ${spec.placeholder ? `<p:nvPr><p:ph type="${spec.placeholder}"/></p:nvPr>` : `<p:nvPr/>`}
      </p:nvSpPr>
      <p:spPr>
        <a:xfrm>
          <a:off x="${x}" y="${y}"/>
          <a:ext cx="${cx}" cy="${cy}"/>
        </a:xfrm>
        <a:prstGeom prst="${geom}">${avLst}</a:prstGeom>
        ${fillXml}
        ${borderXml}
      </p:spPr>
      <p:txBody>
        <a:bodyPr wrap="square" lIns="${insets.l}" tIns="${insets.t}" rIns="${insets.r}" bIns="${insets.b}" anchor="${anchor}">
          <a:normAutofit/>
        </a:bodyPr>
        <a:lstStyle/>
        ${paragraphs}
      </p:txBody>
    </p:sp>`;
  }

  addShape(spec) {
    this.elementsXml.push(this.renderShapeXml(spec));
  }

  addCard(spec) {
    return this.addCards([spec])[0];
  }

  /** The largest body size (down to the 12 pt floor) at which a card's text fits its box. */
  cardBodyPt(spec) {
    const insets = spec.insets || CARD_INSETS;
    return fitParagraphStack(this.cardParagraphs(spec), { widthEmu: spec.cx - insets.l - insets.r, heightEmu: spec.cy - insets.t - insets.b, maxBodyPt: spec.maxBodyPt ?? 18 }).bodyPt;
  }

  /** Whether a card's text fits its box at the 12 pt floor (so a slide builder can drop or move content when it does not). */
  fitsAtFloor(spec) {
    const insets = spec.insets || CARD_INSETS;
    return fitParagraphStack(this.cardParagraphs(spec), { widthEmu: spec.cx - insets.l - insets.r, heightEmu: spec.cy - insets.t - insets.b, maxBodyPt: BODY_FLOOR }).fits;
  }

  /** The paragraphs a card holds: its heading (when it has one), then its own. */
  cardParagraphs(spec) {
    const paragraphs = [];
    if (spec.heading) {
      paragraphs.push({
        text: spec.heading,
        sizePt: spec.headingSizePt || 13.5,
        bold: true,
        isHeading: true,
        colorHex: spec.headingColorHex || this.deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceAfterPt: 8,
      });
    }
    if (Array.isArray(spec.paragraphs)) {
      paragraphs.push(...spec.paragraphs);
    }
    return paragraphs;
  }

  /**
   * Draw one card, or several side by side. Text is measured and set at the largest body size (up to `maxBodyPt`, 18 by
   * default) that fits, never under 12 pt; cards drawn together share one size so a pair reads as a pair. With `hug` a
   * card is only as tall as its text needs (never taller than `cy`), and cards drawn together share that height.
   * Returns each card's drawn height.
   */
  addCards(specs) {
    const plans = specs.map((spec) => {
      const insets = spec.insets || CARD_INSETS;
      const paragraphs = this.cardParagraphs(spec);
      const widthEmu = spec.cx - insets.l - insets.r;
      const fit = spec.fit === false ? null : fitParagraphStack(paragraphs, { widthEmu, heightEmu: spec.cy - insets.t - insets.b, maxBodyPt: spec.maxBodyPt ?? 18 });
      return { spec, insets, paragraphs, widthEmu, fit };
    });
    const fitted = plans.filter((plan) => plan.fit);
    const shared = fitted.length ? Math.min(...fitted.map((plan) => plan.fit.bodyPt)) : null;
    const drawn = plans.map((plan) => {
      const paragraphs = shared === null || !plan.fit ? plan.paragraphs : scaleParagraphs(plan.paragraphs, shared);
      return { plan, paragraphs, need: measureStackEmu(paragraphs, plan.widthEmu) + plan.insets.t + plan.insets.b };
    });
    const tallest = Math.max(...drawn.map((d) => d.need));
    return drawn.map(({ plan, paragraphs }) => {
      const { spec, insets } = plan;
      const cy = spec.hug ? Math.min(spec.cy, Math.max(spec.minCy ?? 731520, tallest)) : spec.cy;
      this.addShape({
        name: spec.name || spec.heading || "Card",
        x: spec.x,
        y: spec.y,
        cx: spec.cx,
        cy,
        geom: spec.geom || "roundRect",
        fillHex: spec.fillHex || COLORS.cardBg,
        borderHex: spec.borderHex || COLORS.border,
        borderWidthEmu: spec.borderWidthEmu || 12700,
        insets,
        anchor: spec.anchor || "t",
        paragraphs,
      });
      return cy;
    });
  }

  addPicture({ media, x, y, maxCx, maxCy, alt, caption }) {
    if (!media) return;
    const rId = this.registerImage(media);
    if (!rId) return;
    const captionReserve = caption ? 280000 : 0;
    const availCy = Math.max(457200, maxCy - captionReserve);
    const ratio = media.widthPx / Math.max(1, media.heightPx);
    let drawCx = maxCx;
    let drawCy = Math.round(drawCx / ratio);
    if (drawCy > availCy) {
      drawCy = availCy;
      drawCx = Math.round(drawCy * ratio);
    }
    const drawX = Math.round(x + (maxCx - drawCx) / 2);
    const drawY = Math.round(y + (availCy - drawCy) / 2);
    const id = this.allocateShapeId();

    this.elementsXml.push(`<p:pic>
      <p:nvPicPr>
        <p:cNvPr id="${id}" name="${xmlEscape(`Picture ${id}`)}" descr="${xmlEscape(alt || "Topic screenshot")}"/>
        <p:cNvPicPr>
          <a:picLocks noChangeAspect="1"/>
        </p:cNvPicPr>
        <p:nvPr/>
      </p:nvPicPr>
      <p:blipFill>
        <a:blip r:embed="${rId}"/>
        <a:stretch><a:fillRect/></a:stretch>
      </p:blipFill>
      <p:spPr>
        <a:xfrm>
          <a:off x="${Math.max(0, drawX)}" y="${Math.max(0, drawY)}"/>
          <a:ext cx="${Math.max(91440, drawCx)}" cy="${Math.max(91440, drawCy)}"/>
        </a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        <a:ln w="12700"><a:solidFill><a:srgbClr val="${COLORS.border}"/></a:solidFill></a:ln>
      </p:spPr>
    </p:pic>`);

    if (caption) {
      this.addShape({
        name: "Image Caption",
        x,
        y: y + availCy + 30000,
        cx: maxCx,
        cy: 240000,
        insets: { l: 45720, t: 0, r: 45720, b: 0 },
        paragraphs: [
          {
            text: truncateText(stripMarkdownFormatting(caption), 140),
            sizePt: 12,
            italic: true,
            colorHex: COLORS.muted,
            align: "ctr",
          },
        ],
      });
    }
  }

  /**
   * A screenshot in a white frame with its caption below: as large as the box allows at its own aspect ratio (never
   * cropped, never stretched), centered across the box, and top-aligned so a step list beside it starts on the same line.
   * Returns where the frame and its caption end, so a callout can sit underneath.
   */
  addScreenshot({ media, x, y, maxCx, maxCy, alt, caption }) {
    if (!media) return null;
    const rId = this.registerImage(media);
    if (!rId) return null;
    const pad = 76200;
    // The caption is set in full (never cut with an ellipsis) at the box's width, under the frame; the picture takes the rest.
    const plainCaption = caption ? stripMarkdownFormatting(caption) : "";
    const captionLines = plainCaption ? wrapText(plainCaption, maxCx - 91440, 12, FONT_BODY, { bold: 0.3 }).length : 0;
    const captionH = plainCaption ? 80000 + linesHeightEmu(captionLines, 12, FONT_BODY, 118000) : 0;
    const availCx = Math.max(457200, maxCx - pad * 2);
    const availCy = Math.max(457200, maxCy - captionH - pad * 2);
    const ratio = media.widthPx / Math.max(1, media.heightPx);
    let drawCx = availCx;
    let drawCy = Math.round(drawCx / ratio);
    if (drawCy > availCy) {
      drawCy = availCy;
      drawCx = Math.round(drawCy * ratio);
    }
    const frameCx = drawCx + pad * 2;
    const frameCy = drawCy + pad * 2;
    const frameX = Math.round(x + (maxCx - frameCx) / 2);
    this.addShape({
      name: "Screenshot Frame",
      x: frameX,
      y,
      cx: frameCx,
      cy: frameCy,
      fillHex: COLORS.cardBg,
      borderHex: COLORS.border,
      decorative: true,
      insets: { l: 0, t: 0, r: 0, b: 0 },
      paragraphs: [{ text: "", sizePt: 4 }],
    });
    const id = this.allocateShapeId();
    this.elementsXml.push(`<p:pic>
      <p:nvPicPr>
        <p:cNvPr id="${id}" name="${xmlEscape(`Screenshot ${id}`)}" descr="${xmlEscape(alt || caption || "Screenshot from the lab")}"/>
        <p:cNvPicPr>
          <a:picLocks noChangeAspect="1"/>
        </p:cNvPicPr>
        <p:nvPr/>
      </p:nvPicPr>
      <p:blipFill>
        <a:blip r:embed="${rId}"/>
        <a:stretch><a:fillRect/></a:stretch>
      </p:blipFill>
      <p:spPr>
        <a:xfrm>
          <a:off x="${frameX + pad}" y="${y + pad}"/>
          <a:ext cx="${Math.max(91440, drawCx)}" cy="${Math.max(91440, drawCy)}"/>
        </a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      </p:spPr>
    </p:pic>`);
    if (plainCaption) {
      this.addShape({
        name: "Image Caption",
        x,
        y: y + frameCy + 50000,
        cx: maxCx,
        cy: captionH - 50000,
        insets: { l: 45720, t: 0, r: 45720, b: 0 },
        paragraphs: [{ text: plainCaption, sizePt: 12, italic: true, colorHex: COLORS.muted, align: "ctr" }],
      });
    }
    return { x: frameX, y, cx: frameCx, cy: frameCy, bottom: y + frameCy + captionH };
  }

  addTable({
    x,
    y,
    cx,
    headers,
    rows,
    maxCy = 4700000,
    cellMaxChars = 260,
    colRatios = null,
    alt = "",
    sizes,
    minRowEmu,
  }) {
    const layout = tableLayout({ headers, rows, cx, maxCy, cellMaxChars, colRatios, ...(sizes ? { sizes } : {}), ...(minRowEmu ? { minRowEmu } : {}) });
    const { colCount, colWidths, allRows, heights, sizePt } = layout;
    const gridCols = colWidths.map((w) => `<a:gridCol w="${w}"/>`).join("");
    const totalCy = layout.total;
    const id = this.allocateShapeId();
    const descr = alt || `Table with columns ${(headers || []).map((h) => stripMarkdownFormatting(h)).filter(Boolean).join(", ")} and ${Math.max(0, allRows.length - 1)} rows.`;

    const rowsXml = allRows
      .map((cells, rIdx) => {
        const isHeader = rIdx === 0;
        const fillHex = isHeader
          ? this.deck.primaryFillHex
          : rIdx % 2 === 1
            ? COLORS.cardBg
            : COLORS.subtleBg;
        const textColor = isHeader ? COLORS.white : COLORS.body;
        const cellsXml = Array.from({ length: colCount }, (_v, cIdx) => {
          const pXml = this.renderParagraphXml({
            markdown: truncateText(cells[cIdx] ?? "", cellMaxChars),
            sizePt,
            bold: isHeader,
            colorHex: textColor,
            spaceAfterPt: 0,
            lineSpacingPct: TABLE_LINE_PCT,
          });
          return `<a:tc>
              <a:txBody>
                <a:bodyPr/>
                <a:lstStyle/>
                ${pXml}
              </a:txBody>
              <a:tcPr marL="${TABLE_CELL_MARGIN.l}" marR="${TABLE_CELL_MARGIN.r}" marT="${TABLE_CELL_MARGIN.t}" marB="${TABLE_CELL_MARGIN.b}" anchor="ctr">
                <a:lnL w="9525"><a:solidFill><a:srgbClr val="${COLORS.border}"/></a:solidFill></a:lnL>
                <a:lnR w="9525"><a:solidFill><a:srgbClr val="${COLORS.border}"/></a:solidFill></a:lnR>
                <a:lnT w="9525"><a:solidFill><a:srgbClr val="${COLORS.border}"/></a:solidFill></a:lnT>
                <a:lnB w="9525"><a:solidFill><a:srgbClr val="${COLORS.border}"/></a:solidFill></a:lnB>
                <a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill>
              </a:tcPr>
            </a:tc>`;
        }).join("\n            ");
        return `<a:tr h="${heights[rIdx]}">
            ${cellsXml}
          </a:tr>`;
      })
      .join("\n          ");

    this.elementsXml.push(`<p:graphicFrame>
      <p:nvGraphicFramePr>
        <p:cNvPr id="${id}" name="${xmlEscape(`Table ${id}`)}" descr="${xmlEscape(descr)}"/>
        <p:cNvGraphicFramePr>
          <a:graphicFrameLocks noGrp="1"/>
        </p:cNvGraphicFramePr>
        <p:nvPr/>
      </p:nvGraphicFramePr>
      <p:xfrm>
        <a:off x="${Math.round(x)}" y="${Math.round(y)}"/>
        <a:ext cx="${Math.round(cx)}" cy="${Math.round(totalCy)}"/>
      </p:xfrm>
      <a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
          <a:tbl>
            <a:tblPr firstRow="1" bandRow="1"/>
            <a:tblGrid>${gridCols}</a:tblGrid>
            ${rowsXml}
          </a:tbl>
        </a:graphicData>
      </a:graphic>
    </p:graphicFrame>`);
    return totalCy;
  }

  renderXml() {
    const bgHex = normalizeHexColor(this.meta.bgHex || COLORS.canvasBg);
    const bodyShapes = [...this.chromeXml, ...this.elementsXml, ...this.trailingXml].join("\n      ");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill>
        <a:effectLst/>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
      ${bodyShapes}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr>
    <a:masterClrMapping/>
  </p:clrMapOvr>
</p:sld>`;
  }

  renderRelsXml(notesSlideNum = null) {
    const rels = [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
    ];
    for (const [url, rId] of this.hyperlinksByUrl.entries()) {
      rels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(url)}" TargetMode="External"/>`
      );
    }
    for (const { rId, mediaEntry } of this.imagesByMediaIndex.values()) {
      rels.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaEntry.fileName}"/>`
      );
    }
    if (notesSlideNum) {
      rels.push(
        `<Relationship Id="rIdNotes${notesSlideNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${notesSlideNum}.xml"/>`
      );
    }
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${rels.join("\n  ")}
</Relationships>`;
  }

  renderNotesXml(slideNumber) {
    const paragraphsXml =
      this.notesParagraphs.length > 0
        ? this.notesParagraphs
            .map((p) => {
              const runs = [];
              if (p.bullet) {
                runs.push(
                  `<a:r><a:rPr lang="en-US" sz="1100" b="1" dirty="0"/><a:t>• </a:t></a:r>`
                );
              }
              if (p.heading) {
                const sep = p.text ? " " : "";
                runs.push(
                  `<a:r><a:rPr lang="en-US" sz="1100" b="1" dirty="0"/><a:t>${xmlEscape(
                    `${p.heading}${sep}`
                  )}</a:t></a:r>`
                );
              }
              if (p.text) {
                runs.push(
                  `<a:r><a:rPr lang="en-US" sz="1100" dirty="0"/><a:t>${xmlEscape(
                    p.text
                  )}</a:t></a:r>`
                );
              }
              return `<a:p>
            <a:pPr algn="l" spcAft="400"><a:spcAft><a:spcPts val="400"/></a:spcAft></a:pPr>
            ${runs.join("\n            ")}
          </a:p>`.replace(
                `<a:pPr algn="l" spcAft="400"><a:spcAft><a:spcPts val="400"/></a:spcAft></a:pPr>`,
                `<a:pPr algn="l"><a:spcAft><a:spcPts val="400"/></a:spcAft></a:pPr>`
              );
            })
            .join("\n          ")
        : `<a:p><a:endParaRPr lang="en-US"/></a:p>`;

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr>
        <p:cNvPr id="1" name=""/>
        <p:cNvGrpSpPr/>
        <p:nvPr/>
      </p:nvGrpSpPr>
      <p:grpSpPr>
        <a:xfrm>
          <a:off x="0" y="0"/>
          <a:ext cx="0" cy="0"/>
          <a:chOff x="0" y="0"/>
          <a:chExt cx="0" cy="0"/>
        </a:xfrm>
      </p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Slide Image Placeholder 1"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="sldImg"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="685800" y="685800"/>
            <a:ext cx="5486400" cy="3086100"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="3" name="Notes Placeholder 2"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="body" idx="1"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="685800" y="4000500"/>
            <a:ext cx="5486400" cy="4343400"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/>
          <a:lstStyle/>
          ${paragraphsXml}
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="4" name="Slide Number Placeholder 3"/>
          <p:cNvSpPr>
            <a:spLocks noGrp="1"/>
          </p:cNvSpPr>
          <p:nvPr>
            <p:ph type="sldNum" sz="quarter" idx="10"/>
          </p:nvPr>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm>
            <a:off x="3884613" y="8685213"/>
            <a:ext cx="2287587" cy="457200"/>
          </a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="b"/>
          <a:lstStyle/>
          <a:p>
            <a:fld id="{7F8B6D52-4A9E-4B1D-9C1E-2A4F8E3C0010}" type="slidenum">
              <a:rPr lang="en-US" smtClean="0"/>
              <a:t>${slideNumber}</a:t>
            </a:fld>
            <a:endParaRPr lang="en-US"/>
          </a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr>
    <a:masterClrMapping/>
  </p:clrMapOvr>
</p:notes>`;
  }

  renderNotesRelsXml(slideNumber) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNumber}.xml"/>
</Relationships>`;
  }
}

// ── The lab deck's own header and master ──────────────────────────────────────
//
// A lab slide has a small letter-spaced eyebrow (the section and its minutes), a status pill at the right, a 28 pt takeaway
// title (26 or 24 pt on two lines, never shortened without keeping the full text), and no divider. The title is a real
// title placeholder, so the slide has a name in the outline and for a screen reader. `slide.top` is where content starts.
const LAB_TITLE_STEPS = [
  { sizePt: 28, spacingPct: 100000, maxLines: 1 },
  { sizePt: 26, spacingPct: 95000, maxLines: 2 },
  { sizePt: 24, spacingPct: 95000, maxLines: 2 },
];
const LAB_TITLE_Y = 500000;
const LAB_TITLE_LIMIT = 1400000;
const LAB_BODY_TOP_MIN = 1180000;
const LAB_BODY_GAP = 140000;
const LAB_TITLE_PLACEHOLDER_TEXT = "Click to edit Master title style";

class LabSlide extends SlideBuilder {
  constructor(deck, meta = {}) {
    super(deck, meta);
    // The footer names the lab and the topic in full; when that is too long for the line, the shorter form is used, and
    // only then are words dropped (never an ellipsis in the middle of the footer).
    const branding = deck.footerText || deck.organizationName || "";
    const limit = Math.min(76, 115 - (branding ? branding.length + 5 : 0));
    const candidates = [meta.footerContext, meta.footerShort].filter(Boolean);
    const fit = candidates.find((c) => c.length <= limit);
    if (fit) this.meta.footerContext = fit;
    else if (candidates.length) this.meta.footerContext = candidates[candidates.length - 1].split(" ").reduce((acc, w) => (`${acc} ${w}`.trim().length <= limit ? `${acc} ${w}`.trim() : acc), "");
  }

  buildStandardHeader() {
    this.top = LAB_BODY_TOP_MIN;
    this.chromeXml.push(
      this.renderShapeXml({
        name: "Brand Bar",
        decorative: true,
        x: 0,
        y: 0,
        cx: SLIDE_CX,
        cy: 68580,
        fillHex: this.deck.primaryBrandHex,
        paragraphs: [{ text: "", sizePt: 4 }],
      }),
    );
    if (this.deck.secondaryHex) {
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Brand Bar Secondary",
          decorative: true,
          x: 0,
          y: 68580,
          cx: SLIDE_CX,
          cy: 27432,
          fillHex: this.deck.secondaryHex,
          paragraphs: [{ text: "", sizePt: 2 }],
        }),
      );
    }
    if (this.meta.kicker) {
      const kickerW = this.meta.badge ? 8300000 : 10900000;
      const kicker = fitSingleLine({ text: String(this.meta.kicker).toUpperCase(), fontName: FONT_HEADING, widthEmu: kickerW - 400000, sizes: [11, 10] });
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Kicker",
          x: 640080,
          y: 215000,
          cx: kickerW,
          cy: 230000,
          paragraphs: [{ text: kicker.text, sizePt: kicker.sizePt, bold: true, colorHex: this.deck.primaryHex, font: FONT_HEADING, tracking: 80 }],
          insets: { l: 0, t: 0, r: 0, b: 0 },
        }),
      );
    }
    if (this.meta.badge) {
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Badge",
          x: SLIDE_CX - 640080 - 2500000,
          y: 190000,
          cx: 2500000,
          cy: 280000,
          geom: "roundRect",
          adj: 50000,
          fillHex: this.deck.primaryTintHex,
          borderHex: this.deck.primaryBorderHex,
          align: "ctr",
          anchor: "ctr",
          paragraphs: [{ text: this.meta.badge, sizePt: 10, bold: true, colorHex: this.deck.primaryDarkHex, align: "ctr" }],
          insets: { l: 68580, t: 22860, r: 68580, b: 22860 },
        }),
      );
    }
    if (this.meta.title) {
      const fit = fitHeading({
        text: sanitizeXmlChars(String(this.meta.title)),
        fontName: FONT_HEADING,
        widthEmu: SLIDE_CX - 1280160,
        maxHeightEmu: LAB_TITLE_LIMIT - LAB_TITLE_Y,
        steps: LAB_TITLE_STEPS,
      });
      if (fit.shortened) this.shortenedTitle = fit.fullText;
      this.top = Math.max(LAB_BODY_TOP_MIN, LAB_TITLE_Y + fit.heightEmu + LAB_BODY_GAP);
      this.chromeXml.push(
        this.renderShapeXml({
          name: "Slide Title",
          placeholder: "title",
          descr: fit.shortened ? fit.fullText : undefined,
          x: 640080,
          y: LAB_TITLE_Y,
          cx: SLIDE_CX - 1280160,
          cy: fit.heightEmu,
          anchor: "t",
          paragraphs: [{ text: fit.text, sizePt: fit.sizePt, bold: true, colorHex: COLORS.ink, font: FONT_HEADING, lineSpacingPct: fit.spacingPct, spaceAfterPt: 0 }],
          insets: { l: 0, t: 0, r: 0, b: 0 },
        }),
      );
    }
  }
}

class LabDeck extends PptxDeckAssembler {
  createSlide(meta = {}) {
    const slide = new LabSlide(this, meta);
    this.slides.push(slide);
    return slide;
  }

  renderSlideMasterXml() {
    return super.renderSlideMasterXml().replace(
      /(<\/p:grpSpPr>)(\s*<\/p:spTree>)/,
      `$1
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="640080" y="${LAB_TITLE_Y}"/><a:ext cx="${SLIDE_CX - 1280160}" cy="${LAB_TITLE_LIMIT - LAB_TITLE_Y}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${LAB_TITLE_PLACEHOLDER_TEXT}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody>
      </p:sp>$2`,
    );
  }

  renderSlideLayoutXml() {
    return super.renderSlideLayoutXml()
      .replace('type="blank"', 'type="titleOnly"')
      .replace('<p:cSld name="Blank">', '<p:cSld name="Title Only">')
      .replace(
        /(<\/p:grpSpPr>)(\s*<\/p:spTree>)/,
        `$1
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${LAB_TITLE_PLACEHOLDER_TEXT}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody>
      </p:sp>$2`,
      );
  }
}

/**
 * Append a complete, instructor-ready multi-slide training & walkthrough
 * sequence for a topic into a `PptxDeckAssembler`.
 */
function appendStructuredTopicSlides(deck, parsedTopic, topicHints = {}) {
  const { meta } = parsedTopic;
  const training = resolveTopicTrainingDigest(parsedTopic, topicHints);
  const stepBadge = meta.stepLabel || "Lab Topic";
  const footerContext = `${meta.labTitle}${meta.stepLabel ? ` • ${meta.stepLabel}` : ""} — ${meta.topicTitle}`;
  const fullContentCx = SLIDE_CX - 1280160;
  const colCx = Math.floor((fullContentCx - 228600) / 2);
  const rightColX = 640080 + colCx + 228600;

  // 1. Topic Title & Learning Objectives Slide
  const titleSlide = deck.createSlide({
    isHero: true,
    bgHex: COLORS.cardBg,
    footerContext,
  });

  titleSlide.addShape({
    name: "Hero Brand Top Bar",
    decorative: true,
    x: 0,
    y: 0,
    cx: SLIDE_CX,
    cy: 114300,
    fillHex: deck.primaryBrandHex,
    paragraphs: [{ text: "", sizePt: 4 }],
  });

  const heroSummary =
    training.capabilitySummary ||
    parsedTopic.whatYouAreDoing[0] ||
    training.whyItMatters ||
    "";
  const hero = fitHeroPanel({
    labLine: meta.labTitle.toUpperCase(),
    badgeLine: `${stepBadge}  •  ${training.availabilityBadge || "Generally Available"}`,
    title: meta.topicTitle,
    subtitle: deck.coverSubtitle ? truncateText(deck.coverSubtitle, 160) : "",
    summary: heroSummary,
    widthEmu: fullContentCx - 640080,
    heightEmu: 2420000 - 228600 - 205740,
    logoClearEmu: deck.logoMedia ? HERO_LOGO_CLEAR : 0,
  });
  titleSlide.addShape({
    name: "Hero Accent Panel",
    x: 640080,
    y: 280000,
    cx: fullContentCx,
    cy: 2420000,
    geom: "roundRect",
    fillHex: COLORS.canvasBg,
    borderHex: deck.primaryBorderHex,
    insets: { l: 320040, t: 228600, r: 320040, b: 205740 },
    paragraphs: [
      {
        text: hero.lab.text,
        sizePt: hero.lab.sizePt,
        bold: true,
        colorHex: deck.primaryHex,
        font: FONT_HEADING,
        spaceAfterPt: 4,
      },
      {
        text: hero.badge.text,
        sizePt: hero.badge.sizePt,
        bold: true,
        colorHex: deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceAfterPt: 4,
      },
      {
        text: hero.title.text,
        sizePt: hero.title.sizePt,
        bold: true,
        colorHex: COLORS.ink,
        font: FONT_HEADING,
        spaceAfterPt: 8,
      },
      ...(deck.coverSubtitle
        ? [
            {
              text: truncateText(deck.coverSubtitle, 160),
              sizePt: 13,
              italic: true,
              colorHex: COLORS.muted,
              spaceAfterPt: 6,
            },
          ]
        : []),
      ...(hero.summaryChars
        ? [
            {
              markdown: truncateText(heroSummary, hero.summaryChars),
              sizePt: 14,
              colorHex: COLORS.body,
              spaceAfterPt: 4,
            },
          ]
        : []),
    ],
  });

  if (deck.logoMedia) {
    titleSlide.addPicture({
      media: deck.logoMedia,
      x: SLIDE_CX - 2560000,
      y: 380000,
      maxCx: 1600000,
      maxCy: 560000,
      alt: deck.organizationName || "Organization logo",
    });
  }

  titleSlide.addCard({
    name: "Learning Objectives Card",
    heading: "Learning Objectives — What You Will Master",
    x: 640080,
    y: 2840000,
    cx: fullContentCx,
    cy: 2260000,
    maxBodyPt: 17,
    fillHex: deck.primaryTintHex,
    borderHex: deck.primaryBorderHex,
    insets: { l: 251460, t: 160020, r: 251460, b: 160020 },
    paragraphs: (training.learningObjectives || []).slice(0, 4).map((obj) => ({
      markdown: truncateText(obj, 260),
      sizePt: 12,
      bulletChar: "•",
      bulletColorHex: deck.primaryHex,
      spaceAfterPt: 6,
    })),
  });

  const metaCards = [
    {
      label: "PRODUCT(S)",
      value: meta.products || training.productLabel || "Microsoft Copilot Studio",
    },
    {
      label: "LEVEL & TIER",
      value: `${meta.levelText || "Hands-On"}${
        training.availabilityBadge ? ` • ${training.availabilityBadge}` : ""
      }`,
    },
    { label: "ESTIMATED TIME", value: meta.estimatedTime || "Self-paced" },
    {
      label: "SCENARIO / AGENT",
      value: meta.agentName || training.domainLabel || meta.moduleText || stepBadge,
    },
  ];
  const cardGap = 182880;
  const singleCardCx = Math.floor(
    (fullContentCx - cardGap * (metaCards.length - 1)) / metaCards.length
  );
  titleSlide.addCards(
    metaCards.map((chip, i) => ({
      name: `Metadata ${chip.label}`,
      x: 640080 + i * (singleCardCx + cardGap),
      y: 5300000,
      cx: singleCardCx,
      cy: 1020000,
      maxBodyPt: 15,
      fillHex: COLORS.cardBg,
      borderHex: COLORS.border,
      insets: { l: 160020, t: 114300, r: 160020, b: 91440 },
      paragraphs: [
        {
          text: chip.label,
          sizePt: 11,
          minPt: 11,
          bold: true,
          colorHex: COLORS.muted,
          font: FONT_HEADING,
          tracking: 60,
          spaceAfterPt: 4,
        },
        {
          text: truncateText(chip.value, 44),
          sizePt: 14,
          colorHex: COLORS.ink,
        },
      ],
    }))
  );

  titleSlide.setNotes([
    `FACILITATOR PACING CUE: Target ${meta.estimatedTime || "~15 min"} total for ${stepBadge} (${meta.topicTitle}). Spend 3–5 minutes on live framing and walkthrough orientation before releasing attendees for hands-on configuration.`,
    `OPENING HOOK (WHY LEARNERS CARE): ${
      training.whyItMatters ||
      heroSummary ||
      `Show how ${meta.topicTitle} moves an enterprise AI solution from prototype behavior to reliable, auditable runtime execution.`
    }`,
    `LIVE FRAMING TALKING POINTS:`,
    `- Anchor ${meta.topicTitle} inside ${meta.agentName || training.domainLabel || "the workshop agent"} on ${meta.products || training.productLabel || "Microsoft Copilot Studio"}.`,
    ...(training.learningObjectives || []).slice(0, 3).map((obj) => `- Outcome checkpoint: ${obj}`),
    `COACHING TIP: Confirm everyone has their browser zoomed to 100%–125% and their target environment selected before advancing to the architecture slide.`,
    ...hero.notes,
  ]);

  // 2. Core Concepts: What It Is & How It Works
  const conceptsSlide = deck.createSlide({
    kicker: `${stepBadge} • CORE CONCEPTS & ARCHITECTURE`,
    badge: training.conceptName || meta.estimatedTime || "How It Works",
    title: `${meta.topicTitle} — Core Concepts & How It Works`,
    footerContext,
  });

  const leftMentalModelParas = [];
  if (training.whyItMatters) {
    leftMentalModelParas.push({
      text: "Why This Capability Matters",
      sizePt: 12.5,
      bold: true,
      colorHex: deck.primaryDarkHex,
      font: FONT_HEADING,
      spaceAfterPt: 4,
    });
    leftMentalModelParas.push({
      markdown: truncateText(training.whyItMatters, 520),
      sizePt: 11.5,
      colorHex: COLORS.body,
      spaceAfterPt: 8,
    });
  }
  if (Array.isArray(training.architectureFlow) && training.architectureFlow.length > 0) {
    leftMentalModelParas.push({
      text: "Runtime Execution Lifecycle",
      sizePt: 12,
      bold: true,
      colorHex: deck.primaryDarkHex,
      font: FONT_HEADING,
      spaceBeforePt: 4,
      spaceAfterPt: 4,
    });
    training.architectureFlow.slice(0, 4).forEach((stage, idx) => {
      leftMentalModelParas.push({
        prefix: `${idx + 1}. `,
        prefixColorHex: deck.primaryHex,
        markdown: truncateText(stage, 210),
        sizePt: 10.5,
        colorHex: COLORS.body,
        spaceAfterPt: 4,
      });
    });
  }

  const mentalCard = {
    name: "Mental Model Card",
    x: 640080,
    y: 1220000,
    cx: colCx,
    cy: 4980000,
    hug: true,
    fillHex: COLORS.cardBg,
    borderHex: COLORS.border,
    paragraphs:
      leftMentalModelParas.length > 0
        ? leftMentalModelParas
        : [{ text: meta.topicTitle, sizePt: 13, colorHex: COLORS.body }],
  };

  const primaryCoreConcepts = (training.coreConcepts || []).slice(0, 4);
  const rightConceptParas = [];
  if (primaryCoreConcepts.length > 0) {
    for (const c of primaryCoreConcepts) {
      rightConceptParas.push({
        markdown: truncateText(c, 340),
        sizePt: 11.5,
        bulletChar: "•",
        bulletColorHex: deck.primaryHex,
        spaceAfterPt: 7,
      });
    }
  } else {
    rightConceptParas.push({
      markdown: `Configure **${meta.topicTitle}** in **${meta.products || training.productLabel || "your lab environment"}** and verify runtime behavior before moving to downstream modules.`,
      sizePt: 12,
      bulletChar: "•",
      bulletColorHex: deck.primaryHex,
      spaceAfterPt: 8,
    });
  }
  if (parsedTopic.provenance) {
    rightConceptParas.push({
      markdown: truncateText(parsedTopic.provenance, 220),
      sizePt: 10,
      italic: true,
      colorHex: COLORS.muted,
      spaceBeforePt: 4,
    });
  }

  conceptsSlide.addCards([
    mentalCard,
    {
      name: "Core Mechanics Card",
      heading: "Core Mechanics & Platform Concepts",
      x: rightColX,
      y: 1220000,
      cx: colCx,
      cy: 4980000,
      hug: true,
      fillHex: deck.primaryTintHex,
      borderHex: deck.primaryBorderHex,
      paragraphs: rightConceptParas,
    },
  ]);

  conceptsSlide.setNotes([
    `PACING & TEACHING GOAL: Spend ~2 minutes building the mental model for ${meta.topicTitle} before attendees start clicking in the portal.`,
    `ARCHITECTURE WALKTHROUGH:`,
    ...(Array.isArray(training.architectureFlow) && training.architectureFlow.length > 0
      ? training.architectureFlow.slice(0, 4).map((stage, idx) => `- Stage ${idx + 1}: ${stage}`)
      : [
          `- Trace how user input enters ${meta.products || training.productLabel || "the agent"}, invokes ${meta.topicTitle}, and returns a grounded response.`,
        ]),
    `KEY CONCEPTS TO EMPHASIZE:`,
    ...primaryCoreConcepts.slice(0, 3).map((c) => `- ${c}`),
    `COACHING CALLOUT: Pause for 15 seconds and ask if any attendee uses a different term for this capability in another Microsoft AI surface before moving on.`,
  ]);

  // 2b. Microsoft Learn Deep-Dive Takeaways & Additional Concepts Slide(s)
  // A line that is only a label, a figure caption, or a bare link is not a takeaway; the figures and links are shown on their own slides.
  const isTakeaway = (text) => {
    const raw = String(text || "").trim();
    const plain = stripMarkdownFormatting(raw);
    if (!raw || /^\[[^\]]+\]\([^)]+\)\.?$/.test(raw) || /^Figure\s+\d/i.test(plain)) return false;
    return plain.split(/\s+/).filter(Boolean).length >= 6;
  };
  const tidyLine = tidySentence;
  const deepDiveEntries = [];
  for (const extraConcept of (training.coreConcepts || []).slice(4)) {
    if (isTakeaway(extraConcept)) deepDiveEntries.push({ kind: "concept", markdown: tidyLine(extraConcept) });
  }
  for (const takeaway of training.learnTakeaways || []) {
    if (!takeaway?.summary) continue;
    deepDiveEntries.push({
      kind: "learn",
      title: takeaway.title || "Microsoft Learn",
      summary: takeaway.summary,
      url: takeaway.url || null,
    });
  }
  if (parsedTopic.fromTheDocs && deepDiveEntries.length === 0) {
    deepDiveEntries.push({
      kind: "quote",
      markdown: parsedTopic.fromTheDocs,
    });
  }

  if (deepDiveEntries.length > 0) {
    const showHeadingsStrip = Array.isArray(training.docHeadings) && training.docHeadings.length > 0;
    const takeawayCardCy = showHeadingsStrip ? 4040000 : 4980000;
    const takeawayParagraph = (entry) => {
      if (entry.kind === "learn") {
        const linkSuffix = entry.url ? ` ([Learn](${entry.url}))` : "";
        return {
          markdown: `**${truncateText(entry.title, 88)}:** ${truncateText(entry.summary, 400)}${linkSuffix}`,
          sizePt: 12,
          bulletChar: "•",
          bulletColorHex: deck.primaryHex,
          spaceAfterPt: 10,
        };
      }
      return {
        markdown: truncateText(entry.markdown, 420),
        sizePt: 12,
        bulletChar: "•",
        bulletColorHex: deck.primaryHex,
        spaceAfterPt: 10,
      };
    };
    const deepDiveChunks = packByFit(deepDiveEntries, (entry) => [takeawayParagraph(entry)], {
      widthEmu: fullContentCx - CARD_INSETS.l - CARD_INSETS.r,
      heightEmu: takeawayCardCy - CARD_INSETS.t - CARD_INSETS.b - 380000,
      comfortPt: 16,
      maxPerChunk: 5,
    });
    deepDiveChunks.forEach((chunk, dIdx) => {
      const pageSuffix = deepDiveChunks.length > 1 ? ` (${dIdx + 1} of ${deepDiveChunks.length})` : "";
      const learnSlide = deck.createSlide({
        kicker: `${stepBadge} • MICROSOFT LEARN INSIGHTS & KEY CONCEPTS`,
        badge:
          deepDiveChunks.length > 1
            ? `Insights (${dIdx + 1}/${deepDiveChunks.length})`
            : "Microsoft Learn",
        title: `${meta.topicTitle} — Essential Topic Takeaways${pageSuffix}`,
        footerContext,
      });

      const takeawayHeight = learnSlide.addCard({
        name: "Learn Takeaways Card",
        heading: "Important Facts & Guidance from Official Documentation",
        x: 640080,
        y: 1220000,
        cx: fullContentCx,
        cy: takeawayCardCy,
        hug: true,
        minCy: 2400000,
        fillHex: COLORS.cardBg,
        borderHex: COLORS.border,
        paragraphs: chunk.map(takeawayParagraph),
      });

      if (showHeadingsStrip && dIdx === 0) {
        learnSlide.addCard({
          name: "Documentation Topics Strip",
          x: 640080,
          y: 1220000 + takeawayHeight + 150000,
          cx: fullContentCx,
          cy: 820000,
          hug: true,
          fillHex: COLORS.subtleBg,
          borderHex: COLORS.border,
          insets: { l: 182880, t: 102870, r: 182880, b: 91440 },
          maxBodyPt: 14,
          paragraphs: [
            {
              markdown: `**Key Documentation Sections:** ${training.docHeadings
                .slice(0, 6)
                .map((h) => truncateText(h, 48))
                .join("  •  ")}`,
              sizePt: 12,
              colorHex: COLORS.muted,
            },
          ],
        });
      }

      learnSlide.setNotes([
        `MICROSOFT LEARN DEEP-DIVE CUE: Highlight 1–2 official documentation facts rather than reading every bullet verbatim.`,
        ...chunk.map((entry) =>
          entry.kind === "learn"
            ? `- ${entry.title}: ${entry.summary}${entry.url ? ` (Source: ${entry.url})` : ""}`
            : `- Key takeaway: ${entry.markdown}`
        ),
        `FACILITATOR TIP: Remind attendees that portal blade names evolve across release waves; the linked Microsoft Learn articles remain the authoritative source post-workshop.`,
      ]);
    });
  }

  // 3. Design Best Practices, Use Cases & Scenario Application
  const hasPracticesOrScenario =
    Boolean(training.whenToUse) ||
    (training.bestPractices && training.bestPractices.length > 0) ||
    Boolean(training.inYourScenario) ||
    Boolean(parsedTopic.sharepointSite) ||
    (training.surfaceComparisons?.notes?.length || 0) > 0;

  if (hasPracticesOrScenario) {
    const practiceSlide = deck.createSlide({
      kicker: `${stepBadge} • BEST PRACTICES & SCENARIO DESIGN`,
      badge: "Design Guidance",
      title: `${meta.topicTitle} — When to Use It & Design Best Practices`,
      footerContext,
    });

    const leftPracticeParas = [];
    if (training.whenToUse) {
      leftPracticeParas.push({
        text: "When to Use This Capability",
        sizePt: 12.5,
        bold: true,
        colorHex: deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceAfterPt: 4,
      });
      leftPracticeParas.push({
        markdown: truncateText(tidySentence(training.whenToUse), 360),
        sizePt: 11.5,
        colorHex: COLORS.body,
        spaceAfterPt: 8,
      });
    }
    const bestPracticeList = (training.bestPractices || []).slice(0, 4);
    if (bestPracticeList.length > 0) {
      leftPracticeParas.push({
        text: "Implementation Best Practices",
        sizePt: 12,
        bold: true,
        colorHex: deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceBeforePt: 2,
        spaceAfterPt: 4,
      });
      for (const bp of bestPracticeList) {
        leftPracticeParas.push({
          markdown: truncateText(tidySentence(bp), 320),
          sizePt: 11,
          bulletChar: "•",
          bulletColorHex: deck.primaryHex,
          spaceAfterPt: 6,
        });
      }
    }

    const practiceCard = {
      name: "Best Practices Card",
      x: 640080,
      y: 1220000,
      cx: colCx,
      cy: 4980000,
      hug: true,
      fillHex: COLORS.cardBg,
      borderHex: COLORS.border,
      paragraphs:
        leftPracticeParas.length > 0
          ? leftPracticeParas
          : [
              {
                markdown: `Use **${meta.topicTitle}** when building modular, enterprise-ready agent workflows with explicit validation checkpoints.`,
                sizePt: 12,
                colorHex: COLORS.body,
              },
            ],
    };
    // A wide brand font can make this card too tall even at the 12 pt floor; the last best practices then give way (all of
    // them stay in the speaker notes) rather than running off the card.
    while (leftPracticeParas.length > 3 && leftPracticeParas[leftPracticeParas.length - 1].bulletChar && !practiceSlide.fitsAtFloor(practiceCard)) {
      leftPracticeParas.pop();
    }

    const rightScenarioParas = [];
    const scenarioBody =
      training.inYourScenario ||
      `Apply **${meta.topicTitle}** directly in **${
        meta.agentName || training.domainLabel || "your lab scenario"
      }** so learners experience realistic prompts, enterprise data boundaries, and end-to-end verification.`;
    rightScenarioParas.push({
      text: "In Your Lab Scenario",
      sizePt: 12.5,
      bold: true,
      colorHex: deck.primaryDarkHex,
      font: FONT_HEADING,
      spaceAfterPt: 4,
    });
    rightScenarioParas.push({
      markdown: truncateText(scenarioBody, 420),
      sizePt: 11.5,
      colorHex: COLORS.body,
      spaceAfterPt: 8,
    });

    if (parsedTopic.sharepointSite) {
      rightScenarioParas.push({
        text: "Target SharePoint Site",
        sizePt: 12,
        bold: true,
        colorHex: deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceBeforePt: 4,
        spaceAfterPt: 3,
      });
      rightScenarioParas.push({
        markdown: truncateText(parsedTopic.sharepointSite, 340),
        sizePt: 11,
        colorHex: COLORS.body,
        spaceAfterPt: 8,
      });
    }

    const surfaceNotes = (training.surfaceComparisons?.notes || []).slice(0, 2);
    if (surfaceNotes.length > 0) {
      rightScenarioParas.push({
        text: "Platform & Surface Notes",
        sizePt: 12,
        bold: true,
        colorHex: deck.primaryDarkHex,
        font: FONT_HEADING,
        spaceBeforePt: 4,
        spaceAfterPt: 4,
      });
      for (const note of surfaceNotes) {
        rightScenarioParas.push({
          markdown: truncateText(note, 280),
          sizePt: 10.5,
          bulletChar: "•",
          bulletColorHex: deck.primaryHex,
          spaceAfterPt: 5,
        });
      }
    }

    practiceSlide.addCards([
      practiceCard,
      {
        name: "Scenario Application Card",
        x: rightColX,
        y: 1220000,
        cx: colCx,
        cy: 4980000,
        hug: true,
        fillHex: deck.primaryTintHex,
        borderHex: deck.primaryBorderHex,
        paragraphs: rightScenarioParas,
      },
    ]);

    practiceSlide.setNotes([
      `DESIGN COACHING CUE: Connect recommended design patterns directly to ${meta.agentName || training.domainLabel || "the customer scenario"}.`,
      ...(training.whenToUse ? [`WHEN TO USE IT: ${training.whenToUse}`] : []),
      `BEST-PRACTICE TALKING POINTS:`,
      ...bestPracticeList.map((bp) => `- ${bp}`),
      ...(parsedTopic.sharepointSite
        ? [
            `SHAREPOINT GROUNDING REMINDER: Verify attendees use ${parsedTopic.sharepointSite} and confirm signed-in test accounts have at least Read access so delegated ACL trimming returns citations.`,
          ]
        : []),
    ]);
  }

  // 3b. Cross-Harness Surface Comparison Table Slide (when applicable)
  const surfaceRows = training.surfaceComparisons?.rows || [];
  if (surfaceRows.length >= 2) {
    const surfaceSlide = deck.createSlide({
      kicker: `${stepBadge} • SURFACE & HARNESS COMPARISON`,
      badge: "Cross-Platform",
      title: `${meta.topicTitle} — ${truncateText(
        training.surfaceComparisons.conceptTitle || "Across Microsoft AI Surfaces",
        58
      )}`,
      footerContext,
    });
    surfaceSlide.addTable({
      x: 640080,
      y: 1260000,
      cx: fullContentCx,
      headers: ["Surface / Harness", "Terminology & Support", "How It Works & Key Limits"],
      rows: surfaceRows.slice(0, 5),
      colRatios: [0.22, 0.28, 0.5],
      cellMaxChars: 260,
    });
    surfaceSlide.setNotes([
      `CROSS-HARNESS COACHING CUE: Attendees with M365 Copilot, Copilot Studio, or Microsoft Foundry backgrounds often map the same concept to different UI labels.`,
      ...surfaceRows
        .slice(0, 4)
        .map((row) => `- ${row[0]}: ${row[1]} — ${row[2]}`),
      `PACING TIP: Spend 60 seconds clarifying which column applies to today's lab harness so learners do not hunt for settings from another portal.`,
    ]);
  }

  // 4. Availability and cautions. The administrator's own settings for a topic (data policies, connectors,
  // environment, tenant) are in the Administrator setup guide and never appear in a learner deck.
  const guardrails = training.guardrails || [];
  if (training.availabilityGuidance || guardrails.length > 0) {
    const govSlide = deck.createSlide({
      kicker: `${stepBadge} • AVAILABILITY & CAUTIONS`,
      badge: training.availabilityBadge || "Availability",
      title: `${meta.topicTitle} — Availability & Cautions`,
      footerContext,
    });

    const guardrailParas = [];
    if (training.availabilityGuidance) {
      guardrailParas.push({
        markdown: `**Availability (${training.availabilityBadge || "GA"}):** ${truncateText(
          training.availabilityGuidance,
          320
        )}`,
        sizePt: 11.5,
        colorHex: COLORS.body,
        spaceAfterPt: 8,
      });
    }
    for (const g of guardrails.slice(0, 5)) {
      guardrailParas.push({
        markdown: truncateText(g, 340),
        sizePt: 11.5,
        bulletChar: "•",
        bulletColorHex: COLORS.warnAccent,
        spaceAfterPt: 7,
      });
    }
    govSlide.addCard({
      name: "Cautions Card",
      heading: "Cautions, Quotas & Availability",
      headingColorHex: COLORS.warnAccent,
      x: 640080,
      y: 1220000,
      cx: fullContentCx,
      cy: 4980000,
      hug: true,
      minCy: 2400000,
      fillHex: COLORS.warnBg,
      borderHex: COLORS.warnBorder,
      paragraphs: guardrailParas,
    });

    govSlide.setNotes([
      ...(training.availabilityGuidance
        ? [`RELEASE TIER (${training.availabilityBadge || "GA"}): ${training.availabilityGuidance}`]
        : []),
      ...guardrails.slice(0, 2).map((g) => `- Caution: ${g}`),
      `If something in this topic is not available to an attendee, note it and tell the workshop host.`,
    ]);
  }

  // 5. Configuration Reference Tables & Copy-Ready Prompt / Payload Assets
  if (parsedTopic.tables.length > 0) {
    for (const tbl of parsedTopic.tables) {
      const rowChunks = packTableRows(tbl.headers, tbl.rows, { cx: fullContentCx, maxCy: 4700000, cellMaxChars: 260 });
      (rowChunks.length ? rowChunks : [[]]).forEach((rChunk, rIdx) => {
        const tblSlide = deck.createSlide({
          kicker: `${stepBadge} • CONFIGURATION TABLE`,
          badge: rowChunks.length > 1 ? `Table (${rIdx + 1}/${rowChunks.length})` : "Reference",
          title: `${meta.topicTitle} — ${truncateText(tbl.title, 70)}`,
          footerContext,
        });
        tblSlide.addTable({
          x: 640080,
          y: 1260000,
          cx: fullContentCx,
          headers: tbl.headers,
          rows: rChunk,
          cellMaxChars: 260,
        });
        tblSlide.setNotes([
          `CONFIGURATION REFERENCE CUE: Keep this slide projected while learners fill in configuration fields for ${meta.topicTitle}.`,
          ...rChunk
            .slice(0, 4)
            .map((row) => `- ${row.filter(Boolean).join(" -> ")}`),
          `COACHING TIP: Direct attendees to copy exact field values from the module's sample-files/ starter sheet so typos in variable or schema names do not break downstream steps.`,
        ]);
      });
    }
  } else if (
    Array.isArray(training.synthesizedConfigRows) &&
    training.synthesizedConfigRows.length >= 3
  ) {
    const refTblSlide = deck.createSlide({
      kicker: `${stepBadge} • CONFIGURATION QUICK-REFERENCE`,
      badge: "Reference",
      title: `${meta.topicTitle} — Configuration Summary`,
      footerContext,
    });
    refTblSlide.addTable({
      x: 640080,
      y: 1260000,
      cx: fullContentCx,
      headers: ["Configuration Aspect", "Target / Scope", "Guidance & Expected State"],
      rows: training.synthesizedConfigRows.slice(0, 6),
      colRatios: [0.24, 0.28, 0.48],
      cellMaxChars: 240,
    });
    refTblSlide.setNotes([
      `CONFIGURATION SUMMARY CUE: Walk through the target scope and expected state before starting the click-by-click steps.`,
      ...training.synthesizedConfigRows
        .slice(0, 4)
        .map((row) => `- ${row[0]} (${row[1]}): ${row[2]}`),
      `PACING TIP: Leave this summary visible on a secondary screen or remind learners it is in their per-topic handout.`,
    ]);
  }

  for (const snippet of parsedTopic.codeSnippets) {
    const codeParagraph = (line) => ({
      text: line.length ? truncateText(line, 700) : " ",
      sizePt: 13,
      colorHex: COLORS.codeText,
      font: FONT_CODE,
      spaceAfterPt: 3,
      lineSpacingPct: 112000,
    });
    const lineChunks = packByFit(snippet.code.split("\n"), (line) => [codeParagraph(line)], {
      widthEmu: fullContentCx - CARD_INSETS.l - CARD_INSETS.r,
      heightEmu: 4900000 - CARD_INSETS.t - CARD_INSETS.b,
      comfortPt: 14,
    });
    lineChunks.forEach((linesPart, lIdx) => {
      const codeSlide = deck.createSlide({
        kicker: `${stepBadge} • COPY-READY PROMPT & INPUT`,
        badge: snippet.language || "Prompt",
        title: `${meta.topicTitle} — ${truncateText(snippet.label, 68)}${
          lineChunks.length > 1 ? ` (${lIdx + 1}/${lineChunks.length})` : ""
        }`,
        footerContext,
      });
      codeSlide.addCard({
        name: "Code Card",
        x: 640080,
        y: 1260000,
        cx: fullContentCx,
        cy: 4900000,
        hug: true,
        minCy: 1500000,
        maxBodyPt: 16,
        fillHex: COLORS.codeBg,
        borderHex: COLORS.codeBorder,
        paragraphs: linesPart.map(codeParagraph),
      });
      codeSlide.setNotes([
        `COPY-READY ASSET CUE (${snippet.label}): Do NOT have attendees re-type this block from the projector.`,
        `- Instruct attendees to copy this ${snippet.language || "prompt/payload"} block directly from their lab handout or the module sample-files/ folder.`,
        `- Point out any placeholder tokens, URLs, or variable names that must match their tenant environment.`,
        `RESCUE TIP: Paste the snippet into workshop chat (Teams / Zoom) right now so any learner on a split screen can copy it in one click.`,
      ]);
    });
  }

  // 6. Paginated Hands-On Lab Walkthrough Slides (`Do this`)
  const resolvedImages = parsedTopic.images
    .map((img) => ({
      ...img,
      media: deck.resolveTopicImage(img.src),
    }))
    .filter((img) => img.media !== null);

  const stepsBesideImage = resolvedImages.length > 0;
  const walkStepCx = stepsBesideImage ? Math.floor(fullContentCx * 0.44) : fullContentCx;
  const walkStepParagraphs = (step) =>
    stepParagraphs(step, {
      numberText: `${step.number}. `,
      primaryHex: deck.primaryHex,
      sizePt: 12,
      leadChars: 440,
      subChars: 400,
      spaceAfterPt: 10,
    });
  const expectedOutcomes =
    parsedTopic.expectedResults.length > 0
      ? parsedTopic.expectedResults
      : training.expectedResults || [];
  // Steps are packed by how much text each slide really holds (at 14 pt or larger), then evened out, so no slide is a stub.
  const stepChunks = packByFit(parsedTopic.steps, walkStepParagraphs, {
    widthEmu: walkStepCx - CARD_INSETS.l - CARD_INSETS.r,
    heightEmu: 4980000 - CARD_INSETS.t - CARD_INSETS.b - 440000 - (expectedOutcomes.length > 0 && !stepsBesideImage ? 1100000 : 0),
    comfortPt: 14,
  });

  if (stepChunks.length > 0) {
    stepChunks.forEach((chunk, chunkIdx) => {
      const pairedImage = resolvedImages[chunkIdx] || (chunkIdx === 0 ? resolvedImages[0] : null);
      const hasVisual = Boolean(pairedImage);
      const pageSuffix =
        stepChunks.length > 1 ? ` (${chunkIdx + 1} of ${stepChunks.length})` : "";
      const stepRange = chunk.length > 1 ? `Steps ${chunk[0].number}–${chunk[chunk.length - 1].number}` : `Step ${chunk[0].number}`;

      const walkSlide = deck.createSlide({
        kicker: `${stepBadge} • HANDS-ON WALKTHROUGH${pageSuffix}`,
        badge: stepRange,
        title: `${meta.topicTitle} — ${stepRange}`,
        footerContext,
      });

      const stepCardCx = hasVisual ? walkStepCx : fullContentCx;
      const isLastWalkSlide = chunkIdx === stepChunks.length - 1;
      const showExpectedInline =
        isLastWalkSlide && expectedOutcomes.length > 0 && !hasVisual;
      const stepCardCy = showExpectedInline ? 3780000 : 4980000;

      const stepCardHeight = walkSlide.addCard({
        name: "Walkthrough Steps",
        heading: "Step-by-Step Instructions",
        x: 640080,
        y: 1220000,
        cx: stepCardCx,
        cy: stepCardCy,
        hug: true,
        minCy: hasVisual ? 3000000 : 2000000,
        maxBodyPt: 16,
        paragraphs: chunk.flatMap(walkStepParagraphs),
      });

      if (hasVisual) {
        const imgX = 640080 + stepCardCx + 205740;
        const imgCx = SLIDE_CX - 640080 - imgX;
        const wantsExpected = isLastWalkSlide && expectedOutcomes.length > 0;
        const shot = walkSlide.addScreenshot({
          media: pairedImage.media,
          x: imgX,
          y: 1220000,
          maxCx: imgCx,
          maxCy: wantsExpected ? 3600000 : 4980000,
          alt: pairedImage.alt,
          caption: pairedImage.caption || pairedImage.alt,
        });
        if (wantsExpected && shot) {
          walkSlide.addCard({
            name: "Expected Result Card",
            heading: "What You Should See",
            x: imgX,
            y: shot.bottom + 130000,
            cx: imgCx,
            cy: Math.max(900000, 6200000 - (shot.bottom + 130000)),
            hug: true,
            maxBodyPt: 15,
            fillHex: COLORS.successBg,
            borderHex: COLORS.successBorder,
            headingColorHex: COLORS.successAccent,
            insets: { l: 160020, t: 114300, r: 160020, b: 114300 },
            paragraphs: expectedOutcomes.slice(0, 2).map((er) => ({
              markdown: truncateText(er, 220),
              sizePt: 12,
              colorHex: COLORS.body,
              spaceAfterPt: 4,
            })),
          });
        }
      } else if (showExpectedInline) {
        walkSlide.addCard({
          name: "Expected Result Card",
          heading: "What You Should See",
          x: 640080,
          y: 1220000 + stepCardHeight + 150000,
          cx: fullContentCx,
          cy: Math.max(900000, 6200000 - (1220000 + stepCardHeight + 150000)),
          hug: true,
          maxBodyPt: 16,
          fillHex: COLORS.successBg,
          borderHex: COLORS.successBorder,
          headingColorHex: COLORS.successAccent,
          insets: { l: 182880, t: 114300, r: 182880, b: 114300 },
          paragraphs: expectedOutcomes.slice(0, 2).map((er) => ({
            markdown: truncateText(er, 320),
            sizePt: 12,
            colorHex: COLORS.body,
            spaceAfterPt: 4,
          })),
        });
      }

      walkSlide.setNotes([
        `LIVE DEMO & HANDS-ON PACING (Steps ${chunk[0].number}–${chunk[chunk.length - 1].number}): ${
          chunkIdx === 0
            ? "Demonstrate the navigation path on screen for 2–3 minutes at 125% browser zoom, then have learners execute Steps " +
              `${chunk[0].number}–${chunk[chunk.length - 1].number} in their own environment.`
            : "Coach learners through these steps while circulating or monitoring chat for thumbs-up completion signals."
        }`,
        `STEP-BY-STEP COACHING CUES:`,
        ...chunk.flatMap((step) => [
          `- Step ${step.number}: ${truncateText(step.text, 220)}`,
          ...step.subSteps.map((sub, subIndex) => `    ${subStepLabel(subIndex)}. ${truncateText(sub, 200)}`),
        ]),
        ...(isLastWalkSlide && expectedOutcomes.length > 0
          ? [`EXPECTED SCREEN RESULT: ${expectedOutcomes[0]}`]
          : []),
        `PACING CHECKPOINT: Ask for a quick reaction/thumbs-up once Step ${chunk[chunk.length - 1].number} is saved before advancing.`,
      ]);
    });
  }

  // Extra screenshots beyond step chunks get dedicated visual slides
  if (resolvedImages.length > Math.max(1, stepChunks.length)) {
    for (let imgIdx = Math.max(1, stepChunks.length); imgIdx < resolvedImages.length; imgIdx += 1) {
      const img = resolvedImages[imgIdx];
      const figSlide = deck.createSlide({
        kicker: `${stepBadge} • VISUAL REFERENCE`,
        badge: `Figure ${imgIdx + 1}`,
        title: `${meta.topicTitle} — Visual Reference`,
        footerContext,
      });
      figSlide.addScreenshot({
        media: img.media,
        x: 914400,
        y: 1240000,
        maxCx: SLIDE_CX - 1828800,
        maxCy: 4920000,
        alt: img.alt,
        caption: img.caption || img.alt,
      });
      figSlide.setNotes([
        `VISUAL LANDMARK CALLOUT (Figure ${imgIdx + 1}): Point out the highlighted portal controls in "${img.caption || img.alt}".`,
        `COACHING TIP: Help attendees orient by left-navigation rail and top command bar rather than pixel position, as responsive window widths shift panel layouts.`,
      ]);
    }
  }

  // 7. Common Pitfalls, Troubleshooting & Validation Checklist Slide(s)
  const checkSource =
    training.checkItems && training.checkItems.length > 0
      ? training.checkItems
      : parsedTopic.checkYourWork;
  const troubleSource =
    training.troubleshootingItems && training.troubleshootingItems.length > 0
      ? training.troubleshootingItems
      : parsedTopic.troubleshooting;

  if (checkSource.length > 0 || troubleSource.length > 0) {
    // Each list is split by what a half-width card really holds; a list that has run out leaves its card off the later
    // slides (the other list then takes the full width), so no item is ever shown twice.
    const checkParagraph = (item) => ({
      markdown: truncateText(item.text, 400),
      sizePt: 12,
      bulletChar: item.checked ? "☑" : "☐",
      bulletColorHex: COLORS.successAccent,
      spaceAfterPt: 10,
    });
    const troubleParagraph = (item) => ({
      markdown: truncateText(item, 400),
      sizePt: 12,
      bulletChar: "•",
      bulletColorHex: COLORS.warnAccent,
      spaceAfterPt: 10,
    });
    const packOptions = { widthEmu: colCx - CARD_INSETS.l - CARD_INSETS.r, heightEmu: 4980000 - CARD_INSETS.t - CARD_INSETS.b - 440000, comfortPt: 15 };
    const fullPackOptions = { ...packOptions, widthEmu: fullContentCx - CARD_INSETS.l - CARD_INSETS.r };
    const checkChunks = packByFit(checkSource, (item) => [checkParagraph(item)], packOptions);
    const troubleChunks = packByFit(troubleSource, (item) => [troubleParagraph(item)], packOptions);
    // The two lists share slides side by side while both have items; what is left of the longer list is packed again at the
    // full width, so a slide never carries one stray item.
    const paired = Math.min(checkChunks.length, troubleChunks.length);
    const valPlan = Array.from({ length: paired }, (_v, i) => ({ checks: checkChunks[i], troubles: troubleChunks[i] }));
    if (checkChunks.length > paired) for (const chunk of packByFit(checkChunks.slice(paired).flat(), (item) => [checkParagraph(item)], fullPackOptions)) valPlan.push({ checks: chunk, troubles: [] });
    if (troubleChunks.length > paired) for (const chunk of packByFit(troubleChunks.slice(paired).flat(), (item) => [troubleParagraph(item)], fullPackOptions)) valPlan.push({ checks: [], troubles: chunk });
    const totalValSlides = valPlan.length;

    for (let vIdx = 0; vIdx < totalValSlides; vIdx += 1) {
      const { checks, troubles } = valPlan[vIdx];
      const valSlide = deck.createSlide({
        kicker: `${stepBadge} • VERIFICATION & TROUBLESHOOTING`,
        badge: totalValSlides > 1 ? `Part ${vIdx + 1}/${totalValSlides}` : "Validation",
        title: `${meta.topicTitle} — Check Your Work & Troubleshooting${totalValSlides > 1 ? ` (${vIdx + 1} of ${totalValSlides})` : ""}`,
        footerContext,
      });

      const hasBoth = checks.length > 0 && troubles.length > 0;
      const checkCard = (cx) => ({
        name: "Check Your Work Card",
        heading: "Check Your Work",
        headingColorHex: COLORS.successAccent,
        x: 640080,
        y: 1220000,
        cx,
        cy: 4980000,
        hug: true,
        fillHex: COLORS.successBg,
        borderHex: COLORS.successBorder,
        paragraphs: checks.map(checkParagraph),
      });
      const troubleCard = (x, cx) => ({
        name: "Troubleshooting Card",
        heading: "Troubleshooting & Common Pitfalls",
        headingColorHex: COLORS.warnAccent,
        x,
        y: 1220000,
        cx,
        cy: 4980000,
        hug: true,
        fillHex: COLORS.warnBg,
        borderHex: COLORS.warnBorder,
        paragraphs: troubles.map(troubleParagraph),
      });
      if (hasBoth) {
        valSlide.addCards([checkCard(colCx), troubleCard(rightColX, colCx)]);
      } else if (checks.length > 0) {
        valSlide.addCard(checkCard(fullContentCx));
      } else {
        valSlide.addCard(troubleCard(640080, fullContentCx));
      }

      const fallbackRefUrl =
        (parsedTopic.references && parsedTopic.references[0]?.url) ||
        (training.references && training.references[0]?.url) ||
        "https://learn.microsoft.com/en-us/microsoft-copilot-studio/";
      valSlide.setNotes([
        `VALIDATION & FAST RESCUE PLAYBOOK: Confirm at least 85% of attendees pass these checks before moving past ${stepBadge}.`,
        ...checks.map((item) => `- Verification check: ${item.text}`),
        `FAST ATTENDEE RESCUE STEPS (DO NOT DERAIL CLASS PACING):`,
        ...(troubles.length > 0
          ? troubles.map((t) => `- Rescue cue: ${t}`)
          : [
              `- If a learner's test pane still shows stale behavior, have them click Save, wait 10 seconds for indexing/orchestration sync, and click Refresh in the Test pane.`,
            ]),
        `DEBRIEF DISCUSSION PROMPT: Ask the room: "Which guardrail or verification check in ${meta.topicTitle} would your security or operations team require before production rollout?"`,
        ...(parsedTopic.knowledgeChecks.length === 0 && vIdx === totalValSlides - 1
          ? [
              `OPTIONAL LIVE KNOWLEDGE CHECK (ANSWER KEY & RATIONALE):`,
              `- Question: Why do we validate ${meta.topicTitle} in the test harness before layering downstream modules?`,
              `- Correct Answer: A — Isolating and verifying ${meta.topicTitle} now confirms authentication, connector permissions, and grounding citations work before downstream tools depend on them.`,
              `- Rationale: ${
                training.whyItMatters ||
                `Verifying ${meta.topicTitle} in isolation prevents cascading troubleshooting across multi-step agent flows.`
              } (Microsoft Learn: ${fallbackRefUrl})`,
            ]
          : []),
      ]);
    }
  }

  // 8. Knowledge Check Slide(s) (when mini-quiz content is present)
  // Keep the answer key & rationale strictly in Presenter View speaker notes so
  // projecting the slide never spoils the quiz for learners!
  if (parsedTopic.knowledgeChecks.length > 0) {
    const sanitizeOptions = (quiz) => quiz.options.map((opt) => String(opt || "").replace(/\s*\(\s*Correct\s*\)\s*$/i, "").trim());
    const questionCard = (quiz, options) => ({
      name: `Question ${quiz.number} Prompt`,
      heading: `Question ${quiz.number}`,
      headingColorHex: COLORS.quizAccent,
      x: 640080,
      y: 1220000,
      cx: fullContentCx,
      cy: 3980000,
      hug: true,
      minCy: 2400000,
      maxBodyPt: 20,
      fillHex: COLORS.cardBg,
      borderHex: COLORS.border,
      paragraphs: [
        {
          markdown: truncateText(quiz.prompt, 280),
          sizePt: 14,
          bold: true,
          colorHex: COLORS.ink,
          spaceAfterPt: 12,
        },
        ...options.map((opt) => ({
          markdown: truncateText(opt, 220),
          sizePt: 12,
          colorHex: COLORS.body,
          spaceAfterPt: 8,
        })),
      ],
    });
    // Every question of a topic is set in the same size: the largest the longest question fits at.
    const probeSlide = new SlideBuilder(deck, { isHero: true });
    const quizBodyPt = Math.min(...parsedTopic.knowledgeChecks.map((quiz) => probeSlide.cardBodyPt(questionCard(quiz, sanitizeOptions(quiz)))));
    parsedTopic.knowledgeChecks.forEach((quiz, qIdx) => {
      const qSlide = deck.createSlide({
        kicker: `${stepBadge} • KNOWLEDGE CHECK (${qIdx + 1} OF ${parsedTopic.knowledgeChecks.length})`,
        badge: `Question ${quiz.number}`,
        title: `${meta.topicTitle} — Knowledge Check`,
        footerContext,
      });

      const sanitizedSlideOptions = quiz.options.map((opt) =>
        String(opt || "").replace(/\s*\(\s*Correct\s*\)\s*$/i, "").trim()
      );

      const questionHeight = qSlide.addCard({ ...questionCard(quiz, sanitizeOptions(quiz)), maxBodyPt: quizBodyPt });

      const pollRefs =
        quiz.learnLinks && quiz.learnLinks.length > 0
          ? quiz.learnLinks.slice(0, 2)
          : (training.references || []).slice(0, 1);
      const pollParas = [
        {
          runs: [
            { text: "Think, vote, and discuss: ", bold: true, sizePt: 12, colorHex: COLORS.quizAccent, font: FONT_HEADING },
            { text: "pick the best answer (A–D) and be ready to explain why before the debrief.", sizePt: 12, colorHex: COLORS.body },
          ],
          spaceAfterPt: pollRefs.length > 0 ? 6 : 2,
        },
      ];
      for (const ref of pollRefs.slice(0, 1)) {
        if (!ref?.url) continue;
        pollParas.push({
          runs: [
            {
              text: "Microsoft Learn Reference: ",
              bold: true,
              sizePt: 12,
              colorHex: COLORS.quizAccent,
            },
            {
              text: truncateText(ref.title || ref.url, 110),
              url: ref.url,
              sizePt: 12,
              colorHex: deck.primaryHex,
            },
          ],
          spaceAfterPt: 3,
        });
      }

      const pollY = 1220000 + questionHeight + 150000;
      qSlide.addCard({
        name: `Question ${quiz.number} Poll Prompt`,
        x: 640080,
        y: pollY,
        cx: fullContentCx,
        cy: Math.max(820000, 6200000 - pollY),
        hug: true,
        maxBodyPt: 14,
        fillHex: COLORS.quizBg,
        borderHex: COLORS.quizBorder,
        insets: { l: 182880, t: 114300, r: 182880, b: 114300 },
        paragraphs: pollParas,
      });

      const correctLetter = (quiz.correctLetter || "A").toUpperCase();
      const matchedCorrectOpt = sanitizedSlideOptions.find((opt) =>
        new RegExp(`^${correctLetter}[.)]\\s+`, "i").test(opt)
      );
      const distractorNotes = sanitizedSlideOptions
        .filter((opt) => !new RegExp(`^${correctLetter}[.)]\\s+`, "i").test(opt))
        .map(
          (opt) =>
            `- Distractor (${opt}): Explain why this choice either bypasses ${meta.topicTitle} governance/grounding or describes an anti-pattern.`
        );
      const primaryLearnRef =
        (quiz.learnLinks && quiz.learnLinks[0]?.url) ||
        (training.references && training.references[0]?.url) ||
        "https://learn.microsoft.com/en-us/microsoft-copilot-studio/";

      qSlide.setNotes([
        `INSTRUCTOR ANSWER KEY — DO NOT REVEAL ON SCREEN BEFORE CLASS POLL:`,
        `CORRECT ANSWER: ${matchedCorrectOpt || correctLetter}`,
        `WHY ${correctLetter} IS CORRECT (RATIONALE): ${
          quiz.explanation ||
          training.whyItMatters ||
          `${correctLetter} reflects the documented Microsoft architecture and runtime behavior for ${meta.topicTitle}.`
        }`,
        ...distractorNotes,
        `MICROSOFT LEARN SOURCE: ${primaryLearnRef}`,
        `FACILITATOR DELIVERY CUE: Give learners 30–45 seconds to vote in chat or by show of hands, ask one volunteer why they picked ${correctLetter}, then debrief any common distractor.`,
      ]);
    });
  }

  // 9. Microsoft Learn Deep-Dive References Slide(s)
  const combinedRefs = [];
  const seenRefUrls = new Set();
  for (const r of [...(parsedTopic.references || []), ...(training.references || [])]) {
    if (!r?.url || seenRefUrls.has(r.url)) continue;
    seenRefUrls.add(r.url);
    combinedRefs.push(r);
  }

  if (combinedRefs.length > 0) {
    const takeawayByUrl = new Map(
      (training.learnTakeaways || [])
        .filter((t) => t?.url && t?.summary)
        .map((t) => [t.url, t.summary])
    );
    const refParagraphs = (ref) => {
      const out = [
        {
          bulletChar: "•",
          bulletColorHex: deck.primaryHex,
          runs: [
            {
              text: `${ref.category || "Microsoft Learn"}: `,
              bold: true,
              sizePt: 12,
              colorHex: COLORS.ink,
              font: FONT_HEADING,
            },
            {
              text: truncateText(ref.title || ref.url, 120),
              url: ref.url,
              sizePt: 12,
              colorHex: deck.primaryHex,
            },
          ],
          spaceAfterPt: 2,
        },
      ];
      const takeawayLine = takeawayByUrl.get(ref.url);
      if (takeawayLine) {
        out.push({
          text: truncateText(takeawayLine, 180),
          sizePt: 12,
          colorHex: COLORS.body,
          marginLeftEmu: BULLET_INDENT_EMU,
          hangEmu: 0,
          spaceAfterPt: 2,
        });
      }
      out.push({
        runs: [
          {
            text: truncateText(ref.url, 80),
            url: ref.url,
            sizePt: 12,
            colorHex: COLORS.muted,
          },
        ],
        marginLeftEmu: BULLET_INDENT_EMU,
        hangEmu: 0,
        spaceAfterPt: 10,
      });
      return out;
    };
    const refChunks = packByFit(combinedRefs, refParagraphs, {
      widthEmu: fullContentCx - CARD_INSETS.l - CARD_INSETS.r,
      heightEmu: 4980000 - CARD_INSETS.t - CARD_INSETS.b - 440000,
      comfortPt: 14,
      maxPerChunk: 5,
    });
    refChunks.forEach((rChunk, rIdx) => {
      const refSlide = deck.createSlide({
        kicker: `${stepBadge} • DOCUMENTATION & GROUNDING`,
        badge: refChunks.length > 1 ? `Links (${rIdx + 1}/${refChunks.length})` : "Microsoft Learn",
        title: `${meta.topicTitle} — Microsoft Learn References${refChunks.length > 1 ? ` (${rIdx + 1} of ${refChunks.length})` : ""}`,
        footerContext,
      });

      refSlide.addCard({
        name: "References Card",
        heading: "Official Documentation & Study Links",
        x: 640080,
        y: 1220000,
        cx: fullContentCx,
        cy: 4980000,
        hug: true,
        minCy: 2400000,
        maxBodyPt: 16,
        paragraphs: rChunk.flatMap(refParagraphs),
      });

      refSlide.setNotes([
        `MODULE WRAP-UP & TRANSITION CUE: Summarize what learners accomplished in ${stepBadge} (${meta.topicTitle}) and point them to these official Microsoft Learn links for deeper post-workshop study.`,
        ...rChunk.map((ref) => `- ${ref.title || "Reference"}: ${ref.url}`),
        `TRANSITION BRIDGE: Confirm everyone saved their work in the portal before transitioning to the next module.`,
      ]);
    });
  }
}

/**
 * Append paginated slides for generic Markdown sections (lab overview, admin
 * prerequisites, end-of-lab validation, or custom Markdown documents).
 */
function appendGenericMarkdownSlides(deck, markdown, options = {}) {
  const expanded = expandArchitectureBlocks(markdown);
  const lines = expanded.replace(/\r\n/g, "\n").split("\n");
  const docTitle = options.title || deck.title || "Lab Overview";
  const kickerPrefix = options.kickerPrefix || "HANDS-ON LAB";

  if (options.includeCover !== false) {
    const cover = deck.createSlide({
      isHero: true,
      bgHex: COLORS.cardBg,
      footerContext: docTitle,
    });
    cover.addShape({
      name: "Cover Top Bar",
      decorative: true,
      x: 0,
      y: 0,
      cx: SLIDE_CX,
      cy: 114300,
      fillHex: deck.primaryBrandHex,
      paragraphs: [{ text: "", sizePt: 4 }],
    });
    // The cover's text is one flowing shape, so it is budgeted like a stack: the organization line stays on one line
    // beside the logo, the title steps down (30 to 24 pt) before it is shortened, and with a logo the title starts
    // below the logo's bottom edge instead of running under it.
    const coverW = SLIDE_CX - 1280160 - 731520;
    const coverH = 5100000 - 731520;
    const coverOrg = fitSingleLine({
      text: (deck.organizationName || "MICROSOFT AI HANDS-ON LAB").toUpperCase(),
      fontName: FONT_HEADING,
      widthEmu: coverW - (deck.logoMedia ? HERO_LOGO_CLEAR : 0),
      sizes: [12, 11, 10],
    });
    const coverSubtitleText = options.subtitle ? stripMarkdownFormatting(truncateText(options.subtitle, 280)) : "";
    const coverTail = [
      ...(coverSubtitleText ? [{ text: coverSubtitleText, sizePt: 14, fontName: FONT_BODY, spaceAfterPt: 6 }] : []),
      ...(deck.coverSubtitle ? [{ text: truncateText(deck.coverSubtitle, 160), sizePt: 13, fontName: FONT_BODY, spaceAfterPt: 4 }] : []),
    ];
    const coverTop = 680000 + 365760;
    const orgHeight = linesHeightEmu(1, coverOrg.sizePt, FONT_HEADING, 118000);
    let orgSpaceAfterPt = 10;
    if (deck.logoMedia) {
      // The logo is centered in its 1650000 x 685800 slot (see addPicture), so its bottom edge depends on its shape.
      const logoHeight = Math.min(685800, Math.round(1650000 / (deck.logoMedia.widthPx / Math.max(1, deck.logoMedia.heightPx))));
      const logoBottom = 820000 + Math.round((685800 + logoHeight) / 2);
      const titleTop = coverTop + orgHeight + orgSpaceAfterPt * 12700;
      orgSpaceAfterPt += Math.ceil(Math.max(0, logoBottom + 40000 - titleTop) / 12700);
    }
    const coverTitle = fitHeading({
      text: docTitle,
      fontName: FONT_HEADING,
      widthEmu: coverW,
      maxHeightEmu: coverH - orgHeight - orgSpaceAfterPt * 12700 - 14 * 12700 - paragraphsHeightEmu(coverTail, coverW),
      steps: [40, 36, 34, 32, 30, 28, 26, 24].map((sizePt) => ({ sizePt, spacingPct: 118000 })),
    });
    cover.addShape({
      name: "Cover Hero Box",
      x: 640080,
      y: 680000,
      cx: SLIDE_CX - 1280160,
      cy: 5100000,
      geom: "roundRect",
      fillHex: COLORS.canvasBg,
      borderHex: deck.primaryBorderHex,
      insets: { l: 365760, t: 365760, r: 365760, b: 365760 },
      paragraphs: [
        {
          text: coverOrg.text,
          sizePt: coverOrg.sizePt,
          bold: true,
          colorHex: deck.primaryHex,
          font: FONT_HEADING,
          spaceAfterPt: orgSpaceAfterPt,
        },
        {
          text: coverTitle.text,
          sizePt: coverTitle.sizePt,
          bold: true,
          colorHex: COLORS.ink,
          font: FONT_HEADING,
          spaceAfterPt: 14,
        },
        ...(options.subtitle
          ? [
              {
                markdown: truncateText(options.subtitle, 280),
                sizePt: 14,
                colorHex: COLORS.body,
                spaceAfterPt: 6,
              },
            ]
          : []),
        ...(deck.coverSubtitle
          ? [
              {
                text: truncateText(deck.coverSubtitle, 160),
                sizePt: 13,
                italic: true,
                colorHex: COLORS.muted,
              },
            ]
          : []),
      ],
    });
    if (deck.logoMedia) {
      cover.addPicture({
        media: deck.logoMedia,
        x: SLIDE_CX - 2560000,
        y: 820000,
        maxCx: 1650000,
        maxCy: 685800,
        alt: deck.organizationName || "Organization logo",
      });
    }
    cover.setNotes([
      `WORKSHOP WELCOME & 15-MINUTE PRE-FLIGHT BUFFER: Welcome attendees to "${docTitle}"${
        options.subtitle ? ` (${options.subtitle})` : ""
      }.`,
      `PRE-FLIGHT CHECKLIST BEFORE STARTING MODULE 1:`,
      `- Confirm every attendee is signed into the designated sandbox tenant/environment in an isolated browser profile.`,
      `- Verify attendees have downloaded the Complete Lab Package or per-module sample-files/ starter pack.`,
      `- Share the Run-of-Show agenda, demo-first then hands-on rhythm, and scheduled break times.`,
      ...(coverOrg.shortened ? [`FULL ORGANIZATION NAME: ${coverOrg.fullText}`] : []),
    ]);
    if (coverTitle.shortened) cover.appendNotes([`FULL TITLE: ${coverTitle.fullText}`]);
  }

  // Group content by H2/H3 headings
  const sections = [];
  let current = { title: options.defaultSectionTitle || "Overview", items: [], tables: [], codeBlocks: [], images: [] };

  const cleanDetails = lines
    .join("\n")
    .replace(/<details\b[^>]*>([\s\S]*?)<\/details>/gi, (_w, inner) =>
      inner.replace(/<\/?summary\b[^>]*>/gi, "\n")
    )
    .split("\n");

  for (let i = 0; i < cleanDetails.length; i += 1) {
    const trimmed = cleanDetails[i].trim();
    if (!trimmed || /^---+$/.test(trimmed)) continue;

    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) continue;

    const heading = trimmed.match(/^(#{2,4})\s+(.+)$/);
    if (heading) {
      if (
        current.items.length ||
        current.tables.length ||
        current.codeBlocks.length ||
        current.images.length
      ) {
        sections.push(current);
      }
      current = {
        title: stripMarkdownFormatting(heading[2]),
        items: [],
        tables: [],
        codeBlocks: [],
        images: [],
      };
      continue;
    }

    const fence = trimmed.match(/^(`{3,}|~{3,})([^\s`~]*)/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2] || "text";
      const buf = [];
      i += 1;
      while (i < cleanDetails.length && !cleanDetails[i].trim().startsWith(marker)) {
        buf.push(cleanDetails[i]);
        i += 1;
      }
      if (buf.join("\n").trim()) {
        current.codeBlocks.push({ lang, code: buf.join("\n") });
      }
      continue;
    }

    if (
      trimmed.startsWith("|") &&
      i + 1 < cleanDetails.length &&
      isTableSeparator(cleanDetails[i + 1])
    ) {
      const headers = splitTableCells(trimmed);
      const rows = [];
      i += 2;
      while (i < cleanDetails.length && cleanDetails[i].trim().startsWith("|")) {
        rows.push(splitTableCells(cleanDetails[i]));
        i += 1;
      }
      i -= 1;
      current.tables.push({ headers, rows });
      continue;
    }

    const img = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/);
    if (img) {
      current.images.push({ alt: img[1] || "Illustration", src: img[2] });
      continue;
    }

    if (trimmed.startsWith(">")) {
      current.items.push({
        kind: "callout",
        text: trimmed.replace(/^>\s?/, ""),
      });
      continue;
    }

    const task = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (task) {
      current.items.push({
        kind: "task",
        checked: task[1].toLowerCase() === "x",
        text: task[2],
      });
      continue;
    }

    const ordered = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (ordered) {
      const sub = takeSubSteps(cleanDetails, i + 1);
      if (sub.items.length) i = sub.next - 1;
      current.items.push({
        kind: "ordered",
        number: ordered[1],
        text: ordered[2],
        subSteps: sub.items,
        note: sub.note,
      });
      continue;
    }

    const bullet = trimmed.match(/^[-*+]\s+(.+)$/);
    if (bullet) {
      current.items.push({ kind: "bullet", text: bullet[1] });
      continue;
    }

    current.items.push({ kind: "paragraph", text: trimmed });
  }

  if (
    current.items.length ||
    current.tables.length ||
    current.codeBlocks.length ||
    current.images.length
  ) {
    sections.push(current);
  }

  const itemParagraphs = (item) => {
    if (item.kind === "ordered") {
      return stepParagraphs(
        { text: item.text, subSteps: item.subSteps || [], note: item.note || "" },
        {
          numberText: `${item.number}. `,
          primaryHex: deck.primaryHex,
          sizePt: 12,
          leadChars: 380,
          subChars: 380,
          spaceAfterPt: 10,
        },
      );
    }
    if (item.kind === "task") {
      return [{
        markdown: truncateText(item.text, 380),
        bulletChar: item.checked ? "☑" : "☐",
        bulletColorHex: COLORS.successAccent,
        sizePt: 12,
        spaceAfterPt: 10,
      }];
    }
    if (item.kind === "bullet") {
      return [{
        markdown: truncateText(item.text, 380),
        bulletChar: "•",
        bulletColorHex: deck.primaryHex,
        sizePt: 12,
        spaceAfterPt: 10,
      }];
    }
    return [{
      markdown: truncateText(item.text, 420),
      sizePt: 12,
      italic: item.kind === "callout",
      spaceAfterPt: 10,
    }];
  };
  const genericFullCx = SLIDE_CX - 1280160;

  for (const sec of sections) {
    const itemChunks = packByFit(sec.items, itemParagraphs, {
      widthEmu: genericFullCx - CARD_INSETS.l - CARD_INSETS.r,
      heightEmu: 4980000 - CARD_INSETS.t - CARD_INSETS.b,
      comfortPt: 15,
      maxPerChunk: 7,
    });
    itemChunks.forEach((chunk, idx) => {
      const s = deck.createSlide({
        kicker: kickerPrefix,
        badge: itemChunks.length > 1 ? `${idx + 1}/${itemChunks.length}` : undefined,
        title: itemChunks.length > 1 ? `${sec.title} (${idx + 1} of ${itemChunks.length})` : sec.title,
        footerContext: docTitle,
      });
      s.addCard({
        x: 640080,
        y: 1220000,
        cx: genericFullCx,
        cy: 4980000,
        hug: true,
        minCy: 2000000,
        maxBodyPt: 18,
        paragraphs: chunk.flatMap(itemParagraphs),
      });

      const titleLower = String(sec.title || "").toLowerCase();
      const genericCue = /prereq|admin|tenant|connector|license|environment/i.test(titleLower)
        ? `PRE-DELIVERY READINESS CUE: Walk through these prerequisites carefully. Confirm every attendee has the account, license, and environment access listed here before the first step.`
        : /architect|topology|flow|overview|agenda/i.test(titleLower)
          ? `ARCHITECTURE & AGENDA TALKING POINTS: Trace the end-to-end solution flow on screen so attendees see how each lab module builds toward the complete agent.`
          : /validat|summary|next step|wrap|debrief/i.test(titleLower)
            ? `END-OF-LAB VALIDATION & DEBRIEF CUE: Confirm attendees completed end-to-end testing and invite 1–2 takeaways on how they will apply this pattern in their own organization.`
            : `FACILITATOR TALKING POINTS (${sec.title}): Highlight the key takeaways below in 1–2 minutes before advancing.`;
      s.setNotes([
        genericCue,
        ...chunk.slice(0, 4).map((item) => `- ${truncateText(item.text, 220)}`),
      ]);
    });

    for (const tbl of sec.tables) {
      const rChunks = packTableRows(tbl.headers, tbl.rows, { cx: genericFullCx, maxCy: 4700000 });
      (rChunks.length ? rChunks : [[]]).forEach((rChunk) => {
        const s = deck.createSlide({
          kicker: `${kickerPrefix} • TABLE`,
          title: sec.title,
          footerContext: docTitle,
        });
        s.addTable({
          x: 640080,
          y: 1260000,
          cx: genericFullCx,
          headers: tbl.headers,
          rows: rChunk,
        });
        s.setNotes([
          `REFERENCE TABLE WALKTHROUGH (${sec.title}): Call out the top rows that directly impact attendee setup and pacing.`,
          ...rChunk
            .slice(0, 4)
            .map((row) => `- ${row.filter(Boolean).join(" -> ")}`),
        ]);
      });
    }

    for (const cb of sec.codeBlocks) {
      const codeParagraph = (line) => ({
        text: line.length ? truncateText(line, 700) : " ",
        sizePt: 13,
        colorHex: COLORS.codeText,
        font: FONT_CODE,
        spaceAfterPt: 3,
      });
      const cChunks = packByFit(cb.code.split("\n"), (line) => [codeParagraph(line)], {
        widthEmu: genericFullCx - CARD_INSETS.l - CARD_INSETS.r,
        heightEmu: 4900000 - CARD_INSETS.t - CARD_INSETS.b,
        comfortPt: 14,
      });
      cChunks.forEach((linesPart) => {
        const s = deck.createSlide({
          kicker: `${kickerPrefix} • CODE / PROMPT`,
          badge: cb.lang,
          title: sec.title,
          footerContext: docTitle,
        });
        s.addCard({
          x: 640080,
          y: 1260000,
          cx: genericFullCx,
          cy: 4900000,
          hug: true,
          minCy: 1500000,
          maxBodyPt: 16,
          fillHex: COLORS.codeBg,
          borderHex: COLORS.codeBorder,
          paragraphs: linesPart.map(codeParagraph),
        });
        s.setNotes([
          `CODE / PROMPT WALKTHROUGH (${sec.title}): Have learners copy this snippet from the handout rather than typing manually from the slide.`,
          `COACHING TIP: Point out key parameters or placeholders to customize for their environment.`,
        ]);
      });
    }

    for (const img of sec.images) {
      const media = deck.resolveTopicImage(img.src);
      if (media) {
        const s = deck.createSlide({
          kicker: `${kickerPrefix} • ILLUSTRATION`,
          title: sec.title,
          footerContext: docTitle,
        });
        s.addScreenshot({
          media,
          x: 914400,
          y: 1240000,
          maxCx: SLIDE_CX - 1828800,
          maxCy: 4920000,
          alt: img.alt,
          caption: img.alt,
        });
        s.setNotes([
          `VISUAL CALLOUT (${sec.title}): Walk attendees through "${img.alt}" and highlight the primary UI landmarks.`,
        ]);
      }
    }
  }
}

/**
 * Closing slide with the brand's "More information" link, support contact, and
 * community link. Added only when the brand defines at least one of them.
 */
function appendBrandInfoSlide(deck, docTitle) {
  const info = deck.brandInfo;
  if (!info?.hasLinks) return;
  const stripBrackets = (value) => String(value || "").replace(/[[\]]/g, "");
  const slide = deck.createSlide({
    kicker: "MORE INFORMATION",
    title: "More information and support",
    footerContext: docTitle,
  });
  const paragraphs = [];
  if (info.moreInfo) {
    paragraphs.push({
      markdown: `**More information:** [${stripBrackets(info.moreInfo.label)}](${info.moreInfo.url})`,
      sizePt: 15,
      spaceAfterPt: 10,
    });
  }
  if (info.support) {
    const who = info.support.name || "your support contact";
    paragraphs.push({
      text: info.support.email ? `Need help? Contact ${who} at ${info.support.email}` : `Need help? Contact ${who}`,
      sizePt: 15,
      colorHex: COLORS.body,
      spaceAfterPt: 10,
    });
  }
  if (info.community) {
    paragraphs.push({
      markdown: `**${info.community.label}:** [${stripBrackets(info.community.url.replace(/^https:\/\//, ""))}](${info.community.url})`,
      sizePt: 15,
      spaceAfterPt: 10,
    });
  }
  slide.addCard({
    name: "Brand Information Card",
    heading: "Where to go next",
    x: 640080,
    y: 1240000,
    cx: SLIDE_CX - 1280160,
    cy: 2600000,
    fillHex: deck.primaryTintHex,
    borderHex: deck.primaryBorderHex,
    insets: { l: 320040, t: 228600, r: 320040, b: 205740 },
    paragraphs,
  });
}

/**
 * Render a standalone per-topic presentation (.pptx) buffer.
 *
 * @param {string} topicMarkdown - Standalone topic Markdown (or module slice)
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {object} [options.topic] - Optional topic metadata hints (`labTitle`, `stepLabel`, `topicTitle`, `levelText`, `estimatedTime`, `products`, `agentName`, `references`)
 * @param {object} [options.branding]
 * @param {(src: string) => Buffer | null} [options.resolveImageBuffer]
 * @returns {Buffer}
 */
export function renderTopicToPptxBuffer(topicMarkdown, options = {}) {
  const hints = options.topic || {};
  const parsed = parseTopicMarkdownStructure(topicMarkdown, hints);
  const deckTitle =
    options.title ||
    (parsed.meta.labTitle && parsed.meta.stepLabel
      ? `${parsed.meta.labTitle} - ${parsed.meta.stepLabel} - ${parsed.meta.topicTitle}`
      : parsed.meta.topicTitle);

  const deck = new LabDeck({
    title: deckTitle,
    branding: options.branding,
    resolveImageBuffer: options.resolveImageBuffer,
  });

  appendLabTopicSlides(deck, parsed, hints, { mode: "topic" });
  return deck.toPptxBuffer();
}

/**
 * Render Markdown (either a full generated lab `index.md`, a standalone topic
 * module, or an overview/custom Markdown document) to a `.pptx` buffer.
 *
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {object} [options.manifest]
 * @param {object} [options.topic]
 * @param {object} [options.branding]
 * @param {(src: string) => Buffer | null} [options.resolveImageBuffer]
 * @returns {Buffer}
 */
export function renderMarkdownToPptxBuffer(markdown, options = {}) {
  // A learner deck never carries administrator setup, even when handed an older lab's full text.
  const src = learnerGuideMarkdown(stripEmbeddedHtml(normalizeSubSteps(String(markdown || ""))));
  if (options.topic) {
    return renderTopicToPptxBuffer(src, options);
  }

  // Detect full multi-module generated lab (`## Step-by-Step` + `### Step N` / `### Recap N`)
  const split = splitGeneratedLabModules(src, options.manifest || {});
  if (split.modules.length > 0 && /^##\s+Step-by-Step\b/m.test(src)) {
    const labTitle =
      options.title ||
      split.labTitle ||
      options.manifest?.title ||
      split.overview?.title?.replace(/\s+—\s+Overview$/, "") ||
      "Hands-On Lab";
    const deck = new LabDeck({
      title: labTitle,
      branding: options.branding,
      resolveImageBuffer: options.resolveImageBuffer,
    });

    // Full-lab cover, why and plan, agenda, prerequisites, and scenario from the content before the steps.
    const stepByStepIdx = src.search(/^##\s+Step-by-Step\b/m);
    const introMd = stepByStepIdx > 0 ? src.slice(0, stepByStepIdx) : split.overview?.markdown || "";
    const postMatch0 = src.match(/\n(##\s+(?:Validation|End-of-Lab Validation|Summary|Next Steps)[\s\S]*)$/i);
    const manifestMods = Array.isArray(options.manifest?.modules) ? options.manifest.modules : [];
    appendLabOpening(deck, {
      introMd,
      postMd: postMatch0 ? postMatch0[1] : "",
      labTitle,
      modules: split.modules.map((m) => ({ stepLabel: m.stepLabel, title: m.title, minutes: (manifestMods.find((x) => Number(x.order) === Number(m.order)) || {}).minutes })),
    });

    // Append structured slide sequence for every topic in the lab
    const productsText = Array.isArray(options.manifest?.products)
      ? options.manifest.products.join(", ")
      : "";
    for (const mod of split.modules) {
      const mMeta =
        manifestMods.find((m) => Number(m.order) === Number(mod.order)) || mod.moduleInfo || {};
      const modHints = {
        featureId: mMeta.id || mod.id || null,
        labTitle,
        stepLabel: mod.stepLabel,
        topicTitle: mod.title,
        levelText: mMeta.level ? `Level ${mMeta.level}` : "",
        estimatedTime: mMeta.minutes ? `~${mMeta.minutes} min` : "",
        products: productsText,
        agentName: options.manifest?.agentName || options.manifest?.options?.agentName || "",
        harness: moduleReadingHarness(options.manifest, mMeta),
        trainingDigest: mMeta.trainingDigest || null,
        manifest: options.manifest || null,
      };
      const parsedMod = parseTopicMarkdownStructure(mod.markdown, modHints);
      appendLabTopicSlides(deck, parsedMod, modHints, { mode: "lab" });
    }

    // The lab's own wrap-up (validation, end-to-end test, cleanup, glossary, recap) and one sources slide for every topic.
    appendLabClosing(deck, { postMd: postMatch0 ? postMatch0[1] : "", labTitle }, appendLabSources);

    appendBrandInfoSlide(deck, labTitle);
    return deck.toPptxBuffer();
  }

  // Check if `markdown` is a standalone topic module (e.g. from `splitGeneratedLabModules`)
  const standaloneHints = {
    labTitle: options.manifest?.title || "",
    topicTitle: options.title || "",
    manifest: options.manifest || null,
  };
  const candidateTopic = parseTopicMarkdownStructure(src, standaloneHints);
  if (candidateTopic.isStructuredTopic && candidateTopic.steps.length > 0) {
    const deck = new LabDeck({
      title: options.title || candidateTopic.meta.topicTitle,
      branding: options.branding,
      resolveImageBuffer: options.resolveImageBuffer,
    });
    appendLabTopicSlides(deck, candidateTopic, standaloneHints, { mode: "topic" });
    return deck.toPptxBuffer();
  }

  // Generic Markdown fallback (e.g. `00 - Overview` or custom Markdown)
  const deck = new LabDeck({
    title: options.title || candidateTopic.meta.topicTitle || "Presentation",
    branding: options.branding,
    resolveImageBuffer: options.resolveImageBuffer,
  });
  appendGenericTopicOrMarkdown(deck, src, options);
  appendBrandInfoSlide(deck, deck.title);
  return deck.toPptxBuffer();
}

function appendGenericTopicOrMarkdown(deck, src, options) {
  appendGenericMarkdownSlides(deck, src, {
    title: options.title || deck.title,
    includeCover: true,
    kickerPrefix: "OVERVIEW",
  });
}

export const buildPptxFromLabMarkdown = renderMarkdownToPptxBuffer;
export const buildTopicPptxFromMarkdown = renderTopicToPptxBuffer;

// The deck assembler and its drawing helpers, for the pre-lab training decks (training-pptx.js), which draw
// their own slides on the same theme, notes, and package code as every other deck.
export { PptxDeckAssembler, SlideBuilder, SLIDE_CX, SLIDE_CY, COLORS, blendHex, normalizeHexColor, xmlEscape, stripMarkdownFormatting };

// What the lab deck's slide builders (lab-deck-kit.js, lab-deck-slides.js) measure and size text with. The two modules import
// this file and are imported by it, so they read these only inside functions, never while the modules load.
export { CARD_INSETS, BODY_LADDER, fitParagraphStack, measureStackEmu, scaleParagraphs, packByFit, tableLayout, packTableRows };
export const currentFonts = () => ({ heading: FONT_HEADING, body: FONT_BODY, code: FONT_CODE });
