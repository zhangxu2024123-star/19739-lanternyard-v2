'use strict';
/*
 * Lanternyard v2.0 pricing/validation engine (ALTERNATIVE variant).
 *
 * This module is the alternative implementation's own engine: request
 * validation is the shared v2.0 rule set, while quoteV2 below is written as a
 * line-first map/reduce pipeline (price lines -> flatten care -> aggregate ->
 * rewards) rather than the reference's imperative accumulators. It is pure:
 * no clock, no store, no mutable module state. The v1.4 quote path stays in
 * pricing.js and is untouched.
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


/**
 * Alternative v2.0 pricing engine: line-first map/reduce pipeline.
 * Pure: outputs depend only on memberId and the request object.
 */
function quoteV2(memberId, request) {
  const v = validateV2Request(memberId, request);
  const { member, req } = v;

  // 1. Price every tool line on its own; collect its per-tool / per-day care lines.
  const priced = v.lines.map((line) => {
    const rateCents = line.tool.listedRateCents;
    const lineRental = rateCents * line.nights;
    const savings = discountFor(member, req, lineRental);
    const care = line.sharedPerTool.concat(line.ownCare)
      .map((id) => config.findCare(id))
      .filter((c) => config.careCoverage(c) === 'per_tool')
      .map((c) => ({
        kind: 'care', toolId: line.tool.id, careId: c.id, label: c.label,
        days: line.nights, feeCents: c.feeCents, amountCents: c.feeCents * line.nights
      }));
    return {
      tool: {
        toolId: line.tool.id, from: line.from, to: line.to, nights: line.nights,
        rateCents, rentalCents: lineRental, discountPercent: savings.percent, discountCents: savings.cents
      },
      care
    };
  });

  const tools = priced.map((entry) => entry.tool);

  // 2. Flatten line care, then append whole-loan care exactly once (first line).
  const perToolCareLines = priced.reduce((acc, entry) => acc.concat(entry.care), []);
  const wholeLoanLines = v.wholeLoan.map((id) => {
    const care = config.findCare(id);
    return {
      kind: 'care', toolId: v.lines[0].tool.id, careId: id, label: care.label,
      days: 1, feeCents: care.feeCents, amountCents: care.feeCents
    };
  });
  const careLines = perToolCareLines.concat(wholeLoanLines);

  // 3. Aggregate the priced lines.
  const add = (pick) => priced.reduce((acc, entry) => acc + pick(entry.tool), 0);
  const rentalCents = add((tool) => tool.rentalCents);
  const discountCents = add((tool) => tool.discountCents);
  const careCents = careLines.reduce((acc, careLine) => acc + careLine.amountCents, 0);
  const discountPercent = tools.length ? tools[0].discountPercent : 0;
  const depositCents = req.deposit === 'none'
    ? 0
    : v.lines.reduce((acc, line) => acc + config.standardDepositCents(line.tool), 0);

  // 4. Rewards come only from the discounted, post-redemption rental charge.
  const rentalAfterDiscount = rentalCents - discountCents;
  let redeemed;
  try {
    redeemed = resolveRedemption(v.pointsRequested, v.pointsBalance, rentalAfterDiscount, REDEMPTION_PERCENT);
  } catch (err) {
    if (err && err.code === 'E_POINTS') throw new DeskError('E_POINTS', 'not enough reward points for this redemption');
    throw err;
  }
  const chargedRentalCents = rentalAfterDiscount - redeemed.cents;

  // 5. Booking-level envelope (first tool/window fallback as in the spec).
  const sortedFrom = tools.map((t) => t.from).slice().sort();
  const sortedTo = tools.map((t) => t.to).slice().sort();
  const from = v.basket ? (v.topHasRange ? v.topFrom : sortedFrom[0]) : tools[0].from;
  const to = v.basket ? (v.topHasRange ? v.topTo : sortedTo[sortedTo.length - 1]) : tools[0].to;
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
    discountPercent,
    discountCents,
    careCents,
    depositCents,
    pointsRequested: v.pointsRequested,
    pointsRedeemed: redeemed.points,
    pointsRedeemCents: redeemed.cents,
    pointsEarned: pointsEarned(chargedRentalCents),
    totalCents: chargedRentalCents + careCents + depositCents,
    lines: careLines,
    tools
  };
}

module.exports = { quoteV2, validateV2Request, normalizeCare, MAX_RENTAL_DAYS, MAX_BASKET_LINES, LOYALTY_PERCENT };
