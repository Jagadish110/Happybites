import crypto from 'node:crypto'
import { db, tx } from './db.js'
import { HttpError } from './http.js'

const IST = 'Asia/Kolkata'
const DAY_SQL = "to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')"   // IST calendar day of a stored time

export const CATEGORY_IDS = ['tea', 'juices', 'snacks', 'bowls']

// ---- time ----------------------------------------------------------------
const fmt = (opts) => new Intl.DateTimeFormat('en-IN', { timeZone: IST, ...opts })
export const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d)
const clock = (d) => fmt({ hour: 'numeric', minute: '2-digit', hour12: true }).format(d).toLowerCase()

function dayLabel(d) {
  const key = dayKey(d)
  if (key === dayKey(new Date())) return 'Today'
  if (key === dayKey(new Date(Date.now() - 86400000))) return 'Yesterday'
  return fmt({ day: 'numeric', month: 'short' }).format(d)
}

// ---- reads ---------------------------------------------------------------
export const getStudent = (id, t = db) => t.one('SELECT * FROM students WHERE id = $1', [id])

export async function spentToday(studentId, t = db) {
  const r = await t.one(
    `SELECT COALESCE(SUM(total_paise), 0) AS n FROM purchases WHERE student_id = $1 AND ${DAY_SQL} = $2`,
    [studentId, dayKey(new Date())]
  )
  return r.n
}

/** The shape the parent portal renders. Amounts leave the server as rupees. */
export async function studentView(row) {
  const last = await db.one(
    'SELECT total_paise, created_at FROM purchases WHERE student_id = $1 ORDER BY created_at DESC LIMIT 1',
    [row.id]
  )

  const transactions = (await db.all(
    'SELECT * FROM wallet_ledger WHERE student_id = $1 ORDER BY id DESC LIMIT 40',
    [row.id]
  )).map((l) => {
    const when = new Date(l.created_at)
    const where = l.kind === 'purchase' ? l.counter || 'Counter'
      : l.ref.startsWith('pay_') ? 'Razorpay' : l.ref.startsWith('test_pay_') ? 'Test payment' : ''
    return {
      id: `l${l.id}`,
      kind: l.kind === 'purchase' ? 'out' : 'in',
      title: l.note || (l.kind === 'purchase' ? 'Canteen purchase' : 'Wallet top-up'),
      sub: [dayLabel(when), clock(when), where].filter(Boolean).join(' · '),
      amount: l.amount_paise / 100,
    }
  })

  return {
    id: row.id,
    name: row.name,
    klass: row.klass,
    balance: row.balance_paise / 100,
    dailyLimit: row.daily_limit_paise / 100,
    perOrderCap: row.per_order_cap_paise / 100,
    spentToday: (await spentToday(row.id)) / 100,
    cardActive: !!row.card_active,
    blocked: JSON.parse(row.blocked),
    lastSpend: last
      ? `${dayLabel(new Date(last.created_at))} · ₹${last.total_paise / 100}`
      : 'No purchases yet',
    transactions,
  }
}

// ---- writes --------------------------------------------------------------
/**
 * Credit a paid top-up. Safe to call more than once for the same payment:
 * the (kind, ref) uniqueness plus the check below make the second call a no-op,
 * which is what lets the browser callback and Razorpay's webhook both fire.
 */
export function creditTopup({ studentId, amountPaise, ref, note = 'Wallet top-up', after }) {
  return tx(async (t) => {
    // Lock the student first: a second credit for the same payment waits here, then sees the first.
    const row = await t.one('SELECT * FROM students WHERE id = $1 FOR UPDATE', [studentId])
    if (!row) throw new HttpError(404, 'card_not_found', 'No such student')
    const dup = await t.one("SELECT id FROM wallet_ledger WHERE kind = 'topup' AND ref = $1", [ref])
    if (dup) return { applied: false, balancePaise: row.balance_paise }

    const balance = row.balance_paise + amountPaise
    await t.run('UPDATE students SET balance_paise = $1 WHERE id = $2', [balance, studentId])
    await t.run(
      `INSERT INTO wallet_ledger (student_id, kind, amount_paise, balance_after_paise, ref, note, created_at)
       VALUES ($1, 'topup', $2, $3, $4, $5, $6)`,
      [studentId, amountPaise, balance, ref, note, new Date().toISOString()]
    )
    if (after) await after(t)
    return { applied: true, balancePaise: balance }
  })
}

