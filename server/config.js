import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (error) {
    console.warn(`[config] Не удалось прочитать .env: ${error.message}`);
  }
}

const asBool = (value, fallback = false) => {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
};

const asInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const DEV_USERS = Object.freeze({
  admin: {
    id: 990000001,
    username: 'dev_admin',
    first_name: 'Тестовый',
    last_name: 'Админ',
  },
  user: {
    id: 990000002,
    username: 'dev_player',
    first_name: 'Тестовый',
    last_name: 'Игрок',
  },
});

const devMode = asBool(process.env.DEV_MODE);
const publicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');

const adminIds = new Set(
  String(process.env.ADMIN_IDS || '')
    .split(/[\s,;]+/)
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isSafeInteger(value) && value > 0),
);
if (devMode) adminIds.add(DEV_USERS.admin.id);

if (publicUrl && !publicUrl.startsWith('https://')) {
  console.warn('[config] PUBLIC_URL должен начинаться с https:// — кнопка Mini App не появится в Telegram.');
}

const requestedBotMode = String(process.env.BOT_MODE || 'auto').trim().toLowerCase();
const botMode = ['polling', 'webhook'].includes(requestedBotMode)
  ? requestedBotMode
  : publicUrl.startsWith('https://')
    ? 'webhook'
    : 'polling';

const dataDir = path.resolve(ROOT, String(process.env.DATA_DIR || './data'));

export const env = Object.freeze({
  botToken: String(process.env.BOT_TOKEN || '').trim(),
  adminIds,
  publicUrl,
  port: asInt(process.env.PORT, 3000),
  dataDir,
  devMode,
  botMode,
  webhookSecret: String(process.env.WEBHOOK_SECRET || '').trim(),
  nodeEnv: process.env.NODE_ENV || 'development',
});

function readJson(relativePath, label) {
  const file = path.join(ROOT, relativePath);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Не удалось прочитать ${label} (${relativePath}): ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} (${relativePath}) должен быть JSON-объектом.`);
  }
  return parsed;
}

const asText = (value, fallback, maxLength = 1000) => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : fallback;
};

function normalizeApp(raw) {
  const rules = raw.rules && typeof raw.rules === 'object' ? raw.rules : {};
  const sections = Array.isArray(rules.sections)
    ? rules.sections
        .filter((section) => section && typeof section === 'object')
        .map((section) => ({
          title: asText(section.title, '', 160),
          text: asText(section.text, '', 4000),
        }))
        .filter((section) => section.title && section.text)
        .slice(0, 30)
    : [];

  const announcement =
    raw.announcement && typeof raw.announcement === 'object' && asText(raw.announcement.title, '')
      ? {
          title: asText(raw.announcement.title, '', 120),
          text: asText(raw.announcement.text, '', 600),
          date: asText(raw.announcement.date, '', 60),
        }
      : null;

  return {
    name: asText(raw.name, 'Госуслуги', 40),
    projectName: asText(raw.projectName, 'Ролевой проект', 60),
    tagline: asText(raw.tagline, 'Анкеты участников', 80),
    description: asText(raw.description, '', 400),
    announcement,
    supportUrl: asText(raw.supportUrl, '', 500),
    channelUrl: asText(raw.channelUrl, '', 500),
    disclaimer: asText(
      raw.disclaimer,
      'Неофициальный проект сообщества. Не связан с АО «Госуслуги».',
      300,
    ),
    rules: {
      title: asText(rules.title, 'Правила проекта', 120),
      updated: asText(rules.updated, '', 60),
      intro: asText(rules.intro, '', 1000),
      sections,
    },
  };
}

const FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'select',
  'checkbox',
  'date',
  'photo',
  'passport',
  'medcard',
  'multiselect',
  'map',
]);
const FIELD_ID = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

function normalizeField(raw, index) {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Поле №${index + 1}: ожидается объект.`);
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!FIELD_ID.test(id)) {
    throw new Error(`Поле №${index + 1}: id должен начинаться с латинской буквы и содержать только a-z, A-Z, 0-9 и _.`);
  }
  const type = String(raw.type || 'text').toLowerCase();
  if (!FIELD_TYPES.has(type)) {
    throw new Error(`Поле «${id}»: неизвестный тип «${type}». Доступно: text, textarea, number, select, checkbox.`);
  }
  const label = asText(raw.label, '', 160);
  if (!label) throw new Error(`Поле «${id}»: не задан label.`);

  const field = {
    id,
    type,
    label,
    help: asText(raw.help, '', 300),
    required: raw.required === true,
  };

  if (type === 'text' || type === 'textarea') {
    field.placeholder = asText(raw.placeholder, '', 200);
    field.minLength = Math.max(0, asInt(raw.minLength, 0));
    field.maxLength = Math.min(asInt(raw.maxLength, type === 'text' ? 200 : 2000), 5000);
    if (field.maxLength < 1) field.maxLength = 1;
    if (field.minLength > field.maxLength) field.minLength = field.maxLength;
  } else if (type === 'number') {
    field.placeholder = asText(raw.placeholder, '', 200);
    field.min = asInt(raw.min, 0);
    field.max = asInt(raw.max, 10000);
    if (field.max < field.min) field.max = field.min;
    field.integer = raw.integer !== false;
  } else if (type === 'select') {
    const options = Array.isArray(raw.options) ? raw.options : [];
    field.options = options
      .map((option) => {
        if (typeof option === 'string') {
          const value = option.trim().slice(0, 120);
          return value ? { value, label: value } : null;
        }
        if (option && typeof option === 'object') {
          const value = asText(option.value, '', 120);
          const optionLabel = asText(option.label, value, 160);
          return value ? { value, label: optionLabel } : null;
        }
        return null;
      })
      .filter(Boolean);
    if (field.options.length === 0) {
      throw new Error(`Поле «${id}»: для select нужен хотя бы один вариант в options.`);
    }
  } else if (type === 'date') {
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    field.min = typeof raw.min === 'string' && isoDate.test(raw.min) ? raw.min : '';
    field.max = typeof raw.max === 'string' && isoDate.test(raw.max) ? raw.max : '';
    field.maxToday = raw.maxToday !== false;
  } else if (type === 'photo') {
    field.maxSizeMb = Math.min(Math.max(asInt(raw.maxSizeMb, 5), 1), 10);
    field.aspect = asText(raw.aspect, '3:4', 9);
  } else if (type === 'passport' || type === 'medcard') {
    field.min = Math.max(asInt(raw.min, 1), 1);
    field.max = Math.min(asInt(raw.max, 999999), 999999);
  } else if (type === 'multiselect') {    const options = Array.isArray(raw.options) ? raw.options : [];
    field.options = options
      .map((option) => {
        if (typeof option === 'string') {
          const value = option.trim().slice(0, 120);
          return value ? { value, label: value } : null;
        }
        if (option && typeof option === 'object') {
          const value = asText(option.value, '', 120);
          const optionLabel = asText(option.label, value, 160);
          return value ? { value, label: optionLabel } : null;
        }
        return null;
      })
      .filter(Boolean);
    if (field.options.length === 0) {
      throw new Error(`Поле «${id}»: для multiselect нужен хотя бы один вариант в options.`);
    }
    field.minSelected = Math.max(asInt(raw.minSelected, 1), 1);
  } else if (type === 'map') {
    // image — своя картинка карты (координаты в процентах),
    // без image работает Leaflet + OpenStreetMap (координаты lat/lng).
    field.image = asText(raw.image, '', 300);
  }

  return field;
}

