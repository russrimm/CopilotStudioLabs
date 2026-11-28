/**
 * Walkthrough PDFs of the built-in labs: the library (lib/lab-pdf.js) and the real routes
 * (GET /api/labs/:id/pdf and /api/labs/:id/pdf/status) in a throwaway portal.
 *
 * Checked: a PDF is built once, kept, and built again only when the lab changes; a PDF made ahead of time is used only while it
 * is newer than the lab; busy, slow, rate-limited, and failed builds each answer with the right status and a plain sentence;
 * ids that try to leave the labs folder are refused; and no message a person can read holds a command, a folder, or a backtick.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  LAB_ID_INVALID,
  LAB_NOT_FOUND,
  PDF_BUSY,
  PDF_FAILED,
  PDF_NOT_AVAILABLE,
  PDF_TOO_SLOW,
  createLabPdfService,
  inspectLab,
  labSourceHash,
  loadCommittedRegistry,
  recordCommittedPdf,
  renderBuiltInLabPdf,
} from "../lib/lab-pdf.js";
import { makeTmp, runCleanups, startPortal } from "./fixtures/headless-portal.js";

const cleanups = [];
const tmp = makeTmp(cleanups);
after(() => runCleanups(cleanups));

const DEVELOPER_TEXT = /npm|npx|tools[\\/]|`|--lab|\bnode\b|\.mjs?\b|dist[\\/]/i;
const MESSAGES = { LAB_ID_INVALID, LAB_NOT_FOUND, PDF_BUSY, PDF_FAILED, PDF_NOT_AVAILABLE, PDF_TOO_SLOW };

function sampleLabs() {
  const base = tmp("lab-pdf-labs-");
  const labsRoot = join(base, "labs");
  // A lab-shaped file beside the labs folder: no id may reach it.
  writeFileSync(join(base, "index.md"), "# Outside the labs folder\n");
  for (const [id, body] of [
    ["lab-a", "# Lab A: Build an agent\n\n## Overview\n\nA short lab.\n\n> \u26A0\uFE0F **Important:** Read this first.\n\n1. Open Copilot Studio.\n2. Select **Create**.\n"],
    ["lab-b", "# Lab B\n\n## Steps\n\n- One\n- Two\n"],
    ["lab-empty", "   \n"],
  ]) {
    mkdirSync(join(labsRoot, id), { recursive: true });
    writeFileSync(join(labsRoot, id, "index.md"), body);
  }
  return labsRoot;
}

/** A service whose renderer is the real one, run in-process, with a log of every build. */
function makeService(overrides = {}) {
  const labsRoot = overrides.labsRoot || sampleLabs();
  const cacheDir = join(tmp("lab-pdf-cache-"), "cache");
  const builds = [];
  const service = createLabPdfService({
    labsRoot,
    cacheDir,
    render: async (name, args) => {
      assert.equal(name, "renderBuiltInLabPdf");
      builds.push(args[1]);
      return renderBuiltInLabPdf(...args);
    },
    ...overrides,
  });
  return { service, labsRoot, cacheDir, builds };
}

const bytesOf = (result) => (result.file ? readFileSync(result.file) : result.buffer);

test("a PDF is built on the first request, kept, and served from the cache after that", async () => {
  const { service, builds, cacheDir } = makeService();
  assert.deepEqual(service.status("lab-a"), { status: 200, available: true, ready: false, source: "on-demand", fileName: "Lab A Build an agent - Walkthrough.pdf" });

  const first = await service.get("lab-a");
  assert.equal(first.status, 200);
  assert.equal(first.source, "on-demand");
  const pdf = bytesOf(first);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.subarray(-12).toString(), /%%EOF/);
  assert.match(first.disposition, /^attachment; filename="Lab A Build an agent - Walkthrough\.pdf"; filename\*=UTF-8''Lab%20A%20Build%20an%20agent%20-%20Walkthrough\.pdf$/);

  const second = await service.get("lab-a");
  assert.equal(second.source, "cache");
  assert.deepEqual(builds, ["lab-a"], "built once");
  assert.equal(service.status("lab-a").ready, true);
  assert.equal(readdirSync(cacheDir).length, 1);
});

