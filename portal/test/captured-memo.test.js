/**
 * A lab build or export asks about the same few pictures many times. captured.js reads, validates and hashes a picture once and
 * keeps what it learned against the file's size and times (portal/lib/lab-builder/captured.js, "One read per picture"). These
 * tests count real file reads, and check that a changed picture is always looked at again.
 */

import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { capturedImage, forgetPictureMemo, resolveLabScreenshot } from "../lib/lab-builder/captured.js";
import { makePng } from "../../tools/screenshot-capture/test/fixtures/png.mjs";

const dirs = [];
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "captured-memo-"));
  dirs.push(dir);
  return dir;
}
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
afterEach(() => forgetPictureMemo());

/** Count the reads of one file while `body` runs. */
function countReads(file, body) {
  const original = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function patched(target, ...rest) {
    if (String(target) === file) reads += 1;
    return original.call(this, target, ...rest);
  };
  try {
    body();
  } finally {
    fs.readFileSync = original;
  }
  return reads;
}

const minutesAgo = (n) => new Date(Date.now() - n * 60_000);
function settle(file, when = minutesAgo(5)) {
  utimesSync(file, when, when);
}

test("a picture is read once however many times it is asked about", () => {
  const dir = tmp();
  const file = join(dir, "agent-overview.png");
  writeFileSync(file, makePng({ mode: "ui", seed: 1 }));
  settle(file);
  const reads = countReads(file, () => {
    for (let i = 0; i < 6; i += 1) assert.ok(capturedImage(dir, "agent-overview.png"), "the picture is found each time");
    assert.ok(resolveLabScreenshot(join(dir, "no-lab"), "agent-overview.png", { capturedDir: dir, harness: null }), "and through the lab lookup");
  });
  assert.equal(reads, 1);
});

test("a picture that is not a real screenshot is also judged once", () => {
  const dir = tmp();
  const file = join(dir, "stub.png");
  writeFileSync(file, Buffer.alloc(40_000, 7));
  settle(file);
  const reads = countReads(file, () => {
    for (let i = 0; i < 4; i += 1) assert.equal(capturedImage(dir, "stub.png"), null);
  });
  assert.equal(reads, 1);
});

test("a picture that changes is looked at again, even at the same size", () => {
  const dir = tmp();
  const file = join(dir, "agent-overview.png");
  const real = makePng({ mode: "ui", seed: 2 });
  writeFileSync(file, real);
  settle(file, minutesAgo(10));
  assert.ok(capturedImage(dir, "agent-overview.png"));

  writeFileSync(file, Buffer.alloc(real.length, 9));
  settle(file, minutesAgo(5));
  assert.equal(capturedImage(dir, "agent-overview.png"), null, "the same size with other bytes and a new time is read again");

  writeFileSync(file, real);
  settle(file, minutesAgo(2));
  const found = capturedImage(dir, "agent-overview.png");
  assert.ok(found, "and a good picture put back is found again");
  assert.equal(found.size, statSync(file).size);
});

test("a picture written just now, or dated in the future, is never kept", () => {
  const dir = tmp();
  const file = join(dir, "agent-overview.png");
  writeFileSync(file, makePng({ mode: "ui", seed: 3 }));
  settle(file, new Date(Date.now() + 60 * 60_000));
  const reads = countReads(file, () => {
    for (let i = 0; i < 3; i += 1) assert.ok(capturedImage(dir, "agent-overview.png"));
  });
  assert.equal(reads, 3, "two writes in one clock tick can share a size and times, so a very new file is always read");
});
