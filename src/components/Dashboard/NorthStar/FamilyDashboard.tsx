import { useState, useEffect, useCallback } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import PastSits from '../../sits/PastSits';
import SharedWithYou from '../../sits/SharedWithYou';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import InterestedInYourNeeds from './InterestedInYourNeeds';
import SitConfirmBar, { type ConfirmableSit } from '../../sits/SitConfirmBar';
import ShareCareWith from '../../sits/ShareCareWith';
import { STAR_COLOR, buildIcs, describeSitWhen, downloadIcs } from '../../../lib/sitHelpers';
import { HOME_CARD, HOME_PAGE_BACKGROUND, HomeHero, SectionHeading, heroDateLine } from '../homeChrome';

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

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchMySit();
        const onFocus = () => fetchMySit();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [effectiveUserId, fetchMySit]);

    // V2 helper: greeting based on time
    const getGreeting = () => {
        const h = new Date().getHours();
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        return 'Good evening';
    };

    const myStars = mySit ? (mySit.family_member_id === effectiveUserId || mySit.co_parent_member_id === effectiveUserId ? mySit.family_stars : null) : null;
    const isTrophy = !!mySit && mySit.status === 'completed';

    return (
        // Facelift pilot (V2 Build B): no min-height of its own — the
        // app layout already stretches to the viewport, and the old
        // 100vh here stacked on top of it, leaving a dead empty band
        // under short home content.
        <div style={{ background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>

            {/* ========== V1 MAIN CONTENT ========== */}
            <div style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 44px', display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* ── HERO (greeting only) ── */}
                <HomeHero
                    eyebrow={heroDateLine()}
                    title={<>{getGreeting()}, {viewer?.member?.first_name || 'there'}</>}
                />

                {/* ── UPCOMING CARE / MOST RECENT CARE ──
                    The featured card of the home: a mint-to-coral
                    gradient border sets it apart from the plainer
                    section cards below. In the trophy state (most
                    recent care, completed) the fill warms to a soft
                    peach wash and a Completed pill joins the heading,
                    so a finished day of care reads as a moment, not
                    as another list row. */}
                <section
                    style={{
                        ...HOME_CARD,
                        border: '1.5px solid transparent',
                        background: isTrophy
                            ? 'linear-gradient(165deg, #ffffff 0%, #FFF8F1 58%, #FDEFE3 100%) padding-box, linear-gradient(100deg, #F8C3B3 0%, #8BD7C7 100%) border-box'
                            : 'linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(100deg, #8BD7C7 0%, #F8C3B3 100%) border-box',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                        <SectionHeading sub>
                            {isTrophy ? 'Most recent care' : 'Upcoming care'}
                        </SectionHeading>
                        {isTrophy && (
                            <span
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                    background: '#F8C3B3', color: '#17573F',
                                    fontSize: 11.5, fontWeight: 700, padding: '4px 12px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif', marginBottom: 4,
                                }}
                            >
                                <Check style={{ width: 13, height: 13 }} />
                                Completed
                            </span>
                        )}
                    </div>
                    {mySit ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 0 8px' }}>
                                {mySitSitterAvatar ? (
                                    <img
                                        src={mySitSitterAvatar}
                                        alt=""
                                        style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover', border: '2px solid #8BD7C7', flexShrink: 0, boxShadow: '0 0 0 4px #EAF3EE, 0 4px 10px rgba(30, 107, 78, 0.14)' }}
                                    />
                                ) : (
                                    <span style={{
                                        width: 48, height: 48, borderRadius: '50%', flexShrink: 0,
                                        background: '#d8f5e5', color: '#1E6B4E',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontWeight: 700, fontSize: 18, fontFamily: 'Comfortaa, sans-serif',
                                        boxShadow: '0 0 0 4px #EAF3EE, 0 4px 10px rgba(30, 107, 78, 0.10)',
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
                                <p style={{ fontSize: 14.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    You rated it <span style={{ color: STAR_COLOR, letterSpacing: 2, fontSize: 15 }}>{'★'.repeat(myStars)}{'☆'.repeat(Math.max(0, 5 - myStars))}</span>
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
                    ) : (
                        <div
                            style={{
                                background: '#FFF7F0', border: '1px solid #F8C3B3', borderRadius: 16,
                                padding: '18px 20px', fontFamily: 'Inter, sans-serif',
                            }}
                        >
                            <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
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
                        </div>
                    )}
                </section>

                {/* ── INTERESTED IN YOUR NEEDS (hands raised on my open
                    needs — the action inbox for expressed interest;
                    renders nothing when nobody is waiting) ── */}
                {effectiveUserId && (
                    <InterestedInYourNeeds
                        userId={effectiveUserId}
                        familyName={{ first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name }}
                    />
                )}

                {/* ── REQUESTS FOR YOU (a family asked you to help — same
                    accept/decline card the caregiver home uses; renders
                    nothing when there is no incoming request) ── */}
                {effectiveUserId && (
                    <IncomingRequestCard userId={effectiveUserId} variant="requests" />
                )}

                {/* ── PAST SITS (history — appears once a sit is completed or cancelled) ── */}
                <SharedWithYou />
                <PastSits role="family" hideWhenEmpty />
            </div>
        </div >
    );
}
