/**
 * The ZIP export stages its file in a temp folder, in a worker thread. When the build fails (the lab was deleted or replaced while
 * it was being built, which concurrent use makes ordinary), nothing may stay behind. The write stream opens its file asynchronously,
 * so removing the file before the stream has closed could run before the file even existed and leave an empty one for good.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createExportService } from "../lib/exports/export-service.js";

const roots = [];
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a ZIP build that fails leaves no staging file behind, however fast it fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "zip-staging-"));
  roots.push(root);
  const generatedRoot = join(root, "generated-labs");
  const tempDir = join(root, "tmp");
  const before = process.env.PORTAL_EXPORT_WORKERS;
  process.env.PORTAL_EXPORT_WORKERS = "1";
  const service = createExportService({ generatedRoot, tempDir });
  try {
    // Repeat: the failure used to win the race against the file being created only some of the time.
    for (let i = 0; i < 12; i += 1) {
      await assert.rejects(() => service.buildZip(`no-such-lab-${i}`, {}, { formats: ["all"] }));
    }
    await settle(400);
    const left = readdirSync(tempDir);
    assert.deepEqual(left, [], `staging files left behind: ${left.join(", ")}`);
  } finally {
    await service.close();
    if (before === undefined) delete process.env.PORTAL_EXPORT_WORKERS;
    else process.env.PORTAL_EXPORT_WORKERS = before;
  }
});
