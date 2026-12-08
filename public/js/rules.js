/* SplitMate input rules shared by the browser (instant feedback) and the server (the one that decides).
   Every message is an English key that js/lang-ko.js translates. */
(function (w) {
  'use strict';
  var SM = (w.SM = w.SM || {});

  var ID_RE = /^[A-Za-z0-9_.-]{3,20}$/;
  function normId(s) { return String(s == null ? '' : s).trim().toLowerCase(); }

  /* each validator returns '' when fine, otherwise the English message */
  function validateUserId(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return 'Enter a User ID.';
    if (s.indexOf('@') > -1) return 'Use a User ID, not an email address.';
    if (s.length < 3 || s.length > 20) return 'User ID must be 3 to 20 characters.';
    if (!ID_RE.test(s)) return 'Use letters, numbers, dots, dashes or underscores only. No spaces.';
    return '';
  }
  function validatePassword(pw) {
    if (typeof pw !== 'string' || !pw) return 'Enter a password.';
    if (pw.length < 6) return 'Password must be at least 6 characters.';
    if (pw.length > 64) return 'Password must be 64 characters or fewer.';
    return '';
  }
  function validateDisplayName(name) {
    return String(name == null ? '' : name).trim().length > 20 ? 'Keep the display name under 20 characters.' : '';
  }

  SM.rules = {
    normId: normId, validateUserId: validateUserId, validatePassword: validatePassword, validateDisplayName: validateDisplayName,
    MAX_MEMBERS: 12, MAX_GROUP_NAME: 30, MAX_MEMBER_NAME: 20, MAX_ITEM: 40
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = SM.rules;
})(typeof window !== 'undefined' ? window : globalThis);
