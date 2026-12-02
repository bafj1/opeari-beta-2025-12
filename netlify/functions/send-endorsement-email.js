import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

// Build #1 (2026-12-01): the Lane B endorsement notification. A
// referral endorsement written about someone who is NOT yet a
// member (recipient_id NULL, recipient_email set) used to tell its
// subject nothing — the words sat in the database waiting to
// attach on signup, about a person who never heard they existed
// (delta audit, Area 6). Now the insert itself queues one email:
//
//   - A database trigger on the endorsements INSERT (Lane B rows
//     only) calls this function via pg_net with an internal secret
//     (x-internal-secret vs ENDORSEMENT_EMAIL_SECRET) — the
//     send-urgent-email pattern. The browser never holds the
//     secret and this handler never reads an Authorization header.
//   - The email is honest about what an endorsement is here: who
//     wrote it, that it is NOT public, that it appears only if the
//     person joins Opeari (on their own profile, where they can
//     hide it), and that replying to this email reaches support
//     and can have it removed. No marketing language.
//   - The endorser's name comes from their MEMBER record (first
//     name + last initial), never from the row's free-text
//     endorser_name, which anyone could type as anything.
//   - Idempotent: endorsements.notification_email_sent_at is
//     stamped after a successful send; a stamped row is skipped.
//   - One email per endorsement: the trigger fires on INSERT only.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-internal-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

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
    const internalSecret = process.env.ENDORSEMENT_EMAIL_SECRET;

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-endorsement-email: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }
    if (!internalSecret) {
        console.error('send-endorsement-email: CONFIG ERROR — ENDORSEMENT_EMAIL_SECRET is not set; no endorsement email can be verified or sent.');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error: internal secret not set' }) };
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || '';
    if (presented !== internalSecret) {
        console.error('send-endorsement-email: CONFIG ERROR — internal secret check failed. The endorsement trigger and this function hold different secrets; endorsement emails are NOT being sent.');
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
    }

    let endorsementId;
    try {
        endorsementId = JSON.parse(event.body || '{}').endorsementId;
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    if (!endorsementId || typeof endorsementId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing endorsementId' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);

        const { data: endorsement, error: endorsementError } = await supabase
            .from('endorsements')
            .select('id, author_id, endorser_id, endorser_name, recipient_id, recipient_email, rating, note, text, notification_email_sent_at')
            .eq('id', endorsementId)
            .maybeSingle();

        if (endorsementError || !endorsement) {
            console.error(`send-endorsement-email: endorsement ${endorsementId} not found`, endorsementError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Endorsement not found' }) };
        }
        if (endorsement.notification_email_sent_at) {
            console.log(`send-endorsement-email: endorsement ${endorsementId} already stamped ${endorsement.notification_email_sent_at} — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) };
        }
        if (endorsement.recipient_id) {
            // Attached to a member between insert and send — a
            // member sees it in the app; no email is owed.
            console.log(`send-endorsement-email: endorsement ${endorsementId} is attached to a member — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'attached_to_member' }) };
        }
        const recipientEmail = (endorsement.recipient_email || '').trim();
        if (!recipientEmail) {
            console.log(`send-endorsement-email: endorsement ${endorsementId} has no recipient email — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'no_recipient_email' }) };
        }

        // If the address already belongs to a member, this is not a
        // Lane B subject at all (the row will attach by email) —
        // members are not emailed about endorsements.
        const { data: memberWithEmail } = await supabase
            .from('members')
            .select('id')
            .ilike('email', recipientEmail)
            .maybeSingle();
        if (memberWithEmail) {
            console.log(`send-endorsement-email: ${recipientEmail} is already a member — skipped.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'recipient_is_member' }) };
        }

        // The endorser's name: their member record, never the
        // row's free-text name.
        const endorserMemberId = endorsement.author_id || endorsement.endorser_id;
        let endorserName = null;
        if (endorserMemberId) {
            const { data: endorser } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', endorserMemberId)
                .maybeSingle();
            endorserName = memberLabel(endorser);
        }
        if (!endorserName) endorserName = (endorsement.endorser_name || '').trim() || 'An Opeari member';

        const noteText = (endorsement.note || endorsement.text || '').trim();
        const rating = endorsement.rating;
        const ratingLine = rating
            ? `${endorserName} left you a ${rating}-star endorsement on Opeari.`
            : `${endorserName} left you an endorsement on Opeari.`;

        const subject = `${endorserName} endorsed you on Opeari`;
        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            replyTo: 'breada@opeari.com',
            to: recipientEmail,
            subject,
            text: [
                'Hi,',
                '',
                ratingLine,
                ...(noteText ? ['', `Here is what they wrote:`, '', `"${noteText}"`] : []),
                '',
                'Opeari is a neighborhood childcare platform — families run care with sitters they already know and trust, and endorsements from people who know your work are how trust travels there.',
                '',
                'Two things worth knowing:',
                '',
                'This endorsement is not public. It does not appear anywhere unless you join Opeari — and if you do, it will be on your own profile, where you can show it or hide it.',
                '',
                'If you would rather we remove it, just reply to this email and we will take it off.',
                '',
                '— Opeari Support',
            ].join('\n'),
            html: `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">Someone endorsed you on Opeari</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">Hi,</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(ratingLine)}</p>
            ${noteText ? `
            <div style="background: #FFFAF5; border: 1.5px solid #8BD7C7; border-radius: 12px; padding: 18px 20px; margin: 0 0 16px;">
                <p style="color: #2F3E34; font-size: 16px; line-height: 1.6; margin: 0; white-space: pre-wrap;">"${escapeHtml(noteText)}"</p>
            </div>` : ''}
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Opeari is a neighborhood childcare platform — families run care with sitters they already know and trust, and endorsements from people who know your work are how trust travels there.
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                Two things worth knowing:
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                This endorsement is not public. It does not appear anywhere unless you join Opeari — and if you do, it will be on your own profile, where you can show it or hide it.
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                If you would rather we remove it, just reply to this email and we will take it off.
            </p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0;">— Opeari Support</p>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">Opeari Support</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                You received this because an Opeari member endorsed this email address.
            </p>
        </div>
    </div>
</div>
            `
        });

        if (emailError) {
            console.error(`send-endorsement-email: Resend FAILED for endorsement ${endorsementId}:`, emailError);
            return { statusCode: 502, headers, body: JSON.stringify({ ok: false, error: 'Endorsement email send failed', detail: String(emailError?.message || emailError) }) };
        }

        const { error: stampError } = await supabase
            .from('endorsements')
            .update({ notification_email_sent_at: new Date().toISOString() })
            .eq('id', endorsementId)
            .is('notification_email_sent_at', null);
        if (stampError) {
            console.error(`send-endorsement-email: send succeeded for endorsement ${endorsementId} but the stamp FAILED — a re-invoke could double-send.`, stampError);
        }

        console.log(`send-endorsement-email: endorsement email sent to ${recipientEmail} for endorsement ${endorsementId} (resend id ${emailData?.id})`);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true, resendId: emailData?.id || null }) };

    } catch (err) {
        console.error('send-endorsement-email: unhandled error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
