# Training readiness: the top 10 things that can derail a session or its labs

A ranked, evidence-backed list of what is most likely to make a training session or its hands-on labs not go smoothly, even though every item can be avoided, prevented, or fixed ahead of time. For each item you get what goes wrong in the room, the evidence, the root cause, a programmatic fix for this portal, and a step-by-step walkthrough ready to paste into the facilitator guide or the administrator guide.

This is research and design only. Nothing in `portal/`, `tools/`, or the tests was changed to produce it. The follow-up work items at the end are written so another session can build them without asking questions.

**Who it is for.** The trainer (a consultant who delivers a workshop and builds labs only occasionally), the learners who do the labs in their own or the customer's tenant, and the customer administrator who prepares the tenant beforehand.

## At a glance

Score is likelihood times derail impact, each from 1 to 5. Ties are broken by how early in the session the problem hits.

| # | Risk | Hits | Score | Portal today | Programmatic fix | Walkthrough |
|---|---|---|---|---|---|---|
| 1 | Copilot Credits are missing, unassigned, or used up in the class environment | Learners, trainer, admin | 20 | Half: only for AI hub and five module ids | M | Yes |
| 2 | A learner cannot create or publish (license, trial, authors group, tenant setting) | Learners, admin | 20 | Half: generic license text, one wrong claim | S to M | Yes |
| 3 | The trainer meets the lab for the first time in front of the room (no end-to-end run on record) | Trainer, learners | 16 | Not covered | M | Yes |
| 4 | A knowledge source says Ready but the agent answers nothing | Learners, trainer | 16 | Half: SharePoint readiness list | M | Yes |
| 5 | The lab cannot pass its own final test (scenario data does not match the step) | Learners, trainer | 15 | Not covered (generator bug) | M | Yes |
| 6 | A tenant policy blocks a tool, connector, or channel (data policy, Managed Environment, Conditional Access, Teams app policy) | Learners, admin | 15 | Covered well as a document; no probe or lead time | S to M | Yes |
| 7 | Steps that wait for minutes with no warning, and a schedule that ignores the waits | Trainer, learners | 15 | Not covered | M | Yes |
| 8 | The lab text no longer matches the product (curated steps, drift, wrong source links, placeholder pictures) | Learners, trainer | 12 | Half: drift tools exist, nothing ties them to the class date | S to M | Yes |
| 9 | Learners collide with each other, or leave a mess (shared names and data, cleanup) | Learners, admin | 9 | Not covered for learners | S to M | Yes |
| 10 | The day is longer than the room's attention (training first, no breaks, no cut list) | Learners, trainer | 8 | Half: totals shown, no warning | S | Yes |

Programmatic effort: S is about a day, M is two to four days, L is more than a week.

## Status (2026-12-08): all 10 risks have a fix on main

Built by three parallel tracks and merged to `main`. Each fix has generated lab or guide content, a walkthrough, and (where the lab data can decide it) a lab gate rule. Existing generated labs keep their old text until they are rebuilt, so the gate flags them.

| # | Risk | Status | Where it lives |
|---|---|---|---|
| 1 | Credits missing or used up | Done | `readiness-content.js`, admin guide and checklist item, credit budget and T-24h lines, gate rule `credits-not-mentioned` |
| 2 | Cannot create or publish | Done | same module; trial text fixed; authors group, publish setting, viral trial items; gate rule `trial-publish-claim` |
| 3 | Trainer meets the lab in the room | Done (version 1) | `rehearsal.js`, `tools/lab-builder/rehearsal.mjs`, first-page line, gate rules `not-rehearsed`, `rehearsal-stale`; portal screen deferred |
| 4 | Knowledge source Ready but silent | Done | `knowledge-canary.js`, canary sample file, walkthrough |
| 5 | Lab cannot pass its own final test | Done | `scenario-kinds.js`, `scenario-samples.js`, gate rules `scenario-source-mismatch`, `question-unanswerable` |
| 6 | Tenant policy blocks a tool, connector, or channel | Done (tenant side stays manual) | `readiness-policy.js`, lead-time rule, probe step, walkthrough |
| 7 | Waits with no warning | Done | `wait-notes.js`, catalog `waits` field, heads-up lines, guide section, gate rule `wait-not-flagged` |
| 8 | Lab text no longer matches the product | Done | `teach-gate.js`, `source-fit.js`, `lab-freshness.js`, four gate rules, root-cause fix for wrong-source links |
| 9 | Learners collide or leave a mess | Done | `learner-marker.js`, marker block, cleanup table, gate rule `shared-agent-name` |
| 10 | Day longer than the room's attention | Done | `day-plan.js`, breaks, long-day warning, cut list |

The class readiness check (the shared building block) is in: layer 0 the readiness sheet, layer 1 `npm run class-readiness`, layer 2 `npm run tenant-readiness` for the two Graph reads Learn confirms. See `docs/class-readiness.md`.

## How this was assessed

**Order of evidence.** (a) What the portal's own data and gates already flag. (b) What actually went wrong in the owner's own validated reference labs (read by file name only: `START-HERE.txt`, `_source\PLAYBOOK.md`, `validation-lab1.json`, `validation-lab2.json`, described here in my own words). (c) Real generated labs read end to end as a trainer would. (d) Product behavior confirmed on Microsoft Learn.

**What was run, all read-only.** The lab gate (`tools/lab-builder/lab-gate.mjs --json`) over the 72 generated labs on this computer, with the user profile folder pointed at an empty throwaway folder so the real screenshot library was not touched. The prerequisites checklist and administrator guide exports (`export-prerequisites.mjs`, `export-admin-guide.mjs`, Markdown to standard output) for three generated labs. A small script that counted `manifest.json` fields across the 72 labs. Nothing was written into any lab, nothing was built, and no tenant, port 3005, `portal\data`, or the capture companion was used.

**What was read.** `docs/lab-builder.md` (the parts on grounding, composition, link checks, Screenshot Center, drift checks, and catalog freshness), `docs/step-validation.md`, `docs/capture-matrix.md` (known failure classes and the six real runs), `blockers.js`, `lab-gate.js`, `qa.js`, `admin-prereqs.js`, `prereq-checklist.js`, `facilitator-guide.js`, `composer.js`, `teaching.js`, `deliverable.js`, `training-plan.js`, `learn-drift-dashboard.js`, `features.json` (credits, harness, and minutes fields), `tools/screenshot-capture/practice.mjs`, and one Standard-harness generated lab (8 modules) in full, plus the Microsoft Copilot harness labs for credits and prerequisites.

**Labels used for product claims.**

- **Confirmed on Learn (URL, 2026-12-06):** read on that date through the Microsoft Learn tools. Preview or general availability is stated where the page says it.
- **Observed in a reference run:** seen once in the owner's validated labs. It is a data point, not a published rate or limit.
- **Not confirmed:** I could not find it on Learn. It is design input only and must be confirmed before anyone builds on it.

**Assumptions.** The customers host in a commercial (not US Government) cloud. The class uses a dedicated non-production environment. Counts from "the 72 labs" are from the local `generated-labs` folder (mostly the Energy and Resources Copilot Studio labs), so they show patterns, not a statistical sample.

## The top 10

### 1. Copilot Credits are missing, unassigned, or used up in the class environment

**Who it hits.** Every learner at once (it is an environment-wide switch), the trainer (the demo stops too), and the customer admin who has to fix it live.

**What goes wrong in the room.** On the Microsoft Copilot harness, previewing and testing an agent, building with natural language, and creating evaluations all spend credits from the first build. When the environment has none left, the test pane stops answering and an evaluation will not start. A published agent answers "This agent is currently unavailable. Please try again later." On the Standard harness billing starts after publishing, so the problem shows up when learners publish and test the published agent in Teams.

**Evidence.**

- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/enforcement-policy-credits, 2026-12-06): experiences that need credits stop working when the environment has none. End users: agents stop responding. Makers: you cannot use natural language to author, preview and test agents, or generate and create evaluations. Some overage is allowed as a grace period.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/billing-credit-overview, 2026-12-06): the Microsoft Copilot harness charges credits from the moment you start building; the Standard harness starts billing after publishing.
- Confirmed on Learn (https://learn.microsoft.com/power-platform/admin/manage-copilot-studio-copilot-credits-capacity, 2026-12-06): credits are pooled across the tenant and must be assigned to an environment to enable Copilot Studio features there. Allocation is under Manage Capacity, Prepaid capacity card, Copilot Studio, Manage Copilot Credits.
- Confirmed on Learn (https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/licensing/throttling-errors-agents, 2026-12-06): the "This agent is currently unavailable" message and the overage options.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/billing-credit-understand-display, 2026-12-06): Preview and Evaluate show near-real-time estimates; Monitor is updated a few times a day.
- Portal: `admin-prereqs.js:805-830` adds the "Copilot Credits / AI Builder Capacity" item only for Power Platform AI hub labs and five module ids (`prompt-tools`, `deep-reasoning-models`, `autonomous-triggers`, `evaluations`, `computer-use`). A generated Microsoft Copilot harness lab has no credits item in its prerequisites checklist (checked on two such labs). `facilitator-guide.js` never mentions credits. The catalog already knows the fact (`features.json:3728`: credits are consumed from the first build and test) and the lab only repeats it in a quoted "From the docs" box in Step 1 and a check in the Preview module.
- Observed in a reference run: a short Preview conversation of three messages used about 40 credits, and an evaluation of five cases took about 13 minutes and about 40 credits. These are single observations and are not published rates.

**Root cause.** The credits item is triggered by module ids, not by the harness, and no document gives the trainer a credit budget for the class (learners times what each module spends).

**Fix 1: prevent it programmatically (effort M, risk low).**

- `portal/lib/lab-builder/admin-prereqs.js`: add a Required item "Copilot Credits assigned to the class environment" whenever the plan's harness is `microsoft-copilot` or a combined lab, and a lighter "only if learners publish" item for Standard labs. Cite the Learn pages above; state no rates.
- `portal/lib/lab-builder/prereq-checklist.js`: add the matching `ADMIN_COPY` entry and attach it to the Power Platform admin role.
- `portal/lib/lab-builder/facilitator-guide.js`: add a "Credit budget" block to section 1 (learners times the modules that preview, evaluate, or run workflows, with a link to the Copilot Studio agent-use estimator named on the billing overview page) and two lines to the T-24h checklist (see walkthrough steps 4 and 5).
- `portal/lib/lab-builder/lab-gate.js`: new finding `credits-not-mentioned` (gap) when a Microsoft Copilot harness lab's Prerequisites never say Copilot Credits.
- Tested by: `portal/test/admin-prereqs-and-module-export.test.js`, `portal/test/prerequisites-checklist.test.js`, `portal/test/facilitator-guide-and-pptx-notes.test.js`, and new cases in `portal/test/lab-gate.test.js`.

**Fix 2: the walkthrough (for the administrator guide, then the facilitator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | Administrator: in the Power Platform admin center open Licensing, then Copilot Studio. | The capacity summary shows prepaid credits or a pay-as-you-go meter for the tenant. | Nothing shown means the tenant has no credits to assign. Buy a capacity pack or set up pay-as-you-go first (Learn: Purchase and manage Copilot Credits). |
| 2 | Administrator: select Manage Capacity on the Prepaid capacity card, under Copilot Studio select Manage Copilot Credits, choose the class environment, and enter a number of credits. | The environment's row shows the allocation. | No Prepaid capacity card. Not confirmed on Learn: the tenant may be on pay-as-you-go only. Go to step 3. |
| 3 | Administrator: set up a pay-as-you-go meter as a backstop (Learn, Billing rates and management, Overage enforcement: with no capacity left, reallocate capacity, or set up a consumptive or pay-as-you-go meter to handle the overage). | A billing method is selected for the environment. | Ask the Azure subscription owner to link the subscription. |
| 4 | Trainer, with a non-admin attendee test account: create or open an agent in the class environment, open Preview, and send one message. | A reply arrives and the chat shows a running Copilot Credits estimate. | No reply or an enforcement message: the environment has no credits. Return to step 2. |
| 5 | Trainer: size the class with the Copilot Studio agent-use estimator linked from the billing overview page; note the Preview estimate from step 4 times messages per learner times learners. | A number you can compare with the allocation. | Allocation is short: raise it, or drop the evaluation and workflow-test modules for this class. |
| 6 | Class day, after every long module: look at the capacity summary again. Remember Monitor lags by hours; Preview and Evaluate are near real time. | Remaining credits are above what the next module needs. | "This agent is currently unavailable" in the room: the environment is in overage. Ask the administrator to make credits available to the environment (Learn, throttling errors page: reallocate capacity, or choose Draw from the available capacity in my tenant under Capacity overages). |

**Detect early.** One week before: the administrator shows the allocation. One day before: the trainer's test-account Preview message works and the estimate is read. Thirty minutes before: the capacity summary shows more than the class budget.

### 2. A learner cannot create or publish

**Who it hits.** Learners (first thing in the room), and the administrator who must find which of four causes it is.

**What goes wrong in the room.** Copilot Studio opens to a splash screen with error 7604 in the address; or an agent builds and tests fine and then Publish fails with "You currently do not have a user license that allows you to publish in Copilot Studio"; or a learner who signed up for a free trial can test but never publish.

**Evidence.**

- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-subscriptions, 2026-12-06): the trial lets you create agents and test them in the test chat, "However, you can't publish the agent." Personal email addresses are rejected for the trial; sign-up can be disabled by the IT administrator. The same statement is on https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/environments-first-run-experience, 2026-12-06): a trial environment expires after 30 days and all its agents are deleted.
- Confirmed on Learn (https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/licensing/publish-license-error, 2026-12-06): four distinct causes of the same error: the user is not in the Copilot Studio authors security group (even under pay-as-you-go); no per-user license; a viral trial license overriding the assigned license, or the "Publish bots with AI features" tenant setting off; and no tenant-level licensing (credits, message pack, or pay-as-you-go), which shows as error 7604.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/guidance/sec-gov-phase3, 2026-12-06): the Environment Maker role lets a user author agents.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing, 2026-12-06): a Microsoft 365 Copilot license lets you build agents on the Microsoft Copilot harness.
- Portal: `composer.js:398` and `products.json:27` print "a free trial is enough for everything here" in every Copilot Studio lab, including labs that have Publish steps. This contradicts Learn. `teaching.js:573-578` links "Copilot Studio billing and licensing" to the usage estimator page (`features.json` `usage-credits` first doc URL), not to the licensing page. A grep of `admin-prereqs.js` and `prereq-checklist.js` finds no mention of the authors security group, "Publish bots with AI features", viral trial licenses, or error 7604. The maker role item does exist (item 7 in the sample checklist).

**Root cause.** The licensing copy is generic text written once, and the checklist lists environment settings but not the tenant settings that gate authoring and publishing.

**Fix 1: correct and prevent it programmatically (effort S to M, risk low).**

- Fix the two strings (`composer.js:398`, `products.json:27`) to say a trial can create and test but not publish, and that labs with publish steps need a license or pay-as-you-go billing. Point `teaching.js:573` at `https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing`.
- `admin-prereqs.js`: new Required items, shown when the lab has a publish module: "Copilot Studio authors security group contains every attendee", "Publish bots with AI features is on", "No Copilot Studio viral trial license on attendee accounts", and "Tenant-level licensing is in place". Mirror them in `prereq-checklist.js`.
- `facilitator-guide.js`: add "publish a blank agent with the attendee test account" to the T-24h checklist and to the pre-flight block.
- `lab-gate.js`: new finding `trial-publish-claim` (gap) when a lab with a publish module says a trial is enough.
- Tested by: the same admin and checklist tests as item 1, plus `portal/test/lab-gate.test.js` and `portal/test/lab-builder-teaching.test.js`.

