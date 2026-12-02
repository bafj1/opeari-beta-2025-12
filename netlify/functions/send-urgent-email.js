import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

// Wave 2 (2026-12-01): the urgent care update's email, sent from a
// trusted server-side path — the send-summary-email (build #41)
// pattern, because the failure it fixes is the same shape: an urgent
// mid-care message used to be an in-app row and nothing more, so a
// parent whose phone was face-down learned about an injury or a
// problem at the house whenever she next opened the app.
//
//   - A database trigger on the sit_updates INSERT (kind = 'urgent')
//     calls this function via pg_net with an internal secret
//     (x-internal-secret vs URGENT_EMAIL_SECRET). The browser never
//     holds the secret and this handler NEVER reads an Authorization
//     header — the sitter's session age cannot make this send fail.
//   - It loads the update and its booking on the service role and
//     emails BOTH parents (the family member and the co-parent) —
//     never the sitter; she wrote it.
//   - The email includes the SITTER's phone number — the
//     booked-counterpart exception (Breada, 2026-12-01, in the
//     Wave 1+2 port): numbers stay hidden pre-booking, but a
//     confirmed booking's urgent and cancellation emails carry the
//     sender's number, because those are the moments the other side
//     may need to actually call. (Round 4's co-parent lens asked
//     for exactly this: the urgent email had one button and no
//     number.)
//   - Idempotent: sit_updates.urgent_email_sent_at is stamped after
//     a successful send, and a stamped update is skipped.
//   - Failures are loud HERE, in the function logs.
//
// SMS: deliberately not sent. No SMS provider exists yet (a founder
// decision). When one is chosen, the text send slots in below beside
// the email loop — recipients, subject and body are already resolved
// there — and the trigger above needs no change.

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

