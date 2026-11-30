// The names of people in a captured picture: what the companion covers by role, and what it reports when it cannot. Real headless Chromium
// on made-up pages (no visible window, no real product or tenant, only made-up names and example.com addresses). Each real-browser test
// skips itself when no Chromium is installed.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { captureShot as captureShotReal } from "../companion.mjs";
import { createAuthGate } from "../auth.mjs";
import { PEOPLE_NOT_MASKED_MESSAGE, peopleNotMasked, sanitizeEvidence, verifyImage } from "../image-verify.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import { applyRedaction, clearOverlays } from "../redact.mjs";
import { createFakePlaywright } from "./fixtures/fake-playwright.mjs";

const found = await detectBrowserAvailability();
const skip = !found.available && "Playwright with Chromium is not installed";
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const FILL = [107, 114, 128];

const NAMES = {
  zelda: "Zelda Fitzwhistle",
  orville: "Orville Pennyfeather",
  marigold: "Marigold Thistlewood",
  barnaby: "Barnaby Quillfeather",
  fenella: "Fenella Brightwater",
  cormac: "Cormac Dunmore",
  harriet: "Harriet Valleymoor",
  wilhelmina: "Wilhelmina Ashgrove",
  alaric: "Alaric Stonebridge",
  petunia: "Petunia Gladwell",
};

const MAIN_PAGE = `<body style="font:14px Arial;margin:0;width:1400px;height:900px">
<header style="height:56px;position:relative;border-bottom:1px solid #ccc">
  <span id="title" style="position:absolute;left:12px;top:18px;font-weight:bold">Practice Studio</span>
  <span id="who" style="position:absolute;right:76px;top:20px">${NAMES.zelda}</span>
  <button id="me" aria-label="Account manager for ${NAMES.zelda}" style="position:absolute;right:12px;top:8px;width:40px;height:40px;border-radius:50%;border:0;background:#357;color:#fff">ZF</button>
</header>
<div id="card" aria-label="Profile card" style="position:absolute;right:12px;top:64px;width:260px;padding:8px;border:1px solid #ccc;background:#fff">
  <div id="card-name">${NAMES.petunia}</div><div id="card-org">Example Training Org</div><a id="card-view" href="#">View account</a>
</div>
<main style="padding:12px;width:1000px">
<h2 id="topics-heading">Topics</h2>
<table id="topics" style="border-collapse:collapse;width:960px;white-space:nowrap">
  <thead><tr><th style="text-align:left;padding:6px 16px">Name</th><th style="text-align:left;padding:6px 16px">Status</th><th style="text-align:left;padding:6px 16px">Triggers</th><th id="h-last" style="text-align:left;padding:6px 16px">Last modified</th><th id="h-by" style="text-align:left;padding:6px 16px">Modified by</th><th style="text-align:left;padding:6px 16px">Owner</th></tr></thead>
  <tbody id="topic-rows">
    <tr><td id="t-name-1" style="padding:6px 16px">Billing questions</td><td id="t-status-1" style="padding:6px 16px">On</td><td style="padding:6px 16px">3</td><td id="t-last-1" style="padding:6px 16px">${NAMES.orville}</td><td id="t-by-1" style="padding:6px 16px">${NAMES.marigold}</td><td id="t-owner-1" style="padding:6px 16px">${NAMES.zelda}</td></tr>
    <tr><td id="t-name-2" style="padding:6px 16px">Reset password</td><td style="padding:6px 16px">Off</td><td style="padding:6px 16px">5</td><td id="t-last-2" style="padding:6px 16px">Nov 5, 2025 by ${NAMES.barnaby}</td><td id="t-by-2" style="padding:6px 16px">${NAMES.barnaby}</td><td id="t-owner-2" style="padding:6px 16px">${NAMES.orville}</td></tr>
    <tr><td style="padding:6px 16px">Goodbye</td><td style="padding:6px 16px">On</td><td style="padding:6px 16px">1</td><td id="t-last-3" style="padding:6px 16px">2 hours ago</td><td id="t-by-3" style="padding:6px 16px">Unassigned</td><td id="t-owner-3" style="padding:6px 16px">${NAMES.fenella}</td></tr>
  </tbody>
</table>
<p id="mail">Questions: zelda.fitzwhistle@example.com</p>
<div id="prop" style="display:flex;gap:8px"><span id="prop-label">Created by</span><span id="prop-value">${NAMES.alaric}</span></div>
<div id="comment" class="comment" style="margin-top:12px"><span id="c-author" class="author">${NAMES.fenella}</span> <span id="c-when">3 days ago</span><p id="c-body">Looks good to me</p></div>
<div id="picker" class="ms-PeoplePicker"><span id="p-name">${NAMES.cormac}</span> <span id="p-mail">cormac.dunmore@example.com</span></div>
<section id="share"><h3 id="sh-h">Shared with</h3>
<ul id="sh"><li><span id="s-name-1">${NAMES.harriet}</span> <span id="s-role-1">Can edit</span></li><li><span id="s-name-2">${NAMES.wilhelmina}</span> <span id="s-role-2">Can view</span></li></ul></section>
<p id="tip">Last edited by ${NAMES.zelda} in the practice agent</p>
</main></body>`;