test("the PDF carries the lab's words, with callout emoji turned into labels", async () => {
  const labsRoot = sampleLabs();
  const built = renderBuiltInLabPdf(labsRoot, "lab-a");
  assert.equal(built.status, 200);
  assert.equal(built.title, "Lab A: Build an agent");
  // Text in the PDF is in compressed content streams, one string per word.
  const { inflateSync } = await import("node:zlib");
  const raw = built.buffer.toString("latin1");
  const streams = [...raw.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => {
    try {
      return inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      return "";
    }
  });
  const text = streams.join("\n");
  assert.match(text, /\(Important:\)/);
  assert.doesNotMatch(text, /\(Partial\)/, "the warning sign never becomes 'Partial'");
});

test("a lab that changes is built again, and its old file is removed", async () => {
  const { service, labsRoot, builds, cacheDir } = makeService();
  await service.get("lab-a");
  const before = inspectLab(labsRoot, "lab-a").fingerprint;
  writeFileSync(join(labsRoot, "lab-a", "index.md"), "# Lab A: Build an agent\n\n## Overview\n\nA changed lab.\n");
  assert.notEqual(inspectLab(labsRoot, "lab-a").fingerprint, before);
  assert.equal(service.status("lab-a").ready, false, "the old file no longer counts");
  const again = await service.get("lab-a");
  assert.equal(again.source, "on-demand");
  assert.deepEqual(builds, ["lab-a", "lab-a"]);
  assert.equal(readdirSync(cacheDir).filter((name) => name.startsWith("lab-a-")).length, 1, "one file per lab");
});

test("a changed picture changes the fingerprint", () => {
  const labsRoot = sampleLabs();
  mkdirSync(join(labsRoot, "lab-b", "assets"));
  writeFileSync(join(labsRoot, "lab-b", "assets", "step.png"), Buffer.alloc(10, 1));
  const before = inspectLab(labsRoot, "lab-b").fingerprint;
  writeFileSync(join(labsRoot, "lab-b", "assets", "step.png"), Buffer.alloc(20, 1));
  assert.notEqual(inspectLab(labsRoot, "lab-b").fingerprint, before);
});

test("many requests for one lab at once cause one build", async () => {
  const { service, builds } = makeService();
  const results = await Promise.all([1, 2, 3, 4].map(() => service.get("lab-b")));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  assert.deepEqual(builds, ["lab-b"]);
});

test("a PDF made ahead of time is served while it is newer than the lab, and ignored once the lab is newer", async () => {
  const pdfRoot = tmp("lab-pdf-ahead-");
  const { service, labsRoot, builds } = makeService({ pdfRoot });
  const made = join(pdfRoot, "lab-b-walkthrough.pdf");
  writeFileSync(made, "%PDF-1.4\nmade ahead\n");
  const index = join(labsRoot, "lab-b", "index.md");
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  const hourLater = new Date(Date.now() + 3600 * 1000);

  utimesSync(index, hourAgo, hourAgo);
  utimesSync(made, hourLater, hourLater);
  assert.equal(service.status("lab-b").source, "made-ahead");
  const fresh = await service.get("lab-b");
  assert.equal(fresh.source, "made-ahead");
  assert.equal(readFileSync(fresh.file, "utf8"), "%PDF-1.4\nmade ahead\n");
  assert.deepEqual(builds, []);

  utimesSync(index, hourLater, hourLater);
  utimesSync(made, hourAgo, hourAgo);
  const stale = await service.get("lab-b");
  assert.equal(stale.source, "on-demand", "a stale PDF is never served");
  assert.deepEqual(builds, ["lab-b"]);
});

test("with building turned off, a lab with no PDF is reported as not available, in one plain sentence", async () => {
  const { service, builds } = makeService({ generate: false });
  const status = service.status("lab-a");
  assert.equal(status.available, false);
  assert.equal(status.message, PDF_NOT_AVAILABLE);
  const got = await service.get("lab-a");
  assert.deepEqual([got.status, got.error], [404, PDF_NOT_AVAILABLE]);
  assert.deepEqual(builds, []);
});

test("a lab with no text has no PDF", async () => {
  const { service } = makeService();
  assert.equal(service.status("lab-empty").available, false);
  assert.deepEqual((({ status, error }) => ({ status, error }))(await service.get("lab-empty")), { status: 404, error: PDF_NOT_AVAILABLE });
});

