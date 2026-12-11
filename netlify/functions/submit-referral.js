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
//
//   * (2026-12-09, referral email flow fixes — audit of the same
//     date) Five repairs around the sends:
//       - The referrer's email is now REQUIRED (form + here). The
//         thank-you could only ever reach referrers who left one;
//         a referrer who skipped the field heard nothing, ever,
//         and one already had (Karen Mullen). The opt-in pairing
//         rule is unchanged — a filled email must be a real one.
//       - The thank-you carries the v2 copy (the referral is part
//         of how the caregiver gets approved) and is STAMPED
//         (referrer_emailed_at, migration 20261209020000), so a
//         send is provable from data, not just logs.
//       - The caregiver invite honors attribution_choice: named
//         only for first_name_initial, initials for initials, and
//         no name in any form for anonymous / private (a private
//         referrer is "a family you've cared for", never named).
//       - Invite variants: a caregiver already on the waitlist
//         gets the attached-to-your-application variant (never
//         "join the waitlist" — failure class D2); a second live
//         referral gets the "another family referred you" variant
//         instead of a duplicate invite (D1); a caregiver who is
//         already a MEMBER gets no invite at all (D5, logged).
//       - A repeat submission of the same referrer-email +
//         caregiver-email pair with a live referral is a duplicate
//         (D4): quiet success, nothing written, nothing sent.
//       - The waitlist opt-in now also fires the standard waitlist
//         confirmation for the row it creates (D6) — before, the
//         thank-you's joined-waitlist line silently substituted
//         for a confirmation that could never be claimed.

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

function initialsOf(full) {
    const parts = String(full || '').trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return ''
    return parts.map(p => `${p.charAt(0).toUpperCase()}.`).join(' ')
}

// How the referrer is named TO THE CAREGIVER (2026-12-09): the
// attribution choice governs caregiver-facing mail, not only the
// public profile. first_name_initial names her ("Erin C."),
// initials renders initials ("E. C."), and anonymous / private
// return null — the email then says only "a family you've cared
// for", with no name or identity in any form.
function caregiverReferrerLabel(referrerName, choice) {
    if (choice === 'first_name_initial') return displayName(referrerName)
    if (choice === 'initials') return initialsOf(referrerName)
    return null
}

// The invite's opening sentence, per variant. The standard and
// waitlisted variants share it; the second-referral variant
// acknowledges the earlier invite instead of repeating it.
function inviteIntro({ referrerLabel, lang, variant }) {
    const es = lang === 'es'
    if (variant === 'second') {
        if (es) return referrerLabel
            ? `${referrerLabel}, una familia para la que has trabajado, también te recomendó en Opeari.`
            : 'Otra familia para la que has trabajado también te recomendó en Opeari.'
        return referrerLabel
            ? `${referrerLabel}, a family you've cared for, has also referred you to Opeari.`
            : "Another family you've cared for has also referred you to Opeari."
    }
    if (es) return referrerLabel
        ? `${referrerLabel}, una familia para la que has trabajado, te recomendó en Opeari — el lugar donde las familias organizan el cuidado con niñeras que ya conocen y en las que confían.`
        : 'Una familia para la que has trabajado te recomendó en Opeari — el lugar donde las familias organizan el cuidado con niñeras que ya conocen y en las que confían.'
    return referrerLabel
        ? `${referrerLabel}, a family you've cared for, referred you to Opeari — where families run care with sitters they already know and trust.`
        : "A family you've cared for referred you to Opeari — where families run care with sitters they already know and trust."
}

function inviteSubject(lang, variant) {
    const es = lang === 'es'
    if (variant === 'second') return es ? 'Otra familia te recomendó en Opeari' : 'Another family referred you to Opeari'
    if (variant === 'waitlisted') return es ? 'Se añadió una recomendación a tu solicitud de Opeari' : 'A referral was added to your Opeari application'
    return es ? 'Te han recomendado en Opeari' : "You've been referred to Opeari"
}

