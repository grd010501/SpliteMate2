'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { boot, tmpDir } = require('./helpers');

let env;
test.before(async () => { env = await boot(); });
test.after(async () => { await env.stop(); });

const err = (r) => r.json && r.json.error;

/* ---------- accounts ---------- */
test('a fresh server has no accounts and no groups (no sample data)', () => {
  assert.equal(env.inst.q.countUsers.get().n, 0);
  assert.equal(env.inst.q.countGroups.get().n, 0);
});

test('sign up logs the person in with a secure cookie and never returns the password', async () => {
  const d = env.device();
  const r = await d.post('/api/signup', { id: 'Alice', password: 'secret1', name: 'Alice K' });
  assert.equal(r.status, 200);
  assert.equal(r.json.state.me.id, 'Alice');
  assert.equal(r.json.state.me.uid, 'alice');
  assert.equal(r.json.state.me.name, 'Alice K');
  assert.deepEqual(r.json.state.groups, []);
  const c = r.headers.getSetCookie()[0];
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Path=\//);
  assert.ok(!/secret1/.test(r.text), 'password must not be echoed');
  const s = await d.get('/api/state');
  assert.equal(s.status, 200);
  assert.ok(!/pw|password|hash/i.test(s.text), 'no password data in state');
});

test('passwords are stored as scrypt hashes and session ids are stored hashed', async () => {
  const d = env.device();
  await d.signup('hashcheck', 'pa55word!', 'H');
  const row = env.inst.db.prepare('SELECT pw FROM users WHERE uid = ?').get('hashcheck');
  assert.match(row.pw, /^scrypt\$16384\$8\$1\$/);
  assert.ok(!row.pw.includes('pa55word!'));
  const sid = decodeURIComponent(d.cookie.split('=')[1]);
  const stored = env.inst.db.prepare('SELECT sid_hash FROM sessions').all().map((x) => x.sid_hash);
  assert.ok(!stored.includes(sid), 'raw cookie value must not be in the database');
});

test('User IDs are unique without regard to case', async () => {
  await env.device().signup('Casey', 'secret1', 'C');
  for (const id of ['casey', 'CASEY', 'cAsEy']) {
    const r = await env.device().post('/api/signup', { id, password: 'secret1' });
    assert.equal(r.status, 409);
    assert.equal(err(r).message, 'This User ID is already taken. Choose another one.');
    assert.equal(err(r).field, 'id');
  }
});

