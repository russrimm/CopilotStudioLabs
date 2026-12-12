# Top 5 improvements, round 2

This page records how the five improvements in this round were chosen, with the evidence behind each score, and what each
one changed. It is written for the owner: nothing here needs the code to be understood. Round 1 (CI repair, one read per
screenshot, compression, an asynchronous lab list, a smoke test) is in `docs/top-5-improvements.md` and is not repeated.

Method in one paragraph. Everything was measured on this PC, from a copy of `main`, using the tools already in the repo.
The owner's 75 generated labs were copied to a temporary folder and read there (the real folder was never opened for
writing). New labs were built through a throwaway portal (loopback address, its own storage folder, sign-in off, its own
user-data files), exported as the all-formats ZIP, and checked with the document checker, the deck checker and the Office
validator. A headless browser looked at the page in light and dark at desktop and phone width. GitHub was read through
`gh`. Nothing touched port 3005, the owner's labs, the screenshot companion, the demo tenant or a signed-in site. This PC
was running at 100 percent CPU for the whole session (hundreds of other node processes), so times are pessimistic and
counts are what matter.

## What was measured

| # | Area | Evidence | Number |
|---|------|----------|--------|
| E1 | Lab gate | `lab-gate.mjs --json` over a copy of the owner's 75 labs (72 of them built on 8 December) | 74 almost ready, 1 not ready. Findings by number of labs: not rehearsed 75, pending pictures 65 (492 pictures), generic troubleshooting 61 (78 modules), catalog steps share 60, harness not recorded 52 (350 pictures), not confirmed 25, long title 9, unverified 4, stale build 2. Anything at gap level: one lab (the one that mixes a weather service and a Dataverse table into a SharePoint module). |
| E2 | Word documents | `check-lab-document.mjs --no-sections` over the 29 Word, PDF and HTML files of an exported Agent Builder lab | 25 pass. Four Word files fail: the Administrator setup guide (7 problems), the Prerequisites checklist (6), the Send to Customer checklist (6) and a generated sample file, `process-guides.docx` (10). The failures are the same in all of them: the Heading 2, 3 and 4 styles have no keep-with-next, and 3 or 4 tables have no repeating header row. The PDF and HTML versions of the same guides pass. |
| E3 | Decks | `check-deck-design.mjs --strict` over the same export | The five training decks score 95 to 100 and pass. The four module slide decks pass at 100 when scored as lab decks. `Lab Overview.pptx` scores 75 of 100 and fails 8 rules: missing roles (verify, sources), repeated titles ("Solution Architecture" five times, "Overview" twice, "Cleanup" three times), label titles instead of action titles, three slides in a row with one layout, 6 mostly blank slides, one slide under 20 words, 28 slides with under 120 words of notes, text cut with an ellipsis on 3 slides. The deck is a 30-slide mechanical copy of the lab's own headings. |
| E4 | Decks | Slide footers read from the module decks | The cover footer of a module deck is cut in the middle of the step name ("Evidence: Agent Builder lab • Step 1 — Build your first agent in Agent", missing "Builder"). The limit is about 75 characters. |
| E5 | Office files | `validate-office.mjs` on the 22 exported Word and PowerPoint files | All 22 pass all three layers, including the real desktop Word and PowerPoint opening them. File validity is not a problem. |
| E6 | Lab titles | Titles of the owner's 75 labs | 9 are longer than the gate's 110-character limit: 111 to 255 characters. Four are exactly 117 (the Microsoft Copilot harness suffix), two repeat the product phrase ("for Microsoft 365 Copilot — Agent Builder and declarative agents for Microsoft 365 Copilot"), and two list every product (198 and 255 characters). |
| E7 | Learn content | A scan of 449 topics that exist only on Microsoft Learn (six product lists). A sample of 112 modules (every fourth topic) was built with Learn on. | 72 modules took their steps from a Learn page, 40 fell back to the "read the article" placeholder. 13 of the 72 had a confidence under 0.60 (the floor is 0.34). Reading the steps of the lowest ones: planning advice shown as numbered clicks ("Define isolation boundaries", confidence 0.368), a Dataverse skill call under "Add knowledge sources" (0.399), an unrelated storage section under "Rate limits" (0.471), a schema reference page that turns into Copilot Studio clicks (0.451). 4 of the 72 had developer steps; 3 of those are real developer topics (Visual Studio Code toolkits), 1 is wrong (curl and a bearer token under "Add knowledge sources to your declarative agent"). |
| E8 | Learn content | The owner's labs | Only 5 of 471 modules (1 percent, in 4 labs) are Learn-only topics, so the owner's current labs are barely touched; the wizard's first screen is a Learn topic search, so that path is the one new labs will use. 149 of the other 466 modules (32 percent) use the curated steps. |
| E9 | CI | Job results of the last 14 `validate-content` runs on `main` | Every job is green except the browser job, which failed in 4 of the 8 runs it finished (and one portal test failed once). All four browser failures are the same single test (`capture-keep-browser`, "the delete confirmation says what happens to the pictures...") at 35 to 37 seconds: it waits for a "Show kept pictures" button that never appears. The job is marked non-blocking because of this. |
| E10 | CI and page | Reproduced the failure here | The same test failed in 2 of 4 runs on this PC. A diagnostic copy of the test showed the page's own status said "2 pictures kept" while the panel on screen still said "Check for kept pictures": the panel was drawn from an older status and never redrawn. |
| E11 | Page | A headless browser, four combinations (desktop and phone, light and dark) | No script errors, every control has a name, every field has a label, no horizontal scroll at 390 px, 0 of 120 text elements under the contrast minimum, loads in 0.9 to 1.3 s. The page has no `h1` and two controls under 24 px. The header still reads "Provisioning Portal". |
| E12 | Build report | QA result of the built lab | The QA score is 98 with one failing check on every build: "No repeated paragraphs". The repeats it counts are the lab's own structural labels ("What you should see. After the last numbered step:" 324 extra times in 70 labs, a "Microsoft Learn reference" line after each quiz). The "In your scenario" boilerplate named in the brief repeats in only 6 labs now. |
| E13 | Operations | Portal output after builds, exports and a smoke test | The portal prints nothing per request; only start-up lines and errors. A failure report from a trainer cannot be matched to a route, a time or a duration. |
| E14 | Baseline | Repo checks before any change | `validate_labs.py` PASS, `feature-tour:check` up to date, `npm run lab-gate` 40 labs 0 gaps. |
| E15 | Build and export speed | A 4-module Agent Builder lab with Learn on | Build 5.7 s, ZIP export 5.5 s (1.8 MB). A 112-module Learn scan built in about 90 s. Speed is not a problem. |

