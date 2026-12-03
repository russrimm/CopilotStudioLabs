/**
 * The PowerPoint theme (deck-theme.js and everything it reaches): the value is checked, a palette reaches every training deck, lab
 * deck, and lab document, the precedence between Automatic, a palette, and a brand profile is the one the docs say, a lab on Automatic
 * builds exactly as one that never chose, and a stored deck built in another theme is rebuilt.
 *
 * Offline and synthetic: Contoso and Fabrikam only, no Microsoft Learn, no model, no network.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateLab } from "../lib/lab-builder/generator.js";
import { normalizeLabRequest, planLab } from "../lib/lab-builder/planner.js";
import { renderMarkdownToPptxBuffer } from "../lib/lab-builder/pptx-builder.js";
import { renderMarkdownToDocxBuffer } from "../lib/lab-builder/docx-builder.js";
import { resolveLabDocStyle } from "../lib/lab-builder/lab-document-style.js";
import { buildTrainingPlan } from "../lib/lab-builder/training-plan.js";
import { TRAINING_STATE_FILE, ensureGeneratedLabTrainingDecks, planDecks, renderTrainingFolderReadme, summarizePlan } from "../lib/lab-builder/training-decks.js";
import { renderTrainingDeck } from "../lib/lab-builder/training-pptx.js";
import { brandingFor } from "../lib/lab-builder/training-routes.js";
import { DECK_PALETTES, PALETTE_IDS, pickDeckPalette } from "../lib/lab-builder/deck-palettes.js";
import {
  DECK_THEMES,
  applyDeckThemeToBranding,
  brandLook,
  deckThemeName,
  deckThemeOf,
  effectiveDeckTheme,
  normalizeDeckTheme,
  themePaletteId,
  withoutBrandColors,
} from "../lib/lab-builder/deck-theme.js";
import { auditPptx, formatQaProblems } from "../../tools/lab-builder/lib/deck-qa.mjs";
import { guessFamily, readDeck as readFidelityDeck, scoreDeck } from "../../tools/lab-builder/lib/deck-fidelity.mjs";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { SAMPLE_LABS } from "./fixtures/training-labs.js";
import { makeLogoPng } from "./fixtures/pptx-layout.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const offline = { write: false, useLearnMcp: false, useLlm: false };
const FABRIKAM = { companyName: "Fabrikam Learning", primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri", footerText: "Fabrikam internal training" };
const LIGHT_YELLOW = { primaryColor: "#ffd400", secondaryColor: "#f6e05e", font: "verdana" };
const cleanups = [];
const ctx = { labs: {} };

before(async () => {
  const root = mkdtempSync(join(tmpdir(), "deck-theme-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  ctx.root = root;
  ctx.labs.auto = await generateLab({ ...SAMPLE_LABS.level200 }, offline);
  ctx.labs.explicitAuto = await generateLab({ ...SAMPLE_LABS.level200, deckTheme: "auto" }, offline);
  for (const id of [...PALETTE_IDS, "brand"]) ctx.labs[id] = await generateLab({ ...SAMPLE_LABS.level200, deckTheme: id }, offline);
});

after(() => {
  for (const clean of cleanups.reverse()) clean();
});

const decksOf = (lab, extra = {}) => {
  const manifest = { ...lab.manifest, ...extra };
  const plan = buildTrainingPlan({ markdown: lab.markdown, manifest, labId: "theme-test" });
  return { plan, decks: planDecks(plan) };
};

/** Two finished decks are the same when every part of the file is the same, except the created and modified time stamped into docProps/core.xml. */
function sameDeck(a, b) {
  const zipA = readZipStrict(a, { opc: false }).entries;
  const zipB = readZipStrict(b, { opc: false }).entries;
  if (zipA.size !== zipB.size) return false;
  for (const [name, bytes] of zipA) {
    if (name === "docProps/core.xml") continue;
    if (!zipB.has(name) || !bytes.equals(zipB.get(name))) return false;
  }
  return true;
}

// ── The value ────────────────────────────────────────────────────────────────

