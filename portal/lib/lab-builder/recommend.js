/**
 * Topic recommendations for the guided lab builder.
 *
 * Answers one question the wizard keeps asking: given the vertical, the
 * departments, the level, and the harness, which topics belong in the lab and
 * why? Everything is deterministic and explainable: each selected topic carries
 * the reasons it was chosen, and nothing is dropped, so every topic that applies
 * to the harness stays selectable or deselectable.
 *
 * The level is the single source of truth. Only topics taught at the chosen
 * level are listed. A lower-level topic that a selected topic genuinely depends
 * on is never mixed into that list: it appears in `prerequisites`, a separate
 * group the learner can deselect, and the lab teaches it as a short recap.
 * Learn-discovered topics whose level cannot be resolved appear in
 * `levelUnknown` and are never recommended.
 *
 * Time is guidance only. The totals here are estimates, never limits.
 */

import { getFeatures, getHarnesses, expandPrereqs } from "./catalog.js";
import { getConcepts, getRecommendations, notApplicableReason } from "./concepts.js";
import { conceptProducts } from "./coverage.js";
import { extractFeatureLearnLinks } from "./learn-citations.js";
import { DEFAULT_PRODUCT, getProduct, getProducts, productHasHarnesses, productName, productOf } from "./products.js";
import { DIFFICULTY_BY_LEVEL, formatDuration } from "./planner.js";
import { DEFAULT_COMBINED_ORDER } from "./harness-parts.js";
import { getIndustries, getRoles } from "../scenarios.js";
import { consolidateTopics, resolveTopicAlias } from "./topic-consolidate.js";
import { topicToFeature } from "./topic-feature.js";
import { buildSubtopicIndex, describeSubtopics, normalizeExcludedSubtopics } from "./subtopics.js";
import { UNCATEGORIZED } from "./topic-snapshot.js";
import { atLevel, isLevel, levelName, PREREQ_RECAP_MINUTES } from "./levels.js";
import { featureRequiresSharepointSite, labRequiresSharepointSite } from "./sharepoint-site.js";

export const DEFAULT_HARNESS = "standard";
const LEVELS = [100, 200, 300];
const DAY_MS = 86400000;

function toLevel(value) {
  if (value === undefined || value === null || value === "") return 100;
  const level = Number(value);
  if (!LEVELS.includes(level)) throw new Error("level must be 100, 200, or 300.");
  return level;
}

function toIdList(value, name) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) {
    throw new Error(`${name} must be an array of strings.`);
  }
  return [...new Set(value.map((id) => id.trim()).filter(Boolean))];
}

function addReason(reasons, id, reason) {
  if (!reasons.has(id)) reasons.set(id, []);
  if (!reasons.get(id).includes(reason)) reasons.get(id).push(reason);
}

/**
 * Per selected product: how many topics it has at the chosen level and at the
 * others, and a sentence that says what exists and why the list may be short.
 * A product with nothing at the level is explained, never left as a dead end.
 */
function summarizeProducts({ products, harnessList, level, features }) {
  return products.map((id) => {
    const product = getProduct(id);
    const own = [...features.values()].filter(
      (f) => productOf(f) === id && (!product?.hasHarnesses || !harnessList.length || f.harness?.some((h) => harnessList.includes(h))),
    );
    const byLevel = Object.fromEntries(LEVELS.map((l) => [l, own.filter((f) => f.level === l).length]));
    const here = byLevel[level];
    const elsewhere = LEVELS.filter((l) => l !== level && byLevel[l]);
    let message = `${here} ${levelName(level)} topic${here === 1 ? "" : "s"} for ${productName(id)}.`;
    if (!here) {
      message = elsewhere.length
        ? `${productName(id)} has no ${levelName(level)} topics yet. It has ${elsewhere
            .map((l) => `${byLevel[l]} at ${levelName(l)}`)
            .join(" and ")}. Choose another level to teach them.`
        : `${productName(id)} has no topics for ${product?.hasHarnesses && harnessList.length ? (harnessList.length > 1 ? "these harnesses" : "this harness") : "this level"} yet.`;
    }
    return { id, name: productName(id), shortName: product?.shortName || productName(id), byLevel, atLevel: here, message };
  });
}