test('sign up validates the ID, password and display name', async () => {
  const d = env.device();
  const cases = [
    [{ id: '', password: 'secret1' }, 'Enter a User ID.', 'id'],
    [{ id: 'a@b.com', password: 'secret1' }, 'Use a User ID, not an email address.', 'id'],
    [{ id: 'ab', password: 'secret1' }, 'User ID must be 3 to 20 characters.', 'id'],
    [{ id: 'has space', password: 'secret1' }, 'Use letters, numbers, dots, dashes or underscores only. No spaces.', 'id'],
    [{ id: 'okuser', password: '' }, 'Enter a password.', 'pw'],
    [{ id: 'okuser', password: '12345' }, 'Password must be at least 6 characters.', 'pw'],
    [{ id: 'okuser', password: 'x'.repeat(65) }, 'Password must be 64 characters or fewer.', 'pw'],
    [{ id: 'okuser', password: 'secret1', name: 'n'.repeat(21) }, 'Keep the display name under 20 characters.', 'name'],
    [{ id: 'okuser', password: 123456 }, 'Enter a password.', 'pw']
  ];
  for (const [body, message, field] of cases) {
    const r = await d.post('/api/signup', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(err(r).message, message);
    assert.equal(err(r).field, field);
  }
});

test('the display name defaults to the User ID', async () => {
  const s = await env.device().signup('NoName1', 'secret1');
  assert.equal(s.me.name, 'NoName1');
});

test('a second device can log in to the same account and sees the same data', async () => {
  const phone = env.device(), laptop = env.device();
  await phone.signup('dana', 'secret1', 'Dana');
  const created = await phone.post('/api/groups', { name: 'Trip', currency: 'KRW' });
  assert.equal(created.status, 200);
  const r = await laptop.login('DANA', 'secret1');                 // not case sensitive for the ID
  assert.equal(r.status, 200);
  const s = await laptop.state();
  assert.equal(s.me.uid, 'dana');
  assert.equal(s.groups.length, 1);
  assert.equal(s.groups[0].name, 'Trip');
  assert.equal(s.groups[0].currency, 'KRW');
  assert.notEqual(phone.cookie, laptop.cookie, 'each device has its own session');
  const still = await phone.get('/api/state');
  assert.equal(still.status, 200, 'logging in elsewhere does not log the first device out');
});

test('a change made on one device shows up on the other', async () => {
  const a = env.device(), b = env.device();
  await a.signup('erin', 'secret1', 'Erin');
  await b.login('erin');
  await a.post('/api/groups', { name: 'Synced' });
  assert.equal((await b.state()).groups[0].name, 'Synced');
  const gid = (await b.state()).groups[0].id;
  await b.patch('/api/groups/' + gid, { name: 'Renamed on b' });
  assert.equal((await a.state()).groups[0].name, 'Renamed on b');
});

test('login errors', async () => {
  await env.device().signup('frank', 'secret1', 'F');
  let r = await env.device().post('/api/login', { id: '', password: 'x' });
  assert.equal(err(r).message, 'Enter your User ID.');
  r = await env.device().post('/api/login', { id: 'frank', password: '' });
  assert.equal(err(r).message, 'Enter your password.');
  r = await env.device().post('/api/login', { id: 'nobody-here', password: 'secret1' });
  assert.equal(r.status, 401);
  assert.equal(err(r).message, 'No account found with this User ID.');
  r = await env.device().post('/api/login', { id: 'frank', password: 'wrong-pass' });
  assert.equal(r.status, 401);
  assert.equal(err(r).message, 'Incorrect password. Try again.');
  assert.equal(err(r).field, 'pw');
});

test('Korean passwords work and compare the same however they are composed', async () => {
  const composed = '비밀번호123', decomposed = composed.normalize('NFD');
  const d = env.device();
  await d.signup('hangul', composed, '한글');
  assert.equal((await env.device().login('hangul', decomposed)).status, 200);
  assert.equal((await env.device().login('hangul', '비밀번호124')).status, 401);
});

test('log out ends only that device’s session', async () => {
  const a = env.device(), b = env.device();
  await a.signup('gina', 'secret1', 'G');
  await b.login('gina');
  const old = a.cookie;
  assert.equal((await a.post('/api/logout')).status, 200);
  assert.equal((await a.get('/api/state')).status, 401);
  a.cookie = old;                                                  // replaying the old cookie must not work
  assert.equal((await a.get('/api/state')).status, 401);
  assert.equal((await b.get('/api/state')).status, 200);
});

test('everything under /api/state needs a login', async () => {
  const r = await env.device().get('/api/state');
  assert.equal(r.status, 401);
  assert.equal(err(r).code, 'unauthorized');
  for (const [m, u] of [['POST', '/api/groups'], ['PUT', '/api/groups/x/availability'], ['POST', '/api/groups/x/expenses'], ['DELETE', '/api/groups/x']]) {
    const x = await env.device().req(m, u, {});
    assert.equal(x.status, 401, m + ' ' + u);
  }
});

test('a garbage or expired cookie is treated as logged out', async () => {
  const d = env.device();
  d.cookie = 'sm_sid=not-a-real-session';
  assert.equal((await d.get('/api/state')).status, 401);
  await d.signup('hank', 'secret1', 'H');
  env.inst.db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1000);
  assert.equal((await d.get('/api/state')).status, 401);
});

