/**
 * COMPLETE FAMILY DASHBOARD - READY FOR ANTIGRAVITY
 * 
 * This is the production-ready, fully responsive Family Dashboard
 * that matches the North Star Figma design.
 * 
 * INSTRUCTIONS FOR ANTIGRAVITY:
 * 1. Replace your current FamilyDashboard.tsx with this EXACT code
 * 2. Ensure ProfileModal and MessageModal imports point to correct paths
 * 3. Verify supabase import path is correct
 * 4. Test all responsive breakpoints (mobile, tablet, desktop)
 * 5. Verify all Supabase queries work with your schema
 */

import { useState, useEffect, useCallback } from 'react';
import { Helmet } from 'react-helmet-async';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { useViewer } from '../../../hooks/useViewer';
import SearchModal from './SearchModal';
import PastSits from '../../sits/PastSits';
import SharedWithYou from '../../sits/SharedWithYou';
import IncomingRequestCard from '../../sits/IncomingRequestCard';
import InterestedInYourNeeds from './InterestedInYourNeeds';
import SitConfirmBar, { type ConfirmableSit } from '../../sits/SitConfirmBar';
import { buildIcs, describeSitWhen, downloadIcs } from '../../../lib/sitHelpers';
import {
    Search, Settings, Users, Bell, Home, MessageCircle
} from 'lucide-react';

// ============================================================================
// TYPES
// ============================================================================

export interface MatchCardProps {
    id: string;
    targetMemberId: string;
    name: string;
    photo: string;
    distance: number;
    scheduleOverlap: number;
    matchDays: string[];
    type: 'parent' | 'caregiver';
    kids?: { age: number; name: string }[];
    availability?: string[];
    availableTime?: string;
    bio?: string;
    inVillage?: boolean;
    verified?: boolean;
    rating?: number;
    reviewCount?: number;
    responseRate?: number;
    lastActive?: string;
    mutualConnections?: number;
    mutualConnectionPhotos?: string[];
    contextText?: string;
}

// Helpers
// const careTypeLabels: Record<string, string> = {
//    'nanny-share': 'Nanny Share Partner',
//    'backup-care': 'Backup Care',
//    'co-share': 'Co-share Family',
//    'full-time': 'Full-time Caregiver',
//    'part-time': 'Part-time Caregiver',
//    'occasional': 'Occasional Babysitter',
//    'mothers-helper': "Mother's Helper",
//    'household-help': 'Household Help',
// };

// function formatCareType(type: string): string {
//    return careTypeLabels[type] || type;
// }



// formatAvailability removed — V2 uses inline signal text

// ============================================================================



// ============================================================================
// MOCK DATA (Use while developing, replace with real data)
// ============================================================================











// ============================================================================
// HELPER FUNCTIONS
// ============================================================================



// ============================================================================
// CARD COMPONENTS
// ============================================================================

