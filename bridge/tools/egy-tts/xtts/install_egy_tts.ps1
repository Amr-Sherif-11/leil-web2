#Requires -Version 5.1
<#
  ليل — إعداد الصوت المصري المحلي (مرة واحدة).
  الاستخدام: دوس دوبل كليك على setup_leil_egy_tts.bat
  بعد ما يخلص، كل حاجة بتشتغل أوفلاين بدون نت.
#>

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; chcp 65001 > $null } catch {}
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root

$modelDir = Join-Path $root "model"
$py = Join-Path $root "venv\Scripts\python.exe"
$logFile = Join-Path $root "install-log.txt"
$base = "https://huggingface.co/abdullah-khaled/xtts-egyptian-arabic/resolve/main"

function Say($m) { Write-Host $m; Add-Content -LiteralPath $logFile -Value ("[" + (Get-Date -Format "HH:mm:ss") + "] " + $m) }
function Stop-Here($m, $fix) {
  Write-Host ""
  Write-Host "==================================================" -ForegroundColor Red
  Write-Host "وقفت هنا: $m" -ForegroundColor Red
  Write-Host "الحل: $fix" -ForegroundColor Yellow
  Write-Host "التفاصيل الكاملة في: $logFile" -ForegroundColor Yellow
  Write-Host "==================================================" -ForegroundColor Red
  Add-Content -LiteralPath $logFile -Value ("FAIL: " + $m + " | FIX: " + $fix)
  Read-Host "دوس Enter عشان تقفل"
  exit 1
}

Say "==== ليل: إعداد الصوت المصري — بداية $(Get-Date) ===="

# ---------- 1) بايثون 3.11 ----------
Say "[1/6] بنتأكد من بايثون 3.11 ..."
$havePy = $false
if (Test-Path -LiteralPath $py) {
  $v = & $py -c "import sys;print('%d.%d'%sys.version_info[:2])" 2>$null
  if ($v -eq "3.11") { $havePy = $true; Say "      موجود في المشروع ($v)" }
}
if (-not $havePy) {
  $launcher = Get-Command py -ErrorAction SilentlyContinue
  if ($launcher) {
    try { & py -3.11 -c "print(1)" *> $null; $havePy = $true } catch {}
  }
  if (-not $havePy) {
    Say "      مش موجود — بننزّله من python.org (مرة واحدة، ~25 ميجا)"
    $exe = Join-Path $env:TEMP "python-3.11.9-amd64.exe"
    $ok = $false
    for ($i = 1; $i -le 3 -and -not $ok; $i++) {
      try {
        & curl.exe -L --retry 3 --retry-delay 2 -o $exe "https://www.python.org/ftp/python/3.11.9/python-3.11.9-amd64.exe"
        if ((Test-Path -LiteralPath $exe) -and (Get-Item -LiteralPath $exe).Length -gt 20000000) { $ok = $true }
      } catch { Start-Sleep -Seconds 3 }
    }
    if (-not $ok) { Stop-Here "مقدرتش أنزّل بايثون 3.11 (النت واقف؟)" "اتأكد إن النت شغال وجرب تاني — السكربت بيكمّل من حيث وقف" }
    Say "      بنثبّت بايثون (دقيقتين، من غير ما تسأل حاجة) ..."
    Start-Process -FilePath $exe -ArgumentList "/quiet","InstallAllUsers=0","Include_pip=1","Include_launcher=1","PrependPath=0" -Wait
    $havePy = $false
    try { & py -3.11 -c "print(1)" *> $null; $havePy = $true } catch {}
    if (-not $havePy) { Stop-Here "بايثون اتنزّل بس مش لاقيه" "شغّل السكربت تاني — لو نفس المشكلة، نزّل Python 3.11 من python.org وعلّم Add to PATH" }
  }
  Say "      بنعمل بيئة معزولة ..."
  try { & py -3.11 -m venv venv } catch { Stop-Here "مقدرتش أعمل البيئة" "شغّل السكربت تاني كـAdministrator لو المشكلة في الصلاحيات" }
}

