/**
 * The PowerPoint theme through the real portal's HTTP surface: the themes list, the build route (an unknown theme is refused, "Match my
 * brand profile" with nothing to match falls back to Automatic with a plain warning, a curated palette is stored with the lab), and the
 * training deck download rebuilt in the chosen palette. The portal runs in a child process on a free port with throwaway folders,
 * sign-in off, no language model, and no Learn. Nothing here needs a browser or PowerPoint.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { DECK_PALETTES } from "../lib/lab-builder/deck-palettes.js";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const cleanups = [];
const ctx = {};
const LAB = { products: ["copilot-studio"], harness: "standard", features: ["create-agent"], includeCore: false, useLearnMcp: false, useLlm: false };

before(async () => {
  const tmp = makeTmp(cleanups);
  const storageRoot = tmp("deck-theme-api-");
  const { base } = await startPortal({
    storageRoot,
    tmp,
    cleanups,
    env: {
      PORTAL_DATA_DIR: join(storageRoot, "data"),
      PORTAL_UPLOADS_DIR: join(storageRoot, "uploads"),
      LAB_BUILDER_OUTPUT_DIR: join(storageRoot, "generated-labs"),
      LAB_BUILDER_VENDOR_DOCS: "off",
      LAB_BUILDER_TOPICS_DISABLED: "1",
    },
  });
  ctx.base = base;
});

after(() => runCleanups(cleanups));

const getJson = async (path) => (await fetch(`${ctx.base}${path}`)).json();
const generate = (body) => fetch(`${ctx.base}/api/lab-builder/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...LAB, ...body }) });

async function themeColorsOfDeck(labId) {
  const res = await fetch(`${ctx.base}/api/lab-builder/generated/${labId}/training/complete`);
  assert.equal(res.status, 200, "the training deck downloads");
  const entries = readZipStrict(Buffer.from(await res.arrayBuffer()), { opc: false }).entries;
  const xml = entries.get("ppt/theme/theme1.xml").toString("utf8").toUpperCase();
  return { xml, slides: [...entries.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map((name) => entries.get(name).toString("utf8").toUpperCase()) };
}

test("the themes list offers Automatic first and the curated palettes, and no brand entry while the brand profile sets nothing", async () => {
  const list = await getJson("/api/lab-builder/deck-themes");
  const ids = list.themes.map((theme) => theme.id);
  assert.equal(ids[0], "auto");
  assert.deepEqual(ids.slice(1), Object.keys(DECK_PALETTES));
  assert.ok(!ids.includes("brand"), "there is nothing to match yet");
  for (const theme of list.themes) assert.ok(theme.name && !/-/.test(theme.name), `${theme.id} is named in plain words`);
});

test("a build with an unknown theme is refused in plain words and builds nothing", async () => {
  const before = (await getJson("/api/lab-builder/generated")).labs.length;
  const res = await generate({ deckTheme: "neon-green" });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /theme/i);
  assert.doesNotMatch(body.error, /\bat\s+\S+\.js\b|stack/i, "no internals");
  assert.equal((await getJson("/api/lab-builder/generated")).labs.length, before, "no lab was made");
});

test("Match my brand profile with no brand look builds on Automatic and says so in the warnings", async () => {
  const res = await generate({ deckTheme: "brand" });
  assert.equal(res.status, 200);
  const built = await res.json();
  assert.equal(built.status, "complete");
  assert.ok(built.warnings.some((warning) => /brand profile/i.test(warning) && /automatic/i.test(warning)), built.warnings.join(" | "));
  assert.equal(built.manifest.request.deckTheme, undefined, "the lab is stored as Automatic");
});

test("a curated palette is stored with the lab, listed with it, and the downloaded training deck is drawn in it", async () => {
  const teal = DECK_PALETTES["teal-amber"];
  const auto = await (await generate({})).json();
  const chosen = await (await generate({ deckTheme: "teal-amber", title: "Teal themed lab" })).json();
  assert.equal(chosen.status, "complete");
  assert.equal(chosen.manifest.request.deckTheme, "teal-amber");
  assert.equal(auto.manifest.request.deckTheme, undefined);
  assert.ok(!(chosen.warnings || []).some((warning) => /brand profile/i.test(warning)), "no fallback message for a palette");

  const listed = (await getJson("/api/lab-builder/generated")).labs.find((lab) => lab.labId === chosen.labId);
  assert.equal(listed.selections.deckTheme, "teal-amber");

  const themed = await themeColorsOfDeck(chosen.labId);
  assert.ok(themed.xml.includes(teal.structure) || themed.slides.some((xml) => xml.includes(teal.structure)), "the palette's structure color reaches the deck");
  const plain = await themeColorsOfDeck(auto.labId);
  assert.ok(!plain.xml.includes(teal.structure) && !plain.slides.some((xml) => xml.includes(teal.structure)), "a lab that never chose is not drawn in it");
});
