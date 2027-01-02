import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
const sq = new DatabaseSync(':memory:');
sq.exec('CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, t INTEGER NOT NULL); CREATE INDEX docs_parent ON docs(parent, t);');
const D1 = { batch: async list => { const out = []; for (const st of list) out.push(await st.run()); return out; }, prepare: sql => { let args = []; const st = sq.prepare(sql); return { bind(...a) { args = a; return this; }, first: async () => st.get(...args) || null, run: async () => st.run(...args), all: async () => ({ results: st.all(...args) }) }; } };
const worker = (await import('../site-v4/_worker.js')).default;
const html = fs.readFileSync(new URL('../site-v4/index.html', import.meta.url), 'utf8');
const VER = (html.match(/VZ_VERSION="([0-9a-f]+)"/) || [])[1]; let newVer = false;
const env = { EX_MIN_AGE_H: '0', DATA: D1, ASSETS: { fetch: async rq => new URL(rq.url).pathname === '/version.json' ? new Response(JSON.stringify({ v: newVer ? 'fresh123' : VER }), { headers: { 'content-type': 'application/json' } }) : new Response(html, { headers: { 'content-type': 'text/html' } }) } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function open(name) {
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://vibez.pages.dev/', virtualConsole: vc,
    beforeParse(w) { w.fetch = async (u, o = {}) => { const r = await worker.fetch(new Request(new URL(u, 'https://vibez.pages.dev/'), { method: o.method || 'GET', headers: o.headers, body: o.body }), env); return { ok: r.ok, status: r.status, json: () => r.json() }; };
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); }; w.HTMLMediaElement.prototype.pause = function () {};
      const trk = () => ({ enabled: true, stop() {}, kind: 'audio' }); const stream = () => { const t = trk(); return { getTracks: () => [t], getAudioTracks: () => [t] }; };
      w.navigator.mediaDevices = { getUserMedia: async () => stream() };
      w.RTCPeerConnection = class { constructor() { this.iceGatheringState = 'complete'; this.connectionState = 'new'; this.localDescription = null; this.remoteDescription = null; }
        addTrack() {} addEventListener() {} close() { this.connectionState = 'closed'; }
        async createOffer() { return { type: 'offer', sdp: 'v=0 offer ' + Math.random() }; } async createAnswer() { return { type: 'answer', sdp: 'v=0 answer ' + Math.random() }; }
        async setLocalDescription(d) { this.localDescription = d; this._up(); } async setRemoteDescription(d) { this.remoteDescription = d; this._up(); }
        _up() { if (this.localDescription && this.remoteDescription && this.connectionState !== 'connected') { this.connectionState = 'connected'; setTimeout(() => { this.onconnectionstatechange && this.onconnectionstatechange(); this.ontrack && this.ontrack({ streams: [stream()] }); }, 5); } } };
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
H.click(H.d.querySelector('#famBody [data-act="newOut"]'));
{ const sl = H.d.getElementById('oPlaceSel'), op = [...sl.options].find(o => o.textContent.includes('شواية')); sl.value = op.value; sl.dispatchEvent(new H.w.Event('change'));
  const d1 = new Date(); d1.setDate(d1.getDate() + 1); H.d.getElementById('oDate').value = d1.getFullYear() + '-' + String(d1.getMonth() + 1).padStart(2, '0') + '-' + String(d1.getDate()).padStart(2, '0'); }
H.click(H.d.getElementById('oGo')); await sleep(800);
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
// calls inside the app: one to one, then the whole family together
{
  const sId = S.w.vzCall.me(), hId = H.w.vzCall.me(), kS0 = S.w.localStorage.getItem('vibez.key');
  ok(!H.d.querySelector('a[href^="tel:"]') && !H.d.getElementById('cTel') && H.d.querySelectorAll('[id="mCall"]').length === 1, 'no normal phone call option left, one call screen only');
  H.w.vzCall.startCall(sId); await sleep(600);
  ok(H.d.getElementById('mCall').classList.contains('on') && /يرن|يتصل/.test(H.d.getElementById('cSt').textContent), 'caller sees the call ringing');
  ok(H.w.getComputedStyle(H.d.getElementById('mCall')).zIndex === '60', 'the call screen sits in front of every other sheet');
  await sleep(4600);
  ok(S.d.getElementById('mCall').classList.contains('on') && /يتصل بيك/.test(S.d.getElementById('cSt').textContent) && !!S.d.querySelector('#cBtns [data-act="callAns"]'), 'the other phone rings with answer and decline');
  S.click(S.d.querySelector('#cBtns [data-act="callAns"]')); await sleep(2600);
  ok(/^\d\d:\d\d$/.test(H.d.getElementById('cSt').textContent) && /^\d\d:\d\d$/.test(S.d.getElementById('cSt').textContent), 'answered: both phones connected and the timer runs');
  { const sinks = []; S.w.HTMLMediaElement.prototype.setSinkId = async function (id) { sinks.push(id); };
    S.w.navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'audiooutput', deviceId: 'ear1', label: 'Earpiece' }, { kind: 'audiooutput', deviceId: 'spk1', label: 'Speakerphone' }];
    ok(/أذن/.test(S.d.querySelector('#cBtns [data-act="callSpk"]')?.textContent || ''), 'in a call: the speaker button shows the earpiece first');
    S.click(S.d.querySelector('#cBtns [data-act="callSpk"]')); await sleep(300);
    ok(sinks.includes('spk1') && /سبيكر/.test(S.d.querySelector('#cBtns [data-act="callSpk"]').textContent), 'tap: the sound moves to the loudspeaker');
    S.click(S.d.querySelector('#cBtns [data-act="callSpk"]')); await sleep(300);
    ok(sinks[sinks.length - 1] === 'ear1' && /أذن/.test(S.d.querySelector('#cBtns [data-act="callSpk"]').textContent), 'tap again: back to the earpiece'); }
  S.click(S.d.querySelector('#cBtns [data-act="callEnd"]')); await sleep(2600);
  ok(!S.d.getElementById('mCall').classList.contains('on') && !H.d.getElementById('mCall').classList.contains('on'), 'hanging up ends it on both phones');
  // group call: pick who to call, they ring, anyone adds more during the call
  const T = await open('زهراء');
  T.click(T.d.querySelector('[data-start="code"]')); T.d.getElementById('famCode').value = code; T.click(T.d.querySelector('[data-act="joinFam"]')); await sleep(800);
  T.click(T.d.querySelector('#jRel button[data-r="بنت"]') || T.d.querySelector('#jRel button')); T.click(T.d.getElementById('jGo')); await sleep(1500);
  const tId = T.w.vzCall.me();
  await sleep(4600); H.w.render(); await sleep(100);
  ok(!!H.d.querySelector('#homeTop [data-act="grpCall"]'), 'home bar has a group call button');
  H.click(H.d.querySelector('#homeTop [data-act="grpCall"]')); await sleep(200);
  ok(!H.w.vzCall.gc() && H.d.querySelectorAll('#cBtns .gcpick button').length === 2 && /اتصل \(2\)/.test(H.d.getElementById('cBtns').textContent), 'the call button asks first: pick who to call, everyone picked');
  H.click(H.d.querySelector('#cBtns [data-act="gcPickT"][data-u="' + tId + '"]')); await sleep(50);
  ok(/اتصل \(1\)/.test(H.d.getElementById('cBtns').textContent), 'untick one person');
  H.click(H.d.querySelector('#cBtns [data-act="gcPickGo"]')); await sleep(800);
  const gk = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + code + '/k/' + hId).data);
  ok(gk.st === 'in' && gk.inv && gk.inv[sId] && !gk.inv[tId], 'call started and only the picked person invited');
  ok(/يرن/.test(H.d.getElementById('cSt').textContent), 'caller sees who is ringing');
  await sleep(4700);
  ok(S.d.getElementById('mCall').classList.contains('on') && /يتصل بيك/.test(S.d.getElementById('cName').textContent) && /بالمكالمة: أبو علي/.test(S.d.getElementById('cSt').textContent) && !!S.d.querySelector('[data-act="gcAns"]') && !!S.d.querySelector('[data-act="gcNo"]'), 'invited phone rings, shows who is in the call, with answer and decline');
  ok(!T.d.getElementById('mCall').classList.contains('on'), 'someone not picked does not ring');
  S.click(S.d.querySelector('#cBtns [data-act="gcAns"]')); await sleep(5200);
  ok(/2 بالمكالمة/.test(H.d.getElementById('cSt').textContent) && /2 بالمكالمة/.test(S.d.getElementById('cSt').textContent) && /علي/.test(H.d.getElementById('cSt').textContent), 'both in the call, names listed');
  S.click(S.d.querySelector('#cBtns [data-act="gcAdd"]')); await sleep(100);
  ok(S.d.querySelectorAll('#cBtns .gcpick button').length === 1, 'during the call anyone can add the rest');
  S.click(S.d.querySelector('#cBtns [data-act="gcPickT"]')); S.click(S.d.querySelector('#cBtns [data-act="gcPickGo"]')); await sleep(5200);
  ok(T.d.getElementById('mCall').classList.contains('on') && /بالمكالمة/.test(T.d.getElementById('cSt').textContent), 'the added person rings');
  T.click(T.d.querySelector('#cBtns [data-act="gcNo"]')); await sleep(3500);
  ok(/رفض/.test(H.d.getElementById('cSt').textContent), 'a decline shows in the call');
  ok((await worker.fetch(new Request('https://x/api/doc?p=' + encodeURIComponent('fams/' + code + '/k/' + hId), { method: 'PUT', headers: { 'x-vz-key': kS0 }, body: JSON.stringify({ st: 'in', cid: 'x' }) }), env)).status === 403, 'nobody writes another person\'s call line');
  S.click(S.d.querySelector('#cBtns [data-act="gcLeave"]')); await sleep(3500);
  ok(!S.d.getElementById('mCall').classList.contains('on') && /تنتظر/.test(H.d.getElementById('cSt').textContent), 'leaving drops that person only');
  H.click(H.d.querySelector('#cBtns [data-act="gcLeave"]')); await sleep(300);
  ok(T.errors.length === 0, 'third phone: no script errors ' + T.errors.join('|'));
  ok(JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + code + '/k/' + hId).data).st === 'out', 'leaving is saved');
}
// security
const call = async (key, m, path, body) => (await worker.fetch(new Request('https://x/api/doc?p=' + encodeURIComponent(path), { method: m, headers: { 'x-vz-key': key }, body }), env)).status;
const evil = 'ab'.repeat(32);
ok(await call(evil, 'PUT', 'fams/' + code, JSON.stringify({ owner: 'x', name: 'hacked' })) === 403, 'stranger cannot take over a family');
ok(await call(evil, 'DELETE', 'fams/' + code + '/o/' + sq.prepare(`SELECT path FROM docs WHERE parent='fams/${code}/o'`).get().path.split('/').pop()) === 403, 'stranger cannot delete an outing');
ok(await call(evil, 'GET', 'data/users/' + 'someone' + '/main') === 403, 'no reading another person\'s saved state');

