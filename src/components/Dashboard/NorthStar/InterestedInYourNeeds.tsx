import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { describeNeedSchedule, kindLabel, memberLabel, needTitle, rateText } from '../../../lib/sitHelpers';
import { sendCareRequestForNeed } from '../../../lib/careRequests';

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
}

export default function InterestedInYourNeeds({ userId, familyName }: {
    userId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
}) {
    const [items, setItems] = useState<InterestItem[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);

    const load = useCallback(async () => {
        const { data: needs } = await supabase
            .from('care_needs')
            .select('id, member_id, title, kind, care_type, mothers_helper, duration_type, start_date, end_date, days_needed, cadence, start_time, end_time, hourly_rate, children_display, notes_for_caregiver, status')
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
        const [{ data: members }, { data: profiles }] = await Promise.all([
            supabase.from('members').select('id, first_name, last_name, avatar_url, role').in('id', caregiverIds),
            supabase.from('caregiver_profiles').select('user_id, hourly_rate').in('user_id', caregiverIds),
        ]);
        const memberById = new Map((members || []).map(m => [m.id, m]));
        const rateById = new Map((profiles || []).map(p => [p.user_id, p.hourly_rate]));
        const needById = new Map(needs.map(n => [n.id, n]));

        setItems(
            open
                .map(i => {
                    const m = memberById.get(i.caregiver_id) as any;
                    const need = needById.get(i.request_id);
                    if (!m || !need) return null;
                    return {
                        interestId: i.id,
                        caregiverId: i.caregiver_id,
                        name: memberLabel(m),
                        firstName: (m.first_name || '').trim(),
                        avatarUrl: m.avatar_url || null,
                        role: m.role || 'caregiver',
                        hourlyRate: rateById.get(i.caregiver_id) ? String(rateById.get(i.caregiver_id)) : null,
                        need,
                    } as InterestItem;
                })
                .filter(Boolean) as InterestItem[]
        );
    }, [userId]);

    useEffect(() => { load(); }, [load]);

    const handleSend = async (item: InterestItem) => {
        if (busyId) return;
        setBusyId(item.interestId);
        try {
            // Same rate defaulting as the need card: no rate on the need
            // yet + a sitter with a profile rate → that rate goes on the
            // request the sitter sees.
            let needForSend = item.need;
            const isSitter = item.role === 'caregiver' || item.role === 'both';
            if (!item.need.hourly_rate && isSitter && item.hourlyRate) {
                const rateVal = Number(item.hourlyRate);
                if (isFinite(rateVal) && rateVal > 0) {
                    await supabase.from('care_needs').update({ hourly_rate: rateVal }).eq('id', item.need.id);
                    needForSend = { ...item.need, hourly_rate: rateVal };
                }
            }
            const { error } = await sendCareRequestForNeed({
                familyId: userId,
                familyName,
                need: needForSend,
                recipientId: item.caregiverId,
            });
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
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 4px' }}>
                Interested in your needs
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 14px', fontFamily: 'Inter, sans-serif', lineHeight: 1.5 }}>
                These people raised a hand for your childcare. Send a request to the one you want — they can accept it right away.
            </p>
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
