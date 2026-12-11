import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { TOS_VERSION, PRIVACY_VERSION } from '../../lib/auth/ensureMemberRow';
import { useLang, strings } from '../../lib/i18n';
import { useModalShell } from '../../hooks/useModalShell';

// Re-consent gate (Batch 3, "work through all 40").
//
// Signup stamps each member row with the Terms / Privacy versions in
// force (ensureMemberRow). Until now nothing ever compared the stamp
// again, so a legal-page change silently left every existing member on
// the old version forever. This gate closes that loop: on sign-in it
// reads the member's stamped versions and, if either is behind the
// current constants, replaces the app with one simple screen — what
// changed (links to the pages), one Accept button — and re-stamps on
// accept.
//
// Batch 4 fix (Breada, 2026-12-02): the gate's document links used
// target="_blank" — the new tab loaded the same gated app, so a
// member was asked to accept terms she could not open anywhere.
// The legal routes are now gate-exempt: the links navigate in-tab,
// the gate steps aside on /terms and /privacy and shows a slim
// banner with the way back, and the blocking card returns on any
// other route. Onboarding's terms agreement uses the same in-tab
// pattern (SS-04). The gate card also carries a support email link
// (SS-02 — the overlay otherwise covers /contact, /faq and the
// footer too), and all gate copy runs through i18n (SS-03; the
// legal documents themselves remain English-only pending the
// native-speaker review — see the batch report).
//
// 2026-12-10: /guia, the Spanish reading summary linked from the
// Terms, was not exempt, so a Spanish-first member met the blocking
// card again and could read the summary of what they were accepting
// only after accepting. /guia is now exempt on the same terms. It
// stays a summary: its banner does not call it the current version
// (the page itself says the English Terms are the document that
// applies), and no legal text is translated here. The Spanish gate
// card also links to it directly, reusing the Terms page's exact
// wording, so reading it does not require hunting through the
// English document first. "Back to accept" now returns to the last
// non-exempt route instead of browser history, which landed on the
// previous document (or off-site) after a Terms -> /guia detour.
//
// Failure posture matches the account-deletion gate in AuthContext:
// fail OPEN. A failed read, or no member row yet (a brand-new signup
// whose row ensureMemberRow is still creating — it will be stamped
// current at insert), never locks a member out. The gate blocks only
// on a positively read stale stamp. A NULL stamp counts as stale: the
// row predates consent stamping, so no acceptance of the current
// versions is on record.

type GateState = 'checking' | 'current' | 'stale';

// Exact routes only — never a prefix. A prefix test would also step
// aside for any future route nested under these names, and the gate
// must keep covering every app surface. Trailing slashes are the
// one normalisation: the router serves the same page at /guia/.
const GATE_EXEMPT_ROUTES = new Set(['/terms', '/privacy', '/guia']);

function gateExemptRoute(pathname: string): string | null {
    const route = pathname.replace(/\/+$/, '') || '/';
    return GATE_EXEMPT_ROUTES.has(route) ? route : null;
}

