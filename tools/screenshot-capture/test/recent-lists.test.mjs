// The lists of a person's own chats and projects in the side bar of Microsoft 365 Copilot (the page Agent Builder starts from) are covered in the picture, in every shape the markup
// can take, and a list the mask cannot prove is over is saved for review. The control names are the ones of the diagnostic bundles of a real run (Projects, New project, Add project here,
// Recent, a link and a button named More per row, Settings and more); every chat and project title here is made up.

import { test } from "node:test";
import assert from "node:assert/strict";

import { collectVisibleLabels, applyRedaction, clearOverlays } from "../redact.mjs";
import { verifyImage } from "../image-verify.mjs";
import { detectBrowserAvailability, loadPlaywrightModule } from "../lab-runner.mjs";
import { FAKE_CHAT_TITLES, FAKE_M365_NEW_AGENT_URL, FAKE_PROJECT_TITLES, FAKE_REAL_CHAT_TITLES, createFakeM365CopilotSite } from "./fixtures/fake-m365-copilot-site.mjs";

const found = await detectBrowserAvailability();
const playwright = found.playwrightInstalled ? await loadPlaywrightModule() : null;
const skip = !found.available && "Playwright with Chromium is not installed";

async function onPage(content, fn, { height = 900 } = {}) {
  const browser = await playwright.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height } });
    let site = null;
    if (typeof content === "object") {
      site = createFakeM365CopilotSite({ homeDelayMs: 50, ...content });
      await site.attach(context);
    }
    const page = await context.newPage();
    if (site) {
      await page.goto(FAKE_M365_NEW_AGENT_URL);
      await page.getByText(FAKE_CHAT_TITLES[0], { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    } else await page.setContent(content);
    await fn(page);
  } finally {
    await browser.close();
  }
}

/** The share (0 to 1) of the text `word` (the first one on the page) that the blocks cover. */
function coverage(page, word) {
  return page.evaluate((text) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && node.nodeValue.trim() !== text) node = walker.nextNode();
    if (!node) return -1;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    let covered = 0;
    for (const block of document.querySelectorAll("[data-capture-overlay]")) {
      const o = block.getBoundingClientRect();
      covered += Math.max(0, Math.min(rect.right, o.right) - Math.max(rect.left, o.left)) * Math.max(0, Math.min(rect.bottom, o.bottom) - Math.max(rect.top, o.top));
    }
    return Math.min(1, covered / (rect.width * rect.height));
  }, word);
}

const TITLES = [...FAKE_CHAT_TITLES, ...FAKE_PROJECT_TITLES];
const KEPT = ["Recent", "Projects", "New project", "Add project here", "Settings and more", "Workspaces", "Library", "Apps and more"];

for (const shape of ["chats", "deep", "sticky"]) {
  test(`the side bar of Microsoft 365 Copilot (${shape}): the titles of the Recent chats and of the Projects are covered, the list is reported as covered, and every control and heading stays`, { skip, timeout: 120_000 }, async () => {
    await onPage({ sideBar: shape }, async (page) => {
      const evidence = await applyRedaction(page);
      assert.equal(evidence.applied, true);
      // Recent and Projects are two lists; in the sticky shape the project rows follow the Recent header in the page, so the rows of both are reached from it and counted as one list.
      assert.equal(evidence.lists, shape === "sticky" ? 1 : 2, JSON.stringify(evidence));
      assert.equal(evidence.listsMasked, evidence.lists, `every list is covered: ${JSON.stringify(evidence)}`);
      assert.deepEqual(evidence.listIssues, []);
      for (const title of TITLES) assert.ok((await coverage(page, title)) > 0.9, `the title "${title}" is covered`);
      // The button at the foot of the side bar is named "<the person>, Work account" and shows who is signed in: it is covered like every other account control.
      assert.ok(evidence.controls >= 1, JSON.stringify(evidence));
      assert.ok((await coverage(page, "AE")) > 0.9, "the account button at the foot of the side bar is covered");
      for (const word of KEPT) assert.ok((await coverage(page, word)) < 0.2, `"${word}" stays: only the person's own titles are hidden`);
      // The picture, judged the way the portal judges it: no list left uncovered.
      const png = await page.screenshot();
      const checked = verifyImage(png, { filename: "dca-new-agent-page.png", evidence: { version: 2, finalUrl: FAKE_M365_NEW_AGENT_URL, title: "Microsoft Copilot", visibleText: await collectVisibleLabels(page), redaction: evidence, signals: { signInVisible: false, accountControl: true }, capturedAt: "2026-12-01T00:00:00Z", executedSteps: 4 }, requireEvidence: true, requireRedaction: true });
      assert.ok(!checked.reasons.some((r) => r.code === "list-not-masked"), JSON.stringify(checked.reasons));
      await clearOverlays(page);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-capture-overlay]").length), 0, "after the picture nothing is left on the page");
    });
  });
}

