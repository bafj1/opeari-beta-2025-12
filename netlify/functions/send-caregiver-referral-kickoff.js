import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'

// Caregiver referral kickoff (2026-12-07): when a caregiver joins
// the waitlist, the referral process starts from the signup
// itself. Before this build, a caregiver had to discover on her
// own that Opeari is referral-based, find the referral form, and
// ask a family herself — the first organic caregiver signups
// (2026-12-07) landed with no referral anywhere in motion.
//
// What fires from here, exactly once per caregiver row:
//   (a) If she named a family (referrer_family_email on the row),
//       that family gets ONE short email from Opeari asking for
//       the referral, with the plain referral link. The email
//       says plainly: if you can't recommend her, ignore this —
//       we won't email you about it again.
//   (b) The caregiver gets a confirmation — IN ADDITION to the
//       standard waitlist confirmation — explaining her one next
//       step, in her form language, with a short note she can
//       copy and send a family herself.
//
// Same trusted server-side shape as send-concierge-need-alert:
//   - Fired by the waitlist trigger (migration 20261207020000)
//     via pg_net, AFTER INSERT when role = 'caregiver'. The
//     trigger is on the table, so every insert path is covered
//     and the browser never holds the secret.
//   - Internal secret only (x-internal-secret vs
//     CONCIERGE_ALERT_SECRET — the shared hook secret). This
//     handler NEVER reads an Authorization header.
//   - The payload is a pointer, never the content: { waitlistId }.
//     Everything the emails say is re-read here from the stored
//     row on the service role, and the sends are re-gated on the
//     row still being a caregiver when read.
//   - Exactly once: the claim is the update itself
//     (referral_kickoff_sent_at, set only while still NULL), so
//     a replay, a duplicate call, or a second trigger fire sends
//     nothing twice.
//   - Failure discipline: this function runs AFTER the signup is
//     already saved (pg_net is asynchronous and the trigger is
//     exception-guarded), so nothing here can block or strand a
//     signup. A malformed family email skips the family send and
//     nothing else. Send failures are loud in these logs; the
//     admin waitlist shows the kickoff state per row and is the
//     backstop.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-internal-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const REFERRAL_URL = 'https://opeari.com/refer-a-caretaker'
const FROM = 'Opeari <hello@opeari.com>'
const REPLY_TO = 'support@opeari.com'

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function shellHtml(headerText, bodyParagraphsHtml) {
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 24px 32px;">
            <h1 style="color: white; font-size: 20px; margin: 0; font-weight: 700;">${escapeHtml(headerText)}</h1>
        </div>
        <div style="padding: 32px;">
            ${bodyParagraphsHtml}
        </div>
    </div>
</div>
    `
}

const p = (text) =>
    `<p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 16px;">${text}</p>`

// ---- (a) The family email (English — the family's language is
// not known; the referral form it lands on is the same one every
// referrer uses). ----

function familyEmailText({ firstName, familyName }) {
    const greeting = familyName ? `Hi ${familyName},` : 'Hello,'
    const lines = [
        greeting,
        '',
        `${firstName} is joining Opeari, a private, referral-based network for South Bay families and trusted local caregivers. Caregivers join Opeari when a family they've cared for refers them, and ${firstName} listed you as a family who knows their work.`,
        '',
        `If you'd recommend them, the referral takes about two minutes:`,
        REFERRAL_URL,
        '',
        `We personally review every referral. If you don't know ${firstName} well enough to recommend them, no action is needed — we won't email you about this again.`,
        '',
        'Thank you,',
        'The Opeari team',
    ]
    return lines.join('\n')
}

function familyEmailHtml({ firstName, familyName }) {
    const greeting = familyName ? `Hi ${escapeHtml(familyName)},` : 'Hello,'
    const body = [
        p(greeting),
        p(`${escapeHtml(firstName)} is joining Opeari, a private, referral-based network for South Bay families and trusted local caregivers. Caregivers join Opeari when a family they've cared for refers them, and ${escapeHtml(firstName)} listed you as a family who knows their work.`),
        p(`If you'd recommend them, the referral takes about two minutes:`),
        `<p style="text-align: center; margin: 24px 0;"><a href="${REFERRAL_URL}" style="display: inline-block; background: #1E6B4E; color: white; font-weight: 700; font-size: 15px; padding: 12px 24px; border-radius: 12px; text-decoration: none;">Refer ${escapeHtml(firstName)}</a></p>`,
        p(`We personally review every referral. If you don't know ${escapeHtml(firstName)} well enough to recommend them, no action is needed — we won't email you about this again.`),
        p('Thank you,<br>The Opeari team'),
    ].join('\n')
    return shellHtml('A quick referral request', body)
}

// ---- (b) The caregiver confirmation, in her form language. ----

const BLURB = {
    en: `Hi [their name] — I'm joining Opeari, a private, referral-based network for South Bay families and trusted local caregivers. Caregivers join when a family they've cared for refers them. Would you be willing to refer me? It takes about two minutes: ${REFERRAL_URL} — thank you!`,
    es: `Hola [su nombre]: me estoy uniendo a Opeari, una red privada por recomendación para familias del South Bay y personas cuidadoras locales de confianza. Las personas cuidadoras se unen cuando una familia a la que han cuidado las recomienda. ¿Podrías recomendarme? Toma unos dos minutos: ${REFERRAL_URL} — ¡gracias!`,
}

function caretakerCopy({ es, firstName, familyName, familyEmail }) {
    const named = familyName || familyEmail
    if (es) {
        return {
            subject: 'Ya estás en la lista — tu siguiente paso',
            header: 'Ya estás en la lista',
            paragraphs: [
                `Hola ${firstName},`,
                'Ya estás en la lista de espera de Opeari. Te damos la bienvenida.',
                'Opeari funciona por recomendaciones: las personas cuidadoras se unen cuando una familia a la que han cuidado las recomienda. Ese es tu único siguiente paso.',
                named
                    ? `Le enviamos a ${named} un correo breve pidiéndole tu recomendación en tu nombre. Cuando llegue tu recomendación, la revisamos personalmente — revisamos cada recomendación nosotros mismos — y te contactaremos para contarte qué sigue.`
                    : `No nombraste a una familia en el formulario — no hay problema. Pide a una familia a la que hayas cuidado que te recomiende aquí: ${REFERRAL_URL}`,
                '¿Quieres pedírselo a otra familia también? Aquí tienes una nota breve que puedes copiar y enviar:',
                BLURB.es,
                'Gracias por unirte,',
                'El equipo de Opeari',
            ],
        }
    }
    return {
        subject: "You're on the list — your one next step",
        header: "You're on the list",
        paragraphs: [
            `Hi ${firstName},`,
            "You're on the Opeari waitlist — welcome.",
            "Opeari is referral-based: caregivers join when a family they've cared for refers them. That's your one next step.",
            named
                ? `We've emailed ${named} a short referral request on your behalf. Once your referral comes in, we review it personally — we review every referral ourselves — and we'll be in touch about what happens next.`
                : `You didn't name a family on the form — no problem. Ask a family you've cared for to refer you here: ${REFERRAL_URL}`,
            "Want to ask another family too? Here's a short note you can copy and send:",
            BLURB.en,
            'Thank you for joining,',
            'The Opeari team',
        ],
    }
}

function caretakerEmailText(copy) {
    return copy.paragraphs.join('\n\n')
}

function caretakerEmailHtml(copy) {
    const body = copy.paragraphs
        .map((text, i) => {
            // The blurb paragraph renders as a quoted block.
            if (text === BLURB.en || text === BLURB.es) {
                return `<p style="color: #333; font-size: 14px; line-height: 1.6; margin: 0 0 16px; background: #f4f8f6; border-left: 3px solid #1E6B4E; padding: 12px 16px;">${escapeHtml(text)}</p>`
            }
            return p(escapeHtml(text).replace(/\n/g, '<br>'))
        })
        .join('\n')
    return shellHtml(copy.header, body)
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
        console.error('send-caregiver-referral-kickoff: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Configuration error' }) }
    }
    if (!internalSecret) {
        console.error('send-caregiver-referral-kickoff: CONFIG ERROR — CONCIERGE_ALERT_SECRET is not set; no kickoff can be verified or sent.')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Configuration error: internal secret not set' }) }
    }

    const presented = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'] || ''
    if (presented !== internalSecret) {
        console.error('send-caregiver-referral-kickoff: internal secret check failed — kickoff NOT sent.')
        return { statusCode: 401, headers, body: JSON.stringify({ ok: false, error: 'Unauthorized' }) }
    }

    let body
    try {
        body = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Invalid JSON body' }) }
    }
    const waitlistId = typeof body?.waitlistId === 'string' ? body.waitlistId : ''
    if (!waitlistId) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Missing or invalid waitlistId' }) }
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)

        // The stored row is the emails' only source — the payload
        // carried nothing but the pointer.
        const { data: row, error: rowError } = await supabase
            .from('waitlist')
            .select('id, first_name, last_name, email, role, preferred_language, referrer_family_name, referrer_family_email, referral_kickoff_sent_at, created_at')
            .eq('id', waitlistId)
            .maybeSingle()
        if (rowError || !row) {
            console.error(`send-caregiver-referral-kickoff: waitlist row ${waitlistId} not found`, rowError)
            return { statusCode: 404, headers, body: JSON.stringify({ ok: false, error: 'Waitlist row not found' }) }
        }

        // Re-gate on the row as stored: only a caregiver row kicks
        // off a referral, whatever called this function.
        if (row.role !== 'caregiver') {
            console.log(`send-caregiver-referral-kickoff: row ${waitlistId} is role ${row.role || 'unknown'} — not a caregiver, skipped.`)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'not_caregiver' }) }
        }
        if (row.referral_kickoff_sent_at) {
            console.log(`send-caregiver-referral-kickoff: row ${waitlistId} already kicked off at ${row.referral_kickoff_sent_at} — skipped.`)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_sent' }) }
        }

        // Atomic claim: the stamp lands only while still NULL, so
        // exactly one caller ever proceeds past this line.
        const { data: claimed, error: claimError } = await supabase
            .from('waitlist')
            .update({ referral_kickoff_sent_at: new Date().toISOString() })
            .eq('id', waitlistId)
            .is('referral_kickoff_sent_at', null)
            .select('id')
        if (claimError) {
            console.error(`send-caregiver-referral-kickoff: claim failed for row ${waitlistId}:`, claimError)
            return { statusCode: 503, headers, body: JSON.stringify({ ok: false, error: 'Claim failed' }) }
        }
        if (!claimed || claimed.length === 0) {
            console.log(`send-caregiver-referral-kickoff: row ${waitlistId} was claimed by another call — skipped.`)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, skipped: true, reason: 'already_claimed' }) }
        }

        const resend = new Resend(resendApiKey)
        const firstName = row.first_name || 'there'
        const familyName = (row.referrer_family_name || '').trim()
        const familyEmail = (row.referrer_family_email || '').trim().toLowerCase()
        const result = { ok: true, familyEmailSent: false, caretakerEmailSent: false }

        // (a) The family referral request — only when a usable
        // address is on the row. Malformed skips this send and
        // nothing else; the signup already succeeded either way.
        if (familyEmail && EMAIL_RE.test(familyEmail)) {
            const { data: famData, error: famError } = await resend.emails.send({
                from: FROM,
                replyTo: REPLY_TO,
                to: [familyEmail],
                subject: `${firstName} asked us to reach out — a quick referral for Opeari`,
                html: familyEmailHtml({ firstName, familyName }),
                text: familyEmailText({ firstName, familyName }),
            })
            if (famError) {
                console.error(`send-caregiver-referral-kickoff: family send FAILED for row ${waitlistId}:`, famError)
                result.familyEmailError = 'send_failed'
            } else {
                result.familyEmailSent = true
                result.familyResendId = famData?.id || null
                console.log(`send-caregiver-referral-kickoff: family request sent to ${familyEmail} for row ${waitlistId} (resend id ${famData?.id})`)
            }
        } else if (familyEmail) {
            console.warn(`send-caregiver-referral-kickoff: referrer_family_email on row ${waitlistId} is malformed — family send skipped.`)
            result.familyEmailSkipped = 'malformed'
        }

        // (b) The caregiver confirmation, in her form language.
        // The "we've emailed your family" line is included only
        // when the family send actually succeeded — if it was
        // skipped (malformed address) or failed at Resend, her
        // copy takes the ask-them-yourself branch instead, so the
        // email never claims a send that did not happen.
        const copy = caretakerCopy({
            es: row.preferred_language === 'es',
            firstName,
            familyName: result.familyEmailSent ? familyName : '',
            familyEmail: result.familyEmailSent ? familyEmail : '',
        })
        const { data: cgData, error: cgError } = await resend.emails.send({
            from: FROM,
            replyTo: REPLY_TO,
            to: [row.email],
            subject: copy.subject,
            html: caretakerEmailHtml(copy),
            text: caretakerEmailText(copy),
        })
        if (cgError) {
            console.error(`send-caregiver-referral-kickoff: caretaker send FAILED for row ${waitlistId}:`, cgError)
            return { statusCode: 502, headers, body: JSON.stringify({ ...result, error: 'Caretaker email send failed' }) }
        }
        result.caretakerEmailSent = true
        result.caretakerResendId = cgData?.id || null
        console.log(`send-caregiver-referral-kickoff: caretaker confirmation sent to ${row.email} for row ${waitlistId} (resend id ${cgData?.id})`)

        return { statusCode: 200, headers, body: JSON.stringify(result) }
    } catch (err) {
        console.error('send-caregiver-referral-kickoff: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: err.message }) }
    }
}
