/* Page: Settle up.
   Who pays whom is grouped by the person who has to send money. Each amount has its own "Settled" box;
   ticking it records the payment at once, deducts it everywhere and keeps it in the payment history. */
(function ($, SM) {
  'use strict';
  var core = SM.core, C = SM.calc, Fx = SM.fx, esc = core.esc, t = SM.i18n.t, th = SM.i18n.th;
  var ui = { last: null, lastNet: {}, pending: 0, newIds: {} };

  function byKey($els, key) { return $els.filter(function () { return $(this).attr('data-k') === key; }); }

  /* ---------- who pays whom: one card per sender, only the amounts they have to send ---------- */
  function lineHTML(g, t, me) {
    var can = t.from === me.uid || t.to === me.uid;
    var from = core.memberName(g, t.from), to = core.memberName(g, t.to), amt = core.money(t.amount);
    return '<li class="xfer' + (can ? ' can' : '') + '" data-k="' + t.from + '|' + t.to + '" data-from="' + t.from + '" data-to="' + t.to + '">' +
      '<span class="x-to"><span class="x-arrow" aria-hidden="true">→</span><b>' + esc(to) + (t.to === me.uid ? ' ' + th('(you)') : '') + '</b></span>' +
      '<b class="x-amt">' + amt + '</b>' +
      '<label class="chk x-chk"' + (can ? '' : ' title="' + th('Only {from} or {to} can tick this', { from: from, to: to }) + '"') + '>' +
        '<input type="checkbox"' + (can ? '' : ' disabled') + ' aria-label="' + th('Settled: {from} sends {amt} to {to}', { from: from, amt: amt, to: to }) + '"><span>' + th('Settled') + '</span></label></li>';
  }
  function payersHTML(g, S, me) {
    var map = {}, total = {};
    S.transfers.forEach(function (t) { (map[t.from] = map[t.from] || []).push(t); total[t.from] = (total[t.from] || 0) + t.amount; });
    var ids = Object.keys(map).sort(function (a, b) { return (b === me.uid) - (a === me.uid) || total[b] - total[a]; });
    return ids.map(function (uid) {
      var lines = map[uid].slice().sort(function (a, b) { return b.amount - a.amount; });
      return '<li class="payer' + (uid === me.uid ? ' is-mine' : '') + '" data-uid="' + uid + '">' +
        '<div class="payer-head"><h3>' + esc(core.memberName(g, uid)) + (uid === me.uid ? ' <span class="tag tag-primary">' + th('You') + '</span>' : '') + '</h3>' +
        '<span class="payer-total">' + th('Sends <b>{amount}</b> in total', { amount: core.money(total[uid]) }) + '</span></div>' +
        '<ul class="payer-lines">' + lines.map(function (t) { return lineHTML(g, t, me); }).join('') + '</ul></li>';
    }).join('');
  }

  function historyHTML(g, me) {
    var list = (g.payments || []).slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    if (!list.length) return '<li class="empty">' + th('Nothing settled yet. Tick Settled on a transfer and it is kept here.') + '</li>';
    return list.map(function (p) {
      var canUndo = p.fromUid === me.uid || p.toUid === me.uid || p.createdBy === me.uid;
      var from = core.memberName(g, p.fromUid), to = core.memberName(g, p.toUid);
      return '<li class="hist-row' + (ui.newIds[p.id] ? ' is-new' : '') + '" data-id="' + p.id + '"><span class="h-who">' + th('<b>{from}</b> paid <b>{to}</b>', { from: from, to: to }) + '</span>' +
        '<b class="h-amt">' + core.money(p.amountCents) + '</b><span class="h-when">' + core.timeLabel(p.createdAt) + '</span>' +
        (canUndo ? '<button type="button" class="btn btn-sm btn-ghost" data-act="undo-pay" aria-label="' + th('Undo payment from {from} to {to}', { from: from, to: to }) + '">' + th('Undo') + '</button>' : '<span></span>') + '</li>';
    }).join('');
  }

  /* ---------- drawing ---------- */
  function drawTiles(S, fromZero) {
    var prev = fromZero || !ui.last ? { spent: 0, settled: 0, unsettled: 0 } : ui.last;
    $('#s-spent').text(core.money(S.spent)); $('#s-settled').text(core.money(S.settled)); $('#s-unsettled').text(core.money(S.unsettled));
    Fx.count($('#s-spent')[0], prev.spent, S.spent, 500, core.money);
    Fx.count($('#s-settled')[0], prev.settled, S.settled, 500, core.money);
    Fx.count($('#s-unsettled')[0], prev.unsettled, S.unsettled, 500, core.money);
    ui.last = { spent: S.spent, settled: S.settled, unsettled: S.unsettled };
    var total = S.settled + S.unsettled, pct = total ? Math.round(100 * S.settled / total) : 0;
    $('#s-prog-text').text(total ? t('{pct}% settled', { pct: pct }) : t('Nothing to settle yet'));
    $('#s-prog').attr('aria-valuenow', pct).find('i').css('width', pct + '%');
  }
  function drawLists(g, S, me, fromZero) {
    var html;
    if (!g.expenses.length) html = '<li class="empty">' + t('No expenses yet. <a href="#expenses">Add an expense</a> and the amounts to send appear here.') + '</li>';
    else if (!S.transfers.length) html = '<li class="all-clear"><span class="tag tag-ok">' + th('All settled') + '</span><span>' + th('Nobody has anything left to send.') + '</span></li>';
    else html = payersHTML(g, S, me);
    $('#s-transfers').html(html);
    $('#s-count').text(S.transfers.length ? t('{count} to send', { count: core.plural(S.transfers.length, 'amount', 'amounts') }) : t('None open'));
    core.drawBalances($('#s-balances'), S, ui.lastNet, fromZero, true);
    $('#s-history').html(historyHTML(g, me));
    ui.newIds = {};
  }
  function draw(fromZero) {
    var g = core.group(), me = core.me(), has = !!g;
    $('#view-settle .no-group').toggle(!has);
    $('#view-settle .has-group').toggle(has);
    if (!has) return;
    var S = C.settlement(g);
    drawTiles(S, fromZero);
    drawLists(g, S, me, fromZero);
  }

  SM.views.settle = {
    reset: function () { ui.last = null; ui.lastNet = {}; ui.pending = 0; ui.newIds = {}; },
    render: function (fromZero) { draw(fromZero); },
    bind: function () {
      /* Tick "Settled": the server records the payment, then it is deducted everywhere and the amount fades out of the balances. */
      $('#s-transfers').on('change', 'input[type="checkbox"]', function () {
        var $cb = $(this), $li = $cb.closest('.xfer'), g = core.group(), me = core.me();
        if (!g || !this.checked) return;
        var from = $li.attr('data-from'), to = $li.attr('data-to');
        if (from !== me.uid && to !== me.uid) { this.checked = false; return; }
        var tr = C.settlement(g).transfers.filter(function (x) { return x.from === from && x.to === to; })[0];
        if (!tr) { draw(false); return; }
        $cb.prop('disabled', true);
        core.send('POST', '/api/groups/' + encodeURIComponent(g.id) + '/payments', { from: from, to: to }).then(function (r) {
          if (!r.ok) { $cb.prop('checked', false).prop('disabled', false); core.toastError(r); return; }
          var g2 = core.group(); if (!g2) return;
          var amount = r.data.amount;
          ui.newIds[r.data.id] = true;

          var S2 = C.settlement(g2), key = from + '|' + to;
          drawTiles(S2, false);                                   // totals update at once
          S2.balances.forEach(function (b) {                      // each person's net counts toward its new value
            var el = $('#s-balances .net').filter(function () { return $(this).attr('data-u') === b.uid; })[0];
            if (el) Fx.count(el, ui.lastNet[b.uid] !== undefined ? ui.lastNet[b.uid] : b.net, b.net, 450, core.signed);
            ui.lastNet[b.uid] = b.net;
          });
          $li.add(byKey($('#s-balances .bal-line'), key)).addClass('is-fading');   // gradient delete
          core.toast(t('Settled {amount}: {from} to {to}', { amount: core.money(amount, g2), from: core.memberName(g2, from), to: core.memberName(g2, to) }));

          ui.pending++;
          setTimeout(function () {
            if (--ui.pending > 0) return;
            var g3 = core.group(); if (!g3) return;
            drawLists(g3, C.settlement(g3), core.me(), false);
          }, Fx.reduced() ? 0 : 500);
        });
      });

      $('#s-history').on('click', '[data-act="undo-pay"]', function () {
        var g = core.group(), $b = $(this), id = $b.closest('.hist-row').attr('data-id');
        var p = g && g.payments.filter(function (x) { return x.id === id; })[0];
        if (!p || $b.prop('disabled')) return;
        $b.prop('disabled', true);
        core.send('DELETE', '/api/groups/' + encodeURIComponent(g.id) + '/payments/' + encodeURIComponent(id)).then(function (r) {
          if (!r.ok) { $b.prop('disabled', false); core.toastError(r); return; }
          var g2 = core.group();
          draw(false);
          core.toast(t('Undid {amount} from {from} to {to}', { amount: core.money(p.amountCents, g2), from: core.memberName(g2, p.fromUid), to: core.memberName(g2, p.toUid) }));
        });
      });
    }
  };
})(jQuery, window.SM);