/**
 * @param {object} answers
 * @param {string} [answers.industry]       industry id (the vertical)
 * @param {string[]} [answers.departments]  role ids
 * @param {number} [answers.level]          100, 200, or 300
 * @param {string} [answers.harness]        harness id; defaults to the Standard harness
 * @param {string[]} [answers.selected]     the learner's own selection; replaces the recommendation
 * @param {string[]} [answers.excludedSubtopics] sub-topic ids left out of the lab; omitted means every sub-topic is included
 * @param {object} [learn]                  what Microsoft Learn discovery found; omit for the static catalog alone
 * @param {object[]} [learn.topics]         discovered topics (only those new to the catalog are offered)
 * @param {object[]} [learn.checks]         catalog freshness checks, for Updated and Docs moved flags
 * @param {number} [learn.now]              clock for the Updated window
 * @param {number} [learn.updatedWindowDays]
 * @returns {object} concepts with their topics, plus totals and warnings
 */
export function recommend(answers = {}, learn = {}) {
  const warnings = [];
  const harnesses = getHarnesses();
  const level = toLevel(answers.level);

  // Products default to Copilot Studio so every older caller and saved selection behaves as before.
  const knownProducts = getProducts();
  const requestedProducts = answers.products === undefined || answers.products === null ? [DEFAULT_PRODUCT] : toIdList(answers.products, "products");
  const unknownProducts = requestedProducts.filter((id) => !getProduct(id));
  if (unknownProducts.length) throw new Error(`Unknown product id(s): ${unknownProducts.join(", ")}.`);
  if (!requestedProducts.length) throw new Error("Select at least one product.");
  const selectedProducts = knownProducts.filter((p) => requestedProducts.includes(p.id)).map((p) => p.id);

  // A harness exists only for a product that has harnesses. "Both" covers two harnesses one after another: a topic is
  // listed when it applies to either, so each topic shows which harness it is for.
  const harnessProducts = selectedProducts.filter((id) => productHasHarnesses(id));
  let harness = null;
  let harnessList = [];
  if (harnessProducts.length) {
    if (answers.harnessMode === "both") {
      harnessList = Array.isArray(answers.harnesses) && answers.harnesses.length ? [...answers.harnesses] : [...DEFAULT_COMBINED_ORDER];
      if (harnessList.length !== 2 || new Set(harnessList).size !== 2) throw new Error("Choose exactly two different harnesses to cover both.");
      for (const id of harnessList) {
        const known = harnesses.find((h) => h.id === id);
        if (!known) throw new Error(`Unknown harness "${id}".`);
        if (!harnessProducts.includes(known.product)) throw new Error(`The harness "${id}" belongs to a product that is not selected.`);
      }
      harness = harnessList[0];
    } else {
      harness = answers.harness || DEFAULT_HARNESS;
      const entry = harnesses.find((h) => h.id === harness);
      if (!entry) throw new Error(`Unknown harness "${harness}".`);
      if (!harnessProducts.includes(entry.product)) throw new Error(`The harness "${harness}" belongs to a product that is not selected.`);
      harnessList = [harness];
    }
  } else if (answers.harness) {
    warnings.push("A harness was ignored because none of the selected products has harnesses.");
  }

  const industry = getIndustries().find((i) => i.id === answers.industry) || null;
  if (answers.industry && !industry) warnings.push(`Unknown industry "${answers.industry}"; using a cross-industry lab.`);

  const roleCatalog = getRoles();
  const departments = toIdList(answers.departments, "departments").filter((id) => {
    const known = roleCatalog.some((r) => r.id === id);
    if (!known) warnings.push(`Unknown department "${id}" was ignored.`);
    return known;
  });

  const recs = getRecommendations();
  const features = new Map(getFeatures().map((f) => [f.id, f]));

  // Topics found on Microsoft Learn that the catalog does not cover. They are offered, never pre-selected.
  const learnNow = learn.now ?? Date.now();
  const updatedWithin = (learn.updatedWindowDays ?? 30) * DAY_MS;
  const isRecent = (day) => Boolean(day) && learnNow - Date.parse(`${day}T00:00:00Z`) <= updatedWithin;
  const consolidatedTopics = consolidateTopics(learn.topics || []);
  // Sub-topics are chosen by leaving some out: every sub-topic of a selected topic is included unless it is named here.
  const excludedSubtopics = normalizeExcludedSubtopics(answers.excludedSubtopics, buildSubtopicIndex(consolidatedTopics));
  const excludedSubtopicSet = new Set(excludedSubtopics);
  const dynamicByConcept = new Map();
  const dynamicTopics = new Map();
  for (const topic of consolidatedTopics) {
    if (topic.status !== "new" || features.has(topic.id)) continue;
    features.set(topic.id, topicToFeature(topic, { excludedSubtopics: excludedSubtopicSet }));
    dynamicTopics.set(topic.id, topic);
    const concept = getConcepts().some((c) => c.id === topic.conceptId) ? topic.conceptId : UNCATEGORIZED;
    if (!dynamicByConcept.has(concept)) dynamicByConcept.set(concept, []);
    dynamicByConcept.get(concept).push(topic.id);
  }
  const canonicalizeTopicId = (id) =>
    features.has(id)
      ? id
      : resolveTopicAlias(id, { topics: consolidatedTopics, harness, allowCoveredFeature: true }) || id;
  const checks = new Map((learn.checks || []).map((c) => [c.featureId, c]));
  const applies = (id) => {
    const f = features.get(id);
    if (!f) return false;
    const product = productOf(f);
    if (!selectedProducts.includes(product)) return false;
    return productHasHarnesses(product) ? Boolean(f.harness?.some((h) => harnessList.includes(h))) : true;
  };

  // Why each topic is recommended. Insertion order is the display order of reasons.
  // `recommended` is every topic the rules suggest. `preselected` is only the subset an answer the
  // learner actually gave (a vertical or a department) points at: the level alone never selects a
  // topic, so a learner who has chosen nothing starts with nothing selected.
  // 3rd-party non-Microsoft connectors (`thirdPartyConnector: true`) are strictly optional: they
  // are never recommended or pre-selected by default, ensuring custom labs default to 1st-party
  // Microsoft connectors unless the learner explicitly checks them.
  const isThirdParty = (id) => Boolean(features.get(id)?.thirdPartyConnector);
  const reasons = new Map();
  const optionalFor = new Map();
  const recommended = new Set();
  const preselected = new Set();
  for (const id of recs.levels?.[String(level)] || []) {
    if (applies(id) && !isThirdParty(id)) {
      addReason(reasons, id, `Recommended for level ${level} ${DIFFICULTY_BY_LEVEL[level]}`);
      recommended.add(id);
    }
  }
  const inLevel = (id) => atLevel(features.get(id), level);
  const levelUnknown = (id) => features.has(id) && !isLevel(features.get(id).level);
  // Industry and department picks only apply to 1st-party topics taught at the chosen level.
  // Relevant 3rd-party connectors remain unchecked and unrecommended, carrying only optional context.
  const boost = (group, key, label) => {
    const entry = recs[group]?.[key];
    for (const id of entry?.topics || []) {
      if (applies(id) && inLevel(id) && !isThirdParty(id)) {
        addReason(reasons, id, `Recommended for ${label}: ${entry.why}`);
        recommended.add(id);
        preselected.add(id);
      }
    }
    for (const id of entry?.optionalThirdParty || []) {
      if (applies(id) && inLevel(id) && isThirdParty(id)) {
        addReason(optionalFor, id, label);
      }
    }
  };
  if (industry) boost("verticals", industry.id, industry.name);
  for (const id of departments) boost("departments", id, roleCatalog.find((r) => r.id === id).name);

  const explicit = Array.isArray(answers.selected);
  let chosen;
  // A saved or hand-built selection can name topics from other levels. They are
  // not listed here, and they come back only as prerequisites when a topic at
  // this level needs them.
  const offLevel = [];
  const unknownSelected = [];
  if (explicit) {
    const resolvedSelected = [...new Set(toIdList(answers.selected, "selected").map(canonicalizeTopicId))];
    chosen = resolvedSelected.filter((id) => {
      const known = features.has(id);
      if (!known) {
        warnings.push(`Unknown topic "${id}" was ignored.`);
        unknownSelected.push(id);
      }
      if (known && !inLevel(id) && !levelUnknown(id)) {
        offLevel.push(id);
        return false;
      }
      return known;
    });
  } else {
    chosen = [...preselected];
  }
  const chosenSet = new Set(chosen);

  // Prerequisites join the lab automatically so it stands on its own. They are
  // listed with the topic that needs them. A prerequisite the learner turned off
  // (`excluded`) stays off and only produces a warning: the lab then assumes
  // learners have already done it.
  const excluded = new Set(toIdList(answers.excluded, "excluded").map(canonicalizeTopicId));
  for (const id of excluded) chosenSet.delete(id);
  const requiredBy = new Map();
  for (const id of chosenSet) {
    for (const pre of expandPrereqs([id])) {
      if (pre !== id && !chosenSet.has(pre)) {
        if (isThirdParty(pre) && !isThirdParty(id)) continue;
        if (!requiredBy.has(pre)) requiredBy.set(pre, []);
        requiredBy.get(pre).push(features.get(id).name);
      }
    }
  }
  const dependencyWarnings = [];
  const neededBy = new Map([...requiredBy].map(([id, names]) => [id, [...names]]));
  for (const pre of [...requiredBy.keys()]) {
    if (!excluded.has(pre)) continue;
    const dependents = requiredBy.get(pre);
    requiredBy.delete(pre);
    dependencyWarnings.push({
      id: pre,
      name: features.get(pre).name,
      dependents,
      message: `${features.get(pre).name} is a prerequisite for ${dependents.join(", ")}. Without it the lab assumes learners have already done it.`,
    });
  }
  for (const [pre, names] of requiredBy) {
    addReason(reasons, pre, `Required by ${names.join(", ")}`);
  }

  const selectedIds = new Set([...chosenSet, ...requiredBy.keys()]);
  const topicRow = (id) => {
    const f = features.get(id);
    const discovered = dynamicTopics.get(id);
    const check = checks.get(id);
    return {
      id,
      name: f.name,
      summary: f.summary,
      level: f.level,
      minutes: f.minutes,
      availability: f.availability || null,
      thirdPartyConnector: isThirdParty(id),
      optionalFor: optionalFor.get(id) || [],
      harnessNote: f.harnessNote || null,
      product: productOf(f),
      productName: productName(productOf(f)),
      harnesses: f.harness || [],
      selected: selectedIds.has(id),
      recommended: recommended.has(id),
      required: requiredBy.has(id) && !chosenSet.has(id),
      requiresSharepointSite: featureRequiresSharepointSite(f),
      reasons: reasons.get(id) || [],
      source: discovered ? "learn" : "catalog",
      // `estimated` marks a Learn topic whose level came from the docs rubric rather than the snapshot.
      levelBasis: f.levelBasis || "declared",
      docUrls: f.docUrls || [],
      learnLinks: extractFeatureLearnLinks(f, discovered),
      // `new` topics come from Learn and are not in the catalog; `updated` and `stale` flag a catalog topic whose docs changed or moved.
      learn: discovered
        ? {
            status: "new",
            url: discovered.urls[0],
            urls: features.get(id).docUrls,
            ...(discovered.subtopics?.length ? { subtopics: describeSubtopics(discovered, excludedSubtopicSet) } : {}),
            lastSeen: discovered.lastSeen,
            updated: isRecent(discovered.changedAt),
            ...(discovered.userAdded ? { userAdded: true } : {}),
          }
        : check?.status === "stale"
        ? { status: "stale", missing: check.missing }
        : check?.status === "updated" && isRecent(check.changedAt)
        ? { status: "updated", changedAt: check.changedAt }
        : null,
    };
  };
  // The coverage targets a concept owes the learner right now: the chosen harness for a product with harnesses,
  // the product itself for every other selected product.
  const activeTargets = (concept) =>
    conceptProducts(concept)
      .filter((id) => selectedProducts.includes(id))
      .flatMap((id) => (productHasHarnesses(id) ? harnessList.map((h) => ({ id: h, kind: "harness", product: id })) : [{ id, kind: "product", product: id }]));
  const makeRow = (concept, ids, extra = {}) => {
    const topics = ids.filter((id) => (applies(id) || selectedIds.has(id)) && inLevel(id)).map(topicRow);
    const minutes = topics.filter((t) => t.selected).reduce((sum, t) => sum + t.minutes, 0);
    const targets = activeTargets(concept);
    const documented = targets.map((t) => concept.notApplicable?.[t.id]).filter(Boolean);
    return {
      id: concept.id,
      name: concept.name,
      summary: concept.summary,
      order: concept.order,
      products: [...new Set(targets.map((t) => t.product))],
      notApplicable: topics.length
        ? null
        : documented.length
        ? [...new Set(documented)].join(" ")
        : targets.length
        ? notApplicableReason(concept, targets[0].id, features, targets[0].kind)
        : null,
      // True when the concept has no topic only because none is written yet, not because the product or harness lacks the idea.
      notYetAvailable: !topics.length && !documented.length,
      otherHarnessTopics: topics.length
        ? []
        : concept.features
            .filter((id) => inLevel(id))
            .map((id) => ({ id, name: features.get(id).name, harnesses: features.get(id).harness || [], product: productOf(features.get(id)) })),
      topics,
      selectedCount: topics.filter((t) => t.selected).length,
      minutes,
      ...extra,
    };
  };
  // A concept with no topic at this level is left out when the selection has topics for it at other levels:
  // listing it would only point at content the learner did not ask for. A concept the selection cannot
  // teach at any level stays as a muted row, so the gap is still explained. A concept that applies to none
  // of the selected products is not shown.
  const conceptRows = getConcepts()
    .filter((concept) => activeTargets(concept).length)
    .map((concept) => ({
      concept,
      row: makeRow(concept, [...concept.features, ...(dynamicByConcept.get(concept.id) || [])]),
      applicableElsewhere: [...concept.features, ...(dynamicByConcept.get(concept.id) || [])].some(applies),
    }))
    .filter(({ row, applicableElsewhere }) => row.topics.length || !applicableElsewhere)
    .map(({ row }) => row);

  // Discovered topics that no concept row holds still get a home, so none is hidden. That is a topic whose concept is unknown
  // and a topic whose concept does not list its product: a product a person added from Learn has no concept of its own, and the
  // concept rules that sort a discovered topic are written for Copilot Studio, so they name concepts the product does not have.
  const homed = new Set(conceptRows.flatMap((row) => row.topics.map((topic) => topic.id)));
  const loose = [...dynamicTopics.keys()].filter((id) => (applies(id) || selectedIds.has(id)) && inLevel(id) && !homed.has(id));
  if (loose.length) {
    conceptRows.push(
      makeRow(
        {
          id: UNCATEGORIZED,
          name: "New from Learn: not yet grouped",
          summary: "Topics found on Microsoft Learn that are not part of a reviewed group for these products yet. They are unreviewed, so check each against its article.",
          order: 999,
          products: selectedProducts,
          features: [],
        },
        loose,
      ),
    );
  }

  // Lower-level topics that a selected topic needs, kept apart from the topics at this level.
  const lowerLevel = (id) => isLevel(features.get(id)?.level) && features.get(id).level < level;
  const prerequisiteIds = new Set([...neededBy.keys()].filter(lowerLevel));
  const warned = new Map(dependencyWarnings.map((w) => [w.id, w.dependents]));
  const prerequisiteRows = [...prerequisiteIds]
    .map((id) => {
      const f = features.get(id);
      const needers = neededBy.get(id) || warned.get(id) || [];
      return {
        id,
        name: f.name,
        summary: f.summary,
        level: f.level,
        minutes: Math.min(f.minutes, PREREQ_RECAP_MINUTES),
        fullMinutes: f.minutes,
        selected: selectedIds.has(id),
        requiresSharepointSite: featureRequiresSharepointSite(f),
        neededBy: needers,
        reason: `Needed by ${needers.join(", ")}. Included as a short Level ${f.level} recap, not a full module.`,
        docUrls: f.docUrls || [],
        learnLinks: extractFeatureLearnLinks(f, dynamicTopics.get(id)),
      };
    })
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const prerequisiteSelected = prerequisiteRows.filter((p) => p.selected);

  const unknownRows = [...dynamicTopics.keys()]
    .filter((id) => levelUnknown(id) && (applies(id) || selectedIds.has(id)))
    .map(topicRow)
    .map((row) => ({ ...row, conceptId: dynamicTopics.get(row.id)?.conceptId || UNCATEGORIZED }));

  const levelMinutes =
    conceptRows.reduce((sum, c) => sum + c.minutes, 0) + unknownRows.filter((t) => t.selected).reduce((sum, t) => sum + t.minutes, 0);
  const totalMinutes = levelMinutes + prerequisiteSelected.reduce((sum, p) => sum + p.minutes, 0);
  const selectedTopicIds = [
    ...conceptRows.flatMap((c) => c.topics.filter((t) => t.selected).map((t) => t.id)),
    ...unknownRows.filter((t) => t.selected).map((t) => t.id),
  ];
  const listed = conceptRows.reduce((sum, c) => sum + c.topics.length, 0);
  // Sub-topics of the topics that will be built: how many exist, and which of them the lab includes.
  const selectedRows = [...conceptRows.flatMap((c) => c.topics), ...unknownRows].filter((t) => t.selected);
  const subtopicsOfSelected = selectedRows.flatMap((t) => t.learn?.subtopics || []);
  // The explicit relations between topics: what a topic requires, what requires it, and where each one shows up
  // in this list, so a related topic is never invisible.
  const relatedState = (relId) => {
    const f = features.get(relId);
    if (!selectedProducts.includes(productOf(f))) return "other-product";
    if (selectedIds.has(relId)) return lowerLevel(relId) ? "recap" : "selected";
    if (excluded.has(relId)) return "assumed";
    if (!applies(relId)) return "other-harness";
    return inLevel(relId) ? "available" : "other-level";
  };
  const describeRelated = (relId) => {
    const rel = features.get(relId);
    return { id: relId, name: rel.name, level: isLevel(rel.level) ? rel.level : null, state: relatedState(relId) };
  };
  const relatedTopics = (id) => ({
    requires: (features.get(id).prereqs || []).filter((relId) => features.has(relId)).map(describeRelated),
    requiredBy: [...features.values()]
      .filter((other) => other.id !== id && (other.prereqs || []).includes(id) && (applies(other.id) || selectedIds.has(other.id)))
      .map((other) => describeRelated(other.id)),
  });
  const relateTopics = (row) => {
    row.related = relatedTopics(row.id);
    return row;
  };
  conceptRows.forEach((c) => c.topics.forEach(relateTopics));
  unknownRows.forEach(relateTopics);
  return {
    answers: { industry: industry?.id || null, departments, products: selectedProducts, level, harness, ...(harnessList.length === 2 ? { harnessMode: "both", harnesses: harnessList } : {}), excludedSubtopics },
    products: summarizeProducts({ products: selectedProducts, harnessList, level, features }),
    concepts: conceptRows,
    prerequisites: {
      topics: prerequisiteRows,
      selectedIds: prerequisiteSelected.map((p) => p.id),
      selectedCount: prerequisiteSelected.length,
      minutes: prerequisiteSelected.reduce((sum, p) => sum + p.minutes, 0),
    },
    levelUnknown: {
      topics: unknownRows,
      selectedCount: unknownRows.filter((t) => t.selected).length,
    },
    filter: {
      level,
      label: levelName(level),
      shown: listed,
      // Topics from other levels the request named; the wizard tells the learner they were dropped.
      droppedSelections: offLevel
        .filter((id) => !selectedIds.has(id))
        .map((id) => ({ id, name: features.get(id).name, level: features.get(id).level })),
    },
    selectedIds: selectedTopicIds,
    // Topics the learner's own selection named that the list does not have (the portal adds their titles).
    unknownSelected,
    // The sub-topics the lab includes under the selected topics (all of them unless some were excluded).
    selectedSubtopicIds: subtopicsOfSelected.filter((s) => s.included).map((s) => s.id),
    // What the rules suggest for these answers, whether or not it is selected. Selecting it is the learner's act.
    recommendedIds: conceptRows.flatMap((c) => c.topics.filter((t) => t.recommended).map((t) => t.id)),
    // The part of the selection that came from an answer (vertical or department) rather than from the learner's own picks.
    preselectedIds: explicit ? [] : selectedTopicIds.filter((id) => preselected.has(id)),
    totals: {
      selectedCount: selectedTopicIds.length,
      subtopicCount: subtopicsOfSelected.filter((s) => s.included).length,
      subtopicTotal: subtopicsOfSelected.length,
      prerequisiteCount: prerequisiteSelected.length,
      minutes: totalMinutes,
      duration: formatDuration(totalMinutes),
      isEstimate: true,
    },
    requiresSharepointSite: labRequiresSharepointSite({
      products: selectedProducts,
      features: [...selectedIds].map((id) => features.get(id)).filter(Boolean),
    }),
    dependencyWarnings,
    warnings,
  };
}
