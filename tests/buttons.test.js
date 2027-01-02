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
const T = (x, id) => x.d.getElementById(id).textContent;
const nav = (x, v) => click(x.w, qs(x, 'nav button[data-v="' + (v === 'fam' ? 'home' : v) + '"]'));
async function makeGroup(x, kind, name, full) {
  nav(x, 'fam'); if (qs(x, '[data-act="newGroup"]')) click(x.w, qs(x, '[data-act="newGroup"]'));
  x.d.getElementById('famName').value = name; if (full) x.d.getElementById('famFull').value = full;
  click(x.w, qs(x, '[data-act="mkFam"]')); await sleep(300);
}
async function join(x, code, full, rel) {
  nav(x, 'fam'); x.d.getElementById('famCode').value = code; click(x.w, qs(x, '[data-act="joinFam"]')); await sleep(150);
  if (full !== undefined) { x.d.getElementById('jFull').value = full; click(x.w, qs(x, '#jRel button[data-r="' + rel + '"]')); click(x.w, x.d.getElementById('jGo')); await sleep(300); }
}
const saved = x => { nav(x, 'mine'); const b = x.d.querySelector('#mineBody .stat b'); return b ? b.textContent : ''; };
const famCodes = () => [...store.keys()].filter(k => /^fams\/[A-Z0-9]{6}$/.test(k)).map(k => k.split('/')[1]);
function venue(x, id) { nav(x, 'offers'); click(x.w, qs(x, '#offList .v[data-v="' + id + '"]')); }
async function redeem(x, id) { venue(x, id); const b = qs(x, '#venueSheet [data-act="redeem"]'); if (!b || b.disabled) { click(x.w, qs(x, '#venueSheet [data-act="close"]')); return false; } click(x.w, b); await sleep(50); click(x.w, x.d.getElementById('rDone')); await sleep(150); return true; }

(async () => {
  const H = await open('head', 'أبو علي');
  nav(H,'home'); H.d.getElementById('famName').value='عائلة'; click(H.w, qs(H,'[data-act="mkFam"]')); await sleep(300);
  click(H.w, qs(H,'#famBody [data-act="newOut"]')); { const sl = H.d.getElementById('oPlaceSel'), op = [...sl.options].find(o => o.textContent.includes('شواية')); sl.value = op.value; sl.dispatchEvent(new H.w.Event('change')); const d1 = new Date(); d1.setDate(d1.getDate() + 1); H.d.getElementById('oDate').value = d1.getFullYear() + '-' + String(d1.getMonth() + 1).padStart(2, '0') + '-' + String(d1.getDate()).padStart(2, '0'); } click(H.w, H.d.getElementById('oGo')); await sleep(300);
  const errs = [];
  H.w.addEventListener('error', e => errs.push(e.message));
  const skip = /leave|rm|del|cancel|noPhoto|pickPhoto|chatClose|close/;
  for (const lang of ['ar','en']) for (const mode of ['family','friends']) for (const v of ['home','offers','mine','me']) {
    click(H.w, qs(H, '#modeTabs button[data-m="'+mode+'"]')); await sleep(60);
    nav(H, v); await sleep(60);
    const btns = [...H.d.querySelectorAll('section.on button, header button')].filter(b => !skip.test((b.dataset.act||'')+(b.dataset.rm?'rm':'')+(b.dataset.del?'del':'')+(b.dataset.cancel?'cancel':'')));
    for (const b of btns.slice(0, 40)) { try { b.dispatchEvent(new H.w.MouseEvent('click',{bubbles:true})); } catch(e) { errs.push('throw '+e.message); } await sleep(15); H.d.querySelectorAll('.modal.on').forEach(m => m.classList.remove('on')); H.d.getElementById('redeem').classList.remove('on'); }
    if (lang === 'en' && v === 'me') {}
  }
  nav(H,'me'); click(H.w, qs(H,'#fLang [data-lang="en"]')); await sleep(50);
  for (const v of ['home','offers','mine','me']) { nav(H, v); await sleep(80); }
  console.log('errors:', JSON.stringify([...new Set(errs.concat(H.errors))]).slice(0, 2000));
  const leftovers = H.d.body.innerText || H.d.body.textContent;
  process.exit(0);
})();