import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Briefcase, HeartHandshake, Home, MessageCircle, MoreHorizontal, Users } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useViewer } from '../../hooks/useViewer'
import { supabase } from '../../lib/supabase'

// Navigation pilot (2026-11-29): ONE bottom tab bar is the primary
// navigation for the signed-in app — the founder's note was that the
// old split (header icons + avatar dropdown + mobile drawer + footer
// link row) hid destinations and grouped nothing. The header now
// carries only the logo and the notifications bell; everything else
// lives here or on the More page (/more). Tabs are role-shaped:
//   Parent:    Home · Care · My Village · Messages · More
//   Caregiver: Home · Jobs · My Village · Messages · More
// "Jobs" lands on the caregiver home's jobs section (/#jobs anchor);
// "Care" is the parent's care-needs surface. Members with role 'both'
// get the parent set — they post needs from the same surface, and
// their caregiver requests still arrive on Home.

interface TabDef {
  key: string
  label: string
  to: string
  icon: typeof Home
  active: (pathname: string, hash: string) => boolean
  badge?: number
}

export default function TabBar() {
  const { user } = useAuth()
  const { viewer } = useViewer()
  const location = useLocation()
  const [unreadMsgCount, setUnreadMsgCount] = useState(0)

  // Unread conversations for the Messages tab badge — the same count
  // the header's messages icon used to carry (build #22 logic, moved
  // here with the icon).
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

  if (!user) return null

  const isCaregiver = viewer?.member?.role === 'caregiver'
  const p = location.pathname
  const h = location.hash

  const tabs: TabDef[] = [
    {
      key: 'home',
      label: 'Home',
      to: '/village',
      icon: Home,
      active: (path, hash) => (path === '/village' && hash !== '#jobs') || path.startsWith('/sits/'),
    },
    isCaregiver
      ? {
          key: 'jobs',
          label: 'Jobs',
          to: '/village#jobs',
          icon: Briefcase,
          active: (path, hash) => (path === '/village' && hash === '#jobs') || path.startsWith('/jobs/'),
        }
      : {
          key: 'care',
          label: 'Care',
          to: '/care-needs',
          icon: HeartHandshake,
          active: (path) => path === '/care-needs' || path === '/plan' || path.startsWith('/jobs/'),
        },
    {
      key: 'village',
      label: 'My Village',
      to: '/connections',
      icon: Users,
      active: (path) => path === '/connections' || path.startsWith('/member/'),
    },
    {
      key: 'messages',
      label: 'Messages',
      to: '/messages',
      icon: MessageCircle,
      active: (path) => path === '/messages' || path.startsWith('/messages/'),
      badge: unreadMsgCount,
    },
    {
      key: 'more',
      label: 'More',
      to: '/more',
      icon: MoreHorizontal,
      active: (path) => path === '/more' || path === '/calendar' || path === '/profile' || path === '/settings',
    },
  ]

  return (
    <nav
      aria-label="Primary"
      className="fixed bottom-0 left-0 right-0 z-50"
      style={{
        background: 'rgba(255,255,255,0.97)',
        borderTop: '1px solid rgba(139,215,199,0.55)',
        boxShadow: '0 -6px 24px rgba(30,107,78,0.08)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div className="max-w-xl mx-auto grid grid-cols-5 px-2">
        {tabs.map(tab => {
          const isActive = tab.active(p, h)
          const Icon = tab.icon
          return (
            <Link
              key={tab.key}
              to={tab.to}
              aria-current={isActive ? 'page' : undefined}
              aria-label={tab.badge ? `${tab.label} (${tab.badge} unread)` : tab.label}
              className="flex flex-col items-center justify-center gap-1 py-2 focus:outline-none"
              style={{ fontFamily: 'Comfortaa, sans-serif', textDecoration: 'none' }}
            >
              <span
                className="relative flex items-center justify-center"
                style={{
                  width: 44, height: 28, borderRadius: 999,
                  background: isActive ? 'rgba(139,215,199,0.35)' : 'transparent',
                  transition: 'background 0.15s ease',
                }}
              >
                <Icon
                  className="w-[21px] h-[21px]"
                  style={{ color: isActive ? '#1E6B4E' : '#7d9184' }}
                  strokeWidth={isActive ? 2.4 : 2}
                />
                {!!tab.badge && tab.badge > 0 && (
                  <span
                    className="absolute flex items-center justify-center rounded-full text-[10px] font-bold"
                    style={{
                      top: -4, right: 2, minWidth: 18, height: 18, padding: '0 4px',
                      backgroundColor: '#F8C3B3', color: '#17573F', border: '1.5px solid white',
                    }}
                  >
                    {tab.badge > 9 ? '9+' : tab.badge}
                  </span>
                )}
              </span>
              <span
                style={{
                  fontSize: 10.5, lineHeight: 1,
                  fontWeight: isActive ? 700 : 600,
                  color: isActive ? '#1E6B4E' : '#7d9184',
                }}
              >
                {tab.label}
              </span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
