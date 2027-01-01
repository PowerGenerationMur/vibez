import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
const sq = new DatabaseSync(':memory:');
sq.exec('CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, t INTEGER NOT NULL); CREATE INDEX docs_parent ON docs(parent, t);');
const D1 = { prepare: sql => { let args = []; const st = sq.prepare(sql); return { bind(...a) { args = a; return this; }, first: async () => st.get(...args) || null, run: async () => st.run(...args), all: async () => ({ results: st.all(...args) }) }; } };
const worker = (await import('../site/_worker.js')).default;
const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const env = { DATA: D1, ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }) } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function open(name) {
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://vibez.pages.dev/', virtualConsole: vc,
    beforeParse(w) { w.fetch = async (u, o = {}) => { const r = await worker.fetch(new Request(new URL(u, 'https://vibez.pages.dev/'), { method: o.method || 'GET', headers: o.headers, body: o.body }), env); return { ok: r.ok, status: r.status, json: () => r.json() }; };
      w.crypto.getRandomValues = a => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; }; w.scrollTo = () => {}; } });
  await sleep(600);
  const d = dom.window.document, w = dom.window, click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  d.getElementById('oName').value = name; click(d.getElementById('onbGo')); await sleep(300);
  return { w, d, click, errors };
}
const H = await open('أبو علي');
ok(H.d.getElementById('mStart').classList.contains('on'), 'outside Claude: app boots, start choice shows');
H.click(H.d.querySelector('[data-start="family"]')); H.d.getElementById('famName').value = 'عائلة أبو علي'; H.d.getElementById('famFull').value = 'مرتضى علي حسين';
H.click(H.d.querySelector('[data-act="mkFam"]')); await sleep(800);
const code = sq.prepare("SELECT path FROM docs WHERE path LIKE 'fams/%' AND parent='fams'").get()?.path.split('/')[1];
ok(!!code && /عائلة أبو علي/.test(H.d.getElementById('homeTop').textContent), 'family created on the server: ' + code);
// outing
H.click(H.d.querySelector('#famBody [data-act="newOut"]')); H.d.getElementById('oPlace').value = 'شواية'; H.d.getElementById('oPlace').dispatchEvent(new H.w.Event('input'));
H.click(H.d.querySelector('#oSug button[data-i="0"]')); H.click(H.d.querySelector('#oDay button[data-d="1"]')); H.click(H.d.getElementById('oGo')); await sleep(800);
ok(sq.prepare(`SELECT count(*) n FROM docs WHERE parent='fams/${code}/o'`).get().n === 1, 'outing saved on the server');
// second phone joins
const S = await open('علي');
S.click(S.d.querySelector('[data-start="code"]')); S.d.getElementById('famCode').value = code; S.click(S.d.querySelector('[data-act="joinFam"]')); await sleep(800);
S.d.getElementById('jFull').value = 'علي مرتضى علي'; S.click(S.d.querySelector('#jRel button[data-r="ابن"]')); S.click(S.d.getElementById('jGo')); await sleep(1200);
ok(sq.prepare(`SELECT count(*) n FROM docs WHERE parent='fams/${code}/m'`).get().n === 2, 'second phone joined the same family');
await sleep(4600);
ok(/شواية/.test(S.d.getElementById('famBody').textContent), 'second phone sees the outing');
ok(/بانتظار موافقتك/.test(H.d.getElementById('famBody').textContent), 'head sees the join request within a few seconds');
// security
const call = async (key, m, path, body) => (await worker.fetch(new Request('https://x/api/doc?p=' + encodeURIComponent(path), { method: m, headers: { 'x-vz-key': key }, body }), env)).status;
const evil = 'ab'.repeat(32);
ok(await call(evil, 'PUT', 'fams/' + code, JSON.stringify({ owner: 'x', name: 'hacked' })) === 403, 'stranger cannot take over a family');
ok(await call(evil, 'DELETE', 'fams/' + code + '/o/' + sq.prepare(`SELECT path FROM docs WHERE parent='fams/${code}/o'`).get().path.split('/').pop()) === 403, 'stranger cannot delete an outing');
ok(await call(evil, 'GET', 'data/users/' + 'someone' + '/main') === 403, 'no reading another person\'s saved state');
ok((await worker.fetch(new Request('https://x/api/col?c=invites', { headers: { 'x-vz-key': evil } }), env)).status === 403, 'invites cannot be listed');
ok((await worker.fetch(new Request('https://x/api/doc?p=fams/' + code), env)).status === 401, 'no key, no data');
// private chat between the two phones
const meH = await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': 'a'.repeat(64) } }), env)).json();
H.click(H.d.querySelector('#homeTop .gchat')); await sleep(100);
const sb = [...H.d.querySelectorAll('#dmList [data-dm]')].find(b => /علي/.test(b.textContent));
ok(!!sb, 'head sees the son in private chats');
H.click(sb); H.d.getElementById('chIn').value = 'هلا ابني'; H.click(H.d.getElementById('chSend')); await sleep(900);
const pairRow = sq.prepare("SELECT path FROM docs WHERE parent='dm'").get();
ok(!!pairRow && sq.prepare(`SELECT count(*) n FROM docs WHERE parent='${pairRow.path}/c'`).get().n === 1, 'private message saved on the server');
await sleep(4600);
ok(/1/.test(S.d.getElementById('homeTop').textContent), 'son sees an unread private chat');
const pid = pairRow.path.split('/')[1];
ok(await call(evil, 'GET', 'dm/' + pid) === 403 && (await worker.fetch(new Request('https://x/api/col?c=' + encodeURIComponent('dm/' + pid + '/c'), { headers: { 'x-vz-key': evil } }), env)).status === 403, 'a stranger cannot read a private chat');
const lst = await (await worker.fetch(new Request('https://x/api/col?c=dm', { headers: { 'x-vz-key': evil } }), env)).json();
ok(Array.isArray(lst.docs) && lst.docs.length === 0, 'a stranger\'s inbox is empty');
ok(H.errors.length === 0 && S.errors.length === 0, 'no script errors ' + H.errors.concat(S.errors).join('|'));
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
