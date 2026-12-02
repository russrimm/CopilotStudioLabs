/**
 * Drawing primitives for the lab decks: the owner's reference look (striped white cards, tinted callouts with a bold lead-in,
 * rounded pills, numbered circles, a dark cover with a concentric-circle motif) built from the slide builder's own shapes.
 * Every function takes a slide (a LabSlide from pptx-builder.js), measures its text before it draws, and returns the height
 * it used, so a slide module can stack blocks without guessing.
 *
 * Colors have one meaning in a deck: structure is the brand primary, emphasis the brand secondary, green is "do" and
 * "check", red is "avoid", amber is "watch for", purple is the quiz. A brand profile changes the colors, never the layout,
 * and every text color is checked at 4.5:1 against what is behind it. This module reads pptx-builder.js only inside
 * functions (the two modules import each other).
 */

import * as B from "./pptx-builder.js";
import { fillForWhiteText, readableOn } from "./color-contrast.js";

export const MARGIN = 640080;
export const CONTENT_W = 12192000 - 2 * MARGIN;
export const BODY_BOTTOM = 6330000;
export const GAP = 182880;

const STYLE_KEY = Symbol("labStyle");

/** The palette of one deck, from its brand colors. Cached on the deck. */
export function labStyle(deck) {
  if (deck[STYLE_KEY]) return deck[STYLE_KEY];
  const brand = deck.primaryBrandHex;
  let dark = B.blendHex(brand, "0B1220", 0.82);
  for (let i = 0; i < 6 && contrast(dark, "FFFFFF") < 12; i += 1) dark = B.blendHex(dark, "000000", 0.2);
  const tint = (hex, w = 0.9) => B.blendHex(hex, "FFFFFF", w);
  const emphasis = deck.secondaryHex || brand;
  const style = {
    dark,
    darkLift: (w) => B.blendHex(dark, brand, w),
    page: tint(brand, 0.95),
    brand,
    primary: deck.primaryHex,
    primaryDark: deck.primaryDarkHex,
    primaryFill: deck.primaryFillHex || fillForWhiteText(brand),
    tint: deck.primaryTintHex,
    border: deck.primaryBorderHex,
    emphasis,
    emphasisText: readableOn(emphasis, ["FFFFFF", deck.primaryTintHex]),
    onDark: readableOn(B.blendHex(brand, "FFFFFF", 0.62), dark),
    onDarkMuted: readableOn("CBD5E1", dark),
    codeLabel: readableOn(B.blendHex(brand, "FFFFFF", 0.62), B.COLORS.codeBg),
    do: B.COLORS.successAccent,
    avoid: "B91C1C",
    watch: B.COLORS.warnAccent,
    quiz: B.COLORS.quizAccent,
    tintOf: tint,
  };
  deck[STYLE_KEY] = style;
  return style;
}

