/* التعلّم الذاتي: تصحيحات العميل تتحول قواعد، والمهام المتكررة تتحول مهارات */
window.LeilLearn = (function () {
  const MARK = /^(لأ|لا\b|مش كده|مش صح|غلط|صحح|بلاش|متكتبش|متستخدمش|خليها|عايزها)/;

  function isCorrection(text) { return MARK.test(String(text || '').trim()); }

  function clean(t) {
    let s = String(t || '').replace(/\s+/g, ' ').trim();
    s = s.replace(/^(لأ|لا|مش كده|مش صح|غلط|صحح|بلاش|متكتبش|متستخدمش|خليها|عايزها)[\s،,:.\-]*/gi, '');
    s = s.replace(/^["'«»]+|["'«»]+$/g, '').trim();
    if (s.length > 0) s = s.charAt(0).toUpperCase() + s.slice(1);
    return s;
  }
  function addRule(rules, wrong, right, source) {
    const t = clean(right);
    if (t.length < 4) return null;
    const norm = x => String(x).toLowerCase().replace(/[^\u0621-\u064aa-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    const words = new Set(norm(t));
    const similar = rules.some(r => {
      const w = norm(r.right); if (!w.length) return false;
      const common = w.filter(x => words.has(x)).length;
      return common / Math.max(w.length, words.size) > 0.6;
    });
    if (rules.some(r => r.right === t) || similar) return null;
    const r = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      ts: Date.now(), wrong: String(wrong || '').slice(0, 300), right: t.slice(0, 500), source: source || 'تصحيح' };
    rules.unshift(r);
    if (rules.length > 200) rules.length = 200;
    return r;
  }

  function promptBlock(rules) {
    const act = (rules || []).filter(r => r.active !== false);
    if (!act.length) return '';
    act.slice(0, 12).forEach(r => { r.uses = (r.uses || 0) + 1; });
    return 'قواعد ثابتة اتعلمتها من صاحب التطبيق (التزم بيها في كل رد):\n' +
      act.slice(0, 12).map((r, i) => (i + 1) + ') ' + r.right).join('\n');
  }
  /* قاعدة اتكرر التصحيح عليها مرتين = بتضر → تتوقف لوحدها */
  function markHit(rules) {
    const act = (rules || []).filter(r => r.active !== false);
    if (!act.length) return null;
    const r = act[0];
    r.hits = (r.hits || 0) + 1;
    if (r.hits >= 2) { r.active = false; r.off = 'اتوقفت: التصحيح اتكرر عليها مرتين'; }
    return r;
  }

  /* يقترح مهارة لما نفس النوع من الطلبات يتكرر ٣ مرات */
  function suggestSkills(history, existingSkills) {
    const stop = new Set(['عايز','اكتبلي','اعمل','ممكن','لو','في','على','من','عن','مع','ازاي','إزاي','ايه','إيه','ده','دي','و','أو','كل','بس','مش','انت','أنا','اكتب','قولي','اديني']);
    const counts = new Map();
    (history || []).forEach(h => {
      const words = String(h).toLowerCase().replace(/[^\u0621-\u064Aa-z0-9\s]/g, ' ').split(/\s+/)
        .filter(w => w.length > 3 && !stop.has(w));
      const uniq = [...new Set(words)].slice(0, 6);
      uniq.forEach(w => counts.set(w, (counts.get(w) || 0) + 1));
    });
    const existingNames = new Set((existingSkills || []).map(s => s.t));
    return [...counts.entries()].filter(([w, c]) => c >= 3 && !existingNames.has(w))
      .sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([w, c]) => ({ id: 's' + w, word: w, count: c,
        title: 'مهارة: ' + w,
        prompt: 'لما الطلب يكون عن «' + w + '»: ابدأ بالأساسيات، اسأل سؤال توضيحي واحد لو ناقص، وادّي خطوات عملية مرقمة مع مثال. اختصر ومتكررش.' }));
  }
  return { isCorrection, addRule, promptBlock, suggestSkills, markHit, clean };
})();
