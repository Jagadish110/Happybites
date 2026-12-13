import { Link } from 'react-router-dom'
import LegalLinks from '../components/LegalLinks.jsx'

// Fill these in with the canteen owner's real details before publishing.
// They should match the details given to Razorpay.
const BIZ = {
  name: '[Canteen legal business name]',
  address: '[Full postal address with PIN code]',
  email: '[Support email address]',
  phone: '[Support phone number]',
  hours: '9am – 6pm, Monday to Saturday',
  city: '[City]',
}
const UPDATED = '27 November 2026'

const PAGES = {
  terms: {
    title: 'Terms and Conditions',
    sections: [
      ['About these terms', `Happybites is a prepaid canteen wallet run by ${BIZ.name} ("we"). By using this website or topping up a wallet you accept these terms.`],
      ['Who can use it', 'Wallets are topped up by a parent or guardian of the student. Students use the wallet at the canteen counter with their student card.'],
      ['The wallet', 'Money added is held as canteen credit for the linked student. It can be spent only at this canteen. It earns no interest, cannot be withdrawn as cash and cannot be moved to another person.'],
      ['Student card', 'Anyone holding the card or knowing the student ID may be able to buy at the counter. Keep the card safe, keep the secret code private, and block the card from the parent portal as soon as it is lost.'],
      ['Limits set by parents', 'Parents can set a daily limit, a per-order limit, block food categories and block the card. The counter applies these when the card is charged.'],
      ['Prices and food', 'Prices are in Indian rupees and may change. The price shown when the order is charged applies. Food is served at the counter; nothing is shipped or delivered. Please tell the counter about any allergy before ordering.'],
      ['Payments', 'Online top-ups are processed by Razorpay under its own terms. We do not see or store your card, UPI or bank details.'],
      ['Refunds', 'See the Refund and Cancellation Policy.'],
      ['Changes and law', `We may update these terms and will change the date above when we do. Indian law applies, and the courts of ${BIZ.city} have jurisdiction.`],
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    sections: [
      ['Who we are', `${BIZ.name}, ${BIZ.address}.`],
      ['What we hold', 'Student ID; the card secret code in scrambled form; wallet balance, top-ups and purchases; and the spending limits a parent sets.'],
      ['Payments', 'Razorpay collects your phone number and payment details on its own secure page. We receive a payment reference and the amount, not your card, UPI or bank details.'],
      ['Camera', 'The counter uses the camera only to read the code on a student card. No photos or video are saved or sent anywhere.'],
      ['Why we use it', 'To run the wallet, charge orders, apply parent limits, show spending history and keep accounts.'],
      ['Who we share it with', 'Razorpay for payments, the companies that host this website, and authorities where the law requires. We do not sell data or use it for advertising.'],
      ['Browser storage', 'The site keeps a sign-in token in your browser so you stay signed in. It uses no advertising cookies.'],
      ['Children', 'Student information is used only to run the canteen wallet. A parent or guardian may ask to see, correct or delete it.'],
      ['How long we keep it', 'While the student has a wallet, and afterwards only as long as accounting and legal rules require.'],
      ['Questions', `Write to ${BIZ.email} or call ${BIZ.phone}.`],
    ],
  },
  refund: {
    title: 'Refund and Cancellation Policy',
    sections: [
      ['Failed or double payments', 'If money left your account but the wallet was not credited, or you were charged twice, contact us with the payment reference. After checking, we credit the wallet or refund the extra amount to the original payment method.'],
      ['Unused wallet balance', 'If a student leaves the school or stops using the canteen, a parent can ask for the unused balance to be refunded.'],
      ['Canteen orders', 'An order can be cancelled before the food is handed over. If an order was charged wrongly, tell the counter the same day and the amount is returned to the wallet.'],
      ['How to ask', `Email ${BIZ.email} or call ${BIZ.phone} with the student ID, the date, the amount and the payment reference.`],
      ['How long it takes', 'We reply within 3 working days. Approved refunds are started within 7 working days. The bank may take another 5 to 7 working days to show the money.'],
    ],
  },
  contact: {
    title: 'Contact Us',
    sections: [
      ['Business', BIZ.name],
      ['Address', BIZ.address],
      ['Email', BIZ.email],
      ['Phone', BIZ.phone],
      ['Hours', BIZ.hours],
    ],
  },
}

export const LEGAL_PATHS = Object.keys(PAGES)

export default function Legal({ page }) {
  const { title, sections } = PAGES[page]
  return (
    <>
      <div className="page page-narrow legal-page">
        <Link className="link-btn back" to="/">&larr; Happybites</Link>
        <h1 className="page-title">{title}</h1>
        <p className="page-sub">Last updated {UPDATED}</p>
        <div className="panel legal">
          {sections.map(([head, text]) => (
            <section key={head}>
              <h2>{head}</h2>
              <p>{text}</p>
            </section>
          ))}
        </div>
      </div>
      <footer className="foot"><LegalLinks /></footer>
    </>
  )
}