/* ---------- request safety ---------- */
test('writes without the custom header, or from another origin, are refused', async () => {
  const d = env.device();
  await d.signup('ivy', 'secret1', 'Ivy');
  let r = await d.req('POST', '/api/groups', { name: 'X' }, { 'x-requested-with': 'other' });
  assert.equal(r.status, 403);
  r = await d.req('POST', '/api/groups', { name: 'X' }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  r = await d.req('POST', '/api/groups', { name: 'X' }, { origin: env.base });
  assert.equal(r.status, 200);
  assert.equal((await d.state()).groups.length, 1);
});

test('security headers and static files', async () => {
  const d = env.device();
  const r = await d.get('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /SplitMate/);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/); assert.match(csp, /script-src 'self'/); assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal((await d.get('/js/calc.js')).status, 200);
  for (const p of ['/server/server.js', '/data/splitmate.db', '/package.json', '/../package.json', '/.env', '/tests/api.test.js']) {
    const x = await d.get(p);
    assert.equal(x.status, 404, p);
  }
});

/* ---------- groups ---------- */
async function twoPeople(prefix) {
  const a = env.device(), b = env.device();
  await a.signup(prefix + 'a', 'secret1', prefix.toUpperCase() + 'A');
  await b.signup(prefix + 'b', 'secret1', prefix.toUpperCase() + 'B');
  return [a, b];
}

test('create, rename and delete groups; names are checked', async () => {
  const [a] = await twoPeople('gr');
  let r = await a.post('/api/groups', { name: '' });
  assert.equal(err(r).message, 'Give the group a name.');
  r = await a.post('/api/groups', { name: 'x'.repeat(31) });
  assert.equal(err(r).message, 'Keep the name under 30 characters.');
  r = await a.post('/api/groups', { name: 'Trip', currency: 'EUR' });
  assert.equal(err(r).message, 'Choose a currency.');
  r = await a.post('/api/groups', { name: 'Trip' });
  assert.equal(r.status, 200);
  const gid = r.json.id;
  assert.equal(r.json.state.groups[0].currency, 'USD');
  assert.equal(r.json.state.groups[0].ownerUid, 'gra');
  assert.deepEqual(r.json.state.groups[0].members, [{ uid: 'gra', name: 'GRA' }]);
  r = await a.post('/api/groups', { name: 'trip' });
  assert.equal(err(r).message, 'You already have a group named “{name}”. Choose another name.');
  assert.deepEqual(err(r).vars, { name: 'trip' });
  r = await a.patch('/api/groups/' + gid, { name: 'Trip' });                // same name as itself is fine
  assert.equal(r.status, 200);
  r = await a.patch('/api/groups/' + gid, { name: 'Ski' });
  assert.equal(r.json.state.groups[0].name, 'Ski');
  r = await a.del('/api/groups/' + gid);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.state.groups, []);
});

test('a group is invisible to people who are not in it', async () => {
  const [a, b] = await twoPeople('vis');
  const gid = (await a.post('/api/groups', { name: 'Private' })).json.id;
  assert.deepEqual((await b.state()).groups, []);
  for (const [m, u, body] of [
    ['PATCH', '/api/groups/' + gid, { name: 'Hacked' }], ['DELETE', '/api/groups/' + gid],
    ['POST', '/api/groups/' + gid + '/members', { id: 'visb' }], ['PUT', '/api/groups/' + gid + '/availability', { dates: ['2030-01-01'], status: 'A' }],
    ['POST', '/api/groups/' + gid + '/expenses', {}], ['POST', '/api/groups/' + gid + '/payments', { from: 'visb', to: 'visa' }]
  ]) {
    const r = await b.req(m, u, body);
    assert.equal(r.status, 404, m + ' ' + u);
  }
  assert.equal((await a.state()).groups[0].name, 'Private');
});

test('only the owner deletes a group', async () => {
  const [a, b] = await twoPeople('del');
  const gid = (await a.post('/api/groups', { name: 'Mine' })).json.id;
  await a.post('/api/groups/' + gid + '/members', { id: 'delb' });
  const r = await b.del('/api/groups/' + gid);
  assert.equal(r.status, 403);
  assert.equal((await a.state()).groups.length, 1);
});

/* ---------- members ---------- */
test('add members by User ID with the exact messages', async () => {
  const [a, b] = await twoPeople('mem');
  const gid = (await a.post('/api/groups', { name: 'Crew' })).json.id;
  let r = await a.post('/api/groups/' + gid + '/members', { id: '' });
  assert.equal(err(r).message, 'Enter a User ID.');
  r = await a.post('/api/groups/' + gid + '/members', { id: 'ghost' });
  assert.equal(err(r).message, 'No registered user exists with this ID. The member was not added.');
  r = await a.post('/api/groups/' + gid + '/members', { id: 'MEMB' });      // case-insensitive
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.added, { uid: 'memb', id: 'memb', name: 'MEMB' });
  r = await a.post('/api/groups/' + gid + '/members', { id: 'memb' });
  assert.equal(err(r).message, 'This user is already in the group. The member was not added.');
  // the new member now sees the group and the people in it
  const s = await b.state();
  assert.equal(s.groups.length, 1);
  assert.deepEqual(s.groups[0].members.map((m) => m.uid), ['mema', 'memb']);
  assert.ok(s.users.mema && s.users.memb);
});

test('a group holds 12 members at most', async () => {
  const a = env.device();
  await a.signup('cap0', 'secret1', 'Cap0');
  const gid = (await a.post('/api/groups', { name: 'Big' })).json.id;
  for (let i = 1; i <= 11; i++) { await env.device().signup('cap' + i, 'secret1', 'Cap' + i); assert.equal((await a.post('/api/groups/' + gid + '/members', { id: 'cap' + i })).status, 200); }
  await env.device().signup('cap12', 'secret1', 'Cap12');
  const r = await a.post('/api/groups/' + gid + '/members', { id: 'cap12' });
  assert.equal(err(r).message, 'A group can have 12 members at most. The member was not added.');
});

