import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import InvitePrompt from './InvitePrompt'

export default function Footer() {
    const { user } = useAuth()

    return (
        <footer className="bg-[#fffaf5] border-t border-[#e8e4de]">
            <div className="max-w-6xl mx-auto px-6 py-8">
                {/* Signed-in members carry the invite — Opeari is invite-only. */}
                {user && (
                    <div className="max-w-xl mx-auto mb-8">
                        <InvitePrompt compact />
                    </div>
                )}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    {/* Brand */}
                    <div className="flex flex-col items-center sm:items-start gap-1">
                        <div className="flex items-center gap-2">
                            <img src="/icon.svg" alt="" className="h-6 w-6" />
                            <span className="text-[#1E6B4E] font-semibold">Opeari</span>
                        </div>
                        <span className="text-[#1E6B4E]/70 text-sm italic" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                            Find your pair.
                        </span>
                    </div>

                    {/* Links */}
                    <nav className="flex items-center gap-6 text-sm">
                        <Link to="/why-opeari" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            Why Opeari
                        </Link>
                        <Link to="/faq" className="text-[#1E6B4E] hover:opacity-70 transition-opacity">
                            FAQ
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
                    <p className="text-[#1E6B4E]/60 text-sm">
                        © {new Date().getFullYear()} Opeari
                    </p>
                </div>
            </div>
        </footer>
    )
}
