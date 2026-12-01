import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { randomInt } from 'node:crypto'

// Build #1 (2026-12-01): the approval-flow rebuild. Approving a
// waitlist row now CREATES the account, server-side — the Khamarie
// rescue of Nov 29, productized — instead of emailing an invite
// link through the vendor's broken link path (SU-574355: the old
// version of this function generated an invite/magic link that
// could never verify, and created nothing).
//
// What an approval does now, in order:
//   1. Writes the member_approvals row (Build #1 migration §1) —
//      the gate's record that this person may hold a member row.
//   2. Creates the auth user via the Auth Admin API with a CSPRNG
//      temporary password (or finds the existing auth user).
//   3. Creates the member row, consent-stamped at the current
//      versions (mirroring src/lib/auth/ensureMemberRow.ts).
//   4. Marks the waitlist row approved.
//   5. Sends the welcome email through Opeari's own Resend pipe:
//      the temporary password, the sign-in link, and "change it in
//      Settings once you're in" — the password-reset runbook's
//      shape, in plain language, no emojis.
//
// IDEMPOTENT, deliberately: approving twice never creates a second
// account and never resets a password the person already changed.
//   - Member row already exists        -> state 'already_member',
//                                         nothing written, no email.
//   - Auth user exists, never signed in -> member + approval are
//                                         created and a temporary
//                                         password is set (any
//                                         password on that account
//                                         came from a generated
//                                         link, never from them).
//   - Auth user exists, HAS signed in   -> member + approval are
//                                         created; the password is
//                                         NOT touched; the welcome
//                                         email points them at the
//                                         password they chose (and
//                                         the reset flow if lost).
//                                         state 'welcomed_existing_account'.
//
// Gating follows the admin page's existing convention: the page
// sends x-admin-secret, checked against NETLIFY_ADMIN_SECRET, and
// every data write runs on the service role. Config problems fail
// loud (500) before anything is written, like the other functions.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

// Consent versions — keep in sync with TOS_VERSION /
// PRIVACY_VERSION in src/lib/auth/ensureMemberRow.ts.
const TOS_VERSION = '2026-11-28'
const PRIVACY_VERSION = '2026-01-01'

const PASSWORD_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

function temporaryPassword() {
    let out = ''
    for (let i = 0; i < 20; i++) {
        out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]
    }
    return out
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

async function findAuthUserByEmail(supabase, email) {
    // The Auth Admin API has no by-email lookup; page through the
    // user list (the project is small; 1000/page) and match exactly,
    // case-insensitively — the same lookup the reset runbook does.
    let page = 1
    for (;;) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        const users = data?.users || []
        const hit = users.find(u => (u.email || '').toLowerCase() === email)
        if (hit) return hit
        if (users.length < 1000) return null
        page += 1
    }
}

