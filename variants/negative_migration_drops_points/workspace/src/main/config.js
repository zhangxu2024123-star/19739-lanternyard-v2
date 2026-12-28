'use strict';
// Static domain configuration — v1.4 baseline.
// All money values are integer cents. Durations are in whole days.

const DESK = Object.freeze({
  name: 'Lanternyard Tool Library',
  deskLabel: 'Front Desk',
  branch: '02-Wharf Lane',
  // Dates are plain calendar days "YYYY-MM-DD" interpreted as UTC midnight.
  today: '2026-03-02',
  horizonDays: 60,
  // v2.0 desk policy surface (read-only copy for clients).
  policyVersion: '2.0',
  policy: Object.freeze({
    schemaVersion: 2,
    careBilling: 'per_day',
    wholeLoanCare: Object.freeze(['latewaiver']),
    returnGracePolicy: 'refundable_deposit_kept',
    loyaltyPercent: 5,
    communityPercent: 5,
    rewards: Object.freeze({ pointsPerDollarCharged: 1, centsPerPoint: 1, maxRedemptionPercent: 50, earnOn: 'rental_after_discounts_and_redemption', creditOn: 'checkout', refundWindow: 'reserved_cancelled' }),
    overlapLimitPerMember: 2
  })
});

const DEPOSIT_MODES = Object.freeze(['none', 'standard']);

// A borrower may not hold more than this many OPEN (checked out, not yet
// returned) loans at once in the baseline. New policy is requested separately.
const MAX_OPEN_PER_BORROWER = 2;

const TOOLS = Object.freeze([
  Object.freeze({
    id: 'TL-01', name: 'Cordless Drill 18V', category: 'power',
    listedRateCents: 1200, replacementCents: 18000, serviceDays: 21,
    blurb: 'Brushless driver with two battery packs.'
  }),
  Object.freeze({
    id: 'TL-02', name: 'Random Orbit Sander', category: 'power',
    listedRateCents: 900, replacementCents: 12000, serviceDays: 21,
    blurb: 'Five-inch palm sander for finishing work.'
  }),
  Object.freeze({
    id: 'TL-03', name: 'Tile Saw 7-inch', category: 'wet',
    listedRateCents: 1600, replacementCents: 26000, serviceDays: 14,
    blurb: 'Wet-cutting benchtop saw with stand.'
  }),
  Object.freeze({
    id: 'TL-04', name: 'Rotary Hammer', category: 'power',
    listedRateCents: 1900, replacementCents: 32000, serviceDays: 14,
    blurb: 'Concrete and masonry drilling.'
  }),
  Object.freeze({
    id: 'TL-05', name: 'Pressure Washer 1800W', category: 'wet',
    listedRateCents: 1500, replacementCents: 28000, serviceDays: 14,
    blurb: 'Outdoor cleaning, patio and siding.'
  }),
  Object.freeze({
    id: 'TL-06', name: 'Drywall Lift', category: 'heavy',
    listedRateCents: 2200, replacementCents: 42000, serviceDays: 7,
    // Heavy lifts carry a smaller standard deposit than the rest of the shelf.
    standardDepositCents: 2200,
    blurb: 'One-person panel lift for ceilings.'
  }),
  Object.freeze({
    id: 'TL-07', name: 'Inverter Generator 2kW', category: 'heavy',
    listedRateCents: 2600, replacementCents: 68000, serviceDays: 7,
    blurb: 'Quiet generator for market stalls.'
  }),
  Object.freeze({
    id: 'TL-08', name: 'Carpet Cleaner', category: 'wet',
    listedRateCents: 1400, replacementCents: 30000, serviceDays: 14,
    blurb: 'Upright hot-water extractor.'
  })
]);

// Seeded, explicitly fictional borrowers. No real people or contact details.
const BORROWERS = Object.freeze([
  Object.freeze({ id: 'BR-01', name: 'Alder Mews Cooperative', kind: 'organization', verified: true }),
  Object.freeze({ id: 'BR-02', name: 'Noor Halden', kind: 'individual', verified: true }),
  Object.freeze({ id: 'BR-03', name: 'Tobias Imani', kind: 'individual', verified: true }),
  Object.freeze({ id: 'BR-04', name: 'Quay Street Allotments', kind: 'organization', verified: true }),
  Object.freeze({ id: 'BR-05', name: 'Priya Masood', kind: 'individual', verified: false })
]);

// Flat v1.4 care plan catalogue. One fee covers the whole loan, any length.
const CARE_CATALOG = Object.freeze([
  Object.freeze({ id: 'kit', label: 'Safety kit bundle', feeCents: 800, maxDays: 14, coverage: 'per_tool' }),
  Object.freeze({ id: 'pickup', label: 'Pickup and return cart', feeCents: 600, maxDays: 14, coverage: 'per_tool' }),
  Object.freeze({ id: 'cleaning', label: 'Heavy cleaning after use', feeCents: 900, maxDays: 14, coverage: 'per_tool' }),
  Object.freeze({ id: 'latewaiver', label: 'Late-return waiver', feeCents: 700, maxDays: 3650, coverage: 'whole_loan' })
]);

const DAY_MS = 86400000;
const DEFAULT_STANDARD_DEPOSIT_CENTS = 5000;
const SCHEMA_VERSION = 2;
const POINT_ACCRUAL_PERCENT = 1; // legacy display alias; actual rule: 1 point per $1 charged
const POINT_REDEMPTION_CENTS = 1; // one point = one cent of rental credit
const MAX_REDEMPTION_PERCENT = 50;
const MAX_BASKET_LINES = 8;
const OVERLAP_LIMIT_PER_MEMBER = 2;

function assertPositiveCents(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label || 'amount'} must be a positive integer number of cents`);
  }
  return value;
}

function standardDepositCents(tool) {
  if (tool && Number.isSafeInteger(tool.standardDepositCents) && tool.standardDepositCents >= 0) {
    return tool.standardDepositCents;
  }
  return DEFAULT_STANDARD_DEPOSIT_CENTS;
}

function careCoverage(care) {
  return care && care.coverage === 'whole_loan' ? 'whole_loan' : 'per_tool';
}

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10));
  const back = new Date(ms).toISOString().slice(0, 10);
  return back === value ? ms : null;
}

function formatDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  return Math.round((parseDay(to) - parseDay(from)) / DAY_MS);
}

function findTool(id) {
  return TOOLS.find((t) => t.id === id) || null;
}

function findBorrower(id) {
  return BORROWERS.find((b) => b.id === id) || null;
}

function findCare(id) {
  return CARE_CATALOG.find((c) => c.id === id) || null;
}

module.exports = {
  DESK, DEPOSIT_MODES, MAX_OPEN_PER_BORROWER, TOOLS, BORROWERS, CARE_CATALOG,
  DAY_MS, DEFAULT_STANDARD_DEPOSIT_CENTS, standardDepositCents,
  careCoverage, assertPositiveCents, POINT_ACCRUAL_PERCENT, POINT_REDEMPTION_CENTS, MAX_REDEMPTION_PERCENT,
  MAX_BASKET_LINES, OVERLAP_LIMIT_PER_MEMBER, SCHEMA_VERSION,
  parseDay, formatDay, daysBetween, findTool, findBorrower, findCare
};
