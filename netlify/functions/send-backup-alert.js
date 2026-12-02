import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

// Batch 2 (2026-12-02): the backup email. When a sitter cancel or
// no-show reopens a need, the reliability followup asks the family's
// backups FIRST — and a request that only exists inside the app is
// a request a backup may never see, so each backup is emailed too.
// Same trusted server-side shape as send-cancellation-email:
//
//   - The followup trigger calls this function via pg_net with an
//     internal secret (x-internal-secret vs BACKUP_ALERT_SECRET).
//     The browser never holds the secret and this handler NEVER
//     reads an Authorization header.
//   - Everything in the email is re-read here on the service role —
//     the payload is three pointers (needId, sitId, recipientId),
//     never content.
//   - The recipient must actually be one of the need's backups
//     (care_need_backup_ids, re-derived here): a payload naming
//     anyone else sends nothing.
//   - Staged basics only, the care-request email's set: the family's
//     first name, the session's when, the children's count and ages
//     (names never travel before acceptance), and the neighborhood
//     when the family shows it. The details live behind the job
//     page's sign-in, which is where the button leads.
//   - Idempotent: a concierge_alert_log row (cancelled booking,
//     'need_reopened_backup', recipient) is claimed before the send
//     and a claimed triple is skipped; a failed send releases the
//     claim so a retry can still go out.
//   - Rendered in the RECIPIENT's language, like the cancellation
//     email (Build #9's rule).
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
// same rendering as the cancellation/urgent functions, in the
// recipient's language.
function describeWhen(booking, lang = 'en') {
    let dateLabel = '';
    if (booking.sit_date) {
        const [y, mo, d] = booking.sit_date.split('-').map(Number);
        const dt = new Date(Date.UTC(y, (mo || 1) - 1, d || 1));
        dateLabel = dt.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    const times = booking.start_time && booking.end_time
        ? `${formatTime12(booking.start_time)} – ${formatTime12(booking.end_time)}`
        : '';
    return [dateLabel, times].filter(Boolean).join(' • ');
}

// children_ages_only, mirrored from the SQL: "Kit, 2" reads as
// "1 child, age 2" — count and ages, never a name.
function childrenAgesOnly(display, lang = 'en') {
    if (!display || !String(display).trim()) return null;
    const parts = String(display).split(',').map(s => s.trim()).filter(Boolean);
    const ages = [];
    let n = 0;
    for (const part of parts) {
        if (/^\d+\s*(mo|mos|yr|yrs|year|years)?\.?$/.test(part)) {
            ages.push(part.replace(/\s*(yr|yrs|year|years)\.?$/, ''));
        } else if (!/^\(.*\)$/.test(part)) {
            n += 1;
        }
    }
    if (n === 0) return null;
    const es = lang === 'es';
    if (ages.length === 0) return es ? `${n} ${n === 1 ? 'niño' : 'niños'}` : `${n} ${n === 1 ? 'child' : 'children'}`;
    if (ages.length === 1) {
        return es
            ? `${n} ${n === 1 ? 'niño' : 'niños'}, de ${ages[0]} años`
            : `${n} ${n === 1 ? 'child' : 'children'}, age ${ages[0]}`;
    }
    return es
        ? `${n} niños, de ${ages.join(' y ')} años`
        : `${n} children, ages ${ages.join(' and ')}`;
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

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
    const internalSecret = process.env.BACKUP_ALERT_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-backup-alert: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-backup-alert: CONFIG ERROR — BACKUP_ALERT_SECRET is not set; no backup email can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-backup-alert: CONFIG ERROR — internal secret check failed. The reliability trigger and this function hold different secrets; backup emails are NOT being sent.');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
    }

    let payload;
    try {
        payload = JSON.parse(event.body || '{}');
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    const { needId, sitId, recipientId } = payload || {};
    if (!needId || !sitId || !recipientId
        || typeof needId !== 'string' || typeof sitId !== 'string' || typeof recipientId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing or invalid needId / sitId / recipientId' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);
        const siteUrl = process.env.URL || 'https://opeari.com';

        const { data: need, error: needError } = await supabase
            .from('care_needs')
            .select('id, member_id, status, children_display, backups_asked_at')
            .eq('id', needId)
            .maybeSingle();
        if (needError || !need) {
            console.error(`send-backup-alert: need ${needId} not found`, needError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Care need not found' }) };
        }
        if (need.status !== 'open' || !need.backups_asked_at) {
            console.log(`send-backup-alert: need ${needId} is not an open backups-first reopen — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_reopened' }) };
        }

        const { data: booking, error: bookingError } = await supabase
            .from('sits')
            .select('id, family_member_id, caregiver_member_id, co_parent_member_id, status, cancelled_by, no_show_reported_at, sit_date, start_time, end_time')
            .eq('id', sitId)
            .maybeSingle();
        if (bookingError || !booking) {
            console.error(`send-backup-alert: booking ${sitId} not found`, bookingError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        }

        // The recipient must be one of this family's backups RIGHT
        // NOW — re-derived from the record, never trusted from the
        // payload (the same exclusions the trigger applied: the
        // cancelling sitter and the co-parent are not backups).
        const { data: backupIds, error: backupError } = await supabase
            .rpc('care_need_backup_ids', {
                p_family_id: need.member_id,
                p_exclude_id: booking.caregiver_member_id,
                p_exclude_id_2: booking.co_parent_member_id,
            });
        if (backupError) {
            console.error(`send-backup-alert: backup derivation failed for need ${needId}:`, backupError);
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Backup check failed' }) };
        }
        const backupSet = new Set((backupIds || []).map(r => (typeof r === 'string' ? r : r.care_need_backup_ids)));
        if (!backupSet.has(recipientId)) {
            console.log(`send-backup-alert: recipient ${recipientId} is not a backup for need ${needId} — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_a_backup' }) };
        }

        // Claim before sending — a re-invoked hook skips.
        const { error: claimError } = await supabase
            .from('concierge_alert_log')
            .insert({ sit_id: sitId, kind: 'need_reopened_backup', subject_member_id: recipientId });
        if (claimError) {
            console.log(`send-backup-alert: alert (${sitId}, need_reopened_backup, ${recipientId}) already claimed — skipped. (${claimError.message})`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }

        const releaseClaim = async () => {
            await supabase
                .from('concierge_alert_log')
                .delete()
                .eq('sit_id', sitId)
                .eq('kind', 'need_reopened_backup')
                .eq('subject_member_id', recipientId);
        };

        const { data: recipient, error: recipientError } = await supabase
            .from('members')
            .select('email, first_name, preferred_language')
            .eq('id', recipientId)
            .maybeSingle();
        if (recipientError || !recipient) {
            console.error(`send-backup-alert: recipient ${recipientId} not found`, recipientError);
            await releaseClaim();
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Recipient not found' }) };
        }
        const { data: { user: authUser } } = await supabase.auth.admin.getUserById(recipientId);
        const recipientEmail = authUser?.email || recipient.email;
        if (!recipientEmail) {
            console.error(`send-backup-alert: no email on file for recipient ${recipientId}`);
            await releaseClaim();
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'no_email' }) };
        }

        const { data: family } = await supabase
            .from('members')
            .select('first_name, neighborhood, privacy_show_location')
            .eq('id', need.member_id)
            .maybeSingle();
        const familyFirst = (family?.first_name || '').trim() || 'A';
        const hood = family?.privacy_show_location ? (family?.neighborhood || '').trim() : '';

        const es = recipient.preferred_language === 'es';
        const when = describeWhen(booking, es ? 'es' : 'en');
        const kids = childrenAgesOnly(need.children_display, es ? 'es' : 'en');
        const noShow = !!booking.no_show_reported_at && booking.status !== 'cancelled';

        const subject = es
            ? `La familia ${familyFirst} necesita cuidado otra vez`
            : `The ${familyFirst} family needs care again`;
        const heading = es ? 'Una familia que conoces necesita cuidado otra vez' : 'A family you know needs care again';
        const greeting = es
            ? (recipient.first_name ? `Hola, ${escapeHtml(recipient.first_name)}:` : 'Hola:')
            : `Hey ${escapeHtml(recipient.first_name || 'there')},`;
        const happened = es
            ? (noShow
                ? `Su cuidadora no se presentó al cuidado del ${when}.`
                : `Su cuidadora tuvo que cancelar el cuidado del ${when}.`)
            : (noShow
                ? `Their sitter did not arrive for the care on ${when}.`
                : `Their sitter had to cancel the care on ${when}.`);
        const firstLine = es
            ? 'Eres una de sus personas de respaldo, así que lo estás viendo primero — antes de que se abra a otras cuidadoras.'
            : "You're one of their backups, so you're seeing this first — before it opens to other caregivers.";
        const detailLine = [kids, hood].filter(Boolean).join(' · ');
        const buttonLabel = es ? 'Ver el cuidado' : 'See the care';

        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: 'breada@opeari.com',
            to: recipientEmail,
            subject,
            html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${escapeHtml(heading)}</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #1E6B4E; font-size: 18px; font-weight: 600; margin: 0 0 16px;">${greeting}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(happened)}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(firstLine)}</p>
            ${detailLine ? `<p style="color: #333; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(detailLine)}</p>` : ''}
            <div style="text-align: center; margin: 32px 0;">
                <a href="${siteUrl}/jobs/${need.id}" style="background: #1E6B4E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">${escapeHtml(buttonLabel)}</a>
            </div>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">${es ? 'El equipo de Opeari' : 'The Opeari Team'}</p>
        </div>
    </div>
</div>
            `
        });

        if (emailError) {
            console.error(`send-backup-alert: Resend FAILED for recipient ${recipientId} (need ${needId}):`, emailError);
            await releaseClaim();
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'Backup email send failed' }) };
        }

        console.log(`send-backup-alert: backup email sent to ${recipientEmail} for need ${needId} (resend id ${emailData?.id})`);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, resendId: emailData?.id || null }) };

    } catch (err) {
        console.error('send-backup-alert: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
