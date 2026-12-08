/**
 * Scenario data that matches the module (training readiness, risk 5: "the lab cannot pass its own final test").
 *
 * A lab's scenario (scenario-profiles.json) names knowledge sources and sample questions. Before this file, the
 * generator picked a source and a question for a module by the module's position, so a SharePoint module could be
 * told to connect "a public weather or grid-status service" and the final test could ask for data no module adds.
 *
 * Each knowledge source now has a kind, parallel to its text:
 *   documents    files in a SharePoint library or uploaded as a file (the lab generates a Word sample)
 *   table        a Dataverse table (the lab generates a CSV sample, and says how to create the table from it)
 *   website      a public website (the learner or trainer picks the site; no file is generated)
 *   web-service  a live service or API that a tool calls (the trainer names it; no file is generated)
 * and each sample question points at the source that answers it (sampleQuestionSources, null when it needs no lab data).
 * scenario-sample-data.json holds the fictional answers and table rows. This file:
 *   - validates all of that when the planner loads the profiles,
 *   - works out, for the modules a lab really has, which sources they can use and which questions can be answered,
 *     and drops what cannot be built or answered (planScenarioData / alignScenarioToModules),
 *   - writes the module sentences that name a source or a sample file the module can use,
 *   - tells the lab gate and the facilitator guide what a lab built before this existed promised.
 * Pure Node, no dependency outside this folder.
 *
 * Learn pages behind the module roles (read 2026-12-07; the file types are for the Standard harness):
 *   https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-file-upload (uploaded files: Word, Excel, PowerPoint, PDF, text, Markdown, CSV and more)
 *   https://learn.microsoft.com/microsoft-copilot-studio/requirements-quotas (SharePoint sites as knowledge: Word, PowerPoint, and PDF files; so the sample document is a Word file)
 *   https://learn.microsoft.com/power-apps/maker/data-platform/create-edit-entities-portal (Tables, New table, Create with external data, File (Excel, .CSV))
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SOURCE_KINDS = Object.freeze(["documents", "table", "website", "web-service"]);
export const SCENARIO_DATA_VERSION = 1;

/** The Learn page that says how to create a Dataverse table from a CSV file. */
export const CREATE_TABLE_FROM_FILE_URL = "https://learn.microsoft.com/power-apps/maker/data-platform/create-edit-entities-portal";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIND_LABEL = Object.freeze({ documents: "documents", table: "a table", website: "a public website", "web-service": "a live service" });

// ── Loading and validating the profiles ─────────────────────────────────────

let sampleDataCache = null;
function readSampleData() {
  if (!sampleDataCache) sampleDataCache = JSON.parse(fs.readFileSync(path.join(HERE, "scenario-sample-data.json"), "utf8"));
  return sampleDataCache;
}

/** Add the fictional answers and table rows (scenario-sample-data.json) to each profile, in place. */
export function attachScenarioSampleData(profiles) {
  const data = readSampleData();
  for (const group of ["industries", "departments"]) {
    for (const [id, extra] of Object.entries(data[group] || {})) {
      const target = profiles?.[group]?.[id];
      if (!target) continue;
      target.sampleAnswers = extra.sampleAnswers;
      target.sampleTables = extra.sampleTables;
    }
  }
  return profiles;
}

