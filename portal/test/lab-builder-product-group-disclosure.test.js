/**
 * Step 1 product groups: every group starts collapsed and is a disclosure (a button with aria-expanded and aria-controls), the
 * header says how many of its products are chosen, a chosen product is always listed by name, the filter opens the groups that
 * match and gives the person's own open and closed groups back when it is cleared, Expand all and Collapse all work on every
 * group, and a restored, searched, or added product opens its group.
 *
 * The real wizard script runs in a node:vm context (no HTML is parsed, so the markup is checked as text). The same behavior in a
 * real browser, with the keyboard, focus, and Back and Next, is in lab-builder-product-group-disclosure-browser.test.js.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const GROUPS = [
  { id: "g1", name: "Alpha" },
  { id: "g2", name: "Beta" },
  { id: "g3", name: "Gamma" },
  { id: "added", name: "Other products you added" },
];
const PRODUCTS = [
  { id: "p1", name: "Product One", summary: "First product.", group: "g1", featureCount: 3 },
  { id: "p2", name: "Product Two", summary: "Second product.", group: "g1", featureCount: 2 },
  { id: "p3", name: "Product Three", summary: "Third product.", group: "g2", featureCount: 1 },
  { id: "mine", name: "My Added Thing", summary: "", custom: true, featureCount: 0 },
];

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function loadPicker({ groups = GROUPS, products = PRODUCTS } = {}) {
  const source = readFileSync(new URL("../public/lab-builder-wizard.js", import.meta.url), "utf8");
  const elements = new Map();
  const element = (id) => {
    // The group buttons and panels are drawn into the list as text here, so asking for one finds nothing and the list is drawn again.
    if (id.startsWith("lb-pg-")) return null;
    if (!elements.has(id)) {
      const el = {
        id,
        innerHTML: "",
        textContent: "",
        value: "",
        checked: true,
        hidden: false,
        style: {},
        listeners: {},
        contains: () => false,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener(type, fn) {
          (el.listeners[type] ||= []).push(fn);
        },
        setAttribute() {},
        removeAttribute() {},
        focus() {},
        scrollIntoView() {},
        classList: { toggle() {}, add() {}, remove() {} },
      };
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const context = {
    document: { getElementById: element, querySelector: () => null, querySelectorAll: () => [], activeElement: { dataset: {} } },
    CSS: { escape: (s) => s },
    escapeHtml,
    toast() {},
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout,
    console,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  const run = (code) => vm.runInContext(code, context);
  run(`labBuilder.productGroups = ${JSON.stringify(groups)}; labBuilder.products = ${JSON.stringify(products)}; labBuilder.picklist = [];`);
  run("lbBindProductFilter()");
  const html = () => element("lb-product-options").innerHTML;
  /** Whether a group's button says expanded and whether its panel is hidden; null when the group is not drawn. */
  const group = (id) => {
    const button = new RegExp(`id="lb-pg-title-${id}" aria-expanded="(true|false)" aria-controls="lb-pg-panel-${id}"`).exec(html());
    if (!button) return null;
    return { expanded: button[1] === "true", hidden: html().includes(`id="lb-pg-panel-${id}" hidden>`) };
  };
  const headings = () => [...html().matchAll(/<h4 class="lb-pgroup-title">(.*?)<\/h4>/gs)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
  const fire = (id, type, event = {}) => element(id).listeners[type].forEach((fn) => fn({ preventDefault() {}, ...event }));
  const clickToggle = (groupId) => fire("lb-product-options", "click", { target: { closest: (selector) => (selector === "[data-pg-toggle]" ? { getAttribute: () => groupId } : null) } });
  const typeFilter = (text) => {
    element("lb-product-filter").value = text;
    fire("lb-product-filter", "input");
  };
  return { run, element, html, group, headings, fire, clickToggle, typeFilter };
}

