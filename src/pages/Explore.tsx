import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { MapPin } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import { memberLabel, rateWithBasisText, speaksText } from '../lib/sitHelpers';
import { connectedThroughLabel, distanceWords } from '../lib/distance';
import { HOME_PAGE_BACKGROUND, SectionHeading } from '../components/Dashboard/homeChrome';
import { strings, useLang } from '../lib/i18n';

// ── Explore (discovery pair, 2026-12-03 — built DARK) ──────
// The village, one ring out. Rendered at /discover and
// /matches only while the `family_explore` flag is on; with
// the flag off those routes keep rendering DiscoverComingSoon
// (the App-level gate owns that choice — this page assumes on).
//
// Everything privacy-shaped is enforced by the
// explore_caregivers() RPC, not by this page: only sitters who
// OPTED IN to discovery appear (privacy_appear_in_search —
// discovery defaults off), only approved caregivers, never
// the viewer's own connections (they live in My Village),
// never outside the kind-aware radius (10 mi babysitting /
// 20 mi nanny), and the columns are the settled stranger tier:
// first name + last initial, neighborhood, rate with basis,
// languages, availability days, finished-session count, and
// the referral count in count form. Ranking is the RPC's:
// strictly by connection degree — booked or endorsed by your
// connections first, then referred into the platform, then
// other opted-in sitters nearby. A row tap opens the member
// profile, which applies its own staged disclosure from there.
//
// Schedule match (2026-12-03): the RPC also returns, per row,
// needs_total / needs_covered — how many of the VIEWER's own
// open care-need slots this sitter's availability covers
// (computed in SQL from the viewer's own needs and the
// sitter's already-profile-visible availability; the ranking
// does not change) — plus need_days / need_days_covered, the
// same coverage grouped by weekday. The card renders it
// VISUALLY (presentation rework, 2026-12-03 — Breada: the
// sentence version read as text, she wanted a visual): a
// strip of the settled availability day-bubbles, one per
// weekday the viewer has needs on — filled green where this
// sitter covers that day, warm-white with a coral ring where
// she doesn't — with a small percent pill at the end of the
// strip. The strip shows for every row while the viewer has
// upcoming needs, 0% included: unfilled bubbles are schedule
// information, not a verdict, and hiding them would make a
// no-coverage card indistinguishable from a no-data one. The
// "Covers my upcoming needs" chip asks the RPC to filter to
// covering sitters (p_only_covering); it exists only when the
// viewer actually has upcoming need slots.

const LANGUAGES = [
    'English', 'Spanish', 'Mandarin', 'Cantonese', 'Korean', 'Japanese',
    'Vietnamese', 'Tagalog', 'Hindi', 'Arabic', 'French', 'Portuguese',
    'Russian', 'German', 'Italian', 'Hebrew',
];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// Bubble letters by ISO weekday (1 = Monday … 7 = Sunday) —
// the same single letters MemberProfile's availability
// bubbles carry.
const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const RATE_CEILINGS = [25, 30, 35, 40];

interface ExploreRow {
    member_id: string;
    first_name: string;
    last_initial: string | null;
    neighborhood: string | null;
    avatar_url: string | null;
    languages: string[] | null;
    availability_days: string[] | null;
    hourly_rate: number | null;
    rate_basis_children: number | null;
    sessions_count: number;
    referred_by_count: number;
    degree: number;
    via_first_name: string | null;
    via_last_initial: string | null;
    distance_miles: number | null;
    needs_total: number;
    needs_covered: number;
    need_days: number[] | null;
    need_days_covered: number[] | null;
}

const selectStyle: React.CSSProperties = {
    fontFamily: 'Inter, sans-serif',
    fontSize: 13,
    color: '#2F3E34',
    background: '#fff',
    border: '1px solid #8BD7C7',
    borderRadius: 50,
    padding: '9px 14px',
    maxWidth: '100%',
};

