import { Bot, InlineKeyboard } from 'grammy';
import { appConfig, DEV_USERS, env } from './config.js';
import {
  addDbAdmin,
  getDbAdminIds,
  getStats,
  getUserApplications,
  isDbAdmin,
  listDbAdmins,
  removeDbAdmin,
} from './db.js';

const STATUS_LABELS = {
  pending: 'На рассмотрении',
  approved: 'Одобрена',
  rejected: 'Отклонена',
};

const STATUS_ICONS = {
  pending: '⏳',
  approved: '✅',
  rejected: '❌',
};

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Moscow',
});

const canUseWebApp = env.publicUrl.startsWith('https://');

export const PUBLIC_COMMANDS = [
  { command: 'start', description: 'Открыть приложение' },
  { command: 'status', description: 'Статус моей анкеты' },
  { command: 'rules', description: 'Правила проекта' },
  { command: 'help', description: 'Справка' },
];

export const ADMIN_COMMANDS = [
  { command: 'admin', description: 'Админ-панель' },
  { command: 'admins', description: 'Список администраторов' },
  { command: 'addadmin', description: 'Выдать права администратора' },
  { command: 'deladmin', description: 'Снять права администратора' },
];

async function isAdminId(id) {
  return env.adminIds.has(id) || (await isDbAdmin(id));
}

// Корневые админы из ADMIN_IDS плюс добавленные через приложение.
async function adminRecipients() {
  const dbIds = await getDbAdminIds();
  return [...new Set([...env.adminIds, ...dbIds])];
}

