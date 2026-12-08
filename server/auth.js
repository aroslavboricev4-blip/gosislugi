import crypto from 'node:crypto';
import { env, DEV_USERS } from './config.js';
import { isDbAdmin, touchUser } from './db.js';

const INIT_DATA_MAX_AGE_SECONDS = 60 * 60 * 24;

export function validateInitData(initData, botToken) {
  if (!botToken) {
    throw new Error('На сервере не настроен BOT_TOKEN.');
  }
  if (typeof initData !== 'string' || initData.length < 10) {
    throw new Error('Пустые данные Telegram.');
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    throw new Error('Некорректная подпись данных Telegram.');
  }

  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => ${key}=${value})
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(dataCheckString).digest();
  const provided = Buffer.from(hash, 'hex');

  if (provided.length !== computed.length || !crypto.timingSafeEqual(provided, computed)) {
    throw new Error('Подпись данных Telegram не совпала.');
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) {
    throw new Error('В данных Telegram нет времени авторизации.');
  }
  const age = Math.floor(Date.now() / 1000) - authDate;
  if (age > INIT_DATA_MAX_AGE_SECONDS) {
    throw new Error('Сессия устарела — перезапустите приложение.');
  }
  if (age < -300) {
    throw new Error('Неверное время авторизации.');
  }

  const rawUser = params.get('user');
  if (!rawUser) throw new Error('В данных Telegram нет пользователя.');

  let user;
  try {
    user = JSON.parse(rawUser);
  } catch {
    throw new Error('Не удалось разобрать данные пользователя.');
  }
  if (!user  !Number.isSafeInteger(user.id)  user.id <= 0) {
    throw new Error('Некорректный ID пользователя Telegram.');
  }

  return { user, authDate };
}

export async function authMiddleware(req, res, next) {
  const initData = req.get('x-telegram-init-data');
  let telegramUser = null;
  let viaTelegram = false;

  if (initData) {
    try {
      const validated = validateInitData(initData, env.botToken);
      telegramUser = validated.user;
      viaTelegram = true;
    } catch (error) {
      console.warn([auth] Отклонён вход: ${error.message});
      return res.status(401).json({
        error: 'Не удалось проверить данные Telegram. Перезапустите приложение.',
        code: 'AUTH_INVALID',
      });
    }
  } else if (env.devMode) {
    const role = req.get('x-dev-user') === 'admin' ? 'admin' : 'user';
    telegramUser = role === 'admin' ? DEV_USERS.admin : DEV_USERS.user;
  } else {
    return res.status(401).json({
      error: 'Откройте приложение через Telegram.',
      code: 'AUTH_REQUIRED',
    });
  }

  try {
    const dbUser = await touchUser(telegramUser);
    const dbAdmin = await isDbAdmin(telegramUser.id);
    req.user = {
      ...dbUser,
      isAdmin: env.adminIds.has(telegramUser.id) || dbAdmin,
      viaTelegram,
      devMode: env.devMode && !viaTelegram,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) {
    return res.status(403).json({ error: 'Недостаточно прав.', code: 'FORBIDDEN' });
  }
  next();
}

export function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    createdAt: user.createdAt,
    isAdmin: Boolean(user.isAdmin),
    devMode: Boolean(user.devMode),
  };
}
