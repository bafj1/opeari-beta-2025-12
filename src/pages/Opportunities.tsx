import { useState, useEffect, useCallback, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import { childrenAgesOnly, describeNeedSchedule, memberLabel } from '../lib/sitHelpers';
import { connectedThroughLabel, distanceWords } from '../lib/distance';
import { expressNeedInterest } from '../lib/needInterest';
import { useFeatureFlag } from '../lib/featureFlags';
import { HOME_PAGE_BACKGROUND } from '../components/Dashboard/homeChrome';
import { strings, useLang } from '../lib/i18n';

// ── Opportunities (discovery pair, 2026-12-03 — built DARK) ──
// The sitter's tab for open community care needs, ranked by
// schedule fit. Behind the `sitter_opportunities` feature flag
// (feature_flags table, answered by feature_enabled()); with
// the flag off this page is a parked card and no data is read.
//
// The data path is NOT new: rows come from the same
// community_need_previews() RPC the caregiver home's community
// card uses — the staged preview (children as count + ages,
// neighborhood, distance, connection tier) with its gates
// enforced in SQL (approved caregiver, kind-aware radius,
// backups' head-start, test-account separation). The tab adds
// the fit lens the home card doesn't have: every tier is shown
// here (the home card hides tier 1 because connection requests
// render separately there), and rows are ranked by how much of
// the need's days the sitter is actually available for — best
// fit first, then connection tier, then nearest. The family's
// budget stays where the settled rule puts it: on the job
// detail this card links to, never on a browse list.
// Responding reuses the lane-2 mechanics: "I'm interested"
// (lib/needInterest, shared with the home card) and, on the
// detail page, rate proposals.

const CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
    padding: 24,
};

const DAY3 = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES: Record<string, { en: string; es: string }> = {
    mon: { en: 'Monday', es: 'lunes' },
    tue: { en: 'Tuesday', es: 'martes' },
    wed: { en: 'Wednesday', es: 'miércoles' },
    thu: { en: 'Thursday', es: 'jueves' },
    fri: { en: 'Friday', es: 'viernes' },
    sat: { en: 'Saturday', es: 'sábado' },
    sun: { en: 'Sunday', es: 'domingo' },
};

function dayKey(d: string): string {
    return (d || '').trim().toLowerCase().slice(0, 3);
}

interface OppNeed {
    id: string;
    member_id: string;
    kind: string | null;
    care_type: string | null;
    mothers_helper: boolean | null;
    duration_type: string | null;
    start_date: string | null;
    end_date: string | null;
    days_needed: string[] | null;
    cadence: string | null;
    recur_count: number | null;
    start_time: string | null;
    end_time: string | null;
    children_display: string | null;
}

interface OppRow {
    need: OppNeed;
    familyId: string;
    familyName: string;
    neighborhood: string | null;
    distance: number | null;
    tier: number;
    viaLabel: string | null;
    scheduleFit: boolean;
    interest: string | null;
    overlapDays: string[]; // day keys, in week order
    fitScore: number | null; // null when the sitter has no availability on file
}

