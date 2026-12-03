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
// This device's session is never touched: a password change does
// not invalidate it, so the member simply continues. The account's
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

        // Nothing to do locally: the function has changed the
        // password and ended the account's other sessions; this
        // device's session continues untouched.
        return { ok: true }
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
// Session housekeeping is identical: the function ends the
// account's other sessions server-side and this session continues.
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

        return { ok: true }
    } catch (err) {
        console.error('resetPasswordWithRecovery failed:', err)
        return { ok: false, code: 'generic' }
    }
}
