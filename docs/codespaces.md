# Open the Dynamic Microsoft Training and Lab Generator in GitHub Codespaces

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/russrimm/CopilotStudioLabs?quickstart=1)

Use Codespaces when you want to run the Node.js-based lab tooling without installing Node.js, GitHub CLI, `jq`, or VS Code extensions locally.

## What the Codespace includes

- Node.js 24 LTS
- GitHub CLI (`gh`), `jq`, Python 3, zip/unzip, and common Linux utilities
- VS Code extensions for GitHub Copilot, Copilot Chat, Power Platform Tools, Markdown, and Node.js
- Forwarded ports for common lab servers:
  - `3005` — provisioning portal
  - `3000` — Lab 06 sample MCP server
  - `3001` — alternate/secondary Node service
  - `5173` — Lab 32 Vite web SDK sample
  - `8080` — alternate web service
- Post-create dependency install for the root template, portal, PDF tool, and screenshot tool

## Start a Codespace

1. Select the badge above, or open the repository on GitHub and choose **Code > Codespaces > Create codespace on main**.
2. Wait for the post-create install tasks to finish.
3. Open any of the 40 curated lab Markdown files from the `labs/` folder, start the Provisioning Portal on port `3005` (`cd portal && cp .env.template .env`, set `PORTAL_AUTH_DISABLED=true` for loopback/Codespaces preview, then `npm run dev`), or run the 6-product, 200-capability Lab Builder CLI (`node tools/lab-builder/build.mjs --list`; see [`docs/lab-builder.md`](./lab-builder.md)). The portal listens on `127.0.0.1` and, there, answers only `localhost`, `127.0.0.1` and `[::1]` in the `Host` header. A Codespaces forwarded port uses a different name, so add it with `PORTAL_ALLOWED_HOSTS=<name>.app.github.dev` (a comma-separated list of names; no scheme, no port) before opening the forwarded address.

If you use this repo as a template or fork, update the badge URL to your repository:

```markdown
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/OWNER/REPO?quickstart=1)
```

## Lab notes

- **Lab 18** uses Copilot Studio-hosted Dataverse and sample MCP connectors. Codespaces supplies the Node/VS Code environment, but the lab still requires the Power Platform tenant features and connector availability described in the lab.
- **Lab 06 optional MCP section** can be built directly in Codespaces. Run the sample MCP server on port `3000`, then make the forwarded port public before using the HTTPS URL plus `/mcp` in Copilot Studio.
- **Lab 36** benefits from the Power Platform VS Code extension in the container. Cloud authentication and publishing still happen against your Copilot Studio environment.
- **Lab 19** is primarily an A2A/Copilot Studio + Fabric walkthrough. No local A2A service is provisioned by the Codespace.
- **Lab 32** has a Vite sample under `labs/32-embed-agent-web-sdk/sample` and uses forwarded port `5173`. Install the locked dependencies in that directory before starting the sample.

## Follow-up items

- Codespaces does not provision a Power Platform environment, Copilot Studio license, Dataverse MCP feature, Fabric agent, or public MCP authentication policy.
- Copilot Studio can only call an MCP server through a reachable URL. For short labs, use the public Codespaces forwarded URL for port `3000`; for production or shared classrooms, deploy the MCP server to Azure Container Apps or App Service.
