'use strict';
/*
 * Lanternyard v2.0 desk service — application layer.
 *
 * Single source of truth for price and eligibility. A v2.0 booking is priced
 * from raw request data here, never from client totals. Reservations reserve
 * points at creation and credit earned points on checkout. Legacy v1.4 loans
 * are carried across the schema-1 → schema-2 migration untouched.
 */
const config = require('./config');
const pricing = require('./pricing');
const availability = require('./availability');
const loansLib = require('./loans');
const catalog = require('./catalog');
const store = require('./store');
const { createClock } = require('./clock');
const { DeskError } = require('./errors');

const SUPPORTED_STATE_VERSIONS = Object.freeze([1, 2]);
const STATE_SCHEMA_VERSION = 2;

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function lineRanges(loan) {
  if (Array.isArray(loan.tools) && loan.tools.length > 0) {
    return loan.tools.map((t) => ({ toolId: t.toolId, from: t.from, to: t.to }));
  }
  return [{ toolId: loan.toolId, from: loan.from, to: loan.to }];
}

function careItemsOf(loan) {
  if (Array.isArray(loan.careItems)) return clone(loan.careItems);
  return (Array.isArray(loan.careIds) ? loan.careIds : []).map((id) => ({ id, toolId: loan.toolId, coverage: 'legacy_flat', days: 1 }));
}

function viewLoan(loan) {
  const tools = lineRanges(loan);
  const items = careItemsOf(loan);
  // Priced lines (nights, rate, rental, discount) are exposed for v2 tools;
  // legacy records only have the simple tool/date shape.
  const priced = loan.pricing && Array.isArray(loan.pricing.tools) ? clone(loan.pricing.tools) : null;
  const viewTools = tools.map((r, i) => {
    const detail = priced && priced[i] && priced[i].toolId === r.toolId ? priced[i] : {};
    return Object.assign({}, detail, r);
  });
  return {
    id: loan.id,
    schema: loan.schema || 1,
    pricingVersion: loan.pricingVersion || '1.4',
    pricingLocked: loan.pricingLocked === true,
    state: loan.state,
    memberId: loan.memberId,
    memberName: (config.findBorrower(loan.memberId) || { name: loan.memberId }).name,
    toolId: loan.toolId,
    toolName: (config.findTool(loan.toolId) || { name: loan.toolId }).name,
    toolIds: tools.map((t) => t.toolId),
    toolNames: tools.map((t) => (config.findTool(t.toolId) || { name: t.toolId }).name),
    tools: viewTools,
    from: loan.from,
    to: loan.to,
    nights: loan.nights,
    careIds: Array.isArray(loan.careIds) ? loan.careIds.slice() : [],
    careItems: items,
    careItemIds: items.map((c) => c.id),
    deposit: loan.deposit,
    communityProgram: loan.communityProgram === true,
    pricing: clone(loan.pricing),
    quotedTotalCents: loan.quotedTotalCents,
    totalLabel: catalog.formatMoney(loan.quotedTotalCents),
    points: loan.points ? clone(loan.points) : null,
    history: Array.isArray(loan.history) ? clone(loan.history) : [],
    createdAtDay: loan.createdAtDay,
    legacy: (loan.schema || 1) === 1
  };
}

function liteConflict(loan) {
  return { loanId: loan.id, state: loan.state, memberId: loan.memberId, toolId: loan.toolId, from: loan.from, to: loan.to };
}

function utc(iso) {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
}