// The middle paragraph(s) per variant (2026-12-09): the standard
// invite asks her to join; the second-referral variant explains
// why she is hearing from us again; the waitlisted variant never
// tells someone already on the list to join it (failure class D2).
function inviteMiddle({ lang, variant }) {
    const es = lang === 'es'
    if (variant === 'second') {
        return [es
            ? 'Te escribimos cuando llegó la primera recomendación. Te escribimos de nuevo porque las palabras de cada familia forman parte de cómo revisamos las solicitudes, y no queríamos que esta recomendación pasara sin que supieras que está aquí.'
            : "We wrote to you when the first referral arrived. We are writing again because each family's words are part of how we review applications, and we did not want this referral to pass without you knowing it is here."]
    }
    if (variant === 'waitlisted') {
        return [es
            ? 'Ya estás en la lista de espera de Opeari, así que no hay nada nuevo a lo que unirte: hemos vinculado esta recomendación a tu solicitud y formará parte de cómo la revisamos. Te contactaremos cuando se abra tu lugar.'
            : "You're already on the Opeari waitlist, so there is nothing new to join — we have attached this referral to your application, and it will be part of how we review it. We will be in touch when your spot opens."]
    }
    return []
}

function inviteJoinParagraph(lang) {
    return lang === 'es'
        ? 'Nadie te ha añadido automáticamente: unirte es tu decisión. Si quieres, entra en la lista de espera y revisaremos tu solicitud en persona, como hacemos con cada miembro nuevo.'
        : "You haven't been added automatically — joining is your choice. If you'd like, join the waitlist and we'll review your application personally, as we do every new member."
}

