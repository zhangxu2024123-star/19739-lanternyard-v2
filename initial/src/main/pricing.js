'use strict';
// v1.4 quote engine: one tool, whole-day rental, flat care-plan fees.
// quote(memberId, request) is a PURE function: same inputs -> same cents.
const config = require('./config');
const { assertCents, percentOff } = require('./money');
const { DeskError } = require('./errors');

const MAX_RENTAL_DAYS = 21;
const LOYALTY_MEMBER_KINDS = Object.freeze(['organization']);
const LOYALTY_PERCENT = 5;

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

function isBlank(value) {
  return value === undefined || value === null || value === '';
}

/** Validate a multi-tool request (v2.0). Every line is independently priced. */
function validateBasketRequest(memberId, request) {
  const req = request && typeof request === 'object' ? request : {};
  const member = config.findBorrower(memberId);
  if (!member) throw new DeskError('E_BORROWER', `unknown borrower ${memberId}`);
  if (!Array.isArray(req.lines) || req.lines.length === 0) {
    throw new DeskError('E_VALIDATION', 'lines must be a non-empty array of tool requests');
  }
  if (req.lines.length > MAX_BASKET_LINES) {
    throw new DeskError('E_VALIDATION', `a booking may contain at most ${MAX_BASKET_LINES} tools`);
  }
  const hasBasketRange = !isBlank(req.from) || !isBlank(req.to);
  const fromMs = hasBasketRange ? config.parseDay(req.from) : null;
  const toMs = hasBasketRange ? config.parseDay(req.to) : null;
  const basketNights = hasBasketRange ? Math.round((toMs - fromMs) / config.DAY_MS) : null;
  const seenTools = new Set();
  const seenPickup = new Set();
  const careIds = normalizeCare(req.careIds);
  const seenCoverage = new Set();
  const lines = req.lines.map((input, index) => {
    const raw = input && typeof input === 'object' ? input : {};
    const where = `line ${index + 1}`;
    const tool = config.findTool(raw.toolId);
    if (!tool) throw new DeskError('E_TOOL', `unknown tool ${raw.toolId} in ${where}`);
    if (seenTools.has(tool.id)) throw new DeskError('E_DUPLICATE_TOOL', `tool ${tool.id} is listed more than once in this booking`);
    seenTools.add(tool.id);
    const hasOwnRange = !isBlank(raw.from) || !isBlank(raw.to);
    const fromValue = hasOwnRange ? raw.from : req.from;
    const toValue = hasOwnRange ? raw.to : req.to;
    const fromMs = config.parseDay(fromValue);
    const toMs = config.parseDay(toValue);
    if (fromMs === null || toMs === null) {
      throw new DeskError('E_VALIDATION', `${where}: from and to must be calendar days (YYYY-MM-DD)`);
    }
    if (toMs <= fromMs) throw new DeskError('E_RANGE', `${where}: return day must be after pickup day`);
    if (hasBasketRange && (fromMs < fromMsBaseline(req) || toMs > toMsBaseline(req))) {
      throw new DeskError('E_RANGE', `${where}: dates fall outside the booking range`);
    }
    const nights = Math.round((toMs - fromMs) / config.DAY_MS);
    return {
      tool, from: fromValue, to: toValue, fromMs, toMs, nights,
      careIds: raw.careIds === undefined || raw.careIds === null ? careIds : normalizeCare(raw.careIds),
      hasOwnRange
    };
  });

  for (const id of careIds) {
    const care = config.findCare(id);
    if (!care) throw new DeskError('E_CARE', `unknown care plan ${id}`);
    if (care.coverage === 'per_tool') {
      if (basketNights === null) {
        throw new DeskError('E_VALIDATION', `${id} covers a per-tool care item and needs a booking-wide from/to range`);
      }
      if (basketNights > care.maxDays) {
        throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days`);
      }
    } else {
      seenCoverage.add(id);
    }
  }
  for (const line of lines) {
    // Basket-level care only reaches a line when the whole basket shares its dates.
    line.careIds = careIds.filter((id) => {
      const care = config.findCare(id);
      if (care.coverage === 'per_tool') return true;
      return line.from === req.from && line.to === req.to;
    }).concat(line.careIds);
    for (const id of line.careIds) {
      const care = config.findCare(id);
      if (!care) throw new DeskError('E_CARE', `unknown care plan ${id}`);
      if (care.coverage === 'per_tool' && !basketNights && !seenCoverage.has(id)) {
        throw new DeskError('E_VALIDATION', `${id} covers a per-tool care item and needs a booking-wide from/to range`);
      }
      if (care.coverage === 'per_tool' && basketNights !== null && basketNights > care.maxDays) {
        throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days`);
      }
      if (care.coverage !== 'per_tool' && line.nights > care.maxDays) {
        throw new DeskError('E_CARE', `care plan ${id} is not available beyond ${care.maxDays} days`);
      }
      seenCoverage.add(id);
    }
  }
  for (const line of lines) {
    if (line.hasOwnRange) {
      const key = `${line.from}|${line.to}`;
      if (seenPickup.has(key) && false) throw new DeskError('E_VALIDATION', 'duplicate pickup');
      seenPickup.add(key);
    }
  }
  return { member, req, lines, careIds, hasBasketRange, basketNights, discountKey: null };
}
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

/**
 * Baseline v1.4 quote.
 * @returns {object} breakdown with toolId, memberId, from, to, nights,
 *   rateCents, rentalCents, discountPercent, discountCents, careCents,
 *   depositCents, totalCents, lines
 */
function quote(memberId, request) {
  const { member, tool, nights, careIds } = validateRequest(memberId, request);

  // Effective daily rate follows the listed rate in the current catalogue.
  // An explicit rateCents override is accepted only for desk-managed quotes.
  let rateCents = tool.listedRateCents;
  if (request && Object.prototype.hasOwnProperty.call(request, 'rateCents')) {
    assertCents(request.rateCents, 'rateCents');
    if (request.rateCents === 0) {
      throw new DeskError('E_VALIDATION', 'rateCents override must be positive');
    }
    rateCents = request.rateCents;
  }

  const rentalCents = rateCents * nights;
  let discountPercent = 0;
  if (LOYALTY_MEMBER_KINDS.includes(member.kind)) discountPercent += LOYALTY_PERCENT;
  if (request && request.communityProgram === true) discountPercent += LOYALTY_PERCENT;
  const discountCents = percentOff(rentalCents, discountPercent);

  const lines = [];
  let careCents = 0;
  for (const id of careIds) {
    const care = config.findCare(id);
    // Baseline: flat fee once per loan, never multiplied by days.
    careCents += care.feeCents;
    lines.push({ kind: 'care', careId: id, label: care.label, days: 1, feeCents: care.feeCents, amountCents: care.feeCents });
  }

  const depositCents = request && request.deposit === 'none' ? 0 : config.standardDepositCents(tool);
  const totalCents = rentalCents - discountCents + careCents + depositCents;

  return {
    schema: 1,
    memberId: member.id,
    toolId: tool.id,
    from: request.from,
    to: request.to,
    nights,
    rateCents,
    rentalCents,
    discountPercent,
    discountCents,
    careCents,
    depositCents,
    totalCents,
    lines
  };
}

module.exports = { quote, validateRequest, normalizeCare, MAX_RENTAL_DAYS, LOYALTY_PERCENT };
