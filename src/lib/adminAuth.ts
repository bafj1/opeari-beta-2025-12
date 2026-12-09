import { supabase } from './supabase'

// Role-based admin (2026-12-09) — the client half.
//
// Admin used to be a shared password typed into a form on the
// admin pages and sent to the functions as an x-admin-secret
// header. That is gone. Now:
//   * The admin pages attach the signed-in user's own Supabase
//     session token (Authorization: Bearer) to every admin
//     function call — see adminAuthHeaders().
//   * Every admin function verifies that token server-side and
//     requires the caller's member row to carry is_admin = true
//     (netlify/functions/_lib/require-admin.js). That check is
//     the enforcement; nothing here is trusted.
//   * getAdminIdentity() below is only for routing and display:
//     it lets the route gate (components/auth/AdminGate) keep
//     non-admins from ever rendering the admin pages.

export interface AdminIdentity {
    memberId: string
    token: string
}

export async function getAdminIdentity(): Promise<AdminIdentity | null> {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return null
    const { data: member, error } = await supabase
        .from('members')
        .select('id, is_admin')
        .eq('id', session.user.id)
        .maybeSingle()
    if (error || !member || member.is_admin !== true) return null
    return { memberId: member.id, token: session.access_token }
}

// Fresh headers for one admin function call. Reads the current
// session each time so a refreshed token is always the one sent.
export async function adminAuthHeaders(): Promise<Record<string, string>> {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return {}
    return { Authorization: `Bearer ${session.access_token}` }
}