test('state only contains people you share a group with', async () => {
  const [a, b] = await twoPeople('priv');
  await env.device().signup('privstranger', 'secret1', 'S');
  await a.post('/api/groups', { name: 'Solo' });
  const s = await a.state();
  assert.deepEqual(Object.keys(s.users).sort(), ['priva']);
  const t = await b.state();
  assert.deepEqual(Object.keys(t.users).sort(), ['privb']);
});

test('rename members: yourself, or anyone if you own the group', async () => {
  const [a, b] = await twoPeople('rn');
  const gid = (await a.post('/api/groups', { name: 'R' })).json.id;
  await a.post('/api/groups/' + gid + '/members', { id: 'rnb' });
  let r = await b.patch('/api/groups/' + gid + '/members/rnb', { name: 'Bee' });
  assert.equal(r.status, 200);
  r = await b.patch('/api/groups/' + gid + '/members/rna', { name: 'Boss' });
  assert.equal(r.status, 403);
  r = await a.patch('/api/groups/' + gid + '/members/rnb', { name: 'Bee2' });
  assert.equal(r.status, 200);
  r = await a.patch('/api/groups/' + gid + '/members/rna', { name: 'bee2' });
  assert.equal(err(r).message, 'Another member already uses this name.');
  r = await a.patch('/api/groups/' + gid + '/members/rna', { name: '' });
  assert.equal(err(r).message, 'Enter a name.');
  r = await a.patch('/api/groups/' + gid + '/members/rna', { name: 'n'.repeat(21) });
  assert.equal(err(r).message, 'Keep names under 20 characters.');
  r = await a.patch('/api/groups/' + gid + '/members/rna', { name: 'Ace' });
  assert.deepEqual(r.json.state.groups[0].members.map((m) => m.name), ['Ace', 'Bee2']);
});

test('only the owner removes members, never the owner, and not people who are in expenses', async () => {
  const [a, b] = await twoPeople('rm');
  const gid = (await a.post('/api/groups', { name: 'R' })).json.id;
  await a.post('/api/groups/' + gid + '/members', { id: 'rmb' });
  assert.equal((await b.del('/api/groups/' + gid + '/members/rmb')).status, 403);
  assert.equal((await a.del('/api/groups/' + gid + '/members/rma')).status, 403);
  const ex = await a.post('/api/groups/' + gid + '/expenses', { item: 'Pizza', amount: 3000, payer: 'rma', mode: 'equal', participants: ['rma', 'rmb'] });
  assert.equal(ex.status, 200);
  const r = await a.del('/api/groups/' + gid + '/members/rmb');
  assert.equal(r.status, 400);
  assert.equal(err(r).message, '{name} is part of {n} expense or payment. Delete those first, then remove this member.');
  assert.deepEqual(err(r).vars, { name: 'RMB', n: 1 });
  await a.del('/api/groups/' + gid + '/expenses/' + ex.json.id);
  await b.put('/api/groups/' + gid + '/availability', { dates: ['2030-05-05'], status: 'A' });
  const ok = await a.del('/api/groups/' + gid + '/members/rmb');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.state.groups[0].members.map((m) => m.uid), ['rma']);
  assert.deepEqual(ok.json.state.groups[0].availability, {}, 'their answers are removed too');
  assert.deepEqual((await b.state()).groups, [], 'a removed member no longer sees the group');
});

/* ---------- availability ---------- */
test('availability: each person writes only their own answers', async () => {
  const [a, b] = await twoPeople('av');
  const gid = (await a.post('/api/groups', { name: 'Cal' })).json.id;
  await a.post('/api/groups/' + gid + '/members', { id: 'avb' });
  let r = await a.put('/api/groups/' + gid + '/availability', { dates: ['2030-03-01', '2030-03-02'], status: 'A' });
  assert.equal(r.status, 200);
  r = await b.put('/api/groups/' + gid + '/availability', { dates: ['2030-03-02', '2030-03-03'], status: 'M', uid: 'ava' });   // a uid in the body is ignored
  const av = r.json.state.groups[0].availability;
  assert.deepEqual(av['2030-03-01'], { ava: 'A' });
  assert.deepEqual(av['2030-03-02'], { ava: 'A', avb: 'M' });
  assert.deepEqual(av['2030-03-03'], { avb: 'M' });
  r = await b.put('/api/groups/' + gid + '/availability', { dates: ['2030-03-02'], status: 'U' });      // change my answer
  assert.deepEqual(r.json.state.groups[0].availability['2030-03-02'], { ava: 'A', avb: 'U' });
  r = await b.put('/api/groups/' + gid + '/availability', { dates: ['2030-03-02', '2030-03-03'], status: 'X' });   // remove my answers
  const av2 = r.json.state.groups[0].availability;
  assert.deepEqual(av2['2030-03-02'], { ava: 'A' });
  assert.equal(av2['2030-03-03'], undefined, 'a date with no answers disappears');
});

