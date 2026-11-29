import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { EmailOtpType } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

// The sign-in and confirmation emails link here with a token_hash and a
// type ({{ .SiteURL }}/auth/confirm?token_hash=...&type=email|signup).
// That pattern only completes if this page exchanges the token itself —
// the Supabase client cannot pick a token_hash up from the URL on its
// own. (Build #31: before this exchange existed, every email link sat on
// "Verifying your link" until the old 8-second timeout declared it
// expired, however fresh it was.)
const OTP_TYPES: EmailOtpType[] = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'];

export default function AuthCallback() {
    const [searchParams] = useSearchParams();
    const [error, setError] = useState<string | null>(null);
    const exchangeStarted = useRef(false);

    useEffect(() => {
        const next = searchParams.get('next') || '/village';
        const typeParam = searchParams.get('type');
        const tokenHash = searchParams.get('token_hash');
        const destination = typeParam === 'recovery' ? '/update-password' : next;

        let redirected = false;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        let interval: ReturnType<typeof setInterval> | undefined;

        const doRedirect = (url: string) => {
            if (redirected) return;
            redirected = true;
            if (timeout) clearTimeout(timeout);
            if (interval) clearInterval(interval);
            window.location.replace(url);
        };

        // 1. Set up auth listener FIRST (before any async calls)
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_IN' && session) {
                doRedirect(destination);
            } else if (event === 'PASSWORD_RECOVERY') {
                doRedirect('/update-password');
            }
        });

        // 2. Then check for existing session
        supabase.auth.getSession().then(({ data: { session } }) => {
            if (session) {
                doRedirect(destination);
            }
        }).catch(err => console.error('getSession error:', err));

        if (tokenHash) {
            // 3a. token_hash link: exchange the token for a session.
            // verifyOtp gives a definitive answer, so there is no blind
            // timeout on this path — the expired screen below is shown
            // only when the exchange itself fails (a used, invalid or
            // genuinely expired token). The exchange needs no state from
            // the browser that requested the link, so a link opened from
            // an email app works too.
            if (!exchangeStarted.current) {
                exchangeStarted.current = true;
                const otpType: EmailOtpType = OTP_TYPES.includes(typeParam as EmailOtpType)
                    ? (typeParam as EmailOtpType)
                    : 'email';
                supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType })
                    .then(async ({ data, error: verifyError }) => {
                        if (data?.session) {
                            doRedirect(destination);
                            return;
                        }
                        if (verifyError) {
                            // A repeat run of this effect can present an
                            // already-spent token while the first exchange
                            // already signed us in — never call that expired.
                            const { data: { session } } = await supabase.auth.getSession();
                            if (session) {
                                doRedirect(destination);
                                return;
                            }
                            if (!redirected) {
                                setError('This link is no longer valid. It may have already been used, or it may have expired.');
                            }
                        }
                    })
                    .catch(async () => {
                        const { data: { session } } = await supabase.auth.getSession();
                        if (session) {
                            doRedirect(destination);
                        } else if (!redirected) {
                            setError('This link is no longer valid. It may have already been used, or it may have expired.');
                        }
                    });
            }
        } else {
            // 3b. Other callback shapes (hash-fragment tokens the client
            // picks up itself, a bare visit): poll as backup every 500ms,
            // and after 8 seconds with no session, show the error.
            interval = setInterval(async () => {
                try {
                    const { data: { session } } = await supabase.auth.getSession();
                    if (session) doRedirect(destination);
                } catch (e) { /* ignore */ }
            }, 500);

            timeout = setTimeout(() => {
                if (!redirected) {
                    if (interval) clearInterval(interval);
                    subscription.unsubscribe();
                    setError('This link may have expired. Please request a new one.');
                }
            }, 8000);
        }

        return () => {
            if (timeout) clearTimeout(timeout);
            if (interval) clearInterval(interval);
            subscription.unsubscribe();
        };
    }, [searchParams]);

    if (error) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-[#fffaf5] font-[Comfortaa]">
                <div className="text-center p-8 bg-white rounded-3xl shadow-lg border border-[#1e6b4e]/10 max-w-sm mx-4">
                    <h2 className="text-xl font-bold mb-2 text-[#1e6b4e]">Link Expired</h2>
                    <p className="text-[#546E5C] mb-6 text-sm">{error}</p>
                    <a href="/login" className="block px-6 py-2.5 bg-[#1e6b4e] text-white rounded-full font-semibold text-sm hover:bg-[#155a3e] transition-colors w-full text-center">
                        Request a new link
                    </a>
                    <p className="text-[#546E5C] mt-4 text-sm">You can also sign in with your password on the login page.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex items-center justify-center bg-[#fffaf5]">
            <div className="animate-pulse flex flex-col items-center">
                <img src="/icon.svg" className="w-16 h-16 mb-4" alt="Opeari" />
                <p className="text-[#1e6b4e] font-bold text-sm tracking-wide uppercase">Verifying your link</p>
            </div>
        </div>
    );
}
