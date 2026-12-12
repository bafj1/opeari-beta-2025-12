import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Round 7 (2026-12-02): the content-reports queue, readable at
// last. Members have been able to report Village posts and
// comments since the community shipped; the rows landed in
// content_reports and nothing ever read them (the notify route
// did not exist; no operator surface selected the table). This is
// the read path, behind the same fail-closed role-based admin gate
// convention as the other operator queues, returning each report
// with the reported content itself so it can be judged in place.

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
            console.error('get-content-reports: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: reports, error } = await supabase
            .from('content_reports')
            .select('id, reporter_id, post_id, comment_id, reported_user_id, reason, description, status, reviewed_at, reviewed_by, action_taken, created_at')
            .order('created_at', { ascending: false })
            .limit(100)
        if (error) throw error

        const rows = reports || []
        const memberIds = [...new Set(rows.flatMap(r => [r.reporter_id, r.reported_user_id]).filter(Boolean))]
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

        const postIds = [...new Set(rows.map(r => r.post_id).filter(Boolean))]
        const { data: posts } = postIds.length
            ? await supabase.from('posts').select('id, content, author_id').in('id', postIds)
            : { data: [] }
        const postById = new Map((posts || []).map(p => [p.id, p]))
        const commentIds = [...new Set(rows.map(r => r.comment_id).filter(Boolean))]
        const { data: comments } = commentIds.length
            ? await supabase.from('post_comments').select('id, content, author_id').in('id', commentIds)
            : { data: [] }
        const commentById = new Map((comments || []).map(c => [c.id, c]))

        const out = rows.map(r => {
            const item = r.post_id ? postById.get(r.post_id) : r.comment_id ? commentById.get(r.comment_id) : null
            return {
                ...r,
                item_type: r.post_id ? 'post' : r.comment_id ? 'comment' : 'content',
                item_content: item?.content || null,
                reporter_label: label(r.reporter_id),
                reported_label: label(r.reported_user_id || item?.author_id),
            }
        })

        return { statusCode: 200, headers, body: JSON.stringify({ reports: out }) }
    } catch (err) {
        console.error('get-content-reports: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
