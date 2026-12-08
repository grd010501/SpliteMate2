/* SplitMate calculations shared by the browser and the server (dates, money, splits, settlement, availability).
   Amounts are integers in the currency's smallest unit: cents for USD, won for KRW (no decimals).
   The field names still say "Cents" (amountCents) for historical reasons; for a KRW group they hold won. */
(function (w) {
  'use strict';
  var SM = (w.SM = w.SM || {});

  /* ---------- dates (local time, ISO strings) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parseISO(s); d.setDate(d.getDate() + n); return isoOf(d); }
  function todayISO() { return isoOf(new Date()); }
  function uid(prefix) { return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3); }
  /* true for a real calendar date written as YYYY-MM-DD */
  function validISO(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = parseISO(s);
    return isoOf(d) === s && d.getFullYear() >= 1970 && d.getFullYear() <= 2100;
  }

  /* ---------- money ---------- */
  var CUR = { USD: { exp: 2 }, KRW: { exp: 0 } };
  function curOf(c) { return CUR[c] ? c : 'USD'; }
  var fmtCache = {};
  function nf(cur, locale) {
    var k = cur + '|' + locale;
    return fmtCache[k] || (fmtCache[k] = new Intl.NumberFormat(locale, { style: 'currency', currency: cur, minimumFractionDigits: CUR[cur].exp, maximumFractionDigits: CUR[cur].exp }));
  }
  function unit(cur) { return Math.pow(10, CUR[cur].exp); }
  /* money(1250, 'USD') -> "$12.50"   money(12000, 'KRW', 'ko-KR') -> "₩12,000" */
  function money(a, cur, locale) { cur = curOf(cur); return nf(cur, locale || 'en-US').format(a / unit(cur)); }
  function signed(a, cur, locale) {
    cur = curOf(cur);
    return (a > 0 ? '+' : a < 0 ? '−' : '') + nf(cur, locale || 'en-US').format(Math.abs(a) / unit(cur));
  }
  /* the plain number shown inside an input: 1250 -> "12.50" (USD), 12000 -> "12,000" (KRW). parseAmount reads both back. */
  function plain(a, cur) {
    cur = curOf(cur);
    return CUR[cur].exp ? (a / unit(cur)).toFixed(CUR[cur].exp) : String(a).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* "12", "12.5", "$1,200.00" (USD) or "12000", "12,000원", "₩12,000" (KRW) -> smallest units.
     Anything else (zero, negative, text, too many decimals, decimals in won) -> null. */
  function parseAmount(raw, cur) {
    cur = curOf(cur);
    var s = String(raw == null ? '' : raw).trim().replace(/^[$₩￦]/, '').replace(/원$/, '').replace(/,/g, '').trim();
    if (CUR[cur].exp === 0) {
      if (!/^\d{1,10}$/.test(s)) return null;
      var n = parseInt(s, 10);
      return n > 0 ? n : null;
    }
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
    var parts = s.split('.');
    var cents = parseInt(parts[0], 10) * 100 + (parts[1] ? parseInt((parts[1] + '0').slice(0, 2), 10) : 0);
    return cents > 0 ? cents : null;
  }

  /* Equal split; leftover units go to the first people in the given order. */
  function splitShares(total, ids) {
    var n = ids.length, base = Math.floor(total / n), rem = total - base * n, out = {};
    ids.forEach(function (id, i) { out[id] = base + (i < rem ? 1 : 0); });
    return out;
  }

  /* "Set different amounts": manual = { uid: amount } for people who typed an amount.
     Everyone else (the autos) shares what is left equally. error is one of
     'over' | 'nothing-left' | 'mismatch' | null. */
  function customSplit(total, ids, manual) {
    var shares = {}, assigned = 0, autos = [];
    ids.forEach(function (u) {
      if (manual[u] != null) { shares[u] = manual[u]; assigned += manual[u]; } else autos.push(u);
    });
    var remaining = total - assigned, error = null;
    if (remaining < 0) error = 'over';
    else if (autos.length) {
      if (remaining === 0) error = 'nothing-left';
      else { var sp = splitShares(remaining, autos); autos.forEach(function (u) { shares[u] = sp[u]; }); }
    } else if (remaining !== 0) error = 'mismatch';
    return { shares: shares, assigned: assigned, remaining: remaining, autos: autos, error: error };
  }

  function participants(group, e) {
    return group.members.map(function (m) { return m.uid; }).filter(function (u) { return e.shares[u] != null; });
  }

  /* ---------- settlement ----------
     Each expense makes its non-payers owe the payer their share. Pairs are netted
     (A owes B minus B owes A), and recorded payments reduce what is owed. */
  function sumValues(o) { return Object.keys(o).reduce(function (s, k) { return s + o[k]; }, 0); }
  function settlement(group) {
    var owes = {}, ids = group.members.map(function (m) { return m.uid; });
    function add(a, b, c) { owes[a] = owes[a] || {}; owes[a][b] = (owes[a][b] || 0) + c; }
    var spent = 0, settled = 0;
    group.expenses.forEach(function (e) {
      spent += e.amountCents;
      Object.keys(e.shares).forEach(function (u) { if (u !== e.payerUid) add(u, e.payerUid, e.shares[u]); });
    });
    (group.payments || []).forEach(function (p) { add(p.fromUid, p.toUid, -p.amountCents); settled += p.amountCents; });

    var transfers = [], i, j;
    for (i = 0; i < ids.length; i++) {
      for (j = i + 1; j < ids.length; j++) {
        var a = ids[i], b = ids[j];
        var net = ((owes[a] || {})[b] || 0) - ((owes[b] || {})[a] || 0);
        if (net > 0) transfers.push({ from: a, to: b, amount: net });
        else if (net < 0) transfers.push({ from: b, to: a, amount: -net });
      }
    }
    transfers.sort(function (x, y) { return y.amount - x.amount || (x.from + x.to < y.from + y.to ? -1 : 1); });

    var bal = {};
    group.members.forEach(function (m) { bal[m.uid] = { uid: m.uid, name: m.name, paid: 0, share: 0, net: 0 }; });
    group.expenses.forEach(function (e) {
      if (bal[e.payerUid]) bal[e.payerUid].paid += e.amountCents;
      Object.keys(e.shares).forEach(function (u) { if (bal[u]) bal[u].share += e.shares[u]; });
    });
    var unsettled = 0;
    transfers.forEach(function (t) { bal[t.to].net += t.amount; bal[t.from].net -= t.amount; unsettled += t.amount; });
    return {
      transfers: transfers, unsettled: unsettled, settled: settled, spent: spent,
      balances: group.members.map(function (m) { return bal[m.uid]; })
    };
  }

  /* ---------- availability ---------- */
  function dayStats(group, date) {
    var rec = group.availability[date] || {};
    var s = { A: 0, M: 0, U: 0, none: 0, n: group.members.length, level: 0 };
    group.members.forEach(function (m) {
      var v = rec[m.uid];
      if (v === 'A') s.A++; else if (v === 'M') s.M++; else if (v === 'U') s.U++; else s.none++;
    });
    if (s.n && s.A) s.level = s.A === s.n ? 5 : Math.min(4, Math.max(1, Math.round(5 * s.A / s.n)));
    return s;
  }
  function bestDates(group, fromISO, limit) {
    var out = [];
    Object.keys(group.availability).forEach(function (d) {
      if (d < fromISO) return;
      var s = dayStats(group, d);
      if (!s.A) return;
      out.push({ date: d, stats: s, score: s.A * 100 + s.M * 10 - s.U });
    });
    out.sort(function (a, b) { return b.score - a.score || (a.date < b.date ? -1 : 1); });
    return out.slice(0, limit);
  }

  SM.calc = {
    pad: pad, isoOf: isoOf, parseISO: parseISO, addDays: addDays, todayISO: todayISO, uid: uid, validISO: validISO,
    currencies: Object.keys(CUR), curOf: curOf, money: money, signed: signed, plain: plain, parseAmount: parseAmount,
    splitShares: splitShares, customSplit: customSplit, participants: participants,
    settlement: settlement, dayStats: dayStats, bestDates: bestDates, sumValues: sumValues
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SM.calc;
})(typeof window !== 'undefined' ? window : globalThis);
