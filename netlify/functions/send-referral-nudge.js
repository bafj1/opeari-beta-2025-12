import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { schedule } from '@netlify/functions'

// Caregiver referral nudge (2026-12-09): the follow-up that never
// existed. A referred caregiver got exactly one invite email at
// referral time, and nothing — no function, no cron — ever wrote
// to her again if she didn't sign up. Her referral sat in
// pending_referrals until it attached or expired, and the system
// treated referral and signup as the same event.
//
// This is a Netlify SCHEDULED function (daily) — there was no
// scheduler anywhere in the codebase before this. Registration
// history, all of it verified rather than assumed (a registered
// scheduled function cannot be invoked at its public URL —
// Netlify returns 404 — so a direct request answering with the
// handler's own JSON proves non-registration):
//   1. An in-code config export (the original ship) did NOT
//      register — proven by a post-deploy probe.
//   2. A netlify.toml declaration
//      ([functions."send-referral-nudge"] schedule = "@daily",
//      still in Netlify.toml) did NOT register either — proven
//      by the same probe after its deploy.
//   3. This version additionally wraps the handler in the
//      @netlify/functions schedule() helper below, whose
//      registration works by build-time detection of the call.
//      An independent verifier noted the helper is a runtime
//      no-op in v2.8.2 ((cron, handler) => handler), so whether
//      the build detects it can only be settled by the same
//      post-deploy probe; the deploy that ships this comment
//      is that test. The handler runs the full eligibility
//      re-check on every invocation, so even a stray call can
//      only ever send a nudge that was already due.
//
// The rule (audit 2026-12-09, approved copy in
// referral-caregiver-nudge-DRAFT-2026-12-09.html):
//   * ONE nudge per caregiver email address, ever — not per
//     referral. The claim stamps nudge_emailed_at on ALL of her
//     live pending rows in one update BEFORE the send (the
//     kickoff claim pattern) — including referrals too young to
//     be eligible themselves, because a younger row left
//     unstamped would simply age into eligibility and fire a
//     second nudge days later. And a referral that arrives AFTER
//     a claim — stored unstamped, as every new referral is — is
//     caught by the ever-nudged guard below: any stamped row for
//     her email, in any state, means her one nudge has gone, and
//     the new rows are stamped and skipped, never sent.
//     Suppression is re-checked after the claim, before the send.
//   * Due when her earliest live referral is at least 5 days
//     old, the invite actually went out (emailed_at set), and
//     the referral is still live and unexpired.
//   * Suppressed permanently by signup: any waitlist row for her
//     email (the reciprocal attach would have linked the
//     referral, but the check is direct) or a member account
//     ends eligibility — the selection only reads rows still
//     'pending', and the per-caregiver re-check runs again
//     after the claim, before the send.
//   * Content comes from the EARLIEST live referral: its
//     notify_language and its attribution choice. The referrer
//     is named only as that choice allows — first_name_initial
//     names her, initials renders initials, anonymous / private
//     name no one ("a family you've cared for").
//   * From hello@, reply-to hello@ (the copy invites a reply),
//     company voice, no emojis, the canonical branded shell.
//   * Failure discipline: this runs long after the referral was
//     stored; nothing here can touch the referral flow itself.
//     A failed send is loud in these logs and the stamp stands
//     (claim-by-update), so a bad day can never turn into a
//     repeat nudge tomorrow.

const NUDGE_DELAY_MS = 5 * 24 * 3600 * 1000
const SCAN_LIMIT = 200
const FROM = 'Opeari <hello@opeari.com>'
const REPLY_TO = 'hello@opeari.com'

