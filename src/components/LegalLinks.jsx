import { Link } from 'react-router-dom'

export default function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="Policies">
      <Link to="/terms">Terms</Link>
      <Link to="/privacy">Privacy</Link>
      <Link to="/refund">Refunds</Link>
      <Link to="/contact">Contact</Link>
    </nav>
  )
}
