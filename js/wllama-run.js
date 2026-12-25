/* wllama — تشغيل GGUF جوه المتصفح (llama.cpp على WASM) */
window.LeilWllama = (function () {
  const VER = '4.1.0';
  const BASE = 'https://cdn.jsdelivr.net/npm/@wllama/wllama@' + VER + '/esm/';
  const DEMO = 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf';

  let lib = null, inst = null, state = { loaded: false, model: '', loading: false, progress: 0, text: '', error: '', threads: 0, ctx: 0 };

  async function libLoad() {
    if (lib) return lib;
    const allow = window.__leilAllowModel;
    window.__leilAllowModel = true;                 /* تحميل المكتبة والملف: استثناء صريح ومؤقت */
    try {
      const mod = await import(BASE + 'index.js');
      const cdn = (await import(BASE + 'wasm-from-cdn.js')).default;
      lib = { Wllama: mod.Wllama, cdn: cdn };
      return lib;
    } finally { window.__leilAllowModel = allow; }
  }

  function supported() {
    if (typeof WebAssembly !== 'object') return { ok: false, why: 'المتصفح مش بيدعم WebAssembly' };
    return { ok: true };
  }

  function info() { return { loaded: state.loaded, model: state.model, backend: 'wllama', threads: state.threads, ctx: state.ctx, gpu: state.gpu || '', fellBack: state.fellBack || '' }; }

  /* ---------- كشف WebGPU الحقيقي ---------- */
  const gpuInfo = { checked:false, available:false, vendor:'', arch:'', device:'', limits:null, features:[], err:'' };
  async function probeGPU() {
    if (gpuInfo.checked) return { ...gpuInfo };
    gpuInfo.checked = true;
    try {
      if (!navigator.gpu) { gpuInfo.err = 'المتصفح مش بيدعم WebGPU'; return { ...gpuInfo }; }
      const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!ad) { gpuInfo.err = 'مفيش كارت متاح لـWebGPU'; return { ...gpuInfo }; }
      gpuInfo.available = true;
      try {
        const inf = ad.info || (ad.requestAdapterInfo ? await ad.requestAdapterInfo() : null);
        if (inf) { gpuInfo.vendor = inf.vendor || ''; gpuInfo.arch = inf.architecture || ''; gpuInfo.device = inf.device || ''; }
      } catch (e) {}
      try {
        gpuInfo.limits = { maxBufferSize: ad.limits.maxBufferSize, maxStorageBufferBindingSize: ad.limits.maxStorageBufferBindingSize };
      } catch (e) {}
      try { gpuInfo.features = Array.from(ad.features || []).slice(0, 12); } catch (e) {}
    } catch (e) { gpuInfo.err = String((e && e.message) || e); }
    return { ...gpuInfo };
  }
  function gpu() { return { ...gpuInfo }; }
  function isLoaded() { return !!state.loaded && !!inst; }
  function status() { return { ...state }; }

  async function ensureInst() {
    const L = await libLoad();
    if (!inst) inst = new L.Wllama(L.cdn);
    return inst;
  }

  async function freeOld() {
    if (inst) { try { await inst.exit(); } catch (e) {} inst = null; }
    state.loaded = false; state.model = '';
  }

  function opts(o) {
    const threads = Math.max(1, Math.min(8, (o && o.threads) || navigator.hardwareConcurrency || 2));
    const ctx = Math.max(256, Math.min(8192, (o && o.ctx) || 2048));
    /* n_gpu_layers = 0 يعني CPU بس. على أجهزة WebGPU الناقصة wllama بيـabort، فالافتراضي CPU
       والمستخدم يقدر يفعّل WebGPU من الإعدادات. */
    const gpu = !!(o && o.gpu);
    return { n_threads: threads, n_ctx: ctx, n_gpu_layers: gpu ? 999 : 0 };
  }

  async function load(opts0, onProgress) {
    const s = supported();
    if (!s.ok) throw new Error(s.why);
    const o = opts(opts0);
    state = { loaded: false, model: '', loading: true, progress: 0, text: 'بنجهّز wllama…', error: '', threads: o.n_threads, ctx: o.n_ctx };
    const cb = p => {
      state.progress = (p && p.loaded && p.total) ? p.loaded / p.total : (p && p.progress) || 0;
      state.text = 'بتحمّل الملف… ' + Math.round(state.progress * 100) + '%';
      if (onProgress) onProgress(state.progress, state.text);
    };
    await freeOld();
    /* لو المستخدم طالب WebGPU: نتأكد الأول إن فيه adapter، ونحاول، ولو رمى خطأ نرجع CPU لوحدنا ونقول للمستخدم */
    if (o.n_gpu_layers > 0) {
      const gi = await probeGPU();
      if (!gi.available) { o.n_gpu_layers = 0; state.fellBack = 'WebGPU مش متاح هنا (' + (gi.err || 'مفيش adapter') + ') — اشتغل على المعالج'; }
    }
    const allow = window.__leilAllowModel;
    window.__leilAllowModel = true;
    const doLoad = async (w, layers) => {
      const oo = { ...o, n_gpu_layers: layers, progressCallback: cb };
      if (opts0 && opts0.blob) { await w.loadModel([opts0.blob], oo); state.model = opts0.name || 'ملف المستخدم'; }
      else { await w.loadModelFromUrl(opts0 && opts0.url ? opts0.url : DEMO, oo); state.model = opts0 && opts0.url ? state.model || 'موديل' : 'Qwen2.5-0.5B-Instruct Q4_K_M'; }
    };
    let w;
    try {
      w = await ensureInst();
      try {
        await doLoad(w, o.n_gpu_layers);
        state.gpu = o.n_gpu_layers > 0 ? 'WebGPU' : 'CPU';
      } catch (e) {
        if (o.n_gpu_layers > 0) {
          /* فشل WebGPU: نفك ونرجع CPU تلقائي — من غير ما نضيّع الملف */
          state.text = 'WebGPU فشل — بنرجع للمعالج…';
          if (onProgress) onProgress(0, state.text);
          try { await w.exit(); } catch (e2) {}
          inst = null;
          w = await ensureInst();
          await doLoad(w, 0);
          state.gpu = 'CPU';
          state.fellBack = 'WebGPU رمى خطأ (' + String((e && e.message) || e).slice(0, 80) + ') — رجعنا للمعالج تلقائي';
        } else { throw e; }
      }
    } finally { window.__leilAllowModel = allow; }
    state.loaded = true; state.loading = false; state.progress = 1; state.text = 'جاهز: ' + state.model + (state.fellBack ? ' · ' + state.fellBack : '');
    return info();
  }

  const GEN = { temperature: 0.7, top_p: 0.9, repeat_penalty: 1.1, max_tokens: 200 };
  function setGen(o) { Object.assign(GEN, o || {}); }
  function genParams() { return { ...GEN }; }
  const last = { ms: 0, tokens: 0, tps: 0 };

  async function chat(system, messages, onToken) {
    if (!isLoaded()) throw new Error('مفيش موديل wllama محمّل');
    const isJais = /jais/i.test(state.model || '');
    const msgs = [];
    if (system) msgs.push({ role: 'system', content: String(system) });
    /* قالب Jais 3 بيرفض رسايل المساعد من غير حقل تفكير — فبنبعت آخر رسالة مستخدم بس */
    const src = isJais ? (messages || []).filter(m => m.role !== 'assistant').slice(-1) : (messages || []);
    src.forEach(m => msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }));
    const t0 = performance.now();
    /* الموديلات الصغيرة بتهلّس لو سبتها تطول: سقف التوليد هو سقف إعدادات التوليد، مش سقف السحابة */
    const cap = Math.max(64, Math.min(GEN.max_tokens, window.LEIL_MAX_TOKENS || GEN.max_tokens));
    const r = await inst.createChatCompletion({
      messages: msgs,
      max_tokens: cap,
      temperature: GEN.temperature,
      top_p: GEN.top_p,
      repeat_penalty: GEN.repeat_penalty,
      frequency_penalty: 0.1
    });
    /* بعض الموديلات (زي Jais 3) بتحط الرد في reasoning_content أو choices[0].text — نقرأ كل الاحتمالات */
    const ch0 = (r && r.choices && r.choices[0]) || {};
    const msg = ch0.message || {};
    const raw = msg.content || msg.reasoning_content || msg.reasoning || ch0.text || '';
    const out = String(raw)
      .replace(/<\|im_end\|>/g, '').replace(/<\|endoftext\|>/g, '').replace(/<\|im_start\|>/g, '')
      .replace(/<\|?think\|?>[\s\S]*?<\|?\/think\|?>/g, '');
    /* Jais 3 بيفكر الأول: الرد الحقيقي بعد </ifm|think> — والباقي بنشيله */
    const tail = out.split('</ifm|think>');
    const answer = tail.length > 1 ? tail.slice(1).join('').trim() : '';
    const thinking = tail.length > 1 ? tail[0] : out;
    last.thinking = thinking ? String(thinking).length : 0;
    last.truncated = tail.length === 1 && /jais/i.test(state.model || '') && !out.trim();
    const ms = performance.now() - t0;
    const usage = r && r.usage ? r.usage : null;
    const toks = (usage && (usage.completion_tokens || usage.total_tokens)) || Math.max(1, Math.round(String(out).length / 3.2));
    last.ms = Math.round(ms); last.tokens = toks; last.tps = Math.round((toks / (ms / 1000)) * 10) / 10;
    /* لو الموديل مش Jais (مفيش بلوك تفكير) الرد هو النص كله — مش فاضي */
    const final = tail.length > 1 ? answer : out.trim();
    if (onToken) onToken(final, final);
    return final;
  }
  function perf() { return { ...last }; }

  async function unload() { await freeOld(); state.text = 'اتفك'; }

  return { load, chat, isLoaded, info, status, unload, supported, setGen, genParams, perf, probeGPU, gpu, DEMO_URL: DEMO };
})();
