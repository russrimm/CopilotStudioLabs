@description('Azure region for monitoring resources')
param location string

@description('Resource tags')
param tags object = {}

@description('Log Analytics workspace name')
param logAnalyticsName string

@description('Application Insights resource name')
param applicationInsightsName string

@minValue(30)
@maxValue(730)
@description('Days the Log Analytics workspace keeps data. 30 is today\'s setting and is included in the per-GB price; more days cost extra per GB per month.')
param logRetentionDays int = 30

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: logRetentionDays
    features: {
      searchVersion: 1
    }
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: applicationInsightsName
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logAnalytics.id
  }
}

output logAnalyticsWorkspaceId string = logAnalytics.id
output logAnalyticsWorkspaceName string = logAnalytics.name
output applicationInsightsId string = appInsights.id
output applicationInsightsConnectionString string = appInsights.properties.ConnectionString
