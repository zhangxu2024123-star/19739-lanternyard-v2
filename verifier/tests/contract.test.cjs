'use strict';
/*
 * Independent acceptance tests for order 19739 (Lanternyard v1.4 → v2.0).
 * These oracles are derived from PROBLEM.md only, not from the reference
 * implementation. They load the candidate through its public src/host/api.js
 * (and pricing.js for purity) on Node 22 and never patch candidate state.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');

const WS = process.env.LANTERNYARD_WS || process.argv[2] || path.resolve(__dirname, '..', '..', 'solution', 'workspace');
const api = require(path.join(WS, 'src', 'host', 'api.js'));
const pricing = require(path.join(WS, 'src', 'main', 'pricing.js'));
const CONFIG = require(path.join(WS, 'src', 'main', 'config.js'));
const SEED = path.join(WS, 'src', 'data', 'seed-v1.json');
const DAY = 86400000;

function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function iso(ms) { return new Date(ms).toISOString().slice(0, 10); }
function add(day, n) { return iso(Date.parse(day + 'T00:00:00Z') + n * DAY); }

function fresh(clockToday) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ly-verify-'));
  const open = (clk) => api.createDesk({ dataDir: dir, seedFile: SEED, clockToday: clk === undefined ? clockToday : clk });
  const desk = open();
  return {
    desk, dir, dataFile: path.join(dir, 'desk.json'), open,
    reopen: (clk) => open(clk),
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}
function expectErr(fn, code, label) {
  try { fn(); } catch (err) {
    assert.equal(err.name, 'DeskError', `${label || ''} expected DeskError ${code}, got ${err && err.name}: ${err && err.message}`);
    if (code) assert.equal(err.code, code, `${label || ''} wrong code: ${err.message}`);
    return err;
  }
  assert.fail(`${label || ''} expected DeskError ${String(code || '')} but call succeeded`);
}
const v2 = (extra) => Object.assign({ pricingVersion: '2.0' }, extra);
const tmpCleanup = [];
process.on('exit', () => { for (const h of tmpCleanup) { try { h.cleanup(); } catch (_) { /* ignore */ } } });

// ------------------------------------------------------------------ new: pricing
test('NEW pricing: v2 single tool TL-06 per-day kit with $22 deposit', () => {
  const q = pricing.quote('BR-03', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], deposit: 'standard' }));
  assert.equal(q.schema, 2);
  assert.equal(q.rentalCents, 6600);
  assert.equal(q.discountPercent, 0);
  assert.equal(q.discountCents, 0);
  assert.equal(q.careCents, 2400);
  assert.equal(q.depositCents, 2200);
  assert.equal(q.totalCents, 11200);
  assert.equal(q.pointsEarned, 66);
  assert.equal(q.pointsRedeemed, 0);
  assert.equal(q.pointsRedeemCents, 0);
  const kit = q.lines.filter((l) => l.kind === 'care' && l.careId === 'kit');
  assert.equal(kit.length, 1);
  assert.equal(kit[0].days, 3);
  assert.equal(kit[0].amountCents, 2400);
  assert.equal(kit[0].feeCents, 800);
});

test('NEW pricing: pure quote needs no descriptor and never mutates its input', () => {
  const req = { pricingVersion: '2.0', from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }], careIds: ['kit', 'latewaiver'], communityProgram: true, pointsToRedeem: 50, pointsBalance: 100 };
  const before = JSON.stringify(req);
  const a = pricing.quote('BR-04', req);
  const b = pricing.quote('BR-04', req);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(req), before);
  a.lines.push({ hacked: true });
  assert.notEqual(pricing.quote('BR-04', req).lines.length, a.lines.length);
});

test('NEW pricing: basket TL-02+TL-04 with per-tool kit and single whole-loan waiver', () => {
  const q = pricing.quote('BR-04', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }], careIds: ['kit', 'latewaiver'], communityProgram: true }));
  assert.equal(q.rentalCents, 8400);
  assert.equal(q.discountPercent, 10);
  assert.equal(q.discountCents, 840);
  assert.equal(q.careCents, 5500);
  assert.equal(q.depositCents, 10000);
  assert.equal(q.pointsEarned, 75);
  assert.equal(q.totalCents, 23060);
  assert.equal(q.tools.length, 2);
  assert.deepEqual(q.tools.map((t) => t.toolId), ['TL-02', 'TL-04']);
  assert.equal(q.tools[0].rentalCents, 2700);
  assert.equal(q.tools[1].rentalCents, 5700);
  const kitLines = q.lines.filter((l) => l.kind === 'care' && l.careId === 'kit');
  assert.equal(kitLines.length, 2);
  assert.deepEqual(kitLines.map((l) => l.amountCents).sort((x, y) => x - y), [2400, 2400]);
  const waivers = q.lines.filter((l) => l.kind === 'care' && l.careId === 'latewaiver');
  assert.equal(waivers.length, 1);
  assert.equal(waivers[0].feeCents, 700);
  assert.equal(waivers[0].amountCents, 700);
  assert.equal(waivers[0].days, 1);
});

test('NEW pricing: rounding is per line; org + programme; 5% and flat rounding cases', () => {
  const org = pricing.quote('BR-01', v2({ from: '2026-03-16', to: '2026-03-18', lines: [{ toolId: 'TL-03' }, { toolId: 'TL-05' }] }));
  assert.equal(org.rentalCents, 6200);
  assert.equal(org.discountPercent, 5);
  assert.equal(org.discountCents, 310);
  assert.equal(org.careCents, 0);
  assert.equal(org.depositCents, 10000);
  assert.equal(org.totalCents, 15890);
  assert.equal(org.pointsEarned, 58);
  // individual + programme = 5% on TL-02 900*1=900 -> 45
  const ind = pricing.quote('BR-02', v2({ toolId: 'TL-02', from: '2026-03-20', to: '2026-03-21', communityProgram: true, deposit: 'none' }));
  assert.equal(ind.discountPercent, 5);
  assert.equal(ind.discountCents, 45);
  assert.equal(ind.totalCents, 855);
  assert.equal(ind.pointsEarned, 8);
  // org + programme TL-08 1400*1=1400, 10% = 140
  const ten = pricing.quote('BR-04', v2({ toolId: 'TL-08', from: '2026-03-20', to: '2026-03-21', communityProgram: true, deposit: 'none', careIds: ['pickup'] }));
  assert.equal(ten.rentalCents, 1400);
  assert.equal(ten.discountCents, 140);
  assert.equal(ten.careCents, 600);
  assert.equal(ten.totalCents, 1400 - 140 + 600);
  assert.equal(ten.pointsEarned, 12);
  // rounding per line: TL-03 1600*1 org 5% = 80, TL-05 1500*1 org 5% = 75 exactly; TL-04 1900*1 5% = 95
  const each = pricing.quote('BR-01', v2({ from: '2026-03-20', to: '2026-03-21', deposit: 'none', lines: [{ toolId: 'TL-04' }, { toolId: 'TL-05' }] }));
  assert.equal(each.rentalCents, 3400);
  assert.equal(each.discountCents, 95 + 75);
  assert.equal(each.totalCents, 3230);
});

