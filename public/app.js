const SVG_NS = 'http://www.w3.org/2000/svg';

const tg = window.Telegram?.WebApp;
const initialParams = new URLSearchParams(window.location.search);
const requestedView = initialParams.get('tab');
const requestedApplicationId = Number.parseInt(initialParams.get('app') || '', 10);
const requestedDemo = initialParams.get('demo');

function safeSessionGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key, value) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* приватный режим — не критично */
  }
}

if (requestedDemo === 'admin' || requestedDemo === 'user') {
  safeSessionSet('dev-role', requestedDemo);
}

const initialDevRole = safeSessionGet('dev-role') === 'admin' ? 'admin' : 'user';

const state = {
  data: null,
  user: null,
  appConfig: null,
  form: null,
  forms: null,
  formKind: 'passport',
  applications: [],
  latest: null,
  latestMedcard: null,
  latestDriver: null,
  pending: { passport: 0, medcard: 0, driver: 0, business: 0, faction: 0, phone: 0 },
  passports: [],
  medcards: [],
  pendingApplications: 0,
  maxPending: 1,
  adminStats: null,
  activeView: 'home',
  devRole: initialDevRole,
  formNeedsRender: true,
  formDirty: false,
  submitting: false,
  sheetOpen: false,
  telegramReady: false,
  fieldMap: new Map(),
  uploads: new Map(),
  mapPoints: new Map(),
  formDrafts: {},
  adminList: {
    items: [],
    filter: 'pending',
    query: '',
    offset: 0,
    hasMore: false,
    loading: false,
    loaded: false,
    error: '',
    requestId: 0,
  },
};

const STATUS = {
  pending: {
    label: 'На рассмотрении',
    short: 'На проверке',
    icon: 'clock',
    badge: 'pending',
  },
  approved: {
    label: 'Одобрена',
    short: 'Одобрена',
    icon: 'check',
    badge: 'approved',
  },
  rejected: {
    label: 'Отклонена',
    short: 'Отклонена',
    icon: 'x',
    badge: 'rejected',
  },
};

const longDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const shortDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
});
const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const refs = {};

function cacheRefs() {
  const byId = (id) => document.getElementById(id);
  Object.assign(refs, {
    splash: byId('splash'),
    stateScreen: byId('state-screen'),
    stateIcon: byId('state-icon'),
    stateTitle: byId('state-title'),
    stateText: byId('state-text'),
    stateRetry: byId('state-retry'),
    app: byId('app'),
    brandName: byId('brand-name'),
    brandSubtitle: byId('brand-subtitle'),
    topbarAvatar: byId('topbar-avatar'),
    heroProject: byId('hero-project'),
    heroName: byId('hero-name'),
    heroText: byId('hero-text'),
    homeStatus: byId('home-status'),
    homeExtra: byId('home-extra'),
    serviceApplicationsCaption: byId('service-applications-caption'),
    supportCard: byId('support-card'),
    formTitle: byId('form-title'),
    formDesc: byId('form-desc'),
    formBlocked: byId('form-blocked'),
    anketaForm: byId('anketa-form'),
    formFields: byId('form-fields'),
    formSubmit: byId('form-submit'),
    applicationsTitle: byId('applications-title'),
    applicationsSubtitle: byId('applications-subtitle'),
    applicationsList: byId('applications-list'),
    adminStats: byId('admin-stats'),
    adminSearch: byId('admin-search'),
    adminSearchClear: byId('admin-search-clear'),
    adminFilters: byId('admin-filters'),
    adminList: byId('admin-list'),
    adminMore: byId('admin-more'),
    adminBadge: byId('admin-badge'),
    adminManage: byId('admin-manage'),
    tabAdmin: byId('tab-admin'),
    profileCard: byId('profile-card'),
    profileMenu: byId('profile-menu'),
    profileDev: byId('profile-dev'),
    profileDisclaimer: byId('profile-disclaimer'),
    rulesTitle: byId('rules-title'),
    rulesUpdated: byId('rules-updated'),
    rulesContent: byId('rules-content'),
    sheetRoot: byId('sheet-root'),
    toastRoot: byId('toast-root'),
  });
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'value') node.value = value;
    else if (['checked', 'disabled', 'hidden', 'selected'].includes(key)) node[key] = Boolean(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else {
      node.setAttribute(key, value === true ? '' : value);
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

function icon(name, extraClass = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon${extraClass ? ` ${extraClass}` : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function setText(id, text) {
  const node = document.getElementById(id);
  if (node) node.textContent = text ?? '';
}

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

function displayName(user) {
  if (!user) return 'Участник';
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return name || user.username || 'Участник';
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : longDateFormatter.format(date);
}

function formatShortDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : shortDateFormatter.format(date);
}

function formatDateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormatter.format(date);
}

function pluralRu(count, forms) {
  const value = Math.abs(count) % 100;
  const last = value % 10;
  if (value > 10 && value < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

function haptic(type = 'light') {
  if (!tg?.HapticFeedback) return;
  try {
    if (type === 'success' || type === 'error' || type === 'warning') {
      tg.HapticFeedback.notificationOccurred(type);
    } else {
      tg.HapticFeedback.impactOccurred(type);
    }
  } catch {
    /* старые клиенты */
  }
}

function toast(message, type = 'info') {
  if (!refs.toastRoot) return;
  while (refs.toastRoot.children.length >= 3) refs.toastRoot.firstElementChild.remove();
  const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  const node = el(
    'div',
    { class: `toast toast--${type}` },
    icon(iconName),
    el('span', { text: message }),
  );
  refs.toastRoot.append(node);
  window.setTimeout(() => {
    node.classList.add('hide');
    window.setTimeout(() => node.remove(), 220);
  }, 3600);
}

function openExternal(url) {
  if (!url) return;
  try {
    if (tg?.openTelegramLink && /^https?:\/\/t\.me\//i.test(url)) {
      tg.openTelegramLink(url);
      return;
    }
    if (tg?.openLink) {
      tg.openLink(url);
      return;
    }
  } catch {
    /* переходим обычным способом */
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || 'Не удалось выполнить запрос.');
    this.name = 'ApiError';
    this.status = status;
    this.data = data || {};
  }
}

async function api(path, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };
  if (tg?.initData) {
    headers['X-Telegram-Init-Data'] = tg.initData;
  } else {
    headers['X-Dev-User'] = state.devRole;
  }

  let response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    throw new ApiError(0, { error: 'Нет соединения с сервером. Проверьте интернет.' });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) throw new ApiError(response.status, payload || {});
  return payload;
}

function initTelegram() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    tg.setHeaderColor('#ffffff');
    tg.setBackgroundColor('#f4f7fc');
    tg.setBottomBarColor?.('#ffffff');
  } catch {
    /* старые клиенты */
  }
  try {
    tg.disableVerticalSwipes?.();
  } catch {
    /* не критично */
  }
  if (!state.telegramReady && tg.BackButton) {
    tg.BackButton.onClick(() => {
      if (state.sheetOpen) closeSheet();
      else if (state.activeView !== 'home') navigate('home');
    });
  }
  state.telegramReady = true;
}

function updateBackButton() {
  if (!tg?.BackButton) return;
  try {
    if (state.sheetOpen || state.activeView !== 'home') tg.BackButton.show();
    else tg.BackButton.hide();
  } catch {
    /* не критично */
  }
}

function showSplash() {
  if (refs.stateScreen) refs.stateScreen.classList.add('hidden');
  if (refs.app) refs.app.classList.add('hidden');
  if (refs.splash) refs.splash.classList.remove('hide');
}

function hideSplash() {
  if (!refs.splash) return;
  refs.splash.classList.add('hide');
  window.setTimeout(() => refs.splash?.remove(), 300);
}

function showStateError(error) {
  if (refs.splash) refs.splash.classList.add('hide');
  if (refs.app) refs.app.classList.add('hidden');
  if (!refs.stateScreen) return;
  refs.stateScreen.classList.remove('hidden');

  const authRequired = error instanceof ApiError && error.data?.code === 'AUTH_REQUIRED';
  const authInvalid = error instanceof ApiError && error.data?.code === 'AUTH_INVALID';

  let iconName = 'alert';
  let title = 'Не удалось открыть приложение';
  let text = error?.message || 'Проверьте подключение и попробуйте ещё раз.';

  if (authRequired) {
    iconName = 'shield';
    title = 'Откройте через Telegram';
    text = 'Это приложение работает внутри Telegram. Запустите бота и нажмите кнопку «Открыть Госуслуги».';
  } else if (authInvalid) {
    iconName = 'shield';
    title = 'Сессия не подтвердилась';
    text = 'Закройте приложение и откройте его заново из Telegram. Если не поможет — сообщите администратору.';
  } else if (!(error instanceof ApiError) || error.status === 0) {
    title = 'Нет соединения';
    text = error?.message || 'Проверьте интернет и попробуйте ещё раз.';
  }

  refs.stateIcon.replaceChildren(icon(iconName));
  refs.stateIcon.classList.toggle('state-icon--error', iconName === 'alert');
  refs.stateTitle.textContent = title;
  refs.stateText.textContent = text;
  refs.stateRetry.textContent = authRequired || authInvalid ? 'Попробовать снова' : 'Повторить';
}

function navigate(view, { scroll = true, kind = null } = {}) {
  const allowed = ['home', 'form', 'applications', 'admin', 'profile', 'rules'];
  if (!allowed.includes(view)) view = 'home';
  if (view === 'admin' && !state.user?.isAdmin) view = 'home';
  if (state.sheetOpen) closeSheet();

  if (view === 'form') {
    const nextKind = kind || state.formKind || 'passport';
    if (nextKind !== state.formKind) {
      // Черновик уходящей анкеты сохраняем, чтобы данные не потерялись при возврате.
      state.formDrafts[state.formKind] = collectDraft();
      state.formKind = nextKind;
      state.formNeedsRender = true;
    }
    state.form = state.forms?.[state.formKind] || state.form;
  }

  state.activeView = view;
  document.querySelectorAll('.view').forEach((section) => {
    section.hidden = section.dataset.view !== view;
  });
  document.querySelectorAll('.tab').forEach((tab) => {
    const active = tab.dataset.nav === view;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });

  if (view === 'home') renderHome();
  else if (view === 'form') renderForm();
  else if (view === 'applications') renderApplications();
  else if (view === 'admin') {
    renderAdminStats();
    renderFilters();
    loadAdmin({ reset: true });
  } else if (view === 'profile') renderProfile();
  else if (view === 'rules') renderRules();

  if (scroll) window.scrollTo(0, 0);
  updateBackButton();
}

