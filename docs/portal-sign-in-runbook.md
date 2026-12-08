# Portal sign-in runbook

How to make the deployed portal (Azure Container Apps) require a Microsoft Entra sign-in, without locking yourself out and without changing how you run the portal on your own computer.

Nothing in this runbook has been run for you. Every command below is for you to run, in this order. The repository changes are safe to deploy first: with the default settings the portal behaves exactly as it does today (open to anyone who has its address) and the Entra sign-in configuration is not created.

## What you get

- Container Apps built-in authentication ("Easy Auth") in front of the portal, using one Microsoft Entra app registration in **your tenant only**. A browser without a session is sent to the Microsoft sign-in page. Every call under `/api` needs a session.
- Two things stay reachable without a session, on purpose: `/healthz` (the platform's readiness check) and `/api/capture/companion/*` (the Local Capture Companion runs on a person's own computer and signs in with its own device token, which the portal checks).
- The portal trusts the identity the platform adds to each request (`X-MS-CLIENT-PRINCIPAL*`) only when it is told it sits behind that feature (`PORTAL_AUTH_MODE=container-apps`, set for you by the template). In every other mode those headers are ignored, because anyone could send them.
- The browser page needs no sign-in code: it uses the platform's session cookie. When a session ends, the page shows one sentence and a **Sign in** link. The header shows who is signed in, with **Sign out**.
- Your own computer: `HOST=127.0.0.1 PORTAL_AUTH_DISABLED=true AI_GENERATION=local-user node server.js` works exactly as before. No new variable.

## What you need

| You need | Why |
|---|---|
| `azd`, the Azure CLI (`az`), signed in to the tenant that hosts the portal | the commands below |
| A role that can create app registrations (for example Application Administrator) | step 1 |
| Rights to assign users to an enterprise application | step 2 |
| About 20 minutes | |

Replace the placeholders in `<angle brackets>`. Do not paste real tenant, subscription or user values into the repository.

## Step 0: deploy this version first, still open

The portal code must be running before the platform starts sending it identity headers. Deploy this version with the defaults, and check that nothing changed.

```powershell
azd up
azd env get-value SERVICE_PORTAL_URI
```

Open the address. The portal works as before. The startup log (Log Analytics, or `az containerapp logs show`) now says `OPEN MODE`, because `PORTAL_ALLOW_OPEN=true` is set explicitly (the `portalAllowOpen` parameter, default `true`, demo only).

## Step 1: create the app registration (single tenant)

```powershell
$redirect = azd env get-value PORTAL_SIGN_IN_REDIRECT_URI    # https://<fqdn>/.auth/login/aad/callback
$app = az ad app create `
  --display-name "Training Lab Portal" `
  --sign-in-audience AzureADMyOrg `
  --web-redirect-uris $redirect `
  --enable-id-token-issuance true | ConvertFrom-Json
$clientId = $app.appId
az ad sp create --id $clientId | Out-Null
```

- `AzureADMyOrg` makes it single tenant: only people in your directory can sign in.
- The redirect URI must be exactly `https://<fqdn>/.auth/login/aad/callback`.
- ID tokens must be enabled; Container Apps authentication needs them.

### The secret

A client secret is the recommended setup. It is stored as a Container Apps secret and referenced by name; it is never written to a file in this repository.

```powershell
azd env set AZURE_ENTRA_CLIENT_SECRET (az ad app credential reset --id $clientId --display-name "portal-sign-in" --years 1 --query password -o tsv)
```

- The value goes straight into `azd`'s environment (`.azure/<environment>/.env` on this computer, which Git ignores). It is not printed.
- It expires in a year. Put the renewal in your calendar: run the same command again, then `azd provision`.
- **No federated credential.** A managed identity (federated credential) would avoid the secret, but the Container Apps authentication documentation does not describe that option the way the App Service documentation does, so this template does not use it. If you leave `AZURE_ENTRA_CLIENT_SECRET` unset, sign-in still works, using the ID-token (implicit) flow that Microsoft documents but recommends avoiding. Prefer the secret.

## Step 2: decide who may sign in

By default every person in your tenant could sign in. Require assignment, so only people you add can:

```powershell
az ad sp update --id $clientId --set appRoleAssignmentRequired=true
```

Then add people or groups: Microsoft Entra admin center > Enterprise applications > **Training Lab Portal** > Users and groups > Add user/group. Add yourself first.

Optional extra limits in the portal itself (comma-separated), which apply on top of the assignment:

```powershell
azd env set AZURE_PORTAL_ALLOWED_USERS "<ada@contoso.com>,<grace@contoso.com>"
azd env set AZURE_PORTAL_ALLOWED_GROUPS "<group-object-id>"
```

A person who belongs to more than 200 groups has no group list in their token, so a group limit cannot be checked for them and they are told so. Prefer assignment on the enterprise application.

