/**
 * The walkthrough for risk 5 in docs/training-readiness-top-10.md, "the lab cannot pass its own final test": how the trainer
 * checks, before class, that every question the lab asks can be answered from the files and sources the lab provides, and
 * what to do when one cannot. The question map is generated from the lab (manifest.scenarioData, or the lab's own text for a lab
 * built before that was recorded), so the trainer checks real questions and real file names.
 *
 * Confirmed on Learn (2026-12-07): https://learn.microsoft.com/power-apps/maker/data-platform/create-edit-entities-portal
 * (Tables, New table, Create with external data, File (Excel, .CSV)).
 */

import { CREATE_TABLE_FROM_FILE_URL, kindLabel, readLabScenario } from "./scenario-kinds.js";

function stepLabels(manifest, ids) {
  const modules = Array.isArray(manifest?.modules) ? manifest.modules : [];
  return [...new Set(ids.map((id) => modules.find((m) => m.id === id)?.stepLabel).filter(Boolean))];
}

function statusOf(question) {
  if (question.kind === "none" || question.kind === "unknown") return "No lab data needed";
  if (question.answerable === null) return "Test prompt only (no module adds data)";
  return question.answerable ? "Has a source" : "No source in this lab";
}

/** @returns {object|null} a walkthrough (see readiness-walkthroughs.js), or null when the lab asks no sample questions */
export function buildScenarioDataWalkthrough({ manifest = null, markdown = "" } = {}) {
  const lab = readLabScenario({ markdown, manifest });
  if (!lab.promised.length) return null;
  const fromManifest = lab.source === "manifest";
  const data = lab.data;

  const rows = lab.promised.map((question) => {
    const source = data && question.source !== null && question.source !== undefined ? data.sources[question.source] : null;
    const steps = stepLabels(manifest, question.modules || []);
    return [
      `"${question.text}"`,
      question.kind === "none" || question.kind === "unknown" ? "Nothing (the instructions and topics are enough)" : kindLabel(question.kind),
      steps.length ? steps.join(", ") : "None",
      source?.file ? `Sample file ${source.file}` : source?.text || "None provided",
      statusOf(question),
    ];
  });

  const blocked = lab.promised.filter((q) => q.answerable === false);
  const dropped = data?.dropped?.questions || [];
  const intro = [
    `This lab asks ${lab.promised.length} sample question${lab.promised.length === 1 ? "" : "s"} (in the scenario list and in the end-to-end test). A learner can pass the final test only if every one of them can be answered from data the lab provides. The table below was generated from the lab: it shows which module and which source or sample file answers each question.`,
    ...(fromManifest
      ? []
      : ["This lab was built before the generator recorded which source answers which question, so the table is read from the lab's text and its sample-files folders have no files for these sources. Rebuild the lab to get them."]),
    ...(data?.unmatched
      ? [`No module in this lab can use any source of its scenario (${data.sources.map((s) => s.text.charAt(0).toLowerCase() + s.text.slice(1)).join("; ")}), so the questions are test prompts only and the lab promises no data. For real answers, add a module that connects one of these sources (SharePoint knowledge for documents, Dataverse knowledge for a table, File uploads and public websites for a site), or name a service your tool module connects and change the questions to match.`]
      : blocked.length
        ? [`${blocked.length} question${blocked.length === 1 ? " has" : "s have"} no source in this lab (marked in the table). Fix ${blocked.length === 1 ? "it" : "them"} with step 3 before class.`]
        : ["Every question has a source in this lab. Still do steps 1 and 2 once: they take five minutes and catch a question that was edited after the build."]),
    ...(dropped.length
      ? [`The build left out ${dropped.length} question${dropped.length === 1 ? "" : "s"} because no module in this lab adds the data to answer ${dropped.length === 1 ? "it" : "them"}: ${dropped.map((q) => `"${q.text}"`).join("; ")}. Add the module that connects that source to bring ${dropped.length === 1 ? "it" : "them"} back.`]
      : []),
  ];

  const hasTableFile = Boolean(data?.sources?.some((s) => s.kind === "table" && s.file));
  return {
    id: "scenario-data",
    title: "Check that the lab can pass its own final test",
    intro,
    tables: [{ title: "Question map", headers: ["Question", "Needs", "Module", "Source or file", "Status"], rows }],
    steps: [
      {
        doThis: 'List every question under "Questions the finished agent should answer" and under "End-to-end test" in the lab.',
        expect: "A short list that matches the Question column above.",
        ifNot: "A question in the handout that is not in the table was added after the build. Treat it as a blank in step 2.",
      },
      {
        doThis: "Next to each question, write the module and the source or sample file that is supposed to answer it (the table gives them).",
        expect: "Every question has both a module and a source.",
        ifNot: "A blank means the learner cannot pass that question.",
      },
      {
        doThis: `For a blank, either remove the question from the handout, or add its source before class: a document in the SharePoint library (use the sample Word file), a file to upload to the agent, or a table.${
          hasTableFile
            ? ` To create the table from the sample CSV, in Power Apps open Tables, select New table, select Create with external data, select File (Excel, .CSV), upload the file, and select Create (confirmed on Learn on 2026-12-07: ${CREATE_TABLE_FROM_FILE_URL}).`
            : ""
        }`,
        expect: "Every question has a source.",
        ifNot: "Cut the question; never leave it in. A live service has no sample file: name the service you will use, or cut the question.",
      },
      {
        doThis: 'Read each "In your scenario" and "Sample data" line. If one names a source that does not fit its step (a weather service under SharePoint knowledge), tell learners which source to use in that step.',
        expect: "The line matches the step.",
        ifNot: "Add the correction to your speaker notes for that step.",
      },
      {
        doThis: 'Check each "Check your work" item for a second account (for example the user without access) and arrange one.',
        expect: "The account exists and can sign in.",
        ifNot: "Do the check as a demo from your own screen.",
      },
    ],
    detect: "The lab gate catches a module that names the wrong kind of source (scenario-source-mismatch) and a question without a source (question-unanswerable) when the lab is built. Without them, steps 1 and 2 one week before class find it.",
  };
}
