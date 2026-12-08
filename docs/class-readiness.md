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
