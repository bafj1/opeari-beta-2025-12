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
import BriefConfirmBar from '../../sits/BriefConfirmBar';
import { kidNapGlance } from '../../sits/CareBrief';
import FamilyInfoWalkthrough from './FamilyInfoWalkthrough';
import EndorsementPromptCard from './EndorsementPromptCard';
import ShareCareWith from '../../sits/ShareCareWith';
import { STAR_COLOR, buildIcs, describeSitWhen, downloadIcs } from '../../../lib/sitHelpers';
import { useFeatureFlag } from '../../../lib/featureFlags';
import {
    HOME_BUTTON_PRIMARY, HOME_BUTTON_SECONDARY, HOME_PAGE_BACKGROUND, TALLY_CHIP,
    CardBand, EmptyPear, HaloAvatar, HomeHeroSlim, heroDateLine,
} from '../homeChrome';

// Family home. Build #22: the header, search, bell and messages live
// in the ONE app header (components/common/Header) — this page used
// to render a second, private header with its own notification state
// (non-clickable rows, a bell count that merged two different counts).
//
// Home v2 pilot (2026-11-29, round 9 item 6): the home is STATE-AWARE.
// The old home answered "what happened"; this one answers "what's
// next". One featured card, resolved in priority order:
//   1. care happening now  → a live mini-feed of the latest updates
//   2. care coming up      → the next confirmed booking, with the
//                            care-details readiness state
//   3. most recent care    → the summary card PLUS "Book {sitter}
//                            again" — the repeat-booking move
//   4. none of the above   → the friendly empty state
// The greeting hero is slim now (a line, not a billboard), and the
// button hierarchy is one filled dark-green primary per screen:
// "Add a childcare need" stands alone under the featured card, and
// every in-card action uses the secondary mint style.

type HomeState =
    | { kind: 'live'; sit: any }
    | { kind: 'next'; sit: any }
    | { kind: 'done'; sit: any }
    | { kind: 'empty' };

// Mini-feed kind chips — the same labels and palette the care page
// feed uses (SitPage KIND_LABELS / KIND_CHIP_STYLES), so an update
// reads identically here and there.
const MINI_KIND_LABELS: Record<string, string> = {
    arrival: 'Arrival', photo: 'Photo', meal: 'Meal', nap: 'Nap',
    activity: 'Activity', diaper: 'Diaper', note: 'Note', summary: 'Summary',
};
const MINI_KIND_STYLES: Record<string, React.CSSProperties> = {
    meal: { background: '#1E6B4E', color: '#fff' },
    nap: { background: '#8BD7C7', color: '#17573F' },
    activity: { background: '#F8C3B3', color: '#17573F' },
    diaper: { background: '#F9E3D2', color: '#17573F' },
    photo: { background: '#fff', color: '#1E6B4E', border: '1.5px solid #1E6B4E' },
    note: { background: '#EEF3F0', color: '#546E5C' },
    arrival: { background: '#d8f5e5', color: '#1E6B4E' },
    summary: { background: '#1E6B4E', color: '#fff' },
};

