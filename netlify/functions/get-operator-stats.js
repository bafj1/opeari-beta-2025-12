import { createClient } from '@supabase/supabase-js'
import { requireAdmin } from './_lib/require-admin.js'

// Batch 3 (2026-12-02): the operator dashboard's numbers, assembled
// entirely from logs and rows that already exist — behind the admin
// page's role-based admin gate, FAIL-CLOSED like the other
// operator reads (missing admin config serves nothing).
//
//   - Care sessions completed (all time, and the last 30 days).
//   - Open flags, three kinds: Tell Opeari reports still open,
//     quiet "No" reflection flags still open, and reliability
//     review flags still open (cancellation strikes / no-shows).
//   - The waitlist queue: how many are waiting, and how many of
//     them arrived through a sitter's invitation.
//   - Founder time per booking, trending: the platform logs one
//     row every time it needs the operator — a concierge alert, a
//     report, a flag, an approval. Each logged event stands for
//     one touch; at an assumed 10 minutes a touch, divided by the
//     week's completed sessions, that is the week's estimated
//     operator minutes per booking. The baseline from the manual
//     era is ~120 minutes (2 hours) per booking; the trend exists
//     to watch that number fall as the platform absorbs the work.
//     The operator clocks NOTHING by hand — if it is not in a log,
//     it is not counted, and the page says exactly that.

const supabaseUrl = process.env.SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

const MINUTES_PER_TOUCH = 10
const BASELINE_MINUTES_PER_BOOKING = 120
const TREND_WEEKS = 8

