import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarDays, ChevronRight, CircleHelp, Clock, Info, LifeBuoy,
  Lock, Mail, ScrollText, Settings as SettingsIcon, User, UserPlus,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useViewer } from '../hooks/useViewer'
import { HOME_CARD_SOFT, HOME_PAGE_BACKGROUND, SectionHeading } from '../components/Dashboard/homeChrome'

// Navigation pilot (2026-11-29): the More page replaces the hamburger
// drawer. Everything that used to hide behind the drawer or the
// avatar menu lives here, grouped the way members think about it —
// daily destinations are tabs; the occasional ones are here, in
// labelled groups, nothing behind a mystery icon. Sign out lives at
// the bottom (it was in the drawer and the avatar menu; both are
// gone).

interface MoreRow {
  label: string
  sub: string
  to: string
  icon: typeof CalendarDays
}

const GROUPS: { heading: string; rows: MoreRow[] }[] = [
  {
    heading: 'Your care',
    rows: [
      { label: 'Calendar', sub: 'Your care, day by day', to: '/calendar', icon: CalendarDays },
      { label: 'History', sub: 'Past care and summaries', to: '/settings?tab=history', icon: Clock },
    ],
  },
  {
    heading: 'Your village',
    rows: [
      { label: 'Invite friends', sub: 'Grow your village with people you trust', to: '/invite-friends', icon: UserPlus },
    ],
  },
  {
    heading: 'Your account',
    rows: [
      { label: 'Profile', sub: 'How your village sees you', to: '/profile', icon: User },
      { label: 'Settings', sub: 'Account, notifications, privacy', to: '/settings', icon: SettingsIcon },
    ],
  },
  {
    heading: 'Support',
    rows: [
      { label: 'Help & FAQ', sub: 'Answers to common questions', to: '/faq', icon: CircleHelp },
      { label: 'About Opeari', sub: 'Why we built this', to: '/why-opeari', icon: Info },
      { label: 'Contact us', sub: 'Talk to a person', to: '/contact', icon: Mail },
      { label: 'Privacy', sub: 'How your information is handled', to: '/privacy', icon: Lock },
      { label: 'Terms', sub: 'The agreement we all share', to: '/terms', icon: ScrollText },
      { label: 'Accessibility', sub: 'Our commitment to access', to: '/accessibility', icon: LifeBuoy },
    ],
  },
]

export default function MorePage() {
  const { viewer } = useViewer()
  const [loggingOut, setLoggingOut] = useState(false)

  const handleLogout = async () => {
    setLoggingOut(true)
    await new Promise(resolve => setTimeout(resolve, 300))
    await supabase.auth.signOut()
    window.location.assign('/')
  }

  const firstName = viewer?.member?.first_name

  return (
    <div style={{ background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '28px 20px 44px', display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1E6B4E', margin: '0 0 4px' }}>More</h1>
          {firstName && (
            <p style={{ fontSize: 13.5, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif' }}>
              Everything else in Opeari, {firstName} — grouped, nothing hidden.
            </p>
          )}
        </div>

        {GROUPS.map(group => (
          <section key={group.heading}>
            <SectionHeading>{group.heading}</SectionHeading>
            <div style={{ ...HOME_CARD_SOFT, padding: 0, overflow: 'hidden' }}>
              {group.rows.map((row, i) => {
                const Icon = row.icon
                return (
                  <Link
                    key={row.label}
                    to={row.to}
                    className="flex items-center gap-3 px-5 py-4 hover:bg-[#E9F6F0]/60 transition-colors"
                    style={{
                      textDecoration: 'none',
                      borderTop: i === 0 ? 'none' : '1px solid rgba(139,215,199,0.35)',
                    }}
                  >
                    <span
                      className="flex items-center justify-center shrink-0"
                      style={{ width: 38, height: 38, borderRadius: '50%', background: '#E9F6F0' }}
                    >
                      <Icon className="w-[18px] h-[18px]" style={{ color: '#1E6B4E' }} />
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14.5, fontWeight: 700, color: '#1E6B4E' }}>{row.label}</span>
                      <span style={{ display: 'block', fontSize: 12.5, color: '#546E5C', fontFamily: 'Inter, sans-serif', marginTop: 1 }}>{row.sub}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0" style={{ color: '#8BD7C7' }} />
                  </Link>
                )
              })}
            </div>
          </section>
        ))}

        <button
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full px-5 py-4 rounded-[20px] text-left text-[15px] font-bold transition-colors disabled:opacity-50"
          style={{
            background: '#fff', border: '1px solid #8BD7C7',
            boxShadow: '0 6px 18px rgba(30, 107, 78, 0.07)',
            color: '#B3261E', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
          }}
        >
          {loggingOut ? 'Signing out...' : 'Sign out'}
        </button>

        <p style={{ textAlign: 'center', fontSize: 12, color: 'rgba(30,107,78,0.55)', fontStyle: 'italic', margin: 0 }}>
          Find your pair.
        </p>
      </main>
    </div>
  )
}
