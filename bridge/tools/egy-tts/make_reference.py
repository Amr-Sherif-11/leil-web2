"""يختار أفضل ١٠–٢٠ ثانية كلام نضيف من مقطع طويل ويجهّزها كعينة مرجعية.

    python make_reference.py input.mp4 --out voice/ref.wav

بيشتغل كده:
  1. تفريغ بكلمات موقوتة (faster-whisper مصري).
  2. اختيار أفضل نافذة ١٢–١٦ ثانية: أكتر كلمات/ثانية، أعلى ثقة، وأقل فراغات.
  3. قص + إزالة صمت + تقليل ضوضاء + ضبط مستوى (ffmpeg).
  4. تفريغ تاني للمقطع النضيف = النص المرجعي بالظبط.
  5. طباعة قياسات الحكم: كلمات/ثانية، ثقة، نسبة طاقة عالية الترددات، وطول الصمت.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import wave

import numpy as np

SR = 24000


def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit("فشل الأمر: %s\n%s" % (" ".join(cmd), p.stderr[-800:]))
    return p.stdout


def transcribe(path):
    from faster_whisper import WhisperModel
    model = WhisperModel("moeshawky/faster-whisper-small-egyptian-arabic",
                         device="cpu", compute_type="int8", cpu_threads=1)
    segs, _ = model.transcribe(path, language="ar", beam_size=5, word_timestamps=True)
    words = []
    for seg in segs:
        for w in (seg.words or []):
            words.append({"w": w.word, "s": w.start, "e": w.end, "p": w.probability})
    return words


def best_window(words, lo=10.0, hi=16.0):
    best = None
    for i, w in enumerate(words):
        start = w["s"]
        for dur in (lo, 12.0, hi):
            end = start + dur
            inside = [x for x in words if x["s"] >= start and x["e"] <= end]
            if len(inside) < 8:
                continue
            gaps = [b["s"] - a["e"] for a, b in zip(inside, inside[1:])]
            longest = max(gaps) if gaps else 0.0
            if longest > 0.5:
                continue
            rate = len(inside) / dur
            conf = float(np.mean([x["p"] for x in inside]))
            score = rate * conf - 0.5 * longest
            if best is None or score > best["score"]:
                best = {"score": score, "start": start, "end": end,
                        "rate": rate, "conf": conf, "longest_gap": longest,
                        "text": " ".join(x["w"] for x in inside).strip()}
    return best


def clean(src, dst, start, end):
    af = ("highpass=f=80,afftdn=nf=-25,"
          "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,"
          "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse,"
          "loudnorm=I=-18:TP=-2:LRA=11")
    run(["ffmpeg", "-v", "error", "-y", "-ss", "%.3f" % start, "-to", "%.3f" % end,
         "-i", src, "-af", af, "-ar", str(SR), "-ac", "1", dst])


def metrics(path):
    with wave.open(path) as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    X = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    f = np.fft.rfftfreq(len(x), 1 / sr)
    hf = float((X[f > 3000] ** 2).sum() / ((X ** 2).sum() + 1e-12))
    frame = int(0.02 * sr)
    rms = np.array([np.sqrt((x[i:i + frame] ** 2).mean()) for i in range(0, len(x) - frame, frame)])
    silence = float((rms < 0.01).mean())
    return {"dur": len(x) / sr, "hf_ratio": hf, "silence_frac": silence,
            "rms": float(np.sqrt((x ** 2).mean()))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("--out", default="reference.wav")
    ap.add_argument("--txt", default=None)
    a = ap.parse_args()
    txt_path = a.txt or (os.path.splitext(a.out)[0] + ".txt")

    print("1) تفريغ المقطع ...", flush=True)
    words = transcribe(a.input)
    if len(words) < 10:
        raise SystemExit("مفيش كلام كافي في المقطع (%d كلمة)" % len(words))
    win = best_window(words)
    if not win:
        raise SystemExit("مفيش نافذة ١٠–١٦ ثانية نضيفة (فراغات طويلة أو كلام قليل)")

    print("2) أفضل نافذة: %.1f-%.1f ثانية | %.1f كلمة/ثانية | ثقة %.2f | أطول فراغ %.2fs"
          % (win["start"], win["end"], win["rate"], win["conf"], win["longest_gap"]), flush=True)
    clean(a.input, a.out, win["start"], win["end"])
    m = metrics(a.out)
    print("3) العينة النضيفة: %.1fs | حدة عالية %.4f | صمت %.0f%%"
          % (m["dur"], m["hf_ratio"], m["silence_frac"] * 100), flush=True)

    print("4) تفريغ العينة النضيفة (ده النص المرجعي) ...", flush=True)
    words2 = transcribe(a.out)
    text = " ".join(w["w"] for w in words2).strip()
    text = re.sub(r"\s+", " ", text)
    with open(txt_path, "w", encoding="utf-8") as fh:
        fh.write(text + "\n")
    print("النص:", text, flush=True)

    verdict = (m["silence_frac"] < 0.25 and 1.5 <= len(text.split()) / m["dur"] <= 5.0
               and win["conf"] > 0.5)
    print(json.dumps({"reference": a.out, "text_file": txt_path, "text": text,
                      "metrics": m, "window": win, "verdict": "OK" if verdict else "CHECK"},
                     ensure_ascii=False, indent=2))
    sys.exit(0 if verdict else 2)


if __name__ == "__main__":
    main()