export default function Opportunities() {
    const { viewer } = useViewer();
    const myId = viewer?.member?.id as string | undefined;
    const lang = useLang();
    const S = strings(lang).opportunities;
    const flag = useFeatureFlag('sitter_opportunities');

    const [rows, setRows] = useState<OppRow[] | null>(null);
    const [error, setError] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [hasAvailability, setHasAvailability] = useState(true);

    const fetchRows = useCallback(async () => {
        if (!myId) return;
        try {
            // Her own availability: the profile row first (the
            // same source the RPC's fit check reads), then the
            // member row's copy.
            let myDays: string[] = [];
            const { data: cp } = await supabase
                .from('caregiver_profiles')
                .select('availability_days')
                .eq('user_id', myId)
                .maybeSingle();
            if (cp && Array.isArray(cp.availability_days) && cp.availability_days.length > 0) {
                myDays = cp.availability_days;
            } else if (Array.isArray(viewer?.member?.availability_days)) {
                myDays = viewer.member.availability_days;
            }
            const myDayKeys = new Set(myDays.map(dayKey).filter(Boolean));
            setHasAvailability(myDayKeys.size > 0);

            const { data, error: rpcErr } = await supabase.rpc('community_need_previews');
            if (rpcErr) throw rpcErr;

            const out: OppRow[] = ((data as Record<string, unknown>[]) || []).map((raw) => {
                const r = raw as {
                    need_id: string; parent_id: string;
                    parent_first_name: string | null; parent_last_initial: string | null;
                    neighborhood: string | null; kind: string | null; care_type: string | null;
                    mothers_helper: boolean | null; duration_type: string | null;
                    start_date: string | null; end_date: string | null; days_needed: string[] | null;
                    cadence: string | null; recur_count: number | null;
                    start_time: string | null; end_time: string | null; children_display: string | null;
                    distance_miles: number | null; tier: number | null;
                    via_first_name: string | null; via_last_initial: string | null;
                    schedule_fit: boolean | null; interest_status: string | null;
                };
                let needDays: string[] = Array.isArray(r.days_needed) ? r.days_needed.map(dayKey) : [];
                if (needDays.length === 0 && r.start_date) {
                    // One-time needs carry their day in the date
                    // itself — the same derivation the RPC's own
                    // schedule_fit flag uses server-side.
                    const wd = new Date(`${r.start_date}T12:00:00`).getDay();
                    const k = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][wd];
                    if (k) needDays = [k];
                }
                const overlap = DAY3.filter(d => needDays.includes(d) && myDayKeys.has(d));
                const fitScore = myDayKeys.size === 0
                    ? null
                    : (needDays.length > 0 ? overlap.length / needDays.length : 0);
                return {
                    need: {
                        id: r.need_id,
                        member_id: r.parent_id,
                        kind: r.kind,
                        care_type: r.care_type,
                        mothers_helper: r.mothers_helper,
                        duration_type: r.duration_type,
                        start_date: r.start_date,
                        end_date: r.end_date,
                        days_needed: r.days_needed,
                        cadence: r.cadence,
                        recur_count: r.recur_count,
                        start_time: r.start_time,
                        end_time: r.end_time,
                        children_display: r.children_display,
                    },
                    familyId: r.parent_id,
                    familyName: memberLabel({ first_name: r.parent_first_name, last_initial: r.parent_last_initial }),
                    neighborhood: r.neighborhood || null,
                    distance: r.distance_miles ?? null,
                    tier: r.tier ?? 3,
                    viaLabel: connectedThroughLabel({ first_name: r.via_first_name, last_initial: r.via_last_initial }),
                    scheduleFit: !!r.schedule_fit,
                    interest: r.interest_status || null,
                    overlapDays: overlap,
                    fitScore,
                };
            });

            out.sort((a, b) => {
                const fa = a.fitScore ?? -1;
                const fb = b.fitScore ?? -1;
                if (fb !== fa) return fb - fa;
                if (a.tier !== b.tier) return a.tier - b.tier;
                const da = a.distance ?? Number.POSITIVE_INFINITY;
                const db = b.distance ?? Number.POSITIVE_INFINITY;
                if (da !== db) return da - db;
                return String(a.need.start_date || '').localeCompare(String(b.need.start_date || ''));
            });
            setRows(out);
            setError(false);
        } catch (err) {
            console.error('Error loading opportunities:', err);
            setError(true);
            setRows([]);
        }
    }, [myId, viewer?.member?.availability_days]);

    useEffect(() => {
        if (flag === true && myId) fetchRows();
    }, [flag, myId, fetchRows]);

    const expressInterest = async (row: OppRow) => {
        if (busyId || !myId) return;
        setBusyId(row.need.id);
        try {
            await expressNeedInterest({
                needId: row.need.id,
                familyId: row.familyId,
                caregiverId: myId,
                scheduleText: describeNeedSchedule(row.need),
            });
            setRows(prev => (prev || []).map(r => (r.need.id === row.need.id ? { ...r, interest: 'pending' } : r)));
        } catch (err) {
            console.error('Error expressing interest:', err);
        } finally {
            setBusyId(null);
        }
    };

    // Flag off (or still answering): the parked card — the
    // Matches/Discover pattern. No data is fetched in this state.
    if (flag !== true) {
        return (
            <div className="min-h-screen" style={{ fontFamily: 'Comfortaa, sans-serif', background: HOME_PAGE_BACKGROUND }}>
                <Helmet><title>Care Openings | Opeari</title></Helmet>
                <div className="max-w-xl mx-auto px-4" style={{ paddingTop: '120px' }}>
                    <div className="bg-white rounded-[24px] p-8 text-center" style={{ border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                        <h1 className="text-xl font-bold text-[#1e6b4e] mb-2">{S.parkedTitle}</h1>
                        <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>{S.parkedBody}</p>
                        <div style={{ marginTop: 20 }}>
                            <Link to="/village" style={{ background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700, padding: '12px 22px', borderRadius: 50, textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.backHome}
                            </Link>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen" style={{ fontFamily: 'Comfortaa, sans-serif', background: HOME_PAGE_BACKGROUND }}>
            <Helmet><title>Care Openings | Opeari</title></Helmet>
            <main style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24 }}>
                <div>
                    <h1 style={{ fontWeight: 700, fontSize: 24, color: '#1E6B4E', margin: '0 0 6px' }}>{S.title}</h1>
                    <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>{S.subtitle}</p>
                </div>

                {!hasAvailability && (
                    <section style={{ ...CARD, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <p style={{ fontSize: 13.5, color: '#2F3E34', margin: 0, lineHeight: 1.6, fontFamily: 'Inter, sans-serif' }}>{S.noAvailability}</p>
                        <Link to="/settings" style={{ background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7', fontSize: 13, fontWeight: 700, padding: '10px 20px', borderRadius: 50, textDecoration: 'none', whiteSpace: 'nowrap' }}>
                            {S.addAvailability}
                        </Link>
                    </section>
                )}

                <section style={{ ...CARD }}>
                    {error && (
                        <p style={{ fontSize: 14, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif' }}>{S.loadError}</p>
                    )}
                    {!error && rows === null && (
                        <p style={{ fontSize: 14, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif' }}>…</p>
                    )}
                    {!error && rows !== null && rows.length === 0 && (
                        <div>
                            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px' }}>{S.emptyTitle}</h2>
                            <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>{S.emptyBody}</p>
                        </div>
                    )}
                    {rows !== null && rows.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            {rows.map((row, i) => {
                                const kids = childrenAgesOnly(row.need);
                                const dist = distanceWords(row.distance);
                                const fitLabel = row.overlapDays.length > 0
                                    ? `${S.matchesYour} ${row.overlapDays.map(d => DAY_NAMES[d][lang]).join(', ')}`
                                    : null;
                                return (
                                    <div
                                        key={row.need.id}
                                        style={{
                                            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                                            padding: '14px 0',
                                            borderTop: i === 0 ? 'none' : '1px solid #E8F5F0',
                                            fontFamily: 'Inter, sans-serif',
                                        }}
                                    >
                                        <Link
                                            to={`/jobs/${row.need.id}`}
                                            style={{ minWidth: 0, textDecoration: 'none', color: 'inherit', display: 'block' }}
                                            aria-label={S.seeDetails}
                                        >
                                            <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', margin: '0 0 2px' }}>
                                                {describeNeedSchedule(row.need)}
                                            </p>
                                            <p style={{ fontSize: 13, color: '#2F3E34', margin: 0, lineHeight: 1.5 }}>
                                                {kids ? <>For <strong>{kids}</strong> · </> : null}
                                                {row.familyName}
                                                {row.neighborhood ? <span style={{ color: '#546E5C' }}> · {row.neighborhood}</span> : null}
                                                {dist ? <span style={{ color: '#546E5C' }}> · {dist}</span> : null}
                                            </p>
                                            {fitLabel && (
                                                <p style={{ fontSize: 12.5, color: '#1E6B4E', margin: '2px 0 0', fontWeight: 600 }}>{fitLabel}</p>
                                            )}
                                            {row.tier === 1 && (
                                                <p style={{ fontSize: 12.5, color: '#1E6B4E', margin: '2px 0 0', fontWeight: 600 }}>{S.yourConnection}</p>
                                            )}
                                            {row.tier !== 1 && row.viaLabel && (
                                                <p style={{ fontSize: 12.5, color: '#1E6B4E', margin: '2px 0 0', fontWeight: 600 }}>{row.viaLabel}</p>
                                            )}
                                        </Link>
                                        {row.interest === 'pending' ? (
                                            <span style={{
                                                display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                                                fontSize: 12, fontWeight: 700, padding: '6px 14px', borderRadius: 50,
                                                fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                                            }}>
                                                {S.interestSent}
                                            </span>
                                        ) : (
                                            <button
                                                type="button"
                                                disabled={busyId === row.need.id}
                                                onClick={() => expressInterest(row)}
                                                style={{
                                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                                    fontSize: 13, fontWeight: 700, padding: '10px 20px', borderRadius: 50,
                                                    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                                    cursor: busyId === row.need.id ? 'wait' : 'pointer',
                                                    fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                                                }}
                                            >
                                                {S.imInterested}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            </main>
        </div>
    );
}
