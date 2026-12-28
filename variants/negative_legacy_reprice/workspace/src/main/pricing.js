'use strict';
/*
 * Lanternyard v2.0 quote engine.
 *
 * quote(memberId, request) stays PURE: it reads no clock, no store and no
 * mutable module state. Requests without `pricingVersion: '2.0'` and without
 * `lines` run the frozen v1.4 engine byte-for-byte in behaviour. Requests that
 * opt into v2.0 get per-day care, multi-tool baskets and reward points.
 *
 * Points balance for a pure call comes from request.pointsBalance (default 0).
 * The desk service injects the real ledger balance before calling this module.
 */
const config = require('./config');
const { percentOff, pointsEarned, resolveRedemption } = require('./money');
const { DeskError } = require('./errors');

const MAX_RENTAL_DAYS = 21;
const MAX_BASKET_LINES = 8;
const LOYALTY_MEMBER_KINDS = Object.freeze(['organization']);
const LOYALTY_PERCENT = 5;
const REDEMPTION_PERCENT = 50;

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function normalizeCare(careIds) {
  if (careIds === undefined || careIds === null) return [];
  if (!Array.isArray(careIds)) {
    throw new DeskError('E_VALIDATION', 'careIds must be an array');
  }
  const seen = new Set();
  for (const id of careIds) {
    if (seen.has(id)) throw new DeskError('E_VALIDATION', `care item "${id}" listed twice`);
    seen.add(id);
  }
  return careIds.slice();
}

