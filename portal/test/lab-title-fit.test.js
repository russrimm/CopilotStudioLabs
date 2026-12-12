/**
 * Lab titles and footers that fit.
 *
 * A title the portal writes on its own keeps to the lab gate's limit (110 characters): a title built from every product's full name
 * ran to 255 characters, and the Microsoft Copilot harness suffix alone pushed a one-product title to 117. A title a person types is
 * never cut. The footer of a guide says which document it is even when the lab title is long.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { planLab } from "../lib/lab-builder/planner.js";
import { getFeatures } from "../lib/lab-builder/catalog.js";
import { MAX_LAB_TITLE_CHARS, fitLabTitle } from "../lib/lab-builder/module-names.js";
import { MAX_TITLE_LENGTH } from "../lib/lab-builder/lab-gate.js";
import { fitGuideFooter } from "../lib/lab-builder/guide-docx-shared.js";

const PRODUCTS = ["copilot-studio", "m365-copilot-agent-builder", "sharepoint-ai", "ai-foundry", "power-platform-ai-hub"];
const firstFeature = (product) => getFeatures().find((f) => (f.product || "copilot-studio") === product)?.id;
const plan = (extra) => planLab({ industry: "energy-resources", ...extra });

test("the portal and the lab gate share one title limit", () => {
  assert.equal(MAX_LAB_TITLE_CHARS, 110);
  assert.equal(MAX_TITLE_LENGTH, MAX_LAB_TITLE_CHARS);
});

test("fitLabTitle keeps a title that fits, and otherwise tries the short product names, then 'and N more', then a count", () => {
  const build = (headline) => `Energy & Resources: Build a Field Operations Assistant with ${headline}`;
  const names = ["Copilot Studio", "Declarative agents", "SharePoint AI", "Foundry", "AI Builder and AI hub"];
  assert.equal(fitLabTitle(build, "Create an agent", names.slice(0, 1)), build("Create an agent"), "a title that fits is returned as it was");
  const longHeadline = "Microsoft Copilot Studio, Agent Builder and declarative agents for Microsoft 365 Copilot, and SharePoint AI features";
  assert.equal(fitLabTitle(build, longHeadline, names.slice(0, 2)), build("Copilot Studio and Declarative agents"));
  assert.equal(fitLabTitle(build, longHeadline, names.slice(0, 3)), build("Copilot Studio and 2 more products"));
  assert.equal(fitLabTitle(build, longHeadline, names.slice(0, 1), { harnessPhrase: " on the Microsoft Copilot harness", harnessLabel: "Microsoft Copilot harness" }), build("Copilot Studio on the Microsoft Copilot harness"));
  // A longer assistant name leaves no room for "on the ...": the harness goes in parentheses, and as a last resort the headline goes.
  const crowded = (headline) => `Energy & Resources: Build an Operations Workflow Assistant with ${headline}`.replace(/ with $/, "");
  assert.equal(fitLabTitle(crowded, longHeadline, names.slice(0, 1), { harnessPhrase: " on the Microsoft Copilot harness", harnessLabel: "Microsoft Copilot harness" }), crowded("Copilot Studio (Microsoft Copilot harness)"));
  const tight = (headline) => `Energy & Resources: Build an Operations Workflow Declarative Agent for Microsoft 365 Copilot${headline ? ` \u2014 ${headline}` : ""}`;
  assert.equal(fitLabTitle(tight, "Agent Builder and declarative agents for Microsoft 365 Copilot", ["Declarative agents"]), tight(""));
  assert.equal(tight("Declarative agents").length > MAX_LAB_TITLE_CHARS, true, "with the short name it would still be too long");
  const longPrefix = (headline) => `${"Energy & Resources: Build a Support Resolution Foundry Agent in Microsoft Foundry — ".repeat(1)}${headline}`;
  assert.match(fitLabTitle(longPrefix, longHeadline, names), /— (?:Copilot Studio and 4 more products|5 Microsoft AI products)$/);
  for (const count of [1, 2, 3, 4, 5]) assert.ok(fitLabTitle(build, longHeadline, names.slice(0, count)).length <= MAX_LAB_TITLE_CHARS, `${count} products`);
});

test("a planned lab's title stays within the limit however many products it names, and a title that was fine does not change", () => {
  const features = PRODUCTS.map(firstFeature);
  for (const count of [1, 2, 3, 5]) {
    const title = plan({ products: PRODUCTS.slice(0, count), features: features.slice(0, count) }).title;
    assert.ok(title.length <= MAX_LAB_TITLE_CHARS, `${count} products: ${title.length} characters, ${title}`);
  }
  const five = plan({ products: PRODUCTS, features }).title;
  assert.match(five, /with Copilot Studio and 4 more products$/);

  // One module on one product: the module's own name, as before.
  assert.equal(plan({ products: ["copilot-studio"], features: ["create-agent"] }).title, "Energy & Resources: Build a Field Operations Assistant with Create an agent");

  // The Microsoft Copilot harness suffix pushed this one product past the limit (117 characters before).
  const harness = plan({ products: ["copilot-studio"], features: ["mc-memory", "mc-knowledge", "mc-skills"], harness: "microsoft-copilot" }).title;
  assert.equal(harness, "Energy & Resources: Build a Field Operations Assistant with Copilot Studio on the Microsoft Copilot harness");
  assert.ok(harness.length <= MAX_LAB_TITLE_CHARS);

  // Declarative agents: the title no longer says the product twice ("for Microsoft 365 Copilot — Agent Builder and declarative agents for Microsoft 365 Copilot").
  const declarative = plan({ products: ["m365-copilot-agent-builder"], features: ["dca-agent-builder-first-agent", "dca-write-agent-instructions", "dca-agent-builder-knowledge"] }).title;
  assert.ok(declarative.length <= MAX_LAB_TITLE_CHARS, declarative);
  assert.doesNotMatch(declarative, /Agent Builder and declarative agents for Microsoft 365 Copilot/);

  // A longer assistant name (the Operations department) is the case that stayed over the limit in the first version of this fit.
  const operations = plan({ products: ["copilot-studio"], features: ["mc-create-agent", "mc-instructions", "mc-knowledge"], harness: "microsoft-copilot", departments: ["operations"] }).title;
  assert.equal(operations, "Energy & Resources: Build an Operations Workflow Assistant with Copilot Studio (Microsoft Copilot harness)");
  const operationsDeclarative = plan({ products: ["m365-copilot-agent-builder"], features: ["dca-agent-builder-first-agent", "dca-write-agent-instructions", "dca-agent-builder-knowledge", "dca-agent-builder-share-agent"], departments: ["operations"] }).title;
  assert.equal(operationsDeclarative, "Energy & Resources: Build an Operations Workflow Declarative Agent for Microsoft 365 Copilot");

  // A person's own title is never changed.
  const own = "Contoso field operations: a very long title that a person typed and that the portal must leave exactly as it was written, whatever its length";
  assert.equal(plan({ products: PRODUCTS, features, title: own }).title, own);
});

test("a guide's footer keeps the document's name and shortens the lab title, never the other way round", () => {
  const documentTitle = "Administrator setup guide";
  const long = "Energy & Resources: Build a Field Operations Assistant with Copilot Studio on the Microsoft Copilot harness";
  const footer = fitGuideFooter({ title: long, documentTitle }, 95);
  assert.ok(footer.length <= 95, `${footer.length} characters`);
  assert.ok(footer.endsWith(` \u00b7 ${documentTitle}`), footer);
  assert.match(footer, /^Energy & Resources: Build a Field Operations Assistant\u2026 \u00b7 /, "the title is cut at a word boundary, not after a word like 'with', and ends in an ellipsis");

  const short = fitGuideFooter({ title: "Contoso lab", documentTitle, extra: "Contoso Learning" }, 95);
  assert.equal(short, `Contoso lab \u00b7 ${documentTitle} \u00b7 Contoso Learning`, "a footer that fits is unchanged");

  // The brand's words go before the title is cut too far, and nothing is ever longer than the limit.
  const extra = "A long line of footer words the brand asked for";
  const crowded = fitGuideFooter({ title: long, documentTitle, extra }, 95);
  assert.ok(crowded.length <= 95);
  assert.ok(crowded.includes(documentTitle));
  assert.equal(fitGuideFooter({ title: "", documentTitle, extra: "" }, 95), documentTitle);
});
