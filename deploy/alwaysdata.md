# Деплой на alwaysdata (бесплатно, без карты)

Тариф **Free**: 1 ГБ SSD, 256 МБ RAM, Node.js 24, HTTPS на `*.alwaysdata.net`, 3 дня бэкапов.
Диск постоянный, процесс живёт постоянно — SQLite и фото работают без облачных костылей.

## 1. Регистрация

1. Откройте <https://www.alwaysdata.com/en/register/?p=2012> (это тариф Free).
2. Укажите e-mail и пароль. Карта не нужна.
3. Запомните **логин** — он станет адресом сайта: `ЛОГИН.alwaysdata.net`.

## 2. Создать сайт

Панель → **Web → Sites → Add a site**:

| Поле | Значение |
| --- | --- |
| Addresses | `ЛОГИН.alwaysdata.net` |
| Type | **Node.js** |
| Command | `/usr/bin/node /home/ЛОГИН/gosuslugi/server/index.js` |
| Working directory | `/home/ЛОГИН/gosuslugi` |
| Port | оставить по умолчанию (панель выдаст номер) |

После создания откройте сайт → вкладка **SSL/TLS** → включите сертификат Let's Encrypt
(для `*.alwaysdata.net` он оформляется автоматически).

## 3. Загрузить файлы

На своём компьютере (Windows, PowerShell), из папки, где лежит архив:

```powershell
scp gosuslugi-deploy.zip ЛОГИН@ssh.alwaysdata.com:~/
ssh ЛОГИН@ssh.alwaysdata.com
```

Дальше уже на сервере:

```bash
mkdir -p ~/gosuslugi && cd ~/gosuslugi
unzip -o ~/gosuslugi-deploy.zip
npm ci --omit=dev
```

## 4. Создать `.env`

В `~/gosuslugi/.env`:

```env
DEV_MODE=0
DATA_DIR=/home/ЛОГИН/gosuslugi-data
BOT_TOKEN=8797017708:AAFSgzzNDSf5F1OE0vooirAm42Rr1jsUo_I
ADMIN_IDS=6929844510
PUBLIC_URL=https://ЛОГИН.alwaysdata.net
BOT_MODE=auto
```

- `PORT` **не указывайте** — платформа сама передаёт нужный порт в переменной окружения.
- `DATA_DIR` — вне папки приложения: база и фото не пострадают при перезаливке кода.
- `BOT_MODE=auto` при HTTPS-адресе включит webhook.

## 5. Запустить и проверить

Панель → **Web → Sites → Restart**, либо в SSH:

```bash
touch ~/gosuslugi/server/index.js
```

Проверки:

```bash
curl https://ЛОГИН.alwaysdata.net/healthz
# {"ok":true,"bot":true,"webhook":true,...}
```

Затем в Telegram: `/start` у бота → кнопка «Открыть Госуслуги» → анкета.

## 6. Перенести текущие данные (по желанию)

Если нужны анкеты и фото, накопленные локально:

```powershell
scp -r "C:\Users\Mmmmmm\Documents\Проект по умолчанию\gosuslugi-rp\data\*" ЛОГИН@ssh.alwaysdata.com:~/gosuslugi-data/
```

Иначе база создастся пустой при первом запуске.

## Обслуживание

- бэкап: `scp -r ЛОГИН@ssh.alwaysdata.com:~/gosuslugi-data ./backup-$(date +%F)`;
- логи: панель → сайт → **Logs**;
- 1 ГБ диска хватает примерно на 4000 фото по 250 КБ — следите за размером `~/gosuslugi-data/uploads`;
- после смены кода: залить файлы и нажать **Restart**.
