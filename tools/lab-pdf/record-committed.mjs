#!/usr/bin/env node
// Record that a designed PDF committed in a lab's folder was made from the lab's CURRENT index.md, so the portal serves it
// instead of the PDF it builds itself. Run it only after refreshing the PDF from the current lab: recording an older PDF makes
// a stale guide look current. A lab that changes afterward is served the generated PDF again until you record it again.
//
//   node record-committed.mjs <lab-id> <pdf-file-in-the-lab-folder>
//   node record-committed.mjs --remove <lab-id>
//   node record-committed.mjs --list

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createLabPdfService, loadCommittedRegistry, recordCommittedPdf } from "../../portal/lib/lab-pdf.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const labsRoot = join(repoRoot, "labs");
const registryFile = join(repoRoot, "portal", "lib", "lab-pdfs.json");
const args = process.argv.slice(2);

try {
  if (args[0] === "--list") {
    const service = createLabPdfService({ labsRoot, cacheDir: "", committed: loadCommittedRegistry(registryFile), generate: false });
    const report = service.committedReport();
    if (!report.length) console.log("No designed PDF is recorded.");
    for (const entry of report) console.log(`${entry.labId}: ${entry.file} (${entry.state})`);
  } else if (args[0] === "--remove" && args[1]) {
    recordCommittedPdf({ labsRoot, registryFile, labId: args[1], remove: true });
    console.log(`Removed the entry for ${args[1]}.`);
  } else if (args.length === 2 && !args[0].startsWith("--")) {
    const entry = recordCommittedPdf({ labsRoot, registryFile, labId: args[0], file: args[1] });
    console.log(`Recorded ${entry.file} for ${args[0]} (${entry.sourceSha256.slice(0, 12)}...). Commit portal/lib/lab-pdfs.json.`);
  } else {
    console.error("Usage: node record-committed.mjs <lab-id> <pdf-file-in-the-lab-folder> | --remove <lab-id> | --list");
    process.exitCode = 2;
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
