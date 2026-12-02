import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

// Port (2026-12-01): the cancellation email. Wave 2's cancel RPC
// already writes the other side's in-app notification server-side;
// Breada's port review added email on top, because a cancellation is
// time-critical and an in-app row only reaches someone who opens
// the app. Same trusted server-side shape as send-urgent-email and
// send-summary-email (build #41):
//
//   - A database trigger on the sits UPDATE (status -> 'cancelled')
//     calls this function via pg_net with an internal secret
//     (x-internal-secret vs CANCELLATION_EMAIL_SECRET). The browser
//     never holds the secret and this handler NEVER reads an
//     Authorization header — the cancelling client's session age
//     cannot make this send fail.
//   - It loads the booking on the service role and emails everyone
//     else on the booking (build #10: both parents and the caregiver,
//     minus whoever cancelled — a co-parent's cancellation reaches
//     the booking's owner too, not just the caregiver).
//   - The email includes the CANCELLING party's phone number — the
//     booked-counterpart exception (Breada, 2026-12-01): numbers
//     stay hidden pre-booking, but a confirmed booking's urgent and
//     cancellation emails carry the sender's number, because those
//     are the moments the other side may need to actually call.
//   - Idempotent: sits.cancellation_email_sent_at is stamped after
//     a successful send, and a stamped booking is skipped.
//   - Failures are loud HERE, in the function logs.
//
// SMS: deliberately not sent — no SMS provider exists yet (a
// founder decision). When one is chosen, the text send slots in
// below beside the email loop, where recipients, subject and body
// are already resolved.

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

// Same rendering as the urgent/summary functions' describeWhen:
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
// Fix pass helpers for the courtesy line: a rate as dollars, and
// a booking's start instant — sit_date + start_time read in the
// household timezone (the same reading the reliability ledger's
// late-cancel definition uses), via the Intl offset round-trip.
function moneyText(n) {
    const v = Number(n);
    if (!isFinite(v)) return '';
    return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
}

