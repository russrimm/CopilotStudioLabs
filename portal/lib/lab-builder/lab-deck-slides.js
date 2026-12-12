/**
 * The per-topic lab deck, in the order the owner's reference decks follow: a dark cover, why it matters with the outcomes and
 * the minutes, an agenda, concept slides that each take the layout their content calls for (striped term cards, Learn
 * quotes, a comparison table, do and avoid), the hands-on walkthrough (numbered steps beside a large framed screenshot),
 * a copy-ready prompt, check your work with a symptom and fix table, pitfalls, a knowledge check, key takeaways with the
 * next topic, and sources with an accuracy note.
 *
 * Planning comes first and is pure data (which slides, their takeaway titles, their weight in the minutes); drawing follows.
 * A slide is only planned when the lab has the text for it, so nothing is padded. Every sentence on a slide or in the notes
 * is the lab's own; the helpers in lab-deck-content.js shape it (whole sentences, never an ellipsis, never raw markdown).
 */

import * as B from "./pptx-builder.js";
import { resolveTopicTrainingDigest } from "./topic-training.js";
import { productName } from "./products.js";
import { fitHeading, fitSingleLine, linesHeightEmu, measureWidthPt, paragraphsHeightEmu, wrapText } from "./pptx-text-fit.js";
import {
  allocateMinutes, claimOf, composeNotes, isWeakLine, leadSentences, minutesText, parseMinutes, parseTroubleItem, plainOf,
  sentencesOf, slideMarkdown, stepLead, uniqueTitle, wordCount,
} from "./lab-deck-content.js";
import { BODY_BOTTOM, CONTENT_W, GAP, MARGIN, balancedColumns, callout, calloutNeed, cardNeed, codePanel, codePanelHeight, columns, coverMotif, isPanorama, labStyle, lead, numberCircle, para, pill, stackFits, stackedCards, stripeCards } from "./lab-deck-kit.js";

