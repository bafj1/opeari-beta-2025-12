import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { randomBytes } from 'node:crypto';

// Build #41: the end-of-care summary emails, sent from a trusted
// server-side path.
//
// Before this build the only summary-email path was the sitter's
// browser: submitSummary fired both parent emails un-awaited, each
// carrying her own Supabase access token. Since build #27 the
// general mail function hard-rejects tokens the auth server won't
// validate, so a care day ending hours after sign-in (a frozen phone
// webview, a 1-hour token lifetime) silently lost both emails.
//
// This function is the summary path's own trusted route:
//   - A database trigger on the booking's completion transition
//     calls it via pg_net with an internal secret (x-internal-secret
//     vs SUMMARY_EMAIL_SECRET). The browser never holds the secret
//     and this handler NEVER reads an Authorization header — no
//     client session can make this send fail.
//   - It loads the completed booking on the service role and sends
//     the existing summary email (same subject, heading, body shape
//     and CTA as the sit_summary case in send-notification-email.js)
//     to BOTH parents: the family member and the co-parent.
//   - Idempotent: sits.summary_emails_sent_at is stamped after a
//     successful send, and a stamped booking is skipped.
//   - Summary-reflection build (2026-12-05): each parent email now
//     also carries one line inviting the recipient's private
//     reflection, linking to the in-app care page's summary block
//     (#summary), where the reflection prompt now lives. The line
//     renders in the recipient's language (members.preferred_
//     language, read by its own failure-tolerant query — the
//     Build #9 pattern in send-notification-email.js; the rest of
//     this email remains English-only, as before) and is omitted
//     when the family side has already left its reflection
//     (sits.family_reflection_at set). Reflections stay blind: the
//     line says the other side never sees it, and the email never
//     mentions the caregiver's reflection or its state.
//   - Failures are loud HERE, in the function logs — never only in
//     a phone console. A failed secret check means the trigger and
//     this function are configured with different secrets: a config
//     error, logged as one.
// Build #27's JWT requirement on send-notification-email is
// untouched; this route is summary-only and secret-gated.
//
// Build #43: the email's primary button no longer points at the
// in-app care page — a co-parent who is not signed in tapped it and
// hit a sign-in wall, even though the summary itself has a public
// face. Before sending, this function now ensures the booking has a
// summary share token (creating one server-side with the service
// role when none exists — the same idempotent, never-rotate
// semantics as the create_summary_share RPC; the parent can still
// revoke it in the app at any time) and makes the public
// /shared-summary/<token> link the primary CTA, labelled
// "View the summary". The in-app care page stays as a secondary
// plain link for the signed-in view. The token step runs only on
// the send path, after the already-sent check, so a stamped
// booking is never touched.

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

// Same rendering as sitHelpers' formatDateShort + describeSitWhen:
// "Sun, Nov 29 • 12:30 PM – 5:00 PM". Dates are built from parts and
// formatted in UTC so the label never depends on the runtime's zone.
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

