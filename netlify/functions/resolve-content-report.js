import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Round 7 (2026-12-02): actioning a content report. Two outcomes,
// in the table's own long-standing vocabulary (status check:
// pending / reviewed / action_taken / dismissed):
//   'reviewed' — read and judged; the content stays
//                (status 'reviewed').
//   'removed'  — the reported post or comment is deleted along
//                with the review (status 'action_taken',
//                action_taken 'removed').
// Fail-closed on the admin role gate, like every operator write.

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
    if (!reportId || !['reviewed', 'removed'].includes(action)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid reportId / action' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('resolve-content-report: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: report, error: readError } = await supabase
            .from('content_reports')
            .select('id, status, post_id, comment_id')
            .eq('id', reportId)
            .maybeSingle()
        if (readError) throw readError
        if (!report) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Report not found' }) }
        }
        if (report.status !== 'pending') {
            return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only a pending report can be actioned' }) }
        }

        // Close the report FIRST, and on a removal detach it from
        // the content before deleting: content_reports' FKs to
        // posts/post_comments are ON DELETE CASCADE, so deleting
        // the content first would take the report — the record of
        // the action itself — with it. (Found in the staging
        // exercise: the closing update matched 0 rows.)
        const { data: updated, error: updateError } = await supabase
            .from('content_reports')
            .update({
                status: action === 'removed' ? 'action_taken' : 'reviewed',
                action_taken: action,
                reviewed_at: new Date().toISOString(),
                ...(action === 'removed' ? { post_id: null, comment_id: null } : {}),
            })
            .eq('id', reportId)
            .select('id, status, action_taken, reviewed_at')
            .single()
        if (updateError) throw updateError

        if (action === 'removed') {
            if (report.post_id) {
                const { error: delError } = await supabase.from('posts').delete().eq('id', report.post_id)
                if (delError) throw delError
            } else if (report.comment_id) {
                const { error: delError } = await supabase.from('post_comments').delete().eq('id', report.comment_id)
                if (delError) throw delError
            }
        }

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, report: updated }) }
    } catch (err) {
        console.error('resolve-content-report: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
