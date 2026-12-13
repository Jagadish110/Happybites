import { useCallback, useEffect, useRef, useState } from 'react'
import { CloseIcon } from './Icons.jsx'

/**
 * Scans a student card at the counter.
 *
 * Asks for the camera, shows the live view and watches for the card's code with
 * the browser's BarcodeDetector, or jsQR (QR only) where there is none, as on
 * Windows and iPhone. The card number can always be keyed in by hand.
 *
 * The camera only works on https or localhost — on a plain http LAN address
 * the browser blocks it, so we say so instead of failing silently.
 */
export default function CardScanner({ open, amount, onClose, onScan, onTimeout, seconds = 30 }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const loopRef = useRef(0)

  const [status, setStatus] = useState('starting')   // starting | live | denied | insecure | unsupported
  const [detail, setDetail] = useState('')
  const [manual, setManual] = useState('')
  const [left, setLeft] = useState(seconds)
  const timeoutRef = useRef(onTimeout)
  timeoutRef.current = onTimeout

  const stop = useCallback(() => {
    cancelAnimationFrame(loopRef.current)
    window.clearTimeout(loopRef.current)
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false

    const start = async () => {
      if (!window.isSecureContext) {
        setStatus('insecure')
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unsupported')
        return
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => {})
        }
        setStatus('live')
        watch()
      } catch (err) {
        setStatus(err?.name === 'NotAllowedError' ? 'denied' : 'unsupported')
        setDetail(err?.message || '')
      }
    }

    // returns a function that reads the code in the current video frame, if any
    const makeReader = async () => {
      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
        return async (video) => (await detector.detect(video))[0]?.rawValue
      }
      const { default: jsQR } = await import('jsqr')
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      return async (video) => {
        const { videoWidth: w, videoHeight: h } = video
        if (!w) return undefined
        canvas.width = w
        canvas.height = h
        ctx.drawImage(video, 0, 0)
        return jsQR(ctx.getImageData(0, 0, w, h).data, w, h)?.data
      }
    }

    const watch = async () => {
      let read
      try {
        read = await makeReader()
      } catch {
        setStatus('unsupported')
        setDetail('the code reader did not load')
        return
      }

      const tick = async () => {
        if (cancelled || !videoRef.current) return
        try {
          const value = (await read(videoRef.current))?.trim()
          if (value && !cancelled) {
            stop()
            onScan(value)
            return
          }
        } catch { /* a frame that could not be read; try the next one */ }
        loopRef.current = window.setTimeout(() => requestAnimationFrame(tick), 220)
      }
      tick()
    }

    start()
    return () => {
      cancelled = true
      stop()
    }
  }, [open, onScan, stop])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // No card within the time limit: stop the camera and let the counter start a fresh order.
  useEffect(() => {
    if (!open) return undefined
    const tick = window.setInterval(() => setLeft((s) => s - 1), 1000)
    return () => {
      window.clearInterval(tick)
      setLeft(seconds)
    }
  }, [open, seconds])

  useEffect(() => {
    if (open && left <= 0) {
      stop()
      timeoutRef.current?.()
    }
  }, [open, left, stop])

  if (!open) return null

  const submitManual = (e) => {
    e.preventDefault()
    const value = manual.trim()
    if (value.length >= 4) {
      stop()
      onScan(value)
    }
  }

  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Scan student card">
      <div className="modal-scrim" onClick={onClose} />

      <div className="order-modal scanner">
        <div className="modal-head">
          <h2>Scan student card</h2>
          <span className={'scan-timer' + (left <= 10 ? ' low' : '')} aria-live="polite">{Math.max(left, 0)}s</span>
          <button className="modal-close" onClick={onClose} aria-label="Close scanner">
            <CloseIcon />
          </button>
        </div>

        <div className="scan-stage">
          <video ref={videoRef} playsInline muted className="scan-video" />
          <div className="scan-frame" aria-hidden="true" />

          {status !== 'live' && (
            <div className="scan-msg">
              {status === 'starting' && <p>Asking for the camera…</p>}
              {status === 'denied' && (
                <p>Camera permission was refused. Allow it in the browser&rsquo;s address bar, or type the student ID in below.</p>
              )}
              {status === 'insecure' && (
                <p>
                  The camera only opens on <strong>https</strong> or <strong>localhost</strong>. On a plain
                  http address the browser blocks it — type the student ID in below for now.
                </p>
              )}
              {status === 'unsupported' && (
                <p>No camera available here{detail ? ` (${detail})` : ''}. Type the student ID in below.</p>
              )}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <p className="scan-hint">
            {status === 'live'
              ? 'Hold the card’s QR code inside the frame'
              : 'Camera unavailable — type the student ID printed on the card'}
          </p>

          <form className="scan-manual" onSubmit={submitManual}>
            <input
              type="text" placeholder="Student ID, e.g. HB-2024-0518"
              value={manual} onChange={(e) => { setManual(e.target.value); setLeft(seconds) }}
            />
            <button className="btn" type="submit" disabled={manual.trim().length < 4}>
              Charge ₹{amount}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
