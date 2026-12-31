// Vibezzz V2 API. One file of routes on top of D1 (SQLite). See docs/ARCHITECTURE.md.
import { now, HOUR, DAY, monthKey, randomId, inviteCode, otpCode, sha256, hmac, hmacVerify, sameText, normPhone, distM,
  ApiError, fail, text, int, oneOf, num } from './util.js';
import { PLAN_RULES, PRICES, offerOpen, discountFor, usageKey } from './promo.js';

const QR_TTL = 60 * 1000;          // a QR token lives 60 seconds
const SESSION_TTL = 60 * DAY;
const OTP_TTL = 5 * 60 * 1000;
const LOC_TTL = 3 * HOUR;

// ---------- database helpers (D1 API) ----------
const q = (db, sql, ...a) => db.prepare(sql).bind(...a);
const one = (db, sql, ...a) => q(db, sql, ...a).first();
const all = async (db, sql, ...a) => (await q(db, sql, ...a).all()).results;
const run = async (db, sql, ...a) => (await q(db, sql, ...a).run()).meta.changes;
const audit = (db, actor, action, target, detail) => run(db, 'INSERT INTO audit_log (id, actor_id, action, target, detail, created_at) VALUES (?,?,?,?,?,?)', randomId(), actor, action, target, detail ? JSON.stringify(detail) : null, now());

// ---------- rate limits ----------
async function limit(db, bucket, max, windowMs) {
  const t = now();
  await run(db, `INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?)
    ON CONFLICT(bucket) DO UPDATE SET count = CASE WHEN reset_at < ? THEN 1 ELSE count + 1 END,
                                      reset_at = CASE WHEN reset_at < ? THEN ? ELSE reset_at END`, bucket, t + windowMs, t, t, t + windowMs);
  const r = await one(db, 'SELECT count FROM rate_limits WHERE bucket = ?', bucket);
  if (r.count > max) fail(429, 'too_many_requests', 'Try again later');
}

// ---------- RBAC ----------
async function membership(db, groupId, userId) {
  return one(db, `SELECT gm.*, g.kind, g.owner_id, g.max_members, g.name AS group_name, g.deleted_at
                  FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.group_id = ? AND gm.user_id = ?`, groupId, userId);
}
// statuses: 'approved' sees everything in the group; 'pending' only sees the group card
async function requireMember(c, groupId, { roles = ['owner', 'admin', 'member'], approved = true } = {}) {
  const m = await membership(c.db, groupId, c.user.id);
  if (!m || m.deleted_at || !['pending', 'approved'].includes(m.status)) fail(403, 'not_a_member');
  if (approved && m.status !== 'approved') fail(403, 'pending_approval');
  if (!roles.includes(m.role)) fail(403, 'forbidden');
  return m;
}
async function requireStaff(c, merchantId, roles = ['owner', 'cashier']) {
  const s = await one(c.db, `SELECT ms.role, m.status FROM merchant_staff ms JOIN merchants m ON m.id = ms.merchant_id WHERE ms.merchant_id = ? AND ms.user_id = ?`, merchantId, c.user.id);
  if (!s || !roles.includes(s.role)) fail(403, 'forbidden');
  return s;
}
const requireAdmin = c => { if (c.user.role !== 'admin') fail(403, 'forbidden'); };

// ---------- entitlement: who may use offers, decided on the server ----------
async function activeSub(db, where, ...a) {
  return one(db, `SELECT * FROM subscriptions WHERE ${where} AND status IN ('active','grace','cancelled') AND current_period_end > ? ORDER BY current_period_end DESC LIMIT 1`, ...a, now());
}
async function entitlement(db, userId, groupId) {
  const m = await one(db, `SELECT gm.status, gm.role, g.kind, g.deleted_at FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.group_id = ? AND gm.user_id = ?`, groupId, userId);
  if (!m || m.deleted_at) return { ok: false, why: 'not_a_member' };
  if (m.status !== 'approved') return { ok: false, why: 'pending_approval' };
  if (m.kind === 'family') {
    const s = await activeSub(db, "plan = 'family' AND group_id = ?", groupId);
    return s ? { ok: true, plan: 'family' } : { ok: false, why: 'family_plan_inactive' };
  }
  const mine = await activeSub(db, "plan = 'friends' AND user_id = ?", userId);
  if (!mine) return { ok: false, why: 'friends_plan_inactive' };
  const n = await one(db, `SELECT count(DISTINCT s.user_id) AS n FROM subscriptions s JOIN group_members gm ON gm.user_id = s.user_id AND gm.group_id = ? AND gm.status = 'approved'
    WHERE s.plan = 'friends' AND s.status IN ('active','grace','cancelled') AND s.current_period_end > ?`, groupId, now());
  if (n.n < PLAN_RULES.friends.minSubscribers) return { ok: false, why: 'friends_need_3_subscribers', have: n.n };
  return { ok: true, plan: 'friends' };
}

// ---------- routing ----------
const routes = [];
const on = (method, path, fn, opt = {}) => {
  const keys = []; const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([A-Za-z0-9_-]{1,64})'; }) + '$');
  routes.push({ method, re, keys, fn, auth: opt.auth !== false, idem: !!opt.idem });
};
const SEC_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: SEC_HEADERS });

async function authUser(c) {
  const h = c.req.headers.get('authorization') || '';
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{20,100})$/); if (!m) fail(401, 'sign_in_required');
  const s = await one(c.db, `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.deleted_at IS NULL`, await sha256(m[1]), now());
  if (!s) fail(401, 'sign_in_required');
  return s;
}

export async function handle(req, env) {
  const url = new URL(req.url);
  const c = { req, env, db: env.DB, url, ip: req.headers.get('cf-connecting-ip') || '0.0.0.0', params: {} };
  try {
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) fail(404, 'not_found');
    url.pathname.match(r.re).slice(1).forEach((v, i) => { c.params[r.keys[i]] = v; });
    if (req.method !== 'GET') {
      const raw = await req.text(); if (raw.length > 20000) fail(413, 'too_large');
      try { c.body = raw ? JSON.parse(raw) : {}; } catch { fail(400, 'bad_json'); }
      if (typeof c.body !== 'object' || c.body === null || Array.isArray(c.body)) fail(400, 'bad_json');
    } else c.body = {};
    if (r.auth) c.user = await authUser(c);
    // idempotency: the same key from the same user returns the first answer, so a retry never repeats a write
    const key = r.idem ? req.headers.get('idempotency-key') : null;
    if (key) {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) fail(400, 'bad_idempotency_key');
      const prev = await one(c.db, 'SELECT status, body FROM idempotency WHERE user_id = ? AND key = ?', c.user.id, key);
      if (prev) return new Response(prev.body, { status: prev.status, headers: { ...SEC_HEADERS, 'idempotent-replay': 'true' } });
    }
    const out = await r.fn(c);
    const status = out && out.__status || 200; if (out) delete out.__status;
    const body = JSON.stringify(out ?? { ok: true });
    if (key) await run(c.db, 'INSERT OR IGNORE INTO idempotency (user_id, key, status, body, created_at) VALUES (?,?,?,?,?)', c.user.id, key, status, body, now());
    return new Response(body, { status, headers: SEC_HEADERS });
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { error: e.code, message: e.message });
    if (/UNIQUE constraint failed/.test(String(e && e.message))) return json(409, { error: 'conflict' });
    console.error(e);
    return json(500, { error: 'server_error' });
  }
}

