import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { supabase } from '../../lib/supabase';
import { memberLabel } from '../../lib/sitHelpers';

// ── Summary reactions (build #44) ────────────────────────────────────
// The parents' care summary gets its answer. Founder requirement
// (2026-11-29): "the option to download save and react to
// caretaker." Under the keepsake, the family side can tap a heart
// ("Loved it") and send a short thank-you note; the sitter sees
// both on her own view of the completed care page, and each one
// also lands in her notifications. It is the recognition loop the
// summary exists to create: she sends a good day, she hears back.
//
// Data: public.sit_reactions (migration 20261129001200). RLS does
// the guarding — family side inserts as themselves, participants
// read, authors delete their own. The heart is removable (undo);
// a note, once sent, is not editable (v1 keeps it simple).
//
// Co-parents react at any access level, including 'view': the
// levels govern care data, and a reaction edits none of it.
//
// Build #8: the list also carries GUEST reactions — the love and
// notes that arrived through the family's shared link
// (public.summary_guest_reactions, written only by the
// shared-summary-react function). They render attributed to "a
// guest," for both the family side and the sitter: recognition
// that came from outside the app is still recognition. The family
// member (not co-parents, matching the DELETE policy) can remove
// a guest reaction.

interface ReactionRow {
    id: string;
    from_member_id: string;
    kind: 'love' | 'note';
    note: string | null;
    created_at: string;
}

interface GuestReactionRow {
    id: string;
    kind: 'love' | 'note';
    note: string | null;
    created_at: string;
}

interface SummaryReactionsProps {
    sitId: string;
    myId: string;
    isFamilySide: boolean;
    isFamilyMember?: boolean;
    isCaregiver: boolean;
    caregiverMemberId: string;
    caregiverFirstName: string;
    myFirstName: string;
    childFirstName: string;
    whenLabel: string;
    knownNames: Record<string, string>;
}

const cardStyle: CSSProperties = {
    background: '#fff', borderRadius: 20,
    border: '1px solid #8BD7C7',
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
};

const pillButton: CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
    fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
};

