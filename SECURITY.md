# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue or pull request.

1. Open the repository's **Security** tab on GitHub: <https://github.com/russrimm/CopilotStudioLabs/security>.
2. Select **Report a vulnerability** (GitHub private vulnerability reporting) and describe the problem.

Helpful details:

- What you found and where (file, route, or Azure resource template).
- Steps to reproduce, or a short proof of concept that does not touch anyone else's data.
- What an attacker could do with it, and any fix you suggest.

Do not include real secrets, tenant or subscription identifiers, or other people's personal data in the report. Use placeholders.

This is a small, volunteer-maintained project. Reports are read as soon as practical and answered on a best-effort basis; there is no guaranteed response time. You will be told when a fix is released, and credited if you want to be.

## Supported versions

| Version | Supported |
| --- | --- |
| `main` branch (latest commit) | Yes |
| Anything older, forks, or your own modified deployments | No |

Fixes land on `main`. If you run the portal in Azure, redeploy from the latest `main` to receive them.

## Scope

In scope: the portal (`portal/`), the Local Capture Companion (`tools/screenshot-capture/`), the Azure templates (`infra/`, `portal/infra/`), the Dockerfile, and the GitHub workflows.

Out of scope: vulnerabilities in Microsoft products and services themselves (report those to the [Microsoft Security Response Center](https://msrc.microsoft.com/)), and findings that need an attacker to already control your Azure subscription, your Microsoft Entra tenant, or the computer that runs the companion.

## Related documents

- [Data protection and recovery](docs/data-protection-and-recovery.md): how lab data is protected in Azure and how to restore it.
