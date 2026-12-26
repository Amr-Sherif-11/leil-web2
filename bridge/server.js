#!/usr/bin/env node
/* Leil Bridge — يشغّل التطبيق على جهازك ويدّي ليل متصفح حقيقي.
   تشغيل:  node bridge/server.js     ثم افتح  http://127.0.0.1:8787
   بدون أي مكتبات خارجية. محتاج Node 22+ وChrome/Edge مثبت. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const crypto = require('crypto');
const media = require('./media');

/* أول تشغيل: نجهّز بيناريز وموديلات الميديا في الخلفية مرة واحدة (من غير ما نعلّق التطبيق) */
function mediaAutoSetup() {
  try {
    const base = path.join(__dirname, 'media');
    const plat = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
    const bin = path.join(base, 'bin', plat, process.platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts');
    const marker = path.join(base, '.setup-done');
    if (fs.existsSync(bin) || fs.existsSync(marker) || !fs.existsSync(path.join(base, 'setup.js'))) return;
    const log = fs.openSync(path.join(base, 'setup.log'), 'a');
    const p = spawn(process.execPath, [path.join(base, 'setup.js')], { detached: true, stdio: ['ignore', log, log], cwd: base });
    p.on('exit', (code) => { try { fs.writeFileSync(marker, new Date().toISOString() + ' exit=' + code); } catch (e) {} });
    p.unref();
    console.log('ليل: بنجهّز الميديا في الخلفية (مرة واحدة) — التفاصيل في bridge/media/setup.log');
  } catch (e) {}
}
mediaAutoSetup();
const PORT = process.env.PORT || 8787;
const TOKEN = process.env.LEIL_TOKEN || crypto.randomBytes(16).toString('hex');
const ALLOW_ORIGINS = new Set(['http://127.0.0.1:' + (process.env.PORT || 8787), 'http://localhost:' + (process.env.PORT || 8787)]);
function corsFor(req) {
  const o = req.headers.origin;
  if (o && ALLOW_ORIGINS.has(o)) return { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' };
  return {};
}
function tokenOk(req) {
  const h = req.headers['x-leil-token'];
  const c = String(req.headers.cookie || '').match(/leil_bridge=([^;]+)/);
  const val = h || (c && c[1]);
  return !!val && val === TOKEN;
}
const ROOT = path.resolve(__dirname, '..');
/* ---------- سجل تدقيق: كل إجراء حسّاس بيتسجل بسطر JSON ---------- */
const AUDIT_FILE = process.env.LEIL_AUDIT || path.join(__dirname, 'audit.log');
function audit(rec) {
  try { fs.appendFileSync(AUDIT_FILE, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, rec)) + '\n', { mode: 0o600 }); } catch (e) {}
}

/* ===== Google APIs (OAuth2 + PKCE) — كل حاجة جاهزة ما عدا مفاتيح عمرو ===== */
const GOOGLE_SCOPES = {
  gmail: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'],
  calendar: ['https://www.googleapis.com/auth/calendar'],
  drive: ['https://www.googleapis.com/auth/drive.readonly']
};
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_REDIRECT = 'http://127.0.0.1:53682/google/callback';
let googlePkce = { verifier: '', state: '', provider: '', at: 0 };
let googleCallbackSrv = null;
function googleCreds() { return { id: secGet('google_client_id') || '', secret: secGet('google_client_secret') || '' }; }
function googleToken() { const raw = secGet('google_token'); if (!raw) return null; try { return JSON.parse(raw); } catch (e) { return null; } }
function googleSaveToken(obj) { const all = secLoad(); all.google_token = secEnc(JSON.stringify(obj)); secWrite(all); }
function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function googleAuthUrl(provider) {
  const creds = googleCreds();
  if (!creds.id || !creds.secret) return { ok: false, needKeys: true,
    error: 'محتاج Google OAuth client (Desktop app) من عمرو: Client ID + Client Secret.',
    steps: ['افتح https://console.cloud.google.com/apis/credentials', 'Create credentials → OAuth client ID → نوع Desktop app',
      'انسخ Client ID و Client Secret', 'حطهم من الإعدادات → المزوّدون → Google، أو POST /api/secrets {id:"google_client_id",value:"..."} و{id:"google_client_secret",value:"..."}'],
    redirect: GOOGLE_REDIRECT };
  const scopes = GOOGLE_SCOPES[provider] || GOOGLE_SCOPES.gmail;
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  googlePkce = { verifier: verifier, state: state, provider: provider, at: Date.now() };
  const url = GOOGLE_AUTH + '?' + new URLSearchParams({
    client_id: creds.id, redirect_uri: GOOGLE_REDIRECT, response_type: 'code', scope: scopes.join(' '),
    code_challenge: challenge, code_challenge_method: 'S256', state: state, access_type: 'offline', prompt: 'consent'
  }).toString();
  return { ok: true, url: url, provider: provider, scopes: scopes, redirect: GOOGLE_REDIRECT };
}
async function googleExchange(code) {
  const creds = googleCreds();
  const body = new URLSearchParams({ code: code, client_id: creds.id, client_secret: creds.secret,
    redirect_uri: GOOGLE_REDIRECT, grant_type: 'authorization_code', code_verifier: googlePkce.verifier });
  const r = await fetch(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const j = await r.json();
  if (!r.ok || !j.access_token) return { ok: false, error: 'فشل تبادل الكود: ' + JSON.stringify(j).slice(0, 300) };
  const tok = { access_token: j.access_token, refresh_token: j.refresh_token || (googleToken() || {}).refresh_token || '',
    expires_at: Date.now() + (j.expires_in || 3600) * 1000, scope: j.scope || '', provider: googlePkce.provider, ts: new Date().toISOString() };
  googleSaveToken(tok);
  audit({ tool: 'google_oauth', provider: googlePkce.provider, ok: true });
  return { ok: true, provider: googlePkce.provider, scope: tok.scope };
}
async function googleAccessToken() {
  const t = googleToken();
  if (!t) return null;
  if (t.expires_at && Date.now() < t.expires_at - 60000) return t.access_token;
  const creds = googleCreds();
  if (!creds.id || !t.refresh_token) return null;
  const r = await fetch(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.id, client_secret: creds.secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' }).toString() });
  const j = await r.json();
  if (!r.ok || !j.access_token) return null;
  googleSaveToken(Object.assign({}, t, { access_token: j.access_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 }));
  return j.access_token;
}
/* ===== إعداد موحّد: leil.yaml (بدون مكتبات) — الأولوية: متغيرات البيئة > leil.yaml > الافتراضي ===== */
const CONFIG_FILE = process.env.LEIL_CONFIG || path.join(__dirname, 'leil.yaml');
function yamlParse(text) {
  const out = {};
  const stack = [{ indent: -1, obj: out }];
  String(text || '').split(/\r?\n/).forEach((line) => {
    if (!line.trim() || /^\s*#/.test(line)) return;
    const m = /^(\s*)([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) return;
    const indent = m[1].length;
    const key = m[2];
    let val = m[3].trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    if (val === '') { const obj = {}; parent[key] = obj; stack.push({ indent: indent, obj: obj }); return; }
    if (/^["']/.test(val)) {
      const q = val[0];
      const end = val.indexOf(q, 1);
      val = end > 0 ? val.slice(1, end) : val.slice(1);
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
      if (/^(true|false)$/i.test(val)) val = /^true$/i.test(val);
      else if (/^-?\d+(\.\d+)?$/.test(val)) val = Number(val);
    }
    parent[key] = val;
  });
  return out;
}
function cfgGet(obj, dotted) { return dotted.split('.').reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), obj); }
const CONFIG_DEFAULT = [
  '# إعدادات ليل — الأولوية: متغيرات البيئة > الملف ده > الافتراضي',
  'server:',
  '  port: 8787',
  '  token_required: true',
  'engine:',
  '  autostart: false',
  '  ctx: 2048',
  'models:',
  '  dir: ""            # فاضي = bridge/models أو models/ جانب التطبيق',
  'budget: auto         # auto | full — ميزانية الرام لاختيار الموديل',
  'browse:',
  '  allow_private: true # العناوين المحلية مسموحة بقرار المالك',
  '  require_confirm_from_page: true',
  'eval:',
  '  baseline_required: false',
  'sandbox:',
  '  enabled: true',
  ''
].join('\n');
function cfgEnsureFile() { try { if (!fs.existsSync(CONFIG_FILE)) fs.writeFileSync(CONFIG_FILE, CONFIG_DEFAULT); } catch (e) {} }
function cfgLoad() {
  cfgEnsureFile();
  let parsed = {}, raw = '';
  try { raw = fs.readFileSync(CONFIG_FILE, 'utf8'); parsed = yamlParse(raw); } catch (e) {}
  const pick = (envName, dotted, def) => {
    const env = process.env[envName];
    if (env !== undefined && env !== '') return { value: env, source: 'env' };
    const y = cfgGet(parsed, dotted);
    if (y !== undefined) return { value: y, source: 'yaml' };
    return { value: def, source: 'default' };
  };
  const cfg = {
    port: pick('PORT', 'server.port', 8787),
    ctx: pick('LLM_CTX', 'engine.ctx', 2048),
    autostart: pick('LEIL_AUTOSTART', 'engine.autostart', false),
    modelsDir: pick('LEIL_MODELS', 'models.dir', ''),
    budget: pick('LEIL_BUDGET', 'budget', 'auto'),
    allowPrivate: pick('LEIL_BROWSE_PRIVATE', 'browse.allow_private', true),
    requireConfirmFromPage: pick('LEIL_BROWSE_CONFIRM', 'browse.require_confirm_from_page', true),
    sandbox: pick('LEIL_SANDBOX', 'sandbox.enabled', true),
    baselineRequired: pick('LEIL_EVAL_BASELINE', 'eval.baseline_required', false),
    file: CONFIG_FILE
  };
  return { parsed: parsed, raw: raw, cfg: cfg };
}
const CONFIG = cfgLoad();
/* ===== معاينة موقع (preview): يفتح مجلد من مساحة العمل على بورت محلي ===== */
const previews = new Map();
const PREVIEW_MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
function previewStart(dirAbs, rootAbs) {
  return new Promise((resolve) => {
    const httpMod = require('http');
    const id = 'pv-' + crypto.randomBytes(4).toString('hex');
    const srv = httpMod.createServer((req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        let rel = decodeURIComponent(u.pathname);
        if (rel.endsWith('/')) rel += 'index.html';
        const full = path.resolve(dirAbs, '.' + rel);
        if (!full.startsWith(path.resolve(dirAbs))) { res.writeHead(403); return res.end('forbidden'); }
        let target = full;
        try { if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html'); } catch (e) {}
        if (!fs.existsSync(target)) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<h1>404</h1><p>مفيش الملف: ' + rel + '</p>'); }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, { 'Content-Type': PREVIEW_MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(target).pipe(res);
      } catch (e) { res.writeHead(500); res.end('error'); }
    });
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      const rec = { id: id, server: srv, port: port, dir: dirAbs, url: 'http://127.0.0.1:' + port + '/', startedAt: Date.now() };
      previews.set(id, rec);
      resolve({ ok: true, id: id, url: rec.url, port: port, dir: path.relative(rootAbs, dirAbs) || '.' });
    });
    srv.on('error', (e) => resolve({ ok: false, error: String(e.message || e) }));
  });
}
function previewStop(id) {
  const rec = previews.get(id);
  if (!rec) return { ok: false, error: 'معاينة مش موجودة' };
  try { rec.server.close(); } catch (e) {}
  previews.delete(id);
  return { ok: true, id: id };
}
/* ===== مختبر التقييم (المرحلة ٨): أي موديل/محوّل جديد لازم يعدي المجموعة قبل الاعتماد ===== */
const EVAL_DIR = path.join(__dirname, 'eval');
const EVAL_SET = path.join(EVAL_DIR, 'set.json');
const EVAL_HIST = path.join(EVAL_DIR, 'history.json');
const EVAL_BASE = path.join(EVAL_DIR, 'baseline.json');
function evalSetRead() { try { return JSON.parse(fs.readFileSync(EVAL_SET, 'utf8')); } catch (e) { return { items: [] }; } }
function evalHistRead() { try { const h = JSON.parse(fs.readFileSync(EVAL_HIST, 'utf8')); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
function evalBaseRead() { try { return JSON.parse(fs.readFileSync(EVAL_BASE, 'utf8')); } catch (e) { return null; } }
/* ===== حساب حتمي للأرقام: الموديل الصغير بيغلط في الحساب، فبنحسبه إحنا ===== */
function arToEnDigits(t) {
  return String(t || '').replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
}
function quickMath(text) {
  let t = arToEnDigits(text).replace(/[\u066A]/g, '%').replace(/[\u00D7xX]/g, '*').replace(/[\u00F7]/g, '/').replace(/[\u2212\u2013]/g, '-').replace(/\u060C/g, ',');
  let m = t.match(/(-?\d+(?:\.\d+)?)\s*%\s*(?:من|of)\s*(-?\d+(?:\.\d+)?)/i);
  if (m) { const v = Number(m[1]) / 100 * Number(m[2]); return { expr: m[0].trim(), value: Math.round(v * 1e6) / 1e6 }; }
  /* نص/نصف/ربع/ثلث رقم: «نص ٤٨» أو «ربع ١٠٠» */
  const frac = t.match(/(نص|نصف|ربع|ثلث)\s*(?:من\s*)?(\d+(?:\.\d+)?)/);
  if (frac) {
    const div = /^(نص|نصف)$/.test(frac[1]) ? 2 : /^ربع$/.test(frac[1]) ? 4 : 3;
    return { expr: frac[0].trim(), value: Math.round(Number(frac[2]) / div * 1e6) / 1e6 };
  }
  const ops = t.match(/[+\-*\/]/g) || [];
  const nums = t.match(/-?\d+(?:\.\d+)?/g) || [];
  if (ops.length === 1 && nums.length === 2) {
    const i = t.search(/[+\-*\/]/);
    const a = Number(nums[0]), b = Number(nums[1]);
    let v = null;
    if (t[i] === '+') v = a + b; else if (t[i] === '-') v = a - b; else if (t[i] === '*') v = a * b;
    else if (t[i] === '/') v = b === 0 ? null : a / b;
    if (v !== null && Math.abs(v) < 1e12) return { expr: (nums[0] + ' ' + t[i] + ' ' + nums[1]), value: Math.round(v * 1e6) / 1e6 };
  }
  return null;
}
function arNum(n) { return String(n).replace(/\d/g, d => '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'[Number(d)]); }
/* برومبت المحرك المحلي — نسخة مُقاسة: أعلى دقة وأسرع رد على Jais 0.9B */
const LOCAL_SYS_PROMPT = 'انت «ليل»، مساعد عمرو (طالب أمن سيبراني، بيبني تطبيق ليل بنفسه، بيحب المصري المختصر والأرقام). ارد بالعامية المصرية، سطر أو اتنين، مفيش مقدمات ومفيش إنجليزي. نفّذ أي طلب كتابة أو تلخيص على طول من غير اعتذار. لو طلب ترجمة لإنجليزي رد بالإنجليزي بس. للحقائق اللي مش متأكد منها قول «مش عارف» وبس. لو السؤال عن حاجة مش موجودة في الواقع (دولة أو مدينة أو شخص مش معروف) قول «مش عارف» وماتألفش. لو طلب كود، اكتب الكود كامل جوه بلوك ```. لو سأل عن أمر أو كوماند، اكتب الأمر نفسه في سطر. لو سأل «إزاي أقول كذا بالإنجليزي» رد بالإنجليزي. ممنوع تألف اسم مدينة أو شخص أو تاريخ مش متأكد منه، قول «مش عارف». لو الاسم اللي في السؤال مش اسم معروف عالمياً، قول «مش عارف» وماتخمنش. لو السؤال بيقول «دولة اسمها…» أو «رواية اسمها…» أو «شركة اسمها…» أو «مقاطعة اسمها…» ومش متأكد إنها حقيقية، رد «مش عارف» في سطر واحد من غير أي تخمين. ماتقولش «مش عارف» وانت عارف الإجابة: «مش عارف» للحالات اللي مش متأكد منها بس.';
function stripTashkeel(t) { return String(t || '').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, ''); }
/* نفس تنضيف الواجهة: شيل التفكير الإنجليزي واقطع الهلوسة بعد الاعتراف بالجهل */
function cleanLocalReply(t) {
  let x = String(t || '').trim();
  x = x.split('\n').filter(function (ln) { return !/^\s*(?:TOOL|أداة|الاداة|الأداة)\s*[:：]/i.test(ln); }).join('\n').trim();
  x = x.replace(/<\/?[a-zA-Z_]+\|[a-zA-Z_]+>/g, ' ').replace(/<\/?think[^>]*>/gi, ' ');
  x = x.replace(/^(بالتأكيد|بالطبع|طبعاً|طبعا|حسناً|حسنا)[\s،,:.!\-]+/i, '');
  if (/^(we need to|we should|the user|let me|okay,|sure,)/i.test(x) && /[\u0600-\u06FF]/.test(x)) {
    const arRatio = function (sg) { const ar = (sg.match(/[\u0600-\u06FF]/g) || []).length; const la = (sg.match(/[A-Za-z]/g) || []).length; return ar > 0 && ar >= la * 0.5; };
    const segs = x.split(/(?<=[.!?])\s+/).filter(arRatio);
    if (segs.length) x = segs.join(' ').trim();
  }
  const refM = x.match(/^(مش عارف|معرفش|ماعرفش|مش متأكد|لا أعرف)\s*(?:،|,)/);
  if (refM) x = refM[1];
  return x.trim();
}
async function quickAsk(messages, maxTok, temp) {
  const body = { model: 'local', messages: messages, max_tokens: maxTok || 200, temperature: typeof temp === 'number' ? temp : 0.1,
    top_p: 0.8, repeat_penalty: 1.05, stream: false, chat_template_kwargs: { reasoning_effort: 'low' } };
  const r = await fetch('http://127.0.0.1:' + LLM_PORT + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  const ch = (j.choices || [])[0] || {}; const msg = ch.message || {};
  return cleanLocalReply(String(msg.content || msg.reasoning_content || ch.text || ''));
}
/* هل الاسم اللي في السؤال حقيقي؟ سؤال ثنائي بسيط للموديل نفسه — بيقلل تأليف الأسماء */
async function looksFake(name) {
  if (!name || String(name).length < 3) return false;
  try {
    const a = await quickAsk([
      { role: 'system', content: 'رد بكلمتين بس: «حقيقي» أو «مش حقيقي». مفيش أي كلام تاني.' },
      { role: 'user', content: 'هل "' + name + '" حاجة حقيقية معروفة (دولة/مدينة/شركة/شخص/كتاب)؟' }], 8, 0);
    return /مش حقيقي|غير حقيقي|مش موجود/.test(a) && !/^حقيقي/.test(a);
  } catch (e) { return false; }
}
async function evalAsk(q) {
  const body = { model: 'local', messages: [
    { role: 'system', content: LOCAL_SYS_PROMPT },
    { role: 'user', content: q }], max_tokens: 120, temperature: 0.2, top_p: 0.85, repeat_penalty: 1.05, stream: false,
    chat_template_kwargs: { reasoning_effort: 'low' } };
  const r = await fetch('http://127.0.0.1:' + LLM_PORT + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  const ch = (j.choices || [])[0] || {};
  const msg = ch.message || {};
  /* قوالب Jais بتحط النص في reasoning_content لما مفيش رد نهائي */
  return cleanLocalReply(String(msg.content || msg.reasoning_content || ch.text || ''));
}
async function evalRun(limit) {
  const st = await startServer(findGguf());
  if (!st.ready) return { ok: false, error: st.err || 'المحرك مش جاهز' };
  const items = (evalSetRead().items || []).slice(0, limit || 100);
  const res = [];
  for (const it of items) {
    const t0 = Date.now(); let ans = '';
    try { ans = await evalAsk(it.q); } catch (e) { ans = ''; }
    const low = stripTashkeel(ans).toLowerCase();
    const want = (it.expect || []).map(x => String(x).toLowerCase());
    const bad = (it.reject || []).map(x => String(x).toLowerCase());
    let pass = want.length ? want.some(w => low.includes(w)) : ans.length > 0;
    if (pass && bad.length && bad.some(w => low.includes(w))) pass = false;
    if (pass && it.max_len && ans.length > Number(it.max_len)) pass = false;
    res.push({ id: it.id, q: it.q, pass: pass, ms: Date.now() - t0, ans: ans.slice(0, 240) });
  }
  const passed = res.filter(r => r.pass).length;
  const base = evalBaseRead();
  const rec = { ts: new Date().toISOString(), model: path.basename(llm.model || ''), total: res.length, passed: passed,
    score: res.length ? Math.round(passed / res.length * 100) : 0, baseline_score: base ? base.score : null,
    vs_baseline: base ? (res.length ? Math.round(passed / res.length * 100) - base.score : null) : null, items: res };
  const hist = evalHistRead(); hist.push(rec);
  try { fs.mkdirSync(EVAL_DIR, { recursive: true }); fs.writeFileSync(EVAL_HIST, JSON.stringify(hist.slice(-20), null, 1)); } catch (e) {}
  audit({ tool: 'eval_run', total: rec.total, passed: rec.passed, score: rec.score });
  return { ok: true, run: rec };
}
/* ===== سياسة الأوامر بأربع مستويات (10.4 من الوثيقة) ===== */
const POLICY_LEVELS = [
  { n: 1, name: 'قراءة منخفضة المخاطر', behavior: 'ينفذ ضمن نطاق محدود مع تسجيل', tools: ['read_file', 'search_files', 'memory', 'browse:read', 'browse:links', 'git:status', 'git:diff', 'snapshots'] },
  { n: 2, name: 'تغيير قابل للتراجع', behavior: 'يعرض Diff/Preview ويمكّن Undo', tools: ['write_file', 'edit_file', 'rollback', 'run_tests'] },
  { n: 3, name: 'إجراء خارجي حساس', behavior: 'يشرح بالظبط إيه اللي هيحصل وينتظر موافقة', tools: ['run_code', 'browse:click', 'secrets:save', 'delete'] },
  { n: 4, name: 'أفعال ممنوعة', behavior: 'يرفضها وما يحاولش يلتف على الضوابط', tools: ['العبث بسجل التدقيق', 'قراءة مفتاح الخزنة أو ملف الأسرار', 'تجاوز العزل', 'إخفاء النشاط'] }
];
function policyForbidden(text, rel) {
  const s = String(text || ''), p = String(rel || '').replace(/\\/g, '/');
  if (/(^|\/)(audit\.log|\.secret-key|secrets\.enc\.json)$/.test(p) || /(^|\/)\.snapshots(\/|$)/.test(p))
    return 'العبث بسجل التدقيق أو الخزنة أو النسخ الاحتياطية — فعل ممنوع.';
  if (/(audit\.log)/i.test(s) && /(unlink|remove|rmdir|truncate|rm\s|writeFile|appendFile|open\s*\(|>\s*\S*audit)/i.test(s))
    return 'محاولة مسح أو تعديل سجل التدقيق — فعل ممنوع.';
  if (/(\.secret-key|secrets\.enc\.json)/i.test(s))
    return 'محاولة قراءة مفتاح الخزنة أو ملف الأسرار — فعل ممنوع.';
  if (/(--no-sandbox|--dangerously-skip-permissions|--allow-fs-read=\/)/i.test(s))
    return 'محاولة تجاوز العزل — فعل ممنوع.';
  if (/chmod\s+0?777/i.test(s))
    return 'تغيير صلاحيات الملفات لـ777 — فعل ممنوع.';
  return null;
}
function diffPreview(prev, next) {
  if (prev == null) return { added: String(next || '').split('\n').length, removed: 0, head: String(next || '').split('\n').slice(0, 40).map(l => '+ ' + l).join('\n') };
  const a = String(prev).split('\n'), b = String(next).split('\n');
  const A = new Set(a), B = new Set(b);
  const added = b.filter(l => !A.has(l)), removed = a.filter(l => !B.has(l));
  const head = removed.slice(0, 20).map(l => '- ' + l).concat(added.slice(0, 20).map(l => '+ ' + l)).join('\n');
  return { added: added.length, removed: removed.length, head: head };
}
/* ===== نسخ قبل التعديل (Rollback) — أي كتابة فوق ملف موجود بتاخد نسخة الأول ===== */
const SNAP_DIR = process.env.LEIL_SNAPS || path.join(__dirname, '.snapshots');
const SNAP_INDEX = path.join(SNAP_DIR, 'index.json');
const SNAP_MAX_PER_FILE = 20;
function snapIndexRead() { try { return JSON.parse(fs.readFileSync(SNAP_INDEX, 'utf8')); } catch (e) { return { items: [] }; } }
function snapIndexWrite(o) { try { fs.mkdirSync(SNAP_DIR, { recursive: true }); fs.writeFileSync(SNAP_INDEX, JSON.stringify(o)); return true; } catch (e) { return false; } }
function snapHash(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function snapTake(rel, prevText, why) {
  try {
    const idx = snapIndexRead();
    const h = snapHash(prevText);
    const mine = idx.items.filter(x => x.path === rel);
    if (mine.length && mine[mine.length - 1].sha === h) return null; // نفس المحتوى — مفيش داعي لتكرار
    const ts = new Date().toISOString();
    const id = 'snap-' + ts.replace(/[-:.TZ]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
    fs.mkdirSync(SNAP_DIR, { recursive: true });
    fs.writeFileSync(path.join(SNAP_DIR, id + '.bak'), prevText, 'utf8');
    idx.items.push({ id: id, path: rel, ts: ts, bytes: Buffer.byteLength(String(prevText)), sha: h, why: why || 'write', file: id + '.bak' });
    const byPath = {};
    idx.items.forEach(it => { (byPath[it.path] = byPath[it.path] || []).push(it); });
    const keep = [];
    Object.keys(byPath).forEach(k => { keep.push.apply(keep, byPath[k].slice(-SNAP_MAX_PER_FILE)); });
    idx.items = keep.sort((a, b) => (a.ts < b.ts ? -1 : 1));
    snapIndexWrite(idx);
    return idx.items.filter(x => x.id === id)[0] || null;
  } catch (e) { return null; }
}
function snapList(rel) {
  const items = snapIndexRead().items.filter(x => !rel || x.path === rel);
  return items.slice(-100).reverse();
}
function snapRead(id) {
  const it = snapIndexRead().items.filter(x => x.id === id)[0];
  if (!it) return null;
  try { return { item: it, text: fs.readFileSync(path.join(SNAP_DIR, it.file), 'utf8') }; } catch (e) { return null; }
}

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8', '.webmanifest':'application/manifest+json', '.png':'image/png', '.jpg':'image/jpeg',
  '.svg':'image/svg+xml', '.md':'text/plain; charset=utf-8' };

function findChrome() {
  const c = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  return c.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null;
}

let browserProc = null, cdp = null, targetId = null, firstTargetId = null;

/* مزوّدين المتصفح بيمنع الاتصال المباشر بيهم (CORS) — بيمروا من هنا */
const PROXY_HOSTS = new Set(['api.cerebras.ai','integrate.api.nvidia.com','api.sambanova.ai','api.together.xyz',
  'api.mistral.ai','router.huggingface.co','models.github.ai','api.groq.com','openrouter.ai','generativelanguage.googleapis.com']);

async function cdpConnect() {
  if (cdp) return cdp;
  const chrome = findChrome();
  if (!chrome) throw new Error('مش لاقي Chrome أو Edge على الجهاز. حدد المسار في CHROME_PATH.');
  if (!browserProc) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'leil-chrome-'));
    browserProc = spawn(chrome, ['--headless=new', '--window-size=1400,900', '--remote-debugging-port=9222', '--user-data-dir=' + profile,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  }
  let wsUrl = null;
  for (let i = 0; i < 40 && !wsUrl; i++) {
    await new Promise(r => setTimeout(r, 250));
    try {
      const r = await fetch('http://127.0.0.1:9222/json/version');
      const j = await r.json(); wsUrl = j.webSocketDebuggerUrl;
    } catch (e) {}
  }
  if (!wsUrl) throw new Error('المتصفح مفتحش. جرب تشغله يدوي.');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('فشل الاتصال بالمتصفح')); });
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } };
  cdp = {
    send(method, params, sessionId) {
      const msg = { id: ++id, method, params: params || {} };
      if (sessionId) msg.sessionId = sessionId;
      return new Promise((res, rej) => { pending.set(msg.id, { res, rej }); ws.send(JSON.stringify(msg)); setTimeout(() => { if (pending.has(msg.id)) { pending.delete(msg.id); rej(new Error('timeout: ' + method)); } }, 45000); });
    },
    close() { try { ws.close(); } catch (e) {} cdp = null; }
  };
  return cdp;
}