function applyBootstrap(data) {
  state.data = data;
  state.user = data.user;
  state.appConfig = data.app;
  state.forms = data.forms || (data.form ? { passport: data.form } : null);
  state.form = state.forms?.[state.formKind] || data.form || null;
  state.applications = Array.isArray(data.applications) ? data.applications : [];
  state.latest = data.latest || null;
  state.latestMedcard = data.latestMedcard || null;
  state.latestDriver = data.latestDriver || null;
  state.pending = {
    passport: Number(data.pending?.passport ?? data.pendingApplications) || 0,
    medcard: Number(data.pending?.medcard ?? 0) || 0,
    driver: Number(data.pending?.driver ?? 0) || 0,
    business: Number(data.pending?.business ?? 0) || 0,
    faction: Number(data.pending?.faction ?? 0) || 0,
    phone: Number(data.pending?.phone ?? 0) || 0,
  };
  state.passports = Array.isArray(data.passports) ? data.passports : [];
  state.medcards = Array.isArray(data.medcards) ? data.medcards : [];
  state.pendingApplications = state.pending.passport;
  state.maxPending = Number(data.maxPending) || 1;
  state.adminStats = data.admin?.stats || null;
  state.formNeedsRender = true;
  state.formDirty = false;
}

function applyConfig() {
  const config = state.appConfig;
  if (!config) return;
  document.title = `${config.name} — ${config.projectName}`;
  if (refs.brandName) refs.brandName.textContent = config.name;
  if (refs.brandSubtitle) refs.brandSubtitle.textContent = config.projectName;
  if (refs.heroProject) refs.heroProject.textContent = config.tagline || config.projectName;
  if (refs.heroText) refs.heroText.textContent = config.description || 'Добро пожаловать в приложение проекта.';
  if (refs.profileDisclaimer) refs.profileDisclaimer.textContent = config.disclaimer || '';
}

function cleanUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.has('tab') || url.searchParams.has('app')) {
    url.searchParams.delete('tab');
    url.searchParams.delete('app');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }
}

async function boot() {
  showSplash();
  initTelegram();

  try {
    const data = await api('/api/bootstrap');
    applyBootstrap(data);
    applyConfig();
    renderAll();

    hideSplash();
    refs.app?.classList.remove('hidden');

    const allowed = ['home', 'form', 'applications', 'admin', 'profile', 'rules'];
    let view = allowed.includes(requestedView) ? requestedView : 'home';
    if (view === 'admin' && !state.user.isAdmin) view = 'home';

    navigate(view, { scroll: false });

    if (
      Number.isSafeInteger(requestedApplicationId) &&
      requestedApplicationId > 0 &&
      (view === 'applications' || view === 'admin')
    ) {
      window.setTimeout(
        () => openApplication(requestedApplicationId, view === 'admin' ? 'admin' : 'user'),
        250,
      );
    }

    cleanUrl();
  } catch (error) {
    showStateError(error);
  }
}

function renderAll() {
  if (!state.user) return;
  renderTopbar();
  updateAdminVisibility();
  renderHome();
  renderApplications();
  renderForm();
  renderAdminStats();
  renderFilters();
  renderAdminList();
  renderProfile();
  renderRules();
}

function renderTopbar() {
  const name = displayName(state.user);
  if (refs.topbarAvatar) {
    refs.topbarAvatar.replaceChildren(el('span', { text: initials(name) }));
    refs.topbarAvatar.setAttribute('aria-label', `Профиль: ${name}`);
  }
}

function statusBadge(status, overrideLabel) {
  const meta = STATUS[status];
  if (!meta) {
    return el(
      'span',
      { class: 'status-badge status-badge--neutral' },
      icon('doc'),
      overrideLabel || 'Не подана',
    );
  }
  return el(
    'span',
    { class: `status-badge status-badge--${meta.badge}` },
    icon(meta.icon),
    overrideLabel || meta.label,
  );
}

function actionButton(label, className, iconName, onClick) {
  return el(
    'button',
    { class: `btn btn-sm ${className}`, type: 'button', onClick },
    icon(iconName),
    label,
  );
}

function emptyState({ iconName = 'folder', title, text, action = null }) {
  return el(
    'div',
    { class: 'empty' },
    el('div', { class: 'empty-icon' }, icon(iconName)),
    el('h3', { text: title }),
    el('p', { text }),
    action
      ? el(
          'div',
          { class: 'empty-actions' },
          el('button', {
            class: 'btn btn-primary btn-sm',
            type: 'button',
            text: action.label,
            onClick: action.onClick,
          }),
        )
      : null,
  );
}

function buildTimeline(status) {
  const steps = [
    { label: 'Отправлена', state: 'done' },
    { label: 'Проверка', state: status === 'pending' ? 'current' : 'done' },
    {
      label: status === 'approved' ? 'Одобрена' : status === 'rejected' ? 'Отклонена' : 'Решение',
      state: status === 'approved' ? 'done' : status === 'rejected' ? 'rejected' : '',
    },
  ];
  return el(
    'div',
    { class: 'timeline' },
    steps.map((step) => el('div', { class: `timeline-step ${step.state}`, text: step.label })),
  );
}

function commentBox(application) {
  if (!application.adminComment) return null;
  const modifier =
    application.status === 'approved'
      ? ' comment-box--approved'
      : application.status === 'rejected'
        ? ' comment-box--rejected'
        : '';
  return el(
    'div',
    { class: `comment-box${modifier}` },
    el('strong', { text: 'Комментарий администрации' }),
    application.adminComment,
  );
}

function renderHome() {
  if (!state.user || !state.appConfig) return;
  const first = state.user.firstName || displayName(state.user);
  setText('hero-name', first);
  setText('hero-project', state.appConfig.tagline || state.appConfig.projectName);
  setText(
    'hero-text',
    state.appConfig.description || 'Добро пожаловать в приложение проекта.',
  );

  if (state.latest) {
    const meta = STATUS[state.latest.status];
    const label = state.latest.passportNumber
      ? `Паспорт №${state.latest.passportNumber}`
      : `№${state.latest.id}`;
    setText('service-applications-caption', `${meta?.short || 'Заявка'} · ${label}`);
  } else {
    setText('service-applications-caption', 'История и статусы');
  }

  if (state.latestMedcard) {
    const meta = STATUS[state.latestMedcard.status];
    const label = state.latestMedcard.medcardNumber
      ? `№${state.latestMedcard.medcardNumber}`
      : `№${state.latestMedcard.id}`;
    setText('service-medcard-caption', `${meta?.short || 'Заявка'} · ${label}`);
  } else if (state.passports?.length) {
    setText('service-medcard-caption', `Привязать к паспорту №${state.passports[0].passportNumber}`);
  } else {
    setText('service-medcard-caption', 'Сначала получите паспорт');
  }

  if (state.latestDriver) {
    const meta = STATUS[state.latestDriver.status];
    setText('service-driver-caption', `${meta?.short || 'Заявка'} · №${state.latestDriver.id}`);
  } else if (state.passports?.length && state.medcards?.length) {
    setText('service-driver-caption', 'Паспорт и медкарта есть');
  } else {
    setText('service-driver-caption', 'Нужны паспорт и медкарта');
  }

  const latestBusiness = state.applications.find((item) => item.kind === 'business');
  if (latestBusiness) {
    const meta = STATUS[latestBusiness.status];
    setText('service-business-caption', `${meta?.short || 'Заявка'} · №${latestBusiness.id}`);
  } else if (state.passports?.length && state.medcards?.length) {
    setText('service-business-caption', 'Паспорт и медкарта есть');
  } else {
    setText('service-business-caption', 'Регистрация бизнеса');
  }

  const latestFaction = state.applications.find((item) => item.kind === 'faction');
  if (latestFaction) {
    const meta = STATUS[latestFaction.status];
    setText('service-faction-caption', `${meta?.short || 'Заявка'} · №${latestFaction.id}`);
  } else if (state.passports?.length && state.medcards?.length) {
    setText('service-faction-caption', 'Паспорт и медкарта есть');
  } else {
    setText('service-faction-caption', 'Регистрация фракции');
  }

  const latestPhone = state.applications.find((item) => item.kind === 'phone');
  if (latestPhone) {
    const meta = STATUS[latestPhone.status];
    setText('service-phone-caption', `${meta?.short || 'Заявка'} · №${latestPhone.id}`);
  } else if (state.passports?.length) {
    setText('service-phone-caption', 'Паспорт есть');
  } else {
    setText('service-phone-caption', 'Личный номер');
  }

  refs.homeStatus.replaceChildren(buildStatusCard());

  const extra = [];
  if (state.user.isAdmin && state.adminStats?.pending > 0) {
    const count = state.adminStats.pending;
    extra.push(
      el(
        'button',
        {
          class: 'info-strip info-strip--button',
          type: 'button',
          onClick: () => navigate('admin'),
        },
        icon('shield'),
        el('span', {
          text: `На проверке ${count} ${pluralRu(count, ['анкета', 'анкеты', 'анкет'])}`,
        }),
        icon('chevron'),
      ),
    );
  }

  const announcement = state.appConfig.announcement;
  if (announcement?.title) {
    extra.push(
      el(
        'div',
        { class: 'announcement' },
        el('div', { class: 'announcement-icon' }, icon('sparkle')),
        el(
          'div',
          { class: 'announcement-content' },
          el('h3', { text: announcement.title }),
          announcement.text ? el('p', { text: announcement.text }) : null,
          announcement.date
            ? el('div', { class: 'announcement-date', text: announcement.date })
            : null,
        ),
      ),
    );
  }

  extra.push(
    el(
      'div',
      { class: 'info-strip' },
      icon('info'),
      el('span', { text: 'Ответ администрации придёт сюда, в чат с ботом.' }),
    ),
  );

  refs.homeExtra.replaceChildren(...extra);
}

