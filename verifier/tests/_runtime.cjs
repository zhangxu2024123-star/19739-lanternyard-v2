'use strict';
/*
 * Real Chromium lab for the Lanternyard verifier.
 *
 * The local machine's Electron.exe crashes before app-ready (see
 * ENVIRONMENT.md), so renderer tests run in Playwright-driven Chromium
 * (headless) against the candidate's own file:// renderer. The candidate's
 * main-process desk service is loaded on Node 22 and bridged to the page as
 * window.lanternyard 鈥?the exact narrow contract the Electron preload exposes.
 * No Electron binary, npm install or network access is used here.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');

const HERE = __dirname;
const VERIFIER = path.resolve(HERE, '..');
const ORDER = path.resolve(VERIFIER, '..');

function playwrightCorePath() {
  const candidates = [
    process.env.PW_CORE,
    'D:/vueTemp/node/node_global/node_modules/openclaw/node_modules/playwright-core',
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright-core'),
    path.join(process.env.LOCALAPPDATA || '', 'npm-cache', 'node_modules', 'playwright-core'),
    path.join(ORDER, 'node_modules', 'playwright-core'),
    path.join(ORDER, '..', 'node_modules', 'playwright-core')
  ].filter(Boolean);
  for (const p of candidates) {
    try { require.resolve(p); return p; } catch (_) { /* next */ }
  }
  try { return require.resolve('playwright-core'); } catch (_) { return null; }
}

function chromiumCandidates() {
  const out = [];
  if (process.env.CHROME_EXE) out.push(process.env.CHROME_EXE);
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(process.env.LOCALAPPDATA || '', 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/ms-playwright'
  ].filter(Boolean);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      const base = path.join(root, entry);
      if (!fs.existsSync(base)) continue;
      const nested = [
        path.join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
        path.join(base, 'chrome-win64', 'chrome.exe'),
        path.join(base, 'chrome-linux', 'headless_shell'),
        path.join(base, 'chrome-linux', 'chrome'),
        path.join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(base, 'chrome-headless-shell-win64', 'headless_shell.exe')
      ];
      for (const exe of nested) if (fs.existsSync(exe)) out.push(exe);
      if (entry.startsWith('chromium_headless_shell-')) {
        const inner = path.join(base, 'chrome-headless-shell-win64', 'headless_shell.exe');
        if (fs.existsSync(inner)) out.push(inner);
      }
    }
  }
  for (const exe of [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'
  ]) if (fs.existsSync(exe)) out.push(exe);
  return out;
}

function loadPlaywright() {
  const p = playwrightCorePath();
  if (!p) throw new Error('playwright-core not found. Set PW_CORE to an installed playwright-core directory.');
  return require(p);
}

async function launchBrowser(opts) {
  const options = opts || {};
  const { chromium } = loadPlaywright();
  let registryPath = null;
  try { registryPath = chromium.executablePath(); } catch (_) { /* use candidates */ }
  const candidates = [options.executablePath, process.env.CHROME_EXE, registryPath].concat(chromiumCandidates()).filter(Boolean);
  const tried = [];
  let lastErr = null;
  for (const exe of candidates) {
    if (!fs.existsSync(exe) || tried.includes(exe)) continue;
    tried.push(exe);
    try {
      const browser = await chromium.launch({ headless: true, executablePath: exe, timeout: 30000, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-networking'] });
      browser.__verifierMeta = { engine: 'Chromium via playwright-core', browserVersion: browser.version(), executablePath: exe, playwrightCore: playwrightCorePath(), headless: true };
      return browser;
    } catch (err) { lastErr = err; }
  }
  throw new Error(`no usable Chromium found (tried ${JSON.stringify(tried)}): ${lastErr && lastErr.message}`);
}

/**
 * Open the candidate renderer in a real Chromium page.
 * The caller is responsible for browser.close() and removing tmp directories.
 */
async function openApp(ws, browser, opts) {
  const options = opts || {};
  const apiPath = path.join(ws, 'src', 'host', 'api.js');
  const seedPath = path.join(ws, 'src', 'data', 'seed-v1.json');
  const api = require(apiPath);
  const dir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ly-chromium-'));
  const makeDesk = () => api.createDesk({ dataDir: dir, seedFile: seedPath, clockToday: options.clockToday });
  let desk = options.stub ? null : makeDesk();
  const context = await browser.newContext({ viewport: { width: options.width || 1440, height: options.height || 1000 }, deviceScaleFactor: 1, colorScheme: 'light', locale: 'en-US', timezoneId: 'UTC' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const failedRequests = [];
  const blockedRequests = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => errors.push(String(err && err.message ? err.message : err)));
  page.on('console', (msg) => { if (msg.type() === 'error') { consoleErrors.push(msg.text()); errors.push(msg.text()); } });
  page.on('requestfailed', (req) => { failedRequests.push(`${req.method()} ${req.url()}`); });
  await page.route(/^https?:\/\//, (route) => { blockedRequests.push(route.request().url()); return route.abort(); });
  await page.exposeFunction('__deskInvoke', async (method, payload) => {
    if (options.stub) return options.stub(method, payload || {});
    try { return { ok: true, data: desk.dispatch(method, payload || {}) }; } catch (err) { return { ok: false, error: { code: (err && err.code) || 'E_INTERNAL', message: String((err && err.message) || err), details: err && err.details ? err.details : null } }; }
  });
  await page.addInitScript(() => {
    const api = Object.freeze({
      desk: Object.freeze({ dispatch: (method, payload) => window.__deskInvoke(method, payload || {}) }),
      formatMoney: (cents) => '$' + Math.floor((Number.isInteger(cents) && cents >= 0 ? cents : 0) / 100) + '.' + String((Number.isInteger(cents) && cents >= 0 ? cents : 0) % 100).padStart(2, '0')
    });
    Object.defineProperty(window, 'lanternyard', { value: api, writable: false, configurable: false, enumerable: true });
  });
  const url = 'file:///' + path.join(ws, 'renderer', 'index.html').replace(/\\/g, '/');
  if (!options.stub) await page.goto(url, { waitUntil: 'load' });
  else await page.goto(url, { waitUntil: 'load' });
  try { await page.waitForSelector('html[data-desk-ready="true"]', { timeout: 12000 }); } catch (_) { /* initial or broken UI: tests assert this attribute */ }
  const win = {
    page, context, dir, url, errors, failedRequests, blockedRequests, consoleErrors,
    ws,
    getDesk: () => desk,
    reopenDesk: () => { desk = makeDesk(); return desk; },
    abs: (p) => path.isAbsolute(p) ? p : path.join(options.outDir || path.join(VERIFIER, 'reports', 'renders'), p || 'unused.png'),
    async shot(name) {
      const dest = path.isAbsolute(name) ? name : path.join(options.outDir || path.join(VERIFIER, 'reports', 'renders'), name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      await page.screenshot({ path: dest, fullPage: false });
      return dest;
    },
    async close() {
      await context.close();
      if (!options.keepDir) fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  return win;
}

function normMoney(text) {
  return String(text == null ? '' : text).replace(/\u2212/g, '-').replace(/\s+/g, ' ').trim();
}
async function text(page, selector) {
  return normMoney(await page.locator(selector).first().innerText());
}

module.exports = { ORDER, VERIFIER, HERE, launchBrowser, openApp, text, normMoney, loadPlaywright };

