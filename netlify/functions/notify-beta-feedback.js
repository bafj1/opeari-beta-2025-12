import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

// Beta feedback operator email (2026-12-10): the nudge half of
// the beta feedback pair (migration 20261210030000). The member
// submits through submit_beta_feedback, which stores the row;
// the client then calls this function with nothing but the row's
// id so the operator hears about it now instead of whenever the
// queue is next opened. The row is the record either way —
// nothing here can lose a submission, and a failed email leaves
// the row open and unstamped for the queue.
//
// Trust discipline, the notify-report / send-concierge-need-alert
// shape with a member JWT in place of an internal secret (the
// caller is the member who just submitted):
//
//   - A Bearer JWT is required and verified against the auth
//     server; no token or an invalid one is a 401.
//   - The payload is a pointer, never the content:
//     { feedbackId }. The email is composed only from the stored
//     beta_feedback row (re-read on the service role) and the
//     member row, so nothing in the request can put words in a
//     member's mouth or aim the email anywhere else.
//   - The row must belong to the caller, still be open, and be
//     at most an hour old. Anything else — someone else's row, a
//     reviewed row, a stale row, no row at all — answers the
//     same quiet 200, so the endpoint is no oracle for feedback
//     ids.
//   - One operator email per row, ever: the send is claimed by
//     stamping operator_emailed_at where it is still null, in
//     one update, before sending. A second call (double tap,
//     retry, second tab) finds nothing to claim and no-ops. If
//     the send itself fails, only the stamp this call claimed is
//     cleared, so the row is not stranded as "emailed" when no
//     email went out.
//   - Missing mail config is a logged 200 with no claim taken:
//     the row waits in the queue unstamped rather than being
//     marked emailed by a function that could not email.
//   - The recipient is Breada's own mailbox, in code (the
//     submit-referral convention) — deliberately NOT
//     support@opeari.com: the mail sends FROM support@, and a
//     support@ auto-acknowledgement answering its own
//     notification is a loop waiting to happen. Reply-To is the
//     member when their stored email is usable, so the operator
//     can answer them directly.
//   - Errors are logged here and never returned: the client
//     learns only whether an email was sent.
//
// LOAD-BEARING SMOKE (no queue, no retry in v1): nothing re-calls
// this function after a failure (client fire-and-forget, row must
// be <=1h old) and no admin queue is built yet, so a broken env or
// Resend path means saved notes nobody hears about until someone
// queries the table. The production merge smoke MUST therefore
// include one real delivered operator email from a fixture member
// (env confirmed, email in hand) — a saved row alone proves
// nothing about this half. Not optional.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

// Where the operator notification goes — Breada's own mailbox,
// never the support@ address the mail sends from.
const OPERATOR_EMAIL = 'breada@opeari.com'

// English labels for the operator email — the stored category
// keys are the migration's check constraint, verbatim.
const CATEGORY_LABELS = {
    bug: 'Bug',
    idea: 'Idea',
    something_felt_off: 'Something felt off',
    thanks: 'Thanks'
}

const ROLE_LABELS = {
    family: 'Family',
    caregiver: 'Caregiver',
    both: 'Family and caregiver'
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

// A stored email is usable as Reply-To only if it is plainly one
// address: bounded, no whitespace or header-breaking characters.
function usableEmail(value) {
    const email = typeof value === 'string' ? value.trim() : ''
    if (!email || email.length > 320) return null
    return /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']+$/.test(email)
        ? email
        : null
}

function roleLine(feedback) {
    const roles = Array.isArray(feedback.member_roles)
        ? feedback.member_roles.filter(Boolean)
        : []
    const snapshot = roles.length > 0
        ? roles.map(r => ROLE_LABELS[r] || r).join(', ')
        : (ROLE_LABELS[feedback.member_role] || feedback.member_role || '')
    return snapshot || 'Not recorded'
}

function submittedLine(iso) {
    const dt = new Date(iso)
    if (Number.isNaN(dt.getTime())) return String(iso || 'Not recorded')
    const pacific = dt.toLocaleString('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short'
    })
    return `${pacific} (${dt.toISOString()})`
}

