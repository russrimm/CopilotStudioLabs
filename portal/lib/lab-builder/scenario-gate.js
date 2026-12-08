/**
 * Lab gate rules for scenario data (training readiness, risk 5): a module that names a source it cannot use, and a final test
 * question that no module's data can answer. Both read what the lab says (its Markdown) and what the generator recorded
 * (manifest.scenarioData), so they also grade a lab built before the data was recorded. See scenario-kinds.js.
 *
 *   scenario-source-mismatch (gap)  a module's "In your scenario" or "Sample data" line names a scenario source of a kind the
 *                                   module does not connect, for example a SharePoint step told to connect a weather service
 *   question-unanswerable (gap)     a sample question the lab promises, which no module in the lab adds the data for
 */

import { kindLabel, moduleRole, readLabScenario, scenarioCatalog } from "./scenario-kinds.js";

const SCENARIO_LINE = /^\*\*(?:In your scenario|Sample data)\./;

/** What a module of this role can connect, said in words: "documents or a public website". */
function connectsPhrase(role) {
  const kinds = role.connects.map(kindLabel);
  return kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} or ${kinds[kinds.length - 1]}` : kinds[0];
}

/**
 * @param {object} args
 * @param {string} args.markdown the lab's index.md
 * @param {object|null} args.manifest the lab's manifest (or what is known of it at build time)
 * @param {string[]} args.ids module ids in heading order
 * @param {Array<{label: string, title: string, lines: string[]}>} args.modules the Step and Recap sections, in order
 * @param {boolean} args.isGenerated false for a hand-written lab, which is not graded here
 */
export function scenarioDataFindings({ markdown, manifest, ids, modules, isGenerated }) {
  if (!isGenerated) return [];
  const findings = [];
  const catalog = scenarioCatalog();

  modules.forEach((module, index) => {
    const role = moduleRole(ids[index]);
    if (!role) return;
    const text = module.lines.filter((line) => SCENARIO_LINE.test(line)).join(" ").toLowerCase();
    if (!text) return;
    const wrong = [...catalog.sources.values()].filter((source) => text.includes(source.text.toLowerCase()) && !role.connects.includes(source.kind));
    if (!wrong.length) return;
    const where = `${module.label} (${module.title})`;
    findings.push({
      code: "scenario-source-mismatch",
      severity: "gap",
      module: module.label,
      moduleTitle: module.title,
      count: wrong.length,
      message: `${where}: the scenario line names ${wrong.map((s) => `"${s.text}" (${kindLabel(s.kind)})`).join(" and ")}, which this module cannot use; it connects ${connectsPhrase(role)}.`,
      fix: "Rebuild the lab so the module names a source it can connect or a sample file, or tell learners which source to use in this step.",
    });
  });

  const lab = readLabScenario({ markdown, manifest, moduleIds: ids });
  const blocked = lab.promised.filter((question) => question.answerable === false);
  if (blocked.length) {
    const first = blocked[0];
    findings.push({
      code: "question-unanswerable",
      severity: "gap",
      module: null,
      moduleTitle: null,
      count: blocked.length,
      message: `${blocked.length} question${blocked.length === 1 ? " the lab asks cannot" : "s the lab asks cannot"} be answered by the data any module adds, for example "${first.text}" (it needs ${kindLabel(first.kind)}).`,
      fix: "Add the module that connects that source, or remove the question from the lab's handout before class; never leave a question the learner cannot pass.",
    });
  }
  return findings;
}
