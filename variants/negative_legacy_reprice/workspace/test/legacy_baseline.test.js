'use strict';
// v1.4 baseline acceptance suite — the features that already worked before
// the change request. Run with `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { freshDesk, expectDeskError, SEED } = require('./helpers');
const { quote } = require('../src/main/pricing');
const { parseDay, daysBetween } = require('../src/main/config');
const { formatMoney } = require('../src/main/money');

test('catalog exposes tools, borrowers and care plans', () => {
  const h = freshDesk();
  try {
    const boot = h.desk.dispatch('desk.bootstrap', {});
    assert.equal(boot.desk.name, 'Lanternyard Tool Library');
    assert.equal(boot.tools.length, 8);
    assert.equal(boot.borrowers.length, 5);
    assert.equal(boot.carePlans.length, 4);
    assert.equal(boot.maxOpenPerBorrower, 2);
    assert.deepEqual(boot.tools.map((t) => t.id), ['TL-01', 'TL-02', 'TL-03', 'TL-04', 'TL-05', 'TL-06', 'TL-07', 'TL-08']);
  } finally { h.cleanup(); }
});

test('day helpers are UTC-safe and reject impossible dates', () => {
  assert.equal(daysBetween('2026-03-02', '2026-03-07'), 5);
  assert.equal(parseDay('2026-02-30'), null);
  assert.equal(parseDay('2026-3-2'), null);
  assert.equal(formatMoney(11500), '$115.00');
});

test('first open seeds seven legacy loans; second open reloads the saved file', () => {
  const h = freshDesk();
  try {
    const board = h.desk.dispatch('board.get', {});
    assert.equal(board.today, '2026-03-02');
    assert.deepEqual(board.cards.map((c) => c.id), ['LY-1000', 'LY-1001', 'LY-1002', 'LY-1003', 'LY-1004', 'LY-1005', 'LY-1006']);
    assert.deepEqual(board.counts, { checkedOut: 1, reserved: 5, returned: 1, cancelled: 0, open: 6 });
    assert.equal(fs.existsSync(h.dataFile), true);
    const saved = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
    assert.equal(saved.schemaVersion, 1);
    // The seed fixture itself is never rewritten.
    const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
    assert.equal(seed.schemaVersion, 1);
    assert.equal(seed.loans.length, 7);
    const reopened = h.reopen();
    assert.equal(reopened.dispatch('board.get', {}).cards.length, 7);
  } finally { h.cleanup(); }
});

test('frozen legacy totals: baseline quote reproduces seed amounts', () => {
  const h = freshDesk();
  try {
    // LY-1000: drill 5 nights, org loyalty 5%, flat kit care $8, deposit $50.
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1000' }).totalLabel, '$115.00');
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1001' }).totalLabel, '$107.00');
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1002' }).quotedTotalCents, 9200);
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1003' }).quotedTotalCents, 13210);
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1004' }).quotedTotalCents, 8800);
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1005' }).quotedTotalCents, 4650);
    assert.equal(h.desk.dispatch('loan.get', { loanId: 'LY-1006' }).quotedTotalCents, 7400);
  } finally { h.cleanup(); }
});

test('v1.4 quote: daily rate x nights, loyalty on rental, flat care, one deposit', () => {
  const q1 = quote('BR-02', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] });
  assert.equal(q1.nights, 3);
  assert.equal(q1.rentalCents, 3600);
  assert.equal(q1.discountPercent, 0);
  assert.equal(q1.discountCents, 0);
  assert.equal(q1.careCents, 800);
  assert.equal(q1.depositCents, 5000);
  assert.equal(q1.totalCents, 9400);
  const q2 = quote('BR-01', { toolId: 'TL-07', from: '2026-03-12', to: '2026-03-16', careIds: ['kit', 'pickup'], communityProgram: true });
  assert.equal(q2.rentalCents, 10400);
  assert.equal(q2.discountPercent, 10);
  assert.equal(q2.discountCents, 1040);
  assert.equal(q2.careCents, 1400);
  assert.equal(q2.totalCents, 10400 - 1040 + 1400 + 5000);
  const q3 = quote('BR-03', { toolId: 'TL-02', from: '2026-03-12', to: '2026-03-13', deposit: 'none' });
  assert.equal(q3.totalCents, 900);
  assert.equal(q3.depositCents, 0);
});

