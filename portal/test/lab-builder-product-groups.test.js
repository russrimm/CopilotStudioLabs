import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ADDED_GROUP, getBuiltInProducts, getProductGroups, validateProducts } from "../lib/lab-builder/products.js";
import { groupForProduct, readPicklist } from "../lib/lab-builder/product-api.js";
import { buildUserProduct } from "../lib/lab-builder/user-products.js";

const raw = (name) => JSON.parse(readFileSync(new URL(`../lib/lab-builder/${name}`, import.meta.url), "utf8"));
const groupIds = () => getProductGroups().map((group) => group.id);

test("the groups are a short, plain list with no duplicates and the reserved added group last", () => {
  const ids = groupIds();
  assert.equal(new Set(ids).size, ids.length, "no duplicate group id");
  assert.equal(ids.at(-1), ADDED_GROUP);
  for (const group of getProductGroups()) {
    assert.match(group.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(group.name.trim() && !/\p{Extended_Pictographic}/u.test(group.name), `${group.id} has a plain name`);
  }
});

test("every reviewed product and every picklist product has a valid group, and no product is listed twice", () => {
  const known = new Set(groupIds());
  const reviewed = getBuiltInProducts();
  for (const product of reviewed) assert.ok(known.has(product.group) && product.group !== ADDED_GROUP, `${product.id} needs a group from the list`);

  const picklist = raw("product-picklist.json").products;
  for (const entry of picklist) assert.ok(known.has(entry.group) && entry.group !== ADDED_GROUP, `${entry.name} needs a group from the list`);
  assert.equal(new Set(picklist.map((entry) => entry.name.toLowerCase())).size, picklist.length, "no picklist name twice");
  assert.equal(new Set(picklist.map((entry) => entry.root)).size, picklist.length, "no picklist root twice");
  const reviewedNames = new Set(reviewed.map((product) => product.name.toLowerCase()));
  assert.ok(picklist.every((entry) => !reviewedNames.has(entry.name.toLowerCase())), "a reviewed product is not also on the picklist");

  // A group heading is never empty: every group except the one for added products has at least one product.
  for (const id of groupIds().filter((group) => group !== ADDED_GROUP)) {
    assert.ok([...reviewed, ...picklist].some((product) => product.group === id), `group ${id} has no product`);
  }
});

test("readPicklist keeps each entry's group, and an unknown group falls back to added", () => {
  const entries = readPicklist();
  assert.equal(entries.length, raw("product-picklist.json").products.length);
  assert.ok(entries.every((entry) => groupIds().includes(entry.group) && entry.group !== ADDED_GROUP));
  assert.equal(entries.find((entry) => entry.name === "Microsoft Power Automate").group, "power-platform");
  assert.equal(entries.find((entry) => entry.name === "Dynamics 365 Sales").group, "dynamics-365");
});

test("a product's card group: reviewed products keep their own, an added picklist product takes its entry's, any other added product is in added", () => {
  const picklist = [{ name: "Microsoft Power Automate", root: "https://learn.microsoft.com/power-automate", group: "power-platform" }];
  assert.equal(groupForProduct(getBuiltInProducts().find((product) => product.id === "copilot-studio"), picklist), "agents-copilot");
  const fromPicklist = buildUserProduct({ name: "Microsoft Power Automate", root: "https://learn.microsoft.com/power-automate" });
  assert.equal(groupForProduct(fromPicklist, picklist), "power-platform");
  const searched = buildUserProduct({ name: "Contoso Widgets", root: "https://learn.microsoft.com/contoso-widgets" });
  assert.equal(groupForProduct(searched, picklist), ADDED_GROUP);
});

test("product validation names a missing or unknown group, and the reserved one, only when it is given the groups", () => {
  const product = { id: "contoso", name: "Contoso", shortName: "Contoso", summary: "A product.", agentNoun: "agent", order: 1, learnHubUrl: "https://learn.microsoft.com/contoso", learnRoots: ["https://learn.microsoft.com/contoso"], levels: [100], hasHarnesses: false, labPrerequisites: ["x"], licenseNote: "y" };
  const features = [{ id: "contoso-one", level: 100, product: "contoso" }];
  const groups = getProductGroups();
  const only = (list) => list.filter((problem) => /group/.test(problem));
  assert.deepEqual(only(validateProducts({ products: [product], features })), [], "no group check without the groups");
  assert.equal(only(validateProducts({ products: [product], features, groups })).length, 1, "no group");
  assert.equal(only(validateProducts({ products: [{ ...product, group: "nope" }], features, groups })).length, 1, "unknown group");
  assert.equal(only(validateProducts({ products: [{ ...product, group: ADDED_GROUP }], features, groups })).length, 1, "the reserved group");
  assert.deepEqual(only(validateProducts({ products: [{ ...product, group: "power-platform" }], features, groups })), []);
});
