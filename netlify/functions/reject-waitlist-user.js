
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export const handler = async (event) => {
    // 1. Headers & Method Check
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
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // 2. Security Check (Admin Secret)
    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    // Fix pass (Round 5 B-F1): fail CLOSED. The old check passed
    // when the env var was unset and no header was sent
    // (undefined !== undefined is false) — approve-waitlist-user's
    // guard, copied here: no configured secret, no data, ever.
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const { id } = JSON.parse(event.body)

        if (!id) {
            return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing ID' }) }
        }

        const { data, error } = await supabase
            .from('waitlist')
            .update({ status: 'rejected' })
            .eq('id', id)
            .select()

        if (error) throw error

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ ok: true, data })
        }
    } catch (err) {
        console.error('Admin Reject Error:', err)
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: err.message })
        }
    }
}
