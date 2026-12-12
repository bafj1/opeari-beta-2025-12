import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Batch 2 (2026-12-02): Breada's quiet "No" queue — the flags
// save_care_reflection writes when one side of a completed booking
// answers "No" to "would you book / care for them again?". Behind
// the admin page's role-based admin gate, FAIL-CLOSED exactly
// like get-sitter-reports: missing admin config serves
// nothing at all.
//
// The reflection_flags table has RLS on and no app-role access —
// this function (service role) is the operator's only read path.
// Nothing here is ever reachable from a member's session, and
// nothing about a flag is ever shown to either party on the
// booking: the ANSWER blind-reveals between the two of them as
// designed; the flag is Breada's copy of the fact, hers alone.
//
// Returns open flags plus recently reviewed ones (so a pattern
// stays visible), each with both members' labels, the booking's
// when, and the operator's context for that booking: the answerer's
// tags and both again-answers, read fresh from the sits row — the
// concierge view of the booking the settled rule allows her.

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
            console.error('get-reflection-flags: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: flags, error } = await supabase
            .from('reflection_flags')
            .select('id, sit_id, answered_by_member_id, about_member_id, side, status, created_at, reviewed_at')
            .order('created_at', { ascending: false })
            .limit(100)

        if (error) throw error

        const rows = flags || []
        const memberIds = [...new Set(rows.flatMap(f => [f.answered_by_member_id, f.about_member_id]).filter(Boolean))]
        const { data: members } = memberIds.length
            ? await supabase.from('members').select('id, first_name, last_name').in('id', memberIds)
            : { data: [] }
        const memberById = new Map((members || []).map(m => [m.id, m]))
        const label = (id) => {
            const m = id ? memberById.get(id) : null
            if (!m) return 'A member'
            const first = (m.first_name || '').trim()
            const initial = (m.last_name || '').trim().charAt(0)
            return first ? (initial ? `${first} ${initial}.` : first) : 'A member'
        }

        const sitIds = [...new Set(rows.map(f => f.sit_id).filter(Boolean))]
        const { data: sits } = sitIds.length
            ? await supabase.from('sits')
                .select('id, sit_date, start_time, end_time, children_names, family_tags, caregiver_tags, family_again, caregiver_again')
                .in('id', sitIds)
            : { data: [] }
        const sitById = new Map((sits || []).map(s => [s.id, s]))

        const out = rows.map(f => {
            const sit = f.sit_id ? sitById.get(f.sit_id) : null
            return {
                ...f,
                answered_by_label: label(f.answered_by_member_id),
                about_label: label(f.about_member_id),
                booking: sit ? {
                    sit_date: sit.sit_date,
                    start_time: sit.start_time,
                    end_time: sit.end_time,
                    children_names: sit.children_names,
                } : null,
                // The operator's context: what the answerer tapped
                // alongside the "No", and how the other side
                // answered — her view of the booking, never theirs.
                answerer_tags: sit
                    ? (f.side === 'family' ? (sit.family_tags || []) : (sit.caregiver_tags || []))
                    : [],
                family_again: sit ? sit.family_again : null,
                caregiver_again: sit ? sit.caregiver_again : null,
            }
        })

        return { statusCode: 200, headers, body: JSON.stringify({ flags: out }) }
    } catch (err) {
        console.error('get-reflection-flags: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
