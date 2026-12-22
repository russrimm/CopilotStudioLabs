# ⚡ Dynamic Microsoft Training and Lab Generator — Provisioning Portal

A web-based lab operations portal for building, customizing, validating, previewing, provisioning, approving, exporting, and supporting training labs across Microsoft Copilot Studio, Agent Builder and declarative agents, SharePoint AI, Microsoft Foundry, the Microsoft 365 Copilot hub, and the Power Platform AI hub (AI Builder).

## Features

- **Lab Builder** — 5-step wizard across 6 Microsoft AI products and 200 capabilities (product, tailor it, topics, PowerPoint theme, review and build), grounded on Microsoft Learn with canonical URL deduplication, SharePoint site configuration, opt-in multiple-choice Knowledge Check mini-quizzes, and `Required By` admin prerequisites. The first step has a card for every product (the 6 reviewed ones and 19 more Microsoft products, in groups, with a filter) and a search over every Microsoft Learn topic the portal knows plus a live Microsoft Learn search, so a trainer can start from the topic they want. Microsoft Learn topics list their merged sub-topics as individually selectable options, and **Export All Topics** writes every topic and sub-topic for your products as CSV (opens in Excel), Markdown, or JSON. **Save and finish later** keeps a partly configured lab as a named draft you can **Resume** from **Saved drafts**, with a quiet autosave as a safety net (see [`docs/lab-builder.md`](../docs/lab-builder.md))
- **PowerPoint theme** — The fourth wizard step chooses the colors of the lab's training decks, lab decks, and documents by showing a real sample of each: **Automatic** (a different curated palette per topic, as labs have always been built), **Purple and pink**, **Teal and amber**, **Blue and orange**, or **Match my brand profile** (offered, and preselected by name, when the brand profile sets a color, a font, or a logo; its sample slides are drawn live from the profile and labeled as a drawing). The sample pictures are committed files drawn by the real deck renderer (`node tools/lab-builder/build-theme-previews.mjs` rebuilds them; Windows and desktop PowerPoint only, never needed to run the portal). The choice is `deckTheme` in the build request and the lab's manifest; `--theme` does the same in the offline deck tools. See [`docs/lab-builder.md`](../docs/lab-builder.md#powerpoint-theme)
- **Chapter Management** — Explicitly include or exclude hand-written lab chapters under **Lab chapters** on the Lab setup tab (nothing is auto-selected initially; the level for a generated lab is chosen in wizard Step 2, Tailor it)
- **Generated Lab Management & Multi-Format Exports** — Open, preview as interactive paged HTML (with `localStorage` checkable task lists and Knowledge Check mini-quizzes), export as `.zip` (`formats=all|docx|pptx|pdf|html`, with the pre-lab training decks in a top-level `1 - Training decks (deliver first)/` folder), `.html`, `.docx`, `.pdf`, `.pptx`, `.md`, per-topic `.docx`/`.pptx` files (`<Lab Name> - Step NN - <Topic Name>`, the hands-on deck for the lab day), the **training decks to deliver first** (a complete deck, a foundations deck per product, and one concepts-only deck per topic, for people who are new to this), or the prerequisites checklist by itself (`.docx`, `.pdf`, `.html`, `.md`) to send to the customer hosting the workshop, print/save as PDF, run structural validation, rename, delete, or re-open saved selections
- **Lab Flow Diagrams** — Render Mermaid diagrams inside lab previews to visualize architecture and process flow
- **AI writing (optional)** — On **Review and build**, a person can turn on **Write with AI** and pick from the models available to them through the GitHub Copilot SDK. The model only rewords the lab text, training decks and lab-day decks for the audience and scenario; steps, interface names, numbers and product names are checked against the source and fall back to the standard text if anything changed. Off by default, never on for an anonymous visitor, and a lab built without it is byte-identical to before. See [`docs/ai-writing.md`](../docs/ai-writing.md)
- **Lab Dependency Map** — View a structured dependency and sequence map showing recommended lab order and independent tracks
- **Customization** — Replace organization names, industry context, compliance terms, agent names, end-user roles, and branding
- **Use Case Builder** — Pick an industry, departments, goals, the data you already have, a platform, and a skill level, and get a live, ranked list of Copilot Studio and Agent Builder use cases (each with starter instructions, knowledge, tools, a product-fit rationale, lab topics, and Microsoft Learn links). Shortlist them, export Markdown or CSV, or pre-fill the lab builder wizard from your shortlist. The scenario setup for the provisioning labs is kept in a secondary section ([`docs/lab-builder.md`](../docs/lab-builder.md#use-case-builder))
- **Lab Preview** — Read fully rendered paginated labs in the browser with table of contents, chapter jumper, image lightbox, print/save as PDF, and a **Download walkthrough PDF** button. The button appears only when a PDF is ready or can be made for the selected lab (the portal builds it on demand, no browser or extra install needed, and keeps it until the lab changes); otherwise one plain sentence points to Print / Save PDF ([`tools/lab-pdf`](../tools/lab-pdf/README.md) can also make richer PDFs ahead of time)
- **Inline Feedback** — Capture thumbs up/down feedback on sections and checkpoints
- **Issue Reporting** — Open a GitHub issue with current lab context in one click
- **Print Support** — Clean `@media print` styling for both hand-written lab previews and generated custom labs
- **Export** — Build ZIP packages with customized content replacements and company branding for selected static chapters or generated labs
- **Email** — Send lab bundles through SMTP or Microsoft Graph
- **Azure Resources** — Check prerequisites, inspect resource manifests, deploy resources, monitor progress, and destroy environments
- **Power Platform** — Use device code auth to list, create, and delete environments, inspect Secure Score, review recommendations, remediate issues, and schedule admin activities
- **Approval Workflows** — Gate environment provisioning with None, Portal, Power Automate, Logic Apps, Copilot Studio, or Teams Adaptive Card approvals
- **Notifications** — Send approval lifecycle notifications via Teams Adaptive Cards and email
- **Agent Chat** — Embed a Copilot Studio agent chat widget for real-time lab guidance and troubleshooting
- **Validation** — Run documentation smoke tests across all labs or a single lab, plus a step-level accuracy check of every lab step against current Microsoft Learn content
- **Configuration** — Review Azure, Key Vault, SMTP, branding, and deployment settings in one place
- **Setup Checklist** — At the top of Configuration, eight plain-language setup tasks with live status and one fix-it button each: brand profile, learner links, tenant addresses, screenshot computer, product sign-ins, screenshot library, storage, and Microsoft Learn freshness. A short banner on the Build tab points to it until the recommended steps are done or you dismiss it. Nothing on it ever blocks building a lab (see [First-time setup](../docs/lab-builder.md#first-time-setup))
- **Screenshot Center** — Capture tenant screenshots on your own computer with the Local Capture Companion. **Capture all screenshots automatically** has the computer open the screens, ask the test pane a sample question, open and cancel dialogs, and photograph each one, with no clicks from you after the one-time sign-in. A one-time consent card lists what it may do and what it never does (sign out, delete, change settings, publish outside a practice agent); creating a practice agent is a separate, unchecked option. **Build the agent from scratch (recommended)** replaces the old prompt for an agent address: the computer creates one new practice agent named `Lab screenshots - <short lab title>` in your demo account (the default environment Copilot Studio opens, or one you name), follows the lab on it, and takes each screenshot as the lab reaches that state; the consent card lists exactly what it creates and never does, you sign in once and confirm the account once in the companion's console, **Start fresh** builds a new one, and the computer never deletes anything (see [Build the agent from scratch](../tools/screenshot-capture/README.md#build-the-agent-from-scratch)). When automation cannot finish a shot, **Show me once** teaches it the setup. Companion 1.6.3 takes more shots by itself (test conversations with the activity map or trace, dialogs opened and canceled, the first item of a list, one sample evaluation test set), and every shot that still needs you says why in one plain reason (*Needs Copilot Credits*, *Needs an admin screen*, *Needs another Microsoft product*, *Needs real users in a channel*, *Needs your own connection*, …) with the exact manual steps; the summary groups the count by reason, and the dry plan (`POST /api/capture/dry-plan`, `node tools/lab-builder/dry-plan.mjs`) lists what will run automatically before you start. You can also set each screen up yourself with an on-page toolbar, or paste and upload images, then check each lab against Microsoft Learn (see [`tools/screenshot-capture/README.md`](../tools/screenshot-capture/README.md) and [Automatic capture](../docs/lab-builder.md))
- **Sign-in that sticks** — Companion 1.4.0 keeps its sign-in in a local (never synced) folder, starts your installed Edge or Chrome the normal way, only watches while you sign in, and explains a sign-in that loops. `node companion.mjs --check-signin` prints the verdict, and the Screenshot Center shows **Why sign-in did not stick** when a job ends on a failed sign-in
- **The right account** — Companion 1.5.0 makes the account behind every screenshot explicit. On a PC joined to a work or school account it never takes the Windows work account on its own (`--account-mode=separate`, the default; Chrome and Chromium first, Edge InPrivate last), checks that the account fits your agent, environment, or site address before the first picture, and stops with one sentence when it does not. **Choose which account to use** in the Screenshot Center (or `--setup-account`) opens a window where you sign in yourself with, for example, your demo tenant. The Screenshot Center shows one line, **Account: separate sign-in (browser: Chromium), verified for your agent.**, with a warning and a fix button when the account is not what you want, and **Account not reported (update the companion)** for an older companion. It never shows a tenant id, an address, or an account name (see [Which account the screenshots come from](../tools/screenshot-capture/README.md#which-account-the-screenshots-come-from))
- **Pictures that look wrong** — A screenshot is **Captured** only when the picture proves it shows the screen the lab describes: the address and a required landmark (an expected label) match, the page is not a signed-out public page, it is not the product's start page for a deeper screen, and it is not the same picture as another slot's. Anything the portal cannot prove is **Needs review**, with one plain reason, and an older companion's pictures are saved for review with *Update your Local Capture Companion. Older versions cannot prove the screen, so their pictures are saved for review.* The Screenshot Center says *3 pictures look like the wrong screen. Review them.* when the shared library or a lab holds pictures that look wrong, and **Advanced > Pictures that look wrong** lists each one with **Keep this one** and **Move to kept pictures** (restorable for 90 days; the slot goes back to pending). `node tools/lab-builder/audit-screenshots.mjs --out=<folder>` writes a read-only report and a contact sheet, and `node tools/lab-builder/quarantine-screenshots.mjs --dry-run` says what would move (see [Pictures that show the wrong screen](../docs/lab-builder.md#pictures-that-show-the-wrong-screen))
- **Cloud & Container-Ready** — Run locally on port `3005`, in Docker (with `/healthz` readiness checks), on **Azure Container Apps** via `azd`, or in Azure App Service

## Quick Start

### Local development

```bash
cd portal
npm install
cp .env.template .env
# For loopback-only local development, set PORTAL_AUTH_DISABLED=true in .env.
# Never disable authentication on a deployed or network-accessible listener.
npm run dev
```

Open [http://localhost:3005](http://localhost:3005)

#### PowerPoint deck quality

Every deck the portal builds is held to the owner's reference decks: [`docs/deck-design-guide.md`](../docs/deck-design-guide.md) is the standard, and two gates judge a finished deck (run from the repository root; the second needs desktop PowerPoint on Windows and is a local aid, the portal itself stays pure Node):

```bash
node tools/lab-builder/check-deck-design.mjs path/to/deck.pptx --strict          # hard checks + fidelity to the standard
node tools/lab-builder/visual-qa.mjs path/to/deck.pptx --out ./visual-qa         # renders, measures, writes contact sheets
node tools/lab-builder/regenerate-decks.mjs --lab all --root ../generated-labs --out ./regenerated-decks   # refresh stored decks into a new folder and run the structural gate
```

#### Rebuild older generated labs

Labs built before a generator fix keep the old text, and the lab gate flags them. `tools/lab-builder/rebuild-labs.mjs` rebuilds the flagged labs in the generated-labs folder from the choices saved in their manifests, keeps every lab's id, and keeps the old lab until the new one is proven better. It lists first and writes nothing without a verified backup (see [`docs/lab-builder.md`](../docs/lab-builder.md), "Rebuild flagged labs in bulk"). Run from the repository root:

```bash
npm run rebuild-labs -- --root ../generated-labs                                   # dry run: which labs are flagged, and why
npm run rebuild-labs -- --root ../generated-labs --out ./rebuild-work              # trial: build and check; the labs are only read
npm run rebuild-labs -- --root ../generated-labs --in-place --backup-dir ./backup  # back up, rebuild, swap the accepted labs in
```

### Docker deployment

```bash
cd portal
docker compose up --build

# Or build/run directly from the repository root (required so labs/, docs/, and scripts/ are in context)
docker build -t copilot-labs-portal -f portal/Dockerfile .
docker run -p 3005:3005 --env-file portal/.env copilot-labs-portal
```

`portal/Dockerfile` builds on a pinned `node:24.22.3-alpine3.24` image (tag and digest; Dependabot proposes updates), runs as the non-root `node` user on `HOST=0.0.0.0` and `PORT=3005`, and configures a container `HEALTHCHECK` against `http://127.0.0.1:3005/healthz`.

The image copies `portal/`, `labs/`, `docs/feature-tour/screenshots/`, `tools/feature-tour/`, and `tools/screenshot-capture/`, minus what `.dockerignore` excludes (tests, `node_modules`, `.env` files, and a developer's `.auth/`, `.companion.json`, and `.captures/` folders, so no sign-in or pairing token can end up in an image). The portal builds the Local Capture Companion download (`GET /api/capture/companion.zip`) from those folders at request time. `portal/test/container-readiness.test.js` stages only those paths, boots the server, and checks that the Screenshot Center scripts, the brand profile routes, and a complete, secret-free companion download are served.

### Deploy to Azure (Azure Container Apps + `azd`)

The recommended cloud deployment uses [Azure Developer CLI (`azd`)](https://learn.microsoft.com/azure/developer/azure-developer-cli/) with [`../azure.yaml`](../azure.yaml) and the Bicep templates under [`../infra/`](../infra/):

- **`azure.yaml`** — Defines `name: copilot-studio-labs-portal` and the `portal` service (`host: containerapp`, `project: ./portal`, `docker.path: ./Dockerfile`, `docker.context: ..`, `docker.remoteBuild: true`).
- **`infra/main.bicep` & `infra/modules/`** — Subscription-scoped Bicep deployment creating:
  - Resource Group (`rg-<environmentName>`)
  - Log Analytics Workspace and Application Insights (`APPLICATIONINSIGHTS_CONNECTION_STRING`)
  - Azure Container Registry (`adminUserEnabled: false`)
  - User-Assigned Managed Identity + System-Assigned Managed Identity granted `AcrPull` on ACR (keyless image pull, no admin credentials, no circular dependency)
  - Container Apps Managed Environment and the `portal` Container App (`targetPort: 3005`, external HTTPS ingress, `0.5` vCPU / `1Gi` RAM, exactly one replica, startup, liveness and readiness probes on `/healthz`)
  - Storage account with a private Blob container for the durable copy of the labs, blob and container soft delete (14 days) and blob versioning. Restore, backup and verification steps: [`../docs/data-protection-and-recovery.md`](../docs/data-protection-and-recovery.md)

Run the two-step deployment from the **repository root**:

```bash
azd auth login
azd env new <environment-name>

# 1. Provision Azure resources (deploys a bootstrap image so ACR + AcrPull exist first)
azd provision

# 2. Remotely build portal/Dockerfile in ACR and deploy the portal Container App revision
azd deploy
```

> [!NOTE]
> `infra/main.bicep` defaults `portalAuthDisabled` to `true` (`PORTAL_AUTH_DISABLED=true`) and `portalAllowOpen` to `true` (`PORTAL_ALLOW_OPEN=true`), so a fresh deployment is **open to anyone who has its address**: demo only. The switches are `azd env set AZURE_PORTAL_AUTH_DISABLED <true|false>` and `azd env set AZURE_PORTAL_ALLOW_OPEN <true|false>`; `infra/main.parameters.json` passes both through, and they take effect at the next `azd provision`. To require sign-in, follow [`../docs/portal-sign-in-runbook.md`](../docs/portal-sign-in-runbook.md): setting `AZURE_ENTRA_CLIENT_ID` adds Container Apps built-in Microsoft Entra sign-in in front of the portal and turns both switches off for you. Setting `AZURE_PORTAL_AUTH_DISABLED false` alone gives nobody a way to sign in, and setting `AZURE_PORTAL_ALLOW_OPEN false` while sign-in is off makes the portal refuse to start. Use `azd down` to delete provisioned resources.

### Alternative: Azure App Service (Web App for Containers)

```bash
az acr build --registry <acr-name> --image copilot-labs-portal:latest -f portal/Dockerfile .

az webapp create \
  --resource-group <rg-name> \
  --plan <plan-name> \
  --name <app-name> \
  --deployment-container-image-name <acr-name>.azurecr.io/copilot-labs-portal:latest
```

## Configuration Reference

All configuration is provided through environment variables (see `.env.template`).

> [!IMPORTANT]
> The browser page does not acquire or attach Microsoft Entra bearer tokens, so `PORTAL_AUTH_MODE=bearer` (the default) is for API callers that already hold a token. For a shared deployment, put Azure Container Apps built-in Microsoft Entra authentication in front of the portal and set `PORTAL_AUTH_MODE=container-apps`; the template does both when `entraClientId` is set (see [`../docs/portal-sign-in-runbook.md`](../docs/portal-sign-in-runbook.md)). Do not work around this by setting `PORTAL_AUTH_DISABLED=true` on a reachable address: the server refuses to start that way unless `PORTAL_ALLOW_OPEN=true` is also set, which is for short demos only.

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Portal port (default: `3005`) |
| `HOST` | No | Listener address (default: `127.0.0.1`; container image and Container Apps use `0.0.0.0`). On a loopback address (`127.0.0.1`, `localhost`, `::1`) the portal answers only requests whose `Host` header is `localhost`, `127.0.0.1` or `[::1]` (a web page cannot reach it through DNS rebinding); other names get `421` |
| `PORTAL_ALLOWED_HOSTS` | Optional | Comma-separated extra `Host` names to answer on a loopback address, for example a dev tunnel or a Codespaces forwarded name. Ignored on a reachable address |
| `PORTAL_BASE_URL` | For approval links | Public portal URL used for approval callback and review links |
| `PORTAL_AUTH_DISABLED` | Local / demo only | Set to `true` to bypass Entra bearer-token authentication (`requireAuth()`); keep disabled (`false`) on shared production listeners. Default: sign-in on |
| `PORTAL_ALLOW_OPEN` | Demo only | The server refuses to start when `PORTAL_AUTH_DISABLED=true` and `HOST` is not a loopback address, unless this is exactly `true`. Default: unset (refuse). A loopback `HOST` needs no extra setting. The startup log says plainly what open mode means |
| `PORTAL_AUTH_MODE` | For authenticated deployment | `bearer` (default): an Entra access token in `Authorization: Bearer`. `container-apps`: the portal sits behind Azure Container Apps built-in authentication and reads the identity it adds (`X-MS-CLIENT-PRINCIPAL*`). Those headers are trusted **only** in this mode; never set it on a listener that is reachable without that feature. Any other value stops the server at start |
| `PORTAL_API_AUDIENCE` | For authenticated deployment | Expected Entra access-token audience (`aud` claim, e.g. `api://<AZURE_CLIENT_ID>`) |
| `PORTAL_ALLOWED_USERS` | Optional | Comma-separated user allowlist (`upn` / `preferred_username`) |
| `PORTAL_ALLOWED_GROUPS` | Optional | Comma-separated Entra group object-ID allowlist |
| `PORTAL_ADMIN_USERS` | Optional | Comma-separated user principal names that are portal administrators. The app role `Portal.Admin` also makes an administrator. On your own computer with sign-in off, you are the administrator; on a reachable address with sign-in off, nobody is |
| `PORTAL_ADMIN_GROUPS` | Optional | Comma-separated Entra group object IDs whose members are portal administrators |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Optional | Azure Application Insights connection string (set automatically by `infra/main.bicep` on Container Apps) |
| **Azure / Entra ID** | | |
| `AZURE_TENANT_ID` | For Graph email / delegated auth | Entra tenant ID |
| `AZURE_CLIENT_ID` | For Graph email / delegated auth | App registration client ID |
| `AZURE_CLIENT_SECRET` | For Graph email | App registration secret |
| `AZURE_SUBSCRIPTION_ID` | For Azure deploy | Subscription for resource deployment |
| **Azure Key Vault** | | |
| `AZURE_KEYVAULT_URL` | Optional | Load secrets from Azure Key Vault instead of only `.env` |
| **SMTP** | | |
| `SMTP_HOST` | For SMTP email | SMTP hostname |
| `SMTP_PORT` | No | SMTP port (default: `587`) |
| `SMTP_SECURE` | No | Use SMTPS / secure transport |
| `SMTP_USER` | For SMTP auth | SMTP username |
| `SMTP_PASS` | For SMTP auth | SMTP password |
| `MAIL_FROM` | Yes for email | Sender address for SMTP or Graph |
| `EMAIL_RECIPIENT_ALLOWLIST` | Optional | Comma-separated extra recipients: exact addresses or `@domain` suffixes. Signed-in users can always email themselves |
| `EMAIL_RATE_WINDOW_MS` | No | Email rate-limit window (default: `3600000`) |
| `EMAIL_RATE_MAX` | No | Emails allowed per window (default: `10`) |
| **AI writing (optional)** | | |
| `AI_GENERATION` | No | `off` (default), `local-user` (this PC's own Copilot sign-in, loopback only), `per-user` (each visitor signs in with their own GitHub account) or `byok` (the server's own model provider). An unknown value is `off`. See [`docs/ai-writing.md`](../docs/ai-writing.md) |
| `AI_ALLOWED_MODELS` | No | Comma-separated model ids to offer (default: every model the SDK reports) |
| `AI_PUBLIC_URL`, `AI_GITHUB_CLIENT_ID`, `AI_GITHUB_CLIENT_SECRET` | For `per-user` | The address people use and the GitHub App that signs them in. Keep the secret in Key Vault or a Container Apps secret |
| `AI_BYOK_TYPE`, `AI_BYOK_BASE_URL`, `AI_BYOK_API_KEY`, `AI_BYOK_MODELS` | For `byok` | The provider (`openai`, `azure` or `anthropic`), its `https` address, its key, and the allowed models (`id` or `id=Display name`) |
| `AI_MAX_PARALLEL`, `AI_MAX_CONCURRENT_LABS`, `AI_DAILY_LABS_PER_VISITOR`, `AI_DAILY_BLOCKS_PER_VISITOR`, `AI_DAILY_TOKENS_PER_VISITOR` | No | Concurrency and per-visitor daily limits (defaults `4`, `2`, `6`, `800`, `600000`). Batch size, time limits, retries and reasoning are tuned with `AI_MAX_CHARS_PER_REQUEST`, `AI_TIMEOUT_MS`, `AI_RETRIES`, `AI_BACKOFF_MS`, `AI_MAX_CALLS_IN_FLIGHT`, `AI_REJECT_CACHE_MS` and `AI_REASONING_EFFORT`. More in [`docs/ai-writing.md`](../docs/ai-writing.md#settings-reference) |
| **Deployment / Hosting** | | |
| `AZURE_WEBAPP_NAME` | Optional | Azure App Service name |
| `AZURE_RESOURCE_GROUP` | Optional | Resource group used by deployment |
| `AZURE_ACR_NAME` | Optional | Azure Container Registry name |
| `AZURE_ACR_IMAGE` | No | Image tag pushed to ACR |
| `MCP_SERVER_URL` | Optional | MCP server endpoint |
| **Power Platform** | | |
| `POWER_PLATFORM_ENV` | Optional | Default Power Platform environment URL |
| `POWER_PLATFORM_TENANT_ID` | Optional | Tenant ID override for Power Platform admin operations |
| `PP_CLIENT_ID` | Optional | Separate client ID for Power Platform device code auth |
| `PP_TENANT_ID` | Optional | Separate tenant ID for Power Platform device code auth |
| **Lab Builder** | | |
| `LEARN_MCP_URL` | No | Microsoft Learn MCP endpoint (default: `https://learn.microsoft.com/api/mcp`) |
| `LEARN_MCP_TIMEOUT_MS` | No | Learn MCP request timeout (default: `30000`) |
| `LAB_BUILDER_OUTPUT_DIR` | No | Output directory for generated labs (default: `../generated-labs`) |
| `FEATURE_TOUR_SCREENSHOTS_DIR` | No | The shared screenshot library, used on its own when set. Default: `${PORTAL_STORAGE_ROOT}/screenshots`, else a per-user folder outside the repository: `%LOCALAPPDATA%\CopilotStudioLabsPortal\screenshots` on Windows, `~/Library/Application Support/CopilotStudioLabsPortal/screenshots` on macOS, `$XDG_DATA_HOME` or `~/.local/share/CopilotStudioLabsPortal/screenshots` elsewhere. The committed `docs/feature-tour/screenshots` stays a read-only fallback and is never written to. Pictures kept from deleted labs sit in its `.kept/` folder (see [Where the shared library lives](../docs/lab-builder.md#where-the-shared-library-lives)) |
| `LAB_BUILDER_MAX_ACTIVE` | No | Lab builds that run at once; the rest wait in a fair line (default: `2`, at most `8`). See [Many people at once](../docs/lab-builder.md#many-people-at-once) |
| `LAB_BUILDER_MAX_PER_PERSON`, `LAB_BUILDER_MAX_WAITING` | No | Places one person may hold, running plus waiting (default: `2`), and people allowed to wait (default: `50`) |
| `LAB_BUILDER_QUEUE_WAIT_MS`, `LAB_BUILDER_BUILD_TIMEOUT_MS` | No | Longest wait for a turn (default: `150000`; keep it under the 240-second Container Apps ingress limit) and longest build (default: `600000`) |
| `LAB_BUILDER_RATE_MAX` | No | Lab generations allowed per visitor (sign-in, else browser id, else address) per window (default: `10`) |
| `LAB_BUILDER_RATE_WINDOW_MS` | No | Lab generation rate-limit window (default: `3600000`) |
| `LAB_BUILDER_RATE_ADDRESS_MULTIPLIER` | No | One network address may use this many times one visitor's limit, so a flood that rotates browser ids is still capped (default: `8`) |
| `PORTAL_TRUST_PROXY` | No | Proxy hops to believe about the caller's address (default: `1`, the Container Apps ingress; `false` when reached directly) |
| `PORTAL_EXPORT_WORKERS` | No | Worker threads that build Word, PowerPoint, PDF, and ZIP files (default: `1`; `0` builds them on the main thread). Also `PORTAL_EXPORT_TIMEOUT_MS` (`120000`), `PORTAL_EXPORT_MAX_QUEUED` (`200`), `PORTAL_EXPORT_WORKER_IDLE_MS` (`60000`), `PORTAL_EXPORT_WORKER_HEAP_MB` (`384`) |
| `PORTAL_LAB_PDF_BUILD` | No | `off` stops the portal from building walkthrough PDFs for the built-in labs on demand; only PDFs made ahead of time are offered (default: on) |
| `PORTAL_LAB_PDF_DIR`, `PORTAL_LAB_PDF_CACHE_DIR`, `PORTAL_LAB_PDF_REGISTRY` | No | Where PDFs made ahead of time are read (default: `dist/lab-pdfs/`), where on-demand PDFs are kept (default: a folder under the system temp folder, so nothing is mirrored to storage), and the file that records designed PDFs committed in lab folders (default: `lib/lab-pdfs.json`, empty) |
| `PORTAL_LAB_PDF_RATE_MAX`, `PORTAL_LAB_PDF_RATE_WINDOW_MS` | No | PDFs one visitor may have built in a window (default: `60` per `600000` ms; each of the 40 labs is built once and then kept). A PDF that is already built never counts |
| `PORTAL_HEADERS_TIMEOUT_MS`, `PORTAL_REQUEST_TIMEOUT_MS`, `PORTAL_KEEPALIVE_TIMEOUT_MS` | No | Connection limits (default: `30000`, `300000`, `65000`) |
| `PORTAL_COMPRESSION` | No | `off` stops the portal from compressing text, JSON, and script answers (Brotli or gzip, whichever the browser accepts) and from keeping compressed copies of its own page files in memory (default: on). Pictures, PDFs, Word, PowerPoint, and ZIP files are never compressed again |
| `PORTAL_LABS_CACHE_MS` | No | How long the list of built-in labs is reused before it is read again in the background (default: `30000`; `0` reads the folders every time) |
| `PORTAL_VALIDATE_CACHE_MS` | No | How long the answer of `GET /api/validate` (every built-in lab checked) is reused before the labs are validated again (default: `30000`; `0` validates on every request). The answer's `timestamp` says when it was made |
| `LAB_BUILDER_LEARN_MAX_CONCURRENT`, `LAB_BUILDER_LEARN_CACHE_MAX` | No | Microsoft Learn calls in flight at once (default: `6`) and cached answers kept (default: `500`) |
| `BLOB_SYNC_MAX_WAIT_MS`, `BLOB_SYNC_RETRY_BASE_MS` | No | Longest a burst of writes waits before the Blob mirror flushes (default: `30000`) and the first retry delay after a failed pass (default: `2000`) |
| `CAPTURE_SSE_MAX`, `CAPTURE_SSE_PER_VISITOR_MAX`, `CAPTURE_UPLOAD_CONCURRENCY`, `CAPTURE_IP_RATE_MULTIPLIER` | No | Open capture progress windows (portal, default `100`; per visitor, `6`), uploads read at once (`4`), and the per-address multiple of one visitor's capture limits (`20`) |
| `LAB_BUILDER_MANAGE_RATE_MAX` | No | Generated-lab export/validate/rename/delete calls allowed per window (default: `60`) |
| `LAB_BUILDER_MANAGE_RATE_WINDOW_MS` | No | Generated-lab management rate-limit window (default: `3600000`) |
| `LAB_BUILDER_BODY_LIMIT` | No | Maximum JSON body size on `/api/lab-builder` routes (default: `64kb`) |
| `LAB_BUILDER_DRAFT_BODY_LIMIT` | No | Maximum JSON body size on the saved-draft routes (default: `320kb`) |
| `LAB_BUILDER_DRAFTS_RATE_MAX` | No | Draft changes (save, autosave, rename, delete) allowed per person per window (default: `600`) |
| `LAB_BUILDER_DRAFTS_RATE_WINDOW_MS` | No | Draft change rate-limit window (default: `600000`) |
| `LAB_BUILDER_CONCURRENCY` | No | Modules grounded, derived, and enriched in parallel within one build (default: `4`) |
| `LAB_BUILDER_LINK_CHECK` | No | Set to `off` to skip citation liveness checks |
| `LAB_BUILDER_LINK_TIMEOUT_MS` | No | Citation liveness check timeout (default: `8000`) |
| `LAB_BUILDER_LEARN` | No | Operator switch for tests, CI and offline demos: `off` builds every lab on the curated links and steps with no Microsoft Learn lookup. Never set it in a real deployment; the wizard has no control for it and a request cannot turn lookups off. The server logs one line at start-up when it is set |
| `LAB_BUILDER_LEARN_ATTEMPTS` | No | Tries per Microsoft Learn request (default: `3`) |
| `LAB_BUILDER_LEARN_MIN_GAP_MS` | No | Minimum gap in milliseconds between Microsoft Learn request starts (default: `0`; the bulk rebuild tool sets it) |
| `LAB_BUILDER_VENDOR_DOCS` | No | Set to `off` to skip fetching allowlisted third-party vendor documentation |
| `LAB_BUILDER_VENDOR_TIMEOUT_MS` | No | Vendor documentation fetch timeout (default: `10000`) |
| `LAB_BUILDER_CONNECTOR_CACHE` | No | Where connector display names looked up on Microsoft Learn are remembered (default: `lab-builder/connector-names-cache.json` in the data folder); see [Connector names](../docs/lab-builder.md#7b-connector-names) |
| `LAB_BUILDER_TOPICS_FILE` | No | Snapshot cache path for discovered Microsoft Learn topics |
| `LAB_BUILDER_TOPICS_MAX_AGE_MS` | No | Maximum age before a discovered Learn topic snapshot is treated as stale (default: `604800000` / 7 days) |
| `LAB_BUILDER_TOPICS_REFRESH_MAX` | No | Topic discovery refreshes allowed per window (default: `6`) |
| `LAB_BUILDER_TOPICS_REFRESH_WINDOW_MS` | No | Topic discovery refresh rate-limit window (default: `3600000`) |
| `LAB_BUILDER_LLM` | No | Set to `off` to force deterministic composition |
| `LAB_BUILDER_LLM_TIMEOUT_MS` | No | Language model call timeout (default: `60000`) |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT` | Optional | Azure OpenAI resource for LLM-drafted narrative |
| `AZURE_OPENAI_API_KEY` or `AZURE_OPENAI_AD_TOKEN` | With Azure OpenAI | API key, or a Microsoft Entra access token for a resource with key auth disabled |
| `AZURE_OPENAI_API_VERSION` | No | Azure OpenAI API version (default: `2024-10-21`) |
| `GITHUB_TOKEN` or `GITHUB_MODELS_TOKEN` | Optional | GitHub Models token, used when Azure OpenAI is not configured |
| `GITHUB_MODELS_MODEL`, `GITHUB_MODELS_ENDPOINT` | No | GitHub Models model and endpoint overrides |
| **Step validation** | | |
| `STEP_VALIDATION_MIN_INTERVAL_MS` | No | Minimum gap between Microsoft Learn calls (default: `250`) |
| `STEP_VALIDATION_MAX_CALLS` | No | Learn calls allowed per run before remaining claims become "unable to verify" (default: `2500`) |
| `STEP_VALIDATION_CACHE_DIR` | No | Directory for a persistent Learn response cache shared across runs (default: memory only) |
| `STEP_VALIDATION_CACHE_TTL_MS` | No | Cache lifetime for Learn responses (default: `86400000`) |
| `STEP_VALIDATION_RATE_MAX` | No | Runs that can be started per window (default: `20`) |
| `STEP_VALIDATION_RATE_WINDOW_MS` | No | Start rate-limit window (default: `3600000`) |
| **Feature Flags** | | |
| `ENABLE_GRAPH_EMAIL` | Optional | `true` or `false`: whether `POST /api/email` exists (404 when off). Unset: on for a portal on your own computer (listening on a loopback address, not behind Container Apps sign-in), off for anything deployed. Any signed-in person may use it, to themselves or an allow-listed address |
| `ENABLE_AZURE_DEPLOY` | Optional | `true` or `false`: whether the Azure provisioning (`/api/provision`) and Key Vault (`/api/keyvault`) routes exist (404 when off). Same default as above. They are administrator-only even when on |
| `PORTAL_AZ_BIN` | Optional | The program the Azure provisioning and Key Vault routes run instead of `az` (for example a full path when `az` is not on the PATH). `PORTAL_AZ_BIN_ARGS`, a JSON array of strings, adds arguments before the `az` ones. The tests point these at a stand-in so nothing reaches Azure. The portal runs `az` without blocking, so other requests keep being answered during a long deployment |

## API Endpoints

All `/api/*` routes pass through `requireAuth()` unless `PORTAL_AUTH_DISABLED=true` is set for local development or demo evaluation. Only the routes that prove themselves are exempt (the approval callback, the AI sign-in callback, and the Local Capture Companion's own routes). Administrator routes (`/api/provision/*`, `/api/keyvault/*`, `/api/pp/*` except the approval callback, writes to `/api/agent-chat/config`, and the full `/api/config`) answer `403` to anyone who is not a portal administrator; `GET /api/me` says who you are and what the page should offer. An unexpected server failure answers `500` with one plain sentence and a request id; the detail is in the server log under that id.

### Health Check

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/healthz` | Unauthenticated container liveness and readiness probe returning `{ "status": "ok" }` |

### Labs

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/labs` | List all labs with metadata |
| `GET` | `/api/labs/:id` | Get rendered lab HTML and branded markdown |
| `GET` | `/api/labs/:id/pdf` | Download the lab's walkthrough PDF: a designed PDF committed in the lab's folder while it is recorded against the lab's current text (`portal/lib/lab-pdfs.json`), else a PDF made ahead of time in `dist/lab-pdfs/` while it is newer than the lab, else one the portal builds on demand in the export worker and caches (`404` with a plain sentence when the lab has none, `429` over the per-visitor build limit, `503` with `Retry-After` when builds are busy or slow) |
| `GET` | `/api/labs/:id/pdf/status` | Whether a walkthrough PDF is ready or can be made (`{ available, ready, source, fileName, message }`, `source` is `committed`, `made-ahead`, `cache`, or `on-demand`); never builds one. The Lab Preview button uses it to decide whether to show |

### Feedback

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/feedback` | Save thumbs up/down feedback for a lab section |
| `GET` | `/api/feedback/:labId` | Retrieve feedback entries for a lab |

### Branding and brand profiles

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/branding` | Get the active profile's branding (company, tagline, color, logo, and the extended profile fields) |
| `POST` | `/api/branding` | Save company name, color, and tagline on the active profile |
| `POST` | `/api/branding/logo` | Upload a logo for the active profile |
| `DELETE` | `/api/branding/logo` | Remove the active profile's logo |
| `GET` / `POST` | `/api/branding/profiles` | List or create brand profiles |
| `GET` / `PATCH` / `DELETE` | `/api/branding/profiles/:id` | Read, update, or delete a profile |
| `POST` / `DELETE` | `/api/branding/profiles/:id/logo` | Upload or remove a profile logo |
| `POST` | `/api/branding/profiles/:id/activate` | Make a profile the active one |
| `POST` | `/api/branding/profiles/:id/duplicate` | Copy a profile |
| `GET` / `PATCH` | `/api/lab-builder/generated/:labId/customization` | Read or change a generated lab's profile and overrides (also at `/api/generated-labs/:labId/customization`) |

See [Brand profiles and lab customization](../docs/lab-builder.md#brand-profiles-and-lab-customization) for fields, tokens, and resolution order.

### Export / Email

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/export` | Build and download a customized ZIP package |
| `POST` | `/api/email` | Email a customized ZIP package |

### Validation

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/validate` | Run smoke tests across all labs |
| `GET` | `/api/validate/:labId` | Run smoke tests for a single lab |

These run the `lib/validator.js` rule set, the same one every generated lab must pass. `npm test` holds every lab under `labs/` to it, so a failing lab on the dashboard is a regression, not a standing state. [`../scripts/lab-validation-rules.json`](../scripts/lab-validation-rules.json) lists each rule and whether `validate_labs.py` checks it too.

Those checks are structural and finish instantly. The step-level check below goes further: it reads each lab's instructions and verifies what they say against Microsoft Learn.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/step-validation` | Start a run. Body: `{ "labIds": ["35-dlp-governance-policies"] }` (omit for all labs). Returns `202` with a `jobId`; `409` if a run is already active; `429` when rate limited |
| `GET` | `/api/step-validation/:jobId` | Progress (`labsDone`, `stepsDone`, current step and message) plus results so far (`completedLabs`, `currentLab`) and, when finished, the report summary |
| `DELETE` | `/api/step-validation/:jobId` | Cancel a running job; completed labs are kept |

In the **Validation** tab, **Run All Tests** runs the structural tests and then the step check, a lab's **Run** button does the same for that lab, and **Check all steps** runs only the step check. Progress is shown per lab and per step, and results stream in as each lab finishes. How it works, what each status means, the CLI, and the limits are in [`../docs/step-validation.md`](../docs/step-validation.md).

### Config / Key Vault

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/config` | Current non-secret portal configuration summary |
| `GET` | `/api/keyvault/status` | Key Vault status and secret mapping summary |
| `POST` | `/api/keyvault/provision` | Provision a Key Vault |
| `POST` | `/api/keyvault/sync` | Sync supported secrets to Key Vault |

### Power Platform

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/pp/auth/status` | Check delegated auth status and pending device code |
| `POST` | `/api/pp/auth/logout` | Clear cached device code tokens |
| `GET` | `/api/pp/environments` | List environments |
| `GET` | `/api/pp/environments/:id` | Get environment details |
| `POST` | `/api/pp/environments` | Create an environment |
| `DELETE` | `/api/pp/environments/:id` | Delete an environment |
| `GET` | `/api/pp/secure-score` | Get Power Platform Secure Score |
| `GET` | `/api/pp/recommendations` | Get security recommendations |
| `POST` | `/api/pp/remediate` | Apply a remediation action |
| `GET` | `/api/pp/tenant-settings` | Retrieve tenant settings |

### Approvals

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/pp/approval-config` | Get approval workflow settings |
| `POST` | `/api/pp/approval-config` | Save approval workflow settings |
| `GET` | `/api/pp/approval-requests` | List approval requests |
| `POST` | `/api/pp/approval-requests` | Submit an environment request |
| `GET` | `/api/pp/approval-requests/:id` | Get a single approval request |
| `POST` | `/api/pp/approval-requests/:id/approve` | Approve a request |
| `POST` | `/api/pp/approval-requests/:id/reject` | Reject a request |
| `GET` | `/api/pp/approval-callback` | Handle approval link callbacks |
| `POST` | `/api/pp/approval-callback` | Receive external approval decisions |

### Agent Chat

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/agent-chat/config` | Load the embedded Copilot Studio chat config |
| `POST` | `/api/agent-chat/config` | Save the token endpoint and display name |
| `DELETE` | `/api/agent-chat/config` | Disconnect the agent and clear stored config |

### Provisioning

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/provision/resources` | List resource requirements for all labs |
| `GET` | `/api/provision/resources/:labId` | List resources for a single lab |
| `GET` | `/api/provision/prerequisites` | Check Azure provisioning prerequisites |
| `POST` | `/api/provision/deploy` | Start Azure resource deployment |
| `GET` | `/api/provision/progress/:jobId` | Poll live deployment progress |
| `POST` | `/api/provision/destroy` | Destroy deployed Azure resources |
| `GET` | `/api/provision/status/:baseName` | Get current deployment status by base name |

### Use Case Builder and scenario setup

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/use-cases/options` | Use Case Builder inputs: industries, departments, goals, data sources, platforms, levels, limits, and whether AI polish is available |
| `POST` | `/api/use-cases/generate` | Ranked Copilot Studio and Agent Builder use cases for `{ industry, departments[], goals[], dataSources[], platform, level, polish }` (strict validation, 64 KB body, rate limited per user) |
| `GET` | `/api/scenarios` | List industry and role scenarios |
| `GET` | `/api/scenarios/:type/:id` | Get a single industry or role scenario |
| `POST` | `/api/scenarios/configure` | Build a suggested configuration overlay (used by **Apply scenario to Lab setup**) |

The request and response are documented in [`docs/lab-builder.md`](../docs/lab-builder.md#use-case-builder-api).

### Lab Builder

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/lab-builder/features` | Products (`6`), industries, roles, harnesses, levels, and the `200`-capability catalog |
| `POST` | `/api/lab-builder/recommend` | Compute level-filtered topic recommendations, prerequisite recaps, and dependency reasons (accepts `excludedSubtopics`) |
| `GET` | `/api/lab-builder/topics` | Read discovered Microsoft Learn topics (with complete sub-topic objects) and snapshot freshness (optional `?product=<id>`) |
| `POST` | `/api/lab-builder/topics/search` | Search every topic the portal knows plus a live Microsoft Learn search limited to the products in the list (`{ "query": "agent flows", "scope": "all\|portal\|learn" }`; see [Search every topic](../docs/lab-builder.md#search-every-topic)) |
| `POST` | `/api/lab-builder/topics/export` | Export every topic and sub-topic for the chosen products at every level (`format=csv\|markdown\|json\|dataset`; see [Export All Topics](../docs/lab-builder.md#export-all-topics)) |
| `POST` | `/api/lab-builder/topics/refresh` | Crawl Microsoft Learn to refresh discovered topics for a product (`{ "product": "<id>" }`) |
| `POST` | `/api/lab-builder/preview` | Plan a lab (modules, recaps, estimated time, deliverable framing) without generating files |
| `POST` | `/api/lab-builder/generate` | Build a lab into `generated-labs/` (returns `complete`, `blocked`, or `cancelled`); supports `includeKnowledgeCheck`, SharePoint site inputs, `decisions`, and optional `replaceLabId`. Builds wait in a fair line when several people build at once; send `X-Build-Ticket` to ask where you stand |
| `GET` | `/api/lab-builder/build-queue/:ticket`, `/api/lab-builder/build-queue` | Where one build stands in line (`state`, `position`, `ahead`, `running`, `waiting`), and the totals. Counts only |
| `GET` | `/api/lab-builder/generated` | List generated labs (with saved selections, module counts, and per-topic document metadata) |
| `GET` | `/api/lab-builder/generated/:labId` | Read one generated lab (rendered HTML and branded Markdown for learners, which never include administrator settings; plus `adminPrerequisites` for the owner's panel, and `topicDocuments`) |
| `GET` | `/api/lab-builder/generated/:labId/assets/:file` | Serve a generated lab screenshot or image asset (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`) |
| `GET` / `POST` | `/api/lab-builder/generated/:labId/export` | Export a generated lab as `format=zip` (default; accepts `formats=all\|docx\|pptx\|pdf\|html` for per-module `NN <short title>/` folders plus a top-level `1 - Training decks (deliver first)/` folder and a top-level `For the administrator/` folder; downloaded as `<short lab name> - Lab package.zip`, with every entry path at most 100 characters and the ZIP name at most 50 so it extracts on Windows, see [ZIP layout and the Windows path budget](../docs/lab-builder.md#zip-layout-and-the-windows-path-budget); `PORTAL_EXPORT_MAX_ENTRY_PATH`, `PORTAL_EXPORT_MAX_ZIP_NAME`, `PORTAL_EXPORT_MAX_DOWNLOAD_NAME`, `PORTAL_EXPORT_LAB_FOLDER_CHARS`, `PORTAL_EXPORT_MODULE_TITLE_CHARS`, and `PORTAL_EXPORT_STRICT_BUDGET` tune it), `html` (standalone paged HTML), `docx`, `pptx`, `pdf`, or `md` (single files are held to 120 characters; also aliased at `/api/generated-labs/:labId/export`); `training` (the training folder as a ZIP), `training-complete`, or `training-foundations`; or, for the administrator only, `admin-guide-docx\|pdf\|html\|md` (Administrator setup guide), `prerequisites-docx\|pdf\|html\|md` (Prerequisites checklist), and `readiness-sheet-docx\|pdf\|html\|md` (Readiness sheet: PASS, FIX, or NOT RUN for each checklist item) |
| `GET` | `/api/lab-builder/generated/:labId/admin-guide` | Preview of the Administrator setup guide (`itemCount`, `sections`, `roles`, and the page as `html`); `/prerequisites` does the same for the Prerequisites checklist |
| `GET` | `/api/lab-builder/generated/:labId/topics/:order/:format` | Download an individual module or recap handout/deck (`format=docx\|pptx`) named `<Lab Name> - Step NN - <Topic Name>.<ext>`; the deck is the hands-on deck for the lab day (also aliased at `/api/generated-labs/:labId/topics/:order/:format`) |
| `GET` | `/api/lab-builder/generated/:labId/training` | List the pre-lab training decks (titles, minutes, slide counts, `unreviewed`, `learnChanged`); also aliased at `/api/generated-labs/:labId/training` |
| `GET` | `/api/lab-builder/generated/:labId/training/:deck[/:format]` | Download one training deck: `:deck` is a topic number, `complete`, `foundations`, or `foundations-<product id>`; `format=pptx` (default) or `outline` (JSON of slide titles, minutes, and speaker notes) |
| `GET` | `/api/lab-builder/generated/:labId/validate` | Run structural validation against a generated lab (also aliased at `/api/generated-labs/:labId/validate`) |
| `PATCH` | `/api/lab-builder/generated/:labId` | Rename a generated lab (`title` and/or `notes`) and sync `index.html` + per-topic `.docx`/`.pptx` files |
| `DELETE` | `/api/lab-builder/generated/:labId` | Delete a generated lab (never a hand-written one). Its real screenshots are shared or kept for 90 days first; `GET /api/lab-builder/generated/:labId/pictures` says how many in advance |
| `GET` / `POST` / `DELETE` | `/api/capture/kept` | Pictures kept from deleted or replaced labs: list, `POST .../:entry/:file/restore`, `DELETE .../:entry/:file?confirm=true`, `POST /api/capture/kept/purge` |
| `GET` / `POST` | `/api/capture/library/export`, `/api/capture/library/import` | Move the shared screenshot library between computers as a ZIP (see [Move the shared library between computers](../docs/lab-builder.md#move-the-shared-library-between-computers)) |
| `GET` / `POST` | `/api/lab-builder/drafts` | List the caller's saved drafts, or save a new one (`{ name, content }`; at most 50 per person, 256 KB each). "The caller" is the signed-in person, or with sign-in off the browser, named by its `X-Client-Id` header (separates people; not a security boundary) |
| `GET` / `PUT` / `DELETE` | `/api/lab-builder/drafts/unsaved` | The one autosave slot behind the unsaved-work banner (never a named draft) |
| `GET` / `PUT` / `DELETE` | `/api/lab-builder/drafts/:id` | Read, rename or change (last save wins), or delete one draft |
| `POST` | `/api/lab-builder/drafts/:id/duplicate` | Copy a draft |
| `POST` | `/api/lab-builder/drafts/:id/built` | Mark a draft as built into a lab (`{ labId }`); the draft stays listed |

Request and response shapes are documented in [`docs/lab-builder.md`](../docs/lab-builder.md#api).

### AI writing

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/ai/status` | Whether AI writing is possible for this visitor, who is signed in, the provider, and what is sent to the model. Never returns a key or token |
| `GET` | `/api/ai/models` | The models this visitor can use, each with its name and plain-words cost (403 when AI is not available for the request) |
| `GET` | `/api/ai/progress/:ticket` | Passages done of total for a running build |
| `POST` / `GET` / `POST` | `/api/ai/auth/start`, `/api/ai/auth/callback`, `/api/ai/auth/signout` | Per-user GitHub sign-in (only with `AI_GENERATION=per-user`) |

`POST /api/lab-builder/generate` accepts `ai: { enabled, provider, model, scope }`; see [`docs/ai-writing.md`](../docs/ai-writing.md#routes).

## Architecture

```
azure.yaml                 Azure Developer CLI (azd) service manifest (Container Apps)
infra/
├── main.bicep             Subscription-scoped resource group, monitoring, ACR, RBAC, and Container App
└── modules/               Log Analytics + App Insights, ACR (adminUserEnabled: false), Managed Identity AcrPull, Container App
portal/
├── server.js              Express API (/healthz + /api/*) and static file server (port 3005)
├── lib/
│   ├── labs.js            Lab discovery and metadata extraction (40 hand-written labs)
│   ├── exporter.js        ZIP, HTML, DOCX, PPTX, PDF, and Markdown export for static and generated labs
│   ├── mailer.js          SMTP and Microsoft Graph email transport
│   ├── validator.js       Lab documentation smoke tests (structural, static + generated labs)
│   ├── step-validator/    Step-level accuracy check against Microsoft Learn (parser, claims, matcher, runner, jobs)
│   ├── markdown.js        Markdown rendering and HTML sanitization (HTML fragments embedded in Markdown: lab-builder/html-fragments.js, see docs/lab-builder.md)
│   ├── branding.js        Single-brand API (reads and writes the active brand profile), banner, and {{TOKEN}} replacement
│   ├── branding-profiles.js  Brand profiles, per-lab customization, and the CAPTURE_* environment mapping
│   ├── branding-routes.js    Brand profile and per-lab customization routes
│   ├── capture/           Screenshot capture platform: pairing, job queue, capture settings (targets.js), shot classification (classify.js), the dry plan (dry-plan.js), upload verification, companion download, routes
│   ├── scenarios.js       Industry and department scenario templates (also the Use Case Builder's industry and department lists)
│   ├── use-cases/         Use Case Builder: JSON data (capabilities, patterns, industries), generator, ranking, optional AI wording, routes
│   ├── provisioner.js     Azure resource provisioning engine
│   ├── keyvault.js        Azure Key Vault secret management
│   ├── powerplatform.js   Power Platform API (environments, Secure Score)
│   ├── auth.js            MSAL device code delegated auth
│   ├── require-auth.js    Entra ID bearer-token API middleware
│   ├── rate-limit.js      Fixed-window in-memory API rate limiter
│   ├── concurrency/       Many people at once: atomic file writes, per-key mutex, cross-process file lock, fair build queue, worker-thread pool, and who-is-calling (browser id, per-visitor limits)
│   ├── exports/           Word, PowerPoint, PDF, and ZIP exports built in a worker thread so the portal keeps answering
│   ├── validate-id.js     Input validation for az CLI arguments
│   ├── approvals.js       Environment approval workflow engine
│   ├── agent-chat.js      Copilot Studio agent chat config
│   └── lab-builder/       6-product catalog (200 capabilities), planner, Learn MCP grounding, canonical URL dedup,
│                          admin-prereqs, interactive paged HTML, pure-Node DOCX/PDF/PPTX & per-topic document builders
├── test/                  Node test suites (npm test); test/concurrency/ is the many-people harness (npm run test:concurrency, see docs/lab-builder.md "Many people at once")
├── public/
│   ├── index.html             Single-page app UI (tabs, forms, preview, print styles)
│   ├── app.js                 Core portal frontend logic (pagination, checklists, mini-quizzes)
│   ├── lab-builder-wizard.js  5-step custom lab builder wizard UI (Review and build includes the brand line and SharePoint field)
│   ├── lab-builder-theme.js   The PowerPoint theme step: the choices, their sample pictures, and the enlarged viewer
│   ├── lab-builder-drafts.js  Save and finish later, Saved drafts, Resume, and the autosave banner
│   ├── use-case-builder.js    Use Case Builder: live inputs, ranked use case cards, shortlist, Markdown/CSV export, and the hand-off to the wizard
│   ├── generated-labs.js      Generated lab manager, multi-format/per-topic export, print, and validation UI
│   ├── brand-ui.js            Brand validation, contrast, and live preview helpers shared by the UI
│   ├── lab-customize.js       Saved-lab Customize section (profile, overrides, Update from profile, Reset)
│   ├── screenshot-center*.js  Screenshot Center: pure decisions, network calls (pairing, jobs, uploads), and rendering
│   ├── lab-checklist.js       "Finish your lab" checklist and the "N of 5 ready" chip on saved-lab cards
│   ├── readiness-hub.js       Setup checklist (Configuration) and first-run banner (Build)
│   ├── step-validation.js     Step validation UI (progress and results)
│   ├── step-validation.css    Step validation styles
│   ├── theme.js               Light/dark color theme toggle and persistence
│   ├── client-id.js           A private id for this browser (localStorage), sent as X-Client-Id so drafts and limits are per browser when sign-in is off
│   └── vendor/
│       └── mermaid.min.js     Mermaid diagram renderer
├── data/                  Runtime data (feedback, branding and brand profiles, approvals, agent config, saved lab drafts)
├── Dockerfile             Production container build (pinned node 24 alpine image, port 3005, /healthz)
├── docker-compose.yml     Local container orchestration
└── .env.template          Configuration template
```