function notifyEmailHtml({ nannyFirst, referrerLabel, tags, lang, siteUrl, hasNote, variant }) {
    const es = lang === 'es'
    const hasTags = tags.length > 0
    const tagChips = tags.map(t =>
        `<span style="display: inline-block; background: #F0FAF4; border: 1px solid #8BD7C7; color: #1E6B4E; border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 600; margin: 0 6px 8px 0;">${escapeHtml(t)}</span>`
    ).join('')
    const intro = inviteIntro({ referrerLabel, lang, variant })
    const middle = inviteMiddle({ lang, variant })
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; padding: 40px 20px;">
    <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
        <div style="background: #1E6B4E; padding: 32px; text-align: center;">
            <h1 style="color: white; font-size: 24px; margin: 0; font-weight: 700;">${escapeHtml(inviteSubject(lang, variant))}</h1>
        </div>
        <div style="padding: 32px;">
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${es ? (nannyFirst ? `Hola, ${escapeHtml(nannyFirst)}:` : 'Hola:') : (nannyFirst ? `Hi ${escapeHtml(nannyFirst)},` : 'Hi,')}</p>
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${escapeHtml(intro)}${hasTags ? (es ? ' Esto es lo que destacó de ti:' : " Here's what they picked out about you:") : ''}
            </p>
            ${hasTags ? `<div style="margin: 0 0 16px;">${tagChips}</div>` : ''}
            ${middle.map(par => `<p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(par)}</p>`).join('')}
            ${hasNote ? `<p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 16px;">
                ${es
                    ? 'También escribió unas palabras sobre su experiencia contigo. Podrás leer la recomendación completa dentro de Opeari si decides unirte.'
                    : "They also wrote a few words about their experience with you. You'll be able to read the full referral inside Opeari if you choose to join."}
            </p>` : ''}
            ${variant !== 'waitlisted' ? `
            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 24px;">
                ${escapeHtml(inviteJoinParagraph(lang))}
            </p>
            <div style="text-align: center; margin: 0 0 24px;">
                <a href="${siteUrl}/waitlist" style="display: inline-block; background: #1E6B4E; color: white; font-weight: 700; font-size: 16px; padding: 14px 28px; border-radius: 12px; text-decoration: none;">${es ? 'Unirme a la lista de espera' : 'Join the waitlist'}</a>
            </div>` : ''}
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

function notifyEmailText({ nannyFirst, referrerLabel, tags, lang, siteUrl, hasNote, variant }) {
    const es = lang === 'es'
    const hasTags = tags.length > 0
    const intro = inviteIntro({ referrerLabel, lang, variant })
    const middle = inviteMiddle({ lang, variant })
    const lines = [
        es ? (nannyFirst ? `Hola, ${nannyFirst}:` : 'Hola:') : (nannyFirst ? `Hi ${nannyFirst},` : 'Hi,'),
        '',
        `${intro}${hasTags ? (es ? ' Esto es lo que destacó de ti:' : " Here's what they picked out about you:") : ''}`,
        ...(hasTags ? ['', ...tags.map(t => `• ${t}`)] : []),
        ...(middle.length ? ['', ...middle] : []),
        ...(hasNote ? [
            '',
            es
                ? 'También escribió unas palabras sobre su experiencia contigo. Podrás leer la recomendación completa dentro de Opeari si decides unirte.'
                : "They also wrote a few words about their experience with you. You'll be able to read the full referral inside Opeari if you choose to join.",
        ] : []),
        ...(variant !== 'waitlisted' ? [
            '',
            inviteJoinParagraph(lang),
            '',
            `${siteUrl}/waitlist`,
        ] : []),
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
//
// v2 (2026-12-09, from the approved draft
// referral-referrer-thankyou-DRAFT-2026-12-09.html): the copy now
// says plainly that her words help the caregiver get approved —
// the referral travels with the application and is part of how
// we decide — and renders in the canonical branded shell. One
// factual clause adapts to what actually happened to the invite
// (sent / already waitlisted / already a member / phone-only),
// so the email never claims a send that did not happen — the
// kickoff build's discipline. A successful send is stamped
// (referrer_emailed_at) at the call site.
function referrerEmailSubject(nannyName, lang) {
    return lang === 'es'
        ? `Gracias por recomendar a ${nannyName}`
        : `Thank you for referring ${nannyName}`
}

function referrerOutcomeSentence({ nannyFirst, lang, inviteOutcome }) {
    const es = lang === 'es'
    if (es) {
        switch (inviteOutcome) {
            case 'attached': return `${nannyFirst} ya está en nuestra lista de espera, así que tu recomendación quedó vinculada a su solicitud: cuando llegue a revisión, lo que compartiste estará junto a ella.`
            case 'member': return `${nannyFirst} ya forma parte de Opeari, y tu recomendación quedó guardada con nuestro equipo: cuenta por completo.`
            case 'none': return `Contactaremos a ${nannyFirst} con la invitación, y cuando su solicitud llegue a revisión, lo que compartiste estará junto a ella.`
            default: return `Enviamos a ${nannyFirst} una invitación para unirse a la lista de espera, y cuando su solicitud llegue a revisión, lo que compartiste estará junto a ella.`
        }
    }
    switch (inviteOutcome) {
        case 'attached': return `${nannyFirst} is already on our waitlist, so your referral is now attached to their application — when it comes up for review, what you shared will be right there with it.`
        case 'member': return `${nannyFirst} is already part of Opeari, and your referral is on file with our team — it counts in full.`
        case 'none': return `We will reach out to ${nannyFirst} with the invitation, and when their application comes up for review, what you shared will be right there with it.`
        default: return `We have sent ${nannyFirst} an invitation to join the waitlist, and when their application comes up for review, what you shared will be right there with it.`
    }
}

function referrerEmailHtml({ referrerFirst, nannyName, nannyFirst, lang, siteUrl, joinedWaitlist, inviteOutcome }) {
    const es = lang === 'es'
    const outcome = referrerOutcomeSentence({ nannyFirst, lang, inviteOutcome })
    const paras = es ? [
        `Hola, ${escapeHtml(referrerFirst)}:`,
        `Gracias por recomendar a ${escapeHtml(nannyName)} a Opeari. Una recomendación de una familia que conoce su trabajo significa mucho aquí: es exactamente así como crece nuestra comunidad.`,
        `<strong>Tus palabras ayudan en la aprobación de ${escapeHtml(nannyFirst)}.</strong> Revisamos cada solicitud de cuidadores a mano, y tu recomendación viaja con la suya: es parte de cómo decidimos. ${escapeHtml(outcome)}`,
        'Cómo aparece tu nombre junto a tu recomendación es exactamente lo que elegiste en el formulario, ni más ni menos.',
    ] : [
        `Hi ${escapeHtml(referrerFirst)},`,
        `Thank you for referring ${escapeHtml(nannyName)} to Opeari. A referral from a family who knows their work means a great deal here — it is exactly how our village grows.`,
        `<strong>Your words help ${escapeHtml(nannyFirst)} get approved.</strong> We review every caregiver application by hand, and your referral travels with theirs: it is part of how we decide. ${escapeHtml(outcome)}`,
        'How your name appears alongside your referral is exactly what you chose on the form — nothing more, nothing less.',
    ]
    const joinedLine = es
        ? 'También estás en la lista de espera: revisamos personalmente a cada miembro nuevo y te escribiremos cuando se abra tu lugar.'
        : "You're on the waitlist too — we review every new member personally, and we'll email you when your spot opens."
    const invitePara = es
        ? 'Y si tu propia familia alguna vez necesita una mano — una noche de salida, un día de respaldo, un par de manos extra — nos encantaría devolverte el favor. Opeari crece familia a familia en el South Bay, y la misma red de confianza también funciona para ti:'
        : 'And if your own family ever needs a hand — a date night, a backup day, an extra set of hands — we would love to return the favor. Opeari is growing family by family in the South Bay, and the same trusted network works for you:'
    const closing = es
        ? 'Gracias por ayudar a una excelente persona cuidadora a encontrar su comunidad, y por formar parte de la nuestra.'
        : 'Thank you for helping a great caregiver find their village — and for being part of ours.'
    return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3efe9;padding:24px 0;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFAF5;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:#1E6B4E;padding:28px 36px;">
<div style="color:#ffffff;font-size:26px;font-weight:bold;">Hello from Opeari</div>
</td></tr>
<tr><td style="padding:32px 36px;color:#2b2b2b;font-size:16px;line-height:1.55;">
${paras.map(par => `<p style="margin:0 0 16px;">${par}</p>`).join('\n')}
${joinedWaitlist ? `<p style="margin:0 0 16px;">${escapeHtml(joinedLine)}</p>` : `
<p style="margin:0 0 16px;">${escapeHtml(invitePara)}</p>
<p style="margin:24px 0;text-align:center;">
<a href="${siteUrl}/waitlist" style="background:#1E6B4E;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 32px;border-radius:10px;display:inline-block;">${es ? 'Únete a la lista de espera' : 'Join the waitlist'}</a>
</p>`}
<p style="margin:0 0 16px;">${escapeHtml(closing)}</p>
<p style="margin:0;">${es ? 'Con aprecio,<br/>El equipo de Opeari' : 'Warmly,<br/>The Opeari team'}</p>
</td></tr>
</table>
</td></tr>
</table>
    `
}

function referrerEmailText({ referrerFirst, nannyName, nannyFirst, lang, siteUrl, joinedWaitlist, inviteOutcome }) {
    const es = lang === 'es'
    const outcome = referrerOutcomeSentence({ nannyFirst, lang, inviteOutcome })
    const lines = es ? [
        `Hola, ${referrerFirst}:`,
        '',
        `Gracias por recomendar a ${nannyName} a Opeari. Una recomendación de una familia que conoce su trabajo significa mucho aquí: es exactamente así como crece nuestra comunidad.`,
        '',
        `Tus palabras ayudan en la aprobación de ${nannyFirst}. Revisamos cada solicitud de cuidadores a mano, y tu recomendación viaja con la suya: es parte de cómo decidimos. ${outcome}`,
        '',
        'Cómo aparece tu nombre junto a tu recomendación es exactamente lo que elegiste en el formulario, ni más ni menos.',
        '',
        ...(joinedWaitlist ? [
            'También estás en la lista de espera: revisamos personalmente a cada miembro nuevo y te escribiremos cuando se abra tu lugar.',
            '',
        ] : [
            'Y si tu propia familia alguna vez necesita una mano — una noche de salida, un día de respaldo, un par de manos extra — nos encantaría devolverte el favor. Opeari crece familia a familia en el South Bay, y la misma red de confianza también funciona para ti:',
            `${siteUrl}/waitlist`,
            '',
        ]),
        'Gracias por ayudar a una excelente persona cuidadora a encontrar su comunidad, y por formar parte de la nuestra.',
        '',
        'Con aprecio,',
        'El equipo de Opeari',
    ] : [
        `Hi ${referrerFirst},`,
        '',
        `Thank you for referring ${nannyName} to Opeari. A referral from a family who knows their work means a great deal here — it is exactly how our village grows.`,
        '',
        `Your words help ${nannyFirst} get approved. We review every caregiver application by hand, and your referral travels with theirs: it is part of how we decide. ${outcome}`,
        '',
        'How your name appears alongside your referral is exactly what you chose on the form — nothing more, nothing less.',
        '',
        ...(joinedWaitlist ? [
            "You're on the waitlist too — we review every new member personally, and we'll email you when your spot opens.",
            '',
        ] : [
            'And if your own family ever needs a hand — a date night, a backup day, an extra set of hands — we would love to return the favor. Opeari is growing family by family in the South Bay, and the same trusted network works for you:',
            `${siteUrl}/waitlist`,
            '',
        ]),
        'Thank you for helping a great caregiver find their village — and for being part of ours.',
        '',
        'Warmly,',
        'The Opeari team',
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

    // The referrer's email is REQUIRED (2026-12-09 — it was
    // optional until today, and a referrer who skipped it heard
    // nothing back, ever: no thank-you is possible without an
    // address. Karen Mullen's referral is the case on record).
    // The form enforces the same rule; a filled email must be a
    // real one either way.
    const referrerEmailOk = referrerEmail !== '' && EMAIL_RE.test(referrerEmail)

    // Quick-door validation: the core is her name, at least one
    // reachable contact, and the referrer's name. Phone and email
    // are separate fields; a filled field must be valid on its own
    // (a malformed email never silently counts as a phone, and a
    // malformed phone is rejected even beside a valid email).
    // Duration, ages, tags, and the note are optional — a present
    // duration must still be a real key, and the note keeps its
    // 600-char cap (cleanStr above).
    // An extension ("5550142200 x42", the waitlist's stored shape)
    // is not more digits of the number: the 7-15 check is on the
    // main number alone, and the extension is kept, not rejected
    // for containing an x.
    const nannyPhoneDigits = nannyPhone.replace(/\s*x\d+$/i, '').replace(/\D/g, '')
    const nannyPhoneOk = /^[+()\-.\s\d]+(?:\s*x\d{1,6})?$/i.test(nannyPhone)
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

        // Duplicate pair (2026-12-09, D4): the same referrer
        // referring the same caregiver again while a live referral
        // for the pair stands is a duplicate, not a second
        // referral — quiet success, nothing written, nothing sent
        // (no second invite, no second thank-you). Both addresses
        // are stored lowercased, so the equality is exact.
        if (referrerEmail && nannyEmail) {
            const { count: dupPair, error: dupErr } = await supabase
                .from('pending_referrals').select('id', { count: 'exact', head: true })
                .eq('referrer_email', referrerEmail).eq('nanny_email', nannyEmail)
                .in('status', ['pending', 'attached'])
            if (dupErr) console.error('submit-referral: duplicate-pair check failed (submission proceeds):', dupErr)
            if ((dupPair ?? 0) > 0) {
                console.log('submit-referral: duplicate referrer+caregiver pair — quiet success, nothing written.')
                return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) }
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

        // The notification email (2026-12-09 rework). The
        // referrer is named only as her attribution choice allows
        // (caregiverReferrerLabel), the written note never enters
        // the email (guard 2), and the variant follows her state:
        //   member     — already a member: NO invite at all (D5);
        //                the referral is stored, the skip logged,
        //                and the operator copy below still goes out.
        //   waitlisted — already on the waitlist (the reciprocal
        //                attach linked this referral at insert):
        //                the attached variant, never "join the
        //                waitlist" (D2).
        //   second     — a prior live referral already emailed her:
        //                the "another family referred you" variant
        //                instead of a duplicate invite (D1).
        //   standard   — the original invite.
        // inviteOutcome records what happened for the referrer
        // thank-you below, so it never claims a send that did not
        // happen. A mail failure never strands the referral: the
        // row stands, Breada can follow up by hand. A phone-only
        // referral has no inbox to send to: the operator copy
        // (which carries the phone) is the reach path.
        const resendApiKey = process.env.RESEND_API_KEY
        let inviteOutcome = 'none'
        if (!nannyEmail) {
            console.log('submit-referral: phone-only referral stored — no nanny notification email (no email given); operator copy carries the phone.')
        } else {
            // Re-read the stored row: the reciprocal-attach trigger
            // may already have linked it to her waitlist row.
            // (supabase-js returns errors rather than throwing, so
            // each lookup checks its error explicitly — a silent
            // fallback once hid a failed count here.)
            let attachedToWaitlist = false
            try {
                const { data: storedRow, error: storedErr } = await supabase
                    .from('pending_referrals')
                    .select('status, waitlist_id')
                    .eq('id', inserted.id)
                    .maybeSingle()
                if (storedErr) console.error('submit-referral: stored-row re-read failed (standard invite fallback):', storedErr)
                attachedToWaitlist = !!storedRow && storedRow.status === 'attached' && !!storedRow.waitlist_id
            } catch (e) { console.error('submit-referral: stored-row re-read threw (standard invite fallback):', e) }

            let nannyIsMember = false
            try {
                const { data: nannyMember, error: memberErr } = await supabase
                    .from('members').select('id').ilike('email', nannyEmail).limit(1)
                if (memberErr) console.error('submit-referral: member lookup failed (invite proceeds):', memberErr)
                nannyIsMember = !!nannyMember && nannyMember.length > 0
            } catch (e) { console.error('submit-referral: member lookup threw (invite proceeds):', e) }

            if (nannyIsMember) {
                inviteOutcome = 'member'
                console.log('submit-referral: referred caregiver is already a member — invite skipped (referral stored; operator copy still sent).')
            } else if (!resendApiKey) {
                console.error('submit-referral: RESEND_API_KEY missing — referral stored, no email sent.')
            } else {
                let priorVouches = 0
                try {
                    // Two attempts: a transient fetch failure here
                    // (observed against staging as UND_ERR_SOCKET)
                    // must not silently demote a second vouch to a
                    // duplicate-looking standard invite. The error
                    // is returned, not thrown, so it is checked
                    // explicitly on each attempt.
                    for (let attempt = 1; attempt <= 2; attempt++) {
                        const { count, error: priorErr } = await supabase
                            .from('pending_referrals').select('id', { count: 'exact', head: true })
                            .eq('nanny_email', nannyEmail).neq('id', inserted.id)
                            .in('status', ['pending', 'attached', 'converted'])
                            .not('emailed_at', 'is', null)
                        if (!priorErr) { priorVouches = count ?? 0; break }
                        console.error(`submit-referral: prior-vouch count failed (attempt ${attempt})${attempt === 2 ? ' — standard invite fallback' : ' — retrying'}:`, priorErr)
                    }
                } catch (e) { console.error('submit-referral: prior-vouch count threw (standard invite fallback):', e) }
                const variant = attachedToWaitlist ? 'waitlisted' : (priorVouches > 0 ? 'second' : 'standard')
                try {
                    const resend = new Resend(resendApiKey)
                    const mail = {
                        nannyFirst: nannyName.split(/\s+/)[0],
                        referrerLabel: caregiverReferrerLabel(referrerName, attributionChoice),
                        tags: strengthTags.map(t => TAG_LABELS[lang][t]),
                        lang,
                        siteUrl,
                        hasNote: note.length > 0,
                        variant
                    }
                    const { error: mailError } = await resend.emails.send({
                        from: 'Opeari Support <support@opeari.com>',
                        replyTo: 'support@opeari.com',
                        to: [nannyEmail],
                        subject: inviteSubject(lang, variant),
                        html: notifyEmailHtml(mail),
                        text: notifyEmailText(mail)
                    })
                    if (mailError) {
                        console.error('submit-referral: notification email FAILED:', mailError)
                    } else {
                        inviteOutcome = variant === 'waitlisted' ? 'attached' : 'sent'
                        await supabase.from('pending_referrals')
                            .update({ emailed_at: new Date().toISOString() })
                            .eq('id', inserted.id)
                    }
                } catch (mailErr) {
                    console.error('submit-referral: notification email threw (referral still stored):', mailErr)
                }
            }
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
                const refMail = {
                    referrerFirst: referrerName.split(/\s+/)[0],
                    nannyName,
                    nannyFirst: nannyName.split(/\s+/)[0],
                    lang,
                    siteUrl,
                    joinedWaitlist: joinWaitlist,
                    inviteOutcome
                }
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
                } else {
                    // The delivery stamp (2026-12-09): the send is
                    // now provable from data, like every other send
                    // in this lifecycle. Failure-isolated — the
                    // email already went out; a failed stamp logs.
                    try {
                        const { error: stampError } = await supabase.from('pending_referrals')
                            .update({ referrer_emailed_at: new Date().toISOString() })
                            .eq('id', inserted.id)
                        if (stampError) console.error('submit-referral: referrer_emailed_at stamp failed (thank-you still sent):', stampError)
                    } catch (stampErr) {
                        console.error('submit-referral: referrer_emailed_at stamp threw (thank-you still sent):', stampErr)
                    }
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
        // logged.
        // (2026-12-09, D6): a row created here now also receives
        // the STANDARD waitlist confirmation, like any other
        // signup — before, the row was created server-side and the
        // confirmation (which must be claimed against a fresh row
        // by a browser call) could never fire for it, so the
        // thank-you's joined-waitlist line silently substituted.
        // The confirmation function still owns the claim: this
        // call only asks, immediately, while the row is fresh.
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
                    } else if (!wlError) {
                        // The standard confirmation for the new row.
                        // Failure-isolated: her thank-you above
                        // already told her she is on the list.
                        try {
                            const { count: wlCount } = await supabase
                                .from('waitlist').select('id', { count: 'exact', head: true })
                            const confRes = await fetch(`${siteUrl}/.netlify/functions/send-waitlist-confirmation`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    email: referrerEmail,
                                    firstName: parts[0] || referrerName,
                                    lastName: parts.slice(1).join(' ') || '',
                                    userType: 'Family',
                                    language: lang,
                                    position: wlCount ?? undefined,
                                    referralSource: 'Referred a nanny',
                                    referralName: nannyName
                                })
                            })
                            if (!confRes.ok) {
                                console.error(`submit-referral: waitlist confirmation for opt-in row returned ${confRes.status} (referral + row still stored).`)
                            }
                        } catch (confErr) {
                            console.error('submit-referral: waitlist confirmation call threw (referral + row still stored):', confErr)
                        }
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
