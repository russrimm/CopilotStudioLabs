#!/usr/bin/env node
/**
 * Smoke test for a running portal: one command that answers "is this revision healthy, and is it locked down?" for a portal on
 * this computer or one that was just deployed. It changes nothing (every request is a GET, plus two harmless POSTs that must be
 * refused), needs no secret, and has no dependency.
 *
 *   node scripts/smoke-portal.mjs http://127.0.0.1:3005
 *   node scripts/smoke-portal.mjs https://<your-app>.azurecontainerapps.io --wait 120
 *   node scripts/smoke-portal.mjs https://<your-app>.azurecontainerapps.io --header "Cookie: AppServiceAuthSession=..." --json
 *
 * Options
 *   --wait <seconds>        keep trying /healthz this long before giving up (a new revision takes 1 to 2 minutes). Default 0.
 *   --sign-in <mode>        require | open | auto. "require" fails when an anonymous caller can read the portal's data, "open" says
 *                           the portal is meant to be open (a demo or your own computer) and only reports it, "auto" (default)
 *                           means require for any address that is not this computer.
 *   --header "Name: value"  an extra header for the checks of the page itself (repeatable), for example a sign-in cookie. The
 *                           sign-in checks never send it.
 *   --title "<text>"        what the page title must contain. Default: Dynamic Microsoft Training and Lab Generator.
 *   --json                  print a machine-readable report.
 *   --timeout <ms>          per request. Default 15000.
 *
 * Exit code: 0 when nothing failed (warnings and skips are fine), 1 when a check failed, 2 for a usage problem.
 * See docs/smoke-test.md for what each check proves and what to do when one fails.
 */

import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";

export const DEFAULT_TITLE = "Dynamic Microsoft Training and Lab Generator";

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;
const REDIRECT = new Set([301, 302, 303, 307, 308]);

