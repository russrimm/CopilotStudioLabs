/**
 * The layouts of the pre-lab training decks that follow the owner's reference decks: a why-it-matters slide with outcomes and a
 * minutes table, a definition with its analogy and the lab context, striped building-block cards, a connector flow, sample
 * input and output panels, Do and Avoid cards, a status table, the lab case, the demo, numbered questions, key takeaways with
 * next-step cards, and sources with an accuracy note. Each layout draws only what its slide model carries (see
 * training-slides.js); text grows toward the top of the type scale to use the room, cards are sized to their text, and a
 * callout that would squeeze the body under 15 pt is left off rather than shrinking the text.
 *
 * `installLayouts(DRAW, helpers)` adds the layouts to the drawing table of training-pptx.js (which owns the Painter and the
 * text measurement); nothing here reads a file or builds a deck on its own.
 */

import { GRID, PARTS, inch, readableOn } from "./training-design.js";
import { lowerFirst, plainText } from "./training-text.js";
import { xmlEscape } from "./pptx-builder.js";

export function installLayouts(DRAW, helpers) {
  const { stackHeight, clamp, ZERO, PT, gridCells, shortUrl, harnessShortName, harnessColors } = helpers;
  const PAD = GRID.pad;
  const STRIPE = inch(0.28);
  const LADDER = [20, 18, 17, 16, 15, 14];
  // Slides with little text set it larger, so a card is not a small paragraph in a big box.
  const BIG = [26, 24, 22, 20, 18, 17, 16, 15, 14];
  const COMFORT = [20, 18, 17, 16, 15];
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  /** Height of a stack of paragraphs with the last paragraph's space-after left out. */
  const need = (p, paragraphs, widthEmu, insets = ZERO) => stackHeight(paragraphs, widthEmu, p.d, insets) - Math.round((paragraphs[paragraphs.length - 1]?.spaceAfterPt ?? 0) * PT);

  /** A white card with a colored stripe down its left edge. */
  const striped = (p, name, x, y, w, h, color) => {
    p.card(name, x, y, w, h);
    p.stripe(name, x, y, h, color);
  };

  /**
   * A callout at the foot of the slide. Returns where the content above it must end and a function that draws it. When
   * `fits(bottom)` says the content would not fit above the callout at a comfortable size, the callout is left off.
   */
  const reserve = (p, ctx, callout, name = "Callout", size = 15, fits = null) => {
    const none = { bottom: ctx.bottom, draw() {} };
    if (!callout?.text) return none;
    const paragraphs = [p.lead(callout.lead || "Remember:", callout.text, size)];
    const h = p.calloutHeight(paragraphs, GRID.contentW);
    const bottom = ctx.bottom - h - GRID.gap;
    if (fits && !fits(bottom)) return none;
    return {
      bottom,
      draw() {
        p.callout(name, GRID.margin, ctx.bottom - h, GRID.contentW, h, paragraphs);
      },
    };
  };

  /** Share leftover vertical room as space above a block, never more than `cap`. */
  const spread = (room, count, cap = inch(0.3)) => (count > 0 ? clamp(Math.floor(room / count), 0, cap) : 0);

  // ── Why it matters, the outcomes, and the plan ────────────────────────────

  /** Merge the two neighboring rows with the fewest minutes until at most `limit` rows are left. */
  const mergeRows = (rows, limit) => {
    const out = rows.map((r) => ({ ...r }));
    while (out.length > limit && out.length > 4) {
      let at = 0;
      let least = Infinity;
      for (let i = 0; i < out.length - 1; i += 1) {
        const sum = out[i].minutes + out[i + 1].minutes;
        if (sum < least) {
          least = sum;
          at = i;
        }
      }
      out.splice(at, 2, { label: `${out[at].label}, ${lowerFirst(out[at + 1].label)}`, minutes: least });
    }
    return out;
  };

  DRAW.why = function why(p, slide, body, ctx) {
    const { d } = p;
    const leftW = inch(6.5);
    const gutter = inch(0.4);
    const rightX = GRID.margin + leftW + gutter;
    const rightW = GRID.contentW - leftW - gutter;
    const lead = "Why it matters:";
    const whySizes = [18, 17, 16, 15, 14];
    const whyAt = (s) => p.calloutHeight([p.lead(lead, body.why, s)], leftW);
    const preferred = p.pickSize(whySizes, whyAt, inch(2.4));
    const textW = leftW - inch(0.6);
    const rowFor = (s, o) => Math.max(inch(0.52), need(p, [p.para(o, s)], textW) + inch(0.08));
    const heightOf = (list, s) => list.reduce((sum, o) => sum + rowFor(s, o) + inch(0.14), 0);
    const roomFor = (whyH) => ctx.bottom - (GRID.top + whyH + inch(0.3) + inch(0.5)) - inch(0.2);
    // Rather than set text under 14 pt or on top of the words strip, the callout gives up size first, then outcomes are dropped
    // from the end (the notes still cover them).
    let whySize = preferred;
    let outcomes = [];
    search: for (let count = body.outcomes.length; count >= 0; count -= 1) {
      const list = body.outcomes.slice(0, count);
      for (const s of whySizes.filter((x) => x <= preferred)) {
        if (count === 0 || heightOf(list, 14) <= roomFor(whyAt(s))) {
          whySize = s;
          outcomes = list;
          break search;
        }
      }
    }
    const whyParas = [p.lead(lead, body.why, whySize)];
    const whyH = p.calloutHeight(whyParas, leftW);
    p.callout("Why It Matters", GRID.margin, GRID.top, leftW, whyH, whyParas);

    let y = GRID.top + whyH + inch(0.3);
    if (outcomes.length) {
      p.text("Outcomes Heading", GRID.margin, y, leftW, inch(0.4), [p.head(body.outcomesHeading, 19, { color: d.accentText, min: 16 })], { anchor: "ctr" });
      y += inch(0.5);
    }
    const oSize = p.pickSize([20, 18, 17, 16, 15, 14], (s) => heightOf(outcomes, s), roomFor(whyH));
    outcomes.forEach((o, i) => {
      const paras = [p.para(o, oSize, { min: 12 })];
      const rowH = rowFor(oSize, o);
      p.circle(`Outcome ${i + 1} Number`, GRID.margin, y + (rowH - inch(0.42)) / 2, inch(0.42), d.accent, i + 1);
      p.text(`Outcome ${i + 1}`, GRID.margin + inch(0.6), y, textW, rowH, paras, { anchor: "ctr" });
      y += rowH + inch(0.14);
    });

    // The plan: a table of blocks and minutes, with the total under it. Rows are merged when the room is short.
    const minRow = inch(0.32);
    const room2 = ctx.bottom - GRID.top - inch(0.5);
    const rows = mergeRows(body.plan, Math.max(4, Math.floor(room2 / minRow) - 1));
    const rowH = clamp(Math.floor(room2 / (rows.length + 1)), minRow, inch(0.52));
    const minW = inch(0.9);
    const cy = p.table("Plan Table", `Table of ${rows.length} blocks of this session with the minutes each takes.`, rightX, GRID.top, [{ w: rightW - minW, align: "l" }, { w: minW, align: "l" }], ["Block", "Min"], rows.map((r) => [r.label, String(r.minutes)]), { rowH, sizePt: rowH >= inch(0.42) ? 14 : 12.5 });
    p.text("Plan Total", rightX, GRID.top + cy + inch(0.08), rightW, inch(0.4), [p.head(`Total: ${body.total} minutes`, 15, { color: d.accentText, align: "r", min: 13 })], { anchor: "ctr" });
  };

  // ── What is it: the claim, an analogy, and where it shows up in the lab ──

  DRAW.definition = function definition(p, slide, body, ctx) {
    const { d } = p;
    const w = GRID.contentW;
    const second = [];
    if (body.analogy) second.push({ name: "Analogy", heading: "Think of it like this", text: body.analogy, color: d.highlight, italic: true });
    if (body.thisTopic) second.push({ name: "In This Topic", heading: "In this topic", text: body.thisTopic, color: d.highlight });
    if (body.inLab) second.push({ name: "In This Lab", heading: body.inLabHeading || "In this lab", text: body.inLab, color: d.accent });
    const cards = second.slice(0, 2);
    const avail = ctx.bottom - GRID.top;
    const claimW = w - STRIPE - PAD;
    const colW = Math.floor((w - GRID.gap) / 2);
    const colInner = colW - STRIPE - PAD;
    const cardParas = (c, s) => [p.head(c.heading, s + 3, { color: c.color === d.accent ? d.accentText : d.highlightInk, after: 6, min: 15 }), p.para(c.text, s, { italic: c.italic, min: 13 })];
    const claimNeed = (s) => need(p, [p.head(body.sentence, s, { min: s })], claimW) + inch(0.6);
    const cardsNeed = (s) => (cards.length ? Math.max(...cards.map((c) => need(p, cardParas(c, s), cards.length === 1 ? claimW : colInner) + inch(0.5))) : 0);
    let claimSize = 18;
    let cardSize = 14;
    for (const cs of [30, 28, 26, 24, 22, 20, 18]) {
      const claimH = Math.max(inch(1.5), claimNeed(cs));
      const found = cards.length ? LADDER.find((s) => claimH + GRID.gap + cardsNeed(s) <= avail) : 14;
      if (found || cs === 18) {
        claimSize = cs;
        cardSize = found || 14;
        break;
      }
    }
    let claimH = Math.max(inch(1.5), claimNeed(claimSize));
    let cardsH = cards.length ? Math.max(inch(1.9), cardsNeed(cardSize)) : 0;
    const leftover = avail - claimH - (cardsH ? GRID.gap + cardsH : 0);
    if (leftover > 0) {
      claimH += Math.floor(leftover * (cardsH ? 0.35 : 0.8));
      if (cardsH) cardsH += Math.floor(leftover * 0.35);
    }
    claimH = Math.min(claimH, avail - (cardsH ? GRID.gap + cardsH : 0));
    striped(p, "Definition", GRID.margin, GRID.top, w, claimH, d.accent);
    p.text("Definition", GRID.margin + STRIPE, GRID.top, claimW, claimH, [p.head(body.sentence, claimSize, { min: 18 })], { anchor: "ctr" });
    if (cards.length) {
      const y = GRID.top + claimH + GRID.gap;
      cards.forEach((c, i) => {
        const cw = cards.length === 1 ? w : colW;
        const x = GRID.margin + i * (colW + GRID.gap);
        striped(p, c.name, x, y, cw, cardsH, c.color);
        p.text(`${c.name} Text`, x + STRIPE, y + inch(0.12), cw - STRIPE - PAD, cardsH - inch(0.24), cardParas(c, cardSize), { anchor: "ctr" });
      });
    }
  };

  // ── The ideas it builds on: one wide card per idea ────────────────────────

  DRAW.needToKnow = function needToKnow(p, slide, body, ctx) {
    const { d } = p;
    const items = body.items;
    const w = GRID.contentW;
    const inner = w - STRIPE - PAD;
    const introParas = body.intro ? [p.para(body.intro, 16, { color: d.gray })] : [];
    const introH = introParas.length ? need(p, introParas, w) + inch(0.2) : 0;
    const paras = (it, s) => [p.head(it.head, s + 5, { color: d.accentText, after: 8, min: 16 }), p.para(it.text, s, { min: 12 })];
    const heightAt = (list, s) => list.reduce((sum, it) => sum + need(p, paras(it, s), inner) + inch(0.5), 0) + (list.length - 1) * GRID.gap;
    const sizes = items.length === 1 ? [30, 28, 26, 24, 22, 20, 18, 17, 16, 15, 14] : items.length <= 2 ? [24, 22, 20, 18, 17, 16, 15, 14] : LADDER;
    const r = reserve(p, ctx, body.callout, "Builds On", 15, (bottom) => sizes.filter((s) => s <= 20).some((s) => heightAt(items, s) <= bottom - GRID.top - introH));
    // Rather than set text under 14 pt or on top of the words strip, drop the intro line, then the last ideas.
    let shown = items;
    let withIntro = introParas.length > 0;
    const roomNow = () => r.bottom - GRID.top - (withIntro ? introH : 0);
    while (heightAt(shown, 14) > roomNow()) {
      if (withIntro) withIntro = false;
      else if (shown.length > 1) shown = shown.slice(0, -1);
      else break;
    }
    const avail = roomNow();
    const size = p.pickSize(sizes, (s) => heightAt(shown, s), avail);
    const base = shown.map((it) => need(p, paras(it, size), inner) + inch(0.5));
    const extra = spread(avail - heightAt(shown, size), shown.length, inch(shown.length === 1 ? 3.0 : 0.5));
    if (withIntro) p.text("Intro", GRID.margin, GRID.top, w, introH, introParas, { anchor: "ctr" });
    let y = GRID.top + (withIntro ? introH : 0);
    shown.forEach((it, i) => {
      const hgt = base[i] + extra;
      striped(p, `Idea ${i + 1}`, GRID.margin, y, w, hgt, d.accent);
      p.text(`Idea ${i + 1} Text`, GRID.margin + STRIPE, y + inch(0.1), inner, hgt - inch(0.2), paras(it, size), { anchor: "ctr" });
      y += hgt + GRID.gap;
    });
    r.draw();
  };

  // ── The building blocks: striped cards, a row of up to four or two rows of three ──

  DRAW.blocks = function blocks(p, slide, body, ctx) {
    const { d } = p;
    const nodes = body.nodes;
    const n = nodes.length;
    const cols = n <= 4 ? n : 3;
    const rows = Math.ceil(n / cols);
    const probe = gridCells(n, cols, { x: GRID.margin, y: GRID.top, cx: GRID.contentW, cy: inch(3) }, GRID.gap, 1);
    const innerW = probe[0].cx - STRIPE - PAD;
    const paras = (nd, s) => [p.head(nd.label, s + 3, { color: d.accentText, after: 8, min: 15 }), p.para(plainText(nd.plain), s, { min: 12 })];
    const sizeFor = (s) => Math.max(...nodes.map((nd) => need(p, paras(nd, s), innerW) + inch(0.5)));
    const rowRoom = (bottom) => Math.floor((bottom - GRID.top - GRID.gap * (rows - 1)) / rows);
    const r = reserve(p, ctx, body.callout, "Keep In Mind", 15, (bottom) => COMFORT.some((s) => sizeFor(s) <= rowRoom(bottom)));
    const maxRowH = rowRoom(r.bottom);
    const size = p.pickSize(BIG, sizeFor, maxRowH);
    const cardH = clamp(sizeFor(size), Math.min(inch(2.2), maxRowH), maxRowH);
    const area = { x: GRID.margin, y: GRID.top, cx: GRID.contentW, cy: r.bottom - GRID.top };
    const cells = gridCells(n, cols, area, GRID.gap, cardH);
    const dy = spread(area.cy - (cardH * rows + GRID.gap * (rows - 1)), 2, inch(0.5));
    p.group("Building Blocks Diagram", slide.altText || nodes.map((b) => `${b.label}, ${plainText(b.plain)}`).join("; "), () => {
      cells.forEach((c, i) => {
        const y = c.y + dy;
        striped(p, `Block ${i + 1}`, c.x, y, c.cx, cardH, d.accent);
        p.text(`Block ${i + 1} Text`, c.x + STRIPE, y + inch(0.12), innerW, cardH - inch(0.24), paras(nodes[i], size), { anchor: "ctr" });
      });
    });
    r.draw();
  };

  // ── How it works: a connector flow of numbered boxes ──────────────────────

  DRAW.flow = function flow(p, slide, body, ctx) {
    const { d } = p;
    const steps = body.steps;
    const n = steps.length;
    const perRow = n > 5 ? Math.ceil(n / 2) : n;
    const rows = Math.ceil(n / perRow);
    const gap = inch(0.42);
    const rowGap = inch(0.3);
    const w = Math.floor((GRID.contentW - gap * (perRow - 1)) / perRow);
    const innerW = w - inch(0.36);
    const bandH = PARTS.bandHSmall + inch(0.02);
    const paras = (s, size) => [p.para(plainText(s.plain), size, { min: 12 })];
    const sizeFor = (s) => Math.max(...steps.map((st) => need(p, paras(st, s), innerW))) + bandH + inch(0.5);
    const rowRoom = (bottom) => Math.floor((bottom - GRID.top - rowGap * (rows - 1)) / rows);
    const r = reserve(p, ctx, body.callout, "Think About It", 15, (bottom) => COMFORT.some((s) => sizeFor(s) <= rowRoom(bottom)));
    const maxH = Math.min(rows > 1 ? inch(2.7) : inch(4.4), rowRoom(r.bottom));
    const sizes = perRow >= 5 ? [20, 18, 17, 16, 15, 14] : BIG;
    const size = p.pickSize(sizes, sizeFor, maxH);
    const cardH = clamp(sizeFor(size), Math.min(inch(2.6), maxH), maxH);
    const avail = r.bottom - GRID.top;
    const dy = spread(avail - (cardH * rows + rowGap * (rows - 1)), 2, inch(0.5));
    p.group("How It Works Diagram", slide.altText || `Flow of ${n} steps: ${steps.map((s) => s.label).join(", then ")}.`, () => {
      steps.forEach((s, i) => {
        const col = i % perRow;
        const row = Math.floor(i / perRow);
        const x = GRID.margin + col * (w + gap);
        const y = GRID.top + dy + row * (cardH + rowGap);
        p.card(`Step ${i + 1}`, x, y, w, cardH);
        p.band(`Step ${i + 1}`, x, y, w, bandH, d.accent, `${i + 1}  ${s.label}`, { sizePt: perRow >= 5 ? 15 : 17 });
        p.text(`Step ${i + 1} Text`, x + inch(0.18), y + bandH + inch(0.16), innerW, cardH - bandH - inch(0.26), paras(s, size));
        if (col < perRow - 1 && i < n - 1) p.chevron(`Step ${i + 1} Chevron`, x + w + (gap - PARTS.chevronW) / 2, y + (bandH - PARTS.chevronH) / 2, d.highlight);
      });
    });
    r.draw();
  };

  // ── See it in action: a sample request and what comes back ───────────────

  DRAW.example = function example(p, slide, body, ctx) {
    const { d } = p;
    const quoted = body.inputIsQuestion ? `\u201c${body.input.replace(/^["\u201c]|["\u201d]$/g, "")}\u201d` : body.input;
    const gap = inch(0.2);
    const tileW = Math.floor((GRID.contentW - PARTS.arrowW - gap * 2) / 2);
    const inner = tileW - inch(0.6);
    const left = (s) => [p.label(body.inputHeading, d.accentText, { after: 10 }), p.para(quoted, s, { italic: Boolean(body.inputIsQuestion), min: 14 })];
    const right = (s) => [p.label(body.outputHeading, d.highlightOnDark, { after: 10 }), p.para(body.output, s, { color: d.white, min: 14 })];
    const needAt = (s) => Math.max(need(p, left(s), inner), need(p, right(s), inner)) + inch(0.6);
    const callout = body.callout || (body.expect ? { lead: "In the lab you can check:", text: body.expect.replace(/^In the lab you can check:\s*/i, "") } : null);
    const r = reserve(p, ctx, callout, "Say It Like This", 15, (bottom) => needAt(18) <= bottom - GRID.top);
    const avail = r.bottom - GRID.top;
    const size = p.pickSize([26, 24, 22, 20, 18, 17, 16, 15, 14], needAt, avail);
    const h = clamp(needAt(size), inch(2.8), avail);
    const y = GRID.top + spread(avail - h, 2, inch(0.5));
    p.group("Example Flow", slide.altText || `Example: what starts it, then what you get. ${quoted} leads to ${body.output}`, () => {
      striped(p, "What Starts It", GRID.margin, y, tileW, h, d.accent);
      p.text("What Starts It Text", GRID.margin + STRIPE + inch(0.1), y + inch(0.2), tileW - STRIPE - inch(0.2) - PAD, h - inch(0.4), left(size), { anchor: "ctr" });
      p.arrow("Then", GRID.margin + tileW + gap, y + h / 2 - PARTS.arrowH / 2, d.highlight);
      const rx = GRID.margin + tileW + PARTS.arrowW + gap * 2;
      p.deco("What You Get Panel", "rect", rx, y, tileW, h, d.navy);
      p.deco("What You Get Stripe", "rect", rx, y, PARTS.stripeW, h, d.highlight);
      p.text("What You Get Text", rx + STRIPE + inch(0.1), y + inch(0.2), tileW - STRIPE - inch(0.2) - PAD, h - inch(0.4), right(size), { anchor: "ctr" });
    });
    r.draw();
  };

  // ── Do and Avoid: two tall cards ──────────────────────────────────────────

  DRAW.fit = function fit(p, slide, body, ctx) {
    const { d } = p;
    const gap = GRID.gap;
    const colW = Math.floor((GRID.contentW - gap) / 2);
    const inner = colW - STRIPE - PAD;
    const cols = [
      { name: "Do", heading: body.useHeading, items: body.use, role: d.status.do },
      { name: "Avoid", heading: body.notHeading, items: body.not, role: d.status.avoid },
    ];
    const paras = (c, s) => [
      p.head(c.heading, s + 4, { color: c.role.text, after: 10, min: 16 }),
      ...c.items.map((t, i) => p.para(plainText(t), s, { bulletChar: "\u2022", bulletColorHex: c.role.fill, after: i === c.items.length - 1 ? 0 : 10, min: 12 })),
    ];
    const needAt = (s) => Math.max(...cols.map((c) => need(p, paras(c, s), inner))) + inch(0.6);
    const r = reserve(p, ctx, body.callout, "Heads Up", 15, (bottom) => COMFORT.some((s) => needAt(s) <= bottom - GRID.top));
    const avail = r.bottom - GRID.top;
    const size = p.pickSize(BIG, needAt, avail);
    const h = clamp(needAt(size), Math.min(inch(3.2), avail), avail);
    const y = GRID.top + spread(avail - h, 2, inch(0.4));
    cols.forEach((c, i) => {
      const x = GRID.margin + i * (colW + gap);
      striped(p, c.name, x, y, colW, h, c.role.fill);
      p.text(`${c.name} Text`, x + STRIPE, y + inch(0.18), inner, h - inch(0.3), paras(c, size), { anchor: "t" });
    });
    r.draw();
  };

  // ── A status table: what to check, what Learn says, and a status pill ────

  function tableXml(p, name, alt, x, y, columns, header, rows, heights, o = {}) {
    const d = p.d;
    const id = p.slide.allocateShapeId();
    const line = (tag) => `<a:${tag} w="9525"><a:solidFill><a:srgbClr val="${d.tableLine}"/></a:solidFill></a:${tag}>`;
    const cell = (text, c, isHeader, rowIndex) => {
      const fill = isHeader ? d.navy : rowIndex % 2 === 1 ? d.card : d.tile;
      const paragraph = p.slide.renderParagraphXml({
        text: String(text ?? ""),
        sizePt: isHeader ? 13 : c.sizePt || o.sizePt || 14,
        colorHex: isHeader ? d.white : c.bold ? d.accentText : d.ink,
        font: isHeader || c.bold ? d.font.heading : undefined,
        align: c.align || "l",
        spaceAfterPt: 0,
        lineSpacingPct: 100000,
      });
      return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</a:txBody><a:tcPr marL="109728" marR="109728" marT="45720" marB="45720" anchor="ctr">${line("lnL")}${line("lnR")}${line("lnT")}${line("lnB")}<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></a:tcPr></a:tc>`;
    };
    const all = [header, ...rows];
    const rowsXml = all.map((cells, r) => `<a:tr h="${Math.round(heights[r])}">${columns.map((c, i) => cell(cells[i], c, r === 0, r)).join("")}</a:tr>`).join("");
    const cx = columns.reduce((sum, c) => sum + c.w, 0);
    const cy = heights.reduce((sum, h) => sum + h, 0);
    p.out.push(`<p:graphicFrame>
      <p:nvGraphicFramePr>
        <p:cNvPr id="${id}" name="${xmlEscape(name)}" descr="${xmlEscape(alt)}"/>
        <p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>
        <p:nvPr/>
      </p:nvGraphicFramePr>
      <p:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></p:xfrm>
      <a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
          <a:tbl>
            <a:tblPr firstRow="1" bandRow="1"/>
            <a:tblGrid>${columns.map((c) => `<a:gridCol w="${Math.round(c.w)}"/>`).join("")}</a:tblGrid>
            ${rowsXml}
          </a:tbl>
        </a:graphicData>
      </a:graphic>
    </p:graphicFrame>`);
    if (p.bounds) p.bounds.push({ x, y, r: x + cx, b: y + cy });
    return cy;
  }

  const PILL_ROLE = { do: "do", avoid: "avoid", caution: "caution", preview: "preview" };

  DRAW.know = function know(p, slide, body, ctx) {
    const { d } = p;
    let rows = body.items;
    const labelW = inch(2.35);
    const statusW = inch(2.3);
    const textW = GRID.contentW - labelW - statusW;
    const headerH = inch(0.46);
    const heightsAt = (s, min) => rows.map((item) => Math.max(min, need(p, [p.para(item.text, s)], textW - inch(0.24)) + inch(0.34)));
    const totalAt = (s, min = inch(0.86)) => headerH + heightsAt(s, min).reduce((a, b) => a + b, 0);
    const r = reserve(p, ctx, body.callout, "Heads Up", 15, (bottom) => COMFORT.some((s) => totalAt(s, inch(0.58)) <= bottom - GRID.top));
    const avail = r.bottom - GRID.top;
    // Rather than set text under 12 pt or on top of the words strip, show fewer rows (the notes still cover the rest).
    while (rows.length > 2 && totalAt(12, inch(0.46)) > avail) rows = rows.slice(0, -1);
    // Rows are as tall as 0.86 in when there is room, then tighten (never under 12 pt text) before anything overflows.
    let min = inch(0.86);
    for (const candidate of [0.86, 0.7, 0.58, 0.46]) {
      min = inch(candidate);
      if (totalAt(12, min) <= avail) break;
    }
    const size = p.pickSize([18, 17, 16, 15, 14, 13, 12], (s) => totalAt(s, min), avail);
    const heights = [headerH, ...heightsAt(size, min)];
    const total = heights.reduce((a, b) => a + b, 0);
    const y = GRID.top + spread(avail - total, 2, inch(0.4));
    const columns = [{ w: labelW, bold: true, sizePt: Math.min(size + 1, 17) }, { w: textW, sizePt: size }, { w: statusW, sizePt: 12 }];
    tableXml(p, "Facts Table", `Table of ${rows.length} things to check, what Microsoft Learn says about each, and its status.`, GRID.margin, y, columns, ["Check", "What Microsoft Learn says", "Status"], rows.map((item) => [item.label, item.text, ""]), heights, { sizePt: size });
    let rowY = y + headerH;
    rows.forEach((item, i) => {
      const rowH = heights[i + 1];
      const role = d.status[PILL_ROLE[item.role] || (item.confirmed ? "do" : "caution")];
      const pillH = inch(0.38);
      const pillW = Math.min(statusW - inch(0.3), p.measureWidth(item.pill, 12) + PARTS.pillPadX * 2);
      p.pill(`Status ${i + 1}`, GRID.margin + labelW + textW + (statusW - pillW) / 2, rowY + (rowH - pillH) / 2, item.pill, role.fill, { w: pillW, h: pillH, sizePt: 12, line: null });
      rowY += rowH;
    });
    r.draw();
  };

  // ── The lab case: the situation, what you will build, what to ask it ─────

  DRAW.labCase = function labCase(p, slide, body, ctx) {
    const { d } = p;
    const cols = body.cards;
    const gap = GRID.gap;
    const colW = Math.floor((GRID.contentW - gap * (cols.length - 1)) / cols.length);
    const inner = colW - STRIPE - PAD;
    const colorOf = (c) => (c.tone === "highlight" ? d.highlight : c.tone === "do" ? d.status.do.fill : d.accent);
    const inkOf = (c) => (c.tone === "highlight" ? d.highlightInk : c.tone === "do" ? d.status.do.text : d.accentText);
    const paras = (c, s) => [
      p.head(c.heading, s + 3, { color: inkOf(c), after: 10, min: 15 }),
      ...(c.items?.length
        ? c.items.map((t, i) => p.para(t, s, { italic: c.quote, bulletChar: c.quote ? undefined : "\u2022", bulletColorHex: colorOf(c), after: i === c.items.length - 1 ? 0 : 10, min: 12 }))
        : [p.para(c.text, s, { min: 12 })]),
    ];
    const needAt = (s) => Math.max(...cols.map((c) => need(p, paras(c, s), inner))) + inch(0.6);
    const r = reserve(p, ctx, body.callout, "Lab Time", 15, (bottom) => COMFORT.some((s) => needAt(s) <= bottom - GRID.top));
    const avail = r.bottom - GRID.top;
    const size = p.pickSize(BIG, needAt, avail);
    const h = clamp(needAt(size), Math.min(inch(3.2), avail), avail);
    const y = GRID.top + spread(avail - h, 2, inch(0.4));
    cols.forEach((c, i) => {
      const x = GRID.margin + i * (colW + gap);
      striped(p, `Case ${i + 1}`, x, y, colW, h, colorOf(c));
      p.text(`Case ${i + 1} Text`, x + STRIPE, y + inch(0.18), inner, h - inch(0.3), paras(c, size), { anchor: "t" });
    });
    r.draw();
  };

  // ── The demo: numbered steps beside a dark prompt panel ───────────────────

  DRAW.demo = function demo(p, slide, body, ctx) {
    const { d } = p;
    const gap = inch(0.35);
    const rightW = inch(5.1);
    const leftW = GRID.contentW - rightW - gap;
    const steps = body.steps;
    const textW = leftW - STRIPE - inch(0.65) - PAD;
    const rowFor = (s, t) => Math.max(inch(1.1), need(p, [p.para(t, s)], textW) + inch(0.5));
    const stackFor = (s) => steps.reduce((sum, t) => sum + rowFor(s, t), 0) + (steps.length - 1) * GRID.gapSmall;
    const r = reserve(p, ctx, body.callout, "Demo Rule", 15, (bottom) => COMFORT.some((s) => stackFor(s) <= bottom - GRID.top));
    const avail = r.bottom - GRID.top;
    const size = p.pickSize(BIG, stackFor, avail);
    const base = steps.map((t) => rowFor(size, t));
    // Spread any leftover room over the step cards so the column fills the area the panel does.
    const panelMin = inch(3.4);
    const target = clamp(Math.round(avail * 0.92), stackFor(size), avail);
    const extra = Math.max(0, Math.min(inch(0.5), Math.floor((target - stackFor(size)) / steps.length)));
    const heights = base.map((h) => h + extra);
    const stackH = heights.reduce((a, b) => a + b, 0) + (steps.length - 1) * GRID.gapSmall;
    let y = GRID.top;
    steps.forEach((t, i) => {
      const hgt = heights[i];
      striped(p, `Demo Step ${i + 1}`, GRID.margin, y, leftW, hgt, d.accent);
      p.circle(`Demo Step ${i + 1} Number`, GRID.margin + STRIPE, y + (hgt - inch(0.45)) / 2, inch(0.45), d.accent, i + 1);
      p.text(`Demo Step ${i + 1}`, GRID.margin + STRIPE + inch(0.65), y, textW, hgt, [p.para(t, size, { min: 12 })], { anchor: "ctr" });
      y += hgt + GRID.gapSmall;
    });
    // The dark panel carries the prompt and what to look for; it is as tall as the steps.
    const rx = GRID.margin + leftW + gap;
    const inner = rightW - inch(0.6);
    const onCode = readableOn(d.highlight, [d.codeFill]);
    const label = (text) => p.label(text, onCode, { after: 8 });
    const panelFor = (s) => [
      label(body.promptHeading),
      p.para(body.prompt, s, { color: d.codeText, font: d.font.code, after: 18, min: 12 }),
      ...(body.expected?.length ? [label(body.expectedHeading), ...body.expected.map((t, i) => p.para(t, Math.min(s, 16), { color: d.onDark, bulletChar: "\u2022", bulletColorHex: onCode, after: i === body.expected.length - 1 ? 0 : 6, min: 12 }))] : []),
    ];
    const promptSize = p.pickSize([26, 24, 22, 20, 18, 17, 16, 15, 14, 13], (s) => need(p, panelFor(s), inner) + inch(0.6), Math.max(stackH, panelMin));
    const panelH = clamp(Math.max(stackH, need(p, panelFor(promptSize), inner) + inch(0.6)), inch(3.0), avail);
    p.deco("Demo Panel", "rect", rx, GRID.top, rightW, panelH, d.codeFill);
    p.deco("Demo Panel Stripe", "rect", rx, GRID.top, PARTS.stripeW, panelH, d.highlight);
    p.text("Demo Panel Text", rx + inch(0.3), GRID.top + inch(0.25), inner, panelH - inch(0.5), panelFor(promptSize), { anchor: "t" });
    r.draw();
  };

  // ── Key terms: cards in two columns that fill the room ────────────────────

  DRAW.terms = function terms(p, slide, body, ctx) {
    const { d } = p;
    const items = body.items;
    const cols = items.length > 3 ? 2 : 1;
    const rows = Math.ceil(items.length / cols);
    const gap = GRID.gap;
    const cellH = Math.min(inch(2.4), Math.floor((ctx.bottom - GRID.top - gap * (rows - 1)) / rows));
    const cells = gridCells(items.length, cols, { x: GRID.margin, y: GRID.top, cx: GRID.contentW, cy: ctx.bottom - GRID.top }, gap, cellH);
    const textW = cells[0].cx - STRIPE - PAD;
    const paras = (item, s) => [p.head(item.term, s + 4, { color: d.accentText, after: 6, min: 14 }), p.para(`${item.plain}.`, s, { min: 12 })];
    const size = p.pickSize(BIG.filter((s) => s <= 22), (s) => Math.max(...items.map((it) => need(p, paras(it, s), textW))) + inch(0.3), cellH);
    const dy = spread(ctx.bottom - GRID.top - (cellH * rows + gap * (rows - 1)), 2, inch(0.4));
    // Fill column by column so the order reads down the left and then the right.
    items.forEach((item, i) => {
      const c = cells[cols === 2 ? (i % rows) * 2 + Math.floor(i / rows) : i];
      striped(p, `Term ${i + 1}`, c.x, c.y + dy, c.cx, c.cy, d.accent);
      p.text(`Term ${i + 1} Text`, c.x + STRIPE, c.y + dy + inch(0.1), textW, c.cy - inch(0.2), paras(item, size), { anchor: "ctr" });
    });
  };

  // ── Check your understanding: numbered questions; the answers stay in the notes ──

  DRAW.quiz = function quiz(p, slide, body, ctx) {
    const { d } = p;
    const qs = body.questions;
    const gap = GRID.gap;
    const qCols = qs.length <= 2 ? 1 : 2;
    const circle = PARTS.circle;
    const lead = inch(0.26) + circle + inch(0.18);
    const fullW = GRID.contentW;
    const halfW = Math.floor((fullW - gap) / 2);
    const layoutAt = (optionPt) => {
      const cards = qs.map((q, i) => {
        const wide = qCols === 1 || (i === qs.length - 1 && qs.length % 2 === 1);
        const w = wide ? fullW : halfW;
        const paragraphs = [p.head(q.q, optionPt + 2, { after: 6, min: 12 }), ...q.options.map((o, j) => p.para(`${LETTERS[j]}.  ${o}`, optionPt, { after: 3, min: 12 }))];
        const h = need(p, paragraphs, w - lead - PAD) + inch(0.34);
        return { i, wide, w, paragraphs, h, row: qCols === 1 ? i : Math.floor(i / 2), col: qCols === 1 || wide ? 0 : i % 2 };
      });
      const rowCount = Math.max(...cards.map((c) => c.row)) + 1;
      const needs = Array.from({ length: rowCount }, (_v, r) => Math.max(inch(1.3), ...cards.filter((c) => c.row === r).map((c) => c.h)));
      return { cards, rowCount, needs, total: needs.reduce((a, b) => a + b, 0) + gap * (rowCount - 1) };
    };
    const fitsAt = (s, bottom) => layoutAt(s).total <= bottom - GRID.top;
    const r = reserve(p, ctx, { lead: "For the presenter:", text: "The answers and the reasons are in the speaker notes. Read each question aloud, give people a moment, then reveal the answer." }, "Answers In Notes", 14, (bottom) => fitsAt(15, bottom));
    const avail = r.bottom - GRID.top;
    const chosen = [18, 17, 16, 15, 14].map(layoutAt).find((l) => l.total <= avail) || layoutAt(14);
    const scale = Math.min(1, avail / chosen.total);
    const heights = chosen.needs.map((h) => Math.floor(h * scale));
    const extra = spread(avail - heights.reduce((a, b) => a + b, 0) - gap * (chosen.rowCount - 1), chosen.rowCount, inch(0.4));
    chosen.cards.forEach((c) => {
      const y = GRID.top + heights.slice(0, c.row).reduce((a, b) => a + b + gap + extra, 0);
      const x = GRID.margin + c.col * (halfW + gap);
      const h = heights[c.row] + extra;
      striped(p, `Question ${c.i + 1}`, x, y, c.w, h, d.accent);
      p.circle(`Question ${c.i + 1} Number`, x + inch(0.26), y + inch(0.17), circle, d.accent, c.i + 1);
      p.text(`Question ${c.i + 1} Text`, x + lead, y + inch(0.16), c.w - lead - PAD, h - inch(0.26), c.paragraphs);
    });
    r.draw();
  };

  // ── Key takeaways and the next steps ──────────────────────────────────────

  DRAW.next = function next(p, slide, body, ctx) {
    const { d } = p;
    const gap = inch(0.35);
    const rightW = inch(4.7);
    const leftW = GRID.contentW - rightW - gap;
    const textW = leftW - STRIPE - inch(0.65) - PAD;
    const headH = inch(0.45);
    const avail = ctx.bottom - GRID.top - headH;
    // Few takeaways are set large in tall rows, so the left column is not a short list beside two big cards.
    const few = body.takeaways.length <= 3;
    const rowFor = (s, t) => Math.max(inch(few ? 1.0 : 0.62), need(p, [p.para(t, s)], textW) + inch(0.3));
    const totalFor = (items, s) => items.reduce((sum, t) => sum + rowFor(s, t), 0) + (items.length - 1) * GRID.gapSmall;
    // Drop the last takeaways before shrinking text under 14 pt.
    let items = body.takeaways;
    while (items.length > 2 && totalFor(items, 14) > avail) items = items.slice(0, -1);
    const size = p.pickSize(few ? BIG : LADDER, (s) => totalFor(items, s), avail);
    p.text("Takeaways Heading", GRID.margin, GRID.top, leftW, headH, [p.head(body.takeawaysHeading, 19, { color: d.accentText, min: 16 })], { anchor: "ctr" });
    let y = GRID.top + headH;
    const heights = items.map((t) => rowFor(size, t));
    const extra = spread(avail - totalFor(items, size), items.length, inch(few ? 0.6 : 0.25));
    items.forEach((t, i) => {
      const hgt = heights[i] + extra;
      striped(p, `Takeaway ${i + 1}`, GRID.margin, y, leftW, hgt, d.accent);
      p.circle(`Takeaway ${i + 1} Number`, GRID.margin + STRIPE, y + (hgt - inch(0.45)) / 2, inch(0.45), d.accent, i + 1);
      p.text(`Takeaway ${i + 1}`, GRID.margin + STRIPE + inch(0.65), y, textW, hgt, [p.para(t, size, { min: 12 })], { anchor: "ctr" });
      y += hgt + GRID.gapSmall;
    });
    // Next steps: one card each, the first on a dark panel.
    const rx = GRID.margin + leftW + gap;
    p.text("Next Heading", rx, GRID.top, rightW, headH, [p.head(body.nextHeading, 19, { color: d.accentText, min: 16 })], { anchor: "ctr" });
    const cards = body.next;
    const cardsTop = GRID.top + headH;
    const cardAvail = ctx.bottom - cardsTop - (cards.length - 1) * GRID.gap;
    const inner = rightW - STRIPE - PAD;
    // Rather than set text under 12 pt or on top of the words strip, the descriptions go first: the later cards', then the first's.
    let keepText = 2;
    const parasFor = (c, dark, s) => {
      const text = keepText === 2 || (keepText === 1 && dark) ? c.text : "";
      return [
        p.label(c.label, dark ? d.highlightOnDark : d.accentText, { after: 6 }),
        p.head(c.title, s + 5, { color: dark ? d.white : d.ink, after: 6, min: 15 }),
        ...(c.time ? [p.head(c.time, 14, { color: dark ? d.highlightOnDark : d.highlightInk, after: text ? 6 : 0, min: 13 })] : []),
        ...(text ? [p.para(text, s, { color: dark ? d.onDark : d.ink, min: 12 })] : []),
      ];
    };
    const needAt = (s) => cards.reduce((sum, c, i) => sum + need(p, parasFor(c, i === 0, s), inner) + inch(0.5), 0);
    while (keepText > 0 && needAt(12) > cardAvail) keepText -= 1;
    const cSize = p.pickSize(cards.length === 1 ? [26, 24, 22, 20, 18, 16, 15, 14, 13, 12] : cards.length === 2 ? [20, 18, 16, 15, 14, 13, 12] : [16, 15, 14, 13, 12], needAt, cardAvail);
    const hs = cards.map((c, i) => need(p, parasFor(c, i === 0, cSize), inner) + inch(0.5));
    const grow = spread(cardAvail - hs.reduce((a, b) => a + b, 0), cards.length, inch(cards.length === 1 ? 3.0 : cards.length === 2 ? 1.4 : 0.7));
    let cy = cardsTop;
    cards.forEach((c, i) => {
      const hgt = hs[i] + grow;
      const dark = i === 0;
      if (dark) {
        p.deco("Next Lab Panel", "rect", rx, cy, rightW, hgt, d.navy);
        p.deco("Next Lab Stripe", "rect", rx, cy, PARTS.stripeW, hgt, d.highlight);
      } else striped(p, `Next Step ${i + 1}`, rx, cy, rightW, hgt, d.accent);
      p.text(`Next Step ${i + 1} Text`, rx + STRIPE, cy + inch(0.1), inner, hgt - inch(0.2), parasFor(c, dark, cSize), { anchor: "ctr" });
      cy += hgt + GRID.gap;
    });
  };

  // ── Sources, in two columns, with an accuracy note ────────────────────────

  DRAW.sources = function sources(p, slide, body, ctx) {
    const { d } = p;
    const links = body.links || [];
    // With few links the accuracy note is the main thing on the slide, so it is set larger.
    const r = reserve(p, ctx, body.callout, "Accuracy Notes", links.length <= 3 ? 20 : 15);
    if (!links.length) {
      p.text("No Links", GRID.margin, GRID.top, GRID.contentW, inch(0.5), [p.para("Search Microsoft Learn for this topic.", 16)]);
      r.draw();
      return;
    }
    // One link fills the width, two or three sit side by side in tall cards, and more run in two columns.
    const cols = links.length === 1 ? 1 : links.length <= 3 ? links.length : 2;
    const perCol = Math.ceil(links.length / cols);
    const gap = GRID.gap;
    const colW = Math.floor((GRID.contentW - gap * (cols - 1)) / cols);
    const inner = colW - STRIPE - PAD;
    const avail = r.bottom - GRID.top;
    // What a page covers is shown only while it fits at a comfortable size; the links themselves always are.
    let useNotes = links.some((l) => l.note);
    const parasFor = (link, s) => [
      { runs: [{ text: link.title.replace(/[[\]]/g, ""), url: link.url, colorHex: d.accentText, font: d.font.heading }], text: link.title, sizePt: s + 1, minPt: 13, spaceAfterPt: 4, lineSpacingPct: 100000 },
      p.para(shortUrl(link.url), 12, { color: d.grayDark, font: d.font.code, min: 12, after: useNotes && link.note ? 6 : 0 }),
      ...(useNotes && link.note ? [p.para(link.note, Math.max(13, s - 4), { color: d.ink, min: 12 })] : []),
    ];
    const rowFor = (s) => Math.max(...links.map((l) => need(p, parasFor(l, s), inner))) + inch(0.34);
    // Few links are set large and in tall cards, so the slide is not a short list in a big empty area.
    const sizes = links.length <= 3 ? [26, 24, 22, 20, 18, 17, 16, 15, 14] : links.length === 4 ? [22, 20, 18, 17, 16, 15, 14] : [20, 18, 17, 16, 15, 14];
    const stackAt = (s) => rowFor(s) * perCol + (perCol - 1) * GRID.gapSmall;
    if (useNotes && stackAt(15) > avail) useNotes = false;
    const size = p.pickSize(sizes, stackAt, avail);
    const fitRow = Math.floor((avail - (perCol - 1) * GRID.gapSmall) / perCol);
    const rowCap = links.length === 1 ? 4.2 : links.length <= 3 ? 3.4 : links.length === 4 ? 2.0 : 1.7;
    const rowH = Math.min(fitRow, Math.max(inch(rowCap), rowFor(size) + inch(0.25)));
    links.forEach((link, i) => {
      const col = Math.floor(i / perCol);
      const row = i % perCol;
      const x = GRID.margin + col * (colW + gap);
      const y = GRID.top + row * (rowH + GRID.gapSmall);
      striped(p, `Link ${i + 1}`, x, y, colW, rowH, d.accent);
      p.text(`Link ${i + 1} Text`, x + STRIPE, y + inch(0.08), inner, rowH - inch(0.16), parasFor(link, size), { anchor: "ctr" });
    });
    r.draw();
  };

  // ── The agenda: numbered rows with a minutes pill each ────────────────────

  DRAW.agenda = function agenda(p, slide, body, ctx) {
    const { d } = p;
    const rows = body.rows;
    const cols = rows.length > 6 ? 2 : 1;
    const perCol = Math.ceil(rows.length / cols);
    const gap = GRID.gapSmall + inch(0.04);
    const total = body.showTotal ? [p.lead("Total:", `${body.totalMinutes} minutes of training. Then the hands-on lab: about ${body.handsOnMinutes} minutes.`, 15)] : [];
    const totalH = total.length ? p.calloutHeight(total, GRID.contentW) : 0;
    const area = { x: GRID.margin, y: GRID.top, cx: GRID.contentW, cy: ctx.bottom - GRID.top - (totalH ? totalH + GRID.gap : 0) };
    const colGap = GRID.gap;
    const colW = Math.floor((area.cx - colGap * (cols - 1)) / cols);
    const rowH = Math.min(inch(rows.length <= 3 ? 1.5 : rows.length <= 4 ? 1.3 : rows.length <= 5 ? 1.05 : 0.86), Math.floor((area.cy - gap * (perCol - 1)) / perCol));
    const labelSize = rowH >= inch(1.4) ? 24 : rowH >= inch(1.15) ? 22 : rowH >= inch(0.95) ? 19 : 16;
    const harnessNames = rows.map((r) => (r.harness ? harnessShortName(r.harness) : ""));
    const tagW = Math.max(0, ...harnessNames.map((name) => (name ? p.measureWidth(name, 12) + inch(0.4) : 0)));
    const pillW = inch(0.95);
    rows.forEach((r, i) => {
      const col = Math.floor(i / perCol);
      const row = i % perCol;
      const x = area.x + col * (colW + colGap);
      const y = area.y + row * (rowH + gap);
      const colors = r.harness ? harnessColors(d, r.harness) : { fill: d.accent, text: d.accentText };
      striped(p, `Agenda ${r.n}`, x, y, colW, rowH, colors.fill);
      const size = Math.min(PARTS.circle, rowH - inch(0.14));
      p.circle(`Agenda ${r.n} Number`, x + inch(0.26), y + (rowH - size) / 2, size, colors.fill, r.n);
      const textX = x + inch(0.26) + size + inch(0.18);
      const textW = colW - (textX - x) - pillW - (tagW ? tagW + inch(0.2) : 0) - inch(0.25);
      p.text(`Agenda ${r.n}`, textX, y, textW, rowH, [p.head(r.label, labelSize, { min: 12 })], { anchor: "ctr", insets: { l: 0, t: inch(0.03), r: 0, b: inch(0.03) } });
      if (harnessNames[i]) p.pill(`Agenda ${r.n} Harness`, x + colW - pillW - inch(0.25) - tagW, y + (rowH - inch(0.32)) / 2, harnessNames[i], colors.fill, { h: inch(0.32), sizePt: 12, w: tagW, line: colors.fill });
      p.pill(`Agenda ${r.n} Minutes`, x + colW - pillW - inch(0.15), y + (rowH - inch(0.34)) / 2, `${r.minutes} min`, d.accentTint, { h: inch(0.34), sizePt: 12, w: pillW, color: d.accentText, line: null });
    });
    if (total.length) p.callout("Total", GRID.margin, ctx.bottom - totalH, GRID.contentW, totalH, total);
  };
}
