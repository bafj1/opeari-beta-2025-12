import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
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

    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('Missing env vars');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }

    try {
        // Build #27: require a valid Supabase user JWT. This function
        // sends mail from the real Opeari address — an unauthenticated
        // endpoint was a spoofing channel to any member. The caller is
        // verified against the auth server; the send itself still runs
        // on the service role below. No behavior change for legitimate
        // signed-in sends.
        const authHeader = event.headers.authorization || event.headers.Authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : '';
        if (!token) {
            return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
        }
        const authClient = createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY || supabaseServiceKey);
        const { data: { user: caller }, error: callerError } = await authClient.auth.getUser(token);
        if (callerError || !caller) {
            return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
        }

        const { recipientId, type, senderName, senderFirstName, messagePreview, detailText, sitId, needId, accessText, householdName } = JSON.parse(event.body);

        if (!recipientId || !type) {
            return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing recipientId or type' }) };
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const resend = new Resend(resendApiKey);

        // Fix pass gate (Round 5 B-F4): a verified JWT proves the
        // caller is A member — it never proved they may mail THIS
        // member. Before any branded mail moves, require a real
        // platform footprint between caller and recipient: a
        // connection in either direction at any status (the request
        // email rides the pending row), a shared booking in any
        // seats, a shared household, a conversation, an interest a
        // caregiver left on the other side's need, or an endorsement
        // between them. Every legitimate sender in the app has one
        // of these by the time an email is composed; a zero-
        // footprint pair is exactly the arbitrary-inbox cannon the
        // audit found, and it gets a 403. A failed check errors
        // closed (no send), never open.
        if (caller.id === recipientId) {
            return { statusCode: 403, headers, body: JSON.stringify({ error: 'No relationship between sender and recipient' }) };
        }
        let hasFootprint = false;
        try {
            const a = caller.id;
            const b = recipientId;
            const pairOr = (f1, f2) => `and(${f1}.eq.${a},${f2}.eq.${b}),and(${f1}.eq.${b},${f2}.eq.${a})`;
            const [connRes, convRes, sitRes, endorseRes] = await Promise.all([
                supabase.from('connections').select('id').or(pairOr('requester_id', 'recipient_id')).limit(1),
                supabase.from('conversations').select('id').or(pairOr('participant_1', 'participant_2')).limit(1),
                supabase.from('sits').select('family_member_id, caregiver_member_id, co_parent_member_id')
                    .or(`family_member_id.eq.${a},caregiver_member_id.eq.${a},co_parent_member_id.eq.${a}`).limit(100),
                supabase.from('endorsements').select('id').or(pairOr('endorser_id', 'recipient_id')).limit(1),
            ]);
            hasFootprint =
                (connRes.data?.length > 0) ||
                (convRes.data?.length > 0) ||
                (endorseRes.data?.length > 0) ||
                (sitRes.data || []).some(r => [r.family_member_id, r.caregiver_member_id, r.co_parent_member_id].includes(b));
            if (!hasFootprint) {
                // Shared household?
                const { data: hh } = await supabase.from('household_members').select('household_id, member_id').in('member_id', [a, b]);
                const householdsOf = (mid) => new Set((hh || []).filter(r => r.member_id === mid).map(r => r.household_id));
                const ha = householdsOf(a);
                hasFootprint = [...householdsOf(b)].some(h => ha.has(h));
            }
            if (!hasFootprint) {
                // A caregiver's interest on the other side's need?
                const interestEitherWay = async (caregiver, owner) => {
                    const { data: ir } = await supabase.from('interest_requests').select('request_id').eq('caregiver_id', caregiver).limit(50);
                    const needIds = (ir || []).map(r => r.request_id).filter(Boolean);
                    if (needIds.length === 0) return false;
                    const { data: needs } = await supabase.from('care_needs').select('id').eq('member_id', owner).in('id', needIds).limit(1);
                    return (needs?.length || 0) > 0;
                };
                hasFootprint = (await interestEitherWay(a, b)) || (await interestEitherWay(b, a));
            }
        } catch (gateErr) {
            console.error('send-notification-email: relationship check failed; refusing to send:', gateErr);
            return { statusCode: 503, headers, body: JSON.stringify({ error: 'Relationship check unavailable' }) };
        }
        if (!hasFootprint) {
            return { statusCode: 403, headers, body: JSON.stringify({ error: 'No relationship between sender and recipient' }) };
        }

        // 1. Fetch recipient's email and notification preferences
        const { data: recipient, error: recipientError } = await supabase
            .from('members')
            .select('email, first_name, notification_prefs')
            .eq('id', recipientId)
            .single();

        if (recipientError || !recipient) {
            console.error('Recipient not found:', recipientError);
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Recipient not found' }) };
        }

        // Build #9: the recipient's language, read by its OWN query —
        // the main select above must not gain the column, or every
        // notification email breaks on a database where the Build #9
        // migration has not landed. Care-critical types (care
        // request, booking confirmed, care summary) render in
        // Spanish for an 'es' recipient; other types stay English in
        // the MVP. The detailText is composed by the sender's client
        // and is never translated here.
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

        // 2. Check notification preferences — respect user's email settings
        const emailPrefs = recipient.notification_prefs?.email || {};

        // Map notification types to preference keys
        const prefMap = {
            'connection_request': 'connection_alerts',
            'connection_accepted': 'connection_alerts',
            'message': 'connection_alerts',  // messages fall under connection alerts
        };

        const prefKey = prefMap[type];
        if (prefKey && emailPrefs[prefKey] === false) {
            console.log(`User ${recipientId} has ${prefKey} emails disabled. Skipping.`);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'preference_disabled' }) };
        }

        // 3. Get recipient email from auth (members table may not have it)
        const { data: { user: authUser }, error: authError } = await supabase.auth.admin.getUserById(recipientId);
        const recipientEmail = authUser?.email || recipient.email;

        if (!recipientEmail) {
            console.error('No email found for recipient');
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'No email for recipient' }) };
        }

        // 4. Build email content based on type
        const siteUrl = process.env.URL || 'https://opeari.com';
        const recipientName = recipient.first_name || 'there';
        let subject, heading, body, ctaText, ctaUrl;

        switch (type) {
            case 'connection_request':
                subject = `${senderName || 'Someone'} wants to connect on Opeari`;
                heading = 'New Connection Request';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${senderName || 'A family'} would like to connect with you on Opeari. Check out their profile and decide if you'd like to welcome them into your village.</p>`;
                ctaText = 'View Request';
                ctaUrl = `${siteUrl}/village`;
                break;

            case 'connection_accepted':
                subject = `${senderName || 'Someone'} accepted your connection on Opeari`;
                heading = 'Connection Accepted';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">Great news! ${senderName || 'A family'} accepted your connection request. You can now view their full profile and start messaging.</p>`;
                ctaText = 'Start a Conversation';
                ctaUrl = `${siteUrl}/messages`;
                break;

            case 'message':
                subject = `New message from ${senderFirstName || 'someone'} on Opeari`;
                heading = 'New Message';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${senderFirstName || 'Someone'} sent you a message on Opeari.</p>
                ${messagePreview ? `<div style="background: #f8fdf8; border-left: 4px solid #8bd7c7; padding: 16px; border-radius: 0 8px 8px 0; margin: 16px 0;"><p style="color: #555; font-size: 14px; margin: 0; font-style: italic;">"${messagePreview.substring(0, 150)}${messagePreview.length > 150 ? '...' : ''}"</p></div>` : ''}`;
                ctaText = 'Read Message';
                ctaUrl = `${siteUrl}/messages`;
                break;

            case 'care_request':
                if (es) {
                    subject = `${senderName || 'Una familia'} te envió una solicitud de cuidado en Opeari`;
                    heading = 'Nueva solicitud de cuidado';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'Una familia'} te envió una solicitud de cuidado.`}</p>
                    <p style="color: #333; font-size: 16px; line-height: 1.6;">Abre la solicitud para ver los detalles y aceptar o rechazar. La dirección y los detalles del cuidado se desbloquean en la página del cuidado cuando aceptes.</p>`;
                    ctaText = 'Ver la solicitud';
                } else {
                    subject = `${senderName || 'A family'} sent you a childcare request on Opeari`;
                    heading = 'New Childcare Request';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'A family'} sent you a childcare request.`}</p>
                    <p style="color: #333; font-size: 16px; line-height: 1.6;">Open the request to see the details and accept or decline — the family's address and care details unlock on the care page once you accept.</p>`;
                    ctaText = 'View the Request';
                }
                ctaUrl = needId ? `${siteUrl}/jobs/${needId}` : `${siteUrl}/village`;
                break;

            case 'care_interest':
                subject = `${senderName || 'A sitter'} is interested in your childcare need on Opeari`;
                heading = 'Someone Is Interested';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'A sitter'} raised a hand for your childcare need.`}</p>
                <p style="color: #333; font-size: 16px; line-height: 1.6;">Send them the request from your childcare needs and they can accept it right away.</p>`;
                ctaText = 'See Your Childcare Needs';
                ctaUrl = needId ? `${siteUrl}/care-needs#need-${needId}` : `${siteUrl}/care-needs`;
                break;

            case 'care_shared': {
                // Build #30: a share used to arrive only as an in-app
                // notice. The email states the access the creator
                // chose (build #29 levels, in plain words) and — when
                // the share also carried a household invitation —
                // promotes joining the shared family record. The
                // household section is omitted entirely for someone
                // already in the household (no householdName sent).
                subject = `${senderName || 'A family'} shared care with you on Opeari`;
                heading = 'Care Shared With You';
                const accessLine = accessText
                    ? `<p style="color: #333; font-size: 16px; line-height: 1.6;">Your access: ${accessText}</p>`
                    : '';
                const householdSection = householdName
                    ? `<div style="background: #FFFAF5; border: 1px solid #F8C3B3; border-radius: 12px; padding: 20px; margin: 24px 0;">
                        <p style="color: #1E6B4E; font-size: 16px; font-weight: 700; margin: 0 0 8px;">Join ${householdName} on Opeari</p>
                        <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0;">${senderName || 'They'} invited you to join their household — one shared family record for home details, and their children and care on every booking shared with you.</p>
                        <div style="text-align: center; margin: 16px 0 4px;">
                            <a href="${siteUrl}/household-invite" style="background: white; color: #1E6B4E; border: 2px solid #1E6B4E; padding: 10px 22px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 15px; display: inline-block;">Review the Invitation</a>
                        </div>
                    </div>`
                    : '';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'A family'} shared care with you.`}</p>
                ${accessLine}
                <p style="color: #333; font-size: 16px; line-height: 1.6;">When the care day ends, the summary comes to you by email too.</p>
                ${householdSection}`;
                // Build #10 (round 4): a share of a BOOKING lands on
                // the care page — the request was "the least useful
                // surface" for the person receiving a shared day.
                ctaText = sitId ? 'View the Care' : 'View the Request';
                ctaUrl = sitId ? `${siteUrl}/sits/${sitId}` : needId ? `${siteUrl}/care-needs#need-${needId}` : `${siteUrl}/care-needs`;
                break;
            }

            case 'sit_confirmed':
                if (es) {
                    subject = `${senderName || 'Tu cuidadora'} confirmó tu cuidado en Opeari`;
                    heading = 'Cuidado confirmado';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'Tu cuidadora'} aceptó tu solicitud de cuidado.`}</p>
                    <p style="color: #333; font-size: 16px; line-height: 1.6;">Los detalles del cuidado, las novedades del día y el resumen estarán en la página del cuidado.</p>`;
                    ctaText = 'Ver los detalles del cuidado';
                } else {
                    subject = `${senderName || 'Your sitter'} confirmed your care on Opeari`;
                    heading = 'Care Confirmed';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'Your sitter'} accepted your childcare request.`}</p>
                    <p style="color: #333; font-size: 16px; line-height: 1.6;">The care details, live updates on the day, and the care summary will all live on the care page.</p>`;
                    ctaText = 'View Care Details';
                }
                ctaUrl = sitId ? `${siteUrl}/sits/${sitId}` : `${siteUrl}/village`;
                break;

            case 'sit_summary':
                if (es) {
                    subject = 'Tu resumen del cuidado está listo en Opeari';
                    heading = 'Resumen del cuidado listo';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'Tu cuidadora'} compartió el resumen del cuidado.`}</p>`;
                    ctaText = 'Leer el resumen';
                } else {
                    subject = 'Your care summary is ready on Opeari';
                    heading = 'Care Summary Ready';
                    body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${detailText || `${senderName || 'Your sitter'} shared the care summary.`}</p>`;
                    ctaText = 'Read the Summary';
                }
                ctaUrl = sitId ? `${siteUrl}/sits/${sitId}` : `${siteUrl}/village`;
                break;

            case 'endorsement_request':
                subject = `${senderName || 'Someone'} asked for your endorsement on Opeari`;
                heading = 'Endorsement Request';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">${senderName || 'Someone in your village'} is building their Opeari profile and asked you to endorse them.</p>
                <p style="color: #333; font-size: 16px; line-height: 1.6;">Endorsements come from someone who has seen you care for children, or whose children you've cared for — a few honest sentences mean a lot to families deciding who to trust.</p>`;
                ctaText = 'Write an Endorsement';
                // The sender's member id rides in the sitId param.
                ctaUrl = sitId ? `${siteUrl}/member/${sitId}?endorse=1` : `${siteUrl}/village`;
                break;

            default:
                subject = 'New notification on Opeari';
                heading = 'New Notification';
                body = `<p style="color: #333; font-size: 16px; line-height: 1.6;">You have a new notification on Opeari.</p>`;
                ctaText = 'View on Opeari';
                ctaUrl = `${siteUrl}/village`;
        }

        // 5. Send email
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
            <p style="color: #1E6B4E; font-size: 18px; font-weight: 600; margin: 0 0 16px;">${es ? `Hola, ${recipientName}:` : `Hey ${recipientName},`}</p>
            ${body}

            <!-- CTA -->
            <div style="text-align: center; margin: 32px 0;">
                <a href="${ctaUrl}" style="background: #1E6B4E; color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 600; font-size: 16px; display: inline-block;">
                    ${ctaText}
                </a>
            </div>
        </div>

        <!-- Footer -->
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">${es ? 'El equipo de Opeari' : 'The Opeari Team'}</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">
                ${es
                    ? `Recibes este correo porque tienes activadas las notificaciones por correo.
                <a href="${siteUrl}/settings?tab=notifications" style="color: #1E6B4E;">Administrar preferencias</a>`
                    : `You're receiving this because you have email notifications enabled.
                <a href="${siteUrl}/settings?tab=notifications" style="color: #1E6B4E;">Manage preferences</a>`}
            </p>
        </div>
    </div>
</div>
            `
        });

        if (emailError) {
            console.error('Resend error:', emailError);
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: false, error: emailError }) };
        }

        console.log(`Notification email sent to ${recipientEmail} (type: ${type})`);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, emailSent: true }) };

    } catch (err) {
        console.error('Notification email error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
    }
};
