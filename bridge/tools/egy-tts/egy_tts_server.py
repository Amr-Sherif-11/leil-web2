#!/usr/bin/env python3
"""ليل — خدمة صوت مصري محلي بالكامل (F5-TTS / Habibi-TTS EGY، ONNX int8).

بيشتغل على المعالج من غير GPU ومن غير إنترنت. الواجهة بسيطة:
  GET  /health          -> {"ok": true, "voice": "habibi-ar-egy-int8", "sr": 24000}
  POST /tts  {"text": "..."}  -> audio/wav (بايتس)

التحميل مرة واحدة عند أول طلب، وبعد كده كل طلب بيكلف ~1 ثانية لكل خطوة × 31 خطوة
على نواة واحدة. على لابتوب 4-8 أنوية أسرع بكتير.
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

from phoonnx.config import SpeakerReference, SynthesisConfig
from postprocess import soften
from phoonnx.voice import TTSVoice

BASE = os.path.dirname(os.path.abspath(__file__))
VOICE_DIR = os.environ.get("EGY_TTS_MODEL_DIR", os.path.join(BASE, "voice"))
REF_WAV = os.environ.get("EGY_TTS_REF", os.path.join(BASE, "voice", "ref_egy_male.wav"))
REF_TEXT_FILE = os.path.join(os.path.dirname(REF_WAV), "ref_egy_male.txt")
PRONOUNCE_FILE = os.path.join(BASE, "pronounce.json")
NFE = int(os.environ.get("EGY_TTS_NFE", "32"))
PORT = int(os.environ.get("EGY_TTS_PORT", "8777"))
THREADS = os.environ.get("EGY_TTS_THREADS") or None

_voice = None
_voice_lock = threading.Lock()
_synth_lock = threading.Lock()


def _engine_params():
    return {
        "preprocess_path": os.path.join(VOICE_DIR, "F5_Preprocess_int8.onnx"),
        "decode_path": os.path.join(VOICE_DIR, "F5_Decode_int8.onnx"),
        "nfe": NFE,
        "cfg_strength": 2.0,
        "sway_coefficient": -1.0,
        "target_rms": 0.15,
        "sample_rate": 24000,
        "speed": float(os.environ.get("EGY_TTS_SPEED", "0.95")),
    }


def load_voice():
    global _voice
    with _voice_lock:
        if _voice is None:
            _voice = TTSVoice.load(
                os.path.join(VOICE_DIR, "model_int8.onnx"),
                config_path=os.path.join(VOICE_DIR, "config.json"),
                engine_params=_engine_params(),
                threads=int(THREADS) if THREADS else None,
            )
    return _voice


def ref_text():
    with open(REF_TEXT_FILE, encoding="utf-8") as fh:
        return fh.read().strip()


def apply_pronunciation(text):
    """يستبدل الكلمات اللي الموديل بينطقها غلط بمرادف بنفس المعنى.

    pronounce.json شكله: {"replace": {"الكلمة": "البديل"}}. التعديل يدوي وبعيد
    عن أي كلمة مش متأكد منها.
    """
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
    voice = load_voice()
    cfg = SynthesisConfig(reference=SpeakerReference(audio=REF_WAV, text=ref_text(), lang="ar"))
    raw = io.BytesIO()
    with _synth_lock:  # ONNX session واحدة، طلب واحد في المرة
        with wave.open(raw, "wb") as wav_file:
            voice.synthesize_wav(text, wav_file, syn_config=cfg)
    # تنعيم: خفض ما فوق 4 كيلو 3 ديسيبل + ضبط المستوى
    raw.seek(0)
    with wave.open(raw, "rb") as r:
        sr, n = r.getframerate(), r.getnframes()
        x = np.frombuffer(r.readframes(n), dtype=np.int16).astype(np.float32) / 32768.0
    y = soften(x, sr)
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype(np.int16).tobytes())
    return out.getvalue()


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
            body = json.dumps({"ok": True, "voice": "habibi-ar-egy-int8", "sr": 24000}).encode()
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
            wav = synthesize_wav_bytes(payload.get("text", ""))
            self._send(200, wav, "audio/wav")
        except Exception as exc:  # noqa: BLE001 - نرجّع الخطأ كنص للـ bridge
            body = json.dumps({"error": str(exc)}).encode()
            self._send(500, body, "application/json")


def main():
    if os.environ.get("EGY_TTS_WARMUP", "1") == "1":
        load_voice()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    sys.stderr.write("egy-tts listening on 127.0.0.1:%d\n" % PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
