@echo off
chcp 65001 >nul
title Leil - ليل
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto NONODE
echo.
echo   ليل بيشتغل... المتصفح هيفتح لوحده بعد ثانيتين.
echo   عشان تقفله: اقفل الشباك ده.
echo.
start "" /b node "bridge\server.js"
timeout /t 3 >nul
start "" http://127.0.0.1:8787
echo.
echo   لو المتصفح مفتحش: افتح http://127.0.0.1:8787 يدوي.
echo   (اقفل الشباك ده عشان توقف ليل)
pause >nul
exit /b

:NONODE
echo.
echo   محتاج تنزّل Node.js الأول (مجاني، مرة واحدة بس).
echo   هنفتحلك صفحة التحميل دلوقتي.
echo.
start "" https://nodejs.org/en/download
echo   بعد ما تسطّبه: اقفل الشباك ده ودوس start.bat تاني.
pause >nul
exit /b