# ---------- 2) المكتبات ----------
Say "[2/6] بنثبّت المكتبات (torch + coqui-tts + soundfile + faster-whisper) — ~2 جيجا، أطول خطوة"
$pipSteps = @(
  @{ name = "pip";           args = @("-m","pip","install","--upgrade","pip","setuptools","wheel") },
  @{ name = "torch CPU";     args = @("-m","pip","install","--index-url","https://download.pytorch.org/whl/cpu","torch","torchaudio") },
  @{ name = "coqui-tts";     args = @("-m","pip","install","coqui-tts","coqui-tts[codec]") },
  @{ name = "soundfile";     args = @("-m","pip","install","soundfile","numpy") },
  @{ name = "faster-whisper";args = @("-m","pip","install","faster-whisper") }
)
foreach ($s in $pipSteps) {
  $done = $false
  for ($i = 1; $i -le 3 -and -not $done; $i++) {
    Say "      $($s.name) — محاولة $i"
    & $py @($s.args) *>> $logFile
    if ($LASTEXITCODE -eq 0) { $done = $true } else { Start-Sleep -Seconds 4 }
  }
  if (-not $done) { Stop-Here "فشل تثبيت $($s.name)" "شغّل السكربت تاني — pip بيكمّل اللي ناقص. لو نفسه، شوف آخر سطور في $logFile" }
}

# ---------- 3) الموديل ----------
Say "[3/6] بننزّل الموديل المصري (~2.1 جيجا، مرة واحدة) — بيكمّل لو النت قطع"
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
$files = @(
  @{ n = "config.json";    min = 2000 },
  @{ n = "vocab.json";     min = 300000 },
  @{ n = "mel_stats.pth";  min = 500 },
  @{ n = "dvae.pth";       min = 200000000 },
  @{ n = "model.pth";      min = 1800000000 },
  @{ n = "reference.wav";  min = 400000 }
)
foreach ($f in $files) {
  $dest = Join-Path $modelDir $f.n
  $need = [int64]$f.min
  for ($i = 1; $i -le 6; $i++) {
    $have = 0
    if (Test-Path -LiteralPath $dest) { $have = (Get-Item -LiteralPath $dest).Length }
    if ($have -ge $need) { break }
    Say ("      {0} — عندنا {1:N0} من {2:N0} بايت" -f $f.n, $have, $need)
    & curl.exe -L -C - --retry 5 --retry-delay 3 --retry-all-errors -o $dest "$base/$($f.n)" *>> $logFile
    Start-Sleep -Seconds 2
  }
  $have = 0
  if (Test-Path -LiteralPath $dest) { $have = (Get-Item -LiteralPath $dest).Length }
  if ($have -lt $need) { Stop-Here "الملف $($f.n) ناقص ($have بايت)" "افتح السكربت تاني — بيكمّل التحميل من نفس النقطة" }
}
Say "      كل الملفات كاملة ✓"

# ---------- 4) المرجع ----------
Say "[4/6] بنجهّز المرجع الصوتي"
$refUser = Join-Path $root "my-voice.wav"
if (Test-Path -LiteralPath $refUser) {
  Say "      هلاقي my-voice.wav بتاعك — هستخدمه بدل مرجع الموديل"
} else {
  Say "      هستخدم مرجع الموديل (صوت مصري اتدرب عليه). لو عايز صوت تاني، حط ملف اسمه my-voice.wav جنب السكربت"
}

# ---------- 5) الاختبار ----------
Say "[5/6] اختبار تلقائي: بنولّد عينة وبنقيسها ..."
& $py (Join-Path $root "egy_tts_selftest.py") 2>&1 | Tee-Object -FilePath (Join-Path $root "selftest-output.txt")
if ($LASTEXITCODE -ne 0) {
  Stop-Here "الاختبار فشل (الصوت مش مطابق للمقاسات)" "شوف selftest-output.txt — لو مكتوب إن الذاكرة قليلة، اقفل البرامج التانية وشغّل السكربت تاني"
}

# ---------- 6) خلص ----------
$sample = Join-Path $root "selftest.wav"
Say "[6/6] تمام ✓ — الصوت المصري شغال محليًا بدون نت."
Write-Host ""
Write-Host "==================================================" -ForegroundColor Green
Write-Host "خلص كل حاجة. العينة: $sample" -ForegroundColor Green
Write-Host "بعد كده مفيش حاجة محتاجة نت." -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Green
if (Test-Path -LiteralPath $sample) { Start-Process $sample }
Read-Host "دوس Enter عشان تقفل"
