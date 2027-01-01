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
function canList(s, uid) { if (s[0] === 'ex' || s[0] === 'exf' || s[0] === 'exp') return s.length === 1; if (s[0] === 'dm') return s.length === 1 || (s.length === 3 && s[2] === 'c' && inPair(s[1], uid)); return s.length === 3 && s[0] === 'fams' && ['m', 'o', 'u', 'c'].includes(s[2]); }
/* chat messages: the sender may edit or delete their own message for 15 minutes after it reached the server */
const EDIT_MS = 15 * 60 * 1000, HEAD_EDIT = new Set(['nick', 'rel', 'relH']);
function msgOk(cur, data, uid, del) {
  if (!cur) return !del && !!data && data.by === uid && typeof data.text === 'string' && data.text.length > 0 && data.text.length <= 500;
  if (cur.by !== uid || !cur.st || Date.now() - cur.st > EDIT_MS) return false;
  if (del) return true;
  return data.by === uid && typeof data.text === 'string' && data.text.trim().length > 0 && data.text.length <= 500 && data.o === cur.o;
}
const isMsg = s => s.length === 4 && s[2] === 'c' && (s[0] === 'dm' || s[0] === 'fams');
async function canWrite(db, s, uid, data, del) {
  const [a, b, c, d] = s;
  if (a === 'data') return s.length >= 3 && b === 'users' && c === uid;
  if (a === 'invites') return s.length === 2 && !del;
  if (a === 'exp') return s.length === 2 && !del && !!data && typeof data.n === 'string' && data.n.trim().length > 1 && data.n.length <= 40 && !(await row(db, s.join('/')));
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
  if (a === 'dm') { if (!inPair(b, uid)) return false; if (s.length === 2) return !del; if (s.length === 4 && c === 'c') return msgOk(await row(db, s.join('/')), data, uid, del); return false; }
  if (a !== 'fams') return false;
  const fam = await row(db, `fams/${b}`);
  if (s.length === 2) {
    if (!fam) return !del && data && data.owner === uid;
    if (fam.owner !== uid) return false;
    if (del) return true;
    if (!data || typeof data.owner !== 'string') return false;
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
  if (c === 'c') return msgOk(cur, data, uid, del);
  if (c === 'u') return !del && !cur;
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
export default {
  async fetch(req, env) {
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
    if (url.pathname === '/api/me') return json({ id: uid });
    if (url.pathname.startsWith('/api/otp/')) return otp(req, env, db, uid, url.pathname.slice(9));
    if (url.pathname === '/api/doc') {
      const s = parts(url.searchParams.get('p')); if (!s || s.length % 2) return no('bad path', 400);
      const path = s.join('/');
      if (req.method === 'GET') { if (!canRead(s, uid)) return no('not yours');
        if (s[0] === 'fams' && s.length === 4 && s[3] !== uid && !(await inside(db, s[1], uid, s[2] === 'm'))) return no('members only'); const d = await row(db, path); return json({ exists: !!d, data: d }); }
      if (req.method === 'PUT') {
        const txt = await req.text(); if (txt.length > 160000) return no('too big', 413);
        let data; try { data = JSON.parse(txt); } catch { return no('bad json', 400); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return no('bad data', 400);
        if (!(await canWrite(db, s, uid, data, false))) return no('not allowed');
        if (s[0] === 'ex' || s[0] === 'exf') { delete data.n; delete data.mine; delete data.wait; }
        if (isMsg(s)) { const cur = await row(db, path); if (cur) { data.st = cur.st; data.t = cur.t; data.name = cur.name; data.color = cur.color; data.ed = Date.now(); } else { data.st = Date.now(); delete data.ed; } }
        if (s[0] === 'fams' && s[2] === 'm' && s[3] === uid) { const cur = await row(db, path); delete data.own; if (cur && cur.nick) data.nick = cur.nick; else delete data.nick; if (cur && cur.relH) { data.rel = cur.rel; data.relH = true; } else delete data.relH; }
        if (s[0] === 'fams' && s[2] === 'm' && s[3] === uid && data.phoneV) { if (!data.phone || (await verifiedPhone(db, uid)) !== String(data.phone).replace(/[^0-9]/g, '').replace(/^9647/, '07')) { data.phoneV = false; } }
        await db.prepare('INSERT INTO docs (path, parent, data, t) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, t = excluded.t').bind(path, parentOf(s), JSON.stringify(data), Date.now()).run();
        return json({ ok: true });
      }
      if (req.method === 'DELETE') {
        if (!(await canWrite(db, s, uid, null, true))) return no('not allowed');
        await db.prepare('DELETE FROM docs WHERE path = ?').bind(path).run(); return json({ ok: true });
      }
      return no('method', 405);
    }
    if (url.pathname === '/api/col' && req.method === 'GET') {
      const s = parts(url.searchParams.get('c')); if (!s || !canList(s, uid)) return no('not allowed');
      if (s[0] === 'fams' && !(await inside(db, s[1], uid, s[2] === 'm'))) return no('members only');
      if (s[0] === 'exp') { const rs = (await db.prepare("SELECT data FROM docs WHERE parent = 'exp' ORDER BY t DESC LIMIT 300").all()).results || []; return json({ docs: rs.map((x, i) => ({ id: String(i), data: JSON.parse(x.data) })) }); }
      if (s[0] === 'ex' || s[0] === 'exf') {
        const now = Date.now(), rs = (await db.prepare("SELECT path, data FROM docs WHERE parent = ? ORDER BY t DESC LIMIT 200").bind(s[0]).all()).results || [], out = [];
        for (const x of rs) { const d = JSON.parse(x.data); if (!(d.when > now - 3 * 3600 * 1000)) continue;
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