### Administrators

Some areas of the portal spend the portal's own Azure, Key Vault, Power Platform or mail credentials: Azure resources (prerequisites, provisioning and Key Vault), Power Platform (environments, approval settings and decisions), the assistant's connection settings, and the full configuration view (deployment configuration, Key Vault, Azure / Entra ID, email and deployment target settings). Only a **portal administrator** may use them; everyone else gets `403 This needs a portal administrator.`, and the page does not offer them. Lab setup (choosing chapters and exporting them), the labs, the Lab Builder, brand profiles, the screenshot tools and the assistant chat stay open to everyone signed in. Name administrators in one of three ways (any of them is enough):

1. **The `Portal.Admin` app role (recommended).** Add the role to the app registration, then assign it to yourself.

   Create `roles.json` (replace the id with a new GUID from `[guid]::NewGuid()`):

   ```json
   [
     {
       "allowedMemberTypes": [ "User" ],
       "description": "Can use the administrator areas of the portal.",
       "displayName": "Portal administrator",
       "id": "<new-guid>",
       "isEnabled": true,
       "value": "Portal.Admin"
     }
   ]
   ```

   ```powershell
   az ad app update --id $clientId --app-roles "@roles.json"
   ```

   Then in the Entra admin center, Enterprise applications > **Training Lab Portal** > Users and groups > Add user/group, pick yourself and the **Portal administrator** role. The role is checked exactly (`Portal.Admin`).
2. **By name.** `azd env set AZURE_PORTAL_ADMIN_USERS "<you@contoso.com>"` (comma-separated user principal names).
3. **By group.** `azd env set AZURE_PORTAL_ADMIN_GROUPS "<group-object-id>"` (comma-separated; the 200-group limit above applies).

Two switches also have to be on before the Azure and email routes exist at all, because they let the portal act with its own credentials. Both are **off** when the portal is deployed, and the routes answer `404` with one sentence:

```powershell
azd env set AZURE_ENABLE_AZURE_DEPLOY true   # Azure provisioning and Key Vault (administrators only)
azd env set AZURE_ENABLE_GRAPH_EMAIL true    # send labs by email (any signed-in person, to themselves or an allow-listed address)
```

Note that the Container Apps image has no Azure CLI, so Azure provisioning from the deployed portal does not work even when switched on; it is meant for a portal on your own computer.

Without sign-in nobody is an administrator on a deployed portal, so these areas are closed to everyone until sign-in is on.

## Step 3: tell azd

```powershell
azd env set AZURE_ENTRA_CLIENT_ID $clientId
azd env set AZURE_PORTAL_AUTH_DISABLED false
azd env set AZURE_PORTAL_ALLOW_OPEN false
# Only when the app registration is in a different directory than the deployment:
# azd env set AZURE_ENTRA_TENANT_ID <tenant-id>
```

With `AZURE_ENTRA_CLIENT_ID` set, the template turns `PORTAL_AUTH_DISABLED` off and `PORTAL_ALLOW_OPEN` off by itself, even if you forget the two lines above. They are there so the intent is visible in your `azd` environment.

## Step 4: preview, then provision

```powershell
azd provision --preview
azd provision
```

The preview is read-only. Look for a new `Microsoft.App/containerApps/authConfigs` resource named `current`, and changed settings on the container app (`PORTAL_AUTH_MODE`, `PORTAL_AUTH_DISABLED`, `PORTAL_ALLOW_OPEN`). The image does not change, so `azd deploy` is not needed.

## Step 5: verify (read-only commands)

One command runs the checks below and a few more (security headers, compression, storage, errors that must not leak a path), anonymously and read-only: `node scripts/smoke-portal.mjs $fqdn --sign-in require --wait 120`. See [`smoke-test.md`](smoke-test.md). The individual commands follow, for when you want to see one answer yourself.

```powershell
$fqdn = azd env get-value SERVICE_PORTAL_URI

# Open, on purpose: the readiness check.
curl.exe -s -o NUL -w "healthz            %{http_code}`n" "$fqdn/healthz"                                         # 200

# Needs a session: the page redirects to the Microsoft sign-in page, the API is refused.
curl.exe -s -o NUL -w "page               %{http_code} -> %{redirect_url}`n" "$fqdn/"                            # 302 -> login.microsoftonline.com/...
curl.exe -s -o NUL -w "api                %{http_code}`n" "$fqdn/api/scenarios"                                   # 302 or 401, never 200

