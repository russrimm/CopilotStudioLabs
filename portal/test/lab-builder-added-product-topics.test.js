/**
 * A product a person added from Microsoft Learn keeps every topic Learn gave it, all the way to Review and build.
 *
 * What went wrong: the card said "62 topics read from Microsoft Learn", but Tailor it said "No topics yet" at every level and
 * Topics listed nothing. recommend() only built a group for a concept that names a selected product, and no concept names a
 * product that a person added, so every discovered topic whose concept was a real one was dropped. A reviewed product lost the
 * topics whose concept does not name it the same way.
 *
 * Part one runs recommend() on its own. Part two runs the real server as a signed-in person who is not an administrator (the
 * platform's identity headers are faked, nothing contacts a tenant) with a product added from Learn and its saved topic list,
 * and starts it twice on the same folders to see that the product and its topics survive a restart. Only made-up names appear.
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { recommend } from "../lib/lab-builder/recommend.js";
import { getProducts, setCustomProducts } from "../lib/lab-builder/products.js";
import { consolidateTopics } from "../lib/lab-builder/topic-consolidate.js";
import { writeUserProducts } from "../lib/lab-builder/user-products.js";
import { addedProduct, addedProductList } from "./fixtures/added-product-list.js";
import { TENANT, principalHeaders } from "./fixtures/easy-auth.js";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

process.env.LAB_BUILDER_LINK_CHECK = "off";

const here = dirname(fileURLToPath(import.meta.url));
const LISTS = resolve(here, "..", "lib", "lab-builder");
const LEVELS = [100, 200, 300];

describe("recommend() lists every topic Learn gave a product", () => {
  after(() => setCustomProducts(undefined));

  test("a product added from Learn: each level lists its topics, and together they are all of them", () => {
    const product = addedProduct();
    setCustomProducts([product]);
    const list = addedProductList(product.id);
    const learn = { topics: list.topics, checks: [] };
    const total = consolidateTopics(list.topics).length;
    assert.ok(total >= 40, "the list is a realistic size");
    // The concept ids are the ones Learn discovery gave the pages: real concepts, none of which names this product.
    assert.ok(new Set(list.topics.map((t) => t.conceptId)).size > 5);

    let listed = 0;
    for (const level of LEVELS) {
      const rec = recommend({ products: [product.id], level }, learn);
      const own = rec.products[0];
      assert.equal(rec.filter.shown, own.atLevel, `Level ${level}: the groups list what the product says it has`);
      assert.ok(own.atLevel > 0 || level === 300, `Level ${level} is not empty`);
      assert.equal(rec.concepts.length > 0, own.atLevel > 0, "a level with topics has a group to hold them");
      listed += rec.filter.shown;
    }
    assert.equal(listed, total, "no topic is left out of every level");
  });

  test("a reviewed product: its Learn topics are listed too, and the level counts agree with what the product reports", () => {
    const learn = { topics: [], checks: [] };
    for (const name of readdirSync(LISTS).filter((file) => /^learn-topics(\.[a-z0-9-]+)?\.snapshot\.json$/.test(file))) {
      learn.topics.push(...JSON.parse(readFileSync(join(LISTS, name), "utf8")).topics);
    }
    for (const product of getProducts().filter((p) => !p.custom)) {
      for (const level of LEVELS) {
        const rec = recommend({ products: [product.id], level, ...(product.hasHarnesses ? { harness: "standard" } : {}) }, learn);
        assert.equal(rec.filter.shown, rec.products[0].atLevel, `${product.id} at Level ${level}`);
      }
    }
  });

  test("a topic whose level cannot be told is not counted at any level, and nothing else changes for it", () => {
    const product = addedProduct();
    setCustomProducts([product]);
    const list = addedProductList(product.id);
    const learn = { topics: list.topics.map((t, index) => (index === 0 ? { ...t, level: null, urls: ["https://learn.microsoft.com/contoso-agent-builder/zzz"], id: "learn-contoso-agent-builder-zzz", title: "Zzz" } : t)), checks: [] };
    const rec = recommend({ products: [product.id], level: 200 }, learn);
    assert.equal(rec.levelUnknown.topics.length, 1);
    assert.equal(rec.filter.shown, rec.products[0].atLevel);
  });
});

describe("a signed-in person who is not an administrator, with a product they added", () => {
  after(stopAll);

  function seed() {
    const root = mkdtempSync(join(tmpdir(), "added-product-topics-"));
    const lists = join(root, "lists");
    mkdirSync(lists, { recursive: true });
    const product = addedProduct();
    writeUserProducts(join(root, "user-products.json"), [product]);
    writeFileSync(join(lists, `topics-cache-${product.id}.json`), JSON.stringify(addedProductList(product.id)));
    const env = {
      HOST: "0.0.0.0",
      PORTAL_AUTH_DISABLED: "",
      PORTAL_AUTH_MODE: "container-apps",
      AZURE_TENANT_ID: TENANT,
      LAB_BUILDER_USER_PRODUCTS: join(root, "user-products.json"),
      LAB_BUILDER_USER_TOPICS: join(root, "user-topics.json"),
      LAB_BUILDER_TOPICS_CACHE: join(lists, "topics-cache.json"),
      LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR: lists,
      LAB_BUILDER_TOPICS_DISABLED: "true",
      LAB_BUILDER_VENDOR_DOCS: "off",
      LEARN_MCP_URL: "http://127.0.0.1:9/",
    };
    return { product, env, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  }

  /** Steps 1 to 4 as the page takes them: the product list, the level counts, the topics, and the preview. */
  async function walk(portal, product) {
    const headers = { ...principalHeaders({ roles: [] }), "content-type": "application/json" };
    const call = (path, method = "GET", body) => rawRequest(portal.base, path, { method, headers, body });
    const me = await call("/api/me");
    assert.equal(me.json.isAdmin, false, "the person is not an administrator");

    const features = await call("/api/lab-builder/features");
    assert.equal(features.status, 200);
    assert.ok(features.json.products.some((p) => p.id === product.id && p.custom), "Step 1 lists the product");
    const topics = await call("/api/lab-builder/topics");
    assert.equal(topics.status, 200);
    const count = topics.json.products[product.id].newTopics;
    assert.ok(count >= 40, "Step 1 says how many topics Learn gave it");

    const byLevel = {};
    let picked = [];
    for (const level of LEVELS) {
      const rec = await call("/api/lab-builder/recommend", "POST", { products: [product.id], level });
      assert.equal(rec.status, 200, `Level ${level}`);
      byLevel[level] = rec.json.filter.shown;
      assert.equal(rec.json.filter.shown, rec.json.products[0].atLevel);
      if (level === 200) picked = rec.json.concepts.flatMap((c) => c.topics).slice(0, 2).map((t) => t.id);
    }
    assert.ok(byLevel[200] > 0, "Step 2 and Step 3 have topics to show");
    assert.equal(byLevel[100] + byLevel[200] + byLevel[300], count, "the levels add up to the count Step 1 showed");

    const preview = await call("/api/lab-builder/preview", "POST", { products: [product.id], level: 200, features: picked, includeCore: false, useLearnMcp: false, useLlm: false });
    assert.equal(preview.status, 200, "Step 4 plans the lab");
    assert.deepEqual(preview.json.modules.filter((m) => m.role !== "prerequisite").map((m) => m.id).sort(), [...picked].sort());

    // The protections for Azure, Key Vault, and Power Platform stay closed to this person.
    for (const path of ["/api/provision/resources", "/api/keyvault/status", "/api/pp/status"]) {
      const closed = await call(path);
      assert.ok([403, 404].includes(closed.status), `${path} answers ${closed.status}`);
    }
    return { count, byLevel };
  }

  test("Steps 1 to 4 work, the counts agree, and the product and its topics are still there after a restart", async () => {
    const { product, env, cleanup } = seed();
    try {
      const first = await launchPortal(env);
      const before = await walk(first, product);
      await first.stop();
      const second = await launchPortal(env);
      assert.deepEqual(await walk(second, product), before, "the same product and counts after a restart");
    } finally {
      cleanup();
    }
  });
});
