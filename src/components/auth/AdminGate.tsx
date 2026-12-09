import { Navigate, Outlet } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import Loading from '../common/Loading';
import { getAdminIdentity } from '../../lib/adminAuth';

// Role-based admin (2026-12-09): the route half of the admin
// gate. Sits inside RequireAuth (so the visitor is signed in)
// and renders the admin pages only when the signed-in member's
// row carries is_admin = true. Everyone else is sent home —
// the admin surface does not render for them at all.
//
// This is the UX layer, not the security layer: every admin
// Netlify function re-verifies the caller's JWT and is_admin
// flag server-side (netlify/functions/_lib/require-admin.js),
// so a tampered client gains nothing.
export default function AdminGate() {
    const { user, loading } = useAuth();
    const [state, setState] = useState<'checking' | 'admin' | 'deny'>('checking');

    useEffect(() => {
        let cancelled = false;
        if (loading) return;
        if (!user) {
            setState('deny');
            return;
        }
        getAdminIdentity()
            .then((identity) => {
                if (!cancelled) setState(identity ? 'admin' : 'deny');
            })
            .catch(() => {
                if (!cancelled) setState('deny');
            });
        return () => {
            cancelled = true;
        };
    }, [user, loading]);

    if (loading || state === 'checking') {
        return <Loading />;
    }

    if (state === 'deny') {
        return <Navigate to="/" replace />;
    }

    return <Outlet />;
}