const lettered = (i) => String.fromCharCode(97 + i);
const dedupe = (list) => {
  const seen = new Set();
  return list.filter((t) => {
    const key = plainOf(t).toLowerCase().slice(0, 60);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const tidy = (list) => dedupe((list || []).map((t) => slideMarkdown(t)).filter((t) => !isWeakLine(t)));
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const lower1 = (s) => (s && !/^[A-Z]{2,}/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const endSentence = (s) => (/[.!?]$/.test(plainOf(s)) ? s : `${s}.`);

// ── Planning ──────────────────────────────────────────────────────────────────

/** Everything a topic's slides need, read once from the parsed lab text and the training digest. */
function gather(deck, parsed, hints, options) {
  const training = resolveTopicTrainingDigest(parsed, hints);
  const meta = parsed.meta;
  const style = labStyle(deck);
  const stepBadge = meta.stepLabel || "Lab topic";
  const steps = parsed.steps;
  const images = parsed.images.map((img) => ({ ...img, media: deck.resolveTopicImage(img.src) })).filter((img) => img.media);
  const why = slideMarkdown(parsed.whyItMatters || training.whyItMatters || training.capabilitySummary || "");
  const doing = slideMarkdown(parsed.whatYouAreDoingLead || parsed.whatYouAreDoing.find((l) => !/^\*?Level\b/i.test(l)) || training.capabilitySummary || "");
  const troubleParsed = (parsed.troubleItems.length ? parsed.troubleItems : training.troubleshootingItems.filter((t) => !/^\*\*Configuration guardrail/i.test(t))).map(parseTroubleItem);
  const checks = tidy((parsed.checkYourWork.length ? parsed.checkYourWork : training.checkItems).map((c) => c.text)).filter((t) => !/^\[/.test(t));
  const concepts = tidy([...parsed.concepts, ...training.coreConcepts]).slice(0, 4);
  const practices = tidy(training.bestPractices).filter((t) => !/^Scope .* clearly to the business domain/i.test(plainOf(t)) && !/^Verify every configuration change in the interactive test pane/i.test(plainOf(t))).slice(0, 4);
  const avoid = tidy([...troubleParsed.filter((t) => t.kind === "warn").map((t) => t.body), ...training.guardrails]).slice(0, 4);
  const docs = [];
  if (parsed.fromTheDocs) docs.push({ title: parsed.fromTheDocsLink?.title || "Microsoft Learn", text: slideMarkdown(parsed.fromTheDocs), url: parsed.fromTheDocsLink?.url || "" });
  for (const t of training.learnTakeaways || []) {
    const text = leadSentences(slideMarkdown(t.summary || ""), 260);
    if (!text || isWeakLine(text) || docs.some((d) => plainOf(d.text).slice(0, 40) === plainOf(text).slice(0, 40))) continue;
    docs.push({ title: plainOf(t.title || "Microsoft Learn"), text, url: t.url || "" });
  }
  const minutes = parseMinutes(meta.estimatedTime, steps.length);
  const modules = Array.isArray(hints.manifest?.modules) ? hints.manifest.modules : [];
  const current = modules.find((m) => m.stepLabel && m.stepLabel === meta.stepLabel);
  const next = current ? modules.filter((m) => Number(m.order) > Number(current.order) && m.role !== "prerequisite").sort((a, b) => a.order - b.order)[0] : null;
  const productLabel = productName(hints.manifest?.product) && hints.manifest?.product ? productName(hints.manifest.product) : (training.productLabel || meta.products || "");
  return {
    deck, parsed, training, meta, style, stepBadge, steps, images, why, doing, troubleParsed, checks, concepts, practices, avoid, docs, minutes,
    next: next ? { title: next.name, stepLabel: next.stepLabel, minutes: next.minutes } : null,
    productLabel: /^[a-z0-9-]+$/.test(productLabel) ? productName(productLabel) || productLabel : productLabel,
    mode: options.mode || "topic",
    footerContext: `${meta.labTitle}${meta.stepLabel ? ` • ${meta.stepLabel}` : ""} — ${meta.topicTitle}`,
    footerShort: `${meta.stepLabel ? `${meta.stepLabel} — ` : ""}${meta.topicTitle}`,
  };
}

/** The steps of the walkthrough in slide-sized groups, each with the figure that shows its result. */
function planWalkthrough(g) {
  const { steps, images } = g;
  if (!steps.length) return [];
  const anchors = images.map((img, k) => (images.every((i) => i.afterStep === 0 || i.afterStep >= steps.length) ? Math.max(1, Math.ceil(((k + 1) * steps.length) / images.length)) : Math.min(Math.max(img.afterStep, 1), steps.length)));
  const byAnchor = new Map();
  images.forEach((img, k) => byAnchor.set(anchors[k], [...(byAnchor.get(anchors[k]) || []), img]));
  const cuts = [...byAnchor.keys()].sort((a, b) => a - b);
  if (!cuts.length || cuts[cuts.length - 1] < steps.length) cuts.push(steps.length);
  const segments = [];
  let from = 0;
  for (const cut of cuts) {
    if (cut > from) segments.push({ steps: steps.slice(from, cut), pictures: byAnchor.get(cut) || [] });
    from = cut;
  }
  const out = [];
  const fn = (s) => stepParagraphs(g, s, 15);
  const heightEmu = 5000000 - 330000 - (g.parsed.sharepointSite ? 450000 : 0);
  const wide = { widthEmu: CONTENT_W - 455000, heightEmu, comfortPt: 18, maxPerChunk: 6 };
  const narrow = { widthEmu: 4500000 - 455000, heightEmu, comfortPt: 14, maxPerChunk: 5 };
  for (const seg of segments) {
    if (!seg.pictures.length) {
      for (const chunk of B.packByFit(seg.steps, fn, wide)) out.push({ steps: chunk, picture: null, extraPictures: [] });
      continue;
    }
    // The last group of steps sits beside the figure that shows its result; the steps before it use the full width, so no slide is left half empty.
    const beside = B.packByFit(seg.steps, fn, narrow);
    const tail = beside[beside.length - 1];
    const head = seg.steps.slice(0, seg.steps.length - tail.length);
    if (head.length) for (const chunk of B.packByFit(head, fn, wide)) out.push({ steps: chunk, picture: null, extraPictures: [] });
    out.push({ steps: tail, picture: seg.pictures[0], extraPictures: seg.pictures.slice(1) });
  }
  return out;
}

function stepParagraphs(g, step, pt) {
  const style = g.style;
  const subs = step.subSteps || [];
  const out = [{ prefix: `${step.number}. `, prefixColorHex: style.primary, markdown: slideMarkdown(step.text), sizePt: pt, colorHex: B.COLORS.body, spaceAfterPt: subs.length || step.note ? 3 : 9 }];
  subs.forEach((sub, i) => out.push({ prefix: `${lettered(i)}. `, prefixColorHex: style.primary, markdown: slideMarkdown(sub), sizePt: pt - 1, minPt: 12, colorHex: B.COLORS.body, marginLeftEmu: 300000, spaceAfterPt: i === subs.length - 1 && !step.note ? 9 : 2 }));
  if (step.note) out.push({ markdown: slideMarkdown(step.note), italic: true, sizePt: pt - 1, minPt: 12, colorHex: B.COLORS.muted, marginLeftEmu: 480000, hangEmu: 0, spaceAfterPt: 9 });
  return out;
}

/** The comparison table of "how this differs on the other harness" as rows, from the lab's own labeled lines. */
function comparisonRows(g) {
  const diff = g.parsed.harnessDiff;
  if (!diff?.items?.length) return null;
  const find = (re) => diff.items.find((it) => re.test(it.label));
  const thisLab = find(/^In this lab \(/i);
  const other = find(/^On the .+ harness$/i);
  if (!thisLab || !other) return null;
  const nameOf = (item, re) => (item.label.match(re) || [, ""])[1].trim();
  const thisName = nameOf(thisLab, /\(([^)]+?)\s+harness\)/i) || "This lab";
  const otherName = nameOf(other, /^On the (.+?) harness$/i) || "Other harness";
  const fields = (text) => {
    const map = new Map();
    const parts = slideMarkdown(text).split(/\b(Agent|Where|Terminology|Limits)\s*:\s*/);
    if (parts.length === 1) map.set("What it is", parts[0].trim());
    for (let i = 1; i < parts.length; i += 2) map.set(parts[i] === "Agent" ? "What it is" : parts[i], (parts[i + 1] || "").trim());
    return map;
  };
  const a = fields(thisLab.text);
  const b = fields(other.text);
  const rows = [];
  const goal = find(/^Same goal/i);
  if (goal?.text) rows.push(["Same goal", slideMarkdown(goal.text), slideMarkdown(goal.text)]);
  for (const key of new Set([...a.keys(), ...b.keys()])) rows.push([key, a.get(key) || "—", b.get(key) || "—"]);
  const avail = diff.items.filter((it) => /^Availability on/i.test(it.label));
  const availOf = (name) => avail.find((it) => it.label.toLowerCase().includes(name.toLowerCase()))?.text || "";
  if (avail.length) rows.push(["Availability", slideMarkdown(availOf(thisName)) || "—", slideMarkdown(availOf(otherName)) || "—"]);
  const limits = diff.items.filter((it) => /^Limits and gaps/i.test(it.label)).flatMap((it) => it.bullets);
  return { headers: ["", `In this lab (${thisName})`, `On the ${otherName} harness`], rows, limits: tidy(limits), thisName, otherName };
}

/** The slides of one topic, in order, as plain data. */
function planSlides(g) {
  const { deck, parsed, training, meta, style } = g;
  const seen = (deck.labTitles ||= new Set());
  const title = (t, tail) => uniqueTitle(t, seen, tail);
  const topic = meta.topicTitle;
  const entries = [];
  const add = (e) => entries.push({ weight: 1.5, ...e });

  if (g.why) add({ id: "why", kind: "why", section: "Why it matters", badge: training.availabilityBadge || "Overview", title: title(claimOf(g.why, { maxWords: 11, maxChars: 66 }), `why ${topic} matters`), weight: 1.5 });
  entries.push({ id: "agenda", kind: "agenda", section: "Agenda", badge: "Plan", title: title(`Agenda: the plan for ${topic}`.length > 62 ? "Agenda: the plan for this topic" : `Agenda: the plan for ${topic}`), weight: 0.5 });

  // Concept slides, each in the layout its content calls for.
  const terms = g.concepts;
  const termsPlanned = terms.length >= 2;
  const noteDoc = termsPlanned && terms.length <= 3 && g.docs.length >= 1 ? g.docs[0] : null;
  const docsLeft = noteDoc ? g.docs.slice(1) : g.docs;
  if (termsPlanned) add({ id: "terms", kind: "terms", section: "How it works", badge: training.availabilityBadge || "Concepts", title: title(claimOf(terms[0], { maxWords: 10, maxChars: 62 }), "how it works"), data: { terms, docNote: noteDoc }, weight: 2 });
  if (docsLeft.length >= 2 || (docsLeft.length === 1 && !termsPlanned)) add({ id: "docs", kind: "docs", section: "From Microsoft Learn", badge: "Microsoft Learn", title: title(claimOf(docsLeft[0].text, { maxWords: 11, maxChars: 66 }), "from the documentation"), data: { docs: docsLeft.slice(0, 3) } });
  const cmp = comparisonRows(g);
  if (cmp) add({ id: "compare", kind: "compare", section: "Compare", badge: `${cmp.otherName}`, title: title(`${cmp.thisName} compared with the ${cmp.otherName} harness`.slice(0, 120), "compared"), data: { cmp } });
  else if (training.surfaceComparisons?.rows?.length >= 2) {
    const rows = training.surfaceComparisons.rows.slice(0, 5).map((r) => r.map((c) => slideMarkdown(c)));
    add({ id: "compare", kind: "compare", section: "Compare", badge: "Across harnesses", title: title(`${claimOf(training.surfaceComparisons.conceptTitle || topic, { maxWords: 7, maxChars: 40 })} across Microsoft AI surfaces`, "surfaces"), data: { cmp: { headers: ["Surface", "Terminology and support", "How it works and key limits"], rows, limits: [], colRatios: [0.2, 0.28, 0.52] } } });
  }
  const sameStart = (a, b) => plainOf(a).toLowerCase().slice(0, 50) === plainOf(b).toLowerCase().slice(0, 50);
  const practices = g.practices.filter((p) => !terms.some((t) => sameStart(t, p)));
  const doAvoidPlanned = practices.length >= 1 && g.avoid.length >= 1 && practices.length + g.avoid.length >= 4;
  if (doAvoidPlanned) add({ id: "doavoid", kind: "doavoid", section: "Best practices", badge: "Do and avoid", title: title(claimOf(practices[0], { maxWords: 10, maxChars: 62 }), "best practice"), data: { practices, avoid: g.avoid } });
  for (const [i, tbl] of parsed.tables.entries()) {
    add({ id: `table${i}`, kind: "table", section: "Reference", badge: "Reference", title: title(claimOf(tbl.title, { maxWords: 9, maxChars: 56 }), "reference values"), data: { tbl } });
  }

  // The hands-on walkthrough.
  const walk = planWalkthrough(g);
  walk.forEach((w, i) => {
    const a = w.steps[0].number;
    const b = w.steps[w.steps.length - 1].number;
    const range = a === b ? `Step ${a}` : `Steps ${a}–${b}`;
    add({ id: `walk${i}`, kind: "walk", section: `Hands-on · ${range}`, badge: "Hands-on", title: title(`${range}: ${stepLead(w.steps[0].text, 9)}`, ""), data: { ...w, range, index: i, count: walk.length }, weight: Math.max(1.5, w.steps.length * 1.1) });
    w.extraPictures.forEach((pic, k) => add({ id: `fig${i}-${k}`, kind: "figure", section: `Hands-on · ${range}`, badge: "Figure", title: title(claimOf(pic.caption || pic.alt, { maxWords: 10, maxChars: 62 }), `${range} figure`), data: { pic }, weight: 0.5 }));
  });

  // Copy-ready prompts.
  parsed.codeSnippets.forEach((snip, i) => {
    const codeLines = snip.code.replace(/\s+$/, "").split("\n");
    const chunks = B.packByFit(codeLines, (line) => [{ text: line || " ", sizePt: 14, font: B.currentFonts().code, spaceAfterPt: 3 }], { widthEmu: CONTENT_W - 456000, heightEmu: 3300000, comfortPt: 14 });
    chunks.forEach((chunk, k) => {
      const label = cap(snip.label.replace(/\s*\/\s*prompt$/i, ""));
      const base = `Copy this ${lower1(label)} exactly, then adjust it`;
      add({ id: `prompt${i}-${k}`, kind: "prompt", section: "Copy-ready prompt", badge: "Copy and paste", title: title(chunks.length > 1 ? `${base} (${k + 1} of ${chunks.length})` : base, snip.intro ? claimOf(snip.intro, { maxWords: 6 }) : ""), data: { snip, lines: chunk, k, count: chunks.length } });
    });
  });

  // Check your work, troubleshooting, and pitfalls.
  const symptoms = g.troubleParsed.filter((t) => t.kind === "symptom");
  const usesWarn = doAvoidPlanned;
  const pitfalls = g.troubleParsed.filter((t) => t.kind === "watch" || t.kind === "tip" || (t.kind === "warn" && !usesWarn));
  if (g.checks.length) add({ id: "check", kind: "check", section: "Check your work", badge: "Check", title: title(`Check your work: ${claimOf(g.checks[0], { maxWords: 9, maxChars: 56 })}`, "confirm"), data: { checks: g.checks, expected: tidy(parsed.expectedResults.length ? parsed.expectedResults : training.expectedResults) } });
  if (symptoms.length || pitfalls.length >= 2) {
    const countWord = ["", "One", "Two", "Three", "Four", "Five", "Six"][Math.min(pitfalls.length, 6)] || String(pitfalls.length);
    const heading = symptoms.length ? `Troubleshooting: ${claimOf(symptoms[0].lead.replace(/^["“]|["”]$/g, ""), { maxWords: 9, maxChars: 56 })}` : `${countWord} pitfalls to watch for in ${topic}`;
    add({ id: "trouble", kind: "trouble", section: "Troubleshooting", badge: "Fix it fast", title: title(heading, "troubleshooting"), data: { symptoms, pitfalls: pitfalls.slice(0, 3) } });
  }

  // Knowledge check: up to three questions to a slide, fewer while a question would not fit its column at 13 pt.
  const quizzes = parsed.knowledgeChecks;
  if (quizzes.length) {
    const groupFits = (grp, pt) => {
      const cols = columns(MARGIN, CONTENT_W, grp.length);
      return grp.every((q, i) => cardNeed({ heading: `Question ${q.number}`, cx: cols[i].cx, paragraphs: quizParagraphs(q) }, pt) <= 3500000);
    };
    const plan = (pt) => {
      const out = [];
      for (let i = 0; i < quizzes.length;) {
        let take = Math.min(3, quizzes.length - i);
        while (take > 1 && !groupFits(quizzes.slice(i, i + take), pt)) take -= 1;
        out.push(quizzes.slice(i, i + take));
        i += take;
      }
      return out;
    };
    // Three one-question slides in a row would look alike, so the 12 pt floor is tried before that.
    let groups = plan(13);
    if (groups.length >= 3 && groups.every((grp) => grp.length === 1)) groups = plan(12);
    // Each slide is titled by its first question, so two quiz slides never share a title.
    const questionTitle = (q) => {
      const whole = plainOf(q.prompt).replace(/\?\s*$/, "").trim();
      const claim = claimOf(q.prompt, { maxWords: 9, maxChars: 58 });
      return claim && claim.toLowerCase() === whole.toLowerCase() && /\?\s*$/.test(plainOf(q.prompt)) ? `${claim}?` : claim;
    };
    groups.forEach((group, i) => add({ id: `quiz${i}`, kind: "quiz", section: "Check your understanding", badge: "Quiz", title: title(groups.length > 1 && questionTitle(group[0]) ? `Check your understanding: ${questionTitle(group[0])}` : `Check your understanding: ${topic}`, `part ${i + 1}`), data: { group, index: i }, weight: 1 * group.length }));
  }

  add({ id: "takeaways", kind: "takeaways", section: "Key takeaways", badge: g.next ? "Next topic" : "Wrap-up", title: title(`Key takeaways from ${topic}`.length > 62 ? "Key takeaways and what comes next" : `Key takeaways from ${topic}`), weight: 1 });
  return entries;
}

// ── Drawing ───────────────────────────────────────────────────────────────────

const body = (md, o = {}) => para(md, { sizePt: 14, ...o });
const bulletOf = (md, style, o = {}) => para(md, { sizePt: 14, bulletChar: "•", bulletColorHex: style.primary, spaceAfterPt: 8, ...o });
const availH = (slide) => BODY_BOTTOM - slide.top;

function newSlide(g, e, minutes) {
  const eyebrow = [g.stepBadge, e.section, minutes ? minutesText(minutes) : ""].filter(Boolean).join(" · ");
  return g.deck.createSlide({ kicker: eyebrow, badge: e.badge, title: e.title, footerContext: g.footerContext, footerShort: g.footerShort, bgHex: g.style.page });
}

function drawWhy(slide, g, e, ctx) {
  const T = slide.top;
  const leftCx = 6050000;
  const rightX = MARGIN + leftCx + GAP;
  const rightCx = CONTENT_W - leftCx - GAP;
  const outcomes = ctx.outcomes.map((o, i) => para(o, { prefix: `${i + 1}  `, prefixColorHex: g.style.primary, sizePt: 14, spaceAfterPt: 9 }));
  const outSpec = { name: "Outcomes Card", heading: "By the end you can", x: MARGIN, cx: leftCx, maxBodyPt: 17, stripeHex: g.style.emphasis, paragraphs: outcomes };
  // The callout takes what the outcomes do not need, so both read at a size a room can see; a long reason gives way sentence by sentence.
  const needOut = cardNeed(outSpec, 14);
  const whyText = [360, 280, 200, 140].map((c) => leadSentences(g.why, c)).find((t) => calloutNeed({ label: "Why it matters:", text: t, cx: leftCx, pt: 14 }) + needOut + GAP <= availH(slide)) || leadSentences(g.why, 140);
  // A wide brand font can leave too little room: the callout keeps what it needs at 13 pt and the outcomes give way last-first.
  const whyNeed = calloutNeed({ label: "Why it matters:", text: whyText, cx: leftCx, pt: 13 }) + 40000;
  while (outcomes.length > 2 && cardNeed({ ...outSpec, paragraphs: outcomes }, 13) + whyNeed + GAP > availH(slide)) outcomes.pop();
  const calloutCy = Math.max(whyNeed, Math.min(2300000, availH(slide) - cardNeed({ ...outSpec, paragraphs: outcomes }, 14) - GAP));
  const h1 = callout(slide, { x: MARGIN, y: T, cx: leftCx, cy: calloutCy, label: "Why it matters:", text: whyText, toneHex: g.style.brand, maxBodyPt: 18, name: "Why It Matters Callout" });
  stripeCards(slide, [{ ...outSpec, y: T + h1 + GAP, cy: BODY_BOTTOM - T - h1 - GAP }]);
  const rows = ctx.blocks.map((b) => [b.name, minutesText(b.minutes).replace(" min", "")]);
  const tableH = slide.addTable({ x: rightX, y: T, cx: rightCx, headers: ["Block", "Min"], rows, colRatios: [0.8, 0.2], maxCy: availH(slide) - 520000, alt: `Plan table: ${ctx.blocks.map((b) => `${b.name} ${b.minutes} minutes`).join("; ")}.` });
  slide.addShape({ name: "Plan Total", x: rightX, y: T + tableH + 90000, cx: rightCx, cy: 380000, insets: { l: 0, t: 0, r: 91440, b: 0 }, paragraphs: [{ text: `Total: ${ctx.total} minutes`, sizePt: 15, bold: true, colorHex: g.style.primaryDark, font: B.currentFonts().heading, align: "r" }] });
}

function drawAgenda(slide, g, e, ctx) {
  const rows = ctx.agenda;
  const T = slide.top;
  const avail = availH(slide) - 420000;
  const rowGap = 90000;
  const rh = Math.min(820000, Math.floor((avail - (rows.length - 1) * rowGap) / rows.length));
  const pillW = 1150000;
  const nameW = CONTENT_W - pillW - GAP - 820000 - 150000;
  const showDetail = rh >= 700000 && rows.every((r) => !r.detail || B.measureStackEmu([{ text: r.name, sizePt: 15, bold: true, font: B.currentFonts().heading, spaceAfterPt: 2 }, { markdown: r.detail, sizePt: 13, spaceAfterPt: 0 }], nameW) <= rh - 70000);
  rows.forEach((row, i) => {
    const y = T + i * (rh + rowGap);
    const paragraphs = [{ text: row.name, sizePt: 15, bold: true, isHeading: true, colorHex: B.COLORS.ink, font: B.currentFonts().heading, spaceAfterPt: showDetail ? 2 : 0 }, ...(showDetail && row.detail ? [{ markdown: row.detail, sizePt: 13, colorHex: B.COLORS.body, spaceAfterPt: 0 }] : [])];
    const textH = B.measureStackEmu(paragraphs, nameW);
    const pad = Math.max(30000, Math.floor((rh - textH) / 2));
    slide.addCards([{
      name: "Agenda Row", x: MARGIN, y, cx: CONTENT_W - pillW - GAP, cy: rh, maxBodyPt: 16, anchor: "t", insets: { l: 820000, t: pad, r: 150000, b: pad },
      paragraphs,
    }]);
    numberCircle(slide, g.deck, { x: MARGIN + 230000, y: y + Math.floor((rh - 400000) / 2), d: 400000, n: i + 1 });
    pill(slide, { name: "Minute Pill", x: MARGIN + CONTENT_W - pillW, y: y + Math.floor((rh - 340000) / 2), cx: pillW, cy: 340000, text: minutesText(row.minutes), fillHex: g.style.tint, textHex: g.style.primaryDark, borderHex: g.style.border });
  });
  slide.addShape({ name: "Agenda Total", x: MARGIN, y: T + rows.length * (rh + rowGap) - 20000, cx: CONTENT_W, cy: 340000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: `Total: ${ctx.total} minutes`, sizePt: 14, bold: true, colorHex: g.style.primaryDark, font: B.currentFonts().heading, align: "r" }] });
}

function drawTerms(slide, g, e) {
  const terms = e.data.terms;
  const note = e.data.docNote;
  const noteText = note ? `${leadSentences(note.text, 240)}${note.url ? ` [Read it on Microsoft Learn](${note.url})` : ""}` : "";
  const noteH = note ? calloutNeed({ label: "From Microsoft Learn:", text: noteText, cx: CONTENT_W, pt: 15 }) + 40000 : 0;
  const avail = availH(slide) - (note ? noteH + GAP : 0);
  const grid = terms.length === 4;
  const cols = columns(MARGIN, CONTENT_W, grid ? 2 : terms.length);
  const rowH = grid ? Math.floor((avail - GAP) / 2) : avail;
  const termSpec = (t, i) => {
    const m = t.match(/^([^:]{4,70}):\s+(.+)$/);
    const paragraphs = m
      ? [para(`**${cap(m[1].replace(/\*\*/g, ""))}**`, { prefix: `${i + 1}  `, prefixColorHex: g.style.primary, sizePt: 16, spaceAfterPt: 8 }), body(cap(m[2]), { sizePt: 15 })]
      : [body(t, { prefix: `${i + 1}  `, prefixColorHex: g.style.primary, sizePt: 15 })];
    return { name: "Term Card", y: slide.top + (grid ? Math.floor(i / 2) * (rowH + GAP) : 0), cy: rowH, maxBodyPt: 20, stripeHex: i % 2 ? g.style.emphasis : g.style.brand, paragraphs };
  };
  const base = terms.map(termSpec);
  // Two columns line up across both rows; the card with less text gets the narrower column.
  const pairs = terms.length === 2 || grid ? Array.from({ length: Math.ceil(terms.length / 2) }, (_v, r) => base.slice(r * 2, r * 2 + 2)) : null;
  const split = pairs ? balancedColumns(MARGIN, CONTENT_W, pairs) : null;
  const specs = base.map((s, i) => {
    const col = split ? split[i % 2] : cols[i];
    return { ...s, x: col.x, cx: col.cx };
  });
  // One text size across the cards: the largest the longest card fits at.
  const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
  const heights = grid
    ? [...stripeCards(slide, specs.slice(0, 2).map((s) => ({ ...s, maxBodyPt: pt }))), ...stripeCards(slide, specs.slice(2).map((s) => ({ ...s, maxBodyPt: pt })))]
    : stripeCards(slide, specs.map((s) => ({ ...s, maxBodyPt: pt })));
  if (note) {
    const bottom = grid ? slide.top + Math.max(heights[0], heights[1]) + GAP + Math.max(heights[2], heights[3]) : slide.top + Math.max(...heights);
    const y = bottom + GAP;
    callout(slide, { x: MARGIN, y, cx: CONTENT_W, cy: BODY_BOTTOM - y, label: "From Microsoft Learn:", text: noteText, toneHex: g.style.emphasis, maxBodyPt: 17, name: "Docs Callout" });
  }
}

function drawDocs(slide, g, e) {
  const [first, ...rest] = e.data.docs;
  const T = slide.top;
  const leftCx = rest.length ? 6300000 : CONTENT_W;
  const linkLine = (d) => (d.url ? body(`[Read it on Microsoft Learn](${d.url})`, { sizePt: 13, spaceAfterPt: 0 }) : null);
  const [leftH] = stripeCards(slide, [{ name: "Docs Quote Card", heading: first.title, x: MARGIN, y: T, cx: leftCx, cy: availH(slide), maxBodyPt: 22, stripeHex: g.style.emphasis, paragraphs: [body(leadSentences(first.text, rest.length ? 460 : 620), { sizePt: 16, spaceAfterPt: 10 }), linkLine(first)].filter(Boolean) }]);
  let bottom = T + leftH;
  if (rest.length) {
    const rightX = MARGIN + leftCx + GAP;
    const rightCx = CONTENT_W - leftCx - GAP;
    const each = Math.floor((availH(slide) - (rest.length - 1) * GAP) / rest.length);
    const specFor = (d, i, chars) => ({ name: "Docs Card", heading: d.title, x: rightX, y: T + i * (each + GAP), cx: rightCx, cy: each, maxBodyPt: 16, stripeHex: g.style.brand, paragraphs: [body(leadSentences(d.text, chars), { sizePt: 14, spaceAfterPt: 8 }), linkLine(d)].filter(Boolean) });
    // The side cards carry as many whole sentences as fit at 13 pt or more (a wide brand font fits fewer).
    const chars = [200, 150, 110, 70].find((c) => rest.every((d, i) => cardNeed(specFor(d, i, c), 13) <= each));
    // Even the shortest side cards may not fit in a wide font: one side card then takes the whole column.
    const heights = chars ? stripeCards(slide, rest.map((d, i) => specFor(d, i, chars))) : stripeCards(slide, [{ ...specFor(rest[0], 0, 110), cy: availH(slide) }]);
    bottom = Math.max(bottom, T + heights.reduce((sum, h) => sum + h, 0) + (heights.length - 1) * GAP);
  }
  // When the documentation is short, one line ties it to the task, so the slide is not left half empty.
  const task = g.doing || g.parsed.inYourScenario;
  const y = bottom + GAP;
  const room = BODY_BOTTOM - y;
  const text = task ? endSentence(leadSentences(slideMarkdown(task), 240)) : "";
  if (text && room >= 1000000 && calloutNeed({ label: "What you do with it:", text, cx: CONTENT_W, pt: 14 }) <= room) {
    callout(slide, { x: MARGIN, y, cx: CONTENT_W, cy: room, label: "What you do with it:", text, toneHex: g.style.do, maxBodyPt: 20, name: "Docs Task Callout" });
  }
}

function drawCompare(slide, g, e) {
  const { cmp } = e.data;
  const T = slide.top;
  const hasLimits = cmp.limits?.length;
  const tableH = slide.addTable({ x: MARGIN, y: T, cx: CONTENT_W, headers: cmp.headers, rows: cmp.rows, colRatios: cmp.colRatios || [0.18, 0.41, 0.41], maxCy: availH(slide) - (hasLimits ? 1250000 : 300000), cellMaxChars: 600, sizes: [18, 17, 16, 15, 14, 13, 12], minRowEmu: 560000, alt: `Comparison table with columns ${cmp.headers.filter(Boolean).join(", ")}.` });
  if (hasLimits) callout(slide, { x: MARGIN, y: T + tableH + GAP, cx: CONTENT_W, cy: BODY_BOTTOM - T - tableH - GAP, label: "Heads-up:", text: cmp.limits.join(" "), toneHex: g.style.watch, maxBodyPt: 16, name: "Limits Callout" });
}

function drawDoAvoid(slide, g, e) {
  const list = (items, hex) => items.map((t) => bulletOf(t, g.style, { sizePt: 14, bulletColorHex: hex, spaceAfterPt: 10 }));
  const specs = [
    { name: "Do Card", heading: "Do", headingColorHex: g.style.do, y: slide.top, cy: availH(slide), maxBodyPt: 19, stripeHex: g.style.do, paragraphs: list(e.data.practices, g.style.do) },
    { name: "Avoid Card", heading: "Avoid", headingColorHex: g.style.avoid, y: slide.top, cy: availH(slide), maxBodyPt: 19, stripeHex: g.style.avoid, paragraphs: list(e.data.avoid, g.style.avoid) },
  ];
  // The column with less text is narrower, so the two cards are about as tall as their text needs.
  const cols = balancedColumns(MARGIN, CONTENT_W, [specs]);
  stripeCards(slide, specs.map((s, i) => ({ ...s, x: cols[i].x, cx: cols[i].cx })));
}

function drawTable(slide, g, e) {
  const { tbl } = e.data;
  slide.addTable({ x: MARGIN, y: slide.top, cx: CONTENT_W, headers: tbl.headers, rows: tbl.rows, maxCy: availH(slide), cellMaxChars: 600, alt: `${plainOf(tbl.title)}: table with columns ${tbl.headers.join(", ")}.` });
}

function drawWalk(slide, g, e) {
  const { steps, picture } = e.data;
  const T = slide.top;
  const expected = e.isLastWalk ? tidy(g.parsed.expectedResults.length ? g.parsed.expectedResults : g.training.expectedResults).slice(0, 2) : [];
  const expectedText = expected.join(" ");
  const expectedCallout = (x, y, cx, cy, maxBodyPt = 15) => (expected.length ? callout(slide, { x, y, cx, cy, label: "What you should see:", text: expectedText, toneHex: g.style.do, maxBodyPt, name: "Expected Result Callout" }) : 0);
  // The lab's SharePoint site (a real link) leads the first slide of steps, because the steps use it.
  const site = e.data.index === 0 && g.parsed.sharepointSite ? slideMarkdown(g.parsed.sharepointSite) : "";
  const siteParas = (pt) => (site ? [{ markdown: `**SharePoint site:** ${site}`, sizePt: pt, colorHex: B.COLORS.body, spaceAfterPt: 9 }] : []);
  const stepParas = (pt) => [...siteParas(pt), ...steps.flatMap((s) => stepParagraphs(g, s, pt))];
  if (picture && !isPanorama(picture.media)) {
    const stepsCx = 4500000;
    const picX = MARGIN + stepsCx + GAP;
    const picCx = CONTENT_W - stepsCx - GAP;
    const [h] = stripeCards(slide, [{ name: "Walkthrough Steps", x: MARGIN, y: T, cx: stepsCx, cy: availH(slide), minCy: 3200000, maxBodyPt: 18, stripeHex: g.style.brand, paragraphs: stepParas(15) }]);
    const need = expected.length ? calloutNeed({ label: "What you should see:", text: expectedText, cx: picCx, pt: 13 }) + 40000 : 0;
    const roomUnderSteps = BODY_BOTTOM - T - h - GAP;
    const underSteps = expected.length && roomUnderSteps >= calloutNeed({ label: "What you should see:", text: expectedText, cx: stepsCx, pt: 13 });
    const reserve = expected.length && !underSteps ? need + 110000 : 0;
    const shot = slide.addScreenshot({ media: picture.media, x: picX, y: T, maxCx: picCx, maxCy: availH(slide) - reserve, alt: picture.alt, caption: [picture.figure && `${picture.figure}.`, picture.caption || picture.alt].filter(Boolean).join(" ") });
    if (shot && expected.length) {
      if (underSteps) expectedCallout(MARGIN, T + h + GAP, stepsCx, roomUnderSteps);
      else expectedCallout(picX, shot.bottom + 110000, picCx, BODY_BOTTOM - shot.bottom - 110000);
    }
    return;
  }
  if (picture) {
    const [h] = stripeCards(slide, [{ name: "Walkthrough Steps", x: MARGIN, y: T, cx: CONTENT_W, cy: 1900000, maxBodyPt: 16, stripeHex: g.style.brand, paragraphs: stepParas(15) }]);
    slide.addScreenshot({ media: picture.media, x: MARGIN, y: T + h + GAP, maxCx: CONTENT_W, maxCy: BODY_BOTTOM - T - h - GAP, alt: picture.alt, caption: [picture.figure && `${picture.figure}.`, picture.caption || picture.alt].filter(Boolean).join(" ") });
    return;
  }
  const wide = expected.length ? 6900000 : CONTENT_W;
  // Each step is its own striped row, so a slide of a few steps is filled rather than left half empty.
  stackedCards(slide, [...(site ? [{ name: "SharePoint Site Card", x: MARGIN, cx: wide, stripeHex: g.style.emphasis, paragraphs: siteParas(16).map((p) => ({ ...p, spaceAfterPt: 0 })) }] : []), ...steps.map((s) => ({ name: "Walkthrough Steps", x: MARGIN, cx: wide, stripeHex: g.style.brand, paragraphs: stepParagraphs(g, s, 16) }))], { y: T, avail: availH(slide), gap: 110000, maxPt: 22 });
  // With no picture to sit beside, the callout takes the column at a larger size so the right side is not left empty.
  if (expected.length) expectedCallout(MARGIN + wide + GAP, T, CONTENT_W - wide - GAP, Math.min(availH(slide), 4200000), 20);
}

function drawFigure(slide, g, e) {
  const { pic } = e.data;
  slide.addScreenshot({ media: pic.media, x: MARGIN + 600000, y: slide.top, maxCx: CONTENT_W - 1200000, maxCy: availH(slide), alt: pic.alt, caption: [pic.figure && `${pic.figure}.`, pic.caption || pic.alt].filter(Boolean).join(" ") });
}

/** The step that mentions the prompt's own words, so the slide can say where it is used. */
function stepUsing(g, snip) {
  const words = new Set(plainOf(`${snip.intro || ""} ${snip.label}`).toLowerCase().split(/\W+/).filter((w) => w.length > 4));
  let best = null;
  let score = 0;
  for (const s of g.steps) {
    const hits = plainOf(s.text).toLowerCase().split(/\W+/).filter((w) => words.has(w)).length;
    if (hits > score) [best, score] = [s, hits];
  }
  return score >= 2 ? best : null;
}

function drawPrompt(slide, g, e) {
  const { snip, lines } = e.data;
  const long = lines.length >= 7 || Math.max(...lines.map((l) => l.length)) > 90;
  const codeCx = CONTENT_W;
  const panel = { x: MARGIN, cx: codeCx, cy: long ? 3600000 : 3300000, label: snip.label, lines, maxPt: long ? 15 : 24 };
  const used = stepUsing(g, snip);
  const cards = [];
  if (snip.intro) cards.push({ label: "How to use it:", text: endSentence(slideMarkdown(snip.intro).replace(/:\s*$/, "")), toneHex: g.style.brand, name: "Prompt Use Callout" });
  if (used) cards.push({ label: `Used in step ${used.number}:`, text: slideMarkdown(used.text), toneHex: g.style.emphasis, name: "Prompt Step Callout" });
  if (g.parsed.inYourScenario) cards.push({ label: "In your scenario:", text: slideMarkdown(g.parsed.inYourScenario), toneHex: g.style.do, name: "Prompt Scenario Callout" });
  // A callout that cannot be set at 13 pt or more in the room under the prompt is left out of the slide (it stays in the notes).
  const panelH = codePanelHeight(slide, g.deck, panel);
  const roomBelow = BODY_BOTTOM - (slide.top + panelH + GAP);
  while (cards.length > 1 && cards.some((c) => calloutNeed({ label: c.label, text: c.text, cx: columns(MARGIN, CONTENT_W, cards.length)[0].cx, pt: 13 }) > roomBelow)) cards.pop();
  const bigPt = long ? 18 : 20;
  const cols = columns(MARGIN, CONTENT_W, Math.max(1, cards.length));
  const cardsH = Math.max(0, ...cards.map((c, i) => calloutNeed({ label: c.label, text: c.text, cx: cols[i].cx, pt: bigPt })));
  // A short composition sits a little lower, so the blank room is shared above and below it instead of left as one block.
  const used2 = panelH + (cards.length ? GAP + cardsH : 0);
  const lift = used2 < availH(slide) * 0.7 ? Math.min(700000, Math.floor((availH(slide) - used2) / 2)) : 0;
  const T = slide.top + lift;
  const h = codePanel(slide, g.deck, { ...panel, y: T });
  const y = T + h + GAP;
  // The callouts of a short prompt use the full width under it, so the slide is filled.
  cards.forEach((c, i) => callout(slide, { ...c, x: cols[i].x, y, cx: cols[i].cx, cy: BODY_BOTTOM - y, maxBodyPt: bigPt }));
}

function drawCheck(slide, g, e) {
  const { checks, expected } = e.data;
  const T = slide.top;
  const specs = checks.map((c) => ({
    name: "Check Your Work Card", x: MARGIN, cx: CONTENT_W, stripeHex: g.style.do, fillHex: B.blendHex(g.style.do, "FFFFFF", 0.94), borderHex: B.blendHex(g.style.do, "FFFFFF", 0.75),
    paragraphs: [para(c, { sizePt: 15, bulletChar: "☐", bulletColorHex: g.style.do, spaceAfterPt: 0 })],
  }));
  // "What you should see" goes under the checks, with as many of its lines as fit at 14 pt or more.
  const lines = [2, 1].map((n) => expected.slice(0, n).join(" ")).filter(Boolean);
  const calloutRoom = lines.length ? Math.min(2400000, Math.floor(availH(slide) * 0.45)) : 0;
  const fits = (t) => calloutNeed({ label: "What you should see:", text: t, cx: CONTENT_W, pt: 14 }) <= calloutRoom;
  const text = lines.find(fits) || "";
  const checksAvail = availH(slide) - (text ? calloutRoom + GAP : 0);
  stackedCards(slide, specs, { y: T, avail: checksAvail, gap: 110000, maxPt: 22, spareCap: checks.length <= 2 ? 0.9 : 0.3 });
  if (text) callout(slide, { x: MARGIN, y: BODY_BOTTOM - calloutRoom, cx: CONTENT_W, cy: calloutRoom, label: "What you should see:", text, toneHex: g.style.brand, maxBodyPt: 20, name: "Expected Callout" });
}

function drawTrouble(slide, g, e) {
  const { symptoms, pitfalls } = e.data;
  const T = slide.top;
  let y = T;
  if (symptoms.length === 1 && !pitfalls.length) {
    // One symptom reads better as a question and its answer, large, than as a one-row table.
    const s = symptoms[0];
    const specs = [
      { name: "Symptom Card", x: MARGIN, cx: CONTENT_W, stripeHex: g.style.watch, paragraphs: [para(`**If this happens:** ${plainOf(s.lead) || "Something is off"}`, { sizePt: 16, spaceAfterPt: 0 })] },
      { name: "Fix Card", x: MARGIN, cx: CONTENT_W, stripeHex: g.style.do, paragraphs: [para(`**Do this:** ${slideMarkdown(s.body)}`, { sizePt: 16, spaceAfterPt: 0 })] },
    ];
    stackedCards(slide, specs, { y: T, avail: availH(slide), gap: 120000, maxPt: 22, spareCap: 0.5 });
    return;
  }
  if (symptoms.length) {
    const rows = symptoms.map((s) => [plainOf(s.lead) || "Something is off", slideMarkdown(s.body)]);
    const room = pitfalls.length ? Math.floor(availH(slide) * 0.5) : availH(slide);
    const minRow = Math.min(pitfalls.length ? 800000 : 1400000, Math.floor(room / (rows.length + 1.3)));
    const tableH = slide.addTable({ x: MARGIN, y, cx: CONTENT_W, headers: ["If this happens", "Do this"], rows, colRatios: [0.38, 0.62], maxCy: room, cellMaxChars: 600, sizes: [20, 18, 17, 16, 15, 14, 13, 12], minRowEmu: minRow, alt: `Troubleshooting table: ${symptoms.length} symptoms and their fixes.` });
    y += tableH + GAP;
  }
  if (!pitfalls.length) return;
  const room = BODY_BOTTOM - y;
  const build = (items) => {
    const cols = columns(MARGIN, CONTENT_W, items.length);
    return items.map((it, i) => ({ name: "Pitfall Card", heading: it.lead || "Watch for this", headingColorHex: g.style.watch, x: cols[i].x, y, cx: cols[i].cx, cy: room, maxBodyPt: 20, stripeHex: g.style.watch, paragraphs: [body(it.body, { sizePt: 14, spaceAfterPt: 0 })] }));
  };
  // A pitfall that cannot be set at 13 pt or more in the room left is dropped from the slide (it stays in the speaker notes).
  const list = [...pitfalls];
  while (list.length > 1 && Math.max(...build(list).map((s) => cardNeed(s, 13))) > room) list.pop();
  const specs = build(list);
  const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
  stripeCards(slide, specs.map((s) => ({ ...s, maxBodyPt: pt })));
}

const quizOptions = (q) => q.options.map((o) => String(o || "").replace(/\s*\(\s*Correct\s*\)\s*$/i, "").trim());
const quizParagraphs = (q) => [para(`**${slideMarkdown(q.prompt)}**`, { sizePt: 15, spaceAfterPt: 10 }), ...quizOptions(q).map((o) => para(slideMarkdown(o), { sizePt: 14, spaceAfterPt: 7 }))];

function drawQuiz(slide, g, e) {
  const { group, index = 0 } = e.data;
  const hint = "Pick your answer before you look at anyone else's. The answers and the reasons are in the speaker notes, not on the slide.";
  // Every other one-question slide puts the hint beside the question, so a run of them does not look alike.
  if (group.length === 1 && index % 2 === 1) {
    const q = group[0];
    const cardCx = 7900000;
    stripeCards(slide, [{ name: `Question ${q.number} Prompt`, heading: `Question ${q.number}`, headingColorHex: g.style.quiz, x: MARGIN, y: slide.top, cx: cardCx, cy: availH(slide), maxBodyPt: 19, stripeHex: g.style.quiz, paragraphs: quizParagraphs(q) }]);
    callout(slide, { x: MARGIN + cardCx + GAP, y: slide.top, cx: CONTENT_W - cardCx - GAP, cy: Math.min(availH(slide), 3400000), label: "Think first:", text: hint, toneHex: g.style.quiz, maxBodyPt: 20, name: "Quiz Callout" });
    return;
  }
  const cols = columns(MARGIN, CONTENT_W, group.length);
  const specs = group.map((q, i) => ({
    name: `Question ${q.number} Prompt`, heading: `Question ${q.number}`, headingColorHex: g.style.quiz, x: cols[i].x, y: slide.top, cx: cols[i].cx, cy: BODY_BOTTOM - slide.top - 1000000, maxBodyPt: 17, stripeHex: g.style.quiz,
    paragraphs: quizParagraphs(q),
  }));
  const heights = stripeCards(slide, specs);
  const y = slide.top + Math.max(...heights) + GAP;
  callout(slide, { x: MARGIN, y, cx: CONTENT_W, cy: BODY_BOTTOM - y, label: "Think first:", text: hint, toneHex: g.style.quiz, maxBodyPt: 16, name: "Quiz Callout" });
}

function takeawayItems(g) {
  const items = [];
  if (g.doing) items.push({ label: "What you did:", text: endSentence(leadSentences(g.doing, 180)) });
  const c = g.checks[0];
  if (c) items.push({ label: "What to confirm:", text: endSentence(leadSentences(c, 180)) });
  const idea = g.concepts[0] || g.why;
  if (idea) items.push({ label: "What to remember:", text: endSentence(leadSentences(idea, 180)) });
  const watch = g.troubleParsed.find((t) => t.kind === "watch" || t.kind === "warn" || t.kind === "symptom");
  if (watch) items.push({ label: "What to watch:", text: endSentence(leadSentences(watch.body, 180)) });
  return items.slice(0, 4);
}

function drawTakeaways(slide, g, e) {
  const T = slide.top;
  const items = takeawayItems(g);
  const leftCx = g.next || g.docs.length ? 6900000 : CONTENT_W;
  const specs = items.map((it, i) => ({ name: "Takeaway Card", x: MARGIN, cx: leftCx, stripeHex: i % 2 ? g.style.emphasis : g.style.brand, paragraphs: [para(`**${it.label}** ${it.text}`, { prefix: `${i + 1}  `, prefixColorHex: g.style.primary, sizePt: 15, spaceAfterPt: 0 })] }));
  stackedCards(slide, specs, { y: T, avail: availH(slide), gap: 120000, maxPt: 22, spareCap: 0.15 });
  const rightX = MARGIN + leftCx + GAP;
  const rightCx = CONTENT_W - leftCx - GAP;
  if (leftCx === CONTENT_W) return;
  let y = T;
  if (g.next) {
    const h = stripeCards(slide, [{ name: "Next Topic Card", heading: `Next: ${g.next.stepLabel || "next topic"}`, x: rightX, y, cx: rightCx, cy: 1900000, maxBodyPt: 18, stripeHex: g.style.emphasis, paragraphs: [para(`**${plainOf(g.next.title)}**`, { sizePt: 16, spaceAfterPt: 6 }), ...(g.next.minutes ? [body(`About ${g.next.minutes} minutes.`, { sizePt: 14, spaceAfterPt: 0 })] : [])] }])[0];
    y += h + GAP;
  }
  const link = g.parsed.sourceLinks[0] || g.docs.find((d) => d.url);
  if (link) {
    stripeCards(slide, [{ name: "Keep Learning Card", heading: "Keep learning", x: rightX, y, cx: rightCx, cy: Math.max(1500000, BODY_BOTTOM - y), maxBodyPt: 17, stripeHex: g.style.brand, paragraphs: [body(`[${plainOf(link.title)}](${link.url})`, { sizePt: 14, spaceAfterPt: 6 }), body("It is the lab's source for this topic.", { sizePt: 13, spaceAfterPt: 0 })] }]);
  }
}

function sourceList(g) {
  const out = [];
  const seenUrls = new Set();
  const push = (title, url) => {
    const key = String(url || "").replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
    if (!/^https?:\/\//.test(url || "") || seenUrls.has(key)) return;
    seenUrls.add(key);
    out.push({ title: plainOf(title) || url, url });
  };
  for (const l of g.parsed.sourceLinks) push(l.title, l.url);
  for (const r of g.training.references || []) push(r.title, r.url);
  for (const t of g.training.learnTakeaways || []) push(t.title, t.url);
  return out;
}

/** The sources in rows (up to six) or in two columns per slide, as many per slide as fit at 13 pt, so no link is cut or shrunk. */
function paginateSources(list) {
  const rowSpecsOf = (items) => items.map((s) => ({ x: MARGIN, cx: CONTENT_W, paragraphs: [{ markdown: `[${plainOf(s.title)}](${s.url})`, sizePt: 16, isHeading: true, spaceAfterPt: 3 }, { text: s.url, sizePt: 14, font: B.currentFonts().code, spaceAfterPt: 0 }] }));
  const rowAvail = BODY_BOTTOM - 1180000 - 900000 - GAP;
  if (list.length <= 5 && stackFits(rowSpecsOf(list), { avail: rowAvail, gap: 100000 })) return [{ rows: list, cols: null }];
  const colW = Math.floor((CONTENT_W - GAP) / 2) - 265000 - 190000;
  const colH = BODY_BOTTOM - 1180000 - 900000 - GAP - 300000;
  const code = B.currentFonts().code;
  const heightOf = (s) => Math.round(1.08 * B.measureStackEmu([{ markdown: `[${plainOf(s.title)}](${s.url})`, sizePt: 13, spaceAfterPt: 1 }, { text: s.url, sizePt: 12, font: code, spaceAfterPt: 9 }], colW));
  const heights = list.map(heightOf);
  const total = heights.reduce((a, b) => a + b, 0);
  // Balanced: the same number of pages as needed, each page and column filled toward an equal share.
  const pageCount = Math.max(1, Math.ceil(total / (2 * colH)));
  const target = Math.min(colH, Math.ceil(total / (2 * pageCount) * 1.1));
  const pages = [];
  let page = null;
  list.forEach((item, i) => {
    const h = heights[i];
    if (!page) {
      page = { cols: [[], []], used: [0, 0] };
      pages.push(page);
    }
    let col = page.used[0] + h <= target || page.cols[0].length === 0 ? 0 : 1;
    if (col === 1 && page.used[1] + h > target && page.cols[1].length && pages.length < pageCount) {
      page = { cols: [[], []], used: [0, 0] };
      pages.push(page);
      col = 0;
    } else if (col === 1 && page.used[1] + h > colH) {
      page = { cols: [[], []], used: [0, 0] };
      pages.push(page);
      col = 0;
    }
    page.cols[col].push(item);
    page.used[col] += h;
  });
  return pages.map((p) => {
    const items = p.cols.flat();
    return items.length <= 5 && stackFits(rowSpecsOf(items), { avail: rowAvail, gap: 100000 }) ? { rows: items, cols: null } : { rows: null, cols: p.cols };
  });
}

function drawSources(slide, g, e) {
  const T = slide.top;
  const accuracy = g.parsed.validatedOn
    ? `Validated against Microsoft Learn on ${g.parsed.validatedOn}. Features marked Preview can change, so check Learn before you teach it.`
    : "Check Microsoft Learn for the latest wording. Features marked Preview can change, so check Learn before you teach it.";
  const calloutH = 900000;
  const code = B.currentFonts().code;
  const link = (s, pt) => ({ markdown: `[${plainOf(s.title)}](${s.url})`, sizePt: pt, colorHex: B.COLORS.body, spaceAfterPt: 1 });
  const urlLine = (s, pt, after) => ({ runs: [{ text: s.url, url: s.url, sizePt: pt, colorHex: B.COLORS.muted, font: code }], font: code, sizePt: pt, minPt: 12, spaceAfterPt: after });
  if (e.data.page.rows) {
    const specs = e.data.page.rows.map((s) => ({ name: "Source Card", x: MARGIN, cx: CONTENT_W, stripeHex: g.style.brand, paragraphs: [{ ...link(s, 16), isHeading: true, spaceAfterPt: 3 }, urlLine(s, 14, 0)] }));
    stackedCards(slide, specs, { y: T, avail: BODY_BOTTOM - T - calloutH - GAP, gap: 100000, maxPt: 20, spareCap: specs.length <= 2 ? 2.2 : 0.5 });
  } else {
    const cols = columns(MARGIN, CONTENT_W, 2);
    e.data.page.cols.forEach((items, i) => {
      if (!items.length) return;
      stripeCards(slide, [{ name: "Sources Card", x: cols[i].x, y: T, cx: cols[i].cx, cy: BODY_BOTTOM - T - calloutH - GAP, maxBodyPt: 15, stripeHex: g.style.brand, paragraphs: items.flatMap((s) => [link(s, 13), urlLine(s, 12, 9)]) }]);
    });
  }
  callout(slide, { x: MARGIN, y: BODY_BOTTOM - calloutH, cx: CONTENT_W, cy: calloutH, label: "Accuracy notes:", text: accuracy, toneHex: g.style.emphasis, maxBodyPt: 15, name: "Accuracy Callout" });
}

function drawCover(g, ctx) {
  const { deck, style, meta } = g;
  const slide = deck.createSlide({ isHero: true, bgHex: style.dark, footerContext: g.footerContext, footerShort: g.footerShort, footerHex: style.onDarkMuted });
  coverMotif(slide, deck);
  const fonts = B.currentFonts();
  const x = 868680;
  const w = 6600000;
  const logo = deck.logoMedia;
  if (logo) slide.addPicture({ media: logo, x, y: 420000, maxCx: 1500000, maxCy: 520000, alt: deck.organizationName || "Organization logo" });
  const eyebrow = fitSingleLine({ text: [g.stepBadge, meta.levelText, `${ctx.total} minutes`].filter(Boolean).join(" · ").toUpperCase(), fontName: fonts.heading, widthEmu: w, sizes: [12, 11, 10] });
  const titleFit = fitHeading({ text: meta.topicTitle, fontName: fonts.heading, widthEmu: w, maxHeightEmu: 1900000, steps: [48, 44, 40, 36, 32, 28].map((sizePt) => ({ sizePt, spacingPct: 100000 })) });
  const subtitleText = endSentence(leadSentences(g.doing || g.why, 150).replace(/\*\*/g, ""));
  const subtitle = plainOf(subtitleText);
  // The lab's name goes on up to two lines at 13 pt (never cut); the eyebrow, title, and subtitle follow it.
  const labLines = wrapText(meta.labTitle, w, 13, fonts.heading, { bold: true }).length;
  const labSize = labLines > 2 ? 12 : 13;
  const labH = linesHeightEmu(wrapText(meta.labTitle, w, labSize, fonts.heading, { bold: true }).length, labSize, fonts.heading, 118000) + 30000;
  const orgText = deck.organizationName ? deck.organizationName.toUpperCase() : "";
  const orgH = orgText ? linesHeightEmu(wrapText(orgText, w, 12, fonts.heading, { bold: true }).length, 12, fonts.heading, 118000) + 50000 : 0;
  const orgY = logo ? 1000000 : 650000;
  const stackTop = Math.max(logo ? 1250000 : 950000, orgText ? orgY + orgH + 60000 : 0);
  const eyebrowY = stackTop + labH + 140000;
  const titleY = eyebrowY + 420000;
  slide.addShape({ name: "Cover Series", x, y: stackTop, cx: w, cy: labH, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: meta.labTitle, sizePt: labSize, bold: true, colorHex: style.onDarkMuted, font: fonts.heading }] });
  slide.addShape({ name: "Slide Kicker", x, y: eyebrowY, cx: w, cy: 280000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: eyebrow.text, sizePt: eyebrow.sizePt, bold: true, colorHex: style.onDark, font: fonts.heading, tracking: 100 }] });
  slide.addShape({ name: "Cover Title", placeholder: "title", x, y: titleY, cx: w, cy: titleFit.heightEmu, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: titleFit.text, sizePt: titleFit.sizePt, bold: true, colorHex: "FFFFFF", font: fonts.heading, lineSpacingPct: titleFit.spacingPct, spaceAfterPt: 0 }] });
  const subH = paragraphsHeightEmu([{ text: subtitle, sizePt: 18, fontName: fonts.body }], w);
  const subY = titleY + titleFit.heightEmu + 220000;
  slide.addShape({ name: "Cover Subtitle", x, y: subY, cx: w, cy: subH + 60000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: subtitle, sizePt: 18, colorHex: "E2E8F0", spaceAfterPt: 0 }] });
  // The customer's name and cohort line (from the brand profile) are part of the cover.
  const cohort = deck.coverSubtitle ? plainOf(deck.coverSubtitle) : "";
  if (orgText) slide.addShape({ name: "Cover Organization", x, y: orgY, cx: w, cy: orgH, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: orgText, sizePt: 12, bold: true, colorHex: style.onDark, font: fonts.heading, tracking: 100 }] });
  if (cohort) slide.addShape({ name: "Cover Cohort", x, y: subY + subH + 150000, cx: w, cy: 300000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: cohort, sizePt: 14, italic: true, colorHex: style.onDarkMuted, spaceAfterPt: 0 }] });
  // Fact chips along the bottom.
  const chips = [g.productLabel, [meta.levelText, g.training.availabilityBadge].filter(Boolean).join(" · "), `${ctx.total} minutes`, meta.agentName || ""].filter((c) => c && plainOf(c));
  let cx = x;
  let chipY = Math.max(subY + subH + (cohort ? 600000 : 360000), 5000000);
  for (const text of chips) {
    const label = plainOf(text);
    const width = Math.round(measureWidthPt(label, 12, fonts.heading, { bold: true }) * 12700 + 360000);
    if (width > w) continue;
    if (cx + width > x + w) {
      cx = x;
      chipY += 440000;
    }
    // Chips stay above the footer; a wide font or a long title leaves room for fewer.
    if (chipY + 340000 > 6280000) break;
    pill(slide, { name: "Fact Chip", x: cx, y: chipY, cx: width, cy: 340000, text: label, fillHex: style.darkLift(0.22), textHex: "FFFFFF", borderHex: style.darkLift(0.45) });
    cx += width + 140000;
  }
  slide.setNotes(ctx.notes.cover);
  return slide;
}