test("ids that are not labs, or try to leave the labs folder, are refused", async () => {
  const { service, labsRoot } = makeService();
  for (const id of ["..", "../", "../x", "a/b", "a\\b", "a.b", "%2e%2e", "", " ", "lab-a/../lab-b", "lab-a\u0000", null, undefined, 7]) {
    const status = service.status(id);
    assert.equal(status.status, 400, `status of ${JSON.stringify(id)}`);
    assert.equal(status.error, LAB_ID_INVALID);
    assert.deepEqual((({ status: s, error }) => ({ s, error }))(await service.get(id)), { s: 400, error: LAB_ID_INVALID }, `get of ${JSON.stringify(id)}`);
  }
  assert.equal(inspectLab(labsRoot, ".."), null);
  assert.deepEqual((({ status, error }) => ({ status, error }))(service.status("no-such-lab")), { status: 404, error: LAB_NOT_FOUND });
});

test("a refused build (rate limit) answers with its own status, and a PDF that is ready never asks", async () => {
  const asked = [];
  const { service } = makeService();
  const refuse = () => (asked.push(1), { status: 429, error: "Too many PDFs were requested in a short time. Try again in 40 seconds.", retryAfterSec: 40 });
  assert.deepEqual(await service.get("lab-a", { allowBuild: refuse }), { status: 429, error: "Too many PDFs were requested in a short time. Try again in 40 seconds.", retryAfterSec: 40 });
  await service.get("lab-a");
  const served = await service.get("lab-a", { allowBuild: refuse });
  assert.equal(served.status, 200);
  assert.equal(asked.length, 1, "served from the cache without asking again");
});

test("a busy or slow build answers 503 with a time to wait, and a failed build 500; none is a command", async () => {
  const cases = [
    [{ status: 503, code: "queue-full", message: "Many exports are running right now. Try again in a minute." }, 503, PDF_BUSY, 30],
    [{ status: 504, code: "timeout", message: "That export took too long and was stopped. Try again, or export a smaller selection." }, 503, PDF_TOO_SLOW, 30],
    [{ status: 410, code: "lab-changed", message: "x" }, 503, PDF_BUSY, 5],
    [{ status: 500, code: "task-error", message: "Unexpected token at C:\\app\\portal\\lib\\x.js:12" }, 500, PDF_FAILED, undefined],
  ];
  for (const [failure, status, error, retryAfterSec] of cases) {
    const { service } = makeService({ render: async () => Promise.reject(Object.assign(new Error(failure.message), failure)) });
    const got = await service.get("lab-a");
    assert.deepEqual([got.status, got.error, got.retryAfterSec], [status, error, retryAfterSec], failure.code);
    assert.doesNotMatch(got.error, DEVELOPER_TEXT);
  }
});

test("a lab whose PDF cannot be built is reported as not available for a while, then tried again", async () => {
  let clock = 1_000_000;
  let fail = true;
  const { service } = makeService({
    now: () => clock,
    render: async (name, args) => (fail ? Promise.reject(Object.assign(new Error("boom"), { status: 500, code: "task-error" })) : renderBuiltInLabPdf(...args)),
  });
  assert.equal((await service.get("lab-a")).status, 500);
  assert.equal(service.status("lab-a").available, false, "the button is not offered for a lab that just failed");
  assert.equal((await service.get("lab-a")).status, 404);
  assert.equal(service.status("lab-b").available, true, "other labs are not affected");

  fail = false;
  clock += 6 * 60 * 1000;
  assert.equal(service.status("lab-a").available, true);
  assert.equal((await service.get("lab-a")).status, 200);
});

test("when the cache folder cannot be written, the PDF is still sent from memory", async () => {
  const blocker = join(tmp("lab-pdf-blocker-"), "file-not-folder");
  writeFileSync(blocker, "x");
  const { service } = makeService({ cacheDir: join(blocker, "cache") });
  const got = await service.get("lab-a");
  assert.equal(got.status, 200);
  assert.ok(Buffer.isBuffer(got.buffer) && got.buffer.subarray(0, 5).toString() === "%PDF-");
});