test('availability: bad input is rejected', async () => {
  const a = env.device();
  await a.signup('avbad', 'secret1', 'A');
  const gid = (await a.post('/api/groups', { name: 'Cal' })).json.id;
  const put = (b) => a.put('/api/groups/' + gid + '/availability', b);
  assert.equal((await put({ dates: ['2030-03-01'], status: 'Z' })).status, 400);
  assert.equal((await put({ dates: [], status: 'A' })).status, 400);
  assert.equal((await put({ dates: 'x', status: 'A' })).status, 400);
  assert.equal((await put({ dates: ['2030-02-30'], status: 'A' })).status, 400);
  assert.equal((await put({ dates: ['03/01/2030'], status: 'A' })).status, 400);
  assert.equal((await put({ dates: [20300301], status: 'A' })).status, 400);
  assert.equal((await put({ dates: Array.from({ length: 401 }, (_, i) => '2030-01-01'), status: 'A' })).status, 400);
  assert.deepEqual((await a.state()).groups[0].availability, {});
});

/* ---------- expenses ---------- */
async function trio(prefix, currency) {
  const a = env.device(), b = env.device(), c = env.device();
  await a.signup(prefix + 'a', 'secret1', 'Ann'); await b.signup(prefix + 'b', 'secret1', 'Ben'); await c.signup(prefix + 'c', 'secret1', 'Cat');
  const gid = (await a.post('/api/groups', { name: 'Trip', currency })).json.id;
  await a.post('/api/groups/' + gid + '/members', { id: prefix + 'b' });
  await a.post('/api/groups/' + gid + '/members', { id: prefix + 'c' });
  return { a, b, c, gid, ids: [prefix + 'a', prefix + 'b', prefix + 'c'] };
}

test('equal split gives the leftover cents to the first people in member order', async () => {
  const { a, gid, ids } = await trio('eq', 'USD');
  const r = await a.post('/api/groups/' + gid + '/expenses', { item: 'Gas', amount: 10000, payer: ids[1], mode: 'equal', participants: [ids[2], ids[0], ids[1]] });
  assert.equal(r.status, 200);
  const e = r.json.state.groups[0].expenses[0];
  assert.deepEqual(e.shares, { [ids[0]]: 3334, [ids[1]]: 3333, [ids[2]]: 3333 });
  assert.equal(e.amountCents, 10000); assert.equal(e.payerUid, ids[1]); assert.equal(e.mode, 'equal'); assert.equal(e.createdBy, ids[0]);
  assert.equal(Object.values(e.shares).reduce((s, x) => s + x, 0), 10000);
});

test('equal split among some of the members', async () => {
  const { b, gid, ids } = await trio('eq2', 'USD');
  const r = await b.post('/api/groups/' + gid + '/expenses', { item: 'Taxi', amount: 1001, payer: ids[0], mode: 'equal', participants: [ids[0], ids[2]] });
  assert.deepEqual(r.json.state.groups[0].expenses[0].shares, { [ids[0]]: 501, [ids[2]]: 500 });
});

test('different amounts: typed amounts stay, the rest is shared equally', async () => {
  const { a, gid, ids } = await trio('cu', 'USD');
  const r = await a.post('/api/groups/' + gid + '/expenses', { item: 'Dinner', amount: 12000, payer: ids[0], mode: 'custom', participants: ids, manual: { [ids[0]]: 5000 } });
  assert.equal(r.status, 200);
  const e = r.json.state.groups[0].expenses[0];
  assert.deepEqual(e.shares, { [ids[0]]: 5000, [ids[1]]: 3500, [ids[2]]: 3500 });
  assert.deepEqual(e.manual, [ids[0]]);
  const full = await a.post('/api/groups/' + gid + '/expenses', { item: 'All typed', amount: 9000, payer: ids[0], mode: 'custom', participants: ids, manual: { [ids[0]]: 1000, [ids[1]]: 3000, [ids[2]]: 5000 } });
  assert.equal(full.status, 200);
});

