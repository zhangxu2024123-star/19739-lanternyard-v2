'use strict';

class DeskError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'DeskError';
    this.code = code;
    this.details = details || null;
  }
}

module.exports = { DeskError };
