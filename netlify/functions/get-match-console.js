import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Match console (2026-12-08): the data behind the operator's
// Admin Matches page — behind the admin page's role-based admin gate
// convention, FAIL-CLOSED like the other operator reads (an
// unset admin config serves nothing).
//
//   GET (no params)         → overview: live counts, the
//                             approvals queue (pending waitlist
//                             rows with their referral notes and
//                             attachments), every introduction,
//                             and the caregiver/family pickers.
//   GET ?caregiver_id=<id>  → that caregiver's candidate
//                             families, ranked.
//   GET ?family_id=<id>     → that family's candidate
//                             caregivers, ranked.
//
// Ranking is the concierge logic in code, and it is transparent
// on purpose: HARD filters first (the caregiver's own travel
// range from the preference intake; the ages she serves vs the
// family's children), then a score from distance and and availability overlap. Every
// candidate carries its reasons in words — the operator makes
// the introduction; the ranking only advises.
//
// Distances are resolved IN THE DATABASE by
// member_distance_miles() (migration 20261208050000): precise
// coordinates from the private location layer
// (member_locations_private) when both sides have them, else
// ZIP centroids. This function never loads the zip_centroids
// table itself — a plain PostgREST select caps at 1,000 of the
// table's 41,488 rows, so most ZIPs silently came back null and
// the travel-range hard filter below passed pairs it should
// have failed (red-team finding, 2026-12-08). Coordinates never
// leave this function: the response carries miles for the
// OPERATOR's console only (she is the one person who already
// holds both sides' details) and the member surfaces continue
// to receive bands only.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

function ageGroupOf(kid) {
    // The wizard, the safety prompt and KidsPanel write
    // birth_year/month; only legacy rows carry a full birthday.
    // Reading birthday alone meant the age hard filter never fired
    // for those children (verifier round 2). Month precision is
    // plenty for an age GROUP; no day is invented beyond the 1st.
    const born = kid.birthday
        ? new Date(kid.birthday)
        : kid.birth_year ? new Date(kid.birth_year, (kid.birth_month || 1) - 1, 1) : null
    if (!born || Number.isNaN(born.getTime())) return null
    const years = (Date.now() - born.getTime()) / (365.25 * 24 * 3600 * 1000)
    if (years < 1) return 'infant'
    if (years < 3) return 'toddler'
    if (years < 5) return 'preschool'
    if (years < 13) return 'school_age'
    return 'teen'
}

// Dec-5 taxonomy (src/lib/serviceKinds.ts) and the onboarding
// neighborhood map (src/lib/onboardingModel.ts), mirrored here
// because Netlify functions do not import the TS client. Keep the
// three in step. Service overlap is a console REASON only — no new
// score weight or hard filter was invented for it (2026-12-10).
const SERVICE_KINDS = ['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care']
const SERVICE_LABELS = {
    babysitting: 'Babysitting', nanny: 'Nanny', live_in_nanny: 'Live-in nanny',
    birth_doula: 'Birth doula', postpartum_doula: 'Postpartum doula',
    night_nurse: 'Overnight newborn care', pet_care: 'Pet care',
}
const canonicalServices = (v) => SERVICE_KINDS.filter(k => (Array.isArray(v) ? v : []).includes(k))
// Location (2026-12-11): ZIP distance + caregiver max_travel_miles
// only. Neighborhood free text and legacy preferred cities are
// display/operator context, never scored. Detail/explore reasons:
const DETAIL_LABELS = { occasional_babysitting:'Occasional babysitting', backup_childcare:'Backup childcare', part_time_nanny:'Part-time nanny', full_time_nanny:'Full-time nanny', live_in_nanny:'Live-in nanny', birth_doula:'Birth doula', postpartum_doula:'Postpartum doula', overnight_newborn:'Overnight newborn care' }
const EXPLORE_LABELS = { nanny_share:'nanny share', travel_vacation:'travel/vacation care', pet_care:'pet care' }
const AGE_LABELS = {
    infant: 'Infant (0-1yr)', toddler: 'Toddler (1-3yr)', preschool: 'Preschool (3-5yr)',
    school_age: 'School Age (5-12yr)', teen: 'Teen (13+)',
}

