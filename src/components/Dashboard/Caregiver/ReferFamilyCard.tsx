import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { strings } from '../../../lib/i18n';
import { useAuth } from '../../../context/AuthContext';
import type { Lang } from '../../../lib/sitHelpers';

// ── Refer a family you've cared for (Two-way referrals,
//    2026-12-09) ────────────────────────────────────────────────
// The supply-side LINK door, beside Batch 3's email invitation:
// a caregiver WITH standing mints their personal family-referral
// link (create_family_referral_link — the gates live in the
// RPC: caregiver + standing_tier 'member', 90-day expiry, a cap
// on live links, their attribution choice stamped on the link).
// The link lands the family on /join-family, and their waitlist
// signup carries their vouch — the family's path-(1) standing
// evidence. A caregiver without standing sees the explanation
// instead of the form: a vouch counts because the voucher has
// standing of their own, so this door opens at standing. The email
// invitation above is unchanged and works for everyone.

const primaryButton: React.CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 12.5, fontWeight: 700, padding: '10px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};
const ghostButton: React.CSSProperties = {
    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
    fontSize: 12.5, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};

type Attribution = 'first_name_initial' | 'anonymous' | 'private';
type Outcome = 'idle' | 'cap' | 'failed';

export default function ReferFamilyCard({ lang = 'en' }: { lang?: Lang }) {
    const S = strings(lang).referFamily;
    const { user } = useAuth();
    // null until the viewer's own standing is known — the card
    // renders nothing rather than flashing the wrong face.
    const [hasStanding, setHasStanding] = useState<boolean | null>(null);
    const [attribution, setAttribution] = useState<Attribution>('first_name_initial');
    const [busy, setBusy] = useState(false);
    const [link, setLink] = useState('');
    const [copied, setCopied] = useState(false);
    const [outcome, setOutcome] = useState<Outcome>('idle');

    useEffect(() => {
        if (!user) { setHasStanding(false); return; }
        let active = true;
        (async () => {
            const { data } = await supabase
                .from('members')
                .select('standing_tier')
                .eq('id', user.id)
                .maybeSingle();
            if (active) setHasStanding((data as { standing_tier?: string } | null)?.standing_tier === 'member');
        })();
        return () => { active = false; };
    }, [user]);

    const create = async () => {
        if (busy) return;
        setBusy(true);
        setOutcome('idle');
        try {
            const { data, error } = await supabase.rpc('create_family_referral_link', {
                p_attribution_choice: attribution,
            });
            if (error) throw error;
            const result = (data || {}) as { ok?: boolean; reason?: string; token?: string };
            if (result.ok && result.token) {
                setLink(`${window.location.origin}/join-family?t=${result.token}`);
                setCopied(false);
            } else if (result.reason === 'cap') {
                setOutcome('cap');
            } else if (result.reason === 'no_standing') {
                // Their standing changed under the card — show the
                // face that explains it.
                setHasStanding(false);
            } else {
                setOutcome('failed');
            }
        } catch {
            setOutcome('failed');
        }
        setBusy(false);
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            const input = document.createElement('input');
            input.value = link;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    };

    if (hasStanding === null) return null;

    return (
        <section
            aria-label={S.cardTitle}
            style={{
                background: '#fff', borderRadius: 20, border: '1px solid #8BD7C7',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 20,
                fontFamily: 'Inter, sans-serif',
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                {S.cardTitle}
            </h2>

            {!hasStanding ? (
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                    {S.lockedBody}
                </p>
            ) : (
                <>
                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                        {S.intro}
                    </p>

                    {!link ? (
                        <div>
                            <p style={{ fontSize: 12, fontWeight: 700, color: '#1E6B4E', margin: '0 0 8px' }}>
                                {S.attributionLabel}
                            </p>
                            <div role="radiogroup" aria-label={S.attributionLabel} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                                {([
                                    ['first_name_initial', S.attributionFirstName],
                                    ['anonymous', S.attributionAnonymous],
                                    ['private', S.attributionPrivate],
                                ] as [Attribution, string][]).map(([value, label]) => (
                                    <label key={value} htmlFor={`rf-attr-${value}`} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', fontSize: 13, color: '#2F3E34', lineHeight: 1.5 }}>
                                        <input
                                            id={`rf-attr-${value}`}
                                            type="radio"
                                            name="rf-attribution"
                                            checked={attribution === value}
                                            onChange={() => setAttribution(value)}
                                            style={{ marginTop: 2, width: 16, height: 16, accentColor: '#1E6B4E', flexShrink: 0 }}
                                        />
                                        <span>{label}</span>
                                    </label>
                                ))}
                            </div>
                            {attribution === 'private' && (
                                <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: '0 0 14px' }}>
                                    {S.attributionPrivateNote}
                                </p>
                            )}
                            <button
                                type="button"
                                onClick={create}
                                disabled={busy}
                                style={{ ...primaryButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}
                            >
                                {busy ? S.creating : S.createButton}
                            </button>
                        </div>
                    ) : (
                        <div>
                            <p style={{ fontSize: 12, fontWeight: 700, color: '#1E6B4E', margin: '0 0 6px' }}>
                                {S.linkLabel}
                            </p>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#e8f5f0', border: '1px solid rgba(139,215,199,0.4)', borderRadius: 12, padding: '10px 12px', marginBottom: 10 }}>
                                <span style={{ fontSize: 12.5, color: '#1E6B4E', wordBreak: 'break-all', flex: 1 }}>{link}</span>
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    style={{ ...primaryButton, padding: '7px 14px', display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
                                >
                                    {copied ? <><Check size={14} /> {S.copied}</> : <><Copy size={14} /> {S.copy}</>}
                                </button>
                            </div>
                            <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: '0 0 12px' }}>
                                {S.linkNote}
                            </p>
                            <button
                                type="button"
                                onClick={() => { setLink(''); setOutcome('idle'); }}
                                style={ghostButton}
                            >
                                {S.againButton}
                            </button>
                        </div>
                    )}

                    {outcome === 'cap' && (
                        <p style={{ fontSize: 12.5, color: '#1E6B4E', lineHeight: 1.55, margin: '12px 0 0' }}>
                            {S.capNote}
                        </p>
                    )}
                    {outcome === 'failed' && (
                        <p role="alert" style={{ fontSize: 12.5, color: '#B3261E', lineHeight: 1.55, margin: '12px 0 0' }}>
                            {S.failed}
                        </p>
                    )}
                </>
            )}
        </section>
    );
}
