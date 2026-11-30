targetScope = 'subscription'

@minLength(1)
@maxLength(64)
@description('Name of the azd environment used to group and tag deployed resources')
param environmentName string

@minLength(1)
@description('Primary Azure region for all resources')
param location string

@description('Optional override for the resource group name')
param resourceGroupName string = ''

@description('Turns portal sign-in OFF (PORTAL_AUTH_DISABLED=true), which leaves the portal open to anyone who has its address. Set through azd with `azd env set AZURE_PORTAL_AUTH_DISABLED false`. Turning it off without Entra sign-in (entraClientId) makes the portal answer every API call with 401, so set entraClientId first. See docs/portal-sign-in-runbook.md.')
param portalAuthDisabled bool = true

@description('DEMO ONLY. Allows the portal to start with sign-in off on an address other computers can reach (PORTAL_ALLOW_OPEN=true). The default is true so an existing deployment keeps working exactly as it does today. Set `azd env set AZURE_PORTAL_ALLOW_OPEN false` once sign-in is on: the portal then refuses to start open, which makes an accidental open deployment impossible.')
param portalAllowOpen bool = true

@description('Application (client) ID of the Microsoft Entra app registration that signs people in to the portal. Empty (the default) creates no sign-in configuration, so the deployment behaves exactly as it did before. When set, the template adds Container Apps built-in Microsoft Entra authentication in front of the portal, turns PORTAL_AUTH_DISABLED and PORTAL_ALLOW_OPEN off, and makes the portal trust the identity the platform adds. See docs/portal-sign-in-runbook.md.')
param entraClientId string = ''

@description('Directory (tenant) ID whose people may sign in. Empty means the tenant that runs this deployment.')
param entraTenantId string = ''

@secure()
@description('Client secret of the Entra app registration, stored as a Container Apps secret (never written to a file). Optional: without it, sign-in uses the ID-token (implicit) flow, which Microsoft documents but recommends avoiding; a secret is the recommended setup. Create it with the shortest lifetime you can renew.')
param entraClientSecret string = ''

@description('Comma-separated user principal names allowed to use the portal (PORTAL_ALLOWED_USERS). Empty allows everyone the Entra app registration lets in.')
param portalAllowedUsers string = ''

@description('Comma-separated Entra group object IDs allowed to use the portal (PORTAL_ALLOWED_GROUPS). Empty allows everyone the Entra app registration lets in. A person in more than 200 groups cannot be checked this way; prefer app role assignment on the registration.')
param portalAllowedGroups string = ''

@description('Comma-separated user principal names that are portal administrators (PORTAL_ADMIN_USERS). The Entra app role Portal.Admin also makes an administrator. Administrators can use the Azure, Key Vault and Power Platform areas; everyone else gets 403 there. Without sign-in nobody is an administrator on this deployment.')
param portalAdminUsers string = ''

@description('Comma-separated Entra group object IDs whose members are portal administrators (PORTAL_ADMIN_GROUPS). Subject to the 200-group limit described above.')
param portalAdminGroups string = ''

@description('Turns on Azure provisioning and Key Vault routes (ENABLE_AZURE_DEPLOY). Off by default: the routes answer 404. Administrators only, even when on.')
param enableAzureDeploy bool = false

@description('Turns on sending labs by email (ENABLE_GRAPH_EMAIL). Off by default: the route answers 404.')
param enableGraphEmail bool = false

@allowed([
  'off'
  'per-user'
  'byok'
])
@description('AI writing mode (AI_GENERATION). Off by default. See docs/ai-writing.md before turning it on.')
param aiGeneration string = 'off'

@description('Comma-separated model ids to offer (AI_ALLOWED_MODELS); empty offers every model the SDK reports')
param aiAllowedModels string = ''

@description('Address people use to reach the portal (AI_PUBLIC_URL), for per-user GitHub sign-in')
param aiPublicUrl string = ''

@description('GitHub App client id (AI_GITHUB_CLIENT_ID) for per-user sign-in')
param aiGithubClientId string = ''

@secure()
@description('GitHub App client secret (AI_GITHUB_CLIENT_SECRET); stored as a Container Apps secret')
param aiGithubClientSecret string = ''

@allowed([
  'openai'
  'azure'
  'anthropic'
])
@description('Model provider type for byok (AI_BYOK_TYPE)')
param aiByokType string = 'openai'

@description('https address of the model provider for byok (AI_BYOK_BASE_URL)')
param aiByokBaseUrl string = ''

@description('Models offered for byok (AI_BYOK_MODELS), as id or id=Display name, comma-separated')
param aiByokModels string = ''

