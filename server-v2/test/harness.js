// Runs the Worker code on Node 22 with a D1-compatible wrapper over node:sqlite.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle } from '../src/app.js';
import { hmac } from '../src/util.js';

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { this.args = a.map(v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v); return this; }
  _run() { const r = this.db.prepare(this.sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; }
  async first() { await null; return this.db.prepare(this.sql).get(...this.args) ?? null; }
  async all() { await null; return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async run() { await null; return this._run(); }
}
export function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    raw: db,
    prepare: sql => new Stmt(db, sql),
    // D1 batch = one transaction: all statements apply, or none
    async batch(list) { await null; db.exec('BEGIN'); try { const out = list.map(s => s._run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  };
}
export function makeEnv(extra = {}) {
  return { DB: makeD1(), DEV: '1', TOKEN_SECRET: 'test-token-secret', PHONE_PEPPER: 'test-pepper', OTP_SECRET: 'test-otp', ZAINCASH_SECRET: 'zc-secret', ASIAPAY_SECRET: 'ap-secret', ...extra };
}
export function client(env) {
  let n = 0;
  const call = async (method, path, body, token, headers = {}) => {
    const h = { 'content-type': 'application/json', 'cf-connecting-ip': headers.ip || '10.0.0.' + (++n % 200), ...headers };
    if (token) h.authorization = 'Bearer ' + token;
    const res = await handle(new Request('https://api.test' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  const signUp = async (phone, name) => {
    const a = await call('POST', '/auth/otp', { phone });
    const b = await call('POST', '/auth/verify', { phone, code: a.body.dev_code, name });
    return { token: b.body.token, id: b.body.user.id, phone };
  };
  const admin = async (phone) => { const u = await signUp(phone, 'Admin'); env.DB.raw.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u.id); return u; };
  const pay = async (subId, provider, amount, txn, status = 'paid') => {
    const body = { subscription_id: subId, amount, transaction_id: txn, status };
    const sig = await hmac(provider === 'zaincash' ? env.ZAINCASH_SECRET : env.ASIAPAY_SECRET, JSON.stringify(body));
    return call('POST', '/webhooks/' + provider, body, null, { 'x-signature': sig });
  };
  return { call, signUp, admin, pay };
}
let phoneN = 1000000;
export const newPhone = () => '0770' + String(++phoneN).padStart(7, '0');
// a verified merchant with one venue and one live offer, ready to redeem
export async function setupMerchant(api, { kind = 'bogo', percent, max_discount = 30000, lat = 33.2790, lng = 44.3870, plans } = {}) {
  const owner = await api.signUp(newPhone(), 'Owner'), adm = await api.admin(newPhone());
  const m = await api.call('POST', '/merchants', { name: 'Shawaya Dijla', type: 'restaurant', phone: owner.phone }, owner.token);
  await api.call('POST', '/admin/merchants/' + m.body.merchant.id + '/verify', { status: 'verified' }, adm.token);
  const v = await api.call('POST', '/merchants/' + m.body.merchant.id + '/venues', { name: 'شواية دجلة', category: 'food', area: 'الجادرية', lat, lng }, owner.token);
  const o = await api.call('POST', '/merchants/' + m.body.merchant.id + '/offers', { venue_id: v.body.venue.id, title: 'مشويات 1+1', kind, percent, max_discount, plans, valid_from: 0, valid_to: Date.now() + 365 * 864e5 }, owner.token);
  await api.call('POST', '/merchants/' + m.body.merchant.id + '/offers/' + o.body.offer.id + '/status', { status: 'live' }, owner.token);
  const cashier = await api.signUp(newPhone(), 'Cashier');
  await api.call('POST', '/merchants/' + m.body.merchant.id + '/staff', { phone: cashier.phone }, owner.token);
  return { owner, adm, cashier, merchantId: m.body.merchant.id, venueId: v.body.venue.id, offerId: o.body.offer.id };
}
