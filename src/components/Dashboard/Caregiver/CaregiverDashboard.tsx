
import { useState, useEffect, useCallback } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import SearchModal from '../NorthStar/SearchModal';
import PastSits from '../../sits/PastSits';
import {
    Search, Settings, Users, Bell, Home, MessageCircle
} from 'lucide-react';

// ── Incoming sit requests ──────────────────────────────────────────────
// A family's request arrives as a notification (type 'care_need', the only
// request type the notifications type check allows) whose care_need_id points
// at the family's care_needs row. The caregiver reads that row through the
// "Connected users can view care needs" policy (requests only go to accepted
// connections). Her response is persisted in interest_requests, whose policies
// give the caregiver full control of rows where caregiver_id = herself:
// no interest row = pending, 'accepted' = confirmed sit, 'declined' = hidden.
interface IncomingRequest {
    notificationId: string;
    need: any;
    familyId: string | null;
    familyName: string;
    status: 'pending' | 'accepted';
}

const DAY_PLURALS: Record<string, string> = {
    mon: 'Mondays', tue: 'Tuesdays', wed: 'Wednesdays', thu: 'Thursdays',
    fri: 'Fridays', sat: 'Saturdays', sun: 'Sundays',
};

function formatTime12(time: string | null): string {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatDateShort(iso: string | null): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function describeNeed(need: any): string {
    const times = need.start_time && need.end_time
        ? `${formatTime12(need.start_time)} – ${formatTime12(need.end_time)}`
        : '';
    if (need.duration_type === 'regular') {
        const days = (need.days_needed || []).map((d: string) => DAY_PLURALS[d] || d).join(', ');
        return `${days || 'Weekly'}${need.start_date ? `, starting ${formatDateShort(need.start_date)}` : ''}${times ? ` • ${times}` : ''}`;
    }
    if (need.duration_type === 'temporary') {
        return `${formatDateShort(need.start_date)}${need.end_date ? ` – ${formatDateShort(need.end_date)}` : ''}${times ? ` • ${times}` : ''}`;
    }
    return `${formatDateShort(need.start_date)}${times ? ` • ${times}` : ''}`;
}

function sitStatusText(status: string | null): string {
    switch (status) {
        case 'in_progress': return 'In progress';
        case 'completed': return 'Completed';
        case 'cancelled': return 'Cancelled';
        default: return 'Confirmed';
    }
}

function childrenFromNotes(notes: string | null): string | null {
    if (!notes) return null;
    const m = notes.match(/^Children:\s*(.+)$/m);
    return m ? m[1].trim() : null;
}

export default function CaregiverDashboard() {
    const navigate = useNavigate();
    const { viewer } = useViewer();

    // UI State
    const [showSearch, setShowSearch] = useState(false);
    const [showNotifications, setShowNotifications] = useState(false);
    const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
    const [unreadMsgCount, setUnreadMsgCount] = useState(0);
    const [notifications, setNotifications] = useState<any[]>([]);
    const [incoming, setIncoming] = useState<IncomingRequest | null>(null);
    const [responding, setResponding] = useState(false);
    // The sits row behind an accepted request (the single source of truth
    // both homes and the sit page read), and a fallback sit of mine that no
    // notification points at anymore.
    const [sit, setSit] = useState<any | null>(null);
    const [looseSit, setLooseSit] = useState<any | null>(null);
    const [looseFamilyName, setLooseFamilyName] = useState('');

    // Auth Fallback
    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const userId = viewer?.member?.id;
    const effectiveUserId = userId ?? authUserId;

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

    const handleOpenNotifications = () => {
        setShowNotifications(!showNotifications);
        if (!showNotifications && unreadNotificationsCount > 0) {
            handleMarkNotificationsRead();
        }
    };

    // 3. Incoming sit request (see the note above IncomingRequest)
    const fetchIncomingRequest = useCallback(async () => {
        if (!effectiveUserId) return;

        const { data: reqNotifs } = await supabase
            .from('notifications')
            .select('id, care_need_id, from_user_id, created_at')
            .eq('user_id', effectiveUserId)
            .eq('type', 'care_need')
            .not('care_need_id', 'is', null)
            .order('created_at', { ascending: false })
            .limit(10);

        const notifRows = reqNotifs || [];

        const needIds = notifRows.map(n => n.care_need_id);
        const { data: needs } = await supabase
            .from('care_needs')
            .select('*')
            .in('id', needIds);
        const { data: interests } = await supabase
            .from('interest_requests')
            .select('request_id, status')
            .eq('caregiver_id', effectiveUserId)
            .in('request_id', needIds);

        const needById = new Map((needs || []).map(n => [n.id, n]));
        const interestByReq = new Map((interests || []).map(i => [i.request_id, i.status]));

        // Actionable (pending) requests first, then the most recent confirmed sit.
        let chosen: Omit<IncomingRequest, 'familyName'> | null = null;
        for (const n of notifRows) {
            const need = needById.get(n.care_need_id);
            if (!need) continue;
            if (!interestByReq.has(n.care_need_id)) {
                chosen = { notificationId: n.id, need, familyId: n.from_user_id, status: 'pending' };
                break;
            }
        }
        if (!chosen) {
            for (const n of notifRows) {
                const need = needById.get(n.care_need_id);
                if (!need) continue;
                if (interestByReq.get(n.care_need_id) === 'accepted') {
                    chosen = { notificationId: n.id, need, familyId: n.from_user_id, status: 'accepted' };
                    break;
                }
            }
        }

        if (!chosen) {
            setIncoming(null);
            setSit(null);
            // Fallback: a sit of mine that no notification points at anymore
            // still belongs on this card — the sits row is the source of truth.
            const { data: mySits } = await supabase
                .from('sits')
                .select('*')
                .eq('caregiver_member_id', effectiveUserId)
                .neq('status', 'cancelled')
                .order('created_at', { ascending: false })
                .limit(1);
            const loose = mySits && mySits.length > 0 ? mySits[0] : null;
            setLooseSit(loose);
            if (loose) {
                const { data: fam } = await supabase
                    .from('members')
                    .select('first_name, last_name')
                    .eq('id', loose.family_member_id)
                    .single();
                if (fam) {
                    const nm = `${fam.first_name || ''} ${(fam.last_name || '').charAt(0)}`.trim() || 'A family';
                    setLooseFamilyName(fam.last_name ? `${nm}.` : nm);
                }
            }
            return;
        }

        setLooseSit(null);

        let familyName = 'A family';
        if (chosen.familyId) {
            const { data: fam } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', chosen.familyId)
                .single();
            if (fam) {
                familyName = `${fam.first_name || ''} ${(fam.last_name || '').charAt(0)}`.trim() || 'A family';
                if (fam.last_name) familyName += '.';
            }
        }
        setIncoming({ ...chosen, familyName });

        // An accepted request has a sits row behind it — load it so the
        // card shows the sit's real status and links to the sit page.
        if (chosen.status === 'accepted') {
            const { data: sitRow } = await supabase
                .from('sits')
                .select('*')
                .eq('care_need_id', chosen.need.id)
                .eq('caregiver_member_id', effectiveUserId)
                .maybeSingle();
            setSit(sitRow || null);
        } else {
            setSit(null);
        }
    }, [effectiveUserId]);

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchIncomingRequest();

        const onFocus = () => fetchIncomingRequest();
        window.addEventListener('focus', onFocus);

        const channel = supabase
            .channel('dashboard_incoming')
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${effectiveUserId}` },
                () => {
                    fetchIncomingRequest();
                }
            )
            .subscribe();

        return () => {
            window.removeEventListener('focus', onFocus);
            supabase.removeChannel(channel);
        };
    }, [effectiveUserId, fetchIncomingRequest]);

    const respondToRequest = async (newStatus: 'accepted' | 'declined') => {
        if (!incoming || !effectiveUserId || responding) return;
        setResponding(true);
        try {
            const { error } = await supabase
                .from('interest_requests')
                .upsert(
                    { request_id: incoming.need.id, caregiver_id: effectiveUserId, status: newStatus },
                    { onConflict: 'request_id,caregiver_id' }
                );
            if (error) throw error;

            await supabase
                .from('notifications')
                .update({ read: true, read_at: new Date().toISOString() })
                .eq('id', incoming.notificationId);

            if (newStatus === 'accepted') {
                // Accepting creates the sit: from here on the sits row is
                // the single source of truth both homes and the sit page
                // read. Idempotent — an existing sit for this request is
                // kept exactly as it is.
                const need = incoming.need;
                const { data: existingSit } = await supabase
                    .from('sits')
                    .select('id')
                    .eq('care_need_id', need.id)
                    .eq('caregiver_member_id', effectiveUserId)
                    .maybeSingle();
                if (!existingSit) {
                    const { error: sitError } = await supabase
                        .from('sits')
                        .insert({
                            care_need_id: need.id,
                            family_member_id: need.member_id,
                            caregiver_member_id: effectiveUserId,
                            status: 'confirmed',
                            sit_date: need.start_date,
                            start_time: need.start_time,
                            end_time: need.end_time,
                            children_names: childrenFromNotes(need.notes_for_caregiver),
                        });
                    if (sitError) console.error('Error creating sit on accept:', sitError);
                }
                setIncoming({ ...incoming, status: 'accepted' });
                fetchIncomingRequest();
            } else {
                setIncoming(null);
            }
            fetchNotifications();
        } catch (err) {
            console.error('Error responding to sit request:', err);
        } finally {
            setResponding(false);
        }
    };

    const firstName = viewer?.member?.first_name || 'Caregiver';

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>

            {/* ========== HEADER ========== */}
            {/* The shared Header (AppLayout) intentionally renders nothing on
                /village (see hideHeader in components/common/Header.tsx), so each
                village dashboard renders its own header — same pattern as
                FamilyDashboard. */}
            <header className="bg-white border-b border-[#8bd7c7]/60 sticky top-0 z-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between">
                    <div className="flex items-center gap-3 sm:gap-8">
                        <h1 className="text-xl sm:text-2xl font-bold text-[#1e6b4e]">Opeari</h1>
                        <Link
                            to="/connections"
                            aria-label="My Village"
                            className="flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-[50px] bg-[#d8f5e5] hover:bg-[#8bd7c7]/30 transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            <Home className="w-4 h-4 sm:w-5 sm:h-5 text-[#1e6b4e]" />
                            <span className="text-xs sm:text-sm font-semibold text-[#1e6b4e] hidden sm:inline">My Village</span>
                        </Link>
                    </div>

                    <div className="flex items-center gap-1 sm:gap-2">
                        <button
                            type="button"
                            aria-label="Search"
                            onClick={() => setShowSearch(true)}
                            className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            <Search className="w-5 h-5 text-[#1E6B4E]" />
                        </button>

                        <div className="relative flex items-center">
                            <button
                                type="button"
                                aria-label={`Notifications (${unreadNotificationsCount} new)`}
                                onClick={handleOpenNotifications}
                                className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                            >
                                <Bell className="w-5 h-5 text-[#1E6B4E]" />
                                {unreadNotificationsCount > 0 && (
                                    <span className="absolute top-0 right-0 min-w-[10px] h-[10px] bg-[#F8C3B3] rounded-full border border-white flex items-center justify-center text-[8px] text-white p-0.5" />
                                )}
                            </button>

                            {/* Notifications Dropdown */}
                            {showNotifications && (
                                <>
                                    <div
                                        className="fixed inset-0 z-40"
                                        onClick={() => setShowNotifications(false)}
                                    />
                                    <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-[20px] shadow-lg border border-[#8bd7c7]/50 z-50 overflow-hidden">
                                        <div className="px-4 py-3 border-b border-[#8bd7c7]/40">
                                            <h2 className="font-semibold text-[#1e6b4e]">Notifications</h2>
                                        </div>
                                        <div className="max-h-80 overflow-y-auto">
                                            {notifications.length === 0 ? (
                                                <div className="p-4 text-center text-[#546E5C] text-sm">
                                                    No notifications yet
                                                </div>
                                            ) : (
                                                notifications.map(notification => (
                                                    <div key={notification.id} className={`p-4 hover:bg-[#fffaf5] border-b border-[#e8f5f0] ${!notification.read ? 'bg-[#1E6B4E]/5' : ''}`}>
                                                        <p className="text-sm text-[#1e6b4e] font-medium">{notification.title}</p>
                                                        <p className="text-xs text-[#546E5C]">{notification.body}</p>
                                                        <p className="text-xs text-[#546E5C] mt-1">
                                                            {new Date(notification.created_at).toLocaleDateString()}
                                                        </p>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                        <div className="px-4 py-3 border-t border-[#8bd7c7]/40 text-center">
                                            <button
                                                onClick={() => {
                                                    setShowNotifications(false);
                                                    navigate('/notifications');
                                                }}
                                                className="text-sm text-[#1e6b4e] font-semibold hover:underline"
                                            >
                                                View All Notifications
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        <Link
                            to="/messages"
                            aria-label={unreadMsgCount > 0 ? `Messages (${unreadMsgCount} unread)` : 'Messages'}
                            className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            <MessageCircle className="w-5 h-5 text-[#1E6B4E]" />
                            {unreadMsgCount > 0 && (
                                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full text-[10px] font-bold"
                                    style={{ backgroundColor: '#F8C3B3', color: '#17573F', padding: '0 4px', border: '1.5px solid white' }}>
                                    {unreadMsgCount > 9 ? '9+' : unreadMsgCount}
                                </span>
                            )}
                        </Link>

                        {/* Connections icon */}
                        <Link
                            to="/connections"
                            className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                            aria-label="My connections"
                        >
                            <Users className="w-5 h-5 text-[#1E6B4E]" />
                        </Link>

                        <button
                            type="button"
                            aria-label="Settings"
                            onClick={() => navigate('/settings')}
                            className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            <Settings className="w-5 h-5 text-[#1E6B4E]" />
                        </button>
                        <button
                            type="button"
                            aria-label="Profile"
                            onClick={() => navigate('/settings')}
                            className="w-10 h-10 rounded-full bg-[#1e6b4e] text-white font-bold flex items-center justify-center hover:bg-[#155a3e] transition-colors text-sm sm:text-base focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            {viewer?.member?.first_name?.[0] || 'C'}
                        </button>
                    </div>
                </div>
            </header>

            {/* ── V1 CONTENT ────────────────────────────────────────────── */}
            <main style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24 }}>

                {/* ── HERO (greeting only) ─────────────────────────────────── */}
                <section style={{
                    background: 'linear-gradient(135deg, #1E6B4E 0%, #3CA370 100%)',
                    borderRadius: 20, padding: '28px 28px', color: '#fff',
                    boxShadow: '0 8px 24px rgba(30, 107, 78, 0.18)',
                }}>
                    <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>
                        Welcome back, {firstName}
                    </div>
                </section>

                {/* ── UPCOMING SIT (v1 booking layer: what happens once a sit is confirmed) ── */}
                <section style={{
                    background: '#fff', borderRadius: 20,
                    border: '1px solid #8BD7C7',
                    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
                }}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 10px' }}>Upcoming sit</h2>
                    {incoming ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                <strong>{incoming.familyName}</strong>
                                {incoming.status === 'pending' ? ' asked you to sit' : ' — your confirmed sit'}
                                {childrenFromNotes(incoming.need.notes_for_caregiver)
                                    ? ` for ${childrenFromNotes(incoming.need.notes_for_caregiver)}`
                                    : ''}
                            </p>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                                {describeNeed(incoming.need)}
                            </p>
                            {incoming.status === 'pending' ? (
                                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        disabled={responding}
                                        onClick={() => respondToRequest('accepted')}
                                        style={{
                                            background: '#1E6B4E', color: '#fff', border: 'none',
                                            fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                            boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                            cursor: responding ? 'wait' : 'pointer',
                                            fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        Accept
                                    </button>
                                    <button
                                        type="button"
                                        disabled={responding}
                                        onClick={() => respondToRequest('declined')}
                                        style={{
                                            background: '#fff', color: '#1E6B4E',
                                            border: '2px solid #8BD7C7',
                                            fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                            cursor: responding ? 'wait' : 'pointer',
                                            fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        Decline
                                    </button>
                                </div>
                            ) : (
                                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                    <span style={{
                                        display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                                        fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                                        fontFamily: 'Comfortaa, sans-serif',
                                    }}>
                                        {sit ? sitStatusText(sit.status) : 'Confirmed'}
                                    </span>
                                    {sit && (
                                        <Link
                                            to={`/sits/${sit.id}`}
                                            style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                                        >
                                            Open sit
                                        </Link>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : looseSit ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                <strong>{looseFamilyName}</strong>
                                {looseSit.children_names ? ` — sit for ${looseSit.children_names}` : ' — your sit'}
                            </p>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                                {formatDateShort(looseSit.sit_date)}{looseSit.start_time && looseSit.end_time ? ` • ${formatTime12(looseSit.start_time)} – ${formatTime12(looseSit.end_time)}` : ''}
                            </p>
                            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{
                                    display: 'inline-block', background: '#d8f5e5', color: '#1E6B4E',
                                    fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}>
                                    {sitStatusText(looseSit.status)}
                                </span>
                                <Link
                                    to={`/sits/${looseSit.id}`}
                                    style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    Open sit
                                </Link>
                            </div>
                        </div>
                    ) : (
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>
                            When a family confirms a sit with you, it lives here — the brief, the updates, the summary.
                        </p>
                    )}
                </section>

                {/* ── PAST SITS (her record — appears once a sit is completed or cancelled) ── */}
                <PastSits role="caregiver" hideWhenEmpty />
            </main>

            {/* ── MODALS ─────────────────────────────────────────────────── */}
            <SearchModal open={showSearch} onClose={() => setShowSearch(false)} />
        </div >
    );
}

