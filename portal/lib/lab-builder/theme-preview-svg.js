/**
 * Mock slides for the PowerPoint theme step's "Match my brand profile" choice. A customer's colors cannot be pre-rendered, so
 * the same four sample slides the committed pictures show (theme-previews.js) are drawn here as small SVG pictures from the
 * design tokens the real deck renderer resolves for that brand (training-design.js resolveDesign): the same structure, emphasis,
 * dark, page, tint, and status colors, the same contrast-safe text colors, and the brand's font. The words come from the same
 * sample spec as the pictures, so the two cannot say different things.
 *
 * These are drawings, not renderings: the page labels them "Preview of your brand colors" and never presents them as a
 * PowerPoint picture. Pure Node; no PowerPoint, no dependency.
 */

import { getBrandFont } from "./brand-theme.js";
import { readableOn } from "./color-contrast.js";
import { PREVIEW_SLIDES, buildPreviewSpec } from "./theme-previews.js";

const W = 1280;
const H = 720;
const FALLBACK_FONT = '"Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif';

/** The colors the mock slides use, taken from a resolved design (and nothing else), so a test can hold them to the real renderer's. */
export function mockTokens(design) {
  return {
    navy: design.navy,
    page: design.page,
    ink: design.ink,
    card: design.card,
    cardLine: design.cardLine,
    accent: design.accent,
    accentText: design.accentText,
    accentTint: design.accentTint,
    highlight: design.highlight,
    highlightOnDark: design.highlightOnDark,
    gray: design.gray,
    tile: design.tile,
    onDark: design.onDark,
    white: design.white,
    codeFill: design.codeFill,
    codeText: design.codeText,
    onCode: readableOn(design.highlight, [design.codeFill]),
    statusDo: design.status.do.fill,
    statusCaution: design.status.caution.fill,
    statusPreview: design.status.preview.fill,
  };
}

const esc = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Break text into lines of about `chars` characters, on spaces. */
function wrap(text, chars) {
  const lines = [];
  let line = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + word).length > chars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function brandFontCss(design, brandFontId) {
  if (!design.font?.brand) return FALLBACK_FONT;
  const entry = getBrandFont(brandFontId);
  return entry.css || `"${design.font.brand}", ${FALLBACK_FONT}`;
}

