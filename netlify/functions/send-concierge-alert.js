import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

// Reliability build (2026-12-01): the concierge alert email. The
// sits_reliability_followup trigger fires this function via pg_net
// when a booking produces an alert-worthy fact — a sitter cancel, a
// sitter no-show, or a reliability threshold crossing (with the
// auto-reopen fact riding along when it happened). Same trusted
// server-side shape as send-cancellation-email:
//
//   - Internal secret only (x-internal-secret vs
//     CONCIERGE_ALERT_SECRET). The browser never holds it and this
//     handler NEVER reads an Authorization header.
//   - The recipient is the operator from config, never from the
//     request: private_config 'operator_member_id' → that member's
//     email (auth record wins, members row is the fallback — the
//     send-summary-email resolution).
//   - The strike counts in the email are RE-DERIVED here through
//     the reliability_counts RPC on the service role — the trigger
//     payload's numbers are hints, never the email's source.
//   - Idempotent: a concierge_alert_log row is claimed before the
//     send and a claimed (sit, kind, subject) is skipped, so a
//     re-invoked hook cannot double-email. A failed send releases
//     the claim so a retry can still go out.
//   - Failures are loud HERE, in the function logs.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-internal-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function formatTime12(time) {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

// "Sun, Nov 29 • 12:30 PM – 5:00 PM", built from parts in UTC — the
// same rendering as the cancellation/urgent functions.
function describeWhen(booking) {
    let dateLabel = '';
    if (booking.sit_date) {
        const [y, mo, d] = booking.sit_date.split('-').map(Number);
        const dt = new Date(Date.UTC(y, (mo || 1) - 1, d || 1));
        dateLabel = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    const times = booking.start_time && booking.end_time
        ? `${formatTime12(booking.start_time)} – ${formatTime12(booking.end_time)}`
        : '';
    return [dateLabel, times].filter(Boolean).join(' • ');
}

// How far away the care start is, in plain words — the fact Breada
// triages on. Care times are local wall times in America/Los_Angeles;
// the zone offset for that date is resolved through Intl so PDT/PST
// are both right.
function startsInLabel(booking) {
    if (!booking.sit_date) return '';
    const [y, mo, d] = booking.sit_date.split('-').map(Number);
    const [hh, mm] = (booking.start_time || '09:00:00').split(':').map(Number);
    const asUTC = Date.UTC(y, (mo || 1) - 1, d || 1, hh || 0, mm || 0);
    const zoned = new Date(new Date(asUTC).toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
    const offsetMs = asUTC - zoned.getTime();
    const start = new Date(asUTC + offsetMs);
    const diffMs = start.getTime() - Date.now();
    if (diffMs <= 0) return 'the start time has passed';
    const hours = diffMs / 3600000;
    if (hours < 1) return `starts in ${Math.max(1, Math.round(diffMs / 60000))} minutes`;
    if (hours < 48) return `starts in ${Math.round(hours)} hours`;
    return `starts in ${Math.round(hours / 24)} days`;
}

// memberLabel's rule: first name + last initial ("Khamarie S.").
function memberLabel(m) {
    if (!m) return null;
    const first = (m.first_name || '').trim();
    const initial = (m.last_name || '').trim().charAt(0);
    if (first && initial) return `${first} ${initial}.`;
    return first || null;
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const KIND_TITLES = {
    sitter_cancel: 'Sitter cancelled upcoming care',
    sitter_no_show: 'Sitter no-show noted',
    threshold_crossing: 'Reliability review needed',
    // Round 6: a sitter tapped "I need support from Opeari" on a
    // private report (submit_sitter_report fires this hook). The
    // report itself — reason, note — is re-read here from
    // sitter_reports on the service role; the payload's reportId
    // is a pointer, never the content.
    sitter_support_request: 'A sitter asked for support',
    // Round 7: the family seat's mirror — a family tapped "I need
    // support from Opeari" on a private family report
    // (submit_family_report fires this hook). The report is
    // re-read from family_reports; the sitter never learns of it.
    family_support_request: 'A family asked for support',
};

const REPORT_REASON_LABELS = {
    went_fine: 'Went fine',
    felt_off: 'Something felt off',
    felt_unsafe: 'I felt unsafe',
    house_or_payment: 'A problem with the house or payment',
    other: 'Other',
};

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' };
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' };
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const internalSecret = process.env.CONCIERGE_ALERT_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-concierge-alert: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-concierge-alert: CONFIG ERROR — CONCIERGE_ALERT_SECRET is not set; no concierge alert can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-concierge-alert: CONFIG ERROR — internal secret check failed. The reliability trigger and this function hold different secrets; concierge alerts are NOT being sent.');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
    }

    let payload;
    try {
        payload = JSON.parse(event.body || '{}');
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    const { sitId, kind, subjectMemberId } = payload || {};
    const reportId = typeof payload?.reportId === 'string' ? payload.reportId : null;
    const reopened = payload?.reopened === true;
    const crossed = payload?.crossed === true;
    if (!sitId || typeof sitId !== 'string' || !KIND_TITLES[kind] || !subjectMemberId) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid sitId / kind / subjectMemberId' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);
        const siteUrl = process.env.URL || 'https://opeari.com';

        // The operator comes from config, never from the request.
        const { data: opRow } = await supabase
            .from('private_config')
            .select('value')
            .eq('key', 'operator_member_id')
            .maybeSingle();
        const operatorId = (opRow?.value || '').trim();
        if (!operatorId) {
            console.error('send-concierge-alert: CONFIG ERROR — private_config operator_member_id is not set; nowhere to send the alert.');
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: operator not set' }) };
        }
        const { data: operator } = await supabase
            .from('members')
            .select('email, first_name')
            .eq('id', operatorId)
            .maybeSingle();
        if (!operator) {
            console.error(`send-concierge-alert: operator member ${operatorId} not found.`);
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Operator member not found' }) };
        }
        const { data: { user: opAuth } } = await supabase.auth.admin.getUserById(operatorId);
        const operatorEmail = opAuth?.email || operator.email;
        if (!operatorEmail) {
            console.error(`send-concierge-alert: no email on file for operator ${operatorId}.`);
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Operator has no email' }) };
        }

        const { data: booking, error: bookingError } = await supabase
            .from('sits')
            .select('id, family_member_id, co_parent_member_id, caregiver_member_id, cancelled_by, status, children_names, sit_date, start_time, end_time, need_reopened_at, care_need_id')
            .eq('id', sitId)
            .maybeSingle();
        if (bookingError || !booking) {
            console.error(`send-concierge-alert: booking ${sitId} not found`, bookingError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        }

        const memberIds = [...new Set([booking.family_member_id, booking.caregiver_member_id, subjectMemberId].filter(Boolean))];
        const { data: memberRows } = await supabase
            .from('members')
            .select('id, first_name, last_name')
            .in('id', memberIds);
        const byId = new Map((memberRows || []).map(m => [m.id, m]));
        const subjectName = memberLabel(byId.get(subjectMemberId)) || 'A member';
        const familyName = memberLabel(byId.get(booking.family_member_id)) || 'A family';
        const sitterName = memberLabel(byId.get(booking.caregiver_member_id)) || 'The sitter';

        // The counts are re-derived here — the ledger, not the
        // payload, is the email's source of truth. A support
        // request is not a reliability event — it skips the ledger
        // entirely and reads the report instead.
        let counts = null;
        let report = null;
        if (kind === 'sitter_support_request' || kind === 'family_support_request') {
            let query = supabase
                .from(kind === 'family_support_request' ? 'family_reports' : 'sitter_reports')
                .select('id, reason, note, needs_support, created_at')
                .eq('sit_id', sitId)
                .eq('reporter_member_id', subjectMemberId);
            query = reportId ? query.eq('id', reportId) : query.order('created_at', { ascending: false }).limit(1);
            const { data: reportRows, error: reportError } = await query;
            if (reportError) {
                console.error(`send-concierge-alert: sitter report read failed for booking ${sitId}:`, reportError);
            } else {
                report = (reportRows || [])[0] || null;
            }
        } else {
            const { data: countsData, error: countsError } = await supabase
                .rpc('reliability_counts', { p_member_id: subjectMemberId });
            if (countsError) {
                console.error(`send-concierge-alert: reliability_counts failed for ${subjectMemberId}:`, countsError);
            } else {
                counts = countsData;
            }
        }
        const isSitterSubject = kind !== 'threshold_crossing' || subjectMemberId === booking.caregiver_member_id;
        const side = counts ? (isSitterSubject ? counts.sitter : counts.family) : null;

        // Claim the alert before sending — a re-invoked hook skips.
        const { error: claimError } = await supabase
            .from('concierge_alert_log')
            .insert({ sit_id: sitId, kind, subject_member_id: subjectMemberId });
        if (claimError) {
            console.log(`send-concierge-alert: alert (${sitId}, ${kind}, ${subjectMemberId}) already claimed — skipped. (${claimError.message})`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }

        const when = describeWhen(booking);
        const startsIn = startsInLabel(booking);
        const title = KIND_TITLES[kind];

        const factLines = [];
        if (kind === 'sitter_cancel') {
            factLines.push(`${sitterName} cancelled the care for ${familyName} — ${when}${booking.children_names ? `, care for ${booking.children_names}` : ''}.`);
        } else if (kind === 'sitter_no_show') {
            factLines.push(`${sitterName} was reported as a no-show for ${familyName}'s care — ${when}${booking.children_names ? `, care for ${booking.children_names}` : ''}.`);
        } else if (kind === 'sitter_support_request') {
            factLines.push(`${sitterName} asked Opeari for support on a private report about ${familyName}'s care — ${when}${booking.children_names ? `, care for ${booking.children_names}` : ''}.`);
            if (report) {
                factLines.push(`She said: ${REPORT_REASON_LABELS[report.reason] || report.reason}.`);
                if (report.note) factLines.push(`Her note: ${report.note}`);
            }
            factLines.push('The family does not know about this report — it stays between her and the Opeari team.');
        } else if (kind === 'family_support_request') {
            factLines.push(`${familyName} asked Opeari for support on a private report about the care with ${sitterName} — ${when}${booking.children_names ? `, care for ${booking.children_names}` : ''}.`);
            if (report) {
                factLines.push(`They said: ${REPORT_REASON_LABELS[report.reason] || report.reason}.`);
                if (report.note) factLines.push(`Their note: ${report.note}`);
            }
            factLines.push('The sitter does not know about this report — it stays between the family and the Opeari team.');
        } else {
            factLines.push(`${subjectName} reached the reliability threshold on the booking for ${when}${booking.children_names ? ` — care for ${booking.children_names}` : ''} (family: ${familyName}, sitter: ${sitterName}).`);
        }
        if (startsIn) factLines.push(`Care ${startsIn}.`);
        if (side) {
            const cancelCount = isSitterSubject ? (side.cancels ?? 0) : (side.late_cancels ?? 0);
            const cancelWord = isSitterSubject
                ? (cancelCount === 1 ? 'cancellation' : 'cancellations')
                : (cancelCount === 1 ? 'late cancellation' : 'late cancellations');
            const noShowCount = side.no_shows ?? 0;
            const noShowWord = noShowCount === 1 ? 'no-show' : 'no-shows';
            factLines.push(`That makes ${side.total} of ${side.threshold} in the last 90 days (${cancelCount} ${cancelWord}, ${noShowCount} ${noShowWord}).`);
        }
        if (reopened || booking.need_reopened_at) {
            // Batch 2: a reopen asks the family's backups first;
            // the line says so when this one did (guarded read —
            // the column arrives with the batch 2 migration).
            let backupsAsked = false;
            if (booking.care_need_id) {
                try {
                    const { data: needRow } = await supabase
                        .from('care_needs')
                        .select('backups_asked_at')
                        .eq('id', booking.care_need_id)
                        .maybeSingle();
                    backupsAsked = !!needRow?.backups_asked_at;
                } catch { /* pre-batch-2 database — the plain line stands */ }
            }
            factLines.push(backupsAsked
                ? 'The need reopened automatically — the family\'s backups (past sitters and connected caregivers) were asked first, ahead of the wider opening.'
                : 'The need reopened automatically — it is live again for the family\'s caregivers and community.');
        }
        if (crossed) {
            factLines.push('The threshold was reached — the account is flagged for your review in the admin queue.');
        }

        const subject = `Opeari concierge: ${title} — ${familyName}, ${when.split(' • ')[0] || ''}`.trim();
        const factsHtml = factLines.map(l => `<p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 12px;">${escapeHtml(l)}</p>`).join('\n            ');

        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: 'breada@opeari.com',
            to: operatorEmail,
            subject,
            html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${escapeHtml(title)}</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #1E6B4E; font-size: 18px; font-weight: 600; margin: 0 0 16px;">Hey ${escapeHtml(operator.first_name || 'there')},</p>
            ${factsHtml}
            <div style="text-align: center; margin: 32px 0 8px;">
                <a href="${siteUrl}/sits/${booking.id}" style="background: #1E6B4E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">Open the care page</a>
            </div>
            <div style="text-align: center; margin: 8px 0;">
                <a href="${siteUrl}/admin-waitlist" style="color: #1E6B4E; font-weight: 600; font-size: 14px;">${kind === 'sitter_support_request' ? 'Review sitter reports' : kind === 'family_support_request' ? 'Review family reports' : 'Review the reliability queue'}</a>
            </div>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">The Opeari Team</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">Concierge alerts go to you only — members never see each other's reliability record.</p>
        </div>
    </div>
</div>
            `
        });

        if (emailError) {
            console.error(`send-concierge-alert: Resend FAILED for booking ${booking.id} (${kind}):`, emailError);
            // Release the claim so a retry can still send.
            await supabase
                .from('concierge_alert_log')
                .delete()
                .eq('sit_id', sitId)
                .eq('kind', kind)
                .eq('subject_member_id', subjectMemberId);
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'Alert email send failed' }) };
        }

        console.log(`send-concierge-alert: alert sent to ${operatorEmail} for booking ${booking.id} (${kind}, resend id ${emailData?.id})`);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, resendId: emailData?.id || null }) };

    } catch (err) {
        console.error('send-concierge-alert: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
