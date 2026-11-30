// ── Key Vault module for secret management ────────────────────────────────

@description('Key Vault name')
param name string

@description('Azure region')
param location string

@description('Resource tags')
param tags object = {}

@description('Principal ID to grant Key Vault Secrets Officer role (e.g., App Service managed identity)')
param secretsOfficerPrincipalId string = ''

@description('Enable RBAC authorization (recommended over access policies)')
param enableRbac bool = true

@description('Turn on purge protection. IRREVERSIBLE: once on it can never be turned off, and a deleted vault or secret cannot be purged before its soft-delete retention ends. Leave false for throwaway lab environments.')
param enablePurgeProtection bool = false

@description('Optional Log Analytics workspace resource ID. When set, Key Vault audit events (AuditEvent) are sent there.')
param logAnalyticsWorkspaceId string = ''

// ── Key Vault ─────────────────────────────────────────────────────────────
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: name
  location: location
  tags: tags
  properties: {
    sku: {
      family: 'A'
      name: 'standard'
    }
    tenantId: subscription().tenantId
    enableRbacAuthorization: enableRbac
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    // Never send false: once a vault has purge protection the service rejects false, so null leaves the setting untouched.
    enablePurgeProtection: enablePurgeProtection ? true : null
  }
}

resource vaultDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (!empty(logAnalyticsWorkspaceId)) {
  name: 'send-to-log-analytics'
  scope: vault
  properties: {
    workspaceId: logAnalyticsWorkspaceId
    logs: [
      {
        category: 'AuditEvent'
        enabled: true
      }
    ]
  }
}

// ── RBAC: Key Vault Secrets Officer for the app ───────────────────────────
// Role ID: b86a8fe4-44ce-4948-aee5-eccb2c155cd7
resource secretsOfficerRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (secretsOfficerPrincipalId != '') {
  name: guid(vault.id, secretsOfficerPrincipalId, 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7')
  scope: vault
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7')
    principalId: secretsOfficerPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output vaultUri string = vault.properties.vaultUri
output vaultName string = vault.name
output vaultId string = vault.id
