// The owner adds cash a parent handed over: find the card, add the amount once.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.HB_DB = ':memory:'
process.env.HB_OPEN_ACCESS = '0'
delete process.env.NODE_ENV
delete process.env.RAZORPAY_KEY_ID
delete process.env.RAZORPAY_KEY_SECRET

let base
let server
let owner
let counter

before(async () => {
  const { createApp } = await import('../app.js')
  server = createApp().listen(0)
  base = `http://localhost:${server.address().port}/api`
  owner = (await call('/staff/login', { method: 'POST', body: { staffId: 'ADMIN', pin: '4321' } })).body.token
  counter = (await call('/staff/login', { method: 'POST', body: { staffId: 'CNT-01', pin: '1234' } })).body.token
})
after(() => server.close())

async function call(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json() }
}

const AARAV = 'HB-2024-0518'
const topup = (body, token = owner) => call('/admin/cash-topup', { method: 'POST', body, token })

test('the owner finds a card by student ID, in any case, or by its secret code', async () => {
  assert.equal((await call(`/admin/students/find?q=${AARAV}`, { token: owner })).body.student.id, AARAV)
  assert.equal((await call('/admin/students/find?q=hb-2024-0518', { token: owner })).body.student.id, AARAV)
  assert.equal((await call('/admin/students/find?q=kx7m2q', { token: owner })).body.student.id, AARAV)
  assert.equal((await call('/admin/students/find?q=NOPE-123', { token: owner })).status, 404)
})

test('cash is added once, even when the same request is sent twice', async () => {
  const first = await topup({ studentId: AARAV, amount: 500, requestId: 'cash-req-0001' })
  assert.equal(first.status, 200)
  assert.equal(first.body.applied, true)
  assert.equal(first.body.student.balance, 920)
  assert.equal(first.body.student.transactions[0].title, 'Cash top-up at the canteen')
  assert.match(first.body.student.transactions[0].sub, /Cash/)

  const again = await topup({ studentId: AARAV, amount: 500, requestId: 'cash-req-0001' })
  assert.equal(again.body.applied, false)
  assert.equal(again.body.student.balance, 920)
})

test('bad amounts, unknown cards and a missing request id are refused', async () => {
  assert.equal((await topup({ studentId: AARAV, amount: 0, requestId: 'cash-req-0002' })).body.error, 'invalid_amount')
  assert.equal((await topup({ studentId: AARAV, amount: 12.5, requestId: 'cash-req-0003' })).body.error, 'invalid_amount')
  assert.equal((await topup({ studentId: AARAV, amount: 99999, requestId: 'cash-req-0004' })).body.error, 'invalid_amount')
  assert.equal((await topup({ studentId: 'NOPE-123', amount: 100, requestId: 'cash-req-0005' })).status, 404)
  assert.equal((await topup({ studentId: AARAV, amount: 100 })).body.error, 'invalid_request')
})

test('only the owner can find cards or add cash, not the counter or a stranger', async () => {
  assert.equal((await call(`/admin/students/find?q=${AARAV}`, { token: counter })).status, 403)
  assert.equal((await topup({ studentId: AARAV, amount: 100, requestId: 'cash-req-0006' }, counter)).status, 403)
  assert.equal((await topup({ studentId: AARAV, amount: 100, requestId: 'cash-req-0007' }, null)).status, 401)
})

test('the owner dashboard shows cash separately from Razorpay', async () => {
  const s = (await call('/admin/summary', { token: owner })).body
  assert.equal(s.wallet.cash, 500)
  assert.equal(s.wallet.collected, 0)
})
