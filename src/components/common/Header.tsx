import { Link, useLocation } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'
import NotificationDropdown from './NotificationDropdown'

interface HeaderProps {
  forceGuest?: boolean
  onboarding?: boolean
}

// Navigation pilot (2026-11-29): the signed-in app header is now just
// the brand and the notifications bell. Navigation itself moved to
// the bottom TabBar (Home · Care/Jobs · My Village · Messages · More)
// — the old header carried a desktop nav row, a search icon, a
// messages icon, an avatar dropdown AND a mobile drawer, and the
// founder's verdict was that destinations felt hidden and ungrouped.
// Search moved into My Village, where searching for people happens.
// Guest, waitlist and onboarding headers are unchanged: they are
// marketing/onboarding surfaces, not app chrome.
export default function Header({ forceGuest = false, onboarding = false }: HeaderProps) {
  const { user } = useAuth()
  const location = useLocation()
  const [loggingOut, setLoggingOut] = useState(false)
  const [isScrolled, setIsScrolled] = useState(false)

  // Handle scroll detection for dynamic header styling (guest only)
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10)
    }

    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const handleLogout = async () => {
    setLoggingOut(true)
    // Small delay for visual feedback
    await new Promise(resolve => setTimeout(resolve, 300))

    // Sign out from Supabase
    await supabase.auth.signOut()

    // Force full page reload to reset all state (hard reset)
    window.location.assign('/')
  }

  // One header system: the layout header owns brand + the bell. On
  // signed-in app pages it is SOLID — page content scrolls under a
  // fixed bar, and a translucent bar let page titles and back links
  // show through and read as collisions with the wordmark.
  // Transparency is a marketing treatment only (guest / onboarding
  // headers keep it).
  const isAppHeader = !!user && !forceGuest && !onboarding

  // Dynamic Header Classes - completely borderless
  const headerClasses = `
    fixed top-0 left-0 right-0 z-50 transition-all duration-300 ease-in-out
    ${isAppHeader
      ? 'bg-[#FFFAF5] py-3 shadow-[0_1px_0_rgba(139,215,199,0.4)]'
      : isScrolled
        ? 'bg-opeari-bg/95 backdrop-blur-sm py-3'
        : location.pathname === '/onboarding' ? 'bg-transparent shadow-none border-none border-0 py-5 sm:py-6' : 'bg-transparent shadow-none py-5 sm:py-6'}
  `

  // Resilient hide logic: auth surfaces carry no header at all.
  const hideHeader =
    location.pathname.startsWith('/admin-waitlist') ||
    location.pathname.startsWith('/login') ||
    location.pathname.startsWith('/signin')

  if (hideHeader) return null

  const handleSkipClick = (e: React.MouseEvent) => {
    e.preventDefault()
    const main = document.getElementById('main-content')
    if (main) {
      main.focus()
      main.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  // Determine if we are on the waitlist page (public)
  const isWaitlistPage = location.pathname === '/waitlist'

  return (
    <header className={headerClasses}>
      <div className="max-w-7xl mx-auto px-6 flex items-center justify-between relative">
        {/* Skip Link */}
        <a
          href="#main-content"
          onClick={handleSkipClick}
          className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-white focus:text-[#1e6b4e] focus:font-bold focus:rounded-md focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
        >
          Skip to content
        </a>

        {/* Logo */}
        <Link
          to={user && !forceGuest && !onboarding ? '/village' : '/'}
          className={`flex items-center gap-2 transition-opacity focus:outline-none decoration-transparent ${onboarding ? 'pointer-events-none' : 'hover:opacity-80'}`}
        >
          <img src="/icon.svg" alt="" className="h-7 w-7 sm:h-8 sm:w-8" />
          <span className="text-[#1E6B4E] font-bold text-lg sm:text-2xl">Opeari</span>
        </Link>

        {/* Right side */}
        {onboarding ? (
          /* Onboarding Header (Minimal) */
          <button
            onClick={handleLogout}
            disabled={loggingOut}
            className="text-sm font-medium text-opeari-coral hover:bg-opeari-coral/10 py-2 px-4 rounded-full transition-colors disabled:opacity-50"
          >
            {loggingOut ? 'Signing out...' : 'Sign out'}
          </button>
        ) : isWaitlistPage ? (
          /* Waitlist Page Header (Minimal) */
          user ? (
            <div className="flex items-center gap-4">
              <Link to="/village" className="text-sm font-medium text-[#1E6B4E] hover:underline">Home</Link>
            </div>
          ) : (
            <Link
              to="/login"
              className="text-sm font-semibold text-[#1E6B4E] border border-[#1E6B4E]/30 hover:border-[#1E6B4E] py-2 px-4 rounded-full transition-colors"
            >
              Sign in
            </Link>
          )
        ) : user && !forceGuest ? (
          /* Signed-in app header: the bell, and nothing else. All
             navigation lives in the bottom TabBar + More page. */
          location.pathname !== '/onboarding' ? (
            <NotificationDropdown />
          ) : null
        ) : (

          <nav className="flex items-center gap-3 sm:gap-6">
            <Link to="/why-opeari" className="hidden sm:block text-[#1E6B4E] text-sm font-medium hover:opacity-70 transition-opacity">
              Why Opeari
            </Link>
            <Link to="/faq" className="hidden sm:block text-[#1E6B4E] text-sm font-medium hover:opacity-70 transition-opacity">
              FAQ
            </Link>
            <Link to="/login" className="text-[#1E6B4E] text-xs sm:text-sm font-medium hover:opacity-70 transition-opacity">
              Login
            </Link>
            <Link
              to="/waitlist"
              className="inline-flex items-center justify-center h-9 sm:h-10 px-4 sm:px-5 bg-[#F8C3B3] text-[#1E6B4E] text-xs sm:text-sm font-semibold rounded-full hover:bg-[#f0b5a5] transition-colors"
            >
              Request an invite
            </Link>
          </nav>
        )}
      </div>
    </header >
  )
}