@secure()
@description('Model provider key for byok (AI_BYOK_API_KEY); stored as a Container Apps secret')
param aiByokApiKey string = ''

@description('Container image for initial provisioning before azd deploy pushes the built image')
param portalImageName string = ''

var abbrs = {
  resourceGroup: 'rg-'
  logAnalyticsWorkspace: 'log-'
  applicationInsights: 'appi-'
  containerRegistry: 'crcslabs'
  storageAccount: 'stcslabs'
  managedIdentity: 'id-'
  containerAppsEnvironment: 'cae-'
  containerApp: 'ca-portal-'
}

var resourceToken = toLower(uniqueString(subscription().id, environmentName, location))
var tags = {
  'azd-env-name': environmentName
  project: 'copilot-studio-labs-portal'
}

// Data protection and operations. Every default keeps today's behavior, except that blob soft delete,
// container soft delete and blob versioning are now on. See docs/data-protection-and-recovery.md.
@minValue(1)
@maxValue(365)
@description('Days a deleted or overwritten blob stays recoverable (blob soft delete)')
param blobSoftDeleteDays int = 14

@minValue(1)
@maxValue(365)
@description('Days a deleted container stays recoverable (container soft delete)')
param containerSoftDeleteDays int = 14

@description('Keep earlier versions of a blob each time it is overwritten or deleted')
param enableBlobVersioning bool = true

@allowed([
  'Learning'
  'Enforced'
])
@description('Storage perimeter access mode. Keep Learning until docs/data-protection-and-recovery.md says the portal is allowed in; Enforced can lock the portal out of its storage.')
param storagePerimeterAccessMode string = 'Learning'

@description('Public IPv4 ranges (CIDR) allowed through the storage perimeter, for example your workstation. Empty adds no rule.')
param storagePerimeterAllowedIpRanges array = []

@minValue(30)
@maxValue(730)
@description('Days the Log Analytics workspace keeps data')
param logRetentionDays int = 30

@description('Send blob write and delete logs and registry events to Log Analytics')
param enableDiagnostics bool = true

@description('Send storage perimeter access decisions to Log Analytics (needed before switching the perimeter to Enforced)')
param enablePerimeterAccessLogs bool = true

@minValue(0)
@description('Monthly budget for the resource group. 0 creates no budget.')
param budgetAmount int = 0

@description('Email addresses for budget alerts. Empty creates no budget.')
param budgetAlertEmails array = []

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: !empty(resourceGroupName) ? resourceGroupName : '${abbrs.resourceGroup}${environmentName}'
  location: location
  tags: tags
}

module monitoring './modules/monitoring.bicep' = {
  name: 'monitoring'
  scope: rg
  params: {
    location: location
    tags: tags
    logAnalyticsName: '${abbrs.logAnalyticsWorkspace}${resourceToken}'
    applicationInsightsName: '${abbrs.applicationInsights}${resourceToken}'
    logRetentionDays: logRetentionDays
  }
}

module containerRegistry './modules/container-registry.bicep' = {
  name: 'containerRegistry'
  scope: rg
  params: {
    name: replace('${abbrs.containerRegistry}${resourceToken}', '-', '')
    location: location
    tags: tags
  }
}

module portalIdentity './modules/identity.bicep' = {
  name: 'portalIdentity'
  scope: rg
  params: {
    name: '${abbrs.managedIdentity}${resourceToken}'
    location: location
    tags: tags
  }
}

module storage './modules/storage.bicep' = {
  name: 'storage'
  scope: rg
  params: {
    name: take('${abbrs.storageAccount}${replace(resourceToken, '-', '')}', 24)
    location: location
    tags: tags
    nspName: 'nsp-${resourceToken}'
    principalId: portalIdentity.outputs.principalId
    blobSoftDeleteDays: blobSoftDeleteDays
    containerSoftDeleteDays: containerSoftDeleteDays
    enableBlobVersioning: enableBlobVersioning
    perimeterAccessMode: storagePerimeterAccessMode
    perimeterAllowedIpRanges: storagePerimeterAllowedIpRanges
  }
}

module acrPullUser './modules/acr-pull-role.bicep' = {
  name: 'acrPullUser'
  scope: rg
  params: {
    acrName: containerRegistry.outputs.name
    principalId: portalIdentity.outputs.principalId
    roleSeed: 'acrpull-user'
  }
}

