'use strict';
/* setup.js — بينزّل بيناريز الميديا الصح لجهازك ويحطها في مكانها.
   التشغيل:  node bridge/media/setup.js            ← كل حاجة (بيناريز + موديلات أساسية)
             node bridge/media/setup.js --bin       ← البيناريز بس (sherpa + ffmpeg + sd)
             node bridge/media/setup.js --dry       ← يقول هينزّل إيه من غير ما ينزّل

   بيستخدم `tar` بتاع النظام (موجود في ويندوز ١٠+ و١١، ماك، لينكس) لفك أي أرشيف.
*/
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawnSync } = require('child_process');

const ROOT = __dirname;
const WIN = process.platform === 'win32' || process.argv.includes('--win'); // --win للاختبار من غير جهاز ويندوز
const PLAT = WIN ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
const BIN = path.join(ROOT, 'bin', PLAT);
const MODELS = process.env.LEIL_MEDIA_MODELS || path.join(ROOT, 'models');
const TMP = path.join(ROOT, '.dl');
for (const d of [BIN, MODELS, TMP]) fs.mkdirSync(d, { recursive: true });

const SHERPA_URL = WIN
  ? 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-win-x64-shared-MD-Release.tar.bz2'
  : process.platform === 'darwin'
    ? 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-osx-universal2-shared.tar.bz2'
    : 'https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-linux-x64-shared.tar.bz2';
const FFMPEG_URL = WIN
  ? 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
  : process.platform === 'darwin'
    ? 'https://evermeet.cx/ffmpeg/getrelease/zip'
    : 'https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz';
const SD_URL = WIN
  ? 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1307-0a45f1e/sd-master-0a45f1e-bin-win-cpu-x64.zip'
  : null; // لينكس/ماك: اتبع تعليمات المشروع (محتاج بناء أو نسخة تطابق glibc عندك)

const ESPEAK_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/espeak-ng-data.tar.bz2';
const MODELS_LIST = [
  { id: 'tts_kareem', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-ar_JO-kareem-medium-int8.tar.bz2', dir: 'vits-piper-ar_JO-kareem-medium-int8' },
  { id: 'tts_nabra', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/nabra-82m-arabic-int8.tar.bz2', dir: 'nabra-82m-arabic-int8' },
  { id: 'asr_base', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.tar.bz2', dir: 'sherpa-onnx-whisper-base' }
];

function get(url, dest, redirects) {
  redirects = redirects || 0;
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    mod.get(url, { headers: { 'User-Agent': 'leil-media-setup/1' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 8) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), dest, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' — ' + url)); }
      const total = Number(res.headers['content-length'] || 0);
      let got = 0, last = 0;
      const ws = fs.createWriteStream(dest);
      res.on('data', (d) => {
        got += d.length;
        const pct = total ? Math.round(got / total * 100) : 0;
        if (pct >= last + 10) { last = pct; process.stdout.write('  ' + pct + '%\r'); }
      });
      res.pipe(ws);
      ws.on('finish', () => resolve({ bytes: got, total }));
      ws.on('error', reject);
    }).on('error', reject);
  });
}


/* فكّ zip في Node نفسه (من غير أي أداة خارجية) — يشتغل على كل الأنظمة */
function unzip(file, dest) {
  const zlib = require('zlib');
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 70000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ملف zip غير سليم');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  let n = 0;
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const cmtLen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + cmtLen;
    if (/\/$/.test(name)) { fs.mkdirSync(path.join(dest, name), { recursive: true }); continue; }
    const lnameLen = buf.readUInt16LE(lho + 26), lextraLen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lnameLen + lextraLen;
    const data = buf.subarray(start, start + csize);
    const out = method === 0 ? data : zlib.inflateRawSync(data);
    const target = path.join(dest, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, out);
    n++;
  }
  return n;
}

function untar(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (/\.zip$/i.test(archive)) { unzip(archive, dest); return; }
  const r = spawnSync('tar', ['-xf', archive, '-C', dest], { stdio: 'pipe' });
  if (r.status !== 0) {
    const msg = String(r.stderr || '').slice(0, 300);
    throw new Error('فك الضغط فشل (محتاج tar موجود على النظام): ' + msg);
  }
}
/* بعض الأرشيفات جواها مجلد واحد باسم النسخة — بنشيله عشان المسارات تبقى ثابتة */
function flatten(dir) {
  const items = fs.readdirSync(dir, { withFileTypes: true });
  if (items.length !== 1 || !items[0].isDirectory()) return;
  const inner = path.join(dir, items[0].name);
  for (const e of fs.readdirSync(inner)) fs.renameSync(path.join(inner, e), path.join(dir, e));
  try { fs.rmdirSync(inner); } catch (e) {}
}

