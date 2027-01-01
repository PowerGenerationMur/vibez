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
// edit and delete own messages (15 minutes, checked by the server)
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const meId0 = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kH } }), env)).json()).id;
  const mrow = () => sq.prepare(`SELECT path, data FROM docs WHERE parent='${pairRow.path}/c'`).all().filter(r => JSON.parse(r.data).by === meId0);
  const first = mrow()[0], mp = first.path, md = JSON.parse(first.data);
  ok(typeof md.st === 'number' && Math.abs(md.st - Date.now()) < 60000, 'server stamps when the message arrived');
  const hold = async el => { el.dispatchEvent(new H.w.MouseEvent('mousedown', { bubbles: true, clientX: 5, clientY: 5 })); await sleep(700); el.dispatchEvent(new H.w.MouseEvent('mouseup', { bubbles: true })); };
  await hold(H.d.querySelector('#chList .msg.me p')); H.click(H.d.querySelector('#msgPop [data-medit]')); await sleep(100);
  H.d.getElementById('chIn').value = 'هلا ابني شلونك'; H.click(H.d.getElementById('chSend')); await sleep(600);
  const ed = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get(mp).data);
  ok(ed.text === 'هلا ابني شلونك' && ed.ed && ed.st === md.st && ed.t === md.t, 'head edits the message on the server, time kept');
  ok(await call(kS, 'PUT', mp, JSON.stringify(Object.assign({}, ed, { by: S.w.__id, text: 'x' }))) === 403 && await call(kS, 'DELETE', mp) === 403, 'the other person cannot edit or delete it');
  await sleep(4600);
  ok(/هلا ابني شلونك/.test(S.d.getElementById('chList').textContent) && /معدّلة/.test(S.d.getElementById('chList').textContent) && ![...S.d.querySelectorAll('#chList .msg[data-mid]')].some(x => /شلونك/.test(x.textContent)), 'second phone sees the edit, marked edited, with no edit buttons');
  H.d.getElementById('chIn').value = 'غلط'; H.click(H.d.getElementById('chSend')); await sleep(600);
  ok(mrow().length === 2, 'second message saved');
  const bubbles = [...H.d.querySelectorAll('#chList .msg.me')]; await hold(bubbles[1].querySelector('p')); H.click(H.d.querySelector('#msgPop [data-mdel]')); await sleep(600);
  ok(mrow().length === 1, 'delete removes it from the server');
  await sleep(4600);
  ok(!/غلط/.test(S.d.getElementById('chList').textContent) && S.d.querySelectorAll('#chList .msg').length === 2, 'gone from the other phone too, with no trace');
  const meta = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get(pairRow.path).data);
  ok(meta.last && meta.last.x !== 'غلط', 'inbox preview drops the deleted message');
  // the window
  const old = Object.assign({}, ed); old.st = Date.now() - 16 * 60 * 1000; sq.prepare('UPDATE docs SET data = ? WHERE path = ?').run(JSON.stringify(old), mp);
  ok(await call(kH, 'PUT', mp, JSON.stringify(Object.assign({}, old, { text: 'late edit' }))) === 403 && await call(kH, 'DELETE', mp) === 403, 'after 15 minutes the server refuses edit and delete');
  const meId = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kH } }), env)).json()).id;
  ok(await call(kH, 'PUT', 'dm/' + pid + '/c/forged1', JSON.stringify({ by: 'someoneelse', text: 'hi', t: Date.now() })) === 403, 'nobody can send as someone else');
  const fp = 'fams/' + code + '/c/e2emsg1';
  ok(await call(kH, 'PUT', fp, JSON.stringify({ by: meId, text: 'نطلع 7', t: Date.now(), o: 'x' })) === 200 && await call(kH, 'PUT', fp, JSON.stringify({ by: meId, text: 'نطلع 8', t: Date.now(), o: 'x' })) === 200 && await call(kS, 'DELETE', fp) === 403 && await call(kH, 'DELETE', fp) === 200, 'outing chat: sender edits and deletes, others cannot');
}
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
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const meId = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kH } }), env)).json()).id;
  H.click(H.d.querySelector('[data-act="chatClose"]')); H.d.getElementById('mDM').classList.remove('on');
  // the head renames a member, changes their relation, and removes them
  const sId = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kS } }), env)).json()).id;
  H.click(H.d.querySelector('#homeTop [data-act="group"]')); await sleep(100);
  H.click(H.d.querySelector('#grBody [data-edm="' + sId + '"]'));
  ok(H.d.getElementById('mEdm').classList.contains('on'), 'head opens the member');
  H.d.getElementById('edmName').value = 'علاوي'; H.d.getElementById('edmRel').value = 'ابني الچبير'; H.click(H.d.querySelector('[data-act="edmSave"]')); await sleep(600);
  const sm = () => JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + code + '/m/' + sId).data);
  ok(sm().nick === 'علاوي' && sm().rel === 'ابني الچبير' && sm().name === 'علي', 'head renamed the member and set the relation on the server');
  const mine = sm(); delete mine.nick; mine.rel = 'ابن'; mine.rel = 'غير';
  ok(await call(kS, 'PUT', 'fams/' + code + '/m/' + sId, JSON.stringify(mine)) === 200 && sm().nick === 'علاوي' && sm().rel === 'ابني الچبير', 'the member saving their own record keeps the head\'s name and relation');
  const hm = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + code + '/m/' + meId).data);
  ok(await call(kS, 'PUT', 'fams/' + code + '/m/' + meId, JSON.stringify(Object.assign({}, hm, { nick: 'x' }))) === 403, 'a member cannot rename the head');
  ok(await call(kH, 'PUT', 'fams/' + code + '/m/' + sId, JSON.stringify(Object.assign({}, sm(), { phoneV: true, plan: 'friends' }))) === 403, 'the head can only change the name and relation');
  await sleep(4600);
  ok(/علاوي/.test(S.d.body.textContent + H.d.getElementById('grBody').textContent), 'the new name shows');
  H.click(H.d.querySelector('[data-act="grClose"]')); H.click(H.d.querySelector('#homeTop [data-act="group"]')); await sleep(50);
  H.click(H.d.querySelector('#grBody [data-edm="' + sId + '"]'));
  H.click(H.d.querySelector('#edmBody [data-rm="' + sId + '"]')); await sleep(300);
  ok(!!sq.prepare('SELECT 1 FROM docs WHERE path = ?').get('fams/' + code + '/m/' + sId), 'removal waits for a second tap');
  H.click(H.d.querySelector('#edmBody [data-rm="' + sId + '"]')); await sleep(600);
  ok(!sq.prepare('SELECT 1 FROM docs WHERE path = ?').get('fams/' + code + '/m/' + sId), 'head removed the member on the server');
  await sleep(4600);
  ok(/شال عضويتك/.test(S.d.getElementById('banner').textContent), 'the removed member gets told with a notification');
}
// reopening the app (a refresh) shows the last cards straight away, before the server answers
{
  await sleep(600);
  const saved = {}; for (let i = 0; i < H.w.localStorage.length; i++) { const k = H.w.localStorage.key(i); saved[k] = H.w.localStorage.getItem(k); }
  const vc = new VirtualConsole();
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://vibez.pages.dev/', virtualConsole: vc,
    beforeParse(w) { for (const k in saved) w.localStorage.setItem(k, saved[k]); w.fetch = () => new Promise(() => {}); w.scrollTo = () => {}; } });
  const fb = dom.window.document.getElementById('famBody').textContent, top = dom.window.document.getElementById('homeTop').textContent;
  ok(/شواية/.test(fb) && !/جاري التحميل/.test(fb) && /عائلة أبو علي/.test(top) && dom.window.document.querySelectorAll('#homeTop .stack .av').length >= 1, 'refresh with the server not answered yet: cards and faces show at once, nothing blank');
  dom.window.close();
}
// Explore: an outing open to anyone; joining makes a shilla named after it, up to the number the proposer set
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const idOf = async k => (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': k } }), env)).json()).id;
  H.click(H.d.querySelector('nav button[data-v="explore"]')); await sleep(300);
  ok(H.d.getElementById('v-explore').classList.contains('on') && /ماكو طلعات/.test(H.d.getElementById('exList').textContent), 'explore tab opens, empty at first');
  H.click(H.d.querySelector('#v-explore [data-act="exNew"]')); ok(H.d.getElementById('mEx').classList.contains('on'), 'propose sheet opens');
  H.click(H.d.querySelector('#exType [data-ext="padel"]')); H.d.getElementById('exTitle').value = 'بادل الجمعة'; H.d.getElementById('exPlace').value = 'ملعب المنصور';
  H.click(H.d.querySelector('#exDay [data-exd="1"]')); H.click(H.d.querySelector('#exMax [data-exm="4"]')); H.click(H.d.getElementById('exGo')); await sleep(1500);
  const exr = sq.prepare("SELECT path, data FROM docs WHERE parent = 'ex'").get(); const ex = exr && JSON.parse(exr.data);
  ok(!!ex && ex.title === 'بادل الجمعة' && ex.max === 4 && ex.type === 'padel', 'the outing is published on explore');
  const fam = ex && JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + ex.code).data);
  ok(!!fam && fam.kind === 'friends' && fam.name === 'بادل الجمعة' && fam.owner === await idOf(kH) && fam.cap === 4, 'a shilla named after it, the proposer owns it');
  ok(/بادل الجمعة/.test(H.d.getElementById('homeTop').textContent) && /ملعب المنصور/.test(H.d.getElementById('famBody').textContent), 'proposer lands in the new shilla with the outing card');
  // the other phone joins
  S.click(S.d.querySelector('nav button[data-v="explore"]')); await sleep(900);
  ok(/بادل الجمعة/.test(S.d.getElementById('exList').textContent) && /باقي 3 من 4/.test(S.d.getElementById('exList').textContent), 'another phone sees it with the spots left');
  S.click(S.d.querySelector('#exList [data-exj]')); await sleep(1500);
  const sid = await idOf(kS);
  ok(!!sq.prepare('SELECT 1 FROM docs WHERE path = ?').get('fams/' + ex.code + '/m/' + sid), 'joining adds them to the shilla on the server');
  const smem = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + ex.code + '/m/' + sid).data);
  ok(smem.hands && smem.hands[ex.oid] === 'y' && /بادل الجمعة/.test(S.d.getElementById('homeTop').textContent), 'they land in the shilla with their hand raised for the outing');
  S.click(S.d.querySelector('#famBody .next [data-chat]')); await sleep(200);
  ok(S.d.getElementById('mChat').classList.contains('on') && /بادل الجمعة/.test(S.d.getElementById('chTitle').textContent), 'the shilla chat for the outing opens');
  S.click(S.d.querySelector('[data-act="chatClose"]'));
  // the limit
  const put = async (k, id) => call(k, 'PUT', 'fams/' + ex.code + '/m/' + id, JSON.stringify({ name: 'x', hands: {}, t: Date.now() }));
  const k3 = 'd'.repeat(64), k4 = 'e'.repeat(64), k5 = 'f'.repeat(64);
  ok(await put(k3, await idOf(k3)) === 200 && await put(k4, await idOf(k4)) === 200, 'room for the 3rd and 4th');
  ok(await put(k5, await idOf(k5)) === 403, 'a 5th is refused by the server when it is full');
  const lst = await (await worker.fetch(new Request('https://x/api/col?c=ex', { headers: { 'x-vz-key': k5 } }), env)).json();
  ok(lst.docs.length === 1 && lst.docs[0].data.n === 4, 'the list counts the people in it');
  S.click(S.d.querySelector('nav button[data-v="home"]')); S.click(S.d.querySelector('nav button[data-v="explore"]')); await sleep(900);
  ok(/افتح الشلة/.test(S.d.getElementById('exList').textContent), 'a member sees "open the shilla" instead of join');
  const exPath = exr.path;
  ok(await call(kS, 'DELETE', exPath) === 403, 'only the proposer can take it down');
  ok(await call(kS, 'PUT', 'ex/forged1', JSON.stringify({ by: sid, title: 'x', code: ex.code, max: 4, when: Date.now() + 9e6 })) === 403, 'nobody can publish someone else\'s shilla');
  ok(await call(kH, 'DELETE', exPath) === 200, 'the proposer can take it down');
}
ok(H.errors.length === 0 && S.errors.length === 0, 'no script errors ' + H.errors.concat(S.errors).join('|'));
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
