/**
 * Response compression with node:zlib only (no package). Two pieces:
 *
 *   compressResponses()        wraps res.end: a response sent in one piece (res.json, res.send) whose type is text, JSON,
 *                              JavaScript, XML or SVG and whose body is at least `threshold` bytes is compressed off the main
 *                              thread. Streams (res.sendFile, pipes, a ZIP being built), binary types, 304 and HEAD answers,
 *                              range requests and responses that are already encoded are left exactly as they are.
 *   serveCompressedStatic()    serves the page, its scripts and styles from the public folder compressed once and kept in
 *                              memory against the file's size and time (express.static cannot do this: it streams the file).
 *                              Anything it does not handle falls through to express.static, so behavior there is unchanged.
 *
 * Brotli is used when the browser accepts it, gzip otherwise, nothing when neither is accepted. `PORTAL_COMPRESSION=off`
 * turns both off. Compression is not applied to anything that carries a secret in its body: the portal's responses hold no
 * tokens or cookies in the body, which is what makes compressing them safe (the BREACH class of attack needs a secret that is
 * repeated in the body next to attacker-chosen text).
 */

import { promises as fsp } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const COMPRESSIBLE_TYPE = /^(?:text\/[\w.+-]+|application\/(?:json|[\w.+-]*\+json|javascript|x-javascript|xml|[\w.+-]*\+xml|manifest\+json)|image\/svg\+xml)\b/i;
const STATIC_EXTENSIONS = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".txt", ".xml", ".webmanifest", ".map"]);
const DEFAULT_THRESHOLD = 1024;
// The memory kept for compressed static files. The whole public folder compresses to well under this.
const STATIC_CACHE_BYTES = 48 * 1024 * 1024;

/** `br`, `gzip` or null: what a browser's Accept-Encoding header allows, preferring Brotli. */
export function negotiateEncoding(header) {
  const accepted = new Map();
  for (const part of String(header || "").split(",")) {
    const [rawName, ...params] = part.trim().toLowerCase().split(";");
    if (!rawName) continue;
    let q = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*([\d.]+)\s*$/.exec(param);
      if (match) q = Number(match[1]);
    }
    accepted.set(rawName.trim(), Number.isFinite(q) ? q : 0);
  }
  const allowed = (name) => (accepted.has(name) ? accepted.get(name) > 0 : (accepted.get("*") ?? 0) > 0);
  if (allowed("br")) return "br";
  if (allowed("gzip") || allowed("x-gzip")) return "gzip";
  return null;
}

function compressBuffer(buffer, encoding, { quality }) {
  return new Promise((resolve, reject) => {
    const done = (err, out) => (err ? reject(err) : resolve(out));
    if (encoding === "br") {
      zlib.brotliCompress(
        buffer,
        { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.length } },
        done,
      );
    } else {
      zlib.gzip(buffer, { level: quality >= 9 ? 9 : 6 }, done);
    }
  });
}

function disabled(env = process.env) {
  return /^(?:off|false|0|no)$/i.test(String(env.PORTAL_COMPRESSION || "").trim());
}

function varyOnEncoding(res) {
  const current = String(res.getHeader("Vary") || "");
  if (!/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(current)) res.setHeader("Vary", current ? `${current}, Accept-Encoding` : "Accept-Encoding");
}

