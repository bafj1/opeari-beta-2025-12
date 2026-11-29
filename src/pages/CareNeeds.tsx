import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useViewer } from '../hooks/useViewer';
import { useCareNeeds } from '../hooks/useCareNeeds';
import { CareNeedCard } from '../components/care-needs/CareNeedCard';
import { CareNeedForm } from '../components/care-needs/CareNeedForm';
import { supabase } from '../lib/supabase';
import { Plus, Calendar } from 'lucide-react';
import type { CareNeed } from '../types/careNeed';

export default function CareNeedsPage() {
    const { viewer } = useViewer();
    const { careNeeds, isLoading, createCareNeed, updateCareNeed, deleteCareNeed } = useCareNeeds();
    const [showForm, setShowForm] = useState(false);
    const [editingNeed, setEditingNeed] = useState<CareNeed | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const location = useLocation();
    const [highlightId, setHighlightId] = useState<string | null>(null);

    // Shared with me (build #28): needs where I am the co-parent. The
    // creator keeps full control; I get the full posting read-only —
    // this is where the home screen's "Shared with you" card lands.
    const [sharedNeeds, setSharedNeeds] = useState<CareNeed[]>([]);
    const [sharedLoading, setSharedLoading] = useState(true);
    const myMemberId = viewer?.member?.id;
    useEffect(() => {
        if (!myMemberId) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('care_needs')
                .select('*')
                .eq('co_parent_member_id', myMemberId)
                .neq('member_id', myMemberId)
                .order('created_at', { ascending: false });
            if (!cancelled) {
                setSharedNeeds((data as CareNeed[]) || []);
                setSharedLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [myMemberId]);

    // Deep links from notifications land as /care-needs#need-<id>: scroll
    // the matching card into view and ring it so it is unmissable. The
    // target can be one of my own needs or one shared with me.
    useEffect(() => {
        const match = location.hash.match(/^#need-(.+)$/);
        if (!match || isLoading || sharedLoading) return;
        const id = match[1];
        setHighlightId(id);
        const t = setTimeout(() => {
            document.getElementById(`need-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 80);
        const clear = setTimeout(() => setHighlightId(null), 6000);
        return () => { clearTimeout(t); clearTimeout(clear); };
    }, [location.hash, isLoading, sharedLoading, careNeeds.length, sharedNeeds.length]);

    const effectiveUserId = viewer?.member?.id;

    const handleSave = async (data: Partial<CareNeed>) => {
        if (!effectiveUserId) return;
        try {
            if (editingNeed) {
                await updateCareNeed(editingNeed.id, data);
            } else {
                await createCareNeed({
                    ...data,
                    member_id: effectiveUserId,
                    is_active: true,
                    area_bucket: 'local',
                } as any);

                // Sync schedule to member if regular
                if (data.duration_type === 'regular' && data.days_needed?.length) {
                    await supabase
                        .from('members')
                        .update({
                            availability_days: data.days_needed,
                            schedule: {
                                days: data.days_needed,
                                start_time: data.start_time || '09:00',
                                end_time: data.end_time || '17:00',
                                flexible: false,
                            },
                        })
                        .eq('id', effectiveUserId);
                }
            }
            setShowForm(false);
            setEditingNeed(null);
        } catch (error) {
            console.error('Error saving care need:', error);
        }
    };

    // Real delete of the owner's care_needs row (owner-delete is permitted by
    // the care_needs RLS policies). Failures surface here instead of vanishing.
    const handleDelete = async (id: string) => {
        setDeleteError(null);
        try {
            await deleteCareNeed(id);
        } catch (error) {
            console.error('Error deleting care need:', error);
            setDeleteError('That care need could not be deleted. Please try again.');
        }
    };

    return (
        <>
            <div className="min-h-screen bg-[#f0faf4]" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                <div className="max-w-3xl mx-auto px-4 py-8" style={{ paddingTop: '100px' }}>

                    {/* Page Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
                        <div>
                            <h1 className="text-2xl font-bold text-[#1e6b4e] mb-1">Upcoming childcare needs</h1>
                            <p className="text-sm text-[#546E5C]">
                                Your childcare needs, and the people you can send each one to.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setEditingNeed(null);
                                setShowForm(true);
                            }}
                            className="px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors flex items-center gap-2 shadow-sm self-start"
                        >
                            <Plus className="w-4 h-4" />
                            Add a childcare need
                        </button>
                    </div>

                    {deleteError && (
                        <p
                            role="alert"
                            className="mb-4 text-sm rounded-xl px-4 py-3"
                            style={{ backgroundColor: '#FDECEA', color: '#B3261E' }}
                        >
                            {deleteError}
                        </p>
                    )}

                    {/* Care Needs List — filled needs (booking made
                        and completed) part into their own quiet section
                        below the live ones (build #22): they're done,
                        not "upcoming", and not expired either. */}
                    {isLoading ? (
                        <div className="space-y-4">
                            {[1, 2].map(i => (
                                <div key={i} className="animate-pulse bg-white rounded-[20px] h-32 border border-gray-100" />
                            ))}
                        </div>
                    ) : careNeeds.length > 0 ? (
                        <>
                            <div className="space-y-4">
                                {careNeeds.filter(n => n.status !== 'filled').map(need => (
                                    <div
                                        key={need.id}
                                        id={`need-${need.id}`}
                                        className="scroll-mt-32 rounded-[20px] transition-shadow duration-500"
                                        style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                    >
                                        <CareNeedCard
                                            careNeed={need}
                                            onEdit={(need) => {
                                                setEditingNeed(need);
                                                setShowForm(true);
                                            }}
                                            onDelete={handleDelete}
                                        />
                                    </div>
                                ))}
                            </div>
                            {careNeeds.some(n => n.status === 'filled') && (
                                <>
                                    <h2 className="text-base font-bold text-[#546E5C] mt-10 mb-4">Filled requests</h2>
                                    <div className="space-y-4" style={{ opacity: 0.85 }}>
                                        {careNeeds.filter(n => n.status === 'filled').map(need => (
                                            <div
                                                key={need.id}
                                                id={`need-${need.id}`}
                                                className="scroll-mt-32 rounded-[20px] transition-shadow duration-500"
                                                style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                            >
                                                <CareNeedCard
                                                    careNeed={need}
                                                    onEdit={(need) => {
                                                        setEditingNeed(need);
                                                        setShowForm(true);
                                                    }}
                                                    onDelete={handleDelete}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </>
                    ) : sharedLoading || sharedNeeds.length > 0 ? null : (
                        <div className="bg-white rounded-[20px] p-12 text-center border border-[#8bd7c7]/20 shadow-sm">
                            <div className="w-16 h-16 rounded-full bg-[#d8f5e5] flex items-center justify-center mx-auto mb-4">
                                <Calendar className="w-8 h-8 text-[#1e6b4e]" />
                            </div>
                            <h2 className="font-semibold text-[#1e6b4e] mb-2 text-lg">No care needs yet</h2>
                            <p className="text-sm text-[#546E5C] mb-6 max-w-md mx-auto">
                                Add your first childcare need, then send it to a sitter or a friend from your village.
                            </p>
                            <button
                                type="button"
                                onClick={() => setShowForm(true)}
                                className="px-6 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors"
                            >
                                Add a childcare need
                            </button>
                        </div>
                    )}

                    {/* Shared with me (build #28): the full posting,
                        read-only. Editing, sending and cancelling stay
                        with the person who created the request. */}
                    {!sharedLoading && sharedNeeds.length > 0 && (
                        <div className="mt-10">
                            <h2 className="text-base font-bold text-[#1e6b4e] mb-1">Shared with you</h2>
                            <p className="text-sm text-[#546E5C] mb-4">
                                Requests your family shared with you. You can see everything about them here — changes stay with the person who created the request.
                            </p>
                            <div className="space-y-4">
                                {sharedNeeds.map(need => (
                                    <div
                                        key={need.id}
                                        id={`need-${need.id}`}
                                        className="scroll-mt-32 rounded-[20px] transition-shadow duration-500"
                                        style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                    >
                                        <CareNeedCard careNeed={need} readOnly />
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Care Need Form Modal */}
            {showForm && (
                <CareNeedForm
                    careNeed={editingNeed}
                    onClose={() => {
                        setShowForm(false);
                        setEditingNeed(null);
                    }}
                    onSave={handleSave}
                />
            )}
        </>
    );
}