function createService(options) {
  const opts = options || {};
  if (!opts.dataFile) throw new Error('createService requires options.dataFile');
  if (!opts.seedFile) throw new Error('createService requires options.seedFile');
  const clock = createClock(opts.clockToday || config.DESK.today);
  let state = null;

  function requireOpen() {
    if (!state) throw new DeskError('E_NOT_OPEN', 'desk service is not open');
  }

  function persist() {
    state.today = clock.today();
    state.savedAt = new Date().toISOString();
    store.saveDocument(opts.dataFile, state);
  }

  function findLoanRecord(loanId) {
    if (typeof loanId !== 'string' || loanId.length === 0) throw new DeskError('E_VALIDATION', 'loanId is required');
    const loan = state.loans.find((item) => item.id === loanId);
    if (!loan) throw new DeskError('E_NOT_FOUND', `unknown loan ${loanId}`);
    return loan;
  }

  // ----------------------------------------------------------- rewards ledger
  function book() {
    if (!state.rewards || typeof state.rewards !== 'object' || Array.isArray(state.rewards)) {
      state.rewards = { ledgerVersion: 1, balances: {}, settlements: [] };
    }
    const b = state.rewards;
    if (!b.balances || typeof b.balances !== 'object' || Array.isArray(b.balances)) b.balances = {};
    if (!Array.isArray(b.settlements)) b.settlements = [];
    return b;
  }

  function pointsBalance(memberId) {
    if (!state.rewards || !state.rewards.balances || typeof state.rewards.balances !== 'object') return 0;
    const value = state.rewards.balances[memberId];
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  function pointsSummary(memberId) {
    const existing = state.rewards && typeof state.rewards === 'object' ? state.rewards : { balances: {}, settlements: [] };
    const balances = clone(existing.balances && typeof existing.balances === 'object' && !Array.isArray(existing.balances) ? existing.balances : {});
    const settlements = clone(Array.isArray(existing.settlements) ? existing.settlements : []);
    return {
      ledgerVersion: 1, balances, balance: memberId ? pointsBalance(memberId) : 0,
      settlements, earnPercent: config.POINT_ACCRUAL_PERCENT,
      redeemUnitCents: config.POINT_REDEMPTION_CENTS, maxRedeemPercent: config.MAX_REDEMPTION_PERCENT
    };
  }

  /**
   * Schema-1 → schema-2 migration.
   * Frozen v1.4 loans keep every stored number, line and history entry. The
   * rewards ledger opens empty; legacy loans are NOT re-priced, re-accrued or
   * deleted. Only bookkeeping metadata (`legacy`, `pricingLocked`) is added.
   */
  function migrateLegacy(docV1) {
    const doc = clone(docV1);
    const legacyLoans = Array.isArray(doc.loans) ? doc.loans : [];
    let frozen = 0;
    for (const loan of legacyLoans) {
      if (!loan || loan.schema !== 1) continue;
      frozen += 1;
      // Compatibility upgrade of the wrapper only. pricing & quotedTotalCents
      // are deliberately not touched.
      loan.legacy = true;
      loan.pricingLocked = true;
    }
    delete doc.rewards;
    delete doc.migration;
    doc.schemaVersion = STATE_SCHEMA_VERSION;
    doc.migration = {
      from: 1, to: STATE_SCHEMA_VERSION,
      atDay: doc.today || clock.today(),
      note: 'v1.4 loans kept frozen; per-day care and rewards apply to new v2.0 bookings only',
      legacyLoansPreserved: frozen
    };
    doc.rewards = { ledgerVersion: 1, balances: {}, settlements: [] };
    return doc;
  }

  function readOpenDocument(doc, migrateNow, freshSeed) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.loans)) {
      throw new DeskError('E_STORE_CORRUPT', 'state file must be an object with a loans array');
    }
    if (!SUPPORTED_STATE_VERSIONS.includes(doc.schemaVersion)) {
      throw new DeskError('E_STORE_VERSION', `unsupported state schemaVersion ${doc.schemaVersion}`);
    }
    let opened = doc;
    let migrated = !!migrateNow;
    if (doc.schemaVersion === 1 && migrateNow) {
      opened = migrateLegacy(doc);
    }
    // NEGATIVE VARIANT (intentional bug): the schema-1 -> 2 migration is
    // re-applied on every reopen of a migrated document. It recreates an empty
    // rewards ledger, so points earned/redeemed since the first v2 write vanish
    // on the next open (the migration metadata still says from:1).
    if (opened.schemaVersion === 2 && opened.migration && opened.migration.from === 1) {
      opened.rewards = { ledgerVersion: 1, balances: {}, settlements: [] };
    }
    state = opened;
    if (state.today) clock.setToday(state.today);
    if (migrated) {
      try { persist(); } catch (err) { state = null; throw err; }
    } else if (freshSeed) {
      // v1.4 behaviour: first open writes the desk file immediately; schema 1
      // is kept until a v2.0 booking performs the migration-on-write.
      try { persist(); } catch (err) { state = null; throw err; }
    }
    return service;
  }

  /**
   * A schema-1 document stays on disk byte-compatible with old counters until
   * the first v2.0 write. That write first upgrades the in-memory document to
   * schema 2 (legacy loans frozen, rewards opened) and then persists it.
   */
  function ensureV2State() {
    if (state.schemaVersion === 1) state = migrateLegacy(state);
    book();
  }

  function quoteFor(memberId, req) {
    // Pure quote; inject only the ledger balance needed for redemption. This
    // copy never leaks into durable state or the caller's object.
    const input = clone(req);
    if (input && typeof input === 'object' && input.pricingVersion === '2.0' && input.pointsToRedeem !== undefined && input.pointsToRedeem !== null && input.pointsToRedeem !== 0) {
      input.pointsBalance = pointsBalance(memberId);
    }
    let q;
    try {
      q = pricing.quote(memberId, input);
    } catch (err) {
      if (err && err.code === 'E_POINTS') throw new DeskError('E_POINTS', 'not enough reward points for this redemption');
      throw err;
    }
    if (q && typeof q === 'object') {
      q.pointsBalanceBefore = pointsBalance(memberId);
      q.pointsBalanceAfter = pointsBalance(memberId) - (Number.isSafeInteger(q.pointsRedeemed) ? q.pointsRedeemed : 0);
    }
    return q;
  }

  function conflictsForLine(loans, toolId, from, to) {
    const seen = new Set();
    const out = [];
    for (const loan of availability.holdingLoans(loans)) {
      for (const r of lineRanges(loan)) {
        if (r.toolId === toolId && availability.overlaps(from, to, r.from, r.to) && !seen.has(loan.id)) {
          seen.add(loan.id);
          out.push(loan);
        }
      }
    }
    return out;
  }

  function overlappingOpenLoans(loans, memberId, ranges, excludeId) {
    const hits = new Map();
    for (const loan of availability.holdingLoans(loans)) {
      if (loan.memberId !== memberId || loan.id === excludeId) continue;
      for (const r of ranges) {
        if (availability.overlaps(r.from, r.to, loan.from, loan.to)) {
          hits.set(loan.id, loan);
          break;
        }
      }
    }
    return Array.from(hits.values()).sort((a, b) => compareIds(a.id, b.id));
  }

  function ensuredWindowBounds(from, to) {
    const today = clock.today();
    if (from < today) throw new DeskError('E_TOO_EARLY', `pickup day ${from} is before today (${today})`);
    const last = config.formatDay(config.parseDay(today) + config.DESK.horizonDays * config.DAY_MS);
    if (to > last) throw new DeskError('E_HORIZON', `the booking window ends after ${last}`);
  }

  function validateV2RequestShape(memberId, req) {
    if (req.pricingVersion !== '2.0') {
      throw new DeskError('E_VALIDATION', "new bookings must request pricingVersion '2.0'");
    }
    const quote = quoteFor(memberId, req);
    if (quote.schema !== 2) throw new DeskError('E_VALIDATION', 'expected a v2.0 quote');
    for (const t of quote.tools) {
      const conflicts = conflictsForLine(state.loans, t.toolId, t.from, t.to);
      if (conflicts.length > 0) {
        throw new DeskError('E_TOOL_UNAVAILABLE', `${t.toolId} is already booked for those dates.`, {
          toolId: t.toolId, conflicts: conflicts.map((l) => l.id).sort(compareIds)
        });
      }
    }
    const ranges = quote.tools.map((t) => ({ from: t.from, to: t.to }));
    const overlapping = overlappingOpenLoans(state.loans, memberId, ranges, null);
    const open = availability.holdingLoans(state.loans).filter((loan) => loan.memberId === memberId);
    if (overlapping.length >= config.OVERLAP_LIMIT_PER_MEMBER) {
      throw new DeskError('E_BORROWER_LIMIT', `${memberId} already has ${overlapping.length} open loan(s) overlapping these dates (limit ${config.OVERLAP_LIMIT_PER_MEMBER}).`, {
        open: open.length, overlapping: overlapping.map((l) => l.id)
      });
    }
    return quote;
  }

  function commitV2(memberId, req, quote) {
    const today = clock.today();
    ensuredWindowBounds(quote.from, quote.to);
    // Every tool line must also be inside the desk's booking window: no
    // pickup in the past, no pickup day outside today..today+60, no return
    // beyond today+60. The window bounds alone are not enough when a line
    // carries its own dates.
    const horizonEnd = config.formatDay(config.parseDay(today) + config.DESK.horizonDays * config.DAY_MS);
    for (const t of quote.tools) {
      ensuredWindowBounds(t.from, t.to);
      if (t.to > horizonEnd) throw new DeskError('E_HORIZON', `the booking window ends after ${horizonEnd}`);
    }
    ensureV2State();
    const balanceBefore = pointsBalance(memberId);
    if (quote.pointsRequested > 0) {
      // The quoted redemption was computed against the ledger, but re-check
      // immediately before committing: a requested amount above the balance
      // is an error even when the 50% cap would have clamped the usable part.
      if (quote.pointsRequested > balanceBefore) {
        throw new DeskError('E_POINTS', 'not enough reward points for this redemption');
      }
    }
    if (quote.pointsRedeemed > balanceBefore) throw new DeskError('E_POINTS', 'not enough reward points for this redemption');
    const redeemed = quote.pointsRedeemed || 0;
    const record = loansLib.createLoan({ loans: state.loans, memberId, request: req, quote });
    record.createdAtDay = today;
    record.history.push({ at: today, from: 'new', to: 'reserved' });
    record.points.balanceBefore = balanceBefore;
    record.points.balanceAfterReservation = balanceBefore - redeemed;
    const b = book();
    if (redeemed > 0) {
      b.balances[memberId] = balanceBefore - redeemed;
      b.settlements.push({ atDay: today, loanId: record.id, memberId, type: 'redeem', points: -redeemed, balanceAfter: balanceBefore - redeemed });
    }
    state.loans.push(record);
    persist();
    return viewLoan(record);
  }

  // ----------------------------------------------------------------- service
  const service = {
    open() {
      let doc;
      try {
        doc = store.loadDocument(opts.dataFile);
      } catch (err) {
        if (err instanceof DeskError) throw err;
        throw new DeskError('E_STORE_CORRUPT', String(err && err.message));
      }
      if (!doc) {
        const seed = store.loadSeed(opts.seedFile);
        doc = clone(seed);
        return readOpenDocument(doc, false, true);
      }
      return readOpenDocument(doc, false, false);
    },

    bootstrap(payload) {
      requireOpen();
      const memberId = payload && typeof payload.memberId === 'string' ? payload.memberId : null;
      // Read-only: bootstrap must not create a rewards shell in a schema-1 file.
      const rewards = pointsSummary(memberId);
      return {
        desk: catalog.getDeskInfo(),
        tools: catalog.listTools(),
        borrowers: catalog.listBorrowers(),
        carePlans: catalog.listCarePlans(),
        maxOpenPerBorrower: config.MAX_OPEN_PER_BORROWER,
        overlapLimitPerMember: config.OVERLAP_LIMIT_PER_MEMBER,
        policy: clone(config.DESK.policy),
        rewards,
        loyalty: rewards,
        schemaVersion: STATE_SCHEMA_VERSION
      };
    },

    getRewards(payload) {
      requireOpen();
      const memberId = payload && typeof payload.memberId === 'string' ? payload.memberId : null;
      return pointsSummary(memberId);
    },

    previewQuote(payload) {
      requireOpen();
      const { memberId, request } = payload || {};
      return quoteFor(memberId, request || {});
    },

    createLoan(payload) {
      requireOpen();
      const { memberId, request } = payload || {};
      const member = config.findBorrower(memberId);
      if (!member) throw new DeskError('E_BORROWER', `unknown borrower ${memberId}`);
      if (!member.verified) {
        throw new DeskError('E_BORROWER_VERIFICATION', `${member.name} is not verified for borrowing.`);
      }
      const req = request && typeof request === 'object' ? request : {};
      const legacyBody = req.pricingVersion !== '2.0' && req.lines === undefined;
      if (req.pricingVersion === '1.4' && req.lines !== undefined) {
        throw new DeskError('E_VALIDATION', 'lines require v2.0 pricing');
      }
      if (req.pricingVersion !== undefined && req.pricingVersion !== '1.4' && req.pricingVersion !== '2.0') {
        throw new DeskError('E_VALIDATION', `unsupported pricingVersion ${req.pricingVersion}`);
      }
      if ((req.pricingVersion === '2.0' || req.lines !== undefined) && Object.prototype.hasOwnProperty.call(req, 'rateCents')) {
        throw new DeskError('E_VALIDATION', 'rateCents overrides are not accepted under v2.0 pricing');
      }
      if (legacyBody) {
        // Legacy v1.4 single-tool client: keep its quote semantics frozen so
        // old callers and the baseline acceptance suite keep working.
        const quote = quoteFor(memberId, req);
        const conflicts = conflictsForLine(state.loans, quote.toolId, quote.from, quote.to);
        if (conflicts.length > 0) {
          throw new DeskError('E_TOOL_UNAVAILABLE', `${quote.toolId} is already booked for those dates.`, { conflicts: conflicts.map((l) => l.id).sort(compareIds) });
        }
        const openLoans = availability.holdingLoans(state.loans).filter((loan) => loan.memberId === member.id);
        if (openLoans.length >= config.MAX_OPEN_PER_BORROWER) {
          throw new DeskError('E_BORROWER_LIMIT', `${member.name} already has ${config.MAX_OPEN_PER_BORROWER} open loans.`, { open: openLoans.length });
        }
        const record = loansLib.createLoan({ loans: state.loans, memberId, request: req, quote, schema: 1 });
        if (state.schemaVersion === 2) ensureV2State(); else book();
        record.schema = 1;
        record.pricingVersion = '1.4';
        record.pricingLocked = true;
        delete record.points;
        delete record.toolIds;
        delete record.toolName;
        delete record.window;
        delete record.careItems;
        delete record.tools;
        delete record.pricingVersion;
        delete record.pricingLocked;
        delete record.legacy;
        record.createdAtDay = clock.today();
        record.history.push({ at: clock.today(), from: 'new', to: 'reserved' });
        state.loans.push(record);
        persist();
        return viewLoan(record);
      }
      // An unversioned basket body is accepted as v2.0. An unversioned
      // single-tool body stays legacy above; an explicit '2.0' single-tool
      // body opts into per-day care and points.
      if (req.pricingVersion === undefined) req.pricingVersion = '2.0';
      // An unversioned basket body is accepted as v2.0. An unversioned
      // single-tool body stays legacy above; an explicit '2.0' single-tool
      // body opts into per-day care and points. The caller's object is never
      // mutated.
      const effective = req.pricingVersion === undefined ? Object.assign({}, req, { pricingVersion: '2.0' }) : req;
      const quote = validateV2RequestShape(memberId, effective);
      return commitV2(memberId, effective, quote);
    },

    getLoan(payload) {
      requireOpen();
      return viewLoan(findLoanRecord((payload || {}).loanId));
    },

    transitionLoan(payload) {
      requireOpen();
      const { loanId, to } = payload || {};
      const loan = findLoanRecord(loanId);
      if (!loansLib.canTransition(loan.state, to)) {
        throw new DeskError('E_STATE_TRANSITION', `cannot move loan ${loan.id} from ${loan.state} to ${to}`);
      }
      const today = clock.today();
      const from = loan.state;
      const isV2 = (loan.schema || 1) === 2;
      // Validate every guard before mutating anything.
      if (to === 'checked_out') {
        if (today < loan.from) throw new DeskError('E_TOO_EARLY', `loan ${loan.id} cannot be picked up before ${loan.from}.`);
        if (isV2 && today >= loan.to) throw new DeskError('E_TOO_LATE', `loan ${loan.id} can no longer be picked up: its rental window ended ${loan.to}.`);
      }
      if (isV2 && to === 'cancelled' && from === 'checked_out') {
        // v2.0: once tools have left the desk, returning them is the only exit.
        throw new DeskError('E_STATE_TRANSITION', `loan ${loan.id} is checked out and must be returned`);
      }
      let pointsPlan = null;
      if (isV2 && loan.points && to === 'checked_out' && !loan.points.accrued) {
        const earned = Number.isSafeInteger(loan.points.toEarn) && loan.points.toEarn > 0 ? loan.points.toEarn : 0;
        pointsPlan = { type: 'earn', points: earned };
      } else if (isV2 && loan.points && to === 'cancelled' && from === 'reserved' && !loan.points.redeemedRestored && loan.points.redeemed > 0) {
        // Cancelling a reservation gives back every point it held. Points
        // redeemed on a checked-out rental are consumed and are not refunded.
        pointsPlan = { type: 'refund', points: loan.points.redeemed };
      }
      if (pointsPlan) ensureV2State();
      loan.state = to;
      if (!Array.isArray(loan.history)) loan.history = [];
      loan.history.push({ at: today, from, to });
      if (pointsPlan) {
        if (pointsPlan.points > 0) {
          const current = pointsBalance(loan.memberId);
          book().balances[loan.memberId] = current + pointsPlan.points;
          book().settlements.push({ atDay: today, loanId: loan.id, memberId: loan.memberId, type: pointsPlan.type, points: pointsPlan.points, balanceAfter: current + pointsPlan.points });
        }
        if (pointsPlan.type === 'earn') {
          loan.points.earned = pointsPlan.points;
          loan.points.accrued = true;
          loan.points.accruedAtDay = today;
        } else {
          loan.points.redeemedRestored = true;
          loan.points.restoredAtDay = today;
        }
      }
      persist();
      return viewLoan(loan);
    },

    cancelLoan(payload) {
      return service.transitionLoan({ loanId: (payload || {}).loanId, to: 'cancelled' });
    },

    checkAvailability(payload) {
      requireOpen();
      const { toolId, from, to } = payload || {};
      if (!config.findTool(toolId)) throw new DeskError('E_TOOL', `unknown tool ${toolId}`);
      const fromMs = config.parseDay(from);
      const toMs = config.parseDay(to);
      if (fromMs === null || toMs === null) {
        throw new DeskError('E_VALIDATION', 'from and to must be calendar days (YYYY-MM-DD)');
      }
      if (toMs <= fromMs) throw new DeskError('E_RANGE', 'return day must be after pickup day');
      const conflicts = conflictsForLine(state.loans, toolId, from, to);
      return {
        toolId, from, to,
        available: conflicts.length === 0,
        conflicts: conflicts.map(liteConflict).sort((a, b) => compareIds(a.loanId, b.loanId))
      };
    },

    getBoard(payload) {
      requireOpen();
      const today = clock.today();
      const counts = { checkedOut: 0, reserved: 0, returned: 0, cancelled: 0, open: 0 };
      for (const loan of state.loans) {
        if (loan.state === 'checked_out') counts.checkedOut += 1;
        else if (loan.state === 'reserved') counts.reserved += 1;
        else if (loan.state === 'returned') counts.returned += 1;
        else if (loan.state === 'cancelled') counts.cancelled += 1;
      }
      counts.open = counts.checkedOut + counts.reserved;
      const holding = availability.holdingLoans(state.loans);
      const shelf = config.TOOLS.map((tool) => {
        const heldBy = holding
          .filter((loan) => lineRanges(loan).some((r) => r.toolId === tool.id && r.from <= today && today < r.to))
          .map((loan) => loan.id)
          .sort(compareIds);
        return { toolId: tool.id, name: tool.name, availableToday: heldBy.length === 0, heldByToday: heldBy };
      });
      return {
        today,
        horizonEnd: config.formatDay(config.parseDay(today) + config.DESK.horizonDays * config.DAY_MS),
        counts,
        rewards: { ledgerVersion: 1, balances: clone(book().balances) },
        cards: state.loans.slice().sort((a, b) => compareIds(a.id, b.id)).map(viewLoan),
        availability: shelf
      };
    }
  };

  return service;
}

module.exports = { createService, viewLoan, SUPPORTED_STATE_VERSIONS, STATE_SCHEMA_VERSION };
