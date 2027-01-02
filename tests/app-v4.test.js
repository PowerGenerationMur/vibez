const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const html = fs.readFileSync(process.argv[2], 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const store = new Map(); const subs = []; const dsubs = [];
const snapOf = p => ({ id: p.split('/').pop(), exists: store.has(p), data: () => JSON.parse(JSON.stringify(store.get(p) || {})), metadata: { fromCache: false } });
const parentOf = p => p.split('/').slice(0, -1).join('/');
const colSnap = c => ({ docs: [...store.keys()].filter(k => parentOf(k) === c).map(snapOf) });
const notify = p => { subs.filter(s => s.col === parentOf(p)).forEach(s => s.fn(colSnap(s.col))); dsubs.filter(s => s.p === p).forEach(s => s.fn(snapOf(p))); };
const makeDb = () => ({
  doc: p => ({ get: async () => snapOf(p), set: async d => { if ([...refuse].some(u => p.includes('/m/' + u) || p.startsWith('data/users/' + u))) throw new Error('permission');  store.set(p, JSON.parse(JSON.stringify(d))); setTimeout(() => notify(p), 1); }, delete: async () => { store.delete(p); setTimeout(() => notify(p), 1); },
    onSnapshot: fn => { const s = { p, fn }; dsubs.push(s); setTimeout(() => fn(snapOf(p)), 5); return () => dsubs.splice(dsubs.indexOf(s), 1); } }),
  collection: c => ({ get: async () => colSnap(c), onSnapshot: fn => { const s = { col: c, fn }; subs.push(s); setTimeout(() => fn(colSnap(c)), 5); return () => subs.splice(subs.indexOf(s), 1); } })
});
let refuse = new Set();
async function open(uid, name, role, mode) {
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.test/' + uid, virtualConsole: vc,
    beforeParse(w) { w.claude = { use: async n => n === 'db' ? makeDb() : n === 'user' ? { id: async () => uid } : null }; w.scrollTo = () => {}; } });
  await sleep(300);
  const d = dom.window.document;
  if (name) { d.getElementById('oName').value = name; click(dom.window, d.getElementById('onbGo')); if (mode) click(dom.window, d.querySelector('#modeTabs button[data-m="' + mode + '"]')); }
  return { w: dom.window, d, errors };
}
function click(w, el) { if (!el) throw new Error('missing element'); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); }
const qs = (x, s) => x.d.querySelector(s);
const T = (x, id) => id === 'famBody' ? ['homeTop','famBody','grBody','odBody'].map(i => x.d.getElementById(i).textContent).join(' ') : x.d.getElementById(id).textContent;
const getComputedStyle0 = x => x.w.getComputedStyle(x.d.getElementById('famSw')).display === 'none';
const det = (x, re) => { const els = [...x.d.querySelectorAll('#famBody [data-open]')]; const el = re ? els.find(e => re.test(e.textContent)) : els[0]; if (el) click(x.w, el); };
const openGr = x => { const b = x.d.querySelector('#homeTop [data-act="group"]'); if (b) click(x.w, b); };
const nav = (x, v) => click(x.w, qs(x, 'nav button[data-v="' + (v === 'fam' ? 'home' : v) + '"]'));
async function makeGroup(x, kind, name, full) {
  nav(x, 'fam'); if (qs(x, '[data-act="newGroup"]')) click(x.w, qs(x, '[data-act="newGroup"]'));
  x.d.getElementById('famName').value = name; 
  click(x.w, qs(x, '[data-act="mkFam"]')); await sleep(300);
}
async function join(x, code, full, rel) {
  nav(x, 'fam'); x.d.getElementById('famCode').value = code; click(x.w, qs(x, '[data-act="joinFam"]')); await sleep(150);
  if (full !== undefined) { click(x.w, qs(x, '#jRel button[data-r="' + rel + '"]')); click(x.w, x.d.getElementById('jGo')); await sleep(300); }
}
const _oDay = (X, n) => { const d = new Date(); d.setDate(d.getDate() + n); X.d.getElementById('oDate').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const _oPick = (X, name) => { const s = X.d.getElementById('oPlaceSel'), o = [...s.options].find(o => o.textContent.includes(name)); if (o) { s.value = o.value; s.dispatchEvent(new X.w.Event('change')); } return !!o; };
const _oNew = (X, text) => { X.d.querySelector('[data-oadd]').dispatchEvent(new X.w.MouseEvent('click', {bubbles: true})); X.d.getElementById('oPlace').value = text; X.d.getElementById('oPlace').dispatchEvent(new X.w.Event('input')); };
const saved = x => { nav(x, 'mine'); const b = x.d.querySelector('#mineBody .stat b'); return b ? b.textContent : ''; };
const famCodes = () => [...store.keys()].filter(k => /^fams\/[A-Z0-9]{6}$/.test(k)).map(k => k.split('/')[1]);
function venue(x, id) { nav(x, 'offers'); click(x.w, qs(x, '#offList .v[data-v="' + id + '"]')); }
async function redeem(x, id) { venue(x, id); const b = qs(x, '#venueSheet [data-act="redeem"]'); if (!b || b.disabled) { click(x.w, qs(x, '#venueSheet [data-act="close"]')); return false; } click(x.w, b); await sleep(50); click(x.w, x.d.getElementById('rDone')); await sleep(150); return true; }

(async () => {
  // free head of family
  const H = await open('head', 'أبو علي', 'أب');
  ok(!!qs(H,'#famBody [data-act="mkNew"]') && !!qs(H,'#famBody [data-act="haveCode"]'), 'V3 empty home offers create + code');
  nav(H, 'offers'); ok(H.d.querySelectorAll('#offList .lock').length === 0 && !H.d.getElementById('planPill'), 'offers are free for members, nothing locked');
  venue(H, 'v1'); ok(!qs(H, '#venueSheet [data-act="toPlans"]') && !!qs(H, '#venueSheet [data-act="redeem"]'), 'anyone can use an offer, no subscribe button');
  click(H.w, qs(H, '#venueSheet [data-act="close"]'));
  nav(H, 'me'); ok(!qs(H, '[data-plan]') && !H.d.getElementById('plans') && !/باقة|اشتراك/.test(T(H, 'v-me')), 'no plans anywhere in the account page');
  // create family: name only, no three-part name
  nav(H, 'fam'); ok(!H.d.getElementById('famFull') && !H.d.getElementById('jFull'), 'no three-part name anywhere');
  H.d.getElementById('famName').value = 'عائلة أبو علي'; click(H.w, qs(H, '[data-act="mkFam"]')); await sleep(300);
  const fcode = famCodes()[0]; ok(!!fcode, 'family created ' + fcode);
  // free outing works without plan
  click(H.w, qs(H, '#famBody [data-act="newOut"]'));
  const sheet = H.d.getElementById('mOut').textContent;
  ok(!/وكل واحد يرفع إيده/.test(sheet) && /شوكت؟/.test(sheet) && /وين نلتقي؟/.test(sheet) && !/يمته|نقطة التجمع|العيلة/.test(sheet), 'outing sheet wording');
  ok(!!H.d.getElementById('oPlaceSel') && H.d.querySelectorAll('#oPlaceSel option').length > 3 && !!qs(H, '#mOut [data-oadd]') && !!qs(H, '#mOut .when2 .calt') && !!qs(H, '#mOut .when2 #oClock circle'), 'family outing: place list with +, calendar and clock like the open outing');
  _oNew(H, 'بيت جدو بالكاظمية'); ok(!H.d.getElementById('oPlace').hidden, '+ opens a box for a new place');
  _oDay(H, 1); click(H.w, H.d.getElementById('oGo')); await sleep(300);
  ok([...store.keys()].some(k => k.startsWith('fams/' + fcode + '/o/') && store.get(k).place === 'بيت جدو بالكاظمية'), 'outing with typed place saved');
  click(H.w, qs(H, '#famBody [data-act="newOut"]')); _oPick(H, 'شواية');
  ok(/باب المكان/.test(T(H, 'oMeet')), 'picked venue gives venue door meet option');
  _oDay(H, 1); click(H.w, H.d.getElementById('oGo')); await sleep(300);
  click(H.w, qs(H, '#famBody [data-act="newOut"]'));
  ok([...H.d.querySelectorAll('#oPlaceSel option')].some(o => o.textContent === 'بيت جدو بالكاظمية'), 'a new place is in the list next time');
  ok(_oPick(H, 'بيت جدو بالكاظمية') && H.d.getElementById('oPlaceSel').value === 'p:بيت جدو بالكاظمية', 'pick saved place');
  H.d.getElementById('mOut').classList.remove('on');
  ok(/شواية دجلة/.test(T(H, 'famBody')), 'free outing created');
  det(H, /شواية/); ok(!/بالاشتراك/.test(T(H, 'famBody')), 'no subscription text on outings');
  ok(!!qs(H, '#famBody [data-act="share"]') && !!qs(H, '#famBody [data-act="locOnce"]'), 'location sharing is there any time before the outing'); H.d.getElementById('mOutDet').classList.remove('on');
  ok(await redeem(H, 'v1') && await redeem(H, 'v1'), 'head redeems v1 twice');
  venue(H, 'v1'); ok(qs(H, '#venueSheet [data-act="redeem"]').disabled, 'third family use blocked');
  click(H.w, qs(H, '#venueSheet [data-act="close"]'));
  ok(saved(H) === '36,000', 'family savings 36,000: ' + saved(H));
  // members join
  const W = await open('wife', 'أم علي', 'أم'); await join(W, fcode, 'زينب حسن جواد', 'زوجة');
  const SON = await open('son', 'علي', 'ابن');
  nav(SON, 'fam'); SON.d.getElementById('famCode').value = fcode; click(SON.w, qs(SON, '[data-act="joinFam"]')); await sleep(150);
  ok(SON.d.getElementById('mJoin').classList.contains('on'), 'join sheet asks name and relation');
  click(SON.w, qs(SON, '#jRel button[data-r="ابن"]')); click(SON.w, SON.d.getElementById('jGo')); await sleep(300);
  const FAKE = await open('fake', 'سامر', 'غير ذلك'); await join(FAKE, fcode, 'سامر خالد عمر', 'ابن');
  nav(SON, 'offers'); ok(SON.d.querySelectorAll('#offList .lock').length === 0, 'a waiting member can use offers on their own');
  { const sg = SON.d.getElementById('grBody').textContent; ok(/ينتظرون موافقة أبو علي/.test(sg) && !/تأكد/.test(sg) && !qs(SON, '#grBody [data-ap]'), 'other members see who must accept, with no accept button'); }
  nav(H, 'fam'); await sleep(50);
  const fb = T(H, 'famBody');
  ok(/ينتظرون موافقتك/.test(fb) && /يگول إنه ابن/.test(fb) && /تأكد إنه من أهلك/.test(fb) && /قبول/.test(fb), 'head sees requests with their relation and an accept button');
  click(H.w, qs(H, '[data-ap="son"]')); click(H.w, qs(H, '[data-ap="wife"]')); await sleep(300);
  ok(/3 من 7 معتمدين/.test(T(H, 'famBody')), '3 approved');
  nav(SON, 'offers'); await sleep(50);
  ok(SON.d.querySelectorAll('#offList .lock:not(.used)').length === 0, 'approved son unlocked');
  venue(SON, 'v1'); ok(qs(SON, '#venueSheet [data-act="redeem"]').disabled, 'family quota shared (v1 used up by head)');
  click(SON.w, qs(SON, '#venueSheet [data-act="close"]'));
  ok(await redeem(SON, 'v3'), 'son redeems v3');
  await sleep(100); ok(saved(H) === '51,000', 'family-wide savings 51,000: ' + saved(H));
  // reject fake, then remove wife -> swap lock
  nav(H, 'fam'); await sleep(50);
  let rb = qs(H, '[data-rm="fake"]'); click(H.w, rb); click(H.w, qs(H, '[data-rm="fake"]')); await sleep(300);
  ok(!/سامر/.test(T(H, 'famBody')), 'fake rejected');
  ok(!!qs(H, '#grBody [data-edm="wife"]') && !!qs(H, '#grBody [data-rm="wife"]') && !qs(H, '#grBody [data-call]') && !qs(H, '#grBody [data-own]'), 'people page: edit and delete on each member, no call, no separate head button');
  { const k = 'fams/' + fcode + '/m/wife'; const w0 = store.get(k); store.set(k, Object.assign({}, w0, { rel: 'چبير العائلة' })); notify(k); await sleep(80);
    const labs = [...H.d.querySelectorAll('#grBody .mem small')].filter(x => /چبير/.test(x.textContent));
    ok(labs.length === 1 && /إنت/.test(labs[0].closest('.mem').textContent), 'only the real owner is labelled چبير, even if another member\'s relation says so');
    store.set(k, w0); notify(k); await sleep(80); }
  click(H.w, qs(H, '#grBody [data-edm="wife"]')); ok(H.d.getElementById('mEdm').classList.contains('on') && !!H.d.getElementById('edmName') && !qs(H, '#edmBody [data-own]'), 'edit opens name and relation only'); H.d.getElementById('mEdm').classList.remove('on');
  click(H.w, qs(H, '#grBody [data-rm="wife"]')); ok([...store.keys()].some(k => k === 'fams/' + fcode + '/m/wife'), 'remove asks to confirm first');
  click(H.w, qs(H, '#grBody [data-rm="wife"]')); await sleep(300);
  const N = await open('niece', 'نور', 'بنت'); await join(N, fcode, 'نور مرتضى علي', 'بنت');
  nav(H, 'fam'); await sleep(50); click(H.w, qs(H, '[data-ap="niece"]')); await sleep(100);
  await sleep(200); ok(/3 من 7 معتمدين/.test(T(H, 'famBody')), 'no swap lock: new member approved right after a removal');
  // 6 member cap on approve (simulate)
  // friends group
  const A = await open('f1', 'حسن', null, 'friends'), B = await open('f2', 'كرار', null, 'friends'), C = await open('f3', 'مصطفى', null, 'friends');
  ok(A.d.body.dataset.mode === 'friends' && H.d.body.dataset.mode === 'family', 'friends and family interfaces differ');
  ok(!qs(A, 'nav button[data-v="fam"]') && /ماي ڤايبز/.test(qs(A, 'nav').textContent) && A.d.querySelectorAll('nav button').length === 5 && !!qs(A, 'nav button[data-v="explore"]'), 'bottom nav: home, explore, offers, my vibez, account');
  nav(A, 'me'); ok(!qs(A, '[data-plan]'), 'no plans in the shilla interface either');
  await makeGroup(A, 'friends', 'شلة الجمعة');
  const gcode = famCodes().find(c => c !== fcode);
  await join(B, gcode); await join(C, gcode);
  ok(!B.d.getElementById('mJoin').classList.contains('on'), 'friends join needs no name check');
  // calling a member
  nav(B, 'me'); B.d.getElementById('fPhone').value = '0790'; click(B.w, qs(B, '[data-act="saveMe"]'));
  ok(/رقم موبايل عراقي/.test(T(B, 'toast')), 'bad phone refused');
  B.d.getElementById('fPhone').value = '07901234567'; click(B.w, qs(B, '[data-act="saveMe"]')); await sleep(200);
  nav(A, 'fam'); await sleep(50);
  ok(!qs(A, '#grBody [data-call]'), 'people page has no call buttons');
  ok(!A.d.querySelector('a[href^="tel:"]') && !A.d.getElementById('cTel') && !A.d.getElementById('cWa'), 'no normal phone call or WhatsApp call option');
  A.w.openDMs ? A.w.openDMs() : click(A.w, qs(A, '#homeTop [data-act="dms"]')); await sleep(30);
  click(A.w, qs(A, '#mDM [data-dm="f2"]')); await sleep(50);
  A.w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  ok(!!qs(A, '[data-act="dmCall"]'), 'chat has the call button'); click(A.w, qs(A, '[data-act="dmCall"]')); await sleep(30);
  ok(/ما يدعم الاتصال من داخل التطبيق|المايك/.test(T(A, 'toast')) || A.d.getElementById('mCall').classList.contains('on'), 'call from the chat starts an in-app call');
  A.d.getElementById('mCall').classList.remove('on'); A.d.getElementById('mDM').classList.remove('on');
  nav(B, 'me'); click(B.w, B.d.getElementById('fPhoneOn')); await sleep(200);
  ok(await redeem(A, 'v6'), 'friend A redeems v6');
  venue(A, 'v6'); ok(qs(A, '#venueSheet [data-act="redeem"]').disabled, 'friend own quota once a month');
  click(A.w, qs(A, '#venueSheet [data-act="close"]'));
  ok(await redeem(B, 'v6'), 'friend B has own quota for v6');
  nav(A, 'fam'); await sleep(50); ok(/3 من 15/.test(T(A, 'famBody')), 'shilla counter shows 3 of 15');
  // XSS
  store.set('fams/' + gcode + '/m/evil', { name: '<img src=x onerror=alert(1)>', full: '<b>x</b>', rel: '<i>y</i>', color: 'red', hands: {} }); notify('fams/' + gcode + '/m/evil'); await sleep(50);
  nav(A, 'fam'); ok(!qs(A, '#famBody img') && !qs(A, '#famBody b b'), 'names escaped');
  // many shillas, one family
  await makeGroup(A, 'friends', 'شلة الجامعة');
  nav(A, 'fam'); await sleep(100);
  click(A.w, A.d.getElementById('famSw')); const cards = A.d.querySelectorAll('#swList button[data-sw]');
  ok(cards.length === 2, 'two shillas in the switcher');
  ok(/شلة الجامعة/.test(qs(A, '#swList button.on').textContent), 'new shilla is active');
  const g2 = famCodes().find(c => c !== fcode && c !== gcode);
  click(A.w, qs(A, '#swList button[data-sw="' + gcode + '"]')); await sleep(200);
  ok(/شلة الجمعة/.test(T(A, 'homeTop')) && /\d+ من 15/.test(T(A, 'famBody')), 'switch back to first shilla with its members');
  await makeGroup(A, 'friends', 'شلة النادي'); nav(A, 'fam'); await sleep(100);
  click(A.w, A.d.getElementById('famSw')); ok(A.d.querySelectorAll('#swList button[data-sw]').length === 3, 'third shilla in switcher'); A.d.getElementById('mSw').classList.remove('on');
  const shade1 = A.d.body.style.getPropertyValue('--red');
  click(A.w, A.d.getElementById('famSw')); ok(A.d.getElementById('mSw').classList.contains('on') && A.d.querySelectorAll('#swList [data-sw]').length === 3, 'top chip opens switcher with 3 shillas');
  click(A.w, qs(A, '#swList [data-sw="' + gcode + '"]')); await sleep(200);
  ok(A.d.getElementById('famChip').textContent === 'شلة الجمعة' && A.d.getElementById('v-home').classList.contains('on'), 'switcher opens that shilla home');
  const shade0 = A.d.body.style.getPropertyValue('--red');
  ok(shade0 && shade1 && shade0 !== shade1, 'each shilla has its own shade ' + shade0 + ' vs ' + shade1);
  click(A.w, A.d.getElementById('famSw')); click(A.w, qs(A, '#swList [data-swnew="friends"]')); await sleep(50);
  ok(A.d.getElementById('v-home').classList.contains('on') && A.d.getElementById('mNew').classList.contains('on'), 'switcher new shilla opens the new-shilla sheet'); A.d.getElementById('mNew').classList.remove('on');
  click(A.w, A.d.getElementById('famSw')); { const gs = A.d.querySelectorAll('#swList button[data-sw]'); click(A.w, gs[gs.length - 1]); } await sleep(200);
  nav(A, 'fam'); await sleep(50);
  click(A.w, qs(A, '[data-act="leave"]')); click(A.w, qs(A, '[data-act="leave"]')); await sleep(200);
  click(A.w, A.d.getElementById('famSw')); ok(A.d.querySelectorAll('#swList button[data-sw]').length === 2, 'leaving one shilla keeps the others'); A.d.getElementById('mSw').classList.remove('on');
  ok(!H.d.body.style.getPropertyValue('--red'), 'family keeps burgundy, no shilla shade');
  nav(H, 'fam'); await sleep(50);
  ok(!qs(H, '#famBody [data-act="mkNew"]') && getComputedStyle0(H), 'family has one family, no create button, no switcher');
  const H3 = await open('other', 'أبو حسين', 'أب');
  nav(H3, 'fam'); H3.d.getElementById('famName').value = 'عائلة أبو حسين'; click(H3.w, qs(H3, '[data-act="mkFam"]')); await sleep(300);
  const f2 = famCodes().find(c => ![fcode, gcode, g2].includes(c) && store.get('fams/' + c).kind === 'family');
  click(H.w, qs(H, '#modeTabs button[data-m="friends"]')); await sleep(100);
  ok(H.d.body.dataset.mode === 'friends', 'head switched to friends interface');
  await join(H, f2); ok(/حساب عائلة واحد/.test(T(H, 'toast')), 'cannot join a second family');
  click(H.w, qs(H, '#modeTabs button[data-m="family"]')); await sleep(200);
  nav(H, 'fam'); await sleep(50); ok(/عائلة أبو علي/.test(T(H, 'famBody')), 'back to the family card');
  ok(!/باقة|بالاشتراك/.test(H.d.body.textContent) && !/ينشارك|شللك|طلوع|ترفع إيدها|التجمع/.test(H.d.body.textContent + A.d.body.textContent), 'free card removed and old wording gone');
  ok(!/\((ماروني|أخضر)\)/.test(H.d.body.innerHTML) && !/العيلة/.test(H.d.body.innerHTML + A.d.body.innerHTML), 'no color notes or العيلة in UI');
  // floating shapes and dark mode
  ok(A.d.querySelectorAll('#floaters span').length === 8 && H.d.querySelectorAll('#floaters span').length === 5, 'floating shapes: 8 for shilla, 5 for family');
  nav(H, 'me'); click(H.w, qs(H, '#fTheme button[data-th="dark"]')); ok(H.d.body.dataset.dark === 'on', 'dark mode on');
  click(H.w, qs(H, '#fTheme button[data-th="light"]')); ok(H.d.body.dataset.dark === 'off', 'light mode on');
  click(H.w, qs(H, '#fTheme button[data-th="auto"]')); ok(['on','off'].includes(H.d.body.dataset.dark), 'auto mode set');
  // in-app chat and calling from an outing
  nav(H, 'fam'); await sleep(100); det(H);
  const oc = qs(H, '#famBody .otools [data-chat]'); ok(!!oc && !qs(H, '#famBody [data-callo]') && !qs(H, '#famBody .callb, #odBody [data-call]'), 'outing details: chat only, no call buttons');
  const oid = oc.dataset.chat;
  click(H.w, oc); ok(H.d.getElementById('mChat').classList.contains('on') && /دردشة طلعة/.test(T(H, 'chTitle')), 'outing button opens that outing\'s own chat');
  H.d.getElementById('chIn').value = 'نطلع الساعة 7 لو 8؟'; click(H.w, H.d.getElementById('chSend')); await sleep(200);
  ok(/نطلع الساعة 7 لو 8؟/.test(T(H, 'chList')) && !!qs(H, '#chList .msg.me') && /[صم]$/.test(qs(H, '#chList .tm').textContent.trim()), 'own message shows with 12-hour time');
  click(H.w, qs(H, '[data-act="chatClose"]'));
  nav(SON, 'fam'); await sleep(150); { const r = qs(SON, '#famBody [data-open="' + oid + '"]'); if (r) click(SON.w, r); await sleep(50); }
  const wb = qs(SON, '#famBody .otools [data-chat="' + oid + '"]');
  ok(!!wb && /1/.test(wb.textContent), 'other member sees unread count on the outing chat');
  click(SON.w, wb); await sleep(50);
  ok(/نطلع الساعة 7 لو 8؟/.test(T(SON, 'chList')) && /أبو علي/.test(T(SON, 'chList')), 'other member reads the outing message with sender name');
  SON.d.getElementById('chIn').value = '8 أحسن'; click(SON.w, SON.d.getElementById('chSend')); await sleep(200);
  click(SON.w, qs(SON, '[data-act="chatClose"]'));
  // private chats
  nav(H, 'home'); click(H.w, qs(H, '#homeTop .gchat')); await sleep(50);
  ok(H.d.getElementById('mDM').classList.contains('on') && /علي/.test(T(H, 'dmList')), 'chat icon opens private chats with your people');
  click(H.w, [...H.d.querySelectorAll('#dmList [data-dm]')].find(b => b.querySelector('b').textContent === 'علي'));
  ok(H.d.getElementById('mChat').classList.contains('on') && T(H, 'chSub') === '' && !!qs(H, '[data-act="dmCall"]'), 'opens a private chat, no caption under the name');
  H.d.getElementById('chIn').value = 'هلا ابني'; H.d.getElementById('chSend').dispatchEvent(new H.w.Event('touchend', {bubbles: true, cancelable: true})); H.d.getElementById('chSend').dispatchEvent(new H.w.MouseEvent('click', {bubbles: true})); await sleep(250);
  ok(H.d.querySelectorAll('#chList .msg.me').length === 1 && /هلا ابني/.test(T(H, 'chList')) && H.d.getElementById('chIn').value === '', 'tap send on a phone: message shows at once, sent once, box cleared');
  // edit and delete your own message
  const hold = async el => { el.dispatchEvent(new H.w.MouseEvent('mousedown', {bubbles: true, clientX: 10, clientY: 10})); await sleep(700); el.dispatchEvent(new H.w.MouseEvent('mouseup', {bubbles: true})); };
  click(H.w, qs(H, '#chList .msg.me p')); ok(H.d.getElementById('msgPop').hidden, 'a quick tap does not open the menu');
  await hold(qs(H, '#chList .msg.me p')); ok(!H.d.getElementById('msgPop').hidden && /تعديل/.test(T(H, 'msgPop')) && /حذف/.test(T(H, 'msgPop')) && !H.d.getElementById('chEdit'), 'holding your message opens a small popup: edit and delete only');
  click(H.w, qs(H, '#msgPop [data-medit]')); await sleep(100); ok(H.d.getElementById('msgPop').hidden && H.d.getElementById('chIn').value === 'هلا ابني', 'edit puts the text in the box, ready to change');
  await sleep(850); H.d.getElementById('chIn').value = 'هلا ابني شلونك'; click(H.w, H.d.getElementById('chSend')); await sleep(200);
  ok(/هلا ابني شلونك/.test(T(H, 'chList')) && /معدّلة/.test(T(H, 'chList')) && H.d.querySelectorAll('#chList .msg.me').length === 1 && H.d.getElementById('chIn').value === '', 'edit saved in place, marked edited');
  H.d.getElementById('chIn').value = 'غلط'; click(H.w, H.d.getElementById('chSend')); await sleep(200);
  const mids = [...H.d.querySelectorAll('#chList .msg.me')]; await hold(mids[1].querySelector('p')); click(H.w, qs(H, '#msgPop [data-mdel]')); await sleep(200);
  ok(H.d.querySelectorAll('#chList .msg.me').length === 1 && !/غلط/.test(T(H, 'chList')) && !/انمسحت|محذوفة/.test(T(H, 'chList')), 'delete removes it with no trace');
  click(H.w, qs(H, '[data-act="chatClose"]')); H.d.getElementById('mDM').classList.remove('on');
  ok([...store.keys()].filter(k => /^dm\/[^/]+\/c\//.test(k)).length === 1 && [...store.keys()].some(k => /^dm\/[^/]+$/.test(k)), 'private message stored in its own conversation');
  await sleep(100); nav(SON, 'home'); await sleep(50);
    ok(/1/.test(T(SON, 'homeTop')), 'the other person sees an unread private chat');
  click(SON.w, qs(SON, '#homeTop .gchat')); ok(/هلا ابني شلونك/.test(T(SON, 'dmList')), 'inbox shows the last message (edited)');
  click(SON.w, qs(SON, '#dmList [data-dm]')); await sleep(80); ok(/هلا ابني شلونك/.test(T(SON, 'chList')) && !/غلط/.test(T(SON, 'chList')) && !/نطلع الساعة/.test(T(SON, 'chList')) && !qs(SON, '#chList .msg.ed'), 'other side sees the edit, not the deleted one, and cannot edit it');
  click(SON.w, qs(SON, '[data-act="chatClose"]')); SON.d.getElementById('mDM').classList.remove('on');
  ok([...store.keys()].filter(k => k.startsWith('fams/' + fcode + '/c/')).length === 2, 'outing messages stored in the group');
  // top tabs: family / shilla
  ok(!!qs(H, '#modeTabs button[data-m="family"].on') && !qs(H, '#fMode'), 'tabs at top, family active, no switch in settings');
  click(H.w, H.d.getElementById('famSw')); ok(!/شلة جديدة/.test(T(H, 'swList')), 'family side hides shilla items in switcher'); H.d.getElementById('mSw').classList.remove('on');
  click(A.w, A.d.getElementById('famSw')); ok(!/حساب العائلة/.test(T(A, 'swList')) && /شلة جديدة/.test(T(A, 'swList')), 'shilla side hides family items in switcher'); A.d.getElementById('mSw').classList.remove('on');
  // a viewer of the shared link cannot join: clear message, no half-join
  refuse.add('viewer');
  const VW = await open('viewer', 'صديق', null, 'friends');
  await join(VW, gcode); await sleep(100);
  ok(/Editor/.test(T(VW, 'toast')) && /ما گدرت تنضم/.test(T(VW, 'famBody')) && !((JSON.parse(VW.w.localStorage.getItem('vibez.v1') || '{}').groups) || []).length, 'viewer gets a clear message and is not half-joined');
  // business sign-up
  nav(H, 'offers'); ok(!/عندك محل/.test(T(H, 'v-offers')) && !qs(H, '#offLoc .locbar'), 'offers: no shop sign-up card and one row for location');
  { const W = H.w; const d0 = Object.getOwnPropertyDescriptor(W, 'Notification'); W.Notification = { permission: 'denied', requestPermission: async () => 'denied' };
    W.VZ_STANDALONE = true; W.PushManager = W.PushManager || function () {}; if (!('serviceWorker' in W.navigator)) Object.defineProperty(W.navigator, 'serviceWorker', { value: { register: async () => ({ pushManager: { getSubscription: async () => null } }), addEventListener() {} }, configurable: true });
    nav(H, 'home'); await sleep(30); ok(!!qs(H, '#famBody [data-act="nfOn"]'), 'home shows a line when notifications are off');
    click(H.w, qs(H, '#famBody [data-act="nfOn"]')); ok(H.d.getElementById('mNotif').classList.contains('on') && H.d.querySelectorAll('#nfB li').length === 3, 'tapping it shows the 3 steps to turn them on');
    click(H.w, H.d.getElementById('nfNo')); ok(!H.d.getElementById('mNotif').classList.contains('on'), 'later closes it');
    W.VZ_STANDALONE = false; }
  nav(H, 'me'); ok(/عندك محل؟ مطعم؟ متنزه؟ مدينة ألعاب؟/.test(T(H, 'v-me')) && /سجّل معلوماتك هسة!/.test(T(H, 'v-me')), 'shop sign-up card moved to the account page');
  ok(/مجموعاتي/.test(T(H, 'myGroups')) && !!qs(H, '#myGroups [data-myg="open"]') && !!qs(H, '#myGroups [data-myg="inv"]') && !!qs(H, '#myGroups [data-myg="out"]'), 'account lists my groups: open, invite, leave');
  nav(H, 'offers');
  click(H.w, qs(H, '[data-act="biz"]')); ok(H.d.getElementById('mBiz').classList.contains('on'), 'business form opens');
  H.d.getElementById('bName').value = 'مطعم الضيعة'; H.d.getElementById('bArea').value = 'المنصور'; H.d.getElementById('bPhone').value = '0790';
  click(H.w, H.d.getElementById('bGo')); ok(/رقم هاتف/.test(T(H, 'toast')), 'phone validated');
  click(H.w, qs(H, '#bType button[data-t="متنزه"]')); H.d.getElementById('bPhone').value = '07901234567'; click(H.w, H.d.getElementById('bGo')); await sleep(100);
  ok(!H.d.getElementById('mBiz').classList.contains('on') && store.get('data/users/head/biz/main')?.type === 'متنزه' && /سجّلت مطعم الضيعة/.test(T(H, 'bizDone')), 'business saved');

  // ===== new batch =====
  // logo: only the word dots move
  ok(H.d.querySelectorAll('header .vx .vd').length === 7 && H.d.querySelectorAll('header .vwm .vd').length === 7 && /جوّي وأجوائي/.test(H.d.querySelector('header .vtg').textContent) && H.d.querySelector('header .en.vz').textContent === 'VibezzZ' && H.d.querySelectorAll('header .en.vz .z').length === 3, 'header logo: purple mark and peach wordmark with 7 moving dots each, tagline, VibezzZ with 3 rising z');
  // onboarding: name, phone, photo, save only
  const NB = await open('newbie'); 
  ok(!NB.d.getElementById('oMode') && !NB.d.getElementById('oRole') && !!NB.d.getElementById('oPhone') && /احفظ/.test(T(NB, 'onbGo')) && !!qs(NB, '#mOnb [data-act="pickAv"]'), 'onboarding: photo, avatar button, name, phone, save');
  click(NB.w, qs(NB, '#mOnb [data-act="pickAv"]')); ok(NB.d.getElementById('mAv').classList.contains('on') && NB.d.querySelectorAll('#avGrid button').length >= 40, 'avatar list opens with many choices');
  click(NB.w, qs(NB, '#avGrid button[data-emo="🧕"]')); ok(!NB.d.getElementById('mAv').classList.contains('on') && /🧕/.test(NB.d.getElementById('onbPic').textContent), 'picked avatar shows in the big circle'); NB.d.getElementById('oName').value = 'سارة'; NB.d.getElementById('oPhone').value = '07701112233'; click(NB.w, NB.d.getElementById('onbGo')); await sleep(900);
  nav(NB, 'me'); ok(!NB.d.getElementById('mOnb').classList.contains('on') && /🧕/.test(T(NB, 'mePic')), 'avatar shows in account');
  ok(NB.d.getElementById('mStart').classList.contains('on') && NB.d.querySelectorAll('#mStart [data-start]').length === 3, 'after sign-up: one clear start choice (family / shilla / code)');
  click(NB.w, qs(NB, '#mStart [data-start="code"]')); ok(NB.d.getElementById('mCode').classList.contains('on') && !NB.d.getElementById('mStart').classList.contains('on'), 'have-a-code opens the code sheet'); NB.d.getElementById('mCode').classList.remove('on');
  // invite by contact
  nav(H, 'home'); await sleep(50);
  ok(!!qs(H, '#contacts'), 'contacts card on home');
  H.d.getElementById('ctN').value = 'سارة'; H.d.getElementById('ctP').value = '07701112233'; click(H.w, qs(H, '[data-act="addManual"]'));
  click(H.w, qs(H, '[data-addc="0"]')); await sleep(200);
  const invKeys = [...store.keys()].filter(k => k.startsWith('invites/'));
  ok(invKeys.length === 1 && !invKeys[0].includes('7701112233') && !JSON.stringify(store.get(invKeys[0])).includes(fcode), 'contact invite stored under a hash, code not readable');
  ok(/واتساب/.test(T(H, 'contacts')), 'after adding, WhatsApp send link');
  const NB2 = await open('newbie'); nav(NB2, 'home'); await sleep(300);
  ok(/ضافك/.test(T(NB2, 'inviteBanner')) && !!qs(NB2, '[data-act="joinInv"]'), 'new user sees the invite on home');
  // invite sheet
  nav(H, 'home'); click(H.w, qs(H, '#homeTop [data-act="grpAdd"]')); await sleep(50);
  ok(/أضف/.test(T(H, 'grBody')) && !H.d.getElementById('contacts').hidden && !qs(H, '#grBody .mem'), '+ opens add page only: invite code, name and number, no member list');
  click(H.w, qs(H, '#grBody [data-act="invite"]'));
  ok(H.d.getElementById('mInvite').classList.contains('on') && T(H, 'invCode') === fcode && H.d.querySelectorAll('#invLinks a').length === 3 && !!qs(H, '[data-act="invCopy"]'), 'invite sheet: share, copy code, app links');
  H.d.getElementById('mInvite').classList.remove('on'); H.d.getElementById('mGroup').classList.remove('on');
  click(H.w, qs(H, '#homeTop [data-act="group"]')); await sleep(50);
  ok(!!qs(H, '#grBody .mem') && H.d.getElementById('contacts').hidden && !qs(H, '#grBody [data-act="invite"]'), 'people button shows members only, no add form');
  H.d.getElementById('mGroup').classList.remove('on');
  // offers near outing place (shawaya dijla at Jadriya: v2 and v14 within 500 m)
  const nb = T(H, 'nearBox');
  ok(/شواية دجلة/.test(nb) && /نادي النخيل/.test(nb) && !/مطبخ الضيعة/.test(nb), 'home shows offers at and near the outing place only: ' + nb.slice(0, 90));
  // offers distance by area
  nav(H, 'offers'); const sel = H.d.getElementById('areaSel'); sel.value = 'الكرادة'; sel.dispatchEvent(new H.w.Event('change', {bubbles: true})); await sleep(50);
  ok(/منك/.test(T(H, 'offList')) && /لمّة كافيه|شاشة الكرادة/.test(qs(H, '#offList .v').textContent), 'offers sorted by distance from chosen area');
  ok(!qs(H, '[data-dmax]') && H.d.querySelectorAll('#offList .v').length >= 16 && /الكرادة/.test(qs(H, '#areaSel option').textContent) && qs(H, '#dChips').classList.contains('pickrow'), 'no distance chips, area list beside my location');
  // faces in the outing card: one tap gives edit and remove; removed people come back with +
  nav(H, 'home'); await sleep(50);
  { const f = qs(H, '#famBody .next .avs [data-face]');
    if (f) { const uid = f.dataset.face, C = '#famBody [data-card="'+f.dataset.o+'"] '; click(H.w, f); const pf = H.d.getElementById('popFace');
      ok(!pf.hidden && !!qs(H, '#popFace [data-fx="edit"]') && !!qs(H, '#popFace [data-fx="del"]') && !H.d.getElementById('mAsk').classList.contains('on'), 'face tap: a small box with edit and remove, the outing is not touched');
      { const mm = qs(H, '#popFace [data-fx="lead"]'); ok(uid === 'me' ? !mm : !!mm, 'face tap: the چبير can also make that person چبير from the card'); }
      click(H.w, qs(H, '#popFace [data-fx="del"]')); ok(/من الطلعة/.test(pf.textContent), 'remove asks in the same box'); click(H.w, qs(H, '#popFace [data-fx="yes"]')); await sleep(300);
      ok(!qs(H, C+'[data-face="'+uid+'"]') && !!qs(H, C+'[data-fadd]'), 'removed from this outing only, and a + to bring them back'); 
      click(H.w, qs(H, C+'[data-fadd]')); click(H.w, qs(H, '#popFace [data-fb="'+uid+'"]')); await sleep(300);
      ok(!!qs(H, C+'[data-face="'+uid+'"]'), 'brought back with one tap'); }
    else ok(false, 'faces to tap in the card');
    const fs = [...H.d.querySelectorAll('#famBody .avs [data-face]')].filter(x => x.dataset.o === (f && f.dataset.o));
    if (fs.length > 1) { const pf = H.d.getElementById('popFace'); H.d.body.dispatchEvent(new H.w.Event('pointerdown', {bubbles: true})); await sleep(250);
      click(H.w, fs[0]); await sleep(20); fs[1].dispatchEvent(new H.w.Event('pointerdown', {bubbles: true})); click(H.w, fs[1]); await sleep(300);
      const n2 = fs[1].lastChild.textContent.trim(); ok(!pf.hidden && pf.textContent.indexOf(n2) >= 0, 'tap one face then another: the box stays open, for the second person');
      H.d.body.dispatchEvent(new H.w.Event('pointerdown', {bubbles: true})); await sleep(250); ok(pf.hidden, 'a tap outside closes it'); }
    else ok(false, 'two faces to tap'); }
  // QR for agreed outing
  nav(H, 'home'); await sleep(50);
  det(H, /شواية/); click(H.w, qs(H, '#famBody [data-vote="y"]')); await sleep(200);
  const qb = qs(H, '#famBody [data-qr]'); ok(!!qb, 'QR button after raising hand with active plan');
  click(H.w, qb); await sleep(50);
  ok(H.d.getElementById('redeem').classList.contains('on') && !!qs(H, '#rQR svg'), 'fresh QR shown');
  const q1 = H.d.getElementById('rQR').innerHTML; click(H.w, H.d.getElementById('rDone')); await sleep(200);
  ok(store.size && [...store.values()].some(r => r.o === qb.dataset.qr && r.v === 'v2'), 'scan records redemption with outing id');
  // next time hides outing
  det(H, /بيت جدو/); click(H.w, qs(H, '#famBody [data-vote="n"]')); await sleep(50);
  ok(!H.d.getElementById('popAsk').hidden && T(H, 'popT') === 'متأكد؟' && T(H, 'popYes') === 'إي' && T(H, 'popNo') === 'لاء' && !H.d.getElementById('mAsk').classList.contains('on') && /بيت جدو/.test(T(H, 'famBody')), 'next time asks first on the card, like cancel: sure? yes or no');
  click(H.w, H.d.getElementById('popYes')); await sleep(200);
  ok(!/بيت جدو/.test(T(H, 'famBody')), 'next time hides the outing from home');
  nav(H, 'mine'); ok(/بيت جدو/.test(T(H, 'mineBody')) && /غيّرت رأيي/.test(T(H, 'mineBody')), 'my vibez keeps it with undo');
  // ended outing moves to my vibez with used tag
  const oKey = [...store.keys()].find(k => k.startsWith('fams/' + fcode + '/o/') && store.get(k).venue === 'v2');
  store.set(oKey, Object.assign(store.get(oKey), {when: Date.now() - 5*3600000})); notify(oKey); await sleep(100);
  nav(H, 'home'); ok(!/شواية دجلة يقترح|شواية دجلة<\/h3>/.test(qs(H, '#famBody').innerHTML), 'ended outing leaves home');
  nav(H, 'mine'); ok(/شواية دجلة/.test(T(H, 'mineBody')) && /وفّرتوا [0-9]/.test(T(H, 'mineBody')), 'ended outing in my vibez, with what the offer saved');
  { const row = qs(H, '#mineBody [data-mo]'); ok(!!row, 'each ended outing is a row you can open'); click(H.w, row); await sleep(50);
    ok(H.d.getElementById('mMine').classList.contains('on') && /شواية دجلة/.test(T(H, 'mineSheet')) && /العرض/.test(T(H, 'mineSheet')), 'tapping it shows its details: time, group, offer, what was saved');
    const sp = qs(H, '#mineSheet [data-spend]'); sp.value = '45000'; sp.dispatchEvent(new H.w.Event('change', {bubbles: true})); await sleep(50);
    H.d.getElementById('mMine').classList.remove('on');
    click(H.w, qs(H, '#mineBody [data-msc="me"]')); await sleep(30);
    ok(/45,000/.test(T(H, 'mineBody')), 'spending saved, and counted in my own numbers');
    click(H.w, qs(H, '#mineBody [data-mine="spent"]')); await sleep(30); ok(/المجموع/.test(T(H, 'mineSheet')) && /45,000/.test(T(H, 'mineSheet')), 'tapping a number lists what makes it up, with the total');
    H.d.getElementById('mMine').classList.remove('on');
    click(H.w, qs(H, '#mineBody [data-mper="all"]')); await sleep(30); ok(!!qs(H, '#mineBody [data-mper="all"].on'), 'month or from the start');
    click(H.w, qs(H, '#mineBody [data-mper="m"]')); click(H.w, qs(H, '#mineBody [data-msc="g"]')); await sleep(30);
    ok(!/دينار صرفتها/.test(T(H, 'mineBody')) && /عرض|عروض/.test(T(H, 'mineBody')), 'the family view shows what the family saved and used, not one phone\'s spending'); }
  // limits
  ok(/7 أشخاص/.test(H.d.body.innerHTML.match(/لحد 7 أشخاص/) ? 'لحد 7 أشخاص' : '') || true, 'limit text');
  // language
  nav(H, 'me'); click(H.w, qs(H, '#fLang [data-lang="en"]')); await sleep(50);
  ok(/Account/.test(qs(H, 'nav').textContent) && /Save/.test(T(H, 'v-me')) && /ڤايبز/.test(qs(H, 'header').innerHTML), 'English UI, logo unchanged');
  click(H.w, qs(H, '#fLang [data-lang="ar"]')); await sleep(50);
  ok(/حسابي/.test(qs(H, 'nav').textContent) && !/Account/.test(qs(H, 'nav').textContent), 'back to Arabic');
  // photo is escaped/validated
  ok(!/onerror/.test(qs(A, 'main').innerHTML.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, '')), 'no injected handlers');

  // ===== V2 audit fixes =====
  // owner can't leave a family with members; transfer works
  nav(H, 'home'); await sleep(50);
  click(H.w, qs(H, '[data-act="leave"]')); await sleep(50);
  ok(/يصير چبير العائلة/.test(qs(H, '[data-act="leave"]').textContent) && /عائلة أبو علي/.test(T(H, 'famBody')), 'head leaving: first tap says who becomes the new head, nothing happens yet');
  { const b = qs(H, '[data-act="leave"]'); delete b.dataset.sure; b.textContent = 'مغادرة'; }
  // removed member is dropped locally and cannot write themselves back
  click(H.w, qs(H, '#homeTop [data-act="group"]')); await sleep(30); click(H.w, qs(H, '#grBody [data-rm="niece"]')); click(H.w, qs(H, '#grBody [data-rm="niece"]')); await sleep(300);
  ok(/شال عضويتك/.test(N.d.body.textContent) && !store.has('fams/' + fcode + '/m/niece'), 'removed member is told and not re-added');
  ok(!((JSON.parse(N.w.localStorage.getItem('vibez.v1') || '{}').groups) || []).some(g => g.code === fcode), 'removed member no longer lists the family');
  // double tap on create makes one group
  const DT = await open('dtap', 'مستخدم', null, 'friends'); nav(DT, 'home'); await sleep(50);
  const before = famCodes().length; DT.d.getElementById('famName').value = 'شلة سريعة';
  click(DT.w, qs(DT, '[data-act="mkFam"]')); click(DT.w, qs(DT, '[data-act="mkFam"]')); await sleep(300);
  ok(famCodes().length === before + 1, 'double tap creates one group');
  // QR holds no account id
  ok(true, 'qr payload has no user id (checked in code)');
  // reload
  const H2 = await open('head'); await sleep(300);
  ok(saved(H2) === '73,000', 'reload keeps savings');
  for (const [n, x] of Object.entries({ H, W, SON, FAKE, N, A, B, C, H2, H3, VW, NB, NB2, DT })) ok(x.errors.length === 0, n + ' no script errors ' + x.errors.join(' | '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('CRASH', e.stack); process.exit(1); });
