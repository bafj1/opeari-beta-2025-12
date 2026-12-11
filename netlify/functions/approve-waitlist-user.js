import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { randomInt } from 'node:crypto'

// Build #1 (2026-12-01): the approval-flow rebuild. Approving a
// waitlist row now CREATES the account, server-side — the Khamarie
// rescue of Nov 29, productized — instead of emailing an invite
// link through the vendor's broken link path (SU-574355: the old
// version of this function generated an invite/magic link that
// could never verify, and created nothing).
//
// What an approval does now, in order:
//   1. Writes the member_approvals row (Build #1 migration §1) —
//      the gate's record that this person may hold a member row.
//   2. Creates the auth user via the Auth Admin API with a CSPRNG
//      temporary password (or finds the existing auth user).
//   3. Creates the member row, consent-stamped at the current
//      versions (mirroring src/lib/auth/ensureMemberRow.ts).
//   4. Marks the waitlist row approved.
//   5. Sends the welcome email through Opeari's own Resend pipe:
//      the temporary password and the sign-in link (see the
//      welcome-copy comment below for the current design).
//
// IDEMPOTENT, deliberately: approving twice never creates a second
// account and never resets a password the person already changed.
//   - Member row already exists        -> state 'already_member',
//                                         nothing written, no email.
//   - Auth user exists, never signed in -> member + approval are
//                                         created and a temporary
//                                         password is set (any
//                                         password on that account
//                                         came from a generated
//                                         link, never from them).
//   - Auth user exists, HAS signed in   -> member + approval are
//                                         created; the password is
//                                         NOT touched; the welcome
//                                         email points them at the
//                                         password they chose (and
//                                         the reset flow if lost).
//                                         state 'welcomed_existing_account'.
//
// Gating follows the admin page's existing convention: the page
// sends x-admin-secret, checked against NETLIFY_ADMIN_SECRET, and
// every data write runs on the service role. Config problems fail
// loud (500) before anything is written, like the other functions.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

// Consent versions — keep in sync with TOS_VERSION /
// PRIVACY_VERSION in src/lib/auth/ensureMemberRow.ts.
const TOS_VERSION = '2026-11-28'
const PRIVACY_VERSION = '2026-01-01'

const PASSWORD_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

function temporaryPassword() {
    let out = ''
    for (let i = 0; i < 20; i++) {
        out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]
    }
    return out
}

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
}

async function findAuthUserByEmail(supabase, email) {
    // The Auth Admin API has no by-email lookup; page through the
    // user list (the project is small; 1000/page) and match exactly,
    // case-insensitively — the same lookup the reset runbook does.
    let page = 1
    for (;;) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 })
        if (error) throw error
        const users = data?.users || []
        const hit = users.find(u => (u.email || '').toLowerCase() === email)
        if (hit) return hit
        if (users.length < 1000) return null
        page += 1
    }
}

// Refer a caretaker (2026-12-05): the canonical kinds of care a
// referral can name (migration 20261205030000), in the order they
// take precedence when one becomes the profile's primary type.
// Taxonomy refined the same day: the form's original combined
// childcare chip split into 'babysitting' and 'nanny', and
// 'birth_doula' joined the doula kinds.
const CARETAKER_SERVICE_KEYS = ['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care']
const CARETAKER_SERVICE_ORDER = ['birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care']
// The childcare family: kinds that belong to the profile's
// 'childcare' service_type. They never overwrite service_type;
// their granularity is preserved in service_interests instead.
// 'live_in_nanny' joined the family 2026-12-05 (a regular
// household employment arrangement, not the J-1 au pair program).
const CARETAKER_CHILDCARE_KEYS = ['babysitting', 'nanny', 'live_in_nanny']

// Carry a converted referral's kinds of care into the caregiver's
// profile, using the fields that already exist
// (caregiver_profiles.service_type from 20261205020000 and
// service_interests from 20261205000100 — no new profile fields).
// The mapping: the first non-childcare kind, in canonical order,
// becomes service_type when no childcare-family kind was also
// named; every further kind lands in service_interests. When a
// childcare-family kind was named, 'childcare' stays the primary
// and all other kinds are interests — and the childcare-family
// kinds themselves are union-merged into service_interests too,
// so "babysitting" vs "nanny" is never lost.
// One edge: if the profile already carries a different
// non-childcare kind the caregiver set for herself, the primary
// is never written over it — it is demoted into service_interests
// instead, so no referred kind is ever dropped (LE-8).
// Garnish discipline, like everything in the conversion path: any
// failure logs and the approval stands.
async function applyCaretakerServices(supabase, memberId, services) {
    try {
        const selected = new Set((services || []).filter(s => CARETAKER_SERVICE_KEYS.includes(s)))
        if (selected.size === 0) return
        const childcareKinds = CARETAKER_CHILDCARE_KEYS.filter(k => selected.has(k))
        const nonChildcare = CARETAKER_SERVICE_ORDER.filter(k => selected.has(k))
        const hasChildcare = childcareKinds.length > 0
        const primary = hasChildcare ? null : (nonChildcare[0] || null)
        const extra = [...childcareKinds, ...(hasChildcare ? nonChildcare : nonChildcare.slice(1))]

        const { data: profile } = await supabase
            .from('caregiver_profiles')
            .select('id, service_type, service_interests')
            .eq('user_id', memberId)
            .maybeSingle()
        if (profile) {
            const interests = [...(profile.service_interests || []), ...extra]
            const update = {}
            // Only lift the primary off the childcare default —
            // never overwrite a kind the caregiver set for herself.
            if (primary && (!profile.service_type || profile.service_type === 'childcare')) {
                update.service_type = primary
            } else if (primary) {
                // The profile already carries a different kind the
                // caregiver set for herself, so the primary cannot
                // land in service_type. Demote it into
                // service_interests instead of dropping it — the
                // referred kind survives on the profile either way.
                interests.push(primary)
            }
            update.service_interests = [...new Set(interests)]
            const { error } = await supabase
                .from('caregiver_profiles')
                .update(update)
                .eq('id', profile.id)
            if (error) console.error('approve-waitlist-user: caretaker services carry-over failed (non-fatal):', error)
        } else {
            // No profile row yet — approval runs before onboarding
            // creates one. Seed the row with just the service facts;
            // onboarding's upsert (onConflict user_id) fills in the
            // rest without touching these two columns.
            const { error } = await supabase
                .from('caregiver_profiles')
                .insert({
                    user_id: memberId,
                    service_type: primary || 'childcare',
                    service_interests: extra
                })
            if (error && error.code !== '23505') {
                console.error('approve-waitlist-user: caretaker services seed failed (non-fatal):', error)
            }
        }
    } catch (err) {
        console.error('approve-waitlist-user: caretaker services carry-over threw (non-fatal):', err)
    }
}