const wordCountWidth = (text, fonts) => Math.round((String(text).length * 12 * 0.56 * 12700) * 1.08);

// ── Speaker notes ─────────────────────────────────────────────────────────────

const OPENERS = [
  "Okay, let me set this up in plain words.",
  "Here is the idea before we touch anything.",
  "Quick framing, then we get our hands on it.",
  "Let me say this the simple way.",
  "This is the part I want everyone to hold onto.",
];
const P = (t) => plainOf(t);
const spoken = (t, max = 200) => endSentence(P(leadSentences(slideMarkdown(t), max)));

/** The speaker notes of one slide: the most important point, a casual talk track, a likely question, and what to demo. */
function notesFor(g, e, ctx, index) {
  const topic = g.meta.topicTitle;
  const opener = OPENERS[index % OPENERS.length];
  const date = g.parsed.validatedOn;
  const make = (o) => composeNotes({ seed: index, ...o });
  switch (e.kind) {
    case "why":
      return make({
        important: spoken(g.why, 160),
        talk: [opener, ...sentencesOf(P(g.why)).slice(0, 3), `By the end you will be able to do four things: ${ctx.outcomes.map((o) => P(o).replace(/[.]+$/, "")).join("; ")}.`, `We have about ${ctx.total} minutes, and the table on the right shows how I plan to spend them.`],
        extras: [g.doing && spoken(g.doing), g.parsed.inYourScenario && spoken(g.parsed.inYourScenario)],
        question: "Do I need to remember all of this?",
        answer: "No. The steps come next, and the sources slide at the end links to the documentation for every detail.",
        demo: "Open the product's start page so people see where we begin, and name the outcome on this slide before you click anything.",
      });
    case "agenda":
      return make({
        important: `We have ${ctx.total} minutes, and every part has a time box.`,
        talk: ["Here is how we will spend the time.", ...ctx.agenda.map((r) => `${P(r.name)}: about ${r.minutes} minutes.`), "The steps are numbered, so if someone falls behind they can rejoin at any step number."],
        extras: ["If we run long on one part, we trim the discussion, not the hands-on."],
        question: "What if I fall behind?",
        answer: "Tell me early. The steps are numbered, so you can rejoin at the next step and catch up while we talk.",
        demo: "Point at the first hands-on row and say which step number it starts on.",
      });
    case "terms":
      return make({
        important: spoken(e.data.terms[0], 150),
        talk: [opener, ...e.data.terms.map((t, i) => `${["First", "Second", "Third", "Fourth"][i]}: ${spoken(t)}`), "Keep these in your head while we click through, because they explain why the screens behave the way they do."],
        extras: [g.why && spoken(g.why)],
        question: "Can I skip these ideas and just click?",
        answer: `You can, but the steps assume them. For example, ${lower1(spoken(e.data.terms[0], 160))}`,
        demo: "Say each idea once, then come back to it when the matching step comes up.",
      });
    case "docs":
      return make({
        important: spoken(e.data.docs[0].text, 160),
        talk: [opener, ...e.data.docs.map((d) => `${P(d.title)} says: ${spoken(d.text, 240)}`)],
        extras: [g.why && spoken(g.why)],
        question: "Is this the latest guidance?",
        answer: date ? `It was checked against Microsoft Learn on ${date}, and the link on the slide goes to the live page, so check it for anything newer.` : "The link on the slide goes to the live page, so check it for anything newer.",
        demo: "Open the first Learn link in a browser tab and show where this sentence sits on the page.",
      });
    case "compare": {
      const rows = e.data.cmp.rows.slice(0, 3);
      return make({
        important: "The two harnesses share a goal, but not every step or limit.",
        talk: [opener, ...rows.map((r) => `${P(r[0]) || "Row"}: in this lab, ${lower1(spoken(r[1], 150)).replace(/\.$/, "")}; on the other side, ${lower1(spoken(r[2], 150))}`)],
        extras: e.data.cmp.limits.slice(0, 1).map((l) => `One limit to say out loud: ${spoken(l)}`),
        question: "Which one should I pick?",
        answer: "Use the one your lab uses today. The table shows what changes if you move to the other.",
        demo: "Point at the column that matches your lab, then at one row where the other column differs.",
      });
    }
    case "doavoid":
      return make({
        important: spoken(e.data.practices[0], 160),
        talk: [opener, ...e.data.practices.map((t) => `Do this: ${spoken(t)}`), ...e.data.avoid.map((t) => `Avoid this: ${spoken(t)}`)],
        extras: [],
        question: "What if my team already does it differently?",
        answer: "Treat these as defaults. Write down where you differ and why, and revisit it when the product changes.",
        demo: "Pick one Do and one Avoid and say how you would notice each one in the product.",
      });
    case "table":
      return make({
        important: `This table is the reference for ${topic}.`,
        talk: [opener, ...e.data.tbl.rows.slice(0, 4).map((r) => `${r.map((c) => P(c)).filter(Boolean).join(": ")}.`)],
        extras: ["Keep this slide up while people fill in the fields."],
        question: "Do I copy these values exactly?",
        answer: "Use them as written unless your environment uses different names, and then change them everywhere you used them.",
        demo: "Click into the first field the table covers and enter the first value.",
      });
    case "walk": {
      const lastStep = e.data.steps[e.data.steps.length - 1];
      const mismatch = g.troubleParsed.find((t) => /does not match/i.test(t.lead));
      return make({
        important: `Do ${e.data.range.toLowerCase()} in order, and compare your screen with the picture.`,
        talk: [opener, ...e.data.steps.slice(0, 4).map((s) => `Step ${s.number}: ${spoken(s.text, 220)}`), e.data.picture ? "The picture on the right shows what you should be looking at when you finish." : ""],
        extras: e.data.steps.slice(4).map((s) => `Step ${s.number}: ${spoken(s.text, 200)}`),
        question: "What if my screen does not match the picture?",
        answer: mismatch ? spoken(mismatch.body, 220) : "Product screens change often, so compare with the step text and the documentation link on the sources slide.",
        demo: `Do these steps live at the pace of the slowest screen${e.data.picture ? ", then show the picture and name one thing to look for" : ""}. Stop after step ${lastStep.number}.`,
      });
    }
    case "figure":
      return make({
        important: spoken(e.data.pic.caption || e.data.pic.alt, 160),
        talk: [opener, `This is the screen: ${spoken(e.data.pic.alt, 240)}`, "Look for the same landmarks on your own screen before you go on."],
        extras: ["Use the left navigation and the top command bar to find your place, because the exact pixels shift with window width."],
        question: "Why is this shown full size?",
        answer: "So you can read the labels from the back of the room and compare them with your own screen.",
        demo: "Point at two landmarks on the picture and have people find the same two on their screens.",
      });
    case "prompt": {
      const used = stepUsing(g, e.data.snip);
      return make({
        important: "Copy the prompt from your handout; do not retype it from the screen.",
        talk: [opener, e.data.snip.intro ? spoken(e.data.snip.intro) : `This is the exact text for the ${lower1(P(e.data.snip.label))}.`, used ? `It goes with step ${used.number}: ${spoken(used.text, 200)}` : "", "Paste it where the step tells you, then adjust the names and wording to fit your scenario."],
        extras: [`There are ${e.data.lines.length} lines here, and each one is part of the instruction.`],
        question: "Can I change the wording?",
        answer: e.data.snip.intro ? `Yes. ${spoken(e.data.snip.intro)}` : "Yes, adjust names and wording to fit your scenario, and keep the structure.",
        demo: "Copy the text from the slide, paste it into the field the step names, and read the result aloud.",
      });
    }
    case "check": {
      const symptoms = g.troubleParsed.filter((t) => t.kind === "symptom");
      return make({
        important: "Do not move on until every box is checked.",
        talk: [opener, ...e.data.checks.slice(0, 4).map((c) => `Check: ${spoken(c)}`), ...symptoms.slice(0, 2).map((s) => `If it is not true yet: ${spoken(s.body)}`)],
        extras: e.data.expected.slice(0, 1).map((t) => `What you should see: ${spoken(t)}`),
        question: "What if one box will not tick?",
        answer: symptoms[0] ? spoken(symptoms[0].body, 220) : "Go back through the numbered steps in order, and confirm you are in the environment you chose at the start.",
        demo: "Walk through each box on a real screen and tick it out loud.",
      });
    }
    case "trouble": {
      const first = e.data.symptoms[0] || e.data.pitfalls[0];
      return make({
        important: spoken(first.body, 160),
        talk: [opener, ...e.data.symptoms.slice(0, 4).map((s) => `If ${lower1(P(s.lead).replace(/[.]+$/, ""))}: ${spoken(s.body)}`), ...e.data.pitfalls.slice(0, 3).map((p) => `${P(p.lead) || "Watch for this"}: ${spoken(p.body)}`)],
        extras: [],
        question: "Will this actually happen to me?",
        answer: "It might. Knowing the fix now is cheaper than finding it halfway through a build.",
        demo: "Show one of these on screen if you can reproduce it safely, or describe how you would notice it.",
      });
    }
    case "quiz": {
      const keys = e.data.group.map((q) => {
        const letter = (q.correctLetter || "A").toUpperCase();
        const opt = q.options.map((o) => String(o).replace(/\s*\(\s*Correct\s*\)\s*$/i, "")).find((o) => new RegExp(`^${letter}[.)]\\s`).test(o)) || letter;
        return `Question ${q.number}, answer key: ${P(opt)}. ${q.explanation ? spoken(q.explanation, 200) : ""}`.trim();
      });
      return composeNotes({
        seed: index,
        max: 300,
        important: "Let people answer before you reveal anything.",
        talk: [opener, ...keys],
        extras: [],
        question: "Can I change my answer?",
        answer: "Yes, until we reveal it. Explain your reasoning to a neighbor first.",
        demo: "Read each question aloud, give 30 to 45 seconds, then reveal the answer from these notes.",
      });
    }
    case "takeaways":
      return make({
        important: "Leave with these takeaways, and know what comes next.",
        talk: [opener, ...takeawayItems(g).map((t) => `${P(t.label)} ${P(t.text)}`), g.next ? `Next up is ${P(g.next.title)}${g.next.minutes ? `, about ${g.next.minutes} minutes` : ""}.` : ""],
        extras: [],
        question: "Where do I find this again?",
        answer: "The sources slide has the links, and the lab guide has the full steps and the sample files.",
        demo: g.next ? `Show the next topic's title (${P(g.next.title)}) and say how long it takes.` : "Show the sources slide and tell people where the lab guide lives.",
      });
    default:
      return make({
        important: "Everything here is checked against Microsoft Learn.",
        talk: [opener, ...e.data.sources.slice(0, 6).map((s) => `${P(s.title)}.`), date ? `We last checked these on ${date}.` : "Open a link if you want the newest wording.", "Features marked Preview can change."],
        extras: ["Use these links after the session: each one is the source for a step or a claim in these slides.", "If a screen or a setting looks different from the slides, check the linked page first, because product screens change often."],
        question: "Which link should I read first?",
        answer: `Start with ${P(e.data.sources[0]?.title || "the first link")}, because it is the source for this topic.`,
        demo: "Open the first link and show where the steps in this topic come from.",
      });
  }
}

