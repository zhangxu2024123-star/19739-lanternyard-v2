'use strict';
/*
 * Electron main-process entry for the Lanternyard front desk.
 * The renderer never touches the filesystem: it is sandboxed and talks to the
 * desk service only through the narrow contextBridge API in preload.js.
 */
const path = require('node:path');
const { createDesk, errorPayload, METHOD_NAMES } = require('../src/host/api');

const CHANNEL = 'lanternyard:desk';

function createMainDesk(options) {
  const opts = options || {};
  return createDesk({
    dataDir: opts.dataDir || path.join(__dirname, '..', '.tmp', 'desktop-profile'),
    seedFile: opts.seedFile || path.join(__dirname, '..', 'src', 'data', 'seed-v1.json'),
    clockToday: opts.clockToday
  });
}

function handleDeskRequest(desk, method, payload) {
  try {
    if (!METHOD_NAMES.includes(method)) {
      return { ok: false, error: { code: 'E_METHOD', message: `unknown desk method ${method}`, details: null } };
    }
    return { ok: true, data: desk.dispatch(method, payload || {}) };
  } catch (err) {
    return { ok: false, error: errorPayload(err) };
  }
}

function installIpc(ipcMain, desk) {
  ipcMain.handle(CHANNEL, (_event, request) => {
    const method = request && typeof request.method === 'string' ? request.method : '';
    return handleDeskRequest(desk, method, request && request.payload);
  });
}

function start(electron) {
  const { app, BrowserWindow, ipcMain } = electron;
  const winOptions = {
    width: 1440,
    height: 1000,
    minWidth: 920,
    minHeight: 680,
    show: false,
    title: 'Lanternyard Tool Library · Front Desk',
    backgroundColor: '#f4f0e6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  };
  let mainWindow = null;
  let desk = null;

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });

  function openWindow() {
    mainWindow = new BrowserWindow(winOptions);
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.on('closed', () => { mainWindow = null; });
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    return mainWindow;
  }

  app.whenReady().then(() => {
    const dataDir = process.env.LANTERNYARD_DATA_DIR || undefined;
    desk = createMainDesk(dataDir ? { dataDir } : {});
    installIpc(ipcMain, desk);
    openWindow();
  });
  return { getWindow: () => mainWindow, getDesk: () => desk };
}

if (require.main === module) start(require('electron'));

module.exports = { CHANNEL, createMainDesk, handleDeskRequest, installIpc, start };
