/**
 * The design system of the pre-lab training decks: colors by role, fonts, type sizes, spacing, and the measurements of
 * the components every slide is built from (card, header band, pill, number circle, chevron, callout, layer, table).
 *
 * The look follows the owner's four reference decks (a dark cover with a left bar and concentric circles around a solid disc;
 * light content slides with an eyebrow, a title, a footer, and a slide number; white cards with colored stripes; numbered
 * circles; chevron flows; tinted callouts; status pills; code panels). Everything is a native PowerPoint shape: no pictures
 * and no embedded fonts. The colors come from three curated palettes (deck-palettes.js), one per deck, picked from the topic.
 *
 * Color meaning (one meaning per color, in every deck):
 *   structure  headers, numbers, pills, links (the "accent" role; a brand profile's primary color)
 *   emphasis   the cover disc, callout stripes, chevrons (the "highlight" role; a brand profile's secondary color)
 *   dark       the cover, the divider, the dark panels, and the model layer of a stack
 *   green, red, amber, violet   do, avoid, caution, preview (each beside its word)
 *   green      the Standard harness           (always beside the harness name)
 *   purple     the Microsoft Copilot harness  (always beside the harness name)
 *   teal       the Customer Conversation harness
 *
 * Contrast: every text color is chosen for the surface it sits on (`readableOn`), so a pair that fails 4.5:1 is darkened
 * (or, on a dark surface, lightened) a little instead of changing the look. White text only sits on a fill that
 * reaches 4.5:1 with it. Large text (18 pt, or 14 pt bold) is held to the same 4.5:1: nothing here relies on the 3:1 allowance.
 */

import { SLIDE_CX, SLIDE_CY, blendHex, normalizeHexColor } from "./pptx-builder.js";
import { DEFAULT_BRAND } from "./brand-theme.js";
import { contrastRatio, fillForWhiteText, luminance, readableOn } from "./color-contrast.js";
import { getDeckPalette } from "./deck-palettes.js";

export const EMU_PER_INCH = 914400;
export const inch = (n) => Math.round(n * EMU_PER_INCH);

// ── Palette: the sample deck's colors ────────────────────────────────────────

export const SAMPLE_PALETTE = Object.freeze({
  ink: "1B2630",
  navy: "10303F",
  page: "F4F8FA",
  card: "FFFFFF",
  cardLine: "E3E7EA",
  teal: "0B6E99",
  tealTint: "DCEFF7",
  coral: "F26B4F",
  coralDark: "C2432A",
  green: "1E7A55",
  greenTint: "DDF0E6",
  purple: "7B3FE4",
  purpleTint: "EDE5FB",
  gray: "66727A",
  grayDark: "56646E",
  tile: "F1F4F6",
  tileLine: "C9D2D8",
  onDark: "D5DEE6",
  onDarkSoft: "C5D2DB",
  onDarkFooter: "B5C4D0",
  tableLine: "DDE2E6",
  white: "FFFFFF",
});

export const FONTS = Object.freeze({ heading: "Segoe UI Semibold", body: "Segoe UI" });

/**
 * Type sizes in points. Body text sits between 12 and 20: 12 is the floor nothing goes under, and text grows toward 20 when a
 * card has room, so a slide with little to say is set large rather than small in a big card. Labels and the footer are 10
 * and 11, as in the sample.
 */
export const TYPE = Object.freeze({
  coverTitle: Object.freeze([48, 44, 40, 36, 32, 28]),
  contentTitle: Object.freeze([30, 26, 24, 22]),
  subtitle: Object.freeze([20, 18, 16]),
  coverEyebrow: 14,
  eyebrow: [12, 11],
  pill: 12,
  series: 11,
  footer: 10,
  label: 10,
  cardHeading: 19,
  bodyMax: 20,
  bodyMin: 12,
  caption: 12,
  /** Body sizes a card may grow through, largest first. */
  grow: Object.freeze([20, 18, 17, 16, 15, 14]),
});

