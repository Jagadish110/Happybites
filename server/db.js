// The ledger lives in Postgres.
//  - Production (and anyone with DATABASE_URL set): a real Postgres, i.e. Supabase.
//  - Development and tests without DATABASE_URL: PGlite, a full Postgres that runs
//    inside Node, so the same SQL runs everywhere and no account is needed to develop.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isProd } from './config.js'
import { hashPin, keyed, verifyPin } from './security.js'

// Postgres sends 64-bit integers and NUMERIC as strings; amounts here are paise and
// fit easily in a JS number. Dates go back to the ISO strings the code compares.
const INT8 = 20
const NUMERIC = 1700
const DATE = 1082
const TIMESTAMPTZ = 1184
const toNumber = (v) => (v === null ? null : Number(v))
const toIso = (v) => (v === null ? null : new Date(v).toISOString())

/** Wrap a connection (pool, client, PGlite or a PGlite transaction) in the few helpers the app uses. */
function helpers(conn, rowCount) {
  const query = (sql, params = []) => conn.query(sql, params)
  return {
    /** First row or undefined. */
    one: async (sql, params) => (await query(sql, params)).rows[0],
    /** All rows. */
    all: async (sql, params) => (await query(sql, params)).rows,
    /** Run a write; resolves to { changes }. */
    run: async (sql, params) => ({ changes: rowCount(await query(sql, params)) }),
    /** Several statements, no parameters. */
    exec: (sql) => conn.exec ? conn.exec(sql) : conn.query(sql),
  }
}

async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg')
    pg.types.setTypeParser(INT8, toNumber)
    pg.types.setTypeParser(NUMERIC, toNumber)
    pg.types.setTypeParser(DATE, (v) => v)
    pg.types.setTypeParser(TIMESTAMPTZ, toIso)

    const url = process.env.DATABASE_URL
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
    // Supabase needs TLS. With DATABASE_CA_CERT (Supabase dashboard: Database settings,
    // SSL certificate) the server certificate is verified; without it the link is still encrypted.
    const ca = process.env.DATABASE_CA_CERT
    const ssl = local ? false : ca ? { ca: ca.replace(/\\n/g, '\n') } : { rejectUnauthorized: false }
    const pool = new pg.Pool({ connectionString: url, ssl, max: Number(process.env.DB_POOL_MAX) || 5 })

    const rowCount = (r) => r.rowCount
    return {
      kind: 'postgres',
      ...helpers(pool, rowCount),
      async transaction(fn) {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const out = await fn(helpers(client, rowCount))
          await client.query('COMMIT')
          return out
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {})
          throw err
        } finally {
          client.release()
        }
      },
      close: () => pool.end(),
    }
  }

  const { PGlite } = await import('@electric-sql/pglite')
  const where = process.env.HB_DB || 'server/data/pglite'
  const memory = where === ':memory:'
  if (!memory) fs.mkdirSync(path.resolve(where), { recursive: true })
  const pgl = new PGlite({
    ...(memory ? {} : { dataDir: where }),
    parsers: { [INT8]: toNumber, [NUMERIC]: toNumber, [DATE]: (v) => v, [TIMESTAMPTZ]: toIso },
  })
  await pgl.waitReady

  const rowCount = (r) => r.affectedRows ?? 0
  return {
    kind: 'pglite',
    ...helpers(pgl, rowCount),
    // PGlite has one connection and runs transactions one at a time.
    transaction: (fn) => pgl.transaction((t) => fn(helpers(t, rowCount))),
    close: () => pgl.close(),
  }
}

export const db = await connect()

/**
 * Run fn(t) as one all-or-nothing write. Use t (not db) for every query inside, and
 * lock the rows you are about to change with SELECT ... FOR UPDATE, so a balance
 * check and the debit can never interleave with another request.
 */
export const tx = (fn) => db.transaction(fn)

// All money is stored as integer paise. Rupees only exist at the edges.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  klass               TEXT NOT NULL DEFAULT '',
  code_hash           TEXT NOT NULL UNIQUE,
  balance_paise       BIGINT NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  daily_limit_paise   BIGINT NOT NULL DEFAULT 0,
  per_order_cap_paise BIGINT NOT NULL DEFAULT 0,
  blocked             TEXT NOT NULL DEFAULT '[]',
  card_active         INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id                  BIGSERIAL PRIMARY KEY,
  student_id          TEXT NOT NULL REFERENCES students(id),
  kind                TEXT NOT NULL CHECK (kind IN ('topup','purchase','refund')),
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  balance_after_paise BIGINT NOT NULL,
  ref                 TEXT NOT NULL,
  note                TEXT NOT NULL DEFAULT '',
  counter             TEXT NOT NULL DEFAULT '',
  created_at          TIMESTAMPTZ NOT NULL,
  UNIQUE (kind, ref)
);
CREATE INDEX IF NOT EXISTS ledger_student ON wallet_ledger (student_id, id);

