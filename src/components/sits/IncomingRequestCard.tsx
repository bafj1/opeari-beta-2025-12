import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import {
    buildIcs,
    childrenDisplay,
    describeNeedSchedule,
    describeSitWhen,
    downloadIcs,
    firstChildName,
    memberLabel,
    needTitle,
    rateText,
    sitStatusLabel,
} from '../../lib/sitHelpers';
import { respondToCareRequest } from '../../lib/sitActions';
import SitConfirmBar, { type ConfirmableSit } from './SitConfirmBar';

// ── Incoming sit requests (shared) ─────────────────────────────────────
// A family's request arrives as a notification (type 'care_need') whose
// care_need_id points at the family's care_needs row. The recipient reads
// that row through the "Connected users can view care needs" policy. Her
// response is persisted in interest_requests (caregiver_id = herself):
// no row = pending, 'accepted' = confirmed sit, 'declined' = hidden.
// Accepting creates the sits row; from then on the sits row is the
// single source of truth both homes and the sit page read.
//
// Used on the caregiver home (inside "Upcoming jobs") and on the family
// home ("Requests for you") — a friend who is asked to help gets the
// exact same card. Guard: a notification about a need the viewer OWNS
// (e.g. a sitter expressing interest in the family's own need) is not a
// request TO the viewer and is skipped.
interface IncomingRequest {
    notificationId: string;
    need: any;
    familyId: string | null;
    familyName: string;
    status: 'pending' | 'accepted';
}

interface Props {
    userId: string;
    // 'jobs' renders the section shell with the empty state (caregiver
    // home); 'requests' renders nothing at all when there is no request
    // (family home).
    variant: 'jobs' | 'requests';
}

function kidAgeLabel(kid: any): string | null {
    if (kid.birthday) {
        const b = new Date(kid.birthday);
        if (!isNaN(b.getTime())) {
            const now = new Date();
            let age = now.getFullYear() - b.getFullYear();
            const m = now.getMonth() - b.getMonth();
            if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
            if (age >= 0 && age < 18) return `${age}`;
        }
    }
    if (kid.birth_year) {
        const age = new Date().getFullYear() - Number(kid.birth_year);
        if (age >= 0 && age < 18) return `${age}`;
    }
    return null;
}

