/**
 * Deck fidelity scorer: how close a finished .pptx is to the owner's reference decks, judged from the file alone (slide XML
 * and notes), never from the builder's intentions. Pure Node: no PowerPoint, no renderer, no network, no new dependency.
 *
 * `deck-qa.mjs` answers "is anything broken" (overflow, tiny text, overlap, alt text, contrast). This file answers "does it
 * look and read like the reference decks": the right slides in the right order, action titles that are unique, a different
 * layout from one slide to the next, slides and cards that are filled instead of half blank, real speaker notes on every
 * slide, no cut text and no raw markdown, a footer and a slide number, and a palette of one ink, one structure color,
 * one emphasis color, and the allowed role colors. The numbers come from `reference/deck-profile.json`, which was measured
 * from the four reference decks; change the profile, not the code, to move a threshold.
 *
 * `scoreDeck(buffer, { family })` returns `{ pass, score, family, slides, checks, failures, warnings, metrics }`.
 * A check is `{ rule, level, ok, passed, total, message, slides }`; `level` is "fail" (breaks the verdict) or "warn".
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZipStrict } from "./ooxml-strict.mjs";
import { parseSlide, textExtent, tableHeight } from "./deck-qa.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROFILE_PATH = path.join(here, "..", "reference", "deck-profile.json");
export const EMU_PER_IN = 914400;
const SLIDE_W = 12192000;
const SLIDE_H = 6858000;

let profileCache = null;
/** The reference profile (numbers and names measured from the reference decks). */
export function loadDeckProfile() {
  if (!profileCache) profileCache = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  return profileCache;
}

// ── Reading a deck ───────────────────────────────────────────────────────────

const words = (text) => String(text || "").split(/\s+/).filter(Boolean).length;
const hasText = (item) => item.type === "text" && item.paragraphs.some((p) => p.text.trim());
const sizeOf = (item) => Math.max(0, ...item.paragraphs.flatMap((p) => p.runs.map((r) => r.sizePt)));
const textOf = (item) => item.paragraphs.map((p) => p.text).filter(Boolean).join(" ");
const decode = (t) => String(t).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, "&");

function notesText(zip, number) {
  const xml = zip.entries.get(`ppt/notesSlides/notesSlide${number}.xml`)?.toString("utf8");
  if (!xml) return "";
  const shapes = [...xml.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)].map((m) => m[1]);
  const body = shapes.filter((s) => /<p:ph\b[^>]*type="body"/.test(s));
  const pick = body.length ? body : shapes.filter((s) => !/<p:ph\b[^>]*type="(sldNum|sldImg|hdr|ftr|dt)"/.test(s));
  return pick
    .map((s) => s.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, ""))
    .flatMap((s) => [...s.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map((p) => [...p[1].matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)].map((t) => decode(t[1])).join("")))
    .join("\n")
    .trim();
}

const IS_UPPER = (text) => /[A-Z]/.test(text) && text === text.toUpperCase();

/** One slide read into a model the checks can use: title, eyebrow, footer, number, words, cards, notes. */
export function readSlideModel(xml, number, notes, { first = false } = {}) {
  const { items, bg } = parseSlide(xml);
  const texts = items.filter(hasText);
  const footerTop = 6.7 * EMU_PER_IN;
  const isFooterZone = (t) => t.y >= footerTop && sizeOf(t) <= 11.5 && t.cy <= 0.6 * EMU_PER_IN;
  const numberText = (t) => t.slideNumberField || /^(slide\s*)?\d{1,3}(\s*(of|\/)\s*\d{1,3})?$/i.test(textOf(t).trim());
  const slideNumber = items.find((i) => i.type === "text" && (i.slideNumberField || (isFooterZone(i) && hasText(i) && numberText(i)) || /slide (number|counter)/i.test(i.name)));
  const footer = texts.find((t) => isFooterZone(t) && !numberText(t) && textOf(t).trim().length > 3);

  const placeholderTitle = texts.find((t) => /^(title|ctrTitle)$/.test(t.phType));
  const upper = texts.filter((t) => !isFooterZone(t) && t !== slideNumber);
  let title = placeholderTitle;
  if (!title) {
    const pool = first ? upper : upper.filter((t) => t.y < 1.55 * EMU_PER_IN);
    title = pool.filter((t) => sizeOf(t) >= 22).sort((a, b) => sizeOf(b) - sizeOf(a) || a.y - b.y)[0];
    // Lab decks set their titles at 18 to 21 pt; take the largest mixed-case line near the top.
    if (!title) title = pool.filter((t) => sizeOf(t) >= 16 && !IS_UPPER(textOf(t).trim())).sort((a, b) => sizeOf(b) - sizeOf(a) || a.y - b.y)[0];
  }
  const eyebrow = upper
    .filter((t) => t !== title && sizeOf(t) <= 14.5 && IS_UPPER(textOf(t).trim()) && textOf(t).trim().length <= 70)
    .filter((t) => (title ? t.y < title.y + 1 || first : t.y < 1 * EMU_PER_IN))
    .sort((a, b) => a.y - b.y || a.x - b.x)[0];

  const tableCells = items.filter((i) => i.type === "table").flatMap((t) => t.cells.map((c) => c.paragraphs));
  const visibleTexts = texts.filter((t) => t !== footer && t !== slideNumber);
  const paragraphs = [...visibleTexts.flatMap((t) => t.paragraphs), ...tableCells.flat()].filter((p) => p.text.trim());
  const allText = paragraphs.map((p) => p.text).join("\n");
  const sized = paragraphs.flatMap((p) => p.runs.map((r) => ({ size: r.sizePt, chars: r.text.length, font: r.font, color: r.color, bold: r.bold })));
  const titleSize = title ? sizeOf(title) : 0;
  return {
    number,
    bg,
    items,
    title,
    titleText: title ? textOf(title).trim() : "",
    titleSize,
    eyebrow,
    eyebrowText: eyebrow ? textOf(eyebrow).trim() : "",
    footer,
    slideNumber,
    words: words(allText),
    allText,
    paragraphs,
    runs: sized,
    notes,
    notesWords: words(notes),
    pictures: items.filter((i) => i.type === "pic" && !i.decorative).length,
    tables: items.filter((i) => i.type === "table").length,
    first,
    dark: luminanceOf(bg) < 0.12,
  };
}

