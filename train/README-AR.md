# دليل تدريب «ليل» — نسخة خاصة بعمرو

**اقرا ده الأول:** إحنا **مش** بندرّب موديل من الصفر. ده مستحيل على ٨ جيجا رام.
اللي بنعمله: **fine-tune بـLoRA** على موديل أساسي جاهز (Qwen2.5). يعني بناخد موديل
شغال بالفعل وبنعلّمه أسلوبك وتفضيلاتك. الموديل الأساسي بيفضل جواه — الذكاء جاي
منه، والطابع بتاعك جاي من التدريب.

النتيجة: موديل بحجم ~١.٥–٣ جيجا بيشتغل في حزمة الكمبيوتر بـllama.cpp.

---

## ١) صدّر بياناتك من التطبيق

في ليل: **الإعدادات ← البيانات ← «صدّر بياناتي للتدريب»**.
بينزّل ملف `leil-train.jsonl` فيه محادثاتك وذاكرتك والقواعد اللي اتعلمها — كله من جهازك،
ومفيش حاجة بتطلع لأي سيرفر. راجع الملف قبل ما ترفعه، وشيل أي حاجة مش عايزها تتدرب عليها.

لو الملف صغير (أقل من ٥٠ محادثة) التدريب هيبقى ضعيف. كلم ليل أكتر الأول.

## ٢) افتح Kaggle وشغّل

1. ادخل [kaggle.com](https://www.kaggle.com) → **Create → Notebook**.
2. من يمين الشاشة: **Settings → Accelerator → GPU T4 x2**، و**Internet → On**.
3. ارفع ملفين من **Data → Upload**:
   - `leil-train.jsonl`
   - `train.py` (اللي في مجلد `train/`)
4. في نوتة جديدة، الصق:

```python
!pip install -q transformers==4.46.3 peft==0.14.0 trl==0.14.0 datasets==3.1.0 accelerate==1.1.1 bitsandbytes==0.44.1
!python train.py --data /kaggle/input/leil-data/leil-train.jsonl --out /kaggle/working/leil-lora --base Qwen/Qwen2.5-1.5B-Instruct
```

> **متغيّرش النسخ لأحدث نسخة.** transformers 5.x شالت `warmup_ratio` والسكربت بيقع فوراً.
> وعلى T4 (compute capability 7.5) لازم `fp16` مش `bf16` — السكربت بيقرر لوحده من رقم القدرة.

5. **شغّل الأول تجربة جافة** (ثانية واحدة، بتتأكد إن البيانات سليمة):

```python
!python train.py --data /kaggle/input/leil-data/leil-train.jsonl --dry-run
```

6. لو طلع «البيانات سليمة»، شيل `--dry-run` وشغّل. على T4 بياخد ٢٠–٦٠ دقيقة
   حسب حجم البيانات.

**حصة Kaggle المجانية:** ٣٠ ساعة GPU في الأسبوع. كفاية لأكثر من تجربة.

## ٣) نزّل الموديل

بعد ما يخلص، الملفات في `/kaggle/working/leil-lora`. نزّلها (Data → Output → Download).

## ٤) حوّلها لـGGUF (عشان تشتغل في الحزمة)

على جهازك، أو في نوتة Kaggle تانية:

```bash
# دمج الـLoRA مع الموديل الأساسي
python -m peft.merge_and_unload --base Qwen/Qwen2.5-1.5B-Instruct --lora ./leil-lora --out ./leil-merged

# تحويل لـGGUF
git clone https://github.com/ggerganov/llama.cpp
cd llama.cpp && pip install -r requirements.txt
python convert_hf_to_gguf.py ../leil-merged --outfile leil-1.5b-f16.gguf --outtype f16

# تصغير الحجم (q4_k_m = أحسن نسبة حجم/جودة)
./llama-quantize leil-1.5b-f16.gguf leil-1.5b-q4_k_m.gguf q4_k_m
```

## ٥) حطّه في الحزمة

1. حط `leil-1.5b-q4_k_m.gguf` في `bridge/models/` جوه حزمة الكمبيوتر.
2. افتح ليل → الإعدادات → المحرك المحلي → اختار «موديل مخصص» واكتب مسار الملف.
3. السكربت `bridge/server.js` بيشغّل `llama-server` على الملف ده تلقائياً.

## أسئلة بتتكرر

**هل ده هيبقى أذكى من Qwen؟** لأ. هو نفس الذكاء، بس بيتكلم زيك وبيعرف سياقك.
**ينفع من غير GPU؟** التدريب لأ. التشغيل أيوه (على المعالج، أبطأ).
**بياناتي بتروح لحد؟** لأ، الملف بيتعمل على جهازك وانت اللي بترفعه.
**لو النتيجة وحشة؟** زوّد البيانات أو غيّر `--lora-r` لـ32 وجرّب تاني.
**أقصى حجم ممكن؟** على ٨ جيجا رام: ٣B Q4 شغال، ٧B Q4 بيبقى تقيل.