function operatorEmailText(fields) {
    return [
        'New beta feedback just came in through Opeari.',
        '',
        `Category: ${fields.categoryLabel}`,
        `Member: ${fields.memberName}`,
        `Role: ${fields.role}`,
        `Page: ${fields.pagePath}`,
        `Language: ${fields.locale}`,
        `Submitted: ${fields.submittedAt}`,
        '',
        'What they wrote:',
        fields.message,
        '',
        'The submission is saved in beta feedback, open until it is marked reviewed.',
        fields.memberEmail
            ? 'Replying to this email answers the member directly.'
            : 'No usable email is on file for this member, so this note has no Reply-To.'
    ].join('\n')
}

function operatorEmailHtml(fields) {
    const row = (label, value) =>
        `<p style="color: #2E4B3F; font-size: 15px; line-height: 1.6; margin: 0 0 6px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #FFFAF5; padding: 40px 20px;">
    <div style="background: #FFFFFF; border: 1px solid #8BD7C7; border-radius: 16px; overflow: hidden;">
        <div style="background: #1E6B4E; padding: 24px 32px;">
            <h1 style="color: #FFFAF5; font-size: 20px; margin: 0; font-weight: 700;">New beta feedback</h1>
        </div>
        <div style="padding: 32px;">
            ${row('Category', fields.categoryLabel)}
            ${row('Member', fields.memberName)}
            ${row('Role', fields.role)}
            ${row('Page', fields.pagePath)}
            ${row('Language', fields.locale)}
            ${row('Submitted', fields.submittedAt)}
            <p style="color: #2E4B3F; font-size: 15px; line-height: 1.6; margin: 16px 0 6px;"><strong>What they wrote:</strong></p>
            <p style="color: #2E4B3F; font-size: 15px; line-height: 1.6; margin: 0 0 16px; white-space: pre-wrap;">${escapeHtml(fields.message)}</p>
            <p style="color: #52796F; font-size: 13px; line-height: 1.6; margin: 16px 0 0;">The submission is saved in beta feedback, open until it is marked reviewed.${fields.memberEmail ? ' Replying to this email answers the member directly.' : ' No usable email is on file for this member, so this note has no Reply-To.'}</p>
        </div>
    </div>
</div>
    `
}