// Batch 4 (2026-12-02): convert attached link referrals for a
// newly approved caregiver. A referral submitted through the public
// link sat PENDING (invisible everywhere) until this moment; now
// that she is approved, it becomes what it always was: an
// endorsement from the family she cared for — visible per the
// referrer's share consent — plus, when the referrer is herself a
// member, the in-app ledger row that feeds the "Referred by" line.
// Garnish discipline throughout: any failure logs and the approval
// stands; a referral problem never blocks a member's welcome.
async function convertPendingReferrals(supabase, { waitlistId, memberId, nannyEmail }) {
    try {
        let { data: referrals } = await supabase
            .from('pending_referrals')
            .select('*')
            .eq('waitlist_id', waitlistId)
            .eq('status', 'attached')
        if (!referrals || referrals.length === 0) {
            // Fallback: the attach trigger normally beats us here,
            // but a referral submitted after she applied (or before
            // the migration) can still be pending — match by email.
            const { data: byEmail } = await supabase
                .from('pending_referrals')
                .select('*')
                .eq('status', 'pending')
                .ilike('nanny_email', nannyEmail)
            referrals = byEmail || []
        }
        const allServices = []
        for (const pr of referrals) {
            // Refer a caretaker (2026-12-05): collect the kinds of
            // care across every converted referral — they carry
            // into the profile once the loop is done. Absent on a
            // pre-migration row; the guard reads that as none.
            if (Array.isArray(pr.caretaker_services)) allServices.push(...pr.caretaker_services)
            try {
                let referrerMemberId = pr.referrer_member_id || null
                if (!referrerMemberId && pr.referrer_email) {
                    const { data: refMember } = await supabase
                        .from('members').select('id').ilike('email', pr.referrer_email).maybeSingle()
                    referrerMemberId = refMember?.id || null
                }
                const { data: endorsement, error: endorseError } = await supabase
                    .from('endorsements')
                    .insert({
                        endorser_id: referrerMemberId,
                        author_id: referrerMemberId,
                        endorser_name: pr.referrer_name,
                        recipient_id: memberId,
                        recipient_email: nannyEmail,
                        text: pr.note,
                        relationship: ['Family she cared for'],
                        // Profile offerings (2026-12-05): the kinds
                        // of care this referral names ride INTO the
                        // endorsement — they are what the endorsement
                        // is FOR, and the profile's "Care I offer"
                        // row reads them from endorsements.services
                        // (migration 20261205050000). Before this,
                        // the conversion held caretaker_services in
                        // hand and wrote it only to the caregiver's
                        // own profile fields — a claim, where the
                        // display rule needs proof. Validated
                        // against the same canonical list
                        // applyCaretakerServices uses; absent on a
                        // pre-migration row reads as unspecified
                        // (childcare, the historical default).
                        services: Array.isArray(pr.caretaker_services)
                            ? pr.caretaker_services.filter(s => CARETAKER_SERVICE_KEYS.includes(s))
                            : [],
                        source: 'referral_link',
                        is_visible: pr.share_consent === true
                    })
                    .select('id')
                    .single()
                if (endorseError) {
                    console.error('approve-waitlist-user: referral endorsement failed (non-fatal):', endorseError)
                }
                // Attribution stamp (2026-12-07, Referral System
                // Phase 1): the family's display choice rides into
                // the endorsement so the profile card renders her
                // under the label she chose. A separate update,
                // never the insert — a deploy ahead of migration
                // 20261207030000 must not lose the endorsement over
                // a garnish column (the submit function's
                // caretaker_services pattern). Absent or invalid on
                // a pre-choice row reads as NULL: the card renders
                // those as before.
                if (!endorseError && endorsement) {
                    try {
                        const choice = ['first_name_initial', 'initials', 'anonymous', 'private'].includes(pr.attribution_choice)
                            ? pr.attribution_choice
                            : null
                        if (choice) {
                            const { error: attrError } = await supabase
                                .from('endorsements')
                                .update({ attribution_choice: choice })
                                .eq('id', endorsement.id)
                            if (attrError) console.error('approve-waitlist-user: attribution stamp failed (non-fatal):', attrError)
                        }
                    } catch (attrErr) {
                        console.error('approve-waitlist-user: attribution stamp threw (non-fatal):', attrErr)
                    }
                }
                if (referrerMemberId) {
                    const { error: refError } = await supabase
                        .from('caregiver_referrals')
                        .insert({
                            caregiver_id: memberId,
                            referrer_id: referrerMemberId,
                            relationship: 'Family she cared for',
                            note: pr.note
                        })
                    if (refError && refError.code !== '23505') {
                        console.error('approve-waitlist-user: referral ledger row failed (non-fatal):', refError)
                    }
                }
                await supabase
                    .from('pending_referrals')
                    .update({
                        status: 'converted',
                        caregiver_member_id: memberId,
                        endorsement_id: endorsement?.id || null,
                        referrer_member_id: referrerMemberId
                    })
                    .eq('id', pr.id)
            } catch (oneErr) {
                console.error('approve-waitlist-user: one referral conversion failed (non-fatal):', oneErr)
            }
        }
        if (allServices.length > 0) {
            await applyCaretakerServices(supabase, memberId, allServices)
        }
    } catch (convErr) {
        console.error('approve-waitlist-user: referral conversion failed (non-fatal):', convErr)
    }
}

