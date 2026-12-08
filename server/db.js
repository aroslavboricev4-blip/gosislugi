import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('Не задана переменная окружения DATABASE_URL для подключения к PostgreSQL.');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const nowIso = () => new Date().toISOString();

async function initDatabase() {
  await pool.query(
    CREATE TABLE IF NOT EXISTS users (
      telegram_id   BIGINT PRIMARY KEY,
      username      TEXT,
      first_name    TEXT NOT NULL,
      last_name     TEXT,
      language_code TEXT,
      created_at    TEXT NOT NULL,
      last_seen_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applications (
      id              SERIAL PRIMARY KEY,
      user_id         BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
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
      reviewed_by     BIGINT,
      created_at      TEXT NOT NULL,
      reviewed_at     TEXT,
      updated_at      TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_applications_status
      ON applications (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_applications_user
      ON applications (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_applications_kind
      ON applications (kind, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS uploads (
      id         TEXT PRIMARY KEY,
      user_id    BIGINT NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
      mime       TEXT NOT NULL,
      bytes      INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_uploads_user
      ON uploads (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS admins (
      telegram_id BIGINT PRIMARY KEY,
      added_by    BIGINT,
      created_at  TEXT NOT NULL
    );
  );
}

await initDatabase();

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

export async function touchUser(tgUser) {
  const timestamp = nowIso();
  await pool.query(
    
    INSERT INTO users (telegram_id, username, first_name, last_name, language_code, created_at, last_seen_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (telegram_id) DO UPDATE SET
      username = EXCLUDED.username,
      first_name = EXCLUDED.first_name,
      last_name = EXCLUDED.last_name,
      language_code = EXCLUDED.language_code,
      last_seen_at = EXCLUDED.last_seen_at
  ,
    [
      tgUser.id,
      tgUser.username || null,
      tgUser.first_name || 'Игрок',
      tgUser.last_name || null,
      tgUser.language_code || null,
      timestamp,
      timestamp,
    ],
  );
  return getUser(tgUser.id);
}

export async function getUser(userId) {
  const { rows } = await pool.query('SELECT * FROM users WHERE telegram_id = $1', [userId]);
  return mapUser(rows[0]);
}

export async function createUpload({ id, userId, mime, bytes }) {
  await pool.query(
    
    INSERT INTO uploads (id, user_id, mime, bytes, created_at)
    VALUES ($1, $2, $3, $4, $5)
  ,
    [id, userId, mime, bytes, nowIso()],
  );
  return { id, userId, mime, bytes };
}

export async function getUpload(id) {
  const { rows } = await pool.query('SELECT * FROM uploads WHERE id = $1', [String(id)]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: Number(row.user_id),
    mime: row.mime,
    bytes: Number(row.bytes),
    createdAt: row.created_at,
  };
}

export async function isDbAdmin(telegramId) {
  const { rows } = await pool.query('SELECT 1 AS found FROM admins WHERE telegram_id = $1', [
    telegramId,
  ]);
  return rows.length > 0;
}

export async function addDbAdmin(telegramId, addedBy = null) {
  const result = await pool.query(
    
      INSERT INTO admins (telegram_id, added_by, created_at)
      VALUES ($1, $2, $3)
      ON CONFLICT (telegram_id) DO NOTHING
    ,
    [telegramId, addedBy, nowIso()],
  );
  return result.rowCount > 0;
}

export async function removeDbAdmin(telegramId) {
  const result = await pool.query('DELETE FROM admins WHERE telegram_id = $1', [telegramId]);
  return result.rowCount > 0;
}

export async function listDbAdmins() {
  const { rows } = await pool.query(
    SELECT a.telegram_id, a.added_by, a.created_at, u.username, u.first_name, u.last_name
    FROM admins a
    LEFT JOIN users u ON u.telegram_id = a.telegram_id
    ORDER BY a.created_at ASC, a.telegram_id ASC
  );
  return rows.map((row) => ({
    id: Number(row.telegram_id),
    addedBy: row.added_by ? Number(row.added_by) : null,
    createdAt: row.created_at,
    username: row.username || null,
    firstName: row.first_name || null,
    lastName: row.last_name || null,
  }));
}

export async function getDbAdminIds() {
  const { rows } = await pool.query('SELECT telegram_id FROM admins ORDER BY telegram_id');
  return rows.map((row) => Number(row.telegram_id));
}

export async function createApplication(
  userId,
  kind,
  formVersion,
  answers,
  { linkedPassport = null, linkedMedcard = null } = {},
) {
  const timestamp = nowIso();
  const { rows } = await pool.query(
    
    INSERT INTO applications (
      user_id, kind, status, form_version, answers,
      linked_passport, linked_medcard, created_at, updated_at
    )
    VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8)
    RETURNING *
  ,
    [
      userId,
      kind,
      formVersion,
      JSON.stringify(answers),
      linkedPassport,
      linkedMedcard,
      timestamp,
      timestamp,
    ],
  );
  return mapApplication(rows[0]);
}

export async function deleteApplication(id) {
  const result = await pool.query('DELETE FROM applications WHERE id = $1', [id]);
  return result.rowCount > 0;
}

export async function deleteUploadRow(id) {
  await pool.query('DELETE FROM uploads WHERE id = $1', [String(id)]);
}

export async function countApplicationsUsingUpload(uploadId) {
  const { rows } = await pool.query(
    'SELECT COUNT(*) AS count FROM applications WHERE answers LIKE $1',
    [%${uploadId}%],
  );
  return Number(rows[0].count);
}

export async function listLinkedMedcards(passportNumber, { activeOnly = true } = {}) {
  const { rows } = activeOnly
    ? await pool.query(
        
          SELECT id, status FROM applications
          WHERE kind = 'medcard' AND linked_passport = $1 AND status IN ('pending', 'approved')
          ORDER BY id ASC
        ,
        [passportNumber],
      )
    : await pool.query(
        
          SELECT id, status FROM applications
          WHERE kind = 'medcard' AND linked_passport = $1
          ORDER BY id ASC
        ,
        [passportNumber],
      );
  return rows.map((row) => ({ id: Number(row.id), status: row.status }));
}export async function listLinkedApplications(column, value) {
  const allowed = new Set(['linked_passport', 'linked_medcard']);
  if (!allowed.has(column)) throw new Error('Недопустимая связь заявки.');

  const { rows } = await pool.query(
    
      SELECT id, kind, status FROM applications
      WHERE ${column} = $1 AND status IN ('pending', 'approved')
      ORDER BY id ASC
    ,
    [value],
  );
  return rows.map((row) => ({ id: Number(row.id), kind: row.kind, status: row.status }));
}

export async function getApprovedMedcard(userId, medcardNumber) {
  const { rows } = await pool.query(
    
      SELECT id, medcard_number FROM applications
      WHERE user_id = $1 AND kind = 'medcard' AND status = 'approved' AND medcard_number = $2
    ,
    [userId, medcardNumber],
  );
  const row = rows[0];
  if (!row) return null;
  return { id: Number(row.id), medcardNumber: Number(row.medcard_number) };
}

export async function listApprovedMedcards(userId) {
  const { rows } = await pool.query(
    
      SELECT id, medcard_number, created_at FROM applications
      WHERE user_id = $1 AND kind = 'medcard' AND status = 'approved' AND medcard_number IS NOT NULL
      ORDER BY medcard_number ASC
    ,
    [userId],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    medcardNumber: Number(row.medcard_number),
    createdAt: row.created_at,
  }));
}

export async function getApplication(id) {
  const { rows } = await pool.query('SELECT * FROM applications WHERE id = $1', [id]);
  return mapApplication(rows[0]);
}

export async function getApplicationForUser(userId, id) {
  const { rows } = await pool.query(
    'SELECT * FROM applications WHERE id = $1 AND user_id = $2',
    [id, userId],
  );
  return mapApplication(rows[0]);
}

export async function getUserApplications(userId, limit = 50, kind = null) {
  const { rows } = kind
    ? await pool.query('SELECT * FROM applications WHERE user_id = $1 AND kind = $2 ORDER BY created_at DESC, id DESC LIMIT $3',
[userId, kind, limit],
)
: await pool.query(
'SELECT * FROM applications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
[userId, limit],
);
return rows.map(mapApplication);
}
export async function getLatestApplication(userId, kind = null) {
const { rows } = kind
? await pool.query(
'SELECT * FROM applications WHERE user_id = $1 AND kind = $2 ORDER BY created_at DESC, id DESC LIMIT 1',
[userId, kind],
)
: await pool.query(
'SELECT * FROM applications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
[userId],
);
return mapApplication(rows[0]);
}
export async function countPendingApplications(userId, kind = null) {
const { rows } = kind
? await pool.query(
"SELECT COUNT() AS count FROM applications WHERE user_id = $1 AND kind = $2 AND status = 'pending'",
[userId, kind],
)
: await pool.query(
"SELECT COUNT() AS count FROM applications WHERE user_id = $1 AND status = 'pending'",
[userId],
);
return Number(rows[0].count);
}
export async function getApprovedPassport(userId, passportNumber) {
const { rows } = await pool.query(
SELECT id, passport_number FROM applications WHERE user_id = $1 AND kind = 'passport' AND status = 'approved' AND passport_number = $2,
[userId, passportNumber],
);
const row = rows[0];
if (!row) return null;
return { id: Number(row.id), passportNumber: Number(row.passport_number) };
}
export async function listApprovedPassports(userId) {
const { rows } = await pool.query(
SELECT id, passport_number, created_at FROM applications WHERE user_id = $1 AND kind = 'passport' AND status = 'approved' AND passport_number IS NOT NULL ORDER BY passport_number ASC,
[userId],
);
return rows.map((row) => ({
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
export async function listApplications({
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
    params.push(status);
    clauses.push(a.status = $${params.length});
  }

  if (['passport', 'medcard'].includes(kind)) {
    params.push(kind);
    clauses.push(a.kind = $${params.length});
  }

  const search = String(query || '').trim().slice(0, 100);
  if (search) {
    const escaped = search.replace(/[\\%_]/g, (char) => \\${char});
    const like = %${escaped}%;
    params.push(like);
    const pLike = params.length;
    params.push(search);
    const pExact = params.length;

    clauses.push((
      u.first_name ILIKE $${pLike} ESCAPE '\\'
      OR u.last_name ILIKE $${pLike} ESCAPE '\\'
      OR u.username ILIKE $${pLike} ESCAPE '\\'
      OR CAST(a.id AS TEXT) = $${pExact}
      OR a.answers ILIKE $${pLike} ESCAPE '\\'
    ));
  }

  const where = clauses.length ? WHERE ${clauses.join(' AND ')} : '';
  params.push(safeLimit);
  const pLimit = params.length;
  params.push(safeOffset);
  const pOffset = params.length;

  const { rows } = await pool.query(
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
     LIMIT $${pLimit} OFFSET $${pOffset},
    params,
  );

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

export async function getAdminApplication(id) {
  const { rows } = await pool.query(
    SELECT a.*, u.username, u.first_name, u.last_name, u.created_at AS user_created_at
     FROM applications a
     JOIN users u ON u.telegram_id = a.user_id
     WHERE a.id = $1,
    [id],
  );
  const row = rows[0];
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

export async function reviewApplication(id, adminId, status, comment) {
  if (!['approved', 'rejected'].includes(status)) {
    throw new Error('Недопустимый статус проверки.');
  }

  const { rows } = await pool.query('SELECT kind FROM applications WHERE id = $1', [id]);
  const current = rows[0];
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
      ? await pool.query(
          UPDATE applications
           SET status = $1, admin_comment = $2, reviewed_by = $3, reviewed_at = $4, updated_at = $5,
               ${numberColumn} = (
                 SELECT COALESCE(MAX(${numberColumn}), 0) + 1
                 FROM applications WHERE kind = $6
               )
           WHERE id = $7 AND status = 'pending',
          [status, comment || null, adminId, timestamp, timestamp, current.kind, id],
        )
      : await pool.query(
          UPDATE applications
           SET status = $1, admin_comment = $2, reviewed_by = $3, reviewed_at = $4, updated_at = $5
           WHERE id = $6 AND status = 'pending',
          [status, comment || null, adminId, timestamp, timestamp, id],
        );

  if (result.rowCount === 0) return null;
  return getAdminApplication(id);
}

export async function getStats() {
  const { rows: statusRows } = await pool.query(
    'SELECT status, COUNT(*) AS count FROM applications GROUP BY status',
  );
  const stats = { pending: 0, approved: 0, rejected: 0, total: 0, users: 0 };
  for (const row of statusRows) {
    if (row.status in stats) stats[row.status] = Number(row.count);
    stats.total += Number(row.count);
  }
  const { rows: userRows } = await pool.query('SELECT COUNT(*) AS count FROM users');
  stats.users = Number(userRows[0].count);
  return stats;
}

export async function getLatestForAdmin() {
  const { rows } = await pool.query(
    SELECT a.*, u.username, u.first_name, u.last_name
    FROM applications a
    JOIN users u ON u.telegram_id = a.user_id
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT 1
  );
  const row = rows[0];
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

export async function closeDatabase() {
  try {
    await pool.end();
  } catch {
    /* пул уже закрыт */
  }
}

export const databaseFile = 'postgresql';
      