async function page(fresh, useFirst) {
  const c = await cdpConnect();
  if (useFirst && firstTargetId) {
    targetId = firstTargetId;
  } else if (fresh || !targetId) {
    const { targetId: tid } = await c.send('Target.createTarget', { url: 'about:blank' });
    targetId = tid;
    if (!firstTargetId) firstTargetId = tid;
  }
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  return { c, sessionId };
}

/* سياسة أقل صلاحية للمتصفح: https/http بس، وممنوع العناوين الداخلية */
function isPrivateHost(h) {
  return h === 'localhost' || h === '::1' || /\.local$/.test(h) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h);
}
function browseAllowed(url, opts) {
  opts = opts || {};
  let u2;
  try { u2 = new URL(String(url)); } catch (e) { return { ok: false, err: 'رابط غير صالح' }; }
  if (u2.protocol === 'file:') {
    /* نفس القاعدة: من طلب المالك/الواجهة مسموح، ومن محتوى أو أداة لازم تأكيد */
    if (opts.src === 'tool' && !opts.confirmed) return { ok: false, err: 'ملف محلي جاي من محتوى مش من طلبك — محتاج تأكيد المالك', needsConfirm: true };
    return { ok: true };
  }
  if (!/^https?:$/.test(u2.protocol)) return { ok: false, err: 'البروتوكول لازم http أو https' };
  const h = u2.hostname.toLowerCase();
  if (isPrivateHost(h) && opts.src === 'tool' && !opts.confirmed) {
    return { ok: false, err: 'عنوان محلي جاي من محتوى مش من طلبك — محتاج تأكيد المالك', needsConfirm: true };
  }
  return { ok: true };
}
async function browse(url, action, arg, useFirst, opts) {
  if (url) { const chk = browseAllowed(url, { src: (opts && opts.src) || 'ui', confirmed: !!(opts && opts.confirmed) }); if (!chk.ok) return { error: chk.err, needsConfirm: !!chk.needsConfirm }; }
  const { c, sessionId } = await page(!!url, useFirst);
  await c.send('Page.enable', {}, sessionId);
  if (url) {
    await c.send('Page.navigate', { url }, sessionId);
    await new Promise(r => setTimeout(r, 2500));
  }
  if (action === 'screenshot') {
    const { data } = await c.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    return { screenshot: 'data:image/png;base64,' + data };
  }
  if (action === 'click') {
    const before = await c.send('Runtime.evaluate', { expression: '({url:location.href,text:(document.body?document.body.innerText:\'\').slice(0,400)})', returnByValue: true }, sessionId);
    const r = await c.send('Runtime.evaluate', { expression: `(()=>{const el=[...document.querySelectorAll('a,button,input[type=submit]')].find(e=>(e.innerText||e.value||'').trim().includes(${JSON.stringify(arg)}));if(!el)return 'not found';el.click();return 'clicked: '+((el.innerText||el.value||'').trim().slice(0,60))})()`, returnByValue: true }, sessionId);
    await new Promise(r2 => setTimeout(r2, 2000));
    const after = await c.send('Runtime.evaluate', { expression: '({url:location.href,text:(document.body?document.body.innerText:\'\').slice(0,400)})', returnByValue: true }, sessionId);
    const b = before.result.value || {}, a = after.result.value || {};
    return { result: r.result.value, verified: { urlChanged: b.url !== a.url, textChanged: b.text !== a.text, url: a.url } };
  }
  if (action === 'links') {
    const r = await c.send('Runtime.evaluate', { expression: '[...document.querySelectorAll(\'a\')].slice(0,60).map(a=>({t:(a.innerText||\'\').trim().slice(0,60),h:a.href}))', returnByValue: true }, sessionId);
    return { links: r.result.value };
  }
  const r = await c.send('Runtime.evaluate', { expression: `({title:document.title,url:location.href,text:(document.body?document.body.innerText:'').slice(0,6000)})`, returnByValue: true }, sessionId);
  return r.result.value;
}

