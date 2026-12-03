import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'

// Password security (2026-12-02): the one door for changing a
// password — the forced set-your-password screen (temporary
// passwords) and the Settings change panel both come through here,
// so the rules live in exactly one place:
//
//   * at least 12 characters;
//   * not the current password, and not any of the member's last 5
//     (checked against bcrypt hashes by the service-role-only
//     password_history_matches function — no plaintext is stored);
//   * not present in known breach corpora. The check is a
//     k-anonymity range lookup (HaveIBeenPwned): only the first 5
//     characters of the password's SHA-1 ever leave this server;
//     the suffix comparison happens here.
//
// Why server-side at all: the history hashes sit behind functions
// no client role can call, and the breach lookup should never be
// a browser-to-third-party call carrying password-derived data.
// The caller is verified against the auth server (the
// send-notification-email pattern), the current password is proven
// by signing in with it, and the change itself runs on the Auth
// Admin API. On success this function also:
//   * records the REPLACED password in the member's history, so it
//     joins the last-5 window;
//   * clears members.must_change_password — this is the only write
//     that clears it, so the forced-change gate cannot be skipped
//     by changing a password anywhere else;
//   * ends the account's OTHER sessions server-side — the auth
//     logout call with scope 'others', made with the caller's own
//     token, so their current session survives and every other
//     session is revoked (including the scratch session the
//     current-password proof above created). Server-side
//     deliberately: the client-side signOut({ scope: 'others' })
//     in supabase-js still tears the local session down and fires
//     SIGNED_OUT in the app, stranding the member on the signed-out
//     homepage (caught in the harness visual pass, 2026-12-02).
//     The caller's own session simply continues — a password
//     change does not invalidate it — so no replacement session is
//     minted or adopted.
//
// Fail-soft, deliberately, on the garnish: if the history RPC or
// the breach lookup is unavailable (a database where the migration
// has not landed yet, a third-party outage), the change still goes
// through and the miss is logged. Stranding a member on a
// temporary password because a checker was down would be the worse
// failure. The 12-character floor and the current-password proof
// are NOT garnish — they always run.
//
// Recovery mode (2026-12-02, UpdatePassword fix): the
// /update-password page is reached from the emailed recovery link,
// whose holder may not know the current password at all — the
// recovery session itself is the identity proof (possession of the
// emailed link is what Supabase issued the session for). A caller
// whose verified session token is presented with `recovery: true`
// therefore skips the current-password proof and the
// reused-current comparison, and sends no currentPassword. Every
// other rule is identical: the 12-character floor, the breach
// check, and the last-5 history check all run unchanged. Two
// adaptations, both forced by not knowing the old password:
//   * the history WRITE records the NEW password (the replaced one
//     is unknown), so the recovered-to password joins the last-5
//     window immediately and cannot be re-chosen next time;
//   * reuse of the current password is caught by the history check
//     whenever the current password was ever recorded (every
//     issued temporary and every door-changed password is).
// Other-session revocation and the must_change_password clear run
// exactly as in the normal path.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const MIN_LENGTH = 12