// the group always has a چبير
{
  const kA = 'c1'.repeat(32), kB = 'd2'.repeat(32), G = 'OWNR77';
  const idOf = async k => (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': k } }), env)).json()).id;
  const iA = await idOf(kA), iB = await idOf(kB), mem = n => JSON.stringify({ name: n, hands: {}, st: {} });
  ok(await call(kA, 'PUT', 'fams/' + G, JSON.stringify({ name: 'عائلة', kind: 'family', owner: iA, ok: {} })) === 200 && await call(kA, 'PUT', 'fams/' + G + '/m/' + iA, mem('A')) === 200 && await call(kB, 'PUT', 'fams/' + G + '/m/' + iB, mem('B')) === 200, 'owner: family with a head and one waiting member');
  ok(await call(kA, 'DELETE', 'fams/' + G + '/m/' + iA) === 403, 'owner: head cannot walk out while others are in');
  ok(await call(kB, 'PUT', 'fams/' + G + '/m/' + iB, JSON.stringify({ name: 'B', rel: 'چبير العائلة', hands: {}, st: {} })) === 200 && JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + G + '/m/' + iB).data).rel === '', 'owner: a member cannot call themselves چبير');
  ok(await call(kA, 'DELETE', 'fams/' + G) === 403, 'owner: head cannot delete the family while others are in');
  ok(await call(kA, 'PUT', 'fams/' + G, JSON.stringify({ name: 'عائلة', kind: 'family', owner: iB, ok: {} })) === 403, 'owner: cannot hand over to someone still waiting');
  ok(await call(kA, 'PUT', 'fams/' + G, JSON.stringify({ name: 'عائلة', kind: 'family', owner: 'ghost', ok: { ghost: 1 } })) === 403, 'owner: cannot hand over to someone not in the family');
  ok(await call(kA, 'PUT', 'fams/' + G, JSON.stringify({ name: 'عائلة', kind: 'family', owner: iA, ok: { [iB]: 1 } })) === 200 && await call(kA, 'PUT', 'fams/' + G, JSON.stringify({ name: 'عائلة', kind: 'family', owner: iB, ok: { [iB]: 1 } })) === 200, 'owner: hand over to an accepted member works');
  ok(await call(kA, 'DELETE', 'fams/' + G + '/m/' + iA) === 200 && JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + G).data).owner === iB, 'owner: old head leaves, the family keeps its new head');
  ok(await call(kB, 'PUT', 'fams/' + G + '/o/x1', JSON.stringify({ by: iB, title: 'طلعة' })) === 200 && await call(kB, 'DELETE', 'fams/' + G + '/m/' + iB) === 200, 'owner: the last one can leave');
  ok(!sq.prepare("SELECT 1 FROM docs WHERE path = ? OR path LIKE ?").get('fams/' + G, 'fams/' + G + '/%'), 'owner: the last one out takes the empty family and its outings with them');
}
// a group left without its چبير (older data) gets one back; the چبير has the last word in the group chat
{
  const kA = 'e3'.repeat(32), kB = 'f4'.repeat(32), kC = 'a5'.repeat(32), G = 'ORPH88';
  const idOf = async k => (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': k } }), env)).json()).id;
  const iA = await idOf(kA), iB = await idOf(kB), iC = await idOf(kC), mem = n => JSON.stringify({ name: n, hands: {}, st: {} });
  const fam = (o, ok) => JSON.stringify({ name: 'بيت', kind: 'family', owner: o, ok });
  await call(kA, 'PUT', 'fams/' + G, fam(iA, { [iB]: 1, [iC]: 2 })); await call(kA, 'PUT', 'fams/' + G + '/m/' + iA, mem('A')); await call(kB, 'PUT', 'fams/' + G + '/m/' + iB, mem('B')); await call(kC, 'PUT', 'fams/' + G + '/m/' + iC, mem('C'));
  ok(await call(kB, 'PUT', 'fams/' + G, fam(iB, { [iB]: 1, [iC]: 2 })) === 403, 'orphan: nobody takes over while the چبير is still in');
  sq.prepare('DELETE FROM docs WHERE path = ?').run('fams/' + G + '/m/' + iA);
  ok(await call(kB, 'PUT', 'fams/' + G, JSON.stringify({ name: 'غير', kind: 'family', owner: iB, ok: { [iB]: 1, [iC]: 2 } })) === 403, 'orphan: taking over cannot change anything else');
  ok(await call(kB, 'PUT', 'fams/' + G, fam(iB, { [iB]: 1, [iC]: 2 })) === 200, 'orphan: an accepted member takes over once the چبير is gone');
  ok(await call(kC, 'PUT', 'fams/' + G, fam(iC, { [iB]: 1, [iC]: 2 })) === 403, 'orphan: a second one cannot grab it after');
  ok(await call(kC, 'PUT', 'fams/' + G + '/c/m1', JSON.stringify({ by: iC, text: 'هلا', t: Date.now(), st: Date.now() })) === 200, 'head chat: a member writes in the group chat');
  ok(await call(kC, 'PUT', 'fams/' + G + '/c/m2', JSON.stringify({ by: iC, text: 'ثاني', t: Date.now(), st: Date.now() })) === 200 && await call(kB, 'DELETE', 'fams/' + G + '/c/m1') === 200, 'head chat: the چبير can take any message away');
  await call(kB, 'PUT', 'fams/' + G + '/c/m3', JSON.stringify({ by: iB, text: 'من الچبير', t: Date.now(), st: Date.now() }));
  ok(await call(kC, 'DELETE', 'fams/' + G + '/c/m3') === 403, 'head chat: a member cannot take away someone else\'s message');
}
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
  ok(/هلا ابني شلونك/.test(S.d.getElementById('chList').textContent) && /معدّلة/.test(S.d.getElementById('chList').textContent) && (() => { const b = [...S.d.querySelectorAll('#chList .msg[data-mid]')].find(x => /شلونك/.test(x.textContent)); if (!b) return false; S.w.document.dispatchEvent && b.dispatchEvent(new S.w.MouseEvent('contextmenu', {bubbles: true})); const p = S.d.getElementById('msgPop'); const ok = !p.hidden && !p.querySelector('[data-medit]') && !!p.querySelector('[data-mre]'); p.hidden = true; return ok; })(), 'second phone sees the edit, marked edited, and can react but not edit it');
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
  ok(await call(kH, 'PUT', mp, JSON.stringify(Object.assign({}, old, { text: 'late edit' }))) === 200 && await call(kH, 'PUT', mp, JSON.stringify(old)) === 200, 'the sender can still edit long after sending');
  const meId = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kH } }), env)).json()).id;
  ok(await call(kH, 'PUT', 'dm/' + pid + '/c/forged1', JSON.stringify({ by: 'someoneelse', text: 'hi', t: Date.now() })) === 403, 'nobody can send as someone else');
  const fp = 'fams/' + code + '/c/e2emsg1';
  ok(await call(kH, 'PUT', fp, JSON.stringify({ by: meId, text: 'نطلع 7', t: Date.now(), o: 'x' })) === 200 && await call(kH, 'PUT', fp, JSON.stringify({ by: meId, text: 'نطلع 8', t: Date.now(), o: 'x' })) === 200 && await call(kS, 'DELETE', fp) === 403 && await call(kH, 'DELETE', fp) === 200, 'outing chat: sender edits and deletes, others cannot');
}
// the new chat: reactions, reply, read ticks, shake, scope by family or shilla, mute, delete for me, select
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const idH = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kH } }), env)).json()).id;
  const idS = (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': kS } }), env)).json()).id;
  const rows = () => sq.prepare(`SELECT path, data FROM docs WHERE parent='${pairRow.path}/c'`).all().map(r => Object.assign({ path: r.path }, JSON.parse(r.data)));
  const pressOn = async (X, el) => { el.dispatchEvent(new X.w.MouseEvent('mousedown', { bubbles: true, clientX: 5, clientY: 5 })); await sleep(700); el.dispatchEvent(new X.w.MouseEvent('mouseup', { bubbles: true })); };
  const hm = [...S.d.querySelectorAll('#chList .msg:not(.me)')].find(x => /شلونك/.test(x.textContent));
  await pressOn(S, hm); ok(!S.d.getElementById('msgPop').hidden && S.d.querySelectorAll('#msgPop [data-mre]').length === 6 && !!S.d.querySelector('#msgPop [data-mrp]') && !!S.d.querySelector('#msgPop [data-msel]'), 'long press on their message: six reactions, reply, select, delete');
  S.click(S.d.querySelector('#msgPop [data-mre="❤️"]')); await sleep(700);
  const hr = rows().find(r => r.by === idH); ok(hr.re && hr.re[idS] === '❤️' && hr.text === 'هلا ابني شلونك' && !!hr.ed, 'the reaction is saved on the message, text and edited mark untouched');
  ok(await call(kS, 'PUT', hr.path, JSON.stringify(Object.assign({}, hr, { path: undefined, re: { [idH]: '😂' } }))) === 403, 'nobody can react in someone else\'s name');
  ok(await call(kS, 'PUT', hr.path, JSON.stringify(Object.assign({}, hr, { path: undefined, text: 'changed', re: { [idS]: '👍' } }))) === 403, 'a reaction cannot change the words');
  await sleep(4600); ok(/❤️/.test(H.d.querySelector('#chList .msg.me .rx')?.textContent || ''), 'the reaction shows under the message on the other phone');
  ok(!!H.d.querySelector('#chList .msg.me .tk.rd'), 'read ticks turn teal once the other person has seen it');
  // reply
  const sm = [...H.d.querySelectorAll('#chList .msg:not(.me)')].pop(); await pressOn(H, sm); H.click(H.d.querySelector('#msgPop [data-mrp]')); await sleep(50);
  ok(!H.d.getElementById('chRp').hidden && /هلا بابا/.test(H.d.getElementById('chRpT').textContent), 'reply shows what you answer above the box');
  H.d.getElementById('chIn').value = 'نطلع الجمعة'; H.click(H.d.getElementById('chSend')); await sleep(700);
  const rp = rows().find(r => r.text === 'نطلع الجمعة'); ok(rp && rp.rp && /هلا بابا/.test(rp.rp.x) && rp.g === code && H.d.getElementById('chRp').hidden, 'the reply is saved with the quote, inside this family');
  await sleep(4600); ok(!!S.d.querySelector('#chList .msg .rq'), 'the other phone shows the quoted message');
  // shake
  ok(!H.d.getElementById('chBz').hidden, 'shake button in a private chat');
  let shook = 0; const bz0 = S.w.vzBuzz; S.w.navigator.vibrate = p => { if (Array.isArray(p) && p.length === 5) shook++; return true; };
  H.click(H.d.getElementById('chBz')); await sleep(700);
  ok(rows().some(r => r.bz === 1 && r.by === idH), 'the shake is sent');
  H.click(H.d.getElementById('chBz')); await sleep(300); ok(rows().filter(r => r.bz).length === 1 && /استنى/.test(H.d.getElementById('toast').textContent), 'no second shake within 20 seconds');
  await sleep(4600); ok(/هزة من/.test(S.d.getElementById('chList').textContent) && shook >= 1, 'the other phone vibrates hard and shows who shook it');
  // a message from the same two people in another group does not show here
  ok(await call(kH, 'PUT', 'dm/' + pid + '/c/other1', JSON.stringify({ by: idH, text: 'سالفة الشلة', t: Date.now(), g: 'ZZZZ99' })) === 200, 'a message in another group');
  await sleep(4600); ok(!/سالفة الشلة/.test(S.d.getElementById('chList').textContent), 'family chat shows only family messages');
  // typing
  S.d.getElementById('chIn').value = 'ه'; S.d.getElementById('chIn').dispatchEvent(new S.w.Event('input')); await sleep(4600);
  ok(/يكتب/.test(H.d.getElementById('chSub').textContent), 'the other phone sees typing under the name');
  S.d.getElementById('chIn').value = '';
  // select and delete for me
  await pressOn(H, [...H.d.querySelectorAll('#chList .msg')][0]); H.click(H.d.querySelector('#msgPop [data-msel]')); await sleep(50);
  ok(H.d.getElementById('chList').classList.contains('selm') && !H.d.getElementById('chSel').hidden && H.d.getElementById('chBar').hidden, 'select mode: tick messages, delete bar in place of the box');
  H.click([...H.d.querySelectorAll('#chList .msg')][1]); await sleep(30);
  ok(/\(2\)/.test(H.d.getElementById('chSelDel').textContent), 'two picked');
  const n0 = H.d.querySelectorAll('#chList .msg').length; H.click(H.d.getElementById('chSelDel')); await sleep(300);
  ok(H.d.querySelectorAll('#chList .msg').length === n0 - 2 && !H.d.getElementById('chList').classList.contains('selm'), 'picked messages gone from this phone');
  // list: long press, mute, mute calls, delete chat
  H.click(H.d.querySelector('[data-act="chatClose"]')); H.click(H.d.querySelector('#homeTop .gchat')); await sleep(100);
  const row = [...H.d.querySelectorAll('#dmList .dmrow')].find(b => /علي/.test(b.textContent)); H.w.vzSwipe(row, 'h'); await sleep(50);
  ok(!H.d.getElementById('dmMenu').hidden && /كتم المحادثة/.test(H.d.getElementById('dmMenu').textContent) && /كتم الاتصالات/.test(H.d.getElementById('dmMenu').textContent) && /حذف المحادثة/.test(H.d.getElementById('dmMenu').textContent), 'long press on a chat: mute chat, mute calls, select, delete');
  H.click(H.d.querySelector('#dmMenu [data-dmx="mu"]')); await sleep(500);
  const uH = () => JSON.parse((sq.prepare('SELECT data FROM docs WHERE path = ?').get('dm/' + pid + '/u/' + idH) || { data: '{}' }).data);
  ok(uH().mu && uH().mu[code] === 1 && /🔕/.test(H.d.getElementById('dmList').textContent), 'muting is saved for this family chat and shows in the list');
  ok(await call(kS, 'PUT', 'dm/' + pid + '/u/' + idH, JSON.stringify({ mu: {} })) === 403, 'nobody else can change your mute');
  H.w.vzSwipe([...H.d.querySelectorAll('#dmList .dmrow')].find(b => /علي/.test(b.textContent)), 'h'); H.click(H.d.querySelector('#dmMenu [data-dmx="mc"]')); await sleep(500);
  ok(uH().mc === true, 'calls from this person muted');
  H.w.vzSwipe([...H.d.querySelectorAll('#dmList .dmrow')].find(b => /علي/.test(b.textContent)), 'h'); H.click(H.d.querySelector('#dmMenu [data-dmx="del"]')); await sleep(30);
  ok(H.d.getElementById('mAsk').classList.contains('on'), 'deleting a chat asks first'); H.click(H.d.getElementById('askYes')); await sleep(100);
  ok(!/شلونك|نطلع الجمعة/.test(H.d.getElementById('dmList').textContent), 'the chat is gone from the list on this phone');
  H.w.vzSwipe && 0; H.d.getElementById('mDM').classList.remove('on'); S.w.vzBuzz = bz0;
  // unmute again so later steps are not affected
  ok(await call(kH, 'PUT', 'dm/' + pid + '/u/' + idH, JSON.stringify({ mu: {}, mc: false })) === 200, 'unmute');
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
  ok(!('nick' in sm()) && sm().rel === 'ابني الچبير' && sm().name === 'علي', 'head named the member on their own phone only, and set the relation on the server');
  const mine = sm(); delete mine.nick; mine.rel = 'ابن'; mine.rel = 'غير';
  ok(await call(kS, 'PUT', 'fams/' + code + '/m/' + sId, JSON.stringify(mine)) === 200 && sm().rel === 'ابني الچبير', 'the member saving their own record keeps the head\'s relation');
  const hm = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + code + '/m/' + meId).data);
  ok(await call(kS, 'PUT', 'fams/' + code + '/m/' + meId, JSON.stringify(Object.assign({}, hm, { nick: 'x' }))) === 403, 'a member cannot rename the head');
  ok(await call(kH, 'PUT', 'fams/' + code + '/m/' + sId, JSON.stringify(Object.assign({}, sm(), { phoneV: true, plan: 'friends' }))) === 403, 'the head can only change the name and relation');
  await sleep(4600);
  ok(/علاوي/.test(H.d.getElementById('grBody').textContent) && !/علاوي/.test(S.d.body.textContent), 'the new name shows on the head\'s phone only');
  H.click(H.d.querySelector('[data-act="grClose"]')); H.click(H.d.querySelector('#homeTop [data-act="group"]')); await sleep(50);
  H.click(H.d.querySelector('#grBody [data-rm="' + sId + '"]')); await sleep(300);
  ok(!!sq.prepare('SELECT 1 FROM docs WHERE path = ?').get('fams/' + code + '/m/' + sId), 'removal waits for a second tap');
  H.click(H.d.querySelector('#grBody [data-rm="' + sId + '"]')); await sleep(600);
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
  ok(/شواية/.test(fb) && !/جاري التحميل/.test(fb) && /عائلة أبو علي/.test(top) && !dom.window.document.querySelector('#homeTop .stack'), 'refresh with the server not answered yet: cards show at once, nothing blank, no faces on the greeting');
  dom.window.close();
}
// Explore: an outing open to anyone; joining asks its چبير, who accepts up to the number set
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const idOf = async k => (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': k } }), env)).json()).id;
  const hid = await idOf(kH), sid = await idOf(kS);
  H.click(H.d.querySelector('nav button[data-v="explore"]')); await sleep(300);
  ok(H.d.getElementById('v-explore').classList.contains('on') && /ماكو گشتات/.test(H.d.getElementById('exList').textContent), 'explore tab opens, empty at first');
  H.click(H.d.querySelector('#v-explore [data-act="exNew"]')); await sleep(200);
  ok(H.d.getElementById('mEx').classList.contains('on') && H.d.querySelectorAll('#exType button').length === 4 && /غيرها/.test(H.d.getElementById('exType').textContent) && !/إيفنت|تجمع/.test(H.d.getElementById('exType').textContent), 'propose sheet: four kinds with other, no family gathering');
  ok([...H.d.querySelectorAll('#exCats button')].map(b => b.textContent.replace(/[^\u0600-\u06FF ]/g, '').trim()).join(',') === 'الكل,بادل,طوبة,تنس,غيرها' && H.w.getComputedStyle(H.d.getElementById('exCats')).display === 'grid', 'explore kinds: all, padel, football, tennis, other, in one fixed row');
  ok(H.d.getElementById('exPlaceSel').tagName === 'SELECT' && H.d.querySelectorAll('#exPlaceSel option').length > 3 && H.d.getElementById('exDate').type === 'date', 'place is a list, day is a date field');
  ok([...H.d.querySelectorAll('#exHr option')].map(o => o.value).join(',') === '1,2,3,4,5,6,7,8,9,10,11,12', 'hours run 1 to 12');
  ok(H.d.getElementById('exNameSel').tagName === 'SELECT' && H.d.querySelectorAll('#exNameSel option').length >= 1 && !!H.d.querySelector('[data-exadd="name"]') && !!H.d.querySelector('[data-exadd="place"]') && !H.d.querySelector('#exPlaceSel option[value="__new"]'), 'name and place are lists, each with a + beside it');
  ok(!!H.d.querySelector('.when2 .calt input[type="date"]') && !!H.d.querySelector('.when2 .clockt input[type="time"]') && /[0-9]/.test(H.d.getElementById('exDNum').textContent) && !!H.d.querySelector('#exClock circle') && /[صم]/.test(H.d.getElementById('exTimeT').textContent), 'when: a calendar tile and a clock tile');
  { const tp = H.d.getElementById('exTimePick'); tp.value = '00:30'; tp.dispatchEvent(new H.w.Event('change', { bubbles: true }));
    ok(H.d.getElementById('exHr').value === '12' && H.d.querySelector('#exAP .on').dataset.xap === 'pm' && H.d.getElementById('exMn').value === '30' && /12:30 ص/.test(H.d.getElementById('exTimeT').textContent), 'midnight on the clock sets 12:30 at night');
    tp.value = '19:00'; tp.dispatchEvent(new H.w.Event('change', { bubbles: true })); ok(/7:00 م/.test(H.d.getElementById('exTimeT').textContent), 'clock shows 7:00 م'); }
  H.click(H.d.querySelector('[data-exadd="name"]')); ok(!H.d.getElementById('exTitle').hidden, 'new name: + opens a box to type it');
  H.click(H.d.querySelector('[data-exadd="place"]'));
  ok(!H.d.getElementById('exPlace').hidden, 'new place: a box to type it');
  H.click(H.d.querySelector('#exType [data-ext="padel"]')); H.d.getElementById('exTitle').value = 'بادل الجمعة'; H.d.getElementById('exPlace').value = 'ملعب المنصور';
  const tm = new Date(); tm.setDate(tm.getDate() + 1); H.d.getElementById('exDate').value = tm.getFullYear() + '-' + String(tm.getMonth() + 1).padStart(2, '0') + '-' + String(tm.getDate()).padStart(2, '0');
  H.click(H.d.querySelector('#exMax [data-exm="4"]')); H.click(H.d.getElementById('exGo')); await sleep(1500);
  const exr = sq.prepare("SELECT path, data FROM docs WHERE parent IN ('ex','exf')").get(); const ex = exr && JSON.parse(exr.data);
  ok(!!ex && ex.title === 'بادل الجمعة' && ex.max === 4 && new Date(ex.when).getDate() === tm.getDate(), 'published on explore, on the chosen date');
  ok(sq.prepare("SELECT count(*) n FROM docs WHERE parent = 'exp'").get().n === 1, 'the new place joins the list for everyone');
  ok(sq.prepare("SELECT count(*) n FROM docs WHERE parent = 'exn'").get().n === 1, 'the new outing name joins the name list for everyone');
  ok(await call(kH, 'PUT', 'exn/zz1', JSON.stringify({ n: 'www.spam.com', t: 1 })) === 200 && await call(kH, 'PUT', 'exn/zz2', JSON.stringify({ n: 'كلموني 07701234567', t: 1 })) === 200, 'shared names take any text');
  const fam = () => JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('fams/' + ex.code).data);
  ok(fam().owner === hid && fam().cap === 4 && fam().ex, 'a shilla named after it, the proposer is its چبير');
  // a request from the other phone
  S.click(S.d.querySelector('nav button[data-v="explore"]')); await sleep(900);
  ok(/باقي 3 من 4/.test(S.d.getElementById('exList').textContent) && /اطلب تنضم/.test(S.d.getElementById('exList').textContent), 'another phone sees spots left and can ask to join');
  S.click(S.d.querySelector('#modeTabs [data-m="friends"]')); await sleep(900);
  ok(!/بادل الجمعة/.test(S.d.getElementById('exList').textContent), 'a family-tab outing does not show on the shilla tab');
  S.click(S.d.querySelector('#modeTabs [data-m="family"]')); await sleep(900);
  ok(/بادل الجمعة/.test(S.d.getElementById('exList').textContent), 'and shows again on the family tab');
  S.click(S.d.querySelector('#exList [data-exj]')); await sleep(1500);
  ok(!!sq.prepare('SELECT 1 FROM docs WHERE path = ?').get('fams/' + ex.code + '/m/' + sid) && /طلبك ينتظر/.test(S.d.getElementById('famBody').textContent), 'the request is in, and they are told to wait');
  ok((await worker.fetch(new Request('https://x/api/col?c=' + encodeURIComponent('fams/' + ex.code + '/c'), { headers: { 'x-vz-key': kS } }), env)).status === 403 && await call(kS, 'PUT', 'fams/' + ex.code + '/c/x1', JSON.stringify({ by: sid, text: 'هلا', t: Date.now() })) === 403, 'before the yes they cannot read or write the chat');
  const l1 = await (await worker.fetch(new Request('https://x/api/col?c=' + exr.path.split('/')[0], { headers: { 'x-vz-key': kH } }), env)).json();
  ok(l1.docs[0].data.n === 1 && l1.docs[0].data.wait === 1, 'spots count only accepted people; the چبير sees one waiting');
  await sleep(4600);
  ok(/يريد ينضم للطلعة/.test(H.d.getElementById('banner').textContent), 'the چبير gets a notification');
  H.click(H.d.querySelector('#homeTop [data-act="group"]')); await sleep(100);
  ok(/يطلبون ينضمون/.test(H.d.getElementById('grBody').textContent), 'the چبير sees the request with accept and decline');
  H.click(H.d.querySelector('#grBody [data-ap="' + sid + '"]')); await sleep(600);
  ok(fam().ok && fam().ok[sid], 'accepted on the server');
  H.click(H.d.querySelector('[data-act="grClose"]'));
  await sleep(4700);
  ok(/قبلك/.test(S.d.getElementById('banner').textContent) && /بادل الجمعة/.test(S.d.getElementById('famBody').textContent), 'they are told, and now see the outing');
  S.click(S.d.querySelector('#famBody .next [data-chat]')); await sleep(200);
  ok(S.d.getElementById('mChat').classList.contains('on') && /بادل الجمعة/.test(S.d.getElementById('chTitle').textContent), 'and the chat opens');
  S.click(S.d.querySelector('[data-act="chatClose"]'));
  H.click(H.d.querySelector('[data-act="home"]') || H.d.querySelector('nav button[data-v="home"]')); await sleep(300);
  const face = H.d.querySelector('#famBody [data-face="' + sid + '"]');
  ok(!!face && !!H.d.querySelector('#famBody .avs [data-act="group"] .addav') && !S.d.querySelector('#famBody .avs [data-act="group"]'), 'on an Explore outing the captain can tap a face or the + ; members get no +');
  if (face) { H.click(face); const pf = H.d.getElementById('popFace'); ok(!pf.hidden && !!pf.querySelector('[data-fx="edit"]') && !!pf.querySelector('[data-fx="del"]') && !H.d.getElementById('mAsk').classList.contains('on'), 'one tap on a face: a small box with edit and remove');
    H.click(pf.querySelector('[data-fx="del"]')); ok(/من الطلعة/.test(pf.textContent) && !!pf.querySelector('[data-fx="yes"]'), 'remove asks in the same box'); H.click(pf.querySelector('[data-fx="no"]')); }
  { const sf = S.d.querySelector('#famBody [data-face]'); if (sf) { S.click(sf); const pf = S.d.getElementById('popFace'); ok(!pf.hidden && !!pf.querySelector('[data-fx="edit"]') && !pf.querySelector('[data-fx="del"]'), 'a member gets edit only, no remove'); S.click(pf.querySelector('[data-fx="edit"]')); ok(!!S.d.getElementById('faceNick'), 'edit: the name you see for them'); S.click(pf.querySelector('[data-fx="no"]')); } else ok(false, 'member sees tappable faces'); }
  // the limit counts accepted people
  const put = async (k, id) => call(k, 'PUT', 'fams/' + ex.code + '/m/' + id, JSON.stringify({ name: 'x', hands: {}, t: Date.now() }));
  const k3 = 'd'.repeat(64), k4 = 'e'.repeat(64), k5 = 'f'.repeat(64), i3 = await idOf(k3), i4 = await idOf(k4), i5 = await idOf(k5);
  ok(await put(k3, i3) === 200 && await put(k4, i4) === 200, 'more requests come in');
  const f1 = fam(); f1.ok = Object.assign({}, f1.ok, { [i3]: 1, [i4]: 1 });
  ok(await call(kH, 'PUT', 'fams/' + ex.code, JSON.stringify(f1)) === 200, 'the چبير accepts up to 4');
  ok(await put(k5, i5) === 403, 'when 4 are accepted, nobody else can even ask');
  const f2 = fam(); f2.ok = Object.assign({}, f2.ok, { zzz: 1 });
  ok(await call(kH, 'PUT', 'fams/' + ex.code, JSON.stringify(f2)) === 403, 'nor accept a 5th');
  const lst = await (await worker.fetch(new Request('https://x/api/col?c=' + exr.path.split('/')[0], { headers: { 'x-vz-key': k5 } }), env)).json();
  ok(lst.docs[0].data.n === 4 && (await worker.fetch(new Request('https://x/api/col?c=' + encodeURIComponent('fams/' + ex.code + '/m'), { headers: { 'x-vz-key': k5 } }), env)).status === 403, 'full; outsiders cannot list the members');
  ok(await call(kS, 'DELETE', exr.path) === 403 && await call(kH, 'DELETE', exr.path) === 200, 'only the proposer takes it down');
}
// Explore limits, checked by the server
{
  const kH = H.w.localStorage.getItem('vibez.key'), kS = S.w.localStorage.getItem('vibez.key');
  const idOf = async k => (await (await worker.fetch(new Request('https://x/api/me', { headers: { 'x-vz-key': k } }), env)).json()).id;
  const hid = await idOf(kH), sid = await idOf(kS);
  const chk = async (k, d, e = env) => { const r = await worker.fetch(new Request('https://x/api/excheck', { method: 'POST', headers: { 'x-vz-key': k, 'content-type': 'application/json' }, body: JSON.stringify(d) }), e); return r.ok ? '' : (await r.json()).error; };
  const soon = Date.now() + 2 * 3600e3;
  ok(await chk(kH, { title: 'a', when: Date.now() + 10 * 60e3 }) === '' && await chk(kH, { title: 'a', when: Date.now() + 31 * 86400e3 }) === '' && await chk(kH, { title: 'a', when: Date.now() - 3600e3 }) === 'when', 'any time ahead, only not in the past');
  ok(await chk(kH, { title: 'كلموني 07701234567', when: soon }) === '' && await chk(kH, { title: 'a', note: 'www.x.com', when: soon }) === '', 'the name and note take any text');
  const kN = 'a1'.repeat(32); env.EX_MIN_AGE_H = '24';
  ok(await chk(kN, { title: 'a', when: soon }) === '', 'a brand-new account can suggest right away'); env.EX_MIN_AGE_H = '0';
  ok(await chk(kH, { title: 'a', when: soon }, Object.assign({}, env, { WA_TOKEN: 't', WA_PHONE_ID: '1' })) === 'phone', 'once WhatsApp codes are on, a confirmed number is needed');
  const mk = async (k, uidx, title, when) => { const code = ('Q' + Math.random().toString(36).slice(2, 7)).toUpperCase().replace(/[^A-Z0-9]/g, 'Z').padEnd(6, 'Z').slice(0, 6), id = 'x' + Math.random().toString(36).slice(2, 9);
    await call(k, 'PUT', 'fams/' + code, JSON.stringify({ name: title, kind: 'friends', owner: uidx, ok: {}, t: Date.now(), ex: id, exc: 'ex', cap: 4 }));
    return { id, st: await call(k, 'PUT', 'ex/' + id, JSON.stringify({ by: uidx, title, type: 'padel', place: 'ملعب', when, max: 4, code })) }; };
  const a1 = await mk(kH, hid, 'بادل 1', soon);
  ok(a1.st === 200 && await chk(kH, { title: 'بادل 1', when: soon + (Math.floor((soon + 60e3 + 3 * 3600e3) / 86400e3) === Math.floor((soon + 3 * 3600e3) / 86400e3) ? 60e3 : -60e3) }) === '', 'the same name on the same day is fine');
  const a2 = await mk(kH, hid, 'بادل 2', soon);
  ok(a2.st === 200 && await chk(kH, { title: 'بادل 3', when: soon }) === '' && (await mk(kH, hid, 'بادل 3', soon)).st === 200, 'no limit on open outings');
  await call(kH, 'DELETE', 'ex/' + a2.id);
  ok(await chk(kH, { title: 'بادل 4', when: soon }) === '' && (await mk(kH, hid, 'بادل 4', soon)).st === 200, 'no limit on outings a day');
  // reports hide it after 10
  for (let i = 0; i < 10; i++) { const k = ('b' + i).repeat(32); await call(k, 'PUT', 'exr/' + a1.id + '_' + await idOf(k), JSON.stringify({ ex: a1.id, by: await idOf(k), why: 'fake' })); }
  const seen = async k => ((await (await worker.fetch(new Request('https://x/api/col?c=ex', { headers: { 'x-vz-key': k } }), env)).json()).docs || []).some(x => x.id === a1.id);
  ok(!(await seen(kS)) && await seen(kH), 'after 10 reports it is hidden from others');
  ok(await call(kH, 'PUT', 'exr/' + a1.id + '_' + hid, JSON.stringify({ ex: a1.id, by: hid })) === 403, 'nobody reports their own');
  // no blocking any more: an old block list changes nothing
  const b1 = await mk('c1'.repeat(32), await idOf('c1'.repeat(32)), 'طوبة', soon);
  ok(await seen(kS) === false, 'hidden one stays hidden');
  await call(kS, 'PUT', 'data/users/' + sid + '/block', JSON.stringify({ ids: { [await idOf('c1'.repeat(32))]: 1 } }));
  ok(((await (await worker.fetch(new Request('https://x/api/col?c=ex', { headers: { 'x-vz-key': kS } }), env)).json()).docs || []).some(x => x.id === b1.id), 'an old block list no longer hides outings');
  const code1 = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('ex/' + b1.id).data).code;
  await call('c1'.repeat(32), 'PUT', 'data/users/' + await idOf('c1'.repeat(32)) + '/block', JSON.stringify({ ids: { [sid]: 1 } }));
  const jr = await worker.fetch(new Request('https://x/api/doc?p=' + encodeURIComponent('fams/' + code1 + '/m/' + sid), { method: 'PUT', headers: { 'x-vz-key': kS }, body: JSON.stringify({ name: 'x', t: 1 }) }), env);
  ok(jr.status === 200, 'an old block list no longer stops a join request');
  // at most 5 waiting requests
  const kP = 'e1'.repeat(32), pid = await idOf(kP); let last = 0;
  for (let i = 0; i < 6; i++) { const ko = ('f' + i).repeat(32), o = await mk(ko, await idOf(ko), 'طلعة ' + i, soon); const c = JSON.parse(sq.prepare('SELECT data FROM docs WHERE path = ?').get('ex/' + o.id).data).code;
    last = (await worker.fetch(new Request('https://x/api/doc?p=' + encodeURIComponent('fams/' + c + '/m/' + pid), { method: 'PUT', headers: { 'x-vz-key': kP }, body: JSON.stringify({ name: 'x', t: 1 }) }), env)).status; }
  ok(last === 200, 'no limit on waiting requests');
}
ok(H.errors.length === 0 && S.errors.length === 0, 'no script errors ' + H.errors.concat(S.errors).join('|'));
console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
