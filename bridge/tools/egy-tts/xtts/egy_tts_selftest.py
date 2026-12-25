"""اختبار الصوت المصري المحلي: يولّد عينة، ينعّمها، ويحكم عليها بمقياسين.

بيشتغل من غير نت بعد التحميل الأول (ماعدا أول مرة بينزّل موديل ASR صغير للتحقق).

    python egy_tts_selftest.py
"""
import os
import re
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(HERE, "model")
OUT = os.path.join(HERE, "selftest.wav")
TEXT = "أهلاً يا هندسة، أنا ليل، أقدر أساعدك في إيه النهاردة؟"
SR = 24000


def fail(msg, fix=""):
    print("\n[فشل] " + msg)
    if fix:
        print("       الحل: " + fix)
    sys.exit(1)


def pick_reference():
    user = os.path.join(HERE, "my-voice.wav")
    if os.path.isfile(user):
        print("   المرجع: my-voice.wav (اللي حطيته)")
        return user
    ref = os.path.join(MODEL, "reference.wav")
    if not os.path.isfile(ref):
        fail("مفيش ملف مرجعي", "شغّل install_egy_tts.ps1 تاني عشان ينزّل reference.wav")
    print("   المرجع: مرجع الموديل المصري")
    return ref


def synth(ref):
    try:
        import torch
        from TTS.tts.configs.xtts_config import XttsConfig
        from TTS.tts.models.xtts import Xtts
    except Exception as e:  # noqa: BLE001
        fail("مكتبات الصوت مش متسطّبة: %s" % e, "شغّل install_egy_tts.ps1 تاني")

    cfg = XttsConfig()
    cfg.load_json(os.path.join(MODEL, "config.json"))
    model = Xtts.init_from_config(cfg)
    model.load_checkpoint(cfg, checkpoint_dir=MODEL, eval=True)
    if torch.cuda.is_available():
        model.cuda()
    else:
        model.cpu()
        torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))

    print("   بنولّد الصوت ...")
    try:
        out = model.synthesize(TEXT, cfg, speaker_wav=ref, language="ar",
                               temperature=0.7, enable_text_splitting=True)
    except RuntimeError as e:
        if "out of memory" in str(e).lower() or "defaultcpuallocator" in str(e).lower():
            fail("الذاكرة مش كفاية", "اقفل البرامج التانية (كروم/ألعاب) وشغّل تاني — محتاج ~3 جيجا رام")
        raise
    return np.asarray(out["wav"], dtype=np.float32).reshape(-1)


def enhance(x):
    sys.path.insert(0, HERE)
    from egy_tts_filter import enhance as _enhance
    return _enhance(x, SR)


def write_wav(path, x):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())


def norm(t):
    t = re.sub(r"[\u064B-\u0652\u0670\u0640]", "", t or "")
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ٱ", "ا"), ("ى", "ي"), ("ة", "ه"), ("ؤ", "و"), ("ئ", "ي")):
        t = t.replace(a, b)
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\u0621-\u064A]", " ", t)).strip()


def check_length(dur):
    chars = len([c for c in TEXT if not c.isspace()])
    rate = chars / max(dur, 0.01)
    ok = 8.0 <= rate <= 22.0
    print("   الطول: %.2f ثانية | %.1f حرف/ثانية | %s" % (dur, rate, "سليم" if ok else "بره المدى"))
    return ok


def check_asr(path):
    try:
        from faster_whisper import WhisperModel
    except Exception:
        print("   ASR: مش متسطّب — المقياس ده اتخطى (مش نجاح)")
        return None
    print("   بنتأكد من النطق بالـASR (أول مرة بينزّل موديل صغير ~250 ميجا) ...")
    model = WhisperModel("moeshawky/faster-whisper-small-egyptian-arabic",
                         device="cpu", compute_type="int8")
    segs, _ = model.transcribe(path, language="ar", beam_size=5)
    heard = " ".join(s.text.strip() for s in segs)
    a, b = norm(TEXT).split(), norm(heard).split()
    import difflib
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    diff = [(" ".join(a[i1:i2]), " ".join(b[j1:j2])) for tag, i1, i2, j1, j2 in sm.get_opcodes() if tag != "equal"]
    print("   سمعت: " + heard)
    if diff:
        print("   الاختلافات: " + str(diff))
    else:
        print("   مفيش اختلاف ✓")
    return not diff


def main():
    print("\n=== اختبار الصوت المصري ===")
    for need in ("config.json", "model.pth"):
        if not os.path.isfile(os.path.join(MODEL, need)):
            fail("الموديل ناقص (%s)" % need, "شغّل install_egy_tts.ps1 تاني")

    ref = pick_reference()
    wav = synth(ref)
    wav = enhance(wav)
    write_wav(OUT, wav)
    dur = len(wav) / SR
    print("   اتحفظت العينة: %s" % OUT)

    ok_len = check_length(dur)
    ok_asr = check_asr(OUT)
    ok = ok_len and (ok_asr is not False)
    print("\n=== النتيجة: %s ===" % ("نجح ✓" if ok else "فشل ✗"))
    if not ok:
        print("العينة اتحفظت برضه — اسمعها وقول إيه اللي غلط، والحل هيتظبط على الأساس ده.")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
