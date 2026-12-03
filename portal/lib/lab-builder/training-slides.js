/**
 * Slide content for the pre-lab training decks: pure data, no XML. `buildTopicDeck`, `buildFoundationsDeck`, and
 * `buildCompleteDeck` turn a training plan (training-plan.js) and the teaching library (training-library.js)
 * into slide specs that training-pptx.js draws.
 *
 * The decks follow the owner's reference decks (docs/deck-design-guide.md): a cover, why it matters with the outcomes and
 * a table of minutes, what it is, the ideas it builds on, the building blocks, how it works, a real example, do and avoid,
 * what to check first, the key terms, the lab case, a demo, check your understanding, key takeaways with the next steps,
 * and the sources with an accuracy note. A slide whose data the portal does not have is left out, never padded. Every
 * title says what the slide concludes, and no two titles in a deck are alike. Concepts and orientation only: no lab steps,
 * no click paths, no administrator settings, no tenant values.
 *
 * Every product word is explained the first time it appears, once across a combined deck (a "word to know" line on the
 * slide, or inline in the speaker notes), and every slide carries speaker notes in the owner's format (training-notes.js).
 */

import { findTermsInText, loadTrainingLibrary } from "./training-library.js";
import { findLabStepLeaks, isConceptSentence } from "./training-guard.js";
import { TRAINING_MINUTES, briefFor, describeFeature, helpLine, shortName, toYouWill } from "./training-plan.js";
import { getConcepts } from "./concepts.js";
import { availabilityLabel, getDifference } from "./differences.js";
import { SHARED_LATE_PART, SHARED_NOTE, SHARED_PART, harnessShortName, harnessTitle, partLabel } from "./harness-parts.js";
import { getProduct } from "./products.js";
import { endWithPeriod, firstSentence, fleschKincaid, lowerFirst, plainText, splitSentences, wholeSentences } from "./training-text.js";
import { pickDeckPalette } from "./deck-palettes.js";
import { themePaletteId } from "./deck-theme.js";
import { minutesWord, topicNotes, composeNotes } from "./training-notes.js";

/** Relative weight of each slide kind when a deck's minutes are shared out among its slides. */
const WEIGHTS = {
  title: 1, why: 2, definition: 3, needToKnow: 3, blocks: 3, flow: 4, example: 3, fit: 3, know: 2, terms: 2, labCase: 2, demo: 3, quiz: 3, next: 1, sources: 1,
  what: 2, fitHub: 3, vocab: 3, where: 2, day: 2, adds: 3, divider: 0, agenda: 1, compare: 3,
};

/** Share `total` minutes across slides by weight (largest remainder), at least one minute for any slide with weight. */
export function allocateMinutes(kinds, total) {
  const weights = kinds.map((k) => WEIGHTS[k] ?? 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return kinds.map(() => 0);
  const raw = weights.map((w) => (w * total) / sum);
  const out = raw.map((r, i) => (weights[i] ? Math.max(1, Math.floor(r)) : 0));
  let used = out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; used < total && i < order.length * 3; i += 1) {
    const idx = order[i % order.length][1];
    if (weights[idx]) {
      out[idx] += 1;
      used += 1;
    }
  }
  while (used > total) {
    const idx = out.indexOf(Math.max(...out));
    if (out[idx] <= 1) break;
    out[idx] -= 1;
    used -= 1;
  }
  return out;
}

/** Tracks which glossary terms a deck has already explained, so each is explained once. */
class Glossary {
  constructor(library, defined = new Set()) {
    this.library = library;
    this.defined = defined;
    this.order = [];
  }

  /** Terms in `texts` that this deck has not explained yet, in reading order. Marks them explained. */
  newTerms(texts, listed = new Set()) {
    const out = [];
    for (const text of texts) {
      for (const hit of findTermsInText(text, this.library, { listed })) {
        if (this.defined.has(hit.id)) continue;
        this.defined.add(hit.id);
        this.order.push(hit.id);
        out.push(hit.id);
      }
    }
    return out;
  }

  /** Terms in `texts` that this deck has not explained yet, without marking them (a dry run). */
  peek(texts, listed = new Set()) {
    const out = [];
    for (const text of texts) {
      for (const hit of findTermsInText(text, this.library, { listed })) {
        if (!this.defined.has(hit.id) && !out.includes(hit.id)) out.push(hit.id);
      }
    }
    return out;
  }

  define(ids) {
    for (const id of ids) {
      if (!this.defined.has(id)) {
        this.defined.add(id);
        this.order.push(id);
      }
    }
  }