test("every message a person can read is plain: no command, folder, or backtick", () => {
  for (const [name, text] of Object.entries(MESSAGES)) {
    assert.doesNotMatch(text, DEVELOPER_TEXT, name);
    assert.match(text, /^[A-Z]/, name);
  }
  assert.equal(PDF_NOT_AVAILABLE, "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser.");
});

// ── Designed PDFs committed in a lab's folder ────────────────────────────────────────────────────────────────────────

const GUIDE = Buffer.from("%PDF-1.4\n% a designed guide with screenshots\n%%EOF\n");

/** Lab B with a designed guide beside it, recorded (or not) against the lab's current text. */
function labWithGuide({ record = true, fileName = "Lab B Guide.pdf" } = {}) {
  const labsRoot = sampleLabs();
  writeFileSync(join(labsRoot, "lab-b", fileName), GUIDE);
  const registryFile = join(tmp("lab-pdf-registry-"), "lab-pdfs.json");
  if (record) recordCommittedPdf({ labsRoot, registryFile, labId: "lab-b", file: fileName });
  return { labsRoot, registryFile, committed: loadCommittedRegistry(registryFile) };
}

test("a designed PDF recorded against the lab's current text is served as it is, under its own name, ahead of any build", async () => {
  const { labsRoot, committed } = labWithGuide();
  const pdfRoot = tmp("lab-pdf-committed-ahead-");
  writeFileSync(join(pdfRoot, "lab-b-walkthrough.pdf"), "%PDF-1.4\nmade ahead\n");
  const later = new Date(Date.now() + 3600 * 1000);
  utimesSync(join(pdfRoot, "lab-b-walkthrough.pdf"), later, later);
  const { service, builds } = makeService({ labsRoot, committed, pdfRoot });

  assert.deepEqual(service.status("lab-b"), { status: 200, available: true, ready: true, source: "committed", fileName: "Lab B Guide.pdf" });
  const got = await service.get("lab-b");
  assert.equal(got.source, "committed");
  assert.deepEqual(readFileSync(got.file), GUIDE);
  assert.equal(got.fileName, "Lab B Guide.pdf");
  assert.equal(got.disposition, `attachment; filename="Lab B Guide.pdf"; filename*=UTF-8''Lab%20B%20Guide.pdf`);
  assert.deepEqual(builds, [], "nothing is built");
  assert.deepEqual(service.committedReport(), [{ labId: "lab-b", file: "Lab B Guide.pdf", state: "current" }]);
  assert.equal(service.status("lab-a").source, "on-demand", "a lab with no recorded guide is built as before");
});

test("a lab that changed after its designed PDF was recorded is served the generated PDF, until it is recorded again", async () => {
  const { labsRoot, registryFile, committed } = labWithGuide();
  const { service, builds } = makeService({ labsRoot, committed });
  writeFileSync(join(labsRoot, "lab-b", "index.md"), "# Lab B\n\n## Steps\n\n- One\n- Two\n- Three, added after the guide was made\n");

  assert.equal(service.status("lab-b").source, "on-demand");
  assert.deepEqual(service.committedReport(), [{ labId: "lab-b", file: "Lab B Guide.pdf", state: "stale" }]);
  const got = await service.get("lab-b");
  assert.equal(got.source, "on-demand");
  assert.deepEqual(builds, ["lab-b"]);

  recordCommittedPdf({ labsRoot, registryFile, labId: "lab-b", file: "Lab B Guide.pdf" });
  const again = makeService({ labsRoot, committed: loadCommittedRegistry(registryFile) });
  assert.equal(again.service.status("lab-b").source, "committed");
});

test("the recorded hash ignores line endings, so a Windows checkout and the image agree", () => {
  assert.equal(labSourceHash("# Lab\r\n\r\nText\r\n"), labSourceHash("# Lab\n\nText\n"));
  assert.equal(labSourceHash("\uFEFF# Lab\n"), labSourceHash("# Lab\n"));
  assert.notEqual(labSourceHash("# Lab\n"), labSourceHash("# Lab 2\n"));
});

