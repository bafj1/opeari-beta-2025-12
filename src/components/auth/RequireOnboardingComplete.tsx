import { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { useAuth } from '../../context/AuthContext';
import Loading from '../common/Loading';

export default function RequireOnboardingComplete() {
    const { viewer, loading, error, refresh } = useViewer();
    const { signOut } = useAuth();

    // Complete OR explicitly skipped (2026-12-10): "set up later"
    // stamps members.onboarding_skipped_at — a separate stamp, so
    // discovery/matching filters on onboarding_complete stay honest
    // and bare profiles never become matchable by skipping. The DB
    // stamp is checked with a guarded query (not MEMBER_SELECT) so
    // an un-migrated database cannot break the viewer.
    const meta = viewer?.user?.user_metadata || {};
    const isComplete = meta.onboarding_complete === true || meta.onboarding_complete === 'true'
        || viewer?.member?.onboarding_complete === true;
    const [skipped, setSkipped] = useState<boolean | null>(meta.onboarding_skipped_at ? true : null);
    useEffect(() => {
        if (isComplete || skipped !== null || !viewer?.user?.id) return;
        let cancelled = false;
        supabase.from('members').select('onboarding_skipped_at').eq('id', viewer.user.id).maybeSingle()
            .then(({ data, error }) => { if (!cancelled) setSkipped(!error && !!(data as any)?.onboarding_skipped_at); });
        return () => { cancelled = true; };
    }, [isComplete, skipped, viewer?.user?.id]);

    if (loading || (viewer && !isComplete && skipped === null)) {
        return <Loading />;
    }

    if (error || !viewer) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-[#fffaf5] p-4">
                <div className="bg-white p-8 rounded-2xl shadow-sm border border-[#e8e4de] max-w-md w-full text-center">
                    <h2 className="text-xl font-bold text-[#1E6B4E] mb-2">Unable to Load Profile</h2>
                    <p className="text-[#5a6e5a] mb-6 text-sm">
                        {error?.message || "We couldn't retrieve your account information."}
                    </p>
                    <div className="flex flex-col gap-3">
                        <button
                            onClick={() => refresh()}
                            className="w-full px-6 py-3 bg-[#1E6B4E] text-white rounded-xl font-semibold hover:bg-[#165a40] transition-colors"
                        >
                            Retry
                        </button>
                        <button
                            onClick={() => signOut()}
                            className="w-full px-6 py-3 border border-[#e8e4de] text-[#5a6e5a] rounded-xl font-semibold hover:bg-gray-50 transition-colors"
                        >
                            Sign Out
                        </button>
                    </div>
                </div>
            </div>
        );
    }


    if (!isComplete && !skipped) {
        return <Navigate to="/onboarding?step=0" replace />;
    }

    return <Outlet />;
}
