/**
 * The JSON body parser that every route without its own parser uses runs before the sign-in check, so its limit is how much an
 * anonymous caller can make the server read. It used to be 10 MB; it is the 64 KB the lab builder routes already use.
 */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { launchPortal, rawRequest, stopAll } from "./fixtures/portal-process.js";

after(stopAll);

const post = (portal, path, bytes) => {
  // A JSON object of exactly `bytes` bytes.
  const head = '{"industry":"","pad":"';
  const tail = '"}';
  const body = head + "x".repeat(Math.max(0, bytes - head.length - tail.length)) + tail;
  assert.equal(Buffer.byteLength(body), bytes);
  return rawRequest(portal.base, path, { method: "POST", headers: { "content-type": "application/json" }, body });
};

describe("the default JSON body limit", () => {
  test("a plain /api route refuses a body over 64 KB with the usual JSON answer, and still reads one under it", async () => {
    const portal = await launchPortal();
    const over = await post(portal, "/api/scenarios/configure", 64 * 1024 + 1);
    assert.equal(over.status, 413);
    assert.deepEqual(over.json, { error: "Request body is too large." });

    const big = await post(portal, "/api/scenarios/configure", 3 * 1024 * 1024);
    assert.equal(big.status, 413, "a 3 MB body is refused too");

    const under = await post(portal, "/api/scenarios/configure", 60 * 1024);
    assert.equal(under.status, 400, "the route read the body and said what is missing");
    assert.deepEqual(under.json, { error: "industry is required" });

    const exact = await post(portal, "/api/scenarios/configure", 64 * 1024);
    assert.equal(exact.status, 400, "a body of exactly 64 KB is read");
  });

  test("the routes that need more keep their own, larger parser", async () => {
    const portal = await launchPortal();
    const drafts = await post(portal, "/api/lab-builder/drafts", 100 * 1024);
    assert.notEqual(drafts.json?.error, "Request body is too large.", `the drafts route took ${drafts.status}: ${drafts.body.slice(0, 120)}`);
    const builder = await post(portal, "/api/lab-builder/recommend", 64 * 1024 + 1);
    assert.equal(builder.status, 413, "the other lab builder routes keep their 64 KB");
  });
});
