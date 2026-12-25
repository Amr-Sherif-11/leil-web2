'use strict';
/* bridge/media — وحدة الميديا في ليل: صوت، تفريغ، صور، مونتاج.
   كل حاجة محلية ومجانية، ماعدا صوت Edge (مصري) اللي بيحتاج نت وبيرجع للمحلي لو النت قطع.

   التركيب في bridge/server.js (سطرين بس):
     const media = require('./media');
     // جوه معالج الطلبات، قبل باقي المسارات:
     if (media.handle(req, res, u, { tokenOk })) return;

   كل التفاصيل في API.md جانب الملف ده.
*/
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
/* صوت مصري محلي (F5/Habibi EGY) — ملف مستقل، لو مش موجود بنرجع لـsherpa */

/* لازم نتأكد إن بيئة بايثون موجودة قبل أي نداء — لو مش موجودة، spawn بيرمي 'error'
   غير ملتقط وبيوقّع الجسر كله. بنتحقق الأول وبنرجع لـsherpa بهدوء. */
function egyReady() {
  if (!egyTts) return false;
  const py = process.env.EGY_TTS_PYTHON || path.join(EGY_ROOT, 'venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return has(py);
}

const ROOT = __dirname;
const BIN = path.join(ROOT, 'bin', process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux');
const MODELS = process.env.LEIL_MEDIA_MODELS || path.join(ROOT, 'models');
const OUT = process.env.LEIL_MEDIA_OUT || path.join(ROOT, 'out');
for (const d of [BIN, MODELS, OUT]) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} }

const exe = (n) => path.join(BIN, process.platform === 'win32' ? n + '.exe' : n);
const has = (p) => { try { return fs.existsSync(p); } catch (e) { return false; } };
const libEnv = () => (process.platform === 'linux' ? { LD_LIBRARY_PATH: path.join(sherpaRoot(), 'lib') + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '') } : {});
/* اختيار المحرك المصري تلقائيًا: XTTS لو متسطّب، وإلا F5.
   XTTS بيتسطّب في tools/egy-tts/xtts/ (venv + model) وبيكون فيه egy_tts_server.py. */
const EGY_ROOT = path.join(__dirname, '..', 'tools', 'egy-tts');
const EGY_XTTS = path.join(EGY_ROOT, 'xtts');
const EGY_XTTS_PY = path.join(EGY_XTTS, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const EGY_XTTS_MODEL = path.join(EGY_XTTS, 'model', 'model.pth');
const EGY_XTTS_SERVER = path.join(EGY_XTTS, 'egy_tts_server.py');
const egyUsesXtts = has(EGY_XTTS_PY) && has(EGY_XTTS_MODEL) && has(EGY_XTTS_SERVER);
if (egyUsesXtts) { process.env.EGY_TTS_PYTHON = EGY_XTTS_PY; process.env.EGY_TTS_DIR = EGY_XTTS; }
let egyTts = null;
try { egyTts = require('./tts-xtts.js'); } catch (e) { egyTts = null; }

const threads = () => Math.max(1, Math.min(6, (os.cpus() || [1]).length - 1));

/* ---------- كتالوج الموديلات (كلها مجانية، والترخيص مكتوب) ---------- */
const CATALOG = {
  tts_kareem: {
    kind: 'tts', label: 'كرم — فصحى (سريع، ١٨ ميجا)', license: 'CC (AliMokhammad/piper)',
    archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-ar_JO-kareem-medium-int8.tar.bz2',
    size: 20968771, dir: 'vits-piper-ar_JO-kareem-medium-int8',
    note: 'أسرع صوت محلي؛ نطقه بالفصحى مش مصري'
  },
  tts_nabra: {
    kind: 'tts', label: 'نبرة — فصحى (أجمل، ٨٣ ميجا)', license: 'Apache-2.0 (oddadmix/Nabra-82M)',
    archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/nabra-82m-arabic-int8.tar.bz2',
    size: 82810819, dir: 'nabra-82m-arabic-int8',
    note: 'أنعم من كرم، بس أبطأ ٢×'
  },
  asr_tiny: {
    kind: 'asr', label: 'تفريغ — صغير (١٠٣ ميجا)', license: 'MIT (whisper)',
    archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2',
    size: 116204861, dir: 'sherpa-onnx-whisper-tiny', note: 'أسرع وأقل دقة'
  },
  asr_base: {
    kind: 'asr', label: 'تفريغ — متوسط (١٥٩ ميجا)', license: 'MIT (whisper)',
    archive: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.tar.bz2',
    size: 207557382, dir: 'sherpa-onnx-whisper-base', note: 'الافتراضي'
  },
  sd_turbo: {
    kind: 'image', label: 'صور — SD-Turbo (١.٨ جيجا، خطوة واحدة)', license: 'Stability AI Community (مجاني للاستخدام الشخصي)',
    file: 'https://huggingface.co/samoudi/sd-turbo-gguf/resolve/main/sd_turbo_q4_0.gguf',
    size: 1847909248, name: 'sd_turbo_q4_0.gguf', note: 'بيحتاج ~٢.٥ جيجا رام'
  },
  sherpa: {
    kind: 'engine', label: 'محرك الصوت sherpa-onnx', license: 'Apache-2.0',
    archive: process.platform === 'win32'
      ? 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-win-x64-shared-MD-Release.tar.bz2'
      : 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-linux-x64-shared.tar.bz2',
    size: 20494724, extractTo: 'sherpa', note: 'بيناري واحد للصوت والتفريغ'
  },
  sd_bin: {
    kind: 'engine', label: 'محرك الصور stable-diffusion.cpp', license: 'MIT',
    archive: process.platform === 'win32'
      ? 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1307-0a45f1e/sd-master-0a45f1e-bin-win-cpu-x64.zip'
      : 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1307-0a45f1e/sd-master-0a45f1e-bin-Linux-Ubuntu-24.04-x86_64.zip',
    size: 20744200, extractTo: 'sd', note: 'بيحتاج ffmpeg جانب الملفات'
  }
};

/* ---------- أدوات ---------- */
function run(cmd, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const t0 = Date.now();
    let out = '', err = '';
    let p;
    const env = opts.env ? Object.assign({}, process.env, opts.env) : process.env;
    try { p = spawn(cmd, args, { windowsHide: true, cwd: opts.cwd || OUT, env }); }
    catch (e) { return resolve({ ok: false, code: -1, err: e.message, ms: 0 }); }
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, opts.timeout || 180000);
    p.stdout.on('data', (d) => { out += d; if (out.length > 1 << 20) out = out.slice(-(1 << 19)); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 1 << 20) err = err.slice(-(1 << 19)); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, code: -1, err: e.message, ms: Date.now() - t0 }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, out, err, ms: Date.now() - t0 }); });
  });
}
const ffmpeg = () => process.env.FFMPEG_PATH || exe('ffmpeg');
const ffprobe = () => process.env.FFPROBE_PATH || (process.env.FFMPEG_PATH ? path.join(path.dirname(process.env.FFMPEG_PATH), 'ffprobe') : exe('ffprobe'));

