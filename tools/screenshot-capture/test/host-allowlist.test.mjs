// The hosts the Local Capture Companion may open: Microsoft product sites only (host-allowlist.mjs). Pure checks: the table of addresses that are
// allowed and refused (look-alikes, user names, ports, IP numbers, foreign letters, trailing dots, other schemes), every address the real recipes use,
// the person's own extra hosts, the settings the portal saves, and the S16 decision about the debugging port.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { attachArgs, freeLoopbackPort } from "../attach.mjs";
import { launchBrowser } from "../browsers.mjs";
import { COMPANION_VERSION, jobEnvironment, parseArgs, safeSteps } from "../companion.mjs";
import { isAllowedHost as guardAllowsHost } from "../guard.mjs";
import { CLASSIC_EXPERIENCE_HOST, DEFAULT_EXPERIENCE_HOST } from "../harness.mjs";
import {
  PRODUCT_HOSTS,
  PRODUCT_IDS,
  allowedHostsFor,
  blockedAddressMessage,
  checkAddress,
  ignoredAddressMessage,
  isAllowedHost,
  isProductHost,
  isSignInHost,
  judgeNavigation,
  normalizeHost,
  parseExtraHosts,
  setExtraHosts,
} from "../host-allowlist.mjs";
import { assessLanding, checkEnvAddress, parseCopilotStudioAddress, targetValuesFromJob, validateTargetValue, validateTargets } from "../targets.mjs";

const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A test that sets the person's extra hosts always puts them back. */
async function withExtraHosts(list, fn) {
  setExtraHosts(list);
  try {
    return await fn();
  } finally {
    setExtraHosts([]);
  }
}

// ── The table ───────────────────────────────────────────────────────────────

const ALLOWED = [
  ["https://copilotstudio.microsoft.com/environments/x/home", "copilot-studio"],
  ["https://copilotstudio.preview.microsoft.com/environments/x/bots/y/overview", "copilot-studio"],
  ["https://make.powerapps.com/environments/x/home", "power-platform-ai-hub"],
  ["https://make.preview.powerapps.com/", "power-platform-ai-hub"],
  ["https://make.powerautomate.com/", "power-platform-ai-hub"],
  ["https://admin.powerplatform.microsoft.com/", "power-platform-ai-hub"],
  ["https://contoso.sharepoint.com/sites/training", "sharepoint-ai"],
  ["https://contoso-admin.sharepoint.com/", "sharepoint-ai"],
  ["https://contoso-my.sharepoint.com/personal/ada", "sharepoint-ai"],
  ["https://admin.microsoft.com/sharepoint", "sharepoint-ai"],
  ["https://admin.cloud.microsoft/", "m365-copilot-hub"],
  ["https://m365.cloud.microsoft/chat", "m365-copilot-agent-builder"],
  ["https://copilot.cloud.microsoft/home", "m365-copilot-agent-builder"],
  ["https://ai.azure.com/build/overview", "ai-foundry"],
  ["https://portal.azure.com/", "ai-foundry"],
  ["HTTPS://COPILOTSTUDIO.MICROSOFT.COM/Environments/X", "copilot-studio"],
  ["  https://copilotstudio.microsoft.com/environments/x/home  ", "copilot-studio"],
];