## Ranked long list

Score = impact (1 to 5) x confidence (1 to 5) / (effort (1 to 5) + risk (1 to 5)). Impact is how much a trainer who builds
labs and delivers them to customers gains: the number of customer-facing outputs that change counts most.

| Rank | Candidate | Evidence | Impact | Conf. | Effort | Risk | Score | Decision |
|------|-----------|----------|--------|-------|--------|------|-------|----------|
| 1 | Word guides pass the document checker (heading keep-with-next, header rows) | E2 | 3 | 5 | 2 | 1 | 5.0 | Chosen (2) |
| 2 | Fix the stale Screenshot Center numbers that fail the browser job half the time | E9, E10 | 3 | 5 | 2 | 1 | 5.0 | Chosen (1) |
| 3 | Learn-derived steps: refuse a wrong, conceptual or developer section | E7, E8 | 3 | 4 | 2 | 2 | 3.0 | Chosen (3) |
| 4 | The Lab Overview deck meets the deck standard (75 of 100 now) | E3 | 5 | 4 | 4 | 3 | 2.9 | Chosen (5) |
| 5 | Lab titles and footers that fit (9 labs over 110 characters, a cut cover footer) | E4, E6 | 2 | 4 | 2 | 1 | 2.7 | Chosen (4) |
| 6 | The QA "repeated paragraphs" check counts structural labels | E12 | 1 | 5 | 1 | 1 | 2.5 | Left (changes no output) |
| 7 | A page `h1`, a plain tagline instead of "Provisioning Portal", larger small controls | E11 | 1 | 4 | 1 | 1 | 2.0 | Left |
| 8 | A request log (method, route, status, time) with ready-made queries | E13 | 3 | 3 | 3 | 2 | 1.8 | Left |
| 9 | Module-specific troubleshooting for the 78 modules with only generic tips | E1 | 3 | 3 | 4 | 2 | 1.5 | Left (needs content that Learn does not carry; nothing may be invented) |
| 10 | Export of a 200-module lab runs out of memory (from round 1) | round 1 | 1 | 4 | 2 | 2 | 1.0 | Left (a realistic lab is 4 to 40 modules) |
| 11 | Check the 149 curated modules against live Learn pages again | E8 | 3 | 2 | 5 | 2 | 0.9 | Left |
| 12 | Make the browser CI job required | E9 | n/a | n/a | n/a | n/a | n/a | Follows row 2; see "What is left" |
| 13 | Record the harness for 350 old pictures, capture 492 pending pictures | E1 | n/a | n/a | n/a | n/a | n/a | Owner action (captured on the owner's computer) |
| 14 | Dependabot pull requests that fail CI | gh | n/a | n/a | n/a | n/a | n/a | Owner action (`@dependabot rebase` once this lands) |

Rows 6 and 7 are cheap but change nothing a customer or learner sees, so their impact is 1; they stay on the list for a
later round. Row 5 is the fifth pick because it fixes something every customer sees (a 255-character title on a cover and
in a file name) and shares one root cause with the cut footer.

Not candidates because they are already done or measured fine: sign-in and administrator protection, the lab gate's
readiness rules, Office file validity (E5), compression, the smoke test, page accessibility basics (E11), and build and
export speed (E15).

## The five chosen

| Order | Improvement | Where | Why it ranks |
|-------|-------------|-------|--------------|
| 1 | A browser test that stops failing, because the page shows current numbers | `portal/public/screenshot-center*.js`, `portal/public/generated-labs.js`, `docs/ci.md` | Fixes a real stale-screen bug and removes the only thing keeping the browser job non-blocking. |
| 2 | Word guides that pass the owner's document checker | `portal/lib/lab-builder/docx-builder.js` and the guide builders | The administrator guide, the prerequisites checklist and the Send to Customer checklist go to the customer; they fail the owner's own checker today. |
| 3 | Learn-derived steps that are refused when they are the wrong section | `portal/lib/lab-builder/steps.js` | A wrong step list is worse than an honest "read the article" line, and Learn topics are the first thing the wizard offers. |
| 4 | Lab titles and cover footers that fit | `portal/lib/lab-builder/planner.js`, `module-names.js`, the deck footer code | The title is on every cover, header, folder name and list. |
| 5 | A Lab Overview deck built to the deck standard | the overview deck builder | The first deck in every ZIP fails the owner's own strict check with 8 failures. |

## Results

Each section is filled in when the improvement lands, with the before and after numbers measured the same way.

### 1. A browser test that stops failing, because the page shows current numbers

Change: the Screenshot Center drew its Kept pictures panel from the capture status the page already held, and when a fresh
status arrived it redrew only if the connection to the capture computer had changed. After a lab was deleted (which keeps
its pictures for 90 days) the panel therefore went on saying "Check for kept pictures" with no count, and the next click
target the test looked for ("Show kept pictures") never appeared. Now a refresh that finds different shared-library numbers
draws them (`scLibrarySignature` in `screenshot-center-jobs.js`, used by `scEnsureSetup` in `screenshot-center.js`), and
deleting a lab or replacing one with a rebuild forgets the status at once (`scForgetStatus`, called from `generated-labs.js`
and `app.js`). This is a real, if small, stale-screen bug for the owner as well as the cause of the red browser job.

| What | Before | After |
|------|--------|-------|
| `capture-keep-browser` on `main` in CI (browser job runs that finished since 8 December 10:51) | failed 4 of 8, always the same test, always waiting 30 s for "Show kept pictures" | not provable from here: nothing is pushed |
| The same test run alone on this PC, same load | failed 6 of 10 runs (and 2 of 4 earlier) | passed 14 of 14 runs |
| What the panel said after deleting a lab, with the status 3 s old | "Check for kept pictures", no count | "2 pictures kept." and "Show kept pictures" |
| Unit tests that fail without the fix | n/a | 2 (`screenshot-center-ui.test.js`: the redraw on changed numbers and unchanged numbers not redrawn, and the two callers that forget the status) |

One more thing the repeated runs showed: with the panel now redrawn when the numbers arrive, the browser test touched the old
panel in the moment it was replaced (1 failure in 14 runs, "Element is not attached to the DOM"). The test now waits for the
numbers ("2 pictures kept.") before it touches the panel, which is the settled state a person sees too.

Tests: `portal/test/screenshot-center-ui.test.js` (two new tests), `portal/test/capture-keep-browser.test.js` (waits for the
numbers). Neighbors that were run: the other Screenshot Center unit and browser tests, `readiness-hub`, `accessibility`,
`generated-labs-management`: two batches of 241 and 141 tests, 0 failures. The workflow's `continue-on-error` is not changed here: it needs three green
runs in a row on a real runner first (see `docs/ci.md`).

### 2. Word guides that pass the owner's document checker

Change: the checker's rules are the owner's own (`docs/lab-document-style.md`): every Word heading level keeps with the
paragraph after it, and every table has a repeating header row. The Administrator setup guide, the Prerequisites checklist
and the Send to Customer copy of it (all written by `admin-guide-docx.js` and `prereq-checklist-docx.js`) broke both: they
defined only Heading 1, and they drew the cover facts (Products, Audience, Date), the "How to use" and "Good to know" boxes
and the sign-off line as header-less tables used for layout. Now the cover facts are plain lines, the boxes are one tinted,
outlined run of paragraphs (Word draws them as one box, and the box never splits across pages), the sign-off is a small form
(field names as a header row, an empty row to write in), a walkthrough title is a real Heading 2, and Heading 2 to 4 exist with
keep-with-next (`guide-docx-styles.js`, shared by the two builders). The PDF and web page versions were already clean and are
unchanged.

| What | Before | After |
|------|--------|-------|
| Files passing `check-lab-document.mjs --no-sections` in the exported Agent Builder lab (29 Word, PDF, HTML files) | 25 of 29 | 28 of 29 |
| Administrator setup guide.docx | 7 findings (3 heading styles, 4 header-less tables) | 0 |
| Prerequisites checklist.docx | 6 findings | 0 |
| Send to Customer - Prerequisites Checklist.docx | 6 findings | 0 |
| `validate-office.mjs` (strict, Open XML SDK, real Word) on the two rewritten files | pass | pass |
| Pages rendered through hidden Word, before and after | | the cover, boxes and tables look the same (the boxes keep their tint and outline); the cover facts now line up with the title; the sign-off is a ruled form |
| Tests that fail without the change | n/a | 2 (`admin-setup-guide.test.js`, `prerequisites-checklist.test.js`) |

The one file still reported is the generated sample file `process-guides.docx`. It is not a lab document: it is the Word file a
learner puts in a SharePoint library as agent knowledge, so it deliberately has no running header, no page number and no
styles, and it is left alone rather than risk how an agent reads it. Run the checker on the guides, not on `sample-files/`.
Neighbors run: `lab-document-style`, `lab-pdf`, `brand-profiles`, `html-fragments`, `office-export-validity`, the two
training-readiness tests that open the guide, and the two guide test files: 136 tests, 0 failures.

### 3. Learn-derived steps that are refused when they are the wrong section

Change: a Learn-only topic (one with no curated steps behind it) used to be accepted at the same 0.34 confidence a curated
feature needs, with nothing to check the pick against. Now it must score at least 0.50, must not be a section that explains
("How does RAG work?", "Why publish?"), and must not be 40 percent or more developer commands and HTTP calls unless the topic is
for developers (`steps.js`; sub-topics are judged the same way and inherit their topic's product, `subtopic-steps.js`). A refused
section lets the next one on the page be tried; when none passes the module keeps the honest `[Unverified] Open the Microsoft
Learn article` step and the build asks the usual `steps-not-derived` question. The curated features, which have their own steps
and screen labels to check against, are unchanged.

Measured on the same 112-module sample of Learn-only topics, built with Learn on before and after:

| What | Before | After |
|------|--------|-------|
| Modules that took their steps from a Learn page | 72 | 63 |
| Picks under 0.50 confidence | 6 (all six read wrong) | 0 |
| Picks from a section that explains | 4 | 0 (one of them found a real procedure further down its page) |
| Developer-command steps in a non-developer topic | 1 (curl and a bearer token under "Add knowledge sources to your declarative agent") | 0 |
| Developer topics that kept their commands (Visual Studio Code toolkits, a one-command manifest edit) | 3 | 3 |
| Tests that fail without the change | n/a | the new cases in `learn-step-derivation.test.js` (4 tests; before the change each refused case returned `ok: true`) |

A case that is still not caught: a numbered list of notices under a page title (the cost and compliance notes at the top of the
Grounding with Bing Search page, confidence 0.587). It needs a rule about what a step is, not about where it sits, and one example
is not enough to write it honestly. Neighbors run: `lab-builder`, `lab-builder-learn-topics`, `lab-rebuild-learn`,
`lab-screenshots-revalidate`, `lab-sub-steps`, `step-validator`, `subtopic-selection`, `admin-prereqs-and-module-export`,
`lab-builder-differences`, `lab-builder-level-filter` (260 tests) and the derivation file (13 tests): 0 failures.

Labs to rebuild because of this change: only those that contain one of the nine modules above. The owner's 75 labs contain one
(the all-product Sales and Customer Service lab, Step 4 "Add knowledge sources to your declarative agent", which has the curl steps).

### 4. Lab titles and footers that fit

Change: the title the portal writes on its own is now kept to the lab gate's 110 characters, with one shared limit
(`MAX_LAB_TITLE_CHARS`, used by the planner and the gate). A title that fits is not touched (so a lab's folder name stays the
same), and a title a person types is never cut. When it would be too long the headline tries, in order, the products' short
names, the same with the harness in parentheses, "Copilot Studio and N more products", a count, and finally leaves the
"with ..." part out (`fitLabTitle` in `module-names.js`, `buildDeliverableTitle` in `deliverable.js`). Three footers that cut the
wrong thing were fixed on the way: the cover of a lab deck passed no short footer, so it dropped words from the end of "lab title,
step" (and the old fold even skipped words); the Administrator setup guide and the Prerequisites checklist cut their footer
after 95 characters, which lost the document's own name.

| What | Before | After |
|------|--------|-------|
| Titles over 110 characters among the owner's 75 labs, planned again from each lab's own request | 9, from 111 to 255 characters | 8 of the 8 that can be planned again are 93 to 109 characters; the ninth (the Power Platform lab built on 24 November) cannot be planned again because the catalog no longer has its feature `ppai-check-region-and-prerequisites` |
| The 255-character Foundry title | "...in Microsoft Foundry — Microsoft Copilot Studio, Agent Builder and declarative agents for Microsoft 365 Copilot, SharePoint AI features, Microsoft Foundry, and Power Platform AI hub (AI Builder)" | "...in Microsoft Foundry — 5 Microsoft AI products" (107) |
| The four 117-character Microsoft Copilot harness titles | "...with Microsoft Copilot Studio on the Microsoft Copilot harness" | "...with Copilot Studio on the Microsoft Copilot harness" (107) |
| Declarative agents title | "...for Microsoft 365 Copilot — Agent Builder and declarative agents for Microsoft 365 Copilot" (153) | "...for Microsoft 365 Copilot — Declarative agents" (109), or without the last part when the assistant's name is longer (92) |
| Cover footer of a module deck, owner-length lab title | "Energy & Resources: Build a Field Operations Assistant with Microsoft Studio" (a word skipped) | "Step 1 — Create an agent", the same on all 16 slides |
| Footer of the Administrator setup guide, same lab | "Energy & Resources: Build a Field Operations Assistant with Microsoft Copilot Studio on the…" (no document name) | "Energy & Resources: Build an Operations Workflow Assistant… · Administrator setup guide" |
| Tests that fail without the change | n/a | `lab-title-fit.test.js` (4), the cover footer test in `pptx-title-fit.test.js`, the footer test in `admin-setup-guide.test.js` |

Checked with real use: a throwaway portal built the harness, declarative and five-product labs with no title typed (106, 92 and 95
characters; the first version of the fit left two of them at 111 and 113, which is why the parenthesis form and the last-resort form
exist), exported them, and the checker passed the guides; the module deck went through the PowerPoint visual gate (PASS) and its
cover was looked at. Neighbors run: 20 test files (324 tests, 323 passed, 1 skipped) and a second run of 5 files (90 tests): 0 failures.

Labs to rebuild because of this change: none. The bulk rebuild keeps a lab's existing title on purpose (it sends the old title as a
custom one), so the nine long titles do not shorten by themselves: use Rename in the portal's lab list for those (the id and folder
stay the same, and the `long-title` finding goes away). The new fit applies to every lab built from now on.