test('different amounts: every error has its own message', async () => {
  const { a, gid, ids } = await trio('ce', 'USD');
  const post = (b) => a.post('/api/groups/' + gid + '/expenses', Object.assign({ item: 'X', payer: ids[0], mode: 'custom', participants: ids }, b));
  let r = await post({ amount: 10000, manual: { [ids[0]]: 8000, [ids[1]]: 4000 } });
  assert.equal(err(r).message, 'The amounts add up to {assigned}, which is {over} over the total of {total}.');
  assert.deepEqual(err(r).vars, { assigned: '$120.00', over: '$20.00', total: '$100.00' });
  r = await post({ amount: 10000, manual: { [ids[0]]: 2000, [ids[1]]: 2000, [ids[2]]: 2000 } });
  assert.equal(err(r).message, 'Everyone has an amount, so they must add up to {total}. Short by {short}.');
  assert.deepEqual(err(r).vars, { total: '$100.00', short: '$40.00' });
  r = await post({ amount: 10000, manual: { [ids[0]]: 6000, [ids[1]]: 4000 } });
  assert.equal(err(r).message, 'Nothing is left for {names}. Lower the typed amounts, or enter an amount for them.');
  assert.deepEqual(err(r).vars, { names: 'Cat' });
  r = await post({ amount: 10000, manual: { [ids[0]]: 0 } });
  assert.equal(err(r).message, 'Fix the highlighted amounts.');
  r = await post({ amount: 10000, manual: { nobody: 100 } });
  assert.equal(err(r).message, 'Fix the highlighted amounts.');
  assert.equal((await a.state()).groups[0].expenses.length, 0, 'nothing was saved');
});

test('expense input checks', async () => {
  const { a, gid, ids } = await trio('ei', 'USD');
  const ok = { item: 'Food', amount: 1500, payer: ids[0], mode: 'equal', participants: ids };
  const post = (b) => a.post('/api/groups/' + gid + '/expenses', Object.assign({}, ok, b));
  const msg = async (b) => err(await post(b)).message;
  assert.equal(await msg({ item: '  ' }), 'Name the expense, like Groceries.');
  assert.equal(await msg({ item: 'x'.repeat(41) }), 'Keep the name under 40 characters.');
  for (const amount of [0, -5, 12.5, '15', null, 1e12, NaN]) assert.equal(await msg({ amount }), 'Enter a total above zero, like 12.50.', String(amount));
  assert.equal(await msg({ payer: 'stranger' }), 'Choose who paid.');
  assert.equal(await msg({ mode: 'weird' }), 'Choose how to split this expense.');
  assert.equal(await msg({ participants: [] }), 'Pick at least one person to share this expense.');
  assert.equal(await msg({ participants: ['stranger'] }), 'Pick at least one person to share this expense.');
  assert.equal(await msg({ participants: [ids[0], 'stranger'] }), 'Pick who shares this expense.');
  assert.equal((await post({})).status, 200);
  assert.equal((await post({ item: 'x'.repeat(40) })).status, 200);
});

test('Korean won: whole numbers only, formatted without decimals', async () => {
  const { a, gid, ids } = await trio('kr', 'KRW');
  const post = (b) => a.post('/api/groups/' + gid + '/expenses', Object.assign({ item: '점심', payer: ids[0], mode: 'equal', participants: ids }, b));
  let r = await post({ amount: 12.5 });
  assert.equal(err(r).message, 'Enter a total above zero, like 12,000.');
  r = await post({ amount: 10000 });
  assert.equal(r.status, 200);
  const g = r.json.state.groups[0];
  assert.equal(g.currency, 'KRW');
  assert.deepEqual(g.expenses[0].shares, { [ids[0]]: 3334, [ids[1]]: 3333, [ids[2]]: 3333 });
  r = await post({ item: 'x', amount: 10000, mode: 'custom', manual: { [ids[0]]: 9000, [ids[1]]: 2000 } });
  assert.deepEqual(err(r).vars, { assigned: '₩11,000', over: '₩1,000', total: '₩10,000' });
});

