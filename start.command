#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  محتاج تنزّل Node.js الأول (مجاني، مرة واحدة بس)."
  echo "  هنفتحلك صفحة التحميل دلوقتي."
  open "https://nodejs.org/en/download" 2>/dev/null || xdg-open "https://nodejs.org/en/download" 2>/dev/null
  echo "  بعد التسطيب: اقفل الشباك ده ودوس start.command تاني."
  read -n 1 -s -r -p "  اضغط أي زرار للخروج…"
  exit 1
fi
echo ""
echo "  ليل شغال... هيفتح المتصفح لوحده."
echo "  لو مفتحش: افتح http://127.0.0.1:8787"
echo ""
( sleep 2; open "http://127.0.0.1:8787" 2>/dev/null || xdg-open "http://127.0.0.1:8787" 2>/dev/null ) &
node "bridge/server.js"