// Service interests (2026-12-05): the hands a person raised on
// the waitlist form ("What else would you use Opeari for?") become
// the pre-selected "I Also Offer" chips on their caregiver
// profile when they are approved — the waitlist row is the
// source, the profile editor is where they change them afterward.
// Garnish discipline, like everything else in this function:
// filling only — a profile that already carries selections keeps
// them (the member's own edits always win), and any failure logs
// while the approval stands.
const SERVICE_INTEREST_VALUES = ['pet_care', 'birth_doula', 'postpartum_doula', 'night_nurse', 'live_in_nanny']

async function seedServiceInterests(supabase, { memberId, interests }) {
    if (!interests || interests.length === 0) return
    try {
        const { data: profile } = await supabase
            .from('caregiver_profiles')
            .select('id, service_interests')
            .eq('user_id', memberId)
            .maybeSingle()
        if (profile) {
            if ((profile.service_interests || []).length === 0) {
                const { error } = await supabase
                    .from('caregiver_profiles')
                    .update({ service_interests: interests })
                    .eq('id', profile.id)
                if (error) console.error('approve-waitlist-user: service-interest seed update failed (non-fatal):', error)
            }
        } else {
            const { error } = await supabase
                .from('caregiver_profiles')
                .insert({ user_id: memberId, service_interests: interests })
            if (error) console.error('approve-waitlist-user: service-interest seed insert failed (non-fatal):', error)
        }
    } catch (seedErr) {
        console.error('approve-waitlist-user: service-interest seed failed (non-fatal):', seedErr)
    }
}