test("the side bar of the third real run (an empty Projects list with only Add project here, then 11 Recent chats, then the account control with its initials, name and plan, then icon-only Information and Settings buttons and a live region): the list is covered and reported as covered, whatever the markup", { skip, timeout: 120_000 }, async () => {
  for (const shape of ["real", "real-flat"]) {
    await onPage({ sideBar: shape }, async (page) => {
      const evidence = await applyRedaction(page);
      // Projects has no rows (its heading, its own action, then the next heading): there is nothing in it to cover, so only Recent is a list.
      assert.equal(evidence.lists, 1, `${shape}: ${JSON.stringify(evidence)}`);
      assert.equal(evidence.listsMasked, 1, `${shape}: ${JSON.stringify(evidence)}`);
      assert.deepEqual(evidence.listIssues, [], shape);
      for (const title of FAKE_REAL_CHAT_TITLES) assert.ok((await coverage(page, title)) > 0.9, `${shape}: "${title}" is covered`);
      for (const word of ["Projects", "Add project here", "Recent", "Workspaces", "Library"]) assert.ok((await coverage(page, word)) < 0.2, `${shape}: "${word}" stays`);
      // The account control is covered with everything in it (initials, name, plan): that is where the list ends, not text that may belong to it.
      for (const word of ["AE", "Ada Example", "M365 Copilot (Premium)"]) assert.ok((await coverage(page, word)) > 0.9, `${shape}: "${word}" is covered`);
      const checked = verifyImage(await page.screenshot(), { filename: "dca-new-agent-page.png", evidence: { version: 2, finalUrl: FAKE_M365_NEW_AGENT_URL, title: "Microsoft Copilot", visibleText: await collectVisibleLabels(page), redaction: evidence, signals: { signInVisible: false, accountControl: true }, capturedAt: "2026-12-01T00:00:00Z", executedSteps: 4 }, requireEvidence: true, requireRedaction: true });
      assert.ok(!checked.reasons.some((r) => r.code === "list-not-masked"), `${shape}: ${JSON.stringify(checked.reasons)}`);
      await clearOverlays(page);
    }, { height: 1100 });
  }
});

test("a heading inside a side bar that labels a group of rows (Last month) does not end the list: the rows after it are covered, and the heading stays", { skip, timeout: 120_000 }, async () => {
  const page = `<body style="margin:0;font:15px Arial"><nav style="width:260px"><div><div><div><div><button type="button" aria-expanded="true">Recent</button></div></div></div></div><div><a href="/1">Quarterly planning notes</a></div><h3>Last month</h3><div><a href="/2">Budget decision summary</a></div><div><a href="/3">Meeting preparation draft</a></div></nav><main><h1>Get support on everyday work</h1></main></body>`;
  await onPage(page, async (live) => {
    const evidence = await applyRedaction(live);
    assert.equal(evidence.lists, 1, JSON.stringify(evidence));
    assert.equal(evidence.listsMasked, 1, JSON.stringify(evidence));
    for (const title of FAKE_CHAT_TITLES) assert.ok((await coverage(live, title)) > 0.9, `"${title}" is covered, the ones after the group heading too`);
    assert.ok((await coverage(live, "Last month")) < 0.2, "the group heading stays");
    assert.ok((await coverage(live, "Get support on everyday work")) < 0.2, "the page's own heading stays");
    await clearOverlays(live);
  });
});

