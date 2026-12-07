import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from './config.js';

fs.mkdirSync(env.dataDir, { recursive: true });
const dbPath = path.join(env.dataDir, 'gosuslugi.db');

export const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    telegram_id   INTEGER PRIMARY KEY,
    username      TEXT,
    first_name    TEXT NOT NULL,
    last_name     TEXT,
    language_code TEXT,
    created_at    TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS applications (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
    kind            TEXT NOT NULL DEFAULT 'passport',
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected')),
    passport_number INTEGER,
    medcard_number  INTEGER,
    linked_passport INTEGER,
    linked_medcard  INTEGER,
    form_version    INTEGER NOT NULL,
    answers         TEXT NOT NULL,
    admin_comment   TEXT,
    reviewed_by     INTEGER,
    created_at      TEXT NOT NULL,
    reviewed_at     TEXT,
    updated_at      TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_applications_status
    ON applications (status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_applications_user
    ON applications (user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS uploads (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
    mime       TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_uploads_user
    ON uploads (user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS admins (
    telegram_id INTEGER PRIMARY KEY,
    added_by    INTEGER,
    created_at  TEXT NOT NULL
  );
`);

// --- Миграции ------------------------------------------------------------
const applicationColumns = () =>
  db.prepare('PRAGMA table_info(applications)').all().map((column) => column.name);

let columns = applicationColumns();
const addColumn = (name, definition) => {
  if (columns.includes(name)) return;
  db.exec(`ALTER TABLE applications ADD COLUMN ${name} ${definition}`);
  columns = applicationColumns();
};

addColumn('kind', "TEXT NOT NULL DEFAULT 'passport'");
addColumn('passport_number', 'INTEGER');
addColumn('medcard_number', 'INTEGER');
addColumn('linked_passport', 'INTEGER');
addColumn('linked_medcard', 'INTEGER');

// Старое ограничение CHECK (kind IN ('passport','medcard')) не даёт добавлять
// новые виды анкет — пересобираем таблицу без него.
const applicationsSql =
  db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'applications'")
    .get()?.sql || '';

if (applicationsSql.includes("kind IN ('passport', 'medcard')")) {
  db.exec(`
    BEGIN;
    CREATE TABLE applications_rebuild (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id         INTEGER NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      kind            TEXT NOT NULL DEFAULT 'passport',
      status          TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
      passport_number INTEGER,
      medcard_number  INTEGER,
      linked_passport INTEGER,
      linked_medcard  INTEGER,
      form_version    INTEGER NOT NULL,
      answers         TEXT NOT NULL,
      admin_comment   TEXT,
      reviewed_by     INTEGER,
      created_at      TEXT NOT NULL,
      reviewed_at     TEXT,
      updated_at      TEXT NOT NULL
    );
    INSERT INTO applications_rebuild (
      id, user_id, kind, status, passport_number, medcard_number,
      linked_passport, linked_medcard, form_version, answers,
      admin_comment, reviewed_by, created_at, reviewed_at, updated_at
    )
    SELECT
      id, user_id, kind, status, passport_number, medcard_number,
      linked_passport, linked_medcard, form_version, answers,
      admin_comment, reviewed_by, created_at, reviewed_at, updated_at
    FROM applications;
    DROP TABLE applications;
    ALTER TABLE applications_rebuild RENAME TO applications;
    COMMIT;
  `);
}

// Индексы создаются после миграций: пересборка таблицы их удаляет.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_applications_status ON applications (status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_applications_user ON applications (user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_applications_kind ON applications (kind, status, created_at DESC);
`);

// Заявки, созданные до миграции, восстанавливают связи из ответов.
function parseStoredAnswers(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const staleLinks = db
  .prepare('SELECT id, answers FROM applications WHERE linked_passport IS NULL OR linked_medcard IS NULL')
  .all();
if (staleLinks.length > 0) {
  const updateLinks = db.prepare(
    'UPDATE applications SET linked_passport = COALESCE(linked_passport, ?), linked_medcard = COALESCE(linked_medcard, ?) WHERE id = ?',
  );
  for (const row of staleLinks) {
    const answers = parseStoredAnswers(row.answers);
    const passport = answers.find((item) => item && item.type === 'passport' && item.value);
    const medcard = answers.find((item) => item && item.type === 'medcard' && item.value);
    const linkedPassport = passport ? Number(passport.value) || null : null;
    const linkedMedcard = medcard ? Number(medcard.value) || null : null;
    if (linkedPassport || linkedMedcard) updateLinks.run(linkedPassport, linkedMedcard, row.id);
  }
}

// Ранее одобренные документы получают номера по порядку проверки.
function assignMissingNumbers(kind, column) {
  const rows = db
    .prepare(`
      SELECT id FROM applications
      WHERE kind = ? AND status = 'approved' AND ${column} IS NULL
      ORDER BY reviewed_at ASC, id ASC
    `)
    .all(kind);
  if (rows.length === 0) return;

  let nextNumber = Number(
    db.prepare(`SELECT COALESCE(MAX(${column}), 0) AS value FROM applications`).get().value,
  );
  const assign = db.prepare(`UPDATE applications SET ${column} = ? WHERE id = ?`);
  for (const row of rows) {
    nextNumber += 1;
    assign.run(nextNumber, row.id);
  }
}

assignMissingNumbers('passport', 'passport_number');
assignMissingNumbers('medcard', 'medcard_number');

const nowIso = () => new Date().toISOString();

function mapUser(row) {
  if (!row) return null;
  return {
    id: Number(row.telegram_id),
    username: row.username || null,
    firstName: row.first_name,
    lastName: row.last_name || null,
    languageCode: row.language_code || null,
    createdAt: row.created_at,
  };
}

function parseAnswers(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapApplication(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    kind: row.kind || 'passport',
    status: row.status,
    passportNumber: row.passport_number ? Number(row.passport_number) : null,
    medcardNumber: row.medcard_number ? Number(row.medcard_number) : null,
    formVersion: Number(row.form_version),
    answers: parseAnswers(row.answers),
    adminComment: row.admin_comment || '',
    reviewedBy: row.reviewed_by ? Number(row.reviewed_by) : null,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || null,
    updatedAt: row.updated_at,
  };
}

export function touchUser(tgUser) {
  const timestamp = nowIso();
  db.prepare(`
    INSERT INTO users (telegram_id, username, first_name, last_name, language_code, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (telegram_id) DO UPDATE SET
      username = excluded.username,
      first_name = excluded.first_name,
      last_name = excluded.last_name,
      language_code = excluded.language_code,
      last_seen_at = excluded.last_seen_at
  `).run(
    tgUser.id,
    tgUser.username || null,
    tgUser.first_name || 'Игрок',
    tgUser.last_name || null,
    tgUser.language_code || null,
    timestamp,
    timestamp,
  );
  return getUser(tgUser.id);
}

export function getUser(userId) {
  const row = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(userId);
  return mapUser(row);
}

export function createUpload({ id, userId, mime, bytes }) {
  db.prepare(`
    INSERT INTO uploads (id, user_id, mime, bytes, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, userId, mime, bytes, nowIso());
  return { id, userId, mime, bytes };
}

export function getUpload(id) {
  const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(String(id));
  if (!row) return null;
  return {
    id: row.id,
    userId: Number(row.user_id),
    mime: row.mime,
    bytes: Number(row.bytes),
    createdAt: row.created_at,
  };
}

export function isDbAdmin(telegramId) {
  const row = db.prepare('SELECT 1 AS found FROM admins WHERE telegram_id = ?').get(telegramId);
  return Boolean(row);
}

export function addDbAdmin(telegramId, addedBy = null) {
  const result = db
    .prepare(`
      INSERT INTO admins (telegram_id, added_by, created_at)
      VALUES (?, ?, ?)
      ON CONFLICT (telegram_id) DO NOTHING
    `)
    .run(telegramId, addedBy, nowIso());
  return result.changes > 0;
}

export function removeDbAdmin(telegramId) {
  return db.prepare('DELETE FROM admins WHERE telegram_id = ?').run(telegramId).changes > 0;
}

export function listDbAdmins() {
  const rows = db
    .prepare(`
      SELECT a.telegram_id, a.added_by, a.created_at, u.username, u.first_name, u.last_name
      FROM admins a
      LEFT JOIN users u ON u.telegram_id = a.telegram_id
      ORDER BY a.created_at ASC, a.telegram_id ASC
    `)
    .all();
  return rows.map((row) => ({
    id: Number(row.telegram_id),
    addedBy: row.added_by ? Number(row.added_by) : null,
    createdAt: row.created_at,
    username: row.username || null,
    firstName: row.first_name || null,
    lastName: row.last_name || null,
  }));
}

export function getDbAdminIds() {
  return db
    .prepare('SELECT telegram_id FROM admins ORDER BY telegram_id')
    .all()
    .map((row) => Number(row.telegram_id));
}

export function createApplication(
  userId,
  kind,
  formVersion,
  answers,
  { linkedPassport = null, linkedMedcard = null } = {},
) {
  const timestamp = nowIso();
  const result = db.prepare(`
    INSERT INTO applications (
      user_id, kind, status, form_version, answers,
      linked_passport, linked_medcard, created_at, updated_at
    )
    VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    kind,
    formVersion,
    JSON.stringify(answers),
    linkedPassport,
    linkedMedcard,
    timestamp,
    timestamp,
  );
  return getApplication(Number(result.lastInsertRowid));
}

export function deleteApplication(id) {
  return db.prepare('DELETE FROM applications WHERE id = ?').run(id).changes > 0;
}

export function deleteUploadRow(id) {
  db.prepare('DELETE FROM uploads WHERE id = ?').run(String(id));
}

export function countApplicationsUsingUpload(uploadId) {
  const row = db
    .prepare('SELECT COUNT(*) AS count FROM applications WHERE answers LIKE ?')
    .get(`%${uploadId}%`);
  return Number(row.count);
}

export function listLinkedMedcards(passportNumber, { activeOnly = true } = {}) {
  const rows = activeOnly
    ? db
        .prepare(`
          SELECT id, status FROM applications
          WHERE kind = 'medcard' AND linked_passport = ? AND status IN ('pending', 'approved')
          ORDER BY id ASC
        `)
        .all(passportNumber)
    : db
        .prepare(`
          SELECT id, status FROM applications
          WHERE kind = 'medcard' AND linked_passport = ?
          ORDER BY id ASC
        `)
        .all(passportNumber);
  return rows.map((row) => ({ id: Number(row.id), status: row.status }));
}

// Активные заявки, ссылающиеся на паспорт или медкарту (для запрета удаления).
export function listLinkedApplications(column, value) {
  const allowed = new Set(['linked_passport', 'linked_medcard']);
  if (!allowed.has(column)) throw new Error('Недопустимая связь заявки.');

  return db
    .prepare(`
      SELECT id, kind, status FROM applications
      WHERE ${column} = ? AND status IN ('pending', 'approved')
      ORDER BY id ASC
    `)
    .all(value)
    .map((row) => ({ id: Number(row.id), kind: row.kind, status: row.status }));
}

export function getApprovedMedcard(userId, medcardNumber) {
  const row = db
    .prepare(`
      SELECT id, medcard_number FROM applications
      WHERE user_id = ? AND kind = 'medcard' AND status = 'approved' AND medcard_number = ?
    `)
    .get(userId, medcardNumber);
  if (!row) return null;
  return { id: Number(row.id), medcardNumber: Number(row.medcard_number) };
}

export function listApprovedMedcards(userId) {
  return db
    .prepare(`
      SELECT id, medcard_number, created_at FROM applications
      WHERE user_id = ? AND kind = 'medcard' AND status = 'approved' AND medcard_number IS NOT NULL
      ORDER BY medcard_number ASC
    `)
    .all(userId)
    .map((row) => ({
      id: Number(row.id),
      medcardNumber: Number(row.medcard_number),
      createdAt: row.created_at,
    }));
}

export function getApplication(id) {
  const row = db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
  return mapApplication(row);
}

export function getApplicationForUser(userId, id) {
  const row = db
    .prepare('SELECT * FROM applications WHERE id = ? AND user_id = ?')
    .get(id, userId);
  return mapApplication(row);
}

export function getUserApplications(userId, limit = 50, kind = null) {
  const rows = kind
    ? db
        .prepare(
          'SELECT * FROM applications WHERE user_id = ? AND kind = ? ORDER BY created_at DESC, id DESC LIMIT ?',
        )
        .all(userId, kind, limit)
    : db
        .prepare(
          'SELECT * FROM applications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
        )
        .all(userId, limit);
  return rows.map(mapApplication);
}

export function getLatestApplication(userId, kind = null) {
  const row = kind
    ? db
        .prepare(
          'SELECT * FROM applications WHERE user_id = ? AND kind = ? ORDER BY created_at DESC, id DESC LIMIT 1',
        )
        .get(userId, kind)
    : db
        .prepare('SELECT * FROM applications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1')
        .get(userId);
  return mapApplication(row);
}

export function countPendingApplications(userId, kind = null) {
  const row = kind
    ? db
        .prepare(
          "SELECT COUNT(*) AS count FROM applications WHERE user_id = ? AND kind = ? AND status = 'pending'",
        )
        .get(userId, kind)
    : db
        .prepare("SELECT COUNT(*) AS count FROM applications WHERE user_id = ? AND status = 'pending'")
        .get(userId);
  return Number(row.count);
}

export function getApprovedPassport(userId, passportNumber) {
  const row = db
    .prepare(`
      SELECT id, passport_number FROM applications
      WHERE user_id = ? AND kind = 'passport' AND status = 'approved' AND passport_number = ?
    `)
    .get(userId, passportNumber);
  if (!row) return null;
  return { id: Number(row.id), passportNumber: Number(row.passport_number) };
}

export function listApprovedPassports(userId) {
  return db
    .prepare(`
      SELECT id, passport_number, created_at FROM applications
      WHERE user_id = ? AND kind = 'passport' AND status = 'approved' AND passport_number IS NOT NULL
      ORDER BY passport_number ASC
    `)
    .all(userId)
    .map((row) => ({
      id: Number(row.id),
      passportNumber: Number(row.passport_number),
      createdAt: row.created_at,
    }));
}

function previewFromAnswers(raw) {
  const answers = parseAnswers(raw);
  const named = answers.find(
    (answer) => answer && (answer.id === 'fullName' || answer.id === 'nickname') && answer.value,
  );
  if (named) return String(named.value).slice(0, 60);
  const first = answers.find(
    (answer) =>
      answer &&
      answer.type !== 'photo' &&
      typeof answer.value === 'string' &&
      answer.value.trim().length > 0,
  );
  return first ? String(first.value).slice(0, 60) : '';
}

export function listApplications({
  status = 'pending',
  query = '',
  limit = 50,
  offset = 0,
  kind = '',
} = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const clauses = [];
  const params = [];

  if (['pending', 'approved', 'rejected'].includes(status)) {
    clauses.push('a.status = ?');
    params.push(status);
  }

  if (['passport', 'medcard'].includes(kind)) {
    clauses.push('a.kind = ?');
    params.push(kind);
  }

  const search = String(query || '').trim().slice(0, 100);
  if (search) {
    const escaped = search.replace(/[\\%_]/g, (char) => `\\${char}`);
    const like = `%${escaped}%`;
    clauses.push(`(
      u.first_name LIKE ? ESCAPE '\\'
      OR u.last_name LIKE ? ESCAPE '\\'
      OR u.username LIKE ? ESCAPE '\\'
      OR CAST(a.id AS TEXT) = ?
      OR a.answers LIKE ? ESCAPE '\\'
    )`);
    params.push(like, like, like, search, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT a.id, a.user_id, a.kind, a.status, a.passport_number, a.medcard_number,
           a.answers, a.admin_comment,
           a.created_at, a.reviewed_at, u.username, u.first_name, u.last_name
    FROM applications a
    JOIN users u ON u.telegram_id = a.user_id
    ${where}
    ORDER BY
      CASE a.status WHEN 'pending' THEN 0 ELSE 1 END,
      a.created_at DESC,
      a.id DESC
    LIMIT ? OFFSET ?
  `).all(...params, safeLimit, safeOffset);

  return rows.map((row) => ({
    id: Number(row.id),
    userId: Number(row.user_id),
    kind: row.kind || 'passport',
    status: row.status,
    passportNumber: row.passport_number ? Number(row.passport_number) : null,
    medcardNumber: row.medcard_number ? Number(row.medcard_number) : null,
    preview: previewFromAnswers(row.answers),
    adminComment: row.admin_comment || '',
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || null,
    user: {
      id: Number(row.user_id),
      username: row.username || null,
      firstName: row.first_name,
      lastName: row.last_name || null,
    },
  }));
}

export function getAdminApplication(id) {
  const row = db.prepare(`
    SELECT a.*, u.username, u.first_name, u.last_name, u.created_at AS user_created_at
    FROM applications a
    JOIN users u ON u.telegram_id = a.user_id
    WHERE a.id = ?
  `).get(id);
  if (!row) return null;
  return {
    ...mapApplication(row),
    user: {
      id: Number(row.user_id),
      username: row.username || null,
      firstName: row.first_name,
      lastName: row.last_name || null,
      createdAt: row.user_created_at,
    },
  };
}

export function reviewApplication(id, adminId, status, comment) {
  if (!['approved', 'rejected'].includes(status)) {
    throw new Error('Недопустимый статус проверки.');
  }

  const current = db.prepare('SELECT kind FROM applications WHERE id = ?').get(id);
  if (!current) return null;

  const timestamp = nowIso();
  const numberColumn =
    current.kind === 'passport'
      ? 'passport_number'
      : current.kind === 'medcard'
        ? 'medcard_number'
        : null;

  const result =
    status === 'approved' && numberColumn
      ? db
          .prepare(`
            UPDATE applications
            SET status = ?, admin_comment = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?,
                ${numberColumn} = (
                  SELECT COALESCE(MAX(${numberColumn}), 0) + 1
                  FROM applications WHERE kind = ?
                )
            WHERE id = ? AND status = 'pending'
          `)
          .run(status, comment || null, adminId, timestamp, timestamp, current.kind, id)
      : db
          .prepare(`
            UPDATE applications
            SET status = ?, admin_comment = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
            WHERE id = ? AND status = 'pending'
          `)
          .run(status, comment || null, adminId, timestamp, timestamp, id);

  if (result.changes === 0) return null;
  return getAdminApplication(id);
}

export function getStats() {
  const statusRows = db
    .prepare('SELECT status, COUNT(*) AS count FROM applications GROUP BY status')
    .all();
  const stats = { pending: 0, approved: 0, rejected: 0, total: 0, users: 0 };
  for (const row of statusRows) {
    if (row.status in stats) stats[row.status] = Number(row.count);
    stats.total += Number(row.count);
  }
  const usersRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  stats.users = Number(usersRow.count);
  return stats;
}

export function getLatestForAdmin() {
  const row = db.prepare(`
    SELECT a.*, u.username, u.first_name, u.last_name
    FROM applications a
    JOIN users u ON u.telegram_id = a.user_id
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 1
  `).get();
  if (!row) return null;
  return {
    ...mapApplication(row),
    user: {
      id: Number(row.user_id),
      username: row.username || null,
      firstName: row.first_name,
      lastName: row.last_name || null,
    },
  };
}

export function closeDatabase() {
  try {
    db.close();
  } catch {
    /* база уже закрыта */
  }
}

export const databaseFile = dbPath;