// ============================================================================
// MODAL COMPONENTS
// ============================================================================

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function FamilyDashboard() {
    // Header badge state (pending connection requests)
    const [_statusById, setStatusById] = useState<Record<string, 'pending' | 'accepted'>>({});

    // Header / modal UI state
    const [showSearch, setShowSearch] = useState(false);
    const [showNotifications, setShowNotifications] = useState(false);
    const [notifications, setNotifications] = useState<any[]>([]);
    const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
    const [pendingConnectionsCount, setPendingConnectionsCount] = useState(0);
    const [unreadMsgCount, setUnreadMsgCount] = useState(0);

    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const { viewer } = useViewer();
    const userId = viewer?.member?.id;
    const effectiveUserId = userId ?? authUserId;
    const navigate = useNavigate();

    // Effects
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

    // ── My sit ──────────────────────────────────────────────────────────
    // Once a sitter accepts, the sit lives in the sits table — the single
    // source of truth the sitter's home and the sit page read too. This
    // card renders that same row: sitter, date, times, children, status.
    const [mySit, setMySit] = useState<any | null>(null);
    const [mySitSitterName, setMySitSitterName] = useState('');
    const [mySitSitterAvatar, setMySitSitterAvatar] = useState<string | null>(null);

    const fetchMySit = useCallback(async () => {
        if (!effectiveUserId) return;
        const { data } = await supabase
            .from('sits')
            .select('*')
            .or(`family_member_id.eq.${effectiveUserId},co_parent_member_id.eq.${effectiveUserId}`)
            .neq('status', 'cancelled')
            .neq('status', 'completed')
            .order('created_at', { ascending: false })
            .limit(1);
        const row = data && data.length > 0 ? data[0] : null;
        setMySit(row);
        if (row) {
            const { data: sitter } = await supabase
                .from('members')
                .select('first_name, last_name, avatar_url')
                .eq('id', row.caregiver_member_id)
                .single();
            if (sitter) {
                const first = (sitter.first_name || '').trim();
                const initial = (sitter.last_name || '').trim().charAt(0);
                setMySitSitterName(first && initial ? `${first} ${initial}.` : first || 'Your sitter');
                setMySitSitterAvatar(sitter.avatar_url || null);
            }
        }
    }, [effectiveUserId]);

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchMySit();
        const onFocus = () => fetchMySit();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [effectiveUserId, fetchMySit]);

    // Connections
    const fetchConnections = useCallback(async () => {
        if (!effectiveUserId) return;
        const { data } = await supabase
            .from('connections')
            .select('requester_id, recipient_id, status') // Added recipient_id to select
            .or(`requester_id.eq.${effectiveUserId},recipient_id.eq.${effectiveUserId}`); // Updated recipient_id to recipient_id

        if (data) {
            const statusByOtherId: Record<string, 'pending' | 'accepted'> = {};
            let pendingCount = 0;
            for (const row of data) {
                // Logic for statusById (legacy?)
                // statusByOtherId...
                // Count pending requests received by me
                if (row.recipient_id === effectiveUserId && row.status === 'pending') {
                    pendingCount++;
                }

                // Map for "Connect" buttons
                const otherId = (row.requester_id === effectiveUserId) ? row.recipient_id : row.requester_id;
                if (otherId && (row.status === 'accepted' || row.status === 'pending')) {
                    statusByOtherId[otherId] = row.status as any;
                }
            }
            setStatusById(statusByOtherId);
            setPendingConnectionsCount(pendingCount);
        }
    }, [effectiveUserId]);

    useEffect(() => {
        if (!effectiveUserId) return;
        fetchConnections();
    }, [effectiveUserId, fetchConnections]);

    // Notifications
    useEffect(() => {
        if (!effectiveUserId) return;

        const fetchNotifications = async () => {
            try {
                // Fetch unread count
                const { count } = await supabase
                    .from('notifications')
                    .select('*', { count: 'exact', head: true })
                    .eq('user_id', effectiveUserId)
                    .eq('read', false);

                setUnreadNotificationsCount(count || 0);

                // Fetch unread messages (2-step: get conversations -> count unread messages)
                const { data: conversations } = await supabase
                    .from('conversations')
                    .select('id')
                    .or(`participant_1.eq.${effectiveUserId},participant_2.eq.${effectiveUserId}`);

                if (conversations && conversations.length > 0) {
                    const convIds = conversations.map(c => c.id);
                    const { data: unreadMsgs } = await supabase
                        .from('messages')
                        .select('conversation_id')
                        .in('conversation_id', convIds)
                        .neq('sender_id', effectiveUserId)
                        .is('read_at', null);

                    if (unreadMsgs) {
                        const uniqueConvIds = new Set(unreadMsgs.map(m => m.conversation_id));
                        setUnreadMsgCount(uniqueConvIds.size);
                    } else {
                        setUnreadMsgCount(0);
                    }
                } else {
                    setUnreadMsgCount(0);
                }

                // Fetch recent notifications
                const { data } = await supabase
                    .from('notifications')
                    .select(`
                        id,
                        type,
                        title,
                        body,
                        read,
                        created_at,
                        from_user:members!notifications_from_user_id_fkey (
                            first_name,
                            last_name,
                            avatar_url
                        )
                    `)
                    .eq('user_id', effectiveUserId)
                    .order('created_at', { ascending: false })
                    .limit(5);

                setNotifications(data?.map(n => ({
                    ...n,
                    from_user: Array.isArray(n.from_user) ? n.from_user[0] : n.from_user
                })) || []);

            } catch (err) {
                console.error('Error fetching notifications:', err);
            }
        };

        fetchNotifications();

        // Realtime subscription
        const channel = supabase
            .channel('dashboard_notifications')
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'notifications',
                filter: `user_id=eq.${effectiveUserId}`
            }, () => {
                fetchNotifications();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [effectiveUserId]);

    const handleOpenNotifications = async () => {
        setShowNotifications(!showNotifications);

        if (!showNotifications && unreadNotificationsCount > 0 && effectiveUserId) {
            // Mark as read after delay
            setTimeout(async () => {
                const unreadIds = notifications.filter(n => !n.read).map(n => n.id);
                if (unreadIds.length > 0) {
                    await supabase
                        .from('notifications')
                        .update({ read: true, read_at: new Date().toISOString() })
                        .in('id', unreadIds)
                        .eq('user_id', effectiveUserId);

                    setNotifications(notifications.map(n => ({ ...n, read: true })));
                    setUnreadNotificationsCount(0);
                }
            }, 2000);
        }
    };

    // V2 helper: greeting based on time
    const getGreeting = () => {
        const h = new Date().getHours();
        if (h < 12) return 'Good morning';
        if (h < 17) return 'Good afternoon';
        return 'Good evening';
    };

    return (
        <div className="min-h-screen" style={{ background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Home | Opeari</title>
            </Helmet>
            {/* ========== HEADER ========== */}
            <header className="bg-white border-b border-[#8bd7c7]/60 sticky top-0 z-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between">
                    <div className="flex items-center gap-3 sm:gap-8">
                        <h1 className="text-xl sm:text-2xl font-bold text-[#1e6b4e]">Opeari</h1>
                        <Link
                            to="/village"
                            aria-label="Home"
                            className="flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-[50px] bg-[#d8f5e5] hover:bg-[#8bd7c7]/30 transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                        >
                            <Home className="w-4 h-4 sm:w-5 sm:h-5 text-[#1e6b4e]" />
                            <span className="text-xs sm:text-sm font-semibold text-[#1e6b4e] hidden sm:inline">Home</span>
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
                                aria-label={`Notifications (${unreadNotificationsCount + pendingConnectionsCount} new)`}
                                onClick={handleOpenNotifications}
                                className="relative p-2.5 hover:bg-[#e8f5f0] rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-2"
                            >
                                <Bell className="w-5 h-5 text-[#1E6B4E]" />
                                {(unreadNotificationsCount + pendingConnectionsCount) > 0 && (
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
                                    <div className="fixed left-3 right-3 top-[68px] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 bg-white rounded-[20px] shadow-lg border border-[#8bd7c7]/50 z-50 overflow-hidden">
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
                                                        <p className="text-sm text-[#1e6b4e] font-medium break-words">{notification.title}</p>
                                                        <p className="text-xs text-[#546E5C] break-words">{notification.body}</p>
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
                            aria-label="My Village"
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
                            {viewer?.member?.first_name?.[0] || 'U'}
                        </button>
                    </div>
                </div>
            </header>


            {/* ========== V1 MAIN CONTENT ========== */}
            <div style={{ maxWidth: 960, margin: '0 auto', padding: '28px 20px 60px' }}>

                {/* ── HERO (greeting only) ── */}
                <section
                    style={{
                        background: 'linear-gradient(135deg, #1E6B4E 0%, #3CA370 100%)',
                        borderRadius: 20,
                        padding: '28px 28px',
                        color: '#fff',
                        marginBottom: 24,
                        boxShadow: '0 8px 24px rgba(30, 107, 78, 0.18)',
                    }}
                >
                    <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>
                        {getGreeting()}, {viewer?.member?.first_name || 'there'}
                    </div>
                </section>

                {/* ── UPCOMING SIT (v1 booking layer: what happens once a sit is confirmed) ── */}
                <section
                    style={{
                        background: '#fff',
                        borderRadius: 20,
                        border: '1px solid #8BD7C7',
                        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                        padding: 24,
                    }}
                >
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 10px' }}>
                        {mySit && mySit.status === 'completed' ? 'Most recent care' : 'Upcoming care'}
                    </h2>
                    {mySit ? (
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '0 0 8px' }}>
                                {mySitSitterAvatar ? (
                                    <img
                                        src={mySitSitterAvatar}
                                        alt=""
                                        style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '2px solid #8BD7C7', flexShrink: 0 }}
                                    />
                                ) : (
                                    <span style={{
                                        width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
                                        background: '#d8f5e5', color: '#1E6B4E',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontWeight: 700, fontSize: 17, fontFamily: 'Comfortaa, sans-serif',
                                    }}>
                                        {(mySitSitterName || 'S').charAt(0)}
                                    </span>
                                )}
                                <p style={{ fontSize: 16, color: '#2F3E34', lineHeight: 1.4, margin: 0 }}>
                                    <strong>{mySitSitterName || 'Your sitter'}</strong>
                                    {mySit.children_names ? <span style={{ color: '#546E5C', fontSize: 14 }}> for {mySit.children_names}</span> : ''}
                                </p>
                            </div>
                            <p style={{ fontSize: 15, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.5, margin: '0 0 6px' }}>
                                {describeSitWhen(mySit)}
                            </p>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px' }}>
                                {mySit.status === 'completed'
                                    ? 'Completed — the summary is on the care page.'
                                    : mySit.status === 'in_progress'
                                        ? 'Happening now — updates are on the care page.'
                                        : 'Confirmed — the care details, the updates and the summary live on the care page.'}
                            </p>
                            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                                <Link
                                    to={`/sits/${mySit.id}`}
                                    style={{
                                        display: 'inline-block',
                                        background: '#1E6B4E', color: '#fff',
                                        fontSize: 13, fontWeight: 700,
                                        padding: '12px 24px', borderRadius: 50,
                                        boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                        textDecoration: 'none',
                                        fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {mySit.status === 'completed' ? 'Read the summary' : 'View care details'}
                                </Link>
                                <Link
                                    to="/plan"
                                    style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    Add a childcare need
                                </Link>
                                {(mySit.status === 'confirmed' || mySit.status === 'in_progress') && mySit.scheduled_date && mySit.start_time && mySit.end_time && (
                                    <button
                                        type="button"
                                        onClick={() => downloadIcs('opeari-care.ics', buildIcs({
                                            title: `Childcare — ${mySit.children_names || 'care'}`,
                                            date: mySit.scheduled_date,
                                            startTime: mySit.start_time,
                                            endTime: mySit.end_time,
                                        }))}
                                        style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer', textDecoration: 'underline' }}
                                    >
                                        Add to calendar
                                    </button>
                                )}
                            </div>
                            {effectiveUserId && (mySit.status === 'confirmed' || mySit.status === 'in_progress') && (
                                <SitConfirmBar
                                    sit={mySit as ConfirmableSit}
                                    myId={effectiveUserId}
                                    otherFirstName={(mySitSitterName || 'your sitter').split(/\s+/)[0]}
                                    onChanged={() => fetchMySit()}
                                />
                            )}
                        </div>
                    ) : (
                        <>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 16px', fontFamily: 'Inter, sans-serif' }}>
                                When care is confirmed, everything for it lives here — the care details, the updates, the summary.
                            </p>
                            <Link
                                to="/plan"
                                style={{
                                    display: 'inline-block',
                                    background: '#1E6B4E', color: '#fff',
                                    fontSize: 13, fontWeight: 700,
                                    padding: '12px 24px', borderRadius: 50,
                                    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                    textDecoration: 'none',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Add a childcare need
                            </Link>
                        </>
                    )}
                </section>

                {/* ── INTERESTED IN YOUR NEEDS (hands raised on my open
                    needs — the action inbox for expressed interest;
                    renders nothing when nobody is waiting) ── */}
                {effectiveUserId && (
                    <div style={{ marginTop: 24 }}>
                        <InterestedInYourNeeds
                            userId={effectiveUserId}
                            familyName={{ first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name }}
                        />
                    </div>
                )}

                {/* ── REQUESTS FOR YOU (a family asked you to help — same
                    accept/decline card the caregiver home uses; renders
                    nothing when there is no incoming request) ── */}
                {effectiveUserId && (
                    <div style={{ marginTop: 24 }}>
                        <IncomingRequestCard userId={effectiveUserId} variant="requests" />
                    </div>
                )}

                {/* ── PAST SITS (history — appears once a sit is completed or cancelled) ── */}
                <div style={{ marginTop: 24 }}>
                    <SharedWithYou />
                    <PastSits role="family" hideWhenEmpty />
                </div>
            </div>

            {/* ========== MODALS ========== */}
            {showSearch && <SearchModal open={showSearch} onClose={() => setShowSearch(false)} />}
        </div >
    );
}


