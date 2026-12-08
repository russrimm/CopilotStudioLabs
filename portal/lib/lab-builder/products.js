/**
 * Products: the solution areas the Dynamic Microsoft Training and Lab Generator builds labs for.
 *
 * A product sits above the harness. Copilot Studio is the only product with
 * harnesses today, so a harness is optional everywhere: it is chosen, tagged,
 * compared, and validated only for a product that has them. A feature with no
 * `product` field is a Copilot Studio feature, which keeps older catalogs and
 * saved selections working unchanged.
 *
 * `products.json` holds the metadata. This module loads and validates it.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT_NAME } from "../product-name.js";

import { readUserProducts, userProductsPath } from "./user-products.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRODUCTS_PATH = path.join(__dirname, "products.json");

export const DEFAULT_PRODUCT = "copilot-studio";
export const PRODUCT_LEVELS = [100, 200, 300];
export const GENERATOR_NAME = PRODUCT_NAME;

const LEARN_HOST = "learn.microsoft.com";
const SLUG = /^[a-z][a-z0-9-]*$/;
// Emoji are not allowed in product labels: the wizard shows text badges, so meaning never rests on a glyph.
const EMOJI = /\p{Extended_Pictographic}/u;

/** The group of a product a person added that is not on the reviewed picklist; the first wizard step lists these last. */
export const ADDED_GROUP = "added";

let cached = null;
let cachedGroups = null;
let combined = null;
let customLoaded = null;
let customOverride;

function readProductsFile() {
  const raw = JSON.parse(fs.readFileSync(PRODUCTS_PATH, "utf8"));
  cached = [...(raw.products || [])].sort((a, b) => a.order - b.order);
  cachedGroups = [...(raw.groups || [])].sort((a, b) => a.order - b.order).map(({ id, name }) => ({ id, name }));
}

/** The products in products.json: the ones this repository reviewed and curated. */
export function getBuiltInProducts() {
  if (!cached) readProductsFile();
  return cached;
}

/** The headings the first wizard step groups its product cards under, in order: `[{ id, name }]`. The last one, "added", is for products a person added. */
export function getProductGroups() {
  if (!cachedGroups) readProductsFile();
  return cachedGroups;
}

function customProducts() {
  if (customOverride !== undefined) return customOverride;
  if (!customLoaded) customLoaded = { value: readUserProducts(userProductsPath()) };
  return customLoaded.value;
}

/** Set the products a person added (the product routes do after every change; tests too). Pass undefined to read the file again. */
export function setCustomProducts(list) {
  customOverride = list;
  customLoaded = null;
  combined = null;
}

/** A product a person added shows its full name wherever a short one is used: the short name saved with older ones is cut at 29 characters. The saved file is not changed. */
function withFullShortName(product) {
  return product.shortName === product.name ? product : { ...product, shortName: product.name };
}

/** Every product: the reviewed ones first, then the ones a person added from Microsoft Learn (marked `custom`). */
export function getProducts() {
  if (!combined) combined = [...getBuiltInProducts(), ...customProducts().map(withFullShortName)];
  return combined;
}

export function getProduct(id) {
  return getProducts().find((p) => p.id === id) || null;
}

export function productName(id) {
  return getProduct(id)?.name || id;
}

/** The product a feature belongs to. A feature without the field is a Copilot Studio feature. */
export function productOf(feature) {
  return feature?.product || DEFAULT_PRODUCT;
}

/** The text of a `labPrerequisites` entry: a plain string, or an object with `text`. */
function prerequisiteText(entry) {
  const text = typeof entry === "string" ? entry : entry?.text;
  return typeof text === "string" ? text.trim() : "";
}

/** An entry may name the catalog `categories` it applies to; when it does, the list must hold non-empty ids. */
function validPrerequisiteScope(entry) {
  return entry.categories === undefined || (Array.isArray(entry.categories) && entry.categories.length > 0 && entry.categories.every((c) => typeof c === "string" && c.trim()));
}

/**
 * The product's lab prerequisites that apply to the modules in a lab.
 *
 * A plain string always applies. An entry with `categories` applies only when a module in one of those catalog
 * categories is in the lab, so a lab about Agent Builder does not ask its learners to install the Agents Toolkit.
 */
export function labPrerequisitesFor(product, features = []) {
  const categories = new Set(features.map((feature) => feature?.category));
  return (product?.labPrerequisites || [])
    .filter((entry) => typeof entry === "string" || !entry.categories?.length || entry.categories.some((category) => categories.has(category)))
    .map(prerequisiteText)
    .filter(Boolean);
}

export function productHasHarnesses(id) {
  return Boolean(getProduct(id)?.hasHarnesses);
}

/** The harness a harness-tagged catalog entry belongs to. A harness with no product is a Copilot Studio harness. */
export function harnessProduct(harness) {
  return harness?.product || DEFAULT_PRODUCT;
}

/**
 * The coverage "targets" a feature teaches: its harness tags when it has any,
 * otherwise its product. A concept's coverage is judged per target, so
 * Copilot Studio is judged per harness and every other product as a whole.
 */
export function featureTargets(feature) {
  return Array.isArray(feature?.harness) && feature.harness.length ? feature.harness : [productOf(feature)];
}

/** The product most of a plan's own (non-recap) modules belong to; ties go to the earlier product in catalog order. */
export function primaryProduct(plan) {
  const order = getProducts().map((p) => p.id);
  const counts = new Map();
  for (const f of plan.features || []) {
    if (f.prerequisite) continue;
    counts.set(productOf(f), (counts.get(productOf(f)) || 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]));
  return ranked[0]?.[0] || plan.products?.[0] || DEFAULT_PRODUCT;
}

