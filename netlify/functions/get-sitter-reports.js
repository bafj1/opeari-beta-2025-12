
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Round 6 (2026-12-02): Breada's sitter-report queue — the private
// notes sitters send Opeari about a family or a session (fix 4).
// Behind the admin page's role-based admin gate, FAIL-CLOSED
// exactly like get-reliability: missing admin config
// serves nothing at all.
//
// The sitter_reports table has RLS on and no app-role access —
// this function (service role) is the operator's only read path,
// and nothing here is ever reachable from a member's session. A
// family can never see a report about them: not the note, not the
// flag, not that a report exists.
//
// Returns open reports plus recently reviewed ones (so a pattern
// across sitters stays visible), each with the reporter's and the
// family's labels and the booking's when — all read fresh here.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

const REASON_LABELS = {
    went_fine: 'Went fine',
    felt_off: 'Something felt off',
    felt_unsafe: 'I felt unsafe',
    house_or_payment: 'A problem with the house or payment',
    other: 'Other',
}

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
            console.error('get-sitter-reports: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: reports, error } = await supabase
            .from('sitter_reports')
            .select('id, sit_id, reporter_member_id, family_member_id, reason, note, needs_support, source, status, created_at, reviewed_at')
            .order('created_at', { ascending: false })
            .limit(100)

        if (error) throw error

        const rows = reports || []
        const memberIds = [...new Set(rows.flatMap(r => [r.reporter_member_id, r.family_member_id]).filter(Boolean))]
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

        const sitIds = [...new Set(rows.map(r => r.sit_id).filter(Boolean))]
        const { data: sits } = sitIds.length
            ? await supabase.from('sits').select('id, sit_date, start_time, end_time, children_names').in('id', sitIds)
            : { data: [] }
        const sitById = new Map((sits || []).map(s => [s.id, s]))

        const out = rows.map(r => {
            const sit = r.sit_id ? sitById.get(r.sit_id) : null
            return {
                ...r,
                reason_label: REASON_LABELS[r.reason] || r.reason,
                reporter_label: label(r.reporter_member_id),
                family_label: label(r.family_member_id),
                booking: sit ? {
                    sit_date: sit.sit_date,
                    start_time: sit.start_time,
                    end_time: sit.end_time,
                    children_names: sit.children_names,
                } : null,
            }
        })

        // Round 7: the family's reports ride the same queue call —
        // one operator surface for both private lines. A failure
        // here never costs the sitter queue its read.
        let familyOut = []
        try {
            const { data: famReports, error: famError } = await supabase
                .from('family_reports')
                .select('id, sit_id, reporter_member_id, caregiver_member_id, reason, note, needs_support, source, status, created_at, reviewed_at')
                .order('created_at', { ascending: false })
                .limit(100)
            if (famError) throw famError
            const famRows = famReports || []
            const famMemberIds = [...new Set(famRows.flatMap(r => [r.reporter_member_id, r.caregiver_member_id]).filter(Boolean))]
            const { data: famMembers } = famMemberIds.length
                ? await supabase.from('members').select('id, first_name, last_name').in('id', famMemberIds)
                : { data: [] }
            const famById = new Map((famMembers || []).map(m => [m.id, m]))
            const famLabel = (id) => {
                const m = id ? famById.get(id) : null
                if (!m) return 'A member'
                const first = (m.first_name || '').trim()
                const initial = (m.last_name || '').trim().charAt(0)
                return first ? (initial ? `${first} ${initial}.` : first) : 'A member'
            }
            const famSitIds = [...new Set(famRows.map(r => r.sit_id).filter(Boolean))]
            const { data: famSits } = famSitIds.length
                ? await supabase.from('sits').select('id, sit_date, start_time, end_time, children_names').in('id', famSitIds)
                : { data: [] }
            const famSitById = new Map((famSits || []).map(s => [s.id, s]))
            familyOut = famRows.map(r => {
                const sit = r.sit_id ? famSitById.get(r.sit_id) : null
                return {
                    ...r,
                    reason_label: REASON_LABELS[r.reason] || r.reason,
                    reporter_label: famLabel(r.reporter_member_id),
                    caregiver_label: famLabel(r.caregiver_member_id),
                    booking: sit ? {
                        sit_date: sit.sit_date,
                        start_time: sit.start_time,
                        end_time: sit.end_time,
                        children_names: sit.children_names,
                    } : null,
                }
            })
        } catch (famErr) {
            console.error('get-sitter-reports: family reports read failed (sitter queue unaffected):', famErr)
        }

        return { statusCode: 200, headers, body: JSON.stringify({ reports: out, familyReports: familyOut }) }
    } catch (err) {
        console.error('get-sitter-reports: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