// Same rendering as the summary function's describeWhen:
// "Sun, Nov 29 • 12:30 PM – 5:00 PM", built from parts in UTC.
// Build #9: the date renders in the RECIPIENT's language.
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
    const internalSecret = process.env.URGENT_EMAIL_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-urgent-email: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-urgent-email: CONFIG ERROR — URGENT_EMAIL_SECRET is not set; no urgent email can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-urgent-email: CONFIG ERROR — internal secret check failed. The urgent trigger and this function hold different secrets; urgent emails are NOT being sent.');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
    }

    let updateId;
    try {
        updateId = JSON.parse(event.body || '{}').updateId;
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    if (!updateId || typeof updateId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing updateId' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);
        const siteUrl = process.env.URL || 'https://opeari.com';

        const { data: update, error: updateError } = await supabase
            .from('sit_updates')
            .select('id, sit_id, author_member_id, kind, body, urgent_email_sent_at')
            .eq('id', updateId)
            .maybeSingle();

        if (updateError || !update) {
            console.error(`send-urgent-email: update ${updateId} not found`, updateError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Update not found' }) };
        }
        if (update.kind !== 'urgent') {
            console.log(`send-urgent-email: update ${updateId} is kind '${update.kind}', not urgent — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_urgent' }) };
        }
        if (update.urgent_email_sent_at) {
            console.log(`send-urgent-email: update ${updateId} already stamped ${update.urgent_email_sent_at} — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }

        const { data: booking, error: bookingError } = await supabase
            .from('sits')
            .select('id, status, family_member_id, co_parent_member_id, caregiver_member_id, children_names, sit_date, start_time, end_time')
            .eq('id', update.sit_id)
            .maybeSingle();

        if (bookingError || !booking) {
            console.error(`send-urgent-email: booking ${update.sit_id} for update ${updateId} not found`, bookingError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        }
        // Delta audit blocker 5: an urgent email is for a booking
        // that is live NOW. The Wave 1 insert policy stops new
        // urgent updates on finished bookings; this is the second
        // lock for anything that slipped through (or was posted a
        // moment before the booking closed).
        if (booking.status !== 'confirmed' && booking.status !== 'in_progress') {
            console.log(`send-urgent-email: booking ${booking.id} is '${booking.status}', not live — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'booking_not_live' }) };
        }

        const { data: caregiver } = await supabase
            .from('members')
            .select('first_name, last_name, phone')
            .eq('id', booking.caregiver_member_id)
            .maybeSingle();
        const sitterName = memberLabel(caregiver) || 'Your sitter';
        const sitterPhone = (caregiver?.phone || '').trim();
        const sitterTelHref = sitterPhone ? `tel:${sitterPhone.replace(/[^0-9+]/g, '')}` : null;

        const updateText = (update.body || '').trim();
        const appUrl = `${siteUrl}/sits/${booking.id}`;

        const recipientIds = [...new Set([booking.family_member_id, booking.co_parent_member_id].filter(Boolean))];
        if (recipientIds.length === 0) {
            console.error(`send-urgent-email: booking ${booking.id} has NO parent recipients on the row — nothing sent.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'no_recipients' }) };
        }

        const results = [];
        let anySent = false;

        for (const recipientId of recipientIds) {
            const { data: recipient, error: recipientError } = await supabase
                .from('members')
                .select('email, first_name')
                .eq('id', recipientId)
                .maybeSingle();
            if (recipientError || !recipient) {
                console.error(`send-urgent-email: recipient ${recipientId} for booking ${booking.id} not found`, recipientError);
                results.push({ recipientId, emailSent: false, error: 'recipient_not_found' });
                continue;
            }

            // Same resolution as send-summary-email: the auth
            // record's email wins; the members row is the fallback.
            const { data: { user: authUser } } = await supabase.auth.admin.getUserById(recipientId);
            const recipientEmail = authUser?.email || recipient.email;
            if (!recipientEmail) {
                console.error(`send-urgent-email: no email on file for recipient ${recipientId} (booking ${booking.id})`);
                results.push({ recipientId, emailSent: false, error: 'no_email' });
                continue;
            }

            // Build #9: this email renders in the RECIPIENT's
            // language (guarded read, like every Build #9 fetch).
            // The sitter's message itself is her own words and is
            // never translated.
            let recipientLang = 'en';
            try {
                const { data: langRow } = await supabase
                    .from('members')
                    .select('preferred_language')
                    .eq('id', recipientId)
                    .maybeSingle();
                if (langRow?.preferred_language === 'es') recipientLang = 'es';
            } catch { /* pre-Build-#9 database */ }
            const es = recipientLang === 'es';
            const sitterDisplayName = es && sitterName === 'Your sitter' ? 'Tu cuidadora' : sitterName;
            const when = describeWhen(booking, recipientLang);
            const subject = es
                ? `Aviso urgente de ${sitterDisplayName} en Opeari`
                : `Urgent update from ${sitterName} on Opeari`;
            const heading = es ? 'Necesita atención ahora' : 'Needs attention now';
            const detailLine = es
                ? `${when}${booking.children_names ? ` — cuidado de ${booking.children_names}` : ''}.`
                : `${when}${booking.children_names ? ` — care for ${booking.children_names}` : ''}.`;
            const recipientName = recipient.first_name || '';
            const greeting = es
                ? (recipientName ? `Hola, ${escapeHtml(recipientName)}:` : 'Hola:')
                : `Hey ${escapeHtml(recipientName || 'there')},`;
            const { data: emailData, error: emailError } = await resend.emails.send({
                from: 'Opeari Support <support@opeari.com>',
                replyTo: 'breada@opeari.com',
                to: recipientEmail,
                subject,
                html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <!-- Header -->
        <div style="background: #B3261E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${heading}</h1>
        </div>

        <!-- Body -->
        <div style="padding: 32px;">
            <p style="color: #B3261E; font-size: 18px; font-weight: 600; margin: 0 0 16px;">${greeting}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${es
                    ? `${escapeHtml(sitterDisplayName)} marcó una novedad como urgente durante el cuidado de hoy.`
                    : `${escapeHtml(sitterName)} marked an update as urgent during today's care.`}
            </p>
            <p style="color: #333; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(detailLine)}</p>

            <!-- The urgent message itself, set apart -->
            <div style="background: #FDECEA; border: 1.5px solid #B3261E; border-radius: 12px; padding: 18px 20px; margin: 0 0 8px;">
                <p style="color: #2F3E34; font-size: 16px; line-height: 1.6; margin: 0; white-space: pre-wrap;">${escapeHtml(updateText) || (es ? 'No escribió ningún mensaje. Comunícate con tu cuidadora enseguida.' : 'No message was written — please check in with your sitter right away.')}</p>
            </div>

            ${sitterTelHref ? `
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 16px 0 0;">
                ${es
                    ? `¿Necesitas comunicarte con ${escapeHtml(sitterDisplayName)} enseguida? Llama al <a href="${sitterTelHref}" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(sitterPhone)}</a>.`
                    : `Need to reach ${escapeHtml(sitterName)} right away? Call <a href="${sitterTelHref}" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(sitterPhone)}</a>.`}
            </p>` : ''}

            <div style="text-align: center; margin: 32px 0;">
                <a href="${appUrl}" style="background: #B3261E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">
                    ${es ? 'Abrir la página del cuidado' : 'Open the care page'}
                </a>
            </div>
            <p style="text-align: center; margin: 0; font-size: 13px; color: #666;">
                ${es ? 'Si es una emergencia, llama primero al 911 y después a tu cuidadora.' : 'If this is an emergency, call 911 first — then your sitter.'}
            </p>
        </div>

        <!-- Footer -->
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">${es ? 'El equipo de Opeari' : 'The Opeari Team'}</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                ${es
                    ? 'Los avisos urgentes del cuidado siempre se envían por correo de inmediato: nunca se detienen por las preferencias de notificaciones.'
                    : 'Urgent care updates always email right away — they are never held back by notification preferences.'}
            </p>
        </div>
    </div>
</div>
                `
            });

            if (emailError) {
                console.error(`send-urgent-email: Resend FAILED for recipient ${recipientId} (booking ${booking.id}):`, emailError);
                results.push({ recipientId, emailSent: false, error: String(emailError?.message || emailError) });
                continue;
            }
            anySent = true;
            console.log(`send-urgent-email: urgent email sent to ${recipientEmail} for booking ${booking.id} (resend id ${emailData?.id})`);
            results.push({ recipientId, emailSent: true, resendId: emailData?.id || null });
        }

        // ── SMS (future) ───────────────────────────────────────────
        // When an SMS provider is chosen, the text to both parents
        // sends from here: recipientIds, sitterName, updateText and
        // appUrl are all resolved above. Nothing else needs to move.

        if (anySent) {
            const { error: stampError } = await supabase
                .from('sit_updates')
                .update({ urgent_email_sent_at: new Date().toISOString() })
                .eq('id', updateId)
                .is('urgent_email_sent_at', null);
            if (stampError) {
                console.error(`send-urgent-email: sends succeeded for update ${updateId} but the stamp FAILED — a re-invoke could double-send.`, stampError);
            }
        }

        if (!anySent) {
            console.error(`send-urgent-email: ALL sends failed for update ${updateId}. Results:`, JSON.stringify(results));
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'All urgent email sends failed', results }) };
        }

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, results }) };

    } catch (err) {
        console.error('send-urgent-email: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
