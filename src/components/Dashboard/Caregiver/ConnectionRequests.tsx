import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { childrenAgesOnly, describeNeedSchedule, memberLabel, needTitle, rateText } from '../../../lib/sitHelpers';
import { isChildcareServiceType } from '../../../lib/serviceKinds';
import { sendCareEventEmail } from '../../../lib/notifications';

// ── Requests from your connections ─────────────────────────────────────
// Open care needs posted by families this caregiver is connected to
// (readable through the "Connected users can view care needs" policy).
// This is discovery, not a direct ask: the caregiver expresses interest
// (an interest_requests row, status 'pending'), the family is notified,
// and the family's own needs list shows her name. Needs she was already
// sent directly (a 'care_need' notification) live on the jobs card, and
// needs she accepted or declined are not shown again. The section hides
// entirely when there is nothing open.
// Caretaker-services (2026-12-05): CHILDCARE needs only. Concierge
// kinds (doula / overnight newborn / pet care) are matched by the
// Opeari team by hand and must never surface here — filtered below,
// and backstopped by the connections RLS policy itself (migration
// 20261205040000).
interface OpenNeed {
    need: any;
    familyName: string;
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
            if (!isChildcareServiceType(n.service_type)) return false;
            const lastDay = n.end_date || n.start_date;
            return !lastDay || lastDay >= todayIso;
        });
        if (openNeeds.length === 0) { setRows([]); return; }

        const needIds = openNeeds.map(n => n.id);
        const [{ data: interests }, { data: sentToMe }, { data: families }] = await Promise.all([
            supabase.from('interest_requests').select('request_id, status').eq('caregiver_id', userId).in('request_id', needIds),
            supabase.from('notifications').select('care_need_id').eq('user_id', userId).eq('type', 'care_need').in('care_need_id', needIds),
            supabase.from('members_connected').select('id, first_name, last_name, neighborhood, privacy_show_location').in('id', otherIds),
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
        <section style={{
            background: '#fff', borderRadius: 20,
            border: '1px solid #8BD7C7',
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
        }}>
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                Requests from your connections
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
                Childcare needs from families you are connected to. Let them know you are interested.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                {rows.map((row, i) => {
                    const kids = childrenAgesOnly(row.need);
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
