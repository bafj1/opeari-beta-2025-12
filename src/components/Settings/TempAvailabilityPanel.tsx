import { useCallback, useEffect, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useLang } from '../../lib/i18n'
import {
    formatRange, isCurrent, losAngelesToday, tempAvailabilityStrings, validateRange,
    type TempAvailabilityKind, type TempAvailabilityRow,
} from '../../lib/tempAvailability'

// Temporary changes (2026-12-11), caregivers only, under the
// weekly schedule: dated extra/away ranges that expire on
// their own. Own rows only (RLS); the operator reads them in
// the Match Console, so this is never a write-only form.
// Expired rows are filtered in the query AND again here, both
// on the Los Angeles date.

interface Draft { start: string; end: string; note: string }
const EMPTY: Draft = { start: '', end: '', note: '' }

export default function TempAvailabilityPanel({ memberId }: { memberId: string }) {
    const lang = useLang()
    const S = tempAvailabilityStrings(lang)
    const [rows, setRows] = useState<TempAvailabilityRow[]>([])
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState('')
    const [drafts, setDrafts] = useState<Record<TempAvailabilityKind, Draft>>({ extra: EMPTY, away: EMPTY })
    const [errors, setErrors] = useState<Record<TempAvailabilityKind, string>>({ extra: '', away: '' })
    const [busy, setBusy] = useState<TempAvailabilityKind | string | null>(null)

    const load = useCallback(async () => {
        const today = losAngelesToday()
        const { data, error } = await supabase
            .from('caregiver_availability_exceptions')
            .select('id, kind, start_date, end_date, note')
            .eq('member_id', memberId)
            .gte('end_date', today)
            .order('start_date', { ascending: true })
        if (error) {
            setLoadError(tempAvailabilityStrings(lang).loadFailed)
        } else {
            setLoadError('')
            setRows(((data || []) as TempAvailabilityRow[]).filter(r => isCurrent(r, today)))
        }
        setLoading(false)
    }, [memberId, lang])

    useEffect(() => { load() }, [load])

    const setDraft = (kind: TempAvailabilityKind, patch: Partial<Draft>) =>
        setDrafts(d => ({ ...d, [kind]: { ...d[kind], ...patch } }))

    const add = async (kind: TempAvailabilityKind) => {
        const draft = drafts[kind]
        const problem = validateRange(draft.start, draft.end, draft.note, rows)
        if (problem) {
            setErrors(e => ({ ...e, [kind]: S.errors[problem] }))
            return
        }
        setErrors(e => ({ ...e, [kind]: '' }))
        setBusy(kind)
        const { error } = await supabase.from('caregiver_availability_exceptions').insert({
            member_id: memberId,
            kind,
            start_date: draft.start,
            end_date: draft.end,
            note: draft.note.trim() || null,
        })
        setBusy(null)
        if (error) {
            // The overlap trigger (23P01) can still win a race
            // with another tab; say the useful thing either way.
            setErrors(e => ({ ...e, [kind]: error.code === '23P01' ? S.errors.overlap : S.saveFailed }))
            if (error.code === '23P01') load()
            return
        }
        setDrafts(d => ({ ...d, [kind]: EMPTY }))
        load()
    }

    const remove = async (row: TempAvailabilityRow) => {
        setBusy(row.id)
        const { error } = await supabase
            .from('caregiver_availability_exceptions')
            .delete()
            .eq('id', row.id)
            .eq('member_id', memberId)
        setBusy(null)
        if (error) {
            setErrors(e => ({ ...e, [row.kind]: S.removeFailed }))
            return
        }
        setRows(r => r.filter(x => x.id !== row.id))
    }

    const inputClass = 'w-full min-w-0 rounded-xl border border-[#8BD7C7]/50 bg-[#FFFAF5] px-3 py-2.5 text-base text-[#1E6B4E]'

    const section = (kind: TempAvailabilityKind) => {
        const mine = rows.filter(r => r.kind === kind)
        const draft = drafts[kind]
        const isExtra = kind === 'extra'
        return (
            <div className="rounded-2xl border border-[#8BD7C7]/30 bg-white p-5 shadow-sm">
                <h4 className="font-display text-base font-bold text-[#1E6B4E]">
                    {isExtra ? S.extraTitle : S.awayTitle}
                </h4>
                <p className="mt-1 text-sm text-[#546E5C]">{isExtra ? S.extraBody : S.awayBody}</p>

                <div className="mt-4 space-y-2">
                    {mine.length === 0 ? (
                        <p className="text-sm text-[#546E5C]">{isExtra ? S.noneExtra : S.noneAway}</p>
                    ) : mine.map(row => (
                        <div key={row.id}
                            className={`flex items-start justify-between gap-3 rounded-xl px-3 py-2.5 ${isExtra ? 'bg-[#8BD7C7]/20' : 'bg-[#F8C3B3]/30'}`}>
                            <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#1E6B4E]">
                                    {formatRange(row.start_date, row.end_date, lang)}
                                </p>
                                {row.note && <p className="break-words text-sm text-[#546E5C]">{row.note}</p>}
                            </div>
                            <button type="button" onClick={() => remove(row)} disabled={busy === row.id}
                                aria-label={`${S.remove}: ${formatRange(row.start_date, row.end_date, lang)}`}
                                className="flex shrink-0 items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#1E6B4E] disabled:opacity-50">
                                <Trash2 className="h-3.5 w-3.5" /> {S.remove}
                            </button>
                        </div>
                    ))}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 max-[380px]:grid-cols-1">
                    <label className="block min-w-0">
                        <span className="mb-1 block text-xs font-semibold text-[#1E6B4E]">{S.from}</span>
                        <input type="date" value={draft.start} className={inputClass}
                            onChange={e => setDraft(kind, { start: e.target.value, end: draft.end || e.target.value })} />
                    </label>
                    <label className="block min-w-0">
                        <span className="mb-1 block text-xs font-semibold text-[#1E6B4E]">{S.to}</span>
                        <input type="date" value={draft.end} min={draft.start || undefined} className={inputClass}
                            onChange={e => setDraft(kind, { end: e.target.value })} />
                    </label>
                </div>
                <label className="mt-3 block">
                    <span className="mb-1 block text-xs font-semibold text-[#1E6B4E]">{S.note}</span>
                    <input type="text" value={draft.note} maxLength={200} className={inputClass}
                        placeholder={isExtra ? S.extraNotePlaceholder : S.awayNotePlaceholder}
                        onChange={e => setDraft(kind, { note: e.target.value })} />
                </label>

                {errors[kind] && (
                    <p role="alert" className="mt-3 rounded-xl bg-[#F8C3B3]/40 px-3 py-2 text-sm font-medium text-[#7A3B2E]">
                        {errors[kind]}
                    </p>
                )}

                <button type="button" onClick={() => add(kind)} disabled={busy === kind}
                    className="mt-4 rounded-full bg-[#1E6B4E] px-5 py-2.5 text-sm font-semibold text-[#FFFAF5] disabled:opacity-50">
                    {busy === kind ? S.adding : (isExtra ? S.addExtra : S.addAway)}
                </button>
                <p className="mt-2 text-xs text-[#546E5C]">{S.expires}</p>
            </div>
        )
    }

    return (
        <div className="space-y-4">
            <div>
                <h3 className="font-display text-base font-bold text-[#1E6B4E]">{S.heading}</h3>
                <p className="mt-1 text-sm text-[#546E5C]">{S.intro}</p>
            </div>
            {loading ? (
                <div className="flex justify-center py-8"><Loader2 className="animate-spin text-[#1E6B4E]" size={24} /></div>
            ) : loadError ? (
                <p role="alert" className="rounded-2xl bg-[#F8C3B3]/40 px-4 py-3 text-sm font-medium text-[#7A3B2E]">{loadError}</p>
            ) : (
                <>
                    {section('extra')}
                    {section('away')}
                </>
            )}
        </div>
    )
}
