# Data protection and recovery

How the generated labs and pictures are protected in Azure, how to bring back something that was deleted or overwritten, what the single-replica design means for recovery, and the read-only commands that check all of it.

Everything here is for the Azure Container Apps deployment in [`infra/`](../infra/) (deployed with `azd`). Replace every `<placeholder>` with your own value. Nothing in this page needs a secret, and none of the commands below change anything unless they say so.

- [What is protected now](#what-is-protected-now)
- [Where the data lives](#where-the-data-lives)
- [What soft delete and versioning give you, and what they do not](#what-soft-delete-and-versioning-give-you-and-what-they-do-not)
- [Restore a deleted lab or an earlier version](#restore-a-deleted-lab-or-an-earlier-version)
- [Recovery time and recovery point: an honest statement](#recovery-time-and-recovery-point-an-honest-statement)
- [Export a backup copy](#export-a-backup-copy)
- [Health probes and the single replica](#health-probes-and-the-single-replica)
- [The storage network perimeter: Learning now, Enforced later](#the-storage-network-perimeter-learning-now-enforced-later)
- [Budget alert, log retention and diagnostics](#budget-alert-log-retention-and-diagnostics)
- [Key Vault purge protection and the lab provisioning template](#key-vault-purge-protection-and-the-lab-provisioning-template)
- [Container registry and the base image](#container-registry-and-the-base-image)
- [Before you deploy: what-if and a baseline](#before-you-deploy-what-if-and-a-baseline)
- [Read-only verification checklist](#read-only-verification-checklist)
- [Cost notes](#cost-notes)
- [What could not be checked offline](#what-could-not-be-checked-offline)

## What is protected now

| Protection | Setting (file) | Default | What it does |
| --- | --- | --- | --- |
| Blob soft delete | `blobSoftDeleteDays` (`infra/modules/storage.bicep`) | 14 days | A deleted or overwritten blob stays recoverable for 14 days. |
| Container soft delete | `containerSoftDeleteDays` | 14 days | A deleted container (and everything in it) can be undeleted for 14 days. |
| Blob versioning | `enableBlobVersioning` | on | Every overwrite and every delete keeps the earlier copy as a version. |
| Health probes | `probes` (`infra/modules/container-app.bicep`) | startup, liveness, readiness on `/healthz` | A hung portal is restarted, and a slow start is not killed. |
| Storage perimeter mode | `storagePerimeterAccessMode` | `Learning` (unchanged) | Make it `Enforced` only by following [the two steps below](#the-storage-network-perimeter-learning-now-enforced-later). |
| Audit logs | `enableDiagnostics`, `enablePerimeterAccessLogs` (`infra/modules/diagnostics.bicep`) | on | Blob write and delete events, registry events and perimeter decisions go to the existing Log Analytics workspace. |
| Log retention | `logRetentionDays` (`infra/modules/monitoring.bicep`) | 30 days (unchanged) | How long Log Analytics keeps data. |
| Budget alert | `budgetAmount`, `budgetAlertEmails` (`infra/modules/budget.bicep`) | 0 and empty: nothing is created | A monthly cost alert for the resource group, only when you set both. |

Set any of these in [`infra/main.parameters.json`](../infra/main.parameters.json) (the Bicep defaults apply to anything you leave out), then run `azd provision` or `azd up`.

## Where the data lives

The portal runs as one container. Its working data is on the container's local disk and is mirrored to Azure Blob Storage ([`portal/lib/blob-persistence.js`](../portal/lib/blob-persistence.js)):

| Where | What it holds |
| --- | --- |
| Container local disk, `/app/portal-storage` | The live copy the portal reads and writes: `generated-labs/` (every built lab: HTML, Word, PowerPoint, PDFs, pictures), `data/` (JSON state such as branding, drafts, feedback, approvals, capture jobs and paired devices), `uploads/` (logos) and `screenshots/` (the shared picture library). The disk is not shared and is empty on every new container. |
| Blob container `portalstate` in the storage account `stcslabs<token>` | The durable copy of those four folders. Nothing else is mirrored. |

How the mirror behaves:

- **Start:** the container lists the blob container and downloads every blob into local disk (the "restore"). The portal does not listen on its port until this finishes.
- **After a change:** any request that changes data schedules an upload pass about a quarter of a second later (at most 30 seconds after the first change in a burst). The pass uploads changed files and deletes blobs for files that were removed locally.
- **Stop:** on a normal stop (a new revision, a restart) the container runs one last upload pass, waiting up to 15 seconds.
- **Safety guards:** a container that has not finished its restore never deletes anything in Blob, and it only deletes blobs it knows it restored or uploaded itself.

The storage account allows no shared keys and no public blob access; the portal reaches it with its managed identity (`Storage Blob Data Contributor`).

## What soft delete and versioning give you, and what they do not

| Situation | Protected? | Notes |
| --- | --- | --- |
| A lab is deleted in the portal | Yes | The portal's delete becomes an earlier version in Blob. The lab is gone from the portal and from the normal blob listing until you promote that version back. Earlier versions stay until someone deletes them; the 14-day soft-delete window protects a version that is itself deleted. |
| A lab or a JSON file is overwritten with bad content | Yes | Every overwrite keeps the previous content as a version (see [cost notes](#cost-notes) for how versions accumulate). |
| Someone deletes the `portalstate` container | Yes, for 14 days | Undelete it, see below. |
| Someone with the right Azure role deletes versions or purges soft-deleted data | Partly | `allowPermanentDelete` is not turned on, so a soft-deleted item cannot be purged early, but a blob that never became soft-deleted can still be removed by someone with enough rights. |
| The storage account, the resource group or the subscription is deleted | No | Soft delete lives inside the account. Keep a [backup copy](#export-a-backup-copy) in another account. |
| A regional outage or datacenter loss | No | The account is `Standard_LRS` (three copies in one datacenter). |
| Data that was never mirrored (a change made in the last second or two before a crash) | No | See [recovery point](#recovery-time-and-recovery-point-an-honest-statement). |

How the portal's own code is affected (checked with [`portal/test/blob-sync-versioning.test.js`](../portal/test/blob-sync-versioning.test.js)):

- **Listing:** the mirror lists the container without an `include` option, so Azure returns current blobs only. Earlier versions and deleted blobs are invisible to it. Turning soft delete and versioning on changes nothing the portal reads.
- **Delete:** the mirror sends a plain `DELETE`. With versioning on, Azure keeps the content as an earlier version instead of discarding it.
- **Restore is manual and needs a restart:** a restored blob is downloaded the next time a container starts. The running container does not look for it. A restored blob is not deleted by the running container, because that container never tracked it.
- **Deleting a lab twice is harmless:** deleting a blob that is already gone returns "not found", which the mirror accepts.

## Restore a deleted lab or an earlier version

### What you need

- Your own account must have `Storage Blob Data Contributor` (or Owner) on the storage account. The account has shared keys turned off, so every command uses `--auth-mode login`.
- A network path to the storage account. While the perimeter is in `Learning` mode this normally works from anywhere you are signed in. After a switch to `Enforced`, add your public IP address first (`storagePerimeterAllowedIpRanges`).
- The lab id. In the portal it is in the address of the lab and in the folder name under `generated-labs/` (for example `generated-labs/<lab-id>/index.html`).

Set variables once (PowerShell):

```powershell
$st  = "<storage-account>"
$rg  = "<resource-group>"
$app = "<container-app-name>"
az login
```

### Restore a deleted lab (Azure CLI)

1. List what is recoverable. `--include dv` adds deleted blobs and versions. A file with no row that has `current` set to `True` is gone.

   ```powershell
   az storage blob list --account-name $st --container-name portalstate `
     --prefix "generated-labs/<lab-id>/" --include dv --auth-mode login `
     --query "[].{name:name, versionId:versionId, current:isCurrentVersion, deleted:deleted}" -o table
   ```

2. Promote the newest earlier version of every file that is not current. Review the list from step 1 first: this restores every file under the prefix that has no current copy, including files that were removed long ago.

   ```powershell
   $rows = az storage blob list --account-name $st --container-name portalstate `
     --prefix "generated-labs/<lab-id>/" --include dv --auth-mode login -o json | ConvertFrom-Json
   foreach ($group in ($rows | Group-Object name)) {
     if ($group.Group | Where-Object { $_.isCurrentVersion }) { continue }
     $newest = $group.Group | Sort-Object versionId -Descending | Select-Object -First 1
     $source = "https://$st.blob.core.windows.net/portalstate/$($group.Name)?versionId=$($newest.versionId)"
     az storage blob copy start --account-name $st --destination-container portalstate `
       --destination-blob $group.Name --source-uri $source --auth-mode login
   }
   ```

   Lab folder names are plain slugs. If a file name has spaces or special characters, URL-encode it in `$source`.

3. Check that the files are current again:

   ```powershell
   az storage blob list --account-name $st --container-name portalstate `
     --prefix "generated-labs/<lab-id>/" --auth-mode login --query "[].name" -o tsv
   ```

4. Make the running portal pick the lab up. It reads Blob only when a container starts, so restart the active revision (a normal restart; the stop runs a final upload pass first):

   ```powershell
   $revision = az containerapp revision list -n $app -g $rg --query "[?properties.active].name | [0]" -o tsv
   az containerapp revision restart -n $app -g $rg --revision $revision
   ```

5. Open the portal, go to **Previously generated labs**, and check that the lab is listed and opens.

### Undo an overwrite of one file (Azure CLI)

```powershell
# 1. List the versions of the file, newest last.
az storage blob list --account-name $st --container-name portalstate `
  --prefix "<path/to/file>" --include v --auth-mode login `
  --query "[].{versionId:versionId, current:isCurrentVersion, modified:properties.lastModified}" -o table

# 2. Copy the version you want over the current file. This creates a new version; the history is kept.
az storage blob copy start --account-name $st --destination-container portalstate `
  --destination-blob "<path/to/file>" `
  --source-uri "https://$st.blob.core.windows.net/portalstate/<path/to/file>?versionId=<versionId>" `
  --auth-mode login
```

Restart the revision (step 4 above) so the portal reads it.

### Restore a deleted container

Do this before you run `azd provision` or `azd up`: provisioning would recreate an empty container with the same name, and a soft-deleted container can only be restored to its original name.

```powershell
az storage container list --account-name $st --prefix portalstate --include-deleted --auth-mode login `
  --query "[].{name:name, version:version, deleted:deleted}" -o table

az storage container restore --account-name $st --name portalstate --deleted-version "<version>" --auth-mode login
```

If your Azure CLI version rejects `--deleted-version`, run `az storage container restore --help` and use the option it lists for the deleted container version.

### Restore in the Azure portal

1. Open the storage account, then **Data storage** > **Containers** > `portalstate`.
2. The portal may offer to switch to **Microsoft Entra user account** for authentication: accept it (shared keys are off). You need `Storage Blob Data Contributor`.
3. Browse to `generated-labs/<lab-id>/`.
4. Turn on **Show deleted blobs**. Deleted files appear with the status **Deleted**.
5. Select a file, open the **Versions** tab, select the version you want, and choose **Make current version**. With versioning on, **Undelete** alone does not bring back the file itself (it restores soft-deleted versions and snapshots); promoting a version does.
6. Repeat for each file of the lab, then restart the container app revision (**Container app** > **Revisions and replicas** > the active revision > **Restart**) so the portal reloads.

To bring back a deleted container: **Containers** > turn on **Show deleted containers** > open the context menu of `portalstate` > **Undelete**.

## Recovery time and recovery point: an honest statement

The portal is deliberately **one replica**: `minReplicas` and `maxReplicas` are both 1. The working copy of every lab is local disk, and the Blob copy is a mirror written after the fact, so a second replica would hold a different copy. Do not raise the replica count.

| Failure | Recovery point (data you can lose) | Recovery time |
| --- | --- | --- |
| The container crashes or restarts, storage is fine | Changes made in the last moments before the stop that the final upload pass did not finish (normally a fraction of a second, at most the 30 second burst limit). | The container starts again in seconds. The portal is ready about 4 seconds after the process starts with 50 files, about 7 seconds with 500 and about 21 seconds with 2,000 (measured on a laptop against a local stand-in that takes 30 ms per download; Azure will differ). The startup probe allows about 5 minutes. |
| A lab or file is deleted or overwritten by mistake | Nothing, if the change had reached Blob (within a second or so) and the version has not been deleted. | Minutes, by hand, with the steps above. There is no automatic recovery. |
| The `portalstate` container is deleted | Nothing within 14 days. | Minutes, by hand. |
| The storage account or resource group is deleted, or a regional outage | Everything since your last [backup copy](#export-a-backup-copy). If you have none, all data. | Hours: redeploy with `azd up`, then copy the backup back. |

Zero-downtime deploys are **not** guaranteed:

- A deploy starts a new revision while the old one still runs. The new container restores from Blob when it starts, and the old container uploads its last changes when it stops, so a change made in the last seconds before a deploy can miss the new container's restore. It is not lost: it reaches Blob when the old container stops and appears after the next restart. The new container never deletes it.
- Container Apps keeps sending traffic to the old revision until the new revision's readiness probe passes (single revision mode), so visitors normally see no outage. Builds that were running in the old container are cut off when it stops, so deploy when nobody is building a lab.

## Export a backup copy

A copy in another storage account protects against deleting the account itself. Use a second account in another region (or with geo-redundant storage). Create it once, give your own account `Storage Blob Data Contributor` on both accounts, then:

```powershell
azcopy login --tenant-id <tenant-id>

azcopy sync "https://<storage-account>.blob.core.windows.net/portalstate" `
            "https://<backup-account>.blob.core.windows.net/portalstate-backup" --recursive
```

`azcopy sync` does not delete anything in the backup unless you add `--delete-destination=true`; leave that off so deletions in the portal do not erase the backup. If your AzCopy version does not support blob to blob sync, use:

```powershell
azcopy copy "https://<storage-account>.blob.core.windows.net/portalstate" `
            "https://<backup-account>.blob.core.windows.net/portalstate-backup" --recursive --overwrite=ifSourceNewer
```

To restore from the backup, run the same command with the two addresses swapped, then restart the container app revision. Both accounts must be reachable from the computer that runs AzCopy (add your public IP to the perimeter rules of any account that is in `Enforced` mode). Run it on a schedule you can live with (weekly is a reasonable start for this data).

## Health probes and the single replica

`infra/modules/container-app.bicep` defines three probes, all `GET /healthz` on port 3005. Probe calls go straight to the container, not through the public address.

| Probe | First check | Every | Timeout | Failures before action | What happens on failure |
| --- | --- | --- | --- | --- | --- |
| Startup | after 10 s | 30 s | 5 s | 10 (about 5 minutes) | The container is restarted. Liveness and readiness do not run until this passes. |
| Liveness | after 10 s | 30 s | 10 s | 5 (about 2.5 minutes) | The container is restarted. |
| Readiness | after 5 s | 10 s | 5 s | 6 (about 1 minute) | The replica is taken out of rotation until it answers again. |

Why these numbers:

- **The portal does not listen during the startup restore.** `portal/server.js` finishes `initBlobPersistence()` (the restore) before it calls `listen`, so the first startup probes get "connection refused" until the restore is done. The startup probe therefore gives 10 s + 10 x 30 s of room, more than the 4 minutes of the default TCP startup probe that applied before. (The documented maximum for `failureThreshold` is 10, so the budget comes from the period.)
- **`/healthz` is cheap.** It reads local disk and in-memory status, and it never calls Azure. [`portal/test/healthz-probe.test.js`](../portal/test/healthz-probe.test.js) checks that 40 probes cause no Blob request even when Blob does not answer, and that no 200 is returned before the restore finishes.
- **Liveness and readiness are patient on purpose.** There is one replica: a failing liveness probe restarts the only container and a failing readiness probe removes it from rotation. Measured locally, `/healthz` stayed under 65 ms (214 probes, none failed) while a sync pass hashed and uploaded 1,500 files; the probes allow 5 to 10 seconds.
- **Costs:** probes are free. The `/healthz` calls add one small request every 10 seconds.

If a restart loop ever starts, read the container logs (`az containerapp logs show -n <app> -g <rg> --type system`) and the revision's replica status before changing the probes.

## The storage network perimeter: Learning now, Enforced later

The storage account is `publicNetworkAccess: SecuredByPerimeter` and is associated with a network security perimeter (`nsp-<token>`, profile `defaultProfile`) in **Learning** mode (Microsoft now calls it Transition). There is one inbound rule, `allow-same-subscription`.

What the Microsoft Learn pages say, and where they leave room:

- The Storage page says Transition mode "allows the storage account to fall back to its existing firewall rules or trusted services settings if a perimeter rule doesn't yet permit a connection". Enforced mode "strictly blocks all public inbound and outbound traffic unless explicitly allowed by a network security perimeter rule".
- The general transition page has a table in which `SecuredByPerimeter` plus Transition lists "Network security perimeter rules" for inbound traffic, the same as Enforced. The two pages do not fully agree for this combination, so do not assume either way: use the read-only test below.

### Read-only test: does Learning already block outside traffic?

Run this from a computer that is not in your Azure subscription (for example your laptop; it only lists blob names):

```powershell
az storage blob list --account-name <storage-account> --container-name portalstate --num-results 1 --auth-mode login
```

- It succeeds: the perimeter is not blocking outside traffic today. Enforced would change that.
- It fails with an authorization or network error: Learning already behaves like Enforced for outside callers, and your own recovery commands need an IP rule (see below) even without switching.

### What Enforced needs

In Enforced mode the **only** way in is a perimeter rule. The portal reaches storage from a Container Apps environment over the public internet using its managed identity, so one of these rules must match it:

1. **The subscription rule** `allow-same-subscription` (already deployed). Learn describes subscription-based rules as the way to let a service that is not onboarded to the perimeter reach a resource. This is not proven for traffic from a Container Apps environment, which is why you test it with the logs below before you enforce.
2. **An IP rule** for the environment's outbound addresses (`storagePerimeterAllowedIpRanges`). Learn states that outbound IP addresses of a Container Apps environment "might change over time", and a Consumption-only environment has no fixed outbound address, so an IP rule can lock the portal out later without any change by you. Use it for your own workstation, not for the portal. List what Azure reports today with `az containerapp show -n <app> -g <rg> --query properties.outboundIpAddresses -o tsv`.

Also affected by Enforced: your own `az storage` and AzCopy commands and the Azure portal's blob browser (they need an IP rule), trusted-service access (not honored), and any log delivery that crosses the perimeter. Azure Backup and object replication are not supported on an account in a perimeter.

### The two-step switch

**Step 1: learn (no change in behavior).** `enablePerimeterAccessLogs` is on by default, so the perimeter sends its access decisions to the Log Analytics workspace (`NSPAccessLogs` table). After at least a week of normal use that includes a deploy or restart (so a restore runs), a lab build and a picture upload, run in the workspace:

```kusto
NSPAccessLogs
| where TimeGenerated > ago(14d)
| summarize Requests = count() by Category
| order by Requests desc
```

Then look at the rows you care about, and check their columns for the source:

```kusto
NSPAccessLogs
| where TimeGenerated > ago(14d)
| where Category == "NspPublicInboundResourceRulesAllowed"
| take 50
```

- `NspPublicInboundPerimeterRulesAllowed` rows from the portal: the perimeter rules already admit it.
- `NspPublicInboundResourceRulesAllowed` rows from the portal: it only gets in because Transition mode falls back to the storage firewall. **Enforced would block these.** Do not switch. Add a rule that matches the source you see, redeploy, and watch again.
- No `NspPublicInboundResourceRulesAllowed` rows from the portal for a full week: the perimeter rules cover it.

**Step 2: enforce, and be ready to undo.**

1. Add your own public IP to `storagePerimeterAllowedIpRanges` (for example `["<your-public-ip>/32"]`) so you can still run recovery commands.
2. Run the [what-if](#before-you-deploy-what-if-and-a-baseline) with `storagePerimeterAccessMode=Enforced`. The only differences should be the association mode and the new IP rule.
3. Set `"storagePerimeterAccessMode": { "value": "Enforced" }` in `infra/main.parameters.json` and run `azd provision`.
4. Check right away: `https://<fqdn>/healthz` shows `blobSync.healthy` true; build a small lab, then confirm its files appear with `az storage blob list --prefix generated-labs/ ...`; watch the logs for `Blob storage HTTP 403`.
5. **To undo:** set the value back to `Learning` and run `azd provision`, or change it at once in the Azure portal (network security perimeter > **Associated resources** > the storage account > **Change access mode** > **Transition**). The change takes effect within minutes.

Until you have done step 1, leave the default.

## Budget alert, log retention and diagnostics

**Budget.** Set both values in `infra/main.parameters.json`, for example:

```json
"budgetAmount": { "value": 50 },
"budgetAlertEmails": { "value": ["<your-email-address>"] }
```

With both set, a monthly budget for the resource group sends email at 50, 80 and 100 percent of actual cost and at 100 percent of forecast cost. If either is empty the module is skipped and nothing is created. The amount is in your billing currency. A budget only warns; it does not stop spending. To create it you need rights on the resource group such as Owner or Cost Management Contributor. The start date defaults to the first day of the current month (`budgetStartDate` in the module); if a later deployment reports a start-date conflict, pass the first day of the month the budget was first created.

**Log retention.** `logRetentionDays` (30 to 730, default 30, which is what was already set). Thirty days are included in the per-gigabyte price of the workspace; each extra day is billed per gigabyte per month at a low rate. Raise it only if you need older audit logs.

**Diagnostic settings** (all send to the existing workspace; the Container Apps environment already sends its console and system logs there, so it is not repeated):

| Source | Categories | Why | Rough cost |
| --- | --- | --- | --- |
| Blob service of the storage account | `StorageWrite`, `StorageDelete` | Shows who wrote or deleted what, and when, so you can find the moment to recover to. Reads are left out on purpose (they are the most numerous). | One short record per write or delete: a few thousand a day at most, a few megabytes a month. Log Analytics ingestion costs a couple of dollars per gigabyte, so this is cents. |
| Container registry | `ContainerRegistryLoginEvents`, `ContainerRegistryRepositoryEvents` | Who pushed or pulled which image. | A handful of records per deploy. Cents. |
| Network security perimeter | all logs | The evidence for the [Enforced switch](#the-two-step-switch). | One record per access decision, aggregated by the service. Small. |

Turn them off with `enableDiagnostics` and `enablePerimeterAccessLogs` set to `false`. Check current prices on the Azure pricing pages for Azure Monitor Logs; the first gigabytes of ingestion each month may be free on your billing account.

## Key Vault purge protection and the lab provisioning template

The live `azd` deployment in `infra/` has **no Key Vault**. The only Key Vault is created by the lab provisioning template [`portal/infra/`](../portal/infra/) (the Azure provisioning feature of the portal, resource group `rg-<baseName>`). For that template:

- `enableKeyVaultPurgeProtection` (default `false`). **Turning it on is irreversible:** the vault can then never have purge protection removed, a deleted vault or secret cannot be purged before its 7-day retention ends, and the vault name stays reserved for that time. The template sends the value only when you turn it on (it omits the property otherwise), so redeploying never tries to switch it off. Turn it on for a vault that holds secrets you cannot lose; leave it off for throwaway lab environments.
- `logAnalyticsWorkspaceId` (default empty): when set, Key Vault `AuditEvent` logs go to that workspace.
- The role assignment `Key Vault Secrets Officer` was granted to the web app's resource id, which is not a principal id, so the assignment could never succeed. The web app now has a system-assigned identity and the role goes to its principal id. The role is unchanged; if the app only reads secrets, `Key Vault Secrets User` is enough.
- The App Service runtime was Node 20, which is past end of life, and the portal needs Node 24. The default is now `24-lts`.

## Container registry and the base image

The registry is Basic, with the admin user disabled and public network access on (images are pulled by managed identity with `AcrPull`). No paid scanning is turned on. **Option, with cost:** Microsoft Defender for Containers scans registry images and is billed per subscription; see the Defender for Cloud pricing page before enabling it. A free alternative is a scan step in your own build pipeline.

**Pin the base image.** [`portal/Dockerfile`](../portal/Dockerfile) uses `node:24.22.3-alpine3.24@sha256:...`: an exact Node 24 release, an exact Alpine release and the image digest, so a rebuild cannot pick up a different image by surprise. Node stays on major 24 (`engines` in `portal/package.json`, and CI). Dependabot (`docker` ecosystem, `/portal`) proposes new tags and digests weekly. To update by hand:

```powershell
$token = (curl.exe -s "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull" | ConvertFrom-Json).token
curl.exe -sI -H "Authorization: Bearer $token" `
  -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" `
  "https://registry-1.docker.io/v2/library/node/manifests/<new-tag>"
```

Copy the `docker-content-digest` value into the `FROM` line next to the new tag. Rebuild with `azd deploy` and check `/healthz`.

## Before you deploy: what-if and a baseline

`infra/main.bicep` is deployed at **subscription** scope, so the what-if command is `az deployment sub what-if` (not `az deployment group what-if`). `azd` fills in the `${...}` values of the parameters file; plain `az` does not, so pass the values yourself. Pass the **image that is running now**, otherwise the what-if shows the container image being replaced by the placeholder:

```powershell
$image = az containerapp show -n <app> -g <rg> --query "properties.template.containers[0].image" -o tsv

az deployment sub what-if `
  --location <region> `
  --name portal-whatif `
  --template-file infra/main.bicep `
  --parameters environmentName=<azd-environment-name> location=<region> portalImageName=$image
```

(`azd provision --preview` does the same with the values from your azd environment.) With default parameters you should see:

- **Modify** `blobServices/default`: soft delete 14 days, container soft delete 14 days, versioning true.
- **Modify** the container app: the three `probes` are added (this creates a new revision, a normal restart).
- **Create** up to three diagnostic settings (blob service, registry, perimeter).
- **No change** to the storage account, the perimeter association (still `Learning`), the replica counts, the ingress, the identities and the secrets, and **no** budget.

Treat anything else as a stop sign. What-if can show noise for read-only properties; judge the list above.

Take a baseline you can compare afterward (these commands only read; they record settings, not secret values):

```powershell
az containerapp show -n <app> -g <rg> --query "{scale:properties.template.scale, ingress:properties.configuration.ingress, identity:identity.type, probes:properties.template.containers[0].probes, envNames:properties.template.containers[0].env[].name, image:properties.template.containers[0].image}" -o json > before-containerapp.json
az storage account blob-service-properties show --account-name <storage-account> -g <rg> -o json > before-blob-service.json
az monitor log-analytics workspace show -n <log-workspace> -g <rg> --query retentionInDays -o tsv
```

After the deploy, repeat them into `after-*.json` and compare: only `probes` (and the revision name) should differ in the container app, and the blob service should show soft delete and versioning.

## Read-only verification checklist

Replace `<fqdn>`, `<app>`, `<rg>`, `<st>`, `<acr>`, `<log>`, `<nsp>`, `<principalId>`. None of these change anything.

**Storage and data safety** (expect after deploy: soft delete enabled with 14 days, container soft delete enabled with 14, versioning true, shared key false, blob public false, TLS `TLS1_2`):

```powershell
az storage account blob-service-properties show --account-name <st> -g <rg> --query "{softDelete:deleteRetentionPolicy, containerSoftDelete:containerDeleteRetentionPolicy, versioning:isVersioningEnabled}" -o json
az storage account show -n <st> -g <rg> --query "{publicNetwork:publicNetworkAccess, sharedKey:allowSharedKeyAccess, tls:minimumTlsVersion, blobPublic:allowBlobPublicAccess}" -o json
```

**Perimeter mode** (expect `Learning` until you do the two-step switch):

```powershell
az extension add --name nsp
az network perimeter association list --perimeter-name <nsp> -g <rg> -o table
az network perimeter profile access-rule list --perimeter-name <nsp> --profile-name defaultProfile -g <rg> -o table
```

**Log Analytics retention and diagnostics** (expect 30 unless you changed it):

```powershell
az monitor log-analytics workspace show -n <log> -g <rg> --query retentionInDays
az monitor diagnostic-settings list --resource "/subscriptions/<subscription-id>/resourceGroups/<rg>/providers/Microsoft.Storage/storageAccounts/<st>/blobServices/default" -o table
```

**Budgets** (empty until you set `budgetAmount` and `budgetAlertEmails`):

```powershell
az consumption budget list -o table
```

**Identity and registry** (expect only `AcrPull` and `Storage Blob Data Contributor` for the portal's identity; ACR admin off, Basic):

```powershell
az role assignment list --assignee <principalId> --all -o table
az acr show -n <acr> --query "{admin:adminUserEnabled, publicNetwork:publicNetworkAccess, sku:sku.name}" -o json
```

**Container app** (expect one replica, three probes, the same ingress as before):

```powershell
az containerapp show -n <app> -g <rg> --query "{min:properties.template.scale.minReplicas, max:properties.template.scale.maxReplicas, probes:properties.template.containers[0].probes[].{type:type, path:httpGet.path, port:httpGet.port}}" -o json
curl.exe -s https://<fqdn>/healthz
```

## Cost notes

- **Soft delete and versions** are billed at the same rate as the data they hold, for as long as they are kept. Hot LRS storage costs roughly two cents per gigabyte per month in many regions (check your region), and the portal's data is small, so 14 days of deleted data and the version history cost cents. There is no lifecycle rule that trims old versions of blobs that still exist, on purpose: a rule that deletes versions by age counts from when the version was written, so it could remove the history of a lab that was deleted long after it was built. If the history ever grows, add a lifecycle rule that targets only `generated-labs/` or review it by hand.
- **Change feed and point-in-time restore** are not turned on. Versioning already gives a per-file history; point-in-time restore adds a feed, a second retention period and a charge per feed event for a whole-container rewind this portal does not need.
- **Diagnostics:** cents per month at this volume, see [the table](#budget-alert-log-retention-and-diagnostics).
- **Longer log retention:** billed per gigabyte per month beyond 30 days.
- **Budget:** free.
- **Backup copy:** the storage and transfer cost of a second account (plus cross-region transfer).
- **Defender for Containers:** paid, not enabled.

## What could not be checked offline

These need an Azure subscription, so they were reviewed against Microsoft Learn but not run:

- The what-if result and the deployment itself (the Bicep compiles with `bicep build` without errors or new warnings).
- Whether a Container Apps environment's traffic is matched by the subscription rule of the perimeter (hence the log-based test before `Enforced`).
- Whether `Learning` already blocks outside callers (the read-only test above).
- That a Container Apps revision accepts the probe values (they stay within the documented limits).
- The exact option names of `az storage container restore` and the `nsp` extension commands in your CLI version (use `--help`).

## Sources

- [Container Apps health probes](https://learn.microsoft.com/azure/container-apps/health-probes) and the [probe schema](https://github.com/Azure/azure-rest-api-specs/blob/main/specification/app/resource-manager/Microsoft.App/ContainerApps/stable/2025-07-01/CommonDefinitions.json)
- [Soft delete for blobs: manage and restore](https://learn.microsoft.com/azure/storage/blobs/soft-delete-blob-manage), [versioning](https://learn.microsoft.com/azure/storage/blobs/versioning-enable), [container soft delete](https://learn.microsoft.com/azure/storage/blobs/soft-delete-container-overview), [data protection overview](https://learn.microsoft.com/azure/storage/blobs/data-protection-overview)
- [Storage accounts and network security perimeter](https://learn.microsoft.com/azure/storage/common/storage-network-security-perimeter), [transition to a perimeter](https://learn.microsoft.com/azure/private-link/network-security-perimeter-transition), [perimeter concepts](https://learn.microsoft.com/azure/private-link/network-security-perimeter-concepts), [perimeter diagnostic logs](https://learn.microsoft.com/azure/private-link/network-security-perimeter-diagnostic-logs)
- [Container Apps networking](https://learn.microsoft.com/azure/container-apps/networking)
- Bicep references: [`Microsoft.Storage/storageAccounts/blobServices`](https://learn.microsoft.com/azure/templates/microsoft.storage/storageaccounts/blobservices), [`Microsoft.Network/networkSecurityPerimeters/resourceAssociations`](https://learn.microsoft.com/azure/templates/microsoft.network/networksecurityperimeters/resourceassociations), [`Microsoft.Consumption/budgets`](https://learn.microsoft.com/azure/templates/microsoft.consumption/budgets)
