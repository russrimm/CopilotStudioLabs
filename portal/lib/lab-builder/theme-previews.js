/**
 * The sample slides behind the PowerPoint theme step: one small deck per palette, built from fictional content, so a person
 * can see what a theme looks like before choosing it.
 *
 * The slides are drawn by the real training-deck renderer (training-pptx.js renderTrainingDeck) from a slide spec in the same
 * shape the real builders produce, so a picture can never drift from what a deck really looks like. The offline script
 * tools/lab-builder/build-theme-previews.mjs renders them with PowerPoint to portal/public/theme-previews/<palette id>/<slide>.png,
 * and those pictures are committed. A "Match my brand profile" preview cannot be pre-rendered (the colors are the customer's),
 * so theme-preview-svg.js draws the same four slides as small mock slides from the same design tokens.
 *
 * Everything in the sample is invented: Contoso Coffee is a fictional company and nothing here is from a customer.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DECK_PALETTES, PALETTE_IDS } from "./deck-palettes.js";

/** Where the committed pictures live, and the address the portal serves them from. */
export const THEME_PREVIEW_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "theme-previews");
export const THEME_PREVIEW_URL = "/theme-previews";

export const SAMPLE_TITLE = "A help desk agent for Contoso Coffee";

/** The four sample slides, in the order they are shown: what the picture is, and what it looks like in words (for alt text). */
export const PREVIEW_SLIDES = Object.freeze([
  { id: "cover", label: "Cover", kind: "title", words: "A dark cover panel with concentric rings around a solid disc, the title, and a row of topic pills." },
  { id: "cards", label: "Cards", kind: "blocks", words: "A content slide with four white cards, each with a colored stripe on its left edge, and a note under them." },
  { id: "table", label: "Table", kind: "know", words: "A table of four things to check, each with a status pill, and a note under it." },
  { id: "prompt", label: "Prompt", kind: "demo", words: "Numbered demo steps beside a dark panel holding a sample prompt and what to point out." },
]);

/** The deck spec (the shape training-slides.js produces) for one palette's sample deck. */
export function buildPreviewSpec(paletteId) {
  if (!DECK_PALETTES[paletteId]) throw new Error(`Unknown palette "${paletteId}".`);
  return {
    kind: "topic",
    title: SAMPLE_TITLE,
    paletteId,
    footerContext: "Sample slides \u00b7 Fictional content",
    minutes: 25,
    slides: [
      {
        kind: "title",
        id: "title",
        title: SAMPLE_TITLE,
        eyebrow: "DECK 1 OF 3 \u00b7 25 MINUTES",
        body: {
          subtitle: "How a training deck looks in this theme: a cover, cards, a table, and a prompt.",
          tags: ["Instructions", "Knowledge", "Tools", "Testing"],
          harnessIds: [],
          outcomes: [],
          series: "Sample slides about a fictional company",
        },
        alt: `Cover slide: ${SAMPLE_TITLE}.`,
        notes: [],
      },
      {
        kind: "blocks",
        id: "blocks",
        title: "Four building blocks make up a help desk agent",
        eyebrow: "THE BUILDING BLOCKS",
        body: {
          nodes: [
            { label: "Instructions", plain: "Tell the agent who it helps and how it should answer." },
            { label: "Knowledge", plain: "Give it the shop's policies and menu to answer from." },
            { label: "Tools", plain: "Let it look up an order or hand a ticket to a person." },
            { label: "Testing", plain: "Try real customer questions before anyone else does." },
          ],
          callout: { lead: "Keep in mind:", text: "Start with the instructions. Every other part builds on them." },
        },
        alt: "Diagram of four building blocks: instructions, knowledge, tools, and testing.",
        notes: [],
      },
      {
        kind: "know",
        id: "know",
        title: "What to check before you try a help desk agent",
        eyebrow: "WHAT TO CHECK FIRST",
        body: {
          items: [
            { label: "Availability", text: "The sample feature is available to every Contoso Coffee shop.", confirmed: true, pill: "Available", role: "do" },
            { label: "Licensing", text: "Check which license each person needs before the demo.", confirmed: false, pill: "Not confirmed", role: "caution" },
            { label: "Your data", text: "Answers come only from the files you add to the agent.", confirmed: true, pill: "In this sample", role: "do" },
            { label: "New features", text: "A feature marked Preview can change before you present.", confirmed: true, pill: "Preview", role: "preview" },
          ],
          callout: { lead: "Heads-up:", text: "A fact marked Not confirmed needs checking before you promise it." },
        },
        alt: "Table of four things to check and the status of each.",
        notes: [],
      },
      {
        kind: "demo",
        id: "demo",
        title: "Demo: ask the agent what a customer would ask",
        eyebrow: "DEMO",
        body: {
          steps: ["Open the test pane and type the sample question.", "Read the answer aloud and point to where it came from.", "Ask something it should refuse, and show what it does."],
          promptHeading: "Demo prompt (fictional)",
          prompt: "Where is my Contoso Coffee subscription box?",
          expectedHeading: "What to point out",
          expected: ["It asks for the order number.", "It answers from the shop policy, not from a guess."],
          callout: { lead: "Demo rule:", text: "Say each step before you do it." },
        },
        alt: "Numbered demo steps beside a dark panel with a sample prompt.",
        notes: [],
      },
    ],
  };
}

/** The alt text of one sample picture of one palette: what the slide is, then the theme's colors in words. */
export function previewAlt(paletteId, slideId) {
  const palette = DECK_PALETTES[paletteId];
  const slide = PREVIEW_SLIDES.find((s) => s.id === slideId);
  if (!palette || !slide) return "";
  return `${slide.label} slide in ${palette.name}. ${slide.words} ${palette.look}`;
}

/** The files of one palette's sample pictures, by slide: where each is on disk, the address it is served at, and its alt text. */
export function previewFilesFor(paletteId) {
  return PREVIEW_SLIDES.map((slide) => ({
    slide: slide.id,
    label: slide.label,
    file: path.join(THEME_PREVIEW_DIR, paletteId, `${slide.id}.png`),
    src: `${THEME_PREVIEW_URL}/${paletteId}/${slide.id}.png`,
    alt: previewAlt(paletteId, slide.id),
  }));
}

/** The sample pictures a palette should have but does not (a palette added to deck-palettes.js without running the script). */
export function missingPreviews(paletteIds = PALETTE_IDS) {
  const missing = [];
  for (const id of paletteIds) {
    for (const entry of previewFilesFor(id)) if (!existsSync(entry.file)) missing.push({ palette: id, slide: entry.slide, file: entry.file });
  }
  return missing;
}

export { PALETTE_IDS };
