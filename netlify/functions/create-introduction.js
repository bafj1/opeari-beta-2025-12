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
//       existing row when the pair already has one. A NEW
//       create first re-checks the caregiver's hard filters
//       server-side (travel range, ages served) and refuses
//       with 422 on a proven violation — see checkHardFilters.
//   POST { action: 'set_status', id,
//          status: 'pending' | 'connected' | 'withdrawn' }
//     → moves an introduction; 'connected' stamps connected_at.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

function ageGroupOf(birthday) {
    if (!birthday) return null
    const years = (Date.now() - new Date(birthday).getTime()) / (365.25 * 24 * 3600 * 1000)
    if (years < 1) return 'infant'
    if (years < 3) return 'toddler'
    if (years < 5) return 'preschool'
    if (years < 13) return 'school_age'
    return 'teen'
}

const AGE_LABELS = {
    infant: 'Infant (0-1yr)', toddler: 'Toddler (1-3yr)', preschool: 'Preschool (3-5yr)',
    school_age: 'School Age (5-12yr)', teen: 'Teen (13+)',
}

// Hard-filter re-check, run server-side before a NEW
// introduction is created (red-team finding, 2026-12-08:
// enforcement cannot live only in the console UI hiding a
// button — this endpoint is the actual gate). Mirrors the
// console's ranking logic exactly: the caregiver's travel range
// against the database-resolved distance (member_distance_miles
// — never a client-side centroid table), and the ages she
// serves against the family's children. Unknowns pass: an unset
// travel range, no stated age groups, an unresolvable distance,
// or no children on file are not violations. A proven violation
// refuses the create.
async function checkHardFilters(supabase, caregiverId, familyId) {
    const fails = []

    const { data: prof } = await supabase
        .from('caregiver_profiles')
        .select('age_groups, max_travel_miles')
        .eq('user_id', caregiverId)
        .maybeSingle()

    if (prof && prof.max_travel_miles !== null && prof.max_travel_miles !== undefined) {
        const { data: miles, error } = await supabase
            .rpc('member_distance_miles', { p_a: caregiverId, p_b: familyId })
        if (!error && miles !== null && miles !== undefined
            && Number(miles) > Number(prof.max_travel_miles)) {
            fails.push(`Beyond the caregiver's travel range (${Number(miles).toFixed(1)} mi > ${prof.max_travel_miles} mi)`)
        }
    }

    const served = prof?.age_groups || []
    if (served.length > 0) {
        const { data: kids } = await supabase
            .from('kids').select('birthday').eq('user_id', familyId)
        const groups = [...new Set((kids || []).map(k => ageGroupOf(k.birthday)).filter(Boolean))]
        if (groups.length > 0 && !groups.some(g => served.includes(g))) {
            fails.push(`Children's ages (${groups.map(g => AGE_LABELS[g] || g).join(', ')}) are outside the caregiver's stated groups`)
        }
    }

    return fails
}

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
            const { caregiver_member_id, family_member_id, why_note, rate_hourly, minimum_hours, care_need_summary, availability_summary } = body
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

            // Pilot cohort only (2026-12-11): both parties must be in
            // introduction_pilot_members. Fails closed if un-migrated.
            const { data: pilot, error: pilotErr } = await supabase
                .from('introduction_pilot_members').select('member_id')
                .in('member_id', [caregiver_member_id, family_member_id])
            if (pilotErr || !pilot || pilot.length !== 2) {
                return { statusCode: 422, headers, body: JSON.stringify({ error: 'Both members must be in the introductions pilot cohort first' }) }
            }
            const hardFails = await checkHardFilters(supabase, caregiver_member_id, family_member_id)
            if (hardFails.length > 0) {
                return {
                    statusCode: 422, headers,
                    body: JSON.stringify({ error: 'This pair fails the caregiver\'s hard filters', hardFails })
                }
            }

            const { data, error } = await supabase
                .from('introductions')
                .insert({
                    caregiver_member_id,
                    family_member_id,
                    why_note: (why_note || '').trim() || null,
                    status: 'pending',
                    created_via: 'admin_console',
                    rate_hourly: rate_hourly ? Number(rate_hourly) : null,
                    minimum_hours: minimum_hours ? Number(minimum_hours) : null,
                    care_need_summary: (care_need_summary || '').trim() || null,
                    availability_summary: (availability_summary || '').trim() || null,
                })
                .select('*')
                .single()
            if (error) throw error
            // In-app notice to both sides (2026-12-11; previously none).
            // No names or details in the notice itself. Email is
            // deliberately not sent from here: send-notification-email
            // requires a member JWT, and inventing a service-role email
            // path is out of scope for the held pilot build.
            const { error: notifErr } = await supabase.from('notifications').insert(
                [caregiver_member_id, family_member_id].map(user_id => ({
                    user_id, type: 'village_update',
                    title: "We have someone we'd love to introduce you to",
                    body: 'A private introduction is waiting for you in Opeari. There is no pressure either way.',
                    link: '/introductions',
                })))
            if (notifErr) console.error('introduction notifications failed:', notifErr)
            return { statusCode: 200, headers, body: JSON.stringify({ introduction: data, alreadyExisted: false, notified: !notifErr }) }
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
