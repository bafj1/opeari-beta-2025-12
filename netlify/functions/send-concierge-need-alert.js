import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

// Concierge need alert (2026-12-06): the operator email for a
// concierge-kind care need — the fix for the blind queue (audit
// 2026-12-06, F-1 / O-01). Before this build, a family submitting
// a doula / overnight / pet-care need fired NO notification of any
// kind; the need sat in the pull-only admin queue until someone
// happened to open it, and the queue did not even show the
// family's note. The member-facing copy is unchanged — this build
// gives the existing promise a mechanism.
//
// Same trusted server-side shape as send-concierge-alert:
//
//   - Fired by the care_needs triggers (migration
//     20261206010000) via pg_net, on INSERT of a concierge-kind
//     need and on an edit that converts a need INTO a concierge
//     kind. Because the trigger is on the table, BOTH write paths
//     (the /plan page's own insert and the Care Needs modal's
//     create/update through useCareNeeds) are covered by
//     construction — there is no client call site to forget.
//   - Internal secret only (x-internal-secret vs
//     CONCIERGE_ALERT_SECRET — the same secret the reliability
//     alerts use). The browser never holds it and this handler
//     NEVER reads an Authorization header.
//   - The payload is a pointer, never the content: { needId }.
//     Everything the email says is re-read here from the stored
//     row on the service role, and the send is re-gated on the
//     row still being a concierge kind when read.
//   - The recipient is the operator inbox from config in code
//     (the PR #70 referral operator email's convention), never
//     from the request. Reply-To is the family, so the operator
//     can answer them directly.
//   - Failure discipline: this function runs AFTER the need is
//     already saved (pg_net is asynchronous and the trigger is
//     exception-guarded), so nothing here can block or strand a
//     family's submission. A failed send is loud in these logs;
//     the need itself waits in the admin queue either way — the
//     queue is the backstop, this email is the nudge.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-internal-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

// Where the operator notification goes — Breada's own mailbox
// (the submit-referral convention).
const OPERATOR_EMAIL = 'breada@opeari.com'

// The concierge set — the same four kinds the admin queue lists
// (src/lib/serviceKinds.ts CONCIERGE_SERVICE_KINDS).
const CONCIERGE_KINDS = ['birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care']

