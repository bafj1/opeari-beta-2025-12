import { Link, useLocation } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { supabase } from '../../lib/supabase'

interface HeaderProps {
  forceGuest?: boolean
  onboarding?: boolean
}

export default function Header({ forceGuest = false, onboarding = false }: HeaderProps) {
  const { user } = useAuth()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [isScrolled, setIsScrolled] = useState(false)

  // Handle scroll detection for dynamic header styling
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10)
    }

    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  // Close mobile menu on resize to desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 640) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Close the mobile drawer whenever the route changes — a drawer
  // that survives navigation reads as a stuck overlay.
  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  const isActive = (path: string) => {
    return location.pathname === path
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    // Small delay for visual feedback
    await new Promise(resolve => setTimeout(resolve, 300))
    setMenuOpen(false)

    // Sign out from Supabase
    await supabase.auth.signOut()

    // Force full page reload to reset all state (hard reset)
    window.location.assign('/')
  }

  // One header system: the layout header owns brand + nav. On signed-in
  // app pages it is SOLID — page content scrolls under a fixed bar, and
  // a translucent bar let page titles and back links show through and
  // read as collisions with the wordmark. Transparency is a marketing
  // treatment only (guest / onboarding headers keep it).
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

  // Resilient hide logic
  const hideHeader =
    location.pathname.startsWith('/admin-waitlist') ||
    location.pathname.startsWith('/login') ||
    location.pathname.startsWith('/signin') ||
    location.pathname.startsWith('/village')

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
          /* User Logged In */
          location.pathname !== '/onboarding' ? (
            <>
              {/* LOGO AREA REMOVED - Preventing Duplicate */}

              {/* --- RIGHT SIDE ACTIONS (Desktop) --- */}
              <div className="hidden sm:flex items-center gap-6">
                <nav className="flex items-center gap-2">
                  <Link
                    to="/village"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/village')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    Home
                  </Link>
                  <Link
                    to="/connections"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/connections')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    My Village
                  </Link>
                  <Link
                    to="/care-needs"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/care-needs')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    Care Needs
                  </Link>
                </nav>

                {/* Profile Dropdown (Desktop Only) */}
                <div className="relative">
                  <button
                    onClick={() => setMenuOpen(!menuOpen)}
                    aria-expanded={menuOpen}
                    aria-haspopup="true"
                    aria-label="User menu"
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-opeari-green/30 ${menuOpen
                      ? 'bg-opeari-green shadow-[0_4px_12px_rgba(30,107,78,0.2)] scale-105'
                      : 'bg-opeari-mint hover:bg-[#1E6B4E] hover:shadow-[0_4px_12px_rgba(30,107,78,0.2)] hover:scale-105 active:scale-95'
                      } group`}
                  >
                    <svg
                      className={`w-5 h-5 transition-colors ${menuOpen ? 'text-white' : 'text-opeari-heading group-hover:text-white'}`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  </button>

                  {menuOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} aria-hidden="true" />
                      <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-[0_10px_25px_rgba(30,107,78,0.15)] border border-opeari-border py-2 z-20" role="menu">
                        <Link
                          to="/profile"
                          onClick={() => setMenuOpen(false)}
                          className="block px-4 py-2 text-sm text-opeari-text hover:bg-opeari-mint transition-colors"
                          role="menuitem"
                        >
                          Profile
                        </Link>
                        <Link
                          to="/settings"
                          onClick={() => setMenuOpen(false)}
                          className="block px-4 py-2 text-sm text-opeari-text hover:bg-opeari-mint transition-colors"
                          role="menuitem"
                        >
                          Settings
                        </Link>
                        <div className="border-t border-opeari-border my-2" role="separator" />
                        <button
                          onClick={handleLogout}
                          disabled={loggingOut}
                          className="block w-full text-left px-4 py-2 text-sm text-[#B3261E] hover:bg-[#FDECEA] transition-colors font-medium disabled:opacity-50"
                          role="menuitem"
                        >
                          {loggingOut ? 'Signing out...' : 'Sign out'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Mobile Navigation Toggle */}
              <div className="sm:hidden flex items-center">
                <button
                  onClick={() => setMenuOpen(!menuOpen)}
                  aria-expanded={menuOpen}
                  aria-controls="mobile-menu"
                  aria-label="Toggle main menu"
                  className="p-2 text-opeari-heading hover:bg-opeari-mint rounded-full transition-colors"
                >
                  {menuOpen ? (
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  ) : (
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                  )}
                </button>
              </div>

              {/* Mobile drawer — a proper full-height drawer: opaque
                  panel above a dimmed backdrop, padded, nothing of
                  the page bleeding through or clipped at the edge. */}
              {menuOpen && (
                <div className="sm:hidden">
                  <div
                    className="fixed inset-0 z-40 bg-[#2F3E34]/45"
                    onClick={() => setMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    id="mobile-menu"
                    className="fixed top-0 right-0 z-50 h-full w-[80%] max-w-[320px] bg-white shadow-[-8px_0_32px_rgba(30,107,78,0.25)] flex flex-col animate-in slide-in-from-right duration-200"
                    style={{ height: '100dvh' }}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Main menu"
                  >
                    <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-opeari-border">
                      <span className="flex items-center gap-2">
                        <img src="/icon.svg" alt="" className="h-7 w-7" />
                        <span className="text-[#1E6B4E] font-bold text-lg">Opeari</span>
                      </span>
                      <button
                        onClick={() => setMenuOpen(false)}
                        aria-label="Close menu"
                        className="p-2 text-opeari-heading hover:bg-opeari-mint rounded-full transition-colors"
                      >
                        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                    <nav className="flex flex-col gap-1 px-4 py-4 overflow-y-auto">
                      <Link
                        to="/village"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/village')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        Home
                      </Link>
                      <Link
                        to="/connections"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/connections')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        My Village
                      </Link>
                      <Link
                        to="/care-needs"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/care-needs')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        Care Needs
                      </Link>
                      <Link
                        to="/messages"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/messages')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        Messages
                      </Link>

                      <div className="h-px bg-opeari-border my-3 mx-2" />

                      <Link
                        to="/profile"
                        onClick={() => setMenuOpen(false)}
                        className="px-4 py-3.5 rounded-xl text-[15px] text-opeari-text hover:bg-opeari-mint/50 transition-all"
                      >
                        Profile
                      </Link>
                      <Link
                        to="/settings"
                        onClick={() => setMenuOpen(false)}
                        className="px-4 py-3.5 rounded-xl text-[15px] text-opeari-text hover:bg-opeari-mint/50 transition-all"
                      >
                        Settings
                      </Link>
                    </nav>
                    <div className="mt-auto px-4 pb-8 pt-3 border-t border-opeari-border">
                      <button
                        onClick={handleLogout}
                        disabled={loggingOut}
                        className="w-full px-4 py-3.5 rounded-xl text-[15px] font-bold text-[#B3261E] hover:bg-[#FDECEA] text-left transition-all disabled:opacity-50"
                      >
                        {loggingOut ? 'Signing out...' : 'Sign out'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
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