function buildStatusCard() {
  const application = state.latest;

  if (!application) {
    const card = el('div', { class: 'status-card' });
    card.append(
      el(
        'div',
        { class: 'status-top' },
        el(
          'div',
          {},
          el('div', { class: 'status-kicker', text: 'Статус анкеты' }),
          el('h3', { class: 'status-title', text: 'Анкета ещё не подана' }),
        ),
        statusBadge(null),
      ),
      el('p', {
        class: 'status-sub',
        text: 'Заполните анкету участника — это займёт несколько минут.',
      }),
      el(
        'div',
        { class: 'status-actions' },
        actionButton('Заполнить анкету', 'btn-primary', 'edit', () => navigate('form')),
      ),
    );
    return card;
  }

  const meta = STATUS[application.status] || STATUS.pending;
  const card = el('div', { class: `status-card status-card--${application.status}` });

  let subtitle = `Отправлена ${formatDate(application.createdAt)}`;
  if (application.reviewedAt) subtitle += ` · проверена ${formatDate(application.reviewedAt)}`;

  card.append(
    el(
      'div',
      { class: 'status-top' },
      el(
        'div',
        {},
        el('div', { class: 'status-kicker', text: 'Статус анкеты' }),
        el('h3', {
          class: 'status-title',
          text: application.passportNumber
            ? `Паспорт №${application.passportNumber}`
            : `Анкета №${application.id}`,
        }),
      ),
      statusBadge(application.status),
    ),
    el('p', { class: 'status-sub', text: subtitle }),
    buildTimeline(application.status),
    commentBox(application),
  );

  const actions = el('div', { class: 'status-actions' });
  if (application.status === 'rejected') {
    actions.append(
      actionButton('Исправить анкету', 'btn-primary', 'edit', () => navigate('form')),
      actionButton('Посмотреть', 'btn-ghost', 'doc', () =>
        openApplication(application.id, 'user'),
      ),
    );
  } else {
    actions.append(
      actionButton(
        application.status === 'pending' ? 'Подробнее' : 'Открыть заявку',
        application.status === 'pending' ? 'btn-secondary' : 'btn-primary',
        meta.icon,
        () => openApplication(application.id, 'user'),
      ),
    );
  }
  card.append(actions);
  return card;
}

function applicationTitle(application) {
  const kind = application.kind || 'passport';
  if (kind === 'medcard') {
    return application.medcardNumber
      ? `Медкарта №${application.medcardNumber}`
      : `Медкарта · заявка №${application.id}`;
  }
  if (kind === 'driver') return `Права · заявка №${application.id}`;
  if (kind === 'business') return `Бизнес · заявка №${application.id}`;
  if (kind === 'faction') return `Фракция · заявка №${application.id}`;
  if (kind === 'phone') return `Номер · заявка №${application.id}`;
  return application.passportNumber
    ? `Паспорт №${application.passportNumber}`
    : `Анкета №${application.id}`;
}

function applicationKind(application) {
  const kind = application.kind || 'passport';
  if (kind === 'medcard') return 'Медкарта';
  if (kind === 'driver') return 'Права';
  if (kind === 'business') return 'Бизнес';
  if (kind === 'faction') return 'Фракция';
  if (kind === 'phone') return 'Номер';
  return application.passportNumber ? 'Паспорт' : 'Анкета';
}

function renderApplications() {
  if (!refs.applicationsList) return;
  const list = state.applications;
  const count = list.length;
  const pending = list.filter((application) => application.status === 'pending').length;

  if (refs.applicationsSubtitle) {
    refs.applicationsSubtitle.textContent = count
      ? `Всего: ${count} · на рассмотрении: ${pending}`
      : 'Здесь появятся отправленные анкеты.';
  }

  if (count === 0) {
    refs.applicationsList.replaceChildren(
      emptyState({
        iconName: 'folder',
        title: 'Заявок пока нет',
        text: 'Заполните анкету на паспорт — номер паспорта понадобится для медкарты.',
        action: {
          label: 'Заполнить анкету',
          onClick: () => navigate('form', { kind: 'passport' }),
        },
      }),
    );
    return;
  }

  const cards = list.map((application) => {
    const meta = STATUS[application.status] || STATUS.pending;
    return el(
      'button',
      {
        class: `app-card app-card--${application.status}`,
        type: 'button',
        onClick: () => openApplication(application.id, 'user'),
      },
      el('span', { class: 'app-icon' }, icon(meta.icon)),
      el(
        'span',
        { class: 'app-info' },
        el('span', { class: 'app-title', text: applicationTitle(application) }),
        el(
          'span',
          { class: 'app-meta' },
          `${formatShortDate(application.createdAt)} · `,
          statusBadge(application.status),
        ),
      ),
      icon('chevron', 'app-chevron'),
    );
  });

  refs.applicationsList.replaceChildren(...cards);
}

function renderForm() {
  if (!state.form) return;
  setText('form-title', state.form.title);
  setText('form-desc', state.form.description || '');
  if (refs.formSubmit) refs.formSubmit.textContent = state.form.submitLabel;

  const blocked =
    (Number(state.pending?.[state.formKind]) || 0) >= (state.form?.maxPending || state.maxPending);
  if (blocked) {
    refs.anketaForm.hidden = true;
    refs.formBlocked.hidden = false;
    refs.formBlocked.replaceChildren(buildBlockedPanel());
    return;
  }

  refs.formBlocked.hidden = true;
  refs.formBlocked.replaceChildren();
  refs.anketaForm.hidden = false;

  if (state.formNeedsRender) {
    buildFormFields();
    state.formNeedsRender = false;
  }
}

function buildBlockedPanel() {
  const pending = state.applications.find(
    (application) => application.kind === state.formKind && application.status === 'pending',
  );
  const panel = el('div', { class: 'blocked-panel' });
  panel.append(
    el(
      'div',
      { class: 'empty' },
      el('div', { class: 'empty-icon' }, icon('clock')),
      el('h3', {
        text:
          state.formKind === 'medcard'
            ? 'Заявка на медкарту уже на рассмотрении'
            : state.formKind === 'driver'
              ? 'Заявка на права уже на рассмотрении'
              : state.formKind === 'business'
                ? 'Заявка на бизнес уже на рассмотрении'
                : state.formKind === 'faction'
                  ? 'Заявка на фракцию уже на рассмотрении'
                  : state.formKind === 'phone'
                    ? 'Заявка на номер уже на рассмотрении'
                    : 'Анкета уже на рассмотрении',
      }),
      el('p', {
        text: 'Мы получили вашу заявку. Дождитесь ответа администрации — он придёт в чат с ботом.',
      }),
      el(
        'div',
        { class: 'empty-actions' },
        el('button', {
          class: 'btn btn-primary btn-sm',
          type: 'button',
          text: 'Мои заявки',
          onClick: () => navigate('applications'),
        }),
      ),
    ),
  );
  if (pending) {
    panel.append(
      el(
        'div',
        { class: 'pending-note' },
        icon('info'),
        el('span', {
          text: `Заявка №${pending.id} отправлена ${formatDate(pending.createdAt)}. Проверка обычно занимает до 24 часов.`,
        }),
      ),
    );
  }
  return panel;
}

function collectDraft() {
  const draft = {};
  if (!state.form) return draft;

  for (const field of state.form.fields) {
    if (field.type === 'photo') {
      const upload = state.uploads.get(field.id);
      if (upload) draft[field.id] = { upload };
      continue;
    }
    if (field.type === 'map') {
      const point = state.mapPoints.get(field.id);
      if (point) draft[field.id] = { point };
      continue;
    }
    if (field.type === 'multiselect') {
      const picked = state.fieldMap.get(field.id)?.querySelectorAll('.chip.active') || [];
      if (picked.length) draft[field.id] = [...picked].map((chip) => chip.dataset.value);
      continue;
    }

    const control = getControl(field.id);
    if (!control) continue;
    if (field.type === 'checkbox') {
      if (control.checked) draft[field.id] = true;
      continue;
    }
    if (control.value) draft[field.id] = control.value;
  }

  return draft;
}

