import { createClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'node:crypto'

// Role-based admin gate (2026-12-11) — the ONE door every admin
// Netlify function passes through. This is members.is_admin, the
// Opeari operator flag; it has nothing to do with
// household_members.is_admin (a family's own household admin).
//
// Normal path (the only path the UI uses):
//   1. Authorization: Bearer <Supabase session JWT>.
//   2. auth.getUser verifies the token with Supabase Auth.
//   3. The caller's members row, read on the service role, must
//      carry is_admin = true. That column is write-guarded in the
//      database (migration 20261211080000), so a member cannot
//      grant it to themselves through the app.
//
// TRANSITIONAL DUAL-AUTH (PR-B REMOVES THIS BLOCK): for a short,
// named cutover window the old shared secret also works, so admin
// access is never stranded while the JWT path is proven on a real
// phone and the create-referral-link caller moves to the mint
// button in AdminWaitlist. It is fail-closed three ways: the
// secret env must be set, NETLIFY_ADMIN_SECRET_DUAL_AUTH_UNTIL
// must be a valid ISO timestamp still in the future, and the
// header must match (constant-time). No expiry set = no secret
// path at all. The window is set deliberately at deploy time
// (24-48h), never left open-ended. PR-B deletes this block, the
// x-admin-secret CORS entries, and then the Netlify env vars.
//
// Logging records the auth PATH only — never a credential, token,
// or email.
//
// Fail-closed statuses: no/garbage/expired token 401; verified
// user who is not a member-admin 403; missing server config or a
// database error reading the member row 500.
//
// Usage:
//   const gate = await requireAdmin(event, headers)
//   if (!gate.ok) return gate.response
//   // gate.admin = { id, email, is_admin } on the JWT path,
//   // null on the transitional secret path; gate.path says which.

function secretMatches(presented, configured) {
    if (typeof presented !== 'string' || !presented || !configured) return false
    const a = Buffer.from(presented)
    const b = Buffer.from(configured)
    return a.length === b.length && timingSafeEqual(a, b)
}

function dualAuthSecretOk(event) {
    const until = Date.parse(process.env.NETLIFY_ADMIN_SECRET_DUAL_AUTH_UNTIL || '')
    if (!Number.isFinite(until) || Date.now() >= until) return false
    const presented = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    return secretMatches(presented, process.env.NETLIFY_ADMIN_SECRET)
}

export async function requireAdmin(event, corsHeaders) {
    const fail = (statusCode, error) => ({
        ok: false,
        response: { statusCode, headers: corsHeaders, body: JSON.stringify({ error }) }
    })

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('require-admin: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return fail(500, 'Configuration error')
    }

    // Transitional only (see header). An invalid or expired secret
    // falls through to the JWT path rather than locking out a
    // valid admin session that happens to carry a stale header.
    if (dualAuthSecretOk(event)) {
        console.log('require-admin: auth path=secret-dual-auth')
        return { ok: true, admin: null, user: null, path: 'secret-dual-auth' }
    }

    const authHeader = event.headers['authorization'] || event.headers['Authorization'] || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null
    if (!token) return fail(401, 'Unauthorized')

    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    if (userError || !userData || !userData.user) return fail(401, 'Unauthorized')

    const { data: member, error: memberError } = await supabase
        .from('members')
        .select('id, email, is_admin')
        .eq('id', userData.user.id)
        .maybeSingle()
    if (memberError) {
        console.error('require-admin: member lookup failed')
        return fail(500, 'Configuration error')
    }
    if (!member || member.is_admin !== true) return fail(403, 'Forbidden')

    console.log('require-admin: auth path=jwt')
    return { ok: true, admin: member, user: userData.user, path: 'jwt' }
}