/** One request, with the body read in full and the wire size known (the answer is not decoded). */
function rawRequest(base, path, { method = "GET", headers = {}, body, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const url = new URL(path, base);
    const lib = url.protocol === "https:" ? https : http;
    const started = performance.now();
    const req = lib.request(
      url,
      { method, headers: { "User-Agent": "portal-smoke-test", ...headers }, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({ ok: true, status: res.statusCode, headers: res.headers, body: buffer, wireBytes: buffer.length, ms: Math.round(performance.now() - started) });
        });
        res.on("error", (err) => resolve({ ok: false, error: err.message, ms: Math.round(performance.now() - started) }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`no answer in ${timeoutMs} ms`)));
    req.on("error", (err) => resolve({ ok: false, error: err.message || String(err.code || err), ms: Math.round(performance.now() - started) }));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** The body as text, undone from Brotli or gzip when the answer was compressed. */
function text(res) {
  if (!res?.body) return "";
  try {
    const encoding = String(res.headers?.["content-encoding"] || "").toLowerCase();
    const raw = encoding === "br" ? zlib.brotliDecompressSync(res.body) : encoding === "gzip" ? zlib.gunzipSync(res.body) : res.body;
    return raw.toString("utf8");
  } catch {
    return "";
  }
}
const json = (res) => {
  try {
    return JSON.parse(text(res));
  } catch {
    return null;
  }
};
const loginRedirect = (res) => res.ok && REDIRECT.has(res.status) && /login|signin|authorize|oauth2|\.auth\//i.test(String(res.headers.location || ""));

/**
 * Run every check against `base` and return the report. `options` as in the file header: `waitSeconds`, `signIn`, `headers`
 * (an object), `title`, `timeoutMs`.
 */
export async function runSmoke(base, options = {}) {
  const origin = new URL(base);
  const timeoutMs = options.timeoutMs ?? 15000;
  const userHeaders = options.headers || {};
  const hasUserHeaders = Object.keys(userHeaders).length > 0;
  const title = options.title || DEFAULT_TITLE;
  const onThisComputer = LOOPBACK.test(origin.hostname);
  const signIn = options.signIn === "require" || options.signIn === "open" ? options.signIn : onThisComputer ? "open" : "require";
  const results = [];
  const add = (name, status, detail) => results.push({ name, status, detail });
  const anon = (path, opts = {}) => rawRequest(origin, path, { timeoutMs, ...opts });
  const user = (path, opts = {}) => rawRequest(origin, path, { timeoutMs, ...opts, headers: { ...userHeaders, ...(opts.headers || {}) } });

  // 1. Is it up? A new revision can take a minute or two, so wait when asked to.
  const deadline = Date.now() + (options.waitSeconds || 0) * 1000;
  let health;
  for (;;) {
    health = await anon("/healthz");
    if (health.ok && health.status === 200) break;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  const healthBody = health.ok ? json(health) : null;
  if (!health.ok) add("The portal answers", "fail", `no answer from ${origin.origin}/healthz: ${health.error}`);
  else if (health.status !== 200) add("The portal answers", "fail", `/healthz answered ${health.status}`);
  else if (healthBody?.status !== "ok") add("The portal answers", "fail", "/healthz answered 200 but its status is not ok");
  else add("The portal answers", "pass", `/healthz is ok (${health.ms} ms)`);
  if (!health.ok || health.status !== 200) return finish(results, origin, signIn);

  // 2. Storage: the labs and pictures are saved where they should be.
  const storage = healthBody?.storage;
  if (!storage) add("Storage is reported", "warn", "/healthz does not describe storage");
  else if (storage.writable === false) add("Storage is writable", "fail", "the portal cannot write to its storage folder, so new labs would be lost");
  else if (storage.blobSync?.enabled && storage.blobSync.healthy === false) add("Storage is writable", "fail", "the copy to Azure Blob storage is failing, so labs are not being kept safely");
  else if (storage.blobSync?.enabled && storage.blobSync.hydrated === false) add("Storage is writable", "warn", "the saved labs have not finished loading from Azure Blob storage yet (wait and run again)");
  else add("Storage is writable", "pass", storage.blobSync?.enabled ? "saved labs are loaded and the Azure Blob copy is healthy" : `local storage (${storage.backend || "default"})`);

  // 3. Sign-in. Always anonymous: the question is what a stranger can do.
  const labs = await anon("/api/labs");
  const me = await anon("/api/me");
  const meBody = me.ok && me.status === 200 ? json(me) : null;
  const readable = labs.ok && labs.status === 200 && Array.isArray(json(labs)?.labs);
  const refused = labs.ok && (labs.status === 401 || labs.status === 403 || loginRedirect(labs));
  if (!labs.ok) add("Sign-in is enforced", "fail", `/api/labs gave no answer: ${labs.error}`);
  else if (signIn === "require") {
    if (readable) add("Sign-in is enforced", "fail", "an anonymous caller can read /api/labs: this portal is open to anyone who has its address (see docs/portal-sign-in-runbook.md)");
    else if (refused) add("Sign-in is enforced", "pass", `an anonymous caller is refused (${labs.status}${labs.status >= 300 && labs.status < 400 ? ", sent to sign in" : ""})`);
    else add("Sign-in is enforced", "fail", `an anonymous caller got an unexpected answer (${labs.status}) from /api/labs`);
  } else {
    add("Sign-in is enforced", readable ? "warn" : "pass", readable ? "open (anyone with the address can use it), as you said this one is meant to be" : "an anonymous caller is refused");
  }
  if (signIn === "require" && meBody && meBody.authMode === "none") add("Sign-in mode", "fail", "/api/me says the portal runs with sign-in off");
  else if (meBody) add("Sign-in mode", "pass", `sign-in mode: ${meBody.authMode}`);

  // The administrator areas answer a stranger with a refusal, never data (on this computer, with sign-in off, you are the administrator).
  const admin = await anon("/api/provision/resources");
  if (admin.ok) {
    const bad = admin.status === 200 && signIn === "require";
    add("Administrator areas are closed to a stranger", bad ? "fail" : "pass", bad ? "/api/provision/resources answered an anonymous caller" : `answered ${admin.status}`);
  }

  // The companion's own routes skip the portal sign-in (they use a token), so they must demand one.
  const companion = await anon("/api/capture/companion/heartbeat", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (companion.ok) add("The companion routes ask for a token", companion.status === 401 || companion.status === 403 ? "pass" : "fail", `answered ${companion.status} without a token`);

  // 4. The page itself. Behind the platform sign-in an anonymous caller cannot see it, so say that instead of failing.
  const page = await user("/", { headers: { "Accept-Encoding": "br, gzip" } });
  const behindSignIn = page.ok && (page.status === 401 || page.status === 403 || loginRedirect(page)) && !hasUserHeaders;
  if (!page.ok) add("The page loads", "fail", `/ gave no answer: ${page.error}`);
  else if (behindSignIn) {
    add("The page loads", "skip", 'the page is behind sign-in; give a sign-in cookie with --header "Cookie: ..." to check it');
  } else {
    const html = text(page);
    const encoding = page.headers["content-encoding"];
    const pageTitle = (/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || "";
    if (page.status !== 200) add("The page loads", "fail", `/ answered ${page.status}`);
    else if (!/text\/html/i.test(page.headers["content-type"] || "")) add("The page loads", "fail", `/ is ${page.headers["content-type"]}, not a page`);
    else if (!pageTitle.toLowerCase().includes(title.toLowerCase())) add("The page loads", "fail", `the page title is "${pageTitle}", which does not contain "${title}"`);
    else add("The page loads", "pass", `${page.ms} ms, ${page.wireBytes} bytes sent${encoding ? ` (${encoding})` : ""}`);

    // Headers a browser relies on.
    const h = page.headers;
    const missing = [];
    if (!/frame-ancestors/i.test(h["content-security-policy"] || "")) missing.push("Content-Security-Policy frame-ancestors");
    if (!/nosniff/i.test(h["x-content-type-options"] || "")) missing.push("X-Content-Type-Options nosniff");
    if (!h["x-frame-options"]) missing.push("X-Frame-Options");
    if (!h["referrer-policy"]) missing.push("Referrer-Policy");
    if (origin.protocol === "https:" && !h["strict-transport-security"]) missing.push("Strict-Transport-Security");
    if (h["x-powered-by"]) missing.push("no X-Powered-By (it names the framework)");
    add("Security headers are present", missing.length ? "fail" : "pass", missing.length ? `missing or wrong: ${missing.join("; ")}` : "frame, sniffing, referrer and transport headers are set");

    // Compression: a page that is not compressed is slow on a real connection.
    if (!encoding) add("Answers are compressed", "warn", "the page was sent without compression (is PORTAL_COMPRESSION=off, or is a proxy removing it?)");
    else add("Answers are compressed", "pass", `${encoding}, ${page.wireBytes} bytes on the wire`);

    // A script, and the cache that makes the next visit cheap.
    const script = await user("/app.js", { headers: { "Accept-Encoding": "br, gzip" } });
    if (!script.ok || script.status !== 200 || !/javascript/i.test(script.headers["content-type"] || "")) {
      add("Scripts load and can be revalidated", "fail", `/app.js: ${script.ok ? `${script.status} ${script.headers["content-type"]}` : script.error}`);
    } else if (!script.headers.etag) {
      add("Scripts load and can be revalidated", "warn", "/app.js has no ETag, so a browser cannot ask whether it changed");
    } else {
      const again = await user("/app.js", { headers: { "Accept-Encoding": "br, gzip", "If-None-Match": script.headers.etag } });
      add("Scripts load and can be revalidated", again.ok && again.status === 304 ? "pass" : "warn", again.ok && again.status === 304 ? "a repeat visit gets a 304 and no body" : `a repeat request answered ${again.status}, not 304`);
    }
  }

  // 5. Errors say little: a refused path or a broken body never shows a file path or a stack.
  const traversal = await user("/api/lab-builder/generated/..%2f..%2fpackage.json");
  const broken = await user("/api/lab-builder/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
  const gated = !hasUserHeaders && traversal.ok && (traversal.status === 401 || traversal.status === 403 || loginRedirect(traversal));
  if (gated) {
    add("Errors do not leak paths or stacks", "skip", "behind sign-in");
  } else {
    const leaks = [];
    for (const [label, res] of [["a path outside the labs", traversal], ["a broken request body", broken]]) {
      if (!res.ok) {
        leaks.push(`${label} gave no answer: ${res.error}`);
        continue;
      }
      if (/\bat\s+\S+\s+\(|node_modules|[A-Za-z]:\\|\/(?:app|home|usr|mnt)\//.test(text(res))) leaks.push(`${label} shows a path or a stack`);
      if (![400, 404, 413, 422].includes(res.status)) leaks.push(`${label} answered ${res.status}, not a refusal`);
    }
    add("Errors do not leak paths or stacks", leaks.length ? "fail" : "pass", leaks.length ? leaks.join("; ") : "a refused path and a broken request body answer in one plain sentence");
  }

  return finish(results, origin, signIn);
}

function finish(results, origin, signIn) {
  const failed = results.filter((r) => r.status === "fail").length;
  return { target: origin.origin, signIn, ok: failed === 0, failed, warned: results.filter((r) => r.status === "warn").length, results };
}

export function formatReport(report) {
  const mark = { pass: "PASS", fail: "FAIL", warn: "WARN", skip: "SKIP" };
  const lines = [`Smoke test of ${report.target} (sign-in: ${report.signIn})`, ""];
  for (const r of report.results) lines.push(`  ${mark[r.status]}  ${r.name}: ${r.detail}`);
  lines.push("", report.ok ? `Result: PASS${report.warned ? ` (${report.warned} warning${report.warned === 1 ? "" : "s"})` : ""}` : `Result: FAIL (${report.failed} failed)`);
  return lines.join("\n");
}

function parseArgs(argv) {
  const options = { headers: {}, json: false };
  let target = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => argv[(i += 1)];
    if (arg === "--json") options.json = true;
    else if (arg === "--wait") options.waitSeconds = Number(value());
    else if (arg === "--timeout") options.timeoutMs = Number(value());
    else if (arg === "--sign-in") options.signIn = value();
    else if (arg === "--title") options.title = value();
    else if (arg === "--header") {
      const raw = value() || "";
      const at = raw.indexOf(":");
      if (at < 1) throw new Error(`--header needs "Name: value", not "${raw}"`);
      options.headers[raw.slice(0, at).trim()] = raw.slice(at + 1).trim();
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else target = arg;
  }
  if (options.signIn && !["auto", "require", "open"].includes(options.signIn)) throw new Error('--sign-in must be "require", "open" or "auto"');
  for (const key of ["waitSeconds", "timeoutMs"]) if (options[key] !== undefined && !(options[key] >= 0)) throw new Error(`--${key === "waitSeconds" ? "wait" : "timeout"} needs a number`);
  return { target, options };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\nUsage: node scripts/smoke-portal.mjs <address> [--wait seconds] [--sign-in require|open|auto] [--header "Name: value"] [--json]`);
    process.exit(2);
  }
  if (parsed.options.help || !parsed.target) {
    console.log("Usage: node scripts/smoke-portal.mjs <address> [--wait seconds] [--sign-in require|open|auto] [--header \"Name: value\"] [--title text] [--json]");
    process.exit(parsed.options.help ? 0 : 2);
  }
  let base;
  try {
    base = new URL(parsed.target);
  } catch {
    console.error(`"${parsed.target}" is not an address. Use http://127.0.0.1:3005 or https://<your-app>.azurecontainerapps.io`);
    process.exit(2);
  }
  const report = await runSmoke(base.href, parsed.options);
  console.log(parsed.options.json ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exit(report.ok ? 0 : 1);
}
