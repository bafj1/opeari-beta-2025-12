import { useState, useEffect } from 'react';
import { Star, Users, Award, Send, Eye, EyeOff } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { memberLabel } from '../../lib/sitHelpers';
import { sendCareEventEmail } from '../../lib/notifications';

export default function ReviewsPanel() {
    const { viewer } = useViewer();
    const [endorsements, setEndorsements] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [stats, setStats] = useState({ count: 0, avgRating: 0 });

    // Request an endorsement: pick one of your connections; they get a
    // notification whose link opens your profile with the endorsement
    // form ready. (There was previously no request UI at all — the
    // profile's "Request an endorsement" link landed here on a
    // read-only list and nothing could ever be sent.)
    const [connections, setConnections] = useState<any[]>([]);
    const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());
    const [requestingId, setRequestingId] = useState<string | null>(null);
    const [togglingId, setTogglingId] = useState<string | null>(null);

    useEffect(() => {
        const myId = viewer?.member?.id;
        if (!myId) return;
        (async () => {
            const { data: conns } = await supabase
                .from('connections')
                .select('requester_id, recipient_id')
                .eq('status', 'accepted')
                .or(`requester_id.eq.${myId},recipient_id.eq.${myId}`);
            const otherIds = Array.from(new Set(
                (conns || []).map(c => (c.requester_id === myId ? c.recipient_id : c.requester_id))
            ));
            if (otherIds.length > 0) {
                const { data: members } = await supabase
                    .from('members_connected')
                    .select('id, first_name, last_name, avatar_url, role')
                    .in('id', otherIds)
                    .order('first_name');
                setConnections(members || []);
            }
            const { data: sent } = await supabase
                .from('notifications')
                .select('user_id')
                .eq('from_user_id', myId)
                .eq('link', `/member/${myId}?endorse=1`);
            setRequestedIds(new Set((sent || []).map(n => n.user_id)));
        })();
    }, [viewer?.member?.id]);

    const requestEndorsement = async (person: any) => {
        const myId = viewer?.member?.id;
        if (!myId || requestingId) return;
        setRequestingId(person.id);
        try {
            const myName = memberLabel(viewer?.member as any);
            const { error } = await supabase.from('notifications').insert({
                user_id: person.id,
                type: 'mention',
                title: 'Endorsement request',
                body: `${myName} asked you to endorse them on Opeari. Tap to write it — it takes a minute.`,
                from_user_id: myId,
                link: `/member/${myId}?endorse=1`,
            });
            if (!error) {
                setRequestedIds(prev => new Set(prev).add(person.id));
                // Round 3: the request also goes out by email (Resend),
                // not just the in-app note. Fire-and-forget — the
                // requester's member id rides in the sitId param so the
                // email CTA can deep-link to their profile's form.
                void sendCareEventEmail({
                    recipientId: person.id,
                    kind: 'endorsement_request',
                    senderName: myName,
                    sitId: myId,
                });
            }
        } finally {
            setRequestingId(null);
        }
    };

    // Hide / show an endorsement on your own profile. The data
    // layer already reserves this exact power to the recipient
    // (Wave 1's hide-only update guard); this is the control that
    // was missing. The writer is not notified either way.
    const toggleVisibility = async (endorsement: any) => {
        if (togglingId) return;
        setTogglingId(endorsement.id);
        try {
            const next = endorsement.is_visible === false;
            const { error } = await supabase
                .from('endorsements')
                .update({ is_visible: next })
                .eq('id', endorsement.id);
            if (error) {
                console.error('Error updating endorsement visibility:', error);
                return;
            }
            const updated = endorsements.map((e: any) =>
                e.id === endorsement.id ? { ...e, is_visible: next } : e
            );
            setEndorsements(updated);
            const visible = updated.filter((e: any) => e.is_visible !== false);
            const ratings = visible.filter((e: any) => e.rating).map((e: any) => e.rating as number);
            setStats({
                count: visible.length,
                avgRating: ratings.length > 0
                    ? Math.round((ratings.reduce((a: number, b: number) => a + b, 0) / ratings.length) * 10) / 10
                    : 0,
            });
        } finally {
            setTogglingId(null);
        }
    };

    useEffect(() => {
        if (!viewer?.user?.id) return;

        async function fetchEndorsements() {
            setLoading(true);
            try {
                // All of the member's endorsements, hidden ones
                // included — the hide control below has to be able
                // to bring one back. (The public profile only ever
                // shows the visible ones; stats count those.)
                const { data, error } = await supabase
                    .from('endorsements')
                    .select('*')
                    .eq('recipient_id', viewer?.user?.id)
                    .order('created_at', { ascending: false });

                if (error) {
                    // Table might not exist yet — handle gracefully
                    if (
                        error.code === '42P01' ||
                        error.code === 'PGRST204' ||
                        error.code === 'PGRST205' ||
                        error.message?.includes('does not exist') ||
                        error.message?.includes('not find the table') ||
                        error.message?.includes('relation') ||
                        error.message?.includes('schema cache')
                    ) {
                        console.warn('Endorsements table not yet created — showing empty state');
                        setEndorsements([]);
                    } else {
                        console.error('Error fetching endorsements:', error);
                    }
                } else if (data) {
                    setEndorsements(data);
                    const visible = data.filter((e: any) => e.is_visible !== false);
                    const ratings = visible.filter((e: any) => e.rating).map((e: any) => e.rating as number);
                    setStats({
                        count: visible.length,
                        avgRating: ratings.length > 0
                            ? Math.round((ratings.reduce((a: number, b: number) => a + b, 0) / ratings.length) * 10) / 10
                            : 0,
                    });
                }
            } catch (err) {
                // Network or other errors — fail silently
                console.error('Error fetching endorsements:', err);
                setEndorsements([]);
            } finally {
                setLoading(false);
            }
        }
        fetchEndorsements();
    }, [viewer?.user?.id]);

    const relationshipLabel = (rel: string) => {
        switch (rel) {
            case 'personal': return 'Used personally';
            case 'friend': return 'Friend recommended';
            case 'neighbor': return 'Neighbor';
            default: return 'Other';
        }
    };

    if (loading) {
        return <div className="text-sm text-[#546E5C] p-8 text-center">Loading endorsements...</div>;
    }

    return (
        <div className="space-y-6 max-w-3xl">
            {/* Ask for an endorsement */}
            <div className="bg-white rounded-2xl p-5 border border-[#8bd7c7]/10 shadow-sm">
                <h3 className="text-base font-bold text-[#1e6b4e] mb-1">Ask for an endorsement</h3>
                <p className="text-sm text-[#546E5C] mb-4">
                    Ask someone who has seen you care for children, or whose children you've cared for. Pick a connection and they will get a note — and an email — with a link to write yours.
                </p>
                {connections.length === 0 ? (
                    <p className="text-sm text-[#546E5C]">You need a connection first — endorsements come from your village.</p>
                ) : (
                    <div className="flex flex-col">
                        {connections.map((person, i) => (
                            <div
                                key={person.id}
                                className="flex items-center gap-3 py-2.5"
                                style={{ borderTop: i === 0 ? 'none' : '1px solid #E8F5F0' }}
                            >
                                {person.avatar_url ? (
                                    <img src={person.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover" style={{ border: '2px solid #8BD7C7' }} />
                                ) : (
                                    <span className="w-9 h-9 rounded-full bg-[#d8f5e5] text-[#1E6B4E] flex items-center justify-center font-bold text-sm shrink-0">
                                        {(person.first_name || '?').charAt(0)}
                                    </span>
                                )}
                                <p className="text-sm font-semibold text-[#2F3E34] flex-1">{memberLabel(person)}</p>
                                {requestedIds.has(person.id) ? (
                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-[#d8f5e5] text-[#1E6B4E]">Request sent</span>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={requestingId === person.id}
                                        onClick={() => requestEndorsement(person)}
                                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1E6B4E] text-white text-xs font-bold hover:bg-[#155a3e] transition-colors disabled:opacity-50"
                                    >
                                        <Send className="w-3 h-3" />
                                        {requestingId === person.id ? 'Sending…' : 'Request'}
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Stats Summary */}
            <div className="bg-white rounded-2xl p-5 border border-[#8bd7c7]/10 shadow-sm">
                <h3 className="text-base font-bold text-[#1e6b4e] mb-4">Your Reputation</h3>
                <div className="grid grid-cols-3 gap-4">
                    <div className="text-center p-4 bg-[#f0faf4] rounded-xl">
                        <Users className="w-5 h-5 text-[#1e6b4e] mx-auto mb-1" />
                        <p className="text-2xl font-bold text-[#1e6b4e]">{stats.count}</p>
                        <p className="text-xs text-[#546E5C]">Endorsements</p>
                    </div>
                    <div className="text-center p-4 bg-[#f0faf4] rounded-xl">
                        <Star className="w-5 h-5 text-amber-400 mx-auto mb-1" />
                        <p className="text-2xl font-bold text-[#1e6b4e]">
                            {stats.avgRating > 0 ? stats.avgRating : '—'}
                        </p>
                        <p className="text-xs text-[#546E5C]">Avg Rating</p>
                    </div>
                    <div className="text-center p-4 bg-[#f0faf4] rounded-xl">
                        <Award className="w-5 h-5 text-[#8bd7c7] mx-auto mb-1" />
                        <p className="text-2xl font-bold text-[#1e6b4e]">
                            {stats.count >= 3 ? 'Trusted' : stats.count >= 1 ? 'New' : '—'}
                        </p>
                        <p className="text-xs text-[#546E5C]">Status</p>
                    </div>
                </div>
            </div>

            {/* Endorsements List */}
            <div className="bg-white rounded-2xl p-5 border border-[#8bd7c7]/10 shadow-sm">
                <h3 className="text-base font-bold text-[#1e6b4e] mb-1">Endorsements from Your Village</h3>
                <p className="text-sm text-[#546E5C] mb-4">
                    These show on your profile. You can hide any of them — it comes off your profile right away, and the person who wrote it is not told.
                </p>

                {endorsements.length === 0 ? (
                    <div className="border-2 border-dashed border-[#8bd7c7]/30 rounded-xl p-6 text-center">
                        <Users className="w-8 h-8 text-[#8bd7c7] mx-auto mb-2" />
                        <p className="text-sm text-[#546E5C] mb-1">No endorsements yet</p>
                        <p className="text-xs text-[#546E5C]/70">
                            When families in your village refer or endorse you, their recommendations will appear here.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {endorsements.map((endorsement: any) => (
                            <div
                                key={endorsement.id}
                                className={`p-4 rounded-xl ${endorsement.is_visible === false
                                    ? 'bg-white border border-dashed border-[#8bd7c7]/50'
                                    : 'bg-[#f0faf4]'
                                    }`}
                            >
                                <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-full bg-[#1e6b4e] flex items-center justify-center">
                                            <span className="text-white text-xs font-bold">
                                                {endorsement.endorser_name?.charAt(0) || '?'}
                                            </span>
                                        </div>
                                        <div>
                                            <p className="text-sm font-semibold text-[#1e6b4e]">
                                                {endorsement.endorser_name || 'A village member'}
                                            </p>
                                            <p className="text-[10px] text-[#546E5C]">
                                                {relationshipLabel(endorsement.relationship)}
                                            </p>
                                        </div>
                                        {endorsement.is_visible === false && (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#8bd7c7]/25 text-[#1E6B4E]">
                                                Hidden
                                            </span>
                                        )}
                                    </div>
                                    {endorsement.rating && (
                                        <div className="flex items-center gap-0.5">
                                            {[1, 2, 3, 4, 5].map((star: number) => (
                                                <Star
                                                    key={star}
                                                    className={`w-3.5 h-3.5 ${star <= endorsement.rating
                                                        ? 'text-amber-400 fill-amber-400'
                                                        : 'text-gray-200'
                                                        }`}
                                                />
                                            ))}
                                        </div>
                                    )}
                                </div>
                                {endorsement.note && (
                                    <p className="text-sm text-[#546E5C] italic">
                                        &ldquo;{endorsement.note}&rdquo;
                                    </p>
                                )}
                                <div className="flex items-center justify-between mt-2">
                                    <p className="text-[10px] text-[#546E5C]/60">
                                        {new Date(endorsement.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                    </p>
                                    <button
                                        type="button"
                                        disabled={togglingId === endorsement.id}
                                        onClick={() => toggleVisibility(endorsement)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold text-[#1E6B4E] border border-[#8bd7c7]/60 hover:bg-[#f0faf4] transition-colors disabled:opacity-50"
                                    >
                                        {endorsement.is_visible === false ? (
                                            <>
                                                <Eye className="w-3 h-3" />
                                                {togglingId === endorsement.id ? 'Showing…' : 'Show on my profile'}
                                            </>
                                        ) : (
                                            <>
                                                <EyeOff className="w-3 h-3" />
                                                {togglingId === endorsement.id ? 'Hiding…' : 'Hide'}
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