function contrast(a, b) {
  const lum = (hex) => {
    const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Equal columns across `cx`: [{ x, cx }]. */
export function columns(x, cx, count, gap = GAP) {
  const each = Math.floor((cx - gap * (count - 1)) / count);
  return Array.from({ length: count }, (_v, i) => ({ x: x + i * (each + gap), cx: i === count - 1 ? cx - (each + gap) * (count - 1) : each }));
}

/** A paragraph of slide text; `markdown` carries bold and links, never raw syntax. */
export function para(markdown, o = {}) {
  return { markdown, sizePt: 14, colorHex: B.COLORS.body, spaceAfterPt: 6, ...o };
}

/** A bold lead line inside a card; scaled with the card's text. */
export function lead(text, deck, o = {}) {
  const fonts = B.currentFonts();
  return { text, sizePt: 15, bold: true, isHeading: true, colorHex: labStyle(deck).primaryDark, font: fonts.heading, spaceAfterPt: 6, ...o };
}

const STRIPE_W = 73152;
const STRIPE_INSETS = { l: 265000, t: 150000, r: 190000, b: 150000 };

/**
 * White cards with a colored stripe down the left edge (the stripe color is the card's role), drawn side by side with one
 * shared height. Specs: { x, y, cx, cy, hug, stripeHex, heading, headingColorHex, paragraphs, fillHex, maxBodyPt, minCy, name }.
 * Returns the drawn heights.
 */
export function stripeCards(slide, specs) {
  const heights = slide.addCards(
    specs.map((s) => ({
      geom: "rect",
      fillHex: B.COLORS.cardBg,
      borderHex: B.COLORS.borderLight,
      insets: STRIPE_INSETS,
      hug: true,
      ...s,
    })),
  );
  specs.forEach((s, i) => {
    slide.addShape({ name: "Card Stripe", decorative: true, x: s.x, y: s.y, cx: STRIPE_W, cy: heights[i], fillHex: s.stripeHex, paragraphs: [{ text: "", sizePt: 2 }] });
  });
  return heights;
}

/** The height a callout needs for its text at `pt` (never under 12), so a slide can reserve room before it draws. */
export function calloutNeed({ label, text, cx, pt = 14 }) {
  const paragraphs = [{ markdown: `**${label}** ${text}`, sizePt: pt, spaceAfterPt: 0 }];
  return B.measureStackEmu(paragraphs, cx - STRIPE_INSETS.l - STRIPE_INSETS.r) + STRIPE_INSETS.t + STRIPE_INSETS.b;
}

/** The height a card needs for its heading and paragraphs at body size `pt` (never under 12), insets included. */
export function cardNeed(spec, pt) {
  const insets = spec.insets || STRIPE_INSETS;
  const paragraphs = [
    ...(spec.heading ? [{ text: spec.heading, sizePt: 13.5, bold: true, isHeading: true, font: B.currentFonts().heading, spaceAfterPt: 8 }] : []),
    ...spec.paragraphs,
  ];
  return B.measureStackEmu(B.scaleParagraphs(paragraphs, pt), spec.cx - insets.l - insets.r) + insets.t + insets.b;
}

/**
 * Cards stacked down a column at one text size: the largest size (20 pt down to 12) at which they all fit `avail`, each as
 * tall as its text needs, with the spare room shared among them (never more than 40 percent of a card's own height).
 * Draws them and returns the size.
 */
export function stackedCards(slide, specs, { y, avail, gap = 120000, maxPt = 20, spareCap = 0.25 }) {
  const ladder = B.BODY_LADDER.filter((p) => p <= maxPt);
  let pt = ladder[ladder.length - 1];
  let needs = specs.map((s) => cardNeed(s, pt));
  for (const candidate of ladder) {
    const trial = specs.map((s) => cardNeed(s, candidate));
    if (trial.reduce((a, b) => a + b, 0) + gap * (specs.length - 1) <= avail) {
      pt = candidate;
      needs = trial;
      break;
    }
  }
  const spare = Math.max(0, avail - needs.reduce((a, b) => a + b, 0) - gap * (specs.length - 1));
  const share = Math.floor(spare / specs.length);
  // A slide that the cards fill less than about 60 percent gets more spare room per card (a narrow brand font leaves more).
  const cap = needs.reduce((a, b) => a + b, 0) + gap * (specs.length - 1) < avail * 0.6 ? Math.max(spareCap, 0.5) : spareCap;
  let top = y;
  specs.forEach((s, i) => {
    const cy = needs[i] + Math.min(share, Math.floor(needs[i] * cap));
    // Spare room goes into the top and bottom insets (text at the top of its box), so the text sits in the middle of the card.
    const base = s.insets || STRIPE_INSETS;
    const extra = cy - needs[i];
    stripeCards(slide, [{ ...s, y: top, cy, hug: false, maxBodyPt: pt, anchor: "t", insets: { ...base, t: base.t + Math.floor(extra / 2), b: base.b + Math.ceil(extra / 2) } }]);
    top += cy + gap;
  });
  return pt;
}

/** Whether cards stacked down a column fit `avail` at the 12 pt floor. */
export function stackFits(specs, { avail, gap = 120000 }) {
  return specs.reduce((sum, s) => sum + cardNeed(s, 12), 0) + gap * (specs.length - 1) <= avail;
}

/**
 * Widths for rows of two cards side by side that make the cards of a row about equally tall: the card with less text is
 * narrower. `rows` is a list of [left spec, right spec]; one split serves every row so the columns line up. The split is
 * the one with the least total height, nearest the middle on a tie.
 */
export function balancedColumns(x, cx, rows, { gap = GAP, pt = 15, minShare = 0.36 } = {}) {
  const total = cx - gap;
  let best = null;
  for (let share = minShare; share <= 1 - minShare + 1e-9; share += 0.02) {
    const w0 = Math.round(total * share);
    const w1 = total - w0;
    const h = rows.reduce((sum, [a, b]) => sum + Math.max(cardNeed({ ...a, cx: w0 }, pt), cardNeed({ ...b, cx: w1 }, pt)), 0);
    if (!best || h < best.h - 20000 || (Math.abs(h - best.h) <= 20000 && Math.abs(share - 0.5) < Math.abs(best.share - 0.5))) best = { h, share, w0, w1 };
  }
  return [{ x, cx: best.w0 }, { x: x + best.w0 + gap, cx: best.w1 }];
}

/** A tinted box with a stripe and a bold lead-in ("Why it matters:"); returns its height. */
export function callout(slide, { x, y, cx, cy = 1400000, label, text, toneHex, maxBodyPt = 17, name = "Callout", minCy = 600000 }) {
  const body = [{ markdown: `**${label}** ${text}`, sizePt: 14, colorHex: B.COLORS.body, spaceAfterPt: 0 }];
  const [h] = stripeCards(slide, [
    { name, x, y, cx, cy, minCy, maxBodyPt, stripeHex: toneHex, fillHex: B.blendHex(toneHex, "FFFFFF", 0.93), borderHex: B.blendHex(toneHex, "FFFFFF", 0.78), paragraphs: body },
  ]);
  return h;
}

/** A rounded pill with one short word or phrase. */
export function pill(slide, { x, y, cx, cy = 300000, text, fillHex, textHex, borderHex, sizePt = 12, name = "Pill" }) {
  slide.addShape({
    name,
    x,
    y,
    cx,
    cy,
    geom: "roundRect",
    adj: 50000,
    fillHex,
    borderHex,
    align: "ctr",
    anchor: "ctr",
    insets: { l: 91440, t: 18000, r: 91440, b: 18000 },
    paragraphs: [{ text, sizePt, bold: true, colorHex: textHex, font: B.currentFonts().heading, align: "ctr", spaceAfterPt: 0 }],
  });
}

/** A numbered circle (white number on the brand fill that carries white text). */
export function numberCircle(slide, deck, { x, y, d = 380000, n, fillHex }) {
  slide.addShape({
    name: `Number ${n}`,
    x,
    y,
    cx: d,
    cy: d,
    geom: "ellipse",
    fillHex: fillHex || labStyle(deck).primaryFill,
    align: "ctr",
    anchor: "ctr",
    insets: { l: 0, t: 0, r: 0, b: 0 },
    paragraphs: [{ text: String(n), sizePt: 14, bold: true, colorHex: "FFFFFF", font: B.currentFonts().heading, align: "ctr", spaceAfterPt: 0 }],
  });
}

/** A dark code panel sized to its text, with a small label above the code. Returns its height. */
function codePanelSpec(deck, { x, y, cx, cy, label, lines, maxPt = 18, name = "Code Card" }) {
  const fonts = B.currentFonts();
  const style = labStyle(deck);
  const paragraphs = [
    ...(label ? [{ text: label.toUpperCase(), sizePt: 12, minPt: 12, bold: true, isHeading: false, colorHex: style.codeLabel, font: fonts.heading, tracking: 80, spaceAfterPt: 8 }] : []),
    ...lines.map((line) => ({ text: line.length ? line : " ", sizePt: 14, colorHex: B.COLORS.codeText, font: fonts.code, spaceAfterPt: 3, lineSpacingPct: 112000 })),
  ];
  return { name, x, y, cx, cy, hug: true, minCy: 900000, maxBodyPt: maxPt, fillHex: B.COLORS.codeBg, borderHex: B.COLORS.codeBorder, insets: { l: 228600, t: 182880, r: 228600, b: 182880 }, paragraphs };
}

export function codePanel(slide, deck, opts) {
  const [h] = slide.addCards([codePanelSpec(deck, opts)]);
  return h;
}

/** The height the code panel will have (it hugs its text), so the rest of the slide can be placed before it is drawn. */
export function codePanelHeight(slide, deck, opts) {
  const spec = codePanelSpec(deck, opts);
  return Math.min(spec.cy, Math.max(spec.minCy, cardNeed(spec, slide.cardBodyPt(spec))));
}

/** The dark cover: the full-height brand bar, the concentric circles, and the solid disc. */
export function coverMotif(slide, deck) {
  const style = labStyle(deck);
  const inch = (v) => Math.round(v * 914400);
  const center = { x: inch(10.45), y: inch(3.75) };
  const rings = [
    { d: 5.1, w: 0.12 },
    { d: 3.8, w: 0.2 },
    { d: 2.55, w: 0.3 },
  ];
  slide.addShape({ name: "Cover Brand Bar", decorative: true, x: 0, y: 0, cx: inch(0.26), cy: 6858000, fillHex: style.emphasis, paragraphs: [{ text: "", sizePt: 2 }] });
  for (const ring of rings) {
    slide.addShape({
      name: "Cover Circle",
      decorative: true,
      x: center.x - inch(ring.d / 2),
      y: center.y - inch(ring.d / 2),
      cx: inch(ring.d),
      cy: inch(ring.d),
      geom: "ellipse",
      fillHex: style.darkLift(ring.w),
      borderHex: style.darkLift(0.45),
      paragraphs: [{ text: "", sizePt: 2 }],
    });
  }
  slide.addShape({ name: "Cover Disc", decorative: true, x: center.x - inch(0.68), y: center.y - inch(0.68), cx: inch(1.36), cy: inch(1.36), geom: "ellipse", fillHex: style.emphasis, paragraphs: [{ text: "", sizePt: 2 }] });
}

/** Whether a picture is wide enough that steps read better above it than beside it. */
export const isPanorama = (media) => media.widthPx / Math.max(1, media.heightPx) > 2.3;