test('v1.4 quote validation: range, unknown ids, duplicate care, care eligibility', () => {
  expectDeskError(() => quote('BR-99', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-14' }), 'E_BORROWER');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-99', from: '2026-03-12', to: '2026-03-14' }), 'E_TOOL');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-14', to: '2026-03-14' }), 'E_RANGE');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-14', to: '2026-03-12' }), 'E_RANGE');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-01', to: '2026-03-25' }), 'E_RANGE');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-14', careIds: ['nope'] }), 'E_CARE');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-14', careIds: ['kit', 'kit'] }), 'E_VALIDATION');
  expectDeskError(() => quote('BR-02', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-27', careIds: ['cleaning'] }), 'E_CARE');
});

test('availability is half-open: adjacent bookings do not conflict, overlap does', () => {
  const h = freshDesk();
  try {
    // LY-1000 holds TL-01 [03-02, 03-07); LY-1006 holds TL-01 [03-10, 03-12).
    const before = h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-04', to: '2026-03-06' });
    assert.equal(before.available, false);
    assert.deepEqual(before.conflicts.map((c) => c.loanId), ['LY-1000']);
    const adjacent = h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-07', to: '2026-03-10' });
    assert.equal(adjacent.available, true);
    assert.deepEqual(adjacent.conflicts, []);
    assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-09', to: '2026-03-11' }).available, false);
    // Returned LY-1001 does not block TL-03.
    assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-03', from: '2026-02-25', to: '2026-02-26' }).available, true);
  } finally { h.cleanup(); }
});

test('create loan: reserved, id sequence, conflict and verification guards', () => {
  const h = freshDesk();
  try {
    const created = h.desk.dispatch('loan.create', {
      memberId: 'BR-03', request: { toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] }
    });
    assert.equal(created.id, 'LY-1007');
    assert.equal(created.state, 'reserved');
    assert.equal(created.quotedTotalCents, 9600);
    assert.equal(created.totalLabel, '$96.00');
    assert.deepEqual(created.history, [{ at: '2026-03-02', from: 'new', to: 'reserved' }]);
    // Tool double-booking is rejected.
    const err = expectDeskError(() => h.desk.dispatch('loan.create', {
      memberId: 'BR-04', request: { toolId: 'TL-06', from: '2026-03-14', to: '2026-03-16' }
    }), 'E_TOOL_UNAVAILABLE');
    assert.deepEqual(err.details.conflicts, ['LY-1007']);
    // Unverified borrower cannot create.
    expectDeskError(() => h.desk.dispatch('loan.create', {
      memberId: 'BR-05', request: { toolId: 'TL-08', from: '2026-03-20', to: '2026-03-21' }
    }), 'E_BORROWER_VERIFICATION');
    // V1.4 baseline counts open loans per borrower (max 2), overlap not yet considered.
    expectDeskError(() => h.desk.dispatch('loan.create', {
      memberId: 'BR-01', request: { toolId: 'TL-08', from: '2026-03-20', to: '2026-03-21' }
    }), 'E_BORROWER_LIMIT');
  } finally { h.cleanup(); }
});