/** What a virtualized grid does: only the rows near the scroll position exist, and they are drawn again as it scrolls. */
const GRID_PAGE = `<body style="font:14px Arial;margin:0;width:900px;height:400px">
<div id="vg" role="grid" aria-label="Agents" style="position:relative;width:700px;height:150px;border:1px solid #ccc;margin:20px">
  <div role="row" style="position:absolute;top:0;height:28px;width:100%;background:#eee"><div role="columnheader" style="position:absolute;left:0;width:300px">Agent</div><div role="columnheader" style="position:absolute;left:300px;width:300px">Owner</div></div>
  <div id="vg-body" style="position:absolute;top:28px;height:120px;width:100%;overflow:auto"><div id="vg-inner" style="position:relative;height:900px"></div></div>
</div>
<p id="footer" style="position:absolute;left:340px;top:200px;margin:0">Footer note</p>
<script>
  const owners = ["Ignatius Moonbeam", "Rosalind Fairweather", "Tobias Greenleaf", "Evangeline Ruddock", "Lysander Pembrook", "Octavia Hartwell", "Peregrine Oakhurst", "Clementine Wrenfield", "Thaddeus Cobbleswick", "Primrose Applegarth"];
  const body = document.getElementById("vg-body");
  const inner = document.getElementById("vg-inner");
  function render() {
    const first = Math.floor(body.scrollTop / 30);
    inner.textContent = "";
    for (let i = first; i < first + 8; i += 1) {
      const row = document.createElement("div");
      row.setAttribute("role", "row");
      row.style.cssText = "position:absolute;left:0;width:100%;height:30px;top:" + i * 30 + "px";
      row.innerHTML = '<div role="gridcell" data-kind="agent" style="position:absolute;left:0;width:300px">Agent number ' + i + '</div><div role="gridcell" data-kind="owner" style="position:absolute;left:300px;width:300px">' + owners[i % owners.length] + "</div>";
      inner.appendChild(row);
    }
  }
  body.addEventListener("scroll", render);
  render();
</script></body>`;

/** The share (0 to 1) of an element's box, or of one word in it, that the blocks cover. */
async function coverage(page, selector, word = null) {
  return page.evaluate(
    ({ selector: sel, word: part }) => {
      const el = document.querySelector(sel);
      let rect = el.getBoundingClientRect();
      if (part) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && !(part === "*" ? node.nodeValue.trim() : node.nodeValue.includes(part))) node = walker.nextNode();
        const at = part === "*" ? 0 : node.nodeValue.indexOf(part);
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, part === "*" ? node.nodeValue.length : at + part.length);
        rect = range.getBoundingClientRect();
      }
      let covered = 0;
      for (const overlay of document.querySelectorAll("[data-capture-overlay]")) {
        const o = overlay.getBoundingClientRect();
        const w = Math.max(0, Math.min(rect.right, o.right) - Math.max(rect.left, o.left));
        const h = Math.max(0, Math.min(rect.bottom, o.bottom) - Math.max(rect.top, o.top));
        covered += w * h;
      }
      return Math.min(1, covered / (rect.width * rect.height));
    },
    { selector, word },
  );
}

