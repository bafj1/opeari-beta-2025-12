import { useState, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { HOME_PAGE_BACKGROUND, PEACH_CARD_CLASS } from '../components/Dashboard/homeChrome';
import { useViewer } from '../hooks/useViewer';
import { memberLabel } from '../lib/sitHelpers';
import { maskContactInfo } from '../lib/contactMasking';
import { SquarePen, Search } from 'lucide-react';
import MessageModal from '../components/Dashboard/NorthStar/MessageModal';

interface VillageMember {
    id: string;
    first_name: string | null;
    last_name: string | null;
    role: string | null;
    avatar_url: string | null;
    is_test?: boolean | null;
}

interface ConversationPreview {
    id: string;
    otherMemberId: string;
    otherName: string;
    otherAvatar: string | null;
    lastMessage: string;
    updatedAt: string;
    unreadCount: number;
}

export default function MessagesInbox() {
    const [conversations, setConversations] = useState<ConversationPreview[]>([]);
    const [loading, setLoading] = useState(true);
    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const [searchParams] = useSearchParams();

    // Modal State
    const [messageOpen, setMessageOpen] = useState(false);
    const [messageRecipientId, setMessageRecipientId] = useState<string | null>(null);
    const [messageRecipientName, setMessageRecipientName] = useState('');

    // New Message picker state — the viewer's accepted connections,
    // offered as the people a new conversation can start with.
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerQuery, setPickerQuery] = useState('');
    const [villageMembers, setVillageMembers] = useState<VillageMember[]>([]);

    const { viewer } = useViewer();
    const effectiveUserId = viewer?.member?.id ?? authUserId;

    // Fetch Auth User
    useEffect(() => {
        (async () => {
            const { data } = await supabase.auth.getUser();
            setAuthUserId(data.user?.id ?? null);
        })();
    }, []);

    const fetchInboxData = async () => {
        if (!effectiveUserId) return;
        setLoading(true);

        try {
            // 1) Fetch conversations
            const { data: convs, error: convError } = await supabase
                .from('conversations')
                .select('id, participant_1, participant_2, updated_at')
                .or(`participant_1.eq.${effectiveUserId},participant_2.eq.${effectiveUserId}`)
                .order('updated_at', { ascending: false });

            if (convError || !convs) {
                console.error('Failed to fetch conversations:', convError);
                return;
            }

            if (convs.length === 0) {
                setConversations([]);
                setLoading(false);
                return;
            }

            const convIds = convs.map(c => c.id);

            // 2) Collect all other member IDs and fetch their live data
            const otherIds = convs.map(c =>
                c.participant_1 === effectiveUserId ? c.participant_2 : c.participant_1
            );
            const uniqueOtherIds = [...new Set(otherIds)];

            const { data: memberData } = await supabase
                .from('members_preview')
                .select('id, first_name, last_initial, avatar_url')
                .in('id', uniqueOtherIds);

            const memberMap: Record<string, { name: string; avatar: string | null }> = {};
            (memberData || []).forEach(m => {
                const name = `${m.first_name || ''} ${(m.last_initial || '').charAt(0)}.`.trim();
                memberMap[m.id] = { name: name || 'Unknown Member', avatar: m.avatar_url };
            });

            // 3) Fetch last messages
            const { data: messages } = await supabase
                .from('messages')
                .select('id, conversation_id, sender_id, content, created_at')
                .in('conversation_id', convIds)
                .order('created_at', { ascending: false });

            const lastMessageMap: Record<string, any> = {};
            messages?.forEach(m => {
                if (!lastMessageMap[m.conversation_id]) {
                    lastMessageMap[m.conversation_id] = m;
                }
            });

            // 4) Fetch unread counts
            const { data: unreadRows } = await supabase
                .from('messages')
                .select('conversation_id')
                .in('conversation_id', convIds)
                .is('read_at', null)
                .neq('sender_id', effectiveUserId);

            const unreadCounts: Record<string, number> = {};
            unreadRows?.forEach(row => {
                unreadCounts[row.conversation_id] = (unreadCounts[row.conversation_id] || 0) + 1;
            });

            // 5) Assemble view model. Conversations with no messages
            // yet are NOT listed: a conversation row is created
            // automatically when a care request is sent, and an empty
            // "No messages yet" row reads as an error, not an inbox
            // (2026-11-30 feedback). The thread appears here as soon
            // as the first real message exists. Starting a brand-new
            // conversation happens through the New Message picker.
            const inboxData: ConversationPreview[] = convs.map(c => {
                const otherId = c.participant_1 === effectiveUserId ? c.participant_2 : c.participant_1;
                const lastMsg = lastMessageMap[c.id];
                const info = memberMap[otherId] || { name: 'Unknown Member', avatar: null };

                return {
                    id: c.id,
                    otherMemberId: otherId,
                    otherName: info.name,
                    otherAvatar: info.avatar,
                    // Build #5: a preview of someone else's message
                    // gets the same masking as the thread itself.
                    lastMessage: lastMsg
                        ? (lastMsg.sender_id === effectiveUserId ? lastMsg.content : maskContactInfo(lastMsg.content))
                        : 'No messages yet',
                    updatedAt: lastMsg?.created_at || c.updated_at,
                    unreadCount: unreadCounts[c.id] || 0
                };
            }).filter(c => lastMessageMap[c.id] !== undefined)
              .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

            setConversations(inboxData);

        } catch (err) {
            console.error('Inbox error:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchInboxData();
    }, [effectiveUserId]);

    // Fetch the viewer's village for the New Message picker: accepted
    // connections only, test accounts hidden (same rule as My Village).
    useEffect(() => {
        (async () => {
            if (!effectiveUserId) return;
            const { data: conns } = await supabase
                .from('connections')
                .select('requester_id, recipient_id')
                .or(`requester_id.eq.${effectiveUserId},recipient_id.eq.${effectiveUserId}`)
                .eq('status', 'accepted');
            const ids = (conns || []).map(c =>
                c.requester_id === effectiveUserId ? c.recipient_id : c.requester_id
            );
            if (ids.length === 0) {
                setVillageMembers([]);
                return;
            }
            const { data: members } = await supabase
                .from('members_connected')
                .select('id, first_name, last_name, role, avatar_url, is_test')
                .in('id', ids);
            const real = (members || []).filter(m => !m.is_test);
            real.sort((a, b) => (a.first_name || '').localeCompare(b.first_name || ''));
            setVillageMembers(real);
        })();
    }, [effectiveUserId]);

    // Handle ?to= param — auto-open message modal for a specific member
    useEffect(() => {
        const sendTo = searchParams.get('to');
        if (sendTo && effectiveUserId) {
            // Fetch the member name, then open the modal
            (async () => {
                const { data: member } = await supabase
                    .from('members_preview')
                    .select('first_name, last_initial')
                    .eq('id', sendTo)
                    .maybeSingle();

                const name = member
                    ? `${member.first_name || ''} ${(member.last_initial || '').charAt(0)}.`.trim()
                    : 'Member';
                setMessageRecipientId(sendTo);
                setMessageRecipientName(name);
                setMessageOpen(true);
            })();
        }
    }, [searchParams, effectiveUserId]);

    const handleOpenMessage = (recipientId: string, recipientName: string) => {
        setMessageRecipientId(recipientId);
        setMessageRecipientName(recipientName);
        setMessageOpen(true);
    };

    return (
        <div className="min-h-screen pb-20" style={{ background: HOME_PAGE_BACKGROUND }}>
            <Helmet>
                <title>Messages | Opeari</title>
            </Helmet>
            <div className="max-w-4xl mx-auto px-4 py-8">
                <div className="mb-8 flex items-start justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-display text-[#1e6b4e] mb-2">Messages</h1>
                        <p className="text-[#546E5C]">Your conversations</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setPickerOpen(open => !open)}
                        aria-expanded={pickerOpen}
                        className="shrink-0 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#174f3a] transition-colors shadow-[0_6px_16px_rgba(30,107,78,0.28)]"
                    >
                        <SquarePen className="w-4 h-4" />
                        New message
                    </button>
                </div>

                {/* New Message picker — pick anyone in your village to
                    start (or continue) a conversation. The modal
                    creates the conversation on first send. */}
                {pickerOpen && (
                    <div className="mb-6 bg-white rounded-[24px] border border-[#8BD7C7] shadow-[0_6px_20px_rgba(30,107,78,0.10)] p-4">
                        <div className="relative mb-3">
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[#1e6b4e] pointer-events-none" style={{ width: 18, height: 18 }} />
                            <input
                                type="search"
                                value={pickerQuery}
                                onChange={(e) => setPickerQuery(e.target.value)}
                                placeholder="Search your village..."
                                aria-label="Search your village"
                                className="w-full pr-4 py-2.5 rounded-full bg-white border border-[#8bd7c7] focus:border-[#1e6b4e] focus:outline-none text-sm text-[#2F3E34] placeholder:text-[#546E5C]/70"
                                style={{ paddingLeft: 44 }}
                            />
                        </div>
                        {(() => {
                            const q = pickerQuery.trim().toLowerCase();
                            const people = q
                                ? villageMembers.filter(m => `${m.first_name || ''} ${m.last_name || ''}`.toLowerCase().includes(q))
                                : villageMembers;
                            if (people.length === 0) {
                                return (
                                    <p className="text-sm text-[#546E5C] text-center py-4">
                                        {villageMembers.length === 0
                                            ? 'No connections yet — invite friends to your village first.'
                                            : `No one matches "${pickerQuery.trim()}".`}
                                    </p>
                                );
                            }
                            return (
                                <div className="max-h-80 overflow-y-auto">
                                    {people.map(m => {
                                        const name = memberLabel(m);
                                        const roleLabel = m.role === 'caregiver' ? 'Caregiver' : m.role === 'both' ? 'Parent & Caregiver' : m.role === 'family' ? 'Family' : 'Parent';
                                        return (
                                            <button
                                                key={m.id}
                                                type="button"
                                                onClick={() => { setPickerOpen(false); handleOpenMessage(m.id, name); }}
                                                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-[#e8f5f0] transition-colors text-left"
                                            >
                                                <div className="w-10 h-10 rounded-full shrink-0 overflow-hidden flex items-center justify-center" style={{ border: '2px solid #8BD7C7' }}>
                                                    {m.avatar_url ? (
                                                        <img src={m.avatar_url} alt={name} className="w-full h-full object-cover" />
                                                    ) : (
                                                        <div className="w-full h-full bg-[#d8f5e5] flex items-center justify-center">
                                                            <span className="text-sm font-bold text-[#1e6b4e]">{(m.first_name || '?').charAt(0)}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                <span className="flex-1 min-w-0">
                                                    <span className="block text-sm font-bold text-[#1e6b4e] truncate">{name}</span>
                                                    <span className="block text-xs text-[#546E5C]">{roleLabel}</span>
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            );
                        })()}
                    </div>
                )}

                {loading ? (
                    <div className="space-y-4">
                        {[1, 2, 3].map(i => (
                            <div key={i} className="h-24 bg-white/60 rounded-[24px] border border-[#8BD7C7]/50 animate-pulse" />
                        ))}
                    </div>
                ) : conversations.length === 0 ? (
                    <div className={`${PEACH_CARD_CLASS} p-8 text-center`}>
                        <p className="text-[#546E5C] font-medium">No conversations yet.</p>
                        <p className="text-sm text-[#546E5C] mt-1 mb-5">Start one with someone in your village.</p>
                        <button
                            type="button"
                            onClick={() => setPickerOpen(true)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#174f3a] transition-colors"
                        >
                            <SquarePen className="w-4 h-4" />
                            New message
                        </button>
                    </div>
                ) : (
                    <div className="grid gap-3">
                        {conversations.map(conv => {
                            const initial = conv.otherName?.charAt(0) || '?';
                            const date = new Date(conv.updatedAt);
                            const now = new Date();
                            const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
                            const timeStr = diffDays === 0
                                ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                : diffDays === 1
                                    ? 'Yesterday'
                                    : diffDays < 7
                                        ? date.toLocaleDateString('en-US', { weekday: 'short' })
                                        : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                            const hasUnread = conv.unreadCount > 0;

                            return (
                                <button
                                    key={conv.id}
                                    onClick={() => handleOpenMessage(conv.otherMemberId, conv.otherName)}
                                    className="w-full bg-white active:scale-[0.99] transition-all rounded-[24px] p-4 flex items-center gap-4 text-left shadow-[0_6px_20px_rgba(30,107,78,0.10)] group"
                                    style={{
                                        borderLeft: hasUnread ? '3px solid #F8C3B3' : '3px solid transparent',
                                        border: '1px solid #8BD7C7',
                                        borderLeftWidth: 3,
                                        borderLeftColor: hasUnread ? '#F8C3B3' : 'transparent',
                                    }}
                                    onMouseEnter={(e) => { e.currentTarget.style.boxShadow = '0 10px 32px rgba(30,107,78,0.14)'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.boxShadow = '0 6px 20px rgba(30,107,78,0.10)'; e.currentTarget.style.transform = 'translateY(0)'; }}
                                >
                                    {/* Avatar */}
                                    <div className="relative">
                                        {conv.otherAvatar ? (
                                            <img
                                                src={conv.otherAvatar}
                                                alt={conv.otherName}
                                                className="w-12 h-12 rounded-full object-cover border border-[#8BD7C7]"
                                            />
                                        ) : (
                                            <div className="w-12 h-12 rounded-full bg-[#e8f5f0] flex items-center justify-center border border-[#8BD7C7]">
                                                <span className="text-lg font-bold text-[#1e6b4e]">{initial}</span>
                                            </div>
                                        )}
                                        {conv.unreadCount > 0 && (
                                            <div className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-[#F8C3B3] rounded-full border-2 border-white" aria-label="Unread messages" />
                                        )}
                                    </div>

                                    {/* Content */}
                                    <div className="flex-1 min-w-0">
                                        <div className="flex justify-between items-baseline mb-1">
                                            <h3 className={`text-lg truncate ${hasUnread ? 'font-bold text-[#1e6b4e]' : 'font-semibold text-[#1E6B4E]'}`}>
                                                {conv.otherName}
                                            </h3>
                                            <span className={`text-xs whitespace-nowrap ${hasUnread ? 'text-[#1e6b4e] font-bold' : 'text-[#546E5C]'}`}>
                                                {timeStr}
                                            </span>
                                        </div>
                                        <p className={`text-sm truncate pr-4 ${hasUnread ? 'text-[#1E6B4E] font-semibold' : 'text-[#546E5C]'}`}>
                                            {conv.lastMessage}
                                        </p>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <MessageModal
                open={messageOpen}
                onOpenChange={(open) => {
                    setMessageOpen(open);
                    if (!open) {
                        setMessageRecipientId(null);
                        setMessageRecipientName('');
                        fetchInboxData();
                    }
                }}
                recipientId={messageRecipientId}
                recipientName={messageRecipientName}
                currentUserId={effectiveUserId}
            />
        </div>
    );
}