function buildFormFields() {
  if (!state.form || !refs.formFields) return;
  const draft = state.formDrafts[state.formKind] || {};

  // Фото и точка на карте хранятся в общих Map — переносим их до отрисовки,
  // чтобы превью сразу собралось с сохранённым значением.
  for (const field of state.form.fields) {
    const value = draft[field.id];
    if (field.type === 'photo' && value?.upload) state.uploads.set(field.id, value.upload);
    if (field.type === 'map' && value?.point) state.mapPoints.set(field.id, value.point);
  }

  state.fieldMap.clear();
  const nodes = state.form.fields.map((field) => buildField(field));
  refs.formFields.replaceChildren(...nodes);

  for (const field of state.form.fields) {
    const value = draft[field.id];
    if (value === undefined) continue;
    if (field.type === 'photo' || field.type === 'map') continue;

    if (field.type === 'multiselect') {
      const chips = state.fieldMap.get(field.id)?.querySelectorAll('.chip') || [];
      for (const chip of chips) {
        if (Array.isArray(value) && value.includes(chip.dataset.value)) {
          chip.classList.add('active');
          chip.setAttribute('aria-pressed', 'true');
        }
      }
      continue;
    }

    const control = getControl(field.id);
    if (!control) continue;
    if (field.type === 'checkbox') control.checked = value === true;
    else control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function buildField(field) {
  const wrapper = el('div', { class: 'field', dataset: { field: field.id } });
  state.fieldMap.set(field.id, wrapper);

  const controlId = `field-${field.id}`;
  const helpId = `help-${field.id}`;
  const errorId = `error-${field.id}`;
  const describedBy = `${field.help ? `${helpId} ` : ''}${errorId}`.trim();
  let control = null;
  let counter = null;

  if (field.type === 'checkbox') {
    control = el('input', {
      class: 'checkbox-input',
      type: 'checkbox',
      id: controlId,
      name: field.id,
      required: field.required,
      'aria-describedby': describedBy,
    });
    wrapper.append(
      el(
        'label',
        { class: 'checkbox-field', for: controlId },
        control,
        el(
          'span',
          { class: 'checkbox-label' },
          field.label,
          field.required ? el('span', { class: 'req', text: ' *' }) : null,
        ),
      ),
    );
    if (field.help) {
      wrapper.append(el('p', { class: 'field-help', id: helpId, text: field.help }));
    }
  } else {
    // У фото реальный контрол — это файловый input (field-photo-file),
    // у карты контрола нет вовсе, поэтому for не ставим.
    const labelFor =
      field.type === 'photo' ? `${controlId}-file` : field.type === 'map' ? null : controlId;
    wrapper.append(
      el(
        'label',
        { class: 'field-label', for: labelFor },
        field.label,
        field.required ? el('span', { class: 'req', text: ' *' }) : null,
      ),
    );
    if (field.help) {
      wrapper.append(el('p', { class: 'field-help', id: helpId, text: field.help }));
    }

    const baseAttrs = {
      id: controlId,
      name: field.id,
      required: field.required,
      'aria-describedby': describedBy,
    };

    if (field.type === 'textarea') {
      control = el('textarea', {
        ...baseAttrs,
        class: 'textarea',
        rows: 4,
        placeholder: field.placeholder || '',
        maxlength: field.maxLength,
      });
      wrapper.append(control);
      counter = el('span', {
        class: 'field-counter',
        text: `0 / ${field.maxLength}`,
      });
      wrapper.append(counter);
    } else if (field.type === 'select') {
      const select = el(
        'select',
        { ...baseAttrs, class: 'select' },
        el('option', {
          value: '',
          text: 'Выберите вариант',
          disabled: true,
          selected: true,
        }),
        field.options.map((option) => el('option', { value: option.value, text: option.label })),
      );
      control = select;
      wrapper.append(
        el('span', { class: 'select-wrap' }, select, icon('chevron', 'select-chevron')),
      );
    } else if (field.type === 'date') {
      control = el('input', {
        ...baseAttrs,
        class: 'input',
        type: 'date',
        min: field.min || undefined,
        max: field.maxToday ? todayIso() : field.max || undefined,
      });
      wrapper.append(control);
    } else if (field.type === 'photo') {
      wrapper.append(buildPhotoField(field, controlId));
    } else if (field.type === 'passport' || field.type === 'medcard') {
      const isMedcard = field.type === 'medcard';
      const known = (isMedcard ? state.medcards : state.passports) || [];
      const numberKey = isMedcard ? 'medcardNumber' : 'passportNumber';
      control = el('input', {
        ...baseAttrs,
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'off',
        placeholder: field.placeholder || 'Например, 1',
        maxlength: 7,
      });
      if (known.length === 1) control.value = String(known[0][numberKey]);
      wrapper.append(control);
      if (known.length > 0) {
        wrapper.append(
          el('p', {
            class: 'field-help',
            text: `${isMedcard ? 'Ваша медкарта' : 'Ваш паспорт'}: ${known
              .map((item) => `№${item[numberKey]}`)
              .join(', ')}`,
          }),
        );
      }
    } else if (field.type === 'multiselect') {
      const chips = el('div', {
        class: 'chips chips--wrap',
        role: 'group',
        'aria-describedby': describedBy,
      });
      for (const option of field.options) {
        const chip = el('button', {
          class: 'chip',
          type: 'button',
          'aria-pressed': 'false',
          'data-value': option.value,
          text: option.label,
        });
        chip.addEventListener('click', () => {
          const active = chip.classList.toggle('active');
          chip.setAttribute('aria-pressed', active ? 'true' : 'false');
          state.formDirty = true;
          setFieldError(field.id, '');
        });
        chips.append(chip);
      }
      wrapper.append(chips);
    } else if (field.type === 'map') {
      wrapper.append(buildMapField(field));
    } else if (field.type === 'number') {
      control = el('input', {
        ...baseAttrs,
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'off',
        placeholder: field.placeholder || '',
        maxlength: String(field.max).length + 1,
      });
      wrapper.append(control);
    } else {
      control = el('input', {
        ...baseAttrs,
        class: 'input',
        type: 'text',
        autocomplete: 'off',
        placeholder: field.placeholder || '',
        maxlength: field.maxLength,
      });
      wrapper.append(control);
    }
  }

  const errorNode = el('span', {
    class: 'field-error',
    id: errorId,
    hidden: true,
  });
  wrapper.append(errorNode);

  const updateCounter = () => {
    if (counter && control) counter.textContent = `${control.value.length} / ${field.maxLength}`;
  };

  const onInput = () => {
    state.formDirty = true;
    setFieldError(field.id, '');
    updateCounter();
  };

  if (control) {
    control.addEventListener('input', onInput);
    control.addEventListener('change', onInput);
    if (counter) updateCounter();
  }

  return wrapper;
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function todayIso() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatIsoDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return match ? `${match[3]}.${match[2]}.${match[1]}` : String(iso || '');
}

function buildPhotoField(field, controlId) {
  const preview = el('div', { class: 'photo-preview' });
  const image = el('img', { class: 'photo-image', alt: 'Фото персонажа', hidden: true });
  const placeholder = el(
    'div',
    { class: 'photo-placeholder' },
    icon('user'),
    el('span', {
      text: `Портрет ${field.aspect || '3:4'}, до ${field.maxSizeMb || 5} МБ`,
    }),
  );
  preview.append(image, placeholder);

  const status = el('p', { class: 'photo-status', hidden: true });
  const fileInput = el('input', {
    type: 'file',
    id: `${controlId}-file`,
    class: 'sr-only',
    accept: 'image/jpeg,image/png,image/webp',
  });
  const pickLabel = el('span', { text: 'Выбрать фото' });
  const pick = el(
    'button',
    { class: 'btn btn-secondary btn-block', type: 'button' },
    icon('edit'),
    pickLabel,
  );
  const remove = el('button', {
    class: 'btn btn-ghost btn-sm',
    type: 'button',
    text: 'Удалить фото',
    hidden: true,
  });

  const applyPreview = (src) => {
    if (src) image.src = src;
    else image.removeAttribute('src');
    image.hidden = !src;
    placeholder.hidden = Boolean(src);
    remove.hidden = !src;
    pickLabel.textContent = src ? 'Заменить фото' : 'Выбрать фото';
  };

  const saved = state.uploads.get(field.id);
  if (saved?.preview) applyPreview(saved.preview);

  pick.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    pick.disabled = true;
    setFieldError(field.id, '');
    status.hidden = false;
    status.textContent = 'Готовим фото…';
    try {
      const prepared = await prepareImage(file, field);
      status.textContent = 'Загружаем фото…';
      const upload = await api('/api/uploads', {
        method: 'POST',
        body: JSON.stringify({ dataUrl: prepared.dataUrl }),
      });
      state.uploads.set(field.id, { id: upload.id, preview: prepared.dataUrl });
      state.formDirty = true;
      applyPreview(prepared.dataUrl);
      status.hidden = true;
      haptic('success');
      toast('Фото прикреплено.', 'success');
    } catch (error) {
      status.hidden = true;
      const message = error?.message || 'Не удалось загрузить фото.';
      setFieldError(field.id, message);
      toast(message, 'error');
    } finally {
      pick.disabled = false;
      fileInput.value = '';
    }
  });

  remove.addEventListener('click', () => {
    state.uploads.delete(field.id);
    state.formDirty = true;
    applyPreview('');
    setFieldError(field.id, '');
    haptic('light');
  });

  return el('div', { class: 'photo-field' }, preview, status, fileInput, pick, remove);
}

async function prepareImage(file, field = {}) {
  if (!IMAGE_TYPES.has(file.type)) {
    throw new Error('Подходит только JPEG, PNG или WebP.');
  }
  const maxMb = Math.min(Math.max(Number(field.maxSizeMb) || 5, 1), 10);

  let source;
  try {
    source = await createImageBitmap(file);
  } catch {
    source = await loadImageElement(file);
  }

  const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(source, 0, 0, width, height);
  if (typeof source.close === 'function') source.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const bytes = Math.round((dataUrl.length * 3) / 4);
  if (bytes > maxMb * 1024 * 1024) {
    throw new Error(`Фото больше ${maxMb} МБ — выберите поменьше.`);
  }
  return { dataUrl, width, height };
}

function loadImageElement(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать фото.'));
    };
    image.src = url;
  });
}

async function apiBlob(path) {
  const headers = {};
  if (tg?.initData) headers['X-Telegram-Init-Data'] = tg.initData;
  else headers['X-Dev-User'] = state.devRole;

  const response = await fetch(path, { headers });
  if (!response.ok) throw new Error('Фото недоступно.');
  return URL.createObjectURL(await response.blob());
}

function answerPhoto(uploadId) {
  const image = el('img', { class: 'answer-photo', alt: 'Фото персонажа' });
  apiBlob(`/api/uploads/${encodeURIComponent(uploadId)}`)
    .then((url) => {
      image.src = url;
    })
    .catch(() => {
      image.replaceWith(el('div', { class: 'answer-value', text: 'Фото недоступно' }));
    });
  return image;
}

const LEAFLET_VERSION = '1.9.4';
let leafletPromise = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;

  leafletPromise = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css`;
    document.head.append(link);

    const script = document.createElement('script');
    script.src = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.js`;
    script.async = true;
    script.onload = () =>
      window.L ? resolve(window.L) : reject(new Error('Библиотека карт не загрузилась'));
    script.onerror = () => reject(new Error('Нет доступа к карте'));
    document.head.append(script);
  });

  return leafletPromise;
}

function buildMapField(field) {
  return field.image ? buildImageMapField(field) : buildLeafletMapField(field);
}