// English labels for the operator email — the same words the
// referral operator email uses (submit-referral SERVICE_LABELS).
const KIND_LABELS = {
    birth_doula: 'Birth doula',
    postpartum_doula: 'Postpartum doula',
    night_nurse: 'Night nurse / overnight newborn care',
    pet_care: 'Pet care'
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function formatTime12(time) {
    if (!time) return ''
    const [hStr, mStr] = String(time).split(':')
    const h = parseInt(hStr, 10)
    const m = parseInt(mStr || '0', 10)
    const ampm = h >= 12 ? 'PM' : 'AM'
    const hour = h % 12 || 12
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`
}

function formatDateShort(iso) {
    if (!iso) return ''
    const [y, mo, d] = String(iso).split('-').map(Number)
    const dt = new Date(y, (mo || 1) - 1, d || 1)
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function formatDateBare(iso) {
    if (!iso) return ''
    const [y, mo, d] = String(iso).split('-').map(Number)
    const dt = new Date(y, (mo || 1) - 1, d || 1)
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function ordinalSuffix(n) {
    const s = ['th', 'st', 'nd', 'rd']
    const v = n % 100
    return s[(v - 20) % 10] || s[v] || s[0]
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function dayIndex(name) {
    const n = String(name || '').trim().toLowerCase()
    return DAY_NAMES.findIndex(d => d.toLowerCase() === n || d.toLowerCase().slice(0, 3) === n.slice(0, 3))
}

// The need's schedule in the platform's own words — a port of
// describeNeedSchedule (src/lib/sitHelpers.ts), EN only: the
// operator reads English, and the queue renders the same string
// from the same logic.
function describeSchedule(need) {
    const times = need.start_time && need.end_time
        ? `${formatTime12(need.start_time)} – ${formatTime12(need.end_time)}`
        : need.start_time
            ? formatTime12(need.start_time)
            : ''
    const type = (need.duration_type || 'one-time').toLowerCase()

    if (type === 'regular' || type === 'ongoing') {
        const days = (need.days_needed || [])
            .map(d => {
                const idx = dayIndex(d)
                return idx < 0 ? null : `${DAY_NAMES[idx]}s`
            })
            .filter(Boolean)
        const cadence = (need.cadence || '').toLowerCase()
        let dayPart
        if (cadence === 'monthly' && need.start_date) {
            const dom = Number(String(need.start_date).split('-')[2]) || 1
            dayPart = `Monthly · on the ${dom}${ordinalSuffix(dom)}`
        } else if (cadence === 'biweekly') {
            dayPart = days.length > 0 ? `Every 2 weeks · ${days.join(', ')}` : 'Every 2 weeks'
        } else {
            dayPart = days.length > 0 ? `Weekly · ${days.join(', ')}` : 'Weekly'
        }
        const tail = need.recur_count
            ? `${need.recur_count} times`
            : need.end_date
                ? `until ${formatDateBare(need.end_date)}`
                : ''
        return [dayPart, tail, times].filter(Boolean).join(' • ')
    }
    if ((type === 'temporary' || type === 'short-term') && need.start_date && need.end_date && need.end_date !== need.start_date) {
        const range = `${formatDateBare(need.start_date)} – ${formatDateBare(need.end_date)}`
        return [range, times].filter(Boolean).join(' • ')
    }
    const date = formatDateShort(need.start_date ?? null)
    return [date, times].filter(Boolean).join(' • ')
}

function operatorEmailText({ kindLabel, familyName, familyEmail, schedule, notes, submittedAt, siteUrl }) {
    const lines = [
        'A new concierge request just came in through Opeari.',
        '',
        `Kind of care: ${kindLabel}`,
        `Family: ${familyName}`,
        `Email: ${familyEmail || 'Not provided'}`,
        `Schedule: ${schedule || 'Not provided'}`,
        `Submitted: ${submittedAt}`,
        '',
        'What they wrote:',
        notes || 'Not provided',
        '',
        `Open the concierge queue: ${siteUrl}/admin-dashboard`,
        '',
        'This request is saved as a concierge need — it is not posted to caregivers. It waits in the queue until it is matched by hand.',
    ]
    return lines.join('\n')
}

function operatorEmailHtml(fields) {
    const row = (label, value) =>
        `<p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 6px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 24px 32px;">
            <h1 style="color: white; font-size: 20px; margin: 0; font-weight: 700;">New concierge request</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 16px;">A new concierge request just came in through Opeari.</p>
            ${row('Kind of care', fields.kindLabel)}
            ${row('Family', fields.familyName)}
            ${row('Email', fields.familyEmail || 'Not provided')}
            ${row('Schedule', fields.schedule || 'Not provided')}
            ${row('Submitted', fields.submittedAt)}
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 16px 0 6px;"><strong>What they wrote:</strong></p>
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 16px; white-space: pre-wrap;">${escapeHtml(fields.notes || 'Not provided')}</p>
            <div style="text-align: center; margin: 24px 0 8px;">
                <a href="${fields.siteUrl}/admin-dashboard" style="display: inline-block; background: #1E6B4E; color: white; font-weight: 700; font-size: 15px; padding: 12px 24px; border-radius: 12px; text-decoration: none;">Open the concierge queue</a>
            </div>
            <p style="color: #666; font-size: 13px; line-height: 1.6; margin: 16px 0 0;">This request is saved as a concierge need — it is not posted to caregivers. It waits in the queue until it is matched by hand.</p>
        </div>
    </div>
</div>
    `
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) }
    }

    const resendApiKey = process.env.RESEND_API_KEY
    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const internalSecret = process.env.CONCIERGE_ALERT_SECRET
    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-concierge-need-alert: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Configuration error' }) }
    }
    if (!internalSecret) {
        console.error('send-concierge-need-alert: CONFIG ERROR — CONCIERGE_ALERT_SECRET is not set; no concierge need alert can be verified or sent.')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Configuration error: internal secret not set' }) }
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || ''
    if (presented !== internalSecret) {
        console.error('send-concierge-need-alert: internal secret check failed — alert NOT sent.')
        return { statusCode: 401, headers, body: JSON.stringify({ ok: false, error: 'Unauthorized' }) }
    }

    let body
    try {
        body = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Invalid JSON body' }) }
    }
    const needId = typeof body?.needId === 'string' ? body.needId : ''
    if (!needId) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Missing or invalid needId' }) }
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const siteUrl = process.env.URL || 'https://opeari.com'

        // The stored row is the email's only source — the payload
        // carried nothing but the pointer.
        const { data: need, error: needError } = await supabase
            .from('care_needs')
            .select('id, member_id, service_type, title, name, duration_type, cadence, recur_count, days_needed, start_date, end_date, start_time, end_time, notes_for_caregiver, created_at')
            .eq('id', needId)
            .maybeSingle()
        if (needError || !need) {
            console.error(`send-concierge-need-alert: need ${needId} not found`, needError)
            return { statusCode: 404, headers, body: JSON.stringify({ ok: false, error: 'Need not found' }) }
        }

        // Re-gate on the row as stored: a childcare need never
        // alerts (its lane is unchanged), and a need converted out
        // of the concierge kinds before this call landed stays
        // silent too.
        if (!CONCIERGE_KINDS.includes(need.service_type)) {
            console.log(`send-concierge-need-alert: need ${needId} is ${need.service_type || 'childcare'} — not a concierge kind, skipped.`)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_concierge' }) }
        }

        const { data: family } = await supabase
            .from('members')
            .select('id, first_name, last_name, email')
            .eq('id', need.member_id)
            .maybeSingle()
        const familyName = family
            ? [family.first_name, family.last_name].filter(Boolean).join(' ') || 'A family'
            : 'A family'
        // The family's reachable email: the auth record wins, the
        // members row is the fallback (the send-summary-email
        // resolution).
        let familyEmail = family?.email || ''
        if (need.member_id) {
            try {
                const { data: { user: familyAuth } } = await supabase.auth.admin.getUserById(need.member_id)
                if (familyAuth?.email) familyEmail = familyAuth.email
            } catch { /* the members-row email stands */ }
        }

        const kindLabel = KIND_LABELS[need.service_type] || need.service_type
        const fields = {
            kindLabel,
            familyName,
            familyEmail,
            schedule: describeSchedule(need),
            notes: need.notes_for_caregiver || '',
            submittedAt: need.created_at || new Date().toISOString(),
            siteUrl,
        }

        const resend = new Resend(resendApiKey)
        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: familyEmail || 'support@opeari.com',
            to: [OPERATOR_EMAIL],
            subject: `New concierge request: ${kindLabel} — ${familyName}`,
            html: operatorEmailHtml(fields),
            text: operatorEmailText(fields),
        })
        if (emailError) {
            console.error(`send-concierge-need-alert: Resend FAILED for need ${needId}:`, emailError)
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'Alert email send failed' }) }
        }

        console.log(`send-concierge-need-alert: alert sent to ${OPERATOR_EMAIL} for need ${needId} (${need.service_type}, resend id ${emailData?.id})`)
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, resendId: emailData?.id || null }) }
    } catch (err) {
        console.error('send-concierge-need-alert: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: err.message }) }
    }
}
