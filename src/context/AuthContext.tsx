import { createContext, useContext, useEffect, useState } from 'react'
import type { User, Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { ensureMemberRow } from '../lib/auth/ensureMemberRow'
import ForcePasswordChange from '../components/auth/ForcePasswordChange'
import { strings, useLangHint } from '../lib/i18n'
import type { Lang } from '../lib/sitHelpers'

// The awaiting-approval screen (Build #1 gate), in the reader's
// language (Build #9): a pending account has no member row yet, so
// the language is the device hint — set on the waitlist form or the
// sign-in toggle — with an on-screen switch, because this screen
// may be a Spanish-first sitter's first page inside Opeari.
function PendingApprovalScreen({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  const [lang, setLang] = useLangHint()
  const S = strings(lang).pending
  const SS = strings(lang).settings
  const toggleStyle = (active: boolean): React.CSSProperties => ({
    background: active ? '#1E6B4E' : '#fff',
    color: active ? '#fff' : '#1E6B4E',
    border: '2px solid #8BD7C7',
    fontSize: 12, fontWeight: 700, padding: '7px 16px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
  })
  return (
    <div style={{ minHeight: '100vh', background: '#FFFAF5', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'Comfortaa, sans-serif' }}>
      <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 20, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 28, maxWidth: 440, width: '100%' }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }} role="group" aria-label="Language / Idioma">
          <button type="button" onClick={() => setLang('en' as Lang)} style={toggleStyle(lang === 'en')}>{SS.english}</button>
          <button type="button" onClick={() => setLang('es' as Lang)} style={toggleStyle(lang === 'es')}>{SS.espanol}</button>
        </div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 12px' }}>
          {S.title}
        </h1>
        <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
          {S.body1}
        </p>
        <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
          {S.body2Before} <strong>{email}</strong> {S.body2After}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            onClick={onSignOut}
            style={{ background: '#1E6B4E', color: '#fff', border: 'none', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
          >
            {S.signOut}
          </button>
        </div>
      </div>
    </div>
  )
}

interface AuthContextType {
  user: User | null
  session: Session | null
  loading: boolean
  signOut: () => Promise<void>
  // Batch 4 (UX-02): true when this session began on a temporary
  // password — the member has already set their real password at
  // the forced-change gate before reaching the app. Onboarding
  // reads it to explain, in its final step, that the password is
  // already set (it no longer asks for one itself).
  hadTempPassword: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  // Account deletion gate: when a signed-in member has a deletion scheduled
  // (members.deletion_requested_at set), the app is replaced by a notice
  // with a one-tap cancel until they cancel or sign out.
  const [deletionPurgeAfter, setDeletionPurgeAfter] = useState<string | null>(null)
  const [cancellingDeletion, setCancellingDeletion] = useState(false)
  // Approval gate (Build #1): a signed-in user with NO member row and
  // no approval on file is not a member yet — the app is replaced by
  // the awaiting-approval screen until an approval creates their row.
  // 'unknown' renders the app as usual while the check runs, so an
  // approved member never flashes the pending screen.
  const [memberStatus, setMemberStatus] = useState<'unknown' | 'member' | 'pending'>('unknown')
  // Password gate (password security, 2026-12-02): when the member's
  // current password is a temporary one we issued (approval welcome
  // or support reset), the app is replaced by the set-your-password
  // screen until a successful change clears the flag. Default false
  // and fail-open, like the deletion check — a failed read must
  // never lock a member out; the flag is stamped server-side and
  // cleared only inside the change-password function.
  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [hadTempPassword, setHadTempPassword] = useState(false)

  const checkMembership = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('members')
        .select('id')
        .eq('id', userId)
        .maybeSingle()
      if (data) {
        setMemberStatus('member')
        return
      }
      // No row yet: give the approval gate its chance to create one
      // (it does, server-side, when an approval is on file), then
      // look once more before calling this account pending.
      await ensureMemberRow().catch(() => undefined)
      const { data: after } = await supabase
        .from('members')
        .select('id')
        .eq('id', userId)
        .maybeSingle()
      setMemberStatus(after ? 'member' : 'pending')
    } catch {
      // Fail open, like the deletion check: a failed read must never
      // lock a real member out of the app. The data layer still
      // enforces the gate on writes.
      setMemberStatus('member')
    }
  }

  const checkDeletion = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('members')
        .select('deletion_requested_at, purge_after')
        .eq('id', userId)
        .maybeSingle()
      setDeletionPurgeAfter(data?.deletion_requested_at ? (data.purge_after ?? '') : null)
    } catch {
      // Fail open: a failed check must never lock a member out of the app.
      setDeletionPurgeAfter(null)
    }
  }

  const checkPasswordGate = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('members')
        .select('must_change_password')
        .eq('id', userId)
        .maybeSingle()
      setMustChangePassword(!!data?.must_change_password)
      // Remember it for the session: after the gate clears, the
      // flag reads false again, but the member DID arrive on a
      // temporary password and has set a real one at the gate.
      if (data?.must_change_password) setHadTempPassword(true)
    } catch {
      // Fail open: a failed check must never lock a member out of the app.
      setMustChangePassword(false)
    }
  }

  const cancelDeletion = async () => {
    if (!user) return
    setCancellingDeletion(true)
    try {
      const { error } = await supabase
        .from('members')
        .update({ deletion_requested_at: null, purge_after: null })
        .eq('id', user.id)
      if (!error) setDeletionPurgeAfter(null)
    } finally {
      setCancellingDeletion(false)
    }
  }

  useEffect(() => {
    let mounted = true;

    // Hard failsafe: no matter what, stop loading after 5 seconds
    const failsafeTimer = setTimeout(() => {
      if (mounted) {
        setLoading(prev => {
          if (prev) {
            console.warn('AuthContext: Failsafe triggered after 5s');
            return false;
          }
          return prev;
        });
      }
    }, 5000);

    // Get initial session
    const initSession = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!mounted) return;

        if (error) {
          console.error('Session error:', error);
          setSession(null);
          setUser(null);
        } else {
          setSession(session);
          setUser(session?.user ?? null);

          // Background member row check — do NOT await
          if (session?.user) {
            ensureMemberRow().catch(err =>
              console.error('Background member row check failed:', err)
            );
            checkDeletion(session.user.id);
            checkMembership(session.user.id);
            checkPasswordGate(session.user.id);
          }
        }
      } catch (err) {
        console.error('getSession exception:', err);
        if (mounted) {
          setSession(null);
          setUser(null);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    initSession();

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (!mounted) return;

        if (event === 'SIGNED_OUT') {
          setSession(null);
          setUser(null);
          setDeletionPurgeAfter(null);
          setMemberStatus('unknown');
          setMustChangePassword(false);
        } else {
          setSession(session);
          setUser(session?.user ?? null);

          if (session?.user) {
            ensureMemberRow().catch(err =>
              console.error('Background member row check failed:', err)
            );
            checkDeletion(session.user.id);
            checkMembership(session.user.id);
            checkPasswordGate(session.user.id);
          }
        }
        setLoading(false);
      }
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
      clearTimeout(failsafeTimer);
    };
  }, [])

  const signOut = async () => {
    try {
      // Clear state first
      setUser(null)
      setSession(null)
      setMemberStatus('unknown')
      setMustChangePassword(false)
      // Then sign out from Supabase
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) {
        console.error('Sign out error:', error)
      }
    } catch (err) {
      console.error('Sign out exception:', err)
    }
  }

  if (user && memberStatus === 'pending') {
    return (
      <AuthContext.Provider value={{ user, session, loading, signOut, hadTempPassword }}>
        <PendingApprovalScreen email={user.email || ''} onSignOut={() => { void signOut() }} />
      </AuthContext.Provider>
    )
  }

  if (user && deletionPurgeAfter !== null) {
    const purgeDate = deletionPurgeAfter
      ? new Date(deletionPurgeAfter).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      : 'the scheduled date'
    return (
      <AuthContext.Provider value={{ user, session, loading, signOut, hadTempPassword }}>
        <div style={{ minHeight: '100vh', background: '#FFFAF5', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'Comfortaa, sans-serif' }}>
          <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 20, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 28, maxWidth: 440, width: '100%' }}>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 12px' }}>
              Your account is scheduled for deletion
            </h1>
            <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
              You asked us to delete your Opeari account. It will be permanently deleted on <strong>{purgeDate}</strong> — your profile, your children&apos;s profiles, the messages you sent, and the photos you uploaded.
            </p>
            <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
              Changed your mind? Cancel the deletion and carry on — nothing has been removed yet.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                onClick={cancelDeletion}
                disabled={cancellingDeletion}
                style={{ background: '#1E6B4E', color: '#fff', border: 'none', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: cancellingDeletion ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
              >
                {cancellingDeletion ? 'Cancelling...' : 'Cancel deletion'}
              </button>
              <button
                type="button"
                onClick={() => { void signOut() }}
                style={{ background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </AuthContext.Provider>
    )
  }

  if (user && mustChangePassword) {
    return (
      <AuthContext.Provider value={{ user, session, loading, signOut, hadTempPassword }}>
        <ForcePasswordChange
          onDone={() => {
            setMustChangePassword(false)
            checkPasswordGate(user.id)
          }}
          onSignOut={() => { void signOut() }}
        />
      </AuthContext.Provider>
    )
  }

  return (
    <AuthContext.Provider value={{ user, session, loading, signOut, hadTempPassword }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}