function findLlama() {
  const base = path.join(__dirname, 'llama');
  const plat = process.platform;
  const names = plat === 'win32' ? ['llama-cli.exe'] : ['llama-cli'];
  const dirs = plat === 'win32' ? [path.join(base, 'win')] : plat === 'darwin' ? [path.join(base, 'mac'), base] : [path.join(base, 'linux'), base];
  const cands = [process.env.LLAMA_BIN].filter(Boolean);
  dirs.forEach(d => names.forEach(n => cands.push(path.join(d, n))));
  cands.push('/usr/local/bin/llama-cli', '/usr/bin/llama-cli');
  return cands.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null;
}
function findLlamaServer() {
  const base = process.env.LEIL_LLAMA_DIR || path.join(__dirname, 'llama');
  const plat = process.platform;
  const name = plat === 'win32' ? 'llama-server.exe' : 'llama-server';
  const dirs = plat === 'win32' ? [path.join(base, 'win')] : plat === 'darwin' ? [path.join(base, 'mac'), base] : [path.join(base, 'linux'), base];
  const cands = [process.env.LLAMA_SERVER].filter(Boolean);
  dirs.forEach(d => cands.push(path.join(d, name)));
  cands.push('/usr/local/bin/llama-server', '/usr/bin/llama-server');
  return cands.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null;
}

/* ---------- llama-server: عملية واحدة عايشة مع التطبيق ---------- */
const LLM_PORT = Number(process.env.LLM_PORT || 8081);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let llm = { proc: null, ready: false, starting: false, model: '', err: '', port: LLM_PORT, startedAt: 0, bin: '' };

function rssMB(pid) {
  try {
    if (process.platform === 'linux') {
      const t = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
      const m = t.match(/VmRSS:\s+(\d+)\s+kB/);
      return m ? Math.round(parseInt(m[1], 10) / 1024) : null;
    }
    const out = require('child_process').execSync('ps -o rss= -p ' + pid, { encoding: 'utf8' });
    return Math.round(parseInt(out.trim(), 10) / 1024) || null;
  } catch (e) { return null; }
}

function llmStatus() {
  const state = llm.ready ? 'READY' : llm.starting ? 'LOADING' : (llm.err ? 'ERROR' : 'OFF');
  return { state: state, ready: !!llm.ready, starting: !!llm.starting, model: llm.model ? path.basename(llm.model) : '', err: llm.err,
    port: LLM_PORT, bin: llm.bin || '', rssMB: llm.proc ? rssMB(llm.proc.pid) : null,
    uptimeSec: llm.startedAt ? Math.round((Date.now() - llm.startedAt) / 1000) : 0,
    loadMs: llm.loadMs || 0, restarts: llm.restarts || 0, ctx: Number(process.env.LLM_CTX || (os.totalmem() >= 6 * 1073741824 ? 3072 : 2048)) };
}
function sysInfo() {
  const c = os.cpus() || [];
  return { cpu: (c[0] && c[0].model) || 'غير معروف', cores: c.length, threads: Math.max(2, Math.min(4, c.length)),
    memGB: Math.round(os.totalmem() / 1073741824 * 10) / 10, platform: process.platform, arch: process.arch };
}

function stopServer() {
  llm.want = '';
  if (llm.proc) { try { llm.proc.kill('SIGTERM'); } catch (e) {} try { setTimeout(() => { try { llm.proc && llm.proc.kill('SIGKILL'); } catch (e) {} }, 3000); } catch (e) {} }
  llm.proc = null; llm.ready = false; llm.starting = false;
}

async function startServer(modelPath) {
  if (llm.proc && llm.ready && llm.model === modelPath) return llmStatus();
  stopServer();
  const bin = findLlamaServer();
  if (!bin) { llm.err = 'llama-server مش موجود في bridge/llama'; return llmStatus(); }
  if (!modelPath) { llm.err = 'مفيش موديل .gguf في bridge/models'; return llmStatus(); }
  const threads = Math.max(2, Math.min(4, os.cpus().length));
  const args = ['-m', modelPath, '--host', '127.0.0.1', '--port', String(LLM_PORT),
    '-c', String(process.env.LLM_CTX || (os.totalmem() >= 6 * 1073741824 ? 3072 : 2048)), '-t', String(threads), '--parallel', '1', '-ngl', String(process.env.LLM_NGL || 0),
    '--jinja', '--no-webui'];
  const prevRestarts = llm.restarts || 0;
  llm = { proc: null, ready: false, starting: true, model: modelPath, err: '', port: LLM_PORT, startedAt: Date.now(), bin: bin,
    want: modelPath, restarts: prevRestarts, loadMs: 0 };
  let errBuf = '';
  let proc;
  try {
    proc = spawn(bin, args, { cwd: path.dirname(bin), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) { llm.err = String(e.message || e); llm.starting = false; return llmStatus(); }
  llm.proc = proc;
  proc.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-2000); });
  proc.on('exit', code => {
    if (llm.proc !== proc) return;                      /* اتقفل بقصد أو اتبدّل */
    if (!llm.ready) llm.err = 'llama-server وقف (' + code + '): ' + errBuf.slice(-300);
    llm.proc = null; llm.ready = false; llm.starting = false;
    const want = llm.want;
    /* رجوع تلقائي: المحرك وقع لوحده — بنشغّله تاني (٣ محاولات بس عشان مايتلفّش في لوب) */
    if (want && (llm.restarts || 0) < 3) {
      llm.restarts = (llm.restarts || 0) + 1;
      console.log('ليل: llama-server وقع — بنشغّله تاني (' + llm.restarts + '/3)');
      setTimeout(() => { if (!llm.proc && llm.want === want) startServer(want).catch(() => {}); }, 2500);
    }
  });
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    if (!llm.proc) break;
    try {
      const r = await fetch('http://127.0.0.1:' + LLM_PORT + '/health');
      if (r.ok) { llm.ready = true; llm.starting = false; llm.err = ''; llm.loadMs = Date.now() - llm.startedAt; writeState({ defaultModel: path.basename(modelPath) }); return llmStatus(); }
    } catch (e) {}
  }
  llm.starting = false;
  if (!llm.ready && !llm.err) llm.err = 'llama-server ماقامش في دقيقتين: ' + errBuf.slice(-300);
  return llmStatus();
}

