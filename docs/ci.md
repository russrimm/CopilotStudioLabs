# Continuous integration

What runs on GitHub when a change is pushed to `main` or a pull request is opened, how to read it, and how to run the
same checks on this computer. None of it needs a secret.

## Why this page exists

Before this change the one CI workflow (`validate-content.yml`) was red on every run since 18 November 2026 (the merge that
added the autonomous capture work, `d0ae39f`): 40 of the last 40 runs on `main`, and every Dependabot pull request. The
last green run was 17 November. The workflow was one long job, and its "Validate feature tour" step ran a capture-tool test
that imports portal code (`archiver`) before the step that installed the portal's packages. The step failed, so the
portal's test suite, the syntax checks, the accuracy tool's tests, the reference link check and the `npm audit` never ran
for three weeks. A red build that never changes tells nobody anything, so nothing was being checked on a clean machine.

The fix is one line (install the portal's packages first). The rest of the change keeps it from happening again: the
work is split into independent jobs, so one slow or red job never hides another, and a test
(`portal/test/ci-workflow.test.js`) pins the order, the time limits and the split.

## The jobs

| Job | What it checks | Needs the network | Time limit |
|-----|----------------|-------------------|------------|
| `validate` | Lab structure and links (Python), the template setup, the offline lab builder, a generated lab against the Python lab checks, screenshot manifests, the feature tour and the capture tool's own tests | No | 20 minutes |
| `portal tests` | The portal's test suite except the files that drive a browser, three test files at a time, with live link checks off and every test process given its own empty user-data files. The log is kept for 7 days when the job fails | No | 45 minutes |
| `browser tests` | The portal's tests that open the portal in headless Chromium (wizard, Screenshot Center, contrast), two files at a time, after installing Playwright and Chromium. It reports but does not fail the run (`continue-on-error`) until it has been green a few times | No | 45 minutes |
| `tooling` | `node --check` on the tools and the portal's server, and the accuracy tool's tests | No | 15 minutes |
| `reference links` | Every link the labs cite. A broken Microsoft Learn link fails the job; a broken third-party link is only a warning. It does not check search drift (see below): that runs monthly | Yes | 15 minutes |
| `dependency audit` | `npm audit --omit=dev --audit-level=high` for the packages the deployed portal ships | Yes | 10 minutes |

A push to `main` and a pull request each start one run. A newer push to the same branch cancels a run that is still
going. `workflow_dispatch` lets you start a run by hand from the Actions tab.

Why the browser tests are a separate job: a portal test file that needs Playwright does not skip when Playwright is missing,
it fails (its `before` hook calls `t.skip()`, which skips the hook, not the tests; the repository's own notes describe this).
Run without Playwright, as a GitHub runner does, `ai-wizard-browser.test.js` alone fails all 11 of its tests. The two jobs
choose their files by what a file imports (`screenshot-capture/node_modules` or `"playwright"`), 26 files at the time of
writing, so a new browser test lands in the right job without anyone editing the workflow.

## CodeQL

`.github/workflows/codeql.yml` analyzes JavaScript, Python and the workflows themselves on every push to `main`, every
pull request, and weekly. Results appear under Security, Code scanning. It skips Dependabot's own pull requests (their
token is read-only and cannot upload results). If you ever switch on GitHub's "default setup" for code scanning, turn this
workflow off first, or the same code is analyzed twice.

## Smoke test

`.github/workflows/smoke.yml` starts the portal on a runner the way Azure runs it and checks it with
`scripts/smoke-portal.mjs`: once open on a loopback address, once with the Container Apps sign-in mode (a stranger must be
refused), and once as the real `portal/Dockerfile` image (that job reports without failing the run until it has been green a
few times). From the Actions tab you can also start it with an address to check a portal that is already deployed. See
[`smoke-test.md`](smoke-test.md).

## Dependency updates

`.github/dependabot.yml` now groups minor and patch updates, one pull request per folder and week, and leaves major
updates as their own pull requests. That turns a week of single-package pull requests into a handful, each judged by the
same run. Existing Dependabot pull requests need a new run now that CI works: comment `@dependabot rebase` on each, or
close the ones the grouped pull requests replace.

## Run the same checks here

From the repository root, with the portal's packages installed (`cd portal && npm ci`):

```bash
python -m unittest scripts/test_validate_labs.py && python validate_labs.py
node setup.js --dry-run
node tools/feature-tour/build.mjs --check
node --test "tools/feature-tour/test/*.test.mjs"
node --test "tools/screenshot-capture/test/*.test.mjs"   # skips the real-browser tests when Playwright is not installed
```

From `portal/` (the suite takes 10 to 40 minutes depending on how busy the computer is). On this computer Playwright is
installed, so a plain run includes the browser tests:

```bash
LAB_BUILDER_LINK_CHECK=off node --import ./test/setup-isolate-user-products.mjs --test --test-concurrency=3 --test-timeout=900000 "test/*.test.js"
```

To run exactly what the `portal tests` job runs (no browser files), use the same file filter as the workflow:

```bash
files=$(grep -L -E 'screenshot-capture.{0,10}node_modules|"playwright"' test/*.test.js)
LAB_BUILDER_LINK_CHECK=off node --import ./test/setup-isolate-user-products.mjs --test --test-concurrency=3 $files
```

On Windows PowerShell set `$env:LAB_BUILDER_LINK_CHECK = "off"` first. The `tooling` job's syntax step is the `node --check`
list in `validate-content.yml`.

## Tests that fail only under load

A few timing-sensitive browser tests fail when the computer is busy and pass when run alone: `capture-share`,
`concurrency-primitives`, `lab-builder-two-people-browser`, `screenshot-center-pills-browser`,
`screenshot-center-pictures-browser`, `btn-primary-contrast-browser`,
`lab-builder-topics-step-browser` and `server-boot`. If one of them fails on GitHub, run that one file alone before
treating it as a regression. A runner with four processors is far less loaded than a working PC, so this is expected to be rare.

Some of what looked like load on this computer was a port collision: browser test files that scanned the same range for a
free port (for example `ai-wizard-browser` and `btn-primary-contrast-browser`, both from 3204) each started a portal on the
same port when the runner started them together, and one file then talked to the other file's portal. Every browser test
file now takes its port from `portal/test/fixtures/free-port.mjs`, which asks the operating system. A new test file must do
the same.

## What the first runs on a real runner found

| Finding | Cause | Fix |
|---|---|---|
| `persistent-storage-config`: 403 requests counted 6 or 7, not 4 | The test stopped the portal with a polite signal; on Linux the portal then shut down gracefully and kept listing | The test stops the process hard and waits for it |
| Leftover `export-*.zip.blob-tmp-export` after a failed build | The staging file was deleted before its write stream had finished opening | `render-worker.js` waits for the stream to close first (a real leak, also on Windows) |
| `pptx-title-fit`: a Check your work card ended below the footer | The card grid was sized from a fixed slide top, not from where the title ended | `lab-deck-lab.js` sizes it from the real top |
| `lab-builder-product-scopes-browser`: Add as a product button 26 px tall | No minimum height, so the font set decided (28 px or more with Segoe UI) | `min-height: 32px` in `index.html` |
| Browser tests: timeouts and connection refused | The port collision above | `free-port.mjs` |
| `npm audit`: high severity in `minimatch` 7.4.0 to 11.0.7 | The lockfile held 11.0.5 (reached through `archiver`) although the override allowed 11.0.11 | Lockfile bumped to 11.0.11 |
| `reference links`: 2 new drift warnings | See the next section | Lab text fixed |
| `ai-wizard-browser`: Review step never shown (a 20 s timeout in a different test each run, always at 390 wide) | Loading a saved lab asked for the catalog twice (the page and the loader), and the later answer drew the page again and asked for a new recommendation, which replaced the loader's own; the wizard stayed on Topics. Needs a slow answer, so a busy runner shows it and a fast PC does not (reproduced by delaying the two requests) | One catalog request shared by every caller, and a recommendation request that a newer one replaced now waits for the newer one (`lab-builder-wizard.js`); `lab-builder-load-race-browser.test.js` fails without it |
| `screenshot-center-pictures-browser`: "still a modal dialog" once in five runs | Not reproduced in six runs on one CPU. The test asked a locator that had found the old viewer dialog and evaluated after the panel replaced it, so it could read a dialog that was no longer in the page | The test waits for the redraw, then asks in the page itself |
| `capture-keep-browser`: waits 30 s for a "Show kept pictures" button that never appears (4 of the 8 runs of the browser job finished on `main` on 8 December, always this one test; 6 of 10 runs on a busy PC) | Not load. The Screenshot Center drew its Kept pictures panel from the status the page already had ("0 kept") and, when the fresh status arrived, redrew only if the connection to the capture computer had changed, so the panel kept showing "Check for kept pictures" after a lab was deleted. Deleting a lab also did not make the status stale | The refresh redraws when the shared-library numbers changed, and deleting a lab (or replacing one with a rebuild) forgets the status (`screenshot-center.js`, `screenshot-center-jobs.js`, `generated-labs.js`, `app.js`). The test waits for the numbers before touching the panel. Two unit tests in `screenshot-center-ui.test.js` fail without the fix; 14 of 14 runs of the browser test pass |

### When the monthly audit reports new drift

Drift is checked once a month, by `.github/workflows/monthly-lab-accuracy.yml` (`check-accuracy.mjs --drift-baseline=drift-baseline.json`),
not on every push. The `reference links` job runs `--strict` only, so a change in Learn's search ranking can no longer turn a
push red (it did, twice in four pushes to `main`, for labs 20 and 08). The monthly run opens or updates one tracking issue.

The audit searches Microsoft Learn with the lab's product and first three tags, three times, and warns when none of the pages
the lab cites appears in the results. The warning is about search ranking, not about a broken link: look at what Learn
ranks first, and open those pages. If a ranked page is relevant, the lab was missing it: cite it (lab 32 gained the
Microsoft 365 Agents SDK page, which also states that the client library supports only the standard harness, and the
mobile and custom app page; lab 10 gained the page that explains the reaction and comment drill-down). Only when the cited
pages are the right ones and a broad search simply favors other pages, add the lab to `tools/lab-accuracy/drift-baseline.json`
with a reason and set `verifiedAt`. Do not add a lab to the baseline to turn the report green.

## What changed in this repository to make it green

Verified on this computer by running the previously failing step with the portal's packages installed and no capture-tool
packages, the same as the runner: 598 tests, 413 passed, 0 failed, 185 skipped (the browser tests). Before, the same step
reported 412 passed and 1 failed (`the companion download carries every new module`).

Not verified, and the honest limit: the workflow itself could not be run on a GitHub runner from here (nothing is pushed), and
the portal's test suite has not run on a runner since 17 November. Three weeks of changes have landed since, and the suite is
written for Windows first, so the first run after this is merged is the real proof. If `portal tests` or any other job that
never ran before fails for a reason that is not in this list, fix that test (or mark it Windows-only with `skip:`), without
changing the other jobs. `browser tests` is allowed to stay red for a while by design.

## Owner actions in the repository settings

These are settings, not code, so they cannot be set from a branch:

1. Settings, Code security: turn on Dependabot alerts (they are off) and, if you want, Dependabot security updates.
2. Settings, Branches: once `validate`, `portal tests` and `tooling` have been green a few times, require them on `main`.
   Do not require `reference links` (it depends on Microsoft Learn being up) or `browser tests` yet. The one failure that kept
   the browser job red (`capture-keep-browser`, 4 of 8 runs on 8 December) is fixed in this branch, so the three green runs
   in a row can start counting from the first run after it is merged.
   `browser tests` has one rule: when it has been green three runs in a row on `main`, delete its `continue-on-error: true`
   line in `.github/workflows/validate-content.yml` and the matching `continue-on-error` assertion in
   `portal/test/ci-workflow.test.js` in the same change, then require it. Until then it reports without failing the run.
3. Secret scanning shows one open alert (an Azure AD application secret in the history of `portal/.env.template`).
   Rotate that secret in Entra, then close the alert as revoked.