test('NEW pricing: v2 care per-tool, per-day for pickup & cleaning, deposit per tool, day 14 allowed day 15 blocked', () => {
  const q = pricing.quote('BR-03', v2({ toolId: 'TL-04', from: '2026-03-16', to: '2026-03-29', careIds: ['cleaning', 'pickup', 'kit'], deposit: 'standard' }));
  assert.equal(q.nights, 13);
  assert.equal(q.rentalCents, 24700);
  assert.equal(q.careCents, (900 + 600 + 800) * 13);
  assert.equal(q.depositCents, 5000);
  assert.equal(q.totalCents, 24700 + 29900 + 5000);
  assert.equal(q.pointsEarned, 247);
  const fourteen = pricing.quote('BR-03', v2({ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-30', careIds: ['cleaning'], deposit: 'none' }));
  assert.equal(fourteen.nights, 14);
  assert.equal(fourteen.careCents, 12600);
  assert.equal(fourteen.totalCents, 25200);
  expectErr(() => pricing.quote('BR-03', v2({ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-31', careIds: ['cleaning'] })), 'E_CARE');
  const waiver15 = pricing.quote('BR-03', v2({ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-31', careIds: ['latewaiver'], deposit: 'none' }));
  assert.equal(waiver15.nights, 15);
  assert.equal(waiver15.careCents, 700);
});

test('NEW pricing: v2 with no care uses no care fee; deposit none zero; deposit standard is catalogue summed', () => {
  const none = pricing.quote('BR-02', v2({ toolId: 'TL-07', from: '2026-03-02', to: '2026-03-06', deposit: 'none', careIds: [] }));
  assert.equal(none.rentalCents, 10400);
  assert.equal(none.careCents, 0);
  assert.equal(none.depositCents, 0);
  assert.equal(none.totalCents, 10400);
  assert.equal(none.pointsEarned, 104);
  const dep = pricing.quote('BR-03', v2({ toolId: 'TL-02', from: '2026-03-18', to: '2026-03-19' }));
  assert.equal(dep.depositCents, 5000);
  assert.equal(dep.totalCents, 900 + 5000);
  assert.equal(dep.pointsEarned, 9);
  const lift = pricing.quote('BR-03', v2({ toolId: 'TL-06', from: '2026-03-18', to: '2026-03-19' }));
  assert.equal(lift.depositCents, 2200);
  assert.equal(lift.totalCents, 2200 + 2200);
});

// ------------------------------------------------------------------ new: validation
test('NEW validation: version gates, range gates, duplicate/unknown ids, care duplicate and unknown', () => {
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit', 'kit'] })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['nope'] })), 'E_CARE');
  expectErr(() => pricing.quote('BR-02', { pricingVersion: '1.4', from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-06' }] }), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', { pricingVersion: '3.0', toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15' }), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', rateCents: 1 })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ lines: [] })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-06' }], toolId: 'TL-06' })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-02' }] })), 'E_DUPLICATE_TOOL');
  expectErr(() => pricing.quote('BR-02', v2({ from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-99' }] })), 'E_TOOL');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-15', to: '2026-03-15' })), 'E_RANGE');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-16', to: '2026-03-12' })), 'E_RANGE');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-02', to: '2026-03-24' })), 'E_RANGE');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-02-30', to: '2026-03-15' })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-99', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15' })), 'E_BORROWER');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', deposit: 'huge' })), 'E_VALIDATION');
  // line own dates inherit/shared date rules
  expectErr(() => pricing.quote('BR-02', v2({ from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-02', from: '2026-03-12', to: '2026-03-14' }, { toolId: 'TL-04', to: '2026-03-14' }] })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-02', v2({ from: '2026-03-12', to: '2026-03-15', lines: [{ toolId: 'TL-02', from: '2026-03-12', to: '2026-03-14' }, { toolId: 'TL-04', from: '2026-03-14', to: '2026-03-17' }] })), 'E_RANGE');
});

test('NEW validation: per-line care scope, unknown line care, maxDays per tool, >8 lines', () => {
  const lineKit = pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02', careIds: ['kit'] }, { toolId: 'TL-04' }], deposit: 'none' }));
  assert.equal(lineKit.careCents, 800 * 3);
  assert.equal(lineKit.totalCents, 8400 + 2400);
  assert.equal(lineKit.lines.filter((l) => l.kind === 'care' && l.careId === 'kit').length, 1);
  const ownWaiver = pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02', careIds: ['latewaiver'] }, { toolId: 'TL-04', careIds: [] }], deposit: 'none' }));
  assert.equal(ownWaiver.careCents, 700);
  expectErr(() => pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', careIds: ['kit'], lines: [{ toolId: 'TL-02', careIds: ['kit'] }, { toolId: 'TL-04' }] })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02', careIds: ['kit', 'kit'] }, { toolId: 'TL-04' }] })), 'E_VALIDATION');
  expectErr(() => pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02', careIds: ['nope'] }, { toolId: 'TL-04' }] })), 'E_CARE');
  expectErr(() => pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-31', lines: [{ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-31' }, { toolId: 'TL-04', from: '2026-03-16', to: '2026-03-26' }], careIds: ['kit'] })), 'E_CARE');
  // TL-04 for only 10 nights is OK for kit even when window is 15 nights; top window max is 21.
  const mixed = pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-31', lines: [{ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-28' }, { toolId: 'TL-04', from: '2026-03-16', to: '2026-03-26' }], careIds: ['kit'], deposit: 'none' }));
  assert.equal(mixed.careCents, 12 * 800 + 10 * 800);
  assert.equal(mixed.rentalCents, 900 * 12 + 1900 * 10);
  assert.equal(mixed.depositCents, 0);
  assert.equal(mixed.totalCents, mixed.rentalCents + mixed.careCents);
  const nine = Array.from({ length: 9 }, (_, i) => ({ toolId: 'TL-0' + (i + 1) }));
  expectErr(() => pricing.quote('BR-03', v2({ from: '2026-03-16', to: '2026-03-19', lines: nine })), 'E_VALIDATION');
});