// ======================= AUTH (phone + one-time code) =======================
on('POST', '/auth/otp', async c => {
  const phone = normPhone(c.body.phone); if (!phone) fail(400, 'bad_phone');
  await limit(c.db, 'otp:p:' + phone, 3, 10 * 60 * 1000);
  await limit(c.db, 'otp:ip:' + c.ip, 20, 10 * 60 * 1000);
  const code = otpCode();
  await run(c.db, 'DELETE FROM otp_codes WHERE phone = ?', phone);
  await run(c.db, 'INSERT INTO otp_codes (phone, code_hash, expires_at, created_at) VALUES (?,?,?,?)', phone, await hmac(c.env.OTP_SECRET, phone + ':' + code), now() + OTP_TTL, now());
  if (c.env.sendSms) await c.env.sendSms(phone, 'Vibezzz code: ' + code);
  return c.env.DEV === '1' ? { sent: true, dev_code: code } : { sent: true };
}, { auth: false });

on('POST', '/auth/verify', async c => {
  const phone = normPhone(c.body.phone); if (!phone) fail(400, 'bad_phone');
  const code = String(c.body.code || ''); if (!/^\d{6}$/.test(code)) fail(400, 'bad_code');
  const row = await one(c.db, 'SELECT * FROM otp_codes WHERE phone = ? ORDER BY created_at DESC LIMIT 1', phone);
  if (!row || row.expires_at < now()) fail(401, 'code_expired');
  if (row.attempts >= 5) fail(429, 'too_many_attempts');
  await run(c.db, 'UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ?', phone);
  if (!sameText(row.code_hash, await hmac(c.env.OTP_SECRET, phone + ':' + code))) fail(401, 'wrong_code');
  await run(c.db, 'DELETE FROM otp_codes WHERE phone = ?', phone);
  let u = await one(c.db, 'SELECT * FROM users WHERE phone = ?', phone);
  const isNew = !u;
  if (!u) {
    const name = c.body.name ? text(c.body.name, { max: 40, field: 'name' }) : 'ڤايبز';
    const id = randomId();
    await run(c.db, 'INSERT INTO users (id, phone, phone_hash, name, created_at) VALUES (?,?,?,?,?)', id, phone, await hmac(c.env.PHONE_PEPPER, phone), name, now());
    u = await one(c.db, 'SELECT * FROM users WHERE id = ?', id);
  }
  const token = randomId(32);
  await run(c.db, 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)', await sha256(token), u.id, now() + SESSION_TTL, now());
  return { token, user: publicMe(u), new_user: isNew };
}, { auth: false });

on('POST', '/auth/signout', async c => {
  const t = (c.req.headers.get('authorization') || '').slice(7);
  await run(c.db, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(t));
  return { ok: true };
});

const publicMe = u => ({ id: u.id, phone: u.phone, name: u.name, avatar: u.avatar, photo_key: u.photo_key, phone_visible: !!u.phone_visible, lang: u.lang });

on('GET', '/me', async c => {
  const groups = await all(c.db, `SELECT g.id, g.kind, g.name, gm.role, gm.status FROM group_members gm JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = ? AND gm.status IN ('pending','approved') AND g.deleted_at IS NULL ORDER BY g.kind, g.created_at`, c.user.id);
  return { user: publicMe(c.user), groups };
});
// only these fields can be changed; role, phone and ids are ignored (no mass assignment)
on('PATCH', '/me', async c => {
  const b = c.body, set = [], a = [];
  if ('name' in b) { set.push('name = ?'); a.push(text(b.name, { max: 40, field: 'name' })); }
  if ('avatar' in b) { set.push('avatar = ?'); a.push(b.avatar === null ? null : text(b.avatar, { max: 8, field: 'avatar' })); }
  if ('phone_visible' in b) { set.push('phone_visible = ?'); a.push(b.phone_visible ? 1 : 0); }
  if ('lang' in b) { set.push('lang = ?'); a.push(oneOf(b.lang, ['ar', 'en'], 'lang')); }
  if (set.length) await run(c.db, `UPDATE users SET ${set.join(', ')} WHERE id = ?`, ...a, c.user.id);
  return { user: publicMe(await one(c.db, 'SELECT * FROM users WHERE id = ?', c.user.id)) };
});
on('GET', '/me/invites', async c => all(c.db, `SELECT i.id, g.name AS group_name, g.kind, u.name AS from_name FROM invites i JOIN groups g ON g.id = i.group_id JOIN users u ON u.id = i.invited_by
    WHERE i.phone_hash = ? AND i.used_at IS NULL AND i.expires_at > ? AND g.deleted_at IS NULL`, c.user.phone_hash, now()).then(list => ({ invites: list })));

// ======================= GROUPS =======================
async function newCode(db) {
  for (let i = 0; i < 8; i++) { const code = inviteCode(); if (!await one(db, 'SELECT 1 FROM groups WHERE invite_code = ?', code)) return code; }
  fail(500, 'code_space_exhausted');
}
on('POST', '/groups', async c => {
  const kind = oneOf(c.body.kind, ['family', 'friends'], 'kind');
  const name = text(c.body.name, { max: 40, field: 'name' });
  const full = kind === 'family' ? text(c.body.full_name, { min: 5, max: 60, field: 'full_name' }) : null;
  if (full && full.split(/\s+/).length < 3) fail(400, 'triple_name_required');
  const id = randomId(), code = await newCode(c.db), t = now();
  const stmts = [];
  if (kind === 'family') stmts.push(q(c.db, 'INSERT INTO family_seats (user_id, group_id) VALUES (?, ?)', c.user.id, id)); // fails if already in a family
  stmts.push(q(c.db, 'INSERT INTO groups (id, kind, name, invite_code, owner_id, max_members, created_at) VALUES (?,?,?,?,?,?,?)', id, kind, name, code, c.user.id, PLAN_RULES[kind].maxMembers, t));
  stmts.push(q(c.db, `INSERT INTO group_members (group_id, user_id, role, status, full_name, relation, joined_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`, id, c.user.id, 'owner', 'approved', full, kind === 'family' ? 'head' : null, t, t));
  if (kind === 'family') { // family seat goes in with the group, or nothing goes in
    try { await c.db.batch([stmts[1], stmts[2], stmts[0]]); } catch (e) { if (/UNIQUE|PRIMARY|constraint/i.test(e.message)) fail(409, 'already_in_a_family'); throw e; }
  } else await c.db.batch(stmts);
  await audit(c.db, c.user.id, 'group.create', id, { kind });
  return { __status: 201, group: { id, kind, name, invite_code: code } };
}, { idem: true });

