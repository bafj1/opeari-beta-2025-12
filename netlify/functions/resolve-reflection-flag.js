import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Batch 2 (2026-12-02): Breada's tap on a "wouldn't book again"
// flag — the only way a flag changes state, behind the admin
// secret (fail-closed, like resolve-sitter-report). One action:
//   'reviewed' — she read it; the flag closes. Nothing notifies
//                anyone, ever: the flag was always hers alone.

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
    if (!flagId || action !== 'reviewed') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid flagId / action' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('resolve-reflection-flag: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: flag, error: readError } = await supabase
            .from('reflection_flags')
            .select('id, status')
            .eq('id', flagId)
            .maybeSingle()
        if (readError) throw readError
        if (!flag) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Flag not found' }) }
        }
        if (flag.status !== 'open') {
            return { statusCode: 409, headers, body: JSON.stringify({ error: 'Only an open flag can be marked reviewed' }) }
        }

        const { data: updated, error: updateError } = await supabase
            .from('reflection_flags')
            .update({ status: 'reviewed', reviewed_at: new Date().toISOString() })
            .eq('id', flagId)
            .select('id, status, reviewed_at')
            .single()
        if (updateError) throw updateError

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, flag: updated }) }
    } catch (err) {
        console.error('resolve-reflection-flag: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
