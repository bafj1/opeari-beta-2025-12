import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

// ── Update reactions (build #50) ─────────────────────────────────────
// The feed-level half of the founder's reaction request. Build #44
// put a heart on the end-of-care summary; the founder clarified she
// also meant the individual updates themselves — a parent reading
// the feed during the day wants to answer the meal, the nap, the
// photo in the moment.
//
// Design (UX inspo pass, 2026-11-29): ONE reaction — a heart.
// Brightwheel's one-verb model: no tray, no picker. Inline SVG,
// never an emoji. The heart rests at the bottom-left of each update,
// always visible (never gesture-only). Outline green at rest;
// filled coral with a short pop when tapped; tapping again undoes.
//
// The sitter's view is the point: on her own feed, each update she
// posted shows "Loved by {first name}" inline — recognition tied to
// the moment she created, not a tally somewhere else. She gets
// exactly one in-app notification per reaction (mirroring build
// #44's pattern); an undo never notifies.
//
// Data: public.update_reactions (migration 20261129001500). RLS
// does the guarding — family side inserts as themselves,
// participants read, authors delete their own. Co-parents react at
// any access level, including 'view' (same call as build #44: the
// levels govern care data, and a reaction edits none of it).

export interface UpdateReactionRow {
    id: string;
    sit_update_id: string;
    author_member_id: string;
    kind: 'heart';
    created_at: string;
}

interface UpdateReactionProps {
    sitId: string;
    sitUpdateId: string;
    reactions: UpdateReactionRow[];
    myId: string;
    canReact: boolean;
    isCaregiver: boolean;
    caregiverMemberId: string;
    myFirstName: string;
    updateLabel: string;
    childFirstName: string;
    whenLabel: string;
    knownFirstNames: Record<string, string>;
    onChanged: () => void;
}

function HeartIcon({ filled, size = 18 }: { filled: boolean; size?: number }) {
    return (
        <svg
            width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
            fill={filled ? '#F8C3B3' : 'none'}
            stroke="#1E6B4E" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
            style={{ flexShrink: 0 }}
        >
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
        </svg>
    );
}

export default function UpdateReaction({
    sitId, sitUpdateId, reactions, myId, canReact, isCaregiver,
    caregiverMemberId, myFirstName, updateLabel, childFirstName,
    whenLabel, knownFirstNames, onChanged,
}: UpdateReactionProps) {
    const [busy, setBusy] = useState(false);
    const [popping, setPopping] = useState(false);
    const [names, setNames] = useState<Record<string, string>>(knownFirstNames);

    // First names for any author the host page did not already know
    // (the co-parent, usually) come from the preview-tier view —
    // the same pattern SummaryReactions uses.
    useEffect(() => {
        const missing = [...new Set(reactions.map(r => r.author_member_id))]
            .filter(id => id !== myId && !names[id]);
        if (missing.length === 0) return;
        let active = true;
        (async () => {
            const { data } = await supabase
                .from('members_preview')
                .select('id, first_name')
                .in('id', missing);
            if (!active || !data) return;
            setNames(prev => {
                const next = { ...prev };
                for (const row of data as { id: string; first_name?: string | null }[]) {
                    if (row.first_name) next[row.id] = row.first_name;
                }
                return next;
            });
        })();
        return () => { active = false; };
    }, [reactions, names, myId]);

    const myReaction = reactions.find(r => r.author_member_id === myId) || null;
    const others = reactions.filter(r => r.author_member_id !== myId);
    const firstNameFor = (id: string) => names[id] || 'A parent';
    const lovedByLabel = (list: UpdateReactionRow[]) => {
        const ns = list.map(r => firstNameFor(r.author_member_id));
        if (ns.length === 0) return '';
        if (ns.length === 1) return `Loved by ${ns[0]}`;
        return `Loved by ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
    };

    const toggle = async () => {
        if (busy || !canReact) return;
        setBusy(true);
        if (myReaction) {
            const { error: deleteError } = await supabase
                .from('update_reactions')
                .delete()
                .eq('id', myReaction.id);
            if (deleteError) console.error('Error removing update reaction:', deleteError);
        } else {
            const { error: insertError } = await supabase
                .from('update_reactions')
                .insert({
                    sit_id: sitId,
                    sit_update_id: sitUpdateId,
                    author_member_id: myId,
                    kind: 'heart',
                });
            if (insertError) {
                console.error('Error saving update reaction:', insertError);
            } else {
                setPopping(true);
                window.setTimeout(() => setPopping(false), 400);
                // Exactly one notification per reaction, created only
                // after the reaction itself is stored — an undo never
                // notifies, and a failed reaction never notifies.
                const { error: notifyError } = await supabase.from('notifications').insert({
                    user_id: caregiverMemberId,
                    type: 'village_update',
                    title: `${myFirstName} loved your update`,
                    body: `${myFirstName} loved your ${updateLabel} update for ${childFirstName} — ${whenLabel}.`,
                    from_user_id: myId,
                    link: `/sits/${sitId}`,
                });
                if (notifyError) console.error('Error notifying caregiver of update reaction:', notifyError);
            }
        }
        setBusy(false);
        onChanged();
    };

    // The sitter sees nothing on an update nobody has answered yet —
    // an empty prompt on every item would just be noise on her side.
    if (isCaregiver && reactions.length === 0) return null;
    if (!canReact && !isCaregiver) return null;

    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontFamily: 'Inter, sans-serif' }}>
            <style>{`@keyframes opeariHeartPop { 0% { transform: scale(1); } 40% { transform: scale(1.35); } 100% { transform: scale(1); } }`}</style>
            {canReact ? (
                <button
                    type="button"
                    onClick={toggle}
                    disabled={busy}
                    aria-pressed={!!myReaction}
                    aria-label={myReaction ? 'Undo your love for this update' : 'Love this update'}
                    style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        width: 44, height: 44, margin: '-10px 0 -10px -10px',
                        background: 'none', border: 'none', padding: 0,
                        cursor: busy ? 'wait' : 'pointer',
                    }}
                >
                    <span style={{ display: 'inline-flex', animation: popping ? 'opeariHeartPop 0.35s ease' : undefined }}>
                        <HeartIcon filled={!!myReaction} size={19} />
                    </span>
                </button>
            ) : (
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24 }}>
                    <HeartIcon filled size={16} />
                </span>
            )}
            {isCaregiver && reactions.length > 0 && (
                <span style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5 }}>
                    {lovedByLabel(reactions)}
                </span>
            )}
            {canReact && others.length > 0 && (
                <span style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5 }}>
                    {lovedByLabel(others)}
                </span>
            )}
            {canReact && myReaction && others.length === 0 && (
                <span style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5 }}>
                    You loved this
                </span>
            )}
        </div>
    );
}