/** Middleware: compress single-piece text, JSON and script responses. */
export function compressResponses({ threshold = DEFAULT_THRESHOLD } = {}) {
  return (req, res, next) => {
    if (disabled()) return next();
    const nativeEnd = res.end;
    let pending = false;
    res.end = function end(chunk, encodingArg, callback) {
      // A second end() while the first is still being compressed must not cut the response short.
      if (pending) return this;
      // end(callback), end(chunk, callback) and end(chunk, encoding, callback) are all legal.
      let cb = callback;
      let enc = encodingArg;
      if (typeof chunk === "function") {
        cb = chunk;
        chunk = undefined;
        enc = undefined;
      } else if (typeof enc === "function") {
        cb = enc;
        enc = undefined;
      }
      const type = String(res.getHeader("Content-Type") || "");
      if (COMPRESSIBLE_TYPE.test(type) && !res.headersSent) varyOnEncoding(res);

      const body = typeof chunk === "string" ? Buffer.from(chunk, enc || "utf8") : Buffer.isBuffer(chunk) ? chunk : null;
      const encoding = negotiateEncoding(req.headers["accept-encoding"]);
      const skip =
        !body ||
        !encoding ||
        res.headersSent ||
        req.method === "HEAD" ||
        req.headers.range ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        res.statusCode < 200 ||
        body.length < threshold ||
        !COMPRESSIBLE_TYPE.test(type) ||
        res.getHeader("Content-Encoding") ||
        /no-transform/i.test(String(res.getHeader("Cache-Control") || ""));
      if (skip) return nativeEnd.call(this, chunk, enc, cb);

      pending = true;
      compressBuffer(body, encoding, { quality: 4 }).then(
        (compressed) => {
          if (res.writableEnded || res.destroyed) return;
          if (compressed.length >= body.length) return nativeEnd.call(res, body, cb);
          res.setHeader("Content-Encoding", encoding);
          res.setHeader("Content-Length", compressed.length);
          nativeEnd.call(res, compressed, cb);
        },
        () => {
          if (!res.writableEnded && !res.destroyed) nativeEnd.call(res, body, cb);
        },
      );
      return this;
    };
    return next();
  };
}

/**
 * Middleware: GET and HEAD of a text file in `root`, compressed once and kept. Falls through for anything else (other types,
 * missing files, dot files, a path that leaves the folder, a browser that accepts no compression, a file under the threshold).
 */
export function serveCompressedStatic(root, { threshold = DEFAULT_THRESHOLD, cacheControl = () => "no-cache" } = {}) {
  const base = path.resolve(root);
  const kept = new Map();
  const pending = new Map();
  let keptBytes = 0;

  function remember(key, entry) {
    if (keptBytes + entry.body.length > STATIC_CACHE_BYTES) {
      kept.clear();
      keptBytes = 0;
    }
    const old = kept.get(key);
    if (old) keptBytes -= old.body.length;
    kept.set(key, entry);
    keptBytes += entry.body.length;
  }

  async function compressed(file, info, encoding) {
    const key = `${file}|${encoding}`;
    const signature = `${info.size}-${Math.floor(info.mtimeMs)}`;
    const hit = kept.get(key);
    if (hit && hit.signature === signature) return hit;
    const flight = pending.get(key);
    if (flight && flight.signature === signature) return flight.promise;
    const promise = (async () => {
      const raw = await fsp.readFile(file);
      // Compressed once and kept, so the slower, smaller setting is worth it.
      const body = await compressBuffer(raw, encoding, { quality: encoding === "br" ? 6 : 9 });
      const entry = { signature, body, etag: `W/"${signature}-${encoding}"` };
      remember(key, entry);
      return entry;
    })();
    pending.set(key, { signature, promise });
    try {
      return await promise;
    } finally {
      if (pending.get(key)?.promise === promise) pending.delete(key);
    }
  }

  return (req, res, next) => {
    if (disabled() || (req.method !== "GET" && req.method !== "HEAD") || req.headers.range) return next();
    const encoding = negotiateEncoding(req.headers["accept-encoding"]);
    if (!encoding) return next();

    let requested;
    try {
      requested = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    if (requested.includes("\0") || requested.includes("\\")) return next();
    if (requested.endsWith("/")) requested += "index.html";
    const extension = path.extname(requested).toLowerCase();
    if (!STATIC_EXTENSIONS.has(extension)) return next();
    if (requested.split("/").some((part) => part.startsWith("."))) return next();
    const file = path.resolve(base, `.${requested}`);
    if (!file.startsWith(base + path.sep)) return next();

    (async () => {
      let info;
      try {
        info = await fsp.stat(file);
      } catch {
        return next();
      }
      if (!info.isFile() || info.size < threshold) return next();
      const entry = await compressed(file, info, encoding);
      res.type(extension);
      res.setHeader("Content-Encoding", encoding);
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("ETag", entry.etag);
      res.setHeader("Last-Modified", info.mtime.toUTCString());
      res.setHeader("Cache-Control", cacheControl(requested));
      if (req.fresh) return res.status(304).end();
      res.setHeader("Content-Length", entry.body.length);
      return res.status(200).end(req.method === "HEAD" ? undefined : entry.body);
    })().catch(() => {
      if (!res.headersSent) next();
    });
  };
}
