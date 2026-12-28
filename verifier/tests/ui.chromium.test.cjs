'use strict';
/*
 * UI acceptance in REAL Chromium via Playwright. The candidate renderer is
 * loaded from file:// with a strict CSP; window.lanternyard is supplied by the
 * verifier as a thin async bridge to the candidate's own Node host API (the
 * same {ok,data}|{ok,error} contract as the Electron preload). Nothing in the
 * page receives Node primitives. Screenshots are real PNG files.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launchBrowser, openApp, text } = require('./_runtime.cjs');

const WS = process.env.LANTERNYARD_WS || process.argv[2] || path.resolve(__dirname, '..', '..', 'solution', 'workspace');
const OUT = process.env.LANTERNYARD_RENDERS || path.resolve(__dirname, '..', 'reports', 'renders');
let browser;
let META;
test.before(async () => { browser = await launchBrowser(); META = browser.__verifierMeta; });
test.after(async () => { if (browser) await browser.close(); });

async function waitText(page, selector, expected, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 6000);
  let last = '';
  while (Date.now() < deadline) {
    last = await page.locator(selector).first().innerText().catch(() => '<missing>');
    if (String(last).replace(/\u2212/g, '-').includes(expected)) return String(last);
    await page.waitForTimeout(80);
  }
  assert.fail(`timed out waiting for ${selector} to contain ${JSON.stringify(expected)}; last text: ${JSON.stringify(last)}`);
}

test('UI boot: strict CSP renderer paints in real Chromium with no page errors/network requests', async () => {
  const w = await openApp(WS, browser, { outDir: OUT });
  try {
    const meta = await w.page.evaluate(() => ({
      ua: navigator.userAgent, chrome: /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] || null, vw: innerWidth, vh: innerHeight,
      ready: document.documentElement.getAttribute('data-desk-ready'),
      title: document.title, csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '',
      cssLoaded: getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(document.body).fontFamily.length > 0,
      nodes: window.lanternyard && Object.keys(window.lanternyard).sort(), hasRequire: typeof window.require, hasProcess: typeof window.process
    }));
    assert.equal(meta.ready, 'true');
    assert.ok(/Chrome\/151\.|Chrome\/\d{2,3}\./.test(meta.ua), 'must be a real Chromium UA: ' + meta.ua);
    assert.equal(meta.vw, 1440);
    assert.equal(meta.hasRequire, 'undefined');
    assert.equal(meta.hasProcess, 'undefined');
    assert.ok(meta.csp.includes("default-src 'self'"), 'strict CSP meta must still exist');
    assert.deepEqual(w.blockedRequests, [], 'offline page must not attempt network');
    assert.deepEqual(w.failedRequests.filter((x) => x.startsWith('http')), []);
    assert.deepEqual(w.errors, []);
    assert.ok(meta.cssLoaded);
    const h = await text(w.page, '#compose-heading');
    assert.ok(h.length > 0);
    const first = await w.shot('01_reference_desktop_boot.png');
    assert.ok(fs.statSync(first).size > 20000);
    // single-tool default controls present and values agree with main service
    for (const sel of ['#memberId', '#toolId', '#from', '#to', '#pointsToRedeem', '#tab-single', '#tab-basket', '#communityProgram', '#btn-reserve', '#btn-preview']) {
      assert.equal(await w.page.locator(sel).count(), 1, 'missing control ' + sel);
    }
    assert.equal(await w.page.inputValue('#memberId'), 'BR-02');
    assert.equal(await w.page.inputValue('#toolId'), 'TL-06');
    assert.equal(await text(w.page, '[data-testid="quote-total"]'), '$88.00');
    assert.equal(await text(w.page, '#policy-pill'), 'Care plans billed per day');
    const label = await text(w.page, '#standard-deposit-label');
    assert.ok(label.includes('$22.00'), 'TL-06 standard deposit must show $22.00: ' + label);
    assert.equal(await w.page.locator('article[data-testid^="loan-LY-10"]').count(), 7);
    assert.equal(await w.page.getAttribute('[data-testid="shelf-TL-01"]', 'data-available'), 'false');
    assert.equal(await w.page.getAttribute('[data-testid="shelf-TL-06"]', 'data-available'), 'true');
  } finally { await w.close(); }
});

test('UI single v2: care per-day and points update live; reserve creates card, persists across reload and rejects unverified borrower', async () => {
  const w = await openApp(WS, browser, { outDir: OUT });
  try {
    const p = w.page;
    await p.click('#tab-single');
    await p.selectOption('#memberId', 'BR-03');
    await p.selectOption('#toolId', 'TL-06');
    await p.fill('#from', '2026-03-12');
    await p.fill('#to', '2026-03-15');
    await p.locator('#care-list input[value="kit"]').check();
    await waitText(p, '[data-testid="quote-total"]', '$112.00');
    assert.equal(await text(p, '[data-testid="rental"]'), '$66.00');
    assert.equal(await text(p, '[data-testid="care-total"]'), '$24.00');
    assert.equal(await text(p, '[data-testid="deposit"]'), '$22.00');
    const careLabels = (await p.locator('.care-fee').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    assert.ok(careLabels.some((s) => /\/ day/.test(s)), 'care labels must say per day: ' + JSON.stringify(careLabels));
    assert.ok((await text(p, '[data-testid="earn-preview"]')).includes('66 points'));
    assert.equal(await p.locator('[data-testid="points-badge"]').innerText().then((s) => s.includes('0 pts')), true);
    await w.shot('02_reference_single_v2_quote.png');
    await p.click('#btn-reserve');
    await waitText(p, '#notice', 'LY-1007');
    await waitText(p, '[data-testid="loan-LY-1007"]', '$112.00');
    assert.equal(await p.getAttribute('[data-testid="loan-LY-1007"]', 'data-state'), 'reserved');
    assert.equal((await text(p, '[data-testid="count-reserved"]')).replace(/\D+/g, ''), '6');
    assert.equal((await text(p, '[data-testid="count-open"]')).replace(/\D+/g, ''), '7');
    assert.equal(await text(p, '[data-testid="total-LY-1000"]'), '$115.00');
    await w.shot('03_reference_single_reserved.png');
    // reload / reopen: record and frozen old totals survive; the new UI reports new pricing on a repeat
    w.reopenDesk();
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('html[data-desk-ready="true"]');
    assert.equal(await text(p, '[data-testid="total-LY-1007"]'), '$112.00');
    assert.equal(await text(p, '[data-testid="total-LY-1000"]'), '$115.00');
    assert.equal(await p.locator('article[data-testid^="loan-LY-10"]').count(), 8);
    // invalid range shows an explicit error, then clears when the date is corrected
    await p.selectOption('#toolId', 'TL-08');
    await p.fill('#from', '2026-03-21');
    await p.fill('#to', '2026-03-20');
    await waitText(p, '#notice', 'E_RANGE');
    await p.fill('#to', '2026-03-22');
    await p.waitForFunction(() => document.getElementById('notice').hidden === true);
    // TL-08 1400 x 1 night, no care (fresh page reset the form), standard deposit 5000 -> 6400.
    await waitText(p, '[data-testid="quote-total"]', '$64.00');
    // unverified borrower cannot reserve; guard message is visible and button disabled
    await p.selectOption('#memberId', 'BR-05');
    await waitText(p, '#notice', 'E_BORROWER_VERIFICATION');
    assert.equal(await p.isDisabled('#btn-reserve'), true);
    await p.click('#btn-reserve', { force: true }).catch(() => {});
    await p.waitForTimeout(250);
    assert.equal(await p.locator('article[data-testid^="loan-LY-10"]').count(), 8, 'unverified booking must not appear');
    // switch back to a verified borrower with a fresh range, then enter unaffordable points
    await p.selectOption('#memberId', 'BR-02');
    await p.selectOption('#toolId', 'TL-06');
    await p.fill('#from', '2026-03-12');
    await p.fill('#to', '2026-03-15');
    await waitText(p, '[data-testid="quote-total"]', '$88.00');
    await p.fill('#pointsToRedeem', '33');
    await waitText(p, '#notice', 'E_POINTS');
    assert.equal(await p.locator('article[data-testid^="loan-LY-10"]').count(), 8);
    assert.equal(await p.isDisabled('#btn-reserve'), true);
    await w.shot('04_reference_points_error.png');
    // fix points -> quote enabled
    await p.fill('#pointsToRedeem', '0');
    await waitText(p, '[data-testid="quote-total"]', '$88.00');
    assert.equal(await p.isDisabled('#btn-reserve'), false);
  } finally { await w.close(); }
});

test('UI basket: selecting a second tool, per-tool care, programme and reservations refresh every amount (no stale quote)', async () => {
  const w = await openApp(WS, browser, { outDir: OUT });
  try {
    const p = w.page;
    await p.click('#tab-basket');
    await p.selectOption('#memberId', 'BR-04');
    await p.selectOption('#basket-tool', 'TL-02');
    await p.selectOption('#basket-tool-2', 'TL-04');
    await p.fill('#bfrom', '2026-03-16');
    await p.fill('#bto', '2026-03-19');
    await waitText(p, '[data-testid="quote-total"]', '$179.80');
    assert.equal(await text(p, '[data-testid="rental"]'), '$84.00');
    assert.equal(await text(p, '[data-testid="deposit"]'), '$100.00');
    await p.locator('#care-list input[value="kit"]').check();
    await waitText(p, '[data-testid="quote-total"]', '$227.80');
    assert.equal(await text(p, '[data-testid="care-total"]'), '$48.00');
    await p.locator('#care-list input[value="latewaiver"]').check();
    await waitText(p, '[data-testid="quote-total"]', '$234.80');
    assert.equal(await text(p, '[data-testid="care-total"]'), '$55.00');
    await p.locator('#communityProgram').check();
    await waitText(p, '[data-testid="quote-total"]', '$230.60');
    assert.equal(await text(p, '[data-testid="discount"]'), '-$8.40');
    assert.ok((await text(p, '[data-testid="earn-preview"]')).includes('75 points'));
    const careRows = await p.locator('[data-testid^="care-line-kit-"]').count();
    assert.equal(careRows, 2, 'kit appears for both tools');
    assert.equal(await p.locator('[data-testid^="care-line-latewaiver-"]').count(), 1, 'whole-loan waiver appears once');
    await w.shot('05_reference_basket_priced.png');
    // remove the second tool -> prices must drop and only one kit remains
    await p.selectOption('#basket-tool-2', '');
    await waitText(p, '[data-testid="quote-total"]', '$105.30');
    // TL-02 3 nights 2700 -> 10% off 270; A=2430; care 2400+700=3100; dep 5000; total=10530; 10% off gives 2430+3100+5000=10530 $105.30
    assert.equal(await p.locator('[data-testid^="care-line-kit-"]').count(), 1);
    await p.selectOption('#basket-tool-2', 'TL-06');
    await p.close();
  } finally { try { await w.close(); } catch (_) { /* already closed */ } }
});

