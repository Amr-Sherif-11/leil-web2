'use strict';
/* edge-tts.js — صوت مصري من مايكروسوفت Edge، مجاني وبلا مفتاح، من غير أي مكتبة خارجية.
   بيحتاج نت. لو النت مقطوع، الجسر بيرجع للمحرك المحلي (sherpa-onnx) في index.js.

   الاستخدام كسكربت:
     node edge-tts.js --voice ar-EG-ShakirNeural --text "أهلاً يا هندسة" --out out.mp3
*/
const tls = require('tls');
const crypto = require('crypto');
const fs = require('fs');

const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const HOST = 'api.msedgeservices.com';
const PATH = '/tts/cognitiveservices/websocket/v1';
// إصدار Edge اللي بنتنكر بيه. لو مايكروسوفت رفضت، جرّب تحدّثه.
const CHROMIUM = '130.0.2849.68';
const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM} Safari/537.36 Edg/${CHROMIUM}`;

// أصوات مصرية (موجودة رسميًا في قائمة مايكروسوفت) + بدائل عربية
const VOICES = {
  'ar-EG-ShakirNeural': { label: 'شاكر — مصري (راجل)', lang: 'ar-EG', gender: 'M' },
  'ar-EG-SalmaNeural': { label: 'سلمى — مصرية (ست)', lang: 'ar-EG', gender: 'F' },
  'ar-SA-HamedNeural': { label: 'حامد — سعودي (راجل)', lang: 'ar-SA', gender: 'M' },
  'ar-SA-ZariyahNeural': { label: 'زارية — سعودية (ست)', lang: 'ar-SA', gender: 'F' }
};

/* توقيع مايكروسوفت: SHA256(ticks + TOKEN) بعد تقريب الوقت لأقرب ٥ دقايق */
function secMsGec(nowMs) {
  const win = Math.floor(((nowMs || Date.now()) / 1000 + 11644473600) / 300) * 300 * 1e7;
  return crypto.createHash('sha256').update(String(win) + TOKEN).digest('hex').toUpperCase();
}

function wsFrame(payload, opcode) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.alloc(6); head[1] = 0x80 | len; }
  else if (len < 65536) { head = Buffer.alloc(8); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(14); head[1] = 0x80 | 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  head[0] = 0x80 | (opcode || 1);
  const mask = crypto.randomBytes(4);
  mask.copy(head, head.length - 4);
  const out = Buffer.alloc(head.length + len);
  head.copy(out, 0);
  for (let i = 0; i < len; i++) out[head.length + i] = data[i] ^ mask[i & 3];
  return out;
}

/* فكّ فريم واحد. بيرجّع {opcode, payload, rest} أو null لو محتاج داتا أكتر */
function wsParse(buf) {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0, opcode = buf[0] & 0x0f;
  let len = buf[1] & 0x7f, off = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); off = 10; }
  if (buf.length < off + len) return null;
  return { fin, opcode, payload: buf.subarray(off, off + len), rest: buf.subarray(off + len) };
}

/* synth: بيرجّع {ok, mp3:Buffer} أو {ok:false, status, error} */
function synth(text, voice, opts) {
  opts = opts || {};
  voice = VOICES[voice] ? voice : 'ar-EG-ShakirNeural';
  const timeoutMs = opts.timeoutMs || 45000;
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; try { sock.destroy(); } catch (e) {} resolve(r); } };
    const connId = crypto.randomUUID().replace(/-/g, '');
    const reqId = crypto.randomUUID().replace(/-/g, '');
    const q = `?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${secMsGec(opts.nowMs)}&Sec-MS-GEC-Version=1-${CHROMIUM}&ConnectionId=${connId}`;
    const key = crypto.randomBytes(16).toString('base64');
    const sock = tls.connect({ host: HOST, port: 443, servername: HOST }, () => {
      sock.write(
        `GET ${PATH}${q} HTTP/1.1\r\nHost: ${HOST}\r\n` +
        `Pragma: no-cache\r\nCache-Control: no-cache\r\n` +
        `Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n` +
        `User-Agent: ${UA}\r\nAccept-Encoding: gzip, deflate, br\r\nAccept-Language: en-US,en;q=0.9\r\n` +
        `Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n\r\n`
      );
    });
    const timer = setTimeout(() => done({ ok: false, status: 0, error: 'انتهى الوقت — مفيش رد من سيرفر مايكروسوفت' }), timeoutMs);
    let head = '', upgraded = false, buf = Buffer.alloc(0), chunks = [], bytes = 0;

    sock.on('data', (d) => {
      if (!upgraded) {
        head += d.toString('latin1');
        const i = head.indexOf('\r\n\r\n');
        if (i < 0) return;
        const status = parseInt((head.match(/^HTTP\/1\.[01] (\d{3})/) || [])[1] || '0', 10);
        if (status !== 101) {
          clearTimeout(timer);
          return done({ ok: false, status, error: status === 403
            ? 'مايكروسوفت رفضت الاتصال (403) — أغلب الظن الشبكة أو الـIP متحجوبين'
            : 'فشل الاتصال بسيرفر الصوت (' + status + ')' });
        }
        upgraded = true;
        buf = Buffer.from(head.slice(i + 4), 'latin1');
        // بعد الترقية: نجهز الجلسة ونبعت النص
        const ts = new Date().toISOString();
        sock.write(wsFrame(
          `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          JSON.stringify({ context: { synthesis: { audio: {
            metadataoptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: false },
            outputFormat: opts.format || 'audio-24khz-48kbitrate-mono-mp3'
          } } } })
        ));
        const esc = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${VOICES[voice].lang}'>` +
          `<voice name='${voice}'><prosody rate='${opts.rate || '+0%'}' pitch='${opts.pitch || '+0Hz'}'>${esc}</prosody></voice></speak>`;
        sock.write(wsFrame(
          `X-RequestId:${reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}\r\nPath:ssml\r\n\r\n${ssml}`
        ));
      } else {
        buf = Buffer.concat([buf, d]);
      }
      // فك الفريمات
      for (;;) {
        const f = wsParse(buf);
        if (!f) break;
        buf = f.rest;
        if (f.opcode === 8) { clearTimeout(timer); return finish(); }
        if (f.opcode === 9) { sock.write(wsFrame(f.payload, 10)); continue; }
        if (f.opcode !== 1 && f.opcode !== 2) continue;
        const hl = f.payload.readUInt16BE(0);
        const hdr = f.payload.subarray(2, 2 + hl).toString();
        const body = f.payload.subarray(2 + hl);
        if (hdr.indexOf('Path:audio') >= 0) { chunks.push(body); bytes += body.length; }
        else if (hdr.indexOf('Path:turn.end') >= 0) { clearTimeout(timer); return finish(); }
      }
    });
    function finish() {
      if (!bytes) return done({ ok: false, status: 200, error: 'السيرفر رد من غير صوت' });
      done({ ok: true, mp3: Buffer.concat(chunks), bytes });
    }
    sock.on('error', (e) => { clearTimeout(timer); done({ ok: false, status: 0, error: 'خطأ شبكة: ' + e.message }); });
    sock.on('close', () => { clearTimeout(timer); if (upgraded && bytes) finish(); else if (!settled) done({ ok: false, status: 0, error: 'الاتصال اتقفل قبل الصوت' }); });
  });
}

module.exports = { synth, VOICES, secMsGec };

if (require.main === module) {
  const a = process.argv.slice(2);
  const get = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  const text = get('text'), voice = get('voice', 'ar-EG-ShakirNeural'), out = get('out', 'out.mp3');
  synth(text, voice).then((r) => {
    if (!r.ok) { console.error('FAIL ' + r.error); process.exit(1); }
    fs.writeFileSync(out, r.mp3);
    console.log('OK ' + out + ' ' + r.bytes + ' bytes');
  });
}
