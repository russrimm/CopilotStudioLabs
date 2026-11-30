/**
 * The page's sign-in handling (portal/public/portal-session.js). The real script runs inside node:vm against a small fake
 * DOM and a fake fetch, so no network and no browser are involved.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { createFakeDom } from "./fixtures/fake-dom.js";

const SOURCE = readFileSync(new URL("../public/portal-session.js", import.meta.url), "utf8");
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Runs the script. `routes` maps a path to a function (init) => Response or Promise<Response>, or throws for a network failure. */
async function boot(routes, { hash = "#labbuilder" } = {}) {
  const dom = createFakeDom();
  const actions = dom.document.createElement("div");
  actions.className = "header-actions";
  dom.document.body.appendChild(actions);
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, "https://portal.test/");
    calls.push({ path: url.pathname, init });
    const route = routes[url.pathname];
    if (!route) return json(404, { error: "not found" });
    return route(init);
  };
  const sandbox = {
    document: dom.document,
    fetch: fetchImpl,
    Response,
    URL,
    Headers,
    encodeURIComponent,
    location: { href: `https://portal.test/${hash}`, origin: "https://portal.test", pathname: "/", search: "", hash },
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  await settle();
  return { sandbox, document: dom.document, actions, calls };
}

const notice = (page) => page.document.getElementById("portal-signin-notice");

test("a session that ended shows one sentence and a Sign in link, and never 'Request failed (401)'", async () => {
  const page = await boot({
    "/api/me": () => json(200, { signedIn: false, name: "", signInUrl: "/.auth/login/aad" }),
    "/api/lab-builder/features": () => json(401, { error: "Sign in to use the portal.", code: "portal-sign-in-required", signInUrl: "/.auth/login/aad" }),
  });
  assert.equal(notice(page), null, "nothing is shown before a call fails");
  const res = await page.sandbox.fetch("/api/lab-builder/features");
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error, "Sign in to use the portal.");
  assert.doesNotMatch(JSON.stringify(body), /Request failed/);
  assert.match(notice(page).textContent, /^Your sign-in has ended\. Sign in$/);
  const link = page.document.getElementById("portal-signin-link");
  assert.equal(link.getAttribute("href"), "/.auth/login/aad?post_login_redirect_uri=%2F%23labbuilder");
  assert.equal(notice(page).getAttribute("role"), "alert");
  await page.sandbox.fetch("/api/lab-builder/features");
  assert.equal(page.document.body.querySelectorAll("#portal-signin-notice").length, 1, "one notice, not one per failed call");
});

test("the platform's own 401 (not JSON) is treated the same way", async () => {
  const page = await boot({
    "/api/me": () => json(200, { signedIn: false }),
    "/api/labs": () => new Response("You do not have permission to view this directory or page.", { status: 401 }),
  });
  const res = await page.sandbox.fetch("/api/labs");
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "portal-sign-in-required");
  assert.ok(notice(page));
});

test("a 401 that belongs to another sign-in (Power Platform device code, GitHub for AI) reaches the page untouched", async () => {
  const page = await boot({
    "/api/me": () => json(200, { signedIn: true, name: "Ada" }),
    "/api/pp/environments": () => json(401, { authRequired: true, deviceCode: { userCode: "ABC123" } }),
    "/api/ai/status": () => json(401, { error: "Sign in with GitHub to use AI writing.", code: "sign-in-required" }),
  });
  const pp = await page.sandbox.fetch("/api/pp/environments");
  assert.equal(pp.status, 401);
  assert.equal((await pp.json()).authRequired, true);
  const ai = await page.sandbox.fetch("/api/ai/status");
  assert.equal((await ai.json()).code, "sign-in-required");
  assert.equal(notice(page), null);
});

test("answers that are not 401, and calls to other sites, are left alone", async () => {
  const page = await boot({
    "/api/me": () => json(200, { signedIn: false }),
    "/api/labs": () => json(200, { labs: [] }),
    "/api/boom": () => json(500, { error: "Something went wrong" }),
  });
  assert.equal((await page.sandbox.fetch("/api/labs")).status, 200);
  assert.equal((await page.sandbox.fetch("/api/boom")).status, 500);
  assert.equal(notice(page), null);
});

test("a call that fails with no answer at all is a sign-in problem only when the platform redirected it", async () => {
  // The platform redirects an API call to the Microsoft sign-in page: the browser blocks it, the call just fails.
  let redirected = true;
  const page = await boot({
    "/api/me": (init) => {
      if (init.redirect === "manual") return redirected ? { type: "opaqueredirect", status: 0 } : { type: "basic", status: 200 };
      return json(200, { signedIn: false });
    },
    "/api/labs": () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await assert.rejects(page.sandbox.fetch("/api/labs"), /Failed to fetch/);
  await settle();
  assert.ok(notice(page), "the redirect was recognized");
  assert.equal(page.calls.filter((call) => call.init.redirect === "manual").length, 1);

  // Offline: the probe fails too, and nothing is said about sign-in.
  redirected = false;
  const offline = await boot({
    "/api/me": () => {
      throw new TypeError("Failed to fetch");
    },
    "/api/labs": () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await assert.rejects(offline.sandbox.fetch("/api/labs"), /Failed to fetch/);
  await settle();
  assert.equal(notice(offline), null);
});

test("the header shows the signed-in name and a Sign out link only when the platform does the signing in", async () => {
  const signedIn = await boot({ "/api/me": () => json(200, { signedIn: true, name: "<img src=x onerror=alert(1)> Ada", signOutUrl: "/.auth/logout", signInUrl: "/.auth/login/aad" }) });
  const who = signedIn.document.getElementById("portal-user");
  assert.equal(who.textContent, "<img src=x onerror=alert(1)> Ada", "the name is text, never markup");
  assert.equal(who.children.length, 0);
  const out = signedIn.document.getElementById("portal-sign-out");
  assert.equal(out.getAttribute("href"), "/.auth/logout");
  assert.equal(out.textContent, "Sign out");

  const local = await boot({ "/api/me": () => json(200, { signedIn: false, name: "", signInUrl: null, signOutUrl: null, authMode: "none" }) });
  assert.equal(local.document.getElementById("portal-user"), null);
  assert.equal(local.document.getElementById("portal-sign-out"), null);

  const bearer = await boot({ "/api/me": () => json(200, { signedIn: true, name: "Ada", signOutUrl: null }) });
  assert.equal(bearer.document.getElementById("portal-sign-out"), null, "no Sign out link where there is no platform session to end");
});
