import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useViewer } from '../hooks/useViewer';
import { useCareNeeds } from '../hooks/useCareNeeds';
import { CareNeedCard } from '../components/care-needs/CareNeedCard';
import { CareNeedForm } from '../components/care-needs/CareNeedForm';
import { supabase } from '../lib/supabase';
import {
    accessLevelEmailLine,
    childrenNamesOnly,
    coParentAccessOf,
    describeNeedSchedule,
    memberLabel,
    type CoParentAccess,
} from '../lib/sitHelpers';
import { sendCareEventEmail } from '../lib/notifications';
import { offerHouseholdInvite } from '../lib/household';
import { Plus } from 'lucide-react';
import type { CareNeed } from '../types/careNeed';
import { EmptyPear, HOME_PAGE_BACKGROUND, PEACH_CARD_CLASS, SectionHeading } from '../components/Dashboard/homeChrome';

export default function CareNeedsPage() {
    const { viewer } = useViewer();
    const { careNeeds, isLoading, createCareNeed, updateCareNeed, deleteCareNeed, archiveCareNeed, refetch } = useCareNeeds();
    const [showForm, setShowForm] = useState(false);
    const [editingNeed, setEditingNeed] = useState<CareNeed | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const location = useLocation();
    const [highlightId, setHighlightId] = useState<string | null>(null);

    // Shared with me (build #28): needs where I am the co-parent.
    // Build #29: what I can do with each one is the creator's chosen
    // level on the row — 'view' is the full posting read-only (where
    // the home screen's "Shared with you" card lands), 'edit' adds
    // the detail editor and sends, 'full' adds cancel.
    const [sharedNeeds, setSharedNeeds] = useState<CareNeed[]>([]);
    const [sharedLoading, setSharedLoading] = useState(true);
    const myMemberId = viewer?.member?.id;
    const refreshShared = useCallback(async () => {
        if (!myMemberId) return;
        const { data } = await supabase
            .from('care_needs')
            .select('*')
            .eq('co_parent_member_id', myMemberId)
            .neq('member_id', myMemberId)
            .order('created_at', { ascending: false });
        // Archived needs (wave 1) leave the shared list too.
        setSharedNeeds(((data as CareNeed[]) || []).filter(n => n.status !== 'archived'));
        setSharedLoading(false);
    }, [myMemberId]);
    useEffect(() => { refreshShared(); }, [refreshShared]);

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

    // Build #10 (round 4, F3): a share made HERE — from the editor,
    // on create or when the shared-with person changes — reaches the
    // new co-parent the same way the PlanSit and care-page shares
    // do: an in-app notice AND the care_shared email with the access
    // sentence. Until now this path wrote the row and told no one,
    // so a co-parent added from the editor learned about the share
    // only if they happened to open the app. (A LEVEL change for the
    // same person already notifies via the build #29 trigger, and
    // removing a share stays silent, as everywhere else.)
    const notifyNewCoParent = async (need: CareNeed, coParentId: string) => {
        if (!effectiveUserId || coParentId === effectiveUserId) return;
        const senderName = viewer?.member ? memberLabel(viewer.member) : 'A member';
        const names = childrenNamesOnly(need) || 'the children';
        const when = describeNeedSchedule(need);
        try {
            await supabase.from('notifications').insert({
                user_id: coParentId,
                type: 'village_update',
                title: 'Childcare shared with you',
                body: `${senderName} shared the care for ${names} with you — ${when}.`,
                from_user_id: effectiveUserId,
                care_need_id: need.id,
                link: `/care-needs#need-${need.id}`,
            });
        } catch (err) {
            console.error('Error notifying new co-parent:', err);
        }
        void (async () => {
            try {
                const offer = await offerHouseholdInvite(coParentId);
                await sendCareEventEmail({
                    recipientId: coParentId,
                    kind: 'care_shared',
                    senderName,
                    detailText: `${senderName} shared the care for ${names} with you — ${when}.`,
                    needId: need.id,
                    accessText: accessLevelEmailLine(coParentAccessOf(need)),
                    householdName: offer?.householdName ?? null,
                });
            } catch { /* the share already landed; email is a courtesy copy */ }
        })();
    };

    const handleSave = async (data: Partial<CareNeed>) => {
        if (!effectiveUserId) return;
        try {
            if (editingNeed) {
                const editingShared = editingNeed.member_id !== effectiveUserId;
                await updateCareNeed(editingNeed.id, data);
                // A shared need lives in the shared list, not in
                // useCareNeeds' own-needs state — refresh that list.
                if (editingShared) await refreshShared();
                // Build #10 (F3): the shared-with PERSON changed —
                // the new co-parent hears about it (in-app + email).
                if (!editingShared
                    && data.co_parent_member_id
                    && data.co_parent_member_id !== editingNeed.co_parent_member_id) {
                    await notifyNewCoParent(
                        { ...editingNeed, ...data } as CareNeed,
                        data.co_parent_member_id,
                    );
                }
            } else {
                const created = await createCareNeed({
                    ...data,
                    member_id: effectiveUserId,
                    is_active: true,
                    area_bucket: 'local',
                } as any);
                // Build #10 (F3): a need created from this page with
                // a share reaches its co-parent too.
                if (created?.co_parent_member_id) {
                    await notifyNewCoParent(created as CareNeed, created.co_parent_member_id);
                }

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

    // A 'full'-access co-parent cancelling a shared request: same
    // delete, then the shared list refreshes (the row is gone).
    const handleDeleteShared = async (id: string) => {
        await handleDelete(id);
        await refreshShared();
    };

    // Wave 1: archiving a booked need (the card offers Archive
    // instead of Delete whenever a booking exists). Errors propagate
    // to the card's confirm panel, which shows them in place.
    const handleArchive = async (id: string) => {
        await archiveCareNeed(id);
    };

    const handleArchiveShared = async (id: string) => {
        await archiveCareNeed(id);
        await refreshShared();
    };

    // The creator changed a share's level from the card — refetch so
    // this page's copy of the row carries the new level too (the card
    // already shows it from its own state).
    const handleShareAccessChange = (_needId: string, _level: CoParentAccess) => {
        refetch();
    };

    return (
        <>
            <div className="min-h-screen" style={{ fontFamily: 'Comfortaa, sans-serif', background: HOME_PAGE_BACKGROUND }}>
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
                            className="px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors flex items-center gap-2 shadow-[0_6px_16px_rgba(30,107,78,0.28)] self-start"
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
                                <div key={i} className="animate-pulse bg-white rounded-[24px] h-32 border border-[#8BD7C7]" />
                            ))}
                        </div>
                    ) : careNeeds.length > 0 ? (
                        <>
                            <div className="space-y-4">
                                {careNeeds.filter(n => n.status !== 'filled').map(need => (
                                    <div
                                        key={need.id}
                                        id={`need-${need.id}`}
                                        className="scroll-mt-32 rounded-[24px] transition-shadow duration-500"
                                        style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                    >
                                        <CareNeedCard
                                            careNeed={need}
                                            onEdit={(need) => {
                                                setEditingNeed(need);
                                                setShowForm(true);
                                            }}
                                            onDelete={handleDelete}
                                            onArchive={handleArchive}
                                            onShareAccessChange={handleShareAccessChange}
                                        />
                                    </div>
                                ))}
                            </div>
                            {careNeeds.some(n => n.status === 'filled') && (
                                <>
                                    <div className="mt-10 mb-4"><SectionHeading>Filled requests</SectionHeading></div>
                                    <div className="space-y-4" style={{ opacity: 0.85 }}>
                                        {careNeeds.filter(n => n.status === 'filled').map(need => (
                                            <div
                                                key={need.id}
                                                id={`need-${need.id}`}
                                                className="scroll-mt-32 rounded-[24px] transition-shadow duration-500"
                                                style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                            >
                                                <CareNeedCard
                                                    careNeed={need}
                                                    onEdit={(need) => {
                                                        setEditingNeed(need);
                                                        setShowForm(true);
                                                    }}
                                                    onDelete={handleDelete}
                                                    onArchive={handleArchive}
                                                    onShareAccessChange={handleShareAccessChange}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </>
                    ) : sharedLoading || sharedNeeds.length > 0 ? null : (
                        <div className={`${PEACH_CARD_CLASS} p-12 text-center`}>
                            <div className="flex justify-center mb-4">
                                <EmptyPear src="/opeari-match.webp" width={104} />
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

                    {/* Shared with me (build #28; levels build #29):
                        what I can do with each request is the level
                        its creator chose, shown on the card itself. */}
                    {!sharedLoading && sharedNeeds.length > 0 && (
                        <div className="mt-10">
                            <SectionHeading>Shared with you</SectionHeading>
                            <p className="text-sm text-[#546E5C] mb-4">
                                Requests your family shared with you. Each card shows what that share lets you do.
                            </p>
                            <div className="space-y-4">
                                {sharedNeeds.map(need => {
                                    const level = coParentAccessOf(need);
                                    return (
                                        <div
                                            key={need.id}
                                            id={`need-${need.id}`}
                                            className="scroll-mt-32 rounded-[24px] transition-shadow duration-500"
                                            style={highlightId === need.id ? { boxShadow: '0 0 0 3px #F8C3B3, 0 8px 24px rgba(30,107,78,0.12)' } : undefined}
                                        >
                                            <CareNeedCard
                                                careNeed={need}
                                                accessLevel={level}
                                                onEdit={level === 'edit' || level === 'full' ? (n) => {
                                                    setEditingNeed(n);
                                                    setShowForm(true);
                                                } : undefined}
                                                onDelete={level === 'full' ? handleDeleteShared : undefined}
                                                onArchive={level === 'full' ? handleArchiveShared : undefined}
                                            />
                                        </div>
                                    );
                                })}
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