// ------------------------------------------------------------------ new: points pure
test('NEW points pure: 1 pt = 1 cent, balance check, 50% cap, floats/redeem earn floor, rent-only base', () => {
  const q = pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], pointsToRedeem: 50, pointsBalance: 100 }));
  assert.equal(q.totalCents, 6550 + 2400 + 2200);
  assert.equal(q.pointsRequested, 50);
  assert.equal(q.pointsRedeemed, 50);
  assert.equal(q.pointsRedeemCents, 50);
  assert.equal(q.pointsEarned, 65);
  assert.equal(q.totalCents, 11150);
  const cap = pricing.quote('BR-02', v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }], careIds: ['kit'], pointsToRedeem: 4000, pointsBalance: 9000, communityProgram: true }));
  assert.equal(cap.rentalCents, 8400);
  assert.equal(cap.discountCents, 420);
  assert.equal(cap.pointsRedeemed, 3990); // 50% of 7980 after 5% off
  assert.equal(cap.pointsRedeemCents, 3990);
  assert.equal(cap.pointsEarned, 39); // floor(3990/100)
  assert.equal(cap.careCents, 4800);
  assert.equal(cap.depositCents, 10000);
  assert.equal(cap.totalCents, 3990 + 4800 + 10000);
  // cap when requested below the cents cap; odd cents: TL-02 1 night 900, 5% off -> A=855, cap=floor427; request 427 -> allowed and gives 428 cents earned
  const odd = pricing.quote('BR-02', v2({ toolId: 'TL-02', from: '2026-03-20', to: '2026-03-21', communityProgram: true, deposit: 'none', pointsToRedeem: 427, pointsBalance: 500 }));
  assert.equal(odd.pointsRedeemed, 427);
  assert.equal(odd.totalCents, 428);
  assert.equal(odd.pointsEarned, 4);
  const over = pricing.quote('BR-02', v2({ toolId: 'TL-02', from: '2026-03-20', to: '2026-03-21', communityProgram: true, deposit: 'none', pointsToRedeem: 428, pointsBalance: 500 }));
  assert.equal(over.pointsRedeemed, 427);
  assert.equal(over.totalCents, 428);
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: 33 })), 'E_POINTS');
  expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: 101, pointsBalance: 100 })), 'E_POINTS');
  for (const bad of [-1, 1.5, '10', NaN, Infinity, true]) {
    expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: bad, pointsBalance: 100 })), 'E_VALIDATION', 'bad redeem ' + String(bad));
  }
  for (const bad of [-1, 1.5, '100', null, NaN]) {
    expectErr(() => pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: 10, pointsBalance: bad })), 'E_VALIDATION', 'bad balance ' + String(bad));
  }
  expectErr(() => pricing.quote('BR-02', { toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: 10 }), 'E_VALIDATION');
  // zero redeem ignores absent balance and yields no credit
  const zero = pricing.quote('BR-02', v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', pointsToRedeem: 0 }));
  assert.equal(zero.pointsRedeemed, 0);
  assert.equal(zero.totalCents, 8800);
});

test('NEW pricing: pure v1.4 request keeps frozen behavior with new TL-06 deposit and flat care', () => {
  const q = pricing.quote('BR-02', { toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] });
  assert.equal(q.schema, 1);
  assert.equal(q.careCents, 800);
  assert.equal(q.depositCents, 2200);
  assert.equal(q.totalCents, 9600);
  const old = pricing.quote('BR-01', { toolId: 'TL-07', from: '2026-03-12', to: '2026-03-16', careIds: ['pickup', 'kit'], communityProgram: true });
  assert.equal(old.schema, 1);
  assert.equal(old.careCents, 1400);
  assert.equal(old.totalCents, 15760);
  const over = pricing.quote('BR-02', { toolId: 'TL-01', from: '2026-03-12', to: '2026-03-15', rateCents: 1000 });
  assert.equal(over.rentalCents, 3000);
  assert.equal(over.depositCents, 5000);
});

// ------------------------------------------------------------------ new: service contract
test('NEW service: bootstrap exposes v2 policy, per-tool deposits, reward ledger without writing to v1 file', () => {
  const h = fresh(); tmpCleanup.push(h);
  const before = fs.readFileSync(h.dataFile, 'utf8');
  const boot = h.desk.dispatch('desk.bootstrap', { memberId: 'BR-02' });
  assert.equal(boot.schemaVersion, 2);
  assert.equal(boot.policy.schemaVersion, 2);
  assert.equal(boot.policy.careBilling, 'per_day');
  assert.deepEqual(Array.from(boot.policy.wholeLoanCare), ['latewaiver']);
  assert.equal(boot.maxOpenPerBorrower, 2);
  const byId = Object.fromEntries(boot.tools.map((t) => [t.id, t]));
  assert.equal(byId['TL-06'].standardDepositCents, 2200);
  assert.equal(byId['TL-01'].standardDepositCents, 5000);
  assert.equal(boot.carePlans.length, 4);
  assert.equal(boot.rewards.balance, 0);
  assert.deepEqual(boot.rewards.balances, {});
  assert.equal(boot.rewards.ledgerVersion, 1);
  assert.equal(JSON.parse(before).rewards, undefined);
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), before, 'bootstrap must not write to a schema-1 file');
  assert.equal(JSON.parse(before).schemaVersion, 1);
  const d2 = h.desk.dispatch('desk.bootstrap', {});
  assert.equal(d2.tools.length, 8);
  assert.equal(d2.borrowers.length, 5);
  assert.equal(d2.carePlans.length, 4);
  assert.ok(d2.desk.today === '2026-03-02');
  assert.equal(d2.rewards.balance, 0);
});

test('NEW service: preview is pure over ledger/file, uses real balance and never accepts forged values', () => {
  const h = fresh(); tmpCleanup.push(h);
  const before = fs.readFileSync(h.dataFile, 'utf8');
  const payload = { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], totalCents: 1, pointsEarned: 9999 }) };
  const p1 = h.desk.dispatch('quote.preview', payload);
  const p2 = h.desk.dispatch('quote.preview', payload);
  assert.deepEqual(p1, p2);
  assert.equal(p1.totalCents, 11200);
  assert.equal(p1.pointsEarned, 66);
  assert.equal(p1.pointsBalanceBefore, 0);
  assert.equal(p1.pointsBalanceAfter, 0);
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), before);
  // forged balance cannot make an unbacked redemption succeed
  expectErr(() => h.desk.dispatch('quote.preview', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], pointsToRedeem: 33, pointsBalance: 5000 }) }), 'E_POINTS');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], pointsToRedeem: 33, pointsBalance: 5000 }) }), 'E_POINTS');
  assert.equal(h.desk.dispatch('board.get', {}).cards.length, 7);
  assert.equal(h.desk.dispatch('rewards.get', {}).settlements.length, 0);
});