  /** Speaker notes may use a term the slide did not show: explain it in brackets right after its first use. */
  glossNotes(lines, listed = new Set()) {
    return lines.map((line) => {
      if (typeof line !== "string") return line;
      const m = line.match(/^([A-Z][A-Z0-9 /&()'–—-]{2,48}:)\s*([\s\S]*)$/);
      const label = m ? `${m[1]} ` : "";
      let text = m ? m[2] : line;
      const hits = findTermsInText(text, this.library, { listed }).filter((h) => !this.defined.has(h.id));
      const seen = new Set();
      let shift = 0;
      for (const hit of hits) {
        if (seen.has(hit.id)) continue;
        seen.add(hit.id);
        this.defined.add(hit.id);
        this.order.push(hit.id);
        const entry = this.library.terms[hit.id];
        const insert = ` (${entry.plain})`;
        const at = hit.index + hit.text.length + shift;
        text = `${text.slice(0, at)}${insert}${text.slice(at)}`;
        shift += insert.length;
      }
      return `${label}${text}`;
    });
  }
}

function listFromLabels(labels) {
  const items = labels.filter(Boolean);
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** The brief for a topic: its concept's brief with the feature's own override laid over it. Defined in training-plan.js. */
export { briefFor };

function substitute(text, scenario, sample) {
  return String(text || "")
    .replace(/\{sampleQuestion\}/g, sample)
    .replace(/\{agentName\}/g, scenario.agentName)
    .replace(/\{domain\}/g, scenario.domain);
}

/** The same Learn page under a different locale, query, fragment, or trailing slash is one page. */
const urlKey = (url) => String(url || "").toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\/[a-z]{2}-[a-z]{2}\//, "/");

export function learnLinksFor(topic, brief) {
  const links = [];
  // What a page covers is its own summary from the Learn snapshot: one clean sentence of it, or nothing. A snippet is never
  // shown as a fragment, so a sentence that repeats the page title, carries a stray list number or bracket, or still has
  // markdown in it is left out.
  const summaries = new Map((topic.learnTakeaways || []).map((t) => [urlKey(t.url), t.summary]));
  const proseNote = (summary, title) => {
    const own = urlKey(title).replace(/[^a-z0-9]+/g, " ").trim();
    for (const sentence of slideSentences(summary, { limit: 4, maxWords: 26 })) {
      const flat = sentence.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (sentence.length < 40 || sentence.length > 190) continue;
      if (/[#`*[\]]|https?:|\b\d+\.\s|\s\)|\(\s/.test(sentence)) continue;
      if ((sentence.match(/\(/g) || []).length !== (sentence.match(/\)/g) || []).length) continue;
      if (/^[a-z]/.test(sentence) || !/[.!?]$/.test(sentence)) continue;
      if (own && (flat.startsWith(own) || flat.includes(` ${own} `))) continue;
      return sentence;
    }
    return "";
  };
  const add = (title, url) => {
    if (!url || !/^https:\/\/learn\.microsoft\.com\//i.test(url) || links.some((l) => urlKey(l.url) === urlKey(url))) return;
    const shown = plainText(title) || `Microsoft Learn: ${topic.title}`;
    const note = summaries.has(urlKey(url)) ? proseNote(summaries.get(urlKey(url)), shown) : "";
    links.push({ title: shown, url, ...(note ? { note } : {}) });
  };
  for (const l of brief?.learn || []) add(l.title, l.url);
  for (const t of topic.learnTakeaways || []) add(t.title, t.url);
  for (const url of topic.docUrls || []) add(`Microsoft Learn: ${topic.title}`, url);
  return links.slice(0, 6);
}

/** Sentences from catalog text that are safe and short enough for a slide. A sentence that names an interface label is left out. */
function slideSentences(text, { maxWords = 28, maxGrade = 12, limit = 2 } = {}) {
  const out = [];
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  for (const piece of raw.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    if (!isConceptSentence(piece)) continue;
    const sentence = plainText(piece);
    if (sentence.split(/\s+/).length > maxWords || fleschKincaid(sentence).grade > maxGrade) continue;
    out.push(endWithPeriod(sentence));
    if (out.length >= limit) break;
  }
  return out;
}

function pickSample(scenario, topic, index = 0) {
  const own = String(topic.facts?.samplePrompt || "").trim();
  if (own.length >= 8 && own.length <= 160 && !/[<>{}]/.test(own)) return own;
  const list = scenario.sampleQuestions;
  return list[index % list.length];
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A lab title short enough for a footer: whole when it fits, else the part before the colon when that stands alone, else cut at a word. */
function footerName(title, max = 40) {
  const clean = String(title || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const head = clean.split(/:\s/)[0];
  if (head.length >= 12 && head.length <= max) return head;
  return shortName(clean, max, { tidy: true });
}

/** A lab title for a cover: whole when it fits, else what comes before a long dash (a lab named for several products), else cut at a word. */
function coverName(title, max = 72) {
  const clean = String(title || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const first = clean.split(/\s[\u2014\u2013]\s/)[0];
  return first.length <= max ? first : shortName(first, max, { tidy: true });
}

/** "November 12, 2026" from an ISO date, or "" when there is none. */
function longDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : "";
}

const latestDate = (dates) => dates.filter(Boolean).sort().pop() || "";

/** A clause that opens with "On the ..." or "When ..." is the lead-in to a claim, not the claim. */
const LEAD_IN = /^(?:On|In|At|When|If|With|For|By|After|Before|Once|While|During|Because|Although|Using|From|Within|Under)\b/i;

/** A sentence as a slide title: the whole sentence when it is short, its first clause when that is a claim of its own, otherwise "". */
function claimTitle(text, max = 62) {
  const s = plainText(text).replace(/[.!?]+$/, "");
  if (!s) return "";
  if (s.length <= max) return s;
  const comma = s.search(/,\s/);
  return comma >= 24 && comma <= max && !LEAD_IN.test(s) ? s.slice(0, comma) : "";
}

/** A title no longer than `max` characters: the first choice that fits, else the last. */
function fitTitle(options, max = 66) {
  const choices = options.filter(Boolean);
  return choices.find((t) => t.length <= max) || choices[choices.length - 1] || "";
}

/**
 * One line for a cover subtitle: the topic's own claim, as the first sentence that is short enough, else its first clause
 * when that is a claim and not a lead-in. When the data has none the subtitle is left out ("" is the fallback), never filler.
 */
function oneLiner(candidates, fallback = "", max = 110) {
  for (const raw of candidates) {
    const first = (splitSentences(raw)[0] || "").replace(/[.!?]+$/, "");
    if (!first) continue;
    if (first.length <= max) return first;
    const comma = first.search(/,\s/);
    if (comma >= 30 && comma <= max && !LEAD_IN.test(first)) return first.slice(0, comma);
  }
  return fallback;
}

const accuracyCallout = (checkedOn) => {
  const when = longDate(checkedOn);
  return {
    lead: "Accuracy notes:",
    text: when ? `Validated against Microsoft Learn on ${when}; features marked Preview can change.` : "No validation date is recorded for this topic. Check Microsoft Learn before you present; features marked Preview can change.",
  };
};

/** The row label each slide kind has in the table of minutes on the why-it-matters slide. */
const PLAN_LABEL = {
  title: "Why it matters and the plan", why: "Why it matters and the plan", definition: "What it is", adds: "What this adds", compare: "Same idea, different place", needToKnow: "Before you start",
  blocks: "The building blocks", flow: "How it works", example: "See it in action", fit: "When to use it", know: "What to check first", terms: "Key terms", labCase: "The lab case",
  demo: "Demo", quiz: "Check your understanding", next: "Takeaways and next steps", sources: "Takeaways and next steps", what: "What it is", vocab: "Words you will hear",
  fitHub: "How the pieces fit", where: "Where you will work", day: "How the day runs",
};

/** The table of blocks and minutes: slides that share a label share a row. */
function planRows(slides) {
  const rows = [];
  for (const slide of slides) {
    const label = PLAN_LABEL[slide.kind];
    if (!label || !(slide.minutes > 0)) continue;
    const row = rows.find((r) => r.label === label);
    if (row) row.minutes += slide.minutes;
    else rows.push({ label, minutes: slide.minutes });
  }
  return rows;
}

/** Give every slide its eyebrow with the minutes it takes ("THE BUILDING BLOCKS · 3 MIN"). */
function stampEyebrows(slides) {
  for (const slide of slides) {
    if (slide.kind === "title") continue;
    const base = slide.eyebrowBase || slide.eyebrow;
    slide.eyebrowBase = base;
    slide.eyebrow = slide.minutes > 0 ? `${base} \u00b7 ${slide.minutes} MIN` : base;
  }
}

/** The key takeaways of one topic, each a sentence the portal already holds (never a new claim). */
function takeawaysFor({ brief, topic, featureLine }) {
  const out = [];
  const full = brief && !topic.thin;
  const definition = full && brief.definition ? endWithPeriod(plainText(brief.definition)) : featureLine;
  if (definition) out.push(definition);
  if (full && brief.blocks?.length >= 3) out.push(`Its parts: ${listFromLabels(brief.blocks.slice(0, 5).map((b) => b.label))}.`);
  const good = full ? brief.whenToUse?.[0] : "";
  if (good) out.push(/:/.test(good) ? endWithPeriod(plainText(good)) : `A good fit: ${lowerFirst(endWithPeriod(plainText(good)))}`);
  const watch = (full ? brief.whenNot?.[0] : "") || topic.limits?.[0] || "";
  if (watch) out.push(/:/.test(watch) ? endWithPeriod(plainText(watch)) : `Watch for this: ${lowerFirst(endWithPeriod(plainText(watch)))}`);
  return out.slice(0, 4);
}

// ───────────────────────────────────────────────────────────────────────────
// The side-by-side slide for a lab that covers two harnesses
// ───────────────────────────────────────────────────────────────────────────

/**
 * "Same idea, different place": one side-by-side slide for a concept that both harnesses of a combined lab teach in
 * their own way. The words come from the curated harness-differences record (checked against Microsoft Learn, with its
 * sources and date), never from anywhere else, and a field that reads like a lab step is left off. Returns null when the
 * topic has no earlier counterpart in the other harness or the record does not describe both sides.
 */
export function buildCompareSlide(plan, topic) {
  const earlier = topic.coveredEarlier;
  if (!plan.combined || !earlier?.harness || !topic.harness || earlier.harness === topic.harness || !topic.conceptId) return null;
  const record = getDifference(topic.conceptId);
  const order = [earlier.harness, topic.harness];
  const sides = order.map((h) => record?.harnesses?.[h]);
  if (!record || sides.some((s) => !s)) return null;
  const clean = (text) => {
    const sentence = endWithPeriod(plainText(text));
    return sentence && findLabStepLeaks(sentence).length === 0 ? sentence : "";
  };
  const columns = order.map((h, i) => ({
    harness: h,
    name: harnessShortName(h),
    term: plainText(sides[i].term),
    summary: clean(wholeSentences(sides[i].summary, 200, 2) || firstSentence(sides[i].summary, 200)),
    where: clean(firstSentence(sides[i].where || "", 100)),
    availability: availabilityLabel(sides[i].availability),
    limits: (sides[i].limits || []).map((l) => clean(wholeSentences(l, 170, 1) || firstSentence(l, 170))).filter(Boolean).slice(0, 1),
  }));
  const concept = getConcepts().find((c) => c.id === topic.conceptId);
  const conceptName = concept?.name || topic.conceptName || topic.short;
  const texts = columns.flatMap((c) => [c.name, c.term, c.summary, c.where, c.availability, ...c.limits]).filter(Boolean);
  return {
    kind: "compare",
    id: "compare",
    title: `Same idea, different place: ${shortName(conceptName, 28, { tidy: true })}`,
    eyebrow: "TWO HARNESSES",
    body: { intro: "The goal is the same. The name, the place, and the limits can differ.", concept: conceptName, columns },
    alt: `Two columns compare ${conceptName}: ${columns.map((c) => `${c.name} calls it ${c.term}`).join("; ")}.`,
    texts,
    sources: (record.sources || []).slice(0, 3).map((s) => ({ title: plainText(s.title), url: s.url })),
    checkedOn: record.lastVerified,
    uncertainNote: record.confidence !== "documented" ? plainText(record.uncertainNote || "") : "",
  };
}

// ───────────────────────────────────────────────────────────────────────────
// A topic deck
// ───────────────────────────────────────────────────────────────────────────

const STAGE_PILL = { ga: "GA", preview: "Preview", retired: "Retired", supported: "Supported", planned: "Planned", "not-supported": "Not supported", unknown: "Not confirmed" };
const STAGE_ROLE = { ga: "do", supported: "do", preview: "preview", retired: "avoid", "not-supported": "avoid", planned: "caution", unknown: "caution" };

/**
 * Build the slides of one topic deck.
 *
 * @param {object} plan   from buildTrainingPlan
 * @param {object} topic  one entry of plan.topics
 * @param {{library?: object, defined?: Set<string>, introduced?: Map<string, string>, complete?: boolean, standalone?: boolean}} [options]
 *   `defined` and `introduced` are shared across a combined deck so nothing is explained twice. A standalone deck
 *   starts with both empty. `complete` builds the topic as a part of the complete deck (no cover, no next steps or sources of
 *   its own: the complete deck pools them); `standalone` keeps those slides for a topic deck of a lab that covers two
 *   harnesses, which is built in lab order so it can point back to an earlier deck but is still a deck on its own.
 */
export function buildTopicDeck(plan, topic, { library = loadTrainingLibrary(), defined = new Set(), introduced = new Map(), complete = false, standalone = false, combined = false, pointer = "section", shownNeeds = null, compared = null } = {}) {
  const glossary = new Glossary(library, defined);
  const brief = briefFor(topic, library);
  const scenario = plan.scenario;
  const name = topic.title;
  const short = topic.short;
  const t28 = name.length <= 46 ? name : shortName(name, 36, { tidy: true });
  const t22 = shortName(name, 22, { tidy: true });
  const sample = pickSample(scenario, topic, topic.order - 1);
  const listed = new Set(brief?.terms || []);
  const slides = [];
  const total = topic.thin ? TRAINING_MINUTES.short : topic.minutes;
  const priorConcept = topic.conceptId && introduced.has(topic.conceptId) ? introduced.get(topic.conceptId) : null;
  // A lab that covers two harnesses: an idea an earlier topic taught is not explained again, and the side-by-side
  // comparison of an idea is shown once, on the first topic of the second harness that has it.
  const compareSlide = combined && priorConcept && !compared?.has(topic.conceptId) ? buildCompareSlide(plan, topic) : null;
  if (compareSlide) compared?.add(topic.conceptId);
  const deckNo = Math.max(1, plan.topics.findIndex((t) => t.order === topic.order) + 1);
  const deckCount = plan.topics.length;
  const nextTopic = plan.topics[deckNo] || null;

  const add = (slide) => {
    slides.push({ ...slide, topicOrder: topic.order, texts: slide.texts || [] });
    return slide;
  };

  const featureLine = describeFeature(name, topic.summary);
  const levelText = topic.level ? `Level ${topic.level}` : "";
  const kindLabel = topic.isRecap ? "Refresher" : "Topic";
  const harnessTag = combined && plan.combined ? (topic.harness ? harnessShortName(topic.harness) : SHARED_NOTE) : "";
  const full = Boolean(brief) && !topic.thin;
  const contextLine = `In this lab you help ${scenario.audience} with ${scenario.agentName}.`;

  // ── The cover ────────────────────────────────────────────────────────────
  const blockLabels = (brief?.blocks || []).slice(0, 4).map((b) => b.label.toLowerCase());
  const outcomes = topic.thin
    ? [`Say what ${name} is, using what Microsoft Learn says`, `Know what to check before you try it`, `Know what you will do in the hands-on lab`]
    : [
        `Explain ${name} in plain words`,
        blockLabels.length >= 3 ? `Name its main parts: ${listFromLabels(blockLabels)}` : `Describe how it works from start to finish`,
        `Know when to use it, and what to check first`,
      ];
  const subtitle = oneLiner([full ? brief.definition : "", featureLine, topic.summary]);
  const pills = (full ? brief.blocks.slice(0, 5).map((b) => shortName(b.label, 22)) : [kindLabel, levelText]).filter(Boolean);
  if (!complete || standalone) {
    add({
      kind: "title",
      id: "title",
      title: name,
      eyebrow: `DECK ${deckNo} OF ${deckCount} \u00b7 ${total} MINUTES`,
      body: { subtitle, tags: [...pills, harnessTag].filter(Boolean).slice(0, 6), harnessIds: combined && plan.combined && topic.harness ? [topic.harness] : [], outcomes: [], series: footerName(plan.labTitle, 64) },
      texts: [name, subtitle],
    });
  }

  // ── Why it matters, the outcomes, and the plan ───────────────────────────
  // Few new words here: the scenario is the warm-up, so a sentence that needs several explanations is left for later.
  const wordsNow = () => {
    const sim = new Glossary(library, new Set(defined));
    for (const s of slides) sim.newTerms([s.title, ...s.texts], listed);
    return sim;
  };
  const calm = (...parts) => wordsNow().peek([...parts, contextLine], listed).length <= 2;
  const whySentence = slideSentences(topic.whyItMatters, { limit: 4 }).find((s) => calm(s));
  const useItems = !whySentence && !topic.thin ? (brief?.whenToUse || []).map((line) => endWithPeriod(plainText(line))).filter(Boolean) : [];
  const helpsItems = [];
  for (const item of useItems) {
    if (helpsItems.length >= 2) break;
    if (calm(item, ...helpsItems)) helpsItems.push(item);
  }
  if (!whySentence && !helpsItems.length && useItems.length) helpsItems.push(useItems[0]);
  const why = whySentence || helpsItems.join(" ") || featureLine;
  if (!(combined && priorConcept)) {
    add({
      kind: "why",
      id: "why",
      title: fitTitle([`Why ${t28} matters, and what you will learn`, `Why ${t28} matters`]),
      eyebrow: "WHY IT MATTERS",
      body: { why, outcomesHeading: "By the end you can", outcomes: outcomes.map((o) => endWithPeriod(o).replace(/\.$/, "")), plan: [], total },
      texts: [why, ...outcomes],
    });
  }

  // ── What is it? ──────────────────────────────────────────────────────────
  const definitionSentence = brief?.definition && !topic.thin ? endWithPeriod(brief.definition) : featureLine;
  const definitionBody = {
    sentence: definitionSentence,
    analogy: brief?.analogy && !topic.thin ? endWithPeriod(brief.analogy) : "",
    thisTopic: topic.thin || !brief?.definition ? (featureLine && featureLine !== definitionSentence ? featureLine : "") : "",
    inLab: contextLine,
    learnOnly: topic.thin,
  };
  if (priorConcept && complete && compareSlide) {
    // Both harnesses have their own version of this idea: one side-by-side slide says what is different.
    add(compareSlide);
  } else if (priorConcept && complete) {
    // The idea behind this topic was explained earlier in the combined deck: point back, do not say it again.
    const addsItems = [!topic.thin && brief?.whenToUse?.[0] ? helpLine(name, brief.whenToUse[0]) : featureLine, ...slideSentences(topic.concepts.join(" "), { limit: 3, maxWords: 24 })].filter(Boolean).slice(0, 4);
    add({
      kind: "adds",
      id: "adds",
      title: fitTitle([`${t28} adds to ${shortName(priorConcept, 26, { tidy: true })}`, `What ${t28} adds`]),
      eyebrow: "BUILDING ON",
      body: { recall: `This builds on the idea from ${priorConcept}. If you need a reminder, go back to that ${pointer}.`, heading: `What ${short} adds`, items: addsItems },
      texts: addsItems,
    });
  } else {
    add({
      kind: "definition",
      id: "what",
      title: fitTitle([claimTitle(definitionSentence), `What ${t28} is, in plain words`, `What is ${t28}?`]),
      eyebrow: "WHAT IS IT",
      body: definitionBody,
      texts: [definitionBody.sentence, definitionBody.analogy, definitionBody.thisTopic, contextLine],
    });
  }

  // ── The ideas it builds on ───────────────────────────────────────────────
  let needItems = [];
  for (const conceptId of topic.prereqConceptIds || []) {
    if (introduced.has(conceptId) && complete) continue;
    if (shownNeeds?.has(conceptId)) continue;
    const b = library.concepts[conceptId];
    if (!b?.needToKnow) continue;
    const label = getConcepts().find((c) => c.id === conceptId)?.name || conceptId;
    needItems.push({ head: label, text: wholeSentences(b.needToKnow, 230, 2) || b.needToKnow, conceptId });
  }
  // Keep the slide calm: no more new words than the "word to know" line can hold. The count is made as the deck stands now.
  while (needItems.length > 1) {
    const probe = new Set([...listed, ...needItems.flatMap((i) => library.concepts[i.conceptId]?.terms || [])]);
    if (wordsNow().peek(needItems.flatMap((i) => [i.head, i.text]), probe).length <= 4) break;
    needItems = needItems.slice(0, -1);
  }
  if (needItems.length && !topic.thin) {
    for (const item of needItems) for (const termId of library.concepts[item.conceptId]?.terms || []) listed.add(termId);
    for (const item of needItems) shownNeeds?.add(item.conceptId);
    const heads = needItems.map((i) => shortName(i.head, needItems.length === 1 ? 44 : 24, { tidy: true }));
    add({
      kind: "needToKnow",
      id: "need",
      title: fitTitle([name.length <= 36 ? `${name} builds on ${listFromLabels(heads)}` : "", `Before you start: ${listFromLabels(heads)}`, `Know ${NUMBER_WORDS[needItems.length] || needItems.length} ${needItems.length === 1 ? "idea" : "ideas"} before ${t28}`]),
      eyebrow: "BEFORE YOU START",
      body: { intro: "This builds on a few ideas. Here they are in plain words.", items: needItems, callout: topic.prereqNames.length ? { lead: "In this lab:", text: `${name} builds on ${listFromLabels(topic.prereqNames.slice(0, 3))}.` } : null },
      texts: [...needItems.flatMap((i) => [i.head, i.text]), ...(topic.prereqNames.length ? [listFromLabels(topic.prereqNames.slice(0, 3))] : [])],
    });
  }

  // ── Building blocks and how it works (concept level; said once across a combined deck) ──
  const ov = (topic.id && library.featureOverrides[topic.id]) || {};
  if (full && (!priorConcept || ov.blocks)) {
    const n = brief.blocks.length;
    const keep = brief.needToKnow ? wholeSentences(brief.needToKnow, 240, 2) : "";
    add({
      kind: "blocks",
      id: "blocks",
      title: fitTitle([n <= 10 ? `${NUMBER_WORDS[n].replace(/^./, (c) => c.toUpperCase())} building blocks make up ${t28}` : "", `The building blocks of ${t28}`]),
      eyebrow: "THE BUILDING BLOCKS",
      body: { nodes: brief.blocks, callout: keep ? { lead: "Keep in mind:", text: keep } : null },
      alt: `Diagram of ${brief.blocks.length} building blocks: ${brief.blocks.map((b) => `${b.label}, ${plainText(b.plain)}`).join("; ")}`,
      texts: [...brief.blocks.flatMap((b) => [b.label, b.plain]), keep],
    });
  }
  if (full && (!priorConcept || ov.flow)) {
    const first = brief.flow[0].label;
    const last = brief.flow[brief.flow.length - 1].label;
    const ask = brief.askTheRoom ? plainText(brief.askTheRoom) : "";
    add({
      kind: "flow",
      id: "flow",
      title: fitTitle([`From ${first} to ${last}: how ${t28} works`, `How ${t28} works, step by step`]),
      eyebrow: "HOW IT WORKS",
      body: { steps: brief.flow, callout: ask ? { lead: "Think about it:", text: ask } : null },
      alt: `Flow diagram with ${brief.flow.length} steps: ${brief.flow.map((s) => s.label).join(", then ")}.`,
      texts: [...brief.flow.flatMap((s) => [s.label, s.plain]), ask],
    });
  }

  // ── See it in action ─────────────────────────────────────────────────────
  if (full && (!priorConcept || ov.example)) {
    const input = substitute(brief.example.input, scenario, sample);
    const output = substitute(brief.example.output, scenario, sample);
    const expect = slideSentences(topic.validation[0] || "", { limit: 1, maxWords: 26 })[0] || "";
    add({
      kind: "example",
      id: "example",
      title: fitTitle([`${t28} in action: a request in, a result out`, `${t22} in action: a request in, a result out`, `${t22} in action`]),
      eyebrow: "SEE IT IN ACTION",
      body: {
        inputHeading: "What starts it",
        input,
        inputIsQuestion: /\?\s*["”]?$/.test(input.trim()),
        outputHeading: "What you get",
        output,
        expect: expect ? `In the lab you can check: ${lowerFirst(expect)}` : "",
        callout: expect ? { lead: "In the lab you can check:", text: lowerFirst(expect) } : brief.sayOutLoud ? { lead: "Say it out loud:", text: plainText(brief.sayOutLoud) } : null,
      },
      texts: [input, output, expect, brief.sayOutLoud || ""],
    });
  }

  // ── Do and Avoid ─────────────────────────────────────────────────────────
  if (full && (!priorConcept || ov.whenToUse || ov.whenNot)) {
    const caution = topic.cautions?.[0] ? endWithPeriod(plainText(topic.cautions[0])) : "";
    add({
      kind: "fit",
      id: "fit",
      title: fitTitle([`When ${t28} fits, and when it does not`, `When to use ${t28}, and when not to`]),
      eyebrow: "WHEN TO USE IT",
      body: {
        useHeading: "Do: use it when",
        use: brief.whenToUse.slice(0, 4),
        notHeading: "Avoid: it is not a good fit when",
        not: brief.whenNot.slice(0, 4),
        callout: caution && caution.length <= 220 ? { lead: "Heads-up:", text: caution } : null,
      },
      texts: [...brief.whenToUse.slice(0, 4), ...brief.whenNot.slice(0, 4), caution],
    });
  }

  // ── What to check first ──────────────────────────────────────────────────
  const know = [];
  know.push({ label: "Availability", text: topic.availability.text, confirmed: topic.availability.confirmed, pill: STAGE_PILL[topic.availability.stage] || (topic.availability.confirmed ? "From Learn" : "Not confirmed"), role: STAGE_ROLE[topic.availability.stage] || (topic.availability.confirmed ? "do" : "caution") });
  const product = getProduct(topic.productId);
  if (product?.licenseNote) {
    const sure = !/Not confirmed in Microsoft Learn/i.test(product.licenseNote);
    know.push({ label: "Licensing", text: wholeSentences(product.licenseNote, 200, 2) || firstSentence(product.licenseNote, 200), confirmed: sure, pill: sure ? "From Learn" : "Not confirmed", role: sure ? "do" : "caution" });
  }
  if (topic.limits.length) know.push({ label: "Limits that matter", text: wholeSentences(topic.limits.join(" "), 230, 2), confirmed: true, pill: "From Learn", role: "do" });
  const dataNote = brief?.dataNote ? endWithPeriod(brief.dataNote) : "";
  know.push(dataNote ? { label: "Your data", text: dataNote, confirmed: true, pill: "From Learn", role: "do" } : { label: "Your data", text: "Not confirmed in Microsoft Learn for this topic: what happens to data.", confirmed: false, pill: "Not confirmed", role: "caution" });
  if (topic.prereqNames.length) know.push({ label: "Builds on", text: `${listFromLabels(topic.prereqNames.slice(0, 3))}.`, confirmed: true, pill: "In this lab", role: "do" });
  add({
    kind: "know",
    id: "know",
    title: fitTitle([`What to check before you try ${t28}`, `What to check before you try ${t22}`]),
    eyebrow: "WHAT TO CHECK FIRST",
    body: { items: know.slice(0, 5), callout: { lead: "Heads-up:", text: "Microsoft Learn is the authority. A fact marked Not confirmed needs checking before you promise it, and anything marked Preview can change." } },
    texts: know.slice(0, 5).flatMap((k) => [k.label, k.text]),
  });

  // ── Key terms: filled in after every slide has been scanned ──────────────
  const termsPlaceholderIndex = slides.length;

  // ── The lab case ─────────────────────────────────────────────────────────
  const goal = toYouWill(topic.facts.whatYouAreDoing && isConceptSentence(plainText(topic.facts.whatYouAreDoing)) ? topic.facts.whatYouAreDoing : topic.summary);
  const labTime = topic.handsOnMinutes ? `about ${minutesWord(topic.handsOnMinutes)}` : "about the time shown in the lab guide";
  const situation = firstSentence(scenario.problem, 200);
  // The fictional case is the same for every topic: a complete deck tells it once, with the first topic.
  if (!complete || standalone || plan.topics.indexOf(topic) <= 0) add({
    kind: "labCase",
    id: "case",
    title: fitTitle([`The lab case: ${scenario.agentName}`, "The lab case"]),
    eyebrow: "THE LAB CASE (FICTIONAL)",
    body: {
      cards: [
        { heading: "The situation", text: situation, tone: "highlight" },
        { heading: "What you will build", text: scenario.outcome ? endWithPeriod(scenario.outcome) : `${scenario.agentName} for ${scenario.audience}, built one topic at a time.`, tone: "accent" },
        { heading: "Questions it should answer", items: scenario.sampleQuestions.slice(0, 3).map((q) => `\u201c${q.replace(/^["\u201c]|["\u201d]$/g, "")}\u201d`), quote: true, tone: "do" },
      ],
      callout: { lead: "Your hands-on lab:", text: `${topic.stepLabel}: ${name}, ${labTime}.` },
    },
    texts: [situation, scenario.outcome || "", ...scenario.sampleQuestions.slice(0, 3)],
  });

  // ── The demo ─────────────────────────────────────────────────────────────
  if (full && brief.demo && !priorConcept) {
    const steps = plainText(brief.demo)
      .split(/(?<=[.!?])\s+|,\s+then\s+/i)
      .map((s) => endWithPeriod(upperFirstLocal(s.trim())))
      .filter((s) => s.length > 8)
      .slice(0, 3);
    if (steps.length < 2) steps.push("Ask the sample question on the right and read the answer aloud.");
    const expected = slideSentences(topic.validation[0] || "", { limit: 1, maxWords: 26 });
    add({
      kind: "demo",
      id: "demo",
      title: fitTitle([claimTitle(lowerFirst(steps[0]), 56) ? `Demo: ${claimTitle(lowerFirst(steps[0]), 56)}` : "", `Live demo: ${t28} on a real question`]),
      eyebrow: "DEMO",
      partTag: { text: "Live demo", role: "live" },
      body: { steps, promptHeading: "Demo prompt (fictional)", prompt: sample, expectedHeading: "What to point out", expected, callout: { lead: "Demo rule:", text: "Say each step before you do it, and do not change any settings while you show it." } },
      texts: [...steps, sample, ...expected],
    });
  }

  // ── Check your understanding ─────────────────────────────────────────────
  if (full && (!priorConcept || ov.quiz)) {
    const questions = brief.quiz.slice(0, 4);
    add({
      kind: "quiz",
      id: "quiz",
      title: complete ? `Check your understanding: ${t28}` : "Check your understanding",
      eyebrow: "CHECK YOUR UNDERSTANDING",
      body: { questions: questions.map((q) => ({ q: q.q, options: q.options })) },
      // A combined deck pools every topic's questions, with their answers, into one check, so those slides keep them.
      ...(combined ? { quiz: questions } : {}),
      texts: questions.flatMap((q) => [q.q, ...q.options]),
    });
  }

  // ── Key takeaways and the next steps ─────────────────────────────────────
  const links = learnLinksFor(topic, brief);
  const takeaways = takeawaysFor({ brief, topic, featureLine });
  if (!complete || standalone) {
    add({
      kind: "next",
      id: "next",
      title: fitTitle([`Key takeaways, and your next step: ${topic.stepLabel}`, "Key takeaways and next steps"]),
      eyebrow: "KEY TAKEAWAYS AND NEXT STEPS",
      body: {
        takeawaysHeading: "Key takeaways",
        takeaways,
        nextHeading: "Next steps",
        next: [
          { label: topic.isRecap ? "A short refresher in the lab" : "Your hands-on lab", title: `${topic.stepLabel}: ${name}`, time: labTime, text: goal },
          ...(nextTopic ? [{ label: "Next training deck", title: nextTopic.title, time: `about ${minutesWord(nextTopic.minutes)}`, text: "" }] : []),
        ],
      },
      texts: [...takeaways, name, goal],
    });
    // ── Sources and the accuracy note ──────────────────────────────────────
    add({
      kind: "sources",
      id: "sources",
      title: `Sources and accuracy notes: ${t28}`,
      eyebrow: "SOURCES",
      body: { links, checkedOn: longDate(topic.checkedOn), callout: accuracyCallout(topic.checkedOn) },
      texts: [],
    });
  }

  // ── Words to know: strips on the slides, then the glossary slide ────────
  for (const slide of slides) {
    if (slide.kind === "terms") continue;
    const scan = [slide.title, ...slide.texts];
    slide.words = glossary.newTerms(scan, listed);
  }
  const glossaryIds = [...glossary.order];
  if (glossaryIds.length >= 3) {
    const chunks = glossaryIds.length <= 6 ? [glossaryIds] : chunk(glossaryIds.slice(0, 12), Math.ceil(Math.min(glossaryIds.length, 12) / 2));
    const termSlides = chunks.map((chunk, i) => {
      const count = NUMBER_WORDS[chunk.length] ? NUMBER_WORDS[chunk.length].replace(/^./, (c) => c.toUpperCase()) : chunk.length;
      const part = chunks.length > 1 ? ` (${i + 1} of ${chunks.length})` : "";
      return {
        kind: "terms",
        id: `terms${i + 1}`,
        title: fitTitle([`${count} words you will hear in ${t28}${part}`, `${count} words you will hear in this topic${part}`]),
        eyebrow: "KEY TERMS",
        body: { items: chunk.map((id) => ({ term: library.terms[id].term, plain: library.terms[id].plain })) },
        words: [],
        texts: [],
      };
    });
    slides.splice(termsPlaceholderIndex, 0, ...termSlides);
  }

  // ── Minutes, the plan table, and speaker notes ───────────────────────────
  const minutes = allocateMinutes(slides.map((s) => s.kind), total);
  slides.forEach((slide, i) => {
    slide.minutes = minutes[i];
  });
  const planned = planRows(slides);
  const whySlide = slides.find((s) => s.kind === "why");
  if (whySlide) whySlide.body = { ...whySlide.body, plan: planned, total: planned.reduce((sum, r) => sum + r.minutes, 0) };
  stampEyebrows(slides);
  const ctx = { plan, topic, brief, scenario, sample, short, name, total, library, links, outcomes, needItems, know, complete, priorConcept, featureLine, goal, labTime, glossaryIds };
  slides.forEach((slide) => {
    // The glossary slides read definitions aloud; their notes are not scanned for more words to explain.
    const lines = topicNotes(slide, ctx);
    slide.notes = slide.kind === "terms" ? lines : glossary.glossNotes(lines, listed);
  });
  if (topic.presenterNotes.length && slides.length) {
    slides[0].notes = [`REVIEW FIRST: ${topic.presenterNotes[0]}`, ...topic.presenterNotes.slice(1).map((n) => `PRESENTER NOTE: ${n}`), ...slides[0].notes];
  }

  if (brief?.conceptId && !priorConcept) introduced.set(brief.conceptId, name);

  return {
    kind: "topic",
    order: topic.order,
    title: name,
    short,
    stepLabel: topic.stepLabel,
    isRecap: topic.isRecap,
    minutes: total,
    unreviewed: topic.unreviewed,
    thin: topic.thin,
    conceptId: topic.conceptId,
    slides,
    termsDefined: [...glossary.order],
    paletteId: themePaletteId(plan.deckTheme, pickDeckPalette(topic.conceptId || topic.id || topic.title)),
    footerContext: `Deck ${deckNo} of ${deckCount} \u00b7 ${t28} \u00b7 Examples are fictional`,
    takeaway: takeaways[0] || "",
    checkedOn: topic.checkedOn || "",
    links,
    alt: `Training deck for ${name}`,
  };
}

const upperFirstLocal = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

// ───────────────────────────────────────────────────────────────────────────
// Foundations decks
// ───────────────────────────────────────────────────────────────────────────

/**
 * Build one product's foundations deck (about 8 slides, 12 minutes). `topics` are the lab topics of this product,
 * used for the "how the day is organized" slide.
 */
export function buildFoundationsDeck(plan, foundation, { library = loadTrainingLibrary(), defined = new Set(), complete = false } = {}) {
  const glossary = new Glossary(library, defined);
  const brief = library.products[foundation.productId] || null;
  const product = getProduct(foundation.productId);
  const short = foundation.short;
  const name = foundation.name;
  const total = foundation.minutes;
  const slides = [];
  const topics = plan.topics.filter((t) => t.productId === foundation.productId);
  const thin = !brief || brief.thin;
  const vocabIds = (brief?.vocabulary || []).filter((id) => library.terms[id]);
  const listed = new Set(vocabIds);
  const checkedOn = latestDate(topics.map((t) => t.checkedOn));
  const productPalette = themePaletteId(plan.deckTheme, pickDeckPalette(foundation.productId));

  const outcomes = [`Say what ${name} is and who uses it`, thin ? "Know the few words you will hear in this lab" : "Name its main building blocks and how they fit together", "Know where you will work and how the day runs"];
  const whatItIs = brief?.whatItIs ? endWithPeriod(brief.whatItIs) : endWithPeriod(plainText(product?.summary || ""));
  const whoUses = brief?.whoUses ? endWithPeriod(brief.whoUses) : "";
  if (!complete) {
    slides.push({
      kind: "title",
      id: "title",
      title: `Foundations: ${short}`,
      eyebrow: `FOUNDATIONS \u00b7 ${total} MINUTES`,
      body: { subtitle: oneLiner([whatItIs, product?.summary || ""]), tags: ["Start here", `${topics.length} topic${topics.length === 1 ? "" : "s"}`], outcomes: [], series: footerName(plan.labTitle, 64) },
      texts: [short, whatItIs],
    });
  }
  const why = whoUses || whatItIs || `${name} is the product this lab is about.`;
  slides.push({
    kind: "why",
    id: "why",
    title: fitTitle([`Why ${shortName(short, 28)} matters, and what you will learn`, `Why ${shortName(short, 28)} matters`]),
    eyebrow: "WHY IT MATTERS",
    body: { why, outcomesHeading: "By the end you can", outcomes: outcomes.map((o) => o.replace(/\.$/, "")), plan: [], total },
    texts: [why, ...outcomes],
  });

  slides.push({
    kind: "definition",
    id: "what",
    title: fitTitle([claimTitle(whatItIs), `What ${shortName(short, 28)} is, in plain words`]),
    eyebrow: "WHAT IS IT",
    body: { sentence: whatItIs, analogy: "", thisTopic: "", inLab: whoUses, inLabHeading: "Who uses it" },
    texts: [whatItIs, whoUses],
  });

  if (vocabIds.length) {
    // One calm slide of the six words every topic leans on; any others are explained where they first appear.
    const chunk = vocabIds.slice(0, 6);
    slides.push({
      kind: "vocab",
      id: "vocab1",
      title: fitTitle([`${NUMBER_WORDS[chunk.length]?.replace(/^./, (c) => c.toUpperCase()) || chunk.length} words you will hear today: ${shortName(short, 26, { tidy: true })}`, `${NUMBER_WORDS[chunk.length]?.replace(/^./, (c) => c.toUpperCase()) || chunk.length} words you will hear today`]),
      eyebrow: "SHARED VOCABULARY",
      body: { items: chunk.map((id) => ({ term: library.terms[id].term, plain: library.terms[id].plain })) },
      words: [],
      texts: [],
      vocabIds: chunk,
    });
  }

  if (brief && !thin) {
    const n = brief.blocks.length;
    slides.push({
      kind: "blocks",
      id: "blocks",
      title: fitTitle([n <= 10 ? `${NUMBER_WORDS[n].replace(/^./, (c) => c.toUpperCase())} building blocks make up ${shortName(short, 26)}` : "", `The main building blocks of ${shortName(short, 26)}`]),
      eyebrow: "THE BUILDING BLOCKS",
      body: { nodes: brief.blocks, callout: null },
      alt: `Diagram of ${brief.blocks.length} building blocks of ${short}: ${brief.blocks.map((b) => `${b.label}, ${plainText(b.plain)}`).join("; ")}`,
      texts: brief.blocks.flatMap((b) => [b.label, b.plain]),
    });
    if (brief.fit?.center && (brief.fit.around || []).length >= 3) {
      slides.push({
        kind: "fitHub",
        id: "fit",
        title: `How the pieces fit around ${brief.fit.center.label}`,
        eyebrow: "HOW IT FITS TOGETHER",
        body: { center: brief.fit.center, around: brief.fit.around },
        alt: `Hub diagram: ${brief.fit.center.label} in the middle, connected to ${brief.fit.around.map((a) => a.label).join(", ")}.`,
        texts: [brief.fit.center.label, brief.fit.center.plain, ...brief.fit.around.flatMap((a) => [a.label, a.plain])],
      });
    }
  }

  const harnessLine =
    plan.combined && foundation.productId === "copilot-studio"
      ? `In this lab you cover both harnesses, one after another: ${plan.combined.order.map((id) => harnessShortName(id)).join(", then ")}. Ideas that are the same in both come first and are taught once.`
      : plan.harnessName && foundation.productId === "copilot-studio"
        ? `In this lab you build on the ${plan.harnessName}.`
        : "";
  const where = brief?.whereYouWork ? endWithPeriod(brief.whereYouWork) : "";
  if (where || harnessLine) {
    slides.push({
      kind: "where",
      id: "where",
      title: where ? fitTitle([claimTitle(where), `Where you will work in ${shortName(short, 26)}`]) : `Where you will work in ${shortName(short, 26)}`,
      eyebrow: "WHERE YOU WILL WORK",
      body: { sentence: where, harness: harnessLine, harnessIds: plan.combined && foundation.productId === "copilot-studio" ? plan.combined.order : plan.harness && harnessLine ? [plan.harness] : [], note: "You will not need to remember where things are. The lab guide shows you." },
      texts: [where, harnessLine],
    });
  }

  if (!complete) {
    const rows = topics.map((t) => ({ label: plan.combined ? `${t.stepLabel}: ${t.short}` : `${t.stepLabel}: ${t.title}`, training: t.minutes, handsOn: t.handsOnMinutes }));
    slides.push({
      kind: "day",
      id: "day",
      title: `How the day runs: ${rows.length} ${rows.length === 1 ? "topic" : "topics"}, training first`,
      eyebrow: "HOW THE DAY RUNS",
      body: {
        intro: "First the training, with no clicking. Then the hands-on lab.",
        rows: rows.slice(0, 8),
        more: rows.length > 8 ? `${rows.length - 8} more topics` : "",
        totals: { training: total + topics.reduce((s, t) => s + t.minutes, 0), handsOn: topics.reduce((s, t) => s + (t.handsOnMinutes || 0), 0) },
      },
      texts: rows.slice(0, 8).map((r) => r.label),
    });
  }

  const links = (brief?.learn || []).slice(0, 6);
  if (!complete) {
    const first = topics[0];
    slides.push({
      kind: "next",
      id: "next",
      title: "Key takeaways, and your first topic",
      eyebrow: "KEY TAKEAWAYS AND NEXT STEPS",
      body: {
        takeawaysHeading: "Key takeaways",
        takeaways: [whatItIs, ...(brief && !thin ? [`Its main parts: ${listFromLabels(brief.blocks.slice(0, 5).map((b) => b.label))}.`] : []), ...(whoUses ? [whoUses] : []), ...(where ? [where] : [])].filter(Boolean).slice(0, 4),
        nextHeading: "Next steps",
        next: first ? [{ label: "Next training deck", title: `${first.stepLabel}: ${first.title}`, time: `about ${minutesWord(first.minutes)}`, text: "" }] : [{ label: "Next", title: "The first topic", time: "", text: "" }],
      },
      texts: [whatItIs, whoUses, where],
    });
    slides.push({
      kind: "sources",
      id: "sources",
      title: `Sources and accuracy notes: ${shortName(short, 26)}`,
      eyebrow: "SOURCES",
      body: { links, checkedOn: longDate(checkedOn), callout: accuracyCallout(checkedOn) },
      texts: [],
    });
  }

  for (const slide of slides) {
    if (slide.kind === "vocab") {
      glossary.define(slide.vocabIds);
      continue;
    }
    slide.words = glossary.newTerms([slide.title, ...slide.texts], listed);
  }

  const minutes = allocateMinutes(slides.map((s) => s.kind), total);
  slides.forEach((slide, i) => {
    slide.minutes = minutes[i];
  });
  const planned = planRows(slides);
  const whySlide = slides.find((s) => s.kind === "why");
  if (whySlide) whySlide.body = { ...whySlide.body, plan: planned, total: planned.reduce((sum, r) => sum + r.minutes, 0) };
  stampEyebrows(slides);
  const ctx = { plan, foundation, brief, short, name, total, links, topics, thin };
  slides.forEach((slide, i) => {
    slide.notes = glossary.glossNotes(foundationNotes(slide, ctx), listed);
  });
  if (thin) {
    const note = `REVIEW FIRST: ${brief?.thinNote || "Microsoft Learn does not give enough to build a full foundations deck for this product, so this one is short on purpose. Read the Learn pages before you present, and do not add details Learn does not state."}`;
    if (slides.length) slides[0].notes = [note, ...slides[0].notes];
  }

  return {
    kind: "foundations",
    productId: foundation.productId,
    title: `Foundations: ${short}`,
    short,
    minutes: total,
    thin,
    unreviewed: thin,
    slides,
    termsDefined: [...glossary.order],
    paletteId: productPalette,
    footerContext: `Foundations \u00b7 ${shortName(short, 30)} \u00b7 Examples are fictional`,
    checkedOn,
    links,
  };
}

function foundationNotes(slide, c) {
  const { short, name } = c;
  const minutes = slide.minutes || 0;
  const sayOut = c.brief?.sayOutLoud ? endWithPeriod(plainText(c.brief.sayOutLoud)) : "";
  if (slide.kind === "title") {
    return composeNotes({
      point: `Before any single topic, this short session sets the scene for ${name}`,
      minutes,
      say: [`Welcome. You do not need any background. We start with what ${short} is and who uses it.`, `By the end you will know what ${short} is, the main parts and words, and how today is organized.`, "After this, each topic gets its own short training, and then you do the hands-on lab."],
      example: sayOut || `Think of ${short} as the place where the team in this lab does its work.`,
      question: ["Do I need to have used it before?", "No. This session is for people who have never opened it."],
      demo: "Nothing to demo. Show the cover and ask who has seen it before, even once.",
    });
  }
  return foundationBodyNotes(slide, c);
}

function foundationBodyNotes(slide, c) {
  const { brief, short, name, links } = c;
  const minutes = slide.minutes || 0;
  const b = slide.body || {};
  const sayOut = brief?.sayOutLoud ? endWithPeriod(plainText(brief.sayOutLoud)) : "";
  const ask = brief?.askTheRoom ? plainText(brief.askTheRoom) : "";
  switch (slide.kind) {
    case "why":
      return composeNotes({
        point: `Start with the reason: ${b.why ? endWithPeriod(plainText(b.why)).replace(/\.$/, "") : `${name} is where this lab happens`}`,
        minutes,
        say: [`Say why this matters before anything else. ${b.why || ""}`, `On the left are the three things you should be able to do: ${(b.outcomes || []).map((o) => lowerFirst(o)).join("; ")}.`, `On the right is the plan with the minutes for each block. The total is ${b.total} minutes.`],
        example: sayOut,
        question: ["Do I need to memorize all of this?", "No. The lab guide has every step, and this session is about ideas and words."],
        demo: "Nothing to demo. Point at the table so people know how the time is used.",
      });
    case "definition":
      return composeNotes({
        point: b.sentence ? endWithPeriod(plainText(b.sentence)).replace(/\.$/, "") : `Say what ${short} is`,
        minutes,
        say: [`Say it slowly. ${b.sentence || ""}`, b.inLab ? `${b.inLabHeading || "In this lab"}: ${b.inLab}` : "", "Pause and let people read before you move on."].filter(Boolean),
        example: sayOut,
        question: ["Where could this help in my own work?", ask || "Think of one task that repeats every week, and ask whether it could be done here."],
        demo: "Nothing to demo yet. Keep the definition on screen.",
      });
    case "blocks":
      return composeNotes({
        point: `${short} has ${(b.nodes || []).length} main parts: ${(b.nodes || []).map((n) => n.label).join(", ")}`,
        minutes,
        say: [`Walk the cards from left to right. There are ${(b.nodes || []).length} parts.`, ...(b.nodes || []).map((n) => `${n.label}: ${plainText(n.plain)}`)],
        example: sayOut,
        question: ["Which part is most useful to start with?", "Ask the room. Any answer is fine, and the topics that follow take the parts one at a time."],
        demo: "Nothing to demo. Keep the cards on screen.",
      });
    case "fitHub":
      return composeNotes({
        point: `${b.center?.label} is in the middle, and everything else connects to it`,
        minutes,
        say: [`${b.center?.label} is in the middle: ${plainText(b.center?.plain || "")}`, ...(b.around || []).map((a) => `${a.label}: ${plainText(a.plain)}`)],
        example: sayOut,
        question: ["What if one of these parts is missing?", "Ask the room what could not happen without it. That is the best way to see why each part is there."],
        demo: "Nothing to demo. Trace one connection with your finger on the screen.",
      });
    case "vocab":
      return composeNotes({
        point: "These are the words you will hear all day, and nobody needs to memorize them",
        minutes,
        say: ["Read each word aloud and ask whether it makes sense.", ...(b.items || []).map((i) => `${i.term}: ${i.plain}.`)],
        example: sayOut,
        question: ["Do I need to remember these?", "No. Come back to this slide whenever a word is new."],
        demo: "Nothing to demo. Leave the slide up while people read.",
      });
    case "where":
      return composeNotes({
        point: "Do not describe screens from memory: the lab guide shows where to work",
        minutes,
        say: [b.sentence || "Your lab guide shows you exactly where to work.", b.harness || "", "Products change often, so the lab guide is always more current than any slide."].filter(Boolean),
        example: sayOut,
        question: ["Where do I find things?", "The lab guide shows you, step by step, with the current screens."],
        demo: "Nothing to demo. If people ask about a screen, point them to the lab guide.",
      });
    case "day":
      return composeNotes({
        point: "First the training with no clicking, then the hands-on lab",
        minutes,
        say: ["Here is how the day runs. First we go through the ideas, then you do the lab.", ...(b.rows || []).map((r) => `${r.label}: about ${r.training} minutes of training, then about ${r.handsOn ?? "?"} minutes hands-on.`), `In total: about ${b.totals?.training} minutes of training and about ${b.totals?.handsOn} minutes hands-on.`],
        example: "",
        question: ["Do we need a break after the training?", "Decide now, so the schedule works for everyone."],
        demo: "Nothing to demo. Check the schedule with the room.",
      });
    case "next":
      return composeNotes({
        point: "Wrap up the foundations, then move to the first topic",
        minutes,
        say: [`Here is what to remember. ${(b.takeaways || []).join(" ")}`, ...(b.next || []).map((n) => `${n.label}: ${n.title}${n.time ? `, ${n.time}` : ""}.`), "Questions before we move on?"],
        example: sayOut,
        question: ["What comes next?", "The first topic deck. It goes deeper on one idea at a time."],
        demo: "Nothing to demo. Take questions and write down anything people want to come back to.",
      });
    case "sources":
      return composeNotes({
        point: "These are the Microsoft Learn pages used, and Learn always wins if anything changes",
        minutes,
        say: [`Everything in this deck was checked against Microsoft Learn${b.checkedOn ? ` on ${b.checkedOn}` : ""}. If a page changes after today, the Learn page is right and this deck is not.`, "Re-check anything marked Preview before you teach it."],
        example: "",
        question: ["What if Learn changes after today?", "Learn wins. Check the page and update your own copy."],
        demo: "Nothing to demo. Use the time for questions.",
        extra: (links || []).map((l) => `SOURCE: ${l.title}, ${l.url}`),
      });
    default:
      return [`MOST IMPORTANT POINT: ${slide.title} (about ${minutesWord(minutes)}).`];
  }
}

// ───────────────────────────────────────────────────────────────────────────
// The complete deck
// ───────────────────────────────────────────────────────────────────────────

/** The pooled "key takeaways" slide of a complete deck: one line per part, and the hands-on lab as the next step. */
function pooledNext(plan, sections, minutes, hands) {
  const takeaways = sections
    .map((s) => s.deck?.takeaway && `${shortName(s.deck.short || s.name, 26, { tidy: true })}: ${s.deck.takeaway}`)
    .filter(Boolean)
    .slice(0, 6);
  const body = {
    takeawaysHeading: "Key takeaways",
    takeaways: takeaways.length ? takeaways : ["Learn the ideas and the words first, then do the hands-on lab."],
    nextHeading: "Next steps",
    next: [{ label: "Your hands-on lab", title: plan.labTitle, time: `about ${minutesWord(hands)}`, text: `${plan.topics.length} topic${plan.topics.length === 1 ? "" : "s"}, in the same order as this training.` }],
  };
  return {
    kind: "next",
    id: "next",
    title: "Key takeaways, and the hands-on lab",
    eyebrow: "KEY TAKEAWAYS AND NEXT STEPS",
    body,
    minutes,
    texts: body.takeaways,
    words: [],
  };
}

/** The pooled sources slides of a complete deck: every part's Learn pages, six to a slide, with one accuracy note. */
function pooledSources(links, checkedOn, perSlide = 6) {
  const chunks = [];
  for (let i = 0; i < links.length; i += perSlide) chunks.push(links.slice(i, i + perSlide));
  if (!chunks.length) chunks.push([]);
  return chunks.slice(0, 3).map((chunk, i, all) => ({
    kind: "sources",
    id: `sources${i + 1}`,
    title: all.length > 1 ? `Sources and accuracy notes (${i + 1} of ${all.length})` : "Sources and accuracy notes",
    eyebrow: "SOURCES",
    body: { links: chunk, checkedOn: longDate(checkedOn), callout: accuracyCallout(checkedOn) },
    texts: [],
    words: [],
    minutes: i === 0 ? 1 : 0,
  }));
}

function sourcesNotes(slide, checkedOn) {
  return topicNotes({ ...slide, minutes: slide.minutes || 0 }, { topic: { thin: false }, brief: null, scenario: { agentName: "", audience: "", problem: "" }, short: "", name: "", links: slide.body.links, checkedOn });
}

/**
 * One deck for the whole lab: a title, the running agenda, then for each product its foundations and for each topic
 * its training slides in the lab's teaching order, each section opened by a divider that shows where you are.
 * Terms and ideas are explained once: later sections point back instead of repeating.
 */
export function buildCompleteDeck(plan, { library = loadTrainingLibrary() } = {}) {
  if (plan.combined) return buildCombinedCompleteDeck(plan, { library });
  const defined = new Set();
  const introduced = new Map();
  const sections = [];
  for (const foundation of plan.foundations) {
    const deck = buildFoundationsDeck(plan, foundation, { library, defined, complete: true });
    sections.push({ type: "foundations", name: `Foundations: ${foundation.short}`, minutes: deck.minutes, deck, thin: deck.thin });
  }
  for (const topic of plan.topics) {
    const deck = buildTopicDeck(plan, topic, { library, defined, introduced, complete: true });
    sections.push({ type: "topic", name: `${topic.stepLabel}: ${topic.title}`, minutes: deck.minutes, deck, thin: deck.thin, unreviewed: deck.unreviewed });
  }

  const totalMinutes = sections.reduce((s, x) => s + x.minutes, 0);
  const slides = [];
  const hands = plan.handsOnMinutes;
  const checkedOn = latestDate(sections.map((s) => s.deck.checkedOn));

  slides.push({
    kind: "title",
    id: "title",
    title: `Training deck: ${coverName(plan.labTitle)}`,
    eyebrow: `COMPLETE TRAINING \u00b7 ${totalMinutes} MINUTES`,
    body: { subtitle: "For people who are new to this. No lab steps.", tags: [`${sections.length} parts`, ...sections.slice(0, 4).map((s) => shortName(s.deck.short || s.name, 20))].slice(0, 5), outcomes: [], series: footerName(plan.labTitle, 64) },
    texts: ["For people who are new to this. No lab steps."],
    minutes: 1,
    notes: composeNotes({
      point: `This is the training session that comes before the hands-on lab for ${plan.labTitle}`,
      minutes: 1,
      say: [`Welcome. Nobody needs any background. We go through the ideas in plain words, and then you do the lab.`, `The session has ${sections.length} parts and takes about ${minutesWord(totalMinutes)}. The hands-on lab is about ${minutesWord(hands)} after that.`, "There is nothing to click today."],
      example: `Picture the team in this lab. ${plan.scenario.problem}`,
      question: ["Do I need any background?", "No. Every idea is explained the first time it comes up."],
      demo: "Nothing to demo. Show the cover and agree on breaks.",
    }),
    words: [],
  });

  const agendaRows = sections.map((s, i) => ({ n: i + 1, label: s.name, minutes: s.minutes, flag: s.unreviewed ? "unreviewed" : "" }));
  const agendaChunks = [];
  for (let i = 0; i < agendaRows.length; i += 12) agendaChunks.push(agendaRows.slice(i, i + 12));
  agendaChunks.forEach((chunk, i) => {
    slides.push({
      kind: "agenda",
      id: `agenda${i + 1}`,
      title: `Agenda: ${totalMinutes} minutes in ${sections.length} parts${agendaChunks.length > 1 ? ` (${i + 1} of ${agendaChunks.length})` : ""}`,
      eyebrow: "AGENDA",
      body: { rows: chunk, totalMinutes, handsOnMinutes: hands, showTotal: i === 0 },
      minutes: 0,
      notes: composeNotes({
        point: `Here is the plan: ${sections.length} parts, about ${minutesWord(totalMinutes)} in total`,
        minutes: 1,
        say: [`We start with the foundations, then take the topics in the same order as the lab. ${agendaRows.map((r) => `${r.label}: ${minutesWord(r.minutes)}`).join(". ")}.`, "Take a short break about halfway through if the total is longer than an hour."],
        example: "",
        question: ["Is there a topic I should hear most about?", "Say so now, and we will make sure to cover it."],
        demo: "Nothing to demo. Point at the minutes so people know when each part ends.",
      }),
      words: [],
      texts: [],
    });
  });

  sections.forEach((section, i) => {
    slides.push({
      kind: "divider",
      id: `divider${i + 1}`,
      title: dividerTitle(i + 1, sections.length, section),
      eyebrow: "WHERE WE ARE",
      body: { rows: agendaRows, current: i, minutes: section.minutes, totalMinutes },
      minutes: 0,
      notes: composeNotes({
        point: `We are at part ${i + 1} of ${sections.length}: ${section.name}`,
        minutes: 0,
        say: [`This part takes about ${minutesWord(section.minutes)}.`, "The highlighted row is where we are. The rows above are done, and the rows below are still to come."],
        example: "",
        question: ["How much longer is this?", `About ${minutesWord(section.minutes)} for this part, and ${minutesWord(Math.max(0, totalMinutes - agendaRows.slice(0, i + 1).reduce((s, r) => s + r.minutes, 0)))} after it.`],
        demo: "Nothing to demo. Keep it under a minute.",
        extra: section.deck.thin ? ["REVIEW FIRST: This part is short because Microsoft Learn does not give much to teach from. Read the Learn page before you present it."] : [],
      }),
      words: [],
      texts: [],
    });
    for (const slide of section.deck.slides) slides.push({ ...slide, section: i + 1 });
  });

  const linkList = [];
  for (const section of sections) for (const link of section.deck.links || []) if (!linkList.some((l) => urlKey(l.url) === urlKey(link.url))) linkList.push(link);
  slides.push(pooledNext(plan, sections, 1, hands));
  slides.push(...pooledSources(linkList.slice(0, POOLED_LINKS), checkedOn));
  for (const slide of slides) {
    if (slide.kind === "next") slide.notes = topicNotes(slide, { topic: { thin: false }, brief: null, scenario: plan.scenario, short: plan.labTitle, name: plan.labTitle, labTime: `about ${minutesWord(hands)}`, links: [] });
    if (slide.kind === "sources") slide.notes = sourcesNotes(slide, checkedOn);
  }
  stampEyebrows(slides.filter((s) => s.kind === "next" || s.kind === "sources"));
  uniqueTitles(slides, plan);

  return {
    kind: "complete",
    title: `Training deck: ${plan.labTitle}`,
    minutes: totalMinutes,
    sections: sections.map((s, i) => ({ n: i + 1, name: s.name, minutes: s.minutes, type: s.type, thin: Boolean(s.thin), unreviewed: Boolean(s.unreviewed) })),
    slides,
    termsDefined: [...defined],
    paletteId: themePaletteId(plan.deckTheme, pickDeckPalette(plan.labId || plan.labTitle)),
    footerContext: `Complete training \u00b7 ${footerName(plan.labTitle)} \u00b7 Examples are fictional`,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// The complete deck of a lab that covers two harnesses
// ───────────────────────────────────────────────────────────────────────────

/** Slides every topic deck carries that a combined deck says once, at the end, for all of them. */
const POOLED_KINDS = new Set(["quiz", "terms", "next", "sources", "vocab"]);
const POOLED_QUESTIONS = 8;
const POOLED_TERM_SLIDES = 4;
const POOLED_LINKS = 12;
const WRAP_UP_NAME = "Check, key terms, and next steps";
const FRAME_KINDS = new Set(["title", "agenda", "divider"]);

/** Take items from each list in turn, so every list is represented before any gets a second item. */
function roundRobin(lists, limit) {
  const out = [];
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i += 1) {
    for (const list of lists) if (i < list.length && out.length < limit) out.push(list[i]);
  }
  return out;
}

/** Slides a combined deck says once for every topic; their minutes are fixed, and the rest of the time goes to the topic slides. */
const POOLED_SLIDE_KINDS = new Set(["quiz", "terms", "sources", "next"]);

/**
 * Make the minutes of `slides` add up to `target` exactly. The topic slides take the difference one minute at a time:
 * extra time goes to the slide that has the least time for its weight, and removed time comes from the one with the most.
 */
function fitMinutes(slides, target) {
  let diff = target - slides.reduce((sum, s) => sum + (s.minutes || 0), 0);
  const adjustable = slides.filter((s) => !FRAME_KINDS.has(s.kind) && !POOLED_SLIDE_KINDS.has(s.kind) && (WEIGHTS[s.kind] ?? 1) > 0);
  const weightOf = (s) => WEIGHTS[s.kind] ?? 1;
  for (let guard = 0; diff !== 0 && adjustable.length && guard < 5000; guard += 1) {
    if (diff > 0) {
      const next = adjustable.reduce((best, s) => ((s.minutes + 1) / weightOf(s) < (best.minutes + 1) / weightOf(best) ? s : best), adjustable[0]);
      next.minutes += 1;
      diff -= 1;
    } else {
      const candidates = adjustable.filter((s) => s.minutes > 1);
      if (!candidates.length) break;
      const next = candidates.reduce((best, s) => (s.minutes / weightOf(s) > best.minutes / weightOf(best) ? s : best), candidates[0]);
      next.minutes -= 1;
      diff += 1;
    }
  }
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The small tag a slide of a combined deck carries: the harness its part is about, or that it works in both. The pooled wrap-up has none. */
function partTagFor(section) {
  if (section.harness) return { harness: section.harness, text: harnessShortName(section.harness) };
  if (section.partId === "wrap-up") return null;
  return { harness: null, text: "Both harnesses" };
}

const seriesTitle = (base, index, count) => (count > 1 ? `${base} (${index + 1} of ${count})` : base);

/**
 * A complete deck holds many topics, and two topics can share a name (the same idea in two products). The later slide's
 * title then carries its step label, so no two slides in the deck share a title.
 */
function uniqueTitles(slides, plan) {
  const seen = new Set();
  for (const slide of slides) {
    let key = normalizeKey(slide.title);
    if (seen.has(key)) {
      const topic = plan.topics.find((t) => t.order === slide.topicOrder);
      slide.title = `${slide.title} (${topic?.stepLabel || `slide ${seen.size + 1}`})`;
      key = normalizeKey(slide.title);
    }
    seen.add(key);
  }
}

/** The title of a section divider: the part number and the part's name, with a shorter name when the full one would not fit. */
function dividerTitle(n, count, section) {
  const head = `Part ${n} of ${count}: `;
  const short = section.deck?.short || section.name;
  return fitTitle([`${head}${section.name}`, `${head}${short}`, `${head}${shortName(short, 40, { tidy: true })}`], 60);
}

/**
 * One deck for a lab that covers two harnesses. Sections, in order: the shared foundations (the product foundations and
 * every topic that is the same in both harnesses), the first harness, the second harness, and, only when a shared topic
 * builds on a harness-specific one, a shared wrap-up. Each idea is taught once: where both harnesses have their own
 * version, the second one opens with a "Same idea, different place" slide and says only what differs. The knowledge
 * check, the key terms, the Learn links, and the next steps are each one set at the end, built from every topic.
 * The minutes equal the plan's training minutes and the sum of the slides; the opening, agenda, and dividers
 * take no time of their own.
 */
export function buildCombinedCompleteDeck(plan, { library = loadTrainingLibrary() } = {}) {
  const defined = new Set();
  const introduced = new Map();
  const pooled = { questions: [], links: [], takeaways: [] };
  const seenQuestions = new Set();

  // Take a topic or foundations deck apart: its own slides stay, the slides every deck repeats go into the pool.
  const absorb = (deck) => {
    const kept = [];
    for (const slide of deck.slides) {
      if (!POOLED_KINDS.has(slide.kind)) {
        kept.push({ ...slide });
        continue;
      }
      if (slide.kind === "quiz") {
        const fresh = (slide.quiz || []).filter((q) => !seenQuestions.has(normalizeKey(q.q)));
        fresh.forEach((q) => seenQuestions.add(normalizeKey(q.q)));
        if (fresh.length) pooled.questions.push(fresh);
      }
    }
    for (const link of deck.links || []) if (!pooled.links.some((l) => urlKey(l.url) === urlKey(link.url))) pooled.links.push(link);
    if (deck.takeaway) pooled.takeaways.push({ short: deck.short || deck.title, takeaway: deck.takeaway });
    return kept;
  };

  const foundationSlides = [];
  const vocabIds = [];
  let foundationsThin = false;
  for (const foundation of plan.foundations) {
    const deck = buildFoundationsDeck(plan, foundation, { library, defined, complete: true });
    foundationSlides.push(...absorb(deck));
    if (deck.thin) foundationsThin = true;
    // The shared vocabulary moves into the one key-terms set at the end. A word with no strip yet gets its strip where a
    // topic first uses it, so nobody meets an unexplained word.
    const stripped = new Set(deck.slides.flatMap((s) => s.words || []));
    for (const slide of deck.slides) {
      if (slide.kind !== "vocab") continue;
      for (const id of slide.vocabIds || []) {
        vocabIds.push(id);
        if (!stripped.has(id)) defined.delete(id);
      }
    }
  }

  const shownNeeds = new Set();
  const compared = new Set();
  const topicByOrder = new Map(plan.topics.map((t) => [t.order, t]));
  const sections = [];
  const hasSharedPart = plan.combined.parts.some((p) => p.id === SHARED_PART);
  if (!hasSharedPart && foundationSlides.length) {
    sections.push({ type: "shared", partId: SHARED_PART, name: partLabel(SHARED_PART), harness: null, topicOrders: [], slides: foundationSlides, thin: foundationsThin, unreviewed: false });
  }
  const checkedDates = [];
  for (const part of plan.combined.parts) {
    const slides = part.id === SHARED_PART ? [...foundationSlides] : [];
    let unreviewed = false;
    let thin = part.id === SHARED_PART && foundationsThin;
    for (const order of part.topicOrders) {
      const topic = topicByOrder.get(order);
      const deck = buildTopicDeck(plan, topic, { library, defined, introduced, complete: true, combined: true, shownNeeds, compared });
      slides.push(...absorb(deck));
      checkedDates.push(deck.checkedOn);
      if (deck.thin) thin = true;
      if (deck.unreviewed) unreviewed = true;
    }
    const type = part.id === SHARED_PART ? "shared" : part.id === SHARED_LATE_PART ? "wrap" : "harness";
    sections.push({ type, partId: part.id, name: part.label, harness: part.harness, topicOrders: part.topicOrders, slides, thin, unreviewed });
  }

  // The licensing line is about the product, not the topic: it is said once, on the first "what to check" slide.
  let licensingShown = false;
  for (const section of sections) {
    for (const slide of section.slides) {
      if (slide.kind !== "know") continue;
      const items = slide.body.items.filter((item) => {
        if (item.label !== "Licensing") return true;
        if (licensingShown) return false;
        licensingShown = true;
        return true;
      });
      slide.body = { ...slide.body, items };
      slide.texts = items.flatMap((k) => [k.label, k.text]);
    }
  }

  // Topics that share every fact on their "what to check" slide (for example, topics that only Microsoft Learn describes)
  // share one slide: the first keeps it and its notes name the others.
  const knowSeen = new Map();
  for (const section of sections) {
    section.slides = section.slides.filter((slide) => {
      if (slide.kind !== "know") return true;
      const key = normalizeKey(slide.body.items.map((item) => `${item.label}|${item.text}`).join("||"));
      const first = knowSeen.get(key);
      if (!first) {
        knowSeen.set(key, slide);
        return true;
      }
      first.notes = [...first.notes, `THE SAME FACTS APPLY TO: ${slide.title.replace(/^What to check before you try /, "")}.`];
      return false;
    });
  }

  // ── One knowledge check, one set of key terms, one set of Learn links, and the next steps, all from every topic ──
  const picked = roundRobin(pooled.questions, POOLED_QUESTIONS);
  const quizChunks = chunk(picked, 4);
  const quizSlides = quizChunks.map((questions, i) => ({
    kind: "quiz",
    id: `quiz${i + 1}`,
    title: seriesTitle("Check your understanding", i, quizChunks.length),
    eyebrow: "CHECK YOUR UNDERSTANDING",
    body: { questions: questions.map((q) => ({ q: q.q, options: q.options })) },
    quiz: questions,
    words: [],
    texts: questions.flatMap((q) => [q.q, ...q.options]),
    notes: [
      "MOST IMPORTANT POINT: These questions are for the room, and they cover both harnesses (about 3 minutes).",
      "SAY: Read each question aloud, give people a moment, and then share the answer below. There are no grades.",
      ...questions.map((q, n) => `ANSWER ${n + 1}: ${["A", "B", "C", "D"][q.answer]}, ${endWithPeriod(plainText(q.options[q.answer]).replace(/[.]+$/, ""))} ${plainText(q.why)}`),
      "LIKELY QUESTION: Which question was the hardest?",
      "ANSWER: Ask the room. Was it about one harness, or about the difference between them? Say the idea again in simpler words, and note it for the lab.",
    ],
  }));

  const termIds = [...new Set([...vocabIds, ...defined])].filter((id) => library.terms[id]);
  const termChunks = chunk(termIds, 6).slice(0, POOLED_TERM_SLIDES);
  const termSlides = termChunks.map((ids, i) => ({
    kind: "terms",
    id: `terms${i + 1}`,
    title: seriesTitle("Key terms from the whole session", i, termChunks.length),
    eyebrow: "KEY TERMS",
    body: { items: ids.map((id) => ({ term: library.terms[id].term, plain: library.terms[id].plain })) },
    words: [],
    texts: [],
    notes: composeNotes({
      point: "These are the words from the whole session in one place, and nobody needs to memorize them",
      minutes: 2,
      say: ["Read each word aloud and ask whether it makes sense.", ...ids.map((id) => `${library.terms[id].term}: ${library.terms[id].plain}.`)],
      example: "",
      question: ["Which word was new to people today?", "Ask the room. The words people name are the ones to say again in the lab."],
      demo: "Nothing to demo. Leave the slide up while people read.",
    }),
  }));

  const checkedOn = latestDate(checkedDates);
  const linkChunks = pooledSources(pooled.links.slice(0, POOLED_LINKS), checkedOn);
  for (const slide of linkChunks) slide.notes = sourcesNotes(slide, checkedOn);

  const hands = plan.handsOnMinutes;
  const nextSlide = pooledNext(plan, [], 1, hands);
  nextSlide.body.takeaways = roundRobin([pooled.takeaways.map((t) => `${shortName(t.short, 26, { tidy: true })}: ${t.takeaway}`)], 6);
  if (!nextSlide.body.takeaways.length) nextSlide.body.takeaways = ["Learn the ideas and the words first, then do the hands-on lab."];
  nextSlide.texts = nextSlide.body.takeaways;
  nextSlide.body.next = [{ label: "Your hands-on lab", title: plan.labTitle, time: `about ${minutesWord(hands)}`, text: `It follows the same parts, in the same order: ${plan.combined.parts.map((p) => p.label).join("; ")}.` }];
  nextSlide.notes = topicNotes(nextSlide, { topic: { thin: false }, brief: null, scenario: plan.scenario, short: plan.labTitle, name: plan.labTitle, labTime: `about ${minutesWord(hands)}`, links: [] });

  // Each pooled slide takes a fixed, short time (3 minutes for questions, 2 for terms, 1 for the rest); the time every deck
  // would have spent on them goes back to the topic slides when the minutes are fitted below.
  const pooledSlides = [...quizSlides, ...termSlides, nextSlide, ...linkChunks];
  pooledSlides.forEach((slide) => {
    slide.minutes = slide.kind === "quiz" ? 3 : slide.kind === "terms" ? 2 : slide.id === "sources1" || slide.kind === "next" ? 1 : 0;
  });
  if (pooledSlides.length) {
    sections.push({ type: "wrap", partId: "wrap-up", name: WRAP_UP_NAME, harness: null, topicOrders: [], slides: pooledSlides, thin: false, unreviewed: false });
  }

  const content = sections.flatMap((s) => s.slides);
  fitMinutes(content, plan.totalMinutes);
  for (const section of sections) section.minutes = section.slides.reduce((sum, s) => sum + (s.minutes || 0), 0);
  const totalMinutes = sections.reduce((sum, s) => sum + s.minutes, 0);
  stampEyebrows(content);

  // ── The frame: title, agenda, a divider for each section ──
  const harnessNames = plan.combined.order.map((id) => harnessShortName(id));
  const titleSlide = {
    kind: "title",
    id: "title",
    title: `Training deck: ${coverName(plan.labTitle)}`,
    eyebrow: `COMPLETE TRAINING \u00b7 ${totalMinutes} MINUTES`,
    body: { subtitle: `${harnessNames.join(" and ")} in one session. No lab steps.`, tags: [`${sections.length} parts`], harnessIds: plan.combined.order, outcomes: [], series: footerName(plan.labTitle, 64) },
    texts: [`${harnessNames.join(" and ")} in one session. No lab steps.`],
    minutes: 0,
    notes: composeNotes({
      point: `This is the training session that comes before the hands-on lab for ${plan.labTitle}, and it covers two harnesses`,
      minutes: 1,
      say: [`Welcome. Nobody needs any background. It covers two harnesses, ${harnessNames.join(" and ")}, one after the other.`, "What is the same in both is taught once, up front. Then each harness has its own part, and only what differs is covered there.", `The session takes about ${minutesWord(totalMinutes)}, and the hands-on lab is about ${minutesWord(hands)} after that.`],
      example: `Picture the team in this lab. ${plan.scenario.problem}`,
      question: ["Do I need to know both harnesses already?", "No. Each idea is explained the first time it comes up."],
      demo: "Nothing to demo. Show the cover and agree on breaks.",
    }),
    words: [],
  };

  const agendaRows = sections.map((s, i) => ({ n: i + 1, label: s.name, minutes: s.minutes, flag: s.unreviewed ? "unreviewed" : "", harness: s.harness || null }));
  const agendaSlide = {
    kind: "agenda",
    id: "agenda1",
    title: `Agenda: ${totalMinutes} minutes across both harnesses`,
    eyebrow: "AGENDA",
    body: { rows: agendaRows, totalMinutes, handsOnMinutes: hands, showTotal: true },
    minutes: 0,
    notes: composeNotes({
      point: `Here is the plan: ${sections.length} parts, about ${minutesWord(totalMinutes)} in total`,
      minutes: 1,
      say: [`${agendaRows.map((r) => `${r.label}: ${minutesWord(r.minutes)}`).join(". ")}.`, "Take a short break between the two harness parts if the total is longer than an hour."],
      example: "",
      question: ["Is there a topic I should hear most about?", "Say so now, and we will make sure to cover it."],
      demo: "Nothing to demo. Point at the minutes so people know when each part ends.",
    }),
    words: [],
    texts: [],
  };

  const dividerNotes = (section, i) => {
    const titles = section.topicOrders.map((o) => topicByOrder.get(o)?.title).filter(Boolean);
    const what =
      section.type === "shared"
        ? "These topics work the same in either harness, so we teach them once, here."
        : section.type === "wrap"
          ? section.partId === "wrap-up"
            ? "Now we check what we learned, collect the words, and look at where to read more."
            : "These topics are the same in either harness, but they build on something from a harness part above, so they come after both."
          : `This part covers only what applies to the ${harnessTitle(section.harness)}. Ideas that are the same in both harnesses are already covered, so you will not hear them again. Where both have their own version, a Same idea, different place slide shows them side by side.`;
    return composeNotes({
      point: `We are at part ${i + 1} of ${sections.length}: ${section.name}`,
      minutes: 0,
      say: [`This part takes about ${minutesWord(section.minutes)}.`, what, ...(titles.length ? [`In this part: ${titles.join("; ")}.`] : [])],
      example: "",
      question: ["How much longer is this part?", `About ${minutesWord(section.minutes)}.`],
      demo: "Nothing to demo. Keep it under a minute.",
      extra: section.thin ? ["REVIEW FIRST: Some of this part is short because Microsoft Learn does not give much to teach from. Read the Learn page before you present it."] : [],
    });
  };

  const slides = [titleSlide, agendaSlide];
  sections.forEach((section, i) => {
    slides.push({
      kind: "divider",
      id: `divider${i + 1}`,
      title: dividerTitle(i + 1, sections.length, section),
      eyebrow: "WHERE WE ARE",
      body: { rows: agendaRows, current: i, minutes: section.minutes, totalMinutes },
      minutes: 0,
      notes: dividerNotes(section, i),
      words: [],
      texts: [],
    });
    for (const slide of section.slides) slides.push({ ...slide, section: i + 1, partTag: slide.partTag || partTagFor(section) });
  });
  uniqueTitles(slides, plan);

  return {
    kind: "complete",
    combined: true,
    title: `Training deck: ${plan.labTitle}`,
    minutes: totalMinutes,
    sections: sections.map((s, i) => ({ n: i + 1, name: s.name, minutes: s.minutes, type: s.type, part: s.partId, harness: s.harness, thin: Boolean(s.thin), unreviewed: Boolean(s.unreviewed), topicOrders: s.topicOrders })),
    slides,
    termsDefined: [...defined],
    paletteId: themePaletteId(plan.deckTheme, pickDeckPalette(plan.labId || plan.labTitle)),
    footerContext: `Complete training \u00b7 ${footerName(plan.labTitle)} \u00b7 Examples are fictional`,
  };
}

function normalizeKey(text) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Every piece of text a presenter would read or show in a deck: titles, body texts, strips, and notes. */
export function deckTexts(deck) {
  const out = [];
  for (const slide of deck.slides) {
    out.push(slide.title, ...(slide.texts || []), ...(slide.notes || []));
  }
  return out.filter(Boolean);
}