const quiet = () => ({
    statusCode: 200,
    headers,
    body: JSON.stringify({ ok: true, emailSent: false })
})

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // The caller, verified against the auth server below. No
    // token is a 401 before anything else is looked at.
    const authHeader = event.headers.authorization || event.headers.Authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : ''
    if (!token) {
        return { statusCode: 401, headers, body: JSON.stringify({ ok: false, error: 'Unauthorized' }) }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const resendApiKey = process.env.RESEND_API_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        // Logged, not claimed: without the database config this
        // call can neither verify the caller nor email, so it
        // must not stamp a row as emailed.
        console.error('notify-beta-feedback: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY; the feedback is saved but no email was sent.')
        return quiet()
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    let claimed = null

    // Clear only the stamp this call claimed, so a failed send
    // never strands the row as emailed — and never touches a
    // stamp some other path may have set since.
    const clearClaim = async () => {
        if (!claimed) return
        const stamp = claimed
        claimed = null
        try {
            const { error } = await supabase
                .from('beta_feedback')
                .update({ operator_emailed_at: null })
                .eq('id', stamp.id)
                .eq('operator_emailed_at', stamp.operator_emailed_at)
            if (error) {
                console.error(`notify-beta-feedback: could not clear the claim stamp for feedback ${stamp.id}:`, error)
            }
        } catch (err) {
            console.error(`notify-beta-feedback: could not clear the claim stamp for feedback ${stamp.id}:`, err)
        }
    }

    try {
        const authClient = createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY || supabaseServiceKey)
        const { data: { user: caller }, error: callerError } = await authClient.auth.getUser(token)
        if (callerError || !caller) {
            return { statusCode: 401, headers, body: JSON.stringify({ ok: false, error: 'Unauthorized' }) }
        }

        if (!resendApiKey) {
            // Logged, not claimed: a function that cannot email
            // must not stamp a row as emailed.
            console.error('notify-beta-feedback: CONFIG ERROR — RESEND_API_KEY is not set; the feedback is saved but no email was sent.')
            return quiet()
        }

        let body
        try {
            body = JSON.parse(event.body || '{}')
        } catch {
            return quiet()
        }
        const feedbackId = typeof body?.feedbackId === 'string' ? body.feedbackId : ''
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(feedbackId)) {
            return quiet()
        }

        const { data: feedback, error: readError } = await supabase
            .from('beta_feedback')
            .select('id, member_id, category, message, page_path, locale, member_role, member_roles, status, operator_emailed_at, created_at')
            .eq('id', feedbackId)
            .maybeSingle()
        if (readError) {
            console.error('notify-beta-feedback: feedback read failed (the row is still saved):', readError)
            return quiet()
        }
        // Own row, still open, at most an hour old — every other
        // answer is the same quiet 200.
        const ageMs = feedback ? Date.now() - new Date(feedback.created_at).getTime() : NaN
        if (!feedback
            || feedback.member_id !== caller.id
            || feedback.status !== 'open'
            || Number.isNaN(ageMs)
            || ageMs > 3600 * 1000) {
            return quiet()
        }

        // The atomic claim: stamp where still null (and still
        // open), and take the stored row back from the same
        // update. No row back means another call already claimed
        // the send — this one no-ops.
        const { data: claimedRow, error: claimError } = await supabase
            .from('beta_feedback')
            .update({ operator_emailed_at: new Date().toISOString() })
            .eq('id', feedback.id)
            .eq('status', 'open')
            .is('operator_emailed_at', null)
            .select('id, member_id, category, message, page_path, locale, member_role, member_roles, status, operator_emailed_at, created_at')
            .maybeSingle()
        if (claimError) {
            console.error('notify-beta-feedback: claim failed (the row is still saved):', claimError)
            return quiet()
        }
        if (!claimedRow) {
            return quiet()
        }
        claimed = claimedRow

        const { data: member } = await supabase
            .from('members')
            .select('id, first_name, last_name, email')
            .eq('id', claimed.member_id)
            .maybeSingle()
        // Header-safe name: a stored name never carries a line
        // break into the subject.
        const memberName = ([member?.first_name, member?.last_name]
            .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()) || 'A member'
        const memberEmail = usableEmail(member?.email)
        const fields = {
            categoryLabel: CATEGORY_LABELS[claimed.category] || claimed.category,
            memberName,
            memberEmail,
            role: roleLine(claimed),
            pagePath: claimed.page_path,
            locale: claimed.locale === 'es' ? 'Spanish (es)' : 'English (en)',
            submittedAt: submittedLine(claimed.created_at),
            message: claimed.message
        }

        const resend = new Resend(resendApiKey)
        const { error: mailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            ...(memberEmail ? { replyTo: memberEmail } : {}),
            to: [OPERATOR_EMAIL],
            subject: `New beta feedback: ${fields.categoryLabel} — ${memberName}`,
            html: operatorEmailHtml(fields),
            text: operatorEmailText(fields)
        })
        if (mailError) {
            console.error(`notify-beta-feedback: Resend FAILED for feedback ${claimed.id} (row still open, claim cleared):`, mailError)
            await clearClaim()
            return quiet()
        }

        console.log(`notify-beta-feedback: operator email sent for feedback ${claimed.id} (${claimed.category})`)
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true }) }
    } catch (err) {
        console.error('notify-beta-feedback: unhandled error (the feedback is still saved):', err)
        await clearClaim()
        return quiet()
    }
}
