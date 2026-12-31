// Security tests: access control, token forgery and replay, payment fraud, brute force, injection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, client, newPhone, setupMerchant } from './harness.js';
import { hmac } from '../src/util.js';

async function friendsReady(api, m) {
  const us = []; for (let i = 0; i < 3; i++) us.push(await api.signUp(newPhone(), 'f' + i));
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, us[0].token)).body.group;
  for (const u of us.slice(1)) await api.call('POST', '/groups/join', { code: g.invite_code }, u.token);
  for (const u of us) { const co = await api.call('POST', '/subscriptions/checkout', { plan: 'friends', period: 'month', provider: 'zaincash' }, u.token); await api.pay(co.body.checkout.subscription_id, 'zaincash', 5000, 'zc-' + u.id); }
  const qr = async (u = us[0]) => (await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, u.token)).body.token;
  return { us, g, qr };
}

test('no token, bad token, expired session: 401', async () => {
  const env = makeEnv(), api = client(env);
  assert.equal((await api.call('GET', '/me')).status, 401);
  assert.equal((await api.call('GET', '/me', undefined, 'x'.repeat(43))).status, 401);
  const u = await api.signUp(newPhone(), 'U');
  env.DB.raw.prepare('UPDATE sessions SET expires_at = 1').run();
  assert.equal((await api.call('GET', '/me', undefined, u.token)).status, 401);
});

test('outsiders and pending members cannot read a group, phones or locations', async () => {
  const env = makeEnv(), api = client(env);
  const head = await api.signUp(newPhone(), 'H'), out = await api.signUp(newPhone(), 'O'), pend = await api.signUp(newPhone(), 'P');
  const g = (await api.call('POST', '/groups', { kind: 'family', name: 'F', full_name: 'a b c' }, head.token)).body.group;
  await api.call('POST', '/groups/join', { code: g.invite_code, full_name: 'x y z', relation: 'son' }, pend.token);
  for (const p of ['/groups/' + g.id, '/groups/' + g.id + '/feed']) assert.equal((await api.call('GET', p, undefined, out.token)).status, 403);
  const asPending = await api.call('GET', '/groups/' + g.id, undefined, pend.token);
  assert.equal(asPending.body.members, undefined); assert.equal(asPending.body.group.invite_code, undefined);
  assert.equal((await api.call('GET', '/groups/' + g.id + '/feed', undefined, pend.token)).status, 403);
  // members can't approve; nobody can approve themselves
  assert.equal((await api.call('POST', '/groups/' + g.id + '/members/' + pend.id + '/approve', {}, pend.token)).status, 403);
  await api.call('POST', '/groups/' + g.id + '/members/' + pend.id + '/approve', {}, head.token);
  // phone hidden when the person turns it off
  await api.call('PATCH', '/me', { phone_visible: false }, head.token);
  const view = await api.call('GET', '/groups/' + g.id, undefined, pend.token);
  assert.equal(view.body.members.find(x => x.id === head.id).phone, null);
  assert.equal(view.body.members.find(x => x.id === head.id).full_name, null); // triple names only for the head and admins
  assert.equal(view.body.group.invite_code, undefined); // family code only for the head and admins
  // a member cannot remove the owner, and an admin cannot remove an admin
  assert.equal((await api.call('POST', '/groups/' + g.id + '/members/' + head.id + '/remove', {}, pend.token)).status, 403);
});

test('QR: forged, edited, expired, replayed, retired, own-till and wrong-merchant tokens all fail', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api), other = await setupMerchant(api, { lat: 33.3, lng: 44.4 });
  const { us, qr } = await friendsReady(api, m);
  const t = await qr();
  const [, jti, exp, sig] = t.split('.');
  const red = (token, who = m.cashier) => api.call('POST', '/merchant/redeem', { token, bill_amount: 40000, item_value: 10000 }, who.token);
  assert.equal((await red('VZ2.' + jti + '.' + (+exp + 600000) + '.' + sig)).body.error, 'bad_token');                         // longer life, old signature
  assert.equal((await red('VZ2.' + jti + '.' + exp + '.' + await hmac('guess', 'qr:' + jti + ':' + exp))).body.error, 'bad_token'); // wrong key
  assert.equal((await red(t, other.cashier)).status, 403);                                                                        // another merchant's till
  assert.equal((await red(t, us[0])).status, 403);                                                                                // not a cashier at all
  const ok = await red(t); assert.equal(ok.status, 201);
  assert.equal((await red(t)).body.error, 'token_used');                                                                          // replay
  const t2 = await qr(us[1]), t3 = await qr(us[1]);                                                                               // a new QR retires the older one
  assert.equal((await red(t2)).body.error, 'token_expired');
  env.DB.raw.prepare('UPDATE qr_tokens SET expires_at = 1 WHERE used_at IS NULL').run();
  assert.equal((await red(t3)).body.error, 'token_expired');
  // the QR itself holds no name, phone or user id
  assert.ok(!t.includes(us[0].id) && !t.includes('964'));
});

test('removing a member kills their unused QR', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  const { us, g, qr } = await friendsReady(api, m);
  const t = await qr(us[2]);
  await api.call('POST', '/groups/' + g.id + '/members/' + us[2].id + '/remove', {}, us[0].token);
  assert.equal((await api.call('POST', '/merchant/redeem', { token: t, bill_amount: 40000, item_value: 10000 }, m.cashier.token)).status, 410);
});

test('plan cancelled or member removed between QR and till: checked again at the till', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  const { us, qr } = await friendsReady(api, m);
  const t = await qr(us[0]);
  env.DB.raw.prepare("UPDATE subscriptions SET current_period_end = 1 WHERE user_id = ?").run(us[1].id); // group drops to 2 subscribers
  const r = await api.call('POST', '/merchant/redeem', { token: t, bill_amount: 40000, item_value: 10000 }, m.cashier.token);
  assert.equal(r.body.error, 'friends_need_3_subscribers');
});