function luminanceOf(hex) {
  const c = [0, 2, 4].map((i) => parseInt(String(hex || "FFFFFF").slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Read every slide of a deck buffer. */
export function readDeck(buffer) {
  const zip = readZipStrict(buffer, { opc: false });
  const names = [...zip.entries.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const slides = names.map((name, index) => {
    const number = Number(name.match(/\d+/)[0]);
    return readSlideModel(zip.entries.get(name).toString("utf8"), number, notesText(zip, number), { first: index === 0 });
  });
  return { slides };
}

// ── Roles: which job a slide does ─────────────────────────────────────────────

const ROLE_TESTS = [
  ["check", /check (your )?understanding|knowledge check|quiz|test yourself/i],
  ["verify", /check your work|verify your (work|result)|what you should see/i],
  ["sources", /^(sources|references|learn more|microsoft learn)\b|\bsources\b/i],
  ["agenda", /\bagenda\b|how we will spend|the plan\b/i],
  ["why", /why (it|this) matters|what you will (take away|learn|be able)|learning objectives/i],
  ["takeaways", /takeaways?|wrap-?up|summary/i],
  ["nextSteps", /next steps?|next labs?|what('| i)?s next|your next step|continue with lab/i],
  ["scenario", /scenario|use case|case study|customer story/i],
  ["demo", /\bdemo\b|walkthrough|hands-on|live (demo|build)/i],
  ["pitfalls", /pitfalls?|best practices|do and avoid|do \/ avoid|mistakes to avoid/i],
  ["troubleshooting", /troubleshoot|symptom|likely cause/i],
  ["divider", /where we are/i],
];

export const MINUTES = /\b\d+(?:\.\d+)?\s*(?:min|minutes)\b/gi;

/** The roles one slide plays, from its eyebrow, its title, and (for a few) its text. */
export function rolesOf(slide) {
  const roles = new Set();
  if (slide.first) roles.add("cover");
  const label = `${slide.eyebrowText} ${slide.titleText}`;
  for (const [role, re] of ROLE_TESTS) if (re.test(label)) roles.add(role);
  const minuteHits = (slide.allText.match(MINUTES) || []).length + slide.paragraphs.filter((p) => /^\d+(\.\d+)?$/.test(p.text.trim())).length;
  if (!slide.first && (roles.has("agenda") || (slide.paragraphs.filter((p) => /^\d+(\.\d+)?\s*min$/i.test(p.text.trim())).length >= 3) || (/\b(block|section)\b/i.test(slide.allText) && /\bmin\b/i.test(slide.allText) && /\btotal\b/i.test(slide.allText) && minuteHits >= 4))) roles.add("minutes");
  if (!slide.first && /by the end[^.\n]{0,50}\byou (can|will be able)|you will be able to\b/i.test(slide.allText)) {
    roles.add("why");
    roles.add("outcomes");
  }
  if (/by the end|you can\b|you will be able|learning objectives|outcomes/i.test(slide.allText) && roles.has("why")) roles.add("outcomes");
  if (/accuracy|validated against|checked against|last checked/i.test(slide.allText)) roles.add("accuracy");
  return roles;
}

// ── Titles ───────────────────────────────────────────────────────────────────

const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * A title that is only a slot label plus the topic name ("Why it matters: Create an agent", "Create an agent - Core Concepts
 * and How It Works") says nothing the slide does not already say. `labels` are the slot labels of the generic layouts.
 */
export function isLabelTitle(title, labels, deckTopic = "") {
  const t = normTitle(title);
  if (!t) return true;
  const topic = normTitle(deckTopic);
  const parts = title.split(/\s*(?::|\u2014|\u2013| - )\s*/).map(normTitle).filter(Boolean);
  if (parts.length >= 2) {
    const [a, b] = [parts[0], parts.slice(1).join(" ")];
    const generic = (x) => labels.some((l) => x === l || x.startsWith(`${l} `) || x.endsWith(` ${l}`) || x.replace(/\s*\(\d+ of \d+\)$/, "") === l);
    if (generic(a) && (!b || b === topic || b.split(" ").length <= 4 && topic && (topic.includes(b) || b.includes(topic)))) return true;
    if (generic(b) && (a === topic || (topic && (topic.includes(a) || a.includes(topic))))) return true;
    if (generic(a) && generic(b)) return true;
  }
  return labels.some((l) => t === l);
}

// ── Geometry: fill, cards, layout ─────────────────────────────────────────────

const CELL = 0.1 * EMU_PER_IN;

function contentBox(profile) {
  const g = profile.geometry;
  return { x0: g.contentLeftIn * EMU_PER_IN, x1: g.contentRightIn * EMU_PER_IN, y0: g.contentTopIn * EMU_PER_IN, y1: g.contentBottomIn * EMU_PER_IN };
}

/** Items that are part of the slide's content: not the title, eyebrow, footer, number, or the full-slide background. */
function contentItems(slide) {
  const skip = new Set([slide.title, slide.eyebrow, slide.footer, slide.slideNumber]);
  return slide.items.filter((i) => !skip.has(i) && !i.decorative && !(i.type === "text" && i.cx > SLIDE_W * 0.97 && i.cy > SLIDE_H * 0.97));
}

const rectOf = (i) => ({ x: i.x, y: i.y, r: i.x + i.cx, b: i.y + i.cy });
const inside = (p, r) => p.x >= r.x && p.x <= r.r && p.y >= r.y && p.y <= r.b;

/**
 * Cards: filled shapes big enough to hold a heading and some text. For each, how much of it is left empty below (or around)
 * its text. A card that holds a picture or a diagram is not judged by its text.
 */
export function findCards(slide, profile) {
  const minW = profile.geometry.cardMinWidthIn * EMU_PER_IN;
  const minH = profile.geometry.cardMinHeightIn * EMU_PER_IN;
  // A card is often a shape with no text of its own that is marked decorative (a white panel behind a text box), so the
  // decorative mark does not take a shape out of this count; the title, eyebrow, and footer still do.
  const skip = new Set([slide.title, slide.eyebrow, slide.footer, slide.slideNumber]);
  const items = slide.items.filter((i) => !skip.has(i) && !(i.type === "text" && i.cx > SLIDE_W * 0.97 && i.cy > SLIDE_H * 0.97));
  const texts = items.filter((i) => hasText(i));
  const cards = [];
  for (const shape of items) {
    if (shape.type !== "text" || !shape.fill || shape.cx < minW || shape.cy < minH) continue;
    if (shape.fill === slide.bg && !shape.paragraphs.some((p) => p.text.trim())) continue;
    if (shape.cx > SLIDE_W * 0.9 && shape.cy > SLIDE_H * 0.7) continue;
    const r = rectOf(shape);
    const inner = texts.filter((t) => t === shape || inside({ x: t.x + t.cx / 2, y: t.y + t.cy / 2 }, r));
    const hasPicture = items.some((i) => (i.type === "pic" || i.type === "table") && inside({ x: i.x + i.cx / 2, y: i.y + i.cy / 2 }, r));
    if (!inner.length || hasPicture) continue;
    const extents = inner.map((t) => textExtent(t));
    const top = Math.min(r.y, ...extents.map((e) => e.y));
    const bottom = Math.max(...extents.map((e) => e.b));
    const textH = Math.max(0, bottom - Math.min(...extents.map((e) => e.y)));
    const anchoredMiddle = inner.length === 1 && inner[0] === shape && shape.anchor === "ctr";
    const used = anchoredMiddle ? textH : Math.max(0, bottom - r.y);
    const empty = Math.max(0, Math.min(1, 1 - used / Math.max(1, shape.cy)));
    cards.push({ name: shape.name, x: shape.x, y: shape.y, cx: shape.cx, cy: shape.cy, empty, top });
  }
  return cards;
}

/** How much of the content box has something in it, how far down the content reaches, and the biggest blank rectangle. */
export function measureFill(slide, profile) {
  const box = contentBox(profile);
  const cols = Math.ceil((box.x1 - box.x0) / CELL);
  const rows = Math.ceil((box.y1 - box.y0) / CELL);
  const grid = Array.from({ length: rows }, () => new Uint8Array(cols));
  const mark = (x, y, r, b) => {
    const c0 = Math.max(0, Math.floor((x - box.x0) / CELL));
    const c1 = Math.min(cols - 1, Math.ceil((r - box.x0) / CELL) - 1);
    const r0 = Math.max(0, Math.floor((y - box.y0) / CELL));
    const r1 = Math.min(rows - 1, Math.ceil((b - box.y0) / CELL) - 1);
    for (let row = r0; row <= r1; row += 1) for (let col = c0; col <= c1; col += 1) grid[row][col] = 1;
  };
  const pad = 0.1 * EMU_PER_IN;
  let lowest = box.y0;
  const items = contentItems(slide).filter((i) => i.y + i.cy <= SLIDE_H && i.y >= 0.9 * EMU_PER_IN);
  for (const item of items) {
    if (item.type === "pic" || item.type === "table") {
      const height = item.type === "table" ? tableHeight(item) : item.cy;
      mark(item.x, item.y, item.x + item.cx, item.y + height);
      lowest = Math.max(lowest, item.y + height);
    } else if (hasText(item)) {
      const e = textExtent(item);
      mark(item.x, e.y - pad, item.x + item.cx, e.b + pad);
      lowest = Math.max(lowest, e.b);
    }
  }
  let covered = 0;
  for (const row of grid) for (const v of row) covered += v;
  // Largest empty rectangle by the histogram method.
  const heights = new Array(cols).fill(0);
  let best = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) heights[col] = grid[row][col] ? 0 : heights[col] + 1;
    const stack = [];
    for (let col = 0; col <= cols; col += 1) {
      const h = col === cols ? 0 : heights[col];
      let start = col;
      while (stack.length && stack[stack.length - 1].h >= h) {
        const top = stack.pop();
        best = Math.max(best, top.h * (col - top.start));
        start = top.start;
      }
      stack.push({ h, start });
    }
  }
  return { fill: covered / (rows * cols), reach: Math.max(0, Math.min(1, (lowest - box.y0) / (box.y1 - box.y0))), largestEmpty: best / (rows * cols) };
}

/** A coarse description of how a slide is composed: the big blocks, on a coarse grid. Two slides alike share most tokens. */
export function layoutSignature(slide) {
  const tokens = new Set();
  const qx = (v) => Math.round(v / (1.0 * EMU_PER_IN));
  const qy = (v) => Math.round(v / (0.9 * EMU_PER_IN));
  for (const i of contentItems(slide)) {
    const big = i.cx >= 0.9 * EMU_PER_IN && i.cy >= 0.4 * EMU_PER_IN;
    if (!big || i.y < 1 * EMU_PER_IN || i.y > 6.9 * EMU_PER_IN) continue;
    const kind = i.type === "pic" ? "pic" : i.type === "table" ? "tbl" : i.fill ? "box" : hasText(i) && textOf(i).length > 40 ? "txt" : null;
    if (!kind) continue;
    tokens.add(`${kind}:${qx(i.x)}:${qy(i.y)}:${qx(i.cx)}:${qy(i.cy)}`);
  }
  return tokens;
}

export function layoutSimilarity(a, b) {
  if (!a.size && !b.size) return 1;
  let both = 0;
  for (const t of a) if (b.has(t)) both += 1;
  return both / (a.size + b.size - both || 1);
}

// ── Palette ──────────────────────────────────────────────────────────────────

function hsl(hex) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l };
}

/** Distinct strong hue families among the colors the slides use (tints, grays, and near-black inks do not count). */
export function paletteFamilies(slides, profile) {
  const used = new Map();
  const add = (hex, weight) => {
    if (!hex || !/^[0-9A-F]{6}$/i.test(hex)) return;
    const key = hex.toUpperCase();
    used.set(key, (used.get(key) || 0) + weight);
  };
  for (const s of slides) {
    for (const i of s.items) {
      if (i.type === "text" && i.fill) add(i.fill, Math.max(1, (i.cx * i.cy) / 1e9));
      if (i.type === "text") for (const p of i.paragraphs) for (const r of p.runs) add(r.color, Math.max(1, r.text.length / 20));
    }
  }
  const buckets = new Map();
  const { minSaturation, maxLightness, minLightness } = profile.palette.strongColor;
  for (const [hex, weight] of used) {
    const { h, s, l } = hsl(hex);
    if (s < minSaturation || l > maxLightness || l < minLightness) continue;
    const family = Math.floor(((h + 15) % 360) / 30);
    buckets.set(family, (buckets.get(family) || 0) + weight);
  }
  const total = [...buckets.values()].reduce((a, b) => a + b, 0) || 1;
  // A family that carries under the share is a stray color, not part of the palette.
  return [...buckets.entries()].filter(([, w]) => w / total >= profile.palette.minFamilyShare).map(([f]) => f).sort((a, b) => a - b);
}

// ── The checks ───────────────────────────────────────────────────────────────

const percentile = (values, p) => {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return 0;
  return v[Math.min(v.length - 1, Math.max(0, Math.round((v.length - 1) * p)))];
};

/**
 * Score one deck. `family` is "training" (a pre-lab concept deck) or "lab" (a lab deck with screenshots); it picks the roles
 * the deck must contain. `deckTopic` helps spot "Section: Topic" titles; when absent it is read from the cover.
 */
export function scoreDeck(buffer, { family = "training", deckTopic = "", profile = loadDeckProfile() } = {}) {
  const deck = typeof buffer === "object" && buffer?.slides ? buffer : readDeck(buffer);
  const slides = deck.slides;
  const fam = profile.families[family] || profile.families.training;
  const t = profile.thresholds;
  const checks = [];
  const content = slides.filter((s) => !s.first);
  const lastSlide = slides[slides.length - 1];
  const topic = deckTopic || slides[0]?.titleText || "";
  const add = (rule, level, passed, total, message, where = []) =>
    checks.push({ rule, level, ok: passed === total, passed, total, message, slides: where });

  // 1. Required roles.
  const roles = slides.map((s) => rolesOf(s));
  const have = (role) => roles.some((r) => r.has(role));
  const missing = fam.requiredRoles.filter((role) => !have(role));
  add("roles", "fail", fam.requiredRoles.length - missing.length, fam.requiredRoles.length, missing.length ? `missing slide role(s): ${missing.join(", ")}` : "every required slide role is present");
  if (fam.orderedRoles?.length) {
    const positions = fam.orderedRoles.map((role) => roles.findIndex((r) => r.has(role)));
    const known = positions.filter((p) => p >= 0);
    const inOrder = known.every((p, i) => i === 0 || p >= known[i - 1]);
    add("role-order", "warn", inOrder ? 1 : 0, 1, inOrder ? "the required slides come in the reference order" : `the required slides are out of order (${fam.orderedRoles.filter((_, i) => positions[i] >= 0).join(" > ")})`);
  }

  // 2. Titles: present, unique, not a label.
  const titleless = content.filter((s) => !s.titleText);
  add("title-present", "fail", content.length - titleless.length, content.length, titleless.length ? `${titleless.length} slide(s) have no readable title` : "every slide has a title", titleless.map((s) => s.number));
  const seen = new Map();
  for (const s of content) {
    const key = normTitle(s.titleText);
    if (key) seen.set(key, [...(seen.get(key) || []), s.number]);
  }
  const duplicates = [...seen.values()].filter((n) => n.length > 1);
  const dupSlides = duplicates.flat();
  add("title-unique", "fail", content.length - dupSlides.length, content.length, duplicates.length ? `repeated title(s): ${duplicates.slice(0, 3).map((n) => `"${slides.find((s) => s.number === n[0]).titleText}" x${n.length}`).join("; ")}` : "every title is unique", dupSlides);
  const roleTitles = new Set(profile.titles.roleTitles.map(normTitle));
  const isRoleTitle = (s) => roleTitles.has(normTitle(s.titleText)) || [...roles[slides.indexOf(s)]].some((r) => ["check", "sources", "agenda"].includes(r));
  // Several slides that share a title once the topic name is taken out ("X: Essential Topic Takeaways" seven times) are one label.
  const topicPattern = normTitle(topic) ? new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const stems = new Map();
  for (const s of content) {
    // A numbered series ("Sources (1 of 2)") repeats its title by design; the slides of a series are told apart by their number.
    if (/\(\d+ of \d+\)\s*$/.test(s.titleText)) continue;
    const stem = normTitle(topicPattern ? s.titleText.replace(topicPattern, "") : s.titleText).replace(/\b\d+ of \d+\b/g, "").replace(/\s+/g, " ").trim();
    if (stem.length > 3) stems.set(stem, [...(stems.get(stem) || []), s.number]);
  }
  const repeatedStems = [...stems.entries()].filter(([, n]) => n.length > 1);
  const labelTitles = content.filter((s) => !isRoleTitle(s) && isLabelTitle(s.titleText, profile.titles.slotLabels, topic));
  const weak = new Set([...labelTitles.map((s) => s.number), ...repeatedStems.flatMap(([, n]) => n)]);
  const weakParts = [];
  if (labelTitles.length) weakParts.push(`${labelTitles.length} title(s) are only a slot label plus the topic, such as "${labelTitles[0].titleText}"`);
  if (repeatedStems.length) weakParts.push(`the title stem "${repeatedStems[0][0]}" repeats on ${repeatedStems[0][1].length} slides`);
  add("title-action", "fail", content.length - weak.size, content.length, weakParts.length ? weakParts.join("; ") : "titles say something", [...weak]);
  const shortTitles = content.filter((s) => s.titleText && words(s.titleText) < t.minTitleWords && !isRoleTitle(s));
  add("title-length", "warn", content.length - shortTitles.length, content.length, shortTitles.length ? `${shortTitles.length} title(s) under ${t.minTitleWords} words: ${shortTitles.slice(0, 3).map((s) => `"${s.titleText}"`).join(", ")}` : "titles are long enough to carry a claim", shortTitles.map((s) => s.number));

  // 3. Layout variety.
  const signatures = content.map((s) => layoutSignature(s));
  let longest = 1;
  let run = 1;
  const runSlides = [];
  for (let i = 1; i < signatures.length; i += 1) {
    if (layoutSimilarity(signatures[i - 1], signatures[i]) >= t.sameLayoutSimilarity) {
      run += 1;
      if (run > t.maxSameLayoutInRow) runSlides.push(content[i].number);
    } else run = 1;
    longest = Math.max(longest, run);
  }
  add("layout-variety", "fail", longest <= t.maxSameLayoutInRow ? 1 : 0, 1, longest <= t.maxSameLayoutInRow ? `no more than ${t.maxSameLayoutInRow} similar layouts in a row` : `${longest} slides in a row share one layout`, runSlides);
  const distinct = new Set(signatures.map((sig) => [...sig].sort().join("|"))).size;
  const variety = content.length ? distinct / content.length : 1;
  add("layout-mix", "warn", variety >= t.minDistinctLayoutShare ? 1 : 0, 1, `${Math.round(variety * 100)}% of the content slides have their own composition (the reference decks are above ${Math.round(t.minDistinctLayoutShare * 100)}%)`);

  // 4. Fill: slides and cards. A section divider only marks where the session is, and an agenda is as full as the session has parts
  // (a one-topic lab has three rows), so neither is held to the fill rule; the visual gate still judges how they look.
  const fills = content.filter((s) => !["divider", "agenda"].some((role) => rolesOf(s).has(role))).map((s) => ({ s, ...measureFill(s, profile) }));
  const sparse = fills.filter((f) => f.fill < t.minSlideFill || f.largestEmpty > t.maxLargestEmpty);
  add("slide-fill", "fail", fills.length - sparse.length, fills.length, sparse.length ? `${sparse.length} slide(s) are mostly blank (content fills under ${Math.round(t.minSlideFill * 100)}% of the area, or one blank block takes over ${Math.round(t.maxLargestEmpty * 100)}%)` : "slides are filled", sparse.map((f) => f.s.number));
  const avgFill = fills.length ? fills.reduce((a, f) => a + f.fill, 0) / fills.length : 1;
  add("deck-fill", "warn", avgFill >= t.minAverageFill ? 1 : 0, 1, `average fill ${Math.round(avgFill * 100)}% (the reference decks are above ${Math.round(t.minAverageFill * 100)}%)`);
  const cardRows = content.flatMap((s) => findCards(s, profile).map((c) => ({ s, ...c })));
  const emptyCards = cardRows.filter((c) => c.empty > t.maxCardEmpty);
  const hollowCards = cardRows.filter((c) => c.empty > t.hollowCardEmpty);
  const cardAverage = cardRows.length ? cardRows.reduce((a, c) => a + c.empty, 0) / cardRows.length : 0;
  const hollowShare = cardRows.length ? hollowCards.length / cardRows.length : 0;
  const cardsOk = cardAverage <= t.maxAverageCardEmpty && hollowShare <= t.maxHollowCardShare;
  add("card-fill", "fail", cardsOk ? cardRows.length : cardRows.length - hollowCards.length, cardRows.length, cardsOk ? `cards are filled (${Math.round(cardAverage * 100)}% empty on average; ${emptyCards.length} of ${cardRows.length} over ${Math.round(t.maxCardEmpty * 100)}%)` : `cards are mostly empty: ${Math.round(cardAverage * 100)}% empty on average (limit ${Math.round(t.maxAverageCardEmpty * 100)}%), ${hollowCards.length} of ${cardRows.length} more than ${Math.round(t.hollowCardEmpty * 100)}% empty (limit ${Math.round(t.maxHollowCardShare * 100)}% of cards)`, cardsOk ? [] : [...new Set(hollowCards.map((c) => c.s.number))]);
  checks[checks.length - 1].ok = cardsOk;

  // 5. Words per slide.
  const wordRows = content.map((s) => ({ s, w: s.words }));
  const wordy = wordRows.filter((r) => r.w > t.maxWordsPerSlide);
  const thin = wordRows.filter((r) => r.w < t.minWordsPerSlide);
  add("words-band", "fail", content.length - wordy.length - thin.length, content.length, wordy.length || thin.length ? `${wordy.length} slide(s) over ${t.maxWordsPerSlide} words, ${thin.length} under ${t.minWordsPerSlide}` : "every slide is inside the word band", [...wordy, ...thin].map((r) => r.s.number));
  const avgWords = content.length ? wordRows.reduce((a, r) => a + r.w, 0) / content.length : 0;
  add("words-average", "warn", avgWords >= t.averageWords[0] && avgWords <= t.averageWords[1] ? 1 : 0, 1, `${Math.round(avgWords)} words per slide on average (the reference band is ${t.averageWords[0]} to ${t.averageWords[1]})`);

  // 6. Speaker notes.
  const noNotes = slides.filter((s) => !s.notes);
  const minNotes = (s) => (roles[slides.indexOf(s)].has("sources") ? t.minNotesWordsSources : t.minNotesWords);
  const shortNotes = slides.filter((s) => s.notes && s.notesWords < minNotes(s));
  add("notes", "fail", slides.length - noNotes.length - shortNotes.length, slides.length, noNotes.length || shortNotes.length ? `${noNotes.length} slide(s) without notes, ${shortNotes.length} with fewer than ${t.minNotesWords} words` : "every slide has real speaker notes", [...noNotes, ...shortNotes].map((s) => s.number));
  const longNotes = slides.filter((s) => s.notesWords > t.maxNotesWords);
  add("notes-band", "warn", slides.length - longNotes.length, slides.length, longNotes.length ? `${longNotes.length} slide(s) with notes over ${t.maxNotesWords} words` : "notes length is inside the band", longNotes.map((s) => s.number));

  // 7. Cut text, raw markdown, and link syntax.
  const cut = [];
  const raw = [];
  const rawRules = [/\[[^\]\n]{1,120}\]\((?:https?:|\/|#)[^)\n]*\)/, /\bRead from \[/i, /\*\*[^*\n]{1,80}\*\*/, /(^|\n)#{1,6}\s+\S/, /`[^`\n]{1,80}`/, /\(\s*https?:\/\/[^)\s]+\s*\)/];
  for (const s of slides) {
    const isSources = rolesOf(s).has("sources");
    // A question on a quiz slide may end in "..." because its answer options finish the sentence; that is not cut text.
    const isQuiz = rolesOf(s).has("check");
    for (const p of s.paragraphs) {
      const text = p.text.trim();
      const mono = p.runs.every((r) => /consolas|courier|mono/i.test(r.font || ""));
      if (text.length >= t.cutEllipsisMinChars && /(?:\u2026|\.\.\.)$/.test(text) && !mono && !isQuiz) cut.push(s.number);
      if (!(isSources && /^https?:\/\//.test(text)) && rawRules.some((re) => re.test(text))) raw.push(s.number);
    }
  }
  add("no-cut-text", "fail", slides.length - new Set(cut).size, slides.length, cut.length ? `text cut with an ellipsis on ${new Set(cut).size} slide(s)` : "no text is cut with an ellipsis", [...new Set(cut)]);
  add("no-raw-markup", "fail", slides.length - new Set(raw).size, slides.length, raw.length ? `raw markdown or link syntax on ${new Set(raw).size} slide(s)` : "no raw markdown or link syntax on a slide", [...new Set(raw)]);

  // 8. Footer and slide number.
  const noFooter = slides.filter((s) => !s.footer);
  const noNumber = content.filter((s) => !s.slideNumber);
  add("footer", "fail", slides.length - noFooter.length, slides.length, noFooter.length ? `${noFooter.length} slide(s) without a footer line` : "every slide has a footer line", noFooter.map((s) => s.number));
  add("slide-number", "fail", content.length - noNumber.length, content.length, noNumber.length ? `${noNumber.length} slide(s) without a slide number` : "every content slide has a slide number", noNumber.map((s) => s.number));

  // 9. Type: title size, body size, fonts.
  const titleBad = content.filter((s) => s.titleText && (s.titleSize < t.titlePt[0] || s.titleSize > t.titlePt[1]));
  add("title-size", "warn", content.length - titleBad.length, content.length, titleBad.length ? `${titleBad.length} title(s) outside ${t.titlePt[0]} to ${t.titlePt[1]} pt` : "titles are set at the reference size", titleBad.map((s) => s.number));
  const fonts = new Set(slides.flatMap((s) => s.runs.map((r) => r.font).filter(Boolean)));
  const allowedFonts = new Set(profile.fonts.allowed.map((f) => f.toLowerCase()));
  const brandFonts = [...fonts].filter((f) => !allowedFonts.has(f.toLowerCase()));
  add("fonts", "warn", brandFonts.length <= profile.fonts.maxExtra ? 1 : 0, 1, brandFonts.length > profile.fonts.maxExtra ? `${fonts.size} typefaces in use (${[...fonts].join(", ")})` : "typefaces are the reference set or one brand font");

  // 10. Palette.
  const families = paletteFamilies(slides, profile);
  add("palette", "warn", families.length <= profile.palette.maxStrongFamilies ? 1 : 0, 1, `${families.length} strong hue families in use (the reference decks use up to ${profile.palette.maxStrongFamilies})`);

  // 11. Pictures: the training family has none (native shapes only).
  if (fam.noPictures) {
    const pics = slides.filter((s) => s.pictures > 0);
    add("native-shapes", "warn", slides.length - pics.length, slides.length, pics.length ? `${pics.length} slide(s) use pictures where native shapes belong` : "everything is a native, editable shape", pics.map((s) => s.number));
  }

  // 12. Accuracy note carries a date.
  const sourcesSlide = slides.find((s) => rolesOf(s).has("sources"));
  if (fam.requiredRoles.includes("accuracy") && sourcesSlide) {
    const dated = /(?:\b20\d{2}-\d{2}-\d{2}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2}\b)/.test(slides.filter((s) => rolesOf(s).has("accuracy")).map((s) => s.allText).join(" "));
    add("accuracy-date", "fail", dated ? 1 : 0, 1, dated ? "the accuracy note carries a validation date" : "the accuracy note has no validation date");
  }

  const failures = checks.filter((c) => !c.ok && c.level === "fail");
  const warnings = checks.filter((c) => !c.ok && c.level === "warn");
  const score = Math.round((checks.reduce((a, c) => a + (c.total ? c.passed / c.total : 1) * (c.level === "fail" ? 2 : 1), 0) / checks.reduce((a, c) => a + (c.level === "fail" ? 2 : 1), 0)) * 100);
  return {
    family,
    pass: failures.length === 0,
    score,
    slides: slides.length,
    checks,
    failures,
    warnings,
    metrics: {
      averageFill: avgFill,
      slideFills: fills.map((f) => ({ slide: f.s.number, fill: Number(f.fill.toFixed(3)), reach: Number(f.reach.toFixed(3)), largestEmpty: Number(f.largestEmpty.toFixed(3)) })),
      cards: cardRows.length,
      emptyCards: emptyCards.length,
      cardEmptyP90: Number(percentile(cardRows.map((c) => c.empty), 0.9).toFixed(3)),
      averageWords: Math.round(avgWords),
      wordsRange: content.length ? [Math.min(...wordRows.map((r) => r.w)), Math.max(...wordRows.map((r) => r.w))] : [0, 0],
      notesWordsRange: slides.length ? [Math.min(...slides.map((s) => s.notesWords)), Math.max(...slides.map((s) => s.notesWords))] : [0, 0],
      distinctLayoutShare: Number(variety.toFixed(3)),
      longestSameLayoutRun: longest,
      strongHueFamilies: families.length,
      titles: content.map((s) => s.titleText),
      lastSlideRoles: lastSlide ? [...rolesOf(lastSlide)] : [],
    },
  };
}

/** Which family a deck on disk belongs to: by its folder or file name, then by whether it carries screenshots. A short training deck (a foundations deck, or a topic only Learn describes) has no quiz slide. */
export function guessFamily(file, deck) {
  const p = String(file).toLowerCase().replace(/\\/g, "/");
  if (/\/topics\//.test(p)) return "lab";
  const training = /\/training\//.test(p) || /training deck/.test(path.basename(p)) || !deck.slides.some((s) => s.pictures > 0);
  if (!training) return "lab";
  const hasQuiz = deck.slides.some((s) => rolesOf(s).has("check"));
  return !hasQuiz && deck.slides.length <= 12 ? "training-short" : "training";
}

/** One line per failed or warned check, for a console or a test message. */
export function formatFidelity(result, { warnings = true } = {}) {
  const lines = [`fidelity ${result.score}/100 (${result.family}, ${result.slides} slides): ${result.pass ? "PASS" : "FAIL"}`];
  for (const c of result.checks) {
    if (c.ok) continue;
    if (c.level === "warn" && !warnings) continue;
    const where = c.slides?.length ? ` [slides ${c.slides.slice(0, 12).join(", ")}${c.slides.length > 12 ? ", ..." : ""}]` : "";
    lines.push(`  ${c.level === "fail" ? "FAIL" : "warn"} ${c.rule}: ${c.message}${where}`);
  }
  return lines.join("\n");
}
