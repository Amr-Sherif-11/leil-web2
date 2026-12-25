/* محرك المعالج (WASM) — بيشتغل على أي جهاز من غير WebGPU، أبطأ بس مضمون */
window.LeilCpu = (function () {
  /* كل الموديلات دي متأكد إن لها نسخة ONNX — أي اسم مش موجود بيرجع Unauthorized وبيوقف التحميل */
  const CHOICES = [
    { id:'fast',     label:'أسرع',   size:'~400 ميجا', hint:'Qwen2.5 0.5B — الأخف المتاح للمتصفح', repo:'onnx-community/Qwen2.5-0.5B-Instruct' },
    { id:'balanced', label:'متوازن', size:'~700 ميجا', hint:'Llama 3.2 1B', repo:'onnx-community/Llama-3.2-1B-Instruct' },
    { id:'smart',    label:'أذكى',   size:'~1.1 جيجا', hint:'Qwen2.5 1.5B — أحسن جودة على المعالج', repo:'onnx-community/Qwen2.5-1.5B-Instruct' }
  ];
  let lib = null, gen = null, loaded = null, loading = false, cancelled = false, threads = 0;

  async function libLoad() {
    if (!lib) { lib = await import('https://esm.run/@huggingface/transformers'); lib.env.allowLocalModels = false; lib.env.useBrowserCache = true; }
    return lib;
  }
  async function load(choice, onProgress) {
    if (loading) throw new Error('فيه تحميل شغال');
    loading = true; cancelled = false;
    let lastProgress = 0, lastText = '';
    const say = (progress, text) => { lastProgress = progress; lastText = text; if (onProgress) onProgress({ progress: progress, text: text }); };
    const t0 = Date.now();
    /* مؤقت حقيقي: بيقول للواجهة إحنا فين حتى لو المكتبة ساكتة (التهيئة بعد التحميل بتاخد وقت) */
    const tick = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      if (cancelled) return;
      say(lastProgress >= 1 ? 1 : lastProgress, 'بجهّز الموديل… ' + s + ' ث' + (lastProgress >= 1 ? ' (تهيئة الذاكرة)' : ''));
    }, 2000);
    try {
      await libLoad();
      /* الأنوية المتعددة في WASM محتاجة SharedArrayBuffer + عزل كامل للصفحة.
         من غيرهم المكتبة بتعلّق في التهيئة — فبنسيبها نوية واحدة. */
      let usedThreads = 1;
      try {
        const canThread = (typeof SharedArrayBuffer !== 'undefined') && (self.crossOriginIsolated === true);
        usedThreads = canThread && threads > 0 ? threads : 1;
        lib.env.backends.onnx.wasm.numThreads = usedThreads;
      } catch (e) {}
      if (onProgress) onProgress({ progress: 0, text: 'بنجهّز بـ' + usedThreads + ' نوية…' });
      const c = CHOICES.find(x => x.id === choice) || CHOICES[0];
      /* مفيش تسريب: نشيل أي محرك قديم قبل ما نبني واحد جديد */
      if (gen) { try { if (gen.dispose) await gen.dispose(); } catch (e) {} gen = null; loaded = null; }
      const p = lib.pipeline('text-generation', c.repo, {
        dtype: 'q4', device: 'wasm',
        progress_callback: ev => say(ev.progress || 0, (ev.file || '') + ' ' + (ev.status || ''))
      });
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('التهيئة واخدة وقت طويل (٨ دقايق) — جرّب موديل أصغر أو متصفح تاني')), 480000));
      /* لو الـtimeout كسب، لازم نمسك المحرك اللي هيوصل بعدين ونمسحه — وإلا الذاكرة بتفضل محجوزة */
      p.then(r => { if (cancelled || !r) { try { if (r && r.dispose) r.dispose(); } catch (e) {} } }).catch(() => {});
      gen = await Promise.race([p, timeout]);
      if (cancelled) { try { if (gen && gen.dispose) await gen.dispose(); } catch (e) {} gen = null; throw new Error('اتلغى'); }
      loaded = c.repo;
      say(1, 'جاهز: ' + c.repo.split('/').pop());
      return { model: c.repo, backend: 'cpu' };
    } finally { clearInterval(tick); loading = false; }
  }
  function isLoaded() { return !!gen && !cancelled; }
  function info() { return { loaded: isLoaded(), model: loaded, backend: 'cpu' }; }
  function cancel() {
    cancelled = true;
    try { if (gen && gen.dispose) gen.dispose(); } catch (e) {}
    gen = null; loaded = null;
  }
  async function chat(system, messages, onToken) {
    if (!isLoaded()) throw new Error('مفيش نموذج محلي محمّل');
    const msgs = [{ role:'system', content: system || 'You are a helpful assistant.' }]
      .concat(messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) })));
    let streamer = null;
    if (onToken && lib.TextStreamer && gen.tokenizer) {
      streamer = new lib.TextStreamer(gen.tokenizer, { skip_prompt: true, skip_special_tokens: true,
        callback_function: t => onToken(t, null) });
    }
    const out = await gen(msgs, { max_new_tokens: (window.LEIL_MAX_TOKENS || 2048), do_sample: true, temperature: 0.7, top_p: 0.9, streamer });
    const arr = Array.isArray(out) ? out : [out];
    const last = arr[0] && (arr[0].generated_text || arr[0]);
    let text = '';
    if (Array.isArray(last)) { const m = last[last.length - 1]; text = (m && m.content) || ''; }
    else text = String(last || '');
    return text.trim();
  }
  function setThreads(n) { threads = Math.max(0, Number(n) || 0); }
  return { CHOICES, load, setThreads, cancel, chat, isLoaded, info };
})();