CREATE TABLE IF NOT EXISTS topup_orders (
  order_id     TEXT PRIMARY KEY,
  student_id   TEXT NOT NULL REFERENCES students(id),
  amount_paise BIGINT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'created',
  payment_id   TEXT,
  gateway      TEXT NOT NULL DEFAULT 'razorpay',
  created_at   TIMESTAMPTZ NOT NULL,
  paid_at      TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS purchases (
  id          TEXT PRIMARY KEY,
  client_ref  TEXT NOT NULL UNIQUE,
  student_id  TEXT NOT NULL REFERENCES students(id),
  total_paise BIGINT NOT NULL,
  items       JSONB NOT NULL,
  staff_id    TEXT NOT NULL,
  counter     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS purchases_when ON purchases (created_at);
CREATE INDEX IF NOT EXISTS purchases_student ON purchases (student_id, created_at);

CREATE TABLE IF NOT EXISTS staff (
  id      TEXT PRIMARY KEY,
  name    TEXT NOT NULL,
  role    TEXT NOT NULL CHECK (role IN ('counter','admin')),
  counter TEXT NOT NULL DEFAULT '',
  pin     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('parent','staff')),
  subject    TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS session_students (
  token_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (token_hash, student_id)
);

CREATE TABLE IF NOT EXISTS menu_items (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  price      INTEGER NOT NULL CHECK (price > 0),
  cat        TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT 'veg',
  note       TEXT NOT NULL DEFAULT '',
  emoji      TEXT NOT NULL DEFAULT '',
  icon       TEXT NOT NULL DEFAULT '',
  image      TEXT NOT NULL DEFAULT '',
  art        TEXT NOT NULL DEFAULT '',
  art_props  TEXT NOT NULL DEFAULT '{}',
  featured   INTEGER NOT NULL DEFAULT 0,
  sold_out   INTEGER NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS offers (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  price      INTEGER NOT NULL CHECK (price > 0),
  was        INTEGER NOT NULL DEFAULT 0,
  cat        TEXT NOT NULL,
  emoji      TEXT NOT NULL DEFAULT '',
  icon       TEXT NOT NULL DEFAULT '',
  image      TEXT NOT NULL DEFAULT '',
  art        TEXT NOT NULL DEFAULT '',
  active     INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL
);

-- The app talks to the database only from the server. Row level security with no
-- policies means Supabase's public API (anon / authenticated keys) can read nothing.
ALTER TABLE students         ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_ledger    ENABLE ROW LEVEL SECURITY;
ALTER TABLE topup_orders     ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases        ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff            ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_items       ENABLE ROW LEVEL SECURITY;
ALTER TABLE offers           ENABLE ROW LEVEL SECURITY;
`

const nowIso = () => new Date().toISOString()
const wantDemo = () => (process.env.HB_SEED_DEMO ? process.env.HB_SEED_DEMO === '1' : !isProd)

// ---- first-run seed ------------------------------------------------------
async function seedStaff(t) {
  if ((await t.one('SELECT COUNT(*) AS n FROM staff')).n) return
  const counterPin = process.env.COUNTER_PIN || (isProd ? '' : '1234')
  const adminPin = process.env.ADMIN_PASSWORD || process.env.ADMIN_PIN || (isProd ? '' : '4321')
  if (!counterPin || !adminPin) {
    throw new Error('Set COUNTER_PIN and ADMIN_PIN before the first production start')
  }
  const add = 'INSERT INTO staff (id, name, role, counter, pin) VALUES ($1,$2,$3,$4,$5)'
  await t.run(add, ['CNT-01', 'Lakshmi R.', 'counter', 'Counter 1', hashPin(counterPin)])
  await t.run(add, ['ADMIN', 'Owner', 'admin', '', hashPin(adminPin)])
}

// Changing ADMIN_PASSWORD and restarting changes the owner's password; the old one stops working.
async function syncAdminPassword(t) {
  const want = process.env.ADMIN_PASSWORD || process.env.ADMIN_PIN
  if (!want) return
  const owner = await t.one("SELECT id, pin FROM staff WHERE role = 'admin' ORDER BY id LIMIT 1")
  if (owner && !verifyPin(want, owner.pin)) {
    await t.run('UPDATE staff SET pin = $1 WHERE id = $2', [hashPin(want), owner.id])
  }
}

async function seedStudents(t) {
  if (!wantDemo() || (await t.one('SELECT COUNT(*) AS n FROM students')).n) return
  const demo = [
    { id: 'HB-2024-0518', code: 'KX7M2Q', rupees: 420, daily: 150, cap: 90, blocked: [] },
    { id: 'HB-2024-0732', code: 'PD4B9T', rupees: 60, daily: 120, cap: 70, blocked: ['snacks'] },
  ]
  for (const s of demo) {
    await t.run(
      `INSERT INTO students
        (id, name, klass, code_hash, balance_paise, daily_limit_paise, per_order_cap_paise, blocked, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [s.id, '', '', keyed(s.code), s.rupees * 100, s.daily * 100, s.cap * 100, JSON.stringify(s.blocked), nowIso()]
    )
    await t.run(
      `INSERT INTO wallet_ledger
        (student_id, kind, amount_paise, balance_after_paise, ref, note, counter, created_at)
        VALUES ($1, 'topup', $2, $3, $4, 'Opening balance', '', $5)`,
      [s.id, s.rupees * 100, s.rupees * 100, `opening-${s.id}`, nowIso()]
    )
  }
}

// The real Happy Bites menu is the starting point; from then on the owner edits it in the admin portal.
async function seedMenu(t) {
  if ((await t.one('SELECT COUNT(*) AS n FROM menu_items')).n) return
  const seedFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'menu-seed.json')
  const { items, offers } = JSON.parse(fs.readFileSync(seedFile, 'utf8'))
  const now = nowIso()

  for (const i of items) {
    await t.run(
      `INSERT INTO menu_items (id, name, price, cat, type, note, emoji, icon, art, art_props, featured, sold_out, sort, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [i.id, i.name, i.price, i.cat, i.type, i.note, i.emoji, i.icon, i.art,
        JSON.stringify(i.artProps || {}), i.featured ? 1 : 0, i.soldOut ? 1 : 0, i.sort, now]
    )
  }
  // sample offers are demo content, so they are only created alongside the demo students
  if (wantDemo()) {
    for (const o of offers) {
      await t.run(
        `INSERT INTO offers (id, title, detail, price, was, cat, emoji, icon, art, active, sort, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [o.id, o.title, o.detail, o.price, o.was, o.cat, o.emoji, o.icon, o.art, o.active ? 1 : 0, o.sort, now]
      )
    }
  }
}

