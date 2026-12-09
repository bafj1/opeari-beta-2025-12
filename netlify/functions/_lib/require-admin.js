import { createClient } from '@supabase/supabase-js'

// Role-based admin gate (2026-12-09) — the ONE door every admin
// Netlify function passes through. It replaces the shared
// x-admin-secret password (NETLIFY_ADMIN_SECRET), which granted
// everything to anyone holding one string and recorded nothing
// about who acted.
//
// How it works:
//   1. The caller sends their Supabase session JWT as
//      `Authorization: Bearer <token>` (the admin pages attach
//      the signed-in user's own token — see src/lib/adminAuth.ts).
//   2. The token is verified against Supabase Auth
//      (auth.getUser) — a forged or expired token fails here.
//   3. The caller's member row (members.id = auth user id) must
//      carry is_admin = true, read with the service role so the
//      client can never talk its way past it.
//
// Fail-closed throughout: no token, bad token, no member row,
// or is_admin not exactly true all refuse. Nothing about the
// old secret is consulted — the password no longer grants
// anything, even if the header is sent.
//
// Usage:
//   const gate = await requireAdmin(event, headers)
//   if (!gate.ok) return gate.response
//   // gate.admin is the caller's member row ({ id, email, is_admin })
export async function requireAdmin(event, corsHeaders) {
    const fail = (statusCode, error) => ({
        ok: false,
        response: {
            statusCode,
            headers: corsHeaders,
            body: JSON.stringify({ error })
        }
    })

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('require-admin: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return fail(500, 'Configuration error')
    }

    const authHeader = event.headers['authorization'] || event.headers['Authorization'] || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null
    if (!token) {
        return fail(401, 'Unauthorized')
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey)

    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    if (userError || !userData || !userData.user) {
        return fail(401, 'Unauthorized')
    }

    const { data: member, error: memberError } = await supabase
        .from('members')
        .select('id, email, is_admin')
        .eq('id', userData.user.id)
        .maybeSingle()
    if (memberError || !member || member.is_admin !== true) {
        return fail(403, 'Forbidden')
    }

    return { ok: true, admin: member, user: userData.user }
}
