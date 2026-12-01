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
| Missing setting | Held back until an address, the agent, or consent is set. | `no-agent`, `no-site`, `no-address`, `address-blocked`, `scratch-off` |
| Interrupted | Stopped by a person, a closed window, or a busy browser profile. Not a result. | `stopped`, `browser-closed`, `browser-busy` |
| Fixable | The computer should have taken the picture and did not. These count against the rate. | `automation-failed`, `blank-page`, `harness-switch-failed`, `agent-create-failed`, `sign-in`, `run-stopped`, `wrong-screen` |

A slot the dry plan calls automatic that the computer started and ended on a person (`needs-you` after an attempt) counts as `automation-failed`: the plan promised it. A slot the plan never promised is by design, whether or not the computer looked at it.

The report also shows each combination, a table by product and harness, a table by cause with an example slot and the short reason keys seen, why pictures needed review (the portal's own check codes), the slowest slots, retry statistics, the combinations that did not run to a result, and what the run created.

**Retries.** The portal counts each time the computer starts a slot (since companion 1.8.7 and the portal that came with it, a progress line is not a start: the first real run counted every progress line, so a normal slot showed 2 or 3 attempts, and its start time was its last progress line). Retries inside one start (a longer wait, a new tab) belong to the companion and are not visible to the portal. With `--retake-failed`, a second pass queues each combination's failed slots once more and the report says how many recovered: a slot that recovers is a timing problem, one that does not is deterministic.

**Why a slot did not succeed, in the report.** Every non-success has a short key from a fixed list, never a sentence: the screens the companion stops on for lack of a recipe are named per slot (`standard-unseen:<slot>`, `agent-builder-unseen:<slot>`), the named stops carry `stops-...`, a picture that was taken is named by its first picture check (`check:harness-unproven`, `check:labels-missing`, and so on), and the steps of a failed recipe are named by their step id. A picture whose only check is the recipe's own request for a person (`recipe-review`: a test trace, a citation, a refusal) is counted as by design under the cause `person-checks`: the computer took it and a person always confirms it. A combination whose product has no saved sign-in on the companion's computer is not started (status `needs-sign-in`); sign in once, then run again with `--resume`.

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
