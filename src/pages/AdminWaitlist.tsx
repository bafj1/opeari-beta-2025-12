import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Phone } from 'lucide-react'


const logoImg = '/logo.svg'

// Service interests (2026-12-05): canonical values → operator
// labels, shared by the per-row display and the hands-up counts.
const SERVICE_INTEREST_LABELS: Record<string, string> = {
    pet_care: 'Pet care',
    birth_doula: 'Birth doula',
    postpartum_doula: 'Postpartum doula',
    night_nurse: 'Night nurse / overnight newborn care',
    live_in_nanny: 'Live-in nanny',
}

// Refer a caretaker (2026-12-05): the canonical caretaker_services
// values from the referral form → the operator labels the queue
// shows for what an attached referral's caretaker provides.
const CARETAKER_SERVICE_LABELS: Record<string, string> = {
    babysitting: 'Babysitting',
    nanny: 'Nanny',
    live_in_nanny: 'Live-in nanny',
    birth_doula: 'Birth doula',
    postpartum_doula: 'Postpartum doula',
    night_nurse: 'Night nurse / overnight newborn care',
    pet_care: 'Pet care',
}

interface WaitlistEntry {
    id: string
    created_at: string
    email: string
    first_name: string
    last_name: string
    zip_code: string
    role: string            // 'family' | 'caregiver' | 'both'
    status?: 'approved' | 'rejected' | 'pending' | 'converted'
    position?: number
    hear_about_us?: string  // 'friend', 'tiktok', 'instagram', 'facebook', 'other', etc ('social_media' on pre-2026-12-08 rows)
    hear_about_us_detail?: string  // Facebook group name when hear_about_us = 'facebook'; free text when 'other'; the platform value on legacy 'social_media' rows; null otherwise
    // Referral kickoff (2026-12-07): the family a caregiver named
    // as able to refer her, and the stamp set when the kickoff
    // email went out (send-caregiver-referral-kickoff).
    // Widened (2026-12-08): family and both signups name someone
    // who can vouch for them in the same two columns. The kickoff
    // email still fires for caregiver rows only (the trigger and
    // the function gate on role = 'caregiver'); a family's named
    // person is on file for review and is emailed by nobody.
    referrer_family_name?: string
    referrer_family_email?: string
    referral_kickoff_sent_at?: string
    referred_by?: string    // Contains the Name (e.g. "Breada")
    // Build #6: the referral as a fact — attached at submission
    // from the resolved referral code, or matched by get-waitlist
    // to a member's saved email invite. Either one puts the row in
    // the referral lane (top of the queue, referrer named).
    referrer_member_id?: string
    referrer_waitlist_id?: string
    referrer_display?: string
    email_referrer_display?: string
    // Batch 4: set by get-waitlist's garnish when a structured
    // referral submitted through the public link attached to this
    // row — the referrer's display name ("First L.").
    link_referrer_display?: string
    // Refer a caretaker (2026-12-05): set by the same garnish —
    // the kinds of care the attached referral named for this
    // caretaker (canonical caretaker_services values).
    link_referral_services?: string[]
    // Batch 3: set only by invite_family_as_sitter — this family
    // was invited by a sitter who has cared for them. The row rides
    // the referral lane (the RPC stamps the referral fact too) and
    // is flagged "sitter-invited" so the operator can tell it apart
    // from a referral-code arrival. Still never auto-approved.
    invited_by_member_id?: string
    // Connection step (#119, 2026-12-08), already in the
    // get-waitlist select('*') payload but unread until now.
    // Operator-only: a STATED answer, never a verified referral
    // fact, so it never enters referralOf or the queue sort.
    // null = not recorded (skipped, a pre-#119 row, or the
    // garnish-retry dropped it) — those cannot be told apart.
    connection_type?: string | null
    connection_person_name?: string | null
    needs_personal_review?: boolean | null
    linkedin_url?: string
    instagram_handle?: string
    // Another profile or website (2026-12-08): the waitlist
    // form's one flexible URL field, alongside LinkedIn/Instagram.
    other_profile_url?: string
    looking_for?: string    // Maps to "Timeline / Urgency" (Text)
    why_join?: string       // Maps to "Why Join" (Text)
    phone?: string
    // Fix pass: travel interest — the expansion gauge from the
    // waitlist form (checkbox + US ZIP).
    travel_interest?: boolean
    travel_zip?: string
    // Service interests (2026-12-05): the waitlist form's "What
    // else would you use Opeari for?" checkboxes. Interest only.
    service_interests?: string[]
    urgency?: string        // Legacy
    converted_at?: string
}

// Round 7 queue rows, as the operator functions shape them.
interface FamilyReportRow {
    id: string
    reporter_label: string
    caregiver_label: string
    reason_label: string
    note: string | null
    needs_support: boolean
    source: string
    status: string
    created_at: string
    sit_id: string | null
    booking: { sit_date: string; children_names: string | null } | null
}

interface ContentReportRow {
    id: string
    reporter_label: string
    reported_label: string
    item_type: string
    item_content: string | null
    reason: string
    description: string | null
    status: string
    action_taken: string | null
    created_at: string
}

// Helper for LinkedIn URL
const getLinkedinUrl = (url?: string) => {
    if (!url) return '#'
    if (url.startsWith('http://') || url.startsWith('https://')) return url
    return `https://${url}`
}

// Helper for Instagram URL
const getInstagramUrl = (handle?: string) => {
    if (!handle) return '#'
    const clean = handle.replace('@', '').trim()
    return `https://instagram.com/${clean}`
}

