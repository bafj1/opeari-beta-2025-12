import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../../../lib/supabase';
import { useFeatureFlag } from '../../../lib/featureFlags';
import { useViewer } from '../../../hooks/useViewer';
import PastSits from '../../sits/PastSits';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import ConnectionRequests from './ConnectionRequests';
import CommunityRequests from './CommunityRequests';
import InviteFamilyCard from './InviteFamilyCard';
import ReferFamilyCard from './ReferFamilyCard';
import { HOME_PAGE_BACKGROUND, HomeHeroSlim, heroDateLine } from '../homeChrome';
import { SearchOptInCard } from '../../profile/SearchOptIn';
import CaregiverInfoWalkthrough from './CaregiverInfoWalkthrough';
import { strings, useLang } from '../../../lib/i18n';

// Caregiver home. Build #22: the header, search, bell and messages
// live in the ONE app header (components/common/Header) — this page
// used to render a second, private header with its own notification
// state, which is why the two disagreed (a "(0 new)" bell over unread
// request notifications, non-clickable rows, links to /village).
export default function CaregiverDashboard() {
    const { viewer } = useViewer();
    // Build #9: the caregiver home renders in her preferred language.
    const lang = useLang();
    const S = strings(lang).caregiverHome;

    // Auth Fallback
    const [authUserId, setAuthUserId] = useState<string | null>(null);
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

    const firstName = viewer?.member?.first_name || (lang === 'es' ? 'Cuidadora' : 'Caregiver');
    // Discovery pair (2026-12-03): the Opportunities tab's
    // front door — rendered only while its flag is on.
    const opportunitiesOn = useFeatureFlag('sitter_opportunities');

    return (
        <div style={{ background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>

            {/* ── V1 CONTENT ────────────────────────────────────────────── */}
            <main style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* ── SLIM HERO (greeting line + date) — Home v2 pilot:
                    same treatment as the family home, a fraction of
                    the old band's height. Always renders: the greeting
                    falls back to the same default name the rest of the
                    page uses instead of an empty green band while the
                    member row loads. ─────────────────────────────────── */}
                <HomeHeroSlim
                    eyebrow={heroDateLine(new Date(), lang)}
                    title={<>{S.greeting}, {firstName}</>}
                />

                {/* ── APPEAR IN SEARCH (Round 6, fix 8) ─────────────
                    The one-time opt-in card, right after approval:
                    discovery defaults off, and this is where she
                    makes it a choice. It renders only while the
                    question is open (unanswered, flag off) and
                    never comes back once answered or dismissed. */}
                <SearchOptInCard memberId={effectiveUserId} lang={lang} />

                {/* ── COMPLETE YOUR CAREGIVER PROFILE (preference
                    intake, 2026-12-08): the guided walk through
                    the preference record — where she'll work,
                    kinds of care, ages, rates, ideal family —
                    section by section, add-or-skip, resumable.
                    The caregiver mirror of the family's walk
                    card; it renders only once the real state is
                    known and collapses to one quiet line when
                    every section is settled. */}
                {effectiveUserId && <CaregiverInfoWalkthrough memberId={effectiveUserId} />}

                {/* ── UPCOMING JOBS (direct requests + confirmed sits) ── */}
                {/* Navigation pilot: the tab bar's Jobs tab lands on
                    /village#jobs — this anchor is its target. */}
                <div id="jobs" style={{ scrollMarginTop: 96, display: 'flex', flexDirection: 'column', gap: 24 }}>
                    {effectiveUserId && <IncomingRequestCard userId={effectiveUserId} variant="jobs" lang={lang} />}
                </div>

                {/* ── REQUESTS FROM YOUR CONNECTIONS (open needs, hidden when empty) ── */}
                {effectiveUserId && <ConnectionRequests userId={effectiveUserId} />}

                {/* ── COMMUNITY REQUESTS NEAR YOU (build #45: needs posted
                    to the community, staged previews only, hidden when empty) ── */}
                {effectiveUserId && <CommunityRequests userId={effectiveUserId} />}

                {/* ── OPPORTUNITIES TAB LINK (discovery pair, dark):
                    the full fit-ranked list lives on its own tab;
                    this is only the door, and only while the flag
                    is on. ── */}
                {opportunitiesOn === true && (
                    <Link
                        to="/opportunities"
                        style={{
                            display: 'block', background: '#fff', borderRadius: 24,
                            border: '1px solid #8BD7C7',
                            boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
                            padding: '18px 24px', textDecoration: 'none',
                            fontWeight: 700, fontSize: 15, color: '#1E6B4E',
                        }}
                    >
                        {S.seeAllOpportunities} →
                    </Link>
                )}

                {/* ── INVITE A FAMILY (Batch 3: the sitter-invites-
                    family door — her invitation joins the review
                    queue with her name attached; on approval the
                    family is asked to endorse her) ── */}
                <InviteFamilyCard lang={lang} />

                {/* ── REFER A FAMILY (Two-way referrals, 2026-12-09:
                    the LINK door beside the email invitation — a
                    caregiver with standing mints her personal
                    family-referral link, and the family's signup
                    carries her vouch as their standing evidence.
                    Without standing she sees why, not a dead form) ── */}
                <ReferFamilyCard lang={lang} />

                {/* ── PAST SITS (her record — appears once a sit is completed or cancelled) ── */}
                <PastSits role="caregiver" hideWhenEmpty />
            </main>
        </div >
    );
}
