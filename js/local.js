/* واجهة المحرك المحلي: WebGPU (سريع) أو المعالج WASM (يعمل على أي جهاز) */
window.LeilLocal = (function () {
  const GPU = window.LeilLocalGpu, CPU = window.LeilCpu;
  let backend = 'auto', active = null; /* 'gpu' | 'cpu' */

  function setBackend(b) { backend = b || 'auto'; }
  function setThreads(n) { if (CPU.setThreads) CPU.setThreads(n); }

  async function probe() {
    if (backend === 'cpu') return { webgpu: false, why: 'المعالج مختار', mode: 'cpu' };
    let g;
    try {
      g = await Promise.race([
        GPU.supported(),
        new Promise(r => setTimeout(() => r({ ok: false, why: 'WebGPU مردّش في الوقت' }), 4000))
      ]);
    } catch (e) { g = { ok: false, why: String(e.message || e) }; }
    return { webgpu: !!g.ok, why: g.why || '', mode: (backend === 'cpu' || !g.ok) ? 'cpu' : 'gpu' };
  }
  function choices(mode) {
    return (mode || (active || 'gpu')) === 'cpu' ? CPU.CHOICES : GPU.CHOICES;
  }
  function engine() { return active === 'cpu' ? CPU : GPU; }
  function isLoaded() { return !!active && engine().isLoaded(); }
  function info() { const i = active ? engine().info() : { loaded:false, model:'', backend:'' }; return { loaded:isLoaded(), model:i.model, backend:active || '', choice:info.choice }; }
  function cancel() { if (active) engine().cancel(); }
  async function load(choice, onProgress) {
    const p = await probe();
    if (p.mode === 'cpu') {
      const c = CPU.CHOICES.find(x => x.id === choice) ? choice : 'fast';
      const r = await CPU.load(c, onProgress);
      active = 'cpu'; return r;
    }
    try {
      const r = await GPU.load(choice, onProgress);
      active = 'gpu'; return r;
    } catch (e) {
      const c = CPU.CHOICES.find(x => x.id === choice) ? choice : 'fast';
      const r = await CPU.load(c, onProgress);
      active = 'cpu'; return r;
    }
  }
  async function chat(system, messages, onToken) {
    if (!active) throw new Error('مفيش نموذج محلي محمّل');
    if (active === 'gpu') return GPU.chat(system, messages, onToken);
    return CPU.chat(system, messages, onToken);
  }
  async function chatWithWatchdog(system, messages, onToken, ms) {
    if (active === 'cpu') return CPU.chat(system, messages, onToken);
    return GPU.chatWithWatchdog(system, messages, onToken, ms || 45000);
  }
  async function listAvailable() { return GPU.listAvailable(); }
  return { setBackend, setThreads, probe, choices, load, cancel, chat, chatWithWatchdog, isLoaded, info, listAvailable, get backend(){return active;} };
})();
