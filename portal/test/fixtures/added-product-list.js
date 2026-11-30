/**
 * A product a person added from Microsoft Learn, and the topic list Learn discovery saved for it, for the tests that need one
 * without a network. The topics are the shipped Agent Builder list (real titles, levels, and concept ids) moved to pages under the
 * product's own made-up address, because the add route refuses an address that a reviewed product's documentation covers.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeLearnUrl, topicId } from "../../lib/lab-builder/topic-sanitize.js";
import { listHash } from "../../lib/lab-builder/topic-snapshot.js";
import { buildUserProduct } from "../../lib/lab-builder/user-products.js";

const LISTS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "lib", "lab-builder");

export const addedProduct = () => buildUserProduct({ name: "Contoso Agent Builder", root: "https://learn.microsoft.com/contoso-agent-builder" });

/** The saved topic list for `productId`, in the shape of its topics-cache-<id>.json. */
export function addedProductList(productId) {
  const shipped = JSON.parse(readFileSync(join(LISTS, "learn-topics.m365-copilot-agent-builder.snapshot.json"), "utf8"));
  const topics = shipped.topics.map((topic, index) => {
    const url = normalizeLearnUrl(`https://learn.microsoft.com/contoso-agent-builder/${index}-${topic.id.replace(/^learn-/, "")}`.slice(0, 120));
    const { subtopics, ...rest } = topic;
    return { ...rest, id: topicId(url), urls: [url], product: productId, status: "new", featureIds: [] };
  });
  const list = { ...shipped, product: productId, topics, catalog: [], pageHashes: {}, generatedAt: new Date().toISOString() };
  list.listHash = listHash(list);
  return list;
}
