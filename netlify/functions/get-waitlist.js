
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
    // Fix pass (Round 5 B-F1): fail CLOSED. The old check passed
    // when the env var was unset and no header was sent
    // (undefined !== undefined is false) — approve-waitlist-user's
    // guard, copied here: no configured secret, no data, ever.
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        // Fix pass: the caregiver-interest queue rides this same
        // secret-gated door (?kind=caregiver-interest) so the sitter
        // door's submissions land in the admin page beside the
        // waitlist. Fail-soft by design: if the table is not there
        // yet, the section simply reads empty — the waitlist itself
        // must never break over a garnish.
        if ((event.queryStringParameters || {}).kind === 'caregiver-interest') {
            try {
                const { data: interest, error: interestError } = await supabase
                    .from('caregiver_interest')
                    .select('*')
                    .order('created_at', { ascending: false })
                if (interestError) throw interestError
                return { statusCode: 200, headers, body: JSON.stringify(interest || []) }
            } catch (interestErr) {
                console.error('get-waitlist: caregiver interest fetch failed (section reads empty):', interestErr)
                return { statusCode: 200, headers, body: JSON.stringify([]) }
            }
        }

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

        // Batch 4: the referral-link lane. A nanny whose structured
        // link referral attached when she applied (the §5 trigger
        // stamped pending_referrals.waitlist_id) is flagged with the
        // referrer's display name — a submitted, structured referral
        // is a fact of the same strength as the lanes above, and the
        // queue's referral sort picks her up through the same
        // referralOf path. Garnish only, same discipline.
        try {
            const rows = data || []
            const ids = rows.map(r => r.id).filter(Boolean)
            if (ids.length > 0) {
                const { data: attached } = await supabase
                    .from('pending_referrals')
                    .select('waitlist_id, referrer_name')
                    .eq('status', 'attached')
                    .in('waitlist_id', ids)
                const byWaitlist = new Map()
                for (const pr of attached || []) {
                    if (!byWaitlist.has(pr.waitlist_id)) byWaitlist.set(pr.waitlist_id, pr.referrer_name)
                }
                for (const row of rows) {
                    const full = byWaitlist.get(row.id)
                    if (full) {
                        const parts = String(full).trim().split(/\s+/).filter(Boolean)
                        row.link_referrer_display = parts.length > 1
                            ? `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`
                            : (parts[0] || full)
                    }
                }
            }
        } catch (linkErr) {
            console.error('get-waitlist: link-referral match failed (queue unaffected):', linkErr)
        }

        // Refer a caretaker (2026-12-05): the kinds of care an
        // attached link referral named, so the queue can show WHAT
        // the caretaker provides next to WHO referred them. Its own
        // garnish block, separate from the referrer-name match
        // above: the caretaker_services column rides migration
        // 20261205030000, and a queue running before it lands must
        // lose only this line, never the referral lane itself.
        try {
            const rows = data || []
            const ids = rows.map(r => r.id).filter(Boolean)
            if (ids.length > 0) {
                const { data: withServices } = await supabase
                    .from('pending_referrals')
                    .select('waitlist_id, caretaker_services')
                    .eq('status', 'attached')
                    .in('waitlist_id', ids)
                const byWaitlist = new Map()
                for (const pr of withServices || []) {
                    const services = Array.isArray(pr.caretaker_services) ? pr.caretaker_services : []
                    if (services.length > 0 && !byWaitlist.has(pr.waitlist_id)) byWaitlist.set(pr.waitlist_id, services)
                }
                for (const row of rows) {
                    const services = byWaitlist.get(row.id)
                    if (services) row.link_referral_services = services
                }
            }
        } catch (svcErr) {
            console.error('get-waitlist: link-referral services match failed (queue unaffected):', svcErr)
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
