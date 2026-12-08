/**
 * The walkthrough for risk 8 in docs/training-readiness-top-10.md, "the lab text no longer matches the product": what the trainer
 * does one week before class to find out what changed since the lab was built, and what to do about it. Generated from the lab, so it
 * lists the modules that use curated steps, the troubleshooting links to open, and the preview modules to name in the opening.
 *
 * The portal labels used here (Finish your lab, Check against Microsoft Learn, Check now, Update this lab from Microsoft Learn,
 * Screenshot Center) are the portal's own, from portal/public/lab-checklist.js and screenshot-center-core.js.
 */

import { getFeature } from "./catalog.js";
import { RECHECK_BEFORE_CLASS_DAYS, freshnessLine, labFreshness, readLearnState } from "./lab-freshness.js";
import { isDeveloperCodePage, isMicrosoftCopilotHarnessPage } from "./source-fit.js";

const LINK = /\[([^\]]*)\]\((https?:[^)\s]+)\)/g;
const STEP_HEADING = /^###\s+Step\s+(\d+)\s*[-\u2013\u2014:]\s*(.*)$/;

/** The links of each step's Troubleshooting section, in lab order. */
function troubleshootingLinks(markdown) {
  const out = [];
  let step = null;
  let inTroubleshooting = false;
  for (const line of String(markdown || "").split(/\r?\n/)) {
    const heading = STEP_HEADING.exec(line);
    if (heading) {
      step = { label: `Step ${heading[1]}`, title: heading[2].trim() };
      inTroubleshooting = false;
      continue;
    }
    if (/^##\s/.test(line) || /^###\s/.test(line)) {
      step = null;
      inTroubleshooting = false;
      continue;
    }
    if (!step) continue;
    if (/^\*\*Troubleshooting\*\*\s*$/.test(line)) {
      inTroubleshooting = true;
      continue;
    }
    if (inTroubleshooting && (/^<details/i.test(line) || /^\*\*[^*]+\*\*\s*$/.test(line))) inTroubleshooting = false;
    if (!inTroubleshooting) continue;
    for (const match of line.matchAll(LINK)) out.push({ step: step.label, title: step.title, label: match[1], url: match[2] });
  }
  return out;
}

/** @returns {object|null} a walkthrough (see readiness-walkthroughs.js), or null for a lab that records no build date or steps */
export function buildFreshnessWalkthrough({ manifest = null, markdown = "", labDir = null, now = new Date() } = {}) {
  const freshness = labFreshness({ manifest, learnState: readLearnState(labDir), now });
  if (!freshness.hasData) return null;

  const modules = Array.isArray(manifest?.modules) ? manifest.modules.filter((m) => m?.role !== "prerequisite") : [];
  const preview = modules.filter((m) => getFeature(m.id)?.availability === "preview");
  const curated = modules.filter((m) => m?.steps?.source === "catalog-fallback");
  const links = troubleshootingLinks(markdown).filter((link) => Number(link.step.replace(/\D/g, "")) <= 3);

  const tables = [];
  if (curated.length) {
    tables.push({
      title: "Modules that use curated steps (rehearse these first)",
      headers: ["Module", "Why it needs a look"],
      rows: curated.map((m) => [`${m.stepLabel || ""} ${m.name || m.id}`.trim(), "Its steps come from this repository's curated catalog and were not read from a live Microsoft Learn page."]),
    });
  }
  if (links.length) {
    tables.push({
      title: "Troubleshooting links in Step 1 to 3 (open each one)",
      headers: ["Module", "Link", "Address", "What to expect"],
      rows: links.map((link) => [
        `${link.step} ${link.title}`.trim(),
        link.label,
        link.url,
        isDeveloperCodePage({ url: link.url, title: link.label })
          ? "Wrong: a page about developer code. Replace it with the page cited under the step."
          : isMicrosoftCopilotHarnessPage(link.url)
            ? "Check the harness: this is a Microsoft Copilot harness article."
            : "A page about the maker experience.",
      ]),
    });
  }
  if (preview.length) {
    tables.push({
      title: "Preview modules to name in your opening",
      headers: ["Module", "Note"],
      rows: preview.map((m) => [`${m.stepLabel || ""} ${m.name || m.id}`.trim(), "Preview: it might be unavailable in the tenant or change before general availability."]),
    });
  }

  return {
    id: "lab-freshness",
    title: "Check the lab against the product one week before class",
    intro: [
      freshnessLine(freshness),
      `A lab is a snapshot of Microsoft Learn on the day it was built, and it carries no class date, so it cannot tell you how old is too old for your session. Count back ${RECHECK_BEFORE_CLASS_DAYS} days from class and do the steps below then, and once more the day before.`,
    ].filter(Boolean),
    tables,
    steps: [
      {
        doThis: "Open the lab in the portal. Under Finish your lab, choose Check now on Check against Microsoft Learn (it says Check again if the lab was checked before).",
        expect: 'The result says "Up to date", or that Microsoft Learn changed some modules.',
        ifNot: "If Microsoft Learn changed modules, choose Update this lab from Microsoft Learn, read what changed, then export the decks and documents again.",
      },
      {
        doThis: "Open the Screenshot Center.",
        expect: "No outdated or pending pictures, and each picture shows the screen the lab teaches (the lab's harness, for a product that has harnesses).",
        ifNot: "Retake the pictures, or hide the module's picture and tell learners the screen may differ.",
      },
      {
        doThis: `Run each module in the first table above yourself in a non-production tenant (or in your rehearsal).${curated.length ? "" : " This lab has no curated-step modules."}`,
        expect: "Every step matches the screen.",
        ifNot: "Fix the step text in your copy, or demonstrate that module yourself instead of having learners follow it.",
      },
      {
        doThis: "Open every troubleshooting link in the second table.",
        expect: "Each page is about the maker experience the lab teaches (the lab's harness, for a product that has harnesses).",
        ifNot: "Replace the link with the Microsoft Learn page cited under that step.",
      },
      {
        doThis: "Note which modules are preview (the third table) and say so in your opening.",
        expect: "Preview modules are named before learners start.",
        ifNot: "None.",
      },
    ],
    detect: `One week before class: Check now and the Screenshot Center. The day before: a second Check now. Thirty minutes before: open the first module and compare Step 1 with the live screen. The lab gate reports an old lab (stale-build), the curated-step share (catalog-steps-share), a link to a developer page (wrong-source-link), and a Standard lab that links a Microsoft Copilot harness article (harness-quote-mismatch).`,
  };
}
