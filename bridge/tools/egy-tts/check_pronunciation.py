"""حلقة التحقق من النطق: يسمع الملف بالـASR المصري ويقارن كلمة بكلمة بالنص الأصلي.

    python check.py "النص الأصلي" out.wav
يخرج: OK أو قائمة الكلمات اللي اختلفت (المتوقع -> اللي اتسمع).
"""
import re
import sys
import difflib

DIAC = re.compile(r"[\u064B-\u0652\u0670\u0640]")


def norm(text):
    text = DIAC.sub("", text or "")
    for a, b in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ٱ", "ا"), ("ى", "ي"), ("ة", "ه"), ("ؤ", "و"), ("ئ", "ي")):
        text = text.replace(a, b)
    text = re.sub(r"[^\w\s\u0621-\u064A]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def transcribe(wav_path):
    from faster_whisper import WhisperModel
    model = WhisperModel("moeshawky/faster-whisper-small-egyptian-arabic",
                         device="cpu", compute_type="int8", cpu_threads=1)
    segs, _ = model.transcribe(wav_path, language="ar", beam_size=5)
    return " ".join(s.text.strip() for s in segs)


def compare(expected, heard):
    a, b = norm(expected).split(), norm(heard).split()
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    wrong = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            continue
        wrong.append({"expected": " ".join(a[i1:i2]), "heard": " ".join(b[j1:j2]), "tag": tag})
    return wrong, a, b


if __name__ == "__main__":
    expected = sys.argv[1]
    wav = sys.argv[2]
    heard = transcribe(wav)
    wrong, a, b = compare(expected, heard)
    print("EXPECTED:", " ".join(a))
    print("HEARD   :", " ".join(b))
    if not wrong:
        print("RESULT: OK")
    else:
        print("RESULT: MISMATCH x%d" % len(wrong))
        for w in wrong:
            print("  [%s] %r -> %r" % (w["tag"], w["expected"], w["heard"]))