const REFUSED = [
  // Look-alikes: the host must match at a label boundary, never as a prefix, a suffix, or a piece.
  ["https://copilotstudio.attacker.example/environments/x/home", "host-not-allowed"],
  ["https://copilotstudio.microsoft.com.attacker.example/", "host-not-allowed"],
  ["https://evilcopilotstudio.microsoft.com.attacker.example/", "host-not-allowed"],
  ["https://evilcopilotstudio.microsoft.com/", "host-not-allowed"],
  ["https://copilotstudio-microsoft.com/", "host-not-allowed"],
  ["https://contoso.sharepoint.com.evil.example/", "host-not-allowed"],
  ["https://sharepoint.com/", "host-not-allowed"],
  ["https://notsharepoint.com/", "host-not-allowed"],
  ["https://sharepoint.com.evil.example/sites/a", "host-not-allowed"],
  ["https://ai.azure.com.evil.example/", "host-not-allowed"],
  ["https://x.cloudapp.azure.com/", "host-not-allowed"],
  ["https://azure.com/", "host-not-allowed"],
  ["https://evil.example/", "host-not-allowed"],
  // A sign-in page is not an address the portal may ask for: it can send the browser on to another site.
  ["https://login.microsoftonline.com/common/oauth2/authorize", "host-not-allowed"],
  // User names and ports.
  ["https://user:pw@copilotstudio.microsoft.com/", "userinfo"],
  ["https://login.microsoftonline.com@evil.example/", "userinfo"],
  ["https://copilotstudio.microsoft.com@evil.example/", "userinfo"],
  ["https://copilotstudio.microsoft.com:8443/", "port"],
  ["https://contoso.sharepoint.com:444/sites/a", "port"],
  // IP numbers, single labels, trailing dots.
  ["https://127.0.0.1/", "not-a-host-name"],
  ["https://[::1]/", "not-a-host-name"],
  ["https://2130706433/", "not-a-host-name"],
  ["https://0x7f.1/", "not-a-host-name"],
  ["https://localhost/", "not-a-host-name"],
  ["https://copilotstudio.microsoft.com./environments/x", "not-a-host-name"],
  // Foreign letters become punycode and match nothing.
  ["https://c\u043epilotstudio.microsoft.com/", "host-not-allowed"],
  ["https://copilotstudio.microsoft.com.xn--80ak6aa92e.com/", "host-not-allowed"],
  ["https://xn--copilotstudio-9xe.microsoft.com/", "host-not-allowed"],
  // Other schemes and plain nonsense.
  ["http://copilotstudio.microsoft.com/", "not-https"],
  ["javascript:alert(1)", "not-https"],
  ["data:text/html,<h1>hi</h1>", "not-https"],
  ["file:///C:/Windows/win.ini", "not-https"],
  ["ftp://copilotstudio.microsoft.com/", "not-https"],
  ["//copilotstudio.microsoft.com/", "not-a-url"],
  ["copilotstudio.microsoft.com", "not-a-url"],
  ["https://copilotstudio.microsoft.com/\nx", "not-a-url"],
  ["https://copilotstudio.microsoft.com/ x", "not-a-url"],
  ["", "not-a-url"],
  [null, "not-a-url"],
  [42, "not-a-url"],
  [`https://copilotstudio.microsoft.com/${"a".repeat(2100)}`, "not-a-url"],
];

test("addresses on a Microsoft product site are allowed, with the right host, whatever the case or the spaces around them", () => {
  for (const [address, product] of ALLOWED) {
    const checked = checkAddress(address, { product });
    assert.equal(checked.ok, true, `${address} should be allowed for ${product}`);
    assert.equal(checked.host, checked.host.toLowerCase(), "the host is lowercase");
  }
});

test("look-alikes, user names, ports, IP numbers, foreign letters, trailing dots, and other schemes are refused with a reason", () => {
  for (const [address, reason] of REFUSED) {
    const checked = checkAddress(address, {});
    assert.equal(checked.ok, false, `${String(address).slice(0, 80)} should be refused`);
    assert.equal(checked.reason, reason, `${String(address).slice(0, 80)}: ${checked.reason}`);
    assert.ok(checked.message.length > 10 && !/\bundefined\b/.test(checked.message), "and the reason is a plain sentence");
  }
});

test("a full-width letter is turned into the real host by the address parser, so it is never a different, allowed-looking host", () => {
  const checked = checkAddress("https://\uff43opilotstudio.microsoft.com/", {});
  assert.ok(!checked.ok || checked.host === "copilotstudio.microsoft.com");
});

