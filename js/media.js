/* js/media.js — شاشة «ميديا» في ليل: صوت، تفريغ، صور، مونتاج.
   بيركّب نفسه في الشريط السفلي، مش محتاج تعديل في app.js. */
(function () {
  'use strict';
  if (window.__leilMediaLoaded) return;
  window.__leilMediaLoaded = true;

  const base = () => {
    try { if (location.port === '8787') return location.origin; } catch (e) {}
    return 'http://127.0.0.1:8787';
  };
  const api = async (p, body) => {
    const r = await fetch(base() + p, body === undefined ? { credentials: 'same-origin' }
      : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ ok: false, error: 'رد غير مفهوم من الجسر' }));
    if (!r.ok && j && j.error) throw new Error(j.error);
    return j;
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fileUrl = (u) => base() + u;

  let state = { tab: 'voice', status: null, busy: '', out: {} };

  function shell() {
    return `<div class="media" id="media-root">
      <div class="media-head">
        <h2>ميديا</h2>
        <span class="media-hint">كل حاجة على جهازك — مفيش رفع لأي حد</span>
      </div>
      <div class="media-tabs">
        <button data-mtab="voice" class="on">صوت</button>
        <button data-mtab="asr">تفريغ</button>
        <button data-mtab="image">صور</button>
        <button data-mtab="video">مونتاج</button>
        <button data-mtab="setup">تنزيل</button>
      </div>
      <div id="media-body"></div>
    </div>`;
  }

  function bodyHTML() {
    const s = state.status || { engine: {}, models: {}, edge: [] };
    if (state.tab === 'voice') {
      const edgeVoices = (s.edge || []).map((v) => `<option value="${esc(v.id)}">${esc(v.label)} — أونلاين</option>`).join('');
      const localVoices = Object.entries(s.models || {}).filter(([, m]) => m.kind === 'tts' && m.ready)
        .map(([id, m]) => `<option value="${esc(id)}">${esc(m.label)} — محلي</option>`).join('');
      return `
      <label class="media-lbl">النص</label>
      <textarea id="m-tts-text" rows="4" placeholder="اكتب اللي عايز تسمعه بالمصري…">أهلاً يا هندسة، أنا ليل. النهاردة هنحضّر حلقة جديدة من الرواية.</textarea>
      <div class="media-row">
        <select id="m-tts-voice">${edgeVoices}${localVoices || '<option value="tts_kareem">كرم — محلي</option>'}</select>
        <select id="m-tts-engine">
          <option value="auto">أونلاين ثم محلي</option>
          <option value="local">محلي بس</option>
        </select>
        <button class="media-btn" id="m-tts-go">اتكلم</button>
      </div>
      <div id="m-tts-out" class="media-out">${state.out.tts || ''}</div>`;
    }
    if (state.tab === 'asr') {
      return `
      <label class="media-lbl">ملف صوت (wav/mp3/m4a)</label>
      <input type="file" id="m-asr-file" accept="audio/*">
      <div class="media-row">
        <select id="m-asr-model"><option value="base">متوسط (أدق)</option><option value="tiny">صغير (أسرع)</option></select>
        <button class="media-btn" id="m-asr-go">فرّغ</button>
      </div>
      <div id="m-asr-out" class="media-out">${state.out.asr || ''}</div>`;
    }
    if (state.tab === 'image') {
      return `
      <label class="media-lbl">الوصف (إنجليزي — الموديل مايفهمش عربي)</label>
      <input id="m-img-prompt" placeholder="a lighthouse on a stormy coast at night, cinematic">
      <div class="media-row">
        <select id="m-img-size"><option value="512" selected>512×512 (الافتراضي)</option><option value="640">640×640</option><option value="768">768×768 (أعلى وأبطأ)</option></select>
        <button class="media-btn" id="m-img-go">ارسم</button>
      </div>
      <div id="m-img-out" class="media-out">${state.out.image || ''}</div>`;
    }
    if (state.tab === 'video') {
      return `
      <label class="media-lbl">صور المشاهد (بالترتيب) + مدة كل واحدة بالثواني</label>
      <input type="file" id="m-vid-imgs" accept="image/*" multiple>
      <div id="m-vid-list" class="media-shots"></div>
      <label class="media-lbl">الصوت (اختياري)</label>
      <input type="file" id="m-vid-audio" accept="audio/*">
      <div class="media-row"><button class="media-btn" id="m-vid-go">اعمل الفيديو</button></div>
      <div class="media-sep">أو: من نص لفيديو كامل (صور من الموديل + تعليق + مونتاج)</div>
      <textarea id="m-prod-text" rows="3" placeholder="اكتب نص التعليق…">في الليل، لما البحر يهدى، بيبان النور من بعيد.</textarea>
      <div class="media-row">
        <select id="m-prod-size"><option value="512" selected>صور 512</option><option value="768">صور 768</option></select>
        <button class="media-btn" id="m-prod-go">انتج الفيديو</button>
      </div>
      <div id="m-prod-out" class="media-out"></div>
      <div id="m-vid-out" class="media-out">${state.out.video || ''}</div>`;
    }
    const rows = Object.entries(s.models || {}).map(([id, m]) => `
      <div class="media-model">
        <div><b>${esc(m.label)}</b><div class="media-sub">${esc(m.license)} · ${(m.size / 1048576).toFixed(0)} ميجا${m.note ? ' · ' + esc(m.note) : ''}</div></div>
        ${m.ready ? '<span class="media-ok">جاهز</span>'
          : m.dl && m.dl.running ? `<span class="media-sub">${m.dl.pct}%</span>`
          : `<button class="media-btn sm" data-mdl="${esc(id)}">نزّل</button>`}
      </div>`).join('');
    const eg = s.egy || {};
    const egyBlock = `
      <div class="media-model" style="margin-top:10px">
        <div><b>الصوت المصري المحلي (XTTS)</b>
          <div class="media-sub">تحميل ~٤ جيجا · ١٠–٢٠ دقيقة · مرة واحدة · بعدها مفيش نت خالص</div></div>
        ${eg.installed ? '<span class="media-ok">جاهز</span>'
          : !eg.platform_ok ? '<span class="media-sub">ويندوز بس</span>'
          : eg.running ? '<span class="media-sub">بيسطّب…</span>'
          : '<button class="media-btn sm" id="m-egy">سطّب الصوت المصري</button>'}
      </div>
      ${eg.log ? `<pre class="media-log">${esc(eg.log.slice(-800))}</pre>` : ''}`;
    return `<div class="media-models">${rows}</div>${egyBlock}
      <div class="media-sub">المحرك: sherpa ${s.engine && s.engine.sherpa ? '✅' : '❌'} · ffmpeg ${s.engine && s.engine.ffmpeg ? '✅' : '❌'} · صور ${s.engine && s.engine.sd ? '✅' : '❌'}</div>`;
  }

  function render() {
    const root = document.getElementById('media-root');
    if (!root) return;
    root.querySelectorAll('[data-mtab]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-mtab') === state.tab));
    const body = root.querySelector('#media-body');
    if (body) body.innerHTML = bodyHTML();
    wire();
  }

  function mountView() {
    const v = document.getElementById('view');
    if (!v) return;
    if (!document.getElementById('media-root')) v.innerHTML = shell();
    render();
    refresh();
    document.body.classList.add('no-composer');
  }

  async function refresh() {
    try { state.status = await api('/api/media/status'); } catch (e) { state.status = null; }
    render();
  }

  function wire() {
    document.querySelectorAll('[data-mtab]').forEach((b) => b.onclick = () => { state.tab = b.getAttribute('data-mtab'); render(); });
    document.querySelectorAll('[data-mdl]').forEach((b) => b.onclick = async () => {
      const id = b.getAttribute('data-mdl');
      b.textContent = 'بدأ…';
      try { await api('/api/media/dl', { id }); } catch (e) { alert(e.message); }
      setTimeout(refresh, 800);
    });
    const egyBtn = document.getElementById('m-egy');
    if (egyBtn) egyBtn.onclick = async () => {
      if (!confirm('تحميل ~٤ جيجا مرة واحدة، وبعدها الصوت المصري بيشتغل من غير نت. نبدأ؟')) return;
      try { const r = await api('/api/media/egy', {}); if (!r.ok) throw new Error(r.error || 'فشل'); } catch (e) { alert(e.message); }
      setTimeout(refresh, 1500);
    };
    const ttsGo = document.getElementById('m-tts-go');
    if (ttsGo) ttsGo.onclick = async () => {
      const text = document.getElementById('m-tts-text').value.trim();
      const voice = document.getElementById('m-tts-voice').value;
      const eng = document.getElementById('m-tts-engine').value;
      const out = document.getElementById('m-tts-out');
      out.innerHTML = '<span class="media-sub">بيتكلم…</span>';
      try {
        const r = await api('/api/media/tts', { text, voice, engine: eng === 'local' ? 'local' : 'auto', strictOnline: false });
        if (!r.ok) throw new Error(r.error || 'فشل');
        const note = r.fellBackFrom ? `<div class="media-sub warn">الأونلاين مش متاح (${esc(r.fellBackFrom)}) — ده صوت محلي</div>` : '';
        out.innerHTML = `<audio controls src="${fileUrl(r.url)}"></audio>
          <div class="media-sub">${esc(r.engine)} · ${r.ms ? r.ms + ' مللي' : ''}</div>${note}`;
        state.out.tts = out.innerHTML;
      } catch (e) { out.innerHTML = `<div class="media-sub err">${esc(e.message)}</div>`; }
    };
    const asrGo = document.getElementById('m-asr-go');
    if (asrGo) asrGo.onclick = async () => {
      const f = document.getElementById('m-asr-file').files[0];
      const out = document.getElementById('m-asr-out');
      if (!f) return;
      out.innerHTML = '<span class="media-sub">بيفرّغ…</span>';
      const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(f); });
      try {
        const r = await api('/api/media/asr', { dataUrl, model: document.getElementById('m-asr-model').value });
        if (!r.ok) throw new Error(r.error || 'فشل');
        out.innerHTML = `<div class="media-text">${esc(r.text)}</div><div class="media-sub">${r.ms} مللي</div>`;
        state.out.asr = out.innerHTML;
      } catch (e) { out.innerHTML = `<div class="media-sub err">${esc(e.message)}</div>`; }
    };
    const imgGo = document.getElementById('m-img-go');
    if (imgGo) imgGo.onclick = async () => {
      const prompt = document.getElementById('m-img-prompt').value.trim();
      const size = Number(document.getElementById('m-img-size').value) || 512;
      const out = document.getElementById('m-img-out');
      out.innerHTML = '<span class="media-sub">بيرسم… (أول صورة بتاخد وقت أطول)</span>';
      try {
        const r = await api('/api/media/image', { prompt, width: size, height: size, steps: 1 });
        if (!r.ok) throw new Error(r.error || 'فشل');
        out.innerHTML = `<img class="media-img" src="${fileUrl(r.url)}" alt=""><div class="media-sub">${r.width}×${r.height} · ${(r.ms / 1000).toFixed(1)} ث</div>`;
        state.out.image = out.innerHTML;
      } catch (e) { out.innerHTML = `<div class="media-sub err">${esc(e.message)}</div>`; }
    };
    const imgs = document.getElementById('m-vid-imgs');
    if (imgs) imgs.onchange = () => {
      const list = document.getElementById('m-vid-list');
      list.innerHTML = Array.from(imgs.files).map((f, i) => `<div class="media-shot"><span>${esc(f.name)}</span><input type="number" min="1" max="30" value="3" data-dur="${i}"> ث</div>`).join('');
    };
    const prodGo = document.getElementById('m-prod-go');
    if (prodGo) prodGo.onclick = async () => {
      const text = (document.getElementById('m-prod-text').value || '').trim();
      const size = Number(document.getElementById('m-prod-size').value) || 512;
      const out = document.getElementById('m-prod-out');
      if (!text) { out.innerHTML = '<div class="media-sub err">اكتب نص الأول</div>'; return; }
      out.innerHTML = '<span class="media-sub">بيولّد الصور والتعليق والمونتاج… (دقايق على جهاز ضعيف)</span>';
      try {
        const r = await api('/api/media/produce', { text, size, shots: 3 });
        if (!r.ok) throw new Error(r.error || 'فشل');
        out.innerHTML = `<video controls class="media-vid" src="${fileUrl(r.url)}"></video>
          <div class="media-sub">${r.shots} مشهد · صوت: ${esc(r.voice)} · ${(r.ms / 1000).toFixed(0)} ث</div>`;
      } catch (e) { out.innerHTML = `<div class="media-sub err">${esc(e.message)}</div>`; }
    };
    const vidGo = document.getElementById('m-vid-go');
    if (vidGo) vidGo.onclick = async () => {
      const out = document.getElementById('m-vid-out');
      const files = Array.from((document.getElementById('m-vid-imgs') || {}).files || []);
      if (!files.length) { out.innerHTML = '<div class="media-sub err">اختار صور الأول</div>'; return; }
      out.innerHTML = '<span class="media-sub">بيبني الفيديو…</span>';
      const shots = [];
      for (let i = 0; i < files.length; i++) {
        const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(files[i]); });
        const el = document.querySelector(`[data-dur="${i}"]`);
        shots.push({ dataUrl, duration: Number(el && el.value) || 3 });
      }
      const af = (document.getElementById('m-vid-audio') || {}).files;
      let audio = null;
      if (af && af[0]) audio = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(af[0]); });
      try {
        const r = await api('/api/media/video', { op: 'slideshow', shots, audio });
        if (!r.ok) throw new Error(r.error || 'فشل');
        out.innerHTML = `<video controls class="media-vid" src="${fileUrl(r.url)}"></video><div class="media-sub">${r.shots} مشهد · ${(r.ms / 1000).toFixed(1)} ث</div>`;
        state.out.video = out.innerHTML;
      } catch (e) { out.innerHTML = `<div class="media-sub err">${esc(e.message)}</div>`; }
    };
  }

  function injectTab() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[data-view="media"]')) return;
    const btn = document.createElement('button');
    btn.className = 'nav-btn';
    btn.setAttribute('data-view', 'media');
    btn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 18V9m5 9V5m5 13v-6m5 6V8"/></svg><span>ميديا</span>';
    btn.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      e.preventDefault();
      nav.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
      mountView();
    }, true);
    const more = nav.querySelector('[data-view="more"]');
    nav.insertBefore(btn, more || null);
  }

  const boot = () => { injectTab(); const nav = document.getElementById('nav'); if (nav) new MutationObserver(() => injectTab()).observe(nav, { childList: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
