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
