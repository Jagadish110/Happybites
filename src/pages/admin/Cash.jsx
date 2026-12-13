import { useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { TOPUP_PRESETS } from '../../data/menu.js'
import { api } from '../../api/client.js'
import { SearchIcon, WalletIcon } from '../../components/Icons.jsx'

// one id per top-up, so a double click or a retry is credited once (getRandomValues also works on plain http)
const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')

/** A parent hands over cash: find the card by student ID or secret code, then add the amount. */
export default function Cash() {
  const { say } = useOutletContext()
  const [query, setQuery] = useState('')
  const [student, setStudent] = useState(null)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const requestId = useRef(newRequestId())
  const amountBox = useRef(null)

  const find = async (e) => {
    e.preventDefault()
    if (!query.trim()) return
    setBusy(true)
    setError('')
    try {
      const { student: found } = await api.admin.findStudent(query.trim())
      setStudent(found)
      setAmount('')
      requestId.current = newRequestId()
      setTimeout(() => amountBox.current?.focus(), 0)
    } catch (err) {
      setStudent(null)
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const value = Number(amount)
  const valid = Number.isInteger(value) && value >= 10 && value <= 10000

  const add = async (e) => {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    try {
      const out = await api.admin.cashTopup(student.id, value, requestId.current)
      setStudent(out.student)
      setAmount('')
      requestId.current = newRequestId()
      say(`₹${value.toLocaleString('en-IN')} cash added to ${out.student.id} · balance ₹${out.student.balance}`)
    } catch (err) {
      say(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page page-narrow">
      <h1 className="page-title">Add cash</h1>
      <p className="page-sub">When a parent pays cash at the canteen, find the card and add the amount to its wallet.</p>

      <form className="panel" onSubmit={find}>
        <label className="field" style={{ marginBottom: 12 }}>
          <span>Student ID or secret code</span>
          <input
            type="text" placeholder="HB-2024-0518 or KX7M2Q" autoFocus autoComplete="off"
            value={query} onChange={(e) => { setQuery(e.target.value); setError('') }}
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn inline-btn" type="submit" disabled={!query.trim() || busy}>
          <SearchIcon width={16} height={16} />
          <span>{busy && !student ? 'Finding…' : 'Find card'}</span>
        </button>
      </form>

      {student && (
        <form className="panel" onSubmit={add}>
          <div className="panel-head">
            <h2 className="mono">{student.id}</h2>
            <span className={'pill' + (student.cardActive ? ' green' : ' danger')}>
              {student.cardActive ? 'Card active' : 'Card blocked'}
            </span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>Wallet balance <strong>₹{student.balance}</strong></p>

          <div className="amount-grid">
            {TOPUP_PRESETS.map((a) => (
              <button
                key={a} type="button"
                className={'amount-opt' + (value === a ? ' active' : '')}
                onClick={() => setAmount(String(a))}
              >
                ₹{a}
              </button>
            ))}
          </div>

          <label className="field" style={{ marginTop: 16 }}>
            <span>Cash received (₹10 – ₹10000)</span>
            <input
              ref={amountBox} type="number" min="10" max="10000" step="1" placeholder="e.g. 500"
              value={amount} onChange={(e) => setAmount(e.target.value)}
            />
          </label>

          <button className="btn block inline-btn" type="submit" disabled={!valid || busy}>
            <WalletIcon width={16} height={16} />
            <span>{busy ? 'Adding…' : `Add ₹${valid ? value.toLocaleString('en-IN') : 0} to ${student.id}`}</span>
          </button>
        </form>
      )}
    </div>
  )
}