const summarise = (items) =>
  items.map((i) => (i.qty > 1 ? `${i.name} ×${i.qty}` : i.name)).join(', ').slice(0, 140)

/**
 * Take money off a student's wallet for one counter order. Every rule the parent
 * set is checked here, on the server, inside the same transaction as the debit.
 */
export function chargeStudent({ cardId, items, totalPaise, clientRef, staff }) {
  return tx(async (t) => {
    // Lock this student's row: two counters charging the same card queue up here,
    // so the balance and daily-limit checks below always see the latest debit.
    const row = await t.one('SELECT * FROM students WHERE id = $1 FOR UPDATE', [cardId])

    // A retried request (same id) returns the first result instead of charging twice.
    const existing = await t.one('SELECT * FROM purchases WHERE client_ref = $1', [clientRef])
    if (existing) {
      if (existing.student_id !== cardId || existing.total_paise !== totalPaise) {
        throw new HttpError(409, 'idempotency_conflict', 'That request id was already used for a different order')
      }
      return { purchaseId: existing.id, student: await getStudent(existing.student_id, t), replayed: true }
    }

    if (!row) throw new HttpError(404, 'card_not_found', 'This card is not registered')
    if (!row.card_active) throw new HttpError(403, 'card_blocked', `${row.name}'s card is blocked`)

    const blocked = JSON.parse(row.blocked)
    const hit = [...new Set(items.filter((i) => blocked.includes(i.cat)).map((i) => i.name))]
    if (hit.length) {
      throw new HttpError(403, 'category_blocked', `A parent has blocked: ${hit.join(', ')}`, { items: hit })
    }

    if (row.per_order_cap_paise > 0 && totalPaise > row.per_order_cap_paise) {
      throw new HttpError(403, 'over_order_cap', `Over the per-order cap of ₹${row.per_order_cap_paise / 100}`,
        { cap: row.per_order_cap_paise / 100 })
    }

    if (row.daily_limit_paise > 0) {
      const used = await spentToday(row.id, t)
      if (used + totalPaise > row.daily_limit_paise) {
        throw new HttpError(403, 'over_daily_limit',
          `Daily limit of ₹${row.daily_limit_paise / 100} reached (₹${used / 100} spent today)`,
          { limit: row.daily_limit_paise / 100, spent: used / 100 })
      }
    }

    if (row.balance_paise < totalPaise) {
      throw new HttpError(402, 'insufficient_balance',
        `Balance ₹${row.balance_paise / 100}, ₹${(totalPaise - row.balance_paise) / 100} short`,
        { balance: row.balance_paise / 100, short: (totalPaise - row.balance_paise) / 100 })
    }

    const now = new Date().toISOString()
    const purchaseId = `P${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`
    const balance = row.balance_paise - totalPaise

    await t.run('UPDATE students SET balance_paise = $1 WHERE id = $2', [balance, row.id])
    await t.run(
      `INSERT INTO purchases (id, client_ref, student_id, total_paise, items, staff_id, counter, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [purchaseId, clientRef, row.id, totalPaise, JSON.stringify(items), staff.id, staff.counter || '', now]
    )
    await t.run(
      `INSERT INTO wallet_ledger (student_id, kind, amount_paise, balance_after_paise, ref, note, counter, created_at)
       VALUES ($1, 'purchase', $2, $3, $4, $5, $6, $7)`,
      [row.id, totalPaise, balance, purchaseId, summarise(items), staff.counter || '', now]
    )

    return { purchaseId, student: { ...row, balance_paise: balance }, replayed: false }
  })
}

export async function setLimits(studentId, { dailyLimit, perOrderCap, blocked }) {
  await db.run(
    'UPDATE students SET daily_limit_paise = $1, per_order_cap_paise = $2, blocked = $3 WHERE id = $4',
    [dailyLimit * 100, perOrderCap * 100, JSON.stringify(blocked), studentId]
  )
}

export async function setCardActive(studentId, active) {
  await db.run('UPDATE students SET card_active = $1 WHERE id = $2', [active ? 1 : 0, studentId])
}
