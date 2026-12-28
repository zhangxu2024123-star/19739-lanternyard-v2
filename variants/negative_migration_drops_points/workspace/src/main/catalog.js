'use strict';
// Public read-side queries over the static desk configuration.
const config = require('./config');
const { formatMoney } = require('./money');

function listTools() {
  return config.TOOLS.map((tool) => ({
    id: tool.id,
    name: tool.name,
    category: tool.category,
    listedRateCents: tool.listedRateCents,
    standardDepositCents: config.standardDepositCents(tool),
    dailyCents: tool.listedRateCents,
    blurb: tool.blurb
  }));
}

function listBorrowers() {
  return config.BORROWERS.map((borrower) => ({ ...borrower }));
}

function listCarePlans() {
  return config.CARE_CATALOG.map((care) => ({
    ...care,
    billingUnit: config.careCoverage(care) === 'whole_loan' ? 'loan' : 'day'
  }));
}

function getDeskInfo() {
  return { ...config.DESK };
}

function formatMoneySafe(cents) {
  return formatMoney(cents);
}

module.exports = { listTools, listBorrowers, listCarePlans, getDeskInfo, formatMoney: formatMoneySafe };