/** Line spacing (percent x 1000) for headings and body text. */
export const SPACING = Object.freeze({ heading: 92000, body: 100000 });

// ── Geometry (EMU) ───────────────────────────────────────────────────────────

export const GRID = Object.freeze({
  margin: inch(0.6),
  contentW: SLIDE_CX - inch(1.2),
  top: inch(1.5),
  bottom: inch(6.85),
  gap: inch(0.2),
  gapSmall: inch(0.1),
  pad: inch(0.25),
  eyebrowY: inch(0.42),
  eyebrowH: inch(0.3),
  titleY: inch(0.72),
  titleLimitY: inch(1.45),
  footerY: inch(7.08),
  footerH: inch(0.25),
  numberX: inch(12.13),
  numberY: inch(7.05),
  numberW: inch(0.6),
  numberH: inch(0.28),
  slideW: SLIDE_CX,
  slideH: SLIDE_CY,
});

/** The measurements of each component, so every slide kind draws it the same way. */
export const PARTS = Object.freeze({
  cardLine: 10160, // 0.8 pt
  schematicLine: 19050, // 1.5 pt
  stripeW: inch(0.08),
  calloutStripeW: inch(0.09),
  bandH: inch(0.85),
  bandHSmall: inch(0.6),
  pillH: inch(0.4),
  pillAdj: 50000,
  pillPadX: inch(0.28),
  pillGap: inch(0.15),
  circle: inch(0.42),
  circleLarge: inch(0.55),
  chevronW: inch(0.28),
  chevronH: inch(0.3),
  arrowW: inch(0.65),
  arrowH: inch(0.3),
  tableRowH: inch(0.46),
  cover: Object.freeze({
    barW: inch(0.28),
    textX: inch(0.9),
    textW: inch(7.6),
    eyebrowY: inch(1.35),
    titleY: inch(1.85),
    pillY: inch(5.85),
    seriesY: inch(6.85),
    // Three translucent rings (12, 20, and 30 percent of the structure color over the dark panel) and a solid emphasis disc.
    circles: Object.freeze([
      { d: 5.6, x: 8.4, y: 0.95, tone: "accent", alpha: 0.12 },
      { d: 4.2, x: 9.1, y: 1.65, tone: "accent", alpha: 0.2 },
      { d: 2.8, x: 9.8, y: 2.35, tone: "accent", alpha: 0.3 },
      { d: 1.5, x: 10.45, y: 3.0, tone: "highlight" },
    ]),
  }),
});

// ── Contrast ─────────────────────────────────────────────────────────────────
// The color math lives in color-contrast.js (shared with the topic-deck builder); these are re-exported for the tests and callers.

export { contrastRatio, fillForWhiteText, luminance, readableOn };

// ── Harness colors ───────────────────────────────────────────────────────────

const HARNESS_BASE = Object.freeze({
  standard: { fill: SAMPLE_PALETTE.green, tint: SAMPLE_PALETTE.greenTint },
  "microsoft-copilot": { fill: SAMPLE_PALETTE.purple, tint: SAMPLE_PALETTE.purpleTint },
  "customer-conversation": { fill: SAMPLE_PALETTE.teal, tint: SAMPLE_PALETTE.tealTint },
});

// ── Resolving the design for a deck (default or branded) ─────────────────────

const PORTAL_DEFAULT_PRIMARY = normalizeHexColor(DEFAULT_BRAND.primaryColor);

/**
 * The colors and fonts of one deck. With no brand profile this is the sample palette and Segoe UI exactly. With one,
 * the brand's primary color becomes the accent role, its secondary color the highlight role, a dark tone of the primary
 * the dark role, and its font both font roles; the layouts do not change. The portal's own default primary color is
 * not a brand choice, so a profile that sets only a font or a logo keeps the sample colors.
 *
 * @param {{primaryColor?: string, secondaryColor?: string}|null} branding
 * @param {string|null} brandFont office typeface name of the brand font, or null
 */
