/**
 * Pure content helpers for the lab decks: no XML, no drawing, no imports. They turn the lab's own text into what a slide
 * needs (clean slide text, whole sentences, takeaway titles, minute shares, speaker notes) so the drawing code only lays
 * things out and a test can check the words without opening a .pptx.
 *
 * Nothing here invents a setting or a click path: every sentence on a slide or in the notes comes from the lab's text,
 * and the few fixed phrases are plain facilitation ("Pause here and ask whether anyone sees something different").
 */

const STOP_END = new Set(["a", "an", "the", "of", "to", "in", "for", "and", "or", "with", "that", "which", "is", "are", "as", "on", "at", "by", "from", "your", "you", "can", "it", "its", "until", "unless", "before", "after", "when", "while", "if", "so", "than", "because", "but", "into", "onto", "over", "under", "about", "this", "these", "those", "their", "has", "have", "be", "will", "not", "no", "each", "every"]);
const ABBREVIATIONS = /(?:\b(?:e\.g|i\.e|vs|etc|approx|no|fig|inc|ltd|dr|mr|ms|st)\.)$/i;

/** Text for the words of a slide with every markdown token removed (links keep their label). */
export function plainOf(text) {
  return String(text ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:]|$)/g, "$1$2")
    .replace(/<[^>]+>/g, "")
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Markdown that is safe to hand to a slide paragraph: only balanced bold, inline code, and `[label](url)` links survive,
 * italic wrappers are removed (so a link inside one still works), and a stray asterisk or tag never shows on the slide.
 */