function validateProfile(label, profile) {
  const problems = [];
  const sources = profile.knowledgeSources || [];
  const questions = profile.sampleQuestions || [];
  const kinds = profile.knowledgeSourceKinds;
  if (!Array.isArray(kinds) || kinds.length !== sources.length) {
    problems.push(`${label}: knowledgeSourceKinds must give one kind for each of the ${sources.length} knowledgeSources`);
  } else {
    kinds.forEach((kind, index) => {
      if (!SOURCE_KINDS.includes(kind)) problems.push(`${label}: knowledgeSourceKinds[${index}] is "${kind}"; use one of ${SOURCE_KINDS.join(", ")}`);
    });
  }
  const pointers = profile.sampleQuestionSources;
  if (!Array.isArray(pointers) || pointers.length !== questions.length) {
    problems.push(`${label}: sampleQuestionSources must give one source index (or null) for each of the ${questions.length} sampleQuestions`);
  } else {
    pointers.forEach((pointer, index) => {
      if (pointer !== null && !(Number.isInteger(pointer) && pointer >= 0 && pointer < sources.length)) {
        problems.push(`${label}: sampleQuestionSources[${index}] must be null or the index of a knowledge source`);
      }
    });
  }
  const answers = profile.sampleAnswers;
  const tables = profile.sampleTables;
  if (!Array.isArray(answers) || answers.length !== questions.length) {
    problems.push(`${label}: scenario-sample-data.json needs sampleAnswers with one entry for each of the ${questions.length} sampleQuestions`);
  }
  if (!Array.isArray(tables) || tables.length !== sources.length) {
    problems.push(`${label}: scenario-sample-data.json needs sampleTables with one entry for each of the ${sources.length} knowledgeSources`);
  }
  if (problems.length) return problems;
  questions.forEach((_, index) => {
    const pointer = pointers[index];
    const kind = pointer === null ? "none" : kinds[pointer];
    if ((kind === "documents" || kind === "table") && !String(answers[index] || "").trim()) {
      problems.push(`${label}: sampleAnswers[${index}] is empty but its question is answered by ${KIND_LABEL[kind]}`);
    }
  });
  sources.forEach((_, index) => {
    const table = tables[index];
    if (kinds[index] !== "table") {
      if (table) problems.push(`${label}: sampleTables[${index}] must be null because that source is not a table`);
      return;
    }
    if (!table || !Array.isArray(table.columns) || table.columns.length < 2 || !Array.isArray(table.rows) || table.rows.length < 3) {
      problems.push(`${label}: sampleTables[${index}] needs columns (at least 2) and rows (at least 3)`);
    } else if (table.rows.some((row) => !Array.isArray(row) || row.length !== table.columns.length)) {
      problems.push(`${label}: sampleTables[${index}] has a row whose length differs from its columns`);
    }
  });
  return problems;
}

/** Every problem with the scenario kinds, pointers, answers, and tables of the shipped profiles. An empty list means they agree. */
export function validateScenarioProfiles(profiles) {
  const problems = [];
  for (const group of ["industries", "departments"]) {
    for (const [id, profile] of Object.entries(profiles?.[group] || {})) problems.push(...validateProfile(`${group}/${id}`, profile));
  }
  return problems;
}

/** Throws one error naming every problem, so a bad edit to the profiles fails at load, never in a learner's lab. */
export function assertScenarioProfiles(profiles) {
  const problems = validateScenarioProfiles(profiles);
  if (problems.length) throw new Error(`scenario-profiles.json and scenario-sample-data.json disagree:\n- ${problems.join("\n- ")}`);
  return profiles;
}

/** Plain scenario data for a profile that has none of its own (the default profile and a custom scenario). */
export const GENERIC_SCENARIO_DATA = Object.freeze({
  knowledgeSourceKinds: ["documents", "website", "table"],
  sampleQuestionSources: [0, 2, 0],
  sampleAnswers: [
    "Requests are answered within 2 business days, and urgent requests go to the team lead for sign-off.",
    "Request 1042 is In Review and is owned by the operations team.",
    "Contact the operations help desk, which routes exceptions to the team lead.",
  ],
  sampleTables: [
    null,
    null,
    {
      name: "Operational records",
      columns: ["Request number", "Department", "Status", "Owner team", "Last updated"],
      rows: [
        ["1041", "Finance", "Approved", "Operations", "2026-02-10"],
        ["1042", "Operations", "In Review", "Operations", "2026-02-12"],
        ["1043", "HR", "Open", "People", "2026-02-14"],
        ["1044", "IT", "Escalated", "Technology", "2026-02-15"],
      ],
    },
  ],
});

// ── Reading a profile ───────────────────────────────────────────────────────

/** The kind of a source from its text, for a profile that does not carry kinds. */
export function inferSourceKind(text) {
  const t = String(text || "").toLowerCase();
  if (/\bdataverse\b|\btable\b/.test(t)) return "table";
  if (/\bservice\b|\bapi\b/.test(t)) return "web-service";
  if (/\binternal\b|\bsharepoint\b|\blibrary\b|\bhandbook\b|\bdocuments?\b|\bexcel\b|\breport\b/.test(t)) return "documents";
  if (/\bpublic\b|\bsite\b|\bwebsite\b|\bportal\b|\bweb\b/.test(t)) return "website";
  return "documents";
}