/** One block of lines of text: `x`, `y` is the baseline of the first line. */
function textBlock(lines, { x, y, size, fill, weight = 400, lead = 1.3, family = null, spacing = 0, anchor = "start" }) {
  const spans = lines.map((line, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : Math.round(size * lead)}">${esc(line)}</tspan>`).join("");
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${family ? ` font-family='${family}'` : ""}${spacing ? ` letter-spacing="${spacing}"` : ""} text-anchor="${anchor}">${spans}</text>`;
}

const rect = (x, y, w, h, fill, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra ? ` ${extra}` : ""}/>`;

function chrome(t, spec, n, eyebrow, title) {
  return [
    rect(0, 0, W, H, t.page),
    textBlock([eyebrow], { x: 58, y: 60, size: 15, fill: t.accentText, weight: 600, spacing: 3 }),
    textBlock([title], { x: 58, y: 106, size: 36, fill: t.ink, weight: 600 }),
    textBlock([spec.footerContext], { x: 58, y: 698, size: 14, fill: t.gray }),
    textBlock([String(n)], { x: 1222, y: 698, size: 14, fill: t.gray, anchor: "end" }),
  ];
}

function callout(t, lead, text, y = 598) {
  return [
    rect(58, y, 1164, 58, t.accentTint),
    rect(58, y, 9, 58, t.highlight),
    `<text x="85" y="${y + 36}" font-size="20" fill="${t.ink}"><tspan font-weight="700">${esc(lead)}</tspan><tspan dx="10">${esc(text)}</tspan></text>`,
  ];
}

function coverSlide(t, s) {
  const b = s.body;
  const out = [rect(0, 0, W, H, t.navy), rect(0, 0, 28, H, t.highlight)];
  for (const [r, alpha] of [[270, 0.12], [203, 0.2], [135, 0.3]]) out.push(`<circle cx="1075" cy="360" r="${r}" fill="${t.accent}" fill-opacity="${alpha}"/>`);
  out.push(`<circle cx="1075" cy="360" r="72" fill="${t.highlight}"/>`);
  out.push(textBlock([s.eyebrow], { x: 87, y: 156, size: 18, fill: t.highlightOnDark, weight: 600, spacing: 3 }));
  out.push(textBlock(wrap(s.title, 22), { x: 87, y: 232, size: 58, fill: t.white, weight: 600, lead: 1.2 }));
  out.push(textBlock(wrap(b.subtitle, 46), { x: 87, y: 372, size: 24, fill: t.onDark, lead: 1.4 }));
  let px = 87;
  for (const tag of b.tags) {
    const w = Math.round(tag.length * 9.5 + 46);
    out.push(`<rect x="${px}" y="562" width="${w}" height="40" rx="20" fill="${t.accent}"/>`);
    out.push(textBlock([tag], { x: px + w / 2, y: 588, size: 16, fill: t.white, anchor: "middle" }));
    px += w + 14;
  }
  out.push(textBlock([b.series], { x: 87, y: 684, size: 15, fill: t.onDark }));
  return out;
}

function cardsSlide(t, spec, s, n) {
  const out = chrome(t, spec, n, s.eyebrow, s.title);
  const nodes = s.body.nodes;
  const gap = 18;
  const w = Math.floor((1164 - gap * (nodes.length - 1)) / nodes.length);
  nodes.forEach((node, i) => {
    const x = 58 + i * (w + gap);
    out.push(rect(x, 192, w, 270, t.card, `stroke="${t.cardLine}" stroke-width="1"`));
    out.push(rect(x, 192, 8, 270, t.accent));
    out.push(textBlock([node.label], { x: x + 30, y: 252, size: 28, fill: t.accentText, weight: 600 }));
    out.push(textBlock(wrap(node.plain, 21), { x: x + 30, y: 298, size: 21, fill: t.ink, lead: 1.35 }));
  });
  out.push(...callout(t, s.body.callout.lead, s.body.callout.text));
  return out;
}

function tableSlide(t, spec, s, n) {
  const out = chrome(t, spec, n, s.eyebrow, s.title);
  const rows = s.body.items;
  const colX = [58, 283, 1002, 1222];
  const rowH = 82;
  const top = 168;
  out.push(rect(58, top, 1164, 44, t.navy));
  [["Check", 70], ["What Microsoft Learn says", 295], ["Status", 1013]].forEach(([label, x]) => out.push(textBlock([label], { x, y: top + 29, size: 17, fill: t.white, weight: 600 })));
  const roleFill = { do: t.statusDo, caution: t.statusCaution, preview: t.statusPreview };
  rows.forEach((row, i) => {
    const y = top + 44 + i * rowH;
    out.push(rect(58, y, 1164, rowH, i % 2 ? t.tile : t.card, `stroke="${t.cardLine}" stroke-width="1"`));
    out.push(textBlock([row.label], { x: 70, y: y + 49, size: 22, fill: t.accentText, weight: 600 }));
    out.push(textBlock(wrap(row.text, 66), { x: 295, y: y + 49, size: 21, fill: t.ink }));
    const pw = Math.round(row.pill.length * 8.6 + 44);
    const px = Math.round((colX[2] + colX[3]) / 2 - pw / 2);
    out.push(`<rect x="${px}" y="${y + 21}" width="${pw}" height="38" rx="19" fill="${roleFill[row.role] || t.statusDo}"/>`);
    out.push(textBlock([row.pill], { x: px + pw / 2, y: y + 46, size: 15, fill: t.white, anchor: "middle" }));
  });
  out.push(...callout(t, s.body.callout.lead, s.body.callout.text));
  return out;
}

function promptSlide(t, spec, s, n) {
  const out = chrome(t, spec, n, s.eyebrow, s.title);
  const b = s.body;
  b.steps.forEach((step, i) => {
    const y = 145 + i * 142;
    out.push(rect(58, y, 640, 132, t.card, `stroke="${t.cardLine}" stroke-width="1"`));
    out.push(rect(58, y, 8, 132, t.accent));
    out.push(`<circle cx="105" cy="${y + 66}" r="23" fill="${t.accent}"/>`);
    out.push(textBlock([String(i + 1)], { x: 105, y: y + 73, size: 20, fill: t.white, anchor: "middle" }));
    out.push(textBlock(wrap(step, 32), { x: 148, y: y + 60, size: 25, fill: t.ink, lead: 1.3 }));
  });
  out.push(rect(733, 145, 489, 408, t.codeFill));
  out.push(rect(733, 145, 8, 408, t.highlight));
  out.push(textBlock([b.promptHeading.toUpperCase()], { x: 762, y: 184, size: 13, fill: t.onCode, weight: 600, spacing: 2 }));
  out.push(textBlock(wrap(b.prompt, 22), { x: 762, y: 232, size: 30, fill: t.codeText, lead: 1.35, family: 'Consolas, "Cascadia Mono", monospace' }));
  out.push(textBlock([b.expectedHeading.toUpperCase()], { x: 762, y: 362, size: 13, fill: t.onCode, weight: 600, spacing: 2 }));
  let y = 396;
  for (const line of b.expected) {
    const lines = wrap(line, 40);
    out.push(`<circle cx="772" cy="${y - 6}" r="3" fill="${t.onCode}"/>`);
    out.push(textBlock(lines, { x: 788, y, size: 18, fill: t.onDark, lead: 1.35 }));
    y += lines.length * 24 + 12;
  }
  out.push(...callout(t, b.callout.lead, b.callout.text));
  return out;
}

const DRAWERS = { title: (t, spec, s) => coverSlide(t, s), blocks: cardsSlide, know: tableSlide, demo: promptSlide };

/**
 * The four mock slides of a resolved design.
 *
 * @param {object} design the result of resolveDesign(branding, brandFont)
 * @param {{brandFontId?: string}} [options]
 * @returns {{id: string, label: string, alt: string, svg: string}[]}
 */
export function renderMockSlides(design, { brandFontId = null } = {}) {
  // The tokens are bare hex like the design's; SVG paints need the leading #.
  const tokens = Object.fromEntries(Object.entries(mockTokens(design)).map(([name, hex]) => [name, `#${hex}`]));
  const spec = buildPreviewSpec("blue-orange");
  const family = brandFontCss(design, brandFontId);
  return PREVIEW_SLIDES.map((slide, index) => {
    const source = spec.slides.find((s) => s.kind === slide.kind);
    const draw = DRAWERS[slide.kind];
    const body = draw(tokens, spec, source, index + 1).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family='${family}'>${body}</svg>`;
    return { id: slide.id, label: slide.label, alt: `Preview of your brand colors, ${slide.label.toLowerCase()} slide. ${slide.words}`, svg };
  });
}
