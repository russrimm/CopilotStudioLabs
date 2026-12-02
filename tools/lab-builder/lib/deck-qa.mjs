/**
 * Design QA for a generated PowerPoint deck, judged from the finished file (slide XML), never from the builder's
 * intentions. Pure Node: no PowerPoint, no renderer, no network. It is what keeps a deck from shipping with:
 *
 *   overflow   text that needs more room than its shape has (measured with the same width table the builders use)
 *   font       text under the minimum size (12 pt for content, 10 pt for the footer, slide number, eyebrow, and small caps labels)
 *   overlap    two shapes whose text lands on top of each other
 *   alt        a picture, diagram, or table with no text description, or a shape with no text that is not marked decorative
 *   contrast   text under 4.5:1 against the color behind it
 *
 * It also reports, without failing, how full each slide is (`warnings`): a slide that leaves most of its area empty, or
 * carries a wall of text, is worth a look but is not a build failure.
 *
 * `auditPptx(buffer)` returns `{ slides, problems, warnings, stats }`; a problem is `{ slide, rule, shape, message }`.
 */

import { readZipStrict } from "./ooxml-strict.mjs";
import { linesHeightEmu, wrapText } from "../../../portal/lib/lab-builder/pptx-text-fit.js";
import { contrastRatio } from "../../../portal/lib/lab-builder/color-contrast.js";

export const QA_DEFAULTS = Object.freeze({
  minBodyPt: 12,
  minChromePt: 10,
  minContrast: 4.5,
  minPictureAlt: 8,
  minDiagramAlt: 15,
  overflowSlack: 1.03,
  // The lowest a slide's content may sit before it is over the footer, in EMU, and the slide size.
  slideW: 12192000,
  slideH: 6858000,
  footerTop: 6858000 - 365760,
});

/** Shapes that carry the footer, the slide number, and the small labels around a slide; they may be 10 pt. */
const CHROME_NAME = /^(Footer Context|Slide Counter|Series|Eyebrow|Slide Kicker|Slide Badge|Part Tag|Image Caption)$/;
const EMU_PER_PT = 12700;

const decode = (text) => String(text).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const attrOf = (xml, name) => (xml.match(new RegExp(`\\b${name}="([^"]*)"`)) || [null, null])[1];
const hexOf = (xml) => ((xml.match(/<a:solidFill>\s*<a:srgbClr val="([0-9A-Fa-f]{6})"/) || [null, ""])[1] || "").toUpperCase() || null;

/** The paragraphs of a text body: runs (text, size, bold, color, face) and the paragraph's spacing. */
function parseParagraphs(body) {
  return [...body.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((m) => {
    const p = m[1];
    const pPr = (p.match(/<a:pPr([^>]*)>/) || [null, ""])[1];
    const runs = [...p.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)].map((r) => {
      const rPr = (r[1].match(/<a:rPr([^>]*)>/) || [null, ""])[1];
      const inner = (r[1].match(/<a:rPr[^>]*>([\s\S]*?)<\/a:rPr>/) || [null, ""])[1];
      return {
        text: decode((r[1].match(/<a:t[^>]*>([^<]*)<\/a:t>/) || [null, ""])[1]),
        sizePt: Number(attrOf(rPr, "sz") || 1800) / 100,
        bold: attrOf(rPr, "b") === "1",
        font: (inner.match(/<a:latin typeface="([^"]*)"/) || [null, ""])[1],
        color: hexOf(inner),
      };
    });
    const marL = Number(attrOf(pPr, "marL") || 0);
    return {
      runs: runs.filter((r) => r.text),
      text: runs.map((r) => r.text).join(""),
      indent: marL,
      spacingPct: Number((p.match(/<a:lnSpc><a:spcPct val="(\d+)"/) || [null, "100000"])[1]),
      afterPt: Number((p.match(/<a:spcAft><a:spcPts val="(\d+)"/) || [null, "0"])[1]) / 100,
      beforePt: Number((p.match(/<a:spcBef><a:spcPts val="(\d+)"/) || [null, "0"])[1]) / 100,
    };
  });
}

