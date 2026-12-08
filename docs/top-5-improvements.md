# Top 5 improvements

This page records how the five improvements in this branch were chosen, with the evidence behind each score, and what
each one changed. It is written for the owner: nothing here needs the code to be understood.

Method in one paragraph. A throwaway portal (port 3340, its own storage folder and its own user-data files, sign-in off,
loopback only) was built from `main` and measured with small Node scripts and a headless Chromium with network
throttling. Labs were built through `POST /api/lab-builder/generate`, exports through the export routes, and CPU time
was profiled with `node --cpu-prof`. GitHub was read through `gh` (workflow runs, pull requests, alerts). Nothing
touched port 3005, the real data folder, the owner's tenant, or Azure. Every number below came from this PC while three
other sessions were also running tests, so absolute times are pessimistic; the ratios are what matter.

## What was measured

| # | Area | Evidence | Number |
|---|------|----------|--------|
| E1 | CI | `gh run list` for `validate-content.yml` on `main` | 40 of the last 40 runs failed. The failing step is "Validate feature tour", so the portal tests, the syntax checks, the accuracy tests, the link check and `npm audit` were all skipped. |
| E2 | CI | Failing test in that step | "the companion download carries every new module" imports `portal/lib/capture/companion-zip.js`, which needs `archiver`; the workflow installs the portal's packages in a later step. |
| E3 | Dependencies | `gh pr list` | 19 open pull requests (17 Dependabot), all unmergeable because CI is red. Dependabot alerts are disabled and code scanning has no analysis. |
| E4 | Build and export | CPU profile of one 3-module build plus one ZIP export | 48 percent of all time was one native call, `open`, reached through `sha256OfFile` in `portal/lib/lab-builder/captured.js`. |
| E5 | Build and export | Read counter around the same run | 474 image reads for 17 distinct pictures: every picture was read, validated and hashed 38 times in one export; 14.4 s of the 17.0 s spent reading files. |
| E6 | Build and export | Timings through the portal | 3-module lab: build 6.5 s, ZIP export 24 s the first time and 2.8 s once the operating system had cached the files. 40-module lab: build 11.6 s, ZIP 16.0 s (11.4 MB). |
| E7 | Page load | Headless Chromium, cold cache | 1.67 MB over the wire in about 30 requests; 10.3 s to load on a 1.6 Mbps, 150 ms connection and 1.1 s on 20 Mbps. Nothing is compressed (no `Content-Encoding` on any response). |
| E8 | Page load | Response sizes | `index.html` 401 KB, `lab-builder-wizard.js` 255 KB, `app.js` 210 KB, `/api/lab-builder/features` 236 KB, a 40-module build response 1.0 MB, a 200-module build response 5.2 MB, `mermaid.min.js` 3.3 MB (loaded only when a diagram is shown). |
| E9 | Responsiveness | Timing `GET /api/labs` (called on every page load by `app.js`) | 1.3 s warm and 7.1 s cold, all on the one Node thread: `discoverLabs()` walks and stats every file under `labs/` synchronously. While it runs nothing else is answered, including `/healthz`. A repeat page load right after another one showed a first paint at 3.7 s instead of 0.7 s. |
| E10 | Operations | Read `server.js`, `infra/`, `docs/` | Graceful shutdown, a build queue, an export worker pool, error masking, soft delete and health probes already exist. There is no scripted way to check a deployed revision: the checks (health, title, sign-in enforced, headers) are done by hand after each `azd deploy`. |
| E11 | Security | Path traversal and id fuzz on 13 routes, header review, production licenses | All traversal attempts answered 400 or 404; headers present (CSP without script-src by design, nosniff, frame deny, no-referrer, HSTS when secure); all 166 production packages are MIT, BSD, Apache-2.0, ISC, BlueOak or MIT-0. `npm audit` could not be run from this PC (the npm advisory endpoint fails the TLS handshake), so it was not used as evidence. |
| E12 | Security | `gh api` secret scanning | 1 open alert (Azure AD application secret, `portal/.env.template`, June 2026 history). Reported to the coordinator separately; it needs the owner to rotate the secret in Entra. It is not a code change. |
| E13 | Reliability | 200-module lab (every catalog topic) | The PDF and ZIP exports fail with "JS heap out of memory" in the 384 MB export worker. A realistic 40-module lab exports fine in every format, so this only affects an unrealistic lab. |
| E14 | UX | Read `index.html` | The page title and the header still say "Provisioning Portal", and the page has no `h1`. |