/**
 * The sources and questions of a profile, each with its kind.
 * A question's `sourceIndex` is the source that answers it, null when it needs no lab data, and undefined when the profile
 * does not say (a custom scenario), in which case the question is left alone.
 */
export function scenarioItems(profile) {
  const texts = Array.isArray(profile?.knowledgeSources) ? profile.knowledgeSources : [];
  const kinds = Array.isArray(profile?.knowledgeSourceKinds) && profile.knowledgeSourceKinds.length === texts.length ? profile.knowledgeSourceKinds : texts.map(inferSourceKind);
  const tables = Array.isArray(profile?.sampleTables) && profile.sampleTables.length === texts.length ? profile.sampleTables : [];
  const sources = texts.map((text, index) => ({ index, text, kind: kinds[index], table: kinds[index] === "table" ? tables[index] || null : null }));
  const questionTexts = Array.isArray(profile?.sampleQuestions) ? profile.sampleQuestions : [];
  const pointers = Array.isArray(profile?.sampleQuestionSources) && profile.sampleQuestionSources.length === questionTexts.length ? profile.sampleQuestionSources : null;
  const answers = Array.isArray(profile?.sampleAnswers) && profile.sampleAnswers.length === questionTexts.length ? profile.sampleAnswers : [];
  const questions = questionTexts.map((text, index) => {
    const sourceIndex = pointers ? pointers[index] : undefined;
    const kind = sourceIndex === undefined ? "unknown" : sourceIndex === null ? "none" : sources[sourceIndex]?.kind || "unknown";
    return { index, text, sourceIndex, kind, answer: answers[index] || null };
  });
  return { sources, questions };
}

/**
 * Take items from each list in turn, as the planner always did, but keep every picked question's source in the source list.
 * `lists` holds one { sources, questions } per department (see scenarioItems). Returns the parallel profile fields.
 */
export function mergeScenarioItems(lists, { sourceLimit, questionLimit }) {
  const takeInTurn = (arrays, limit, keyOf) => {
    const picked = [];
    const seen = new Set();
    for (let i = 0; picked.length < limit && arrays.some((a) => i < a.length); i += 1) {
      arrays.forEach((array, listIndex) => {
        if (picked.length >= limit || i >= array.length) return;
        const key = keyOf(array[i]);
        if (seen.has(key)) return;
        seen.add(key);
        picked.push({ item: array[i], listIndex });
      });
    }
    return picked;
  };
  const questionPicks = takeInTurn(lists.map((l) => l.questions), questionLimit, (q) => q.text);
  let sourcePicks = takeInTurn(lists.map((l) => l.sources), sourceLimit, (s) => s.text);
  const same = (pick, listIndex, sourceIndex) => pick.listIndex === listIndex && pick.item.index === sourceIndex;
  for (const { item, listIndex } of questionPicks) {
    if (item.sourceIndex === null || item.sourceIndex === undefined) continue;
    if (sourcePicks.some((pick) => same(pick, listIndex, item.sourceIndex))) continue;
    const wanted = lists[listIndex].sources[item.sourceIndex];
    if (!wanted) continue;
    const needed = (pick) => questionPicks.some((q) => q.listIndex === pick.listIndex && q.item.sourceIndex === pick.item.index);
    const room = sourcePicks.length < sourceLimit ? sourcePicks.length : sourcePicks.map(needed).lastIndexOf(false);
    if (room < 0) continue;
    const entry = { item: wanted, listIndex };
    if (room === sourcePicks.length) sourcePicks = [...sourcePicks, entry];
    else sourcePicks = [...sourcePicks.slice(0, room), ...sourcePicks.slice(room + 1), entry];
  }
  const sources = sourcePicks.map((pick) => pick.item);
  return {
    knowledgeSources: sources.map((s) => s.text),
    knowledgeSourceKinds: sources.map((s) => s.kind),
    sampleTables: sources.map((s) => s.table),
    sampleQuestions: questionPicks.map((p) => p.item.text),
    sampleQuestionSources: questionPicks.map((p) => {
      if (p.item.sourceIndex === null || p.item.sourceIndex === undefined) return null;
      const at = sourcePicks.findIndex((pick) => same(pick, p.listIndex, p.item.sourceIndex));
      return at < 0 ? null : at;
    }),
    sampleAnswers: questionPicks.map((p) => p.item.answer),
  };
}