test("every product group starts collapsed: a heading with one button that has aria-expanded and aria-controls, the name and the count, and a hidden panel", () => {
  const page = loadPicker();
  page.run("lbRenderProducts()");
  assert.deepEqual(page.headings(), ["Alpha (2)", "Beta (1)", "Other products you added (1)"], "a group with no products is not drawn");
  for (const id of ["g1", "g2", "added"]) assert.deepEqual(page.group(id), { expanded: false, hidden: true }, `${id} is collapsed`);
  assert.equal(page.group("g3"), null);
  assert.match(page.html(), /<h4 class="lb-pgroup-title"><button type="button" class="lb-pgroup-toggle" id="lb-pg-title-g1"/, "the button sits inside the heading");
  assert.match(page.html(), /<span class="lb-pgroup-chevron" aria-hidden="true"><\/span>/, "the chevron is decoration only");
  assert.doesNotMatch(page.html(), /selected<\/span>/, "no selected count when nothing is chosen");
  assert.equal(page.element("lb-pgroups-tools").hidden, false, "Expand all and Collapse all are shown");
  assert.equal(page.element("lb-product-count").textContent, "None selected yet.");
  assert.equal(page.element("lb-product-chosen").hidden, true, "no list of chosen products when there are none");
});

test("a collapsed header counts its chosen products, and a chosen product is always listed by name even when its group is closed", () => {
  const page = loadPicker();
  page.run('labBuilder.selectedProducts = new Set(["p1", "p2", "p3"]); lbRenderProducts()');
  assert.deepEqual(page.headings(), ["Alpha (2) - 2 selected", "Beta (1) - 1 selected", "Other products you added (1)"]);
  assert.deepEqual(page.group("g1"), { expanded: false, hidden: true }, "choosing does not open a group by itself");
  assert.equal(page.element("lb-product-count").textContent, "3 products selected.");
  assert.equal(page.element("lb-product-chosen").hidden, false);
  assert.deepEqual([...page.element("lb-product-chosen").innerHTML.matchAll(/<li class="lb-product-chosen-item">(.*?)<\/li>/g)].map((m) => m[1]), ["Product One", "Product Two", "Product Three"]);

  page.run('labBuilder.selectedProducts = new Set(["mine"]); lbRenderProducts()');
  assert.deepEqual(page.headings()[2], "Other products you added (1) - 1 selected");
  page.run("labBuilder.selectedProducts = new Set(); lbRenderProducts()");
  assert.equal(page.element("lb-product-chosen").hidden, true);
  assert.equal(page.element("lb-product-chosen").innerHTML, "");
});

test("the group button opens and closes its panel and the state survives every redraw", () => {
  const page = loadPicker();
  page.run("lbRenderProducts()");
  page.clickToggle("g1");
  assert.deepEqual(page.group("g1"), { expanded: true, hidden: false });
  assert.deepEqual(page.group("g2"), { expanded: false, hidden: true }, "the others stay closed");
  page.run('labBuilder.selectedProducts = new Set(["p3"]); lbRenderProducts()');
  assert.deepEqual(page.group("g1"), { expanded: true, hidden: false }, "choosing a product elsewhere redraws the list and keeps it open");
  page.run("lbRenderProducts()");
  assert.deepEqual(page.group("g1"), { expanded: true, hidden: false });
  page.clickToggle("g1");
  assert.deepEqual(page.group("g1"), { expanded: false, hidden: true });
});

test("Expand all and Collapse all do every group, including a group whose cards have not arrived yet, and announce it", () => {
  const page = loadPicker();
  page.run("lbRenderProducts()");
  page.fire("lb-pgroups-expand-all", "click");
  for (const id of ["g1", "g2", "added"]) assert.equal(page.group(id).expanded, true, `${id} is open`);
  assert.equal(page.element("lb-pgroups-status").textContent, "All 3 product groups are expanded.");

  // The picklist arrives later and adds cards to Gamma: it opens too, so nothing the person expanded appears folded a moment later.
  page.run('labBuilder.picklist = [{ root: "https://learn.microsoft.com/gamma", name: "Gamma Tool", group: "g3" }]; lbRenderProducts()');
  assert.deepEqual(page.group("g3"), { expanded: true, hidden: false });

  page.fire("lb-pgroups-collapse-all", "click");
  for (const id of ["g1", "g2", "g3", "added"]) assert.deepEqual(page.group(id), { expanded: false, hidden: true }, `${id} is closed`);
  assert.equal(page.element("lb-pgroups-status").textContent, "All 4 product groups are collapsed.");
});

