/* Leil — personal AI agent (single page, no build step) */
(function () {
  const APP_VER = (function () { try { return new URL(document.currentScript.src).searchParams.get('v') || '1'; } catch (e) { return '1'; } })();
  const $ = s => document.querySelector(s);
  const SKILLS = (window.LEIL_SKILLS || []).concat(window.LEIL_SKILLS_EXTRA || []);
  const E = window.LeilEngine;
  const LS = { set:'leil.settings', chats:'leil.chats', active:'leil.active', tasks:'leil.tasks', reports:'leil.reports', mem:'leil.memory', rules:'leil.rules' };
  const DB_KEYS = [LS.chats, LS.tasks, LS.reports, LS.mem, LS.rules, 'leil.profile', 'leil.checks'];
  const DB_SET = new Set(DB_KEYS);
  const LEARN = window.LeilLearn, LOCAL = window.LeilLocal, CATALOG = window.LEIL_CATALOG || [], CHECK = window.LeilCheck;
  const WHY = window.LEIL_WHY || {};
  const FILES = window.LeilFiles;
  const DEF = {
    lang:'ar', theme:'dark', userName:'عمرو', extra:'', deviceMode:'auto',
    order: E.PROVIDERS.map(p => p.id),
    providers: { pollinations: { enabled:true, model:'openai-fast', key:'' } },
    activeSkills: [], indexSkills:true, maxParallel:2, bridgeUrl:'http://127.0.0.1:8787',
    engine:'local', localChoice:'fast', learnedSkills:[], localBackend:'auto', routing:'auto', stats:{}, offline:true, sovereign:true, cloudOn:false, mode:'sovereign', genStyle:'egy',
    fullAccess:false, maxTokens:2048, ctxChars:24000, limitLog:[], secConsent:[], memMax:600, reasoning:'low', agent:true
  };
  let S = Object.assign({}, DEF, load(LS.set, {}));
  try { window.LEIL_MAX_TOKENS = S.maxTokens || 2048; } catch (e) {}
  S.providers = S.providers || {};
  S.order = (S.order || DEF.order).filter(id => E.PROVIDERS.some(p => p.id === id));
  E.PROVIDERS.forEach(p => { if (!S.order.includes(p.id)) S.order.push(p.id); });
  /* الوضع: سيادي (محلي بس) / مختلط (سحابي لو النت موجود، ولو قطع يرجع للمحلي) / سحابي */
  if (!S.mode) S.mode = (S.sovereign && !S.cloudOn) ? 'sovereign' : 'cloud';
  if (S.mode === 'sovereign') { S.sovereign = true; S.cloudOn = false; }
  else if (S.mode === 'cloud') { S.sovereign = false; S.cloudOn = true; S.engine = 'cloud'; }
  else { S.sovereign = false; S.cloudOn = true; }
  let chats = load(LS.chats, []);
  let tasks = load(LS.tasks, []);
  let reports = load(LS.reports, []);
  let mem = load(LS.mem, []);
  let rules = load(LS.rules, []);
  let localState = { progress:0, text:'', loading:false, ready:false, model:'', error:'' };
  let catalogFilter = 'all', catalogQuery = '';
  let checks = load('leil.checks', null);
  let orFree = null;
  let desk = { checked:false, available:false, backend:'', model:'', dl:null, speed:'' };
  let provTest = null;
  let cap = { text:'بنتأكد من إمكانيات جهازك…' };
  async function refreshCap() {
    try {
      const p = await LOCAL.probe();
      cap.text = p.webgpu ? 'جهازك بيدعم WebGPU — الموديل هيشتغل مسرّع (أسرع)' : 'جهازك مش بيدعم WebGPU — هيشتغل على المعالج (أبطأ بس شغال)';
    } catch (e) { cap.text = 'مش قادر أتأكد من إمكانيات الجهاز'; }
    if (view === 'settings') render();
  }
  let activeId = localStorage.getItem(LS.active) || null;
  let pending = [];
  const PROFILE_KEY = 'leil.profile';
  let profile = load(PROFILE_KEY, null) || {
    name: 'عمرو',
    about: ['طالب أمن سيبراني'],
    projects: ['عبقري — منصة تعليمية', 'Servix — سوق خدمات', 'ليل — مساعده الشخصي'],
    likes: ['العامية المصرية', 'الردود المباشرة من غير فذلكة'],
    notes: [],
    updated: Date.now()
  };
  function saveProfile() { save(PROFILE_KEY, profile); }
  /* بذرة شخصية: اللي ليل عارفه عن عمرو من أول تشغيل (قابل للتعديل والمسح من الواجهة) */
  const PROFILE_SEED = {
    name: 'عمرو',
    about: ['طالب أمن سيبراني'],
    projects: ['Servix — موقع مقدمي خدمة (Next.js على Vercel)', 'عبقري (3pqary) — منصة تعليمية عربية للطلبة', 'ليل — مساعد شخصي محلي مجاني على موبايله وكمبيوتره (شغال عليه دلوقتي)'],
    likes: ['الكلام المصري المختصر من غير مقدمات', 'كل حاجة محلية بدون توكنز ولا اشتراكات', 'أرقام ونتايج على الأرض مش كلام'],
    notes: ['بيبني حاجات بنفسه: بايثون، C++، HTML، PyTorch']
  };
  function seedProfile() {
    try {
      if (!profile.name) profile.name = PROFILE_SEED.name;
      ['about', 'projects', 'likes', 'notes'].forEach(function (k) {
        profile[k] = Array.isArray(profile[k]) ? profile[k] : [];
        PROFILE_SEED[k].forEach(function (x) { if (profile[k].indexOf(x) < 0) profile[k].push(x); });
      });
      profile.updated = profile.updated || Date.now();
    } catch (e) {}
  }
  function profileLines() {
    const L = [];
    if (profile.name) L.push('اسمه: ' + profile.name);
    (profile.about || []).forEach(x => L.push('عنه: ' + x));
    (profile.projects || []).forEach(x => L.push('مشروع: ' + x));
    (profile.likes || []).forEach(x => L.push('بيفضّل: ' + x));
    (profile.notes || []).forEach(x => L.push('ملاحظة: ' + x));
    return L;
  }
  function learnAboutYou(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length < 6 || t.length > 400) return;
    let m, changed = false;
    if ((m = t.match(/اسمي\s+([\u0600-\u06FF]{2,20}(?:\s+[\u0600-\u06FF]{2,20})?)/))) {
      const nm = m[1].trim();
      if (nm && nm !== profile.name && nm.length <= 25) { profile.name = nm; changed = true; }
    }
    const adds = [];
    if ((m = t.match(/(?:بحب|بموت في)\s+([^.,،\n]{2,50})/))) adds.push(['likes', m[1].trim()]);
    if ((m = t.match(/(?:مش بحب|بكره)\s+([^.,،\n]{2,50})/))) adds.push(['likes', 'مش بيحب: ' + m[1].trim()]);
    if ((m = t.match(/(?:مشروعي|بشتغل على|شغال على)\s+([^.,،\n]{3,60})/))) adds.push(['projects', m[1].trim()]);
    if ((m = t.match(/(?:أنا|انا)\s+(?:طالب|طالبة|بدرس|بشتغل)\s*([^.,،\n]{2,60})/))) adds.push(['about', t.slice(0, 90)]);
    adds.forEach(a => {
      const list = profile[a[0]] || (profile[a[0]] = []);
      if (list.indexOf(a[1]) >= 0) return;
      if (list.length >= 20) list.shift();
      list.push(a[1]); changed = true;
    });
    if (changed) { profile.updated = Date.now(); profile.auto = true; saveProfile(); }
  }

  /* ---------- ملخص المحادثة الطويلة ---------- */
  async function ensureSummary(c) {
    if (!c || !c.msgs) return;
    const KEEP = 12;
    if (c.msgs.length <= KEEP + 8) return;
    const cut = c.msgs.length - KEEP;
    if (c.summaryUpto && c.summaryUpto >= cut - 2) return;
    const old = c.msgs.slice(c.summaryUpto || 0, cut);
    if (old.length < 4) return;
    const raw = old.map(m => (m.role === 'user' ? 'عمرو: ' : 'ليل: ') + String(m.content || '').slice(0, 600)).join('\n').slice(-14000);
    try {
      const res = await E.chat(S, 'لخّص المحادثة دي في نقاط قصيرة (بالعربي). احتفظ بالأسماء والأرقام والقرارات والتفضيلات والمهام اللي لسه مفتوحة. متضفش حاجة مش موجودة.', [{ role: 'user', content: raw }], null, 30000);
      if (res && res.text) { c.summary = res.text.trim(); c.summaryUpto = cut; saveChats(); return; }
    } catch (e) {}
    /* لو مفيش مزوّد: تلخيص استخراجي محلي */
    const lines = old.filter(m => m.role === 'user').map(m => '• ' + String(m.content || '').replace(/\s+/g, ' ').slice(0, 110));
    c.summary = 'نقط من الكلام اللي فات:\n' + lines.slice(-12).join('\n');
    c.summaryUpto = cut; saveChats();
  }
  let view = 'chat', taskTab = 'tasks', busy = false, imageMode = false, memQuery = '', skillQuery = '', browserUrl = 'https://example.com', browserOut = '';

  /* المحادثات والذاكرة والتقارير في IndexedDB (مفيش سقف ٥ ميجا)، الإعدادات الصغيرة في localStorage */
  function load(k, d) {
    if (DB_SET.has(k) && window.LeilStore) { const v = window.LeilStore.cacheGet(k); return v === undefined ? d : v; }
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; }
  }
  function save(k, v) {
    if (DB_SET.has(k) && window.LeilStore) { try { window.LeilStore.put(k, v).catch(() => {}); } catch (e) {} return; }
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }
  /* مفاتيح المزوّدين مبتتحفظش في المتصفح — بتتبعت لخزنة مشفّرة في الجسر */
  let VAULT = { ready: false };
  function vaultPush(id, key) {
    try {
      fetch(bridgeBase() + '/api/secrets', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: key ? 'set' : 'del', id: id, key: key || '' }) }).catch(function () {});
    } catch (e) {}
  }
  async function vaultLoad() {
    if (!NATIVE.available) return;
    try {
      const r = await fetch(bridgeBase() + '/api/secrets?op=get');
      const j = await r.json();
      if (j && j.keys) {
        Object.keys(j.keys).forEach(function (id) {
          if (!S.providers[id]) S.providers[id] = {};
          if (j.keys[id]) S.providers[id].key = j.keys[id];
        });
      }
      VAULT.ready = true;
    } catch (e) {}
  }
  function saveSettings() {
    try {
      if (VAULT.ready && S.providers) {
        const copy = JSON.parse(JSON.stringify(S));
        Object.keys(copy.providers || {}).forEach(function (id) {
          const p = copy.providers[id];
          if (p && p.key) { vaultPush(id, p.key); p.key = ''; }
        });
        save(LS.set, copy);
        window.LEIL_MAX_TOKENS = S.maxTokens || 2048;
        return;
      }
    } catch (e) {}
    save(LS.set, S);
    try { window.LEIL_MAX_TOKENS = S.maxTokens || 2048; } catch (e) {}
  }
  function saveChats() { save(LS.chats, chats); }
  try { window.__leilSave = function () { saveSettings(); }; } catch (e) {}
  /* القواعد بتتحفظ محليًا، وبتتنسخ لجدول rules في SQLite على الجسر لو موجود */
  function rulesMirror() {
    if (!window.LeilStore || !NATIVE || !NATIVE.available) return;
    try {
      fetch(bridgeBase() + '/api/rules', { method:'POST', headers:{ 'Content-Type':'application/json' },
        body: JSON.stringify({ op:'sync', rules: (rules || []).map(function (r) { return { id:r.id, ts:r.ts, right:r.right, source:r.source, active:r.active !== false, uses:r.uses || 0, lastUsed:r.lastUsed || 0 }; }) }) }).catch(function () {});
    } catch (e) {}
  }
  async function rulesPull() {
    if (!NATIVE || !NATIVE.available) return;
    try {
      const r = await fetch(bridgeBase() + '/api/rules', { signal: (AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined) });
      const j = await r.json();
      if (Array.isArray(j.rules) && j.rules.length && (!rules || !rules.length)) { rules = j.rules; save(LS.rules, rules); if (view === 'learned') render(); }
    } catch (e) {}
  }
  function saveTasks() { save(LS.tasks, tasks); }
  function saveReports() { save(LS.reports, reports); }
  function saveMem() { save(LS.mem, mem); }
  function saveRules() { save(LS.rules, rules); try { rulesMirror(); } catch (e) {} }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  /* تاريخ عربي مقروء: 2026-12-25 → ٢٥ ديسمبر */
  const AR_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  function arDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso || '');
    const d = parseInt(m[3], 10), mo = parseInt(m[2], 10) - 1;
    if (!(mo >= 0 && mo < 12)) return String(iso || '');
    return String(d).replace(/[0-9]/g, function (x) { return '٠١٢٣٤٥٦٧٨٩'[+x]; }) + ' ' + AR_MONTHS[mo];
  }
  const isAr = () => S.lang === 'ar';

  /* ---------- device ---------- */
  function detectDevice() {
    if (S.deviceMode === 'mobile' || S.deviceMode === 'desktop') return S.deviceMode;
    const ua = navigator.userAgent || '';
    const narrow = window.innerWidth < 820;
    return (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || narrow) ? 'mobile' : 'desktop';
  }
  const isDesktop = () => detectDevice() === 'desktop';

  /* ---------- markdown ---------- */
  /* عزل المقاطع الرياضية/اللاتينية جوه نص عربي — من غير كده الـbidi بيقلب المعادلة.
     الفكرة: الكلمات العربية (حرفين أو أكتر) بتفصل المقاطع؛ أي مقطع بينهم فيه رموز أو لاتيني
     بيتعزل كوحدة واحدة بـdir=ltr. الحروف العربية المفردة (ح، أ، ب) بتتحسب جوه المعادلة. */
  function wrapMathChunk(chunk) {
    const core = String(chunk).trim();
    if (!core) return chunk;
    if (!/[A-Za-z0-9=+\u00D7\u00F7\u222A\u2229\u221A\u03A3\u00B1<>\u2264\u2265^_%\u2205\u2211\u2192]/.test(core)) return chunk;
    const lead = chunk.match(/^\s*/)[0], trail = chunk.match(/\s*$/)[0];
    return lead + '<span class="iso" dir="ltr">' + core + '</span>' + trail;
  }
  function isoText(text) {
    const word = /[\u0600-\u06FF]{2,}/g;
    return String(text || '').split('\n').map(line => {
      let out = '', last = 0, m;
      word.lastIndex = 0;
      while ((m = word.exec(line))) {
        out += wrapMathChunk(line.slice(last, m.index)) + m[0];
        last = m.index + m[0].length;
      }
      out += wrapMathChunk(line.slice(last));
      return out;
    }).join('\n');
  }
  function isoHtml(html) {
    return String(html || '').split(/(<[^>]+>)/).map(part => part.charAt(0) === '<' ? part : isoText(part)).join('');
  }

  function inline(s) {
    return isoHtml(s.replace(/`([^`]+)`/g, (m, c) => '<code>' + c + '</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>'));
  }
  function md(src) {
    const parts = String(src || '').split(/```/);
    let out = '';
    parts.forEach((chunk, i) => {
      if (i % 2 === 1) { out += '<pre><code>' + esc(chunk.replace(/^[a-zA-Z0-9+#-]*\n/, '').replace(/\n$/, '')) + '</code></pre>'; return; }
      const lines = esc(chunk).split('\n');
      let html = '', list = null;
      const close = () => { if (list) { html += '</' + list + '>'; list = null; } };
      const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const isRow = l => /^\s*\|.*\|\s*$/.test(l);
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx].trimEnd();
        if (!line.trim()) { close(); continue; }
        if (isRow(line)) {
          close();
          const rows = [];
          while (idx < lines.length && isRow(lines[idx].trimEnd())) { rows.push(cells(lines[idx])); idx++; }
          idx--;
          const body = rows.filter(r => !r.every(c => /^:?-{2,}:?$/.test(c) || c === ''));
          if (body.length) {
            html += '<div class="tbl"><table><thead><tr>' + body[0].map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>' +
              body.slice(1).map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
          }
          continue;
        }
        let m;
        if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { close(); html += '<h3>' + inline(m[2]) + '</h3>'; continue; }
        if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += '<li>' + inline(m[1]) + '</li>'; continue; }
        if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += '<li>' + inline(m[1]) + '</li>'; continue; }
        close(); html += '<p>' + inline(line) + '</p>';
      }
      close(); out += html;
    });
    return out;
  }

  /* ---------- memory index ---------- */
  function indexMemory(text, source, ref) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (t.length < 12) return;
    const key = (ref || '') + ':' + t.slice(0, 60);
    if (mem.some(m => m.key === key)) return;
    mem.unshift({ id: uid('m'), key, ts: Date.now(), text: t.slice(0, 1200), source: source || 'chat', ref: ref || '' });
    if (mem.length > 3000) mem.length = 3000;
  }
  function indexChat(c) {
    (c.msgs || []).forEach(m => { if (!m.image) indexMemory(m.content, 'chat', c.id); });
    saveMem();
  }
  /* بحث محلي BM25 — كله على الجهاز، مفيش أي API */
  function searchMemory(q, limit) {
    const qt = FILES.tokens(q);
    if (!qt.length) return mem.slice(0, limit || 30);
    const docs = mem.map(m => FILES.tokens(m.text || ''));
    const N = docs.length || 1;
    const df = {};
    qt.forEach(t => { let n = 0; for (let i = 0; i < docs.length; i++) if (docs[i].indexOf(t) >= 0) n++; df[t] = n; });
    let tot = 0; docs.forEach(d => { tot += d.length; });
    const avg = tot / N || 1;
    const scored = mem.map((m, i) => {
      const d = docs[i], tf = {};
      d.forEach(t => { tf[t] = (tf[t] || 0) + 1; });
      let sc = 0;
      qt.forEach(t => {
        const f = tf[t] || 0;
        if (!f) return;
        const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
        sc += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
      });
      return { m, sc };
    }).filter(x => x.sc > 0);
    scored.sort((a, b) => b.sc - a.sc || b.m.ts - a.m.ts);
    return scored.slice(0, limit || 30).map(x => x.m);
  }


  /* ---------- التوجيه التلقائي ---------- */
  const ROUTES = {
    code:    ['openrouter', 'groq', 'gemini', 'cerebras', 'mistral', 'pollinations'],
    long:    ['gemini', 'openrouter', 'groq', 'cerebras', 'mistral', 'pollinations'],
    quick:   ['groq', 'pollinations', 'gemini', 'openrouter', 'cerebras', 'mistral'],
    writing: ['gemini', 'groq', 'openrouter', 'pollinations', 'cerebras', 'mistral'],
    general: ['gemini', 'groq', 'openrouter', 'pollinations', 'cerebras', 'mistral'],
    offline: ['local']
  };
  const CAT_LABEL = { code:'كود', long:'تحليل طويل', quick:'سؤال سريع', writing:'كتابة', general:'عام', offline:'بدون نت' };

  function classifyRequest(text, opts) {
    const t = String(text || '');
    if ((opts && opts.offline) || !navigator.onLine) return 'offline';
    if (/من غير نت|بدون نت|أوفلاين|اوفلاين|على جهازي|من غير إنترنت|بدون انترنت/.test(t)) return 'offline';
    if (/```|\bfunction\b|\bconst\b|\bclass\b|كود|برمج|بايثون|جافا|جافاسكريبت|react|python|javascript|sql|api|bug|debug|خطأ في الكود|رياكت|دالة/.test(t)) return 'code';
    if (t.length > 400 || /اشرح بالتفصيل|حلل|قارن|خطة كاملة|بحث شامل|مراجعة شاملة|لخصلي الكتاب/.test(t)) return 'long';
    if (/اكتبلي|بوست|سكريبت|قصة|مقال|رسالة|كابشن|محتوى/.test(t)) return 'writing';
    if (t.length < 90) return 'quick';
    return 'general';
  }

  function statScore(cat, pid) {
    const st = (S.stats || {})[cat + '|' + pid];
    if (!st) return 0;
    return (st.ok || 0) - (st.bad || 0) * 1.5;
  }
  function recordOutcome(cat, pid, ok) {
    S.stats = S.stats || {};
    const k = cat + '|' + pid;
    const st = S.stats[k] || (S.stats[k] = { ok:0, bad:0 });
    if (ok) st.ok++; else st.bad++;
    saveSettings();
  }
  function routeFor(cat) {
    const base = (ROUTES[cat] || ROUTES.general).slice();
    const avail = base.filter(id => {
      const p = E.PROVIDERS.find(x => x.id === id);
      if (!p) return false;
      const c = S.providers[id] || {};
      if (c.enabled === false) return false;
      if (p.needsKey && !c.key) return false;
      return true;
    });
    return avail.sort((a, b) => {
      const ca = E.cooling(a) ? 1 : 0, cb = E.cooling(b) ? 1 : 0;
      if (ca !== cb) return ca - cb;
      const sa = statScore(cat, a), sb = statScore(cat, b);
      if (sa !== sb) return sb - sa;
      return base.indexOf(a) - base.indexOf(b);
    });
  }

  /* ---------- prompts ---------- */
  function systemPrompt(lite, q) {
    const ar = isAr();
    const sel = SKILLS.filter(s => S.activeSkills.includes(s.n));
    const L = [];
    const nm = profile.name || S.userName || 'عمرو';
    L.push(ar ? 'انت «ليل» — صاحب ' + nm + ' ومساعده الشخصي، شغال جوه تطبيقه على ' + (isDesktop() ? 'الكمبيوتر' : 'الموبايل') + '. متكلمهوش كأنك أداة، كلمه كأنك صاحبه.'
              : 'You are "Leil", ' + nm + '\'s personal assistant and friend, running inside his own app on ' + (isDesktop() ? 'desktop' : 'mobile') + '.');
    L.push(ar ? 'الشخصية: عامية مصرية دافية ومباشرة. ناديه «يا ' + nm + '» مش «المستخدم». متقولش «أنا نموذج ذكاء اصطناعي» ولا «كمساعد ذكاء اصطناعي»، ومتعتذرش كتير ومتحشوش كلام. لو مش متأكد قول إنك مش متأكد. متخترعش أرقام ولا مصادر ولا لينكات. استخدم العناوين والقوايم والكود لما يفيدوا.'
              : 'Voice: warm, direct, casual. Call him "' + nm + '". Never say you are an AI model. Do not over-apologise or pad. Say when you are unsure. Never invent numbers, sources or links.');
    const pf = profileLines();
    if (pf.length) L.push((ar ? 'اللي انت عارفه عنه (استخدمه من غير ما تسأله تاني):\n' : 'What you know about him:\n') + pf.join('\n'));
    if (S.extra && S.extra.trim()) L.push((ar ? 'تعليمات دائمة من صاحب التطبيق:\n' : 'Owner standing instructions:\n') + S.extra.trim());
    if (mem.length && !lite) {
      let picks = q ? searchMemory(q, 7) : mem.slice(0, 12);
      if (q) picks = picks.filter(m => m.text !== q).slice(0, 6);
      const top = picks.map(m => '• ' + m.text.slice(0, 220)).join('\n');
      L.push((ar ? 'من ذاكرة الشغل السابقة (استخدمها لو الطلب ليها علاقة):\n' : 'From earlier memory (use when relevant):\n') + top);
    }
    if (rules.length) L.push(LEARN.promptBlock(rules));
    if (S.learnedSkills && S.learnedSkills.length) {
      L.push((ar ? 'مهارات اتعلمتها من شغلك:' : 'Learned skills:') + '\n' + S.learnedSkills.map(x => '### ' + x.title + '\n' + x.prompt).join('\n'));
    }
    if (sel.length) {
      L.push(ar ? 'المهارات المفعّلة — التزم بخطواتها لما الطلب يخصها:' : 'Active skills — follow them when the request matches:');
      sel.slice(0, 8).forEach(s => L.push('### ' + s.t + ' (' + s.d + ')\n' + (s.q || s.p)));
    } else if (S.indexSkills && !lite) {
      L.push((ar ? 'عندك مكتبة ' + SKILLS.length + ' مهارة. لو الطلب يخص واحدة، طبّق طريقتها: ' : 'Skill library (' + SKILLS.length + '), apply the matching one: ') + SKILLS.map(s => s.t).join(' · '));
    }
    return L.join('\n\n');
  }

  /* ---------- views ---------- */
  const ICON_MOON = '<svg viewBox="0 0 32 32"><path d="M23.5 20.6A10 10 0 0 1 11.4 8.5a10.4 10.4 0 1 0 12.1 12.1z"/></svg>';
  const ICON_USER = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/></svg>';
  function activeChat() { return chats.find(c => c.id === activeId) || null; }
  function ensureChat() {
    let c = activeChat();
    if (!c) { c = { id: uid('c'), title:'', ts: Date.now(), msgs: [] }; chats.unshift(c); activeId = c.id; localStorage.setItem(LS.active, activeId); saveChats(); }
    return c;
  }
  function titleFor(x) { const s = String(x).replace(/\s+/g, ' ').trim(); return s.length > 42 ? s.slice(0, 42) + '…' : s; }

  function render() {
    document.body.classList.toggle('no-composer', view !== 'chat');
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-view') === view));
    const mode = window.__leilMode ? window.__leilMode() : 'sovereign';
    const sovClean = mode === 'sovereign';
    $('#device-badge').textContent = NATIVE.ready ? 'كمبيوتر · llama.cpp أصلي'
      : sovClean ? 'محلي 100٪ · مفيش اتصال بره'
      : (mode === 'mixed' ? 'مختلط · سحابي لو النت موجود' : 'سحابي');
    $('#device-badge').classList.toggle('sov', !!sovClean);
    if ($('#hint')) $('#hint').textContent = sovClean
      ? 'سيادي: الموديل والذاكرة والملفات على جهازك — مفيش أي طلب شبكة بره' + (NET_BLOCKED.count ? ' · اتقفل ' + NET_BLOCKED.count + ' محاولة' : '')
      : (mode === 'mixed' ? 'مختلط: بيجرّب السحابة لو النت موجود، ولو قطع بيرجع للمحلي' + (anyLocal() ? '' : ' — بس مفيش موديل محلي محمّل')
        : 'سحابي: كل الردود من مزوّد بره بمفتاحك');
    const el = $('#view');
    if (view === 'chat') el.innerHTML = chatHTML();
    else if (view === 'tasks') el.innerHTML = tasksHTML();
    else if (view === 'memory') el.innerHTML = memoryHTML();
    else if (view === 'skills') el.innerHTML = skillsHTML();
    else if (view === 'browser') el.innerHTML = browserHTML();
    else if (view === 'more') el.innerHTML = moreHTML();
    else if (view === 'profile') el.innerHTML = profileHTML();
    else if (view === 'catalog') el.innerHTML = catalogHTML();
    else if (view === 'learned') el.innerHTML = learnedHTML();
    else if (view === 'files') el.innerHTML = filesHTML();
    else if (view === 'wizard') el.innerHTML = wizardHTML();
    else if (view === 'limits') el.innerHTML = limitsHTML();
    else if (view === 'security') el.innerHTML = securityHTML();
    else if (view === 'train') el.innerHTML = trainHTML();
    else if (view === 'about') el.innerHTML = aboutHTML();
    else if (view === 'firstrun') el.innerHTML = firstRunHTML();
    else el.innerHTML = settingsHTML();
    if (view === 'chat') window.scrollTo({ top: document.body.scrollHeight });
    else window.scrollTo({ top: 0 });
  }

  /* ---------- استهلاك حقيقي ---------- */
  function memMB() {
    const m = performance && performance.memory;
    return m && m.usedJSHeapSize ? Math.round(m.usedJSHeapSize / 1048576) : null;
  }
  /* ميزانية الجهاز: ٣٠٪ افتراضي */
  function budgetPct() {
    const b = S.localBudget || (isDesktop() ? '60' : '30');
    if (b === 'custom') return Math.max(10, Math.min(100, Number(S.localPct) || 30));
    return Number(b) || 30;
  }
  function threadsFor() {
    const n = navigator.hardwareConcurrency || 4;
    return Math.max(2, Math.round(n * budgetPct() / 100));
  }
  function ramBudgetGB() {
    const ram = navigator.deviceMemory || 0;
    return ram ? Math.round(ram * budgetPct() / 100 * 10) / 10 : 0;
  }
  const MODEL_COST = { fast: 0.4, balanced: 0.65, smart: 1.0 };   /* حجم الملف — الرام = ×٢.٢ */
  const MODEL_LABEL = { fast: 'Qwen2.5 0.5B', balanced: 'Llama 3.2 1B', smart: 'Qwen2.5 1.5B' };
  function modelCost(id) { return Math.round((MODEL_COST[id] || 0.5) * 2.2 * 10) / 10; }
  function bestChoice() {
    const ram = navigator.deviceMemory || 0;
    const bud = ramBudgetGB();
    if (!ram) return { id: 'fast', why: 'المتصفح مش بيقول الرام — موديل صغير بس' };
    if (bud >= modelCost('smart')) return { id: 'smart', why: 'ميزانية ' + bud + ' جيجا من ' + ram };
    if (bud >= modelCost('balanced')) return { id: 'balanced', why: 'ميزانية ' + bud + ' جيجا من ' + ram };
    if (bud >= modelCost('fast')) return { id: 'fast', why: 'ميزانية ' + bud + ' جيجا من ' + ram };
    return { id: null, why: 'الـ' + budgetPct() + '٪ من الرام = ' + bud + ' جيجا — مش كفاية لأي موديل' };
  }
  function budgetLine() {
    const n = navigator.hardwareConcurrency || 0, ram = navigator.deviceMemory || 0;
    return budgetPct() + '٪ من جهازك: ' + threadsFor() + ' أنوية من ' + (n || '؟') +
      '، وحوالي ' + ramBudgetGB() + ' جيجا رام من ' + (ram || '؟');
  }
  let battery = { known: false, charging: true, level: 1 };
  function watchBattery() {
    if (!navigator.getBattery) return;
    navigator.getBattery().then(b => {
      const upd = () => { battery = { known: true, charging: b.charging, level: b.level }; };
      upd(); b.addEventListener('chargingchange', upd); b.addEventListener('levelchange', upd);
    }).catch(() => {});
  }

  /* ---------- اكتشاف الجهاز واقتراح الموديل ---------- */
  function deviceProfile() {
    return {
      ram: navigator.deviceMemory || 0,
      cores: navigator.hardwareConcurrency || 0,
      mobile: !isDesktop(),
      gpu: !!navigator.gpu
    };
  }
  function recommendChoice() {
    const p = deviceProfile();
    if (p.mobile) return { id: 'fast', why: 'موبايل — الأخف' };
    const b = bestChoice();
    return { id: b.id || 'fast', why: b.why, blocked: !b.id };
  }

  /* ---------- وضع أوفلاين صرف ---------- */
  /* حارس الشبكة: بيقفل fetch/XHR/WebSocket/EventSource بره الجهاز فعلياً */
  const NET_BLOCKED = { count: 0, last: [] };
  try { window.NET_BLOCKED = NET_BLOCKED; } catch (e) {}
  function installGuard() {
    if (window.__leilGuard) return;
    window.__leilGuard = true;
    const origFetch = window.fetch.bind(window);
    window.__leilFetchOrig = origFetch;
    const same = u => {
      const url = String(u && u.url ? u.url : u);
      return url.indexOf(location.origin) === 0 || url.indexOf('/') === 0 || url.indexOf('./') === 0 || url.indexOf('blob:') === 0 || url.indexOf('data:') === 0;
    };
    const allowed = u => {
      if (same(u)) return true;
      const str = String(u && u.url ? u.url : u);
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(str)) return true;   /* سكربت الكمبيوتر على جهازك */
      if (window.__leilAllowModel) {           /* تحميل الموديل: استثناء مؤقت وصريح */
        const url = String(u && u.url ? u.url : u);
        if (/huggingface\.co|hf\.co|cdn\.jsdelivr\.net|esm\.run/.test(url)) return true;
      }
      return false;
    };
    const note = u => { NET_BLOCKED.count++; NET_BLOCKED.last.push(String(u && u.url ? u.url : u).slice(0, 120)); if (NET_BLOCKED.last.length > 20) NET_BLOCKED.last.shift(); };
    /* الوضع المختلط: مسموح لمزوّدين الردود بس — أي حاجة تانية بتتقفل */
    const CLOUD_HOSTS = /generativelanguage\.googleapis\.com|aistudio\.google\.com|api\.groq\.com|openrouter\.ai|api\.mistral\.ai|api\.together\.xyz|api\.cerebras\.ai|integrate\.api\.nvidia\.com|api\.sambanova\.ai|text\.pollinations\.ai|image\.pollinations\.ai|pollinations\.ai|api\.huggingface\.co|huggingface\.co/;
    window.__leilMode = () => (S.mode || (S.sovereign && !S.cloudOn ? 'sovereign' : 'cloud'));
    const netGate = u => {
      const mode = window.__leilMode();
      if (mode === 'cloud') return true;
      if (mode === 'mixed') { const str = String(u && u.url ? u.url : u); return same(u) || CLOUD_HOSTS.test(str) || (window.__leilAllowModel && /huggingface\.co|hf\.co|cdn\.jsdelivr\.net|esm\.run/.test(str)); }
      return allowed(u);
    };
    window.fetch = function (u) {
      if (!netGate(u)) { note(u); return Promise.reject(new Error('وضع سيادي: مفيش أي طلب شبكة بره الجهاز')); }
      return origFetch.apply(null, arguments);
    };
    const XO = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      if (!netGate(u)) { note(u); throw new Error('وضع سيادي: مفيش أي طلب شبكة بره الجهاز'); }
      return XO.apply(this, arguments);
    };
    const WS = window.WebSocket;
    if (WS) window.WebSocket = function (u, p) {
      if (!netGate(u)) { note(u); throw new Error('وضع سيادي: مفيش اتصال بره'); }
      return new WS(u, p);
    };
    const ES = window.EventSource;
    if (ES) window.EventSource = function (u, o) {
      if (!netGate(u)) { note(u); throw new Error('وضع سيادي: مفيش اتصال بره'); }
      return new ES(u, o);
    };
    if (navigator.sendBeacon) {
      const SB = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = function (u, d) {
        if (S.sovereign && !S.cloudOn && !allowed(u)) { note(u); return false; }
        return SB(u, d);
      };
    }
  }
  function applyOffline() { installGuard(); S.offline = !!S.sovereign; }

  /* ---------- ملفات ومرفقات ---------- */
  function makeThumb(dataUrl) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        try {
          const max = 300, r = Math.min(1, max / Math.max(img.width, img.height));
          const cv = document.createElement('canvas');
          cv.width = Math.round(img.width * r); cv.height = Math.round(img.height * r);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          res(cv.toDataURL('image/jpeg', 0.72));
        } catch (e) { res(''); }
      };
      img.onerror = () => res('');
      img.src = dataUrl;
    });
  }

  async function addFiles(list) {
    const arr = Array.from(list || []);
    for (const f of arr) {
      if (f.size > 25 * 1024 * 1024) { toast('الملف أكبر من ٢٥ ميجا'); continue; }
      const item = { id: uid('f'), name: f.name || 'ملف', size: f.size, status: 'reading' };
      pending.push(item); renderAttachBar();
      try {
        const doc = await FILES.extract(f);
        doc.id = item.id;
        if (doc.kind === 'image') doc.thumb = await makeThumb('data:' + doc.mime + ';base64,' + doc.b64);
        item.doc = doc; item.status = 'ok';
      } catch (e) { item.status = 'error'; item.error = e.message; }
      renderAttachBar();
    }
  }

  function renderAttachBar() {
    const bar = $('#attach-bar'); if (!bar) return;
    if (!pending.length) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    bar.innerHTML = pending.map(p => {
      const st = p.status === 'reading' ? 'بيقرأ…'
        : p.status === 'error' ? '❌ ' + esc(p.error || 'فشل')
        : p.doc && p.doc.kind === 'pdf' ? p.doc.pages + ' صفحة'
        : p.doc && p.doc.kind === 'image' ? 'صورة'
        : p.doc && p.doc.text ? Math.round(p.doc.text.split(/\s+/).length) + ' كلمة'
        : FILES.fmtSize(p.size);
      return '<span class="fchip ' + (p.status || '') + '">' +
        (p.doc && p.doc.kind === 'image' && p.doc.thumb ? '<img class="fmini" src="' + esc(p.doc.thumb) + '" alt="">' : p.doc && p.doc.kind === 'image' ? '🖼' : '📄') +
        ' ' + esc(p.name) + ' <i>' + st + '</i>' +
        (p.status !== 'reading' ? '<button data-unattach="' + p.id + '" aria-label="شيل">×</button>' : '') + '</span>';
    }).join('') +
      (pending.some(p => p.doc) ? '<span class="fquick">' +
        '<button data-doc="لخصلي الملف ده في نقاط">لخصلي</button>' +
        '<button data-doc="امتحنّي في الملف ده: اسألني ٥ أسئلة واحدة واحدة وانتظر ردودي">امتحنّي</button>' +
        '<button data-doc="اشرحلي أهم نقطة في الملف ببساطة">اشرح النقطة دي</button></span>' : '');
  }

  function histWithDocs(c, limit, ctx, imgs) {
    const start = Math.max(c.summaryUpto || 0, c.msgs.length + (limit || 0));
    let hist = c.msgs.slice(start).map(m => ({ role: m.role, content: m.content }));
    if (c.summary) hist = [{ role: 'user', content: '[ملخص الكلام اللي فات]\n' + c.summary }, { role: 'assistant', content: 'تمام، فاكر.' }].concat(hist);
    if (!hist.length) return hist;
    const last = hist[hist.length - 1];
    if (ctx && ctx.text) last.content = last.content + '\n\n---\n' + ctx.text + '\n---\n(استخدم المستند فوق في الإجابة، ولو السؤال عن حاجة مش موجودة فيه قول إنها مش في الملف. وكل معلومة بتاخدها من المستند اذكر بعدها اسم الملف ورقم الصفحة بين قوسين، مثال: (تقرير.pdf — صفحة ٣))';
    if (imgs && imgs.length) last.images = imgs;
    return hist;
  }

  function chatHTML() {
    const c = activeChat();
    if (!c || !c.msgs.length) {
      const s = isAr() ? ['اكتبلي بوست تيك توك عن الصبر','صمملي صورة قمر فوق القاهرة','اشرحلي مسألة رياضيات خطوة بخطوة','راجع النص ده واشطب الزيادة']
                       : ['Write a TikTok hook','Design an image of a moon over Cairo','Explain a math problem','Edit my script'];
      return '<div class="empty"><h1>' + (isAr() ? 'إزيك يا ' : 'Hi ') + esc(S.userName || '') + ' <span>🌙</span></h1>' +
        '<p>' + (isAr() ? 'اكتب اللي محتاجه: سؤال، نص، ترجمة، كود، أو مهمة يشتغل عليها لوحده.' : 'Type what you need: a question, text, code, or a task to run on its own.') + '</p>' +
        '<div class="chips">' + s.map(x => '<button class="chip" data-act="sug" data-v="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div>' +
        (NATIVE.available ? (function () {
          const have = frHave();
          const meas = frState().measure;
          if (!have.length) return '<div class="card devcard"><h3>أول تشغيل<span class="st">خطوتين</span></h3>' +
            '<p class="small">هننزّل موديل على جهازك ونشغّله — وبعد كده ليل بيشتغل من غير نت.</p>' +
            '<div class="row-inline"><button class="mini gold" data-act="nav" data-view="firstrun">ابدأ التحميل</button></div></div>';
          return '<div class="card devcard"><h3>ليل على جهازك<span class="st">' + (NATIVE.ready ? 'شغال' : 'مستعد') + '</span></h3>' +
            '<p class="small">' + esc(String(NATIVE.model || '').replace(/\.gguf$/i, '') || 'موديل محلي') + (meas ? ' · ' + meas.tps + ' توكن/ث' : ' · لسه ما اتقاسش') + '</p>' +
            (!meas ? '<div class="row-inline"><button class="mini gold" data-act="nav" data-view="firstrun">قياس</button></div>' : '') + '</div>';
        })() : '') +
        ((isDesktop() && !LOCAL.isLoaded() && S.engine !== 'cloud') ? (function () {
          const p = deviceProfile(), rec = recommendChoice();
          const ch = LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').find(x => x.id === rec.id) || {};
          const rec0 = recommendChoice();
          if (rec0.blocked) return '<div class="card devcard"><h3>المحلي على جهازك<span class="st">مش مناسب</span></h3>' +
            '<p class="small">' + esc(rec0.why) + '. مش هنقترح تنزيل موديل على الجهاز ده — هيلخبط الجهاز من غير فايدة.</p>' +
            '<p class="small">السحابة شغالة عادي. لو عايز محلي سريع، حزمة الكمبيوتر فيها llama.cpp (١١١ توكن/ث).</p></div>';
          if (!p.gpu) return '<div class="card devcard"><h3>المحلي على جهازك<span class="st">من غير WebGPU</span></h3>' +
            '<p class="small">المتصفح ده مش بيدعم WebGPU، والمحلي على المعالج قِسته فعلاً: <b>٠.٥ توكن/ث</b> — يعني دقيقة لرد قصير. عشان كده ليل هيشتغل سحابي على الجهاز ده.</p>' +
            '<p class="small">لو عايز محلي سريع: نزّل حزمة الكمبيوتر (فيها llama.cpp) — قِسته على <b>١١١ توكن/ث</b>.</p>' +
            '<div class="row-inline"><button class="mini gold" data-act="nav" data-view="settings">الإعدادات</button></div></div>';
          const battWarn = (battery.known && !battery.charging)
            ? '<p class="small" style="color:var(--gold)">انت على البطارية (' + Math.round(battery.level * 100) + '٪). المحلي بيسحب بطارية ويسخّن الجهاز — الأفضل تشتغل سحابي لحد ما توصّل الشاحن.</p>' : '';
          return '<div class="card devcard"><h3>المحلي على جهازك<span class="st">WebGPU متاح</span></h3>' + battWarn +
            '<p class="small">الرام: ' + (p.ram ? p.ram + ' جيجا (المتصفح بيقول ٨ كحد أقصى)' : 'المتصفح مش بيقول') +
            '</p><p class="small"><b>' + esc(budgetLine()) + '</b> · أنسب موديل: <b>' + esc(ch.hint || rec.id) + '</b>' + (ch.size ? ' (' + esc(ch.size) + ')' : '') + '</p>' +
            '<p class="small" style="color:var(--gold)"><b>' + esc(oneTimeLine(ch.size)) + '</b></p>' +
            '<div class="row-inline"><button class="mini gold" data-act="local-load">نزّل الموديل وشغّله</button>' +
            '<button class="mini" data-act="nav" data-view="settings">إعدادات المحلي</button></div></div>';
        })() : '') +
        ((!isDesktop() && !LOCAL.isLoaded() && S.engine !== 'cloud') ? (function () {
          const ch = LOCAL.choices('gpu').find(x => x.id === 'fast') || {};
          return '<div class="card devcard"><h3>المحلي على الموبايل<span class="st">اختياري</span></h3>' +
            '<p class="small">المتصفح على الموبايل بيشغّل موديل صغير على جهازك — من غير مفتاح ولا نت بعد التحميل.</p>' +
            '<p class="small" style="color:var(--gold)"><b>بصراحة:</b> قِست المحلي على المعالج (WASM) بنواتين: <b>٠.٥ كلمة/ثانية</b>. يعني رد قصير ممكن ياخد دقيقة. ينفع للأسئلة القصيرة — مش للشغل التقيل.</p>' +
            '<p class="small">أصغر موديل: <b>' + esc(ch.hint || 'SmolLM2 360M') + '</b> — ' + esc(ch.size || '~250 ميجا') + ' تحميل مرة واحدة، ولو النت قطع تقدر تدوس تاني.</p>' +
            '<div class="row-inline"><button class="mini gold" data-act="nav" data-view="settings">نزّل موديل صغير</button>' +
            '<button class="mini" data-act="set-cloud">فعّل السحابة مؤقتاً</button></div></div>';
        })() : '') +
        ((!isDesktop() && !(window.matchMedia && matchMedia('(display-mode: standalone)').matches) && localStorage.getItem('leil.installHint') !== 'off')
          ? '<div class="install"><div><b>ضيف ليل لشاشتك الرئيسية</b><span>من قائمة المتصفح ⋮ ← «إضافة إلى الشاشة الرئيسية». يفتح زي تطبيق وبيشتغل أوفلاين للواجهة والذاكرة.</span></div>' +
            '<button class="mini" data-act="install-off">تمام</button></div>' : '') + '</div>';
    }
    const sumCard = c.summary ? '<div class="card sumcard"><h3>الكلام اللي فات اتلخص<span class="st">' +
      (c.summaryUpto || 0) + ' رسالة</span></h3><p class="small">' + esc(String(c.summary).slice(0, 420)) + '</p></div>' : '';
    return sumCard + c.msgs.map((m, i) => {
      const isUser = m.role === 'user';
      const meta = [];
      if (!isUser && m.provider) meta.push('<span class="pill">' + esc(m.provider) + (m.model ? ' · ' + esc(m.model) : '') + '</span>');
      if (m.route) meta.push('<span class="pill">' + esc(m.route) + '</span>');
      if (m.fallback && m.fallback.length) meta.push('<span class="pill">تجاوز: ' + esc(m.fallback.join(' ← ')) + '</span>');
      meta.push('<button class="copy" data-act="copy" data-i="' + i + '">نسخ</button>');
      if (!isUser) meta.push('<button class="copy" data-act="fix" data-i="' + i + '">صحّح</button>');
      if (!isUser) meta.push('<button class="copy" data-act="speak" data-i="' + i + '">اسمع</button>');
      if (!isUser && m.think) meta.push('<button class="copy" data-act="think" data-i="' + i + '">ورّيني التفكير</button>');
      const fchips = (m.files && m.files.length) ? '<div class="filechips">' + m.files.map(f =>
        '<span class="fchip">' + (f.kind === 'image' ? '🖼' : '📄') + ' ' + esc(f.name) + (f.meta ? ' <i>' + esc(f.meta) + '</i>' : '') + '</span>').join('') + '</div>' : '';
      const thumbs = (m.thumbs && m.thumbs.length) ? '<div class="thumbs">' + m.thumbs.map(t => '<img src="' + esc(t) + '" alt="" loading="lazy">').join('') + '</div>' : '';
      const memSrc = (m.mem && m.mem.length) ? '<div class="mem-src">من الذاكرة: ' + m.mem.slice(0, 3).map(function (x) { return esc(x.source || 'محادثة') + (x.date ? ' — ' + esc(arDate(x.date)) : ''); }).join(' · ') + (m.mem.length > 3 ? ' +' + (m.mem.length - 3) : '') + '</div>' : '';
      const docSrc = (m.docs && m.docs.length) ? '<div class="mem-src doc-src">من الملف: ' + m.docs.map(function (d) {
        return esc(d.name) + (d.pages && d.pages.length ? ' — صفحة ' + d.pages.map(function (p) { return String(p).replace(/[0-9]/g, function (x) { return '٠١٢٣٤٥٦٧٨٩'[+x]; }); }).join('، ') : '');
      }).join(' · ') + '</div>' : '';
      const body = m.image ? '<img class="gen" src="' + esc(m.image) + '" alt="' + esc(m.content) + '" loading="lazy">' : fchips + thumbs + md(m.content);
      return '<div class="msg ' + (isUser ? 'user' : 'bot') + '"><div class="avatar">' + (isUser ? ICON_USER : ICON_MOON) + '</div>' +
        '<div class="bubble">' + body + memSrc + docSrc + '<div class="meta">' + meta.join('') + '</div>' +
        (m.think ? '<div class="ag-think" id="think-' + i + '" hidden>' + thinkHTML(m.think) + '</div>' : '') + '</div></div>';
    }).join('');
  }

  function tasksHTML() {
    const head = '<div class="seg"><button class="' + (taskTab === 'tasks' ? 'on' : '') + '" data-act="tab" data-v="tasks">المهام (' + tasks.filter(t => t.status !== 'done' && t.status !== 'failed').length + ')</button>' +
      '<button class="' + (taskTab === 'reports' ? 'on' : '') + '" data-act="tab" data-v="reports">التقارير (' + reports.filter(r => r.enabled).length + ')</button></div>';
    if (taskTab === 'tasks') {
      return head +
        '<div class="card"><h3>مهمة جديدة</h3><p class="small">اكتب المهمة كاملة. ليل هينفذها في الخلفية وهو بيعمل حاجات تانية.</p>' +
        '<textarea class="big" id="task-prompt" placeholder="مثال: اكتبلي 10 أفكار فيديو عن الأمن السيبراني للمبتدئين، كل فكرة في سطرين."></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="mini gold" data-act="task-add">شغّل المهمة</button>' +
        '<span class="small">بيشتغل ' + (S.maxParallel || 2) + ' مهام في نفس الوقت</span></div></div>' +
        (tasks.length ? tasks.map(t => {
          const cls = t.status === 'running' ? 'running' : t.status === 'done' ? 'done' : t.status === 'failed' ? 'failed' : '';
          const label = { queued:'في الانتظار', running:'شغالة', done:'خلصت', failed:'فشلت' }[t.status] || t.status;
          return '<div class="card"><h3>' + esc(t.title || 'مهمة') + '<span class="st ' + cls + '">' + label + '</span></h3>' +
            (t.result ? '<div class="out">' + md(t.result) + '</div>' : '<p>' + esc(t.prompt.slice(0, 200)) + '</p>') +
            '<div class="row" style="margin-top:8px"><button class="mini" data-act="task-del" data-id="' + t.id + '">مسح</button>' +
            (t.status === 'failed' || t.status === 'done' ? '<button class="mini" data-act="task-again" data-id="' + t.id + '">شغّلها تاني</button>' : '') +
            (t.error ? '<span class="small">' + esc(t.error.slice(0, 120)) + '</span>' : '') + '</div></div>';
        }).join('') : '<div class="empty-mini">مفيش مهام لسه.</div>');
    }
    return head +
      '<div class="card"><h3>تقرير دوري</h3><p class="small">ليل بيعمل التقرير ويحفظه هنا كل الفترة اللي تحددها. بيشتغل لما التطبيق مفتوح أو لما تفتحه بعدين — مفيش سيرفر شغال في الخلفية، وده مكتوب بصراحة.</p>' +
      '<input class="search" id="report-title" placeholder="اسم التقرير (مثال: أخبار الأمن السيبراني)">' +
      '<textarea class="big" id="report-prompt" placeholder="اكتب اللي عايزه في التقرير، وممكن تقول له يدور على الجديد."></textarea>' +
      '<div class="row" style="margin-top:8px"><select id="report-every" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px">' +
      '<option value="60">كل ساعة</option><option value="360" selected>كل ٦ ساعات</option><option value="1440">كل يوم</option><option value="10080">كل أسبوع</option></select>' +
      '<button class="mini gold" data-act="report-add">أضف تقرير</button></div></div>' +
      (reports.length ? reports.map(r => '<div class="card"><h3>' + esc(r.title) + '<span class="st ' + (r.enabled ? 'running' : '') + '">' + (r.enabled ? 'شغال' : 'متوقف') + '</span></h3>' +
        '<p class="small">كل ' + everyText(r.every) + ' · آخر مرة: ' + (r.lastRun ? new Date(r.lastRun).toLocaleString('ar-EG') : 'لسه') + '</p>' +
        (r.items && r.items.length ? '<div class="out">' + md(r.items[0].text) + '</div>' : '') +
        '<div class="row" style="margin-top:8px"><button class="mini" data-act="report-run" data-id="' + r.id + '">اعمله دلوقتي</button>' +
        '<button class="mini" data-act="report-toggle" data-id="' + r.id + '">' + (r.enabled ? 'إيقاف' : 'تشغيل') + '</button>' +
        '<button class="mini" data-act="report-del" data-id="' + r.id + '">مسح</button></div></div>').join('') : '<div class="empty-mini">مفيش تقارير.</div>');
  }
  function everyText(m) { return m >= 1440 ? (m / 1440) + ' يوم' : m >= 60 ? (m / 60) + ' ساعة' : m + ' دقيقة'; }

  function memoryHTML() {
    const res = searchMemory(memQuery, 60);
    const memN = NATIVE.available ? (MEMINFO.count || mem.length) : mem.length;
    /* نحدّث عدد مداخل SQLite كل مرة تفتح فيها صفحة الذاكرة */
    if (NATIVE.available) { fetch(bridgeBase() + '/api/mem?emb=1').then(function (r) { return r.json(); }).then(function (j) { if (j && typeof j.count === 'number' && j.count !== MEMINFO.count) { MEMINFO.count = j.count; render(); } }).catch(function () {}); }
    return '<div class="card"><h3>ذاكرة ليل</h3><p class="small">كل اللي بيتقال في الشات بيتخزن هنا على جهازك، والبحث بيلاقيه في أقل من ثانية. ' + memN + ' مدخل.</p>' +
      '<input class="search" id="mem-q" placeholder="دوّر في كل اللي اتكلمنا فيه…" value="' + esc(memQuery) + '">' +
      '<div class="row"><button class="mini" data-act="mem-add-open">أضف معلومة تحفظها</button><button class="mini" data-act="mem-backup">نسخة احتياطية</button><button class="mini" data-act="mem-backups">الاستعادة</button></div>' +
      '<div id="mem-backup-out" class="small" style="margin-top:6px"></div>' +
      '<div id="mem-add" hidden style="margin-top:8px"><textarea class="big" id="mem-new" placeholder="مثال: بحب الردود القصيرة. مشروعي الجديد اسمه كذا."></textarea>' +
      '<button class="mini gold" style="margin-top:8px" data-act="mem-add">احفظ</button></div></div>' +
      (res.length ? res.map(m => '<div class="memrow" data-act="mem-open" data-ref="' + esc(m.ref) + '">' + highlight(m.text, memQuery) +
        '<small>' + new Date(m.ts).toLocaleString('ar-EG') + ' · ' + (m.source === 'note' ? 'معلومة محفوظة' : 'من محادثة') + '</small></div>').join('')
        : '<div class="empty-mini">' + (memQuery ? 'مفيش نتائج.' : 'الذاكرة فاضية — ابدأ تتكلم وهتتملى لوحدها.') + '</div>');
  }
  function highlight(text, q) {
    let out = esc(String(text).replace(/\*\*/g, '').replace(/`/g, '').slice(0, 500));
    String(q || '').split(/\s+/).filter(x => x.length > 1).forEach(term => {
      out = out.replace(new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi'), '<mark>$1</mark>');
    });
    return out;
  }

  function skillsHTML() {
    const list = SKILLS.filter(s => !skillQuery || (s.t + ' ' + s.d + ' ' + s.p).toLowerCase().includes(skillQuery.toLowerCase()));
    return '<div class="card"><h3>مكتبة المهارات<span class="st">' + SKILLS.length + ' مهارة</span></h3>' +
      '<p class="small">اختار اللي ينفعك وفعّلها، وهتتضاف لتعليمات ليل على طول. لو سبتها فاضية، ليل هيختار المهارة المناسبة لوحده.</p>' +
      '<input class="search" id="skill-q" placeholder="دوّر على مهارة…" value="' + esc(skillQuery) + '">' +
      '<div class="row-inline"><span class="badge on">مفعّل: ' + S.activeSkills.length + '</span><button class="mini" data-act="skill-clear">مسح الاختيار</button></div></div>' +
      list.map(s => '<div class="skill' + (S.activeSkills.includes(s.n) ? ' sel' : '') + '" data-act="skill-toggle" data-n="' + s.n + '">' +
        '<div class="st"><b>' + esc(s.t) + '</b><span class="dom">' + esc(s.d) + '</span></div><p style="display:block">' + esc(s.p) + '</p></div>').join('');
  }



  function moreHTML() {
    const li = LOCAL.info();
    const st = li.loaded ? '<span class="st done">محمّل: ' + esc(li.model.split('-').slice(0,3).join('-')) + '</span>' : '<span class="st">مش محمّل</span>';
    const rows = [
      ['catalog','كتالوج النماذج والأدوات','كل اللي كتبته، وحالة كل واحد الحقيقية'],
      ['profile','اللي عارفه عنك','ملفك الشخصي — مبني من كلامك، على جهازك بس'],
      ['learned','اتعلمت','القواعد والمهارات اللي اتعلمتها من شغلك']
    ];
    if (isDesktop()) rows.push(['browser','المتصفح','افتح صفحة واقراها على الكمبيوتر']);
    rows.push(['settings','الإعدادات','المزوّدين، المفاتيح، المحرك المحلي، البيانات']);
    rows.push(['security','الأمان','فحص جهازك، تحليل لوغات، مراجعة كود، أدوات']);
    rows.push(['train','تدريب نسخة خاصة','ليل بأسلوبك — تصدير بياناتك وخطوات Colab']);
    rows.push(['files','أدوات الملفات','اقرا واكتب ودوّر في مجلد على جهازك']);
    rows.push(['firstrun','أول تشغيل والقياس','نزّل موديل، شغّله، واقيس أرقامه']);
    rows.push(['about','عن ليل','الموديل الشغال، سرعته المقاسة، وإن كل حاجة محلية']);
    rows.push(['limits','القيود','كل قيد وحالته، ومفتاح «وصول كامل»']);
    return '<div class="card"><h3>المحرك المحلي' + st + '</h3>' +
      '<p class="small">نموذج ذكاء بيشتغل جوه التطبيق على جهازك — من غير مفتاح ولا كريديت ولا إنترنت بعد أول تحميل.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="nav" data-view="settings">إدارة المحرك</button></div></div>' +
      rows.map(r => '<div class="card" data-act="nav" data-view="' + r[0] + '" style="cursor:pointer"><h3>' + r[1] + '</h3><p class="small">' + r[2] + '</p></div>').join('');
  }

  function profileHTML() {
    const sec = (key, title, arr) => (arr && arr.length) ? '<div class="card"><h3>' + title + '</h3>' +
      arr.map((x, i) => '<div class="prow"><span>' + esc(x) + '</span><button data-pdel="' + key + ':' + i + '" aria-label="امسح">×</button></div>').join('') + '</div>' : '';
    return '<div class="card"><h3>ده اللي عارفه عنك<span class="st">محلي · على جهازك</span></h3>' +
      '<p class="small">ليل بيبني ده من كلامك معاه، ومش بيطلع من جهازك أبداً. شيل أي سطر مش عاجبك، أو امسحه كله.</p>' +
      '<div class="row" style="margin-top:8px"><input id="p-add" placeholder="ضيف حاجة عنك…"><button class="mini gold" data-act="p-add">ضيف</button></div></div>' +
      '<div class="card"><h3>الاسم</h3><div class="prow"><span>' + esc(profile.name || '—') + '</span></div></div>' +
      sec('about', 'عنه', profile.about) + sec('projects', 'مشاريعه', profile.projects) +
      sec('likes', 'بيفضّل', profile.likes) + sec('notes', 'ليل لاحظ', profile.notes) +
      '<div class="card"><button class="mini" data-act="p-clear">امسح الملف كله</button>' +
      '<p class="small" style="margin-top:6px">بيمسح كل اللي ليل عارفه عنك. المحادثات والذاكرة مش بتتمسح.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="nav" data-view="more">رجوع</button></div></div>';
  }

  function catalogHTML() {
    const filters = [['all','الكل'],['local','محلي مجاني'],['key','مجاني بمفتاح'],['paid','مدفوع']];
    const match = it => (catalogFilter === 'all' || it.st === catalogFilter) &&
      (!catalogQuery || it.n.toLowerCase().includes(catalogQuery.toLowerCase()));
    const label = { local:'محلي مجاني', key:'مجاني بمفتاح', paid:'مدفوع' };
    const total = CATALOG.reduce((a, s) => a + s.items.length, 0);
    const shown = CATALOG.reduce((a, s) => a + s.items.filter(match).length, 0);
    return '<div class="card"><h3>كتالوج النماذج والأدوات<span class="st">' + shown + ' / ' + total + '</span></h3>' +
      '<p class="small">الحالة الحقيقية لكل واحد. «مدفوع» معناها إنها محتاجة فلوس — مش هقول متاح وأنا عارف إنه لأ. كل اسم أحمر مكتوب جنبه ليه، وفيه طريق تاني ولا لأ.</p>' +
      '<input class="search" id="cat-q" placeholder="دوّر بالاسم…" value="' + esc(catalogQuery) + '">' +
      '<div class="chips">' + filters.map(f => '<button class="chip' + (catalogFilter === f[0] ? ' on' : '') + '" data-act="cat-filter" data-v="' + f[0] + '">' + f[1] + '</button>').join('') + '</div>' +
      '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="check-all">افحص الكل</button>' +
      (checks ? '<span class="badge on">🟢 ' + checks.summary.green + '</span><span class="badge warn">🟡 ' + checks.summary.yellow + '</span><span class="badge">🔴 ' + checks.summary.red + '</span>' : '<span class="small">لسه مفيش فحص</span>') +
      '</div>' + (checks ? '<p class="small" style="margin-top:6px">آخر فحص: ' + new Date(checks.at).toLocaleString('ar-EG') + '</p>' : '') + '</div>' +
      CATALOG.map(sec => {
        const items = sec.items.filter(match);
        if (!items.length) return '';
        return '<div class="card"><h3>' + esc(sec.s) + '</h3>' + items.map(it => {
          const ck = checks && checks.items[sec.s + '|' + it.n];
          const dot = ck ? (ck[0] === 'green' ? '🟢' : ck[0] === 'yellow' ? '🟡' : '🔴') : '⚪';
          return '<div style="padding:7px 0;border-bottom:1px solid var(--line)"><div class="row-inline"><b style="font-size:13px">' + dot + ' ' + esc(it.n) + '</b>' +
          '<span class="badge ' + (it.st === 'local' ? 'on' : it.st === 'key' ? 'warn' : '') + '">' + label[it.st] + '</span></div>' +
          (it.st === 'paid' && WHY[it.n]
            ? '<div class="small" style="margin-top:2px"><b style="color:var(--danger)">ليه:</b> ' + esc(WHY[it.n].w) + (ck ? ' — ' + esc(ck[1]) : '') +
              '<br><b style="color:var(--ok)">الطريق التاني:</b> ' + esc(WHY[it.n].a) + '</div>'
            : '<div class="small" style="margin-top:2px">' + esc(it.note) + (ck ? ' — ' + esc(ck[1]) : '') + '</div>') +
          '</div>';
        }).join('') + '</div>';
      }).join('');
  }

  function learnedHTML() {
    const hist = [];
    chats.forEach(c => c.msgs.forEach(m => { if (m.role === 'user') hist.push(m.content); }));
    tasks.forEach(t => hist.push(t.prompt));
    const sugg = LEARN.suggestSkills(hist, SKILLS.concat(S.learnedSkills || []));
    return '<div class="card"><h3>اتعلمت<span class="st">' + rules.length + ' قاعدة</span></h3>' +
      '<p class="small">لما تصحح رد («لأ مش كده» أو من زر «صحّح»)، التصحيح بيتحول قاعدة ثابتة وليل بيطبّقها بعد كده لوحده. تقدر تمسح أي حاجة.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="rule-add">أضف قاعدة بنفسك</button>' +
      '<button class="mini" data-act="leil-export">تصدير كل حاجة (JSON)</button>' +
      '<button class="mini" data-act="leil-import">استيراد ملف</button></div>' +
      '<p class="small" style="margin-top:6px">التصدير بيطلع المحادثات والذاكرة والقواعد في ملف واحد تقدر تفتحه على جهاز تاني.</p></div>' +
      (rules.length ? rules.map(r => '<div class="card"><h3>قاعدة<span class="st">' + new Date(r.ts).toLocaleDateString('ar-EG') + '</span></h3>' +
        '<p>' + esc(r.right) + '</p>' + (r.active === false ? '<div class="small" style="margin-top:4px;color:var(--danger)">' + esc(r.off || 'متوقفة') + '</div>' : '') + (r.source ? '<div class="small" style="margin-top:4px">' + esc(r.source) + '</div>' : '') +
        '<div class="small" style="margin-top:4px">اتطبقت ' + (r.uses || 0) + ' مرة' + (r.active === false ? ' · موقوفة مؤقتًا' : '') + '</div>' +
        '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="rule-toggle" data-id="' + r.id + '">' + (r.active === false ? 'شغّلها' : 'وقّفها مؤقتًا') + '</button>' +
        '<button class="mini" data-act="rule-edit" data-id="' + r.id + '">عدّل</button>' +
        '<button class="mini" data-act="rule-del" data-id="' + r.id + '">امسح</button></div></div>').join('')
        : '<div class="empty-mini">لسه مفيش قواعد. صحّح رد وليل هيتعلم.</div>') +
      '<div class="card"><h3>مهارات اتعلمتها</h3>' + ((S.learnedSkills && S.learnedSkills.length) ? S.learnedSkills.map(x =>
        '<div style="padding:7px 0;border-bottom:1px solid var(--line)"><b style="font-size:13px">' + esc(x.title) + '</b>' +
        '<div class="small">' + esc(x.prompt) + '</div><button class="mini" style="margin-top:6px" data-act="lskill-del" data-id="' + x.id + '">امسح</button></div>').join('')
        : '<p class="small">لسه مفيش. لما نفس النوع من الطلبات يتكرر ٣ مرات، ليل هيقترح مهارة.</p>') + '</div>' +
      (sugg.length ? '<div class="card"><h3>اقتراحات من شغلك</h3>' + sugg.map(s2 =>
        '<div style="padding:7px 0;border-bottom:1px solid var(--line)"><b style="font-size:13px">' + esc(s2.title) + '</b>' +
        '<div class="small">اتكررت ' + s2.count + ' مرات</div>' +
        '<button class="mini gold" style="margin-top:6px" data-act="lskill-add" data-id="' + esc(s2.id) + '" data-title="' + esc(s2.title) + '" data-prompt="' + esc(s2.prompt) + '">أضفها للمهارات</button></div>').join('') + '</div>' : '');
  }

  function browserHTML() {
    if (!isDesktop()) {
      return '<div class="card"><h3>المتصفح<span class="st">محتاج كمبيوتر</span></h3>' +
        '<p class="small">المتصفح بيفتح صفحات حقيقية على جهازك عن طريق سكربت صغير، فبيشتغل على الكمبيوتر بس. على الموبايل ليل بيقرا اللينك ويجاوب من غير متصفح.</p>' +
        '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="nav" data-view="more">رجوع</button></div></div>';
    }
    return '<div class="card"><h3>نسخة الكمبيوتر<span class="st">دوسة واحدة</span></h3>' +
      '<p class="small">نزّل الحزمة، فك ضغطها، ودوس <b>start.bat</b> على ويندوز أو <b>start.command</b> على ماك. هيشتغل لوحده ويفتح التطبيق.</p>' +
      '<a class="mini gold" href="https://leil-ai.surge.sh/leil-desktop.zip" download style="display:inline-block;text-decoration:none;margin-top:8px">نزّل الحزمة (zip)</a></div>' +
      '<div class="card"><h3>متصفح ليل<span class="st">على الكمبيوتر</span></h3>' +
      '<p class="small">افتح أي صفحة، اقرا نصها، شوفها صورة، أو دوس على زر فيها. بيشتغل عن طريق سكربت صغير على جهازك (مفيش أي حاجة بتتبعت لسيرفر).</p>' +
      '<input class="search" id="browser-url" placeholder="https://example.com" value="' + esc(browserUrl) + '">' +
      '<div class="row-inline"><button class="mini gold" data-act="br-read">اقرا الصفحة</button>' +
      '<button class="mini" data-act="br-shot">صوّرها</button>' +
      '<button class="mini" data-act="br-click">دوس على</button>' +
      '<input id="browser-arg" placeholder="نص الزر أو اللينك" style="flex:1;min-width:120px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px"></div>' +
      '<p class="small" style="margin-top:10px;direction:ltr;text-align:left">bridge: <code>' + esc(S.bridgeUrl || '') + '</code> · run: <code>node bridge/server.js</code></p></div>' +
      '<div id="br-out">' + (browserOut || '<div class="empty-mini">لسه محصلش حاجة.</div>') + '</div>';
  }
  async function bridgeCall(params) {
    const base = (S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, '');
    const url = base + '/api/browse?' + new URLSearchParams(params).toString();
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      return j;
    } finally { clearTimeout(t); }
  }
  async function runBridge(action) {
    const u = ($('#browser-url') || {}).value || browserUrl;
    browserUrl = u;
    const arg = ($('#browser-arg') || {}).value || '';
    browserOut = '<div class="empty-mini">بشتغل…</div>'; render();
    try {
      const j = await bridgeCall(Object.assign({ url: u, action }, action === 'click' ? { arg } : {}));
      if (j.screenshot) browserOut = '<div class="card"><img class="gen" src="' + esc(j.screenshot) + '" alt="صفحة"></div>';
      else if (j.text !== undefined) browserOut = '<div class="card"><h3>' + esc(j.title || '') + '</h3><p class="small" style="direction:ltr;text-align:left">' + esc(j.url || '') + '</p><div class="out page-text">' + esc(j.text || '') + '</div></div>';
      else browserOut = '<div class="card"><p>' + esc(JSON.stringify(j)) + '</p></div>';
    } catch (e) {
      browserOut = '<div class="notice err"><b>مفيش اتصال بالسكربت.</b> شغّل <code>node bridge/server.js</code> على الكمبيوتر، وبعدها افتح <code>' + esc(S.bridgeUrl) + '</code>. (' + esc(String(e.message || e).slice(0, 80)) + ')</div>';
    }
    render();
  }


  /* ---------- معالج الإعداد ---------- */
  const WIZ_STEPS = [
    { id:'gemini', gain:'أسهل وأقوى مجاني: شات + صور', page:'https://aistudio.google.com/apikey',
      how:'سجّل بحساب Google، دوس «Create API key»، وانسخ المفتاح اللي بيبدأ بـ AIza.' },
    { id:'groq', gain:'أسرع رد في المجموعة + تحويل الصوت لنص (Whisper)', page:'https://console.groq.com/keys',
      how:'سجّل بحساب Google، دوس «Create API Key»، وانسخ اللي بيبدأ بـ gsk_.' },
    { id:'openrouter', gain:'عشرات الموديلات المجانية (:free) في مكان واحد', page:'https://openrouter.ai/keys',
      how:'سجّل، دوس «Create Key»، وانسخ اللي بيبدأ بـ sk-or-.' },
    { id:'together', gain:'موديلات مفتوحة مجانية بحدود', page:'https://api.together.ai/settings/api-keys',
      how:'سجّل، افتح Settings ← API Keys، دوس «Create key»، وانسخ المفتاح.' },
    { id:'huggingface', gain:'Inference Providers بكريدت مجاني شهري', page:'https://huggingface.co/settings/tokens',
      how:'سجّل، Tokens ← «New token» نوع Read، وانسخ اللي بيبدأ بـ hf_.' },
    { id:'nvidia', gain:'كريدت مجاني عند التسجيل', page:'https://build.nvidia.com',
      how:'سجّل، افتح أي موديل، دوس «Get API Key»، وانسخ اللي بيبدأ بـ nvapi-.' },
    { id:'mistral', gain:'طبقة مجانية (بتطلب تأكيد رقم)', page:'https://console.mistral.ai/api-keys',
      how:'سجّل، API Keys ← «Create new key»، وانسخ المفتاح.' }
  ];
  let wiz = { step: 0, result: {}, _t: null };

  /* في الوضع السيادي الخطوة الأولى إجبارية: الموديل المحلي. المفاتيح بعدها واختيارية. */
  function wizSteps() {
    return S.sovereign ? [{ id: 'local', local: true }].concat(WIZ_STEPS) : WIZ_STEPS.slice();
  }
  function wizStepDone(st) {
    if (st.local) return !!LOCAL.isLoaded();
    const c = S.providers[st.id] || {}, r = wiz.result[st.id];
    return !!(c.key && r && r.ok);
  }
  function wizDoneCount() {
    return wizSteps().filter(wizStepDone).length;
  }
  function maskKey(k) { const s = String(k || ''); return s.length > 8 ? '••••••' + s.slice(-4) : '••••••'; }
  function setWizStatus(id, text, cls) {
    const el = document.getElementById('wiz-status-' + id);
    if (el) { el.textContent = text; el.className = 'small' + (cls ? ' wiz-' + cls : ''); }
  }
  function wizVerify(id, key) {
    const p = E.PROVIDERS.find(x => x.id === id);
    if (!p) return;
    setWizStatus(id, 'بيفحص المفتاح…');
    E.verify(p, key, S.bridgeUrl).then(r => {
      wiz.result[id] = r;
      setWizStatus(id, r.ok ? ('✅ المفتاح شغال — اتأكدت منه دلوقتي' + (r.models ? ' (' + r.models + ' موديل)' : '')) : ('❌ ' + (r.why || 'مش شغال')), r.ok ? 'ok' : 'err');
      const b = document.getElementById('wiz-next-' + id);
      if (b && r.ok) b.classList.add('gold');
    }).catch(() => setWizStatus(id, '❌ مش قادر أتأكد — جرّب تاني', 'err'));
  }

  function wizardHTML() {
    const steps = wizSteps();
    const total = steps.length;
    if (wiz.step >= total) {
      const n = wizDoneCount();
      const saved = WIZ_STEPS.filter(st => (S.providers[st.id] || {}).key).length;
      const caps = [];
      if ((S.providers.gemini || {}).key) caps.push('صور مجانية (Gemini image)');
      if ((S.providers.groq || {}).key) caps.push('تحويل صوت لنص (Whisper)');
      if (WIZ_STEPS.some(st => (S.providers[st.id] || {}).key)) caps.push('شات على أكتر من مزوّد + تبديل تلقائي');
      if (LOCAL.isLoaded()) caps.push('موديل محلي شغال على جهازك');
      return '<div class="card"><h3>خلصت<span class="st done">' + n + ' من ' + total + ' شغال</span></h3>' +
        '<p class="small">' + (n ? 'شغال عندك ' + n + ' مزوّد متأكد، وكسبت: ' + caps.join(' · ') + (saved > n ? ' — وفيه ' + (saved - n) + ' مفتاح محفوظ لسه محتاج تأكيد.' : '') : (saved ? 'فيه ' + saved + ' مفتاح محفوظ بس لسه محتاج تأكيد — افتح المعالج ودوس «حفظ وافحص».' : 'مفيش مزوّد اتأكد. ليل هيشتغل على Pollinations (بدون مفتاح، بحدود).')) + '</p>' +
        '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="wiz-done">ابدأ استخدم ليل</button>' +
        '<button class="mini" data-act="nav" data-view="settings">الإعدادات</button></div></div>' +
        '<div class="card"><h3>ترجع للمعالج امتى ما تحب</h3><p class="small">من الإعدادات ← «معالج الإعداد». أي مفتاح بتلزقه بيتفحص فوراً، ولو فشل بيقولك السبب بالعربي.</p></div>';
    }
    const st = steps[wiz.step], p = E.PROVIDERS.find(x => x.id === st.id) || {}, c = S.providers[st.id] || {};
    const r = wiz.result[st.id];
    const pct = Math.round(wiz.step / total * 100);
    if (st.local) {
      const ch = LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').find(x => x.id === (S.localChoice || 'fast')) || {};
      return '<div class="card"><h3>خطوة ١: الموديل المحلي<span class="st' + (LOCAL.isLoaded() ? ' done' : '') + '">' + (LOCAL.isLoaded() ? 'جاهز ✓' : 'الأساس') + '</span></h3>' +
        '<p class="small">دي الخطوة الوحيدة المطلوبة: موديل بيشتغل على جهازك، من غير مفتاح ولا حساب ولا شركة.</p>' +
        '<p class="small" style="color:var(--gold)"><b>' + esc(oneTimeLine(ch.size)) + '</b></p>' +
        '<div class="wiz-bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="row" style="margin-top:10px"><select id="local-choice" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px">' +
        LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').map(x => '<option value="' + x.id + '"' + (S.localChoice === x.id ? ' selected' : '') + '>' + x.label + ' · ' + x.size + '</option>').join('') + '</select>' +
        '<button class="mini gold" data-act="local-load">نزّل الموديل وشغّله</button></div>' +
        '<div id="local-bar" style="margin-top:10px;height:8px;background:var(--card2);border-radius:8px;overflow:hidden"><div style="height:100%;width:' + Math.min(100, Math.round((localState.progress || 0) * 100)) + '%;background:var(--gold)"></div></div>' +
        '<p class="small" style="margin-top:6px">' + esc(localState.text || (LOCAL.isLoaded() ? 'جاهز: ' + localState.model : 'مش محمّل')) + '</p>' +
        '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="wiz-next">' + (LOCAL.isLoaded() ? 'التالي' : 'بعد كده') + '</button>' +
        '<button class="mini" data-act="wiz-done">كمّل بعدين</button></div></div>' +
        '<div class="card"><h3>بعد كده<span class="st">اختياري</span></h3><p class="small">الخطوات اللي بعد دي كلها اختيارية وبتخرج عن الوضع السيادي — تقدر تتخطاها كلها وتفضل شغال محلي ١٠٠٪.</p></div>';
    }
    return '<div class="card"><h3>' + (S.sovereign ? 'خطوات اختيارية — بتخرج عن الوضع السيادي' : 'خلّي ليل يشتغل بأقصى قوة') + '<span class="st">خطوة ' + (wiz.step + 1) + ' من ' + total + '</span></h3>' +
      '<p class="small">' + (S.sovereign ? 'لو مش محتاجها دوس «تخطي» أو «كمّل بعدين» — ليل شغال من غيرها. أي مفتاح بتضيفه معناه إن كلامك ممكن يطلع لشركة بره.' : '٦ دقايق، خطوة لكل مزوّد. اللي مش عايزه دوس «تخطي».') + '</p>' +
      '<p class="small" style="color:var(--gold)"><b>' + esc(oneTimeLine((LOCAL.choices('cpu')[0] || {}).size)) + '</b> المحرك والموديل بينزلوا مرة واحدة على جهازك؛ بعدها الشات والملفات والذاكرة كلهم محليين، ومفيش كلمة بتطلع بره الجهاز.</p>' +
      '<div class="wiz-bar"><i style="width:' + pct + '%"></i></div></div>' +
      '<div class="card"><h3>' + esc(p.name || st.id) + '<span class="st' + (r && r.ok ? ' done' : '') + '">' + (r && r.ok ? 'شغال ✓' : 'لسه') + '</span></h3>' +
      '<p class="small">' + esc(st.gain) + '</p>' +
      '<div class="row-inline" style="margin-top:8px"><a class="mini gold" href="' + st.page + '" target="_blank" rel="noopener" style="text-decoration:none;display:inline-block">افتح صفحة المفاتيح</a></div>' +
      '<p class="small" style="margin-top:8px">' + esc(st.how) + '</p>' +
      '<div class="row" style="margin-top:8px"><input type="password" id="wiz-key-' + st.id + '" placeholder="الصق المفتاح هنا" autocomplete="off" spellcheck="false" autocapitalize="off" style="direction:ltr">' +
      '<button class="mini gold" data-act="wiz-save" data-id="' + st.id + '">حفظ وافحص</button></div>' +
      '<div class="small" id="wiz-status-' + st.id + '">' + (c.key ? (r && r.ok ? '✅ محفوظ ومتأكد' : 'محفوظ — دوس «حفظ وافحص» للتأكيد') : 'لسه مفيش مفتاح') + '</div>' +
      '<div class="row-inline" style="margin-top:12px"><button class="mini" data-act="wiz-prev">السابق</button>' +
      '<button class="mini" data-act="wiz-skip">تخطي</button>' +
      '<button class="mini' + (r && r.ok ? ' gold' : '') + '" id="wiz-next-' + st.id + '" data-act="wiz-next">التالي</button></div></div>' +
      '<div class="card"><p class="small">فيه مزوّدين كمان (Cerebras · SambaNova) في الإعدادات. مش لازم كلهم — ٢ أو ٣ كافيين.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="wiz-done">كمّل بعدين</button></div></div>';
  }

  function oneTimeLine(size) {
    return 'مرة واحدة بس: هننزّل المحرك والموديل (' + (size || '~400 ميجا') + '). بعد كده ليل بيشتغل للأبد من غير نت.';
  }

  /* سجل التغييرات على القيود: مين فتح/قفل إيه وامتى */
  function logLimit(key, from, to) {
    if (!Array.isArray(S.limitLog)) S.limitLog = [];
    S.limitLog.unshift({ key: key, from: from, to: to, at: Date.now() });
    if (S.limitLog.length > 60) S.limitLog.length = 60;
    saveSettings();
  }
  /* ---------- الأدوات الأمنية ---------- */
  let secState = { tab:'scan', host:'127.0.0.1', out:null, outTitle:'', busy:false, ask:null, lastTarget:'' };
  const SEC = () => window.LeilSecurity || { probePorts: async () => [], analyzeLog: () => ({}), reviewCode: () => [], extractIocs: () => ({}), caesarAll: () => [], jwtDecode: () => null, hashGuess: () => '', b64dec: t => t, b64enc: t => t, hexdec: t => t, rot13: t => t };
  function isLocalHost(h) {
    return /^(127\.|localhost$|::1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(h || '').trim());
  }
  function securityHTML() {
    const tabs = [['scan', 'فحص جهازك'], ['log', 'تحليل لوغ'], ['code', 'مراجعة كود'], ['tools', 'أدوات'], ['iocs', 'مؤشرات']];
    const head = '<div class="seg">' + tabs.map(t => '<button class="' + (secState.tab === t[0] ? 'on' : '') + '" data-act="sec-tab" data-v="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>';
    let body = '';
    if (secState.tab === 'scan') {
      body = '<div class="card"><h3>فحص منافذ جهاز<span class="st">محلي</span></h3>' +
        '<p class="small">بيفحص منافذ شائعة على الجهاز اللي بتكتبه. الافتراضي 127.0.0.1 (جهازك). للشبكة المحلية اكتب IP زي 192.168.1.1.</p>' +
        '<div class="row" style="margin-top:8px"><input id="sec-host" placeholder="127.0.0.1" value="' + esc(secState.host) + '" style="direction:ltr">' +
        '<button class="mini gold" data-act="sec-scan">' + (secState.busy ? 'بيفحص…' : 'افحص') + '</button></div>' +
        (secState.ask ? '<div class="card" style="margin-top:10px;border-color:var(--gold)"><p class="small"><b>ده نظامك أو عندك إذن مكتوب؟</b> (' + esc(secState.ask) + ')</p>' +
          '<div class="row-inline"><button class="mini gold" data-act="sec-consent" data-v="yes">عندي إذن</button><button class="mini" data-act="sec-consent" data-v="no">لأ</button></div></div>' : '') +
        (secState.out && secState.outTitle === 'scan' ? '<div style="margin-top:10px">' + secState.out + '</div>' : '') + '</div>';
    } else if (secState.tab === 'log') {
      body = '<div class="card"><h3>تحليل لوغ<span class="st">محلي</span></h3>' +
        '<p class="small">الصق أي لوغ (Apache/Nginx/SSH/تطبيق). بيطلع IPs، دومينات، إيميلات، هاشات، ومحاولات هجوم معروفة.</p>' +
        '<textarea class="big" id="sec-log" placeholder="الصق اللوغ هنا…"></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="mini gold" data-act="sec-log-run">حلّل</button></div>' +
        (secState.out && secState.outTitle === 'log' ? '<div style="margin-top:10px">' + secState.out + '</div>' : '') + '</div>';
    } else if (secState.tab === 'code') {
      body = '<div class="card"><h3>مراجعة كود<span class="st">محلي</span></h3>' +
        '<p class="small">الصق كود وهيدور على الأنماط الخطرة المعروفة (أسرار مكتوبة، eval، SQL بالسلاسل، XSS، تشفير ضعيف…).</p>' +
        '<textarea class="big" id="sec-code" placeholder="الصق الكود هنا…"></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="mini gold" data-act="sec-code-run">راجع</button></div>' +
        (secState.out && secState.outTitle === 'code' ? '<div style="margin-top:10px">' + secState.out + '</div>' : '') + '</div>';
    } else if (secState.tab === 'tools') {
      body = '<div class="card"><h3>أدوات<span class="st">محلي</span></h3>' +
        '<textarea class="big" id="sec-tool" placeholder="النص…"></textarea>' +
        '<div class="row-inline" style="margin-top:8px;flex-wrap:wrap">' +
        [['b64d','Base64 فك'],['b64e','Base64 ترميز'],['hex','Hex فك'],['rot','ROT13'],['caesar','كل إزاحات قيصر'],['jwt','فك JWT'],['hash','نوع الهاش']]
          .map(x => '<button class="mini" data-act="sec-tool" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>' +
        (secState.out && secState.outTitle === 'tools' ? '<div style="margin-top:10px">' + secState.out + '</div>' : '') + '</div>';
    } else {
      body = '<div class="card"><h3>مؤشرات (IOC)<span class="st">محلي</span></h3>' +
        '<textarea class="big" id="sec-ioc" placeholder="الصق نص/تقرير…"></textarea>' +
        '<div class="row" style="margin-top:8px"><button class="mini gold" data-act="sec-ioc-run">استخرج</button></div>' +
        (secState.out && secState.outTitle === 'iocs' ? '<div style="margin-top:10px">' + secState.out + '</div>' : '') + '</div>';
    }
    const cons = (S.secConsent || []).slice(0, 6);
    return head + body +
      '<div class="card"><h3>سجل الأهداف<span class="st">' + (S.secConsent || []).length + '</span></h3>' +
      '<p class="small">كل هدف خارجي بيسألك مرة: «ده نظامك أو عندك إذن مكتوب؟» والجواب بيتسجل هنا — مش رفض، تسجيل.</p>' +
      (cons.length ? cons.map(c => '<div class="prow"><span>' + esc(c.target) + ' — ' + esc(c.answer) + '</span><i class="small">' + new Date(c.at).toLocaleString('ar-EG') + '</i></div>').join('') : '<p class="small">مفيش أهداف خارجية لسه.</p>') +
      '</div>';
  }
  function secOut(html, title) { secState.out = html; secState.outTitle = title; render(); }
  function secList(title, arr) {
    if (!arr || !arr.length) return '<p class="small">' + esc(title) + ': مفيش</p>';
    return '<p class="small"><b>' + esc(title) + '</b> (' + arr.length + ')</p><div style="max-height:180px;overflow:auto;direction:ltr;text-align:left" class="small">' +
      arr.map(x => '<div>' + esc(Array.isArray(x) ? x[0] + ' ×' + x[1] : x) + '</div>').join('') + '</div>';
  }

  /* ---------- wllama: GGUF جوه المتصفح ---------- */
  const WA = () => window.LeilWllama || null;
  /* «فيه محلي» = محرك الكمبيوتر الأصلي كمان، مش wllama بس */
  const anyLocal = () => !!((window.LeilWllama && window.LeilWllama.isLoaded()) || LOCAL.isLoaded() || (typeof NATIVE !== 'undefined' && NATIVE.ready));
  let waState = { threads: (navigator.hardwareConcurrency || 2), ctx: 2048, gpu: false, gpuChecked: false };
  function wllamaHTML() {
    const w = WA();
    const st = w ? w.status() : { loaded:false, loading:false, text:'', model:'', progress:0 };
    return '<div class="card"><h3>GGUF في المتصفح (wllama)<span class="st' + (st.loaded ? ' done' : '') + '">' + (st.loaded ? 'محمّل' : 'مش محمّل') + '</span></h3>' +
      '<p class="small">بيشغّل ملف GGUF جوه المتصفح من غير أي سيرفر — llama.cpp مبني على WASM. ينفع للموديلات الصغيرة (٠.٥B–١.٥B)؛ الأكبر من كده بطيء على المتصفح.</p>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">الأنوية</label><input id="wa-threads" type="number" min="1" max="8" value="' + esc(String(waState.threads)) + '" style="width:80px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">طول السياق (توكن)</label><input id="wa-ctx" type="number" min="256" max="8192" value="' + esc(String(waState.ctx)) + '" style="width:100px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="switch" style="margin-top:8px"><div><b>استخدم WebGPU</b><small>أسرع لو الكارت بيدعمه — ولو رمى خطأ بيرجع للمعالج لوحده</small></div><button class="tog' + (waState.gpu ? ' on' : '') + '" data-act="wa-gpu"></button></div>' +
      (function () {
        const g = (WA() && WA().gpu) ? WA().gpu() : { checked:false };
        if (!g.checked) return '<p class="small">بنتأكد من WebGPU…</p>';
        return '<p class="small">' + (g.available ? ('WebGPU متاح' + (g.vendor ? ' · ' + esc(g.vendor) : '') + (g.arch ? ' / ' + esc(g.arch) : '') + ' — جرّبه، ولو فشل هيرجع CPU تلقائي') : ('WebGPU مش متاح هنا — ' + esc(g.err || 'مفيش adapter') + ' · بيشتغل على المعالج')) + '</p>';
      })() +
      '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="wa-demo">نزّل موديل تجريبي (Qwen2.5 0.5B · ٤٦٨ ميجا)</button>' +
      '<button class="mini" data-act="wa-unload">فك الموديل</button></div>' +
      '<div id="wa-bar" style="margin-top:10px;height:8px;background:var(--card2);border-radius:8px;overflow:hidden"><div style="height:100%;width:' + Math.min(100, Math.round((st.progress || 0) * 100)) + '%;background:var(--gold)"></div></div>' +
      '<p class="small" style="margin-top:6px" id="wa-status">' + esc(st.text || (st.loaded ? 'جاهز: ' + st.model : 'مش محمّل')) + '</p>' +
      '<p class="small">الموديلات اللي في «موديلاتي» تحت — كل واحد فيه زرار «شغّله» بيشغّله هنا.</p></div>';
  }
  /* ---------- محرك الكمبيوتر: llama.cpp أصلي على الجسر ---------- */
  let NATIVE = { checked:false, available:false, ready:false, model:'', rssMB:null, err:'', lastTokens:0, tps:0 };
  function bridgeBase() { return String(S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, ''); }
  async function probeNative() {
    const ctl = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(2000) : undefined;
    try {
      const r = await fetch(bridgeBase() + '/api/llm?ping', { signal: ctl });
      const j = await r.json();
      const sv = j.server || {};
      NATIVE = { checked:true, available: !!j.available, ready: !!sv.ready, state: sv.state || 'OFF', model: sv.model || (j.model ? String(j.model).split('/').pop() : ''), rssMB: sv.rssMB || null, err: sv.err || '', lastTokens: NATIVE.lastTokens || 0, tps: NATIVE.tps || 0, models: j.models || [], sys: j.sys || null,
        modelFiles: j.modelFiles || [], diskFreeGB: j.diskFreeGB || null, loadMs: sv.loadMs || 0, restarts: sv.restarts || 0, ctx: sv.ctx || 0, download: j.download || null };
    } catch (e) {
      NATIVE = { checked:true, available:false, ready:false, state:'OFF', model:'', rssMB:null, err:'الجسر مش شغال', lastTokens:0, tps:0, models:[], sys:null, modelFiles:[], diskFreeGB:null, loadMs:0, restarts:0, download:null };
    }
    if (view === 'settings') render();
    if (!VAULT.ready && NATIVE.available) { try { await vaultLoad(); } catch (e) {} }
    return NATIVE;
  }
  /* ستريم من llama-server عبر الجسر: الرد بيظهر حرف بحرف، وبيرجع أرقام القياس كمان */
  async function nativeChatRaw(system, hist, onToken, effort, maxTok) {
    /* قالب Jais 3 بيرفض رسالة مساعد من غير حقل تفكير — فبنبعت reasoning_content فاضي */
    const isJais = /jais/i.test(NATIVE.model || '');
    const messages = [{ role:'system', content: String(system || '') }].concat((hist || []).map(function (m) {
      if (m.role !== 'assistant') return { role:'user', content: String(m.content || '') };
      const o = { role:'assistant', content: String(m.content || '') };
      if (isJais) o.reasoning_content = '';
      return o;
    }));
    const t0 = Date.now();
    const eff = effort || S.reasoning || 'low';
    const cap = Number(maxTok) || (isJais ? (eff === 'high' ? 1400 : eff === 'medium' ? 1100 : 900) : Math.max(64, Math.min(2048, S.maxTokens || 600)));
    const payload = { messages: messages, max_tokens: cap, temperature: 0.7, top_p: 0.9, repeat_penalty: 1.1 };
    /* Jais 3 بيفكر قبل ما يرد: «خفيف» = رد فوري، «عميق» = يفكر أطول للأسئلة الصعبة */
    if (isJais) payload.chat_template_kwargs = { reasoning_effort: eff };
    const r = await fetch(bridgeBase() + '/api/llm/chat', {
      method:'POST', headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok || !r.body) throw new Error('الجسر رفض: HTTP ' + r.status);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '', content = '', reasoning = '', usage = null, err = '', firstMs = 0;
    while (true) {
      const rd = await reader.read();
      if (rd.done) break;
      buf += dec.decode(rd.value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const ln of lines) {
        const t = ln.trim();
        if (t.indexOf('data:') !== 0) continue;
        const d = t.slice(5).trim();
        if (!d || d === '[DONE]') continue;
        let j; try { j = JSON.parse(d); } catch (e) { continue; }
        if (j.error) { err = j.error; continue; }
        const dl = ((j.choices || [{}])[0] || {}).delta || {};
        if (dl.content) { if (!firstMs) firstMs = Date.now() - t0; content += dl.content; if (onToken) onToken(dl.content, content); }
        else if (dl.reasoning_content && !content) { reasoning += dl.reasoning_content; if (onToken) onToken('', 'بيفكر…'); }
        if (j.usage) usage = j.usage;
      }
    }
    if (err && !content) throw new Error(err);
    /* ستريم قطع من غير ولا حرف = الجسر وقع أو الموديل اتقتل — لازم نعتبرها فشل ونرجع للمحلي */
    if (!content.trim() && reasoning.trim()) content = reasoning.trim();
    if (!content.trim()) throw new Error('الجسر قطع الرد من غير نص');
    const toks = (usage && usage.completion_tokens) || 0;
    const secs = Math.max(0.3, (Date.now() - t0 - firstMs) / 1000);
    const out = cleanReply(content);
    return { content: out, tokens: toks, ms: Date.now() - t0, firstMs: firstMs, tps: toks ? Math.round((toks / secs) * 10) / 10 : 0 };
  }
  async function nativeChat(system, hist, onToken) {
    const r = await nativeChatRaw(system, hist, onToken);
    NATIVE.lastTokens = r.tokens; NATIVE.tps = r.tps; NATIVE.lastFirstMs = r.firstMs;
    return r.content;
  }

  /* ذاكرة SQLite في الجسر — مستقلة عن المحرك: نفس الذاكرة لو الموديل اتغير */
  let MEMINFO = { count: 0, lastRetrieved: 0 };
  async function memContext(text) {
    if (!NATIVE.available) return '';
    try {
      const ctl = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(2500) : undefined;
      const capM = (window.LeilAgent && window.LeilAgent.isComplex(String(text || ''))) ? 1800 : (S.memMax || 600);
      const r = await fetch(bridgeBase() + '/api/mem?max=' + capM + '&q=' + encodeURIComponent(String(text || '').slice(0, 200)), { signal: ctl });
      const j = await r.json();
      MEMINFO.count = j.count || 0; MEMINFO.lastRetrieved = j.chars || 0;
      if (!j.items || !j.items.length) { MEMINFO.last = []; return ''; }
      /* كل ذكرى بتتحقن بمصدرها وتاريخها — والموديل بيتشجّع يقولهم لو سأله المستخدم */
      MEMINFO.last = j.items.map(function (it) { return { source: it.source || '', date: it.date || '', how: it.how || '', text: String(it.text).slice(0, 120) }; });
      return 'ذكريات ذات صلة من ذاكرة ليل على جهازك (كل واحدة بمصدرها وتاريخها — لو استخدمت معلومة منهم قول مصدرها):\n' +
        j.items.map(function (it) { return '- [' + (it.source || 'محادثة') + (it.date ? ' — ' + it.date : '') + '] ' + String(it.text).replace(/\s+/g, ' ').slice(0, 220); }).join('\n');
    } catch (e) { return ''; }
  }
  function memSave(text, role, chat) {
    if (!NATIVE.available) return;
    const t = String(text || '').trim();
    if (t.length < 12) return;
    try {
      fetch(bridgeBase() + '/api/mem', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ text: t.slice(0, 2000), role: role, chat: chat || '' }) }).catch(function () {});
    } catch (e) {}
  }

  /* تنضيف الرد: منع المقدمات الفارغة وتنظيم المسافات */
  /* ---------- الوكيل: مراجعة ذاتية + خطوات + أدوات (كل ده في نفس الرد) ---------- */
  let AG = { pending: null, state: null };
  function agConfirm(req) {
    return new Promise(function (res) {
      AG.pending = res;
      const b = document.querySelector('#typing .bubble') || document.querySelector('.msg.bot:last-child .bubble');
      if (b) b.innerHTML = '<div class="ag-confirm"><b>الموديل عايز يشغّل كود</b>' +
        '<pre>' + esc(String(req.code || '')) + '</pre>' +
        '<div class="row-inline"><button class="mini gold" data-act="ag-yes">شغّله</button><button class="mini" data-act="ag-no">متشغّلش</button></div></div>';
    });
  }
  function agPaint(e, bubble, pill) {
    const st = AG.state;
    if (!st || !bubble) return;
    if (e.t === 'plan') st.plan = e.steps || [];
    else if (e.t === 'step') { st.steps[e.i] = e.state; if (e.text) st.stepText[e.i] = e.text; }
    else if (e.t === 'tool') {
      if (e.state === 'run') st.tools.push({ name: e.name, state: 'run', args: e.args });
      else {
        const i = st.tools.findIndex(function (x) { return x.name === e.name && x.state === 'run'; });
        if (i >= 0) { st.tools[i].state = e.state; st.tools[i].out = e.out || ''; }
        else st.tools.push({ name: e.name, state: e.state, args: e.args, out: e.out || '' });
      }
    }
    else if (e.t === 'phase') st.phase = e.name;
    else if (e.t === 'token') st.text = e.acc || st.text;
    else if (e.t === 'final') st.text = e.text || st.text;
    let h = '';
    if (st.plan && st.plan.length) {
      h += '<div class="ag-plan">' + st.plan.map(function (x, i) {
        const s2 = st.steps[i];
        return '<div class="ag-step ' + (s2 === 'done' ? 'done' : s2 === 'run' ? 'run' : '') + '">' + (s2 === 'done' ? '✓' : s2 === 'run' ? '…' : '•') + ' ' + esc(x) + '</div>';
      }).join('') + '</div>';
    }
    if (st.tools && st.tools.length) {
      h += '<div class="ag-tools">' + st.tools.map(function (t) {
        return '<span class="ag-tool ' + (t.state === 'ok' ? 'ok' : t.state === 'err' ? 'err' : '') + '">' + esc(t.name) + (t.state === 'ok' ? ' ✓' : t.state === 'err' ? ' ✗' : '…') + '</span>';
      }).join('') + '</div>';
    }
    const ph = st.phase === 'plan' ? 'بيفكّر في خطة…' : st.phase === 'review' ? 'بيراجع رده…' : st.phase === 'final' ? 'بيصلّح رده…' : 'بيكتب…';
    h += '<div class="ag-live">' + (st.text ? md(st.text) : esc(ph)) + '</div>' +
      '<div class="meta"><span class="pill">' + ph + '</span></div>';
    bubble.innerHTML = h;
    if (pill) pill.textContent = ph;
    window.scrollTo({ top: document.body.scrollHeight });
  }
  function thinkHTML(t) {
    if (!t) return '';
    const h = [];
    h.push('<div class="ag-sec"><b>الخطة</b>' + ((t.plan && t.plan.length) ? '<ol>' + t.plan.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>' : '<p class="small">سؤال مباشر — من غير خطة.</p>') + '</div>');
    if (t.tools && t.tools.length) {
      h.push('<div class="ag-sec"><b>الأدوات</b>' + t.tools.map(function (x) {
        return '<div class="ag-tool-row">' + (x.ok ? '✓' : '✗') + ' <b>' + esc(x.name) + '</b> <code>' + esc(JSON.stringify(x.args || {}).slice(0, 120)) + '</code>' +
          (x.out ? '<pre>' + esc(String(x.out).slice(0, 400)) + '</pre>' : '') + '</div>';
      }).join('') + '</div>');
    }
    h.push('<div class="ag-sec"><b>المسودة قبل المراجعة</b><div class="ag-pre">' + esc(t.draft || '') + '</div></div>');
    h.push('<div class="ag-sec"><b>ملاحظات المراجعة</b><div class="ag-pre">' + esc(t.critique || '—') + '</div></div>');
    h.push('<p class="small">تفكير: ' + esc(t.effort || '') + ' · الوقت: ' + Math.round((t.ms || 0) / 1000) + ' ثانية</p>');
    return h.join('');
  }

  function cleanReply(t) {
    let x = String(t || '').trim();
    /* سطور الأدوات الداخلية (TOOL: ...) متظهرش للمستخدم */
    x = x.split('\n').filter(function (ln) { return !/^\s*(?:TOOL|أداة|الاداة|الأداة)\s*[:：]/i.test(ln); }).join('\n').trim();
    /* علامات تفكير Jais بتتسرّب أحيانًا جوه النص — بنشيلها */
    x = x.replace(/<\/?[a-zA-Z_]+\|[a-zA-Z_]+>/g, ' ').replace(/<\/?think[^>]*>/gi, ' ').replace(/\b(ifm|think_faster|reasoning)\b\s*\|?/gi, ' ');
    x = x.replace(/^\s*[|>\-]+\s*/, '');
    x = x.replace(/^(بالتأكيد|بالطبع|طبعاً|طبعا|أكيد|حسناً|حسنا|تمام)[\s،,:.!\-]+/i, '');
    /* تفكير إنجليزي في أول الرد (Jais) — لو الرد عربي بعده بنقطعه */
    if (/^(we need to|we should|the user|let me|okay,|sure,)/i.test(x) && /[\u0600-\u06FF]/.test(x)) {
      const arRatio = function (sg) { const ar = (sg.match(/[\u0600-\u06FF]/g) || []).length; const la = (sg.match(/[A-Za-z]/g) || []).length; return ar > 0 && ar >= la * 0.5; };
    const segs = x.split(/(?<=[.!?])\s+/).filter(arRatio);
      if (segs.length) x = segs.join(' ').trim();
    }
    /* «مش عارف، بس ...» — الاعتراف بالجهل يوقف الرد مش يكمّل تأليف */
    const refM = x.match(/^(مش عارف|معرفش|ماعرفش|مش متأكد|لا أعرف)\s*(?:،|,)/);
    if (refM) x = refM[1];
    x = x.replace(/\n{3,}/g, '\n\n');
    x = x.replace(/[ \t]+\n/g, '\n');
    return x.trim();
  }

  /* برومبت قصير للموديل المحلي — بالمصري أو بالفصحى حسب اختيار المستخدم */
  function shortPrompt() {
    const n = S.userName || 'عمرو';
    if (S.genStyle === 'msa') return 'أنت «ليل»، المساعد الشخصي لـ' + n + '. أجب بالعربية الفصحى البسيطة في جمل قصيرة ومفيدة، بلا مقدمات ولا اعتذار. إن لم تكن تعرف فقل: لا أعرف.';
    return 'انت «ليل»، مساعد ' + n + '. ارد بالعامية المصرية، سطر أو اتنين، مفيش مقدمات ومفيش إنجليزي. نفّذ أي طلب كتابة أو تلخيص على طول. لو طلب ترجمة لإنجليزي رد بالإنجليزي بس. للحقائق اللي مش متأكد منها قول «مش عارف» وبس. لو السؤال عن حاجة مش موجودة في الواقع قول «مش عارف» وماتألفش. لو طلب كود، اكتب الكود كامل جوه بلوك ``` من غير شرح. لو سأل عن أمر أو كوماند، اكتب الأمر نفسه في سطر. لو سألك عن اسمه، قول «انت ' + n + '»، وانت اسمك «ليل». لو السؤال بيقول «دولة اسمها…» أو «رواية اسمها…» أو «شركة اسمها…» أو «مقاطعة اسمها…» ومش متأكد إنها حقيقية، رد «مش عارف» في سطر واحد من غير أي تخمين. ماتقولش «مش عارف» وانت عارف الإجابة: «مش عارف» للحالات اللي مش متأكد منها بس.';
  }
  /* برومبت المحرك المحلي: الشخصية + اللي عارفه عنه + المهارات المفعّلة + تعليماته الدائمة */
  function localSystemPrompt() {
    let s = shortPrompt();
    try {
      const pf = profileLines().slice(0, 4);
      if (pf.length) s += '\n\nاللي انت عارفه عنه: ' + pf.join(' · ').slice(0, 320);
    } catch (e) {}
    const sel = SKILLS.filter(x => (S.activeSkills || []).includes(x.n)).slice(0, 4);
    if (sel.length) s += '\n\nمهارات مفعّلة — التزم بخطواتها لما الطلب يخصها:\n' +
      sel.map(x => '- ' + x.t + ': ' + String(x.p || '').slice(0, 150)).join('\n');
    if (S.extra && String(S.extra).trim()) s += '\n\nتعليمات دائمة من صاحبه: ' + String(S.extra).trim().slice(0, 300);
    return s;
  }
  function hasKey() {
    return Object.keys(S.providers || {}).some(id => {
      const pr = E.PROVIDERS.find(x => x.id === id);
      return pr && (!pr.needsKey || (S.providers[id] || {}).key);
    });
  }
  /* الوضع المختلط: السحابة الأول لو النت موجود ومفيش حاجة بتقول العكس */
  function cloudFirst() {
    const mode = window.__leilMode ? window.__leilMode() : 'sovereign';
    if (mode === 'cloud') return true;
    if (mode !== 'mixed') return false;
    return navigator.onLine !== false && hasKey();
  }
  const MODELS = () => window.LeilModels || { CATALOG: [], gb: b => b/1073741824, ramNeed: () => 0, deviceRam: () => 0, fits: () => ({ ok:null, why:'' }) };
  let dlState = { id:null, progress:0, text:'', abort:null, busy:false };
  let storeUsage = null;
  function modelsHTML() {
    const M = MODELS();
    const list = (M.CATALOG || []);
    const ram = M.deviceRam();
    return '<div class="card"><h3>مدير الموديلات<span class="st">' + (ram ? ram + ' جيجا رام' : 'رام غير معروف') + '</span></h3>' +
      '<p class="small">موديلات جاهزة للتحميل من HuggingFace بضغطة. الحجم الحقيقي مكتوب، وتقدير الرام = الحجم × ١.٢ + ٠.٤ جيجا. «مناسب لجهازك» معناه التقدير أقل من ٦٠٪ من رام جهازك.</p>' +
      list.map(m => {
        const f = M.fits(m);
        const have = (customModels || []).find(x => x.fileName === m.url.split('/').pop()) ||
          (NATIVE.available ? frFiles().filter(x => !x.part && x.name === m.file)[0] : null);
        return '<div style="padding:10px 0;border-top:1px solid var(--line)">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b style="font-size:13px">' + esc(m.name) + '</b>' +
          (f.ok === true ? '<span class="badge on">مناسب لجهازك</span>' : f.ok === false ? '<span class="badge">تقيل على جهازك</span>' : '') + '</div>' +
          '<div class="small" style="opacity:.85;margin-top:3px">' + esc(m.note) + ' · ' + M.gb(m.bytes) + ' جيجا · ' + esc(f.why) + '</div>' +
          (ram && M.ramNeed(m) > ram * 0.8 ? '<div class="small" style="color:#ff8a8a;margin-top:3px">تحذير: التقدير ده قريب من سقف جهازك (' + ram + ' جيجا) — ممكن يقفل التاب. الأنسب تشغّله على محرك الكمبيوتر.</div>' : '') +
          (have ? '<div class="small" style="color:var(--gold)">محمّل عندك ✓</div>' :
            (NATIVE.available
              ? '<div class="row-inline" style="margin-top:6px"><button class="mini gold" data-act="fr-dl" data-id="' + esc(m.id) + '">نزّله على الجهاز</button></div>'
              : '<div class="row-inline" style="margin-top:6px"><button class="mini gold" data-act="mdl-dl" data-id="' + esc(m.id) + '">نزّله</button></div>' +
                (M.gb(m.bytes) > 1.2 ? '<div class="small" style="color:var(--gold)">ده كبير على المتصفح — نزّله من نسخة الكمبيوتر (تحميل بيستكمل وبيتحقق).</div>' : ''))) +
          (dlState.id === m.id ? '<div style="margin-top:6px"><div style="height:8px;background:var(--card2);border-radius:8px;overflow:hidden"><div style="height:100%;width:' + Math.round(dlState.progress * 100) + '%;background:var(--gold)"></div></div>' +
            '<p class="small" style="margin-top:4px">' + esc(dlState.text) + ' <button class="mini" data-act="mdl-stop">وقف</button></p></div>' : '') +
          '</div>';
      }).join('') + '</div>';
  }
  function genHTML() {
    const g = (window.LeilWllama && window.LeilWllama.genParams) ? window.LeilWllama.genParams() : { temperature:0.7, top_p:0.9, repeat_penalty:1.1, max_tokens:200 };
    return '<div class="card"><h3>إعدادات التوليد<span class="st">wllama</span></h3>' +
      '<p class="small">الموديلات الصغيرة بتهلّس لما تتساب من غير قيود. دي الإعدادات المضبوطة، وتقدر تغيّرها.</p>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">الحرارة (temperature)</label><input id="gen-temp" type="number" step="0.05" min="0" max="2" value="' + g.temperature + '" style="width:90px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">top_p</label><input id="gen-topp" type="number" step="0.05" min="0" max="1" value="' + g.top_p + '" style="width:90px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">repeat_penalty</label><input id="gen-rep" type="number" step="0.05" min="0.5" max="2" value="' + g.repeat_penalty + '" style="width:90px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">أقصى توكن في الرد</label><input id="gen-max" type="number" step="10" min="32" max="1024" value="' + g.max_tokens + '" style="width:90px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row-inline" style="margin-top:10px"><span class="small" style="flex:1">أسلوب الرد</span>' +
        '<button class="mini' + ((S.genStyle || 'egy') === 'egy' ? ' gold' : '') + '" data-act="set-genstyle" data-style="egy">عامية مصرية</button>' +
        '<button class="mini' + (S.genStyle === 'msa' ? ' gold' : '') + '" data-act="set-genstyle" data-style="msa">فصحى بسيطة</button></div>' +
      '<div class="switch" style="margin-top:10px"><div><b>الوكيل (الأقوى)</b><small>خطة للطلبات الكبيرة + أدوات + مراجعة ذاتية قبل العرض</small></div><button class="tog' + (S.agent !== false ? ' on' : '') + '" data-act="set-agent"></button></div>' +
      '<div class="row-inline" style="margin-top:10px"><span class="small" style="flex:1">مستوى تفكير الموديل (Jais)</span>' +
        [['low','خفيف — رد فوري'],['medium','متوسط'],['high','عميق — أبطأ']].map(o => '<button class="mini' + ((S.reasoning || 'low') === o[0] ? ' gold' : '') + '" data-act="set-reasoning" data-v="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>' +
      '<p class="small" style="margin-top:6px">قياس على Jais 3 0.9B: «خفيف» بيرد في ٠.٢ ثانية من غير تفكير ظاهر · «متوسط» ~٢ ثانية · «عميق» ٦–١١ ثانية بس بيفكر أطول. الافتراضي خفيف.</p>' +
      '<p class="small">قياس الأسلوب: الفصحى طلعت أدق (١٢ توكن/ث) والعامية أسرع (٣١–٣٥ توكن/ث) بس فيها أخطاء أكتر. لو الردود غلط، جرّب الفصحى.</p></div>';
  }
  function aboutHTML() {
    const w = WA();
    const st = w ? w.status() : {};
    const pf = (w && w.perf) ? w.perf() : { tps:0, tokens:0, ms:0 };
    const mb = memMB();
    return '<div class="card"><h3>عن ليل<span class="st">' + (st.loaded ? 'شغال' : 'مفيش موديل') + '</span></h3>' +
      '<p class="small"><b>الموديل:</b> ' + esc(st.model || 'مفيش') + '</p>' +
      '<p class="small"><b>المحرك:</b> wllama (llama.cpp على WASM) · أنوية: ' + esc(String(st.threads || '-')) + ' · سياق: ' + esc(String(st.ctx || '-')) + ' · مسرّع: ' + esc(st.gpu || 'CPU') + '</p>' +
      (function () {
        const g = (w && w.gpu) ? w.gpu() : { checked:false };
        let line = '<p class="small"><b>WebGPU:</b> ';
        if (!g.checked) line += 'لسه ما اتفحصش';
        else if (g.available) line += 'متاح' + (g.vendor ? ' · ' + esc(g.vendor) : '') + (g.arch ? ' / ' + esc(g.arch) : '') + (g.limits ? ' · أقصى بافر ' + Math.round(g.limits.maxBufferSize / 1048576) + ' ميجا · أقصى ربط ' + Math.round(g.limits.maxStorageBufferBindingSize / 1048576) + ' ميجا' : '');
        else line += 'مش متاح — ' + esc(g.err || 'مفيش adapter');
        line += '</p>';
        if (g.features && g.features.length) line += '<p class="small"><b>مميزات الكارت:</b> ' + esc(g.features.join(' · ')) + '</p>';
        if (st.fellBack) line += '<p class="small" style="color:var(--gold)"><b>رجوع تلقائي:</b> ' + esc(st.fellBack) + '</p>';
        line += '<p class="small">WebGPU مش مقاس في التطوير — بيئة التطوير مكسورة فيه. على جهازك السطر اللي فوق هيقول اشتغل ولا رجع للمعالج.</p>';
        return line;
      })() +
      '<p class="small"><b>السرعة المقاسة:</b> ' + (pf.tps ? pf.tps + ' توكن/ث (' + pf.tokens + ' توكن في ' + pf.ms + 'ms)' : 'لسه مفيش قياس — ابعت رسالة الأول') + '</p>' +
      '<p class="small"><b>ذاكرة الصفحة:</b> ' + (mb ? mb + ' ميجا (JS heap — أوزان الموديل مش محسوبة هنا)' : 'غير متاح') + '</p>' +
      '<p class="small"><b>كل حاجة محلية:</b> ' + (S.sovereign ? 'الوضع السيادي شغال — مفيش أي طلب بره الجهاز' : 'السيادي متوقف') + ' · اتقفل ' + NET_BLOCKED.count + ' محاولة اتصال.</p>' +
      (NATIVE.sys ? '<p class="small"><b>معالج الجهاز:</b> ' + esc(NATIVE.sys.cpu || '') + ' · ' + esc(String(NATIVE.sys.cores || '')) + ' أنوية · threads ' + esc(String(NATIVE.sys.threads || '')) + ' · رام ' + esc(String(NATIVE.sys.memGB || '')) + ' جيجا</p>' : '') +
      '<p class="small"><b>محرك الكمبيوتر:</b> ' + (NATIVE.ready ? ('READY · ' + esc(NATIVE.model || '') + (NATIVE.rssMB ? ' · رام ' + NATIVE.rssMB + ' ميجا' : '') + (NATIVE.tps ? ' · ' + NATIVE.tps + ' توكن/ث' : '')) : (NATIVE.checked ? (NATIVE.state || 'OFF') + (NATIVE.err ? ' — ' + esc(NATIVE.err) : '') : 'بنفحص…')) + '</p>' +
      (function () { const mm = frState().measure; return mm ? '<p class="small"><b>آخر قياس:</b> ' + esc((mm.tps || 0) + ' توكن/ث · أول كلمة ' + Math.round(mm.firstMs || 0) + ' مللي · رام ' + (mm.rssMB || '؟') + ' ميجا · ' + (mm.atText || '')) + '</p>' : ''; })() +
      '<p class="small">السرعة دي مقاسة على الجهاز اللي التطبيق شغال عليه دلوقتي — مش على جهاز تاني.</p>' +
      '<div class="row-inline"><button class="mini" data-act="nav" data-view="more">رجوع</button></div></div>';
  }
  function waUpdate(progress, text) {
    const bar = document.querySelector('#wa-bar > div');
    if (bar) bar.style.width = Math.min(100, Math.round((progress || 0) * 100)) + '%';
    const el = document.querySelector('#wa-status');
    if (el && text) el.textContent = text;
  }

  /* ---------- موديلات مخصصة ---------- */
  let customModels = [], customLoaded = false;
  const CM = () => window.LeilCustom || { all: async () => [], importFile: async () => ({ ok:false, why:'مش متاح' }), del: async () => {}, fmtSize: b => Math.round(b/1024) + ' كيلو' };
  async function loadCustom() {
    try { customModels = await CM().all(); } catch (e) { customModels = []; }
    customLoaded = true;
    if (view === 'settings') render();
  }
  function customHTML() {
    const list = customModels || [];
    const defId = S.defaultModelId || (list[0] && list[0].id) || null;
    return '<div class="card"><h3>موديلاتي<span class="st">' + (list.length ? list.length + ' موديل' : 'مفيش') + '</span></h3>' +
      '<p class="small">استورد ملف GGUF مدرّب على بياناتك (اللي بيطلع من Colab). بيتحفظ على جهازك ويفضل بعد ما تقفل التطبيق.</p>' +
      '<div class="row-inline" style="margin-top:8px"><input type="file" id="cm-file" accept=".gguf" style="display:none">' +
      '<button class="mini gold" data-act="cm-pick">استورد موديل (GGUF)</button>' +
      (S.defaultModelId ? '<span class="badge on">الافتراضي: ' + esc((list.find(m => m.id === S.defaultModelId) || {}).name || 'مخصص') + '</span>' : '') + '</div>' +
      '<div id="cm-status" class="small" style="margin-top:8px"></div>' +
      (list.length ? list.map(m => '<div style="padding:10px 0;border-top:1px solid var(--line)">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b style="font-size:13px">' + esc(m.name) + '</b>' +
        (m.id === defId ? '<span class="badge on">الافتراضي</span>' : '') + '</div>' +
        '<div class="small" style="opacity:.85;margin-top:3px">' + esc(m.fileName) + ' · ' + esc(CM().fmtSize(m.size)) + ' · GGUF v' + esc(String(m.ggufVersion)) + ' · ' + (m.tensors || 0) + ' تنسور</div>' +
        '<div class="small" style="opacity:.85">اتضاف ' + new Date(m.addedAt).toLocaleString('ar-EG') +
        (m.trainedAt ? ' · اتدرب ' + esc(String(m.trainedAt)) : '') +
        (m.conversations ? ' · ' + esc(String(m.conversations)) + ' محادثة' : '') +
        (m.trainedBy ? ' · ' + esc(m.trainedBy) : '') + '</div>' +
        '<div class="row-inline" style="margin-top:6px"><button class="mini gold" data-act="cm-run" data-id="' + esc(m.id) + '">شغّله</button>' +
        '<button class="mini" data-act="cm-default" data-id="' + esc(m.id) + '">خليه الافتراضي</button>' +
        '<button class="mini" data-act="cm-del" data-id="' + esc(m.id) + '">امسح</button></div></div>').join('')
        : '<p class="small" style="margin-top:8px">لسه مفيش موديل مستورد. لما تدرّب نسختك على Colab، ارجع هنا واستورد الملف.</p>') +
      '</div>';
  }

  function limitRows() {
    const yes = 'مفعّل', no = 'مقفول';
    return [
      ['وصول كامل', S.fullAccess ? yes : no, 'لما يتشغّل: كود وملفات وشبكة من غير أي تأكيد. لما يتقفل: أي حاجة بتعدّل ملفات أو تشغّل كود بتستأذنك.'],
      ['الوضع السيادي', S.sovereign ? yes : no, S.sovereign ? 'مفيش أي اتصال بره الجهاز — السحابة مقفولة.' : 'مقفول — التطبيق مسموح له يستخدم مزوّدين بره.'],
      ['السحابة', (!S.sovereign && S.cloudOn) ? 'مسموحة' : 'مقفولة', (!S.sovereign && S.cloudOn) ? 'الردود ممكن تطلع لمزوّد بره. مش بتشتغل وانت سيادي.' : 'مفيش أي طلب لمزوّد بره.'],
      ['ميزانية الرام للموديل', S.ignoreBudget === false ? 'بتمنع التحميل' : 'تحذير بس', S.ignoreBudget === false ? 'لو الموديل أكبر من نصيب جهازك من الرام، التحميل بيقف.' : 'بيحذّرك من الرام وين ما تكملش — التحميل بيكمّل عادي.'],
      ['أقصى طول للرد', String(S.maxTokens || 2048) + ' توكن', 'عدد التوكنات اللي الموديل مسموح يكتبها في الرد الواحد.'],
      ['أقصى نص من الملفات', String(S.ctxChars || 24000) + ' حرف', 'قد إيه من نص الملفات بيتحط في الرسالة قبل ما تتبعت للموديل.'],
      ['مهام في نفس الوقت', String(S.maxParallel || 2), 'عدد المهام اللي بتشتغل مع بعض في الخلفية.'],
      ['جهاز ضعيف (أقل من ٢ جيجا)', 'تحذير بس', 'بيقولك إن الجهاز صغير على المحلي — ومش بيرفض التحميل.'],
      ['اقتراح موديل أصغر', 'اقتراح', 'ليل بيقترح الأصغر، بس الاختيار اختيارك.']
    ];
  }
  /* ---------- تصدير بيانات التدريب (JSONL بصيغة chat) ---------- */
  function buildTrainingRows() {
    const sys = 'انت «ليل»، مساعد عمرو الشخصي. بتتكلم بالعامية المصرية، ردودك قصيرة ومباشرة. لو طلب كود، اكتب الكود كامل جوه بلوك ``` من غير شرح. لو سألك عن اسمه، قول «انت عمرو»، وانت اسمك «ليل». لو مش متأكد من حقيقة قول «مش عارف» وماتألفش. لو السؤال بيقول «دولة اسمها…» أو «رواية اسمها…» أو «شركة اسمها…» أو «مقاطعة اسمها…» ومش متأكد إنها حقيقية، رد «مش عارف» في سطر واحد من غير أي تخمين. ماتقولش «مش عارف» وانت عارف الإجابة: «مش عارف» للحالات اللي مش متأكد منها بس.';
    const out = [];
    (chats || []).forEach(c => {
      const msgs = (c.msgs || []).filter(m => m && m.content && (m.role === 'user' || m.role === 'assistant'));
      for (let i = 0; i + 1 < msgs.length; i++) {
        if (msgs[i].role !== 'user' || msgs[i + 1].role !== 'assistant') continue;
        const u = String(msgs[i].content).trim(), a = String(msgs[i + 1].content).trim();
        if (u.length < 2 || a.length < 2) continue;
        out.push({ messages: [{ role:'system', content: sys }, { role:'user', content: u }, { role:'assistant', content: a }], source: 'chat' });
      }
    });
    (mem || []).forEach(m => {
      const t = String(m.text || '').trim();
      if (t.length > 8) out.push({ messages: [{ role:'system', content: sys }, { role:'user', content:'افتكر كده عني: ' + t }, { role:'assistant', content:'تمام، حفظته.' }], source: 'memory' });
    });
    try {
      const pr = profile || {};
      const facts = [].concat(pr.about || [], pr.projects || [], pr.likes || [], pr.notes || []);
      facts.forEach(f => {
        const t = String(f || '').trim();
        if (t.length > 3) out.push({ messages: [{ role:'system', content: sys }, { role:'user', content:'انت عارف عني إيه؟' }, { role:'assistant', content: t }], source: 'profile' });
      });
    } catch (e) {}
    (rules || []).forEach(r => {
      const t = String(r.text || r || '').trim();
      if (t.length > 4) out.push({ messages: [{ role:'system', content: sys }, { role:'user', content:'القاعدة: ' + t }, { role:'assistant', content:'تمام، هعمل بيها.' }], source: 'rule' });
    });
    return out;
  }
  function trainHTML() {
    const rows = buildTrainingRows();
    return '<div class="card"><h3>نسخة من ليل على مزاجك<span class="st">fine-tune</span></h3>' +
      '<p class="small">ده <b>تدريب على موديل جاهز</b> (Qwen2.5-1.5B) — مش موديل من الصفر. يعني ليل بيتعلم <b>أسلوبك وبياناتك</b>، ومش بياخد قدرات جديدة. الموديل الأساسي بيفضل جواه.</p>' +
      '<p class="small">اللي بتاخده: ردود بالعامية بتاعتك، من غير مقدمات، وبيعرف سياقك من الأول.</p>' +
      '<p class="small">اللي مش بتاخده: ذكاء أعلى، أو معرفة بحاجات مش في بياناتك.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="export-train">صدّر بياناتي للتدريب</button></div>' +
      '<p class="small" style="margin-top:6px">دلوقتي عندك <b>' + rows.length + '</b> سطر جاهز للتدريب (محادثات + ذاكرة + قواعد + ملفك الشخصي). كله بيتعمل على جهازك — مفيش حاجة بتطلع لأي سيرفر.</p></div>' +
      '<div class="card"><h3>الخطوات<span class="st">Colab</span></h3>' +
      '<p class="small"><b>١.</b> دوس «صدّر بياناتي» → بينزل <code>leil-train.jsonl</code>.</p>' +
      '<p class="small"><b>٢.</b> افتح <a href="https://colab.research.google.com" target="_blank" rel="noopener" style="color:var(--gold)">Colab</a> بحسابك، وارفع ملفين: <code>leil-train.jsonl</code> و<code>leil_train_colab.ipynb</code> (في مجلد <code>train/</code> جوه حزمة الكمبيوتر).</p>' +
      '<p class="small"><b>٣.</b> Runtime ← Change runtime type ← <b>T4 GPU</b>، وبعدها شغّل الخلايا بالترتيب.</p>' +
      '<p class="small"><b>٤.</b> آخر خلية بتنزّل <code>leil-1.5b-q4_k_m.gguf</code> — حطه في <code>bridge/models/</code> جوه الحزمة.</p>' +
      '<p class="small"><b>٥.</b> من الإعدادات ← المحرك المحلي اختار الملف، وليل هيشتغل بيه.</p></div>' +
      '<div class="card"><h3>بصراحة</h3>' +
      '<p class="small">• أقل من ٥٠ محادثة = نتيجة ضعيفة. كلم ليل أكتر الأول.<br>• التدريب محتاج GPU — على جهازك الـ٨ جيجا مش هينفع.<br>• الموديل الأساسي بيفضل جواه؛ لو بياناتك قليلة، هيفضل يرد بأسلوبه القديم أغلب الوقت.<br>• الملف اللي بينزل من Colab حجمه ~١ جيجا (Q4_K_M).</p>' +
      '<div class="row-inline"><button class="mini" data-act="nav" data-view="more">رجوع</button></div></div>';
  }
  function limitsHTML() {
    const rows = limitRows();
    const log = (S.limitLog || []).slice(0, 20);
    const stateLine = S.sovereign
      ? 'الحالة دلوقتي: <b>سيادي</b> — مفيش أي اتصال بره الجهاز، والسحابة مقفولة.'
      : (S.cloudOn ? 'الحالة دلوقتي: <b>سحابة مسموحة</b> — الوضع السيادي مقفول، والردود ممكن تطلع لمزوّد بره.'
        : 'الحالة دلوقتي: <b>محلي</b> — السيادي مقفول بس السحابة مش مفعّلة، فمفيش مزوّدين شغالين.');
    return '<div class="card"><h3>القيود<span class="st">' + (S.fullAccess ? 'وصول كامل' : 'محمي') + '</span></h3>' +
      '<p class="small" style="color:var(--gold)">' + stateLine + '</p>' +
      '<p class="small">دي كل القيود اللي في التطبيق وحالتها دلوقتي. أي حاجة تقدر تغيّرها من هنا أو من الإعدادات، وكل تغيير بيتسجل تحت.</p>' +
      '<div class="switch"><div><b>وصول كامل — ' + (S.fullAccess ? 'مفعّل' : 'مقفول') + '</b><small>لما يتشغّل: ليل بيشغّل كود ويعدّل ملفات ويوصل للشبكة من غير أي تأكيد. القرار قرارك.</small></div>' +
      '<button class="tog' + (S.fullAccess ? ' on' : '') + '" data-act="set-full" aria-label="وصول كامل"></button></div>' +
      (S.fullAccess ? '<p class="small" style="color:var(--gold)">وصول كامل مفعّل: مفيش تأكيدات. أي كود بيتشغّل بيتشغّل بصلاحياتك — راجع اللي ليل بيعمله.</p>' : '<p class="small">وصول كامل مقفول: أي حاجة بتعدّل ملفات أو بتشغّل كود بتطلب موافقتك الأول.</p>') +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="nav" data-view="settings">الإعدادات</button></div>' +
      '</div>' +
      '<div class="card"><h3>الحالة<span class="st">' + rows.length + ' قيد</span></h3>' + rows.map(r =>
        '<div style="padding:9px 0;border-bottom:1px solid var(--line)"><div style="display:flex;justify-content:space-between;gap:10px"><b style="font-size:13px">' + esc(r[0]) + '</b><b style="font-size:12px;color:var(--gold);white-space:nowrap">' + esc(r[1]) + '</b></div>' +
        '<div class="small" style="margin-top:3px;opacity:.85">' + esc(r[2]) + '</div></div>').join('') +
      '</div>' +
      '<div class="card"><h3>اللي اتغيّر<span class="st">' + log.length + '</span></h3>' +
      (log.length ? log.map(x => '<div class="prow"><span>' + esc(x.key) + ': ' + esc(String(x.from)) + ' ← ' + esc(String(x.to)) + '</span><i class="small">' + new Date(x.at).toLocaleString('ar-EG') + '</i></div>').join('')
        : '<p class="small">لسه مفيش تغيير. أي مفتاح بتغيّره هنا بيتسجل بالتاريخ والوقت.</p>') +
      '</div>' +
      '<div class="card"><h3>لو الموديل رفض حاجة</h3><p class="small">لو الموديل المحلي رفض يرد على طلب، ده جاي من <b>تدريب الموديل نفسه</b> مش من التطبيق — ليل مبيحجبش حاجة. جرّب موديل تاني (Qwen عادةً أقل تقييداً من Llama).</p></div>' +
      '<div class="card"><h3>حاجتين مش بتتشال</h3><p class="small">١. وصول أي كود لملفاتك من غير إذن وانت «وصول كامل» مقفول. ٢. حماية بياناتك (المفاتيح مش بتتكتب في أي لوج ولا بتطلع من جهازك).</p>' +
      '<div class="row-inline"><button class="mini" data-act="nav" data-view="more">رجوع</button></div></div>' +
      '<div class="card"><h3>مفتاح سريع</h3><p class="small">«افتح الكل» = وصول كامل + سحابة مسموحة + تكمّل براحتك (وبيقفل الوضع السيادي). «اقفل الكل» = العكس: سيادي، مفيش سحابة، وكل حاجة تستأذنك.</p>' +
      '<div class="row-inline"><button class="mini gold" data-act="limits-open">افتح الكل</button><button class="mini" data-act="limits-close">اقفل الكل</button></div></div>';
  }

  /* ---------- أدوات الملفات: على الجسر (مجلد محدد) أو في مخزن المتصفح ---------- */
  let FS = { path:'', items:[], text:'', hits:[], msg:'', busy:false, code:'', confirm:false, runOut:'', runErr:'', runMeta:'' };
  function fsAvailable() { return !!NATIVE.available; }
  /* مخزن الملفات في المتصفح (OPFS) — بيشتغل في اللينك المستضاف من غير جسر */
  async function opfsRoot() { return await navigator.storage.getDirectory(); }
  async function opfsDir(parts, create) {
    let d = await opfsRoot();
    for (const p of parts) { if (!p || p === '.') continue; d = await d.getDirectoryHandle(p, { create: !!create }); }
    return d;
  }
  function splitPath(p) { return String(p || '').split('/').filter(x => x && x !== '.'); }
  async function fsOPFS(op, extra) {
    const e = extra || {};
    if (op === 'list') {
      const parts = splitPath(e.path);
      const dir = await opfsDir(parts, false);
      const items = [];
      for await (const [name, h] of dir.entries()) {
        let size = 0;
        if (h.kind === 'file') { try { size = (await h.getFile()).size; } catch (x) {} }
        items.push({ name: name, dir: h.kind === 'directory', size: size });
      }
      return { path: parts.join('/') || '.', items: items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1)) };
    }
    if (op === 'read') {
      const parts = splitPath(e.path); const name = parts.pop();
      const dir = await opfsDir(parts, false);
      const fh = await dir.getFileHandle(name);
      const f = await fh.getFile();
      return { path: e.path, text: await f.text() };
    }
    if (op === 'write') {
      const parts = splitPath(e.path); const name = parts.pop();
      const dir = await opfsDir(parts, true);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(String(e.text || '')); await w.close();
      return { ok: true, path: e.path, bytes: String(e.text || '').length };
    }
    if (op === 'search') {
      const q = String(e.q || '').toLowerCase();
      if (q.length < 2) return { error: 'اكتب كلمة أدور عليها' };
      const hits = [];
      const walk = async (dir, prefix, depth) => {
        if (depth > 4 || hits.length > 60) return;
        for await (const [name, h] of dir.entries()) {
          if (h.kind === 'directory') { await walk(h, prefix + name + '/', depth + 1); continue; }
          if (!/\.(txt|md|json|js|py|csv|html|css|log)$/i.test(name)) continue;
          try {
            const t = await (await h.getFile()).text();
            const i = t.toLowerCase().indexOf(q);
            if (i >= 0) hits.push({ file: prefix + name, line: t.slice(0, i).split('\n').length, snippet: t.slice(Math.max(0, i - 60), i + 120).replace(/\s+/g, ' ') });
          } catch (x) {}
        }
      };
      await walk(await opfsDir(splitPath(e.path), false), '', 0);
      return { q: e.q, hits: hits };
    }
    return { error: 'op غير معروف' };
  }
  async function fsCall(op, extra) {
    if (!NATIVE.available) {
      if (!navigator.storage || !navigator.storage.getDirectory) return { error: 'المتصفح ده مش بيدعم مخزن الملفات' };
      try { return await fsOPFS(op, extra); } catch (e) { return { error: 'مخزن المتصفح: ' + String(e.message || e) }; }
    }
    const q = Object.assign({ op: op }, extra || {});
    const qs = Object.keys(q).map(k => k + '=' + encodeURIComponent(q[k])).join('&');
    const r = await fetch(bridgeBase() + '/api/fs?' + qs, { signal: (AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined) });
    return await r.json();
  }
  async function fsAction(act) {
    const pathEl = document.getElementById('fs-path');
    const qEl = document.getElementById('fs-q');
    const txtEl = document.getElementById('fs-text');
    const p = (pathEl && pathEl.value || '.').trim();
    try {
      if (act === 'fs-list') { const r = await fsCall('list', { path: p }); FS.items = r.items || []; FS.path = p; FS.msg = r.error || (FS.items.length + ' عنصر'); }
      else if (act === 'fs-read') { const r = await fsCall('read', { path: p }); FS.text = r.text || ''; FS.path = p; FS.msg = r.error || ('اتقرا ' + (r.text || '').length + ' حرف'); }
      else if (act === 'fs-search') { const r = await fsCall('search', { path: p, q: (qEl && qEl.value || '') }); FS.hits = r.hits || []; FS.msg = r.error || (FS.hits.length + ' نتيجة'); }
      else {
        const body = { path: p, text: (txtEl && txtEl.value) || '' };
        let r;
        if (!NATIVE.available) { r = await fsOPFS('write', body); }
        else { r = await fetch(bridgeBase() + '/api/fs?op=write', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(body) }).then(x => x.json()); }
        FS.msg = r.ok ? ('اتحفظ: ' + r.path + ' (' + r.bytes + ' بايت)') : (r.error || 'فشل الحفظ');
      }
      render(); toast(FS.msg);
    } catch (e) { toast('الجسر مش راد: ' + String(e.message || e).slice(0, 40)); }
      }

  function filesHTML() {
    return '<div class="card"><h3>أدوات الملفات<span class="st">' + (fsAvailable() ? 'على جهازك' : 'مخزن المتصفح') + '</span></h3>' +
      (fsAvailable() ? '' : '<p class="small">من غير جسر، الملفات بتتخزن في مخزن خاص بالمتصفح (OPFS) — مش بتوصل لملفات جهازك. نسخة الكمبيوتر بتفتح مجلد حقيقي.</p>') +
      '<div class="row" style="margin-top:8px"><input id="fs-path" placeholder="مجلد أو ملف (مثال: notes/todo.txt)" value="' + esc(FS.path || '.') + '" style="flex:1;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      '<button class="mini gold" data-act="fs-list">اعرض</button><button class="mini" data-act="fs-read">اقرا</button></div>' +
      '<div class="row" style="margin-top:8px"><input id="fs-q" placeholder="دوّر على كلمة في الملفات" style="flex:1;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"><button class="mini" data-act="fs-search">دوّر</button></div>' +
      (FS.msg ? '<p class="small" style="margin-top:8px">' + esc(FS.msg) + '</p>' : '') +
      (FS.items.length ? '<div style="margin-top:8px">' + FS.items.map(it => '<div class="small" style="padding:4px 0;border-bottom:1px solid var(--line)">' + (it.dir ? '📁 ' : '📄 ') + esc(it.name) + (it.dir ? '' : ' · ' + Math.round(it.size / 1024) + ' كيلو') + '</div>').join('') + '</div>' : '') +
      (FS.hits.length ? '<div style="margin-top:8px">' + FS.hits.map(h => '<div class="small" style="padding:4px 0;border-bottom:1px solid var(--line)"><b>' + esc(h.file) + '</b> سطر ' + h.line + '<br>' + esc(h.snippet) + '</div>').join('') + '</div>' : '') +
      '<textarea id="fs-text" class="big" style="margin-top:8px" placeholder="محتوى الملف — اكتب وبعدين دوس حفظ">' + esc(FS.text || '') + '</textarea>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="fs-save">احفظ الملف</button></div>' +
      '<p class="small" style="margin-top:6px">كل الملفات بتتقرا وتتكتب في مجلد واحد محدد — مفيش وصول لباقي الجهاز.</p></div>' +
      '<div class="card"><h3>تشغيل كود<span class="st">' + (fsAvailable() ? 'على جهازك' : 'محتاج نسخة الكمبيوتر') + '</span></h3>' +
      (fsAvailable() ? '' : '<p class="small" style="color:var(--gold)">تشغيل الكود محتاج نسخة الكمبيوتر — المتصفح مش بينفّذ كود على جهازك.</p>') +
      '<div class="row" style="margin-top:8px"><select id="run-lang" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"><option value="js">JavaScript (Node)</option><option value="python">Python</option></select></div>' +
      '<textarea id="run-code" class="big" style="margin-top:8px" placeholder="اكتب الكود هنا… (بيتوقف لوحده بعد ١٠ ثواني، والمخرجات بسقف ٢٠ كيلو)">' + esc(FS.code || '') + '</textarea>' +
      (FS.confirm ? '<div style="margin-top:8px;padding:8px;border:1px solid var(--danger);border-radius:10px"><p class="small" style="color:var(--danger)"><b>الكود ده هيتنفّذ على جهازك.</b> راجعه الأول:</p><pre class="small" style="white-space:pre-wrap;max-height:120px;overflow:auto">' + esc(FS.code || '') + '</pre>' +
        '<div class="row-inline" style="margin-top:6px"><button class="mini" data-act="run-go">شغّل الكود ده</button><button class="mini" data-act="run-cancel">إلغاء</button></div></div>'
        : '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="run-prep">راجع الكود قبل التشغيل</button></div>') +
      (FS.runOut ? '<div style="margin-top:8px"><p class="small"><b>خرج:</b></p><pre class="small" style="white-space:pre-wrap;max-height:200px;overflow:auto">' + esc(FS.runOut) + '</pre>' +
        (FS.runErr ? '<p class="small" style="color:var(--danger)"><b>خطأ:</b></p><pre class="small" style="white-space:pre-wrap;max-height:160px;overflow:auto">' + esc(FS.runErr) + '</pre>' : '') +
        '<p class="small">' + esc(FS.runMeta || '') + '</p></div>' : '') +
      '</div>';
  }

  /* لوحة الأمان: خزنة المفاتيح + آخر سجل تدقيق + سياسة الأدوات */
  let SECP = { audit: [], vaultIds: [], snaps: [], policy: [], loaded: false };
  async function secLoad() {
    try {
      const a = await (await fetch(bridgeBase() + '/api/audit?tail=8')).json();
      SECP.audit = a.tail || [];
    } catch (e) { SECP.audit = []; }
    try {
      const v = await (await fetch(bridgeBase() + '/api/secrets')).json();
      SECP.vaultIds = v.ids || [];
    } catch (e) { SECP.vaultIds = []; }
    try {
      const sn = await (await fetch(bridgeBase() + '/api/fs?op=snapshots')).json();
      SECP.snaps = sn.items || [];
    } catch (e) { SECP.snaps = []; }
    try {
      const po = await (await fetch(bridgeBase() + '/api/policy')).json();
      SECP.policy = po.levels || [];
    } catch (e) { SECP.policy = []; }
    SECP.loaded = true;
  }
  function policyBlock() {
    const L = SECP.policy || [];
    if (!L.length) return '';
    const rows = L.map(function (l) {
      const nm = l.n === 4 ? 'var(--danger)' : (l.n === 3 ? 'var(--warn,#d9a441)' : 'var(--text)');
      return '<div class="small" style="margin-top:4px"><b style="color:' + nm + '">' + esc(l.n) + '. ' + esc(l.name) + '</b> — ' + esc(l.behavior) + '</div>';
    }).join('');
    return '<div style="margin-top:8px"><b class="small">سياسة الأوامر (٤ مستويات)</b>' + rows + '</div>';
  }
  function snapBlock() {
    const items = (SECP.snaps || []).slice(0, 6);
    if (!items.length) return '<div style="margin-top:8px"><b class="small">النسخ قبل التعديل</b><div class="small">مفيش تعديلات محفوظة لسه — أي ملف الوكيل بيعدله بياخد نسخة الأول.</div></div>';
    const rows = items.map(function (x) {
      const t = String(x.ts || '').replace('T', ' ').slice(0, 16);
      return '<div class="row-inline" style="justify-content:space-between;gap:8px;align-items:center">' +
        '<span class="small">' + esc(t) + ' · ' + esc(x.path) + ' · ' + esc(String(x.bytes || 0)) + ' بايت</span>' +
        '<button class="mini" data-act="sec-undo" data-id="' + esc(x.id) + '">استرجاع</button></div>';
    }).join('');
    return '<div style="margin-top:8px"><b class="small">النسخ قبل التعديل</b>' + rows + '</div>';
  }
  function securityHTML() {
    if (!NATIVE.available) return '';
    if (!SECP.loaded) { secLoad().then(function () { if (view === 'settings' || view === 'more') render(); }); }
    const rows = (SECP.audit || []).slice(-6).reverse().map(function (r) {
      const t = String(r.ts || '').replace('T', ' ').slice(11, 16);
      const what = r.tool === 'run_code' ? 'تشغيل كود' : r.tool === 'write_file' ? 'كتابة ملف' : r.tool === 'git' ? 'git' : r.tool === 'run_tests' ? 'اختبارات' : r.tool === 'secret' ? 'خزنة' : r.tool === 'snapshot' ? 'نسخة قبل التعديل' : r.tool === 'rollback' ? 'استرجاع' : (r.tool || '؟');
      return '<div class="small">' + esc(t) + ' · ' + esc(what) + (r.path ? ' · ' + esc(r.path) : '') + (r.id ? ' · ' + esc(r.id) : '') + '</div>';
    }).join('') || '<div class="small">مفيش عمليات مسجلة لسه.</div>';
    return '<div class="card"><h3>الأمان<span class="st">مباشر</span></h3>' +
      '<p class="small"><b>خزنة المفاتيح:</b> ' + (SECP.vaultIds.length ? SECP.vaultIds.map(esc).join('، ') + ' (مشفّرة على القرص)' : 'فاضية — مفاتيح المزوّدين بتتحفظ مشفّرة هنا') + '</p>' +
      '<p class="small"><b>تنفيذ الكود:</b> معزول (bwrap على لينكس، sandbox-exec على ماك، بلا عزل على ويندوز) + مهلة ١٠ ثواني.</p>' +
      '<p class="small"><b>التصفح:</b> أي عنوان — بس اللي جاي من محتوى صفحة لازم تأكيدك.</p>' +
      '<div style="margin-top:6px"><b class="small">آخر العمليات</b>' + rows + '</div>' +
      policyBlock() +
      snapBlock() +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="sec-refresh">حدّث</button></div></div>';
  }

  /* لوحة المحرك: التوجيه + المعاينة + الإعداد الموحّد + جوجل + تحكم النظام */
  let STK = { loaded: false, router: null, previews: [], cfg: null, google: null, sys: null };
  async function stackLoad() {
    const get = async (u) => { try { return await (await fetch(bridgeBase() + u)).json(); } catch (e) { return {}; } };
    STK.router = await get('/api/router?task=text');
    const pr = await get('/api/preview'); STK.previews = pr.previews || [];
    STK.cfg = await get('/api/config');
    STK.google = await get('/api/google/status');
    STK.sys = await get('/api/system');
    STK.loaded = true;
  }
  function stackHTML() {
    if (!NATIVE.available) return '';
    if (!STK.loaded) { stackLoad().then(function () { if (view === 'settings' || view === 'more') render(); }); }
    const r = STK.router || {};
    const c = STK.cfg || {};
    const g = STK.google || {};
    const sy = (STK.sys && STK.sys.capabilities) || {};
    const pv = (STK.previews || []);
    const pvRows = pv.length ? pv.map(x => '<div class="row-inline" style="justify-content:space-between"><span class="small">' + esc(x.dir || '') + ' · ' + esc(x.url) + '</span><a class="mini" href="' + esc(x.url) + '" target="_blank" rel="noopener">افتح</a></div>').join('')
      : '<div class="small">مفيش معاينة شغالة — قول لليل «اعرض الموقع» وهو يفتحه.</div>';
    const eff = (c.effective || {});
    const cfgLine = eff.budget ? ('الميزانية: ' + esc(String(eff.budget.value)) + ' (' + esc(eff.budget.source) + ')') : '';
    return '<div class="card"><h3>المحرك والتوجيه<span class="st">محلي</span></h3>' +
      '<p class="small"><b>توجيه المهام:</b> ' + (r.model ? ('النص/الكود → ' + esc(r.model)) : 'بيتحدد وقت الطلب') + (r.budget_gb ? ' · ميزانية ' + esc(String(r.budget_gb)) + ' جيجا' : '') + '</p>' +
      '<p class="small"><b>ملف الإعداد:</b> ' + esc(c.file || 'bridge/leil.yaml') + ' — ' + cfgLine + '</p>' +
      '<div style="margin-top:6px"><b class="small">معاينة موقع</b>' + pvRows + '</div>' +
      '<p class="small"><b>جوجل:</b> ' + (g.configured ? (g.has_token ? 'مربوط ✓' : 'المفاتيح موجودة — محتاج تسجيل دخول') : 'مش مربوط — محتاج Client ID و Client Secret (Desktop app) منك') + '</p>' +
      '<p class="small"><b>تحكم النظام:</b> ' + esc(sy.platform || '') + ' · ويندوز: ' + (sy.windows_ui && sy.windows_ui.supported ? 'متاح' : 'مش على النظام ده') + ' · أندرويد: ' + (sy.android && sy.android.supported ? 'متاح' : 'مش متاح (ADB للتطوير بس)') + '</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="stack-refresh">حدّث</button></div></div>';
  }

  function nativeHTML() {
    const hosted = !/^(127\.0\.0\.1|localhost)$/.test(location.hostname);
    const SYS = NATIVE.sys || null;
    const stMap = { READY:'شغال', LOADING:'بيحمّل الموديل…', ERROR:'فيه خطأ', OFF:'متوقف' };
    const st = NATIVE.ready ? ('READY · شغال · ' + esc(NATIVE.model || '') + (NATIVE.rssMB ? ' · رام ' + NATIVE.rssMB + ' ميجا' : '') + (NATIVE.tps ? ' · ' + NATIVE.tps + ' توكن/ث' : ''))
      : (!NATIVE.checked ? 'بنفحص…' : ((stMap[NATIVE.state] || 'متوقف') + (NATIVE.err ? ' — ' + esc(NATIVE.err) : '')));
    return '<div class="card"><h3>محرك الكمبيوتر (llama.cpp أصلي)<span class="st ' + (NATIVE.ready ? 'done' : '') + '">' + (NATIVE.ready ? 'شغال' : (NATIVE.available ? 'متاح' : 'مش متاح')) + '</span></h3>' +
      '<p class="small">في نسخة الكمبيوتر ليل بيشغّل llama.cpp أصلي برا المتصفح: الموديل بياخد رام الجهاز كله مش رام التاب، والرد بيطلع حرف بحرف. في اللي قِسته كان أسرع من المتصفح حوالي ٥ أضعاف.</p>' +
      (hosted ? '<p class="small" style="color:var(--gold)">انت على اللينك المستضاف — مفيش جسر هنا، فالموديل بيشتغل جوه التاب. نزّل نسخة الكمبيوتر لو عايز تشغّل موديلات ٣.٧B وأكبر.</p>' : '') +
      '<p class="small"><b>الحالة:</b> ' + st + '</p>' +
      (NATIVE.available ? '<p class="small"><b>الذاكرة:</b> ' + (MEMINFO.count || 0) + ' مدخل في SQLite على جهازك — مستقلة عن المحرك، وبيترجع منها المهم بس (حد أقصى ' + (S.memMax || 600) + ' حرف).</p>' : '') +
      (SYS ? '<p class="small"><b>المعالج:</b> ' + esc(SYS.cpu || '') + ' · أنوية ' + esc(String(SYS.cores || '')) + ' · threads ' + esc(String(SYS.threads || '')) + ' · رام ' + esc(String(SYS.memGB || '')) + ' جيجا</p>' : '') +
      '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="native-start">شغّل محرك الكمبيوتر</button><button class="mini" data-act="native-refresh">افحص تاني</button></div>' +
      '<p class="small" style="margin-top:8px"><b>ويندوز هيطلع تحذير SmartScreen</b> على ملفات llama.cpp المتشحنة: دوس More info ثم Run anyway. الملفات دي من إصدار llama.cpp الرسمي.</p></div>';
  }

  function sovereignHTML() {
    return '<div class="card sov-card"><h3>السيادة<span class="st ' + (S.sovereign ? 'done' : '') + '">' + (S.sovereign ? 'مفعّل' : 'متوقف') + '</span></h3>' +
      '<p class="small">' + (S.sovereign
        ? 'ليل بيشتغل على جهازك بس: الموديل والذاكرة والبحث والملفات والصوت والشخصية. أي طلب شبكة بره الجهاز بيترفض فعلياً — مش مخفي.'
        : 'السيادة متوقفة — التطبيق ممكن يبعت كلامك لمزوّد بره.') + '</p>' +
      '<div class="row-inline" style="margin-top:8px">' +
        [['sovereign','سيادي','محلي بس — مفيش نت'],['mixed','مختلط','سحابي لو النت موجود، ولو قطع يرجع للمحلي'],['cloud','سحابي','مزوّد بره بمفتاحك']].map(function (m) {
          return '<button class="mini' + ((window.__leilMode ? window.__leilMode() : 'sovereign') === m[0] ? ' gold' : '') + '" data-act="set-mode" data-mode="' + m[0] + '">' + m[1] + '</button>';
        }).join('') + '</div>' +
      '<p class="small" style="margin-top:6px">' + (window.__leilMode && window.__leilMode() === 'sovereign' ? 'سيادي: مفيش أي طلب شبكة بره الجهاز.'
        : (window.__leilMode && window.__leilMode() === 'mixed' ? 'مختلط: مسموح لمزوّدين الردود بس، وأي طلب تاني بيتقفل.' : 'سحابي: الردود بتروح لمزوّد بره بمفتاحك.')) + '</p>' +
      '<p class="small">اتقفل ' + NET_BLOCKED.count + ' محاولة اتصال بره الجهاز من غير إذن.</p>' +
      '<p class="small">التخزين: المحادثات والذاكرة والتقارير في IndexedDB' + (storeUsage ? ' — مستخدم ' + Math.round(storeUsage.used / 1048576) + ' ميجا من ' + Math.round(storeUsage.quota / 1048576) + ' ميجا' : '') + '.</p>' +
      '<div class="switch"><div><b>وصول كامل</b><small>كود وملفات وشبكة من غير تأكيد — القرار قرارك</small></div><button class="tog' + (S.fullAccess ? ' on' : '') + '" data-act="set-full"></button></div>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="nav" data-view="limits">كل القيود وحالتها</button></div>' +
      '<div class="row" style="margin-top:10px"><label class="small" style="flex:1">أقصى طول للرد (توكن)</label><input id="set-maxtok" type="number" min="128" max="8192" value="' + (S.maxTokens || 2048) + '" style="width:100px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="row" style="margin-top:8px"><label class="small" style="flex:1">أقصى نص من الملفات (حرف)</label><input id="set-ctx" type="number" min="1000" max="200000" value="' + (S.ctxChars || 24000) + '" style="width:120px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"></div>' +
      '<div class="switch" style="margin-top:8px"><div><b>تكمّل براحتك</b><small>لو الموديل أكبر من ميزانية الرام — تحذير بس ومش بيمنع</small></div><button class="tog' + (S.ignoreBudget === false ? '' : ' on') + '" data-act="set-budget-ignore"></button></div></div>';
  }

  /* ---------- أول تشغيل: نزّل ← شغّل ← قيس (نسخة الكمبيوتر) ---------- */
  const FR_KEY = 'leil.firstRun';
  let FR = { modelId: null, dl: null, poll: null, busy: false, loadMs: 0, progress: '', measure: null, err: '' };
  function frState() { try { return JSON.parse(localStorage.getItem(FR_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function frSave(p) { const s = Object.assign(frState(), p || {}); try { localStorage.setItem(FR_KEY, JSON.stringify(s)); } catch (e) {} return s; }
  function frGB(b) { return Math.round((Number(b) || 0) / 1073741824 * 100) / 100; }
  function frLeft(sec) {
    if (!sec || !isFinite(sec)) return '';
    if (sec < 90) return 'أقل من دقيقتين';
    const m = Math.round(sec / 60);
    return m < 60 ? m + ' دقيقة' : Math.floor(m / 60) + ' ساعة و' + (m % 60) + ' دقيقة';
  }
  function frFiles() { return (NATIVE.modelFiles || []).slice(); }
  function frHave() { return frFiles().filter(function (f) { return !f.part; }); }
  function frPick() {
    const M = MODELS();
    const st = frState();
    const mem = (NATIVE.sys && NATIVE.sys.memGB) || 8;
    return M.byId(FR.modelId) || M.byId(st.model) || (M.pickForRam ? M.pickForRam(mem) : (M.CATALOG || [])[0]);
  }
  function frBridge(q) { return bridgeBase() + '/api/llm?' + q; }
  function frJ(q) { return fetch(frBridge(q), { cache:'no-store' }).then(function (r) { return r.json(); }); }

  function frProgHTML(d) {
    const tot = d.total || d.expect || 0;
    const pct = Math.max(0, Math.min(100, d.percent || 0));
    const sp = d.speedBps ? (d.speedBps / 1048576).toFixed(1) + ' ميجا/ث' : '';
    const eta = (d.active && d.etaSec) ? 'باقي ~' + frLeft(d.etaSec) : '';
    const phase = d.phase === 'verifying' ? 'بنتحقق من الملف… ' + (d.verifyPct || 0) + '٪'
      : d.phase === 'connecting' ? 'بنوصّل بالسيرفر…'
      : d.phase === 'retrying' ? 'النت قطع — بنحاول تاني (' + d.attempts + ' من ٣)…'
      : d.phase === 'resuming' ? 'بنكمل من ' + frGB(d.resumedFrom) + ' جيجا…'
      : d.phase === 'paused' ? 'متوقف مؤقتاً — اللي نزل محفوظ'
      : 'بنزّل…';
    const line = frGB(d.received) + ' من ' + frGB(tot) + ' جيجا · ' + Math.round(pct) + '٪' + (sp ? ' · ' + sp : '') + (eta ? ' · ' + eta : '');
    const btns = d.active ? '<button class="mini" data-act="fr-pause">وقّف مؤقت</button><button class="mini" data-act="fr-cancel">ألغِ</button>'
      : (d.phase === 'paused' || d.phase === 'error') ? '<button class="mini gold" data-act="fr-resume">كمّل التحميل</button><button class="mini" data-act="fr-cancel">امسح الناقص</button>'
      : '<button class="mini gold" data-act="fr-start">ابدأ</button>';
    const errBox = d.phase === 'error' ? '<div class="fr-err"><b>' + esc(d.err || 'التحميل وقف') + '</b>' + (d.hint ? '<p class="small">' + esc(d.hint) + '</p>' : '') + '</div>' : '';
    return '<div class="card"><h3>' + (d.phase === 'error' ? 'التحميل وقف' : 'بنزّل ' + esc(d.name || 'الموديل')) + '<span class="st">' + Math.round(pct) + '٪</span></h3>' +
      '<div class="fr-bar"><div style="width:' + pct + '%"></div></div>' +
      '<p class="small" style="margin-top:8px">' + esc(line) + '</p>' +
      '<p class="small" style="opacity:.85">' + esc(phase) + '</p>' + errBox +
      '<div class="row-inline" style="margin-top:8px">' + btns + '</div>' +
      (d.diskFreeGB ? '<p class="small" style="opacity:.6">مساحة فاضية على الديسك: ' + d.diskFreeGB + ' جيجا</p>' : '') + '</div>';
  }

  function frChooseHTML(m, d) {
    const M = MODELS();
    if (d && (d.active || d.paused || d.phase === 'retrying' || d.phase === 'verifying' || d.phase === 'error')) return frProgHTML(d);
    const opts = [m].concat(['jais09', 'jais37', 'qwen15'].map(function (id) { return M.byId(id); }).filter(Boolean))
      .filter(function (x, i, a) { return x && a.findIndex(function (y) { return y && y.id === x.id; }) === i; });
    const mem = (NATIVE.sys && NATIVE.sys.memGB) || 0;
    return '<div class="card"><h3>١) اختار الموديل<span class="st">' + frGB(m.bytes) + ' جيجا</span></h3>' +
      '<p class="small">ده اللي هيتنزّل على جهازك مرة واحدة. تقدر تغيّره بعدين من مدير الموديلات.</p>' +
      opts.map(function (x) {
        return '<div class="fr-opt' + (x.id === m.id ? ' sel' : '') + '" data-act="fr-pick" data-id="' + x.id + '">' +
          '<div><b>' + esc(x.name) + '</b><i>' + esc(x.note) + '</i></div><span>' + frGB(x.bytes) + ' جيجا</span></div>';
      }).join('') +
      (mem ? '<p class="small">رام جهازك: ' + mem + ' جيجا.</p>' : '') +
      '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="fr-start">نزّل وابدأ</button></div>' +
      '<p class="small" style="opacity:.8">لو النت قطع، التحميل بيكمل من نفس المكان. وبنراجع الملف (SHA-256) قبل ما نشغّله.</p></div>';
  }

  function frMeasureCard(m) {
    if (!m) return '';
    const rows = [
      ['الموديل', m.model || '—'],
      ['حجم التنزيل', m.dlGB ? m.dlGB + ' جيجا' : '—'],
      ['وقت تشغيل المحرك', m.loadMs ? (m.loadMs / 1000).toFixed(1) + ' ثانية' : '—'],
      ['أول كلمة ظهرت', m.firstMs ? Math.round(m.firstMs) + ' مللي' : '—'],
      ['السرعة', m.tps ? m.tps + ' توكن/ث' : '—'],
      ['الرام المستخدمة', m.rssMB ? m.rssMB + ' ميجا' : '—'],
      ['المعالج', (m.cpu || '') + (m.cores ? ' · ' + m.cores + ' أنوية' : '')],
      ['رام الجهاز', m.memGB ? m.memGB + ' جيجا' : '—']
    ];
    return '<div class="card fr-card"><h3>قياس ليل على جهازك<span class="st">' + esc(m.atText || '') + '</span></h3>' +
      rows.map(function (r) { return '<div class="fr-row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('') +
      (m.ok !== undefined && m.ok < m.n ? '<p class="small" style="color:var(--gold)">' + (m.n - m.ok) + ' من ' + m.n + ' أسئلة مردّتش بكلام — جرّب «قياس تاني» أو موديل أكبر.</p>' : '') +
      '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="fr-share">صوّر الكارت</button>' +
      '<button class="mini" data-act="fr-copy">انسخ الأرقام</button></div></div>';
  }

  function frStep2HTML(m, have, meas) {
    const st = NATIVE.state || (NATIVE.ready ? 'READY' : 'OFF');
    const file = (have && have.name) || m.file;
    const running = FR.busy === 'measure';
    let body = '<div class="card"><h3>٢) شغّل واقيس<span class="st">' + (NATIVE.ready ? 'شغال' : esc(st)) + '</span></h3>' +
      '<p class="small">الموديل نزل واتحقق منه ✓ <b>' + esc(file) + '</b>' + (have && have.size ? ' · ' + frGB(have.size) + ' جيجا' : '') + '</p>' +
      (NATIVE.ready
        ? '<p class="small">المحرك شغال على جهازك' + (FR.loadMs ? ' — قام في ' + (FR.loadMs / 1000).toFixed(1) + ' ثانية' : '') + (NATIVE.rssMB ? ' · رام ' + NATIVE.rssMB + ' ميجا' : '') + '.</p>'
        : '<p class="small">' + esc(NATIVE.err || 'بنشغّل المحرك…') + '</p>') +
      '<div class="row-inline" style="margin-top:10px"><button class="mini gold" data-act="fr-measure"' + (running ? ' disabled' : '') + '>' + (running ? 'بيقيس…' : (meas ? 'قياس تاني' : 'قياس')) + '</button>' +
      '<button class="mini" data-act="fr-chat">افتح ليل وابدأ</button></div>' +
      (FR.progress ? '<p class="small" style="color:var(--gold);margin-top:8px">' + esc(FR.progress) + '</p>' : '') +
      '<p class="small" style="opacity:.8">القياس بيبعت ٣ أسئلة قصيرة للمحرك اللي على جهازك ويطلع أرقام حقيقية: وقت التشغيل، أول كلمة، السرعة، والرام.</p></div>';
    if (meas) body += frMeasureCard(meas);
    return body;
  }

  function firstRunHTML() {
    const m = frPick();
    if (!NATIVE.available) {
      return '<div class="card"><h3>نسخة الكمبيوتر مش شغالة<span class="st">خطوة واحدة</span></h3>' +
        '<p class="small">عشان ننزّل الموديل على جهازك ونشغّله، لازم تطبيق ليل يكون شغال على الكمبيوتر (مش من اللينك).</p>' +
        '<p class="small">١) نزّل الحزمة ٢) فك الضغط ٣) دوس <b>start.bat</b> — لو ويندوز طلع تحذير أزرق: More info ← Run anyway.</p>' +
        '<div class="row-inline" style="margin-top:10px"><a class="mini gold" href="leil-desktop.zip" download>نزّل الحزمة</a>' +
        '<button class="mini" data-act="fr-retry">شغّلته — افحص تاني</button></div></div>';
    }
    const have = frHave().filter(function (f) { return f.name === m.file; })[0];
    const meas = frState().measure;
    const d = FR.dl;
    const step1 = !!have || (d && d.done);
    const head = '<div class="card fr-head"><h3>أهلاً يا ' + esc(S.userName || 'عمرو') + ' 🌙<span class="st">أول تشغيل</span></h3>' +
      '<p class="small">خطوتين بس، وبعدها ليل شغال على جهازك من غير نت ومن غير أي مفتاح. التحميل مرة واحدة.</p>' +
      '<div class="fr-steps"><span class="fr-step ' + (step1 ? 'done' : 'now') + '">١ · نزّل الموديل</span>' +
      '<span class="fr-step ' + (step1 ? (meas ? 'done' : 'now') : '') + '">٢ · شغّله واقيسه</span></div></div>';
    const body = step1 ? frStep2HTML(m, have, meas) : frChooseHTML(m, d);
    return head + body + (FR.err ? '<div class="card fr-err"><b>مشكلة</b><p class="small">' + esc(FR.err) + '</p></div>' : '');
  }

  async function frStart() {
    const m = frPick();
    FR.err = '';
    try {
      const j = await frJ('dlstart=' + encodeURIComponent(m.url) + '&name=' + encodeURIComponent(m.file) + '&sha256=' + encodeURIComponent(m.sha256 || '') + '&bytes=' + (m.bytes || 0));
      if (j && j.error) { FR.err = j.error; FR.dl = null; render(); return; }
      FR.dl = j; frSave({ model: m.id }); frPoll(); render();
    } catch (e) { FR.err = 'مش قادر أوصل لتطبيق الكمبيوتر — اتأكد إنه شغال (start.bat)'; render(); }
  }
  function frPoll() {
    if (FR.poll) clearInterval(FR.poll);
    FR.poll = setInterval(async function () {
      try {
        const j = await frJ('dlstatus');
        FR.dl = j;
        if (j.done) {
          clearInterval(FR.poll); FR.poll = null;
          await probeNative();
          const m = frPick();
          const f = frHave().filter(function (z) { return z.name === m.file; })[0] || frHave()[0];
          toast('الموديل نزل واتحقق منه ✓');
          if (f && !NATIVE.ready) frStartEngine(f.name);
        } else if (!j.active && j.phase === 'error') { clearInterval(FR.poll); FR.poll = null; }
        if (view === 'firstrun') render();
      } catch (e) {}
    }, 900);
  }
  async function frStartEngine(file) {
    FR.loadMs = 0;
    const t0 = Date.now();
    FR.progress = 'بنشغّل المحرك على جهازك…';
    if (view === 'firstrun') render();
    try {
      const j = await frJ('start&model=' + encodeURIComponent(file));
      if (j && j.ready) FR.loadMs = j.loadMs || (Date.now() - t0);
      await probeNative();
    } catch (e) { NATIVE.err = String((e && e.message) || e); }
    FR.progress = '';
    if (view === 'firstrun') render();
  }
  async function frMeasure() {
    if (FR.busy) return;
    FR.busy = 'measure'; FR.progress = 'بنشغّل المحرك…'; FR.err = ''; render();
    try {
      const m = frPick();
      const have = frHave();
      const file = ((have.filter(function (f) { return f.name === m.file; })[0] || have[0] || {}).name);
      if (!file) throw new Error('مفيش موديل نازل على الجهاز');
      if (!NATIVE.ready) {
        const t0 = Date.now();
        await frJ('start&model=' + encodeURIComponent(file));
        await probeNative();
        if (!NATIVE.ready) throw new Error(NATIVE.err || 'المحرك ماقامش');
        FR.loadMs = FR.loadMs || (Date.now() - t0);
      }
      const qs = ['قول أهلاً في سطر واحد', 'اكتب جملة واحدة عن القاهرة', 'إيه ناتج ٢ + ٢؟'];
      let firstMs = 0, tokens = 0, genMs = 0, ok = 0;
      for (let i = 0; i < qs.length; i++) {
        FR.progress = 'سؤال ' + (i + 1) + ' من ' + qs.length + '…';
        render();
        const r = await nativeChatRaw(shortPrompt(), [{ role:'user', content: qs[i] }], null);
        if (r.firstMs && !firstMs) firstMs = r.firstMs;
        tokens += r.tokens || 0;
        genMs += Math.max(60, (r.ms || 0) - (r.firstMs || 0));
        if (String(r.content || '').trim()) ok++;
      }
      await new Promise(function (z) { setTimeout(z, 250); });
      await probeNative();
      const f = frHave().filter(function (z) { return z.name === (NATIVE.model || file); })[0] || frHave()[0] || {};
      const mm = { model: String(NATIVE.model || file).replace(/\.gguf$/i, ''), file: NATIVE.model || file,
        dlGB: frGB(f.size || m.bytes), loadMs: FR.loadMs || 0, firstMs: firstMs,
        tps: genMs ? Math.round(tokens / (genMs / 1000) * 10) / 10 : 0,
        rssMB: NATIVE.rssMB || null, cpu: (NATIVE.sys && NATIVE.sys.cpu) || '', cores: (NATIVE.sys && NATIVE.sys.cores) || 0,
        memGB: (NATIVE.sys && NATIVE.sys.memGB) || 0, tokens: tokens, ok: ok, n: qs.length,
        atText: new Date().toLocaleString('ar-EG', { day:'numeric', month:'numeric', hour:'2-digit', minute:'2-digit' }), at: Date.now() };
      FR.measure = mm;
      frSave({ measured: true, measure: mm, model: frPick().id });
      NATIVE.tps = mm.tps; NATIVE.lastTokens = tokens;
    } catch (e) { FR.err = 'القياس ماقدرش يكمل: ' + String((e && e.message) || e); }
    FR.busy = false; FR.progress = '';
    render();
  }
  function frDrawCard(m) {
    const W = 900, H = 720, pad = 44;
    const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
    const x = c.getContext('2d'); x.scale(2, 2);
    const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0A0D16'); g.addColorStop(1, '#141c2f');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(232,193,90,.09)'; x.beginPath(); x.arc(W - 70, 60, 170, 0, Math.PI * 2); x.fill();
    x.direction = 'rtl'; x.textAlign = 'right';
    x.fillStyle = '#E8C15A'; x.font = 'bold 40px "Segoe UI", Tahoma, sans-serif';
    x.fillText('قياس ليل على جهازك', W - pad, 82);
    x.fillStyle = '#93a0bd'; x.font = '19px "Segoe UI", Tahoma, sans-serif';
    x.fillText('أرقام حقيقية من المحرك اللي شغال على الجهاز — مش تقديرات', W - pad, 116);
    const rows = [
      ['الموديل', m.model || '—'],
      ['حجم التنزيل', m.dlGB ? m.dlGB + ' جيجا' : '—'],
      ['وقت تشغيل المحرك', m.loadMs ? (m.loadMs / 1000).toFixed(1) + ' ثانية' : '—'],
      ['أول كلمة ظهرت', m.firstMs ? Math.round(m.firstMs) + ' مللي' : '—'],
      ['السرعة', m.tps ? m.tps + ' توكن/ث' : '—'],
      ['الرام المستخدمة', m.rssMB ? m.rssMB + ' ميجا' : '—'],
      ['المعالج', (m.cpu || '—') + (m.cores ? ' · ' + m.cores + ' أنوية' : '')],
      ['رام الجهاز', m.memGB ? m.memGB + ' جيجا' : '—']
    ];
    let y = 190;
    rows.forEach(function (r, i) {
      x.fillStyle = i % 2 ? 'rgba(255,255,255,.035)' : 'rgba(255,255,255,.065)';
      x.fillRect(pad, y - 33, W - pad * 2, 50);
      x.textAlign = 'right'; x.font = '21px "Segoe UI", Tahoma, sans-serif'; x.fillStyle = '#c6cfe3';
      x.fillText(r[0], W - pad - 16, y);
      x.textAlign = 'left'; x.font = 'bold 23px "Segoe UI", Tahoma, sans-serif'; x.fillStyle = '#ffffff';
      x.fillText(String(r[1]).slice(0, 34), pad + 16, y);
      y += 56;
    });
    x.textAlign = 'right'; x.font = '17px "Segoe UI", Tahoma, sans-serif'; x.fillStyle = '#6f7a94';
    x.fillText('ليل · ' + (m.atText || ''), W - pad, H - 26);
    return c.toDataURL('image/png');
  }
  function frDownload(name, dataUrl) {
    const a = document.createElement('a'); a.href = dataUrl; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }
  async function frBoot() {
    if (!NATIVE.available) return;
    const st = frState();
    try {
      const j = await frJ('dlstatus');
      if (j && (j.active || j.paused || j.phase === 'error' || j.phase === 'retrying')) { FR.dl = j; if (j.active) frPoll(); }
    } catch (e) {}
    const have = frHave();
    if (!have.length) {
      if (!st.firstRunDone) { view = 'firstrun'; render(); }
      return;
    }
    if (!NATIVE.ready && !FR.busy) {
      const want = (MODELS().byId(st.model) || {}).file;
      const f = have.filter(function (x) { return x.name === want; })[0] || have[0];
      frStartEngine(f.name);
    }
  }

  function settingsHTML() {
    const active = S.order.find(id => { const p = E.PROVIDERS.find(x => x.id === id), c = S.providers[id] || {}; return c.enabled !== false && (!p.needsKey || c.key) && !E.cooling(id); });
    const provs = S.order.map(id => {
      const p = E.PROVIDERS.find(x => x.id === id), c = S.providers[id] || (S.providers[id] = { enabled:true, model:p.model, key:'' });
      const cd = E.cooling(id);
      const state = c.enabled === false ? '<span class="st">متوقف</span>' : cd ? '<span class="st running">تهدئة ' + cd + 'د</span>'
        : (!p.needsKey ? '<span class="st done">مجاني بدون مفتاح</span>' : c.key ? '<span class="st done">مفتاح محفوظ</span>' : '<span class="st">محتاج مفتاح</span>');
      return '<div class="prov"><div class="prov-head"><b>' + esc(p.name) + '</b>' + state +
        '<span style="margin-inline-start:auto;display:flex;gap:4px"><button class="mini" data-act="prov-up" data-id="' + id + '">↑</button><button class="mini" data-act="prov-down" data-id="' + id + '">↓</button></span></div>' +
        '<p>' + esc(p.note ? (p.note[S.lang] || p.note.ar) : '') + (p.keyUrl ? ' — <a href="' + p.keyUrl + '" target="_blank" rel="noopener" style="color:var(--gold)">هات مفتاح مجاني</a>' : '') + '</p>' +
        (p.corsBlocked ? '<p class="small" style="color:var(--gold)">المتصفح بيمنع الاتصال المباشر بالمزوّد ده — على الكمبيوتر بيمر عن سكربت ليل (لازم يكون شغال)، وعلى الموبايل محتاج بروكسي.</p>' : '') +
        (id === 'custom' ? '<div class="row" style="margin-bottom:6px"><input type="text" id="base-' + id + '" placeholder="https://xxxx.openai.azure.com/openai/deployments/اسم-النشر" value="' + esc(c.base || '') + '" style="direction:ltr"></div>' : '') +
        (p.needsKey ? '<div class="row"><input type="password" id="key-' + id + '" placeholder="' + (c.key ? '•••••• (محفوظ)' : 'الصق المفتاح هنا') + '">' +
          '<button class="mini gold" data-act="prov-save" data-id="' + id + '">حفظ</button><button class="mini" data-act="prov-test" data-id="' + id + '">اختبار</button></div>' : '') +
        '<div class="row" style="margin-top:8px"><select id="model-' + id + '" data-model="' + id + '">' +
        [c.model].concat(p.models).filter(Boolean).filter((m, i, a) => a.indexOf(m) === i).map(m => '<option' + (m === c.model ? ' selected' : '') + '>' + esc(m) + '</option>').join('') +
        '</select><button class="mini" data-act="prov-models" data-id="' + id + '">موديلات</button>' +
        (id === 'openrouter' ? '<button class="mini" data-act="or-free">المجاني المباشر</button>' : '') +
        '<button class="mini" data-act="prov-toggle" data-id="' + id + '">' + (c.enabled === false ? 'تشغيل' : 'إيقاف') + '</button></div>' +
        (id === 'openrouter' && orFree ? '<div class="chips" style="margin-top:8px">' + orFree.slice(0, 40).map(m => '<button class="chip' + (c.model === m ? ' on' : '') + '" data-act="or-pick" data-v="' + esc(m) + '">' + esc(m.replace('/:free', '') ) + '</button>').join('') + '</div>' : '') + '</div>';
    }).join('');
    return sovereignHTML() + securityHTML() + stackHTML() + nativeHTML() + customHTML() + wllamaHTML() + modelsHTML() + genHTML() + '<div class="card"><h3>المزوّدون<span class="st">اختياري</span></h3>' +
      '<p class="small">كل المزوّدين دول اختياريين. ليل شغال من غيرهم في الوضع السيادي — موديل على جهازك، مفيش مفتاح ولا شركة. أي مفتاح بتضيفه هنا معناه إن كلامك ممكن يطلع لشركة بره.</p>' +
      '<p class="small">لو فعّلتهم: ليل بيجرّب من فوق لتحت، وأول مزوّد يرد هو اللي اسمه بيظهر تحت الرسالة. لو خلص الحد، بينتقل لوحده للي بعده.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini gold" data-act="prov-test-all">جرب المزوّدين</button><button class="mini" data-act="wiz-open">خطوات اختيارية</button></div>' +
      (provTest ? '<div style="margin-top:8px">' + provTest.map(x => '<div class="small">' + esc(x[0]) + ': ' + esc(x[1]) + '</div>').join('') + '</div>' : '') + '</div>' + provs +
      '<div class="card"><h3>التطبيق</h3>' +
      '<div class="switch"><div><b>اللغة</b><small>واجهة التطبيق</small></div><select id="set-lang" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"><option value="ar"' + (S.lang === 'ar' ? ' selected' : '') + '>العربية</option><option value="en"' + (S.lang === 'en' ? ' selected' : '') + '>English</option></select></div>' +
      '<div class="switch"><div><b>الوضع الليلي</b><small>مظهر داكن</small></div><button class="tog' + (S.theme === 'dark' ? ' on' : '') + '" data-act="set-theme"></button></div>' +
      '<div class="switch"><div><b>اسمك</b><small>ليل بينادي بيه</small></div><input id="set-name" value="' + esc(S.userName) + '" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px;width:130px"></div>' +
      '<div class="switch"><div><b>شكل التطبيق</b><small>موبايل = أبسط، كمبيوتر = صلاحيات أكبر</small></div><select id="set-device" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      '<option value="auto"' + (S.deviceMode === 'auto' ? ' selected' : '') + '>تلقائي</option><option value="mobile"' + (S.deviceMode === 'mobile' ? ' selected' : '') + '>موبايل</option><option value="desktop"' + (S.deviceMode === 'desktop' ? ' selected' : '') + '>كمبيوتر</option></select></div></div>' +
      '<div class="card"><h3>تعليمات دائمة</h3><textarea class="big" id="set-extra" placeholder="مثال: ردود قصيرة. متكتبش فصحى. متضفش تحيات.">' + esc(S.extra) + '</textarea>' +
      '<div class="row" style="margin-top:8px"><button class="mini gold" data-act="set-extra-save">حفظ</button></div></div>' +
      '<div class="card"><h3>المحرك المحلي<span class="st">' + (LOCAL.isLoaded() ? 'محمّل' : 'مش محمّل') + '</span></h3>' +
      '<p class="small">نموذج بيشتغل على جهازك. أول مرة بتحمّل حجم كبير — البيانات عندك محدودة، فاقرا الحجم قبل ما تدوس.</p>' +
      '<p class="small" style="color:var(--gold)"><b>' + esc(oneTimeLine(LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu')[0].size)) + '</b> (لو مسحت بيانات المتصفح، التحميل بيتكرر.)</p>' +
      '<p class="small" style="color:var(--gold)">قبل ما تنزّل: التحميل مرة واحدة ويفضل على جهازك. السرعة المتوقعة: بـWebGPU عشرات التوكنات في الثانية · بالمعالج <b>٠.٥ توكن/ث</b> (قِستها فعلاً) — يعني لو جهازك مش مسرّع، المحلي هيبقى بطيء ومش هينفع للشغل اليومي.</p>' +
      '<div class="row"><select id="local-choice" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px">' +
      LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').map(ch => '<option value="' + ch.id + '"' + (S.localChoice === ch.id ? ' selected' : '') + '>' + ch.label + ' · ' + ch.size + '</option>').join('') + '</select>' +
      '<button class="mini gold" data-act="local-load">نزّل الموديل (' + esc((LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').find(x => x.id === (S.localChoice || 'fast')) || {}).size || '') + ') وشغّله</button>' +
      '<button class="mini" data-act="local-test">اختبار</button><button class="mini" data-act="local-cancel">إلغاء</button>' +
      ((S.localChoice || 'fast') !== 'fast' || localState.loading ? '<button class="mini" data-act="local-smaller">جرّب موديل أصغر</button>' : '') + '</div>' +
      '<p class="small" style="margin-top:8px"><b>' + esc(cap.text) + '</b></p>' +
      '<div class="switch"><div><b>ميزانية الجهاز للمحلي</b><small>كام من قوة جهازك ياخد ليل</small></div>' +
      '<select id="set-budget" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      [['60', '60٪ (موصى به على الكمبيوتر)'], ['30', '30٪ (موبايل)'], ['50', '50٪'], ['100', '100٪'], ['custom', 'مخصص']]
        .map(o => '<option value="' + o[0] + '"' + ((S.localBudget || (isDesktop() ? '60' : '30')) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select></div>' +
      ((S.localBudget || (isDesktop() ? '60' : '30')) === 'custom' ? '<div class="row"><input id="set-pct" type="number" min="10" max="100" value="' + (S.localPct || 30) + '" style="width:90px;background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px"><span class="small">٪</span></div>' : '') +
      '<p class="small"><b>' + esc(budgetLine()) + '</b></p>' +
      (battery.known && !battery.charging ? '<p class="small" style="color:var(--gold)">انت على البطارية دلوقتي (' + Math.round(battery.level * 100) + '٪) — المحلي هيسحب بطارية، والسحابة أريح للجهاز.</p>' : '') +
      '<div class="switch"><div><b>طريقة التشغيل</b><small>تسريع الكارت أسرع، والمعالج بيشتغل على أي جهاز</small></div>' +
      '<select id="set-backend" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      '<option value="auto"' + (S.localBackend === 'auto' ? ' selected' : '') + '>تلقائي</option>' +
      '<option value="gpu"' + (S.localBackend === 'gpu' ? ' selected' : '') + '>كارت الرسومات (WebGPU)</option>' +
      '<option value="cpu"' + (S.localBackend === 'cpu' ? ' selected' : '') + '>المعالج (WASM)</option></select></div>' +
      '<div id="local-bar" style="margin-top:10px;height:8px;background:var(--card2);border-radius:8px;overflow:hidden"><div style="height:100%;width:' + Math.min(100, Math.round((localState.progress || 0) * 100)) + '%;background:var(--gold)"></div></div>' +
      '<p class="small" style="margin-top:6px">' + esc(localState.text || (LOCAL.isLoaded() ? 'جاهز: ' + localState.model : 'مش محمّل')) + '</p>' +
      '<p class="small">الحجم: ' + LOCAL.choices(S.localBackend === 'cpu' ? 'cpu' : 'gpu').map(ch => ch.label + ' ' + ch.size).join(' · ') + '. الإلغاء بيوقف الشغل من ناحية التطبيق؛ المتصفح ممكن يكمّل الجزء اللي بدأه.</p>' +
      '<div class="switch"><div><b>المحرك المستخدم في الشات</b><small>محلي أولاً لو محمّل، وإلا السحابة</small></div>' +
      '<select id="set-engine" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      '<option value="auto"' + (S.engine === 'auto' ? ' selected' : '') + '>تلقائي</option>' +
      '<option value="local"' + (S.engine === 'local' ? ' selected' : '') + '>محلي أولاً (افتراضي على الكمبيوتر)</option>' +
      '<option value="cloud"' + (S.engine === 'cloud' ? ' selected' : '') + '>سحابة بس</option></select></div>' +
      '<p class="small" style="margin-top:6px">' + (isDesktop() ? '«محلي أولاً» معناه: لو الموديل محمّل، كل رد من جهازك. لو مش محمّل، بيسأل السحابة ويقولك إنه عمل كده.' : 'على الموبايل الافتراضي سحابة، لأن المحلي بطيء جداً على موبايل. المحلي اختياري لو عايز تجربه.') + '</p>' +
      '<div class="switch"><div><b>وضع أوفلاين صرف</b><small>بيمنع أي طلب شبكة — المحلي والذاكرة بس</small></div><button class="tog' + (S.offline ? ' on' : '') + '" data-act="set-offline"></button></div>' +
      '<p class="small" style="margin-top:6px">جهازك: الرام ' + (navigator.deviceMemory ? navigator.deviceMemory + ' جيجا (المتصفح بيقول ٨ كحد أقصى)' : 'مش معروفة') + ' · الأنوية ' + (navigator.hardwareConcurrency || '؟') + ' · WebGPU ' + (navigator.gpu ? 'متاح' : 'مش متاح') + '</p>' +
      '<p class="small">هيستخدم <b>' + threadsFor() + '</b> أنوية من <b>' + (navigator.hardwareConcurrency || '؟') + '</b>، ويسيب ٢ جيجا رام للسيستم. ' + esc(recommendChoice().why) + '.</p></div>' +
      (isDesktop() ? deskCardHTML() : '') +
      (isDesktop() ? '<div class="card"><h3>المتصفح (نسخة الكمبيوتر)</h3><p class="small">عنوان السكربت اللي بيدّي ليل متصفح على جهازك.</p>' +
      '<input class="search" id="set-bridge" value="' + esc(S.bridgeUrl || '') + '"></div>' : '') +
      '<div class="card"><h3>التوجيه التلقائي</h3><p class="small">ليل بيختار المزوّد بنفسه حسب نوع الطلب: كود، تحليل طويل، سؤال سريع، كتابة، أو بدون نت (محلي). ولو مزوّد فشل بينتقل لغيره لوحده.</p>' +
      '<div class="switch"><div><b>تلقائي</b><small>مقفول = انت اللي تحدد الترتيب</small></div><button class="tog' + (S.routing !== 'manual' ? ' on' : '') + '" data-act="set-routing"></button></div>' +
      Object.keys(CAT_LABEL).filter(c => c !== 'offline').map(c => {
        const r = routeFor(c);
        return '<div class="small" style="padding:4px 0">' + CAT_LABEL[c] + ': ' + (r.length ? r.map(id => esc((E.PROVIDERS.find(p => p.id === id) || {}).name || id)).join(' ← ') : 'مفيش مزوّد جاهز') + '</div>';
      }).join('') + '</div>' +
      '<div class="card"><h3>المهام والتقارير</h3><div class="switch"><div><b>مهام في نفس الوقت</b><small>عدد المهام اللي تشتغل مع بعض</small></div>' +
      '<select id="set-parallel" style="background:var(--bg2);border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:8px">' +
      [1,2,3,4,6].map(n => '<option value="' + n + '"' + ((S.maxParallel || 2) === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
      '<div class="switch"><div><b>دليل المهارات في كل رسالة</b><small>ليل يشوف أسماء المكتبة ويختار</small></div><button class="tog' + (S.indexSkills ? ' on' : '') + '" data-act="set-index"></button></div></div>' +
      '<div class="card"><h3>لو اللينك مش فاتح</h3><p class="small">فيه نسخة احتياطية من ليل على GitHub Pages — نفس التطبيق: <a href="https://amr-sherif-11.github.io/leil-web/" target="_blank" rel="noopener" style="color:var(--gold)">amr-sherif-11.github.io/leil-web</a></p>' +
      '<p class="small">النسخة دي مفيهاش تثبيت PWA (شغالة كصفحة عادية).</p></div>' +
      '<div class="card"><h3>البيانات</h3><p class="small">المفاتيح والمحادثات والمهام متخزنة على جهازك انت بس. مفيش سيرفر بيقرا حاجة.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="export">تصدير كل حاجة</button><button class="mini gold" data-act="export-train">صدّر بياناتي للتدريب</button><button class="mini" data-act="mem-export">تصدير الذاكرة</button><button class="mini" data-act="mem-import">استيراد الذاكرة</button><button class="mini" data-act="clear">مسح كل البيانات</button></div>' +
      '<input type="file" id="mem-file" accept="application/json" hidden></div>' +
      (isDesktop() ? '<div class="card"><h3>المتصفح والملفات (كمبيوتر)</h3><p class="small">على الكمبيوتر ينفع توصّل ليل بمتصفح جهازك وملفاته عن طريق سكربت صغير بتشغله انت. الخطوات في ملف bridge/README.md جوه حزمة المشروع.</p></div>' : '');
  }

  /* ---------- toast / typing ---------- */
  function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, 2400); }
  function autosize() { const i = $('#input'); if (!i) return; i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 160) + 'px'; }
  function whyText(w) { return ({ rate:'خلص الحد مؤقتاً', auth:'مفتاح مرفوض', paid:'بيطلب رصيد', server:'مشكلة عند المزوّد',
    network:'مشكلة شبكة', cors:'المتصفح بيمنع الاتصال — محتاج سكربت الكمبيوتر', empty:'رد فاضي', other:'فشل' })[w] || (w || 'فشل'); }
  function typingNode(name) {
    const d = document.createElement('div');
    d.className = 'msg bot'; d.id = 'typing';
    d.innerHTML = '<div class="avatar">' + ICON_MOON + '</div><div class="bubble"><div class="typing"><i></i><i></i><i></i></div>' +
      '<div class="meta"><span class="pill" id="route-pill">' + esc(name || 'ليل بيفكر…') + '</span></div></div>';
    return d;
  }

  /* ---------- voice input (Web Speech) ---------- */
  const srCtor = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  let recog = null, recogOn = false, recogBase = '';
  function micStop() { recogOn = false; const b = $('#btn-mic'); if (b) b.classList.remove('on'); const i = $('#input'); if (i) i.placeholder = 'اكتب رسالتك لليل…'; }
  function toggleMic() {
    const SR = srCtor();
    if (!SR) return toast('الصوت مش مدعوم في المتصفح ده — جرّب كروم');
    if (recogOn) { try { recog.stop(); } catch (e) {} return; }
    const input = $('#input');
    try {
      recog = new SR();
      recog.lang = 'ar-EG'; recog.interimResults = true; recog.continuous = false; recog.maxAlternatives = 1;
      recogBase = (input.value || '').trim();
      recog.onstart = () => { recogOn = true; const b = $('#btn-mic'); if (b) b.classList.add('on'); input.placeholder = 'اتكلم… ليل بيسمع'; };
      recog.onresult = ev => {
        let txt = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
        input.value = (recogBase ? recogBase + ' ' : '') + txt.trim();
        autosize();
      };
      recog.onerror = ev => {
        micStop();
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('لازم تسمح للميكروفون من إعدادات المتصفح');
        else if (ev.error === 'no-speech') toast('مسمعتش حاجة — جرّب تاني');
        else if (ev.error !== 'aborted') toast('الصوت وقف: ' + ev.error);
      };
      recog.onend = () => {
        micStop();
        const v = (input.value || '').trim();
        if (v && v !== recogBase) setTimeout(() => { if (!busy && $('#input') && $('#input').value.trim()) send(); }, 260);
      };
      recog.start();
    } catch (e) { micStop(); toast('مش قادر أفتح الميكروفون'); }
  }

  /* ---------- chat send ---------- */
  async function send() {
    if (busy) return;
    const input = $('#input');
    const docs = pending.filter(p => p.doc).map(p => p.doc);
    let text = input.value.trim();
    if (!text && !docs.length) return;
    if (!text && docs.length) text = 'لخصلي الملف ده';
    let docBudget = S.ctxChars || 24000;
    if (NATIVE.ready) {
      const engCtx = Number(NATIVE.ctx || 0) || 2048;
      docBudget = Math.max(1200, Math.min(docBudget, Math.floor((engCtx - 900) * 3)));
    }
    const ctx = docs.length ? FILES.buildContext(docs, text, docBudget) : { text: '', used: [] };
    const imgs = docs.length ? FILES.imagesFor(docs) : [];
    const fileMeta = docs.map(d => ({
      name: d.name, kind: d.kind,
      meta: d.kind === 'pdf' ? d.pages + ' صفحة' : d.kind === 'image' ? 'صورة' : Math.round(String(d.text || '').split(/\s+/).length) + ' كلمة'
    }));
    const thumbs = docs.map(d => d.thumb).filter(Boolean);
    const c = ensureChat();
    learnAboutYou(text);
    const lastBot = [...c.msgs].reverse().find(m => m.role === 'assistant');
    if (lastBot && LEARN.isCorrection(text)) {
      const hurt = LEARN.markHit(rules);
      if (hurt && hurt.active === false) { saveRules(); toast('قاعدة اتوقفت لأنها بتتكرر'); }
      extractRule(lastBot.content, text).then(cleanRule => {
        const r = LEARN.addRule(rules, lastBot.content.slice(0, 300), cleanRule, 'تصحيح في الشات');
        if (r) { saveRules(); toast('اتعلمت قاعدة: ' + cleanRule.slice(0, 40)); if (view === 'learned') render(); }
      });
    }
    if (!c.title) c.title = titleFor(text);
    c.msgs.push({ role:'user', content:text, files:fileMeta.length ? fileMeta : null, thumbs:thumbs.length ? thumbs : null, ts:Date.now() }); c.ts = Date.now();
    input.value = ''; autosize(); saveChats(); indexMemory(text, 'chat', c.id); saveMem(); render();
    try { await ensureSummary(c); } catch (e) {}
    /* محرك الكمبيوتر متاح بس مش محمّل؟ نشغّله الأول بدل ما الرسالة تفشل */
    if (NATIVE.available && !NATIVE.ready && !cloudFirst()) {
      try {
        toast('بشغّل المحرك المحلي…');
        await fetch(bridgeBase() + '/api/llm?start', { signal: (AbortSignal.timeout ? AbortSignal.timeout(120000) : undefined) });
        for (let i = 0; i < 30 && !NATIVE.ready; i++) { await probeNative(); if (!NATIVE.ready) await new Promise(r => setTimeout(r, 1000)); }
      } catch (e) {}
    }
    if (S.sovereign && !anyLocal() && S.fullAccess) {
      /* وصول كامل: مش بنقف قدامه — بنكمّل على السحابة ونقول إن ده اللي حصل */
      S.cloudOn = true; saveSettings(); logLimit('السحابة', 'مقفول', 'مفتوح (وصول كامل)');
      toast('وصول كامل: بستخدم السحابة');
    } else if (S.sovereign && !anyLocal() && !NATIVE.ready) {
      c.msgs.push({ role:'assistant', provider:'محلي', route:'سيادي',
        content:'**الموديل المحلي مش محمّل على جهازك لسه.**\n\nالوضع السيادي شغال — مفيش أي طلب بيطلع بره الجهاز، فمش هبعت رسالتك لحد.\n\nقدامك حلين:\n\n**١. نزّل موديل صغير (مرة واحدة):** الإعدادات ← المحرك المحلي ← «أسرع · ~٢٥٠ ميجا» ← نزّل الموديل.\n\n**٢. فعّل السحابة مؤقتاً:** الإعدادات ← «اسمح بالسحابة» — مكتوب جنبها إنها بتبعت كلامك لشركة بره. اقفلها تاني في أي وقت.\n\n' + (isDesktop() ? 'على الكمبيوتر المحلي بينفع للشغل اليومي.' : 'على الموبايل المحلي بطيء — قِسته **٠.٥ كلمة/ثانية** على نواتين، يعني رد قصير ممكن ياخد دقيقة.'), ts:Date.now() });
      saveChats(); render(); return;
    }
    const routeCat = classifyRequest(text, { offline: S.engine === 'local' });
    let routeOrder = S.routing === 'manual' ? S.order.slice() : routeFor(routeCat);
    /* لو المسار المحلي بس والموديل مش محمّل — منسيبش الرسالة تفشل: نروح للسحابة ونقول كده */
    if (!routeOrder.length || routeOrder.every(id => id === 'local')) {
      /* محرك الكمبيوتر جاهز؟ نفضل محلي ومش نروح للسحابة */
      if (!NATIVE.ready) {
        routeOrder = S.routing === 'manual' ? (S.order || []).filter(id => id !== 'local') : routeFor('general');
        if (!routeOrder.length) routeOrder = E.PROVIDERS.filter(p => !p.needsKey || (S.providers[p.id] || {}).key).map(p => p.id);
      }
    }
    const localMissed = routeCat === 'offline' && !anyLocal();
    busy = true; $('#btn-send').disabled = true;
    $('#view').appendChild(typingNode());
    window.scrollTo({ top: document.body.scrollHeight });
    try {
      if (imageMode) {
        let ip = text;
        try {
          const tr = await E.chat(S, 'Convert the image request into one short, vivid English image-generation prompt (max 30 words). Output only the prompt.', [{ role:'user', content:text }]);
          if (tr && tr.text) ip = tr.text.replace(/^["'`]+|["'`]+$/g, '').trim();
        } catch (e) {}
        const img = await E.image(S, ip);
        c.msgs.push({ role:'assistant', content:text, image:img.url, provider:img.provider, model:img.model, ts:Date.now() });
      } else if ((routeCat === 'offline' || S.offline || docs.length) && !imgs.length && (anyLocal() || NATIVE.ready) && S.engine !== 'cloud' && !cloudFirst()) {
        let localDone = false;
        try {
          const hist = histWithDocs(c, -6, ctx, null);
          const tnode = document.getElementById('typing');
          const bubble = tnode && tnode.querySelector('.bubble');
          const pill = document.getElementById('route-pill');
          if (pill) pill.textContent = 'بيشتغل على جهازك — محلي';
          let acc = '';
          const t0 = Date.now();
          let toks = 0;
          const _wa = !!(window.LeilWllama && window.LeilWllama.isLoaded());
          const ENG = _wa ? window.LeilWllama : LOCAL;
          /* محرك الكمبيوتر (llama.cpp أصلي) بيمسك الأول لو شغال — وأسرع بكتير من WASM */
          const _useNative = !!NATIVE.ready;
          let _sys = (_useNative || _wa) ? localSystemPrompt() : systemPrompt(true);
          /* القواعد اللي اتعلمتها من تصحيحاته لازم توصل للموديل المحلي كمان مش للسحابة بس */
          const _rb = LEARN.promptBlock(rules);
          if (_rb) { _sys += '\n\n' + _rb.slice(0, 1200); saveRules(); }
          if (NATIVE.available) { const _mc = await memContext(text); if (_mc) _sys += '\n\n' + _mc; }
          const _onTok = (tok, all) => {
            acc = all; toks += String(tok || '').split(/\s+/).filter(Boolean).length;
            const secs = Math.max(0.5, (Date.now() - t0) / 1000);
            const rate = (toks / secs).toFixed(1);
            const mb = memMB();
            if (bubble) bubble.innerHTML = md(all) + '<div class="meta"><span class="pill">محلي · على جهازك' +
              (mb ? ' · ' + mb + ' ميجا' : '') + ' · ' + rate + ' كلمة/ث</span></div>';
            window.scrollTo({ top: document.body.scrollHeight });
          };
          let out = '';
          let _think = null;
          if (_useNative) {
            if (pill) pill.textContent = 'كمبيوتر · llama.cpp أصلي';
            try {
              if (window.LeilAgent && S.agent !== false) {
                AG.state = { plan: [], steps: [], stepText: [], tools: [], phase: '', text: '' };
                const ag = await window.LeilAgent.run({
                  text: text, hist: hist, system: _sys, bridge: bridgeBase(), maxTools: 5,
                  chat: function (s2, ms2, t2, eff2, cap2) { return nativeChatRaw(s2, ms2, t2, eff2, cap2); },
                  confirm: agConfirm,
                  onEvent: function (e) { agPaint(e, bubble, pill); }
                });
                out = ag.final; _think = ag.think;
                if (!String(out || '').trim()) out = (ag.think && ag.think.draft) || '';
              } else {
                out = await nativeChat(_sys, hist, _onTok);
              }
            }
            catch (e) {
              /* الجسر وقع في النص: نرجع لـwllama لوحده */
              NATIVE.ready = false; NATIVE.err = String((e && e.message) || e);
              if (pill) pill.textContent = 'الجسر وقع — بنرجع للمحلي في التاب';
              if (_wa || LOCAL.isLoaded()) out = await ENG.chat(_sys, hist, _onTok); else throw e;
            }
          } else {
            out = cleanReply(await ENG.chat(_sys, hist, _onTok));
          }
          if (!String(out || '').trim()) {
            out = '**الموديل مردّش بكلام.** جرّب تقصّر سؤالك، أو غيّر أسلوب الرد من الإعدادات ← إعدادات التوليد.';
          }
          recordOutcome(routeCat, 'local', true);
          const _eng = (window.LeilWllama && window.LeilWllama.isLoaded()) ? window.LeilWllama : LOCAL;
          const _prov = _useNative ? 'كمبيوتر · llama.cpp' : 'محلي';
          const _model = _useNative ? String(NATIVE.model || '').replace(/\.gguf$/i, '') : String((_eng.info().model || '')).split('-').slice(0, 3).join('-');
          c.msgs.push({ role:'assistant', content: out || acc, provider: _prov, model:_model, route: _useNative ? 'llama.cpp أصلي' : CAT_LABEL[routeCat], think: _think || null, mem: (MEMINFO.last && MEMINFO.last.length) ? MEMINFO.last : null, docs: (ctx && ctx.used && ctx.used.length) ? ctx.used : null, ts:Date.now() });
          memSave(text, 'user', c.id); memSave(out || acc, 'assistant', c.id);
          localDone = true;
        } catch (e) { localState.error = 'المحلي فشل: ' + e.message; try { console.error('LOCALFAIL ' + (e && e.message) + ' | ' + ((e && e.stack) || '').slice(0, 400)); } catch (x) {} }
        if (!localDone) {
          const hist = histWithDocs(c, isDesktop() ? -24 : -12, ctx, imgs);
          const res = await E.chat({ order: routeOrder, providers: S.providers }, systemPrompt(false, text), hist, a => {
            const pill = document.getElementById('route-pill');
            if (pill) pill.textContent = 'بيجرّب ' + a.name + ' · ' + a.model;
          });
          const skipped = res.attempts.filter(x => x.why && x.why !== 'auth' && x.why !== 'empty').map(x => x.name);
          recordOutcome(routeCat, res.provider.id, true);
          (res.attempts || []).forEach(a => { if (a.why && a.why !== 'auth' && a.why !== 'empty') recordOutcome(routeCat, a.id, false); });
          c.msgs.push({ role:'assistant', content:res.text, provider:res.provider.name, model:res.model,
            fallback:skipped.length ? skipped : null, route: localMissed ? 'سحابة (المحلي مش محمّل)' : CAT_LABEL[routeCat], docs: (ctx && ctx.used && ctx.used.length) ? ctx.used : null, ts:Date.now() });
          indexMemory(res.text, 'chat', c.id);
        }
      } else {
        const hist = histWithDocs(c, isDesktop() ? -24 : -12, ctx, imgs);
        let res;
        try {
          res = await E.chat({ order: routeOrder, providers: S.providers }, systemPrompt(false, text), hist, a => {
            const pill = document.getElementById('route-pill');
            if (pill) pill.textContent = 'بيجرّب ' + a.name + ' · ' + a.model;
          });
        } catch (cerr) {
          /* الوضع المختلط: لو السحابة وقعت والنت قطع، نرجع للمحلي بدل ما الرسالة تفشل */
          if (window.__leilMode() === 'mixed' && anyLocal()) {
            const pill = document.getElementById('route-pill');
            if (pill) pill.textContent = 'السحابة مش رادة — بنرجع للمحلي';
            const _wa2 = !!(window.LeilWllama && window.LeilWllama.isLoaded());
            const ENG2 = _wa2 ? window.LeilWllama : LOCAL;
            const out2 = await ENG2.chat(shortPrompt(), histWithDocs(c, -6, ctx, null), null);
            c.msgs.push({ role:'assistant', content: out2, provider:'محلي', model:String((ENG2.info().model || '')).split('-').slice(0,3).join('-'), route:'محلي (السحابة وقعت)', ts:Date.now() });
            indexMemory(out2, 'chat', c.id);
            res = null;
          } else { throw cerr; }
        }
        if (!res) { saveChats(); saveMem(); return; }
        const skipped = res.attempts.filter(x => x.why && x.why !== 'auth' && x.why !== 'empty').map(x => x.name);
        recordOutcome(routeCat, res.provider.id, true);
        (res.attempts || []).forEach(a => { if (a.why && a.why !== 'auth' && a.why !== 'empty') recordOutcome(routeCat, a.id, false); });
        c.msgs.push({ role:'assistant', content:res.text, provider:res.provider.name, model:res.model,
          fallback:skipped.length ? skipped : null, route: localMissed ? 'سحابة (المحلي مش محمّل)' : CAT_LABEL[routeCat], docs: (ctx && ctx.used && ctx.used.length) ? ctx.used : null, ts:Date.now() });
        indexMemory(res.text, 'chat', c.id);
      }
      saveChats(); saveMem();
    } catch (err) {
      const details = (err.attempts || []).map(a => '• ' + a.name + (a.model ? ' / ' + a.model : '') + ': ' + whyText(a.why) + (a.status ? ' (' + a.status + ')' : '')).join('\n');
      const visionHint = imgs.length && !Object.keys(S.providers || {}).some(id => {
        const pr = E.PROVIDERS.find(x => x.id === id);
        return pr && pr.vision && (S.providers[id] || {}).key;
      }) ? '\n\n**الصور محتاجة مزوّد بيفهم صور.** الوحيد المجاني اللي بيفهم صور هو Google AI Studio (Gemini) — ضيف مفتاحه من الإعدادات ← المزوّدون. الملفات النصية (PDF/Word/نص) شغالة عادي من غير أي مفتاح.' : '';
      c.msgs.push({ role:'assistant', provider:'خطأ', content: imageMode
        ? '**مش قادر أولّد صورة دلوقتي.**\n\n' + (details || err.message) + '\n\nأضمن حل: مفتاح Gemini مجاني من الإعدادات ← المزوّدون ← Google AI Studio.'
        : '**مفيش مزوّد ردّ.**\n\n' + (details || err.message) + visionHint + '\n\nالحل: الإعدادات ← المزوّدون: فعّل Pollinations (بدون مفتاح) أو ضيف مفتاح مجاني.' });
      saveChats();
    } finally {
      pending = []; renderAttachBar();
      busy = false; if ($('#btn-send')) $('#btn-send').disabled = false; render();
    }
  }

  /* ---------- tasks ---------- */
  function addTask(prompt, opts) {
    const t = { id: uid('t'), title: titleFor(prompt), prompt, status:'queued', createdAt: Date.now(), reportId: (opts && opts.reportId) || null };
    tasks.unshift(t); saveTasks(); runQueue(); return t;
  }
  function runningCount() { return tasks.filter(t => t.status === 'running').length; }
  async function runQueue() {
    const max = S.maxParallel || 2;
    while (runningCount() < max) {
      const next = tasks.filter(t => t.status === 'queued').slice(-1)[0];
      if (!next) break;
      runTask(next);
      await new Promise(r => setTimeout(r, 60));
    }
  }
  async function runTask(t) {
    t.status = 'running'; t.startedAt = Date.now(); saveTasks(); if (view === 'tasks') render();
    try {
      const res = await E.chat(S, systemPrompt(), [{ role:'user', content:t.prompt }]);
      t.result = res.text; t.provider = res.provider.name; t.model = res.model;
      t.status = 'done'; t.finishedAt = Date.now();
      indexMemory(t.prompt + ' → ' + res.text, 'task', t.id);
      if (t.reportId) {
        const r = reports.find(x => x.id === t.reportId);
        if (r) { r.items = [{ ts: Date.now(), text: res.text }].concat(r.items || []).slice(0, 20); r.lastRun = Date.now(); saveReports(); }
      }
      saveMem();
    } catch (e) {
      t.status = 'failed'; t.error = (e.attempts || []).map(a => a.name + ': ' + whyText(a.why)).join(' · ') || e.message;
    }
    saveTasks(); if (view === 'tasks') render(); runQueue();
  }
  function checkReports() {
    const now = Date.now();
    reports.forEach(r => {
      if (!r.enabled) return;
      const due = !r.lastRun || (now - r.lastRun) >= r.every * 60000;
      if (!due) return;
      if (tasks.some(t => t.reportId === r.id && (t.status === 'queued' || t.status === 'running'))) return;
      addTask(r.prompt, { reportId: r.id });
      r.lastRun = now; saveReports();
    });
  }

  async function extractRule(wrong, right) {
    try {
      const res = await E.chat({ order: routeFor('general'), providers: S.providers },
        'حوّل تصحيح المستخدم إلى قاعدة واحدة قصيرة تبدأ بفعل أمر. بلا شرح، بلا اقتباس، بلا مقدمات، بلا علامات. سطر واحد فقط.',
        [{ role:'user', content: 'الرد السابق: ' + String(wrong || '').slice(0, 400) + '\nتصحيح المستخدم: ' + String(right || '') }]);
      const line = String(res.text || '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
      const t = line.replace(/^["'«»\-•*\d.\s]+/, '').trim();
      return (t.length > 3 && t.length < 300) ? t : LEARN.clean(right);
    } catch (e) { return LEARN.clean(right); }
  }
  function deskCardHTML() {
    const st = desk.checked ? (desk.available ? '<span class="st done">شغال مسرّع</span>' : '<span class="st">مش جاهز</span>') : '<span class="st">بيتأكد…</span>';
    const d = desk.dl;
    const pct = d && d.total ? Math.round(d.received / d.total * 100) : 0;
    return '<div class="card"><h3>محرك الكمبيوتر (llama.cpp)' + st + '</h3>' +
      '<p class="small">ده أسرع بكتير من المتصفح. السكربت بيستخدمه لوحده لما يلاقيه، وإلا بيرجع للمتصفح.</p>' +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="desk-ping">افحص</button>' +
      '<button class="mini gold" data-act="desk-dl-small">نزّل موديل صغير (~105 ميجا)</button>' +
      '<button class="mini" data-act="desk-dl-big">نزّل 3B (~1.9 جيجا)</button>' +
      '<button class="mini" data-act="desk-dl-7b">نزّل 7B (~4.7 جيجا)</button></div>' +
      '<p class="small" style="color:var(--gold)">على 8 جيجا، الـ7B هيضغط على ويندوز والمتصفح. لو الجهاز بقى تقيل، انزل لـ3B.</p>' +
      (d && d.downloading ? '<div style="margin-top:10px"><div style="height:8px;background:var(--card2);border-radius:8px;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:var(--gold)"></div></div>' +
        '<p class="small" style="margin-top:6px">' + pct + '% · ' + Math.round((d.received || 0) / 1048576) + ' ميجا من ' + Math.round((d.total || 0) / 1048576) + '</p>' +
        '<button class="mini" data-act="desk-cancel">إلغاء التنزيل</button></div>' : '') +
      (d && d.error ? '<p class="small" style="color:var(--danger)">' + esc(d.error) + '</p>' : '') +
      '<div class="row-inline" style="margin-top:8px"><button class="mini" data-act="desk-test">اختبر السرعة</button>' +
      (desk.speed ? '<span class="badge on">' + esc(desk.speed) + '</span>' : '') + '</div>' +
      '<p class="small" style="margin-top:6px">' + (desk.model ? 'الموديل: ' + esc(desk.model) : 'مفيش موديل متحمّل') + '</p></div>';
  }
  async function deskPing() {
    try {
      const r = await fetch((S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, '') + '/api/llm?ping=1');
      const j = await r.json();
      desk = { checked:true, available:!!j.available, backend:j.backend || '', model:j.model || '', dl:desk.dl, speed:desk.speed };
    } catch (e) { desk = { checked:true, available:false, backend:'', model:'', dl:desk.dl, speed:'' }; }
    render();
  }
  async function deskDownload(size) {
    const base = (S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, '');
    const pick = size === '7b'
      ? ['https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf', 'qwen2.5-7b-instruct-q4_k_m.gguf']
      : size === 'big'
      ? ['https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/Qwen2.5-3B-Instruct-Q4_K_M.gguf', 'qwen2.5-3b-instruct-q4_k_m.gguf']
      : ['https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q4_K_M.gguf', 'smollm2-135m-q4km.gguf'];
    try {
      await fetch(base + '/api/llm?download=' + encodeURIComponent(pick[0]) + '&name=' + encodeURIComponent(pick[1]));
      const poll = setInterval(async () => {
        try {
          const j = await (await fetch(base + '/api/llm?status=1')).json();
          desk.dl = j; render();
          if (!j.downloading) { clearInterval(poll); deskPing(); }
        } catch (e) { clearInterval(poll); }
      }, 1200);
    } catch (e) { toast('مش قادر أبدأ التنزيل'); }
  }
  async function deskTest() {
    const base = (S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, '');
    toast('بختبر السرعة…');
    try {
      const j = await (await fetch(base + '/api/llm?prompt=' + encodeURIComponent('Say OK in one word'))).json();
      if (j.error) return toast(j.error.slice(0, 60));
      desk.speed = j.tokPerSec ? j.tokPerSec + ' توكن/ث (llama.cpp)' : 'رد بدون قياس';
      render(); toast(desk.speed);
    } catch (e) { toast('مفيش اتصال بالسكربت'); }
  }
  async function testAllProviders() {
    toast('بجرب كل مزوّد…');
    const out = [];
    for (const p of E.PROVIDERS) {
      const c = S.providers[p.id] || {};
      if (c.enabled === false) { out.push([p.name, 'متوقف']); continue; }
      if (p.needsKey && !c.key) { out.push([p.name, 'مفيش مفتاح']); continue; }
      try {
        const r = await E.chat({ order:[p.id], providers:{ [p.id]: c } }, 'رد بكلمة واحدة.', [{ role:'user', content:'قل تمام' }], null, 25000);
        out.push([p.name, 'رد ✓ ' + r.model]);
      } catch (e) { out.push([p.name, 'فشل: ' + whyText((e.attempts && e.attempts[0] || {}).why)]); }
    }
    provTest = out; render();
    toast('خلص — ' + out.filter(x => x[1].startsWith('رد')).length + ' شغال');
  }
  async function runChecks() {
    if (S.sovereign) { return; }   /* مفيش أي فحص شبكي في الوضع السيادي */
    toast('بفحص… (ثواني)');
    checks = await CHECK.run(S, LOCAL.info());
    save('leil.checks', checks);
    render();
    toast('أخضر ' + checks.summary.green + ' · أصفر ' + checks.summary.yellow + ' · أحمر ' + checks.summary.red);
  }
  async function loadOrFree() {
    toast('بجيب اللستة الحية…');
    const r = await CHECK.freeOpenRouter();
    orFree = r.free || [];
    render();
    toast(orFree.length ? orFree.length + ' موديل مجاني' : 'مش قادر أجيب اللستة');
  }
  async function startLocal() {
    /* فحص الميزانية الأول — قبل أي حاجة تانية، ومن غير ما نطلب WebGPU */
    const wantId = S.localChoice || 'fast';
    const cost = modelCost(wantId);
    if (S.ignoreBudget === false && ramBudgetGB() && cost > ramBudgetGB()) {
      localState = { progress:0, ready:false, loading:false, model:'', error:'budget',
        text:'الموديل «' + (MODEL_LABEL[wantId] || wantId) + '» محتاج ~' + cost + ' جيجا رام، وميزانية جهازك ' + ramBudgetGB() + ' جيجا. انت قافل «تكمّل براحتك» في الإعدادات، فمش هنحمّل.' };
      render(); return;
    }
    if (ramBudgetGB() && cost > ramBudgetGB()) toast('الموديل أكبر من ميزانية الجهاز — بنكمّل عادي');
    const dm = navigator.deviceMemory || 0;
    if (dm && dm < 2) toast('الجهاز ده ' + dm + ' جيجا رام — التحميل ممكن يعلّق، بس بنكمّل زي ما طلبت');
    localState = { progress:0, text:'بنجهّز…', loading:true, ready:false, model:'', error:'' };
    render();
    /* LeilLocal عنده probe مش supported — والـprobe نفسه بيرجع cpu لو WebGPU مش متاح */
    let sup = { ok: true, mode: 'cpu' };
    if (S.localBackend !== 'cpu') {
      try {
        sup = await Promise.race([
          LOCAL.probe().then(r => ({ ok: true, mode: r.mode, why: r.why })),
          new Promise(r => setTimeout(() => r({ ok: true, mode: 'cpu', slow: true, why: 'WebGPU مردّش في الوقت' }), 5000))
        ]);
      } catch (e) { sup = { ok: true, mode: 'cpu', why: String(e.message || e) }; }
    }
    if (sup.slow) { try { LOCAL.setBackend('cpu'); } catch (e) {} localState.text = 'WebGPU مردّش في الوقت — بنكمل على المعالج'; render(); }
    if (!sup.ok) {
      localState.loading = false;
      localState.text = 'جهازك أو متصفحك مش بيدعم WebGPU (' + sup.why + '). التطبيق هيستخدم السحابة بدل منه.';
      render(); return;
    }
    try {
      if (LOCAL.setThreads) LOCAL.setThreads(threadsFor());
      const loadT0 = Date.now();
      window.__leilAllowModel = true;   /* استثناء مؤقت وصريح: تحميل الموديل بس */
      const r = await LOCAL.load(S.localChoice, p => {
        localState.progress = p.progress;
        const el2 = Math.round((Date.now() - loadT0) / 1000);
        localState.text = (p.progress >= 1)
          ? (el2 > 240
              ? 'الموديل اتحمّل بس التجهيز بطيء (' + el2 + ' ث) — استنى شوية، أو جرّب موديل أصغر من الإعدادات.'
              : 'بجهّز الموديل… ' + el2 + ' ث (تحميل خلص، بجهّز الذاكرة)')
          : (p.text || '');
        const bar = document.querySelector('#local-bar > div');
        if (bar) bar.style.width = Math.min(100, Math.max(0, Math.round((p.progress || 0) * 100))) + '%';
        const t = document.querySelector('#local-bar');
        if (t && t.nextElementSibling) t.nextElementSibling.textContent = localState.text;
      });
      const mname = String(r.model || r.modelId || S.localChoice || '').split('/').pop();
      localState = { progress:1, text:'جاهز: ' + mname, loading:false, ready:true, model:mname, error:'' };
      render(); toast('المحرك المحلي جاهز');
    } catch (e) {
      localState = { progress:0, text:'فشل التحميل: ' + e.message, loading:false, ready:false, model:'', error:e.message };
      render();
    } finally {
      window.__leilAllowModel = false;
    }
  }
  async function testLocal() {
    if (!LOCAL.isLoaded()) return toast('حمّل الموديل الأول');
    toast('بختبر الموديل المحلي…');
    const t0 = Date.now();
    try {
      const out = await LOCAL.chatWithWatchdog('Answer in one short sentence.', [{ role:'user', content:'Say OK' }], null, 60000);
      const sec = Math.max(0.1, (Date.now() - t0) / 1000);
      const words = String(out || '').split(/\s+/).filter(Boolean).length;
      const rate = (words / sec).toFixed(1);
      localState.text = 'المحلي شغال: ' + words + ' كلمة في ' + sec.toFixed(1) + 'ث ≈ ' + rate + ' كلمة/ثانية';
      render(); toast('شغال ✓ ' + rate + ' كلمة/ث');
    } catch (e) {
      toast('المحلي مش قادر يرد هنا: ' + String(e.message || e).slice(0, 60));
    }
  }
  function importMemory(file) {
    if (!file) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const d = JSON.parse(fr.result);
        const addM = (d.mem || []).filter(x => x && x.text && !mem.some(y => y.key === x.key));
        const addR = (d.rules || []).filter(x => x && x.right && !rules.some(y => y.right === x.right));
        mem = addM.concat(mem); rules = addR.concat(rules);
        saveMem(); saveRules(); render(); toast('اتضاف ' + addM.length + ' مدخل و' + addR.length + ' قاعدة');
      } catch (e) { toast('الملف مش مقروء'); }
    };
    fr.readAsText(file);
  }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const pdel = e.target.closest('[data-pdel]');
    if (pdel) {
      const parts = pdel.getAttribute('data-pdel').split(':'), k = parts[0], i = Number(parts[1]);
      if (profile[k] && profile[k][i] !== undefined) { profile[k].splice(i, 1); profile.updated = Date.now(); saveProfile(); render(); }
      return;
    }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.getAttribute('data-act');
    const id = el.getAttribute('data-id');
    const n = +el.getAttribute('data-n');
    if (act === 'sug') { $('#input').value = el.getAttribute('data-v'); autosize(); $('#input').focus(); }
    else if (act === 'copy') {
      const c = activeChat(); const m = c && c.msgs[+el.getAttribute('data-i')];
      if (m && navigator.clipboard) navigator.clipboard.writeText(m.content).then(() => toast('اتنقل'));
    }
    else if (act === 'tab') { taskTab = el.getAttribute('data-v'); render(); }
    else if (act === 'task-add') {
      const p = $('#task-prompt').value.trim(); if (!p) return toast('اكتب المهمة');
      addTask(p); toast('المهمة اشتغلت'); render();
    }
    else if (act === 'task-del') { tasks = tasks.filter(t => t.id !== id); saveTasks(); render(); }
    else if (act === 'task-again') { const t = tasks.find(x => x.id === id); if (t) { t.status = 'queued'; t.result = ''; t.error = ''; saveTasks(); runQueue(); render(); } }
    else if (act === 'report-add') {
      const title = ($('#report-title').value || '').trim(), prompt = ($('#report-prompt').value || '').trim();
      if (!title || !prompt) return toast('اكتب الاسم والمحتوى');
      reports.unshift({ id: uid('r'), title, prompt, every: +($('#report-every').value || 360), enabled:true, lastRun:0, items: [] });
      saveReports(); render(); toast('اتضاف');
    }
    else if (act === 'report-toggle') { const r = reports.find(x => x.id === id); if (r) { r.enabled = !r.enabled; saveReports(); render(); } }
    else if (act === 'report-del') { reports = reports.filter(r => r.id !== id); saveReports(); render(); }
    else if (act === 'report-run') { const r = reports.find(x => x.id === id); if (r) { addTask(r.prompt, { reportId:r.id }); r.lastRun = Date.now(); saveReports(); toast('بيتجهز'); } }
    else if (act === 'mem-add-open') { const b = $('#mem-add'); if (b) b.hidden = !b.hidden; }
    else if (act === 'mem-add') {
      const v = ($('#mem-new').value || '').trim(); if (!v) return;
      mem.unshift({ id: uid('m'), key: 'note:' + v.slice(0, 40), ts: Date.now(), text: v, source:'note', ref:'' });
      saveMem(); render(); toast('اتحفظ');
    }
    else if (act === 'mem-open') { const ref = el.getAttribute('data-ref'); if (ref && chats.some(c => c.id === ref)) { activeId = ref; localStorage.setItem(LS.active, ref); view = 'chat'; render(); } }
    else if (act === 'skill-toggle') {
      if (S.activeSkills.includes(n)) S.activeSkills = S.activeSkills.filter(x => x !== n); else S.activeSkills.push(n);
      saveSettings(); render();
    }
    else if (act === 'skill-clear') { S.activeSkills = []; saveSettings(); render(); }
    else if (act === 'prov-up' || act === 'prov-down') {
      const i = S.order.indexOf(id), j = i + (act === 'prov-up' ? -1 : 1);
      if (j >= 0 && j < S.order.length) { S.order.splice(i, 1); S.order.splice(j, 0, id); saveSettings(); render(); }
    }
    else if (act === 'prov-toggle') { const c = S.providers[id]; c.enabled = c.enabled === false; saveSettings(); render(); }
    else if (act === 'prov-save') {
      const v = ($('#key-' + id).value || '').trim(); if (!v) return toast('الصق المفتاح الأول');
      S.providers[id].key = v; S.providers[id].enabled = true; saveSettings();
      E.listModels(E.PROVIDERS.find(p => p.id === id), v).then(ms => {
        if (ms && ms.length) { S.providers[id].model = ms[0]; saveSettings(); }
        toast('اتحفظ'); render();
      });
    }
    else if (act === 'prov-test') {
      const p = E.PROVIDERS.find(x => x.id === id), c = S.providers[id];
      toast('بختبر…');
      E.chat({ order:[id], providers:{ [id]: c } }, 'رد بكلمة واحدة.', [{ role:'user', content:'قل: تمام' }])
        .then(r => toast('شغال ✓ ' + r.provider.name)).catch(e => toast('فشل: ' + whyText((e.attempts && e.attempts[0] || {}).why)));
    }
    else if (act === 'prov-models') {
      const p = E.PROVIDERS.find(x => x.id === id), c = S.providers[id];
      toast('بجيب الموديلات…');
      E.listModels(p, c.key).then(ms => { if (ms && ms.length) { S.providers[id].model = ms[0]; p.models = ms.slice(0, 40); saveSettings(); } toast(ms.length + ' موديل'); render(); });
    }
    else if (act === 'set-theme') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; saveSettings(); applyTheme(); render(); }
    else if (act === 'set-routing') { S.routing = S.routing === 'manual' ? 'auto' : 'manual'; saveSettings(); render(); }
    else if (act === 'set-index') { S.indexSkills = !S.indexSkills; saveSettings(); render(); }
    else if (act === 'set-extra-save') { S.extra = $('#set-extra').value; saveSettings(); toast('اتحفظ'); }
    else if (act === 'export-train') {
      const rows = buildTrainingRows();
      const jsonl = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
      try { window.__lastExport = { rows: rows.length, bytes: jsonl.length, sample: jsonl.slice(0, 400) }; } catch (e) {}
      const blob = new Blob([jsonl], { type:'application/x-ndjson' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'leil-train.jsonl'; a.click();
      toast('اتصدّر ' + rows.length + ' محادثة للتدريب');
    }
    else if (act === 'export') {
      const blob = new Blob([JSON.stringify({ settings:{ ...S, providers: Object.fromEntries(Object.entries(S.providers).map(([k,v]) => [k, { ...v, key:'' }])) }, chats, tasks, reports, mem }, null, 2)], { type:'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'leil-backup.json'; a.click();
    }
    else if (act === 'clear') {
      if (!confirm('تمسح المحادثات والمهام والذاكرة؟ المفاتيح هتفضل.')) return;
      chats = []; tasks = []; reports = []; mem = []; activeId = null;
      saveChats(); saveTasks(); saveReports(); saveMem(); localStorage.removeItem(LS.active); render(); toast('اتمسح');
    }
    else if (act === 'fix') {
      const c = activeChat(); const m = c && c.msgs[+el.getAttribute('data-i')];
      if (!m) return;
      const right = window.prompt('إيه اللي كان صح؟ (هيتحول قاعدة يتعلمها ليل)');
      if (!right) return;
      extractRule(m.content, right).then(cleanRule => {
        if (LEARN.addRule(rules, m.content.slice(0, 300), cleanRule, 'زر صحّح')) { saveRules(); toast('اتعلمت: ' + cleanRule.slice(0, 40)); render(); }
      });
    }
    else if (act === 'check-all') runChecks();
    else if (act === 'desk-ping') deskPing();
    else if (act === 'desk-dl-small') deskDownload('small');
    else if (act === 'desk-dl-big') deskDownload('big');
    else if (act === 'desk-dl-7b') deskDownload('7b');
    else if (act === 'desk-cancel') fetch((S.bridgeUrl || 'http://127.0.0.1:8787').replace(/\/$/, '') + '/api/llm?cancel=1').then(() => toast('اتلغى'));
    else if (act === 'desk-test') deskTest();
    else if (act === 'prov-test-all') testAllProviders();
    else if (act === 'or-free') loadOrFree();
    else if (act === 'or-pick') { S.providers.openrouter.model = el.getAttribute('data-v'); saveSettings(); render(); toast('اتظبط: ' + el.getAttribute('data-v')); }
    else if (act === 'speak') {
      const c = activeChat(); const m = c && c.msgs[+el.getAttribute('data-i')];
      if (!m || !window.speechSynthesis) return toast('النطق مش مدعوم هنا');
      const u = new SpeechSynthesisUtterance(String(m.content).replace(/[*_`#]/g, '').slice(0, 1200));
      u.lang = 'ar-EG'; speechSynthesis.cancel(); speechSynthesis.speak(u); toast('بيتكلم');
    }
    else if (act === 'cat-filter') { catalogFilter = el.getAttribute('data-v'); render(); }
    else if (act === 'rule-add') {
      const v = window.prompt('اكتب القاعدة اللي عايز ليل يلتزم بيها:'); if (!v) return;
      if (LEARN.addRule(rules, '', v, 'قاعدة يدوية')) { saveRules(); render(); toast('اتحفظت'); }
    }
    else if (act === 'rule-del') { rules = rules.filter(r => r.id !== id); saveRules(); render(); }
    else if (act === 'rule-toggle') {
      const r = rules.find(x => x.id === id);
      if (r) { r.active = r.active === false; r.off = r.active ? '' : 'موقوفة مؤقتًا — مش بتتطبق'; saveRules(); render(); toast(r.active ? 'القاعدة شغالة' : 'القاعدة اتوقفت مؤقتًا'); }
    }
    else if (act === 'rule-edit') {
      const r = rules.find(x => x.id === id);
      if (r) { const v = prompt('عدّل القاعدة:', r.right); if (v && v.trim().length > 3) { r.right = v.trim(); r.ts = Date.now(); saveRules(); render(); toast('اتعدلت'); } }
    }
    else if (act === 'leil-export') {
      const data = { app:'leil', v:1, at:Date.now(), chats: chats, rules: rules, mem: mem, profile: profile };
      const blob = new Blob([JSON.stringify(data, null, 1)], { type:'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'leil-export-' + new Date().toISOString().slice(0,10) + '.json'; a.click();
      toast('اتصدّر');
    }
    else if (act === 'leil-import') {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
      inp.onchange = function () {
        const f = inp.files && inp.files[0]; if (!f) return;
        const rd = new FileReader();
        rd.onload = function () {
          try {
            const d = JSON.parse(String(rd.result || '{}'));
            if (Array.isArray(d.chats)) { chats = d.chats.concat(chats.filter(c => !d.chats.some(x => x.id === c.id))); saveChats(); }
            if (Array.isArray(d.rules)) { rules = d.rules.concat(rules.filter(r => !d.rules.some(x => x.id === r.id))); saveRules(); }
            if (Array.isArray(d.mem)) { mem = d.mem.concat(mem.filter(m2 => !d.mem.some(x => x.id === m2.id))); saveMem(); }
            if (d.profile && d.profile.name) { profile = d.profile; saveProfile(); }
            render(); toast('اتستورد: ' + (d.chats || []).length + ' محادثة و' + (d.rules || []).length + ' قاعدة');
          } catch (e) { toast('الملف مش مفهوم'); }
        };
        rd.readAsText(f);
      };
      inp.click();
    }
    else if (act === 'lskill-add') {
      S.learnedSkills = (S.learnedSkills || []).concat([{ id: el.getAttribute('data-id'), title: el.getAttribute('data-title'), prompt: el.getAttribute('data-prompt'), ts: Date.now() }]);
      saveSettings(); render(); toast('اتضافت للمهارات');
    }
    else if (act === 'lskill-del') { S.learnedSkills = (S.learnedSkills || []).filter(x => x.id !== id); saveSettings(); render(); }
    else if (act === 'local-load') startLocal();
    else if (act === 'local-test') { testLocal(); }
    else if (act === 'local-smaller') {
      const order = ['smart', 'balanced', 'fast'];
      const cur = S.localChoice || 'fast';
      const next = order[Math.min(order.length - 1, order.indexOf(cur) + 1)] || 'fast';
      if (next === cur) { toast('ده أصغر موديل في المتصفح — حزمة الكمبيوتر فيها 3B و7B'); return; }
      S.localChoice = next; saveSettings();
      try { LOCAL.cancel(); } catch (e) {}
      render(); toast('بنجرب ' + (MODEL_LABEL[next] || next));
      startLocal();
    }
    else if (act === 'local-cancel') { LOCAL.cancel(); localState.loading = false; localState.text = 'اتلغى'; render(); toast('اتلغى'); }
    else if (act === 'mem-export') {
      const blob = new Blob([JSON.stringify({ mem, rules }, null, 2)], { type:'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'leil-memory.json'; a.click();
    }
    else if (act === 'mem-import') { const f = $('#mem-file'); if (f) f.click(); }
    else if (act === 'br-read') runBridge('read');
    else if (act === 'br-shot') runBridge('screenshot');
    else if (act === 'br-click') runBridge('click');
    else if (act === 'nav') { view = el.getAttribute('data-view'); render(); }
    else if (act === 'wiz-open') { wiz = { step:0, result:{}, _t:null }; view = 'wizard'; render(); }
    else if (act === 'wiz-save') {
      const k = (($('#wiz-key-' + id) || {}).value || '').trim();
      S.providers[id] = S.providers[id] || {}; S.providers[id].key = k; saveSettings();
      if (!k) setWizStatus(id, '❌ لسه مفيش مفتاح', 'err');
      else { setWizStatus(id, 'محفوظ · ' + maskKey(k)); wizVerify(id, k); }
    }
    else if (act === 'wiz-skip' || act === 'wiz-next') { wiz.step = Math.min(wiz.step + 1, wizSteps().length); render(); }
    else if (act === 'wiz-prev') { wiz.step = Math.max(0, wiz.step - 1); render(); }
    else if (act === 'wiz-done') { S.setupDone = true; saveSettings(); view = 'chat'; render(); toast('تمام — ليل جاهز'); }
    else if (act === 'install-off') { localStorage.setItem('leil.installHint', 'off'); render(); }
    else if (act === 'p-add') {
      const v = (($('#p-add') || {}).value || '').trim();
      if (v) { profile.notes = profile.notes || []; profile.notes.push(v); profile.updated = Date.now(); saveProfile(); render(); toast('اتحفظ'); }
    }
    else if (act === 'p-clear') {
      profile = { name: '', about: [], projects: [], likes: [], notes: [], updated: Date.now() };
      saveProfile(); render(); toast('الملف اتمسح');
    }
    else if (act === 'set-offline') { S.offline = !S.offline; saveSettings(); applyOffline(); render(); toast(S.offline ? 'أوفلاين صرف: مفيش أي طلب شبكة' : 'النت رجع'); }
    else if (act === 'set-budget-ignore') { S.ignoreBudget = (S.ignoreBudget === false); logLimit('ميزانية الرام', S.ignoreBudget ? 'بتمنع' : 'تحذير بس', S.ignoreBudget ? 'تحذير بس' : 'بتمنع'); render(); }
    else if (act === 'limits-open') {
      const wasSov = S.sovereign;
      S.fullAccess = true; S.cloudOn = true; S.ignoreBudget = true; S.sovereign = false; saveSettings();
      logLimit('كل القيود', 'متنوعة', 'مفتوحة كلها');
      if (wasSov) logLimit('الوضع السيادي', 'مفعّل', 'مقفول (عشان السحابة تتفتح)');
      render(); toast('كل حاجة مفتوحة — السيادي اتقفل');
    }
    else if (act === 'limits-close') {
      S.fullAccess = false; S.cloudOn = false; S.ignoreBudget = false; S.sovereign = true; saveSettings();
      logLimit('كل القيود', 'متنوعة', 'مقفولة كلها');
      logLimit('الوضع السيادي', 'متوقف', 'مفعّل');
      render(); toast('كل حاجة مقفولة — سيادي');
    }
    else if (act === 'cm-pick') {
      const inp = document.querySelector('#cm-file');
      if (inp) inp.click();
    }
    else if (act === 'mdl-dl') {
      const m = MODELS().byId(el.getAttribute('data-id'));
      if (!m) return toast('مش موجود');
      dlState = { id: m.id, progress: 0, text: 'بنزّل…', abort: new AbortController(), busy: true };
      render();
      const allow = window.__leilAllowModel;
      window.__leilAllowModel = true;
      fetch(m.url, { signal: dlState.abort.signal })
        .then(async res => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const total = +(res.headers.get('content-length') || m.bytes);
          const reader = res.body.getReader();
          const chunks = []; let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value); got += value.length;
            dlState.progress = got / total;
            dlState.text = Math.round(dlState.progress * 100) + '% · ' + Math.round(got / 1048576) + ' من ' + Math.round(total / 1048576) + ' ميجا';
            waUpdate(dlState.progress, dlState.text);
            const bar = document.querySelector('[data-act="mdl-dl"]');
            const el2 = document.getElementById('mdl-prog');
            if (el2) el2.style.width = Math.round(dlState.progress * 100) + '%';
            if (view === 'settings' && Math.random() < 0.06) render();
          }
          const blob = new Blob(chunks, { type: 'application/octet-stream' });
          const r = await CM().importFile(new File([blob], m.url.split('/').pop()), { name: m.name });
          if (!r.ok) throw new Error(r.why);
          S.defaultModelId = r.id; saveSettings();
          dlState = { id: null, progress: 1, text: '', abort: null, busy: false };
          await loadCustom();
          toast('نزل: ' + m.name + ' — دوس «شغّله» في موديلاتي');
        })
        .catch(e => { dlState = { id: null, progress: 0, text: '', abort: null, busy: false }; render(); toast('التنزيل وقف: ' + String(e.message || e).slice(0, 50)); })
        .finally(() => { window.__leilAllowModel = allow; });
    }
    else if (act === 'fr-pick') { FR.modelId = el.getAttribute('data-id'); frSave({ model: FR.modelId }); render(); }
    else if (act === 'fr-start') { frStart(); }
    else if (act === 'fr-pause') { frJ('dlpause').then(function (j) { FR.dl = j; render(); }).catch(function () { toast('مش قادر أوقف'); }); }
    else if (act === 'fr-resume') { frJ('dlresume').then(function (j) { FR.dl = j; frPoll(); render(); }).catch(function () { toast('مش قادر أكمل'); }); }
    else if (act === 'fr-cancel') { frJ('dlcancel').then(function () { FR.dl = null; FR.err = ''; render(); toast('اتمسح'); }).catch(function () {}); }
    else if (act === 'fr-measure') { frMeasure(); }
    else if (act === 'fr-chat') { frSave({ firstRunDone: true }); view = 'chat'; render(); }
    else if (act === 'fr-retry') { probeNative().then(function () { frBoot(); render(); }); }
    else if (act === 'fr-dl') { const id = el.getAttribute('data-id'); FR.modelId = id; frSave({ model: id }); FR.dl = null; view = 'firstrun'; render(); frStart(); }
    else if (act === 'fr-share') {
      const mm = FR.measure || frState().measure;
      if (!mm) return toast('مفيش قياس بعد');
      try { frDownload('leil-measure.png', frDrawCard(mm)); toast('اتحفظت صورة الكارت'); } catch (e) { toast('مش قادر أطلع الصورة'); }
    }
    else if (act === 'fr-copy') {
      const mm = FR.measure || frState().measure;
      if (!mm) return toast('مفيش قياس بعد');
      const txt = 'ليل على جهازي: ' + mm.model + ' · ' + (mm.tps || 0) + ' توكن/ث · أول كلمة ' + Math.round(mm.firstMs || 0) + ' مللي · تشغيل ' + ((mm.loadMs || 0) / 1000).toFixed(1) + ' ث · رام ' + (mm.rssMB || '؟') + ' ميجا · ' + (mm.cpu || '') + ' · ' + (mm.atText || '');
      try { navigator.clipboard.writeText(txt); toast('اتنسخ'); } catch (e) { toast(txt.slice(0, 60)); }
    }
    else if (act === 'think') { const i2 = +el.getAttribute('data-i'); const p2 = document.getElementById('think-' + i2); if (p2) p2.hidden = !p2.hidden; }
    else if (act === 'ag-yes' || act === 'ag-no') { const f2 = AG.pending; AG.pending = null; if (f2) f2(act === 'ag-yes'); }
    else if (act === 'set-agent') { S.agent = !(S.agent !== false); saveSettings(); render(); toast(S.agent !== false ? 'الوكيل شغال: خطة + أدوات + مراجعة' : 'الوكيل متوقف — رد واحد مباشر'); }
    else if (act === 'set-reasoning') { S.reasoning = el.getAttribute('data-v'); saveSettings(); render(); toast('مستوى التفكير: ' + ({ low:'خفيف', medium:'متوسط', high:'عميق' }[S.reasoning] || S.reasoning)); }
    else if (act === 'mdl-stop') { if (dlState.abort) dlState.abort.abort(); dlState = { id:null, progress:0, text:'', abort:null, busy:false }; render(); toast('اتوقف'); }
    else if (act === 'wa-demo') {
      const w = WA();
      if (!w) return toast('wllama مش متاح');
      toast('بنزّل الموديل…');
      w.load({ url: w.DEMO_URL, threads: waState.threads, ctx: waState.ctx, gpu: waState.gpu }, (p, t) => waUpdate(p, t))
        .then(() => { toast('wllama جاهز'); render(); })
        .catch(e => { toast('فشل: ' + String(e.message || e).slice(0, 60)); waUpdate(0, 'فشل: ' + String(e.message || e)); });
    }
    else if (act === 'wa-gpu') { waState.gpu = !waState.gpu; S.waGpu = waState.gpu; saveSettings(); render(); toast(waState.gpu ? 'WebGPU مفعّل — لو الجهاز رفض هيرجع CPU' : 'CPU بس'); }
    else if (act === 'wa-unload') { const w = WA(); if (w) w.unload().then(() => render()); }
    else if (act === 'cm-run') {
      const id = el.getAttribute('data-id');
      const m = (customModels || []).find(x => x.id === id);
      const w = WA();
      if (!m || !w) return toast('مش موجود');
      toast('بشغّل ' + m.name + '…');
      w.load({ blob: m.blob, name: m.name, threads: waState.threads, ctx: waState.ctx, gpu: waState.gpu }, (p, t) => waUpdate(p, t))
        .then(() => { toast('اتحمّل: ' + m.name); render(); })
        .catch(e => { const msg = String(e.message || e); waUpdate(0, 'فشل: ' + msg); toast('فشل: ' + msg.slice(0, 60)); });
    }
    else if (act === 'cm-default') { S.defaultModelId = el.getAttribute('data-id'); saveSettings(); render(); toast('بقى الافتراضي'); }
    else if (act === 'cm-del') {
      const id = el.getAttribute('data-id');
      CM().del(id).then(() => {
        if (S.defaultModelId === id) { S.defaultModelId = null; saveSettings(); }
        return loadCustom();
      }).then(() => toast('اتمسح'));
    }
    else if (act === 'sec-tab') { secState.tab = el.getAttribute('data-v'); secState.out = null; render(); }
    else if (act === 'sec-scan') {
      const host = (document.querySelector('#sec-host') || {}).value || '127.0.0.1';
      secState.host = host.trim();
      if (!isLocalHost(secState.host)) {
        const known = (S.secConsent || []).find(c => c.target === secState.host && c.answer === 'عندي إذن');
        if (!known) { secState.ask = secState.host; render(); return; }
      }
      secState.busy = true; render();
      SEC().probePorts(secState.host, null, 1200).then(rows => {
        secState.busy = false;
        const open = rows.filter(r => r.state === 'مفتوح');
        secState.out = '<p class="small"><b>' + open.length + ' منفذ مفتوح</b> من ' + rows.length + ' على ' + esc(secState.host) + '</p>' +
          '<div style="max-height:220px;overflow:auto" class="small">' + rows.map(r => '<div>' + r.port + ' — ' + r.state + ' (' + r.ms + 'ms)</div>').join('') + '</div>';
        secState.outTitle = 'scan'; render();
      }).catch(() => { secState.busy = false; secState.out = '<p class="small">الفحص فشل</p>'; secState.outTitle = 'scan'; render(); });
    }
    else if (act === 'sec-consent') {
      const ans = el.getAttribute('data-v') === 'yes' ? 'عندي إذن' : 'لأ';
      S.secConsent = S.secConsent || [];
      S.secConsent.unshift({ target: secState.ask, answer: ans, at: Date.now() });
      saveSettings(); logLimit('هدف خارجي ' + secState.ask, 'لسه بيتسأل', ans);
      secState.ask = null; render();
      if (ans === 'عندي إذن') toast('اتسجل — افحص براحتك');
    }
    else if (act === 'sec-log-run') {
      const t = (document.querySelector('#sec-log') || {}).value || '';
      const r = SEC().analyzeLog(t);
      secState.out = '<p class="small">' + r.lines + ' سطر</p>' +
        (r.flags.length ? '<p class="small" style="color:var(--gold)"><b>علامات:</b> ' + r.flags.map(f => esc(f.name) + ' ×' + f.count).join(' · ') + '</p>' : '<p class="small">مفيش علامات هجوم معروفة</p>') +
        secList('IPs', r.ips) + secList('دومينات', r.domains) + secList('إيميلات', r.emails) + secList('هاشات', r.hashes);
      secState.outTitle = 'log'; render();
    }
    else if (act === 'sec-code-run') {
      const t = (document.querySelector('#sec-code') || {}).value || '';
      const rows = SEC().reviewCode(t);
      secState.out = rows.length
        ? '<p class="small"><b>' + rows.length + ' ملاحظة</b></p><div style="max-height:260px;overflow:auto" class="small">' +
          rows.map(r => '<div style="margin-bottom:6px"><b>سطر ' + r.line + ':</b> ' + esc(r.rule) + '<div style="direction:ltr;text-align:left;opacity:.8">' + esc(r.code) + '</div></div>').join('') + '</div>'
        : '<p class="small">مفيش أنماط خطرة معروفة في الكود ده</p>';
      secState.outTitle = 'code'; render();
    }
    else if (act === 'sec-tool') {
      const v = el.getAttribute('data-v'), t = (document.querySelector('#sec-tool') || {}).value || '';
      const S2 = SEC(); let out = '';
      if (v === 'b64d') out = S2.b64dec(t);
      else if (v === 'b64e') out = S2.b64enc(t);
      else if (v === 'hex') out = S2.hexdec(t);
      else if (v === 'rot') out = S2.rot13(t);
      else if (v === 'caesar') out = S2.caesarAll(t).map(x => x.shift + ': ' + x.text).join('\n');
      else if (v === 'jwt') { const j = S2.jwtDecode(t); out = j ? JSON.stringify(j, null, 2) : 'مش JWT'; }
      else if (v === 'hash') out = S2.hashGuess(t);
      secState.out = '<pre class="small" style="direction:ltr;text-align:left;white-space:pre-wrap;max-height:240px;overflow:auto">' + esc(String(out)) + '</pre>';
      secState.outTitle = 'tools'; render();
    }
    else if (act === 'sec-ioc-run') {
      const t = (document.querySelector('#sec-ioc') || {}).value || '';
      const r = SEC().extractIocs(t);
      secState.out = secList('IPs', r.ips) + secList('دومينات', r.domains) + secList('روابط', r.urls) + secList('هاشات', r.hashes) + secList('إيميلات', r.emails);
      secState.outTitle = 'iocs'; render();
    }
    else if (act === 'set-full') { S.fullAccess = !S.fullAccess; logLimit('وصول كامل', S.fullAccess ? 'مقفول' : 'مفتوح', S.fullAccess ? 'مفتوح' : 'مقفول'); render(); toast(S.fullAccess ? 'وصول كامل مفعّل' : 'وصول كامل مقفول'); }
    else if (act.indexOf('fs-') === 0) { fsAction(act); }
    else if (act === 'run-prep') {
      const ta = document.getElementById('run-code'); const sel = document.getElementById('run-lang');
      FS.code = (ta && ta.value || '').trim();
      if (!FS.code) { toast('اكتب كود الأول'); return; }
      FS.lang = (sel && sel.value) || 'js';
      FS.confirm = true; FS.runOut = ''; FS.runErr = ''; FS.runMeta = '';
      render();
    }
    else if (act === 'run-cancel') { FS.confirm = false; render(); }
    else if (act === 'run-go') {
      if (!fsAvailable()) { toast('محتاجة نسخة الكمبيوتر'); return; }
      FS.confirm = false; render();
      toast('بشغّل…');
      fetch(bridgeBase() + '/api/run', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ lang: FS.lang || 'js', code: FS.code, approved: true }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          FS.runOut = j.stdout || j.error || ''; FS.runErr = j.stderr || '';
          FS.runMeta = j.timeout ? 'اتوقف بعد الوقت المسموح' : (j.ms != null ? ('خلص في ' + j.ms + ' مللي · كود الخروج ' + j.exit) : '');
          render();
        })
        .catch(function (e) { FS.runErr = String(e.message || e); render(); });
    }
    else if (act === 'mem-backup') {
      const out = document.getElementById('mem-backup-out');
      if (out) out.textContent = 'بنعمل نسخة…';
      fetch(bridgeBase() + '/api/mem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'backup' }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (out) out.innerHTML = j.ok
            ? '✓ نسخة محفوظة: <b>' + esc(j.file) + '</b> — ' + Math.round((j.bytes || 0) / 1024) + ' كيلو · ' + (j.memories || 0) + ' ذكرى · فحص سلامة: تمام'
            : '✗ ' + esc(j.err || 'فشلت');
        }).catch(function (e) { if (out) out.textContent = '✗ ' + String(e.message || e).slice(0, 60); });
    }
    else if (act === 'mem-backups') {
      const out = document.getElementById('mem-backup-out');
      if (out) out.textContent = 'بنجيب القائمة…';
      fetch(bridgeBase() + '/api/mem?backups=1').then(function (r) { return r.json(); }).then(function (j) {
        if (!out) return;
        const list = j.backups || [];
        if (!list.length) { out.textContent = 'مفيش نسخ احتياطية لسه.'; return; }
        out.innerHTML = '<b>النسخ:</b>' + list.map(function (b) {
          return '<div style="margin-top:4px">' + esc(b.file) + ' <span class="small">(' + Math.round((b.bytes || 0) / 1024) + ' كيلو)</span> ' +
            '<button class="mini" data-act="mem-restore" data-file="' + esc(b.file) + '">استعادة</button></div>';
        }).join('');
      }).catch(function (e) { if (out) out.textContent = '✗ ' + String(e.message || e).slice(0, 60); });
    }
    else if (act === 'mem-restore') {
      const f = el.getAttribute('data-file') || '';
      const out = document.getElementById('mem-backup-out');
      if (!confirm('استعادة الذاكرة من النسخة دي؟ الذاكرة الحالية هتتحفظ كنسخة أمان قبل الاستبدال.')) return;
      if (out) out.textContent = 'بنستعيد…';
      fetch(bridgeBase() + '/api/mem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'restore', file: f }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (out) out.innerHTML = j.ok
            ? '✓ اترجعت ' + (j.memories || 0) + ' ذكرى من ' + esc(j.restoredFrom) + ' (كان فيه ' + (j.before || 0) + ' — محفوظة في نسخة أمان)'
            : '✗ ' + esc(j.err || 'فشلت');
          if (j.ok) probeNative();
        }).catch(function (e) { if (out) out.textContent = '✗ ' + String(e.message || e).slice(0, 60); });
    }
    else if (act === 'stack-refresh') { STK.loaded = false; stackLoad().then(function () { render(); toast('اتحدّث'); }); }
    else if (act === 'sec-refresh') { SECP.loaded = false; secLoad().then(function () { render(); toast('اتحدّث'); }); }
    else if (act === 'sec-undo') {
      fetch(bridgeBase() + '/api/fs?op=rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          toast(j.ok ? ('رجعت «' + j.path + '» لنسخة ' + j.restored) : ('✗ ' + (j.error || 'فشل')));
          SECP.loaded = false; secLoad().then(function () { render(); });
        }).catch(function (e) { toast('✗ ' + String(e.message || e).slice(0, 60)); });
    }
    else if (act === 'native-refresh') { toast('بنفحص الجسر…'); probeNative().then(function (n) { toast(n.ready ? 'المحرك شغال: ' + (n.model || '') : (n.err || 'مش شغال')); }); }
    else if (act === 'native-start') {
      toast('بنشغّل llama.cpp…');
      fetch(bridgeBase() + '/api/llm?start', { signal: (AbortSignal.timeout ? AbortSignal.timeout(120000) : undefined) })
        .then(function (r) { return r.json(); })
        .then(function (j) { return probeNative().then(function (n) { toast(n.ready ? 'المحرك شغال' : ('مش شغال: ' + (j.err || n.err || ''))); }); })
        .catch(function (e) { toast('الجسر مش راد: ' + String(e.message || e).slice(0, 40)); });
    }
    else if (act === 'set-mode') {
      const m = el.getAttribute('data-mode');
      S.mode = m;
      if (m === 'sovereign') { S.sovereign = true; S.cloudOn = false; S.engine = 'local'; }
      else if (m === 'mixed') { S.sovereign = false; S.cloudOn = true; }
      else { S.sovereign = false; S.cloudOn = true; S.engine = 'cloud'; }
      logLimit('وضع التشغيل', 'تغيير', m === 'sovereign' ? 'سيادي' : (m === 'mixed' ? 'مختلط' : 'سحابي'));
      saveSettings(); render();
      toast(m === 'sovereign' ? 'سيادي: محلي بس' : (m === 'mixed' ? 'مختلط: سحابي لو النت موجود، ولو قطع يرجع للمحلي' : 'سحابي'));
    }
    else if (act === 'set-genstyle') {
      S.genStyle = el.getAttribute('data-style') || 'egy';
      saveSettings(); render();
      toast(S.genStyle === 'msa' ? 'الردود بالفصحى البسيطة' : 'الردود بالعامية المصرية');
    }
    else if (act === 'set-sovereign') {
      const was = S.sovereign;
      S.sovereign = !S.sovereign;
      S.mode = S.sovereign ? 'sovereign' : (S.cloudOn ? 'mixed' : 'mixed');
      logLimit('الوضع السيادي', was ? 'مفعّل' : 'مقفول', S.sovereign ? 'مفعّل' : 'مقفول');
      if (S.sovereign) { S.engine = 'local'; if (S.cloudOn) { S.cloudOn = false; logLimit('السحابة', 'مفتوحة', 'مقفولة (السيادي اتفتح)'); } }
      saveSettings(); applyOffline(); render();
      toast(S.sovereign ? 'سيادي: مفيش أي اتصال بره' : 'السيادة اتقفلت');
    }
    else if (act === 'set-cloud') {
      S.cloudOn = !S.cloudOn;
      logLimit('السحابة', S.cloudOn ? 'مقفولة' : 'مفتوحة', S.cloudOn ? 'مفتوحة' : 'مقفولة');
      if (S.cloudOn && S.sovereign) { S.sovereign = false; logLimit('الوضع السيادي', 'مفعّل', 'مقفول (السحابة اتفتحت)'); }
      saveSettings(); applyOffline(); render();
      toast(S.cloudOn ? 'السحابة مفعّلة — كلامك ممكن يطلع لشركة بره' : 'السحابة مقفولة');
    }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'mem-q') { memQuery = e.target.value; const pos = e.target.selectionStart; render(); const el = $('#mem-q'); if (el) { el.focus(); el.setSelectionRange(pos, pos); } }
    if (e.target.id === 'cat-q') { catalogQuery = e.target.value; const pos = e.target.selectionStart; render(); const el2 = $('#cat-q'); if (el2) { el2.focus(); el2.setSelectionRange(pos, pos); } }
    if (e.target.id === 'skill-q') { skillQuery = e.target.value; const pos = e.target.selectionStart; render(); const el = $('#skill-q'); if (el) { el.focus(); el.setSelectionRange(pos, pos); } }
    if (e.target.id === 'input') autosize();
    if (e.target.id && e.target.id.indexOf('wiz-key-') === 0) {
      const pid = e.target.id.slice(8), v = e.target.value.trim();
      clearTimeout(wiz._t);
      if (v.length >= 12) wiz._t = setTimeout(() => wizVerify(pid, v), 800);
    }
  });
  document.addEventListener('change', e => {
    const id = e.target.id || '';
    if (id === 'set-lang') { S.lang = e.target.value; saveSettings(); applyLocale(); render(); }
    else if (id === 'set-name') { S.userName = e.target.value.trim(); saveSettings(); }
    else if (id === 'set-device') { S.deviceMode = e.target.value; saveSettings(); render(); }
    else if (id === 'set-bridge') { S.bridgeUrl = e.target.value.trim(); saveSettings(); }
    else if (id === 'set-engine') { S.engine = e.target.value; saveSettings(); }
    else if (id === 'set-budget') { S.localBudget = e.target.value; saveSettings(); render(); toast('هيتطبق مع التحميل الجاي'); }
    else if (id === 'set-pct') { S.localPct = Math.max(10, Math.min(100, Number(e.target.value) || 30)); saveSettings(); }
    else if (id === 'local-choice') { S.localChoice = e.target.value; saveSettings(); }
    else if (id === 'set-backend') { S.localBackend = e.target.value; LOCAL.setBackend(e.target.value); saveSettings(); render(); }
    else if (id === 'mem-file') { importMemory(e.target.files && e.target.files[0]); }
    else if (id === 'cat-q') { catalogQuery = e.target.value; render(); }
    else if (id === 'gen-temp' || id === 'gen-topp' || id === 'gen-rep' || id === 'gen-max') {
      const g = (window.LeilWllama && window.LeilWllama.genParams) ? window.LeilWllama.genParams() : {};
      if (id === 'gen-temp') g.temperature = Math.max(0, Math.min(2, +e.target.value || 0.7));
      if (id === 'gen-topp') g.top_p = Math.max(0, Math.min(1, +e.target.value || 0.9));
      if (id === 'gen-rep') g.repeat_penalty = Math.max(0.5, Math.min(2, +e.target.value || 1.1));
      if (id === 'gen-max') g.max_tokens = Math.max(32, Math.min(1024, +e.target.value || 200));
      if (window.LeilWllama && window.LeilWllama.setGen) window.LeilWllama.setGen(g);
      saveSettings(); toast('اتحفظ');
    }
    else if (id === 'wa-threads') { waState.threads = Math.max(1, Math.min(8, +e.target.value || 2)); }
    else if (id === 'wa-ctx') { waState.ctx = Math.max(256, Math.min(8192, +e.target.value || 2048)); }
    else if (id === 'cm-file') {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const st = document.querySelector('#cm-status');
      if (st) st.textContent = 'بفحص الملف…';
      CM().importFile(f, { name:'ليل — نسختي' }).then(r => {
        if (!r.ok) { if (st) st.textContent = '❌ ' + r.why; toast('الملف مرفوض'); return; }
        S.defaultModelId = r.id; saveSettings();
        logLimit('موديل مخصص', 'مفيش', r.meta.name + ' (' + CM().fmtSize(r.meta.size) + ')');
        loadCustom().then(() => toast('اتستورد: ' + r.meta.name));
      }).catch(err => { if (st) st.textContent = '❌ ' + String(err && err.message || err); });
    }
    else if (id === 'set-maxtok') { S.maxTokens = Math.max(128, Math.min(8192, +e.target.value || 2048)); saveSettings(); }
    else if (id === 'set-ctx') { S.ctxChars = Math.max(1000, Math.min(200000, +e.target.value || 24000)); saveSettings(); }
    else if (id === 'set-parallel') { S.maxParallel = +e.target.value; saveSettings(); runQueue(); }
    else if (id.startsWith('model-')) { const pid = e.target.getAttribute('data-model'); S.providers[pid].model = e.target.value; saveSettings(); }
    else if (id.startsWith('base-')) { const pid = id.slice(5); S.providers[pid] = S.providers[pid] || {}; S.providers[pid].base = e.target.value.trim(); saveSettings(); }
  });
  document.addEventListener('keydown', e => {
    if (e.target.id === 'input' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });

  /* ---------- drawer ---------- */
  function renderChatList() {
    const el = $('#chat-list'); if (!el) return;
    el.innerHTML = chats.length ? chats.map(c => '<div class="chat-item' + (c.id === activeId ? ' active' : '') + '" data-chat="' + c.id + '">' +
      '<span>' + esc(c.title || 'محادثة') + '</span><button class="del" data-del="' + c.id + '">×</button></div>').join('')
      : '<p class="small">مفيش محادثات</p>';
    el.querySelectorAll('[data-chat]').forEach(x => x.addEventListener('click', ev => {
      if (ev.target.hasAttribute('data-del')) return;
      activeId = x.getAttribute('data-chat'); localStorage.setItem(LS.active, activeId);
      view = 'chat'; closeDrawer(); render();
    }));
    el.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', ev => {
      ev.stopPropagation(); const id = b.getAttribute('data-del');
      chats = chats.filter(c => c.id !== id);
      if (activeId === id) { activeId = chats[0] ? chats[0].id : null; localStorage.setItem(LS.active, activeId || ''); }
      saveChats(); renderChatList(); render();
    }));
  }
  function openDrawer() { renderChatList(); $('#drawer').hidden = false; $('#scrim').hidden = false; }
  function closeDrawer() { $('#drawer').hidden = true; $('#scrim').hidden = true; }

  /* ---------- boot ---------- */
  function applyTheme() { document.documentElement.setAttribute('data-theme', S.theme); }
  function applyLocale() {
    document.documentElement.lang = isAr() ? 'ar' : 'en';
    document.documentElement.dir = isAr() ? 'rtl' : 'ltr';
  }
  async function init() {
    seedProfile();
    applyTheme(); applyLocale();
    /* تسخين المحرك من أول ما التطبيق يفتح — عشان أول رسالة متستناش ٣٠ ثانية */
    setTimeout(function () {
      try {
        if (typeof NATIVE !== 'undefined' && NATIVE.available && !NATIVE.ready && !cloudFirst()) {
          fetch(bridgeBase() + '/api/llm?start', { signal: (AbortSignal.timeout ? AbortSignal.timeout(120000) : undefined) }).catch(function () {});
        }
      } catch (e) {}
    }, 800);
    if (!activeId && chats[0]) activeId = chats[0].id;
    render();
    loadCustom();
    if (!localStorage.getItem(LS.set)) {
      /* المحلي أولاً على الكمبيوتر — بس لو WebGPU موجود. من غيره القياس طلع ٠.٥ توكن/ث، فمش عملي */
      S.engine = (isDesktop() && navigator.gpu) ? 'local' : 'cloud';
      const rec = recommendChoice(); S.localChoice = rec.id;
      saveSettings();
    }
    applyOffline();
    watchBattery();
    $('#btn-send').addEventListener('click', send);
    if ($('#btn-mic')) { if (!srCtor()) $('#btn-mic').hidden = true; else $('#btn-mic').addEventListener('click', toggleMic); }
    const am = $('#attach-menu');
    if ($('#btn-attach')) $('#btn-attach').addEventListener('click', () => { am.hidden = !am.hidden; });
    if (am) am.querySelectorAll('[data-att]').forEach(b => b.addEventListener('click', () => {
      am.hidden = true;
      const k = b.getAttribute('data-att');
      const inp = k === 'cam' ? $('#cam-input') : k === 'img' ? $('#img-input') : $('#file-input');
      if (inp) inp.click();
    }));
    ['file-input', 'cam-input', 'img-input'].forEach(id => {
      const el = $('#' + id);
      if (el) el.addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
    });
    const abar = $('#attach-bar');
    if (abar) abar.addEventListener('click', e => {
      const un = e.target.closest('[data-unattach]');
      if (un) { pending = pending.filter(p => p.id !== un.getAttribute('data-unattach')); renderAttachBar(); return; }
      const q = e.target.closest('[data-doc]');
      if (q) { const i = $('#input'); i.value = q.getAttribute('data-doc'); autosize(); i.focus(); }
    });
    $('#btn-image').addEventListener('click', () => {
      imageMode = !imageMode; $('#btn-image').classList.toggle('on', imageMode);
      $('#input').placeholder = imageMode ? 'اوصف الصورة اللي عايزها…' : 'اكتب رسالتك لليل…';
    });
    $('#btn-new').addEventListener('click', () => { activeId = null; ensureChat(); view = 'chat'; render(); closeDrawer(); });
    $('#btn-new-2').addEventListener('click', () => { activeId = null; ensureChat(); view = 'chat'; render(); closeDrawer(); });
    $('#btn-history').addEventListener('click', openDrawer);
    $('#btn-drawer-close').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => { view = b.getAttribute('data-view'); render(); }));
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js?v=' + APP_VER).catch(() => {});
    /* نحمّل المحادثات والذاكرة من IndexedDB قبل أول رسم */
    if (window.LeilStore) {
      try {
        const r = await window.LeilStore.boot(DB_KEYS);
        if (r && r.moved && r.moved.length) console.info('leil: نقلنا ' + r.moved.length + ' مفتاح من localStorage لIndexedDB');
      } catch (e) {}
      chats = load(LS.chats, []); tasks = load(LS.tasks, []); reports = load(LS.reports, []);
      mem = load(LS.mem, []); rules = load(LS.rules, []); checks = load('leil.checks', null);
      const pr = load('leil.profile', null); if (pr) profile = pr;
      activeId = localStorage.getItem(LS.active) || (chats[0] ? chats[0].id : null);
    }
    if (window.LeilStore && window.LeilStore.usage) window.LeilStore.usage().then(function (u) { storeUsage = u; if (view === 'settings') render(); }).catch(function () {});
    if (window.LeilWllama && window.LeilWllama.probeGPU) window.LeilWllama.probeGPU().then(function (g) {
      waState.gpuChecked = true;
      if (S.waGpu !== false) waState.gpu = !!g.available;
      if (view === 'settings' || view === 'about') render();
    }).catch(function () {});
    LOCAL.setBackend(S.localBackend || 'auto');
    probeNative().then(function () { rulesPull(); frBoot(); });
    refreshCap();
    const anyKey = Object.keys(S.providers || {}).some(k => S.providers[k] && S.providers[k].key);
    if (!S.setupDone && !anyKey && !S.sovereign) { view = 'wizard'; render(); }
    if (isDesktop()) deskPing();
    runQueue(); checkReports();
    if (!checks || (Date.now() - checks.at) > 6 * 3600 * 1000) setTimeout(runChecks, 4000);
    setInterval(() => { runQueue(); checkReports(); }, 45000);
    setInterval(() => { if (!checks || (Date.now() - checks.at) > 6 * 3600 * 1000) runChecks(); }, 3600 * 1000);
  }
  document.addEventListener('DOMContentLoaded', init);
})();