# The companion's routes are not blocked by the platform: the portal answers, and asks for a device token.
curl.exe -s -X POST -w "`ncompanion          %{http_code}`n" "$fqdn/api/capture/companion/heartbeat"              # 401 {"error":"A capture token is required.","code":"token-missing"}
curl.exe -s -X POST -w "`ncompanion (nested) %{http_code}`n" "$fqdn/api/capture/companion/jobs/job_abc123/progress"  # the same 401 from the portal
```

The last two answers must come from the portal (the JSON with `token-missing`). If they are a redirect or an empty 401, the platform is blocking them: see "If the companion cannot pair" below.

With a session:

1. Open `$fqdn` in a browser and sign in. The page loads, and the header shows your name and **Sign out**.
2. To check from a script, copy the `AppServiceAuthSession` cookie (browser developer tools > Application > Cookies) and run `curl.exe -s -H "Cookie: AppServiceAuthSession=<value>" "$fqdn/api/me"`. It answers `{"signedIn":true,"name":"<you>",...}`. Treat the cookie like a password; do not paste it anywhere.
3. In the portal, open the Screenshot Center, connect a computer, and run the command it shows. The computer must show as connected: that proves the companion still pairs.

Read-only checks of what was deployed:

```powershell
az containerapp auth show --name <container-app-name> --resource-group <resource-group>
az containerapp show --name <container-app-name> --resource-group <resource-group> --query "properties.template.containers[0].env[?name=='PORTAL_AUTH_MODE' || name=='PORTAL_AUTH_DISABLED' || name=='PORTAL_ALLOW_OPEN']"
```

`auth show` should list the Microsoft provider, your client id, your tenant in the issuer, `RedirectToLoginPage`, and the excluded paths `/healthz` and `/api/capture/companion/*`.

### If the companion cannot pair

The excluded path `/api/capture/companion/*` ends in a wildcard. Container Apps documents the excluded-paths setting but not exactly how a wildcard matches nested paths, and this could not be checked without Azure. If only the first (`heartbeat`) check passes and the nested one is blocked, list the paths one by one instead: re-run `azd provision` after adding them to `entraExcludedPaths` in `infra/modules/container-app.bicep` (`/api/capture/companion/pair`, `/heartbeat`, `/next`, `/recipes`, and the three `jobs/<id>/...` forms need a wildcard in the id part, so report the behavior you see before changing the template).

## Roll back

Go back in this order. The order matters: the portal must stop trusting the identity headers **before** the platform stops adding them, or for a moment anyone could send them.

```powershell
azd env set AZURE_ENTRA_CLIENT_ID ""
azd env set AZURE_PORTAL_AUTH_DISABLED true
azd env set AZURE_PORTAL_ALLOW_OPEN true
azd provision
```

Then turn the platform's sign-in off. A Bicep deployment adds and changes resources but does not delete the one it no longer lists, so the `authConfigs` resource stays until you disable it:

```powershell
az containerapp auth update --name <container-app-name> --resource-group <resource-group> --enabled false
```

(Run `az containerapp auth update --help` to confirm the option name on your CLI version, or use the Azure portal: the container app > Security > Authentication.) The portal is open again, as it was before step 3. Delete the app registration only if you will not turn sign-in on again.

## What stays open if you skip this

If you never set `AZURE_ENTRA_CLIENT_ID`, the deployment keeps today's behavior, plus the explicit `PORTAL_ALLOW_OPEN=true` flag and the hardened headers:

- **Anyone who has the portal address can read, change and delete every lab and picture, change shared brand settings, and pair a computer to capture pictures.** There is no sign-in and no per-person ownership.
- The administrator areas (Azure resources, Key Vault, Power Platform, approval settings and decisions, the assistant's connection settings, the full configuration view) answer 403 to everyone, because an open portal on a reachable address has no administrator. Azure provisioning, Key Vault and email are also off unless `AZURE_ENABLE_AZURE_DEPLOY` / `AZURE_ENABLE_GRAPH_EMAIL` is set to `true`.
- AI writing stays off in the template (`aiGeneration` is `off`).
- The startup log says `OPEN MODE` and what it means. Do not leave a deployment like this running for longer than a demo.

Setting `AZURE_PORTAL_ALLOW_OPEN false` while sign-in is still off makes the portal refuse to start (it logs why), which is the safe way to make sure an open deployment cannot happen by accident.

## What this does not cover

- **Per-person ownership.** Everyone you let in sees and can change the same shared library, brand profiles and settings. Nothing here separates one trainer's labs from another's.
- **Approval workflow.** The default method still approves on submit, and the webhook method can post to any address. Both need their own change.
- **A strict Content Security Policy.** The page has dozens of inline event handlers, so adding a `script-src` now would break it. The portal keeps `object-src 'none'`, `base-uri 'self'` and `frame-ancestors 'none'`. Move the handlers to `addEventListener` first, then add `script-src 'self'`.
- **Chat panel script.** The assistant loads the Web Chat script from a public address without an integrity check.
- **Not run against Azure.** The Bicep compiles locally, and the server is tested with fake identity headers. Nothing has been deployed or tested against a real Entra tenant, a real ingress, or a real browser session.