function coverNotes(g, ctx) {
  const parts = composeNotes({
    seed: 0,
    important: `By the end of this topic you will have done this: ${P(g.doing || g.why).replace(/[.]+$/, "")}.`,
    talk: ["Welcome, and thanks for being here.", `This is ${g.stepBadge}: ${g.meta.topicTitle}.`, g.doing ? spoken(g.doing) : "", g.why ? spoken(g.why) : "", `It is ${g.meta.levelText || "a hands-on topic"} and takes about ${ctx.total} minutes.`],
    extras: [g.parsed.inYourScenario && spoken(g.parsed.inYourScenario)],
    question: "How long will this take?",
    answer: `About ${ctx.total} minutes, split as shown on the agenda slide.`,
    demo: "Share the lab guide so people can follow along on their own screen, and confirm everyone is signed in.",
  });
  return parts;
}

// ── The sequence ──────────────────────────────────────────────────────────────

const DRAW = { why: drawWhy, agenda: drawAgenda, terms: drawTerms, docs: drawDocs, compare: drawCompare, doavoid: drawDoAvoid, table: drawTable, walk: drawWalk, figure: drawFigure, prompt: drawPrompt, check: drawCheck, trouble: drawTrouble, quiz: drawQuiz, takeaways: drawTakeaways, sources: drawSources };

