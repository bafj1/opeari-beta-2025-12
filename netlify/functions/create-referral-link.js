import { createClient } from '@supabase/supabase-js'
import { createHash, randomBytes } from 'node:crypto'
import { requireAdmin } from './_lib/require-admin.js'

// Batch 4 (2026-12-02): mint a prefilled referral link.
//
// Breada's flow: the comment is the front door; when a mom agrees,
// the follow-up is a link with her details already filled in. This
// function is that mint — admin-gated on the standing
// role-based admin gate, like the approval function. The token
// is 256-bit random (the audit's floor was 128); only its SHA-256
// is stored, so the table alone can never reconstruct a live link.
// Links expire in 90 days and can be revoked by flipping the row.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // Role-based admin gate (2026-12-11): the caller's Supabase JWT
    // must belong to a member with members.is_admin = true. A
    // time-boxed shared-secret path exists only inside
    // _lib/require-admin.js for the dual-auth window (PR-B removes it).
    const gate = await requireAdmin(event, headers)
    if (!gate.ok) return gate.response

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('create-referral-link: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) }
    }
    const siteUrl = process.env.URL || 'https://opeari.com'

    let body
    try {
        body = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }
    }
    const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const referrerName = clean(body.referrerName, 80)
    const referrerEmail = clean(body.referrerEmail, 254).toLowerCase()
    const referrerPhone = clean(body.referrerPhone, 32)
    const referrerMemberId = typeof body.referrerMemberId === 'string' ? body.referrerMemberId : null

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const token = randomBytes(32).toString('base64url')
        const tokenHash = createHash('sha256').update(token).digest('hex')
        const { data, error } = await supabase
            .from('referral_links')
            .insert({
                token_hash: tokenHash,
                referrer_member_id: referrerMemberId,
                referrer_name: referrerName || null,
                referrer_email: referrerEmail || null,
                referrer_phone: referrerPhone || null,
                created_by: 'create-referral-link'
            })
            .select('id, expires_at')
            .single()
        if (error) throw error
        return {
            statusCode: 200, headers,
            body: JSON.stringify({
                ok: true,
                url: `${siteUrl}/refer-a-caretaker?t=${token}`,
                linkId: data.id,
                expiresAt: data.expires_at
            })
        }
    } catch (err) {
        console.error('create-referral-link: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