export default function IncomingRequestCard({ userId, variant }: Props) {
    const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
    const [responding, setResponding] = useState(false);
    const [sit, setSit] = useState<any | null>(null);
    const [looseSit, setLooseSit] = useState<any | null>(null);
    const [looseFamilyName, setLooseFamilyName] = useState('');
    const [kidLine, setKidLine] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);

    const fetchIncoming = useCallback(async () => {
        if (!userId) return;

        const { data: reqNotifs } = await supabase
            .from('notifications')
            .select('id, care_need_id, from_user_id, created_at')
            .eq('user_id', userId)
            .eq('type', 'care_need')
            .not('care_need_id', 'is', null)
            .order('created_at', { ascending: false })
            .limit(10);

        const notifRows = reqNotifs || [];
        const needIds = notifRows.map(n => n.care_need_id);
        const { data: needs } = needIds.length
            ? await supabase.from('care_needs').select('*').in('id', needIds)
            : { data: [] as any[] };
        const { data: interests } = needIds.length
            ? await supabase
                .from('interest_requests')
                .select('request_id, status')
                .eq('caregiver_id', userId)
                .in('request_id', needIds)
            : { data: [] as any[] };

        const needById = new Map((needs || []).map(n => [n.id, n]));
        const interestByReq = new Map((interests || []).map(i => [i.request_id, i.status]));

        // Completed bookings live in History only — an accepted request
        // whose booking is completed must not resurface as an upcoming job.
        const acceptedNeedIds = (interests || []).filter(i => i.status === 'accepted').map(i => i.request_id);
        const { data: mySitsForNeeds } = acceptedNeedIds.length
            ? await supabase.from('sits').select('care_need_id, status').eq('caregiver_member_id', userId).in('care_need_id', acceptedNeedIds)
            : { data: [] as any[] };
        const completedNeedIds = new Set(
            (mySitsForNeeds || []).filter(s => s.status === 'completed').map(s => s.care_need_id),
        );

        let chosen: Omit<IncomingRequest, 'familyName'> | null = null;
        for (const n of notifRows) {
            const need = needById.get(n.care_need_id);
            if (!need) continue;
            if (need.member_id === userId) continue; // my own need — not a request to me
            if (!interestByReq.has(n.care_need_id)) {
                chosen = { notificationId: n.id, need, familyId: n.from_user_id, status: 'pending' };
                break;
            }
        }
        if (!chosen) {
            for (const n of notifRows) {
                const need = needById.get(n.care_need_id);
                if (!need) continue;
                if (need.member_id === userId) continue;
                if (interestByReq.get(n.care_need_id) === 'accepted') {
                    if (completedNeedIds.has(n.care_need_id)) continue;
                    chosen = { notificationId: n.id, need, familyId: n.from_user_id, status: 'accepted' };
                    break;
                }
            }
        }

        if (!chosen) {
            setIncoming(null);
            setSit(null);
            setKidLine(null);
            if (variant === 'jobs') {
                // Fallback: a sit of mine that no notification points at
                // anymore still belongs on this card.
                const { data: mySits } = await supabase
                    .from('sits')
                    .select('*')
                    .eq('caregiver_member_id', userId)
                    .neq('status', 'cancelled')
                    .neq('status', 'completed')
                    .order('created_at', { ascending: false })
                    .limit(1);
                const loose = mySits && mySits.length > 0 ? mySits[0] : null;
                setLooseSit(loose);
                if (loose) {
                    const { data: fam } = await supabase
                        .from('members')
                        .select('first_name, last_name')
                        .eq('id', loose.family_member_id)
                        .single();
                    if (fam) setLooseFamilyName(memberLabel(fam));
                }
            }
            setLoaded(true);
            return;
        }

        setLooseSit(null);

        let familyName = 'A family';
        if (chosen.familyId) {
            const { data: fam } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', chosen.familyId)
                .single();
            if (fam) familyName = memberLabel(fam);
        }
        setIncoming({ ...chosen, familyName });

        if (chosen.status === 'accepted') {
            const { data: sitRow } = await supabase
                .from('sits')
                .select('*')
                .eq('care_need_id', chosen.need.id)
                .eq('caregiver_member_id', userId)
                .maybeSingle();
            setSit(sitRow || null);
            // Once a sit exists, the family's kids rows are readable —
            // show ages where we have them.
            if (sitRow) {
                const { data: kids } = await supabase
                    .from('kids')
                    .select('first_name, name, birthday, birth_year')
                    .eq('user_id', sitRow.family_member_id);
                if (kids && kids.length > 0) {
                    const parts = kids
                        .map(k => {
                            const nm = (k.first_name || k.name || '').trim();
                            if (!nm) return null;
                            const age = kidAgeLabel(k);
                            return age ? `${nm}, ${age}` : nm;
                        })
                        .filter(Boolean) as string[];
                    if (parts.length > 0) setKidLine(parts.join(', '));
                }
            }
        } else {
            setSit(null);
            setKidLine(null);
        }
        setLoaded(true);
    }, [userId, variant]);

    useEffect(() => {
        if (!userId) return;
        fetchIncoming();
        const onFocus = () => fetchIncoming();
        window.addEventListener('focus', onFocus);
        const channel = supabase
            .channel(`incoming_requests_${variant}`)
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
                () => { fetchIncoming(); }
            )
            .subscribe();
        return () => {
            window.removeEventListener('focus', onFocus);
            supabase.removeChannel(channel);
        };
    }, [userId, variant, fetchIncoming]);

    const respond = async (newStatus: 'accepted' | 'declined') => {
        if (!incoming || responding) return;
        setResponding(true);
        try {
            // Shared path: interest row, sit creation (with the need's
            // co-parent copied on), and the fan-out to both parents.
            await respondToCareRequest({ need: incoming.need, caregiverId: userId, status: newStatus });

            await supabase
                .from('notifications')
                .update({ read: true, read_at: new Date().toISOString() })
                .eq('id', incoming.notificationId);

            if (newStatus === 'accepted') {
                setIncoming({ ...incoming, status: 'accepted' });
                fetchIncoming();
            } else {
                setIncoming(null);
            }
            // The response marked the request notification read — nudge
            // the dashboards' focus-refetch so the header bell clears
            // immediately instead of on the next focus change.
            window.dispatchEvent(new Event('focus'));
        } catch (err) {
            console.error('Error responding to sit request:', err);
        } finally {
            setResponding(false);
        }
    };

    if (!loaded) return null;
    if (variant === 'requests' && !incoming) return null;

    const heading = variant === 'jobs' ? 'Upcoming jobs' : 'Requests for you';
    const children = incoming
        ? (kidLine || childrenDisplay(incoming.need))
        : null;
    const schedule = incoming
        ? (incoming.status === 'accepted' && sit ? describeSitWhen(sit) : describeNeedSchedule(incoming.need))
        : null;

    return (
        <section style={{
            background: '#fff', borderRadius: 20,
            border: '1px solid #8BD7C7',
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
        }}>
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif' }}>{heading}</h2>
            {incoming ? (
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <Link
                        to={`/jobs/${incoming.need.id}`}
                        style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
                        aria-label="See the full job details"
                    >
                        {needTitle(incoming.need) && (
                            <p style={{ fontSize: 17, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.4, margin: '0 0 2px', fontFamily: 'Comfortaa, sans-serif' }}>
                                {needTitle(incoming.need)}
                            </p>
                        )}
                        {schedule && (
                            <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                {schedule}
                            </p>
                        )}
                        {children && (
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                Care for <strong>{children}</strong>
                            </p>
                        )}
                        {rateText(incoming.need.hourly_rate) && (
                            <p style={{ fontSize: 14, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                {rateText(incoming.need.hourly_rate)}
                            </p>
                        )}
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                            <strong style={{ color: '#2F3E34' }}>{incoming.familyName}</strong>
                            {incoming.status === 'pending' ? ' sent you a childcare request' : ' — your confirmed care'}
                        </p>
                        {incoming.status === 'pending' && (
                            <p style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', margin: '0 0 14px', fontFamily: 'Comfortaa, sans-serif' }}>
                                See the full job
                            </p>
                        )}
                    </Link>
                    {incoming.status === 'pending' ? (
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                disabled={responding}
                                onClick={() => respond('accepted')}
                                style={{
                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                    cursor: responding ? 'wait' : 'pointer',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Accept
                            </button>
                            <button
                                type="button"
                                disabled={responding}
                                onClick={() => respond('declined')}
                                style={{
                                    background: '#fff', color: '#1E6B4E',
                                    border: '2px solid #8BD7C7',
                                    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                    cursor: responding ? 'wait' : 'pointer',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Decline
                            </button>
                        </div>
                    ) : (
                        <>
                            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{
                                    display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                                    fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}>
                                    {sit ? sitStatusLabel(sit.status) : 'Confirmed'}
                                </span>
                                {sit && (
                                    <Link
                                        to={`/sits/${sit.id}`}
                                        style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                                    >
                                        View care details
                                    </Link>
                                )}
                                {sit && sit.scheduled_date && sit.start_time && sit.end_time && (
                                    <button
                                        type="button"
                                        onClick={() => downloadIcs('opeari-care.ics', buildIcs({
                                            title: needTitle(incoming.need) || `Childcare — ${firstChildName(incoming.need) || 'care'}`,
                                            date: sit.scheduled_date,
                                            startTime: sit.start_time,
                                            endTime: sit.end_time,
                                        }))}
                                        style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer', textDecoration: 'underline' }}
                                    >
                                        Add to calendar
                                    </button>
                                )}
                            </div>
                            {sit && (
                                <SitConfirmBar
                                    sit={sit as ConfirmableSit}
                                    myId={userId}
                                    otherFirstName={(incoming.familyName || 'the family').split(/\s+/)[0]}
                                    onChanged={() => fetchIncoming()}
                                />
                            )}
                        </>
                    )}
                </div>
            ) : looseSit ? (
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                        {describeSitWhen(looseSit)}
                    </p>
                    {looseSit.children_names && (
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                            Care for <strong>{looseSit.children_names}</strong>
                        </p>
                    )}
                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                        <strong style={{ color: '#2F3E34' }}>{looseFamilyName}</strong> — your care
                    </p>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{
                            display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                            fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                            fontFamily: 'Comfortaa, sans-serif',
                        }}>
                            {sitStatusLabel(looseSit.status)}
                        </span>
                        <Link
                            to={`/sits/${looseSit.id}`}
                            style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            View care details
                        </Link>
                    </div>
                </div>
            ) : (
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>
                    When a family confirms care with you, it lives here — the brief, the updates, the summary.
                </p>
            )}
        </section>
    );
}
