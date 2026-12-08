/**
 * Lab gate rules for teach readiness (training readiness, risk 8: "the lab text no longer matches the product"). The lab gate could
 * not see a lab going stale, how much of it was never read from a live page, a troubleshooting link that opens the wrong article,
 * or a Standard lab that quotes the Microsoft Copilot harness article.
 *
 *   stale-build            polish after STALE_POLISH_DAYS days, gap after STALE_GAP_DAYS (policy constants in lab-freshness.js)
 *                          since the lab was last checked against Microsoft Learn, or built when it never was. The lab has no class
 *                          date, so age is measured from the build and the message says so.
 *   catalog-steps-share    note: how many modules use curated catalog steps that were not read from a live Microsoft Learn page
 *   wrong-source-link      gap: a link to a developer page for code (an Agent Framework page, a programming-language pivot) in a module
 *                          that is not about code
 *   harness-quote-mismatch gap: a Standard lab that links or quotes the Microsoft Copilot harness article
 *
 * Time is an input (`now`) so a report is reproducible; the first rule is the only one that reads it.
 */

import { getFeature } from "./catalog.js";
import { STALE_GAP_DAYS, STALE_POLISH_DAYS, labFreshness, readLearnState } from "./lab-freshness.js";
import { featureWantsCode, isDeveloperCodePage, isMicrosoftCopilotHarnessPage } from "./source-fit.js";

const LINK = /\[([^\]]*)\]\((https?:[^)\s]+)\)/g;
// The "How this differs" lines name the other harness on purpose, so they are not a quote of it.
const DIFFERENCE_LINE = /^\*\*(?:On the|In this lab \()/;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One entry per page: the same article is often linked from the quote, the troubleshooting, and the references. */
const uniqueByUrl = (links) => [...new Map(links.map((link) => [link.url.replace(/[?#].*$/, ""), link])).values()];

function linksOf(lines) {
  const out = [];
  // The "How this differs" block compares the lab's harness with another on purpose, so everything inside it (including its Sources) is exempt.
  let inDifferences = false;
  for (const line of lines) {
    if (/^\s*<summary>\s*How this differs\b/i.test(line)) inDifferences = true;
    if (/^\s*<\/details>/i.test(line)) {
      inDifferences = false;
      continue;
    }
    if (inDifferences || DIFFERENCE_LINE.test(line)) continue;
    for (const match of line.matchAll(LINK)) out.push({ label: match[1], url: match[2] });
  }
  return out;
}

/** The harness a lab is built for, or "" for a lab that covers two harnesses or has none. */
function labHarnessOf(manifest) {
  if (manifest?.request?.harnessMode) return "";
  return manifest?.request?.harness || manifest?.labHarness?.id || "";
}

export function teachReadinessFindings({ markdown: _markdown, manifest, ids, modules, isGenerated, labDir = null, now = new Date() }) {
  if (!isGenerated) return [];
  const findings = [];
  const add = (code, severity, module, count, message, fix) =>
    findings.push({ code, severity, module: module?.label || null, moduleTitle: module?.title || null, count, message, fix });

  const freshness = labFreshness({ manifest, learnState: readLearnState(labDir), now });
  if (freshness.ageDays !== null && freshness.ageDays > STALE_POLISH_DAYS) {
    const gap = freshness.ageDays > STALE_GAP_DAYS;
    const since = freshness.basis === "check" ? `was last checked against Microsoft Learn on ${freshness.checkedOn}` : `was built on ${freshness.builtOn} and has not been checked against Microsoft Learn since`;
    add(
      "stale-build",
      gap ? "gap" : "polish",
      null,
      1,
      `This lab ${since}, ${freshness.ageDays} days ago. The product changes often, and a lab has no class date to measure from, so its age is counted from ${freshness.basis === "check" ? "that check" : "the build"} (polish after ${STALE_POLISH_DAYS} days, a gap after ${STALE_GAP_DAYS}).`,
      "Run Check against Microsoft Learn under Finish your lab, read what changed, then update the lab or rebuild it, and export the decks and documents again.",
    );
  }

  if (freshness.curated > 0) {
    add(
      "catalog-steps-share",
      "note",
      null,
      freshness.curated,
      `${freshness.curated} of ${plural(freshness.modules, "module")} (${freshness.curatedPercent} percent) use curated catalog steps that were not read from a live Microsoft Learn page.`,
      "Rehearse those modules before class, or rebuild the lab with Microsoft Learn on so its steps are read from the page.",
    );
  }

  modules.forEach((module, index) => {
    const feature = ids[index] ? getFeature(ids[index]) : null;
    const where = `${module.label} (${module.title})`;
    const links = linksOf(module.lines);

    if (!(feature && featureWantsCode(feature))) {
      const wrong = uniqueByUrl(links.filter((link) => isDeveloperCodePage({ url: link.url, title: link.label })));
      if (wrong.length) {
        add(
          "wrong-source-link",
          "gap",
          module,
          wrong.length,
          `${where}: ${plural(wrong.length, "page")} for developer code (${[...new Set(wrong.map((l) => l.label || l.url))].slice(0, 2).join("; ")}) ${wrong.length === 1 ? "is" : "are"} linked, not the maker's screen.`,
          "Rebuild the lab (the build keeps developer pages out of a maker module's sources), or replace the link with the Microsoft Learn page cited under the step.",
        );
      }
    }

    if (labHarnessOf(manifest) === "standard" && !/^(?:mc|cc)-/.test(String(ids[index] || ""))) {
      const quoted = uniqueByUrl(links.filter((link) => isMicrosoftCopilotHarnessPage(link.url)));
      if (quoted.length) {
        add(
          "harness-quote-mismatch",
          "gap",
          module,
          quoted.length,
          `${where}: ${plural(quoted.length, "page")} for another harness (${[...new Set(quoted.map((l) => l.label || l.url))].slice(0, 2).join("; ")}) ${quoted.length === 1 ? "is" : "are"} linked or quoted, but this lab builds on the Standard harness.`,
          "Rebuild the lab (the build keeps the other harness's articles out of a Standard module's sources), or replace the quote and link with the Standard article.",
        );
      }
    }
  });

  return findings;
}
