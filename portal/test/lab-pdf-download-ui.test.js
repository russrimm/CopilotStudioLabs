/**
 * Lab Preview "Download walkthrough PDF" button (public/lab-pdf-download.js), run in node:vm against the fake DOM with a
 * fake fetch: the button shows only when the server says a PDF is ready or can be made, a lab without one gets one plain
 * sentence next to "Print / Save PDF", and no state ever shows a command, a folder, or a status code.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { createFakeDom } from "./fixtures/fake-dom.js";

const SOURCE = readFileSync(new URL("../public/lab-pdf-download.js", import.meta.url), "utf8");
const DEVELOPER_TEXT = /npm|tools[\\/]|`|--lab|\bnode\b|\.js\b|\b(?:4\d\d|5\d\d)\b/i;

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] ?? headers[name.toLowerCase()] ?? null },
    json: async () => {
      if (body === undefined) throw new Error("not JSON");
      return body;
    },
    blob: async () => ({ size: 3, type: "application/pdf" }),
  };
}

function makeHarness(routes) {
  const dom = createFakeDom();
  const { document } = dom;
  const toolbar = document.createElement("div");
  const print = document.createElement("button");
  print.setAttribute("id", "preview-print-button");
  const button = document.createElement("button");
  button.setAttribute("id", "pdf-download-button");
  button.style.display = "none";
  const status = document.createElement("span");
  status.setAttribute("id", "pdf-download-status");
  for (const el of [print, button, status]) toolbar.appendChild(el);
  document.body.appendChild(toolbar);

  const requests = [];
  const downloads = [];
  const context = {
    document,
    console,
    encodeURIComponent,
    Boolean,
    selectedLabId: null,
    URL: { createObjectURL: () => "blob:fake", revokeObjectURL() {} },
    fetch: async (url) => {
      requests.push(url);
      const route = routes[url];
      if (!route) throw new TypeError("Failed to fetch");
      return typeof route === "function" ? route() : route;
    },
  };
  // Clicking the download link records the file name the page chose.
  const realCreate = document.createElement;
  document.createElement = (tag) => {
    const el = realCreate(tag);
    if (tag === "a") el.click = () => downloads.push(el.download);
    return el;
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);
  const flush = async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return { context, button, status, requests, downloads, flush, run: (code) => vm.runInContext(code, context) };
}

const readyStatus = jsonResponse(200, { available: true, ready: false, source: "on-demand", fileName: "Lab 01 - Walkthrough.pdf" });

test("a lab with a PDF shows the button and no sentence", async () => {
  const h = makeHarness({ "/api/labs/01-intro/pdf/status": readyStatus });
  h.context.selectedLabId = "01-intro";
  await h.run("refreshLabPdfAvailability")("01-intro");
  assert.equal(h.button.style.display, "inline-flex");
  assert.equal(h.status.textContent, "");
});

test("the button stays hidden while the server is still answering", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const h = makeHarness({ "/api/labs/01-intro/pdf/status": () => gate });
  h.button.style.display = "inline-flex";
  h.context.selectedLabId = "01-intro";
  const pending = h.run("refreshLabPdfAvailability")("01-intro");
  assert.equal(h.button.style.display, "none", "hidden at once, so an old lab's button never lingers");
  release(readyStatus);
  await pending;
  assert.equal(h.button.style.display, "inline-flex");
});

test("a lab without a PDF hides the button and shows one plain sentence that points to Print / Save PDF", async () => {
  const h = makeHarness({
    "/api/labs/02-design/pdf/status": jsonResponse(200, { available: false, ready: false, message: "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser." }),
  });
  h.context.selectedLabId = "02-design";
  await h.run("refreshLabPdfAvailability")("02-design");
  assert.equal(h.button.style.display, "none");
  assert.equal(h.status.textContent, "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser.");
  assert.doesNotMatch(h.status.textContent, DEVELOPER_TEXT);
});

test("when the check itself fails, the button is hidden and the sentence is still plain", async () => {
  for (const route of [jsonResponse(500, { error: "x" }), jsonResponse(401, undefined), undefined]) {
    const h = makeHarness(route ? { "/api/labs/03/pdf/status": route } : {});
    h.context.selectedLabId = "03";
    await h.run("refreshLabPdfAvailability")("03");
    assert.equal(h.button.style.display, "none");
    assert.match(h.status.textContent, /^A ready-made PDF is not available right now\. Use Print \/ Save PDF/);
    assert.doesNotMatch(h.status.textContent, DEVELOPER_TEXT);
  }
});

test("a slow answer for the lab you left does not change what the new lab shows", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const h = makeHarness({
    "/api/labs/01-intro/pdf/status": () => gate,
    "/api/labs/02-design/pdf/status": jsonResponse(200, { available: false, ready: false }),
  });
  h.context.selectedLabId = "01-intro";
  const first = h.run("refreshLabPdfAvailability")("01-intro");
  h.context.selectedLabId = "02-design";
  await h.run("refreshLabPdfAvailability")("02-design");
  assert.equal(h.button.style.display, "none");
  release(readyStatus);
  await first;
  assert.equal(h.button.style.display, "none", "the late answer for lab 01 is ignored");
  assert.match(h.status.textContent, /Print \/ Save PDF/);
});

test("the download saves the file under the name the server suggests", async () => {
  const h = makeHarness({
    "/api/labs/01-intro/pdf": jsonResponse(200, undefined, {
      "Content-Disposition": `attachment; filename="Lab 01 Intro - Walkthrough.pdf"; filename*=UTF-8''Lab%2001%20Intro%20-%20Walkthrough.pdf`,
    }),
  });
  h.context.selectedLabId = "01-intro";
  await h.run("downloadCurrentPdf")();
  assert.deepEqual(h.downloads, ["Lab 01 Intro - Walkthrough.pdf"]);
  assert.equal(h.status.textContent, "PDF download started.");
  assert.equal(h.button.disabled, false);
});

test("a failed download shows the server's plain sentence, or a plain one of its own, never a status code", async () => {
  const cases = [
    [jsonResponse(503, { error: "PDFs are being prepared for other people right now. Try again in a minute, or use Print / Save PDF to make one from your browser." }), /^PDFs are being prepared/],
    [jsonResponse(500, undefined), /^The PDF could not be downloaded right now\. Use Print \/ Save PDF/],
    [undefined, /^The PDF could not be downloaded right now\. Use Print \/ Save PDF/],
  ];
  for (const [route, expected] of cases) {
    const h = makeHarness(route ? { "/api/labs/01-intro/pdf": route } : {});
    h.context.selectedLabId = "01-intro";
    h.button.style.display = "inline-flex";
    await h.run("downloadCurrentPdf")();
    assert.match(h.status.textContent, expected);
    assert.doesNotMatch(h.status.textContent, DEVELOPER_TEXT);
    assert.deepEqual(h.downloads, []);
    assert.equal(h.button.disabled, false, "the button can be used again");
    assert.equal(h.button.style.display, "inline-flex", "a busy server is not 'no PDF': the button stays");
  }
});

test("a PDF that turns out not to exist takes the button away", async () => {
  const h = makeHarness({
    "/api/labs/02-design/pdf": jsonResponse(404, { error: "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser." }),
  });
  h.context.selectedLabId = "02-design";
  h.button.style.display = "inline-flex";
  await h.run("downloadCurrentPdf")();
  assert.equal(h.button.style.display, "none");
  assert.match(h.status.textContent, /^A ready-made PDF is not available for this lab yet\./);
});

test("the lab id is encoded in both requests", async () => {
  const h = makeHarness({});
  h.context.selectedLabId = "a b";
  await h.run("refreshLabPdfAvailability")("a b");
  await h.run("downloadCurrentPdf")();
  assert.deepEqual(h.requests, ["/api/labs/a%20b/pdf/status", "/api/labs/a%20b/pdf"]);
});

test("every sentence the script can show is plain: no command, folder, or backtick", () => {
  const h = makeHarness({});
  for (const name of ["LAB_PDF_UNAVAILABLE_TEXT", "LAB_PDF_UNCHECKED_TEXT", "LAB_PDF_FAILED_TEXT"]) {
    const text = h.run(name);
    assert.doesNotMatch(text, DEVELOPER_TEXT, name);
    assert.match(text, /Print \/ Save PDF/, `${name} points to the browser's own PDF`);
  }
});

test("the page loads the script before app.js, which asks it about each lab it opens", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="lab-pdf-download.js"') > -1);
  assert.ok(html.indexOf('src="lab-pdf-download.js"') < html.indexOf('src="app.js"'));
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /refreshLabPdfAvailability\(labId\)/);
  assert.doesNotMatch(app, /pdfButton\.style\.display = "inline-flex"/, "app.js no longer shows the button without asking");
  assert.match(html, /id="pdf-download-button"[^>]*style="display: none;"/, "the button starts hidden");
});