**Fix 2: the walkthrough (administrator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | Power Platform admin center, Manage, Tenant settings, Copilot Studio authors: select or create a security group and add every attendee. | The setting is saved and the attendees are members. | Publishing fails with the license message even under pay-as-you-go (cause 1 on the Learn page). |
| 2 | Microsoft 365 admin center: assign a Copilot Studio per-user license to each attendee, or a Microsoft 365 Copilot license for Microsoft Copilot harness labs. Ask each attendee to sign out and in. | The license shows on the user. | Cause 2. |
| 3 | Remove any Microsoft Copilot Studio viral trial license from attendee accounts. In Tenant settings confirm Publish bots with AI features is on. | No viral trial license; setting on. | Cause 3: the trial license overrides the assigned one. |
| 4 | Confirm tenant-level licensing exists (credits, a message pack, or pay-as-you-go, see item 1). | A test user sees the Copilot Studio home page, not only a splash screen. | Error 7604 in the address: tenant-level enablement is missing (cause 4). |
| 5 | Give each attendee the Environment Maker role in the class environment. | The attendee can create an agent there. | No create option: check the role and that the environment is the one selected at the top of the page. |
| 6 | Tell learners not to sign up for their own trials for this class. | None. | A learner who has one can test but not publish; remove it as in step 3. |
| 7 | Test: with a non-admin attendee test account, create a blank agent in the class environment and publish it. | Publish completes with no license error. | Match the error text to causes 1 to 4 above. |

**Detect early.** One week before: the test-account publish in step 7 passes. One day before: every attendee account is checked by name against the group. Thirty minutes before: the first pre-flight task is "publish a blank agent" so a learner finds out in the first five minutes.

### 3. The trainer meets the lab for the first time in front of the room

**Who it hits.** The trainer, who cannot tell whether a step is broken, the tenant is restricted, or the lab is wrong; then every learner.

**What goes wrong in the room.** A step does not match the screen, the trainer improvises, the room loses confidence, and the time plan collapses. This is the root cause behind several of the items below, and a rehearsal is how most of them are found one week early.

**Evidence.**

- `docs/step-validation.md:126`: live execution of steps (Phase 2) is "not implemented". Generated labs are checked against Learn text only; no run in a tenant is ever recorded.
- Across the 72 generated labs, 256 of 441 modules (58 percent) use curated catalog steps instead of steps read from a live page (`manifest.json` `steps.source` is `catalog-fallback`); 185 (42 percent) are `doc-derived`. `docs/lab-builder.md` says the live share is "well under half".
- The owner's two validated reference labs each carry steps marked not run, partial, or limitation: the SharePoint knowledge path (the test site's storage was full), the Teams channel and sharing, running the approval flow end to end (no approval email was triggered), opening the memory page, an optional exercise, and one caution (a tool name reverted once after saving). Those are the steps a first live run is most likely to get wrong, and the portal keeps no equivalent record for a generated lab.
- `facilitator-guide.js:997-1008`: the T-24h checklist asks for "create an agent" and "open each connector", not for running the lab.
- `lab-gate.js` has no notion of a lab having been run; every one of the 72 labs grades "Almost ready" with zero gaps.

**Root cause.** All validation is textual and automated; nothing records an executed run, and a trainer who builds labs only occasionally has no prompt to do one.

**Fix 1: build a rehearsal record (effort M, risk medium: new UI surface).**

- New `portal/lib/lab-builder/rehearsal.js`: generates `rehearsal.json` and a printable sheet from the lab's modules (one row per numbered step plus each final test question) using the vocabulary of the reference labs: PASS, PARTIAL, NOT RUN, LIMITATION, plus a note and a measured minutes column.
- Record only `{ date, counts }` in `manifest.json` under `rehearsal`; never a person's name (the manifest travels with the lab, see `blockers.js` `decisionRecord`).
- `facilitator-guide.js` prints "Rehearsed on DATE: N pass, N fix, N not run" or "NOT REHEARSED" on its first page.
- `lab-gate.js`: `not-rehearsed` (polish) and `rehearsal-stale` (polish) when the rehearsal predates the lab's `verifiedAt` or is older than 14 days.
- "Finish your lab" (`docs/lab-builder.md:2097`) gets a sixth step "Rehearse in a clean account".
- Version 1 can be the JSON, the sheet, the gate rules, and the guide line, with the portal screen added later.
- Tested by: new `portal/test/rehearsal.test.js`, `portal/test/lab-gate.test.js`, `portal/test/facilitator-guide-and-pptx-notes.test.js`.

**Fix 2: the walkthrough (facilitator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | One week before, sign in with a non-admin attendee test account in the class environment (not your own admin account) in a clean browser profile. | You land where learners will land. | You cannot create an agent: stop and fix item 2 first. |
| 2 | Do every numbered step of the lab, in order, and mark each row PASS, PARTIAL, NOT RUN, or LIMITATION. | Each "What you should see" matches your screen. | Write the exact label or button that differs; open the Learn page cited under the step; note whether an administrator setting explains it. |
| 3 | Stopwatch every wait longer than about 20 seconds and write the minutes in the sheet. | A real timing per wait. | Anything over two minutes goes into item 7's plan. |
| 4 | Ask each final test question and write the actual answer next to the expected one. | The answer is grounded and cites a source. | Missing source: go to items 4 and 5. |
| 5 | Do the cleanup section and check nothing is left. | The agent and its test data are gone. | List what remains and add it to the cleanup section. |
| 6 | Send the FIX and NOT RUN rows to the lab owner and the administrator. | A dated list. | None. |
| 7 | One day before, repeat only the FIX rows and the first module. | All PASS. | Anything still failing is either cut from the class or demonstrated by you instead of done by learners. |

**Detect early.** One week before: the sheet exists with dates and counts. One day before: no FIX rows left. Thirty minutes before: you do Step 1 of the lab yourself in the room.

### 4. A knowledge source says Ready but the agent answers nothing

**Who it hits.** Learners at the knowledge modules, and the trainer's live demo.

**What goes wrong in the room.** The agent answers "I'm not sure how to help with that. Can you try rephrasing?" or gives no answer and no error, citations are missing, and the module's check "The answer cites content from the configured SharePoint site" fails for most of the room at the same time.

**Evidence.**

- Confirmed on Learn (https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/knowledge/sharepoint-no-response, 2026-12-06): recently uploaded files may not be indexed yet; a user without permission gets no results and no error; Restricted SharePoint Search blocks SharePoint knowledge entirely; files protected by an encrypting sensitivity label, double key encryption, or a password can show Ready and still return nothing; SharePoint lists need Dataverse search; lists over 35,000 rows degrade results; only modern pages count; the file size limit is 7 MB without a Microsoft 365 Copilot license in the same tenant and 200 MB with one. Verify by searching for a unique keyword in the SharePoint search bar; a site administrator can re-index from Site Information, View all site settings, Search and offline availability.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/knowledge-test, 2026-12-06): only knowledge with a Ready status can be used in the test panel; In progress applies to file upload and Dataverse sources. Also https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-unstructured-data: indexing time depends on the number, size, and type of files.
- Portal: `facilitator-guide.js:970-986` (SharePoint readiness) covers a 24-hour indexing lead, read access, and site URLs without file-level parameters. It does not mention Restricted SharePoint Search, encrypting labels, Dataverse search for lists, the license-dependent size limit, or the "search for a keyword" check.
- Portal: the Standard lab's final check "A user without access to the SharePoint content receives no content" (sample lab, Validation section) needs a second account; no prerequisite item names one.
- Observed in a reference run: SharePoint writes failed because the test site's storage was full, so the SharePoint path was never run and the file was uploaded directly to the agent instead, where the knowledge went from In progress to used, with a citation, in about a minute.

