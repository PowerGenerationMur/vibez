// Load and race tests. Requests run concurrently (they interleave at every await), which is
// exactly where check-then-write code breaks. The limits hold because they live inside the SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, client, newPhone, setupMerchant } from './harness.js';

test('200 tills scanning the same QR at once: exactly one saving', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  const extra = []; for (let i = 0; i < 4; i++) { const c = await api.signUp(newPhone(), 'c' + i); await api.call('POST', '/merchants/' + m.merchantId + '/staff', { phone: c.phone }, m.owner.token); extra.push(c); }
  const us = []; for (let i = 0; i < 3; i++) us.push(await api.signUp(newPhone(), 'f' + i));
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, us[0].token)).body.group;
  for (const u of us.slice(1)) await api.call('POST', '/groups/join', { code: g.invite_code }, u.token);
  for (const u of us) { const co = await api.call('POST', '/subscriptions/checkout', { plan: 'friends', period: 'month', provider: 'zaincash' }, u.token); await api.pay(co.body.checkout.subscription_id, 'zaincash', 5000, 'z' + u.id); }
  const token = (await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, us[0].token)).body.token;
  const tills = [m.cashier, ...extra];
  const res = await Promise.all(Array.from({ length: 200 }, (_, i) => api.call('POST', '/merchant/redeem', { token, bill_amount: 40000, item_value: 10000 }, tills[i % tills.length].token)));
  assert.equal(res.filter(r => r.status === 201).length, 1);
  assert.ok(res.filter(r => r.status !== 201).every(r => r.body.error === 'token_used'));
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM redemptions').get().n, 1);
});

test('50 people joining a family of 7 at the same moment: never more than 7', async () => {
  const env = makeEnv(), api = client(env);
  const head = await api.signUp(newPhone(), 'H');
  const g = (await api.call('POST', '/groups', { kind: 'family', name: 'F', full_name: 'a b c' }, head.token)).body.group;
  const people = []; for (let i = 0; i < 50; i++) people.push(await api.signUp(newPhone(), 'p' + i));
  const res = await Promise.all(people.map(p => api.call('POST', '/groups/join', { code: g.invite_code, full_name: 'x y z', relation: 'son' }, p.token)));
  assert.equal(res.filter(r => r.status === 200).length, 6);
  assert.equal(env.DB.raw.prepare("SELECT count(*) AS n FROM group_members WHERE group_id = ? AND status IN ('pending','approved')").get(g.id).n, 7);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM family_seats').get().n, 7); // the 43 who were refused hold no family seat
});

test('one family member, two family-plan tills, same month: the monthly limit of 2 holds under a race', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  const head = await api.signUp(newPhone(), 'H');
  const g = (await api.call('POST', '/groups', { kind: 'family', name: 'F', full_name: 'a b c' }, head.token)).body.group;
  const mem = []; for (let i = 0; i < 5; i++) { const u = await api.signUp(newPhone(), 'm' + i); await api.call('POST', '/groups/join', { code: g.invite_code, full_name: 'x y z', relation: 'son' }, u.token); await api.call('POST', '/groups/' + g.id + '/members/' + u.id + '/approve', {}, head.token); mem.push(u); }
  const co = await api.call('POST', '/subscriptions/checkout', { plan: 'family', period: 'month', provider: 'zaincash', group_id: g.id }, head.token);
  await api.pay(co.body.checkout.subscription_id, 'zaincash', 15000, 'zf');
  const tokens = []; for (const u of [head, ...mem]) tokens.push((await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, u.token)).body.token); // 6 separate uses (no outing)
  const res = await Promise.all(tokens.map(t => api.call('POST', '/merchant/redeem', { token: t, bill_amount: 40000, item_value: 10000 }, m.cashier.token)));
  assert.equal(res.filter(r => r.status === 201).length, 2);
});

test('throughput: 2,000 chat messages and 1,000 nearby-offer searches', async () => {
  const env = makeEnv(), api = client(env);
  for (let i = 0; i < 20; i++) await setupMerchant(api, { lat: 33.25 + i * 0.006, lng: 44.33 + i * 0.006 });
  const us = []; for (let i = 0; i < 10; i++) us.push(await api.signUp(newPhone(), 'u' + i));
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, us[0].token)).body.group;
  for (const u of us.slice(1)) await api.call('POST', '/groups/join', { code: g.invite_code }, u.token);
  env.DB.raw.prepare('DELETE FROM rate_limits').run();
  let t0 = performance.now();
  const r = [];
  for (let k = 0; k < 2000; k += 200) { // 200 at a time = 20 per person, under the 30 per minute limit; the limit window is reset between rounds
    env.DB.raw.prepare('DELETE FROM rate_limits').run();
    r.push(...await Promise.all(Array.from({ length: 200 }, (_, j) => { const i = k + j; return api.call('POST', '/groups/' + g.id + '/messages', { body: 'رسالة ' + i, client_id: 'cid-' + i + '-xxxx' }, us[i % 10].token); })));
  }
  const msgMs = performance.now() - t0;
  assert.equal(r.filter(x => x.status === 201).length, 2000);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM messages').get().n, 2000);
  // the 31st message in a minute from one person is refused
  env.DB.raw.prepare('DELETE FROM rate_limits').run();
  const burst = await Promise.all(Array.from({ length: 31 }, (_, i) => api.call('POST', '/groups/' + g.id + '/messages', { body: 'x', client_id: 'burst-' + i + '-xx' }, us[0].token)));
  assert.equal(burst.filter(x => x.status === 429).length, 1);
  t0 = performance.now();
  const s = await Promise.all(Array.from({ length: 1000 }, (_, i) => api.call('GET', '/offers?lat=' + (33.25 + (i % 100) * 0.001) + '&lng=44.36&radius=5000', undefined, us[i % 10].token)));
  const offMs = performance.now() - t0;
  assert.ok(s.every(x => x.status === 200));
  console.log(`# load: 2000 messages in ${msgMs.toFixed(0)} ms, 1000 offer searches in ${offMs.toFixed(0)} ms (in-memory SQLite, one CPU)`);
  // the search uses the lat/lng index instead of reading every venue
  const plan = env.DB.raw.prepare("EXPLAIN QUERY PLAN SELECT * FROM venues WHERE lat BETWEEN 33 AND 34 AND lng BETWEEN 44 AND 45").all().map(x => x.detail).join(' ');
  assert.match(plan, /venues_geo/);
});
