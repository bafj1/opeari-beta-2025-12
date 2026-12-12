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
// Failure posture matches the account-deletion gate in AuthContext:
// fail OPEN. A failed read, or no member row yet (a brand-new signup
// whose row ensureMemberRow is still creating — it will be stamped
// current at insert), never locks a member out. The gate blocks only
// on a positively read stale stamp. A NULL stamp counts as stale: the
// row predates consent stamping, so no acceptance of the current
// versions is on record.

export type ConsentGateStatus = 'checking' | 'current' | 'stale';

type GateState = ConsentGateStatus;

export default function ConsentGate({
    onStatusChange,
}: {
    // Beta feedback (2026-12-10): App lifts this status so the beta
    // agreement can wait its turn — it renders only once this gate
    // reports current, never stacked under or over this gate,
    // and never on a guess while the check is still running.
    // (Reports, not proves: below, a read error or no member row
    // deliberately fails open to 'current'.)
    onStatusChange?: (status: ConsentGateStatus) => void;
} = {}) {
    const { user, signOut } = useAuth();
    const { pathname } = useLocation();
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
    const gateVisible = state === 'stale' && pathname !== '/terms' && pathname !== '/privacy';
    useModalShell(gateRef, { active: gateVisible, initialFocus: 'container' });

    useEffect(() => {
        onStatusChange?.(state);
    }, [state, onStatusChange]);

    useEffect(() => {
        if (!user) {
            setState('current');
            return;
        }
        // A new member's check starts from 'checking', never from
        // whatever the previous session left behind — anything
        // waiting on consent must wait for this member's own answer.
        setState('checking');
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

    // Gate-exempt legal routes: while the member is reading the
    // Terms or the Privacy Policy, the blocking card steps aside
    // and a slim banner keeps the way back to the decision.
    if (pathname === '/terms' || pathname === '/privacy') {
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
                <span style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.5 }}>
                    {S.consentGate.reviewing}
                </span>
                <button
                    type="button"
                    onClick={() => { if (window.history.length > 1) navigate(-1); else navigate('/'); }}
                    style={{
                        background: '#1E6B4E', color: '#fff', fontSize: 13, fontWeight: 700,
                        padding: '8px 18px', borderRadius: 50, border: 'none', cursor: 'pointer',
                        fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                    }}
                >
                    {S.consentGate.back}
                </button>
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
                <p style={{ fontSize: 14, lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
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
