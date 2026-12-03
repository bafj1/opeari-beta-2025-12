import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../../lib/supabase';
import { X, Send, Loader2 } from 'lucide-react';
import { maskContactInfo, containsContactInfo } from '../../../lib/contactMasking';
import ModalShell from '../../common/ModalShell';

interface MessageModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    recipientId: string | null;
    recipientName: string;
    currentUserId: string | null | undefined;
}

interface Message {
    id: string;
    content: string;
    sender_id: string;
    created_at: string;
    edited_at?: string;
}

export default function MessageModal({
    open,
    onOpenChange,
    recipientId,
    recipientName,
    currentUserId
}: MessageModalProps) {
    const [messages, setMessages] = useState<Message[]>([]);
    const [newMessage, setNewMessage] = useState('');
    const [loading, setLoading] = useState(false);
    const [sending, setSending] = useState(false);
    const [conversationId, setConversationId] = useState<string | null>(null);
    const [hoveredMessageId, setHoveredMessageId] = useState<string | null>(null);
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editText, setEditText] = useState('');
    // Build #5: soft nudge when the draft contains a phone/email.
    const [nudgeDismissed, setNudgeDismissed] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    // Find or create conversation when modal opens
    useEffect(() => {
        if (!open || !recipientId || !currentUserId) {
            setMessages([]);
            setConversationId(null);
            return;
        }

        async function findOrCreateConversation() {
            setLoading(true);

            try {
                // Try to find existing conversation
                // We need to check both directions (p1=me, p2=them OR p1=them, p2=me)
                const { data: existing } = await supabase
                    .from('conversations')
                    .select('id')
                    .or(`and(participant_1.eq.${currentUserId},participant_2.eq.${recipientId}),and(participant_1.eq.${recipientId},participant_2.eq.${currentUserId})`)
                    .single();

                if (existing) {
                    setConversationId(existing.id);
                    await loadMessages(existing.id);
                } else {
                    // Create new conversation
                    // For consistency, maybe order UUIDs? Or just rely on RLS allowing insertion if involved.
                    // Let's just insert with p1=me
                    const { data: newConvo, error } = await supabase
                        .from('conversations')
                        .insert({
                            participant_1: currentUserId,
                            participant_2: recipientId
                        })
                        .select('id')
                        .single();

                    if (error) throw error;
                    setConversationId(newConvo.id);
                    setMessages([]);
                }
            } catch (error) {
                console.error('Error with conversation:', error);
            } finally {
                setLoading(false);
            }
        }

        findOrCreateConversation();
    }, [open, recipientId, currentUserId]);

    // Load messages for a conversation
    async function loadMessages(convId: string) {
        const { data, error } = await supabase
            .from('messages')
            .select('id, content, sender_id, created_at, edited_at')
            .eq('conversation_id', convId)
            .order('created_at', { ascending: true });

        if (error) {
            console.error('Error loading messages:', error);
            return;
        }

        setMessages(data || []);

        // Opening the conversation marks the other person's messages read.
        // (This write needs the messages UPDATE policy — added in migration
        // 20261128000300; without it the update was silently RLS-denied and
        // the unread badges never cleared.)
        if (currentUserId) {
            await supabase
                .from('messages')
                .update({ read_at: new Date().toISOString() })
                .eq('conversation_id', convId)
                .neq('sender_id', currentUserId)
                .is('read_at', null);
        }
    }

    // Scroll to bottom when messages change
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    // Send message
    const handleSend = async () => {
        if (!newMessage.trim() || !conversationId || !currentUserId || sending) return;

        setSending(true);
        const messageContent = newMessage.trim();
        setNewMessage('');
        setNudgeDismissed(false);

        try {
            const { data, error } = await supabase
                .from('messages')
                .insert({
                    conversation_id: conversationId,
                    sender_id: currentUserId,
                    content: messageContent
                })
                .select('id, content, sender_id, created_at, edited_at')
                .single();

            if (error) throw error;

            // Add to local state
            setMessages(prev => [...prev, data]);

            // Update conversation updated_at (handled by trigger ideally, but robust to do via client if needed - though trigger is better)
            /* 
            await supabase
                .from('conversations')
                .update({ updated_at: new Date().toISOString() })
                .eq('id', conversationId);
            */

        } catch (error) {
            console.error('Error sending message:', error);
            setNewMessage(messageContent); // Restore message on error
        } finally {
            setSending(false);
        }
    };

    // Handle Enter key
    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    if (!open) return null;

    // Edit handler
    const handleEditMessage = async (messageId: string, newContent: string) => {
        if (!newContent.trim() || !currentUserId) return;
        const { error } = await supabase
            .from('messages')
            .update({ content: newContent.trim(), edited_at: new Date().toISOString() })
            .eq('id', messageId)
            .eq('sender_id', currentUserId);

        if (!error) {
            setMessages(prev => prev.map(m =>
                m.id === messageId ? { ...m, content: newContent.trim(), edited_at: new Date().toISOString() } : m
            ));
            setEditingMessageId(null);
        }
    };

    // Delete handler
    const handleDeleteMessage = async (messageId: string) => {
        if (!currentUserId) return;
        const { error } = await supabase
            .from('messages')
            .delete()
            .eq('id', messageId)
            .eq('sender_id', currentUserId);

        if (!error) {
            setMessages(prev => prev.filter(m => m.id !== messageId));
        }
    };

    const handleBackdropClick = (e: React.MouseEvent) => {
        if (e.target === e.currentTarget) {
            onOpenChange(false);
        }
    };

    const formatTime = (dateString: string) => {
        const date = new Date(dateString);
        return date.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });
    };

    const formatDate = (dateString: string) => {
        const date = new Date(dateString);
        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);

        if (date.toDateString() === today.toDateString()) {
            return 'Today';
        } else if (date.toDateString() === yesterday.toDateString()) {
            return 'Yesterday';
        } else {
            return date.toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric'
            });
        }
    };

    return (
        <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={handleBackdropClick}
        >
            {/* A11Y-F1: ModalShell gives the card dialog semantics,
                focus trap and Escape-to-close. While a message is
                being edited, Escape keeps its existing job (exit
                editing) and does not close the modal. */}
            <ModalShell
                labelledBy="message-modal-title"
                onEscape={() => { if (editingMessageId) return false; onOpenChange(false); }}
                className="bg-white rounded-[24px] border border-[#8BD7C7] shadow-[0_16px_40px_rgba(30,107,78,0.20)] flex flex-col"
                style={{ width: '90%', maxWidth: 600, height: '80vh', maxHeight: 700 }}
            >
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8F5F0]">
                    <div>
                        <h2 id="message-modal-title" className="text-lg font-bold text-[#1e6b4e]">
                            <a
                                href={`/member/${recipientId}`}
                                style={{ color: '#1E6B4E', fontWeight: 700, textDecoration: 'none', fontFamily: 'Comfortaa, cursive' }}
                                onClick={(e) => { e.stopPropagation(); onOpenChange(false); }}
                            >
                                {recipientName}
                            </a>
                        </h2>
                        <p className="text-xs text-[#546E5C]">
                            {loading ? 'Loading...' : 'Direct Message'}
                        </p>
                    </div>
                    <button
                        onClick={() => onOpenChange(false)}
                        className="text-[#546E5C] hover:text-[#1e6b4e] transition-colors"
                        aria-label="Close"
                    >
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {/* Messages Area */}
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {loading ? (
                        <div className="flex items-center justify-center h-full">
                            <Loader2 className="w-6 h-6 text-[#1e6b4e] animate-spin" />
                        </div>
                    ) : messages.length === 0 ? (
                        <div className="flex items-center justify-center h-full text-center">
                            <div>
                                <p className="text-[#546E5C] mb-1">No messages yet</p>
                                <p className="text-xs text-[#546E5C]">
                                    Start the conversation with {recipientName}
                                </p>
                            </div>
                        </div>
                    ) : (
                        <>
                            {messages.map((message, index) => {
                                const isMe = message.sender_id === currentUserId;
                                const showDate = index === 0 ||
                                    formatDate(messages[index - 1].created_at) !== formatDate(message.created_at);

                                return (
                                    <div key={message.id}>
                                        {showDate && (
                                            <div className="text-center my-4">
                                                <span className="text-xs text-[#546E5C] bg-[#e8f5f0] px-3 py-1 rounded-full">
                                                    {formatDate(message.created_at)}
                                                </span>
                                            </div>
                                        )}
                                        {isMe ? (
                                            <div
                                                onMouseEnter={() => setHoveredMessageId(message.id)}
                                                onMouseLeave={() => setHoveredMessageId(null)}
                                                style={{ position: 'relative', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}
                                            >
                                                {hoveredMessageId === message.id && editingMessageId !== message.id && (
                                                    <div style={{ display: 'flex', gap: 4 }}>
                                                        <button
                                                            onClick={() => { setEditingMessageId(message.id); setEditText(message.content); }}
                                                            style={{ width: 28, height: 28, borderRadius: '50%', border: 'none', background: '#e8f5f0', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                                                            title="Edit"
                                                        >
                                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7f76" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                                                                <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                                                            </svg>
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteMessage(message.id)}
                                                            style={{ width: 28, height: 28, borderRadius: '50%', border: 'none', background: '#e8f5f0', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                                                            title="Delete"
                                                        >
                                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7f76" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                <polyline points="3 6 5 6 21 6" />
                                                                <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                                                            </svg>
                                                        </button>
                                                    </div>
                                                )}
                                                {editingMessageId === message.id ? (
                                                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                                        <input
                                                            value={editText}
                                                            onChange={(e) => setEditText(e.target.value)}
                                                            onKeyDown={(e) => { if (e.key === 'Enter') handleEditMessage(message.id, editText); if (e.key === 'Escape') setEditingMessageId(null); }}
                                                            autoFocus
                                                            style={{ padding: '8px 12px', borderRadius: 16, border: '1px solid #8bd7c7', fontFamily: 'Comfortaa, cursive', fontSize: 13, outline: 'none', minWidth: 200 }}
                                                        />
                                                        <button onClick={() => handleEditMessage(message.id, editText)}
                                                            style={{ padding: '6px 12px', borderRadius: 12, background: '#1E6B4E', color: '#fff', border: 'none', fontFamily: 'Comfortaa, cursive', fontSize: 12, cursor: 'pointer' }}>
                                                            Save
                                                        </button>
                                                        <button onClick={() => setEditingMessageId(null)}
                                                            style={{ padding: '6px 12px', borderRadius: 12, background: 'none', border: '1px solid #8bd7c7', color: '#546E5C', fontFamily: 'Comfortaa, cursive', fontSize: 12, cursor: 'pointer' }}>
                                                            Cancel
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="max-w-[80%] px-4 py-2.5 rounded-[18px] bg-[#1e6b4e] text-white rounded-br-[4px]">
                                                        <p className="text-sm whitespace-pre-wrap">
                                                            {message.content}
                                                            {message.edited_at && (
                                                                <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.6)', marginLeft: 6 }}>(edited)</span>
                                                            )}
                                                        </p>
                                                        <p className="text-[10px] mt-1 text-white/70">
                                                            {formatTime(message.created_at)}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="flex justify-start">
                                                <div className="max-w-[80%] px-4 py-2.5 rounded-[18px] bg-[#e8f5f0] text-[#1e6b4e] rounded-bl-[4px]">
                                                    <p className="text-sm whitespace-pre-wrap">{maskContactInfo(message.content)}</p>
                                                    <p className="text-[10px] mt-1 text-[#546E5C]">
                                                        {formatTime(message.created_at)}
                                                    </p>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            <div ref={messagesEndRef} />
                        </>
                    )}
                </div>

                {/* Input Area */}
                <div className="p-4 border-t border-[#E8F5F0]">
                    {/* Build #5: soft nudge — never blocks the send. */}
                    {containsContactInfo(newMessage) && !nudgeDismissed && (
                        <div style={{ marginBottom: 10, display: 'flex', alignItems: 'flex-start', gap: 8, borderRadius: 12, background: '#FFF6F0', border: '1px solid #F8C3B3', padding: '8px 12px' }}>
                            <p style={{ flex: 1, fontSize: 13, lineHeight: 1.5, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: 0 }}>
                                Sharing a number? Opeari keeps numbers private — on the day of care you can share yours with one tap.
                            </p>
                            <button
                                type="button"
                                aria-label="Dismiss"
                                onClick={() => setNudgeDismissed(true)}
                                style={{ background: 'none', border: 'none', color: '#9A4A2F', fontWeight: 700, cursor: 'pointer', padding: '0 2px', lineHeight: 1 }}
                            >
                                ×
                            </button>
                        </div>
                    )}
                    <div className="flex items-end gap-2">
                        <textarea
                            value={newMessage}
                            onChange={(e) => {
                                setNewMessage(e.target.value);
                                if (!e.target.value) setNudgeDismissed(false);
                            }}
                            onKeyDown={handleKeyDown}
                            placeholder="Type a message..."
                            className="flex-1 px-4 py-2.5 rounded-full border border-[#8BD7C7] bg-[#e8f5f0] focus:border-[#1e6b4e] focus:bg-white focus:outline-none text-sm resize-none max-h-24"
                            rows={1}
                            disabled={loading || sending}
                        />
                        <button
                            onClick={handleSend}
                            disabled={!newMessage.trim() || loading || sending}
                            className="p-2.5 rounded-full bg-[#1e6b4e] text-white hover:bg-[#155a3e] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {sending ? (
                                <Loader2 className="w-5 h-5 animate-spin" />
                            ) : (
                                <Send className="w-5 h-5" />
                            )}
                        </button>
                    </div>
                </div>
            </ModalShell>
        </div>
    );
}