// Build #9: the welcome renders in the language the person chose
// on the waitlist form (waitlist.preferred_language) — for a
// Spanish-first caregiver this email is their first contact with
// Opeari, and an English wall here would strand exactly the person
// the approval exists to welcome. Spanish copy is written in-house,
// neutral Latin American Spanish, tú form, pending native review.
//
// Celebratory acceptance (2026-12-11, Breada/GPT): the locked
// email standard (mascot, warm white, mint/coral, Comfortaa/Inter,
// rounded) but visually distinct from the waitlist email — the
// existing pears-entering doorway artwork (design unaltered; an
// email-safe trimmed PNG, see email-mascot.js), a founding pill,
// and role-specific headlines. "Founding" is reserved for
// acceptance, so it belongs here and nowhere earlier. Light
// emojis in this welcome email only (2026-12-10). Works with
// images off: alt text, every word real text. No rates claim.
//
// Access truth, verified in code 2026-12-11: this function does
// not know or grant a standing tier (members.standing_tier
// defaults to 'concierge', the provisional tier; approval only
// ever stamps the standing SOURCE), caregiver discovery defaults
// off, and matching is personal/concierge. So the next steps
// promise only what everyone approved can do — set up a profile
// — and "we'll be in touch", never open browsing, guaranteed
// introductions, work, or availability.
//
// Password truth, verified in code 2026-12-10: approval stamps
// members.must_change_password, and AuthContext renders
// ForcePasswordChange instead of the app until the person chooses
// their own password. The CTA therefore goes to the real /login
// route (there is no unauthenticated profile deep link) and the
// copy says sign in first, then set up your profile.
function welcomeCopy({ lang = 'en', role = 'family' }) {
    const es = lang === 'es'
    const kind = role === 'caregiver' ? 'caregiver' : role === 'both' ? 'both' : 'family'
    if (es) {
        return {
            heading: kind === 'caregiver' ? '¡Ya estás dentro! Tu próximo capítulo empieza aquí.' : '¡Ya estás dentro! Te damos la bienvenida a la comunidad.',
            supporting: 'Eres una de nuestras primeras peras. Nos alegra mucho que formes parte de nuestra comunidad en crecimiento.',
            pill: kind === 'caregiver' ? 'Persona cuidadora fundadora ✨' : kind === 'both' ? 'Miembro fundador ✨' : 'Familia fundadora ✨',
            pearAlt: 'Las peras de Opeari entrando felices por la puerta de Opeari',
            reviewed: 'Revisamos personalmente a cada miembro nuevo, y tu cuenta está aprobada y lista.',
            tempIntro: 'Aquí tienes tu contraseña temporal:',
            tempSignIn: (url) => `Entra en ${url} con este correo y la contraseña temporal de arriba. Cuando entres, te pediremos que elijas tu propia contraseña enseguida.`,
            existing: (url) => `Ya tienes un acceso a Opeari de un paso anterior, así que entra en ${url} con la contraseña que elegiste. Si no la recuerdas, usa «¿Olvidaste tu contraseña?» en la página de inicio de sesión y te enviaremos una temporal.`,
            ctaNote: 'Primero iniciarás sesión; después podrás configurar tu perfil.',
            nextTitle: 'Tus próximos pasos',
            steps: kind === 'caregiver' ? [
                'Agrega tu experiencia, tu disponibilidad y tus preferencias.',
                'Tú eliges si apareces en las búsquedas: esa opción está desactivada hasta que la actives.',
                'Estamos creciendo de forma personal y cuidadosa; te escribiremos a medida que se abran los próximos pasos.',
            ] : kind === 'both' ? [
                'Configura tu perfil: tus hijos y tu hogar, y también tu experiencia y disponibilidad.',
                'Organiza el cuidado con personas que ya conoces y en las que confías, con Care Updates y un resumen escrito.',
                'Estamos creciendo de forma personal y cuidadosa; te escribiremos a medida que se abran los próximos pasos.',
            ] : [
                'Agrega a tus hijos, los detalles de tu hogar y tus preferencias de cuidado, todo en un solo lugar.',
                'Organiza el cuidado con personas cuidadoras que ya conoces y en las que confías, con Care Updates y un resumen escrito.',
                'Estamos creciendo de forma personal y cuidadosa; te escribiremos a medida que se abran los próximos pasos para tu familia.',
            ],
            beta: kind === 'caregiver'
                ? 'Todavía estamos en beta, así que ayudas a dar forma a Opeari desde el principio. Opeari es gratis durante la beta, y si algo cambia, nuestras personas cuidadoras fundadoras serán las primeras en saberlo.'
                : kind === 'both'
                    ? 'Todavía estamos en beta, así que ayudas a dar forma a Opeari desde el principio. Opeari es gratis durante la beta, y si algo cambia, nuestros miembros fundadores serán los primeros en saberlo.'
                    : 'Todavía estamos en beta, así que ayudas a dar forma a Opeari desde el principio. Opeari es gratis durante la beta, y si algo cambia, nuestras familias fundadoras serán las primeras en saberlo.',
            questions: 'Si tienes alguna pregunta, responde a este correo. Qué bueno que estés aquí.',
            signoff: 'Te damos la bienvenida a la comunidad 🌱',
            team: 'El equipo de Opeari',
            footer: 'Cada familia necesita una comunidad. Opeari construye la tuya.',
            signInButton: 'Configura tu perfil',
        }
    }
    return {
        heading: kind === 'caregiver' ? 'You’re in! Your next chapter starts here.' : 'You’re in! Welcome to the village.',
        supporting: 'You’re one of our first pears. We’re so excited to have you be part of our growing village.',
        pill: kind === 'caregiver' ? 'Founding caregiver ✨' : kind === 'both' ? 'Founding member ✨' : 'Founding family ✨',
        pearAlt: 'Opeari pears happily entering the Opeari door',
        reviewed: 'We personally review every new member, and your account is approved and ready to go.',
        tempIntro: 'Here is your temporary password:',
        tempSignIn: (url) => `Sign in at ${url} with this email address and the temporary password above. Once you’re in, we’ll ask you to choose your own password right away.`,
        existing: (url) => `You already have an Opeari login from an earlier step, so sign in at ${url} with the password you chose. If you don't remember it, use "Forgot your password?" on the sign-in page and we'll email you a temporary one.`,
        ctaNote: 'You’ll sign in first, then set up your profile.',
        nextTitle: 'Your next steps',
        steps: kind === 'caregiver' ? [
            'Add your experience, availability, and preferences.',
            'You choose whether you appear in search — discovery is off until you turn it on.',
            'We’re growing personally and carefully, and we’ll be in touch as next steps open up.',
        ] : kind === 'both' ? [
            'Set up your profile — your children and home, plus your experience and availability.',
            'Coordinate care with people you already know and trust, with Care Updates and a written summary.',
            'We’re growing personally and carefully, and we’ll be in touch as next steps open up.',
        ] : [
            'Add your children, home details, and care preferences, all in one place.',
            'Coordinate care with caregivers you already know and trust, with Care Updates and a written summary.',
            'We’re growing personally and carefully, and we’ll be in touch as next steps open up for your family.',
        ],
        beta: kind === 'caregiver'
            ? 'We’re still in beta, so you’re helping shape Opeari from the very beginning. Opeari is free during beta, and if anything changes down the road, our founding caregivers will hear from us first.'
            : kind === 'both'
                ? 'We’re still in beta, so you’re helping shape Opeari from the very beginning. Opeari is free during beta, and if anything changes down the road, our founding members will hear from us first.'
                : 'We’re still in beta, so you’re helping shape Opeari from the very beginning. Opeari is free during beta, and if anything changes down the road, our founding families will hear from us first.',
        questions: 'If you have any questions, just reply to this email. We’re glad you’re here.',
        signoff: 'Welcome to the village 🌱',
        team: 'The Opeari Team',
        footer: 'Every family needs a village. Opeari builds yours.',
        signInButton: 'Set up your profile',
    }
}