/** The box of an element's text (or of one word in it), for reading the picture. */
async function textBox(page, selector, word = null) {
  return page.evaluate(
    ({ selector: sel, word: part }) => {
      const el = document.querySelector(sel);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !(node.nodeValue.trim() && (!part || node.nodeValue.includes(part)))) node = walker.nextNode();
      const range = document.createRange();
      const at = part ? node.nodeValue.indexOf(part) : 0;
      range.setStart(node, at);
      range.setEnd(node, part ? at + part.length : node.nodeValue.length);
      const r = range.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    },
    { selector, word },
  );
}

/** The share of each box in the saved picture that is the mask color (so a name there cannot be read). */
async function maskShare(browser, png, boxes) {
  const reader = await browser.newPage();
  try {
    return await reader.evaluate(
      async ({ b64, boxes: list, fill }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${b64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        return list.map((b) => {
          const x = Math.max(0, Math.floor(b.left));
          const y = Math.max(0, Math.floor(b.top));
          const w = Math.max(1, Math.floor(b.width));
          const h = Math.max(1, Math.floor(b.height));
          const data = ctx.getImageData(x, y, w, h).data;
          let hits = 0;
          for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - fill[0]) < 9 && Math.abs(data[i + 1] - fill[1]) < 9 && Math.abs(data[i + 2] - fill[2]) < 9) hits += 1;
          return hits / (w * h);
        });
      },
      { b64: png.toString("base64"), boxes, fill: FILL },
    );
  } finally {
    await reader.close();
  }
}

const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// ── Real headless Chromium ───────────────────────────────────────────────────

test("in a real browser, people are covered by role (columns, labels, pickers, lists, comments, the account) and nothing else is, in the picture itself", { skip, timeout: 120_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.setContent(MAIN_PAGE);
    const evidence = await applyRedaction(page);
    assert.equal(evidence.applied, true);
    assert.equal(evidence.failed, 0);
    assert.equal(evidence.unrecognized, 0, `every layout here is one the mask understands: ${JSON.stringify(evidence)}`);
    assert.ok(evidence.people >= 6, `the table, the label, the comment, the picker, the list, the card, and the header name were found: ${JSON.stringify(evidence)}`);
    assert.equal(evidence.peopleMasked, evidence.people, "every region of people was fully covered");

    const hidden = [
      ["#who", NAMES.zelda],
      ["#card-name", NAMES.petunia],
      ["#card-org", "Example Training Org"],
      ["#t-last-1", NAMES.orville],
      ["#t-last-2", NAMES.barnaby],
      ["#t-by-1", NAMES.marigold],
      ["#t-by-2", NAMES.barnaby],
      ["#t-owner-1", NAMES.zelda],
      ["#t-owner-2", NAMES.orville],
      ["#t-owner-3", NAMES.fenella],
      ["#prop-value", NAMES.alaric],
      ["#c-author", NAMES.fenella],
      ["#p-name", NAMES.cormac],
      ["#p-mail", "cormac.dunmore@example.com"],
      ["#s-name-1", NAMES.harriet],
      ["#s-name-2", NAMES.wilhelmina],
      ["#mail", "zelda.fitzwhistle@example.com"],
      ["#tip", NAMES.zelda],
    ];
    const kept = [
      ["#title", "Practice Studio"],
      ["#topics-heading", "Topics"],
      ["#h-last", "Last modified"],
      ["#h-by", "Modified by"],
      ["#t-name-1", "Billing questions"],
      ["#t-name-2", "Reset password"],
      ["#t-status-1", "On"],
      ["#t-last-2", "Nov 5, 2025"],
      ["#t-last-3", "2 hours ago"],
      ["#t-by-3", "Unassigned"],
      ["#prop-label", "Created by"],
      ["#c-when", "3 days ago"],
      ["#c-body", "Looks good to me"],
      ["#s-role-1", "Can edit"],
      ["#s-role-2", "Can view"],
      ["#sh-h", "Shared with"],
      ["#card-view", "View account"],
      ["#tip", "Last edited by"],
    ];
    for (const [selector, word] of hidden) assert.ok((await coverage(page, selector, word)) > 0.9, `${word} is covered in the page`);
    for (const [selector, word] of kept) assert.ok((await coverage(page, selector, word)) < 0.2, `${word} stays readable in the page`);

    // The saved picture: the names cannot be read (mask color over every name), and what is not a person is still there (no mask color).
    const picture = await page.screenshot();
    const shares = await maskShare(browser, picture, await Promise.all(hidden.map(([selector, word]) => textBox(page, selector, word))));
    hidden.forEach(([, word], i) => assert.ok(shares[i] > 0.85, `${word} is covered in the picture (${shares[i].toFixed(2)})`));
    const keptShares = await maskShare(browser, picture, await Promise.all(kept.map(([selector, word]) => textBox(page, selector, word))));
    kept.forEach(([, word], i) => assert.ok(keptShares[i] < 0.05, `${word} is not covered in the picture (${keptShares[i].toFixed(2)})`));

    const final = await clearOverlays(page);
    assert.equal(final.people, evidence.people);
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-capture-overlay]").length), 0);
  } finally {
    await browser.close();
  }
});