export default function AdminWaitlist() {
    const [entries, setEntries] = useState<WaitlistEntry[]>([])
    const [loading, setLoading] = useState(false)
    const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'converted'>('pending')
    const [secret, setSecret] = useState('')
    const [isAuthenticated, setIsAuthenticated] = useState(false)
    const [authError, setAuthError] = useState('')
    const [expandedId, setExpandedId] = useState<string | null>(null)
    // Reliability build: Breada's review queue — members whose
    // derived 90-day counts crossed the settled thresholds. Loaded
    // fail-soft: if the function is unavailable the section simply
    // never appears.
    const [reliabilityFlags, setReliabilityFlags] = useState<any[]>([])
    // Fix pass: caregiver-interest submissions (the public sitter
    // door), fetched through the same secret-gated function.
    // Fail-soft like the reliability queue: no rows, no section.
    const [caregiverInterest, setCaregiverInterest] = useState<any[]>([])
    const [reliabilityBusy, setReliabilityBusy] = useState<string | null>(null)
    const [reliabilityMsg, setReliabilityMsg] = useState('')
    // Round 6: sitter reports — the private notes sitters send
    // Opeari about a family or a session. Families never see these,
    // not even that they exist; the section renders only for the
    // operator, through the secret-gated function, fail-soft.
    const [sitterReports, setSitterReports] = useState<any[]>([])
    const [sitterReportBusy, setSitterReportBusy] = useState<string | null>(null)
    const [sitterReportMsg, setSitterReportMsg] = useState('')
    // Round 7: the family's private line rides the same queue call;
    // content reports (Village posts/comments) have their own pair.
    const [familyReports, setFamilyReports] = useState<FamilyReportRow[]>([])
    const [familyReportBusy, setFamilyReportBusy] = useState<string | null>(null)
    const [familyReportMsg, setFamilyReportMsg] = useState('')
    const [contentReports, setContentReports] = useState<ContentReportRow[]>([])
    const [contentReportBusy, setContentReportBusy] = useState<string | null>(null)
    const [contentReportMsg, setContentReportMsg] = useState('')
    // Batch 2: "wouldn't book again" flags — a quiet operator flag
    // lands here whenever either side answers No to the reflection's
    // again-question. Neither party ever sees it; nothing emailed.
    const [reflectionFlags, setReflectionFlags] = useState<any[]>([])
    const [reflectionFlagBusy, setReflectionFlagBusy] = useState<string | null>(null)
    const [reflectionFlagMsg, setReflectionFlagMsg] = useState('')

    // Check session on mount
    useEffect(() => {
        const storedSecret = sessionStorage.getItem('admin_secret')
        if (storedSecret) {
            setSecret(storedSecret)
            fetchEntries(storedSecret)
            fetchReliability(storedSecret)
            fetchCaregiverInterest(storedSecret)
            fetchSitterReports(storedSecret)
            fetchReflectionFlags(storedSecret)
            fetchContentReports(storedSecret)
        }
    }, [])

    const handleLogin = (e: React.FormEvent) => {
        e.preventDefault()
        fetchEntries(secret)
        fetchReliability(secret)
        fetchCaregiverInterest(secret)
        fetchSitterReports(secret)
        fetchReflectionFlags(secret)
        fetchContentReports(secret)
    }

    const fetchCaregiverInterest = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-waitlist?kind=caregiver-interest', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.ok) {
                const data = await response.json()
                setCaregiverInterest(Array.isArray(data) ? data : [])
            }
        } catch { /* fail-soft — the section stays hidden */ }
    }

    const fetchEntries = async (adminSecret: string) => {
        setLoading(true)
        setAuthError('')
        try {
            const response = await fetch('/.netlify/functions/get-waitlist', {
                headers: { 'x-admin-secret': adminSecret }
            })

            if (response.status === 401) {
                setAuthError('Invalid Secret')
                setIsAuthenticated(false)
                sessionStorage.removeItem('admin_secret')
            } else if (response.ok) {
                const data = await response.json()
                setIsAuthenticated(true)
                sessionStorage.setItem('admin_secret', adminSecret)

                // Sort: Oldest first (to determine queue position)
                // Then reverse for display (newest first)
                const rawData = data || []
                const sortedByDate = [...rawData].sort((a: any, b: any) =>
                    new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                )

                const withPositions = sortedByDate.map((entry: any, index: number) => ({
                    ...entry,
                    position: index + 1
                }))

                const dashboardView = withPositions.sort((a: any, b: any) =>
                    new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                )

                setEntries(dashboardView)
            } else {
                throw new Error('Failed to fetch')
            }
        } catch (err) {
            console.error(err)
            setAuthError('Error connecting to server')
        } finally {
            setLoading(false)
        }
    }

    // Reliability build: the review queue fetch + Breada's taps.
    // Both go through the fail-closed admin functions; a failure
    // here never disturbs the waitlist itself.
    const fetchReliability = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-reliability', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.ok) {
                const data = await response.json()
                setReliabilityFlags(Array.isArray(data?.flags) ? data.flags : [])
            }
        } catch { /* fail-soft — the queue section stays hidden */ }
    }

    const resolveFlag = async (flag: any, action: 'reviewed' | 'suspend' | 'reinstate') => {
        if (action === 'suspend' && !window.confirm(`Suspend ${flag.member_label}? She leaves community discovery until you reinstate her. Nothing is deleted.`)) return
        if (action === 'reinstate' && !window.confirm(`Reinstate ${flag.member_label}? She becomes discoverable again.`)) return
        setReliabilityBusy(flag.id)
        setReliabilityMsg('')
        try {
            const response = await fetch('/.netlify/functions/resolve-reliability', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ flagId: flag.id, action })
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data?.error || 'Could not update the flag.')
            setReliabilityMsg(action === 'suspend'
                ? `${flag.member_label} is suspended — she is out of community discovery.`
                : action === 'reinstate'
                    ? `${flag.member_label} is reinstated.`
                    : `${flag.member_label} marked reviewed.`)
            fetchReliability(secret)
        } catch (err: any) {
            setReliabilityMsg(err?.message || 'Could not update the flag.')
        } finally {
            setReliabilityBusy(null)
        }
    }

    // Round 6: the sitter-report queue — same fail-soft shape as
    // the reliability queue; the only state change is "reviewed."
    const fetchSitterReports = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-sitter-reports', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.ok) {
                const data = await response.json()
                setSitterReports(Array.isArray(data?.reports) ? data.reports : [])
                setFamilyReports(Array.isArray(data?.familyReports) ? data.familyReports : [])
            }
        } catch { /* fail-soft — the section stays hidden */ }
    }

    // Round 7: resolving a family report — the same single state
    // change through the same function, told which table.
    const resolveFamilyReport = async (report: FamilyReportRow) => {
        setFamilyReportBusy(report.id)
        setFamilyReportMsg('')
        try {
            const response = await fetch('/.netlify/functions/resolve-sitter-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ reportId: report.id, action: 'reviewed', kind: 'family' })
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data?.error || 'Could not update the report.')
            setFamilyReportMsg(`Marked reviewed — ${report.reporter_label}'s report about ${report.caregiver_label}.`)
            fetchSitterReports(secret)
        } catch (err) {
            setFamilyReportMsg(err instanceof Error ? err.message : 'Could not update the report.')
        } finally {
            setFamilyReportBusy(null)
        }
    }

    // Round 7: the content-reports queue — Village posts and
    // comments members flagged. Readable and actioned here at last.
    const fetchContentReports = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-content-reports', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.ok) {
                const data = await response.json()
                setContentReports(Array.isArray(data?.reports) ? data.reports : [])
            }
        } catch { /* fail-soft — the section stays hidden */ }
    }

    const resolveContentReport = async (report: ContentReportRow, action: 'reviewed' | 'removed') => {
        setContentReportBusy(report.id)
        setContentReportMsg('')
        try {
            const response = await fetch('/.netlify/functions/resolve-content-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ reportId: report.id, action })
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data?.error || 'Could not update the report.')
            setContentReportMsg(action === 'removed'
                ? `Removed the reported ${report.item_type} and closed ${report.reporter_label}'s report.`
                : `Marked reviewed — ${report.reporter_label}'s report stays on record, the content stays up.`)
            fetchContentReports(secret)
        } catch (err) {
            setContentReportMsg(err instanceof Error ? err.message : 'Could not update the report.')
        } finally {
            setContentReportBusy(null)
        }
    }

    const resolveSitterReport = async (report: any) => {
        setSitterReportBusy(report.id)
        setSitterReportMsg('')
        try {
            const response = await fetch('/.netlify/functions/resolve-sitter-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ reportId: report.id, action: 'reviewed' })
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data?.error || 'Could not update the report.')
            setSitterReportMsg(`Marked reviewed — ${report.reporter_label}'s report about ${report.family_label}.`)
            fetchSitterReports(secret)
        } catch (err: any) {
            setSitterReportMsg(err?.message || 'Could not update the report.')
        } finally {
            setSitterReportBusy(null)
        }
    }

    // Batch 2: the "No" flag queue — same fail-soft shape, same
    // single state change ("reviewed").
    const fetchReflectionFlags = async (adminSecret: string) => {
        try {
            const response = await fetch('/.netlify/functions/get-reflection-flags', {
                headers: { 'x-admin-secret': adminSecret }
            })
            if (response.ok) {
                const data = await response.json()
                setReflectionFlags(Array.isArray(data?.flags) ? data.flags : [])
            }
        } catch { /* fail-soft — the section stays hidden */ }
    }

    const resolveReflectionFlag = async (flag: any) => {
        setReflectionFlagBusy(flag.id)
        setReflectionFlagMsg('')
        try {
            const response = await fetch('/.netlify/functions/resolve-reflection-flag', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ flagId: flag.id, action: 'reviewed' })
            })
            const data = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(data?.error || 'Could not update the flag.')
            setReflectionFlagMsg(`Marked reviewed — ${flag.answered_by_label} wouldn't book ${flag.about_label} again.`)
            fetchReflectionFlags(secret)
        } catch (err: any) {
            setReflectionFlagMsg(err?.message || 'Could not update the flag.')
        } finally {
            setReflectionFlagBusy(null)
        }
    }

    const reliabilityCountLine = (flag: any): string => {
        const c = flag.counts
        if (!c) return `${flag.event_count} at the crossing`
        const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
        if (flag.reason === 'sitter_reliability') {
            return `${c.sitter.total} of ${c.sitter.threshold} in the last 90 days — ${plural(c.sitter.cancels, 'cancellation', 'cancellations')}, ${plural(c.sitter.no_shows, 'no-show', 'no-shows')}`
        }
        return `${c.family.total} of ${c.family.threshold} in the last 90 days — ${plural(c.family.late_cancels, 'late cancellation', 'late cancellations')}, ${plural(c.family.no_shows, 'no-show', 'no-shows')}`
    }

    const reliabilityEventLine = (ev: any): string => {
        const when = new Date(ev.occurred_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        const kind = ev.event_kind === 'sitter_cancel' ? 'Cancelled care'
            : ev.event_kind === 'sitter_no_show' ? 'No-show'
            : ev.event_kind === 'family_late_cancel' ? 'Late cancellation'
            : 'Family no-show'
        const day = ev.sit_date ? new Date(`${ev.sit_date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''
        return `${kind} — noted ${when}${day ? `, care was ${day}` : ''}`
    }

    // Build #1: approval creates the account server-side and emails
    // a temporary password — there is no invite link anymore. The
    // function answers with a state; say plainly which one happened.
    const approvalMessage = (entry: WaitlistEntry, data: any) => {
        if (data?.state === 'already_member') {
            return `${entry.first_name} is already a member — nothing was changed, and no email was sent.`
        }
        if (data?.state === 'welcomed_existing_account') {
            return `Approved. ${entry.first_name} already had a login, so the welcome email points them to sign in with their own password — no password was changed.`
        }
        if (data?.emailSent) {
            return `Approved — ${entry.first_name}'s account is created and the welcome email (with a temporary password) was sent to ${entry.email}.`
        }
        return `Account created for ${entry.first_name}, but the welcome email failed to send. They can still get in: "Forgot your password?" on the sign-in page emails them a temporary password.`
    }

    const handleApprove = async (entry: WaitlistEntry) => {
        if (!confirm(`Approve ${entry.first_name}? This creates their Opeari account and emails them a temporary password.`)) return

        try {
            const res = await fetch('/.netlify/functions/approve-waitlist-user', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-secret': secret
                },
                body: JSON.stringify({ id: entry.id })
            })

            if (res.ok) {
                const data = await res.json();
                alert(approvalMessage(entry, data))
                fetchEntries(secret) // Refresh
            } else {
                alert('Approval failed')
            }
        } catch (err) {
            console.error(err)
            alert('Error approving user')
        }
    }

    const handleReject = async (entry: WaitlistEntry) => {
        if (!confirm(`Reject ${entry.first_name}?`)) return

        try {
            const res = await fetch('/.netlify/functions/reject-waitlist-user', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-secret': secret
                },
                body: JSON.stringify({ id: entry.id })
            })

            if (res.ok) {
                fetchEntries(secret)
            }
        } catch (err) {
            console.error(err)
        }
    }

    const handleReset = async (entry: WaitlistEntry) => {
        if (!confirm(`Reset ${entry.first_name} to PENDING? They will need to be re-approved.`)) return

        try {
            const res = await fetch('/.netlify/functions/reset-waitlist-status', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-secret': secret
                },
                body: JSON.stringify({ id: entry.id })
            })

            if (res.ok) {
                fetchEntries(secret)
            } else {
                alert('Reset failed')
            }
        } catch (err) {
            console.error(err)
            alert('Error resetting user')
        }
    }

    const handleResend = async (entry: WaitlistEntry) => {
        // Build #1: "resend" runs the approval again. Approval is
        // idempotent — if they have no account yet it creates one and
        // emails a temporary password; if they are already a member
        // it changes nothing (and never resets their password).
        if (!confirm(`Run approval again for ${entry.email}? If they don't have an account yet, this creates one and emails a temporary password. If they're already a member, nothing changes.`)) return

        try {
            const res = await fetch('/.netlify/functions/approve-waitlist-user', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-secret': secret
                },
                body: JSON.stringify({ id: entry.id })
            })

            if (res.ok) {
                const data = await res.json();
                alert(approvalMessage(entry, data))
                fetchEntries(secret)
            } else {
                alert('Resend failed')
            }
        } catch (err) {
            console.error(err)
            alert('Error resending invite')
        }
    }

    const toggleRow = (id: string) => {
        if (expandedId === id) {
            setExpandedId(null)
        } else {
            setExpandedId(id)
        }
    }

    // Helper to format Role/Type
    const formatRole = (role: string) => {
        switch (role) {
            case 'family': return <span className="px-2 py-1 bg-blue-100 text-blue-800 rounded-full text-xs font-bold">Find Care</span>
            case 'caregiver': return <span className="px-2 py-1 bg-emerald-100 text-emerald-800 rounded-full text-xs font-bold">Give Care</span>
            case 'both': return <span className="px-2 py-1 bg-purple-100 text-purple-800 rounded-full text-xs font-bold">Both</span>
            default: return <span className="px-2 py-1 bg-[#EAF3EE] text-[#546E5C] rounded-full text-xs">{role}</span>
        }
    }

    // Helper to format Referral
    const formatReferral = (source?: string, name?: string, detail?: string) => {
        if (!source && !name) {
            return (
                <span className="text-[#546E5C] bg-[#EAF3EE] px-2 py-1 rounded text-xs font-medium">
                    No referral
                </span>
            )
        }

        // Handle "No Referral" explicit value if DB stores it that way
        if (source === 'no_referral' || source === '') {
            return (
                <span className="text-[#546E5C] bg-[#EAF3EE] px-2 py-1 rounded text-xs font-medium">
                    No referral
                </span>
            )
        }

        let label = source?.replace(/_/g, ' ') || 'Unknown'// e.g. social_media -> social media
        if (label === 'friend') label = 'Friend'
        if (label === 'parent group') label = 'Parent Grp'
        if (label === 'referral code') label = 'Code' // if source was 'referral_code'
        if (label === 'search') label = 'Google'
        // Specific channels (2026-12-08): the platforms are the
        // answer now, not a sub-field — proper casing, since the
        // capitalize class would render 'Tiktok'.
        if (label === 'tiktok') label = 'TikTok'
        if (label === 'instagram') label = 'Instagram'
        if (label === 'facebook') label = 'Facebook'

        // Source detail (2026-12-08): legacy 'social_media' rows
        // carry the platform here ('facebook' | 'instagram' |
        // 'tiktok' | 'nextdoor' | 'other'); new rows carry the
        // Facebook group name or the Other free text.
        const SOCIAL_PLATFORM_LABELS: Record<string, string> = {
            facebook: 'Facebook',
            instagram: 'Instagram',
            tiktok: 'TikTok',
            nextdoor: 'Nextdoor',
            other: 'Other',
        }
        const detailLine = !detail
            ? ''
            : source === 'social_media'
                ? `via ${SOCIAL_PLATFORM_LABELS[detail] || detail}`
                : source === 'facebook'
                    ? `Group: ${detail}`
                    : source === 'other'
                        ? detail
                        : ''

        return (
            <div className="flex flex-col text-xs">
                <span className="font-semibold text-opeari-text-secondary capitalize">{label}</span>
                {detailLine && <span className="text-opeari-heading italic">{detailLine}</span>}
                {name && <span className="text-opeari-heading italic">Referred by: {name}</span>}
            </div>
        )
    }

    // Build #6 — the referral lane: a row whose referrer is a
    // FACT (attached from a resolved code at submission, or
    // matched to a member's saved email invite) sorts above every
    // cold row, in every filter view. The sort is stable, so the
    // existing order survives inside each group, and the position
    // numbers stay the true queue positions. Free-text "who
    // referred you" answers do NOT enter the lane — anyone can
    // type a name; a resolved code (or a saved invite) is proof.
    const referralOf = (e: WaitlistEntry): { name: string; viaEmail: boolean; sitterInvited?: boolean; linkReferred?: boolean } | null => {
        // Batch 3: a sitter invitation is the strongest referral
        // fact there is — the RPC composed the display server-side
        // from the sitter's own row, so even the referred_by text
        // on such a row is a fact, not free text.
        if (e.invited_by_member_id) {
            return { name: e.referrer_display || e.referred_by || 'Their sitter', viaEmail: false, sitterInvited: true }
        }
        // Batch 4: a structured referral through the public link —
        // submitted on the record, attached by match, awaiting
        // conversion at approval. Same lane, its own marker.
        if (e.link_referrer_display) {
            return { name: e.link_referrer_display, viaEmail: false, linkReferred: true }
        }
        if (e.referrer_display) return { name: e.referrer_display, viaEmail: false }
        if (e.email_referrer_display) return { name: e.email_referrer_display, viaEmail: true }
        return null
    }

    // #119 reader: plain operator words for the connection step.
    // needs_personal_review wins if it ever disagrees with the
    // type (it is the routing flag). Display only — no sort,
    // filter, score, or approval behavior rides on this.
    const connectionOf = (e: WaitlistEntry): { short: string; detail: string; personal: boolean } | null => {
        if (e.needs_personal_review || e.connection_type === 'no_connection_yet') {
            return {
                short: 'Needs personal review',
                detail: 'No connection stated on that form — flagged for personal review, one by one. A routing flag, not a penalty.',
                personal: true,
            }
        }
        if (e.connection_type === 'known_by_member') {
            const name = (e.connection_person_name || '').trim()
            return {
                short: name ? `Knows ${name} (stated)` : 'Someone in Opeari knows them (stated)',
                detail: name
                    ? `Named ${name} as a connection — stated on their form; this field alone is not a verified referral.`
                    : 'Stated a connection, but no name was given — this field alone is not a verified referral.',
                personal: false,
            }
        }
        if (e.connection_type === 'referring_caretaker') {
            return {
                short: 'Referring a caretaker (stated intent)',
                detail: 'Stated they have a caregiver to recommend. Intent only: a referral record exists only if a name plus a reachable contact were given and submit-referral stored it.',
                personal: false,
            }
        }
        if (e.connection_type) {
            return { short: `Connection: ${e.connection_type}`, detail: `Unrecognised connection_type "${e.connection_type}" on the row.`, personal: false }
        }
        return null
    }

    const filteredEntries = (filter === 'all'
        ? entries
        : entries.filter(e => (e.status || 'pending') === filter))
        .slice()
        .sort((a, b) => Number(referralOf(b) !== null) - Number(referralOf(a) !== null))

    // Service-interest counts across ALL waitlist rows (not the
    // current filter): how many hands are up per service. Caregiver
    // profiles carry the supply side of the same gauge — the count
    // query for that side lives in the build's evidence packet.
    const serviceInterestCounts = Object.keys(SERVICE_INTEREST_LABELS).map((value) => ({
        value,
        label: SERVICE_INTEREST_LABELS[value],
        count: entries.filter(e => (e.service_interests || []).includes(value)).length,
    }))
    const serviceInterestTotal = serviceInterestCounts.reduce((sum, c) => sum + c.count, 0)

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
                        placeholder="Enter Admin Secret"
                        className="w-full p-3 border border-opeari-border rounded-lg mb-4 focus:ring-2 focus:ring-opeari-green focus:outline-none"
                        autoFocus
                    />
                    <button type="submit" disabled={loading} className="w-full bg-opeari-green text-white py-3 rounded-lg font-bold hover:bg-opeari-green-dark transition-colors">
                        {loading ? 'Verifying...' : 'Login'}
                    </button>
                </form>
            </div>
        )
    }

    return (
        <div className="min-h-screen bg-opeari-bg p-8 max-md:p-4">
            <div className="max-w-7xl mx-auto">
                <div className="flex justify-between items-center mb-8">
                    <div className="flex items-center gap-4">
                        <Link to="/"><img src={logoImg} alt="Opeari" className="h-10" /></Link>
                        <h1 className="text-2xl font-bold text-opeari-heading">Waitlist Admin</h1>
                    </div>
                    <div className="flex gap-2">
                        <Link to="/admin-dashboard" className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] hover:bg-[#8BD7C7]/30">
                            Operator Dashboard
                        </Link>
                        {['pending', 'approved', 'rejected', 'converted', 'all'].map((f) => (
                            <button
                                key={f}
                                onClick={() => setFilter(f as any)}
                                className={`px-4 py-2 rounded-lg text-sm font-bold capitalize transition-colors ${filter === f
                                    ? 'bg-[#1E6B4E] text-white shadow-md'
                                    : 'bg-white text-[#1E6B4E] hover:bg-[#8BD7C7]/30'
                                    }`}
                            >
                                {f}
                            </button>
                        ))}
                        <button
                            onClick={() => {
                                sessionStorage.removeItem('admin_secret')
                                setIsAuthenticated(false)
                                setSecret('')
                            }}
                            className="ml-4 px-4 py-2 text-sm text-red-600 hover:text-red-800 hover:bg-red-50 rounded-lg"
                        >
                            Logout
                        </button>
                    </div>
                </div>

                {/* Service interests (2026-12-05): hands up per
                    service, from the waitlist form's "What else
                    would you use Opeari for?" — demand side only;
                    caregiver profiles carry the supply side. */}
                {isAuthenticated && serviceInterestTotal > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border p-6 mb-8">
                        <h2 className="text-lg font-bold text-opeari-heading m-0">Service interest — hands up</h2>
                        <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                            {serviceInterestCounts.map(c => `${c.label}: ${c.count}`).join(' · ')}
                            {' '}— from the waitlist form. Interest only; none of these services are offered yet.
                        </p>
                    </div>
                )}

                {/* Reliability build: the review queue. A flag is a
                    prompt for Breada's judgment, never an automatic
                    punishment — the buttons below are the only way a
                    flag changes state. */}
                {isAuthenticated && reliabilityFlags.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-6 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Reliability review</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Members who reached the line — 3 cancellations or no-shows for a sitter, 5 late cancellations or no-shows for a family, in the last 90 days. Reviewing a flag changes nothing for the member; suspending a sitter takes her out of community discovery until you reinstate her.
                            </p>
                            {reliabilityMsg && <p className="text-sm font-bold text-[#1E6B4E] mt-3 mb-0">{reliabilityMsg}</p>}
                        </div>
                        <div className="divide-y divide-[#E8F5F0]">
                            {reliabilityFlags.map((flag) => (
                                <div key={flag.id} className="p-6">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-bold text-opeari-heading m-0">
                                                {flag.member_label}
                                                <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                    {flag.reason === 'sitter_reliability' ? 'Sitter' : 'Family'}
                                                </span>
                                                {flag.status === 'suspended' && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-[#B3261E]">Suspended</span>
                                                )}
                                            </p>
                                            <p className="text-sm text-[#2F3E34] mt-1 mb-0">{reliabilityCountLine(flag)}</p>
                                            <p className="text-xs text-opeari-text-secondary mt-1 mb-0">
                                                Flagged {new Date(flag.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                            </p>
                                            {Array.isArray(flag.events) && flag.events.length > 0 && (
                                                <ul className="mt-2 mb-0 pl-4 text-sm text-[#2F3E34]">
                                                    {flag.events.map((ev: any, i: number) => (
                                                        <li key={i}>{reliabilityEventLine(ev)}</li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                        <div className="flex gap-2">
                                            {flag.status === 'open' && (
                                                <>
                                                    <button
                                                        onClick={() => resolveFlag(flag, 'reviewed')}
                                                        disabled={reliabilityBusy === flag.id}
                                                        className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] border border-[#8BD7C7] hover:bg-[#8BD7C7]/20 disabled:opacity-50"
                                                    >
                                                        Mark reviewed
                                                    </button>
                                                    {flag.reason === 'sitter_reliability' && (
                                                        <button
                                                            onClick={() => resolveFlag(flag, 'suspend')}
                                                            disabled={reliabilityBusy === flag.id}
                                                            className="px-4 py-2 rounded-lg text-sm font-bold bg-[#B3261E] text-white hover:opacity-90 disabled:opacity-50"
                                                        >
                                                            Suspend
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                            {flag.status === 'suspended' && (
                                                <button
                                                    onClick={() => resolveFlag(flag, 'reinstate')}
                                                    disabled={reliabilityBusy === flag.id}
                                                    className="px-4 py-2 rounded-lg text-sm font-bold bg-[#1E6B4E] text-white hover:opacity-90 disabled:opacity-50"
                                                >
                                                    Reinstate
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Round 6: sitter reports — what sitters tell Opeari
                    privately about a family or a session. The family
                    never sees a report, its note, or that it exists;
                    "reviewed" is the only state change, and nothing
                    notifies anyone. */}
                {isAuthenticated && sitterReports.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-6 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Sitter reports</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Private notes from sitters, sent to Opeari only. The family never sees these — not the note, not the flag, not that a report exists. A report marked "Needs support" also emailed you when it came in.
                            </p>
                            {sitterReportMsg && <p className="text-sm font-bold text-[#1E6B4E] mt-3 mb-0">{sitterReportMsg}</p>}
                        </div>
                        <div className="divide-y divide-[#E8F5F0]">
                            {sitterReports.map((report) => (
                                <div key={report.id} className="p-6">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-bold text-opeari-heading m-0">
                                                {report.reporter_label}
                                                <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                    about {report.family_label}
                                                </span>
                                                {report.needs_support && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-[#B3261E]">Needs support</span>
                                                )}
                                                {report.status === 'reviewed' && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">Reviewed</span>
                                                )}
                                            </p>
                                            <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                {report.reason_label}
                                                {report.booking ? ` — ${report.booking.sit_date}${report.booking.children_names ? `, care for ${report.booking.children_names}` : ''}` : ''}
                                                {report.source === 'contact' ? ' · sent during the booking' : ' · sent at end of care'}
                                            </p>
                                            {report.note && (
                                                <p className="text-sm text-[#2F3E34] mt-2 mb-0 italic">“{report.note}”</p>
                                            )}
                                            <p className="text-xs text-opeari-text-secondary mt-1 mb-0">
                                                {new Date(report.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                                {report.sit_id && <> · <Link to={`/sits/${report.sit_id}`} className="text-[#1E6B4E] hover:underline">Open the care page</Link></>}
                                            </p>
                                        </div>
                                        {report.status === 'open' && (
                                            <button
                                                onClick={() => resolveSitterReport(report)}
                                                disabled={sitterReportBusy === report.id}
                                                className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] border border-[#8BD7C7] hover:bg-[#8BD7C7]/20 disabled:opacity-50"
                                            >
                                                Mark reviewed
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Round 7: family reports — the mirror queue. What
                    families tell Opeari privately about a booking;
                    the sitter never sees a report, its note, or
                    that it exists. Same single state change. */}
                {isAuthenticated && familyReports.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-6 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Family reports</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Private notes from families, sent to Opeari only. The sitter never sees these — not the note, not the flag, not that a report exists. A report marked "Needs support" also emailed you when it came in.
                            </p>
                            {familyReportMsg && <p className="text-sm font-bold text-[#1E6B4E] mt-3 mb-0">{familyReportMsg}</p>}
                        </div>
                        <div className="divide-y divide-[#E8F5F0]">
                            {familyReports.map((report) => (
                                <div key={report.id} className="p-6">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-bold text-opeari-heading m-0">
                                                {report.reporter_label}
                                                <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                    about {report.caregiver_label}
                                                </span>
                                                {report.needs_support && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-[#B3261E]">Needs support</span>
                                                )}
                                                {report.status === 'reviewed' && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">Reviewed</span>
                                                )}
                                            </p>
                                            <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                {report.reason_label}
                                                {report.booking ? ` — ${report.booking.sit_date}${report.booking.children_names ? `, care for ${report.booking.children_names}` : ''}` : ''}
                                                {report.source === 'contact' ? ' · sent during the booking' : ' · sent at end of care'}
                                            </p>
                                            {report.note && (
                                                <p className="text-sm text-[#2F3E34] mt-2 mb-0 italic">“{report.note}”</p>
                                            )}
                                            <p className="text-xs text-opeari-text-secondary mt-1 mb-0">
                                                {new Date(report.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                                {report.sit_id && <> · <Link to={`/sits/${report.sit_id}`} className="text-[#1E6B4E] hover:underline">Open the care page</Link></>}
                                            </p>
                                        </div>
                                        {report.status === 'open' && (
                                            <button
                                                onClick={() => resolveFamilyReport(report)}
                                                disabled={familyReportBusy === report.id}
                                                className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] border border-[#8BD7C7] hover:bg-[#8BD7C7]/20 disabled:opacity-50"
                                            >
                                                Mark reviewed
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Round 7: content reports — Village posts and
                    comments members flagged. Until now these rows
                    were written and never read; here they can be
                    judged in place and the content removed. */}
                {isAuthenticated && contentReports.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-6 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Content reports</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Posts and comments members reported in the Village. Reviewing keeps the content up; removing takes it down. Either way the report closes and stays on record.
                            </p>
                            {contentReportMsg && <p className="text-sm font-bold text-[#1E6B4E] mt-3 mb-0">{contentReportMsg}</p>}
                        </div>
                        <div className="divide-y divide-[#E8F5F0]">
                            {contentReports.map((report) => (
                                <div key={report.id} className="p-6">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-bold text-opeari-heading m-0">
                                                {report.reporter_label}
                                                <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                    reported a {report.item_type} by {report.reported_label}
                                                </span>
                                                {report.status !== 'pending' && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                        {report.action_taken === 'removed' ? 'Content removed' : 'Reviewed'}
                                                    </span>
                                                )}
                                            </p>
                                            <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                Reason: {report.reason}
                                                {report.description ? ` — ${report.description}` : ''}
                                            </p>
                                            {report.item_content && (
                                                <p className="text-sm text-[#2F3E34] mt-2 mb-0 italic">“{report.item_content}”</p>
                                            )}
                                            <p className="text-xs text-opeari-text-secondary mt-1 mb-0">
                                                {new Date(report.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                            </p>
                                        </div>
                                        {report.status === 'pending' && (
                                            <div className="flex gap-2">
                                                <button
                                                    onClick={() => resolveContentReport(report, 'reviewed')}
                                                    disabled={contentReportBusy === report.id}
                                                    className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] border border-[#8BD7C7] hover:bg-[#8BD7C7]/20 disabled:opacity-50"
                                                >
                                                    Mark reviewed
                                                </button>
                                                <button
                                                    onClick={() => resolveContentReport(report, 'removed')}
                                                    disabled={contentReportBusy === report.id}
                                                    className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#B3261E] border border-[#B3261E]/40 hover:bg-[#FDECEA] disabled:opacity-50"
                                                >
                                                    Remove content
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Batch 2: "wouldn't book again" — the quiet flag
                    from the reflection's again-question. Operator-
                    only by construction (the table has no app-role
                    grants at all); neither party sees the flag, its
                    note, or that it exists. "Reviewed" is the only
                    state change, and nothing notifies anyone. */}
                {isAuthenticated && reflectionFlags.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-6 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Wouldn&rsquo;t book again</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Quiet flags from the end-of-care reflection, when either side answered &ldquo;No&rdquo; to booking again. Neither side ever sees these — not the flag, not that it exists. The answer itself still reaches the other person on the normal blind reveal; this flag is only for you.
                            </p>
                            {reflectionFlagMsg && <p className="text-sm font-bold text-[#1E6B4E] mt-3 mb-0">{reflectionFlagMsg}</p>}
                        </div>
                        <div className="divide-y divide-[#E8F5F0]">
                            {reflectionFlags.map((flag) => (
                                <div key={flag.id} className="p-6">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <p className="font-bold text-opeari-heading m-0">
                                                {flag.answered_by_label} wouldn&rsquo;t book {flag.about_label} again
                                                <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">
                                                    {flag.side === 'family' ? 'the family answered' : 'the sitter answered'}
                                                </span>
                                                {flag.status === 'reviewed' && (
                                                    <span className="ml-2 text-xs font-bold uppercase tracking-wider text-opeari-text-secondary">Reviewed</span>
                                                )}
                                            </p>
                                            {flag.booking && (
                                                <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                    {flag.booking.sit_date}{flag.booking.children_names ? ` — care for ${flag.booking.children_names}` : ''}
                                                </p>
                                            )}
                                            {Array.isArray(flag.answerer_tags) && flag.answerer_tags.length > 0 && (
                                                <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                    What they said went well: {flag.answerer_tags.join(', ')}
                                                </p>
                                            )}
                                            {flag.other_again && (
                                                <p className="text-sm text-[#2F3E34] mt-1 mb-0">
                                                    The other side answered: {flag.other_again === 'yes' ? 'Yes' : flag.other_again === 'if_needed' ? 'If needed' : 'No'}
                                                </p>
                                            )}
                                            <p className="text-xs text-opeari-text-secondary mt-1 mb-0">
                                                {new Date(flag.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                                {flag.sit_id && <> · <Link to={`/sits/${flag.sit_id}`} className="text-[#1E6B4E] hover:underline">Open the care page</Link></>}
                                            </p>
                                        </div>
                                        {flag.status === 'open' && (
                                            <button
                                                onClick={() => resolveReflectionFlag(flag)}
                                                disabled={reflectionFlagBusy === flag.id}
                                                className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] border border-[#8BD7C7] hover:bg-[#8BD7C7]/20 disabled:opacity-50"
                                            >
                                                Mark reviewed
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Fix pass: caregiver interest — submissions from the
                    public /caregiver-interest page (the Facebook-group
                    sitter door), beside the waitlist they feed into.
                    Read-only here: the follow-up is Breada's, by email. */}
                {isAuthenticated && caregiverInterest.length > 0 && (
                    <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden mb-8">
                        <div className="p-5 border-b border-opeari-border">
                            <h2 className="text-lg font-bold text-opeari-heading m-0">Caregiver interest</h2>
                            <p className="text-sm text-opeari-text-secondary mt-1 mb-0">
                                Sitters who raised a hand on the public caregiver page. They are not on the waitlist yet — invite the promising ones to it.
                            </p>
                        </div>
                        <div className="divide-y divide-opeari-border">
                            {caregiverInterest.map((row: any) => (
                                <div key={row.id} className="p-5 flex flex-wrap gap-x-8 gap-y-2 items-baseline">
                                    <div className="font-bold text-opeari-heading">{row.first_name} {row.last_name}</div>
                                    <a href={`mailto:${row.email}`} className="text-sm text-[#1E6B4E] hover:underline font-medium">{row.email}</a>
                                    {row.zip && <div className="text-sm text-opeari-text-secondary font-mono">{row.zip}</div>}
                                    {row.role && <div className="text-sm text-opeari-text-secondary">{CARETAKER_SERVICE_LABELS[row.role] || row.role}</div>}
                                    {row.experience && <div className="text-sm text-opeari-text-secondary">{row.experience}</div>}
                                    <div className="text-xs text-opeari-text-secondary">
                                        {new Date(row.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                    </div>
                                    {row.notes && <div className="w-full text-sm text-opeari-text-secondary italic">“{row.notes}”</div>}
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <div className="bg-white rounded-2xl shadow-sm border border-opeari-border overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead className="bg-opeari-bg-secondary border-b border-opeari-border">
                                <tr>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">#</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Date</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Name</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Email</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Zip</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Type</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider">Referral</th>
                                    <th className="p-4 font-bold text-opeari-heading text-sm uppercase tracking-wider text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-opeari-border">
                                {filteredEntries.map((entry) => (
                                    <>
                                        <tr
                                            key={entry.id}
                                            className={`transition-colors cursor-pointer ${entry.status === 'rejected' ? 'bg-[#e8f5f0] opacity-60' : 'hover:bg-opeari-bg'} ${expandedId === entry.id ? 'bg-opeari-bg-secondary' : ''} ${referralOf(entry) ? 'bg-[#FFF6F0]' : ''}`}
                                            style={referralOf(entry) ? { boxShadow: 'inset 4px 0 0 #F8C3B3' } : undefined}
                                            onClick={() => toggleRow(entry.id)}
                                        >
                                            <td className="p-4 text-opeari-heading font-bold">#{entry.position}</td>
                                            <td className="p-4 text-opeari-text-secondary text-sm whitespace-nowrap">
                                                <div className="font-bold">{new Date(entry.created_at).toLocaleDateString()}</div>
                                                <div className="text-xs opacity-70">{new Date(entry.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                                            </td>
                                            <td className="p-4 font-medium text-opeari-heading">
                                                {entry.first_name} {entry.last_name}
                                                {entry.status === 'approved' && <span className="ml-2 px-2 py-0.5 bg-green-100 text-green-700 text-[10px] rounded-full uppercase tracking-wider font-bold">Approved</span>}
                                                {entry.status === 'converted' && <span className="ml-2 px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] rounded-full uppercase tracking-wider font-bold">Converted</span>}
                                            </td>
                                            <td className="p-4 text-opeari-text-secondary text-sm">{entry.email}</td>
                                            <td className="p-4 text-opeari-text-secondary text-sm font-mono">{entry.zip_code}</td>
                                            <td className="p-4">
                                                {formatRole(entry.role)}
                                            </td>
                                            <td className="p-4">
                                              <div className="flex flex-col gap-1.5 items-start">
                                                {referralOf(entry) ? (
                                                    <div className="flex flex-col gap-1 items-start">
                                                        <span className="px-2 py-1 rounded-full text-xs font-bold bg-[#F8C3B3] text-[#1E6B4E]">
                                                            Referred by {referralOf(entry)!.name}
                                                        </span>
                                                        <span className="text-[11px] font-semibold text-[#9C4A1F] uppercase tracking-wide">
                                                            {referralOf(entry)!.sitterInvited
                                                                ? 'Sitter-invited · referral lane'
                                                                : referralOf(entry)!.linkReferred
                                                                    ? 'Referral lane · via referral link'
                                                                    : referralOf(entry)!.viaEmail ? 'Referral lane · invited by email' : 'Referral lane'}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    formatReferral(entry.hear_about_us, entry.referred_by, entry.hear_about_us_detail)
                                                )}
                                                {connectionOf(entry) && (
                                                    <span className={connectionOf(entry)!.personal
                                                        ? 'px-2 py-1 rounded-lg text-xs font-bold bg-[#1E6B4E] text-white'
                                                        : 'px-2 py-1 rounded-lg text-xs font-semibold bg-[#E6F2ED] text-[#1E6B4E] border border-[#8BD7C7]'}>
                                                        {connectionOf(entry)!.short}
                                                    </span>
                                                )}
                                              </div>
                                            </td>
                                            <td className="p-4 text-right" onClick={(e) => e.stopPropagation()}>
                                                {(!entry.status || entry.status === 'pending') && (
                                                    <div className="flex justify-end gap-2">
                                                        <button
                                                            onClick={() => handleReject(entry)}
                                                            className="px-3 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-md transition-colors"
                                                        >
                                                            Reject
                                                        </button>
                                                        <button
                                                            onClick={() => handleApprove(entry)}
                                                            className="px-3 py-1.5 text-xs font-bold text-white bg-[#1E6B4E] hover:bg-[#155a3e] rounded-md transition-colors shadow-sm"
                                                        >
                                                            Approve
                                                        </button>
                                                    </div>
                                                )}

                                                {(entry.status === 'approved' || entry.status === 'converted') && (
                                                    <div className="flex justify-end gap-2 items-center">
                                                        <button
                                                            onClick={() => handleReset(entry)}
                                                            className="text-[10px] font-bold text-[#546E5C] hover:text-[#1E6B4E] border border-[#8BD7C7] hover:border-[#8BD7C7] px-2 py-1 rounded transition-colors"
                                                            title="Reset to Pending"
                                                        >
                                                            Reset
                                                        </button>
                                                        <button
                                                            onClick={() => handleResend(entry)}
                                                            className="text-[10px] font-bold text-[#1E6B4E] hover:text-[#155a3e] hover:bg-[#8BD7C7]/30 px-2 py-1 rounded transition-colors"
                                                        >
                                                            Re-run Approval
                                                        </button>
                                                    </div>
                                                )}
                                                {entry.status === 'rejected' && (
                                                    <div className="flex justify-end gap-2 items-center">
                                                        <button
                                                            onClick={() => handleReset(entry)}
                                                            className="text-[10px] font-bold text-[#546E5C] hover:text-[#1E6B4E] border border-[#8BD7C7] hover:border-[#8BD7C7] px-2 py-1 rounded transition-colors"
                                                            title="Reset to Pending"
                                                        >
                                                            Reset
                                                        </button>
                                                        <span className="text-xs text-[#B3261E] italic px-2">Rejected</span>
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                        {/* Expandable Detail Row */}
                                        {expandedId === entry.id && (
                                            <tr className="bg-opeari-bg">
                                                <td colSpan={8} className="p-0">
                                                    <div className="p-6 grid grid-cols-3 gap-8 text-sm animate-in slide-in-from-top-1 duration-200 border-b border-opeari-border">
                                                        <div>
                                                            <h4 className="font-bold text-opeari-heading mb-2 uppercase tracking-wider text-xs">Application Details</h4>
                                                            {referralOf(entry) && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Referral:</span>
                                                                    <span className="font-medium">
                                                                        Referred by {referralOf(entry)!.name}
                                                                        {referralOf(entry)!.sitterInvited
                                                                            ? ' — invited by their sitter, who has cared for this family'
                                                                            : referralOf(entry)!.viaEmail
                                                                                ? ' — matched to their saved email invite'
                                                                                : ' — attached from their referral link'}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {entry.link_referral_services && entry.link_referral_services.length > 0 && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Care type:</span>
                                                                    <span className="font-medium">
                                                                        {entry.link_referral_services.map(v => CARETAKER_SERVICE_LABELS[v] || v).join(', ')}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            <div className="mb-2">
                                                                <span className="text-opeari-text-secondary inline-block w-24">Connection:</span>
                                                                <span className={`font-medium ${!connectionOf(entry) ? 'text-[#546E5C] italic' : ''}`}>
                                                                    {connectionOf(entry)?.detail || 'Not recorded (skipped, an older signup, or not saved)'}
                                                                </span>
                                                            </div>
                                                            <div className="mb-2">
                                                                <span className="text-opeari-text-secondary inline-block w-20">Timeline:</span>
                                                                <span className={`font-medium ${!entry.looking_for ? 'text-[#546E5C] italic' : ''}`}>
                                                                    {entry.looking_for || 'Not provided'}
                                                                </span>
                                                            </div>
                                                            {entry.travel_interest && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Travel:</span>
                                                                    <span className="font-medium">
                                                                        Would use Opeari while traveling{entry.travel_zip ? <> — ZIP <span className="font-mono">{entry.travel_zip}</span></> : ''}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {entry.service_interests && entry.service_interests.length > 0 && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Also:</span>
                                                                    <span className="font-medium">
                                                                        Interested in {entry.service_interests.map(v => SERVICE_INTEREST_LABELS[v] || v).join(', ')}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {entry.role === 'caregiver' && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Kickoff:</span>
                                                                    <span className="font-medium">
                                                                        {entry.referral_kickoff_sent_at
                                                                            ? <>Referral request emailed to {entry.referrer_family_name ? `${entry.referrer_family_name} ` : ''}{entry.referrer_family_email ? `<${entry.referrer_family_email}> ` : ''}on {new Date(entry.referral_kickoff_sent_at).toLocaleDateString()}</>
                                                                            : entry.referrer_family_email
                                                                                ? <>Pending — family email on file ({entry.referrer_family_email})</>
                                                                                : 'No family email provided'}
                                                                    </span>
                                                                </div>
                                                            )}
                                                            {entry.role !== 'caregiver' && (entry.referrer_family_name || entry.referrer_family_email) && (
                                                                <div className="mb-2">
                                                                    <span className="text-opeari-text-secondary inline-block w-20">Vouch:</span>
                                                                    <span className="font-medium">
                                                                        {entry.referrer_family_name || 'Unnamed'}{entry.referrer_family_email ? <> &lt;{entry.referrer_family_email}&gt;</> : ''} — named on their form; no email sent
                                                                    </span>
                                                                </div>
                                                            )}
                                                            <div className="mb-2">
                                                                <div className="text-opeari-text-secondary mb-1">Why Join:</div>
                                                                {entry.why_join ? (
                                                                    <p className="p-3 bg-white border border-opeari-border rounded-lg text-opeari-text-secondary italic text-xs leading-relaxed">
                                                                        "{entry.why_join}"
                                                                    </p>
                                                                ) : (
                                                                    <span className="text-[#546E5C] italic text-xs">Not provided</span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div>
                                                            <h4 className="font-bold text-opeari-heading mb-2 uppercase tracking-wider text-xs">Verify Identity</h4>
                                                            <div className="mb-2">
                                                                {entry.linkedin_url ? (
                                                                    <a href={getLinkedinUrl(entry.linkedin_url)} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline flex items-center gap-1 font-medium">
                                                                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.239-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.784 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z" /></svg>
                                                                        View LinkedIn Profile
                                                                    </a>
                                                                ) : (
                                                                    <div className="text-[#546E5C] italic flex items-center gap-1">
                                                                        <svg className="w-4 h-4 opacity-50" fill="currentColor" viewBox="0 0 24 24"><path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.239-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.784 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z" /></svg>
                                                                        No LinkedIn provided
                                                                    </div>
                                                                )}

                                                                {entry.instagram_handle && (
                                                                    <a href={getInstagramUrl(entry.instagram_handle)} target="_blank" rel="noreferrer" className="text-pink-600 hover:underline flex items-center gap-1 font-medium mt-1">
                                                                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" /></svg>
                                                                        {entry.instagram_handle}
                                                                    </a>
                                                                )}

                                                                {entry.other_profile_url && (
                                                                    <div className="mt-1">
                                                                        <span className="text-opeari-text-secondary">Other profile: </span>
                                                                        {/* Scheme-normalized with the LinkedIn helper — same rule. */}
                                                                        <a href={getLinkedinUrl(entry.other_profile_url)} target="_blank" rel="noreferrer" className="text-[#1E6B4E] hover:underline font-medium break-all">
                                                                            {entry.other_profile_url}
                                                                        </a>
                                                                    </div>
                                                                )}

                                                                {entry.phone && (
                                                                    <div className="flex items-center gap-1 font-medium mt-1 text-[#17573F]">
                                                                        <Phone size={15} aria-hidden="true" /> <a href={`tel:${entry.phone}`} className="hover:underline">{entry.phone}</a>
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="mt-4"><span className="text-opeari-text-secondary">Referral ID:</span> <span className="font-mono text-xs bg-[#EAF3EE] px-2 py-1 rounded select-all">{entry.id.split('-')[0]}...</span></div>
                                                        </div>
                                                        <div>
                                                            <h4 className="font-bold text-opeari-heading mb-2 uppercase tracking-wider text-xs">Admin Actions</h4>
                                                            <div className="flex flex-col gap-2">
                                                                <button onClick={() => handleApprove(entry)} className="text-left px-3 py-2 bg-[#e8f5f0] hover:bg-green-50 text-green-700 rounded transition-colors text-xs font-bold border border-transparent hover:border-green-200">
                                                                    Currently: {entry.status ? entry.status.toUpperCase() : 'PENDING'}
                                                                </button>
                                                                <div className="text-xs text-[#546E5C] mt-2">
                                                                    Joined: {new Date(entry.created_at).toLocaleString()}
                                                                </div>
                                                                {entry.converted_at && (
                                                                    <div className="text-xs text-blue-600 mt-1 font-bold">
                                                                        Converted: {new Date(entry.converted_at).toLocaleDateString()}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </>
                                ))}
                                {filteredEntries.length === 0 && (
                                    <tr><td colSpan={8} className="p-8 text-center text-opeari-text-secondary">No entries found.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    )
}