test('UI basket reserve, credit/points/ledger and reopening: flow across day change', async () => {
  const w = await openApp(WS, browser, { outDir: OUT });
  try {
    const p = w.page;
    await p.click('#tab-basket');
    await p.selectOption('#memberId', 'BR-04');
    await p.selectOption('#basket-tool', 'TL-02');
    await p.selectOption('#basket-tool-2', 'TL-06');
    await p.fill('#bfrom', '2026-03-02');
    await p.fill('#bto', '2026-03-05');
    await p.locator('#care-list input[value="kit"]').check();
    await p.locator('#care-list input[value="latewaiver"]').check();
    await p.locator('#communityProgram').check();
    // TL-02 900*3=2700, TL-06 2200*3=6600 -> rent 9300, org+program 10%=930, A=8370, earn 83; care (800*3)*2+700=5500, dep 5000+2200=7200 -> total 21070
    await waitText(p, '[data-testid="quote-total"]', '$210.70');
    assert.equal(await text(p, '[data-testid="rental"]'), '$93.00');
    assert.equal(await text(p, '[data-testid="discount"]'), '-$9.30');
    assert.equal(await text(p, '[data-testid="care-total"]'), '$55.00');
    assert.equal(await text(p, '[data-testid="deposit"]'), '$72.00');
    assert.ok((await text(p, '[data-testid="earn-preview"]')).includes('83 points'));
    await p.click('#btn-reserve');
    await waitText(p, '#notice', 'LY-1007');
    await waitText(p, '[data-testid="loan-LY-1007"]', '$210.70');
    await waitText(p, '[data-testid="count-reserved"]', '6'); // the refreshed board is now on screen
    assert.equal((await text(p, '[data-testid="points-badge"]')).replace(/\D+/g, ''), '0');
    // check out both tools on Mar 2, earning 83 points once for the basket
    await p.click('[data-testid="checkout-LY-1007"]');
    await waitText(p, '[data-testid="loan-LY-1007"]', 'CHECKED OUT');
    await waitText(p, '[data-testid="points-badge"]', '83 pts');
    assert.equal(await p.locator('[data-testid="return-LY-1007"]').count(), 1);
    assert.equal(await p.locator('[data-testid="cancel-LY-1007"]').count(), 0);
    await w.shot('06_reference_basket_checked_out_points.png');
    // A fresh app window over the same persisted data dir shows credited 83 points and still checked out.
    w.reopenDesk();
    const w2 = await openApp(WS, browser, { outDir: OUT, dataDir: w.dir, keepDir: true });
    try {
      assert.equal(await w2.page.getAttribute('[data-testid="loan-LY-1007"]', 'data-state'), 'checked_out');
      // A fresh window boots with the default borrower BR-02 (0 pts). The badge follows the
      // selected borrower, so choose BR-04 (the borrower who earned the 83 pts) first.
      await w2.page.selectOption('#memberId', 'BR-04');
      await waitText(w2.page, '[data-testid="points-badge"]', '83 pts');
      assert.equal(await text(w2.page, '[data-testid="total-LY-1007"]'), '$210.70');
      await w2.shot('06b_reference_reopened_after_checkout.png');
    } finally { await w2.close(); }
    // switch borrower -> badge follows the selected borrower's own ledger
    await p.selectOption('#memberId', 'BR-03');
    await waitText(p, '[data-testid="points-badge"]', '0 pts');
    // back to BR-04, redeem some points on free tools and reserve
    await p.selectOption('#memberId', 'BR-04');
    await waitText(p, '[data-testid="points-badge"]', '83 pts');
    await p.click('#tab-basket');
    await p.selectOption('#basket-tool', 'TL-05');
    await p.selectOption('#basket-tool-2', 'TL-08');
    await p.fill('#bfrom', '2026-03-20');
    await p.fill('#bto', '2026-03-22');
    // This is the same page as the first booking, so its kit/latewaiver/Community controls are
    // still checked. Clear them so the arithmetic below is for a care-free, non-programme booking.
    await p.locator('#care-list input[value="kit"]').uncheck();
    await p.locator('#care-list input[value="latewaiver"]').uncheck();
    await p.locator('#communityProgram').uncheck();
    await p.fill('#pointsToRedeem', '50');
    // rent 1500*2+1400*2=5800; org 5% => 290; A=5510; redeem 50; charge 5460; dep 10000; total 15460
    await waitText(p, '[data-testid="quote-total"]', '$154.60');
    assert.ok((await text(p, '[data-testid="points-line"]')).includes('$0.50'));
    assert.ok((await text(p, '[data-testid="points-after"]')).includes('33'));
    assert.ok((await text(p, '[data-testid="earn-preview"]')).includes('54 points'));
    await p.click('#btn-reserve');
    await waitText(p, '#notice', 'LY-1008');
    await waitText(p, '[data-testid="loan-LY-1008"]', '$154.60');
    await waitText(p, '[data-testid="points-badge"]', '33 pts');
    // cancel reservation returns the held points and removes it from open counts
    await p.click('[data-testid="cancel-LY-1008"]');
    await waitText(p, '#notice', 'LY-1008');
    await waitText(p, '[data-testid="points-badge"]', '83 pts');
    assert.equal(await p.getAttribute('[data-testid="loan-LY-1008"]', 'data-state'), 'cancelled');
    await p.selectOption('#memberId', 'BR-03');
    await waitText(p, '[data-testid="points-badge"]', '0 pts');
    assert.deepEqual(w.errors, [], 'no renderer errors across UI flow');
  } finally { await w.close(); }
});

