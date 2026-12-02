/**
 * Adds the parts of the lab document style that come from the lab's own record, to the Markdown a PDF, Word, or HTML lab is
 * built from: a "What was validated" callout under the title, the Terms table (the glossary as a table, placed after the
 * prerequisites), and a Validation summary table (PASS or NOT-RUN for each step). Everything comes from the lab's manifest
 * and its picture list; nothing is guessed, and a part with no data behind it is left out.
 *
 * What the words mean (the table says so too):
 *   PASS      the step's instructions were read from the current Microsoft Learn page, and every picture for the step was
 *             captured from the product (none pending, none reused from another lab)
 *   NOT-RUN   anything less
 * No generated lab is performed end to end by the generator, so the callout never says it was.
 *
 * Pure and dependency-free: the same text goes to every format.
 */

const READ_FROM_LEARN = new Set(["doc-derived", "llm-verified"]);

const isoDate = (value) => {
  const text = String(value ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : "";
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `##` headings outside code fences: `{ index, text }`. */
function levelTwoHeadings(lines) {
  const found = [];
  let fence = null;
  lines.forEach((line, index) => {
    const m = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return;
    }
    if (m) {
      fence = m[1];
      return;
    }
    if (/^##\s+\S/.test(line)) found.push({ index, text: line.replace(/^##\s+/, "").trim() });
  });
  return found;
}

/** The first and last lines (end exclusive) of the `##` section whose heading matches `re`, or null. */
function sectionRange(lines, re) {
  const headings = levelTwoHeadings(lines);
  const at = headings.findIndex((h) => re.test(h.text));
  if (at === -1) return null;
  return { start: headings[at].index, end: at + 1 < headings.length ? headings[at + 1].index : lines.length };
}

const cell = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/**
 * What the lab's record says about each step, and the lab as a whole.
 *
 * @param {object} input
 * @param {object} input.manifest the lab's manifest.json
 * @param {Array<{labSection?: string, filename?: string, status?: string}>} [input.shots] the picture list (shots.json)
 * @param {(filename: string) => boolean} [input.hasPicture] whether a real picture file exists for a name (defaults to the list's own status)
 * @returns {null | { rows: object[], notes: string[], passed: number, total: number, date: string }}
 */
export function summarizeLabValidation({ manifest, shots = [], hasPicture } = {}) {
  const modules = Array.isArray(manifest?.modules) ? manifest.modules.filter((m) => m && (m.stepLabel || m.name)) : [];
  if (!modules.length) return null;

  const pictureState = (shot) => {
    const present = typeof hasPicture === "function" ? hasPicture(shot.filename) : shot.status === "captured" || shot.status === "reused";
    if (!present) return "pending";
    return shot.status === "reused" ? "reused" : "captured";
  };
  const shotList = Array.isArray(shots) ? shots : [];
  const stateOf = new Map();
  for (const shot of shotList) stateOf.set(shot, pictureState(shot));

  const rows = modules.map((mod, index) => {
    const label = String(mod.stepLabel || "").trim();
    const own = label ? shotList.filter((shot) => String(shot.labSection || "").toLowerCase().startsWith(`${label.toLowerCase()} `) || String(shot.labSection || "").toLowerCase() === label.toLowerCase()) : [];
    const count = (state) => own.filter((shot) => stateOf.get(shot) === state).length;
    const captured = count("captured");
    const reused = count("reused");
    const pending = count("pending");
    const source = String(mod.steps?.source || "");
    const readDate = isoDate(mod.steps?.fetchedAt);
    const fromLearn = READ_FROM_LEARN.has(source) && Boolean(readDate);

    const observed = [];
    if (fromLearn) observed.push(`Steps read from Microsoft Learn on ${readDate}`);
    else if (isoDate(mod.catalog?.lastVerified)) observed.push(`Curated steps, last verified ${isoDate(mod.catalog.lastVerified)}; not re-read from Microsoft Learn`);
    else observed.push("Steps not checked against Microsoft Learn");
    if (own.length) {
      const parts = [`${captured} of ${own.length} ${own.length === 1 ? "picture" : "pictures"} captured`];
      if (reused) parts.push(`${reused} reused from another lab`);
      if (pending) parts.push(`${pending} pending`);
      observed.push(parts.join(", "));
    } else {
      observed.push("no picture planned");
    }
    const pass = fromLearn && own.length > 0 && pending === 0 && reused === 0;
    return {
      id: String(label.match(/\d+[A-Za-z]?$/)?.[0] || index + 1),
      step: String(mod.name || label || `Module ${index + 1}`),
      status: pass ? "PASS" : "NOT-RUN",
      observed: observed.join("; "),
      fromLearn,
      pictures: { captured, reused, pending, total: own.length },
    };
  });

  const total = rows.length;
  const passed = rows.filter((r) => r.status === "PASS").length;

  const notes = [];
  const link = manifest?.linkCheck;
  if (link?.enabled && Number(link.checked) > 0 && isoDate(link.verifiedAt)) {
    const checked = Number(link.checked);
    const ok = Number(link.ok ?? checked - Number(link.broken || 0) - Number(link.unreachable || 0));
    notes.push(`On ${isoDate(link.verifiedAt)}, ${ok} of ${plural(checked, "Microsoft Learn link")} in this lab ${ok === 1 ? "was" : "were"} confirmed to resolve.`);
  }
  const readCount = rows.filter((r) => r.fromLearn).length;
  const readDates = [...new Set(modules.filter((m) => READ_FROM_LEARN.has(String(m.steps?.source || ""))).map((m) => isoDate(m.steps?.fetchedAt)).filter(Boolean))].sort();
  if (readCount) {
    const when = readDates.length === 1 ? `on ${readDates[0]}` : `between ${readDates[0]} and ${readDates[readDates.length - 1]}`;
    const others = total - readCount;
    notes.push(`The steps in ${readCount} of ${plural(total, "module")} were read from the current Microsoft Learn page ${when}${others ? `; ${plural(others, "module")} use${others === 1 ? "s" : ""} curated steps that were not re-read` : ""}.`);
  } else {
    notes.push("No step was read from the current Microsoft Learn page on this build; every module uses curated steps.");
  }
  if (shotList.length) {
    const states = [...stateOf.values()];
    const captured = states.filter((s) => s === "captured").length;
    const reused = states.filter((s) => s === "reused").length;
    const pending = states.filter((s) => s === "pending").length;
    const tail = [reused ? `${reused} reused from another lab` : "", pending ? `${pending} not captured yet` : ""].filter(Boolean);
    notes.push(`${captured} of ${plural(shotList.length, "picture")} ${captured === 1 ? "was" : "were"} captured from the product${tail.length ? ` (${tail.join(", ")})` : ""}.`);
  }
  const qa = manifest?.validation;
  if (qa && Number(qa.passed) >= 0 && isoDate(qa.checkedAt) && (Number(qa.passed) > 0 || Number(qa.failed) > 0)) {
    const checks = Number(qa.passed) + Number(qa.failed || 0);
    notes.push(`The generator's own quality checks passed ${qa.passed} of ${checks} on ${isoDate(qa.checkedAt)}.`);
  }

  const dates = [isoDate(link?.verifiedAt), ...readDates, isoDate(qa?.checkedAt), isoDate(manifest?.verifiedAt), isoDate(manifest?.generatedAt)].filter(Boolean).sort();
  return { rows, notes, passed, total, date: dates[dates.length - 1] || "" };
}

/** The "What was validated" callout, as Markdown (empty when the record has nothing to say). */
export function whatWasValidatedMarkdown(summary) {
  if (!summary?.notes?.length) return "";
  const body = [
    ...summary.notes,
    "Steps that were not checked are marked NOT-RUN in the Validation summary. Product screens, names, and Copilot Credit use can change; check Microsoft Learn for current behavior.",
  ].join(" ");
  return `> **What was validated.** ${body}\n`;
}

/** The Validation summary section (heading, method line, table), as Markdown. */
export function validationSummaryMarkdown(summary) {
  if (!summary?.rows?.length) return "";
  const lines = [
    "## Validation summary",
    "",
    `${summary.passed} of ${plural(summary.total, "step")} ${summary.passed === 1 ? "is" : "are"} marked PASS${summary.date ? `; the record is current to ${summary.date}` : ""}. PASS means the step's instructions were read from the current Microsoft Learn page and every picture for the step was captured from the product. NOT-RUN means either is missing; the generator does not perform a lab end to end.`,
    "",
    "| ID | Step | Status | Observed |",
    "|---|---|---|---|",
    ...summary.rows.map((row) => `| ${cell(row.id)} | ${cell(row.step)} | ${row.status} | ${cell(row.observed)} |`),
    "",
  ];
  return lines.join("\n");
}

/** A glossary section's bullet lines as a Terms table, or null when the section is not a plain list of `**Term:** meaning`. */
function termsTable(lines) {
  const items = [];
  const intro = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = line.match(/^\s*[-*+]\s+\*\*(.+?)\*\*\s*[:\u2014-]?\s*(.*)$/);
    if (m && m[2]) {
      items.push([m[1].replace(/:\s*$/, ""), m[2]]);
    } else if (!items.length && !/^\s*[-*+]\s/.test(line)) {
      intro.push(line);
    } else {
      return null;
    }
  }
  if (!items.length) return null;
  return { intro, items };
}

/**
 * The lab document Markdown: the learner guide plus the record-based parts.
 *
 * @param {string} markdown the learner guide (see learnerGuideMarkdown)
 * @param {{ manifest?: object|null, shots?: object[], hasPicture?: (filename: string) => boolean }} [record]
 * @returns {string} the same text when there is nothing to add
 */
export function prepareLabDocumentMarkdown(markdown, record = {}) {
  const source = String(markdown ?? "");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  let lines = source.split(/\r?\n/);

  // 1. The glossary becomes the Terms table, after the prerequisites.
  const glossary = sectionRange(lines, /^glossary$/i);
  if (glossary) {
    const body = lines.slice(glossary.start + 1, glossary.end);
    const table = termsTable(body);
    if (table) {
      const termLines = ["## Terms", "", ...(table.intro.length ? [...table.intro, ""] : []), "| Term | Meaning in this lab |", "|---|---|", ...table.items.map(([term, meaning]) => `| ${cell(term)} | ${cell(meaning)} |`), ""];
      const withoutGlossary = [...lines.slice(0, glossary.start), ...lines.slice(glossary.end)];
      const prerequisites = sectionRange(withoutGlossary, /^prerequisites$/i);
      const at = prerequisites ? prerequisites.end : glossary.start;
      lines = [...withoutGlossary.slice(0, at), ...termLines, ...withoutGlossary.slice(at)];
    }
  }

  const summary = summarizeLabValidation(record);
  if (summary) {
    // 2. "What was validated" goes in front of the Overview.
    const callout = whatWasValidatedMarkdown(summary);
    const overview = sectionRange(lines, /^overview$/i);
    if (callout && overview) {
      lines = [...lines.slice(0, overview.start), ...callout.split("\n"), ...lines.slice(overview.start)];
    }
    // 3. The Validation summary goes after the clean-up section, in front of the references.
    const table = validationSummaryMarkdown(summary);
    if (table) {
      const cleanup = sectionRange(lines, /^clean ?up$/i);
      const references = sectionRange(lines, /^(where to go next|references|further reading)$/i);
      const closing = sectionRange(lines, /^(lab complete|how this lab was built)$/i);
      const at = references ? references.start : cleanup ? cleanup.end : closing ? closing.start : lines.length;
      lines = [...lines.slice(0, at), ...table.split("\n"), ...lines.slice(at)];
    }
  }

  const out = lines.join(eol);
  return out === source ? source : out;
}