### 5. A Lab Overview deck that meets the deck standard

Change: `Lab Overview.pptx` (the first deck in every ZIP, in `00 - Overview/`) was the lab's own document run through the generic
Markdown converter: one slide per heading, so "Solution Architecture" five times, "Overview" and "Cleanup" as titles, notes that were
the document's own text, and slides that were mostly blank. The portal already draws a whole-lab deck to the owner's standard, with a
cover, a why-it-matters slide with the plan table, an agenda, what you need, the scenario, the checks, the end-to-end test, cleanup, a
glossary, a recap and sources, each with an action title and 150 to 220 words of notes. The overview now uses exactly those slides,
read from the same sections of the lab and without the module slides (`renderLabOverviewToPptxBuffer` in `pptx-builder.js`, switched on
by `overview: true` from the export in `exporter.js`). One title bug found on the way is fixed in `claimOf`: a title no longer stops
between a name and its number ("...on the Microsoft" instead of "...on the Microsoft 365 Copilot orchestrator").

| What | Before | After |
|------|--------|-------|
| `Lab Overview.pptx` of the exported Agent Builder lab (strict deck check, lab family) | 30 slides, 75 of 100, 8 failing rules (roles, unique titles, action titles, layout variety, fill, word band, notes, cut text) | 13 slides, 100 of 100, no failing rule, notes 150 to 193 words on every slide |
| The same deck through the PowerPoint visual gate | not run before | PASS; the cover and slides were looked at |
| Office validity of the new file (strict, Open XML SDK, real PowerPoint) | pass | pass |
| The overview deck drawn from each of the owner's 75 labs, scored the same way | 0 of 75 pass; average 76.4; average 31.7 slides; lowest 72 | 59 of 75 pass; average 99.3; average 13.1 slides; lowest 91 |
| Tests that fail without the change | n/a | 7 in `lab-deck-standard.test.js` (the overview decks now go through every check that file makes, and there are two new tests) |

