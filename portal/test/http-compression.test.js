/**
 * Response compression (portal/lib/http-compression.js): the negotiation, what is and is not compressed, the in-memory cache for the
 * page's own files, and the wiring in the real server. Raw http requests are used on purpose: fetch decodes a compressed answer
 * and hides what was actually sent.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import express from "express";

import { compressResponses, negotiateEncoding, serveCompressedStatic } from "../lib/http-compression.js";

const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
});

function tmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function request(base, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

function decoded(res) {
  const encoding = res.headers["content-encoding"];
  if (encoding === "br") return zlib.brotliDecompressSync(res.body);
  if (encoding === "gzip") return zlib.gunzipSync(res.body);
  return res.body;
}

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

const big = { items: Array.from({ length: 400 }, (_, i) => ({ id: i, name: `item ${i}`, text: "a sentence that repeats ".repeat(8) })) };

test("negotiation: Brotli first, gzip next, nothing when neither is accepted or both are refused", () => {
  assert.equal(negotiateEncoding("gzip, deflate, br"), "br");
  assert.equal(negotiateEncoding("gzip"), "gzip");
  assert.equal(negotiateEncoding("x-gzip"), "gzip");
  assert.equal(negotiateEncoding("br;q=0, gzip"), "gzip");
  assert.equal(negotiateEncoding("gzip;q=0, br;q=0"), null);
  assert.equal(negotiateEncoding("identity"), null);
  assert.equal(negotiateEncoding(""), null);
  assert.equal(negotiateEncoding(undefined), null);
  assert.equal(negotiateEncoding("*"), "br");
  assert.equal(negotiateEncoding("*;q=0"), null);
});

test("a large JSON answer is compressed, decodes to the same bytes, and says so", async () => {
  const app = express();
  app.use(compressResponses());
  app.get("/json", (_req, res) => res.json(big));
  const base = await listen(app);
  const plain = (await request(base, "/json")).body;
  assert.ok(plain.length > 20000);

  const br = await request(base, "/json", { headers: { "Accept-Encoding": "br, gzip" } });
  assert.equal(br.headers["content-encoding"], "br");
  assert.match(br.headers.vary, /Accept-Encoding/i);
  assert.equal(Number(br.headers["content-length"]), br.body.length, "the length is the compressed length");
  assert.ok(br.body.length < plain.length / 4, `${br.body.length} of ${plain.length}`);
  assert.deepEqual(decoded(br), plain);

  const gzip = await request(base, "/json", { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(gzip.headers["content-encoding"], "gzip");
  assert.deepEqual(decoded(gzip), plain);

  const none = await request(base, "/json", { headers: { "Accept-Encoding": "identity" } });
  assert.equal(none.headers["content-encoding"], undefined);
  assert.match(none.headers.vary, /Accept-Encoding/i, "a cache is told the answer depends on the header, even when it was not compressed");
  assert.deepEqual(none.body, plain);
});

test("small answers, binary types, streams, encoded answers, HEAD, ranges and no-transform are left alone", async () => {
  const gzipped = zlib.gzipSync(Buffer.from("x".repeat(5000)));
  const app = express();
  app.use(compressResponses());
  app.get("/tiny", (_req, res) => res.json({ ok: true }));
  app.get("/zip", (_req, res) => res.type("application/zip").send(Buffer.alloc(5000, 1)));
  app.get("/pdf", (_req, res) => res.type("application/pdf").send(Buffer.alloc(5000, 2)));
  app.get("/encoded", (_req, res) => res.set({ "Content-Type": "text/plain", "Content-Encoding": "gzip" }).send(gzipped));
  app.get("/stream", (_req, res) => {
    res.type("text/plain");
    res.write("a".repeat(3000));
    res.end("b".repeat(3000));
  });
  app.get("/no-transform", (_req, res) => res.set("Cache-Control", "no-transform").type("text/plain").send("c".repeat(5000)));
  app.get("/text", (_req, res) => res.type("text/plain").send("d".repeat(5000)));
  const base = await listen(app);
  const headers = { "Accept-Encoding": "br, gzip" };

  for (const path of ["/tiny", "/zip", "/pdf", "/stream", "/no-transform"]) {
    const res = await request(base, path, { headers });
    assert.equal(res.headers["content-encoding"], undefined, `${path} is not compressed`);
  }
  assert.equal((await request(base, "/zip", { headers })).body.length, 5000);
  const stream = await request(base, "/stream", { headers });
  assert.equal(stream.body.length, 6000, "a streamed answer arrives whole");

  const encoded = await request(base, "/encoded", { headers });
  assert.equal(encoded.headers["content-encoding"], "gzip");
  assert.deepEqual(encoded.body, gzipped, "an answer that is already encoded is not encoded twice");

  const head = await request(base, "/text", { method: "HEAD", headers });
  assert.equal(head.body.length, 0);
  assert.equal(head.headers["content-encoding"], undefined);
  const ranged = await request(base, "/text", { headers: { ...headers, Range: "bytes=0-9" } });
  assert.equal(ranged.headers["content-encoding"], undefined, "a range request is answered as it was asked");
});

test("an answer that is ended twice is not cut short, and a 304 stays a 304", async () => {
  const app = express();
  app.use(compressResponses());
  app.get("/twice", (_req, res) => {
    res.json(big);
    res.end();
  });
  app.get("/cached", (_req, res) => res.json(big));
  const base = await listen(app);
  const headers = { "Accept-Encoding": "gzip" };
  const plain = (await request(base, "/twice")).body;
  const twice = await request(base, "/twice", { headers });
  assert.equal(twice.headers["content-encoding"], "gzip");
  assert.deepEqual(decoded(twice), plain);

  const first = await request(base, "/cached", { headers });
  assert.ok(first.headers.etag, "the validator is kept");
  const again = await request(base, "/cached", { headers: { ...headers, "If-None-Match": first.headers.etag } });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
});

test("PORTAL_COMPRESSION=off turns both pieces off", async () => {
  const dir = tmp("compression-off-");
  writeFileSync(join(dir, "index.html"), "<p>x</p>".repeat(500));
  const app = express();
  app.use(compressResponses());
  app.use(serveCompressedStatic(dir));
  app.get("/json", (_req, res) => res.json(big));
  const base = await listen(app);
  const before = process.env.PORTAL_COMPRESSION;
  process.env.PORTAL_COMPRESSION = "off";
  try {
    const res = await request(base, "/json", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(res.headers["content-encoding"], undefined);
    const page = await request(base, "/", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(page.status, 404, "the static piece stepped aside");
  } finally {
    if (before === undefined) delete process.env.PORTAL_COMPRESSION;
    else process.env.PORTAL_COMPRESSION = before;
  }
});

test("the page's own files are compressed once, revalidated with a 304, and re-compressed when the file changes", async () => {
  const dir = tmp("compression-static-");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><body>${"<p>hello</p>".repeat(300)}</body>`);
  writeFileSync(join(dir, "app.js"), "console.log('a');\n".repeat(300));
  writeFileSync(join(dir, "sub", "page.html"), "<p>sub</p>".repeat(300));
  writeFileSync(join(dir, "small.js"), "x=1");
  writeFileSync(join(dir, "picture.png"), Buffer.alloc(5000, 3));
  writeFileSync(join(dir, ".hidden.js"), "h".repeat(5000));
  const app = express();
  app.use(serveCompressedStatic(dir, { cacheControl: (p) => (p.startsWith("/sub/") ? "public, max-age=60" : "no-cache") }));
  app.use((_req, res) => res.status(404).send("fell through"));
  const base = await listen(app);
  const headers = { "Accept-Encoding": "br, gzip" };

  const home = await request(base, "/", { headers });
  assert.equal(home.status, 200);
  assert.equal(home.headers["content-encoding"], "br");
  assert.match(home.headers["content-type"], /^text\/html; charset=utf-8/);
  assert.equal(home.headers["cache-control"], "no-cache");
  assert.match(home.headers.vary, /Accept-Encoding/i);
  assert.match(decoded(home).toString(), /hello/);

  const js = await request(base, "/app.js", { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(js.headers["content-encoding"], "gzip");
  assert.match(js.headers["content-type"], /javascript/);
  assert.equal(decoded(js).toString(), "console.log('a');\n".repeat(300));
  assert.equal((await request(base, "/sub/page.html", { headers })).headers["cache-control"], "public, max-age=60");

  const revalidated = await request(base, "/app.js", { headers: { "Accept-Encoding": "gzip", "If-None-Match": js.headers.etag } });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.body.length, 0);

  writeFileSync(join(dir, "app.js"), "console.log('changed');\n".repeat(400));
  const later = new Date(Date.now() + 5000);
  utimesSync(join(dir, "app.js"), later, later);
  const changed = await request(base, "/app.js", { headers: { "Accept-Encoding": "gzip", "If-None-Match": js.headers.etag } });
  assert.equal(changed.status, 200, "an old validator no longer matches");
  assert.equal(decoded(changed).toString(), "console.log('changed');\n".repeat(400));

  const head = await request(base, "/app.js", { method: "HEAD", headers });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test("the static piece lets everything else fall through: small files, pictures, hidden files, escapes, and browsers without compression", async () => {
  const dir = tmp("compression-fallthrough-");
  writeFileSync(join(dir, "app.js"), "console.log('a');\n".repeat(300));
  writeFileSync(join(dir, "small.js"), "x=1");
  writeFileSync(join(dir, "picture.png"), Buffer.alloc(5000, 3));
  writeFileSync(join(dir, ".hidden.js"), "h".repeat(5000));
  writeFileSync(`${dir}-secret.js`, "s".repeat(5000));
  cleanups.push(() => rmSync(`${dir}-secret.js`, { force: true }));
  const app = express();
  app.use(serveCompressedStatic(dir));
  app.use((_req, res) => res.status(404).send("fell through"));
  const base = await listen(app);
  const headers = { "Accept-Encoding": "br, gzip" };
  const secret = `${dir.split(/[\\/]/).pop()}-secret.js`;
  for (const path of ["/small.js", "/picture.png", "/.hidden.js", "/missing.js", "/%2e%2e/" + secret, "/..%2f" + secret, "/sub/../../" + secret, "/app.js%00.png", "/%E0%A4%A.js", "/sub%5c..%5c" + secret]) {
    const res = await request(base, path, { headers });
    assert.equal(res.status, 404, path);
    assert.equal(res.body.toString(), "fell through", path);
  }
  const plain = await request(base, "/app.js", { headers: { "Accept-Encoding": "identity" } });
  assert.equal(plain.body.toString(), "fell through", "a browser that accepts no compression is left to express.static");
  const ranged = await request(base, "/app.js", { headers: { ...headers, Range: "bytes=0-5" } });
  assert.equal(ranged.body.toString(), "fell through");
});

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

test("the real server sends its page, scripts, catalog and diagram library compressed, and keeps pictures and ZIPs as they were", async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const storage = tmp("compression-server-");
  const child = spawn(process.execPath, ["server.js"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      PORTAL_AUTH_DISABLED: "true",
      AZURE_KEYVAULT_URL: "",
      PORTAL_STORAGE_ROOT: join(storage, "storage"),
      LOCALAPPDATA: join(storage, "local"),
      LAB_BUILDER_LINK_CHECK: "off",
      CAPTURE_STARTUP_SCAN: "off",
    },
    stdio: "ignore",
  });
  cleanups.push(() => child.kill());
  const deadline = Date.now() + 40000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try {
      if ((await request(base, "/healthz")).status === 200) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not start in time");
    await new Promise((r) => setTimeout(r, 150));
  }
  const headers = { "Accept-Encoding": "br, gzip" };

  for (const path of ["/", "/app.js", "/lab-builder-wizard.js", "/api/lab-builder/features", "/vendor/mermaid.min.js"]) {
    const res = await request(base, path, { headers });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers["content-encoding"], "br", `${path} is compressed`);
    const whole = decoded(res).length;
    assert.ok(res.body.length < whole / 3, `${path}: ${res.body.length} sent for ${whole}`);
  }
  assert.equal((await request(base, "/vendor/mermaid.min.js", { headers })).headers["cache-control"], "public, max-age=3600");
  assert.equal((await request(base, "/app.js", { headers })).headers["cache-control"], "no-cache", "scripts are still checked on every visit");

  const picture = await request(base, "/theme-previews/blue-orange/prompt.png", { headers });
  assert.equal(picture.headers["content-encoding"], undefined, "a picture is already compressed");
  assert.equal(picture.headers["cache-control"], "public, max-age=3600");
  assert.equal(picture.headers["content-type"], "image/png");

  const health = await request(base, "/healthz", { headers });
  assert.equal(health.headers["content-encoding"], undefined, "a tiny answer is not worth compressing");
  assert.equal(JSON.parse(health.body.toString()).status, "ok");

  const plainPage = await request(base, "/", { headers: { "Accept-Encoding": "identity" } });
  assert.equal(plainPage.headers["content-encoding"], undefined);
  assert.match(plainPage.body.toString(), /<html/i);
});