test("the theme is one of auto, a curated palette, or brand; nothing means auto; anything else is refused in plain words", () => {
  assert.deepEqual(DECK_THEMES, ["auto", ...PALETTE_IDS, "brand"]);
  for (const blank of [undefined, null, "", "  "]) assert.equal(normalizeDeckTheme(blank), "auto");
  for (const id of DECK_THEMES) assert.equal(normalizeDeckTheme(id), id);
  assert.equal(normalizeDeckTheme(" Teal-Amber "), "teal-amber", "case and spaces do not matter");
  assert.throws(() => normalizeDeckTheme("neon"), /"neon" is not a PowerPoint theme\. Use one of: auto, purple-pink, teal-amber, blue-orange, brand\./);
  assert.throws(() => normalizeDeckTheme(7), /must be one of/);
  assert.throws(() => normalizeDeckTheme("neon", "--theme"), /--theme "neon"/, "the name of the flag or field is in the message");
  // A stored lab never throws: anything it holds that is not a theme is automatic.
  assert.equal(deckThemeOf({ request: { deckTheme: "neon" } }), "auto");
  assert.equal(deckThemeOf({ request: { deckTheme: "blue-orange" } }), "blue-orange");
  assert.equal(deckThemeOf({ options: { deckTheme: "brand" } }), "brand");
  assert.equal(deckThemeOf(null), "auto");
});

test("the request validation refuses an unknown theme, and the plan records only a theme the person chose", async () => {
  const base = { features: SAMPLE_LABS.level200.features, level: 200, products: ["copilot-studio"] };
  assert.throws(() => normalizeLabRequest({ ...base, deckTheme: "neon" }), /is not a PowerPoint theme/);
  assert.equal(normalizeLabRequest({ ...base }).deckTheme, undefined);
  assert.equal(normalizeLabRequest({ ...base, deckTheme: "auto" }).deckTheme, undefined, "auto is the same as not choosing");
  assert.equal(normalizeLabRequest({ ...base, deckTheme: "teal-amber" }).deckTheme, "teal-amber");
  assert.equal("deckTheme" in planLab({ ...base }).request, false);
  assert.equal(planLab({ ...base, deckTheme: "blue-orange" }).request.deckTheme, "blue-orange");
  assert.equal(ctx.labs["teal-amber"].manifest.request.deckTheme, "teal-amber", "the manifest keeps the choice");
  assert.equal("deckTheme" in ctx.labs.auto.manifest.request, false);
  assert.equal("deckTheme" in ctx.labs.explicitAuto.manifest.request, false);
});

test("Match my brand profile falls back to Automatic with a plain message when the profile sets nothing to match", () => {
  assert.deepEqual(brandLook({}), { colors: false, font: false, logo: false, any: false }, "the portal's own default is no brand");
  assert.equal(brandLook({ companyName: "Fabrikam Learning", footerText: "Internal" }).any, false, "words alone leave the look as it is");
  assert.equal(brandLook({ primaryColor: "#0b3d91" }).colors, true);
  assert.equal(brandLook({ secondaryColor: "#c43e1c" }).colors, true);
  assert.equal(brandLook({ font: "calibri" }).font, true);
  assert.equal(brandLook({ logoBuffer: makeLogoPng() }).logo, true);
  const none = effectiveDeckTheme("brand", {});
  assert.deepEqual([none.theme, none.requested, none.fellBack], ["auto", "brand", true]);
  assert.match(none.message, /sets no colors, font, or logo, so there was nothing to match\. The decks use the automatic palette\./);
  const some = effectiveDeckTheme("brand", FABRIKAM);
  assert.deepEqual([some.theme, some.fellBack, some.message], ["brand", false, ""]);
  assert.equal(effectiveDeckTheme("teal-amber", {}).theme, "teal-amber", "a palette never needs a brand");
  assert.equal(deckThemeName("brand", { brandName: "Fabrikam Learning" }), "Match my brand profile (Fabrikam Learning)");
  assert.equal(deckThemeName("purple-pink"), "Purple and pink");
  assert.equal(deckThemeName("auto"), "Automatic");
});

// ── Precedence: Automatic, a palette, brand, and brand plus an explicit palette ──

test("precedence for the training decks: Automatic keeps each deck's own pick, a palette is every deck's, brand is Automatic under the brand's colors", () => {
  const auto = decksOf(ctx.labs.auto);
  const picks = new Set(auto.decks.map((d) => d.spec.paletteId));
  assert.ok(picks.size > 1, "Automatic still gives different decks different palettes");
  assert.ok(auto.decks.every((d) => PALETTE_IDS.includes(d.spec.paletteId)));
  assert.equal(themePaletteId("auto", "blue-orange"), "blue-orange");
  assert.equal(themePaletteId("brand", "blue-orange"), "blue-orange");
  assert.equal(themePaletteId("teal-amber", "blue-orange"), "teal-amber");
  for (const id of PALETTE_IDS) {
    const { plan, decks } = decksOf(ctx.labs[id]);
    assert.equal(plan.deckTheme, id);
    assert.ok(decks.length > 3 && decks.every((d) => d.spec.paletteId === id), `${id}: every deck of the lab is drawn in it`);
  }
  const brand = decksOf(ctx.labs.brand);
  assert.deepEqual(brand.decks.map((d) => d.spec.paletteId), auto.decks.map((d) => d.spec.paletteId), "brand leaves the per-deck pick under the brand's own colors");
  assert.equal(pickDeckPalette("create-agent"), pickDeckPalette("create-agent"));
});

