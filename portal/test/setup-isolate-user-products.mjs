// Preloaded by `npm test` (node --import): every test process reads the data a person keeps on this computer (products they added,
// the topic lists refreshed from Microsoft Learn, topics they added) from its own empty files, so what is saved in the git-ignored
// portal/data can never change what the shipped-catalog and topic tests see, and tests that add products or topics cannot disturb
// one another. A test that sets one of these variables itself keeps its own value.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stamp = `lab-builder-test-${process.pid}`;
if (!process.env.LAB_BUILDER_USER_PRODUCTS) process.env.LAB_BUILDER_USER_PRODUCTS = join(tmpdir(), `${stamp}-user-products.json`);
if (!process.env.LAB_BUILDER_TOPICS_CACHE) process.env.LAB_BUILDER_TOPICS_CACHE = join(tmpdir(), `${stamp}-topics-cache.json`);
if (!process.env.LAB_BUILDER_USER_TOPICS) process.env.LAB_BUILDER_USER_TOPICS = join(tmpdir(), `${stamp}-user-topics.json`);
if (!process.env.LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR) {
  const dir = join(tmpdir(), `${stamp}-product-topic-caches`);
  mkdirSync(dir, { recursive: true });
  process.env.LAB_BUILDER_TOPICS_PRODUCT_CACHE_DIR = dir;
}
