import { useEffect, useState } from 'react'
import { api } from '../api/client.js'

/**
 * Checked by the server. The owner (`role="admin"`) signs in with the admin password
 * alone; counter staff use staff ID + PIN when the counter needs a sign-in.
 */
export default function StaffSignInForm({ role, onSignedIn, autoFocus = true }) {
  const [staffId, setStaffId] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [demo, setDemo] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    api.meta().then((m) => { setDemo(m.demo); setOpen(m.openAccess) }).catch(() => {})
  }, [])

  const owner = role === 'admin'
  // The owner always needs the password; the counter can be left open while testing.
  const ready = owner ? pin.length > 0 : open || (staffId.trim().length >= 2 && pin.length >= 4)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const staff = await api.staff.login(owner ? '' : staffId.trim(), pin)
      if (role && staff.role !== role) {
        await api.staff.logout()
        setError('This area is for the owner. Use the admin sign-in.')
      } else {
        onSignedIn(staff)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      {owner ? (
        <label className="field">
          <span>Admin password</span>
          <input
            type="password" placeholder="••••••••" autoFocus={autoFocus} autoComplete="current-password"
            value={pin} onChange={(e) => { setPin(e.target.value); setError('') }}
          />
        </label>
      ) : (
      <>
      <label className="field">
        <span>Staff ID</span>
        <input
          type="text" placeholder={role === 'admin' ? 'ADMIN' : 'CNT-01'} autoFocus={autoFocus}
          autoComplete="username" value={staffId} onChange={(e) => { setStaffId(e.target.value); setError('') }}
        />
      </label>

      <label className="field">
        <span>PIN</span>
        <input
          className="otp-input" type="password" inputMode="numeric" maxLength={8}
          placeholder="••••" autoComplete="current-password"
          value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError('') }}
        />
      </label>
      </>
      )}

      {error && <p className="form-error">{error}</p>}

      <button className="btn block" type="submit" disabled={!ready || busy}>
        {busy ? 'Checking…' : 'Sign in'}
      </button>

      {!owner && (open ? (
        <p className="auth-demo">Test mode: type anything, or nothing, and it opens.</p>
      ) : demo && (
        <p className="auth-demo">Demo PIN — counter <strong>CNT-01 / 1234</strong></p>
      ))}
    </form>
  )
}
