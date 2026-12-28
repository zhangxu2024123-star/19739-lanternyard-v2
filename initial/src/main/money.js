'use strict';
// Integer-cent helpers. Every amount that crosses a module boundary is a
// whole number of cents; floats are never stored.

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

module.exports = { assertCents, formatMoney, percentOff };
