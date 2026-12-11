import { createClient } from '@supabase/supabase-js'

// Temporary availability, operator reader (2026-12-11): the
// current/upcoming extra and away ranges caregivers add in
// Settings (migration 20261211010000), for the Match Console.
// Same door as get-match-console — x-admin-secret, FAIL-CLOSED
// when NETLIFY_ADMIN_SECRET is unset, service role — in its own
// function so this held PR does not edit get-match-console.js
// under the held onboarding PR. If the role-based admin work
// lands first, move this behind that gate with the rest.
//
// Expiry is the migration's rule: current only while
// end_date >= today in America/Los_Angeles, computed here the
// same way src/lib/tempAvailability.ts computes it. Expired
// rows are never returned. Test members are excluded — this is
// the operator's real board. Names and ZIP only; no email, no
// coordinates, nothing a match decision does not need.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

export function losAngelesToday(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now)
}

export const handler = async (event) => {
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
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('get-temp-availability: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const today = losAngelesToday()

        const { data: rows, error } = await supabase
            .from('caregiver_availability_exceptions')
            .select('id, member_id, kind, start_date, end_date, note')
            .gte('end_date', today)
            .order('start_date', { ascending: true })
        if (error) throw error

        const ids = [...new Set((rows || []).map(r => r.member_id))]
        let memberById = new Map()
        if (ids.length > 0) {
            const { data: members, error: membersErr } = await supabase
                .from('members')
                .select('id, first_name, last_name, zip_code, is_test')
                .in('id', ids)
            if (membersErr) throw membersErr
            memberById = new Map((members || []).map(m => [m.id, m]))
        }

        const changes = (rows || [])
            .filter(r => r.end_date >= today && memberById.get(r.member_id) && !memberById.get(r.member_id).is_test)
            .map(r => {
                const m = memberById.get(r.member_id)
                return {
                    id: r.id,
                    memberId: r.member_id,
                    caregiverName: `${m.first_name || ''} ${(m.last_name || '').trim()}`.trim() || 'Unknown',
                    zip: m.zip_code || null,
                    kind: r.kind,
                    startDate: r.start_date,
                    endDate: r.end_date,
                    note: r.note || null,
                    underway: r.start_date <= today,
                }
            })

        return { statusCode: 200, headers, body: JSON.stringify({ today, changes }) }
    } catch (err) {
        console.error('get-temp-availability error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Could not load temporary availability.' }) }
    }
}