/** Group rectangles of a slide, so a child shape can be mapped to slide coordinates. */
function parseGroups(xml) {
  return [...xml.matchAll(/<p:grpSp>([\s\S]*?)<\/p:grpSp>/g)].map((m) => {
    const x = m[1].match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>\s*<a:chOff x="(-?\d+)" y="(-?\d+)"\/>\s*<a:chExt cx="(\d+)" cy="(\d+)"\/>/);
    return {
      start: m.index,
      end: m.index + m[0].length,
      name: decode((m[1].match(/<p:cNvPr id="\d+" name="([^"]*)"/) || [null, ""])[1]),
      descr: decode((m[1].match(/<p:cNvPr id="\d+" name="[^"]*" descr="([^"]*)"/) || [null, ""])[1]),
      decorative: /<adec:decorative\b[^>]*val="1"/.test(m[1].slice(0, 600)),
      map: x ? { off: [Number(x[1]), Number(x[2])], ext: [Number(x[3]), Number(x[4])], chOff: [Number(x[5]), Number(x[6])], chExt: [Number(x[7]), Number(x[8])] } : null,
    };
  });
}

function toSlide(group, x, y, cx, cy) {
  if (!group?.map) return { x, y, cx, cy };
  const { off, ext, chOff, chExt } = group.map;
  const sx = chExt[0] ? ext[0] / chExt[0] : 1;
  const sy = chExt[1] ? ext[1] / chExt[1] : 1;
  return { x: Math.round(off[0] + (x - chOff[0]) * sx), y: Math.round(off[1] + (y - chOff[1]) * sy), cx: Math.round(cx * sx), cy: Math.round(cy * sy) };
}

/** Every shape, picture, and table of one slide, in drawing order, with its rectangle in slide coordinates. */
export function parseSlide(xml) {
  const groups = parseGroups(xml);
  const items = [];
  const rect = (body, at) => {
    const off = body.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/);
    const ext = body.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);
    const group = groups.filter((g) => at > g.start && at < g.end).pop();
    return toSlide(group, off ? Number(off[1]) : 0, off ? Number(off[2]) : 0, ext ? Number(ext[1]) : 0, ext ? Number(ext[2]) : 0);
  };
  for (const m of xml.matchAll(/<p:(sp|pic|graphicFrame)>([\s\S]*?)<\/p:\1>/g)) {
    const [, type, body] = m;
    const name = decode((body.match(/<p:cNvPr id="\d+" name="([^"]*)"/) || [null, ""])[1]);
    const descr = decode((body.match(/<p:cNvPr id="\d+" name="[^"]*" descr="([^"]*)"/) || [null, ""])[1]);
    const decorative = /<adec:decorative\b[^>]*val="1"/.test(body);
    const r = rect(body, m.index);
    const inGroup = groups.some((g) => m.index > g.start && m.index < g.end);
    if (type === "sp") {
      const spPr = (body.match(/<p:spPr>([\s\S]*?)<\/p:spPr>/) || [null, ""])[1];
      const bodyPr = (body.match(/<a:bodyPr([^>]*)>/) || [null, ""])[1];
      const inset = (n, d) => Number(attrOf(bodyPr, n) ?? d);
      const fillMatch = spPr.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, "").match(/<a:solidFill><a:srgbClr val="([0-9A-Fa-f]{6})"/);
      items.push({
        type: "text",
        name,
        descr,
        decorative,
        inGroup,
        placeholder: /<p:ph\b/.test(body),
        phType: (body.match(/<p:ph\b[^>]*\btype="([^"]*)"/) || [null, ""])[1],
        slideNumberField: /<a:fld\b[^>]*type="slidenum"/.test(body),
        ...r,
        fill: fillMatch ? fillMatch[1].toUpperCase() : null,
        insets: { l: inset("lIns", 91440), t: inset("tIns", 45720), r: inset("rIns", 91440), b: inset("bIns", 45720) },
        anchor: attrOf(bodyPr, "anchor") || "t",
        paragraphs: parseParagraphs(body),
        at: m.index,
      });
    } else if (type === "pic") {
      items.push({ type: "pic", name, descr, decorative, inGroup, ...r, at: m.index });
    } else {
      const grid = [...body.matchAll(/<a:gridCol w="(\d+)"/g)].map((c) => Number(c[1]));
      const rows = [...body.matchAll(/<a:tr h="(\d+)">([\s\S]*?)<\/a:tr>/g)].map((row) => ({
        h: Number(row[1]),
        cells: [...row[2].matchAll(/<a:tc(?: ([^>]*))?>([\s\S]*?)<\/a:tc>/g)].map((c) => {
          const tcPr = (c[2].match(/<a:tcPr([^>]*)>/) || [null, ""])[1];
          return {
            span: Number(attrOf(c[1] || "", "gridSpan") || 1),
            paragraphs: parseParagraphs(c[2]),
            marL: Number(attrOf(tcPr, "marL") ?? 91440),
            marR: Number(attrOf(tcPr, "marR") ?? 91440),
            marT: Number(attrOf(tcPr, "marT") ?? 45720),
            marB: Number(attrOf(tcPr, "marB") ?? 45720),
          };
        }),
      }));
      const cells = [...body.matchAll(/<a:tc>([\s\S]*?)<\/a:tc>/g)].map((c) => ({
        paragraphs: parseParagraphs(c[1]),
        fill: ((c[1].match(/<\/a:lnB>\s*<a:solidFill><a:srgbClr val="([0-9A-Fa-f]{6})"/) || [null, ""])[1] || "").toUpperCase() || null,
      }));
      items.push({ type: "table", name, descr, decorative, inGroup, ...r, cells, grid, rows, at: m.index });
    }
  }
  const bg = ((xml.match(/<p:bg>[\s\S]*?<a:srgbClr val="([0-9A-Fa-f]{6})"/) || [null, "FFFFFF"])[1]).toUpperCase();
  return { items, groups, bg };
}

