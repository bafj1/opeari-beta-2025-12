import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import TempAvailabilityAdmin from '../components/admin/TempAvailabilityAdmin'

const logoImg = '/logo.svg'

// Admin Matches (2026-12-08): the operator's match console —
// Admin Dashboard v1's working half. Three sections on one
// page, all fed by get-match-console (secret-gated, service
// role) and written through create-introduction:
//
//   1. Live counts, straight from the database.
//   2. The approvals queue: pending waitlist rows WITH the
//      referral evidence attached — the structured referrals
//      that name the person and the ones they submitted. The
//      approve/reject actions themselves stay in the Waitlist
//      Admin (one approval door); this queue is where the
//      decision is READIED.
//   3. The match console: pick a caregiver (or a family), see
//      the ranked candidates with the hard filters applied and
//      the reasons in words, write the why-note, and create
//      the introduction that appears in both members' Matches
//      tabs. Introductions can be marked connected or
//      withdrawn from the list below.

interface Counts {
    waitlistTotal: number
    waitlistPending: number
    membersTotal: number
    introductionsTotal: number
    introductionsPending: number
    introductionsConnected: number
    sessionsCompleted: number
}

interface Candidate {
    caregiverId: string
    familyId: string
    caregiverName: string
    familyName: string
    familyZip: string | null
    familyNeighborhood: string | null
    distanceMiles: number | null
    preciseDistance: boolean
    score: number
    hardPass: boolean
    hardFails: string[]
    reasons: string[]
    kidAgeGroups: string[]
}

const AGE_LABELS: Record<string, string> = {
    infant: 'Infant (0-1yr)', toddler: 'Toddler (1-3yr)', preschool: 'Preschool (3-5yr)',
    school_age: 'School Age (5-12yr)', teen: 'Teen (13+)',
}

