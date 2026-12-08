/* SplitMate server: accounts, groups, availability, expenses and settlement over a small JSON API.
   The server is the one that decides: it validates every input and checks who may do what.
   Error bodies are { error: { code, message, vars, field } } where `message` is an English key that the page translates. */
'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { open, prepare, stateFor, buildGroup } = require('./db');
const auth = require('./auth');
const C = require('../public/js/calc.js');
const R = require('../public/js/rules.js');

const SESSION_DAYS = 30;
const MAX_AMOUNT = { USD: 99999999900, KRW: 9999999999 };      // smallest units, same limits as the input boxes
const MAX_DATES_PER_REQUEST = 400;

class ApiError extends Error {
  constructor(status, message, vars, field, code) {
    super(message);
    this.status = status; this.vars = vars || null; this.field = field || null; this.code = code || 'bad_request';
  }
}
const bad = (message, vars, field) => new ApiError(400, message, vars, field, 'invalid');
const notFound = (message) => new ApiError(404, message || 'This item was not found.', null, null, 'not_found');
const forbidden = (message) => new ApiError(403, message, null, null, 'forbidden');

const newId = (prefix) => prefix + crypto.randomBytes(8).toString('hex');
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const str = (x) => (typeof x === 'string' ? x : '');

function createApp(opts) {
  opts = opts || {};
  const db = open(opts.dataDir || path.join(__dirname, '..', 'data'));
  const q = prepare(db);
  const forceSecure = !!opts.secureCookies;
  const app = express();
  app.disable('x-powered-by');
  if (opts.trustProxy) app.set('trust proxy', opts.trustProxy === true ? 1 : opts.trustProxy);

  let warnedProxy = false;
  app.use((req, res, next) => {
    if (!opts.trustProxy && !warnedProxy && req.headers['x-forwarded-for']) {
      warnedProxy = true;
      console.warn('[warn] Requests arrive through a proxy but TRUST_PROXY is not set. Everyone will share one rate limit and cookies will not be marked Secure. Set TRUST_PROXY=1.');
    }
    next();
  });

  /* ---------- headers ---------- */
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': [
        "default-src 'self'", "script-src 'self'",
        "style-src 'self' https://fonts.googleapis.com", "style-src-attr 'unsafe-inline'",
        "font-src https://fonts.gstatic.com", "img-src 'self' data:", "connect-src 'self'",
        "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin'
    });
    if (forceSecure || req.secure) res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  });

  /* ---------- static front end ---------- */
  app.use(express.static(path.join(__dirname, '..', 'public'), {
    index: 'index.html',
    setHeaders: (res) => res.set('Cache-Control', 'no-cache')     // always revalidate with the ETag, so updates show up
  }));

  /* ---------- API plumbing ---------- */
  const api = express.Router();
  const general = auth.limiter({ windowMs: 60000, max: opts.generalLimit || 600 });
  const loginFails = auth.limiter({ windowMs: 10 * 60000, max: opts.loginLimit || 8 });
  const loginFailsIp = auth.limiter({ windowMs: 10 * 60000, max: (opts.loginLimit || 8) * 5 });
  const signups = auth.limiter({ windowMs: 60 * 60000, max: opts.signupLimit || 20 });
  const lookups = auth.limiter({ windowMs: 10 * 60000, max: opts.lookupLimit || 200 });
  const tooMany = () => new ApiError(429, 'Too many attempts. Please wait a few minutes and try again.', null, null, 'rate_limited');

  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (general.hit(req.ip)) return next(tooMany());
    next();
  });
  api.use(express.json({ limit: '64kb', strict: true }));
  /* A page on another site cannot add this header without a CORS preflight, which this server never allows. The cookie is SameSite=Lax as well. */
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.get('x-requested-with') !== 'splitmate') return next(forbidden('The request was refused.'));
    const origin = req.get('origin');
    if (origin) {
      let host = null;
      try { host = new URL(origin).host; } catch (e) { /* refused below */ }
      if (host !== req.get('host')) return next(forbidden('The request was refused.'));
    }
    next();
  });
  const body = (req) => (isObj(req.body) ? req.body : {});

  const signedOut = () => new ApiError(401, 'Your session has ended. Please log in again.', null, null, 'unauthorized');
  function needUser(req) {
    const u = auth.sessionUser(q, req);
    if (!u) throw signedOut();
    return u;
  }
  /* the group, only if this person is in it (anyone else gets "not found", so a group's existence is not revealed) */
  function needGroup(me, gid) {
    const g = q.groupById.get(str(gid));
    if (!g || !q.memberOf.get(g.id, me.uid)) throw notFound('This group was not found. It may have been deleted.');
    return g;
  }
  const respond = (res, me, extra) => res.json(Object.assign({ state: stateFor(q, me.uid) }, extra || {}));
  const tx = (fn) => db.transaction(fn)();
  const memberName = (gid, uid) => { const m = q.memberOf.get(gid, uid); return m ? m.name : uid; };
  const fmt = (g) => (a) => C.money(a, g.currency, 'en-US');

  /* ---------- accounts ---------- */
  function startSession(req, res, uid) {
    const sid = auth.createSession(q, uid, SESSION_DAYS);
    auth.setCookie(req, res, sid, SESSION_DAYS, forceSecure);
  }

  api.post('/signup', async (req, res) => {
    if (signups.hit(req.ip)) throw tooMany();
    const b = body(req), rawId = str(b.id).trim(), pw = str(b.password);
    let e = R.validateUserId(rawId);
    if (e) throw bad(e, null, 'id');
    const uid = R.normId(rawId);
    if (q.userByUid.get(uid)) throw new ApiError(409, 'This User ID is already taken. Choose another one.', null, 'id', 'taken');
    e = R.validatePassword(pw);
    if (e) throw bad(e, null, 'pw');
    const name = str(b.name).trim() || rawId;
    e = R.validateDisplayName(name);
    if (e) throw bad(e, null, 'name');
    const hash = await auth.hashPassword(pw);
    try { q.insertUser.run(uid, rawId, name, hash, Date.now()); }
    catch (err) {
      if (/UNIQUE|PRIMARY/.test(String(err.message))) throw new ApiError(409, 'This User ID is already taken. Choose another one.', null, 'id', 'taken');
      throw err;
    }
    startSession(req, res, uid);
    respond(res, { uid }, { created: true });
  });

  api.post('/login', async (req, res) => {
    const b = body(req), rawId = str(b.id).trim(), pw = str(b.password);
    if (!rawId) throw bad('Enter your User ID.', null, 'id');
    if (!pw) throw bad('Enter your password.', null, 'pw');
    const uid = R.normId(rawId), key = req.ip + '|' + uid;
    if (loginFails.blocked(key) || loginFailsIp.blocked(req.ip)) throw tooMany();
    const u = q.userByUid.get(uid);
    if (!u) {
      loginFails.hit(key); loginFailsIp.hit(req.ip);
      throw new ApiError(401, 'No account found with this User ID.', null, 'id', 'no_user');
    }
    if (!(await auth.verifyPassword(pw, u.pw))) {
      loginFails.hit(key); loginFailsIp.hit(req.ip);
      throw new ApiError(401, 'Incorrect password. Try again.', null, 'pw', 'wrong_password');
    }
    loginFails.clear(key);
    auth.endSession(q, req);                    // never reuse an old cookie after a login
    startSession(req, res, uid);
    respond(res, { uid });
  });

  api.post('/logout', (req, res) => {
    auth.endSession(q, req);
    auth.clearCookie(req, res, forceSecure);
    res.json({ ok: true });
  });

  api.get('/me', (req, res) => {
    const u = auth.sessionUser(q, req);
    res.json({ signedIn: !!u });
  });

  /* public, and harmless: the sign-up page asks whether a User ID is free, and the welcome page shows two totals */
  api.get('/check-id', (req, res) => {
    if (lookups.hit('ip:' + req.ip)) throw tooMany();
    const raw = str(req.query.id).trim(), e = R.validateUserId(raw);
    if (e) return res.json({ valid: false, message: e });
    const row = q.userByUid.get(R.normId(raw));
    res.json({ valid: true, available: !row, id: row ? row.id : raw });
  });
  api.get('/stats', (req, res) => res.json({ accounts: q.countUsers.get().n, groups: q.countGroups.get().n }));

  /* The whole picture this person may see. The page keeps a copy and asks again after every change and every few seconds. */
  api.get('/state', (req, res) => {
    const me = needUser(req);
    res.set('Cache-Control', 'private, no-cache');
    res.json({ state: stateFor(q, me.uid) });
  });

  /* ---------- groups ---------- */
  function checkGroupName(me, raw, exceptId) {
    const name = str(raw).trim();
    if (!name) throw bad('Give the group a name.', null, 'name');
    if (name.length > R.MAX_GROUP_NAME) throw bad('Keep the name under 30 characters.', null, 'name');
    const dup = q.groupsOf.all(me.uid).some((x) => x.id !== exceptId && x.name.toLowerCase() === name.toLowerCase());
    if (dup) throw bad('You already have a group named “{name}”. Choose another name.', { name }, 'name');
    return name;
  }

  api.post('/groups', (req, res) => {
    const me = needUser(req), b = body(req);
    const name = checkGroupName(me, b.name, null);
    const currency = b.currency === undefined ? 'USD' : b.currency;
    if (!C.currencies.includes(currency)) throw bad('Choose a currency.', null, 'currency');
    const id = newId('g_'), now = Date.now();
    tx(() => {
      q.insertGroup.run(id, name, me.uid, currency, now);
      q.insertMember.run(id, me.uid, me.name, now);
    });
    respond(res, me, { id });
  });

  api.patch('/groups/:gid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    const name = checkGroupName(me, body(req).name, g.id);
    q.renameGroup.run(name, g.id);
    respond(res, me);
  });

  api.delete('/groups/:gid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    if (g.owner_uid !== me.uid) throw forbidden('Only the owner can delete this group.');
    q.deleteGroup.run(g.id);
    respond(res, me);
  });

  /* ---------- members ---------- */
  api.post('/groups/:gid/members', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    if (lookups.hit(me.uid)) throw tooMany();
    const raw = str(body(req).id).trim();
    if (!raw) throw bad('Enter a User ID.', null, 'id');
    const uid = R.normId(raw), user = q.userByUid.get(uid);
    if (!user) throw bad('No registered user exists with this ID. The member was not added.', null, 'id');
    if (q.memberOf.get(g.id, uid)) throw bad('This user is already in the group. The member was not added.', null, 'id');
    if (q.membersOf.all(g.id).length >= R.MAX_MEMBERS) throw bad('A group can have 12 members at most. The member was not added.', null, 'id');
    q.insertMember.run(g.id, uid, user.name, Date.now());
    respond(res, me, { added: { uid: user.uid, id: user.id, name: user.name } });
  });

  api.patch('/groups/:gid/members/:uid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    const target = req.params.uid;
    if (!q.memberOf.get(g.id, target)) throw notFound('This member was not found.');
    if (target !== me.uid && g.owner_uid !== me.uid) throw forbidden('Only the owner can rename other members.');
    const name = str(body(req).name).trim();
    if (!name) throw bad('Enter a name.', null, 'name');
    if (name.length > R.MAX_MEMBER_NAME) throw bad('Keep names under 20 characters.', null, 'name');
    if (q.membersOf.all(g.id).some((m) => m.uid !== target && m.name.toLowerCase() === name.toLowerCase())) throw bad('Another member already uses this name.', null, 'name');
    q.renameMember.run(name, g.id, target);
    respond(res, me);
  });

  api.delete('/groups/:gid/members/:uid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    const target = req.params.uid;
    if (g.owner_uid !== me.uid) throw forbidden('Only the owner can remove members.');
    if (target === g.owner_uid) throw forbidden('The owner cannot be removed.');
    if (!q.memberOf.get(g.id, target)) throw notFound('This member was not found.');
    const n = q.expensesOf.all(g.id).filter((e) => e.payer_uid === target || JSON.parse(e.shares)[target] != null).length +
      q.paymentsOf.all(g.id).filter((p) => p.from_uid === target || p.to_uid === target).length;
    if (n) {
      throw bad(n === 1 ? '{name} is part of {n} expense or payment. Delete those first, then remove this member.'
        : '{name} is part of {n} expenses and payments. Delete those first, then remove this member.', { name: memberName(g.id, target), n });
    }
    tx(() => { q.deleteMemberAvailability.run(g.id, target); q.deleteMember.run(g.id, target); });
    respond(res, me);
  });

  /* ---------- availability: each person changes only their own answers ---------- */
  api.put('/groups/:gid/availability', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid), b = body(req);
    const status = b.status;
    if (!['A', 'M', 'U', 'X'].includes(status)) throw bad('Choose Available, Maybe or Unavailable.');
    const dates = b.dates;
    if (!Array.isArray(dates) || !dates.length) throw bad('Pick at least one date.');
    if (dates.length > MAX_DATES_PER_REQUEST) throw bad('Pick fewer dates at once.');
    for (const d of dates) if (!C.validISO(d)) throw bad('One of the dates is not valid.');
    tx(() => {
      for (const d of new Set(dates)) {
        if (status === 'X') q.clearAvail.run(g.id, d, me.uid); else q.setAvail.run(g.id, d, me.uid, status);
      }
    });
    respond(res, me);
  });

  /* ---------- expenses ---------- */
  function readExpense(g, b) {
    const members = q.membersOf.all(g.id), cur = g.currency, money = fmt(g);
    const item = str(b.item).trim();
    if (!item) throw bad('Name the expense, like Groceries.', null, 'item');
    if (item.length > R.MAX_ITEM) throw bad('Keep the name under 40 characters.', null, 'item');
    const amount = b.amount;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT[cur]) {
      throw bad(cur === 'KRW' ? 'Enter a total above zero, like 12,000.' : 'Enter a total above zero, like 12.50.', null, 'amount');
    }
    const payer = str(b.payer);
    if (!members.some((m) => m.uid === payer)) throw bad('Choose who paid.', null, 'payer');
    const mode = b.mode;
    if (mode !== 'equal' && mode !== 'custom') throw bad('Choose how to split this expense.', null, 'parts');

    const picked = Array.isArray(b.participants) ? b.participants.map(str) : [];
    const ids = members.map((m) => m.uid).filter((u) => picked.includes(u));          // member order, so leftover units land the same way every time
    if (!ids.length || ids.length !== new Set(picked).size) {
      throw bad(ids.length ? 'Pick who shares this expense.' : 'Pick at least one person to share this expense.', null, 'parts');
    }
    let shares, manual = null;
    if (mode === 'equal') shares = C.splitShares(amount, ids);
    else {
      const typed = isObj(b.manual) ? b.manual : {};
      const m = {};
      for (const u of Object.keys(typed)) {
        if (!ids.includes(u) || !Number.isSafeInteger(typed[u]) || typed[u] <= 0) throw bad('Fix the highlighted amounts.', null, 'parts');
        m[u] = typed[u];
      }
      const s = C.customSplit(amount, ids, m);
      if (s.error === 'over') throw bad('The amounts add up to {assigned}, which is {over} over the total of {total}.', { assigned: money(s.assigned), over: money(s.assigned - amount), total: money(amount) }, 'parts');
      if (s.error === 'mismatch') throw bad('Everyone has an amount, so they must add up to {total}. Short by {short}.', { total: money(amount), short: money(s.remaining) }, 'parts');
      if (s.error === 'nothing-left') throw bad('Nothing is left for {names}. Lower the typed amounts, or enter an amount for them.', { names: s.autos.map((u) => memberName(g.id, u)).join(', ') }, 'parts');
      shares = s.shares;
      manual = ids.filter((u) => m[u] != null);
    }
    return { item, amount, payer, mode, shares: JSON.stringify(shares), manual: manual ? JSON.stringify(manual) : null };
  }

  api.post('/groups/:gid/expenses', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    const x = readExpense(g, body(req)), id = newId('e_');
    q.insertExpense.run(id, g.id, x.item, x.amount, x.payer, x.mode, x.shares, x.manual, Date.now(), me.uid);
    respond(res, me, { id });
  });

  api.put('/groups/:gid/expenses/:eid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    if (!q.expenseById.get(req.params.eid, g.id)) throw notFound('This expense was not found. It may have been deleted.');
    const x = readExpense(g, body(req));
    q.updateExpense.run(x.item, x.amount, x.payer, x.mode, x.shares, x.manual, Date.now(), req.params.eid, g.id);
    respond(res, me, { id: req.params.eid });
  });

  api.delete('/groups/:gid/expenses/:eid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    if (!q.expenseById.get(req.params.eid, g.id)) throw notFound('This expense was not found. It may have been deleted.');
    q.deleteExpense.run(req.params.eid, g.id);
    respond(res, me);
  });

  /* ---------- payments ("Settled" ticks) ----------
     The page only says who pays whom. The amount is whatever the settlement shows right now, so a stale page cannot record a wrong amount. */
  api.post('/groups/:gid/payments', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid), b = body(req);
    const from = str(b.from), to = str(b.to);
    if (from !== me.uid && to !== me.uid) throw forbidden('Only the two people involved can record this payment.');
    const full = buildGroup(q, g, {});
    const t = C.settlement(full).transfers.find((x) => x.from === from && x.to === to);
    if (!t) throw new ApiError(409, 'This amount was already settled.', null, null, 'stale');
    const id = newId('p_');
    q.insertPayment.run(id, g.id, from, to, t.amount, Date.now(), me.uid);
    respond(res, me, { id, amount: t.amount });
  });

  api.delete('/groups/:gid/payments/:pid', (req, res) => {
    const me = needUser(req), g = needGroup(me, req.params.gid);
    const p = q.paymentById.get(req.params.pid, g.id);
    if (!p) throw notFound('This payment was not found. It may already be undone.');
    if (p.from_uid !== me.uid && p.to_uid !== me.uid && p.created_by !== me.uid) throw forbidden('Only the people involved can undo this payment.');
    q.deletePayment.run(p.id, g.id);
    respond(res, me, { amount: p.amount });
  });

  api.get('/health', (req, res) => res.json({ ok: true }));
  api.use((req, res, next) => next(notFound('This address does not exist.')));

  app.use('/api', api);

  /* ---------- errors ---------- */
  app.use((err, req, res, next) => {          // eslint-disable-line no-unused-vars
    let e = err;
    if (!(e instanceof ApiError)) {
      if (e && e.type === 'entity.parse.failed') e = new ApiError(400, 'The request could not be read.', null, null, 'invalid');
      else if (e && e.type === 'entity.too.large') e = new ApiError(413, 'The request was too large.', null, null, 'too_large');
      else {
        console.error('[error]', req.method, req.originalUrl, e && e.stack || e);
        e = new ApiError(500, 'Something went wrong on the server. Please try again.', null, null, 'server');
      }
    }
    if (res.headersSent) return next(err);
    if (e.status === 429) res.set('Retry-After', '300');
    res.status(e.status).json({ error: { code: e.code, message: e.message, vars: e.vars, field: e.field } });
  });
  app.use((req, res) => res.status(404).type('text').send('Not found'));

  /* ---------- housekeeping ---------- */
  q.purgeSessions.run(Date.now());
  const sweep = setInterval(() => { try { q.purgeSessions.run(Date.now()); } catch (e) { /* closed */ } }, 3600000);
  sweep.unref();

  return {
    app, db, q,
    close() { clearInterval(sweep); try { db.close(); } catch (e) { /* already closed */ } }
  };
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  /* Behind a hosting platform's proxy every visitor would look like one address (and share one rate limit), so on the
     usual platforms the proxy header is trusted by default. Set TRUST_PROXY=0 to turn that off, or a number of proxy hops. */
  const platform = ['RENDER', 'RAILWAY_ENVIRONMENT', 'FLY_APP_NAME', 'DYNO', 'K_SERVICE'].some((k) => process.env[k]);
  const raw = process.env.TRUST_PROXY;
  const trustProxy = raw === undefined || raw === '' ? (platform ? 1 : false) : raw === '0' || raw === 'false' ? false : /^\d+$/.test(raw) ? Number(raw) : raw === 'true' ? 1 : raw;
  const inst = createApp({
    dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
    trustProxy,
    secureCookies: process.env.COOKIE_SECURE === '1'
  });
  const server = inst.app.listen(port, host, () => {
    console.log('SplitMate is running at http://localhost:' + port + '  (listening on ' + host + ', data in ' + (process.env.DATA_DIR || path.join(__dirname, '..', 'data')) + ')');
  });
  const stop = () => { server.close(() => { inst.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
