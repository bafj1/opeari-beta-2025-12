import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { serviceKindLabel } from '../lib/serviceKinds'
import { describeNeedSchedule } from '../lib/sitHelpers'

const logoImg = '/logo.svg'

// Batch 3 (2026-12-02): the operator dashboard — the handful of
// numbers that say whether the platform is working, on one page.
// Everything here comes from get-operator-stats, which assembles
// it from logs and rows that already exist: completed care
// sessions, the three open-flag queues (Tell Opeari reports, quiet
// "No" flags, reliability review flags), the waitlist queue, and
// the founder-time trend. The operator clocks nothing by hand; the
// trend is an estimate from logged operator events, and the page
// says so in plain words.

interface OperatorStats {
    sessionsCompleted: number
    sessionsLast30Days: number
    openFlags: {
        sitterReports: number
        familyReports?: number
        contentReports?: number
        reflectionFlags: number
        reliabilityFlags: number
        total: number
    }
    pendingDeletions?: number
    waitlistPending: number
    waitlistSitterInvited: number
    // Caretaker-services (2026-12-05): open concierge-kind needs
    // awaiting a hand match, newest first. Concierge queue fix
    // (2026-12-06): the schedule fields, the family's note, and
    // the family's email ride along so the queue can be worked
    // from this list alone.
    conciergeNeeds?: {
        id: string
        serviceType: string
        title: string | null
        startDate: string | null
        endDate: string | null
        startTime: string | null
        endTime: string | null
        durationType: string | null
        cadence: string | null
        recurCount: number | null
        daysNeeded: string[] | null
        notes: string | null
        createdAt: string
        familyName: string | null
        familyEmail: string | null
    }[]
    // Referrals view (2026-12-06): every structured referral,
    // newest first, with its derived status — including the ones
    // whose caretaker has not applied yet (previously visible
    // only in the operator email).
    referrals?: {
        id: string
        createdAt: string
        referrerName: string
        referrerEmail: string | null
        referrerPhone: string | null
        nannyName: string
        nannyEmail: string | null
        nannyPhone: string | null
        note: string | null
        services: string[]
        status: 'invited' | 'applied' | 'converted' | 'expired'
        waitlistStatus: string | null
        caregiverName: string | null
        attribution: string | null
    }[]
    baselineMinutesPerBooking: number
    minutesPerTouch: number
    trend: {
        weekStart: string
        sessions: number
        touches: number
        minutesPerBooking: number | null
    }[]
}

function formatWeek(iso: string) {
    const d = new Date(`${iso}T12:00:00Z`)
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// A referral's age in plain words — the operator reads this
// list to decide who to nudge, so "12 days ago" beats a date.
function formatAge(iso: string) {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / (24 * 3600 * 1000))
    if (days <= 0) return 'today'
    if (days === 1) return 'yesterday'
    if (days < 7) return `${days} days ago`
    if (days < 14) return '1 week ago'
    if (days < 30) return `${Math.floor(days / 7)} weeks ago`
    if (days < 60) return '1 month ago'
    if (days < 365) return `${Math.floor(days / 30)} months ago`
    return 'over a year ago'
}

// How the referring family chose to be credited (2026-12-07,
// Referral System Phase 1). Operator-facing only — private
// referrals appear here in full and count toward approval.
const REFERRAL_ATTRIBUTION_LABELS: Record<string, string> = {
    first_name_initial: 'First name + last initial',
    initials: 'Initials only',
    anonymous: 'Anonymous — a local family',
    private: 'Private — not shown on the profile',
}

const REFERRAL_STATUS_STYLE: Record<string, { label: string; bg: string; color: string }> = {
    invited: { label: 'Invited', bg: '#FDEEE8', color: '#9C4A1F' },
    applied: { label: 'Applied', bg: '#E9F6F0', color: '#1E6B4E' },
    converted: { label: 'Converted', bg: '#1E6B4E', color: '#FFFFFF' },
    expired: { label: 'Expired', bg: '#FDECEA', color: '#B3261E' },
}

function formatMinutes(min: number) {
    if (min >= 60) {
        const h = Math.floor(min / 60)
        const m = min % 60
        return m ? `${h}h ${m}m` : `${h}h`
    }
    return `${min}m`
}