test("precedence for the brand: with a palette chosen the brand's two colors drop out and its font and words stay; otherwise the brand applies as before", () => {
  const withBrand = (deckTheme) => ({
    request: deckTheme ? { deckTheme } : {},
    customization: { version: 1, profileId: "fabrikam", profileName: "Fabrikam Learning", profileSnapshot: { id: "fabrikam", name: "Fabrikam Learning", ...FABRIKAM }, overrides: {} },
  });
  for (const theme of [undefined, "auto", "brand"]) {
    const { custom, branding } = brandingFor(withBrand(theme));
    assert.equal(custom, true);
    assert.equal(branding.primaryColor, "#0b3d91", `${theme || "no theme"}: the brand's colors apply`);
    assert.equal(branding.secondaryColor, "#c43e1c");
  }
  const chosen = brandingFor(withBrand("teal-amber"));
  assert.equal(chosen.custom, true);
  assert.equal(chosen.branding.primaryColor, undefined, "an explicit palette wins over the brand's colors");
  assert.equal(chosen.branding.secondaryColor, undefined);
  assert.equal(chosen.branding.font, "calibri");
  assert.equal(chosen.branding.companyName, "Fabrikam Learning");
  assert.equal(chosen.branding.footerText, "Fabrikam internal training");
  assert.deepEqual(withoutBrandColors({ primaryColor: "#000000", secondaryColor: "#111111", font: "arial" }), { font: "arial" });

  // The same in the finished decks: the palette's dark cover color, and none of the brand's colors.
  const lab = ctx.labs["teal-amber"];
  const { decks } = decksOf(lab);
  const cover = decks.find((d) => d.descriptor.kind === "complete");
  const themed = readZipStrict(renderTrainingDeck(cover.spec, { branding: chosen.branding }).buffer, { opc: false }).entries.get("ppt/slides/slide1.xml").toString("utf8");
  assert.match(themed, new RegExp(DECK_PALETTES["teal-amber"].dark), "the cover is the palette's dark color");
  assert.doesNotMatch(themed, /0B3D91/i, "the brand's primary color is not in it");
  const branded = readZipStrict(renderTrainingDeck(cover.spec, { branding: brandingFor(withBrand("auto")).branding }).buffer, { opc: false }).entries.get("ppt/slides/slide1.xml").toString("utf8");
  assert.doesNotMatch(branded, new RegExp(DECK_PALETTES["teal-amber"].dark), "under Automatic the brand's colors replace the palette's");
});

