/**
 * The lab-deck standard: what a per-topic lab deck and a whole-lab deck must look like, measured on real decks the
 * builder draws from generated labs (with screenshots). The rules mirror the owner's reference decks: takeaway titles
 * that are never repeated, an agenda with minute pills, large framed screenshots, copy-ready prompts that are never cut,
 * check-your-work and troubleshooting slides that fill the slide, no markdown on a slide, and speaker notes in the house
 * format. The fidelity scorer (tools/lab-builder/lib/deck-fidelity.mjs) judges the layout rules; the checks here also
 * look at the slide XML directly, so a rule fails here even if the scorer's threshold moves.
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";

import { generateLab } from "../lib/lab-builder/generator.js";
import { buildTopicDocumentsMeta, renderSingleTopicBuffers } from "../lib/lab-builder/topic-documents.js";
import { parseTopicMarkdownStructure, renderTopicToPptxBuffer, renderMarkdownToPptxBuffer } from "../lib/lab-builder/pptx-builder.js";
import { allocateMinutes, claimOf, composeNotes, parseMinutes, parseTroubleItem, plainOf, slideMarkdown, uniqueTitle, wordCount } from "../lib/lab-builder/lab-deck-content.js";
import { MINUTES, readDeck, scoreDeck } from "../../tools/lab-builder/lib/deck-fidelity.mjs";
import { auditPptx, formatQaProblems } from "../../tools/lab-builder/lib/deck-qa.mjs";
import { readZipStrict } from "../../tools/lab-builder/lib/ooxml-strict.mjs";
import { SAMPLE_LABS } from "./fixtures/training-labs.js";
import { makeLogoPng } from "./fixtures/pptx-layout.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";
process.env.LAB_BUILDER_VENDOR_DOCS = "off";

const offline = { write: false, useLearnMcp: false, useLlm: false };
const EMU_PER_IN = 914400;
const BRANDS = {
  default: undefined,
  navyBlue: { companyName: "Fabrikam Learning", primaryColor: "#0b3d91", secondaryColor: "#c43e1c", font: "calibri", footerText: "Fabrikam internal training" },
  lightYellow: { primaryColor: "#ffd400", secondaryColor: "#f6e05e", font: "verdana" },
  wine: { primaryColor: "#7a1f5c", font: "georgia" },
};
const png = makeLogoPng(1280, 720, [40, 80, 140]);
const ctx = { topics: [], whole: [], overview: [] };

before(async () => {
  for (const name of ["level100", "level200"]) {
    const lab = await generateLab({ ...SAMPLE_LABS[name] }, offline);
    const { split } = buildTopicDocumentsMeta(lab.markdown, lab.manifest, { labId: `standard-${name}` });
    for (const mod of split.modules) {
      const { pptxBuffer } = renderSingleTopicBuffers(mod, { labTitle: split.labTitle, manifest: lab.manifest, resolveImageBuffer: () => png });
      ctx.topics.push({ lab: name, order: mod.order, title: mod.title, buffer: pptxBuffer, deck: readDeck(pptxBuffer) });
    }
    const buffer = renderMarkdownToPptxBuffer(lab.markdown, { title: lab.manifest.title, manifest: lab.manifest, resolveImageBuffer: () => png });
    ctx.whole.push({ lab: name, buffer, deck: readDeck(buffer) });
    // The `00 - Overview` deck of an export, drawn the way the export draws it.
    const overview = renderMarkdownToPptxBuffer(split.renderOverviewMarkdown(), { title: split.overview.title, manifest: lab.manifest, overview: true, resolveImageBuffer: () => png });
    ctx.overview.push({ lab: name, order: "overview", buffer: overview, deck: readDeck(overview) });
    ctx.generic = ctx.generic || renderMarkdownToPptxBuffer(split.renderOverviewMarkdown(), { title: split.overview.title, manifest: lab.manifest, resolveImageBuffer: () => png });
  }
  ctx.sampleLab = await generateLab({ ...SAMPLE_LABS.level100 }, offline);
});

const decks = () => [...ctx.topics, ...ctx.whole, ...ctx.overview];
const label = (d) => `${d.lab}/${d.order ?? "whole-lab"}`;

// A topic written the way the generated labs write one, for the checks that need exact input.
const TOPIC = [
  "### Step 3 - Ground the agent on a policy library",
  "",
  "*Level 100 · about 12 minutes*",
  "",
  "**What you are doing.** Add the policy library as a knowledge source so the agent answers from it.",
  "",
  "**Why it matters.** An agent without grounding answers from general knowledge, which is how a wrong policy gets quoted with confidence. Grounding limits it to the content your team owns.",
  "",
  "> **From the docs:** Knowledge sources let an agent answer from your own content. Sources are searched at the time of the question, so a change to a document shows up in the next answer. — [Microsoft Learn](https://learn.microsoft.com/microsoft-copilot-studio/knowledge-copilot-studio)",
  "",
  "**Concepts before you click**",
  "",
  "- A knowledge source is content the agent may search when it answers a question.",
  "- Grounded answers carry a citation that points to the document the answer came from.",
  "- The agent only reads what the signed-in user is allowed to read.",
  "",
  "**Do this**",
  "",
  "1. Open the agent and select **Knowledge** in the left navigation.",
  "2. Select **Add knowledge**, then choose **SharePoint**.",
  "3. Paste the address of the policy library and select **Add to agent**.",
  "4. Wait until the status of the source shows **Ready**.",
  "5. Open the **Test your agent** pane and ask a policy question.",
  "",
  "**What you should see.** After the last numbered step:",
  "",
  "- The source shows **Ready** under Knowledge.",
  "- The answer in the test pane ends with a citation to the policy document.",
  "",
  "**In your scenario.** Add the **Policies** library from **The Scenario** so the team assistant answers from the policies the team already owns.",
  "",
  "**Sample input.** Paste this into the test pane:",
  "",
  "```text",
  "Summarize our expense policy for travel.",
  "List the three approvals a trip over 2,000 dollars needs.",
  "Name the document each answer came from.",
  "```",
  "",
  "![The Knowledge page with the policy library showing Ready.](assets/knowledge-ready.png)",
  "",
  "*Figure 3.1. The policy library is Ready.*",
  "",
  "**Check your work**",
  "",
  "- [ ] The policy library shows Ready under Knowledge.",
  "- [ ] An answer in the test pane cites a document from the library.",
  "",
  "**Troubleshooting**",
  "",
  "- **Watch for this.** A library address with a file name at the end is not a library. Use the address of the site or library only.",
  "- **The source stays on Indexing** — large libraries take several minutes; wait, then refresh the Knowledge page before you remove the source.",
  "- **The answer does not cite a document.** Confirm the question can be answered from the library, then ask again with the document name in the question.",
  "",
  "**Sources (checked 2026-11-12).**",
  "",
  "- [Add knowledge sources](https://learn.microsoft.com/microsoft-copilot-studio/knowledge-copilot-studio)",
  "- [Use SharePoint as a source](https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-sharepoint)",
].join("\n");
const TOPIC_OPTIONS = { title: "Contoso Policy Assistant - Step 3 - Ground the agent on a policy library", topic: { labTitle: "Contoso Policy Assistant", stepLabel: "Step 3", topicTitle: "Ground the agent on a policy library", products: "Microsoft Copilot Studio" }, resolveImageBuffer: () => png };

const slideTexts = (deck) => deck.slides.map((s) => s.allText);
const picsOf = (slide) => slide.items.filter((i) => i.type === "pic" && !i.decorative);

// ── Titles ───────────────────────────────────────────────────────────────────

test("no lab deck repeats a title, repeats a title stem, or uses the old 'Essential Topic Takeaways' label", () => {
  const problems = [];
  for (const d of decks()) {
    const titles = d.deck.slides.filter((s) => !s.first).map((s) => s.titleText);
    titles.forEach((t, i) => {
      if (!t) problems.push(`${label(d)} slide ${i + 2} has no title`);
      if (/essential topic takeaways/i.test(t)) problems.push(`${label(d)}: "${t}"`);
      if (i && t.toLowerCase() === titles[i - 1].toLowerCase()) problems.push(`${label(d)}: "${t}" repeats on the next slide`);
    });
    const dup = titles.filter((t, i) => titles.findIndex((u) => u.toLowerCase() === t.toLowerCase()) !== i);
    if (dup.length) problems.push(`${label(d)}: repeated ${dup.slice(0, 3).join("; ")}`);
  }
  assert.ok(decks().length >= 6, "per-topic decks and whole-lab decks were built");
  assert.deepEqual(problems, []);
});

test("every slide has a real title placeholder, an all-caps eyebrow above it, and a title that fits in two lines without an ellipsis", () => {
  const problems = [];
  for (const d of decks()) {
    for (const s of d.deck.slides.filter((x) => !x.first)) {
      if (!s.title || s.title.phType !== "title") problems.push(`${label(d)} slide ${s.number}: no title placeholder`);
      if (!s.eyebrowText) problems.push(`${label(d)} slide ${s.number}: no eyebrow`);
      if (/…|\.\.\.$/.test(s.titleText)) problems.push(`${label(d)} slide ${s.number}: title cut ("${s.titleText}")`);
      if (s.titleSize && (s.titleSize < 24 || s.titleSize > 34)) problems.push(`${label(d)} slide ${s.number}: title ${s.titleSize} pt`);
    }
  }
  assert.deepEqual(problems, []);
});

// ── Text on the slide ────────────────────────────────────────────────────────

test("no slide shows markdown or link syntax, and no text is cut with an ellipsis", () => {
  const problems = [];
  for (const d of decks()) {
    d.deck.slides.forEach((s) => {
      const text = s.allText;
      if (/\]\(|\*\*|__|(^|\n)#{1,6}\s|`/.test(text)) problems.push(`${label(d)} slide ${s.number}: markdown "${(text.match(/.{0,20}(\]\(|\*\*|__|`).{0,20}/) || [""])[0]}"`);
      if (/[^.]\.\.\.(\s|$)|…/.test(text)) problems.push(`${label(d)} slide ${s.number}: ellipsis`);
    });
  }
  assert.deepEqual(problems, []);
});

test("a long copy-ready prompt is shown in full in a panel that fits it, and a short one does not get a huge box", () => {
  const long = TOPIC.replace("Name the document each answer came from.", ["Name the document each answer came from.", ...Array.from({ length: 14 }, (_v, i) => `Then repeat the question for policy number ${i + 1} and give the paragraph the answer came from, one line each.`)].join("\n"));
  const lines = (md) => md.split("```text\n")[1].split("\n```")[0].split("\n");
  for (const md of [TOPIC, long]) {
    const slides = readDeck(renderTopicToPptxBuffer(md, TOPIC_OPTIONS)).slides;
    const text = slides.map((s) => s.allText).join("\n");
    for (const line of lines(md)) assert.ok(text.includes(line), `prompt line is on a slide: ${line.slice(0, 50)}`);
    assert.ok(!/…/.test(text), "no ellipsis");
    const panels = slides.flatMap((s) => s.items.filter((i) => i.type === "text" && /code|prompt/i.test(i.name)));
    assert.ok(panels.length >= 1, "the prompt sits in a code panel");
    if (md === TOPIC) {
      const tallest = Math.max(...panels.map((p) => p.cy));
      assert.ok(tallest < 2.6 * EMU_PER_IN, `a three-line prompt is in a panel of ${(tallest / EMU_PER_IN).toFixed(1)} in`);
    }
  }
});

// ── The sequence ─────────────────────────────────────────────────────────────

test("a per-topic deck opens dark with the circle motif and the level and minutes, then states why it matters, then the agenda", () => {
  const { slides } = readDeck(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS));
  const cover = slides[0];
  assert.ok(cover.dark, "the cover is dark");
  const shapeNames = cover.items.map((i) => i.name).join("|");
  assert.match(shapeNames, /Cover Circle/i, "concentric-circle motif");
  assert.match(cover.eyebrowText, /LEVEL 100/);
  assert.match(cover.eyebrowText, /12 MINUTES/);
  assert.match(slides[1].eyebrowText, /WHY IT MATTERS/);
  assert.match(slides[2].titleText, /^Agenda/);
  const last = slides[slides.length - 1];
  assert.match(last.titleText, /sources/i, "the deck ends on its sources");
});

test("the agenda carries a minute pill per row and the minutes add up to the lab's estimate", () => {
  const problems = [];
  for (const d of ctx.topics) {
    const agenda = d.deck.slides.find((s) => /^Agenda/.test(s.titleText));
    if (!agenda) {
      problems.push(`${label(d)}: no agenda`);
      continue;
    }
    const pills = agenda.items.filter((i) => i.type === "text" && /^\d+(\.\d)? min$/.test((i.paragraphs[0]?.text || "").trim()));
    if (pills.length < 3) problems.push(`${label(d)}: ${pills.length} minute pills`);
    const total = pills.reduce((sum, p) => sum + parseFloat(p.paragraphs[0].text), 0);
    const stated = Number((agenda.allText.match(/Total:\s*(\d+(?:\.\d+)?)\s*minutes/i) || [])[1]);
    const cover = d.deck.slides[0].eyebrowText.match(/(\d+(?:\.\d+)?)\s*MINUTES/i);
    if (stated !== total) problems.push(`${label(d)}: pills add to ${total}, the total says ${stated}`);
    if (cover && Number(cover[1]) !== stated) problems.push(`${label(d)}: the cover says ${cover[1]} minutes, the agenda ${stated}`);
  }
  assert.deepEqual(problems, []);
});

test("check your work, troubleshooting, and the sources each get their own slide, in that order, with the sources last", () => {
  const { slides } = readDeck(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS));
  const at = (re) => slides.findIndex((s) => re.test(`${s.eyebrowText} ${s.titleText}`));
  const check = at(/CHECK YOUR WORK/i);
  const trouble = at(/TROUBLESHOOTING/i);
  const sources = at(/SOURCES/i);
  assert.ok(check > 0 && trouble > check && sources > trouble, `check ${check}, troubleshooting ${trouble}, sources ${sources}`);
  assert.equal(sources, slides.length - 1);
  assert.ok(slides[trouble].tables >= 1 || /symptom|happens/i.test(slides[trouble].allText), "troubleshooting is a symptom and fix table");
  assert.match(slides[check].allText, /What you should see/i);
  assert.match(slides[sources].allText, /Validated against Microsoft Learn on 2026-11-12/i);
});

test("a topic with no troubleshooting, no figure, and no prompt leaves those slides out instead of padding", () => {
  const bare = TOPIC.split("\n").filter((l, i, all) => {
    const text = all.slice(0, i + 1).join("\n");
    return !/\*\*Troubleshooting\*\*/.test(text) || /\*\*Sources/.test(text);
  }).join("\n").replace(/!\[[^\]]*\]\([^)]*\)\n\n\*Figure[^\n]*\n\n/, "").replace(/\*\*Sample input\.\*\*[\s\S]*?```\n\n/, "");
  const slides = readDeck(renderTopicToPptxBuffer(bare, { ...TOPIC_OPTIONS, resolveImageBuffer: () => null })).slides;
  const text = slides.map((s) => `${s.eyebrowText} ${s.titleText}`).join("\n");
  assert.doesNotMatch(text, /TROUBLESHOOTING/i);
  assert.doesNotMatch(text, /COPY-READY|PROMPT/i);
  assert.ok(slides.length >= 6 && slides.length < readDeck(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS)).slides.length);
});

// ── Screenshots ──────────────────────────────────────────────────────────────

test("a screenshot is at least 4.8 in wide, in proportion, and carries the lab's own alt text", () => {
  const problems = [];
  let pictures = 0;
  for (const d of decks()) {
    for (const s of d.deck.slides) {
      for (const pic of picsOf(s)) {
        pictures += 1;
        if (pic.cx < 4.8 * EMU_PER_IN) problems.push(`${label(d)} slide ${s.number}: ${(pic.cx / EMU_PER_IN).toFixed(2)} in wide`);
        if (Math.abs(pic.cx / pic.cy - 1280 / 720) > 0.03) problems.push(`${label(d)} slide ${s.number}: ratio ${(pic.cx / pic.cy).toFixed(2)} (scaled, never cropped or stretched)`);
        if (!pic.descr || pic.descr.length < 8) problems.push(`${label(d)} slide ${s.number}: no alt text`);
      }
    }
  }
  assert.ok(pictures >= 4, `${pictures} pictures checked`);
  assert.deepEqual(problems, []);
});

test("the lab's picture sits beside its steps with the figure caption in full, and the alt text is the lab's own", () => {
  const { slides } = readDeck(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS));
  const walk = slides.find((s) => picsOf(s).length);
  assert.ok(walk, "a slide carries the screenshot");
  assert.equal(picsOf(walk)[0].descr, "The Knowledge page with the policy library showing Ready.");
  assert.match(walk.allText, /Figure 3\.1\. The policy library is Ready\./);
  assert.match(walk.allText, /Open the agent and select Knowledge/);
});

// ── Notes ────────────────────────────────────────────────────────────────────

test("the Lab Overview deck of an export is drawn like the whole-lab deck: it passes the standard, has no label titles, and ends in sources", () => {
  const LABELS = ["overview", "learning objectives", "time estimate", "prerequisites", "the scenario", "solution architecture", "validation / success criteria", "cleanup", "glossary", "where to go next", "lab complete", "how this lab was built"];
  assert.equal(ctx.overview.length, 2);
  for (const d of ctx.overview) {
    const report = scoreDeck(d.buffer, { family: "lab" });
    assert.deepEqual(report.failures.map((f) => f.rule), [], `${d.lab}: ${report.score} of 100`);
    assert.ok(report.score >= 95, `${d.lab}: ${report.score}`);
    const titles = d.deck.slides.filter((s) => !s.first).map((s) => s.titleText);
    assert.deepEqual(titles.filter((t) => LABELS.includes(t.toLowerCase().replace(/\s*\(\d+ of \d+\)$/, ""))), [], `${d.lab}: a heading of the document is not a slide title`);
    assert.ok(d.deck.slides.length <= 16, `${d.lab}: ${d.deck.slides.length} slides`);
    assert.match(d.deck.slides.at(-1).allText, /learn\.microsoft\.com|Microsoft Learn/i, "the last slide holds the sources");
  }
  // Markdown that is not asked for as an overview still takes the generic converter, which draws one slide per heading.
  assert.ok(readDeck(ctx.generic).slides.length > ctx.overview[0].deck.slides.length);
});

test("a title never stops between a name and its number", () => {
  assert.equal(claimOf("Author Operations Workflow Declarative Agent on the Microsoft 365 Copilot orchestrator, one grounded module at a time.", { maxWords: 11, maxChars: 62 }), "Author Operations Workflow Declarative Agent");
  assert.equal(claimOf("Build a declarative agent for Microsoft 365 Copilot", { maxWords: 11, maxChars: 62 }), "Build a declarative agent for Microsoft 365 Copilot", "a title that fits is kept whole");
});

// ── Notes ────────────────────────────────────────────────────────────────────

test("every slide has speaker notes in the house format, from 120 to 340 words, and most are 150 to 220", () => {
  const problems = [];
  let inBand = 0;
  let total = 0;
  for (const d of decks()) {
    for (const s of d.deck.slides) {
      total += 1;
      if (s.notesWords >= 150 && s.notesWords <= 220) inBand += 1;
      if (s.notesWords < 120 || s.notesWords > 340) problems.push(`${label(d)} slide ${s.number}: ${s.notesWords} words`);
      if (!/Most important point:/.test(s.notes)) problems.push(`${label(d)} slide ${s.number}: no 'Most important point'`);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(inBand / total >= 0.85, `${inBand} of ${total} slides have 150 to 220 words of notes`);
});

test("a quiz slide shows the questions and keeps the answers in the speaker notes", () => {
  const quiz = TOPIC.replace("**Sources", [
    "#### Knowledge check", "", "1. Why does the agent need a library address and not a file address?", "   - A) A file address is not a source", "   - B) The agent only reads images", "   - C) Libraries are faster", "",
    "<details>", "<summary>Answer &amp; explanation</summary>", "", "**Correct answer:** A — A source is a site or library, so a file address cannot be added as one.", "", "</details>", "", "**Sources",
  ].join("\n"));
  const { slides } = readDeck(renderTopicToPptxBuffer(quiz, TOPIC_OPTIONS));
  const slide = slides.find((s) => /check your understanding/i.test(s.eyebrowText + s.titleText));
  assert.ok(slide, "a quiz slide");
  assert.match(slide.allText, /Why does the agent need a library address/);
  assert.doesNotMatch(slide.allText, /Correct answer/i);
  assert.match(slide.notes, /answer key/i);
});

// ── Layout and gates ─────────────────────────────────────────────────────────

test("each lab deck passes the fidelity scorer's hard checks for the lab family", () => {
  const problems = [];
  for (const d of decks()) {
    const result = scoreDeck(d.deck, { family: "lab" });
    for (const f of result.failures) problems.push(`${label(d)}: ${f.rule}: ${f.message} [${f.slides.join(",")}]`);
  }
  assert.deepEqual(problems, []);
});

test("no slide is mostly blank and no card is mostly empty", () => {
  const worst = { fill: 1, empty: 0 };
  for (const d of decks()) {
    const { metrics } = scoreDeck(d.deck, { family: "lab" });
    for (const f of metrics.slideFills) {
      worst.fill = Math.min(worst.fill, f.fill);
      worst.empty = Math.max(worst.empty, f.largestEmpty);
    }
    assert.ok(metrics.cardEmptyP90 <= 0.4, `${label(d)}: the 90th-percentile card is ${Math.round(metrics.cardEmptyP90 * 100)}% empty`);
  }
  assert.ok(worst.fill >= 0.3, `the emptiest slide is ${Math.round(worst.fill * 100)}% filled`);
  assert.ok(worst.empty <= 0.4, `the largest blank block is ${Math.round(worst.empty * 100)}% of the area`);
});

test("three slides in a row never share one layout in a per-topic deck", () => {
  for (const d of ctx.topics) assert.ok(scoreDeck(d.deck, { family: "lab" }).metrics.longestSameLayoutRun <= 2, `${label(d)}: ${scoreDeck(d.deck, { family: "lab" }).metrics.longestSameLayoutRun} alike in a row`);
});

test("the lab decks pass the design QA with a brand profile's colors and fonts (contrast, overflow, font floor, overlap, alt text)", () => {
  const problems = [];
  for (const [brand, branding] of Object.entries(BRANDS)) {
    const topic = readDeckTopic(branding);
    for (const [name, buffer] of Object.entries(topic)) {
      const report = auditPptx(buffer);
      for (const p of report.problems) problems.push({ ...p, slide: `${brand}/${name} ${p.slide}` });
    }
  }
  assert.deepEqual(problems, [], formatQaProblems(problems));
});

function readDeckTopic(branding) {
  const withLogo = branding && branding.companyName ? { ...branding, logoBuffer: makeLogoPng() } : branding;
  const { split } = buildTopicDocumentsMeta(ctx.sampleLab.markdown, ctx.sampleLab.manifest, { labId: "standard-brand" });
  const mod = split.modules[0];
  const out = {
    topic: renderSingleTopicBuffers(mod, { labTitle: split.labTitle, manifest: ctx.sampleLab.manifest, branding: withLogo, resolveImageBuffer: () => png }).pptxBuffer,
    fixture: renderTopicToPptxBuffer(TOPIC, { ...TOPIC_OPTIONS, branding: withLogo }),
    whole: renderMarkdownToPptxBuffer(ctx.sampleLab.markdown, { title: ctx.sampleLab.manifest.title, manifest: ctx.sampleLab.manifest, branding: withLogo, resolveImageBuffer: () => png }),
  };
  return out;
}

// ── The whole-lab deck ───────────────────────────────────────────────────────

test("a whole-lab deck opens with the lab cover, the plan, and the agenda, and closes with the recap and the sources", () => {
  for (const d of ctx.whole) {
    const { slides } = d.deck;
    assert.ok(slides[0].dark, `${d.lab}: dark cover`);
    const roles = slides.map((s) => `${s.eyebrowText} ${s.titleText}`);
    assert.ok(roles.slice(0, 6).some((r) => /PLAN|AGENDA/i.test(r)), `${d.lab}: a plan or agenda in the first slides`);
    assert.match(roles[roles.length - 1], /SOURCES/i, `${d.lab}: ends on the sources`);
    assert.ok(roles.some((r) => /CHECK YOUR WORK/i.test(r)), `${d.lab}: has a check-your-work slide`);
    assert.ok(slides.length >= 20, `${d.lab}: ${slides.length} slides`);
  }
});

test("module minutes in the whole-lab agenda are shown as pills and are never zero", () => {
  for (const d of ctx.whole) {
    const text = d.deck.slides.slice(0, 8).map((s) => s.allText).join("\n");
    const minutes = [...text.matchAll(MINUTES)];
    assert.ok(minutes.length >= 3, `${d.lab}: ${minutes.length} minute mentions near the start`);
    assert.ok(minutes.every((m) => parseFloat(m[0]) > 0));
  }
});

// ── The parser and the content helpers ───────────────────────────────────────

test("the parser reads the labels the labs use: why it matters, the docs quote, figures after their step, troubleshooting kinds, sources", () => {
  const parsed = parseTopicMarkdownStructure(TOPIC, { labTitle: "Contoso Policy Assistant", stepLabel: "Step 3", topicTitle: "Ground the agent on a policy library" });
  assert.equal(parsed.steps.length, 5);
  assert.match(parsed.whyItMatters || parsed.why || "", /wrong policy gets quoted/);
  assert.ok(parsed.fromTheDocsLink && /knowledge-copilot-studio/.test(parsed.fromTheDocsLink.url || parsed.fromTheDocsLink));
  assert.equal(parsed.validatedOn, "2026-11-12");
  assert.equal(parsed.images.length, 1);
  assert.equal(parsed.images[0].afterStep, 5, "the figure follows the last numbered step");
  assert.equal(parsed.checkYourWork.length, 2);
  assert.equal(parsed.troubleItems.length, 3);
  assert.deepEqual(parsed.troubleItems.map((t) => parseTroubleItem(t).kind), ["watch", "symptom", "symptom"]);
  assert.equal(parsed.sourceLinks.length, 2);
});

test("a takeaway title is a short real claim, never cut with an ellipsis, and a repeated claim gets a distinct tail", () => {
  assert.equal(claimOf("Authoring changes are invisible to published channels until you publish. Even after publishing, a session may need to restart."), "Authoring changes are invisible to published channels");
  assert.equal(claimOf("**Watch for this:** A library address with a file name at the end is not a library."), "Watch for this");
  const long = claimOf("An agent without grounding answers from general knowledge, which is how a wrong policy gets quoted with confidence.");
  assert.ok(long.length <= 60 && !/[.…]$/.test(long) && !/\b(a|the|of|to|and|which|until|when)$/i.test(long), long);
  const seen = new Set();
  const first = uniqueTitle("Grounding limits the answer", seen, "part 2");
  assert.equal(uniqueTitle("Grounding limits the answer", seen, "part 2"), "Grounding limits the answer: part 2");
  assert.notEqual(first, "Grounding limits the answer: part 2");
});

test("link syntax never reaches a slide: the words are shown and the link is a real hyperlink on them", () => {
  const shown = plainOf("Read **the page** at [Create an agent](https://learn.microsoft.com/x) and enter `start over`.");
  assert.equal(shown, "Read the page at Create an agent and enter start over.");
  assert.match(slideMarkdown("Read [Create an agent](https://learn.microsoft.com/x) <b>now</b>."), /\[Create an agent\]\(https:\/\/learn\.microsoft\.com\/x\) now\./, "the renderer receives the link and builds the hyperlink");
  const zip = readZipStrict(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS), { opc: false });
  const rels = [...zip.entries.entries()].filter(([name]) => /^ppt\/slides\/_rels\//.test(name)).map(([, buf]) => buf.toString("utf8")).join("\n");
  assert.match(rels, /Target="https:\/\/learn\.microsoft\.com\/microsoft-copilot-studio\/knowledge-add-sharepoint"[^>]*TargetMode="External"/, "a source is a real hyperlink");
  const sources = readDeck(renderTopicToPptxBuffer(TOPIC, TOPIC_OPTIONS)).slides.at(-1);
  assert.match(sources.allText, /Use SharePoint as a source/);
});

test("minutes are shared in half-minute steps that always add up to the lab's estimate, and a stated estimate wins over a guess", () => {
  for (const [total, weights] of [[10, [1, 3, 3, 2, 1]], [15, [2, 2, 2]], [7.5, [1, 1, 1, 1, 1, 1]], [4, [1, 1, 1, 1, 1, 1, 1, 1]]]) {
    const shares = allocateMinutes(total, weights);
    assert.equal(shares.length, weights.length);
    assert.ok(shares.every((m) => m >= 0.5 && m * 2 === Math.round(m * 2)));
    if (total * 2 >= weights.length) assert.equal(shares.reduce((a, b) => a + b, 0), total);
  }
  assert.equal(parseMinutes("about 20 minutes", 5), 20);
  assert.ok(parseMinutes("", 6) >= 8);
});

test("speaker notes are composed in the house format and held between 150 and 220 words", () => {
  for (const talkLength of [1, 6, 30]) {
    const notes = composeNotes({
      important: "Grounding keeps answers inside the content the team owns.",
      talk: Array.from({ length: talkLength }, (_v, i) => `This is talk track sentence number ${i + 1}, said in plain words.`),
      question: "Does it read every file?",
      answer: "Only the files the signed-in person may open.",
      demo: "Open the Knowledge page and point at the Ready status.",
    });
    const words = notes.reduce((sum, p) => sum + wordCount(p.heading) + wordCount(p.text), 0);
    assert.ok(words >= 150 && words <= 220, `${talkLength} talk sentences gave ${words} words`);
    assert.deepEqual(notes.map((p) => p.heading), ["Most important point:", "Talk track:", "Audience question:", "Demo:"]);
  }
});
