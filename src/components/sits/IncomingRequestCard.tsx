import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import {
    buildIcs,
    childrenAgesOnly,
    childrenDisplay,
    describeNeedSchedule,
    describeSitWhen,
    downloadIcs,
    firstChildName,
    memberLabel,
    needTitle,
    rateText,
    rateWithBasisText,
    sitStatusLabel,
} from '../../lib/sitHelpers';
import { AcceptRefusedError, respondToCareRequest } from '../../lib/sitActions';
import SitConfirmBar, { type ConfirmableSit } from './SitConfirmBar';
import { EmptyPear, HOME_CARD, SectionHeading } from '../Dashboard/homeChrome';
import type { Lang } from '../../lib/sitHelpers';
import { strings } from '../../lib/i18n';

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
//
// Build #21: EVERY pending directed request renders as its own
// prominent card — family name first, "sent you a request", schedule,
// children, rate — so a request can never again read as a bare date
// line the caregiver might scroll past.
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
    // Build #9: the caregiver home renders in the viewer's language.
    // The 'requests' variant is family-side and stays English in the
    // MVP, whatever the prop says.
    lang?: Lang;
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

async function familyNameFor(memberId: string | null, fallback = 'A family'): Promise<string> {
    if (!memberId) return fallback;
    const { data: fam } = await supabase
        .from('members_preview')
        .select('first_name, last_initial')
        .eq('id', memberId)
        .single();
    return fam ? memberLabel(fam) : fallback;
}

