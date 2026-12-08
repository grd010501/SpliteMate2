/* SplitMate main: router with login guards, window chrome, start menu, clock and boot. */
(function ($, SM) {
  'use strict';

  var w = window;
  var core = SM.core, C = SM.calc, Fx = SM.fx, V = SM.views, t = SM.i18n.t, I = SM.i18n;
  var ROUTES = {
    welcome:   { title: 'Welcome',   auth: false, home: true },
    login:     { title: 'Log in',    auth: false },
    signup:    { title: 'Sign up',   auth: false },
    dashboard: { title: 'Dashboard', auth: true },
    groups:    { title: 'Groups',    auth: true },
    planner:   { title: 'Planner',   auth: true },
    expenses:  { title: 'Expenses',  auth: true },
    settle:    { title: 'Settle up', auth: true }
  };
  var halftone = null, booted = false, loaded = false, dirty = false, offlineBoot = false;

  /* ---------- logged-in chrome: body class, names, nav ---------- */
  function chrome() {
    var me = core.me();
    $('body').toggleClass('is-user', !!me);
    $('.js-me-name').text(me ? me.name : '');
    $('.js-me-id').text(me ? '@' + me.id : '');
  }
  function resetViews() { Object.keys(V).forEach(function (k) { if (V[k].reset) V[k].reset(); }); }
  core.go = function (r) { if (location.hash === '#' + r) route(); else location.hash = '#' + r; };
  core.afterAuth = function (msg, fresh) {
    var to = !fresh && core.next && ROUTES[core.next] && ROUTES[core.next].auth ? core.next : 'dashboard';
    core.next = null;
    chrome(); resetViews();
    core.toast(msg);
    core.go(to);
  };
  function logout() {
    SM.auth.logout().then(function () {
      resetViews(); core.next = null; dirty = false;
      chrome();
      core.toast(t('You are logged out.'));
      core.go('welcome');
    });
  }
  /* the server no longer knows this session (it ended, or the account logged out elsewhere) */
  SM.store.onExpired(function () {
    if (!core.me()) return;
    SM.store.signedOut();
    resetViews(); dirty = false;
    core.next = ROUTES[core.current] && ROUTES[core.current].auth ? core.current : null;
    core.loginNotice = ['Your session has ended. Please log in again.'];
    chrome();
    core.go('login');
  });

  /* ---------- clock ---------- */
  var clockFmt = null;
  function makeClock() {
    clockFmt = new Intl.DateTimeFormat(I.locale(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function tick() {
    var d = new Date(), p = C.pad, o = {};
    $('.js-time').text(p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()));
    clockFmt.formatToParts(d).forEach(function (x) { o[x.type] = x.value; });
    if (I.lang() === 'ko') {            // 12월 7일 (월)  ·  오후 9:03
      $('#clock .clock-date').text(o.month + ' ' + o.day + '일 (' + o.weekday + ')');
      $('#clock .clock-time').text((o.dayPeriod ? o.dayPeriod + ' ' : '') + o.hour + ':' + o.minute);
    } else {                            // Mon Dec 7  ·  9:03 PM
      $('#clock .clock-date').text(o.weekday + ' ' + o.month + ' ' + o.day);
      $('#clock .clock-time').text(o.hour + ':' + o.minute + (o.dayPeriod ? ' ' + o.dayPeriod : ''));
    }
  }

  /* ---------- router ---------- */
  function route() {
    if (!loaded) return;
    var raw = (location.hash || '').replace('#', ''), me = core.me(), r = raw;
    if (!ROUTES[r]) r = me ? 'dashboard' : 'welcome';
    else if (ROUTES[r].auth && !me) { core.loginNotice = ['Log in to open {page}.', { page: ROUTES[r].title }]; core.next = r; r = 'login'; }
    else if (!ROUTES[r].auth && me) r = 'dashboard';
    if (raw !== r) { try { history.replaceState(null, '', '#' + r); } catch (e) { /* keep the address as is */ } }

    core.current = r;
    if (r === 'welcome') core.next = null;
    chrome();
    $('.view').hide();
    $('#view-' + r).show();
    $('#win').removeClass('is-closed').toggleClass('is-home', !!ROUTES[r].home).toggleClass('is-app', !ROUTES[r].home);
    $('#win-title').text(ROUTES[r].title);
    $('.icon,.tab').each(function () { $(this).attr('aria-current', $(this).attr('data-route') === r ? 'page' : null); });
    $('#win-body').scrollTop(0);
    var tab = $('.tab[aria-current="page"]:visible')[0];
    if (tab && tab.parentNode) tab.parentNode.scrollLeft = tab.offsetLeft - tab.parentNode.clientWidth / 2 + tab.offsetWidth / 2;
    core.renderGroupSelects();
    V[r].render(true);
    if (r === 'welcome') $('.js-scramble').each(function (i) { Fx.scramble(this, 250 + i * 180); });
    if (halftone) halftone.redraw();

    if (booted) {
      var h = $('#view-' + r).find('.h-page, .display').first()[0];
      if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    }
    if (core.pendingFocus === 'ng-name' && r === 'groups') V.groups.openForm();
    core.pendingFocus = null;
  }

  /* ---------- events ---------- */
  function bindChrome() {
    $('.ctl').on('click', function () {
      if ($(this).attr('data-ctl') === 'max') {
        $('#stage').toggleClass('is-max');
        if (halftone) halftone.redraw();
      } else {
        $('#win').addClass('is-closed');
        $('.tab[aria-current="page"]:visible').first().trigger('focus');
      }
    });
    $(document).on('click', '[data-route]', function () { $('#win').removeClass('is-closed'); });
    $(window).on('hashchange', route);
    $(document).on('click', '[data-act="logout"]', logout);

    /* open a group's page from a card */
    $(document).on('click', '[data-act="go-group"]', function () {
      var id = $(this).closest('[data-id]').attr('data-id');
      core.setActive(id);
      core.go($(this).attr('data-to'));
    });
    /* group picker on planner / expenses / settle */
    $(document).on('change', '.js-group-select', function () {
      core.setActive(this.value);
      core.renderGroupSelects();
      V[core.current].render(true);
      core.toast(t('Switched to {name}', { name: core.group().name }));
    });

    /* start menu */
    function closeStart() { $('#startmenu').slideUp(120); $('#btn-start').attr('aria-expanded', 'false'); }
    $('#btn-start').on('click', function (e) {
      e.stopPropagation();
      if ($('#startmenu').is(':visible')) closeStart(); else { $('#startmenu').slideDown(140); $(this).attr('aria-expanded', 'true'); }
    });
    $(document).on('click', function (e) { if (!$(e.target).closest('#startmenu,#btn-start').length) closeStart(); });
    $(document).on('keydown', function (e) {
      if (e.key === 'Escape') closeStart();
    });
    $('#startmenu').on('click', 'a,button', function () {
      var act = $(this).attr('data-act');
      closeStart();
      $('#win').removeClass('is-closed');
      if (act === 'new-group') { core.pendingFocus = 'ng-name'; core.go('groups'); }
    });

    /* language: tray switch and start menu. Everything on screen is translated in place, nothing is lost. */
    $(document).on('click', '[data-lang]', function () { I.set($(this).attr('data-lang')); });
  }

  /* ---------- language change: translate static markup (done by I.set) and redraw the page on screen ---------- */
  I.onChange(function () {
    makeClock(); tick();
    core.renderGroupSelects();
    if (core.current && V[core.current]) { var v = V[core.current]; (v.relang || v.render).call(v, false); }
    if (halftone) halftone.redraw();
  });

  /* ---------- staying in step with the server ----------
     Every few seconds (while this tab is on screen) the page asks for the latest state. If a friend added an expense or
     marked a date on another device, it appears here. Redrawing waits while the person is typing, editing or confirming. */
  var POLL_MS = 8000;
  function busy() {
    if (SM.store.busy()) return true;
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $(a).closest('#win-body').length && !$(a).hasClass('js-group-select')) return true;
    return $('#win-body .confirm:visible, #win-body .is-editing').length > 0;
  }
  function flush() {
    if (!dirty || busy() || !core.me() || !core.current || !V[core.current]) return;
    dirty = false;
    core.renderGroupSelects();
    var v = V[core.current];
    (v.sync || v.relang || v.render).call(v, false);
    chrome();
  }
  SM.store.onSync(function () { dirty = true; flush(); });
  SM.store.onLink(function (l) { core.paintLink(l); });

  function poll() {
    if (document.hidden) return;
    if (offlineBoot) { start(true); return; }
    if (!core.me()) return;
    SM.store.refresh().then(flush);
  }
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });
  w.addEventListener('online', poll);

  /* ---------- boot ---------- */
  function start(retry) {
    return SM.store.init().then(function (r) {
      if (!r.ok && r.status === 0) {          // the server could not be reached: stay on the welcome page and try again
        offlineBoot = true;
        if (!retry) { loaded = true; $('#win').addClass('is-opening'); route(); booted = true; core.toast(core.errText(r.error)); }
        return;
      }
      var was = offlineBoot;
      offlineBoot = false;
      loaded = true;
      core.paintLink('ok');
      if (!retry) $('#win').addClass('is-opening');
      route();
      booted = true;
      if (was) core.toast(t('Back online.'));
    });
  }
  $(function () {
    I.init(); makeClock();
    try { $('#m-tz').text(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'); } catch (e) { /* keep default */ }
    halftone = Fx.halftone(document.getElementById('halftone'), document.getElementById('win-body'));
    Object.keys(V).forEach(function (k) { if (V[k].bind) V[k].bind(); });
    bindChrome();
    tick(); setInterval(tick, 1000);
    start(false);
  });
})(jQuery, window.SM);