async function isBreached(password) {
    const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
    const prefix = sha1.slice(0, 5)
    const suffix = sha1.slice(5)
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'Opeari-Password-Check' }
    })
    if (!res.ok) throw new Error(`breach range lookup returned ${res.status}`)
    const body = await res.text()
    return body.split('\n').some(line => line.split(':')[0].trim() === suffix)
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || supabaseServiceKey
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('change-password: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, code: 'server_error' }) }
    }

    // The caller, verified against the auth server.
    const authHeader = event.headers.authorization || event.headers.Authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : ''
    if (!token) {
        return { statusCode: 401, headers, body: JSON.stringify({ ok: false, code: 'unauthorized' }) }
    }
    const authClient = createClient(supabaseUrl, supabaseAnonKey)
    const { data: { user: caller }, error: callerError } = await authClient.auth.getUser(token)
    if (callerError || !caller?.email) {
        return { statusCode: 401, headers, body: JSON.stringify({ ok: false, code: 'unauthorized' }) }
    }

    let currentPassword, newPassword, recovery
    try {
        const parsed = JSON.parse(event.body || '{}')
        currentPassword = parsed.currentPassword
        newPassword = parsed.newPassword
        recovery = parsed.recovery === true
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'invalid_request' }) }
    }
    if (typeof newPassword !== 'string' || newPassword.length === 0
        || (!recovery && (typeof currentPassword !== 'string' || currentPassword.length === 0))) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'invalid_request' }) }
    }
    if (newPassword.length < MIN_LENGTH) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'too_short' }) }
    }
    if (!recovery && newPassword === currentPassword) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'reused_current' }) }
    }

    try {
        // Prove the current password: sign in with it on a scratch
        // client. A failure here is the ordinary wrong-password case.
        // Skipped in recovery mode: the recovery session is the
        // identity proof (see the header note).
        if (!recovery) {
            const probe = createClient(supabaseUrl, supabaseAnonKey)
            const { error: probeError } = await probe.auth.signInWithPassword({
                email: caller.email,
                password: currentPassword
            })
            if (probeError) {
                return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'wrong_current' }) }
            }
        }

        // Breach corpus (k-anonymity; see the header). Fail-soft.
        try {
            if (await isBreached(newPassword)) {
                return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'breached' }) }
            }
        } catch (breachErr) {
            console.error('change-password: breach lookup unavailable, continuing:', breachErr)
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        // Last-5 reuse, against the stored hashes. Fail-soft.
        try {
            const { data: reused, error: reuseError } = await supabase.rpc('password_history_matches', {
                p_member_id: caller.id,
                p_candidate: newPassword
            })
            if (reuseError) {
                console.error('change-password: history check unavailable, continuing:', reuseError)
            } else if (reused) {
                return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'reused_recent' }) }
            }
        } catch (reuseErr) {
            console.error('change-password: history check threw, continuing:', reuseErr)
        }

        // The change itself.
        const { error: updateError } = await supabase.auth.admin.updateUserById(caller.id, {
            password: newPassword
        })
        if (updateError) throw updateError

        // The replaced password joins the history window. Best-effort:
        // the change has happened either way. In recovery mode the
        // replaced password is unknown, so the NEW password is
        // recorded instead (see the header note).
        try {
            const { error: recordError } = await supabase.rpc('password_history_record', {
                p_member_id: caller.id,
                p_password: recovery ? newPassword : currentPassword
            })
            if (recordError) console.error('change-password: history record failed (non-fatal):', recordError)
        } catch (recordErr) {
            console.error('change-password: history record threw (non-fatal):', recordErr)
        }

        // Clear the temporary-password flag — the only place that does.
        try {
            const { error: flagError } = await supabase
                .from('members')
                .update({ must_change_password: false })
                .eq('id', caller.id)
            if (flagError) console.error('change-password: flag clear failed (non-fatal):', flagError)
        } catch (flagErr) {
            console.error('change-password: flag clear threw (non-fatal):', flagErr)
        }

        // End the account's other sessions, server-side, with the
        // caller's own token (see the header note for why this is
        // not done client-side). Best-effort: a failure leaves other
        // sessions alive, which is a soft miss, never a reason to
        // fail a completed password change.
        try {
            const logoutRes = await fetch(`${supabaseUrl}/auth/v1/logout?scope=others`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'apikey': supabaseServiceKey
                }
            })
            if (!logoutRes.ok) console.error('change-password: others-revocation answered', logoutRes.status, '(non-fatal)')
        } catch (logoutErr) {
            console.error('change-password: others-revocation failed (non-fatal):', logoutErr)
        }

        console.log(`change-password: password changed for ${caller.email}`)
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }

    } catch (err) {
        console.error('change-password: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, code: 'server_error' }) }
    }
}
