/* Page: Dashboard (after log in). */
(function ($, SM) {
  'use strict';
  var core = SM.core, C = SM.calc, esc = core.esc, t = SM.i18n.t, th = SM.i18n.th;

  function cardHTML(gr, active) {
    var best = C.bestDates(gr, C.todayISO(), 1)[0], S = C.settlement(gr);
    var meta = esc(core.plural(gr.members.length, 'member', 'members')) + ' · ' +
      esc(best ? t('Best {date}', { date: core.dateLabel(best.date) }) : t('No dates marked')) + ' · ' + esc(t('{amount} unsettled', { amount: core.money(S.unsettled, gr) }));
    var tags = active ? '<span class="tag tag-primary">' + th('Active') + '</span>' : '';
    return '<li class="group-card' + (active ? ' is-active' : '') + '" data-id="' + gr.id + '">' +
      '<div class="gc-top"><h3>' + esc(gr.name) + '</h3>' + tags + '</div>' +
      '<p class="gc-meta">' + meta + '</p>' +
      '<div class="gc-actions">' +
        '<button type="button" class="btn btn-sm btn-action" data-act="go-group" data-to="planner">' + th('Plan dates') + '</button>' +
        '<button type="button" class="btn btn-sm btn-outline" data-act="go-group" data-to="expenses">' + th('Expenses') + '</button>' +
        '<button type="button" class="btn btn-sm btn-outline" data-act="go-group" data-to="settle">' + th('Settle up') + '</button>' +
      '</div></li>';
  }

  SM.views.dashboard = {
    render: function () {
      var me = core.me(), gs = core.myGroups(), g = core.group();
      if (!me) return;
      $('#d-name').text(me.name);
      $('#d-uid').text(me.id);
      $('#d-group').text(g ? g.name : t('None yet'));
      $('#d-count-sub').text(t('{count} in total', { count: core.plural(gs.length, 'group', 'groups') }));

      var best = g ? C.bestDates(g, C.todayISO(), 1)[0] : null;
      $('#d-best').text(best ? core.dateLabel(best.date) : t('None yet'));
      $('#d-best-sub').text(best ? (best.stats.A === best.stats.n ? t('Everyone is free') : t('{a} of {n} free', { a: best.stats.A, n: best.stats.n })) : t('Mark your days in the Planner'));

      var S = g ? C.settlement(g) : null, mine = S ? S.balances.filter(function (b) { return b.uid === me.uid; })[0] : null;
      $('#d-net').text(mine ? core.signed(mine.net, g) : '—');
      $('#d-net-sub').text(!mine ? t('No group yet') : mine.net > 0 ? t('You are owed this much') : mine.net < 0 ? t('You owe this much') : t('You are settled up'));

      var activeId = g ? g.id : null;
      $('#d-groups').html(gs.length ? gs.map(function (x) { return cardHTML(x, x.id === activeId); }).join('') :
        '<li class="empty">' + t('You are not in a group yet. <a href="#groups">Create your first group</a>.') + '</li>');
    },
    bind: function () {}
  };
})(jQuery, window.SM);