export function slideMarkdown(text) {
  let t = String(text ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s*Reused from lab\b[^.]*\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  t = t.replace(/\.,(?=\S)/g, ". ").replace(/:\.(\s|$)/g, ".$1").replace(/(?<!\.)\.\.(?!\.)/g, ".");
  if (t.split("**").length % 2 === 0) t = t.replace(/\*\*/g, "");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2");
  t = t.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:]|$)/g, "$1$2");
  t = t.replace(/(?<!\*)\*(?!\*)/g, "");
  if ((t.match(/`/g) || []).length % 2 === 1) t = t.replace(/`/g, "");
  return t.trim();
}

/** Whole sentences of a text, kept together across abbreviations such as "e.g." */
export function sentencesOf(text) {
  const src = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!src) return [];
  const raw = src.split(/(?<=[.!?])(?:\*\*)?\s+(?=(?:\*\*)?[A-Z0-9"“(\[`])/);
  const out = [];
  for (const piece of raw) {
    if (out.length && ABBREVIATIONS.test(out[out.length - 1])) out[out.length - 1] += ` ${piece}`;
    else out.push(piece);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

/** The first whole sentences of a text that fit `maxChars` (plain length); the first sentence is always kept whole. */
export function leadSentences(text, maxChars = 220) {
  const list = sentencesOf(text);
  let out = "";
  for (const s of list) {
    const next = out ? `${out} ${s}` : s;
    if (out && plainOf(next).length > maxChars) break;
    out = next;
  }
  return out;
}

export const wordCount = (text) => String(text ?? "").split(/\s+/).filter(Boolean).length;

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Drop trailing words that cannot end a phrase, and trailing punctuation. */
function trimPhrase(words) {
  const list = [...words];
  while (list.length > 1 && STOP_END.has(list[list.length - 1].toLowerCase().replace(/[^a-z]/g, ""))) list.pop();
  return list.join(" ").replace(/[\s,;:.\-–—(]+$/, "");
}

/**
 * The claim a text makes, short enough for a title: the bold lead or the part before a colon when it is brief, else the
 * first sentence cut at a clause boundary. Never an ellipsis; the whole claim is a real phrase.
 */
export function claimOf(text, { maxWords = 9, maxChars = 60 } = {}) {
  const plain = plainOf(text).replace(/^["“]|["”]$/g, "");
  if (!plain) return "";
  const colon = plain.match(/^([^:]{6,}?):\s/);
  if (colon && wordCount(colon[1]) <= maxWords && colon[1].length <= maxChars) return capitalize(colon[1].trim());
  const first = (sentencesOf(plain)[0] || plain).replace(/[.!?]+$/, "");
  const words = first.split(" ");
  if (words.length <= maxWords && first.length <= maxChars) return capitalize(first);
  const room = [];
  let used = 0;
  for (const w of words) {
    if (room.length >= maxWords || used + w.length + 1 > maxChars) break;
    room.push(w);
    used += w.length + 1;
  }
  let cut = room.join(" ");
  // Never stop between a name and its number ("Microsoft" | "365"): the number is part of the name, so the name goes too.
  if (room.length > 1 && /^\d/.test(words[room.length] || "")) cut = room.slice(0, -1).join(" ");
  const clause = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf(" - "), cut.lastIndexOf(" — "), cut.lastIndexOf(" ("));
  if (clause >= Math.floor(cut.length * 0.45)) cut = cut.slice(0, clause);
  return capitalize(trimPhrase(cut.split(" ")));
}

/** The first phrase of a step ("Sign in to Copilot Studio"), for a title or an agenda row. */
export function stepLead(stepText, maxWords = 8) {
  return claimOf(String(stepText ?? "").replace(/^\d+\.\s*/, ""), { maxWords, maxChars: 56 });
}

/** A takeaway title that is not in `seen`: the claim, else the claim with a short distinguishing tail. */
export function uniqueTitle(title, seen, fallbackTail = "") {
  let candidate = title;
  let n = 2;
  while (seen.has(candidate.toLowerCase())) {
    candidate = fallbackTail && n === 2 ? `${title}: ${fallbackTail}` : `${title} (${n})`;
    n += 1;
  }
  seen.add(candidate.toLowerCase());
  return candidate;
}

/** A line that is not worth a slide: a figure caption, a bare link, a label with no sentence, or a source line. */
export function isWeakLine(text) {
  const raw = String(text ?? "").trim();
  const plain = plainOf(raw);
  if (!plain) return true;
  if (/^\[[^\]]+\]\([^)]+\)\.?$/.test(raw)) return true;
  if (/^Figure\s+\d/i.test(plain)) return true;
  if (/^(sources|read from|steps adapted from|microsoft learn references)\b/i.test(plain)) return true;
  if (/:\s*$/.test(plain)) return true;
  if (/^(limits and gaps|availability|terminology)\b[^.]{0,60}\.?$/i.test(plain)) return true;
  return wordCount(plain) < 5;
}

/**
 * One troubleshooting bullet from the lab ("**Lead.** text") as { kind, lead, body }.
 * kind: "symptom" (something that went wrong, with its fix), "watch" (a pitfall), "warn" (a documented limit), or "tip".
 */
export function parseTroubleItem(markdown) {
  const raw = slideMarkdown(markdown);
  const m = raw.match(/^\*\*(.+?)\*\*\s*(.*)$/);
  const lead = (m ? m[1] : "").replace(/[.:]\s*$/, "").trim();
  // "**Symptom** — fix" is the catalog's own symptom and fix form.
  const dashed = Boolean(m && /^[—–-]\s+/.test(m[2]));
  const body = (m ? m[2] : raw).replace(/^[—–-]\s+/, "").trim();
  let kind = "tip";
  if (/^watch for this/i.test(lead)) kind = "watch";
  else if (/warns?\b/i.test(lead)) kind = "warn";
  else if (dashed || /does not match|doesn't match|not true yet|does not|did not|fails?|error|cannot|can't|isn't|missing|not available/i.test(lead)) kind = "symptom";
  return { kind, lead, body };
}

/** Minutes for each slide, in half-minute steps, adding up to `total` (or to one half-minute each when `total` is too small). */
export function allocateMinutes(total, weights) {
  const n = weights.length;
  if (!n) return [];
  const units = Math.max(n, Math.round(total * 2));
  const sum = weights.reduce((a, b) => a + b, 0) || n;
  const raw = weights.map((w) => ((w || 1) / sum) * units);
  const base = raw.map((r) => Math.max(1, Math.floor(r)));
  let left = units - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % n, left -= 1) base[order[k].i] += 1;
  for (let k = n - 1; left < 0 && k >= 0; k -= 1) {
    while (left < 0 && base[order[k].i] > 1) {
      base[order[k].i] -= 1;
      left += 1;
    }
  }
  return base.map((u) => u / 2);
}

export const minutesText = (m) => `${Number.isInteger(m) ? m : m.toFixed(1)} min`;

/** The minutes a lab states ("~15 min", "about 20 minutes"), else a plan from the number of steps. */
export function parseMinutes(estimatedTime, stepCount = 0) {
  const m = String(estimatedTime ?? "").match(/(\d+(?:\.\d+)?)/);
  const stated = m ? Number(m[1]) : 0;
  if (stated > 0) return stated;
  return Math.max(8, Math.round(6 + 1.5 * stepCount));
}

const FILLERS = [
  "Pause here and ask whether anyone sees something different on their screen before you move on.",
  "If you are running this in a room, walk the aisle for a minute and look at a few screens.",
  "Say the key words out loud once, slowly, so people hear them as well as read them.",
  "Keep your pace steady: it is better to leave a minute unused than to leave one person behind.",
  "Remind people that product screens change often, and that the sources slide has the current documentation.",
  "Ask for a quick thumbs up in the chat or a show of hands before you advance.",
];

/**
 * Speaker notes in the house format: "Most important point", a casual word-for-word talk track, a likely audience
 * question with its answer, and what to demo. The text is kept between `min` and `max` words by adding the slide's own
 * extra sentences first and a plain facilitation line last, and by dropping the last talk sentences when it runs long.
 */
export function composeNotes({ important, talk = [], extras = [], question, answer, demo, seed = 0, min = 150, max = 220 }) {
  const talkList = talk.filter(Boolean);
  const extraList = extras.filter(Boolean);
  const demoText = demo || "Show this slide's content on screen and let people follow along.";
  const build = (talkSentences) => [
    { heading: "Most important point:", text: important },
    { heading: "Talk track:", text: talkSentences.join(" ") },
    { heading: "Audience question:", text: `${question} Answer: ${answer}` },
    { heading: "Demo:", text: demoText },
  ];
  const words = (paragraphs) => paragraphs.reduce((sum, p) => sum + wordCount(p.heading) + wordCount(p.text), 0);
  let current = [...talkList];
  let pool = [...extraList];
  let notes = build(current);
  while (words(notes) < min && pool.length) {
    current.push(pool.shift());
    notes = build(current);
  }
  for (let k = 0; words(notes) < min && k < FILLERS.length; k += 1) {
    current.push(FILLERS[(seed + k) % FILLERS.length]);
    notes = build(current);
  }
  while (words(notes) > max && current.length > 1) {
    current = current.slice(0, -1);
    notes = build(current);
  }
  return notes;
}