// Phase 1: Provision Container Apps Environment and Portal Container App with ACR + Blob UserAssigned identity
module portal './modules/container-app.bicep' = {
  name: 'portal'
  scope: rg
  dependsOn: [
    acrPullUser
  ]
  params: {
    appName: '${abbrs.containerApp}${resourceToken}'
    environmentName: '${abbrs.containerAppsEnvironment}${resourceToken}'
    userIdentityId: portalIdentity.outputs.id
    userIdentityClientId: portalIdentity.outputs.clientId
    location: location
    tags: tags
    serviceName: 'portal'
    containerImageName: !empty(portalImageName)
      ? portalImageName
      : 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'
    logAnalyticsWorkspaceName: monitoring.outputs.logAnalyticsWorkspaceName
    containerRegistryLoginServer: containerRegistry.outputs.loginServer
    applicationInsightsConnectionString: monitoring.outputs.applicationInsightsConnectionString
    portalAuthDisabled: portalAuthDisabled
    portalAllowOpen: portalAllowOpen
    entraClientId: entraClientId
    entraTenantId: entraTenantId
    entraClientSecret: entraClientSecret
    portalAllowedUsers: portalAllowedUsers
    portalAllowedGroups: portalAllowedGroups
    portalAdminUsers: portalAdminUsers
    portalAdminGroups: portalAdminGroups
    enableAzureDeploy: enableAzureDeploy
    enableGraphEmail: enableGraphEmail
    aiGeneration: aiGeneration
    aiAllowedModels: aiAllowedModels
    aiPublicUrl: aiPublicUrl
    aiGithubClientId: aiGithubClientId
    aiGithubClientSecret: aiGithubClientSecret
    aiByokType: aiByokType
    aiByokBaseUrl: aiByokBaseUrl
    aiByokModels: aiByokModels
    aiByokApiKey: aiByokApiKey
    azureSubscriptionId: subscription().subscriptionId
    azureTenantId: tenant().tenantId
    blobEndpoint: storage.outputs.blobEndpoint
    blobContainerName: storage.outputs.blobContainerName
  }
}

// Phase 2: Grant AcrPull and Storage Blob Data Contributor to SystemAssigned Managed Identity as well (no circular dependency)
module acrPullRole './modules/acr-pull-role.bicep' = {
  name: 'acrPullRole'
  scope: rg
  params: {
    acrName: containerRegistry.outputs.name
    principalId: portal.outputs.systemAssignedMIPrincipalId
    roleSeed: 'acrpull-system'
  }
}

module storageBlobRole './modules/storage-blob-role.bicep' = {
  name: 'storageBlobRole'
  scope: rg
  params: {
    storageAccountName: storage.outputs.storageAccountName
    principalId: portal.outputs.systemAssignedMIPrincipalId
    roleSeed: 'storage-blob-system'
  }
}

// Audit logs and the optional budget alert. Each is new and independent of the portal, and the budget
// module is skipped entirely until budgetAmount and budgetAlertEmails are both set.
module diagnostics './modules/diagnostics.bicep' = {
  name: 'diagnostics'
  scope: rg
  params: {
    workspaceId: monitoring.outputs.logAnalyticsWorkspaceId
    storageAccountName: storage.outputs.storageAccountName
    registryName: containerRegistry.outputs.name
    perimeterName: storage.outputs.networkSecurityPerimeterName
    enableDiagnostics: enableDiagnostics
    enablePerimeterAccessLogs: enablePerimeterAccessLogs
  }
}

module budget './modules/budget.bicep' = if (budgetAmount > 0 && !empty(budgetAlertEmails)) {
  name: 'budget'
  scope: rg
  params: {
    budgetAmount: budgetAmount
    budgetAlertEmails: budgetAlertEmails
  }
}

output AZURE_LOCATION string = location
output AZURE_TENANT_ID string = tenant().tenantId
output AZURE_RESOURCE_GROUP string = rg.name
output AZURE_CONTAINER_REGISTRY_NAME string = containerRegistry.outputs.name
output AZURE_CONTAINER_REGISTRY_ENDPOINT string = containerRegistry.outputs.loginServer
output AZURE_STORAGE_ACCOUNT_NAME string = storage.outputs.storageAccountName
output AZURE_CONTAINER_APPS_ENVIRONMENT_NAME string = portal.outputs.environmentName
output SERVICE_PORTAL_NAME string = portal.outputs.name
output SERVICE_PORTAL_URI string = portal.outputs.uri
// The redirect URI to register on the Entra app registration (see docs/portal-sign-in-runbook.md)
output PORTAL_SIGN_IN_REDIRECT_URI string = '${portal.outputs.uri}/.auth/login/aad/callback'
