/* SplitMate core: shared helpers, current user and group, server calls, toasts, sync indicator.
   Each page registers itself as SM.views.<name> = { render(), bind(), reset() }. */
(function ($, SM) {
  'use strict';

  var C = SM.calc, t = SM.i18n.t, th = SM.i18n.th;
  var core = (SM.core = {});
  SM.views = {};
  core.t = t; core.th = th;
  core.statusName = function (k) { return { A: t('Available'), M: t('Maybe'), U: t('Unavailable') }[k] || t('No reply'); };
  core.current = null; // name of the page on screen, set by the router

  /* ---------- small helpers ---------- */
  core.esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  };
  /* "3 members" / "멤버 3명": the English words are the keys, so Korean needs both forms in its dictionary */
  core.plural = function (n, one, many) { return t('{n} ' + (n === 1 ? one : many), { n: n }); };
  core.dateLabel = function (iso, long) {
    return C.parseISO(iso).toLocaleDateString(SM.i18n.locale(), long ? { weekday: 'long', month: 'long', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' });
  };
  core.monthLabel = function (y, m) {
    return new Date(y, m, 1).toLocaleDateString(SM.i18n.locale(), { month: 'long', year: 'numeric' });
  };
  core.timeLabel = function (ms) {
    return new Date(ms).toLocaleString(SM.i18n.locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  };
  core.reflow = function ($el) { void $el[0].offsetWidth; };
  /* Messages are stored as an English key plus vars, so they can be translated again when the language changes. */
  core.setMsg = function ($el, key, vars) {
    if (key) $el.attr('data-mk', key).attr('data-mv', vars ? JSON.stringify(vars) : null).text(t(key, vars));
    else $el.removeAttr('data-mk').removeAttr('data-mv').text('');
  };
  core.setErr = function (id, key, vars) {
    var $f = $('#' + id);
    if ($f.is('input,select')) $f.attr('aria-invalid', key ? 'true' : 'false');
    core.setMsg($('#' + id + '-err'), key, vars);
  };
  core.formMsg = function ($el, kind, key, vars) {
    $el.removeClass('is-error is-ok is-info');
    if (kind) $el.addClass('is-' + kind);
    core.setMsg($el, key, vars);
    $el.toggle(!!key);
  };
  core.keepFocus = function (fn) {
    var a = document.activeElement, k = a && a.getAttribute ? a.getAttribute('data-key') : null;
    fn();
    if (k) { var el = document.querySelector('[data-key="' + k + '"]'); if (el) el.focus(); }
  };

  /* ---------- who and which group ---------- */
  core.db = function () { return SM.store.db(); };
  core.me = function () { return SM.auth.current(); };
  core.myGroups = function () { return core.db().groups; };      // the server only sends groups this person is in
  core.group = function () {
    var me = core.me(), gs = core.myGroups();
    if (!me || !gs.length) return null;
    var id = SM.store.activeId(me.uid);
    for (var i = 0; i < gs.length; i++) if (gs[i].id === id) return gs[i];
    return gs[0];
  };
  core.memberName = function (g, uid) {
    for (var i = 0; i < g.members.length; i++) if (g.members[i].uid === uid) return g.members[i].name;
    return uid;
  };
  core.isOwner = function (g) { var me = core.me(); return !!(me && g && g.ownerUid === me.uid); };
  core.setActive = function (id) {
    var me = core.me();
    if (!me) return;
    SM.store.setActive(me.uid, id);
    Object.keys(SM.views).forEach(function (k) { if (SM.views[k].reset) SM.views[k].reset(); });
  };

  /* ---------- money: always in the group's own currency ---------- */
  core.cur = function (g) { g = g || core.group(); return g ? g.currency : 'USD'; };
  core.money = function (a, g) { return C.money(a, core.cur(g)); };
  core.signed = function (a, g) { return C.signed(a, core.cur(g)); };
  core.plain = function (a, g) { return C.plain(a, core.cur(g)); };
  core.parseAmount = function (raw, g) { return C.parseAmount(raw, core.cur(g)); };
  core.symbol = function (g) { return core.cur(g) === 'KRW' ? '₩' : '$'; };
  core.isWon = function (g) { return core.cur(g) === 'KRW'; };

  /* ---------- talking to the server ---------- */
  /* An English error key (+ vars) from the server, in the language on screen. */
  core.errText = function (e) { return t((e && e.message) || 'Something went wrong on the server. Please try again.', e && e.vars); };
  /* Run a change on the server. Resolves { ok, data, error }. The caller shows errors that belong to a field;
     after "not found" or "already settled" the page is refreshed so it matches the server again. */
  core.send = function (method, url, body) {
    return SM.store.act(method, url, body).then(function (r) {
      if (!r.ok && r.error && (r.error.code === 'not_found' || r.error.code === 'stale')) SM.store.refresh();
      return r;
    });
  };
  /* Errors with no field of their own (network, too many tries, anything unexpected) show as a toast. */
  core.toastError = function (r) { core.toast(core.errText(r.error)); };

  /* ---------- tray: sync indicator and toasts ---------- */
  core.paintLink = function (link) {
    var $i = $('#save-ind');
    $i.toggleClass('is-bad', link === 'offline');
    core.setMsg($('#save-text'), link === 'offline' ? 'Offline' : link === 'saving' ? 'Saving…' : 'Synced');
    if (link === 'ok') { $i.removeClass('is-flash'); core.reflow($i); $i.addClass('is-flash'); }
  };
  core.toast = function (msg) {
    var $t = $('<div class="toast"></div>').append('<i class="toast-dot"></i>').append($('<span></span>').text(msg)).hide();
    $('#toasts').append($t);
    while ($('#toasts .toast').length > 3) $('#toasts .toast').first().remove();
    $t.fadeIn(150);
    setTimeout(function () { $t.fadeOut(220, function () { $t.remove(); }); }, 2800);
  };

  /* ---------- pieces used by more than one page ---------- */
  core.renderGroupSelects = function () {
    var g = core.group();
    $('.js-group-select').html(core.myGroups().map(function (x) { return '<option value="' + x.id + '">' + core.esc(x.name) + '</option>'; }).join('')).val(g ? g.id : '');
  };
  core.squaresFor = function (s) {
    var out = '', i;
    for (i = 0; i < s.A; i++) out += '<i class="sq sq-A"></i>';
    for (i = 0; i < s.M; i++) out += '<i class="sq sq-M"></i>';
    for (i = 0; i < s.U; i++) out += '<i class="sq sq-U"></i>';
    for (i = 0; i < s.none; i++) out += '<i class="sq sq-N"></i>';
    return out;
  };
  core.bestListHTML = function (g, limit) {
    var list = C.bestDates(g, C.todayISO(), limit);
    if (!list.length) return '<p class="empty">' + th('No dates marked yet.') + '</p>';
    return '<ul class="best">' + list.map(function (b) {
      var all = b.stats.n > 0 && b.stats.A === b.stats.n;
      return '<li><button type="button" class="best-row" data-act="jump" data-date="' + b.date + '">' +
        '<span class="b-date">' + core.dateLabel(b.date) + '</span>' +
        '<span class="b-sq" aria-hidden="true">' + core.squaresFor(b.stats) + '</span>' +
        '<span class="b-cnt">' + (all ? th('Everyone') : th('{a} of {n}', { a: b.stats.A, n: b.stats.n })) + '</span></button></li>';
    }).join('') + '</ul>';
  };
  core.balanceCardsHTML = function (S, withLines) {
    var names = {};
    S.balances.forEach(function (b) { names[b.uid] = b.name; });
    return S.balances.map(function (b) {
      var tag = b.net > 0 ? '<span class="tag tag-ok">' + th('Gets back') + '</span>' : b.net < 0 ? '<span class="tag tag-err">' + th('Owes') + '</span>' : '<span class="tag">' + th('Even') + '</span>';
      var lines = '';
      if (withLines) {
        var out = S.transfers.filter(function (t) { return t.from === b.uid; }).map(function (t) {
          return '<li class="bal-line" data-k="' + t.from + '|' + t.to + '"><span>' + th('Sends {name}', { name: names[t.to] }) + '</span><b>' + core.money(t.amount) + '</b></li>';
        });
        var inn = S.transfers.filter(function (t) { return t.to === b.uid; }).map(function (t) {
          return '<li class="bal-line is-in" data-k="' + t.from + '|' + t.to + '"><span>' + th('Gets from {name}', { name: names[t.from] }) + '</span><b>' + core.money(t.amount) + '</b></li>';
        });
        lines = '<ul class="bal-lines">' + (out.concat(inn).join('') || '<li class="bal-none">' + th('Nothing to send or get') + '</li>') + '</ul>';
      }
      return '<article class="bal"><div class="bal-top"><h3>' + core.esc(b.name) + '</h3>' + tag + '</div>' +
        '<div class="net" data-u="' + b.uid + '">' + core.signed(b.net) + '</div>' +
        '<dl><div><dt>' + th('Paid') + '</dt><dd>' + core.money(b.paid) + '</dd></div><div><dt>' + th('Share') + '</dt><dd>' + core.money(b.share) + '</dd></div></dl>' + lines + '</article>';
    }).join('');
  };
  /* Fill the balance cards and count the net figures up from the previous value. */
  core.drawBalances = function ($box, S, memo, fromZero, withLines) {
    $box.html(core.balanceCardsHTML(S, withLines));
    S.balances.forEach(function (b) {
      var from = fromZero ? 0 : (memo[b.uid] !== undefined ? memo[b.uid] : b.net);
      SM.fx.count($box.find('.net[data-u="' + b.uid + '"]')[0], from, b.net, 600, core.signed);
      memo[b.uid] = b.net;
    });
  };
})(jQuery, window.SM);
