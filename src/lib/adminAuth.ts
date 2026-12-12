import { supabase } from './supabase'

// Role-based admin (2026-12-11) — the client half. Admin pages
// send the signed-in member's own Supabase session token and
// nothing else: no shared password, no sessionStorage. The UI is
// JWT-only even during the server's time-boxed dual-auth window.
// Enforcement is server-side (netlify/functions/_lib/
// require-admin.js re-verifies the token and members.is_admin —
// the operator flag, not household_members.is_admin); the check
// here only keeps non-admins from rendering the pages.

export interface AdminIdentity {
    memberId: string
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
    return { memberId: member.id }
}

// Fresh headers for one admin function call, read per call so a
// refreshed session token is always the one sent.
export async function adminAuthHeaders(): Promise<Record<string, string>> {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return {}
    return { Authorization: `Bearer ${session.access_token}` }
}
