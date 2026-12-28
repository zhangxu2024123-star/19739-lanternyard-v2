'use strict';
// Public read-side queries over the static desk configuration.
const config = require('./config');

function listTools() {
  return config.TOOLS.map((tool) => ({
    id: tool.id,
    name: tool.name,
    category: tool.category,
    listedRateCents: tool.listedRateCents,
    standardDepositCents: config.standardDepositCents(tool),
    blurb: tool.blurb
  }));
}

function listBorrowers() {
  return config.BORROWERS.map((borrower) => ({ ...borrower }));
}

function listCarePlans() {
  return config.CARE_CATALOG.map((care) => ({ ...care }));
}

function getDeskInfo() {
  return { ...config.DESK };
}

module.exports = { listTools, listBorrowers, listCarePlans, getDeskInfo };
