/**
 * The PowerPoint theme a person chooses for a lab: one value, `deckTheme`, that travels with the lab request, is stored in
 * the lab's manifest, and decides the colors of the training decks, the lab decks, and the lab documents.
 *
 *   auto        a different curated palette per training deck, picked from its topic (deck-palettes.js), and the brand
 *               profile's colors wherever a brand profile sets them. This is what every lab did before the choice existed,
 *               and it is the default: nothing changes for a person who does not choose.
 *   <palette>   one of the curated palettes (purple-pink, teal-amber, blue-orange) for every deck and document of the lab.
 *               An explicit palette wins over a brand profile's two colors; the profile's font, logo, and words stay.
 *   brand       match the brand profile: its colors, font, and logo replace the palette colors. When the profile sets none
 *               of them there is nothing to match, so the lab falls back to `auto` and says so (see effectiveDeckTheme).
 *
 * Pure and dependency-light, so the planner, the exporter, the offline tools, and the tests can all use it.
 */

import { DEFAULT_BRAND, normalizeBrand, normalizeHexColor6 } from "./brand-theme.js";
import { DECK_PALETTES, PALETTE_IDS } from "./deck-palettes.js";

export const DECK_THEME_AUTO = "auto";
export const DECK_THEME_BRAND = "brand";
/** Every value `deckTheme` accepts, in the order the wizard offers them (the palettes sit between automatic and brand). */
export const DECK_THEMES = Object.freeze([DECK_THEME_AUTO, ...PALETTE_IDS, DECK_THEME_BRAND]);

/** True for the id of a curated palette (not `auto`, not `brand`). */
export function isPaletteTheme(theme) {
  return typeof theme === "string" && Object.prototype.hasOwnProperty.call(DECK_PALETTES, theme);
}

/**
 * The theme a request asks for. Omitted, null, or blank means `auto`; anything that is not one of DECK_THEMES is an error
 * with a message a person can read.
 */
export function normalizeDeckTheme(value, label = "deckTheme") {
  if (value === undefined || value === null || value === "") return DECK_THEME_AUTO;
  if (typeof value !== "string") throw new Error(`${label} must be one of: ${DECK_THEMES.join(", ")}.`);
  const id = value.trim().toLowerCase();
  if (!id) return DECK_THEME_AUTO;
  if (!DECK_THEMES.includes(id)) throw new Error(`${label} "${value.trim().slice(0, 40)}" is not a PowerPoint theme. Use one of: ${DECK_THEMES.join(", ")}.`);
  return id;
}

/** The theme a stored lab asks for. A manifest that holds nothing or something unknown is `auto`; this never throws. */
export function deckThemeOf(manifest) {
  const stored = manifest?.request?.deckTheme ?? manifest?.options?.deckTheme;
  try {
    return normalizeDeckTheme(stored);
  } catch {
    return DECK_THEME_AUTO;
  }
}

/** The plain-words name of a theme: "Automatic", "Purple and pink", "Match my brand profile". */
export function deckThemeName(theme, { brandName = "" } = {}) {
  if (theme === DECK_THEME_BRAND) return brandName ? `Match my brand profile (${brandName})` : "Match my brand profile";
  if (isPaletteTheme(theme)) return DECK_PALETTES[theme].name;
  return "Automatic";
}

/**
 * What a brand profile changes in a deck: its colors (a primary that is not the portal's own default blue, or any
 * secondary), its font, and its logo. The portal's default primary color is not a brand choice, and a profile that sets only
 * words (a company name, a footer) leaves the look as it is.
 */
export function brandLook(branding) {
  const brand = normalizeBrand(branding || {});
  const primary = normalizeHexColor6(brand.primaryColor);
  const colors = Boolean((primary && primary !== normalizeHexColor6(DEFAULT_BRAND.primaryColor)) || normalizeHexColor6(brand.secondaryColor));
  const font = Boolean(brand.font && brand.font !== DEFAULT_BRAND.font);
  const logo = Boolean(brand.logo || (branding && Buffer.isBuffer(branding.logoBuffer) && branding.logoBuffer.length));
  return { colors, font, logo, any: colors || font || logo };
}

/**
 * The theme a lab really gets, given the brand profile it will use. `brand` with nothing to match falls back to `auto`,
 * with a message the page and the API can show as it is.
 *
 * @returns {{theme: string, requested: string, fellBack: boolean, message: string}}
 */
export function effectiveDeckTheme(theme, branding) {
  const requested = normalizeDeckTheme(theme);
  if (requested === DECK_THEME_BRAND && !brandLook(branding).any) {
    return {
      theme: DECK_THEME_AUTO,
      requested,
      fellBack: true,
      message: "The brand profile for this lab sets no colors, font, or logo, so there was nothing to match. The decks use the automatic palette.",
    };
  }
  return { theme: requested, requested, fellBack: false, message: "" };
}

/** The palette id one training deck is drawn in: the chosen palette, or the deck's own pick from its seed under `auto` and `brand`. */
export function themePaletteId(theme, pickedId) {
  return isPaletteTheme(theme) ? theme : pickedId;
}

/**
 * A brand's render options with its two colors taken out, for a lab whose person chose a palette explicitly. The font, the
 * logo, and the words stay; the training decks then take every color from the palette.
 */
export function withoutBrandColors(branding) {
  if (!branding || typeof branding !== "object") return branding;
  const { primaryColor, secondaryColor, ...rest } = branding;
  return rest;
}

/**
 * Render options for the lab decks and the lab documents under a theme. A palette theme sets the structure and emphasis
 * colors the lab decks read (`primaryColor`, `secondaryColor`) and names the palette (`deckPalette`) for the documents, which
 * take their ink and navy from it too. Under `auto` and `brand` the options are returned as they were, so those labs build
 * exactly as before.
 */
export function applyDeckThemeToBranding(branding, theme) {
  if (!isPaletteTheme(theme)) return branding;
  const palette = DECK_PALETTES[theme];
  return { ...(branding && typeof branding === "object" ? branding : {}), primaryColor: `#${palette.structure}`, secondaryColor: `#${palette.emphasis}`, deckPalette: palette.id };
}
