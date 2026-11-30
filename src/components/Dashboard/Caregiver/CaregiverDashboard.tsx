import { useState, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import PastSits from '../../sits/PastSits';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import ConnectionRequests from './ConnectionRequests';
import CommunityRequests from './CommunityRequests';

// Caregiver home. Build #22: the header, search, bell and messages
// live in the ONE app header (components/common/Header) — this page
// used to render a second, private header with its own notification
// state, which is why the two disagreed (a "(0 new)" bell over unread
// request notifications, non-clickable rows, links to /village).
export default function CaregiverDashboard() {
    const { viewer } = useViewer();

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

    const firstName = viewer?.member?.first_name || 'Caregiver';

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>

            {/* ── V1 CONTENT ────────────────────────────────────────────── */}
            <main style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* ── HERO (greeting only) ─────────────────────────────────── */}
                <section style={{
                    background: 'linear-gradient(135deg, #1E6B4E 0%, #3CA370 100%)',
                    borderRadius: 20, padding: '28px 28px', color: '#fff',
                    boxShadow: '0 8px 24px rgba(30, 107, 78, 0.18)',
                }}>
                    {viewer?.member?.first_name && (
                        <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>
                            Welcome back, {firstName}
                        </div>
                    )}
                </section>

                {/* ── UPCOMING JOBS (direct requests + confirmed sits) ── */}
                {effectiveUserId && <IncomingRequestCard userId={effectiveUserId} variant="jobs" />}

                {/* ── REQUESTS FROM YOUR CONNECTIONS (open needs, hidden when empty) ── */}
                {effectiveUserId && <ConnectionRequests userId={effectiveUserId} />}

                {/* ── COMMUNITY REQUESTS NEAR YOU (build #45: needs posted
                    to the community, staged previews only, hidden when empty) ── */}
                {effectiveUserId && <CommunityRequests userId={effectiveUserId} />}

                {/* ── PAST SITS (her record — appears once a sit is completed or cancelled) ── */}
                <PastSits role="caregiver" hideWhenEmpty />
            </main>
        </div >
    );
}