export default function Explore() {
    const { viewer } = useViewer();
    const myId = viewer?.member?.id as string | undefined;
    const lang = useLang();
    const S = strings(lang).explore;

    const [kind, setKind] = useState<'babysitting' | 'nanny'>('babysitting');
    const [language, setLanguage] = useState('');
    const [day, setDay] = useState('');
    const [maxRate, setMaxRate] = useState('');
    const [onlyCovering, setOnlyCovering] = useState(false);
    // The viewer's upcoming-need slot count, learned from any
    // fetch that returned rows (needs_total rides every row).
    // Kept in state so the chip survives a filtered fetch that
    // returns zero rows — the chip is how the viewer turns the
    // filter back off, so it must never strand her.
    const [needsTotalKnown, setNeedsTotalKnown] = useState<number | null>(null);
    const [rows, setRows] = useState<ExploreRow[] | null>(null);
    const [error, setError] = useState(false);

    const hasZip = !!((viewer?.member?.zip_code || '').trim());
    const filtersActive = !!language || !!day || !!maxRate || onlyCovering;
    const showCoverChip = onlyCovering || (needsTotalKnown ?? 0) > 0;

    const fetchRows = useCallback(async () => {
        if (!myId) return;
        setRows(null);
        try {
            const { data, error: rpcErr } = await supabase.rpc('explore_caregivers', {
                p_language: language || null,
                p_day: day || null,
                p_kind: kind,
                p_max_rate: maxRate ? Number(maxRate) : null,
                p_only_covering: onlyCovering,
            });
            if (rpcErr) throw rpcErr;
            const fetched = (data as ExploreRow[]) || [];
            if (fetched.length > 0) setNeedsTotalKnown(fetched[0].needs_total ?? 0);
            setRows(fetched);
            setError(false);
        } catch (err) {
            console.error('Error loading Explore:', err);
            setError(true);
            setRows([]);
        }
    }, [myId, language, day, kind, maxRate, onlyCovering]);

    useEffect(() => { fetchRows(); }, [fetchRows]);

    const clearFilters = () => { setLanguage(''); setDay(''); setMaxRate(''); setOnlyCovering(false); };

    return (
        <div style={{ background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet><title>Explore | Opeari</title></Helmet>
            <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
                <div className="mb-6">
                    <h1 className="text-2xl font-bold text-[#1e6b4e] mb-1">{S.title}</h1>
                    <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>{S.subtitle}</p>
                </div>

                {/* Filters — the concierge signals, self-serve:
                    kind (which also sets the radius), language,
                    availability day, rate ceiling. */}
                <div className="flex flex-wrap items-center gap-2 mb-6">
                    <div className="flex rounded-full overflow-hidden" style={{ border: '1px solid #8BD7C7' }} role="group" aria-label={S.title}>
                        {(['babysitting', 'nanny'] as const).map(k => (
                            <button
                                key={k}
                                type="button"
                                onClick={() => setKind(k)}
                                aria-pressed={kind === k}
                                style={{
                                    fontFamily: 'Comfortaa, sans-serif', fontSize: 13, fontWeight: 700,
                                    padding: '9px 16px', border: 'none', cursor: 'pointer',
                                    background: kind === k ? '#1E6B4E' : '#fff',
                                    color: kind === k ? '#fff' : '#1E6B4E',
                                }}
                            >
                                {k === 'babysitting' ? S.kindBabysitting : S.kindNanny}
                            </button>
                        ))}
                    </div>
                    <select value={language} onChange={e => setLanguage(e.target.value)} style={selectStyle} aria-label={S.anyLanguage}>
                        <option value="">{S.anyLanguage}</option>
                        {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                    </select>
                    <select value={day} onChange={e => setDay(e.target.value)} style={selectStyle} aria-label={S.anyDay}>
                        <option value="">{S.anyDay}</option>
                        {DAYS.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                    <select value={maxRate} onChange={e => setMaxRate(e.target.value)} style={selectStyle} aria-label={S.anyRate}>
                        <option value="">{S.anyRate}</option>
                        {RATE_CEILINGS.map(r => <option key={r} value={r}>{S.upToRate} ${r}{S.perHour}</option>)}
                    </select>
                    {showCoverChip && (
                        <button
                            type="button"
                            onClick={() => setOnlyCovering(v => !v)}
                            aria-pressed={onlyCovering}
                            style={{
                                fontFamily: 'Inter, sans-serif', fontSize: 13, cursor: 'pointer',
                                padding: '9px 14px', borderRadius: 50,
                                border: '1px solid #8BD7C7',
                                background: onlyCovering ? '#1E6B4E' : '#fff',
                                color: onlyCovering ? '#fff' : '#2F3E34',
                                fontWeight: onlyCovering ? 700 : 400,
                            }}
                        >
                            {S.coversMyNeeds}
                        </button>
                    )}
                </div>

                {error && (
                    <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif' }}>{S.loadError}</p>
                )}

                {!error && viewer && !hasZip && (
                    <div className="bg-white rounded-[24px] p-8 text-center" style={{ border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                        <h2 className="text-lg font-bold text-[#1e6b4e] mb-2">{S.noZipTitle}</h2>
                        <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>{S.noZipBody}</p>
                        <div style={{ marginTop: 20 }}>
                            <Link to="/settings" style={{ background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700, padding: '12px 22px', borderRadius: 50, textDecoration: 'none' }}>
                                {S.goToSettings}
                            </Link>
                        </div>
                    </div>
                )}

                {!error && hasZip && rows === null && (
                    <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif' }}>…</p>
                )}

                {!error && hasZip && rows !== null && rows.length === 0 && (
                    <div className="bg-white rounded-[24px] p-8 text-center" style={{ border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                        <h2 className="text-lg font-bold text-[#1e6b4e] mb-2">{S.emptyTitle}</h2>
                        <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>{S.emptyBody}</p>
                        {filtersActive && (
                            <div style={{ marginTop: 20 }}>
                                <button type="button" onClick={clearFilters} style={{ background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700, padding: '12px 22px', borderRadius: 50, border: 'none', cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}>
                                    {S.clearFilters}
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {!error && hasZip && rows !== null && rows.length > 0 && (
                    <>
                        <SectionHeading>{rows.length} {rows.length === 1 ? S.nearbyOne : S.nearbyMany}</SectionHeading>
                        <div className="flex flex-col gap-2.5">
                            {rows.map(row => {
                                const displayName = memberLabel({ first_name: row.first_name, last_initial: row.last_initial });
                                const rate = rateWithBasisText(row.hourly_rate, row.rate_basis_children, lang);
                                const speaks = speaksText(row.languages, lang);
                                const dist = distanceWords(row.distance_miles);
                                const via = connectedThroughLabel({ first_name: row.via_first_name, last_initial: row.via_last_initial });
                                const trustBits: string[] = [];
                                if (row.sessions_count > 0) {
                                    trustBits.push(`${row.sessions_count} ${row.sessions_count === 1 ? S.session : S.sessions}`);
                                }
                                if (row.referred_by_count > 0) {
                                    trustBits.push(`${S.referredBy} ${row.referred_by_count} ${row.referred_by_count === 1 ? S.parent : S.parents}`);
                                }
                                if (via) trustBits.push(via);
                                return (
                                    <div
                                        key={row.member_id}
                                        className="bg-[#E9F6F0] border-[#8bd7c7] relative rounded-[20px] border shadow-[0_2px_10px_rgba(30,107,78,0.06)] px-3 py-3"
                                    >
                                        <Link to={`/member/${row.member_id}`} className="block">
                                            <div className="flex items-center gap-3">
                                                <div className="w-12 h-12 rounded-full shrink-0 overflow-hidden flex items-center justify-center" style={{ border: '2px solid #8BD7C7' }}>
                                                    {row.avatar_url ? (
                                                        <img src={row.avatar_url} alt={displayName} className="w-full h-full object-cover" />
                                                    ) : (
                                                        <div className="w-full h-full bg-[#d8f5e5] flex items-center justify-center">
                                                            <span className="text-lg font-bold text-[#1e6b4e]">{(row.first_name || '?').charAt(0)}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <h3 className="text-base font-bold text-[#1e6b4e] leading-snug break-words">{displayName}</h3>
                                                </div>
                                            </div>
                                            <div className="mt-1.5 space-y-1 pl-[60px]" style={{ fontFamily: 'Inter, sans-serif' }}>
                                                {(row.neighborhood || rate || dist) && (
                                                    <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-snug text-[#546E5C]">
                                                        {row.neighborhood && (
                                                            <span className="inline-flex items-center gap-1">
                                                                <MapPin style={{ width: 13, height: 13 }} />{row.neighborhood}
                                                            </span>
                                                        )}
                                                        {row.neighborhood && (rate || dist) && <span aria-hidden="true">·</span>}
                                                        {rate && <span>{rate}</span>}
                                                        {rate && dist && <span aria-hidden="true">·</span>}
                                                        {dist && <span>{dist}</span>}
                                                    </p>
                                                )}
                                                {speaks && (
                                                    <p className="m-0 text-[13px] leading-snug text-[#546E5C]">{speaks}</p>
                                                )}
                                                {row.needs_total > 0 && (row.need_days?.length ?? 0) > 0 && (
                                                    <div className="mt-1.5">
                                                        <p className="m-0 text-[11px] leading-snug text-[#546E5C]">{S.needDays}</p>
                                                        <div className="flex items-center flex-wrap" style={{ gap: 6, marginTop: 5 }}>
                                                            {(row.need_days ?? []).map(dow => {
                                                                const covered = (row.need_days_covered ?? []).includes(dow);
                                                                return (
                                                                    <div
                                                                        key={dow}
                                                                        data-need-bubble={covered ? 'covered' : 'open'}
                                                                        aria-label={`${DAYS[dow - 1]}${covered ? ' — covered' : ' — not covered'}`}
                                                                        style={{
                                                                            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
                                                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                                            fontSize: 12, fontWeight: 600, fontFamily: 'Comfortaa, sans-serif',
                                                                            background: covered ? '#1E6B4E' : '#FFFAF5',
                                                                            color: covered ? '#fff' : '#546E5C',
                                                                            border: covered ? 'none' : '2px solid #F8C3B3',
                                                                        }}
                                                                    >
                                                                        {DAY_LETTERS[dow - 1]}
                                                                    </div>
                                                                );
                                                            })}
                                                            <span
                                                                style={{
                                                                    fontFamily: 'Comfortaa, sans-serif', fontSize: 12, fontWeight: 700,
                                                                    color: '#17573F', background: '#8BD7C7',
                                                                    padding: '4px 10px', borderRadius: 999, lineHeight: 1.4,
                                                                }}
                                                            >
                                                                {Math.round((100 * row.needs_covered) / row.needs_total)}%
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}
                                                {trustBits.length > 0 && (
                                                    <p className="m-0 text-[12.5px] leading-snug font-semibold text-[#1E6B4E]">{trustBits.join(' · ')}</p>
                                                )}
                                            </div>
                                        </Link>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