function welcomeEmailHtml({ firstName, siteUrl, tempPassword, lang = 'en', role = 'family' }) {
    const es = lang === 'es'
    const c = welcomeCopy({ lang, role })
    const greeting = es
        ? (firstName ? `Hola, ${escapeHtml(firstName)}:` : 'Hola:')
        : (firstName ? `Hi ${escapeHtml(firstName)},` : 'Hi,')
    const loginLink = `<a class="op-link" href="${escapeHtml(siteUrl)}/login" style="color: #1E6B4E; font-weight: 600;">${escapeHtml(siteUrl.replace(/^https?:\/\//, ''))}/login</a>`
    const p = 'color: #2F3E34; font-size: 16px; line-height: 1.65; margin: 0 0 16px;'
    const display = "font-family: 'Comfortaa', 'Trebuchet MS', 'Segoe UI', sans-serif;"
    const button = `
            <div style="text-align: center; margin: 4px 0 10px;">
                <a href="${escapeHtml(siteUrl)}/login" style="${display} display: inline-block; background: #1E6B4E; color: #FFFAF5; font-size: 17px; font-weight: 700; text-decoration: none; padding: 15px 32px; border-radius: 999px;">${c.signInButton}</a>
            </div>
            <p class="op-muted" style="color: #5A6E62; font-size: 13px; line-height: 1.55; margin: 0 0 24px; text-align: center;">${c.ctaNote}</p>`
    const steps = c.steps.map((step, i) => `
                <p class="op-text" style="color: #2F3E34; font-size: 15px; line-height: 1.6; margin: ${i ? '12px' : '0'} 0 0;"><span style="${display} display: inline-block; width: 24px; height: 24px; line-height: 24px; text-align: center; background: #8BD7C7; color: #1E6B4E; font-size: 13px; font-weight: 700; border-radius: 999px; margin-right: 8px;">${i + 1}</span>${step}</p>`).join('')
    const passwordBlock = tempPassword ? `
            <p class="op-text" style="${p}">${c.tempIntro}</p>
            <div class="op-mint" style="background: #EAF6F1; border: 2px dashed #8BD7C7; border-radius: 18px; padding: 20px; margin: 0 0 16px; text-align: center;">
                <p class="op-text" style="color: #2F3E34; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; margin: 0; font-family: monospace; overflow-wrap: anywhere;">${escapeHtml(tempPassword)}</p>
            </div>
            <p class="op-text" style="${p}">${c.tempSignIn(loginLink)}</p>${button}` : `
            <p class="op-text" style="${p}">${c.existing(loginLink)}</p>${button}`
    return `
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<style>
@import url('https://fonts.googleapis.com/css2?family=Comfortaa:wght@600;700&family=Inter:wght@400;600;700&display=swap');
@media (prefers-color-scheme: dark) {
  .op-bg { background: #17251D !important; }
  .op-card, .op-head { background: #22332A !important; }
  .op-text { color: #F2EDE3 !important; }
  .op-green { color: #8BD7C7 !important; }
  .op-muted { color: #C7D2C9 !important; }
  .op-mint { background: #2B4034 !important; }
  .op-coral { background: #4A3630 !important; color: #F8C3B3 !important; }
  .op-link { color: #8BD7C7 !important; }
  .op-foot { background: #1C2C23 !important; }
}
</style>
<div class="op-bg" style="font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #F3EDE3; padding: 28px 14px;">
    <div class="op-card" style="background: #FFFAF5; border: 1px solid #F8C3B3; border-radius: 28px; overflow: hidden;">
        <div style="height: 10px; background: #8BD7C7; font-size: 0; line-height: 0;">&nbsp;</div>
        <div class="op-head" style="background: #FFFAF5; padding: 24px 24px 4px; text-align: center;">
            <p class="op-coral" style="${display} display: inline-block; background: #FDEEE7; color: #1E6B4E; font-size: 13px; font-weight: 700; letter-spacing: 0.4px; line-height: 1.5; margin: 0; padding: 7px 16px; border: 1.5px solid #F8C3B3; border-radius: 999px;">${c.pill}</p>
            <img src="${escapeHtml(siteUrl)}/email/pears-entering.png" alt="${c.pearAlt}" width="360" height="239" style="display: block; margin: 14px auto 6px; width: 360px; max-width: 100%; height: auto; border: 0;">
            <h1 class="op-green" style="${display} color: #1E6B4E; font-size: 29px; line-height: 1.25; margin: 8px 0 0; font-weight: 700;">${c.heading}</h1>
            <p class="op-muted" style="color: #5A6E62; font-size: 16px; line-height: 1.6; margin: 12px 8px 0;">${c.supporting}</p>
        </div>
        <div style="padding: 24px 30px 32px;">
            <p class="op-text" style="${p}">${greeting}</p>
            <p class="op-text" style="${p}">${c.reviewed}</p>
            ${passwordBlock}
            <div class="op-mint" style="background: #EAF6F1; border-radius: 20px; padding: 20px 20px 22px; margin: 0 0 20px;">
                <p class="op-green" style="${display} color: #1E6B4E; font-size: 17px; font-weight: 700; margin: 0 0 14px;">${c.nextTitle}</p>
                ${steps}
            </div>
            <p class="op-text" style="${p}">${c.beta}</p>
            <p class="op-text" style="${p}">${c.questions}</p>
            <p class="op-text" style="color: #2F3E34; font-size: 16px; line-height: 1.65; margin: 22px 0 0;">${c.signoff}<br><span class="op-green" style="${display} color: #1E6B4E; font-weight: 700;">${c.team}</span></p>
        </div>
        <div class="op-foot" style="background: #EAF6F1; padding: 24px; text-align: center; border-top: 3px solid #F8C3B3;">
            <p class="op-green" style="${display} color: #1E6B4E; font-weight: 700; margin: 0; font-size: 16px;">Opeari</p>
            <p class="op-muted" style="color: #5A6E62; font-size: 12px; margin: 10px 0 0;">${c.footer}</p>
        </div>
    </div>
</div>
    `
}

