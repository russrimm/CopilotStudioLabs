/**
 * Static checks on the CI workflow. The repository's gate failed on every run for weeks because a test in the "validate" job
 * imports portal code before the portal's packages were installed, and the jobs after it never ran. These checks keep that
 * from coming back: install order, a portal test job that really runs the suite, pinned actions, and a time limit on every job.
 * Nothing here talks to GitHub.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKFLOWS = path.join(REPO_ROOT, ".github", "workflows");
const read = (name) => readFileSync(path.join(WORKFLOWS, name), "utf8").replace(/\r\n/g, "\n");

/** The text of every job in a workflow, by job id (a two-space-indented key under `jobs:`). */
function jobsOf(text) {
  const start = text.search(/^jobs:\n/m);
  assert.ok(start >= 0, "the workflow has a jobs section");
  const body = text.slice(start).replace(/^jobs:\n/, "");
  const jobs = {};
  let current = null;
  for (const line of body.split("\n")) {
    const header = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (header) {
      current = header[1];
      jobs[current] = "";
    } else if (current) {
      jobs[current] += `${line}\n`;
    }
  }
  return jobs;
}

/** The names of the steps of one job, in order, with the text of each. */
function stepsOf(jobText) {
  return jobText
    .split(/^ {6}- /m)
    .slice(1)
    .map((chunk) => ({ name: /name: (.+)/.exec(chunk)?.[1]?.trim() ?? "", text: chunk }));
}

const validate = read("validate-content.yml");
const jobs = jobsOf(validate);

test("the validate job installs the portal's packages before any step that imports portal code", () => {
  const steps = stepsOf(jobs.validate);
  const install = steps.findIndex((s) => /working-directory: portal/.test(s.text) && /npm ci/.test(s.text));
  assert.ok(install >= 0, "validate installs the portal's packages");
  for (const needle of ["Validate offline lab builder", "Validate a generated lab", "Validate feature tour"]) {
    const index = steps.findIndex((s) => s.name.startsWith(needle));
    assert.ok(index >= 0, `${needle} is still a step`);
    assert.ok(install < index, `the install comes before "${needle}"`);
  }
});

test("the portal's test suite has its own job, with the isolation settings the suite needs", () => {
  const job = jobs["portal-tests"];
  assert.ok(job, "a portal-tests job exists");
  assert.match(job, /timeout-minutes: 4\d|timeout-minutes: [5-9]\d/, "the suite gets more time than a quick check");
  assert.match(job, /LAB_BUILDER_LINK_CHECK: "off"/, "a lab build makes no live link checks");
  assert.match(job, /LAB_BUILDER_LEARN: "off"/, "a lab build makes no live Microsoft Learn lookups");
  assert.match(job, /--import \.\/test\/setup-isolate-user-products\.mjs/, "each test process gets its own user data files");
  assert.match(job, /--test-timeout=\d+/, "a stuck test ends instead of hanging the job");
  assert.match(job, /grep -L -E '[^']*"playwright"[^']*' test\/\*\.test\.js/, "the files that need Playwright are left to the browser job, chosen by what they import");
  assert.ok(!/playwright install/.test(job), "this job installs no browser");
});

test("the tests that drive a real browser run in their own job, which reports without failing the run until it has proven itself", () => {
  const job = jobs["browser-tests"];
  assert.ok(job, "a browser-tests job exists");
  assert.match(job, /continue-on-error: true/);
  assert.match(job, /working-directory: tools\/screenshot-capture\n\s+run: \|\n\s+npm ci\n\s+npx playwright install --with-deps chromium/, "Playwright and Chromium are installed where the tests look for them");
  assert.match(job, /grep -l -E '[^']*"playwright"[^']*' test\/\*\.test\.js/, "it runs exactly the files the portal-tests job leaves out");
  assert.match(job, /timeout-minutes: \d+/);
});