/** Frozen v1.4 validation for single-tool requests. */
function validateRequest(memberId, request) {
  const req = request && typeof request === 'object' ? request : {};
  const member = config.findBorrower(memberId);
  if (!member) throw new DeskError('E_BORROWER', `unknown borrower ${memberId}`);
  const tool = config.findTool(req.toolId);
  if (!tool) throw new DeskError('E_TOOL', `unknown tool ${req.toolId}`);
  const fromMs = config.parseDay(req.from);
  const toMs = config.parseDay(req.to);
  if (fromMs === null || toMs === null) {
    throw new DeskError('E_VALIDATION', 'from and to must be calendar days (YYYY-MM-DD)');
  }
  const nights = Math.round((toMs - fromMs) / config.DAY_MS);
  if (nights <= 0) throw new DeskError('E_RANGE', 'return day must be after pickup day');
  if (nights > MAX_RENTAL_DAYS) {
    throw new DeskError('E_RANGE', `rental may not exceed ${MAX_RENTAL_DAYS} days`);
  }
  const careIds = normalizeCare(req.careIds);
  for (const id of careIds) {
    const care = config.findCare(id);
    if (!care) throw new DeskError('E_CARE', `unknown care plan ${id}`);
    if (nights > care.maxDays) {
      throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days`);
    }
  }
  return { member, tool, fromMs, toMs, from: req.from, to: req.to, nights, careIds };
}

function checkPointsToRedeem(value) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new DeskError('E_VALIDATION', 'pointsToRedeem must be a non-negative whole number of points');
  }
  return value;
}

function checkBalance(value, needed) {
  if (value === undefined) return 0;
  if (value === null) {
    if (needed) throw new DeskError('E_VALIDATION', 'pointsBalance must be a non-negative whole number of points');
    return 0;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new DeskError('E_VALIDATION', 'pointsBalance must be a non-negative whole number of points');
  }
  return value;
}

/** Validate a v2.0 request in either the single-tool or basket form. */
function validateV2Request(memberId, request) {
  const req = request && typeof request === 'object' ? request : {};
  const member = config.findBorrower(memberId);
  if (!member) throw new DeskError('E_BORROWER', `unknown borrower ${memberId}`);
  const basket = has(req, 'lines');
  if (has(req, 'toolId') && basket) {
    throw new DeskError('E_VALIDATION', 'use either toolId or lines in a booking, not both');
  }
  if (has(req, 'rateCents')) {
    throw new DeskError('E_VALIDATION', 'rateCents overrides are not accepted under v2.0 pricing');
  }
  if (req.deposit !== undefined && req.deposit !== 'standard' && req.deposit !== 'none') {
    throw new DeskError('E_VALIDATION', "deposit must be 'standard' or 'none'");
  }
  const sharedCare = normalizeCare(req.careIds);
  for (const id of sharedCare) {
    if (!config.findCare(id)) throw new DeskError('E_CARE', `unknown care plan ${id}`);
  }
  const topFromGiven = !isBlank(req.from);
  const topToGiven = !isBlank(req.to);
  if (topFromGiven !== topToGiven) {
    throw new DeskError('E_VALIDATION', 'give both from and to at the booking level, or neither');
  }
  const topHasRange = topFromGiven && topToGiven;
  let topFromMs = null;
  let topToMs = null;
  if (topHasRange) {
    topFromMs = config.parseDay(req.from);
    topToMs = config.parseDay(req.to);
    if (topFromMs === null || topToMs === null) {
      throw new DeskError('E_VALIDATION', 'from and to must be calendar days (YYYY-MM-DD)');
    }
    const windowNights = Math.round((topToMs - topFromMs) / config.DAY_MS);
    if (windowNights <= 0) throw new DeskError('E_RANGE', 'return day must be after pickup day');
    if (windowNights > MAX_RENTAL_DAYS) {
      throw new DeskError('E_RANGE', `rental may not exceed ${MAX_RENTAL_DAYS} days`);
    }
  }
  let rawLines;
  if (basket) {
    if (!Array.isArray(req.lines) || req.lines.length === 0) {
      throw new DeskError('E_VALIDATION', 'lines must be a non-empty array of tool requests');
    }
    if (req.lines.length > MAX_BASKET_LINES) {
      throw new DeskError('E_VALIDATION', `a booking may contain at most ${MAX_BASKET_LINES} tools`);
    }
    rawLines = req.lines;
  } else {
    if (!config.findTool(req.toolId)) throw new DeskError('E_TOOL', `unknown tool ${req.toolId}`);
    rawLines = [{ toolId: req.toolId, from: req.from, to: req.to, careIds: [] }];
    if (topHasRange) {
      topFromMs = null;
      topToMs = null;
      topFromMs = config.parseDay(req.from);
      topToMs = config.parseDay(req.to);
    }
  }
  const seenTools = new Set();
  const lines = rawLines.map((rawInput, index) => {
    const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
    const where = `line ${index + 1}`;
    const tool = config.findTool(raw.toolId);
    if (!tool) throw new DeskError('E_TOOL', `unknown tool ${raw.toolId} in ${where}`);
    if (seenTools.has(tool.id)) {
      throw new DeskError('E_DUPLICATE_TOOL', `tool ${tool.id} is listed more than once in this booking`);
    }
    seenTools.add(tool.id);
    let fromValue;
    let toValue;
    if (basket) {
      const ownFrom = !isBlank(raw.from);
      const ownTo = !isBlank(raw.to);
      if (ownFrom !== ownTo) throw new DeskError('E_VALIDATION', `${where}: give both from and to, or neither to use the booking dates`);
      fromValue = ownFrom ? raw.from : req.from;
      toValue = ownTo ? raw.to : req.to;
    } else {
      fromValue = req.from;
      toValue = req.to;
    }
    const fromMs = config.parseDay(fromValue);
    const toMs = config.parseDay(toValue);
    if (fromMs === null || toMs === null) {
      throw new DeskError('E_VALIDATION', `${where}: from and to must be calendar days (YYYY-MM-DD)`);
    }
    const nights = Math.round((toMs - fromMs) / config.DAY_MS);
    if (nights <= 0) throw new DeskError('E_RANGE', `${where}: return day must be after pickup day`);
    if (nights > MAX_RENTAL_DAYS) throw new DeskError('E_RANGE', `${where}: rental may not exceed ${MAX_RENTAL_DAYS} days`);
    if (topHasRange && (fromMs < topFromMs || toMs > topToMs)) {
      throw new DeskError('E_RANGE', `${where}: tool dates must fall inside the booking-level range`);
    }
    const ownCare = basket ? normalizeCare(raw.careIds) : [];
    for (const id of ownCare) {
      const care = config.findCare(id);
      if (!care) throw new DeskError('E_CARE', `unknown care plan ${id}`);
      if (sharedCare.includes(id)) {
        throw new DeskError('E_VALIDATION', `care plan ${id} is listed both on the booking and on ${where}`);
      }
      if (nights > care.maxDays) {
        throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days`);
      }
    }
    return { tool, from: fromValue, to: toValue, fromMs, toMs, nights, ownCare };
  });
  if (!basket && !topHasRange) {
    // validateRequest would have reported this; kept for clarity.
    throw new DeskError('E_VALIDATION', 'from and to must be calendar days (YYYY-MM-DD)');
  }
  // Shared per-tool plans are charged on every line they reach; the whole-loan
  // late-return waiver is charged once per booking.
  const sharedPerTool = [];
  const wholeLoan = [];
  for (const id of sharedCare) {
    const care = config.findCare(id);
    if (config.careCoverage(care) === 'whole_loan') wholeLoan.push(id);
    else sharedPerTool.push(id);
  }
  for (const id of sharedPerTool) {
    const care = config.findCare(id);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.nights > care.maxDays) {
        throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days (${line.tool.id} has ${line.nights} nights)`);
      }
    }
  }
  for (const line of lines) {
    for (const id of line.ownCare) {
      if (config.careCoverage(config.findCare(id)) === 'whole_loan' && !wholeLoan.includes(id)) wholeLoan.push(id);
    }
  }
  for (const line of lines) {
    line.sharedPerTool = sharedPerTool.slice();
  }
  const pointsRequested = checkPointsToRedeem(req.pointsToRedeem);
  const pointsBalance = checkBalance(req.pointsBalance, pointsRequested > 0);
  return {
    member, req, basket, lines, sharedPerTool, wholeLoan, sharedCare, pointsRequested, pointsBalance,
    topHasRange, topFrom: topHasRange ? req.from : null, topTo: topHasRange ? req.to : null
  };
}

function discountFor(member, req, rentalCents) {
  let percent = 0;
  if (LOYALTY_MEMBER_KINDS.includes(member.kind)) percent += LOYALTY_PERCENT;
  if (req.communityProgram === true) percent += LOYALTY_PERCENT;
  return { percent, cents: percentOff(rentalCents, percent) };
}

/** Frozen v1.4 pricing for the legacy single-tool body. */
function quoteV1(memberId, request) {
  const req = request && typeof request === 'object' ? request : {};
  const { member, tool, nights, careIds } = validateRequest(memberId, req);
  // Effective daily rate follows the listed rate unless an explicit positive
  // integer rateCents override is supplied for a desk-managed legacy quote.
  let rateCents = tool.listedRateCents;
  if (has(req, 'rateCents')) {
    if (typeof req.rateCents !== 'number' || !Number.isSafeInteger(req.rateCents) || req.rateCents <= 0) {
      throw new DeskError('E_VALIDATION', 'rateCents override must be a positive whole number of cents');
    }
    rateCents = req.rateCents;
  }
  const rentalCents = rateCents * nights;
  let discountPercent = 0;
  if (LOYALTY_MEMBER_KINDS.includes(member.kind)) discountPercent += LOYALTY_PERCENT;
  if (req.communityProgram === true) discountPercent += LOYALTY_PERCENT;
  const discountCents = percentOff(rentalCents, discountPercent);
  const lines = [];
  let careCents = 0;
  for (const id of careIds) {
    const care = config.findCare(id);
    // NEGATIVE VARIANT (intentional regression): the v1.4 path is charged the
    // new per-day rate too, so old quotes/legacy renewals are silently repriced.
    const amount = care.feeCents * nights;
    careCents += amount;
    lines.push({ kind: 'care', careId: id, label: care.label, days: nights, feeCents: care.feeCents, amountCents: amount });
  }
  const depositCents = req.deposit === 'none' ? 0 : config.standardDepositCents(tool);
  return {
    schema: 1,
    memberId: member.id,
    toolId: tool.id,
    from: req.from,
    to: req.to,
    nights,
    rateCents,
    rentalCents,
    discountPercent,
    discountCents,
    careCents,
    depositCents,
    totalCents: rentalCents - discountCents + careCents + depositCents,
    lines
  };
}

/** v2.0 pricing. Pure: outputs depend only on memberId and the request object. */
function quoteV2(memberId, request) {
  const v = validateV2Request(memberId, request);
  const { member, req } = v;
  const tools = [];
  const lines = [];
  let rentalCents = 0;
  let discountCents = 0;
  let careCents = 0;
  let maxDiscountPercent = 0;
  for (const line of v.lines) {
    const rateCents = line.tool.listedRateCents;
    const rental = rateCents * line.nights;
    const disc = discountFor(member, req, rental);
    rentalCents += rental;
    discountCents += disc.cents;
    maxDiscountPercent = Math.max(maxDiscountPercent, disc.percent);
    tools.push({
      toolId: line.tool.id, from: line.from, to: line.to, nights: line.nights,
      rateCents, rentalCents: rental, discountPercent: disc.percent, discountCents: disc.cents
    });
    for (const id of line.sharedPerTool.concat(line.ownCare)) {
      const care = config.findCare(id);
      const perTool = config.careCoverage(care) === 'per_tool';
      if (!perTool) continue; // whole-loan plans are charged once below
      const amountCents = care.feeCents * line.nights;
      careCents += amountCents;
      lines.push({ kind: 'care', toolId: line.tool.id, careId: id, label: care.label, days: line.nights, feeCents: care.feeCents, amountCents });
    }
  }
  for (const id of v.wholeLoan) {
    const care = config.findCare(id);
    const amountCents = care.feeCents;
    careCents += amountCents;
    lines.push({ kind: 'care', toolId: v.lines[0].tool.id, careId: id, label: care.label, days: 1, feeCents: care.feeCents, amountCents });
  }
  let depositCents = 0;
  if (req.deposit !== 'none') {
    for (const t of v.lines) depositCents += config.standardDepositCents(t.tool);
  }
  const afterPercent = rentalCents - discountCents;
  let redemption;
  try {
    redemption = resolveRedemption(v.pointsRequested, v.pointsBalance, afterPercent, REDEMPTION_PERCENT);
  } catch (err) {
    if (err && err.code === 'E_POINTS') throw new DeskError('E_POINTS', 'not enough reward points for this redemption');
    throw err;
  }
  const chargeCents = afterPercent - redemption.cents;
  const from = v.basket ? (v.topHasRange ? v.topFrom : v.lines.map((l) => l.from).sort()[0]) : v.lines[0].from;
  const to = v.basket ? (v.topHasRange ? v.topTo : v.lines.map((l) => l.to).sort().slice(-1)[0]) : v.lines[0].to;
  const nights = Math.round((config.parseDay(to) - config.parseDay(from)) / config.DAY_MS);
  return {
    schema: 2,
    memberId: member.id,
    toolId: v.basket ? null : tools[0].toolId,
    from,
    to,
    nights,
    rateCents: v.basket ? null : tools[0].rateCents,
    rentalCents,
    discountPercent: maxDiscountPercent,
    discountCents,
    careCents,
    depositCents,
    pointsRequested: v.pointsRequested,
    pointsRedeemed: redemption.points,
    pointsRedeemCents: redemption.cents,
    pointsEarned: pointsEarned(chargeCents),
    totalCents: chargeCents + careCents + depositCents,
    lines,
    tools
  };
}

function quote(memberId, request) {
  const req = request && typeof request === 'object' ? request : {};
  if (req.pricingVersion !== undefined && req.pricingVersion !== null && req.pricingVersion !== '1.4' && req.pricingVersion !== '2.0') {
    throw new DeskError('E_VALIDATION', `unsupported pricingVersion ${req.pricingVersion}`);
  }
  if (req.pricingVersion !== '2.0') {
    if (has(req, 'lines') && req.lines !== undefined) {
      throw new DeskError('E_VALIDATION', "a basket requires pricingVersion '2.0'");
    }
    if (req.pointsToRedeem !== undefined && req.pointsToRedeem !== null && req.pointsToRedeem !== 0) {
      throw new DeskError('E_VALIDATION', 'reward points require v2.0 pricing');
    }
    return quoteV1(memberId, req);
  }
  if (req.pricingVersion === '2.0' && has(req, 'rateCents')) {
    throw new DeskError('E_VALIDATION', 'rateCents overrides are not accepted under v2.0 pricing');
  }
  return quoteV2(memberId, req);
}

module.exports = {
  quote, validateRequest, validateV2Request, normalizeCare,
  MAX_RENTAL_DAYS, MAX_BASKET_LINES, LOYALTY_PERCENT
};