## Ranked long list

Score = impact (1 to 5) x confidence (1 to 5) / (effort (1 to 5) + risk (1 to 5)). Impact is judged for a trainer who
builds a lab now and then and delivers it to customers.

| Rank | Candidate | Evidence | Impact | Conf. | Effort | Risk | Score | Decision |
|------|-----------|----------|--------|-------|--------|------|-------|----------|
| 1 | Keep the lab list from blocking the server | E9 | 3 | 5 | 1 | 1 | 7.5 | Chosen (4) |
| 2 | Repair CI so every gate runs, split it into parallel jobs, add CodeQL and grouped dependency updates | E1, E2, E3 | 5 | 4 | 2 | 1 | 6.7 | Chosen (1) |
| 3 | Read each screenshot once per build or export | E4, E5, E6 | 5 | 5 | 2 | 2 | 6.3 | Chosen (2) |
| 4 | A smoke test for a local or deployed portal (health, sign-in enforced, headers, compression), run by CI and by hand after a deploy | E10 | 4 | 4 | 2 | 1 | 5.3 | Chosen (5) |
| 5 | Compress responses and cache static files | E7, E8 | 4 | 5 | 2 | 2 | 5.0 | Chosen (3) |
| 6 | Say "Build hands-on Microsoft AI labs" instead of "Provisioning Portal", add an `h1` and a landmark | E14 | 2 | 4 | 1 | 2 | 2.7 | Left |
| 7 | "Verified against Microsoft Learn on <date>" on every export | needs `exporter.js`, `deliverable.js` | 4 | 3 | 3 | 3 | 2.0 | Blocked (off limits) |
| 8 | Structured request log (method, route, status, time) with ready-made Log Analytics queries and an error-rate alert | E10 | 3 | 3 | 3 | 2 | 1.8 | Left |
| 9 | Accessibility and contrast check in CI (axe in a headless browser) | E14, earlier audit | 2 | 3 | 3 | 2 | 1.2 | Left |
| 10 | Scale the export worker heap to the container's memory and say plainly when a lab is too large | E13 | 1 | 4 | 2 | 2 | 1.0 | Left |
| 11 | Return the lab text from `generate` only when asked | E8 | 2 | 3 | 3 | 3 | 1.0 | Left (compression removes most of the cost) |
| 12 | One "customer hand-off" ZIP | needs `exporter.js` | 3 | 2 | 4 | 3 | 0.9 | Blocked (off limits) |
| 13 | Link checker that pins the resolved address (DNS rebinding) | earlier audit S20 | 1 | 3 | 2 | 2 | 0.8 | Left |
| 14 | Rotate the Azure AD secret in the template's history | E12 | 5 | 2 | 1 | 1 | n/a | Owner action, reported |
| 15 | Enable Dependabot alerts and code scanning in the repository settings | E3 | 3 | 5 | 1 | 1 | n/a | Owner action (settings, not code) |

Already done by earlier sessions and so not candidates: sign-in and admin protection, data protection and recovery,
companion hardening, capture reliability, deck and document gates, Step 1 product cards, the PowerPoint theme step, the
build queue and cancel, the export worker pool, "Save as a new lab or replace" when editing a lab, and the sign-in-ended
notice. A lab preview and an estimate already exist (`POST /api/lab-builder/preview`).

## The five chosen

Independent of each other (different files), safe to ship, and together they speed up the two things a trainer waits
on (building and downloading), make the page open faster, protect the project from regressions, and make a deploy
checkable.