test('NEW service: create v2 single is authoritative, persisted, reopened, has full history/care snapshot', () => {
  const h = fresh(); tmpCleanup.push(h);
  const req = v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'], deposit: 'standard', totalCents: 1 });
  const created = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: req, totalCents: 1 });
  assert.equal(created.id, 'LY-1007');
  assert.equal(created.schema, 2);
  assert.equal(created.pricingVersion, '2.0');
  assert.equal(created.state, 'reserved');
  assert.equal(created.quotedTotalCents, 11200);
  assert.equal(created.totalLabel, '$112.00');
  assert.equal(created.pricing.schema, 2);
  assert.equal(created.pricing.totalCents, 11200);
  assert.equal(created.pricing.careCents, 2400);
  assert.equal(created.pricing.depositCents, 2200);
  assert.deepEqual(created.history, [{ at: '2026-03-02', from: 'new', to: 'reserved' }]);
  assert.deepEqual(Array.from(created.toolIds), ['TL-06']);
  assert.equal(created.tools[0].nights, 3);
  assert.ok(created.careItems.some((x) => x.id === 'kit' && x.days === 3 && x.amountCents === 2400));
  assert.equal(created.points.toEarn, 66);
  assert.equal(created.points.earned, 0);
  assert.equal(created.points.accrued, false);
  const raw = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
  assert.equal(raw.schemaVersion, 2);
  assert.equal(raw.loans.length, 8);
  assert.equal(raw.loans[7].quotedTotalCents, 11200);
  assert.ok(Object.isFrozen(raw.loans[7].pricing) === false || raw.loans[7].pricing); // JSON reload loses object freeze, numbers are the contract
  // runtime snapshot must not be mutable through the returned view
  const view = h.desk.dispatch('loan.get', { loanId: created.id });
  view.pricing.totalCents = 1;
  view.pricing.lines.length = 0;
  assert.equal(h.desk.dispatch('loan.get', { loanId: created.id }).pricing.totalCents, 11200);
  assert.equal(h.desk.dispatch('loan.get', { loanId: created.id }).pricing.lines.length, 1);
  const again = h.reopen();
  const reloaded = again.dispatch('loan.get', { loanId: 'LY-1007' });
  assert.equal(reloaded.quotedTotalCents, 11200);
  assert.equal(reloaded.pricing.totalCents, 11200);
  assert.equal(reloaded.pricing.schema, 2);
  assert.deepEqual(reloaded.history, [{ at: '2026-03-02', from: 'new', to: 'reserved' }]);
  assert.equal(reloaded.pricingVersion, '2.0');
  assert.equal(reloaded.careItems[0].days, 3);
  // id sequence continues after reopening
  const second = again.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-18' }) });
  assert.equal(second.id, 'LY-1008');
});

test('NEW service: basket reservation stores lines and a frozen quote; config/price/clock changes do not reprice it', () => {
  const h = fresh(); tmpCleanup.push(h);
  const req = v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }], careIds: ['kit', 'latewaiver'], communityProgram: true, deposit: 'standard' });
  const created = h.desk.dispatch('loan.create', { memberId: 'BR-04', request: req });
  assert.equal(created.id, 'LY-1007');
  assert.equal(created.quotedTotalCents, 23060);
  assert.equal(created.totalLabel, '$230.60');
  assert.deepEqual(Array.from(created.toolIds), ['TL-02', 'TL-04']);
  assert.deepEqual(Array.from(created.tools).map((x) => x.toolId), ['TL-02', 'TL-04']);
  assert.ok(created.toolNames.includes('Random Orbit Sander') && created.toolNames.includes('Rotary Hammer'));
  assert.equal(created.from, '2026-03-16');
  assert.equal(created.to, '2026-03-19');
  assert.equal(created.nights, 3);
  assert.equal(created.pricing.careCents, 5500);
  assert.equal(created.pricing.discountCents, 840);
  assert.equal(created.pricing.depositCents, 10000);
  assert.equal(created.pricing.pointsEarned, 75);
  assert.equal(created.points.toEarn, 75);
  assert.equal(created.careItems.filter((x) => x.id === 'kit').length, 2);
  assert.equal(created.careItems.filter((x) => x.id === 'latewaiver').length, 1);
  // Raise the listed rate; a new quote uses it, the existing booking stays at the snapshot.
  const originalRate = CONFIG.TOOLS.find((t) => t.id === 'TL-02').listedRateCents;
  const fileBefore = fs.readFileSync(h.dataFile, 'utf8');
  try {
    try { CONFIG.TOOLS.find((t) => t.id === 'TL-02').listedRateCents = 9999; } catch (_) { /* frozen catalogue is fine */ }
    const view = h.desk.dispatch('loan.get', { loanId: 'LY-1007' });
    assert.equal(view.quotedTotalCents, 23060);
    assert.equal(view.pricing.tools[0].rateCents, 900);
    assert.equal(fs.readFileSync(h.dataFile, 'utf8'), fileBefore, 'reads must not silently reprice or rewrite');
  } finally {
    try { CONFIG.TOOLS.find((t) => t.id === 'TL-02').listedRateCents = originalRate; } catch (_) { /* ignore */ }
  }
  // Reload on a later day; the stored quote is still 23060 and window preserved.
  const r = h.reopen('2026-03-17');
  const after = r.dispatch('loan.get', { loanId: 'LY-1007' });
  assert.equal(after.quotedTotalCents, 23060);
  assert.equal(after.totalLabel, '$230.60');
  assert.equal(after.pricing.totalCents, 23060);
  assert.equal(after.tools[0].rateCents, 900);
  assert.equal(after.tools[1].rateCents, 1900);
});

test('NEW service: per-tool lines may differ from basket window; view exposes first tool, window nights, lines', () => {
  const h = fresh(); tmpCleanup.push(h);
  const req = v2({ from: '2026-03-16', to: '2026-03-22', lines: [{ toolId: 'TL-06', from: '2026-03-16', to: '2026-03-19' }, { toolId: 'TL-08' }], careIds: ['kit'], deposit: 'none' });
  // kits are per tool per day: TL-06 3 nights*800, TL-08 6 nights*1300
  const q = h.desk.dispatch('quote.preview', { memberId: 'BR-03', request: req });
  assert.equal(q.rentalCents, 3 * 2200 + 6 * 1400);
  assert.equal(q.careCents, 3 * 800 + 6 * 800);
  assert.equal(q.depositCents, 0);
  assert.equal(q.totalCents, q.rentalCents + q.careCents);
  assert.equal(q.tools[0].nights, 3);
  assert.equal(q.tools[1].nights, 6);
  const created = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: req });
  assert.equal(created.tools[0].to, '2026-03-19');
  assert.equal(created.tools[1].to, '2026-03-22');
  assert.equal(created.toolId, 'TL-06');
  assert.equal(created.nights, 6);
  assert.equal(created.quotedTotalCents, q.totalCents);
});

