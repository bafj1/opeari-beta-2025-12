import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { createHash } from 'node:crypto'

// Batch 4 (2026-12-02): the public referral link's back end.
//
// A parent who has agreed to refer her nanny opens the link Breada
// sent her, completes the structured referral on /refer-a-caretaker,
// and lands here. This function is the form's only door:
//
//   GET  ?t=<token>  — resolve a prefilled link (the token is the
//                      credential: 256-bit random, stored hashed)
//                      and return the referrer prefill, nothing else.
//   POST             — validate, cap, store the referral as a
//                      PENDING record, and email the nanny.
//
// The audit's guards, as built:
//   * The stored referral is invisible everywhere until the nanny
//     joins, is approved, and the approval function converts it
//     (migration 20261201002100, §4 — the display RPC reads only
//     converted rows with the referrer's share consent).
//   * The notification email carries the referrer's first name +
//     last initial and the structured strength tags — NEVER the
//     written note, never the referrer's contact details. She
//     reads the full referral in-app after she joins.
//   * Submission caps: at most 3 live referrals per nanny, 5 per
//     referrer per 24h, 10 per IP per 24h. A capped submission
//     answers exactly like a stored one (no oracle) and writes
//     nothing. The honeypot does the same.
//   * A referral never creates an account, and never a waitlist
//     row for the nanny. The email invites her to the waitlist;
//     joining is her choice, and approval stays a human decision,
//     as everywhere on Opeari.
//   * (2026-12-03) The referrer's own email is optional — unless
//     she checks the form's waitlist opt-in for HERSELF. That is
//     the one case where a submission also writes a waitlist row:
//     hers, role family, flagged as a nanny-referrer, pending like
//     every other row. It is never auto-approved.
//   * (2026-12-03) The operator hears about every stored referral
//     the moment it lands: a second email goes to Breada with the
//     full submission — contacts, tags, and the written note in
//     full (her own inbox; the nanny-facing rule against sharing
//     the note does not apply to the operator copy). It is
//     failure-isolated: a failed operator email never changes the
//     submission's answer, and the daily referral watch is the
//     backstop if one is ever missed.
//   * (2026-12-03, the quick door) The form's 20-second core needs
//     only her name, separate phone and email prompts (either one
//     is enough), and the referrer's name. A sentence about her,
//     duration, ages, strength tags, and the referrer's own
//     contacts are optional (migration 20261203003000 relaxed the
//     three NOT NULLs that blocked a partial row). A phone-only
//     referral stores with no email:
//     no notification email can be sent, so the operator copy —
//     which carries the phone — is how she gets reached, and the
//     attach trigger still matches her by phone when she applies.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// The strength tags are the reflection tag set's keys — one
// vocabulary for "what she's great at", from referral to session.
// Step 3 (2026-12-05) adds the doula set: when the referral names
// a doula kind of care, the form offers these keys instead of (or
// alongside) the childcare six. Same storage column, same cap —
// one vocabulary per kind of work.
const TAG_KEYS = ['on_time', 'great_updates', 'followed_plan', 'warm_with_kids', 'calm_under_pressure', 'left_tidy',
    'newborn_care', 'feeding_support', 'sleep_shaping', 'overnight_support', 'recovery_support',
    'calm_steady_presence', 'sibling_care', 'meal_prep_household', 'multiples', 'csection_recovery']
