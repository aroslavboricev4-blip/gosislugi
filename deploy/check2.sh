#!/bin/bash
echo "--- curl: $(command -v curl || echo нет)"
echo "--- процессы node:"
ps aux | grep -c "[s]erver/index.js"
ps aux | grep "[s]erver/index.js" | head -3
echo "--- локальный healthz (если процесс есть):"
for port in 8300 8301 8302 8123; do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "http://127.0.0.1:$port/healthz" 2>/dev/null)
  [ "$code" != "000" ] && echo "порт $port -> $code"
done
echo "--- http-сервисы на localhost:"
ss -ltnp 2>/dev/null | grep -E "127.0.0.1:(8|9)[0-9]{3}" | head -5
echo "--- публичный адрес:"
curl -s -o /dev/null -w "%{http_code}\n" --max-time 10 https://arhangelrp.alwaysdata.net/healthz
curl -s --max-time 10 https://arhangelrp.alwaysdata.net/healthz | head -c 200
echo