// join with the code. family -> pending until the head approves; friends -> approved at once
async function joinGroup(c, g, extra = {}) {
  const prev = await one(c.db, 'SELECT status FROM group_members WHERE group_id = ? AND user_id = ?', g.id, c.user.id);
  if (prev && ['pending', 'approved'].includes(prev.status)) return { status: prev.status, already: true };
  if (prev && prev.status === 'removed' && !extra.invited) fail(403, 'removed_by_owner');
  const status = g.kind === 'family' ? 'pending' : 'approved', t = now();
  let full = null, rel = null;
  if (g.kind === 'family') {
    full = text(c.body.full_name, { min: 5, max: 60, field: 'full_name' }); if (full.split(/\s+/).length < 3) fail(400, 'triple_name_required');
    rel = oneOf(c.body.relation, ['wife', 'husband', 'son', 'daughter', 'father', 'mother', 'brother', 'sister', 'grandfather', 'grandmother'], 'relation');
  }
  // the cap is checked inside the same statement that adds the member, so two people joining at once can't pass it together
  const add = q(c.db, `INSERT INTO group_members (group_id, user_id, role, status, full_name, relation, joined_at, updated_at)
    SELECT ?, ?, 'member', ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM group_members WHERE group_id = ? AND status IN ('pending','approved')) < ?
    ON CONFLICT(group_id, user_id) DO UPDATE SET status = excluded.status, role = 'member', full_name = excluded.full_name, relation = excluded.relation, updated_at = excluded.updated_at`,
    g.id, c.user.id, status, full, rel, t, t, g.id, g.max_members);
  const stmts = [add];
  if (g.kind === 'family') stmts.unshift(q(c.db, 'INSERT INTO family_seats (user_id, group_id) VALUES (?, ?)', c.user.id, g.id));
  let res;
  try { res = await c.db.batch(stmts); } catch (e) { if (/family_seats|UNIQUE|PRIMARY/i.test(e.message)) fail(409, 'already_in_a_family'); throw e; }
  if (res[res.length - 1].meta.changes === 0) { if (g.kind === 'family') await run(c.db, 'DELETE FROM family_seats WHERE user_id = ? AND group_id = ?', c.user.id, g.id); fail(409, 'group_full'); }
  await audit(c.db, c.user.id, 'group.join', g.id, { status });
  return { status };
}
on('POST', '/groups/join', async c => {
  const code = String(c.body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8) fail(400, 'bad_code');
  await limit(c.db, 'join:' + c.user.id, 20, HOUR);
  const g = await one(c.db, 'SELECT * FROM groups WHERE invite_code = ? AND deleted_at IS NULL', code);
  if (!g) fail(404, 'code_not_found');
  return { group_id: g.id, ...(await joinGroup(c, g)) };
}, { idem: true });

on('POST', '/invites/:id/accept', async c => {
  const i = await one(c.db, 'SELECT * FROM invites WHERE id = ? AND phone_hash = ? AND used_at IS NULL AND expires_at > ?', c.params.id, c.user.phone_hash, now());
  if (!i) fail(404, 'invite_not_found');
  const g = await one(c.db, 'SELECT * FROM groups WHERE id = ? AND deleted_at IS NULL', i.group_id); if (!g) fail(404, 'group_gone');
  const r = await joinGroup(c, g, { invited: true });
  await run(c.db, 'UPDATE invites SET used_at = ? WHERE id = ?', now(), i.id);
  return { group_id: g.id, ...r };
}, { idem: true });

on('POST', '/groups/:id/invites', async c => {
  const m = await requireMember(c, c.params.id);
  if (m.kind === 'family' && !['owner', 'admin'].includes(m.role)) fail(403, 'forbidden');
  const phone = normPhone(c.body.phone); if (!phone) fail(400, 'bad_phone');
  await limit(c.db, 'invite:' + c.user.id, 50, DAY);
  const ph = await hmac(c.env.PHONE_PEPPER, phone);
  await run(c.db, `INSERT INTO invites (id, group_id, phone_hash, invited_by, created_at, expires_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(group_id, phone_hash) DO UPDATE SET invited_by = excluded.invited_by, created_at = excluded.created_at, expires_at = excluded.expires_at, used_at = NULL`,
    randomId(), c.params.id, ph, c.user.id, now(), now() + 30 * DAY);
  return { invited: true }; // the phone itself is not stored for the invite
});

on('GET', '/groups/:id', async c => {
  const m = await requireMember(c, c.params.id, { approved: false });
  const g = await one(c.db, 'SELECT id, kind, name, owner_id, max_members, invite_code FROM groups WHERE id = ?', c.params.id);
  if (m.status !== 'approved') return { group: { id: g.id, kind: g.kind, name: g.name }, my_status: m.status };
  if (!['owner', 'admin'].includes(m.role) && g.kind === 'family') delete g.invite_code; // only the head and admins share the family code
  // phone numbers: only to approved members, only for people who allow it
  const members = await all(c.db, `SELECT u.id, u.name, u.avatar, u.photo_key, CASE WHEN u.phone_visible = 1 THEN u.phone END AS phone, gm.role, gm.status, gm.relation,
      CASE WHEN ? IN ('owner','admin') THEN gm.full_name END AS full_name
    FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? AND gm.status IN ('pending','approved') ORDER BY gm.joined_at`, m.role, g.id);
  const ent = await entitlement(c.db, c.user.id, g.id);
  return { group: g, my_role: m.role, my_status: m.status, members, offers_unlocked: ent };
});