function HeartIcon({ filled, size = 20 }: { filled: boolean; size?: number }) {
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

export default function SummaryReactions({
    sitId, myId, isFamilySide, isFamilyMember, isCaregiver, caregiverMemberId,
    caregiverFirstName, myFirstName, childFirstName, whenLabel, knownNames,
}: SummaryReactionsProps) {
    const [reactions, setReactions] = useState<ReactionRow[]>([]);
    const [guestReactions, setGuestReactions] = useState<GuestReactionRow[]>([]);
    const [names, setNames] = useState<Record<string, string>>(knownNames);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [noteDraft, setNoteDraft] = useState('');

    const load = useCallback(async () => {
        const { data, error: loadError } = await supabase
            .from('sit_reactions')
            .select('id, from_member_id, kind, note, created_at')
            .eq('sit_id', sitId)
            .order('created_at', { ascending: true });
        if (loadError) {
            console.error('Error loading summary reactions:', loadError);
            return;
        }
        setReactions((data || []) as ReactionRow[]);
        // Build #8: guest reactions — the answers that arrived
        // through the shared link (public.summary_guest_reactions).
        // Participants read them under the same RLS shape as
        // sit_reactions. Pre-migration the table does not exist;
        // that error is expected and simply means "no guests yet".
        const { data: guestData, error: guestError } = await supabase
            .from('summary_guest_reactions')
            .select('id, kind, note, created_at')
            .eq('sit_id', sitId)
            .order('created_at', { ascending: true });
        if (!guestError) setGuestReactions((guestData || []) as GuestReactionRow[]);
    }, [sitId]);

    useEffect(() => { load(); }, [load]);

    // Names for any author the host page did not already know (the
    // co-parent, usually) come from the preview-tier view — the
    // same first name + last initial the rest of the app shows.
    useEffect(() => {
        const missing = [...new Set(reactions.map(r => r.from_member_id))].filter(id => !names[id]);
        if (missing.length === 0) return;
        let active = true;
        (async () => {
            const { data } = await supabase
                .from('members_preview')
                .select('id, first_name, last_initial')
                .in('id', missing);
            if (!active || !data) return;
            setNames(prev => {
                const next = { ...prev };
                for (const row of data as { id: string; first_name?: string | null; last_initial?: string | null }[]) {
                    next[row.id] = memberLabel(row);
                }
                return next;
            });
        })();
        return () => { active = false; };
    }, [reactions, names]);

    const nameFor = (id: string) => (id === myId ? 'You' : (names[id] || 'A parent'));

    const myLove = reactions.find(r => r.from_member_id === myId && r.kind === 'love') || null;
    const myNote = reactions.find(r => r.from_member_id === myId && r.kind === 'note') || null;

    // One notification per reaction, created only after the
    // reaction itself is stored — an undo never notifies, and a
    // failed reaction never notifies either.
    const notifyCaregiver = async (kind: 'love' | 'note', noteText: string | null) => {
        const title = kind === 'love'
            ? `${myFirstName} loved your summary`
            : `${myFirstName} sent you a thank-you`;
        const body = kind === 'love'
            ? `${myFirstName} loved your summary for ${childFirstName} — ${whenLabel}.`
            : `${myFirstName} sent a thank-you for ${childFirstName}: \u201C${noteText}\u201D`;
        const { error: notifyError } = await supabase.from('notifications').insert({
            user_id: caregiverMemberId,
            type: 'village_update',
            title,
            body,
            from_user_id: myId,
            link: `/sits/${sitId}`,
        });
        if (notifyError) console.error('Error notifying caregiver of reaction:', notifyError);
    };

    const toggleLove = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        if (myLove) {
            const { error: deleteError } = await supabase
                .from('sit_reactions')
                .delete()
                .eq('id', myLove.id);
            if (deleteError) {
                console.error('Error removing summary reaction:', deleteError);
                setError('That could not be undone. Please try again.');
            }
        } else {
            const { error: insertError } = await supabase
                .from('sit_reactions')
                .insert({ sit_id: sitId, from_member_id: myId, kind: 'love' });
            if (insertError) {
                console.error('Error saving summary reaction:', insertError);
                setError('Your reaction could not be saved. Please try again.');
            } else {
                await notifyCaregiver('love', null);
            }
        }
        setBusy(false);
        load();
    };

    const sendNote = async () => {
        const text = noteDraft.trim();
        if (busy || !text) return;
        setBusy(true);
        setError(null);
        const { error: insertError } = await supabase
            .from('sit_reactions')
            .insert({ sit_id: sitId, from_member_id: myId, kind: 'note', note: text });
        if (insertError) {
            console.error('Error sending thank-you note:', insertError);
            setError('Your thank-you note could not be sent. Please try again.');
        } else {
            await notifyCaregiver('note', text);
            setNoteDraft('');
        }
        setBusy(false);
        load();
    };

    // Build #8: the sender moderates guest reactions — anonymous
    // free text on their own summary is theirs to remove (the
    // table's DELETE policy is family-member-only to match).
    const removeGuest = async (id: string) => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const { error: deleteError } = await supabase
            .from('summary_guest_reactions')
            .delete()
            .eq('id', id);
        if (deleteError) {
            console.error('Error removing guest reaction:', deleteError);
            setError('That could not be removed. Please try again.');
        }
        setBusy(false);
        load();
    };

    // The sitter's card exists only once there is something in it;
    // her empty state would just be one more quiet card. Guest
    // reactions count — they are recognition too.
    if (isCaregiver && reactions.length === 0 && guestReactions.length === 0) return null;
    if (!isFamilySide && !isCaregiver) return null;

    // The list shows every reaction except the viewer's own heart —
    // the toggle above already says that part.
    const listed = reactions.filter(r => !(r.from_member_id === myId && r.kind === 'love'));

    return (
        <section style={cardStyle} className="summary-no-print" aria-label="Reactions to this summary">
            <div style={{ fontFamily: 'Inter, sans-serif' }}>
                {isFamilySide && (
                    <>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>
                            Let {caregiverFirstName} know
                        </h2>
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                            A good summary deserves an answer — {caregiverFirstName} will see it here and in her notifications.
                        </p>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={toggleLove}
                                disabled={busy}
                                aria-pressed={!!myLove}
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 9,
                                    background: myLove ? '#FFF3EC' : '#fff',
                                    border: `2px solid ${myLove ? '#F8C3B3' : '#8BD7C7'}`,
                                    color: '#1E6B4E', fontSize: 13.5, fontWeight: 700,
                                    padding: '10px 20px', borderRadius: 50,
                                    cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                <HeartIcon filled={!!myLove} size={19} />
                                Loved it
                            </button>
                            <span style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5 }}>
                                {myLove ? 'You loved this summary — tap the heart again to undo.' : `Tap to tell ${caregiverFirstName} this summary made your day.`}
                            </span>
                        </div>

                        {!myNote && (
                            <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <label htmlFor={`summary-thanks-${sitId}`} style={{ fontSize: 13, fontWeight: 600, color: '#2F3E34' }}>
                                    Add a thank-you note
                                </label>
                                <textarea
                                    id={`summary-thanks-${sitId}`}
                                    value={noteDraft}
                                    onChange={e => setNoteDraft(e.target.value)}
                                    rows={3}
                                    maxLength={300}
                                    placeholder={`Thank you for a wonderful day with ${childFirstName}…`}
                                    style={{
                                        width: '100%', boxSizing: 'border-box',
                                        border: '2px solid #8BD7C7', borderRadius: 12,
                                        padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                        fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                        outlineColor: '#1E6B4E', background: '#fff',
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={sendNote}
                                    disabled={busy || !noteDraft.trim()}
                                    style={{
                                        ...pillButton, alignSelf: 'flex-start',
                                        opacity: busy || !noteDraft.trim() ? 0.55 : 1,
                                        cursor: busy ? 'wait' : 'pointer',
                                    }}
                                >
                                    Send thank-you
                                </button>
                            </div>
                        )}
                        {myNote && (
                            <p style={{ fontSize: 12.5, color: '#546E5C', margin: '14px 0 0', lineHeight: 1.6 }}>
                                Your thank-you note was sent — it shows below, and it can't be edited once sent.
                            </p>
                        )}
                    </>
                )}

                {isCaregiver && (
                    <>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>
                            From the family
                        </h2>
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 6px' }}>
                            How the family answered this summary.
                        </p>
                    </>
                )}

                {error && (
                    <p style={{ fontSize: 12.5, color: '#B3261E', lineHeight: 1.6, margin: '10px 0 0' }}>{error}</p>
                )}

                {(listed.length > 0 || guestReactions.length > 0) && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: isFamilySide ? 18 : 8 }}>
                        {listed.map(r => r.kind === 'love' ? (
                            <p key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13.5, color: '#2F3E34', margin: 0, lineHeight: 1.55 }}>
                                <HeartIcon filled size={16} />
                                <span><strong>{nameFor(r.from_member_id)}</strong> loved this summary</span>
                            </p>
                        ) : (
                            <blockquote key={r.id} style={{ margin: 0, background: '#FFFAF5', border: '1px solid #F8C3B3', borderRadius: 14, padding: '12px 14px' }}>
                                <p style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                                    &ldquo;{r.note}&rdquo;
                                </p>
                                <cite style={{ display: 'block', fontStyle: 'normal', fontSize: 12, color: '#546E5C', marginTop: 5 }}>
                                    — {nameFor(r.from_member_id)}
                                </cite>
                            </blockquote>
                        ))}

                        {/* Build #8: answers that came back through
                            the shared link. Attributed only as "a
                            guest" — the recipient never gave a name,
                            and inventing one would be a lie. The
                            family member can remove any of them. */}
                        {guestReactions.map(g => g.kind === 'love' ? (
                            <p key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13.5, color: '#2F3E34', margin: 0, lineHeight: 1.55 }}>
                                <HeartIcon filled size={16} />
                                <span>
                                    <strong>A guest</strong> loved this summary
                                    <span style={{ color: '#546E5C' }}> — from the shared link</span>
                                </span>
                                {isFamilyMember && (
                                    <button
                                        type="button"
                                        onClick={() => removeGuest(g.id)}
                                        disabled={busy}
                                        style={{ background: 'none', border: 'none', color: '#546E5C', fontSize: 12, fontWeight: 600, cursor: busy ? 'wait' : 'pointer', fontFamily: 'Inter, sans-serif', textDecoration: 'underline', padding: 0 }}
                                    >
                                        Remove
                                    </button>
                                )}
                            </p>
                        ) : (
                            <blockquote key={g.id} style={{ margin: 0, background: '#FFFAF5', border: '1px solid #F8C3B3', borderRadius: 14, padding: '12px 14px' }}>
                                <p style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                                    &ldquo;{g.note}&rdquo;
                                </p>
                                <cite style={{ display: 'block', fontStyle: 'normal', fontSize: 12, color: '#546E5C', marginTop: 5 }}>
                                    — A guest, from the shared link
                                </cite>
                                {isFamilyMember && (
                                    <button
                                        type="button"
                                        onClick={() => removeGuest(g.id)}
                                        disabled={busy}
                                        style={{ background: 'none', border: 'none', color: '#546E5C', fontSize: 12, fontWeight: 600, cursor: busy ? 'wait' : 'pointer', fontFamily: 'Inter, sans-serif', textDecoration: 'underline', padding: 0, marginTop: 6 }}
                                    >
                                        Remove
                                    </button>
                                )}
                            </blockquote>
                        ))}
                    </div>
                )}
            </div>
        </section>
    );
}