/** Estimated height of a text shape's paragraphs, from the width table the builders use. */
export function estimateTextHeight(item) {
  const width = item.cx - item.insets.l - item.insets.r;
  let total = 0;
  const paragraphs = item.paragraphs.filter((p) => p.text);
  paragraphs.forEach((p, i) => {
    const size = Math.max(...p.runs.map((r) => r.sizePt), 0) || 18;
    const boldChars = p.runs.filter((r) => r.bold || /semibold/i.test(r.font)).reduce((s, r) => s + r.text.length, 0);
    const bold = p.text.length ? boldChars / p.text.length : 0;
    const font = p.runs[0]?.font || "Segoe UI";
    const lines = wrapText(p.text, Math.max(width - p.indent, 100000), size, font, { bold }).length;
    total += linesHeightEmu(lines, size, font, p.spacingPct) + Math.round((p.beforePt + (i === paragraphs.length - 1 ? 0 : p.afterPt)) * EMU_PER_PT);
  });
  return total;
}

/** Where a text shape's text actually sits: its full width, and the height its text needs placed by its anchor. */
export function textExtent(item) {
  const need = estimateTextHeight(item);
  const areaTop = item.y + item.insets.t;
  const areaH = Math.max(0, item.cy - item.insets.t - item.insets.b);
  const h = Math.min(need, areaH || need);
  let top = areaTop;
  if (item.anchor === "ctr") top = areaTop + (areaH - h) / 2;
  else if (item.anchor === "b") top = areaTop + areaH - h;
  return { x: item.x + item.insets.l, r: item.x + item.cx - item.insets.r, y: top, b: top + h };
}