const BLOCKS = [
  ["Why it matters and the plan", ["why", "agenda"]],
  ["How it works", ["terms", "docs", "compare", "doavoid", "table"]],
  ["Hands-on walkthrough", ["walk", "figure"]],
  ["Copy-ready prompt", ["prompt"]],
  ["Check and troubleshoot", ["check", "trouble"]],
  ["Check your understanding", ["quiz"]],
  ["Key takeaways", ["takeaways"]],
];

function outcomesOf(g) {
  const out = [];
  if (g.doing) out.push(endSentence(leadSentences(g.doing, 150)));
  if (g.steps.length) out.push(`Follow the ${g.steps.length} numbered step${g.steps.length === 1 ? "" : "s"}${g.images.length ? ` and compare your screen with ${g.images.length === 1 ? "the figure" : `${g.images.length} figures`}` : ""}.`);
  if (g.checks[0]) out.push(/^(the|your|a|an)\s/i.test(P(g.checks[0])) ? `Confirm that ${lower1(endSentence(leadSentences(g.checks[0], 140)))}` : `Confirm: ${endSentence(leadSentences(g.checks[0], 140))}`);
  if (g.concepts[0]) out.push(`Remember that ${lower1(endSentence(claimOf(g.concepts[0], { maxWords: 14, maxChars: 90 })))}`);
  return out.slice(0, 4);
}

