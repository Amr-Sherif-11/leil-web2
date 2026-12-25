@echo off
chcp 65001 >nul
title ليل — خدمة الصوت المصري
cd /d "%~dp0"
if not exist "venv\Scripts\python.exe" (
  echo مفيش تسطيب — شغّل setup_leil_egy_tts.bat الأول
  pause
  exit /b 1
)
echo بنشغّل خدمة الصوت المصري على 127.0.0.1:8777 ...
venv\Scripts\python.exe egy_tts_server.py
pause
