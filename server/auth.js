import { db } from './db.js'
import { config, openAccess } from './config.js'
import { keyed, newToken } from './security.js'
import { HttpError } from './http.js'

const unauthorized = () => new HttpError(401, 'unauthorized', 'Please sign in again')

export async function issueSession(kind, subject, studentIds = []) {
  await db.run('DELETE FROM sessions WHERE expires_at < $1', [new Date().toISOString()])

  const token = newToken()
  const hash = keyed(token)
  const expires = new Date(Date.now() + config.sessionHours * 3600 * 1000).toISOString()

  await db.run('INSERT INTO sessions (token_hash, kind, subject, expires_at) VALUES ($1,$2,$3,$4)',
    [hash, kind, subject, expires])
  for (const id of studentIds) await linkStudent(hash, id)
  return token
}

export async function linkStudent(hash, studentId) {
  await db.run(
    'INSERT INTO session_students (token_hash, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [hash, studentId]
  )
}

async function readSession(req, kind) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '')
  if (!m) throw unauthorized()
  const hash = keyed(m[1])
  const s = await db.one('SELECT * FROM sessions WHERE token_hash = $1', [hash])
  if (!s || s.kind !== kind || s.expires_at < new Date().toISOString()) throw unauthorized()
  return s
}

// Express 4 does not catch errors from async middleware, so hand them to next().
const handled = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export const requireParent = handled(async (req, _res, next) => {
  const s = await readSession(req, 'parent')
  req.session = {
    hash: s.token_hash,
    studentIds: (await db.all('SELECT student_id FROM session_students WHERE token_hash = $1', [s.token_hash]))
      .map((r) => r.student_id),
  }
  next()
})

export const requireStaff = (...roles) => handled(async (req, _res, next) => {
  if (openAccess() && roles.includes('counter')) {
    // Testing: nobody has to sign in. A real session is still recognised if one was sent.
    let staff = null
    let hash = ''
    try {
      const s = await readSession(req, 'staff')
      hash = s.token_hash
      staff = await db.one('SELECT id, name, role, counter FROM staff WHERE id = $1', [s.subject])
    } catch { /* no session: that is fine in open access */ }
    req.staff = staff || { id: 'OPEN', name: 'Counter', role: 'counter', counter: 'Counter 1' }
    req.session = { hash }
    return next()
  }

  const s = await readSession(req, 'staff')
  const staff = await db.one('SELECT id, name, role, counter FROM staff WHERE id = $1', [s.subject])
  if (!staff) throw unauthorized()
  if (!roles.includes(staff.role)) throw new HttpError(403, 'forbidden', 'That needs an admin sign-in')
  req.staff = staff
  req.session = { hash: s.token_hash }
  next()
})

export async function endSession(hash) {
  await db.run('DELETE FROM sessions WHERE token_hash = $1', [hash])
}

/** A parent may only act on students whose card code they have entered this session. */
export function ownStudent(req, studentId) {
  if (!req.session.studentIds.includes(studentId)) {
    throw new HttpError(403, 'forbidden', 'That card is not linked to this account')
  }
}
