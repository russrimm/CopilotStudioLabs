# Capture matrix

The capture matrix measures how often the Screenshot Center takes a picture successfully across realistic lab selections, and tells you what to fix when it does not. It builds labs through the portal's own routes, queues captures for your paired Local Capture Companion, waits for each one, and writes `results.json` and a plain-language `report.md`.

It lives in `tools/capture-matrix/`. It uses only Node (no new dependencies) and talks only to a portal on your own computer.

## Run it

Start the portal and the companion the way you normally do, and check the Screenshot Center says **Companion connected**. Then, from the repository root:

```powershell
# 1. A dry run first: builds the labs and reads each one's dry plan. Nothing is captured, no companion is needed.
#    (It uses lab builds, which the portal limits to 10 per hour: see "The build limit" below. Add --only a,b,c to dry-run a few.)
npm run capture-matrix:dry -- --portal http://127.0.0.1:3005 --out capture-matrix-results\dry

# 2. The quick plan (10 combinations, about 90 minutes).
npm run capture-matrix:quick -- --portal http://127.0.0.1:3005 --out capture-matrix-results\quick-1

# 3. Later, the full plan (28 combinations, several hours).
npm run capture-matrix:full -- --portal http://127.0.0.1:3005 --out capture-matrix-results\full-1
```

The same commands without npm: `node tools/capture-matrix/run.mjs --plan quick --portal http://127.0.0.1:3005 --out <folder>`.