test("a registry entry that points anywhere but a PDF in the lab's own folder is ignored", () => {
  const labsRoot = sampleLabs();
  writeFileSync(join(labsRoot, "lab-b", "notes.txt"), "x");
  writeFileSync(join(labsRoot, "..", "outside.pdf"), GUIDE);
  const hash = inspectLab(labsRoot, "lab-b").sourceHash;
  for (const file of ["../outside.pdf", "..\\outside.pdf", "sub/a.pdf", "/etc/a.pdf", "C:\\a.pdf", "notes.txt", "missing.pdf", "", null, 7]) {
    const { service } = makeService({ labsRoot, committed: { "lab-b": { file, sourceSha256: hash } } });
    assert.equal(service.status("lab-b").source, "on-demand", JSON.stringify(file));
    assert.equal(service.committedReport()[0].state, "missing", JSON.stringify(file));
  }
  const { service } = makeService({ labsRoot, committed: { "lab-b": { file: "../outside.pdf", sourceSha256: hash }, "no-such-lab": { file: "a.pdf", sourceSha256: hash } } });
  assert.deepEqual(service.committedReport().map((r) => r.state), ["missing", "missing"]);
});

test("recording a designed PDF writes a sorted, reviewable entry, refuses what is not a PDF in the lab, and can remove it", () => {
  const labsRoot = sampleLabs();
  writeFileSync(join(labsRoot, "lab-a", "guide.pdf"), GUIDE);
  writeFileSync(join(labsRoot, "lab-b", "guide.pdf"), GUIDE);
  writeFileSync(join(labsRoot, "lab-b", "guide.docx"), "x");
  const registryFile = join(tmp("lab-pdf-record-"), "lab-pdfs.json");

  assert.deepEqual(loadCommittedRegistry(join(tmp("lab-pdf-none-"), "missing.json")), {});
  writeFileSync(registryFile, "{ not json");
  assert.deepEqual(loadCommittedRegistry(registryFile), {}, "a damaged file means none, not a crash");

  recordCommittedPdf({ labsRoot, registryFile, labId: "lab-b", file: "guide.pdf" });
  recordCommittedPdf({ labsRoot, registryFile, labId: "lab-a", file: "guide.pdf" });
  const saved = JSON.parse(readFileSync(registryFile, "utf8"));
  assert.deepEqual(Object.keys(saved.labs), ["lab-a", "lab-b"]);
  assert.equal(saved.labs["lab-b"].sourceSha256, labSourceHash(readFileSync(join(labsRoot, "lab-b", "index.md"), "utf8")));
  assert.match(saved.$comment, /sourceSha256 matches the lab's current index\.md/);
  assert.match(readFileSync(registryFile, "utf8"), /\n$/);

  for (const [labId, file] of [["lab-b", "guide.docx"], ["lab-b", "../lab-a/guide.pdf"], ["lab-b", "nope.pdf"], ["lab-empty", "guide.pdf"], ["no-such-lab", "guide.pdf"], ["../x", "guide.pdf"]]) {
    assert.throws(() => recordCommittedPdf({ labsRoot, registryFile, labId, file }), Error, `${labId} ${file}`);
  }
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(registryFile, "utf8")).labs), ["lab-a", "lab-b"], "a refused record changes nothing");

  recordCommittedPdf({ labsRoot, registryFile, labId: "lab-a", remove: true });
  assert.deepEqual(Object.keys(loadCommittedRegistry(registryFile)), ["lab-b"]);
});

test("the shipped registry is well formed", () => {
  const raw = JSON.parse(readFileSync(join(import.meta.dirname, "..", "lib", "lab-pdfs.json"), "utf8"));
  assert.equal(typeof raw.labs, "object");
  for (const [labId, entry] of Object.entries(raw.labs)) {
    assert.match(labId, /^[a-z0-9-]+$/i);
    assert.match(entry.file, /\.pdf$/i);
    assert.match(entry.sourceSha256, /^[0-9a-f]{64}$/);
  }
});