const TAG_LABELS = {
    en: {
        on_time: 'On time', great_updates: 'Great updates', followed_plan: 'Followed the care plan',
        warm_with_kids: 'Warm with the kids', calm_under_pressure: 'Calm under pressure', left_tidy: 'Left things tidy',
        newborn_care: 'Newborn care', feeding_support: 'Feeding support', sleep_shaping: 'Sleep shaping',
        overnight_support: 'Overnight support', recovery_support: 'Recovery support',
        calm_steady_presence: 'Calm, steady presence', sibling_care: 'Sibling care',
        meal_prep_household: 'Meal prep & household help', multiples: 'Multiples', csection_recovery: 'C-section recovery'
    },
    es: {
        on_time: 'Puntual', great_updates: 'Buenas novedades', followed_plan: 'Siguió el plan de cuidado',
        warm_with_kids: 'Cariñosa con los niños', calm_under_pressure: 'Tranquila bajo presión', left_tidy: 'Dejó todo ordenado',
        newborn_care: 'Cuidado del recién nacido', feeding_support: 'Apoyo con la alimentación', sleep_shaping: 'Apoyo con el sueño',
        overnight_support: 'Apoyo nocturno', recovery_support: 'Apoyo en la recuperación',
        calm_steady_presence: 'Presencia tranquila y constante', sibling_care: 'Cuidado de hermanos',
        meal_prep_household: 'Preparación de comidas y ayuda en el hogar', multiples: 'Experiencia con múltiples',
        csection_recovery: 'Apoyo tras la cesárea'
    }
}
const DURATION_KEYS = ['lt_6_months', '6_12_months', '1_2_years', '2_5_years', '5_plus_years']
const AGE_KEYS = ['infant', 'toddler', 'preschool', 'school_age']
// Refer a caretaker (2026-12-05): the kinds of care the referred
// caretaker provides — the canonical values of migration
// 20261205030000, shared with caregiver_profiles.service_type /
// service_interests so approval can carry the selection over
// without translation. Anything else in the payload is dropped.
const SERVICE_KEYS = ['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care']
const SERVICE_LABELS = {
    babysitting: 'Babysitting', nanny: 'Nanny', live_in_nanny: 'Live-in nanny', birth_doula: 'Birth doula',
    postpartum_doula: 'Postpartum doula',
    night_nurse: 'Night nurse / overnight newborn care', pet_care: 'Pet care'
}
// English labels for the operator email — the same words the form
// shows (src/lib/i18n.ts, refer namespace). The operator reads
// English regardless of the language the nanny is notified in.
const DURATION_LABELS = {
    lt_6_months: 'Less than 6 months', '6_12_months': '6–12 months', '1_2_years': '1–2 years',
    '2_5_years': '2–5 years', '5_plus_years': 'More than 5 years'
}
const AGE_LABELS = {
    infant: 'Infants', toddler: 'Toddlers', preschool: 'Preschoolers', school_age: 'School-age'
}
// Where the operator notification goes — Breada's own mailbox.
const OPERATOR_EMAIL = 'breada@opeari.com'

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

function cleanStr(v, max) {
    if (typeof v !== 'string') return ''
    return v.trim().slice(0, max)
}

function displayName(full) {
    const parts = String(full || '').trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return ''
    if (parts.length === 1) return parts[0]
    return `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`
}

function notifyEmailHtml({ nannyFirst, referrerDisplay, tags, lang, siteUrl, hasNote }) {
    const es = lang === 'es'
    const hasTags = tags.length > 0
    const tagChips = tags.map(t =>
        `<span style="display: inline-block; background: #F0FAF4; border: 1px solid #8BD7C7; color: #1E6B4E; border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 600; margin: 0 6px 8px 0;">${escapeHtml(t)}</span>`
    ).join('')
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${es ? 'Te han recomendado en Opeari' : "You've been referred to Opeari"}</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${es ? (nannyFirst ? `Hola, ${escapeHtml(nannyFirst)}:` : 'Hola:') : (nannyFirst ? `Hi ${escapeHtml(nannyFirst)},` : 'Hi,')}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${es
                    ? `${escapeHtml(referrerDisplay)}, una familia para la que has trabajado, te recomendó en Opeari — el lugar donde las familias organizan el cuidado con niñeras que ya conocen y en las que confían.${hasTags ? ' Esto es lo que destacó de ti:' : ''}`
                    : `${escapeHtml(referrerDisplay)}, a family you've cared for, referred you to Opeari — where families run care with sitters they already know and trust.${hasTags ? " Here's what they picked out about you:" : ''}`}
            </p>
            ${hasTags ? `<div style="margin: 0 0 16px;">${tagChips}</div>` : ''}
            ${hasNote ? `<p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${es
                    ? 'También escribió unas palabras sobre su experiencia contigo. Podrás leer la recomendación completa dentro de Opeari si decides unirte.'
                    : "They also wrote a few words about their experience with you. You'll be able to read the full referral inside Opeari if you choose to join."}
            </p>` : ''}
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                ${es
                    ? 'Nadie te ha añadido automáticamente: unirte es tu decisión. Si quieres, entra en la lista de espera y revisaremos tu solicitud en persona, como hacemos con cada miembro nuevo.'
                    : "You haven't been added automatically — joining is your choice. If you'd like, join the waitlist and we'll review your application personally, as we do every new member."}
            </p>
            <div style="text-align: center; margin: 0 0 24px;">
                <a href="${siteUrl}/waitlist" style="display: inline-block; background: #1E6B4E; color: white; font-weight: 700; font-size: 16px; padding: 14px 28px; border-radius: 12px; text-decoration: none;">${es ? 'Unirme a la lista de espera' : 'Join the waitlist'}</a>
            </div>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0;">${es ? '— El equipo de Opeari' : '— The Opeari Team'}</p>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">Opeari Support</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">${es ? 'Cada familia necesita una comunidad. Opeari construye la tuya.' : 'Every family needs a village. Opeari builds yours.'}</p>
        </div>
    </div>
</div>
    `
}

function notifyEmailText({ nannyFirst, referrerDisplay, tags, lang, siteUrl, hasNote }) {
    const es = lang === 'es'
    const hasTags = tags.length > 0
    const lines = [
        es ? (nannyFirst ? `Hola, ${nannyFirst}:` : 'Hola:') : (nannyFirst ? `Hi ${nannyFirst},` : 'Hi,'),
        '',
        es
            ? `${referrerDisplay}, una familia para la que has trabajado, te recomendó en Opeari — el lugar donde las familias organizan el cuidado con niñeras que ya conocen y en las que confían.${hasTags ? ' Esto es lo que destacó de ti:' : ''}`
            : `${referrerDisplay}, a family you've cared for, referred you to Opeari — where families run care with sitters they already know and trust.${hasTags ? " Here's what they picked out about you:" : ''}`,
        ...(hasTags ? ['', ...tags.map(t => `• ${t}`)] : []),
        ...(hasNote ? [
            '',
            es
                ? 'También escribió unas palabras sobre su experiencia contigo. Podrás leer la recomendación completa dentro de Opeari si decides unirte.'
                : "They also wrote a few words about their experience with you. You'll be able to read the full referral inside Opeari if you choose to join.",
        ] : []),
        '',
        es
            ? 'Nadie te ha añadido automáticamente: unirte es tu decisión. Si quieres, entra en la lista de espera y revisaremos tu solicitud en persona, como hacemos con cada miembro nuevo.'
            : "You haven't been added automatically — joining is your choice. If you'd like, join the waitlist and we'll review your application personally, as we do every new member.",
        '',
        `${siteUrl}/waitlist`,
        '',
        es ? '— El equipo de Opeari' : '— The Opeari Team',
    ]
    return lines.join('\n')
}

