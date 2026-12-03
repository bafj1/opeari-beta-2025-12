import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { memberLabel } from '../../../lib/sitHelpers';
import { X } from 'lucide-react';
import ModalShell from '../../common/ModalShell';

// Header search — searches the signed-in member's own connections by
// name and opens the person's profile. (The previous version searched
// ALL members filtered by onboarding_complete + privacy_appear_in_search
// — flags most real members don't have set, so it found nobody — and
// its result click only logged to the console instead of navigating.)
export default function SearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
    const navigate = useNavigate();
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<any[]>([]);
    const [searching, setSearching] = useState(false);
    const [searched, setSearched] = useState(false);

    const handleSearch = async () => {
        const q = query.trim().toLowerCase();
        if (!q) return;

        setSearching(true);
        setSearched(false);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) { setResults([]); return; }

            const { data: conns } = await supabase
                .from('connections')
                .select('requester_id, recipient_id')
                .eq('status', 'accepted')
                .or(`requester_id.eq.${user.id},recipient_id.eq.${user.id}`);
            const otherIds = Array.from(new Set(
                (conns || []).map(c => (c.requester_id === user.id ? c.recipient_id : c.requester_id))
            ));
            if (otherIds.length === 0) { setResults([]); return; }

            const { data } = await supabase
                .from('members_connected')
                .select('id, first_name, last_name, avatar_url, role, neighborhood')
                .in('id', otherIds)
                // Test accounts never surface to real members (build #22).
                .eq('is_test', false)
                .or(`first_name.ilike.%${query.trim()}%,last_name.ilike.%${query.trim()}%`)
                .limit(10);

            setResults(data || []);
        } catch (error) {
            console.error('Search error:', error);
            setResults([]);
        } finally {
            setSearching(false);
            setSearched(true);
        }
    };

    useEffect(() => {
        if (!open) {
            setQuery('');
            setResults([]);
            setSearched(false);
        }
    }, [open ]);

    if (!open) return null;

    const roleText = (role: string) =>
        role === 'caregiver' ? 'Caregiver' : role === 'both' ? 'Parent & Caregiver' : role === 'family' ? 'Family' : 'Parent';

    return (
        <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-start justify-center pt-20 p-4"
            onClick={(e) => e.target === e.currentTarget && onClose()}
        >
            {/* A11Y-F1: dialog semantics + focus trap + Escape via
                ModalShell; initial focus stays with the input's
                existing autoFocus. */}
            <ModalShell label="Search your village by name" onEscape={onClose} initialFocus="none" className="bg-white rounded-[20px] max-w-lg w-full p-6">
                <div className="flex items-center gap-3 mb-4">
                    <div className="flex-1 relative">
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                            placeholder="Search your village by name..."
                            aria-label="Search your village by name"
                            className="w-full px-4 py-3 rounded-[15px] border border-[#8BD7C7] focus:border-[#1e6b4e] focus:outline-none text-sm"
                            autoFocus
                        />
                    </div>
                    <button
                        onClick={onClose}
                        className="text-[#546E5C] hover:text-[#1e6b4e]"
                        aria-label="Close search"
                    >
                        <X className="w-6 h-6" />
                    </button>
                </div>

                {/* Results */}
                <div className="max-h-80 overflow-y-auto">
                    {searching ? (
                        <div className="text-center py-8 text-[#546E5C]">Searching...</div>
                    ) : results.length > 0 ? (
                        <div className="space-y-2">
                            {results.map(member => (
                                <button
                                    key={member.id}
                                    className="w-full flex items-center gap-3 p-3 rounded-[12px] hover:bg-[#d8f5e5]/50 transition-all text-left"
                                    onClick={() => {
                                        onClose();
                                        navigate(`/member/${member.id}`);
                                    }}
                                >
                                    {member.avatar_url ? (
                                        <img
                                            src={member.avatar_url}
                                            alt=""
                                            className="w-10 h-10 rounded-full object-cover"
                                            style={{ border: '2px solid #8BD7C7' }}
                                        />
                                    ) : (
                                        <span className="w-10 h-10 rounded-full bg-[#d8f5e5] text-[#1E6B4E] flex items-center justify-center font-bold text-[15px] shrink-0">
                                            {(member.first_name || '?').charAt(0)}
                                        </span>
                                    )}
                                    <div>
                                        <p className="font-semibold text-[#1e6b4e]">
                                            {memberLabel(member)}
                                        </p>
                                        <p className="text-xs text-[#546E5C]">
                                            {roleText(member.role)}{member.neighborhood ? ` • ${member.neighborhood}` : ''}
                                        </p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    ) : searched ? (
                        <div className="text-center py-8 text-[#546E5C]">
                            No one in your village matches &quot;{query}&quot;
                        </div>
                    ) : (
                        <div className="text-center py-8 text-[#546E5C] text-sm">
                            Search the people in your village by name
                        </div>
                    )}
                </div>
            </ModalShell>
        </div>
    );
}