function mondayOf(date) {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
    const day = d.getUTCDay() // 0 = Sunday
    const diff = (day + 6) % 7 // days since Monday
    d.setUTCDate(d.getUTCDate() - diff)
    return d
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
            console.error('get-operator-stats: Missing Supabase Env Vars')
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration Error' }) }
        }

        const supabase = createClient(supabaseUrl, supabaseServiceKey)
        const now = new Date()
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600 * 1000)
        const trendStart = mondayOf(now)
        trendStart.setUTCDate(trendStart.getUTCDate() - 7 * (TREND_WEEKS - 1))

        const countRows = async (table, apply) => {
            const { count: n, error } = await apply(
                supabase.from(table).select('*', { count: 'exact', head: true }))
            if (error) throw error
            return n || 0
        }

        const sessionsCompleted = await countRows('sits', q => q.eq('status', 'completed'))
        const sessionsLast30Days = await countRows('sits', q =>
            q.eq('status', 'completed').gte('ended_at', thirtyDaysAgo.toISOString()))
        const openReports = await countRows('sitter_reports', q => q.eq('status', 'open'))
        const openReflectionFlags = await countRows('reflection_flags', q => q.eq('status', 'open'))
        const openReliabilityFlags = await countRows('member_review_flags', q => q.eq('status', 'open'))
        const waitlistPending = await countRows('waitlist', q => q.eq('status', 'pending'))

        // Round 7, tolerated-missing like the Batch 3 slice: the
        // family's reports and the Village content reports join
        // the flag counts, and members sitting in the deletion
        // grace window get a count of their own (the audit's
        // "deletion-requested line next to the waitlist numbers").
        let openFamilyReports = 0
        try {
            openFamilyReports = await countRows('family_reports', q => q.eq('status', 'open'))
        } catch { /* pre-Round-7 database: no family_reports yet */ }
        let openContentReports = 0
        try {
            openContentReports = await countRows('content_reports', q => q.eq('status', 'pending'))
        } catch { /* content_reports predates this build; tolerate anyway */ }
        let pendingDeletions = 0
        try {
            pendingDeletions = await countRows('members', q => q.not('deletion_requested_at', 'is', null))
        } catch { /* pre-deletion-build database */ }

        // The sitter-invited slice of the queue — tolerated-missing
        // on a database where the Batch 3 column has not landed.
        let waitlistSitterInvited = 0
        try {
            waitlistSitterInvited = await countRows('waitlist', q =>
                q.eq('status', 'pending').not('invited_by_member_id', 'is', null))
        } catch { /* pre-Batch-3 database: no invitation column yet */ }

        // ── The trend: weekly buckets over the last 8 weeks. ──────
        const weeks = []
        for (let i = 0; i < TREND_WEEKS; i++) {
            const start = new Date(trendStart.getTime() + i * 7 * 24 * 3600 * 1000)
            weeks.push({
                weekStart: start.toISOString().slice(0, 10),
                start,
                end: new Date(start.getTime() + 7 * 24 * 3600 * 1000),
                sessions: 0,
                touches: 0,
            })
        }
        const bucketOf = (ts) => {
            const t = new Date(ts).getTime()
            for (const w of weeks) {
                if (t >= w.start.getTime() && t < w.end.getTime()) return w
            }
            return null
        }
        const tally = async (table, column, apply) => {
            const { data, error } = await supabase
                .from(table)
                .select(column)
                .gte(column, trendStart.toISOString())
                .limit(5000)
            if (error) throw error
            for (const row of data || []) {
                const w = bucketOf(row[column])
                if (w) apply(w)
            }
        }
        // Completed sessions per week, counted by status.
        {
            const { data, error } = await supabase
                .from('sits')
                .select('ended_at')
                .eq('status', 'completed')
                .gte('ended_at', trendStart.toISOString())
                .limit(5000)
            if (error) throw error
            for (const row of data || []) {
                const w = bucketOf(row.ended_at)
                if (w) w.sessions += 1
            }
        }
        await tally('concierge_alert_log', 'created_at', (w) => { w.touches += 1 })
        await tally('sitter_reports', 'created_at', (w) => { w.touches += 1 })
        await tally('reflection_flags', 'created_at', (w) => { w.touches += 1 })
        await tally('member_approvals', 'created_at', (w) => { w.touches += 1 })

        // Caretaker-services (2026-12-05): the concierge queue —
        // open needs whose kind the Opeari team matches by hand
        // (everything outside the childcare family), newest first,
        // each flagged with its kind. This is the operator's work
        // list for hand-matching; childcare needs never appear here.
        // Concierge queue fix (2026-12-06, audit F-1 / SPEC-E): the
        // queue now also carries the family's note — the one
        // substantive field the form collects, previously never
        // selected, so the matcher could not read what the family
        // actually said — plus the full schedule shape and the
        // family's email, so a request can be worked from this list
        // alone.
        let conciergeNeeds = []
        try {
            const { data: cNeeds, error: cErr } = await supabase
                .from('care_needs')
                .select('id, service_type, title, name, start_date, end_date, start_time, end_time, duration_type, cadence, recur_count, days_needed, notes_for_caregiver, created_at, member_id')
                .in('service_type', ['birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'])
                .eq('status', 'open')
                .eq('is_active', true)
                .order('created_at', { ascending: false })
                .limit(50)
            if (cErr) throw cErr
            const famIds = Array.from(new Set((cNeeds || []).map(n => n.member_id).filter(Boolean)))
            const famById = new Map()
            if (famIds.length > 0) {
                const { data: fams } = await supabase
                    .from('members')
                    .select('id, first_name, last_name, email')
                    .in('id', famIds)
                for (const f of fams || []) famById.set(f.id, f)
            }
            conciergeNeeds = (cNeeds || []).map(n => {
                const fam = famById.get(n.member_id)
                return {
                    id: n.id,
                    serviceType: n.service_type,
                    title: n.title || n.name || null,
                    startDate: n.start_date || null,
                    endDate: n.end_date || null,
                    startTime: n.start_time || null,
                    endTime: n.end_time || null,
                    durationType: n.duration_type || null,
                    cadence: n.cadence || null,
                    recurCount: n.recur_count ?? null,
                    daysNeeded: n.days_needed || null,
                    notes: n.notes_for_caregiver || null,
                    createdAt: n.created_at,
                    familyName: fam ? [fam.first_name, fam.last_name].filter(Boolean).join(' ') : null,
                    familyEmail: fam?.email || null,
                }
            })
        } catch { /* pre-taxonomy database: no service_type yet */ }

        // Referrals view (2026-12-06): every structured referral a
        // family has submitted, newest first — including the ones
        // whose caretaker has not applied yet. Until now, a
        // referral whose caretaker never joined the waitlist was
        // visible only in the instant operator email (PR #70);
        // this list is the persistent record the operator works
        // from. The status is derived from the row's own stamps:
        // the attach trigger moves a row pending → attached when
        // its caretaker lands on the waitlist, and the approval
        // function's conversion stamps status 'converted' with
        // caregiver_member_id (and endorsement_id, when the
        // endorsement insert landed) — so the derivation reads
        // those stamps rather than re-inventing them:
        //   converted — status 'converted'
        //   applied   — a waitlist row is linked (waitlist_id set,
        //               or the row sits in 'attached')
        //   invited   — submitted, no waitlist link yet
        //   expired   — the 12-month window closed unconverted
        // Read-only: approvals stay in the waitlist queue, and
        // nothing is sent from here.
        let referrals = []
        try {
            let { data: refRows, error: refErr } = await supabase
                .from('pending_referrals')
                .select('id, created_at, referrer_name, referrer_email, referrer_phone, nanny_name, nanny_email, nanny_phone, note, caretaker_services, status, waitlist_id, caregiver_member_id, endorsement_id, attribution_choice')
                .order('created_at', { ascending: false })
                .limit(100)
            if (refErr) {
                // Garnish fallback (2026-12-07): attribution_choice
                // lands in migration 20261207030000 — a deploy ahead
                // of it still lists every referral, choice unknown,
                // rather than emptying the operator's view.
                const retry = await supabase
                    .from('pending_referrals')
                    .select('id, created_at, referrer_name, referrer_email, referrer_phone, nanny_name, nanny_email, nanny_phone, note, caretaker_services, status, waitlist_id, caregiver_member_id, endorsement_id')
                    .order('created_at', { ascending: false })
                    .limit(100)
                refRows = retry.data
                refErr = retry.error
            }
            if (refErr) throw refErr
            const rows = refRows || []
            const wlIds = Array.from(new Set(rows.map(r => r.waitlist_id).filter(Boolean)))
            const wlById = new Map()
            if (wlIds.length > 0) {
                const { data: wlRows } = await supabase
                    .from('waitlist')
                    .select('id, status')
                    .in('id', wlIds)
                for (const w of wlRows || []) wlById.set(w.id, w)
            }
            const cgIds = Array.from(new Set(rows.map(r => r.caregiver_member_id).filter(Boolean)))
            const cgById = new Map()
            if (cgIds.length > 0) {
                const { data: cgRows } = await supabase
                    .from('members')
                    .select('id, first_name, last_name')
                    .in('id', cgIds)
                for (const m of cgRows || []) cgById.set(m.id, m)
            }
            referrals = rows.map(r => {
                const wl = r.waitlist_id ? wlById.get(r.waitlist_id) : null
                const cg = r.caregiver_member_id ? cgById.get(r.caregiver_member_id) : null
                return {
                    id: r.id,
                    createdAt: r.created_at,
                    referrerName: r.referrer_name,
                    referrerEmail: r.referrer_email || null,
                    referrerPhone: r.referrer_phone || null,
                    nannyName: r.nanny_name,
                    nannyEmail: r.nanny_email || null,
                    nannyPhone: r.nanny_phone || null,
                    note: r.note || null,
                    services: Array.isArray(r.caretaker_services) ? r.caretaker_services : [],
                    status: r.status === 'converted' ? 'converted'
                        : r.status === 'expired' ? 'expired'
                        : (r.waitlist_id || r.status === 'attached') ? 'applied'
                        : 'invited',
                    waitlistStatus: wl?.status || null,
                    caregiverName: cg ? [cg.first_name, cg.last_name].filter(Boolean).join(' ') : null,
                    // The operator sees every referral in full —
                    // private ones included, counting toward
                    // approval exactly like the rest (2026-12-07).
                    attribution: r.attribution_choice || null,
                }
            })
        } catch { /* pre-Batch-4 database: no pending_referrals yet */ }

        const trend = weeks.map(w => ({
            weekStart: w.weekStart,
            sessions: w.sessions,
            touches: w.touches,
            minutesPerBooking: w.sessions > 0
                ? Math.round((w.touches * MINUTES_PER_TOUCH) / w.sessions)
                : null,
        }))

        return {
            statusCode: 200, headers,
            body: JSON.stringify({
                sessionsCompleted,
                sessionsLast30Days,
                openFlags: {
                    sitterReports: openReports,
                    familyReports: openFamilyReports,
                    contentReports: openContentReports,
                    reflectionFlags: openReflectionFlags,
                    reliabilityFlags: openReliabilityFlags,
                    total: openReports + openFamilyReports + openContentReports + openReflectionFlags + openReliabilityFlags,
                },
                pendingDeletions,
                waitlistPending,
                waitlistSitterInvited,
                conciergeNeeds,
                referrals,
                baselineMinutesPerBooking: BASELINE_MINUTES_PER_BOOKING,
                minutesPerTouch: MINUTES_PER_TOUCH,
                trend,
            })
        }
    } catch (err) {
        console.error('get-operator-stats: unhandled error:', err)
        return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) }
    }
}
