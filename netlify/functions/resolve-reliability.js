
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Reliability build (2026-12-01): Breada's tap on a reliability
// flag — the ONLY way a flag changes state, behind the admin
// secret (fail-closed, like get-reliability).
//
// Actions:
//   'reviewed'  — she looked; the flag closes, nothing else moves.
//   'suspend'   — sitter flags only (the settled policy suspends
//                 sitters; families get review, never suspension).
//                 The flag's 'suspended' state is the record
//                 is_approved_caregiver reads, so the sitter leaves
//                 community discovery from this tap.
//   'reinstate' — a suspended flag returns to 'reviewed'; the
//                 sitter is discoverable again.
//
// Nothing here is automatic and nothing notifies the member from
// this function — the member's own standing line in their Settings
// reflects the state the next time they look, and Breada's
// concierge follow-up is hers to make.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export const handler = async (event) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-secret',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    // Role-based admin gate (2026-12-11): the caller's Supabase JWT
    // must belong to a member with members.is_admin = true. A
    // time-boxed shared-secret path exists only inside
    // _lib/require-admin.js for the dual-auth window (PR-B removes it).
    const gate = await requireAdmin(event, headers)
    if (!gate.ok) return gate.response

    let payload
    try {
        payload = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }
    }
    const { flagId, action } = payload || {}
    if (!flagId || !['reviewed', 'suspend', 'reinstate'].includes(action)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid flagId / action' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('resolve-reliability: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: flag, error: flagError } = await supabase
            .from('member_review_flags')
            .select('id, member_id, reason, status')
            .eq('id', flagId)
            .maybeSingle()
        if (flagError) throw flagError
        if (!flag) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Flag not found' }) }
        }

        const nowIso = new Date().toISOString()
        let update = null
        if (action === 'reviewed') {
            if (flag.status !== 'open') {
                return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only an open flag can be marked reviewed' }) }
            }
            update = { status: 'reviewed', resolved_at: nowIso, resolution_note: 'Reviewed by the Opeari team — no action taken.' }
        } else if (action === 'suspend') {
            if (flag.reason !== 'sitter_reliability') {
                return { statusCode: 409, headers, body: JSON.stringify({ error: 'Family flags are review-only — the settled policy never suspends a family' }) }
            }
            if (flag.status !== 'open') {
                return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only an open flag can be suspended' }) }
            }
            update = { status: 'suspended', resolution_note: `Suspended by the Opeari team on ${nowIso.slice(0, 10)} pending a review conversation.` }
        } else if (action === 'reinstate') {
            if (flag.status !== 'suspended') {
                return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only a suspended flag can be reinstated' }) }
            }
            update = { status: 'reviewed', resolved_at: nowIso, resolution_note: `Reinstated by the Opeari team on ${nowIso.slice(0, 10)}.` }
        }

        const { data: updated, error: updateError } = await supabase
            .from('member_review_flags')
            .update(update)
            .eq('id', flagId)
            .select('id, member_id, reason, event_count, status, resolution_note, created_at, resolved_at')
            .single()
        if (updateError) throw updateError

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, flag: updated }) }
    } catch (err) {
        console.error('resolve-reliability: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
