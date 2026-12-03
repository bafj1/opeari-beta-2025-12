import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

// Round 7 (2026-12-02): a content report must reach a human.
//
// PostsPage has always written the content_reports row and then
// fetched /api/notify-report — a route that never existed, so the
// fetch landed on the SPA fallback and the report sat unread (the
// orphaned Supabase edge function of the same name was never
// invoked either, and carried a placeholder dashboard link). This
// function is the route the client now calls. Like the concierge
// alert, it trusts nothing in the request body beyond the report
// id: the email is composed from the stored row, the operator
// comes from private_config, and a report older than an hour or
// already actioned does not re-alert — the endpoint answers a
// quiet 200 either way, so it is no oracle for report ids.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function memberLabel(m) {
    if (!m) return null
    const first = (m.first_name || '').trim()
    const initial = (m.last_name || '').trim().charAt(0)
    if (first && initial) return `${first} ${initial}.`
    return first || null
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const resendApiKey = process.env.RESEND_API_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('notify-report: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'config' }) }
    }

    let body
    try {
        body = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'bad_request' }) }
    }
    const reportId = typeof body.reportId === 'string' ? body.reportId : null
    if (!reportId) {
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'no_id' }) }
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        const { data: report } = await supabase
            .from('content_reports')
            .select('id, reporter_id, post_id, comment_id, reported_user_id, reason, description, status, created_at')
            .eq('id', reportId)
            .maybeSingle()
        if (!report) {
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'not_found' }) }
        }
        const ageMs = Date.now() - new Date(report.created_at).getTime()
        if (report.status !== 'pending' || ageMs > 3600 * 1000) {
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'stale' }) }
        }

        const { data: opRow } = await supabase
            .from('private_config').select('value').eq('key', 'operator_member_id').maybeSingle()
        const operatorId = (opRow?.value || '').trim()
        if (!operatorId) {
            console.error('notify-report: CONFIG ERROR — operator_member_id is not set; the report is queued but no email was sent.')
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'no_operator' }) }
        }
        const { data: operator } = await supabase
            .from('members').select('id, first_name, last_name, email').eq('id', operatorId).maybeSingle()
        let operatorEmail = operator?.email || null
        if (!operatorEmail) {
            const { data: opAuth } = await supabase.auth.admin.getUserById(operatorId)
            operatorEmail = opAuth?.user?.email || null
        }
        if (!operatorEmail) {
            console.error('notify-report: no email on file for the operator; the report is queued but no email was sent.')
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'no_email' }) }
        }

        const memberIds = [report.reporter_id, report.reported_user_id].filter(Boolean)
        const { data: memberRows } = memberIds.length
            ? await supabase.from('members').select('id, first_name, last_name').in('id', memberIds)
            : { data: [] }
        const byId = new Map((memberRows || []).map(m => [m.id, m]))
        const reporterLabel = memberLabel(byId.get(report.reporter_id)) || 'A member'
        const reportedLabel = memberLabel(byId.get(report.reported_user_id)) || null
        const itemType = report.post_id ? 'post' : report.comment_id ? 'comment' : 'content'
        const siteUrl = process.env.URL || 'https://opeari.com'

        if (!resendApiKey) {
            console.error('notify-report: RESEND_API_KEY missing — the report is queued but no email was sent.')
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'no_mailer' }) }
        }
        const resend = new Resend(resendApiKey)
        const factLines = [
            `${reporterLabel} reported a ${itemType}${reportedLabel ? ` by ${reportedLabel}` : ''}.`,
            `Reason: ${report.reason}.`,
        ]
        if (report.description) factLines.push(`Their note: ${report.description}`)
        factLines.push('The report is in your operator queue, with the reported content, ready to review.')
        const { error: mailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: 'support@opeari.com',
            to: operatorEmail,
            subject: `Opeari: new content report — ${report.reason}`,
            html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">New content report</h1>
        </div>
        <div style="padding: 32px;">
            ${factLines.map(l => `<p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 12px;">${escapeHtml(l)}</p>`).join('\n            ')}
            <div style="text-align: center; margin: 32px 0 8px;">
                <a href="${siteUrl}/admin-waitlist" style="background: #1E6B4E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">Review content reports</a>
            </div>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">The Opeari Team</p>
        </div>
    </div>
</div>`,
            text: factLines.join('\n\n') + `\n\nReview: ${siteUrl}/admin-waitlist\n`,
        })
        if (mailError) {
            console.error('notify-report: Resend FAILED (report still queued):', mailError)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: false }) }
        }
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true }) }
    } catch (err) {
        console.error('notify-report: unhandled error (report still queued):', err)
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: 'error' }) }
    }
}
