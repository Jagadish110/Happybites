import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config, isProd } from './config.js'
import { hashPin, keyed } from './security.js'

fs.mkdirSync(path.dirname(path.resolve(config.dbFile)), { recursive: true })
export const db = new DatabaseSync(config.dbFile)
db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA foreign_keys = ON')

/** Run fn as one all-or-nothing write. BEGIN IMMEDIATE queues writers, so a balance check and the debit never interleave. */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* already rolled back */ }
    throw err
  }
}

// All money is stored as integer paise. Rupees only exist at the edges.
db.exec(`
CREATE TABLE IF NOT EXISTS students (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  klass               TEXT NOT NULL DEFAULT '',
  code_hash           TEXT NOT NULL UNIQUE,
  balance_paise       INTEGER NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  daily_limit_paise   INTEGER NOT NULL DEFAULT 0,
  per_order_cap_paise INTEGER NOT NULL DEFAULT 0,
  blocked             TEXT NOT NULL DEFAULT '[]',
  card_active         INTEGER NOT NULL DEFAULT 1,
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id          TEXT NOT NULL REFERENCES students(id),
  kind                TEXT NOT NULL CHECK (kind IN ('topup','purchase','refund')),
  amount_paise        INTEGER NOT NULL CHECK (amount_paise > 0),
  balance_after_paise INTEGER NOT NULL,
  ref                 TEXT NOT NULL,
  note                TEXT NOT NULL DEFAULT '',
  counter             TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL,
  UNIQUE (kind, ref)
);
CREATE INDEX IF NOT EXISTS ledger_student ON wallet_ledger (student_id, id);

CREATE TABLE IF NOT EXISTS topup_orders (
  order_id     TEXT PRIMARY KEY,
  student_id   TEXT NOT NULL REFERENCES students(id),
  amount_paise INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'created',
  payment_id   TEXT,
  created_at   TEXT NOT NULL,
  paid_at      TEXT
);

CREATE TABLE IF NOT EXISTS purchases (
  id          TEXT PRIMARY KEY,
  client_ref  TEXT NOT NULL UNIQUE,
  student_id  TEXT NOT NULL REFERENCES students(id),
  total_paise INTEGER NOT NULL,
  items       TEXT NOT NULL,
  staff_id    TEXT NOT NULL,
  counter     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS purchases_when ON purchases (created_at);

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
  expires_at TEXT NOT NULL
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
  updated_at TEXT NOT NULL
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
  updated_at TEXT NOT NULL
);
`)

// Older databases were created before orders recorded which gateway made them.
if (!db.prepare('PRAGMA table_info(topup_orders)').all().some((c) => c.name === 'gateway')) {
  db.exec("ALTER TABLE topup_orders ADD COLUMN gateway TEXT NOT NULL DEFAULT 'razorpay'")
}

const nowIso = () => new Date().toISOString()

// ---- first-run seed ------------------------------------------------------
function seed() {
  if (!db.prepare('SELECT COUNT(*) AS n FROM staff').get().n) {
    const counterPin = process.env.COUNTER_PIN || (isProd ? '' : '1234')
    const adminPin = process.env.ADMIN_PIN || (isProd ? '' : '4321')
    if (!counterPin || !adminPin) {
      throw new Error('Set COUNTER_PIN and ADMIN_PIN before the first production start')
    }
    const add = db.prepare('INSERT INTO staff (id, name, role, counter, pin) VALUES (?,?,?,?,?)')
    add.run('CNT-01', 'Lakshmi R.', 'counter', 'Counter 1', hashPin(counterPin))
    add.run('ADMIN', 'Owner', 'admin', '', hashPin(adminPin))
  }

  const wantDemo = process.env.HB_SEED_DEMO ? process.env.HB_SEED_DEMO === '1' : !isProd
  if (wantDemo && !db.prepare('SELECT COUNT(*) AS n FROM students').get().n) {
    const demo = [
      { id: 'HB-2024-0518', code: 'KX7M2Q', rupees: 420, daily: 150, cap: 90, blocked: [] },
      { id: 'HB-2024-0732', code: 'PD4B9T', rupees: 60, daily: 120, cap: 70, blocked: ['snacks'] },
    ]
    tx(() => {
      for (const s of demo) {
        db.prepare(`INSERT INTO students
          (id, name, code_hash, balance_paise, daily_limit_paise, per_order_cap_paise, blocked, created_at)
          VALUES (?,'',?,?,?,?,?,?)`)
          .run(s.id, keyed(s.code), s.rupees * 100, s.daily * 100, s.cap * 100, JSON.stringify(s.blocked), nowIso())
        db.prepare(`INSERT INTO wallet_ledger
          (student_id, kind, amount_paise, balance_after_paise, ref, note, counter, created_at)
          VALUES (?, 'topup', ?, ?, ?, 'Opening balance', '', ?)`)
          .run(s.id, s.rupees * 100, s.rupees * 100, `opening-${s.id}`, nowIso())
      }
    })
  }
}
seed()

// The real Happy Bites menu is the starting point; from then on the owner edits it in the admin portal.
function seedMenu() {
  if (db.prepare('SELECT COUNT(*) AS n FROM menu_items').get().n) return
  const seedFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'menu-seed.json')
  const { items, offers } = JSON.parse(fs.readFileSync(seedFile, 'utf8'))
  const now = nowIso()

  tx(() => {
    const addItem = db.prepare(
      `INSERT INTO menu_items (id, name, price, cat, type, note, emoji, icon, art, art_props, featured, sold_out, sort, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    for (const i of items) {
      addItem.run(i.id, i.name, i.price, i.cat, i.type, i.note, i.emoji, i.icon, i.art,
        JSON.stringify(i.artProps || {}), i.featured ? 1 : 0, i.soldOut ? 1 : 0, i.sort, now)
    }
    // sample offers are demo content, so they are only created alongside the demo students
    const wantDemo = process.env.HB_SEED_DEMO ? process.env.HB_SEED_DEMO === '1' : !isProd
    if (wantDemo) {
      const addOffer = db.prepare(
        `INSERT INTO offers (id, title, detail, price, was, cat, emoji, icon, art, active, sort, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      for (const o of offers) {
        addOffer.run(o.id, o.title, o.detail, o.price, o.was, o.cat, o.emoji, o.icon, o.art, o.active ? 1 : 0, o.sort, now)
      }
    }
  })
}
seedMenu()

// Dish pictures are files that ship with the app, so keep existing databases pointing at the
// current ones. The owner never edits `icon` (their uploads go in `image`), so nothing is lost.
function syncSeedIcons() {
  const seedFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'menu-seed.json')
  const { items, offers } = JSON.parse(fs.readFileSync(seedFile, 'utf8'))
  tx(() => {
    const item = db.prepare('UPDATE menu_items SET icon = ? WHERE id = ? AND icon IS NOT ?')
    const offer = db.prepare('UPDATE offers SET icon = ? WHERE id = ? AND icon IS NOT ?')
    for (const i of items) if (i.icon) item.run(i.icon, i.id, i.icon)
    for (const o of offers) if (o.icon) offer.run(o.icon, o.id, o.icon)
  })
}
syncSeedIcons()
