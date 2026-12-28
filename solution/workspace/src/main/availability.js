'use strict';
// Availability rules. Intervals are half-open [from, to) on calendar days.
const config = require('./config');

const BLOCKING_STATES = Object.freeze(['checked_out', 'reserved']);

function overlaps(aFrom, aTo, bFrom, bTo) {
  return config.parseDay(aFrom) < config.parseDay(bTo) && config.parseDay(bFrom) < config.parseDay(aTo);
}

function isBlocking(loan) {
  return !!loan && BLOCKING_STATES.includes(loan.state);
}

/** Loans that currently hold their tool and block overlapping reservations. */
function holdingLoans(loans) {
  return loans.filter(isBlocking);
}

function conflictsFor(loans, from, to, options) {
  const opts = options || {};
  return holdingLoans(loans).filter((loan) => {
    if (opts.toolId && loan.toolId !== opts.toolId) return false;
    return overlaps(loan.from, loan.to, from, to);
  });
}

/** True when the tool has no holding loan overlapping [from, to). */
function isToolAvailable(loans, toolId, from, to) {
  return !holdingLoans(loans).some((loan) => loan.toolId === toolId && overlaps(loan.from, loan.to, from, to));
}

/** Count of loans that currently occupy the borrower across [from, to). */
function borrowerLoad(loans, memberId, from, to) {
  return holdingLoans(loans).filter((loan) => loan.memberId === memberId && overlaps(loan.from, loan.to, from, to)).length;
}

module.exports = { overlaps, isBlocking, holdingLoans, conflictsFor, isToolAvailable, borrowerLoad, BLOCKING_STATES };
