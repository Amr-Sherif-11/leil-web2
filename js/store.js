/* تخزين ليل: IndexedDB للمحادثات والذاكرة (مفيش سقف ٥ ميجا زي localStorage)، localStorage للحاجات الصغيرة */
window.LeilStore = (function () {
  const DB = 'leil-db', ST = 'kv';
  const cache = new Map();
  let dbp = null, ok = false, err = '';

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      let rq;
      try { rq = indexedDB.open(DB, 1); } catch (e) { rej(e); return; }
      rq.onupgradeneeded = () => { const d = rq.result; if (!d.objectStoreNames.contains(ST)) d.createObjectStore(ST); };
      rq.onsuccess = () => { ok = true; res(rq.result); };
      rq.onerror = () => rej(rq.error || new Error('IndexedDB فشل'));
      rq.onblocked = () => rej(new Error('IndexedDB مقفول في تاب تاني'));
    });
    return dbp;
  }
  function store(mode) { return open().then(d => d.transaction(ST, mode).objectStore(ST)); }
  function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

  function cacheGet(k) { return cache.has(k) ? cache.get(k) : undefined; }
  async function get(k) { const s = await store('readonly'); const v = await req(s.get(k)); if (v !== undefined) cache.set(k, v); return v; }
  async function put(k, v) { cache.set(k, v); const s = await store('readwrite'); return req(s.put(v, k)); }
  async function del(k) { cache.delete(k); const s = await store('readwrite'); return req(s.delete(k)); }

  /* نقل الموجود في localStorage لمكانه الجديد مرة واحدة، وبعدها نشيله من localStorage */
  async function migrate(keys) {
    const moved = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      let raw = null;
      try { raw = localStorage.getItem(k); } catch (e) {}
      if (!raw) continue;
      let val; try { val = JSON.parse(raw); } catch (e) { continue; }
      const old = await get(k);
      if (old === undefined) { await put(k, val); }
      cache.set(k, old === undefined ? val : old);
      try { localStorage.removeItem(k); } catch (e) {}
      moved.push(k);
    }
    return moved;
  }

  async function boot(keys) {
    try { await open(); } catch (e) { err = String((e && e.message) || e); return { ok:false, err:err, moved:[] }; }
    let moved = [];
    try { moved = await migrate(keys); } catch (e) { err = String((e && e.message) || e); }
    for (let i = 0; i < keys.length; i++) {
      try { await get(keys[i]); } catch (e) {}
    }
    return { ok:true, err:err, moved:moved };
  }

  async function usage() {
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        return { used: e.usage || 0, quota: e.quota || 0 };
      }
    } catch (e) {}
    return null;
  }

  return { boot:boot, get:get, put:put, del:del, cacheGet:cacheGet, usage:usage, keys: () => Array.from(cache.keys()), ok: () => ok, err: () => err };
})();