// memberLabel's rule: first name + last initial ("Khamarie S.").
function memberLabel(m) {
    if (!m) return null;
    const first = (m.first_name || '').trim();
    const initial = (m.last_name || '').trim().charAt(0);
    if (first && initial) return `${first} ${initial}.`;
    return first || null;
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
    const internalSecret = process.env.SUMMARY_EMAIL_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-summary-email: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-summary-email: CONFIG ERROR — SUMMARY_EMAIL_SECRET is not set; no summary email can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-summary-email: CONFIG ERROR — internal secret check failed. The completion trigger and this function hold different secrets; summary emails are NOT being sent.');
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
            .select('id, status, family_member_id, co_parent_member_id, caregiver_member_id, children_names, sit_date, start_time, end_time, summary_emails_sent_at, summary_share_token, summary_share_expires_at, family_reflection_at')
            .eq('id', sitId)
            .maybeSingle();

        if (bookingError || !booking) {
            console.error(`send-summary-email: booking ${sitId} not found`, bookingError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        }
        if (booking.status !== 'completed') {
            console.log(`send-summary-email: booking ${sitId} is '${booking.status}', not completed — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_completed' }) };
        }
        if (booking.summary_emails_sent_at) {
            console.log(`send-summary-email: booking ${sitId} already stamped ${booking.summary_emails_sent_at} — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }

        const { data: caregiver } = await supabase
            .from('members')
            .select('first_name, last_name')
            .eq('id', booking.caregiver_member_id)
            .maybeSingle();
        const sitterName = memberLabel(caregiver) || 'Your sitter';

        const when = describeWhen(booking);
        const detailText = `${when}${booking.children_names ? ` — for ${booking.children_names}` : ''}.`;

        const recipientIds = [...new Set([booking.family_member_id, booking.co_parent_member_id].filter(Boolean))];
        if (recipientIds.length === 0) {
            console.error(`send-summary-email: booking ${sitId} has NO parent recipients on the row — nothing sent.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'no_recipients' }) };
        }

        // Build #43: ensure a summary share token exists so the
        // email can lead with the no-sign-in public link. Same
        // semantics as create_summary_share: a live token is reused
        // untouched (a link already sent to friends never rotates);
        // a missing or expired one is replaced exactly once — the
        // conditional update only lands while the row still holds
        // what we read, so a race just re-reads the winner's token.
        // Delta audit blocker 4: every token this path mints now
        // carries the same 90-day expiry create_summary_share()
        // sets (Wave 1 §4), and a live token minted before the
        // expiry existed (NULL expiry — which the shared-summary
        // reader treats as never expiring) is stamped with one
        // here, so Fix First 4c holds on the primary path too.
        const SHARE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
        let shareToken = booking.summary_share_token || null;
        const shareExpiresAt = booking.summary_share_expires_at
            ? new Date(booking.summary_share_expires_at)
            : null;
        if (shareToken && (!shareExpiresAt || shareExpiresAt.getTime() > Date.now())) {
            if (!shareExpiresAt) {
                const expiryIso = new Date(Date.now() + SHARE_TTL_MS).toISOString();
                const { error: stampError } = await supabase
                    .from('sits')
                    .update({ summary_share_expires_at: expiryIso })
                    .eq('id', sitId)
                    .eq('summary_share_token', shareToken)
                    .is('summary_share_expires_at', null);
                if (stampError) {
                    console.error(`send-summary-email: share-expiry stamp FAILED for booking ${sitId} — the existing link keeps working.`, stampError);
                } else {
                    console.log(`send-summary-email: stamped the 90-day share expiry for booking ${sitId}.`);
                }
            }
        } else {
            const candidate = randomBytes(32).toString('hex');
            const now = new Date();
            const nowIso = now.toISOString();
            const expiryIso = new Date(now.getTime() + SHARE_TTL_MS).toISOString();
            let mintUpdate = supabase
                .from('sits')
                .update({ summary_share_token: candidate, summary_share_created_at: nowIso, summary_share_expires_at: expiryIso, updated_at: nowIso })
                .eq('id', sitId);
            mintUpdate = shareToken
                ? mintUpdate.eq('summary_share_token', shareToken)
                : mintUpdate.is('summary_share_token', null);
            const { data: tokenRow, error: tokenError } = await mintUpdate
                .select('summary_share_token')
                .maybeSingle();
            if (tokenError) {
                console.error(`send-summary-email: share-token update FAILED for booking ${sitId} — email will fall back to the in-app link.`, tokenError);
            }
            if (tokenRow?.summary_share_token) {
                shareToken = tokenRow.summary_share_token;
            } else {
                const { data: reread } = await supabase
                    .from('sits')
                    .select('summary_share_token')
                    .eq('id', sitId)
                    .maybeSingle();
                shareToken = reread?.summary_share_token || null;
            }
            if (shareToken) {
                console.log(`send-summary-email: share token ensured for booking ${sitId} (email CTA uses the public summary link).`);
            } else {
                console.error(`send-summary-email: no share token available for booking ${sitId} — email CTA falls back to the in-app care page.`);
            }
        }

        const subject = 'Your care summary is ready on Opeari';
        const heading = 'Care Summary Ready';
        const bodyHtml = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText}</p>`;
        const appUrl = `${siteUrl}/sits/${booking.id}`;
        const ctaText = 'View the summary';
        const ctaUrl = shareToken ? `${siteUrl}/shared-summary/${shareToken}` : appUrl;
        const secondaryHtml = shareToken ? `
            <p style="text-align: center; margin: 0 0 4px; font-size: 13px; color: #666;">
                <a href="${appUrl}" style="color: #1E6B4E;">Open the full care page in Opeari</a>
            </p>` : '';

        const results = [];
        let anySent = false;

        for (const recipientId of recipientIds) {
            const { data: recipient, error: recipientError } = await supabase
                .from('members')
                .select('email, first_name')
                .eq('id', recipientId)
                .maybeSingle();
            if (recipientError || !recipient) {
                console.error(`send-summary-email: recipient ${recipientId} for booking ${sitId} not found`, recipientError);
                results.push({ recipientId, emailSent: false, error: 'recipient_not_found' });
                continue;
            }

            // Same resolution as send-notification-email: the auth
            // record's email wins; the members row is the fallback.
            const { data: { user: authUser } } = await supabase.auth.admin.getUserById(recipientId);
            const recipientEmail = authUser?.email || recipient.email;
            if (!recipientEmail) {
                console.error(`send-summary-email: no email on file for recipient ${recipientId} (booking ${sitId})`);
                results.push({ recipientId, emailSent: false, error: 'no_email' });
                continue;
            }

            const recipientName = recipient.first_name || 'there';

            // Summary-reflection build: the private-reflection line,
            // in the recipient's language (own query, failure-
            // tolerant — the Build #9 pattern), and only while the
            // family side has not left its reflection yet.
            let recipientLang = 'en';
            try {
                const { data: langRow } = await supabase
                    .from('members')
                    .select('preferred_language')
                    .eq('id', recipientId)
                    .maybeSingle();
                if (langRow?.preferred_language === 'es') recipientLang = 'es';
            } catch { /* pre-language database — the line stays English */ }
            const reflectionHtml = booking.family_reflection_at ? '' : (recipientLang === 'es' ? `
            <p style="text-align: center; margin: 0 0 4px; font-size: 14px; color: #333; line-height: 1.6;">
                ¿Cómo fue para ti? Cuéntale a Opeari en privado — tu reflexión es solo para el equipo de Opeari y la otra parte nunca la ve.
                <a href="${appUrl}#summary" style="color: #1E6B4E; font-weight: 600;">Dejar una reflexión privada</a>
            </p>` : `
            <p style="text-align: center; margin: 0 0 4px; font-size: 14px; color: #333; line-height: 1.6;">
                How was that for you? Tell Opeari privately — your reflection goes only to the Opeari team, and the other side never sees it.
                <a href="${appUrl}#summary" style="color: #1E6B4E; font-weight: 600;">Leave a private reflection</a>
            </p>`);

            const { data: emailData, error: emailError } = await resend.emails.send({
                from: 'Opeari Support <support@opeari.com>',
                replyTo: 'breada@opeari.com',
                to: recipientEmail,
                subject,
                html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <!-- Header -->
        <div style="background: linear-gradient(135deg, #1E6B4E 0%, #3ca370 100%); padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${heading}</h1>
        </div>

        <!-- Body -->
        <div style="padding: 32px;">
            <p style="color: #1E6B4E; font-size: 18px; font-weight: 600; margin: 0 0 16px;">Hey ${recipientName},</p>
            ${bodyHtml}

            <!-- CTA: the public summary link — it just opens, no
                 sign-in. The in-app care page rides below it as a
                 plain secondary link. -->
            <div style="text-align: center; margin: 32px 0;">
                <a href="${ctaUrl}" style="background: #1E6B4E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">
                    ${ctaText}
                </a>
            </div>
            ${secondaryHtml}
            ${reflectionHtml}
        </div>

        <!-- Footer -->
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">The Opeari Team</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                You're receiving this because you have email notifications enabled.
                <a href="${siteUrl}/settings?tab=notifications" style="color: #1E6B4E;">Manage preferences</a>
            </p>
        </div>
    </div>
</div>
                `
            });

            if (emailError) {
                console.error(`send-summary-email: Resend FAILED for recipient ${recipientId} (booking ${sitId}):`, emailError);
                results.push({ recipientId, emailSent: false, error: String(emailError?.message || emailError) });
                continue;
            }
            anySent = true;
            console.log(`send-summary-email: summary email sent to ${recipientEmail} for booking ${sitId} (resend id ${emailData?.id})`);
            results.push({ recipientId, emailSent: true, resendId: emailData?.id || null });
        }

        if (anySent) {
            const { error: stampError } = await supabase
                .from('sits')
                .update({ summary_emails_sent_at: new Date().toISOString() })
                .eq('id', sitId)
                .is('summary_emails_sent_at', null);
            if (stampError) {
                console.error(`send-summary-email: sends succeeded for booking ${sitId} but the stamp FAILED — a re-invoke could double-send.`, stampError);
            }
        }

        if (!anySent) {
            console.error(`send-summary-email: ALL sends failed for booking ${sitId}. Results:`, JSON.stringify(results));
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'All summary email sends failed', results }) };
        }

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, results }) };

    } catch (err) {
        console.error('send-summary-email: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
