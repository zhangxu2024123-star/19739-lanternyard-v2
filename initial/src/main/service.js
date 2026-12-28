'use strict';
// Front-desk application service for the Electron main process (v1.4).
const config = require('./config');
const pricing = require('./pricing');
const availability = require('./availability');
const loansLib = require('./loans');
const catalog = require('./catalog');
const store = require('./store');
const { createClock } = require('./clock');
const { DeskError } = require('./errors');
const { formatMoney } = require('./money');

const SUPPORTED_STATE_VERSIONS = Object.freeze([1]);

function viewLoan(loan) {
  return {
    id: loan.id,
    state: loan.state,
    memberId: loan.memberId,
    memberName: (config.findBorrower(loan.memberId) || { name: loan.memberId }).name,
    toolId: loan.toolId,
    toolName: (config.findTool(loan.toolId) || { name: loan.toolId }).name,
    from: loan.from,
    to: loan.to,
    nights: loan.nights,
    careIds: Array.isArray(loan.careIds) ? loan.careIds.slice() : [],
    deposit: loan.deposit,
    communityProgram: loan.communityProgram === true,
    pricing: JSON.parse(JSON.stringify(loan.pricing)),
    quotedTotalCents: loan.quotedTotalCents,
    totalLabel: formatMoney(loan.quotedTotalCents),
    history: Array.isArray(loan.history) ? JSON.parse(JSON.stringify(loan.history)) : [],
    createdAtDay: loan.createdAtDay
  };
}

function liteConflict(loan) {
  return { loanId: loan.id, state: loan.state, memberId: loan.memberId, toolId: loan.toolId, from: loan.from, to: loan.to };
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
    store.saveDocument(opts.dataFile, state);
  }

  function findLoanRecord(loanId) {
    const loan = state.loans.find((item) => item.id === loanId);
    if (!loan) throw new DeskError('E_NOT_FOUND', `unknown loan ${loanId}`);
    return loan;
  }

  const service = {
    open() {
      let doc = store.loadDocument(opts.dataFile);
      if (!doc) {
        doc = JSON.parse(JSON.stringify(store.loadSeed(opts.seedFile)));
        state = doc;
        if (state.today) clock.setToday(state.today);
        persist();
        return service;
      }
      if (!SUPPORTED_STATE_VERSIONS.includes(doc.schemaVersion)) {
        throw new DeskError('E_STORE_VERSION', `unsupported state schemaVersion ${doc.schemaVersion}`);
      }
      state = doc;
      if (state.today) clock.setToday(state.today);
      return service;
    },

    bootstrap() {
      requireOpen();
      return {
        desk: catalog.getDeskInfo(),
        tools: catalog.listTools(),
        borrowers: catalog.listBorrowers(),
        carePlans: catalog.listCarePlans(),
        maxOpenPerBorrower: config.MAX_OPEN_PER_BORROWER
      };
    },

    previewQuote(payload) {
      requireOpen();
      const { memberId, request } = payload || {};
      return pricing.quote(memberId, request || {});
    },

    createLoan(payload) {
      requireOpen();
      const { memberId, request } = payload || {};
      const member = config.findBorrower(memberId);
      if (!member) throw new DeskError('E_BORROWER', `unknown borrower ${memberId}`);
      if (!member.verified) {
        throw new DeskError('E_BORROWER_VERIFICATION', `${member.name} is not verified for borrowing.`);
      }
      const req = request || {};
      const quote = pricing.quote(memberId, req);
      const conflicts = availability.conflictsFor(state.loans, quote.from, quote.to, { toolId: quote.toolId });
      if (conflicts.length > 0) {
        throw new DeskError('E_TOOL_UNAVAILABLE', `${quote.toolId} is already booked for those dates.`, {
          conflicts: conflicts.map((loan) => loan.id).sort()
        });
      }
      const openCount = availability.holdingLoans(state.loans).filter((loan) => loan.memberId === member.id).length;
      if (openCount >= config.MAX_OPEN_PER_BORROWER) {
        throw new DeskError('E_BORROWER_LIMIT', `${member.name} already has ${config.MAX_OPEN_PER_BORROWER} open loans.`, { open: openCount });
      }
      const record = loansLib.createLoan({ loans: state.loans, memberId, request: req, quote });
      record.createdAtDay = clock.today();
      record.history.push({ at: clock.today(), from: 'new', to: 'reserved' });
      state.loans.push(record);
      persist();
      return viewLoan(record);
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
      if (to === 'checked_out' && clock.today() < loan.from) {
        throw new DeskError('E_TOO_EARLY', `loan ${loan.id} cannot be picked up before ${loan.from}.`);
      }
      const from = loan.state;
      loan.state = to;
      if (!Array.isArray(loan.history)) loan.history = [];
      loan.history.push({ at: clock.today(), from, to });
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
      const conflicts = availability.conflictsFor(state.loans, from, to, { toolId });
      return {
        toolId, from, to,
        available: conflicts.length === 0,
        conflicts: conflicts.map(liteConflict).sort((a, b) => a.loanId.localeCompare(b.loanId))
      };
    },

    getBoard() {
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
          .filter((loan) => loan.toolId === tool.id && loan.from <= today && today < loan.to)
          .map((loan) => loan.id)
          .sort();
        return { toolId: tool.id, name: tool.name, availableToday: heldBy.length === 0, heldByToday: heldBy };
      });
      return {
        today,
        counts,
        cards: state.loans.slice().sort((a, b) => a.id.localeCompare(b.id)).map(viewLoan),
        availability: shelf
      };
    }
  };

  return service;
}

module.exports = { createService, viewLoan, SUPPORTED_STATE_VERSIONS };