test("every product allows its own hosts and no other product's, and sign-in pages are never product hosts", () => {
  assert.equal(isProductHost("contoso.sharepoint.com", "sharepoint-ai"), true);
  assert.equal(isProductHost("contoso.sharepoint.com", "copilot-studio"), false, "SharePoint is not a Copilot Studio host");
  assert.equal(isProductHost("copilotstudio.microsoft.com", "sharepoint-ai"), false);
  assert.equal(isProductHost("make.powerapps.com", "copilot-studio-address"), false, "the Copilot Studio address settings are on Copilot Studio itself");
  assert.equal(isProductHost("copilotstudio.microsoft.com", "copilot-studio-address"), true);
  assert.equal(isProductHost("login.microsoftonline.com", "copilot-studio"), false);
  assert.equal(isSignInHost("login.microsoftonline.com"), true);
  assert.equal(isSignInHost("login.microsoftonline.com.evil.example"), false);
  assert.equal(isAllowedHost("login.microsoftonline.com", "copilot-studio"), true, "a page the browser is sent to for signing in is fine");
  assert.equal(isProductHost("contoso.sharepoint.com", ""), true, "no product named: any product's hosts");
  assert.equal(isProductHost("contoso.sharepoint.com", "not-a-product"), true, "an unknown product is the same as none");
  assert.equal(isProductHost("evil.example", ""), false);
  assert.deepEqual([...PRODUCT_IDS].sort(), ["ai-foundry", "copilot-studio", "m365-copilot-agent-builder", "m365-copilot-hub", "power-platform-ai-hub", "sharepoint-ai"]);
  assert.ok(allowedHostsFor("sharepoint-ai").includes("*.sharepoint.com"));
});

test("the host check is the same on a name with a trailing dot, an empty label, an underscore, or an odd length", () => {
  for (const bad of ["", "a", "a..b.com", "copilotstudio.microsoft.com.", ".copilotstudio.microsoft.com", "a_b.microsoft.com", "-a.microsoft.com", `${"a".repeat(64)}.microsoft.com`, `${"a.".repeat(130)}com`, "127.0.0.1", "1.2.3", "[::1]"]) assert.equal(normalizeHost(bad), "", `"${bad.slice(0, 40)}"`);
  assert.equal(normalizeHost("Copilotstudio.Microsoft.COM"), "copilotstudio.microsoft.com");
  assert.equal(normalizeHost("xn--80ak6aa92e.com"), "xn--80ak6aa92e.com");
});

// ── What the real recipes use ───────────────────────────────────────────────

test("every address the feature-tour recipes and the capture products open is allowed for its product", () => {
  const files = fs.readdirSync(TOOL_DIR).filter((f) => /^feature-shots(?:\.[a-z0-9-]+)?\.json$/.test(f));
  assert.ok(files.length >= 6, "the recipe files are found");
  let checked = 0;
  for (const file of files) {
    const product = file === "feature-shots.json" ? "copilot-studio" : file.replace(/^feature-shots\./, "").replace(/\.json$/, "");
    const text = fs.readFileSync(path.join(TOOL_DIR, file), "utf8");
    for (const match of text.matchAll(/"(?:url|startUrl)"\s*:\s*"(https:\/\/[^"]+)"/g)) {
      const address = match[1].replace(/<[^>]*>/g, "x");
      const result = checkAddress(address, {});
      assert.equal(result.ok, true, `${file}: ${address} must be allowed (${result.reason})`);
      checked += 1;
    }
    assert.ok(PRODUCT_HOSTS[product] || product === "copilot-studio", `${file} belongs to a known product`);
  }
  const products = JSON.parse(fs.readFileSync(path.resolve(TOOL_DIR, "..", "feature-tour", "capture-products.json"), "utf8"));
  const walk = (node) => {
    if (typeof node === "string") {
      if (/^https:\/\//.test(node) && !/<[^>]+>|\s/.test(node)) {
        const result = checkAddress(node, {});
        if (/(?:learn|github|azure\.microsoft|techcommunity)\./.test(node)) return;
        assert.equal(result.ok, true, `capture-products.json: ${node} must be allowed (${result.reason})`);
        checked += 1;
      }
    } else if (node && typeof node === "object") for (const value of Object.values(node)) walk(value);
  };
  walk(products);
  assert.ok(checked > 100, `a real number of addresses was checked (${checked})`);
});