function resolveAdminTarget(ctx) {
  const arg = String(ctx.match || '').trim();
  if (/^\d{5,15}$/.test(arg)) return Number(arg);
  const replied = ctx.message?.reply_to_message?.from;
  if (replied) return replied.id;
  return null;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return ${dateFormatter.format(date)} МСК;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function documentTitle(application) {
  const kind = application.kind || 'passport';
  if (kind === 'passport') {
    return application.passportNumber
      ? Паспорт №${application.passportNumber}
      : Анкета №${application.id};
  }
  if (kind === 'medcard') {
    return application.medcardNumber
      ? Медкарта №${application.medcardNumber}
      : Медкарта · заявка №${application.id};
  }
  if (kind === 'driver') return Права · заявка №${application.id};
  if (kind === 'business') return Бизнес · заявка №${application.id};
  if (kind === 'faction') return Фракция · заявка №${application.id};
  if (kind === 'phone') return Номер · заявка №${application.id};
  return Заявка №${application.id};
}

function displayName(user) {
  const name = [user.firstName  user.first_name, user.lastName  user.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  return name || 'Участник';
}

function userMention(user) {
  const name = escapeHtml(displayName(user));
  if (user.username) return <a href="https://t.me{escapeHtml(user.username)}">${name}</a>;
  return <a href="tg://user?id=${Number(user.id)}">${name}</a>;
}

function appUrl(suffix = '') {
  return ${env.publicUrl}/${suffix};
}

function webAppButton(label, suffix = '') {
  if (!canUseWebApp) return undefined;
  return new InlineKeyboard().webApp(label, appUrl(suffix));
}

function statusLine(application) {
  return ${STATUS_ICONS[application.status] || ''} ${STATUS_LABELS[application.status] || application.status};
}

function fullNameFrom(application) {
  const answers = Array.isArray(application.answers) ? application.answers : [];
  const named =
    answers.find((item) => item && item.id === 'fullName' && item.value) ||
    answers.find((item) => item && item.id === 'nickname' && item.value) ||
    answers.find((item) => item && item.type === 'text' && item.value);
  return named ? String(named.value) : '';
}

function hasPhoto(application) {
  return Array.isArray(application.answers)
    ? application.answers.some((item) => item && item.type === 'photo' && item.value)
    : false;
}

export function createBot() {
  const bot = new Bot(env.botToken);

  bot.catch((botError) => {
    console.error('[bot] Ошибка обработки:', botError.error?.stack || botError.error);
  });

  bot.command('start', async (ctx) => {
    const name = escapeHtml(ctx.from.first_name || 'друг');
    const keyboard = webAppButton('Открыть Госуслуги');
    const lines = [
      <b>${escapeHtml(appConfig.name)} · ${escapeHtml(appConfig.projectName)}</b>,
      '',
      Здравствуйте, ${name}!,
      escapeHtml(appConfig.description || 'Подайте анкету участника и следите за её статусом.'),
      '',
    ];

    if (keyboard) {
      lines.push('Нажмите кнопку ниже, чтобы открыть приложение.');
    } else {
      lines.push(
        'Приложение пока не подключено: администратору нужно указать HTTPS-адрес в настройках бота.',
      );
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard,
    });
  });

  bot.command('status', async (ctx) => {
    const applications = await getUserApplications(ctx.from.id, 1);
    const latest = applications[0];

    if (!latest) {
      await ctx.reply('У вас пока нет анкет. Откройте приложение, чтобы заполнить первую.', {
        reply_markup: webAppButton('Заполнить анкету', '?tab=form'),
      });
      return;
    }

    const docLabel = documentTitle(latest);

    const lines = [
      <b>${docLabel}</b>,
      Статус: ${statusLine(latest)},
      Отправлена: ${formatDate(latest.createdAt)},
    ];
    if (latest.reviewedAt) lines.push(Проверена: ${formatDate(latest.reviewedAt)});
    if (latest.adminComment) lines.push('', <b>Комментарий:</b> ${escapeHtml(latest.adminComment)});

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: webAppButton('Открыть заявку', ?tab=applications&app=${latest.id}),
    });
  });

  bot.command('rules', async (ctx) => {
    const rules = appConfig.rules;
    const lines = [<b>${escapeHtml(rules.title)}</b>];
    if (rules.intro) lines.push('', escapeHtml(rules.intro));
    for (const section of rules.sections) {
      lines.push('', <b>${escapeHtml(section.title)}</b>, escapeHtml(section.text));
    }
    lines.push('', 'Полная версия всегда доступна в приложении.');

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: webAppButton('Открыть приложение', '?tab=rules'),
    });
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      [
        '<b>Что умеет бот</b>',
        '',
        '/start — открыть приложение',
        '/status — статус последней анкеты',
        '/rules — правила проекта',
        '/help — эта справка',
        '',
        'Анкета заполняется в Mini App. Ответ администрации придёт сюда, в этот чат.',
      ].join('\n'),
      { parse_mode: 'HTML', reply_markup: webAppButton('Открыть Госуслуги') },
    );
  });

  bot.command('admin', async (ctx) => {
    if (!(await isAdminId(ctx.from.id))) {
      await ctx.reply('Эта команда доступна только администрации проекта.');
      return;
    }
    const stats = await getStats();
    await ctx.reply(
      [
        '<b>Админ-панель</b>',
        '',
        На рассмотрении: <b>${stats.pending}</b>,
        Одобрено: ${stats.approved},
        Отклонено: ${stats.rejected},
        Всего анкет: ${stats.total},
      ].join('\n'),
      {
        parse_mode: 'HTML',
        reply_markup: webAppButton('Проверить анкеты', '?tab=admin'),
      },
    );
  });

  bot.command('admins', async (ctx) => {
    if (!(await isAdminId(ctx.from.id))) {
      await ctx.reply('Эта команда доступна только администрации проекта.');
      return;
    }const lines = ['<b>Администраторы</b>', ''];
    for (const id of env.adminIds) {
      lines.push(• <code>${id}</code> — корневой);
    }
    const dbAdmins = await listDbAdmins();
    for (const admin of dbAdmins) {
      if (env.adminIds.has(admin.id)) continue;
      const name =
        [admin.firstName, admin.lastName].filter(Boolean).join(' ') ||
        (admin.username ? @${admin.username} : 'без имени');
      lines.push(• <code>${admin.id}</code> — ${escapeHtml(name)});
    }
    lines.push('', 'Выдать права: <code>/addadmin 123456789</code> или ответом на сообщение человека.');

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: webAppButton('Администраторы', '?tab=admin'),
    });
  });

  bot.command('addadmin', async (ctx) => {
    if (!(await isAdminId(ctx.from.id))) {
      await ctx.reply('Эта команда доступна только администрации проекта.');
      return;
    }

    const target = resolveAdminTarget(ctx);
    if (!target) {
      await ctx.reply(
        'Укажите Telegram ID: <code>/addadmin 123456789</code> — или ответьте этой командой на сообщение человека.',
        { parse_mode: 'HTML' },
      );
      return;
    }
    if (await isAdminId(target)) {
      await ctx.reply('Этот пользователь уже администратор.');
      return;
    }

    await addDbAdmin(target, ctx.from.id);
    await ctx.reply(Готово: <code>${target}</code> теперь администратор., {
      parse_mode: 'HTML',
    });

    await ctx.api
      .setMyCommands([...ADMIN_COMMANDS], { scope: { type: 'chat', chat_id: target } })
      .catch(() => {});
    await ctx.api
      .sendMessage(
        target,
        'Вам выданы права администратора проекта. Откройте приложение и перейдите на вкладку «Админ».',
        { reply_markup: webAppButton('Открыть приложение') },
      )
      .catch(() => {
        /* человек ещё не открывал бота — не критично */
      });
  });bot.command('deladmin', async (ctx) => {
    if (!(await isAdminId(ctx.from.id))) {
      await ctx.reply('Эта команда доступна только администрации проекта.');
      return;
    }

    const target = resolveAdminTarget(ctx);
    if (!target) {
      await ctx.reply('Укажите Telegram ID: <code>/deladmin 123456789</code>.', {
        parse_mode: 'HTML',
      });
      return;
    }
    if (env.adminIds.has(target)) {
      await ctx.reply('Это корневой администратор из ADMIN_IDS — его снять нельзя.');
      return;
    }
    if (target === ctx.from.id) {
      await ctx.reply('Нельзя снять права с самого себя.');
      return;
    }
    if (!(await removeDbAdmin(target))) {
      await ctx.reply('Такого администратора нет.');
      return;
    }

    await ctx.reply(Права администратора сняты: <code>${target}</code>., { parse_mode: 'HTML' });
  });

  return bot;
}

