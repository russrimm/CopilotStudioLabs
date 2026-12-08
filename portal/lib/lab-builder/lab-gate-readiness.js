/**
 * Lab gate rules for training readiness (docs/training-readiness-top-10.md, items 1 and 2).
 *
 * Kept apart from lab-gate.js so that file only registers them. Both rules read the lab's own text and its
 * manifest request, never the network, like the rest of the gate.
 *
 *   credits-not-mentioned   gap  a Microsoft Copilot harness lab whose Prerequisites never say Copilot Credits
 *   trial-publish-claim     gap  a lab with a publish module that says a free trial is enough
 */

import { isPublishModule } from "./readiness-content.js";

const CREDITS_RE = /\bCopilot Credits\b/i;
const TRIAL_ENOUGH_RE = /\bfree trial\b[^.\n]{0,80}\benough\b|\btrial is enough\b/i;

/** The lines of the lab's "## Prerequisites" section (up to the next "##" heading). */
function prerequisitesText(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^##\s+Prerequisites\s*$/i.test(line));
  if (start < 0) return "";
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join("\n");
}

/**
 * @param {object} input
 * @param {string} input.markdown the lab's index.md
 * @param {string[]} [input.moduleIds] module ids, in order
 * @param {string[]} [input.moduleTitles] module titles, in order
 * @param {string[]} [input.harnesses] the lab's harness ids from its request
 * @param {boolean} [input.isGenerated] a generated lab (hand-written labs are not held to these rules)
 */
export function readinessFindings({ markdown, moduleIds = [], moduleTitles = [], harnesses = [], isGenerated = false } = {}) {
  if (!isGenerated) return [];
  const findings = [];
  const add = (code, message, fix) => findings.push({ code, severity: "gap", module: null, moduleTitle: null, count: 1, message, fix });

  if (harnesses.includes("microsoft-copilot") && !CREDITS_RE.test(prerequisitesText(markdown))) {
    add(
      "credits-not-mentioned",
      "This lab builds on the Microsoft Copilot harness, where creating, previewing, and evaluating an agent spend Copilot Credits, but its Prerequisites never mention Copilot Credits, so nobody is told the environment needs them.",
      "Rebuild the lab, or add a line to Prerequisites that the environment needs Copilot Credits (see Overview of usage-based billing on Microsoft Learn).",
    );
  }

  const publishes = moduleIds.some((id) => isPublishModule({ id })) || moduleTitles.some((name) => isPublishModule({ name }));
  if (publishes && TRIAL_ENOUGH_RE.test(String(markdown ?? ""))) {
    add(
      "trial-publish-claim",
      "The lab says a free trial is enough, but Microsoft Learn says a trial cannot publish an agent, and this lab has a publish module.",
      "Rebuild the lab. A trial can create and test agents; publishing needs a Copilot Studio license or pay-as-you-go billing.",
    );
  }
  return findings;
}
