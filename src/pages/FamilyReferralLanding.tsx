import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../lib/supabase';
import { strings, useLang } from '../lib/i18n';
import { EmptyPear } from '../components/Dashboard/homeChrome';

// ── Referred-family landing (Two-way referrals, 2026-12-09) ──
// Where a caregiver's family-referral link lands. The token is
// the only credential; it resolves through
// resolve_family_referral_link, which returns exactly what the
// caregiver's attribution choice permits — a name in first +
// initial form, initials, or no name at all — and nothing else
// about them: no photo, no bio, no contact, no profile link. Their
// profile privacy is honored by construction, because the page
// never receives profile data. The CTA carries the token to
// the waitlist, where the signup stamps their vouch onto the
// family's row (their path-(1) standing evidence). A dead,
// expired, or revoked link gets the warm expired state, never
// an error wall — the family can still join the waitlist.

interface Resolution {
    valid: boolean;
    attribution_choice?: string | null;
    display?: string | null;
}

export default function FamilyReferralLanding() {
    const lang = useLang();
    const S = strings(lang).familyLanding;
    const [token] = useState(() => new URLSearchParams(window.location.search).get('t'));
    const [state, setState] = useState<'loading' | 'valid' | 'expired' | 'none'>(
        token ? 'loading' : 'none'
    );
    const [resolution, setResolution] = useState<Resolution | null>(null);

    useEffect(() => {
        if (!token) return;
        let active = true;
        (async () => {
            try {
                const { data, error } = await supabase.rpc('resolve_family_referral_link', { p_token: token });
                if (!active) return;
                const r = (data || {}) as Resolution;
                if (!error && r.valid) {
                    setResolution(r);
                    setState('valid');
                } else {
                    setState('expired');
                }
            } catch {
                if (active) setState('expired');
            }
        })();
        return () => { active = false; };
    }, [token]);

    const referredLine = (() => {
        if (!resolution) return null;
        if (resolution.display) return S.referredByNamed.replace('{name}', resolution.display);
        if (resolution.attribution_choice === 'anonymous') return S.referredByAnonymous;
        return S.referredByPrivate;
    })();

    return (
        <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-4 py-10">
            <Helmet>
                <title>You've Been Referred | Opeari</title>
            </Helmet>
            <div className="bg-white rounded-3xl shadow-card p-8 max-w-md w-full text-center animate-fade-in">
                <div className="mb-5 flex justify-center">
                    <EmptyPear src="/opeari-happy.webp" width={88} />
                </div>

                {state === 'loading' && (
                    <p className="text-[#2F3E34] leading-relaxed">{S.loading}</p>
                )}

                {state === 'valid' && (
                    <>
                        <h1 className="text-3xl font-bold text-opeari-heading mb-4">{S.title}</h1>
                        {referredLine && (
                            <p className="font-semibold text-[#1E6B4E] leading-relaxed mb-4">{referredLine}</p>
                        )}
                        <p className="text-[#2F3E34] leading-relaxed">{S.body}</p>
                        <p className="text-[#2F3E34] leading-relaxed mt-3">{S.standingLine}</p>
                        <a
                            href={`/waitlist?ft=${encodeURIComponent(token || '')}`}
                            className="inline-block bg-[#1E6B4E] text-white font-bold rounded-full px-8 py-3 mt-6 hover:bg-[#16573E] transition-colors"
                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            {S.cta}
                        </a>
                        <p className="text-sm text-[#546E5C] leading-relaxed mt-4">{S.reviewNote}</p>
                    </>
                )}

                {state === 'expired' && (
                    <>
                        <h1 className="text-3xl font-bold text-opeari-heading mb-4">{S.expiredTitle}</h1>
                        <p className="text-[#2F3E34] leading-relaxed">{S.expiredBody}</p>
                        <a
                            href="/waitlist"
                            className="inline-block bg-[#1E6B4E] text-white font-bold rounded-full px-8 py-3 mt-6 hover:bg-[#16573E] transition-colors"
                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            {S.cta}
                        </a>
                    </>
                )}

                {state === 'none' && (
                    <>
                        <h1 className="text-3xl font-bold text-opeari-heading mb-4">{S.noTokenTitle}</h1>
                        <p className="text-[#2F3E34] leading-relaxed">{S.noTokenBody}</p>
                        <a
                            href="/waitlist"
                            className="inline-block bg-[#1E6B4E] text-white font-bold rounded-full px-8 py-3 mt-6 hover:bg-[#16573E] transition-colors"
                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            {S.cta}
                        </a>
                    </>
                )}
            </div>
        </div>
    );
}
