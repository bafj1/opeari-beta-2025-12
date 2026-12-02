import { useState, useEffect, useCallback, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { childrenAgesOnly, describeNeedSchedule, memberLabel } from '../../../lib/sitHelpers';
import { sendCareEventEmail } from '../../../lib/notifications';
import { connectedThroughLabel, distanceWords } from '../../../lib/distance';

// The standard home card treatment, inlined locally (build #48).
// The shared home-chrome module exists only on the facelift-pilot
// branch — main keeps pilot styling quarantined there — so this one
// card style is reproduced here instead of imported: white, 24px
// radius, mint border, warm green-tinted shadow.
const HOME_CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
    padding: 24,
};

// ── Community requests near you ────────────────────────────────────
// Care needs families chose to post to the community (build #45).
// The rows come from the community_need_previews RPC — the staged
// preview is all a non-connected caregiver can ever read: date,
// time, neighborhood, children's count and ages (chunk 2 — names
// never render before acceptance). No notes, no
// rate, no address. The RPC itself enforces the gate (approved
// caregiver, within the travel distance, test accounts matched to
// test accounts) and the priority order: friends-of-friends first
// (labelled with the connection path), then nearest. Needs from the
// caregiver's own connections (tier 1) are NOT repeated here — they
// live in "Requests from your connections" above, with full detail.
// Nothing here was notified: community posting is browsing, not a
// blast. Expressing interest reuses the same flow as connection
// requests — the family is notified and chooses.
interface CommunityNeed {
    need: any;
    familyName: string;
    neighborhood: string | null;
    distance: number | null;
    viaLabel: string | null;
    interest: string | null; // null | 'pending'
}

export default function CommunityRequests({ userId }: { userId: string }) {
    const [rows, setRows] = useState<CommunityNeed[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);

    const fetchRows = useCallback(async () => {
        if (!userId) return;
        const { data } = await supabase.rpc('community_need_previews');
        const out: CommunityNeed[] = ((data as any[]) || [])
            // Tier 1 (own connections) is covered by the connections
            // section with full detail — don't show the need twice.
            .filter(r => (r.tier ?? 3) >= 2)
            .map(r => ({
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
                familyName: memberLabel({ first_name: r.parent_first_name, last_initial: r.parent_last_initial }),
                neighborhood: r.neighborhood || null,
                distance: r.distance_miles ?? null,
                viaLabel: connectedThroughLabel({ first_name: r.via_first_name, last_initial: r.via_last_initial }),
                interest: r.interest_status || null,
            }));
        setRows(out);
    }, [userId]);

    useEffect(() => {
        if (!userId) return;
        fetchRows();
        const onFocus = () => fetchRows();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [userId, fetchRows]);

    const expressInterest = async (row: CommunityNeed) => {
        if (busyId) return;
        setBusyId(row.need.id);
        try {
            const { error } = await supabase
                .from('interest_requests')
                .upsert(
                    { request_id: row.need.id, caregiver_id: userId, status: 'pending' },
                    { onConflict: 'request_id,caregiver_id' }
                );
            if (error) throw error;

            const { data: me } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', userId)
                .single();
            await supabase.from('notifications').insert({
                user_id: row.need.member_id,
                type: 'care_need',
                title: 'Interest in your childcare need',
                body: `${me ? memberLabel(me) : 'A sitter'} is interested — ${describeNeedSchedule(row.need)}.`,
                from_user_id: userId,
                care_need_id: row.need.id,
                link: `/care-needs#need-${row.need.id}`,
            });

            sendCareEventEmail({
                kind: 'care_interest',
                recipientId: row.need.member_id,
                senderName: me ? memberLabel(me) : 'A sitter',
                detailText: describeNeedSchedule(row.need),
                needId: row.need.id,
            }).catch(() => { /* best-effort */ });

            setRows(prev => (prev || []).map(r => (r.need.id === row.need.id ? { ...r, interest: 'pending' } : r)));
        } catch (err) {
            console.error('Error expressing interest:', err);
        } finally {
            setBusyId(null);
        }
    };

    if (!rows || rows.length === 0) return null;

    return (
        <section style={{ ...HOME_CARD }}>
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                Community requests near you
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
                Childcare needs posted to the community by families near you. Let them know you are interested.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                {rows.map((row, i) => {
                    const kids = childrenAgesOnly(row.need);
                    const dist = distanceWords(row.distance);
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
                                aria-label="See the job details"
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
                                {row.viaLabel && (
                                    <p style={{ fontSize: 12.5, color: '#1E6B4E', margin: '2px 0 0', fontWeight: 600 }}>
                                        {row.viaLabel}
                                    </p>
                                )}
                            </Link>
                            {row.interest === 'pending' ? (
                                <span style={{
                                    display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                                    fontSize: 12, fontWeight: 700, padding: '6px 14px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                                }}>
                                    Interest sent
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
                                    I&apos;m interested
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
