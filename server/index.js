import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { webhookCallback } from 'grammy';
import { anketa, appConfig, env, forms, ROOT } from './config.js';
import { authMiddleware, publicUser, requireAdmin } from './auth.js';
import {
  addDbAdmin,
  closeDatabase,
  countApplicationsUsingUpload,
  countPendingApplications,
  createApplication,
  createUpload,
  databaseFile,
  deleteApplication,
  deleteUploadRow,
  getAdminApplication,
  getApplicationForUser,
  getApprovedMedcard,
  getApprovedPassport,
  getLatestApplication,
  getStats,
  getUserApplications,
  getUpload,
  isDbAdmin,
  listApplications,
  listApprovedMedcards,
  listApprovedPassports,
  listDbAdmins,
  listLinkedApplications,
  removeDbAdmin,
  reviewApplication,
} from './db.js';
import { validateAnswers } from './validation.js';
import { removePhotoFile, savePhoto, uploadFilePath } from './uploads.js';
import {
  ADMIN_COMMANDS,
  PUBLIC_COMMANDS,
  createBot,
  notifyAdminsAboutApplication,
  notifyApplicantAboutReview,
  setupBot,
} from './bot.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

const bot = env.botToken ? createBot() : null;
const useWebhook =
  Boolean(bot) && env.botMode === 'webhook' && env.publicUrl.startsWith('https://');
const webhookSecret = env.webhookSecret || crypto.randomBytes(32).toString('hex');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

const uploadWindow = new Map();
const UPLOAD_LIMIT = 20;
const UPLOAD_WINDOW_MS = 10 * 60 * 1000;

function canUpload(userId) {
  const now = Date.now();
  const attempts = (uploadWindow.get(userId) || []).filter(
    (timestamp) => now - timestamp < UPLOAD_WINDOW_MS,
  );
  if (attempts.length >= UPLOAD_LIMIT) {
    uploadWindow.set(userId, attempts);
    return false;
  }
  attempts.push(now);
  uploadWindow.set(userId, attempts);
  return true;
}

