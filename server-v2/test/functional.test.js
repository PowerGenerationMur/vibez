// Functional and integration tests: each one goes through the real HTTP handler and the real SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, client, newPhone, setupMerchant } from './harness.js';

async function familyWithPlan(api, size = 1) {
  const head = await api.signUp(newPhone(), 'أبو علي');
  const g = await api.call('POST', '/groups', { kind: 'family', name: 'عائلة أبو علي', full_name: 'مرتضى علي حسين' }, head.token);
  const members = [];
  for (let i = 0; i < size - 1; i++) {
    const m = await api.signUp(newPhone(), 'فرد ' + i);
    await api.call('POST', '/groups/join', { code: g.body.group.invite_code, full_name: 'علي مرتضى علي', relation: 'son' }, m.token);
    await api.call('POST', '/groups/' + g.body.group.id + '/members/' + m.id + '/approve', {}, head.token);
    members.push(m);
  }
  const co = await api.call('POST', '/subscriptions/checkout', { plan: 'family', period: 'month', provider: 'zaincash', group_id: g.body.group.id }, head.token);
  const p = await api.pay(co.body.checkout.subscription_id, 'zaincash', 15000, 'zc-' + Math.random());
  assert.equal(p.status, 200);
  return { head, members, groupId: g.body.group.id, code: g.body.group.invite_code };
}

test('sign in with phone and code; profile edits ignore protected fields', async () => {
  const env = makeEnv(), api = client(env);
  const bad = await api.call('POST', '/auth/otp', { phone: '12345' }); assert.equal(bad.status, 400);
  const u = await api.signUp('07701112233', 'سارة');
  assert.ok(u.token);
  const me = await api.call('GET', '/me', undefined, u.token);
  assert.equal(me.body.user.phone, '+9647701112233');
  const p = await api.call('PATCH', '/me', { name: 'سارة علي', role: 'admin', phone: '+9647000000000', lang: 'en' }, u.token);
  assert.equal(p.body.user.name, 'سارة علي'); assert.equal(p.body.user.lang, 'en'); assert.equal(p.body.user.phone, '+9647701112233');
  const row = env.DB.raw.prepare('SELECT role FROM users WHERE id = ?').get(u.id); assert.equal(row.role, 'user');
});

test('family: one per person, head approves, cap of 7 counts pending and approved', async () => {
  const env = makeEnv(), api = client(env);
  const head = await api.signUp(newPhone(), 'Head');
  const g = await api.call('POST', '/groups', { kind: 'family', name: 'F', full_name: 'a b c' }, head.token);
  assert.equal(g.status, 201);
  const second = await api.call('POST', '/groups', { kind: 'family', name: 'F2', full_name: 'a b c' }, head.token);
  assert.equal(second.status, 409); assert.equal(second.body.error, 'already_in_a_family');
  const join = async () => { const u = await api.signUp(newPhone(), 'm'); return [u, await api.call('POST', '/groups/join', { code: g.body.group.invite_code, full_name: 'x y z', relation: 'son' }, u.token)]; };
  const got = []; for (let i = 0; i < 6; i++) got.push(await join());
  assert.ok(got.every(([, r]) => r.status === 200 && r.body.status === 'pending'));
  const [, eighth] = await join(); assert.equal(eighth.status, 409); assert.equal(eighth.body.error, 'group_full');
  const [u0] = got[0];
  const pend = await api.call('GET', '/groups/' + g.body.group.id + '/feed', undefined, u0.token); assert.equal(pend.body.error, 'pending_approval');
  const ap = await api.call('POST', '/groups/' + g.body.group.id + '/members/' + u0.id + '/approve', {}, head.token); assert.equal(ap.body.status, 'approved');
  const feed = await api.call('GET', '/groups/' + g.body.group.id + '/feed', undefined, u0.token); assert.equal(feed.status, 200);
  // a member in a family can't join a second family
  const other = await api.signUp(newPhone(), 'o');
  const g2 = await api.call('POST', '/groups', { kind: 'family', name: 'G2', full_name: 'a b c' }, other.token);
  const j2 = await api.call('POST', '/groups/join', { code: g2.body.group.invite_code, full_name: 'x y z', relation: 'son' }, u0.token);
  assert.equal(j2.body.error, 'already_in_a_family');
});