test("the record tool lists, refuses, and explains without changing anything it should not", () => {
  const tool = join(import.meta.dirname, "..", "..", "tools", "lab-pdf", "record-committed.mjs");
  const before = readFileSync(join(import.meta.dirname, "..", "lib", "lab-pdfs.json"), "utf8");
  const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });

  const listed = run("--list");
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /^(No designed PDF is recorded\.|[\w-]+: .+ \((?:current|stale|missing)\))/m);
  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^Usage: node record-committed\.mjs /);
  const unknown = run("no-such-lab", "guide.pdf");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /There is no lab named "no-such-lab"\./);
  const notPdf = run("01-intro-workshop", "index.md");
  assert.equal(notPdf.status, 1);
  assert.match(notPdf.stderr, /is not a PDF in the folder of lab/);
  assert.equal(readFileSync(join(import.meta.dirname, "..", "lib", "lab-pdfs.json"), "utf8"), before, "the registry is untouched");
});

// ── The real routes ────────────────────────────────────────────────────────────────────────────────────────────────

async function startWith(env) {
  const storageRoot = join(tmp("lab-pdf-portal-"), "storage");
  return startPortal({ storageRoot, tmp, cleanups, env });
}

test("route: a designed PDF recorded for the lab's current text is served with its own name; a stale or unrecorded one is not", async () => {
  const labs = join(import.meta.dirname, "..", "..", "labs");
  const guide = join(labs, "01-intro-workshop", "Copilot-Studio-Intro-Lab-Workshop.pdf");
  const guide06 = join(labs, "06-energy-weather-agent", "Lab-04-Energy-Operations-Weather-Agent.pdf");
  const registryFile = join(tmp("lab-pdf-route-registry-"), "lab-pdfs.json");
  writeFileSync(
    registryFile,
    JSON.stringify({
      labs: {
        "01-intro-workshop": { file: "Copilot-Studio-Intro-Lab-Workshop.pdf", sourceSha256: labSourceHash(readFileSync(join(labs, "01-intro-workshop", "index.md"), "utf8")) },
        "06-energy-weather-agent": { file: "Lab-04-Energy-Operations-Weather-Agent.pdf", sourceSha256: "0".repeat(64) },
      },
    }),
  );
  assert.ok(existsSync(guide) && existsSync(guide06), "the committed guides are in the labs folder, which the image copies whole");
  const { base } = await startWith({ PORTAL_LAB_PDF_REGISTRY: registryFile, PORTAL_LAB_PDF_DIR: tmp("lab-pdf-route-reg-none-"), PORTAL_LAB_PDF_CACHE_DIR: tmp("lab-pdf-route-reg-cache-") });

  const status = await (await fetch(`${base}/api/labs/01-intro-workshop/pdf/status`)).json();
  assert.deepEqual([status.available, status.ready, status.source, status.fileName], [true, true, "committed", "Copilot-Studio-Intro-Lab-Workshop.pdf"]);
  const res = await fetch(`${base}/api/labs/01-intro-workshop/pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="Copilot-Studio-Intro-Lab-Workshop\.pdf"/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.length, readFileSync(guide).length);
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");

  const stale = await (await fetch(`${base}/api/labs/06-energy-weather-agent/pdf/status`)).json();
  assert.deepEqual([stale.available, stale.source], [true, "on-demand"], "recorded for an older text: the generated PDF is offered instead");
  const other = await (await fetch(`${base}/api/labs/03-prompt-assistant/pdf/status`)).json();
  assert.equal(other.source, "on-demand");
});

test("route: a PDF made ahead of time is served with the right headers; a lab without one gets a plain 404", async () => {
  const pdfRoot = tmp("lab-pdf-route-ahead-");
  const bytes = Buffer.from("%PDF-1.4\n% a PDF made ahead of time\n%%EOF\n");
  const file = join(pdfRoot, "01-intro-workshop-walkthrough.pdf");
  writeFileSync(file, bytes);
  const later = new Date(Date.now() + 3600 * 1000);
  utimesSync(file, later, later);
  const { base } = await startWith({ PORTAL_LAB_PDF_DIR: pdfRoot, PORTAL_LAB_PDF_BUILD: "off", PORTAL_LAB_PDF_CACHE_DIR: join(tmp("lab-pdf-route-cache-"), ".hidden-cache") });

  const status = await (await fetch(`${base}/api/labs/01-intro-workshop/pdf/status`)).json();
  assert.deepEqual([status.available, status.ready, status.source], [true, true, "made-ahead"]);
  assert.match(status.fileName, /^Lab 01 Copilot Studio Introductory Workshop - Walkthrough\.pdf$/);

  const res = await fetch(`${base}/api/labs/01-intro-workshop/pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="Lab 01 Copilot Studio Introductory Workshop - Walkthrough\.pdf"; filename\*=UTF-8''/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);

  const other = "02-conversational-design-fundamentals";
  const none = await (await fetch(`${base}/api/labs/${other}/pdf/status`)).json();
  assert.deepEqual([none.available, none.ready, none.message], [false, false, PDF_NOT_AVAILABLE]);
  const missing = await fetch(`${base}/api/labs/${other}/pdf`);
  assert.equal(missing.status, 404);
  const body = await missing.text();
  assert.deepEqual(JSON.parse(body), { error: PDF_NOT_AVAILABLE });
  assert.doesNotMatch(body, DEVELOPER_TEXT);
  assert.equal(missing.headers.get("content-type")?.startsWith("application/json"), true);
});

