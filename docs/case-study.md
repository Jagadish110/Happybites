# Happybites: a prepaid wallet for a campus canteen

**Role:** Design and full-stack development
**Stack:** React 18, Vite, Express, SQLite, Razorpay
**Type:** Client project (web app, three portals)
**Status:** Working end to end in testing. Live Razorpay keys and the real student list are still to be connected before launch.

---

## The brief

A campus canteen wanted to stop handling cash and small change at the counter, and to give parents control over what their children spend. The owner also wanted a clear view of sales without counting at the end of the day.

The idea: every student gets a card with a QR code. Parents top up a prepaid wallet online. At the counter, staff tap the dishes, scan the card, and the order is paid.

## The problem

Three groups need three very different things from the same system.

| Who | What they need |
| --- | --- |
| **Counter staff** | Speed. A queue of hungry students is waiting. Every extra tap costs time. |
| **Parents** | Trust and control. Add money safely, set limits, see where it went. |
| **Owner** | A true picture of sales, and confidence that the wallet money adds up. |

Since the product holds real money, the hard part was not the screens. It was making sure the numbers can never be wrong, even if a screen is stale, a request is tampered with, or the same payment arrives twice.

## The solution

One web app, split into three portals, each built for its own user.

### 1. Counter (`/`)
- Dishes laid out as large tap targets with real food photography, grouped into categories, with search from the header.
- Tap a card to add one. Plus and minus appear in place, so a basket takes seconds.
- **Scan card & charge** opens the camera, reads the student's QR code, and charges the wallet. Typing the student ID is the fallback.
- No staff login. Anyone at the counter can scan, which keeps the queue moving.

### 2. Parent portal (`/parent`)
- Sign in with the secret code on the back of the child's card.
- Link several children to one account.
- Top up through Razorpay (UPI, cards, netbanking).
- Set a daily limit, a per-order cap, and block whole food categories such as snacks. Block or unblock the card at any time.
- Spend history for every child.

### 3. Owner dashboard (`/admin`)
- Today's sales, earnings since day one, and trends by day, week and month.
- Best-selling items.
- A **Where the money is** panel: paid in by parents, spent at the counter, and still sitting in wallets, so the books can be checked at a glance.
- Edit dishes (name, price, photo), mark items sold out, and run offers that appear on every counter automatically.

## Design

The look is warm and appetising: a cream background with tomato-red accents, soft rounded cards, and real food images cut out and normalised so every dish sits cleanly in its card. The counter screen is built around thumb-sized targets, and every portal works on phone, tablet and laptop.

I prepared the dish pictures with a small image pipeline (crop, normalise, cut out the background) so a mixed set of photos reads as one consistent menu.

## Engineering decisions worth calling out

**The server is the source of truth for money.**
The counter only sends which dishes were chosen and how many. The server looks up current prices, categories and availability itself and calculates the total. If the owner changed a price while a basket was open, the charge is refused with a clear message and the counter refreshes, so a stale screen cannot charge the wrong amount. A tampered request cannot be cheaper or get around a parent's blocked category.

**Parent rules are enforced where they cannot be skipped.**
Daily limit, per-order cap, blocked categories and blocked cards are checked inside the same database transaction as the debit.

**Money is handled as integer paise,** never floating-point rupees, and the wallet ledger always adds up to the balance (covered by tests).

**Payments are idempotent.**
Razorpay payments are confirmed two ways: a signed callback from the browser and a signed webhook from Razorpay. Whichever arrives first credits the wallet; the second is ignored, so a payment can never be credited twice. Counter charges carry a request ID for the same reason, so a double tap or a retry on a bad connection charges once.

**The Razorpay secret never reaches the browser.** The amount comes from the stored order, not from the client, and every signature is verified with HMAC-SHA256.

**Secrets at rest.** Session tokens and card codes are stored as keyed hashes, PINs with scrypt, and login attempts are throttled.

**A test checkout so the whole flow can be demonstrated before Razorpay is live.**
A simulated Razorpay-style window (Google Pay, PhonePe, Paytm, cards, a "declined" option) runs through the same order, pay and verify steps as the real thing. It is development-only, labelled TEST, kept out of the owner's real "paid in" figure, and switches itself off in production or when real keys are present.

**A testing switch for sign-in.**
During testing the app can run with sign-in turned off so the client can click through every portal freely. It is on by default in development and off in production, with a single setting to control it. Prices, limits and balances are still enforced either way.

## Quality

- 32 automated server tests covering top-ups, duplicate payments, signature checks, charges, parent limits, price changes, the owner reports, the test checkout, its production lock-out, and open-access mode.
- Browser-checked in all three portals.

## What I would highlight

- Designed and built a complete three-sided product alone: UI, API, database, payments and reporting.
- Treated it as a money system first: server-side pricing, transactional limits, idempotent payments, and an auditable ledger.
- Made it demonstrable to a client before real payment credentials existed, without any risk of test money mixing with real money.

## What is next

- Connect live Razorpay keys and the webhook, then test with small real payments.
- Import the real student list and print the cards with QR codes.
- Add refunds, receipts and SMS, and a way to re-issue a lost card.
- Decide the payout model if more than one canteen joins (holding funds and settling to restaurants would use Razorpay Route).
- Switch sign-in back on and host the app on HTTPS, which the camera scanner needs.

---

### Before you publish this

- Add the client's name and your own results only once they are real (launch date, number of students, orders per day). The app has not launched yet, so this page deliberately makes no usage claims.
- Add 4 to 6 screenshots: the counter with a basket open, the scan screen, the parent top-up and limits, and the owner dashboard.
