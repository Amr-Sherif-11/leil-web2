/* موديلات مخصصة — استيراد GGUF وتخزينه في المتصفح (IndexedDB) */
window.LeilCustom = (function () {
  const DB = 'leil-models', STORE = 'models', VER = 1;

  function open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  async function all() {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readonly');
      const q = tx.objectStore(STORE).getAll();
      q.onsuccess = () => res((q.result || []).sort((a, b) => b.addedAt - a.addedAt));
      q.onerror = () => rej(q.error);
    });
  }

  async function put(rec) {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => res(true);
      tx.onerror = () => rej(tx.error);
    });
  }

  async function del(id) {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => res(true);
      tx.onerror = () => rej(tx.error);
    });
  }

  /* تحقق حقيقي من الهيدر: GGUF magic + النسخة + عدد التنسورات */
  async function inspect(file) {
    if (!file) return { ok: false, why: 'مفيش ملف' };
    if (file.size < 24) return { ok: false, why: 'الملف صغير أوي — مش موديل GGUF' };
    let head;
    try { head = new Uint8Array(await file.slice(0, 64).arrayBuffer()); }
    catch (e) { return { ok: false, why: 'مش قادر أقرا الملف' }; }
    const magic = String.fromCharCode(head[0], head[1], head[2], head[3]);
    if (magic !== 'GGUF') return { ok: false, why: 'الملف مش GGUF (أول ٤ بايت: ' + JSON.stringify(magic) + ')' };
    const dv = new DataView(head.buffer);
    const version = dv.getUint32(4, true);
    if (version < 1 || version > 4) return { ok: false, why: 'نسخة GGUF مش مدعومة: ' + version };
    const tensors = Number(dv.getBigUint64(8, true));
    const kvs = Number(dv.getBigUint64(16, true));
    if (tensors === 0) return { ok: false, why: 'الملف GGUF بس مفيهوش أي تنسور — يبان ناقص أو تالف' };
    return { ok: true, version: version, tensors: tensors, kvs: kvs, size: file.size };
  }

  async function importFile(file, meta) {
    const info = await inspect(file);
    if (!info.ok) return { ok: false, why: info.why };
    const id = 'm' + Date.now().toString(36);
    const rec = Object.assign({
      id: id,
      name: (meta && meta.name) || 'ليل — نسختي',
      fileName: file.name,
      size: file.size,
      ggufVersion: info.version,
      tensors: info.tensors,
      addedAt: Date.now(),
      trainedAt: (meta && meta.trainedAt) || null,
      conversations: (meta && meta.conversations) || null,
      trainedBy: (meta && meta.trainedBy) || null,
      blob: file
    }, {});
    await put(rec);
    return { ok: true, id: id, meta: { name: rec.name, size: rec.size, ggufVersion: rec.ggufVersion, tensors: rec.tensors } };
  }

  function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' ميجا' : Math.round(b / 1024) + ' كيلو'; }

  return { all, put, del, inspect, importFile, fmtSize };
})();