test('friends: approved at once, cap 15, unlimited groups', async () => {
  const env = makeEnv(), api = client(env);
  const a = await api.signUp(newPhone(), 'A');
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await api.call('POST', '/groups', { kind: 'friends', name: 'شلة ' + i }, a.token)).body.group);
  assert.equal((await api.call('GET', '/me', undefined, a.token)).body.groups.length, 3);
  for (let i = 0; i < 14; i++) { const u = await api.signUp(newPhone(), 'f'); const r = await api.call('POST', '/groups/join', { code: ids[0].invite_code }, u.token); assert.equal(r.body.status, 'approved'); }
  const late = await api.signUp(newPhone(), 'late');
  assert.equal((await api.call('POST', '/groups/join', { code: ids[0].invite_code }, late.token)).body.error, 'group_full');
});

test('owner must hand over before leaving; removed member loses access and cannot rejoin by code', async () => {
  const env = makeEnv(), api = client(env);
  const { head, members, groupId, code } = await familyWithPlan(api, 3);
  assert.equal((await api.call('POST', '/groups/' + groupId + '/leave', {}, head.token)).body.error, 'transfer_owner_first');
  const tr = await api.call('POST', '/groups/' + groupId + '/transfer', { user_id: members[0].id }, head.token); assert.equal(tr.body.owner_id, members[0].id);
  assert.equal((await api.call('POST', '/groups/' + groupId + '/leave', {}, head.token)).body.left, true);
  const rm = await api.call('POST', '/groups/' + groupId + '/members/' + members[1].id + '/remove', {}, members[0].token); assert.equal(rm.body.status, 'removed');
  assert.equal((await api.call('GET', '/groups/' + groupId + '/feed', undefined, members[1].token)).status, 403);
  assert.equal((await api.call('POST', '/groups/join', { code, full_name: 'a b c', relation: 'son' }, members[1].token)).body.error, 'removed_by_owner');
  // the family plan followed the new head
  const sub = env.DB.raw.prepare("SELECT user_id FROM subscriptions WHERE group_id = ? AND status = 'active'").get(groupId);
  assert.equal(sub.user_id, members[0].id);
});

test('invite by phone: the phone is stored only as a hash and the invited person sees it after sign up', async () => {
  const env = makeEnv(), api = client(env);
  const a = await api.signUp(newPhone(), 'A');
  const g = await api.call('POST', '/groups', { kind: 'friends', name: 'شلة الجمعة' }, a.token);
  const phone = newPhone();
  assert.equal((await api.call('POST', '/groups/' + g.body.group.id + '/invites', { phone }, a.token)).body.invited, true);
  const rows = env.DB.raw.prepare('SELECT * FROM invites').all();
  assert.ok(!JSON.stringify(rows).includes(phone.slice(1)));
  const b = await api.signUp(phone, 'B');
  const inv = await api.call('GET', '/me/invites', undefined, b.token);
  assert.equal(inv.body.invites.length, 1); assert.equal(inv.body.invites[0].group_name, 'شلة الجمعة');
  const acc = await api.call('POST', '/invites/' + inv.body.invites[0].id + '/accept', {}, b.token); assert.equal(acc.body.status, 'approved');
});