The 16 labs that still miss one rule miss it by one slide: 11 have one thin closing slide (a cleanup list or recap with little in it,
which the rule for a mostly blank slide flags), 3 have three check slides in a row in a lab of about 20 slides, and the
two largest labs (21 and 28 modules) have four in a row and a cover subtitle cut with an ellipsis, which comes from their 255-character
titles and does not happen on a lab built with the new title fit. These closing slides are drawn by code the whole-lab deck shares, so
changing them belongs with that deck's own tests and was left alone here. Neighbors run: 15 test files (182 tests, 181 passed, 1
skipped), including the deck, export and Office-validity tests.

Labs to rebuild because of this change: none. The overview deck is drawn when a lab is exported, so exporting again is enough.

## What is left

Rows of the long list that were not chosen, in the order to take them next:

- The build's duplicate-paragraph warning (about 11 repeated "In your scenario" lines) counts structural labels as repeats, so every
  build scores 98 with a warning. Teach the check to ignore structural labels.
- The page has no top-level heading and the header tagline still says "Provisioning Portal".
- The portal prints nothing per request, so a slow or failing request cannot be traced after the fact. A short request log would fix that.
- Generic troubleshooting in about 60 labs, and Copilot Studio words (environment, connectors) in labs where they do not apply.
- A lab with more than about 200 modules runs out of memory while exporting.
- Re-verify the curated steps against Learn on a schedule.

