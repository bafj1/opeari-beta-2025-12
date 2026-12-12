
import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Round 6 (2026-12-02): Breada's tap on a sitter report — the only
// way a report changes state, behind the admin role gate
// (fail-closed, like resolve-reliability). One action:
//   'reviewed' — she read it; the report closes. Nothing notifies
//                anyone: the sitter hears from Breada directly if
//                she reaches out, and the family never hears
//                anything at all, ever.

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
    const { reportId, action } = payload || {}
    if (!reportId || action !== 'reviewed') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid reportId / action' }) }
    }
    // Round 7: the same resolve serves the family's queue when the
    // caller says so — one door, two tables, identical semantics.
    const table = payload.kind === 'family' ? 'family_reports' : 'sitter_reports'

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('resolve-sitter-report: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: report, error: readError } = await supabase
            .from(table)
            .select('id, status')
            .eq('id', reportId)
            .maybeSingle()
        if (readError) throw readError
        if (!report) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Report not found' }) }
        }
        if (report.status !== 'open') {
            return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only an open report can be marked reviewed' }) }
        }

        const { data: updated, error: updateError } = await supabase
            .from(table)
            .update({ status: 'reviewed', reviewed_at: new Date().toISOString() })
            .eq('id', reportId)
            .select('id, status, reviewed_at')
            .single()
        if (updateError) throw updateError

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, report: updated }) }
    } catch (err) {
        console.error('resolve-sitter-report: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