test("route: ids that are not labs are refused with plain sentences", async () => {
  const { base } = await startWith({ PORTAL_LAB_PDF_DIR: tmp("lab-pdf-route-empty-"), PORTAL_LAB_PDF_BUILD: "off" });
  const cases = [
    ["no-such-lab", 404, LAB_NOT_FOUND],
    ["..%2f..%2fpackage", 400, LAB_ID_INVALID],
    ["..%5c..%5cpackage", 400, LAB_ID_INVALID],
    ["a.b", 400, LAB_ID_INVALID],
    ["a%00b", 400, LAB_ID_INVALID],
  ];
  for (const [id, status, error] of cases) {
    for (const suffix of ["pdf", "pdf/status"]) {
      const res = await fetch(`${base}/api/labs/${id}/${suffix}`);
      assert.equal(res.status, status, `${id}/${suffix}`);
      assert.deepEqual(await res.json(), { error }, `${id}/${suffix}`);
    }
  }
});

test("route: a PDF is built in the export worker, kept, and a visitor over the limit gets 429 with Retry-After", async () => {
  const cacheDir = join(tmp("lab-pdf-route-built-"), ".pdf-cache");
  const { base } = await startWith({ PORTAL_LAB_PDF_DIR: tmp("lab-pdf-route-none-"), PORTAL_LAB_PDF_CACHE_DIR: cacheDir, PORTAL_LAB_PDF_RATE_MAX: "1" });

  const before = await (await fetch(`${base}/api/labs/03-prompt-assistant/pdf/status`)).json();
  assert.deepEqual([before.available, before.ready, before.source], [true, false, "on-demand"]);

  const built = await fetch(`${base}/api/labs/03-prompt-assistant/pdf`);
  assert.equal(built.status, 200);
  assert.equal(built.headers.get("content-type"), "application/pdf");
  const pdf = Buffer.from(await built.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 2000);
  assert.equal(String(pdf.length), built.headers.get("content-length"));
  assert.equal(readdirSync(cacheDir).length, 1, "the build is kept, even in a folder whose name starts with a dot");

  const after = await (await fetch(`${base}/api/labs/03-prompt-assistant/pdf/status`)).json();
  assert.deepEqual([after.available, after.ready, after.source], [true, true, "cache"]);
  const again = await fetch(`${base}/api/labs/03-prompt-assistant/pdf`);
  assert.equal(again.status, 200, "a PDF that is ready does not count against the limit");
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), pdf);

  const limited = await fetch(`${base}/api/labs/08-agent-evaluations-ga/pdf`);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  const body = await limited.json();
  assert.match(body.error, /^Too many PDFs were requested in a short time\. Try again in \d+ seconds\.$/);
  assert.doesNotMatch(body.error, DEVELOPER_TEXT);
  assert.equal(existsSync(join(cacheDir)), true);
});

test("every built-in lab's walkthrough PDF can be built", () => {
  const labsRoot = join(import.meta.dirname, "..", "..", "labs");
  for (const id of readdirSync(labsRoot)) {
    if (!existsSync(join(labsRoot, id, "index.md"))) continue;
    const built = renderBuiltInLabPdf(labsRoot, id);
    assert.equal(built.status, 200, id);
    assert.equal(built.buffer.subarray(0, 5).toString(), "%PDF-", id);
    assert.ok(built.buffer.length > 3000, id);
  }
});