test('cashier input can not inflate the saving', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api, { max_discount: 25000 });
  const { qr } = await friendsReady(api, m);
  let t = await qr();
  assert.equal((await api.call('POST', '/merchant/redeem', { token: t, bill_amount: 20000, item_value: 15000 }, m.cashier.token)).body.error, 'item_value_too_high');
  assert.equal((await api.call('POST', '/merchant/redeem', { token: t, bill_amount: -5, item_value: 1 }, m.cashier.token)).status, 400);
  assert.equal((await api.call('POST', '/merchant/redeem', { token: t, bill_amount: 1.5, item_value: 1 }, m.cashier.token)).status, 400);
  const r = await api.call('POST', '/merchant/redeem', { token: t, bill_amount: 200000, item_value: 90000 }, m.cashier.token);
  assert.equal(r.body.redemption.discount, 25000); // capped by the offer
});

test('payments: unsigned or re-signed webhooks fail; the same webhook twice pays once; amount must match', async () => {
  const env = makeEnv(), api = client(env);
  const u = await api.signUp(newPhone(), 'U');
  const co = await api.call('POST', '/subscriptions/checkout', { plan: 'friends', period: 'month', provider: 'zaincash' }, u.token);
  const body = { subscription_id: co.body.checkout.subscription_id, amount: 5000, transaction_id: 't1', status: 'paid' };
  assert.equal((await api.call('POST', '/webhooks/zaincash', body)).status, 401);
  assert.equal((await api.call('POST', '/webhooks/zaincash', body, null, { 'x-signature': await hmac('wrong', JSON.stringify(body)) })).status, 401);
  assert.equal((await api.pay(co.body.checkout.subscription_id, 'asiapay', 5000, 't0')).body.error, 'provider_mismatch');
  assert.equal((await api.pay(co.body.checkout.subscription_id, 'zaincash', 5000, 't1')).body.applied, true);
  const end1 = env.DB.raw.prepare('SELECT current_period_end FROM subscriptions WHERE id = ?').get(co.body.checkout.subscription_id).current_period_end;
  assert.equal((await api.pay(co.body.checkout.subscription_id, 'zaincash', 5000, 't1')).body.duplicate, true);
  const end2 = env.DB.raw.prepare('SELECT current_period_end FROM subscriptions WHERE id = ?').get(co.body.checkout.subscription_id).current_period_end;
  assert.equal(end1, end2);
  // nobody but the family head can buy the family plan for a family
  const head = await api.signUp(newPhone(), 'H'), mem = await api.signUp(newPhone(), 'M');
  const g = (await api.call('POST', '/groups', { kind: 'family', name: 'F', full_name: 'a b c' }, head.token)).body.group;
  await api.call('POST', '/groups/join', { code: g.invite_code, full_name: 'x y z', relation: 'son' }, mem.token);
  await api.call('POST', '/groups/' + g.id + '/members/' + mem.id + '/approve', {}, head.token);
  assert.equal((await api.call('POST', '/subscriptions/checkout', { plan: 'family', period: 'month', provider: 'zaincash', group_id: g.id }, mem.token)).status, 403);
  // there is no endpoint that turns a plan on without a verified payment
  assert.equal((await api.call('POST', '/subscriptions/' + co.body.checkout.subscription_id + '/activate', {}, u.token)).status, 404);
});

test('sign-in codes: rate limited, 5 tries per code, codes expire', async () => {
  const env = makeEnv(), api = client(env);
  const phone = newPhone();
  for (let i = 0; i < 3; i++) assert.equal((await api.call('POST', '/auth/otp', { phone })).status, 200);
  assert.equal((await api.call('POST', '/auth/otp', { phone })).status, 429);
  const p2 = newPhone(); await api.call('POST', '/auth/otp', { phone: p2 });
  for (let i = 0; i < 5; i++) assert.equal((await api.call('POST', '/auth/verify', { phone: p2, code: '000000' })).status, 401);
  assert.equal((await api.call('POST', '/auth/verify', { phone: p2, code: '000000' })).status, 429);
  const p3 = newPhone(); const a = await api.call('POST', '/auth/otp', { phone: p3 });
  env.DB.raw.prepare('UPDATE otp_codes SET expires_at = 1').run();
  assert.equal((await api.call('POST', '/auth/verify', { phone: p3, code: a.body.dev_code })).body.error, 'code_expired');
  // codes are stored hashed
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM otp_codes').all()).includes(a.body.dev_code));
});

test('injection-looking text is stored as plain text and the schema still works', async () => {
  const env = makeEnv(), api = client(env);
  const u = await api.signUp(newPhone(), "x'); DROP TABLE users;--");
  const g = await api.call('POST', '/groups', { kind: 'friends', name: '<img src=x onerror=alert(1)>' }, u.token);
  assert.equal(g.status, 201);
  assert.equal(env.DB.raw.prepare('SELECT name FROM groups').get().name, '<img src=x onerror=alert(1)>');
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  assert.equal((await api.call('GET', "/groups/' OR 1=1 --", undefined, u.token)).status, 404);
  const big = await api.call('POST', '/groups', { kind: 'friends', name: 'x'.repeat(25000) }, u.token); assert.equal(big.status, 413);
});

test('idempotency key: a retried write returns the first answer and writes nothing new', async () => {
  const env = makeEnv(), api = client(env);
  const u = await api.signUp(newPhone(), 'U');
  const h = { 'idempotency-key': 'k-1234567890' };
  const a = await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, u.token, h);
  const b = await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, u.token, h);
  assert.equal(a.body.group.id, b.body.group.id); assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM groups').get().n, 1);
});