export async function setupBot(bot) {
  const publicCommands = PUBLIC_COMMANDS;

  await bot.api.setMyCommands(publicCommands).catch((error) => {
    console.warn([bot] Не удалось задать команды: ${error.message});
  });

  const recipients = await adminRecipients();
  for (const adminId of recipients) {
    if (adminId === DEV_USERS.admin.id) continue;
    await bot.api
      .setMyCommands([...publicCommands, ...ADMIN_COMMANDS], {
        scope: { type: 'chat', chat_id: adminId },
      })
      .catch(() => {});
  }

  if (canUseWebApp) {
    await bot.api
      .setChatMenuButton({
        menu_button: {
          type: 'web_app',
          text: 'Госуслуги',
          web_app: { url: appUrl() },
        },
      })
      .catch((error) => console.warn([bot] Не удалось обновить кнопку меню: ${error.message}));
  }

  // grammY ждёт первым аргументом строку, а не объект: иначе Telegram
  // сохраняет в описание сырой JSON вида {"description":"..."}.
  await bot.api
    .setMyShortDescription(
      ${appConfig.name} — ${appConfig.projectName}: анкеты участников и статус рассмотрения..slice(
        0,
        120,
      ),
    )
    .catch(() => {});

  await bot.api
    .setMyDescription(
      ${appConfig.description}\n\nПодайте анкету, следите за статусом и получайте ответы администрации прямо в Telegram..slice(
        0,
        512,
      ),
    )
    .catch(() => {});
}