test("a grid that is redrawn or virtualized after the mask stays covered: the blocks follow the rows before the next frame is drawn", { skip, timeout: 120_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 400 } });
    await page.setContent(GRID_PAGE);
    await applyRedaction(page);
    const owners = () => page.evaluate(() => Array.from(document.querySelectorAll("#vg-inner [data-kind='owner']")).map((el) => el.textContent));
    // The rows a person can see: the grid also draws a few rows past its edge, which its scroll box clips.
    const covered = async (kind) => {
      const rows = await page.evaluate(() => {
        const box = document.getElementById("vg-body").getBoundingClientRect();
        return Array.from(document.querySelectorAll("#vg-inner [role='row']"))
          .map((row, i) => {
            const r = row.getBoundingClientRect();
            return r.top >= box.top && r.bottom <= box.bottom + 1 ? i + 1 : 0;
          })
          .filter(Boolean);
      });
      assert.ok(rows.length >= 3, "the grid shows rows");
      const shares = [];
      for (const i of rows) shares.push(await coverage(page, `#vg-inner [role='row']:nth-child(${i}) [data-kind='${kind}']`, "*"));
      return shares;
    };
    const strayBlocks = () =>
      page.evaluate(() => {
        const grid = document.getElementById("vg-body").getBoundingClientRect();
        return Array.from(document.querySelectorAll("[data-capture-overlay]")).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.bottom > grid.bottom + 1 || r.top < grid.top - 1;
        }).length;
      });
    assert.ok((await covered("owner")).every((s) => s > 0.5), "the first rows' owners are covered");
    assert.ok((await covered("agent")).every((s) => s < 0.2), "the agent names are not");
    assert.equal(await strayBlocks(), 0, "rows the grid draws past its edge are clipped, and so is their block: nothing is covered outside the grid");
    assert.ok((await coverage(page, "#footer", "*")) < 0.1, "the page's own text below the grid is not covered by a row that is clipped above it");

    // The rows are drawn again as the grid scrolls: the owners that scroll in are covered, and no block is left over the rows that left.
    await page.evaluate(() => {
      document.getElementById("vg-body").scrollTop = 150;
    });
    await settle(page);
    assert.notDeepEqual(await owners(), ["Ignatius Moonbeam", "Rosalind Fairweather", "Tobias Greenleaf", "Evangeline Ruddock", "Lysander Pembrook"], "the grid drew other rows");
    assert.ok((await covered("owner")).every((s) => s > 0.5), "the owners that scrolled in are covered");
    assert.ok((await covered("agent")).every((s) => s < 0.2), "the blocks that covered the first rows' owners do not sit over the new agent names");
    assert.equal(await strayBlocks(), 0);

    // No frame in between: the rows are replaced and, before the browser can paint (only microtasks run), they are covered already.
    const beforePaint = await page.evaluate(async () => {
      const inner = document.getElementById("vg-inner");
      inner.innerHTML = '<div role="row" style="position:absolute;left:0;width:100%;height:30px;top:160px"><div role="gridcell" id="late" style="position:absolute;left:300px;width:300px">Gwendolyn Fairchild</div></div>';
      await Promise.resolve();
      await Promise.resolve();
      const el = document.getElementById("late");
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      const o = Array.from(document.querySelectorAll("[data-capture-overlay]")).map((b) => b.getBoundingClientRect());
      return o.some((b) => b.left <= r.left + 1 && b.right >= r.right - 1 && b.top <= r.top + 1 && b.bottom >= r.bottom - 1);
    });
    assert.equal(beforePaint, true, "a row that appears is covered in the same task, before any frame");

    const final = await clearOverlays(page);
    assert.equal(final.failed, 0);
    // After the picture the page is only what it was: nothing keeps covering it, and a later change draws no block.
    await page.evaluate(() => {
      document.getElementById("late").textContent = "Another Name";
    });
    await settle(page);
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-capture-overlay]").length), 0);
  } finally {
    await browser.close();
  }
});