function normalizeAnketa(raw) {
  if (!Array.isArray(raw.fields) || raw.fields.length === 0) {
    throw new Error('config/anketa.json: поле fields должно быть непустым массивом.');
  }
  if (raw.fields.length > 24) {
    throw new Error('config/anketa.json: максимум 24 поля в анкете.');
  }

  const fields = raw.fields.map(normalizeField);
  const ids = new Set();
  for (const field of fields) {
    if (ids.has(field.id)) throw new Error(`config/anketa.json: повторяющийся id поля «${field.id}».`);
    ids.add(field.id);
  }

  return {
    version: Math.max(1, asInt(raw.version, 1)),
    title: asText(raw.title, 'Анкета участника', 120),
    description: asText(raw.description, '', 600),
    submitLabel: asText(raw.submitLabel, 'Отправить анкету', 60),
    successTitle: asText(raw.successTitle, 'Анкета отправлена', 120),
    successText: asText(raw.successText, '', 600),
    maxPending: Math.min(5, Math.max(1, asInt(raw.maxPending, 1))),
    fields,
  };
}

export const appConfig = normalizeApp(readJson('config/app.json', 'конфиг приложения'));
export const anketa = { ...normalizeAnketa(readJson('config/anketa.json', 'конфиг анкеты')), kind: 'passport' };
export const medcard = {
  ...normalizeAnketa(readJson('config/medcard.json', 'конфиг медкарты')),
  kind: 'medcard',
};
export const driver = {
  ...normalizeAnketa(readJson('config/driver.json', 'конфиг прав')),
  kind: 'driver',
};
export const business = {
  ...normalizeAnketa(readJson('config/business.json', 'конфиг бизнеса')),
  kind: 'business',
};
export const faction = {
  ...normalizeAnketa(readJson('config/faction.json', 'конфиг фракции')),
  kind: 'faction',
};
export const phone = {
  ...normalizeAnketa(readJson('config/phone.json', 'конфиг номера')),
  kind: 'phone',
};
export const forms = { passport: anketa, medcard, driver, business, faction, phone };

if (!env.botToken) {
  console.warn('[config] BOT_TOKEN не задан — бот не запустится, будет доступен только веб-интерфейс.');
} else if (env.adminIds.size === 0) {
  console.warn('[config] ADMIN_IDS не задан — админ-панель будет недоступна никому.');
}