function welcomeEmailHtml({ firstName, siteUrl, tempPassword }) {
    const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : 'Hi,'
    const passwordBlock = tempPassword ? `
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Your account is ready. Here is a temporary password to sign in with:
            </p>
            <div style="background: #FFFAF5; border: 1.5px solid #8BD7C7; border-radius: 12px; padding: 18px 20px; margin: 0 0 16px; text-align: center;">
                <p style="color: #2F3E34; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; margin: 0; font-family: monospace; overflow-wrap: anywhere;">${escapeHtml(tempPassword)}</p>
            </div>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Sign in at <a href="${siteUrl}/login" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(siteUrl.replace(/^https?:\/\//, ''))}/login</a> with this email address and that password — then change it right away: Settings, then Account, then Change Password.
            </p>` : `
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Your account is ready. You already have an Opeari login from an earlier step, so sign in at <a href="${siteUrl}/login" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(siteUrl.replace(/^https?:\/\//, ''))}/login</a> with the password you chose. If you don't remember it, use "Forgot your password?" on the sign-in page and we'll email you a temporary one.
            </p>`
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">You're approved — welcome to Opeari</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${greeting}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                I'm Breada — I review every new member personally, and yours is approved. Glad you're here.
            </p>
            ${passwordBlock}
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Opeari is how families run care with sitters they already know and trust: live updates while you're out, and a written summary when the day ends.
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0;">
                Questions? Just reply to this email.
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 16px 0 0;">— Breada</p>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">Opeari Support</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                Every family needs a village. Opeari builds yours.
            </p>
        </div>
    </div>
</div>
    `
}

function welcomeEmailText({ firstName, siteUrl, tempPassword }) {
    const lines = [
        firstName ? `Hi ${firstName},` : 'Hi,',
        '',
        "I'm Breada — I review every new member personally, and yours is approved. Glad you're here.",
        '',
    ]
    if (tempPassword) {
        lines.push(
            'Your account is ready. Here is a temporary password to sign in with:',
            '',
            tempPassword,
            '',
            `Sign in at ${siteUrl}/login with this email address and that password — then change it right away: Settings, then Account, then Change Password.`,
            '',
        )
    } else {
        lines.push(
            `Your account is ready. You already have an Opeari login from an earlier step, so sign in at ${siteUrl}/login with the password you chose. If you don't remember it, use "Forgot your password?" on the sign-in page and we'll email you a temporary one.`,
            '',
        )
    }
    lines.push(
        "Opeari is how families run care with sitters they already know and trust: live updates while you're out, and a written summary when the day ends.",
        '',
        'Questions? Just reply to this email.',
        '',
        '— Breada',
    )
    return lines.join('\n')
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // Security check (the admin page's existing convention).
    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const resendApiKey = process.env.RESEND_API_KEY
    if (!supabaseUrl || !supabaseServiceKey || !resendApiKey) {
        console.error('approve-waitlist-user: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / RESEND_API_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) }
    }
    const siteUrl = process.env.URL || 'https://opeari.com'

    let waitlistId
    try {
        waitlistId = JSON.parse(event.body || '{}').id
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }
    }
    if (!waitlistId || typeof waitlistId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing waitlist id' }) }
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const resend = new Resend(resendApiKey)

        // The waitlist row is the source of truth for who is being
        // approved — never the request body.
        const { data: row, error: rowError } = await supabase
            .from('waitlist')
            .select('id, email, first_name, last_name, zip_code, role, phone, status')
            .eq('id', waitlistId)
            .maybeSingle()

        // Build #6: the row's referral fact, read separately and
        // tolerated-missing — approval must work identically on a
        // database where the Build #6 columns have not landed yet.
        let referrerMemberId = null
        let referrerWaitlistId = null
        try {
            const { data: refRow } = await supabase
                .from('waitlist')
                .select('referrer_member_id, referrer_waitlist_id')
                .eq('id', waitlistId)
                .maybeSingle()
            referrerMemberId = refRow?.referrer_member_id ?? null
            referrerWaitlistId = refRow?.referrer_waitlist_id ?? null
        } catch { /* pre-Build-#6 database: no referral columns yet */ }
        if (rowError) throw rowError
        if (!row) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Waitlist entry not found' }) }
        }
        const email = (row.email || '').trim().toLowerCase()
        if (!email) {
            return { statusCode: 422, headers, body: JSON.stringify({ error: 'Waitlist entry has no email address' }) }
        }
        const firstName = (row.first_name || '').trim()
        const lastName = (row.last_name || '').trim()
        const memberRole = row.role === 'caregiver' ? 'caregiver' : 'family'

        const markWaitlistApproved = async () => {
            const { error } = await supabase
                .from('waitlist')
                .update({
                    status: 'approved',
                    approved_at: new Date().toISOString(),
                    invited_at: new Date().toISOString()
                })
                .eq('id', row.id)
            if (error) console.error('approve-waitlist-user: waitlist status update FAILED:', error)
        }

        // ── Idempotency, first rung: already a member. ────────────
        const { data: existingMember } = await supabase
            .from('members')
            .select('id')
            .ilike('email', email)
            .maybeSingle()
        if (existingMember) {
            await markWaitlistApproved()
            console.log(`approve-waitlist-user: ${email} is already a member — nothing created, no email sent.`)
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ ok: true, state: 'already_member', emailSent: false })
            }
        }

        // ── The approval record (the gate's half of this release). ──
        const { error: approvalError } = await supabase
            .from('member_approvals')
            .insert({
                email,
                source: 'waitlist_approval',
                source_ref: row.id,
                created_by: 'approve-waitlist-user'
            })
        if (approvalError && approvalError.code !== '23505') {
            // 23505 = an approval already exists for this email
            // (backfill or an earlier run) — that IS the approved
            // state, so it is not an error. Anything else is loud.
            console.error('approve-waitlist-user: approval insert FAILED:', approvalError)
            throw approvalError
        }

        // ── The auth user: find, or create with a temp password. ──
        let authUser = await findAuthUserByEmail(supabase, email)
        let tempPassword = null
        let state = 'created'
        if (!authUser) {
            tempPassword = temporaryPassword()
            const { data: created, error: createError } = await supabase.auth.admin.createUser({
                email,
                password: tempPassword,
                email_confirm: true,
                user_metadata: {
                    first_name: firstName,
                    last_name: lastName,
                    zip_code: row.zip_code || undefined,
                    intent: row.role === 'caregiver' ? 'caregiver' : undefined
                }
            })
            if (createError) throw createError
            authUser = created.user
        } else if (!authUser.last_sign_in_at) {
            // The account exists but was never used — any password
            // on it came from a generated link, not from the person.
            // Setting a temporary one is the rescue, not a reset of
            // something they chose.
            tempPassword = temporaryPassword()
            const { error: pwError } = await supabase.auth.admin.updateUserById(authUser.id, { password: tempPassword })
            if (pwError) throw pwError
        } else {
            // They have signed in before: their password is theirs.
            state = 'welcomed_existing_account'
        }

        // Bind the approval to the auth user now that it is known.
        await supabase
            .from('member_approvals')
            .update({ auth_user_id: authUser.id })
            .ilike('email', email)
            .is('auth_user_id', null)

        // Build #6: provenance on the member row — members.referred_by
        // has always held the referrer's CODE (the /invite era wrote
        // it); stamp it from the row's attached referrer so the chain
        // survives approval. Best-effort: a lookup failure never
        // blocks an approval.
        let referredByCode = null
        try {
            if (referrerMemberId) {
                const { data: referrer } = await supabase
                    .from('members')
                    .select('referral_code')
                    .eq('id', referrerMemberId)
                    .maybeSingle()
                referredByCode = referrer?.referral_code || null
            } else if (referrerWaitlistId) {
                const { data: referrerRow } = await supabase
                    .from('waitlist')
                    .select('referral_code')
                    .eq('id', referrerWaitlistId)
                    .maybeSingle()
                referredByCode = referrerRow?.referral_code || null
            }
        } catch { /* provenance is garnish; approval is the meal */ }

        // ── The member row, consent-stamped. ──────────────────────
        const consentAt = new Date().toISOString()
        const { error: memberError } = await supabase
            .from('members')
            .insert({
                id: authUser.id,
                email,
                first_name: firstName || 'New',
                last_name: lastName || 'Member',
                role: memberRole,
                zip_code: row.zip_code || null,
                phone: row.phone || null,
                referred_by: referredByCode,
                waitlist_entry_id: row.id,
                onboarding_complete: false,
                tos_accepted_at: consentAt,
                tos_version: TOS_VERSION,
                privacy_accepted_at: consentAt,
                privacy_version: PRIVACY_VERSION,
                liability_acknowledged_at: consentAt
            })
        if (memberError) {
            if (memberError.code === '23505') {
                // A concurrent path created the row first — that is
                // the approved end state, same as already_member.
                await markWaitlistApproved()
                console.log(`approve-waitlist-user: member row for ${email} appeared concurrently — treating as already_member.`)
                return {
                    statusCode: 200, headers,
                    body: JSON.stringify({ ok: true, state: 'already_member', emailSent: false })
                }
            }
            console.error('approve-waitlist-user: member insert FAILED:', memberError)
            throw memberError
        }

        await markWaitlistApproved()

        // ── The welcome email, through Opeari's own pipe. ─────────
        const mail = { firstName, siteUrl, tempPassword }
        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: 'breada@opeari.com',
            to: [email],
            subject: "You're approved — welcome to Opeari",
            html: welcomeEmailHtml(mail),
            text: welcomeEmailText(mail)
        })
        if (emailError) {
            // The account EXISTS and the approval is recorded — the
            // person is not stranded: the password-reset flow can
            // get them in. Say exactly that in the response so the
            // admin page can tell Breada.
            console.error(`approve-waitlist-user: account created for ${email} but the welcome email FAILED:`, emailError)
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ ok: true, state, emailSent: false, emailError: String(emailError?.message || emailError) })
            }
        }
        console.log(`approve-waitlist-user: approved ${email} (state ${state}, resend id ${emailData?.id})`)
        return {
            statusCode: 200, headers,
            body: JSON.stringify({ ok: true, state, emailSent: true, resendId: emailData?.id || null })
        }

    } catch (err) {
        console.error('approve-waitlist-user: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