/** One sources slide (or two) for a whole lab, from every topic's links. */
export function appendLabSources(deck, lab, sources) {
  const style = labStyle(deck);
  const g = { style, parsed: { validatedOn: lab.verifiedOn } };
  const pages = paginateSources(sources);
  pages.forEach((page, i) => {
    const list = page.rows || page.cols.flat();
    const steps = list.map((s) => s.step).filter(Boolean);
    const span = steps.length ? (steps[0] === steps[steps.length - 1] ? steps[0] : `${steps[0]} to ${steps[steps.length - 1]}`) : "";
    const title = span ? `Sources: ${span}` : i === 0 ? "Sources" : `More sources (${i + 1})`;
    const slide = deck.createSlide({ kicker: "Lab · Sources", badge: "Microsoft Learn", title, footerContext: lab.labTitle, footerShort: lab.labTitle, bgHex: style.page });
    drawSources(slide, g, { data: { page } });
    slide.setNotes(composeNotes({
      important: "Every module's steps and facts come from these pages.",
      talk: ["These are the pages behind the lab.", ...list.slice(0, 6).map((s) => `${P(s.title)}.`), lab.verifiedOn ? `We last checked them on ${lab.verifiedOn}.` : "Open a link if you want the newest wording.", "Features marked Preview can change."],
      extras: ["Use these links after the session: each one is the source for a step or a claim in these slides.", "If a screen or a setting looks different from the slides, check the linked page first, because product screens change often."],
      question: "Which link should I read first?",
      answer: `Start with ${P(list[0]?.title || "the first link")}, because it covers the first module.`,
      demo: "Open the first link and show where the first module's steps come from.",
      seed: i,
    }));
  });
}

