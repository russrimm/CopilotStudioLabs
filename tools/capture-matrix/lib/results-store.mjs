// results.json and report.md: written after every combination (so a crash or Ctrl+C never loses a finished one), atomically, and
// through the last-chance privacy check. The runner builds every field from a fixed vocabulary; this is the second lock.

import fs from "node:fs";
import path from "node:path";

import { guardText } from "./redact.mjs";
import { renderReport } from "./report.mjs";
import { computeStats } from "./stats.mjs";

export const RESULTS_FILE = "results.json";
export const REPORT_FILE = "report.md";
export const LOG_FILE = "run.log";

/** A combination that has a result worth keeping when a run is resumed. */
export const RESUME_DONE = Object.freeze(["finished", "nothing-to-capture", "needs-address", "skipped"]);

function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, text, "utf8");
  fs.renameSync(temp, file);
}

export function createResultsStore(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const resultsPath = path.join(outDir, RESULTS_FILE);
  const reportPath = path.join(outDir, REPORT_FILE);
  const logPath = path.join(outDir, LOG_FILE);
  let redactions = 0;

  return {
    outDir,
    resultsPath,
    reportPath,
    logPath,
    /** The results a previous run left in this folder, or null. */
    load() {
      try {
        const parsed = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
        return parsed && parsed.schema === 1 && Array.isArray(parsed.combinations) ? parsed : null;
      } catch {
        return null;
      }
    },
    /** Recompute the numbers, then write results.json and report.md. */
    save(results) {
      const full = { ...results, stats: computeStats(results.combinations || [], { dry: results.dry === true }) };
      const json = guardText(JSON.stringify(full, null, 2));
      redactions += json.changed;
      full.redactions = redactions;
      const report = guardText(renderReport(full));
      redactions += report.changed;
      full.redactions = redactions;
      // The JSON is written once more with the count, still through the same gate.
      const finalJson = guardText(JSON.stringify(full, null, 2));
      writeAtomic(resultsPath, finalJson.text);
      writeAtomic(reportPath, report.text);
      return full;
    },
    /** One line of the run log (already free of sensitive shapes). */
    log(line) {
      const { text } = guardText(String(line));
      fs.appendFileSync(logPath, `${text}\n`, "utf8");
    },
  };
}