async function changeMember(c, action) {
  const m = await requireMember(c, c.params.id, { roles: ['owner', 'admin'] });
  const target = await one(c.db, 'SELECT * FROM group_members WHERE group_id = ? AND user_id = ?', c.params.id, c.params.uid);
  if (!target || !['pending', 'approved'].includes(target.status)) fail(404, 'member_not_found');
  if (target.role === 'owner') fail(403, 'cannot_change_owner');
  if (target.role === 'admin' && m.role !== 'owner') fail(403, 'forbidden');
  const t = now();
  if (action === 'approve') {
    if (target.status === 'approved') return { status: 'approved' };
    const ch = await run(c.db, `UPDATE group_members SET status = 'approved', updated_at = ? WHERE group_id = ? AND user_id = ? AND status = 'pending'
      AND (SELECT count(*) FROM group_members WHERE group_id = ? AND status = 'approved') < ?`, t, c.params.id, c.params.uid, c.params.id, m.max_members);
    if (!ch) fail(409, 'group_full');
  } else {
    await c.db.batch([
      q(c.db, `UPDATE group_members SET status = 'removed', role = 'member', updated_at = ? WHERE group_id = ? AND user_id = ?`, t, c.params.id, c.params.uid),
      q(c.db, 'DELETE FROM family_seats WHERE user_id = ? AND group_id = ?', c.params.uid, c.params.id),
      q(c.db, 'DELETE FROM locations WHERE user_id = ? AND outing_id IN (SELECT id FROM outings WHERE group_id = ?)', c.params.uid, c.params.id),
      q(c.db, 'UPDATE qr_tokens SET expires_at = 0 WHERE user_id = ? AND group_id = ? AND used_at IS NULL', c.params.uid, c.params.id)
    ]);
  }
  await audit(c.db, c.user.id, 'member.' + action, c.params.id, { uid: c.params.uid });
  return { status: action === 'approve' ? 'approved' : 'removed' };
}
on('POST', '/groups/:id/members/:uid/approve', c => changeMember(c, 'approve'), { idem: true });
on('POST', '/groups/:id/members/:uid/remove', c => changeMember(c, 'remove'), { idem: true });
on('POST', '/groups/:id/members/:uid/role', async c => {
  await requireMember(c, c.params.id, { roles: ['owner'] });
  const role = oneOf(c.body.role, ['admin', 'member'], 'role');
  const ch = await run(c.db, `UPDATE group_members SET role = ?, updated_at = ? WHERE group_id = ? AND user_id = ? AND status = 'approved' AND role <> 'owner'`, role, now(), c.params.id, c.params.uid);
  if (!ch) fail(404, 'member_not_found');
  return { role };
});
on('POST', '/groups/:id/transfer', async c => {
  await requireMember(c, c.params.id, { roles: ['owner'] });
  const to = String(c.body.user_id || '');
  const t = await one(c.db, `SELECT * FROM group_members WHERE group_id = ? AND user_id = ? AND status = 'approved'`, c.params.id, to);
  if (!t || to === c.user.id) fail(404, 'member_not_found');
  const g = await one(c.db, 'SELECT kind FROM groups WHERE id = ?', c.params.id);
  const stmts = [
    q(c.db, `UPDATE group_members SET role = 'admin', updated_at = ? WHERE group_id = ? AND user_id = ?`, now(), c.params.id, c.user.id),
    q(c.db, `UPDATE group_members SET role = 'owner', updated_at = ? WHERE group_id = ? AND user_id = ?`, now(), c.params.id, to),
    q(c.db, 'UPDATE groups SET owner_id = ? WHERE id = ?', to, c.params.id)
  ];
  // the family plan stays with the family; the new head pays from the next renewal
  if (g.kind === 'family') stmts.push(q(c.db, "UPDATE subscriptions SET user_id = ?, updated_at = ? WHERE group_id = ? AND plan = 'family'", to, now(), c.params.id));
  await c.db.batch(stmts);
  await audit(c.db, c.user.id, 'group.transfer', c.params.id, { to });
  return { owner_id: to };
}, { idem: true });
on('POST', '/groups/:id/leave', async c => {
  const m = await requireMember(c, c.params.id, { approved: false });
  if (m.role === 'owner') {
    const others = await one(c.db, `SELECT count(*) AS n FROM group_members WHERE group_id = ? AND status IN ('pending','approved') AND user_id <> ?`, c.params.id, c.user.id);
    if (others.n > 0) fail(409, 'transfer_owner_first');
    await c.db.batch([
      q(c.db, 'UPDATE groups SET deleted_at = ? WHERE id = ?', now(), c.params.id),
      q(c.db, "UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE group_id = ? AND plan = 'family'", now(), c.params.id)
    ]);
  }
  await c.db.batch([
    q(c.db, `UPDATE group_members SET status = 'left', updated_at = ? WHERE group_id = ? AND user_id = ?`, now(), c.params.id, c.user.id),
    q(c.db, 'DELETE FROM family_seats WHERE user_id = ? AND group_id = ?', c.user.id, c.params.id),
    q(c.db, 'DELETE FROM locations WHERE user_id = ? AND outing_id IN (SELECT id FROM outings WHERE group_id = ?)', c.user.id, c.params.id)
  ]);
  return { left: true };
}, { idem: true });
on('POST', '/groups/:id/code', async c => { // new invite code; the old one stops working
  await requireMember(c, c.params.id, { roles: ['owner'] });
  const code = await newCode(c.db); await run(c.db, 'UPDATE groups SET invite_code = ? WHERE id = ?', code, c.params.id); return { invite_code: code };
});

