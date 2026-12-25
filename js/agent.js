/* Leil Agent — مراجعة ذاتية + تفكيك مهمة + أدوات بالنص + ذاكرة أوسع + تفكير عميق.
   كل ده في نفس الرد: خطة (لو الطلب كبير) ← تنفيذ الخطوات بالأدوات ← مراجعة ← نسخة نهائية. */
window.LeilAgent = (function () {
  const MAX_TOOLS = 5;         /* حد أقصى لنداءات الأدوات في الرد كله */
  const MAX_ROUNDS = 3;        /* أقصى لفّات أدوات في الخطوة الواحدة */

  const PLAN_SYS = 'انت مخطط تنفيذ. قسّم طلب المستخدم لخطوتين أو تلاتة قصيرة بس. ' +
    'اكتب كل خطوة في سطر واحد يبدأ بـ «- ». ممنوع مقدمات أو شرح أو خاتمة.';
  const TOOL_DOC = '\n\nعندك أدوات. لو محتاج معلومة من ملفات المستخدم أو ذاكرته أو محتاج تحسب، اكتب سطر لوحده بالشكل ده بالظبط:\n' +
    'TOOL: read_file path=اسم الملف\n' +
    'TOOL: search_files q=كلمة\n' +
    'TOOL: memory q=كلمة\n' +
    'TOOL: write_file path=اسم الملف content=النص\n' +
    'TOOL: run_code lang=python code=الكود\n' +
    'اكتب الأداة بس لو محتاجها فعلاً، وسطر واحد لكل أداة. بعد ما ترجعلك النتيجة كمّل واكتب الجواب.';
  const REVIEW_SYS = 'انت مراجع. مهمتك تلقى أخطاء واقعية بس: معلومة غلط، رقم غلط، أو ادعاء مش موجود في المعلومات المتاحة.\n' +
    'مش مهمتك الأسلوب ولا الطول ولا الكمال. لو مفيش خطأ واقعي اكتب كلمة واحدة: سليم\n' +
    'لو فيه خطأ اكتب سطر لكل خطأ بالشكل: خطأ: ... (٣ أسطر كحد أقصى).\n' +
    'لو الرد مقطوع في نصه أو ناقص جزء كبير من الطلب اكتب: خطأ: الرد مقطوع أو ناقص.';

  function isComplex(t) {
    const s = String(t || '').trim();
    if (s.length > 140) return true;
    if ((s.match(/[؟?]/g) || []).length > 1) return true;
    if (/(خطة|خطوات|قارن|حلّل|حلل|اشرح|اكتبلي|اكتب لي|اعمل|جهّز|راجع|لخّص|لخص|اقترح|فكّر|فكر)/.test(s)) return true;
    if (s.length > 70 && /(\sو\s|\sثم\s|كمان|بعد كده|بعدين)/.test(s)) return true;
    return false;
  }
  function parsePlan(text) {
    const out = [];
    String(text || '').split('\n').forEach(function (ln) {
      const m = ln.match(/^\s*(?:[-•*]|\d+[).\-]|خطوة\s*\d+[:.\-]?)\s*(.+)$/);
      if (m && m[1].trim().length > 3) out.push(m[1].trim().replace(/\s+/g, ' ').slice(0, 160));
    });
    return out.slice(0, 3);
  }
  function parseArgs(s) {
    const out = {};
    const re = /([A-Za-z_\u0621-\u064A]+)\s*=\s*("([^"]*)"|'([^']*)'|([\s\S]*?))(?=\s+[A-Za-z_\u0621-\u064A]+\s*=|$)/g;
    let m;
    while ((m = re.exec(String(s || '')))) {
      const v = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : (m[5] || ''));
      out[m[1].toLowerCase()] = String(v).trim();
    }
    return out;
  }
  function parseTools(text) {
    const calls = [], keep = [];
    String(text || '').split('\n').forEach(function (ln) {
      const m = ln.match(/^\s*(?:TOOL|أداة|الاداة|الأداة)\s*[:：]\s*([A-Za-z_\u0621-\u064A]+)\s*(.*)$/i);
      if (m) calls.push({ name: m[1].toLowerCase(), args: parseArgs(m[2]), raw: ln.trim() });
      else keep.push(ln);
    });
    return { calls: calls, clean: keep.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
  }

  function trunc(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '\n…(اتقطع)' : s; }

  function makeTools(cfg, events) {
    const base = String(cfg.bridge || '').replace(/\/$/, '');
    const H = cfg.token ? { 'X-Leil-Token': String(cfg.token) } : {};
    const J = function (u, o) {
      o = o || {};
      o.headers = Object.assign({}, H, o.headers || {});
      o.credentials = 'same-origin';
      return fetch(u, o).then(function (r) { return r.json(); });
    };
    return {
      read_file: async function (a) {
        if (!a.path) return { ok: false, out: 'لازم تحدد path=اسم الملف' };
        const j = await J(base + '/api/fs?op=read&path=' + encodeURIComponent(a.path));
        if (j.error) return { ok: false, out: j.error };
        return { ok: true, out: trunc(j.text, 1600) };
      },
      write_file: async function (a) {
        if (!a.path) return { ok: false, out: 'لازم تحدد path=اسم الملف' };
        const j = await J(base + '/api/fs?op=write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: a.path, text: a.content || '' }) });
        if (j.error) return { ok: false, out: j.error };
        return { ok: true, out: 'اتكتب: ' + a.path + ' (' + (j.bytes || 0) + ' بايت)' };
      },
      search_files: async function (a) {
        if (!a.q) return { ok: false, out: 'لازم تحدد q=الكلمة' };
        const j = await J(base + '/api/fs?op=search&path=.&q=' + encodeURIComponent(a.q));
        if (j.error) return { ok: false, out: j.error };
        if (!j.hits || !j.hits.length) return { ok: true, out: 'مفيش نتائج لـ «' + a.q + '» في ملفات المستخدم.' };
        return { ok: true, out: j.hits.slice(0, 8).map(function (h) { return h.file + ':' + h.line + ' — ' + h.snippet; }).join('\n') };
      },
      memory: async function (a) {
        const q = a.q || a.query || '';
        const j = await J(base + '/api/mem?max=2000&q=' + encodeURIComponent(q));
        if (!j.items || !j.items.length) return { ok: true, out: 'مفيش ذكريات مرتبطة بـ «' + q + '».' };
        return { ok: true, out: j.items.map(function (it) { return '- ' + String(it.text).replace(/\s+/g, ' ').slice(0, 300); }).join('\n') };
      },
      run_code: async function (a) {
        const code = a.code || a.script || '';
        const lang = (a.lang || 'python').toLowerCase() === 'js' ? 'js' : 'python';
        if (!code.trim()) return { ok: false, out: 'لازم تحدد code=الكود' };
        events({ t: 'tool', name: 'run_code', args: { lang: lang, code: code }, state: 'confirm' });
        let ok = false;
        try { ok = await cfg.confirm({ lang: lang, code: code }); } catch (e) { ok = false; }
        if (!ok) return { ok: false, out: 'المستخدم رفض تشغيل الكود. كمّل من غير تشغيل.' };
        const j = await J(base + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: lang, code: code }) });
        if (j.error) return { ok: false, out: j.error };
        return { ok: !!j.ok, out: trunc((j.stdout || '') + (j.stderr ? '\n[stderr]\n' + j.stderr : '') + (j.timeout ? '\n(اتقتل بعد ١٠ ثواني)' : ''), 1200) || '(مفيش مخرجات)' };
      }
    };
  }

  async function run(o) {
    const t0 = Date.now();
    const events = o.onEvent || function () {};
    const chat = o.chat;
    const sys = String(o.system || '');
    const text = String(o.text || '').trim();
    const hist = (o.hist || []).slice(-6);
    const tools = [];
    let budget = o.maxTools || MAX_TOOLS;
    const T = makeTools(o, events);
    const complex = o.forceComplex !== undefined ? !!o.forceComplex : isComplex(text);
    const effort = o.effort || (complex ? 'high' : 'low');
    const budgetMs = Number(o.budgetMs) || 90000;   /* سقف زمني: بعد كده بنجمّع اللي عندنا */

    async function say(system, msgs, onTok, eff, cap) {
      const r = await chat(system, msgs, onTok, eff || effort, cap);
      return { text: String((r && r.content) || ''), raw: r };
    }

    /* ١) الخطة */
    let plan = [];
    if (complex) {
      events({ t: 'phase', name: 'plan' });
      try {
        const pr = await say(PLAN_SYS, [{ role: 'user', content: text }], null, 'low', 170);
        plan = parsePlan(pr.text);
      } catch (e) { plan = []; }
      events({ t: 'plan', steps: plan });
    }
    const work = plan.length ? plan : [text];

    /* ٢) تنفيذ الخطوات + الأدوات */
    const stepOut = [];
    for (let i = 0; i < work.length; i++) {
      events({ t: 'step', i: i, state: 'run' });
      let msgs;
      if (plan.length) {
        const doneTxt = stepOut.length ? stepOut.map(function (s, k) { return 'خطوة ' + (k + 1) + ': ' + s; }).join('\n') : 'لسه مفيش';
        msgs = hist.concat([{ role: 'user', content:
          'الطلب الأصلي: ' + text + '\n\nالخطة:\n' + plan.map(function (s, k) { return (k + 1) + ') ' + s; }).join('\n') +
          '\n\nاللي خلص:\n' + doneTxt + '\n\nنفّذ الخطوة ' + (i + 1) + ' بس: ' + work[i] + '\nاكتب ناتجها قصير ومباشر من غير مقدمات.' }]);
      } else {
        msgs = hist.concat([{ role: 'user', content: text }]);
      }
      let answer = '';
      for (let round = 0; round < MAX_ROUNDS; round++) {
        if (Date.now() - t0 > budgetMs) break;
        const r = await say(sys + TOOL_DOC, msgs, null, 'medium', plan.length ? 620 : 900);
        const parsed = parseTools(r.text);
        if (!parsed.calls.length) { answer = parsed.clean || r.text; break; }
        msgs = msgs.concat([{ role: 'assistant', content: r.text }]);
        for (const c of parsed.calls) {
          if (budget <= 0) break;
          budget--;
          events({ t: 'tool', name: c.name, args: c.args, state: 'run' });
          let res;
          try { res = T[c.name] ? await T[c.name](c.args) : { ok: false, out: 'أداة مش معروفة: ' + c.name + '. المتاح: read_file, write_file, search_files, memory, run_code' }; }
          catch (e) { res = { ok: false, out: 'الأداة فشلت: ' + String((e && e.message) || e) }; }
          tools.push({ name: c.name, args: c.args, ok: !!res.ok, out: String(res.out || '').slice(0, 600) });
          events({ t: 'tool', name: c.name, args: c.args, state: res.ok ? 'ok' : 'err', out: String(res.out || '').slice(0, 300) });
          msgs = msgs.concat([{ role: 'user', content: '[نتيجة ' + c.name + ']\n' + String(res.out || '').slice(0, 1500) + '\nكمّل واكتب الجواب (من غير ما تعيد نفس الأداة لو مش محتاج).' }]);
        }
        if (budget <= 0) break;
      }
      if (!answer) {
        const r2 = await say(sys, msgs.concat([{ role: 'user', content: 'اكتب الجواب النهائي للطلب دلوقتي، من غير أي أداة.' }]), null, 'medium', 420);
        answer = parseTools(r2.text).clean || r2.text;
      }
      stepOut.push(answer);
      events({ t: 'step', i: i, state: 'done', text: answer });
    }
    let draft = stepOut.length > 1 ? stepOut.join('\n\n') : (stepOut[0] || '');

    /* ٣) المراجعة الذاتية */
    events({ t: 'phase', name: 'review' });
    let critique = '';
    const facts = tools.filter(function (x) { return x.ok; }).map(function (x) { return '- ' + x.name + ': ' + String(x.out || '').slice(0, 400); }).join('\n');
    try {
      const rv = await say(REVIEW_SYS, [{ role: 'user', content:
        'الطلب: ' + text + '\n\n' + (facts ? 'المعلومات المتاحة من الأدوات:\n' + facts + '\n\n' : '') + 'الرد:\n' + draft }], null, 'low', 220);
      critique = String(rv.text || '').trim().slice(0, 700);
    } catch (e) { critique = ''; }

    /* ٣.٥) لو الرد مقطوع أو ناقص: نعيد كتابته مرة واحدة كامل على الخطة */
    const looksCut = function (t) {
      const x = String(t || '').trim();
      if (x.length < 40) return true;
      return !/[.!؟\n»)]$/.test(x) && !/[.!؟]$/.test(x.slice(-3));
    };
    const flaggedCut = /مقطوع|ناقص/.test(critique);
    if ((looksCut(draft) || flaggedCut) && Date.now() - t0 < budgetMs) {
      events({ t: 'phase', name: 'rewrite' });
      try {
        const full = await say(sys, [{ role: 'user', content:
          'اكتب الرد الكامل على الطلب ده:\n' + text +
          (plan.length ? '\n\nغطّي النقاط دي بالترتيب، كل نقطة في جزء واضح:\n' + plan.map(function (x, k) { return (k + 1) + ') ' + x; }).join('\n') : '') +
          (facts ? '\n\nمعلومات من الأدوات:\n' + facts : '') +
          '\n\nرد كامل ومفيد، من غير مقدمات.' }], function (tok, all) { events({ t: 'token', text: tok, acc: all }); }, 'high', 1400);
        const c2 = String(full.text || '').trim();
        if (c2.length > draft.length * 0.8) { draft = c2; }
      } catch (e) {}
    }

    /* ٤) التصحيح — بس لو فيه خطأ حقيقي، وبعد فحص إن التصحيح مش أسوأ من المسودة */
    let final = draft;
    let fixed = false;
    const errLines = critique.split('\n').filter(function (l) { return /خطأ\s*:/.test(l); }).map(function (l) { return l.replace(/^\s*[-•*]?\s*/, '').trim(); });
    if (errLines.length && Date.now() - t0 < budgetMs) {
      events({ t: 'phase', name: 'final' });
      try {
        const fx = await say(sys, [{ role: 'user', content:
          'ده ردك:\n' + draft + '\n\nالأخطاء اللي لازم تتصلح:\n' + errLines.join('\n') +
          '\n\nاكتب الرد بعد التصحيح بس. ممنوع تكتب «ملاحظات» أو أقواس مربعة أو أي كلام عن المراجعة.' }], function (tok, all) { events({ t: 'token', text: tok, acc: all }); }, 'medium', 700);
        const cand = String(fx.text || '').trim();
        const bad = !cand || cand.length < Math.max(12, draft.length * 0.35) || /[\[\]]/.test(cand) || /ملاحظات|المراجعة/.test(cand) || cand === critique;
        if (!bad) { final = cand; fixed = true; }
        else { events({ t: 'fix-rejected' }); }
      } catch (e) {}
    }
    events({ t: 'final', text: final });
    return { final: final, think: { plan: plan, steps: stepOut, tools: tools, draft: draft, critique: critique, fixed: fixed, complex: complex, effort: effort, ms: Date.now() - t0 } };
  }

  return { run: run, isComplex: isComplex, parsePlan: parsePlan, parseTools: parseTools, MAX_TOOLS: MAX_TOOLS };
})();
