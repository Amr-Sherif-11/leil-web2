# وحدة الميديا — نقطة الربط

كل حاجة هنا ملفات جديدة: `bridge/media/*` و`js/media.js` و`media.css`.
مفيش أي تعديل على `bridge/server.js` أو `js/app.js` أو `index.html` غير الأسطر اللي تحت.

## ١) الربط في `bridge/server.js` (سطرين)

```js
const media = require('./media');          // فوق، مع باقي الـ require
...
// جوه معالج الطلبات، قبل مسار /api/browse:
if (media.handle(req, res, u, { tokenOk })) return;
```

`media.handle` بيرجّع `true` لو المسار بتاعه (`/api/media*`)، فباقي الكود مايتنفذش.
الحماية بنفس توكن الجسر (`tokenOk` اللي موجود عندك أصلًا).

## ٢) الربط في `index.html` (سطرين)

```html
<link rel="stylesheet" href="media.css">
...
<script src="js/media.js?v=1"></script>   <!-- بعد js/app.js -->
```

`js/media.js` بيركّب نفسه: بيضيف زرار «ميديا» في شريط التنقل ويرسم الشاشة لوحده،
فمش محتاج تعديل في `js/app.js` ولا في `render()`.

## ٣) الملفات اللي على الجهاز

```
bridge/media/bin/win32/     ← sherpa-onnx*.exe + dlls، sd.exe + dlls، ffmpeg.exe، ffprobe.exe
bridge/media/models/        ← sherpa/ (بيناري sherpa المستخرج) + مجلدات الموديلات + sd/
bridge/media/out/           ← المخرجات (wav/mp3/png/mp4) — بتتمسح تلقائيًا لو زادت
```

متغيرات اختيارية: `LEIL_MEDIA_MODELS`، `LEIL_MEDIA_OUT`، `FFMPEG_PATH`، `FFPROBE_PATH`.

التحميل بيتم من داخل التطبيق (شاشة «ميديا» → تحميل)، بيستكمل بعد القطع، وبيتحقق من الحجم.

## ٤) المسارات

كلها تحت `/api/media` وكلها بتحتاج توكن الجسر.

| المسار | الطريقة | المدخلات | المخرج |
|---|---|---|---|
| `/api/media/status` | GET | — | المحركات والموديلات الجاهزة + حالة التحميل |
| `/api/media/dl` | POST | `{id}` | يبدأ تحميل (بيستكمل) |
| `/api/media/tts` | POST | `{text, voice, engine, speed, strictOnline}` | `{ok, url, engine, ms, fellBackFrom}` |
| `/api/media/asr` | POST | `{path}` أو `{dataUrl, model:'tiny'\|'base', lang}` | `{ok, text, lang, ms}` |
| `/api/media/image` | POST | `{prompt, negative, width, height, steps, seed}` | `{ok, url, ms}` |
| `/api/media/video` | POST | `{op:'cut'\|'concat'\|'mux'\|'convert'\|'extract-audio'\|'slideshow', ...}` | `{ok, url, ms}` |
| `/api/media/file` | GET | `?name=` | الملف نفسه (بيدعم Range) |

### الصوت `POST /api/media/tts`

- `voice`: `ar-EG-ShakirNeural` / `ar-EG-SalmaNeural` (مصري، أونلاين) أو `tts_kareem` / `tts_nabra` (محلي).
- الافتراضي: **يحاول Edge الأول** (صوت مصري). لو النت مقطوع أو مايكروسوفت رفضت → يرجع للمحلي تلقائيًا وبيقول `fellBackFrom`.
- `engine:'local'` أو `offline:true` → محلي على طول. `strictOnline:true` → يفشل بدل ما يرجع للمحلي.

### المونتاج `POST /api/media/video`

```json
{ "op": "slideshow",
  "shots": [{"image":"C:/x/1.png","duration":3},{"image":"C:/x/2.png","duration":4}],
  "audio": "C:/x/voice.wav", "width":1280, "height":720, "fps":25 }
```
باقي العمليات: `cut {input,start,duration}`، `concat {inputs:[]}`، `mux {video,audio}`،
`convert {input,args:[]}`، `extract-audio {input}`.

## ٥) اللي محتاج يتنزّل (المقاسات الحقيقية)

| الحاجة | الحجم | الترخيص |
|---|---|---|
| sherpa-onnx v1.13.8 (بيناري ويندوز) | ٢٠.٥ ميجا | Apache-2.0 |
| صوت كرم int8 | ٢٠.٩ ميجا | CC (AliMokhammad/piper) |
| صوت نبرة int8 | ٨٢.٨ ميجا | Apache-2.0 |
| تفريغ whisper base | ٢٠٧ ميجا | MIT |
| SD-Turbo q4 (صور) | ١.٨ جيجا | Stability AI Community |
| stable-diffusion.cpp (بيناري) | ٢٠.٧ ميجا | MIT |
| ffmpeg + ffprobe | ~٨٠ ميجا | LGPL/GPL (gyan.dev أو BtbN) |

## ٦) حدود حقيقية

- **الصوت المصري أونلاين بس** (Edge). مفيش صوت مصري مجاني offline معروف.
- **الصور**: SD-Turbo بيفهم إنجليزي. العربي لازم يترجم الأول (ليل يترجم بالـLLM المحلي قبل ما يبعت).
- **المونتاج والصوت والصور على الكمبيوتر بس** — الموبايل (PWA) مابيشغّلش بيناريز.
- التوليد الثقيل بيتشغّل واحد ورا التاني (مفيش تعليق للجهاز)، وبـ`threads = cores-1`.
