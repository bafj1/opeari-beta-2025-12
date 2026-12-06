import { createClient } from '@supabase/supabase-js'

// Batch 3 (2026-12-02): the operator dashboard's numbers, assembled
// entirely from logs and rows that already exist — behind the admin
// page's x-admin-secret convention, FAIL-CLOSED like the other
// operator reads (an unset NETLIFY_ADMIN_SECRET serves nothing).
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
        'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json'
    }

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' }
    }
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) }
    }

    const secret = event.headers['x-admin-secret'] || event.headers['X-Admin-Secret']
    if (!process.env.NETLIFY_ADMIN_SECRET || secret !== process.env.NETLIFY_ADMIN_SECRET) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }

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
