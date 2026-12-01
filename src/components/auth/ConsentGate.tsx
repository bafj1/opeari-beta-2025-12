import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { TOS_VERSION, PRIVACY_VERSION } from '../../lib/auth/ensureMemberRow';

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
// Failure posture matches the account-deletion gate in AuthContext:
// fail OPEN. A failed read, or no member row yet (a brand-new signup
// whose row ensureMemberRow is still creating — it will be stamped
// current at insert), never locks a member out. The gate blocks only
// on a positively read stale stamp. A NULL stamp counts as stale: the
// row predates consent stamping, so no acceptance of the current
// versions is on record.

type GateState = 'checking' | 'current' | 'stale';

export default function ConsentGate() {
    const { user, signOut } = useAuth();
    const [state, setState] = useState<GateState>('checking');
    const [staleTos, setStaleTos] = useState(false);
    const [stalePrivacy, setStalePrivacy] = useState(false);
    const [accepting, setAccepting] = useState(false);
    const [acceptError, setAcceptError] = useState<string | null>(null);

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
            setAcceptError('We could not save your acceptance. Please try again.');
            return;
        }
        setState('current');
    };

    if (state !== 'stale') return null;

    const changed = staleTos && stalePrivacy
        ? 'our Terms of Use and Privacy Policy'
        : staleTos
            ? 'our Terms of Use'
            : 'our Privacy Policy';

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="consent-gate-title"
            style={{
                position: 'fixed', inset: 0, zIndex: 200,
                background: '#FFFAF5', display: 'flex', alignItems: 'center', justifyContent: 'center',
                padding: 20, fontFamily: 'Comfortaa, sans-serif', overflowY: 'auto',
            }}
        >
            <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 20, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 28, maxWidth: 440, width: '100%' }}>
                <h1 id="consent-gate-title" style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 12px' }}>
                    Our terms have been updated
                </h1>
                <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 8px', fontFamily: 'Inter, sans-serif' }}>
                    We updated {changed} since you joined. Please review the current
                    version{staleTos && stalePrivacy ? 's' : ''} and accept to keep using Opeari:
                </p>
                <p style={{ fontSize: 14, lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
                    {staleTos && (
                        <a href="/terms" target="_blank" rel="noreferrer" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                            Terms of Use
                        </a>
                    )}
                    {staleTos && stalePrivacy && <span style={{ color: '#546E5C' }}> · </span>}
                    {stalePrivacy && (
                        <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: '#1E6B4E', fontWeight: 700 }}>
                            Privacy Policy
                        </a>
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
                        {accepting ? 'Saving...' : 'I accept'}
                    </button>
                    <button
                        type="button"
                        onClick={() => { void signOut(); }}
                        style={{ background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
                    >
                        Sign out
                    </button>
                </div>
            </div>
        </div>
    );
}