test('any member can edit or delete an expense; edits recompute the shares', async () => {
  const { a, b, gid, ids } = await trio('ed', 'USD');
  const id = (await a.post('/api/groups/' + gid + '/expenses', { item: 'Old', amount: 3000, payer: ids[0], mode: 'equal', participants: ids })).json.id;
  let r = await b.put('/api/groups/' + gid + '/expenses/' + id, { item: 'New', amount: 4500, payer: ids[1], mode: 'equal', participants: [ids[0], ids[1]] });
  assert.equal(r.status, 200);
  let e = r.json.state.groups[0].expenses[0];
  assert.equal(e.id, id); assert.equal(e.item, 'New'); assert.deepEqual(e.shares, { [ids[0]]: 2250, [ids[1]]: 2250 });
  assert.ok(e.updatedAt); assert.equal(e.createdBy, ids[0], 'the original author is kept');
  r = await b.put('/api/groups/' + gid + '/expenses/' + id, { item: '', amount: 1, payer: ids[0], mode: 'equal', participants: ids });
  assert.equal(r.status, 400);
  assert.equal((await a.state()).groups[0].expenses[0].item, 'New');
  assert.equal((await b.put('/api/groups/' + gid + '/expenses/nope', { item: 'x', amount: 1, payer: ids[0], mode: 'equal', participants: ids })).status, 404);
  r = await b.del('/api/groups/' + gid + '/expenses/' + id);
  assert.deepEqual(r.json.state.groups[0].expenses, []);
  assert.equal((await b.del('/api/groups/' + gid + '/expenses/' + id)).status, 404);
});

test('an expense from another group cannot be reached through this group', async () => {
  const { a, gid, ids } = await trio('xg', 'USD');
  const other = (await a.post('/api/groups', { name: 'Other' })).json.id;
  const id = (await a.post('/api/groups/' + gid + '/expenses', { item: 'E', amount: 900, payer: ids[0], mode: 'equal', participants: ids })).json.id;
  assert.equal((await a.del('/api/groups/' + other + '/expenses/' + id)).status, 404);
  assert.equal((await a.state()).groups.find((g) => g.id === gid).expenses.length, 1);
});

/* ---------- settlement ---------- */
test('settlement: record a payment, the amount comes from the server, and undo works', async () => {
  const { a, b, c, gid, ids } = await trio('st', 'USD');
  await a.post('/api/groups/' + gid + '/expenses', { item: 'Hotel', amount: 9000, payer: ids[0], mode: 'equal', participants: ids });
  const S = require('../public/js/calc.js');
  let g = (await a.state()).groups[0];
  let s = S.settlement(g);
  assert.deepEqual(s.transfers.map((t) => [t.from, t.to, t.amount]).sort(), [[ids[1], ids[0], 3000], [ids[2], ids[0], 3000]].sort());
  assert.equal(s.unsettled, 6000);

  assert.equal((await c.post('/api/groups/' + gid + '/payments', { from: ids[1], to: ids[0] })).status, 403, 'a third person cannot tick it');
  let r = await b.post('/api/groups/' + gid + '/payments', { from: ids[1], to: ids[0], amount: 1 });   // an amount from the page is ignored
  assert.equal(r.status, 200);
  assert.equal(r.json.amount, 3000);
  g = r.json.state.groups[0];
  assert.equal(g.payments.length, 1);
  assert.deepEqual([g.payments[0].fromUid, g.payments[0].toUid, g.payments[0].amountCents, g.payments[0].createdBy], [ids[1], ids[0], 3000, ids[1]]);
  s = S.settlement(g);
  assert.equal(s.unsettled, 3000); assert.equal(s.settled, 3000);

  r = await b.post('/api/groups/' + gid + '/payments', { from: ids[1], to: ids[0] });                // already settled
  assert.equal(r.status, 409);
  assert.equal(err(r).message, 'This amount was already settled.');
  assert.equal((await a.state()).groups[0].payments.length, 1, 'no double payment');

  const pid = g.payments[0].id;
  assert.equal((await c.del('/api/groups/' + gid + '/payments/' + pid)).status, 403);
  r = await a.del('/api/groups/' + gid + '/payments/' + pid);                                       // the receiver may undo
  assert.equal(r.status, 200);
  assert.equal(S.settlement(r.json.state.groups[0]).unsettled, 6000);
  assert.equal((await a.del('/api/groups/' + gid + '/payments/' + pid)).status, 404);
});

test('settlement: the net of two people owing each other is one transfer', async () => {
  const { a, b, gid, ids } = await trio('nt', 'KRW');
  await a.post('/api/groups/' + gid + '/expenses', { item: 'A pays', amount: 20000, payer: ids[0], mode: 'equal', participants: [ids[0], ids[1]] });
  await b.post('/api/groups/' + gid + '/expenses', { item: 'B pays', amount: 6000, payer: ids[1], mode: 'equal', participants: [ids[0], ids[1]] });
  const S = require('../public/js/calc.js');
  const s = S.settlement((await a.state()).groups[0]);
  assert.deepEqual(s.transfers, [{ from: ids[1], to: ids[0], amount: 7000 }]);
});