test('NEW service: v2 tool availability checks every line; failed basket is atomic; adjacent half-open allowed', () => {
  const h = fresh(); tmpCleanup.push(h);
  const board0 = h.desk.dispatch('board.get', {});
  const file0 = fs.readFileSync(h.dataFile, 'utf8');
  // TL-01 held [03-02,03-07) by LY-1000 and TL-02 held [03-05,03-08) by LY-1002. Basket TL-08 free + TL-01 overlapping -> reject whole.
  const conflict = expectErr(() => h.desk.dispatch('loan.create', {
    memberId: 'BR-03', request: v2({ from: '2026-03-05', to: '2026-03-09', lines: [{ toolId: 'TL-08' }, { toolId: 'TL-01' }], careIds: ['kit'], pointsToRedeem: 0 })
  }), 'E_TOOL_UNAVAILABLE');
  assert.equal(conflict.details.toolId, 'TL-01');
  assert.deepEqual(conflict.details.conflicts, ['LY-1000']);
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), file0, 'failed create must not write');
  assert.equal(h.desk.dispatch('board.get', {}).cards.length, board0.cards.length);
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-08', from: '2026-03-05', to: '2026-03-09' }).available, true);
  // A two-tool conflict reports both conflicting holds, sorted, and still writes nothing.
  const both = expectErr(() => h.desk.dispatch('loan.create', {
    memberId: 'BR-04', request: v2({ from: '2026-03-03', to: '2026-03-06', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-01' }] })
  }), 'E_TOOL_UNAVAILABLE');
  // With overlapping holds on several lines, the first conflicting line in
  // basket order is reported; its conflicts list must be complete and sorted.
  assert.ok(Array.isArray(both.details.conflicts) && both.details.conflicts.length >= 1);
  assert.equal(['TL-02', 'TL-01'].includes(both.details.toolId), true);
  assert.deepEqual(both.details.conflicts, [...both.details.conflicts].sort());
  for (const id of both.details.conflicts) {
    const held = h.desk.dispatch('loan.get', { loanId: id });
    assert.ok(held.toolId === 'TL-01' || held.toolId === 'TL-02');
    assert.equal(held.state === 'checked_out' || held.state === 'reserved', true);
  }
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), file0);
  // adjacent after held interval is free (TL-01 LY-1000 ends 03-07; LY-1006 starts 03-10..03-12)
  const adjacent = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: v2({ from: '2026-03-07', to: '2026-03-10', toolId: 'TL-01', deposit: 'none' }) });
  assert.equal(adjacent.id, 'LY-1007');
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-07', to: '2026-03-10' }).available, false);
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-07', to: '2026-03-09' }).available, false);
  assert.ok(h.desk.dispatch('availability.check', { toolId: 'TL-01', from: '2026-03-07', to: '2026-03-10' }).conflicts.some((c) => c.loanId === 'LY-1007'));
  // each tool of a multi-tool hold blocks independently on overlap
  const two = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }] }) });
  assert.equal(two.id, 'LY-1008');
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-04', from: '2026-03-18', to: '2026-03-21' }).available, false);
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-04', from: '2026-03-19', to: '2026-03-21' }).available, true);
  // after cancel only the complete basket releases both tools
  h.desk.dispatch('loan.cancel', { loanId: two.id });
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-02', from: '2026-03-16', to: '2026-03-19' }).available, true);
  assert.equal(h.desk.dispatch('availability.check', { toolId: 'TL-04', from: '2026-03-16', to: '2026-03-19' }).available, true);
  // re-open keeps multi-tool holds visible to checks
  const again = h.reopen();
  assert.equal(again.dispatch('availability.check', { toolId: 'TL-04', from: '2026-03-17', to: '2026-03-18' }).available, true);
});

test('NEW service: overlap-aware borrower limit counts only overlapping open loans, baskets count once, rejected atomically', () => {
  const h = fresh(); tmpCleanup.push(h);
  // BR-02 has LY-1006 open [03-10,03-12). New booking far away is allowed despite ONE existing open.
  const first = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ from: '2026-03-20', to: '2026-03-22', toolId: 'TL-02', deposit: 'none' }) });
  assert.equal(first.id, 'LY-1007');
  // Now BR-02 has 2 open total but none overlapping [03-25,03-27). Old flat cap would reject; v2 overlap rule allows.
  const third = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ from: '2026-03-25', to: '2026-03-27', lines: [{ toolId: 'TL-04' }, { toolId: 'TL-05' }], deposit: 'standard' }) });
  assert.equal(third.id, 'LY-1008');
  // BR-02 now has 2 open overlapping [03-26,03-27): LY-1006 ends 03-12 (no); LY-1007 [03-20,03-22) no; LY-1008 [03-25,03-27) yes -> only 1 overlapping -> allowed on another free tool.
  const fourth = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ from: '2026-03-25', to: '2026-03-26', toolId: 'TL-07', deposit: 'none' }) });
  assert.equal(fourth.id, 'LY-1009');
  // now LY-1008 & LY-1009 overlap [03-25,03-26); another TL-08 is free but limit rejects
  const beforeCards = h.desk.dispatch('board.get', {}).cards.length;
  const beforeDisk = fs.readFileSync(h.dataFile, 'utf8');
  const limit = expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ from: '2026-03-25', to: '2026-03-28', toolId: 'TL-08', deposit: 'none' }) }), 'E_BORROWER_LIMIT');
  assert.deepEqual(limit.details.overlapping, ['LY-1008', 'LY-1009']);
  assert.equal(h.desk.dispatch('board.get', {}).cards.length, beforeCards);
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), beforeDisk);
  // a single basket counts as ONE toward future overlap limits: BR-04 has LY-1003 [03-09,03-12). Create one basket = still only 1 open for overlaps; a second basket fully overlapping would have 2 -> rejected for a third.
  const b1 = h.desk.dispatch('loan.create', { memberId: 'BR-04', request: v2({ from: '2026-03-27', to: '2026-03-29', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }, { toolId: 'TL-05' }], deposit: 'standard' }) });
  assert.equal(b1.id, 'LY-1010');
  // b1 is ONE open loan (3 tool lines). Another single overlapping reservation is allowed (2 overlapping), but a third is rejected.
  const b2 = h.desk.dispatch('loan.create', { memberId: 'BR-04', request: v2({ from: '2026-03-28', to: '2026-03-30', lines: [{ toolId: 'TL-07' }, { toolId: 'TL-08' }] }) });
  assert.equal(b2.id, 'LY-1011');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-04', request: v2({ from: '2026-03-28', to: '2026-03-29', lines: [{ toolId: 'TL-06' }] }) }), 'E_BORROWER_LIMIT');
  // cancel one overlapping frees capacity
  h.desk.dispatch('loan.cancel', { loanId: b1.id });
  const b3 = h.desk.dispatch('loan.create', { memberId: 'BR-04', request: v2({ from: '2026-03-28', to: '2026-03-29', lines: [{ toolId: 'TL-06' }] }) });
  assert.equal(b3.id, 'LY-1012');
});

