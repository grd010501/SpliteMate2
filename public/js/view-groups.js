/* Page: Groups. Create groups, add members by User ID, rename and remove members. */
(function ($, SM) {
  'use strict';
  var core = SM.core, esc = core.esc, t = SM.i18n.t, th = SM.i18n.th;
  var ui = { renaming: null, renamingGroup: null };

  function cardHTML(gr, active) {
    var owner = core.db().users[gr.ownerUid], mine = gr.ownerUid === (core.me() || {}).uid;
    if (ui.renamingGroup === gr.id) {
      return '<li class="group-card is-editing' + (active ? ' is-active' : '') + '" data-id="' + gr.id + '">' +
        '<form class="grp-edit" data-id="' + gr.id + '" novalidate>' +
        '<label class="lbl" for="gr-input">' + th('Group name') + '</label>' +
        '<div class="idrow"><input class="input" id="gr-input" type="text" maxlength="30" autocomplete="off" value="' + esc(gr.name) + '" aria-describedby="gr-input-err">' +
        '<div class="gc-actions"><button type="submit" class="btn btn-sm btn-action">' + th('Save') + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="gr-cancel">' + th('Cancel') + '</button></div></div>' +
        '<p class="err" id="gr-input-err" role="alert"></p></form></li>';
    }
    var tags = (mine ? '<span class="tag">' + th('Owner') + '</span>' : '') +
      '<span class="tag">' + (gr.currency === 'KRW' ? '₩ KRW' : '$ USD') + '</span>' + (active ? '<span class="tag tag-primary">' + th('Active') + '</span>' : '');
    return '<li class="group-card' + (active ? ' is-active' : '') + '" data-id="' + gr.id + '">' +
      '<div class="gc-top"><h3>' + esc(gr.name) + '</h3>' + tags + '</div>' +
      '<p class="gc-meta">' + th('{members} · Owner @{owner} · {expenses}', { members: core.plural(gr.members.length, 'member', 'members'), owner: owner ? owner.id : gr.ownerUid, expenses: core.plural(gr.expenses.length, 'expense', 'expenses') }) + '</p>' +
      '<p class="gc-names">' + gr.members.map(function (m) { return esc(m.name); }).join(', ') + '</p>' +
      '<div class="gc-actions">' +
        '<button type="button" class="btn btn-sm btn-action" data-act="manage"' + (active ? ' aria-pressed="true"' : '') + '>' + th(active ? 'Managing members' : 'Manage members') + '</button>' +
        '<button type="button" class="btn btn-sm btn-outline" data-act="rename-group" data-key="rg-' + gr.id + '" aria-label="' + th('Rename {name}', { name: gr.name }) + '">' + th('Rename') + '</button>' +
        (mine ? '<button type="button" class="btn btn-sm btn-ghost" data-act="ask-del">' + th('Delete') + '</button>' : '') +
      '</div>' +
      '<div class="confirm" style="display:none"><span>' + th('Delete “{name}” with its dates, expenses and payments? This cannot be undone.', { name: gr.name }) + '</span>' +
        '<button type="button" class="btn btn-sm btn-danger" data-act="do-del">' + th('Delete group') + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="cancel-del">' + th('Keep') + '</button></div>' +
      '</li>';
  }

  function memberRow(g, m) {
    var me = core.me(), u = core.db().users[m.uid], isMe = m.uid === me.uid, isOwner = m.uid === g.ownerUid;
    if (ui.renaming === m.uid) {
      return '<li class="mem2 is-editing"><form class="mem-edit" data-uid="' + m.uid + '" novalidate>' +
        '<label class="sr" for="rn-input">' + th('New display name for @{id}', { id: u ? u.id : m.uid }) + '</label>' +
        '<input class="input" id="rn-input" type="text" maxlength="20" autocomplete="off" value="' + esc(m.name) + '" aria-describedby="rn-input-err">' +
        '<button type="submit" class="btn btn-sm btn-action">' + th('Save') + '</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-act="rename-cancel">' + th('Cancel') + '</button>' +
        '<p class="err" id="rn-input-err" role="alert"></p></form></li>';
    }
    var tags = (isOwner ? '<span class="tag">' + th('Owner') + '</span>' : '') + (isMe ? '<span class="tag tag-primary">' + th('You') + '</span>' : '');
    var canRemove = core.isOwner(g) && !isOwner;
    return '<li class="mem2" data-uid="' + m.uid + '"><div class="m-info"><span class="m-name">' + esc(m.name) + '</span>' +
      '<span class="m-id">@' + esc(u ? u.id : m.uid) + '</span>' + tags + '</div>' +
      '<div class="m-act">' + (isMe || core.isOwner(g) ? '<button type="button" class="btn btn-sm btn-ghost" data-act="rename" data-key="rename-' + m.uid + '" aria-label="' + th('Rename {name}', { name: m.name }) + '">' + th('Rename') + '</button>' : '') +
      (canRemove ? '<button type="button" class="btn btn-sm btn-ghost" data-act="rm-member" aria-label="' + th('Remove {name}', { name: m.name }) + '">' + th('Remove') + '</button>' : '') + '</div></li>';
  }

  function render() {
    var gs = core.myGroups(), g = core.group();
    $('#grp-list').html(gs.length ? gs.map(function (x) { return cardHTML(x, g && x.id === g.id); }).join('') :
      '<li class="empty">' + th('You are not in a group yet. Choose + Add group, or ask a friend to add your User ID.') + '</li>');
    $('#mem-panel').toggle(!!g);
    if (g) {
      $('#mem-title').text(t('Members of {name}', { name: g.name }));
      $('#mem-list').html(g.members.map(function (m) { return memberRow(g, m); }).join(''));
      if (ui.renaming) $('#rn-input').trigger('focus').trigger('select');
    }
  }

  /* new groups start in won when the page is in Korean and in dollars otherwise; the person can change it */
  function defaultCurrency() { return SM.i18n.lang() === 'ko' ? 'KRW' : 'USD'; }
  function openAdd() {
    $('#ng-cur').val(defaultCurrency());
    $('#btn-add-group').attr('aria-expanded', 'true');
    $('#form-newgroup').slideDown(180, function () {
      $('#ng-name').trigger('focus');
      if (this.scrollIntoView) this.scrollIntoView({ block: 'nearest', behavior: SM.fx.reduced() ? 'auto' : 'smooth' });
    });
  }
  function closeAdd(instant) {
    $('#btn-add-group').attr('aria-expanded', 'false');
    $('#ng-name').val(''); core.setErr('ng-name', '');
    if (instant) $('#form-newgroup').hide(); else $('#form-newgroup').slideUp(160);
  }
  /* returns '' or [English key, vars] */
  function groupNameError(name, exceptId) {
    if (!name) return ['Give the group a name.'];
    if (name.length > 30) return ['Keep the name under 30 characters.'];
    var dup = core.myGroups().some(function (x) { return x.id !== exceptId && x.name.toLowerCase() === name.toLowerCase(); });
    return dup ? ['You already have a group named “{name}”. Choose another name.', { name: name }] : '';
  }

  function used(g, uid) {
    return g.expenses.filter(function (e) { return e.payerUid === uid || e.shares[uid] != null; }).length +
      g.payments.filter(function (p) { return p.fromUid === uid || p.toUid === uid; }).length;
  }

  SM.views.groups = {
    reset: function () { ui.renaming = null; ui.renamingGroup = null; closeAdd(true); },
    relang: function () { render(); },     // keep an open form and typed text as they are
    openForm: openAdd,
    render: function () {
      core.formMsg($('#mem-msg'));
      core.setErr('am-id', ''); core.setErr('ng-name', '');
      closeAdd(true);
      render();
    },
    bind: function () {
      /* ---- create a group: + Add group opens the name form ---- */
      $('#btn-add-group').on('click', function () {
        if ($('#form-newgroup').is(':visible')) $('#ng-name').trigger('focus'); else openAdd();
      });
      $('#btn-ng-cancel').on('click', function () { closeAdd(); $('#btn-add-group').trigger('focus'); });
      $('#ng-name').on('input', function () { core.setErr('ng-name', ''); });
      $('#form-newgroup').on('submit', function (e) {
        e.preventDefault();
        var $btn = $(this).find('[type=submit]');
        if ($btn.prop('disabled')) return;
        var name = $.trim($('#ng-name').val()), msg = groupNameError(name, null);
        core.setErr('ng-name', msg[0], msg[1]);
        if (msg) { $('#ng-name').trigger('focus'); return; }
        $btn.prop('disabled', true);
        core.send('POST', '/api/groups', { name: name, currency: $('#ng-cur').val() }).then(function (r) {
          $btn.prop('disabled', false);
          if (!r.ok) {
            if (r.error.field === 'name') { core.setErr('ng-name', r.error.message, r.error.vars); $('#ng-name').trigger('focus'); }
            else core.toastError(r);
            return;
          }
          core.setActive(r.data.id);
          closeAdd();
          render();
          core.toast(t('Created {name}. Add members by User ID.', { name: name }));
          $('#am-id').trigger('focus');
        });
      });

      /* ---- group cards ---- */
      $('#grp-list').on('click', '[data-act]', function () {
        var $b = $(this), act = $b.attr('data-act'), $li = $b.closest('li'), id = $li.attr('data-id');
        if (act === 'rename-group') {
          ui.renamingGroup = id; render();
          $('#gr-input').trigger('focus').trigger('select');
        } else if (act === 'gr-cancel') {
          ui.renamingGroup = null; render();
          $('[data-key="rg-' + id + '"]').trigger('focus');
        } else if (act === 'manage') {
          core.setActive(id); core.formMsg($('#mem-msg')); render();
          var el = document.getElementById('mem-panel');
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: SM.fx.reduced() ? 'auto' : 'smooth' });
        } else if (act === 'ask-del') {
          $li.find('.gc-actions').hide();
          $li.find('.confirm').slideDown(160, function () { $li.find('[data-act="cancel-del"]').trigger('focus'); });
        } else if (act === 'cancel-del') {
          $li.find('.confirm').slideUp(140, function () { $li.find('.gc-actions').show().find('[data-act="ask-del"]').trigger('focus'); });
        } else if (act === 'do-del') {
          var gr = core.myGroups().filter(function (x) { return x.id === id; })[0];
          if (!gr || gr.ownerUid !== core.me().uid || $b.prop('disabled')) return;
          $b.prop('disabled', true);
          core.send('DELETE', '/api/groups/' + encodeURIComponent(id)).then(function (r) {
            if (!r.ok) { $b.prop('disabled', false); core.toastError(r); render(); return; }
            $li.slideUp(240, render);
            core.toast(t('Deleted {name}', { name: gr.name }));
          });
        }
      });

      $('#grp-list').on('input', '#gr-input', function () { core.setErr('gr-input', ''); });
      $('#grp-list').on('submit', '.grp-edit', function (e) {
        e.preventDefault();
        var id = $(this).attr('data-id'), name = $.trim($('#gr-input').val()), msg = groupNameError(name, id);
        var gr = core.myGroups().filter(function (x) { return x.id === id; })[0];
        if (!gr) return;
        core.setErr('gr-input', msg[0], msg[1]);
        if (msg) { $('#gr-input').trigger('focus'); return; }
        var finish = function (changed) {
          ui.renamingGroup = null;
          render();
          $('[data-key="rg-' + id + '"]').trigger('focus');
          if (changed) core.toast(t('Renamed group to {name}', { name: name }));
        };
        if (gr.name === name) { finish(false); return; }
        core.send('PATCH', '/api/groups/' + encodeURIComponent(id), { name: name }).then(function (r) {
          if (!r.ok) {
            if (r.error.field === 'name') { core.setErr('gr-input', r.error.message, r.error.vars); $('#gr-input').trigger('focus'); }
            else { ui.renamingGroup = null; render(); core.toastError(r); }
            return;
          }
          finish(true);
        });
      });

      /* ---- add a member by User ID ---- */
      $('#am-id').on('input', function () { core.setErr('am-id', ''); });
      $('#form-addm').on('submit', function (e) {
        e.preventDefault();
        var g = core.group(); if (!g) return;
        var $btn = $(this).find('[type=submit]');
        if ($btn.prop('disabled')) return;
        var raw = $.trim($('#am-id').val()), uid = SM.auth.normId(raw), msg = '';
        core.formMsg($('#mem-msg'));
        if (!raw) msg = 'Enter a User ID.';
        else if (g.members.some(function (m) { return m.uid === uid; })) msg = 'This user is already in the group. The member was not added.';
        else if (g.members.length >= 12) msg = 'A group can have 12 members at most. The member was not added.';
        core.setErr('am-id', msg);
        if (msg) { $('#am-id').trigger('focus'); return; }
        $btn.prop('disabled', true);
        core.send('POST', '/api/groups/' + encodeURIComponent(g.id) + '/members', { id: raw }).then(function (r) {
          $btn.prop('disabled', false);
          if (!r.ok) {
            if (r.error.field === 'id') { core.setErr('am-id', r.error.message, r.error.vars); $('#am-id').trigger('focus'); }
            else { core.toastError(r); render(); }
            return;
          }
          $('#am-id').val('');
          render();
          core.toast(t('Added {name} (@{id}) to {group}', { name: r.data.added.name, id: r.data.added.id, group: g.name }));
        });
      });

      /* ---- members: rename inline, remove ---- */
      $('#mem-list').on('click', '[data-act]', function () {
        var g = core.group(), $b = $(this), act = $b.attr('data-act'), uid = $b.closest('li').attr('data-uid');
        if (!g) return;
        if (act === 'rename') { ui.renaming = uid; render(); }
        else if (act === 'rename-cancel') { var back = ui.renaming; ui.renaming = null; render(); $('[data-key="rename-' + back + '"]').trigger('focus'); }
        else if (act === 'rm-member') {
          var name = core.memberName(g, uid), n = used(g, uid);
          if (!core.isOwner(g) || uid === g.ownerUid || $b.prop('disabled')) return;
          if (n) { core.formMsg($('#mem-msg'), 'error', n === 1 ? '{name} is part of {n} expense or payment. Delete those first, then remove this member.' : '{name} is part of {n} expenses and payments. Delete those first, then remove this member.', { name: name, n: n }); return; }
          $b.prop('disabled', true);
          core.send('DELETE', '/api/groups/' + encodeURIComponent(g.id) + '/members/' + encodeURIComponent(uid)).then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'invalid') core.formMsg($('#mem-msg'), 'error', r.error.message, r.error.vars);
              else core.toastError(r);
              render();
              return;
            }
            core.formMsg($('#mem-msg')); render();
            core.toast(t('Removed {name}', { name: name }));
          });
        }
      });
      $('#mem-list').on('input', '#rn-input', function () { core.setErr('rn-input', ''); });
      $('#mem-list').on('submit', '.mem-edit', function (e) {
        e.preventDefault();
        var g = core.group(), uid = $(this).attr('data-uid'), name = $.trim($('#rn-input').val()), msg = '';
        if (!g) return;
        if (!name) msg = 'Enter a name.';
        else if (name.length > 20) msg = 'Keep names under 20 characters.';
        else if (g.members.some(function (m) { return m.uid !== uid && m.name.toLowerCase() === name.toLowerCase(); })) msg = 'Another member already uses this name.';
        core.setErr('rn-input', msg);
        if (msg) { $('#rn-input').trigger('focus'); return; }
        core.send('PATCH', '/api/groups/' + encodeURIComponent(g.id) + '/members/' + encodeURIComponent(uid), { name: name }).then(function (r) {
          if (!r.ok) {
            if (r.error.field === 'name') { core.setErr('rn-input', r.error.message, r.error.vars); $('#rn-input').trigger('focus'); }
            else { ui.renaming = null; render(); core.toastError(r); }
            return;
          }
          ui.renaming = null; render();
          $('[data-key="rename-' + uid + '"]').trigger('focus');
          core.toast(t('Renamed to {name}', { name: name }));
        });
      });
    }
  };
})(jQuery, window.SM);
