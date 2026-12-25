#!/usr/bin/env bash
# إعداد لمرة واحدة لصوت ليل المصري المحلي (F5-TTS / Habibi-TTS EGY — ONNX int8).
# مجاني بالكامل، من غير GPU، ومن غير أي مفتاح أو حساب.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
MODEL_BASE="https://huggingface.co/OpenVoiceOS-Model-Exports/f5tts-ar_eg-habibi_egy-graphemes/resolve/main"

echo "== 1/3  بايثون 3.11 + بيئة معزولة"
if command -v uv >/dev/null 2>&1; then
  uv python install 3.11 || true
  uv venv "$DIR/venv" --python 3.11
  uv pip install --python "$DIR/venv/bin/python" phoonnx onnxruntime numpy
else
  python3 -m venv "$DIR/venv"
  "$DIR/venv/bin/pip" install -q --upgrade pip
  # phoonnx الحالي محتاج بايثون 3.11+؛ على 3.10 استخدم uv أو نزّل 3.11
  "$DIR/venv/bin/pip" install -q phoonnx onnxruntime numpy
fi

echo "== 2/3  موديل مصري (483 ميجا، ONNX int8)"
mkdir -p "$DIR/voice"
for f in model_int8.onnx F5_Preprocess_int8.onnx F5_Decode_int8.onnx config.json vocab.txt; do
  if [ ! -f "$DIR/voice/$f" ]; then
    echo "   $f"
    curl -fL --retry 3 -o "$DIR/voice/$f" "$MODEL_BASE/$f"
  fi
done

echo "== 3/3  تجربة سريعة"
"$DIR/venv/bin/python" - <<'PY'
import io, os, wave
from phoonnx.config import SpeakerReference, SynthesisConfig
from phoonnx.voice import TTSVoice
d = os.path.join(os.getcwd(), "voice")
v = TTSVoice.load(os.path.join(d, "model_int8.onnx"), config_path=os.path.join(d, "config.json"),
                  engine_params={"preprocess_path": os.path.join(d, "F5_Preprocess_int8.onnx"),
                                 "decode_path": os.path.join(d, "F5_Decode_int8.onnx"),
                                 "nfe": 32, "cfg_strength": 2.0, "sway_coefficient": -1.0,
                                 "target_rms": 0.15, "sample_rate": 24000, "speed": 1.0})
cfg = SynthesisConfig(reference=SpeakerReference(audio=os.path.join(d, "ref_egy_male.wav"),
                                                 text=open(os.path.join(d, "ref_egy_male.txt"), encoding="utf-8").read().strip(),
                                                 lang="ar"))
with wave.open("setup_check.wav", "wb") as w:
    v.synthesize_wav("أهلاً يا هندسة، أنا ليل.", w, syn_config=cfg)
print("اتعمل setup_check.wav")
PY

echo "تمام. شغّل الخدمة:  EGY_TTS_DIR=\"$DIR\" node tts-xtts.js  (أو python $DIR/egy_tts_server.py)"
