'use strict';
// Sandbox-safe contextBridge. No generic ipcRenderer and no Node primitives
// are exposed; the page can only send desk protocol requests and format cents.
const { contextBridge, ipcRenderer } = require('electron');

function formatMoney(cents) {
  const safe = Number.isInteger(cents) && cents >= 0 ? cents : 0;
  return `$${Math.floor(safe / 100)}.${String(safe % 100).padStart(2, '0')}`;
}

contextBridge.exposeInMainWorld('lanternyard', Object.freeze({
  desk: Object.freeze({
    dispatch(method, payload) {
      if (typeof method !== 'string') {
        return Promise.resolve({ ok: false, error: { code: 'E_METHOD', message: 'method must be a string', details: null } });
      }
      return ipcRenderer.invoke('lanternyard:desk', { method, payload: payload || {} });
    }
  }),
  formatMoney,
  version: '2.0.0'
}));
