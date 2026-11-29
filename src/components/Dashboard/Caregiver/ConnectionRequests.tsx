import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { childrenDisplay, describeNeedSchedule, memberLabel, needTitle, rateText } from '../../../lib/sitHelpers';
import { sendCareEventEmail } from '../../../lib/notifications';
import { FEATURED_CARD, HOME_CARD, HaloAvatar, SectionHeading } from '../homeChrome';

// ── Requests from your connections ─────────────────────────────────────
// Open care needs posted by families this caregiver is connected to
// (readable through the "Connected users can view care needs" policy).
// This is discovery, not a direct ask: the caregiver expresses interest
// (an interest_requests row, status 'pending'), the family is notified,
// and the family's own needs list shows her name. Needs she was already
// sent directly (a 'care_need' notification) live on the jobs card, and
// needs she accepted or declined are not shown again. The section hides
// entirely when there is nothing open.
interface OpenNeed {
    need: any;
    familyName: string;
    familyAvatar: string | null;
    neighborhood: string | null;
    interest: string | null; // null | 'pending'
}

export default function ConnectionRequests({ userId }: { userId: string }) {
    const [rows, setRows] = useState<OpenNeed[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);

    const fetchRows = useCallback(async () => {
        if (!userId) return;

        // Accepted connections (either direction)
        const { data: conns } = await supabase
            .from('connections')
            .select('requester_id, recipient_id')
            .eq('status', 'accepted')
            .or(`requester_id.eq.${userId},recipient_id.eq.${userId}`);
        const otherIds = Array.from(new Set(
            (conns || []).map(c => (c.requester_id === userId ? c.recipient_id : c.requester_id))
        ));
        if (otherIds.length === 0) { setRows([]); return; }

        const today = new Date();
        const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const { data: needs } = await supabase
            .from('care_needs')
            .select('*')
            .in('member_id', otherIds)
            .eq('status', 'open')
            .eq('is_active', true)
            .order('start_date', { ascending: true });
        const openNeeds = (needs || []).filter(n => {
            const lastDay = n.end_date || n.start_date;
            return !lastDay || lastDay >= todayIso;
        });
        if (openNeeds.length === 0) { setRows([]); return; }

        const needIds = openNeeds.map(n => n.id);
        const [{ data: interests }, { data: sentToMe }, { data: families }] = await Promise.all([
            supabase.from('interest_requests').select('request_id, status').eq('caregiver_id', userId).in('request_id', needIds),
            supabase.from('notifications').select('care_need_id').eq('user_id', userId).eq('type', 'care_need').in('care_need_id', needIds),
            supabase.from('members_connected').select('id, first_name, last_name, neighborhood, privacy_show_location, avatar_url').in('id', otherIds),
        ]);
        const interestByReq = new Map((interests || []).map(i => [i.request_id, i.status]));
        const directSent = new Set((sentToMe || []).map(n => n.care_need_id));
        const famById = new Map((families || []).map(f => [f.id, f]));

        const out: OpenNeed[] = [];
        for (const need of openNeeds) {
            const st = interestByReq.get(need.id);
            if (st === 'accepted' || st === 'declined') continue;
            if (directSent.has(need.id) && !st) continue; // handled by the jobs card
            const fam = famById.get(need.member_id);
            out.push({
                need,
                familyName: fam ? memberLabel(fam) : 'A family',
                familyAvatar: fam?.avatar_url || null,
                neighborhood: fam?.privacy_show_location ? (fam?.neighborhood || null) : null,
                interest: st || null,
            });
        }
        setRows(out);
    }, [userId]);

    useEffect(() => {
        if (!userId) return;
        fetchRows();
        const onFocus = () => fetchRows();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [userId, fetchRows]);

    const expressInterest = async (row: OpenNeed) => {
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

            // Tell the family (type 'care_need' — the family's own-need
            // guard keeps this from ever reading as a request to them).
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

            // And email the parent (build #22) — interest used to be
            // in-app only, so a parent who didn't open the app never
            // learned someone raised a hand.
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
            <SectionHeading sub>
                Requests from your connections
            </SectionHeading>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
                Childcare needs from families you are connected to. Let them know you are interested.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                {rows.map((row, i) => {
                    const kids = childrenDisplay(row.need);
                    const textBlock = (
                        <Link
                            to={`/jobs/${row.need.id}`}
                            style={{ minWidth: 0, textDecoration: 'none', color: 'inherit', display: 'block' }}
                            aria-label="See the full job details"
                        >
                            {needTitle(row.need) && (
                                <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', margin: '0 0 2px', fontFamily: 'Comfortaa, sans-serif' }}>
                                    {needTitle(row.need)}
                                </p>
                            )}
                            <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', margin: '0 0 2px' }}>
                                {describeNeedSchedule(row.need)}
                            </p>
                            <p style={{ fontSize: 13, color: '#2F3E34', margin: 0, lineHeight: 1.5 }}>
                                {kids ? <>For <strong>{kids}</strong> · </> : null}
                                {row.familyName}
                                {row.neighborhood ? <span style={{ color: '#546E5C' }}> · {row.neighborhood}</span> : null}
                                {rateText(row.need.hourly_rate) ? <span style={{ color: '#546E5C' }}> · {rateText(row.need.hourly_rate)}</span> : null}
                            </p>
                        </Link>
                    );
                    const action = row.interest === 'pending' ? (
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
                    );
                    // The first (soonest) request is this home's primary
                    // card: it carries the featured treatment — the
                    // mint-to-coral gradient border and the family's
                    // photo in the soft mint halo — the same treatment
                    // as the parent home's main card. Later requests
                    // stay as quieter rows beneath it.
                    if (i === 0) {
                        return (
                            <div
                                key={row.need.id}
                                style={{
                                    ...FEATURED_CARD,
                                    borderRadius: 18,
                                    boxShadow: '0 10px 26px rgba(30, 107, 78, 0.10), 0 2px 8px rgba(30, 107, 78, 0.05)',
                                    padding: '16px 18px',
                                    marginBottom: rows.length > 1 ? 4 : 0,
                                }}
                            >
                                <div
                                    style={{
                                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                                        fontFamily: 'Inter, sans-serif',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                                        <HaloAvatar src={row.familyAvatar} name={row.familyName} />
                                        {textBlock}
                                    </div>
                                    {action}
                                </div>
                            </div>
                        );
                    }
                    return (
                        <div
                            key={row.need.id}
                            style={{
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                                padding: '14px 0',
                                borderTop: '1px solid #E8F5F0',
                                fontFamily: 'Inter, sans-serif',
                            }}
                        >
                            {textBlock}
                            {action}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