test('UI shelf/ledger: checking out a shelf-blocking hold updates tools that are out today', async () => {
  const w = await openApp(WS, browser, { outDir: OUT });
  try {
    const p = w.page;
    await p.selectOption('#memberId', 'BR-02');
    await p.selectOption('#toolId', 'TL-03');
    await p.fill('#from', '2026-03-02');
    await p.fill('#to', '2026-03-04');
    await p.locator('#care-list input[value="kit"]').check();
    await p.locator('#communityProgram').check();
    // TL-03 1600*2=3200, BR-02 individual+program=5% => 160, A=3040, care 1600, dep 5000 => total 9640
    await waitText(p, '[data-testid="quote-total"]', '$96.40');
    assert.equal(await p.getAttribute('[data-testid="shelf-TL-03"]', 'data-available'), 'true');
    await p.click('#btn-reserve');
    await waitText(p, '#notice', 'LY-1007');
    assert.equal(await p.getAttribute('[data-testid="shelf-TL-03"]', 'data-available'), 'false', 'reserved loan starting today is out');
    assert.equal(await p.getAttribute('[data-testid="shelf-TL-01"]', 'data-available'), 'false', 'LY-1000 unchanged');
    await w.shot('07_reference_after_reserve_shelf.png');
    await p.click('[data-testid="checkout-LY-1007"]');
    await waitText(p, '[data-testid="loan-LY-1007"]', 'CHECKED OUT');
    await waitText(p, '[data-testid="points-badge"]', '30 pts');
    await p.click('[data-testid="return-LY-1007"]');
    await waitText(p, '[data-testid="loan-LY-1007"]', 'RETURNED');
    assert.equal(await p.getAttribute('[data-testid="shelf-TL-03"]', 'data-available'), 'true', 'returned tool is back on the shelf');
    assert.equal((await text(p, '[data-testid="count-returned"]')).replace(/\D+/g, ''), '2');
    assert.equal((await text(p, '[data-testid="points-badge"]')).replace(/\D+/g, ''), '30');
    assert.deepEqual(w.errors, []);
  } finally { await w.close(); }
});