test("the lab documents and the lab decks follow a palette, and a palette wins over a brand's colors there too", () => {
  const teal = DECK_PALETTES["teal-amber"];
  assert.equal(applyDeckThemeToBranding(null, "auto"), null, "Automatic hands the options back untouched");
  assert.equal(applyDeckThemeToBranding(FABRIKAM, "brand"), FABRIKAM);
  const themed = applyDeckThemeToBranding(null, "teal-amber");
  assert.deepEqual([themed.primaryColor, themed.secondaryColor, themed.deckPalette], [`#${teal.structure}`, `#${teal.emphasis}`, "teal-amber"]);

  // Documents: the palette's own colors, even over a light yellow brand; without a theme the brand still applies.
  const style = resolveLabDocStyle({ branding: applyDeckThemeToBranding(LIGHT_YELLOW, "teal-amber") });
  assert.equal(style.paletteId, "teal-amber");
  assert.equal(style.structure, `#${teal.structure.toLowerCase()}`);
  assert.equal(style.emphasis, `#${teal.emphasis.toLowerCase()}`);
  assert.equal(resolveLabDocStyle({ branding: LIGHT_YELLOW }).paletteId, "brand");
  assert.equal(resolveLabDocStyle({ branding: { primaryColor: "#4f8ff7" } }).paletteId, "purple-pink", "the default look is as it was");

  // Lab decks: a palette's structure and emphasis colors reach the finished file, like a brand's would, and Automatic is untouched.
  const lab = ctx.labs.auto;
  const png = makeLogoPng(1280, 720, [40, 80, 140]);
  const render = (branding) => renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, branding, resolveImageBuffer: () => png });
  const plain = render(undefined);
  const viaTheme = render(themed);
  const viaColors = render({ primaryColor: `#${teal.structure}`, secondaryColor: `#${teal.emphasis}` });
  assert.ok(!sameDeck(plain, viaTheme), "the palette changes the lab deck");
  assert.ok(sameDeck(viaTheme, viaColors), "and it does so through the same colors a brand would set, nothing else");
  const partOf = (buffer, name) => readZipStrict(buffer, { opc: false }).entries.get(name).toString("utf8").toUpperCase();
  assert.ok(partOf(viaTheme, "ppt/theme/theme1.xml").includes(teal.structure), "the palette's structure color is in the deck's theme");
  assert.ok(partOf(viaTheme, "ppt/slides/slide1.xml").includes(teal.emphasis), "and its emphasis color is on the cover");
  const brandOverPalette = render(applyDeckThemeToBranding(LIGHT_YELLOW, "teal-amber"));
  assert.equal(readZipStrict(brandOverPalette, { opc: false }).entries.get("ppt/slides/slide1.xml").toString("utf8").toLowerCase().includes("ffd400"), false, "the brand's yellow is not in it");
  const docx = renderMarkdownToDocxBuffer("# Title\n\nBody text.\n", { title: "Doc", branding: applyDeckThemeToBranding(LIGHT_YELLOW, "teal-amber") });
  const docStyles = readZipStrict(docx, { opc: false }).entries.get("word/styles.xml").toString("utf8").toUpperCase();
  assert.ok(docStyles.includes(style.structureText.replace("#", "").toUpperCase()), "the Word document is drawn in the palette (its readable shade of the structure color)");
  assert.equal(docStyles.includes("FFD400"), false, "and not in the brand's yellow");
});

// ── Automatic is exactly what it was ─────────────────────────────────────────

test("a lab on Automatic builds exactly as one that never chose: the same text, fingerprints, and every part of every deck", () => {
  assert.equal(ctx.labs.explicitAuto.markdown, ctx.labs.auto.markdown, "the lab text has no theme row");
  assert.doesNotMatch(ctx.labs.auto.markdown, /POWERPOINT THEME/);
  const a = decksOf(ctx.labs.auto);
  const b = decksOf(ctx.labs.explicitAuto);
  const c = decksOf(ctx.labs.brand);
  assert.equal(a.plan.fingerprint, b.plan.fingerprint);
  assert.equal(a.plan.fingerprint, c.plan.fingerprint, "brand is the same plan as Automatic: the brand's colors are applied when a deck is drawn, never cached");
  assert.equal(a.decks.length, b.decks.length);
  a.decks.forEach((deck, i) => {
    assert.ok(sameDeck(renderTrainingDeck(deck.spec, {}).buffer, renderTrainingDeck(b.decks[i].spec, {}).buffer), `${deck.descriptor.fileName}: identical files`);
  });
  assert.doesNotMatch(renderTrainingFolderReadme(a.plan, summarizePlan(a.plan, a.decks.map((d) => d.descriptor))), /PowerPoint theme/, "the training README says nothing about a theme");
  const png = makeLogoPng(1280, 720, [40, 80, 140]);
  const deckOf = (lab) => renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, resolveImageBuffer: () => png });
  assert.ok(sameDeck(deckOf(ctx.labs.auto), deckOf(ctx.labs.explicitAuto)), "the lab deck is identical too");
});

test("a chosen theme is said in the lab's own table and in the training README, in plain words", () => {
  assert.match(ctx.labs["purple-pink"].markdown, /\| \*\*POWERPOINT THEME\*\* \| Purple and pink \|/);
  assert.match(ctx.labs.brand.markdown, /\| \*\*POWERPOINT THEME\*\* \| Match my brand profile \|/);
  const { plan, decks } = decksOf(ctx.labs["blue-orange"]);
  assert.match(renderTrainingFolderReadme(plan, summarizePlan(plan, decks.map((d) => d.descriptor))), /^PowerPoint theme: Blue and orange\.$/m);
});

// ── Every deck passes both structural gates in every palette ─────────────────

