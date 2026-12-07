#!/bin/bash
cd "$HOME/gosuslugi" || exit 1
echo "--- .env:"
ls -l .env
chmod 600 .env

echo "--- Node:"
node -v

echo "--- config:"
node --input-type=module -e 'import("./server/config.js").then((m) => console.log(JSON.stringify({ publicUrl: m.env.publicUrl, botMode: m.env.botMode, devMode: m.env.devMode, adminIds: [...m.env.adminIds], dataDir: m.env.dataDir, forms: Object.keys(m.forms) }))).catch((e) => { console.error("CONFIG FAIL:", e.message); process.exit(1); })'

echo "--- запуск на 20 секунд:"
PORT=8123 timeout 20 node server/index.js > /tmp/app.log 2>&1 &
APP_PID=$!
sleep 8
echo "healthz:"; curl -s --max-time 5 http://127.0.0.1:8123/healthz; echo
sleep 13
wait $APP_PID 2>/dev/null

echo "--- лог приложения:"
tail -20 /tmp/app.log

echo "--- каталог данных:"
ls -la "$HOME/gosuslugi-data" 2>/dev/null | head -5
