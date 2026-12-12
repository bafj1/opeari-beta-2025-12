import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { describeNeedSchedule, kindLabel, memberLabel, needTitle, rateText } from '../../../lib/sitHelpers';
import { sendCareRequestForNeed, type SafetyBlock } from '../../../lib/careRequests';
import { SafetySendGate } from '../../care-needs/SafetyMinimumPrompt';
import { connectedThroughLabel, distanceWords } from '../../../lib/distance';

// Family home: hands raised on MY open needs. An interest used to live
// only inside a notification and on the Care Needs page — a parent who
// missed the notification never saw it. This section is the action
// inbox: photo, name, which need, and the two things a parent can do —
// send that person a directed request for the need, or dismiss the
// interest (soft; it can be restored from the need's card).
//
// Interests already answered with a directed request are filtered out
// (they are tracked under "Sent to" on the need's card instead).

interface InterestItem {
    interestId: string;
    caregiverId: string;
    name: string;
    firstName: string;
    avatarUrl: string | null;
    role: string;
    hourlyRate: string | null;
    need: any;
    // Priority context (build #45): your connections first, then
    // friends-of-friends (with the path in words), then community —
    // nearest first inside each tier.
    tier: number;
    viaLabel: string | null;
    distance: number | null;
}

export default function InterestedInYourNeeds({ userId, familyName }: {
    userId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
}) {
    const [items, setItems] = useState<InterestItem[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [safetyBlock, setSafetyBlock] = useState<SafetyBlock | null>(null);

    const load = useCallback(async () => {
        const { data: needs } = await supabase
            .from('care_needs')
            .select('id, member_id, title, kind, care_type, service_type, mothers_helper, duration_type, start_date, end_date, days_needed, cadence, start_time, end_time, hourly_rate, children_display, notes_for_caregiver, status')
            .eq('member_id', userId)
            .eq('status', 'open');
        if (!needs || needs.length === 0) { setItems([]); return; }
        const needIds = needs.map(n => n.id);

        const [{ data: interests }, { data: sentNotifs }] = await Promise.all([
            supabase.from('interest_requests').select('id, request_id, caregiver_id, created_at').in('request_id', needIds).eq('status', 'pending'),
            supabase.from('notifications').select('user_id, care_need_id').eq('from_user_id', userId).eq('type', 'care_need').in('care_need_id', needIds),
        ]);
        if (!interests || interests.length === 0) { setItems([]); return; }

        const sentPairs = new Set((sentNotifs || []).map(n => `${n.care_need_id}:${n.user_id}`));
        const open = interests.filter(i => !sentPairs.has(`${i.request_id}:${i.caregiver_id}`));
        if (open.length === 0) { setItems([]); return; }

        const caregiverIds = Array.from(new Set(open.map(i => i.caregiver_id)));
        const [{ data: members }, { data: profiles }, { data: contexts }] = await Promise.all([
            supabase.from('members_preview').select('id, first_name, last_initial, avatar_url, role').in('id', caregiverIds),
            supabase.from('caregiver_profiles').select('user_id, hourly_rate').in('user_id', caregiverIds),
            // Priority context (build #45): tier, friends-of-friends
            // path and zip distance for each raised hand, computed
            // server-side — the client never sees anyone's zip.
            supabase.rpc('interest_context_for_parent', { p_need_ids: needIds }),
        ]);
        const memberById = new Map((members || []).map(m => [m.id, m]));
        const rateById = new Map((profiles || []).map(p => [p.user_id, p.hourly_rate]));
        const needById = new Map(needs.map(n => [n.id, n]));
        const contextByPair = new Map(
            ((contexts as any[]) || []).map(c => [`${c.need_id}:${c.caregiver_id}`, c]),
        );

        const built = open
            .map(i => {
                const m = memberById.get(i.caregiver_id) as any;
                const need = needById.get(i.request_id);
                if (!m || !need) return null;
                const ctx = contextByPair.get(`${i.request_id}:${i.caregiver_id}`);
                return {
                    interestId: i.id,
                    caregiverId: i.caregiver_id,
                    name: memberLabel(m),
                    firstName: (m.first_name || '').trim(),
                    avatarUrl: m.avatar_url || null,
                    role: m.role || 'caregiver',
                    hourlyRate: rateById.get(i.caregiver_id) ? String(rateById.get(i.caregiver_id)) : null,
                    need,
                    tier: ctx?.tier ?? 3,
                    viaLabel: connectedThroughLabel(ctx ? { first_name: ctx.via_first_name, last_initial: ctx.via_last_initial } : null),
                    distance: ctx?.distance_miles ?? null,
                } as InterestItem;
            })
            .filter(Boolean) as InterestItem[];

        // Connections first, then friends-of-friends, then community;
        // nearest first within a tier (unknown distance last).
        built.sort((a, b) =>
            (a.tier - b.tier)
            || ((a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY)),
        );
        setItems(built);
    }, [userId]);

    useEffect(() => { load(); }, [load]);

    const handleSend = async (item: InterestItem) => {
        if (busyId) return;
        setBusyId(item.interestId);
        try {
            // Rate defaulting lives inside sendCareRequestForNeed now
            // (build #22) — the need is sent as written.
            const { error, safetyBlock: block } = await sendCareRequestForNeed({
                familyId: userId,
                familyName,
                need: item.need,
                recipientId: item.caregiverId,
            });
            setSafetyBlock(block ?? null);
            if (!error) {
                setItems(prev => (prev || []).filter(i => i.interestId !== item.interestId));
            }
        } finally {
            setBusyId(null);
        }
    };

    const handleDismiss = async (item: InterestItem) => {
        if (busyId) return;
        setBusyId(item.interestId);
        try {
            await supabase
                .from('interest_requests')
                .update({ status: 'dismissed' })
                .eq('id', item.interestId);
            setItems(prev => (prev || []).filter(i => i.interestId !== item.interestId));
        } finally {
            setBusyId(null);
        }
    };

    if (!items || items.length === 0) return null;

    return (
        <section
            style={{
                background: '#fff', borderRadius: 20,
                border: '1px solid #F8C3B3',
                boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)', padding: 24,
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 4px' }}>
                Interested in your needs
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 14px', fontFamily: 'Inter, sans-serif', lineHeight: 1.5 }}>
                These people raised a hand for your childcare. Send a request to the one you want — they can accept it right away.
            </p>
            <SafetySendGate block={safetyBlock} isOwner />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                {items.map((item, i) => (
                    <div
                        key={item.interestId}
                        style={{
                            padding: '14px 0',
                            borderTop: i === 0 ? 'none' : '1px solid #FDF0E9',
                            fontFamily: 'Inter, sans-serif',
                        }}
                    >
                        {/* Row 1: who + which need, full width — the old
                            single-line flex squeezed this text into a
                            word-by-word column between the avatar and
                            the buttons on phone widths. */}
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                            <Link to={`/member/${item.caregiverId}`} style={{ flexShrink: 0, borderRadius: '50%' }} aria-label={`View ${item.name}'s profile`}>
                                {item.avatarUrl ? (
                                    <img src={item.avatarUrl} alt="" style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '2px solid #8BD7C7', display: 'block' }} />
                                ) : (
                                    <span style={{
                                        width: 44, height: 44, borderRadius: '50%',
                                        background: '#d8f5e5', color: '#1E6B4E',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontWeight: 700, fontSize: 17, fontFamily: 'Comfortaa, sans-serif',
                                    }}>
                                        {item.firstName.charAt(0) || 'M'}
                                    </span>
                                )}
                            </Link>
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <p style={{ fontSize: 14, fontWeight: 600, color: '#2F3E34', margin: 0 }}>
                                    <Link to={`/member/${item.caregiverId}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                                        {item.name}
                                    </Link>
                                    <span style={{ color: '#546E5C', fontWeight: 400 }}> is interested</span>
                                </p>
                                <p style={{ fontSize: 13, color: '#546E5C', margin: '2px 0 0', lineHeight: 1.45 }}>
                                    {needTitle(item.need) || kindLabel(item.need)} · {describeNeedSchedule(item.need)}
                                    {rateText(item.need.hourly_rate) ? ` · ${rateText(item.need.hourly_rate)}` : ''}
                                </p>
                                {(item.viaLabel || item.tier === 1 || distanceWords(item.distance)) && (
                                    <p style={{ fontSize: 12.5, color: '#1E6B4E', margin: '2px 0 0', lineHeight: 1.45, fontWeight: 600 }}>
                                        {[
                                            item.tier === 1 ? 'Your connection' : item.viaLabel,
                                            distanceWords(item.distance),
                                        ].filter(Boolean).join(' · ')}
                                    </p>
                                )}
                            </div>
                        </div>
                        {/* Row 2: the actions, full width — Message sits
                            beside Send request / Dismiss. */}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                            <button
                                type="button"
                                disabled={busyId === item.interestId}
                                onClick={() => handleSend(item)}
                                style={{
                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                    fontSize: 12, fontWeight: 700, padding: '9px 16px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    opacity: busyId === item.interestId ? 0.5 : 1,
                                }}
                            >
                                {busyId === item.interestId ? 'Sending…' : 'Send request'}
                            </button>
                            <Link
                                to={`/messages?to=${item.caregiverId}`}
                                style={{
                                    background: '#fff', color: '#1E6B4E',
                                    border: '1px solid #8BD7C7',
                                    fontSize: 12, fontWeight: 700, padding: '9px 16px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif', textDecoration: 'none',
                                    display: 'inline-flex', alignItems: 'center',
                                }}
                            >
                                Message
                            </Link>
                            <button
                                type="button"
                                disabled={busyId === item.interestId}
                                onClick={() => handleDismiss(item)}
                                style={{
                                    background: '#fff', color: '#1E6B4E',
                                    border: '1px solid #8BD7C7',
                                    fontSize: 12, fontWeight: 700, padding: '9px 16px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    opacity: busyId === item.interestId ? 0.5 : 1,
                                }}
                            >
                                Dismiss
                            </button>
                        </div>
                    </div>
                ))}
            </div>
        </section>
    );
}