/**
 * Append the slides of one lab topic. `options.mode` is "topic" for a standalone deck (it opens with a cover and an agenda
 * and closes with sources) or "lab" inside a whole-lab deck (the lab has its own cover, agenda, and sources slide).
 */
export function appendLabTopicSlides(deck, parsed, hints = {}, options = {}) {
  const g = gather(deck, parsed, hints, options);
  const entries = planSlides(g);
  const sources = sourceList(g);
  if (g.mode === "topic" && sources.length) {
    const pages = paginateSources(sources);
    pages.forEach((page, i) => entries.push({ id: `sources${i}`, kind: "sources", section: "Sources", badge: "Microsoft Learn", title: i === 0 ? "Sources" : "More sources and further reading", weight: 0, data: { sources: page.rows || page.cols.flat(), page } }));
  }
  if (g.mode === "lab") {
    for (const s of sources.slice(0, 2)) (deck.labSources ||= new Map()).set(s.url.toLowerCase(), { ...s, step: g.meta.stepLabel });
  }
  const live = entries.filter((e) => !(g.mode === "lab" && (e.kind === "agenda" || e.kind === "sources")));
  const weighted = live.filter((e) => e.weight > 0);
  const minutes = allocateMinutes(g.minutes, weighted.map((e) => e.weight));
  weighted.forEach((e, i) => { e.minutes = minutes[i]; });
  const sumOf = (kinds) => live.filter((e) => kinds.includes(e.kind)).reduce((s, e) => s + (e.minutes || 0), 0);
  const blocks = BLOCKS.map(([name, kinds]) => ({ name, minutes: sumOf(kinds) })).filter((b) => b.minutes > 0);
  const total = blocks.reduce((s, b) => s + b.minutes, 0);
  const agenda = [{ name: "Why it matters and the plan", detail: "The reason, what you can do by the end, and this plan.", minutes: sumOf(["why", "agenda"]) }];
  const concept = live.filter((e) => ["terms", "docs", "compare", "doavoid", "table"].includes(e.kind));
  if (concept.length) agenda.push({ name: "How it works", detail: concept.slice(0, 2).map((e) => P(e.title)).join("; "), minutes: sumOf(["terms", "docs", "compare", "doavoid", "table"]) });
  for (const e of live.filter((x) => x.kind === "walk")) agenda.push({ walk: true, name: e.title, detail: e.data.picture ? `Compare your screen with ${e.data.picture.figure || "the figure"}.` : "", minutes: e.minutes + live.filter((x) => x.kind === "figure" && x.id.startsWith(`fig${e.data.index}-`)).reduce((s, x) => s + x.minutes, 0) });
  if (live.some((e) => e.kind === "prompt")) agenda.push({ name: "Copy-ready prompt", detail: P(parsed.codeSnippets[0]?.label || ""), minutes: sumOf(["prompt"]) });
  if (live.some((e) => ["check", "trouble"].includes(e.kind))) agenda.push({ name: "Check your work and troubleshoot", detail: g.checks.length ? `${g.checks.length} check${g.checks.length === 1 ? "" : "s"} and the fixes for common problems` : "Common problems and their fixes", minutes: sumOf(["check", "trouble"]) });
  if (live.some((e) => e.kind === "quiz")) agenda.push({ name: "Check your understanding", detail: `${parsed.knowledgeChecks.length} question${parsed.knowledgeChecks.length === 1 ? "" : "s"}`, minutes: sumOf(["quiz"]) });
  agenda.push({ name: "Key takeaways", detail: g.next ? `Then on to ${P(g.next.title)}` : "", minutes: sumOf(["takeaways"]) });
  // A topic with many walkthrough slides lists its steps as one hands-on row, so every agenda row stays readable.
  if (agenda.length > 8) {
    const walkRows = agenda.filter((r) => r.walk);
    const first = live.find((x) => x.kind === "walk");
    const last = [...live].reverse().find((x) => x.kind === "walk");
    const rangeOf = (e) => (e ? e.data.range : "");
    const merged = { name: `Hands-on: ${rangeOf(first).split("–")[0].replace(/^Steps? /, "Steps ")}–${rangeOf(last).split("–").pop().replace(/^Step /, "")}`, detail: `${walkRows.length} slides of numbered steps`, minutes: walkRows.reduce((s, r) => s + r.minutes, 0) };
    const at = agenda.indexOf(walkRows[0]);
    agenda.splice(at, walkRows.length, merged);
  }
  const ctx = { outcomes: outcomesOf(g), blocks, agenda, total, notes: {} };
  ctx.notes.cover = coverNotes(g, ctx);
  if (g.mode === "topic") drawCover(g, ctx);
  const walks = live.filter((e) => e.kind === "walk");
  if (walks.length) walks[walks.length - 1].isLastWalk = true;
  live.forEach((e, index) => {
    const slide = newSlide(g, e, e.minutes);
    DRAW[e.kind](slide, g, e, ctx);
    slide.setNotes(notesFor(g, e, ctx, index + 1));
  });
  return { slides: live.length, titles: live.map((e) => e.title) };
}
