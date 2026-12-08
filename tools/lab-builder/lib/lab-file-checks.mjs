/**
 * The file checks the bulk lab rebuild reports for a lab, with the same libraries the three stand-alone tools use:
 *
 *   office      validate-office.mjs, strict layer: the OPC and OOXML rules, on a sample of the lab's Word and PowerPoint files
 *   decks       check-deck-design.mjs --strict: hard problems and the design standard, on every deck in topics/ and training/
 *   documents   check-lab-document.mjs: the lab's index.html as a whole lab, and each topic Word file as a part
 *
 * The numbers are compared between the old lab and the rebuilt one, so a problem both share (for example a synthetic picture) never
 * blocks a rebuild. Nothing is written and nothing needs Office or a browser.
 */

import fs from "node:fs";
import path from "node:path";

import { checkLabDocument } from "../../../portal/lib/lab-builder/lab-document-check.js";
import { auditPptx } from "./deck-qa.mjs";
import { guessFamily, readDeck, scoreDeck } from "./deck-fidelity.mjs";
import { checkOfficePackage } from "./ooxml-strict.mjs";

const filesIn = (dir, extension) => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension))
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
};

/** The first, the middle and the last of a sorted list: a sample that reaches every part of a lab without reading every file. */
const sampleOf = (list, size = 3) => {
  if (list.length <= size) return list;
  const picks = new Set([0, Math.floor((list.length - 1) / 2), list.length - 1]);
  return [...picks].map((index) => list[index]);
};

/**
 * @param {string} labDir
 * @param {{all?: boolean}} [options] `all` checks every Office file instead of a sample
 * @returns {{office: {files: number, problems: number}, decks: {files: number, hard: number, fidelityFailed: number}, documents: {files: number, problems: number}}}
 */
export function checkLabFiles(labDir, { all = false } = {}) {
  const topicDocx = filesIn(path.join(labDir, "topics"), ".docx");
  const topicPptx = filesIn(path.join(labDir, "topics"), ".pptx");
  const trainingPptx = filesIn(path.join(labDir, "training"), ".pptx");
  const pick = (list) => (all ? list : sampleOf(list));

  const officeFiles = [...pick(topicDocx).map((file) => [file, "docx"]), ...pick(topicPptx).map((file) => [file, "pptx"]), ...pick(trainingPptx).map((file) => [file, "pptx"])];
  let officeProblems = 0;
  for (const [file, kind] of officeFiles) {
    try {
      officeProblems += checkOfficePackage(fs.readFileSync(file), kind).length;
    } catch {
      officeProblems += 1;
    }
  }

  const decks = { files: 0, hard: 0, fidelityFailed: 0 };
  for (const file of [...topicPptx, ...trainingPptx]) {
    decks.files += 1;
    try {
      const buffer = fs.readFileSync(file);
      decks.hard += auditPptx(buffer).problems.length;
      const deck = readDeck(buffer);
      if (!scoreDeck(deck, { family: guessFamily(file, deck) }).pass) decks.fidelityFailed += 1;
    } catch {
      decks.hard += 1;
    }
  }

  const documents = { files: 0, problems: 0 };
  const check = (file, format, sections) => {
    documents.files += 1;
    try {
      documents.problems += checkLabDocument(fs.readFileSync(file), { format, sections }).problems.length;
    } catch {
      documents.problems += 1;
    }
  };
  const indexHtml = path.join(labDir, "index.html");
  if (fs.existsSync(indexHtml)) check(indexHtml, "html", true);
  for (const file of pick(topicDocx)) check(file, "docx", false);

  return { office: { files: officeFiles.length, problems: officeProblems }, decks, documents };
}
