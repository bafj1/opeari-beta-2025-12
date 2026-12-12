import { useEffect, useState } from 'react'
import { formatRange } from '../../lib/tempAvailability'

// Match Console section (2026-12-11): who has extra dates and
// who is away, current and upcoming only, from the
// secret-gated get-temp-availability function. A failed load
// says so here and never takes the console down with it.

interface Change {
    id: string
    memberId: string
    caregiverName: string
    zip: string | null
    kind: 'extra' | 'away'
    startDate: string
    endDate: string
    note: string | null
    underway: boolean
}

export default function TempAvailabilityAdmin({ secret }: { secret: string }) {
    const [changes, setChanges] = useState<Change[] | null>(null)
    const [error, setError] = useState('')

    useEffect(() => {
        let cancelled = false
        fetch('/.netlify/functions/get-temp-availability', { headers: { 'x-admin-secret': secret } })
            .then(async r => {
                if (!r.ok) throw new Error(`Temporary availability request failed (${r.status})`)
                return r.json()
            })
            .then(data => { if (!cancelled) setChanges(data.changes || []) })
            .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load temporary availability.') })
        return () => { cancelled = true }
    }, [secret])

    const list = (kind: 'extra' | 'away', title: string, empty: string) => {
        const mine = (changes || []).filter(c => c.kind === kind)
        return (
            <div className="min-w-0">
                <h3 className="font-display mb-2 text-base font-bold text-[#1E6B4E]">{title}</h3>
                {mine.length === 0 ? (
                    <p className="text-sm text-[#546E5C]">{empty}</p>
                ) : (
                    <div className="flex flex-col gap-2">
                        {mine.map(c => (
                            <div key={c.id}
                                className={`rounded-xl px-4 py-3 ${kind === 'extra' ? 'bg-[#8BD7C7]/20' : 'bg-[#F8C3B3]/30'}`}>
                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                    <span className="font-bold text-[#1E6B4E]">{c.caregiverName}</span>
                                    {c.zip && <span className="text-sm text-[#546E5C]">{c.zip}</span>}
                                    {c.underway && (
                                        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-[#1E6B4E]">Now</span>
                                    )}
                                </div>
                                <p className="text-sm font-semibold text-[#1E6B4E]">
                                    {formatRange(c.startDate, c.endDate, 'en')}
                                </p>
                                {c.note && <p className="break-words text-sm text-[#546E5C]">{c.note}</p>}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        )
    }

    return (
        <div className="mb-10">
            <h2 className="mb-3 text-xl font-bold text-opeari-heading">Temporary availability</h2>
            <p className="mb-4 max-w-3xl text-sm text-[#546E5C]">
                Dated changes caregivers added on top of their weekly schedule — extra dates they can
                take on care, and dates they are away. Each one drops off this list on its own after
                its last date (Los Angeles time).
            </p>
            <div className="rounded-2xl border border-opeari-border bg-white p-5">
                {error ? (
                    <p role="alert" className="text-sm font-medium text-[#7A3B2E]">{error}</p>
                ) : changes === null ? (
                    <p className="text-sm text-[#546E5C]">Loading…</p>
                ) : (
                    <div className="grid gap-6 md:grid-cols-2">
                        {list('extra', 'Extra dates available', 'Nobody has extra dates open right now.')}
                        {list('away', 'Away', 'Nobody has away dates coming up.')}
                    </div>
                )}
            </div>
        </div>
    )
}