function buildImageMapField(field) {
  const viewport = el('div', { class: 'map-viewport' });
  const image = el('img', {
    class: 'map-image',
    src: field.image,
    alt: 'Карта',
    draggable: 'false',
  });
  const stage = el('div', { class: 'map-stage' }, image);
  const pin = el('span', { class: 'map-pin', hidden: true });
  viewport.append(stage, pin);

  const hint = el('p', { class: 'field-help', text: 'Точка не выбрана' });
  const tools = el(
    'div',
    { class: 'map-tools' },
    el('button', { class: 'map-zoom', type: 'button', 'aria-label': 'Приблизить', text: '+' }),
    el('button', { class: 'map-zoom', type: 'button', 'aria-label': 'Отдалить', text: '−' }),
  );
  const reset = el('button', {
    class: 'btn btn-ghost btn-sm',
    type: 'button',
    text: 'Сбросить точку',
    hidden: true,
  });
  const container = el('div', { class: 'map-box' }, viewport, tools, hint, reset);

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 4;
  let zoom = 1;
  let tx = 0;
  let ty = 0;

  const size = () => ({
    width: viewport.clientWidth || 1,
    height: viewport.clientHeight || 1,
    rect: viewport.getBoundingClientRect(),
  });

  const clampPan = () => {
    const { width, height } = size();
    if (zoom <= 1.001) {
      tx = 0;
      ty = 0;
      return;
    }
    tx = Math.min(0, Math.max(width - width * zoom, tx));
    ty = Math.min(0, Math.max(height - height * zoom, ty));
  };

  const paint = () => {
    clampPan();
    stage.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    viewport.style.touchAction = zoom > 1.001 ? 'none' : 'pan-y';

    const point = state.mapPoints.get(field.id);
    if (point && typeof point.x === 'number') {
      const { width, height } = size();
      pin.style.left = `${(point.x / 100) * width * zoom + tx}px`;
      pin.style.top = `${(point.y / 100) * height * zoom + ty}px`;
    }
  };

  const setPoint = (x, y) => {
    const cx = Math.min(100, Math.max(0, x));
    const cy = Math.min(100, Math.max(0, y));
    state.mapPoints.set(field.id, { x: cx, y: cy });
    pin.hidden = false;
    reset.hidden = false;
    hint.textContent = `Точка: ${cx.toFixed(1)}% × ${cy.toFixed(1)}%`;
    state.formDirty = true;
    setFieldError(field.id, '');
    paint();
  };

  const zoomTo = (nextZoom, focalClientX, focalClientY) => {
    const { width, height, rect } = size();
    const px = typeof focalClientX === 'number' ? focalClientX - rect.left : width / 2;
    const py = typeof focalClientY === 'number' ? focalClientY - rect.top : height / 2;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
    const imageX = (px - tx) / zoom;
    const imageY = (py - ty) / zoom;
    zoom = next;
    tx = px - imageX * zoom;
    ty = py - imageY * zoom;
    paint();
  };

  const placeAt = (clientX, clientY) => {
    const { width, height, rect } = size();
    const x = ((clientX - rect.left - tx) / zoom / width) * 100;
    const y = ((clientY - rect.top - ty) / zoom / height) * 100;
    if (x < -0.5 || x > 100.5 || y < -0.5 || y > 100.5) return;
    setPoint(x, y);
  };

  viewport.__place = (x, y) => setPoint(x, y);
  viewport.__setZoom = (next) => zoomTo(next);

  // --- жесты: тап ставит точку, пинч/колесо/кнопки — масштаб, перетаскивание при зуме ---
  const pointers = new Map();
  let dragStart = null;
  let pinchStart = null;
  let moved = false;

  viewport.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    moved = false;
    if (pointers.size === 1) {
      dragStart = { x: event.clientX, y: event.clientY, tx, ty };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom, tx, ty };
      dragStart = null;
    }
  });

  viewport.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size >= 2 && pinchStart) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinchStart.zoom * (dist / pinchStart.dist)));
      tx = pinchStart.tx;
      ty = pinchStart.ty;
      moved = true;
      paint();
      return;
    }

    if (pointers.size === 1 && dragStart) {
      const dx = event.clientX - dragStart.x;
      const dy = event.clientY - dragStart.y;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
      if (zoom > 1.001 && moved) {
        tx = dragStart.tx + dx;
        ty = dragStart.ty + dy;
        paint();
      }
    }
  });

  const endPointer = (event) => {
    if (!pointers.has(event.pointerId)) return;
    const singleTap = pointers.size === 1 && !moved && !pinchStart;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) dragStart = null;
    if (singleTap) placeAt(event.clientX, event.clientY);
  };

  viewport.addEventListener('pointerup', endPointer);
  viewport.addEventListener('pointercancel', endPointer);

  viewport.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomTo(zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), event.clientX, event.clientY);
    },
    { passive: false },
  );

  viewport.addEventListener('dblclick', (event) => {
    event.preventDefault();
    zoomTo(zoom > 1.05 ? 1 : 2, event.clientX, event.clientY);
  });

  const [zoomIn, zoomOut] = [...tools.children];
  zoomIn.addEventListener('click', () => zoomTo(zoom * 1.5));
  zoomOut.addEventListener('click', () => zoomTo(zoom / 1.5));

  reset.addEventListener('click', () => {
    state.mapPoints.delete(field.id);
    pin.hidden = true;
    reset.hidden = true;
    hint.textContent = 'Точка не выбрана';
    state.formDirty = true;
  });

  const syncAspect = () => {
    if (image.naturalWidth && image.naturalHeight) {
      viewport.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
    }
    paint();
  };
  if (image.complete) syncAspect();
  image.addEventListener('load', syncAspect);

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => paint()).observe(viewport);
  }

  const saved = state.mapPoints.get(field.id);
  if (saved && typeof saved.x === 'number') setPoint(saved.x, saved.y);

  return container;
}

function buildLeafletMapField(field) {
  const canvas = el('div', { class: 'map-canvas' });
  const hint = el('p', { class: 'field-help', text: 'Точка не выбрана' });
  const reset = el('button', {
    class: 'btn btn-ghost btn-sm',
    type: 'button',
    text: 'Сбросить точку',
    hidden: true,
  });
  const container = el('div', { class: 'map-box' }, canvas, hint, reset);

  reset.addEventListener('click', () => {
    state.mapPoints.delete(field.id);
    hint.textContent = 'Точка не выбрана';
    reset.hidden = true;
    state.formDirty = true;
    if (canvas.__map && canvas.__marker) {
      canvas.__map.removeLayer(canvas.__marker);
      canvas.__marker = null;
    }
  });

  loadLeaflet()
    .then((L) => {
      const map = L.map(canvas, { center: [55.7558, 37.6173], zoom: 12 });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap',
      }).addTo(map);

      canvas.__map = map;
      let marker = null;

      const place = (lat, lng) => {
        if (marker) marker.setLatLng([lat, lng]);
        else marker = L.marker([lat, lng]).addTo(map);
        canvas.__marker = marker;
        state.mapPoints.set(field.id, { lat, lng });
        hint.textContent = `Точка: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        reset.hidden = false;
        state.formDirty = true;
        setFieldError(field.id, '');
      };

      canvas.__place = place;
      map.on('click', (event) => place(event.latlng.lat, event.latlng.lng));
      window.setTimeout(() => map.invalidateSize(), 250);
    })
    .catch(() => {
      canvas.remove();
      container.prepend(
        el('p', {
          class: 'field-help',
          text: 'Карта недоступна без интернета — откройте форму ещё раз при связи.',
        }),
      );
    });

  return container;
}

function findMapFieldWithImage() {
  for (const form of Object.values(state.forms || {})) {
    const field = (form.fields || []).find((item) => item.type === 'map' && item.image);
    if (field) return field;
  }
  return null;
}

function mapAnswer(value) {
  const text = String(value || '');
  const wrapper = el('div', { class: 'answer-value', text });

  const percent = /^(\d+(?:[.,]\d+)?)%?\s*,\s*(\d+(?:[.,]\d+)?)%?$/.exec(text.trim());
  if (percent) {
    const field = findMapFieldWithImage();
    if (field) {
      const preview = el('div', { class: 'map-preview' });
      preview.append(
        el('img', { class: 'map-preview-image', src: field.image, alt: 'Карта' }),
        el('span', {
          class: 'map-pin',
          style: `left:${percent[1].replace(',', '.')}%;top:${percent[2].replace(',', '.')}%`,
        }),
      );
      wrapper.append(preview);
    }
    return wrapper;
  }

  const match = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!match) return wrapper;

  const lat = Number(match[1]);
  const lng = Number(match[2]);
  wrapper.append(
    el('button', {
      class: 'map-link',
      type: 'button',
      text: 'Открыть на карте',
      onClick: () =>
        openExternal(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`),
    }),
  );
  return wrapper;
}

function getControl(fieldId) {
  if (!refs.anketaForm?.elements) return null;
  return refs.anketaForm.elements.namedItem(fieldId);
}

function setFieldError(fieldId, message) {
  const wrapper = state.fieldMap.get(fieldId);
  if (!wrapper) return;
  wrapper.classList.toggle('invalid', Boolean(message));
  const errorNode = wrapper.querySelector('.field-error');
  if (errorNode) {
    errorNode.textContent = message || '';
    errorNode.hidden = !message;
  }
  const control = getControl(fieldId);
  if (control) control.setAttribute('aria-invalid', message ? 'true' : 'false');
  const checkLabel = wrapper.querySelector('.checkbox-field');
  if (checkLabel) checkLabel.classList.toggle('invalid', Boolean(message));
}

function clearAllFieldErrors() {
  for (const field of state.form?.fields || []) setFieldError(field.id, '');
}

