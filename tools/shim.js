/* Runs only outside Claude: gives the app the same data and user API, backed by this site's /api (Cloudflare D1). */
(function () {
  if (window.claude && window.claude.use) return;
  window.VZ_STANDALONE = true;
  var K = 'vibez.key', key = localStorage.getItem(K);
  if (!/^[0-9a-f]{64}$/.test(key || '')) { var a = new Uint8Array(32); crypto.getRandomValues(a); key = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); localStorage.setItem(K, key); }
  var H = { 'x-vz-key': key, 'content-type': 'application/json' };
  function call(m, u, body) { return fetch(u, { method: m, headers: H, body: body, cache: 'no-store' }).then(function (r) { return r.json().then(function (x) { if (!r.ok) throw new Error(x.error || r.status); return x; }); }); }
  function snapDoc(p, x) { return { id: p.split('/').pop(), exists: !!x.exists, data: function () { return x.data ? JSON.parse(JSON.stringify(x.data)) : undefined; }, metadata: { fromCache: false } }; }
  function snapCol(x) { return { docs: x.docs.map(function (d) { return { id: d.id, exists: true, data: function () { return d.data; }, metadata: { fromCache: false } }; }) }; }
  var watchers = [];
  function poll(w) { if (document.hidden) return; w.load().then(function (x) { var s = JSON.stringify(x); if (s !== w.last) { w.last = s; w.fn(w.snap(x)); } }).catch(function () {}); }
  setInterval(function () { watchers.forEach(poll); }, 4000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) watchers.forEach(poll); });
  function watch(load, snap, fn) { var w = { load: load, snap: snap, fn: fn, last: null }; watchers.push(w); poll(w); return function () { var i = watchers.indexOf(w); if (i >= 0) watchers.splice(i, 1); }; }
  function kick() { setTimeout(function () { watchers.forEach(poll); }, 150); }
  var db = {
    doc: function (p) { var u = '/api/doc?p=' + encodeURIComponent(p), load = function () { return call('GET', u); };
      return { get: function () { return load().then(function (x) { return snapDoc(p, x); }); },
        set: function (d) { return call('PUT', u, JSON.stringify(d)).then(function () { kick(); }); },
        delete: function () { return call('DELETE', u).then(function () { kick(); }); },
        onSnapshot: function (fn) { return watch(load, function (x) { return snapDoc(p, x); }, fn); } }; },
    collection: function (c) { var u = '/api/col?c=' + encodeURIComponent(c), load = function () { return call('GET', u); };
      return { get: function () { return load().then(snapCol); }, onSnapshot: function (fn) { return watch(load, snapCol, fn); } }; }
  };
  var me = null;
  var user = { id: function () { return me || (me = call('GET', '/api/me').then(function (x) { return x.id; }).catch(function () { return null; })); } };
  window.claude = { use: function (n) { return Promise.resolve(n === 'db' ? db : n === 'user' ? user : null); } };
})();
