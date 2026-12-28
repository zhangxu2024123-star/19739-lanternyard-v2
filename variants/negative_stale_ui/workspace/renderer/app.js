'use strict';
/*
 * Renderer for the Lanternyard front desk (v2.0 capable).
 *
 * This file is presentation only. Every price, care charge, points movement
 * and availability decision is computed by the main-process desk service and
 * arrives over the narrow contextBridge API. The renderer keeps views, never
 * authoritative prices: whatever the service returns is what is shown.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const state = {
    boot: null, board: null, rewards: null,
    quote: null, quoteError: null, quoteKey: null, notice: null,
    selectedMember: 'BR-02', draft: null, draftKey: null, busy: false,
    previewSeq: 0, panel: 'single'
  };
  const bridge = window.lanternyard;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  async function call(method, payload) {
    if (!bridge || !bridge.desk) return { ok: false, error: { code: 'E_BRIDGE', message: 'Desktop bridge is unavailable.' } };
    try {
      const reply = await bridge.desk.dispatch(method, payload);
      return reply && typeof reply.ok === 'boolean' ? reply : { ok: false, error: { code: 'E_BRIDGE', message: 'The desk returned no response.' } };
    } catch (err) {
      return { ok: false, error: { code: 'E_BRIDGE', message: String((err && err.message) || err) } };
    }
  }
  function money(cents) {
    if (window.lanternyard && typeof window.lanternyard.formatMoney === 'function') return window.lanternyard.formatMoney(cents);
    const safe = Number.isInteger(cents) && cents >= 0 ? cents : 0;
    return '$' + Math.floor(safe / 100) + '.' + String(safe % 100).padStart(2, '0');
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function shortDay(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(iso || '—');
    return MONTHS[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10));
  }
  function longDay(iso) {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(iso || '—');
    return shortDay(iso) + ', ' + iso.slice(0, 4);
  }
  function memberById(id) { return ((state.boot && state.boot.borrowers) || []).find((b) => b.id === id) || null; }
  function toolById(id) { return ((state.boot && state.boot.tools) || []).find((t) => t.id === id) || null; }
  function careById(id) { return ((state.boot && state.boot.carePlans) || []).find((c) => c.id === id) || null; }
  function errorText(err) { return err && err.message ? err.message : 'The request could not be completed.'; }
  function nightsBetween(from, to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return NaN;
    return Math.round((Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))) / 86400000);
  }

  // ------------------------------------------------------------------ notice
  function setNotice(kind, title, detail, badge) {
    state.notice = { kind, title, detail, badge };
    const el = $('notice');
    el.className = 'notice ' + kind;
    el.innerHTML = '<span class="badge" data-testid="notice-code">' + esc(badge || (kind === 'error' ? 'NOTICE' : 'DONE')) + '</span>' +
      '<div><strong>' + esc(title) + '</strong>' + (detail ? '<small>' + esc(detail) + '</small>' : '') + '</div>';
    el.hidden = false;
  }
  function clearNotice() { state.notice = null; $('notice').hidden = true; }

  // ------------------------------------------------------------ static lists
  function renderStaticLists() {
    const b = state.boot;
    $('memberId').innerHTML = b.borrowers.map((m) =>
      '<option value="' + esc(m.id) + '">' + esc(m.name) + ' · ' + esc(m.id) + '</option>'
    ).join('');
    const toolOptions = b.tools.map((t) => '<option value="' + esc(t.id) + '">' + esc(t.name) + ' · ' + esc(t.id) + '</option>').join('');
    if ($('toolId')) $('toolId').innerHTML = toolOptions;
    if ($('basket-tool')) $('basket-tool').innerHTML = toolOptions;
    if ($('basket-tool-2')) $('basket-tool-2').innerHTML = '<option value="">— none —</option>' + toolOptions;
    const perDay = b.policy && b.policy.careBilling === 'per_day';
    $('care-list').innerHTML = b.carePlans.map((c) => {
      const whole = c.coverage === 'whole_loan';
      return '<label class="care-option" data-care="' + esc(c.id) + '">' +
        '<input type="checkbox" name="careIds" value="' + esc(c.id) + '">' +
        '<span class="care-copy"><b>' + esc(c.label) + '</b><small>' + (whole ? 'once per loan' : (perDay ? 'per tool, per day' : 'per loan')) + '</small></span>' +
        '<span class="care-fee">' + esc(money(c.feeCents)) + (whole || !perDay ? '' : ' / day') + '</span>' +
      '</label>';
    }).join('');
  }

  function renderMemberAndTool() {
    const m = memberById($('memberId').value);
    if (m) {
      let tags = m.verified ? '<span class="mini-tag">Verified borrower</span>' : '<span class="mini-tag warn">Not verified · booking blocked</span>';
      if (m.kind === 'organization') tags += '<span class="mini-tag gold">Organization · 5% rental loyalty</span>';
      else tags += '<span class="mini-tag">Individual</span>';
      tags += '<span class="mini-tag gold" data-testid="points-badge">' + esc(pointsFor(m.id)) + ' pts available</span>';
      $('member-card').innerHTML = tags;
    }
    const t = toolById($('toolId').value);
    if (t) {
      $('tool-card').innerHTML = '<span class="mini-tag">' + esc(money(t.listedRateCents)) + ' / day</span><span>' + esc(t.blurb) + '</span>';
      const dep = Number.isSafeInteger(t.standardDepositCents) ? t.standardDepositCents : 5000;
      $('standard-deposit-label').textContent = 'Standard · ' + money(dep);
    }
  }

  function pointsFor(memberId) {
    if (!memberId) return 0;
    const pockets = [];
    if (state.rewards && state.rewards.balances) pockets.push(state.rewards.balances[memberId]);
    if (state.board && state.board.rewards && state.board.rewards.balances) pockets.push(state.board.rewards.balances[memberId]);
    if (state.boot && state.boot.rewards && state.boot.rewards.balances) pockets.push(state.boot.rewards.balances[memberId]);
    const value = pockets.find((v) => Number.isSafeInteger(v));
    return value === undefined ? 0 : value;
  }

  // ------------------------------------------------------------- form model
  function readPanel() {
    return state.panel === 'basket' ? 'basket' : 'single';
  }
  function singleRequestFromForm() {
    const careIds = Array.from(document.querySelectorAll('#care-list input[type="checkbox"]:checked')).map((el) => el.value);
    const dep = document.querySelector('input[name="deposit"]:checked');
    return {
      pricingVersion: '2.0',
      toolId: $('toolId').value, from: $('from').value, to: $('to').value,
      careIds, deposit: dep ? dep.value : 'standard',
      communityProgram: $('communityProgram').checked,
      pointsToRedeem: Number($('pointsToRedeem').value || 0)
    };
  }
  function basketRequestFromForm() {
    const careIds = Array.from(document.querySelectorAll('#care-list input[type="checkbox"]:checked')).map((el) => el.value);
    const lines = [{ toolId: $('basket-tool').value }];
    const second = $('basket-tool-2').value;
    if (second) lines.push({ toolId: second });
    return {
      pricingVersion: '2.0', from: $('bfrom').value, to: $('bto').value, lines, careIds,
      communityProgram: $('communityProgram').checked,
      deposit: 'standard',
      pointsToRedeem: Number($('pointsToRedeem').value || 0)
    };
  }
  function requestFromForm() { return readPanel() === 'basket' ? basketRequestFromForm() : singleRequestFromForm(); }
  function keyFor(memberId, request) { return JSON.stringify({ memberId, request }); }

  function renderRange() {
    const basket = readPanel() === 'basket';
    const from = basket ? $('bfrom').value : $('from').value;
    const to = basket ? $('bto').value : $('to').value;
    let line = 'Choose whole calendar days.';
    if (/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      const nights = nightsBetween(from, to);
      if (nights > 0) line = '<b>' + nights + (nights === 1 ? ' night' : ' nights') + '</b><span>' + esc(shortDay(from)) + ' → ' + esc(shortDay(to)) + '</span>';
      else line = '<span>Return day must be after pickup day.</span>';
    }
    $('range-hint').innerHTML = line;
  }

  // --------------------------------------------------------------- quote view
  function renderQuote() {
    const q = state.quote;
    const body = $('quote-body');
    const status = $('quote-status');
    if (!q) {
      body.innerHTML = '<div class="quote-empty"><span class="mark">?</span><span>' +
        (state.quoteError ? esc(errorText(state.quoteError)) + ' <b>[' + esc(state.quoteError.code || 'E_ERROR') + ']</b>' : 'No valid quote yet. Fix the booking details and refresh the price.') +
        '</span></div>';
      status.textContent = 'Needs attention';
      return;
    }
    const tools = Array.isArray(q.tools) ? q.tools : [];
    const careLines = (q.lines || []).filter((l) => l.kind === 'care');
    const rateRows = tools.map((t) =>
      '<div class="rate-row" data-testid="rate-' + esc(t.toolId) + '"><b>' + esc(t.toolId) + '</b><i></i><span>' + esc(money(t.rateCents)) + ' × ' + esc(t.nights) + (t.nights === 1 ? ' night' : ' nights') + '</span><i></i><span>' + esc(shortDay(t.from)) + ' – ' + esc(shortDay(t.to)) + '</span></div>'
    ).join('');
    const careRows = careLines.map((l) =>
      '<div class="b-line care" data-testid="care-line-' + esc(l.careId) + '-' + esc(l.toolId) + '"><span class="desc">' + esc(l.label) + '<small>' + (l.days === 1 && l.label === 'Late-return waiver' ? 'once per loan × ' : esc(l.days) + (Number(l.days) === 1 ? ' day' : ' days') + ' × ') + esc(money(l.feeCents)) + '</small></span><span class="amt">' + esc(money(l.amountCents)) + '</span></div>'
    ).join('');
    const discount = q.discountCents > 0
      ? '<div class="b-line discount"><span class="desc">Loyalty &amp; programme savings <small>' + esc(q.discountPercent) + '% off rental</small></span><span class="amt" data-testid="discount">−' + esc(money(q.discountCents)) + '</span></div>'
      : '';
    const pointsLine = q.pointsRedeemed > 0
      ? '<div class="b-line discount" data-testid="points-line"><span class="desc">Reward points applied <small>' + esc(q.pointsRedeemed) + ' points</small></span><span class="amt">−' + esc(money(q.pointsRedeemCents)) + '</span></div>'
      : '';
    const careTotal = q.careCents > 0
      ? '<div class="b-line"><span class="desc"><b>Total care plans</b></span><span class="amt" data-testid="care-total">' + esc(money(q.careCents)) + '</span></div>'
      : '<div class="b-line"><span class="desc"><b>Total care plans</b></span><span class="amt" data-testid="care-total">' + esc(money(q.careCents)) + '</span></div>';
    const earn = Number.isSafeInteger(q.pointsEarned) ? '<span data-testid="earn-preview">Earn <b>' + esc(q.pointsEarned) + ' points</b> when checked out.</span> ' : '';
    const balanceNote = Number.isSafeInteger(q.pointsBalanceAfter) && Number.isInteger(q.pointsRedeemed) && q.pointsRedeemed > 0
      ? '<span data-testid="points-after">Balance after using points: <b>' + esc(q.pointsBalanceAfter) + '</b>. </span>' : '';
    body.innerHTML =
      '<div class="quote-grid" data-testid="quote-grid">' +
        '<div>' +
          rateRows +
          '<div class="breakdown">' +
            '<div class="b-line"><span class="desc">Daily rental subtotal</span><span class="amt" data-testid="rental">' + esc(money(q.rentalCents)) + '</span></div>' +
            discount + pointsLine + careRows + careTotal +
            '<div class="b-line deposit"><span class="desc">Refundable deposit</span><span class="amt" data-testid="deposit">' + esc(money(q.depositCents)) + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="total-box" data-schema="' + esc(q.schema) + '">' +
          '<span class="total-label">Estimated total</span>' +
          '<strong class="total" data-testid="quote-total">' + esc(money(q.totalCents)) + '</strong>' +
          '<span class="total-note"><b>' + esc(money(q.rentalCents - q.discountCents - (q.pointsRedeemCents || 0))) + '</b> rental after savings · <b>' + esc(money(q.careCents)) + '</b> care · <b>' + esc(money(q.depositCents)) + '</b> deposit<br>' + balanceNote + earn + '</span>' +
        '</div>' +
      '</div>';
    status.textContent = tools.length > 1 ? 'Draft · ' + tools.length + ' tools, not reserved' : 'Draft · not reserved';
  }

  function syncButtons() {
    const m = memberById($('memberId').value);
    const unsigned = !m || !m.verified;
    $('btn-reserve').disabled = state.busy || !state.quote || unsigned;
    $('btn-preview').disabled = state.busy;
    if (!state.quote) $('quote-status').textContent = 'Needs attention';
    else if (unsigned) $('quote-status').textContent = 'Preview only · verification required';
  }

  async function refreshPreview(showError) {
    const seq = ++state.previewSeq;
    const memberId = $('memberId').value;
    const request = requestFromForm();
    const result = await call('quote.preview', { memberId, request });
    if (seq !== state.previewSeq) return result;
    if (result.ok) {
      state.quote = result.data;
      state.quoteError = null;
      state.quoteKey = keyFor(memberId, request);
      if (state.notice && state.notice.kind === 'error' && state.notice.badge !== 'E_BORROWER_VERIFICATION' && state.notice.badge !== 'E_BORROWER') {
        // A valid quote supersedes earlier price/range errors. Guard messages
        // (verification) clear only when the borrower changes.
        clearNotice();
      }
    } else {
      state.quote = null;
      state.quoteError = result.error;
      state.quoteKey = keyFor(memberId, request);
      if (showError) setNotice('error', 'This booking needs attention', errorText(result.error) + ' [' + (result.error.code || 'E_ERROR') + ']', result.error.code || 'E_ERROR');
    }
    renderQuote();
    renderRange();
    renderRewards();
    syncButtons();
    return result;
  }

  // ----------------------------------------------------------- shelf / board
  function renderShelf() {
    const board = state.board;
    if (!board) return;
    $('shelf-date').textContent = longDay(board.today);
    $('shelf-list').innerHTML = board.availability.map((row) => {
      const out = row.availableToday === false;
      return '<div class="shelf-tile' + (out ? ' out' : '') + '" data-testid="shelf-' + esc(row.toolId) + '" data-available="' + String(!out) + '">' +
        '<span class="t-id">' + esc(row.toolId) + '</span>' +
        '<span class="t-name">' + esc(row.name) + '</span>' +
        '<span class="t-state">' + (out ? 'Out · ' + esc((row.heldByToday || []).join(', ')) : 'On the shelf') + '</span>' +
      '</div>';
    }).join('');
  }

  function renderBoard() {
    const board = state.board;
    if (!board) return;
    renderShelf();
    const c = board.counts;
    const tiles = [
      ['Open', c.open, 'open', 'open'], ['In use', c.checkedOut, 'checkedOut', 'in-use'], ['Reserved', c.reserved, 'reserved', 'reserved'],
      ['Returned', c.returned, 'returned', 'returned'], ['Cancelled', c.cancelled, 'cancelled', 'cancelled']
    ];
    $('board-counts').innerHTML = tiles.map((t) =>
      '<div class="count-tile ' + t[2] + '" data-testid="count-' + t[3] + '"><strong>' + esc(t[1]) + '</strong><span>' + esc(t[0]) + '</span></div>'
    ).join('');
    $('loan-count').textContent = board.cards.length + (board.cards.length === 1 ? ' loan' : ' loans');
    $('loan-ledger').innerHTML = board.cards.map((loan) => {
      const cls = loan.state === 'reserved' ? 'is-draft' : (loan.state === 'checked_out' ? 'is-open' : 'is-closed');
      const tags = (loan.careIds || []).map((id) => '<span class="loan-tag">' + esc((careById(id) || { label: id }).label) + '</span>').join('');
      const extras = tags + (loan.communityProgram ? '<span class="loan-tag program">Community −5%</span>' : '') + (loan.deposit === 'none' ? '<span class="loan-tag waived">Deposit waived</span>' : '') +
        (loan.schema === 2 ? '<span class="loan-tag">v2.0</span>' : '');
      const buttons = [];
      if (loan.state === 'reserved') {
        if (board.today >= loan.from && board.today < loan.to) buttons.push('<button type="button" class="action-btn" data-action="checkout" data-loan="' + esc(loan.id) + '" data-testid="checkout-' + esc(loan.id) + '">Check out</button>');
        buttons.push('<button type="button" class="action-btn danger" data-action="cancel" data-loan="' + esc(loan.id) + '" data-testid="cancel-' + esc(loan.id) + '">Cancel reservation</button>');
      } else if (loan.state === 'checked_out') {
        if (loan.schema === 2) buttons.push('<button type="button" class="action-btn" data-action="return" data-loan="' + esc(loan.id) + '" data-testid="return-' + esc(loan.id) + '">Mark returned</button>');
      }
      const toolNames = Array.isArray(loan.toolNames) && loan.toolNames.length ? loan.toolNames.join(' + ') : loan.toolName;
      return '<article class="loan-card ' + cls + '" data-testid="loan-' + esc(loan.id) + '" data-state="' + esc(loan.state) + '" data-schema="' + esc(loan.schema) + '">' +
        '<div class="loan-head"><span class="loan-id">' + esc(loan.id) + '</span><span class="state-badge ' + esc(loan.state) + '">' + esc(loan.state.replace('_', ' ')) + '</span><span class="loan-total" data-testid="total-' + esc(loan.id) + '">' + esc(loan.totalLabel || money(loan.quotedTotalCents)) + '</span></div>' +
        '<div class="loan-main"><span class="loan-tool">' + esc(toolNames) + '</span><span class="loan-meta">' + esc(loan.memberName) + '</span><span class="loan-meta">' + esc(shortDay(loan.from)) + ' → ' + esc(shortDay(loan.to)) + ' · ' + esc(loan.nights) + (loan.nights === 1 ? ' night' : ' nights') + '</span></div>' +
        (extras ? '<div class="loan-tags">' + extras + '</div>' : '') +
        (buttons.length ? '<div class="loan-actions">' + buttons.join('') + '<span class="loan-history">' + esc((loan.history || []).length) + ' event' + ((loan.history || []).length === 1 ? '' : 's') + '</span></div>' : '') +
      '</article>';
    }).join('') || '<div class="ledger-empty">No loans in the ledger yet.</div>';
  }

  async function refreshBoard() {
    const board = await call('board.get', {});
    if (board.ok) state.board = board.data;
    else setNotice('error', 'The ledger could not be read', errorText(board.error) + ' [' + (board.error.code || 'E_ERROR') + ']', board.error.code || 'E_ERROR');
    renderBoard();
    return board;
  }
  function renderRewards() {
    if (!state.rewards) return;
    const memberId = $('memberId').value;
    const balances = state.rewards.balances || {};
    const raw = Object.prototype.hasOwnProperty.call(balances, memberId) ? balances[memberId] : 0;
    const balance = Number.isSafeInteger(raw) && raw > 0 ? raw : 0;
    const badge = $('member-card').querySelector('[data-testid="points-badge"]');
    if (badge) badge.textContent = balance + ' pts available';
    const t = toolById($('toolId').value);
    if (t) {
      const dep = Number.isSafeInteger(t.standardDepositCents) ? t.standardDepositCents : 5000;
      $('standard-deposit-label').textContent = 'Standard · ' + money(dep);
    }
  }
  async function refreshRewards(memberId) {
    const r = await call('rewards.get', { memberId: memberId || $('memberId').value });
    if (r.ok) state.rewards = r.data;
    return r;
  }

  // ------------------------------------------------------------- mutations
  async function reserve() {
    if (state.busy || $('btn-reserve').disabled) return;
    state.busy = true;
    syncButtons();
    const memberId = $('memberId').value;
    const request = requestFromForm();
    if (state.quote && state.quoteKey !== keyFor(memberId, request)) await refreshPreview(false);
    const result = await call('loan.create', { memberId, request });
    state.busy = false;
    // The ledger is authoritative, not the local success flag: whatever the
    // main process recorded is what cards, counts and rewards show afterwards.
    await refreshRewards(memberId);
    await refreshBoard();
    await refreshPreview(false);
    renderRewards();
    if (result.ok) {
      const loan = result.data;
      const names = Array.isArray(loan.toolNames) ? loan.toolNames.join(' + ') : loan.toolName;
      setNotice('success', loan.id + ' is reserved for ' + loan.memberName, names + ' · ' + shortDay(loan.from) + ' → ' + shortDay(loan.to) + ' · ' + (loan.totalLabel || money(loan.quotedTotalCents)) + '. Ledger, credits and shelf are up to date.', loan.state.toUpperCase());
    } else {
      let detail = errorText(result.error) + ' [' + (result.error.code || 'E_ERROR') + ']';
      if (result.error.details && Array.isArray(result.error.details.conflicts) && result.error.details.conflicts.length) detail += ' Conflicting holds: ' + result.error.details.conflicts.join(', ') + '.';
      setNotice('error', 'Could not reserve this tool', detail, result.error.code || 'E_ERROR');
    }
  }

  async function handleLoanAction(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn || state.busy) return;
    const loanId = btn.getAttribute('data-loan');
    const action = btn.getAttribute('data-action');
    state.busy = true;
    syncButtons();
    const result = await (action === 'cancel'
      ? call('loan.cancel', { loanId })
      : call('loan.transition', { loanId, to: action === 'checkout' ? 'checked_out' : 'returned' }));
    state.busy = false;
    // Re-read the authoritative board + rewards even if a call reported an
    // error, so the page never shows a stale pre-action view.
    await refreshRewards($('memberId').value);
    await refreshBoard();
    await refreshPreview(false);
    renderRewards();
    if (result.ok) {
      const loan = result.data;
      const verb = action === 'checkout' ? 'checked out' : (action === 'cancel' ? 'cancelled' : 'marked returned');
      setNotice('success', loan.id + ' ' + verb, loan.toolName + ' · ' + loan.memberName + ' · recorded on ' + longDay(state.board ? state.board.today : ''), loan.state.toUpperCase());
    } else {
      setNotice('error', 'Could not update ' + loanId, errorText(result.error) + ' [' + (result.error.code || 'E_ERROR') + ']', result.error.code || 'E_ERROR');
    }
  }

  // ----------------------------------------------------------- panel switching
  function selectPanel(panel) {
    state.panel = panel === 'basket' ? 'basket' : 'single';
    const basket = state.panel === 'basket';
    $('single-fields').hidden = basket;
    $('basket-fields').hidden = !basket;
    $('tab-single').setAttribute('aria-selected', String(!basket));
    $('tab-basket').setAttribute('aria-selected', String(basket));
    $('tab-single').classList.toggle('active', !basket);
    $('tab-basket').classList.toggle('active', basket);
    $('compose-heading').textContent = basket ? 'Combine a short basket' : 'Quote & reserve a tool';
    $('panel-mode').textContent = basket ? 'Multi-tool booking' : 'Single-tool booking';
  }

  // ------------------------------------------------------------------ boot
  async function bootApp() {
    const bootRes = await call('desk.bootstrap', {});
    if (!bootRes.ok) {
      setNotice('error', 'The counter could not start.', errorText(bootRes.error), (bootRes.error && bootRes.error.code) || 'E_ERROR');
      return;
    }
    state.boot = bootRes.data;
    state.rewards = state.boot.rewards || null;
    $('desk-date').textContent = longDay(state.boot.desk.today);
    $('desk-branch').textContent = state.boot.desk.branch;
    const perDay = state.boot.policy && state.boot.policy.careBilling === 'per_day';
    $('policy-pill').textContent = perDay ? 'Care plans billed per day' : 'Care plans per loan';
    renderStaticLists();
    $('memberId').value = 'BR-02';
    $('toolId').value = 'TL-06';
    // Defaults are derived from the desk clock, never hard-coded dates: a
    // desk re-opened on a later day still lands on a valid upcoming window.
    const today = state.boot.desk.today;
    const dayAfter = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
    $('from').value = dayAfter(today, 10);
    $('to').value = dayAfter(today, 13);
    $('bfrom').value = dayAfter(today, 10);
    $('bto').value = dayAfter(today, 13);
    $('basket-tool').value = 'TL-02';
    $('basket-tool-2').value = 'TL-06';
    renderMemberAndTool();
    await refreshBoard();
    await refreshRewards('BR-02');
    renderRewards();
    await refreshPreview(true);

    const compose = $('booking-form');
    compose.addEventListener('submit', (e) => e.preventDefault());
    // NEGATIVE VARIANT (intentional bug): basket edits only repaint the range hint; the
    // previously fetched quote stays on screen until the user presses Refresh price.
    compose.addEventListener('input', () => { renderRange(); if (state.panel !== 'basket') void refreshPreview(true); });
    compose.addEventListener('change', () => { renderRange(); if (state.panel !== 'basket') void refreshPreview(true); });
    $('memberId').addEventListener('change', async () => {
      state.rewards = null;
      const picked = $('memberId').value;
      await refreshRewards(picked);
      renderRewards();
      if ($('memberId').value !== picked) return;
      const m = memberById(picked);
      if (m && !m.verified) setNotice('error', 'This borrower is not verified', m.name + ' cannot create a reservation yet. You can still preview a quote.', 'E_BORROWER_VERIFICATION');
      else if (state.notice && state.notice.badge === 'E_BORROWER_VERIFICATION') clearNotice();
      void refreshPreview(true);
    });
    $('btn-preview').addEventListener('click', () => { void refreshPreview(true); });
    $('btn-reserve').addEventListener('click', () => { void reserve(); });
    $('loan-ledger').addEventListener('click', (event) => { void handleLoanAction(event); });
    $('tab-single').addEventListener('click', () => { selectPanel('single'); renderRange(); void refreshPreview(true); });
    $('tab-basket').addEventListener('click', () => { selectPanel('basket'); renderRange(); void refreshPreview(true); });
    selectPanel('single');
    document.documentElement.setAttribute('data-desk-ready', 'true');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { void bootApp(); });
  else { void bootApp(); }
}());