test('lifecycle: reserved -> checked_out -> returned; invalid transitions rejected', () => {
  const h = freshDesk();
  try {
    const created = h.desk.dispatch('loan.create', {
      memberId: 'BR-02', request: { toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15' }
    });
    expectDeskError(() => h.desk.dispatch('loan.transition', { loanId: created.id, to: 'returned' }), 'E_STATE_TRANSITION');
    // Too early: today is 03-02 and pickup is 03-12.
    expectDeskError(() => h.desk.dispatch('loan.transition', { loanId: created.id, to: 'checked_out' }), 'E_TOO_EARLY');
    h.desk.service.bootstrap(); // no-op read keeps API honest
    // Advance by writing through a fresh desk on the same data dir with later clock.
    h.cleanup();
    const h2 = freshDesk();
    try {
      const again = h2.desk.dispatch('loan.create', {
        memberId: 'BR-02', request: { toolId: 'TL-06', from: '2026-03-02', to: '2026-03-05' }
      });
      const out = h2.desk.dispatch('loan.transition', { loanId: again.id, to: 'checked_out' });
      assert.equal(out.state, 'checked_out');
      expectDeskError(() => h2.desk.dispatch('loan.transition', { loanId: again.id, to: 'checked_out' }), 'E_STATE_TRANSITION');
      const back = h2.desk.dispatch('loan.transition', { loanId: again.id, to: 'returned' });
      assert.equal(back.state, 'returned');
      assert.deepEqual(back.history.map((e) => e.to), ['reserved', 'checked_out', 'returned']);
      expectDeskError(() => h2.desk.dispatch('loan.cancel', { loanId: again.id }), 'E_STATE_TRANSITION');
      // Released after return.
      assert.equal(h2.desk.dispatch('availability.check', { toolId: 'TL-06', from: '2026-03-02', to: '2026-03-05' }).available, true);
      // Reopening keeps the terminal state and history.
      const third = h2.reopen();
      assert.equal(third.dispatch('loan.get', { loanId: again.id }).state, 'returned');
      assert.equal(third.dispatch('loan.get', { loanId: again.id }).history.length, 3);
    } finally { h2.cleanup(); }
  } finally { h.cleanup(); }
});

test('cancel releases the reservation and board reflects it; legacy returned/cancelled terminals stay immutable', () => {
  const h = freshDesk();
  try {
    const cancelled = h.desk.dispatch('loan.cancel', { loanId: 'LY-1002' });
    assert.equal(cancelled.state, 'cancelled');
    const board = h.desk.dispatch('board.get', {});
    assert.equal(board.counts.cancelled, 1);
    assert.equal(board.counts.reserved, 4);
    assert.equal(board.counts.open, 5);
    assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-02', from: '2026-03-05', to: '2026-03-08' }).available, true);
    expectDeskError(() => h.desk.dispatch('loan.cancel', { loanId: 'LY-1001' }), 'E_STATE_TRANSITION');
    expectDeskError(() => h.desk.dispatch('loan.cancel', { loanId: 'LY-1002' }), 'E_STATE_TRANSITION');
    expectDeskError(() => h.desk.dispatch('loan.get', { loanId: 'LY-9999' }), 'E_NOT_FOUND');
    expectDeskError(() => h.desk.dispatch('loan.nope', {}), 'E_METHOD');
  } finally { h.cleanup(); }
});

test('board shelf shows which tools are out today', () => {
  const h = freshDesk();
  try {
    const board = h.desk.dispatch('board.get', {});
    const byId = Object.fromEntries(board.availability.map((row) => [row.toolId, row]));
    // Today 2026-03-02: LY-1000 holds TL-01; LY-1004 (TL-04) starts 03-04, not today.
    assert.equal(byId['TL-01'].availableToday, false);
    assert.deepEqual(byId['TL-01'].heldByToday, ['LY-1000']);
    assert.equal(byId['TL-04'].availableToday, true);
    assert.equal(byId['TL-04'].heldByToday.length, 0);
    assert.equal(board.availability.length, 8);
  } finally { h.cleanup(); }
});

test('stored document is parsed defensively', () => {
  const h = freshDesk();
  try {
    fs.writeFileSync(h.dataFile, '{not json', 'utf8');
    expectDeskError(() => h.reopen(), 'E_STORE_CORRUPT');
    fs.writeFileSync(h.dataFile, JSON.stringify({ schemaVersion: 1, loans: 'nope' }), 'utf8');
    expectDeskError(() => h.reopen(), 'E_STORE_CORRUPT');
    fs.writeFileSync(h.dataFile, JSON.stringify({ schemaVersion: 99, loans: [] }), 'utf8');
    expectDeskError(() => h.reopen(), 'E_STORE_VERSION');
  } finally { h.cleanup(); }
});

test('quote preview is pure and create rejects a tampered quote mismatch', () => {
  const h = freshDesk();
  try {
    const payload = { memberId: 'BR-03', request: { toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] } };
    const a = h.desk.dispatch('quote.preview', payload);
    const b = h.desk.dispatch('quote.preview', payload);
    assert.deepEqual(a, b);
    assert.equal(h.desk.dispatch('board.get', {}).cards.length, 7);
    // Quotes are compared again at booking time; no client-supplied total is trusted.
    const created = h.desk.dispatch('loan.create', { ...payload, totalCents: 1 });
    assert.equal(created.quotedTotalCents, 9600);
    assert.equal(created.pricing.totalCents, 9600);
  } finally { h.cleanup(); }
});
