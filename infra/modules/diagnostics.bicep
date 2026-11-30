targetScope = 'resourceGroup'

// Diagnostic settings that send audit-style logs to the existing Log Analytics workspace.
// The Container Apps environment already sends its console and system logs there
// (appLogsConfiguration in container-app.bicep), so it is not repeated here.

@description('Resource ID of the existing Log Analytics workspace')
param workspaceId string

@description('Existing storage account name')
param storageAccountName string

@description('Existing container registry name')
param registryName string

@description('Existing network security perimeter name')
param perimeterName string

@description('Log blob writes and deletes (StorageWrite, StorageDelete) and container registry sign-in and repository events. Small volume for this portal.')
param enableDiagnostics bool = true

@description('Log every access decision of the storage perimeter (NSPAccessLogs). Needed to see what Enforced mode would block before switching to it.')
param enablePerimeterAccessLogs bool = true

resource storageAccount 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageAccountName
}

resource blobServices 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' existing = {
  parent: storageAccount
  name: 'default'
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource perimeter 'Microsoft.Network/networkSecurityPerimeters@2024-10-01' existing = {
  name: perimeterName
}

resource blobDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (enableDiagnostics) {
  name: 'send-to-log-analytics'
  scope: blobServices
  properties: {
    workspaceId: workspaceId
    logs: [
      {
        category: 'StorageWrite'
        enabled: true
      }
      {
        category: 'StorageDelete'
        enabled: true
      }
    ]
  }
}

resource registryDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (enableDiagnostics) {
  name: 'send-to-log-analytics'
  scope: registry
  properties: {
    workspaceId: workspaceId
    logs: [
      {
        category: 'ContainerRegistryLoginEvents'
        enabled: true
      }
      {
        category: 'ContainerRegistryRepositoryEvents'
        enabled: true
      }
    ]
  }
}

resource perimeterDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (enablePerimeterAccessLogs) {
  name: 'send-to-log-analytics'
  scope: perimeter
  properties: {
    workspaceId: workspaceId
    logs: [
      {
        categoryGroup: 'allLogs'
        enabled: true
      }
    ]
  }
}