// ======================= OUTINGS =======================
async function venueRow(db, id) { return id ? one(db, 'SELECT v.* FROM venues v JOIN merchants m ON m.id = v.merchant_id WHERE v.id = ? AND v.active = 1 AND m.status = ?', id, 'verified') : null; }
on('POST', '/groups/:id/outings', async c => {
  await requireMember(c, c.params.id);
  await limit(c.db, 'outing:' + c.user.id, 30, DAY);
  const b = c.body, t = now();
  const starts = int(b.starts_at, { min: t - 60000, max: t + 90 * DAY, field: 'starts_at' }); // not in the past, at most 90 days ahead
  const ends = b.ends_at === undefined ? starts + 3 * HOUR : int(b.ends_at, { min: starts + 15 * 60000, max: starts + DAY, field: 'ends_at' });
  const v = b.venue_id ? await venueRow(c.db, String(b.venue_id)) : null; if (b.venue_id && !v) fail(400, 'venue_not_found');
  const place = v ? v.name : text(b.place, { max: 60, field: 'place' });
  const meet = b.meet_text ? text(b.meet_text, { max: 60, field: 'meet_text' }) : null;
  const lat = b.meet_lat === undefined ? (v ? v.lat : null) : num(b.meet_lat, { min: -90, max: 90 });
  const lng = b.meet_lng === undefined ? (v ? v.lng : null) : num(b.meet_lng, { min: -180, max: 180 });
  const id = randomId();
  await c.db.batch([
    q(c.db, `INSERT INTO outings (id, group_id, created_by, place, venue_id, starts_at, ends_at, meet_text, meet_lat, meet_lng, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, c.params.id, c.user.id, place, v ? v.id : null, starts, ends, meet, lat, lng, t, t),
    q(c.db, `INSERT INTO outing_votes (outing_id, user_id, vote, updated_at) VALUES (?,?,'yes',?)`, id, c.user.id, t)
  ]);
  return { __status: 201, outing: { id, place, starts_at: starts, ends_at: ends, version: 1 } };
}, { idem: true });

async function outingFor(c, id, approved = true) {
  const o = await one(c.db, 'SELECT * FROM outings WHERE id = ?', id); if (!o) fail(404, 'outing_not_found');
  const m = await requireMember(c, o.group_id, { approved }); return { o, m };
}
on('PATCH', '/outings/:id', async c => {
  const { o, m } = await outingFor(c, c.params.id);
  if (o.created_by !== c.user.id && !['owner', 'admin'].includes(m.role)) fail(403, 'forbidden');
  if (o.status !== 'open') fail(409, 'outing_cancelled');
  const ver = int(c.body.version, { min: 1, field: 'version' });
  const starts = c.body.starts_at === undefined ? o.starts_at : int(c.body.starts_at, { min: now() - 60000, max: now() + 90 * DAY });
  const ends = starts + (o.ends_at - o.starts_at);
  const place = c.body.place === undefined ? o.place : text(c.body.place, { max: 60, field: 'place' });
  const ch = await run(c.db, 'UPDATE outings SET starts_at = ?, ends_at = ?, place = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?', starts, ends, place, now(), o.id, ver);
  if (!ch) fail(409, 'edited_by_someone_else'); // optimistic concurrency: reload and try again
  return { version: ver + 1 };
});
on('POST', '/outings/:id/cancel', async c => {
  const { o, m } = await outingFor(c, c.params.id);
  if (o.created_by !== c.user.id && !['owner', 'admin'].includes(m.role)) fail(403, 'forbidden');
  await c.db.batch([q(c.db, "UPDATE outings SET status = 'cancelled', updated_at = ? WHERE id = ?", now(), o.id), q(c.db, 'DELETE FROM locations WHERE outing_id = ?', o.id),
    q(c.db, 'UPDATE qr_tokens SET expires_at = 0 WHERE outing_id = ? AND used_at IS NULL', o.id)]);
  return { status: 'cancelled' };
});
on('POST', '/outings/:id/vote', async c => {
  const { o } = await outingFor(c, c.params.id);
  if (o.status !== 'open' || o.ends_at < now()) fail(409, 'outing_closed');
  const vote = oneOf(c.body.vote, ['yes', 'later'], 'vote');
  await run(c.db, `INSERT INTO outing_votes (outing_id, user_id, vote, updated_at) VALUES (?,?,?,?) ON CONFLICT(outing_id, user_id) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`, o.id, c.user.id, vote, now());
  if (vote === 'later') await run(c.db, 'DELETE FROM locations WHERE outing_id = ? AND user_id = ?', o.id, c.user.id);
  return { vote };
});
on('POST', '/outings/:id/status', async c => {
  const { o } = await outingFor(c, c.params.id);
  const st = oneOf(c.body.status, ['home', 'left', 'way', 'here'], 'status');
  const ch = await run(c.db, `UPDATE outing_votes SET status = ?, updated_at = ? WHERE outing_id = ? AND user_id = ? AND vote = 'yes'`, st, now(), o.id, c.user.id);
  if (!ch) fail(409, 'raise_hand_first');
  return { status: st };
});
on('PUT', '/outings/:id/location', async c => { // opt-in, stops by itself after 3 hours
  const { o } = await outingFor(c, c.params.id);
  const v = await one(c.db, "SELECT 1 FROM outing_votes WHERE outing_id = ? AND user_id = ? AND vote = 'yes'", o.id, c.user.id); if (!v) fail(409, 'raise_hand_first');
  if (now() > o.ends_at || o.status !== 'open') fail(409, 'outing_closed');
  const lat = num(c.body.lat, { min: -90, max: 90 }), lng = num(c.body.lng, { min: -180, max: 180 });
  const prev = await one(c.db, 'SELECT expires_at FROM locations WHERE outing_id = ? AND user_id = ?', o.id, c.user.id);
  const exp = Math.min(prev && prev.expires_at > now() ? prev.expires_at : now() + LOC_TTL, o.ends_at + HOUR);
  await run(c.db, `INSERT INTO locations (outing_id, user_id, lat, lng, updated_at, expires_at) VALUES (?,?,?,?,?,?) ON CONFLICT(outing_id, user_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, updated_at = excluded.updated_at`,
    o.id, c.user.id, +lat.toFixed(5), +lng.toFixed(5), now(), exp);
  return { sharing_until: exp };
});
on('DELETE', '/outings/:id/location', async c => { await run(c.db, 'DELETE FROM locations WHERE outing_id = ? AND user_id = ?', c.params.id, c.user.id); return { sharing: false }; });

// everything a member needs to draw the group, and the source for grouped notifications (since = last seen time)
on('GET', '/groups/:id/feed', async c => {
  await requireMember(c, c.params.id);
  const since = Math.max(0, parseInt(c.url.searchParams.get('since') || '0', 10) || 0), t = now();
  const outings = await all(c.db, `SELECT o.*, (SELECT vote FROM outing_votes WHERE outing_id = o.id AND user_id = ?) AS my_vote FROM outings o
    WHERE o.group_id = ? AND o.updated_at > ? AND o.ends_at > ? ORDER BY o.starts_at LIMIT 100`, c.user.id, c.params.id, since, t - 30 * DAY);
  const votes = await all(c.db, `SELECT v.outing_id, v.user_id, v.vote, v.status FROM outing_votes v JOIN outings o ON o.id = v.outing_id WHERE o.group_id = ? AND o.ends_at > ?`, c.params.id, t);
  const messages = await all(c.db, `SELECT m.id, m.user_id, u.name, m.outing_id, m.body, m.created_at FROM messages m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.created_at > ? ORDER BY m.created_at LIMIT 200`, c.params.id, since);
  const locations = await all(c.db, `SELECT l.outing_id, l.user_id, l.lat, l.lng, l.updated_at FROM locations l JOIN outings o ON o.id = l.outing_id WHERE o.group_id = ? AND l.expires_at > ?`, c.params.id, t);
  return { now: t, outings, votes, messages, locations };
});

// ======================= CHAT =======================
on('POST', '/groups/:id/messages', async c => {
  await requireMember(c, c.params.id);
  await limit(c.db, 'msg:' + c.user.id, 30, 60000);
  const body = text(c.body.body, { max: 1000, field: 'body' });
  const cid = text(String(c.body.client_id || ''), { min: 8, max: 40, field: 'client_id' });
  let outing = null;
  if (c.body.outing_id) { const o = await one(c.db, 'SELECT id FROM outings WHERE id = ? AND group_id = ?', String(c.body.outing_id), c.params.id); if (!o) fail(400, 'outing_not_found'); outing = o.id; }
  const id = randomId();
  await run(c.db, `INSERT INTO messages (id, group_id, user_id, outing_id, body, client_id, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(group_id, user_id, client_id) DO NOTHING`, id, c.params.id, c.user.id, outing, body, cid, now());
  const m = await one(c.db, 'SELECT id, created_at FROM messages WHERE group_id = ? AND user_id = ? AND client_id = ?', c.params.id, c.user.id, cid);
  return { __status: 201, message: m };
});

// ======================= OFFERS =======================
const offerCols = `o.id, o.title, o.kind, o.percent, o.fixed_amount, o.max_discount, o.min_bill, o.plans, v.id AS venue_id, v.name AS venue, v.category, v.area, v.lat, v.lng, v.hours`;
async function liveOffers(db, box) {
  return all(db, `SELECT ${offerCols} FROM offers o JOIN venues v ON v.id = o.venue_id JOIN merchants m ON m.id = v.merchant_id
    WHERE o.status = 'live' AND v.active = 1 AND m.status = 'verified' AND o.valid_from <= ? AND o.valid_to >= ?
    AND v.lat BETWEEN ? AND ? AND v.lng BETWEEN ? AND ? LIMIT 500`, now(), now(), box.s, box.n, box.w, box.e);
}
function boxAround(p, r) { const dLat = r / 111320, dLng = r / (111320 * Math.cos(p.lat * Math.PI / 180)); return { s: p.lat - dLat, n: p.lat + dLat, w: p.lng - dLng, e: p.lng + dLng }; }
on('GET', '/offers', async c => {
  const sp = c.url.searchParams, lat = +sp.get('lat'), lng = +sp.get('lng');
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) fail(400, 'bad_location');
  const r = Math.min(Math.max(+sp.get('radius') || 10000, 100), 30000), p = { lat, lng };
  const cat = sp.get('category');
  const list = (await liveOffers(c.db, boxAround(p, r))).map(o => ({ ...o, distance_m: Math.round(distM(p, o)) }))
    .filter(o => o.distance_m <= r && (!cat || o.category === cat)).sort((a, b) => a.distance_m - b.distance_m);
  return { offers: list }; // the caller's location is used for this answer only and is not stored
});
on('GET', '/outings/:id/offers', async c => { // offers at the outing place and within 500 m
  const { o } = await outingFor(c, c.params.id);
  if (o.meet_lat == null) return { offers: [], reason: 'place_has_no_location' };
  const p = { lat: o.meet_lat, lng: o.meet_lng };
  const list = (await liveOffers(c.db, boxAround(p, 500))).map(x => ({ ...x, distance_m: Math.round(distM(p, x)) })).filter(x => x.distance_m <= 500).sort((a, b) => a.distance_m - b.distance_m);
  return { offers: list };
});

// ======================= QR: issue (member) and redeem (cashier) =======================
// Token text: VZ2.<jti>.<exp>.<sig>  — no name, phone or id of the person inside the QR.
const tokenSig = (env, jti, exp) => hmac(env.TOKEN_SECRET, 'qr:' + jti + ':' + exp);
on('POST', '/qr', async c => {
  await limit(c.db, 'qr:' + c.user.id, 40, 10 * 60000);
  const offer = await one(c.db, `SELECT o.*, v.merchant_id FROM offers o JOIN venues v ON v.id = o.venue_id WHERE o.id = ?`, String(c.body.offer_id || '')); if (!offer) fail(404, 'offer_not_found');
  const gid = String(c.body.group_id || ''); const ent = await entitlement(c.db, c.user.id, gid);
  if (!ent.ok) fail(403, ent.why);
  const why = offerOpen(offer, ent.plan, now()); if (why) fail(409, why);
  let outing = null;
  if (c.body.outing_id) {
    const o = await one(c.db, 'SELECT * FROM outings WHERE id = ? AND group_id = ?', String(c.body.outing_id), gid);
    if (!o || o.status !== 'open') fail(404, 'outing_not_found');
    if (o.venue_id !== offer.venue_id) fail(409, 'offer_not_at_outing_place');
    if (now() < o.starts_at - 2 * HOUR || now() > o.ends_at) fail(409, 'outing_not_now');
    const v = await one(c.db, "SELECT 1 FROM outing_votes WHERE outing_id = ? AND user_id = ? AND vote = 'yes'", o.id, c.user.id); if (!v) fail(409, 'raise_hand_first');
    outing = o.id;
  }
  const jti = randomId(), exp = now() + QR_TTL;
  await c.db.batch([ // a new QR retires this person's older unused QR for the same offer
    q(c.db, 'UPDATE qr_tokens SET expires_at = 0 WHERE user_id = ? AND offer_id = ? AND used_at IS NULL AND expires_at > 0', c.user.id, offer.id),
    q(c.db, 'INSERT INTO qr_tokens (jti, user_id, offer_id, group_id, outing_id, plan, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)', jti, c.user.id, offer.id, gid, outing, ent.plan, exp, now())
  ]);
  return { token: 'VZ2.' + jti + '.' + exp + '.' + await tokenSig(c.env, jti, exp), expires_at: exp };
});

on('POST', '/merchant/redeem', async c => {
  const m = String(c.body.token || '').match(/^VZ2\.([A-Za-z0-9_-]{10,40})\.(\d{13})\.([A-Za-z0-9_-]{40,50})$/);
  if (!m) fail(400, 'bad_token');
  const [, jti, expS, sig] = m, exp = +expS;
  if (!await hmacVerify(c.env.TOKEN_SECRET, 'qr:' + jti + ':' + exp, sig)) fail(400, 'bad_token');      // forged or edited
  if (exp < now()) fail(410, 'token_expired');
  const tk = await one(c.db, 'SELECT * FROM qr_tokens WHERE jti = ?', jti);
  if (!tk || tk.expires_at !== exp) fail(410, 'token_expired'); // retired early (new QR, removal, cancelled outing)
  if (tk.used_at) fail(409, 'token_used');
  const offer = await one(c.db, `SELECT o.*, v.merchant_id, v.id AS vid FROM offers o JOIN venues v ON v.id = o.venue_id WHERE o.id = ?`, tk.offer_id);
  await requireStaff(c, offer.merchant_id);                                   // a cashier of this merchant only
  const merch = await one(c.db, 'SELECT status FROM merchants WHERE id = ?', offer.merchant_id); if (merch.status !== 'verified') fail(403, 'merchant_not_verified');
  if (tk.user_id === c.user.id) fail(403, 'cannot_redeem_own_token');
  // check everything again at the till: the plan or membership may have changed since the QR was made
  const ent = await entitlement(c.db, tk.user_id, tk.group_id); if (!ent.ok) fail(403, ent.why);
  const why = offerOpen(offer, ent.plan, now()); if (why) fail(409, why);
  const bill = int(c.body.bill_amount, { min: 0, max: 100000000, field: 'bill_amount' });
  const dis = discountFor(offer, bill, c.body.item_value === undefined ? undefined : int(c.body.item_value, { min: 1, max: 100000000, field: 'item_value' }));
  if (dis.error) fail(400, dis.error);
  const month = monthKey(now()), ukey = usageKey(ent.plan, { groupId: tk.group_id, outingId: tk.outing_id, jti, userId: tk.user_id });
  const per = PLAN_RULES[ent.plan].perOfferPerMonth, id = randomId(), t = now();
  // quota and one-time use are checked inside the insert, so two tills scanning at once can't both pass
  const quota = ent.plan === 'family'
    ? `(EXISTS (SELECT 1 FROM redemptions WHERE usage_key = ? AND status = 'done') OR (SELECT count(DISTINCT usage_key) FROM redemptions WHERE group_id = ? AND offer_id = ? AND month = ? AND status = 'done') < ?)`
    : `(SELECT count(*) FROM redemptions WHERE user_id = ? AND offer_id = ? AND month = ? AND status = 'done') < ?`;
  const qa = ent.plan === 'family' ? [ukey, tk.group_id, offer.id, month, per] : [tk.user_id, offer.id, month, per];
  let res;
  try {
    res = await c.db.batch([
      q(c.db, `INSERT INTO redemptions (id, jti, user_id, group_id, outing_id, offer_id, venue_id, merchant_id, cashier_id, plan, usage_key, month, bill_amount, discount, created_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${quota}
          AND NOT EXISTS (SELECT 1 FROM redemptions WHERE usage_key = ? AND user_id = ? AND status = 'done')
          AND EXISTS (SELECT 1 FROM qr_tokens WHERE jti = ? AND used_at IS NULL AND expires_at >= ?)`,
        id, jti, tk.user_id, tk.group_id, tk.outing_id, offer.id, offer.vid, offer.merchant_id, c.user.id, ent.plan, ukey, month, bill, dis.discount, t, ...qa, ukey, tk.user_id, jti, t),
      q(c.db, 'UPDATE qr_tokens SET used_at = ? WHERE jti = ? AND used_at IS NULL AND EXISTS (SELECT 1 FROM redemptions WHERE jti = ?)', t, jti, jti)
    ]);
  } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'token_used'); throw e; }
  if (res[0].meta.changes === 0) {
    const used = await one(c.db, 'SELECT used_at FROM qr_tokens WHERE jti = ?', jti);
    fail(409, used.used_at ? 'token_used' : 'monthly_limit_reached');
  }
  await audit(c.db, c.user.id, 'redeem', id, { jti, discount: dis.discount });
  return { __status: 201, redemption: { id, discount: dis.discount, bill_amount: bill, plan: ent.plan } };
}, { idem: true });

on('POST', '/merchant/redemptions/:id/void', async c => { // a mistake at the till, same day only
  const r = await one(c.db, 'SELECT * FROM redemptions WHERE id = ?', c.params.id); if (!r) fail(404, 'not_found');
  await requireStaff(c, r.merchant_id, ['owner']);
  if (now() - r.created_at > DAY) fail(409, 'too_late_to_void');
  await run(c.db, "UPDATE redemptions SET status = 'voided' WHERE id = ? AND status = 'done'", r.id);
  await audit(c.db, c.user.id, 'redeem.void', r.id); return { status: 'voided' };
});

on('GET', '/me/savings', async c => {
  const rows = await all(c.db, `SELECT r.month, r.discount, r.bill_amount, r.created_at, r.outing_id, v.name AS venue FROM redemptions r JOIN venues v ON v.id = r.venue_id WHERE r.user_id = ? AND r.status = 'done' ORDER BY r.created_at DESC LIMIT 200`, c.user.id);
  const month = monthKey(now());
  return { this_month: rows.filter(r => r.month === month).reduce((a, r) => a + r.discount, 0), all_time: rows.reduce((a, r) => a + r.discount, 0), redemptions: rows };
});

// ======================= MERCHANTS =======================
on('POST', '/merchants', async c => {
  await limit(c.db, 'merchant:' + c.user.id, 3, DAY);
  const name = text(c.body.name, { max: 60, field: 'name' }), type = oneOf(c.body.type, ['restaurant', 'cafe', 'shop', 'park', 'play', 'other'], 'type');
  const phone = normPhone(c.body.phone); if (!phone) fail(400, 'bad_phone');
  const id = randomId();
  await c.db.batch([
    q(c.db, 'INSERT INTO merchants (id, name, type, phone, created_by, created_at) VALUES (?,?,?,?,?,?)', id, name, type, phone, c.user.id, now()),
    q(c.db, "INSERT INTO merchant_staff (merchant_id, user_id, role) VALUES (?, ?, 'owner')", id, c.user.id)
  ]);
  return { __status: 201, merchant: { id, status: 'pending' } };
}, { idem: true });
on('POST', '/admin/merchants/:id/verify', async c => {
  requireAdmin(c);
  const status = oneOf(c.body.status, ['verified', 'rejected', 'suspended'], 'status');
  const ch = await run(c.db, 'UPDATE merchants SET status = ?, verified_by = ?, verified_at = ? WHERE id = ?', status, c.user.id, now(), c.params.id);
  if (!ch) fail(404, 'not_found');
  if (status !== 'verified') await run(c.db, "UPDATE offers SET status = 'paused' WHERE status = 'live' AND venue_id IN (SELECT id FROM venues WHERE merchant_id = ?)", c.params.id);
  await audit(c.db, c.user.id, 'merchant.' + status, c.params.id); return { status };
});
on('POST', '/merchants/:id/staff', async c => {
  await requireStaff(c, c.params.id, ['owner']);
  const phone = normPhone(c.body.phone); if (!phone) fail(400, 'bad_phone');
  const u = await one(c.db, 'SELECT id FROM users WHERE phone = ?', phone); if (!u) fail(404, 'user_must_sign_up_first');
  await run(c.db, "INSERT OR REPLACE INTO merchant_staff (merchant_id, user_id, role) VALUES (?, ?, 'cashier')", c.params.id, u.id);
  return { added: true };
});
on('POST', '/merchants/:id/venues', async c => {
  await requireStaff(c, c.params.id, ['owner']);
  const b = c.body, id = randomId();
  await run(c.db, 'INSERT INTO venues (id, merchant_id, name, category, area, lat, lng, hours) VALUES (?,?,?,?,?,?,?,?)', id, c.params.id, text(b.name, { max: 60 }),
    oneOf(b.category, ['food', 'cafe', 'play', 'cinema', 'pool', 'fun'], 'category'), text(b.area, { max: 40 }), num(b.lat, { min: -90, max: 90 }), num(b.lng, { min: -180, max: 180 }), b.hours ? text(b.hours, { max: 60 }) : null);
  return { __status: 201, venue: { id } };
});
on('POST', '/merchants/:id/offers', async c => {
  await requireStaff(c, c.params.id, ['owner']);
  const b = c.body;
  const v = await one(c.db, 'SELECT id FROM venues WHERE id = ? AND merchant_id = ?', String(b.venue_id || ''), c.params.id); if (!v) fail(404, 'venue_not_found');
  const kind = oneOf(b.kind, ['bogo', 'percent', 'fixed'], 'kind');
  const pct = kind === 'percent' ? int(b.percent, { min: 1, max: 90, field: 'percent' }) : null;
  const fixed = kind === 'fixed' ? int(b.fixed_amount, { min: 1, max: 10000000, field: 'fixed_amount' }) : null;
  const plans = Array.isArray(b.plans) && b.plans.length ? b.plans.map(p => oneOf(p, ['family', 'friends'], 'plans')).join(',') : 'family,friends';
  const from = int(b.valid_from, { min: 0 }), to = int(b.valid_to, { min: from + 1 });
  const id = randomId();
  await run(c.db, `INSERT INTO offers (id, venue_id, title, kind, percent, fixed_amount, max_discount, min_bill, plans, days_mask, hour_from, hour_to, valid_from, valid_to, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft')`,
    id, v.id, text(b.title, { max: 80, field: 'title' }), kind, pct, fixed, int(b.max_discount, { min: 1, max: 10000000, field: 'max_discount' }), b.min_bill === undefined ? 0 : int(b.min_bill, { min: 0 }),
    plans, b.days_mask === undefined ? 127 : int(b.days_mask, { min: 1, max: 127 }), b.hour_from === undefined ? 0 : int(b.hour_from, { min: 0, max: 23 }), b.hour_to === undefined ? 24 : int(b.hour_to, { min: 1, max: 24 }), from, to);
  return { __status: 201, offer: { id, status: 'draft' } };
});
on('POST', '/merchants/:id/offers/:oid/status', async c => {
  await requireStaff(c, c.params.id, ['owner']);
  const st = oneOf(c.body.status, ['live', 'paused', 'ended'], 'status');
  const m = await one(c.db, 'SELECT status FROM merchants WHERE id = ?', c.params.id);
  if (st === 'live' && m.status !== 'verified') fail(403, 'merchant_not_verified');
  const ch = await run(c.db, 'UPDATE offers SET status = ?, version = version + 1 WHERE id = ? AND venue_id IN (SELECT id FROM venues WHERE merchant_id = ?)', st, c.params.oid, c.params.id);
  if (!ch) fail(404, 'offer_not_found'); return { status: st };
});
on('GET', '/merchants/:id/report', async c => {
  await requireStaff(c, c.params.id, ['owner']);
  const from = parseInt(c.url.searchParams.get('from') || '0', 10) || now() - 30 * DAY, to = parseInt(c.url.searchParams.get('to') || '0', 10) || now();
  const total = await one(c.db, `SELECT count(*) AS redemptions, count(DISTINCT user_id) AS customers, coalesce(sum(bill_amount),0) AS sales, coalesce(sum(discount),0) AS discounts
    FROM redemptions WHERE merchant_id = ? AND status = 'done' AND created_at BETWEEN ? AND ?`, c.params.id, from, to);
  const byOffer = await all(c.db, `SELECT o.title, count(*) AS redemptions, sum(r.discount) AS discounts, sum(r.bill_amount) AS sales FROM redemptions r JOIN offers o ON o.id = r.offer_id
    WHERE r.merchant_id = ? AND r.status = 'done' AND r.created_at BETWEEN ? AND ? GROUP BY o.id ORDER BY redemptions DESC`, c.params.id, from, to);
  return { total, by_offer: byOffer }; // counts only: no customer names or phones go to merchants
});

// ======================= SUBSCRIPTIONS AND PAYMENTS =======================
// Entitlement (subscriptions table) is separate from the payment rail. The client asks for a checkout;
// only a verified payment (signed webhook or a store receipt checked by the server) turns a plan on.
on('POST', '/subscriptions/checkout', async c => {
  const plan = oneOf(c.body.plan, ['family', 'friends'], 'plan'), period = oneOf(c.body.period, ['month', 'year'], 'period');
  const provider = oneOf(c.body.provider, ['zaincash', 'asiapay', 'apple', 'google'], 'provider');
  let gid = null;
  if (plan === 'family') {
    gid = String(c.body.group_id || ''); const m = await requireMember(c, gid, { roles: ['owner'] });
    if (m.kind !== 'family') fail(400, 'not_a_family');
  }
  const amount = PRICES[plan][period];
  const intent = randomId();
  await run(c.db, `INSERT INTO subscriptions (id, user_id, plan, group_id, period, status, provider, current_period_end, created_at, updated_at) VALUES (?,?,?,?,?,'expired',?,0,?,?)`,
    intent, c.user.id, plan, gid, period, provider, now(), now());
  return { __status: 201, checkout: { subscription_id: intent, amount, currency: 'IQD', provider } };
}, { idem: true });

async function applyPayment(c, { provider, txn, subscriptionId, amount, status, raw }) {
  const sub = await one(c.db, 'SELECT * FROM subscriptions WHERE id = ?', subscriptionId); if (!sub) fail(404, 'subscription_not_found');
  if (sub.provider !== provider) fail(400, 'provider_mismatch');
  if (status === 'paid' && amount !== PRICES[sub.plan][sub.period]) fail(400, 'amount_mismatch');      // the price comes from the server, never the client
  const ins = await run(c.db, 'INSERT OR IGNORE INTO payments (id, subscription_id, provider, provider_txn, amount, status, raw_hash, created_at) VALUES (?,?,?,?,?,?,?,?)',
    randomId(), sub.id, provider, txn, amount, status, await sha256(raw), now());
  if (!ins) return { duplicate: true };                                                              // same webhook twice: applied once
  if (status === 'paid') {
    // paid days already bought are carried over, so a family or person never pays twice for the same days
    const prev = await one(c.db, `SELECT max(current_period_end) AS e FROM subscriptions WHERE id <> ? AND plan = ? AND status IN ('active','grace','cancelled') AND current_period_end > ? AND ${sub.plan === 'family' ? 'group_id' : 'user_id'} = ?`,
      sub.id, sub.plan, now(), sub.plan === 'family' ? sub.group_id : sub.user_id);
    const base = Math.max(now(), sub.current_period_end || 0, prev && prev.e || 0), len = sub.period === 'year' ? 365 * DAY : 30 * DAY;
    await c.db.batch([
      q(c.db, "UPDATE subscriptions SET status = 'active', current_period_end = ?, updated_at = ? WHERE id = ?", base + len, now(), sub.id),
      q(c.db, `UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE id <> ? AND plan = ? AND status IN ('active','grace','cancelled') AND ${sub.plan === 'family' ? 'group_id' : 'user_id'} = ?`, now(), sub.id, sub.plan, sub.plan === 'family' ? sub.group_id : sub.user_id)
    ]);
  } else if (status === 'refunded') {
    await run(c.db, "UPDATE subscriptions SET status = 'expired', current_period_end = ?, updated_at = ? WHERE id = ?", now(), now(), sub.id);
  }
  await audit(c.db, null, 'payment.' + status, sub.id, { provider, txn });
  return { applied: true };
}
// wallet webhooks (Zain Cash, AsiaPay): HMAC signature over the raw body
on('POST', '/webhooks/:provider', async c => {
  const provider = oneOf(c.params.provider, ['zaincash', 'asiapay'], 'provider');
  const secret = provider === 'zaincash' ? c.env.ZAINCASH_SECRET : c.env.ASIAPAY_SECRET;
  const raw = JSON.stringify(c.body), sig = c.req.headers.get('x-signature') || '';
  if (!secret || !await hmacVerify(secret, raw, sig)) fail(401, 'bad_signature');
  const b = c.body;
  return applyPayment(c, { provider, txn: text(String(b.transaction_id || ''), { max: 80 }), subscriptionId: String(b.subscription_id || ''), amount: int(b.amount, { min: 0 }), status: oneOf(b.status, ['paid', 'refunded', 'failed']), raw });
}, { auth: false });
// App Store / Google Play: the app sends the receipt; the server checks it with the store (env.verifyStore) before anything turns on
on('POST', '/subscriptions/:id/store-receipt', async c => {
  const sub = await one(c.db, 'SELECT * FROM subscriptions WHERE id = ? AND user_id = ?', c.params.id, c.user.id); if (!sub) fail(404, 'subscription_not_found');
  if (!['apple', 'google'].includes(sub.provider) || !c.env.verifyStore) fail(400, 'store_not_configured');
  const r = await c.env.verifyStore(sub.provider, String(c.body.receipt || ''));
  if (!r || !r.valid) fail(402, 'receipt_invalid');
  return applyPayment(c, { provider: sub.provider, txn: r.transaction_id, subscriptionId: sub.id, amount: r.amount, status: 'paid', raw: String(c.body.receipt) });
});
on('POST', '/subscriptions/:id/cancel', async c => { // stops renewal; offers stay on until the paid period ends
  const sub = await one(c.db, 'SELECT * FROM subscriptions WHERE id = ? AND user_id = ?', c.params.id, c.user.id); if (!sub) fail(404, 'subscription_not_found');
  await run(c.db, "UPDATE subscriptions SET status = 'cancelled', updated_at = ? WHERE id = ?", now(), sub.id);
  return { active_until: sub.current_period_end };
});

export default { fetch: handle };
