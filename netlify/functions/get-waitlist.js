
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export const handler = async (event) => {
    // 1. Headers & Method Check
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }

    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // 2. Security Check (Admin Secret)
    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data, error } = await supabase
            .from('waitlist')
            .select('*')
            .order('created_at', { ascending: false })

        if (error) throw error

        // Build #6: the referral lane's second door. A member can
        // save a sitter referral under an email (ReferCaregiverModal
        // → invites) before the sitter ever sees the waitlist; if
        // she later joins the waitlist by typing the address
        // herself — no link click — her row carries no attached
        // referrer, but the referral is still a fact. Match pending
        // invites by email and name the referrer on the row
        // (email_referrer_display) so the admin queue can mark and
        // prioritize her identically. Garnish only: any failure
        // here logs and the queue still loads.
        try {
            const rows = data || []
            const unattached = rows.filter(r => !r.referrer_display && r.email)
            if (unattached.length > 0) {
                const { data: invites } = await supabase
                    .from('invites')
                    .select('inviter_id, invitee_email')
                    .eq('status', 'pending')
                if (invites && invites.length > 0) {
                    const inviterByEmail = new Map()
                    for (const inv of invites) {
                        const key = (inv.invitee_email || '').trim().toLowerCase()
                        if (key && !inviterByEmail.has(key)) inviterByEmail.set(key, inv.inviter_id)
                    }
                    const inviterIds = [...new Set(invites.map(i => i.inviter_id).filter(Boolean))]
                    const { data: inviters } = await supabase
                        .from('members')
                        .select('id, first_name, last_name')
                        .in('id', inviterIds)
                    const displayById = new Map()
                    for (const m of inviters || []) {
                        displayById.set(m.id, m.last_name
                            ? `${m.first_name} ${m.last_name.charAt(0)}.`
                            : m.first_name)
                    }
                    for (const row of unattached) {
                        const inviterId = inviterByEmail.get((row.email || '').trim().toLowerCase())
                        const display = inviterId ? displayById.get(inviterId) : null
                        if (display) row.email_referrer_display = display
                    }
                }
            }
        } catch (inviteErr) {
            console.error('get-waitlist: email-invite referral match failed (queue unaffected):', inviteErr)
        }

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(data)
        }
    } catch (err) {
        console.error('Admin Fetch Error:', err)
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: err.message })
        }
    }
}