// The operator copy: everything the form collected, exactly as
// submitted — including the note in full. Operator-facing only;
// none of this goes to the nanny or the referrer.
function operatorEmailText({ nannyName, nannyEmail, nannyPhone, referrerName, referrerEmail, referrerPhone, durationLabel, serviceLabels, ageLabels, tagLabels, note, joinWaitlist, attributionLabel, submittedAt }) {
    const lines = [
        'A new referral just came in through opeari.com/refer-a-caretaker.',
        '',
        'Nanny referred',
        `Name: ${nannyName}`,
        `Email: ${nannyEmail || 'Not provided'}`,
        `Phone: ${nannyPhone || 'Not provided'}`,
        '',
        'Referred by',
        `Name: ${referrerName}`,
        `Email: ${referrerEmail || 'Not provided'}`,
        `Phone: ${referrerPhone || 'Not provided'}`,
        '',
        `How long they have cared for this family: ${durationLabel || 'Not provided'}`,
        ...(serviceLabels.length ? [`Kind of care they provide: ${serviceLabels.join(', ')}`] : []),
        `Kids' ages: ${ageLabels.length ? ageLabels.join(', ') : 'Not provided'}`,
        ...(tagLabels.length ? [`Strengths they picked: ${tagLabels.join(', ')}`] : []),
        '',
        'What they wrote:',
        note || 'Not provided',
        '',
        `Referrer joined the waitlist: ${joinWaitlist ? 'Yes' : 'No'}`,
        `Display as: ${attributionLabel}`,
        `Submitted: ${submittedAt}`,
        '',
        'The referral is stored as pending. It stays invisible until the nanny joins and is approved.',
    ]
    return lines.join('\n')
}

