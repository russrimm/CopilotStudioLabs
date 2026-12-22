# ⚡ Dynamic Microsoft Training and Lab Generator

*Formerly the Microsoft AI Training Generator.*

**Hands-on labs for building AI-powered agents and solutions with Microsoft Copilot Studio, Microsoft 365 Copilot declarative agents, SharePoint AI, Microsoft Foundry, the Microsoft 365 Copilot hub, and the Power Platform AI hub, plus a generator that writes a new lab for any combination.**

---

## What is this?

The Dynamic Microsoft Training and Lab Generator is a set of practical, scenario-driven labs and a lab builder that teach you how to design, build, govern, and deploy AI solutions on Microsoft products. The 40 hand-written labs teach Microsoft Copilot Studio. The lab builder writes a new lab for the **products** you choose, grounded on Microsoft Learn:

| Product | What the builder covers |
|---|---|
| Microsoft Copilot Studio | Agents on the Standard harness, the Microsoft Copilot harness, and the Customer Conversation harness. |
| Agent Builder and declarative agents for Microsoft 365 Copilot | Agent Builder in Microsoft 365 Copilot and declarative agents built with Microsoft 365 Agents Toolkit. |
| SharePoint AI features | Copilot in SharePoint, agents grounded in SharePoint content, document processing, and SharePoint Advanced Management controls. |
| Microsoft Foundry | Foundry projects and hub-based projects, model deployment, prompt agents, guardrails, and access control. |
| Microsoft 365 Copilot hub and Copilot controls | Copilot licenses, agent management, data security, and adoption reporting in the Microsoft 365 admin center. |
| Power Platform AI hub (AI Builder) | AI Builder prompts and models, using them in Power Automate and Power Apps, and their governance and credits. |

"AI hub" can mean more than one Microsoft product, so the generator lists the three that match as separate products (Microsoft Foundry hubs and projects, the Microsoft 365 Copilot hub, and the Power Platform AI hub). See [docs/lab-builder.md](docs/lab-builder.md).

The hand-written labs are grounded in real-world business scenarios and walk you step-by-step through the agent authoring experience — from natural language prompts to enterprise knowledge sources.

These labs are designed for a wide range of learners: IT professionals, business analysts, operations leads, and anyone who wants to put AI to work without needing a background in software development.

---

## 🏭 Who are these labs for?

These labs are designed for anyone working in or alongside industries where operational complexity, field-based workforces, and compliance requirements create real demand for faster, smarter information access — including:

- **Energy & Utilities** — Energy Support App operations, NERC CIP compliance, field crew support
- **Manufacturing** — plant floor IT, equipment maintenance, safety procedures
- **Healthcare** — clinical IT support, policy lookup, device troubleshooting
- **Financial Services** — compliance Q&A, internal helpdesk, onboarding assistance
- **Government & Public Sector** — citizen services, internal operations, regulatory guidance

The lab scenarios are easily adapted. Swap the industry, the data sources, and the agent's instructions — and you have a completely different agent purpose-built for your context.

---

## 🤖 You don't need to know how to code

One of the most transformative things about tools like Microsoft Copilot Studio is what they make possible for people who have never written a line of code — and what they amplify for those who have.

In the past, building a functional IT operations assistant, a compliance Q&A bot, or a field technician support agent required weeks of development work, a team of engineers, and a significant budget. Today, a well-constructed natural language prompt — a few sentences describing what you want — can generate a fully functional, enterprise-ready agent in minutes.

That agent can:
- Search internal SharePoint sites, uploaded policy documents, and public websites
- Reason over multiple knowledge sources simultaneously
- Follow structured troubleshooting flows
- Enforce security boundaries and escalation paths
- Respond in a professional, context-aware tone

The barrier to entry has fundamentally shifted. You no longer need to know *how* to build software — you need to know *what* you want it to do. That insight, that domain knowledge, that understanding of how your organization works — that's what you bring. The AI handles the rest.

This isn't just about saving developer time. It's about unlocking the ability to build for yourself, your team, and your organization — faster, cheaper, and with fewer dependencies than ever before.

---

## 🧪 Copilot Studio labs