// Фото анкеты приходит base64-строкой, поэтому у этого маршрута свой лимит тела.
// Он объявлен до общего express.json, иначе 128 КБ отсекут картинку.
app.post('/api/uploads', express.json({ limit: '12mb' }), authMiddleware, async (req, res) => {
  if (!canUpload(req.user.id)) {
    return res.status(429).json({ error: 'Слишком много загрузок фото. Подождите несколько минут.' });
  }
  try {
    const photo = savePhoto(req.body?.dataUrl);
    const upload = await createUpload({
      id: photo.id,
      userId: req.user.id,
      mime: photo.mime,
      bytes: photo.bytes,
    });
    res.status(201).json({ id: upload.id });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Общий парсер объявлен после загрузки фото: 128 КБ — правильный лимит для
// обычных JSON-запросов, но картинку он бы отсекал.
app.use(express.json({ limit: '128kb' }));

if (useWebhook) {
  app.post(
    '/telegram/webhook',
    webhookCallback(bot, 'express', {
      secretToken: webhookSecret,
      timeoutMilliseconds: 10_000,
    }),
  );
}

app.get('/healthz', (req, res) => {
  res.json({
    ok: true,
    bot: Boolean(bot),
    webhook: useWebhook,
    time: new Date().toISOString(),
  });
});

app.use('/api', (req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    console.log(
      `[api] ${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - startedAt} мс)`,
    );
  });
  next();
});

const submissionWindow = new Map();
const SUBMISSION_LIMIT = 8;
const SUBMISSION_WINDOW_MS = 10 * 60 * 1000;

function canSubmit(userId) {
  const now = Date.now();
  const attempts = (submissionWindow.get(userId) || []).filter(
    (timestamp) => now - timestamp < SUBMISSION_WINDOW_MS,
  );
  if (attempts.length >= SUBMISSION_LIMIT) {
    submissionWindow.set(userId, attempts);
    return false;
  }
  attempts.push(now);
  submissionWindow.set(userId, attempts);
  return true;
}

function applicationSummary(application) {
  if (!application) return null;
  const { answers, reviewedBy, formVersion, ...summary } = application;
  return summary;
}

const KIND_TITLES = {
  passport: 'Паспорт',
  medcard: 'Медкарта',
  driver: 'Права',
  business: 'Бизнес',
  faction: 'Фракция',
  phone: 'Номер телефона',
};

// Корневые админы (ADMIN_IDS) идут первыми и помечены флагом root:
// снять их через интерфейс нельзя, иначе можно остаться без доступа.
async function adminEntries() {
  const entries = new Map();
  const dbAdmins = await listDbAdmins();

  for (const admin of dbAdmins) {
    entries.set(admin.id, { ...admin, root: false });
  }
  for (const id of env.adminIds) {
    const existing = entries.get(id);
    entries.set(id, {
      id,
      root: true,
      addedBy: existing?.addedBy ?? null,
      createdAt: existing?.createdAt ?? null,
      username: existing?.username ?? null,
      firstName: existing?.firstName ?? null,
      lastName: existing?.lastName ?? null,
    });
  }

  return [...entries.values()].sort(
    (left, right) => Number(right.root) - Number(left.root) || left.id - right.id,
  );
}

// Меню команд в Telegram задаётся отдельно для каждого чата и кешируется клиентом.
// После выдачи или снятия прав обновляем его сразу, чтобы человек увидел (или перестал
// видеть) /admin, /admins, /addadmin, /deladmin без перезапуска сервера.
async function syncChatCommands(userId, isAdmin) {
  if (!bot) return;
  const commands = isAdmin ? [...PUBLIC_COMMANDS, ...ADMIN_COMMANDS] : PUBLIC_COMMANDS;
  await bot.api
    .setMyCommands(commands, { scope: { type: 'chat', chat_id: userId } })
    .catch((error) => console.warn(`[bot] Не удалось обновить команды ${userId}: ${error.message}`));
}

const api = express.Router();
api.use(authMiddleware);

api.get('/bootstrap', async (req, res) => {
  const applications = await getUserApplications(req.user.id, 50);
  const byKind = (kind) => applications.filter((item) => item.kind === kind);
  const countPending = (kind) => byKind(kind).filter((item) => item.status === 'pending').length;

  const latestPassport = byKind('passport')[0] || null;
  const latestMedcard = byKind('medcard')[0] || null;
  const latestDriver = byKind('driver')[0] || null;
  const pending = {
    passport: countPending('passport'),
    medcard: countPending('medcard'),
    driver: countPending('driver'),
    business: countPending('business'),
    faction: countPending('faction'),
    phone: countPending('phone'),
  };

  const payload = {
    user: publicUser(req.user),
    app: appConfig,
    forms,
    form: anketa,
    applications: applications.map(applicationSummary),
    latest: applicationSummary(latestPassport),
    latestMedcard: applicationSummary(latestMedcard),
    latestDriver: applicationSummary(latestDriver),
    pending,
    pendingApplications: pending.passport,
    maxPending: anketa.maxPending,
    passports: await listApprovedPassports(req.user.id),
    medcards: await listApprovedMedcards(req.user.id),
  };

  if (req.user.isAdmin) {
    const stats = await getStats();
    payload.admin = {
      stats,
      pendingCount: stats.pending,
    };
  }

  res.json(payload);
});

api.get('/applications', async (req, res) => {
  const applications = await getUserApplications(req.user.id, 50);
  res.json({ applications: applications.map(applicationSummary) });
});

api.get('/applications/:id', async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный номер анкеты.' });
  }
  const application = await getApplicationForUser(req.user.id, id);
  if (!application) {
    return res.status(404).json({ error: 'Анкета не найдена.' });
  }
  res.json({ application });
  api.post('/applications', async (req, res) => {
  if (!canSubmit(req.user.id)) {
    return res.status(429).json({
      error: 'Слишком много попыток. Попробуйте ещё раз через несколько минут.',
      code: 'RATE_LIMITED',
    });
  }

  const requestedKind = String(req.body?.kind || 'passport');
  const kind = Object.hasOwn(forms, requestedKind) ? requestedKind : 'passport';
  const form = forms[kind];

  const pending = await countPendingApplications(req.user.id, kind);
  if (pending >= form.maxPending) {
    const labels = {
      passport: 'анкету на паспорт',
      medcard: 'медкарту',
      driver: 'права',
      business: 'бизнес',
      faction: 'фракцию',
      phone: 'номер телефона',
    };
    const label = labels[kind] || 'анкету';
    return res.status(409).json({
      error:
        form.maxPending === 1
          ? `У вас уже есть заявка на ${label} на рассмотрении. Дождитесь ответа администрации.`
          : `У вас уже ${pending} заявок на ${label} на рассмотрении. Дождитесь ответа.`,
      code: 'PENDING_EXISTS',
    });
  }

  const rawAnswers = req.body?.answers || {};
  const uploadsCache = new Map();
  const passportsCache = new Map();
  const medcardsCache = new Map();

  for (const field of form.fields || []) {
    const val = rawAnswers[field.id];
    if (!val) continue;
    if (field.type === 'photo') {
      uploadsCache.set(String(val), await getUpload(String(val)));
    } else if (field.type === 'passport') {
      const num = Number(val);
      if (Number.isFinite(num)) {
        passportsCache.set(num, await getApprovedPassport(req.user.id, num));
      }
    } else if (field.type === 'medcard') {
      const num = Number(val);
      if (Number.isFinite(num)) {
        medcardsCache.set(num, await getApprovedMedcard(req.user.id, num));
      }
    }
  }

  const { errors, answers, ok } = validateAnswers(form, req.body?.answers, {
    userId: req.user.id,
    getUpload: (id) => uploadsCache.get(String(id)) || null,
    findPassport: (number) => passportsCache.get(Number(number)) || null,
    findMedcard: (number) => medcardsCache.get(Number(number)) || null,
  });
  if (!ok) {
    return res.status(400).json({
      error: errors._form || 'Проверьте заполнение анкеты.',
      code: 'VALIDATION',
      fields: errors,
    });
  }

  const linkedPassport = Number(answers.find((answer) => answer.type === 'passport')?.value) || null;
  const linkedMedcard = Number(answers.find((answer) => answer.type === 'medcard')?.value) || null;
  const application = await createApplication(req.user.id, kind, form.version, answers, {
    linkedPassport,
    linkedMedcard,
  });

  if (bot) {
    void notifyAdminsAboutApplication(bot, application, req.user).catch((error) => {
      console.warn(`[bot] Ошибка уведомления админов: ${error.message}`);
    });
  }

  res.status(201).json({ application });
});

api.get('/admin/stats', requireAdmin, async (req, res) => {
  res.json({ stats: await getStats() });
});

api.get('/admin/admins', requireAdmin, async (req, res) => {
  res.json({ admins: await adminEntries() });
});

api.post('/admin/admins', requireAdmin, async (req, res) => {
  const id = Number.parseInt(String(req.body?.telegramId ?? ''), 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Укажите числовой Telegram ID.' });
  }
  if (env.adminIds.has(id) || (await isDbAdmin(id))) {
    return res.status(409).json({
      error: 'Этот пользователь уже администратор.',
      code: 'ALREADY_ADMIN',
    });
  }

  await addDbAdmin(id, req.user.id);
  void syncChatCommands(id, true);
  res.status(201).json({ admins: await adminEntries() });
});

api.delete('/admin/admins/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный Telegram ID.' });
  }
  if (env.adminIds.has(id)) {
    return res.status(409).json({
      error: 'Корневого администратора из ADMIN_IDS снять нельзя.',
      code: 'ROOT_ADMIN',
    });
  }
  if (id === req.user.id) {
    return res.status(409).json({
      error: 'Нельзя снять права с самого себя.',
      code: 'SELF_REMOVE',
    });
  }
  if (!(await removeDbAdmin(id))) {
    return res.status(404).json({ error: 'Такого администратора нет.' });
  }
  void syncChatCommands(id, false);

  res.json({ admins: await adminEntries() });
});