function json(res, code, obj, cors) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length }, cors || {}));
  res.end(body);
}
function readBody(req, limit) {
  return new Promise((resolve) => {
    let n = 0; const parts = [];
    req.on('data', (d) => { n += d.length; if (n > (limit || 30 * 1024 * 1024)) { req.destroy(); resolve(null); return; } parts.push(d); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { resolve(null); } });
  });
}
const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const safeName = (s) => String(s || '').replace(/[^\w.\-]/g, '').slice(0, 60) || 'file';


/* F5 المصري بيشوّه الجمل الأقصر من ~٣ ثواني → بنضم الجمل القصيرة لبعضها قبل التوليد */
function mergeShortSentences(text, minChars) {
  minChars = minChars || 45;
  const parts = String(text).split(/(?<=[.!?؟،؛])\s+/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  let buf = '';
  for (const p of parts) {
    buf = buf ? buf + ' ' + p : p;
    if (buf.length >= minChars) { out.push(buf); buf = ''; }
  }
  if (buf) { if (out.length) out[out.length - 1] += ' ' + buf; else out.push(buf); }
  return out;
}
/* دمج WAV بنفس الصيغة (24kHz mono 16-bit) من غير ffmpeg */
function concatWav(bufs) {
  if (bufs.length === 1) return bufs[0];
  const hdr = bufs[0].subarray(0, 44);
  const body = Buffer.concat(bufs.map((b) => b.subarray(44)));
  const h = Buffer.from(hdr);
  h.writeUInt32LE(36 + body.length, 4);
  h.writeUInt32LE(body.length, 40);
  return Buffer.concat([h, body]);
}

/* ---------- محركات الصوت ---------- */
function sherpaRoot() {
  const p = path.join(MODELS, 'sherpa');
  return p;
}
function ttsModelDir(id) {
  const c = CATALOG[id] || CATALOG.tts_kareem;
  return path.join(MODELS, c.dir);
}
function findTtsFiles(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return null; }
  const onnx = names.find((n) => n.endsWith('.onnx'));
  if (!onnx) return null;
  const tok = names.find((n) => n === 'tokens.txt');
  const voices = names.find((n) => n === 'voices.bin');
  const own = path.join(dir, 'espeak-ng-data');
  const complete = (d) => has(path.join(d, 'phondata')) && has(path.join(d, 'phontab')) && has(path.join(d, 'phonindex'));
  const shared = path.join(MODELS, 'espeak-ng-data');
  const espeak = complete(own) ? own : (complete(shared) ? shared : (has(own) ? own : null));
  return { onnx: path.join(dir, onnx), tokens: tok ? path.join(dir, tok) : null, voices: voices ? path.join(dir, voices) : null, espeak };
}

