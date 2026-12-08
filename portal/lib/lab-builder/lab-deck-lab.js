/**
 * The whole-lab deck's own slides: a dark cover, why it matters with the plan, an agenda of the modules with their minutes,
 * what you need, the scenario, then (after every topic's slides) the lab validation, the end-to-end test, cleanup and what
 * is next, the glossary, a lab recap, and one sources slide for every topic. Everything is read from the lab's own sections
 * (Overview, Learning Objectives, Time Estimate, Prerequisites, The Scenario, Validation, Cleanup, Glossary, Where to Go
 * Next); a section the lab does not have is left out.
 */

import * as B from "./pptx-builder.js";
import { fitHeading, fitSingleLine, linesHeightEmu, measureWidthPt, paragraphsHeightEmu, wrapText } from "./pptx-text-fit.js";
import { allocateMinutes, claimOf, composeNotes, leadSentences, minutesText, plainOf, sentencesOf, slideMarkdown, uniqueTitle } from "./lab-deck-content.js";
import { BODY_BOTTOM, CONTENT_W, GAP, MARGIN, callout, calloutNeed, cardNeed, columns, coverMotif, labStyle, numberCircle, para, pill, stackFits, stackedCards, stripeCards } from "./lab-deck-kit.js";

const P = (t) => plainOf(t);
const endSentence = (s) => (/[.!?]$/.test(P(s)) ? s : `${s}.`);
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function sectionsOf(md) {
  const map = new Map();
  let cur = { title: "", lines: [] };
  map.set("", cur);
  for (const raw of String(md || "").replace(/\r\n/g, "\n").split("\n")) {
    const h = raw.match(/^(#{2,3})\s+(.+?)\s*$/);
    if (h) {
      cur = { title: P(h[2]), lines: [] };
      map.set(cur.title.toLowerCase(), cur);
      continue;
    }
    cur.lines.push(raw);
  }
  return map;
}
const bulletsOf = (lines) => lines.map((l) => l.match(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/)).filter(Boolean).map((m) => m[1].trim());
const tableOf = (lines) => lines.filter((l) => /^\s*\|/.test(l) && !/^\s*\|?\s*:?-{3,}/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
// The cleanup list of a lab: bullets, or the rows of a cleanup table (What you created | Name it like this | Where to delete it | Do not delete).
// A table row becomes "what: short form of where"; a delete path is written "short form: how", and the slide keeps the short form.
const cleanupOf = (lines) => {
  const bullets = bulletsOf(lines);
  if (bullets.length) return bullets;
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
  const isRow = (l) => /^\s*\|/.test(l);
  const rows = lines.filter((l) => isRow(l) && !/^\s*\|?\s*:?-{3,}/.test(l)).slice(1).map(cells);
  const lastRow = lines.map(isRow).lastIndexOf(true);
  // A sentence after the table (keep the sample documents) is part of the cleanup, as it was when the cleanup was a list.
  const after = lastRow < 0 ? [] : lines.slice(lastRow + 1).map((l) => l.trim()).filter((l) => l && !/^[#>|]/.test(l));
  return [...rows.filter((r) => r[0] && r[2]).map((r) => `**${r[0]}:** ${r[2].split(": ")[0].replace(/[.]$/, "")}`), ...after];
};
const labeled = (lines, label) => {
  const re = new RegExp(`^\\*\\*${label}[.:]?\\*\\*\\s*(.+)$`, "i");
  for (const l of lines) {
    const m = l.trim().match(re);
    if (m) return m[1].trim();
  }
  return "";
};
const after = (lines, label) => {
  const i = lines.findIndex((l) => new RegExp(`^\\*\\*${label}`, "i").test(l.trim()));
  if (i < 0) return [];
  const out = [];
  for (const l of lines.slice(i + 1)) {
    // A bolded label such as "**Licensing and permissions**" ends the list; a list bullet is a marker followed by a space ("**" is not one).
    if (/^\*\*/.test(l.trim()) && !/^\s*[-*+]\s/.test(l)) break;
    out.push(l);
  }
  return bulletsOf(out);
};
const minutesOf = (cell) => {
  const t = String(cell || "");
  const h = t.match(/(\d+)\s*hours?/i);
  const m = t.match(/(\d+)\s*min/i);
  return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
};

/** Read the lab-level sections the deck uses from the lab's intro and wrap-up Markdown. */
function readLab(introMd, postMd, labTitle) {
  const intro = sectionsOf(introMd);
  const post = sectionsOf(postMd);
  const top = intro.get("")?.lines || [];
  const fields = new Map(tableOf(top).map((r) => [P(r[0]).replace(/[^\w ]/g, "").trim().toUpperCase(), r[1] || ""]));
  const tagline = (top.find((l) => /^\*[^*].*\*\s*$/.test(l.trim())) || "").trim().replace(/^\*|\*$/g, "");
  const overview = intro.get("overview")?.lines || [];
  const paragraphs = overview.filter((l) => l.trim() && !/^\s*[-*|>#]/.test(l) && !/^\*\*/.test(l.trim()));
  const objectives = bulletsOf(intro.get("learning objectives")?.lines || []).map((b) => {
    const m = b.match(/^\*\*(.+?)[:]\*\*\s*(.+)$/);
    return m ? { step: P(m[1]), text: slideMarkdown(m[2]) } : { step: "", text: slideMarkdown(b) };
  });
  const timeRows = tableOf(intro.get("time estimate")?.lines || []).slice(1).filter((r) => r[1] && !/^\*\*/.test(r[1]) && !/total/i.test(r.join(" "))).map((r) => ({ step: P(r[0]), name: P(r[1]), minutes: minutesOf(r[3]) }));
  const prereq = intro.get("prerequisites")?.lines || [];
  const firstBlock = prereq.slice(0, Math.max(0, prereq.findIndex((l) => /^\*\*/.test(l.trim()))));
  const scenario = intro.get("the scenario")?.lines || [];
  const verified = (fields.get("VERIFIED") || "").match(/(\d{4}-\d{2}-\d{2})/);
  return {
    labTitle, tagline: slideMarkdown(tagline), fields, verifiedOn: verified ? verified[1] : "", paragraphs, objectives, timeRows,
    sharepointSite: slideMarkdown(labeled(overview, "Target SharePoint Site")),
    prereq: bulletsOf(firstBlock.length ? firstBlock : prereq),
    scenarioData: after(prereq, "Scenario data you will need"),
    license: labeled(prereq, "License") || (bulletsOf(prereq).find((b) => /^\*\*License/i.test(b)) || ""),
    role: bulletsOf(prereq).find((b) => /^\*\*Role/i.test(b)) || "",
    youAreBuilding: slideMarkdown((scenario.find((l) => /^You are building/i.test(l.trim())) || "").trim()),
    problem: slideMarkdown(labeled(scenario, "The problem")),
    good: slideMarkdown(labeled(scenario, "What good looks like")),
    questions: after(scenario, "Questions the finished agent should answer"),
    language: slideMarkdown(labeled(scenario, "Domain language to keep consistent")),
    success: slideMarkdown(labeled(scenario, "Measure of success")),
    validation: bulletsOf(post.get("validation / success criteria")?.lines || []),
    e2e: after(post.get("validation / success criteria")?.lines || [], "End-to-end test"),
    cleanup: cleanupOf(post.get("cleanup")?.lines || []),
    glossary: bulletsOf(post.get("glossary")?.lines || []),
    related: bulletsOf(post.get("where to go next")?.lines || []).filter((b) => /^`?labs\//.test(b)),
    complete: slideMarkdown((post.get("lab complete")?.lines || []).filter((l) => l.trim()).slice(0, 2).join(" ")),
  };
}

function newSlide(deck, labTitle, section, minutes, badge, title, style) {
  const eyebrow = ["Lab", section, minutes ? minutesText(minutes) : ""].filter(Boolean).join(" · ");
  return deck.createSlide({ kicker: eyebrow, badge, title, footerContext: labTitle, footerShort: labTitle, bgHex: style.page });
}

const availH = (slide) => BODY_BOTTOM - slide.top;

function drawCover(deck, lab, ctx) {
  const style = labStyle(deck);
  const fonts = B.currentFonts();
  const slide = deck.createSlide({ isHero: true, bgHex: style.dark, footerContext: lab.labTitle, footerShort: lab.labTitle, footerHex: style.onDarkMuted });
  coverMotif(slide, deck);
  const x = 868680;
  const w = 6600000;
  if (deck.logoMedia) slide.addPicture({ media: deck.logoMedia, x, y: 420000, maxCx: 1500000, maxCy: 520000, alt: deck.organizationName || "Organization logo" });
  const level = P(lab.fields.get("LEVEL") || "");
  const eyebrowText = [level, `${ctx.modules} modules`, `${ctx.total} minutes`].filter(Boolean).join(" · ").toUpperCase();
  const eyebrow = fitSingleLine({ text: eyebrowText, fontName: fonts.heading, widthEmu: w, sizes: [12, 11, 10] });
  const titleFit = fitHeading({ text: lab.labTitle, fontName: fonts.heading, widthEmu: w, maxHeightEmu: 2600000, steps: [44, 40, 36, 32, 28, 26].map((sizePt) => ({ sizePt, spacingPct: 100000 })) });
  const sub = P(lab.tagline || leadSentences(lab.paragraphs[0] || "", 150));
  const orgText = deck.organizationName ? deck.organizationName.toUpperCase() : "";
  const orgH = orgText ? linesHeightEmu(wrapText(orgText, w, 12, fonts.heading, { bold: true }).length, 12, fonts.heading, 118000) + 50000 : 0;
  const orgY = deck.logoMedia ? 1000000 : 700000;
  const stackTop = Math.max(deck.logoMedia ? 1400000 : 1100000, orgText ? orgY + orgH + 60000 : 0);
  slide.addShape({ name: "Slide Kicker", x, y: stackTop, cx: w, cy: 280000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: eyebrow.text, sizePt: eyebrow.sizePt, bold: true, colorHex: style.onDark, font: fonts.heading, tracking: 100 }] });
  const titleY = stackTop + 420000;
  slide.addShape({ name: "Cover Title", placeholder: "title", x, y: titleY, cx: w, cy: titleFit.heightEmu, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: titleFit.text, sizePt: titleFit.sizePt, bold: true, colorHex: "FFFFFF", font: fonts.heading, lineSpacingPct: titleFit.spacingPct, spaceAfterPt: 0 }] });
  const subH = paragraphsHeightEmu([{ text: sub, sizePt: 18, fontName: fonts.body }], w);
  const subY = titleY + titleFit.heightEmu + 220000;
  slide.addShape({ name: "Cover Subtitle", x, y: subY, cx: w, cy: subH + 60000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: sub, sizePt: 18, colorHex: "E2E8F0", spaceAfterPt: 0 }] });
  // The customer's name and cohort line (from the brand profile) are part of the cover.
  const cohort = deck.coverSubtitle ? P(deck.coverSubtitle) : "";
  if (orgText) slide.addShape({ name: "Cover Organization", x, y: orgY, cx: w, cy: orgH, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: orgText, sizePt: 12, bold: true, colorHex: style.onDark, font: fonts.heading, tracking: 100 }] });
  if (cohort) slide.addShape({ name: "Cover Cohort", x, y: subY + subH + 150000, cx: w, cy: 300000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: cohort, sizePt: 14, italic: true, colorHex: style.onDarkMuted, spaceAfterPt: 0 }] });
  const chips = [P(lab.fields.get("PRODUCTS") || ""), P(lab.fields.get("HARNESS") || ""), `${ctx.modules} modules`].filter(Boolean);
  let cx = x;
  let chipY = Math.max(subY + subH + (cohort ? 600000 : 360000), 5000000);
  for (const label of chips) {
    const width = Math.round(measureWidthPt(label, 12, fonts.heading, { bold: true }) * 12700 + 360000);
    if (width > w) continue;
    if (cx + width > x + w) {
      cx = x;
      chipY += 440000;
    }
    if (chipY + 340000 > 6280000) break;
    pill(slide, { name: "Fact Chip", x: cx, y: chipY, cx: width, cy: 340000, text: label, fillHex: style.darkLift(0.22), textHex: "FFFFFF", borderHex: style.darkLift(0.45) });
    cx += width + 140000;
  }
  slide.setNotes(composeNotes({
    important: `This lab takes you through ${ctx.modules} modules in about ${ctx.total} minutes, and you build one thing the whole way.`,
    talk: ["Welcome, and thanks for being here.", `This lab is called ${P(lab.labTitle)}.`, P(lab.tagline), lab.paragraphs[0] ? leadSentences(P(lab.paragraphs[0]), 260) : "", `We will move through ${ctx.modules} modules, one after another, and each one builds on the last.`],
    extras: [lab.problem && leadSentences(P(lab.problem), 200)],
    question: "Do I have to do every module?",
    answer: "Do them in order, because each one builds on the same work. The agenda slide shows the time each one needs.",
    demo: "Share the lab guide so people can follow along, and confirm everyone is signed in before you start.",
  }));
}

function planTable(slide, lab, ctx, x, y, cx) {
  // A lab with many modules shows its first eight and one row for the rest; the agenda slides list every module.
  const all = ctx.rows;
  const shown = all.length > 9 ? all.slice(0, 8) : all;
  const rows = shown.map((r) => [`${r.step}: ${r.name}`, String(r.minutes)]);
  if (shown.length < all.length) rows.push([`${all.length - shown.length} more modules`, String(all.slice(8).reduce((s, r) => s + r.minutes, 0))]);
  const h = slide.addTable({ x, y, cx, headers: ["Module", "Min"], rows, colRatios: [0.84, 0.16], maxCy: availH(slide) - 520000, alt: `Plan table: ${rows.map((r) => `${r[0]} ${r[1]} minutes`).join("; ")}.` });
  slide.addShape({ name: "Plan Total", x, y: y + h + 90000, cx, cy: 380000, insets: { l: 0, t: 0, r: 91440, b: 0 }, paragraphs: [{ text: `Total: ${ctx.total} minutes`, sizePt: 15, bold: true, colorHex: labStyle(slide.deck).primaryDark, font: B.currentFonts().heading, align: "r" }] });
}

function drawWhy(deck, lab, ctx, seen) {
  const style = labStyle(deck);
  const slide = newSlide(deck, lab.labTitle, "Why it matters", 2, "Overview", uniqueTitle(claimOf(lab.tagline || lab.labTitle, { maxWords: 11, maxChars: 62 }), seen, "overview"), style);
  const T = slide.top;
  const leftCx = 6050000;
  const why = lab.problem || leadSentences(lab.paragraphs[0] || "", 300);
  const outcomes = lab.objectives.slice(0, 4).map((o, i) => para(o.step ? `**${o.step}:** ${leadSentences(o.text, 110)}` : leadSentences(o.text, 110), { prefix: `${i + 1}  `, prefixColorHex: style.primary, sizePt: 14, spaceAfterPt: 9 }));
  const outSpec = { name: "Outcomes Card", heading: "By the end you can", x: MARGIN, cx: leftCx, maxBodyPt: 16, stripeHex: style.emphasis, paragraphs: outcomes };
  const whyText = [320, 240, 160].map((c) => leadSentences(why, c)).find((t) => calloutNeed({ label: "Why it matters:", text: t, cx: leftCx, pt: 14 }) + cardNeed(outSpec, 13) + GAP <= availH(slide)) || leadSentences(why, 160);
  const whyNeed = calloutNeed({ label: "Why it matters:", text: whyText, cx: leftCx, pt: 13 }) + 40000;
  while (outcomes.length > 2 && cardNeed(outSpec, 13) + whyNeed + GAP > availH(slide)) outcomes.pop();
  const h1 = callout(slide, { x: MARGIN, y: T, cx: leftCx, cy: Math.max(whyNeed, Math.min(1900000, availH(slide) - cardNeed(outSpec, 14) - GAP)), label: "Why it matters:", text: whyText, toneHex: style.brand, maxBodyPt: 18, name: "Why It Matters Callout" });
  if (outcomes.length) stripeCards(slide, [{ ...outSpec, y: T + h1 + GAP, cy: BODY_BOTTOM - T - h1 - GAP }]);
  planTable(slide, lab, ctx, MARGIN + leftCx + GAP, T, CONTENT_W - leftCx - GAP);
  slide.setNotes(composeNotes({
    important: P(whyText),
    talk: ["Here is why this lab is worth your time.", ...sentencesOf(P(why)).slice(0, 3), `By the end you will be able to do these things: ${lab.objectives.slice(0, 4).map((o) => P(o.step)).filter(Boolean).join("; ")}.`, `The table on the right shows the time for each of the ${ctx.modules} modules.`],
    extras: lab.paragraphs.slice(1, 2).map((p) => leadSentences(P(p), 260)),
    question: "Can I skip ahead to the module I care about?",
    answer: "You can, but the modules build on each other, so the later ones assume the earlier work is done.",
    demo: "Point at the table and say which module you expect people to spend the longest on.",
  }));
}

function drawAgenda(deck, lab, ctx, seen) {
  // Three modules or fewer are already listed by the plan table, so they get no agenda slide.
  if (ctx.rows.length <= 3) return;
  const style = labStyle(deck);
  const pageCount = Math.ceil(ctx.rows.length / 8);
  const perPage = Math.ceil(ctx.rows.length / pageCount);
  const pages = [];
  for (let i = 0; i < ctx.rows.length; i += perPage) pages.push(ctx.rows.slice(i, i + perPage));
  pages.forEach((rows, pi) => {
    const span = pages.length > 1 ? `${rows[0].step} to ${rows[rows.length - 1].step}` : `${ctx.modules} modules in ${ctx.total} minutes`;
    const slide = newSlide(deck, lab.labTitle, "Agenda", pi === 0 ? 1 : 0, "Plan", uniqueTitle(`Agenda: ${span}`, seen), style);
    const T = slide.top;
    const rowGap = 80000;
    const rh = Math.min(rows.length <= 5 ? 1000000 : 780000, Math.floor((availH(slide) - 420000 - (rows.length - 1) * rowGap) / rows.length));
    const pillW = 1150000;
    const nameW = CONTENT_W - pillW - GAP - 820000 - 150000;
    const withDetail = (r) => [{ text: `${r.step}: ${r.name}`, sizePt: 15, bold: true, isHeading: true, colorHex: B.COLORS.ink, font: B.currentFonts().heading, spaceAfterPt: 2 }, ...(r.detail ? [{ markdown: leadSentences(r.detail, 110), sizePt: 13, colorHex: B.COLORS.body, spaceAfterPt: 0 }] : [])];
    const showDetail = rh >= 700000 && rows.every((r) => !r.detail || B.measureStackEmu(withDetail(r), nameW) <= rh - 70000);
    rows.forEach((r, i) => {
      const y = T + i * (rh + rowGap);
      const paragraphs = showDetail ? withDetail(r) : [withDetail(r)[0]];
      const pad = Math.max(30000, Math.floor((rh - B.measureStackEmu(paragraphs, nameW)) / 2));
      slide.addCards([{ name: "Agenda Row", x: MARGIN, y, cx: CONTENT_W - pillW - GAP, cy: rh, maxBodyPt: 16, anchor: "t", insets: { l: 820000, t: pad, r: 150000, b: pad }, paragraphs }]);
      numberCircle(slide, deck, { x: MARGIN + 230000, y: y + Math.floor((rh - 400000) / 2), d: 400000, n: pi * perPage + i + 1 });
      pill(slide, { name: "Minute Pill", x: MARGIN + CONTENT_W - pillW, y: y + Math.floor((rh - 340000) / 2), cx: pillW, cy: 340000, text: minutesText(r.minutes), fillHex: style.tint, textHex: style.primaryDark, borderHex: style.border });
    });
    slide.addShape({ name: "Agenda Total", x: MARGIN, y: T + rows.length * (rh + rowGap) - 20000, cx: CONTENT_W, cy: 340000, insets: { l: 0, t: 0, r: 0, b: 0 }, paragraphs: [{ text: `Total: ${ctx.total} minutes`, sizePt: 14, bold: true, colorHex: style.primaryDark, font: B.currentFonts().heading, align: "r" }] });
    slide.setNotes(composeNotes({
      important: `${ctx.modules} modules, ${ctx.total} minutes, and each module has its own time box.`,
      talk: ["Here is how the time is split.", ...rows.map((r) => `${r.step}, ${P(r.name)}: about ${r.minutes} minutes.`), "These are estimates to help you plan, not limits."],
      extras: ["If you are short on time, tell people which modules you will demo and which they will do on their own."],
      question: "What if a module takes me longer?",
      answer: "That is fine. The times are estimates, and you can work at your own pace.",
      demo: "Point at the longest module and say what makes it take longer.",
      seed: pi,
    }));
  });
}

function drawNeeds(deck, lab, seen) {
  if (!lab.prereq.length) return;
  const style = labStyle(deck);
  const slide = newSlide(deck, lab.labTitle, "Before you start", 1, "Prerequisites", uniqueTitle("What you need before you start", seen), style);
  const T = slide.top;
  const leftCx = 6300000;
  const short = (b, n) => slideMarkdown(leadSentences(b, n));
  const bullet = (b, n, after) => para(short(b, n), { sizePt: 14, bulletChar: "•", bulletColorHex: style.primary, spaceAfterPt: after });
  const need = { name: "Prerequisites Card", heading: "You need", x: MARGIN, cx: leftCx, maxBodyPt: 18, stripeHex: style.brand, paragraphs: lab.prereq.slice(0, 5).map((b) => bullet(b, 170, 9)) };
  stripeCards(slide, [{ ...need, y: T, cy: availH(slide) }]);
  const x = MARGIN + leftCx + GAP;
  const cx = CONTENT_W - leftCx - GAP;
  let y = T;
  const site = lab.sharepointSite;
  if (site && calloutNeed({ label: "Target SharePoint site:", text: site, cx, pt: 14 }) <= availH(slide) - 900000) {
    y += callout(slide, { x, y, cx, cy: 1300000, label: "Target SharePoint site:", text: site, toneHex: style.brand, maxBodyPt: 18, name: "SharePoint Site Callout" }) + GAP;
  }
  const data = lab.scenarioData.slice(0, 4);
  if (data.length) {
    const spec = { name: "Scenario Data Card", heading: "Scenario data you will need", x, cx, maxBodyPt: 17, stripeHex: style.emphasis, paragraphs: data.map((b) => bullet(b, 110, 8)) };
    while (spec.paragraphs.length > 1 && cardNeed(spec, 13) > Math.min(2500000, BODY_BOTTOM - y - 900000)) spec.paragraphs.pop();
    const [h] = stripeCards(slide, [{ ...spec, y, cy: Math.min(2500000, BODY_BOTTOM - y) }]);
    y += h + GAP;
  }
  const extra = [lab.license, lab.role].filter(Boolean).map((e) => slideMarkdown(e).replace(/^\*\*[^*]+\*\*\s*/, ""));
  const text = [extra.join(" "), extra[0] || ""].find((t) => t && BODY_BOTTOM - y >= calloutNeed({ label: "Licensing and permissions:", text: t, cx, pt: 13 }));
  if (text) callout(slide, { x, y, cx, cy: BODY_BOTTOM - y, label: "Licensing and permissions:", text, toneHex: style.watch, maxBodyPt: 16, name: "Licensing Callout" });
  slide.setNotes(composeNotes({
    important: "Check these before the first click, because a missing license or role stops everyone at the same spot.",
    talk: ["Before we start, let us check what you need.", ...lab.prereq.slice(0, 4).map((b) => `${P(b)}`), lab.scenarioData.length ? `You will also need this data: ${lab.scenarioData.map(P).join("; ")}.` : ""],
    extras: ["You do not need production data. Sample documents and a handful of test records are enough."],
    question: "What if I am missing one of these?",
    answer: "Tell me now, before we start, so we can sort it out while the rest of the room begins.",
    demo: "Open the environment picker and show where people confirm they are in the right environment.",
  }));
}

function drawScenario(deck, lab, seen) {
  if (!lab.problem && !lab.good && !lab.questions.length) return;
  const style = labStyle(deck);
  const title = claimOf(lab.youAreBuilding || lab.good, { maxWords: 12, maxChars: 66 }) || "The scenario you will build";
  const slide = newSlide(deck, lab.labTitle, "The scenario", 1, "Scenario", uniqueTitle(title, seen, "scenario"), style);
  const T = slide.top;
  const leftCx = 6000000;
  let y = T;
  const h1 = lab.problem ? callout(slide, { x: MARGIN, y, cx: leftCx, cy: 2200000, label: "The problem:", text: lab.problem, toneHex: style.avoid, maxBodyPt: 17, name: "Problem Callout" }) : 0;
  if (h1) y += h1 + GAP;
  if (lab.good) callout(slide, { x: MARGIN, y, cx: leftCx, cy: BODY_BOTTOM - y, label: "What good looks like:", text: lab.good, toneHex: style.do, maxBodyPt: 17, name: "Good Callout" });
  const x = MARGIN + leftCx + GAP;
  const cx = CONTENT_W - leftCx - GAP;
  let ry = T;
  if (lab.questions.length) {
    const spec = { name: "Questions Card", heading: "Questions the finished agent should answer", x, cx, maxBodyPt: 17, stripeHex: style.brand, paragraphs: lab.questions.slice(0, 5).map((q) => para(q, { sizePt: 14, bulletChar: "•", bulletColorHex: style.primary, spaceAfterPt: 8 })) };
    while (spec.paragraphs.length > 2 && cardNeed(spec, 13) > 2600000) spec.paragraphs.pop();
    const [h] = stripeCards(slide, [{ ...spec, y: ry, cy: 2600000 }]);
    ry += h + GAP;
  }
  const facts = [lab.language && `**Domain language:** ${lab.language.replace(/^\*\*[^*]+\*\*\s*/, "")}`, lab.success && `**Measure of success:** ${lab.success.replace(/^\*\*[^*]+\*\*\s*/, "")}`].filter(Boolean);
  if (facts.length && BODY_BOTTOM - ry > 900000) stripeCards(slide, [{ name: "Scenario Facts Card", x, y: ry, cx, cy: BODY_BOTTOM - ry, maxBodyPt: 16, stripeHex: style.emphasis, paragraphs: facts.map((f) => para(f, { sizePt: 14, spaceAfterPt: 8 })) }]);
  slide.setNotes(composeNotes({
    important: P(lab.good || lab.problem),
    talk: ["Let me set the scene.", lab.youAreBuilding ? P(lab.youAreBuilding) : "", lab.problem ? `The problem: ${P(lab.problem)}` : "", lab.good ? `What good looks like: ${P(lab.good)}` : "", lab.questions.length ? `By the end, the finished agent should answer questions like these: ${lab.questions.map(P).join(" ")}` : ""],
    extras: [lab.language && `Keep this language consistent: ${P(lab.language)}`, lab.success && `The measure of success: ${P(lab.success)}`],
    question: "Is this a real customer scenario?",
    answer: "It is a fictional scenario, so the names and data are safe to use in a classroom.",
    demo: "Ask the room which of the questions they would ask first.",
  }));
}

/** The lab's cover, why and plan, agenda, prerequisites, and scenario slides. */
export function appendLabOpening(deck, { introMd, postMd, labTitle, modules }) {
  const lab = readLab(introMd, postMd, labTitle);
  const rows = (lab.timeRows.length ? lab.timeRows : modules.map((m) => ({ step: m.stepLabel, name: m.title, minutes: Number(m.minutes) || 15 }))).map((r) => ({ ...r, detail: (lab.objectives.find((o) => o.step && o.step.startsWith(r.step)) || {}).text || "" }));
  const total = rows.reduce((s, r) => s + (r.minutes || 0), 0) || minutesOf(lab.fields.get("TIME"));
  const ctx = { modules: rows.length, total, rows };
  deck.labInfo = { lab, ctx };
  const seen = (deck.labTitles ||= new Set());
  drawCover(deck, lab, ctx);
  drawWhy(deck, lab, ctx, seen);
  drawAgenda(deck, lab, ctx, seen);
  drawNeeds(deck, lab, seen);
  drawScenario(deck, lab, seen);
}

// ── Closing ───────────────────────────────────────────────────────────────────

function groupChecks(validation) {
  const groups = [];
  for (const raw of validation) {
    const m = raw.match(/^\*\*(.+?)[:]\*\*\s*(.+)$/);
    const step = m ? P(m[1]) : "Checks";
    const text = slideMarkdown(m ? m[2] : raw);
    const last = groups[groups.length - 1];
    if (last && last.step === step) last.checks.push(text);
    else groups.push({ step, checks: [text] });
  }
  return groups;
}

function drawValidation(deck, lab, seen) {
  const style = labStyle(deck);
  const groups = groupChecks(lab.validation);
  if (!groups.length) return;
  const avail = BODY_BOTTOM - 1180000;
  // `availPx` is the room under the title: the nominal one for working out how many steps fit a slide, and the real one (a title
  // that wraps to two lines pushes the cards down) for drawing them, so the last row never runs into the footer.
  const gridSpecs = (page, availPx = avail) => {
    const cols = columns(MARGIN, CONTENT_W, Math.min(2, page.length));
    const rows = Math.ceil(page.length / 2);
    const rowH = Math.floor((availPx - GAP * (rows - 1)) / rows);
    return page.map((gr, i) => ({
      name: "Check Your Work Card", heading: /^checks$/i.test(gr.step) ? "The whole lab" : gr.step, headingColorHex: style.do, x: cols[i % 2].x, cx: cols[i % 2].cx, y: 0, cy: rowH, maxBodyPt: rows === 1 ? 22 : 17, stripeHex: style.do, fillHex: B.blendHex(style.do, "FFFFFF", 0.94), borderHex: B.blendHex(style.do, "FFFFFF", 0.75),
      paragraphs: gr.checks.map((c) => para(c, { sizePt: 14, bulletChar: "☐", bulletColorHex: style.do, spaceAfterPt: 8 })),
    }));
  };
  // Four steps to a slide while every card holds its checks at 13 pt or more; fewer when the checks are long.
  const pages = [];
  for (let i = 0; i < groups.length;) {
    let take = Math.min(4, groups.length - i);
    while (take > 1 && gridSpecs(groups.slice(i, i + take)).some((s) => cardNeed(s, 13) > s.cy)) take -= 1;
    pages.push(groups.slice(i, i + take));
    i += take;
  }
  // A lone group on the last page (for example the lab's own checks) leaves that slide mostly blank: the page before gives it one.
  const lastPage = pages[pages.length - 1];
  const prevPage = pages[pages.length - 2];
  if (lastPage && lastPage.length === 1 && prevPage && prevPage.length > 2) lastPage.unshift(prevPage.pop());
  let offset = 0;
  pages.forEach((page, pi) => {
    // The lab's own checks (no step label) are not a module: they never take a module number or end a module range.
    const labChecks = (g) => /^checks$/i.test(g.step);
    const modules = page.filter((g) => !labChecks(g));
    const first = (modules[0] || page[0]).step;
    const last = (modules[modules.length - 1] || page[page.length - 1]).step;
    // "Step 3" when the label starts that way, otherwise "module 3" by position: a long module name never goes into the title.
    const short = (label, n) => { const m = /^(Step|Module|Part|Lab)\s+\d+/i.exec(label); return m ? m[0] : `module ${n}`; };
    const a = short(first, offset + 1);
    const b = short(last, offset + modules.length);
    offset += modules.length;
    const rangeText = first === last ? a : `${a} to ${b}`;
    const withLab = modules.length && modules.length < page.length;
    const checkTitle = !modules.length ? "Check your work: confirm the lab end to end" : `Check your work: confirm ${rangeText}${withLab ? " and the lab end to end" : ""}`;
    const slide = newSlide(deck, lab.labTitle, "Check your work", 2, "Validation", uniqueTitle(checkTitle, seen, `part ${pi + 1}`), style);
    const T = slide.top;
    if (page.length === 1) {
      // One group (the lab's own checks with no step label): each check is its own row.
      const rowSpecs = page[0].checks.map((c) => ({ name: "Check Your Work Card", x: MARGIN, cx: CONTENT_W, stripeHex: style.do, fillHex: B.blendHex(style.do, "FFFFFF", 0.94), borderHex: B.blendHex(style.do, "FFFFFF", 0.78), paragraphs: [para(c, { sizePt: 15, bulletChar: "☐", bulletColorHex: style.do, spaceAfterPt: 0 })] }));
      stackedCards(slide, rowSpecs, { y: T, avail: availH(slide), gap: 100000, maxPt: 20, spareCap: 0.3 });
    } else {
      const specs = gridSpecs(page, BODY_BOTTOM - T).map((s) => ({ ...s, y: T }));
      const rowH = specs[0].cy;
      specs.forEach((s, i) => { s.y = T + Math.floor(i / 2) * (rowH + GAP); });
      const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
      for (let r = 0; r < Math.ceil(specs.length / 2); r += 1) stripeCards(slide, specs.slice(r * 2, r * 2 + 2).map((s) => ({ ...s, maxBodyPt: pt })));
    }
    slide.setNotes(composeNotes({
      important: "Do not call the lab done until every box here is checked.",
      talk: ["Let us walk the checks for the whole lab.", ...page.flatMap((gr) => [`${gr.step}:`, ...gr.checks.slice(0, 2).map((c) => P(c))])],
      extras: ["If a check fails, the module that owns it is the place to start debugging."],
      question: "What if a check fails?",
      answer: "Go back to the module that owns it and repeat the numbered steps in order. Each module lists the exact setting it changed.",
      demo: "Tick two of the boxes on a real screen, out loud.",
    }));
  });
}

function drawEndToEnd(deck, lab, seen) {
  if (!lab.e2e.length) return;
  // One question that the Check your work slide already shows would make a second, mostly blank slide: the checks say it.
  if (lab.e2e.length === 1 && lab.validation.some((v) => P(v).includes(P(lab.e2e[0])))) return;
  const style = labStyle(deck);
  const slide = newSlide(deck, lab.labTitle, "End-to-end test", 2, "Test", uniqueTitle("End-to-end test: ask the published agent", seen), style);
  const specs = lab.e2e.map((q, i) => ({ name: "End To End Card", x: MARGIN, cx: CONTENT_W, stripeHex: i % 2 ? style.emphasis : style.brand, paragraphs: [para(q, { prefix: `${i + 1}  `, prefixColorHex: style.primary, sizePt: 15, spaceAfterPt: 0 })] }));
  stackedCards(slide, specs, { y: slide.top, avail: availH(slide), gap: 120000, maxPt: 20 });
  slide.setNotes(composeNotes({
    important: "Ask the finished agent real questions, and check the answers are correct, grounded, and cited.",
    talk: ["Last test, and the one that matters most.", ...lab.e2e.map((q) => P(q))],
    extras: ["If an answer is wrong, look at the module that owns that part first."],
    question: "How do I know an answer is grounded?",
    answer: "It cites a source where one applies, and the cited content matches what the agent says.",
    demo: "Ask the first question live and open the citation.",
  }));
}

function drawCleanup(deck, lab, seen) {
  if (lab.cleanup.length + Math.min(lab.related.length, 5) < 4) return;
  const style = labStyle(deck);
  const slide = newSlide(deck, lab.labTitle, "Cleanup and next", 1, "Wrap-up", uniqueTitle("Clean up, then go deeper", seen), style);
  const clean = (b) => b.replace(/^`|`$/g, "");
  const related = lab.related.slice(0, 5);
  if (lab.cleanup.length && related.length) {
    // Two columns: what to remove, then where to go next.
    const cols = columns(MARGIN, CONTENT_W, 2);
    const mk = (items, i, heading, stripeHex) => ({ name: i ? "Related Labs Card" : "Cleanup Card", heading, headingColorHex: i ? style.primary : style.watch, x: cols[i].x, y: slide.top, cx: cols[i].cx, cy: availH(slide), maxBodyPt: 17, stripeHex, paragraphs: items.map((t) => para(clean(t), { sizePt: 14, bulletChar: "•", bulletColorHex: stripeHex, spaceAfterPt: 9 })) });
    const specs = [mk(lab.cleanup, 0, "Clean up", style.watch), mk(related, 1, "Go deeper", style.brand)];
    const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
    stripeCards(slide, specs.map((s) => ({ ...s, maxBodyPt: pt })));
  } else {
    const specs = [
      ...lab.cleanup.map((b) => ({ name: "Cleanup Card", x: MARGIN, cx: CONTENT_W, stripeHex: style.watch, paragraphs: [para(`**Clean up:** ${clean(b)}`, { sizePt: 15, spaceAfterPt: 0 })] })),
      ...related.map((b) => ({ name: "Related Labs Card", x: MARGIN, cx: CONTENT_W, stripeHex: style.brand, paragraphs: [para(`**Go deeper:** ${clean(b)}`, { sizePt: 15, spaceAfterPt: 0 })] })),
    ];
    stackedCards(slide, specs, { y: slide.top, avail: availH(slide), gap: 100000, maxPt: 20, spareCap: 0.3 });
  }
  slide.setNotes(composeNotes({
    important: "Nothing in this lab needs to stay running, so clean up before you leave.",
    talk: ["Before you go, clean up.", ...lab.cleanup.map(P), lab.related.length ? `If you want to go deeper, these labs cover the same features: ${lab.related.map((r) => P(r)).join(", ")}.` : ""],
    extras: ["Keep the sample documents and test records if you plan to extend the lab; they contain no production data."],
    question: "Should I delete the agent?",
    answer: "Only if you built it just for this exercise. Unpublish it from test channels first.",
    demo: "Show where the agent is listed so people know where to find it later.",
  }));
}

function drawGlossary(deck, lab, seen) {
  if (lab.glossary.length < 4) return;
  const style = labStyle(deck);
  const cols = columns(MARGIN, CONTENT_W, 2);
  const room = BODY_BOTTOM - 1500000;
  const rowSpecs = (items) => items.map((t, i) => ({ name: "Glossary Card", x: MARGIN, cx: CONTENT_W, stripeHex: i % 2 ? style.emphasis : style.brand, paragraphs: [para(t, { sizePt: 15, spaceAfterPt: 0 })] }));
  const columnOf = (items) => ({ cx: cols[0].cx, paragraphs: items.map((t) => para(t, { sizePt: 14, spaceAfterPt: 9 })) });
  // Up to six terms stand as full-width rows; more go in two columns. A page holds as many as fit at 13 pt or more.
  const fits = (items) => (items.length <= 6 ? stackFits(rowSpecs(items), { avail: room, gap: 100000 }) : cardNeed(columnOf(items.slice(0, Math.ceil(items.length / 2))), 13) <= room && cardNeed(columnOf(items.slice(Math.ceil(items.length / 2))), 13) <= room);
  const pages = [];
  for (let i = 0; i < lab.glossary.length;) {
    let take = Math.min(12, lab.glossary.length - i);
    while (take > 1 && !fits(lab.glossary.slice(i, i + take))) take -= 1;
    pages.push(lab.glossary.slice(i, i + take));
    i += take;
  }
  // A last page of one to three terms is shared with the page before it, so no slide is nearly empty.
  while (pages.length > 1 && pages[pages.length - 1].length < 4) {
    const merged = [...pages[pages.length - 2], ...pages[pages.length - 1]];
    const half = Math.ceil(merged.length / 2);
    if (!fits(merged.slice(0, half)) || !fits(merged.slice(half))) break;
    pages.splice(pages.length - 2, 2, merged.slice(0, half), merged.slice(half));
    break;
  }
  let start = 1;
  pages.forEach((items, pi) => {
    const title = pi === 0 ? `Glossary: ${lab.glossary.length} ideas in one line each` : `Glossary, continued: ideas ${start} to ${start + items.length - 1}`;
    start += items.length;
    const slide = newSlide(deck, lab.labTitle, "Glossary", 1, "Terms", uniqueTitle(title, seen), style);
    const T = slide.top;
    if (items.length <= 6) {
      stackedCards(slide, rowSpecs(items), { y: T, avail: availH(slide), gap: 100000, maxPt: 20, spareCap: 0.3 });
    } else {
      const half = Math.ceil(items.length / 2);
      const mk = (part, i) => ({ name: "Glossary Card", x: cols[i].x, y: T, cx: cols[i].cx, cy: availH(slide), maxBodyPt: 17, stripeHex: i ? style.emphasis : style.brand, paragraphs: part.map((t) => para(t, { sizePt: 14, spaceAfterPt: 9 })) });
      const specs = [mk(items.slice(0, half), 0), mk(items.slice(half), 1)].filter((s) => s.paragraphs.length);
      const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
      stripeCards(slide, specs.map((s) => ({ ...s, maxBodyPt: pt })));
    }
    slide.setNotes(composeNotes({
      important: "Each term is one idea, and each one maps to a module.",
      talk: ["Here is the vocabulary in one line each.", ...items.slice(0, 6).map((t) => P(t))],
      extras: items.slice(6).map((t) => P(t)),
      question: "Which term should I remember first?",
      answer: "The first one, because everything else in the lab hangs off it.",
      demo: "Read two terms aloud and name the module each belongs to.",
    }));
  });
}

function drawRecap(deck, lab, ctx, seen) {
  if (!lab.complete) return;
  const style = labStyle(deck);
  const slide = newSlide(deck, lab.labTitle, "Lab recap", 1, "Lab complete", uniqueTitle(claimOf(lab.complete, { maxWords: 11, maxChars: 62 }) || "Lab complete", seen, "lab complete"), style);
  const T = slide.top;
  const intro = leadSentences(lab.complete, 200);
  const needIntro = calloutNeed({ label: "Lab complete:", text: intro, cx: CONTENT_W, pt: 16 }) + 40000;
  callout(slide, { x: MARGIN, y: T, cx: CONTENT_W, cy: needIntro, label: "Lab complete:", text: intro, toneHex: style.do, maxBodyPt: 18, name: "Lab Complete Callout" });
  const items = lab.objectives.slice(0, 8);
  if (items.length && items.length <= 4) {
    // A few modules are listed as full-width rows, so the slide is filled.
    const rowSpecs = items.map((o, i) => ({ name: "Recap Card", x: MARGIN, cx: CONTENT_W, stripeHex: i % 2 ? style.emphasis : style.brand, paragraphs: [para(`**${o.step || `Module ${i + 1}`}:** ${leadSentences(o.text, 160)}`, { sizePt: 15, spaceAfterPt: 0 })] }));
    stackedCards(slide, rowSpecs, { y: T + needIntro + GAP, avail: BODY_BOTTOM - T - needIntro - GAP, gap: 100000, maxPt: 20, spareCap: 0.4 });
  } else if (items.length) {
    const y = T + needIntro + GAP;
    const cols = columns(MARGIN, CONTENT_W, 2);
    // As many modules as fit at 13 pt or more, each with a whole-sentence reason.
    let specs = [];
    for (const [count, chars] of [[8, 110], [8, 80], [6, 80], [4, 80], [4, 50]]) {
      const list = items.slice(0, count);
      const rows = Math.ceil(list.length / 2);
      const rowH = Math.floor((BODY_BOTTOM - y - GAP * (rows - 1)) / rows);
      specs = list.map((o, i) => ({ name: "Recap Card", x: cols[i % 2].x, y: y + Math.floor(i / 2) * (rowH + GAP), cx: cols[i % 2].cx, cy: rowH, maxBodyPt: 15, stripeHex: i % 2 ? style.emphasis : style.brand, paragraphs: [para(`**${o.step || `Module ${i + 1}`}:** ${leadSentences(o.text, chars)}`, { sizePt: 13, spaceAfterPt: 0 })] }));
      if (specs.every((s) => cardNeed(s, 13) <= s.cy)) break;
    }
    const pt = Math.min(...specs.map((s) => slide.cardBodyPt(s)));
    for (let r = 0; r < Math.ceil(specs.length / 2); r += 1) stripeCards(slide, specs.slice(r * 2, r * 2 + 2).map((s) => ({ ...s, maxBodyPt: pt })));
  }
  slide.setNotes(composeNotes({
    important: "You built something real, and you can explain why each piece exists.",
    talk: ["That is the lab.", P(lab.complete), `We covered ${ctx.modules} modules in about ${ctx.total} minutes.`],
    extras: ["The next agent you design and govern will be faster, because you now know why each of these pieces exists."],
    question: "What should I do next?",
    answer: "Pick one related lab from the clean-up slide, or extend this agent with a second knowledge source.",
    demo: "Show the finished agent one last time.",
  }));
}

/** The lab-level closing slides, then one sources slide for every topic's links. */
export function appendLabClosing(deck, { postMd, labTitle }, drawSourceSlides) {
  const info = deck.labInfo;
  if (!info) return;
  const { lab, ctx } = info;
  const seen = (deck.labTitles ||= new Set());
  drawValidation(deck, lab, seen);
  drawEndToEnd(deck, lab, seen);
  drawCleanup(deck, lab, seen);
  drawGlossary(deck, lab, seen);
  drawRecap(deck, lab, ctx, seen);
  const sources = [...(deck.labSources || new Map()).values()];
  if (sources.length && drawSourceSlides) drawSourceSlides(deck, lab, sources);
}
