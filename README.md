# Happybites — campus canteen

A prepaid canteen wallet. Parents top up their child's card with Razorpay; at the
counter staff scan the card and the wallet is charged; the owner watches the money
in the admin portal.

React + Vite on the front, a small Node server (Express + Postgres) behind it. In production
the database is Supabase; in development a local Postgres (PGlite) runs inside Node, so no
account is needed to work on it.

## Run it

```bash
npm install
cp .env.example .env        # then fill it in (see "Razorpay setup")
npm run dev:all             # website on :5180, API on :8787
```

Open http://localhost:5180/. Without a `.env` it runs in demo mode (see "Demo logins")
and top-ups use a **simulated test checkout** (see "Test checkout"), so the whole flow
can be tried before any Razorpay account exists.

| Command | What it does |
| --- | --- |
| `npm run dev:all` | website + API together |
| `npm run server` | API only |
| `npm run build` then `npm start` | one server hosting the built site and the API |
| `npm run test:server` | the payment and wallet tests (local PGlite) |
| `DATABASE_URL=postgres://… npm run test:server` | the same tests against a real Postgres. Use an empty throwaway database, never the live one |

## The three sides

| Route | Who | What it does |
| --- | --- | --- |
| `/` | Counter | Tap dishes, search, then **Scan card & charge**. No staff ID or password: anyone at the counter can scan. The camera reads the student's QR (student ID), with manual entry as a fallback. |
| `/parent` | Parents | Sign in with the secret code on the back of the card. See the wallet and history, **top up through Razorpay**, set daily / per-order limits and blocked categories, block the card. |
| `/admin` | Owner | Owner PIN only. Today's sales, all-time earnings, day / week / month trend, most-selling items, and **where the money is**. Add and edit dishes (name, price, photo), mark sold out, create and switch offers. |

### Demo logins (dev only)

- Parent card codes: `KX7M2Q` (HB-2024-0518), `PD4B9T` (HB-2024-0732)
- Counter staff: `CNT-01` / `1234`
- Owner: `ADMIN` / `4321`

### Testing mode: open access

While the app is being tested, sign-in is switched off: the counter needs no staff login,
`/admin` opens with any ID and PIN (or none), and `/parent` opens with any code. A real
card code still opens just that child; anything else shows the first demo students.
Prices, parent limits, blocked cards and balances are still enforced on the server.

It is on by default in development and **off in production**. Control it with
`HB_OPEN_ACCESS=1` (on) or `HB_OPEN_ACCESS=0` (off, the demo logins below apply).
The startup log says which mode is running. Turn it off before real students use it:
with it on, anyone who can reach the server can charge a card whose student ID they know.

In production (`NODE_ENV=production`) none of these exist: set `COUNTER_PIN`,
`ADMIN_PIN` and `APP_SECRET` before the first start, and no demo students are created.

## How the money moves

1. **Parent pays** — the server asks Razorpay for an order for exactly the amount
   chosen, the browser opens Razorpay Checkout, the parent pays by UPI / card /
   netbanking.
2. **Razorpay → your bank** — Razorpay collects the payment and settles it into the
   bank account on your Razorpay dashboard, on its normal settlement schedule. That
   is how the money reaches the owner. This app does not move bank money itself.
3. **Wallet is credited** — only after the server verifies the payment, either from
   the signed callback the browser sends or from Razorpay's signed webhook
   (whichever arrives first; the second is ignored, so it can never double-credit).
4. **Counter charge** — scanning a card subtracts the order total from the student's
   wallet and records a sale. This is a ledger entry: the cash is already in your
   bank from step 2. The admin **Where the money is** panel shows *paid in*,
   *spent at the counter* and *still in wallets* so the books can be checked.

**The server prices every order.** The counter sends only which dishes and how many,
plus the total it showed the customer. The server looks up the current price,
category and availability itself, and ignores any name, price or category the browser
might send. If the owner changed a price in the meantime the charge is refused with
"Prices have changed" and the counter refreshes, so a stale screen can never charge
the wrong amount, and a tampered request cannot be cheaper or sidestep a parent's
blocked category.

Every rule a parent sets (daily limit, per-order cap, blocked categories, blocked
card) is enforced on the server at charge time, inside the same transaction as the
debit. Amounts are stored as integer paise, and the wallet ledger always adds up to
the balance (tested).

## Test checkout (no Razorpay account needed)

