/* SplitMate data layer (v4): talks to the server.
   The page keeps a copy of what the server says ("state": me, the people I share groups with, my groups) and draws from it.
   Every change goes to the server first; the server's answer replaces the copy. Nothing about accounts is stored in the browser. */
(function (w) {
  'use strict';
  var SM = (w.SM = w.SM || {});
  var R = SM.rules;

  /* ---------- transport ---------- */
  var NETWORK = { code: 'network', message: 'Cannot reach the server. Check your connection and try again.' };
  /* resolves { ok, status, data } or { ok:false, status, error:{ code, message, vars, field } } and never rejects */
  function request(method, url, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (method !== 'GET') opts.headers['X-Requested-With'] = 'splitmate';
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return w.fetch(url, opts).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
        if (res.ok) return { ok: true, status: res.status, data: json };
        return { ok: false, status: res.status, error: (json && json.error) || { code: 'server', message: 'Something went wrong on the server. Please try again.' } };
      });
    }, function () { return { ok: false, status: 0, error: NETWORK }; });
  }

  /* ---------- the copy of the server's state ---------- */
  var EMPTY = { me: null, users: {}, groups: [] };
  var state = EMPTY, key = '', pending = 0, epoch = 0, link = 'ok';           // link: 'ok' | 'saving' | 'offline'
  var onLink = [], onSync = [], onExpired = null;

  function setLink(next) {
    if (next === link) return;
    link = next;
    onLink.forEach(function (fn) { fn(link); });
  }
  function setState(s) {
    state = s || EMPTY;
    key = JSON.stringify(state);
    return state;
  }
  function expired() { if (onExpired) onExpired(); }

  var ACTIVE = 'splitmate.active.';   // the group chosen on this device, per account
  function readActive(uid) { try { return w.localStorage.getItem(ACTIVE + uid); } catch (e) { return null; } }
  function writeActive(uid, id) { try { w.localStorage.setItem(ACTIVE + uid, id); } catch (e) { /* the choice just will not persist */ } }

  SM.store = {
    db: function () { return state; },
    busy: function () { return pending > 0; },
    link: function () { return link; },
    onLink: function (fn) { onLink.push(fn); },
    onSync: function (fn) { onSync.push(fn); },
    onExpired: function (fn) { onExpired = fn; },
    activeId: function (uid) { return readActive(uid); },
    setActive: function (uid, id) { writeActive(uid, id); },
    signedOut: function () { setState(EMPTY); },

    /* first load: who am I, and what do I have? */
    init: function () {
      return request('GET', '/api/state').then(function (r) {
        if (r.ok) { setState(r.data.state); setLink('ok'); } else { setState(EMPTY); setLink(r.status === 0 ? 'offline' : 'ok'); }
        return r;
      });
    },

    /* ask again (every few seconds, and when the tab comes back). Tells the page only if something changed.
       An answer that was overtaken by a change of ours is thrown away, so the screen never jumps back to older data. */
    refresh: function (quiet) {
      if (!state.me) return Promise.resolve({ changed: false });
      var e0 = epoch;
      return request('GET', '/api/state').then(function (r) {
        if (r.status === 401 && r.error && r.error.code === 'unauthorized') { expired(); return { changed: false }; }
        if (!r.ok) { if (r.status === 0) setLink('offline'); return { changed: false, error: r.error }; }
        if (epoch !== e0 || pending) return { changed: false, skipped: true };
        if (link === 'offline') setLink('ok');
        var next = JSON.stringify(r.data.state);
        if (next === key) return { changed: false };
        setState(r.data.state);
        if (!quiet) onSync.forEach(function (fn) { fn(); });
        return { changed: true };
      });
    },

    /* a change: send it, and on success take the server's new state. */
    act: function (method, url, body) {
      pending++; epoch++; setLink('saving');
      return request(method, url, body).then(function (r) {
        pending--; epoch++;
        if (r.ok && r.data && r.data.state) setState(r.data.state);
        if (r.ok) setLink(pending ? 'saving' : 'ok');
        else if (r.status === 0) setLink('offline');
        else setLink(pending ? 'saving' : 'ok');
        if (!r.ok && r.error && r.error.code === 'unauthorized') expired();
        return r;
      });
    }
  };

  /* ---------- accounts ---------- */
  function fail(r) {
    var e = r.error || {};
    return { ok: false, field: e.field || null, msg: e.message, vars: e.vars || null, code: e.code, network: r.status === 0 };
  }
  var checkSeq = 0;
  SM.auth = {
    normId: R.normId, validateUserId: R.validateUserId, validatePassword: R.validatePassword,
    current: function () { return state.me; },
    signup: function (id, pw, name) {
      return SM.store.act('POST', '/api/signup', { id: id, password: pw, name: name }).then(function (r) {
        return r.ok ? { ok: true, user: state.me } : fail(r);
      });
    },
    login: function (id, pw) {
      return SM.store.act('POST', '/api/login', { id: id, password: pw }).then(function (r) {
        return r.ok ? { ok: true, user: state.me } : fail(r);
      });
    },
    logout: function () {
      return request('POST', '/api/logout', {}).then(function () { setState(EMPTY); setLink('ok'); });
    },
    /* is this User ID free? Answers that arrive late (after more typing) are dropped by returning null. */
    checkId: function (id) {
      var mine = ++checkSeq;
      return request('GET', '/api/check-id?id=' + encodeURIComponent(id)).then(function (r) {
        if (mine !== checkSeq) return null;
        return r.ok ? r.data : { error: r.error, network: r.status === 0 };
      });
    },
    stats: function () { return request('GET', '/api/stats').then(function (r) { return r.ok ? r.data : null; }); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SM;
})(typeof window !== 'undefined' ? window : globalThis);