// ── What a module can use ───────────────────────────────────────────────────

const FILES = Object.freeze({ primary: "documents", connects: ["documents", "website"], uploads: ["table"] });
// Agent Builder takes Word, PowerPoint, PDF, text, and Excel files, but not CSV (Learn: Add knowledge sources to an agent in Agent Builder,
// "File types and size limits", read 2026-12-08), so a table cannot be handed over as a file there.
const AGENT_BUILDER_FILES = Object.freeze({ primary: "documents", connects: ["documents", "website"], uploads: [] });
const TOOL = Object.freeze({ primary: "web-service", connects: ["web-service"], uploads: [] });

/**
 * What a module adds to the agent: `connects` are the kinds of source its steps connect, `uploads` are the kinds the
 * learner can take in as an uploaded sample file instead (a table as a CSV), and `primary` is the kind its scenario line names.
 * A module that is not here adds no data (a module about channels or publishing).
 */
const MODULE_ROLES = Object.freeze({
  "knowledge-sharepoint": { primary: "documents", connects: ["documents"], uploads: [] },
  "knowledge-files-web": FILES,
  "knowledge-dataverse": { primary: "table", connects: ["table"], uploads: [] },
  "mc-knowledge": FILES,
  "cc-knowledge": FILES,
  "dca-agent-builder-knowledge": AGENT_BUILDER_FILES,
  "connector-tools": TOOL,
  "custom-connectors": TOOL,
  "mcp-servers": TOOL,
  "mc-tools": TOOL,
  "mc-tools-mcp": TOOL,
  "cc-add-tools": TOOL,
  "cc-mcp-server": TOOL,
});

export function moduleRole(featureOrId) {
  const id = typeof featureOrId === "string" ? featureOrId : featureOrId?.id;
  return MODULE_ROLES[String(id || "")] || null;
}

// ── Sample file names ───────────────────────────────────────────────────────

/** The part of a source's text that says what it holds: "A SharePoint library of safety procedures" gives "safety-procedures". */
export function sampleFileStem(text) {
  let t = String(text || "").trim();
  const cut = /\b(?:of|holding)\s+/i.exec(t);
  if (cut) t = t.slice(cut.index + cut[0].length);
  // Small words are left out of a file name, so it stays short and a word in it (such as "and") is never mistaken for text to reword.
  const words = t.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !FILE_NAME_SKIP.has(word));
  let slug = words.join("-");
  if (slug.length > 48) {
    const cutAt = slug.lastIndexOf("-", 48);
    slug = slug.slice(0, cutAt > 12 ? cutAt : 48).replace(/-+$/g, "");
  }
  return slug || "scenario-data";
}

const FILE_NAME_SKIP = new Set(["a", "an", "and", "or", "of", "the", "your", "for", "with", "to", "in"]);

const FILE_EXTENSION = Object.freeze({ documents: ".docx", table: ".csv" });

// ── Planning the data of one lab ────────────────────────────────────────────

const sentenceCase = (text) => {
  const t = String(text || "").trim();
  return t ? `${t[0].toUpperCase()}${t.slice(1)}` : t;
};

/**
 * Work out, for the modules a lab really has, which sources each module can use and which sample questions can be answered.
 * Returns the data to record in the manifest and the profile fields to keep (what cannot be built or answered is dropped).
 *
 * `mode` is "data" when some module adds data, and "prompts-only" when none does (a lab about instructions and publishing):
 * its questions are test prompts for the instructions, nothing promises lab data, and nothing is dropped.
 */