export default function IncomingRequestCard({ userId, variant, lang = 'en' }: Props) {
    const effLang: Lang = variant === 'jobs' ? lang : 'en';
    const S = strings(effLang).caregiverHome;
    const familyFallback = effLang === 'es' ? 'Una familia' : 'A family';
    const [pendings, setPendings] = useState<IncomingRequest[]>([]);
    const [accepted, setAccepted] = useState<IncomingRequest | null>(null);
    const [respondingId, setRespondingId] = useState<string | null>(null);
    // S-11: why an accept was refused, per request card (schedule
    // conflict or the need just filled) — shown under the buttons.
    const [refusals, setRefusals] = useState<Record<string, string>>({});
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

        // ALL pending directed requests — each gets its own card.
        const pendingBase: Omit<IncomingRequest, 'familyName'>[] = [];
        const seenNeeds = new Set<string>();
        for (const n of notifRows) {
            const need = needById.get(n.care_need_id);
            if (!need) continue;
            if (need.member_id === userId) continue; // my own need — not a request to me
            if (need.status === 'filled') continue; // filled needs are done (build #22)
            if (seenNeeds.has(n.care_need_id)) continue;
            if (!interestByReq.has(n.care_need_id)) {
                seenNeeds.add(n.care_need_id);
                pendingBase.push({ notificationId: n.id, need, familyId: n.from_user_id, status: 'pending' });
            }
        }
        const pendingFull: IncomingRequest[] = [];
        for (const p of pendingBase) {
            pendingFull.push({ ...p, familyName: await familyNameFor(p.familyId, familyFallback) });
        }
        setPendings(pendingFull);

        // The nearest accepted request (existing behavior — one
        // confirmed booking block with its sit + confirm bar).
        let chosenAccepted: Omit<IncomingRequest, 'familyName'> | null = null;
        for (const n of notifRows) {
            const need = needById.get(n.care_need_id);
            if (!need) continue;
            if (need.member_id === userId) continue;
            if (interestByReq.get(n.care_need_id) === 'accepted') {
                if (completedNeedIds.has(n.care_need_id)) continue;
                chosenAccepted = { notificationId: n.id, need, familyId: n.from_user_id, status: 'accepted' };
                break;
            }
        }

        if (!chosenAccepted) {
            setAccepted(null);
            setSit(null);
            setKidLine(null);
            if (variant === 'jobs' && pendingFull.length === 0) {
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
                if (loose) setLooseFamilyName(await familyNameFor(loose.family_member_id, familyFallback));
            } else {
                setLooseSit(null);
            }
            setLoaded(true);
            return;
        }

        setLooseSit(null);
        setAccepted({ ...chosenAccepted, familyName: await familyNameFor(chosenAccepted.familyId, familyFallback) });

        const { data: sitRow } = await supabase
            .from('sits')
            .select('*')
            .eq('care_need_id', chosenAccepted.need.id)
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
        setLoaded(true);
    }, [userId, variant, familyFallback]);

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

    const respond = async (item: IncomingRequest, newStatus: 'accepted' | 'declined') => {
        if (respondingId) return;
        setRespondingId(item.notificationId);
        setRefusals(prev => {
            if (!(item.notificationId in prev)) return prev;
            const next = { ...prev };
            delete next[item.notificationId];
            return next;
        });
        try {
            // Shared path: interest row, sit creation (with the need's
            // co-parent copied on), and the fan-out to both parents.
            await respondToCareRequest({ need: item.need, caregiverId: userId, status: newStatus });

            await supabase
                .from('notifications')
                .update({ read: true, read_at: new Date().toISOString() })
                .eq('id', item.notificationId);

            if (newStatus === 'accepted') {
                fetchIncoming();
            } else {
                setPendings(prev => prev.filter(p => p.notificationId !== item.notificationId));
            }
            // The response marked the request notification read — nudge
            // the dashboards' focus-refetch so the header bell clears
            // immediately instead of on the next focus change.
            window.dispatchEvent(new Event('focus'));
        } catch (err) {
            if (err instanceof AcceptRefusedError) {
                // S-11: say exactly why, warmly, on the card itself.
                const message = err.kind === 'overlap'
                    ? S.acceptOverlap.replace('{when}', err.conflict
                        ? describeSitWhen(err.conflict, effLang)
                        : describeNeedSchedule(item.need, effLang))
                    : S.acceptFilled;
                setRefusals(prev => ({ ...prev, [item.notificationId]: message }));
            } else {
                console.error('Error responding to sit request:', err);
            }
        } finally {
            setRespondingId(null);
        }
    };

    // Loading: the section renders in its own shape immediately — a
    // neutral skeleton — instead of being absent and popping in
    // (build #22; the jobs variant always shows its empty state once
    // loaded, so the skeleton resolves into it).
    if (!loaded) {
        return (
            <section
                aria-busy="true"
                style={{ ...HOME_CARD }}
            >
                <div style={{ height: 16, width: 130, borderRadius: 6, background: '#EAF3EE', marginBottom: 14 }} />
                <div style={{ height: 13, width: '75%', borderRadius: 6, background: '#F1EDE6', marginBottom: 8 }} />
                <div style={{ height: 13, width: '55%', borderRadius: 6, background: '#F1EDE6' }} />
            </section>
        );
    }
    if (variant === 'requests' && pendings.length === 0 && !accepted) return null;

    const heading = variant === 'jobs' ? S.upcomingJobs : S.requestsForYou;
    const acceptedChildren = accepted
        ? (kidLine || childrenDisplay(accepted.need))
        : null;
    const acceptedSchedule = accepted
        ? (sit ? describeSitWhen(sit, effLang) : describeNeedSchedule(accepted.need, effLang))
        : null;

    return (
        <section style={{ ...HOME_CARD }}>
            <SectionHeading>{heading}</SectionHeading>

            {pendings.length > 0 && (
                <div style={{ fontFamily: 'Inter, sans-serif', marginBottom: accepted || looseSit ? 20 : 0 }}>
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#546E5C', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                        {S.newRequests}
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                        {pendings.map(item => {
                            const kids = childrenAgesOnly(item.need, effLang);
                            const busy = respondingId === item.notificationId;
                            return (
                                <div
                                    key={item.notificationId}
                                    style={{
                                        border: '1.5px solid #F8C3B3', borderRadius: 18,
                                        background: '#FFF8F4', padding: '18px 20px',
                                        boxShadow: '0 8px 22px rgba(30, 107, 78, 0.10)',
                                    }}
                                >
                                    <Link
                                        to={`/jobs/${item.need.id}`}
                                        style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
                                        aria-label={`See the full job details from ${item.familyName}`}
                                    >
                                        <span style={{
                                            display: 'inline-block', background: '#F8C3B3', color: '#17573F',
                                            fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50,
                                            fontFamily: 'Comfortaa, sans-serif', marginBottom: 8,
                                        }}>
                                            {S.newRequest}
                                        </span>
                                        <p style={{ fontSize: 15, color: '#2F3E34', lineHeight: 1.5, margin: '0 0 4px' }}>
                                            <strong>{item.familyName}</strong> {S.sentYouRequest}
                                        </p>
                                        {needTitle(item.need) && (
                                            <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.4, margin: '0 0 2px', fontFamily: 'Comfortaa, sans-serif' }}>
                                                {needTitle(item.need)}
                                            </p>
                                        )}
                                        <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                            {describeNeedSchedule(item.need, effLang)}
                                        </p>
                                        {kids && (
                                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                                {S.careFor} <strong>{kids}</strong>
                                            </p>
                                        )}
                                        {rateText(item.need.hourly_rate) && (
                                            <p style={{ fontSize: 14, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                                {rateText(item.need.hourly_rate)}
                                            </p>
                                        )}
                                        <p style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', margin: '2px 0 14px', fontFamily: 'Comfortaa, sans-serif' }}>
                                            {S.seeFullJob}
                                        </p>
                                    </Link>
                                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => respond(item, 'accepted')}
                                            style={{
                                                background: '#1E6B4E', color: '#fff', border: 'none',
                                                fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                                boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
                                                cursor: busy ? 'wait' : 'pointer',
                                                fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {S.accept}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => respond(item, 'declined')}
                                            style={{
                                                background: '#fff', color: '#1E6B4E',
                                                border: '2px solid #8BD7C7',
                                                fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                                cursor: busy ? 'wait' : 'pointer',
                                                fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {S.decline}
                                        </button>
                                    </div>
                                    {refusals[item.notificationId] && (
                                        <p role="alert" style={{ fontSize: 13, color: '#9C4A1F', fontFamily: 'Inter, sans-serif', margin: '12px 0 0', background: '#FDF1E7', border: '1px solid #F0C9A8', borderRadius: 12, padding: '10px 14px', lineHeight: 1.55 }}>
                                            {refusals[item.notificationId]}
                                        </p>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {accepted ? (
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <Link
                        to={`/jobs/${accepted.need.id}`}
                        style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
                        aria-label="See the full job details"
                    >
                        {needTitle(accepted.need) && (
                            <p style={{ fontSize: 17, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.4, margin: '0 0 2px', fontFamily: 'Comfortaa, sans-serif' }}>
                                {needTitle(accepted.need)}
                            </p>
                        )}
                        {acceptedSchedule && (
                            <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                {acceptedSchedule}
                            </p>
                        )}
                        {acceptedChildren && (
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                {S.careFor} <strong>{acceptedChildren}</strong>
                            </p>
                        )}
                        {/* Build #3: a confirmed booking reads its
                            OWN agreed rate (stamped on the sit at
                            acceptance, basis included) — the need's
                            rate is only the legacy fallback. */}
                        {sit?.agreed_rate != null && Number(sit.agreed_rate) > 0 ? (
                            <p style={{ fontSize: 14, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                {rateWithBasisText(sit.agreed_rate, sit.agreed_rate_basis_children, effLang)}
                            </p>
                        ) : rateText(accepted.need.hourly_rate) && (
                            <p style={{ fontSize: 14, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                                {rateText(accepted.need.hourly_rate)}
                            </p>
                        )}
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                            <strong style={{ color: '#2F3E34' }}>{accepted.familyName}</strong> — {S.confirmedCareSuffix}
                        </p>
                    </Link>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{
                            display: 'inline-block', background: '#e8f5f0', color: '#17573F',
                            fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                            fontFamily: 'Comfortaa, sans-serif',
                        }}>
                            {sit ? sitStatusLabel(sit.status, effLang) : S.confirmed}
                        </span>
                        {sit && (
                            <Link
                                to={`/sits/${sit.id}`}
                                style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                            >
                                {S.viewCareDetails}
                            </Link>
                        )}
                        {sit && sit.scheduled_date && sit.start_time && sit.end_time && (
                            <button
                                type="button"
                                onClick={() => downloadIcs('opeari-care.ics', buildIcs({
                                    title: needTitle(accepted.need) || `Childcare — ${firstChildName(accepted.need) || 'care'}`,
                                    date: sit.scheduled_date,
                                    startTime: sit.start_time,
                                    endTime: sit.end_time,
                                }))}
                                style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer', textDecoration: 'underline' }}
                            >
                                {S.addToCalendar}
                            </button>
                        )}
                    </div>
                    {sit && (
                        <SitConfirmBar
                            sit={sit as ConfirmableSit}
                            myId={userId}
                            otherFirstName={(accepted.familyName || 'the family').split(/\s+/)[0]}
                            onChanged={() => fetchIncoming()}
                            lang={effLang}
                        />
                    )}
                </div>
            ) : looseSit ? (
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 4px' }}>
                        {describeSitWhen(looseSit, effLang)}
                    </p>
                    {looseSit.children_names && (
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                            {S.careFor} <strong>{looseSit.children_names}</strong>
                        </p>
                    )}
                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                        <strong style={{ color: '#2F3E34' }}>{looseFamilyName}</strong> — {S.yourCareSuffix}
                    </p>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{
                            display: 'inline-block', background: '#e8f5f0', color: '#17573F',
                            fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                            fontFamily: 'Comfortaa, sans-serif',
                        }}>
                            {sitStatusLabel(looseSit.status, effLang)}
                        </span>
                        <Link
                            to={`/sits/${looseSit.id}`}
                            style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            {S.viewCareDetails}
                        </Link>
                    </div>
                </div>
            ) : pendings.length === 0 ? (
                <div
                    style={{
                        background: '#FFF3EC', border: '1px solid #F8C3B3', borderRadius: 18,
                        padding: '18px 20px', fontFamily: 'Inter, sans-serif',
                        display: 'flex', gap: 14, alignItems: 'flex-start',
                    }}
                >
                    <EmptyPear src="/opeari-proud.webp" width={64} />
                    <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                        {S.emptyJobs}
                    </p>
                </div>
            ) : null}
        </section>
    );
}
