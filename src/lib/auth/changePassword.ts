import { supabase } from '../supabase'

// Password security (2026-12-02): the client half of the one
// change-password door. Every place a member sets a password — the
// forced set-your-password screen (temporary passwords), the
// Settings change panel, and (via resetPasswordWithRecovery below)
// the /update-password recovery page — calls this, and the rules are enforced by
// the change-password Netlify function (12+ characters, breach
// corpus, last-5 reuse, current-password proof). This helper only
// carries the request and finishes the session housekeeping:
//
// CORRECTION (2026-12-10, Breada found it on her phone): the change
// runs through the Admin API, which has no session context and
// deletes ALL sessions, including this device's — the next getUser()
// then signed the member out. So after the function succeeds this
// helper silently signs back in with the new password already in
// memory. If that fails, the distinct 'password_set_sign_in' code
// tells the member the truth: the password IS set, sign in with it.
// The account's
// OTHER sessions are ended by the function itself, server-side,
// with this session's token — deliberately NOT via this client's
// signOut({ scope: 'others' }) or a setSession adoption: both
// disturb the local session in supabase-js (the sign-out fires
// SIGNED_OUT in the app and strands the member on the signed-out
// homepage; caught in the harness visual pass, 2026-12-02).
//
// Result codes map to copy in src/lib/i18n.ts (the `password`
// section): too_short, reused_current, reused_recent, breached,
// wrong_current, plus generic for anything unexpected.

export type ChangePasswordFailure =
    | 'too_short'
    | 'reused_current'
    | 'reused_recent'
    | 'breached'
    | 'wrong_current'
    | 'password_set_sign_in'
    | 'generic'

export type ChangePasswordResult =
    | { ok: true }
    | { ok: false; code: ChangePasswordFailure }

const KNOWN_CODES: ChangePasswordFailure[] = [
    'too_short',
    'reused_current',
    'reused_recent',
    'breached',
    'wrong_current',
]

export const PASSWORD_SET_SIGN_IN = {
    en: 'Your password is set. Please sign in with your new password.',
    es: 'Tu contraseña está lista. Entra con tu nueva contraseña.',
} as const;

async function staySignedIn(email: string | undefined, newPassword: string): Promise<ChangePasswordResult> {
    if (!email) return { ok: false, code: 'password_set_sign_in' }
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: newPassword })
    return !error && data.session ? { ok: true } : { ok: false, code: 'password_set_sign_in' }
}

export async function changePassword(
    currentPassword: string,
    newPassword: string,
): Promise<ChangePasswordResult> {
    try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) return { ok: false, code: 'generic' }

        const response = await fetch('/.netlify/functions/change-password', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ currentPassword, newPassword }),
        })
        const payload = await response.json().catch(() => null)

        if (!response.ok || !payload?.ok) {
            const code = KNOWN_CODES.includes(payload?.code) ? payload.code : 'generic'
            return { ok: false, code }
        }

        return staySignedIn(session.user?.email, newPassword)
    } catch (err) {
        console.error('changePassword failed:', err)
        return { ok: false, code: 'generic' }
    }
}

// The recovery half of the same door, for the /update-password
// page: the caller arrives holding a recovery session from the
// emailed reset link and may not know the current password, so
// there is no current password to send — the recovery session is
// the identity proof, and the function enforces the same rules
// (12+ characters, breach corpus, last-5 reuse) in recovery mode.
// Session housekeeping is identical: silent re-sign-in (above).
export async function resetPasswordWithRecovery(
    newPassword: string,
): Promise<ChangePasswordResult> {
    try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) return { ok: false, code: 'generic' }

        const response = await fetch('/.netlify/functions/change-password', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ newPassword, recovery: true }),
        })
        const payload = await response.json().catch(() => null)

        if (!response.ok || !payload?.ok) {
            const code = KNOWN_CODES.includes(payload?.code) ? payload.code : 'generic'
            return { ok: false, code }
        }

        return staySignedIn(session.user?.email, newPassword)
    } catch (err) {
        console.error('resetPasswordWithRecovery failed:', err)
        return { ok: false, code: 'generic' }
    }
}
