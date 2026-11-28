/**
 * No developer instruction reaches a person. The strings the portal's server and browser scripts hold (the ones it sends to the
 * page, or writes into it) must not tell a trainer to run `npm run ...`, `npx ...`, or a script under `tools/`: a trainer cannot
 * and should not. A message that has to name such a command (a screenshot-capture panel labeled "for developers") is listed below
 * with the reason, and the list is checked for stale entries so it cannot grow quietly.
 *
 * Comments are skipped; only string and template literals are read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const PORTAL = join(import.meta.dirname, "..");
const COMMAND = /\bnpm\s+(?:run|install|ci|start|test)\b|\bnpx\b|(?:^|[^\w./-])tools[\\/][\w-]/i;

const FILES = [
  "server.js",
  "lib/lab-pdf.js",
  "lib/lab-builder/lab-gate.js",
  ...readdirSync(join(PORTAL, "public")).filter((name) => name.endsWith(".js")).map((name) => `public/${name}`),
];

/** Strings that name a command or a tools/ folder on purpose. Each needs a reason. */
const ALLOWED = [
  {
    file: "public/screenshot-center.js",
    contains: "node tools/screenshot-capture/capture.js --generated-lab=",
    reason: "The fallback command in the Screenshot Center's folded 'Command line (for developers)' section.",
  },
];

/** The string and template literals of a script, with comments left out (a string is matched first, so `//` inside one is safe). */
function stringLiterals(source) {
  const token = /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`)|(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g;
  const out = [];
  let match;
  while ((match = token.exec(source)) !== null) if (match[1]) out.push({ text: match[1].slice(1, -1), index: match.index });
  return out;
}

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

test("no string the portal shows a person tells them to run npm, npx, or a script under tools/", () => {
  const offenders = [];
  const used = new Set();
  for (const file of FILES) {
    const source = readFileSync(join(PORTAL, file), "utf8");
    for (const { text, index } of stringLiterals(source)) {
      if (!COMMAND.test(text)) continue;
      const allowed = ALLOWED.findIndex((entry) => entry.file === file && text.includes(entry.contains));
      if (allowed >= 0) {
        used.add(allowed);
        continue;
      }
      offenders.push(`${relative(PORTAL, join(PORTAL, file))}:${lineOf(source, index)}: ${text.slice(0, 120)}`);
    }
  }
  assert.deepEqual(offenders, [], "a person would read a developer command here; say what to do in plain words instead");
  assert.deepEqual(
    ALLOWED.filter((_, i) => !used.has(i)).map((entry) => `${entry.file}: ${entry.contains}`),
    [],
    "an allowed entry no longer matches anything: remove it",
  );
});

test("the guard sees what it should: a command in a string is found, one in a comment is not", () => {
  const sample = ["// run npm run build here", "const a = 'Run `npm run generate -- --lab=x` in tools/lab-pdf/.';", "/* npx foo */ const b = `see https://example.com/tools/x`;"].join("\n");
  const found = stringLiterals(sample).map((s) => s.text).filter((text) => COMMAND.test(text));
  assert.equal(found.length, 1);
  assert.match(found[0], /npm run generate/);
});

test("the old developer sentence is gone from the PDF route", () => {
  const server = readFileSync(join(PORTAL, "server.js"), "utf8");
  assert.doesNotMatch(server, /PDF not generated yet/);
  assert.doesNotMatch(server, /npm run generate/);
});