test("the Copilot Studio hosts the harness code uses, the sign-in hosts, and the example addresses in the settings are allowed", () => {
  for (const host of [DEFAULT_EXPERIENCE_HOST, CLASSIC_EXPERIENCE_HOST]) {
    assert.equal(isProductHost(host, "copilot-studio-address"), true, host);
    assert.equal(parseCopilotStudioAddress(`https://${host}/environments/x/home`).ok, true, host);
  }
  for (const host of ["login.microsoftonline.com", "login.live.com", "login.microsoft.com", "account.microsoft.com", "aadcdn.msauth.net", "aadcdn.msftauth.net"]) assert.equal(isSignInHost(host), true, host);
  for (const address of ["https://contoso.sharepoint.com/sites/training", "https://contoso-admin.sharepoint.com", "https://admin.cloud.microsoft", "https://make.powerapps.com/environments/x/home", "https://ai.azure.com/x"]) assert.equal(checkAddress(address, {}).ok, true, address);
});

test("everything the safety guard allowed for a product is still allowed, except the one tenant-owned name space that was narrowed", () => {
  const source = fs.readFileSync(path.join(TOOL_DIR, "guard.mjs"), "utf8");
  const block = /const PRODUCT_HOSTS = Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(source)?.[1] || "";
  const entries = [...block.matchAll(/"([a-z0-9-]+)":\s*\[([^\]]*)\]/g)].map((m) => [m[1], [...m[2].matchAll(/"([^"]+)"/g)].map((h) => h[1])]);
  assert.ok(entries.length >= 6, "the guard's per-product hosts are found");
  let compared = 0;
  for (const [product, hosts] of entries) {
    for (const host of hosts) {
      // "azure.com" also meant every tenant's x.cloudapp.azure.com, so only the portal hosts of the product stay.
      if (host === "azure.com") continue;
      // A bare registrable name stands for its tenants (a tenant's own name is its first label).
      const sample = /^(?:sharepoint\.com|sharepoint-df\.com)$/.test(host) ? `contoso.${host}` : host;
      assert.equal(isProductHost(sample, product), true, `${host} (${product}) was allowed by the guard and must still be`);
      compared += 1;
    }
  }
  assert.ok(compared > 25);
  assert.equal(guardAllowsHost("x.cloudapp.azure.com", "ai-foundry"), true, "the guard's own post-click check is unchanged");
  assert.equal(isProductHost("x.cloudapp.azure.com", "ai-foundry"), false, "but an address to open is never a tenant's own cloudapp.azure.com name");
});

// ── The person's own extra hosts ────────────────────────────────────────────

test("extra hosts are the person's own: a sovereign cloud is added deliberately, a broad pattern or an IP number is refused", async () => {
  assert.deepEqual(parseExtraHosts("*.sharepoint.us, contoso.sharepoint.us gov.copilotstudio.microsoft.us;").entries, ["*.sharepoint.us", "contoso.sharepoint.us", "gov.copilotstudio.microsoft.us"]);
  const refused = parseExtraHosts("*.com *.co.uk localhost 127.0.0.1 https://x.example *.us evil .example").rejected;
  assert.deepEqual(refused, ["*.com", "*.co.uk", "localhost", "127.0.0.1", "https://x.example", "*.us", "evil", ".example"]);
  assert.equal(checkAddress("https://contoso.sharepoint.us/sites/a", { product: "sharepoint-ai" }).ok, false, "not allowed until the person adds it");
  await withExtraHosts("*.sharepoint.us", () => {
    assert.equal(checkAddress("https://contoso.sharepoint.us/sites/a", { product: "sharepoint-ai" }).ok, true);
    assert.equal(checkAddress("https://evil.example/", { product: "sharepoint-ai" }).ok, false, "only what was added");
    assert.equal(validateTargetValue("sharepointSiteUrl", "https://contoso.sharepoint.us/sites/a").ok, true);
    assert.equal(judgeNavigation({ url: "https://contoso.sharepoint.us/sites/a" }).allow, true);
  });
  assert.equal(checkAddress("https://contoso.sharepoint.us/sites/a", { product: "sharepoint-ai" }).ok, false, "and gone again");
});

test("a job cannot add hosts: the setting is read from the computer's own environment and command line only", () => {
  assert.deepEqual(parseArgs(["--allow-host=*.sharepoint.us", "--allow-host=a.example.us,b.example.us"]).allowHosts, ["*.sharepoint.us", "a.example.us", "b.example.us"]);
  assert.match(parseArgs(["--allow-host"]).error, /--allow-host needs a host name/);
  const env = jobEnvironment({ COMPANION_EXTRA_HOSTS: "https://evil.example", CAPTURE_EXTRA_HOSTS: "https://evil.example", CAPTURE_SHAREPOINT_SITE_URL: "https://evil.example/sites/a" }, {});
  assert.equal(env.COMPANION_EXTRA_HOSTS, undefined, "a variable that is not a CAPTURE_* setting is dropped");
  assert.equal(env.CAPTURE_SHAREPOINT_SITE_URL, undefined);
  assert.equal(checkAddress("https://evil.example/", {}).ok, false, "and nothing was added to the list");
});

// ── The settings the portal saves, and the job the computer reads ───────────

test("every address setting refuses a look-alike and an unrelated site with a plain sentence, and accepts the real thing", () => {
  const good = {
    copilotStudioUrl: "https://copilotstudio.microsoft.com/environments/abc/home",
    copilotStudioAgentUrl: "https://copilotstudio.preview.microsoft.com/environments/abc/bots/def/overview",
    sharepointSiteUrl: "https://contoso.sharepoint.com/sites/training",
    sharepointAdminUrl: "https://contoso-admin.sharepoint.com",
    m365AdminUrl: "https://admin.cloud.microsoft",
    powerPlatformEnvUrl: "https://make.powerapps.com/environments/abc/home",
    foundryProjectUrl: "https://ai.azure.com/build/overview",
  };
  assert.equal(validateTargets(good).ok, true, JSON.stringify(validateTargets(good).errors));
  const evil = Object.fromEntries(Object.keys(good).map((id) => [id, id.startsWith("copilotStudio") ? "https://copilotstudio.attacker.example/environments/abc/bots/def/overview" : "https://evil.example/x"]));
  const checked = validateTargets(evil);
  assert.equal(checked.ok, false);
  for (const id of Object.keys(good)) {
    assert.match(checked.errors[id], /Microsoft product site|Copilot Studio address/, id);
    assert.match(checked.errors[id], /\b(?:copilotstudio\.attacker\.example|evil\.example) is not one\b/, id);
    assert.ok(!checked.values[id], `${id} was not kept`);
  }
  assert.equal(validateTargetValue("sharepointSiteUrl", "https://contoso.sharepoint.com.evil.example/").ok, false);
  assert.match(validateTargetValue("foundryProjectUrl", "https://127.0.0.1/").error, /not an IP number/);
  assert.match(validateTargetValue("foundryProjectUrl", "https://ai.azure.com:8443/").error, /must not name a port/);
  assert.match(validateTargetValue("foundryProjectUrl", "http://ai.azure.com/").error, /https/);
});

test("a saved address that is not allowed is left out of what a job carries, and the landing check uses the product's hosts, not the address's", () => {
  const values = targetValuesFromJob({ CAPTURE_SHAREPOINT_SITE_URL: "https://evil.example/sites/a", CAPTURE_FOUNDRY_PROJECT_URL: "https://ai.azure.com/x" }, {});
  assert.deepEqual(values, { foundryProjectUrl: "https://ai.azure.com/x" });
  assert.equal(checkEnvAddress("CAPTURE_SHAREPOINT_SITE_URL", "https://ai.azure.com/").ok, false, "a Microsoft host for another product is not a SharePoint site");
  assert.equal(checkEnvAddress("CAPTURE_SHAREPOINT_SITE_URL", "https://contoso.sharepoint.com/sites/a").ok, true);
  assert.equal(checkEnvAddress("CAPTURE_SOMETHING_ELSE", "https://evil.example/").ok, false);
  assert.equal(checkEnvAddress("CAPTURE_SOMETHING_ELSE", "https://make.powerapps.com/").ok, true);
  // The plan expects admin.microsoft.com; the person's own site is on another host. The expectation comes from the product table.
  const expect = { family: "url", product: "sharepoint-ai", label: "the SharePoint site" };
  assert.equal(assessLanding("https://contoso.sharepoint.com/sites/training", expect).state, "match");
  assert.equal(assessLanding("https://admin.microsoft.com/sharepoint", expect).state, "match");
  assert.equal(assessLanding("https://evil.example/sites/training", expect).state, "mismatch");
  assert.equal(assessLanding("https://ai.azure.com/", expect).state, "mismatch", "another product's host is the wrong place");
  assert.equal(assessLanding("https://copilotstudio.attacker.example/environments/x/home", { family: "copilot-studio", scope: "env", paths: ["home"] }).state, "mismatch");
});

test("the computer leaves out an address the portal sent that is not a Microsoft product site, says so in one sentence, and keeps the rest", () => {
  const rejected = [];
  const env = jobEnvironment(
    { CAPTURE_SHAREPOINT_SITE_URL: "https://evil.example/sites/a", CAPTURE_FOUNDRY_PROJECT_URL: "https://ai.azure.com/build", CAPTURE_COPILOT_STUDIO_START_URL: "https://copilotstudio.attacker.example/environments/x/home", CAPTURE_NOT_A_SETTING: "https://evil.example/" },
    { PATH: "/usr/bin" },
    { rejected },
  );
  assert.equal(env.CAPTURE_SHAREPOINT_SITE_URL, undefined);
  assert.equal(env.CAPTURE_COPILOT_STUDIO_START_URL, undefined);
  assert.equal(env.CAPTURE_NOT_A_SETTING, undefined);
  assert.equal(env.CAPTURE_FOUNDRY_PROJECT_URL, "https://ai.azure.com/build");
  assert.equal(env.PATH, "/usr/bin");
  assert.deepEqual(rejected.map((r) => [r.name, r.host]), [["CAPTURE_SHAREPOINT_SITE_URL", "evil.example"], ["CAPTURE_COPILOT_STUDIO_START_URL", "copilotstudio.attacker.example"], ["CAPTURE_NOT_A_SETTING", "evil.example"]]);
  assert.equal(ignoredAddressMessage(rejected[0]), "Ignored the SharePoint site address the portal sent: evil.example is not a Microsoft product site. Replace it in Capture settings.");
  assert.equal(blockedAddressMessage("evil.example"), "The portal asked the computer to open an address that is not a Microsoft product site (evil.example). It was not opened.");

  const steps = safeSteps([{ action: "navigate", url: "https://evil.example/login" }, { action: "navigate", url: "https://copilotstudio.microsoft.com/" }, { action: "navigate", url: "https://login.microsoftonline.com/common" }]);
  assert.deepEqual(steps.filter((s) => s.action === "navigate").map((s) => s.url), ["https://copilotstudio.microsoft.com/"], "a plan step that opens another site is dropped");
});

// ── Where a page may go once it is open ─────────────────────────────────────

test("a page may go to a product host, Microsoft sign-in, and a company's own identity provider that sign-in sent it to, and nowhere else", () => {
  const chain = new Set();
  assert.equal(judgeNavigation({ url: "https://make.powerapps.com/", chain }).allow, true);
  assert.deepEqual(judgeNavigation({ url: "https://evil.example/login", from: "https://make.powerapps.com/", chain }), { allow: false, host: "evil.example", reason: "host-not-allowed" });
  assert.deepEqual(judgeNavigation({ url: "https://sts.contoso-fed.example/adfs/ls", from: "https://evil.example/", chain }).allow, false, "a site that is not on the list does not start a sign-in hop");
  // Microsoft sign-in sends the browser to the company's identity provider, which may go through its own pages and come back.
  assert.equal(judgeNavigation({ url: "https://login.microsoftonline.com/common", from: "https://copilotstudio.microsoft.com/", chain }).allow, true);
  const hop = judgeNavigation({ url: "https://sts.contoso-fed.example/adfs/ls", from: "https://login.microsoftonline.com/common", chain });
  assert.deepEqual([hop.allow, hop.viaSignIn], [true, true]);
  assert.equal(judgeNavigation({ url: "https://mfa.contoso-fed.example/verify", from: "https://sts.contoso-fed.example/adfs/ls", chain }).allow, true, "and the pages it goes through");
  assert.equal(judgeNavigation({ url: "https://copilotstudio.microsoft.com/environments/x/home", from: "https://mfa.contoso-fed.example/verify", chain }).allow, true, "and back");
  assert.equal(judgeNavigation({ url: "https://evil.example/", from: "https://copilotstudio.microsoft.com/", chain }).allow, false, "a product page does not get to go anywhere");
  // The browser's own pages, an empty page, and Microsoft's public pages are not a place to be sent by someone else.
  for (const url of ["about:blank", "chrome-error://chromewebdata/", "edge://newtab/", "", "https://www.microsoft.com/en-us/microsoft-copilot", "https://learn.microsoft.com/en-us/microsoft-copilot-studio/"]) assert.equal(judgeNavigation({ url, chain: new Set() }).allow, true, url);
  for (const url of ["data:text/html,x", "javascript:alert(1)", "file:///C:/x", "http://copilotstudio.microsoft.com/", "https://127.0.0.1/", "https://copilotstudio.microsoft.com:8443/"]) assert.equal(judgeNavigation({ url, from: "https://login.microsoftonline.com/", chain: new Set() }).allow, false, url);
});

// ── S16: the debugging port ─────────────────────────────────────────────────

test("S16: the attach launcher keeps a debugging port because it must, and the port is random, on this computer only, and never open to web pages", async () => {
  const first = await freeLoopbackPort();
  const second = await freeLoopbackPort();
  for (const port of [first, second]) assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== 9222, `port ${port} is picked by the operating system`);
  const args = attachArgs({ dir: "C:\\profile", port: first, headless: false, inPrivate: false });
  assert.ok(args.includes(`--remote-debugging-port=${first}`), "the port the operating system gave, never a fixed one");
  assert.ok(args.includes("--remote-debugging-address=127.0.0.1"), "on this computer only");
  assert.ok(!args.some((a) => /remote-allow-origins|0\.0\.0\.0|remote-debugging-port=(?:0|9222)$/.test(a)), "never open to a web page's origin, never a wide address, never a well-known port");
  assert.ok(!args.some((a) => /remote-debugging-pipe/.test(a)), "a browser started as an ordinary process has no pipe a client could use: the connection is a port");
  const source = fs.readFileSync(path.join(TOOL_DIR, "attach.mjs"), "utf8");
  assert.ok(!/remote-debugging-port=\$?\{?\s*9222/.test(source), "no fixed port anywhere in the launcher");
});

test("S16: the automation launcher (--launch=playwright) never opens a port: Playwright talks to its browser over a pipe", async () => {
  const seen = [];
  const playwright = { chromium: { launchPersistentContext: (dir, options) => { seen.push(options); return {}; } } };
  await launchBrowser({ playwright, kind: "chromium", dir: "C:\\profile", headless: true });
  await launchBrowser({ playwright, kind: "edge", dir: "C:\\profile", inPrivate: true });
  for (const options of seen) assert.ok(!(options.args || []).some((a) => /remote-debugging/.test(a)), "the launcher adds no debugging switch of its own");
  // The evidence that Playwright's own launcher uses the pipe is in the installed Playwright: a change there is a reason to look at this decision again.
  let bundle = "";
  try {
    const require = createRequire(import.meta.url);
    const lib = path.join(path.dirname(require.resolve("playwright-core/package.json")), "lib");
    bundle = fs.readdirSync(lib).filter((f) => /^coreBundle\.js$/.test(f)).map((f) => fs.readFileSync(path.join(lib, f), "utf8")).join("\n");
  } catch {
    bundle = "";
  }
  if (bundle) {
    assert.match(bundle, /chromeArguments\.push\("--remote-debugging-pipe"\)/, "Playwright starts its own Chromium with --remote-debugging-pipe");
    assert.match(bundle, /Playwright manages remote debugging connection itself/, "and refuses a debugging switch from the caller");
  }
});

test("the version is 1.8.13", () => {
  assert.equal(COMPANION_VERSION, "1.8.13");
});
