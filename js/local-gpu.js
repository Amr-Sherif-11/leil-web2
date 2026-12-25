/* محرك WebGPU (WebLLM) — سريع على الأجهزة المدعومة */
window.LeilLocalGpu = (function () {
  const CHOICES = [
    { id:'fast',     label:'سريع',   size:'~250 ميجا',  hint:'SmolLM2 360M — ينفع على الموبايل', match:'SmolLM2-360M' },
    { id:'balanced', label:'متوازن', size:'~700 ميجا',  hint:'Llama 3.2 1B',                    match:'Llama-3.2-1B' },
    { id:'smart',    label:'أذكى',   size:'~1.9 جيجا',  hint:'Llama 3.2 3B — للكمبيوتر',        match:'Llama-3.2-3B' }
  ];
  let lib = null, engine = null, loadedModel = null, loading = false, cancelled = false;

  async function supported() {
    if (!navigator.gpu) return { ok:false, why:'المتصفح مش بيدعم WebGPU' };
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) return { ok:false, why:'مفيش كارت رسومات متاح' };
      return { ok:true };
    } catch (e) { return { ok:false, why:String(e.message || e) }; }
  }
  async function libLoad() { if (!lib) lib = await import('https://esm.run/@mlc-ai/web-llm'); return lib; }
  function resolve(choice) {
    const c = CHOICES.find(x => x.id === choice) || CHOICES[0];
    const list = (lib.prebuiltAppConfig.model_list || []).map(m => m.model_id);
    const cands = list.filter(id => id.toLowerCase().includes(c.match.toLowerCase()));
    const pick = cands.find(id => /q4f16/.test(id)) || cands.find(id => /q4f32/.test(id)) || cands[0];
    return pick || null;
  }
  /* فكّ المحرك وإرجاع الذاكرة فعلاً — ده اللي كان بيسبب std::bad_alloc عند تحميل موديل تاني */
  async function release() {
    const old = engine;
    engine = null; loadedModel = null;
    if (!old) return true;
    try { if (old.interruptGenerate) old.interruptGenerate(); } catch (e) {}
    try { if (old.unload) await old.unload(); } catch (e) {}
    /* المهلة دي مش سحر: WebGPU بيفضّي البافرات بشكل غير متزامن، ومن غيرها التحميل اللي بعدها بيرجع bad_alloc */
    await new Promise(r => setTimeout(r, 1500));
    return true;
  }
  async function load(choice, onProgress) {
    if (loading) throw new Error('فيه تحميل شغال');
    await libLoad();
    const id = resolve(choice);
    if (!id) throw new Error('الموديل مش موجود في نسخة المكتبة');
    loading = true; cancelled = false;
    try {
      /* نفس الموديل محمّل خلاص؟ منعيدش تحميله */
      if (engine && loadedModel === id) return { model:id, backend:'gpu' };
      /* موديل تاني: نفكّ القديم ونستنى الذاكرة ترجع قبل ما نبني جديد */
      if (engine) {
        try { if (typeof engine.reload === 'function') { await release(); } else { await release(); } } catch (e) { await release(); }
      }
      try {
        engine = await lib.CreateMLCEngine(id, {
          initProgressCallback: p => onProgress && onProgress({ progress: p.progress || 0, text: p.text || '' })
        }, { context_window_size: 2048 });
      } catch (e) {
        const msg = String((e && e.message) || e);
        await release();
        if (/bad_alloc|out of memory|OutOfMemory|ERROR_CODE: 6/i.test(msg)) {
          throw new Error('الذاكرة مش كفاية للموديل ده. اقفل تبويبات تانية أو أعد تشغيل التطبيق، أو جرّب موديل أصغر.');
        }
        throw e;
      }
      if (cancelled) { await release(); throw new Error('اتلغى'); }
      loadedModel = id;
      return { model:id, backend:'gpu' };
    } finally { loading = false; }
  }
  function isLoaded() { return !!engine && !cancelled; }
  function info() { return { loaded:isLoaded(), model:loadedModel, backend:'gpu' }; }
  function cancel() { cancelled = true; if (engine && engine.interruptGenerate) { try { engine.interruptGenerate(); } catch (e) {} } }
  async function chat(system, messages, onToken) { return chatWithWatchdog(system, messages, onToken, 45000); }
  async function chatWithWatchdog(system, messages, onToken, firstTokenMs) {
    if (!isLoaded()) throw new Error('مفيش نموذج محلي محمّل');
    const msgs = [{ role:'system', content: system || '' }].concat(messages.map(m => ({ role:m.role, content:String(m.content) })));
    let first = null;
    const guard = new Promise((_, rej) => { first = setTimeout(() => rej(new Error('الموديل المحلي ماردّش في الوقت المناسب')), firstTokenMs || 45000); });
    const run = (async () => {
      const stream = await engine.chat.completions.create({ messages: msgs, temperature:0.7, max_tokens:(window.LEIL_MAX_TOKENS || 2048), stream:true });
      let out = '';
      for await (const ch of stream) {
        const d = ch.choices && ch.choices[0] && ch.choices[0].delta && ch.choices[0].delta.content;
        if (d) { if (first) { clearTimeout(first); first = null; } out += d; if (onToken) onToken(d, out); }
      }
      return out.trim();
    })();
    try { return await Promise.race([run, guard]); }
    catch (e) { try { if (engine.interruptGenerate) engine.interruptGenerate(); } catch (e2) {} throw e; }
    finally { if (first) clearTimeout(first); }
  }
  async function listAvailable() {
    try { await libLoad(); return (lib.prebuiltAppConfig.model_list || []).map(m => m.model_id); } catch (e) { return []; }
  }
  return { CHOICES, supported, load, cancel, chat, chatWithWatchdog, isLoaded, info, listAvailable };
})();
