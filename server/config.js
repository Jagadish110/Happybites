// Everything tunable comes from the environment (see .env.example).
// Razorpay keys are read at the moment they are used, so they can be changed
// without touching code — and never reach the browser.

export const isProd = process.env.NODE_ENV === 'production'

export const config = {
  port: Number(process.env.API_PORT) || Number(process.env.PORT) || 8787,
  appSecret: process.env.APP_SECRET || (isProd ? '' : 'dev-only-secret-change-me'),
  topupMin: 10,
  topupMax: Number(process.env.TOPUP_MAX) || 10000,
  maxOrderRupees: 20000,
  dailyTarget: Number(process.env.DAILY_TARGET) || 10000,
  sessionHours: 12,
}

if (isProd) {
  // Name every missing setting at once (names only, never values), so a host's settings page can be fixed in one go.
  // Only APP_SECRET stops the start; without DATABASE_URL the server falls back to the built-in database.
  const missing = ['DATABASE_URL', 'ADMIN_PASSWORD', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']
    .filter((k) => !process.env[k])
  if (config.appSecret.length < 24) {
    missing.unshift(process.env.APP_SECRET
      ? `APP_SECRET (set, but only ${process.env.APP_SECRET.length} characters; needs 24+)`
      : 'APP_SECRET')
  }
  console.log(`Settings present: ${Object.keys(process.env).filter((k) => /^(APP_|DATABASE_|ADMIN_|RAZORPAY_|HB_)/.test(k)).sort().join(', ') || 'none'}`)
  if (missing.some((m) => m.startsWith('APP_SECRET'))) {
    throw new Error(`Missing settings: ${missing.join(', ')}`)
  }
  if (missing.length) console.warn(`Missing settings (server still starts): ${missing.join(', ')}`)
}

/**
 * Testing switch. When on, the counter needs no staff sign-in and the admin and
 * parent logins accept whatever is typed. It is ON in development and OFF in
 * production unless HB_OPEN_ACCESS=1 is set on purpose. Set HB_OPEN_ACCESS=0 to
 * require real sign-ins in development too.
 */
export const openAccess = () =>
  process.env.HB_OPEN_ACCESS ? process.env.HB_OPEN_ACCESS === '1' : !isProd