test('UI responsive: 1120x800 desktop and 390x844 DPR2 narrow still expose working controls; preload/main are real Electron wiring', async () => {
  const mid = await openApp(WS, browser, { outDir: OUT, width: 1120, height: 900 });
  try {
    const p = mid.page;
    assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).overflowX !== 'hidden' ? document.documentElement.scrollWidth <= innerWidth + 1 : true), true, 'no horizontal overflow at 1120');
    const box = await p.locator('#btn-reserve').boundingBox();
    assert.ok(box && box.width > 60 && box.height > 30);
    await p.click('#tab-basket');
    await p.waitForTimeout(250);
    assert.equal(await p.isVisible('#btn-reserve'), true);
    await mid.shot('08_reference_1120_narrow_desktop.png');
    assert.deepEqual(mid.errors, []);
  } finally { await mid.close(); }
  const phone = await openApp(WS, browser, { outDir: OUT, width: 390, height: 844 });
  try {
    await phone.page.setViewportSize({ width: 390, height: 844 });
    const overflow = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, 'narrow layout should not scroll sideways, overflow=' + overflow);
    await phone.shot('09_reference_390_narrow.png');
    assert.deepEqual(phone.errors, []);
  } finally { await phone.close(); }

  // Electron main/preload wiring without the crashing exe: a fake electron module drives exported main-process functions.
  const mainPath = path.join(WS, 'electron', 'main.js');
  const preloadPath = path.join(WS, 'electron', 'preload.js');
  assert.ok(fs.existsSync(mainPath) && fs.existsSync(preloadPath));
  const Module = require('node:module');
  const originalLoad = Module._load;
  const electronStub = {};
  const exposed = [];
  const ipcMain = { handlers: {}, handle(ch, fn) { this.handlers[ch] = fn; } };
  const app = { events: {}, on(name, fn) { this.events[name] = fn; }, whenReady() { return Promise.resolve(); }, quit() {}, getPath() { return os.tmpdir(); } };
  const windows = [];
  class BrowserWindow {

    constructor(opts) { this.opts = opts; this.handlers = {}; this.webContents = { on() {}, setWindowOpenHandler() {}, session: {} }; windows.push(this); }
    once(n, fn) { this.handlers[n] = fn; }
    on() {}
    show() { this.shown = true; }
    loadFile(f) { this.loaded = f; return Promise.resolve(); }
    static getAllWindows() { return windows; }
  }
  electronStub.app = app; electronStub.BrowserWindow = BrowserWindow; electronStub.ipcMain = ipcMain; electronStub.contextBridge = { exposeInMainWorld(name, api) { exposed.push({ name, api }); } }; electronStub.ipcRenderer = { invoke(ch, payload) { return Promise.resolve({ ch, payload }); } };
  const main = require(mainPath);
  assert.equal(typeof main.handleDeskRequest, 'function');
  assert.equal(typeof main.createMainDesk, 'function');
  assert.equal(typeof main.start, 'function');
  const h = main.createMainDesk({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ly-electron-')) });
  assert.deepEqual(main.handleDeskRequest(h, 'loan.nope', {}), { ok: false, error: { code: 'E_METHOD', message: 'unknown desk method loan.nope', details: null } });
  const ok = main.handleDeskRequest(h, 'desk.bootstrap', {});
  assert.equal(ok.ok, true);
  assert.equal(ok.data.tools.length, 8);
  main.installIpc(ipcMain, h);
  assert.equal(typeof ipcMain.handlers['lanternyard:desk'], 'function');
  const viaIpc = await ipcMain.handlers['lanternyard:desk']({}, { method: 'quote.preview', payload: { memberId: 'BR-03', request: { pricingVersion: '2.0', toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] } } });
  assert.equal(viaIpc.ok, true);
  assert.equal(viaIpc.data.totalCents, 11200);
  let preloadError = null;
  try { delete require.cache[require.resolve(preloadPath)]; Module._load = function (request, parent, isMain) { if (request === 'electron') return electronStub; return originalLoad.apply(this, arguments); }; require(preloadPath); } catch (err) { preloadError = err; } finally { Module._load = originalLoad; }
  assert.equal(preloadError, null, 'preload must load with only contextBridge+ipcRenderer from electron: ' + (preloadError && preloadError.message));
  assert.equal(exposed.length, 1);
  assert.equal(exposed[0].name, 'lanternyard');
  assert.deepEqual(Object.keys(exposed[0].api).sort(), ['desk', 'formatMoney', 'version'].filter((k) => Object.prototype.hasOwnProperty.call(exposed[0].api, k)).sort());
  assert.deepEqual(Object.keys(exposed[0].api.desk), ['dispatch']);
  assert.equal(exposed[0].api.formatMoney(11200), '$112.00');
  assert.equal(exposed[0].api.process, undefined); assert.equal(exposed[0].api.require, undefined); assert.equal(exposed[0].api.ipcRenderer, undefined);
  const reply = await exposed[0].api.desk.dispatch('board.get', {});
  assert.equal(reply.ch, 'lanternyard:desk');
  // BrowserWindow settings must be sandboxed & isolated
  main.start(electronStub);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(windows.length, 1, 'start() must open a BrowserWindow once app is ready');
  const wp = windows[0].opts.webPreferences;
  assert.equal(wp.contextIsolation, true);
  assert.equal(wp.nodeIntegration, false);
  assert.equal(wp.sandbox, true);
  assert.equal(wp.webSecurity, true);
  assert.ok(windows[0].loaded.endsWith(path.join('renderer', 'index.html')) || windows[0].loaded.endsWith('renderer/index.html'));
  fs.rmSync(path.dirname(h.dataFile), { recursive: true, force: true });
});