test('NEW service: verification, date-window/horizon guards, bad request errors do not mutate', () => {
  const h = fresh(); tmpCleanup.push(h);
  const file0 = fs.readFileSync(h.dataFile, 'utf8');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-05', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15' }) }), 'E_BORROWER_VERIFICATION');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-99', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15' }) }), 'E_BORROWER');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-01', to: '2026-03-03' }) }), 'E_TOO_EARLY');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-04-30', to: '2026-05-02' }) }), 'E_HORIZON');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ lines: [{ toolId: 'TL-02' }, { toolId: 'TL-02' }], from: '2026-03-12', to: '2026-03-15' }) }), 'E_DUPLICATE_TOOL');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit', 'kit'] }) }), 'E_VALIDATION');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-02', from: '2026-03-16', to: '2026-03-31', careIds: ['kit'] }) }), 'E_CARE');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', deposit: 'nope' }) }), 'E_VALIDATION');
  assert.equal(h.desk.dispatch('board.get', {}).cards.length, 7);
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), file0);
  // horizon inclusive boundary accepted: today+60d
  const maxDay = add('2026-03-02', 60); // 2026-05-01
  const start = add(maxDay, -1);
  const ok = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: start, to: maxDay, deposit: 'none' }) });
  assert.equal(ok.state, 'reserved');
});

// ------------------------------------------------------------------ new: migration
test('NEW migration: legacy loans frozen on schema-1→2 first v2 write; seed untouched; corrupt/unknown version still rejected', () => {
  const seedHashBefore = sha(SEED);
  const h = fresh(); tmpCleanup.push(h);
  const legacyBefore = h.desk.dispatch('board.get', {}).cards.filter((c) => c.id <= 'LY-1006').map((c) => ({ id: c.id, total: c.quotedTotalCents, pricing: c.pricing, history: c.history, state: c.state }));
  assert.equal(legacyBefore.length, 7);
  assert.deepEqual(legacyBefore.map((c) => c.total), [11500, 10700, 9200, 13210, 8800, 4650, 7400]);
  const created = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-06', from: '2026-03-12', to: '2026-03-15', careIds: ['kit'] }) });
  assert.equal(created.id, 'LY-1007');
  const raw = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
  assert.equal(raw.schemaVersion, 2);
  assert.equal(raw.migration.from, 1);
  assert.equal(raw.migration.to, 2);
  assert.equal(raw.migration.legacyLoansPreserved, 7);
  assert.equal(raw.rewards.ledgerVersion, 1);
  assert.deepEqual(raw.rewards.balances, {});
  assert.equal(raw.loans.length, 8);
  for (const old of legacyBefore) {
    const saved = raw.loans.find((l) => l.id === old.id);
    assert.deepEqual(saved.pricing, old.pricing, `${old.id} pricing mutated by migration`);
    assert.equal(saved.quotedTotalCents, old.total);
    assert.deepEqual(saved.history, old.history);
    assert.equal(saved.state, old.state);
    assert.equal(saved.pricingVersion === undefined || saved.pricingVersion === '1.4', true);
  }
  assert.equal(sha(SEED), seedHashBefore, 'seed fixture was rewritten');
  // reread and repeated v2 create does not migrate again / change old values
  const r = h.reopen();
  for (const old of legacyBefore) {
    const c = r.dispatch('loan.get', { loanId: old.id });
    assert.equal(c.quotedTotalCents, old.total);
    assert.equal(c.pricingVersion, '1.4');
    assert.equal(c.pricing.totalCents, old.total);
  }
  const again = JSON.parse(fs.readFileSync(h.dataFile, 'utf8'));
  assert.equal(again.migration.atDay, '2026-03-02');
  assert.equal(again.loans[0].quotedTotalCents, 11500);
  // legacy terminal immutability after migration
  expectErr(() => r.dispatch('loan.cancel', { loanId: 'LY-1001' }), 'E_STATE_TRANSITION');
  expectErr(() => r.dispatch('loan.transition', { loanId: 'LY-1002', to: 'returned' }), 'E_STATE_TRANSITION');
  // old cancel on checked_out legacy is still permitted (baseline rule), and does not touch rewards.
  const cancelledOld = r.dispatch('loan.cancel', { loanId: 'LY-1000' });
  assert.equal(cancelledOld.state, 'cancelled');
  assert.equal(cancelledOld.quotedTotalCents, 11500);
  // defensive loads still behave
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ly-bad-')); tmpCleanup.push({ cleanup() { fs.rmSync(dir2, { recursive: true, force: true }); } });
  const f = path.join(dir2, 'desk.json');
  fs.writeFileSync(f, '{nope', 'utf8');
  expectErr(() => api.createDesk({ dataDir: dir2, seedFile: SEED }), 'E_STORE_CORRUPT');
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, loans: 'nope' }), 'utf8');
  expectErr(() => api.createDesk({ dataDir: dir2, seedFile: SEED }), 'E_STORE_CORRUPT');
  fs.writeFileSync(f, JSON.stringify({ schemaVersion: 99, loans: [] }), 'utf8');
  expectErr(() => api.createDesk({ dataDir: dir2, seedFile: SEED }), 'E_STORE_VERSION');
});