/** The height a table really takes: PowerPoint grows a row to fit its wrapped text, so the frame in the file can be too short. */
export function tableHeight(item) {
  if (!item.rows?.length) return item.cy;
  const cols = item.grid?.length ? item.grid : [item.cx];
  let total = 0;
  for (const row of item.rows) {
    let need = row.h;
    let col = 0;
    for (const cell of row.cells) {
      const width = cols.slice(col, col + cell.span).reduce((a, b) => a + b, 0) || item.cx / Math.max(1, row.cells.length);
      col += cell.span;
      const textH = estimateTextHeight({ cx: width, insets: { l: cell.marL, r: cell.marR }, paragraphs: cell.paragraphs });
      need = Math.max(need, textH + cell.marT + cell.marB);
    }
    total += need;
  }
  return total;
}

const hasText = (item) => item.type === "text" && item.paragraphs.some((p) => p.text.trim());
const isUpperLabel = (text) => text.length <= 48 && text === text.toUpperCase() && /[A-Z]/.test(text);

/**
 * Audit one slide. `label` names it in messages. Returns `{ problems, warnings }`.
 */
export function auditSlide(xml, label, options = {}) {
  const o = { ...QA_DEFAULTS, ...options };
  const { items, bg } = parseSlide(xml);
  const problems = [];
  const warnings = [];
  const add = (rule, shape, message) => problems.push({ slide: label, rule, shape, message });

  const texts = items.filter(hasText);

  // Font floor.
  for (const item of texts) {
    for (const p of item.paragraphs) {
      for (const r of p.runs) {
        if (!r.text.trim()) continue;
        const chrome = CHROME_NAME.test(item.name) || (isUpperLabel(r.text.trim()) && r.sizePt >= o.minChromePt);
        const floor = chrome ? o.minChromePt : o.minBodyPt;
        if (r.sizePt + 1e-6 < floor) add("font", item.name, `"${r.text.slice(0, 40)}" is ${r.sizePt} pt, under the ${floor} pt minimum`);
      }
    }
  }
  for (const item of items.filter((i) => i.type === "table")) {
    for (const cell of item.cells) {
      for (const p of cell.paragraphs) for (const r of p.runs) if (r.sizePt + 1e-6 < o.minBodyPt) add("font", item.name, `table text "${r.text.slice(0, 40)}" is ${r.sizePt} pt, under the ${o.minBodyPt} pt minimum`);
    }
  }

  // Overflow.
  for (const item of texts) {
    const need = estimateTextHeight(item);
    const have = item.cy - item.insets.t - item.insets.b;
    if (need > have * o.overflowSlack + EMU_PER_PT) add("overflow", item.name, `the text needs ${Math.round(need / EMU_PER_PT)} pt of height but the shape has ${Math.round(have / EMU_PER_PT)} pt`);
    if (item.x < 0 || item.y < 0 || item.x + item.cx > o.slideW + 1 || item.y + item.cy > o.slideH + 1) add("overflow", item.name, "the shape leaves the slide");
  }

  // Overlap of text with text.
  const extents = texts.map((item) => ({ item, ext: textExtent(item) }));
  for (let i = 0; i < extents.length; i += 1) {
    for (let j = i + 1; j < extents.length; j += 1) {
      const a = extents[i].ext;
      const b = extents[j].ext;
      const overlapX = Math.min(a.r, b.r) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.b, b.b) - Math.max(a.y, b.y);
      if (overlapX > EMU_PER_PT && overlapY > EMU_PER_PT) add("overlap", extents[i].item.name, `its text overlaps the text of "${extents[j].item.name}"`);
    }
  }

  // Alt text and decorative marks.
  for (const item of items) {
    if (item.type === "pic" && !item.decorative && (item.descr || "").trim().length < o.minPictureAlt) add("alt", item.name, "a picture with no alt text");
    if (item.type === "table" && (item.descr || "").trim().length < o.minDiagramAlt) add("alt", item.name, "a table with no text description");
    if (item.type === "text" && !item.placeholder && !item.inGroup && !hasText(item) && !item.decorative) add("alt", item.name, "a shape with no text that is not marked decorative");
  }
  for (const group of parseGroups(xml)) {
    if (!group.decorative && group.descr.trim().length < o.minDiagramAlt) add("alt", group.name, "a diagram group with no text description");
  }

  // Contrast of every run against the color behind it.
  const backdrops = items.filter((i) => i.type === "text" && i.fill);
  const behind = (item, centerX, centerY) => {
    if (item.fill) return item.fill;
    let color = bg;
    for (const b of backdrops) {
      if (b.at >= item.at) break;
      if (centerX >= b.x && centerX <= b.x + b.cx && centerY >= b.y && centerY <= b.y + b.cy) color = b.fill;
    }
    return color;
  };
  for (const item of texts) {
    const ext = textExtent(item);
    const ground = behind(item, (ext.x + ext.r) / 2, (ext.y + ext.b) / 2);
    for (const p of item.paragraphs) {
      for (const r of p.runs) {
        if (!r.text.trim() || !r.color) continue;
        const ratio = contrastRatio(r.color, ground);
        if (ratio + 1e-6 < o.minContrast) add("contrast", item.name, `"${r.text.slice(0, 30)}" (${r.color}) on ${ground} is ${ratio.toFixed(2)}:1, under ${o.minContrast}:1`);
      }
    }
  }
  for (const item of items.filter((i) => i.type === "table")) {
    for (const cell of item.cells) {
      if (!cell.fill) continue;
      for (const p of cell.paragraphs) {
        for (const r of p.runs) {
          if (!r.text.trim() || !r.color) continue;
          const ratio = contrastRatio(r.color, cell.fill);
          if (ratio + 1e-6 < o.minContrast) add("contrast", item.name, `table text "${r.text.slice(0, 30)}" (${r.color}) on ${cell.fill} is ${ratio.toFixed(2)}:1, under ${o.minContrast}:1`);
        }
      }
    }
  }

  // Fullness (warnings only): the lowest content on the slide, and the number of words.
  const content = items.filter((i) => !CHROME_NAME.test(i.name) && !i.decorative && i.y + i.cy < o.footerTop + 1 && i.y > 1000000);
  const words = texts.reduce((sum, i) => sum + i.paragraphs.reduce((s, p) => s + p.text.split(/\s+/).filter(Boolean).length, 0), 0);
  const lowest = content.length ? Math.max(...content.map((i) => (i.type === "text" ? textExtent(i).b : i.y + i.cy))) : 0;
  const fill = content.length ? (lowest - 1220000) / (6200000 - 1220000) : 1;
  if (content.length && fill < 0.45 && words > 0) warnings.push({ slide: label, rule: "sparse", message: `content ends ${Math.round(fill * 100)}% of the way down the slide` });
  if (words > 150) warnings.push({ slide: label, rule: "dense", message: `${words} words on one slide` });
  return { problems, warnings, stats: { words, fill: Math.max(0, Math.min(1, fill)) } };
}

