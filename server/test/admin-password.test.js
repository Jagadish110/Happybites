// ADMIN_PASSWORD sets the owner's password, also on a database created with another one.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.HB_DB = ':memory:'
process.env.ADMIN_PASSWORD = 'happy123bites'
delete process.env.HB_OPEN_ACCESS
delete process.env.NODE_ENV

let base
let server

before(async () => {
  const { createApp } = await import('../app.js')
  server = createApp().listen(0)
  base = `http://localhost:${server.address().port}/api`
})
after(() => {
  server.close()
  delete process.env.ADMIN_PASSWORD
})

const login = async (body) => {
  const res = await fetch(`${base}/staff/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}

test('the owner signs in with ADMIN_PASSWORD and nothing else', async () => {
  const ok = await login({ password: 'happy123bites' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.staff.role, 'admin')
  assert.equal((await login({ password: '4321' })).status, 401, 'the old demo PIN no longer works')
  assert.equal((await login({ password: 'HAPPY123BITES' })).status, 401, 'case matters')
})