With no Razorpay keys, the top-up page shows a **Test mode** banner and **Pay** opens a
simulated Razorpay-style window: pick Google Pay, PhonePe, Paytm, BHIM, card, netbanking
or wallet, approve, and the wallet is credited. A "Simulate a declined payment" tick
shows the failure screen. It goes through the same order, pay and verify steps as the
real thing, so switching to Razorpay changes nothing else.

It is safe by construction:

- It only exists in development. With `NODE_ENV=production` it is off even if
  `HB_TEST_GATEWAY=1` is set, and it switches itself off as soon as real Razorpay keys
  are present. Set `HB_TEST_GATEWAY=0` to turn it off in development too.
- Simulated money is labelled **TEST payment** in the parent history, and is never
  counted in the owner "Paid in by parents" figure. The admin dashboard shows a separate
  note with the test amount.
- Tests (`npm run test:server`) check both the flow and the production lockout.

## Razorpay setup

1. Create a Razorpay account and open **Account & Settings → API Keys**. Generate
   **test** keys first (`rzp_test_…`).
2. Put them in `.env`:
   ```
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxx
   RAZORPAY_KEY_SECRET=xxxxxxxx
   ```
   The secret stays on the server. Only the public key id is ever sent to the browser.
3. **Webhook** (so a payment is credited even if the parent closes the tab): in the
   dashboard go to **Webhooks → Add**, URL `https://YOUR-DOMAIN/api/razorpay/webhook`,
   event `payment.captured`, choose a secret and put it in
   `RAZORPAY_WEBHOOK_SECRET`. For local testing use a tunnel such as ngrok.
4. Restart the server. The startup log says `Razorpay: test keys loaded`, and the
   simulated checkout switches itself off.
5. Pay with Razorpay's test UPI / card details. Move to live keys only after a full test.

## Before real money

- **Use HTTPS.** Browsers only allow the camera on `https` or `localhost`.
- Set `NODE_ENV=production`, a long random `APP_SECRET`, `COUNTER_PIN` and `ADMIN_PIN`.
- Set `DATABASE_URL` to the Supabase database (see "Database: Supabase"). Supabase Pro
  takes daily backups; the local `server/data/` folder is only for development and is git-ignored.
- Dish photos are stored in the database and sent with the menu, which is fine for a
  canteen-sized menu. If it grows to hundreds of photos, move them to files.
- Students are demo data. A production import (name, class, student ID, secret code)
  and printed cards with the QR are still to do.
- Not built yet: refunds, receipts / SMS, Razorpay payouts reconciliation reports,
  card re-issue when a secret code is lost.

## Database: Supabase

All the data (students, wallets, the ledger, the menu, sessions) is in Postgres.

- **Development:** leave `DATABASE_URL` empty. The server starts a local Postgres (PGlite)
  that keeps its files in `server/data/pglite` (`HB_DB` changes the folder; `:memory:` keeps
  nothing). The startup log says which database is in use.
- **Production:** create a Supabase project (region **Mumbai, ap-south-1**), open
  **Connect**, copy the **Transaction pooler** connection string (port 6543), put your
  database password in it and set it as `DATABASE_URL`. On first start the server creates
  the tables and the first-run data itself; there is nothing to run by hand.
- The browser never talks to Supabase. Only the server does, with the database password,
  and every table has row level security switched on with no policies, so Supabase's
  public API keys can read nothing.
- Money safety: a counter charge locks that student's row (`SELECT … FOR UPDATE`) for the
  balance and limit checks and the debit, so two counters scanning the same card at once
  can never overspend it (`server/test/concurrency.test.js` fires 30 charges at once).

## The menu

Dishes, prices, sold-out flags and offers live in the server database, seeded once from
`server/menu-seed.json` (the printed Happy Bites board). The owner changes them in
`/admin`; every counter picks the change up within 30 seconds, or at once when its tab
regains focus. Orders already in a basket are re-priced automatically, and a dish that
sells out or an offer that ends drops out of the basket. Past sales keep the price they
were made at.

## Layout

```
server/            Express API, Postgres ledger, Razorpay, tests
  db.js            Postgres connection (Supabase or local PGlite), tables, first-run data
  wallet.js        top-ups and charges (all the money rules)
  razorpay.js      orders and signature checks
  menu.js          dishes, offers and server-side order pricing
  menu-seed.json   the starting menu
  reports.js       owner dashboard queries
  test/            payment tests against a fake Razorpay
src/               React app
  api/client.js    talks to the server
  pages/           counter, parent/, admin/
public/icons/      dish pictures (built by tools/)
```