test("a chat row the walk never reaches is left uncovered and the list is not reported as covered (the picture goes to review): rows, then a visible paragraph, then more rows", { skip, timeout: 120_000 }, async () => {
  const page = `<body style="margin:0;font:15px Arial"><nav style="width:300px"><div><div><div><div><div><button type="button" aria-expanded="true">Recent</button></div></div></div></div></div><div><a href="/1">Quarterly planning notes</a></div><div><a href="/2">Budget decision summary</a></div><p>Older chats are kept for thirty days</p><div><a href="/3">Meeting preparation draft</a></div></nav></body>`;
  await onPage(page, async (live) => {
    const evidence = await applyRedaction(live);
    assert.equal(evidence.lists, 1, JSON.stringify(evidence));
    assert.equal(evidence.listsMasked, 0, JSON.stringify(evidence));
    assert.deepEqual(evidence.listIssues, ["recent-ended-text-in-p"]);
    assert.ok((await coverage(live, "Budget decision summary")) > 0.9, "the rows it reached are covered");
    assert.ok((await coverage(live, "Meeting preparation draft")) < 0.2, "a row after text that may belong to the list is not covered, and the list is not called covered");
    const checked = verifyImage(await live.screenshot(), { filename: "x.png", evidence: { version: 2, finalUrl: FAKE_M365_NEW_AGENT_URL, title: "Microsoft Copilot", visibleText: ["Recent"], redaction: evidence, signals: { signInVisible: false, accountControl: true }, capturedAt: "2026-12-01T00:00:00Z", executedSteps: 1 }, requireEvidence: true, requireRedaction: true });
    assert.ok(checked.reasons.some((r) => r.code === "list-not-masked"), "the picture goes to review");
    await clearOverlays(live);
  });
});

test("a list whose end the mask cannot prove (rows, then text that may belong to them, in a page with no side bar) is covered as far as it is known and saved for review, never reported as covered", { skip, timeout: 120_000 }, async () => {
  const page = `<body style="margin:0;font:15px Arial"><div><button type="button" aria-expanded="true">Recent</button><div><div><a href="/a">Quarterly planning notes</a></div><div><a href="/b">Budget decision summary</a></div></div><div style="width:1300px;height:600px">Get support on everyday work <button type="button">Skip</button></div></div></body>`;
  await onPage(page, async (live) => {
    const evidence = await applyRedaction(live);
    assert.equal(evidence.lists, 1);
    assert.equal(evidence.listsMasked, 0, `not proven to be over, so not reported as covered: ${JSON.stringify(evidence)}`);
    assert.deepEqual(evidence.listIssues, ["recent-ended-text-in-div"], "the trace says which list and what ended the walk");
    for (const title of FAKE_CHAT_TITLES.slice(0, 2)) assert.ok((await coverage(live, title)) > 0.9, `the rows it did reach are covered: ${title}`);
    assert.ok((await coverage(live, "Get support on everyday work")) < 0.2, "text outside the list is left alone");
    const checked = verifyImage(await live.screenshot(), { filename: "x.png", evidence: { version: 2, finalUrl: "https://copilot.cloud.microsoft/agents/new", title: "Microsoft Copilot", visibleText: ["Skip"], redaction: evidence, signals: { signInVisible: false, accountControl: true }, capturedAt: "2026-12-01T00:00:00Z", executedSteps: 1 }, requireEvidence: true, requireRedaction: true });
    assert.ok(checked.reasons.some((r) => r.code === "list-not-masked"), "the picture goes to review");
    await clearOverlays(live);
  });
});

test("Projects is only a list of the person's own items inside a side bar: a page heading called Projects (a list a lab shows) is left alone", { skip, timeout: 120_000 }, async () => {
  const page = `<body style="margin:0;font:15px Arial"><main><h1>Projects</h1><ul><li><a href="/p/1">Contoso rollout plan</a></li><li><a href="/p/2">Fabrikam migration</a></li></ul></main></body>`;
  await onPage(page, async (live) => {
    const evidence = await applyRedaction(live);
    assert.equal(evidence.lists, 0, JSON.stringify(evidence));
    assert.ok((await coverage(live, "Contoso rollout plan")) < 0.2);
    assert.ok((await coverage(live, "Fabrikam migration")) < 0.2);
    await clearOverlays(live);
  });
});

test("a hidden Recent list (rows that are not in the picture) is not a list the picture shows, so it is not reported as uncovered", { skip, timeout: 120_000 }, async () => {
  const page = `<body style="margin:0;font:15px Arial"><div hidden><h2>Recent</h2><ul><li><a href="/x">Hidden row</a></li><li><a href="/y">Another hidden row</a></li></ul></div><p>Nothing else</p></body>`;
  await onPage(page, async (live) => {
    const evidence = await applyRedaction(live);
    assert.equal(evidence.lists, 0, JSON.stringify(evidence));
    await clearOverlays(live);
  });
});