export default function AdminDashboard() {
    const [secret, setSecret] = useState('')
    const [isAuthenticated, setIsAuthenticated] = useState(false)
    const [authError, setAuthError] = useState('')
    const [stats, setStats] = useState<OperatorStats | null>(null)
    const [loadError, setLoadError] = useState('')

    const fetchStats = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-operator-stats', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.status === 401) {
                sessionStorage.removeItem('admin_secret')
                setIsAuthenticated(false)
                setAuthError('That secret was not accepted.')
                return
            }
            if (!response.ok) throw new Error(`Stats request failed (${response.status})`)
            const data = await response.json()
            setStats(data)
            setIsAuthenticated(true)
            setAuthError('')
            setLoadError('')
            sessionStorage.setItem('admin_secret', adminSecret)
        } catch (err: any) {
            setLoadError(err?.message || 'Could not load the dashboard numbers.')
        }
    }

    useEffect(() => {
        const storedSecret = sessionStorage.getItem('admin_secret')
        if (storedSecret) {
            setSecret(storedSecret)
            fetchStats(storedSecret)
        }
    }, [])

    const handleLogin = (e: React.FormEvent) => {
        e.preventDefault()
        fetchStats(secret)
    }

    if (!isAuthenticated) {
        return (
            <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-4">
                <form onSubmit={handleLogin} className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-md border border-opeari-border">
                    <div className="flex justify-center mb-6">
                        <img src={logoImg} alt="Opeari" className="h-12" />
                    </div>
                    <h2 className="text-2xl font-bold text-opeari-heading mb-6 text-center">Admin Access</h2>
                    {authError && <div className="bg-red-100 text-red-700 p-3 rounded mb-4 text-sm text-center">{authError}</div>}
                    <input
                        type="password"
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                        placeholder="Admin secret"
                        className="w-full border border-opeari-border rounded-lg px-4 py-3 mb-4 text-sm"
                    />
                    <button type="submit" className="w-full px-4 py-3 bg-[#1E6B4E] text-white rounded-lg text-sm font-bold">
                        Open the dashboard
                    </button>
                </form>
            </div>
        )
    }

    const maxTrendMinutes = Math.max(
        stats?.baselineMinutesPerBooking || 120,
        ...((stats?.trend || []).map(w => w.minutesPerBooking || 0)),
    )

    return (
        <div className="min-h-screen bg-opeari-bg p-8 max-md:p-4">
            <div className="max-w-7xl mx-auto">
                <div className="flex justify-between items-center mb-8">
                    <div className="flex items-center gap-4">
                        <Link to="/"><img src={logoImg} alt="Opeari" className="h-10" /></Link>
                        <h1 className="text-2xl font-bold text-opeari-heading">Operator Dashboard</h1>
                    </div>
                    <div className="flex gap-2 items-center">
                        <Link to="/admin-waitlist" className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] hover:bg-[#8BD7C7]/30">
                            Waitlist Admin
                        </Link>
                        <button
                            onClick={() => {
                                sessionStorage.removeItem('admin_secret')
                                setIsAuthenticated(false)
                                setSecret('')
                                setStats(null)
                            }}
                            className="ml-2 px-4 py-2 text-sm text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg"
                        >
                            Logout
                        </button>
                    </div>
                </div>

                {loadError && (
                    <div className="bg-red-100 text-red-700 p-4 rounded-2xl mb-8 text-sm font-semibold">{loadError}</div>
                )}

                {!stats && !loadError && (
                    <p className="text-opeari-text-secondary text-sm">Loading the numbers…</p>
                )}

                {stats && (
                    <>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                            <div className="bg-white rounded-2xl shadow-sm border border-opeari-border p-6">
                                <p className="text-xs font-bold uppercase tracking-wider text-opeari-text-secondary m-0">Care sessions completed</p>
                                <p className="text-4xl font-bold text-opeari-heading mt-2 mb-1">{stats.sessionsCompleted}</p>
                                <p className="text-sm text-opeari-text-secondary m-0">{stats.sessionsLast30Days} in the last 30 days</p>
                            </div>
                            <div className="bg-white rounded-2xl shadow-sm border border-opeari-border p-6">
                                <p className="text-xs font-bold uppercase tracking-wider text-opeari-text-secondary m-0">Open flags</p>
                                <p className="text-4xl font-bold text-opeari-heading mt-2 mb-1">{stats.openFlags.total}</p>
                                <p className="text-sm text-opeari-text-secondary m-0">
                                    {stats.openFlags.sitterReports} sitter reports · {stats.openFlags.familyReports ?? 0} family reports · {stats.openFlags.contentReports ?? 0} content reports · {stats.openFlags.reflectionFlags} quiet “No” flags · {stats.openFlags.reliabilityFlags} reliability reviews
                                </p>
                            </div>
                            <div className="bg-white rounded-2xl shadow-sm border border-opeari-border p-6">
                                <p className="text-xs font-bold uppercase tracking-wider text-opeari-text-secondary m-0">Waiting on the waitlist</p>
                                <p className="text-4xl font-bold text-opeari-heading mt-2 mb-1">{stats.waitlistPending}</p>
                                <p className="text-sm text-opeari-text-secondary m-0">
                                    {stats.waitlistSitterInvited} of them invited by a sitter
                                </p>
                                {(stats.pendingDeletions ?? 0) > 0 && (
                                    <p className="text-sm font-semibold text-[#9C4A1F] mt-2 mb-0">
                                        {stats.pendingDeletions} member{stats.pendingDeletions === 1 ? '' : 's'} in the account-deletion grace window — the scheduled purge runs weekly.
                                    </p>
                                )}
                            </div>
                        </div>

                        {(stats.conciergeNeeds?.length ?? 0) > 0 && (
                            <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                                <div className="p-6 border-b border-opeari-border">
                                    <h2 className="text-lg font-bold text-opeari-heading m-0">Concierge requests — matched by hand</h2>
                                    <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                        Families asked for care the platform does not post publicly yet. Each one is waiting on a personal match.
                                    </p>
                                </div>
                                <div className="flex flex-col">
                                    {stats.conciergeNeeds!.map((n) => {
                                        const schedule = describeNeedSchedule({
                                            duration_type: n.durationType,
                                            start_date: n.startDate,
                                            end_date: n.endDate,
                                            days_needed: n.daysNeeded,
                                            start_time: n.startTime,
                                            end_time: n.endTime,
                                            cadence: n.cadence,
                                            recur_count: n.recurCount,
                                        })
                                        return (
                                        <div key={n.id} className="flex items-center gap-4 px-6 py-4 border-b border-opeari-border last:border-b-0 max-md:flex-col max-md:items-start">
                                            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0" style={{ backgroundColor: '#E9F6F0', color: '#1E6B4E' }}>
                                                {serviceKindLabel(n.serviceType) || n.serviceType}
                                            </span>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-opeari-heading m-0">
                                                    {n.familyName || 'A family'}{n.title ? ` — ${n.title}` : ''}
                                                </p>
                                                <p className="text-xs text-opeari-text-secondary m-0 mt-0.5">
                                                    {schedule || (n.startDate ? `Starts ${formatWeek(n.startDate)}` : 'No start date set')} · asked {new Date(n.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}{n.familyEmail ? ` · ${n.familyEmail}` : ''}
                                                </p>
                                                {n.notes && (
                                                    <p className="text-sm text-opeari-text m-0 mt-2" style={{ whiteSpace: 'pre-wrap' }}>
                                                        <strong>What they wrote:</strong> {n.notes}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        )
                                    })}
                                </div>
                            </div>
                        )}

                        <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                            <div className="p-6 border-b border-opeari-border">
                                <h2 className="text-lg font-bold text-opeari-heading m-0">Referrals</h2>
                                <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                    Every caretaker a family has referred, newest first. A referral waits here until the
                                    caretaker joins the waitlist and is approved — then it becomes part of their profile
                                    on its own. Approvals happen in the waitlist queue; this list is the record of who
                                    is still on their way.
                                </p>
                            </div>
                            {(stats.referrals?.length ?? 0) === 0 ? (
                                <div className="p-6">
                                    <p className="text-sm text-opeari-text m-0">
                                        No referrals yet. When a family refers their caretaker, it lands here — the
                                        caretaker&rsquo;s name, who referred them, and how long they&rsquo;ve been waiting.
                                    </p>
                                </div>
                            ) : (
                                <div className="flex flex-col">
                                    {stats.referrals!.map((r) => {
                                        const chip = REFERRAL_STATUS_STYLE[r.status] || REFERRAL_STATUS_STYLE.invited
                                        const serviceLabels = r.services
                                            .map(s => serviceKindLabel(s) || s)
                                            .filter(Boolean)
                                        const nannyContact = [r.nannyEmail, r.nannyPhone].filter(Boolean).join(' · ')
                                        const referrerContact = [r.referrerEmail, r.referrerPhone].filter(Boolean).join(' · ')
                                        return (
                                        <div key={r.id} className="flex items-start gap-4 px-6 py-4 border-b border-opeari-border last:border-b-0 max-md:flex-col">
                                            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0" style={{ backgroundColor: chip.bg, color: chip.color }}>
                                                {chip.label}
                                            </span>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-opeari-heading m-0">
                                                    {r.nannyName}{serviceLabels.length ? ` — ${serviceLabels.join(' · ')}` : ''}
                                                </p>
                                                <p className="text-xs text-opeari-text-secondary m-0 mt-0.5">
                                                    {nannyContact ? `${nannyContact} · ` : ''}referred by {r.referrerName}{referrerContact ? ` (${referrerContact})` : ''} · {new Date(r.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · {formatAge(r.createdAt)}
                                                </p>
                                                {r.note && (
                                                    <p className="text-sm text-opeari-text m-0 mt-2" style={{ whiteSpace: 'pre-wrap' }}>
                                                        <strong>What they wrote:</strong> {r.note}
                                                    </p>
                                                )}
                                                {r.attribution && (
                                                    <p className="text-xs text-opeari-text-secondary m-0 mt-1">
                                                        Shown as: {REFERRAL_ATTRIBUTION_LABELS[r.attribution] || r.attribution}
                                                    </p>
                                                )}
                                                {r.status === 'applied' && (
                                                    <p className="text-xs text-opeari-text-secondary m-0 mt-2">
                                                        On the waitlist — {r.waitlistStatus === 'approved' ? 'approved, conversion in progress' : 'waiting for approval'}.{' '}
                                                        <Link to="/admin-waitlist" className="font-bold text-[#1E6B4E]">Open the waitlist queue</Link>
                                                    </p>
                                                )}
                                                {r.status === 'converted' && r.caregiverName && (
                                                    <p className="text-xs text-opeari-text-secondary m-0 mt-2">
                                                        Now a member: {r.caregiverName}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        )
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden">
                            <div className="p-6 border-b border-opeari-border">
                                <h2 className="text-lg font-bold text-opeari-heading m-0">Your time per booking</h2>
                                <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                    In the manual era a booking took about {formatMinutes(stats.baselineMinutesPerBooking)} of your time.
                                    This is the trend since — the platform should be absorbing the work, week by week.
                                </p>
                            </div>
                            <div className="p-6 flex flex-col gap-4">
                                {stats.trend.map((week) => (
                                    <div key={week.weekStart} className="flex items-center gap-4 max-md:flex-col max-md:items-stretch">
                                        <div className="w-28 shrink-0 text-sm font-bold text-opeari-heading">
                                            Week of {formatWeek(week.weekStart)}
                                        </div>
                                        <div className="flex-1">
                                            {week.minutesPerBooking !== null ? (
                                                <div className="flex items-center gap-3">
                                                    <div className="flex-1 h-4 rounded-full bg-[#E8F5F0] overflow-hidden">
                                                        <div
                                                            className="h-full rounded-full bg-[#1E6B4E]"
                                                            style={{ width: `${Math.max(3, Math.round((week.minutesPerBooking / maxTrendMinutes) * 100))}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-sm font-bold text-opeari-heading whitespace-nowrap">
                                                        {formatMinutes(week.minutesPerBooking)} / booking
                                                    </span>
                                                </div>
                                            ) : (
                                                <p className="text-sm text-opeari-text-secondary m-0">No completed sessions this week</p>
                                            )}
                                        </div>
                                        <div className="w-44 shrink-0 text-xs text-opeari-text-secondary max-md:w-auto">
                                            {week.sessions} completed · {week.touches} operator touches
                                        </div>
                                    </div>
                                ))}
                                <p className="text-xs text-opeari-text-secondary mt-2 mb-0">
                                    Assembled from the platform's own logs: every logged operator event — a concierge alert, a report,
                                    a flag, an approval — counts as one touch, at an assumed {stats.minutesPerTouch} minutes each,
                                    divided by the week's completed sessions. Nothing is clocked by hand; if it isn't in a log,
                                    it isn't counted.
                                </p>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    )
}
