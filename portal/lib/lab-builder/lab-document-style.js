/**
 * The look of a learner lab document (PDF, Word, and the paged HTML lab), in one place: colors by role, type sizes,
 * page measurements, and the kinds of callout. The three builders read this file so a lab reads the same in every format
 * and in step with its companion training deck.
 *
 * Colors by role (one meaning each, in every format):
 *   ink         body text
 *   navy        the title (a dark shade of the structure color)
 *   structure   table header row, step numbers, section headings, links
 *   band        the pale tint of the structure color: table banding and callout background
 *   emphasis    the second brand color: "why" callouts
 *   warn        amber: "what was validated" and heads-up callouts (the same in every palette, so it keeps its meaning)
 *   muted       running header and footer, captions, subtitle
 *
 * A brand profile's primary color replaces the structure color and its secondary color replaces the emphasis color; the
 * layout and the roles stay. Text colors are darkened until they reach 4.5:1 against the surface they sit on, and the
 * header row fill is darkened until white text on it reaches 4.5:1.
 *
 * Pure and dependency-light so the offline CLI and the checker can use it.
 */

import { DEFAULT_BRAND, contrastRatio, ensureReadableColor, normalizeHexColor6 } from "./brand-theme.js";
import { DECK_PALETTES } from "./deck-palettes.js";

// Structure, emphasis, and ink come from the training decks' palette table, so a lab and its deck never drift apart.
const fromDeck = (id, navy, inkOverride) => {
  const p = DECK_PALETTES[id];
  return Object.freeze({ label: p.name, structure: `#${p.structure.toLowerCase()}`, emphasis: `#${p.emphasis.toLowerCase()}`, navy, ink: inkOverride || `#${p.ink.toLowerCase()}` });
};

/** Palettes keyed by the same ids the training decks use, so a lab can take the palette of its deck. */
export const LAB_DOC_PALETTES = Object.freeze({
  "purple-pink": fromDeck("purple-pink", "#24103f", "#222b33"),
  "teal-amber": fromDeck("teal-amber", "#0b2f2d"),
  "blue-orange": fromDeck("blue-orange", "#0b2a44"),
});

export const DEFAULT_LAB_DOC_PALETTE = "purple-pink";

const WHITE = "#ffffff";
const MUTED = "#5a6670";
const WARN = "#e9a23b";
const WARN_DARK_TARGET = "#6b4200";
const GREEN = "#1e7a55";
const BORDER = "#7d8791";
const CODE_BG = "#f1f3f5";
const DARK = "#0b0e14";

/** Type sizes in points (PDF and Word) and the page measurements of the PDF. Nothing is smaller than `minText`. */
export const LAB_DOC_TYPE = Object.freeze({
  title: 17,
  subtitle: 12,
  section: 13.6,
  step: 11.5,
  label: 11,
  body: 10.5,
  list: 10.3,
  table: 9.5,
  tableWide: 9,
  code: 9,
  caption: 8.5,
  runningText: 8,
  /** Running header and footer may be 8 pt; everything else on the page is 8.5 pt or larger (captions) or 9 pt or larger. */
  minText: 8,
  minBodyText: 9,
});

export const LAB_DOC_PAGE = Object.freeze({
  width: 612,
  height: 792,
  marginX: 54,
  marginTop: 62,
  marginBottom: 60,
  headerY: 33,
  footerY: 28,
  lineHeight: 1.45,
  imageMaxHeight: 330,
});

/** The words of the default footer (the owner's reference says the content is fictional). A brand profile's own footer text replaces it. */
export const LAB_DOC_FOOTER_NOTE = "Fictional training content";

/** Required sections of a lab document and the headings that satisfy each (case-insensitive prefix match). */
export const LAB_DOC_SECTIONS = Object.freeze([
  { id: "objectives", label: "Learning objectives", headings: ["learning objectives", "objectives"] },
  { id: "agenda", label: "Agenda or time estimate", headings: ["agenda", "time estimate"] },
  { id: "before-you-start", label: "Before you start", headings: ["before you start", "prerequisites"] },
  { id: "steps", label: "Steps", headings: ["step-by-step", "steps", "procedure"] },
  { id: "troubleshooting", label: "Troubleshooting", headings: ["troubleshooting"] },
  { id: "cleanup", label: "Clean up", headings: ["clean up", "cleanup"] },
  { id: "references", label: "References", headings: ["references", "where to go next", "further reading"] },
]);

/** Callout kinds: a bar color and a bold lead-in color. */
export const LAB_DOC_CALLOUT_KINDS = Object.freeze(["validated", "note", "why", "docs", "scenario", "tip", "info"]);

const LEAD_KIND = [
  [/^(what was validated|validated|validation)\b/i, "validated"],
  [/^(heads-up|important|warning|caution|run order|note|remember|before you)\b/i, "note"],
  [/^(why this wording|why it matters|why)\b/i, "why"],
  [/^(from the docs|microsoft learn|sources?)\b/i, "docs"],
  [/^(in your scenario|your scenario)\b/i, "scenario"],
  [/^(tip|pro tip|best practice)\b/i, "tip"],
];