const HEADER_TABLE = (headers, value) =>
  `<body style="font:14px Arial;margin:0;width:4200px"><table style="border-collapse:collapse;white-space:nowrap"><thead><tr>${headers.map((h, i) => `<th id="h${i}" style="text-align:left;padding:4px 10px">${h}</th>`).join("")}</tr></thead>` +
  `<tbody><tr>${headers.map((h, i) => `<td id="c${i}" style="padding:4px 10px">${value(h, i)}</td>`).join("")}</tr></tbody></table></body>`;

test("the header rules: columns that mean a person are covered, the headers of things that are not people never are", { skip, timeout: 120_000 }, async () => {
  const personHeaders = ["Owner", "Owners", "Co-owner", "Created by", "Modified by", "Last modified by", "Last edited by", "Updated by", "Submitted by", "Approved by", "Published by", "Author", "Editor", "Creator", "Assigned to", "Assignee", "Reviewer", "Shared with", "Requested by", "Contributors", "Email", "User principal name", "Full name"];
  const timeHeaders = ["Last modified", "Modified", "Created", "Last updated", "Date modified", "Edited", "Last published"];
  const otherHeaders = ["Name", "Agent name", "Topic name", "Status", "Type", "Description", "Trigger phrases", "Environment", "Solution", "Version", "Language", "Owner type", "Owner count", "Modified status", "Channel", "Knowledge", "Tools", "Plan"];
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 4200, height: 300 } });
    const people = (i) => `${["Rowan", "Sabrina", "Tiberius", "Una", "Valdemar", "Wren", "Xanthe", "Yorick"][i % 8]} ${["Aldercott", "Bramblewick", "Cinderfell", "Dunmarrow", "Eastwick", "Fennimore"][i % 6]}`;
    for (const [headers, covered] of [[personHeaders, true], [timeHeaders, true], [otherHeaders, false]]) {
      await page.setContent(HEADER_TABLE(headers, (h, i) => (covered ? people(i) : `Billing Helper ${i}`)));
      await applyRedaction(page);
      for (let i = 0; i < headers.length; i += 1) {
        const share = await coverage(page, `#c${i}`, covered ? people(i) : `Billing Helper ${i}`);
        if (covered) assert.ok(share > 0.9, `a name under "${headers[i]}" is covered (${share.toFixed(2)})`);
        else assert.ok(share < 0.2, `a name-like value under "${headers[i]}" is not a person's: it stays (${share.toFixed(2)})`);
        assert.ok((await coverage(page, `#h${i}`)) < 0.2, `the header "${headers[i]}" itself is never covered`);
      }
      await clearOverlays(page);
    }

    // A column of dates and times keeps them and covers only a name: "Last modified" holds both.
    const cells = ["Nov 5, 2025", "2 hours ago", "Yesterday", "Today at 3:15 PM", "Just now", "Never", "Mon 3:15 PM", "Last week", "Quentin Marlowe", "Nov 5, 2025 by Quentin Marlowe", "Modified 2 days ago by Quentin Marlowe"];
    await page.setContent(`<body style="font:14px Arial"><table><thead><tr><th>Last modified</th></tr></thead><tbody>${cells.map((c, i) => `<tr><td id="d${i}">${c}</td></tr>`).join("")}</tbody></table></body>`);
    await applyRedaction(page);
    for (let i = 0; i < 8; i += 1) assert.ok((await coverage(page, `#d${i}`, cells[i])) < 0.2, `"${cells[i]}" is a date: it stays`);
    assert.ok((await coverage(page, "#d8", "Quentin Marlowe")) > 0.9);
    assert.ok((await coverage(page, "#d9", "Quentin Marlowe")) > 0.9);
    assert.ok((await coverage(page, "#d9", "Nov 5, 2025")) < 0.2);
    assert.ok((await coverage(page, "#d10", "Quentin Marlowe")) > 0.9);
    assert.ok((await coverage(page, "#d10", "2 days ago")) < 0.2);
  } finally {
    await browser.close();
  }
});