| # | Lab | Industry | Scenario | Difficulty | Time |
|---|-----|----------|----------|------------|------|
| 01 | [Build a Custom IT Operations Agent for Contoso Energy](./labs/04-energy-ops-agent/index.md) | Energy & Utilities (Contoso Energy) | Build a knowledge-powered IT support agent for field technicians — grounded in SharePoint, internal documents, Microsoft Support, and NERC CIP compliance standards | Intermediate | 75 min |
| 02 | [Monitor Performance and Evaluate Contoso Agent Quality](./labs/07-agent-analytics-evaluations/index.md) | Energy & Utilities (Contoso) | Use analytics on the Lab 01 agent to find improvement opportunities, then build evaluation test sets (auto-generated, CSV import, test-canvas capture, manual) to systematically verify quality and catch regressions | Intermediate (200) | 45 min |
| 03 | [Orchestration with Copilot Studio for Contoso](./labs/18-account-orchestration-agent/index.md) | Energy & Utilities (Contoso) | Stand up a Contoso Customer Account Lookup connected agent, tune the planner with Instructions and Descriptions, then build a new-type Customer Operations Assistant that uses the New Orchestrator (Agentic Reasoning Loop) and a reusable Skill to chain Dataverse MCP, custom MCP servers, internal vs. customer-facing knowledge, and live weather across a single turn | Advanced (300) | 60 min |
| 04 | [**Build an Energy Operations Weather Intelligence Agent with MSN Weather**](./labs/06-energy-weather-agent/index.md) | Energy / Utilities | Build a full-stack agent integrating the MSN Weather connector for grid-operations weather awareness — covering topics, variables with Question nodes, connector tools, custom prompt tools, connected agents, agent flows, model selection, and agent evaluations. Includes a 15 min intro and 15 min Q&A wrap-up. Optional: Adaptive Card input, MCP servers, and a pointer to **Lab 05 (Advanced)** for VS Code-based agent management. | Intermediate (200) | **2 hours** (+40 min optional) |
| 05 | [Clone, Modify, and Republish Agents with VS Code](./labs/36-copilot-studio-vscode-agent-management/index.md) | Energy & Utilities | Clone a Copilot Studio agent to VS Code, modify topics, instructions, and tools using agent skill commands, republish to the cloud, and verify changes in the test chat | Advanced (300) | 45 min |
| 06 | [Build a Computer-Using Agent for Desktop Automation](./labs/28-computer-use-agents/index.md) | Energy & Utilities | Build a Computer-Using Agent that automates a utility billing portal, scale execution with Cloud PC pools, package reusable computer-use tools, and monitor governed UI automation | Advanced (300) | 2 hours |
| 07 | [Connect Agents Across Platforms with the Agent-to-Agent (A2A) Protocol](./labs/19-agent-to-agent-protocol/index.md) | Energy & Utilities | Connect Copilot Studio and Fabric specialists through A2A, then build and validate a cross-platform orchestration pattern for utility analytics and operations | Advanced (300) | 90 min |
| 08 | [Supercharge Agents with Work IQ and Microsoft 365 Intelligence](./labs/05-work-iq-m365-intelligence/index.md) | Energy & Utilities | Ground an operations briefing agent in Microsoft 365 signals, SharePoint knowledge, and curated external energy sources | Intermediate (200) | 60 min |
| 09 | [Master Prompt Engineering with Prompt Builder and Agent Flow Nodes](./labs/13-prompt-builder-agent-flows/index.md) | Energy & Utilities | Create reusable prompts, embed them in agent flows, add M365 Copilot research, and tune moderation plus performance for utility scenarios | Intermediate to Advanced (200-300) | 90 min |
| 10 | [Build Real-Time Voice Agents for Telephony and Contact Center](./labs/30-realtime-voice-agents/index.md) | Energy & Utilities | Build, tune, test, and deploy a real-time voice agent for outage and billing scenarios with hold/resume, post-call actions, and recording consent | Advanced (300) | 2 hours |
| 11 | [Build a Power Apps Code App with Dataverse](./labs/33-power-apps-code-apps/index.md) | Energy & Utilities | Build a supplier onboarding dashboard using Bring Your Own Code (BYOC) in Power Apps — clone a starter template, connect to Dataverse, and use GitHub Copilot to add business logic | Intermediate (200) | 45 min |
| 12 | [ServiceNow Integration with Copilot Studio](./labs/22-servicenow-integration/index.md) | Cross-industry | Connect ServiceNow ITSM to Copilot Studio with OAuth, SSO, and Entra ID integration for incident management and knowledge lookups | Advanced (300) | 90 min |
| 13 | [Snowflake Data Integration with Copilot Studio](./labs/23-snowflake-data-integration/index.md) | Cross-industry | Query Snowflake data warehouses from Copilot Studio using OAuth with Entra ID, with optional VNet private connectivity | Advanced (300) | 90 min |
| 14 | [On-Premises Data Gateway for Copilot Studio](./labs/24-onprem-data-gateway/index.md) | Manufacturing, Public Sector | Bridge on-premises SQL Server and legacy systems to Copilot Studio through the Power Platform On-Premises Data Gateway and Power Automate flows | Advanced (300) | 75 min |
| 15 | [Azure VNet & Private Connectivity for Power Platform](./labs/25-vnet-private-connectivity/index.md) | Financial Services, Healthcare | Configure Azure VNet subnet delegation for Power Platform to enable private, no-public-internet connectivity for Copilot Studio connectors | Advanced (300) | 90 min |
| 16 | [Custom Connectors & OAuth for Copilot Studio](./labs/21-custom-connectors-oauth/index.md) | Technology, Cross-industry | Build custom Power Platform connectors from OpenAPI specs with OAuth 2.0 and SSO, and connect them to Copilot Studio agents | Intermediate-Advanced (250) | 75 min |
| 17 | [Industry-Specific 3rd Party Integrations](./labs/26-industry-integrations/index.md) | Multi-industry | Industry roundup covering Epic FHIR (Healthcare), SAP (Financial), Shopify (Retail), IoT (Manufacturing), Salesforce Gov (Public Sector), and Jira/GitHub (Technology) integrations | Advanced (300) | 2 hrs |
| 18 | [Embed a Copilot Studio Agent in a Web Page with the Client SDK](./labs/32-embed-agent-web-sdk/index.md) | Cross-industry | Embed your published agent in a custom-branded web chat using the Copilot Studio Client SDK (`@microsoft/agents-copilotstudio-client`) with MSAL.js + Entra ID authentication — covers Entra app registration, delegated auth, conversation lifecycle, suggested actions, adaptive card fallback, and full UI branding | Intermediate–Advanced (250) | 75 min |
| 19 | [Agent Evaluations (GA)](./labs/08-agent-evaluations-ga/index.md) | Cross-industry | Use generally available evaluations to baseline quality, detect regressions, and validate prompt or flow improvements before release | Intermediate (200) | 60 min |
| 20 | [Multi-turn Conversation Tests](./labs/09-multi-turn-conversation-tests/index.md) | Cross-industry | Design and run multi-turn conversation regression scripts to validate context retention, branching behavior, and completion quality | Intermediate (200) | 60 min |
| 21 | [Question/Reaction Exports](./labs/10-question-reaction-exports/index.md) | Cross-industry | Export question and reaction analytics, identify recurring issues, and turn findings into prioritized improvement backlog items | Intermediate (200) | 45 min |
| 22 | [Prompt Assistant](./labs/03-prompt-assistant/index.md) | Cross-industry | Use Prompt Assistant to generate, refine, and compare prompt drafts with practical guardrails and measurable output quality gains | Beginner-Intermediate (100-200) | 45 min |
| 23 | [Work IQ MCP (Preview)](./labs/27-work-iq-mcp-preview/index.md) | Cross-industry | Pilot Work IQ MCP preview integration for contextual grounding, compare before/after response quality, and document preview risk controls | Advanced (300) | 75 min |
| 24 | [Agent-to-agent (GA)](./labs/20-agent-to-agent-ga/index.md) | Cross-industry | Implement generally available multi-agent delegation patterns with clear role boundaries, routing hints, and handoff validation | Advanced (300) | 75 min |
| 25 | [Computer Use — Production Readiness & Governance (Preview)](./labs/29-computer-use-ga/index.md) | Cross-industry | Build production-minded preview desktop automation patterns, improve reliability through retries and checkpoints, and define operational governance | Advanced (300) | 90 min |
| 26 | [Agent Flows: Agent Nodes](./labs/15-agent-flows-agent-nodes/index.md) | Cross-industry | Create agent flows that invoke specialist agent nodes with explicit input/output contracts and fallback paths | Intermediate-Advanced (200-300) | 75 min |
| 27 | [Agent Flows: Prompt Nodes](./labs/14-agent-flows-prompt-nodes/index.md) | Cross-industry | Build prompt-node patterns for classification and synthesis with structured outputs and validation branches | Intermediate (200) | 60 min |
| 28 | [Agent Flows: M365 Copilot Nodes](./labs/16-agent-flows-m365-copilot-nodes/index.md) | Cross-industry | Integrate M365 Copilot nodes into agent flows for research and summarization with permission-safe branching | Advanced (300) | 75 min |
| 29 | [Agent Flows: Async Responses](./labs/17-agent-flows-async-responses/index.md) | Cross-industry | Design async response patterns for long-running workflows with acknowledgment, completion, timeout, and failure handling | Advanced (300) | 75 min |
| 30 | [Usage Estimator & Copilot Credits](./labs/37-usage-estimator-copilot-credits/index.md) | Cross-industry | Estimate demand and Copilot Credits usage, identify cost drivers, and establish rollout guardrails and monitoring cadence | Intermediate (200) | 45 min |
| 31 | [Custom Analytics Metrics](./labs/11-custom-analytics-metrics/index.md) | Cross-industry | Define custom KPI metrics, map them to observable events, and operationalize threshold-based performance reviews | Intermediate-Advanced (200-300) | 45 min plus metric-processing time |
| 32 | [Agent Inventory Schema](./labs/38-agent-inventory-schema/index.md) | Cross-industry | Build an inventory schema for agent ownership, lifecycle, dependencies, risk tiers, and governance recertification | Intermediate (200) | 50 min |
| 33 | [Agent Readiness / Issue Status](./labs/39-agent-readiness-issue-status/index.md) | Cross-industry | Combine evaluation outcomes and issue-tracker status into a readiness scorecard with release gate decisions | Intermediate (200) | 60 min |
| 34 | [Entra Agent Identities (Preview)](./labs/40-entra-agent-identities-preview/index.md) | Cross-industry | Configure preview Entra identity patterns with least-privilege controls, access-boundary validation, and governance notes | Advanced (300) | 75 min |
| 35 | [Real-time Voice Agents (Preview)](./labs/31-realtime-voice-agents-preview/index.md) | Cross-industry | Prototype preview real-time voice call flows, tune turn-taking behavior, and validate fallback and pilot-readiness constraints | Advanced (300) | 75 min |
| 36 | [Copilot Studio Introductory Workshop](./labs/01-intro-workshop/index.md) | Energy & Utilities | Cover the essentials of building, configuring, and publishing Copilot Studio agents — creation approaches, MSN Weather connector tool use, model selection tradeoffs, and publishing to M365, Teams, and SharePoint | Beginner–Intermediate (100–200) | 90 min |
| 37 | [Topics, Triggers, Entities & Variables — Conversational Design Fundamentals](./labs/02-conversational-design-fundamentals/index.md) | Cross-industry | Learn the conversational building blocks — custom vs. system topics, trigger phrases and orchestrator routing, prebuilt and custom entities, and topic vs. global variables — before layering knowledge and tools | Beginner–Intermediate (100–200) | 45 min |
| 38 | [Content Moderation, Guardrails & Responsible AI](./labs/12-content-moderation-responsible-ai/index.md) | Cross-industry | Configure moderation levels, tighten grounding to approved knowledge, author explicit safety and scope boundaries, and validate refusal behavior with adversarial prompts | Intermediate (200) | 45 min |
| 39 | [Authentication & End-User Sign-In Configuration](./labs/34-authentication-end-user-signin/index.md) | Cross-industry | Compare authentication options, register or reuse an Entra ID app, configure manual Entra ID sign-in with correct scopes and redirect URLs, and validate SSO flow into connectors and tools | Advanced (300) | 60 min |
| 40 | [Data Loss Prevention (DLP) & Governance Policies](./labs/35-dlp-governance-policies/index.md) | Cross-industry | Create tenant-level DLP policies in Power Platform Admin Center, classify connectors into Business / Non-business / Blocked, scope policies to environments, and document a governance baseline | Advanced (300) | 60 min |