test("every palette yields training decks and a lab deck that pass the hard checks and the fidelity gate, in the default look and a light yellow brand", () => {
  const problems = [];
  const png = makeLogoPng(1280, 720, [40, 80, 140]);
  for (const id of PALETTE_IDS) {
    const lab = ctx.labs[id];
    const { decks } = decksOf(lab);
    for (const brand of [undefined, applyDeckThemeToBranding(LIGHT_YELLOW, id)]) {
      for (const deck of decks) {
        // Under a palette the brand's colors are dropped (brandingFor), so a yellow brand only adds its font here.
        const buffer = renderTrainingDeck(deck.spec, { branding: brand ? withoutBrandColors(brand) : undefined }).buffer;
        const label = `${id}/${deck.descriptor.fileName}${brand ? " (yellow brand)" : ""}`;
        for (const p of auditPptx(buffer).problems) problems.push({ ...p, slide: `${label} ${p.slide}` });
        const fidelity = scoreDeck(buffer, { family: guessFamily(`training/${deck.descriptor.fileName}`, readFidelityDeck(buffer)) });
        const dataGapOnly = !fidelity.pass && fidelity.failures.every((f) => f.rule === "accuracy-date");
        if (!fidelity.pass && !dataGapOnly) problems.push({ slide: label, message: fidelity.failures.map((f) => `${f.rule}: ${f.message}`).join("; ") });
      }
      const labDeck = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, branding: applyDeckThemeToBranding(brand ? { font: LIGHT_YELLOW.font } : null, id), resolveImageBuffer: () => png });
      for (const p of auditPptx(labDeck).problems) problems.push({ ...p, slide: `${id}/lab deck${brand ? " (yellow brand)" : ""} ${p.slide}` });
      const labFidelity = scoreDeck(labDeck, { family: "lab" });
      const labGap = !labFidelity.pass && labFidelity.failures.every((f) => f.rule === "accuracy-date");
      if (!labFidelity.pass && !labGap) problems.push({ slide: `${id}/lab deck`, message: labFidelity.failures.map((f) => `${f.rule}: ${f.message}`).join("; ") });
    }
  }
  assert.deepEqual(problems, [], formatQaProblems(problems.filter((p) => p.rule)) || JSON.stringify(problems.slice(0, 3)));
});

// ── The cache: a stored deck built in another theme is rebuilt ───────────────

test("the saved training decks are rebuilt when the lab's theme changes, and the lab's own files are never rewritten", () => {
  const dir = join(ctx.root, "cache-lab");
  mkdirSync(dir, { recursive: true });
  const lab = ctx.labs.auto;
  const writeManifest = (deckTheme) => {
    const manifest = { ...lab.manifest, request: { ...lab.manifest.request, ...(deckTheme ? { deckTheme } : {}) } };
    writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  };
  writeFileSync(join(dir, "index.md"), lab.markdown);
  writeManifest(null);
  const markdownBefore = readFileSync(join(dir, "index.md"));
  const coverOf = () => {
    const state = JSON.parse(readFileSync(join(dir, "training", TRAINING_STATE_FILE), "utf8"));
    const complete = state.decks.find((d) => d.kind === "complete");
    return { state, xml: readZipStrict(readFileSync(join(dir, "training", complete.fileName)), { opc: false }).entries.get("ppt/slides/slide1.xml").toString("utf8") };
  };

  ensureGeneratedLabTrainingDecks(dir, { labId: "cache-lab" });
  const first = coverOf();
  const again = ensureGeneratedLabTrainingDecks(dir, { labId: "cache-lab" });
  assert.equal(coverOf().state.builtAt, first.state.builtAt, "an unchanged lab keeps its saved decks");
  assert.equal(again.summary.fingerprint, first.state.fingerprint);

  writeManifest("teal-amber");
  ensureGeneratedLabTrainingDecks(dir, { labId: "cache-lab" });
  const teal = coverOf();
  assert.notEqual(teal.state.fingerprint, first.state.fingerprint, "the theme is part of the cache key");
  assert.match(teal.xml, new RegExp(DECK_PALETTES["teal-amber"].dark), "the saved deck was redrawn in the new palette");

  writeManifest("blue-orange");
  ensureGeneratedLabTrainingDecks(dir, { labId: "cache-lab" });
  assert.match(coverOf().xml, new RegExp(DECK_PALETTES["blue-orange"].dark));

  writeManifest(null);
  ensureGeneratedLabTrainingDecks(dir, { labId: "cache-lab" });
  const back = coverOf();
  assert.equal(back.state.fingerprint, first.state.fingerprint, "back on Automatic the fingerprint is the one it always had");
  assert.ok(readFileSync(join(dir, "index.md")).equals(markdownBefore), "the lab's own text is not rewritten");
});