function validateClient() {
  clearAllFieldErrors();
  const errors = {};

  for (const field of state.form.fields) {
    if (field.type === 'photo') {
      const upload = state.uploads.get(field.id);
      if (field.required && !upload?.id) errors[field.id] = 'Прикрепите фото персонажа';
      continue;
    }

    if (field.type === 'multiselect') {
      const picked = state.fieldMap.get(field.id)?.querySelectorAll('.chip.active') || [];
      if (field.required && picked.length === 0) {
        errors[field.id] = 'Выберите хотя бы один вариант';
      } else if (picked.length > 0 && picked.length < (field.minSelected || 1)) {
        errors[field.id] = `Выберите минимум ${field.minSelected}`;
      }
      continue;
    }

    if (field.type === 'map') {
      if (field.required && !state.mapPoints.get(field.id)) {
        errors[field.id] = 'Отметьте точку на карте';
      }
      continue;
    }

    const control = getControl(field.id);
    if (!control) continue;

    if (field.type === 'checkbox') {
      if (field.required && !control.checked) errors[field.id] = 'Отметьте этот пункт';
      continue;
    }

    const value = String(control.value || '').trim();
    if (!value) {
      if (field.required) errors[field.id] = 'Заполните поле';
      continue;
    }

    if (field.type === 'number') {
      const numeric = Number(value.replace(',', '.'));
      if (!Number.isFinite(numeric)) {
        errors[field.id] = 'Введите число';
      } else if (field.integer && !Number.isInteger(numeric)) {
        errors[field.id] = 'Введите целое число';
      } else if (numeric < field.min || numeric > field.max) {
        errors[field.id] = `Укажите число от ${field.min} до ${field.max}`;
      }
      continue;
    }

    if (field.type === 'passport' || field.type === 'medcard') {
      if (!/^\d{1,6}$/.test(value)) {
        errors[field.id] = `Укажите номер ${field.type === 'medcard' ? 'медкарты' : 'паспорта'} числом`;
      }
      continue;
    }

    if (field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        errors[field.id] = 'Укажите дату рождения';
      } else if (field.maxToday && value > todayIso()) {
        errors[field.id] = 'Дата не может быть в будущем';
      }
      continue;
    }

    if (field.type === 'select') {
      if (!field.options.some((option) => option.value === value)) {
        errors[field.id] = 'Выберите вариант из списка';
      }
      continue;
    }

    if (value.length < field.minLength) {
      errors[field.id] = `Минимум ${field.minLength} символов`;
      continue;
    }
    if (value.length > field.maxLength) {
      errors[field.id] = `Не больше ${field.maxLength} символов`;
    }
  }

  for (const [fieldId, message] of Object.entries(errors)) setFieldError(fieldId, message);

  const firstId = Object.keys(errors)[0];
  if (firstId) {
    const control = getControl(firstId);
    control?.focus({ preventScroll: true });
    state.fieldMap.get(firstId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return errors;
}

function collectAnswers() {
  const answers = {};
  for (const field of state.form.fields) {
    if (field.type === 'photo') {
      answers[field.id] = state.uploads.get(field.id)?.id || '';
      continue;
    }
    if (field.type === 'multiselect') {
      const picked = state.fieldMap.get(field.id)?.querySelectorAll('.chip.active') || [];
      answers[field.id] = [...picked].map((chip) => chip.dataset.value);
      continue;
    }
    if (field.type === 'map') {
      const point = state.mapPoints.get(field.id);
      if (!point) {
        answers[field.id] = '';
      } else if (field.image) {
        answers[field.id] = `${point.x.toFixed(2)}%, ${point.y.toFixed(2)}%`;
      } else {
        answers[field.id] = `${point.lat},${point.lng}`;
      }
      continue;
    }
    const control = getControl(field.id);
    if (!control) continue;
    answers[field.id] = field.type === 'checkbox' ? control.checked : control.value;
  }
  return answers;
}

function setLoading(button, loading) {
  if (!button) return;
  button.classList.toggle('loading', loading);
  button.disabled = loading;
  button.setAttribute('aria-busy', loading ? 'true' : 'false');
}

async function refreshBootstrap() {
  const data = await api('/api/bootstrap');
  applyBootstrap(data);
  renderAll();
  return data;
}

async function handleSubmit(event) {
  event.preventDefault();
  if (state.submitting) return;

  const errors = validateClient();
  if (Object.keys(errors).length > 0) {
    haptic('error');
    toast('Проверьте выделенные поля анкеты.', 'error');
    return;
  }

  state.submitting = true;
  setLoading(refs.formSubmit, true);

  try {
    const response = await api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({ kind: state.formKind, answers: collectAnswers() }),
    });

    state.formDirty = false;
    state.uploads.clear();
    state.mapPoints.clear();
    state.formDrafts[state.formKind] = {};
    state.formNeedsRender = true;
    haptic('success');

    try {
      await refreshBootstrap();
    } catch {
      /* анкета уже отправлена, обновим данные позже */
    }

    showSuccessSheet(response.application);
  } catch (error) {
    haptic('error');
    if (error instanceof ApiError && error.data?.fields) {
      const fields = error.data.fields;
      let firstId = null;
      for (const [fieldId, message] of Object.entries(fields)) {
        if (fieldId === '_form') continue;
        setFieldError(fieldId, String(message));
        if (!firstId) firstId = fieldId;
      }
      if (firstId) {
        getControl(firstId)?.focus({ preventScroll: true });
        state.fieldMap.get(firstId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      toast(error.data.fields._form || 'Проверьте заполнение анкеты.', 'error');
    } else if (error instanceof ApiError && error.data?.code === 'PENDING_EXISTS') {
      toast(error.message, 'error');
      refreshBootstrap().catch(() => {});
    } else {
      toast(error.message || 'Не удалось отправить анкету.', 'error');
    }
  } finally {
    state.submitting = false;
    setLoading(refs.formSubmit, false);
  }
}

function updateAdminVisibility() {
  const isAdmin = Boolean(state.user?.isAdmin);
  if (refs.tabAdmin) refs.tabAdmin.hidden = !isAdmin;
  updateAdminBadge();
}

function updateAdminBadge() {
  if (!refs.adminBadge) return;
  const pending = Number(state.adminStats?.pending) || 0;
  refs.adminBadge.hidden = pending <= 0;
  refs.adminBadge.textContent = pending > 99 ? '99+' : String(pending);
}

function renderAdminStats() {
  if (!refs.adminStats) return;
  if (!state.user?.isAdmin) {
    refs.adminStats.replaceChildren();
    return;
  }
  const stats = state.adminStats || { pending: 0, approved: 0, rejected: 0, total: 0 };
  const items = [
    { key: 'pending', label: 'На проверке', className: 'pending', value: stats.pending },
    { key: 'approved', label: 'Одобрено', className: 'approved', value: stats.approved },
    { key: 'rejected', label: 'Отклонено', className: 'rejected', value: stats.rejected },
  ];
  refs.adminStats.replaceChildren(
    ...items.map((item) =>
      el(
        'div',
        { class: `stat-card stat-card--${item.className}` },
        el('div', { class: 'stat-value', text: String(item.value ?? 0) }),
        el('div', { class: 'stat-label', text: item.label }),
      ),
    ),
  );
  updateAdminBadge();
}

function renderFilters() {
  if (!refs.adminFilters) return;
  if (!state.user?.isAdmin) {
    refs.adminFilters.replaceChildren();
    return;
  }

  const stats = state.adminStats || { pending: 0, approved: 0, rejected: 0, total: 0 };
  const filters = [
    { value: 'pending', label: 'На проверке', count: stats.pending },
    { value: 'approved', label: 'Одобрены', count: stats.approved },
    { value: 'rejected', label: 'Отклонены', count: stats.rejected },
    { value: 'all', label: 'Все', count: stats.total },
  ];

  refs.adminFilters.replaceChildren(
    ...filters.map((filter) => {
      const active = state.adminList.filter === filter.value;
      return el('button', {
        class: `chip${active ? ' active' : ''}`,
        type: 'button',
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        text: filter.count ? `${filter.label} · ${filter.count}` : filter.label,
        onClick: () => {
          if (state.adminList.filter === filter.value) return;
          state.adminList.filter = filter.value;
          renderFilters();
          loadAdmin({ reset: true });
        },
      });
    }),
  );
}

async function loadAdmin({ reset = false } = {}) {
  if (!state.user?.isAdmin) return;
  const list = state.adminList;

  if (reset) {
    list.items = [];
    list.offset = 0;
    list.hasMore = false;
    list.error = '';
  } else if (list.loading || !list.hasMore) {
    return;
  }

  const requestId = ++list.requestId;
  list.loading = true;
  renderAdminList();

  try {
    const params = new URLSearchParams({
      status: list.filter,
      q: list.query,
      limit: '50',
      offset: String(list.offset),
    });
    const data = await api(`/api/admin/applications?${params}`);
    if (requestId !== list.requestId) return;

    list.items = reset ? data.applications : [...list.items, ...data.applications];
    list.offset = list.items.length;
    list.hasMore = Boolean(data.hasMore);
    list.loaded = true;
    list.error = '';
  } catch (error) {
    if (requestId !== list.requestId) return;
    list.error = error.message || 'Не удалось загрузить анкеты.';
    if (list.items.length === 0) toast(list.error, 'error');
  } finally {
    if (requestId === list.requestId) {
      list.loading = false;
      renderAdminList();
    }
  }
}

function adminCard(application) {
  const name = displayName(application.user);
  const username = application.user.username ? `@${application.user.username}` : '';
  const title = application.preview || name;
  const meta = application.preview
    ? [name, username].filter(Boolean).join(' · ')
    : username || `ID ${application.user.id}`;
  const status = STATUS[application.status] || STATUS.pending;

  return el(
    'button',
    {
      class: 'admin-card',
      type: 'button',
      onClick: () => openApplication(application.id, 'admin'),
    },
    el('span', { class: 'admin-avatar', text: initials(name) }),
    el(
      'span',
      { class: 'admin-main' },
      el('span', { class: 'admin-name', text: title }),
      el('span', { class: 'admin-meta', text: meta }),
    ),
    el(
      'span',
      { class: 'admin-side' },
      el('span', { class: `kind-badge kind-badge--${application.kind || 'passport'}`, text: applicationKind(application) }),
      statusBadge(application.status, status.short),
      el('time', { text: formatShortDate(application.createdAt) }),
    ),
  );
}

function renderAdminList() {
  if (!refs.adminList) return;
  if (!state.user?.isAdmin) {
    refs.adminList.replaceChildren();
    return;
  }

  const list = state.adminList;
  const more = refs.adminMore;

  if (list.loading && list.items.length === 0) {
    refs.adminList.replaceChildren(
      el('div', { class: 'skeleton skeleton-row' }),
      el('div', { class: 'skeleton skeleton-row' }),
      el('div', { class: 'skeleton skeleton-row' }),
    );
    if (more) more.hidden = true;
    return;
  }

  if (list.items.length === 0) {
    let title = 'Анкет пока нет';
    let text = 'Здесь появятся заявки участников.';
    let action = null;

    if (list.error) {
      title = 'Не удалось загрузить';
      text = list.error;
      action = { label: 'Повторить', onClick: () => loadAdmin({ reset: true }) };
    } else if (list.query) {
      title = 'Ничего не найдено';
      text = 'Попробуйте изменить запрос или сбросить фильтр.';
      action = { label: 'Сбросить поиск', onClick: resetAdminSearch };
    } else if (list.filter === 'pending') {
      title = 'Все анкеты проверены';
      text = 'Новые заявки появятся здесь автоматически.';
      if (state.adminStats?.total > 0) {
        action = {
          label: 'Показать все',
          onClick: () => {
            state.adminList.filter = 'all';
            renderFilters();
            loadAdmin({ reset: true });
          },
        };
      }
    } else {
      title = 'В этом разделе пусто';
      text = 'Попробуйте другой фильтр.';
      action = {
        label: 'На проверку',
        onClick: () => {
          state.adminList.filter = 'pending';
          renderFilters();
          loadAdmin({ reset: true });
        },
      };
    }

    refs.adminList.replaceChildren(
      emptyState({ iconName: list.error ? 'alert' : 'check', title, text, action }),
    );
    if (more) more.hidden = true;
    return;
  }

  refs.adminList.replaceChildren(
    ...list.items.map((application) => adminCard(application)),
  );
  if (more) {
    more.hidden = !list.hasMore;
    more.disabled = list.loading;
    more.classList.toggle('loading', list.loading);
  }
}

function resetAdminSearch() {
  if (refs.adminSearch) refs.adminSearch.value = '';
  if (refs.adminSearchClear) refs.adminSearchClear.hidden = true;
  state.adminList.query = '';
  loadAdmin({ reset: true });
}

function renderProfile() {
  if (!state.user || !state.appConfig) return;
  const user = state.user;
  const name = displayName(user);
  const avatar = el('div', { class: 'profile-avatar', text: initials(name) });
  const badges = el(
    'div',
    { class: 'profile-badges' },
    state.latest
      ? statusBadge(state.latest.status, STATUS[state.latest.status]?.short)
      : statusBadge(null, 'Нет анкеты'),
    user.isAdmin
      ? el(
          'span',
          { class: 'status-badge status-badge--admin' },
          icon('shield'),
          'Админ',
        )
      : null,
  );
  const info = el(
    'div',
    { class: 'profile-info' },
    el('div', { class: 'profile-name', text: name }),
    el('div', {
      class: 'profile-username',
      text: user.username ? `@${user.username}` : 'Без username',
    }),
    el('div', { class: 'profile-id', text: `Telegram ID: ${user.id}` }),
    badges,
  );

  refs.profileCard.replaceChildren(avatar, info);

  const menuItems = [];
  if (state.appConfig.channelUrl) {
    menuItems.push(
      menuItem('send', 'Канал проекта', 'Новости и объявления', () =>
        openExternal(state.appConfig.channelUrl),
      ),
    );
  }
  if (menuItems.length > 0) {
    refs.profileMenu.hidden = false;
    refs.profileMenu.replaceChildren(...menuItems);
  } else {
    refs.profileMenu.hidden = true;
    refs.profileMenu.replaceChildren();
  }

  if (state.user.devMode) {
    refs.profileDev.hidden = false;
    const switchRow = el(
      'div',
      { class: 'dev-switch' },
      el('button', {
        class: `dev-option${state.devRole === 'user' ? ' active' : ''}`,
        type: 'button',
        text: 'Игрок',
        onClick: () => switchDevRole('user'),
      }),
      el('button', {
        class: `dev-option${state.devRole === 'admin' ? ' active' : ''}`,
        type: 'button',
        text: 'Админ',
        onClick: () => switchDevRole('admin'),
      }),
    );
    refs.profileDev.replaceChildren(
      el('h3', { class: 'dev-title', text: 'Режим предпросмотра' }),
      el('p', {
        class: 'dev-text',
        text: 'Переключите роль, чтобы проверить внешний вид и админ-панель.',
      }),
      switchRow,
    );
  } else {
    refs.profileDev.hidden = true;
    refs.profileDev.replaceChildren();
  }

  if (refs.profileDisclaimer) {
    refs.profileDisclaimer.textContent = state.appConfig.disclaimer || '';
  }
}

function menuItem(iconName, title, subtitle, onClick) {
  return el(
    'button',
    { class: 'menu-item', type: 'button', onClick },
    el('span', { class: 'menu-icon' }, icon(iconName)),
    el(
      'span',
      { class: 'menu-text' },
      el('strong', { text: title }),
      el('small', { text: subtitle }),
    ),
    icon('chevron', 'menu-chevron'),
  );
}

function openSupport() {
  const url = state.appConfig?.supportUrl;
  if (!url) {
    toast('Администратор ещё не указал ссылку на поддержку.', 'error');
    return;
  }
  openExternal(url);
}

function switchDevRole(role) {
  safeSessionSet('dev-role', role);
  const url = new URL(window.location.href);
  url.searchParams.delete('demo');
  window.location.href = url.pathname + url.search + url.hash;
}

function renderRules() {
  const rules = state.appConfig?.rules;
  if (!rules) return;
  if (refs.rulesTitle) refs.rulesTitle.textContent = rules.title || 'Правила проекта';
  if (refs.rulesUpdated) {
    refs.rulesUpdated.textContent = rules.updated ? `Обновлено: ${rules.updated}` : '';
  }

  const card = el('div', { class: 'card rules-card' });
  if (rules.intro) card.append(el('p', { class: 'rules-intro', text: rules.intro }));
  for (const section of rules.sections || []) {
    card.append(
      el(
        'section',
        { class: 'rule-section' },
        el('h3', { text: section.title }),
        el('p', { text: section.text }),
      ),
    );
  }
  if (!card.children.length) {
    card.append(el('p', { class: 'rules-intro', text: 'Правила пока не заполнены.' }));
  }
  refs.rulesContent.replaceChildren(card);
}

let sheetCtx = null;
let sheetToken = 0;

function handleSheetKeydown(event) {
  if (!sheetCtx) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSheet();
    return;
  }
  if (event.key !== 'Tab') return;

  const focusables = [
    ...sheetCtx.sheet.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((node) => node.offsetParent !== null || node === document.activeElement);

  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (event.shiftKey) {
    if (document.activeElement === first || !sheetCtx.sheet.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !sheetCtx.sheet.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
}

function openSheet({ title, subtitle = '', body = null, footer = null, onClose = null }) {
  closeSheet();
  const token = ++sheetToken;
  const trigger = document.activeElement;
  const previousOverflow = document.body.style.overflow;

  const titleEl = el('h2', { class: 'sheet-title', id: 'sheet-title', text: title });
  const subtitleEl = el('p', { class: 'sheet-sub', text: subtitle });
  subtitleEl.hidden = !subtitle;
  const closeButton = el(
    'button',
    { class: 'sheet-close', type: 'button', 'aria-label': 'Закрыть' },
    icon('x'),
  );
  const head = el(
    'div',
    { class: 'sheet-head' },
    el('div', { class: 'sheet-heading' }, titleEl, subtitleEl),
    closeButton,
  );
  const bodyEl = el('div', { class: 'sheet-body' });
  const footerEl = el('div', { class: 'sheet-footer' });
  footerEl.hidden = true;

  const sheet = el(
    'section',
    {
      class: 'sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'sheet-title',
    },
    el('div', { class: 'sheet-grabber' }),
    head,
    bodyEl,
    footerEl,
  );
  const backdrop = el('div', { class: 'sheet-backdrop' }, sheet);

  const setBody = (content) => {
    bodyEl.replaceChildren();
    if (content) appendChildren(bodyEl, [content]);
    bodyEl.scrollTop = 0;
  };
  const setFooter = (content) => {
    footerEl.replaceChildren();
    if (content) appendChildren(footerEl, [content]);
    footerEl.hidden = footerEl.children.length === 0;
  };
  const setTitle = (value) => {
    titleEl.textContent = value;
  };
  const setSubtitle = (value) => {
    subtitleEl.textContent = value || '';
    subtitleEl.hidden = !value;
  };

  setBody(body);
  setFooter(footer);

  closeButton.addEventListener('click', () => closeSheet());
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeSheet();
  });

  sheetCtx = {
    token,
    sheet,
    bodyEl,
    footerEl,
    setBody,
    setFooter,
    setTitle,
    setSubtitle,
    onClose,
    trigger,
    previousOverflow,
  };
  state.sheetOpen = true;
  refs.sheetRoot.replaceChildren(backdrop);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', handleSheetKeydown);
  updateBackButton();
  window.requestAnimationFrame(() => closeButton.focus({ preventScroll: true }));

  return {
    token,
    close: closeSheet,
    setBody,
    setFooter,
    setTitle,
    setSubtitle,
  };
}

function closeSheet() {
  if (!sheetCtx) return;
  const ctx = sheetCtx;
  sheetCtx = null;
  state.sheetOpen = false;

  document.removeEventListener('keydown', handleSheetKeydown);
  document.body.style.overflow = ctx.previousOverflow;
  refs.sheetRoot.replaceChildren();
  updateBackButton();

  if (ctx.trigger && typeof ctx.trigger.focus === 'function') {
    try {
      ctx.trigger.focus({ preventScroll: true });
    } catch {
      /* элемент уже удалён */
    }
  }
  if (typeof ctx.onClose === 'function') ctx.onClose();
}

async function openApplication(id, mode = 'user') {
  const sheet = openSheet({
    title: 'Анкета',
    subtitle: 'Загрузка…',
    body: el(
      'div',
      { class: 'load-row' },
      el('span', { class: 'inline-spinner' }),
      'Загружаем данные',
    ),
  });

  try {
    const data = await api(
      mode === 'admin' ? `/api/admin/applications/${id}` : `/api/applications/${id}`,
    );
    if (!sheetCtx || sheetCtx.token !== sheet.token) return;
    renderApplicationSheet(sheet, data.application, mode);
  } catch (error) {
    if (sheetCtx?.token === sheet.token) closeSheet();
    toast(error.message || 'Не удалось открыть анкету.', 'error');
  }
}

function applicantCard(user) {
  if (!user) return null;
  const clickable = Boolean(user.username);
  const content = [
    el('span', { class: 'admin-avatar', text: initials(displayName(user)) }),
    el(
      'div',
      {},
      el('strong', { text: displayName(user) }),
      el('span', {
        text: user.username ? `@${user.username}` : `Telegram ID: ${user.id}`,
      }),
    ),
    clickable ? icon('external') : null,
  ];

  return el(
    clickable ? 'button' : 'div',
    {
      class: 'review-target',
      type: clickable ? 'button' : undefined,
      onClick: clickable ? () => openExternal(`https://t.me/${user.username}`) : undefined,
    },
    ...content,
  );
}

function renderApplicationSheet(sheet, application, mode) {
  const status = STATUS[application.status] || STATUS.pending;
  sheet.setTitle(applicationTitle(application));
  sheet.setSubtitle(`Отправлена ${formatDateTime(application.createdAt)}`);

  const body = [];
  body.push(
    el(
      'div',
      { class: 'detail-head' },
      statusBadge(application.status),
      el('div', { class: 'detail-meta', text: status.label }),
    ),
  );

  if (mode === 'admin') {
    const applicant = applicantCard(application.user);
    if (applicant) body.push(applicant);
  }

  if (application.answers?.length) {
    const answers = el('div', { class: 'answer-list' });
    for (const answer of application.answers) {
      let valueNode;
      if (answer.type === 'photo') {
        valueNode = answerPhoto(answer.value);
      } else if (answer.type === 'map') {
        valueNode = mapAnswer(answer.value);
      } else if (answer.type === 'date') {
        valueNode = el('div', { class: 'answer-value', text: formatIsoDate(answer.value) });
      } else {
        valueNode = el('div', { class: 'answer-value', text: answer.value });
      }
      answers.append(
        el(
          'div',
          { class: 'answer' },
          el('div', { class: 'answer-label', text: answer.label }),
          valueNode,
        ),
      );
    }
    body.push(answers);
  } else {
    body.push(el('p', { class: 'detail-meta', text: 'Ответы не заполнены.' }));
  }

  const comment = commentBox(application);
  if (comment) body.push(comment);

  if (mode === 'admin') {
    body.push(
      el('button', {
        class: 'link-danger',
        type: 'button',
        text: 'Удалить заявку',
        onClick: () => confirmDeleteApplication(application),
      }),
    );
  }

  if (application.reviewedAt) {
    body.push(
      el('p', {
        class: 'detail-meta',
        text: `Проверена ${formatDateTime(application.reviewedAt)}`,
      }),
    );
  }

  sheet.setBody(body);

  if (mode === 'admin') {
    if (application.status === 'pending') {
      const reject = el(
        'button',
        {
          class: 'btn btn-danger-soft',
          type: 'button',
          onClick: () => openReviewSheet(application, 'reject'),
        },
        icon('x'),
        'Отклонить',
      );
      const approve = el(
        'button',
        {
          class: 'btn btn-primary',
          type: 'button',
          onClick: () => openReviewSheet(application, 'approve'),
        },
        icon('check'),
        'Одобрить',
      );
      sheet.setFooter([reject, approve]);
    } else {
      const close = el('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Закрыть',
        onClick: closeSheet,
      });
      sheet.setFooter([close]);
    }
    return;
  }

  if (application.status === 'rejected') {
    const close = el('button', {
      class: 'btn btn-ghost',
      type: 'button',
      text: 'Закрыть',
      onClick: closeSheet,
    });
    const fix = el(
      'button',
      {
        class: 'btn btn-primary',
        type: 'button',
        onClick: () => {
          closeSheet();
          navigate('form', { kind: application.kind || 'passport' });
        },
      },
      icon('edit'),
      'Исправить анкету',
    );
    sheet.setFooter([close, fix]);
  } else {
    const close = el('button', {
      class: 'btn btn-ghost',
      type: 'button',
      text: 'Закрыть',
      onClick: closeSheet,
    });
    sheet.setFooter([close]);
  }
}

