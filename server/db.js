/* SQLite storage: schema, and the one function that turns rows into the state the browser draws. */
'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA = `
CREATE TABLE users (
  uid        TEXT PRIMARY KEY,           -- User ID in lower case (the unique key, so IDs are not case sensitive)
  id         TEXT NOT NULL,              -- User ID as the person typed it
  name       TEXT NOT NULL,              -- display name
  pw         TEXT NOT NULL,              -- scrypt$N$r$p$salt$hash
  created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  sid_hash   TEXT PRIMARY KEY,           -- sha256 of the cookie value; the cookie itself is never stored
  uid        TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_uid ON sessions(uid);
CREATE TABLE groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  owner_uid  TEXT NOT NULL REFERENCES users(uid),
  currency   TEXT NOT NULL CHECK (currency IN ('USD','KRW')),
  created_at INTEGER NOT NULL
);
CREATE TABLE members (
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  uid        TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  name       TEXT NOT NULL,              -- name shown inside this group (can be renamed)
  joined_at  INTEGER NOT NULL,
  PRIMARY KEY (group_id, uid)
);
CREATE TABLE availability (
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,              -- YYYY-MM-DD
  uid        TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  status     TEXT NOT NULL CHECK (status IN ('A','M','U')),
  PRIMARY KEY (group_id, date, uid)
);
CREATE TABLE expenses (
  id         TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  item       TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),   -- cents for USD, won for KRW
  payer_uid  TEXT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('equal','custom')),
  shares     TEXT NOT NULL,              -- JSON { uid: amount }
  manual     TEXT,                       -- JSON [uid] of the people whose amount was typed (custom mode)
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  created_by TEXT NOT NULL
);
CREATE INDEX expenses_group ON expenses(group_id);
CREATE TABLE payments (
  id         TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  from_uid   TEXT NOT NULL,
  to_uid     TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX payments_group ON payments(group_id);
`;

function open(dataDir) {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'splitmate.db');
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  const version = db.pragma('user_version', { simple: true });
  if (version === 0) {
    db.exec(SCHEMA);
    db.pragma('user_version = 1');
  }
  return db;
}

function prepare(db) {
  return {
    userByUid: db.prepare('SELECT uid, id, name, pw, created_at FROM users WHERE uid = ?'),
    insertUser: db.prepare('INSERT INTO users (uid, id, name, pw, created_at) VALUES (?, ?, ?, ?, ?)'),
    countUsers: db.prepare('SELECT COUNT(*) AS n FROM users'),
    countGroups: db.prepare('SELECT COUNT(*) AS n FROM groups'),

    insertSession: db.prepare('INSERT INTO sessions (sid_hash, uid, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    sessionUser: db.prepare(`SELECT u.uid, u.id, u.name FROM sessions s JOIN users u ON u.uid = s.uid
                             WHERE s.sid_hash = ? AND s.expires_at > ?`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE sid_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

    groupsOf: db.prepare(`SELECT g.id, g.name, g.owner_uid, g.currency, g.created_at FROM groups g
                          JOIN members m ON m.group_id = g.id WHERE m.uid = ? ORDER BY g.created_at, g.rowid`),
    groupById: db.prepare('SELECT id, name, owner_uid, currency, created_at FROM groups WHERE id = ?'),
    insertGroup: db.prepare('INSERT INTO groups (id, name, owner_uid, currency, created_at) VALUES (?, ?, ?, ?, ?)'),
    renameGroup: db.prepare('UPDATE groups SET name = ? WHERE id = ?'),
    deleteGroup: db.prepare('DELETE FROM groups WHERE id = ?'),

    membersOf: db.prepare(`SELECT m.uid, m.name, u.id AS user_id, u.name AS user_name FROM members m
                           JOIN users u ON u.uid = m.uid WHERE m.group_id = ? ORDER BY m.joined_at, m.rowid`),
    memberOf: db.prepare('SELECT uid, name FROM members WHERE group_id = ? AND uid = ?'),
    insertMember: db.prepare('INSERT INTO members (group_id, uid, name, joined_at) VALUES (?, ?, ?, ?)'),
    renameMember: db.prepare('UPDATE members SET name = ? WHERE group_id = ? AND uid = ?'),
    deleteMember: db.prepare('DELETE FROM members WHERE group_id = ? AND uid = ?'),
    deleteMemberAvailability: db.prepare('DELETE FROM availability WHERE group_id = ? AND uid = ?'),

    availOf: db.prepare('SELECT date, uid, status FROM availability WHERE group_id = ?'),
    setAvail: db.prepare(`INSERT INTO availability (group_id, date, uid, status) VALUES (?, ?, ?, ?)
                          ON CONFLICT (group_id, date, uid) DO UPDATE SET status = excluded.status`),
    clearAvail: db.prepare('DELETE FROM availability WHERE group_id = ? AND date = ? AND uid = ?'),

    expensesOf: db.prepare('SELECT * FROM expenses WHERE group_id = ? ORDER BY created_at DESC, rowid DESC'),
    expenseById: db.prepare('SELECT * FROM expenses WHERE id = ? AND group_id = ?'),
    insertExpense: db.prepare(`INSERT INTO expenses (id, group_id, item, amount, payer_uid, mode, shares, manual, created_at, created_by)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    updateExpense: db.prepare(`UPDATE expenses SET item = ?, amount = ?, payer_uid = ?, mode = ?, shares = ?, manual = ?, updated_at = ?
                               WHERE id = ? AND group_id = ?`),
    deleteExpense: db.prepare('DELETE FROM expenses WHERE id = ? AND group_id = ?'),

    paymentsOf: db.prepare('SELECT * FROM payments WHERE group_id = ? ORDER BY created_at, rowid'),
    paymentById: db.prepare('SELECT * FROM payments WHERE id = ? AND group_id = ?'),
    insertPayment: db.prepare('INSERT INTO payments (id, group_id, from_uid, to_uid, amount, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    deletePayment: db.prepare('DELETE FROM payments WHERE id = ? AND group_id = ?')
  };
}