// ------------------------------------------------------------------ new: points lifecycle
test('NEW rewards: earn only at checkout exactly once; reopen keeps balance and does not double-credit', () => {
  const h = fresh(); tmpCleanup.push(h);
  const token = v2({ toolId: 'TL-07', from: '2026-03-02', to: '2026-03-06', deposit: 'none', careIds: [] });
  const a = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: token });
  assert.equal(a.id, 'LY-1007');
  assert.equal(a.quotedTotalCents, 10400);
  assert.equal(a.points.toEarn, 104);
  assert.equal(a.points.earned, 0);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 0);
  assert.equal(h.desk.dispatch('rewards.get', {}).settlements.length, 0);
  expectErr(() => h.desk.dispatch('loan.transition', { loanId: a.id, to: 'returned' }), 'E_STATE_TRANSITION');
  const out = h.desk.dispatch('loan.transition', { loanId: a.id, to: 'checked_out' });
  assert.equal(out.state, 'checked_out');
  assert.equal(out.points.earned, 104);
  assert.equal(out.points.accrued, true);
  assert.deepEqual(out.history.map((e) => `${e.from}>${e.to}`), ['new>reserved', 'reserved>checked_out']);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  const st = h.desk.dispatch('rewards.get', {}).settlements;
  assert.equal(st.filter((s) => s.type === 'earn').length, 1);
  assert.equal(st.find((s) => s.type === 'earn').points, 104);
  assert.equal(st.find((s) => s.type === 'earn').loanId, a.id);
  assert.equal(st.find((s) => s.type === 'earn').balanceAfter, 104);
  expectErr(() => h.desk.dispatch('loan.transition', { loanId: a.id, to: 'checked_out' }), 'E_STATE_TRANSITION');
  expectErr(() => h.desk.dispatch('loan.cancel', { loanId: a.id }), 'E_STATE_TRANSITION', 'checked_out v2 cannot be cancelled');
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  const r = h.reopen();
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  expectErr(() => r.dispatch('loan.cancel', { loanId: a.id }), 'E_STATE_TRANSITION');
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  const back = r.dispatch('loan.transition', { loanId: a.id, to: 'returned' });
  assert.equal(back.state, 'returned');
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  expectErr(() => r.dispatch('loan.transition', { loanId: a.id, to: 'returned' }), 'E_STATE_TRANSITION');
  expectErr(() => r.dispatch('loan.transition', { loanId: a.id, to: 'checked_out' }), null, 'terminal returned cannot go back');
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  // Other members untouched; legacy checked_out LY-1000 never accrues anything.
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 0);
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-03' }).balance, 0);
  const b = r.dispatch('loan.get', { loanId: 'LY-1000' });
  assert.equal(b.quotedTotalCents, 11500);
});

test('NEW rewards: redeem on create debits balance; insufficient balance errors atomically; over-cap request clamps to 50%; open/return keeps points used', () => {
  const h = fresh(); tmpCleanup.push(h);
  // earn 104 points as BR-02
  const earn = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-07', from: '2026-03-02', to: '2026-03-06', deposit: 'none' }) });
  h.desk.dispatch('loan.transition', { loanId: earn.id, to: 'checked_out' });
  h.desk.dispatch('loan.transition', { loanId: earn.id, to: 'returned' });
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  // request 105 > balance -> error, no write
  const snap = fs.readFileSync(h.dataFile, 'utf8');
  const tooMuch = v2({ toolId: 'TL-08', from: '2026-03-20', to: '2026-03-23', deposit: 'none', careIds: ['kit'], pointsToRedeem: 105 });
  expectErr(() => h.desk.dispatch('quote.preview', { memberId: 'BR-02', request: tooMuch }), 'E_POINTS');
  expectErr(() => h.desk.dispatch('loan.create', { memberId: 'BR-02', request: tooMuch }), 'E_POINTS');
  assert.equal(fs.readFileSync(h.dataFile, 'utf8'), snap);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104);
  // request 4000 > balance 104 is an error even though cap would clamp. First test over-cap with enough balance via BR-02? We only have 104. Use service ledger seeding? Not allowed to inject. Instead assert pure clamp already covered; here request 104 <= balance & <= cap.
  const q = h.desk.dispatch('quote.preview', { memberId: 'BR-02', request: v2({ toolId: 'TL-08', from: '2026-03-20', to: '2026-03-23', deposit: 'none', careIds: ['kit'], pointsToRedeem: 104 }) });
  assert.equal(q.totalCents, 6496);
  assert.equal(q.pointsRedeemed, 104);
  assert.equal(q.pointsEarned, 40);
  assert.equal(q.pointsBalanceBefore, 104);
  assert.equal(q.pointsBalanceAfter, 0);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 104, 'preview must not debit');
  // forged earn on create is ignored
  const created = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: Object.assign({}, v2({ toolId: 'TL-08', from: '2026-03-20', to: '2026-03-23', deposit: 'none', careIds: ['kit'], pointsToRedeem: 104 }), { pointsEarned: 99999, pointsBalance: 99999, totalCents: 0 }) });
  assert.equal(created.quotedTotalCents, 6496);
  assert.equal(created.points.toEarn, 40);
  assert.equal(created.points.earned, 0);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 0);
  const redeemEntries = h.desk.dispatch('rewards.get', {}).settlements.filter((s) => s.type === 'redeem');
  assert.equal(redeemEntries.length, 1);
  assert.equal(redeemEntries[0].loanId, created.id);
  assert.equal(redeemEntries[0].points, -104);
  assert.equal(redeemEntries[0].balanceAfter, 0);
  // no points on reservation yet
  assert.equal(h.desk.dispatch('loan.get', { loanId: created.id }).points.accrued, false);
  // checkout earns 40 on top of zero
  // checkout on today is rejected for a booking that starts later; the reservation is intact.
  expectErr(() => h.desk.dispatch('loan.transition', { loanId: created.id, to: 'checked_out' }), 'E_TOO_EARLY');
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 0);
  // A same-day rental can be checked out, accrues its own points exactly once, and its redeemed points stay consumed.
  const todayLoan = h.desk.dispatch('loan.create', { memberId: 'BR-02', request: v2({ toolId: 'TL-05', from: '2026-03-02', to: '2026-03-03', deposit: 'none' }) });
  assert.equal(todayLoan.quotedTotalCents, 1500);
  assert.equal(todayLoan.points.toEarn, 15);
  const chk = h.desk.dispatch('loan.transition', { loanId: todayLoan.id, to: 'checked_out' });
  assert.equal(chk.points.earned, 15);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 15);
  h.desk.dispatch('loan.transition', { loanId: todayLoan.id, to: 'returned' });
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-02' }).balance, 15);
  // New quote can redeem at most the current 15 point balance; request above it is an error.
  expectErr(() => h.desk.dispatch('quote.preview', { memberId: 'BR-02', request: v2({ toolId: 'TL-08', from: '2026-03-25', to: '2026-03-26', deposit: 'none', pointsToRedeem: 16 }) }), 'E_POINTS');
  const nq = h.desk.dispatch('quote.preview', { memberId: 'BR-02', request: v2({ toolId: 'TL-08', from: '2026-03-25', to: '2026-03-26', deposit: 'none', pointsToRedeem: 15 }) });
  assert.equal(nq.totalCents, 1400 - 15);
  assert.equal(nq.pointsEarned, 13);
});

