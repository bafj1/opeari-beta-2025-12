import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useParams } from 'react-router-dom';
import SummaryKeepsake, {
    formatSummaryTime, summaryTitle,
    type CareSummaryData,
} from '../components/sits/SummaryKeepsake';

// ── The shared care summary (build #39; recipient pass build #8) ──
// The public page behind a parent's share link: /shared-summary/:token.
// No login — the token is the key, and the payload comes from the
// shared-summary function, which returns only the curated fields
// (child first names, sitter first name + last initial, the day's
// highlights and photos). Nothing about the home, health details or
// care notes ever reaches this page. The page is noindex: a link a
// parent sends to friends, not a page for search engines.
//
// Build #8 — the recipient pass. The page used to be a dead end for
// the friend holding the link: no sender, no way to answer, one
// waitlist link in the footer (round 3, Lens 2: "zero reactions is
// the designed outcome"). Now, around the unchanged keepsake:
//   · a sender frame — who shared this, what Opeari is, and that
//     the link is private and closes on its own after 90 days;
//   · a guest reaction — the app's own heart, plus one short note,
//     no account: the shared-summary-react function validates the
//     token and records it for the sender and the sitter to see;
//   · a forward affordance that passes THIS link along (same
//     token, same expiry — forwarding never mints a new door into
//     a child's photos) with the privacy ask said out loud;
//   · two doors instead of one: the waitlist for parents, the
//     caregiver page for sitters — the artifact reaches both.
// "Save as PDF" stays, demoted to a quiet text button: it was
// never the guest's action to lead with.

const KIND_LABELS: Record<string, string> = {
    arrival: 'Arrival',
    meal: 'Meal',
    nap: 'Nap',
    activity: 'Activity',
    diaper: 'Diaper',
    note: 'Note',
    feed: 'Feed',
    sleep: 'Sleep stretch',
    settled: 'Settled in',
    resting: 'Resting',
};

// Overnight / doula sessions (2026-12-05): the shared summary
// carries the same night-at-a-glance lead as the in-app card when
// the session's kind is overnight care — decided from the payload's
// server-side service type, never from anything in the link.
const OVERNIGHT_SERVICE_TYPES = new Set(['birth_doula', 'postpartum_doula', 'night_nurse']);

function buildSharedNightLead(payload: SharedPayload) {
    if (!payload.serviceType || !OVERNIGHT_SERVICE_TYPES.has(payload.serviceType)) return null;
    const timed = (h: { at: string; body: string }) =>
        `${formatSummaryTime(h.at)}${h.body ? ` — ${h.body.replace(/\.+$/, '')}` : ''}`;
    const groups: { heading: string; lines: string[] }[] = [];
    const sleeps = (payload.highlights || []).filter(h => h.kind === 'sleep');
    if (sleeps.length > 0) groups.push({ heading: 'Sleep stretches', lines: sleeps.map(timed) });
    const feeds = (payload.highlights || []).filter(h => h.kind === 'feed');
    if (feeds.length > 0) groups.push({ heading: 'Feeds', lines: feeds.map(timed) });
    if (groups.length === 0) return null;
    return { title: 'The night at a glance', groups };
}

