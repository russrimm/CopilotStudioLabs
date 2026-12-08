/**
 * Which modules of a lab were NOT read from a live Microsoft Learn page, and why, in plain words.
 *
 * Every lab is built with Learn lookups on. A module still ends up on this repository's curated steps when its page could not be
 * read, no procedure on it fits, or it is conceptual guidance. Nothing hides that: each such module says so in the lab, the
 * manifest records it (`grounding.notReadFromLearn`), and the build summary lists the modules in one sentence.
 */

const WHY = Object.freeze({
  "fetch-failed": "its documentation page could not be read",
  "no-doc-url": "no documentation page is on file for it",
  "not-derivable": "no procedure on its documentation page matched the module closely enough",
  "conceptual-page-curated": "its documentation page is conceptual guidance, so the curated steps checked against it are used",
  "learn-unavailable": "Microsoft Learn could not be reached",
});

/** The plain reason a module's steps were not read from a Learn page. */
export function whyNotRead(reason) {
  return WHY[reason] || "no procedure on its documentation page matched the module closely enough";
}

/**
 * @param {Array<{id: string, name: string}>} features the modules of the lab
 * @param {Map<string, {source?: string, reason?: string|null}>} stepsByFeature one record per module (see deriveAllSteps)
 * @returns {Array<{id: string, name: string, reason: string, why: string}>} the modules whose steps came from the curated catalog
 */
export function modulesNotReadFromLearn(features, stepsByFeature) {
  const list = [];
  for (const feature of features) {
    const record = stepsByFeature.get(feature.id);
    if (record?.source === "doc-derived" || record?.source === "llm-verified") continue;
    const reason = record?.reason || "not-derivable";
    list.push({ id: feature.id, name: feature.name, reason, why: whyNotRead(reason) });
  }
  return list;
}

/** One sentence for the build summary, or null when every module was read from Learn. */
export function notReadWarning(list, total) {
  if (!list.length) return null;
  const items = list.map((item) => `${item.name} (${item.why})`).join("; ");
  return `The steps for ${list.length} of ${total} module${total === 1 ? "" : "s"} were not read from a live Microsoft Learn page and come from the curated catalog instead; the lab says so for each one: ${items}.`;
}

/**
 * The modules whose references are curated catalog links because the Learn search returned nothing relevant for them (or
 * was throttled). `learnVerified` is the claim "these citations came from a live search".
 *
 * @param {Array<{id: string, name: string}>} features
 * @param {Map<string, {learnVerified?: boolean}>} groundingByFeature
 */
export function modulesCitedFromCatalog(features, groundingByFeature) {
  return features.filter((feature) => groundingByFeature.get(feature.id)?.learnVerified !== true).map((feature) => ({ id: feature.id, name: feature.name }));
}

/** One sentence about references that did not come from a live Learn search, or null when all did. */
export function citedFromCatalogWarning(list, total) {
  if (!list.length) return null;
  return `The references for ${list.length} of ${total} module${total === 1 ? "" : "s"} are curated catalog links, because the Microsoft Learn search returned nothing relevant for them: ${list.map((item) => item.name).join(", ")}.`;
}