> **Note on lab numbering:** Folder names under `./labs/` use an internal numbering scheme (e.g. `04-`, `06-`, `34-`) that does not match the sequential `#` column in the table above. Always follow the link in the table for the correct path.

## 🧬 Build your own lab

The 40 labs above are fixed walkthroughs. The **lab builder** writes a new one for
whatever combination you actually need: choose one or more of the 6 Microsoft AI
products, an industry/vertical, the departments you are teaching, a level (100,
200, or 300), a harness (for Copilot Studio), and the capabilities to cover, and
it generates a complete step-by-step lab — with the reasoning behind each
configuration, Microsoft Learn citations, and screenshots. Nothing is added
automatically beyond the topics you choose and their required prerequisites
(pass `--core` on the CLI if you also want the Level 100 foundation modules).

At build time it queries the public
[Microsoft Learn MCP server](https://learn.microsoft.com/api/mcp) — no sign-in or
API key — and uses what comes back in two different ways:

- **Citations** are searched live, then scored for relevance so a page about a
  different Microsoft product is dropped rather than cited, and every surviving
  link is requested once to confirm it still resolves before it is embedded.
- **Walk-through steps** are read from the module's own documentation page when a
  procedure on that page matches the module confidently enough. When none does,
  the module falls back to the curated steps in this repository's feature
  catalog — and says so in the lab, in that module, with the reason.

Some features are built on someone else's specification or product — MCP, the
A2A protocol, OpenAPI, Adaptive Cards, and each enterprise system the
integration chapters connect to — which Microsoft Learn cannot return. For
those, the catalog lists the **vendor documentation** per feature, and the builder
reads it directly over HTTPS from an allowlist of hosts, treats its content as
untrusted, link-checks it, and cites it in a separate **Vendor documentation**
block so a learner can always tell Microsoft's documentation from a vendor's.

Everything else — module structure, prerequisites, concepts, and the "check your
work" tests — comes from that curated catalog
(`portal/lib/lab-builder/features.json` for Copilot Studio, and one
`portal/lib/lab-builder/catalog/<product>.json` file for every other product), not from a live page. The catalog
covers 200 capabilities across 6 products: 97 for Microsoft Copilot Studio, 20 for Agent Builder and declarative agents, 18 for SharePoint AI, 20 for Microsoft Foundry, 20 for the Microsoft 365 Copilot hub, and 25 for the Power Platform AI hub (AI Builder). The 97 Copilot Studio capabilities are in 11 categories, tagged by harness (standard, Microsoft
Copilot, or Customer Conversation); every capability is tagged by level (100 Beginner, 200 Intermediate, 300 Advanced), including enterprise integrations
(ServiceNow, Snowflake, SAP, Salesforce, Jira, Epic on FHIR, Shopify, on-premises
data gateways, and VNet private connectivity) and governance topics such as agent
inventory, release readiness, and Entra agent identities. Every entry records the
day its curated steps were last checked by hand against a named documentation
page (`lastVerified` and `verifiedAgainst`). Each module that falls back to curated
steps quotes that date, and the monthly accuracy audit flags any entry that has not
been re-verified in 180 days or whose documentation links stop resolving.

How many modules get live steps depends on what the documentation looks like on
the day you build, so it changes from build to build. The builder prints the
count when it finishes, records the source of every module's steps in
`manifest.json`, and stops to ask you before falling back rather than degrading
quietly (or accepts an explicit CLI resolution such as
`--decide steps-not-derived=proceed-catalog` or
`--decide learn-mcp-unavailable=proceed-curated` for unattended runs).

```bash
# See all 6 products, levels, harnesses, and 200 capabilities
node tools/lab-builder/build.mjs --list

# Build a lab (only requested features + required prerequisites; add --core to include Level 100 foundations)
node tools/lab-builder/build.mjs \
  --products copilot-studio \
  --industry healthcare \
  --roles customer-service \
  --features knowledge-sharepoint,authentication,content-moderation \
  --time 240
```

Or use the **🧬 Build a Lab** tab in the portal (`http://localhost:3005`) for the guided 8-step wizard (Product → Vertical → Departments → Level → Harness → Topics → Review → Generate).

### What each generated lab includes

Labs land in `generated-labs/<slug>/` and are validated against the same structural rules as the hand-written labs before the builder reports success:

- **Rich instructional structure** — Scenario-grounded overview, architecture diagram, SharePoint target site name and clickable URL links when SharePoint sources are used, numbered walkthrough steps, **Check your work** verification lists, troubleshooting callouts, and deduplicated canonical Microsoft Learn citations. The administrator's settings (connectors, DLP/ACP rules, environment toggles, Entra/cloud admin roles, each mapped to the `Step N` / `Recap N` modules that need it) are kept out of the learner guides and live in a separate **Administrator setup guide** and **Prerequisites checklist**.
- **Interactive standalone HTML (`index.html`)** — Generated alongside `index.md` with Previous/Next chapter pagination, a section jumper, a **Show all pages** toggle, light/dark theme persistence, checkable task lists saved in `localStorage` per lab, and opt-in per-lesson multiple-choice **Knowledge check: Lesson mini-quiz** cards (`includeKnowledgeCheck`) with instant grading and Microsoft Learn reference links.
- **Multi-format & per-topic exports** — Export any generated lab from the portal (pure Node.js, zero external Office or browser runtime required) as:
  - Markdown (`.md`) and standalone paged HTML (`.html`)
  - Word handout (`.docx`), printable PDF guide (`.pdf`), and 16:9 widescreen PowerPoint deck (`.pptx`)
  - Per-topic Word and PowerPoint files in `generated-labs/<slug>/topics/` (and downloadable individually via the portal), named `<Lab Name> - Step NN - <Topic Name>.docx` / `.pptx` (or `Recap N` for prerequisite recaps)
  - Packaged `.zip` bundle (`formats=all|docx|pptx|pdf|html`), downloaded as `<short lab name> - Lab package.zip`, containing `00 - Overview/`, a top-level `For the administrator/` folder (the Administrator setup guide and the Prerequisites checklist), `NN <short title>/` module folders, `sample-files/`, `shots.json`, `manifest.json`, and optional custom branding (`_branding/`). Names are short on purpose (entry paths at most 100 characters, the ZIP name at most 50) so it extracts on Windows; the README.md inside lists every file with its full title. See [ZIP layout and the Windows path budget](docs/lab-builder.md#zip-layout-and-the-windows-path-budget).
  - Administrator setup guide and Prerequisites checklist (`.docx`, `.pdf`, `.html`, `.md`), downloadable by themselves from the portal's **For the administrator** group, the API (`format=admin-guide-docx`, `prerequisites-docx`, and so on), or `npm run export-admin-guide` / `npm run export-prerequisites`
- **Per-lab screenshots & Microsoft Learn drift checks** — Every generated lab writes a `shots.json` manifest compatible with [`tools/screenshot-capture`](./tools/screenshot-capture/) for Playwright-driven UI screenshot capture against a live tenant, and its steps can be re-validated against current Microsoft Learn documentation from the portal's **Validation** tab or CLI.

Each generated lab carries a **VERIFIED** row naming the date its links were
checked, or saying plainly that they were not. Generated labs are point-in-time
artifacts: they sit outside `labs/`, are git-ignored, and are not covered by the
monthly accuracy audit, so the fix for an old one is to regenerate or re-validate it.

Optionally set `AZURE_OPENAI_*` or `GITHUB_TOKEN` to add LLM-drafted,
scenario-specific narrative on top of the grounded content. Without them the
builder composes deterministically and still produces a complete lab. By default
a language model never writes the walk-through steps. The exception is
`--synthesize-steps <features|all>`, an opt-in prototype: the model writes a
module's steps from its Learn pages, and they are kept only if every step passes a
mechanical check against those pages. Anything that fails falls back to the
default path.

📖 Full documentation: [`docs/lab-builder.md`](docs/lab-builder.md)

### Feature tour site

A static GitHub Pages site shows a screenshot and an explanation for every capability across all 6 products in the lab builder catalog (`200` capabilities and `345` configured feature-tour shots total, including all three Copilot Studio harnesses: Standard, Microsoft Copilot, and Customer Conversation). It is generated from `features.json` and `portal/lib/lab-builder/catalog/<product>.json`, so it stays in sync with the catalog. See [`docs/feature-tour.md`](docs/feature-tour.md) for how to refresh it, capture the screenshots, and publish it.

---

## ⚡ Portal Features

The repository includes a full **Dynamic Microsoft Training and Lab Generator portal** ([`portal/README.md`](./portal/README.md), default port `3005`) for building, delivering, and operating labs:

- 🧬 **Lab builder** 8-step wizard across 6 Microsoft AI products (`200` capabilities), grounded on Microsoft Learn, with exports to `.md`, standalone paged `.html`, `.docx`, `.pdf`, `.pptx`, per-topic `.docx`/`.pptx` files, and multi-format `.zip` bundles
- 👁️ **Interactive paged lab viewer** with chapter navigation, Mermaid flow diagrams, TOC, image lightbox, `localStorage` checkable task lists, opt-in multiple-choice Knowledge Check mini-quizzes, print/PDF support, and a walkthrough PDF download for every lab (built on demand by the portal; [`tools/lab-pdf`](./tools/lab-pdf/README.md) can make richer ones ahead of time)
- 🛡️ **Dynamic admin prerequisites** generating `Required By` connector, DLP/ACP, environment, and tenant role checklists tailored to the exact modules in a lab
- 🧪 **Validation** running instant structural smoke tests plus live step-level Microsoft Learn accuracy checks ([`docs/step-validation.md`](./docs/step-validation.md))
- 🤖 Embedded Copilot Studio **Agent Chat** for real-time learner support
- 🔐 **Approval workflows** for Power Platform environment provisioning
- 👍 **Inline feedback** capture and 🐛 one-click GitHub issue reporting
- ☁️ **Azure provisioning**, ⚡ **Power Platform** environment management, and `/healthz` container readiness probes
- 📥 **ZIP export**, 📧 **email delivery** (SMTP or Microsoft Graph), and 🎨 **company branding/customization**

---

## Lab 01 — Build a Custom IT Operations Agent

**Industry:** Energy & Utilities  
**Scenario:** Contoso Energy, a large multi-subsidiary energy company, needs a way to help field technicians resolve IT issues — VPN connectivity, Energy Support App login failures, remote device access, and NERC CIP compliance questions — without waiting on hold with the helpdesk.

**What you'll build:** A fully functional **Contoso IT Operations Agent** in Microsoft Copilot Studio, grounded in four real knowledge sources:

- 🌐 **Microsoft Support** — for Microsoft product and device troubleshooting
- 📋 **NERC CIP Standards** — for energy industry cybersecurity compliance questions
- 🗂️ **SharePoint** — for internal VPN guides, Energy Support App onboarding, and IT policies
- 📄 **Uploaded document** — the Contoso Energy Field Operations Remote Access Guide

**How it can be adapted:** The same lab structure applies to virtually any support or knowledge-access scenario. Replace the SharePoint site and uploaded document with content from your own organization. Update the agent's instructions to reflect your domain. Change the knowledge sources to match your compliance standards or internal systems. The result is an agent tailored entirely to your context — built in an afternoon.

➡️ [Start Lab 01](./labs/04-energy-ops-agent/index.md)

---

## 🚀 Getting started

### Prerequisites

- Access to [Microsoft Copilot Studio](https://copilotstudio.microsoft.com) (or the Microsoft 365, SharePoint, Microsoft Foundry, or Power Platform tenant matching your chosen product)
- A Power Platform environment (trial or licensed) for Copilot Studio and AI Builder labs
- A SharePoint site for Lab 01 or SharePoint-grounded labs (instructions included in each lab)
- Node.js 24+ (for the Provisioning Portal, Lab Builder CLI, and template setup script) and Python 3.10+ (for `validate_labs.py`)
- Prefer zero local setup for Node.js/MCP labs? See [Open in GitHub Codespaces](./docs/codespaces.md).
- Need Entra ID app registrations for Power Platform device-code auth, portal bearer-token auth, or Lab 18 / Lab 39? See [Entra ID App Registration Setup](./docs/app-registration-setup.md).

### Quickstart: run the portal locally

```bash
cd portal
npm install
cp .env.template .env
# Set PORTAL_AUTH_DISABLED=true in portal/.env for loopback-only local development
npm run dev
```

Open [http://localhost:3005](http://localhost:3005) to browse all 40 hand-written labs, launch the **🧬 Build a Lab** wizard, export lab packages, or run structural and Microsoft Learn step validation.

---

## ☁️ Deploy to Azure (Azure Container Apps + `azd`)

The repository ships a complete [Azure Developer CLI (`azd`)](https://learn.microsoft.com/azure/developer/azure-developer-cli/) template in [`azure.yaml`](./azure.yaml) and [`infra/`](./infra/) (`infra/main.bicep` + `infra/modules/`) to host the Provisioning Portal on **Azure Container Apps**.

### What `infra/` provisions

- **Monitoring (`infra/modules/monitoring.bicep`)** — Log Analytics Workspace (`log-<token>`) and Application Insights (`appi-<token>`), wired into the container via `APPLICATIONINSIGHTS_CONNECTION_STRING`.
- **Azure Container Registry (`infra/modules/container-registry.bicep`)** — Basic SKU ACR with `adminUserEnabled: false` (no admin passwords).
- **Managed Identity & RBAC (`infra/modules/identity.bicep`, `infra/modules/acr-pull-role.bicep`)** — A User-Assigned Managed Identity granted `AcrPull` on ACR *before* the Container App is created (avoiding circular dependencies), plus `AcrPull` granted to the Container App's System-Assigned Managed Identity (`SystemAssigned, UserAssigned`).
- **Container Apps Environment & `portal` App (`infra/modules/container-app.bicep`)** — External HTTPS ingress targeting port `3005` (`PORT=3005`, `HOST=0.0.0.0`, `0.5` vCPU / `1Gi` memory, exactly one replica because the working copy of the labs lives on local disk and is mirrored to Azure Blob) backed by [`portal/Dockerfile`](./portal/Dockerfile) (pinned `node:24.22.3-alpine3.24` image, non-root `node` user) with startup, liveness and readiness probes on the unauthenticated `GET /healthz`.
- **Storage (`infra/modules/storage.bicep`)** — Private Blob container `portalstate` that holds the durable copy of the generated labs and pictures, with blob soft delete and container soft delete (14 days) and blob versioning, so a deleted or overwritten lab can be restored. Optional budget alert, log retention and audit logs are in `infra/modules/budget.bicep`, `monitoring.bicep` and `diagnostics.bicep`. How to restore, back up, and verify all of it: [`docs/data-protection-and-recovery.md`](./docs/data-protection-and-recovery.md). To report a security problem, see [`SECURITY.md`](./SECURITY.md).

### Two-step deployment workflow

Run from the repository root with [Azure Developer CLI](https://learn.microsoft.com/azure/developer/azure-developer-cli/install-azd) installed:

```bash
azd auth login
azd env new <environment-name>

# Step 1: Provision Azure infrastructure (uses a lightweight bootstrap image first)
azd provision

# Step 2: Build portal/Dockerfile remotely in ACR and deploy the Container App revision
azd deploy
```

`azd provision` outputs `SERVICE_PORTAL_URI` (your live `https://<app>.<region>.azurecontainerapps.io` endpoint).

**Sign-in is off by default, and the portal is then open to anyone who has its address.** Three settings control this. Each is an `azd env` value that the Bicep parameter file (`infra/main.parameters.json`) passes through; none of them has any effect until you run `azd provision` again.

| `azd env set` name | Bicep parameter | Default | What it does |
|---|---|---|---|
| `AZURE_PORTAL_AUTH_DISABLED` | `portalAuthDisabled` | `true` | `true` leaves the portal open (`PORTAL_AUTH_DISABLED=true`). `false` turns sign-in on; without `AZURE_ENTRA_CLIENT_ID` (below) nothing in front of the portal can sign anyone in, so every API call answers 401. |
| `AZURE_PORTAL_ALLOW_OPEN` | `portalAllowOpen` | `true` | **Demo only.** `true` lets the portal start with sign-in off on the public address (`PORTAL_ALLOW_OPEN=true`). Set it to `false` once sign-in is on: the portal then refuses to start open, so an open deployment cannot happen by accident. |
| `AZURE_ENTRA_CLIENT_ID` | `entraClientId` | empty | When set, the template adds Container Apps built-in Microsoft Entra sign-in in front of the portal, turns the two settings above off for you, and makes the portal trust the identity the platform adds. Empty creates no sign-in configuration. Optional companions: `AZURE_ENTRA_CLIENT_SECRET`, `AZURE_ENTRA_TENANT_ID`, `AZURE_PORTAL_ALLOWED_USERS`, `AZURE_PORTAL_ALLOWED_GROUPS`. |
| `AZURE_PORTAL_ADMIN_USERS`, `AZURE_PORTAL_ADMIN_GROUPS` | `portalAdminUsers`, `portalAdminGroups` | empty | Who is a portal administrator (besides the `Portal.Admin` app role). Administrators alone can use the Azure, Key Vault and Power Platform areas; everyone else gets 403. |
| `AZURE_ENABLE_AZURE_DEPLOY`, `AZURE_ENABLE_GRAPH_EMAIL` | `enableAzureDeploy`, `enableGraphEmail` | `false` | Switch on Azure provisioning and Key Vault, and sending labs by email. Off: those routes answer 404. |

Follow [`docs/portal-sign-in-runbook.md`](./docs/portal-sign-in-runbook.md) to create the app registration, set these values, deploy, verify, and roll back. Run `azd down` when you want to tear down the resource group.

**AI writing is off in this deployment.** `infra/main.bicep` sets `AI_GENERATION=off` (`aiGeneration`), so the optional **Write with AI** control on the Review and build step never appears and no one can spend anyone's Copilot allowance. The GitHub Copilot SDK ships in the image as an optional dependency and is only loaded when AI is asked for. To turn on a mode, see [Deploying](./docs/ai-writing.md#deploying): the app then gets 1 vCPU and 2Gi, because the SDK runtime is about 200 MB.

---

### How to use these labs

Lab numbers below are the `#` column in the table above, not folder numbers.

- **For a shorter introduction**, begin with [Lab 36 — Copilot Studio Introductory Workshop](./labs/01-intro-workshop/index.md), then complete [Lab 37 — Conversational Design Fundamentals](./labs/02-conversational-design-fundamentals/index.md) before moving into specialized topics.
- **For an end-to-end agent build**, use [Lab 01 — Build a Custom IT Operations Agent](./labs/04-energy-ops-agent/index.md), followed by [Lab 04 — Energy Operations Weather Intelligence Agent](./labs/06-energy-weather-agent/index.md) for a deeper multi-tool scenario.
- **For source-controlled agent management**, use [Lab 05 — Clone, Modify, and Republish Agents with VS Code](./labs/36-copilot-studio-vscode-agent-management/index.md) after an agent already exists in an approved development environment.
- **For pro-code web integration**, use [Lab 18 — Embed an Agent with the Client SDK](./labs/32-embed-agent-web-sdk/index.md) or [Lab 11 — Power Apps Code App](./labs/33-power-apps-code-apps/index.md).
- Use the **portal** to preview labs, apply branding, validate content, export ZIP bundles, email packages, manage approval workflows, provision environments, and connect an embedded Copilot Studio support agent for learners and provisioners.

---

## ✍️ Authoring a lab

Every lab's `index.md` follows one format, whether a person wrote it under `labs/` or the lab builder wrote it under `generated-labs/`:

- **Exactly one H1: the lab title.** Every section starts at H2, including use-case banners such as `## 🧪 Use Case #1 — Topics`, with their steps at H3 and below. A `# comment` inside a fenced code sample is code, not a heading, and does not count.
- Heading levels never skip: an H2 is followed by an H3, not an H4.
- A `| Field | Details |` metadata table with **DIFFICULTY**, **TIME**, **PRODUCTS**, **TAGS**, and **INDUSTRIES** rows, followed by overview, objectives, prerequisites, step, validation, and completion sections.

Two validators enforce the format, and CI runs both over both kinds of lab:

| Validator | Hand-written labs (`labs/`) | Generated labs |
|---|---|---|
| `validate_labs.py` | `python validate_labs.py` on every push and PR | `python validate_labs.py --lab-dir <path>` on an offline build in CI |
| `portal/lib/validator.js` | `npm test` in `portal/` on every push and PR | every build, before the builder reports success |

[`scripts/lab-validation-rules.json`](./scripts/lab-validation-rules.json) lists every rule, which validator owns it, and why any rule lives in only one of them. Each validator's tests fail when its rules and that manifest disagree, so a new rule has to be recorded there before CI passes.

### Testing and validation commands

Run these checks before opening a pull request:

```bash
# 1. Validate all 40 hand-written labs (or pass --lab-dir <path> for a generated lab)
python validate_labs.py

# 2. Run the Provisioning Portal & Lab Builder test suite (offline link-check mode)
cd portal
LAB_BUILDER_LINK_CHECK=off npm test
cd ..

# 3. Validate all 345 feature-tour shot definitions across the 6 products & run site tests
npm run feature-tour:check
npm run feature-tour:test

# 4. Optional: verify lab screenshot manifests, Entra app-reg setup, or live Learn links
cd tools/screenshot-capture && npm run verify && cd ../..
npm run verify:appreg
node tools/lab-accuracy/check-accuracy.mjs --strict
node tools/lab-accuracy/check-catalog.mjs
```

> **Windows PowerShell tip:** Set environment variables inline before running portal tests: `$env:LAB_BUILDER_LINK_CHECK='off'; npm test`.

---

## 🎨 Deploy as a customizable template

This repository is designed as a **GitHub Template** — you can create your own copy and customize it for any organization, industry, or scenario.

> **Curated lab set:** The default `template.config.json` ships **17 curated labs** in `labs.include` that map to common Copilot Studio scenarios. All **40 labs** stay available in the `./labs/` folder — to enable additional labs in your generated template, add their folder names (for example `01-intro-workshop`, `12-content-moderation-responsible-ai`, `35-dlp-governance-policies`) to the `labs.include` array before running `npm run setup`. Labs not listed in `labs.include` are removed from the generated instance.

### Quick start

1. Click **"Use this template"** on GitHub (or fork the repo)
2. Edit `template.config.json` to match your organization:

```json
{
  "industryPreset": "manufacturing",
  "organization": {
    "name": "Contoso",
    "fullName": "Contoso Energy Corp",
    "parent": "Contoso Holdings",
    "industry": "Manufacturing"
  },
  "scenario": {
    "agentName": "Plant Floor Support Agent",
    "endUsers": "plant operators"
  },
  "labs": {
    "include": [
      "04-energy-ops-agent",
      "06-energy-weather-agent"
    ]
  }
}
```

> **`industryPreset`** is the easiest way to re-theme every lab. Pick one of `energy`, `manufacturing`, `healthcare`, `financial`, `government`, `retail`, `logistics`, `legal`, `education`, `realestate`, `travel`, `automotive`, `media`, `agriculture`, `publicsafety`, `sports`, `research`, or `insurance` and `setup.js` rewrites energy-specific scenario language (e.g. "Energy Operations", "grid operations", "outage management", "field technicians", "NERC CIP") to the chosen industry's equivalents across **all** labs. Anything you set explicitly under `organization`/`scenario`/`knowledgeSources` overrides the preset. The presets live in [`industry-presets.json`](./industry-presets.json) — add or tune term mappings there.

3. Preview the exact lab set and confirm the repository is healthy:

```bash
npm run setup -- --dry-run  # preview changes without modifying files
python validate_labs.py      # verify lab structure, links, and authoring quality
```

Review the dry-run's excluded-lab list before continuing. The real setup
intentionally deletes every lab folder that is not listed in `labs.include`.

4. Run the setup on a clean branch, then review the diff:

```bash
npm run setup
git diff --stat
```

Commit or stash unrelated work first. Re-running setup is safe for text
replacement, but deleted labs can only be restored from source control.

### What gets customized

| Area | What changes |
|------|-------------|
| **Industry preset** | `industryPreset` rewrites energy-specific scenario language (Energy Operations, grid operations, outages, field crews, compliance, etc.) to the selected industry across every lab |
| **Organization** | Company name, parent company, and subsidiary references across all lab content |
| **Industry** | Industry labels in metadata tables and scenario descriptions |
| **Branding** | Tagline and color references |
| **Scenario** | Agent name, end-user role, and compliance standard references |
| **Lab selection** | Labs not listed in `labs.include` are removed from the filesystem and README |

### Configuration reference

See [`template.config.json`](./template.config.json) for the full schema. Key sections:

- **`industryPreset`** — one of `energy`, `manufacturing`, `healthcare`, `financial`, `government`, `retail`, `logistics`, `legal`, `education`, `realestate`, `travel`, `automotive`, `media`, `agriculture`, `publicsafety`, `sports`, `research`, `insurance` (see [`industry-presets.json`](./industry-presets.json))
- **`organization`** — name, fullName, parent, industry, subsidiaries
- **`branding`** — logoPath, primaryColor, tagline
- **`scenario`** — domain, agentName, endUsers, useCases
- **`knowledgeSources`** — sharePointUrl, publicWebsites, complianceStandard, uploadedDocuments
- **`labs.include`** — array of lab folder names to keep (others are removed)
- **`deployment`** — repoName, repoDescription, powerPlatformEnvironment

---

## 📝 Automated documentation changelog

Every pull request automatically generates a **Documentation Change Summary** comment that includes:

- 📄 **Documentation files** modified (`.md` files)
- 🖼️ **Screenshots / images** modified — with a reviewer warning to verify they match the current UI
- 🧪 **Lab content** affected — grouped by lab folder
- ⚙️ **Template / infrastructure** changes
- ✅ **Reviewer checklist** — auto-generated with screenshot verification if images changed

This is powered by the [`doc-changelog.yml`](./.github/workflows/doc-changelog.yml) workflow and runs on every PR.

### Screenshot management

Screenshots are managed via the [screenshot capture tool](./tools/screenshot-capture/):

```bash
cd tools/screenshot-capture
npm install
npm run capture    # interactive — walks through each shot
npm run list       # list all configured shots
npm run verify     # check image references, shots.json, and orphaned assets
```

The tool uses Playwright to capture screenshots from the live Copilot Studio UI. Shot definitions live in `shots.json` and map to specific lab steps; captures are written to `labs/<lab>/assets/`. When lab content changes, update the relevant shots, re-run the capture tool, and run `npm run verify` — the changelog workflow will flag screenshot changes in the PR for reviewer verification.

Labs 01 and 06 (folder numbers) also keep a `screenshots/` folder of light and dark captures used by their DOCX and PDF guides. Those folders are linked from each lab's **Lab Materials** section and are not checked by `verify`.

### Monthly accuracy audit

On the 1st of each month, the [`monthly-lab-accuracy.yml`](./.github/workflows/monthly-lab-accuracy.yml) workflow checks every link the labs cite, audits screenshots, and smoke-tests start URLs. It then opens, updates, or closes a single tracking issue with the results. Pull requests run the same link check (`check-accuracy.mjs --strict`) as part of `validate`; the drift check below runs only in the monthly workflow, never on a push.

Links are counted in two groups: Microsoft Learn (first-party) and everything else (third-party), such as vendor documentation, GitHub samples, and standards bodies. A broken Microsoft Learn link fails the pull request check. A broken third-party link is shown as a warning on the pull request, so a vendor's outage can't block unrelated work, and it makes the monthly issue ask for a maintainer. A site that answers the checker with HTTP 401, 403, or 429 is listed as unverifiable rather than broken. Hosts that a check can't say anything useful about, such as sign-in portals, API endpoints, and placeholders, are skipped. Each one is listed with its reason in [`tools/lab-accuracy/link-policy.json`](./tools/lab-accuracy/link-policy.json). Links inside code blocks are values to type, so they are never checked.

The audit also flags *drift*: a lab whose cited Learn pages no longer appear when Learn is searched for the lab's topic. Search results vary from call to call, so a lab only counts as drifting if its cited pages are missing from three searches in a row. Some drift is a ranking false positive: the cited pages still resolve and are the right ones. Those labs are listed in [`tools/lab-accuracy/drift-baseline.json`](./tools/lab-accuracy/drift-baseline.json), each with a reason. Only drift outside that list needs a maintainer. Fix the lab's content before adding it to the baseline. Once the baseline's `verifiedAt` date is more than 90 days old, the audit asks for a re-triage, so acknowledged drift can't be ignored forever.

The same run checks the lab builder's feature catalog (`check-catalog.mjs`). It requests every feature's Microsoft Learn and vendor links, the vendor ones under the same third-party rules, and it flags any feature whose `lastVerified` date is more than 180 days old. Results go in the **🧭 Lab-builder catalog** section of the issue; see [Extending the catalog](./docs/lab-builder.md#extending-the-catalog).

---

## 📚 Resources

🔗 [Microsoft Copilot Studio documentation](https://learn.microsoft.com/microsoft-copilot-studio/)  
🔗 [Quickstart: Create and deploy an agent](https://learn.microsoft.com/microsoft-copilot-studio/fundamentals-get-started)  
🔗 [Add knowledge to your agent](https://learn.microsoft.com/microsoft-copilot-studio/knowledge-add-existing-copilot)  
📺 [AI in Action: Copilot Studio series](https://aka.ms/ai-in-action/copilot-studio/ep1)

---

*Built for the Microsoft Agent Academy — empowering every practitioner to build with AI.*