export default function ConsentGate() {
    const { user, signOut } = useAuth();
    const { pathname, search, hash } = useLocation();
    const navigate = useNavigate();
    const lang = useLang();
    const S = strings(lang);
    const [state, setState] = useState<GateState>('checking');
    const [staleTos, setStaleTos] = useState(false);
    const [stalePrivacy, setStalePrivacy] = useState(false);
    const [accepting, setAccepting] = useState(false);
    const [acceptError, setAcceptError] = useState<string | null>(null);
    // A11Y-F1: the gate is a true modal — focus moves into it and
    // Tab is trapped while it is on screen. No Escape handler: a
    // consent gate must not be Escapable; the only ways out are
    // its explicit Accept / Sign out buttons. The trap is active
    // only while the blocking card is rendered (it steps aside on
    // the gate-exempt legal routes).
    const gateRef = useRef<HTMLDivElement>(null);
    const exemptRoute = gateExemptRoute(pathname);
    const gateVisible = state === 'stale' && exemptRoute === null;
    useModalShell(gateRef, { active: gateVisible, initialFocus: 'container' });
    // Where the blocking card was (or will be) shown, so the reading
    // banner can return straight to the decision. Null on a direct
    // load of a document; the banner falls back to '/', where the
    // stale gate renders. Only this app's own location is recorded,
    // so the return can never leave the site.
    const returnToRef = useRef<string | null>(null);
    useEffect(() => {
        if (exemptRoute === null) returnToRef.current = pathname + search + hash;
    }, [exemptRoute, pathname, search, hash]);

    useEffect(() => {
        if (!user) {
            setState('current');
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('tos_version, privacy_version')
                    .eq('id', user.id)
                    .maybeSingle();
                if (cancelled) return;
                if (error || !data) {
                    setState('current');
                    return;
                }
                const tosBehind = data.tos_version !== TOS_VERSION;
                const privacyBehind = data.privacy_version !== PRIVACY_VERSION;
                setStaleTos(tosBehind);
                setStalePrivacy(privacyBehind);
                setState(tosBehind || privacyBehind ? 'stale' : 'current');
            } catch {
                if (!cancelled) setState('current');
            }
        })();
        return () => { cancelled = true; };
    }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleAccept = async () => {
        if (!user) return;
        setAccepting(true);
        setAcceptError(null);
        const now = new Date().toISOString();
        const { error } = await supabase
            .from('members')
            .update({
                tos_version: TOS_VERSION,
                tos_accepted_at: now,
                privacy_version: PRIVACY_VERSION,
                privacy_accepted_at: now,
            })
            .eq('id', user.id);
        setAccepting(false);
        if (error) {
            setAcceptError(S.consentGate.acceptError);
            return;
        }
        setState('current');
    };

    if (state !== 'stale') return null;

    // Gate-exempt reading routes: while the member is reading the
    // Terms, the Privacy Policy, or the Spanish summary, the
    // blocking card steps aside and a slim banner keeps the way
    // back to the decision.
    if (exemptRoute !== null) {
        const backButton = (
            <button
                type="button"
                onClick={() => navigate(returnToRef.current ?? '/')}
                style={{
                    background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700,
                    padding: '8px 18px', borderRadius: 50, border: 'none', cursor: 'pointer',
                    fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                }}
            >
                {S.consentGate.back}
            </button>
        );
        return (
            <div
                style={{
                    position: 'fixed', top: 0, left: 0, right: 0, zIndex: 200,
                    background: '#FFFAF5', borderBottom: '2px solid #8BD7C7',
                    padding: '10px 16px', display: 'flex', alignItems: 'center',
                    justifyContent: 'center', gap: 14, flexWrap: 'wrap',
                    fontFamily: 'Inter, sans-serif',
                }}
            >
                {exemptRoute === '/guia' ? (
                    <>
                        {/* No "current version" line here: /guia is a
                            reading summary, not the governing
                            document, and the page says so itself.
                            Support and sign-out ride in the banner
                            so a member who does not want to accept
                            is never stranded on the summary. */}
                        {backButton}
                        <button
                            type="button"
                            onClick={() => { void signOut(); }}
                            style={{
                                background: '#fff', color: '#1E6B4E', fontSize: 13, fontWeight: 700,
                                padding: '8px 18px', borderRadius: 50, border: '2px solid #8BD7C7', cursor: 'pointer',
                                fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                            }}
                        >
                            {S.consentGate.signOut}
                        </button>
                        <span style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.5 }}>
                            {S.consentGate.help}{' '}
                            <a href="mailto:support@opeari.com" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                                support@opeari.com
                            </a>
                        </span>
                    </>
                ) : (
                    <>
                        <span style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.5 }}>
                            {S.consentGate.reviewing}
                        </span>
                        {backButton}
                    </>
                )}
            </div>
        );
    }

    const intro = staleTos && stalePrivacy
        ? S.consentGate.introBoth
        : staleTos
            ? S.consentGate.introTos
            : S.consentGate.introPrivacy;

    return (
        <div
            ref={gateRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="consent-gate-title"
            tabIndex={-1}
            style={{
                position: 'fixed', inset: 0, zIndex: 200,
                background: '#FFFAF5', display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: 20, fontFamily: 'Comfortaa, sans-serif', overflowY: 'auto',
            }}
        >
            <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 20, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 28, maxWidth: 440, width: '100%' }}>
                <h1 id="consent-gate-title" style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 12px' }}>
                    {S.consentGate.title}
                </h1>
                <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
                    {intro}
                </p>
                <p style={{ fontSize: 14, lineHeight: 1.6, margin: lang === 'es' ? '0 0 8px' : '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
                    {staleTos && (
                        <Link to="/terms" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                            {S.consentGate.termsLink}
                        </Link>
                    )}
                    {staleTos && stalePrivacy && <span style={{ color: '#546E5C' }}> · </span>}
                    {stalePrivacy && (
                        <Link to="/privacy" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                            {S.consentGate.privacyLink}
                        </Link>
                    )}
                </p>
                {lang === 'es' && (
                    <p style={{ fontSize: 14, lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
                        {/* The Terms page's exact wording for this
                            link — no new Spanish, legal or otherwise,
                            is written here. */}
                        <Link to="/guia" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                            Lee el resumen en español: cómo funciona Opeari y qué aceptas
                        </Link>
                    </p>
                )}
                {acceptError && (
                    <p role="alert" style={{ fontSize: 13.5, color: '#B3261E', lineHeight: 1.55, margin: '0 0 14px', fontFamily: 'Inter, sans-serif' }}>
                        {acceptError}
                    </p>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <button
                        type="button"
                        onClick={handleAccept}
                        disabled={accepting}
                        style={{ background: '#1E6B4E', color: '#fff', border: 'none', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: accepting ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
                    >
                        {accepting ? S.consentGate.saving : S.consentGate.accept}
                    </button>
                    <button
                        type="button"
                        onClick={() => { void signOut(); }}
                        style={{ background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
                    >
                        {S.consentGate.signOut}
                    </button>
                </div>
                {/* SS-02: the overlay covers every route, so the gate
                    itself must carry a reachable support path. */}
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.55, margin: '16px 0 0', textAlign: 'center', fontFamily: 'Inter, sans-serif' }}>
                    {S.consentGate.help}{' '}
                    <a href="mailto:support@opeari.com" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                        support@opeari.com
                    </a>
                </p>
            </div>
        </div>
    );
}
