import { Link, useLocation } from 'react-router-dom'
import { useState, useEffect, useCallback, useRef } from 'react'
import { MessageCircle, Search } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useViewer } from '../../hooks/useViewer'
import { supabase } from '../../lib/supabase'
import NotificationDropdown from './NotificationDropdown'
import { useModalShell } from '../../hooks/useModalShell'
import SearchModal from '../Dashboard/NorthStar/SearchModal'
import { fetchIntroductionsAccess } from '../../lib/introductions'

interface HeaderProps {
  forceGuest?: boolean
  onboarding?: boolean
}

export default function Header({ forceGuest = false, onboarding = false }: HeaderProps) {
  const { user } = useAuth()
  const { viewer } = useViewer()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  // A11Y-F1: the mobile drawer is a modal dialog — trap focus in
  // it while open and close on Escape. (The hook no-ops when the
  // drawer is display:none, i.e. when the same state has opened
  // the desktop profile menu instead.)
  const drawerRef = useRef<HTMLDivElement>(null)
  useModalShell(drawerRef, { active: menuOpen, onEscape: () => setMenuOpen(false), initialFocus: 'first' })
  const [loggingOut, setLoggingOut] = useState(false)
  const [isScrolled, setIsScrolled] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [unreadMsgCount, setUnreadMsgCount] = useState(0)
  const [introPilot, setIntroPilot] = useState(false)
  useEffect(() => { if (user) fetchIntroductionsAccess().then(setIntroPilot); else setIntroPilot(false) }, [user])

  // Unread conversations for the Messages icon — the same count the
  // dashboards used to compute for their own private headers (build
  // #22: one header, so the count lives here).
  const fetchUnreadMessages = useCallback(async () => {
    if (!user) { setUnreadMsgCount(0); return }
    const { data: conversations } = await supabase
      .from('conversations')
      .select('id')
      .or(`participant_1.eq.${user.id},participant_2.eq.${user.id}`)
    if (!conversations || conversations.length === 0) { setUnreadMsgCount(0); return }
    const convIds = conversations.map(c => c.id)
    const { data: unreadMessages } = await supabase
      .from('messages')
      .select('conversation_id')
      .in('conversation_id', convIds)
      .neq('sender_id', user.id)
      .is('read_at', null)
    if (unreadMessages) {
      setUnreadMsgCount(new Set(unreadMessages.map(m => m.conversation_id)).size)
    }
  }, [user])

  useEffect(() => {
    fetchUnreadMessages()
    const onFocus = () => fetchUnreadMessages()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [fetchUnreadMessages, location.pathname])

  // Handle scroll detection for dynamic header styling
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 10)
    }

    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  // Close mobile menu on resize to desktop. Build #40: the phone /
  // desktop pattern switch is the md breakpoint (768px), not sm —
  // large phones and foldables between 640–767px keep the phone
  // header instead of the squeezed desktop nav.
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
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

  // Prefix-aware active state (build #22): a section is active for
  // its whole subtree — Messages stays lit inside a conversation,
  // Care Needs covers the plan form and job pages, Home covers the
  // care pages. (The old exact-match test is why the wrong item lit.)
  // Role-aware nav (2026-12-08): Care Needs is a parent surface
  // and caregivers are vetoed from it. The member role follows the
  // app's existing pattern (members.role: 'family' | 'caregiver'
  // | 'both'): a caregiver-only member gets Opportunities in place
  // of Care Needs; a dual-role member sees both; everyone else
  // keeps the parent nav exactly as before.
  const memberRole = viewer?.member?.role
  const isCaregiver = memberRole === 'caregiver' || memberRole === 'both'
  const isParentSide = memberRole === 'family' || memberRole === 'both'
  const showCareNeeds = !(isCaregiver && !isParentSide)

  const isActive = (path: string) => {
    const p = location.pathname
    switch (path) {
      case '/village': return p === '/village' || p.startsWith('/sits/')
      case '/introductions': return p === '/introductions'
      case '/connections': return p === '/connections' || p.startsWith('/member/')
      case '/care-needs': return p === '/care-needs' || p === '/plan' || p.startsWith('/jobs/')
      case '/opportunities': return p === '/opportunities'
      case '/calendar': return p === '/calendar'
      case '/messages': return p === '/messages' || p.startsWith('/messages/')
      case '/settings': return p === '/settings'
      case '/profile': return p === '/profile'
      default: return p === path
    }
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

  // Resilient hide logic. Build #22: /village is NOT hidden anymore —
  // this header is the one signed-in header on every app page,
  // including home (the dashboards' private headers are gone).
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
      <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 relative">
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
              <div className="hidden md:flex items-center gap-5">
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
                  {introPilot && (<Link
                    to="/introductions"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/introductions')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    Introductions
                  </Link>)}
                  <Link
                    to="/connections"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/connections')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    My Village
                  </Link>
                  {showCareNeeds && (
                    <Link
                      to="/care-needs"
                      className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/care-needs')
                        ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                        : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                        }`}
                    >
                      Care Needs
                    </Link>
                  )}
                  {isCaregiver && (
                    <Link
                      to="/opportunities"
                      className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/opportunities')
                        ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                        : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                        }`}
                    >
                      Care Openings
                    </Link>
                  )}
                  <Link
                    to="/calendar"
                    className={`text-sm font-medium transition-colors focus:outline-none px-3 py-2 rounded-full ${isActive('/calendar')
                      ? 'text-opeari-heading font-bold bg-opeari-mint/20'
                      : 'text-opeari-text-secondary hover:text-opeari-heading hover:bg-opeari-mint/15'
                      }`}
                  >
                    Calendar
                  </Link>
                </nav>

                {/* Icon actions — search, notifications, messages */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Search"
                    onClick={() => setShowSearch(true)}
                    className="p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                  >
                    <Search className="w-5 h-5 text-[#1E6B4E]" />
                  </button>
                  <NotificationDropdown />
                  <Link
                    to="/messages"
                    aria-label={unreadMsgCount > 0 ? `Messages (${unreadMsgCount} unread)` : 'Messages'}
                    className={`relative p-2.5 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2 ${isActive('/messages') ? 'bg-opeari-mint/25' : 'hover:bg-[#e8f5f0]'}`}
                  >
                    <MessageCircle className="w-5 h-5 text-[#1E6B4E]" />
                    {unreadMsgCount > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full text-[10px] font-bold"
                        style={{ backgroundColor: '#F8C3B3', color: '#17573F', padding: '0 4px', border: '1.5px solid white' }}>
                        {unreadMsgCount > 9 ? '9+' : unreadMsgCount}
                      </span>
                    )}
                  </Link>
                </div>

                {/* Profile Dropdown (Desktop Only) */}
                <div className="relative">
                  <button
                    onClick={() => setMenuOpen(!menuOpen)}
                    aria-expanded={menuOpen}
                    aria-haspopup="true"
                    aria-label="User menu"
                    className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-opeari-green/30 ${menuOpen
                      ? 'bg-opeari-green shadow-[0_4px_12px_rgba(30,107,78,0.2)] scale-105'
                      : 'bg-opeari-mint hover:bg-[#1E6B4E] hover:shadow-[0_4px_12px_rgba(30,107,78,0.2)] hover:scale-105 active:scale-95'
                      } group`}
                  >
                    {viewer?.member?.avatar_url ? (
                      <img src={viewer.member.avatar_url} alt="" className="w-full h-full object-cover" />
                    ) : viewer?.member?.first_name ? (
                      <span className={`text-sm font-bold transition-colors ${menuOpen ? 'text-white' : 'text-opeari-heading group-hover:text-white'}`}>
                        {viewer.member.first_name.charAt(0)}
                      </span>
                    ) : (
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
                    )}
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

              {/* Mobile actions + navigation toggle — the same
                  destinations as desktop, one thumb row. */}
              <div className="md:hidden flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Search"
                  onClick={() => setShowSearch(true)}
                  className="p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors"
                >
                  <Search className="w-5 h-5 text-[#1E6B4E]" />
                </button>
                <NotificationDropdown />
                <Link
                  to="/messages"
                  aria-label={unreadMsgCount > 0 ? `Messages (${unreadMsgCount} unread)` : 'Messages'}
                  className={`relative p-2.5 rounded-full transition-colors ${isActive('/messages') ? 'bg-opeari-mint/25' : 'hover:bg-[#e8f5f0]'}`}
                >
                  <MessageCircle className="w-5 h-5 text-[#1E6B4E]" />
                  {unreadMsgCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full text-[10px] font-bold"
                      style={{ backgroundColor: '#F8C3B3', color: '#17573F', padding: '0 4px', border: '1.5px solid white' }}>
                      {unreadMsgCount > 9 ? '9+' : unreadMsgCount}
                    </span>
                  )}
                </Link>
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
                <div className="md:hidden">
                  <div
                    className="fixed inset-0 z-40 bg-[#2F3E34]/45"
                    onClick={() => setMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    ref={drawerRef}
                    id="mobile-menu"
                    className="fixed top-0 right-0 z-50 h-full w-[80%] max-w-[320px] bg-white shadow-[-8px_0_32px_rgba(30,107,78,0.25)] flex flex-col animate-in slide-in-from-right duration-200"
                    style={{ height: '100dvh' }}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Main menu"
                    tabIndex={-1}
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
                      {introPilot && (<Link
                        to="/introductions"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/introductions')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        Introductions
                      </Link>)}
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
                      {showCareNeeds && (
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
                      )}
                      {isCaregiver && (
                        <Link
                          to="/opportunities"
                          onClick={() => setMenuOpen(false)}
                          className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/opportunities')
                            ? 'bg-opeari-mint text-opeari-heading font-bold'
                            : 'text-opeari-text hover:bg-opeari-mint/50'
                            }`}
                        >
                          Care Openings
                        </Link>
                      )}
                      <Link
                        to="/calendar"
                        onClick={() => setMenuOpen(false)}
                        className={`px-4 py-3.5 rounded-xl text-[15px] font-medium transition-all ${isActive('/calendar')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
                      >
                        Calendar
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
                        className={`px-4 py-3.5 rounded-xl text-[15px] transition-all ${isActive('/settings')
                          ? 'bg-opeari-mint text-opeari-heading font-bold'
                          : 'text-opeari-text hover:bg-opeari-mint/50'
                          }`}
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

          <nav className="flex flex-wrap items-center justify-end gap-3 sm:gap-6 min-w-0">
            <Link to="/why-opeari" className="hidden md:block text-[#1E6B4E] text-sm font-medium hover:opacity-70 transition-opacity">
              Why Opeari
            </Link>
            <Link to="/faq" className="hidden md:block text-[#1E6B4E] text-sm font-medium hover:opacity-70 transition-opacity">
              FAQ
            </Link>
            <Link to="/login" className="text-[#1E6B4E] text-xs sm:text-sm font-medium hover:opacity-70 transition-opacity">
              Login
            </Link>
            <Link
              to="/waitlist"
              className="inline-flex items-center justify-center min-h-9 sm:min-h-10 px-4 sm:px-5 py-1.5 text-center bg-[#F8C3B3] text-[#1E6B4E] text-xs sm:text-sm font-semibold rounded-full hover:bg-[#f0b5a5] transition-colors"
            >
              Join the waitlist
            </Link>
          </nav>
        )}
      </div>
      {user && !forceGuest && !onboarding && (
        <SearchModal open={showSearch} onClose={() => setShowSearch(false)} />
      )}
    </header >
  )
}