Smaller gaps seen while doing the five:

- Learn-only gate: a numbered list of notices under a page title (Grounding with Bing Search) still passes as steps.
- Lab Overview deck: 16 of the owner's 75 labs miss one rule by one slide (11 thin closing slides, 3 runs of three check slides, 2
  very large labs). The closing slides are shared with the whole-lab deck, so they should change together with that deck's tests.
- The Power Platform lab built on 24 November names a feature id (`ppai-check-region-and-prerequisites`) that is no longer in the
  catalog, so it cannot be planned again or given a shorter title by a rebuild.

Things only the owner can do:

- Rename the nine long-title labs in the portal (the rebuild keeps titles on purpose).
- Capture the pictures: 492 are still pending and 350 have no harness recorded, and both come from the owner's computer.
- Ask Dependabot to rebase its open pull requests once this lands (`@dependabot rebase`); they were opened before the round 1 CI repair and
  still fail CI.
- Decide when to make the browser job required. It needs 3 green runs in a row on a real runner (see `ci.md`); this branch was never
  pushed, so no runner has seen it.

## Verification of the whole branch

| Check | Result |
|-------|--------|
| `node --check` on every changed `.js` and `.mjs` file (25 files) | all pass |
| `python validate_labs.py` | PASS |
| `npm run lab-gate` (the 40 labs in the repo) | 23 ready, 17 almost, 0 gaps, 0 cut-off steps, 0 lines flagged as not confirmed |
| `npm run feature-tour:check` | up to date (6 products, 200 features, 345 pictures) |
| Tests: the 41 files that touch the changed code, or sit next to it, at concurrency 2 | 863 tests, 862 passed, 0 failed, 1 skipped |
| The browser test behind fix 1, run 14 times in a row | 14 of 14 passed (it failed 6 of 10 runs before) |
| Word guides through the owner's document checker | 28 of 29 files pass (25 of 29 before); the one left is the sample knowledge file, which is not a lab document |
| Exported decks through the strict deck check and the PowerPoint visual gate | pass |