function operatorEmailHtml(fields) {
    const row = (label, value) =>
        `<p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 6px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`
    const heading = (text) =>
        `<h2 style="color: #1E6B4E; font-size: 16px; margin: 20px 0 8px;">${escapeHtml(text)}</h2>`
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 24px 32px;">
            <h1 style="color: white; font-size: 20px; margin: 0; font-weight: 700;">New referral</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0;">A new referral just came in through opeari.com/refer-a-caretaker.</p>
            ${heading('Nanny referred')}
            ${row('Name', fields.nannyName)}
            ${row('Email', fields.nannyEmail || 'Not provided')}
            ${row('Phone', fields.nannyPhone || 'Not provided')}
            ${heading('Referred by')}
            ${row('Name', fields.referrerName)}
            ${row('Email', fields.referrerEmail || 'Not provided')}
            ${row('Phone', fields.referrerPhone || 'Not provided')}
            ${heading('The referral')}
            ${row('How long they have cared for this family', fields.durationLabel || 'Not provided')}
            ${fields.serviceLabels.length ? row('Kind of care they provide', fields.serviceLabels.join(', ')) : ''}
            ${row("Kids' ages", fields.ageLabels.length ? fields.ageLabels.join(', ') : 'Not provided')}
            ${fields.tagLabels.length ? row('Strengths they picked', fields.tagLabels.join(', ')) : ''}
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 16px 0 6px;"><strong>What they wrote:</strong></p>
            <p style="color: #333; font-size: 15px; line-height: 1.6; margin: 0 0 16px; white-space: pre-wrap;">${escapeHtml(fields.note || 'Not provided')}</p>
            ${row('Referrer joined the waitlist', fields.joinWaitlist ? 'Yes' : 'No')}
            ${row('Display as', fields.attributionLabel)}
            ${row('Submitted', fields.submittedAt)}
            <p style="color: #666; font-size: 13px; line-height: 1.6; margin: 16px 0 0;">The referral is stored as pending. It stays invisible until the nanny joins and is approved.</p>
        </div>
    </div>
</div>
    `
}

// The referrer thank-you (2026-12-07, Referral System Phase 1
// §5): no confirmation email to the REFERRER existed in this
// flow before — she heard nothing back. This one thanks her,
// says what happens next, and — unless she just joined the
// waitlist herself on the same form — invites her family to
// join it too, mirroring the form's thank-you screen. From the
// hello@ identity, like the other family-facing mail. The copy
// is recorded canonically in src/lib/i18n.ts (the refer
// section's emailReferrer* and successFamilyInvite* keys); the
// strings here must match it. The joined-waitlist line reuses
// the form's existing successWaitlistNote wording verbatim.
function referrerEmailSubject(nannyName, lang) {
    return lang === 'es'
        ? `Gracias por recomendar a ${nannyName}`
        : `Thank you for referring ${nannyName}`
}

function referrerEmailHtml({ nannyName, lang, siteUrl, joinedWaitlist }) {
    const es = lang === 'es'
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${es ? 'Gracias por tu recomendación' : 'Thank you for the referral'}</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${es
                    ? `Recomendaste a ${escapeHtml(nannyName)} a Opeari. Le invitamos a unirse a la lista de espera y revisamos personalmente cada recomendación antes de aprobar a alguien. Cómo aparece tu nombre en su perfil es exactamente lo que elegiste en el formulario.`
                    : `You referred ${escapeHtml(nannyName)} to Opeari. We have invited them to join the waitlist, and we personally review every referral before anyone is approved. How your name appears on their profile is exactly what you chose on the form.`}
            </p>
            ${joinedWaitlist ? `
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                ${es
                    ? 'También estás en la lista de espera: revisamos personalmente a cada miembro nuevo y te escribiremos cuando se abra tu lugar.'
                    : "You're on the waitlist too — we review every new member personally, and we'll email you when your spot opens."}
            </p>` : `
            <h2 style="color: #1E6B4E; font-size: 18px; margin: 24px 0 8px;">${es ? '¿Buscas cuidado para tu propia familia?' : 'Looking for care for your own family?'}</h2>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                ${es
                    ? 'Opeari crece familia a familia en South Bay. Únete a la lista de espera y te contactaremos cuando se abran lugares.'
                    : 'Opeari is growing family by family in the South Bay. Join the waitlist and we will be in touch as spots open.'}
            </p>
            <div style="text-align: center; margin: 0 0 24px;">
                <a href="${siteUrl}/waitlist" style="display: inline-block; background: #1E6B4E; color: white; font-weight: 700; font-size: 16px; padding: 14px 28px; border-radius: 12px; text-decoration: none;">${es ? 'Únete a la lista de espera' : 'Join the waitlist'}</a>
            </div>`}
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0;">${es ? '— El equipo de Opeari' : '— The Opeari Team'}</p>
        </div>
        <div style="background: #f0faf4; padding: 24px; text-align: center; border-top: 1px solid #e1f0e5;">
            <p style="color: #1E6B4E; font-weight: 600; margin: 0; font-size: 14px;">Opeari</p>
            <p style="color: #999; font-size: 12px; margin: 12px 0 0;">${es ? 'Cada familia necesita una comunidad. Opeari construye la tuya.' : 'Every family needs a village. Opeari builds yours.'}</p>
        </div>
    </div>
</div>
    `
}

