/* SplitMate i18n: English is the source language, Korean lives in lang-ko.js.
   Strings are keyed by their English text, so a missing Korean entry simply stays English.
   - t(key, vars)   plain text; {name} placeholders are filled from vars
   - th(key, vars)  same, but every var is HTML-escaped (use when the result goes into .html())
   - [data-i18n]    static markup: the element's English innerHTML is the key (or the attribute value, if given)
   - [data-i18n-attr="placeholder,aria-label"]  the same for attributes
   - [data-mk]/[data-mv]  messages set by core.setMsg, re-translated when the language changes */
(function ($, w) {
  'use strict';
  var SM = (w.SM = w.SM || {});
  var KEY = 'splitmate.lang';
  var LOCALES = { en: 'en-US', ko: 'ko-KR' };
  var dict = {}, lang = 'en', listeners = [];

  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function escHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fill(s, vars, esc) {
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? (esc ? escHtml(vars[k]) : vars[k]) : m; });
  }
  var missing = {};   // English keys asked for in another language but not translated (used by the tests)
  function lookup(key) {
    var d = lang !== 'en' && dict[lang];
    if (!d) return key;
    if (Object.prototype.hasOwnProperty.call(d, key)) return d[key];
    missing[key] = true;
    return key;
  }
  function t(key, vars) { return fill(lookup(key), vars, false); }
  function th(key, vars) { return fill(lookup(key), vars, true); }

  /* ---------- static markup ---------- */
  function apply(root) {
    var $r = root ? $(root) : $(document.body);
    $r.find('[data-i18n]').addBack('[data-i18n]').each(function () {
      if (this.__en === undefined) this.__en = norm(this.innerHTML);
      var id = this.getAttribute('data-i18n'), key = id || this.__en;
      var next = lang === 'en' ? this.__en : (Object.prototype.hasOwnProperty.call(dict[lang] || {}, key) ? dict[lang][key] : this.__en);
      if (this.__cur !== next) { this.innerHTML = next; this.__cur = next; }
    });
    $r.find('[data-i18n-attr]').addBack('[data-i18n-attr]').each(function () {
      var el = this;
      el.__enAttr = el.__enAttr || {};
      el.getAttribute('data-i18n-attr').split(',').forEach(function (a) {
        a = $.trim(a);
        if (!a) return;
        if (el.__enAttr[a] === undefined) el.__enAttr[a] = el.getAttribute(a) || '';
        var v = lang === 'en' ? el.__enAttr[a] : lookup(el.__enAttr[a]);
        el.setAttribute(a, v);
      });
    });
    $r.find('[data-mk]').addBack('[data-mk]').each(function () {
      var v = null;
      try { v = this.getAttribute('data-mv') ? JSON.parse(this.getAttribute('data-mv')) : null; } catch (e) { v = null; }
      this.textContent = t(this.getAttribute('data-mk'), v);
    });
  }

  function paintSwitch() {
    $('[data-lang]').each(function () {
      var on = this.getAttribute('data-lang') === lang;
      this.setAttribute('aria-pressed', on ? 'true' : 'false');
      $(this).toggleClass('is-on', on);
    });
  }

  function stored() { try { return w.localStorage.getItem(KEY); } catch (e) { return null; } }
  function remember(code) { try { w.localStorage.setItem(KEY, code); } catch (e) { /* the choice just will not persist */ } }

  SM.i18n = {
    t: t, th: th, apply: apply, norm: norm, missing: function () { return Object.keys(missing); },
    add: function (code, map) { dict[code] = $.extend(dict[code] || {}, map); },
    dict: function (code) { return dict[code] || {}; },
    lang: function () { return lang; },
    locale: function () { return LOCALES[lang] || LOCALES.en; },
    onChange: function (fn) { listeners.push(fn); },
    /* read the saved choice (English by default) and translate the static markup */
    init: function () {
      var s = stored();
      lang = s && LOCALES[s] ? s : 'en';
      document.documentElement.lang = lang;
      apply(); paintSwitch();
    },
    set: function (code, silent) {
      if (!LOCALES[code] || code === lang) return;
      lang = code;
      remember(code);
      document.documentElement.lang = code;
      apply(); paintSwitch();
      if (!silent) listeners.forEach(function (fn) { fn(code); });
    }
  };
})(jQuery, window);