api.get('/admin/applications', requireAdmin, async (req, res) => {
  const status = String(req.query.status || 'pending');
  const query = String(req.query.q || '');
  const kind = String(req.query.kind || '');
  const limit = Number.parseInt(req.query.limit, 10) || 50;
  const offset = Number.parseInt(req.query.offset, 10) || 0;

  const applications = await listApplications({ status, query, limit, offset, kind });
  res.json({ applications, hasMore: applications.length >= Math.min(limit, 100) });
});

api.delete('/admin/applications/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный номер заявки.' });
  }

  const application = await getAdminApplication(id);
  if (!application) {
    return res.status(404).json({ error: 'Заявка не найдена.', code: 'NOT_FOUND' });
  }
const checks = [];
  if (application.passportNumber) {
    checks.push([
      'linked_passport',
      application.passportNumber,
      `паспорту №${application.passportNumber}`,
      'PASSPORT_IN_USE',
    ]);
  }
  if (application.medcardNumber) {
    checks.push([
      'linked_medcard',
      application.medcardNumber,
      `медкарте №${application.medcardNumber}`,
      'MEDCARD_IN_USE',
    ]);
  }

  for (const [column, value, label, code] of checks) {
    const linked = await listLinkedApplications(column, value);
    if (linked.length === 0) continue;
    const items = linked
      .map((item) => `${KIND_TITLES[item.kind] || 'Заявка'} №${item.id}`)
      .join(', ');
    return res.status(409).json({
      error: `К ${label} привязано: ${items}. Сначала удалите эти заявки.`,
      code,
    });
  }

  const photos = (application.answers || []).filter(
    (answer) => answer.type === 'photo' && answer.value,
  );

  await deleteApplication(id);

  // Файл удаляем, только если на него не ссылается другая заявка.
  for (const photo of photos) {
    const upload = await getUpload(photo.value);
    if (!upload) continue;
    if ((await countApplicationsUsingUpload(upload.id)) > 0) continue;
    removePhotoFile(upload);
    await deleteUploadRow(upload.id);
  }

  res.json({ ok: true, id });
});