/* One group in the shape the browser (and js/calc.js) works with. Fills `users` with the people it meets. */
function buildGroup(q, g, users) {
  const members = q.membersOf.all(g.id).map((r) => {
    users[r.uid] = { uid: r.uid, id: r.user_id, name: r.user_name };
    return { uid: r.uid, name: r.name };
  });
  const availability = {};
  q.availOf.all(g.id).forEach((r) => { (availability[r.date] = availability[r.date] || {})[r.uid] = r.status; });
  const expenses = q.expensesOf.all(g.id).map((e) => {
    const x = {
      id: e.id, item: e.item, amountCents: e.amount, payerUid: e.payer_uid, mode: e.mode,
      shares: JSON.parse(e.shares), createdAt: e.created_at, createdBy: e.created_by
    };
    if (e.manual) x.manual = JSON.parse(e.manual);
    if (e.updated_at) x.updatedAt = e.updated_at;
    return x;
  });
  const payments = q.paymentsOf.all(g.id).map((p) => ({
    id: p.id, fromUid: p.from_uid, toUid: p.to_uid, amountCents: p.amount, createdAt: p.created_at, createdBy: p.created_by
  }));
  return { id: g.id, name: g.name, ownerUid: g.owner_uid, currency: g.currency, members, availability, expenses, payments, createdAt: g.created_at };
}

/* Everything this person may see: themselves, their groups, and the people in those groups. */
function stateFor(q, uid) {
  const me = q.userByUid.get(uid);
  const users = {};
  users[me.uid] = { uid: me.uid, id: me.id, name: me.name };
  const groups = q.groupsOf.all(uid).map((g) => buildGroup(q, g, users));
  return { me: { uid: me.uid, id: me.id, name: me.name }, users, groups };
}

module.exports = { open, prepare, buildGroup, stateFor };
