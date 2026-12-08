/* For whoever runs the server: set a new password for one account.
   Usage: npm run reset-password -- <User ID> <new password>
   Uses the same DATA_DIR as the server. All of that account's logins end, so every device has to log in again. */
'use strict';
const path = require('path');
const { open, prepare } = require('./db');
const auth = require('./auth');
const R = require('../public/js/rules.js');

async function main() {
  const [id, pw] = process.argv.slice(2);
  if (!id || !pw) { console.error('Usage: npm run reset-password -- <User ID> <new password>'); process.exit(1); }
  const e = R.validatePassword(pw);
  if (e) { console.error(e); process.exit(1); }
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  const db = open(dir), q = prepare(db);
  const uid = R.normId(id);
  if (!q.userByUid.get(uid)) { console.error('No account with the User ID "' + id + '" in ' + dir); db.close(); process.exit(1); }
  db.prepare('UPDATE users SET pw = ? WHERE uid = ?').run(await auth.hashPassword(pw), uid);
  const n = db.prepare('DELETE FROM sessions WHERE uid = ?').run(uid).changes;
  db.close();
  console.log('Password changed for "' + id + '". ' + n + ' login(s) ended.');
}
main().catch((err) => { console.error(err.message); process.exit(1); });
