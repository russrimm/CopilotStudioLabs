# Class readiness

What the Lab Builder generates so a workshop is ready before the room fills: licensing and credits, tenant policy, the knowledge canary, and the class readiness sheet. It implements the fixes for items 1, 2, 4, and 6 of [Training readiness: the top 10](training-readiness-top-10.md) and the "class readiness check" described there. Items 3, 5, 7, 8, 9, and 10 are covered elsewhere in that document.

Every product claim here was read on Microsoft Learn (the page and date are named next to it). A claim is labeled **confirmed**, **not confirmed**, **preview**, or **GA**. Nothing in the generated text states a credit rate or a limit that Learn does not state, and nothing names a cmdlet, endpoint, or click path that Learn does not show.

## Licensing and credits (items 1 and 2)

### What changed in the lab text

| Where | Before | Now |
|---|---|---|
| Learner prerequisites (`composer.js`, `products.json`) | "a free trial is enough for everything here" | A free trial lets you create agents and test them in the test chat, but you cannot publish with a trial, so a lab with publish steps needs a Copilot Studio license or pay-as-you-go billing. Links to [Copilot Studio licensing](https://learn.microsoft.com/microsoft-copilot-studio/billing-licensing). |
| Licensing block (`teaching.js`) | The "billing and licensing" link went to the usage estimator page | The link is the licensing page. A Microsoft Copilot harness lab gets a **Copilot Credits** line; a Standard lab with a publish module gets a line that billing starts after publishing. |

### Administrator items (`readiness-content.js`, merged by `admin-prereqs.js` and `prereq-checklist.js`)

Each item has a role, the exact portal location, a way to check it, and a Learn link. They appear once in the Administrator setup guide and once in the Prerequisites checklist.

| Item id | Shown when | Status |
|---|---|---|
| `copilot-credits-class-environment` | Any Copilot Studio lab | Required for the Microsoft Copilot and Customer Conversation harnesses; "Required if learners publish agents" for a Standard lab. It replaces the older credits item in a Copilot Studio lab, so credits are never listed twice. An AI hub lab keeps its own item. |
| `copilot-studio-tenant-licensing` | A lab that includes the Standard harness | Required |
| `copilot-studio-authors-group` | The Standard harness and a publish module | "Required if attendees rely on pay-as-you-go billing" |
| `publish-bots-with-ai-features` | The Standard harness and a publish module | Required |
| `no-copilot-studio-viral-trial` | The Standard harness and a publish module | Required |

**Why the Standard harness only.** Learn describes the per-user license, authors group, viral trial, and "Publish bots with AI features" causes of the publish error for agents built on the Standard harness, and the authors-access page says not to apply the standard-harness license checks to the Microsoft Copilot harness. A Microsoft Copilot harness lab therefore gets the credits item and the Environment Maker role (already in the checklist), not those four.

### Walkthroughs and trainer checks

- **Administrator setup guide** (Markdown, web page, Word, PDF): a "Walkthroughs: prove it works, and fix it fast" section after the items. One table per problem with the columns Row, Do this, Expect, and If it does not match, then a "Detect it early" schedule and the Learn pages read.
- **Facilitator guide** (Markdown, Word, PDF, web page): the same tables in section 2, a **Credit budget** block in section 1 (the modules that spend credits, a blank to fill in from the rehearsal, the formula, and a link to the Copilot Studio agent-use estimator named on the Learn billing overview page; no rates), and two lines on the T-24h checklist (check the capacity summary and send one Preview message; publish a blank agent with the attendee test account).
- Content lives in `portal/lib/lab-builder/readiness-content.js`; the guides only render it.

### Lab gate rules (`lab-gate-readiness.js`)

| Code | Severity | Fires when |
|---|---|---|
| `credits-not-mentioned` | gap | A generated lab for the Microsoft Copilot harness never says "Copilot Credits" in its Prerequisites. |
| `trial-publish-claim` | gap | A generated lab with a publish module says a free trial is enough. |

### Learn pages read (2026-12-07)

- Manage Copilot Credits and capacity: `power-platform/admin/manage-copilot-studio-copilot-credits-capacity` (confirmed: Licensing, then Copilot Studio under Products, then the Summary tab; Manage Capacity on the Prepaid capacity card or Manage Copilot Credits; Capacity overages options; the Environments tab shows within capacity or in overage).
- Enforcement policy: `microsoft-copilot-studio/agents-experience/enforcement-policy-credits` (confirmed: agents stop responding, makers cannot author with natural language, preview and test, or create evaluations; the message "You need credits to continue").
- Usage-based billing overview: `microsoft-copilot-studio/agents-experience/billing-credit-overview` (confirmed: the Microsoft Copilot harness charges credits from the first build, the Standard harness after publishing; the agent-use estimator).
- Estimated credit usage: `microsoft-copilot-studio/agents-experience/billing-credit-understand-display` (confirmed: Preview and Evaluate show near-real-time estimates, Monitor is updated a few times a day).
- Usage limit and agent unavailable errors: `troubleshoot/power-platform/copilot-studio/licensing/throttling-errors-agents` (confirmed: the "This agent is currently unavailable" message, the options to make credits available, up to 15 minutes to refresh).
- Copilot Studio licensing: `microsoft-copilot-studio/billing-licensing` (confirmed: a trial lets you create and test agents but not publish; a Microsoft 365 Copilot license lets you build for the Microsoft Copilot harness).
- Publish license error: `troubleshoot/power-platform/copilot-studio/licensing/publish-license-error` (confirmed: the four causes; error 7604).
- Authors access: `troubleshoot/power-platform/copilot-studio/licensing/authors-access` (confirmed: the setting grants author access in pay-as-you-go scenarios; separate controls for opening, creating, and publishing).
- Assign licenses: `microsoft-copilot-studio/requirements-licensing` (confirmed: Users, Active users, Manage product licenses; guests cannot access Copilot Studio; trial note).
- Block self-service sign-ups: `microsoft-copilot-studio/admin-block-viral-signups` (confirmed).
- Learn names the Microsoft Copilot harness "GitHub Copilot harness" on some pages. The generated text keeps the name the rest of the lab uses.

## Tenant policy (item 6)

A data policy, a Conditional Access policy, or a Teams policy can block a tool, a connector, or a channel, and nothing proves it until someone tries with a non-admin account. The fix is a lead time, two checklist items, and a probe.

| What | Where | Detail |
|---|---|---|
| Lead-time rule | The "How to use" box of the Administrator setup guide and the Prerequisites checklist, shown when the lab has the Teams item, the Conditional Access item, or the probe | Make tenant, data policy, and Teams policy changes at least 24 hours before the workshop and do not change policies on the workshop day. |
| Teams custom app item (`m365-copilot-and-teams-sideloading`) | Both documents | Now says to make the change at least 24 hours ahead, names the org-wide setting "Let users interact with custom apps in preview", and has a way to check. |
| `conditional-access-copilot-studio` | Both documents; Identity admin; "Only if your tenant enforces this" | Check the Entra sign-in logs filtered on Application contains Copilot Studio and Conditional Access Failure. |
| `attendee-policy-probe` | Both documents; Workshop host | Try each tool, connector, and channel with an account that has an attendee's licenses and roles but no administrator role, at least 24 hours before. |
| Policy walkthrough | Administrator setup guide, and facilitator guide section 2 | Rows depend on the lab: the tool and connector row (it names the lab's own connectors), the Channels page row only with a publish module, the Teams settings and installation link rows only with a Teams module, and the chat row for Conditional Access. |
| T-24h line | Facilitator guide | "Run the policy probe at least 24 hours before class..." with the lab's connectors and the modules that publish. |

**Lab gate.** No rule was added: whether a tenant blocks a tool cannot be decided from the lab's text or manifest.

**Not confirmed on Learn, so not stated:** how long a data policy change takes to apply, and any Conditional Access timing. Learn states a few hours for an edited Teams setup policy, a few hours for an admin-uploaded custom app, and up to 24 hours for custom app upload to become active.

### Learn pages read (2026-12-07)

- `microsoft-copilot-studio/agents-experience/add-tools-custom-agent` (confirmed: a tool that a data policy blocks is unavailable in the Add a tool dialog; a cross icon, or an info icon in some environments, explains why with a Blocked by policy message; this page is written for the Microsoft Copilot harness).
- `microsoft-copilot-studio/admin-dlp-troubleshooting` (confirmed: the Channels tab shows violations; Download gives an Excel workbook with the sheets DLP violations and Blocked channels; with every channel blocked you cannot publish).
- `microsoft-copilot-studio/security-conditional-access` (confirmed: a blocked token means agents do not start a conversation or respond; a blank chat or an agent-not-available message; the Entra sign-in log filters; you might also need to allow the IP addresses and ranges Copilot Studio uses).
- `microsoftteams/teams-app-setup-policies` (confirmed: a few hours after an edit or assignment), `microsoftteams/platform/concepts/build-and-test/prepare-your-o365-tenant` (confirmed: up to 24 hours for custom app upload to be active), and `microsoftteams/teams-custom-app-policies-and-settings` (confirmed: an admin-uploaded app is available after a few hours; an agent installation link shared from Copilot Studio is treated as in preview and is governed by Let users interact with custom apps in preview).

## Knowledge canary (item 4)

A knowledge source can show Ready while the agent answers "I'm not sure how to help with that. Can you try rephrasing?" Indexing and permission trimming fail silently, so nothing in a checklist proves retrieval works. The canary is one file whose one phrase exists nowhere else in the workshop, and one question only that file can answer.

| What | Where | Detail |
|---|---|---|
| Canary file | The `sample-files/` folder of each module that adds a file, a library, or a SharePoint site as knowledge (`knowledge-sharepoint`, `knowledge-files-web`, `knowledge-tuning`, `mc-knowledge`), as `<domain>-knowledge-canary.md`; its description in the module README and in the facilitator guide's sample-files inventory says what to ask | A short Markdown file with a phrase such as "Quartz Orchard 5369". The phrase comes from the lab's id only (never its title or customer name), so the ZIP, the facilitator guide, and the administrator guide always agree. The question is "What is the workshop verification code?". |
| Knowledge walkthrough | Administrator setup guide, and facilitator guide section 2 | Seven rows for a SharePoint lab (Restricted SharePoint Search, protected and oversized files, the search-bar check and re-index, the canary question, a second account without access, Dataverse search, and plan B) and four rows when the lab has no SharePoint site. |
| Facilitator checks | "Target SharePoint Site Readiness" checks for a SharePoint lab; the T-24h list otherwise | The six Learn-confirmed checks, the canary question with its phrase, and plan B (upload the same files directly to the agent). |
| `restricted-sharepoint-search-off` | Both documents; SharePoint admin; SharePoint labs | Restricted SharePoint Search is off, or the workshop site is on its allowed list. |
| `knowledge-sample-files-unprotected` | Both documents; Content owner | No encrypting sensitivity label, Double Key Encryption, or password; under 7 MB for SharePoint unless a Microsoft 365 Copilot license is in the same tenant (200 MB then); includes the verification file. |
| `dataverse-search-for-knowledge` | Both documents; Power Platform admin | Dataverse search on, for uploaded files and SharePoint lists. |
| `attendee-test-account-without-site-access` | Both documents; Workshop host; shown only when a module's own check says a user without access gets no content | A second test account that is not a member of the site. |

**Lab gate.** No rule was added: whether a file is indexed cannot be decided from the lab's text.

**Not confirmed on Learn, so not stated:** how long indexing takes (Learn says only that a recently uploaded file may not be indexed yet).

### Learn pages read (2026-12-07)

- `troubleshoot/power-platform/copilot-studio/knowledge/sharepoint-no-response` (confirmed: the no-answer message; only the top three search results are used; recently uploaded files may not be indexed; the unique-keyword search check and the Re-index site path; silent permission trimming; encrypting sensitivity labels, Double Key Encryption, and passwords can show Ready and return nothing; Restricted SharePoint Search blocks SharePoint knowledge unless the site is allowed; 7 MB and 200 MB limits; lists need Dataverse search and more than 35,000 rows degrade results; filters under Edit, Advanced settings).
- `microsoft-copilot-studio/knowledge-add-file-upload` (confirmed: text and Markdown files are supported; files up to 512 MB; no encrypted files; Dataverse search required).
- `microsoft-copilot-studio/knowledge-test` (confirmed: Ready, In progress for file upload and Dataverse sources, Unknown, Error).
- `microsoft-copilot-studio/agents-experience/knowledge-add-existing-copilot` (confirmed for the Microsoft Copilot harness: the same source categories, file upload always available, a source blocked by the Knowledge sources for agents setting shows a cross icon, and test in Preview).

## Class readiness check (layers 0 to 2)

The whole check is three layers. Each one prints or records PASS, FIX, or NOT RUN, and none of them claims more than Microsoft Learn confirms.

| Layer | What it is | Who runs it | Where |
| --- | --- | --- | --- |
| 0 | The **Readiness sheet**: one row per checklist item, with where to look, what PASS looks like, the fix, and a date. The web page totals GO or NO-GO. | The trainer and the administrator, by hand | Download it from the lab's **For the administrator** group in the portal, from `For the administrator/` in the ZIP, or by command line |
| 1 | `tools/lab-builder/class-readiness.mjs`: browser version, reachability of the addresses the checklist lists, and a WebSocket test | Anyone, on a computer like a learner's, on the workshop network | `npm run class-readiness` |
| 2 | `tools/lab-builder/tenant-readiness.mjs`: an attendee test account's licenses and authors-group membership, read through Microsoft Graph | A tenant administrator | `npm run tenant-readiness -- --user <attendee test account>` |

### Layer 0: the Readiness sheet

**What it holds.** One row for each item of the lab's Prerequisites checklist (the knowledge rows stay in the lab, because they are checked after indexing), in the checklist's own order, then a row for the local check (layer 1) and an optional row for the tenant check (layer 2). The rows come from the same data as the Administrator setup guide, so they follow the lab: a Standard lab shows the viral trial and authors-group rows, a Microsoft Copilot harness lab does not (Learn says not to apply those causes to it). An item that applies only in some organizations is marked **Only if** and may stay NOT RUN. The text for "what PASS looks like" and "the fix" is written for the items this builder knows (`HINTS` in `readiness-sheet.js`); any other item gets its own checklist text as the fix.

**How GO is decided.** GO means every item that applies is PASS and none is FIX. An empty or unmarked sheet is NO-GO. The same function (`readinessVerdict`) is run by the tests and copied, as text, into the web page, and a test compares the two.

**The web page.** A standalone file with three marks and a date for each row, a sticky GO or NO-GO bar, a **Clear all marks** button, and a print button. Marking a row fills today's date. Nothing leaves the browser: the page's Content-Security-Policy is `default-src 'none'` with only inline style and script and `data:` images, the script has no network call, and nothing is stored. A browser test opens the page in Chromium, checks NO-GO, then GO, then NO-GO again, confirms that a request from the page is refused, and records that no request left the page. Print it or save it as a PDF to keep the marks.

**Formats and where it is wired.** `readiness-sheet-docx`, `-pdf`, `-html`, and `-md` on `/api/lab-builder/generated/:labId/export` (also under `/api/generated-labs`); the `For the administrator/` folder of the ZIP (`Readiness sheet.<ext>`, in the requested formats plus Markdown, and listed in `export-manifest.json` under `administratorFiles`); a **Readiness sheet** group with a format picker in the lab panel; and `npm run export-readiness-sheet -- --lab <id|folder> [--format docx|pdf|html|md] [--out <file|dir|->]`. It is administrator content: it is never in the learner guides.

**It is not one page.** The request was a one-page sheet. A lab with 35 items makes an eight-page PDF, because each row carries where to look, what PASS looks like, and the fix. The web page is one scrolling page with one GO or NO-GO total, and the rows are short enough to scan.

### Layer 1: the local check

```
node tools/lab-builder/class-readiness.mjs
node tools/lab-builder/class-readiness.mjs --lab path/to/lab-folder --host <your tenant>.sharepoint.com
node tools/lab-builder/class-readiness.mjs --browser "Edge 131" --websocket-url wss://<an address you control>/echo --json
```

It needs only Node 22 or later and reads and writes nothing except what it prints. It sends only a TLS handshake to each address (and opens the WebSocket you name). Exit code 0 when nothing is FIX, 1 when something is FIX, 2 for a usage error.

| Check | What it does | Confirmed on Learn |
| --- | --- | --- |
| Browser | Finds the browsers on the computer (the Windows registry, the macOS application bundles, or the command on the path) and compares the version with the minimum: Microsoft Edge and Google Chrome 122, Mozilla Firefox 127, Apple Safari 17. `--browser` states one when detection misses it. | Confirmed: `microsoft-copilot-studio/requirements-licensing-subscriptions`, read 2026-12-07. |
| Addresses | DNS lookup, then a TLS handshake on port 443, to `login.microsoftonline.com`, `login.microsoft.com`, `graph.microsoft.com`, `copilotstudio.microsoft.com`, `make.powerapps.com`, `flow.microsoft.com`, and `admin.powerplatform.microsoft.com`, plus the network addresses in the lab's Prerequisites checklist (`--lab`) and any `--host`. An address with a wildcard is NOT RUN, with the way to test it. | The sign-in and Graph addresses are confirmed on `microsoft-365/enterprise/urls-and-ip-address-ranges`. The Copilot Studio addresses come from the commercial column of the table on `microsoft-copilot-studio/requirements-licensing-gcc`, which Learn shows "for contextual reference". |
| WebSocket | Opens a WebSocket to the address you give with `--websocket-url`. With no address it is NOT RUN. | **Not confirmed.** Learn names no public WebSocket test address for Copilot Studio, so the tool does not invent one. |

**What a PASS does not prove.** The Copilot Studio allow list for the commercial cloud is **not confirmed complete** on Microsoft Learn, and the report says so on every run. The Learn table also lists `api.powerva.microsoft.com`, but on 2026-12-07 a DNS query for that bare name answered "does not exist", so the tool leaves it out instead of printing a false FIX; allow it as Learn says, and add the exact name your tenant's agents use with `--host`. Node does not read the browser's proxy settings, so on a network that needs a proxy a FIX can differ from what the browser sees: confirm it in a browser.

### Layer 2: the tenant check (only what Learn confirms)

```
set GRAPH_ACCESS_TOKEN=<a delegated Microsoft Graph access token>   (never on the command line)
node tools/lab-builder/tenant-readiness.mjs --user <attendee test account> --authors-group-id <object id>
node tools/lab-builder/tenant-readiness.mjs --user <attendee test account> --harness microsoft-copilot
```

It only reads. It does not sign in: it takes a delegated token from the environment variable, sends it only to the Graph address (a next-page link that points anywhere else is not followed), and never prints or stores it. A Graph error becomes NOT RUN with the permission Learn says is needed, never a FIX.

| Check | Request and permission (Learn, read 2026-12-07) | Result |
| --- | --- | --- |
| Licenses of an attendee test account | `GET /users/{id}/licenseDetails`. Delegated permission `LicenseAssignment.Read.All`, and the signed-in account needs an Entra role such as License Administrator, User Administrator, Directory Readers, Directory Writers, or Guest Inviter (`graph/api/user-list-licensedetails`). The license names come from `entra/identity/users/licensing-service-plan-reference`. | FIX when the account has the Microsoft Copilot Studio Viral Trial (`CCIBOTS_PRIVPREV_VIRAL`), which overrides the assigned user license and cannot publish. PASS with the Microsoft Copilot Studio User License (`VIRTUAL_AGENT_USL`) and no trial. NOT RUN with neither, because a tenant on pay-as-you-go needs no user license. |
| Authors-group membership | `POST /users/{id}/checkMemberGroups` with `groupIds` (up to 20). Delegated permission `GroupMember.Read.All` (`graph/api/directoryobject-checkmembergroups`). A group with hidden membership is left out of the answer. | PASS for a member, FIX for a non-member. Needed only under pay-as-you-go billing. NOT RUN without `--authors-group-id`. |

`--harness microsoft-copilot` skips both, because Learn says the per-user license, authors group, and viral trial causes do not apply to the Microsoft Copilot harness.

**Left on the sheet with its manual path (not implemented, and why).** For each of these no request or cmdlet that could decide PASS or FIX was confirmed on Learn, so the tool prints NOT RUN with the manual path and never guesses an API: the Copilot Credits balance and overage setting (Power Platform admin center, Licensing), the "Publish bots with AI features" tenant setting, data policies for the tools and connectors the lab uses, Conditional Access for the workshop sign-in (a policy list cannot say PASS or FIX, so the answer is the probe step), Teams app setup and permission policies (the probe step; a change takes hours), and the SharePoint Restricted Search mode. The last one is a SharePoint Online Management Shell cmdlet, not a Graph request: `Get-SPOTenantRestrictedSearchMode` returns Enabled or Disabled and needs at least the SharePoint Administrator role (`sharepoint/restricted-sharepoint-search-admin-scripts`). That page also says Restricted SharePoint Search is retiring and new enablement is blocked from July 31, 2026, so the item matters only for a tenant that already has it on.

### Learn pages read (2026-12-07)

- `microsoft-copilot-studio/requirements-licensing-subscriptions` (confirmed: "Get access to Copilot Studio", Prerequisites: the browser minimums above; the same list is on `microsoft-copilot-studio/fundamentals-what-is-copilot-studio`).
- `microsoft-copilot-studio/requirements-licensing-gcc` (confirmed: the table of commercial and US Government service addresses, shown for contextual reference. Its wildcard domain list is for the US Government clouds, so it is not used as the commercial allow list).
- `microsoft-365/enterprise/urls-and-ip-address-ranges` (confirmed: the sign-in and Graph addresses).
- `graph/api/user-list-licensedetails`, `graph/api/directoryobject-checkmembergroups`, `entra/identity/users/licensing-service-plan-reference` (confirmed: the requests, permissions, and license names in the table above).
- `sharepoint/restricted-sharepoint-search-admin-scripts` (confirmed: the cmdlet, its result, the role, and the retirement note).
- Not confirmed anywhere on Learn: a public WebSocket test address for Copilot Studio, a complete commercial allow list, and any API for the credits balance or the tenant settings above.
