import { useState, useEffect, useCallback } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import PastSits from '../../sits/PastSits';
import SharedWithYou from '../../sits/SharedWithYou';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import InterestedInYourNeeds from './InterestedInYourNeeds';
import SitConfirmBar, { type ConfirmableSit } from '../../sits/SitConfirmBar';
import ShareCareWith from '../../sits/ShareCareWith';
import { STAR_COLOR, buildIcs, childrenDisplay, describeNeedSchedule, describeSitWhen, downloadIcs, kindLabel, needTitle } from '../../../lib/sitHelpers';
import type { CareNeed } from '../../../types/careNeed';

// Family home. Build #22: the header, search, bell and messages live
// in the ONE app header (components/common/Header) — this page used
// to render a second, private header with its own notification state
// (non-clickable rows, a bell count that merged two different counts).
export default function FamilyDashboard() {
    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const { viewer } = useViewer();
    const userId = viewer?.member?.id;
    const effectiveUserId = userId ?? authUserId;

    useEffect(() => {
        let active = true;
        (async () => {
            const { data, error } = await supabase.auth.getUser();
            if (!active) return;
            if (error) {
                console.warn('auth.getUser failed:', error);
                return;
            }
            setAuthUserId(data.user?.id ?? null);
        })();
        return () => { active = false; };
    }, []);

    // ── My booking ────────────────────────────────────────────────────
    // Once a sitter accepts, the booking lives in the sits table — the
    // single source of truth the sitter's home and the care page read
    // too. This card renders that same row: sitter, date, times,
    // children, status.
    //
    // Build #22: (a) ordering is SOONEST upcoming first (date, then
    // start time) — it used to be latest-created, so an older booking
    // could hide a nearer one; (b) when nothing is upcoming, the card
    // falls back to the most recent COMPLETED care — the "Most recent
    // care" trophy whose heading existed but could never render,
    // because the old query filtered completed bookings out.
    const [mySit, setMySit] = useState<any | null>(null);
    const [mySitSitterName, setMySitSitterName] = useState('');
    const [mySitSitterAvatar, setMySitSitterAvatar] = useState<string | null>(null);

    const fetchMySit = useCallback(async () => {
        if (!effectiveUserId) return;
        const now = new Date();
        const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const { data: upcoming } = await supabase
            .from('sits')
            .select('*')
            .or(`family_member_id.eq.${effectiveUserId},co_parent_member_id.eq.${effectiveUserId}`)
            .in('status', ['confirmed', 'in_progress'])
            .gte('sit_date', todayIso)
            .order('sit_date', { ascending: true })
            .order('start_time', { ascending: true })
            .limit(1);
        let row = upcoming && upcoming.length > 0 ? upcoming[0] : null;
        if (!row) {
            const { data: done } = await supabase
                .from('sits')
                .select('*')
                .or(`family_member_id.eq.${effectiveUserId},co_parent_member_id.eq.${effectiveUserId}`)
                .eq('status', 'completed')
                .order('sit_date', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false })
                .limit(1);
            row = done && done.length > 0 ? done[0] : null;
        }
        setMySit(row);
        if (row) {
            const { data: sitter } = await supabase
                .from('members')
                .select('first_name, last_name, avatar_url')
                .eq('id', row.caregiver_member_id)
                .single();
            if (sitter) {
                const first = (sitter.first_name || '').trim();
                const initial = (sitter.last_name || '').trim().charAt(0);
                setMySitSitterName(first && initial ? `${first} ${initial}.` : first || 'Your sitter');
                setMySitSitterAvatar(sitter.avatar_url || null);
            }
        }
    }, [effectiveUserId]);

    // ── My open requests ─────────────────────────────────────────────
    // Build #32: the "Upcoming care" card used to render ONLY the
    // confirmed booking, so a parent whose request was still open saw
    // the empty state ("When care is confirmed…") while the very same
    // request sat in her Calendar — one request, two surfaces
    // disagreeing. The card now also lists her own open, upcoming
    // requests (status 'open', active, not past), each labelled
    // "Awaiting sitter" and tapping through to the request on
    // /care-needs, where she can edit it. The empty state shows only
    // when there is neither a booking nor an open request.
    const [myOpenNeeds, setMyOpenNeeds] = useState<CareNeed[]>([]);

    const fetchMyOpenNeeds = useCallback(async () => {
        if (!effectiveUserId) return;
        const now = new Date();
        const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const { data } = await supabase
            .from('care_needs')
            .select('*')
            .eq('member_id', effectiveUserId)
            .eq('status', 'open')
            .eq('is_active', true)
            .order('start_date', { ascending: true, nullsFirst: false })
            .order('start_time', { ascending: true });
        const upcoming = ((data as CareNeed[]) || []).filter(need => {
            // A dated need is past once its last day has passed; a
            // recurring need runs until its end date (or indefinitely).
            const recurring = need.duration_type === 'regular' || need.duration_type === 'ongoing';
            const lastDay = String((recurring ? need.end_date : (need.end_date || need.start_date)) || '').slice(0, 10);
            return !lastDay || lastDay >= todayIso;
        });
        setMyOpenNeeds(upcoming);
    }, [effectiveUserId]);

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchMySit();
        fetchMyOpenNeeds();
        const onFocus = () => { fetchMySit(); fetchMyOpenNeeds(); };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [effectiveUserId, fetchMySit, fetchMyOpenNeeds]);

    // V2 helper: greeting based on time
    const getGreeting = () => {
        const h = new Date().getHours();
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        return 'Good evening';
    };

    const myStars = mySit ? (mySit.family_member_id === effectiveUserId || mySit.co_parent_member_id === effectiveUserId ? mySit.family_stars : null) : null;

    return (
        <div className="min-h-screen" style={{ background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>

            {/* ========== V1 MAIN CONTENT ========== */}
            <div style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px' }}>

                {/* ── HERO (greeting only) ── */}
                <section
                    style={{
                        background: 'linear-gradient(135deg, #1E6B4E 0%, #3CA370 100%)',
                        borderRadius: 20,
                        padding: '28px 28px',
                        color: '#fff',
                        marginBottom: 24,
                        boxShadow: '0 8px 24px rgba(30, 107, 78, 0.18)',
                    }}
                >
                    <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>
                        {getGreeting()}, {viewer?.member?.first_name || 'there'}
                    </div>
                </section>

                {/* ── UPCOMING CARE / MOST RECENT CARE ── */}
                <section
                    style={{
                        background: '#fff',
                        borderRadius: 20,
                        border: '1px solid #8BD7C7',
                        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                        padding: 24,
                    }}
                >
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 10px' }}>
                        {mySit && mySit.status === 'completed' ? 'Most recent care' : 'Upcoming care'}
                    </h2>
                    {myOpenNeeds.length > 0 && (
                        <div style={{ fontFamily: 'Inter, sans-serif', marginBottom: mySit ? 18 : 6 }}>
                            {myOpenNeeds.map(need => (
                                <Link
                                    key={need.id}
                                    to={`/care-needs#need-${need.id}`}
                                    style={{
                                        display: 'flex', alignItems: 'center', gap: 12,
                                        background: '#FFFAF5', border: '1px solid #8BD7C7', borderRadius: 14,
                                        padding: '12px 14px', marginBottom: 10, textDecoration: 'none',
                                    }}
                                >
                                    <span style={{ flex: 1, minWidth: 0 }}>
                                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                            <span style={{ fontSize: 15, fontWeight: 700, color: '#2F3E34' }}>
                                                {needTitle(need) || kindLabel(need)}
                                            </span>
                                            <span style={{
                                                background: '#FDEEE6', color: '#9A4A2F',
                                                fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4,
                                                textTransform: 'uppercase', padding: '3px 8px', borderRadius: 999,
                                            }}>
                                                Awaiting sitter
                                            </span>
                                        </span>
                                        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: '#1E6B4E', marginTop: 3 }}>
                                            {describeNeedSchedule(need)}
                                        </span>
                                        {childrenDisplay(need) ? (
                                            <span style={{ display: 'block', fontSize: 13, color: '#546E5C', marginTop: 2 }}>
                                                For {childrenDisplay(need)}
                                            </span>
                                        ) : null}
                                    </span>
                                    <span aria-hidden="true" style={{ color: '#1E6B4E', fontSize: 20, fontWeight: 700, lineHeight: 1 }}>›</span>
                                </Link>
                            ))}
                        </div>
                    )}
                    {mySit ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 0 8px' }}>
                                {mySitSitterAvatar ? (
                                    <img
                                        src={mySitSitterAvatar}
                                        alt=""
                                        style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '2px solid #8BD7C7', flexShrink: 0 }}
                                    />
                                ) : (
                                    <span style={{
                                        width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
                                        background: '#d8f5e5', color: '#1E6B4E',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontWeight: 700, fontSize: 17, fontFamily: 'Comfortaa, sans-serif',
                                    }}>
                                        {(mySitSitterName || 'S').charAt(0)}
                                    </span>
                                )}
                                <p style={{ fontSize: 16, color: '#2F3E34', lineHeight: 1.4, margin: 0 }}>
                                    <strong>{mySitSitterName || 'Your sitter'}</strong>
                                    {mySit.children_names ? <span style={{ color: '#546E5C', fontSize: 14 }}> for {mySit.children_names}</span> : ''}
                                </p>
                            </div>
                            <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 6px' }}>
                                {describeSitWhen(mySit)}
                            </p>
                            {mySit.status === 'completed' && myStars ? (
                                <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    You rated it <span style={{ color: STAR_COLOR, letterSpacing: 1 }}>{'★'.repeat(myStars)}{'☆'.repeat(Math.max(0, 5 - myStars))}</span>
                                </p>
                            ) : null}
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
                                {mySit.status === 'completed'
                                    ? 'Completed — the summary is on the care page.'
                                    : mySit.status === 'in_progress'
                                        ? 'Happening now — updates are on the care page.'
                                        : 'Confirmed — the care details, the updates and the summary live on the care page.'}
                            </p>
                            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                                <Link
                                    to={`/sits/${mySit.id}`}
                                    style={{
                                        display: 'inline-block',
                                        background: '#1E6B4E', color: '#fff',
                                        fontSize: 13, fontWeight: 700,
                                        padding: '12px 24px', borderRadius: 50,
                                        boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                        textDecoration: 'none',
                                        fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {mySit.status === 'completed' ? 'Read the summary' : 'View care details'}
                                </Link>
                                <Link
                                    to="/plan"
                                    style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    Add a childcare need
                                </Link>
                                {(mySit.status === 'confirmed' || mySit.status === 'in_progress') && mySit.scheduled_date && mySit.start_time && mySit.end_time && (
                                    <button
                                        type="button"
                                        onClick={() => downloadIcs('opeari-care.ics', buildIcs({
                                            title: `Childcare — ${mySit.children_names || 'care'}`,
                                            date: mySit.scheduled_date,
                                            startTime: mySit.start_time,
                                            endTime: mySit.end_time,
                                        }))}
                                        style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer', textDecoration: 'underline' }}
                                    >
                                        Add to calendar
                                    </button>
                                )}
                            </div>
                            {mySit.status === 'completed' && (
                                <div style={{ marginTop: 14 }}>
                                    <ShareCareWith
                                        compact
                                        sitId={mySit.id}
                                        familyMemberId={mySit.family_member_id}
                                        caregiverMemberId={mySit.caregiver_member_id}
                                        coParentMemberId={mySit.co_parent_member_id}
                                        onShared={() => fetchMySit()}
                                    />
                                </div>
                            )}
                            {effectiveUserId && (mySit.status === 'confirmed' || mySit.status === 'in_progress') && (
                                <SitConfirmBar
                                    sit={mySit as ConfirmableSit}
                                    myId={effectiveUserId}
                                    otherFirstName={(mySitSitterName || 'your sitter').split(/\s+/)[0]}
                                    onChanged={() => fetchMySit()}
                                />
                            )}
                        </div>
                    ) : myOpenNeeds.length > 0 ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <Link
                                to="/plan"
                                style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                            >
                                Add a childcare need
                            </Link>
                        </div>
                    ) : (
                        <>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px', fontFamily: 'Inter, sans-serif' }}>
                                When care is confirmed, everything for it lives here — the care details, the updates, the summary.
                            </p>
                            <Link
                                to="/plan"
                                style={{
                                    display: 'inline-block',
                                    background: '#1E6B4E', color: '#fff',
                                    fontSize: 13, fontWeight: 700,
                                    padding: '12px 24px', borderRadius: 50,
                                    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                    textDecoration: 'none',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Add a childcare need
                            </Link>
                        </>
                    )}
                </section>

                {/* ── INTERESTED IN YOUR NEEDS (hands raised on my open
                    needs — the action inbox for expressed interest;
                    renders nothing when nobody is waiting) ── */}
                {effectiveUserId && (
                    <div style={{ marginTop: 24 }}>
                        <InterestedInYourNeeds
                            userId={effectiveUserId}
                            familyName={{ first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name }}
                        />
                    </div>
                )}

                {/* ── REQUESTS FOR YOU (a family asked you to help — same
                    accept/decline card the caregiver home uses; renders
                    nothing when there is no incoming request) ── */}
                {effectiveUserId && (
                    <div style={{ marginTop: 24 }}>
                        <IncomingRequestCard userId={effectiveUserId} variant="requests" />
                    </div>
                )}

                {/* ── PAST SITS (history — appears once a sit is completed or cancelled) ── */}
                <div style={{ marginTop: 24 }}>
                    <SharedWithYou />
                    <PastSits role="family" hideWhenEmpty />
                </div>
            </div>
        </div >
    );
}
