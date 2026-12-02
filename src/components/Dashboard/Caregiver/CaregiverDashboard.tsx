import { useState, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import PastSits from '../../sits/PastSits';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import ConnectionRequests from './ConnectionRequests';
import CommunityRequests from './CommunityRequests';
import InviteFamilyCard from './InviteFamilyCard';
import { HOME_PAGE_BACKGROUND, HomeHeroSlim, heroDateLine } from '../homeChrome';
import { SearchOptInCard } from '../../profile/SearchOptIn';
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

                {/* ── INVITE A FAMILY (Batch 3: the sitter-invites-
                    family door — her invitation joins the review
                    queue with her name attached; on approval the
                    family is asked to endorse her) ── */}
                <InviteFamilyCard lang={lang} />

                {/* ── PAST SITS (her record — appears once a sit is completed or cancelled) ── */}
                <PastSits role="caregiver" hideWhenEmpty />
            </main>
        </div >
    );
}