| Option | What it does |
| --- | --- |
| `--portal <url>` | The portal (default `http://127.0.0.1:3005`). Only a portal on this computer, unless you add `--allow-remote`. |
| `--plan <name or file>` | `quick`, `full`, or the path of a plan file (see [Plans](#plans-are-data-files)). Default `quick`. |
| `--out <folder>` | Where `results.json`, `report.md`, and `run.log` go. Default `capture-matrix-results/<plan>-<date and time>` (ignored by Git). |
| `--dry` | Build the labs and read their dry plans. Queues no capture. |
| `--plan-only` | Only read the portal's topic lists and say how many topics each combination would select. Builds nothing. |
| `--only a,b` | Run only those combination ids. |
| `--resume` | Continue a run: skip combinations the earlier run in `--out` finished. Needs `--out`. |
| `--max-minutes <n>` | Stop cleanly after `n` minutes. The job that is running is canceled after its current slot, and what finished is saved. |
| `--label <text>` | Prefix of the labs it builds (default `Matrix test`). |
| `--retake-failed` | After each combination, queue its failed slots once more, to tell a timing problem (it recovers) from a deterministic one (it does not). It doubles the capture requests, and the portal allows 60 capture job changes per hour. |
| `--learn` | Ground the labs in Microsoft Learn. Off by default, so a build takes seconds and is the same every time. |
| `--poll-seconds`, `--job-timeout-minutes` | How often to read a job, and the longest one job may take before it is canceled. |

Exit codes: 0 finished with PASS (or a dry run), 2 finished with a FAIL verdict, 1 error or bad arguments, 130 interrupted.

### Before the first real run

1. **Consent.** Automatic capture must already be allowed in the Screenshot Center, at the level that lets the computer build a practice agent (**Build the agent from scratch**). The tool only reads the consent; it never changes it.
2. **Whose companion.** A companion only takes captures from the person who paired it. If you paired it from your browser, set `CAPTURE_MATRIX_CLIENT_ID` to that browser's private id: the `labBuilder.clientId.v1` entry in the portal page's local storage (open the browser's developer tools, then Application, then Local storage). Treat it like a password: set it in your shell for the run, never paste it into a chat or a file. The tool sends it as a header and never prints or saves it. With sign-in on, the portal knows who you are and no id is needed.
3. **Addresses (optional).** Product addresses come from your portal's Capture settings, or from environment variables that apply to the run only: `CAPTURE_MATRIX_SHAREPOINT_SITE_URL`, `CAPTURE_MATRIX_FOUNDRY_URL`, `CAPTURE_MATRIX_POWER_PLATFORM_URL`, `CAPTURE_MATRIX_M365_ADMIN_URL`, `CAPTURE_MATRIX_AGENT_BUILDER_NAME`. The combination that uses **your own existing agent** needs `CAPTURE_MATRIX_AGENT_NAME` (its exact name) or `CAPTURE_MATRIX_AGENT_URL`; without one it is skipped and says so. Values are held in memory and sent to the portal only; the results record yes or no for each.
4. **The build limit.** The portal allows 10 lab builds per hour (`LAB_BUILDER_RATE_MAX`), and a dry run builds labs too. The quick plan alone fits; a dry run of the quick plan followed at once by the quick run does not, and neither does the full plan. When the portal says it is out of builds, the tool waits out the `Retry-After` it sends (or stops with a note when the time budget is shorter than the wait). To avoid the waits, start the portal with `LAB_BUILDER_RATE_MAX=60`, or dry-run only a few combinations with `--only`.

### What it creates

- **In the demo tenant, through the companion:** one practice agent per lab that needs one, named `Classic shots - ...` or `Copilot shots - ...` followed by a short form of the lab title (so `Matrix`) and a four character code. Instructions, a public website as knowledge, and test messages are added to those agents, exactly as a normal automatic capture does. The tool prints the agent names at the end and records them in `results.json` and `report.md`. **Neither this tool nor the companion ever deletes anything**, so delete those agents yourself when you are done.
- **In the portal:** one generated lab per combination, titled `Matrix test - <combination id>`, and one capture job per combination. The pictures belong to those labs. As with any capture, the portal adds verified pictures of shared slots to the shared library and never replaces a picture you marked accurate. The tool itself copies no picture anywhere.

### How long, and how to stop

Plan on about 90 minutes for the quick plan (each combination builds its own practice agent, which takes a few minutes, then takes each slot in turn). The full plan is several hours.

Press Ctrl+C once: the tool asks the portal to cancel the job that is running, the companion stops after its current slot, what finished is saved, and the report is written. Press it twice to quit at once (the job still stops when the companion next checks in). Closing the window the companion opened pauses that job instead. `--max-minutes` does the same thing at a time you choose. Run again with `--resume --out <same folder>` to continue.

### Clean up

```powershell
node tools/capture-matrix/run.mjs cleanup --out capture-matrix-results\quick-1          # lists the labs the run built
node tools/capture-matrix/run.mjs cleanup --out capture-matrix-results\quick-1 --yes     # deletes them
```

Cleanup removes only labs the run recorded, and only if their title still starts with the run's label. The portal keeps each lab's real pictures first, as it does for any delete. The practice agents in the tenant are not touched: delete them in Copilot Studio yourself.

## The option matrix

Each combination is one realistic selection a trainer could make in the Build a Lab wizard and the Screenshot Center. The dimensions, and what the tool sends:

| Dimension | Values | What changes |
| --- | --- | --- |
| Product | Copilot Studio, Microsoft 365 Copilot Agent Builder, Microsoft Foundry, SharePoint AI (full plan adds Power Platform AI hub and the Microsoft 365 Copilot hub) | Which pages the computer opens, and whether the shots need an address from Capture settings. |
| Harness (Copilot Studio) | `standard` (shown as Standard, also called the classic experience), `microsoft-copilot`, or a lab that covers `both` | Standard slots are taken after the switch to the classic experience in a second tab; Microsoft Copilot slots stay in the default experience. Each harness gets its own practice agent. Customer Conversation is never built by the computer, so it is not in the plans. |
| Level | 100, 200, 300 | Which topics exist and how many slots need an admin screen or another product. |
| Topics | the portal's suggested set, the first few, a large set, or a named list | How many slots, and which recipes run. A plan names topics by rule or by id; the tool reads the portal's own list and drops an id the portal no longer has (it says so). |
| Capture on build | on or off | On: the build request carries `captureScreenshots: true` and the portal queues its own plain job (only what is missing, a visible window, the lab's own agent choice). Off: the tool sends the Screenshot Center's request after the build. |
| Hide the browser window | on or off | Adds `options.background: true` to the Screenshot Center request. It does not apply to capture on build (the portal never sends it there), so the plan refuses that pair. |
| Agent source | created or own | `created`: the practice agent the computer builds. `own`: your existing agent, from `CAPTURE_MATRIX_AGENT_NAME` or `CAPTURE_MATRIX_AGENT_URL`. |
| Scope | all or only missing | `all` retakes every slot. `missing` skips slots the lab or the shared library already has a picture for, which is why most combinations use `all`: with `missing`, slots already in the library are not attempted. |

The lab is built with Microsoft Learn grounding and AI rewording off by default (the capture slots do not depend on them), the energy and resources industry, and no departments.

**Quick plan** (`plans/quick.json`, 10 combinations, 79 slots of which 48 are automatic in a dry run at this commit): Standard level 100 with the suggested topics; Microsoft Copilot level 100 suggested; Standard level 200 with three topics and the window hidden; Microsoft Copilot level 200 with three topics and capture on build; Standard level 300 with one topic; Standard level 100 with your own agent; Agent Builder levels 100 and 200; Foundry level 100; SharePoint AI level 100.

**Full plan** (`plans/full.json`, 28 combinations, 332 slots of which 166 are automatic): the quick plan's dimensions across all three levels for both harnesses, a lab for both harnesses, a large set of topics, only-missing runs, capture on build and hidden-window variants for every product, and all six products.

### Plans are data files

A plan is a JSON file (see `plans/quick.json`). The tool checks it, names every problem at once, and refuses combinations the portal cannot honor. To try your own, copy a plan file and pass it with `--plan <file>`. A combination has `id`, `products`, `harness`, `level`, `topics` (`{ "pick": "suggested" }`, `{ "pick": "first", "count": 3 }`, `{ "pick": "large", "count": 14 }`, or `{ "pick": "ids", "ids": [...] }`), and optionally `captureOnBuild`, `hideBrowser`, `agentSource`, `scope`, `industry`, `roles`, `estimatedMinutes`.

## Reading the report

Open `report.md`. It starts with the verdict line, then the numbers.

**Success** means the picture was accepted by the portal's checks without a person (status `captured`). A picture that was taken but waits for a person to accept it (`needs-review`) is counted on its own: it is not a success and not a failure.

| View | Slots counted | Why it exists |
| --- | --- | --- |
| A. Attempted and automatic | Slots the computer was expected to take by itself and tried (captured, needs review, failed, or never got its turn). Left out: slots that stop by design, slots held back for a missing setting, and interrupted slots. | The honest rate of the computer doing what it promises. The verdict uses this one. |
| B. All slots in the lab | Every slot the capture covered. | What a trainer sees on the lab page. |
| C. Slots a trainer would expect to work | View A plus the slots held back for a missing setting (an address, the agent, consent). | Shows what one setting in Capture settings would recover. |

**Verdict.** PASS needs view A at 80 percent or more overall and 60 percent or more in every product (Copilot Studio is split by harness, because the two harnesses take different paths), and no combination left unmeasured (a combination whose job nobody claimed, that stalled, or that timed out). Anything else is FAIL, followed by the three biggest causes and the kind of remedy each calls for. A dry run says `NOT MEASURED`.

**Fixable versus by design.** Every cause the portal can report has a class and a written reason in one table, `CAUSE_CLASS` in `tools/capture-matrix/lib/classify.mjs`. Change a line there and rerun to see the numbers under your own reasoning.

| Class | Meaning | Examples |
| --- | --- | --- |
| By design | The computer stops on purpose: a person has to do the step, a safety rule forbids it, or no recipe reaches the screen yet. | `needs-credits`, `needs-connection`, `needs-files`, `needs-admin`, `needs-other-product`, `blocked-by-safety`, `manual`, a guided screen the plan never promised |
| Missing setting | Held back until an address, the agent, or consent is set, or a one-time sign-in is done. | `no-agent`, `no-site`, `no-address`, `address-blocked`, `scratch-off`, `needs-sign-in` |
| Interrupted | Stopped by a person, a closed window, or a busy browser profile. Not a result. | `stopped`, `browser-closed`, `browser-busy` |
| Fixable | The computer should have taken the picture and did not. These count against the rate. | `automation-failed`, `blank-page`, `harness-switch-failed`, `agent-create-failed`, `sign-in`, `run-stopped`, `wrong-screen` |

A slot the dry plan calls automatic that the computer started and ended on a person (`needs-you` after an attempt) counts as `automation-failed`: the plan promised it. A slot the plan never promised is by design, whether or not the computer looked at it.

The report also shows each combination, a table by product and harness, a table by cause with an example slot and the short reason keys seen, why pictures needed review (the portal's own check codes), the slowest slots, retry statistics, the combinations that did not run to a result, and what the run created.

**Retries.** The portal counts each time the computer starts a slot (since companion 1.8.7 and the portal that came with it, a progress line is not a start: the first real run counted every progress line, so a normal slot showed 2 or 3 attempts, and its start time was its last progress line). Retries inside one start (a longer wait, a new tab) belong to the companion and are not visible to the portal. With `--retake-failed`, a second pass queues each combination's failed slots once more and the report says how many recovered: a slot that recovers is a timing problem, one that does not is deterministic.

**Why a slot did not succeed, in the report.** Every non-success has a short key from a fixed list, never a sentence: the screens the companion stops on for lack of a recipe are named per slot (`standard-unseen:<slot>`, `agent-builder-unseen:<slot>`), the named stops carry `stops-...`, a picture that was taken is named by its first picture check (`check:harness-unproven`, `check:labels-missing`, and so on), a missing address is named by what the portal asks for (`setting:foundry-project`, `setting:sharepoint-site`, built from the portal's own table), and the steps of a failed recipe are named by their step id. A failure whose sentence is not on the list is named by the recipe step that failed (`step:<id>`), else by the portal's cause (`cause:<code>`); a slot is only called "a reason this tool does not know yet" when it has no sentence, no step, and no known cause. A picture whose only check is the recipe's own request for a person (`recipe-review`: a test trace, a citation, a refusal) is counted as by design under the cause `person-checks`: the computer took it and a person always confirms it.

**A sign-in that needs a person.** A combination whose product has no saved sign-in on the companion's computer is not started (status `needs-sign-in`). Since 1.8.8 the same status is given to a combination whose every started slot ended on a sign-in page (or whose job stopped before any slot because the browser was not signed in): a saved sign-in that no longer works. No recipe can fix that, so its slots get the cause `needs-sign-in`, they stay in views B and C, they leave view A, and the notes say what to do. A job where only some slots hit a sign-in page keeps those as failures in view A, because that is the computer misjudging a page. Sign in once (`node companion.mjs --setup-account`), then run again with `--resume`.

## Privacy

The tool never prints or saves cookies, tokens, tenant or subscription ids, account names, email addresses, addresses of tenant resources, or text from a page. It works two ways at once:

- **By construction.** `results.json` holds only slot ids (file names), statuses, cause codes, the portal's own title for each cause, short keys from a fixed list (for example `create-menu-not-found`), recipe step ids, counts, seconds, combination ids, lab ids, job ids, and practice agent names shaped like the companion's own (`Classic shots - ...`). The sentence a failed slot carries is read once in memory, matched to a key, and dropped. The portal's caller id and your tenant settings are held in memory and sent to the portal only; the results record yes or no.
- **By a last-chance check.** Every line printed or written is scrubbed of email addresses, ids, tokens, cookies, addresses, and tenant host names, and each file is checked again before it is written. The report says if that check ever had to change a line.

It never copies a picture, never deletes anything in the tenant, never changes your consent or capture settings, and never opens a window.

## What was checked offline

The runner is proven against a throwaway portal on a random port, the real companion running headless in the same process, and the repository's pretend Copilot Studio (no visible window, no real data folder, only made-up names and example.com addresses): `npm run capture-matrix:test`. The tests cover plan loading, the option to request mapping, the success rate math in all three views, the verdict thresholds, redaction, resume, the time budget, Ctrl+C, a job nobody claims, a stalled job, the build limit, and a real end-to-end run with a success, slots that stop by design, and a deliberate failure.

What cannot be checked offline: whether the real product pages match what the recipes expect, how long the real pages take, and how the real tenant treats a new practice agent. Those are what the first real run is for.

## Known failure classes (what the first run should confirm)

This list is read from the documentation and code comments, not from real traces. "Handled" means an explicit guard or recovery exists in the code; it does not mean the path is proven on a real tenant. Files are under `tools/screenshot-capture/` unless noted.

| Class | Surfaces as | Handled? | Where, and what to confirm |
| --- | --- | --- | --- |
| The lower left **More options** button clicked instead of **More create options** while the Agents list is still drawing | `agent-create-failed`, `automation-failed` | Robustly (offline); real timing unverified | Exact-name lookup, a wait of up to 60 seconds, the menu must list the expected option, a different dialog is closed with Escape and named (`executor.mjs`, `scratch-recipes.mjs`, README "Troubleshooting"). Confirm the list draws inside 60 seconds. |
| **Open classic experience** opens a new tab | `harness-switch-failed` | Robustly in code; verified on a real tenant for the switch, the tab, the Agents list and the tab strip only | The companion follows the new tab, closes the first, and falls back to the preview address (`harness-run.mjs`, README "Harnesses"). Standard agent creation and a full Standard capture are not yet verified on a real tenant. |
| Read-only **Instructions** box on a Standard Overview page | `automation-failed` | Handled | A step must see **Save** and **Cancel** before typing, and clicks **Edit Instructions** otherwise (`scratch-recipes.mjs`, `scratch.mjs`). Confirm on a Standard agent that already has instructions. |
| Pages that draw controls 15 to 30 seconds after navigation | `automation-failed`, `agent-create-failed` | Partly | The create menu waits up to 60 seconds and the agent list 45 seconds; other waits are bounded by `findMs` (7 seconds) and the page-ready wait. Look for slots that fail on the first control of a page. |
| Practice agent name capped at 30 characters; two agents with one name | `agent-create-failed` | Partly | A short title plus a four character code; the exact name is searched and an ambiguous name stops instead of guessing (`scratch.mjs`, `practice.mjs`). Confirm two matrix labs never collide. |
| The Microsoft Copilot **create menu** has three agent types | `agent-create-failed`, `automation-failed` | Partly | The menu must prove the Microsoft Copilot option; the form after the choice is not yet seen working on a real tenant (`portal/lib/capture/dry-plan.js` says so). |
| **Customer Conversation** harness | `needs-you` | Never built on purpose | The computer does not build one. Not in the plans. |
| Agent Builder slots that need a person | `no-recipe`, `needs-other-product`, `needs-admin` | Safe stop, not automatic | Only the start screen has a recipe, so most Agent Builder slots stop by design (1 of 7 slots is automatic in the quick plan). Expect a low rate in view B and a high one in view A. |
| Foundry, SharePoint, Power Platform slots that need an address | `no-address`, `no-site`, `address-blocked` | Held back with a plain sentence | The host allow-list checks the address before any page opens. Set the addresses (see Before the first real run) or expect view C to be much lower than view A. |
| Sign-in prompts, loops, and Conditional Access | `sign-in`, `run-stopped` | Partly | A recognized sign-in failure stops further attempts, and a sign-in that fails three jobs in a row stops the companion on purpose. Whether a hidden window can recover from a later prompt is the thing to watch in the hidden-window combinations. |
| The browser is signed in with the wrong account | `needs-account` | Partly | An account check runs against your addresses; with none set, it relies on what you confirmed once. |
| The window is closed, or an earlier window holds the profile | `browser-closed`, `browser-busy` | Robustly | The slots pause and can resume; the matrix counts them as interrupted, not as failures. |
| **Hide the browser window** | `sign-in`, `run-stopped`, `browser-closed` | Partly | A hidden run falls back to a visible window if the product asks for a sign-in at the start; a later prompt in a hidden window stops the rest with a message. |
| The newer agent layout has no separate Knowledge, Topics, Tools, or Settings pages | `control-not-found`, `automation-failed` | Partly | The tab strip is read after the page settles and a missing page is named; the newer layout is verified on a demo tenant only for the steps in "Build the agent from scratch" (README). |
| Test pane answers that stream, cite, or refuse | `needs-review` | Cannot be judged | The computer waits for a finished answer but cannot judge citations, so a person looks at every such picture. These show up as review reasons, not failures. |
| License, plan, quota, or MFA prompts | `run-stopped` | Stops on purpose | The run stops and clicks nothing more. Resolve the prompt, then run again. |
| The account cannot create agents | `agent-create-failed` | Partly | A missing or disabled create control gets a plain sentence; it cannot always tell a permission from a renamed control. |
| Consent missing, or the companion is too old | `scratch-off`, `needs-practice-agent`, a note on the job | Handled | The tool checks consent first and stops with the fix. An older companion runs the older way and its pictures are saved for review. |
| The portal's picture checks flag a correct picture | `needs-review` (`labels-missing`, `screen-unproven`, `harness-unproven`, `people-not-masked`, `landing-page`, `duplicate-picture`) | Reported, not decided | The report lists the codes. A high review count with a correct picture is a matcher or evidence problem, not a capture problem. |
| A slot the dry plan calls automatic, but the practice-agent run has not seen the screen | `automation-failed` (the sentence says the screen "has not been seen yet") | Found by the offline run | In an offline run of the Standard level 100 lab, 7 of 11 slots the dry plan calls automatic ended on a person with a "not seen in the real product" sentence. Those sentences come from the companion's code, so expect the same on a real tenant. It is the first thing to compare between the dry plan and the real result. |
| A slot the dry plan calls automatic, but the practice-agent run has not seen the screen | `automation-failed` (the sentence says the screen "has not been seen yet") | Fixed in 1.8.7: the dry plan now says so | In the first real run, 13 of the 15 `automation-failed` Standard slots were of this kind. For a practice agent built from scratch, the dry plan and the Screenshot Center now call such a Standard slot "needs you" with the exact sentence, so the plan and the run agree (for an agent of your own the recipe still runs and its picture is reviewed). |
| Slots already in the shared library under scope `missing` | none: the slot is not attempted | Robustly | Why most combinations use `all`. A combination that finds nothing to capture is recorded as `nothing-to-capture`, not as a failure. |
| One capture per lab at a time | HTTP 409 `lab-busy` | Robustly | Each combination builds its own lab, so the matrix never collides with itself; a capture you started on another lab keeps the companion busy, so start nothing else during the run. |

## What the first real run showed, and what changed (companion 1.8.7)

The first real run (the quick plan, companion 1.8.6) ended FAIL: 13 of 42 attempted-and-automatic slots succeeded (31.0 percent). This is what each cause turned out to be and what was done. "Offline" means proven against the pretend Copilot Studio in headless Chromium; "Real tenant" is what only the next run can confirm.

| Finding | Cause | Change | Expected effect | Real tenant |
| --- | --- | --- | --- | --- |
| 15 slots `automation-failed`, 13 of them Standard | The plan called slots automatic that the practice-agent run stops on by design ("never seen in the product") | The plan, the dry plan, and the Screenshot Center say so up front, with the same sentence the run gives (`classicGapFor`, shared by both) | The plan's automatic count for a Standard lab drops (level 100: 11 to 6), so view A stops counting by-design stops as failures | Compare the dry plan with the result |
| 6 pictures `harness-unproven` (Home and the Agents list with its create menu, three Standard combinations) | A screen outside any agent has no landmarks, so every such picture went to review, even when the picture was right | The host proof: the record of the experience the companion took the screen in, on that experience's own host, and the picture's own address on the same host (not an agent page), is accepted and stamped `host`. An agent page still needs its landmarks | These pictures are captured instead of reviewed | Confirm the pictures carry no `harness-unproven` and that a Standard Home picture is really the classic one |
| `agent-overview.png` failed after 20 s with "Creating the practice agent could not start" | The **More create options** button was drawn before it answered clicks; the first click opened nothing, the step waited 20 s and had no second click | The step waits 6 s per try and tries up to 4 times (a menu that opens changes nothing) | The practice agent is made on the first attempt | Watch `create-menu` in the trace: `attempts` above 1 is the fix working |
| `test-guardrail-response.png` failed typing a question | The classic Test panel box takes no typing for several seconds after it shows | The `ask-type` step waits up to 25 s for the box to take the text (`patient`) | The sample question is typed once the panel wakes | Slots that ask the Test panel |
| 4 slots "The product asked for a sign-in" (Foundry, SharePoint) and the whole SharePoint job failed after about 10 minutes | A product with no saved sign-in opens a window and waits for a person | The queue answer says which product has no saved sign-in and how to sign in once (`signIn` in the answer, shown in the Screenshot Center's message); the matrix does not start a combination for such a product (`needs-sign-in`) | No failure and no wait: a plain sentence before the job starts | A saved Foundry sign-in that still asked for a sign-in (`fdy-orient-new-foundry-toggle.png`) is not explained by this change: it may be an expired session; see the diagnostics below |
| `dca-new-agent-page.png` failed in both Agent Builder combinations (about 41 s) | The start screen's heading and message box were not found after the address was already `/agents/new` | The check waits once for 30 s instead of twice for 20 s (the same wait, 10 s faster). Nothing else is changed, because what the page shows now is not known | Not a recovery | Read the diagnostic bundle (below) |
| `attempts` of 2 and 3 on normal slots, "26 of 60 retried" | The portal counted every progress line as an attempt | A progress line is not an attempt; the start time is the first line | Attempts mean starts, and slot seconds are the whole time | The retry table now means something |
| 9 pictures "needs review", 3 of them `recipe-review` | A test trace, a citation, a refusal is always checked by a person | Counted as by design (`person-checks`) | View A stops counting a picture a person must confirm | None |
| 15 `needs-you`, 9 review and 8 failed slots "a reason this tool does not know yet" | The report matched sentences against a short list | Keys come from the tables the companion reads, and from the portal's check codes | Every slot has a named reason | Look for any `other` left |

**Read-only commands to collect what the offline run cannot show** (run on the computer that runs the companion; nothing is changed, and the files hold control names only, with people and environment names removed):

- `Get-ChildItem "$env:LOCALAPPDATA\CopilotStudioLabsCompanion\.captures\diagnostics" | Sort-Object LastWriteTime -Descending | Select-Object -First 8 Name, LastWriteTime` (the companion writes one file when a recipe step fails; use the folder `--home` names if you started the companion with one). The newest `builder-start-shown` and Foundry sign-in files say which controls the page showed.
- `node tools/screenshot-capture/companion.mjs --status` lists each product's saved sign-in (profile saved, session saved, last successful capture).
- Run the quick plan with `--debug --verbose` on the companion again; the events to read are `setup-step` (step names and attempts), `harness-stamp`, and `ready-wait`.

## What the second real run showed, and what changed (companion 1.8.8)

The second real run (the quick plan, companion 1.8.7, 16 minutes) measured view A at 61.5 percent (16 of 26), up from 31.0 percent. That number needs a plain reading: view B (all slots) moved only from 17.8 percent (13 of 73) to 25.0 percent (16 of 64). Most of the view A gain came from slots the dry plan now calls "needs you" because their screen was never seen in the product (34 slots, by design). That is more honest than before, but it does not put one more picture in the lab. Companion 1.8.8 therefore goes after the pictures that failed, and the section after this one lists the screens that stay stopped and what it would take to change that.

| Finding | Cause (from the real bundles and the trace) | Change | Expected effect | Real tenant |
| --- | --- | --- | --- | --- |
| `create-agent-describe.png` failed in 2 of 3 Standard combinations at `create-options-open` after 6 to 8 seconds | **Not a new layout.** The Agents list already had **New agent** and **More create options**. The button was drawn late, and the executor counted the iterations spent waiting for it as tries, so the late button got exactly one click, which the page ignored (a menu that opens changes nothing, so the click was safe to repeat) | Only a pass that found a control and tried it uses up the retries (`executor.mjs`). The step has up to 4 clicks of 6 seconds each, and stops at once if the menu already shows **Agent, Standard** (a second click would close it) | 2 slots recovered (the third combination passed because the button had been drawn earlier) | Watch `create-options-open` in the trace: `attempts` above 1 is the fix working |
| `test-guardrail-response.png`: `ask-type` waited 25 seconds for a box that never came | The click on **Test** was swallowed (the Overview page showed a **Test** button and no pane). The step had no proof the pane opened, so "something changed" counted as success | The classic Test step expects the pane's own heading, tries again (up to 3 tries of 5 seconds each), and does not click again when the pane is already open (the button toggles it) | 1 slot recovered | Watch `test-open`: `attempts` above 1 |
| `dca-new-agent-page.png` failed 4 of 4 tries (Agent Builder) | The start screen changed. The page now shows a box named "What would you like help with", **Add and manage sources**, **Skip**, the **Templates** and **My agents** tabs, template buttons, and a "Get support on everyday work" heading. The old heading "Build your own specialist agent" and the box "Message Agent Builder" are gone, and the recipe and the picture check asked for them | The page is accepted by what is there: the box "What would you like help with" (the old names stay as alternatives), the button **Add and manage sources**, and the tab **Templates**. The picture check's landmarks are **Add and manage sources**, **Templates**, and **My agents**, which both the 2026-11-27 and the 2026-12-01 screens show. The check is not advisory: a page without them is still refused. **Skip** is never pressed (it is a control of the screen, not an overlay in the way) | 2 slots recovered if the picture check accepts the new layout | The bundles show these controls, but the picture check has not seen the real page: read the next run's `dca-new-agent-page.png` result. The lab text still describes the old heading and box (see below) |
| `fdy-orient-new-foundry-toggle.png` and 2 more asked for a sign-in although the companion listed Foundry as signed in | The saved session was still listed (`session saved`, last good capture 2026-11-20), but the product showed its public page. The address check only judged addresses, so the page was "treated as the product" and the 20 second readiness wait ran first | The gate reads the page's own signals right after the first load: a **Sign in** button and no account control for 3 seconds is a sign-in failure with one plain sentence ("You are not signed in to Microsoft Foundry. The page offers a Sign in button and shows no account."). The companion then marks the saved sign-in expired, so the next heartbeat no longer lists the product as signed in, the portal asks for a one-time sign-in before queuing, and `--status` says "expired". A picture captured with a new sign-in makes it good again | 0 slots recovered: no recipe can sign in. The 3 slots leave view A as `needs-sign-in` (a stated change to the denominator) and come back when you sign in once | Whether the Foundry session really expired cannot be told from here: run `--status`, then `--setup-account` for Foundry |
| 4 `automation-failed` and 4 `no-address` slots were "a reason this tool does not know yet" | The sentences were not on the report's list | Every address the portal can ask for has its own key (`setting:<requirement>`), the create menu and the Agent Builder start page have keys, and any other failure is named by its recipe step or the portal's cause | No slot is unnamed | Look for any `other` left in the report |
| `mc-knowledge-add-dialog.png` and `mc-publish-agent-dialog.png` have an `observed` diagnostic bundle | **Not a failure.** Both slots were captured. The companion writes an `observed` bundle the first time a step opens a dialog while it builds a practice agent from scratch, so the dialog's controls are on file | None | None | None |
| `mc-preview-test-trace.png` (Microsoft Copilot, 2 combinations) is a picture taken and sent to review: `labels-missing` and `recipe-review` | The picture was taken while the page was still moving (the readiness wait ended at its 20 second limit in all three runs of the trace). The recipe asks for the landmark "Activity trace", and the Microsoft Learn pages read for this describe the trace as a card in the chat and do not name an "Activity trace" heading, so the landmark is probably a guess. There is no bundle for it, so the page itself has not been read | **No change.** A person should confirm a trace, and a guessed landmark should not be replaced by another guess | None | Read-only probe: ask one question in the Microsoft Copilot harness's Preview, leave the trace card open, and run `node tools/screenshot-capture/companion.mjs --diagnose=copilot-studio` on that page; send the file |
| The 2 `fail` slots in `cs-std-200-three-hidden` and the 1 in `cs-std-100-suggested` | They are `create-agent-describe.png` (both combinations) and `test-guardrail-response.png`, the first two rows above | See above | 3 slots recovered | See above |

**Expected effect on the numbers, stated plainly.** If the Agent Builder landmarks hold, the numbers become 21 of 23 in view A (91 percent: 16 plus 5 recovered, with the 3 Foundry slots out as `needs-sign-in`) and 21 of 64 in view B (33 percent, up from 25). View B does not move much, because most of a lab is made of screens that stay stopped; that is the point of the next section. These are predictions from the offline run, not measurements.

**Stale lab text.** This was fixed in companion 1.8.9 (see the next section).

**Read-only commands for the next run** (on the computer that runs the companion; start the companion on 1.8.8 first):

- `node tools/screenshot-capture/companion.mjs --status`: each product's sign-in, with "expired" for one that asked again.
- `node tools/capture-matrix/run.mjs --plan quick --dry --portal http://127.0.0.1:3005 --out <folder>`, then the same without `--dry` and with `--resume` after any sign-in.
- `Get-ChildItem "$env:LOCALAPPDATA\CopilotStudioLabsCompanion\.captures\diagnostics" | Sort-Object LastWriteTime -Descending | Select-Object -First 8 Name, LastWriteTime`.

## What the third real run showed, and what changed (companion 1.8.9)

The third real run (the quick plan, companion 1.8.8, 15 minutes) measured view A at 72.0 percent (18 of 25), up from 61.5 percent, and view B at 28.1 percent (18 of 64). Standard was 15 of 15, Microsoft Copilot 3 of 5, and the Agent Builder start screen was photographed for the first time (0 of 2 captured, 2 sent to review). Foundry and SharePoint were reported as `needs-sign-in`, which is the new sign-in check working: the saved Foundry session had expired, and only the owner can sign in again.

| Finding | Cause (from the run) | Change | Expected effect | Real tenant |
| --- | --- | --- | --- | --- |
| `dca-new-agent-page.png` (2 combinations) went to review: "A list of recent items or chats was not hidden" | The check is right to refuse. The Copilot side bar on the New agent page lists the owner's Projects and Recent chats (a link and a More button per row, then the account button and Settings and more). The mask found the Recent list by climbing from its heading to the nearest wrapper that holds two items, and gave up or found nothing when the rows were not inside that wrapper. In the offline test of that logic, with the control names of the bundles, the old mask left the chat titles **uncovered and uncounted** in 2 of the 3 markups that are plausible (the picture would have passed with the titles visible) and, in the third, covered the Recent chats but not the Projects rows. It never counted a Projects list at all. The real markup is not in the bundles, so which of these the real page is cannot be told from here | The mask now reads the rows that follow a list heading in the order the page shows them, wherever they sit in the markup: links, list items, tree items, and options, up to the next list heading, the foot of the side bar, or the end of the navigation. A list counts as covered only when every row that is in the picture was covered and the walk ended somewhere that proves the list is over; otherwise the picture is still saved for review. **Projects** in a side bar is a list too (its **New project** and **Add project here** buttons stay), but a page heading called Projects elsewhere (a list a lab shows) is left alone. A hidden list, which is not in the picture, is no longer counted as uncovered. The button at the foot of the side bar, named "<person>, Work account", is covered like every other account control. The check in the picture check is not changed | The 2 Agent Builder pictures are captured instead of reviewed, if the real markup is one the mask now reads. That is the one thing the control names cannot prove | The companion now writes a `redaction` event to its trace for every picture (`masked`, `lists`, `listsMasked`, `people`, `peopleMasked`, and `listIssues`: a code such as `recent-ended-text-in-div` or `recent-rows-not-covered`), so a picture that still goes to review says which list it was and what ended the walk. Companion 1.8.10 changed these codes (see the next section) |
| `mc-preview-test-trace.png` (2 combinations) is taken and goes to review: `labels-missing` and `recipe-review` | The recipe asks for the landmark "Activity trace" and opens nothing to show a trace (it has no control name for it). Both runs of the trace log say the page had settled after the answer (the readiness wait ended ready in 17 to 19 seconds). No bundle of any run shows what the Preview page displays after an answer, and the lab text names no trace label either (its callouts are the **Preview** tab and **End user preview**) | **No change.** A label that nobody has seen would be a guess, and the picture is one a person confirms anyway (`recipe-review`) | None | One read-only probe is needed. See "The one probe for the Preview trace" below |
| `mc-knowledge-add-dialog.png` and `mc-publish-agent-dialog.png` have an `observed` bundle | Not failures: both were captured. The bundle is written the first time a step opens a dialog while a practice agent is built from scratch | None | None | None |
| The Agent Builder lab text described the old start screen | The catalog, the feature shots, the slot alt text, and the docs named the heading "Build your own specialist agent" and the box "Message Agent Builder", which the bundles of 2026-12-01 do not show | The catalog steps, the screenshot instruction (its callouts follow it), the slot alt text, and the generated feature shots now name the box **What would you like help with**, the **Skip** button, the **Add and manage sources** button, and the **Templates** and **My agents** tabs, and name the earlier box once ("earlier versions call it Message Agent Builder"). Only what the bundles show is stated: the steps after the first message, which nobody captured, are unchanged | The lab and its picture agree | None |

**The one probe for the Preview trace.** On the computer that runs the companion, with the Microsoft Copilot agent that the matrix built (its name starts with "Copilot shots"), run `node tools/screenshot-capture/companion.mjs --diagnose=copilot-studio`. In the browser window it opens (signed in, not hidden), open that agent, select **Preview**, send one question that makes the agent use its knowledge, wait for the answer to finish, open the activity trace for that answer the way the product offers it, leave the trace open, and press Enter in the console. It writes one file under `.captures\diagnostics` named `diagnose-copilot-studio-...`: control roles and names only, with people and environment names removed. Send that file. With it the lab's expected label for this screen can be corrected to what is really there (and the **End user preview** callout checked at the same time), instead of guessed.

**Expected effect on the numbers, stated plainly.** If the real side bar is read by the new mask, the 2 Agent Builder pictures move from review to captured: view A goes from 18 of 25 (72.0 percent) to 20 of 25 (80.0 percent). That is the verdict threshold for the overall rate, but not for every product, because Foundry (3 slots, `needs-sign-in`) and Microsoft Copilot (3 of 5) stay as they are. These are predictions from the offline run, not measurements.

**What cannot be verified without the real tenant.** The markup of the real side bar (the bundles hold control names, not markup): the three shapes tested offline are the plausible ones, and the trace event will say which listing, if any, is still not covered. Whether the account button at the foot of the side bar shows a name in the picture (the footer was covered by control name, and the picture itself should be looked at once). What the Preview page shows after an answer.

## What the fourth real run showed, and what changed (companion 1.8.10)

The fourth real run (the quick plan, companion 1.8.9) measured view A at 81.8 percent (18 of 22), which meets the overall bar of 80 percent. Standard was 15 of 15, Microsoft Copilot 3 of 5, and Agent Builder 0 of 2 (both pictures taken, both sent to review). The trace event added in 1.8.9 worked: both Agent Builder pictures carried the same line, `lists 2, listsMasked 1, listIssues ["list-end-unclear"]`, and the 22 other redaction events were clean (`lists` equal to `listsMasked`, no issue, and 12 of 12 people masked on a Standard picture). The picture itself, read by eye, was clean: every chat row, the account control, and the list under Recent were solid gray, and no name, chat title, or project name showed. So the picture was right and the check refused it because the mask could not prove where a list ends.

| Finding | Cause | Change | Expected effect | Real tenant |
| --- | --- | --- | --- | --- |
| `dca-new-agent-page.png` (2 combinations) still goes to review with `list-end-unclear` although the rows are covered | The list walk reads the text that follows a list heading and stopped, not proven to be over, at text it could not classify. The staged record shows what follows the last chat row: the account control's initials, its name and plan, an Information button and a Settings button that show only an icon, the page's own heading. Three of those the 1.8.9 walk could not place: text of the account control that is not inside a button (it stopped at "plain text"), text nobody can see (a live region for screen readers), and a heading that sits in the side bar after the rows. **Which one of them stopped the walk cannot be told from the trace**, which only said "unclear" | The walk ends the list cleanly at the account control (the same element the mask covers), skips text that is not in the picture (hidden, clipped to nothing, or scrolled out) and text a block already covers, and ends it at a heading that is followed by something other than rows. Inside a side bar, a heading followed by more rows (Last month) labels a group: the rows after it are covered and the heading stays. Anything else still ends the walk as **not proven**: a visible paragraph or label after the rows, or a heading with rows right after it outside a side bar. Rows that were found and not covered, or a walk that runs off with no boundary, still send the picture to review. The picture check is not changed | The 2 Agent Builder pictures are captured (view A 20 of 22, 90.9 percent), if the stop was one of the cases above | The `listIssues` codes now name the list and what ended the walk (`recent-ended-text-in-div`, `recent-ended-heading-then-rows`, `recent-rows-not-covered`, `projects-no-rows-reached`), so a picture that still goes to review says exactly where the walk stopped, as an element name and never as text |
| The Projects list | Projects has no rows: its heading, its own **Add project here** action (**New project** shows only an icon), then the next heading | **No change was needed here, and it was not the unclear list.** An empty list has nothing to cover, so 1.8.9 did not count it either, and the new test pins that. The second list that was counted is not named by the trace | None | The new codes name the list |
| Other `lists` events | All 22 other redaction events were clean | Nothing changes for them. The regression tests of the redaction, the person masks, and the pretend Standard and Microsoft Copilot sites pass | None | None |
| `mc-preview-test-trace.png` | Waiting for the one `--diagnose` probe (see the section above), which needs the owner at the keyboard | None | None | None |

**Expected effect on the numbers.** If the check then accepts the 2 Agent Builder pictures: view A 20 of 22 (90.9 percent), Agent Builder 2 of 2, Microsoft Copilot unchanged at 3 of 5. This is a prediction from the offline run, not a measurement. The offline test uses the shape of the staged record (an empty Projects list, 11 Recent chats, the account control with its initials, name and plan, icon-only Information and Settings buttons, and a live region) in two markups, and fails against the 1.8.9 mask.

## The screens never seen in the product: what each would take

This section is an analysis, not a plan. Nothing here is built. Each step below is a read-only probe through the coordinator: one page, one probe, control names only. The counts come from the repository's own tables (`CLASSIC_UNSEEN_SLOTS` in `scratch-recipes.mjs` and `AGENT_BUILDER_UNSEEN_SLOTS` in `recipes-builtin.mjs`) and from the lab builder's suggested topics (`recommendations.json`).

**How the ranking works, and what it does not say.** Value points for a slot are the number of the three level labs (100, 200, 300) whose suggested topics include the slot's topic (a level 200 lab also holds the level 100 foundations), plus one when an industry or department list also adds the topic. It measures how many standard labs would show the picture, not how often a trainer picks the topic. Effort points are my estimate: 1 is a read-only probe and a recipe of a few look or try steps; 2 adds a write inside the practice agent or a second probe; 3 or more needs a screen with many unknowns or a new rule in the safety model. Ratio is value points divided by effort points. The effort numbers are guesses and the first probe of any row can change them.

**Risk tiers** are the ones in `guard.mjs`: tier 0 looks (open a page, select a tab), tier 1 tries (open a menu or dialog, ask the test pane, cancel afterward), tier 2 writes inside a practice agent the computer made itself, and tier 3 is never.

### Standard (Classic): 14 slots

| Slot | Value (levels, lists) | What the recipe needs: screens and controls | Tier | Effort | Probe that would settle it |
| --- | --- | --- | --- | --- | --- |
| `knowledge-sharepoint-add.png` | 4 (100, 200, 300; lists) | The Knowledge tab, **Add knowledge**, the dialog's tiles and fields, and a SharePoint site the practice agent may read | 1 for the dialog, 2 to add a source | 2 | Open the Knowledge tab of a Standard agent and list the controls of the Add knowledge dialog |
| `knowledge-answer-citation.png` | 4 | The same dialog to add a SharePoint source, then a question and a cited answer | 2 | 3 | Same probe, then a supervised add of the owner's site |
| `knowledge-sources-list.png` | 4 | The same dialog, plus documents. The computer never uploads files, so a picture with documents cannot be taken automatically | 2, files are never | 3 (it stays a person's) | Same probe |
| `test-agent-panel.png` | 3 | The Test panel's **More** menu showing **Track between topics** | 1 | 1 | Open the Test panel of a Standard agent, open **More**, list its items |
| `activity-map-plan.png` | 2 (200, 300) | The activity map control. None was seen among the Test panel's buttons | 1 | 1 | The same probe: if the map is in the **More** menu it comes free |
| `publish-confirmation.png` | 3 (100, 200, 300) | The top bar **Publish** button: whether it opens a dialog, and what it confirms | 2 (the consent already covers publishing the practice agent once) | 2 | One supervised **Publish** on the practice agent, reading the dialog first |
| `content-moderation-level.png` | 3 (200, 300; lists) | Settings, **Generative AI**, the moderation control | 0 | 1 | Open Settings, **Generative AI**, list the controls |
| `generative-orchestration-setting.png` | 2 (200, 300) | Settings, **Generative AI**, the orchestration choice and its default (the picture shows it selected, which is a change unless the default already is) | 0 or 2 | 1 | The same probe |
| `grounding-general-knowledge-off.png` | 0 (no level lists it) | Settings, **Generative AI**, the two knowledge switches turned off and saved | 2 | 2 | The same probe. Low value |
| `security-authentication-page.png` | 2 (300; lists) | Settings, **Security**, **Authentication** and its options | 0 | 1 | Open Settings, **Security**, **Authentication** |
| `entra-auth-config.png` | 2 (300; lists) | **Authenticate manually** (a change) and an app registration that a person prepares | 2 plus a human step | 4 | None: it stays "needs you" by design |
| `tool-add-connector.png` | 3 (200, 300; lists) | The Tools tab, **Add a tool**, the dialog's categories and connector list | 1 | 1 | Open the Tools tab, **Add a tool**, list the dialog's controls |
| `analytics-dashboard.png` | 3 (200, 300; lists) | **Monitor** in the tab strip's more options menu, its reporting period and sections. A practice agent that was only tested shows empty metrics, so the picture will rarely match the lab | 0 | 3 | Open **Monitor** and list its controls |
| `eval-test-set.png` | 3 (200, 300; lists) | The Evaluation tab's new evaluation form, the test methods, a saved test set with one sample question (a write that spends no credits) | 2 | 3 | Open the Evaluation tab, then the new evaluation form |

Three more stops come from `classicGapFor` rather than the table: any other slot of the knowledge stage (it waits for the same Add knowledge probe), the Monitor sessions list (waits for the Monitor probe), and the Settings Skills page (never seen). Two stops are catalog tag errors (a Build, Preview, Evaluate, and Monitor screen written for a Standard lab, and Memory), which a catalog fix removes, not a recipe.

### Microsoft 365 Copilot Agent Builder: 42 slots behind the start screen

Only the start screen (`dca-new-agent-page.png`) has a recipe. The other 42 break down by what they need.

| Group | Slots | What stands in the way | Tier | Verdict |
| --- | --- | --- | --- | --- |
| Start-screen pages | `dca-template-gallery.png`, `dca-review-existing-agents.png` (2) | Which tab is selected on arrival and what the **Templates** tab and the **More agents & plugins** page show. No template is clicked | 0 | Worth a probe: both are look-only |
| An agent's own views | `dca-configure-tab-prepopulated.png`, `dca-try-it-response.png`, `dca-icon-and-response-mode.png`, `dca-instructions-field.png`, `dca-instructions-test-result.png`, `dca-capability-toggles.png`, `dca-code-interpreter-chart.png`, `dca-about-this-agent.png`, `dca-get-support-details.png` (9) | An agent has to exist. The computer has no practice agent for Agent Builder, and the start screen now offers a box to describe one, not the earlier Describe and Configure tabs. Making an agent is a write in the owner's own Microsoft 365 Copilot, outside the practice environment of Copilot Studio | 2, under a rule that does not exist yet | The biggest block of value. It needs the owner's decision (a new consent line, an agent name rule, and cleanup by hand, because the computer never deletes) and two probes before any recipe. `dca-get-support-details.png` stays a person's, because it shows IDs |
| Knowledge and skills | `dca-knowledge-section.png`, `dca-knowledge-sources-added.png`, `dca-knowledge-test-result.png`, `dca-skill-attached.png`, `dca-skill-test-result.png` (5) | Needs the agent above, then sources (a website, a SharePoint site, an uploaded file) and a skill. Files are never uploaded | 2 | Only after the agent group; `dca-knowledge-sources-added.png` stays a person's |
| Handoff | `dca-copy-to-copilot-studio-menu.png`, `dca-copy-environment-picker.png` (2) | The menu item needs an agent; the picker is a hand-off to another product, which the computer never opens | 1 and 3 | The menu item only, after the agent group |
| Sharing and the catalog | `dca-share-dialog.png`, `dca-add-people-panel.png`, `dca-submit-catalog-dialog.png`, `dca-catalog-approved-status.png` (4) | The safety rules refuse a Share, invite, or submit control, and the approved state exists only in a person's tenant | 3 | By design, permanently |
| Admin screens | `dca-upload-custom-apps-policy.png`, `dca-admin-agent-settings-page.png`, `dca-admin-sharing-setting.png`, `dca-admin-registry-list.png`, `dca-admin-upload-agent.png` (5) | The computer never opens or changes admin or tenant settings | 3 | By design, permanently |
| Visual Studio Code and its chats | 15 slots: 8 pictures of Visual Studio Code and 7 of Copilot Chat with an agent a person built in it | Outside the browser, and a chat with an agent that a person provisioned | outside the tool | By design: a person takes these, or a different tool does |

### Ranked: value per effort

| Rank | Probe | Slots it can unlock (certain, maybe) | Value | Effort | Ratio | Needs |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Agent Builder start screen: the **Templates** tab and the **More agents & plugins** page | 2, 0 | 8 | 1 | 8.0 | A read-only probe |
| 2 | Agent Builder: make an agent, read its Configure and Try it views | about 8, 5 | 27 (about 9 more for the maybe) | 6 | 4.5 | An owner decision on a new write, then 2 probes |
| 3 | Standard Test panel's **More** menu | 1, 1 | 3 (5 with the map) | 1 | 3.0 | A read-only probe |
| 4 | Standard **Tools**, **Add a tool** | 1, 0 | 3 | 1 | 3.0 | A read-only probe |
| 5 | Standard Settings, **Generative AI** | 2, 1 | 5 | 2 | 2.5 | A read-only probe; one slot is a change |
| 6 | Standard Knowledge tab, **Add knowledge** | 1, 2 | 4 (12 with the maybe) | 2 | 2.0 | A read-only probe, then a supervised add |
| 7 | Standard Settings, **Security**, **Authentication** | 1, 0 | 2 | 1 | 2.0 | A read-only probe |
| 8 | Standard **Publish** | 1, 0 | 3 | 2 | 1.5 | One supervised publish on the practice agent |
| 9 | Standard Evaluation, new evaluation form | 0, 1 | 3 | 3 | 1.0 | A probe and a saved test set |
| 10 | Standard **Monitor** | 0, 1 | 3 | 3 | 1.0 | A probe; the picture would show empty metrics |

If the read-only probes (rows 1, 3, 4, 5, 6, and 7) and the supervised publish (row 8) all succeed, 7 of the 14 Standard slots (9 with the two maybes: the activity map and the grounding switches) and 2 more Agent Builder slots become automatic. The rest stay a person's: the two knowledge pictures that need a source or files, the authentication form, Monitor, and Evaluation in Standard, and in Agent Builder the 15 Visual Studio Code slots, the 4 sharing slots, and the 5 admin slots, which are by design. Row 2 is the one that would change Agent Builder from 1 automatic slot in 43 to about 10, and it is also the one with a decision for the owner. These are estimates; a probe can show that a screen needs more than the table says.

How to run a probe: the coordinator opens the page in a live browser the companion can read (the companion's README describes `--diagnose`), runs `node tools/screenshot-capture/companion.mjs --diagnose=<product>` once, and sends the file (control names only, with people and environment names removed). The probe itself clicks nothing; for the rows that say "supervised", a person does the one write (an add or a publish) on the practice agent first.