export function planScenarioData(profile, features = []) {
  const { sources, questions } = scenarioItems(profile);
  const modules = (features || [])
    .filter((feature) => feature && !feature.prerequisite)
    .map((feature) => ({ id: String(feature.id), role: moduleRole(feature) }))
    .filter((module) => module.role);
  const mode = modules.length ? "data" : "prompts-only";
  const buildable = (source) => source.kind === "documents" || (source.kind === "table" && Boolean(source.table));

  const planned = sources.map((source) => {
    const via = [];
    for (const module of modules) {
      if (module.role.connects.includes(source.kind) && (source.kind !== "table" || source.table)) via.push({ module: module.id, route: "connect" });
      else if (module.role.uploads.includes(source.kind) && buildable(source)) via.push({ module: module.id, route: "upload" });
    }
    return { ...source, via, used: via.length > 0 };
  });

  const isAnswerable = (question) => {
    if (question.kind === "none" || question.kind === "unknown") return true;
    return Boolean(planned[question.sourceIndex]?.used);
  };
  // No module in this lab can use any source of the scenario (a tool module in a scenario whose sources are documents and tables), or none
  // of its questions can be answered from what the modules add. The lab then has no data to promise: its questions are test prompts, as in
  // a lab with no data module, and the facilitator guide says so. A lab built this way is never graded as asking what it cannot answer.
  const unmatched = mode === "data" && (!planned.some((source) => source.used) || (questions.length > 0 && !questions.some(isAnswerable)));
  const asPrompts = mode === "prompts-only" || unmatched;
  const answerable = (question) => asPrompts || isAnswerable(question);
  const keepQuestions = questions.filter(answerable);
  const keepSources = asPrompts ? planned : planned.filter((source) => source.used);

  const names = new Set();
  const withFiles = keepSources.map((source) => {
    if (!buildable(source) || !source.used) return { ...source, file: null };
    const stem = sampleFileStem(source.text);
    let file = `${stem}${FILE_EXTENSION[source.kind]}`;
    for (let n = 2; names.has(file); n += 1) file = `${stem}-${n}${FILE_EXTENSION[source.kind]}`;
    names.add(file);
    return { ...source, file };
  });

  const sourceAt = (oldIndex) => withFiles.findIndex((source) => source.index === oldIndex);
  const kept = new Set(keepQuestions.map((q) => q.index));
  const questionRecords = keepQuestions.map((question) => {
    const source = question.sourceIndex === null || question.sourceIndex === undefined ? null : planned[question.sourceIndex];
    const via = source?.via || [];
    const ok = answerable(question);
    return {
      text: question.text,
      kind: question.kind,
      source: sourceAt(question.sourceIndex) < 0 ? null : sourceAt(question.sourceIndex),
      modules: via.map((v) => v.module),
      route: question.kind === "none" || question.kind === "unknown" ? question.kind : via.some((v) => v.route === "connect") ? "connect" : via.length ? "upload" : "unmatched",
      answerable: asPrompts ? null : ok,
      answer: question.answer,
    };
  });

  const profileFields = {
    knowledgeSources: withFiles.map((source) => source.text),
    knowledgeSourceKinds: withFiles.map((source) => source.kind),
    sampleTables: withFiles.map((source) => source.table),
    sampleQuestions: keepQuestions.map((question) => question.text),
    sampleQuestionSources: questionRecords.map((record) => record.source),
    sampleAnswers: keepQuestions.map((question) => question.answer),
  };

  const data = {
    version: SCENARIO_DATA_VERSION,
    mode,
    ...(unmatched ? { unmatched: true } : {}),
    sources: withFiles.map((source) => ({
      text: source.text,
      kind: source.kind,
      file: source.file,
      via: source.via,
      ...(source.file && source.kind === "table" ? { table: source.table } : {}),
    })),
    questions: questionRecords,
    dropped: {
      sources: mode === "data" && !unmatched ? planned.filter((s) => !s.used && !keepSources.includes(s)).map((s) => ({ text: s.text, kind: s.kind })) : [],
      questions: questions.filter((q) => !kept.has(q.index)).map((q) => ({ text: q.text, kind: q.kind })),
    },
  };
  return { data, profileFields };
}

const planCache = new WeakMap();

/** The plan's scenario data: the recorded data when the plan was aligned, otherwise worked out from the profile and the modules. */
export function scenarioDataOf(plan) {
  if (plan?.scenarioData) return plan.scenarioData;
  if (!plan?.profile) return null;
  if (!planCache.has(plan)) planCache.set(plan, planScenarioData(plan.profile, plan.features || []).data);
  return planCache.get(plan);
}

/**
 * The plan with its profile cut down to the sources and questions its modules can use, and the data recorded on it.
 * Call it once the modules are final (after any module was dropped), before the lab text is composed.
 */
export function alignScenarioToModules(plan) {
  if (!plan?.profile || plan.scenarioData) return plan;
  const { data, profileFields } = planScenarioData(plan.profile, plan.features || []);
  const withContext = { ...data, scenario: { agentName: plan.profile.agentName || "", domain: plan.profile.domain || "" } };
  return { ...plan, profile: { ...plan.profile, ...profileFields }, scenarioData: withContext };
}

