/**
 * The sample pictures behind the PowerPoint theme step stay true to the generator:
 *
 *  - every palette in deck-palettes.js has its sample pictures (a palette added without running
 *    tools/lab-builder/build-theme-previews.mjs fails here), each a PNG under 120 KB, and the whole set is under 3 MB;
 *  - the sample deck of every palette is drawn by the real renderer, with no text that does not fit, in that palette's colors;
 *  - the mock slides drawn for a brand profile use exactly the design tokens the real renderer resolves, for every palette
 *    and for brand colors, so they cannot drift from the real deck;
 *  - the themes list the page reads offers the brand choice only when the profile sets a look.
 *
 * Needs no PowerPoint: the pictures are committed files, and everything else is pure Node.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DECK_PALETTES, PALETTE_IDS } from "../lib/lab-builder/deck-palettes.js";
import { PREVIEW_SLIDES, SAMPLE_TITLE, THEME_PREVIEW_DIR, buildPreviewSpec, missingPreviews, previewAlt, previewFilesFor } from "../lib/lab-builder/theme-previews.js";
import { mockTokens, renderMockSlides } from "../lib/lab-builder/theme-preview-svg.js";
import { buildThemeCatalog, describeBrand } from "../lib/lab-builder/deck-theme-routes.js";
import { renderTrainingDeck } from "../lib/lab-builder/training-pptx.js";
import { resolveDesign } from "../lib/lab-builder/training-design.js";
import { createProfile } from "../lib/branding-profiles.js";
import { auditPptx } from "../../tools/lab-builder/lib/deck-qa.mjs";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";

const MAX_PICTURE_BYTES = 120 * 1024;
const MAX_SET_BYTES = 3 * 1024 * 1024;

const slideXml = (buffer, n) => readZipStrict(buffer, { opc: false }).entries.get(`ppt/slides/slide${n}.xml`).toString("utf8");
const colorsIn = (text) => new Set([...String(text).matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => m[1].toUpperCase()));

test("every palette has its sample pictures: a palette added without them fails here", () => {
  assert.deepEqual(missingPreviews(), [], `Run: node tools/lab-builder/build-theme-previews.mjs  (missing: ${missingPreviews().map((m) => `${m.palette}/${m.slide}`).join(", ")})`);
  for (const id of PALETTE_IDS) {
    assert.ok(DECK_PALETTES[id].name && DECK_PALETTES[id].look, `${id}: a plain name and a sentence about its colors for the page`);
    assert.doesNotMatch(DECK_PALETTES[id].name, /[-_]/, `${id}: the name is words, not an id`);
  }
  assert.deepEqual(PREVIEW_SLIDES.map((s) => s.id), ["cover", "cards", "table", "prompt"]);
});

test("each picture is a 16 to 9 PNG under 120 KB, the whole set is under 3 MB, and its alt text names the slide and the colors", () => {
  let total = 0;
  for (const id of PALETTE_IDS) {
    for (const entry of previewFilesFor(id)) {
      const bytes = readFileSync(entry.file);
      total += bytes.length;
      assert.ok(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${id}/${entry.slide}: a PNG`);
      const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
      assert.ok(Math.abs(width / height - 16 / 9) < 0.01, `${id}/${entry.slide}: ${width} x ${height} is 16 to 9`);
      assert.ok(bytes.length <= MAX_PICTURE_BYTES, `${id}/${entry.slide}: ${Math.round(bytes.length / 1024)} KB is over 120 KB`);
      assert.ok(width >= 960 && width <= 1920, `${id}/${entry.slide}: wide enough to read`);
      assert.ok(entry.alt.startsWith(`${PREVIEW_SLIDES.find((s) => s.id === entry.slide).label} slide in ${DECK_PALETTES[id].name}.`));
      assert.ok(entry.alt.includes(DECK_PALETTES[id].look));
      assert.equal(entry.src, `/theme-previews/${id}/${entry.slide}.png`);
    }
  }
  assert.ok(total <= MAX_SET_BYTES, `${Math.round(total / 1024)} KB in all is over 3 MB`);
  assert.equal(previewAlt("nope", "cover"), "");
  assert.ok(statSync(THEME_PREVIEW_DIR).isDirectory());
});

test("the sample deck of every palette is drawn by the real renderer in that palette, and its text fits", () => {
  for (const id of PALETTE_IDS) {
    const palette = DECK_PALETTES[id];
    const spec = buildPreviewSpec(id);
    assert.equal(spec.slides.length, PREVIEW_SLIDES.length);
    assert.equal(spec.slides[0].title, SAMPLE_TITLE);
    const { buffer, overflow } = renderTrainingDeck(spec, {});
    assert.deepEqual(overflow, [], `${id}: every text fits its shape`);
    const design = resolveDesign(null, null, { paletteId: id });
    assert.match(slideXml(buffer, 1), new RegExp(`srgbClr val="${design.navy}"`), `${id}: the cover is the palette's dark color`);
    assert.match(slideXml(buffer, 2), new RegExp(`srgbClr val="${design.page}"`), `${id}: the content slides sit on its page color`);
    assert.equal(design.navy, palette.dark);
    for (const problem of auditPptx(buffer).problems) assert.fail(`${id}: ${problem.rule} on ${problem.slide}: ${problem.message}`);
  }
  assert.throws(() => buildPreviewSpec("nope"), /Unknown palette/);
});

test("the mock slides of a brand use the design tokens the real renderer resolves, for every palette and for brand colors", () => {
  const designs = [
    ...PALETTE_IDS.map((id) => ({ label: id, design: resolveDesign(null, null, { paletteId: id }), branding: undefined, spec: buildPreviewSpec(id) })),
    { label: "brand", design: resolveDesign({ primaryColor: "#0b3d91", secondaryColor: "#c43e1c" }, "Calibri"), branding: { primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri" }, spec: buildPreviewSpec("blue-orange") },
    { label: "light yellow", design: resolveDesign({ primaryColor: "#ffd400", secondaryColor: "#f6e05e" }, "Verdana"), branding: { primaryColor: "#ffd400", secondaryColor: "#f6e05e", font: "verdana" }, spec: buildPreviewSpec("blue-orange") },
  ];
  for (const { label, design, branding, spec } of designs) {
    const tokens = mockTokens(design);
    for (const key of ["navy", "page", "ink", "card", "accent", "accentText", "accentTint", "highlight", "highlightOnDark", "gray", "onDark", "white", "codeFill", "codeText"]) {
      assert.equal(tokens[key], design[key], `${label}: ${key} is the renderer's own token`);
    }
    assert.equal(tokens.statusDo, design.status.do.fill);
    assert.equal(tokens.statusCaution, design.status.caution.fill);
    assert.equal(tokens.statusPreview, design.status.preview.fill);

    const slides = renderMockSlides(design);
    assert.deepEqual(slides.map((s) => s.id), PREVIEW_SLIDES.map((s) => s.id));
    const allowed = new Set(Object.values(tokens));
    for (const slide of slides) {
      assert.match(slide.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1280 720"/);
      assert.doesNotMatch(slide.svg, /undefined|NaN|<script|javascript:/i);
      for (const color of colorsIn(slide.svg)) assert.ok(allowed.has(color), `${label}/${slide.id}: ${color} is not one of the renderer's tokens`);
      assert.ok(slide.alt.startsWith("Preview of your brand colors,"), "the alt text says it is a drawing of the brand's colors");
    }

    // The real deck, drawn from the same spec with the same branding, uses the same colors in the same places.
    const { buffer } = renderTrainingDeck(spec, { branding });
    const xml = [1, 2, 3, 4].map((n) => slideXml(buffer, n)).join("");
    for (const key of ["navy", "page", "accent", "highlight", "accentTint", "codeFill", "card"]) {
      assert.ok(xml.includes(`srgbClr val="${tokens[key]}"`), `${label}: the real deck uses ${key} ${tokens[key]}`);
    }
    // The mock says what the real slides say.
    const words = slides.map((s) => s.svg).join(" ");
    for (const text of [SAMPLE_TITLE.split(" ").slice(0, 3).join(" "), "Demo prompt (fictional)".toUpperCase(), "What Microsoft Learn says", "Keep in mind:"]) assert.ok(words.includes(text), text);
  }
});

test("the themes list offers the brand choice only when the profile sets a look, with the profile's real colors and font", () => {
  const root = mkdtempSync(join(tmpdir(), "theme-catalog-"));
  try {
    const env = { ...process.env, PORTAL_DATA_DIR: join(root, "data"), PORTAL_UPLOADS_DIR: join(root, "uploads") };
    const none = buildThemeCatalog({ env });
    assert.deepEqual(none.themes.map((t) => t.id), ["auto", ...PALETTE_IDS], "no brand look, no brand choice");
    assert.equal(none.defaultTheme, "auto");
    assert.equal(none.brand.available, false);

    const wordsOnly = createProfile({ name: "Words only", companyName: "Fabrikam Learning", footerText: "Internal" }, env);
    assert.equal(buildThemeCatalog({ brandProfileId: wordsOnly.id, env }).defaultTheme, "auto");
    assert.equal(describeBrand(wordsOnly).available, false);

    const fabrikam = createProfile({ name: "Fabrikam Learning", primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri" }, env);
    const catalog = buildThemeCatalog({ brandProfileId: fabrikam.id, env });
    assert.deepEqual(catalog.themes.map((t) => t.id), ["brand", "auto", ...PALETTE_IDS], "the brand choice comes first");
    assert.equal(catalog.defaultTheme, "brand");
    const brand = catalog.themes[0];
    assert.deepEqual([brand.profile.name, brand.primaryColor, brand.secondaryColor, brand.fontName], ["Fabrikam Learning", "#0b3d91", "#c43e1c", "Calibri"]);
    assert.equal(brand.preview.label, "Preview of your brand colors");
    assert.match(brand.preview.note, /not a PowerPoint picture/);
    assert.equal(brand.preview.slides.length, 4);
    assert.match(brand.preview.slides[0].svg, /#0b3d91/i, "drawn in the profile's own color");
    // An unknown or malformed profile id falls back to the active profile instead of failing.
    assert.equal(buildThemeCatalog({ brandProfileId: "../../etc", env }).brand.available, false);
    for (const theme of catalog.themes.filter((t) => t.kind === "palette")) {
      assert.equal(theme.previews.length, 4);
      assert.ok(theme.previews.every((p) => p.src.startsWith(`/theme-previews/${theme.id}/`) && p.alt.length > 40));
      assert.deepEqual(theme.colors.map((c) => c.hex), [DECK_PALETTES[theme.id].structure, DECK_PALETTES[theme.id].emphasis, DECK_PALETTES[theme.id].dark, DECK_PALETTES[theme.id].page]);
    }
    assert.equal(catalog.themes.find((t) => t.id === "auto").previews.length, PALETTE_IDS.length, "Automatic shows the palettes it picks from");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