test("every network and audit check is its own job, so a failure there never hides a code failure", () => {
  for (const id of ["validate", "portal-tests", "browser-tests", "tooling", "reference-links", "dependency-audit"]) assert.ok(jobs[id], `${id} is a job`);
  assert.match(jobs["reference-links"], /check-accuracy\.mjs --strict/);
  assert.match(jobs["dependency-audit"], /npm audit --omit=dev --audit-level=high/);
  assert.ok(!/npm audit|check-accuracy\.mjs --strict/.test(jobs.validate + jobs["portal-tests"] + jobs.tooling), "they run nowhere else");
});

test("Learn search drift is checked monthly, never on a push: a ranking change must not turn an unrelated push red", () => {
  assert.match(jobs["reference-links"], /check-accuracy\.mjs --strict\s*$/m, "a broken Microsoft Learn link still fails the push job");
  assert.ok(!/--drift-baseline/.test(validate), "the push workflow does not pass --drift-baseline (it exits 1 on new drift or when the Learn tool is down)");
  const monthly = read("monthly-lab-accuracy.yml");
  assert.match(monthly, /check-accuracy\.mjs --drift-baseline=drift-baseline\.json/, "the monthly workflow runs the drift check with the baseline");
});

test("every job has a time limit, and a newer push replaces a run that is still going", () => {
  for (const file of ["validate-content.yml", "codeql.yml", "smoke.yml"]) {
    for (const [id, job] of Object.entries(jobsOf(read(file)))) {
      assert.match(job, /timeout-minutes: \d+/, `${file} job ${id} has a time limit`);
    }
  }
  assert.match(validate, /^concurrency:\n {2}group: validate-content-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true/m);
  assert.match(validate, /^ {2}push:\n {4}branches: \[main\]/m, "a branch with a pull request is checked once, not twice");
});

test("every action in every workflow is pinned to a full commit, and the CI workflows keep a read-only token by default", () => {
  for (const file of readdirSync(WORKFLOWS).filter((name) => name.endsWith(".yml"))) {
    for (const [, ref] of read(file).matchAll(/^\s*(?:- )?uses: (\S+)/gm)) {
      assert.match(ref, /@[0-9a-f]{40}$/, `${file}: ${ref} is pinned by commit`);
    }
  }
  for (const file of ["validate-content.yml", "codeql.yml", "smoke.yml"]) {
    assert.match(read(file), /^permissions:\n {2}contents: read\n/m, `${file} sets read-only permissions at the top`);
  }
});

test("the smoke workflow needs no secret, checks a deployed portal only when asked with an address, and never puts an input in a shell line", () => {
  const text = read("smoke.yml");
  const smoke = jobsOf(text);
  assert.ok(!/\$\{\{\s*secrets\./.test(text), "no secrets");
  for (const id of ["local", "container", "deployed"]) assert.ok(smoke[id], `${id} is a job`);
  assert.match(smoke.deployed, /if: github\.event_name == 'workflow_dispatch' && inputs\.url != ''/, "a deployed portal is checked only when someone gives its address");
  assert.match(smoke.local, /if: github\.event_name != 'workflow_dispatch' \|\| inputs\.url == ''/);
  assert.match(smoke.container, /continue-on-error: true/, "the image check reports without failing the run until it has proven itself");
  assert.match(smoke.container, /docker build -f portal\/Dockerfile/);
  assert.match(smoke.local, /--sign-in require/, "the portal with sign-in on is checked as locked");
  const runLines = text.split("\n").filter((line) => /^\s+run: /.test(line) || /^\s{10,}(?!-)/.test(line)).join("\n");
  assert.ok(!/\$\{\{\s*inputs\./.test(runLines.replace(/^\s*(SMOKE_\w+|if):.*$/gm, "")), "inputs reach the script through environment variables");
  assert.match(smoke.deployed, /SMOKE_URL: \$\{\{ inputs\.url \}\}/);
});

test("the CodeQL workflow needs no secret, writes only security events, and skips Dependabot's read-only token", () => {
  const text = read("codeql.yml");
  assert.ok(!/\$\{\{\s*secrets\./.test(text), "no secrets");
  assert.match(text, /security-events: write/);
  assert.match(text, /github\.actor != 'dependabot\[bot\]'/);
  for (const language of ["javascript-typescript", "python", "actions"]) assert.ok(text.includes(language), `${language} is analyzed`);
});