test('deleting an expense does not delete payments already marked', async () => {
  const { a, b, gid, ids } = await trio('dp', 'USD');
  const id = (await a.post('/api/groups/' + gid + '/expenses', { item: 'H', amount: 6000, payer: ids[0], mode: 'equal', participants: ids })).json.id;
  await b.post('/api/groups/' + gid + '/payments', { from: ids[1], to: ids[0] });
  await a.del('/api/groups/' + gid + '/expenses/' + id);
  assert.equal((await a.state()).groups[0].payments.length, 1);
});

/* ---------- state ---------- */
test('state supports conditional requests', async () => {
  const d = env.device();
  await d.signup('etag1', 'secret1', 'E');
  const r1 = await d.get('/api/state');
  const etag = r1.headers.get('etag');
  assert.ok(etag);
  /* node's fetch adds "Cache-Control: no-cache" to conditional requests; browsers do not, so ask with plain http */
  const ask = (tag) => new Promise((resolve, reject) => {
    require('http').get(env.base + '/api/state', { headers: { cookie: d.cookie, 'if-none-match': tag } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
  });
  assert.equal(await ask(etag), 304);
  await d.post('/api/groups', { name: 'New' });
  assert.equal(await ask(etag), 200);
});

test('bad JSON and oversized bodies are handled', async () => {
  const d = env.device();
  const res = await fetch(env.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'splitmate' }, body: '{nope' });
  assert.equal(res.status, 400);
  const big = await d.post('/api/login', { id: 'x', password: 'y'.repeat(100000) });
  assert.equal(big.status, 413);
  const arr = await d.post('/api/login', [1, 2]);
  assert.equal(arr.status, 400);
});

test('unknown API addresses return JSON 404', async () => {
  const r = await env.device().get('/api/nope');
  assert.equal(r.status, 404);
  assert.equal(err(r).code, 'not_found');
});

/* ---------- limits and persistence (own servers) ---------- */
test('too many wrong passwords are slowed down, and a right password does not reset another person’s count', async () => {
  const e2 = await boot({ loginLimit: 5 });
  try {
    await e2.device().signup('victim', 'secret1', 'V');
    const d = e2.device();
    for (let i = 0; i < 5; i++) assert.equal((await d.login('victim', 'bad-guess' + i)).status, 401);
    const r = await d.login('victim', 'secret1');
    assert.equal(r.status, 429, 'even the right password waits');
    assert.equal(err(r).message, 'Too many attempts. Please wait a few minutes and try again.');
    assert.ok(r.headers.get('retry-after'));
  } finally { await e2.stop(); }
});

test('sign ups are limited per address', async () => {
  const e2 = await boot({ signupLimit: 3 });
  try {
    for (let i = 0; i < 3; i++) await e2.device().signup('limit' + i, 'secret1', 'L');
    const r = await e2.device().post('/api/signup', { id: 'limit3', password: 'secret1' });
    assert.equal(r.status, 429);
  } finally { await e2.stop(); }
});

test('accounts, groups and sessions survive a server restart', async () => {
  const dir = tmpDir();
  let e1 = await boot({ dataDir: dir });
  const phone = e1.device();
  await phone.signup('keeper', 'secret1', 'Keeper');
  const gid = (await phone.post('/api/groups', { name: 'Forever', currency: 'KRW' })).json.id;
  await phone.post('/api/groups/' + gid + '/expenses', { item: '저녁', amount: 45000, payer: 'keeper', mode: 'equal', participants: ['keeper'] });
  const cookie = phone.cookie;
  await e1.stop();

  const e2 = await boot({ dataDir: dir });
  try {
    const same = e2.device(); same.cookie = cookie;                           // still logged in on the same device
    let s = await same.state();
    assert.equal(s.groups[0].name, 'Forever');
    assert.equal(s.groups[0].expenses[0].item, '저녁');
    assert.equal(s.groups[0].expenses[0].amountCents, 45000);
    const other = e2.device();                                                // and a new device can log in
    assert.equal((await other.login('keeper', 'secret1')).status, 200);
    s = await other.state();
    assert.equal(s.groups[0].currency, 'KRW');
  } finally { await e2.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('secure cookies are used behind https', async () => {
  const e2 = await boot({ trustProxy: true });
  try {
    const d = e2.device();
    const r = await d.req('POST', '/api/signup', { id: 'secure1', password: 'secret1' }, { 'x-forwarded-proto': 'https' });
    assert.match(r.headers.getSetCookie()[0], /; Secure/);
    assert.ok(r.headers.get('strict-transport-security'));
    const plain = await e2.device().req('POST', '/api/signup', { id: 'secure2', password: 'secret1' });
    assert.ok(!/; Secure/.test(plain.headers.getSetCookie()[0]), 'plain http (local use) still works');
  } finally { await e2.stop(); }
});