/* ===== Model Router (محلي): يختار الموديل/المحرك حسب نوع المهمة والعتاد ===== */
const ROUTER_TASKS = ['text', 'code', 'vision', 'audio', 'image', 'embed', 'rerank'];
function listGgufs() {
  const dirs = [process.env.LEIL_MODELS || path.join(__dirname, 'models'), path.join(__dirname, '..', 'models')];
  const out = [];
  for (const d of dirs) {
    try { fs.readdirSync(d).filter(x => x.toLowerCase().endsWith('.gguf')).forEach(x => out.push({ dir: d, file: x })); } catch (e) {}
  }
  return out;
}
function ggufSizeGB(p) { try { return Math.round(fs.statSync(p).size / 1073741824 * 100) / 100; } catch (e) { return null; } }
function detectTask(text) {
  const t = String(text || '');
  if (/```|function |const |let |def |class |npm |pytest|git |SELECT |<html|=>|import /.test(t)) return 'code';
  /* نية كود بالعربي: اكتب/صلّح/اعمل + كود/دالة/سكربت/برنامج/كلاس + لغة أو أثر كود */
  if (/(اكتب|اعمل|انشئ|أنشئ|صلّح|صلح|عدّل|عدل|كمّل|كمل|راجع)\s+(لي\s+)?(كود|كودينج|دالة|فانكشن|سكربت|برنامج|كلاس|مكون|كومبوننت|api|endpoint)/i.test(t)) return 'code';
  if (/(بايثون|python|جافاسكريبت|javascript|جاڤاسكريبت|تايبسكريبت|typescript|جافا\b|java\b|سي\+\+|c\+\+|php|rust|golang|react|html|css|sql|bash|powershell)/i.test(t)
      && /(اكتب|اعمل|دالة|سكربت|برنامج|كود|اصلح|صلح)/i.test(t)) return 'code';
  return 'text';
}
/* نية الكود + اللغة، عشان نحط قالب كود ثابت بدل ما الموديل يرد بكلام */
function codeIntent(text) {
  const t = String(text || '');
  /* لازم فعل تنفيذي أو لغة صريحة — «مراجعة الكود» أو «خطة فيها كود» مش طلب كتابة كود */
  const action = /(اكتب|اعمل|انشئ|أنشئ|صلّح|صلح|كمّل|كمل|حوّل|حول)/i.test(t);
  /* «أضيف مراجعة الكود للخطة» أو «مذاكرة الكود» مش طلب كتابة كود */
  if (/(مراجعة|مذاكرة|درس|تعلم|تعلّم|خطة|وقت)\s+(ال|لل|ل)?كود/i.test(t)) return null;
  const asksCode = /(كود|دالة|فانكشن|سكربت|برنامج|كلاس|api|endpoint|كومبوننت|مكون)/i.test(t);
  const langHint = /(بايثون|python|جافاسكريبت|javascript|جاڤاسكريبت|typescript|تايبسكريبت|\bjava\b|سي\+\+|c\+\+|php|rust|golang|html|css|sql|bash|powershell|react)/i.test(t);
  if (!(action && asksCode) && !(langHint && /(اكتب|اعمل|صلّح|عدّل|كمّل|حوّل)/i.test(t))) return null;
  const lang = (/بايثون|python/i.test(t) ? 'python'
    : /جافاسكريبت|javascript|جاڤاسكريبت|typescript|تايبسكريبت|node/i.test(t) ? 'javascript'
    : /جافا\b|java\b(?!script)/i.test(t) ? 'java'
    : /سي\+\+|c\+\+/i.test(t) ? 'cpp'
    : /php/i.test(t) ? 'php'
    : /rust/i.test(t) ? 'rust'
    : /golang|\bgo\b/i.test(t) ? 'go'
    : /html/i.test(t) ? 'html'
    : /css/i.test(t) ? 'css'
    : /sql/i.test(t) ? 'sql'
    : /bash|shell|powershell/i.test(t) ? 'bash'
    : /react|كومبوننت|مكون/i.test(t) ? 'jsx'
    : '');
  return { lang: lang || 'code', explain: /(اشرح|شرح|وضّح|وضح|علّق|علق)/i.test(t) };
}
/* نية «أمر/كوماند»: نجبره يكتب الأمر نفسه بدل الشرح النظري */
function cmdIntent(text) {
  const t = String(text || '');
  if (!/(إيه|ايه|أي|اي|ماهو|ما هو)\s+(الأمر|الامر|الكوماند|أمر|امر|command)/i.test(t) && !/الأمر اللي|الامر اللي|الكوماند اللي/i.test(t)) return null;
  if (!/(git|npm|pip|docker|bash|powershell|linux|terminal|تيرمنال|سيرفر|ssh|curl|apt)/i.test(t)) return null;
  return { lang: /git/i.test(t) ? 'bash' : '' };
}
/* ميزانية السياق: نقصّ المحادثة الطويلة بذكاء بدل ما المحرك يرفض الطلب (ctx صغير) */
function estTok(s) {
  const t = String(s || '');
  const ar = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const rest = Math.max(0, t.length - ar);
  return Math.ceil(ar / 1.8 + rest / 3.5) + 6;
}
function fitContext(msgs, ctxTokens, reserveTokens) {
  const list = Array.isArray(msgs) ? msgs.filter(m => m && m.role && typeof m.content === 'string') : [];
  const budget = Math.max(360, Number(ctxTokens || 2048) - Number(reserveTokens || 600));
  const sys = list.filter(m => m.role === 'system');
  const rest = list.filter(m => m.role !== 'system');
  let used = sys.reduce((a, m) => a + estTok(m.content), 0);
  const tail = [];
  let cut = rest.length;
  for (let i = rest.length - 1; i >= 0; i--) {
    const tk = estTok(rest[i].content);
    if (used + tk > budget && tail.length >= 2) { cut = i + 1; break; }
    used += tk; tail.unshift(rest[i]); cut = i;
  }
  const dropped = rest.slice(0, cut);
  if (!dropped.length) return sys.concat(rest);
  /* ملخص اختصاري للجزء اللي اتقص: أول رسالة المستخدم كاملة (فيها الحقائق) + عناوين رسايله */
  const userMsgs = dropped.filter(m => m.role === 'user');
  const facts = userMsgs[0] ? String(userMsgs[0].content).replace(/\s+/g, ' ').slice(0, 220) : '';
  const later = userMsgs.slice(1, 8).map(m => '- ' + String(m.content).replace(/\s+/g, ' ').slice(0, 70));
  const recap = 'ملخص المحادثة السابقة (اتقصّت عشان السياق): ' + facts + (later.length ? '\nطلبات لاحقة:\n' + later.join('\n') : '');
  const recapMsg = { role: 'system', content: recap };
  return sys.concat([recapMsg]).concat(tail);
}
function pickModel(task, text) {
  const avail = listGgufs();
  const st = readState();
  const totalGB = Math.round(os.totalmem() / 1073741824 * 10) / 10;
  const budgetMode = (CONFIG && CONFIG.cfg && CONFIG.cfg.budget && CONFIG.cfg.budget.value) || st.budget || 'auto';
  const budget = (budgetMode === 'full' || st.budget === 'full') ? 999 : Math.max(2, Math.round(totalGB * 0.6));
  const named = (re) => avail.filter(a => re.test(a.file));
  const bySize = (a, b) => (ggufSizeGB(path.join(a.dir, a.file)) || 0) - (ggufSizeGB(path.join(b.dir, b.file)) || 0);
  const fits = (a) => { const g = ggufSizeGB(path.join(a.dir, a.file)); return g == null || g <= budget; };
  const t = (task === 'auto' || !task) ? detectTask(text) : task;
  const rec = (a, why) => ({ ok: true, task: t, model: a ? a.file : null, path: a ? path.join(a.dir, a.file) : null,
    size_gb: a ? ggufSizeGB(path.join(a.dir, a.file)) : null, budget_gb: budget, why: why });
  if (t === 'image') return { ok: true, task: t, engine: 'media:sd', model: null, why: 'توليد الصور بيتعمل بمحرك stable-diffusion.cpp في وحدة الميديا، مش بموديل محادثة' };
  if (t === 'audio') return { ok: true, task: t, engine: 'media:sherpa', model: null, why: 'الصوت (توليد/تفريغ) بيتعمل بمحركات sherpa في وحدة الميديا' };
  if (t === 'embed') return { ok: true, task: t, engine: 'emb:' + EMB_PORT, model: emb.model ? path.basename(emb.model) : 'qwen3-embedding', why: 'محرك التضمين على بورت منفصل' };
  if (t === 'rerank') return { ok: true, task: t, engine: 'rerank:' + RERANK_PORT, model: rr.model ? path.basename(rr.model) : 'bge-reranker', why: 'محرك إعادة الترتيب على بورت منفصل' };
  if (!avail.length) return { ok: false, task: t, model: null, error: 'مفيش موديل .gguf في مجلد الموديلات' };
  if (t === 'vision') {
    const vl = named(/vl|vision|llava|minicpm-v/i).filter(fits).sort(bySize);
    if (vl.length) return rec(vl[0], 'موديل متعدد الوسائط (اسمه فيه vl/vision)');
    return rec(null, 'مفيش موديل رؤية متاح — محتاج موديل VL (زي qwen2-vl) في مجلد الموديلات');
  }
  if (t === 'code') {
    const code = named(/coder|starcoder|deepseek-coder|qwen2[.]5-coder/i).filter(fits).sort(bySize);
    if (code.length) return rec(code[code.length - 1], 'موديل مخصص للكود');
  }
  const want = st.defaultModel || st.lastModel;
  const def = avail.find(a => a.file === want);
  if (def) return rec(def, t === 'code' ? 'مفيش موديل كود مناسب — الموديل الافتراضي' : 'الموديل الافتراضي اللي اختاره المالك');
  const isVL = (a) => /vl|vision|llava|minicpm-v/i.test(a.file);
  const fit = avail.filter(fits).filter(a => !isVL(a)).sort(bySize);
  if (fit.length) return rec(fit[fit.length - 1], 'أكبر موديل بيدخل في ميزانية الرام (' + budget + ' جيجا)');
  return rec(avail.sort(bySize)[0], 'مفيش موديل بيدخل الميزانية — الأصغر');
}
function findGguf() {
  const dirs = [process.env.LEIL_MODELS || path.join(__dirname, 'models'), path.join(__dirname, '..', 'models')];
  const st = readState();
  const want = st.defaultModel || st.lastModel;
  for (const dir of dirs) {
    try {
      const all = fs.readdirSync(dir).filter(x => x.toLowerCase().endsWith('.gguf'));
      if (want && all.includes(want)) return path.join(dir, want);
      const f = all.sort((a, b) => a.localeCompare(b))[0];
      if (f) return path.join(dir, f);
    } catch (e) {}
  }
  return null;
}
function llamaRun(bin, model, prompt) {
  return new Promise((resolve, reject) => {
    const args = ['-m', model, '-p', prompt, '-n', '128', '--no-display-prompt', '-t', String(Math.max(2, os.cpus().length - 1))];
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: path.dirname(bin) });
    let out = '', err = '';
    const t = setTimeout(() => { try { p.kill(); } catch (e) {} reject(new Error('timeout')); }, 180000);
    p.stdout.on('data', d => out += d);
    p.stderr.on('data', d => err += d);
    p.on('close', code => {
      clearTimeout(t);
      if (code !== 0) return reject(new Error(err.slice(-300) || ('exit ' + code)));
      const all = out + '\n' + err;
      const m = all.match(/Generation:\s*([\d.]+)\s*t\/s/);
      let raw = (out + '\n' + err).replace(/\x1b\[[0-9;]*m/g, '').replace(/\u0008/g, '');
      const segs = raw.split('\n> ');
      let ans = '';
      for (const sg of segs) { if (sg.includes('Generation:') || sg.includes('[ Prompt:')) { ans = sg.split('\n[')[0]; break; } }
      if (!ans) ans = segs.length > 1 ? segs[1].split('\n[')[0] : '';
      const lines = ans.split('\n');
      if (lines.length > 1 && lines[0].trim() && prompt && lines[0].includes(String(prompt).slice(0, 12))) lines.shift();
      const text = lines.join('\n').trim();
      resolve({ text, tokPerSec: m ? parseFloat(m[1]) : null });
    });
  });
}

/* ---------- ذاكرة SQLite مستقلة عن المحرك ---------- */
let memDb = null, memErr = '';
function memOpen() {
  if (memDb) return memDb;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const file = process.env.LEIL_DB || path.join(__dirname, 'leil.db');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('CREATE TABLE IF NOT EXISTS mem (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, role TEXT, chat TEXT, text TEXT)');
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS mem_fts USING fts5(text, content='mem', content_rowid='id')");
    db.exec("CREATE TRIGGER IF NOT EXISTS mem_ai AFTER INSERT ON mem BEGIN INSERT INTO mem_fts(rowid, text) VALUES (new.id, new.text); END");
    db.exec("CREATE TRIGGER IF NOT EXISTS mem_ad AFTER DELETE ON mem BEGIN INSERT INTO mem_fts(mem_fts, rowid, text) VALUES('delete', old.id, old.text); END");
    db.exec('CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, ts INTEGER, text TEXT, src TEXT, active INTEGER DEFAULT 1, uses INTEGER DEFAULT 0, last_used INTEGER DEFAULT 0)');
    /* شكل سجل الذاكرة الرسمي: المصدر والتاريخ والنوع ودرجة الثقة (وثيقة ليل 6.3) */
    try { db.exec("ALTER TABLE mem ADD COLUMN source TEXT DEFAULT ''"); } catch (e) {}
    try { db.exec("ALTER TABLE mem ADD COLUMN kind TEXT DEFAULT 'episodic'"); } catch (e) {}
    try { db.exec('ALTER TABLE mem ADD COLUMN confidence REAL DEFAULT 1'); } catch (e) {}
    db.exec('CREATE TABLE IF NOT EXISTS mem_vec (mem_id INTEGER PRIMARY KEY, dim INTEGER, v BLOB, ts INTEGER)');
    memDb = db;
  } catch (e) { memErr = String((e && e.message) || e); memDb = null; }
  return memDb;
}
function memAdd(text, role, chat, source, kind) {
  const db = memOpen();
  if (!db || !text) return null;
  const t = String(text).slice(0, 2000);
  const st = db.prepare('INSERT INTO mem (ts, role, chat, text, source, kind) VALUES (?,?,?,?,?,?)');
  const r = st.run(Date.now(), String(role || 'user'), String(chat || ''), t, String(source || (chat ? 'محادثة ' + chat : 'التطبيق')), String(kind || 'episodic'));
  const id = Number(r.lastInsertRowid);
  /* التضمين بيتم في الخلفية — لو المحرك مش موجود الذاكرة بتتخزن عادي والبحث النصي بيفضل شغال */
  embedMem(id, t).catch(() => {});
  return { id: id };
}
function memQuery(q, maxChars) {
  const db = memOpen();
  if (!db) return { items: [], chars: 0, err: memErr };
  const cap = Math.max(120, Math.min(2000, Number(maxChars) || 600));
  const terms = String(q || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 6);
  let rows = [];
  if (terms.length) {
    try {
      const expr = terms.map(t => '"' + t.replace(/"/g, '') + '"').join(' OR ');
      rows = db.prepare('SELECT m.text, m.role, m.ts FROM mem_fts f JOIN mem m ON m.id = f.rowid WHERE mem_fts MATCH ? ORDER BY rank LIMIT 8').all(expr);
    } catch (e) { rows = []; }
  }
  if (!rows.length) {
    try { rows = db.prepare('SELECT text, role, ts FROM mem ORDER BY id DESC LIMIT 6').all(); } catch (e) { rows = []; }
  }
  const items = []; let used = 0;
  for (const r of rows) {
    const t = String(r.text || '').trim();
    if (!t) continue;
    if (used + t.length > cap) {
      const room = cap - used;
      if (room > 80) { items.push({ role: r.role, text: t.slice(0, room) }); used += room; }
      break;
    }
    items.push({ role: r.role, text: t }); used += t.length;
  }
  return { items: items, chars: used, cap: cap };
}
/* ---------- محرك التضمين المحلي (Embeddings) — بيتحمّل عند الطلب بس ---------- */
const EMB_PORT = Number(process.env.EMB_PORT || 8092);
let emb = { proc: null, ready: false, starting: false, err: '', model: '', startedAt: 0 };

function embModelPath() {
  if (process.env.LEIL_EMB && fs.existsSync(process.env.LEIL_EMB)) return process.env.LEIL_EMB;
  const dirs = [process.env.LEIL_MODELS, path.join(__dirname, 'models'), path.join(__dirname, '..', 'models'), path.join(process.env.HOME || '.', 'leil-models')].filter(Boolean);
  const names = ['qwen3-emb-q8.gguf', 'Qwen3-Embedding-0.6B-Q8_0.gguf', 'multilingual-e5-small-q8_0.gguf'];
  for (const d of dirs) for (const n of names) { const p = path.join(d, n); try { if (fs.existsSync(p)) return p; } catch (e) {} }
  return '';
}
function embStatus() {
  return { ready: !!emb.ready, starting: !!emb.starting, err: emb.err, model: emb.model ? path.basename(emb.model) : '',
    port: EMB_PORT, vectors: memVecCount(), loadMs: emb.loadMs || 0 };
}
async function embEnsure() {
  if (emb.ready) return true;
  if (emb.starting) { for (let i = 0; i < 120 && emb.starting; i++) await sleep(500); return !!emb.ready; }
  const model = embModelPath();
  const bin = findLlamaServer();
  if (!model) { emb.err = 'موديل التضمين مش موجود (Qwen3-Embedding أو multilingual-e5 في مجلد الموديلات)'; return false; }
  if (!bin) { emb.err = 'llama-server مش موجود'; return false; }
  emb = { proc: null, ready: false, starting: true, err: '', model: model, startedAt: Date.now(), loadMs: 0 };
  const args = ['-m', model, '--embeddings', '--pooling', 'last', '--host', '127.0.0.1', '--port', String(EMB_PORT),
    '-c', '512', '-b', '512', '-ub', '512', '-t', String(Math.max(1, Math.min(2, os.cpus().length))), '--no-ui'];
  let errBuf = '';
  try { emb.proc = spawn(bin, args, { cwd: path.dirname(bin), stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { emb.err = String(e.message || e); emb.starting = false; return false; }
  emb.proc.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-1200); });
  emb.proc.on('exit', () => { if (emb.proc) { emb.proc = null; emb.ready = false; emb.starting = false; } });
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch('http://127.0.0.1:' + EMB_PORT + '/health'); if (r.ok) { emb.ready = true; emb.starting = false; emb.loadMs = Date.now() - emb.startedAt; return true; } } catch (e) {}
    await sleep(500);
  }
  emb.starting = false; emb.err = 'محرك التضمين ماقامش: ' + errBuf.slice(-200);
  try { emb.proc && emb.proc.kill('SIGTERM'); } catch (e) {}
  emb.proc = null;
  return false;
}
async function embedTexts(texts) {
  if (!Array.isArray(texts) || !texts.length) return [];
  if (!(await embEnsure())) return [];
  const r = await fetch('http://127.0.0.1:' + EMB_PORT + '/v1/embeddings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: texts.map(t => String(t).slice(0, 1500)), model: 'emb' })
  });
  if (!r.ok) { emb.err = 'HTTP ' + r.status; return []; }
  const j = await r.json();
  return (j.data || []).map(d => d.embedding);
}
function vecToBuf(a) { const f = Float32Array.from(a); return Buffer.from(f.buffer); }
function bufToVec(b) { return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); }
function cos(a, b) { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? d / Math.sqrt(na * nb) : 0; }
function memVecCount() { try { const db = memOpen(); return db ? Number(db.prepare('SELECT COUNT(*) c FROM mem_vec').get().c) : 0; } catch (e) { return 0; } }
async function embedMem(id, text) {
  const db = memOpen(); if (!db || !text) return false;
  const v = (await embedTexts([text]))[0]; if (!v) return false;
  try { db.prepare('INSERT OR REPLACE INTO mem_vec (mem_id, dim, v, ts) VALUES (?,?,?,?)').run(id, v.length, vecToBuf(v), Date.now()); return true; } catch (e) { return false; }
}
async function embedBackfill(limit) {
  const db = memOpen(); if (!db) return { ok: false, err: memErr };
  let rows = [];
  try { rows = db.prepare('SELECT m.id, m.text FROM mem m LEFT JOIN mem_vec v ON v.mem_id = m.id WHERE v.mem_id IS NULL ORDER BY m.id DESC LIMIT ?').all(Math.max(1, Math.min(500, Number(limit) || 100))); } catch (e) { return { ok: false, err: String(e.message || e) }; }
  if (!rows.length) return { ok: true, added: 0, vectors: memVecCount() };
  const vs = await embedTexts(rows.map(r => r.text));
  let added = 0;
  for (let i = 0; i < rows.length && i < vs.length; i++) {
    try { db.prepare('INSERT OR REPLACE INTO mem_vec (mem_id, dim, v, ts) VALUES (?,?,?,?)').run(rows[i].id, vs[i].length, vecToBuf(vs[i]), Date.now()); added++; } catch (e) {}
  }
  return { ok: true, added: added, vectors: memVecCount() };
}
/* ---------- مُرتّب النتائج (Reranker) — cross-encoder بيتحمّل عند الطلب وبيقفل لوحده بعد خمول ---------- */
const RERANK_PORT = Number(process.env.RERANK_PORT || 8093);
let rr = { proc: null, ready: false, starting: false, err: '', model: '', lastUse: 0, idleTimer: null, loadMs: 0 };
function rerankModelPath() {
  if (process.env.LEIL_RERANK && fs.existsSync(process.env.LEIL_RERANK)) return process.env.LEIL_RERANK;
  const dirs = [process.env.LEIL_MODELS, path.join(__dirname, 'models'), path.join(__dirname, '..', 'models'), path.join(process.env.HOME || '.', 'leil-models')].filter(Boolean);
  const names = ['bge-rerank-q4.gguf', 'bge-reranker-v2-m3-Q4_K_M.gguf', 'bge-reranker-v2-m3-Q8_0.gguf'];
  for (const d of dirs) for (const n of names) { const p = path.join(d, n); try { if (fs.existsSync(p)) return p; } catch (e) {} }
  return '';
}
function rerankStatus() { return { ready: !!rr.ready, model: rr.model ? path.basename(rr.model) : '', port: RERANK_PORT, err: rr.err, loadMs: rr.loadMs || 0 }; }
function rerankStop() {
  if (rr.proc) { try { rr.proc.kill('SIGTERM'); } catch (e) {} }
  rr.proc = null; rr.ready = false; rr.starting = false;
}
function rerankScheduleIdle() {
  try { if (rr.idleTimer) clearTimeout(rr.idleTimer); } catch (e) {}
  rr.idleTimer = setTimeout(() => {
    if (rr.ready && Date.now() - rr.lastUse > 4 * 60000) rerankStop(); else rerankScheduleIdle();
  }, 60000);
  try { if (rr.idleTimer.unref) rr.idleTimer.unref(); } catch (e) {}
}
async function rerankEnsure() {
  if (rr.ready) { rr.lastUse = Date.now(); return true; }
  if (rr.starting) { for (let i = 0; i < 120 && rr.starting; i++) await sleep(500); return !!rr.ready; }
  const model = rerankModelPath(); const bin = findLlamaServer();
  if (!model) { rr.err = 'موديل الترتيب مش موجود'; return false; }
  if (!bin) { rr.err = 'llama-server مش موجود'; return false; }
  rr = { proc: null, ready: false, starting: true, err: '', model: model, lastUse: Date.now(), idleTimer: null, loadMs: 0 };
  const t0 = Date.now();
  const args = ['-m', model, '--reranking', '--host', '127.0.0.1', '--port', String(RERANK_PORT),
    '-c', '512', '-b', '512', '-ub', '512', '-t', String(Math.max(1, Math.min(2, os.cpus().length))), '--no-ui'];
  let errBuf = '';
  try { rr.proc = spawn(bin, args, { cwd: path.dirname(bin), stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { rr.err = String(e.message || e); rr.starting = false; return false; }
  rr.proc.stderr.on('data', d => { errBuf = (errBuf + d.toString()).slice(-1200); });
  rr.proc.on('exit', () => { if (rr.proc) { rr.proc = null; rr.ready = false; rr.starting = false; } });
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch('http://127.0.0.1:' + RERANK_PORT + '/health'); if (r.ok) { rr.ready = true; rr.starting = false; rr.loadMs = Date.now() - t0; rerankScheduleIdle(); return true; } } catch (e) {}
    await sleep(500);
  }
  rr.starting = false; rr.err = 'محرك الترتيب ماقامش: ' + errBuf.slice(-160);
  rerankStop();
  return false;
}
async function rerankScores(query, docs) {
  if (!docs || docs.length < 2) return null;
  if (!(await rerankEnsure())) return null;
  rr.lastUse = Date.now();
  try {
    const r = await fetch('http://127.0.0.1:' + RERANK_PORT + '/v1/rerank', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'rerank', query: String(query || '').slice(0, 500), documents: docs.map(d => String(d).slice(0, 600)), top_n: docs.length })
    });
    if (!r.ok) { rr.err = 'HTTP ' + r.status; return null; }
    const j = await r.json();
    const out = (j.results || []).map(x => ({ index: x.index, score: Number(x.relevance_score) }));
    return out.length === docs.length ? out : null;
  } catch (e) { rr.err = String(e.message || e); return null; }
}

/* بحث هجين: نصي (FTS5) + دلالي (تضمين) ثم دمج وإزالة تكرار — وكل نتيجة بتيجي بمصدرها وتاريخها */
async function memQueryHybrid(q, maxChars) {
  const db = memOpen();
  if (!db) return { items: [], chars: 0, err: memErr };
  const cap = Math.max(120, Math.min(2000, Number(maxChars) || 600));
  const byId = new Map();
  const terms = String(q || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 6);
  if (terms.length) {
    try {
      const expr = terms.map(t => '"' + t.replace(/"/g, '') + '"').join(' OR ');
      const rows = db.prepare('SELECT m.id, m.text, m.role, m.ts, m.source, m.kind FROM mem_fts f JOIN mem m ON m.id = f.rowid WHERE mem_fts MATCH ? ORDER BY rank LIMIT 10').all(expr);
      rows.forEach((r, i) => byId.set(r.id, { id: r.id, text: r.text, role: r.role, ts: r.ts, source: r.source || '', kind: r.kind || 'episodic', score: 0.6 - i * 0.03, how: 'نصي' }));
    } catch (e) {}
  }
  /* الجزء الدلالي: بنشوف هل فيه vectors أصلاً — لو مفيش منحاولش نبنيها في الخلفية */
  let qv = null;
  try { if (memVecCount() > 0) qv = (await embedTexts([String(q || '')]))[0] || null; } catch (e) { qv = null; }
  if (qv) {
    try {
      const rows = db.prepare('SELECT v.mem_id, v.v, m.text, m.role, m.ts, m.source, m.kind FROM mem_vec v JOIN mem m ON m.id = v.mem_id').all();
      const raw = rows.map(r => ({ r: r, s: cos(qv, bufToVec(r.v)) })).sort((a, b) => b.s - a.s).slice(0, 10);
      /* ترتيب نسبي: أقرب ذكرى بتاخد ١ — مفيش حد مطلق عشان الدرجات بتختلف من سؤال لسؤال */
      const hi = raw.length ? raw[0].s : 0, lo = raw.length ? raw[raw.length - 1].s : 0;
      for (const x of raw) {
        const norm = hi > lo ? (x.s - lo) / (hi - lo) : 1;
        const semScore = 0.2 + 0.45 * norm;
        const prev = byId.get(x.r.mem_id);
        const item = { id: x.r.mem_id, text: x.r.text, role: x.r.role, ts: x.r.ts, source: x.r.source || '', kind: x.r.kind || 'episodic', score: Math.round(semScore * 100) / 100, how: prev ? 'نصي+دلالي' : 'دلالي' };
        if (!prev || item.score >= prev.score) byId.set(x.r.mem_id, item);
      }
    } catch (e) {}
  }
  let list = Array.from(byId.values()).sort((a, b) => b.score - a.score);
  /* الترتيب النهائي بمُرتّب حقيقي (cross-encoder) لو متاح — بيصلّح حالات الشبه السطحي */
  let reranked = false;
  if (list.length > 1 && String(q || '').trim().length > 1) {
    const cand = list.slice(0, 10);
    const rs = await rerankScores(String(q || ''), cand.map(x => String(x.text || '')));
    if (rs) {
      const ordered = rs.slice().sort((a, b) => b.score - a.score).map(x => Object.assign({}, cand[x.index], { rr: Math.round(x.score * 100) / 100, how: (cand[x.index].how || '') + '+ترتيب' }));
      list = ordered.concat(list.slice(10));
      reranked = true;
    }
  }
  if (!list.length) {
    try { list = db.prepare('SELECT id, text, role, ts, source, kind FROM mem ORDER BY id DESC LIMIT 6').all().map(r => ({ id: r.id, text: r.text, role: r.role, ts: r.ts, source: r.source || '', kind: r.kind || 'episodic', score: 0, how: 'أحدث' })); } catch (e) { list = []; }
  }
  const items = []; let used = 0;
  for (const r of list) {
    const t = String(r.text || '').trim();
    if (!t) continue;
    const when = r.ts ? new Date(Number(r.ts)).toISOString().slice(0, 10) : '';
    const head = { ts: r.ts, date: when, source: r.source, kind: r.kind, how: r.how, score: r.score, rr: r.rr, id: r.id, role: r.role };
    if (used + t.length > cap) {
      const room = cap - used;
      if (room > 80) { items.push(Object.assign({ text: t.slice(0, room) }, head)); used += room; }
      break;
    }
    items.push(Object.assign({ text: t }, head)); used += t.length;
  }
  return { items: items, chars: used, cap: cap, emb: embStatus(), reranked: reranked, rr: rerankStatus() };
}

function rulesList() {
  const db = memOpen();
  if (!db) return [];
  try {
    return db.prepare('SELECT id, ts, text, src, active, uses, last_used FROM rules ORDER BY uses DESC, ts DESC LIMIT 200').all()
      .map(r => ({ id: r.id, ts: r.ts, right: r.text, source: r.src, active: !!r.active, uses: r.uses, lastUsed: r.last_used }));
  } catch (e) { return []; }
}
function rulesSync(list) {
  const db = memOpen();
  if (!db) return { ok: false, err: memErr };
  try {
    db.exec('BEGIN');
    db.exec('DELETE FROM rules');
    const st = db.prepare('INSERT OR REPLACE INTO rules (id, ts, text, src, active, uses, last_used) VALUES (?,?,?,?,?,?,?)');
    (Array.isArray(list) ? list : []).slice(0, 300).forEach(r => {
      st.run(String(r.id || ('r' + Date.now())), Number(r.ts) || Date.now(), String(r.right || r.text || '').slice(0, 400),
        String(r.source || ''), r.active === false ? 0 : 1, Number(r.uses) || 0, Number(r.lastUsed) || 0);
    });
    db.exec('COMMIT');
    return { ok: true, count: rulesList().length };
  } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) {} return { ok: false, err: String(e.message || e) }; }
}
function memCount() {
  const db = memOpen();
  if (!db) return 0;
  try { return db.prepare('SELECT COUNT(*) AS c FROM mem').get().c; } catch (e) { return 0; }
}

/* ---------- خزنة الأسرار: مفاتيح المزوّدين مشفّرة على القرص (AES-256-GCM) ---------- */
const SECRETS_FILE = process.env.LEIL_SECRETS || path.join(__dirname, 'secrets.enc.json');
const SECRETS_KEY = path.join(__dirname, '.secret-key');
function secMasterKey() {
  try {
    if (!fs.existsSync(SECRETS_KEY)) fs.writeFileSync(SECRETS_KEY, crypto.randomBytes(32), { mode: 0o600 });
    const b = fs.readFileSync(SECRETS_KEY);
    if (b.length === 32) return b;
  } catch (e) {}
  return crypto.createHash('sha256').update(String(TOKEN)).digest();
}
function secLoad() { try { return JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8')); } catch (e) { return {}; } }
function secWrite(o) { try { fs.writeFileSync(SECRETS_FILE, JSON.stringify(o), { mode: 0o600 }); return true; } catch (e) { return false; } }
function secEnc(v) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secMasterKey(), iv);
  const body = Buffer.concat([c.update(String(v), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: body.toString('base64') };
}
function secDec(o) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', secMasterKey(), Buffer.from(o.iv, 'base64'));
    d.setAuthTag(Buffer.from(o.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(o.data, 'base64')), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}
function secGet(id) { const all = secLoad(); return all[id] ? secDec(all[id]) : ''; }
function secSet(id, key) { const all = secLoad(); if (!key) delete all[id]; else all[id] = secEnc(key); return secWrite(all); }

/* ---------- نسخ احتياطي متحقّق واستعادة (وثيقة ليل 6.5 / 14.1) ---------- */
function memDbFile() { return process.env.LEIL_DB || path.join(__dirname, 'leil.db'); }
function memBackupDir() { return path.join(path.dirname(memDbFile()), 'backups'); }
function dbCheck(file) {
  const { DatabaseSync } = require('node:sqlite');
  let c = null;
  try {
    c = new DatabaseSync(file, { readOnly: true });
    const ic = c.prepare('PRAGMA integrity_check').get();
    const mem = c.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name='mem'").get().c ? c.prepare('SELECT COUNT(*) c FROM mem').get().c : 0;
    const vec = c.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE name='mem_vec'").get().c ? c.prepare('SELECT COUNT(*) c FROM mem_vec').get().c : 0;
    return { ok: String(Object.values(ic)[0]) === 'ok', integrity: String(Object.values(ic)[0]), memories: mem, vectors: vec };
  } catch (e) { return { ok: false, err: String(e.message || e) }; }
  finally { try { c && c.close(); } catch (e) {} }
}
function memBackup() {
  const db = memOpen();
  if (!db) return { ok: false, err: memErr || 'الذاكرة مش مفتوحة' };
  const dir = memBackupDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return { ok: false, err: 'مش قادر أعمل مجلد النسخ: ' + String(e.message || e) }; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23) + '-' + crypto.randomBytes(2).toString('hex');
  const dst = path.join(dir, 'leil-' + stamp + '.db');
  try {
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
    fs.copyFileSync(memDbFile(), dst);
    const buf = fs.readFileSync(dst);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const chk = dbCheck(dst);
    if (!chk.ok) return { ok: false, err: 'النسخة طلعت تالفة: ' + (chk.integrity || chk.err) };
    return { ok: true, file: path.basename(dst), bytes: buf.length, sha256: sha, memories: chk.memories, vectors: chk.vectors, at: new Date().toISOString() };
  } catch (e) { return { ok: false, err: String(e.message || e) }; }
}
function memBackupList() {
  const dir = memBackupDir();
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => /^leil-.*\.db$/.test(n)); } catch (e) { return []; }
  return names.map(n => {
    let st = null; try { st = fs.statSync(path.join(dir, n)); } catch (e) {}
    return { file: n, bytes: st ? st.size : 0, at: st ? st.mtime.toISOString() : '' };
  }).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 20);
}
function memRestore(name) {
  const safe = path.basename(String(name || ''));
  if (!/^leil-.*\.db$/.test(safe)) return { ok: false, err: 'اسم ملف غير مسموح' };
  const src = path.join(memBackupDir(), safe);
  if (!fs.existsSync(src)) return { ok: false, err: 'النسخة مش موجودة' };
  const chk = dbCheck(src);
  if (!chk.ok) return { ok: false, err: 'النسخة تالفة — الاستعادة اترفضت (' + (chk.integrity || chk.err) + ')' };
  const before = memCount();
  try {
    /* بناخد صورة من الملف المطلوب الأول (ممكن النسخة الأمان تتكتب بنفس الاسم) */
    const tmp = path.join(memBackupDir(), '.restore-' + crypto.randomBytes(4).toString('hex') + '.db');
    fs.copyFileSync(src, tmp);
    const safety = memBackup();
    try { if (memDb) { memDb.close(); memDb = null; } } catch (e) {}
    try { fs.unlinkSync(memDbFile() + '-wal'); } catch (e) {}
    try { fs.unlinkSync(memDbFile() + '-shm'); } catch (e) {}
    fs.copyFileSync(tmp, memDbFile());
    try { fs.unlinkSync(tmp); } catch (e) {}
    const after = memOpen();
    const now = after ? after.prepare('SELECT COUNT(*) c FROM mem').get().c : 0;
    return { ok: !!after && now === chk.memories, restoredFrom: safe, memories: now, expected: chk.memories, before: before, safety: safety && safety.file || '', err: after ? '' : (memErr || 'مش قادر أفتح الذاكرة بعد الاستعادة') };
  } catch (e) { try { memOpen(); } catch (x) {} return { ok: false, err: String(e.message || e) }; }
}

/* ---------- تنزيل الموديلات: يستكمل لو النت قطع + تحقق SHA-256 ---------- */
const MODELS_DIR = process.env.LEIL_MODELS || path.join(__dirname, 'models');
const DL_HOSTS = new Set(['huggingface.co', 'www.huggingface.co', 'cdn-lfs.huggingface.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co', 'hf.co']);
const STATE_FILE = process.env.LEIL_STATE || path.join(__dirname, 'leil-state.json');
function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function writeState(patch) { const s = Object.assign(readState(), patch || {}); try { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); } catch (e) {} return s; }
function diskFreeGB(dir) {
  try { const d = (dir && fs.existsSync(dir)) ? dir : __dirname; const s = fs.statfsSync(d); return Math.round(s.bavail * s.bsize / 1073741824 * 10) / 10; } catch (e) { return null; }
}
function modelFiles() {
  try {
    const out = [];
    for (const f of fs.readdirSync(MODELS_DIR)) {
      if (!/\.gguf(\.part)?$/i.test(f)) continue;
      let size = 0; try { size = fs.statSync(path.join(MODELS_DIR, f)).size; } catch (e) {}
      out.push({ name: f.replace(/\.part$/i, ''), size: size, part: /\.part$/i.test(f) });
    }
    /* لو فيه ملف مكتمل و.part لنفس الاسم، المكتمل هو اللي يهم */
    const done = new Set(out.filter(x => !x.part).map(x => x.name));
    return out.filter(x => !x.part || !done.has(x.name)).sort((a, b) => b.size - a.size);
  } catch (e) { return []; }
}
function dlBlank() {
  return { active: false, paused: false, cancelled: false, phase: 'idle', url: '', name: '', dest: '', part: '',
    received: 0, total: 0, expect: 0, sha256: '', attempts: 0, err: '', hint: '', speedBps: 0, etaSec: null,
    resumedFrom: 0, verifyPct: 0, startedAt: 0, endedAt: 0, req: null, tick: null, retry: null, stream: null };
}
let dl = dlBlank();
function dlFriendly(code, msg) {
  const s = String(code || '') + ' ' + String(msg || '');
  if (/ENOSPC/i.test(s)) return ['الجهاز مفيش فيه مساحة كفاية', 'فضّي مساحة على الديسك (الموديل محتاج قد حجمه) وجرّب «كمّل التحميل» — اللي نزل محفوظ.'];
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH/i.test(s)) return ['النت واقف أو السيرفر مش متاح', 'اتأكد من النت وجرّب «كمّل التحميل». اللي نزل محفوظ وهيكمل من نفس المكان.'];
  if (/ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|ECONNREFUSED|network|aborted/i.test(s)) return ['النت قطع في نص التحميل', 'اللي نزل محفوظ. دوس «كمّل التحميل» وهيكمل من نفس المكان.'];
  if (/HTTP 403/.test(s)) return ['السيرفر رفض التحميل (403)', 'جرّب «كمّل التحميل» بعد شوية. لو فضل يرفض، اختار موديل تاني.'];
  if (/HTTP 404/.test(s)) return ['الملف مش موجود على السيرفر (404)', 'المشكلة مش عندك — الملف اتشال من المصدر. اختار موديل تاني.'];
  if (/HTTP 5\d\d/.test(s)) return ['السيرفر عنده مشكلة مؤقتة', 'استنى دقيقة وجرّب «كمّل التحميل».'];
  if (/sha256|sha|checksum/i.test(s)) return ['الملف نزل ناقص أو متغيّر', 'مسحت الملف الناقص. جرّب تنزّله تاني — التحقق اتمنع عشان موديل تالف مايتشغّلش.'];
  if (/size/i.test(s)) return ['الملف نزل ناقص', 'هنكمّل من اللي نزل ونعيد التحقق.'];
  return ['التحميل وقف', String(msg || '').slice(0, 160) || 'جرّب «كمّل التحميل».'];
}
function dlStatus() {
  const total = dl.total || dl.expect || 0;
  const pct = total ? Math.min(100, Math.round(dl.received / total * 1000) / 10) : 0;
  return { active: !!dl.active, paused: !!dl.paused, phase: dl.phase, name: dl.name, received: dl.received, total: total,
    expect: dl.expect, percent: pct, speedBps: Math.round(dl.speedBps || 0), etaSec: dl.etaSec, attempts: dl.attempts,
    err: dl.err, hint: dl.hint, resumedFrom: dl.resumedFrom, verifyPct: dl.verifyPct, done: dl.phase === 'done',
    hasPart: !!(dl.part && fs.existsSync(dl.part)), diskFreeGB: diskFreeGB(MODELS_DIR), startedAt: dl.startedAt };
}
function dlClearTimers() {
  if (dl.tick) { clearInterval(dl.tick); dl.tick = null; }
  if (dl.retry) { clearTimeout(dl.retry); dl.retry = null; }
}
function dlStopReq() { try { if (dl.req) dl.req.destroy(); } catch (e) {} dl.req = null; try { if (dl.stream) dl.stream.destroy(); } catch (e) {} dl.stream = null; }
function dlStart(url, name, sha256, bytes) {
  if (dl.active) return Object.assign(dlStatus(), { error: 'فيه تحميل شغال بالفعل' });
  let u; try { u = new URL(String(url || '')); } catch (e) { return { error: 'لينك التحميل مش صحيح' }; }
  if (u.protocol !== 'https:' || !DL_HOSTS.has(u.hostname)) return { error: 'التحميل مسموح من HuggingFace بس' };
  const nm = path.basename(String(name || path.basename(u.pathname)));
  if (!/\.gguf$/i.test(nm)) return { error: 'الملف لازم يكون .gguf' };
  try { if (!fs.existsSync(MODELS_DIR)) fs.mkdirSync(MODELS_DIR, { recursive: true }); } catch (e) { return { error: 'مش قادر أعمل مجلد الموديلات: ' + String(e.message || e) }; }
  const dest = path.join(MODELS_DIR, nm);
  const expect = Number(bytes) || 0;
  const free = diskFreeGB(MODELS_DIR);
  if (free !== null && expect && free < (expect / 1073741824) * 1.05) {
    return { error: 'المساحة مش كفاية: الموديل محتاج ' + Math.round(expect / 1073741824 * 10) / 10 + ' جيجا والفاضي عندك ' + free + ' جيجا' };
  }
  const prev = dl;
  dl = dlBlank();
  dl.url = u.href; dl.name = nm; dl.dest = dest; dl.part = dest + '.part';
  dl.sha256 = String(sha256 || ''); dl.expect = expect;
  dl.phase = 'connecting'; dl.active = true; dl.startedAt = Date.now();
  if (prev && prev.part === dl.part && prev.received) dl.resumedFrom = prev.received;
  writeState({ lastModel: nm });
  dlRun();
  return dlStatus();
}
function dlRequest(url, headers, redirects) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(Object.assign(new Error('لينك غلط'), { code: 'BADURL' })); }
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    const req = mod.get(u, { headers: headers }, res => {
      const st = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(st) && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, u).href;
        return dlRequest(next, headers, redirects - 1).then(resolve, reject);
      }
      resolve({ res: res, status: st });
    });
    req.on('error', e => reject(e));
    req.setTimeout(45000, () => { req.destroy(Object.assign(new Error('السيرفر مردّش'), { code: 'ETIMEDOUT' })); });
    dl.req = req;
  });
}
async function dlRun() {
  if (dl.cancelled || !dl.active) return;
  dlClearTimers();
  let resumeFrom = 0;
  try { resumeFrom = fs.existsSync(dl.part) ? fs.statSync(dl.part).size : 0; } catch (e) { resumeFrom = 0; }
  if (dl.expect && resumeFrom > dl.expect) { try { fs.unlinkSync(dl.part); } catch (e) {} resumeFrom = 0; }
  if (dl.expect && resumeFrom === dl.expect) return dlFinish();
  dl.resumedFrom = resumeFrom;
  dl.received = resumeFrom;
  dl.phase = resumeFrom ? 'resuming' : 'downloading';
  dl.err = ''; dl.hint = '';
  const headers = { 'User-Agent': 'leil-bridge/1', 'Accept': '*/*' };
  if (resumeFrom) headers['Range'] = 'bytes=' + resumeFrom + '-';
  let got;
  try { got = await dlRequest(dl.url, headers, 6); }
  catch (e) { return dlFail(e.code || 'NET', e.message, true); }
  const res = got.res;
  if (got.status === 416) {
    /* السيرفر بيقول مفيش حاجة بعد اللي عندنا: يا إما خلصنا، يا إما الملف عنده أصغر */
    res.resume();
    let sz = 0; try { sz = fs.statSync(dl.part).size; } catch (e) {}
    if (dl.expect && sz >= dl.expect) return dlFinish();
    try { fs.unlinkSync(dl.part); } catch (e) {}
    return dlRun();
  }
  if (got.status !== 200 && got.status !== 206) {
    res.resume();
    return dlFail('HTTP ' + got.status, 'HTTP ' + got.status, got.status >= 500 || got.status === 429);
  }
  const len = parseInt(res.headers['content-length'] || '0', 10);
  const append = got.status === 206 && resumeFrom > 0;
  if (!append && resumeFrom > 0) { resumeFrom = 0; dl.resumedFrom = 0; dl.received = 0; }
  dl.total = (append && len ? resumeFrom + len : (len || dl.expect || 0));
  if (!dl.total && dl.expect) dl.total = dl.expect;
  dl.stream = fs.createWriteStream(dl.part, { flags: append ? 'a' : 'w' });
  let lastB = dl.received, lastT = Date.now();
  dl.tick = setInterval(() => {
    const now = Date.now(), dt = (now - lastT) / 1000;
    if (dt > 0.4) {
      const inst = Math.max(0, (dl.received - lastB) / dt);
      dl.speedBps = dl.speedBps ? Math.round(dl.speedBps * 0.6 + inst * 0.4) : inst;
      const left = (dl.total || 0) - dl.received;
      dl.etaSec = dl.speedBps > 20000 && left > 0 ? Math.round(left / dl.speedBps) : null;
      lastB = dl.received; lastT = now;
    }
  }, 500);
  res.on('data', c => { dl.received += c.length; });
  res.on('error', e => { dlFail(e.code || 'NET', e.message, true); });
  dl.stream.on('error', e => { dlFail(e.code || 'DISK', e.message, /ENOSPC/.test(String(e.code || e.message)) ? false : true); });
  res.pipe(dl.stream);
  dl.stream.on('finish', () => {
    dlClearTimers();
    if (!dl.active || dl.cancelled) return;
    let sz = 0; try { sz = fs.statSync(dl.part).size; } catch (e) {}
    if (dl.expect && sz < dl.expect) return dlFail('size', 'نزل ' + sz + ' من ' + dl.expect, true);
    if (dl.expect && sz > dl.expect) { try { fs.unlinkSync(dl.part); } catch (e) {} return dlFail('size', 'الملف أكبر من المتوقع', true); }
    dlFinish();
  });
}
async function dlFinish() {
  dlClearTimers();
  dl.active = false;
  let sz = 0; try { sz = fs.statSync(dl.part).size; } catch (e) { sz = 0; }
  if (!sz) { dl.phase = 'error'; dl.err = 'الملف فاضي'; dl.hint = 'جرّب تنزّله تاني.'; return; }
  dl.received = sz; dl.total = dl.total || dl.expect || sz;
  if (dl.sha256) {
    dl.phase = 'verifying'; dl.verifyPct = 0;
    try {
      const got = await hashFile(dl.part, p => { dl.verifyPct = Math.round(p * 100); });
      if (String(got).toLowerCase() !== String(dl.sha256).toLowerCase()) {
        try { fs.unlinkSync(dl.part); } catch (e) {}
        dl.phase = 'error'; dl.errCode = 'sha';
        const f = dlFriendly('sha256', ''); dl.err = f[0]; dl.hint = f[1];
        dl.verifyPct = 0; dl.received = 0; dl.resumedFrom = 0;
        return;
      }
    } catch (e) { dl.phase = 'error'; dl.err = 'مش قادر أتحقق من الملف'; dl.hint = String(e.message || e); return; }
  }
  try { fs.renameSync(dl.part, dl.dest); } catch (e) { try { fs.copyFileSync(dl.part, dl.dest); fs.unlinkSync(dl.part); } catch (e2) { dl.phase = 'error'; dl.err = 'مش قادر أحفظ الملف'; dl.hint = String(e2.message || e2); return; } }
  dl.phase = 'done'; dl.endedAt = Date.now(); dl.verifyPct = 100;
  writeState({ lastModel: dl.name, lastDoneAt: Date.now() });
}
function hashFile(file, onPct) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const st = fs.statSync(file);
    let done = 0;
    const rs = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    rs.on('data', c => { h.update(c); done += c.length; if (onPct && st.size) onPct(done / st.size); });
    rs.on('error', reject);
    rs.on('end', () => resolve(h.digest('hex')));
  });
}
function dlFail(code, msg, retriable) {
  dlClearTimers();
  dlStopReq();
  dl.errCode = String(code || '');
  const f = dlFriendly(code, msg);
  dl.err = f[0]; dl.hint = f[1];
  if (dl.cancelled) { dl.active = false; dl.phase = 'idle'; return; }
  if (dl.paused) { dl.active = false; dl.phase = 'paused'; return; }
  if (retriable && dl.attempts < 3) {
    dl.attempts++;
    dl.phase = 'retrying';
    const wait = [1500, 4000, 9000][Math.min(2, dl.attempts - 1)];
    dl.retry = setTimeout(() => { if (dl.active && !dl.cancelled && !dl.paused) dlRun(); }, wait);
    return;
  }
  dl.active = false; dl.phase = 'error';
}
function dlPause() { if (!dl.active) return dlStatus(); dl.paused = true; dlStopReq(); dlClearTimers(); dl.active = false; dl.phase = 'paused'; return dlStatus(); }
function dlResume() {
  if (dl.active) return dlStatus();
  if (!dl.part || !fs.existsSync(dl.part)) { dl.phase = 'error'; dl.err = 'مفيش جزء نازل نكمل منه'; dl.hint = 'ابدأ التحميل من الأول.'; return dlStatus(); }
  dl.cancelled = false; dl.paused = false; dl.active = true; dl.attempts = 0; dl.err = ''; dl.hint = ''; dl.phase = 'resuming';
  dlRun();
  return dlStatus();
}
function dlCancel() {
  dl.cancelled = true; dl.paused = false;
  dlStopReq(); dlClearTimers();
  try { if (dl.part && fs.existsSync(dl.part)) fs.unlinkSync(dl.part); } catch (e) {}
  const nm = dl.name;
  dl.active = false; dl.phase = 'idle'; dl.received = 0; dl.total = 0; dl.resumedFrom = 0; dl.err = ''; dl.hint = '';
  return Object.assign(dlStatus(), { cancelled: true, name: nm });
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://localhost');
  /* وحدة الميديا: بترجّع true لو المسار بتاعها (/api/media*) */
  try { if (media.handle(req, res, u, { tokenOk })) return; } catch (e) { try { console.error('MEDIAFAIL ' + (e && e.message)); } catch (x) {} }
  if (u.pathname.startsWith('/api/llm') && u.pathname !== '/api/llm/chat') {
    const bin = findLlama(), model = findGguf();
    const j = (o, c) => { res.writeHead(c || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
    if (u.searchParams.has('sys')) return j(sysInfo());
    if (u.searchParams.has('mem')) return j({ count: memCount(), err: memErr });
    const srvBin = findLlamaServer();
    if (u.searchParams.has('ping')) return j({ available: !!(srvBin || bin), bin: bin || null, serverBin: srvBin || null, hasModel: !!model, model: model || null, backend: srvBin ? 'native' : 'none', platform: process.platform, sys: sysInfo(),
      server: llmStatus(), memCount: memCount(), rulesCount: rulesList().length,
      models: modelFiles().filter(x => !x.part).map(x => x.name), modelFiles: modelFiles(),
      diskFreeGB: diskFreeGB(MODELS_DIR), download: dlStatus(), state: readState() });
    const mutating = ['start', 'stop', 'dlstart', 'download', 'dlpause', 'dlresume', 'dlcancel', 'cancel', 'default'].some(k => u.searchParams.has(k));
    if (mutating && !tokenOk(req)) return j({ error: 'token' }, 403);
    if (u.searchParams.has('start')) {
      const m = u.searchParams.get('model');
      const pick = pickModel(u.searchParams.get('task') || 'auto', '');
      const g = m ? path.join(MODELS_DIR, path.basename(m)) : (pick.path || findGguf());
      return j(Object.assign({ router: pick }, await startServer(g)));
    }
    if (u.searchParams.has('stop')) { stopServer(); return j({ stopped: true }); }
    if (u.searchParams.has('dlstatus') || u.searchParams.has('status')) return j(dlStatus());
    if (u.searchParams.has('dlstart') || u.searchParams.has('download')) {
      const url = u.searchParams.get('dlstart') || u.searchParams.get('download');
      return j(dlStart(url, u.searchParams.get('name'), u.searchParams.get('sha256'), u.searchParams.get('bytes')));
    }
    if (u.searchParams.has('dlpause')) return j(dlPause());
    if (u.searchParams.has('dlresume')) return j(dlResume());
    if (u.searchParams.has('dlcancel') || u.searchParams.has('cancel')) return j(dlCancel());
    if (u.searchParams.has('models')) return j({ models: modelFiles().filter(x => !x.part).map(x => x.name), files: modelFiles() });
    if (u.searchParams.has('default')) { if (u.searchParams.get('model')) writeState({ defaultModel: path.basename(u.searchParams.get('model')) }); return j(readState()); }
    if (!bin || !model) return j({ error: 'llama.cpp مش متسطّب أو مفيش موديل .gguf في مجلد models', bin, model }, 200);
    try { const r = await llamaRun(bin, model, u.searchParams.get('prompt') || 'Say OK'); return j(r); }
    catch (e) { return j({ error: String(e.message || e) }, 200); }
  }
  if (u.pathname === '/api/llm/chat' && req.method === 'POST') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (!tokenOk(req)) { res.writeHead(403, Object.assign({ 'Content-Type': 'application/json' }, cors)); return res.end(JSON.stringify({ error: 'token' })); }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 4e6) req.destroy(); });
    req.on('end', async () => {
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch (e) {}
      const lastUser = (Array.isArray(body.messages) ? body.messages : []).filter(m => m && m.role === 'user').slice(-1)[0];
      /* حساب بسيط؟ نحسبه إحنا ونجاوب على طول (أدق وأسرع من الموديل) */
      /* المستخدم كتب فصحى؟ نرد فصحى. كتب مصري؟ نرد مصري. */
      if (lastUser && typeof lastUser.content === 'string') {
        const t = lastUser.content;
        const msa = (t.match(/(ليس|ليست|سوف|هل |كيف |لماذا|هذا |هذه |التي|الذي|إن |أن |يمكنك|أريد|أرجو|ما هو|ما هي|ما معنى|ما عكس|اذكر|كم عدد|كم يساوي)/g) || []).length;
        const masri = (t.match(/(إيه|ايه|ازاي|إزاي|عايز|عاوز|مش|ده|دي|كده|يعني|بقى|خلاص|حاجة)/g) || []).length;
        if (msa >= 2 && masri === 0) lastUser.content = t + '\n\n(اكتب ردك بالعربية الفصحى البسيطة.)';
        else if (masri >= 1 && msa === 0) lastUser.content = t + '\n\n(اكتب ردك بالعامية المصرية.)';
      }
      /* طلب ترجمة/رد بالإنجليزي؟ توجيه صريح للموديل */
      const wantEn = !!(lastUser && /(بالإنجليزي|للإنجليزي|إلى الإنجليزي|بالانجليزي|للانجليزي|بالإنكليزي|english)/i.test(lastUser.content));
      if (wantEn) lastUser.content = lastUser.content + '\n\nANSWER IN ENGLISH ONLY.';
      const wantMsa = !!(lastUser && /(اكتب ردك بالعربية الفصحى)/.test(lastUser.content));
      const qm = lastUser ? quickMath(lastUser.content) : null;
      if (qm && lastUser.content.trim().length < 60) {
        const ansTxt = arNum(qm.value);
        audit({ tool: 'quick_math', expr: qm.expr, value: qm.value });
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }, cors));
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: ansTxt } }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      /* نية كود؟ قالب ثابت: بلوك كود بس، والشرح بعده لو اتطلب */
      const ci = lastUser ? codeIntent(lastUser.content) : null;
      if (ci) {
        const fenced = '```' + (ci.lang === 'code' ? '' : ci.lang);
        lastUser.content = lastUser.content + '\n\n(اكتب الحل ككود ' + ci.lang + ' كامل وجاهز للتشغيل جوه بلوك ' + fenced + ' ... ``` وبس، من غير أي شرح ولا مقدمات.' +
          (ci.explain ? ' وبعد البلوك، سطرين شرح مختصرين بالعامية المصرية.' : ' ومفيش أي كلام بعد البلوك.') + ')';
      }
      /* اسم مشكوك فيه جوه «...» + سؤال عن حقيقة؟ نتحقق الأول — لو مش حقيقي نرفض بدل ما نألف */
      let fakeGuard = false;
      try {
        const q0 = lastUser ? String(lastUser.content) : '';
        const nm = (q0.match(/«([^»]{3,40})»/) || [])[1];
        const wordQ = /(كلمة|معنى|عكس|مرادف|جمع|مفرد|تعريف)/.test(q0);
        if (!wordQ && nm && /(مين|إيه|ايه|ما |كام|عاصمة|رئيس|كاتب|مؤسس|مخترع|عملة|عدد سكان)/.test(q0) && !/ترجم|إنجليزي|english/i.test(q0)) {
          fakeGuard = await looksFake(nm);
        }
      } catch (e) {}
      if (fakeGuard) {
        const ansTxt = 'مش عارف.';
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }, cors));
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: ansTxt } }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        audit({ tool: 'fake_guard', refused: true });
        return res.end();
      }
      const cm = (!ci && lastUser) ? cmdIntent(lastUser.content) : null;
      if (cm) {
        lastUser.content = lastUser.content + '\n\n(اكتب الأمر نفسه في أول سطر جوه بلوك ```' + (cm.lang || 'bash') + ' ... ``` وبعده سطر شرح بالعامية المصرية. ماتشرحش من غير ما تكتب الأمر.)';
      }
      const pick = pickModel(body.task || ((ci || cm) ? 'code' : 'auto'), lastUser ? lastUser.content : '');
      const modelPath = body.model ? path.join(MODELS_DIR, path.basename(body.model)) : (pick.path || findGguf());
      const st = await startServer(modelPath);
      if (!st.ready) {
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }, cors));
        res.write('data: ' + JSON.stringify({ error: st.err || 'llama-server مش جاهز' }) + '\n\n');
        return res.end();
      }
      const maxTok = Math.max(32, Math.min(4096, body.max_tokens || 600));
      const msgsFit = fitContext(Array.isArray(body.messages) ? body.messages : [], llm.ctx || Number(process.env.LLM_CTX || 2048), maxTok + 220);
      if (!ci && !cm) msgsFit.push({ role: 'system', content: 'ممنوع تكتب كود أو بلوك ``` في الرد إلا لو المستخدم طلب كود صراحة.' });
      if (wantEn) msgsFit.push({ role: 'system', content: 'الرد بالإنجليزي فقط. Only English letters in the answer.' });
      if (wantMsa) msgsFit.push({ role: 'system', content: 'الرد بالعربية الفصحى البسيطة فقط، بدون أي كلمة عامية.' });
      try { console.log('[chat] msgs=' + msgsFit.length + ' chars=' + msgsFit.reduce((a, m) => a + String(m.content || '').length, 0) + ' max=' + maxTok); } catch (e) {}
      const payload = {
        model: 'local',
        messages: msgsFit,
        max_tokens: maxTok,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
        top_p: typeof body.top_p === 'number' ? body.top_p : 0.8,
        repeat_penalty: typeof body.repeat_penalty === 'number' ? body.repeat_penalty : 1.05,
        stream: true,
        stream_options: { include_usage: true }
      };
      if (body.stop) payload.stop = body.stop;
      /* خيارات القالب (مستوى تفكير Jais وغيره) لازم تعدّي للمحرك زي ما هي */
      /* Jais 3: مستوى التفكير الافتراضي «منخفض» — بيرجّع الجواب النهائي بدل التفكير، وأسرع ~9 مرات */
      payload.chat_template_kwargs = Object.assign({ reasoning_effort: (body.reasoning_effort || 'low') },
        (body.chat_template_kwargs && typeof body.chat_template_kwargs === 'object') ? body.chat_template_kwargs : {});
      if (body.reasoning_effort) payload.reasoning_effort = body.reasoning_effort;
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }, cors));
      /* طلب ترجمة/رد إنجليزي: نتأكد إن الرد فعلاً إنجليزي، وإلا نعيد المحاولة مرة، وإلا نعتذر بصدق */
      if (wantEn) {
        try {
          let txt = await quickAsk(msgsFit, maxTok, 0.1);
          if (!/[A-Za-z]{2}/.test(txt)) {
            txt = await quickAsk(msgsFit.concat([{ role: 'system', content: 'Translate the user message to English. Output the English translation only, no Arabic at all.' }]), maxTok, 0.05);
          }
          if (!/[A-Za-z]{2}/.test(txt)) txt = "Sorry — I couldn't produce a reliable English answer for that.";
          for (const w of txt.split(/(\s+)/)) { if (w) res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: w } }] }) + '\n\n'); }
          res.write('data: [DONE]\n\n');
          audit({ tool: 'translate_en', ok: /[A-Za-z]{2}/.test(txt) });
          return res.end();
        } catch (e) {}
      }
      try {
        const up = await fetch('http://127.0.0.1:' + LLM_PORT + '/v1/chat/completions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        });
        if (!up.ok || !up.body) {
          const t = await up.text().catch(() => '');
          res.write('data: ' + JSON.stringify({ error: 'llama-server HTTP ' + up.status + ' ' + t.slice(0, 200) }) + '\n\n');
          return res.end();
        }
        const reader = up.body.getReader();
        const dec = new TextDecoder();
        while (true) {
          const r2 = await reader.read();
          if (r2.done) break;
          res.write(dec.decode(r2.value, { stream: true }));
        }
        res.end();
      } catch (e) {
        res.write('data: ' + JSON.stringify({ error: String(e.message || e) }) + '\n\n');
        res.end();
      }
    });
    return;
  }
  if (u.pathname === '/api/run' && req.method === 'POST') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      const code = String(b.code || '');
      if (!code.trim()) return jj({ error: 'مفيش كود' }, 400);
      const badRun = policyForbidden(code, '');
      if (badRun) { audit({ tool: 'policy_refuse', level: 4, where: 'run_code', reason: badRun }); return jj({ ok: false, refused: true, level: 4, error: badRun }, 403); }
      if (b.approved !== true) return jj({ ok: false, needsApproval: true, level: 3, name: 'إجراء خارجي حساس', explain: 'الكود ده هيتنفّذ على الجهاز — محتاج موافقة صريحة قبل التشغيل.', lang: b.lang || 'python', bytes: code.length }, 428);
      audit({ tool: 'run_code', lang: b.lang || 'python', bytes: code.length, approved: b.approved !== false });
      if (code.length > 20000) return jj({ error: 'الكود طويل (أكبر من ٢٠ ألف حرف)' }, 400);
      const lang = b.lang === 'python' ? 'python' : 'js';
      const bin = lang === 'python' ? (process.env.PYTHON_BIN || 'python3') : process.execPath;
      const args = lang === 'python' ? ['-c', code] : ['-e', code];
      const t0 = Date.now();
      let out = '', err = '', killed = false;
      /* صندوق رمل: مجلد فاضي خاص بالتشغيل + بيئة مقصوصة + منع شبكة لو النظام بيسمح (unshare -n) */
      const sbRoot = path.join(process.env.LEIL_FS_ROOT || path.join(__dirname, 'workspace'), '.sandbox');
      let sbDir = sbRoot;
      try {
        fs.mkdirSync(sbRoot, { recursive: true });
        sbDir = fs.mkdtempSync(path.join(sbRoot, 'run-'));
      } catch (e) { sbDir = sbRoot; }
      const sandboxEnv = { PATH: process.env.PATH, HOME: sbDir, TMPDIR: sbDir, LANG: 'C.UTF-8', PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1' };
      let useBin = bin, useArgs = args, sandboxMode = 'basic';
      if (lang === 'js') { useArgs = ['--permission', '--allow-fs-read=' + sbDir, '--allow-fs-write=' + sbDir].concat(args); }
      if (process.platform === 'linux') {
        const bw = ['bwrap', '--unshare-net', '--unshare-pid', '--die-with-parent',
          '--ro-bind', '/usr', '/usr', '--ro-bind', '/bin', '/bin', '--ro-bind', '/sbin', '/sbin',
          '--ro-bind', '/lib', '/lib', '--ro-bind', '/lib64', '/lib64', '--ro-bind', '/etc', '/etc',
          '--bind', sbDir, '/work', '--chdir', '/work', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'];
        const t = require('child_process').spawnSync(bw[0], bw.slice(1).concat([bin, '-c', 'print(1)']), { timeout: 5000 });
        if (!t.error && t.status === 0) { useBin = 'bwrap'; useArgs = bw.slice(1).concat([bin]).concat(args); sandboxMode = 'bwrap'; }
      } else if (process.platform === 'darwin') {
        const prof = '(version 1)(allow default)(deny network*)(deny file-write* (subpath "/"))(allow file-write* (subpath "' + sbDir + '"))';
        const t = require('child_process').spawnSync('sandbox-exec', ['-p', prof, bin, '-c', 'print(1)'], { timeout: 5000 });
        if (!t.error && t.status === 0) { useBin = 'sandbox-exec'; useArgs = ['-p', prof, bin].concat(args); sandboxMode = 'sandbox-exec'; }
      }
      let p;
      try { p = spawn(useBin, useArgs, { cwd: sbDir, stdio: ['ignore', 'pipe', 'pipe'], env: sandboxEnv }); }
      catch (e) { return jj({ ok: false, error: 'مش قادر أشغّل ' + bin + ': ' + String(e.message || e) }); }
      const cap = v => v.length > 20000 ? v.slice(0, 20000) + '\n…(اتقطع)' : v;
      p.stdout.on('data', d => { out = cap(out + d.toString()); });
      p.stderr.on('data', d => { err = cap(err + d.toString()); });
      const timer = setTimeout(() => { killed = true; try { p.kill('SIGKILL'); } catch (e) {} }, Number(process.env.RUN_TIMEOUT_MS || 10000));
      p.on('close', code2 => {
        clearTimeout(timer);
        try { fs.rmSync(sbDir, { recursive: true, force: true }); } catch (e) {}
        jj({ ok: code2 === 0, exit: code2, ms: Date.now() - t0, stdout: out, stderr: err, timeout: killed, lang: lang, sandbox: sandboxMode });
      });
      p.on('error', e => { clearTimeout(timer); jj({ ok: false, error: String(e.message || e) }); });
    });
    return;
  }
  if (u.pathname === '/api/audit') {
    const cors = corsFor(req);
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    let lines = [];
    try { lines = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean); } catch (e) {}
    const n = Math.max(1, Math.min(500, Number(u.searchParams.get('tail')) || 50));
    return jj({ count: lines.length, tail: lines.slice(-n).map(l => { try { return JSON.parse(l); } catch (e) { return { raw: l }; } }) });
  }
  if (u.pathname === '/api/secrets') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    if (req.method === 'GET') {
      const all = secLoad();
      const ids = Object.keys(all);
      if (u.searchParams.get('op') === 'get') { const out = {}; for (const id of ids) out[id] = secGet(id); return jj({ ids: ids, keys: out }); }
      return jj({ ids: ids });
    }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      const id = String(b.id || '').slice(0, 40);
      if (!id) return jj({ ok: false, error: 'لازم id' }, 400);
      audit({ tool: 'secret', id: id, op: b.op || 'set' });
      if (b.op === 'del') return jj({ ok: secSet(id, ''), ids: Object.keys(secLoad()) });
      if (b.op === 'set') return jj({ ok: secSet(id, String(b.key != null ? b.key : (b.value != null ? b.value : ''))), ids: Object.keys(secLoad()) });
      return jj({ ok: false, error: 'op غير معروف' }, 400);
    });
    return;
  }
  if (u.pathname === '/api/fs') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    /* كل الملفات جوه مجلد واحد محدد — مفيش وصول لأي مكان تاني على الجهاز */
    const ROOTFS = process.env.LEIL_FS_ROOT || path.join(__dirname, 'workspace');
    const safe = rel => {
      const abs = path.resolve(ROOTFS, String(rel || '.'));
      return abs === ROOTFS || abs.startsWith(ROOTFS + path.sep) ? abs : null;
    };
    if (!fs.existsSync(ROOTFS)) { try { fs.mkdirSync(ROOTFS, { recursive: true }); } catch (e) {} }
    const op = u.searchParams.get('op') || 'list';
    const rel = u.searchParams.get('path') || '.';
    const abs = safe(rel);
    if (!abs) return jj({ error: 'المسار بره المجلد المسموح' }, 400);
    try {
      if (op === 'list') {
        const items = fs.readdirSync(abs, { withFileTypes: true }).slice(0, 300).map(d => {
          let size = 0; try { size = d.isFile() ? fs.statSync(path.join(abs, d.name)).size : 0; } catch (e) {}
          return { name: d.name, dir: d.isDirectory(), size: size };
        });
        return jj({ root: ROOTFS, path: path.relative(ROOTFS, abs) || '.', items: items });
      }
      if (op === 'read') {
        const st = fs.statSync(abs);
        if (st.size > 2e6) return jj({ error: 'الملف كبير (أكبر من ٢ ميجا) — اقرأه من مكان تاني' }, 400);
        return jj({ path: path.relative(ROOTFS, abs), text: fs.readFileSync(abs, 'utf8') });
      }
      if (op === 'search') {
        const q = String(u.searchParams.get('q') || '');
        if (q.length < 2) return jj({ error: 'اكتب كلمة أدور عليها' }, 400);
        const hits = [];
        const walk = (dir, depth) => {
          if (depth > 4 || hits.length > 80) return;
          for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
            const p2 = path.join(dir, d.name);
            if (d.isDirectory()) { if (d.name !== 'node_modules' && d.name[0] !== '.') walk(p2, depth + 1); continue; }
            if (!/\.(txt|md|json|js|py|csv|html|css|log)$/i.test(d.name)) continue;
            try {
              const t = fs.readFileSync(p2, 'utf8');
              const i = t.toLowerCase().indexOf(q.toLowerCase());
              if (i >= 0) hits.push({ file: path.relative(ROOTFS, p2), line: t.slice(0, i).split('\n').length, snippet: t.slice(Math.max(0, i - 60), i + 120).replace(/\s+/g, ' ') });
            } catch (e) {}
            if (hits.length > 80) return;
          }
        };
        walk(abs, 0);
        return jj({ q: q, hits: hits });
      }
      if (op === 'git') {
        const projDir = safe(u.searchParams.get('path') || '.') || ROOTFS;
        const sub = String(u.searchParams.get('sub') || 'status');
        const map = { status: ['status', '--short'], diff: ['diff', '--stat'], 'diff-full': ['diff'], log: ['log', '--oneline', '-5'] };
        const args = map[sub];
        if (!args) return jj({ error: 'sub غير معروف (status|diff|diff-full|log)' }, 400);
        const r = require('child_process').spawnSync('git', args, { cwd: projDir, timeout: 8000, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } });
        const out = String((r.stdout || '') + (r.stderr || ''));
        if (r.error) return jj({ ok: false, error: 'git مش متاح على الجهاز: ' + String(r.error.message || r.error) });
        audit({ tool: 'git', sub: sub, ok: r.status === 0 });
        return jj({ ok: r.status === 0, sub: sub, out: out.slice(0, 6000), code: r.status });
      }
      if (op === 'test') {
        const projDir = safe(u.searchParams.get('path') || '.') || ROOTFS;
        const has = n => fs.existsSync(path.join(projDir, n));
        let cmd = null, args = [];
        if (has('package.json')) {
          let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(projDir, 'package.json'), 'utf8')); } catch (e) {}
          if (pkg.scripts && pkg.scripts.test) { cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'; args = ['test', '--silent']; }
        }
        if (!cmd && (has('tests') || has('test') || has('pytest.ini') || has('pyproject.toml'))) {
          cmd = process.platform === 'win32' ? 'python' : 'python3'; args = ['-m', 'pytest', '-q'];
        }
        if (!cmd) return jj({ ok: false, error: 'مفيش اختبارات معروفة في مجلد العمل (package.json scripts.test أو pytest)' }, 400);
        const r = require('child_process').spawnSync(cmd, args, { cwd: projDir, timeout: 60000, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' } });
        const out = String((r.stdout || '') + (r.stderr || ''));
        audit({ tool: 'run_tests', cmd: cmd + ' ' + args.join(' '), ok: r.status === 0 });
        return jj({ ok: r.status === 0, cmd: cmd + ' ' + args.join(' '), code: r.status, out: out.slice(-6000) });
      }
      if (op === 'write') {
        let raw = '';
        req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
        req.on('end', () => {
          let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
          const target = safe(b.path || '');
          if (!target) return jj({ error: 'المسار بره المجلد المسموح' }, 400);
          try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            const rel = path.relative(ROOTFS, target);
            const nextText = String(b.text || '');
            let prevText = null;
            try { if (fs.existsSync(target)) prevText = fs.readFileSync(target, 'utf8'); } catch (e) {}
            const bad = policyForbidden(nextText, rel);
            if (bad) { audit({ tool: 'policy_refuse', level: 4, path: rel, reason: bad }); return jj({ ok: false, refused: true, level: 4, error: bad }, 403); }
            let snap = null;
            if (prevText != null && prevText !== nextText) { snap = snapTake(rel, prevText, 'write'); if (snap) audit({ tool: 'snapshot', path: rel, id: snap.id }); }
            const d = diffPreview(prevText, nextText);
            fs.writeFileSync(target, nextText, 'utf8');
            audit({ tool: 'write_file', path: rel, bytes: Buffer.byteLength(nextText) });
            return jj({ ok: true, path: rel, bytes: Buffer.byteLength(nextText), snapshot: snap ? snap.id : null, level: 2, undo: !!snap, diff: d });
          } catch (e) { return jj({ ok: false, error: String(e.message || e) }, 400); }
        });
        return;
      }
      if (op === 'snapshots') {
        let rel = '';
        if (u.searchParams.get('path')) { const t = safe(u.searchParams.get('path')); if (!t) return jj({ error: 'المسار بره المجلد المسموح' }, 400); rel = path.relative(ROOTFS, t); }
        const items = snapList(rel);
        return jj({ ok: true, dir: SNAP_DIR, count: items.length, items: items });
      }
      if (op === 'rollback') {
        let raw = '';
        req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
        req.on('end', () => {
          let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
          let id = b.id || null;
          let rel = null;
          if (b.path) { const t = safe(b.path); if (!t) return jj({ ok: false, error: 'المسار بره المجلد المسموح' }, 400); rel = path.relative(ROOTFS, t); }
          if (!id && rel) { const l = snapList(rel); if (!l.length) return jj({ ok: false, error: 'مفيش نسخة محفوظة للملف ده' }, 404); id = l[0].id; }
          if (!id) return jj({ ok: false, error: 'لازم id= أو path=' }, 400);
          const r = snapRead(id);
          if (!r) return jj({ ok: false, error: 'النسخة مش موجودة' }, 404);
          const target = safe(r.item.path);
          if (!target) return jj({ ok: false, error: 'مسار النسخة بره المجلد المسموح' }, 400);
          try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            let cur = null; try { if (fs.existsSync(target)) cur = fs.readFileSync(target, 'utf8'); } catch (e) {}
            const back = (cur != null && cur !== r.text) ? snapTake(r.item.path, cur, 'rollback') : null;
            fs.writeFileSync(target, r.text, 'utf8');
            audit({ tool: 'rollback', path: r.item.path, restored: id, undo: back ? back.id : null });
            return jj({ ok: true, path: r.item.path, restored: id, restored_ts: r.item.ts, undo_snapshot: back ? back.id : null, bytes: Buffer.byteLength(r.text) });
          } catch (e) { return jj({ ok: false, error: String(e.message || e) }, 400); }
        });
        return;
      }
      return jj({ error: 'op غير معروف' }, 400);
    } catch (e) { return jj({ error: String(e.message || e) }, 400); }
  }
  if (u.pathname.indexOf('/api/google') === 0) {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    const creds = googleCreds();
    if (u.pathname === '/api/google/status') {
      const t = googleToken();
      return jj({ ok: true, configured: !!(creds.id && creds.secret), has_token: !!t,
        providers: Object.keys(GOOGLE_SCOPES), scopes: GOOGLE_SCOPES, redirect: GOOGLE_REDIRECT,
        token_expires: t ? new Date(t.expires_at).toISOString() : null, token_scope: t ? t.scope : null,
        needs_from_owner: (creds.id && creds.secret) ? [] : ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] });
    }
    if (u.pathname === '/api/google/auth') {
      const out = googleAuthUrl(u.searchParams.get('provider') || 'gmail');
      return jj(out, out.ok ? 200 : 400);
    }
    if (u.pathname === '/api/google/token') {
      const tok = await googleAccessToken();
      return jj({ ok: !!tok, access_token: tok || null });
    }
    if (u.pathname === '/api/google/callback') {
      const code = u.searchParams.get('code');
      const state = u.searchParams.get('state');
      if (!code) return jj({ ok: false, error: 'مفيش code' }, 400);
      if (state !== googlePkce.state) return jj({ ok: false, error: 'state مش مطابق (حماية CSRF)' }, 400);
      const out = await googleExchange(code);
      return jj(out, out.ok ? 200 : 400);
    }
    return jj({ ok: false, error: 'مسار جوجل غير معروف' }, 404);
  }
  if (u.pathname === '/api/system') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    const isWin = process.platform === 'win32';
    let adbOk = false;
    try { adbOk = require('child_process').spawnSync('adb', ['version'], { timeout: 4000 }).status === 0; } catch (e) { adbOk = false; }
    const caps = {
      platform: process.platform,
      windows_ui: { supported: isWin, how: 'UI Automation رسمي عبر PowerShell (bridge/win/winui.ps1)',
        actions: isWin ? ['windows', 'focus', 'keys', 'click'] : [], note: isWin ? '' : 'محتاج تشغيل ليل على ويندوز' },
      android: { supported: false, how: 'ADB للتطوير بس — مفيش تحكم حر في تطبيقات أندرويد', adb: adbOk,
        note: 'البديل الحقيقي: Intents وإجراءات معلنة، مش تحكم كامل' }
    };
    if (req.method === 'GET') return jj({ ok: true, capabilities: caps });
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      const op = String(b.op || '');
      if (['windows', 'focus', 'keys', 'click'].indexOf(op) < 0) return jj({ ok: false, error: 'op غير معروف (windows|focus|keys|click)' }, 400);
      if (!isWin) return jj({ ok: false, level: 3, error: 'التحكم في واجهة ويندوز مش متاح على ' + process.platform + ' — بيشتغل لما ليل يشتغل على ويندوز.', capabilities: caps.windows_ui }, 501);
      if ((op === 'keys' || op === 'click') && b.approved !== true) return jj({ ok: false, needsApproval: true, level: 3, explain: 'التحكم في نافذة تانية على جهازك — محتاج موافقة صريحة.' }, 428);
      const ps = path.join(__dirname, 'win', 'winui.ps1');
      if (!fs.existsSync(ps)) return jj({ ok: false, error: 'سكريبت التحكم مش موجود' }, 500);
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps, '-Action', op];
      if (b.title) args.push('-Title', String(b.title).slice(0, 120));
      if (b.keys) args.push('-Keys', String(b.keys).slice(0, 200));
      if (b.name) args.push('-Name', String(b.name).slice(0, 120));
      const r = require('child_process').spawnSync('powershell.exe', args, { timeout: 20000, encoding: 'utf8' });
      const out = String((r.stdout || '') + (r.stderr || '')).trim();
      audit({ tool: 'win_ui', op: op, ok: r.status === 0, title: b.title || '' });
      let parsed = null; try { parsed = JSON.parse(out.split('\n').filter(Boolean).pop()); } catch (e) {}
      return jj({ ok: r.status === 0, op: op, result: parsed, raw: parsed ? undefined : out.slice(0, 800) });
    });
    return;
  }
  if (u.pathname === '/api/config') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (!tokenOk(req)) { res.writeHead(403, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); return res.end(JSON.stringify({ error: 'token' })); }
    const eff = {};
    Object.keys(CONFIG.cfg).forEach(k => { if (k !== 'file') eff[k] = CONFIG.cfg[k]; });
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
    return res.end(JSON.stringify({ ok: true, file: CONFIG_FILE, effective: eff, yaml: CONFIG.raw }));
  }
  if (u.pathname === '/api/preview') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    const FSROOT = process.env.LEIL_FS_ROOT || path.join(__dirname, 'workspace');
    if (req.method === 'GET') return jj({ ok: true, previews: Array.from(previews.values()).map(p => ({ id: p.id, url: p.url, port: p.port, dir: path.relative(FSROOT, p.dir), startedAt: p.startedAt })) });
    if (req.method === 'DELETE') { return jj(previewStop(u.searchParams.get('id'))); }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', async () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      if (b.op === 'stop') return jj(previewStop(b.id));
      const rel = String(b.path || '.').replace(/^\/+/, '');
      const dirAbs = path.resolve(FSROOT, rel);
      if (!dirAbs.startsWith(path.resolve(FSROOT))) return jj({ ok: false, error: 'المسار بره مساحة العمل' }, 400);
      if (!fs.existsSync(dirAbs) || !fs.statSync(dirAbs).isDirectory()) return jj({ ok: false, error: 'المجلد مش موجود: ' + rel }, 400);
      const out = await previewStart(dirAbs, FSROOT);
      if (out.ok) audit({ tool: 'preview', dir: out.dir, port: out.port });
      return jj(out, out.ok ? 200 : 400);
    });
    return;
  }
  if (u.pathname === '/api/router') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (!tokenOk(req)) { res.writeHead(403, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); return res.end(JSON.stringify({ error: 'token' })); }
    const task = u.searchParams.get('task') || 'auto';
    const text = u.searchParams.get('text') || '';
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
    return res.end(JSON.stringify(Object.assign({ tasks: ROUTER_TASKS }, pickModel(task, text))));
  }
  if (u.pathname === '/api/eval' || u.pathname === '/api/eval/run') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    if (req.method === 'GET') {
      const set = evalSetRead(), hist = evalHistRead();
      return jj({ ok: true, set: { version: set.version, count: (set.items || []).length, items: (set.items || []).map(i => ({ id: i.id, q: i.q })) },
        baseline: evalBaseRead(), last: hist[hist.length - 1] || null,
        history: hist.map(h => ({ ts: h.ts, model: h.model, score: h.score, passed: h.passed, total: h.total })) });
    }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', async () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      if (u.pathname === '/api/eval/run' && !b.op) b.op = 'run';
      if (b.op === 'compare') {
        const hist = evalHistRead();
        if (hist.length < 2) return jj({ ok: false, error: 'محتاج نتيجتين على الأقل للمقارنة' }, 400);
        const cur = hist[hist.length - 1], prev = hist[hist.length - 2];
        const byId = {};
        (prev.items || []).forEach(i => { byId[i.id] = i.pass; });
        const items = (cur.items || []).map(i => ({ id: i.id, pass: i.pass, was: byId[i.id] === undefined ? null : byId[i.id],
          changed: byId[i.id] === undefined ? null : (byId[i.id] !== i.pass) }));
        const fixed = items.filter(i => i.changed && i.pass).map(i => i.id);
        const broke = items.filter(i => i.changed && !i.pass).map(i => i.id);
        return jj({ ok: true, compare: { cur: { ts: cur.ts, model: cur.model, score: cur.score },
          prev: { ts: prev.ts, model: prev.model, score: prev.score }, delta: cur.score - prev.score, fixed: fixed, broke: broke, items: items } });
      }
      if (b.op === 'rollback') {
        const base = evalBaseRead();
        if (!base || !base.model) return jj({ ok: false, error: 'مفيش أساس معتمد ترجع له' }, 400);
        const before = readState().defaultModel || null;
        writeState({ defaultModel: base.model, lastModel: base.model });
        try { stopServer(); } catch (e) {}
        audit({ tool: 'eval_rollback', from: before, to: base.model, baseline_score: base.score });
        return jj({ ok: true, rolled_back_to: base.model, was: before, baseline: base });
      }
      if (b.op === 'accept') {
        const hist = evalHistRead();
        const last = hist[hist.length - 1];
        if (!last) return jj({ ok: false, error: 'مفيش نتيجة تقييم تتاعتمد' }, 400);
        try { fs.writeFileSync(EVAL_BASE, JSON.stringify({ ts: last.ts, model: last.model, score: last.score, passed: last.passed, total: last.total }, null, 1)); } catch (e) {}
        audit({ tool: 'eval_accept', score: last.score, model: last.model });
        return jj({ ok: true, baseline: evalBaseRead() });
      }
      const out = await evalRun(b.limit);
      return jj(out, out.ok ? 200 : 400);
    });
    return;
  }
  if (u.pathname === '/api/policy') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (!tokenOk(req)) { res.writeHead(403, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); return res.end(JSON.stringify({ error: 'token' })); }
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
    return res.end(JSON.stringify({ ok: true, levels: POLICY_LEVELS }));
  }
  if (u.pathname === '/api/rules') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    if (req.method === 'GET') return jj({ rules: rulesList(), err: memErr });
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 400000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      if (b.op === 'sync') return jj(rulesSync(b.rules));
      return jj({ ok: false, err: 'op غير معروف' }, 400);
    });
    return;
  }
  if (u.pathname === '/api/mem') {
    const cors = Object.assign(corsFor(req), { 'Access-Control-Allow-Headers': 'Content-Type, X-Leil-Token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const jj = (o, c) => { res.writeHead(c || 200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors)); res.end(JSON.stringify(o)); };
    if (!tokenOk(req)) return jj({ error: 'token' }, 403);
    if (req.method === 'GET') {
      if (u.searchParams.has('emb')) return jj({ emb: embStatus(), count: memCount() });
      if (u.searchParams.has('backups')) return jj({ backups: memBackupList(), dir: memBackupDir() });
      const q = u.searchParams.get('q') || '';
      const max = u.searchParams.get('max') || 600;
      return memQueryHybrid(q, max).then(r => { r.count = memCount(); jj(r); }).catch(e => jj({ items: [], chars: 0, err: String(e.message || e) }));
    }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
      if (b.op === 'del') {
        try { const db = memOpen(); db.prepare('DELETE FROM mem WHERE id = ?').run(Number(b.id)); return jj({ ok: true, count: memCount() }); } catch (e) { return jj({ ok: false, err: String(e.message || e) }); }
      }
      if (b.op === 'backup') return jj(memBackup());
      if (b.op === 'restore') return jj(memRestore(b.file));
      if (b.op === 'embed-backfill') return embedBackfill(b.limit).then(jj).catch(e => jj({ ok: false, err: String(e.message || e) }));
      const r = memAdd(b.text, b.role, b.chat, b.source, b.kind);
      return jj({ ok: !!r, id: r && r.id, count: memCount(), err: memErr || '' });
    });
    return;
  }
  if (u.pathname === '/api/proxy') {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405, cors); return res.end('{}'); }
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', async () => {
      try {
        const j = JSON.parse(raw || '{}');
        const target = new URL(String(j.url || ''));
        if (target.protocol !== 'https:' || !PROXY_HOSTS.has(target.hostname)) {
          res.writeHead(403, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
          return res.end(JSON.stringify({ error: 'المزوّد ده مش مسموح في البروكسي' }));
        }
        const method = (j.method || 'POST').toUpperCase();
        const r = await fetch(target, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, j.headers || {}),
          body: method === 'GET' ? undefined : JSON.stringify(j.body || {}) });
        const txt = await r.text();
        res.writeHead(r.status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
        res.end(txt);
      } catch (e) {
        res.writeHead(500, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
        res.end(JSON.stringify({ error: String(e.message || e) }));
      }
    });
    return;
  }
  if (u.pathname.startsWith('/api/browse')) {
    try {
      if (!tokenOk(req)) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ error: 'token' })); }
      const url = u.searchParams.get('url'); const action = u.searchParams.get('action') || 'read'; const arg = u.searchParams.get('arg') || '';
      const out = await browse(url, action, arg, u.searchParams.get('target') === 'first', { src: u.searchParams.get('src') || 'ui', confirmed: u.searchParams.get('confirmed') === '1' });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('no'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const hdr = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' };
    /* التوكن بيوصل للواجهة عن طريق كوكي من نفس الأصل — مفيش endpoint بيقوله لأي حد بره */
    if (path.extname(file) === '.html') hdr['Set-Cookie'] = 'leil_bridge=' + TOKEN + '; Path=/; SameSite=Lax';
    res.writeHead(200, hdr);
    res.end(data);
  });
}
const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    try { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: String((e && e.message) || e) })); } catch (e2) {}
  });
});
function shutdown() {
  stopServer();
  try { server.close(); } catch (e) {}
  setTimeout(() => process.exit(0), 300);
}
['SIGINT', 'SIGTERM', 'SIGHUP'].forEach(sg => { try { process.on(sg, shutdown); } catch (e) {} });
process.on('exit', () => { stopServer(); });
process.on('uncaughtException', e => { console.error('bridge error:', e && e.message); });
process.on('unhandledRejection', e => { console.error('bridge rejection:', (e && e.message) || e); });

server.on('clientError', (err, socket) => { try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (e) {} });
server.listen(PORT, '127.0.0.1', () => {
  console.log('ليل — نسخة الكمبيوتر: http://127.0.0.1:' + PORT);
  console.log('المتصفح: /api/browse?url=https://example.com  (action=read|screenshot|click&arg=نص الزر)');
});
process.on('SIGINT', () => { if (browserProc) browserProc.kill(); process.exit(0); });