function welcomeEmailText({ firstName, siteUrl, tempPassword, lang = 'en', role = 'family' }) {
    const es = lang === 'es'
    const c = welcomeCopy({ lang, role })
    const lines = [
        c.heading,
        '',
        c.supporting,
        '',
        es ? (firstName ? `Hola, ${firstName}:` : 'Hola:') : (firstName ? `Hi ${firstName},` : 'Hi,'),
        '',
        c.reviewed,
        '',
    ]
    if (tempPassword) {
        lines.push(c.tempIntro, '', tempPassword, '', c.tempSignIn(`${siteUrl}/login`), '')
    } else {
        lines.push(c.existing(`${siteUrl}/login`), '')
    }
    lines.push(`${c.signInButton}: ${siteUrl}/login`, c.ctaNote, '', c.nextTitle,
        ...c.steps.map((step, i) => `${i + 1}. ${step}`),
        '', c.beta, '', c.questions, '', c.signoff, c.team)
    return lines.join('\n')
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: 'Method not allowed' }
    }

    // Security check (the admin page's existing convention).
    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    const resendApiKey = process.env.RESEND_API_KEY
    if (!supabaseUrl || !supabaseServiceKey || !resendApiKey) {
        console.error('approve-waitlist-user: CONFIG ERROR — missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / RESEND_API_KEY')
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) }
    }
    const siteUrl = process.env.URL || 'https://opeari.com'

    let waitlistId
    try {
        waitlistId = JSON.parse(event.body || '{}').id
    } catch {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }
    }
    if (!waitlistId || typeof waitlistId !== 'string') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing waitlist id' }) }
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const resend = new Resend(resendApiKey)

        // The waitlist row is the source of truth for who is being
        // approved — never the request body.
        const { data: row, error: rowError } = await supabase
            .from('waitlist')
            .select('id, email, first_name, last_name, zip_code, role, phone, status')
            .eq('id', waitlistId)
            .maybeSingle()

        // Build #6: the row's referral fact, read separately and
        // tolerated-missing — approval must work identically on a
        // database where the Build #6 columns have not landed yet.
        let referrerMemberId = null
        let referrerWaitlistId = null
        try {
            const { data: refRow } = await supabase
                .from('waitlist')
                .select('referrer_member_id, referrer_waitlist_id')
                .eq('id', waitlistId)
                .maybeSingle()
            referrerMemberId = refRow?.referrer_member_id ?? null
            referrerWaitlistId = refRow?.referrer_waitlist_id ?? null
        } catch { /* pre-Build-#6 database: no referral columns yet */ }

        // Two-way referrals (2026-12-09): the caregiver-vouch
        // marker, read the same tolerated way. Only a signup that
        // arrived through a caregiver's family-referral link
        // carries referrer_attribution_choice — the column exists
        // solely for that flow, whose mint already gated the
        // referrer to a caregiver WITH standing. When it is set,
        // approval stamps the new family's standing source below.
        let referrerAttributionChoice = null
        try {
            const { data: vouchRow } = await supabase
                .from('waitlist')
                .select('referrer_attribution_choice')
                .eq('id', waitlistId)
                .maybeSingle()
            if (['first_name_initial', 'initials', 'anonymous', 'private'].includes(vouchRow?.referrer_attribution_choice)) {
                referrerAttributionChoice = vouchRow.referrer_attribution_choice
            }
        } catch { /* pre-two-way-referral database: no vouch column yet */ }

        // Batch 3: the sitter-invitation marker, read the same
        // tolerated way. When set, approval stamps it onto the new
        // member row (their home then prompts them to endorse the
        // sitter) and creates the accepted connection between the
        // family and the sitter — she cared for their children, so
        // the connection is a fact, and it is what lets the
        // endorsement form open.
        let invitedByMemberId = null
        try {
            const { data: invRow } = await supabase
                .from('waitlist')
                .select('invited_by_member_id')
                .eq('id', waitlistId)
                .maybeSingle()
            invitedByMemberId = invRow?.invited_by_member_id ?? null
        } catch { /* pre-Batch-3 database: no invitation column yet */ }

        // Build #9: the row's language choice, read the same
        // tolerated way — it picks the welcome email's language and
        // is stamped onto the member row below.
        let preferredLanguage = 'en'
        try {
            const { data: langRow } = await supabase
                .from('waitlist')
                .select('preferred_language')
                .eq('id', waitlistId)
                .maybeSingle()
            if (langRow?.preferred_language === 'es') preferredLanguage = 'es'
        } catch { /* pre-Build-#9 database: no language column yet */ }

        // Service interests (2026-12-05): the row's hand-raises,
        // read the same tolerated way — approval must work
        // identically on a database where the column has not
        // landed yet. Filtered to the canonical values, so nothing
        // unexpected can ride from a form row into a profile.
        let waitlistInterests = []
        try {
            const { data: intRow } = await supabase
                .from('waitlist')
                .select('service_interests')
                .eq('id', waitlistId)
                .maybeSingle()
            if (Array.isArray(intRow?.service_interests)) {
                waitlistInterests = intRow.service_interests.filter(v => SERVICE_INTEREST_VALUES.includes(v))
            }
        } catch { /* pre-service-interests database: no column yet */ }
        if (rowError) throw rowError
        if (!row) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'Waitlist entry not found' }) }
        }
        const email = (row.email || '').trim().toLowerCase()
        if (!email) {
            return { statusCode: 422, headers, body: JSON.stringify({ error: 'Waitlist entry has no email address' }) }
        }
        const firstName = (row.first_name || '').trim()
        const lastName = (row.last_name || '').trim()
        const memberRole = row.role === 'caregiver' ? 'caregiver' : 'family'
        // The service-interest seed applies only to people joining
        // as caregivers — the chips live on a caregiver profile,
        // and a family-only member has none to seed.
        const seedInterests = (row.role === 'caregiver' || row.role === 'both') ? waitlistInterests : []

        const markWaitlistApproved = async () => {
            const { error } = await supabase
                .from('waitlist')
                .update({
                    status: 'approved',
                    approved_at: new Date().toISOString(),
                    invited_at: new Date().toISOString()
                })
                .eq('id', row.id)
            if (error) console.error('approve-waitlist-user: waitlist status update FAILED:', error)
        }

        // ── Idempotency, first rung: already a member. ────────────
        const { data: existingMember } = await supabase
            .from('members')
            .select('id, role')
            .ilike('email', email)
            .maybeSingle()
        if (existingMember) {
            await markWaitlistApproved()
            // Batch 4: her referrals convert even on this path —
            // approval is approval, whichever rung reached it.
            if (existingMember.role === 'caregiver' || existingMember.role === 'both') {
                await convertPendingReferrals(supabase, { waitlistId: row.id, memberId: existingMember.id, nannyEmail: email })
            }
            await seedServiceInterests(supabase, { memberId: existingMember.id, interests: seedInterests })
            console.log(`approve-waitlist-user: ${email} is already a member — nothing created, no email sent.`)
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ ok: true, state: 'already_member', emailSent: false })
            }
        }

        // ── The approval record (the gate's half of this release). ──
        const { error: approvalError } = await supabase
            .from('member_approvals')
            .insert({
                email,
                source: 'waitlist_approval',
                source_ref: row.id,
                created_by: 'approve-waitlist-user'
            })
        if (approvalError && approvalError.code !== '23505') {
            // 23505 = an approval already exists for this email
            // (backfill or an earlier run) — that IS the approved
            // state, so it is not an error. Anything else is loud.
            console.error('approve-waitlist-user: approval insert FAILED:', approvalError)
            throw approvalError
        }

        // ── The auth user: find, or create with a temp password. ──
        let authUser = await findAuthUserByEmail(supabase, email)
        let tempPassword = null
        let state = 'created'
        if (!authUser) {
            tempPassword = temporaryPassword()
            const { data: created, error: createError } = await supabase.auth.admin.createUser({
                email,
                password: tempPassword,
                email_confirm: true,
                user_metadata: {
                    first_name: firstName,
                    last_name: lastName,
                    zip_code: row.zip_code || undefined,
                    intent: row.role === 'caregiver' ? 'caregiver' : undefined
                }
            })
            if (createError) throw createError
            authUser = created.user
        } else if (!authUser.last_sign_in_at) {
            // The account exists but was never used — any password
            // on it came from a generated link, not from the person.
            // Setting a temporary one is the rescue, not a reset of
            // something they chose.
            tempPassword = temporaryPassword()
            const { error: pwError } = await supabase.auth.admin.updateUserById(authUser.id, { password: tempPassword })
            if (pwError) throw pwError
        } else {
            // They have signed in before: their password is theirs.
            state = 'welcomed_existing_account'
        }

        // Bind the approval to the auth user now that it is known.
        await supabase
            .from('member_approvals')
            .update({ auth_user_id: authUser.id })
            .ilike('email', email)
            .is('auth_user_id', null)

        // Build #6 provenance, corrected in Batch 4's bug pass:
        // this insert used to stamp `referred_by` (the referrer's
        // code) onto the member row — but members has no such
        // column; referred_by is a WAITLIST column (the /invite era
        // wrote it there). PostgREST rejects the unknown column,
        // so every approval through this path failed at the member
        // insert (found exercising this function against staging,
        // 2026-12-02; the same code was live on production).
        // Provenance does not need the stamp: the waitlist row
        // keeps its referred_by text and referrer ids, and the
        // referral ledger (caregiver_referrals) is the durable
        // record the profile reads.

        // ── The member row, consent-stamped. ──────────────────────
        const consentAt = new Date().toISOString()
        const { error: memberError } = await supabase
            .from('members')
            .insert({
                id: authUser.id,
                email,
                first_name: firstName || 'New',
                last_name: lastName || 'Member',
                role: memberRole,
                zip_code: row.zip_code || null,
                phone: row.phone || null,
                waitlist_entry_id: row.id,
                onboarding_complete: false,
                tos_accepted_at: consentAt,
                tos_version: TOS_VERSION,
                privacy_accepted_at: consentAt,
                privacy_version: PRIVACY_VERSION,
                liability_acknowledged_at: consentAt
            })
        if (memberError) {
            if (memberError.code === '23505') {
                // A concurrent path created the row first — that is
                // the approved end state, same as already_member.
                await markWaitlistApproved()
                await seedServiceInterests(supabase, { memberId: authUser.id, interests: seedInterests })
                console.log(`approve-waitlist-user: member row for ${email} appeared concurrently — treating as already_member.`)
                return {
                    statusCode: 200, headers,
                    body: JSON.stringify({ ok: true, state: 'already_member', emailSent: false })
                }
            }
            console.error('approve-waitlist-user: member insert FAILED:', memberError)
            throw memberError
        }

        await markWaitlistApproved()

        // Service interests (2026-12-05): her waitlist hand-raises
        // are her profile's starting chips (no-op for family-only
        // approvals and for profiles that already carry selections).
        await seedServiceInterests(supabase, { memberId: authUser.id, interests: seedInterests })

        // Batch 4: a caregiver who arrived with a link referral —
        // convert it now, so her profile launches with the referral
        // and the endorsement already live.
        if (memberRole === 'caregiver') {
            await convertPendingReferrals(supabase, { waitlistId: row.id, memberId: authUser.id, nannyEmail: email })
        }

        // Batch 3: a sitter-invited family — stamp the invitation
        // onto the member row and connect the two members, both
        // best-effort as their own writes, so approval works
        // identically on a database without the column.
        if (invitedByMemberId) {
            try {
                await supabase
                    .from('members')
                    .update({ invited_by_member_id: invitedByMemberId })
                    .eq('id', authUser.id)
                const { error: connError } = await supabase
                    .from('connections')
                    .insert({
                        requester_id: invitedByMemberId,
                        recipient_id: authUser.id,
                        status: 'accepted',
                        responded_at: new Date().toISOString()
                    })
                if (connError && connError.code !== '23505') {
                    console.error('approve-waitlist-user: sitter-invite connection failed (non-fatal):', connError)
                }
            } catch (inviteErr) {
                console.error('approve-waitlist-user: sitter-invite stamp failed (non-fatal):', inviteErr)
            }
        }

        // Two-way referrals (2026-12-09): a family who arrived
        // through a caregiver's referral link — mark their
        // standing SOURCE. The vouch is their path-(1) evidence
        // (family-standing model, 2026-12-05): this stamps
        // standing_door = 'vouched' and deliberately does NOT
        // touch standing_tier — the source is recorded, full
        // standing is still earned and granted per the model,
        // never auto-granted by an arrival. Best-effort, as its
        // own update, in the tolerated pattern: on a database
        // without the standing columns, approval is unchanged.
        if (memberRole === 'family' && referrerAttributionChoice) {
            try {
                const { error: standingError } = await supabase
                    .from('members')
                    .update({ standing_door: 'vouched', standing_at: new Date().toISOString() })
                    .eq('id', authUser.id)
                    .is('standing_door', null)
                if (standingError) console.error('approve-waitlist-user: standing source stamp failed (non-fatal):', standingError)
            } catch (standingErr) {
                console.error('approve-waitlist-user: standing source stamp threw (non-fatal):', standingErr)
            }
        }

        // Build #9: stamp the language onto the member row —
        // best-effort, as its own update, so approval works
        // identically on a database without the column.
        if (preferredLanguage === 'es') {
            try {
                await supabase
                    .from('members')
                    .update({ preferred_language: 'es' })
                    .eq('id', authUser.id)
            } catch (langErr) {
                console.error('approve-waitlist-user: preferred_language stamp failed (non-fatal):', langErr)
            }
        }

        // Password security (2026-12-02): a temporary password was
        // issued in this approval (fresh account, or a never-used
        // account rescued with a temp). Stamp the member
        // must-change — the app will route their first sign-in to
        // the set-your-password screen — and record the temp in
        // their password history, so it can never be re-chosen
        // later. Both best-effort in the same tolerated way: on a
        // database where the password-security migration has not
        // landed yet, approval behaves exactly as before.
        if (tempPassword) {
            try {
                const { error: flagError } = await supabase
                    .from('members')
                    .update({ must_change_password: true })
                    .eq('id', authUser.id)
                if (flagError) console.error('approve-waitlist-user: must_change_password stamp failed (non-fatal):', flagError)
            } catch (flagErr) {
                console.error('approve-waitlist-user: must_change_password stamp threw (non-fatal):', flagErr)
            }
            try {
                const { error: histError } = await supabase.rpc('password_history_record', {
                    p_member_id: authUser.id,
                    p_password: tempPassword
                })
                if (histError) console.error('approve-waitlist-user: temp history record failed (non-fatal):', histError)
            } catch (histErr) {
                console.error('approve-waitlist-user: temp history record threw (non-fatal):', histErr)
            }
        }

        // ── The welcome email, through Opeari's own pipe. ─────────
        const mail = { firstName, siteUrl, tempPassword, lang: preferredLanguage, role: row.role }
        const { data: emailData, error: emailError } = await resend.emails.send({
            from: 'Opeari <hello@opeari.com>',
            replyTo: 'support@opeari.com',
            to: [email],
            subject: preferredLanguage === 'es'
                ? '🍐 ¡Ya estás dentro! Te damos la bienvenida a Opeari'
                : "🍐 You’re in! Welcome to Opeari",
            html: welcomeEmailHtml(mail),
            text: welcomeEmailText(mail)
        })
        if (emailError) {
            // The account EXISTS and the approval is recorded — the
            // person is not stranded: the password-reset flow can
            // get them in. Say exactly that in the response so the
            // admin page can tell Breada.
            console.error(`approve-waitlist-user: account created for ${email} but the welcome email FAILED:`, emailError)
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ ok: true, state, emailSent: false, emailError: String(emailError?.message || emailError) })
            }
        }
        console.log(`approve-waitlist-user: approved ${email} (state ${state}, resend id ${emailData?.id})`)
        return {
            statusCode: 200, headers,
            body: JSON.stringify({ ok: true, state, emailSent: true, resendId: emailData?.id || null })
        }

    } catch (err) {
        console.error('approve-waitlist-user: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
