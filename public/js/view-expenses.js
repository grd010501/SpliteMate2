/* Page: Expenses. Add, edit and delete expenses; split equally or with different amounts. */
(function ($, SM) {
  'use strict';
  var core = SM.core, C = SM.calc, Fx = SM.fx, esc = core.esc, t = SM.i18n.t, th = SM.i18n.th;
  var ui = { editingId: null, lastAddedId: null, lastTotal: null, lastNet: {}, formSig: '', saving: false };

  function sig(g) { return g.id + ':' + g.members.map(function (m) { return m.uid; }).join(','); }
  function findExp(g, id) {
    for (var i = 0; i < g.expenses.length; i++) if (g.expenses[i].id === id) return g.expenses[i];
    return null;
  }
  /* messages and hints that show an example amount differ by currency: won has no decimals */
  function totalErr(g) { return core.isWon(g) ? 'Enter a total above zero, like 12,000.' : 'Enter a total above zero, like 12.50.'; }
  function partErr(g) { return core.isWon(g) ? 'Enter an amount above zero, like 12,000, or clear it to split the rest.' : 'Enter an amount above zero, like 12.50, or clear it to split the rest.'; }
  function zeroText(g) { return core.isWon(g) ? '0' : '0.00'; }
  function names(g, ids) { return ids.map(function (u) { return core.memberName(g, u); }).join(', '); }
  function mode() { return $('#form-exp input[name="e-mode"]:checked').val() || 'equal'; }

  /* ---------- the form ---------- */
  function partsHTML(g, checked) {
    return g.members.map(function (m, i) {
      var on = checked.indexOf(m.uid) > -1;
      return '<li class="part' + (on ? ' is-on' : '') + '" data-uid="' + m.uid + '">' +
        '<label class="chk"><input type="checkbox" value="' + m.uid + '"' + (on ? ' checked' : '') + '><span>' + esc(m.name) + '</span></label>' +
        '<div class="part-amt">' +
          '<span class="part-eq" aria-live="polite"></span>' +
          '<div class="part-cu"><label class="sr" for="pa-' + i + '">' + th('Amount for {name}', { name: m.name }) + '</label><span class="cur" aria-hidden="true">' + core.symbol(g) + '</span>' +
          '<input class="input pa" id="pa-' + i + '" type="text" inputmode="' + (core.isWon(g) ? 'numeric' : 'decimal') + '" autocomplete="off" placeholder="' + zeroText(g) + '" data-uid="' + m.uid + '"></div>' +
        '</div><p class="err part-err" role="alert"></p></li>';
    }).join('');
  }
  function formLabels() {
    var g = core.group(), won = core.isWon(g);
    $('#form-title').text(ui.editingId ? t('Edit expense') : t('New expense'));
    $('#btn-exp-save').text(ui.editingId ? t('Save changes') : t('Save expense'));
    $('#e-amount-lbl').text(t(won ? 'Total (KRW)' : 'Total (USD)'));
    $('#e-amount').attr({ placeholder: won ? '12,000' : '12.50', inputmode: won ? 'numeric' : 'decimal' });
  }
  function fillForm(g, exp) {
    var me = core.me();
    ui.editingId = exp ? exp.id : null;
    ui.formSig = sig(g);
    formLabels();
    $('#e-item').val(exp ? exp.item : '');
    $('#e-amount').val(exp ? core.plain(exp.amountCents, g) : '');
    $('#e-payer').html(g.members.map(function (m) { return '<option value="' + m.uid + '">' + esc(m.name) + '</option>'; }).join('')).val(exp ? exp.payerUid : me.uid);
    var checked = exp ? Object.keys(exp.shares) : g.members.map(function (m) { return m.uid; });
    var md = exp ? exp.mode : 'equal';
    $('#e-parts').html(partsHTML(g, checked));
    if (exp && md === 'custom') {
      (exp.manual || Object.keys(exp.shares)).forEach(function (u) {
        if (exp.shares[u] != null) $('#e-parts input.pa').filter(function () { return $(this).attr('data-uid') === u; }).val(core.plain(exp.shares[u], g));
      });
    }
    $('#form-exp input[name="e-mode"]').filter(function () { return this.value === md; }).prop('checked', true);
    core.setErr('e-item', ''); core.setErr('e-amount', ''); core.setErr('e-parts', '');
    updateSplit();
  }

  /* Read the form and work out the shares. Everything the preview and the validation need lives here. */
  function readForm() {
    var g = core.group(), md = mode(), f = {
      md: md, item: $.trim($('#e-item').val()), cents: core.parseAmount($('#e-amount').val(), g), payer: $('#e-payer').val(),
      ids: [], manual: {}, bad: {}, split: null, shares: null, msg: null
    };
    $('#e-parts .part').each(function () {
      var $p = $(this), uid = $p.attr('data-uid');
      if (!$p.find('.chk input').prop('checked')) return;
      f.ids.push(uid);
      if (md === 'custom') {
        var raw = $.trim($p.find('input.pa').val());
        if (raw !== '') { var a = core.parseAmount(raw, g); if (a === null) f.bad[uid] = true; else f.manual[uid] = a; }
      }
    });
    if (f.cents && f.ids.length) {
      if (md === 'equal') f.shares = C.splitShares(f.cents, f.ids);
      else {
        f.split = C.customSplit(f.cents, f.ids, f.manual);
        if (!f.split.error) f.shares = f.split.shares;
        if (f.split.error === 'over') f.msg = ['The amounts add up to {assigned}, which is {over} over the total of {total}.', { assigned: core.money(f.split.assigned, g), over: core.money(f.split.assigned - f.cents, g), total: core.money(f.cents, g) }];
        else if (f.split.error === 'mismatch') f.msg = ['Everyone has an amount, so they must add up to {total}. Short by {short}.', { total: core.money(f.cents, g), short: core.money(f.split.remaining, g) }];
        else if (f.split.error === 'nothing-left') f.msg = ['Nothing is left for {names}. Lower the typed amounts, or enter an amount for them.', { names: names(g, f.split.autos) }];
      }
    }
    return f;
  }

  /* Live preview: share text (equal) or placeholders with the remaining amount (different amounts). */
  function updateSplit() {
    var g = core.group(); if (!g) return;
    var f = readForm(), $sum = $('#e-sum'), kind = '', text = null, anyBad = Object.keys(f.bad).length > 0;   // text = [English key, vars]
    $('#form-exp').attr('data-mode', f.md);
    $('#e-parts .part').each(function () {
      var $p = $(this), uid = $p.attr('data-uid'), on = f.ids.indexOf(uid) > -1, $in = $p.find('input.pa');
      $p.toggleClass('is-on', on);
      $p.find('.part-eq').text(on && f.cents && f.shares ? core.money(f.shares[uid], g) : on ? '—' : '');
      var isBad = !!f.bad[uid], auto = on && f.md === 'custom' && f.manual[uid] == null;
      $in.attr('aria-invalid', isBad ? 'true' : 'false').toggleClass('is-auto', auto && !isBad);
      $in.attr('placeholder', auto && f.cents && f.split && f.split.shares[uid] != null ? core.plain(f.split.shares[uid], g) : zeroText(g));
      core.setMsg($p.find('.part-err'), isBad ? partErr(g) : '');
    });
    if (!f.cents) text = ['Enter the total to see each share.'];
    else if (!f.ids.length) text = ['Pick who shares this expense.'];
    else if (anyBad) { kind = 'error'; text = ['Fix the highlighted amounts.']; }
    else if (f.md === 'equal') {
      var hi = Math.max.apply(null, f.ids.map(function (u) { return f.shares[u]; })), lo = Math.min.apply(null, f.ids.map(function (u) { return f.shares[u]; }));
      text = hi !== lo ? ['Each of {n} pays {hi} or {lo}.', { n: f.ids.length, hi: core.money(hi, g), lo: core.money(lo, g) }] : ['Each of {n} pays {hi}.', { n: f.ids.length, hi: core.money(hi, g) }];
    } else if (f.split.error) { kind = 'error'; text = f.msg; }
    else if (f.split.autos.length) {
      kind = 'ok';
      text = ['Typed {assigned}. The remaining {remaining} is split equally among {count}.', { assigned: core.money(f.split.assigned, g), remaining: core.money(f.split.remaining, g), count: core.plural(f.split.autos.length, 'person', 'people') }];
    } else { kind = 'ok'; text = ['All amounts add up to {total}.', { total: core.money(f.cents, g) }]; }
    $sum.removeClass('is-ok is-error').addClass(kind ? 'is-' + kind : '');
    core.setMsg($sum, text[0], text[1]);
    return f;
  }

  function openForm(g, exp) {
    fillForm(g, exp);
    $('#btn-add-exp').attr('aria-expanded', 'true');
    var $f = $('#form-exp');
    if ($f.is(':visible')) { $('#e-item').trigger('focus'); if ($f[0].scrollIntoView) $f[0].scrollIntoView({ block: 'nearest' }); }
    else $f.slideDown(200, function () { $('#e-item').trigger('focus'); if (this.scrollIntoView) this.scrollIntoView({ block: 'nearest', behavior: Fx.reduced() ? 'auto' : 'smooth' }); });
  }
  function closeForm(instant) {
    ui.editingId = null;
    $('#btn-add-exp').attr('aria-expanded', 'false');
    if (instant) $('#form-exp').hide(); else $('#form-exp').slideUp(200);
  }

  /* ---------- tiles, balances, records ---------- */
  function renderTiles(S, fromZero) {
    var g = core.group();
    $('#t-total').text(core.money(S.spent, g));
    Fx.count($('#t-total')[0], fromZero || ui.lastTotal === null ? 0 : ui.lastTotal.spent, S.spent, 600, core.money);
    $('#t-unsettled').text(core.money(S.unsettled, g));
    Fx.count($('#t-unsettled')[0], fromZero || ui.lastTotal === null ? 0 : ui.lastTotal.unsettled, S.unsettled, 600, core.money);
    ui.lastTotal = { spent: S.spent, unsettled: S.unsettled };
    $('#t-count').text(g.expenses.length);
  }
  function recHTML(g, e) {
    var ids = C.participants(g, e), me = core.me();
    var shareList = ids.map(function (u) { return '<li><span>' + esc(core.memberName(g, u)) + '</span><b>' + core.money(e.shares[u], g) + '</b></li>'; }).join('');
    return '<li class="rec' + (e.id === ui.lastAddedId ? ' is-new' : '') + '" data-id="' + e.id + '">' +
      '<div><h3 class="rec-item">' + esc(e.item) + '<span class="tag ' + (e.mode === 'custom' ? 'tag-info' : '') + '">' + th(e.mode === 'custom' ? 'Different amounts' : 'Split equally') + '</span></h3>' +
      '<p class="rec-meta">' + th(e.payerUid === me.uid ? 'Paid by {name} (you)' : 'Paid by {name}', { name: core.memberName(g, e.payerUid) }) + ' · ' +
        th('Shared by {who}', { who: ids.length === g.members.length ? t('everyone') : core.plural(ids.length, 'person', 'people') }) + '</p></div>' +
      '<div class="rec-amt">' + core.money(e.amountCents, g) + '</div>' +
      '<ul class="rec-shares">' + shareList + '</ul>' +
      '<div class="rec-actions">' +
        '<button type="button" class="btn btn-sm btn-outline" data-act="edit">' + th('Edit') + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="ask-del">' + th('Delete') + '</button>' +
      '</div>' +
      '<div class="confirm" style="display:none"><span>' + th('Delete “{item}”? Everyone’s balances will change. Payments already marked stay in the history.', { item: e.item }) + '</span>' +
        '<button type="button" class="btn btn-sm btn-danger" data-act="do-del">' + th('Delete expense') + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="cancel-del">' + th('Keep') + '</button></div>' +
      '</li>';
  }
  function renderRecords() {
    var g = core.group();
    $('#records').html(g.expenses.length ? g.expenses.map(function (e) { return recHTML(g, e); }).join('') :
      '<li class="empty">' + th('No expenses yet. Choose Add an expense to log the first one.') + '</li>');
    ui.lastAddedId = null;
  }
  function renderAll(fromZero) {
    var g = core.group(), has = !!g;
    $('#view-expenses .no-group').toggle(!has);
    $('#view-expenses .has-group').toggle(has);
    if (!has) return;
    if ($('#form-exp').is(':visible') && ui.formSig !== sig(g)) closeForm(true);
    var S = C.settlement(g);
    renderTiles(S, fromZero);
    core.drawBalances($('#balances'), S, ui.lastNet, fromZero);
    renderRecords();
  }
  function refreshNumbers() {
    var g = core.group(), S = C.settlement(g);
    renderTiles(S, false);
    core.drawBalances($('#balances'), S, ui.lastNet, false);
  }

  SM.views.expenses = {
    reset: function () { ui.editingId = null; ui.lastTotal = null; ui.lastNet = {}; ui.formSig = ''; ui.saving = false; closeForm(true); },
    render: function (fromZero) { renderAll(fromZero); },
    /* language switch: redraw numbers and records, and re-label the open form without touching what was typed */
    relang: function () {
      renderAll(false);
      var g = core.group();
      if (!g) return;
      formLabels();
      $('#e-parts .part').each(function () {
        var uid = $(this).attr('data-uid');
        $(this).find('label.sr').text(t('Amount for {name}', { name: core.memberName(g, uid) }));
      });
      if ($('#form-exp').is(':visible')) updateSplit();
    },
    bind: function () {
      $('#btn-add-exp').on('click', function () { var g = core.group(); if (g) openForm(g, null); });
      $('#btn-exp-cancel').on('click', function () { closeForm(); $('#btn-add-exp').trigger('focus'); });

      $('#e-item').on('input', function () { core.setErr('e-item', ''); });
      $('#e-amount').on('input', function () { core.setErr('e-amount', ''); core.setErr('e-parts', ''); updateSplit(); });
      $('#e-parts').on('change', '.chk input', function () {
        var $p = $(this).closest('.part');
        if (!this.checked) $p.find('input.pa').val('');
        core.setErr('e-parts', ''); updateSplit();
      });
      $('#e-parts').on('input', 'input.pa', function () { core.setErr('e-parts', ''); updateSplit(); });
      $('#form-exp').on('change', 'input[name="e-mode"]', function () { core.setErr('e-parts', ''); updateSplit(); });

      $('#form-exp').on('submit', function (e) {
        e.preventDefault();
        var g = core.group(); if (!g || ui.saving) return;
        var f = updateSplit();
        var eItem = !f.item ? 'Name the expense, like Groceries.' : f.item.length > 40 ? 'Keep the name under 40 characters.' : '';
        var eAmt = f.cents ? '' : totalErr(g);
        var eParts = null;   // [English key, vars]
        if (!f.ids.length) eParts = ['Pick at least one person to share this expense.'];
        else if (f.md === 'custom' && Object.keys(f.bad).length) eParts = ['Fix the highlighted amounts.'];
        else if (f.md === 'custom' && f.cents && f.split && f.split.error) eParts = f.msg;
        core.setErr('e-item', eItem); core.setErr('e-amount', eAmt); core.setErr('e-parts', eParts && eParts[0], eParts && eParts[1]);
        if (eItem) { $('#e-item').trigger('focus'); return; }
        if (eAmt) { $('#e-amount').trigger('focus'); return; }
        if (eParts) {
          var $bad = $('#e-parts .part.is-on input.pa[aria-invalid="true"]').first();
          if ($bad.length) $bad.trigger('focus');
          return;
        }
        var body = { item: f.item, amount: f.cents, payer: f.payer, mode: f.md, participants: f.ids };
        if (f.md === 'custom') body.manual = f.manual;
        var editId = ui.editingId, wasEdit = !!editId, base = '/api/groups/' + encodeURIComponent(g.id) + '/expenses';
        var $save = $('#btn-exp-save');
        ui.saving = true; $save.prop('disabled', true);
        core.send(wasEdit ? 'PUT' : 'POST', wasEdit ? base + '/' + encodeURIComponent(editId) : base, body).then(function (r) {
          ui.saving = false; $save.prop('disabled', false);
          if (!r.ok) {
            var er = r.error, key = { item: 'e-item', amount: 'e-amount', parts: 'e-parts' }[er.field];
            if (key) { core.setErr(key, er.message, er.vars); $('#' + (key === 'e-parts' ? 'e-item' : key)).trigger('focus'); }
            else { core.toastError(r); if (er.code === 'not_found') { closeForm(true); renderAll(false); } }
            return;
          }
          if (!wasEdit) ui.lastAddedId = r.data.id;
          closeForm();
          refreshNumbers(); renderRecords();
          $('#btn-add-exp').trigger('focus');
          core.toast(t(wasEdit ? 'Updated {item} · {amount}' : 'Added {item} · {amount}', { item: f.item, amount: core.money(f.cents, core.group()) }));
        });
      });

      $('#records').on('click', '[data-act]', function () {
        var $b = $(this), act = $b.attr('data-act'), $li = $b.closest('.rec'), g = core.group(), x = g && findExp(g, $li.attr('data-id'));
        if (!x) return;
        if (act === 'edit') openForm(g, x);
        else if (act === 'ask-del') {
          $li.find('.rec-actions').hide();
          $li.find('.confirm').slideDown(160, function () { $li.find('[data-act="cancel-del"]').trigger('focus'); });
        } else if (act === 'cancel-del') {
          $li.find('.confirm').slideUp(140, function () { $li.find('.rec-actions').show().find('[data-act="ask-del"]').trigger('focus'); });
        } else if (act === 'do-del') {
          if ($b.prop('disabled')) return;
          $b.prop('disabled', true);
          core.send('DELETE', '/api/groups/' + encodeURIComponent(g.id) + '/expenses/' + encodeURIComponent(x.id)).then(function (r) {
            if (!r.ok && r.error.code !== 'not_found') { $b.prop('disabled', false); core.toastError(r); return; }
            if (ui.editingId === x.id) closeForm(true);
            refreshNumbers();
            $li.slideUp(240, renderRecords);
            if (r.ok) core.toast(t('Deleted {item}', { item: x.item }));
          });
        }
      });
    }
  };
})(jQuery, window.SM);
