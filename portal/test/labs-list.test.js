/**
 * The built-in lab list (portal/lib/labs.js). GET /api/labs ran a blocking pass over every file of 40 lab folders on every page load:
 * 1.3 s with nothing else answered, 7 s the first time. These tests check that the asynchronous scan returns exactly what the
 * synchronous one does, that it lets other work run while it reads, and how the short-lived cache behaves.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { discoverLabs, listLabs, refreshLabs } from "../lib/labs.js";

const REAL_LABS = resolve(fileURLToPath(new URL("../../labs", import.meta.url)));
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function tmpLabs() {
  const dir = mkdtempSync(join(tmpdir(), "labs-list-"));
  dirs.push(dir);
  return dir;
}

const indexMd = (title, difficulty = "Beginner") => `# ${title}\n\n| | |\n|---|---|\n| **DIFFICULTY** | ${difficulty} |\n| **TIME** | 30 minutes |\n| **TAGS** | one, two |\n\n## Overview\n\nA short overview of ${title}.\n\n---\n`;

function addLab(root, id, title) {
  mkdirSync(join(root, id, "assets"), { recursive: true });
  writeFileSync(join(root, id, "index.md"), indexMd(title));
  return join(root, id);
}

/** Run `body` with the cache switched off, so discoverLabs does the one blocking pass the old code did. */
function withoutCache(body) {
  const before = process.env.PORTAL_LABS_CACHE_MS;
  process.env.PORTAL_LABS_CACHE_MS = "0";
  try {
    return body();
  } finally {
    if (before === undefined) delete process.env.PORTAL_LABS_CACHE_MS;
    else process.env.PORTAL_LABS_CACHE_MS = before;
  }
}

test("the asynchronous scan returns exactly what the blocking scan returns, for the real labs", async () => {
  const blocking = withoutCache(() => discoverLabs({ dir: REAL_LABS }));
  assert.ok(blocking.length >= 30, "the real labs are there");
  assert.ok(blocking.some((lab) => lab.available && lab.images.length > 0 && lab.docs.length > 0 && lab.sizeBytes > 0));
  assert.deepEqual(await listLabs({ dir: REAL_LABS, maxAgeMs: 0 }), blocking);
});

test("and for odd folders: no index, nested notes, skipped folders, files, bad names, other file types", async () => {
  const root = tmpLabs();
  const full = addLab(root, "01-first", "First lab");
  mkdirSync(join(full, "notes", "deep"), { recursive: true });
  mkdirSync(join(full, "node_modules", "pkg"), { recursive: true });
  mkdirSync(join(full, ".hidden"), { recursive: true });
  mkdirSync(join(full, "dist"), { recursive: true });
  writeFileSync(join(full, "notes", "a.md"), "a".repeat(50));
  writeFileSync(join(full, "notes", "deep", "b.md"), "b".repeat(70));
  writeFileSync(join(full, "node_modules", "pkg", "c.md"), "never counted");
  writeFileSync(join(full, ".hidden", "d.md"), "never counted");
  writeFileSync(join(full, "dist", "e.md"), "never counted");
  writeFileSync(join(full, "assets", "shot.png"), Buffer.alloc(300));
  writeFileSync(join(full, "assets", "shot2.JPG"), Buffer.alloc(200));
  writeFileSync(join(full, "assets", "notes.txt"), "not an image");
  mkdirSync(join(root, "02-no-index"), { recursive: true });
  mkdirSync(join(root, "not a lab id"), { recursive: true });
  writeFileSync(join(root, "stray-file.md"), "# stray");
  addLab(root, "03-third", "Third lab");

  const blocking = withoutCache(() => discoverLabs({ dir: root }));
  assert.deepEqual(blocking.map((lab) => lab.id), ["01-first", "02-no-index", "03-third"]);
  assert.equal(blocking[1].available, false);
  assert.deepEqual(blocking[0].docs.sort(), ["index.md", "notes/a.md", "notes/deep/b.md"].map((p) => p.replaceAll("/", process.platform === "win32" ? "\\" : "/")).sort());
  assert.deepEqual(await listLabs({ dir: root, maxAgeMs: 0 }), blocking);
});

test("a folder that is not there is an empty list, not an error", async () => {
  const missing = join(tmpLabs(), "nowhere");
  assert.deepEqual(await listLabs({ dir: missing, maxAgeMs: 0 }), []);
  assert.deepEqual(withoutCache(() => discoverLabs({ dir: missing })), []);
});

test("while the labs are read, other work keeps running", async () => {
  let ticks = 0;
  let reading = true;
  (function tick() {
    if (!reading) return;
    ticks += 1;
    setImmediate(tick);
  })();
  await listLabs({ dir: REAL_LABS, maxAgeMs: 0 });
  reading = false;
  // The blocking scan gives other work no turn at all until it is done. This one gives it a turn between file reads.
  assert.ok(ticks >= 20, `only ${ticks} turns for other work`);
});

test("a recent list is reused, an older one is returned at once while a new scan runs, and callers share one scan", async () => {
  const root = tmpLabs();
  addLab(root, "01-first", "First lab");
  const first = await listLabs({ dir: root, maxAgeMs: 60_000 });
  assert.deepEqual(first.map((lab) => lab.id), ["01-first"]);

  addLab(root, "02-second", "Second lab");
  assert.equal(await listLabs({ dir: root, maxAgeMs: 60_000 }), first, "a recent list is the same list, with no folder read");
  assert.deepEqual(discoverLabs({ dir: root }).map((lab) => lab.id), ["01-first"], "the blocking way in uses it too");

  await new Promise((r) => setTimeout(r, 15));
  const stale = await listLabs({ dir: root, maxAgeMs: 5 });
  assert.equal(stale, first, "an older list is returned at once, not after a scan");
  const running = refreshLabs(root);
  assert.equal(refreshLabs(root), running, "a second caller joins the scan that is running");
  assert.deepEqual((await running).map((lab) => lab.id), ["01-first", "02-second"]);
  assert.deepEqual((await listLabs({ dir: root, maxAgeMs: 60_000 })).map((lab) => lab.id), ["01-first", "02-second"]);
});

test("PORTAL_LABS_CACHE_MS=0 sees a new lab at once, and a copy from discoverLabs can be changed freely", async () => {
  const root = tmpLabs();
  addLab(root, "01-first", "First lab");
  const warm = discoverLabs({ dir: root });
  warm[0].title = "changed by a caller";
  warm.push({ id: "x" });
  assert.equal(discoverLabs({ dir: root })[0].title, "First lab");
  assert.equal(discoverLabs({ dir: root }).length, 1);

  addLab(root, "02-second", "Second lab");
  assert.equal(withoutCache(() => discoverLabs({ dir: root })).length, 2);
  assert.equal((await listLabs({ dir: root, maxAgeMs: 0 })).length, 2);
});