function walk(dir, out) {
  out = out || [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function copyInto(srcDirs, dest, exts) {
  fs.mkdirSync(dest, { recursive: true });
  let n = 0;
  for (const d of srcDirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of walk(d)) {
      if (!exts.test(f)) continue;
      const t = path.join(dest, path.basename(f));
      if (fs.existsSync(t)) continue;
      fs.copyFileSync(f, t);
      n++;
    }
  }
  return n;
}

async function egyStep() {
  const bat = path.join(__dirname, '..', 'tools', 'egy-tts', 'xtts', 'setup_leil_egy_tts.bat');
  if (process.platform !== 'win32') { console.log('• الصوت المصري (XTTS): ويندوز بس — اتجاهل'); return; }
  if (!fs.existsSync(bat)) { console.log('✗ سكربت الصوت المصري مش موجود: ' + bat); return; }
  console.log('↓ الصوت المصري (XTTS): تحميل ~٤ جيجا، ١٠–٢٠ دقيقة. سيب الشاشة مفتوحة.');
  const r = spawnSync('cmd.exe', ['/c', bat], { cwd: path.dirname(bat), stdio: 'inherit' });
  console.log(r.status === 0 ? '✓ الصوت المصري اتسطّب' : '✗ التسطيب وقف — شوف install-log.txt');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--egy')) { await egyStep(); return; }
  const dry = args.includes('--dry');
  const binOnly = args.includes('--bin');
  const plan = [];
  plan.push(['sherpa-onnx (صوت + تفريغ)', SHERPA_URL, path.join(MODELS, 'sherpa')]);
  plan.push(['بيانات espeak-ng (نطق)', ESPEAK_URL, path.join(MODELS, 'espeak-ng-data')]);
  plan.push(['ffmpeg + ffprobe', FFMPEG_URL, path.join(TMP, 'ff')]);
  if (SD_URL) plan.push(['stable-diffusion.cpp (صور)', SD_URL, path.join(TMP, 'sd')]);
  if (!binOnly) for (const m of MODELS_LIST) plan.push(['موديل ' + m.id, m.url, path.join(MODELS, m.dir)]);

  for (const [label, url, dest] of plan) {
    if (dry) { console.log('• ' + label + '  →  ' + dest + '\n    ' + url); continue; }
    const skip = (label.startsWith('موديل') || label.startsWith('بيانات espeak')) && fs.existsSync(dest) && fs.readdirSync(dest).length > 0;
    if (skip) { console.log('✓ ' + label + ' موجود'); continue; }
    process.stdout.write('↓ ' + label + ' …\n');
    const file = path.join(TMP, path.basename(new URL(url).pathname));
    try {
      const r = await get(url, file);
      if (r.total && r.bytes !== r.total) throw new Error('الملف ناقص: ' + r.bytes + '/' + r.total);
      console.log('  نزل ' + (r.bytes / 1048576).toFixed(1) + ' ميجا (مطابق للحجم المعلن)');
      if (label.startsWith('ffmpeg')) {
        const ex = path.join(TMP, 'ff');
        untar(file, ex);
        const n = copyInto([ex], BIN, WIN ? /ffmpeg\.exe$|ffprobe\.exe$/ : /\/ffmpeg$|\/ffprobe$/);
        console.log('  اتنقل ' + n + ' ملف لـ ' + BIN);
      } else if (label.startsWith('stable')) {
        const ex = path.join(TMP, 'sd');
        untar(file, ex);
        const n = copyInto([ex], path.join(MODELS, 'sd'), WIN ? /sd\.exe$|\.dll$/ : /sd-cli$|\.so/);
        console.log('  اتنقل ' + n + ' ملف');
      } else {
        untar(file, dest);
        flatten(dest);
        console.log('  اتفك في ' + dest);
      }
      try { fs.unlinkSync(file); } catch (e) {}
    } catch (e) { console.log('✗ ' + label + ': ' + e.message); }
  }
  console.log('\nخلص. البيناريز في: ' + BIN + '\nالموديلات في: ' + MODELS);
}

main();