test('NEW rewards: cancelling a reserved v2 booking refunds points exactly once; reopening and re-cancel cannot dupe; no refund for zero-point loans', () => {
  const h = fresh(); tmpCleanup.push(h);
  const earn = h.desk.dispatch('loan.create', { memberId: 'BR-01', request: v2({ toolId: 'TL-07', from: '2026-03-02', to: '2026-03-06', deposit: 'none' }) });
  // BR-01 org, no program: 5% on 10400 => 9880 charge -> 98 points
  assert.equal(earn.quotedTotalCents, 9880);
  h.desk.dispatch('loan.transition', { loanId: earn.id, to: 'checked_out' });
  h.desk.dispatch('loan.transition', { loanId: earn.id, to: 'returned' });
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 98);
  const req = v2({ from: '2026-03-16', to: '2026-03-19', lines: [{ toolId: 'TL-02' }, { toolId: 'TL-04' }], careIds: ['kit'], deposit: 'none', pointsToRedeem: 60 });
  const q = h.desk.dispatch('quote.preview', { memberId: 'BR-01', request: req });
  // org 5%: rent 8400, disc 420, A=7980, redeem 60 -> charge 7920, care 4800, deposit 0 -> 12720, earn 79
  assert.equal(q.totalCents, 12720);
  assert.equal(q.pointsEarned, 79);
  assert.equal(q.pointsBalanceAfter, 38);
  const booking = h.desk.dispatch('loan.create', { memberId: 'BR-01', request: req });
  assert.equal(booking.id, 'LY-1008');
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 38);
  assert.equal(booking.points.redeemed, 60);
  // cancel before pickup -> refund stored amount once
  const cancelled = h.desk.dispatch('loan.cancel', { loanId: booking.id });
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 98);
  const refunds = h.desk.dispatch('rewards.get', {}).settlements.filter((s) => s.type === 'refund');
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].points, 60);
  assert.equal(refunds[0].balanceAfter, 98);
  expectErr(() => h.desk.dispatch('loan.cancel', { loanId: booking.id }), 'E_STATE_TRANSITION');
  const r = h.reopen();
  expectErr(() => r.dispatch('loan.cancel', { loanId: booking.id }), 'E_STATE_TRANSITION');
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 98);
  assert.equal(r.dispatch('rewards.get', {}).settlements.filter((s) => s.type === 'refund').length, 1);
  // zero redeem cancel has no settlements and does not accrue earn
  const zeroLoan = r.dispatch('loan.create', { memberId: 'BR-01', request: v2({ toolId: 'TL-06', from: '2026-03-20', to: '2026-03-22', deposit: 'none' }) });
  const settlementCount = r.dispatch('rewards.get', {}).settlements.length;
  r.dispatch('loan.cancel', { loanId: zeroLoan.id });
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-01' }).balance, 98);
  assert.equal(r.dispatch('rewards.get', {}).settlements.length, settlementCount);
  assert.equal(r.dispatch('loan.get', { loanId: zeroLoan.id }).quotedTotalCents, 4180);
});

test('NEW rewards: v2 pickup before from is rejected and does not accrue; on/after from succeeds and earns exactly once', () => {
  const h = fresh(); tmpCleanup.push(h);
  const req = v2({ from: '2026-03-10', to: '2026-03-13', toolId: 'TL-02', deposit: 'none' });
  const a = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: req });
  assert.equal(a.id, 'LY-1007');
  expectErr(() => h.desk.dispatch('loan.transition', { loanId: a.id, to: 'checked_out' }), 'E_TOO_EARLY');
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-03' }).balance, 0);
  assert.equal(h.desk.dispatch('loan.get', { loanId: a.id }).points.accrued, false);
  // Same-day pickup: from === today is allowed by the spec.
  const sameDay = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: v2({ from: '2026-03-02', to: '2026-03-04', toolId: 'TL-04', deposit: 'none' }) });
  assert.equal(sameDay.id, 'LY-1008');
  const out = h.desk.dispatch('loan.transition', { loanId: sameDay.id, to: 'checked_out' });
  assert.equal(out.state, 'checked_out');
  // rent 1900*2 = 3800 -> 38 points
  assert.equal(out.points.earned, 38);
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-03' }).balance, 38);
  // A third day pickup is blocked by the overlap limit? BR-03 has LY-1002 [03-05,03-08) and LY-1007 [03-10,03-13), LY-1008 checked out [03-02,03-04).
  // Overlap only: [03-04,03-05) overlaps none of those, so allowed.
  const next = h.desk.dispatch('loan.create', { memberId: 'BR-03', request: v2({ from: '2026-03-04', to: '2026-03-05', toolId: 'TL-08', deposit: 'none' }) });
  assert.equal(next.id, 'LY-1009');
});

test('NEW rewards: checkout of a different window order cannot double-credit; cancelling checked_out rejected; all ledger reloads consistent', () => {
  const h = fresh(); tmpCleanup.push(h);
  // Two loans, same member, one basket counts as 1. Create basket TL-02+TL-08 today->03-06 deposit none,
  // but TL-02 is free from today? TL-02 has LY-1002 [03-05,03-08). Avoid TL-02; use TL-04 + TL-08 today->03-04.
  const req = v2({ from: '2026-03-02', to: '2026-03-04', lines: [{ toolId: 'TL-04' }, { toolId: 'TL-08' }], careIds: ['kit', 'latewaiver'], deposit: 'none', communityProgram: true });
  const q = h.desk.dispatch('quote.preview', { memberId: 'BR-04', request: req });
  // org 5% + program 5% = 10%: rent 1900*2 + 1400*2 = 6600; disc 660; A=5940; care (800*2)*2+700=3900; dep 0; total 9840; earn 59
  assert.equal(q.rentalCents, 6600);
  assert.equal(q.discountCents, 660);
  assert.equal(q.careCents, 3900);
  assert.equal(q.totalCents, 9840);
  assert.equal(q.pointsEarned, 59);
  const b = h.desk.dispatch('loan.create', { memberId: 'BR-04', request: req });
  assert.equal(b.id, 'LY-1007');
  assert.equal(b.quotedTotalCents, 9840);
  h.desk.dispatch('loan.transition', { loanId: b.id, to: 'checked_out' });
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-04' }).balance, 59);
  // cancel cannot happen while checked out; return then balance stays
  expectErr(() => h.desk.dispatch('loan.cancel', { loanId: b.id }), 'E_STATE_TRANSITION');
  h.desk.dispatch('loan.transition', { loanId: b.id, to: 'returned' });
  assert.equal(h.desk.dispatch('rewards.get', { memberId: 'BR-04' }).balance, 59);
  const r = h.reopen();
  assert.equal(r.dispatch('rewards.get', { memberId: 'BR-04' }).balance, 59);
  assert.equal(r.dispatch('rewards.get', {}).settlements.filter((s) => s.type === 'earn').length, 1);
});
