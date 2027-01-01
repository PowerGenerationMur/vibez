import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
const sq = new DatabaseSync(':memory:');
sq.exec('CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, t INTEGER NOT NULL); CREATE INDEX docs_parent ON docs(parent, t);');
const D1 = { batch: async list => { const out = []; for (const st of list) out.push(await st.run()); return out; }, prepare: sql => { let args = []; const st = sq.prepare(sql); return { bind(...a) { args = a; return this; }, first: async () => st.get(...args) || null, run: async () => st.run(...args), all: async () => ({ results: st.all(...args) }) }; } };
const worker = (await import('../site/_worker.js')).default;
const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const VER = (html.match(/VZ_VERSION="([0-9a-f]+)"/) || [])[1]; let newVer = false;
const env = { DATA: D1, ASSETS: { fetch: async rq => new URL(rq.url).pathname === '/version.json' ? new Response(JSON.stringify({ v: newVer ? 'fresh123' : VER }), { headers: { 'content-type': 'application/json' } }) : new Response(html, { headers: { 'content-type': 'text/html' } }) } };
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
H.click(H.d.querySelector('[data-start="family"]')); H.d.getElementById('famName').value = 'عائلة أبو علي';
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
S.click(S.d.querySelector('#jRel button[data-r="ابن"]')); S.click(S.d.getElementById('jGo')); await sleep(1200);
ok(sq.prepare(`SELECT count(*) n FROM docs WHERE parent='fams/${code}/m'`).get().n === 2, 'second phone joined the same family');
await sleep(4600);
ok(/شواية/.test(S.d.getElementById('famBody').textContent), 'second phone sees the outing');
ok(/بانتظار موافقتك/.test(H.d.getElementById('famBody').textContent), 'head sees the join request within a few seconds');
ok(/يريد ينضم/.test(H.d.getElementById('banner').textContent), 'head gets a notification about the request');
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
S.click(S.d.querySelector('#homeTop .gchat')); await sleep(100);
ok(S.w.getComputedStyle(S.d.getElementById('mDM')).alignItems === 'stretch' && /هلا ابني/.test(S.d.getElementById('dmList').textContent), 'messages open as a full page with the chat list');
S.click(S.d.querySelector('#dmList [data-dm]')); await sleep(900);
ok(/هلا ابني/.test(S.d.getElementById('chList').textContent), 'son reads the private message');
S.d.getElementById('chIn').value = 'هلا بابا'; const sb2 = S.d.getElementById('chSend');
sb2.dispatchEvent(new S.w.Event('touchend', { bubbles: true, cancelable: true })); sb2.dispatchEvent(new S.w.MouseEvent('click', { bubbles: true })); await sleep(900);
ok(S.d.querySelectorAll('#chList .msg.me').length === 1, 'tap send on the phone: the reply shows once, right away');
ok(sq.prepare(`SELECT count(*) n FROM docs WHERE parent='${sq.prepare("SELECT path FROM docs WHERE parent='dm'").get().path}/c'`).get().n === 2, 'reply saved on the server');
await sleep(4600);
ok(/هلا بابا/.test(H.d.getElementById('chList').textContent), 'head sees the reply in the open chat within seconds');

const pid = pairRow.path.split('/')[1];
ok(await call(evil, 'GET', 'dm/' + pid) === 403 && (await worker.fetch(new Request('https://x/api/col?c=' + encodeURIComponent('dm/' + pid + '/c'), { headers: { 'x-vz-key': evil } }), env)).status === 403, 'a stranger cannot read a private chat');
const lst = await (await worker.fetch(new Request('https://x/api/col?c=dm', { headers: { 'x-vz-key': evil } }), env)).json();
ok(Array.isArray(lst.docs) && lst.docs.length === 0, 'a stranger\'s inbox is empty');
// phone code on WhatsApp (the WhatsApp call is faked here)
{
  let sentTo = '', sentCode = ''; const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (String(u).includes('graph.facebook.com')) { const b = JSON.parse(o.body); sentTo = b.to; sentCode = b.template.components[0].parameters[0].text; return new Response('{}', { status: 200 }); } return realFetch(u, o); };
  const envW = Object.assign({}, env, { WA_TOKEN: 't', WA_PHONE_ID: '1' }), key = 'c'.repeat(64);
  const post = async (path, body) => { const r = await worker.fetch(new Request('https://x/api/otp/' + path, { method: 'POST', headers: { 'x-vz-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) }), envW); return { status: r.status, j: await r.json() }; };
  ok((await (await worker.fetch(new Request('https://x/api/otp/status', { headers: { 'x-vz-key': key } }), env)).json()).ready === false, 'without WhatsApp settings the code is switched off');
  const s1 = await post('send', { phone: '07701234567' });
  ok(s1.status === 200 && sentTo === '9647701234567' && /^\d{6}$/.test(sentCode), 'code sent to the number on WhatsApp');
  ok((await post('send', { phone: '07701234567' })).status === 429, 'no second code within a minute');
  ok((await post('verify', { phone: '07701234567', code: sentCode === '000000' ? '111111' : '000000' })).j.error === 'wrong', 'wrong code refused');
  ok((await post('verify', { phone: '07701234567', code: sentCode })).status === 200, 'right code confirms the number');
  ok((await post('send', { phone: '12345' })).j.error === 'bad_phone', 'only Iraqi numbers');
  globalThis.fetch = realFetch;
}
// a new deploy reaches the phone: while typing, a one-tap update bar shows
newVer = true; S.d.getElementById('chIn').value = 'أكتب…'; S.w.dispatchEvent(new S.w.Event('focus')); await sleep(300);
ok(S.d.getElementById('updBar').classList.contains('on'), 'new version found: update bar shows while typing (no lost text)');
const vr = await worker.fetch(new Request('https://x/version.json'), env);
ok(vr.headers.get('cache-control') === 'no-store', 'version file is never cached');
const hr = await worker.fetch(new Request('https://x/'), env);
ok(/no-cache/.test(hr.headers.get('cache-control') || ''), 'the page is always checked for a newer copy');
ok(H.errors.length === 0 && S.errors.length === 0, 'no script errors ' + H.errors.concat(S.errors).join('|'));
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