function zonedTimeToUtc(dateStr, timeStr, timeZone) {
    try {
        const [y, mo, d] = String(dateStr).split('-').map(Number);
        const [hh, mi] = String(timeStr).split(':').map(Number);
        if (!y || !mo || !d) return null;
        const guess = Date.UTC(y, mo - 1, d, hh || 0, mi || 0);
        const dtf = new Intl.DateTimeFormat('en-US', {
            timeZone, hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        const parts = {};
        for (const p of dtf.formatToParts(new Date(guess))) parts[p.type] = p.value;
        const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
        return guess - (asUtc - guess);
    } catch {
        return null;
    }
}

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
    const internalSecret = process.env.CANCELLATION_EMAIL_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-cancellation-email: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-cancellation-email: CONFIG ERROR — CANCELLATION_EMAIL_SECRET is not set; no cancellation email can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-cancellation-email: CONFIG ERROR — internal secret check failed. The cancellation trigger and this function hold different secrets; cancellation emails are NOT being sent.');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
    }

    let sitId;
    try {
        sitId = JSON.parse(event.body || '{}').sitId;
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    if (!sitId || typeof sitId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing sitId' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);
        const siteUrl = process.env.URL || 'https://opeari.com';

        const { data: booking, error: bookingError } = await supabase
            .from('sits')
            .select('id, family_member_id, co_parent_member_id, caregiver_member_id, cancelled_by, cancelled_at, agreed_rate, cancellation_note, cancellation_email_sent_at, status, children_names, sit_date, start_time, end_time')
            .eq('id', sitId)
            .maybeSingle();

        if (bookingError || !booking) {
            console.error(`send-cancellation-email: booking ${sitId} not found`, bookingError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        }
        if (booking.status !== 'cancelled') {
            console.log(`send-cancellation-email: booking ${sitId} is status '${booking.status}', not cancelled — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_cancelled' }) };
        }
        if (booking.cancellation_email_sent_at) {
            console.log(`send-cancellation-email: booking ${sitId} already stamped ${booking.cancellation_email_sent_at} — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }

        // Who cancelled, and their number (booked-counterpart
        // exception — see the header comment).
        const { data: canceller } = await supabase
            .from('members')
            .select('first_name, last_name, phone')
            .eq('id', booking.cancelled_by)
            .maybeSingle();
        const cancellerName = memberLabel(canceller) || 'Someone on this care';
        const cancellerPhone = (canceller?.phone || '').trim();

        // Build #10: everyone else on the booking is told — the same
        // rule the cancel RPC's in-app loop now applies. Before, a
        // co-parent cancelling emailed only the caregiver (the
        // booking's owner never heard), and a family member
        // cancelling left the co-parent out entirely.
        const recipientIds = [...new Set(
            [booking.family_member_id, booking.co_parent_member_id, booking.caregiver_member_id]
                .filter(id => id && id !== booking.cancelled_by)
        )];
        if (recipientIds.length === 0) {
            console.error(`send-cancellation-email: booking ${booking.id} has NO recipients on the other side — nothing sent.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'no_recipients' }) };
        }

        const noteText = (booking.cancellation_note || '').trim();
        const appUrl = `${siteUrl}/sits/${booking.id}`;
        const telHref = cancellerPhone ? `tel:${cancellerPhone.replace(/[^0-9+]/g, '')}` : null;

        const results = [];
        let anySent = false;

        for (const recipientId of recipientIds) {
            const { data: recipient, error: recipientError } = await supabase
                .from('members')
                .select('email, first_name')
                .eq('id', recipientId)
                .maybeSingle();
            if (recipientError || !recipient) {
                console.error(`send-cancellation-email: recipient ${recipientId} for booking ${booking.id} not found`, recipientError);
                results.push({ recipientId, emailSent: false, error: 'recipient_not_found' });
                continue;
            }

            // Same resolution as send-summary-email: the auth
            // record's email wins; the members row is the fallback.
            const { data: { user: authUser } } = await supabase.auth.admin.getUserById(recipientId);
            const recipientEmail = authUser?.email || recipient.email;
            if (!recipientEmail) {
                console.error(`send-cancellation-email: no email on file for recipient ${recipientId} (booking ${booking.id})`);
                results.push({ recipientId, emailSent: false, error: 'no_email' });
                continue;
            }

            // Build #9: this email renders in the RECIPIENT's
            // language (guarded read, like every Build #9 fetch).
            // The cancellation note itself is the canceller's own
            // words and is never translated.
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
            const cancellerDisplayName = es && cancellerName === 'Someone on this care' ? 'Alguien de este cuidado' : cancellerName;
            const when = describeWhen(booking, recipientLang);
            const subject = es
                ? `Cuidado cancelado por ${cancellerDisplayName} en Opeari`
                : `Care cancelled by ${cancellerName} on Opeari`;
            const heading = es ? 'Este cuidado se canceló' : 'This care was cancelled';
            const detailLine = es
                ? `${when}${booking.children_names ? ` — cuidado de ${booking.children_names}` : ''}.`
                : `${when}${booking.children_names ? ` — care for ${booking.children_names}` : ''}.`;
            // Fix pass (Dec 1): the courtesy line, for the sitter
            // only, when the FAMILY side cancelled late (within 24
            // hours of the start — the reliability ledger's own
            // definition). It is a recommendation, stated honestly:
            // Opeari recommends the family send 1 hour at the
            // booking's rate directly (Venmo/Zelle); it cannot
            // enforce it, and the email never says "owed".
            let courtesyLine = '';
            if (recipientId === booking.caregiver_member_id
                && (booking.cancelled_by === booking.family_member_id || booking.cancelled_by === booking.co_parent_member_id)
                && booking.cancelled_at && booking.sit_date) {
                const startUtc = zonedTimeToUtc(booking.sit_date, booking.start_time || '09:00', 'America/Los_Angeles');
                const cancelledUtc = new Date(booking.cancelled_at).getTime();
                if (startUtc !== null && cancelledUtc > startUtc - 24 * 60 * 60 * 1000 && cancelledUtc <= startUtc) {
                    const rateBit = booking.agreed_rate ? ` (${moneyText(booking.agreed_rate)})` : '';
                    courtesyLine = es
                        ? `Como este cuidado se canceló dentro de las 24 horas previas a su inicio, recomendamos que la familia te envíe 1 hora a tu tarifa${rateBit} como cortesía por el tiempo que reservaste — pagado directamente a ti, por ejemplo por Venmo o Zelle. Opeari lo recomienda, pero no puede obligarlo.`
                        : `Because this care was cancelled within 24 hours of its start, we recommend the family send you 1 hour at your rate${rateBit} as a courtesy for the time you held — paid directly to you, for example by Venmo or Zelle. Opeari recommends it, but we can't enforce it.`;
                }
            }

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
                    ? `${escapeHtml(cancellerDisplayName)} canceló este cuidado. La reserva queda en el registro como cancelada: no se borró nada.`
                    : `${escapeHtml(cancellerName)} cancelled this care. The booking stays on record as cancelled — nothing was deleted.`}
            </p>
            <p style="color: #333; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(detailLine)}</p>

            ${courtesyLine ? `
            <p style="color: #333; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(courtesyLine)}</p>` : ''}

            ${noteText ? `
            <!-- The note they left, set apart -->
            <div style="background: #FDECEA; border: 1.5px solid #B3261E; border-radius: 12px; padding: 18px 20px; margin: 0 0 8px;">
                <p style="color: #999; font-size: 12px; font-weight: 600; margin: 0 0 6px;">${es ? 'SU NOTA' : 'THEIR NOTE'}</p>
                <p style="color: #2F3E34; font-size: 16px; line-height: 1.6; margin: 0; white-space: pre-wrap;">${escapeHtml(noteText)}</p>
            </div>` : ''}

            ${telHref ? `
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 16px 0 0;">
                ${es
                    ? `¿Necesitas comunicarte con ${escapeHtml(cancellerDisplayName)}? Llama al <a href="${telHref}" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(cancellerPhone)}</a>.`
                    : `Need to reach ${escapeHtml(cancellerName)}? Call <a href="${telHref}" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(cancellerPhone)}</a>.`}
            </p>` : ''}

            <div style="text-align: center; margin: 32px 0;">
                <a href="${appUrl}" style="background: #B3261E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">
                    ${es ? 'Abrir la página del cuidado' : 'Open the care page'}
                </a>
            </div>
        </div>

        <!-- Footer -->
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">${es ? 'El equipo de Opeari' : 'The Opeari Team'}</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                ${es
                    ? 'Las cancelaciones siempre se envían por correo de inmediato: nunca se detienen por las preferencias de notificaciones.'
                    : 'Cancellations always email right away — they are never held back by notification preferences.'}
            </p>
        </div>
    </div>
</div>
                `
            });

            if (emailError) {
                console.error(`send-cancellation-email: Resend FAILED for recipient ${recipientId} (booking ${booking.id}):`, emailError);
                results.push({ recipientId, emailSent: false, error: String(emailError?.message || emailError) });
                continue;
            }
            anySent = true;
            console.log(`send-cancellation-email: cancellation email sent to ${recipientEmail} for booking ${booking.id} (resend id ${emailData?.id})`);
            results.push({ recipientId, emailSent: true, resendId: emailData?.id || null });
        }

        // ── SMS (future) ───────────────────────────────────────────
        // When an SMS provider is chosen, the text to the other side
        // sends from here: recipientIds, cancellerName and appUrl
        // are all resolved above. Nothing else needs to move.

        if (anySent) {
            const { error: stampError } = await supabase
                .from('sits')
                .update({ cancellation_email_sent_at: new Date().toISOString() })
                .eq('id', booking.id)
                .is('cancellation_email_sent_at', null);
            if (stampError) {
                console.error(`send-cancellation-email: sends succeeded for booking ${booking.id} but the stamp FAILED — a re-invoke could double-send.`, stampError);
            }
        }

        if (!anySent) {
            console.error(`send-cancellation-email: ALL sends failed for booking ${booking.id}. Results:`, JSON.stringify(results));
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'All cancellation email sends failed', results }) };
        }

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, results }) };

    } catch (err) {
        console.error('send-cancellation-email: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
