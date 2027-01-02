const { JSDOM, VirtualConsole } = require('jsdom');
const _oDay = (X, n) => { const d = new Date(); d.setDate(d.getDate() + n); X.d.getElementById('oDate').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const _oPick = (X, name) => { const s = X.d.getElementById('oPlaceSel'), o = [...s.options].find(o => o.textContent.includes(name)); if (o) { s.value = o.value; s.dispatchEvent(new X.w.Event('change')); } return !!o; };
const _oNew = (X, text) => { X.d.querySelector('[data-oadd]').dispatchEvent(new X.w.MouseEvent('click', {bubbles: true})); X.d.getElementById('oPlace').value = text; X.d.getElementById('oPlace').dispatchEvent(new X.w.Event('input')); };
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
const RAW = (x, id) => x.d.getElementById(id).textContent;
(async () => {
  const errs = [];
  // fresh user, step by step
  const N = await open('v3user'); errs.push(N.errors);
  const onb = N.d.getElementById('mOnb');
  ok(onb.classList.contains('on') && !onb.classList.contains('step2') && /رتّبوا طلعاتكم سوا/.test(onb.textContent), 'first screen explains the purpose in one line');
  ok(N.d.querySelectorAll('#mOnb .intro > div').length === 4 && /گشتات/.test(N.d.querySelector('#mOnb .intro').textContent), 'four simple steps: suggest, raise hand, save, explore');
  click(N.w, qs(N, '[data-act="onbNext"]')); ok(onb.classList.contains('step2'), 'next goes to the short profile');
  N.d.getElementById('oName').value = 'مرتضى'; click(N.w, N.d.getElementById('onbGo')); await sleep(300);
  ok(N.d.getElementById('mStart').classList.contains('on'), 'one start choice after profile');
  click(N.w, qs(N, '[data-start="family"]'));
  ok(N.d.getElementById('mNew').classList.contains('on') && !N.d.getElementById('famFullW') && /افتح حساب العائلة/.test(T(N, 'newT')), 'family sheet asks only the family name');
  N.d.getElementById('famName').value = 'عائلة مرتضى';
  click(N.w, qs(N, '[data-act="mkFam"]')); await sleep(400);
  ok(!N.d.getElementById('mNew').classList.contains('on'), 'sheet closes after creating');
  ok(!!qs(N, '#homeTop .gbar') && /عائلة مرتضى/.test(T(N, 'homeTop')), 'home starts with the group bar');
  ok(!/ادعو أهلك/.test(RAW(N, 'famBody')) && !!qs(N, '#homeTop [data-act="grpAdd"]'), 'alone: no repeated invite card, the + at the top adds people');
  ok(N.d.querySelectorAll('#famBody [data-act="newOut"]').length === 1, 'one clear suggest-outing button');
  ok(N.w.getComputedStyle(N.d.getElementById('famSw')).display === 'none', 'family mode: no switcher chip (one family)');
  ok(!qs(N, '#famBody [data-act="mkFam"]') && !qs(N, '#famBody #famCode') && !qs(N, '#famBody #contacts'), 'no forms or contacts on home');
  // outing
  click(N.w, qs(N, '#famBody [data-act="newOut"]'));
  _oPick(N, 'شواية'); _oDay(N, 1); click(N.w, N.d.getElementById('oGo')); await sleep(300);
  const nx = qs(N, '#famBody .next');
  ok(!!nx && /الطلعة الجاية/.test(RAW(N, 'famBody')) && /شواية/.test(nx.textContent), 'next outing is the big card');
  ok(!qs(N, '#famBody .next [data-callo]') && !!qs(N, '#famBody .next .otools [data-chat]') && /1 من 1/.test(RAW(N, 'famBody')) && !/الاتصال/.test(nx.textContent) && !/التفاصيل/.test(nx.textContent), 'home card: who is coming, chat, no call, no details button');
  { const v = qs(N, '#famBody .next .vote.v3'); ok(!!v && v.querySelectorAll('button[data-vote]').length === 3 && /رافع إيدي/.test(v.textContent) && /منزّل إيدي حالياً/.test(v.textContent) && /المرّة الجاية/.test(v.textContent), 'home card: three answers, in, not now, next time'); }
  { const mt = qs(N, '#famBody .next .meet'); ok(!mt || (mt.parentElement.classList.contains('mrow') && !!mt.parentElement.querySelector('.otools [data-chat]')), 'meeting place and chat share one row'); }
  ok(N.d.querySelectorAll('#famBody .next .avs .p').length === 1, 'next card shows every member face');
  { const gb = N.w.Element.prototype.getBoundingClientRect; N.w.Element.prototype.getBoundingClientRect = () => ({top: 200, bottom: 240, left: 20, right: 300, width: 280, height: 40});
    N.w.maybeCoach(); await new Promise(r => setTimeout(r, 1100));
    ok(!N.d.getElementById('tip').hidden && /العائلة لأهلك، والشلة لأصدقائك/.test(N.d.getElementById('tip').textContent), 'first use: a short hint explains the family and shilla tabs');
    click(N.w, qs(N, '#tip [data-hint-ok]')); await new Promise(r => setTimeout(r, 1800));
    ok(/اضغط على الطلعة/.test(N.d.getElementById('tip').textContent) && !N.d.getElementById('tip').hidden, 'after "تمام", the next hint: tap the outing');
    click(N.w, qs(N, '#tip [data-hint-ok]')); await new Promise(r => setTimeout(r, 1800)); click(N.w, qs(N, '#tip [data-hint-ok]')); await new Promise(r => setTimeout(r, 1800));
    const hs = JSON.parse(N.w.localStorage.getItem('vibez.v1') || '{}').hints || {};
    ok(hs.tabs && hs.card && hs.dms && N.d.getElementById('tip').hidden, 'each hint shows once and is remembered');
    N.w.Element.prototype.getBoundingClientRect = gb; }
  click(N.w, qs(N, '#famBody .next')); ok(!N.d.getElementById('mOutDet').classList.contains('on') && !!qs(N, '#famBody .next .ohead h3') && !!qs(N, '#famBody .next .ohead [data-delask]') && !!qs(N, '#famBody .next [data-edwhen]'), 'everything stays in the home card: name with cancel on its row, time you can change, no separate page');
  ok(/✓ رافع إيدي/.test(T(N, 'famBody')), 'raised hand button shows a tick in the card');
  openGr(N); await new Promise(r => setTimeout(r, 30)); ok(N.d.documentElement.classList.contains('lock'), 'page behind is frozen while a sheet is open'); N.d.getElementById('mGroup').classList.remove('on');
  click(N.w, qs(N, '#famBody .next [data-edwhen]')); ok(!N.d.getElementById('popWhen').hidden && N.d.querySelectorAll('#popWhen [data-wd]').length === 7 && !!qs(N, '#popWhen [data-wh="24"]'), 'tapping the time opens a small box with days and hours'); click(N.w, qs(N, '#popWhen [data-wno]'));
  await new Promise(r => setTimeout(r, 30)); ok(!N.d.documentElement.classList.contains('lock'), 'page unfrozen after closing');
  { const w8 = ms => new Promise(r => setTimeout(r, ms));
    // refresh keeps the cards: the last known group shows at once and updates in place
    await w8(600); const gk = Object.keys(N.w.localStorage).find(k => k.startsWith('vibez.gc.'));
    ok(!!gk, 'last group data kept on the phone');
    N.w.watchFam(); ok(/شواية/.test(N.d.getElementById('famBody').textContent) && !/جاري التحميل/.test(N.d.getElementById('famBody').textContent), 'reopening shows the cards at once, no blank');
    await w8(300);
    // back goes one level: outing details, then home; tabs go back to home
    click(N.w, qs(N, '#homeTop [data-act="group"]')); await w8(80);
    ok(N.d.getElementById('mGroup').classList.contains('on') && N.w.history.state && N.w.history.state.vz === 1, 'an open page owns one back step');
    N.w.history.back(); await w8(120);
    ok(!N.d.getElementById('mGroup').classList.contains('on'), 'back closes the open page, not the app');
    nav(N, 'offers'); await w8(80); N.w.history.back(); await w8(120);
    ok(qs(N, 'nav button[data-v="home"]').classList.contains('on'), 'back from another tab goes home');
    await w8(80); ok(!(N.w.history.state && N.w.history.state.vz), 'on home no extra back step, so back leaves the app as usual');
  }
  // second outing goes to the list
  click(N.w, qs(N, '#famBody [data-act="newOut"]'));
  _oNew(N, 'بيت جدو'); _oDay(N, 5); click(N.w, N.d.getElementById('oGo')); await sleep(300);
  ok(N.d.querySelectorAll('#famBody .orow[data-open]').length === 1 && /بعدها/.test(RAW(N, 'famBody')), 'later outings are short rows');
  // group sheet
  click(N.w, qs(N, '#homeTop [data-act="group"]'));
  ok(N.d.getElementById('mGroup').classList.contains('on') && /أفراد العائلة/.test(T(N, 'grBody')) && /1 من 7/.test(T(N, 'grBody')) && !qs(N, '#grBody [data-act="invite"]') && !!qs(N, '#grBody .sbar .sback'), 'group sheet: back button on top, members, limit, no add form');
  click(N.w, qs(N, '[data-act="grClose"]'));
  // chat entry: one on home
  ok(![...N.d.querySelectorAll('#v-home [data-chat]')].some(b => !b.closest('.next')) && !!qs(N, '#homeTop [data-act="dms"]') && !qs(N, '#v-home #contacts') && !qs(N, '#v-home #people') && !qs(N, '#homeTop .stack') && !!qs(N, '#homeTop .gppl[data-act="group"]') && !!qs(N, '#homeTop [data-act="grpAdd"]'), 'home: four buttons, add, people, chats and call, no faces');
  click(N.w, qs(N, '#famBody [data-act="newOut"]')); ok(N.d.querySelectorAll('#oHr option').length === 12 && !!qs(N, '#oAP [data-ap="pm"].on') && N.d.getElementById('oTime').value === '19:00', 'outing time picker is 12-hour (7 PM)'); { const tp = N.d.getElementById('oTimePick'); tp.value = '07:00'; tp.dispatchEvent(new N.w.Event('change')); ok(N.d.getElementById('oTime').value === '07:00' && /7:00 ص/.test(N.d.getElementById('oTimeT').textContent), 'clock sets 7:00 in the morning'); } N.d.getElementById('mOut').classList.remove('on');
  ok([...N.d.querySelectorAll('.modal')].filter(m => m.id !== 'mOnb' && m.id !== 'mCall' && m.id !== 'mAsk' && m.id !== 'mOutDet' && m.id !== 'mGroup' && m.id !== 'mVenue' && m.id !== 'mEdm' && m.id !== 'mMine' && m.id !== 'mNotif').every(m => m.querySelector('.sbar .sback')), 'every sheet has a back button at the top');
  // offers page shows plan state
  nav(N, 'offers'); ok(!N.d.getElementById('planPill'), 'no free-offers line on offers');
  // account order: profile, plans, settings
  const meIds = [...N.d.querySelectorAll('#v-me > *')].map(e => e.id || (e.querySelector('h3') || {}).textContent);
  ok(meIds[0] === 'حسابي' && !!qs(N, '#v-me [data-act="settings"]') && !!qs(N, '#mSet #fLang') && !!qs(N, '#mSet #fNotif') && !!qs(N, '#mSet #fPhoneOn') && !qs(N, '#v-me #fLang'), 'account: profile first, settings moved to their own page');
  // friends tab
  click(N.w, qs(N, '#modeTabs button[data-m="friends"]')); await sleep(100); nav(N, 'home');
  ok(!!qs(N, '#famBody [data-act="mkNew"]') && /افتح شلتك/.test(RAW(N, 'famBody')), 'friends tab without a group: clear start card');
  click(N.w, qs(N, '#famBody [data-act="mkNew"]')); ok(/شلة/.test(T(N, 'newT')), 'shilla sheet opens');
  N.d.getElementById('famName').value = 'شلة الجمعة'; click(N.w, qs(N, '[data-act="mkFam"]')); await sleep(400);
  ok(/شلة الجمعة/.test(T(N, 'homeTop')) && !!N.d.querySelector('#homeTop .gpick[data-act="famSwitch"]') && N.w.getComputedStyle(N.d.getElementById('famSw')).display === 'none', 'shilla made, group picker sits under the greeting, not in the header');
  click(N.w, qs(N, '#homeTop .gpick')); ok(N.d.getElementById('mSw').classList.contains('on'), 'group picker under the greeting opens the switcher'); N.d.getElementById('mSw').classList.remove('on');
  // code sheet
  click(N.w, N.d.getElementById('famSw')); click(N.w, qs(N, '#swList [data-swnew="friends"]')); ok(N.d.getElementById('mNew').classList.contains('on'), 'new shilla from switcher'); N.d.getElementById('mNew').classList.remove('on');
  N.d.getElementById('famCode').value = 'ZZZZZZ'; click(N.w, qs(N, '[data-act="joinFam"]')); await sleep(300);
  ok(/ZZZZZZ|ما|رمز/.test(T(N, 'codeNote') + T(N, 'toast')), 'wrong code explains itself');
  // English
  nav(N, 'me'); click(N.w, qs(N, '#fLang [data-lang="en"]')); nav(N, 'home'); await sleep(50);
  ok(N.d.documentElement.getAttribute('dir') === 'rtl' && N.w.getComputedStyle(N.d.querySelector('main')).direction !== 'ltr', 'English keeps the app right to left');
  ok(/Explore/.test(qs(N, 'nav').textContent) && /All deals are free/.test(N.d.body.textContent), 'English covers Explore and the free deals line');
  ok(!/[\u0600-\u06FF]/.test(qs(N, 'nav').textContent) && !/[\u0600-\u06FF]/.test(qs(N, '#modeTabs').textContent), 'nav and fam/squad tabs fully English');
  ok(/Next outing|Post an outing|No outing coming up/.test(RAW(N, 'famBody')) && /شلة الجمعة/.test(T(N, 'homeTop')), 'English covers the new home, group names untouched');
  // v4: header, settings, developer page, avatar tile, swipes, intro
  click(N.w, qs(N, '#fLang [data-lang="ar"]')); await sleep(50);
  ok(!!qs(N, 'header .hname .vwm') && /VibezzZ/.test(qs(N, 'header .hname').textContent) && !!qs(N, 'header [data-act="settings"]'), 'app name beside the logo and a settings button in the header');
  click(N.w, qs(N, 'header [data-act="settings"]')); ok(N.d.getElementById('mSet').classList.contains('on') && /تفعيل الإشعارات/.test(T(N, 'mSet')) && /تفعيل صوت النغمة للتطبيق/.test(T(N, 'mSet')) && /إظهار رقم هاتفي/.test(T(N, 'mSet')), 'settings page with the new names');
  click(N.w, qs(N, '#mSet [data-act="dev"]')); ok(N.d.getElementById('mDev').classList.contains('on') && N.d.querySelectorAll('#stars button').length === 5, 'developer page with five stars');
  click(N.w, qs(N, '#stars [data-star="4"]')); await sleep(50); ok(N.d.querySelectorAll('#stars button.on').length === 4 && /شكراً/.test(T(N, 'rateNote')), 'rating fills four stars and thanks');
  click(N.w, qs(N, '#mDev [data-act="policy"]')); ok(N.d.getElementById('mPol').classList.contains('on') && /موقعك/.test(T(N, 'mPol')), 'privacy policy opens');
  ['mPol','mDev','mSet'].forEach(id => N.d.getElementById(id).classList.remove('on'));
  ok(!!qs(N, '#v-me .avtile[data-act="pickAv"]'), 'avatar is a tile beside the photo button');
  ok(!N.d.getElementById('intro') || N.d.getElementById('intro').classList.contains('out'), 'intro is gone after a moment');
  // swipes on the next outing
  nav(N, 'home'); await sleep(50); click(N.w, qs(N, '#modeTabs button[data-m="family"]')); await sleep(100); nav(N, 'home'); await sleep(50);
  const nx4 = qs(N, "#famBody .out.next");
  if (nx4) {
    const oid = nx4.dataset.card;
    N.w.vzSwipe(nx4, "r"); ok(N.d.getElementById('mAsk').classList.contains('on') && /المرة الجاية/.test(T(N, 'mAsk')), 'swipe right asks before next time');
    click(N.w, N.d.getElementById('askYes')); await sleep(300);
    N.w.vzSwipe(qs(N, '[data-card="'+oid+'"][data-swl]')|| nx4, 'l'); await sleep(300);
    ok(/رفعت إيدك/.test(T(N, 'toast')), 'swipe left raises your hand');
    N.w.vzSwipe(qs(N, '[data-card="'+oid+'"][data-hold]')|| nx4, 'h'); ok(N.d.getElementById('mAsk').classList.contains('on') && /تحذف الطلعة/.test(T(N, 'mAsk')), 'long press asks before deleting');
    N.d.getElementById('mAsk').classList.remove('on');
  } else ok(false, 'a next outing to swipe');
  // explore: the family / squad switch follows the tap
  nav(N, 'explore'); await sleep(80); click(N.w, qs(N, '#modeTabs button[data-m="friends"]')); await sleep(50);
  ok(qs(N, '#modeTabs button[data-m="friends"]').classList.contains('on') && !qs(N, '#modeTabs button[data-m="family"]').classList.contains('on') && N.d.body.dataset.mode === 'friends', 'explore: tapping the squad tab switches the highlight and colours too');
  click(N.w, qs(N, '#modeTabs button[data-m="family"]')); await sleep(50); nav(N, 'home'); await sleep(80);
  // status buttons answer at once
  { const nxs = qs(N, '#famBody .next'); if (nxs) { const b = qs(N, '#famBody [data-st="way"]') || qs(N, '#famBody [data-st]');
      if (b) { const k = b.dataset.st; click(N.w, b); ok(qs(N, '#famBody [data-st="'+k+'"]').classList.contains('on'), 'status turns on the moment you tap it'); } else ok(false, 'status buttons in the outing');
      N.w.closeOD(); } }
  // cancel outing: a small box next to the button asks first
  { const nx5 = qs(N, '#famBody .next'); if (nx5) { const cb = qs(N, '#famBody .next .ohead [data-delask]');
      if (cb) { click(N.w, cb); ok(!N.d.getElementById('popAsk').hidden && /تلغي الطلعة/.test(T(N, 'popAsk')) && !N.d.getElementById('mAsk').classList.contains('on'), 'cancel (on the name row) asks in a small box at the button'); click(N.w, N.d.getElementById('popNo')); }
      N.w.closeOD(); } }
  // effects: cancel evaporates the card, next time flies it to My Vibez
  { const EP = N.w.Element.prototype, ga = EP.animate, gb = EP.getBoundingClientRect, anims = [];
    EP.animate = function () { const a = { onfinish: null, el: this }; anims.push(a); setTimeout(() => a.onfinish && a.onfinish(), 20); return a; };
    EP.getBoundingClientRect = function () { return { left: 10, top: 100, width: 300, height: 200, right: 310, bottom: 300 }; };
    const nx6 = qs(N, '#famBody .next');
    if (nx6) { N.w.flyToMine(nx6); ok(!!qs(N, 'body > .fxghost') && nx6.style.visibility === 'hidden', 'next time: a copy of the card flies toward My Vibez');
      await sleep(80); ok(!qs(N, 'body > .fxghost') && qs(N, 'nav button[data-v="mine"]').classList.contains('bump'), 'it lands on the My Vibez tab, which bounces'); nx6.style.visibility = '';
      let gone = false; N.w.vapor(nx6, () => { gone = true; }); ok(!!qs(N, 'body > .fxlay i') && !gone, 'cancel: the card turns to vapor first');
      await sleep(80); ok(gone, 'then the outing is removed'); nx6.style.pointerEvents = ''; }
    else ok(false, 'a card for the effects');
    N.w.matchMedia = () => ({ matches: true }); let q = false; N.w.vapor(nx6, () => { q = true; }); ok(q, 'reduced motion: no effect, removed at once');
    delete N.w.matchMedia; EP.animate = ga; EP.getBoundingClientRect = gb; }
  {
    const av = qs(N, '#famBody .next .avs .p'); const ev = new N.w.Event('contextmenu', {bubbles: true, cancelable: true}); av.dispatchEvent(ev); ok(ev.defaultPrevented, 'no save-image menu on a face'); }
  // no zoom: viewport locked, pinch and double tap blocked
  { const vp = qs(N, 'meta[name="viewport"]').getAttribute('content'); ok(/maximum-scale=1/.test(vp) && /user-scalable=no/.test(vp), 'zoom is off in the page settings');
    const g = new N.w.Event('gesturestart', {cancelable: true}); N.d.dispatchEvent(g); ok(g.defaultPrevented, 'iPhone pinch is blocked');
    const d = new N.w.Event('dblclick', {cancelable: true, bubbles: true}); N.d.body.dispatchEvent(d); ok(d.defaultPrevented, 'double tap does not zoom'); }
  // haptics: each action vibrates by its weight, and the setting turns it off
  { const vib = []; N.w.navigator.vibrate = p => { vib.push(p); return true; };
    const nx7 = qs(N, '#famBody .next'); const yb = nx7 && qs(N, '#famBody .next [data-vote="y"]');
    if (yb) { vib.length = 0; click(N.w, yb); ok(vib.length === 1 && Array.isArray(vib[0]), 'raising your hand gives one success pulse, not two'); }
    vib.length = 0; click(N.w, qs(N, 'nav button[data-v="offers"]')); ok(vib.length === 1 && vib[0] === 6, 'a plain tap gives a light tick'); nav(N, 'home'); await sleep(50);
    await sleep(250); vib.length = 0; N.w.toast('ما وصلت، حاول مرة ثانية.'); ok(vib.length === 1 && vib[0].length === 5, 'an error gives a stronger buzz');
    vib.length = 0; N.w.delGo('nope', null); await sleep(30); ok(Array.isArray(vib[0]) && vib[0][0] === 35, 'delete or cancel gives a warning pulse');
    ok(/تفعيل الاهتزاز/.test(N.d.getElementById('mSet').textContent), 'settings has a vibration switch');
    N.d.getElementById('fVib').click(); vib.length = 0; N.w.vzBuzz('ok'); ok(vib.length === 0 && !N.d.getElementById('fVib').classList.contains('on'), 'vibration off: nothing buzzes'); N.d.getElementById('fVib').click(); delete N.w.navigator.vibrate; }
  // review suggestions: hints leave by themselves after two seconds; next outing before the invite card
  { const NT = await open('t2s', 'تجربة'); nav(NT, 'home'); NT.d.getElementById('famName').value = 'عائلة ت'; click(NT.w, qs(NT, '[data-act="mkFam"]')); await sleep(1500);
    const gb2 = NT.w.Element.prototype.getBoundingClientRect; NT.w.Element.prototype.getBoundingClientRect = () => ({top: 200, bottom: 240, left: 20, right: 300, width: 280, height: 40});
    NT.d.querySelectorAll('.modal.on').forEach(m => m.classList.remove('on')); NT.w.maybeCoach(); await sleep(1100);
    const tp = NT.d.getElementById('tip'); const shown = !tp.hidden, txt = tp.textContent; await sleep(2300);
    const hs2 = JSON.parse(NT.w.localStorage.getItem('vibez.v1') || '{}').hints || {};
    ok(shown && /العائلة لأهلك/.test(txt) && hs2.tabs && (tp.hidden || tp.textContent !== txt), 'a hint shows, then leaves by itself after two seconds and is remembered');
    NT.w.Element.prototype.getBoundingClientRect = gb2;
    const fb = NT.d.getElementById('famBody').innerHTML; ok(fb.indexOf('data-act="invite"') < 0 && fb.indexOf('data-act="newOut"') >= 0, 'suggest button there, no repeated invite card'); }
  const all = [N.errors].flat(); ok(all.length === 0, 'no script errors ' + all.join(' | '));
  console.log(fails ? 'FAILED ' + fails : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(1); });
