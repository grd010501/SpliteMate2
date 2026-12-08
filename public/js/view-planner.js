/* Page: Planner. Each member marks only their own availability; everyone sees the overlap. */
(function ($, SM) {
  'use strict';
  var core = SM.core, C = SM.calc, Fx = SM.fx, esc = core.esc, t = SM.i18n.t, th = SM.i18n.th;
  var t0 = new Date();
  var ui = { month: { y: t0.getFullYear(), m: t0.getMonth() }, selection: {}, focusDate: null, rove: null, saving: false };

  function buildCal() {
    var html = '', i;
    for (i = 0; i < 42; i++) html += '<button type="button" class="day" data-i="' + i + '" style="--i:' + i + '"><span class="d-num"></span><span class="d-mark"></span><span class="d-count"></span></button>';
    $('#cal-grid').html(html);
  }
  function cellDate(i) {
    var first = new Date(ui.month.y, ui.month.m, 1);
    return C.isoOf(new Date(ui.month.y, ui.month.m, 1 - first.getDay() + i));
  }
  function updateCal() {
    var g = core.group(), me = core.me(); if (!g || !me) return;
    var today = C.todayISO(), i;
    if (ui.rove === null || ui.rove < 0 || ui.rove > 41) {
      ui.rove = -1;
      for (i = 0; i < 42; i++) if (cellDate(i) === ui.focusDate) { ui.rove = i; break; }
      if (ui.rove < 0) ui.rove = new Date(ui.month.y, ui.month.m, 1).getDay();
    }
    $('#cal-title').text(core.monthLabel(ui.month.y, ui.month.m));
    $('#cal-grid .day').each(function (idx) {
      var d = cellDate(idx), dt = C.parseISO(d), s = C.dayStats(g, d);
      var mine = (g.availability[d] || {})[me.uid] || '';
      var inMonth = dt.getMonth() === ui.month.m;
      this.className = 'day lv' + s.level + (inMonth ? '' : ' is-out') + (d < today ? ' is-past' : '') + (d === today ? ' is-today' : '') +
        (ui.selection[d] ? ' is-sel' : '');
      this.setAttribute('data-date', d);
      this.setAttribute('tabindex', idx === ui.rove ? '0' : '-1');
      this.children[0].textContent = dt.getDate();
      this.children[1].textContent = mine;
      this.children[1].setAttribute('data-s', mine);
      this.children[2].textContent = s.n ? (s.A === s.n ? t('ALL') : s.A + '/' + s.n) : '';
      this.setAttribute('aria-label', core.dateLabel(d, true) + '. ' + (s.n ? t('{a} of {n} available', { a: s.A, n: s.n }) : t('No members')) +
        (s.M ? ', ' + t('{m} maybe', { m: s.M }) : '') + (s.U ? ', ' + t('{u} unavailable', { u: s.U }) : '') + '. ' +
        (mine ? t('You: {status}.', { status: core.statusName(mine) }) : t('You have not replied.')));
      this.setAttribute('aria-pressed', ui.selection[d] ? 'true' : 'false');
    });
  }
  function swapAnim() {
    var $g = $('#cal-grid');
    $g.removeClass('is-swap'); core.reflow($g); $g.addClass('is-swap');
  }
  function shiftMonth(n) {
    var m = ui.month.m + n, y = ui.month.y;
    if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; }
    ui.month = { y: y, m: m }; ui.rove = null;
    updateCal(); swapAnim();
  }
  function renderWho() {
    var me = core.me();
    $('#who-me').html(th('Marking as <b>{name}</b> <span class="m-id">@{id}</span>', { name: core.memberName(core.group(), me.uid), id: me.id }));
  }
  function renderMembers() {
    var g = core.group();
    $('#member-list').html(g.members.map(function (m) {
      var n = 0;
      Object.keys(g.availability).forEach(function (d) { if (g.availability[d][m.uid]) n++; });
      return '<li class="mem"><span>' + esc(m.name) + (m.uid === core.me().uid ? ' <span class="tag tag-primary">' + th('You') + '</span>' : '') + '</span><span class="mem-n">' + esc(core.plural(n, 'day', 'days')) + '</span></li>';
    }).join(''));
  }
  function renderDay() {
    var g = core.group(), me = core.me(), d = ui.focusDate; if (!g || !d) return;
    var s = C.dayStats(g, d), rec = g.availability[d] || {};
    var dots = g.members.map(function (m) {
      var v = rec[m.uid] || 'N';
      return '<i class="sq sq-' + v + '" title="' + esc(m.name) + ': ' + esc(core.statusName(v)) + '"></i>';
    }).join('');
    var rows = g.members.map(function (m) {
      var cur = rec[m.uid] || '';
      return '<li class="mrow mrow-ro"><span class="mname">' + esc(m.name) + (m.uid === me.uid ? ' <span class="tag tag-primary">' + th('You') + '</span>' : '') + '</span>' +
        '<span class="mstat"><i class="sq sq-' + (cur || 'N') + '"></i>' + esc(core.statusName(cur)) + '</span></li>';
    }).join('');
    $('#day-body').html('<h3>' + core.dateLabel(d, true) + '</h3><div class="sqs" aria-hidden="true">' + dots + '</div>' +
      '<p class="day-sum">' + th('{a} available · {m} maybe · {u} unavailable · {none} no reply', { a: s.A, m: s.M, u: s.U, none: s.none }) + '</p>' +
      '<ul class="mrows">' + rows + '</ul>');
  }
  function renderBest() { $('#best-body').html(core.bestListHTML(core.group(), 3)); }
  function updateBulk(instant) {
    var n = Object.keys(ui.selection).length, $b = $('#bulk');
    $('#bulk-count').text(t('{count} selected', { count: core.plural(n, 'date', 'dates') }));
    $b.find('button').prop('disabled', n === 0);
    if (n > 0 && !$b.is(':visible')) { if (instant) $b.show(); else $b.slideDown(180); }
    if (n === 0 && $b.is(':visible')) { if (instant) $b.hide(); else $b.slideUp(160); }
  }
  function focusGrid() { $('#cal-grid .day[tabindex="0"]').first().trigger('focus'); }
  function refreshParts() { renderWho(); renderMembers(); updateCal(); renderDay(); renderBest(); updateBulk(true); }

  /* Apply an answer to every selected date, then unselect them all. The server keeps it, and only ever for the person asking. */
  function applyBulk(s) {
    var g = core.group(), keys = Object.keys(ui.selection);
    if (!g || !keys.length || ui.saving) return;
    ui.saving = true;
    $('#bulk').find('button').prop('disabled', true);
    core.send('PUT', '/api/groups/' + encodeURIComponent(g.id) + '/availability', { dates: keys, status: s }).then(function (r) {
      ui.saving = false;
      if (!r.ok) { updateBulk(true); core.toastError(r); updateCal(); return; }      // the selection stays, so the person can try again
      ui.selection = {};
      updateCal(); renderDay(); renderBest(); renderMembers(); updateBulk();
      focusGrid();
      core.toast(s === 'X' ? t('Removed your answer from {count}', { count: core.plural(keys.length, 'date', 'dates') }) : t('Marked {count} {status}', { count: core.plural(keys.length, 'date', 'dates'), status: core.statusName(s) }));
    });
  }
  function clearSelection() {
    ui.selection = {};
    updateCal(); updateBulk();
    focusGrid();
  }

  SM.views.planner = {
    reset: function () { ui.selection = {}; ui.focusDate = null; ui.rove = null; ui.saving = false; },
    render: function () {
      var g = core.group(), has = !!g;
      $('#view-planner .no-group').toggle(!has);
      $('#view-planner .has-group').toggle(has);
      if (!has) return;
      if (!ui.focusDate) { var b = C.bestDates(g, C.todayISO(), 1)[0]; ui.focusDate = b ? b.date : C.todayISO(); }
      refreshParts();
    },
    bind: function () {
      buildCal();
      $('#cal-prev').on('click', function () { shiftMonth(-1); });
      $('#cal-next').on('click', function () { shiftMonth(1); });
      $('#cal-today').on('click', function () {
        var t = new Date();
        ui.month = { y: t.getFullYear(), m: t.getMonth() }; ui.focusDate = C.todayISO(); ui.rove = null;
        updateCal(); renderDay(); swapAnim();
      });
      $('#bulk').on('click', '[data-s]', function () { applyBulk($(this).attr('data-s')); });
      $('#bulk').on('click', '[data-act="clear-sel"]', clearSelection);
      /* click any day to select it; click again to unselect. Pick as many as you like. */
      $('#cal-grid').on('click', '.day', function () {
        var d = $(this).attr('data-date');
        ui.rove = +$(this).attr('data-i');
        if (ui.selection[d]) delete ui.selection[d]; else ui.selection[d] = true;
        ui.focusDate = d;
        updateCal(); renderDay(); updateBulk();
      });
      $('#cal-grid').on('focusin', '.day', function () {
        ui.rove = +$(this).attr('data-i');
        $('#cal-grid .day').attr('tabindex', '-1'); $(this).attr('tabindex', '0');
      });
      $('#cal-grid').on('keydown', '.day', function (e) {
        if (e.key === 'Escape' && Object.keys(ui.selection).length) { clearSelection(); return; }
        var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (!step) return;
        e.preventDefault();
        var i = +$(this).attr('data-i') + step;
        if (i >= 0 && i < 42) $('#cal-grid .day').eq(i).trigger('focus');
      });
      /* jump here from any best-dates list (dashboard or planner) */
      $(document).on('click', '[data-act="jump"]', function () {
        var date = $(this).attr('data-date'), d = C.parseISO(date);
        ui.focusDate = date; ui.month = { y: d.getFullYear(), m: d.getMonth() }; ui.rove = null;
        if (core.current !== 'planner') { core.go('planner'); return; }
        updateCal(); renderDay(); swapAnim();
      });
    }
  };
})(jQuery, window.SM);