test("the filter opens the groups that match and draws only the matches; clearing it gives back the groups the person had open", () => {
  const page = loadPicker();
  page.run("lbRenderProducts()");
  page.clickToggle("g1");

  page.typeFilter("beta");
  assert.deepEqual(page.headings(), ["Beta (1)"], "a group with no match is not drawn");
  assert.deepEqual(page.group("g2"), { expanded: true, hidden: false }, "a group with a match opens");
  assert.equal(page.group("g1"), null);
  assert.equal(page.element("lb-product-filter-status").textContent, "1 of 4 products shown.");

  // Closing the matching group while filtering is kept for this filter only.
  page.clickToggle("g2");
  assert.deepEqual(page.group("g2"), { expanded: false, hidden: true });
  page.typeFilter("beta ");
  assert.deepEqual(page.group("g2"), { expanded: true, hidden: false }, "new filter words open the matching groups again");

  page.typeFilter("");
  assert.deepEqual(page.headings(), ["Alpha (2)", "Beta (1)", "Other products you added (1)"]);
  assert.deepEqual(page.group("g1"), { expanded: true, hidden: false }, "the group the person opened is still open");
  assert.deepEqual(page.group("g2"), { expanded: false, hidden: true }, "the group the filter opened is closed again");
  assert.equal(page.element("lb-product-filter-status").textContent, "");

  // Collapse all while filtering closes only the matching groups, and clearing the filter still gives back the person's own state.
  page.typeFilter("product");
  assert.equal(page.group("g1").expanded, true);
  page.fire("lb-pgroups-collapse-all", "click");
  assert.equal(page.group("g1").expanded, false);
  page.typeFilter("");
  assert.equal(page.group("g1").expanded, true, "the person's own state is untouched by what happened during the filter");
});

test("a product that is chosen stays listed while a filter hides its group", () => {
  const page = loadPicker();
  page.run('labBuilder.selectedProducts = new Set(["p1"]); lbRenderProducts()');
  page.typeFilter("beta");
  assert.equal(page.group("g1"), null, "its group has no match, so it is not drawn");
  assert.match(page.element("lb-product-chosen").innerHTML, /Product One/);
  assert.equal(page.element("lb-product-count").textContent, "1 product selected.");
});

test("a restored, searched, or added product opens its group, and the groups opened so far stay open", () => {
  const page = loadPicker();
  page.run("lbRenderProducts()");
  page.clickToggle("g2");
  page.run('lbRevealProductGroups(["p1"]); lbRenderProducts()');
  assert.deepEqual(page.group("g1"), { expanded: true, hidden: false }, "the group of the restored product opens");
  assert.deepEqual(page.group("g2"), { expanded: true, hidden: false }, "a group the person opened stays open");
  page.run('lbRevealProductGroups(["mine"]); lbRenderProducts()');
  assert.deepEqual(page.group("added"), { expanded: true, hidden: false }, "a product added from Microsoft Learn lands in Other products you added, open");
  page.run('lbRevealProductGroups(["nobody"]); lbRenderProducts()');
  assert.equal(page.headings().length, 3, "an unknown product changes nothing");

  const bare = loadPicker({ groups: [] });
  assert.doesNotThrow(() => bare.run('lbRevealProductGroups(["p1"])'), "without group data there is nothing to open");
});

test("a group opened by a restore stays open while the picklist loads, and Start over collapses everything again", () => {
  const page = loadPicker({ groups: [] });
  page.run('labBuilder.selectedProducts = new Set(["p3"]); lbRevealProductGroups(labBuilder.selectedProducts)');
  page.run(`labBuilder.productGroups = ${JSON.stringify(GROUPS)}; lbRevealProductGroups(labBuilder.selectedProducts); lbRenderProducts()`);
  assert.deepEqual(page.group("g2"), { expanded: true, hidden: false });
  page.run("lbResetAnswers(); lbRenderProducts()");
  assert.deepEqual(page.group("g2"), { expanded: false, hidden: true });
  assert.equal(page.element("lb-product-count").textContent, "None selected yet.");
});

test("without group data the cards are one list with no headings, buttons, or Expand all", () => {
  const page = loadPicker({ groups: [] });
  page.run("lbRenderProducts()");
  assert.doesNotMatch(page.html(), /lb-pgroup-toggle|aria-expanded| hidden>/);
  assert.match(page.html(), /<div class="lb-pcards">/);
  assert.equal(page.element("lb-pgroups-tools").hidden, true);
});