| Order | Improvement | Files | Why it ranks |
|-------|-------------|-------|--------------|
| 1 | CI that actually runs | `.github/workflows/`, `.github/dependabot.yml`, `docs/ci.md` | A red gate on 40 of 40 runs means no change has been checked on a clean machine for weeks, and 19 pull requests cannot be judged. One ordering fix un-breaks it; splitting it makes it faster to read. |
| 2 | One read per screenshot | `portal/lib/lab-builder/captured.js` | Removes about 85 percent of the time a ZIP export spends reading files, on every export and build. |
| 3 | Compression and static caching | `portal/lib/http-compression.js`, `portal/server.js` | A first visit drops from 1.67 MB to 0.38 MB; every build response and the feature catalog shrink 7 to 11 times. |
| 4 | A lab list that never blocks | `portal/lib/labs.js` | One page load no longer freezes every other request for 1 to 7 seconds. |
| 5 | A smoke test for a running portal | `scripts/smoke-portal.mjs`, a workflow, `docs/smoke-test.md` | Turns the manual post-deploy checks (including "sign-in is really enforced") into one command. |

## Results

Each section is filled in when the improvement lands, with the before and after numbers measured the same way.

### 1. CI that actually runs

Change: `.github/workflows/validate-content.yml` installs the portal's packages before the first step that imports portal
code, which is the one line that turns the run from red to checkable, and is split into six independent jobs (`validate`,
`portal tests`, `browser tests`, `tooling`, `reference links`, `dependency audit`) with time limits, a cancel of superseded
runs, one run per push instead of two, and the test log kept when a job fails. `.github/workflows/codeql.yml` adds code
scanning for JavaScript, Python and the workflows themselves (no secrets). `.github/dependabot.yml` groups minor and patch
updates so a week's updates are a handful of pull requests. `docs/ci.md` explains all of it and how to run each check here.
`portal/test/ci-workflow.test.js` pins the install order, the job split, the time limits, the pinned actions and the CodeQL
rules.

| What | Before | After |
|------|--------|-------|
| Runs of the gate on `main` since 18 November | 40 of 40 failed (last green: 17 November) | not provable from here: nothing is pushed |
| Checks that never ran in a failing run | 4 of 10 skipped (the portal tests and `npm audit`, the syntax checks, the accuracy tests, the link check) | all jobs are independent, so none is hidden by another |
| The previously failing step, run here with the runner's conditions | 412 passed, 1 failed ("the companion download carries every new module") | 413 passed, 0 failed, 185 skipped |
| Open Dependabot pull requests that CI cannot judge | 19 | grouped from now on; the open ones need `@dependabot rebase` |
| Code scanning | none | CodeQL on push, pull request and weekly |

A second finding on the way: a portal test file that needs Playwright fails instead of skipping when Playwright is not
installed (its `before` hook calls `t.skip()`, which skips the hook, not the tests). `ai-wizard-browser.test.js` alone fails
all 11 tests on a machine without Playwright, which is what a GitHub runner is. Fixing the install order alone would have
turned the first real run of the portal suite red for that reason, so the 26 files that import Playwright run in their own
`browser tests` job (Playwright and Chromium installed there, `continue-on-error` until it has been green a few times) and
`portal tests` runs the rest. The files are chosen by what they import, so a new browser test needs no workflow edit.