test("a layout of people the mask does not understand is covered as far as it can, reported, and saved for review with one sentence", { skip, timeout: 120_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 400 } });
    // A table made of plain boxes: no table, no grid role, no column headers.
    await page.setContent(`<body style="font:14px Arial;margin:20px">
      <div style="display:flex;gap:40px;font-weight:bold"><div style="width:160px">Name</div><div style="width:160px">Status</div><div id="hb" style="width:160px">Modified by</div></div>
      ${["Zephyr Quillon", "Odalys Brightmoor", "Ferdinand Applewhite"].map((n, i) => `<div style="display:flex;gap:40px"><div style="width:160px">Topic ${i}</div><div style="width:160px">On</div><div id="p${i}" style="width:160px">${n}</div></div>`).join("")}
    </body>`);
    const evidence = await applyRedaction(page);
    assert.equal(evidence.unrecognized, 1, `the column is reported as a layout it did not understand: ${JSON.stringify(evidence)}`);
    for (let i = 0; i < 3; i += 1) assert.ok((await coverage(page, `#p${i}`)) > 0.5, `the name in row ${i} is covered as far as the mask can tell`);
    assert.ok((await coverage(page, "#hb")) < 0.2, "the header stays");

    assert.equal(peopleNotMasked({ applied: true, ...evidence }), true);
    const png = await page.screenshot();
    const check = verifyImage(png, { filename: "x.png", evidence: { version: 2, finalUrl: "https://example.com/", title: "Practice", visibleText: ["Name"], redaction: { applied: true, ...evidence }, capturedAt: "2026-01-01T00:00:00Z" }, requireRedaction: true });
    const reasons = check.reasons.filter((r) => r.code === "people-not-masked");
    assert.equal(reasons.length, 1);
    assert.equal(reasons[0].level, "warn", "a warning is saved for review, never accepted as clean and never refused");
    assert.equal(reasons[0].message, PEOPLE_NOT_MASKED_MESSAGE);
    assert.equal(check.ok, true);
  } finally {
    await browser.close();
  }
});

test("when the people rules cannot run, or the page changes too often to keep covered, the report says so and the base masking still ran", { skip, timeout: 120_000 }, async () => {
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 300 } });
    await page.setContent(`<body style="font:14px Arial"><table><thead><tr><th id="bad">Owner</th></tr></thead><tbody><tr><td>Plain</td></tr></tbody></table><p id="mail">Contact: broken.rules@example.com</p><p id="n">Quiet page</p></body>`);
    await page.evaluate(() => {
      document.getElementById("bad").closest = () => {
        throw new Error("the page broke a function the rules use");
      };
    });
    const broken = await applyRedaction(page, { watch: false });
    assert.equal(broken.applied, true);
    assert.equal(broken.failed, 1, "the people rules could not run");
    assert.ok((await coverage(page, "#mail", "broken.rules@example.com")) > 0.9, "an email address is still covered");
    assert.equal(peopleNotMasked({ applied: true, ...broken }), true);
    await clearOverlays(page);

    await page.setContent(`<body style="font:14px Arial"><p id="tick">0</p></body>`);
    await applyRedaction(page);
    await page.evaluate(async () => {
      for (let i = 0; i < 450; i += 1) {
        document.getElementById("tick").textContent = String(i);
        await Promise.resolve();
        await Promise.resolve();
      }
    });
    const final = await clearOverlays(page);
    assert.equal(final.failed, 1, "a page that never stops changing cannot be kept covered, so it is reported");
  } finally {
    await browser.close();
  }
});

