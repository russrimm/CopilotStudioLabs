/**
 * The PowerPoint theme step's data: which themes there are, what each looks like, and what "Match my brand profile" would use.
 *
 *   GET /api/lab-builder/deck-themes[?brandProfileId=<id>]
 *
 * Every theme comes with its sample pictures: for the curated palettes, the committed pictures the real renderer drew
 * (theme-previews.js, served from /theme-previews/); for "Match my brand profile", mock slides drawn live from the profile's
 * colors and font (theme-preview-svg.js), labeled as a drawing. The brand choice is offered only when the profile sets a
 * look (a color, a font, or a logo): with nothing to match there is nothing to preview. Read-only; nothing is written.
 */

import { BRAND_FONTS, isSafeUploadPath, normalizeBrand } from "./brand-theme.js";
import { findProfile, getActiveProfile, isValidProfileId } from "../branding-profiles.js";
import { DECK_PALETTES, PALETTE_IDS } from "./deck-palettes.js";
import { DECK_THEME_AUTO, DECK_THEME_BRAND, brandLook } from "./deck-theme.js";
import { PREVIEW_SLIDES, previewAlt, previewFilesFor } from "./theme-previews.js";
import { renderMockSlides } from "./theme-preview-svg.js";
import { resolveDesign } from "./training-design.js";

const ROLE_WORDS = [
  ["structure", "Headings and numbers"],
  ["emphasis", "Highlights"],
  ["dark", "Cover and prompt panels"],
  ["page", "Slide background"],
];

/** What a brand profile contributes to a deck, in plain words, or null when the profile sets no look. */
export function describeBrand(profile) {
  const brand = normalizeBrand(profile || {});
  const look = brandLook(brand);
  if (!profile || !look.any) return { available: false, profileId: profile?.id || null, profileName: profile?.name || "", look };
  const font = BRAND_FONTS[brand.font] || BRAND_FONTS.default;
  return {
    available: true,
    profileId: profile.id,
    profileName: profile.name,
    look,
    primaryColor: look.colors ? brand.primaryColor : null,
    secondaryColor: brand.secondaryColor || null,
    fontId: look.font ? brand.font : null,
    fontName: look.font ? font.label : null,
    logo: look.logo && isSafeUploadPath(brand.logo) ? brand.logo : null,
  };
}

function paletteEntry(id) {
  const palette = DECK_PALETTES[id];
  return {
    id,
    kind: "palette",
    name: palette.name,
    description: palette.look,
    colors: ROLE_WORDS.map(([role, label]) => ({ role, label, hex: palette[role] })),
    previews: previewFilesFor(id).map(({ slide, label, src, alt }) => ({ slide, label, src, alt })),
  };
}

function autoEntry() {
  return {
    id: DECK_THEME_AUTO,
    kind: "auto",
    name: "Automatic",
    description: "Each training deck gets one of these three palettes, picked from its topic, so the same topic always looks the same.",
    previews: PALETTE_IDS.map((id) => ({ slide: "cover", label: DECK_PALETTES[id].name, src: previewFilesFor(id)[0].src, alt: previewAlt(id, "cover") })),
  };
}

function brandEntry(info) {
  const design = resolveDesign(
    { primaryColor: info.primaryColor || undefined, secondaryColor: info.secondaryColor || undefined },
    info.fontId ? BRAND_FONTS[info.fontId].office : null,
  );
  return {
    id: DECK_THEME_BRAND,
    kind: "brand",
    name: "Match my brand profile",
    profile: { id: info.profileId, name: info.profileName },
    look: info.look,
    primaryColor: info.primaryColor,
    secondaryColor: info.secondaryColor,
    fontName: info.fontName,
    logo: info.logo,
    description: `Uses the colors, font, and logo of the brand profile ${info.profileName}. The slide layouts stay the same.`,
    preview: {
      label: "Preview of your brand colors",
      note: info.look.colors
        ? "Drawn from your profile's colors and font. It is not a PowerPoint picture, so your real deck can differ in small details."
        : "Your profile sets no colors, so the decks keep their automatic palettes. This drawing shows one of them in your font. It is not a PowerPoint picture.",
      slides: renderMockSlides(design, { brandFontId: info.fontId }).map(({ id, label, alt, svg }) => ({ slide: id, label, alt, svg })),
    },
  };
}

/**
 * The themes on offer for a brand profile (the one given, else the active one).
 * @param {{brandProfileId?: string, env?: object}} [options]
 */
export function buildThemeCatalog({ brandProfileId, env = process.env } = {}) {
  let profile = null;
  try {
    profile = (isValidProfileId(brandProfileId) ? findProfile(brandProfileId, env) : null) || getActiveProfile(env);
  } catch {
    profile = null;
  }
  const info = describeBrand(profile);
  const themes = [autoEntry(), ...PALETTE_IDS.map(paletteEntry)];
  if (info.available) themes.unshift(brandEntry(info));
  return {
    slides: PREVIEW_SLIDES.map((s) => ({ id: s.id, label: s.label })),
    // The brand profile this lab will use, so the page can say which one even when it offers no brand choice.
    brand: { available: info.available, profileId: info.profileId, profileName: info.profileName, colors: info.look.colors },
    defaultTheme: info.available ? DECK_THEME_BRAND : DECK_THEME_AUTO,
    themes,
  };
}

/** Register the route on an Express app. */
export function registerDeckThemeRoutes(app, { env = process.env } = {}) {
  app.get("/api/lab-builder/deck-themes", (req, res) => {
    try {
      const brandProfileId = typeof req.query.brandProfileId === "string" ? req.query.brandProfileId : undefined;
      res.setHeader("Cache-Control", "no-store");
      res.json(buildThemeCatalog({ brandProfileId, env }));
    } catch (err) {
      res.status(500).json({ error: `The themes could not be read: ${err.message}` });
    }
  });
}