// Dish pictures are files that ship with the app, so keep existing databases pointing at the
// current ones. The owner never edits `icon` (their uploads go in `image`), so nothing is lost.
async function syncSeedIcons(t) {
  const seedFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'menu-seed.json')
  const { items, offers } = JSON.parse(fs.readFileSync(seedFile, 'utf8'))
  // One statement per table, not one per dish: on a far-away database each round trip costs time at start-up.
  const pairs = (list) => JSON.stringify(list.filter((x) => x.icon).map(({ id, icon }) => ({ id, icon })))
  for (const [table, list] of [['menu_items', items], ['offers', offers]]) {
    await t.run(
      `UPDATE ${table} AS m SET icon = v.icon FROM jsonb_to_recordset($1::jsonb) AS v(id text, icon text)
       WHERE m.id = v.id AND m.icon IS DISTINCT FROM v.icon`,
      [pairs(list)]
    )
  }
}

/** Create the tables and first-run data. Safe to run on every start, from several servers at once. */
async function init() {
  await tx(async (t) => {
    // One starter at a time: serverless platforms can boot several copies together.
    await t.one('SELECT pg_advisory_xact_lock(7230518)')
    await t.exec(SCHEMA)
    await seedStaff(t)
    await syncAdminPassword(t)
    await seedStudents(t)
    await seedMenu(t)
    await syncSeedIcons(t)
  })
}
await init()

export const dbStatus = () => (db.kind === 'postgres'
  ? 'Database: Postgres (DATABASE_URL).'
  : `Database: local PGlite (${process.env.HB_DB === ':memory:' ? 'in memory' : process.env.HB_DB || 'server/data/pglite'}). Set DATABASE_URL to use Supabase.`)
