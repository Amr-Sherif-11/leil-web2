"""توليد صوت مصري بـF5 + تحقق تلقائي قبل التسليم.

    python run_f5.py --text "..." --out out.wav [--ref voice/ref.wav --ref-text voice/ref.txt]

بيحكم بمقياسين، وأي اختلاف = FAIL:
  1. نسبة الطول: حروف ÷ مدة الصوت بين 8 و22 حرف/ثانية (المصري الطبيعي ~13).
  2. ASR مصري: تفريغ العينة ومقارنة الكلمات بالنص (لو faster-whisper متاح).
كمان بيطبع مدة الصوت وطاقته فوق ٣ كيلو (الحدة) عشان المقارنة بين المراجع.
"""
import argparse
import difflib
import io
import os
import re
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.environ.get("EGY_TTS_MODEL_DIR", os.path.join(HERE, "voice"))
DIAC = re.compile(r"[\u064B-\u0652\u0670\u0640]")


def norm(t):
    t = DIAC.sub("", t or "")
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ٱ", "ا"), ("ى", "ي"), ("ة", "ه"), ("ؤ", "و"), ("ئ", "ي")):
        t = t.replace(a, b)
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\u0621-\u064A]", " ", t)).strip()


def synth(text, ref, ref_text, nfe=32, speed=0.95):
    from phoonnx.config import SpeakerReference, SynthesisConfig
    from phoonnx.voice import TTSVoice

    voice = TTSVoice.load(
        os.path.join(MODEL_DIR, "model_int8.onnx"),
        config_path=os.path.join(MODEL_DIR, "config.json"),
        engine_params={"preprocess_path": os.path.join(MODEL_DIR, "F5_Preprocess_int8.onnx"),
                       "decode_path": os.path.join(MODEL_DIR, "F5_Decode_int8.onnx"),
                       "nfe": nfe, "cfg_strength": 2.0, "sway_coefficient": -1.0,
                       "target_rms": 0.15, "sample_rate": 24000, "speed": speed},
    )
    cfg = SynthesisConfig(reference=SpeakerReference(audio=ref, text=ref_text, lang="ar"))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        voice.synthesize_wav(text, w, syn_config=cfg)
    buf.seek(0)
    with wave.open(buf, "rb") as r:
        sr = r.getframerate()
        x = np.frombuffer(r.readframes(r.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    return x, sr


def soften(x, sr):
    from postprocess import soften as _soften
    return _soften(x, sr)


def write_wav(path, x, sr):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())


def check_length(text, dur):
    chars = len([c for c in text if not c.isspace()])
    rate = chars / max(dur, 0.01)
    ok = 8.0 <= rate <= 22.0
    print("length: %.2fs, %d chars -> %.1f chars/s %s" % (dur, chars, rate, "OK" if ok else "FAIL"))
    return ok


def check_asr(text, path):
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print("asr: faster-whisper مش متاح — المقياس ده متخطى (مش نجاح)")
        return None
    model = WhisperModel("moeshawky/faster-whisper-small-egyptian-arabic", device="cpu", compute_type="int8")
    segs, _ = model.transcribe(path, language="ar", beam_size=5)
    heard = " ".join(s.text.strip() for s in segs)
    a, b = norm(text).split(), norm(heard).split()
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    diff = [(" ".join(a[i1:i2]), " ".join(b[j1:j2])) for tag, i1, i2, j1, j2 in sm.get_opcodes() if tag != "equal"]
    print("asr:", heard)
    print("asr mismatches:", diff if diff else "none")
    return not diff


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--text", required=True)
    ap.add_argument("--out", default="out.wav")
    ap.add_argument("--ref", default=os.path.join(HERE, "voice", "ref_egy_male.wav"))
    ap.add_argument("--ref-text", default=None)
    ap.add_argument("--nfe", type=int, default=32)
    ap.add_argument("--speed", type=float, default=0.95)
    a = ap.parse_args()

    ref_text = a.ref_text
    if ref_text and os.path.isfile(ref_text):
        ref_text = open(ref_text, encoding="utf-8").read().strip()
    if not ref_text:
        ref_text = open(os.path.splitext(a.ref)[0] + ".txt", encoding="utf-8").read().strip()

    x, sr = synth(a.text, a.ref, ref_text, nfe=a.nfe, speed=a.speed)
    y = soften(x, sr)
    write_wav(a.out, y, sr)
    dur = len(y) / sr
    X = np.abs(np.fft.rfft(y * np.hanning(len(y))))
    f = np.fft.rfftfreq(len(y), 1 / sr)
    print("wrote %s (%.2fs, HF>3k=%.4f)" % (a.out, dur, (X[f > 3000] ** 2).sum() / ((X ** 2).sum() + 1e-12)))
    ok_len = check_length(a.text, dur)
    ok_asr = check_asr(a.text, a.out)
    ok = ok_len and (ok_asr is not False)
    print("RESULT:", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
