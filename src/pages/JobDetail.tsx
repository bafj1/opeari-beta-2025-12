import { useState, useEffect, useCallback, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    bookingTotalText,
    childrenAgesOnly,
    childrenDisplay,
    combinedRateText,
    describeNeedSchedule,
    describeSitWhen,
    formatDateLong,
    formatTime12,
    jobHeading,
    kindChipStyle,
    kindLabel,
    memberLabel,
    rateWithBasisText,
} from '../lib/sitHelpers';
import { AcceptRefusedError, respondToCareRequest } from '../lib/sitActions';
import { sendCareEventEmail } from '../lib/notifications';
import { connectedThroughLabel, distanceWords } from '../lib/distance';
import { HOME_PAGE_BACKGROUND } from '../components/Dashboard/homeChrome';
import { strings, useLang } from '../lib/i18n';

// ── Job detail (the opportunity view) ──────────────────────────────────
// What a caregiver sees when they tap a request: the whole opportunity
// before they decide — who, which children, when, the neighborhood and
// the rate. The address is NOT here: it unlocks on the sit page after
// accepting, as designed. Actions mirror the home cards exactly (the
// shared respondToCareRequest), or "I'm interested" for an open need
// from a connection that wasn't sent directly.
//
// Community mode (build #45): when the base row is not readable —
// the need was posted to the community and this caregiver is not a
// connection of the family — the page renders from the staged
// preview RPC instead: date, time, neighborhood, children's count
// and ages (chunk 2 — names never render before acceptance, on any
// surface), the family's first name + last initial, distance
// in words and the friends-of-friends path when one exists. The
// family's rate IS part of this single-need preview (chunk 2: it is
// revealed on the click-in, never on the browse list). No
// notes, no message door: "I'm interested" is the
// only action, and the full detail unlocks when the family picks
// her and the send path ensures the connection (build #38).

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
    // Build #9: the job detail renders in the viewer's language.
    const lang = useLang();
    const S = strings(lang).jobDetail;

    const [need, setNeed] = useState<any | null>(null);
    const [preview, setPreview] = useState<any | null>(null);
    const [family, setFamily] = useState<any | null>(null);
    // Two-way referrals (2026-12-09): the family's standing as
    // this caregiver may read it — the vouch label in the words
    // the referrer's attribution choice permits (a private vouch
    // returns no label) plus the completed-session count, from
    // get_family_standing_display. Null when the RPC hands out
    // nothing worth a row.
    const [familyStanding, setFamilyStanding] = useState<{ label: string | null; sessions: number } | null>(null);
    const [interest, setInterest] = useState<string | null>(null);
    const [hasDirectRequest, setHasDirectRequest] = useState(false);
    const [sitId, setSitId] = useState<string | null>(null);
    const [kidLine, setKidLine] = useState<string | null>(null);
    const [sitterRate, setSitterRate] = useState<{ rate: number; name: string; basis: number | null } | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    // UX-01 (2026-12-02): action failures surface here, in the
    // open, with the buttons still live to retry — they used to
    // go to the console only and the sitter saw nothing happen.
    const [actionError, setActionError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    // Chunk 2: the one-step rate proposal on an open-rate need —
    // the caregiver proposes ("Accept at $X"), the family confirms
    // or declines on their need card, and only then does the plain
    // Accept book the care (at the confirmed rate on the need).
    const [myProposal, setMyProposal] = useState<{ rate: number; status: string } | null>(null);
    const [proposalRate, setProposalRate] = useState('');
    const viewRecorded = useRef<string | null>(null);

    const load = useCallback(async () => {
        if (!needId || !myId) return;
        const { data: needRow } = await supabase
            .from('care_needs')
            .select('*')
            .eq('id', needId)
            .maybeSingle();

        // Community fallback (build #45): no base row for this viewer
        // — try the staged preview. Eligibility (approved caregiver,
        // travel distance, test-account match) is enforced inside
        // the RPC; no row back means this job is not hers to see.
        let prev: any | null = null;
        if (!needRow) {
            const { data: prevRows } = await supabase.rpc('community_need_preview', { p_need_id: needId });
            prev = (prevRows as any[])?.[0] || null;
            if (!prev) { setLoading(false); return; }
            setPreview(prev);
        } else {
            setNeed(needRow);
        }
        const ownerId = needRow ? needRow.member_id : prev.parent_id;

        // Rate fallback (build #26, reworked #49): a need may carry
        // no rate — a direct send to a rated sitter deliberately
        // leaves it NULL now (her profile rate is the term; nothing
        // is written onto the need), and posted or invite-path needs
        // may never have had one. The caregiver viewing this job
        // still has her own profile rate; surface it as hers rather
        // than leaving the money fact blank.
        // Render-time only — nothing is written onto the need. In
        // community mode the family's rate is never part of the
        // preview, so the fallback always applies there.
        if (((needRow && (needRow.hourly_rate === null || needRow.hourly_rate === undefined || needRow.hourly_rate === '')) || prev)
            && ownerId !== myId) {
            const { data: profile } = await supabase
                .from('caregiver_profiles')
                .select('hourly_rate, rate_basis_children, first_name, last_name')
                .eq('user_id', myId)
                .maybeSingle();
            const pr = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
            if (isFinite(pr) && pr > 0) {
                setSitterRate({
                    rate: pr,
                    name: memberLabel(profile as any),
                    basis: profile?.rate_basis_children != null ? Number(profile.rate_basis_children) : null,
                });
            }
        }

        const { data: fam } = await supabase
            .from('members_preview')
            .select('id, first_name, last_initial, neighborhood, privacy_show_location')
            .eq('id', ownerId)
            .single();
        if (fam) setFamily(fam);

        // The family's standing, read the same careful way as
        // everything else on this page: the RPC decides what may
        // display (attribution choice, test rule, viewer rule)
        // and this page only renders what it hands out.
        if (ownerId !== myId) {
            const { data: standing } = await supabase.rpc('get_family_standing_display', { p_family_id: ownerId });
            const st = standing as { label?: string | null; completed_sessions?: number } | null;
            if (st && (st.label || (typeof st.completed_sessions === 'number' && st.completed_sessions > 0))) {
                setFamilyStanding({ label: st.label || null, sessions: st.completed_sessions || 0 });
            }
        }

        const [{ data: ints }, { data: notifs }, { data: sitRow }] = await Promise.all([
            supabase.from('interest_requests').select('status').eq('request_id', needId).eq('caregiver_id', myId),
            supabase.from('notifications').select('id').eq('user_id', myId).eq('type', 'care_need').eq('care_need_id', needId),
            supabase.from('sits').select('id').eq('care_need_id', needId).eq('caregiver_member_id', myId).maybeSingle(),
        ]);
        setInterest(ints && ints.length > 0 ? ints[0].status : null);
        setHasDirectRequest((notifs || []).length > 0);
        // My rate proposal on this need, if I have made one.
        const { data: proposals } = await supabase
            .from('care_need_rate_proposals')
            .select('rate, status')
            .eq('care_need_id', needId)
            .eq('caregiver_id', myId)
            .order('created_at', { ascending: false })
            .limit(1);
        if (proposals && proposals.length > 0) {
            setMyProposal({ rate: Number(proposals[0].rate), status: proposals[0].status });
        }
        if (sitRow) {
            setSitId(sitRow.id);
            const { data: kids } = await supabase
                .from('kids')
                .select('first_name, name, birthday, birth_year')
                .eq('user_id', ownerId);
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
        setActionError(null);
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
            if (err instanceof AcceptRefusedError) {
                // S-11: the accept was refused for a schedule
                // reason — say exactly why, warmly, in her language.
                setActionError(err.kind === 'overlap'
                    ? S.acceptOverlap.replace('{when}', err.conflict
                        ? describeSitWhen(err.conflict, lang)
                        : describeNeedSchedule(need, lang))
                    : S.acceptFilled);
            } else {
                console.error('Error responding to request:', err);
                setActionError(S.actionError);
            }
        } finally {
            setBusy(false);
        }
    };

    const expressInterest = async () => {
        // In community mode the interest targets the preview's need:
        // the same interest_requests row + parent notification as the
        // connection path writes (build #45).
        const target = need || (preview ? {
            id: needId,
            member_id: preview.parent_id,
            duration_type: preview.duration_type,
            start_date: preview.start_date,
            end_date: preview.end_date,
            days_needed: preview.days_needed,
            cadence: preview.cadence,
            recur_count: preview.recur_count,
            start_time: preview.start_time,
            end_time: preview.end_time,
        } : null);
        if (!target || busy) return;
        setBusy(true);
        setActionError(null);
        try {
            const { error } = await supabase
                .from('interest_requests')
                .upsert(
                    { request_id: target.id, caregiver_id: myId, status: 'pending' },
                    { onConflict: 'request_id,caregiver_id' }
                );
            if (error) throw error;
            const me = viewer?.member;
            await supabase.from('notifications').insert({
                user_id: target.member_id,
                type: 'care_need',
                title: 'Interest in your childcare need',
                body: `${me ? memberLabel(me) : 'A sitter'} is interested — ${describeNeedSchedule(target)}.`,
                from_user_id: myId,
                care_need_id: target.id,
                link: `/care-needs#need-${target.id}`,
            });
            // And email the parent (build #22).
            sendCareEventEmail({
                kind: 'care_interest',
                recipientId: target.member_id,
                senderName: me ? memberLabel(me) : 'A sitter',
                detailText: describeNeedSchedule(target),
                needId: target.id,
            }).catch(() => { /* best-effort */ });
            setInterest('pending');
        } catch (err) {
            console.error('Error expressing interest:', err);
            setActionError(S.actionError);
        } finally {
            setBusy(false);
        }
    };

    // Chunk 2 view tracking: a real caregiver opening this request
    // counts once for the poster ("Viewed N times" on their card) —
    // the care-need twin of build #53's summary stats. The family's
    // own views never count (the RPC skips them too), bots are
    // filtered here, and the count is only ever shown to the poster.
    useEffect(() => {
        if (loading || !needId || !myId) return;
        const ownerId = need?.member_id ?? preview?.parent_id;
        if (!ownerId || ownerId === myId) return;
        if (viewRecorded.current === needId) return;
        if (/bot|crawler|spider|crawling/i.test(navigator.userAgent)) return;
        viewRecorded.current = needId;
        void supabase.rpc('record_care_need_view', { p_need_id: needId });
    }, [loading, needId, myId, need, preview]);

    const proposeRate = async () => {
        if (!need || busy) return;
        const rate = Number(proposalRate);
        if (!isFinite(rate) || rate <= 0) return;
        setBusy(true);
        setActionError(null);
        try {
            const { error } = await supabase
                .from('care_need_rate_proposals')
                .insert({ care_need_id: need.id, caregiver_id: myId, rate });
            if (error) throw error;
            const me = viewer?.member;
            await supabase.from('notifications').insert({
                user_id: need.member_id,
                type: 'care_need',
                title: 'A rate was proposed for your childcare need',
                body: `${me ? memberLabel(me) : 'A sitter'} proposed $${Number.isInteger(rate) ? rate : rate.toFixed(2)}/hr — confirm or decline it on your need card.`,
                from_user_id: myId,
                care_need_id: need.id,
                link: `/care-needs#need-${need.id}`,
            });
            setMyProposal({ rate, status: 'pending' });
        } catch (err) {
            console.error('Error proposing a rate:', err);
            setActionError(S.actionError);
        } finally {
            setBusy(false);
        }
    };

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <p style={{ color: '#546E5C', fontFamily: 'Inter, sans-serif', fontSize: 14 }}>{S.loading}</p>
            </div>
        );
    }

    if (!need && !preview) {
        return (
            <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
                <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px' }}>
                    <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>{S.backHome}</Link>
                    <section style={{ ...cardStyle, marginTop: 16 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {S.notFound}
                        </p>
                    </section>
                </div>
            </div>
        );
    }

    // Display source: the base row when this viewer may read it, else
    // the staged community preview (build #45) — same shape for the
    // fields both carry, with the private ones (title, notes, family
    // rate) absent by construction.
    const previewMode = !need && !!preview;
    const src: any = need || {
        id: needId,
        member_id: preview.parent_id,
        kind: preview.kind,
        care_type: preview.care_type,
        mothers_helper: preview.mothers_helper,
        duration_type: preview.duration_type,
        start_date: preview.start_date,
        end_date: preview.end_date,
        days_needed: preview.days_needed,
        cadence: preview.cadence,
        recur_count: preview.recur_count,
        start_time: preview.start_time,
        end_time: preview.end_time,
        children_display: preview.children_display,
        status: preview.need_status,
        // Chunk 2: the single-need preview now carries the rate —
        // revealed here, on the click-in, never on the browse list.
        hourly_rate: preview.hourly_rate ?? null,
        rate_mode: preview.hourly_rate != null ? 'budget' : null,
        notes_for_caregiver: null,
        title: null,
    };
    const viaLabel = previewMode
        ? connectedThroughLabel({ first_name: preview.via_first_name, last_initial: preview.via_last_initial })
        : null;
    const distance = previewMode ? distanceWords(preview.distance_miles) : null;

    const isOwner = src.member_id === myId;
    // Chunk 2 privacy: until this caregiver accepts (a booking row
    // exists) or the viewer IS the family, children render as count
    // + ages only — in the children row AND in the heading, which
    // used to carry the first child's name ("Babysitter for Kit").
    const accepted = !!sitId || interest === 'accepted' || done === 'accepted';
    const showNames = accepted || isOwner;
    // Heading: the family's title, or "Babysitter for Kit" — never the
    // bare schedule (Date and Time are their own rows below). Before
    // acceptance the name-bearing sources are stripped, so the
    // heading falls back to the kind alone.
    const heading = showNames
        ? jobHeading(src, lang)
        : jobHeading({ ...src, children_display: null, notes_for_caregiver: null }, lang);
    // Post-accept, kidLine comes from the family's kids rows; before
    // that, the need's captured line reduced to count + ages.
    const children = showNames
        ? (kidLine || childrenDisplay(src))
        : childrenAgesOnly(src, lang);
    const schedule = describeNeedSchedule(src, lang);
    const rate = combinedRateText(src, lang);
    const familyNotes = previewMode ? '' : (src.notes_for_caregiver || '')
        .split('\n')
        .filter((line: string) => !/^Children:\s*/.test(line.trim()))
        .join('\n')
        .trim();
    const neighborhood = previewMode
        ? (preview.neighborhood || null)
        : (family?.privacy_show_location ? family?.neighborhood : null);

    // Titled sections (round 3): Date and Time are separate rows. The
    // date part is the schedule with the times stripped; for a one-time
    // need the full long date reads better.
    const datePart = (src.duration_type || 'one-time').toLowerCase() === 'one-time' && src.start_date
        ? formatDateLong(src.start_date, lang)
        : describeNeedSchedule({ ...src, start_time: null, end_time: null }, lang);
    const timePart = src.start_time && src.end_time
        ? `${formatTime12(src.start_time)} – ${formatTime12(src.end_time)}`
        : src.start_time
            ? formatTime12(src.start_time)
            : null;
    const rows: { label: string; value: string }[] = [
        { label: S.family, value: family ? memberLabel(family) : S.aFamily },
    ];
    // Two-way referrals (2026-12-09): the standing row — who
    // vouched for this family (in the referrer's chosen words)
    // and how many care sessions they have completed here. It
    // sits directly under the family row, where a caregiver
    // deciding on this request looks for exactly this.
    if (familyStanding) {
        const parts: string[] = [];
        if (familyStanding.label) parts.push(familyStanding.label);
        if (familyStanding.sessions > 0) {
            parts.push(lang === 'es'
                ? `${familyStanding.sessions} ${familyStanding.sessions === 1 ? 'sesión de cuidado completada' : 'sesiones de cuidado completadas'}`
                : `${familyStanding.sessions} care session${familyStanding.sessions === 1 ? '' : 's'} completed`);
        }
        if (parts.length > 0) {
            rows.push({ label: lang === 'es' ? 'Respaldo' : 'Standing', value: parts.join(' · ') });
        }
    }
    if (children) rows.push({ label: S.children, value: children });
    if (datePart) rows.push({ label: S.date, value: datePart });
    if (timePart) rows.push({ label: S.time, value: timePart });
    if (neighborhood) rows.push({ label: S.neighborhood, value: neighborhood });
    if (distance) rows.push({ label: S.distance, value: distance });
    // The money line (chunk 2): hourly and the overnight fee read
    // together ("$25/hr + $100/night"); an open-rate need says so.
    // The staged community preview carries no overnight flag, so
    // previewMode skips that part by construction.
    if (rate) rows.push({ label: S.rate, value: rate });
    else if (sitterRate && src.rate_mode !== 'open') rows.push({ label: lang === 'es' ? `${S.rateOf} ${sitterRate.name}` : `${sitterRate.name}${S.rateOf}`, value: rateWithBasisText(sitterRate.rate, sitterRate.basis, lang) || '' });
    // Build #2 (story pass): the same total the family saw before
    // sending — one shared helper, so both sides of the booking read
    // identical numbers. A direct send carries no rate on the need
    // (her profile rate is the term), so fall back to that rate —
    // with her stated basis riding on it (Build #3); a rate that
    // came from the need (budget or confirmed proposal) never gets
    // a basis annotation here.
    const effectiveRate = src.hourly_rate != null && src.hourly_rate !== ''
        ? src.hourly_rate
        : (sitterRate && src.rate_mode !== 'open' ? sitterRate.rate : null);
    const total = bookingTotalText({
        rate: effectiveRate,
        startTime: src.start_time,
        endTime: src.end_time,
        overnightRate: src.overnight ? src.overnight_rate : null,
        basisChildren: src.hourly_rate != null && src.hourly_rate !== '' ? null : sitterRate?.basis,
        lang,
    });
    if (total) rows.push({
        label: (src.duration_type || 'one-time').toLowerCase() === 'one-time' ? S.total : S.totalPerSession,
        value: total,
    });

    return (
        <div style={{ minHeight: '100vh', background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Job Details | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px', boxSizing: 'border-box' }}>
                <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>{S.backHome}</Link>

                <section style={{ ...cardStyle, marginTop: 16 }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                        <span style={{ ...kindChipStyle(src.kind || src.care_type), fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                            {kindLabel(src, lang)}
                        </span>
                        {src.mothers_helper && (
                            <span style={{ ...kindChipStyle('mothers_helper'), fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.mothersHelper}
                            </span>
                        )}
                        {hasDirectRequest && interest === null && (
                            <span style={{ background: '#F8C3B3', color: '#17573F', fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.newRequest}
                            </span>
                        )}
                    </div>

                    <h1 style={{ fontSize: 22, fontWeight: 700, color: '#1E6B4E', margin: '0 0 6px', lineHeight: 1.3 }}>
                        {heading}
                    </h1>
                    <p style={{ fontSize: 14.5, fontWeight: 600, color: '#546E5C', margin: '0 0 14px', fontFamily: 'Inter, sans-serif' }}>
                        {schedule}
                    </p>
                    {viaLabel && (
                        <p style={{ fontSize: 13, fontWeight: 600, color: '#1E6B4E', margin: '-8px 0 14px', fontFamily: 'Inter, sans-serif' }}>
                            {viaLabel}
                        </p>
                    )}

                    <div style={{ fontFamily: 'Inter, sans-serif' }}>
                        {rows.map(r => (
                            <p key={r.label} style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                <span style={{ color: '#546E5C', fontWeight: 600 }}>{r.label}: </span>{r.value}
                            </p>
                        ))}
                        {familyNotes && (
                            <div style={{ marginTop: 12 }}>
                                <p style={{ fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 4px' }}>{S.notesFromFamily}</p>
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0, whiteSpace: 'pre-wrap' }}>{familyNotes}</p>
                            </div>
                        )}
                        <p style={{ fontSize: 12, color: '#546E5C', lineHeight: 1.6, margin: '14px 0 0' }}>
                            {previewMode
                                ? S.unlockPreview
                                : interest === 'accepted' || done === 'accepted' || sitId
                                    ? S.unlockAccepted
                                    : S.unlockOnAccept}
                        </p>
                    </div>

                    {!isOwner && family && !previewMode && (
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
                                {lang === 'es'
                                    ? (family.first_name ? `${S.message} ${family.first_name}` : S.messageTheFamily)
                                    : `Message ${family.first_name || 'the family'}`}
                            </Link>
                        </div>
                    )}

                    <div style={{ marginTop: 20, borderTop: '1px solid #e8f5f0', paddingTop: 16 }}>
                        {actionError && (
                            <p role="alert" style={{ fontSize: 13, color: '#9C4A1F', fontFamily: 'Inter, sans-serif', margin: '0 0 12px', background: '#FDF1E7', border: '1px solid #F0C9A8', borderRadius: 12, padding: '10px 14px', lineHeight: 1.55 }}>
                                {actionError}
                            </p>
                        )}
                        {src.status === 'filled' && !sitId && interest !== 'accepted' ? (
                            // Filled needs: a live booking exists for
                            // this need (S-11 closes the need at
                            // accept; before, at completion) — no
                            // respond actions.
                            <p style={{ fontSize: 13, color: '#234434', fontFamily: 'Inter, sans-serif', margin: 0, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 12, padding: '10px 14px' }}>
                                {S.filledNote}
                            </p>
                        ) : isOwner ? (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: 0 }}>
                                {S.yourRequest}{' '}
                                <Link to="/care-needs" style={{ color: '#1E6B4E', fontWeight: 700 }}>{S.manageInCareNeeds}</Link>
                            </p>
                        ) : done === 'declined' || interest === 'declined' ? (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: 0 }}>
                                {S.declinedNote}
                            </p>
                        ) : interest === 'accepted' || done === 'accepted' ? (
                            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                    {S.confirmed}
                                </span>
                                {sitId && (
                                    <Link to={`/sits/${sitId}`} style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}>
                                        {S.viewCareDetails}
                                    </Link>
                                )}
                            </div>
                        ) : src.rate_mode === 'open' && hasDirectRequest && !previewMode ? (
                            // Chunk 2: an open-rate request is accepted
                            // WITH a proposed rate — one step, no
                            // negotiation thread. The family confirms
                            // (the rate lands on the need and the plain
                            // Accept appears here) or declines.
                            myProposal?.status === 'pending' ? (
                                <p style={{ fontSize: 13, color: '#234434', fontFamily: 'Inter, sans-serif', margin: 0, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 12, padding: '10px 14px' }}>
                                    {S.proposedWaitingBefore} ${Number.isInteger(myProposal.rate) ? myProposal.rate : myProposal.rate.toFixed(2)}/{lang === 'es' ? 'hora' : 'hr'}{lang === 'es' ? '' : ' '}{S.proposedWaitingAfter}
                                </p>
                            ) : (
                                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                                    {myProposal?.status === 'declined' && (
                                        <p style={{ fontSize: 13, color: '#9C4A1F', margin: '0 0 10px' }}>
                                            {S.proposalDeclined}
                                        </p>
                                    )}
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 10px', lineHeight: 1.55 }}>
                                        {S.openRateIntro}
                                    </p>
                                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                                        <span style={{ position: 'relative', display: 'inline-block' }}>
                                            <span aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 14, color: '#546E5C', fontWeight: 700 }}>$</span>
                                            <input
                                                type="number"
                                                min={0}
                                                step="0.50"
                                                inputMode="decimal"
                                                value={proposalRate}
                                                onChange={(e) => setProposalRate(e.target.value)}
                                                placeholder="30"
                                                aria-label={S.proposedRateLabel}
                                                style={{
                                                    width: 110, padding: '11px 40px 11px 26px', borderRadius: 999,
                                                    border: '1px solid #8BD7C7', fontSize: 14, color: '#234434', background: '#fff',
                                                }}
                                            />
                                            <span aria-hidden="true" style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: '#546E5C' }}>{lang === 'es' ? '/hora' : '/hr'}</span>
                                        </span>
                                        <button
                                            type="button"
                                            disabled={busy || !(Number(proposalRate) > 0)}
                                            onClick={proposeRate}
                                            style={{
                                                background: '#1E6B4E', color: '#fff', border: 'none',
                                                fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                                boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
                                                cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                opacity: Number(proposalRate) > 0 ? 1 : 0.55,
                                            }}
                                        >
                                            {S.acceptAt} ${proposalRate || '…'}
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
                                            {S.decline}
                                        </button>
                                    </div>
                                </div>
                            )
                        ) : hasDirectRequest && !previewMode ? (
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
                                    {S.accept}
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
                                    {S.decline}
                                </button>
                            </div>
                        ) : interest === 'pending' ? (
                            <span style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.interestSent}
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
                                {S.imInterested}
                            </button>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
