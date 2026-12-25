#!/usr/bin/env python3
"""ليل — خدمة الصوت المصري المحلي (XTTS المصري المتدرب + فلتر التحسين).

نفس واجهة خدمة F5 بالظبط، فـ`bridge/media/tts-xtts.js` بيشتغل معاها من غير أي تعديل:

    GET  /health                 -> {"ok": true, "engine": "xtts-egyptian", "sr": 24000}
    POST /tts   {"text": "..."}  -> audio/wav

**الفلتر بيتطبق على كل نص خارج** (highpass ٨٠ + de-esser + compressor ٢:١ + ضبط مستوى
+ high-shelf ‎-3dB) — مش على الاختبار بس.

مفيش نت هنا: الموديل والمرجع ملفات محلية. التشغيل:
    venv\\Scripts\\python.exe egy_tts_server.py
"""
import io
import json
import os
import re
import sys
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "model")
PORT = int(os.environ.get("EGY_TTS_PORT", "8777"))
SR = 24000
PRONOUNCE_FILE = os.path.join(HERE, "pronounce.json")

_engine = None
_engine_lock = threading.Lock()
_synth_lock = threading.Lock()

sys.path.insert(0, HERE)
from egy_tts_filter import enhance as enhance_audio  # noqa: E402


def reference_path():
    user = os.path.join(HERE, "my-voice.wav")
    if os.path.isfile(user):
        return user
    return os.path.join(MODEL, "reference.wav")


def load_engine():
    global _engine
    with _engine_lock:
        if _engine is None:
            import torch
            from TTS.tts.configs.xtts_config import XttsConfig
            from TTS.tts.models.xtts import Xtts

            cfg = XttsConfig()
            cfg.load_json(os.path.join(MODEL, "config.json"))
            model = Xtts.init_from_config(cfg)
            model.load_checkpoint(cfg, checkpoint_dir=MODEL, eval=True)
            if torch.cuda.is_available():
                model.cuda()
            else:
                model.cpu()
                torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
            _engine = (model, cfg)
    return _engine


def apply_pronunciation(text):
    """استبدال الكلمات اللي الموديل بينطقها غلط بمرادف بنفس المعنى."""
    try:
        with open(PRONOUNCE_FILE, encoding="utf-8") as fh:
            rules = json.load(fh).get("replace", {})
    except FileNotFoundError:
        return text
    for bad, good in rules.items():
        if bad:
            text = re.sub(re.escape(bad), good, text)
    return text


def synthesize_wav_bytes(text):
    text = apply_pronunciation((text or "").strip())
    if not text:
        raise ValueError("empty text")
    model, cfg = load_engine()
    with _synth_lock:
        out = model.synthesize(text, cfg, speaker_wav=reference_path(),
                               language="ar", temperature=0.7,
                               enable_text_splitting=True)
        raw = np.asarray(out["wav"], dtype=np.float32).reshape(-1)
        clean = enhance_audio(raw, SR)          # الفلتر على كل صوت خارج
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(clean, -1, 1) * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("%s\n" % (fmt % args))

    def _send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/health"):
            body = json.dumps({"ok": True, "engine": "xtts-egyptian", "sr": SR,
                               "reference": os.path.basename(reference_path())}).encode()
            self._send(200, body, "application/json")
        else:
            self._send(404, b"not found", "text/plain")

    def do_POST(self):
        if not self.path.startswith("/tts"):
            self._send(404, b"not found", "text/plain")
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            payload = json.loads(self.rfile.read(length) or b"{}")
            self._send(200, synthesize_wav_bytes(payload.get("text", "")), "audio/wav")
        except Exception as exc:  # noqa: BLE001
            self._send(500, json.dumps({"error": str(exc)}).encode(), "application/json")


def main():
    if not os.path.isfile(os.path.join(MODEL, "model.pth")):
        print("الموديل مش موجود في " + MODEL + " — شغّل setup_leil_egy_tts.bat الأول")
        sys.exit(1)
    if os.environ.get("EGY_TTS_WARMUP", "1") == "1":
        print("بنجهّز الموديل ...", flush=True)
        load_engine()
        print("جاهز.", flush=True)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print("egy-tts (xtts) listening on 127.0.0.1:%d" % PORT, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
