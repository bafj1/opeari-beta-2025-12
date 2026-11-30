import { useState, useEffect, useCallback } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    childrenDisplay,
    describeNeedSchedule,
    formatDateLong,
    formatTime12,
    jobHeading,
    kindChipStyle,
    kindLabel,
    memberLabel,
    rateText,
} from '../lib/sitHelpers';
import { respondToCareRequest } from '../lib/sitActions';
import { sendCareEventEmail } from '../lib/notifications';
import { HOME_PAGE_BACKGROUND } from '../components/Dashboard/homeChrome';

// ── Job detail (the opportunity view) ──────────────────────────────────
// What a caregiver sees when they tap a request: the whole opportunity
// before they decide — who, which children, when, the neighborhood and
// the rate. The address is NOT here: it unlocks on the sit page after
// accepting, as designed. Actions mirror the home cards exactly (the
// shared respondToCareRequest), or "I'm interested" for an open need
// from a connection that wasn't sent directly.

const cardStyle: React.CSSProperties = {
    background: '#fff', borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)', padding: 24,
};

function kidAgeLabel(kid: any): string | null {
    if (kid.birthday) {
        const b = new Date(`${kid.birthday}T12:00:00`);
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

export default function JobDetail() {
    const { needId } = useParams<{ needId: string }>();
    const { viewer } = useViewer();
    const myId = viewer?.member?.id as string | undefined;

    const [need, setNeed] = useState<any | null>(null);
    const [family, setFamily] = useState<any | null>(null);
    const [interest, setInterest] = useState<string | null>(null);
    const [hasDirectRequest, setHasDirectRequest] = useState(false);
    const [sitId, setSitId] = useState<string | null>(null);
    const [kidLine, setKidLine] = useState<string | null>(null);
    const [sitterRate, setSitterRate] = useState<{ rate: number; name: string } | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!needId || !myId) return;
        const { data: needRow } = await supabase
            .from('care_needs')
            .select('*')
            .eq('id', needId)
            .maybeSingle();
        if (!needRow) { setLoading(false); return; }
        setNeed(needRow);

        // Rate fallback (build #26): a posted or invite-path need may
        // carry no rate — directed sends back-fill it from the
        // sitter's profile, these paths never do. The caregiver
        // viewing this job still has her own profile rate; surface it
        // as hers rather than leaving the money fact blank.
        // Render-time only — nothing is written onto the need.
        if ((needRow.hourly_rate === null || needRow.hourly_rate === undefined || needRow.hourly_rate === '')
            && needRow.member_id !== myId) {
            const { data: profile } = await supabase
                .from('caregiver_profiles')
                .select('hourly_rate, first_name, last_name')
                .eq('user_id', myId)
                .maybeSingle();
            const pr = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
            if (isFinite(pr) && pr > 0) {
                setSitterRate({ rate: pr, name: memberLabel(profile as any) });
            }
        }

        const { data: fam } = await supabase
            .from('members_preview')
            .select('id, first_name, last_initial, neighborhood, privacy_show_location')
            .eq('id', needRow.member_id)
            .single();
        if (fam) setFamily(fam);

        const [{ data: ints }, { data: notifs }, { data: sitRow }] = await Promise.all([
            supabase.from('interest_requests').select('status').eq('request_id', needId).eq('caregiver_id', myId),
            supabase.from('notifications').select('id').eq('user_id', myId).eq('type', 'care_need').eq('care_need_id', needId),
            supabase.from('sits').select('id').eq('care_need_id', needId).eq('caregiver_member_id', myId).maybeSingle(),
        ]);
        setInterest(ints && ints.length > 0 ? ints[0].status : null);
        setHasDirectRequest((notifs || []).length > 0);
        if (sitRow) {
            setSitId(sitRow.id);
            const { data: kids } = await supabase
                .from('kids')
                .select('first_name, name, birthday, birth_year')
                .eq('user_id', needRow.member_id);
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
        setLoading(false);
    }, [needId, myId]);

    useEffect(() => { load(); }, [load]);

    const respond = async (status: 'accepted' | 'declined') => {
        if (!need || busy) return;
        setBusy(true);
        try {
            const { sitId: newSitId } = await respondToCareRequest({ need, caregiverId: myId!, status });
            if (status === 'accepted') {
                setInterest('accepted');
                if (newSitId) setSitId(newSitId);
                setDone('accepted');
            } else {
                setInterest('declined');
                setDone('declined');
            }
        } catch (err) {
            console.error('Error responding to request:', err);
        } finally {
            setBusy(false);
        }
    };

    const expressInterest = async () => {
        if (!need || busy) return;
        setBusy(true);
        try {
            const { error } = await supabase
                .from('interest_requests')
                .upsert(
                    { request_id: need.id, caregiver_id: myId, status: 'pending' },
                    { onConflict: 'request_id,caregiver_id' }
                );
            if (error) throw error;
            const me = viewer?.member;
            await supabase.from('notifications').insert({
                user_id: need.member_id,
                type: 'care_need',
                title: 'Interest in your childcare need',
                body: `${me ? memberLabel(me) : 'A sitter'} is interested — ${describeNeedSchedule(need)}.`,
                from_user_id: myId,
                care_need_id: need.id,
                link: `/care-needs#need-${need.id}`,
            });
            // And email the parent (build #22).
            sendCareEventEmail({
                kind: 'care_interest',
                recipientId: need.member_id,
                senderName: me ? memberLabel(me) : 'A sitter',
                detailText: describeNeedSchedule(need),
                needId: need.id,
            }).catch(() => { /* best-effort */ });
            setInterest('pending');
        } catch (err) {
            console.error('Error expressing interest:', err);
        } finally {
            setBusy(false);
        }
    };

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <p style={{ color: '#546E5C', fontFamily: 'Inter, sans-serif', fontSize: 14 }}>Loading the job…</p>
            </div>
        );
    }

    if (!need) {
        return (
            <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
                <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px' }}>
                    <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>Back to home</Link>
                    <section style={{ ...cardStyle, marginTop: 16 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            This job could not be found.
                        </p>
                    </section>
                </div>
            </div>
        );
    }

    const isOwner = need.member_id === myId;
    // Heading: the family's title, or "Babysitter for Kit" — never the
    // bare schedule (Date and Time are their own rows below).
    const heading = jobHeading(need);
    // Post-accept, kidLine comes from the family's kids rows; before
    // that, the need's own captured display line (names + ages).
    const children = kidLine || childrenDisplay(need);
    const schedule = describeNeedSchedule(need);
    const rate = rateText(need.hourly_rate);
    const familyNotes = (need.notes_for_caregiver || '')
        .split('\n')
        .filter((line: string) => !/^Children:\s*/.test(line.trim()))
        .join('\n')
        .trim();
    const neighborhood = family?.privacy_show_location ? family?.neighborhood : null;

    // Titled sections (round 3): Date and Time are separate rows. The
    // date part is the schedule with the times stripped; for a one-time
    // need the full long date reads better.
    const datePart = (need.duration_type || 'one-time').toLowerCase() === 'one-time' && need.start_date
        ? formatDateLong(need.start_date)
        : describeNeedSchedule({ ...need, start_time: null, end_time: null });
    const timePart = need.start_time && need.end_time
        ? `${formatTime12(need.start_time)} – ${formatTime12(need.end_time)}`
        : need.start_time
            ? formatTime12(need.start_time)
            : null;
    const rows: { label: string; value: string }[] = [
        { label: 'Family', value: family ? memberLabel(family) : 'A family' },
    ];
    if (children) rows.push({ label: 'Children', value: children });
    if (datePart) rows.push({ label: 'Date', value: datePart });
    if (timePart) rows.push({ label: 'Time', value: timePart });
    if (neighborhood) rows.push({ label: 'Neighborhood', value: neighborhood });
    if (rate) rows.push({ label: 'Rate', value: rate });
    else if (sitterRate) rows.push({ label: `${sitterRate.name}'s rate`, value: rateText(sitterRate.rate) || '' });

    return (
        <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Job Details | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px', boxSizing: 'border-box' }}>
                <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>Back to home</Link>

                <section style={{ ...cardStyle, marginTop: 16 }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                        <span style={{ ...kindChipStyle(need.kind || need.care_type), fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                            {kindLabel(need)}
                        </span>
                        {need.mothers_helper && (
                            <span style={{ ...kindChipStyle('mothers_helper'), fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                Mother's helper
                            </span>
                        )}
                        {hasDirectRequest && interest === null && (
                            <span style={{ background: '#F8C3B3', color: '#17573F', fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                New request
                            </span>
                        )}
                    </div>

                    <h1 style={{ fontSize: 22, fontWeight: 700, color: '#1E6B4E', margin: '0 0 6px', lineHeight: 1.3 }}>
                        {heading}
                    </h1>
                    <p style={{ fontSize: 14.5, fontWeight: 600, color: '#546E5C', margin: '0 0 14px', fontFamily: 'Inter, sans-serif' }}>
                        {schedule}
                    </p>

                    <div style={{ fontFamily: 'Inter, sans-serif' }}>
                        {rows.map(r => (
                            <p key={r.label} style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                <span style={{ color: '#546E5C', fontWeight: 600 }}>{r.label}: </span>{r.value}
                            </p>
                        ))}
                        {familyNotes && (
                            <div style={{ marginTop: 12 }}>
                                <p style={{ fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 4px' }}>Notes from the family</p>
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0, whiteSpace: 'pre-wrap' }}>{familyNotes}</p>
                            </div>
                        )}
                        <p style={{ fontSize: 12, color: '#546E5C', lineHeight: 1.6, margin: '14px 0 0' }}>
                            {interest === 'accepted' || done === 'accepted' || sitId
                                ? 'The address and home details are on the care page.'
                                : 'The address and home details are shared on the care page once you accept.'}
                        </p>
                    </div>

                    {!isOwner && family && (
                        <div style={{ marginTop: 18 }}>
                            <Link
                                to={`/messages?to=${family.id}`}
                                style={{
                                    display: 'inline-block', background: '#fff', color: '#1E6B4E',
                                    border: '2px solid #8BD7C7', fontSize: 13, fontWeight: 700,
                                    padding: '10px 20px', borderRadius: 50, textDecoration: 'none',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Message {family.first_name || 'the family'}
                            </Link>
                        </div>
                    )}

                    <div style={{ marginTop: 20, borderTop: '1px solid #e8f5f0', paddingTop: 16 }}>
                        {need.status === 'filled' && !sitId && interest !== 'accepted' ? (
                            // Filled needs (build #22): the booking is
                            // made and completed — no respond actions.
                            <p style={{ fontSize: 13, color: '#234434', fontFamily: 'Inter, sans-serif', margin: 0, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 12, padding: '10px 14px' }}>
                                This need has been filled — care was booked and completed.
                            </p>
                        ) : isOwner ? (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: 0 }}>
                                This is your request.{' '}
                                <Link to="/care-needs" style={{ color: '#1E6B4E', fontWeight: 700 }}>Manage it in Care Needs</Link>
                            </p>
                        ) : done === 'declined' || interest === 'declined' ? (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: 0 }}>
                                You declined this one. If that changes, the family can send it again.
                            </p>
                        ) : interest === 'accepted' || done === 'accepted' ? (
                            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                    Confirmed
                                </span>
                                {sitId && (
                                    <Link to={`/sits/${sitId}`} style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}>
                                        View care details
                                    </Link>
                                )}
                            </div>
                        ) : hasDirectRequest ? (
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => respond('accepted')}
                                    style={{
                                        background: '#1E6B4E', color: '#fff', border: 'none',
                                        fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                        boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
                                        cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    Accept
                                </button>
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => respond('declined')}
                                    style={{
                                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                        fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                        cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    Decline
                                </button>
                            </div>
                        ) : interest === 'pending' ? (
                            <span style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                Interest sent
                            </span>
                        ) : (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={expressInterest}
                                style={{
                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                    boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
                                    cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                I'm interested
                            </button>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
