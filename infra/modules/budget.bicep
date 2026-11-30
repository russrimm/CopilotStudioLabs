targetScope = 'resourceGroup'

// A monthly cost budget for this resource group. Nothing is created unless both a
// positive amount and at least one email address are given, so a default deployment
// adds no budget and no cost alerts.

@minValue(0)
@description('Monthly budget for the resource group, in the currency of the billing account. 0 creates no budget.')
param budgetAmount int = 0

@description('Email addresses that receive the budget alerts. An empty list creates no budget.')
param budgetAlertEmails array = []

@description('Budget resource name')
param budgetName string = 'budget-portal-monthly'

@description('First day of the month the budget starts, as an ISO 8601 timestamp. Must be the first day of the current month or later. Pass the same value on later deployments to keep it fixed.')
param budgetStartDate string = '${utcNow('yyyy')}-${utcNow('MM')}-01T00:00:00Z'

var createBudget = budgetAmount > 0 && !empty(budgetAlertEmails)

resource budget 'Microsoft.Consumption/budgets@2023-05-01' = if (createBudget) {
  name: budgetName
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: budgetStartDate
    }
    notifications: {
      Actual_GreaterThanOrEqualTo_50_Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
      }
      Actual_GreaterThanOrEqualTo_80_Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
      }
      Actual_GreaterThanOrEqualTo_100_Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Actual'
        contactEmails: budgetAlertEmails
      }
      Forecasted_GreaterThanOrEqualTo_100_Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: budgetAlertEmails
      }
    }
  }
}

output budgetCreated bool = createBudget
