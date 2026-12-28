'use strict';
// Public desk protocol shared by the Electron IPC handler and the local web
// preview bridge. Every request is { method, payload } -> result | DeskError.
const path = require('node:path');
const { createService } = require('../main/service');
const { DeskError } = require('../main/errors');

// Desktop / preview UI directories only ever call these names.
const METHOD_NAMES = Object.freeze([
  'desk.bootstrap',
  'quote.preview',
  'loan.create',
  'loan.get',
  'loan.transition',
  'loan.cancel',
  'board.get',
  'availability.check',
  'rewards.get'
]);

function createDesk(options) {
  const opts = options || {};
  const dataFile = opts.dataFile || path.join(opts.dataDir || path.join(__dirname, '..', '..', 'data'), 'desk.json');
  const seedFile = opts.seedFile || path.join(__dirname, '..', 'data', 'seed-v1.json');
  const service = createService({ dataFile, seedFile, clockToday: opts.clockToday });
  service.open();

  const handlers = {
    'desk.bootstrap': (payload) => service.bootstrap(payload),
    'quote.preview': (payload) => service.previewQuote(payload),
    'loan.create': (payload) => service.createLoan(payload),
    'loan.get': (payload) => service.getLoan(payload),
    'loan.transition': (payload) => service.transitionLoan(payload),
    'loan.cancel': (payload) => service.cancelLoan(payload),
    'board.get': (payload) => service.getBoard(payload),
    'availability.check': (payload) => service.checkAvailability(payload),
    'rewards.get': (payload) => service.getRewards(payload)
  };

  return {
    service,
    dataFile,
    seedFile,
    methods: Object.keys(handlers),
    dispatch(method, payload) {
      const handler = handlers[method];
      if (!handler) throw new DeskError('E_METHOD', `unknown desk method ${method}`);
      return handler(payload && typeof payload === 'object' ? payload : {});
    }
  };
}

function errorPayload(err) {
  if (err && err.name === 'DeskError') {
    return { code: err.code, message: err.message, details: err.details || null };
  }
  return { code: 'E_INTERNAL', message: String((err && err.message) || err), details: null };
}

module.exports = { createDesk, errorPayload, METHOD_NAMES, DeskError };
