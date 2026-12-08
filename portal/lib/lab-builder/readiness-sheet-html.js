/**
 * The Readiness sheet as one self-contained web page.
 *
 * Same cover, colors, and footer as the other administrator documents. Each row has three marks (PASS, FIX, NOT RUN) and a
 * date, and a small inline script totals them into GO or NO-GO with the same `readinessVerdict` the tests run. Nothing leaves
 * the browser: there is no form and no network call in the page, and its Content Security Policy forbids both. No external
 * files, fonts, or images except the brand logo (a data URI). Every string from the model is escaped.
 */

import { contrastRatio, ensureReadableColor, escapeHtmlText, getBrandFont, normalizeHexColor6 } from "./brand-theme.js";
import { resolveLabDocStyle } from "./lab-document-style.js";
import { isDefaultCompanyName } from "../product-name.js";
import { READINESS_STATE_LABELS, readinessVerdict } from "./readiness-sheet.js";

const esc = escapeHtmlText;
const DEFAULT_ACCENT = "#0f6cbd";

/** The page may run its own script and style and show data: images, and nothing else: no connection, form, frame, or font. */
export const READINESS_SHEET_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";

function mixWithWhite(hex, amount) {
  const color = normalizeHexColor6(hex) || DEFAULT_ACCENT;
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return `#${channels.map((c) => Math.round(c + (255 - c) * amount).toString(16).padStart(2, "0")).join("")}`;
}

