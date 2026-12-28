'use strict';
// Loan records + state machine (v1.4 baseline).
const config = require('./config');
const { DeskError } = require('./errors');
const availability = require('./availability');

const STATES = Object.freeze(['reserved', 'checked_out', 'returned', 'cancelled']);
const TRANSITIONS = Object.freeze({
  reserved: Object.freeze(['checked_out', 'cancelled']),
  checked_out: Object.freeze(['returned', 'cancelled']),
  returned: Object.freeze([]),
  cancelled: Object.freeze([])
});

function canTransition(from, to) {
  return !!(TRANSITIONS[from] && TRANSITIONS[from].includes(to));
}

function nextLoanId(loans) {
  let max = 1000;
  for (const loan of loans) {
    const m = /^LY-(\d+)$/.exec(loan.id || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `LY-${String(max + 1).padStart(4, '0')}`;
}

function createLoan({ loans, memberId, request, quote }) {
  if (!quote || quote.schema !== 1) {
    throw new DeskError('E_VALIDATION', 'createLoan requires a v1 quote for the same request');
  }
  if (quote.memberId !== memberId || quote.toolId !== request.toolId ||
      quote.from !== request.from || quote.to !== request.to) {
    throw new DeskError('E_QUOTE_MISMATCH', 'quote does not match the request being booked');
  }
  const record = {
    schema: 1,
    id: nextLoanId(loans),
    state: 'reserved',
    memberId,
    toolId: quote.toolId,
    from: quote.from,
    to: quote.to,
    nights: quote.nights,
    careIds: Array.isArray(request.careIds) ? request.careIds.slice() : [],
    deposit: request.deposit === 'none' ? 'none' : 'standard',
    communityProgram: request.communityProgram === true,
    rateCents: quote.rateCents,
    quotedTotalCents: quote.totalCents,
    pricing: JSON.parse(JSON.stringify(quote)),
    createdAtDay: null,
    history: []
  };
  return record;
}

module.exports = { STATES, TRANSITIONS, canTransition, nextLoanId, createLoan };
