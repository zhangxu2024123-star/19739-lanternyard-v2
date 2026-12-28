'use strict';
// Integer-cent helpers. Every amount that crosses a module boundary is a
// whole number of cents; floats are never stored.
//
// v2.0 reward units (one point = one cent of rental credit):
//   earn    — 1 point per whole dollar of rental actually charged, rounded down
//   redeem  — pointsToRedeem cents off the rental charge, limited by the
//             borrower's balance and the 50% redemption cap (never care/deposit)

function assertCents(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label || 'amount'} must be a non-negative integer number of cents`);
  }
  return value;
}

// Format integer cents as a human amount, e.g. 70900 -> "$709.00".
function formatMoney(cents) {
  assertCents(cents, 'amount');
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');
  return `$${whole}.${fraction}`;
}

function percentOff(cents, percent) {
  assertCents(cents, 'amount');
  if (!Number.isSafeInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError('percent must be an integer between 0 and 100');
  }
  return Math.round((cents * percent) / 100);
}

/** Points a booking will earn once checked out: one per whole dollar charged. */
function pointsEarned(chargeCents) {
  assertCents(chargeCents, 'amount');
  return Math.floor(chargeCents / 100);
}

/**
 * Resolve a redemption request against the balance and the percentage cap.
 *   requested  whole non-negative number of points the borrower wants to use
 *   balance    whole non-negative points currently available
 *   rentalCents rental charge AFTER percentage discounts (before points)
 *   capPercent 0..100; at most 50% of the rental may be paid with points
 * Returns { points, cents } where points === cents (1 point = 1 cent).
 * Requesting more points than the balance is an error; requesting more than
 * the cap allows is clamped down to the cap.
 */
function resolveRedemption(requested, balance, rentalCents, capPercent) {
  assertCents(rentalCents, 'amount');
  if (!Number.isSafeInteger(capPercent) || capPercent < 0 || capPercent > 100) {
    throw new RangeError('capPercent must be an integer between 0 and 100');
  }
  if (requested === undefined || requested === null || requested === 0) {
    return { points: 0, cents: 0 };
  }
  if (typeof requested !== 'number' || !Number.isSafeInteger(requested) || requested < 0) {
    throw new RangeError('points to redeem must be a non-negative whole number');
  }
  const available = typeof balance === 'number' && Number.isSafeInteger(balance) && balance > 0 ? balance : 0;
  if (requested > available) {
    const err = new RangeError('requested points exceed the available balance');
    err.code = 'E_POINTS';
    throw err;
  }
  const capCents = Math.floor((rentalCents * capPercent) / 100);
  const usable = Math.min(requested, capCents);
  return { points: usable, cents: usable };
}

module.exports = { assertCents, formatMoney, percentOff, pointsEarned, resolveRedemption };
