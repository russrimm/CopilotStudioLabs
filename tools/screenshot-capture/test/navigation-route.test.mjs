// The route a navigation took is checked after it: every address a redirect passed through, then the page the browser ended on. A fake page stands in for the
// browser, so the redirect chain can be exactly what a test says (a real browser cannot be made to follow a redirect to a host that is not routed).

import { test } from "node:test";
import assert from "node:assert/strict";

import { NavigationBlockedError, gotoWithRetry } from "../lifecycle.mjs";

const instant = async () => {};

/** A page whose goto "follows" the redirect chain `hops` (the first is the address asked for, the last is where it ended). */
function pageFollowing(hops) {
  const calls = [];
  let current = "about:blank";
  const requestFor = (index) => ({ url: () => hops[index], redirectedFrom: () => (index > 0 ? requestFor(index - 1) : null) });
  const page = {
    calls,
    url: () => current,
    context: () => ({}),
    evaluate: async () => {},
    goto: async (url) => {
      calls.push(url);
      if (url === "about:blank") {
        current = "about:blank";
        return null;
      }
      current = hops[hops.length - 1];
      return { request: () => requestFor(hops.length - 1) };
    },
  };
  return page;
}

const START = "https://copilotstudio.microsoft.com/environments/x/home";

test("a redirect through a site that is not allowed is stopped even when it ends back on a product site", async () => {
  const page = pageFollowing([START, "https://evil.example/hop", "https://copilotstudio.microsoft.com/environments/x/home"]);
  const log = [];
  await assert.rejects(gotoWithRetry(page, START, { sleep: instant, log: (line) => log.push(line) }), (err) => err instanceof NavigationBlockedError && err.host === "evil.example");
  assert.deepEqual(page.calls, [START, "about:blank"], "the page was blanked");
  assert.match(log.join("\n"), /The page was sent to an address that is not a Microsoft product site \(evil\.example\)\. It was closed\./);
});

test("a redirect that ends on a site that is not allowed is stopped", async () => {
  const page = pageFollowing([START, "https://copilotstudio.attacker.example/environments/x/home"]);
  await assert.rejects(gotoWithRetry(page, START, { sleep: instant }), (err) => err instanceof NavigationBlockedError && err.host === "copilotstudio.attacker.example");
  assert.equal(page.url(), "about:blank");
});

test("a redirect through Microsoft sign-in and a company's identity provider and back is followed", async () => {
  const page = pageFollowing([START, "https://login.microsoftonline.com/common/oauth2/authorize", "https://sts.contoso-fed.example/adfs/ls", "https://login.microsoftonline.com/common/reprocess", START]);
  await gotoWithRetry(page, START, { sleep: instant });
  assert.deepEqual(page.calls, [START], "no blanking");
  assert.equal(page.url(), START);
});

test("a redirect to a site the sign-in page did not send the browser to is stopped, even right after one that did", async () => {
  const page = pageFollowing([START, "https://evil.example/a", "https://login.microsoftonline.com/common", "https://sts.contoso-fed.example/adfs/ls"]);
  await assert.rejects(gotoWithRetry(page, START, { sleep: instant }), (err) => err instanceof NavigationBlockedError && err.host === "evil.example");
});

test("the redirect check does not change what happens for a plain page", async () => {
  const page = pageFollowing([START]);
  const response = await gotoWithRetry(page, START, { sleep: instant });
  assert.ok(response, "the response is returned as before");
  assert.deepEqual(page.calls, [START]);
});