function referrerEmailText({ nannyName, lang, siteUrl, joinedWaitlist }) {
    const es = lang === 'es'
    const lines = [
        es ? 'Gracias por tu recomendación' : 'Thank you for the referral',
        '',
        es
            ? `Recomendaste a ${nannyName} a Opeari. Le invitamos a unirse a la lista de espera y revisamos personalmente cada recomendación antes de aprobar a alguien. Cómo aparece tu nombre en su perfil es exactamente lo que elegiste en el formulario.`
            : `You referred ${nannyName} to Opeari. We have invited them to join the waitlist, and we personally review every referral before anyone is approved. How your name appears on their profile is exactly what you chose on the form.`,
        '',
        ...(joinedWaitlist ? [
            es
                ? 'También estás en la lista de espera: revisamos personalmente a cada miembro nuevo y te escribiremos cuando se abra tu lugar.'
                : "You're on the waitlist too — we review every new member personally, and we'll email you when your spot opens.",
            '',
        ] : [
            es ? '¿Buscas cuidado para tu propia familia?' : 'Looking for care for your own family?',
            es
                ? 'Opeari crece familia a familia en South Bay. Únete a la lista de espera y te contactaremos cuando se abran lugares.'
                : 'Opeari is growing family by family in the South Bay. Join the waitlist and we will be in touch as spots open.',
            `${siteUrl}/waitlist`,
            '',
        ]),
        es ? '— El equipo de Opeari' : '— The Opeari Team',
    ]
    return lines.join('\n')
}

