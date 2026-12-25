/* Leil engine — multi-provider chat with automatic failover.
   All providers here are free tiers. No payment data is ever used. */
(function () {
  const PROVIDERS = [
    {
      id: 'pollinations', name: 'Pollinations', free: true, needsKey: false, kind: 'openai',
      base: 'https://text.pollinations.ai/openai',
      models: ['openai-fast', 'openai'],
      model: 'openai-fast',
      note: { ar: 'مجاني بدون مفتاح — بس بحدود: رد تقريباً كل ٤٥ ثانية على نفس الشبكة', en: 'Free, no key — limited to about one reply per 45s' }
    },
    {
      id: 'gemini', name: 'Google AI Studio', needsKey: true, kind: 'gemini', vision: true,
      base: 'https://generativelanguage.googleapis.com/v1beta',
      models: ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash', 'gemini-2.5-flash'],
      model: 'gemini-3.5-flash',
      keyUrl: 'https://aistudio.google.com/apikey',
      note: { ar: 'خطة مجانية من Google AI Studio', en: 'Google AI Studio free tier' }
    },
    {
      id: 'groq', name: 'Groq', needsKey: true, kind: 'openai',
      base: 'https://api.groq.com/openai/v1',
      models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
      model: 'llama-3.3-70b-versatile',
      keyUrl: 'https://console.groq.com/keys',
      note: { ar: 'مجاني وسريع جداً', en: 'Free and very fast' }
    },
    {
      id: 'openrouter', name: 'OpenRouter', needsKey: true, kind: 'openai', vision: true,
      base: 'https://openrouter.ai/api/v1',
      models: ['z-ai/glm-5.3:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-31b-it:free'],
      visionModels: ['google/gemma-3-27b-it:free', 'meta-llama/llama-4-scout:free'],
      model: 'z-ai/glm-5.3:free',
      keyUrl: 'https://openrouter.ai/keys',
      note: { ar: 'موديلات :free فقط', en: 'Free (:free) models only' }
    },
    {
      id: 'cerebras', corsBlocked: true, name: 'Cerebras', needsKey: true, kind: 'openai',
      base: 'https://api.cerebras.ai/v1',
      models: ['llama-3.3-70b', 'llama3.1-8b'],
      model: 'llama-3.3-70b',
      keyUrl: 'https://cloud.cerebras.ai',
      note: { ar: 'طبقة مجانية', en: 'Free tier' }
    },
    {
      id: 'mistral', name: 'Mistral', needsKey: true, kind: 'openai',
      base: 'https://api.mistral.ai/v1',
      models: ['mistral-small-latest', 'open-mistral-nemo'],
      model: 'mistral-small-latest',
      keyUrl: 'https://console.mistral.ai/api-keys',
      note: { ar: 'طبقة مجانية (بتحتاج تأكيد رقم)', en: 'Free tier (phone verification)' }
    },
    {
      id: 'together', name: 'Together AI', needsKey: true, kind: 'openai',
      base: 'https://api.together.xyz/v1',
      models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo'],
      model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      keyUrl: 'https://api.together.ai/settings/api-keys',
      note: { ar: 'طبقة مجانية محدودة على موديلات معينة', en: 'Limited free tier' }
    },
    {
      id: 'huggingface', name: 'Hugging Face', needsKey: true, kind: 'openai',
      base: 'https://router.huggingface.co/v1',
      models: ['meta-llama/Llama-3.1-8B-Instruct'],
      model: 'meta-llama/Llama-3.1-8B-Instruct',
      keyUrl: 'https://huggingface.co/settings/tokens',
      note: { ar: 'Inference Providers — كريدت مجاني شهري صغير', en: 'Inference Providers free credits' }
    },
    {
      id: 'nvidia', corsBlocked: true, name: 'NVIDIA NIM', needsKey: true, kind: 'openai',
      base: 'https://integrate.api.nvidia.com/v1',
      models: ['meta/llama-3.1-8b-instruct'],
      model: 'meta/llama-3.1-8b-instruct',
      keyUrl: 'https://build.nvidia.com',
      note: { ar: 'كريدت مجاني عند التسجيل (المفتاح بيبدأ بـnvapi-)', en: 'Free credits on signup' }
    },
    {
      id: 'sambanova', corsBlocked: true, name: 'SambaNova', needsKey: true, kind: 'openai',
      base: 'https://api.sambanova.ai/v1',
      models: ['Meta-Llama-3.3-70B-Instruct'],
      model: 'Meta-Llama-3.3-70B-Instruct',
      keyUrl: 'https://cloud.sambanova.ai/apis',
      note: { ar: 'طبقة مجانية', en: 'Free tier' }
    },
    {
      id: 'custom', name: 'مزوّد مخصص (OpenAI-compatible)', needsKey: true, kind: 'openai',
      base: '', models: [], model: '', keyUrl: '',
      note: { ar: 'لأي خدمة بتتكلم OpenAI: Azure OpenAI بعد Azure for Students، أو سيرفرك انت. اكتب الرابط كامل من غير /chat/completions', en: 'Any OpenAI-compatible endpoint' }
    }
  ];

  const cooldowns = new Map(); // id -> timestamp
  const fails = new Map();     // id -> consecutive failures

  function classify(status, message) {
    const m = String(message || '').toLowerCase();
    if (status === 429 || /quota|rate limit|too many|exceeded|resource_exhausted|capacity|free limit|retry after/.test(m)) return 'rate';
    if (status === 401 || status === 403 || /api key|unauthorized|invalid key|permission/.test(m)) return 'auth';
    if (status === 402 || /payment|credit|billing|insufficient/.test(m)) return 'paid';
    if (status >= 500) return 'server';
    if (/failed to fetch|network|load failed|cors|بيمنع الاتصال/.test(m)) return 'cors';
    return 'other';
  }

  async function post(url, body, headers, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 90000);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
        body: JSON.stringify(body),
        signal: ctl.signal
      });
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!r.ok) {
        const msg = (data && (data.error && (data.error.message || data.error) || data.message)) || text.slice(0, 300);
        const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
        err.status = r.status;
        const ra = r.headers.get('retry-after');
        if (ra) { const sec = parseInt(ra, 10); if (!isNaN(sec)) err.retryAfter = sec; }
        throw err;
      }
      return data;
    } finally { clearTimeout(t); }
  }

  async function postBridge(bridgeUrl, url, body, headers, timeoutMs, method) {
    const base = String(bridgeUrl || '').replace(/\/+$/, '');
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 90000);
    try {
      const r = await fetch(base + '/api/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, headers: headers || {}, body, method: method || 'POST' }),
        signal: ctl.signal
      });
      const text = await r.text();
      let data = null; try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!r.ok) {
        const msg = (data && (data.error && (data.error.message || data.error) || data.message)) || text.slice(0, 300);
        const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
        err.status = r.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(t); }
  }

  function geminiBody(system, messages) {
    const contents = messages.filter(m => m.role !== 'system').map(m => {
      const parts = [{ text: String(m.content) }];
      (m.images || []).forEach(im => {
        if (im && im.data) parts.push({ inline_data: { mime_type: im.mime || 'image/jpeg', data: im.data } });
      });
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const body = { contents, generationConfig: { temperature: 0.75, maxOutputTokens: 2600 } };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    return body;
  }

  function openaiBody(model, system, messages) {
    const msgs = [];
    if (system) msgs.push({ role: 'system', content: system });
    messages.filter(m => m.role !== 'system').forEach(m => {
      if (m.images && m.images.length) {
        const parts = [{ type: 'text', text: String(m.content) }];
        m.images.forEach(im => {
          if (im && im.data) parts.push({ type: 'image_url', image_url: { url: 'data:' + (im.mime || 'image/jpeg') + ';base64,' + im.data } });
        });
        msgs.push({ role: m.role, content: parts });
      } else {
        msgs.push({ role: m.role, content: String(m.content) });
      }
    });
    return { model, messages: msgs, temperature: 0.75, max_tokens: 2600 };
  }

  async function callOne(provider, model, key, system, messages, bridgeUrl) {
    if (provider.kind === 'gemini') {
      const url = provider.base + '/models/' + encodeURIComponent(model) + ':generateContent';
      const data = await post(url, geminiBody(system, messages), { 'x-goog-api-key': key });
      const cand = (data.candidates || [])[0];
      const parts = cand && cand.parts || (cand && cand.content && cand.content.parts) || [];
      const text = parts.map(p => p.text || '').join('').trim();
      if (!text) {
        const block = cand && cand.finishReason;
        const err = new Error('رد فاضي' + (block ? ' (' + block + ')' : ''));
        err.status = 200; err.empty = true;
        throw err;
      }
      return text;
    }
    const headers = { Authorization: 'Bearer ' + key };
    if (provider.id === 'openrouter') {
      headers['HTTP-Referer'] = location.origin;
      headers['X-Title'] = 'Leil';
    }
    if (provider.corsBlocked && !bridgeUrl) {
      const err = new Error('المتصفح بيمنع الاتصال المباشر بالمزوّد ده — محتاج سكربت الكمبيوتر (bridge)');
      err.status = 0; err.cors = true; throw err;
    }
    const data = provider.corsBlocked
      ? await postBridge(bridgeUrl, provider.base + '/chat/completions', openaiBody(model, system, messages), headers)
      : await post(provider.base + '/chat/completions', openaiBody(model, system, messages), headers);
    const ch = (data.choices || [])[0];
    const text = ch && ((ch.message && ch.message.content) || ch.text) || '';
    const out = Array.isArray(text) ? text.map(p => p.text || '').join('') : String(text);
    if (!out.trim()) {
      const err = new Error('رد فاضي'); err.status = 200; err.empty = true; throw err;
    }
    return out.trim();
  }

  async function listModels(provider, key, baseOverride) {
    if (provider.id === 'custom') return provider.models.slice();
    if (!provider.needsKey || !key) return provider.models.slice();
    try {
      if (provider.kind === 'gemini') {
        const r = await fetch(provider.base + '/models?pageSize=100', { headers: { 'x-goog-api-key': key } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        let ids = (d.models || [])
          .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
          .map(m => String(m.name).replace(/^models\//, ''))
          .filter(id => /gemini|gemma/.test(id) && !/tts|image|embedding|aqa|learnlm|native-audio/.test(id));
        const rank = id => (/latest/.test(id) ? 0 : /flash-lite/.test(id) ? 1 : /flash/.test(id) ? 2 : /pro/.test(id) ? 3 : 4) + (/preview|exp/.test(id) ? 0.5 : 0);
        ids.sort((a, b) => rank(a) - rank(b));
        return ids.length ? ids : provider.models.slice();
      }
      const r = await fetch(provider.base + '/models', { headers: { Authorization: 'Bearer ' + key } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      let ids = (d.data || d.models || []).map(m => m.id || m.name).filter(Boolean)
        .filter(id => !/whisper|tts|embed|guard|moderation|rerank/i.test(id));
      if (provider.id === 'openrouter') ids = ids.filter(id => id.endsWith(':free'));
      return ids.length ? ids : provider.models.slice();
    } catch (e) { return provider.models.slice(); }
  }

  function cooling(id) {
    const until = cooldowns.get(id) || 0;
    return until > Date.now() ? Math.ceil((until - Date.now()) / 60000) : 0;
  }
  function cool(id, minutes) { cooldowns.set(id, Date.now() + (minutes || 5) * 60000); }
  function clearCool(id) { cooldowns.delete(id); }

  /* settings: { order:[ids], providers:{ id:{enabled,key,model} } } */
  async function chat(settings, system, messages, onAttempt, budgetMs) {
    const attempts = [];
    const started = Date.now();
    const budget = budgetMs || 120000;
    const wantsVision = messages.some(m => m.images && m.images.length);
    const order = (settings.order || PROVIDERS.map(p => p.id)).slice();
    const byId = Object.fromEntries(PROVIDERS.map(p => [p.id, p]));
    for (const id of order) {
      const p = byId[id];
      if (!p) continue;
      if (wantsVision && !p.vision) { attempts.push({ id, name: p.name, why: 'مش بيفهم صور' }); continue; }
      const cfg = (settings.providers && settings.providers[id]) || {};
      if (cfg.enabled === false) { attempts.push({ id, name: p.name, why: 'متوقف' }); continue; }
      const key = cfg.key || '';
      if (p.needsKey && !key) { attempts.push({ id, name: p.name, why: 'مفيش مفتاح' }); continue; }
      const cd = cooling(id);
      if (cd) { attempts.push({ id, name: p.name, why: 'تهدئة ' + cd + 'د' }); continue; }
      const prov = (p.id === 'custom' && cfg.base) ? Object.assign({}, p, { base: String(cfg.base).replace(/\/+$/, '') }) : p;
      if (p.id === 'custom' && !cfg.base) { attempts.push({ id, name: p.name, why: 'مفيش رابط' }); continue; }
      const models = (wantsVision ? (p.visionModels || []) : []).concat([cfg.model], p.models)
        .filter(Boolean).filter((m, i, a) => a.indexOf(m) === i);
      for (const model of models) {
        if (Date.now() - started > budget) { attempts.push({ id, name: p.name, why: 'الوقت خلص' }); break; }
        if (onAttempt) onAttempt({ id, name: p.name, model, attempts: attempts.slice() });
        try {
          const text = await callOne(prov, model, key, system, messages, settings.bridgeUrl);
          clearCool(id); fails.delete(id);
          return { text, provider: p, model, attempts };
        } catch (e) {
          const kind = e.empty ? 'empty' : classify(e.status, e.message);
          attempts.push({ id, name: p.name, model, why: kind, msg: e.message, status: e.status });
          if (kind === 'rate' || kind === 'paid') {
            const n = (fails.get(id) || 0) + 1; fails.set(id, n);
            const backoff = Math.min(30, Math.pow(2, n));              /* 2,4,8…30 دقيقة */
            const wait = e.retryAfter ? Math.max(1, Math.ceil(e.retryAfter / 60)) : backoff;
            cool(id, kind === 'paid' ? 60 : wait);
            break;
          }
          if (kind === 'server' || kind === 'network') {
            fails.set(id, (fails.get(id) || 0) + 1);
            await new Promise(r => setTimeout(r, 150 + Math.random() * 250)); /* jitter قصير */
          }
          if (kind === 'auth') break;
        }
      }
    }
    const err = new Error('كل المزوّدين فشلوا');
    err.attempts = attempts;
    throw err;
  }

  /* بيتأكد إن المفتاح شغال فعلاً — مش مجرد إنه اتلزق */
  async function verify(provider, key, bridgeUrl) {
    if (!provider.needsKey) return { ok: true, why: 'مفيش مفتاح مطلوب' };
    if (!key || String(key).trim().length < 8) return { ok: false, why: 'المفتاح قصير أو فاضي' };
    const k = String(key).trim();
    try {
      if (provider.kind === 'gemini') {
        const r = await fetch(provider.base + '/models?pageSize=1', { headers: { 'x-goog-api-key': k } });
        if (r.ok) return { ok: true };
        const t = await r.text();
        if (r.status === 429) return { ok: false, why: 'المفتاح صح بس الحد خلص دلوقتي' };
        if (r.status === 400 || r.status === 403) return { ok: false, why: 'مفتاح غلط أو مش مفعّل' };
        return { ok: false, why: 'HTTP ' + r.status + ' ' + t.slice(0, 60) };
      }
      const headers = { Authorization: 'Bearer ' + k };
      if (provider.corsBlocked) {
        if (!bridgeUrl) return { ok: false, why: 'المتصفح بيمنع الاتصال بالمزوّد ده — شغّل سكربت الكمبيوتر الأول' };
        const d = await postBridge(bridgeUrl, provider.base + '/models', null, headers, 20000, 'GET');
        const n = (d && (d.data || d.models) || []).length;
        return { ok: true, models: n };
      }
      const r = await fetch(provider.base + '/models', { headers });
      if (r.ok) {
        let n = 0; try { const d = await r.json(); n = (d.data || d.models || []).length; } catch (e) {}
        return { ok: true, models: n };
      }
      if (r.status === 429) return { ok: false, why: 'المفتاح صح بس الحد خلص دلوقتي' };
      if (r.status === 401 || r.status === 403) return { ok: false, why: 'مفتاح غلط أو مش مفعّل' };
      return { ok: false, why: 'HTTP ' + r.status };
    } catch (e) {
      return { ok: false, why: e && e.cors ? 'المتصفح بيمنع الاتصال' : 'مش واصل للسيرفر — جرّب تاني' };
    }
  }

  const GEMINI_IMAGE_MODELS = ['gemini-3.1-flash-image', 'gemini-3-pro-image', 'gemini-2.5-flash-image'];

  async function geminiImage(key, prompt) {
    let lastErr = null;
    for (const model of GEMINI_IMAGE_MODELS) {
      try {
        const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
        const data = await post(url, {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'] }
        }, { 'x-goog-api-key': key }, 120000);
        const parts = ((data.candidates || [])[0] || {}).content && data.candidates[0].content.parts || [];
        for (const p of parts) {
          const d = p.inlineData || p.inline_data;
          if (d && d.data) return { url: 'data:' + (d.mimeType || d.mime_type || 'image/png') + ';base64,' + d.data, model };
        }
        lastErr = new Error('مفيش صورة في الرد');
      } catch (e) { lastErr = e; if (classify(e.status, e.message) === 'rate') break; }
    }
    throw lastErr || new Error('فشل توليد الصورة');
  }

  /* Returns {url, provider, model}. Tries Gemini image first (needs a key), then Pollinations. */
  async function image(settings, prompt) {
    const gem = (settings.providers && settings.providers.gemini) || {};
    const attempts = [];
    if (gem.key) {
      try {
        const r = await geminiImage(gem.key, prompt);
        return { url: r.url, provider: 'Google AI Studio', model: r.model, attempts };
      } catch (e) {
        attempts.push({ id: 'gemini', name: 'Google AI Studio', why: classify(e.status, e.message), status: e.status });
      }
    } else {
      attempts.push({ id: 'gemini', name: 'Google AI Studio', why: 'مفيش مفتاح' });
    }
    for (let i = 0; i < 3; i++) {
      try {
        const url = imageUrl(prompt);
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
        const blob = await r.blob();
        if (!blob.size || blob.size < 2000) throw new Error('صورة فاضية');
        const dataUrl = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
        return { url: dataUrl, provider: 'Pollinations', model: 'image', attempts };
      } catch (e) {
        attempts.push({ id: 'pollinations', name: 'Pollinations', why: classify(e.status, e.message), status: e.status });
        await new Promise(r => setTimeout(r, 1200));
      }
    }
    const err = new Error('توليد الصور فشل'); err.attempts = attempts; throw err;
  }

  function imageUrl(prompt, seed) {
    const s = seed || Math.floor(Math.random() * 1e6);
    return 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
      '?width=1024&height=1024&nologo=true&seed=' + s + '&referrer=leil';
  }

  window.LeilEngine = { PROVIDERS, chat, listModels, verify, image, imageUrl, classify, cooling, clearCool };
})();