export async function notifyAdminsAboutApplication(bot, application, user) {
  const recipients = await adminRecipients();
  if (!bot || recipients.length === 0) return;

  const fullName = fullNameFrom(application);
  const targets = {
    passport: 'паспорт',
    medcard: 'медкарту',
    driver: 'права',
    business: 'бизнес',
    faction: 'фракцию',
    phone: 'номер телефона',
  };
  const kindLabel = Новая анкета на ${targets[application.kind] || 'документ'};
  const lines = [
    <b>${kindLabel} №${application.id}</b>,
    '',
    Игрок: ${userMention(user)},
    fullName ? ФИО: <b>${escapeHtml(fullName)}</b> : null,
    hasPhoto(application) ? 'Фото: приложено' : null,
    Отправлена: ${formatDate(application.createdAt)},
  ].filter(Boolean);

  const keyboard = webAppButton('Рассмотреть', ?tab=admin&app=${application.id});
  await Promise.allSettled(
    recipients.map((adminId) =>
      bot.api
        .sendMessage(adminId, lines.join('\n'), {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: keyboard,
        })
        .catch((error) => {
          console.warn([bot] Не удалось уведомить админа ${adminId}: ${error.message});
        }),
    ),
  );
}

export async function notifyApplicantAboutReview(bot, application) {
  if (!bot) return;

  const approved = application.status === 'approved';
  const kind = application.kind || 'passport';

  const approvedTitles = {
    passport: '✅ <b>Паспорт одобрен</b>',
    medcard: '✅ <b>Медкарта одобрена</b>',
    driver: '✅ <b>Права одобрены</b>',
    business: '✅ <b>Бизнес зарегистрирован</b>',
    faction: '✅ <b>Фракция зарегистрирована</b>',
    phone: '✅ <b>Номер телефона зарегистрирован</b>',
  };
  const rejectedTitles = {
    passport: '❌ <b>Анкета на паспорт отклонена</b>',
    medcard: '❌ <b>Заявка на медкарту отклонена</b>',
    driver: '❌ <b>Заявка на права отклонена</b>',
    business: '❌ <b>Заявка на бизнес отклонена</b>',
    faction: '❌ <b>Заявка на фракцию отклонена</b>',
    phone: '❌ <b>Заявка на номер телефона отклонена</b>',
  };
  const title = approved
    ? approvedTitles[kind] || '✅ <b>Заявка одобрена</b>'
    : rejectedTitles[kind] || '❌ <b>Заявка отклонена</b>';

  const approvedTexts = {
    passport: 'Паспорт оформлен, номер указан выше.',
    medcard: 'Медкарта оформлена и привязана к вашему паспорту.',
    driver: 'Водительская лицензия оформлена.',
    business: 'Бизнес зарегистрирован. Удачи в развитии!',
    faction: 'Фракция зарегистрирована в проекте. Удачи лидеру!',
    phone: 'Личный номер телефона успешно зарегистрирован.',
  };
  const defaultText = approved
    ? approvedTexts[kind] || 'Заявка одобрена.'
    : 'Вы можете исправить данные и отправить заявку повторно.';

  const lines = [title, ''];
  if (approved && kind === 'passport' && application.passportNumber) {
    lines.push(<b>Паспорт №${application.passportNumber}</b>);
  }
  if (approved && kind === 'medcard' && application.medcardNumber) {
    lines.push(<b>Медкарта №${application.medcardNumber}</b>);
  }
  lines.push(
    Заявка №${application.id},
    application.adminComment
      ? Комментарий администрации: ${escapeHtml(application.adminComment)}
      : escapeHtml(defaultText),
  );

  await bot.api
    .sendMessage(application.userId, lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: webAppButton('Открыть заявку', ?tab=applications&app=${application.id}),
    })
    .catch((error) => {
      console.warn([bot] Не удалось уведомить игрока ${application.userId}: ${error.message});
    });
}
