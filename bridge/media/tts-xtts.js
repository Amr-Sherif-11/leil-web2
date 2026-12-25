/**
 * ليل — local Egyptian Arabic TTS bridge.
 *
 * Node side of the Python service in egy_tts_server.py (F5-TTS / Habibi-TTS EGY,
 * ONNX int8, CPU only, fully offline). Same shape as the sherpa-onnx path: give it
 * text, get back a WAV buffer you can write to disk or pipe to the UI.
 *
 * Usage from bridge/media/index.js (the hook the media agent leaves):
 *
 *   let localTts = null;
 *   try { localTts = require('./tts-xtts.js'); } catch { localTts = null; }
 *   ...
 *   const wav = await localTts.synthesize(text);          // Buffer (audio/wav)
 *
 * Env:
 *   EGY_TTS_PYTHON   python executable of the venv (default: ../tools/egy-tts/venv/bin/python)
 *   EGY_TTS_DIR      folder holding egy_tts_server.py + voice/ (default: ../tools/egy-tts)
 *   EGY_TTS_PORT     default 8777
 */
'use strict';

const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = Number(process.env.EGY_TTS_PORT || 8777);
const DIR = process.env.EGY_TTS_DIR || path.join(__dirname, '..', 'tools', 'egy-tts');
const PYTHON =
  process.env.EGY_TTS_PYTHON ||
  path.join(DIR, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

let child = null;
let starting = null;

function request(method, route, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: route,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
          : {},
        timeout: 120000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode !== 200) {
            let msg = buf.toString('utf8');
            try { msg = JSON.parse(msg).error || msg; } catch { /* keep text */ }
            reject(new Error('egy-tts: ' + msg));
          } else {
            resolve(buf);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('egy-tts: timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

async function healthy() {
  try {
    await request('GET', '/health');
    return true;
  } catch {
    return false;
  }
}

/** Starts the Python service once and waits for /health. */
function ensureServer() {
  if (starting) return starting;
  starting = (async () => {
    if (await healthy()) return true;
    child = spawn(PYTHON, [path.join(DIR, 'egy_tts_server.py')], {
      cwd: DIR,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, EGY_TTS_PORT: String(PORT) },
    });
    child.on('exit', () => { child = null; starting = null; });
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (await healthy()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('egy-tts: service did not come up (check ' + PYTHON + ')');
  })();
  return starting;
}

/** text -> Buffer holding a 24 kHz mono WAV. */
async function synthesize(text) {
  await ensureServer();
  return request('POST', '/tts', { text: String(text || '') });
}

function stop() {
  if (child) { child.kill(); child = null; starting = null; }
}

module.exports = { synthesize, ensureServer, stop };
