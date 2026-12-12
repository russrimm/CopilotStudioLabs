/**
 * Plain module and title wording.
 *
 * The catalog names a module that exists on more than one harness with the harness in parentheses
 * ("Create an agent (Microsoft Copilot harness)") so the two can be told apart in the topic list. Inside a
 * lab written for one harness the suffix is noise: it repeats in every heading, quiz question and sentence,
 * and the lab already says which harness it is for. These helpers take it off where it is safe to.
 */

import { joinNames } from "./products.js";

const SUFFIX = /\s*\((Microsoft Copilot|Customer Conversation|Standard) harness\)\s*$/i;
const HARNESS_LABEL = {
  "microsoft-copilot": "microsoft copilot",
  "customer-conversation": "customer conversation",
  standard: "standard",
};

export const MAX_TITLE_CHARS = 100;

/** The longest lab title the portal writes on its own. The lab gate flags a longer one (`long-title`), and a person's own title is never cut. */
export const MAX_LAB_TITLE_CHARS = 110;

/** The name without a trailing "(... harness)". */
export function stripHarnessSuffix(name) {
  return String(name ?? "").replace(SUFFIX, "").trim();
}

/**
 * The features with the lab harness's suffix removed from their names. Nothing changes when the lab mixes
 * harnesses or when stripping would make two names the same, because then the suffix is what tells them apart.
 */
export function plainModuleNames(features, harness) {
  const label = HARNESS_LABEL[harness];
  if (!label) return features;
  const suffixes = features.map((f) => SUFFIX.exec(f.name)?.[1]?.toLowerCase() ?? null);
  if (suffixes.some((s) => s && s !== label)) return features;
  const plain = features.map((f, index) => (suffixes[index] ? stripHarnessSuffix(f.name) : f.name));
  if (new Set(plain.map((n) => n.toLowerCase())).size !== plain.length) return features;
  return features.map((f, index) => (plain[index] === f.name ? f : { ...f, name: plain[index] }));
}

/** The short tag that tells two same-named modules apart in a lab that covers two harnesses. */
export function harnessTag(id) {
  return { standard: "Standard", "microsoft-copilot": "Microsoft Copilot", "customer-conversation": "Customer Conversation" }[id] || String(id || "");
}

/**
 * Module names for a lab that covers two harnesses: the "(... harness)" suffix comes off (each part says which harness
 * it is), and two modules that would then share a name keep a short tag, "(Standard)" or "(Microsoft Copilot)", so a
 * learner can tell the two versions of an idea apart in the list, the folders, and the decks.
 */
export function combinedModuleNames(features) {
  const plain = features.map((f) => stripHarnessSuffix(f.name));
  const counts = new Map();
  for (const name of plain) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) || 0) + 1);
  return features.map((f, index) => {
    const part = f.harnessPart && f.harnessPart !== "shared" && f.harnessPart !== "shared-late" ? f.harnessPart : null;
    const name = counts.get(plain[index].toLowerCase()) > 1 && part ? `${plain[index]} (${harnessTag(part)})` : plain[index];
    return name === f.name ? f : { ...f, name };
  });
}

/**
 * The part of a lab title after "with": the module name for one module, "A and B" for two, and the products
 * (the fallback) for more or when the names would make the title too long. The modules are listed in the lab.
 */
export function titleHeadline(names, fallback, { prefixLength = 0 } = {}) {
  const clean = [...new Set(names.map(stripHarnessSuffix).filter(Boolean))];
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) {
    const both = `${clean[0]} and ${clean[1]}`;
    if (prefixLength + both.length <= MAX_TITLE_CHARS) return both;
  }
  return fallback;
}

/**
 * The lab title, built with the first headline that keeps it within `MAX_LAB_TITLE_CHARS`. The headlines are tried in order: the one
 * `titleHeadline` chose, the products' short names, the same with the harness in parentheses, "A and N more products", a count, and
 * last no headline at all. A title that already fits is returned as it was, so a lab that was fine keeps its title (and so its
 * folder name); only a title that was too long changes.
 *
 * @param {(headline: string) => string} buildTitle the full title for a headline ("" means none)
 * @param {string} headline what `titleHeadline` chose
 * @param {string[]} shortProductNames the lab's products by short name, in catalog order
 * @param {{harnessPhrase?: string, harnessLabel?: string}} [harness] " on the Microsoft Copilot harness" and "Microsoft Copilot harness", or empty
 */
export function fitLabTitle(buildTitle, headline, shortProductNames, { harnessPhrase = "", harnessLabel = "" } = {}) {
  const [first, ...rest] = shortProductNames;
  const candidates = [
    headline,
    shortProductNames.length ? `${joinNames(shortProductNames)}${harnessPhrase}` : "",
    shortProductNames.length && harnessLabel ? `${joinNames(shortProductNames)} (${harnessLabel})` : "",
    rest.length ? `${first} and ${rest.length} more product${rest.length === 1 ? "" : "s"}${harnessPhrase}` : "",
    shortProductNames.length > 1 ? `${shortProductNames.length} Microsoft AI products` : "",
  ].filter(Boolean);
  candidates.push("");
  for (const candidate of candidates) {
    const title = buildTitle(candidate);
    if (title.length <= MAX_LAB_TITLE_CHARS) return title;
  }
  return buildTitle("");
}