// Operator-facing label for the attribution choice — the
// operator email only; the words never reach a member surface.
const ATTRIBUTION_LABELS = {
    first_name_initial: 'First name + last initial',
    initials: 'Initials only',
    anonymous: 'Anonymous — a local family',
    private: 'Private — never shown on the profile',
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('submit-referral: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, code: 'server_error' }) }
    }
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const siteUrl = process.env.URL || 'https://opeari.com'

    // ── GET: resolve a prefilled link ──────────────────────────────
    if (event.httpMethod === 'GET') {
        const token = (event.queryStringParameters || {}).t || ''
        if (!token) {
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, prefill: null }) }
        }
        const { data, error } = await supabase.rpc('resolve_referral_link', { p_token: token })
        if (error) {
            console.error('submit-referral: resolve failed:', error)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true, prefill: null }) }
        }
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, prefill: data || null }) }
    }

    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // ── POST: a referral submission ────────────────────────────────
    let body
    try {
        body = JSON.parse(event.body || '{}')
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'invalid_request' }) }
    }

    // Honeypot (the waitlist/caregiver-interest pattern): a filled
    // trap reads as a quiet success and writes nothing.
    if (typeof body.website === 'string' && body.website.length > 0) {
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }
    }

    const referrerName = cleanStr(body.referrerName, 80)
    const referrerEmail = cleanStr(body.referrerEmail, 254).toLowerCase()
    const referrerPhone = cleanStr(body.referrerPhone, 32)
    const nannyName = cleanStr(body.nannyName, 80)
    const nannyEmail = cleanStr(body.nannyEmail, 254).toLowerCase()
    const nannyPhone = cleanStr(body.nannyPhone, 32)
    const duration = cleanStr(body.duration, 24)
    const note = cleanStr(body.note, 600)
    const joinWaitlist = body.joinWaitlist === true
    const lang = body.notifyLanguage === 'es' ? 'es' : 'en'
    const childrenAges = Array.isArray(body.childrenAges)
        ? body.childrenAges.filter(a => AGE_KEYS.includes(a)) : []
    const strengthTags = Array.isArray(body.strengthTags)
        ? [...new Set(body.strengthTags.filter(t => TAG_KEYS.includes(t)))].slice(0, 3) : []
    const caretakerServices = Array.isArray(body.caretakerServices)
        ? [...new Set(body.caretakerServices.filter(s => SERVICE_KEYS.includes(s)))] : []

    // The referrer's email is optional — the form's "why we ask"
    // line says so — with one exception: the waitlist opt-in makes
    // it required (it is the waitlist's key). A filled-in email
    // must always be a real one. The form enforces the same pairing.
    const referrerEmailOk = referrerEmail === ''
        ? !joinWaitlist
        : EMAIL_RE.test(referrerEmail)

    // Quick-door validation: the core is her name, at least one
    // reachable contact, and the referrer's name. Phone and email
    // are separate fields; a filled field must be valid on its own
    // (a malformed email never silently counts as a phone, and a
    // malformed phone is rejected even beside a valid email).
    // Duration, ages, tags, and the note are optional — a present
    // duration must still be a real key, and the note keeps its
    // 600-char cap (cleanStr above).
    const nannyPhoneDigits = nannyPhone.replace(/\D/g, '')
    const nannyPhoneOk = /^[+()\-.\s\d]+$/.test(nannyPhone)
        && nannyPhoneDigits.length >= 7 && nannyPhoneDigits.length <= 15
    const nannyContactOk =
        (nannyEmail !== '' && EMAIL_RE.test(nannyEmail)) ||
        nannyPhoneOk
    const valid =
        referrerName.length >= 2 &&
        referrerEmailOk &&
        nannyName.length >= 2 &&
        (nannyEmail === '' || EMAIL_RE.test(nannyEmail)) &&
        (nannyPhone === '' || nannyPhoneOk) &&
        nannyContactOk &&
        (duration === '' || DURATION_KEYS.includes(duration))
    if (!valid) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, code: 'invalid_request' }) }
    }

    try {
        // Resolve the link, if one was carried. A dead link never
        // blocks a referral a person was asked for — it just lands
        // unlinked, and the miss is logged.
        let linkId = null
        if (typeof body.token === 'string' && body.token.length >= 32) {
            const { data: prefill } = await supabase.rpc('resolve_referral_link', { p_token: body.token })
            if (prefill) {
                const { data: linkRow } = await supabase
                    .from('referral_links')
                    .select('id')
                    .eq('token_hash', createHash('sha256').update(body.token).digest('hex'))
                    .maybeSingle()
                linkId = linkRow?.id || null
            } else {
                console.log('submit-referral: submission carried an unresolvable token — stored unlinked.')
            }
        }

        // Caps. A capped submission returns the same success as a
        // stored one and writes nothing — no oracle.
        const ipRaw = (event.headers['x-forwarded-for'] || event.headers['X-Forwarded-For'] || '').split(',')[0].trim()
        const ipHash = ipRaw ? createHash('sha256').update(ipRaw).digest('hex') : null
        const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
        const [{ count: perNanny }, { count: perReferrer }, { count: perIp }] = await Promise.all([
            // The per-nanny cap keys on whichever contact she was
            // reached by — email when there is one, else the phone
            // exactly as submitted (a cap, not a matcher).
            supabase.from('pending_referrals').select('id', { count: 'exact', head: true })
                .eq(nannyEmail ? 'nanny_email' : 'nanny_phone', nannyEmail || nannyPhone).in('status', ['pending', 'attached']),
            // The per-referrer cap keys on her email; an email-less
            // referral has no referrer key to count (the per-nanny
            // and per-IP caps still bind it).
            referrerEmail
                ? supabase.from('pending_referrals').select('id', { count: 'exact', head: true })
                    .eq('referrer_email', referrerEmail).gte('created_at', dayAgo)
                : Promise.resolve({ count: 0 }),
            ipHash
                ? supabase.from('pending_referrals').select('id', { count: 'exact', head: true })
                    .eq('ip_hash', ipHash).gte('created_at', dayAgo)
                : Promise.resolve({ count: 0 }),
        ])
        if ((perNanny ?? 0) >= 3 || (perReferrer ?? 0) >= 5 || (perIp ?? 0) >= 10) {
            console.log(`submit-referral: cap reached (nanny=${perNanny}, referrer=${perReferrer}, ip=${perIp}) — quiet success, nothing written.`)
            return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }
        }

        // If the referrer is already a member, tie the referral to
        // her — it is what lets the profile line name her (subject
        // to her consent choices) once this converts.
        let referrerMemberId = null
        if (referrerEmail) {
            try {
                const { data: refMember } = await supabase
                    .from('members').select('id').ilike('email', referrerEmail).maybeSingle()
                referrerMemberId = refMember?.id || null
            } catch { /* garnish */ }
        }

        // Attribution choice (2026-12-07, Referral System Phase
        // 1 §1): the form's ONE control for how the referrer's
        // name travels with the referral. The stored choice is
        // the source of truth; the legacy consent pair is DERIVED
        // from it, so every existing reader (the conversion's
        // endorsement visibility, get_referred_by's fallback for
        // unstamped rows) keeps its meaning. A payload without
        // the choice — an old cached form — maps from the pair it
        // sent, exactly as the migration backfills old rows.
        const attributionChoice = ['first_name_initial', 'initials', 'anonymous', 'private'].includes(body.attributionChoice)
            ? body.attributionChoice
            : body.shareConsent === true
                ? (body.nameDisplayConsent === true ? 'first_name_initial' : 'anonymous')
                : 'private'
        const shareConsent = attributionChoice !== 'private'
        const nameDisplayConsent = attributionChoice === 'first_name_initial'

        const { data: inserted, error: insertError } = await supabase
            .from('pending_referrals')
            .insert({
                link_id: linkId,
                referrer_name: referrerName,
                referrer_email: referrerEmail || null,
                referrer_phone: referrerPhone || null,
                referrer_member_id: referrerMemberId,
                share_consent: shareConsent,
                name_display_consent: nameDisplayConsent,
                nanny_name: nannyName,
                nanny_email: nannyEmail || null,
                nanny_phone: nannyPhone || null,
                duration: duration || null,
                children_ages: childrenAges,
                strength_tags: strengthTags,
                note: note || null,
                notify_language: lang,
                ip_hash: ipHash
            })
            .select('id')
            .single()
        if (insertError) throw insertError

        // Refer a caretaker (2026-12-05): the kinds of care ride
        // their own update, never the insert — the column lands in
        // migration 20261205030000, and a deploy that reaches
        // production before the migration must not strand the
        // referral itself over a garnish. A failed stamp logs; the
        // referral stands.
        if (caretakerServices.length > 0) {
            try {
                const { error: svcError } = await supabase
                    .from('pending_referrals')
                    .update({ caretaker_services: caretakerServices })
                    .eq('id', inserted.id)
                if (svcError) console.error('submit-referral: caretaker_services stamp failed (referral still stored):', svcError)
            } catch (svcErr) {
                console.error('submit-referral: caretaker_services stamp threw (referral still stored):', svcErr)
            }
        }

        // The attribution choice rides its own stamp, never the
        // insert — the column lands in migration 20261207030000,
        // and a deploy that reaches production before the
        // migration must not strand the referral itself over a
        // garnish (the caretaker_services pattern above). A
        // failed stamp logs; the referral stands, and the derived
        // consent pair already carries the same meaning.
        try {
            const { error: attrError } = await supabase
                .from('pending_referrals')
                .update({ attribution_choice: attributionChoice })
                .eq('id', inserted.id)
            if (attrError) console.error('submit-referral: attribution_choice stamp failed (referral still stored):', attrError)
        } catch (attrErr) {
            console.error('submit-referral: attribution_choice stamp threw (referral still stored):', attrErr)
        }

        // The notification email — first name + last initial and the
        // tags only (guard 2). A mail failure never strands the
        // referral: the row stands, Breada can follow up by hand.
        // A phone-only referral has no inbox to send to: the send
        // is skipped, and the operator copy below (which carries
        // the phone) is the reach path.
        const resendApiKey = process.env.RESEND_API_KEY
        if (resendApiKey && !nannyEmail) {
            console.log('submit-referral: phone-only referral stored — no nanny notification email (no email given); operator copy carries the phone.')
        }
        if (resendApiKey && nannyEmail) {
            try {
                const resend = new Resend(resendApiKey)
                const mail = {
                    nannyFirst: nannyName.split(/\s+/)[0],
                    referrerDisplay: displayName(referrerName),
                    tags: strengthTags.map(t => TAG_LABELS[lang][t]),
                    lang,
                    siteUrl,
                    hasNote: note.length > 0
                }
                const { error: mailError } = await resend.emails.send({
                    from: 'Opeari Support <support@opeari.com>',
                    replyTo: 'support@opeari.com',
                    to: [nannyEmail],
                    subject: lang === 'es' ? 'Te han recomendado en Opeari' : "You've been referred to Opeari",
                    html: notifyEmailHtml(mail),
                    text: notifyEmailText(mail)
                })
                if (mailError) {
                    console.error('submit-referral: notification email FAILED:', mailError)
                } else {
                    await supabase.from('pending_referrals')
                        .update({ emailed_at: new Date().toISOString() })
                        .eq('id', inserted.id)
                }
            } catch (mailErr) {
                console.error('submit-referral: notification email threw (referral still stored):', mailErr)
            }
        } else if (!resendApiKey) {
            console.error('submit-referral: RESEND_API_KEY missing — referral stored, no email sent.')
        }

        // Operator notification (2026-12-03): Breada hears about
        // the referral the moment it lands — the full submission,
        // note included, to her own inbox. Failure-isolated like
        // everything after the insert: a failed send is logged and
        // the submission's answer never changes (the daily
        // referral watch is the backstop). Reply-To is the
        // referrer when she left an email, so Breada can answer
        // her directly; otherwise it falls back to support.
        // Subject aligned 2026-12-09 to the pattern Breada
        // approved for referral alerts: "New Opeari referral:
        // <nanny> (referred by <referrer>)" — the same shape the
        // referral watch's alerts use, so the inbox copy and the
        // chat copy read as one system.
        if (resendApiKey) {
            try {
                const resend = new Resend(resendApiKey)
                const opMail = {
                    nannyName,
                    nannyEmail,
                    nannyPhone,
                    referrerName,
                    referrerEmail,
                    referrerPhone,
                    durationLabel: duration ? (DURATION_LABELS[duration] || duration) : '',
                    serviceLabels: caretakerServices.map(s => SERVICE_LABELS[s] || s),
                    ageLabels: childrenAges.map(a => AGE_LABELS[a] || a),
                    tagLabels: strengthTags.map(t => TAG_LABELS.en[t] || t),
                    note,
                    joinWaitlist,
                    attributionLabel: ATTRIBUTION_LABELS[attributionChoice],
                    submittedAt: new Date().toISOString()
                }
                const { error: opMailError } = await resend.emails.send({
                    from: 'Opeari Support <support@opeari.com>',
                    replyTo: referrerEmail || 'support@opeari.com',
                    to: [OPERATOR_EMAIL],
                    subject: `New Opeari referral: ${nannyName} (referred by ${referrerName})`,
                    html: operatorEmailHtml(opMail),
                    text: operatorEmailText(opMail)
                })
                if (opMailError) {
                    console.error('submit-referral: operator email FAILED (referral still stored):', opMailError)
                }
            } catch (opErr) {
                console.error('submit-referral: operator email threw (referral still stored):', opErr)
            }
        }

        // Referrer thank-you (2026-12-07, Referral System Phase
        // 1 §5): the referrer hears back — thanks, what happens
        // next, and (unless she just joined it herself) the
        // invitation for her own family to join the waitlist.
        // Sent only for a referral that was actually stored —
        // capped and honeypot submissions return above and never
        // reach here — and only when she left an email.
        // Failure-isolated like every send after the insert.
        if (resendApiKey && referrerEmail) {
            try {
                const resend = new Resend(resendApiKey)
                const refMail = { nannyName, lang, siteUrl, joinedWaitlist: joinWaitlist }
                const { error: refMailError } = await resend.emails.send({
                    from: 'Opeari <hello@opeari.com>',
                    replyTo: 'hello@opeari.com',
                    to: [referrerEmail],
                    subject: referrerEmailSubject(nannyName, lang),
                    html: referrerEmailHtml(refMail),
                    text: referrerEmailText(refMail)
                })
                if (refMailError) {
                    console.error('submit-referral: referrer thank-you email FAILED (referral still stored):', refMailError)
                }
            } catch (refErr) {
                console.error('submit-referral: referrer thank-you email threw (referral still stored):', refErr)
            }
        }

        // Referrer waitlist opt-in (2026-12-03): she asked to join
        // herself. One row — role family, flagged in the queue as a
        // nanny-referrer via hear_about_us + the nanny's name in
        // referred_by — pending like every other row, never
        // auto-approved. If she is already listed (the email is
        // unique) nothing is added, and any failure here never
        // strands the referral: the referral stands, the miss is
        // logged. No confirmation email is sent from here — the
        // row is what she asked for; Breada's queue does the rest.
        if (joinWaitlist) {
            try {
                const { data: existing } = await supabase
                    .from('waitlist').select('id').eq('email', referrerEmail).maybeSingle()
                if (!existing) {
                    const parts = referrerName.split(/\s+/).filter(Boolean)
                    const wlRow = {
                        first_name: parts[0] || referrerName,
                        last_name: parts.slice(1).join(' ') || '',
                        email: referrerEmail,
                        phone: referrerPhone || null,
                        role: 'family',
                        hear_about_us: 'referred_a_nanny',
                        referred_by: nannyName,
                        preferred_language: lang
                    }
                    let { error: wlError } = await supabase.from('waitlist').insert(wlRow)
                    if (wlError && wlError.code !== '23505' && wlError.code !== 'PGRST204') {
                        // The language column is garnish (the Waitlist
                        // page's own pattern): retry once without it —
                        // the row matters, the garnish never blocks it.
                        const { preferred_language: _drop, ...baseRow } = wlRow
                        const retry = await supabase.from('waitlist').insert(baseRow)
                        wlError = retry.error
                    }
                    if (wlError && wlError.code !== '23505') {
                        console.error('submit-referral: waitlist opt-in insert failed (referral still stored):', wlError)
                    }
                }
            } catch (wlErr) {
                console.error('submit-referral: waitlist opt-in threw (referral still stored):', wlErr)
            }
        }

        // Uniform success body — identical to the capped/honeypot
        // responses, so the raw response never reveals whether a
        // submission was stored (verifier-gate B4 caveat, 2026-12-02).
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }
    } catch (err) {
        console.error('submit-referral: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, code: 'server_error' }) }
    }
}