function formatUpdateTime(iso: string): string {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export default function FamilyDashboard() {
    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const { viewer } = useViewer();
    // Discovery pair (2026-12-03): the Explore front door —
    // rendered only while the family_explore flag is on.
    const exploreOn = useFeatureFlag('family_explore');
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

    // ── The featured booking ──────────────────────────────────────
    // Once a sitter accepts, the booking lives in the sits table —
    // the single source of truth the sitter's home and the care page
    // read too. Resolution order: a booking in progress (or a
    // confirmed one whose window covers right now) is LIVE; else the
    // soonest confirmed booking is NEXT; else the most recent
    // completed care is the trophy.
    const [homeState, setHomeState] = useState<HomeState>({ kind: 'empty' });
    // Build #10: when the viewer is this booking's co-parent, whether
    // confirming for the family is theirs to do (their own share at
    // 'full') — below that, the confirm bar explains instead of
    // offering a button the RPC would ignore.
    const [confirmBlocked, setConfirmBlocked] = useState(false);
    const [sitterName, setSitterName] = useState('');
    const [sitterFirst, setSitterFirst] = useState('');
    const [sitterAvatar, setSitterAvatar] = useState<string | null>(null);
    const [liveUpdates, setLiveUpdates] = useState<any[]>([]);
    const [careDetailsReady, setCareDetailsReady] = useState<boolean | null>(null);
    // Walkthrough build: the standing-brief facts the per-session
    // confirm card summarizes (children, allergy lines, nap) — read
    // from the booking family's own kid rows, the same records the
    // sitter's brief reads.
    const [briefFacts, setBriefFacts] = useState<string[]>([]);

    const fetchHome = useCallback(async () => {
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
            .limit(5);
        const rows = (upcoming as any[]) || [];

        const inWindowNow = (s: any) => {
            if (s.sit_date !== todayIso || !s.start_time || !s.end_time) return false;
            const start = new Date(`${s.sit_date}T${s.start_time}`);
            const end = new Date(`${s.sit_date}T${s.end_time}`);
            return !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start && now >= start && now <= end;
        };
        const live = rows.find((s) => s.status === 'in_progress') || rows.find(inWindowNow) || null;
        const next = live ? null : rows[0] || null;

        let state: HomeState;
        let row: any = null;
        if (live) {
            state = { kind: 'live', sit: live };
            row = live;
        } else if (next) {
            state = { kind: 'next', sit: next };
            row = next;
        } else {
            const { data: done } = await supabase
                .from('sits')
                .select('*')
                .or(`family_member_id.eq.${effectiveUserId},co_parent_member_id.eq.${effectiveUserId}`)
                .eq('status', 'completed')
                .order('sit_date', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false })
                .limit(1);
            row = done && done.length > 0 ? done[0] : null;
            state = row ? { kind: 'done', sit: row } : { kind: 'empty' };
        }
        setHomeState(state);
        if (!row) { setConfirmBlocked(false); return; }
        // Build #10: the confirm gate reads the viewer's OWN share —
        // the need's level counts only when it names them (the same
        // person-match the build #10 RPCs apply). No linked need
        // keeps the historical default: not blocked.
        if (row.co_parent_member_id === effectiveUserId && row.care_need_id) {
            const { data: needRow } = await supabase
                .from('care_needs')
                .select('co_parent_member_id, co_parent_access')
                .eq('id', row.care_need_id)
                .maybeSingle();
            setConfirmBlocked(!(needRow?.co_parent_member_id === effectiveUserId
                && needRow?.co_parent_access === 'full'));
        } else {
            setConfirmBlocked(false);
        }

        // Sitter identity for the card. The display name prefers the
        // sitter's goes-by name (Profile pilot) — read best-effort in
        // its own query so a database without the preferred_name
        // column yet just falls back to the first name.
        const { data: sitter } = await supabase
            .from('members_counterpart')
            .select('first_name, last_name, avatar_url')
            .eq('id', row.caregiver_member_id)
            .single();
        let goesBy: string | null = null;
        const { data: pref } = await supabase
            .from('members')
            .select('preferred_name')
            .eq('id', row.caregiver_member_id)
            .maybeSingle();
        if (pref && typeof (pref as any).preferred_name === 'string' && (pref as any).preferred_name.trim()) {
            goesBy = (pref as any).preferred_name.trim();
        }
        if (sitter) {
            const first = (sitter.first_name || '').trim();
            const initial = (sitter.last_name || '').trim().charAt(0);
            const displayFirst = goesBy || first;
            setSitterFirst(displayFirst || 'your sitter');
            setSitterName(displayFirst && initial ? `${displayFirst} ${initial}.` : displayFirst || 'Your sitter');
            setSitterAvatar(sitter.avatar_url || null);
        }

        // Live mini-feed: the newest few updates from the care page's
        // own table, newest first.
        if (state.kind === 'live') {
            const { data: ups } = await supabase
                .from('sit_updates')
                .select('id, kind, body, occurred_at, created_at')
                .eq('sit_id', row.id)
                .order('created_at', { ascending: false })
                .limit(3);
            setLiveUpdates((ups as any[]) || []);
        } else {
            setLiveUpdates([]);
        }

        // Care-details readiness for the next-up card: the details a
        // sitter works from are the family's children rows. Only the
        // family owner is asked — a co-parent viewer isn't the one
        // who maintains them, and their read may be scoped anyway.
        if (state.kind === 'next' && row.family_member_id === effectiveUserId) {
            const { data: kidRows } = await supabase
                .from('kids')
                .select('id')
                .eq('user_id', row.family_member_id);
            setCareDetailsReady(((kidRows as any[]) || []).length > 0);
        } else {
            setCareDetailsReady(null);
        }

        // Walkthrough build: brief facts for the per-session confirm
        // card — the family's kid rows for the featured booking
        // (next or live), summarized as plain lines. Best-effort:
        // no rows simply means no summary lines; the confirm still
        // renders.
        if ((state.kind === 'next' || state.kind === 'live') && row) {
            const { data: factKids } = await supabase
                .from('kids')
                .select('id, first_name, name, allergies, nap_schedule')
                .eq('user_id', row.family_member_id)
                .order('created_at', { ascending: true });
            const facts: string[] = [];
            for (const k of (factKids as any[]) || []) {
                const name = (k.first_name || k.name || 'Child').trim();
                const allergies = (k.allergies || []).filter(Boolean);
                if (allergies.length > 0) facts.push(`${name} — ${allergies.join(', ')} allergy`);
                const nap = kidNapGlance(k, 'en');
                if (nap) facts.push(`${name} — nap ${nap}`);
            }
            setBriefFacts(facts);
        } else {
            setBriefFacts([]);
        }
    }, [effectiveUserId]);

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchHome();
        const onFocus = () => fetchHome();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [effectiveUserId, fetchHome]);

    const getGreeting = () => {
        const h = new Date().getHours();
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        return 'Good evening';
    };

    const sit = homeState.kind === 'empty' ? null : homeState.sit;
    const myStars = sit ? (sit.family_member_id === effectiveUserId || sit.co_parent_member_id === effectiveUserId ? sit.family_stars : null) : null;
    const isTrophy = homeState.kind === 'done';

    const sitterLine = (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 0 8px' }}>
            <HaloAvatar src={sitterAvatar} name={sitterName || 'S'} size={48} />
            <p style={{ fontSize: 16, color: '#2F3E34', lineHeight: 1.4, margin: 0 }}>
                <strong>{sitterName || 'Your sitter'}</strong>
                {sit?.children_names ? <span style={{ color: '#546E5C', fontSize: 14 }}> for {sit.children_names}</span> : ''}
            </p>
        </div>
    );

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

                {/* ── SLIM HERO (greeting line + date) ── */}
                <HomeHeroSlim
                    eyebrow={heroDateLine()}
                    title={<>{getGreeting()}, {viewer?.member?.first_name || 'there'}</>}
                />

                {/* ── THE FEATURED CARD (state-aware) ──
                    Visual facelift (round 10): the card now opens
                    with a KEEPSAKE BAND — flat deep green with the
                    summary band's soft circles, the heading in white
                    Comfortaa and the one status pill beside it — and
                    the body rests on warm white, the keepsake's body
                    ground. In the trophy state the band and body warm
                    to the peach thank-you wash and the Completed pill
                    turns coral, so a finished day of care reads as a
                    moment, not a list row. */}
                <section
                    style={{
                        background: '#fff',
                        borderRadius: 24,
                        border: '1px solid #8BD7C7',
                        boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)',
                        overflow: 'hidden',
                    }}
                >
                    <CardBand
                        tone={isTrophy ? 'peach' : 'green'}
                        title={homeState.kind === 'live' ? 'Happening now' : isTrophy ? 'Most recent care' : 'Upcoming care'}
                    >
                        {isTrophy && (
                            <span
                                style={{
                                    position: 'relative',
                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                    background: '#F8C3B3', color: '#17573F',
                                    fontSize: 11.5, fontWeight: 700, padding: '5px 12px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                <Check style={{ width: 13, height: 13 }} />
                                Completed
                            </span>
                        )}
                        {homeState.kind === 'live' && (
                            <span
                                style={{
                                    position: 'relative',
                                    display: 'inline-flex', alignItems: 'center', gap: 6,
                                    background: '#8BD7C7', color: '#17573F',
                                    fontSize: 11.5, fontWeight: 700, padding: '5px 12px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: '#1E6B4E' }} />
                                Live
                            </span>
                        )}
                    </CardBand>

                    <div style={{ padding: '22px 24px 24px', background: isTrophy ? 'linear-gradient(165deg, #FFF8F1 0%, #FDEFE3 100%)' : '#FFFAF5' }}>
                    {sit ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            {sitterLine}
                            <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 6px' }}>
                                {describeSitWhen(sit)}
                            </p>

                            {homeState.kind === 'live' && (
                                <>
                                    {liveUpdates.length > 0 ? (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '10px 0 16px' }}>
                                            {liveUpdates.map((u) => (
                                                <div key={u.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
                                                    <span
                                                        style={{
                                                            ...(MINI_KIND_STYLES[u.kind] || MINI_KIND_STYLES.note),
                                                            fontSize: 10.5, fontWeight: 700, padding: '3px 9px', borderRadius: 50,
                                                            fontFamily: 'Comfortaa, sans-serif', flexShrink: 0, marginTop: 1,
                                                        }}
                                                    >
                                                        {MINI_KIND_LABELS[u.kind] || 'Note'}
                                                    </span>
                                                    <span style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.45, minWidth: 0 }}>
                                                        {(u.body || '').trim() || 'Photo shared'}
                                                        <span style={{ color: '#546E5C', fontSize: 12 }}> · {formatUpdateTime(u.occurred_at || u.created_at)}</span>
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
                                            Care is underway — updates will appear here as {sitterFirst} posts them.
                                        </p>
                                    )}
                                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <Link to={`/sits/${sit.id}`} style={HOME_BUTTON_SECONDARY}>
                                            Open the care page
                                        </Link>
                                    </div>
                                </>
                            )}

                            {homeState.kind === 'next' && (
                                <>
                                    {careDetailsReady !== null && (
                                        <div style={{ margin: '2px 0 10px' }}>
                                            {careDetailsReady ? (
                                                <span style={{ ...TALLY_CHIP }}>
                                                    <Check style={{ width: 13, height: 13 }} />
                                                    Care details ready
                                                </span>
                                            ) : (
                                                <Link
                                                    to="/settings?tab=home"
                                                    style={{
                                                        display: 'inline-flex', alignItems: 'center', gap: 5,
                                                        background: '#FFF3EC', color: '#17573F', border: '1px solid #F8C3B3',
                                                        fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 50,
                                                        fontFamily: 'Comfortaa, sans-serif', textDecoration: 'none',
                                                    }}
                                                >
                                                    Add the care details
                                                </Link>
                                            )}
                                        </div>
                                    )}
                                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
                                        Confirmed — the care details, the updates and the summary live on the care page.
                                    </p>
                                    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <Link to={`/sits/${sit.id}`} style={HOME_BUTTON_SECONDARY}>
                                            View care details
                                        </Link>
                                        {sit.scheduled_date && sit.start_time && sit.end_time && (
                                            <button
                                                type="button"
                                                onClick={() => downloadIcs('opeari-care.ics', buildIcs({
                                                    title: `Childcare — ${sit.children_names || 'care'}`,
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
                                </>
                            )}

                            {homeState.kind === 'done' && (
                                <>
                                    {myStars ? (
                                        <p style={{ fontSize: 14.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                                            You rated it <span style={{ color: STAR_COLOR, letterSpacing: 2, fontSize: 15 }}>{'★'.repeat(myStars)}{'☆'.repeat(Math.max(0, 5 - myStars))}</span>
                                        </p>
                                    ) : null}
                                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
                                        Completed — the summary is on the care page.
                                    </p>
                                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <Link to={`/sits/${sit.id}#summary`} style={HOME_BUTTON_SECONDARY}>
                                            Read the summary
                                        </Link>
                                        <Link to={`/plan?sitter=${sit.caregiver_member_id}`} style={HOME_BUTTON_SECONDARY}>
                                            Book {sitterFirst} again
                                        </Link>
                                    </div>
                                    <div style={{ marginTop: 14 }}>
                                        <ShareCareWith
                                            compact
                                            sitId={sit.id}
                                            familyMemberId={sit.family_member_id}
                                            caregiverMemberId={sit.caregiver_member_id}
                                            coParentMemberId={sit.co_parent_member_id}
                                            onShared={() => fetchHome()}
                                        />
                                    </div>
                                </>
                            )}

                            {effectiveUserId && (homeState.kind === 'live' || homeState.kind === 'next') && (
                                <SitConfirmBar
                                    sit={sit as ConfirmableSit}
                                    myId={effectiveUserId}
                                    otherFirstName={sitterFirst}
                                    onChanged={() => fetchHome()}
                                    familyConfirmBlocked={confirmBlocked}
                                />
                            )}
                            {effectiveUserId && (homeState.kind === 'live' || homeState.kind === 'next') && (
                                <BriefConfirmBar
                                    sit={sit}
                                    seat="family"
                                    variant="card"
                                    summaryLines={briefFacts}
                                    canConfirm={!confirmBlocked}
                                    onChanged={() => fetchHome()}
                                />
                            )}
                        </div>
                    ) : (
                        <div
                            style={{
                                background: '#FFF3EC', border: '1px solid #F8C3B3', borderRadius: 18,
                                padding: '20px', fontFamily: 'Inter, sans-serif',
                            }}
                        >
                            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', margin: '0 0 16px' }}>
                                <EmptyPear src="/opeari-welcome-green.webp" width={64} />
                                <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                                    When care is confirmed, everything for it lives here — the care details, the updates, the summary.
                                </p>
                            </div>
                            <Link to="/plan" style={HOME_BUTTON_PRIMARY}>
                                Add a childcare need
                            </Link>
                        </div>
                    )}
                    </div>
                </section>

                {/* ── THE ONE PRIMARY (states with a featured booking):
                    a single filled dark-green action for the screen,
                    standing on its own under the featured card — the
                    Build #34 placement, kept. In the empty state the
                    primary lives inside the card above instead, so it
                    never appears twice. ── */}
                {sit && (
                    <Link to="/plan" style={{ ...HOME_BUTTON_PRIMARY, display: 'block', width: '100%' }}>
                        Add a childcare need
                    </Link>
                )}

                {/* ── ENDORSE THE SITTER WHO INVITED YOU (Batch 3):
                    one-time prompt, only for a family who arrived
                    through a sitter's invitation and has not endorsed
                    her yet; renders nothing otherwise. ── */}
                {effectiveUserId && (
                    <EndorsementPromptCard memberId={effectiveUserId} />
                )}

                {/* ── CHILDREN & HOME INFO WALKTHROUGH (walkthrough
                    build): the guided completion card — sections,
                    add-or-skip, resumable; collapses to a quiet line
                    when everything is done or skipped. ── */}
                {effectiveUserId && (
                    <FamilyInfoWalkthrough memberId={effectiveUserId} />
                )}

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

                {/* ── EXPLORE (discovery pair, dark): sitters one
                    ring out from the village, for families whose
                    village doesn't cover a need yet. Only the
                    door lives here, and only while the flag is
                    on; the surface itself is /discover. Family
                    surfaces are English in the i18n MVP, so this
                    copy is inline like the rest of this page. ── */}
                {exploreOn === true && (
                    <Link
                        to="/discover"
                        style={{
                            display: 'block', background: '#fff', borderRadius: 24,
                            border: '1px solid #8BD7C7',
                            boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
                            padding: '18px 24px', textDecoration: 'none',
                        }}
                    >
                        <span style={{ display: 'block', fontWeight: 700, fontSize: 15, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}>
                            Explore sitters near you →
                        </span>
                        <span style={{ display: 'block', fontSize: 13, color: '#546E5C', marginTop: 4, lineHeight: 1.6, fontFamily: 'Inter, sans-serif' }}>
                            Sitters beyond your village who have chosen to be discoverable — people your village knows come first.
                        </span>
                    </Link>
                )}

                {/* ── PAST SITS (history — appears once a sit is completed or cancelled) ── */}
                <SharedWithYou />
                <PastSits role="family" hideWhenEmpty />
            </div>
        </div >
    );
}