test('outings: no past times, edits need the current version, later vote, location stops itself', async () => {
  const env = makeEnv(), api = client(env);
  const a = await api.signUp(newPhone(), 'A'), b = await api.signUp(newPhone(), 'B');
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, a.token)).body.group;
  await api.call('POST', '/groups/join', { code: g.invite_code }, b.token);
  assert.equal((await api.call('POST', '/groups/' + g.id + '/outings', { place: 'X', starts_at: Date.now() - 3600000 }, a.token)).status, 400);
  const o = (await api.call('POST', '/groups/' + g.id + '/outings', { place: 'بيت جدو', starts_at: Date.now() + 3600000 }, a.token)).body.outing;
  const e1 = await api.call('PATCH', '/outings/' + o.id, { version: 1, place: 'الكاظمية' }, a.token); assert.equal(e1.body.version, 2);
  const e2 = await api.call('PATCH', '/outings/' + o.id, { version: 1, place: 'قديم' }, a.token); assert.equal(e2.body.error, 'edited_by_someone_else');
  assert.equal((await api.call('PATCH', '/outings/' + o.id, { version: 2, place: 'Y' }, b.token)).status, 403); // not the creator or an admin
  assert.equal((await api.call('PUT', '/outings/' + o.id + '/location', { lat: 33.3, lng: 44.4 }, b.token)).body.error, 'raise_hand_first');
  await api.call('POST', '/outings/' + o.id + '/vote', { vote: 'yes' }, b.token);
  const loc = await api.call('PUT', '/outings/' + o.id + '/location', { lat: 33.3, lng: 44.4 }, b.token);
  assert.ok(loc.body.sharing_until <= Date.now() + 3 * 3600000 + 1000);
  await api.call('POST', '/outings/' + o.id + '/vote', { vote: 'later' }, b.token);
  assert.equal((await api.call('GET', '/groups/' + g.id + '/feed', undefined, a.token)).body.locations.length, 0); // saying later stops sharing
});

test('chat: a resend with the same client id is stored once', async () => {
  const env = makeEnv(), api = client(env);
  const a = await api.signUp(newPhone(), 'A');
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, a.token)).body.group;
  const m1 = await api.call('POST', '/groups/' + g.id + '/messages', { body: 'نطلع 7؟', client_id: 'c-12345678' }, a.token);
  const m2 = await api.call('POST', '/groups/' + g.id + '/messages', { body: 'نطلع 7؟', client_id: 'c-12345678' }, a.token);
  assert.equal(m1.body.message.id, m2.body.message.id);
  assert.equal((await api.call('GET', '/groups/' + g.id + '/feed', undefined, a.token)).body.messages.length, 1);
});

test('offers near a point and within 500 m of an outing place', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  await setupMerchant(api, { lat: 33.3155, lng: 44.3560 }); // Mansour, about 6 km away
  const u = await api.signUp(newPhone(), 'U');
  const near = await api.call('GET', '/offers?lat=33.2785&lng=44.3865&radius=1000', undefined, u.token);
  assert.equal(near.body.offers.length, 1); assert.ok(near.body.offers[0].distance_m < 100);
  const far = await api.call('GET', '/offers?lat=33.2785&lng=44.3865&radius=10000', undefined, u.token); assert.equal(far.body.offers.length, 2);
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, u.token)).body.group;
  const o = (await api.call('POST', '/groups/' + g.id + '/outings', { venue_id: m.venueId, starts_at: Date.now() + 3600000 }, u.token)).body.outing;
  const at = await api.call('GET', '/outings/' + o.id + '/offers', undefined, u.token);
  assert.equal(at.body.offers.length, 1); assert.equal(at.body.offers[0].venue_id, m.venueId);
});