export default function AdminMatches() {
    const [secret, setSecret] = useState('')
    const [isAuthenticated, setIsAuthenticated] = useState(false)
    const [authError, setAuthError] = useState('')
    const [loadError, setLoadError] = useState('')
    const [counts, setCounts] = useState<Counts | null>(null)
    const [queue, setQueue] = useState<any[]>([])
    const [introductions, setIntroductions] = useState<any[]>([])
    const [pickers, setPickers] = useState<{ caregivers: any[]; families: any[] }>({ caregivers: [], families: [] })

    const [mode, setMode] = useState<'byCaregiver' | 'byFamily'>('byCaregiver')
    const [selectedId, setSelectedId] = useState('')
    const [candidates, setCandidates] = useState<Candidate[] | null>(null)
    const [whyNote, setWhyNote] = useState('')
    const [actionNote, setActionNote] = useState('')

    const callConsole = useCallback(async (adminSecret: string, qs = '') => {
        const response = await fetch(`/.netlify/functions/get-match-console${qs}`, {
            headers: { 'x-admin-secret': adminSecret },
        })
        if (response.status === 401) {
            sessionStorage.removeItem('admin_secret')
            setIsAuthenticated(false)
            setAuthError('That secret was not accepted.')
            throw new Error('unauthorized')
        }
        if (!response.ok) throw new Error(`Console request failed (${response.status})`)
        return response.json()
    }, [])

    const loadOverview = useCallback(async (adminSecret: string) => {
        try {
            const data = await callConsole(adminSecret)
            setCounts(data.counts)
            setQueue(data.approvalsQueue || [])
            setIntroductions(data.introductions || [])
            setPickers(data.pickers || { caregivers: [], families: [] })
            setIsAuthenticated(true)
            setAuthError('')
            setLoadError('')
            sessionStorage.setItem('admin_secret', adminSecret)
        } catch (err: any) {
            if (err?.message !== 'unauthorized') setLoadError(err?.message || 'Could not load the match console.')
        }
    }, [callConsole])

    useEffect(() => {
        const storedSecret = sessionStorage.getItem('admin_secret')
        if (storedSecret) {
            setSecret(storedSecret)
            loadOverview(storedSecret)
        }
    }, [loadOverview])

    const handleLogin = (e: React.FormEvent) => {
        e.preventDefault()
        loadOverview(secret)
    }

    const loadCandidates = async () => {
        if (!selectedId) return
        setCandidates(null)
        try {
            const qs = mode === 'byCaregiver' ? `?caregiver_id=${selectedId}` : `?family_id=${selectedId}`
            const data = await callConsole(secret, qs)
            setCandidates(data.candidates || [])
        } catch (err: any) {
            setLoadError(err?.message || 'Could not load candidates.')
        }
    }

    const createIntroduction = async (c: Candidate) => {
        setActionNote('')
        try {
            const response = await fetch('/.netlify/functions/create-introduction', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({
                    action: 'create',
                    caregiver_member_id: c.caregiverId,
                    family_member_id: c.familyId,
                    why_note: whyNote,
                }),
            })
            const data = await response.json()
            if (!response.ok) throw new Error(data?.error || 'Create failed')
            setActionNote(data.alreadyExisted
                ? `That pair already has an introduction (${data.introduction.status}).`
                : `Introduction created: ${c.caregiverName} ↔ ${c.familyName}. It is now in both Matches tabs.`)
            setWhyNote('')
            loadOverview(secret)
        } catch (err: any) {
            setActionNote(err?.message || 'Could not create the introduction.')
        }
    }

    const setStatus = async (id: string, status: string) => {
        setActionNote('')
        try {
            const response = await fetch('/.netlify/functions/create-introduction', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ action: 'set_status', id, status }),
            })
            const data = await response.json()
            if (!response.ok) throw new Error(data?.error || 'Update failed')
            loadOverview(secret)
        } catch (err: any) {
            setActionNote(err?.message || 'Could not update the introduction.')
        }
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
                        Open the match console
                    </button>
                </form>
            </div>
        )
    }

    const statCards: { label: string; value: number | undefined }[] = [
        { label: 'Waitlist (all time)', value: counts?.waitlistTotal },
        { label: 'Approvals waiting', value: counts?.waitlistPending },
        { label: 'Members', value: counts?.membersTotal },
        { label: 'Introductions made', value: counts?.introductionsTotal },
        { label: 'Introductions pending', value: counts?.introductionsPending },
        { label: 'Pairs connected', value: counts?.introductionsConnected },
        { label: 'Care sessions completed', value: counts?.sessionsCompleted },
    ]

    const pickerOptions = mode === 'byCaregiver' ? pickers.caregivers : pickers.families

    return (
        <div className="min-h-screen bg-opeari-bg p-8 max-md:p-4">
            <div className="max-w-7xl mx-auto">
                <div className="flex justify-between items-center mb-8 flex-wrap gap-3">
                    <div className="flex items-center gap-4">
                        <Link to="/"><img src={logoImg} alt="Opeari" className="h-10" /></Link>
                        <h1 className="text-2xl font-bold text-opeari-heading">Match Console</h1>
                    </div>
                    <div className="flex gap-2 items-center">
                        <Link to="/admin-dashboard" className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] hover:bg-[#8BD7C7]/30">Operator Dashboard</Link>
                        <Link to="/admin-waitlist" className="px-4 py-2 rounded-lg text-sm font-bold bg-white text-[#1E6B4E] hover:bg-[#8BD7C7]/30">Waitlist Admin</Link>
                    </div>
                </div>

                {loadError && <div className="bg-red-100 text-red-700 p-3 rounded mb-4 text-sm">{loadError}</div>}
                {actionNote && <div className="bg-[#8BD7C7]/30 text-[#1E6B4E] p-3 rounded mb-4 text-sm font-medium">{actionNote}</div>}

                {/* Live counts */}
                <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3 mb-10">
                    {statCards.map(c => (
                        <div key={c.label} className="bg-white rounded-2xl border border-opeari-border p-4">
                            <div className="text-3xl font-bold text-opeari-heading">{c.value ?? '—'}</div>
                            <div className="text-xs text-gray-500 mt-1">{c.label}</div>
                        </div>
                    ))}
                </div>

                <TempAvailabilityAdmin secret={secret} />

                {/* Approvals queue */}
                <h2 className="text-xl font-bold text-opeari-heading mb-3">Approvals queue</h2>
                <p className="text-sm text-gray-500 mb-4 max-w-3xl">
                    Everyone waiting on a decision, with the referral evidence attached. The decision itself
                    is made in the Waitlist Admin — this queue is where you read before you decide.
                </p>
                {queue.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-opeari-border p-6 text-sm text-gray-500 mb-10">
                        Nobody is waiting on an approval right now.
                    </div>
                ) : (
                    <div className="flex flex-col gap-3 mb-10">
                        {queue.map(row => (
                            <div key={row.id} className="bg-white rounded-2xl border border-opeari-border p-5">
                                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                    <span className="font-bold text-opeari-heading">{row.first_name} {row.last_name}</span>
                                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#8BD7C7]/30 text-[#1E6B4E]">{row.role || '—'}</span>
                                    <span className="text-sm text-gray-500">{row.zip_code || ''}</span>
                                    <span className="text-sm text-gray-400">{row.email}</span>
                                </div>
                                {row.looking_for && <p className="text-sm mt-2"><strong>Looking for:</strong> {row.looking_for}</p>}
                                {row.why_join && <p className="text-sm mt-1 text-gray-600">{row.why_join}</p>}
                                {row.referred_by && <p className="text-sm mt-1"><strong>Referred by (their words):</strong> {row.referred_by}</p>}
                                {(row.referralsAbout || []).map((r: any) => (
                                    <div key={r.id} className="mt-2 text-sm bg-[#FFFAF5] border border-[#8BD7C7]/60 rounded-xl px-4 py-3">
                                        <strong>Referral from {r.referrer_name}</strong>
                                        {r.relationship ? ` · ${r.relationship}` : ''}{r.duration ? ` · ${r.duration}` : ''}
                                        {r.note ? <div className="text-gray-600 mt-1">{r.note}</div> : null}
                                    </div>
                                ))}
                                {(row.referralsBy || []).map((r: any) => (
                                    <div key={r.id} className="mt-2 text-sm bg-[#FFFAF5] border border-[#8BD7C7]/60 rounded-xl px-4 py-3">
                                        <strong>They referred:</strong> {r.nanny_name}
                                        {r.note ? <div className="text-gray-600 mt-1">{r.note}</div> : null}
                                    </div>
                                ))}
                                <Link to="/admin-waitlist" className="inline-block mt-3 text-sm font-bold text-[#1E6B4E] underline">
                                    Decide in Waitlist Admin
                                </Link>
                            </div>
                        ))}
                    </div>
                )}

                {/* Match console */}
                <h2 className="text-xl font-bold text-opeari-heading mb-3">Make an introduction</h2>
                <div className="bg-white rounded-2xl border border-opeari-border p-5 mb-10">
                    <div className="flex flex-wrap gap-2 mb-4">
                        <button
                            type="button"
                            onClick={() => { setMode('byCaregiver'); setSelectedId(''); setCandidates(null) }}
                            className={`px-4 py-2 rounded-full text-sm font-bold ${mode === 'byCaregiver' ? 'bg-[#1E6B4E] text-white' : 'bg-[#8BD7C7]/30 text-[#1E6B4E]'}`}
                        >
                            Start from a caregiver
                        </button>
                        <button
                            type="button"
                            onClick={() => { setMode('byFamily'); setSelectedId(''); setCandidates(null) }}
                            className={`px-4 py-2 rounded-full text-sm font-bold ${mode === 'byFamily' ? 'bg-[#1E6B4E] text-white' : 'bg-[#8BD7C7]/30 text-[#1E6B4E]'}`}
                        >
                            Start from a family
                        </button>
                    </div>
                    <div className="flex flex-wrap gap-3 items-center">
                        <select
                            value={selectedId}
                            onChange={(e) => setSelectedId(e.target.value)}
                            className="border border-opeari-border rounded-lg px-3 py-2.5 text-sm min-w-[260px]"
                        >
                            <option value="">{mode === 'byCaregiver' ? 'Choose a caregiver…' : 'Choose a family…'}</option>
                            {pickerOptions.map((p: any) => (
                                <option key={p.id} value={p.id}>{p.name}{p.zip ? ` (${p.zip})` : ''}</option>
                            ))}
                        </select>
                        <button
                            type="button" onClick={loadCandidates} disabled={!selectedId}
                            className="px-4 py-2.5 bg-[#1E6B4E] text-white rounded-lg text-sm font-bold disabled:opacity-40"
                        >
                            Rank candidates
                        </button>
                    </div>

                    {candidates !== null && (
                        <>
                            <label className="block mt-5 mb-2 text-sm font-bold text-opeari-heading">
                                Why this pair? (shows on both members' cards)
                            </label>
                            <textarea
                                value={whyNote}
                                onChange={(e) => setWhyNote(e.target.value)}
                                rows={2}
                                placeholder="e.g. Two miles apart, with deep experience caring for twins from newborn through toddler — right in line with what your family asked for."
                                className="w-full border border-opeari-border rounded-lg px-3 py-2.5 text-sm"
                            />
                            <div className="flex flex-col gap-3 mt-4">
                                {candidates.length === 0 && <p className="text-sm text-gray-500">No candidates on the other side yet.</p>}
                                {candidates.map(c => (
                                    <div key={`${c.caregiverId}-${c.familyId}`} className={`border rounded-2xl px-4 py-3 ${c.hardPass ? 'border-opeari-border' : 'border-[#F8C3B3] bg-[#F8C3B3]/10'}`}>
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                            <span className="font-bold text-opeari-heading">
                                                {mode === 'byCaregiver' ? c.familyName : c.caregiverName}
                                            </span>
                                            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#8BD7C7]/30 text-[#1E6B4E]">Score {c.score}</span>
                                            {c.distanceMiles !== null && (
                                                <span className="text-sm text-gray-500">
                                                    {c.distanceMiles} mi{c.preciseDistance ? ' (precise)' : ' (ZIP)'}
                                                </span>
                                            )}
                                            {c.kidAgeGroups.length > 0 && (
                                                <span className="text-sm text-gray-500">
                                                    {c.kidAgeGroups.map(g => AGE_LABELS[g] || g).join(', ')}
                                                </span>
                                            )}
                                            {!c.hardPass && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#F8C3B3]/50 text-[#7A3B2E]">Filtered out</span>}
                                        </div>
                                        {c.reasons.map((r, i) => <p key={i} className="text-sm text-gray-600 mt-1">{r}</p>)}
                                        {c.hardFails.map((r, i) => <p key={i} className="text-sm text-[#7A3B2E] mt-1">{r}</p>)}
                                        {c.hardPass && (
                                            <button
                                                type="button" onClick={() => createIntroduction(c)}
                                                className="mt-2 px-4 py-2 bg-[#1E6B4E] text-white rounded-lg text-sm font-bold"
                                            >
                                                Introduce {mode === 'byCaregiver' ? c.familyName : c.caregiverName}
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </>
                    )}
                </div>

                {/* Introductions */}
                <h2 className="text-xl font-bold text-opeari-heading mb-3">Introductions</h2>
                {introductions.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-opeari-border p-6 text-sm text-gray-500">
                        No introductions yet. The first one you make above will appear in both members' Matches tabs.
                    </div>
                ) : (
                    <div className="flex flex-col gap-3">
                        {introductions.map(i => (
                            <div key={i.id} className="bg-white rounded-2xl border border-opeari-border p-5">
                                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                    <span className="font-bold text-opeari-heading">{i.caregiverName} ↔ {i.familyName}</span>
                                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[#8BD7C7]/30 text-[#1E6B4E]">{i.status}</span>
                                    <span className="text-sm text-gray-400">{new Date(i.created_at).toLocaleDateString()}</span>
                                </div>
                                {i.why_note && <p className="text-sm text-gray-600 mt-1">{i.why_note}</p>}
                                <div className="flex gap-2 mt-3">
                                    {i.status !== 'connected' && (
                                        <button type="button" onClick={() => setStatus(i.id, 'connected')} className="px-3 py-1.5 bg-[#1E6B4E] text-white rounded-lg text-xs font-bold">Mark connected</button>
                                    )}
                                    {i.status === 'connected' && (
                                        <button type="button" onClick={() => setStatus(i.id, 'pending')} className="px-3 py-1.5 bg-white border border-opeari-border text-[#1E6B4E] rounded-lg text-xs font-bold">Back to pending</button>
                                    )}
                                    {i.status !== 'withdrawn' && (
                                        <button type="button" onClick={() => setStatus(i.id, 'withdrawn')} className="px-3 py-1.5 bg-white border border-opeari-border text-gray-500 rounded-lg text-xs font-bold">Withdraw</button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    )
}