/** The callout kind a bold lead-in word asks for ("From the docs:" is "docs"); anything else is "info". */
export function calloutKindForLead(lead) {
  const text = String(lead ?? "").replace(/[*_`]/g, "").trim();
  for (const [re, kind] of LEAD_KIND) if (re.test(text)) return kind;
  return "info";
}

function toRgb(hex) {
  const n = normalizeHexColor6(hex);
  return [1, 3, 5].map((i) => parseInt(n.slice(i, i + 2), 16));
}

function toHex(rgb) {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
}

/** `hex` moved `amount` (0 to 1) toward `towardHex`. */
export function blendHex(hex, towardHex, amount) {
  const a = toRgb(hex);
  const b = toRgb(towardHex);
  return toHex(a.map((c, i) => c + (b[i] - c) * amount));
}

/** A fill that white text reaches 4.5:1 on: the color itself when it does, else darkened. */
function fillForWhite(hex) {
  if (contrastRatio(hex, WHITE) >= 4.5) return normalizeHexColor6(hex);
  return ensureReadableColor(hex, [WHITE], DARK, 4.5);
}

/** `#rrggbb` as the three 0 to 1 numbers a PDF `rg` operator takes. */
export function pdfRgb(hex) {
  return toRgb(hex).map((c) => Number((c / 255).toFixed(3)));
}

/** `#rrggbb` as the six uppercase hex digits Word wants. */
export function wordHex(hex) {
  return normalizeHexColor6(hex).slice(1).toUpperCase();
}

/**
 * The resolved style of one lab document.
 * @param {{ branding?: object, palette?: string }} [options] a brand profile's colors and, optionally, a palette id
 */
export function resolveLabDocStyle({ branding = null, palette = null } = {}) {
  // A palette named in the branding options is the person's explicit PowerPoint theme (deck-theme.js): it wins over the brand's two colors.
  const explicitId = LAB_DOC_PALETTES[branding?.deckPalette] ? branding.deckPalette : null;
  const chosen = explicitId || palette;
  const base = LAB_DOC_PALETTES[chosen] || LAB_DOC_PALETTES[DEFAULT_LAB_DOC_PALETTE];
  const brandPrimary = explicitId ? null : normalizeHexColor6(branding?.primaryColor);
  const brandSecondary = explicitId ? null : normalizeHexColor6(branding?.secondaryColor);
  // The portal default blue is the "no brand chosen" value: it must not replace the palette.
  const customPrimary = brandPrimary && brandPrimary !== normalizeHexColor6(DEFAULT_BRAND.primaryColor) ? brandPrimary : null;

  const structure = customPrimary || base.structure;
  const emphasis = brandSecondary || base.emphasis;
  const band = blendHex(structure, WHITE, 0.91);
  const surfaces = [WHITE, band];
  const text = (hex, target = DARK) => ensureReadableColor(hex, surfaces, target, 4.5);

  return Object.freeze({
    paletteId: customPrimary ? "brand" : LAB_DOC_PALETTES[chosen] ? chosen : DEFAULT_LAB_DOC_PALETTE,
    ink: base.ink,
    navy: customPrimary ? blendHex(structure, DARK, 0.72) : base.navy,
    structure,
    structureFill: fillForWhite(structure),
    structureText: text(structure),
    band,
    emphasis,
    emphasisText: text(emphasis),
    warn: WARN,
    warnText: ensureReadableColor(WARN, surfaces, WARN_DARK_TARGET, 4.5),
    green: GREEN,
    greenText: text(GREEN),
    muted: MUTED,
    border: BORDER,
    codeBg: CODE_BG,
    white: WHITE,
    /** Bar and lead-in colors for each callout kind. */
    callout: Object.freeze({
      validated: Object.freeze({ bar: WARN, lead: ensureReadableColor(WARN, surfaces, WARN_DARK_TARGET, 4.5) }),
      note: Object.freeze({ bar: WARN, lead: ensureReadableColor(WARN, surfaces, WARN_DARK_TARGET, 4.5) }),
      why: Object.freeze({ bar: emphasis, lead: text(emphasis) }),
      docs: Object.freeze({ bar: structure, lead: text(structure) }),
      scenario: Object.freeze({ bar: structure, lead: text(structure) }),
      tip: Object.freeze({ bar: GREEN, lead: text(GREEN) }),
      info: Object.freeze({ bar: structure, lead: text(structure) }),
    }),
  });
}

/** A step heading ("Step 3 - Test your agent") split into its number and title, or null. */
export function splitStepHeading(text) {
  const match = String(text ?? "").match(/^(Step|Recap|Module|Part)\s+(\d+[A-Za-z]?)\s*(?:[-\u2013\u2014:.]\s*)(.+)$/i);
  return match ? { word: match[1], number: match[2], title: match[3].trim() } : null;
}
