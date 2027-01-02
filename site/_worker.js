// ڤايبز on Cloudflare Pages: serves the app, and a small data store in D1 (binding DATA) at /api.
// Each phone gets a private device key; its user id is a hash of that key, so nobody can write as someone else.
const SEG = /^[A-Za-z0-9_-]{1,64}$/;
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const no = (why, status = 403) => json({ error: why }, status);
async function uidOf(key) {
  if (!/^[0-9a-f]{32,64}$/.test(key || '')) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vz:' + key)));
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
function parts(p) { const s = String(p || '').split('/'); return s.length && s.length <= 6 && s.every(x => SEG.test(x)) ? s : null; }
const parentOf = s => s.slice(0, -1).join('/');
async function row(db, path) { const r = await db.prepare('SELECT data FROM docs WHERE path = ?').bind(path).first(); return r ? JSON.parse(r.data) : null; }
async function isMember(db, code, uid) { return !!(await row(db, `fams/${code}/m/${uid}`)); }
/* an Explore shilla needs its چبير's yes: until then a member is waiting, sees the member list only, and cannot read or write the outing or chat */
const okOf = (fam, uid) => !!fam && (fam.owner === uid || !!(fam.ok && fam.ok[uid]));
async function inside(db, code, uid, anyState) {
  const fam = await row(db, `fams/${code}`); if (!fam) return false;
  if (anyState && !fam.ex) return true;
  if (!(await isMember(db, code, uid))) return false;
  return anyState || !fam.ex || okOf(fam, uid);
}
async function okCount(db, code, fam) {
  const ids = Object.keys(fam.ok || {}).filter(id => id !== fam.owner); let n = 1;
  for (const id of ids) if (await isMember(db, code, id)) n++;
  return n;
}
const inPair = (pair, uid) => { const p = String(pair).split('_'); return p.length === 2 && p[0] < p[1] && p.includes(uid); };
function canRead(s, uid) { if (s[0] === 'dm') return inPair(s[1], uid); return s[0] !== 'data' || s[2] === uid; }
function canList(s, uid) { if (s[0] === 'ex' || s[0] === 'exf' || s[0] === 'exp' || s[0] === 'exn') return s.length === 1; if (s[0] === 'dm') return s.length === 1 || (s.length === 3 && (s[2] === 'c' || s[2] === 'u') && inPair(s[1], uid)); return s.length === 3 && s[0] === 'fams' && ['m', 'o', 'u', 'c', 'k'].includes(s[2]); }
/* chat messages: the sender may edit or delete their own message for 15 minutes after it reached the server */
const EDIT_MS = 15 * 60 * 1000, HEAD_EDIT = new Set(['nick', 'rel', 'relH']);
/* a reaction changes nothing but the reacting person's own entry in re */
const canon = o => JSON.stringify(Object.keys(o || {}).sort().reduce((a, k) => (a[k] = o[k], a), {}));
const SRV = ['st', 't', 'name', 'color', 'ed'];
function reactOnly(cur, data, uid) {
  if (!cur || !data) return false; const a = Object.assign({}, cur), b = Object.assign({}, data);
  for (const k of SRV.concat(['re'])) { delete a[k]; delete b[k]; }
  if (canon(a) !== canon(b)) return false;
  const ra = cur.re || {}, rb = data.re || {}; if (typeof rb !== 'object' || Array.isArray(rb)) return false;
  for (const k of new Set(Object.keys(ra).concat(Object.keys(rb)))) { if (k === uid) { if (rb[k] !== undefined && (typeof rb[k] !== 'string' || rb[k].length > 8)) return false; } else if (ra[k] !== rb[k]) return false; }
  return true;
}
function msgOk(cur, data, uid, del) {
  if (!cur) return !del && !!data && data.by === uid && typeof data.text === 'string' && data.text.length > 0 && data.text.length <= 500 && (data.g === undefined || (typeof data.g === 'string' && data.g.length <= 12)) && JSON.stringify(data).length < 3000 && !data.re;
  if (!del && reactOnly(cur, data, uid)) return true;
  if (cur.by !== uid || !cur.st || Date.now() - cur.st > EDIT_MS) return false;
  if (del) return true;
  return data.by === uid && typeof data.text === 'string' && data.text.trim().length > 0 && data.text.length <= 500 && data.o === cur.o && data.g === cur.g;
}
const isMsg = s => s.length === 4 && s[2] === 'c' && (s[0] === 'dm' || s[0] === 'fams');
async function canWrite(db, s, uid, data, del) {
  const [a, b, c, d] = s;
  if (a === 'data') return s.length >= 3 && b === 'users' && c === uid;
  if (a === 'invites') return s.length === 2 && !del;
  if (a === 'exr') { if (s.length !== 2 || del || !data || data.by !== uid || typeof data.ex !== 'string' || b !== data.ex + '_' + uid || (await row(db, s.join('/')))) return false;
    const x = (await row(db, 'ex/' + data.ex)) || (await row(db, 'exf/' + data.ex)); return !!x && x.by !== uid; }
  /* exp: shared place names, exn: shared outing names. Anyone adds one, nobody changes or removes it, and no links or phone numbers */
  if (a === 'exp' || a === 'exn') return s.length === 2 && !del && !!data && typeof data.n === 'string' && data.n.trim().length > 1 && data.n.length <= 40 && !/https?:|www\.|\.(com|net|org|iq|me|io)\b|@|\d{7,}/i.test(data.n.replace(/[\s-]/g, '')) && !(await row(db, s.join('/')));
  if (a === 'ex' || a === 'exf') { /* public outings (ex: shilla tab, exf: family tab) on the Explore tab: anyone proposes, only the proposer changes or removes theirs */
    if (s.length !== 2) return false;
    const cur = await row(db, s.join('/'));
    if (del) return !!cur && cur.by === uid;
    if (cur) return cur.by === uid && data.by === uid && data.code === cur.code;
    if (!data || data.by !== uid || typeof data.title !== 'string' || !data.title.trim() || data.title.length > 40 || typeof data.code !== 'string' || !/^[A-Z0-9]{6}$/.test(data.code)) return false;
    if (!(data.max >= 2 && data.max <= 15) || typeof data.when !== 'number') return false;
    const f = await row(db, 'fams/' + data.code);
    return !!f && f.owner === uid && f.kind === 'friends' && f.ex === b && (f.exc || 'ex') === a;
  }
  if (a === 'dm') { if (!inPair(b, uid)) return false; if (s.length === 2) return !del; if (s.length === 4 && c === 'c') return msgOk(await row(db, s.join('/')), data, uid, del); if (s.length === 4 && c === 'u') return d === uid && (del || (!!data && typeof data === 'object' && JSON.stringify(data).length < 3000)); if (s.length === 4 && c === 'k') return d === uid && (del || (!!data && typeof data.st === 'string' && typeof data.cid === 'string' && JSON.stringify(data).length < 24000)); return false; }
  if (a !== 'fams') return false;
  const fam = await row(db, `fams/${b}`);
  if (s.length === 2) {
    if (!fam) return !del && data && data.owner === uid;
    if (fam.owner !== uid) {
      /* a group whose چبير is no longer in it (an older group, or a leave that went wrong): an accepted member takes it over, changing nothing else */
      if (del || !data || data.owner !== uid || (await isMember(db, b, fam.owner)) || !(await isMember(db, b, uid))) return false;
      if ((fam.kind !== 'friends' || fam.ex) && !(fam.ok && fam.ok[uid])) return false;
      for (const k of new Set(Object.keys(fam).concat(Object.keys(data)))) if (k !== 'owner' && k !== 'ok' && JSON.stringify(fam[k]) !== JSON.stringify(data[k])) return false;
      const ok0 = fam.ok || {}, ok1 = data.ok || {};
      return Object.keys(ok0).every(k => k in ok1) && Object.keys(ok1).every(k => k in ok0 || k === uid);
    }
    /* the group always has a چبير: it can only be deleted once nobody else is in it */
    if (del) return !(await db.prepare('SELECT 1 FROM docs WHERE parent = ? AND path != ? LIMIT 1').bind(`fams/${b}/m`, `fams/${b}/m/${uid}`).first());
    if (!data || typeof data.owner !== 'string') return false;
    /* handing over goes only to someone in the group, and in a family or a گشتات shilla only to someone already accepted */
    if (data.owner !== uid) { if (!(await isMember(db, b, data.owner))) return false; if ((fam.kind !== 'friends' || fam.ex) && !(fam.ok && fam.ok[data.owner])) return false; }
    if (fam.ex) { data.ex = fam.ex; data.cap = fam.cap; data.exc = fam.exc; const ids = Object.keys(data.ok || {}).filter(id => id !== data.owner); if (ids.length + 1 > Math.min(15, fam.cap || 15)) return false; }
    return true;
  }
  if (s.length !== 4 || !fam) return false;
  const owner = fam.owner === uid;
  if (c === 'm') {
    if (d === uid && !del && fam.kind === 'friends' && !(await row(db, s.join('/')))) {
      /* a shilla has room for 15, or fewer when its proposer set a smaller number; an Explore shilla counts only the people its چبير accepted, and takes a few requests beyond that */
      const cap = Math.min(15, fam.cap || 15), n = (await db.prepare('SELECT count(*) AS n FROM docs WHERE parent = ?').bind(`fams/${b}/m`).first()).n;
      if (fam.ex) return (await okCount(db, b, fam)) < cap && n < cap + 15;
      return n < cap;
    }
    /* the چبير can't walk out and leave the others without one: hand over first, or be the last one in */
    if (d === uid && del && owner) return !(await db.prepare('SELECT 1 FROM docs WHERE parent = ? AND path != ? LIMIT 1').bind(`fams/${b}/m`, s.join('/')).first());
    if (d === uid || (del && owner)) return true;
    if (!owner || del) return false;
    const cur = await row(db, s.join('/')); if (!cur) return false;
    /* the head may rename a member or change their relation, and nothing else */
    const keys = new Set(Object.keys(cur).concat(Object.keys(data)));
    for (const k of keys) if (!HEAD_EDIT.has(k) && JSON.stringify(cur[k]) !== JSON.stringify(data[k])) return false;
    return (data.nick === undefined || (typeof data.nick === 'string' && data.nick.length <= 40)) && (data.rel === undefined || (typeof data.rel === 'string' && data.rel.length <= 40));
  }
  if (!(await isMember(db, b, uid)) || (fam.ex && !okOf(fam, uid))) return false;
  const cur = await row(db, s.join('/'));
  if (c === 'o') return del ? !!cur && (cur.by === uid || owner) : (!cur ? data.by === uid : (cur.by === uid || owner));
  if (c === 'c') return (del && owner && !!cur) || msgOk(cur, data, uid, del);
  if (c === 'u') return !del && !cur;
  /* group call: each person writes only their own line (join state and the connection offers for the others) */
  if (c === 'k') return d === uid && (del || (!!data && typeof data.st === 'string' && typeof data.cid === 'string' && JSON.stringify(data).length < 90000));
  return false;
}
/* ---------- phone check by a one-time code on WhatsApp ----------
   Needs Pages variables WA_TOKEN (secret) and WA_PHONE_ID, and an approved authentication template (WA_TEMPLATE, default vibez_code). */
let otpTables = false;
async function otpInit(db) { if (otpTables) return; await db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS otp (phone TEXT PRIMARY KEY, h TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL, sent INTEGER NOT NULL, n INTEGER NOT NULL, win INTEGER NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS phones (uid TEXT PRIMARY KEY, phone TEXT NOT NULL, t INTEGER NOT NULL)')]); otpTables = true; }
const okIraqi = p => /^07\d{9}$/.test(p);
const intlOf = p => '964' + p.slice(1);
async function sha(t) { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))); return [...h].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function sendWhatsApp(env, phone, code) {
  const r = await fetch(`https://graph.facebook.com/v21.0/${env.WA_PHONE_ID}/messages`, { method: 'POST', headers: { authorization: 'Bearer ' + env.WA_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: intlOf(phone), type: 'template', template: { name: env.WA_TEMPLATE || 'vibez_code', language: { code: env.WA_LANG || 'ar' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: code }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }] } }) });
  return r.ok;
}
async function otp(req, env, db, uid, what) {
  const ready = !!(env.WA_TOKEN && env.WA_PHONE_ID);
  if (what === 'status') return json({ ready });
  if (req.method !== 'POST') return no('method', 405);
  if (!ready) return no('not_ready', 503);
  await otpInit(db);
  let b = {}; try { b = await req.json(); } catch { }
  const phone = String(b.phone || '').replace(/[^0-9]/g, '').replace(/^9647/, '07');
  if (!okIraqi(phone)) return no('bad_phone', 400);
  const now = Date.now(), cur = await db.prepare('SELECT * FROM otp WHERE phone = ?').bind(phone).first();
  if (what === 'send') {
    if (cur && now - cur.sent < 60000) return no('too_many', 429);
    const win = cur && now - cur.win < 3600000 ? cur.win : now, n = cur && cur.win === win ? cur.n + 1 : 1;
    if (n > 5) return no('too_many', 429);
    const a = new Uint32Array(1); crypto.getRandomValues(a); const code = String(a[0] % 1000000).padStart(6, '0');
    await db.prepare('INSERT INTO otp (phone, h, exp, tries, sent, n, win) VALUES (?, ?, ?, 0, ?, ?, ?) ON CONFLICT(phone) DO UPDATE SET h = excluded.h, exp = excluded.exp, tries = 0, sent = excluded.sent, n = excluded.n, win = excluded.win')
      .bind(phone, await sha(uid + ':' + phone + ':' + code), now + 600000, now, n, win).run();
    if (!(await sendWhatsApp(env, phone, code))) return no('send_failed', 502);
    return json({ ok: true });
  }
  if (what === 'verify') {
    const code = String(b.code || '').replace(/[^0-9]/g, '');
    if (!cur) return no('expired', 400);
    if (cur.exp < now) return no('expired', 400);
    if (cur.tries >= 5) return no('too_many', 429);
    if ((await sha(uid + ':' + phone + ':' + code)) !== cur.h) { await db.prepare('UPDATE otp SET tries = tries + 1 WHERE phone = ?').bind(phone).run(); return no('wrong', 400); }
    await db.batch([db.prepare('DELETE FROM otp WHERE phone = ?').bind(phone), db.prepare('INSERT INTO phones (uid, phone, t) VALUES (?, ?, ?) ON CONFLICT(uid) DO UPDATE SET phone = excluded.phone, t = excluded.t').bind(uid, phone, now)]);
    return json({ ok: true });
  }
  return no('not found', 404);
}
async function verifiedPhone(db, uid) { try { await otpInit(db); const r = await db.prepare('SELECT phone FROM phones WHERE uid = ?').bind(uid).first(); return r ? r.phone : ''; } catch { return ''; } }
/* ---------- Explore limits: keep fake or spam outings out (all checked here, whatever the app sends) ---------- */
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
let exTables = false; const seenUsers = new Set();
async function exInit(db) { if (exTables) return; await db.batch([
  db.prepare('CREATE TABLE IF NOT EXISTS users (uid TEXT PRIMARY KEY, t INTEGER NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS exlog (uid TEXT NOT NULL, t INTEGER NOT NULL, kind TEXT NOT NULL)')]); exTables = true; }