function cssString(text, max = 110) {
  const clean = String(text || "").replace(/[\\"\r\n]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const wordEnd = cut.lastIndexOf(" ");
  return `${(wordEnd > max * 0.6 ? cut.slice(0, wordEnd) : cut).trim()}\u2026`;
}

function rowHtml(row) {
  const name = `r-${row.n}`;
  const radios = ["pass", "fix", "notrun"]
    .map((state) => `<label class="mark mark-${state}"><input type="radio" name="${name}" value="${state}"${state === "notrun" ? " checked" : ""}> ${READINESS_STATE_LABELS[state]}</label>`)
    .join("");
  const learn = row.learn ? ` <a href="${esc(row.learn.url)}" rel="noopener noreferrer" target="_blank">${esc(row.learn.label)}</a>` : "";
  return `<tr data-row data-optional="${row.optional ? "1" : "0"}" data-state="notrun">
  <td class="num">${row.n}</td>
  <th scope="row" class="check"><strong>${esc(row.title)}</strong><span class="who">${esc(row.who)}</span>${row.condition ? `<em class="cond">${esc(row.condition)}</em>` : ""}</th>
  <td class="look"><span class="lab">Where:</span> ${esc(row.where)}<br><span class="lab">PASS:</span> ${esc(row.pass)}</td>
  <td class="fixcell">${esc(row.fix)}${learn}</td>
  <td class="result"><fieldset><legend class="sr-only">Result for item ${row.n}: ${esc(row.title)}</legend>${radios}</fieldset></td>
  <td class="datecell"><input type="date" class="date" aria-label="Date checked, item ${row.n}"></td>
</tr>`;
}

function sectionHtml(section) {
  return `<section aria-labelledby="sec-${esc(section.id)}">
<h2 id="sec-${esc(section.id)}">${esc(section.title)}</h2>
<table class="sheet"><colgroup><col style="width:34px"><col style="width:22%"><col style="width:30%"><col style="width:24%"><col style="width:104px"><col style="width:120px"></colgroup><thead><tr><th scope="col">#</th><th scope="col">Check and who</th><th scope="col">Where to look, and what PASS looks like</th><th scope="col">If FIX</th><th scope="col">Result</th><th scope="col">Date</th></tr></thead><tbody>
${section.rows.map(rowHtml).join("\n")}
</tbody></table>
</section>`;
}

/** The page's script. The verdict function is the one the tests run, copied in as text. */
export function readinessSheetScript() {
  return `(function () {
  var readinessVerdict = ${readinessVerdict.toString()};
  var rows = document.querySelectorAll("tr[data-row]");
  var box = document.getElementById("verdict");
  var decision = document.getElementById("decision-result");
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function today() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function stateOf(tr) { var r = tr.querySelector("input[type=radio]:checked"); return r ? r.value : "notrun"; }
  function update() {
    var list = [];
    for (var i = 0; i < rows.length; i += 1) {
      var state = stateOf(rows[i]);
      rows[i].setAttribute("data-state", state);
      list.push({ state: state, optional: rows[i].getAttribute("data-optional") === "1" });
    }
    var v = readinessVerdict(list);
    box.textContent = v.summary + " (" + v.pass + " of " + v.total + " PASS)";
    box.className = "verdict " + (v.go ? "go" : "nogo");
    if (decision) decision.textContent = v.go ? "GO" : "NO-GO";
  }
  for (var i = 0; i < rows.length; i += 1) {
    (function (tr) {
      var radios = tr.querySelectorAll("input[type=radio]");
      var date = tr.querySelector("input[type=date]");
      for (var j = 0; j < radios.length; j += 1) {
        radios[j].addEventListener("change", function () {
          if (date && !date.value && stateOf(tr) !== "notrun") date.value = today();
          update();
        });
      }
    })(rows[i]);
  }
  var reset = document.getElementById("reset-sheet");
  if (reset) reset.addEventListener("click", function () {
    for (var i = 0; i < rows.length; i += 1) {
      var radios = rows[i].querySelectorAll("input[type=radio]");
      for (var j = 0; j < radios.length; j += 1) radios[j].checked = radios[j].value === "notrun";
      var date = rows[i].querySelector("input[type=date]");
      if (date) date.value = "";
    }
    update();
  });
  var print = document.getElementById("print-sheet");
  if (print) print.addEventListener("click", function () { window.print(); });
  update();
})();`;
}

/**
 * @param {object} model from `buildReadinessSheet`
 * @param {object} [options]
 * @param {object} [options.branding] `{ companyName, tagline, primaryColor, secondaryColor, font, coverSubtitle, footerText, logoUrl }`
 */
export function renderReadinessSheetHtml(model, { branding } = {}) {
  const brand = branding && typeof branding === "object" ? branding : {};
  const primary = normalizeHexColor6(resolveLabDocStyle({ branding: brand }).structure) || DEFAULT_ACCENT;
  const accentText = ensureReadableColor(primary, ["#ffffff", "#f8fafc"], "#0b2a5b", 4.5);
  const bandText = contrastRatio(primary, "#ffffff") >= contrastRatio(primary, "#0b0e14") ? "#ffffff" : "#0b0e14";
  const secondary = normalizeHexColor6(brand.secondaryColor);
  const rule = secondary || "#cbd5e1";
  const tint = mixWithWhite(primary, 0.9);
  const fontStack = getBrandFont(brand.font).css || '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
  const companyName = String(brand.companyName || "").trim();
  const showCompany = companyName && !isDefaultCompanyName(companyName);
  const footerLeft = cssString([model.title, model.documentTitle].filter(Boolean).join(" \u2014 "), 90);
  const meta = [
    ["Products", model.products.join("; ")],
    ["Date", model.dateText],
    ...(model.customerName ? [["Prepared for", model.customerName]] : []),
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="${READINESS_SHEET_CSP}">
<title>${esc(model.title)} \u2014 ${esc(model.documentTitle)}</title>
<style>
:root { --accent: ${accentText}; --band: ${primary}; --band-text: ${bandText}; --tint: ${tint}; --rule: ${rule}; --ink: #1f2937; --muted: #475569; --line: #cbd5e1; --go: #14532d; --go-bg: #dcfce7; --no: #7f1d1d; --no-bg: #fee2e2; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: #f1f5f9; color: var(--ink); font: 14px/1.45 ${fontStack}; }
.page { max-width: 1180px; margin: 0 auto; padding: 20px 20px 48px; background: #fff; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
a { color: var(--accent); overflow-wrap: anywhere; }
a:focus-visible, button:focus-visible, input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.cover { border-top: 8px solid var(--band); padding: 14px 0 10px; }
.brand { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; font-weight: 600; }
.brand img { max-height: 44px; max-width: 180px; object-fit: contain; }
.brand .tagline { color: var(--muted); font-weight: 400; }
.eyebrow { margin: 0; color: var(--accent); font-size: 13px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: 4px 0 10px; font-size: 26px; line-height: 1.2; overflow-wrap: anywhere; }
.banner { display: inline-block; margin: 0 0 12px; padding: 6px 14px; border-radius: 999px; background: var(--band); color: var(--band-text); font-weight: 700; }
.meta { display: grid; grid-template-columns: max-content 1fr; gap: 3px 16px; margin: 0; }
.meta dt { color: var(--muted); font-weight: 600; }
.meta dd { margin: 0; overflow-wrap: anywhere; }
.summary { margin: 12px 0; max-width: 80ch; }
.box { margin: 12px 0; padding: 8px 16px 10px; border: 1px solid var(--rule); border-radius: 6px; background: var(--tint); break-inside: avoid; }
.box h2 { margin: 4px 0 6px; padding: 0; border: 0; font-size: 15px; }
.box ul { margin: 0; padding-left: 20px; }
.verdictbar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin: 12px 0; padding: 10px 14px; border: 2px solid var(--line); border-radius: 8px; background: #fff; }
.verdict { flex: 1 1 320px; margin: 0; font-size: 16px; font-weight: 700; }
.verdict.go { color: var(--go); }
.verdict.nogo { color: var(--no); }
.verdictbar button { padding: 6px 12px; border: 1px solid #94a3b8; border-radius: 4px; background: #fff; color: var(--ink); font: inherit; cursor: pointer; }
.privacy { flex-basis: 100%; margin: 0; color: var(--muted); font-size: 12px; }
h2 { margin: 24px 0 8px; padding-bottom: 4px; border-bottom: 2px solid var(--rule); color: var(--accent); font-size: 18px; line-height: 1.25; break-after: avoid; page-break-after: avoid; }
table.sheet { width: 100%; border-collapse: collapse; table-layout: fixed; }
.sheet th, .sheet td { padding: 6px 8px; border: 1px solid var(--line); vertical-align: top; text-align: left; overflow-wrap: anywhere; }
.sheet thead th { background: var(--tint); font-size: 12px; }
.sheet .num { text-align: center; font-weight: 700; }
.sheet .check { font-weight: 400; background: #fff; }
.sheet .check .who { display: block; color: var(--muted); font-size: 12px; }
.sheet .check .cond { display: block; color: var(--muted); font-size: 12px; }
.sheet .look { font-size: 13px; }
.sheet .fixcell { font-size: 13px; }
.lab { font-weight: 700; color: var(--muted); font-size: 12px; }
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
.mark { display: block; white-space: nowrap; font-size: 13px; cursor: pointer; }
.mark input { width: 16px; height: 16px; margin: 0 4px 0 0; vertical-align: -3px; }
.date { width: 100%; padding: 3px; border: 1px solid #94a3b8; border-radius: 4px; font: inherit; font-size: 12px; background: #fff; color: var(--ink); }
tr[data-state="pass"] .result { background: var(--go-bg); }
tr[data-state="fix"] .result { background: var(--no-bg); }
tr { break-inside: avoid; page-break-inside: avoid; }
thead { display: table-header-group; }
.decision { margin-top: 20px; padding: 10px 16px; border: 1px solid var(--line); border-radius: 6px; break-inside: avoid; }
.sign { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-top: 14px; }
.sign > div { border-top: 1px solid #64748b; padding-top: 4px; color: var(--muted); font-size: 13px; }
.sign-space { height: 26px; }
footer.page-footer { margin-top: 24px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
@media (max-width: 800px) { .sheet { table-layout: auto; } }
@page { size: letter landscape; margin: 0.5in 0.5in 0.6in; @bottom-left { content: "${footerLeft}"; font: 8pt ${fontStack}; color: #475569; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt ${fontStack}; color: #475569; } }
@media print {
  body { background: #fff; font-size: 9.5pt; }
  .page { max-width: none; padding: 0; }
  .no-print { display: none !important; }
  .verdictbar { position: static; border: 1px solid #94a3b8; }
  .banner, .box, thead th, .cover, tr[data-state] .result { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  a { color: var(--accent); text-decoration: none; }
  footer.page-footer { display: none; }
  .sheet th, .sheet td { padding: 4px 6px; }
  .mark { font-size: 9pt; }
}
</style>
</head>
<body>
<div class="page">
<header class="cover">
${showCompany || brand.logoUrl ? `  <div class="brand">${brand.logoUrl ? `<img src="${esc(brand.logoUrl)}" alt="${esc(companyName || "Logo")}">` : ""}${showCompany ? `<span>${esc(companyName)}${brand.tagline ? ` <span class="tagline">\u2014 ${esc(brand.tagline)}</span>` : ""}</span>` : ""}</div>` : ""}
  <p class="eyebrow">${esc(model.documentTitle)}</p>
  <h1>${esc(model.title)}</h1>
  <p class="banner">${esc(model.banner)}</p>
${brand.coverSubtitle ? `  <p class="cover-subtitle">${esc(brand.coverSubtitle)}</p>\n` : ""}  <dl class="meta">
${meta.map(([k, v]) => `    <dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("\n")}
  </dl>
</header>
<main>
<p class="summary">${esc(model.summary)}</p>
<section class="box" aria-labelledby="howto"><h2 id="howto">How to use this sheet</h2><ul>
${model.howToUse.map((line) => `<li>${esc(line)}</li>`).join("\n")}
</ul></section>
<div class="verdictbar" role="group" aria-label="Result of the sheet">
  <p id="verdict" class="verdict nogo" role="status" aria-live="polite">NO-GO: nothing marked yet.</p>
  <button type="button" id="print-sheet" class="no-print">Print or save as PDF</button>
  <button type="button" id="reset-sheet" class="no-print">Clear all marks</button>
  <p class="privacy">Nothing you enter leaves this page: it makes no network call and stores nothing.</p>
</div>
${model.sections.map(sectionHtml).join("\n")}
<section class="decision" aria-labelledby="decision-heading"><h2 id="decision-heading">Decision</h2>
<p>${esc(model.goRule)} Result: <strong id="decision-result">NO-GO</strong></p>
<div class="sign"><div><div class="sign-space"></div>Checked by (name)</div><div><div class="sign-space"></div>Date</div></div>
</section>
</main>
<footer class="page-footer">${esc(model.title)} \u2014 ${esc(model.documentTitle)}${model.footerText ? ` \u00b7 ${esc(model.footerText)}` : ""}</footer>
</div>
<script>${readinessSheetScript()}</script>
</body>
</html>
`;
}
