/* فحص حقيقي لتوفر كل اسم في الكتالوج — أخضر مجرّب، أصفر بمفتاح، أحمر مدفوع */
window.LeilCheck = (function () {
  function target(name) {
    const n = String(name).toLowerCase();
    if (/gemini/.test(n)) return 'gemini';
    if (/whisper/.test(n)) return 'groq';
    if (/flux|pollinations/.test(n)) return 'images';
    if (/llama|qwen|phi|gemma|mistral|deepseek \(أوزان\)|deepseek$/.test(n)) return 'openweights';
    if (/nmap|wireshark|zap|burp|playwright|openhands|autogen|crewai|langgraph|krita|godot|unreal|stable diffusion|audiocraft|bark|xtts|rvc|fish speech|musicgen|ace-step|cyberseceval|pentestgpt|live2d|spine/.test(n)) return 'tool';
    return null;
  }

  async function pingPollinations() {
    try {
      const r = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai-fast', messages: [{ role: 'user', content: 'hi' }] })
      });
      if (r.ok) return { ok: true };
      const t = await r.text();
      return { ok: false, why: r.status === 429 || /free limit|retry after/i.test(t) ? 'حد مؤقت — بيشتغل بعد شوية' : ('HTTP ' + r.status) };
    } catch (e) { return { ok: false, why: 'مش واصل' }; }
  }
  async function pingPollinationsImage() {
    try {
      const r = await fetch('https://image.pollinations.ai/prompt/moon?width=64&height=64&nologo=true&seed=7', { cache: 'no-store' });
      const ct = (r.headers.get('content-type') || '');
      if (r.ok && /image/.test(ct)) return { ok: true, bytes: Number(r.headers.get('content-length') || 0) };
      return { ok: false, why: r.status === 429 ? 'حد مؤقت على الصور' : ('HTTP ' + r.status + (ct ? ' ' + ct.split(';')[0] : '')) };
    } catch (e) { return { ok: false, why: 'مش واصل' }; }
  }
  async function testGemini(key) {
    if (!key) return { ok: false, why: 'محتاج مفتاح مجاني' };
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 8 } })
      });
      if (r.ok) return { ok: true };
      const t = await r.text();
      return { ok: false, why: /RESOURCE_EXHAUSTED|quota/i.test(t) ? 'الحصة المجانية خلصت دلوقتي' : ('HTTP ' + r.status) };
    } catch (e) { return { ok: false, why: 'مش واصل' }; }
  }
  async function testGroq(key) {
    if (!key) return { ok: false, why: 'محتاج مفتاح مجاني' };
    try {
      const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + key } });
      if (r.ok) { const d = await r.json(); return { ok: true, models: (d.data || []).length }; }
      return { ok: false, why: 'HTTP ' + r.status };
    } catch (e) { return { ok: false, why: 'مش واصل' }; }
  }
  async function freeOpenRouter() {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/models');
      const d = await r.json();
      const free = (d.data || []).filter(m => m.id.endsWith(':free')).map(m => m.id);
      return { ok: true, free };
    } catch (e) { return { ok: false, free: [], why: 'مش واصل' }; }
  }

  async function run(settings, localInfo) {
    const out = { at: Date.now(), items: {}, summary: { green: 0, yellow: 0, red: 0 }, facts: {} };
    const [pol, polImg, gem, groq, or] = await Promise.all([
      pingPollinations(),
      pingPollinationsImage(),
      testGemini((settings.providers.gemini || {}).key),
      testGroq((settings.providers.groq || {}).key),
      freeOpenRouter()
    ]);
    out.facts = { pollinations: pol, pollinationsImage: polImg, gemini: gem, groq, openrouter: or,
      corsBlocked: ['cerebras', 'nvidia', 'sambanova'].map(id => {
        const c = (settings.providers || {})[id] || {};
        return { id, key: !!c.key, note: 'المتصفح بيمنع الاتصال المباشر — بيمر عن سكربت الكمبيوتر' };
      }) };
    const localLoaded = !!(localInfo && localInfo.loaded);
    const kinds = {
      gemini: gem.ok ? ['green', 'اتجرب دلوقتي وبيرد'] : ['yellow', gem.why || 'محتاج مفتاح مجاني'],
      groq: groq.ok ? ['green', 'المفتاح شغال (' + (groq.models || 0) + ' موديل)'] : ['yellow', groq.why || 'محتاج مفتاح مجاني'],
      images: (pol.ok && polImg.ok) ? ['green', 'Pollinations بيرد دلوقتي — نص وصور']
        : polImg.ok ? ['yellow', 'الصور شغالة، النص عليه حد مؤقت']
        : ['yellow', polImg.why || pol.why || 'حد مؤقت'],
      openweights: localLoaded ? ['green', 'محمّل على جهازك'] : ['yellow', or.free.length ? or.free.length + ' موديل مجاني على OpenRouter — محتاج مفتاح' : 'محتاج تنزيل أو مفتاح'],
      tool: ['yellow', 'أداة مفتوحة ومجانية — بتنزّل على جهازك']
    };
    (window.LEIL_CATALOG || []).forEach(sec => sec.items.forEach(it => {
      const key = sec.s + '|' + it.n;
      if (it.st === 'paid') { out.items[key] = ['red', 'مفيش نسخة مجانية']; return; }
      const t = target(it.n);
      out.items[key] = kinds[t] || (it.st === 'local'
        ? ['yellow', 'مفتوح المصدر ومجاني — محتاج تنزيل وإعداد على جهازك']
        : ['yellow', 'محتاج مفتاح مجاني']);
    }));
    Object.values(out.items).forEach(v => { out.summary[v[0]]++; });
    return out;
  }
  return { run, target, freeOpenRouter };
})();
