// Many counters charging the same card at the same moment must never take more than
// the wallet holds. Run against a real Postgres (DATABASE_URL) this exercises the row
// lock in chargeStudent; against PGlite it still checks the totals add up.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.HB_DB = ':memory:'
process.env.HB_OPEN_ACCESS = '1'          // the counter needs no sign-in, so the test can fire freely
delete process.env.NODE_ENV
delete process.env.RAZORPAY_KEY_ID
delete process.env.RAZORPAY_KEY_SECRET

let base
let server
let db

before(async () => {
  const { createApp } = await import('../app.js')
  ;({ db } = await import('../db.js'))
  server = createApp().listen(0)
  base = `http://localhost:${server.address().port}/api`
})
after(async () => {
  server.close()
  await db.close()
})

const AARAV = 'HB-2024-0518'

const charge = (key) => fetch(`${base}/charge`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ cardId: AARAV, items: [{ id: 't10', qty: 1 }], total: 20, idempotencyKey: key }),
}).then(async (r) => ({ status: r.status, body: await r.json() }))

test('30 charges at once on one card never overspend it', async () => {
  // ₹420 in the wallet, no parent limits, ₹20 a puff: exactly 21 can be paid for.
  await db.run('UPDATE students SET balance_paise = 42000, daily_limit_paise = 0, per_order_cap_paise = 0 WHERE id = $1', [AARAV])

  const results = await Promise.all(Array.from({ length: 30 }, (_, i) => charge(`race-key-${String(i).padStart(4, '0')}`)))
  const ok = results.filter((r) => r.status === 200)
  const short = results.filter((r) => r.body.error === 'insufficient_balance')

  assert.equal(ok.length, 21, 'exactly as many puffs as the balance covers')
  assert.equal(short.length, 9, 'the rest are refused for balance, not errors')
  assert.equal((await db.one('SELECT balance_paise FROM students WHERE id = $1', [AARAV])).balance_paise, 0)

  const sold = await db.one("SELECT COALESCE(SUM(amount_paise), 0) AS n FROM wallet_ledger WHERE student_id = $1 AND kind = 'purchase'", [AARAV])
  assert.equal(sold.n, 21 * 2000, 'the ledger records exactly the 21 sales')
})

test('the same request sent twice at once is charged once', async () => {
  await db.run('UPDATE students SET balance_paise = 10000 WHERE id = $1', [AARAV])
  const [a, b] = await Promise.all([charge('twin-key-0001'), charge('twin-key-0001')])
  assert.deepEqual([a.status, b.status], [200, 200], 'both get an answer')
  assert.equal([a, b].filter((r) => r.body.replayed).length, 1, 'one of them is the replay')
  const sales = await db.one("SELECT COUNT(*) AS n FROM purchases WHERE client_ref = 'twin-key-0001'")
  assert.equal(sales.n, 1)
  assert.equal((await db.one('SELECT balance_paise FROM students WHERE id = $1', [AARAV])).balance_paise, 8000)
})
