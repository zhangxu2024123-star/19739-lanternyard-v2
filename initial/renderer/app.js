'use strict';
/*
 * Lanternyard renderer. This file is UI only: every price, eligibility rule
 * and state transition is decided by the main-process desk service.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const state = { boot: null, quote: null, board: null, notice: null, busy: false, previewSeq: 0 };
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
  function memberById(id) { return (state.boot.borrowers || []).find((b) => b.id === id) || null; }
  function toolById(id) { return (state.boot.tools || []).find((t) => t.id === id) || null; }
  function errorText(err) { return err && err.message ? err.message : 'The request could not be completed.'; }

  function requestFromForm() {
    const careIds = Array.from(document.querySelectorAll('#care-list input[type="checkbox"]:checked')).map((el) => el.value);
    const dep = document.querySelector('input[name="deposit"]:checked');
    return {
      toolId: $('toolId').value,
      from: $('from').value,
      to: $('to').value,
      careIds,
      deposit: dep ? dep.value : 'standard',
      communityProgram: $('communityProgram').checked
    };
  }

  function showNotice(kind, title, detail, badge) {
    const el = $('notice');
    el.className = 'notice ' + kind;
    el.innerHTML = '<span class="badge">' + esc(badge || (kind === 'error' ? 'NOTICE' : 'DONE')) + '</span>' +
      '<div><strong>' + esc(title) + '</strong>' + (detail ? '<small>' + esc(detail) + '</small>' : '') + '</div>';
    el.hidden = false;
  }
  function setNotice(kind, title, detail, badge) {
    state.notice = { kind, title, detail, badge };
    showNotice(kind, title, detail, badge);
  }

  function renderStaticLists() {
    const b = state.boot;
    $('memberId').innerHTML = b.borrowers.map((m) =>
      '<option value="' + esc(m.id) + '">' + esc(m.name) + ' · ' + esc(m.id) + '</option>'
    ).join('');
    $('toolId').innerHTML = b.tools.map((t) =>
      '<option value="' + esc(t.id) + '">' + esc(t.name) + ' · ' + esc(t.id) + '</option>'
    ).join('');
    $('care-list').innerHTML = b.carePlans.map((c) =>
      '<label class="care-option" data-care="' + esc(c.id) + '">' +
        '<input type="checkbox" name="careIds" value="' + esc(c.id) + '">' +
        '<span class="care-copy"><b>' + esc(c.label) + '</b><small>flat for this loan</small></span>' +
        '<span class="care-fee">' + esc(money(c.feeCents)) + '</span>' +
      '</label>'
    ).join('');
  }

  function renderMemberAndTool() {
    const m = memberById($('memberId').value);
    if (m) {
      let tags = m.verified ? '<span class="mini-tag">Verified borrower</span>' : '<span class="mini-tag warn">Not verified · booking blocked</span>';
      if (m.kind === 'organization') tags += '<span class="mini-tag gold">Organization · 5% rental loyalty</span>';
      else tags += '<span class="mini-tag">Individual</span>';
      $('member-card').innerHTML = tags;
    }
    const t = toolById($('toolId').value);
    if (t) {
      $('tool-card').innerHTML = '<span class="mini-tag">' + esc(money(t.listedRateCents)) + ' / day</span><span>' + esc(t.blurb) + '</span>';
      const dep = Number.isSafeInteger(t.standardDepositCents) ? t.standardDepositCents : 5000;
      $('standard-deposit-label').textContent = 'Standard · ' + money(dep);
    }
  }

  function renderRange() {
    const req = requestFromForm();
    let line = 'Choose whole calendar days.';
    if (/^\d{4}-\d{2}-\d{2}$/.test(req.from) && /^\d{4}-\d{2}-\d{2}$/.test(req.to)) {
      const nights = Math.round((Date.UTC(+req.to.slice(0, 4), +req.to.slice(5, 7) - 1, +req.to.slice(8, 10)) -
        Date.UTC(+req.from.slice(0, 4), +req.from.slice(5, 7) - 1, +req.from.slice(8, 10))) / 86400000);
      if (nights > 0) line = '<b>' + nights + (nights === 1 ? ' night' : ' nights') + '</b><span>' + esc(shortDay(req.from)) + ' → ' + esc(shortDay(req.to)) + '</span>';
      else line = '<span>Return day must be after pickup day.</span>';
    }
    $('range-hint').innerHTML = line;
  }

  function renderQuote() {
    const q = state.quote;
    const body = $('quote-body');
    if (!q) {
      body.innerHTML = '<div class="quote-empty"><span class="mark">?</span><span>No valid quote yet. Fix the highlighted booking details and refresh the price.</span></div>';
      return;
    }
    const discount = q.discountCents > 0
      ? '<div class="b-line discount"><span class="desc">Loyalty &amp; programme savings <small>' + esc(q.discountPercent) + '% off rental</small></span><span class="amt">−' + esc(money(q.discountCents)) + '</span></div>'
      : '';
    const care = (q.lines || []).filter((l) => l.kind === 'care').map((l) =>
      '<div class="b-line care"><span class="desc">' + esc(l.label) + '<small>' + esc(l.days) + (Number(l.days) === 1 ? ' day' : ' days') + ' × ' + esc(money(l.feeCents)) + '</small></span><span class="amt">' + esc(money(l.amountCents)) + '</span></div>'
    ).join('');
    const careTotal = q.careCents > 0
      ? '<div class="b-line"><span class="desc"><b>Total care plans</b></span><span class="amt" data-testid="care-total">' + esc(money(q.careCents)) + '</span></div>'
      : '';
    body.innerHTML =
      '<div class="quote-grid">' +
        '<div>' +
          '<div class="rate-row"><b>' + esc(q.toolId) + '</b><i></i><span>' + esc(money(q.rateCents)) + ' × ' + esc(q.nights) + (q.nights === 1 ? ' night' : ' nights') + '</span><i></i><span>' + esc(shortDay(q.from)) + ' – ' + esc(shortDay(q.to)) + '</span></div>' +
          '<div class="breakdown">' +
            '<div class="b-line"><span class="desc">Daily rental subtotal</span><span class="amt" data-testid="rental">' + esc(money(q.rentalCents)) + '</span></div>' +
            discount +
            care +
            careTotal +
            '<div class="b-line deposit"><span class="desc">Refundable deposit</span><span class="amt" data-testid="deposit">' + esc(money(q.depositCents)) + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="total-box">' +
          '<span class="total-label">Estimated total</span>' +
          '<strong class="total" data-testid="quote-total">' + esc(money(q.totalCents)) + '</strong>' +
          '<span class="total-note"><b>' + esc(money(q.rentalCents - q.discountCents)) + '</b> rental after savings · <b>' + esc(money(q.careCents)) + '</b> care · <b>' + esc(money(q.depositCents)) + '</b> deposit</span>' +
        '</div>' +
      '</div>';
  }

  function renderShelf() {
    const board = state.board;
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
    $('shelf-date').textContent = longDay(board.today);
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
      const tags = (loan.careIds || []).map((id) => '<span class="loan-tag">' + esc(((state.boot.carePlans || []).find((p) => p.id === id) || { label: id }).label) + '</span>').join('');
      const extras = tags + (loan.communityProgram ? '<span class="loan-tag program">Community −5%</span>' : '') + (loan.deposit === 'none' ? '<span class="loan-tag waived">Deposit waived</span>' : '');
      const buttons = [];
      if (loan.state === 'reserved') {
        buttons.push('<button type="button" class="action-btn" data-action="checkout" data-loan="' + esc(loan.id) + '" data-testid="checkout-' + esc(loan.id) + '">Check out</button>');
        buttons.push('<button type="button" class="action-btn danger" data-action="cancel" data-loan="' + esc(loan.id) + '" data-testid="cancel-' + esc(loan.id) + '">Cancel reservation</button>');
      } else if (loan.state === 'checked_out') {
        buttons.push('<button type="button" class="action-btn" data-action="return" data-loan="' + esc(loan.id) + '" data-testid="return-' + esc(loan.id) + '">Mark returned</button>');
        buttons.push('<button type="button" class="action-btn danger" data-action="cancel" data-loan="' + esc(loan.id) + '" data-testid="cancel-' + esc(loan.id) + '">Cancel loan</button>');
      }
      return '<article class="loan-card ' + cls + '" data-testid="loan-' + esc(loan.id) + '" data-state="' + esc(loan.state) + '">' +
        '<div class="loan-head"><span class="loan-id">' + esc(loan.id) + '</span><span class="state-badge ' + esc(loan.state) + '">' + esc(loan.state.replace('_', ' ')) + '</span><span class="loan-total">' + esc(loan.totalLabel || money(loan.quotedTotalCents)) + '</span></div>' +
        '<div class="loan-main"><span class="loan-tool">' + esc(loan.toolName) + '</span><span class="loan-meta">' + esc(loan.memberName) + '</span><span class="loan-meta">' + esc(shortDay(loan.from)) + ' → ' + esc(shortDay(loan.to)) + ' · ' + esc(loan.nights) + (loan.nights === 1 ? ' night' : ' nights') + '</span></div>' +
        (extras ? '<div class="loan-tags">' + extras + '</div>' : '') +
        (buttons.length ? '<div class="loan-actions">' + buttons.join('') + '<span class="loan-history">' + esc((loan.history || []).length) + ' event' + ((loan.history || []).length === 1 ? '' : 's') + '</span></div>' : '') +
      '</article>';
    }).join('') || '<div class="ledger-empty">No loans in the ledger yet.</div>';
  }

  async function refreshPreview(showError) {
    const seq = ++state.previewSeq;
    const memberId = $('memberId').value;
    const result = await call('quote.preview', { memberId, request: requestFromForm() });
    if (seq !== state.previewSeq) return result;
    if (result.ok) {
      state.quote = result.data;
      if (showError && state.notice && state.notice.kind === 'error') { state.notice = null; $('notice').hidden = true; }
    } else {
      state.quote = null;
      if (showError) setNotice('error', 'This booking needs attention', errorText(result.error) + ' [' + result.error.code + ']', result.error.code);
    }
    renderQuote();
    renderRange();
    syncControls();
    return result;
  }

  function syncControls() {
    const m = memberById($('memberId').value);
    const unsigned = !m || !m.verified;
    $('btn-reserve').disabled = state.busy || !state.quote || unsigned;
    $('btn-preview').disabled = state.busy;
    $('quote-status').textContent = !state.quote ? 'Needs attention' : (unsigned ? 'Preview only · verification required' : 'Draft · not reserved');
    if (m && !m.verified) $('quote-status').textContent = 'Preview only · verification required';
  }

  async function refreshBoard() {
    const board = await call('board.get', {});
    if (board.ok) state.board = board.data;
    else setNotice('error', 'The ledger could not be read', errorText(board.error) + ' [' + board.error.code + ']', board.error.code);
    renderBoard();
    return board;
  }

  async function reserve() {
    if (state.busy || $('btn-reserve').disabled) return;
    state.busy = true;
    syncControls();
    const memberId = $('memberId').value;
    const request = requestFromForm();
    const result = await call('loan.create', { memberId, request });
    state.busy = false;
    if (result.ok) {
      const loan = result.data;
      setNotice('success', loan.id + ' is reserved for ' + loan.memberName, loan.toolName + ' · ' + shortDay(loan.from) + ' → ' + shortDay(loan.to) + ' · ' + (loan.totalLabel || money(loan.quotedTotalCents)) + '. The ledger and shelf are up to date.', loan.state.toUpperCase());
    } else {
      setNotice('error', 'Could not reserve this tool', errorText(result.error) + ' [' + result.error.code + ']', result.error.code);
      if (result.error.details && Array.isArray(result.error.details.conflicts) && result.error.details.conflicts.length) {
        showNotice('error', 'Could not reserve this tool', errorText(result.error) + ' Conflicting holds: ' + result.error.details.conflicts.join(', ') + '.', result.error.code);
      }
    }
    await refreshBoard();
    await refreshPreview(false);
    renderMemberAndTool();
  }

  async function handleLoanAction(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn || state.busy) return;
    const loanId = btn.getAttribute('data-loan');
    const action = btn.getAttribute('data-action');
    const result = await (action === 'cancel'
      ? call('loan.cancel', { loanId })
      : call('loan.transition', { loanId, to: action === 'checkout' ? 'checked_out' : 'returned' }));
    if (result.ok) {
      const loan = result.data;
      const verb = action === 'checkout' ? 'checked out' : (action === 'cancel' ? 'cancelled' : 'marked returned');
      setNotice('success', loan.id + ' ' + verb, loan.toolName + ' · ' + loan.memberName + ' · recorded on ' + longDay(state.board ? state.board.today : ''), loan.state.toUpperCase());
    } else {
      setNotice('error', 'Could not update ' + loanId, errorText(result.error) + ' [' + result.error.code + ']', result.error.code);
    }
    await refreshBoard();
    await refreshPreview(false);
    renderMemberAndTool();
  }

  async function bootApp() {
    const bootRes = await call('desk.bootstrap', {});
    if (!bootRes.ok) {
      $('notice').hidden = false;
      $('notice').className = 'notice error';
      $('notice').innerHTML = '<span class="badge">' + esc(bootRes.error.code) + '</span><div><strong>The counter could not start.</strong><small>' + esc(errorText(bootRes.error)) + '</small></div>';
      return;
    }
    state.boot = bootRes.data;
    $('desk-date').textContent = longDay(state.boot.desk.today);
    $('desk-branch').textContent = state.boot.desk.branch;
    $('policy-pill').textContent = (state.boot.policy && state.boot.policy.careBilling === 'per_day') ? 'Care plans billed per day' : 'Care plans per loan';
    renderStaticLists();
    $('memberId').value = 'BR-02';
    $('toolId').value = 'TL-06';
    $('from').value = '2026-03-12';
    $('to').value = '2026-03-15';
    renderMemberAndTool();
    await refreshBoard();
    await refreshPreview(true);
    $('booking-form').addEventListener('input', () => { renderRange(); renderMemberAndTool(); void refreshPreview(true); });
    $('booking-form').addEventListener('change', () => { renderRange(); renderMemberAndTool(); void refreshPreview(true); });
    $('booking-form').addEventListener('submit', (e) => e.preventDefault());
    $('btn-preview').addEventListener('click', () => { void refreshPreview(true); });
    $('btn-reserve').addEventListener('click', () => { void reserve(); });
    $('loan-ledger').addEventListener('click', (event) => { void handleLoanAction(event); });
    document.documentElement.setAttribute('data-desk-ready', 'true');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootApp);
  else bootApp();
}());
