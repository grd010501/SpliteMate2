/* Passwords (scrypt), login sessions (random cookie, only its hash is stored) and a small rate limiter. */
'use strict';
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const N = 16384, R = 8, P = 1, KEYLEN = 64;
const COOKIE = 'sm_sid';

/* "scrypt$N$r$p$salt$hash". NFKC keeps the same Korean password working whichever way a device composes it. */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}
async function verifyPassword(pw, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[4], 'base64'), want = Buffer.from(parts[5], 'base64');
  const key = await scrypt(pw.normalize('NFKC'), salt, want.length, { N: +parts[1], r: +parts[2], p: +parts[3] });
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

/* ---------- sessions ---------- */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(q, uid, days) {
  const sid = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q.insertSession.run(sha(sid), uid, now, now + days * 86400000);
  return sid;
}
function cookieValue(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function sessionUser(q, req) {
  const sid = cookieValue(req, COOKIE);
  return sid ? q.sessionUser.get(sha(sid), Date.now()) || null : null;
}
function endSession(q, req) {
  const sid = cookieValue(req, COOKIE);
  if (sid) q.deleteSession.run(sha(sid));
}
function setCookie(req, res, sid, days, forceSecure) {
  const secure = forceSecure || req.secure;
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${secure ? '; Secure' : ''}`);
}
function clearCookie(req, res, forceSecure) {
  const secure = forceSecure || req.secure;
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

/* ---------- rate limiting (memory only, per process) ---------- */
function limiter({ windowMs, max }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60000));
  timer.unref();
  return {
    /* count one more attempt; returns true when the caller is over the limit */
    hit(key) {
      const now = Date.now();
      let v = hits.get(key);
      if (!v || v.reset <= now) { v = { n: 0, reset: now + windowMs }; hits.set(key, v); }
      v.n++;
      return v.n > max;
    },
    blocked(key) {
      const v = hits.get(key);
      return !!v && v.reset > Date.now() && v.n >= max;
    },
    clear(key) { hits.delete(key); }
  };
}

module.exports = { hashPassword, verifyPassword, createSession, sessionUser, endSession, setCookie, clearCookie, limiter, COOKIE };