test('family plan: QR per member, real saving from the bill, one use per outing, 2 per month', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api);
  const { head, members, groupId } = await familyWithPlan(api, 3);
  const mkOut = async () => (await api.call('POST', '/groups/' + groupId + '/outings', { venue_id: m.venueId, starts_at: Date.now() + 3600000 }, head.token)).body.outing.id;
  const redeemFor = async (u, outing, bill = 40000, item = 15000) => {
    if (outing) await api.call('POST', '/outings/' + outing + '/vote', { vote: 'yes' }, u.token);
    const qr = await api.call('POST', '/qr', { offer_id: m.offerId, group_id: groupId, outing_id: outing }, u.token);
    assert.equal(qr.status, 200, JSON.stringify(qr.body));
    return api.call('POST', '/merchant/redeem', { token: qr.body.token, bill_amount: bill, item_value: item }, m.cashier.token);
  };
  const o1 = await mkOut();
  const r1 = await redeemFor(head, o1); assert.equal(r1.status, 201); assert.equal(r1.body.redemption.discount, 15000);
  const r2 = await redeemFor(members[0], o1); assert.equal(r2.status, 201); // same outing, another member: still the first family use
  const r2b = await redeemFor(members[0], o1); assert.equal(r2b.body.error, 'monthly_limit_reached'); // same person, same outing: once
  const o2 = await mkOut(); assert.equal((await redeemFor(head, o2)).status, 201); // second family use this month
  const o3 = await mkOut(); const r4 = await redeemFor(members[1], o3); assert.equal(r4.body.error, 'monthly_limit_reached');
  const sv = await api.call('GET', '/me/savings', undefined, head.token); assert.equal(sv.body.this_month, 30000);
  const rep = await api.call('GET', '/merchants/' + m.merchantId + '/report', undefined, m.owner.token);
  assert.equal(rep.body.total.redemptions, 3); assert.equal(rep.body.total.discounts, 45000); assert.equal(rep.body.total.customers, 2);
  assert.ok(!JSON.stringify(rep.body).includes('+964'));
});

test('friends plan: needs 3 subscribers in the group, then one use per person per month', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api, { kind: 'percent', percent: 30, max_discount: 20000 });
  const us = []; for (let i = 0; i < 3; i++) us.push(await api.signUp(newPhone(), 'f' + i));
  const g = (await api.call('POST', '/groups', { kind: 'friends', name: 'S' }, us[0].token)).body.group;
  for (const u of us.slice(1)) await api.call('POST', '/groups/join', { code: g.invite_code }, u.token);
  const sub = async u => { const co = await api.call('POST', '/subscriptions/checkout', { plan: 'friends', period: 'year', provider: 'asiapay' }, u.token); return api.pay(co.body.checkout.subscription_id, 'asiapay', 50000, 'ap-' + u.id); };
  await sub(us[0]); await sub(us[1]);
  const q1 = await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, us[0].token);
  assert.equal(q1.body.error, 'friends_need_3_subscribers');
  await sub(us[2]);
  const q2 = await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, us[0].token); assert.equal(q2.status, 200);
  const r = await api.call('POST', '/merchant/redeem', { token: q2.body.token, bill_amount: 100000 }, m.cashier.token);
  assert.equal(r.body.redemption.discount, 20000); // 30% of 100,000 is 30,000, capped at 20,000
  const q3 = await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, us[0].token);
  assert.equal((await api.call('POST', '/merchant/redeem', { token: q3.body.token, bill_amount: 50000 }, m.cashier.token)).body.error, 'monthly_limit_reached');
  const q4 = await api.call('POST', '/qr', { offer_id: m.offerId, group_id: g.id }, us[1].token);
  assert.equal((await api.call('POST', '/merchant/redeem', { token: q4.body.token, bill_amount: 50000 }, m.cashier.token)).status, 201);
});