/** Audit every slide of a deck buffer. */
export function auditPptx(buffer, options = {}) {
  const zip = readZipStrict(buffer, { opc: false });
  const names = [...zip.entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const problems = [];
  const warnings = [];
  const perSlide = [];
  names.forEach((name) => {
    const number = Number(name.match(/\d+/)[0]);
    const xml = zip.entries.get(name).toString("utf8");
    const result = auditSlide(xml, `slide ${number}`, options);
    problems.push(...result.problems);
    warnings.push(...result.warnings);
    perSlide.push({ number, ...result.stats });
    const notes = zip.entries.get(`ppt/notesSlides/notesSlide${number}.xml`);
    if (!notes) warnings.push({ slide: `slide ${number}`, rule: "notes", message: "no speaker notes" });
  });
  const fills = perSlide.map((s) => s.fill);
  return {
    slides: names.length,
    problems,
    warnings,
    stats: { averageFill: fills.length ? fills.reduce((a, b) => a + b, 0) / fills.length : 0, slides: perSlide },
  };
}

/** One line per problem, grouped by rule, for a console or a test failure message. */
export function formatQaProblems(problems, limit = 40) {
  const lines = problems.slice(0, limit).map((p) => `${p.slide}: [${p.rule}] ${p.shape}: ${p.message}`);
  if (problems.length > limit) lines.push(`...and ${problems.length - limit} more`);
  return lines.join("\n");
}