/** "Microsoft Copilot Studio", "A and B", "A, B, and C". */
export function joinNames(names) {
  const list = names.filter(Boolean);
  if (list.length <= 2) return list.join(" and ");
  return `${list.slice(0, -1).join(", ")}, and ${list[list.length - 1]}`;
}

/** The products' full names for prose, in catalog order. */
export function productsPhrase(ids) {
  const wanted = new Set(ids);
  return joinNames(getProducts().filter((p) => wanted.has(p.id)).map((p) => p.name));
}

function httpsLearn(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.hostname === LEARN_HOST && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

/**
 * Problems with the product definitions and with every feature's product, as
 * human-readable strings.
 *
 * @param {{products: object[], features: object[], harnesses?: object[], groups?: {id: string}[]}} input
 *   `groups`, when given, is the list of group ids each product's `group` must come from
 */
export function validateProducts({ products, features, harnesses = [], groups = null }) {
  const problems = [];
  const ids = new Set();
  const byId = new Map(products.map((p) => [p.id, p]));
  const harnessIds = new Set(harnesses.map((h) => h.id));
  const groupIds = groups ? new Set(groups.map((g) => g.id)) : null;

  if (!products.length) problems.push("products: at least one product is required");
  products.forEach((p, position) => {
    const label = `product ${p?.id || `#${position}`}`;
    if (typeof p?.id !== "string" || !SLUG.test(p.id)) {
      problems.push(`${label}: id must be a lower-case slug`);
      return;
    }
    if (ids.has(p.id)) problems.push(`${label}: duplicate product id`);
    ids.add(p.id);
    if (harnessIds.has(p.id)) problems.push(`${label}: id collides with a harness id`);
    for (const field of ["name", "shortName", "summary", "agentNoun"]) {
      if (typeof p[field] !== "string" || !p[field].trim()) problems.push(`${label}: needs a ${field}`);
      else if (EMOJI.test(p[field])) problems.push(`${label}: ${field} must be plain text without emoji`);
    }
    if (!Number.isFinite(p.order)) problems.push(`${label}: needs a numeric order`);
    if (groupIds && (!groupIds.has(p.group) || p.group === ADDED_GROUP)) problems.push(`${label}: group must be one of the listed groups other than "${ADDED_GROUP}"`);
    if (!httpsLearn(p.learnHubUrl)) problems.push(`${label}: learnHubUrl must be an https URL on ${LEARN_HOST}`);
    if (!Array.isArray(p.learnRoots) || !p.learnRoots.length || !p.learnRoots.every(httpsLearn)) {
      problems.push(`${label}: learnRoots must list at least one https URL on ${LEARN_HOST}`);
    }
    if (!Array.isArray(p.levels) || !p.levels.length || p.levels.some((level) => !PRODUCT_LEVELS.includes(level))) {
      problems.push(`${label}: levels must be a non-empty subset of ${PRODUCT_LEVELS.join(", ")}`);
    }
    if (typeof p.hasHarnesses !== "boolean") problems.push(`${label}: hasHarnesses must be true or false`);
    if (!Array.isArray(p.labPrerequisites) || !p.labPrerequisites.length || p.labPrerequisites.some((entry) => !prerequisiteText(entry))) {
      problems.push(`${label}: labPrerequisites must list at least one non-empty string`);
    } else if (p.labPrerequisites.some((entry) => typeof entry !== "string" && !validPrerequisiteScope(entry))) {
      problems.push(`${label}: a labPrerequisites entry with categories must list non-empty category ids`);
    }
    if (typeof p.licenseNote !== "string" || !p.licenseNote.trim()) problems.push(`${label}: needs a licenseNote`);
  });

  for (const harness of harnesses) {
    const owner = byId.get(harnessProduct(harness));
    if (!owner) problems.push(`harness ${harness.id}: unknown product "${harnessProduct(harness)}"`);
    else if (!owner.hasHarnesses) problems.push(`harness ${harness.id}: product ${owner.id} does not declare hasHarnesses`);
  }
  for (const p of products) {
    if (p.hasHarnesses && !harnesses.some((h) => harnessProduct(h) === p.id)) {
      problems.push(`product ${p.id}: hasHarnesses is true but no harness belongs to it`);
    }
  }

  const counts = new Map();
  for (const f of features) {
    const id = productOf(f);
    const product = byId.get(id);
    if (!product) {
      problems.push(`${f.id}: unknown product "${id}"`);
      continue;
    }
    counts.set(id, (counts.get(id) || 0) + 1);
    if (!product.levels?.includes(f.level)) problems.push(`${f.id}: level ${f.level} is not in ${id} levels (${(product.levels || []).join(", ")})`);
    if (!product.hasHarnesses && Array.isArray(f.harness) && f.harness.length) {
      problems.push(`${f.id}: ${id} has no harnesses, so the feature must not carry a harness tag`);
    }
    for (const prereq of f.prereqs || []) {
      const required = features.find((other) => other.id === prereq);
      if (required && productOf(required) !== id) problems.push(`${f.id}: prerequisite ${prereq} belongs to another product (${productOf(required)})`);
    }
  }
  for (const p of products) {
    if (!counts.get(p.id)) problems.push(`product ${p.id}: has no catalog features`);
    else if (p.levels) {
      for (const level of p.levels) {
        if (!features.some((f) => productOf(f) === p.id && f.level === level)) {
          problems.push(`product ${p.id}: lists level ${level} but has no feature at that level; remove it from levels`);
        }
      }
    }
  }
  return problems;
}
