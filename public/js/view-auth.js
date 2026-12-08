/* Pages: Welcome (landing), Log in, Sign up. */
(function ($, SM) {
  'use strict';
  var core = SM.core, A = SM.auth, V = SM.views, t = SM.i18n.t;

  /* a form-level message for problems no single field owns: no connection, too many tries */
  function formProblem($el, r) { core.formMsg($el, 'error', r.msg, r.vars); }

  /* ---------- Welcome ---------- */
  V.welcome = {
    render: function () {
      A.stats().then(function (s) {
        if (!s) return;
        $('#m-accounts').text(s.accounts);
        $('#m-groups').text(s.groups);
      });
    },
    bind: function () {}
  };

  /* ---------- Log in ---------- */
  V.login = {
    relang: function () {},   // messages carry their own key and are translated in place
    render: function () {
      core.setErr('li-id', ''); core.setErr('li-pw', '');
      var n = core.loginNotice;   // [key, vars] set by the router when a guarded page was opened
      core.formMsg($('#li-msg'), n ? 'info' : '', n && n[0], n && n[1]);
      core.loginNotice = null;
    },
    bind: function () {
      $('#li-id').on('input', function () { core.setErr('li-id', ''); });
      $('#li-pw').on('input', function () { core.setErr('li-pw', ''); });
      $('#form-login').on('submit', function (e) {
        e.preventDefault();
        var id = $('#li-id').val(), pw = $('#li-pw').val(), $btn = $(this).find('[type=submit]');
        if ($btn.prop('disabled')) return;
        core.setErr('li-id', ''); core.setErr('li-pw', ''); core.formMsg($('#li-msg'));
        $btn.prop('disabled', true);
        A.login(id, pw).then(function (r) {
          $btn.prop('disabled', false);
          if (r.ok) { $('#li-pw').val(''); core.afterAuth(t('Logged in as {name}.', { name: r.user.name })); return; }
          if (r.field === 'id' || r.field === 'pw') {
            var key = r.field === 'id' ? 'li-id' : 'li-pw';
            core.setErr(key, r.msg, r.vars);
            $('#' + key).trigger('focus');
          } else formProblem($('#li-msg'), r);
        });
      });
    }
  };

  /* ---------- Sign up ---------- */
  /* status = { kind, msg: English key, vars } so the line can be translated again on a language switch */
  function showIdStatus(st) {
    var $s = $('#su-id-status');
    $s.removeClass('is-ok is-error').addClass(st.kind ? 'is-' + st.kind : '');
    core.setMsg($s, st.msg, st.vars);
    $('#su-id').attr('aria-invalid', st.kind === 'error' ? 'true' : 'false');
  }
  /* local checks first, then ask the server whether the ID is free. Resolves a status, or null if a newer check replaced this one. */
  function idStatus(raw) {
    var s = $.trim(raw), e;
    if (!s) return Promise.resolve({ kind: '', msg: '' });
    e = A.validateUserId(s);
    if (e) return Promise.resolve({ kind: 'error', msg: e });
    return A.checkId(s).then(function (r) {
      if (r === null) return null;
      if (r.error) return { kind: 'error', msg: r.error.message, vars: r.error.vars };
      if (!r.valid) return { kind: 'error', msg: r.message };
      return r.available ? { kind: 'ok', msg: '“{id}” is available.', vars: { id: s } }
        : { kind: 'error', msg: '“{id}” is already taken. User IDs are not case sensitive.', vars: { id: r.id } };
    });
  }
  var idTimer = null;
  V.signup = {
    relang: function () {},
    render: function () {
      showIdStatus({ kind: '', msg: '' });
      ['su-name', 'su-pw', 'su-pw2'].forEach(function (k) { core.setErr(k, ''); });
      core.formMsg($('#su-msg'));
    },
    bind: function () {
      $('#su-id').on('input', function () {
        var raw = this.value;
        clearTimeout(idTimer);
        if (!$.trim(raw)) { showIdStatus({ kind: '', msg: '' }); return; }
        idTimer = setTimeout(function () { idStatus(raw).then(function (st) { if (st) showIdStatus(st); }); }, 400);
      });
      $('#btn-check-id').on('click', function () {
        var raw = $('#su-id').val();
        clearTimeout(idTimer);
        if (!$.trim(raw)) showIdStatus({ kind: 'error', msg: 'Enter a User ID first.' });
        else idStatus(raw).then(function (st) { if (st) showIdStatus(st); });
        $('#su-id').trigger('focus');
      });
      ['su-name', 'su-pw', 'su-pw2'].forEach(function (k) { $('#' + k).on('input', function () { core.setErr(k, ''); }); });
      $('#form-signup').on('submit', function (e) {
        e.preventDefault();
        var id = $('#su-id').val(), name = $('#su-name').val(), pw = $('#su-pw').val(), pw2 = $('#su-pw2').val();
        var $btn = $(this).find('[type=submit]');
        if ($btn.prop('disabled')) return;
        clearTimeout(idTimer);
        ['su-name', 'su-pw', 'su-pw2'].forEach(function (k) { core.setErr(k, ''); });
        core.formMsg($('#su-msg'));
        /* quick checks that need no server; the server repeats all of them and also checks the ID is free */
        var ie = !$.trim(id) ? 'Enter a User ID.' : A.validateUserId(id);
        if (ie) { showIdStatus({ kind: 'error', msg: ie }); $('#su-id').trigger('focus'); return; }
        if ($.trim(name).length > 20) { core.setErr('su-name', 'Keep the display name under 20 characters.'); $('#su-name').trigger('focus'); return; }
        var pe = A.validatePassword(pw);
        if (pe) { core.setErr('su-pw', pe); $('#su-pw').trigger('focus'); return; }
        if (pw !== pw2) { core.setErr('su-pw2', 'Passwords do not match.'); $('#su-pw2').trigger('focus'); return; }
        $btn.prop('disabled', true);
        A.signup(id, pw, name).then(function (r) {
          $btn.prop('disabled', false);
          if (r.ok) {
            $('#su-pw, #su-pw2').val(''); $('#su-id, #su-name').val('');
            showIdStatus({ kind: '', msg: '' });
            core.afterAuth(t('Account created. Welcome, {name}.', { name: r.user.name }), true);
            return;
          }
          if (r.field === 'id') {
            showIdStatus(r.code === 'taken' ? { kind: 'error', msg: '“{id}” is already taken. User IDs are not case sensitive.', vars: { id: $.trim(id) } } : { kind: 'error', msg: r.msg, vars: r.vars });
            $('#su-id').trigger('focus');
          } else if (r.field === 'pw') { core.setErr('su-pw', r.msg, r.vars); $('#su-pw').trigger('focus'); }
          else if (r.field === 'name') { core.setErr('su-name', r.msg, r.vars); $('#su-name').trigger('focus'); }
          else formProblem($('#su-msg'), r);
        });
      });
    }
  };
})(jQuery, window.SM);
