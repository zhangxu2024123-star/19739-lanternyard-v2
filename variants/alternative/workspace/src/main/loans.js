'use strict';
/*
 * Lanternyard v2.0 loan records + state machine.
 *
 * A v2.0 record is a booking: `tools` holds one priced line per tool and
 * `careItems` holds the resolved care snapshot. `toolId/from/to` mirror the
 * first / widest line for legacy readers. The persisted v2 record also keeps
 * `pricingVersion`, a deep-frozen `pricing` snapshot, the locked
 * `quotedTotalCents`, the points applied at reservation and the basket window.
 * Nothing in this module ever asks the catalogue or quote engine for a new
 * price after creation.
 */
const config = require('./config');
const { DeskError } = require('./errors');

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

function freezeDeep(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) freezeDeep(value[key]);
  }
  return value;
}

/**
 * Create a v2.0 booking record from a matching quote. The record is built
 * wholly in memory here; persistence happens once in the service.
 */
function createLoan({ loans, memberId, request, quote, schema }) {
  if (!quote || (quote.schema !== 1 && quote.schema !== 2)) {
    throw new DeskError('E_VALIDATION', 'createLoan requires a valid quote for the same request');
  }
  const keepLegacy = schema === 1;
  if (keepLegacy) {
    if (quote.schema !== 1 || quote.memberId !== memberId || quote.toolId !== request.toolId || quote.from !== request.from || quote.to !== request.to) {
      throw new DeskError('E_QUOTE_MISMATCH', 'quote does not match the request being booked');
    }
    return {
      schema: 1, id: nextLoanId(loans), state: 'reserved', memberId, toolId: quote.toolId,
      from: quote.from, to: quote.to, nights: quote.nights,
      careIds: Array.isArray(request.careIds) ? request.careIds.slice() : [],
      deposit: request.deposit === 'none' ? 'none' : 'standard',
      communityProgram: request.communityProgram === true, rateCents: quote.rateCents,
      quotedTotalCents: quote.totalCents, pricing: JSON.parse(JSON.stringify(quote)),
      createdAtDay: null, history: []
    };
  }
  if (quote.memberId !== memberId || quote.from !== request.from || quote.to !== request.to) {
    throw new DeskError('E_QUOTE_MISMATCH', 'quote does not match the request being booked');
  }
  if (!Array.isArray(quote.tools) || quote.tools.length === 0) {
    throw new DeskError('E_QUOTE_MISMATCH', 'v2.0 quotes must carry at least one priced tool line');
  }
  const snapshot = JSON.parse(JSON.stringify(quote));
  freezeDeep(snapshot);
  const first = snapshot.tools[0];
  const toolIds = snapshot.tools.map((t) => t.toolId);
  // The care snapshot is the union of the applied care lines. A whole-loan
  // waiver appears once; per-tool plans are kept with the tool they cover.
  const careItems = [];
  for (const line of snapshot.lines || []) {
    if (line.kind !== 'care') continue;
    careItems.push({ id: line.careId, toolId: line.toolId, coverage: config.careCoverage(config.findCare(line.careId)), days: line.days, feeCents: line.feeCents, amountCents: line.amountCents });
  }
  const careIds = [];
  for (const item of careItems) if (!careIds.includes(item.id)) careIds.push(item.id);
  const record = {
    schema: 2,
    id: nextLoanId(loans),
    state: 'reserved',
    memberId,
    toolId: first.toolId,
    toolIds,
    toolName: (config.findTool(first.toolId) || { name: first.toolId }).name,
    from: snapshot.from,
    to: snapshot.to,
    nights: snapshot.nights,
    // `window` is the requested booking range. Lines may be shorter.
    window: { from: snapshot.from, to: snapshot.to },
    tools: snapshot.tools.map((t) => ({ toolId: t.toolId, from: t.from, to: t.to, nights: t.nights, rateCents: t.rateCents, rentalCents: t.rentalCents })),
    careIds,
    careItems,
    deposit: request.deposit === 'none' ? 'none' : 'standard',
    communityProgram: request.communityProgram === true,
    rateCents: snapshot.rateCents,
    pricingVersion: '2.0',
    pricingLocked: true,
    quotedTotalCents: snapshot.totalCents,
    pricing: snapshot,
    points: {
      requested: snapshot.pointsRequested || 0,
      redeemed: snapshot.pointsRedeemed || 0,
      redeemCents: snapshot.pointsRedeemCents || 0,
      toEarn: snapshot.pointsEarned || 0,
      earned: 0,
      accrued: false
    },
    createdAtDay: null,
    history: []
  };
  return record;
}

module.exports = { STATES, TRANSITIONS, canTransition, nextLoanId, createLoan, freezeDeep };