function escapeHtml(s) {
    return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&gt;')
        .replace(/"/g, '&quot;')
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

// The stored choice is the source of truth; a NULL row (written
// by a deploy-skew submit) derives from the consent pair, exactly
// as the attribution migration backfilled.
function effectiveChoice(row) {
    if (row.attribution_choice) return row.attribution_choice
    if (row.share_consent) return row.name_display_consent ? 'first_name_initial' : 'anonymous'
    return 'private'
}

// The {{referrer_label}} slot from the approved draft: a full
// noun phrase, named only as the attribution choice allows.
function referrerPhrase(referrerName, choice, lang) {
    const es = lang === 'es'
    const family = es ? 'una familia a la que has cuidado' : "a family you've cared for"
    if (choice === 'first_name_initial') return `${displayName(referrerName)}, ${family}`
    if (choice === 'initials') return `${initialsOf(referrerName)}, ${family}`
    return family
}

function nudgeCopy({ lang, nannyFirst, phrase, siteUrl }) {
    const es = lang === 'es'
    if (es) {
        const plain = [
            `Hola, ${nannyFirst}:`,
            `Hace un tiempo, ${phrase} te recomendó en Opeari, nuestra red privada donde las familias del South Bay coordinan el cuidado con personas cuidadoras que ya conocen y en las que confían. Te enviamos una nota en su momento y queríamos asegurarnos de que no se perdiera.`,
            'Tu recomendación sigue aquí, y cuenta. Queda vinculada a tu nombre, y cuando te unas a la lista de espera formará parte de cómo revisamos tu solicitud: las palabras de una familia sobre tu trabajo tienen un peso real para nosotros.',
            'Unirte toma un par de minutos, y es el único paso que nos permite revisarte:',
        ]
        return {
            subject: 'Una familia te recomendó en Opeari — tu recomendación te espera',
            parasText: plain,
            parasHtml: [
                escapeHtml(plain[0]),
                escapeHtml(plain[1]),
                `<strong>Tu recomendación sigue aquí, y cuenta.</strong> Queda vinculada a tu nombre, y cuando te unas a la lista de espera formará parte de cómo revisamos tu solicitud: las palabras de una familia sobre tu trabajo tienen un peso real para nosotros.`,
                escapeHtml(plain[3]),
            ],
            button: 'Únete a la lista de espera',
            closing: 'Sin ninguna presión si el momento no es el adecuado: tu recomendación queda guardada con nosotros de cualquier manera. Y si tienes preguntas antes de decidir, responde a este correo y te contestará una persona.',
            signoffHtml: 'Con aprecio,<br/>El equipo de Opeari',
            signoffText: 'Con aprecio,\nEl equipo de Opeari',
        }
    }
    const plain = [
        `Hi ${nannyFirst},`,
        `A little while ago, ${phrase} referred you to Opeari — our private network where South Bay families coordinate care with caregivers they already know and trust. We sent a note at the time, and we wanted to make sure it didn't get buried.`,
        'Your referral is still here, and it counts. It stays attached to your name, and when you join the waitlist it becomes part of how we review your application — a family\'s own words about your work carry real weight with us.',
        'Joining takes a couple of minutes, and it is the one step that lets us review you:',
    ]
    return {
        subject: 'A family referred you to Opeari — your referral is waiting',
        parasText: plain,
        parasHtml: [
            escapeHtml(plain[0]),
            escapeHtml(plain[1]),
            `<strong>Your referral is still here, and it counts.</strong> It stays attached to your name, and when you join the waitlist it becomes part of how we review your application — a family's own words about your work carry real weight with us.`,
            escapeHtml(plain[3]),
        ],
        button: 'Join the waitlist',
        closing: "No pressure at all if the timing isn't right — your referral stays on file with us either way. And if you have any questions before you decide, just reply to this email and a person will answer.",
        signoffHtml: 'Warmly,<br/>The Opeari team',
        signoffText: 'Warmly,\nThe Opeari team',
    }
}

function nudgeHtml(copy, siteUrl) {
    return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3efe9;padding:24px 0;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFAF5;border-radius:16px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:#1E6B4E;padding:28px 36px;">
<div style="color:#ffffff;font-size:26px;font-weight:bold;">Hello from Opeari</div>
</td></tr>
<tr><td style="padding:32px 36px;color:#2b2b2b;font-size:16px;line-height:1.55;">
${copy.parasHtml.map(par => `<p style="margin:0 0 16px;">${par}</p>`).join('\n')}
<p style="margin:24px 0;text-align:center;">
<a href="${siteUrl}/waitlist" style="background:#1E6B4E;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 32px;border-radius:10px;display:inline-block;">${escapeHtml(copy.button)}</a>
</p>
<p style="margin:0 0 16px;">${escapeHtml(copy.closing)}</p>
<p style="margin:0;">${copy.signoffHtml}</p>
</td></tr>
</table>
</td></tr>
</table>
    `
}

function nudgeText(copy, siteUrl) {
    return [
        ...copy.parasText,
        `${siteUrl}/waitlist`,
        copy.closing,
        copy.signoffText,
    ].join('\n\n')
}

const nudgeHandler = async (event) => {
    const resendApiKey = process.env.RESEND_API_KEY
    const supabaseUrl = process.env.SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!resendApiKey || !supabaseUrl || !supabaseServiceKey) {
        console.error('send-referral-nudge: CONFIG ERROR — missing RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY')
        return { statusCode: 500, body: JSON.stringify({ ok: false, error: 'Configuration error' }) }
    }
    const siteUrl = process.env.URL || 'https://opeari.com'
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const resend = new Resend(resendApiKey)

    const result = { ok: true, scanned: 0, eligible: 0, sent: 0, skippedWaitlisted: 0, skippedMember: 0, skippedAlreadyNudged: 0, raced: 0, failed: 0 }

    try {
        const cutoff = new Date(Date.now() - NUDGE_DELAY_MS).toISOString()
        const nowIso = new Date().toISOString()
        const { data: rows, error: scanError } = await supabase
            .from('pending_referrals')
            .select('id, nanny_name, nanny_email, referrer_name, attribution_choice, share_consent, name_display_consent, notify_language, created_at')
            .eq('status', 'pending')
            .not('nanny_email', 'is', null)
            .not('emailed_at', 'is', null)
            .is('nudge_emailed_at', null)
            .lte('created_at', cutoff)
            .gt('expires_at', nowIso)
            .order('created_at', { ascending: true })
            .limit(SCAN_LIMIT)
        if (scanError) throw scanError
        result.scanned = rows?.length || 0

        // Group by caregiver email; the earliest referral in each
        // group carries the copy, the language, and the naming.
        const groups = new Map()
        for (const row of rows || []) {
            const key = String(row.nanny_email).toLowerCase()
            if (!groups.has(key)) groups.set(key, [])
            groups.get(key).push(row)
        }
        result.eligible = groups.size

        for (const [email, group] of groups) {
            const earliest = group[0]
            // LIKE metacharacters in the address are escaped; the
            // match is case-insensitive (stored addresses are
            // lowercased, but legacy rows are not assumed).
            const likeEscaped = email.replace(/[%_\\]/g, c => '\\' + c)

            // Ever-nudged guard: any stamped row for this email —
            // in ANY status — means her one nudge already went
            // out. A referral stored after that claim arrives
            // unstamped and would otherwise age into a second
            // nudge; stamp her remaining live rows so they leave
            // the scan for good, and skip the send.
            const { data: everRows, error: everErr } = await supabase
                .from('pending_referrals')
                .select('id')
                .ilike('nanny_email', likeEscaped)
                .not('nudge_emailed_at', 'is', null)
                .limit(1)
            if (everErr) {
                console.error(`send-referral-nudge: ever-nudged check failed for caregiver ${email}:`, everErr)
                result.failed++
                continue
            }
            if (everRows && everRows.length > 0) {
                await supabase
                    .from('pending_referrals')
                    .update({ nudge_emailed_at: new Date().toISOString() })
                    .ilike('nanny_email', likeEscaped)
                    .eq('status', 'pending')
                    .is('nudge_emailed_at', null)
                result.skippedAlreadyNudged++
                continue
            }

            // Suppression, checked before the claim: a waitlist
            // row (she signed up — the referral's whole point is
            // moot) or a member account ends eligibility.
            const { data: wl } = await supabase
                .from('waitlist').select('id').ilike('email', email).limit(1)
            if (wl && wl.length > 0) { result.skippedWaitlisted++; continue }
            const { data: mem } = await supabase
                .from('members').select('id').ilike('email', email).limit(1)
            if (mem && mem.length > 0) { result.skippedMember++; continue }

            // The claim: stamp ALL her live pending rows at once —
            // every row for this caregiver email, not only the
            // scan-eligible ones. A younger referral (arrived a
            // day later, not yet 5 days old) is not in the scan
            // group, but left unstamped it would age into
            // eligibility and fire a SECOND nudge; stamping it
            // now is what makes "one nudge per caregiver, ever"
            // true (the ever-nudged guard above covers referrals
            // that arrive after this claim). Zero rows claimed
            // means another run (or her signup's attach) got
            // there first.
            const { data: allLive, error: liveErr } = await supabase
                .from('pending_referrals')
                .select('id')
                .ilike('nanny_email', likeEscaped)
                .eq('status', 'pending')
                .is('nudge_emailed_at', null)
            if (liveErr) {
                console.error(`send-referral-nudge: live-row lookup failed for caregiver ${email}:`, liveErr)
                result.failed++
                continue
            }
            const claimIds = (allLive || []).map(r => r.id)
            if (claimIds.length === 0) { result.raced++; continue }
            const { data: claimed, error: claimError } = await supabase
                .from('pending_referrals')
                .update({ nudge_emailed_at: new Date().toISOString() })
                .in('id', claimIds)
                .eq('status', 'pending')
                .is('nudge_emailed_at', null)
                .select('id')
            if (claimError) {
                console.error(`send-referral-nudge: claim failed for caregiver ${email}:`, claimError)
                result.failed++
                continue
            }
            if (!claimed || claimed.length === 0) { result.raced++; continue }

            // Suppression re-check after the claim: if she signed
            // up in the race window, the send is skipped — the
            // stamp stands, so she is never nudged later either.
            const { data: wl2 } = await supabase
                .from('waitlist').select('id').ilike('email', email).limit(1)
            if (wl2 && wl2.length > 0) { result.skippedWaitlisted++; continue }
            const { data: mem2 } = await supabase
                .from('members').select('id').ilike('email', email).limit(1)
            if (mem2 && mem2.length > 0) { result.skippedMember++; continue }

            const lang = earliest.notify_language === 'es' ? 'es' : 'en'
            const copy = nudgeCopy({
                lang,
                nannyFirst: String(earliest.nanny_name || '').split(/\s+/)[0] || (lang === 'es' ? 'hola' : 'there'),
                phrase: referrerPhrase(earliest.referrer_name, effectiveChoice(earliest), lang),
                siteUrl,
            })
            const { data: sendData, error: sendError } = await resend.emails.send({
                from: FROM,
                replyTo: REPLY_TO,
                to: [email],
                subject: copy.subject,
                html: nudgeHtml(copy, siteUrl),
                text: nudgeText(copy, siteUrl),
            })
            if (sendError) {
                // The stamp stands (claim-by-update): a failed send
                // is logged loudly here and never retried into a
                // duplicate tomorrow.
                console.error(`send-referral-nudge: send FAILED for caregiver ${email} (nudge stamp stands):`, sendError)
                result.failed++
                continue
            }
            result.sent++
            console.log(`send-referral-nudge: nudge sent to ${email} (resend id ${sendData?.id}); ${claimed.length} referral row(s) stamped.`)
        }

        console.log(`send-referral-nudge: run complete — ${JSON.stringify(result)}`)
        return { statusCode: 200, body: JSON.stringify(result) }
    } catch (err) {
        console.error('send-referral-nudge: unhandled error:', err)
        return { statusCode: 500, body: JSON.stringify({ ...result, ok: false, error: err.message }) }
    }
}

// Daily schedule registration (see the header comment).
export const handler = schedule('@daily', nudgeHandler)