// ── Sentences for a module ──────────────────────────────────────────────────

const lowerFirst = (text) => (text ? `${String(text)[0].toLowerCase()}${String(text).slice(1)}` : "");
const code = (text) => `\`${text}\``;
/** A sentence ends with one full stop, unless a quoted question already ends it. */
const finish = (text) => (/[.?!]["\u201d]$/.test(text) ? text : `${text}.`);

/** The kind a module's scenario line should name a source of. */
export function neededKind(feature) {
  return moduleRole(feature)?.primary || null;
}

/** What a module that adds data names when the scenario has no source of a kind it can use: its own neutral wording, never another kind's source. */
const NO_SOURCE_OF_ITS_KIND = Object.freeze({ "web-service": "the live service your trainer names", table: "your own table of sample data" });

/**
 * The text of the profile source a module can use. A module that adds data (it has a role) only ever names a source of a kind it can
 * connect: its own kind first, else another kind it connects. When the scenario has none, it gets neutral wording, so a connector never
 * names a table or a document library it cannot use (the lab gate's scenario-source-mismatch). A module that adds no data keeps the older
 * choice: the first documents source, else the first source. Pass `fallback` (even null) to use it where there is nothing to name.
 */
export function pickSourceText(profile, feature, fallback = undefined) {
  const none = fallback === undefined ? "your approved SharePoint library" : fallback;
  const { sources } = scenarioItems(profile);
  if (!sources.length) return none;
  const role = moduleRole(feature);
  if (role) {
    const usable = sources.find((s) => s.kind === role.primary) || sources.find((s) => role.connects.includes(s.kind));
    if (usable) return usable.text;
    return fallback === undefined ? NO_SOURCE_OF_ITS_KIND[role.primary] || none : none;
  }
  return (sources.find((s) => s.kind === "documents") || sources[0]).text;
}

/** The sample question a module should use: one its own data answers, else the module's turn in the list. */
export function pickQuestionText(profile, feature, index = 0, fallback = "a representative user request") {
  const { questions } = scenarioItems(profile);
  if (!questions.length) return fallback;
  const kind = neededKind(feature);
  if (kind) {
    const match = questions.find((q) => q.kind === kind) || (kind === "table" ? null : questions.find((q) => q.kind === "documents"));
    if (match) return match.text;
  }
  return questions[index % questions.length].text;
}

function moduleNameOf(plan, moduleId) {
  const feature = (plan?.features || []).find((f) => f.id === moduleId);
  return feature?.name || "";
}

function filesFor(data, moduleId, kind) {
  return (data?.sources || []).filter((s) => s.file && (!kind || s.kind === kind) && s.via.some((v) => v.module === moduleId));
}

/**
 * The sources whose sample file a module hands out. A document goes to the first module that uses it (the SharePoint
 * module always gets its own), so the same Word file is not uploaded twice; a table goes to every module that uses it.
 */
export function sourcesForModule(data, moduleId) {
  const ownsDocument = (source) => moduleId === "knowledge-sharepoint" || source.via[0].module === moduleId;
  return [...filesFor(data, moduleId, "documents").filter(ownsDocument), ...filesFor(data, moduleId, "table")];
}

/** The short name of what a source holds, for a file title: "A SharePoint library of safety procedures" gives "Safety procedures". */
export function sourceTitle(text) {
  let t = String(text || "").trim();
  const cut = /\b(?:of|holding)\s+/i.exec(t);
  if (cut) t = t.slice(cut.index + cut[0].length);
  return sentenceCase(t.replace(/^(?:the|your)\s+/i, ""));
}

/** Questions a module's data answers: the question and the answer the learner should see. */
function questionsFor(data, moduleId) {
  return (data?.questions || []).filter((q) => q.modules.includes(moduleId) && q.kind !== "none" && q.kind !== "unknown");
}

/**
 * The "In your scenario" sentence for a module that adds data, naming the source or sample file it can use.
 * Null when the module adds none, or the profile has nothing of the kind it needs (the caller keeps its own sentence then).
 */
export function scenarioModuleNote(plan, feature, { name, audience, entityList, domain }) {
  const role = moduleRole(feature);
  const data = scenarioDataOf(plan);
  if (!role || !data) return null;
  const id = feature.id;
  const asked = questionsFor(data, id);
  const ask = (q) => (q ? ` when ${audience} ask "${q.text}"` : "");
  if (role.primary === "web-service") {
    const service = (data.sources || []).find((s) => s.kind === "web-service");
    if (!service) return null;
    const q = (data.questions || []).find((x) => x.kind === "web-service" && x.modules.includes(id));
    return `${finish(`Wire this action into ${name} to reach ${lowerFirst(service.text)}, so answers about ${entityList} come from it${ask(q)}`)} No sample file is provided for a live service: your trainer names the service to use.`;
  }
  if (role.primary === "table") {
    const table = filesFor(data, id, "table")[0];
    if (!table) return null;
    return finish(`Create your table from the sample file ${code(table.file)} (${lowerFirst(table.text)}), then add that table to ${name} as knowledge so answers about ${entityList} come from its rows${ask(asked.find((q) => q.kind === "table"))}`);
  }
  const docs = filesFor(data, id, "documents");
  const tables = (data.sources || []).filter((s) => s.kind === "table" && s.file && s.via.some((v) => v.module === id && v.route === "upload"));
  const websites = (data.sources || []).filter((s) => s.kind === "website" && s.via.some((v) => v.module === id));
  const q = asked[0];
  if (id === "knowledge-sharepoint") {
    const doc = docs[0];
    if (!doc) return null;
    return finish(`Use the sample file ${code(doc.file)} in ${lowerFirst(doc.text)}. Your trainer adds it to the shared library once, so do not upload another copy; if you work alone, add it to your own library. Then add that site or library to ${name} as knowledge so answers about ${entityList} cite it${ask(q)}`);
  }
  // A document an earlier module already added is not uploaded a second time.
  const newDocs = docs.filter((s) => s.via[0].module === id);
  const uploads = [...newDocs.map((s) => code(s.file)), ...tables.map((s) => `${code(s.file)} (the rows of ${lowerFirst(s.text.replace(/^an?\s+dataverse\s+table\s+of\s+/i, "a table of "))})`)];
  const site = websites[0] ? `add ${lowerFirst(websites[0].text)} as a public website` : "";
  if (!uploads.length && !site) return null;
  const list = uploads.length === 1 ? uploads[0] : `${uploads.slice(0, -1).join(", ")} and ${uploads[uploads.length - 1]}`;
  const upload = uploads.length ? `Upload the sample file${uploads.length === 1 ? "" : "s"} ${list} to ${name} as files` : "";
  const sentence = [upload, site].filter(Boolean).join(", and ");
  return finish(`${sentenceCase(sentence)}, so answers about ${entityList} come from ${uploads.length ? "them" : "it"}${ask(tables.length ? asked.find((x) => x.kind === "table") || q : q)}`);
}

/** The "Sample data" lines for a module that adds data; null when the module adds none. */
export function scenarioSampleLines(plan, feature, { name }) {
  const role = moduleRole(feature);
  const data = scenarioDataOf(plan);
  if (!role || !data) return null;
  const id = feature.id;
  const files = sourcesForModule(data, id);
  const handed = files.map((source) => data.sources.indexOf(source));
  const asked = questionsFor(data, id).filter((q) => !handed.length || handed.includes(q.source));
  if (!files.length && !asked.length) return null;
  const parts = [];
  for (const source of files) {
    if (source.kind === "table" && source.via.some((v) => v.module === id && v.route === "connect")) {
      parts.push(
        `Create the table first: in Power Apps, open **Tables**, select **New table**, select **Create with external data**, select **File (Excel, .CSV)**, upload ${code(source.file)}, and select **Create** ([Create and edit tables using Power Apps](${CREATE_TABLE_FROM_FILE_URL})).`,
      );
    } else if (source.kind === "table") {
      parts.push(`Use ${code(source.file)}, the rows of ${lowerFirst(source.text.replace(/^an?\s+dataverse\s+table\s+of\s+/i, "a table of "))}, as an uploaded file.`);
    } else {
      parts.push(`Use ${code(source.file)}, which holds the content for ${lowerFirst(source.text)}.`);
    }
  }
  const lead = parts.length ? `**Sample data.** ${parts.join(" ")} Then ask ${name}: ` : `**Sample prompt.** Try asking ${name}: `;
  const lines = ["", `${lead}${asked.slice(0, 2).map((q) => `"${q.text}"`).join(" and ") || "a question about the sample data"}`];
  const expected = asked.slice(0, 2).filter((q) => q.answer);
  for (const q of expected) lines.push("", `The answer to "${q.text}" should say: ${q.answer}`);
  return lines;
}

/** The bullets of "Scenario data you will need": each source, with the sample file that stands for it and the step that uses it. */
export function scenarioDataBullets(plan, { esc = (t) => t } = {}) {
  const data = scenarioDataOf(plan);
  const sources = plan?.profile?.knowledgeSources || [];
  if (!data || data.sources.length !== sources.length) return sources.map(esc);
  return data.sources.map((source) => {
    const base = esc(source.text);
    const handing = source.kind === "documents" ? source.via.filter((v, i) => i === 0 || v.module === "knowledge-sharepoint") : source.via;
    const modules = [...new Set(handing.map((v) => moduleNameOf(plan, v.module)).filter(Boolean))];
    const where = modules.length ? `, in the sample-files folder of the ${modules.join(" and ")} module${modules.length === 1 ? "" : "s"}` : "";
    if (source.file && source.kind === "table") {
      const needsTable = source.via.some((v) => v.route === "connect");
      return `${base}. Sample file: ${code(source.file)}${where}. ${needsTable ? "Create the table from it before class: in Power Apps, open Tables, select New table, select Create with external data, select File (Excel, .CSV), upload the file, and select Create." : "It is uploaded as a file there, so no table is needed."}`;
    }
    if (source.file) return `${base}. Sample file: ${code(source.file)}${where}.`;
    if (source.kind === "website") return `${base}. Choose a public site your trainer approves; no file is provided.`;
    if (source.kind === "web-service") return `${base}. A live service your trainer names; no sample file is provided.`;
    return base;
  });
}

// ── Reading a lab that was built without scenario data ──────────────────────

let catalogCache = null;

/** Every source and question the shipped profiles know, with the kind of the source that answers it. */
export function scenarioCatalog() {
  if (catalogCache) return catalogCache;
  const profiles = JSON.parse(fs.readFileSync(path.join(HERE, "scenario-profiles.json"), "utf8"));
  const sources = new Map();
  const questions = new Map();
  for (const group of ["industries", "departments"]) {
    for (const profile of Object.values(profiles[group] || {})) {
      const items = scenarioItems(profile);
      for (const s of items.sources) sources.set(s.text.toLowerCase(), { text: s.text, kind: s.kind });
      for (const q of items.questions) questions.set(q.text.toLowerCase(), { text: q.text, kind: q.kind });
    }
  }
  catalogCache = { sources, questions };
  return catalogCache;
}

/**
 * What a lab promises and what its modules add, read from its Markdown and manifest.
 * A lab built with scenario data carries it in manifest.scenarioData; an older one is read by matching the shipped
 * profiles' texts, and only counts a module as answering a question when its steps connect a source of that kind (it
 * has no sample file to upload).
 */
export function readLabScenario({ markdown = "", manifest = null, moduleIds = [] } = {}) {
  const ids = (moduleIds.length ? moduleIds : (manifest?.modules || []).filter((m) => m.role !== "prerequisite").map((m) => m.id)).map(String);
  const modules = ids.map((id) => ({ id, role: moduleRole(id) })).filter((m) => m.role);
  if (manifest?.scenarioData?.version) return { source: "manifest", modules, data: manifest.scenarioData, promised: manifest.scenarioData.questions.map((q) => ({ text: q.text, kind: q.kind, answerable: q.answerable, modules: q.modules, source: q.source })) };
  const catalog = scenarioCatalog();
  const text = String(markdown || "").toLowerCase();
  const promised = [];
  for (const [key, question] of catalog.questions) {
    if (question.kind === "none" || question.kind === "unknown") continue;
    if (!text.includes(`"${key}"`)) continue;
    const answeredBy = modules.filter((m) => m.role.connects.includes(question.kind)).map((m) => m.id);
    promised.push({ text: question.text, kind: question.kind, answerable: modules.length ? answeredBy.length > 0 : null, modules: answeredBy });
  }
  return { source: "markdown", modules, data: null, promised };
}

export function kindLabel(kind) {
  return KIND_LABEL[kind] || kind;
}

export { sentenceCase };
