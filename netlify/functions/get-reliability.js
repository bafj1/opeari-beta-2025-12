
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Reliability build (2026-12-01): Breada's reliability review
// queue, behind the admin page's existing role-based admin gate
// (get-waitlist's pattern) — with one deliberate hardening: the
// check FAILS CLOSED. If admin config is missing on the
// server, nothing is served at all (an unset env must never compare
// equal to a missing header).
//
// Returns the flags that need her (status 'open') plus the ones she
// has suspended (so she can reinstate), each with the member's
// CURRENT derived counts and recent events — re-derived per request
// through the reliability RPCs on the service role, never cached
// from the flag row (the flag's event_count is the count AT the
// crossing; the ledger is the truth now).

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export const handler = async (event) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-secret',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    // Role-based admin gate (2026-12-11): the caller's Supabase JWT
    // must belong to a member with members.is_admin = true. A
    // time-boxed shared-secret path exists only inside
    // _lib/require-admin.js for the dual-auth window (PR-B removes it).
    const gate = await requireAdmin(event, headers)
    if (!gate.ok) return gate.response

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('get-reliability: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: flags, error } = await supabase
            .from('member_review_flags')
            .select('id, member_id, reason, event_count, status, resolution_note, created_at, resolved_at')
            .in('status', ['open', 'suspended'])
            .order('created_at', { ascending: false })

        if (error) throw error

        const rows = flags || []
        const memberIds = [...new Set(rows.map(f => f.member_id))]
        const { data: members } = memberIds.length
            ? await supabase.from('members').select('id, first_name, last_name, role').in('id', memberIds)
            : { data: [] }
        const memberById = new Map((members || []).map(m => [m.id, m]))

        const out = []
        for (const flag of rows) {
            const m = memberById.get(flag.member_id)
            const label = m
                ? ((m.first_name || '').trim()
                    ? `${m.first_name.trim()}${(m.last_name || '').trim() ? ` ${m.last_name.trim().charAt(0)}.` : ''}`
                    : 'A member')
                : 'A member'

            let counts = null
            let events = []
            try {
                const { data: c } = await supabase.rpc('reliability_counts', { p_member_id: flag.member_id })
                counts = c || null
            } catch { /* counts are garnish — the queue still loads */ }
            try {
                const since = new Date(Date.now() - 90 * 86400000).toISOString()
                const { data: ev } = await supabase.rpc('reliability_events', { p_member_id: flag.member_id })
                events = (ev || []).filter(e => e.occurred_at >= since).slice(0, 5)
            } catch { /* same */ }

            out.push({
                ...flag,
                member_label: label,
                member_role: m?.role || null,
                counts,
                events,
            })
        }

        return { statusCode: 200, headers, body: JSON.stringify({ flags: out }) }
    } catch (err) {
        console.error('get-reliability: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