interface SharedPayload {
    childNames: string;
    senderFirstName: string;
    senderLabel: string;
    sitterFirstName: string;
    sitterLabel: string;
    dateLabel: string;
    timeLabel: string;
    startTime: string | null;
    mood: string | null;
    serviceType: string | null;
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

const outlineButton = {
    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
    fontSize: 14, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
    fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
    display: 'inline-block', textDecoration: 'none', textAlign: 'center',
} as const;

const cardStyle = {
    maxWidth: 560, margin: '18px auto 0', background: '#fff',
    border: '1px solid #8BD7C7', borderRadius: 20,
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
    fontFamily: 'Inter, sans-serif', boxSizing: 'border-box',
} as const;

function HeartIcon({ filled, size = 20 }: { filled: boolean; size?: number }) {
    return (
        <svg
            width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
            fill={filled ? '#F8C3B3' : 'none'}
            stroke="#1E6B4E" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
            style={{ flexShrink: 0 }}
        >
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
        </svg>
    );
}

function DoorsLinks() {
    return (
        <p style={{ fontSize: 13.5, lineHeight: 1.9, margin: '14px 0 0' }}>
            <Link to="/waitlist" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                Join the waitlist
            </Link>
            <span style={{ color: '#546E5C' }}> &middot; </span>
            <Link to="/waitlist?role=caregiver" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                Opeari for caregivers
            </Link>
        </p>
    );
}

export default function SharedSummary() {
    const { token } = useParams<{ token: string }>();
    const [data, setData] = useState<CareSummaryData | null>(null);
    const [sender, setSender] = useState<{ firstName: string; label: string } | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'expired'>('loading');

    // Guest reaction state — what THIS link has already sent. The
    // react function is the authority (one love + one note per
    // token); local state only mirrors it for rendering.
    const [loved, setLoved] = useState(false);
    const [noted, setNoted] = useState(false);
    const [reactBusy, setReactBusy] = useState(false);
    const [reactError, setReactError] = useState<string | null>(null);
    const [noteDraft, setNoteDraft] = useState('');
    const [forwardNote, setForwardNote] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        (async () => {
            if (!token) { setState('missing'); return; }
            try {
                const res = await fetch(`/.netlify/functions/shared-summary?token=${encodeURIComponent(token)}`);
                if (res.status === 410) { if (active) setState('expired'); return; }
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
                    nightLead: buildSharedNightLead(payload),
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
                setSender({
                    firstName: payload.senderFirstName || 'A parent',
                    label: payload.senderLabel || 'A parent',
                });
                setState('ready');
            } catch {
                if (active) setState('missing');
            }
        })();
        return () => { active = false; };
    }, [token]);

    // What has this link already sent? Asked once the summary
    // itself is on screen; a failure just leaves both actions
    // available, and the function's "already" answer reconciles.
    useEffect(() => {
        if (state !== 'ready' || !token) return;
        let active = true;
        (async () => {
            try {
                const res = await fetch(`/.netlify/functions/shared-summary-react?token=${encodeURIComponent(token)}`);
                if (!res.ok) return;
                const body = await res.json();
                if (!active) return;
                setLoved(!!body.loved);
                setNoted(!!body.noted);
            } catch { /* best effort — see above */ }
        })();
        return () => { active = false; };
    }, [state, token]);

    const react = async (kind: 'love' | 'note') => {
        if (!token || reactBusy) return;
        const noteText = noteDraft.trim();
        if (kind === 'note' && !noteText) return;
        setReactBusy(true);
        setReactError(null);
        try {
            const res = await fetch('/.netlify/functions/shared-summary-react', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(kind === 'note' ? { token, kind, note: noteText } : { token, kind }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || 'failed');
            setLoved(!!body.loved);
            setNoted(!!body.noted);
            if (kind === 'note') setNoteDraft('');
        } catch {
            setReactError('That could not be sent just now. Please try again.');
        }
        setReactBusy(false);
    };

    // Forward = pass THIS link along. The same token, the same
    // 90-day clock — never a fresh link minted for a stranger.
    const forward = async () => {
        if (!token) return;
        const url = `${window.location.origin}/shared-summary/${token}`;
        const shareText = sender
            ? `${sender.firstName} shared this care summary with me — passing it along. It is a private link, so please keep it between people who know the family.`
            : 'Passing along a care summary that was shared with me. It is a private link, so please keep it between people who know the family.';
        if (typeof navigator.share === 'function') {
            try {
                await navigator.share({ title: 'A care summary from Opeari', text: shareText, url });
                return;
            } catch { /* dismissed or unsupported — fall through to copy */ }
        }
        try {
            await navigator.clipboard.writeText(url);
            setForwardNote('Link copied — send it to someone who knows the family.');
        } catch {
            setForwardNote('Copy the link from your address bar to pass it along.');
        }
    };

    const senderFirst = sender?.firstName || 'A parent';
    const sitterFirst = data?.sitterFirstName || 'the sitter';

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
                    <DoorsLinks />
                </div>
            )}

            {state === 'expired' && (
                <div style={{ maxWidth: 440, margin: '60px auto 0', textAlign: 'center', fontFamily: 'Inter, sans-serif' }}>
                    <img src="/logo.svg" alt="Opeari" style={{ width: 52, height: 52, marginBottom: 14 }} />
                    <h1 style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 21, color: '#1E6B4E', margin: '0 0 8px' }}>
                        This share link has closed
                    </h1>
                    <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 18px' }}>
                        Opeari share links last 90 days, and this one has reached the end of its run — links to a child&rsquo;s day should not live forever. The summary itself is still safe with the family; if you would like to see it, ask them to share it again.
                    </p>
                    <Link to="/" style={{ color: '#1E6B4E', fontWeight: 700, fontSize: 14 }}>
                        Learn about Opeari
                    </Link>
                    <DoorsLinks />
                </div>
            )}

            {state === 'ready' && data && sender && (
                <>
                    {/* ── The sender frame (build #8) ─────────────
                        Before the keepsake: who sent this, what
                        Opeari is, and the privacy terms of the
                        link itself — the three things a cold
                        recipient could not tell before. */}
                    <div className="summary-no-print" style={{ ...cardStyle, margin: '0 auto 18px', padding: '20px 24px' }}>
                        <p style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 10px' }}>
                            <img src="/logo.svg" alt="" style={{ width: 30, height: 30 }} />
                            <span style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 17, color: '#1E6B4E' }}>
                                Shared by {sender.label}
                            </span>
                        </p>
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.65, margin: '0 0 8px' }}>
                            A peary sweet care summary by Opeari — this is the summary an Opeari sitter sends the family at the end of a day of care: the meals, the naps, the photos, all of it, in one place.
                        </p>
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                            This link is private — {sender.firstName} shared it with you personally, and links like this one close on their own after 90 days.
                        </p>
                    </div>

                    {/* shareLayout (build #46): on phones the card
                        gets the phone-first type/padding scale —
                        this page is read on phones, so the card is
                        sized for the phone, not the desktop. */}
                    <SummaryKeepsake data={data} shareLayout />

                    {/* ── The guest reaction (build #8) ───────────
                        One tap, no account. The token is the
                        credential; the react function enforces one
                        love and one note per link, and the sender
                        and the sitter both see what lands. */}
                    <section className="summary-no-print" style={cardStyle} aria-label="Answer this summary">
                        <h2 style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px' }}>
                            Send a little love back
                        </h2>
                        <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                            No account and no sign-up — {senderFirst} and {sitterFirst} will both see your answer on their own copy of this summary.
                        </p>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={() => react('love')}
                                disabled={reactBusy || loved}
                                aria-pressed={loved}
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 9,
                                    background: loved ? '#FFF3EC' : '#fff',
                                    border: `2px solid ${loved ? '#F8C3B3' : '#8BD7C7'}`,
                                    color: '#1E6B4E', fontSize: 13.5, fontWeight: 700,
                                    padding: '10px 20px', borderRadius: 50,
                                    cursor: loved ? 'default' : reactBusy ? 'wait' : 'pointer',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                <HeartIcon filled={loved} size={19} />
                                {loved ? 'Love sent' : 'Send some love'}
                            </button>
                            {loved && (
                                <span style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5 }}>
                                    Sent — {sitterFirst} will see it too.
                                </span>
                            )}
                        </div>

                        {!noted ? (
                            <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <label htmlFor="guest-summary-note" style={{ fontSize: 13, fontWeight: 600, color: '#2F3E34' }}>
                                    Or leave a short note
                                </label>
                                <textarea
                                    id="guest-summary-note"
                                    value={noteDraft}
                                    onChange={e => setNoteDraft(e.target.value)}
                                    rows={3}
                                    maxLength={300}
                                    placeholder="This made my day…"
                                    style={{
                                        width: '100%', boxSizing: 'border-box',
                                        border: '2px solid #8BD7C7', borderRadius: 12,
                                        padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                        fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                        outlineColor: '#1E6B4E', background: '#fff',
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => react('note')}
                                    disabled={reactBusy || !noteDraft.trim()}
                                    style={{
                                        ...pillButton, alignSelf: 'flex-start',
                                        opacity: reactBusy || !noteDraft.trim() ? 0.55 : 1,
                                        cursor: reactBusy ? 'wait' : 'pointer',
                                    }}
                                >
                                    Send note
                                </button>
                            </div>
                        ) : (
                            <p style={{ fontSize: 12.5, color: '#546E5C', margin: '14px 0 0', lineHeight: 1.6 }}>
                                Your note was sent — {senderFirst} and {sitterFirst} can read it on their copy of this summary.
                            </p>
                        )}
                        {reactError && (
                            <p style={{ fontSize: 12.5, color: '#B3261E', lineHeight: 1.6, margin: '10px 0 0' }}>{reactError}</p>
                        )}
                    </section>

                    {/* ── Forward + the two doors (build #8) ──────
                        Forwarding passes this same private link
                        along — same token, same 90-day clock — and
                        says the privacy ask out loud. Below it, a
                        door for each audience the artifact
                        reaches: parents, and sitters. */}
                    <section className="summary-no-print" style={cardStyle} aria-label="Pass it along">
                        <h2 style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px' }}>
                            Pass it along
                        </h2>
                        <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                            Know a parent who would love a summary like this at the end of the day? You can forward this link — it stays the same private link {senderFirst} sent you, and it closes on its own after 90 days. Please only send it to people who know the family.
                        </p>
                        <button type="button" onClick={forward} style={pillButton}>
                            Share this summary
                        </button>
                        {forwardNote && (
                            <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.6, margin: '10px 0 0' }}>{forwardNote}</p>
                        )}

                        <div style={{ borderTop: '1px solid #e8f5f0', marginTop: 22, paddingTop: 18, display: 'flex', flexDirection: 'column', gap: 18 }}>
                            <div>
                                <p style={{ fontSize: 14, fontWeight: 700, color: '#2F3E34', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                                    For parents
                                </p>
                                <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    Want your sitter to send you a summary like this one? Opeari is how families and their sitters share the day.
                                </p>
                                <Link to="/waitlist" style={{ ...pillButton, display: 'inline-block', textDecoration: 'none' }}>
                                    Join the waitlist
                                </Link>
                            </div>
                            <div>
                                <p style={{ fontSize: 14, fontWeight: 700, color: '#2F3E34', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                                    For sitters and nannies
                                </p>
                                <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    Cared for by {data.sitterLabel} — caregivers on Opeari send summaries like this one, and families answer them. If that is your work, there is a door for you too.
                                </p>
                                <Link to="/waitlist?role=caregiver" style={outlineButton}>
                                    Opeari for caregivers
                                </Link>
                            </div>
                        </div>
                    </section>

                    <div className="summary-no-print" style={{ maxWidth: 560, margin: '16px auto 0', textAlign: 'center' }}>
                        <button
                            type="button"
                            onClick={() => window.print()}
                            style={{ background: 'none', border: 'none', color: '#546E5C', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'Inter, sans-serif', textDecoration: 'underline' }}
                        >
                            Save as PDF
                        </button>
                    </div>

                    <footer className="summary-no-print" style={{ maxWidth: 560, margin: '22px auto 0', textAlign: 'center', fontFamily: 'Inter, sans-serif' }}>
                        <p style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, margin: '0 0 6px' }}>
                            <img src="/logo.svg" alt="" style={{ width: 22, height: 22 }} />
                            <span style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14, color: '#1E6B4E' }}>
                                Made with Opeari
                            </span>
                        </p>
                        <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                            Every family needs a village. Opeari builds yours.
                        </p>
                    </footer>
                </>
            )}
        </div>
    );
}
