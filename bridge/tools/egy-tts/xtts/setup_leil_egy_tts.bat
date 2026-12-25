@echo off
chcp 65001 >nul
title ليل — إعداد الصوت المصري
cd /d "%~dp0"
echo.
echo   ليل — إعداد الصوت المصري المحلي
echo   ================================
echo   دوس Enter وسبه شغال. أول مرة بتاخد 10-20 دقيقة (تحميل 4 جيجا).
echo.
pause >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_egy_tts.ps1"
if errorlevel 1 (
  echo.
  echo في حاجة وقفت — شوف الرسالة فوق.
  pause
)
