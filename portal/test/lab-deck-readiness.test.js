import { test } from "node:test";
import assert from "node:assert/strict";
import { generateLab } from "../lib/lab-builder/generator.js";
import { renderMarkdownToPptxBuffer } from "../lib/lab-builder/pptx-builder.js";
import { readDeck, scoreDeck } from "../../tools/lab-builder/lib/deck-fidelity.mjs";
import { SAMPLE_LABS } from "./fixtures/training-labs.js";
import { makeLogoPng } from "./fixtures/pptx-layout.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const offline = { write: false, useLearnMcp: false, useLlm: false };
const png = makeLogoPng(1280, 720, [40, 80, 140]);

async function wholeLabDeck(request) {
  const lab = await generateLab({ ...request }, offline);
  const buffer = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, resolveImageBuffer: () => png });
  return { lab, deck: readDeck(buffer) };
}
const slideText = (deck, pattern) => deck.slides.find((s) => pattern.test(s.allText))?.allText || "";

test("the lab deck's cleanup slide keeps its Clean up card when the lab's cleanup is a table (risk 9)", async () => {
  const { lab, deck } = await wholeLabDeck(SAMPLE_LABS.level100);
  assert.match(lab.markdown, /\| What you created \| Name it like this \| Where to delete it \| Do not delete \|/);
  const cleanup = slideText(deck, /Clean up, then go deeper/);
  assert.match(cleanup, /Clean up\nYour agent: Delete it from the Copilot Studio Agents page\n/);
  assert.doesNotMatch(cleanup, /select the agent, open the three dots/, "the slide keeps the short form; the full path stays in the lab");
});

test("a lab with one question left after the data check has no mostly blank slides (risk 5)", async () => {
  const { deck } = await wholeLabDeck(SAMPLE_LABS.level100);
  const failures = scoreDeck(deck, { family: "lab" }).failures.filter((f) => f.rule === "slide-fill");
  assert.deepEqual(failures.map((f) => f.message), []);
  const checks = slideText(deck, /confirm module 4 and the lab end to end/);
  assert.match(checks, /The whole lab\nAsk the published agent /, "the lab's own check shares the last Check your work slide instead of standing alone");
  assert.doesNotMatch(deck.slides.map((s) => s.allText).join("\n"), /End-to-end test: ask the published agent/, "the one question is not shown a second time on a slide of its own");
});

test("the Before you start slide keeps the licensing and role lines out of its scenario data card", async () => {
  const { deck } = await wholeLabDeck({ features: ["dca-agent-builder-first-agent", "dca-agent-builder-knowledge"], products: ["m365-copilot-agent-builder"], industry: "energy-resources" });
  const slide = slideText(deck, /What you need before you start/);
  const card = slide.slice(slide.indexOf("Scenario data you will need")).split("Licensing and permissions")[0];
  assert.match(card, /SharePoint library of safety procedures/);
  assert.doesNotMatch(card, /License \(Declarative agents\)|Role\./, "a bold label such as Licensing and permissions ends the scenario data list");
});