function confirmDeleteApplication(application) {
  closeSheet();

  const sheet = openSheet({
    title: 'Удалить заявку?',
    subtitle: `${applicationKind(application)} · заявка №${application.id}`,
  });

  sheet.setBody([
    el('p', {
      class: 'detail-meta',
      text: 'Заявка и её ответы будут удалены из базы без возможности восстановления. Фото удалится вместе с заявкой.',
    }),
  ]);

  const cancel = el('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: 'Отмена',
    onClick: closeSheet,
  });

  const confirm = el(
    'button',
    {
      class: 'btn btn-danger-soft',
      type: 'button',
      onClick: async () => {
        setLoading(confirm, true);
        try {
          await api(`/api/admin/applications/${application.id}`, { method: 'DELETE' });
          haptic('success');
          toast('Заявка удалена.', 'success');
          closeSheet();
          await refreshBootstrap();
          loadAdmin({ reset: true });
        } catch (error) {
          setLoading(confirm, false);
          toast(error.message, 'error');
        }
      },
    },
    icon('x'),
    'Удалить',
  );

  sheet.setFooter([cancel, confirm]);
}

function openReviewSheet(application, action) {
  const isReject = action === 'reject';
  closeSheet();

  const sheet = openSheet({
    title: isReject ? 'Отклонить анкету' : 'Одобрить анкету',
    subtitle: `Анкета №${application.id}`,
  });

  const textarea = el('textarea', {
    class: 'textarea',
    id: 'review-comment',
    rows: 3,
    maxlength: 1000,
    placeholder: isReject
      ? 'Например: недостаточно подробная история персонажа'
      : 'Можно добавить пожелание или комментарий',
  });
  const counter = el('div', { class: 'review-counter', text: '0 / 1000' });
  const errorNode = el('p', { class: 'field-error', hidden: true });
  textarea.addEventListener('input', () => {
    counter.textContent = `${textarea.value.length} / 1000`;
    errorNode.hidden = true;
  });

  const body = [
    el('p', {
      class: `review-note${isReject ? ' review-note--danger' : ''}`,
      text: isReject
        ? 'Игрок увидит комментарий в боте. Объясните, что нужно исправить.'
        : 'Игрок получит уведомление об одобрении. Комментарий необязателен.',
    }),
  ];
  const applicant = applicantCard(application.user);
  if (applicant) body.push(applicant);
  body.push(
    el('label', {
      class: 'review-label',
      for: 'review-comment',
      text: isReject ? 'Причина отклонения' : 'Комментарий для игрока',
    }),
    textarea,
    counter,
    errorNode,
  );
  sheet.setBody(body);

  const cancel = el('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: 'Отмена',
    onClick: closeSheet,
  });
  const confirm = el(
    'button',
    {
      class: `btn ${isReject ? 'btn-danger' : 'btn-primary'}`,
      type: 'button',
    },
    icon(isReject ? 'x' : 'check'),
    isReject ? 'Отклонить' : 'Одобрить',
  );

  sheet.setFooter([cancel, confirm]);

  confirm.addEventListener('click', async () => {
    const comment = textarea.value.trim();
    if (isReject && comment.length < 3) {
      errorNode.textContent = 'Опишите причину — минимум 3 символа.';
      errorNode.hidden = false;
      textarea.focus();
      haptic('error');
      return;
    }

    setLoading(confirm, true);
    try {
      await api(`/api/admin/applications/${application.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: isReject ? 'reject' : 'approve', comment }),
      });
      haptic('success');
      closeSheet();
      toast(
        isReject ? `Анкета №${application.id} отклонена.` : `Анкета №${application.id} одобрена.`,
        'success',
      );
      await Promise.allSettled([refreshAdminStats(), loadAdmin({ reset: true })]);
    } catch (error) {
      haptic('error');
      toast(error.message || 'Не удалось сохранить решение.', 'error');
      if (error instanceof ApiError && error.data?.code === 'ALREADY_REVIEWED') {
        closeSheet();
        await Promise.allSettled([refreshAdminStats(), loadAdmin({ reset: true })]);
      }
    } finally {
      if (sheetCtx?.token === sheet.token) setLoading(confirm, false);
    }
  });

  window.requestAnimationFrame(() => textarea.focus({ preventScroll: true }));
}

async function refreshAdminStats() {
  if (!state.user?.isAdmin) return;
  try {
    const data = await api('/api/admin/stats');
    state.adminStats = data.stats;
    renderAdminStats();
    renderFilters();
  } catch {
    /* статистика обновится при следующем открытии */
  }
}

function showSuccessSheet(application) {
  const successText =
    state.form?.successText ||
    'Мы получили вашу анкету. Ответ придёт в чат с ботом, статус можно смотреть в разделе «Заявки».';

  openSheet({
    title: state.form?.successTitle || 'Анкета отправлена',
    subtitle: application ? `Анкета №${application.id}` : '',
    body: el(
      'div',
      { class: 'success-panel' },
      el('div', { class: 'success-icon' }, icon('check')),
      el('p', { text: successText }),
    ),
    footer: el('button', {
      class: 'btn btn-primary btn-block',
      type: 'button',
      text: 'Перейти к заявкам',
      onClick: closeSheet,
    }),
    onClose: () => navigate('applications'),
  });
}

async function openAdminsSheet() {
  const sheet = openSheet({
    title: 'Администраторы',
    subtitle: 'Корневых из ADMIN_IDS снять нельзя',
    body: el(
      'div',
      { class: 'load-row' },
      el('span', { class: 'inline-spinner' }),
      'Загружаем список',
    ),
  });

  const body = el('div', { class: 'admins-sheet' });
  sheet.setBody(body);
  await refreshAdminsSheet(body);
}

async function refreshAdminsSheet(container) {
  let data;
  try {
    data = await api('/api/admin/admins');
  } catch (error) {
    container.replaceChildren(el('p', { class: 'detail-meta', text: error.message }));
    return;
  }

  const list = el('div', { class: 'admins-list' });
  for (const admin of data.admins) list.append(adminRow(admin, container));

  const input = el('input', {
    class: 'input',
    id: 'admin-add-input',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    maxlength: 15,
    placeholder: 'Telegram ID',
  });
  const submit = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Добавить');
  const form = el('form', { class: 'admin-add' }, input, submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = input.value.replace(/\D/g, '');
    if (value.length < 5) {
      toast('Telegram ID — это число, минимум 5 цифр.', 'error');
      return;
    }
    setLoading(submit, true);
    try {
      await api('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({ telegramId: value }),
      });
      haptic('success');
      toast('Администратор добавлен.', 'success');
      await refreshAdminsSheet(container);
    } catch (error) {
      setLoading(submit, false);
      toast(error.message, 'error');
    }
  });

  container.replaceChildren(
    list,
    form,
    el('p', {
      class: 'detail-meta',
      text: 'ID можно узнать через @userinfobot или в карточке анкеты. Права применяются сразу, перезапуск не нужен.',
    }),
  );
}

function adminRow(admin, container) {
  const name =
    [admin.firstName, admin.lastName].filter(Boolean).join(' ') ||
    (admin.username ? `@${admin.username}` : 'Без имени');

  let remove = null;
  if (!admin.root) {
    remove = el('button', {
      class: 'btn btn-ghost btn-sm',
      type: 'button',
      text: 'Снять',
      onClick: async () => {
        remove.disabled = true;
        try {
          await api(`/api/admin/admins/${admin.id}`, { method: 'DELETE' });
          toast('Права сняты.', 'success');
          await refreshAdminsSheet(container);
        } catch (error) {
          remove.disabled = false;
          toast(error.message, 'error');
        }
      },
    });
  }

  return el(
    'div',
    { class: 'admin-row' },
    el(
      'div',
      { class: 'admin-row-main' },
      el('strong', { text: name }),
      el('small', { text: `ID ${admin.id}${admin.root ? ' · корневой' : ''}` }),
    ),
    remove,
  );
}

function wireEvents() {
  document.addEventListener('click', (event) => {
    const navTarget = event.target.closest?.('[data-nav]');
    if (!navTarget) return;
    event.preventDefault();
    navigate(navTarget.dataset.nav, { kind: navTarget.dataset.form || null });
  });

  refs.supportCard?.addEventListener('click', openSupport);
  refs.anketaForm?.addEventListener('submit', handleSubmit);
  refs.stateRetry?.addEventListener('click', () => boot());
  refs.adminMore?.addEventListener('click', () => loadAdmin());
  refs.adminManage?.addEventListener('click', () => openAdminsSheet());

  let searchTimer = null;
  refs.adminSearch?.addEventListener('input', () => {
    const value = refs.adminSearch.value;
    if (refs.adminSearchClear) refs.adminSearchClear.hidden = !value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.adminList.query = value.trim();
      loadAdmin({ reset: true });
    }, 350);
  });

  refs.adminSearchClear?.addEventListener('click', () => {
    if (refs.adminSearch) refs.adminSearch.value = '';
    refs.adminSearchClear.hidden = true;
    state.adminList.query = '';
    loadAdmin({ reset: true });
  });

  // В Telegram экранная клавиатура уменьшает видимую область — поднимаем поле,
  // в которое печатают, ближе к центру, чтобы оно не оказалось за клавиатурой.
  document.addEventListener('focusin', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    window.setTimeout(() => {
      try {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        /* старые движки без smooth */
      }
    }, 350);
  });
}

cacheRefs();
wireEvents();
boot();
