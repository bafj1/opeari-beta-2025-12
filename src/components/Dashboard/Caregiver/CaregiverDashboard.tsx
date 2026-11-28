
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import SearchModal from '../NorthStar/SearchModal';

export default function CaregiverDashboard() {
    const { viewer } = useViewer();

    // UI State
    const [showSearch, setShowSearch] = useState(false);
    const [showNotifications, setShowNotifications] = useState(false);
    const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
    const [unreadMsgCount, setUnreadMsgCount] = useState(0);
    const [notifications, setNotifications] = useState<any[]>([]);

    // Auth Fallback
    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const userId = viewer?.member?.id;
    const effectiveUserId = userId ?? authUserId;

    // Suppress TS6133 — header badge state, populated by side-effects / subscriptions
    void showNotifications; void setShowNotifications;
    void unreadNotificationsCount; void unreadMsgCount; void notifications;

    // 1. Fetch Auth User directly
    useEffect(() => {
        let active = true;
        (async () => {
            const { data, error } = await supabase.auth.getUser();
            if (!active) return;
            if (error) {
                console.warn('auth.getUser failed:', error);
                return;
            }
            setAuthUserId(data.user?.id ?? null);
        })();
        return () => { active = false; };
    }, []);

    // 2. Notifications & Messages Logic
    const fetchNotifications = useCallback(async () => {
        if (!effectiveUserId) return;

        // Unread Count
        const { count, error: countError } = await supabase
            .from('notifications')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', effectiveUserId)
            .eq('read', false);

        if (!countError) {
            setUnreadNotificationsCount(count || 0);
        }

        // Unread Messages Count
        const { data: conversations } = await supabase
            .from('conversations')
            .select('id')
            .or(`participant_1.eq.${effectiveUserId},participant_2.eq.${effectiveUserId}`);

        if (!conversations || conversations.length === 0) {
            setUnreadMsgCount(0);
            // continue to fetch notifications...
        } else {
            const convIds = conversations.map(c => c.id);
            // Count distinct conversations with unread messages (not total messages)
            const { data: unreadMessages } = await supabase
                .from('messages')
                .select('conversation_id')
                .in('conversation_id', convIds)
                .neq('sender_id', effectiveUserId)
                .is('read_at', null);

            if (unreadMessages) {
                const uniqueConvIds = new Set(unreadMessages.map(m => m.conversation_id));
                setUnreadMsgCount(uniqueConvIds.size);
            } else {
                setUnreadMsgCount(0);
            }
        }

        // Recent Notifications
        const { data: notifs } = await supabase
            .from('notifications')
            .select(`
                *,
                from_user:members!notifications_from_user_id_fkey(first_name, last_name, avatar_url)
            `)
            .eq('user_id', effectiveUserId)
            .order('created_at', { ascending: false })
            .limit(5);

        if (notifs) {
            setNotifications(notifs);
        }
    }, [effectiveUserId]);

    // Initial notification fetch & realtime subscription
    useEffect(() => {
        if (!effectiveUserId) return;

        fetchNotifications();

        const onFocus = () => fetchNotifications();
        const onVisibility = () => {
            if (document.visibilityState === 'visible') fetchNotifications();
        };

        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisibility);

        const channel = supabase
            .channel('dashboard_updates')
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${effectiveUserId}` },
                () => {
                    fetchNotifications();
                }
            )
            .subscribe();

        return () => {
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVisibility);
            supabase.removeChannel(channel);
        };
    }, [effectiveUserId, fetchNotifications]);

    const handleMarkNotificationsRead = async () => {
        if (!effectiveUserId) return;
        await supabase
            .from('notifications')
            .update({ read: true })
            .eq('user_id', effectiveUserId)
            .eq('read', false);
        setUnreadNotificationsCount(0);
        // Optimistically update list
        setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    };

    // Suppress TS6133 — handler preserved for the header notification UI
    void handleMarkNotificationsRead;

    const firstName = viewer?.member?.first_name || 'Caregiver';

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, cursive' }}>

            {/* ── V1 CONTENT ────────────────────────────────────────────── */}
            <main style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* ── HERO (greeting only) ─────────────────────────────────── */}
                <section style={{
                    background: 'linear-gradient(135deg, #1E6B4E 0%, #2a8a64 100%)',
                    borderRadius: 18, padding: '28px 28px', color: '#fff',
                }}>
                    <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>
                        Welcome back, {firstName}
                    </div>
                </section>

                {/* ── UPCOMING SIT (v1 booking layer: what happens once a sit is confirmed) ── */}
                <section style={{
                    background: '#fff', borderRadius: 14,
                    boxShadow: '0 2px 12px rgba(30,107,78,0.08)', padding: 20,
                }}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#2d3a35', margin: '0 0 10px' }}>Upcoming sit</h2>
                    <p style={{ fontSize: 13, color: '#6b7f76', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>
                        When a family confirms a sit with you, it lives here — the brief, the updates, the summary.
                    </p>
                </section>
            </main>

            {/* ── MODALS ─────────────────────────────────────────────────── */}
            <SearchModal open={showSearch} onClose={() => setShowSearch(false)} />
        </div >
    );
}