async function localTts(text, opts) {
  // ١) المصري المحلي (F5) الأول
  if (egyReady() && opts.engine !== 'sherpa') {
    try {
      const chunks = mergeShortSentences(text, 45);
      const bufs = [];
      for (const c of chunks) bufs.push(await egyTts.synthesize(c));
      const wav = concatWav(bufs);
      const f = path.join(OUT, 'tts-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + '.wav');
      fs.writeFileSync(f, wav);
      return { ok: true, file: f, engine: 'egy-f5', chunks: bufs.length };
    } catch (e) {
      if (opts.engine === 'egy') return { ok: false, error: 'صوت F5 المصري فشل: ' + String(e.message || e).slice(0, 200) };
    }
  }
  if (opts.engine === 'egy') return { ok: false, error: 'صوت F5 المصري مش متسطّب (محتاج setup_egy_tts.sh وبايثون ٣.١١+)' };
  const bin = path.join(sherpaRoot(), 'bin', process.platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts');
  if (!has(bin)) return { ok: false, error: 'محرك الصوت المحلي مش متحمّل (حمّل sherpa من صفحة الميديا)' };
  const id = opts.voice && CATALOG[opts.voice] && CATALOG[opts.voice].kind === 'tts' ? opts.voice : 'tts_kareem';
  const f = findTtsFiles(ttsModelDir(id));
  if (!f) return { ok: false, error: 'صوت ' + id + ' مش متحمّل' };
  const outFile = path.join(OUT, 'tts-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + '.wav');
  const args = ['--output-filename=' + outFile, '--num-threads=' + threads()];
  if (f.voices) {
    args.push('--kokoro-model=' + f.onnx, '--kokoro-tokens=' + f.tokens, '--kokoro-voices=' + f.voices);
    if (f.espeak) args.push('--kokoro-data-dir=' + f.espeak);
    if (opts.speed) args.push('--kokoro-length-scale=' + (1 / Number(opts.speed)).toFixed(2));
  } else {
    args.push('--vits-model=' + f.onnx, '--vits-tokens=' + f.tokens);
    if (f.espeak) args.push('--vits-data-dir=' + f.espeak);
    if (opts.speed) args.push('--vits-length-scale=' + (1 / Number(opts.speed)).toFixed(2));
  }
  args.push(String(text));
  const r = await run(bin, args, { timeout: 120000, env: libEnv() });
  if (!r.ok || !has(outFile)) return { ok: false, error: 'فشل التوليد المحلي: ' + (r.err || '').split('\n').slice(-2).join(' ').slice(0, 300) };
  return { ok: true, file: outFile, ms: r.ms, engine: 'local:' + id };
}

async function tts(text, opts) {
  opts = opts || {};
  text = String(text || '').trim();
  if (!text) return { ok: false, error: 'مفيش نص' };
  if (text.length > 1200) text = text.slice(0, 1200);
  // محلي بحت: F5 المصري ← sherpa. مفيش أي خدمة برا (قرار عمرو).
  return localTts(text, opts);
}

/* ---------- تفريغ ---------- */
async function asr(inputPath, opts) {
  opts = opts || {};
  const bin = path.join(sherpaRoot(), 'bin', process.platform === 'win32' ? 'sherpa-onnx-offline.exe' : 'sherpa-onnx-offline');
  if (!has(bin)) return { ok: false, error: 'محرك التفريغ مش متحمّل' };
  const dir = path.join(MODELS, opts.model === 'tiny' ? 'sherpa-onnx-whisper-tiny' : 'sherpa-onnx-whisper-base');
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return { ok: false, error: 'موديل التفريغ مش متحمّل' }; }
  const enc = names.find((n) => /encoder\.int8\.onnx$/.test(n)) || names.find((n) => /encoder\.onnx$/.test(n));
  const dec = names.find((n) => /decoder\.int8\.onnx$/.test(n)) || names.find((n) => /decoder\.onnx$/.test(n));
  const tok = names.find((n) => /tokens\.txt$/.test(n));
  if (!enc || !dec || !tok) return { ok: false, error: 'ملفات الموديل ناقصة' };
  const r = await run(bin, [
    '--whisper-encoder=' + path.join(dir, enc), '--whisper-decoder=' + path.join(dir, dec),
    '--tokens=' + path.join(dir, tok), '--whisper-language=' + (opts.lang || 'ar'),
    '--model-type=whisper', '--num-threads=' + threads(), inputPath
  ], { timeout: 300000, env: libEnv() });
  if (!r.ok) return { ok: false, error: 'فشل التفريغ: ' + (r.err || '').split('\n').slice(-2).join(' ').slice(0, 300) };
  let text = '', lang = '';
  try { const j = JSON.parse(r.out.trim().split('\n').pop()); text = j.text || ''; lang = j.lang || ''; }
  catch (e) { text = r.out.trim(); }
  return { ok: true, text, lang, ms: r.ms };
}

/* ---------- صور ---------- */
async function image(prompt, opts) {
  opts = opts || {};
  const bin = path.join(MODELS, 'sd', process.platform === 'win32' ? 'sd.exe' : 'sd-cli');
  const model = path.join(MODELS, 'sd_turbo_q4_0.gguf');
  if (!has(bin)) return { ok: false, error: 'محرك الصور مش متسطّب. شغّل setup.js (بينزّل البيناري الرسمي، مش محتاج ترجمة على ويندوز).' };
  if (!has(model)) {
    // تحميل تلقائي أول مرة (١.٨ جيجا)
    const dl = dlState.sd_turbo;
    if (!dl || (!dl.running && !dl.done)) download('sd_turbo');
    return { ok: false, downloading: true, error: 'موديل SD-Turbo بيتنزّل أول مرة (١.٨ جيجا) — جرّب تاني بعد ما يخلص' };
  }
  const w = Math.max(256, Math.min(1024, Number(opts.width) || 512));
  const h = Math.max(256, Math.min(1024, Number(opts.height) || 512));
  const outFile = path.join(OUT, 'img-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + '.png');
  const args = ['-m', model, '-p', String(prompt || ''), '-o', outFile,
    '--steps', String(Math.max(1, Math.min(8, Number(opts.steps) || 1))),
    '--cfg-scale', String(opts.cfg != null ? opts.cfg : 1.0),
    '--sampling-method', String(opts.sampler || 'euler_a'),
    '-W', String(w), '-H', String(h), '-t', String(threads())];
  if (opts.negative) args.push('-n', String(opts.negative));
  if (opts.seed != null) args.push('-s', String(opts.seed));
  const r = await run(bin, args, { timeout: 900000, cwd: path.join(MODELS, 'sd') });
  if (!r.ok || !has(outFile)) {
    const tail = ((r.err || '') + (r.out || '')).split('\n').filter((l) => l.trim() && !/^\s*\|/.test(l)).slice(-3).join(' ');
    return { ok: false, error: 'فشل توليد الصورة: ' + tail.slice(0, 300) };
  }
  return { ok: true, file: outFile, ms: r.ms, width: w, height: h, steps: Number(opts.steps) || 1, sampler: opts.sampler || 'euler_a' };
}

/* نص → صور → مونتاج: مسار الإنتاج الكامل. لو محرك الصور مش موجود بنرفض بوضوح (مفيش كروت). */
async function produce(op) {
  op = op || {};
  const text = String(op.text || '').trim();
  if (!text) return { ok: false, error: 'محتاج نص' };
  const bin = path.join(MODELS, 'sd', process.platform === 'win32' ? 'sd.exe' : 'sd-cli');
  if (!has(bin) || !has(path.join(MODELS, 'sd_turbo_q4_0.gguf'))) {
    return { ok: false, error: 'محرك الصور مش جاهز — مش هعمل كروت. نزّل المحرك والموديل من تبويب «تنزيل» الأول.' };
  }
  const size = Number(op.size) || 512;
  // الصوت: XTTS/F5 لو متسطّبين، وإلا sherpa
  let voiceFile = op.audio || null;
  if (!voiceFile) {
    const t = await tts(text, { engine: op.engine });
    if (!t.ok) return { ok: false, error: 'الصوت فشل: ' + t.error };
    voiceFile = t.file;
  }
  const prompts = (op.prompts && op.prompts.length) ? op.prompts : splitIntoShots(text, Number(op.shots) || 4);
  const shots = [];
  for (const pr of prompts) {
    const im = await image(pr, { width: size, height: size, steps: op.steps, cfg: op.cfg, sampler: op.sampler, negative: op.negative });
    if (!im.ok) return { ok: false, error: im.error, partial: shots.length };
    shots.push({ image: im.file, duration: 4 });
  }
  const v = await video({ op: 'slideshow', shots, audio: voiceFile, width: Number(op.width) || 1280, height: Number(op.height) || 720, sfx: true, audioSync: true });
  if (!v.ok) return { ok: false, error: v.error, shots: shots.length };
  return Object.assign({}, v, { shots: shots.length, voice: path.basename(voiceFile), images: shots.map((s) => path.basename(s.image)) });
}

/* تقسيم النص لمشاهد: جمل، ولو قليلة بنقسم بالتساوي */
function splitIntoShots(text, n) {
  const sents = String(text).split(/(?<=[.!?؟])\s+/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  if (sents.length >= n) {
    const per = Math.ceil(sents.length / n);
    for (let i = 0; i < sents.length; i += per) out.push(sents.slice(i, i + per).join(' '));
    return out.slice(0, n);
  }
  const words = String(text).split(/\s+/);
  const per = Math.ceil(words.length / n);
  for (let i = 0; i < n; i++) out.push(words.slice(i * per, (i + 1) * per).join(' '));
  return out.filter(Boolean);
}

/* ---------- مونتاج ---------- */
async function video(op) {
  op = op || {};
  const kind = String(op.op || '');
  const pick = (p) => String(p || '');
  const extOf = (p) => { const m = /\.[A-Za-z0-9]{1,5}$/.exec(String(p || '')); return m ? m[0].toLowerCase() : ''; };
  const outs = () => path.join(OUT, 'vid-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + (op.ext || '.mp4'));
  if (kind === 'cut') {
    if (!op.ext) op.ext = extOf(op.input) || '.mp4';
    const out = outs();
    const r = await run(ffmpeg(), ['-y', '-v', 'error', '-ss', String(op.start || 0), '-i', pick(op.input),
      ...(op.duration ? ['-t', String(op.duration)] : []), '-c', 'copy', out], { timeout: 300000 });
    return r.ok ? { ok: true, file: out, ms: r.ms } : { ok: false, error: r.err.slice(-300) };
  }
  if (kind === 'convert') {
    const a = (op.args || []).join(' ');
    if (!op.ext) op.ext = /libmp3lame|libshine/.test(a) ? '.mp3' : /libopus/.test(a) ? '.ogg' : /libvorbis/.test(a) ? '.ogg' : /aac/.test(a) ? '.m4a' : extOf(op.input) || '.mp4';
    const out = outs();
    const r = await run(ffmpeg(), ['-y', '-v', 'error', '-i', pick(op.input), ...(op.args || []), out], { timeout: 600000 });
    return r.ok ? { ok: true, file: out, ms: r.ms } : { ok: false, error: r.err.slice(-300) };
  }
  if (kind === 'extract-audio') {
    if (!op.ext) op.ext = (op.codec === 'libmp3lame') ? '.mp3' : (op.codec === 'libopus') ? '.ogg' : '.m4a';
    const out = outs();
    const r = await run(ffmpeg(), ['-y', '-v', 'error', '-i', pick(op.input), '-vn', '-c:a', op.codec || 'aac', '-b:a', '128k', out], { timeout: 300000 });
    return r.ok ? { ok: true, file: out, ms: r.ms } : { ok: false, error: r.err.slice(-300) };
  }
  if (kind === 'mux') {
    if (!op.ext) op.ext = extOf(op.video) || '.mp4';
    const out = outs();
    const r = await run(ffmpeg(), ['-y', '-v', 'error', '-i', pick(op.video), '-i', pick(op.audio), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', out], { timeout: 600000 });
    return r.ok ? { ok: true, file: out, ms: r.ms } : { ok: false, error: r.err.slice(-300) };
  }
  if (kind === 'concat') {
    if (!op.ext && op.inputs && op.inputs[0]) op.ext = extOf(op.inputs[0]);
    const list = path.join(OUT, 'list-' + stamp() + '.txt');
    fs.writeFileSync(list, (op.inputs || []).map((p) => "file '" + String(p).replace(/'/g, "'\\''") + "'").join('\n'));
    const out = outs();
    const r = await run(ffmpeg(), ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], { timeout: 600000 });
    return r.ok ? { ok: true, file: out, ms: r.ms } : { ok: false, error: r.err.slice(-300) };
  }
  if (kind === 'slideshow') {
    // صور + صوت → فيديو: كين برنز + انتقالات crossfade حقيقية + مؤثرات من مكتبة CC0
    const toFile = (v, ext) => {
      if (!v) return null;
      const m = /^data:[^;]+;base64,(.*)$/.exec(String(v));
      if (!m) return String(v);
      const p = path.join(OUT, 'in-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + (ext || '.png'));
      fs.writeFileSync(p, Buffer.from(m[1], 'base64'));
      return p;
    };
    const shots = (op.shots || []).map((s) => s && ({ image: toFile(s.image || s.dataUrl, '.png'), duration: s.duration, zoom: s.zoom })).filter((s) => s && s.image);
    if (!shots.length) return { ok: false, error: 'محتاج صورة واحدة على الأقل' };
    let audio = op.audio ? toFile(op.audio, '.wav') : null;
    const W = Number(op.width) || 1280, H = Number(op.height) || 720, FPS = Number(op.fps) || 25;
    const XF = Math.max(0, Math.min(1.5, op.transition === false ? 0 : (Number(op.transition) || 0.45)));

    // مزامنة مع الصوت: نقيس طول التعليق وبنوزّع المدد عليه
    let audioDur = 0;
    if (audio) {
      const pr = await run(ffprobe(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio], { timeout: 30000 });
      audioDur = Number((pr.out || '').trim()) || 0;
    }
    let durs = shots.map((s) => Math.max(0.5, Number(s.duration) || 3));
    if (audioDur > 0 && op.audioSync !== false) {
      const overlap = XF * (shots.length - 1);
      const target = audioDur + 0.2 + overlap;
      const sum = durs.reduce((a, b) => a + b, 0);
      durs = durs.map((d) => Math.max(0.6, d * target / sum));
    }

    const clips = [];
    for (let i = 0; i < shots.length; i++) {
      const c = path.join(OUT, 'clip-' + stamp() + '-' + i + '.mp4');
      const d = durs[i];
      const zoom = shots[i].zoom === false ? '' : `,zoompan=z='min(zoom+0.0005,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`;
      const r = await run(ffmpeg(), ['-y', '-v', 'error', '-loop', '1', '-framerate', String(FPS), '-i', String(shots[i].image), '-t', String(d.toFixed(3)),
        '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}${zoom},format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', c], { timeout: 300000 });
      if (!r.ok) return { ok: false, error: r.err.slice(-300) };
      clips.push(c);
    }

    const out = outs();
    out.endsWith('.mp4') || (op.ext = '.mp4');
    const outFile = path.join(OUT, 'vid-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + '.mp4');
    let video;
    if (clips.length > 1 && XF > 0) {
      // سلسلة xfade بين كل مشهدين
      const args = [];
      for (const c of clips) args.push('-i', c);
      let filt = '';
      let acc = durs[0];
      let last = '[0:v]';
      for (let i = 1; i < clips.length; i++) {
        const off = (acc - XF).toFixed(3);
        const tag = '[x' + i + ']';
        filt += `${last}[${i}:v]xfade=transition=fade:duration=${XF}:offset=${off}${tag};`;
        last = tag;
        acc = acc - XF + durs[i];
      }
      filt = filt.replace(/;$/, '') + ';' + last + 'format=yuv420p[v]';
      const r = await run(ffmpeg(), ['-y', '-v', 'error', ...args, '-filter_complex', filt, '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', outFile], { timeout: 600000 });
      if (!r.ok) return { ok: false, error: r.err.slice(-300) };
      video = outFile;
    } else {
      const list = path.join(OUT, 'clips-' + stamp() + '.txt');
      fs.writeFileSync(list, clips.map((c) => "file '" + path.basename(c) + "'").join('\n'));
      const rc = await run(ffmpeg(), ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile], { cwd: OUT, timeout: 600000 });
      if (!rc.ok) return { ok: false, error: rc.err.slice(-300) };
      video = outFile;
    }

    // الصوت: تعليق + مؤثرات حقيقية من sfx/ عند كل انتقال
    const finalOut = path.join(OUT, 'vid-' + stamp() + '-' + crypto.randomBytes(3).toString('hex') + '.mp4');
    const sfxDir = path.join(__dirname, 'sfx');
    let sfxFiles = [];
    try { sfxFiles = fs.readdirSync(sfxDir).filter((f) => /\.(mp3|wav|ogg)$/i.test(f)).sort(); } catch (e) {}
    const useSfx = op.sfx !== false && sfxFiles.length > 0;
    const inputs = ['-i', video];
    if (audio) inputs.push('-i', audio);
    const sfxTimes = [];
    if (useSfx && clips.length > 1) {
      let t = 0;
      for (let i = 0; i < clips.length - 1; i++) { t += durs[i] - XF; sfxTimes.push(Math.max(0, t - 0.15)); }
    }
    if (useSfx) {
      const pick = sfxFiles[0];
      for (let i = 0; i < sfxTimes.length; i++) inputs.push('-i', path.join(sfxDir, sfxFiles[i % sfxFiles.length]));
    }
    const hasAudioIn = !!audio;
    if (!hasAudioIn && !useSfx) {
      const r = await run(ffmpeg(), ['-y', '-v', 'error', '-i', video, '-c', 'copy', finalOut], { timeout: 600000 });
      return r.ok ? { ok: true, file: finalOut, ms: r.ms, shots: clips.length } : { ok: false, error: r.err.slice(-300) };
    }
    const parts = [];
    const mixIn = [];
    if (hasAudioIn) { parts.push('[1:a]aformat=sample_rates=48000:channel_layouts=stereo[a0]'); mixIn.push('[a0]'); }
    for (let i = 0; i < sfxTimes.length; i++) {
      const idx = (hasAudioIn ? 2 : 1) + i;
      const ms = Math.round(sfxTimes[i] * 1000);
      parts.push(`[${idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.35,adelay=${ms}|${ms}[s${i}]`);
      mixIn.push(`[s${i}]`);
    }
    parts.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:duration=first:normalize=0[aout]`);
    const r = await run(ffmpeg(), ['-y', '-v', 'error', ...inputs, '-filter_complex', parts.join(';'),
      '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', finalOut], { timeout: 600000 });
    if (!r.ok) return { ok: false, error: r.err.slice(-300) };
    return { ok: true, file: finalOut, ms: r.ms, shots: clips.length, transitions: clips.length > 1 ? XF : 0, sfx: sfxTimes.length, audio_synced: audioDur > 0 };
  }
  return { ok: false, error: 'عملية غير معروفة: ' + kind };
}

/* ---------- تحميل الموديلات (يستكمل) ---------- */
const dlState = {};
function download(id) {
  const c = CATALOG[id];
  if (!c) return { ok: false, error: 'مفيش حاجة بالاسم ده' };
  const url = c.archive || c.file;
  const name = c.name || path.basename(new URL(url).pathname);
  const target = path.join(MODELS, name);
  const part = target + '.part';
  if (has(target) && fs.statSync(target).size >= (c.size || 0)) return { ok: true, done: true, file: target };
  if (dlState[id] && dlState[id].running) return { ok: true, already: true };
  const st = { running: true, bytes: has(part) ? fs.statSync(part).size : 0, total: c.size || 0, error: null, done: false };
  dlState[id] = st;
  const go = (u, redirects) => {
    const mod = u.startsWith('https') ? https : http;
    const req = mod.get(u, { headers: Object.assign({ 'User-Agent': 'leil-media/1' }, st.bytes ? { Range: 'bytes=' + st.bytes + '-' } : {}) }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 6) {
        res.resume(); return go(new URL(res.headers.location, u).toString(), redirects + 1);
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) { st.running = false; st.error = 'HTTP ' + res.statusCode; return; }
      if (res.statusCode === 200 && st.bytes) st.bytes = 0;
      const ws = fs.createWriteStream(part, st.bytes ? { flags: 'a' } : {});
      res.on('data', (d) => { st.bytes += d.length; });
      res.pipe(ws);
      ws.on('finish', () => {
        st.running = false;
        try {
          if (c.size && fs.statSync(part).size < c.size) { st.error = 'الملف ناقص'; return; }
          fs.renameSync(part, target);
          st.done = true;
        } catch (e) { st.error = e.message; }
      });
    });
    req.on('error', (e) => { st.running = false; st.error = e.message; });
  };
  go(url, 0);
  return { ok: true, started: true };
}

/* ---------- تسطيب الصوت المصري (خطوة اختيارية واحدة، ~٤ جيجا) ---------- */
const EGY_DIR = path.join(__dirname, '..', 'tools', 'egy-tts');
const EGY_VENV_PY = path.join(EGY_DIR, 'xtts', 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const EGY_MODEL = path.join(EGY_DIR, 'xtts', 'model', 'model.pth');
const egyLog = path.join(EGY_DIR, 'install-log.txt');
let egyProc = null;

function egyStatus() {
  const venv = has(EGY_VENV_PY), model = has(EGY_MODEL);
  return {
    engine: (venv && model && has(EGY_XTTS_SERVER)) ? 'xtts' : (has(path.join(EGY_ROOT, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')) ? 'f5' : 'none'),
    installed: venv && model, venv, model,
    platform_ok: process.platform === 'win32',
    size_gb: 4,
    log: has(egyLog) ? fs.readFileSync(egyLog, 'utf8').slice(-4000) : '',
    running: !!egyProc
  };
}
function egyInstall() {
  if (process.platform !== 'win32') return { ok: false, error: 'تسطيب الصوت المصري مكتوب لويندوز بس' };
  if (egyProc) return { ok: true, already: true };
  const bat = path.join(EGY_DIR, 'xtts', 'setup_leil_egy_tts.bat');
  if (!has(bat)) return { ok: false, error: 'سكربت التسطيب مش موجود' };
  const out = fs.openSync(egyLog, 'a');
  egyProc = spawn('cmd.exe', ['/c', bat], { cwd: path.join(EGY_DIR, 'xtts'), detached: false, stdio: ['ignore', out, out], windowsHide: true });
  egyProc.on('exit', () => { egyProc = null; });
  egyProc.on('error', () => { egyProc = null; });
  return { ok: true, started: true, note: 'التحميل ~٤ جيجا، ١٠–٢٠ دقيقة' };
}

/* ---------- المسارات ---------- */
function status() {
  const s = {
    platform: process.platform, threads: threads(),
    engine: { sherpa: has(path.join(sherpaRoot(), 'bin', process.platform === 'win32' ? 'sherpa-onnx-offline-tts.exe' : 'sherpa-onnx-offline-tts')), ffmpeg: has(ffmpeg()), sd: has(path.join(MODELS, 'sd', process.platform === 'win32' ? 'sd.exe' : 'sd-cli')) },
    models: {}, egy: egyStatus()
  };
  for (const [id, c] of Object.entries(CATALOG)) {
    let ready = false;
    if (c.dir) ready = has(path.join(MODELS, c.dir));
    else if (c.name) ready = has(path.join(MODELS, c.name));
    else ready = has(path.join(MODELS, c.extractTo || id));
    s.models[id] = { label: c.label, kind: c.kind, size: c.size, license: c.license, ready, note: c.note || '', dl: dlState[id] ? { pct: dlState[id].total ? Math.round(dlState[id].bytes / dlState[id].total * 100) : 0, running: dlState[id].running, error: dlState[id].error } : null };
  }
  return s;
}

function serveFile(req, res, name, cors) {
  const p = path.join(OUT, safeName(name));
  if (!has(p)) return json(res, 404, { ok: false, error: 'مفيش ملف بالاسم ده' }, cors);
  const st = fs.statSync(p);
  const mime = /\.mp3$/.test(p) ? 'audio/mpeg' : /\.wav$/.test(p) ? 'audio/wav' : /\.png$/.test(p) ? 'image/png' : /\.jpg$/.test(p) ? 'image/jpeg' : /\.(mp4|webm)$/.test(p) ? 'video/mp4' : /\.ogg$/.test(p) ? 'audio/ogg' : 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
    const start = Number(m[1] || 0), end = m[2] ? Number(m[2]) : st.size - 1;
    res.writeHead(206, Object.assign({ 'Content-Type': mime, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 }, cors || {}));
    return fs.createReadStream(p, { start, end }).pipe(res);
  }
  res.writeHead(200, Object.assign({ 'Content-Type': mime, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' }, cors || {}));
  fs.createReadStream(p).pipe(res);
}

function handle(req, res, u, ctx) {
  const p = u.pathname;
  if (!p.startsWith('/api/media')) return false;
  const cors = { 'Access-Control-Allow-Origin': req.headers.origin || '*' };
  if (!ctx || !ctx.tokenOk || !ctx.tokenOk(req)) { json(res, 401, { ok: false, error: 'توكن غلط' }, cors); return true; }
  const q = u.searchParams;

  if (p === '/api/media/status') { json(res, 200, status(), cors); return true; }
  if (p === '/api/media/file') { serveFile(req, res, q.get('name'), cors); return true; }
  if (p === '/api/media/selftest') {
    const st = status();
    const need = [];
    if (!st.engine.sherpa) need.push('محرك الصوت (sherpa)');
    if (!st.engine.ffmpeg) need.push('ffmpeg');
    if (!st.engine.sd) need.push('محرك الصور (sd)');
    if (!st.models.sd_turbo || !st.models.sd_turbo.ready) need.push('موديل SD-Turbo');
    json(res, 200, { ok: need.length === 0, missing: need, threads: st.threads, egy: st.egy.engine }, cors);
    return true;
  }
  if (p === '/api/media/egy' && req.method === 'GET') { json(res, 200, egyStatus(), cors); return true; }
  if (p === '/api/media/egy' && req.method === 'POST') { json(res, 200, egyInstall(), cors); return true; }
  if (p === '/api/media/dl' && req.method === 'POST') {
    readBody(req, 1 << 20).then((b) => json(res, 200, b && b.id ? download(b.id) : { ok: false, error: 'حدد id' }, cors));
    return true;
  }
  if (p === '/api/media/tts' && req.method === 'POST') {
    readBody(req, 1 << 20).then(async (b) => {
      const r = await tts(b && b.text, b || {});
      json(res, r.ok ? 200 : 500, r.ok ? Object.assign({}, r, { url: '/api/media/file?name=' + encodeURIComponent(path.basename(r.file)) }) : r, cors);
    });
    return true;
  }
  if (p === '/api/media/asr' && req.method === 'POST') {
    readBody(req, 40 * 1024 * 1024).then(async (b) => {
      let input = b && b.path;
      if (!input && b && b.dataUrl) {
        const m = /^data:[^;]+;base64,(.*)$/.exec(b.dataUrl);
        if (m) { input = path.join(OUT, 'in-' + stamp() + '.wav'); fs.writeFileSync(input, Buffer.from(m[1], 'base64')); }
      }
      if (!input) return json(res, 400, { ok: false, error: 'محتاج ملف صوت (path أو dataUrl)' }, cors);
      json(res, 200, await asr(input, b), cors);
    });
    return true;
  }
  if (p === '/api/media/produce' && req.method === 'POST') {
    readBody(req, 1 << 20).then(async (b) => {
      const r = await produce(b || {});
      json(res, r.ok ? 200 : 500, r.ok ? Object.assign({}, r, { url: '/api/media/file?name=' + encodeURIComponent(path.basename(r.file)) }) : r, cors);
    });
    return true;
  }
  if (p === '/api/media/image' && req.method === 'POST') {
    readBody(req, 1 << 20).then(async (b) => {
      const r = await image(b && b.prompt, b || {});
      json(res, r.ok ? 200 : 500, r.ok ? Object.assign({}, r, { url: '/api/media/file?name=' + encodeURIComponent(path.basename(r.file)) }) : r, cors);
    });
    return true;
  }
  if (p === '/api/media/video' && req.method === 'POST') {
    readBody(req, 1 << 20).then(async (b) => {
      const r = await video(b || {});
      json(res, r.ok ? 200 : 500, r.ok ? Object.assign({}, r, { url: '/api/media/file?name=' + encodeURIComponent(path.basename(r.file)) }) : r, cors);
    });
    return true;
  }
  json(res, 404, { ok: false, error: 'مسار ميديا غير معروف' }, cors);
  return true;
}

module.exports = { handle, status, tts, asr, image, video, produce, download, CATALOG };