async function noteUser(db, uid) {
  if (seenUsers.has(uid)) return; seenUsers.add(uid);
  try { await exInit(db); if (await db.prepare('SELECT 1 AS x FROM users WHERE uid = ?').bind(uid).first()) return;
    const old = await row(db, `data/users/${uid}/main`); /* people who used the app before these limits count as old accounts */
    await db.prepare('INSERT OR IGNORE INTO users (uid, t) VALUES (?, ?)').bind(uid, old ? 0 : Date.now()).run(); } catch {}
}
const waOn = env => !!(env.WA_TOKEN && env.WA_PHONE_ID);
function badText(env, ...xs) {
  const banned = String(env.EX_BANNED || '').split(',').map(w => w.trim()).filter(Boolean);
  return xs.some(x => { const t = String(x || ''); return /https?:|www\.|\.(com|net|org|iq|me|io|ly)\b|@\w|t\.me/i.test(t) || /\d{7,}/.test(t.replace(/[\s\-–.]/g, '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))) || banned.some(w => t.includes(w)); });
}
async function reportsOn(db, id) { return (await db.prepare("SELECT count(*) AS n FROM docs WHERE parent = 'exr' AND path LIKE ?").bind('exr/' + id + '\_%').first()).n; }
async function hiddenCount(db, uid, since) {
  const rs = (await db.prepare("SELECT path, data FROM docs WHERE parent IN ('ex','exf') AND json_extract(data, '$.by') = ?").bind(uid).all()).results || []; let n = 0;
  for (const x of rs) { const d = JSON.parse(x.data); if ((d.t || 0) >= since && (await reportsOn(db, x.path.split('/')[1])) >= REPORTS_HIDE) n++; }
  return n;
}
const REPORTS_HIDE = 10;
async function exGate(db, env, uid, d) {
  await exInit(db); const now = Date.now();
  if (waOn(env) && !(await verifiedPhone(db, uid))) return 'phone';
  const u = await db.prepare('SELECT t FROM users WHERE uid = ?').bind(uid).first(), minAge = (env.EX_MIN_AGE_H === undefined ? 24 : +env.EX_MIN_AGE_H) * HOUR;
  if (!u || now - u.t < minAge) return 'age';
  if (!(d.when >= now + 55 * 60 * 1000 && d.when <= now + 30 * DAY)) return 'when';
  if (badText(env, d.title, d.note, d.place)) return 'text';
  if ((await hiddenCount(db, uid, now - 30 * DAY)) >= 2) return 'suspended';
  const mine = ((await db.prepare("SELECT data FROM docs WHERE parent IN ('ex','exf') AND json_extract(data, '$.by') = ?").bind(uid).all()).results || []).map(x => JSON.parse(x.data));
  const late = (await db.prepare("SELECT count(*) AS n FROM exlog WHERE uid = ? AND kind = 'late' AND t > ?").bind(uid, now - 30 * DAY).first()).n;
  if (mine.filter(x => x.when > now - 3 * HOUR).length >= (late >= 2 ? 1 : 2)) return 'open';
  if ((await db.prepare("SELECT count(*) AS n FROM exlog WHERE uid = ? AND kind = 'new' AND t > ?").bind(uid, now - DAY).first()).n >= 3) return 'day';
  const day = w => Math.floor((w + 3 * HOUR) / DAY), tn = String(d.title || '').trim().toLowerCase();
  if (mine.some(x => String(x.title || '').trim().toLowerCase() === tn && day(x.when) === day(d.when))) return 'dup';
  return '';
}
async function pendingCount(db, uid) {
  const rs = (await db.prepare('SELECT path FROM docs WHERE path LIKE ?').bind('fams/%/m/' + uid).all()).results || []; let n = 0;
  for (const x of rs) { const code = x.path.split('/')[1], f = await row(db, 'fams/' + code); if (f && f.ex && !okOf(f, uid)) n++; }
  return n;
}

/* ---------- web push: free phone notifications for messages, new outings and calls ---------- */
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ub64 = x => { let t = String(x).replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '='; return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };
const te = x => new TextEncoder().encode(x);
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
let pushTables = false, vapidC = null;
async function pushInit(db) { if (pushTables) return; await db.batch([db.prepare('CREATE TABLE IF NOT EXISTS sys (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
  db.prepare('CREATE TABLE IF NOT EXISTS push (ep TEXT PRIMARY KEY, uid TEXT NOT NULL, k TEXT NOT NULL, a TEXT NOT NULL, t INTEGER NOT NULL)')]); pushTables = true; }
async function vapid(db) {
  if (vapidC) return vapidC; await pushInit(db);
  let r = await db.prepare("SELECT v FROM sys WHERE k = 'vapid'").first();
  if (!r) { const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey), pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    await db.prepare("INSERT OR IGNORE INTO sys (k, v) VALUES ('vapid', ?)").bind(JSON.stringify({ jwk, pub })).run();
    r = await db.prepare("SELECT v FROM sys WHERE k = 'vapid'").first(); }
  const v = JSON.parse(r.v); v.key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']); return (vapidC = v);
}
async function hkdf(salt, ikm, info, len) { const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']); return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8)); }
async function pushBody(sub, text) { /* RFC 8291 aes128gcm */
  const ua = ub64(sub.k), auth = ub64(sub.a), kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)), uk = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uk }, kp.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te('WebPush: info\0'), ua, as), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, te('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, te('Content-Encoding: nonce\0'), 12) }, cek, cat(te(text), new Uint8Array([2]))));
  const hd = new Uint8Array(21); hd.set(salt, 0); new DataView(hd.buffer).setUint32(16, 4096); hd[20] = 65; return cat(hd, as, ct);
}
async function vjwt(v, aud) { const h = b64u(te(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))), c = b64u(te(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://vibez-2ru.pages.dev' })));
  return h + '.' + c + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, te(h + '.' + c))); }
async function pushTo(db, env, uids, msg) {
  uids = [...new Set(uids)].filter(Boolean).slice(0, 40); if (!uids.length) return 0; await pushInit(db);
  const rs = (await db.prepare(`SELECT ep, k, a FROM push WHERE uid IN (${uids.map(() => '?').join(',')})`).bind(...uids).all()).results || []; if (!rs.length) return 0;
  const v = await vapid(db), text = JSON.stringify(msg), send = env.PUSH_FETCH || fetch; let n = 0;
  await Promise.all(rs.map(async x => { try {
    const r = await send(x.ep, { method: 'POST', headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: msg.call ? '45' : '86400', urgency: 'high', authorization: 'vapid t=' + (await vjwt(v, new URL(x.ep).origin)) + ', k=' + v.pub }, body: await pushBody(x, text) });
    if (r.status === 404 || r.status === 410) await db.prepare('DELETE FROM push WHERE ep = ?').bind(x.ep).run(); else if (r.ok) n++; } catch (e) {} }));
  return n;
}
async function pushApi(req, db, uid, what) {
  if (what === 'key') return json({ key: (await vapid(db)).pub });
  if (req.method !== 'POST') return no('method', 405);
  let d = {}; try { d = await req.json(); } catch {}
  let ep; try { ep = new URL(String(d.endpoint || '')); } catch { return no('bad endpoint', 400); }
  if (ep.protocol !== 'https:' || !PUSH_HOSTS.test(ep.hostname) || ep.href.length > 800) return no('bad endpoint', 400);
  await pushInit(db);
  if (what === 'off') { await db.prepare('DELETE FROM push WHERE ep = ? AND uid = ?').bind(ep.href, uid).run(); return json({ ok: true }); }
  if (what !== 'sub') return no('not found', 404);
  const k = String((d.keys || {}).p256dh || ''), a = String((d.keys || {}).auth || '');
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(k) || !/^[A-Za-z0-9_-]{16,32}$/.test(a)) return no('bad keys', 400);
  await db.prepare('INSERT INTO push (ep, uid, k, a, t) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ep) DO UPDATE SET uid = excluded.uid, k = excluded.k, a = excluded.a, t = excluded.t').bind(ep.href, uid, k, a, Date.now()).run();
  await db.prepare('DELETE FROM push WHERE uid = ? AND ep NOT IN (SELECT ep FROM push WHERE uid = ? ORDER BY t DESC LIMIT 5)').bind(uid, uid).run();
  return json({ ok: true });
}
/* who hears about a write: the other person in a private chat, the group for group chat and new outings, the one being called */
async function pushFor(db, env, s, data, prev, uid) {
  const short = x => String(x || '').slice(0, 120);
  if (s[0] === 'dm' && s.length === 4 && s[2] === 'c' && !prev) { const other = s[1].split('_').find(x => x !== uid);
    const u = await row(db, 'dm/' + s[1] + '/u/' + other); if (u && u.mu && u.mu[data.g || '']) return 0; /* they muted this chat */
    if (data.bz) return pushTo(db, env, [other], { t: short(data.name) || 'ڤايبز', b: '📳 هزة', g: 'dm-' + s[1], u: '/' });
    return pushTo(db, env, [other], { t: short(data.name) || 'ڤايبز', b: short(data.text), g: 'dm-' + s[1], u: '/' }); }
  if (s[0] === 'dm' && s.length === 2 && data.ring && data.ring.by === uid && data.ring.st === 'ring' && (!prev || !prev.ring || prev.ring.cid !== data.ring.cid)) {
    const other = s[1].split('_').find(x => x !== uid);
    const u = await row(db, 'dm/' + s[1] + '/u/' + other); if (u && u.mc) return 0; /* they muted calls from this person */
    return pushTo(db, env, [other], { t: '📞 ' + (short(data.ring.name) || 'ڤايبز'), b: 'يتصل بيك بڤايبز', g: 'call-' + s[1], u: '/', call: s[1] }); }
  if (s[0] === 'fams' && s.length === 4 && (s[2] === 'c' || s[2] === 'o') && !prev) {
    const fam = await row(db, 'fams/' + s[1]); if (!fam) return 0;
    const rs = (await db.prepare('SELECT path FROM docs WHERE parent = ?').bind('fams/' + s[1] + '/m').all()).results || [];
    const ids = rs.map(x => x.path.split('/').pop()).filter(id => id !== uid && (!fam.ex || okOf(fam, id)));
    const gname = short(fam.name) || 'ڤايبز';
    if (s[2] === 'c') return pushTo(db, env, ids, { t: gname, b: (short(data.name) ? short(data.name) + ': ' : '') + short(data.text), g: 'fam-' + s[1], u: '/' });
    return pushTo(db, env, ids, { t: gname, b: 'طلعة جديدة: ' + short(data.place), g: 'out-' + s[1], u: '/' });
  }
  if (s[0] === 'fams' && s.length === 4 && s[2] === 'k' && s[3] === uid && data.st === 'in' && data.inv && typeof data.inv === 'object') {
    const old = (prev && prev.cid === data.cid && prev.inv) || {}, fresh = Object.keys(data.inv).filter(u => u !== uid && data.inv[u] !== old[u]).slice(0, 20);
    if (!fresh.length) return 0;
    const fam = await row(db, 'fams/' + s[1]); if (!fam) return 0;
    const ok = []; for (const u of fresh) if ((await isMember(db, s[1], u)) && (!fam.ex || okOf(fam, u))) ok.push(u);
    return pushTo(db, env, ok, { t: '📞 ' + (short(data.name) || 'ڤايبز'), b: 'يتصل بيك بمكالمة ' + (fam.kind === 'friends' ? 'الشلة' : 'العائلة'), g: 'gcall-' + s[1], u: '/', call: 'g' + s[1] });
  }
  return 0;
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) {
      const r = await env.ASSETS.fetch(req), p = url.pathname;
      if (p === '/' || p.endsWith('.html') || p === '/version.json' || p === '/sw.js' || p === '/manifest.webmanifest') {
        const h = new Headers(r.headers); h.set('cache-control', p === '/version.json' ? 'no-store' : 'no-cache, must-revalidate'); return new Response(r.body, { status: r.status, headers: h });
      }
      return r;
    }
    const db = env.DATA; if (!db) return no('no database', 503);
    const uid = await uidOf(req.headers.get('x-vz-key')); if (!uid) return no('no key', 401);
    await noteUser(db, uid);
    if (url.pathname === '/api/me') return json({ id: uid });
    if (url.pathname === '/api/excheck' && req.method === 'POST') { let d = {}; try { d = await req.json(); } catch {} const why = await exGate(db, env, uid, d || {}); return why ? json({ error: why }, 429) : json({ ok: true }); }
    if (url.pathname.startsWith('/api/otp/')) return otp(req, env, db, uid, url.pathname.slice(9));
    if (url.pathname.startsWith('/api/push/')) return pushApi(req, db, uid, url.pathname.slice(10));
    if (url.pathname === '/api/doc') {
      const s = parts(url.searchParams.get('p')); if (!s || s.length % 2) return no('bad path', 400);
      const path = s.join('/');
      if (req.method === 'GET') { if (!canRead(s, uid)) return no('not yours');
        if (s[0] === 'fams' && s.length === 4 && s[3] !== uid && !(await inside(db, s[1], uid, s[2] === 'm'))) return no('members only'); const d = await row(db, path); return json({ exists: !!d, data: d }); }
      if (req.method === 'PUT') {
        const txt = await req.text(); if (txt.length > 160000) return no('too big', 413);
        let data; try { data = JSON.parse(txt); } catch { return no('bad json', 400); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return no('bad data', 400);
        if ((s[0] === 'ex' || s[0] === 'exf') && s.length === 2 && !(await row(db, path))) { const why = await exGate(db, env, uid, data); if (why) return json({ error: why }, 429); }
        if (s[0] === 'fams' && s.length === 4 && s[2] === 'm' && s[3] === uid && !(await row(db, path))) { const f = await row(db, 'fams/' + s[1]);
          if (f && f.ex) { if ((await pendingCount(db, uid)) >= 5) return json({ error: 'pending' }, 429); } }
        if (!(await canWrite(db, s, uid, data, false))) return no('not allowed');
        if (s[0] === 'ex' || s[0] === 'exf') { delete data.n; delete data.mine; delete data.wait; }
        if (isMsg(s)) { const cur = await row(db, path); if (cur) { const ro = reactOnly(cur, data, uid); data.st = cur.st; data.t = cur.t; data.name = cur.name; data.color = cur.color; if (ro) { if (cur.ed) data.ed = cur.ed; else delete data.ed; data.text = cur.text; } else { data.ed = Date.now(); if (cur.re) data.re = cur.re; else delete data.re; } } else { data.st = Date.now(); delete data.ed; } }
        if (s[0] === 'fams' && s[2] === 'm' && s[3] === uid) { const cur = await row(db, path); delete data.own; if (cur && cur.nick) data.nick = cur.nick; else delete data.nick; if (cur && cur.relH) { data.rel = cur.rel; data.relH = true; } else delete data.relH; }
        /* only the owner is چبير: nobody's relation may say چبير (or head of the family) */
        if (s[0] === 'fams' && s[2] === 'm' && data && typeof data.rel === 'string' && /^\s*(چبير|جبير|رب الأسرة|رب الاسرة)/.test(data.rel)) data.rel = '';
        if (s[0] === 'fams' && s[2] === 'm' && s[3] === uid && data.phoneV) { if (!data.phone || (await verifiedPhone(db, uid)) !== String(data.phone).replace(/[^0-9]/g, '').replace(/^9647/, '07')) { data.phoneV = false; } }
        const prev = await row(db, path), wasNew = (s[0] === 'ex' || s[0] === 'exf') && s.length === 2 && !prev;
        await db.prepare('INSERT INTO docs (path, parent, data, t) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, t = excluded.t').bind(path, parentOf(s), JSON.stringify(data), Date.now()).run();
        if (wasNew) { await exInit(db); await db.prepare("INSERT INTO exlog (uid, t, kind) VALUES (?, ?, 'new')").bind(uid, Date.now()).run(); }
        const pj = pushFor(db, env, s, data, prev, uid).catch(() => 0); if (ctx && ctx.waitUntil) ctx.waitUntil(pj); else await pj;
        return json({ ok: true });
      }
      if (req.method === 'DELETE') {
        if (!(await canWrite(db, s, uid, null, true))) return no('not allowed');
        if ((s[0] === 'ex' || s[0] === 'exf') && s.length === 2) { const cur = await row(db, path); /* a cancel under 3 hours before, with others accepted, counts against the proposer */
          if (cur && cur.when - Date.now() < 3 * HOUR && cur.when > Date.now()) { const f = await row(db, 'fams/' + cur.code); if (f && Object.keys(f.ok || {}).length) { await exInit(db); await db.prepare("INSERT INTO exlog (uid, t, kind) VALUES (?, ?, 'late')").bind(uid, Date.now()).run(); } } }
        await db.prepare('DELETE FROM docs WHERE path = ?').bind(path).run();
        /* the last one out, or the چبير deleting an empty group, takes the whole group with them */
        if (s[0] === 'fams' && (s.length === 2 || (s.length === 4 && s[2] === 'm'))) { const code = s[1];
          const left = await db.prepare('SELECT 1 FROM docs WHERE parent = ? LIMIT 1').bind(`fams/${code}/m`).first();
          if (!left) await db.prepare('DELETE FROM docs WHERE path = ? OR path LIKE ?').bind(`fams/${code}`, `fams/${code}/%`).run(); }
        return json({ ok: true });
      }
      return no('method', 405);
    }
    if (url.pathname === '/api/col' && req.method === 'GET') {
      const s = parts(url.searchParams.get('c')); if (!s || !canList(s, uid)) return no('not allowed');
      if (s[0] === 'fams' && !(await inside(db, s[1], uid, s[2] === 'm'))) return no('members only');
      if (s[0] === 'exp' || s[0] === 'exn') { const rs = (await db.prepare("SELECT data FROM docs WHERE parent = ? ORDER BY t DESC LIMIT 300").bind(s[0]).all()).results || []; return json({ docs: rs.map((x, i) => ({ id: String(i), data: JSON.parse(x.data) })) }); }
      if (s[0] === 'ex' || s[0] === 'exf') {
        const now = Date.now(), rs = (await db.prepare("SELECT path, data FROM docs WHERE parent = ? ORDER BY t DESC LIMIT 200").bind(s[0]).all()).results || [], out = [];
        for (const x of rs) { const d = JSON.parse(x.data); if (!(d.when > now - 3 * 3600 * 1000)) continue;
          const id = x.path.split('/').pop(); if ((await reportsOn(db, id)) >= REPORTS_HIDE && d.by !== uid) continue;
          d.rep = !!(await row(db, 'exr/' + id + '_' + uid));
          const f = await row(db, 'fams/' + d.code); if (!f) continue;
          d.n = await okCount(db, d.code, f);
          d.mine = (await row(db, 'fams/' + d.code + '/m/' + uid)) ? (okOf(f, uid) ? 'in' : 'wait') : '';
          if (f.owner === uid) d.wait = (await db.prepare('SELECT count(*) AS n FROM docs WHERE parent = ?').bind('fams/' + d.code + '/m').first()).n - d.n;
          out.push({ id: x.path.split('/').pop(), data: d }); }
        out.sort((a, b) => a.data.when - b.data.when);
        return json({ docs: out });
      }
      const r = s.length === 1 ? await db.prepare("SELECT path, data FROM docs WHERE parent = 'dm' AND (path LIKE ? OR path LIKE ?) ORDER BY t DESC LIMIT 200").bind('dm/' + uid + '%', 'dm/%' + uid).all()
        : await db.prepare('SELECT path, data FROM docs WHERE parent = ? ORDER BY t DESC LIMIT 400').bind(s.join('/')).all();
      return json({ docs: (r.results || []).filter(x => s.length > 1 || inPair(x.path.split('/')[1], uid)).map(x => ({ id: x.path.split('/').pop(), data: JSON.parse(x.data) })) });
    }
    return no('not found', 404);
  }
};
