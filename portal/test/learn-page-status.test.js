import { test } from "node:test";
import assert from "node:assert/strict";

import { LEARN_FAILURE_KINDS, isFailureSummary, isLearnFailure, learnFailure, learnFailureNote, usableLearnText } from "../lib/lab-builder/learn-page-status.js";

// What Microsoft Learn's fetch tool answers, word for word, when it cannot give a page (seen live on 2026-12-17).
const UNRETRIEVABLE = "The provided URL points to a page that could not be retrieved (possibly a 404 or network error).";
const NOT_DOCUMENTATION = "The provided URL is not a valid Microsoft documentation webpage link.";

const ARTICLE = [
  "# Create a canvas app with data from a list",
  "",
  "Transform your Microsoft Lists or SharePoint data into a powerful mobile and web app in minutes with no coding required.",
  "",
  "## Troubleshooting",
  "",
  "If the connection times out or you see a rate limit message, wait a moment and try again later. Error 404 means the list does not exist.",
].join("\n");

const SHAPES = [
  ["the current wording, which says possibly", UNRETRIEVABLE, "unretrievable", true],
  ["the earlier wording for an address that is not documentation", NOT_DOCUMENTATION, "gone", false],
  ["a plain page-not-found sentence", "Page not found.", "gone", false],
  ["a sentence that says the page does not exist", "This article does not exist.", "gone", false],
  ["a timeout", "The request timed out. Please try again later.", "transient", false],
  ["a rate limit", "Too many requests: rate limit exceeded.", "transient", false],
  ["a server error", "Service unavailable.", "transient", false],
  ["a network error", "Fetch failed: connection reset by peer.", "transient", false],
  ["a tool error", "Error: could not read the page.", "transient", false],
  ["a refusal", "Access denied.", "blocked", false],
  ["Learn's home page, where a removed article is sent", "Documentation index: https://learn.microsoft.com/llms.txt\n\n# Build with answers in reach\n\nDive into official documentation, practical answers, and expert guidance.\n\n## Popular technical resources and training\n\n- Azure\n- Power Platform", "landing", false],
  ["an error page heading", "# Page not found\n\nWe could not find that page.", "landing", false],
  ["nothing at all", "", "empty", false],
  ["only whitespace", "  \n\t \n", "empty", false],
];

for (const [name, text, kind, sureToRetry] of SHAPES) {
  test(`Learn's answer is recognized as a failure: ${name}`, () => {
    const failure = learnFailure(text);
    assert.ok(failure, `"${text.slice(0, 60)}" was read as a page`);
    assert.equal(failure.kind, kind);
    assert.equal(isLearnFailure(text), true);
    assert.equal(usableLearnText(text), "", "a caller that wants a page never receives it");
    assert.ok(LEARN_FAILURE_KINDS.includes(failure.kind));
    assert.match(learnFailureNote(failure.kind), /^Microsoft Learn /);
    if (sureToRetry) assert.equal(failure.retryable, true);
  });
}

test("only the answers worth a second request are retryable", () => {
  assert.equal(learnFailure(UNRETRIEVABLE).retryable, true);
  assert.equal(learnFailure("Request timed out.").retryable, true);
  assert.equal(learnFailure("").retryable, true);
  assert.equal(learnFailure(NOT_DOCUMENTATION).retryable, false);
  assert.equal(learnFailure("Access denied.").retryable, false);
  assert.equal(learnFailure("# Page not found").retryable, false);
});

test("an article is never mistaken for a failure, even one that talks about timeouts, rate limits, and a 404", () => {
  assert.equal(learnFailure(ARTICLE), null);
  assert.equal(usableLearnText(ARTICLE), ARTICLE);
  // A short page with a heading is a page, whatever words it uses.
  assert.equal(learnFailure("# Rate limits\n\nA request that is rate limited is answered with HTTP 429; wait and try again later."), null);
  // Long text is an article, whatever it says.
  assert.equal(learnFailure(`${UNRETRIEVABLE} ${"More text. ".repeat(80)}`), null);
});

test("a stored summary is a failure only when it is a sentence Learn's own tool sends", () => {
  assert.equal(isFailureSummary(UNRETRIEVABLE), true);
  assert.equal(isFailureSummary(NOT_DOCUMENTATION), true);
  assert.equal(isFailureSummary(""), false);
  // Real summaries that use the same words must stay.
  for (const summary of [
    "Learn how service protection API limits and rate limits work, and what to do when a request times out.",
    "This article explains what happens when a flow does not exist or the page is not found in a SharePoint site.",
    "Use the Power Platform admin center when access is denied to an environment.",
    "Canvas apps are custom business applications you can create in Microsoft Power Apps without writing code.",
  ]) {
    assert.equal(isFailureSummary(summary), false, summary);
  }
});

test("a non-string answer is an empty answer, not a page", () => {
  assert.equal(learnFailure(undefined).kind, "empty");
  assert.equal(usableLearnText(undefined), "");
  assert.equal(usableLearnText(null), "");
});
