import { createClient } from '@supabase/supabase-js'

// Create / update an introduction (2026-12-08): the write side
// of the operator's match console — behind the admin
// x-admin-secret convention, FAIL-CLOSED like every other
// operator write. Introductions are created ONLY here (and by
// the operator personally): members have no insert policy on
// the introductions table, by design (Matches Layer 1).
//
//   POST { action: 'create', caregiver_member_id,
//          family_member_id, why_note }
//     → inserts a 'pending' introduction, or returns the
//       existing row when the pair already has one.
//   POST { action: 'set_status', id,
//          status: 'pending' | 'connected' | 'withdrawn' }
//     → moves an introduction; 'connected' stamps connected_at.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export const handler = async (event) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('create-introduction: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const body = JSON.parse(event.body || '{}')

        if (body.action === 'create') {
            const { caregiver_member_id, family_member_id, why_note } = body
            if (!caregiver_member_id || !family_member_id) {
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'caregiver_member_id and family_member_id are required' }) }
            }
            if (caregiver_member_id === family_member_id) {
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'A member cannot be introduced to themselves' }) }
            }

            const { data: existing } = await supabase
                .from('introductions')
                .select('*')
                .eq('caregiver_member_id', caregiver_member_id)
                .eq('family_member_id', family_member_id)
                .maybeSingle()
            if (existing) {
                return { statusCode: 200, headers, body: JSON.stringify({ introduction: existing, alreadyExisted: true }) }
            }

            const { data, error } = await supabase
                .from('introductions')
                .insert({
                    caregiver_member_id,
                    family_member_id,
                    why_note: (why_note || '').trim() || null,
                    status: 'pending',
                    created_via: 'admin_console',
                })
                .select('*')
                .single()
            if (error) throw error
            return { statusCode: 200, headers, body: JSON.stringify({ introduction: data, alreadyExisted: false }) }
        }

        if (body.action === 'set_status') {
            const { id, status } = body
            if (!id || !['pending', 'connected', 'withdrawn'].includes(status)) {
                return { statusCode: 400, headers, body: JSON.stringify({ error: 'id and a valid status are required' }) }
            }
            const patch = { status, updated_at: new Date().toISOString() }
            if (status === 'connected') patch.connected_at = new Date().toISOString()
            if (status === 'pending') patch.connected_at = null
            const { data, error } = await supabase
                .from('introductions')
                .update(patch)
                .eq('id', id)
                .select('*')
                .single()
            if (error) throw error
            return { statusCode: 200, headers, body: JSON.stringify({ introduction: data }) }
        }

        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown action' }) }
    } catch (err) {
        console.error('create-introduction error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message || 'Internal error' }) }
    }
}
