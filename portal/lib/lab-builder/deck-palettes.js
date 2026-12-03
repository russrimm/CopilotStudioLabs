/**
 * The curated per-deck palettes of the training decks. A deck keeps one ink, one structure color, one emphasis color, a
 * muted gray, a tint for callouts, a tinted page, and a dark color for the cover and code panels. The palette changes from
 * deck to deck; layouts, type scale, spacing, footer, and card style never do. The values were measured from the owner's
 * reference decks (tools/lab-builder/reference/deck-profile.json holds the same table for the quality gates).
 *
 * The pick is a pure function of a seed (the deck's topic or product), so the same input always gives the same palette:
 * a cached deck and a rebuilt one never differ in color. That pick is the "Automatic" choice in the wizard's PowerPoint theme
 * step; a person can instead choose one palette for the whole lab (deck-theme.js). A brand profile still overrides the structure
 * and emphasis colors under "Automatic" and "Match my brand profile" (training-design.js resolveDesign); the ids are stable
 * so other builders can share them.
 *
 * To add a palette: add its entry here (every role, a plain-words `look`, and colors that pass the contrast tests), then run
 * `node tools/lab-builder/build-theme-previews.mjs` to draw its sample slides into portal/public/theme-previews/<id>/. A test fails
 * until the pictures exist. Note that adding one changes which palette "Automatic" picks for a topic, because the pick
 * is a hash modulo the number of palettes.
 */

export const DECK_PALETTES = Object.freeze({
  "purple-pink": Object.freeze({ id: "purple-pink", name: "Purple and pink", look: "Violet headings and pink highlights on a pale lavender page, with a deep purple cover.", ink: "211A30", structure: "7B3FE4", emphasis: "E5488A", muted: "66727A", tint: "EDE5FB", page: "F8F5FD", dark: "24103F" }),
  "teal-amber": Object.freeze({ id: "teal-amber", name: "Teal and amber", look: "Teal headings and amber highlights on a pale mint page, with a deep green cover.", ink: "1A2927", structure: "13827C", emphasis: "E9A23B", muted: "55655F", tint: "D9F0EE", page: "F3F9F8", dark: "0F3B3A" }),
  "blue-orange": Object.freeze({ id: "blue-orange", name: "Blue and orange", look: "Blue headings and orange highlights on a pale sky page, with a deep navy cover.", ink: "1A2633", structure: "0F6CBD", emphasis: "E8683C", muted: "56646E", tint: "DCEBF8", page: "F3F7FB", dark: "14304D" }),
});

export const PALETTE_IDS = Object.freeze(Object.keys(DECK_PALETTES));
export const DEFAULT_PALETTE_ID = "blue-orange";

/** 32-bit FNV-1a: small, stable across platforms and Node versions. */
function hashSeed(seed) {
  let h = 0x811c9dc5;
  for (const ch of String(seed || "").trim().toLowerCase()) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The palette id for a seed such as a concept id, a product id, or a lab title. An empty seed gets the default. */
export function pickDeckPalette(seed) {
  if (!String(seed || "").trim()) return DEFAULT_PALETTE_ID;
  return PALETTE_IDS[hashSeed(seed) % PALETTE_IDS.length];
}

/** A palette by id; an unknown id gets the default. */
export function getDeckPalette(id) {
  return DECK_PALETTES[id] || DECK_PALETTES[DEFAULT_PALETTE_ID];
}
