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
const inPair = (pair, uid) => { const p = String(pair).split('_'); return p.length === 2 && p[0] < p[1] && p.includes(uid); };
function canRead(s, uid) { if (s[0] === 'dm') return inPair(s[1], uid); return s[0] !== 'data' || s[2] === uid; }
function canList(s, uid) { if (s[0] === 'dm') return s.length === 1 || (s.length === 3 && s[2] === 'c' && inPair(s[1], uid)); return s.length === 3 && s[0] === 'fams' && ['m', 'o', 'u', 'c'].includes(s[2]); }
async function canWrite(db, s, uid, data, del) {
  const [a, b, c, d] = s;
  if (a === 'data') return s.length >= 3 && b === 'users' && c === uid;
  if (a === 'invites') return s.length === 2 && !del;
  if (a === 'dm') { if (del || !inPair(b, uid)) return false; if (s.length === 2) return true; if (s.length === 4 && c === 'c') return data.by === uid && !(await row(db, s.join('/'))); return false; }
  if (a !== 'fams') return false;
  const fam = await row(db, `fams/${b}`);
  if (s.length === 2) return fam ? fam.owner === uid && (del || (data && typeof data.owner === 'string')) : !del && data && data.owner === uid;
  if (s.length !== 4 || !fam) return false;
  const owner = fam.owner === uid;
  if (c === 'm') return d === uid || (del && owner);
  if (!(await isMember(db, b, uid))) return false;
  const cur = await row(db, s.join('/'));
  if (c === 'o') return del ? !!cur && (cur.by === uid || owner) : (!cur ? data.by === uid : (cur.by === uid || owner));
  if (c === 'c' || c === 'u') return !del && !cur;
  return false;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const db = env.DATA; if (!db) return no('no database', 503);
    const uid = await uidOf(req.headers.get('x-vz-key')); if (!uid) return no('no key', 401);
    if (url.pathname === '/api/me') return json({ id: uid });
    if (url.pathname === '/api/doc') {
      const s = parts(url.searchParams.get('p')); if (!s || s.length % 2) return no('bad path', 400);
      const path = s.join('/');
      if (req.method === 'GET') { if (!canRead(s, uid)) return no('not yours'); const d = await row(db, path); return json({ exists: !!d, data: d }); }
      if (req.method === 'PUT') {
        const txt = await req.text(); if (txt.length > 160000) return no('too big', 413);
        let data; try { data = JSON.parse(txt); } catch { return no('bad json', 400); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return no('bad data', 400);
        if (!(await canWrite(db, s, uid, data, false))) return no('not allowed');
        await db.prepare('INSERT INTO docs (path, parent, data, t) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, t = excluded.t').bind(path, parentOf(s), txt, Date.now()).run();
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
      const r = s.length === 1 ? await db.prepare("SELECT path, data FROM docs WHERE parent = 'dm' AND (path LIKE ? OR path LIKE ?) ORDER BY t DESC LIMIT 200").bind('dm/' + uid + '%', 'dm/%' + uid).all()
        : await db.prepare('SELECT path, data FROM docs WHERE parent = ? ORDER BY t DESC LIMIT 400').bind(s.join('/')).all();
      return json({ docs: (r.results || []).filter(x => s.length > 1 || inPair(x.path.split('/')[1], uid)).map(x => ({ id: x.path.split('/').pop(), data: JSON.parse(x.data) })) });
    }
    return no('not found', 404);
  }
};