What could not be verified: the workflows themselves on a GitHub runner (the YAML parses, every action is pinned by commit,
every shell block passes `bash -n`, and the previously failing step was run locally under the runner's conditions), and the
portal suite on Linux, which has not run on a runner since 17 November. See `docs/ci.md`.

### 2. One read per screenshot

Change: `portal/lib/lab-builder/captured.js` keeps what it learns about a picture (is it a real screenshot, and its SHA-256)
against the file's size, modified time and file id. A repeat question about the same picture costs one `stat` instead of
a read, a decode and a hash. A file changed in the last 250 ms is never kept, so two quick writes that leave the same size
and time can never serve a stale answer. Nothing else changed: the same functions return the same answers.

Measured the same way before (`main`) and after, building a 3-module lab and exporting the all-formats ZIP twice, on a PC
that was running a full test suite and two other sessions at the same time (so the wall times are pessimistic; the read
counts are exact):

| What | Before | After |
|------|--------|-------|
| Picture reads in one ZIP export (17 distinct pictures) | 474 | 53 |
| All file reads in one ZIP export | 883 | 462 |
| Time spent reading pictures | 15.4 s and 10.9 s (two runs) | 0.03 s and 0.9 s |
| ZIP export, first run, wall time | 32.1 s and 46.5 s | 11.1 s and 8.9 s |
| ZIP export, second run, wall time | 36.2 s and 26.8 s | 15.5 s and 5.8 s |

The time was spent waiting for the operating system to open files (each open was about 30 ms here, which is typical of
real-time virus scanning on a Windows PC), not on the processor, so the saving is largest on a Windows computer and
smaller on the Linux container, where an open is cheap. On both, the repeated decode and hash work is gone.
Tests: `portal/test/captured-memo.test.js` (a picture is read once however often it is asked about, a changed picture is
read again even at the same size, a very new or future-dated picture is never kept).

### 3. Compression and static caching

Change: `portal/lib/http-compression.js` (no new package; it uses `node:zlib`) and three lines in `portal/server.js`.
Text, JSON and script answers sent in one piece are compressed off the main thread (Brotli if the browser accepts it, gzip
otherwise). The page, its scripts and styles are compressed once and kept in memory against the file's size and time, so a
repeat visit costs one `stat` and a 304. Pictures, PDF, Word, PowerPoint and ZIP files, streams, range requests, HEAD
answers and anything already encoded are left exactly as they were. The vendored diagram library and the theme sample
pictures may now be kept by the browser for an hour; pages and scripts are still checked on every visit, as before.
`PORTAL_COMPRESSION=off` turns it all off.

Measured against a throwaway portal built from `main` and from this branch (bytes actually sent):

| What | Before | After |
|------|--------|-------|
| `index.html` | 401 KB | 60 KB |
| `app.js` | 210 KB | 45 KB |
| `lab-builder-wizard.js` | 255 KB | 59 KB |
| `screenshot-center.js` + `generated-labs.js` | 267 KB | 60 KB |
| `GET /api/lab-builder/features` | 236 KB | 34 KB |
| `vendor/mermaid.min.js` (loaded only when a diagram shows) | 3.3 MB | 778 KB |
| First visit, everything the page loads (33 requests) | 1.67 MB | 0.38 MB |
| First visit on a 1.6 Mbps, 150 ms connection | 10.3 s | 2.8 s |
| First visit on a 20 Mbps, 40 ms connection | 1.09 s | 0.70 s |

A 40-module build answers with 1.07 MB of JSON, which now travels as 103 KB (10.7 times smaller; a 200-module lab answers with 5.2 MB).
The first request after the portal starts pays a one-time compression (about 0.3 to 0.6 s for the page, 1.5 s for the diagram
library) and every later request is served from memory. Tests: `portal/test/http-compression.test.js` (negotiation, what is and
is not compressed, 304 and HEAD and range behavior, escapes and hidden files fall through, a changed file is re-compressed, and the
real server's headers).

### 4. A lab list that never blocks

Change: `portal/lib/labs.js` has an asynchronous scan (`listLabs`, `refreshLabs`) that returns exactly the same entries as the
old blocking one (a test compares them for the 40 real labs and for odd folders), reads files in between other requests, and
keeps its answer for 30 seconds (`PORTAL_LABS_CACHE_MS`; `0` scans every time). An older answer is returned at once while a new
scan runs in the background, and the server reads the list once at start so the first page load finds it ready.
`discoverLabs()` (still used by the validator, the email route and the step checker) answers from the same cache.

Measured with a 15 ms `/healthz` probe running while `/api/labs` was called (three rounds each, `main` and this branch):

| What | Before | After |
|------|--------|-------|
| `GET /api/labs` | 216 to 955 ms warm (1.3 s and 7.1 s on the first runs) | 2 to 11 ms |
| Slowest `/healthz` answer while it ran | 237 to 975 ms (it waited for the whole scan) | 4 to 68 ms |

Every page load calls `/api/labs`, so on the deployed portal (half a processor) one visitor's page load no longer stalls
everyone else's request, a build's progress poll, or the platform's health probe. Tests: `portal/test/labs-list.test.js`.

### 5. A smoke test for a running portal

Change: `scripts/smoke-portal.mjs` (no package; `npm run smoke -- <address>`) runs 11 read-only checks against a portal on this
computer or a deployed one: it answers, storage is writable and the Blob copy is healthy, an anonymous caller is refused (or the
portal says honestly that it is open), the administrator areas and the companion routes refuse a stranger, the page loads with the
right title, security headers are set, answers are compressed, scripts revalidate with a 304, and errors do not leak a path or a
stack. `--wait` rides out the one to two minutes a new revision needs. `.github/workflows/smoke.yml` runs it on a runner against the
portal started with Node (open, then with Container Apps sign-in) and against the real `portal/Dockerfile` image, and can be started by
hand with an address to check a deployed portal (anonymous, no secret). `docs/smoke-test.md` explains each check and what to do when it fails;
the sign-in runbook points to it.

| What | Before | After |
|------|--------|-------|
| Checking a revision after `azd deploy` | by hand: five `curl` commands from the runbook plus a look at the page title | `npm run smoke -- $fqdn --sign-in require --wait 120`, one exit code |
| Would an open portal be noticed? | only if someone remembered to run the `curl` for `/api/labs` | yes: with `--sign-in require` the check fails with "open to anyone who has its address" |
| Run against the open throwaway portal with `--sign-in require` | n/a | 3 failures (sign-in enforced, sign-in mode, administrator areas), exit 1 |
| Run against the portal built from `main` (no compression) | n/a | 1 warning: "the page was sent without compression" |
| Run against this branch's portal | n/a | all pass; sign-in reported as a warning because it is open on purpose |

Tests: `portal/test/smoke-portal.test.js` starts the real portal twice (open, and behind the Container Apps sign-in mode) and uses stub
servers for the broken cases (wrong title, no headers, open API, a leaking error, a redirect to the Microsoft sign-in page, a portal that
is down), and checks the exit codes. What could not be verified: the workflow on a GitHub runner, and the `container` job (no Docker on
this PC; it reports without failing the run until it has been green a few times).

## Verification of the whole branch

| Check | Result |
|-------|--------|
| `node --check` on every JS and MJS file touched | clean |
| `python validate_labs.py` | PASS |
| New and changed tests | `captured-memo` 4/4, `http-compression` 8/8, `labs-list` 6/6, `ci-workflow` 8/8, `smoke-portal` 6/6 |
| Full portal suite, Playwright installed, 4 test files at a time (this PC was at 100 percent CPU from many sessions) | 2392 tests, 2343 passed, 3 skipped, 46 failed in 52.8 minutes |
| Those 46 failures | all in 19 files that start a server or a browser and wait 15 to 60 seconds for it: every file passed when run alone (17 on the first run, `capture-keep-browser` and `container-readiness` on the third); none touches code changed here |

The deck and document gates (`check-deck-design`, `check-lab-document`, `validate-office`) were not run: nothing that feeds them changed.

## What is left

The rows marked Left in the long list, and the two owner actions (rotate the secret; turn on Dependabot alerts and code
scanning). Rows 7 and 12 need files that three other sessions are changing now; the exact change is a small stamp
function called from `exporter.js` and `deliverable.js`, and can be done after those sessions merge.

Also left, found while measuring: the first lab build of a session still takes 6 to 12 seconds for a small lab (file reads and
the Learn client dominate; no single hot spot as clear as the picture reads), a lab of every catalog topic (200 modules) runs
out of memory in the 384 MB export worker for PDF and ZIP (a realistic 40-module lab exports fine in every format), and the
portal suite has not run on a Linux runner since 17 November (see `docs/ci.md`).