**Root cause.** Indexing and permission trimming fail silently, nothing checks retrieval with a learner-like account before class, and the lab has no plan B.

**Fix 1: build a canary check and a plan B (effort M, risk low).**

- `module-samples.js`: when a lab has a knowledge module, add a short "canary" document to its sample files with one unique phrase and a sample question whose only correct answer is that phrase.
- `facilitator-guide.js`: extend `sharepointReadiness.verificationSteps` with the six Learn-confirmed checks, the canary question, and a "plan B: upload the same file directly" line.
- `admin-prereqs.js`: add "A second attendee test account without access to the site" when a check in the lab needs it, and "Restricted SharePoint Search is off or the site is on its allowed list".
- Tested by: `portal/test/facilitator-guide-and-pptx-notes.test.js`, `portal/test/admin-setup-guide.test.js`, and a module-samples case.

**Fix 2: the walkthrough (facilitator guide, with the SharePoint administrator, at least 24 hours before).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | SharePoint administrator: confirm Restricted SharePoint Search is not turned on for the tenant, or that the workshop site is on its allowed list. | Not on, or the site is listed. | Knowledge from SharePoint returns nothing at all until this is fixed. |
| 2 | Upload the sample documents, including the canary file, to the workshop library. Do not use files with an encrypting sensitivity label or a password, and keep each file under 7 MB unless a Microsoft 365 Copilot license is in the same tenant (the limit is 200 MB with one). | Files open normally. | Replace protected files with unprotected copies, or shrink oversized ones. |
| 3 | In the SharePoint search bar, search for the unique canary phrase. | The canary file appears. | Wait for the indexing cycle; for something urgent a site administrator can re-index the site from Site Information. |
| 4 | With a non-admin attendee test account, add the site as knowledge to a test agent, wait for the Knowledge page to show Ready, and ask the canary question. | The answer contains the phrase and cites the file. | Work through the Learn page's causes in order: permissions, protection, filters, scopes. |
| 5 | With a second account that has no access to the site, ask the same question. | No content from the site and no error. | If it answers, the site is shared too widely for the security check in the lab. |
| 6 | If a SharePoint list is used, ask the administrator to confirm Dataverse search is on in the class environment. | On. | Lists cannot be queried until it is on. |
| 7 | Plan B for the day: keep the same files ready to upload directly to the agent. | Upload shows In progress, then Ready. | Do not start the module until Ready shows. |

**Detect early.** One week before: the site exists and the canary search finds the file. One day before: the canary question is answered by the attendee test account. Thirty minutes before: ask the canary question once more.

### 5. The lab cannot pass its own final test

**Who it hits.** Learners (at the end), and the trainer who has no answer for "where do I get the outage table?"

**What goes wrong in the room.** Learners reach the validation section and the questions the lab asks cannot be answered by anything they built. In the sample lab, the SharePoint knowledge step tells them to connect "a public weather or grid-status service", the file upload step tells them to connect "a Dataverse table of sites, outages, and field reports", and the end-to-end test asks for "the last three outages for feeder 8" and the weather at a site. No module builds a weather source or connects the table.

**Evidence.**

- Sample lab (Standard harness, 8 modules): Step 5 "In your scenario" and "Sample data" (lines 702 and 704), Step 6 (lines 788 and 790), and the end-to-end test (lines 1000 to 1006).
- Root cause in code: `deliverable.js:875-877` picks the scenario source and the sample question with `sources[idx % sources.length]` and `questions[idx % questions.length]`, where `idx` is the module's position. A SharePoint module in position 5 gets whichever source sits in slot 2 of the list. The lists come from `scenario-profiles.json` (`knowledgeSources`, interleaved in `planner.js:395`) as plain strings with no kind.
- The prerequisites tell the "content owner" to provide a weather service and a Dataverse table (checklist items 15 to 17 in the sample) with no file, address, or table layout. `module-samples.js:396-415` only produces a generic CSV per module.
- The Dataverse table had to exist before Lab 2 in the owner's reference labs; their start-here note says so as a before-class task.
- Neither `lab-gate.js` nor `qa.js` compares the questions the lab promises with the sources the modules add.

**Root cause.** Scenario data is assigned by position, not by what the module can use, and nothing checks that each promised question has a source.

**Fix 1: match by kind and gate it (effort M, risk medium: touches generation).**

- `scenario-profiles.json`: give each knowledge source a kind (documents, table, web service) in a parallel list so existing profiles keep working.
- `deliverable.js` `buildFeatureScenarioNote`: choose the first source of the kind the module needs; if there is none, say plainly "use the sample file named X" instead of naming a mismatched source.
- `module-samples.js`: generate a sample file for every source a lab names (a document, a CSV with import steps for a table). Drop a source and its question if it cannot be built.
- `prereq-checklist.js`: name those generated files in the content-owner items.
- `lab-gate.js`: `scenario-source-mismatch` (gap) when a module's scenario line names a source of the wrong kind, and `question-unanswerable` (gap) when a final test question has no source added by any module.
- Tested by: new fixtures in `portal/test/lab-gate.test.js`, plus `portal/test/lab-builder-teaching.test.js`.

**Fix 2: the walkthrough (facilitator guide, during the rehearsal).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | List every question under "Questions the finished agent should answer" and "End-to-end test". | A short list. | None. |
| 2 | Next to each, write the module and the data source that is supposed to answer it. | Every question has both. | A blank means the learner cannot pass it. |
| 3 | For a blank, either remove the question from the handout, or add the source before class (a document in the library, a file to upload, a table created from the sample CSV). Creating the table from a CSV was done in Power Apps in the owner's reference lab; that click path is not confirmed on Learn here, so follow the current Learn page. | Every question has a source. | Cut the question; never leave it in. |
| 4 | Read each "In your scenario" line. If it names a source that does not fit the module (a weather service under SharePoint knowledge), tell learners which source to use in that step. | The line matches the step. | Add the correction to your speaker notes. |
| 5 | Check each "Check your work" item for a second account (for example the user without access) and arrange one. | The account exists. | Do the check as a demo from your own screen. |

**Detect early.** The gate rules above catch it at build time; without them, steps 1 and 2 at one week before find it.

### 6. A tenant policy blocks a tool, connector, or channel

**Who it hits.** Learners (a tool or channel they need is unavailable) and the administrator.

**What goes wrong in the room.** A connector appears disabled with a cross icon and a "Blocked by policy" explanation; Publish is blocked because every channel is blocked by a data policy; an agent does not answer because Conditional Access blocks the token; or the agent never shows up in Teams because the custom app policy has not taken effect yet.

**Evidence.**

- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/add-tools-custom-agent, 2026-12-06): blocked tools are disabled in the Add a tool panel, with a Blocked by policy explanation.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/admin-dlp-troubleshooting, 2026-12-06): if all channels are blocked by data policies you cannot publish; the Channels page shows violations and a downloadable report.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/security-conditional-access, 2026-12-06): when Conditional Access blocks the token, agents do not start a conversation or respond; users may see a blank chat or "agent isn't available".
- Confirmed on Learn (https://learn.microsoft.com/microsoftteams/teams-app-setup-policies, 2026-12-06): after you edit or assign a policy it can take a few hours to take effect. https://learn.microsoft.com/microsoftteams/platform/concepts/build-and-test/prepare-your-o365-tenant says it can take up to 24 hours for the Teams option to appear. https://learn.microsoft.com/microsoftteams/teams-custom-app-policies-and-settings shows which settings must line up.
- Portal: covered well as a document. The sample checklist has 22 items for 6 roles, including the data policy grouping, the Managed Environment and agent governance rules, the sign-in and channel rules, each connector by name, and Teams custom app upload (`admin-prereqs.js:605-720`, item 2 in the sample). What it lacks: any probe with a learner-like account, a lead time for Teams policy changes, and a Conditional Access item for makers. The facilitator guide's only rescue line is generic (`facilitator-guide.js:725`).

**Root cause.** The checklist says what to set but never proves, with a non-admin account, that the settings took effect, and does not warn that some changes take hours.

**Fix 1: add lead times, a probe, and a Conditional Access item (effort S to M, risk low).**

- `admin-prereqs.js` and `prereq-checklist.js`: add "Make this change at least 24 hours before class" to the Teams custom app item (supported by the two Learn pages above), and a "Conditional Access does not block Copilot Studio for attendees" item.
- `facilitator-guide.js`: add the probe in the walkthrough below to the T-24h checklist.
- Later (see "The class readiness check" below): automate the read of data policies if the admin API is confirmed.
- Tested by: `portal/test/admin-setup-guide.test.js`, `portal/test/prerequisites-checklist.test.js`.

**Fix 2: the walkthrough (facilitator guide, T-24h, with the administrator).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | With a non-admin attendee test account, open an agent in the class environment, select Add a tool, and find each connector the lab uses. | Each is selectable. | A cross icon with Blocked by policy: send the connector name to the administrator for the data policy item. |
| 2 | Open the agent's Channels page. | No data policy violation summary. | A summary lists blocked channels: download the report and send it to the administrator. |
| 3 | Administrator: apply the Teams custom app and org-wide app settings the lab needs, and note the time. | Settings saved. | Re-check in a few hours; changes can take up to 24 hours. |
| 4 | From a class-like device and network, sign in and chat with the test agent. | An answer arrives. | A blank chat or "agent isn't available" points to Conditional Access; ask the administrator to review it for the workshop users. |
| 5 | Share the agent link with the test account and open it in Teams. | The agent installs. | If it does not, repeat step 3 and wait; do not change policies on the day. |

**Detect early.** One week before: the probe passes. One day before: the Teams step is rechecked because it can lag. Thirty minutes before: one learner-like sign-in and one chat.

### 7. Steps that wait for minutes with no warning

**Who it hits.** The trainer (dead time with nothing to say) and learners (waiting, then losing the thread).

**What goes wrong in the room.** Knowledge sources sit at In progress, an evaluation runs for many minutes, a skill is being generated, a page takes half a minute to draw, a Teams policy has not applied. The lab says "about 20 minutes" for the module, the time was spent watching a spinner, and later modules are skipped.

**Evidence.**

- Observed in the owner's reference runs: page draws of 20 to 40 seconds, agent creation about 45 seconds, knowledge In progress about a minute, skill generation about two minutes, Preview answers that use tools up to about a minute, and an evaluation of five cases about 13 minutes.
- `docs/capture-matrix.md` known failure classes: "Pages that draw controls 15 to 30 seconds after navigation" and a create menu that needs up to 60 seconds; the companion had to learn these waits.
- Confirmed on Learn: indexing time depends on the number, size, and type of files (knowledge-add-unstructured-data); Monitor updates a few times a day (billing-credit-understand-display); Teams policy changes take hours (teams-app-setup-policies); standard evaluations "take a few minutes to run" (https://learn.microsoft.com/microsoft-copilot-studio/analytics-agent-evaluation-results). Evaluation limits: a standard test set holds up to 100 test cases (https://learn.microsoft.com/microsoft-copilot-studio/analytics-agent-evaluation-create); for the Microsoft Copilot harness a test set holds 20 conversations and a CSV can be 5 MB, and that page is marked preview (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/analytics-agent-evaluation-create).
- Portal: each catalog feature has one fixed `minutes` value (`mc-evaluate` is 30 at `features.json:3163`, `evaluations` is 30 at `:2973`). A plain text search finds a wait or duration word ("wait", "takes about", "minutes to") in the curated steps of only 4 of the 97 Copilot Studio features. `qa.js` checks estimates for consistency only. In the sample lab Step 5 (SharePoint knowledge) is 20 minutes and Step 8 (Teams and Microsoft 365) is 20 minutes for 15 sub-steps, with no wait warning.

**Root cause.** Time is budgeted as a constant per module and waits are not modeled, so neither the lab nor the facilitator guide can say "start this now, do that while it runs".

**Fix 1: model the waits (effort M, risk medium: invented timings).**

- `features.json` and the catalog validator in `catalog.js`: add an optional `waits` list per feature (`what`, `typicalMinutes`, `canStartEarly`, `source`). Require `source` (a Learn URL or "reference run"), so no timing is invented. Start with knowledge indexing, evaluation run, skill generation, publish and channel propagation, agent creation, and Preview with tools.
- `composer.js`: render one line under Do this, "This takes about N minutes. Start it, then continue with X."
- `facilitator-guide.js`: list "start early" items in the T-24h and T-30 minute checklists, give each wait a filler (a debrief question already in the guide, or the next module's concepts), and add waits to the pacing table with a warning when modules plus waits exceed the window.
- `lab-gate.js`: `wait-not-flagged` (polish) for a module whose feature has waits but whose rendered steps carry no heads-up.
- Tested by: catalog validation tests, `portal/test/lab-gate.test.js`, `portal/test/facilitator-guide-and-pptx-notes.test.js`.

**Fix 2: the walkthrough (facilitator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | During the rehearsal, time every wait and write it down. | A real number per wait. | None. |
| 2 | For each wait over two minutes, decide what the room does meanwhile: the debrief question from the guide, or reading the next module's concepts. | A named filler. | A wait with no filler: move that step before the break. |
| 3 | Start long things first: add the knowledge sources before the lecture, start an evaluation run before the talk, and make Teams changes a day early. | Knowledge shows Ready before learners ask questions; the run is finished when you come back. | Still In progress: use the direct-upload plan B from item 4. |
| 4 | Add the waits to your time plan and compare with the window. | Modules plus waits fit. | Over the window: use the cut list in item 10. |
| 5 | Say the wait out loud to the room before it starts ("this takes about five minutes, here is what we do"). | Learners stay with you. | None. |

**Detect early.** One week before: the rehearsal timings exist. One day before: start-early items are staged. Thirty minutes before: knowledge sources are added and Ready.

### 8. The lab text no longer matches the product

**Who it hits.** Learners ("I do not see that button") and the trainer.

**What goes wrong in the room.** A step names a label that moved, a picture is a placeholder or shows another harness, a troubleshooting link opens the wrong article, or a preview feature changed since the lab was built.

**Evidence.**

- 58 percent of modules in the 72 local labs use curated steps rather than steps read from a live page (see item 3). `docs/lab-builder.md:3484-3490`: generated labs are point-in-time and are not part of the monthly accuracy audit; "the remedy for an old one is to regenerate it".
- The lab gate over the 72 labs: all 72 grade "Almost ready" with zero gaps. It reported 534 pending pictures (an upper bound, because the shared screenshot library was deliberately empty for this run), 153 pictures with no harness recorded in 36 labs, and generic troubleshooting in 59 labs. It cannot see interface drift.
- 19 of the 72 labs cite a Microsoft Agent Framework page for C# or Python ("Copilot Studio (programming-language-csharp)") as the troubleshooting source for a learner stuck in Step 1 (sample lab, Step 1 troubleshooting). That page is about developer code, not the maker's screen.
- The sample Standard lab's Step 1 "From the docs" quote is the Microsoft Copilot harness article's text, and its numbered steps repeat Learn narrative ("Optionally...", a list of six things you can do next) rather than one lab action each.
- `docs/capture-matrix.md` (second real run, fixed in companion 1.8.9): the Agent Builder start screen had changed and "the lab text still describes the old heading and box" - a real example of lab text drifting behind the product. The same file (the section "The screens never seen in the product", line 383) lists 14 Standard screens that have never been seen in the product.
- Confirmed on Learn (https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/overview, 2026-12-06): describing an agent in natural language is a preview feature of the Microsoft Copilot harness, and a Microsoft Copilot harness agent cannot be transferred to the Standard harness.
- Portal already has: link checking (`linkcheck.js`), the "Check against Microsoft Learn" button and fleet dashboard (`learn-drift-dashboard.js`), step validation, the monthly catalog check (`docs/lab-builder.md:5309`), and the "Finish your lab" list. None is tied to the class date, and the lab only prints a "VERIFIED" date.

**Root cause.** A fast-moving product, a lab that is a snapshot, a majority of steps that were never read from the live page, and no rule that says "do not teach a lab older than N days without re-checking".

**Fix 1: a teach-readiness gate (effort S for the rules, M for the recheck wiring, risk low).**

- `lab-gate.js`: `stale-build` (polish after 14 days since `verifiedAt`, gap after 60; both thresholds are policy and should be constants), `catalog-steps-share` (note with the percentage of curated-step modules), `wrong-source-link` (gap for a troubleshooting link whose address contains `programming-language-` or `agent-framework`), and `harness-quote-mismatch` (gap when a Standard lab quotes the Microsoft Copilot harness article).
- `facilitator-guide.js`: print "Built DATE, verified DATE, N percent curated steps" and "Re-check against Learn within 7 days of class" on the first page.
- `composer.js`/`steps.js`: do not render a Learn narrative list as numbered steps, and take troubleshooting links from the module's own cited page.
- Tested by: `portal/test/lab-gate.test.js`.

**Fix 2: the walkthrough (facilitator guide, one week before).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | Open the lab in the portal and, under Finish your lab, choose Check now (Check against Microsoft Learn). | "Up to date", or "Microsoft Learn changed N modules". | For N above zero, use Update this lab from Microsoft Learn, then export the decks and documents again. |
| 2 | Open the Screenshot Center. | No outdated or pending pictures; each picture shows the lab's harness. | Retake them, or hide the module's picture and say so. |
| 3 | For each module marked as curated steps, run it in the rehearsal (item 3). | PASS. | Fix the step text in your copy, or demo that module yourself. |
| 4 | Open every Troubleshooting link in Step 1 to 3. | The page is about the maker experience. | Replace it with the Learn page cited under that step. |
| 5 | Note which modules are preview and say so in the opening. | Preview modules named. | None. |

**Detect early.** One week before: Check now and the Screenshot Center. One day before: a second Check now. Thirty minutes before: open the first module and compare Step 1 with the live screen.

### 9. Learners collide with each other, or leave a mess

**Who it hits.** Learners in a shared environment, the trainer, and the administrator who cleans up.

**What goes wrong in the room.** Everyone creates an agent with the same name in the same environment, so nobody can tell which is theirs; two learners add rows to the same table or files to the same library and overwrite each other; after class agents, connections, shared links, and Teams entries are left behind; a trial environment expires after 30 days and deletes the agents in it (Confirmed on Learn: environments-first-run-experience, 2026-12-06).

**Evidence.**

- Every lab uses one fixed agent name for everyone (the sample lab's agent name is in every step, from `profile.agentName`, `deliverable.js:871`). The sample inputs give no per-learner marker.
- `teaching.js:551-566` cleanup: remove the agent from the Agents page or unpublish it; delete connections and flows only for labs with tools or automation; nothing about channels, shared links, Teams entries, shared data rows, or the credit check afterward.
- The portal has already solved it for its own objects: `tools/screenshot-capture/practice.mjs:7-33` names practice agents with a fixed prefix and a short code so two runs never collide (within a 30 character limit, per the code comment; not confirmed on Learn), and `:233-275` writes a plain-language report of what was created and says how to delete it.
- Not confirmed: whether Copilot Studio rejects two agents with the same name.

**Root cause.** The lab is written for one person; the unique-name and cleanup-report patterns exist only in the capture companion.

**Fix 1: a per-learner marker and a generated cleanup table (effort S to M, risk low).**

- `composer.js` and `teaching.js`: in the first module and the prerequisites, tell learners to name their agent "Base name - your initials" and to add their initials to every file, row, or flow name they create; `facilitator-guide.js` gets a roster table.
- `teaching.js` `cleanupSection`: generate a "What you created" table from the plan (agent, connections, flows, channels and shared links, knowledge files, test rows) with where to delete each.
- `facilitator-guide.js`: an "After class" checklist (cleanup, credit check, remove test accounts and any trial environment you do not need).
- `lab-gate.js`: `shared-agent-name` (note) when the first module's sample name has no per-learner marker.
- Tested by: `portal/test/lab-builder-teaching.test.js`, `portal/test/facilitator-guide-and-pptx-notes.test.js`.

**Fix 2: the walkthrough (facilitator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | Before class, make a roster with each learner's initials. | A unique suffix per learner. | Two learners share initials: add a digit. |
| 2 | At the start, say the rule: every name you create ends with your initials; never edit another learner's data. | Everyone repeats it back. | None. |
| 3 | In each shared place (library, table), tell learners to add rows or files, never edit existing ones. | No overwrites. | Restore from the site's version history, or from your backup copy. |
| 4 | Last 10 minutes: run the cleanup table together. | Each item deleted or unpublished. | Anything left goes on a list for the administrator. |
| 5 | After class, the administrator checks the environment's agent list and the credit summary. | Only the trainer's agents remain. | Delete the rest by initials; do not leave a trial environment to expire, because that deletes its agents. |

**Detect early.** One week before: the roster. One day before: the shared library has a "Do not edit" sample set. Thirty minutes before: Step 1 shows the naming rule.

### 10. The day is longer than the room's attention

**Who it hits.** Learners (training fatigue before they touch anything) and the trainer (no plan for running late).

**What goes wrong in the room.** The training deck runs first and long, learners are tired before the labs start, the hands-on time is squeezed, and the trainer has to decide on the spot what to cut.

**Evidence.**

- Sample lab: training "about 3 hours 32 minutes" delivered first and hands-on "about 2 hours 20 minutes" (the header table). Training is fixed at 25 minutes per topic and 12 per foundations deck (`training-plan.js:64`), usually more than the 10 to 30 minutes a module takes hands-on, so the room sits through more talk than doing. With the 15-minute pre-flight and breaks that is more than six hours.
- `facilitator-guide.js:473-545` adds breaks only inside the hands-on schedule; the training block has none. The guide prints "Training Plus Hands-On" but never warns that it is long and has no cut list. `qa.js` checks estimates for consistency only.

**Root cause.** Time is summed, not judged; there is no policy for a maximum continuous talk time, and no ranked "what to cut".

**Fix 1: breaks, a warning, and a cut list (effort S, risk low).**

- `facilitator-guide.js`: schedule a 10-minute break after every 60 to 75 minutes of training; add a warning row when training plus hands-on exceeds a constant (suggest 5 hours; it is a policy choice); add a "If you are running late" table that ranks what to cut (recaps first, then the lowest-level optional topics, then the deck for a topic the learners know), using fields the plan already has (`role`, `level`, `isRecap`).
- `lab-gate.js`: `long-session` (note).
- Tested by: `portal/test/facilitator-guide-and-pptx-notes.test.js`.

**Fix 2: the walkthrough (facilitator guide).**

| Step | Do this | Expect | If it does not match |
|---|---|---|---|
| 1 | Add the training minutes, the hands-on minutes, the 15-minute pre-flight, breaks, and the waits from item 7. | A total in hours. | Over about five hours of contact time, split into two sessions or cut. |
| 2 | Put a break after every 60 to 75 minutes of talk and interleave one short hands-on task in the training block. | Learners do something every hour. | None. |
| 3 | Pick the cut list in advance: recaps first, then optional modules, then decks on topics the room knows. | A written order. | None. |
| 4 | Decide the cut at the first break if you are more than 10 minutes behind, not at the end. | A decision at a fixed point. | None. |

**Detect early.** One week before: the total is computed. One day before: the cut list is written. Thirty minutes before: confirm the end time with the customer.

## The class readiness check (the shared building block behind items 1, 2, 4, and 6)

Four of the ten risks are "a setting in the tenant was not what the class needed". A checklist document already exists; what is missing is a way to prove each item passed. The design has three layers, each useful on its own.

| Layer | What it is | Effort | Needs an admin API |
|---|---|---|---|
| 0. Readiness sheet | The portal generates, per lab, a one-page PASS, FIX, or NOT RUN sheet from the checklist items: where to look, what PASS looks like, what the fix is, and a field for the date. A small client-side script totals it into GO or NO-GO. No data leaves the browser. | S to M | No |
| 1. Local checks | `tools/lab-builder/class-readiness.mjs` run on a learner-like machine: browser version (Learn: Edge or Chrome 122 or later, Firefox 127 or later, Safari 17 or later, https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-subscriptions), reachability of the sign-in and service hosts the checklist lists, and a WebSocket test. The commercial service addresses are shown in the table at https://learn.microsoft.com/microsoft-copilot-studio/requirements-licensing-gcc ("commercial URLs for contextual reference"); that page is not a complete allow list. | S | No |
| 2. Tenant checks | An administrator-run script that reads credits allocation, the authors group, tenant settings, data policies, and environment roles and prints PASS or FIX per checklist item. | L | Yes: the cmdlets or endpoints are not confirmed; confirm each on Learn before coding and fall back to layer 0 for any that cannot be read |

Every check carries the same fields: id, the checklist item it proves, the Learn URL, the PASS rule, the FIX sentence, and the manual path for people who cannot run the script. A check that cannot be automated stays on the sheet.

## What the portal already covers well, and what it only half covers

| Area | Covered well (do not rebuild) | Only half covered |
|---|---|---|
| Administrator preparation | A deterministic administrator guide and prerequisites checklist per lab: roles, data policy grouping, Managed Environment rules, sign-in and channel rules, connectors by name, SharePoint site, Teams custom apps, capacity, network hosts (`admin-prereqs.js`, `prereq-checklist*.js`, `admin-guide*.js`) | Credits (item 1), authoring and publish settings (item 2), lead times and a probe (item 6) |
| Trainer preparation | A T-24h runbook, a 15-minute pre-flight, per-module roadblock tables, a sample-files inventory, and a SharePoint readiness block (`facilitator-guide.js:473-563`, `:694-730`, `:970-1008`) | Rehearsal record (item 3), canary check (item 4), waits (item 7), cut list (item 10) |
| Build-time honesty | Blockers that stop a build and ask a human when Learn or sources fail (`blockers.js`); link checking that drops dead citations (`linkcheck.js`); Learn-derived steps labeled by source; "Not confirmed" and "Unverified" flags | Nothing ties age or curated-step share to the class date (item 8) |
| Lab quality | The lab gate: cut-off steps, missing sections, pending pictures, stale Microsoft Copilot wording, wrong-harness pictures, connector internal names; it runs at build (`generator.js:1318`) and in the portal (`server.js:1559`) | It cannot see unanswerable questions (item 5), trial claims (item 2), or wrong-source links (item 8) |
| Drift | "Check against Microsoft Learn", the fleet dashboard (`learn-drift-dashboard.js`), step validation (`docs/step-validation.md`), the monthly catalog check (`docs/lab-builder.md:5309`) | No live run of the steps (`docs/step-validation.md:126`) |
| Screenshots | The Screenshot Center, per-slot harness proof, and a practice agent with a unique name and a report of what it created (`practice.mjs:7-33`, `:233-275`) | 14 Standard screens never seen; pending pictures reach the handout |
| Preview and region | A "Preview features" bullet in the licensing block (`teaching.js:571-590`), "How this differs" availability notes, and an administrator item for generative AI and cross-region data movement | No check of the class environment's region (rest of the list) |

## Rest of the list (the next 10, one line each)

1. **Generative AI not available in the environment's region.** Confirmed on Learn (https://learn.microsoft.com/power-platform/admin/geographical-availability-copilot, https://learn.microsoft.com/troubleshoot/power-platform/copilot-studio/generative-answers/generative-ai-not-available): not every region or language has it, and the agent can answer "Features with generative AI are not available in your environment"; the checklist item exists but nothing checks the environment's region.
2. **A preview feature is unavailable or changed in the tenant.** Learn marks natural-language creation and the upgrade path preview; the lab says so per module but the opening slide does not list them.
3. **Conditional Access or multifactor prompts stop a learner mid-class.** Confirmed on Learn (security-conditional-access); not in the checklist (item 6 adds it).
4. **Wrong account or profile in the browser.** The T-24h list covers a clean profile; add the supported browser versions and a "sign out of other accounts" line.
5. **The network allow list covers only data-plane hosts.** The checklist lists four hosts for the sample lab, not the maker site, sign-in hosts, or WebSockets; layer 1 of the readiness check covers it.
6. **A flow or tool needs a connection each learner must create.** The reference labs record prompts about connections and a publish warning that tools use the author's credentials; the lab has no per-learner connection step.
7. **The approval or email path was never run end to end.** In the reference labs no approval email was triggered; learners cannot confirm a result that nobody has seen.
8. **A Dataverse table must exist before the lab, and nobody creates it.** Named in the reference start-here note; the generated checklist only says "a Dataverse table" (item 5 covers the data).
9. **The AI-reworded passages are wrong.** The facilitator guide has a "How This Lab Was Written" block; there is no per-passage review list for the trainer.
10. **An unreviewed topic deck is presented as if it were vetted.** The guide flags "Review before you present" per deck; the cover slide of the deck itself does not.

## What I could not assess

- **Live product behavior.** No tenant was used, so every product claim is from Learn or a prior reference run. Whether Copilot Studio rejects two agents with the same name, and the 30-character agent name limit, are not confirmed on Learn.
- **The initial length of the Copilot Studio trial.** Learn says an expired trial can be extended by 30 days and agents keep working up to 90 days after expiry; the first term is not stated in the pages read.
- **Credit rates per activity.** The billing rate table was not fetched; the only numbers here are single observations from the reference runs.
- **Admin APIs for the tenant-readiness script.** I did not confirm any cmdlet, REST endpoint, or permission for reading data policies, credits allocation, tenant settings, or license assignments. Layer 2 of the readiness check depends on this.
- **A complete Copilot Studio allow list.** I found the Microsoft Copilot endpoints page and the US Government table, not a commercial Copilot Studio list.
- **The PowerPoint training and lab decks.** I read how they are planned and timed, not the slides themselves or their speaker notes.
- **Products other than Copilot Studio.** Foundry, SharePoint AI, the Microsoft 365 Copilot hub, the Power Platform AI hub, and Agent Builder labs were only checked through the administrator prerequisites code, not read as labs.
- **The Customer Conversation harness, sovereign clouds, languages other than US English, and accessibility.**
- **The owner's four reference decks.** They are not in the repo; nothing here relies on them.
- **Whether the pending-picture count is real.** I ran with an empty shared screenshot library on purpose, so 534 is an upper bound.

## Recommended build order

Build these three first. Each is a small, independent work item.

**Why these three.** Items 1 and 2 are the earliest, widest failures and are mostly correcting facts, so the work is small and the risk is low. Item 5 is a deterministic generator bug seen in a real lab, with a clear test. Item 3 is the cross-cutting detector but needs a new surface, so it follows. If only one thing is done, do work item A.

### Work item A: licensing and credits are never wrong or missing (items 1 and 2)

**Spec.** In `portal/lib/lab-builder/composer.js:398` and `portal/lib/lab-builder/products.json:27`, replace "a free trial is enough for everything here" with a sentence that a trial can create and test agents but cannot publish, so labs with publish steps need a license or pay-as-you-go billing, linking https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing. In `teaching.js:573` use that same URL for the "Copilot Studio billing and licensing" link. In `admin-prereqs.js` add Required items, each with its Learn URL and an administrator role: "Copilot Credits assigned to the class environment" (when the harness is `microsoft-copilot` or the lab is combined; a lighter "only if learners publish" version for Standard), "Copilot Studio authors security group contains every attendee", "Publish bots with AI features is on", "No Copilot Studio viral trial license on attendee accounts", and "Tenant-level licensing is in place"; add the matching copy and role mapping in `prereq-checklist.js`. In `facilitator-guide.js` add to the T-24h checklist "publish a blank agent with the attendee test account" and "the capacity summary shows credits for the class environment", and add a "Credit budget" block to section 1 with a link to the agent-use estimator named on the billing overview page, with no rates stated. In `lab-gate.js` add `credits-not-mentioned` and `trial-publish-claim` (both gap) with messages and fixes in the existing style. **Tests:** extend `portal/test/admin-prereqs-and-module-export.test.js`, `portal/test/prerequisites-checklist.test.js`, `portal/test/admin-setup-guide.test.js`, `portal/test/facilitator-guide-and-pptx-notes.test.js`, `portal/test/lab-builder-teaching.test.js`, and `portal/test/lab-gate.test.js` (one failing-then-passing case per new rule and item). **Definition of done:** a rebuilt Microsoft Copilot harness lab and a rebuilt Standard lab with a publish module both show the new items; the lab gate reports neither new finding on them; the old sentence appears nowhere (`grep` for "enough for everything here"); the new Learn URLs pass the link check; `node --import ./test/setup-isolate-user-products.mjs --test --test-concurrency=4 --test-timeout=900000` on the touched files and then the full portal suite pass; `python validate_labs.py` passes.

### Work item B: scenario data matches the module, and every final question has a source (item 5)

**Spec.** In `portal/lib/lab-builder/scenario-profiles.json` add a parallel list to each department's `knowledgeSources` giving each source a kind (`documents`, `table`, or `web-service`), with a validator in the code that loads it that fails when the lists differ in length. In `portal/lib/lab-builder/deliverable.js` `buildFeatureScenarioNote` (lines 866 to 880), replace `sources[idx % sources.length]` and `questions[idx % questions.length]` with a pick by the kind the module needs (documents for knowledge modules, table for Dataverse modules, web service for tool modules), falling back to "use the sample file named X" when the profile has no source of that kind. In `module-samples.js` generate a sample file for every source the lab names (a document, a CSV for a table with plain import steps, a stub for a web service) or drop the source and the questions that depend on it. In `prereq-checklist.js` name those generated files in the content-owner items. In `lab-gate.js` add `scenario-source-mismatch` (gap) and `question-unanswerable` (gap); the second compares the questions the lab promises with the sources the modules add (use `manifest.modules` and the profile). **Tests:** new fixtures in `portal/test/lab-gate.test.js` (a lab with a SharePoint module that names a web service must report `scenario-source-mismatch`; a final test question with no source must report `question-unanswerable`), and a generation test in `portal/test/lab-builder-teaching.test.js` that builds the Energy and Resources Standard lab with 8 modules and asserts Step 5 names a document source and Step 6 names the table or a sample file. **Definition of done:** rebuilding that lab gives no mismatch finding; every final test question has a named source; sample files exist for every named source; no existing test regresses; `python validate_labs.py` passes.

### Work item C: the rehearsal record (item 3)

**Spec.** Add `portal/lib/lab-builder/rehearsal.js` exporting `buildRehearsalSheet(labDir)` (reads `manifest.json` and `index.md`, returns one row per numbered step and per final test question with the statuses PASS, PARTIAL, NOT RUN, LIMITATION, a note, and a measured minutes field), `renderRehearsalSheet(sheet)` (Markdown) and `summarizeRehearsal(record)`. Add `tools/lab-builder/rehearsal.mjs` with `--lab <folder> --init` to write `rehearsal.json` and the sheet, and `--record` to total a filled sheet into `manifest.json` under `rehearsal` as `{ date, counts }` only, with no names. In `facilitator-guide.js` print "Rehearsed on DATE: N pass, N fix, N not run" or "NOT REHEARSED" on the first page. In `lab-gate.js` add `not-rehearsed` and `rehearsal-stale` (polish; stale means older than the lab's `verifiedAt` or 14 days). Defer the portal screen and the sixth "Finish your lab" step to a follow-up. **Tests:** a new `portal/test/rehearsal.test.js` (sheet has one row per step and question; the record keeps counts and no name; the manifest round-trips), plus gate and guide cases. **Definition of done:** the CLI produces the sheet for a generated lab in a throwaway folder; the guide shows "NOT REHEARSED" until a record exists and the counts after; the gate flags a stale record; all touched tests and `python validate_labs.py` pass.

### The next four, in order

1. **The teach-readiness gate (item 8, effort S):** `stale-build`, `catalog-steps-share`, `wrong-source-link`, and `harness-quote-mismatch` in `lab-gate.js`, plus the first-page line in the facilitator guide.
2. **Waits (item 7, effort M):** the `waits` field in the catalog, the heads-up line in the lab, and the start-early and filler lines in the guide.
3. **Knowledge canary and plan B (item 4, effort M).**
4. **Readiness sheet, layer 0 (the class readiness check, effort S to M), then breaks and the cut list (item 10, effort S) and the per-learner marker and cleanup table (item 9, effort S to M).**

## Appendix: Microsoft Learn pages read for this document (2026-12-06)

Credits and billing: `microsoft-copilot-studio/agents-experience/billing-credit-overview`, `.../enforcement-policy-credits`, `.../billing-credit-understand-display`, `power-platform/admin/manage-copilot-studio-copilot-credits-capacity`, `troubleshoot/power-platform/copilot-studio/licensing/throttling-errors-agents`, `microsoft-copilot-studio/requirements-messages-management` (overage enforcement), `microsoft-copilot-studio/billing-licensing`. Licensing and access: `microsoft-copilot-studio/requirements-licensing-subscriptions`, `.../environments-first-run-experience`, `troubleshoot/power-platform/copilot-studio/licensing/publish-license-error`, `microsoft-copilot-studio/guidance/sec-gov-phase3`. Knowledge: `troubleshoot/power-platform/copilot-studio/knowledge/sharepoint-no-response`, `microsoft-copilot-studio/knowledge-test`, `.../knowledge-add-unstructured-data`. Policy and Teams: `microsoft-copilot-studio/agents-experience/add-tools-custom-agent`, `.../admin-dlp-troubleshooting`, `.../security-conditional-access`, `microsoftteams/teams-app-setup-policies`, `microsoftteams/platform/concepts/build-and-test/prepare-your-o365-tenant`, `microsoftteams/teams-custom-app-policies-and-settings`. Harness, region, evaluation: `microsoft-copilot-studio/agents-experience/overview`, `power-platform/admin/geographical-availability-copilot`, `troubleshoot/power-platform/copilot-studio/generative-answers/generative-ai-not-available`, `microsoft-copilot-studio/analytics-agent-evaluation-create`, `.../analytics-agent-evaluation-results`, `.../agents-experience/analytics-agent-evaluation-create`, `.../requirements-licensing-gcc`.

All of these are under `https://learn.microsoft.com/`.

## Lab gate counts behind items 3 and 8

Over the 72 generated labs on this computer, run with `tools/lab-builder/lab-gate.mjs --json` and an empty throwaway screenshot library.

| Finding | Severity | Labs | Count |
|---|---|---|---|
| `pending-picture` | polish | 72 | 534 pictures (upper bound) |
| `generic-troubleshooting` | polish | 59 | 81 modules |
| `harness-not-recorded` | polish | 36 | 153 pictures |
| `not-confirmed` | note | 24 | 69 lines |
| `long-title` | polish | 8 | 8 |
| `unverified` | note | 4 | 8 lines |
| `run-on-substeps` | polish | 4 | 26 steps |
| `generic-check`, `no-picture` | polish | 1 each | 1 each |
| Any `gap` | gap | 0 | 0 |

Grade for all 72 labs: Almost ready. The gate is doing its job on structure; it has no way to see the problems in this document, which is why the fixes above add rules to it.
