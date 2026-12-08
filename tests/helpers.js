'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');
const { once } = require('events');
const { createApp } = require('../server/server.js');

/* start the real app on a free port; `dataDir` defaults to memory */
async function boot(opts) {
  const inst = createApp(Object.assign({ dataDir: ':memory:', signupLimit: 10000, lookupLimit: 10000 }, opts || {}));
  const srv = inst.app.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const base = 'http://127.0.0.1:' + srv.address().port;
  return {
    inst, base,
    device: () => new Device(base),
    async stop() { await new Promise((r) => srv.close(r)); inst.close(); }
  };
}

/* one browser on one device: it keeps its own cookie, like a real browser profile */
class Device {
  constructor(base) { this.base = base; this.cookie = ''; this.lastSetCookie = []; }
  async req(method, url, body, headers) {
    const h = Object.assign({}, headers || {});
    if (this.cookie) h.cookie = this.cookie;
    let payload;
    if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
    if (method !== 'GET' && !('x-requested-with' in h)) h['x-requested-with'] = 'splitmate';
    const res = await fetch(this.base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (sc.length) {
      this.lastSetCookie = sc;
      const first = sc[0].split(';')[0];
      this.cookie = first.endsWith('=') ? '' : first;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* not json */ }
    return { status: res.status, headers: res.headers, json, text };
  }
  get(url) { return this.req('GET', url); }
  post(url, body) { return this.req('POST', url, body === undefined ? {} : body); }
  put(url, body) { return this.req('PUT', url, body); }
  patch(url, body) { return this.req('PATCH', url, body); }
  del(url) { return this.req('DELETE', url); }
  async signup(id, pw, name) {
    const r = await this.post('/api/signup', { id, password: pw || 'secret1', name });
    if (r.status !== 200) throw new Error('signup failed ' + r.status + ' ' + r.text);
    return r.json.state;
  }
  async login(id, pw) { return this.post('/api/login', { id, password: pw || 'secret1' }); }
  async state() { const r = await this.get('/api/state'); return r.json && r.json.state; }
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'splitmate-test-')); }

module.exports = { boot, Device, tmpDir };