export const handler = async (event) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-secret',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    // Role-based admin gate (2026-12-11): the caller's Supabase JWT
    // must belong to a member with members.is_admin = true. A
    // time-boxed shared-secret path exists only inside
    // _lib/require-admin.js for the dual-auth window (PR-B removes it).
    const gate = await requireAdmin(event, headers)
    if (!gate.ok) return gate.response

    try {
        if (!supabaseUrl || !supabaseServiceKey) {
            console.error('get-match-console: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const params = event.queryStringParameters || {}

        // ── Shared loads (fail-soft where a table is garnish) ──
        const { data: members, error: membersErr } = await supabase
            .from('members')
            .select('id, first_name, last_name, email, role, roles, zip_code, neighborhood, availability_days, availability_blocks, expecting, expecting_timing, expecting_updated_at, care_types, nanny_share_interest, onboarding_care_interests, explore_interests, city, is_test')
        if (membersErr) throw membersErr
        const memberById = new Map((members || []).map(m => [m.id, m]))

        const { data: profiles, error: profilesErr } = await supabase
            .from('caregiver_profiles')
            .select('user_id, zip_code, age_groups, arrangement_types, service_interests, service_type, preferred_cities, preferred_cities_custom, max_travel_miles, travel_flexible, status, languages, hourly_rate, years_experience')
        const profileByUser = new Map((profiles || []).map(p => [p.user_id, p]))

        const { data: kids } = await supabase.from('kids').select('user_id, birthday, birth_year, birth_month')
        const kidGroupsByFamily = new Map()
        for (const k of kids || []) {
            const g = ageGroupOf(k)
            if (!g) continue
            if (!kidGroupsByFamily.has(k.user_id)) kidGroupsByFamily.set(k.user_id, new Set())
            kidGroupsByFamily.get(k.user_id).add(g)
        }

        // The private layer: read here (service role, operator
        // function) and never echoed. Only WHICH members have a
        // precise location is used in JS (for the "precise"
        // label); the coordinates themselves are consumed inside
        // the database by member_distance_miles and never need
        // to be in this process at all.
        let privateByMember = new Map()
        try {
            const { data: priv } = await supabase
                .from('member_locations_private').select('member_id, lat, lng')
            privateByMember = new Map((priv || [])
                .filter(r => r.lat !== null && r.lng !== null)
                .map(r => [r.member_id, { lat: r.lat, lng: r.lng }]))
        } catch { /* pre-migration: ZIP centroids carry the load */ }

        // Distance resolution lives in the database
        // (member_distance_miles: precise coordinates when BOTH
        // members have them, else zip_distance_miles over each
        // member's ZIP — the same function the member side uses,
        // so console and member surfaces can never disagree).
        // Memoized per unordered pair for the life of the request.
        const distanceCache = new Map()
        const distanceBetween = async (aId, bId) => {
            const key = [aId, bId].sort().join(':')
            if (distanceCache.has(key)) return distanceCache.get(key)
            const precise = privateByMember.has(aId) && privateByMember.has(bId)
            let miles = null
            const { data, error } = await supabase
                .rpc('member_distance_miles', { p_a: aId, p_b: bId })
            if (!error && data !== null && data !== undefined) miles = Number(data)
            const result = { miles, precise }
            distanceCache.set(key, result)
            return result
        }

        const displayName = (m) => m ? `${m.first_name || ''} ${(m.last_name || '').trim()}`.trim() : 'Unknown'

        // ── Candidate ranking ────────────────────────────────
        const rankCandidates = async (caregiverId, familyId) => {
            const caregiver = memberById.get(caregiverId)
            const family = memberById.get(familyId)
            const prof = profileByUser.get(caregiverId) || {}
            const { miles, precise } = await distanceBetween(caregiverId, familyId)
            const reasons = []
            const hardFails = []

            // Hard filter 1: the caregiver's own travel range —
            // the promise from the preference intake. Null means
            // she has not set one yet (unknown, not unlimited).
            if (prof.max_travel_miles !== null && prof.max_travel_miles !== undefined
                && miles !== null && miles > Number(prof.max_travel_miles)) {
                hardFails.push(`Beyond the caregiver's travel range (${miles.toFixed(1)} mi > ${prof.max_travel_miles} mi)`)
            }

            // Hard filter 2: ages served vs the family's children.
            const served = prof.age_groups || []
            const familyGroups = [...(kidGroupsByFamily.get(familyId) || [])]
            if (served.length > 0 && familyGroups.length > 0) {
                const overlap = familyGroups.filter(g => served.includes(g))
                if (overlap.length === 0) {
                    hardFails.push(`Children's ages (${familyGroups.map(g => AGE_LABELS[g] || g).join(', ')}) are outside the caregiver's stated groups`)
                } else {
                    reasons.push(`Ages fit: ${overlap.map(g => AGE_LABELS[g] || g).join(', ')}`)
                }
            }

            // Score: distance first, then stated fit signals.
            let score = miles === null ? 35 : Math.max(0, 60 - miles * 3)
            if (miles !== null) reasons.push(precise
                ? `${miles.toFixed(1)} miles (precise locations on file)`
                : `${miles.toFixed(1)} miles (ZIP centroids)`)

            // Dec-5 taxonomy, both sides canonical: family
            // members.care_types (older slugs in that column are
            // dropped here, not guessed at) vs caregiver
            // service_interests + service_type. Reason only — the
            // operator weighs it; no score, no hard filter.
            const cgServices = canonicalServices([...(prof.service_interests || []), prof.service_type].filter(Boolean))
            const famServices = canonicalServices(family?.care_types)
            if (cgServices.length > 0 && famServices.length > 0) {
                const shared = famServices.filter(k => cgServices.includes(k))
                reasons.push(shared.length > 0
                    ? `Care types overlap: ${shared.map(k => SERVICE_LABELS[k]).join(', ')}`
                    : `No care-type overlap stated (caregiver: ${cgServices.map(k => SERVICE_LABELS[k]).join(', ')} · family: ${famServices.map(k => SERVICE_LABELS[k]).join(', ')})`)
            }
            const cgArrangements = prof.arrangement_types || []
            if (cgArrangements.length > 0) {
                reasons.push(`Caregiver arrangement types: ${cgArrangements.join(', ')}`)
            }

            // Family availability_days is stale legacy (availability is a
            // caregiver concept; family timing lives on care needs, which
            // are not in this console yet) — never scored (2026-12-11 audit).
            const cgDays = [...new Set((caregiver?.availability_days || []).map(d => String(d).toLowerCase().slice(0, 3)))]
            const cgBlocks = caregiver?.availability_blocks || []
            reasons.push(cgDays.length || cgBlocks.length
                ? `Caregiver usually available: ${[cgDays.join(', '), cgBlocks.join(', ')].filter(Boolean).join(' · ')} (family care need not in console yet — not scored)`
                : 'Caregiver usual availability not stated (family care need not in console yet)')
            if (family?.expecting) {
                const stale = family.expecting_updated_at && (Date.now() - new Date(family.expecting_updated_at).getTime() > 365*24*60*60*1000)
                reasons.push(`Family expecting${family.expecting_timing ? `: ${family.expecting_timing}` : ''}${stale ? ' (over 12 months old — confirm)' : ''}`)
            }
            if ((prof.languages || []).length) reasons.push(`Caregiver languages: ${prof.languages.join(', ')}`)
            if (prof.years_experience) reasons.push(`Caregiver years of experience: ${prof.years_experience}`)
            reasons.push(prof.hourly_rate ? `Caregiver rate in mind: $${prof.hourly_rate}/hr (expectation only)` : 'Caregiver rate not stated')

            // Dual-role guard: the shared detail column is only read
            // for a single-role member (pure family without a caregiver
            // profile / pure caregiver); never as both sides at once.
            // Sides are the role column UNION the roles array, and a
            // failed profiles read suppresses the shared column
            // entirely (unknown is not "no profile"). No waitlist is
            // loaded here, so a waitlist-'both' member whose member
            // row is single-role with no profile can still be read as
            // that side — named residual, operator reason only.
            const sidesOf = (m) => { const r = new Set([...(Array.isArray(m?.roles) ? m.roles : []), ...(m?.role ? [m.role] : [])])
                return { fam: r.has('family') || r.has('parent') || r.has('both'), cg: r.has('caregiver') || r.has('nanny') || r.has('both') } }
            const fS = sidesOf(family), cS = sidesOf(caregiver)
            const famDetail = (!profilesErr && fS.fam && !fS.cg && !profileByUser.has(family?.id)) ? family?.onboarding_care_interests || [] : []
            const cgDetail = (!profilesErr && cS.cg && !cS.fam) ? caregiver?.onboarding_care_interests || [] : []
            if (famDetail.length && cgDetail.length) { const sh = famDetail.filter(k=>cgDetail.includes(k))
                reasons.push(sh.length ? `Care detail overlap: ${sh.map(k=>DETAIL_LABELS[k]||k).join(', ')}` : 'No care-detail overlap stated') }
            for (const [who,m] of [['Family',family],['Caregiver',caregiver]]) {
                const ex = m?.explore_interests || []
                if (ex.length) reasons.push(`${who} onboarding interest (no match created; pet care is concierge-reviewed only): ${ex.map(k=>EXPLORE_LABELS[k]||k).join(', ')}`) }
            if (prof.travel_flexible) reasons.push('Caregiver travel: flexible / no preference')
            else if (prof.max_travel_miles == null) reasons.push('Caregiver travel distance not set (unknown, not unlimited — not hard-filtered)')
            else if (miles === null) reasons.push('Distance unknown — travel range could not be checked, not hard-filtered')
            return {
                caregiverId, familyId,
                caregiverName: displayName(caregiver),
                familyName: displayName(family),
                familyZip: family?.zip_code || null,
                familyNeighborhood: family?.neighborhood || null,
                distanceMiles: miles === null ? null : Math.round(miles * 10) / 10,
                preciseDistance: precise,
                score: Math.round(score),
                hardPass: hardFails.length === 0,
                hardFails,
                reasons,
                kidAgeGroups: familyGroups,
            }
        }

        const isCaregiverSide = (m) => m && (m.role === 'caregiver' || m.role === 'both' || profileByUser.has(m.id))
        const isFamilySide = (m) => m && (m.role === 'family' || m.role === 'both')

        // ── Candidates mode ──────────────────────────────────
        if (params.caregiver_id || params.family_id) {
            let pairs = []
            if (params.caregiver_id) {
                pairs = await Promise.all((members || []).filter(isFamilySide)
                    .map(f => rankCandidates(params.caregiver_id, f.id)))
            } else {
                pairs = await Promise.all((members || []).filter(isCaregiverSide)
                    .map(c => rankCandidates(c.id, params.family_id)))
            }
            pairs.sort((a, b) => (Number(b.hardPass) - Number(a.hardPass)) || (b.score - a.score))
            return { statusCode: 200, headers, body: JSON.stringify({ candidates: pairs }) }
        }

        // ── Overview mode ────────────────────────────────────
        const countRows = async (table, apply) => {
            try {
                const { count: n, error } = await apply(
                    supabase.from(table).select('*', { count: 'exact', head: true }))
                if (error) return 0
                return n || 0
            } catch { return 0 }
        }

        const counts = {
            waitlistTotal: await countRows('waitlist', q => q),
            waitlistPending: await countRows('waitlist', q => q.eq('status', 'pending')),
            membersTotal: (members || []).length,
            introductionsTotal: await countRows('introductions', q => q),
            introductionsPending: await countRows('introductions', q => q.eq('status', 'pending')),
            introductionsConnected: await countRows('introductions', q => q.eq('status', 'connected')),
            sessionsCompleted: await countRows('sits', q => q.eq('status', 'completed')),
        }

        // Approvals queue: pending waitlist rows, each carrying
        // the referral evidence attached to it — the structured
        // referrals that name this person (as the referred
        // caregiver) and the ones this person submitted (as the
        // referrer), plus the row's own referred_by words.
        const { data: pendingWaitlist } = await supabase
            .from('waitlist').select('*')
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(100)

        let referrals = []
        try {
            const { data: refs } = await supabase
                .from('pending_referrals')
                .select('id, created_at, referrer_name, referrer_email, nanny_name, nanny_email, note, status, relationship, duration')
                .order('created_at', { ascending: false })
            referrals = refs || []
        } catch { /* referral table is garnish for this queue */ }

        const approvalsQueue = (pendingWaitlist || []).map(row => {
            const email = (row.email || '').toLowerCase()
            const aboutThem = referrals.filter(r => (r.nanny_email || '').toLowerCase() === email)
            const byThem = referrals.filter(r => (r.referrer_email || '').toLowerCase() === email)
            return { ...row, referralsAbout: aboutThem, referralsBy: byThem }
        })

        let introductions = []
        try {
            const { data: intros } = await supabase
                .from('introductions').select('*')
                .order('created_at', { ascending: false })
            introductions = (intros || []).map(i => ({
                ...i,
                caregiverName: displayName(memberById.get(i.caregiver_member_id)),
                familyName: displayName(memberById.get(i.family_member_id)),
            }))
        } catch { /* pre-migration: the list reads empty */ }

        const pickers = {
            caregivers: (members || []).filter(isCaregiverSide).map(m => ({
                id: m.id, name: displayName(m), zip: profileByUser.get(m.id)?.zip_code || m.zip_code || null,
            })),
            families: (members || []).filter(isFamilySide).map(m => ({
                id: m.id, name: displayName(m), zip: m.zip_code || null,
                kidAgeGroups: [...(kidGroupsByFamily.get(m.id) || [])],
            })),
        }

        return {
            statusCode: 200, headers,
            body: JSON.stringify({ counts, approvalsQueue, introductions, pickers })
        }
    } catch (err) {
        console.error('get-match-console error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message || 'Internal error' }) }
    }
}
