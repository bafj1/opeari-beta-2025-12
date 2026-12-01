import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useParams } from 'react-router-dom';
import SummaryKeepsake, {
    formatSummaryTime, summaryTitle,
    type CareSummaryData,
} from '../components/sits/SummaryKeepsake';

// ── The shared care summary (build #39) ──────────────────────────────
// The public page behind a parent's share link: /shared-summary/:token.
// No login — the token is the key, and the payload comes from the
// shared-summary function, which returns only the curated fields
// (child first names, sitter first name + last initial, the day's
// highlights and photos). Nothing about the home, health details or
// care notes ever reaches this page. The page is noindex: a link a
// parent sends to friends, not a page for search engines.

const KIND_LABELS: Record<string, string> = {
    arrival: 'Arrival',
    meal: 'Meal',
    nap: 'Nap',
    activity: 'Activity',
    diaper: 'Diaper',
    note: 'Note',
};

interface SharedPayload {
    childNames: string;
    sitterFirstName: string;
    sitterLabel: string;
    dateLabel: string;
    timeLabel: string;
    startTime: string | null;
    mood: string | null;
    summaryText: string | null;
    mealsText: string | null;
    napText: string | null;
    closingNote: string | null;
    highlights: { at: string; kind: string; body: string }[];
    photos: { url: string; caption: string | null }[];
}

const pillButton = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
    fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
} as const;

export default function SharedSummary() {
    const { token } = useParams<{ token: string }>();
    const [data, setData] = useState<CareSummaryData | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');

    useEffect(() => {
        let active = true;
        (async () => {
            if (!token) { setState('missing'); return; }
            try {
                const res = await fetch(`/.netlify/functions/shared-summary?token=${encodeURIComponent(token)}`);
                if (!res.ok) throw new Error('unavailable');
                const payload = (await res.json()) as SharedPayload;
                if (!active) return;
                setData({
                    title: summaryTitle(payload.childNames, payload.startTime, payload.sitterFirstName),
                    childNames: payload.childNames,
                    sitterLabel: payload.sitterLabel,
                    sitterFirstName: payload.sitterFirstName,
                    dateLabel: payload.dateLabel,
                    timeLabel: payload.timeLabel,
                    mood: payload.mood,
                    summaryText: payload.summaryText,
                    mealsText: payload.mealsText,
                    napText: payload.napText,
                    closingNote: payload.closingNote,
                    highlights: (payload.highlights || []).map(h => ({
                        time: formatSummaryTime(h.at),
                        kind: h.kind,
                        label: KIND_LABELS[h.kind] || 'Note',
                        body: h.body,
                    })),
                    photos: payload.photos || [],
                });
                setState('ready');
            } catch {
                if (active) setState('missing');
            }
        })();
        return () => { active = false; };
    }, [token]);

    return (
        <div style={{ minHeight: '100vh', background: '#FFFAF5', padding: '28px 10px 44px', boxSizing: 'border-box' }}>
            <Helmet>
                <title>A Care Summary | Opeari</title>
                <meta name="robots" content="noindex, nofollow" />
                <meta name="description" content="A care summary shared by a family through Opeari." />
            </Helmet>

            {state === 'loading' && (
                <p style={{ textAlign: 'center', color: '#546E5C', fontFamily: 'Inter, sans-serif', fontSize: 14, marginTop: 60 }}>
                    Loading the summary&hellip;
                </p>
            )}

            {state === 'missing' && (
                <div style={{ maxWidth: 440, margin: '60px auto 0', textAlign: 'center', fontFamily: 'Inter, sans-serif' }}>
                    <img src="/logo.svg" alt="Opeari" style={{ width: 52, height: 52, marginBottom: 14 }} />
                    <h1 style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 21, color: '#1E6B4E', margin: '0 0 8px' }}>
                        This shared summary is no longer available
                    </h1>
                    <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 18px' }}>
                        The family may have turned off sharing for it. Summaries on Opeari are private by default — a family chooses what to share, and can stop sharing at any time.
                    </p>
                    <Link to="/" style={{ color: '#1E6B4E', fontWeight: 700, fontSize: 14 }}>
                        Learn about Opeari
                    </Link>
                </div>
            )}

            {state === 'ready' && data && (
                <>
                    {/* shareLayout (build #46): on phones the card
                        gets the phone-first type/padding scale —
                        this page is read on phones, so the card is
                        sized for the phone, not the desktop. */}
                    <SummaryKeepsake data={data} shareLayout />
                    <div className="summary-no-print" style={{ maxWidth: 560, margin: '18px auto 0', display: 'flex', justifyContent: 'center' }}>
                        <button type="button" onClick={() => window.print()} style={pillButton}>
                            Save as PDF
                        </button>
                    </div>
                    <footer className="summary-no-print" style={{ maxWidth: 560, margin: '26px auto 0', textAlign: 'center', fontFamily: 'Inter, sans-serif' }}>
                        <p style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, margin: '0 0 6px' }}>
                            <img src="/logo.svg" alt="" style={{ width: 22, height: 22 }} />
                            <span style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14, color: '#1E6B4E' }}>
                                Made with Opeari
                            </span>
                        </p>
                        <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px' }}>
                            Every family needs a village. Opeari builds yours.
                        </p>
                        <Link to="/waitlist" style={{ color: '#1E6B4E', fontWeight: 700, fontSize: 14 }}>
                            Join the waitlist
                        </Link>
                    </footer>
                </>
            )}
        </div>
    );
}
