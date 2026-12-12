import { Navigate, Outlet } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import Loading from '../common/Loading';
import { getAdminIdentity } from '../../lib/adminAuth';

// Role-based admin (2026-12-11): route gate inside RequireAuth.
// Renders admin pages only when the signed-in member's row carries
// members.is_admin = true; everyone else goes home without the
// admin surface ever rendering. UX layer only — every admin
// function re-verifies server-side, so a tampered client gains
// nothing.
export default function AdminGate() {
    const { user, loading } = useAuth();
    const [state, setState] = useState<'checking' | 'admin' | 'deny'>('checking');

    useEffect(() => {
        let cancelled = false;
        if (loading) return;
        if (!user) { setState('deny'); return; }
        setState('checking');
        getAdminIdentity()
            .then((identity) => { if (!cancelled) setState(identity ? 'admin' : 'deny'); })
            .catch(() => { if (!cancelled) setState('deny'); });
        return () => { cancelled = true; };
    }, [user, loading]);

    if (loading || state === 'checking') return <Loading />;
    if (state === 'deny') return <Navigate to="/" replace />;
    return <Outlet />;
}