export function resolveDesign(branding = null, brandFont = null, { paletteId = null } = {}) {
  const P = SAMPLE_PALETTE;
  const pal = getDeckPalette(paletteId);
  const asked = branding?.primaryColor ? normalizeHexColor(branding.primaryColor, "") : "";
  const primary = asked && asked !== PORTAL_DEFAULT_PRIMARY ? asked : "";
  const secondary = branding?.secondaryColor ? normalizeHexColor(branding.secondaryColor, "") : "";
  const branded = Boolean(primary || secondary);

  // A deck's palette sets its ink, page, structure, emphasis, tint, and dark colors. A brand profile that sets colors replaces
  // the structure and emphasis colors (and the tint and dark tones derived from the structure color); the page goes neutral.
  const ink = pal.ink;
  const page = branded ? P.page : pal.page;
  const card = P.card;
  // Dark role: a very dark tone of the brand color; white and the on-dark grays read on it at 10:1 or better.
  let navy = pal.dark;
  if (primary) {
    navy = blendHex(primary, "06121B", 0.8);
    for (let i = 0; i < 20 && contrastRatio(navy, "FFFFFF") < 11; i += 1) navy = blendHex(navy, "000000", 0.1);
  }
  const accent = primary ? fillForWhiteText(primary) : fillForWhiteText(pal.structure);
  const accentTint = primary ? blendHex(accent, "FFFFFF", 0.88) : pal.tint;
  const accentText = readableOn(accent, [page, card, accentTint]);
  const highlight = secondary || pal.emphasis;
  const highlightFill = fillForWhiteText(highlight);
  const highlightInk = readableOn(highlightFill, [page, card, accentTint]);
  const highlightOnDark = readableOn(highlight, navy);

  const harness = {};
  for (const [id, base] of Object.entries(HARNESS_BASE)) {
    // A harness color is a fixed meaning, so a brand never recolors it.
    harness[id] = { fill: fillForWhiteText(base.fill), tint: base.tint, text: readableOn(base.fill, [card, base.tint]) };
  }
  // Fixed role colors, one meaning each in every deck: do, avoid, caution, preview. Each carries white text on its fill.
  const role = (color, tint) => ({ fill: fillForWhiteText(color), tint, text: readableOn(color, [page, card, tint]) });
  const status = {
    do: role("1E7A55", "DDF0E6"),
    avoid: role("C0392B", "FBE4E0"),
    caution: role("B45309", "FCEBD2"),
    preview: role("6B4FBB", "EDE5FB"),
  };

  const heading = brandFont || FONTS.heading;
  const body = brandFont || FONTS.body;
  return Object.freeze({
    branded: Boolean(primary || secondary || brandFont),
    colorsBranded: branded,
    paletteId: pal.id,
    font: Object.freeze({ heading, body, brand: brandFont || null, code: "Consolas" }),
    ink,
    navy,
    page,
    card,
    cardLine: P.cardLine,
    accent,
    accentText,
    accentTint,
    highlight,
    highlightFill,
    highlightInk,
    highlightOnDark,
    gray: readableOn(pal.muted, [page, card]),
    grayDark: readableOn(P.grayDark, [page, card, accentTint, P.tile]),
    tile: P.tile,
    tileLine: P.tileLine,
    tableLine: P.tableLine,
    onDark: P.onDark,
    onDarkSoft: P.onDarkSoft,
    onDarkFooter: P.onDarkFooter,
    codeFill: "1B2733",
    codeText: "E6EDF3",
    white: P.white,
    harness: Object.freeze(harness),
    status: Object.freeze(status),
  });
}

/**
 * The colors of a harness: its fill (carries white text), tint, and readable text color. An unknown harness uses the
 * accent role, so a new harness still reads; it always has its name beside the color.
 */
export function harnessColors(design, harnessId) {
  const known = design.harness[harnessId];
  if (known) return known;
  return { fill: design.accent, tint: design.accentTint, text: design.accentText };
}