test('payments: price comes from the server, refunds end the plan, cancel keeps it until the period ends', async () => {
  const env = makeEnv(), api = client(env);
  const { head, groupId } = await familyWithPlan(api, 1);
  const co = await api.call('POST', '/subscriptions/checkout', { plan: 'family', period: 'year', provider: 'zaincash', group_id: groupId }, head.token);
  assert.equal(co.body.checkout.amount, 120000);
  assert.equal((await api.pay(co.body.checkout.subscription_id, 'zaincash', 1000, 'cheap')).body.error, 'amount_mismatch');
  assert.equal((await api.pay(co.body.checkout.subscription_id, 'zaincash', 120000, 'y1')).body.applied, true);
  const cancel = await api.call('POST', '/subscriptions/' + co.body.checkout.subscription_id + '/cancel', {}, head.token);
  assert.ok(cancel.body.active_until > Date.now() + 390 * 864e5); // the unused month was carried over into the year
  const g = await api.call('GET', '/groups/' + groupId, undefined, head.token); assert.equal(g.body.offers_unlocked.ok, true);
  await api.pay(co.body.checkout.subscription_id, 'zaincash', 120000, 'y1-refund', 'refunded');
  // the refund ends the plan, including the carried-over month that it absorbed
  const g2 = await api.call('GET', '/groups/' + groupId, undefined, head.token); assert.equal(g2.body.offers_unlocked.ok, false);
});

test('merchant: unverified merchants cannot go live; suspension pauses offers', async () => {
  const env = makeEnv(), api = client(env);
  const o = await api.signUp(newPhone(), 'O'), adm = await api.admin(newPhone());
  const m = await api.call('POST', '/merchants', { name: 'Shop', type: 'cafe', phone: o.phone }, o.token);
  const v = await api.call('POST', '/merchants/' + m.body.merchant.id + '/venues', { name: 'V', category: 'cafe', area: 'A', lat: 33.3, lng: 44.4 }, o.token);
  const of = await api.call('POST', '/merchants/' + m.body.merchant.id + '/offers', { venue_id: v.body.venue.id, title: 'T', kind: 'fixed', fixed_amount: 5000, max_discount: 5000, valid_from: 0, valid_to: Date.now() + 864e5 }, o.token);
  assert.equal((await api.call('POST', '/merchants/' + m.body.merchant.id + '/offers/' + of.body.offer.id + '/status', { status: 'live' }, o.token)).body.error, 'merchant_not_verified');
  await api.call('POST', '/admin/merchants/' + m.body.merchant.id + '/verify', { status: 'verified' }, adm.token);
  assert.equal((await api.call('POST', '/merchants/' + m.body.merchant.id + '/offers/' + of.body.offer.id + '/status', { status: 'live' }, o.token)).body.status, 'live');
  await api.call('POST', '/admin/merchants/' + m.body.merchant.id + '/verify', { status: 'suspended' }, adm.token);
  assert.equal(env.DB.raw.prepare('SELECT status FROM offers WHERE id = ?').get(of.body.offer.id).status, 'paused');
});

test('outing QR: only at the outing place, only around its time, only for people who raised a hand', async () => {
  const env = makeEnv(), api = client(env);
  const m = await setupMerchant(api), m2 = await setupMerchant(api, { lat: 33.30, lng: 44.40 });
  const { head, members, groupId } = await familyWithPlan(api, 2);
  const o = (await api.call('POST', '/groups/' + groupId + '/outings', { venue_id: m.venueId, starts_at: Date.now() + 3600000 }, head.token)).body.outing;
  assert.equal((await api.call('POST', '/qr', { offer_id: m2.offerId, group_id: groupId, outing_id: o.id }, head.token)).body.error, 'offer_not_at_outing_place');
  assert.equal((await api.call('POST', '/qr', { offer_id: m.offerId, group_id: groupId, outing_id: o.id }, members[0].token)).body.error, 'raise_hand_first');
  const far = (await api.call('POST', '/groups/' + groupId + '/outings', { venue_id: m.venueId, starts_at: Date.now() + 5 * 864e5 }, head.token)).body.outing;
  assert.equal((await api.call('POST', '/qr', { offer_id: m.offerId, group_id: groupId, outing_id: far.id }, head.token)).body.error, 'outing_not_now');
  await api.call('POST', '/outings/' + o.id + '/cancel', {}, head.token);
  assert.equal((await api.call('POST', '/qr', { offer_id: m.offerId, group_id: groupId, outing_id: o.id }, head.token)).body.error, 'outing_not_found');
});