api.get('/admin/applications/:id', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный номер анкеты.' });
  }
  const application = await getAdminApplication(id);
  if (!application) return res.status(404).json({ error: 'Анкета не найдена.' });
  res.json({ application });
});

api.post('/admin/applications/:id/review', requireAdmin, async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Некорректный номер анкеты.' });
  }

  const action = String(req.body?.action || '');
  const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : null;
  if (!status) {
    return res.status(400).json({ error: 'Укажите действие: approve или reject.' });
  }

  const comment = String(req.body?.comment || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 1000);

  if (status === 'rejected' && comment.length < 3) {
    return res.status(400).json({
      error: 'При отклонении укажите комментарий — игрок должен понимать причину.',
      code: 'COMMENT_REQUIRED',
    });
  }

  const application = await reviewApplication(id, req.user.id, status, comment);
  if (!application) {
    return res.status(409).json({
      error: 'Анкета уже проверена или не найдена. Обновите список.',
      code: 'ALREADY_REVIEWED',
    });
  }

  if (bot) {
    void notifyApplicantAboutReview(bot, application).catch((error) => {
      console.warn(`[bot] Ошибка уведомления игрока: ${error.message}`);
    });
  }

  res.json({ application });
});

api.get('/uploads/:id', async (req, res) => {
  const upload = await getUpload(req.params.id);
  if (!upload) return res.status(404).json({ error: 'Фото не найдено.' });
  if (upload.userId !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: 'Недостаточно прав.' });
  }
  const file = uploadFilePath(upload);
  if (!file) return res.status(404).json({ error: 'Фото не найдено.' });

  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  res.type(upload.mime);
  res.sendFile(file, (error) => {
    if (!error) return;
    if (!res.headersSent) res.status(404).json({ error: 'Файл фото не найден.' });
  });
});

api.use((req, res) => {
  res.status(404).json({ error: 'Метод API не найден.' });
});

app.use('/api', api);

app.use(
  express.static(PUBLIC_DIR, {
    index: 'index.html',
    extensions: ['html'],
    setHeaders(res, filePath) {
      if (/\.(html|css|js)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-cache");
      } else if (filePath.includes(path.sep + "assets" + path.sep)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "public, max-age=3600");
      }
    },
  }),
);

app.use((req, res) => {
  res.status(404).type('text/plain').send('Страница не найдена.');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Файл слишком большой — уменьшите фото.' });
  }
  if (error?.type === 'entity.parse.failed' || error instanceof SyntaxError) {
    return res.status(400).json({ error: 'Некорректный JSON в запросе.' });
  }
  console.error('[server] Необработанная ошибка:', error?.stack || error);
  res.status(500).json({ error: 'Внутренняя ошибка сервера. Попробуйте позже.' });
});

const server = app.listen(env.port, async () => {
  console.log(`[server] Приложение запущено: http://localhost:${env.port}`);
  if (env.publicUrl) console.log(`[server] Публичный адрес: ${env.publicUrl}`);
  console.log(`[server] База данных: ${databaseFile}`);
  if (env.devMode) {
    console.warn('[server] DEV_MODE включён — вход без Telegram доступен всем. Только для локальной проверки.');
  }
  if (!bot) return;

  await setupBot(bot);

  if (useWebhook) {
    try {
      await bot.api.setWebhook(`${env.publicUrl}/telegram/webhook`, {
        secret_token: webhookSecret,
        allowed_updates: ['message'],
        drop_pending_updates: false,
      });
      console.log("[bot] Webhook установлен.");
    } catch (error) {
      console.error(`[bot] Не удалось установить webhook: ${error.message}`);
    }
  } else {
    try {
      await bot.api.deleteWebhook({ drop_pending_updates: false });
    } catch {
      /* не критично */
    }
    bot
      .start({
        allowed_updates: ["message"],
        onStart: (info) => console.log(`[bot] Polling запущен (@${info.username})`),
      })
      .catch((error) => console.error(`[bot] Polling остановлен: ${error.message}`));
  }
});
server.on("error", (error) => {
  console.error(`[server] Не удалось запустить сервер: ${error.message}`);
  process.exitCode = 1;
});
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Остановка (${signal})…`);

  const forceTimer = setTimeout(() => process.exit(0), 8000);
  forceTimer.unref();

  server.close();
  if (bot) {
    try {
      await bot.stop();
    } catch {
      /* бот уже остановлен */
    }
  }
  await closeDatabase();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
  
