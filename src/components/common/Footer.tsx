import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { strings, useLang } from '../../lib/i18n'
import InvitePrompt from './InvitePrompt'

// The invite prompt belongs to the signed-in app only. This footer also
// renders on public marketing pages (via MarketingLayout), where a
// member's personal code must never appear — a persisted session once
// leaked a member's code onto the public landing this way.
const APP_ROUTE_PREFIXES = [
    '/village', '/connections', '/care-needs', '/plan', '/jobs', '/sits',
    '/calendar', '/notifications', '/invite-friends', '/messages',
    '/member', '/profile', '/settings', '/matches', '/discover', '/dashboard',
    '/onboarding', '/verify', '/admin-waitlist',
]

export default function Footer() {
    const { user } = useAuth()
    const { pathname } = useLocation()
    const lang = useLang()
    const t = strings(lang)
    const inApp = APP_ROUTE_PREFIXES.some(p => pathname === p || pathname.startsWith(`${p}/`))
    // One invite per page (build #22): My Village and the care page
    // render their own invite prompt in context, so the footer stands
    // down there — it used to stack a second one under theirs.
    const pageHasOwnInvite = pathname.startsWith('/connections') || pathname.startsWith('/sits')

    return (
        <footer className="bg-[#fffaf5] border-t border-[#8BD7C7]/50">
            <div className="max-w-6xl mx-auto px-6 py-8">
                {/* Signed-in members carry the invite — Opeari is invite-only. */}
                {user && inApp && !pageHasOwnInvite && (
                    <div className="max-w-xl mx-auto mb-8">
                        <InvitePrompt compact />
                    </div>
                )}
                {/* flex-wrap: at 200% text the row squeezed the brand
                    below its own wordmark (170px of content in 122px
                    at 768) instead of wrapping — waitlist reflow
                    test, 2026-12-10. */}
                <div className="flex flex-col sm:flex-row flex-wrap items-center justify-between gap-4">
                    {/* Brand */}
                    <div className="flex flex-col items-center sm:items-start gap-1 shrink-0">
                        <div className="flex items-center gap-2">
                            <img src="/icon.svg" alt="" className="h-6 w-6" />
                            <span className="text-[#1E6B4E] font-semibold">Opeari</span>
                        </div>
                        <span className="text-[#1E6B4E] text-sm italic" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                            Find your pair.
                        </span>
                    </div>

                    {/* Links */}
                    <nav className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm min-w-0">
                        <Link to="/why-opeari" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            Why Opeari
                        </Link>
                        <Link to="/faq" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            FAQ
                        </Link>
                        <Link to="/refer-a-caretaker" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            {t.footer.referCaretaker}
                        </Link>
                        <Link to="/privacy" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            Privacy
                        </Link>
                        <Link to="/terms" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            Terms
                        </Link>
                        <Link to="/accessibility" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            Accessibility
                        </Link>
                    </nav>

                    {/* Copyright */}
                    <p className="text-[#1E6B4E] text-sm">
                        © {new Date().getFullYear()} Opeari
                    </p>
                </div>
            </div>
        </footer>
    )
}