// ── What the companion reports and what the portal does with it ─────────────

test("the companion's report of people is bounded, read the same everywhere, and older reports are untouched", () => {
  const clean = sanitizeEvidence({ finalUrl: "https://example.com/", redaction: { applied: true, masked: 2, people: 3, peopleMasked: 3, unrecognized: 0, failed: 0 } });
  assert.deepEqual([clean.redaction.people, clean.redaction.peopleMasked, clean.redaction.unrecognized, clean.redaction.failed], [3, 3, 0, false]);
  assert.equal(peopleNotMasked(clean.redaction), false);
  assert.equal(peopleNotMasked({ applied: true, people: 2, peopleMasked: 1 }), true);
  assert.equal(peopleNotMasked({ applied: true, people: 1, peopleMasked: 1, unrecognized: 1 }), true);
  assert.equal(peopleNotMasked(sanitizeEvidence({ finalUrl: "https://example.com/", redaction: { applied: true, failed: 1 } }).redaction), true);
  assert.equal(peopleNotMasked({ applied: false, people: 5, peopleMasked: 0 }), false, "not-redacted already says masking did not run");
  const older = sanitizeEvidence({ finalUrl: "https://example.com/", redaction: { applied: true, masked: 2, controls: 1 } });
  assert.equal(peopleNotMasked(older.redaction), false, "a companion that does not report people adds no reason");
  assert.equal(sanitizeEvidence({ finalUrl: "https://example.com/", redaction: { applied: true, people: 99999 } }).redaction.people, 200);
});

test("captureShot reports what the last pass covered, so a page that changed after the first pass is judged by what the picture shows", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "person-mask-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const { page } = createFakePlaywright();
  const evaluate = page.evaluate;
  page.evaluate = async (fn, arg) => (fn.name === "clearOverlaysInPage" ? { masked: 4, controls: 1, lists: 0, listsMasked: 0, people: 2, peopleMasked: 1, unrecognized: 0, failed: 0 } : evaluate(fn, arg));
  const result = await captureShotReal({
    page,
    shot: { filename: "mc-memory-toggle.png", shotId: "01-mc-memory-01", featureId: "mc-memory", moduleTitle: "Memory", product: "copilot-studio", authProfile: "copilot-studio", startUrl: "https://copilotstudio.microsoft.com/", viewport: { width: 1440, height: 900 }, manual: false, requiresEnv: null, expectedLabels: ["Settings", "Memory"], callouts: [], steps: [{ action: "navigate", url: "https://copilotstudio.microsoft.com/", waitUntil: "domcontentloaded" }, { action: "waitForLoadState", state: "networkidle", timeoutMs: 100 }, { action: "screenshot", fullPage: false }] },
    assetsDir: path.join(home, "assets"),
    screenshotsDir: path.join(home, "screenshots"),
    env: {},
    redact: true,
    terms: [],
    calloutMode: "none",
    log: () => {},
    auth: createAuthGate({ product: "copilot-studio", waitMs: 50, settleMs: 0, pollMs: 5 }),
  });
  assert.equal(result.status, "captured");
  assert.deepEqual([result.evidence.redaction.people, result.evidence.redaction.peopleMasked], [2, 1], "the report of the last pass replaced the first");
  assert.equal(result.check.level, "warn");
  assert.ok(result.check.reasons.some((r) => r.code === "people-not-masked"));
});
