import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useModalShell } from '../../hooks/useModalShell';
import CareNeedEditor, {
    draftIsComplete,
    draftToPayload,
    emptyDraft,
    needToDraft,
    type CareNeedDraft,
    type EditorConnection,
    type EditorKid,
} from './CareNeedEditor';
import { memberLabel } from '../../lib/sitHelpers';
import { isChildcareServiceType } from '../../lib/serviceKinds';
import { fetchHouseholdCoMemberIds } from '../../lib/household';
import ThirdAdultPrompt from './ThirdAdultPrompt';
import SafetyMinimumPrompt from './SafetyMinimumPrompt';
import { ONB } from '../../lib/onboardingModel';
import { useLang } from '../../lib/i18n';
import { onboardingLang } from '../../lib/onboardingEsGate';
import { ageInMonths } from '../../lib/playIdeas';
import type { CareNeed } from '../../types/careNeed';

/**
 * The care-need form modal (round 3): create AND edit both render the
 * SAME shared CareNeedEditor the /plan flow uses — one form, so the
 * surfaces can never drift apart again. The legacy taxonomy UI
 * (Weekly / Short-term / One-Time / Backup Care cards and the
 * "Specific Role" dropdown) is gone; legacy stored values map in and
 * out through needToDraft / draftToPayload without data loss.
 *
 * Contract (unchanged for the pages): the parent owns persistence —
 * onSave receives the payload and decides create vs update.
 */
interface CareNeedFormProps {
    careNeed: CareNeed | null;
    onSave: (data: Partial<CareNeed>) => Promise<void>;
    onClose: () => void;
}

export function CareNeedForm({ careNeed, onSave, onClose }: CareNeedFormProps) {
    // A11Y-F1: shared modal focus behavior — trap, initial focus,
    // Escape closes (same as the backdrop tap and the Close button).
    const dialogRef = useRef<HTMLDivElement>(null);
    useModalShell(dialogRef, { onEscape: onClose, initialFocus: 'first' });
    const [draft, setDraft] = useState<CareNeedDraft | null>(null);
    const [kids, setKids] = useState<EditorKid[]>([]);
    const [connections, setConnections] = useState<EditorConnection[]>([]);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Build #29: the share is the creator's to manage. When someone
    // the request was shared with opens this form (their access level
    // allows editing the details), the share controls stay hidden.
    const [isOwner, setIsOwner] = useState(true);
    const [safetyOk, setSafetyOk] = useState(false);
    const [kidsLoadFailed, setKidsLoadFailed] = useState(false);
    const [kidsReloads, setKidsReloads] = useState(0);
    const t = ONB[onboardingLang(useLang())]; // #148 safety strings only; rest of form unchanged

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const { data: { user } } = await supabase.auth.getUser();
            const ownerId = careNeed?.member_id || user?.id;
            if (!ownerId) { setDraft(emptyDraft([])); return; }
            if (!cancelled) setIsOwner(!careNeed || careNeed.member_id === user?.id);
            // Build #22: kids are keyed by user_id and connections by
            // requester_id / recipient_id — the old member_id /
            // connected_member_id / family_id columns don't exist, so
            // both queries silently returned nothing and the form
            // opened with no children and no people.
            const [kidsRes, connRes] = await Promise.all([
                supabase.from('kids').select('id, first_name, name, birthday').eq('user_id', ownerId).order('created_at'),
                supabase
                    .from('connections')
                    .select('requester_id, recipient_id')
                    .or(`requester_id.eq.${ownerId},recipient_id.eq.${ownerId}`)
                    .eq('status', 'accepted'),
            ]);
            if (cancelled) return;
            // A failed kids read is not "no children" (verifier round
            // 2): without this the editor had no child picker and no
            // way forward but a reload. Childcare stays blocked with
            // a retry; concierge kinds name no child.
            setKidsLoadFailed(!!kidsRes.error);
            const kidRows: EditorKid[] = ((kidsRes.data as Record<string, unknown>[]) || []).map((k) => {
                const name = String(k.first_name || k.name || 'Child');
                const birthday = (k.birthday as string) || null;
                const months = ageInMonths(birthday);
                const ageText = months === null ? null : months < 12 ? `${months} mo` : `${Math.floor(months / 12)}`;
                return {
                    id: String(k.id),
                    name,
                    birthday,
                    display: ageText ? `${name}, ${ageText}` : name,
                };
            });
            setKids(kidRows);
            const otherIds = Array.from(new Set(
                ((connRes.data as Record<string, unknown>[]) || []).map((r) =>
                    r.requester_id === ownerId ? String(r.recipient_id) : String(r.requester_id)),
            ));
            if (otherIds.length > 0) {
                const [{ data: memberRows }, householdIds, { data: pastShares }] = await Promise.all([
                    supabase
                        .from('members_connected')
                        .select('id, first_name, last_name, role')
                        .in('id', otherIds),
                    // Build #29: who shares a household with the owner
                    // drives the share picker's default level.
                    fetchHouseholdCoMemberIds(ownerId),
                    // Build #49: people the owner has shared care with
                    // before — the share picker's one-tap shortlist.
                    supabase
                        .from('care_needs')
                        .select('co_parent_member_id')
                        .eq('member_id', ownerId)
                        .not('co_parent_member_id', 'is', null),
                ]);
                const sharedBeforeIds = new Set(
                    ((pastShares as Record<string, unknown>[]) || []).map((r) => String(r.co_parent_member_id)),
                );
                if (!cancelled) {
                    setConnections(((memberRows as Record<string, unknown>[]) || []).map((m) => ({
                        id: String(m.id),
                        name: memberLabel(m as never),
                        role: (m.role as string) || null,
                        inHousehold: householdIds.has(String(m.id)),
                        sharedBefore: sharedBeforeIds.has(String(m.id)),
                    })));
                }
            }
            if (!cancelled) {
                setDraft(careNeed
                    ? needToDraft(careNeed, kidRows.map((k) => k.id))
                    : emptyDraft(kidRows.map((k) => k.id)));
            }
        })();
        return () => { cancelled = true; };
    }, [careNeed, kidsReloads]);

    const handleSave = async () => {
        if (!draft) return;
        setSaving(true);
        setError(null);
        try {
            const kidsById = new Map(kids.map((k) => [k.id, k]));
            await onSave(draftToPayload(draft, kidsById) as Partial<CareNeed>);
            onClose();
        } catch (err) {
            console.error('Error saving care need:', err);
            setError('Could not save those changes. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    // A care need must name at least one child when the family has
    // children on their profile (build #22) — an empty children field
    // is how "for the kids" requests and bare job headings happened.
    // Concierge kinds (caretaker-services, 2026-12-05) are exempt: a
    // pet-care need names no child, and a postpartum need is about
    // the parent — the children question doesn't render for them.
    const conciergeDraft = draft ? !isChildcareServiceType(draft.serviceKind) : false;
    // Safety minimum (2026-12-10, verifier fix): the kind picker is
    // live in edit too, so a concierge need converted to childcare —
    // or any childcare edit whose basics are missing — must pass the
    // same inline minimum as create, or the edit is a bypass. The
    // prompt completes the OWNER's record, so it is owner-only; a
    // shared (non-owner) editor cannot fix that record under RLS, so
    // they may edit a need that was already childcare but cannot
    // convert a concierge need into one.
    const wasChildcare = !careNeed || isChildcareServiceType(careNeed.service_type);
    const nonOwnerConversion = !!draft && !isOwner && !!careNeed && !wasChildcare && !conciergeDraft;
    const complete = draft ? draftIsComplete(draft) && (
        conciergeDraft ? true
        : kidsLoadFailed ? false
        : isOwner ? (safetyOk && draft.selectedKids.length > 0)
        : wasChildcare && (kids.length === 0 || draft.selectedKids.length > 0)
    ) : false;
    const storedMode = (careNeed?.duration_type || 'one-time').toLowerCase();
    const allowRange = storedMode === 'temporary' || storedMode === 'short-term';

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={careNeed ? 'Edit care need' : conciergeDraft ? 'Add a care need' : 'Add a childcare need'}
            tabIndex={-1}
            style={{
                position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(35, 68, 52, 0.45)',
                display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
                overflowY: 'auto', padding: '24px 12px',
            }}
            onClick={onClose}
        >
            <div
                style={{
                    background: '#FFFAF5', borderRadius: 24, width: '100%', maxWidth: 560,
                    border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)',
                    padding: 22, boxSizing: 'border-box',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                    <h2 className="font-display" style={{ color: '#1E6B4E', fontSize: 22, margin: 0 }}>
                        {careNeed ? 'Edit care need' : conciergeDraft ? 'Add a care need' : 'Add a childcare need'}
                    </h2>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close"
                        style={{
                            background: 'none', border: 'none', fontSize: 22, lineHeight: 1,
                            color: '#5b6f63', cursor: 'pointer', padding: 4,
                        }}
                    >
                        ×
                    </button>
                </div>

                {!draft ? (
                    <p style={{ color: '#5b6f63' }}>Loading…</p>
                ) : (
                    <>
                        <CareNeedEditor
                            draft={draft}
                            onChange={setDraft}
                            kids={kids}
                            connections={connections}
                            allowRange={allowRange}
                            idPrefix={careNeed ? 'edit' : 'create'}
                            hideShare={!isOwner}
                        />
                        {/* Build #10 (G-E): the reachable-third-adult
                            prompt rides the care-details flow too —
                            the owner's record is the one it completes,
                            so it shows for the owner only. */}
                        {/* Profile-wide, not selected-only: a need
                                stores a children display line, not child
                                ids, so the existing-need send check can
                                only judge the whole profile. Asking the
                                same set here keeps a saved need sendable. */}
                        {isOwner && !conciergeDraft && (
                            <SafetyMinimumPrompt selectedKidIds={[]} onReady={setSafetyOk}
                                onKidAdded={(k) => { setKids(prev => [...prev, k]); setDraft(d => d ? { ...d, selectedKids: [...d.selectedKids, k.id] } : d); }} />
                        )}
                        {isOwner && (
                            <div style={{ marginTop: 16 }}>
                                <ThirdAdultPrompt />
                            </div>
                        )}
                        {kidsLoadFailed && !conciergeDraft && (
                            <div style={{ marginTop: 14 }}>
                                <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: 0, lineHeight: 1.5 }}>{t.safetyKidsLoadFailed}</p>
                                <button type="button" onClick={() => setKidsReloads(n => n + 1)} style={{ marginTop: 10, padding: '10px 20px', borderRadius: 999, border: 'none', background: '#1E6B4E', color: '#FFFAF5', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>{t.retry}</button>
                            </div>
                        )}
                        {nonOwnerConversion && (
                            <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: '14px 0 0', lineHeight: 1.5 }}>
                                Only the family who created this can change it into a childcare need, because the safety basics live on their profile.
                            </p>
                        )}
                        {error && (
                            <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: '14px 0 0' }}>{error}</p>
                        )}
                        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
                            <button
                                type="button"
                                onClick={onClose}
                                style={{
                                    flex: 1, padding: '12px 16px', borderRadius: 999, cursor: 'pointer',
                                    background: '#fff', border: '1px solid #8BD7C7', color: '#234434', fontWeight: 700,
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleSave}
                                disabled={saving || !complete}
                                style={{
                                    flex: 2, padding: '12px 16px', borderRadius: 999, border: 'none',
                                    background: complete && !saving ? '#1E6B4E' : '#CFC8BE', color: '#FFFAF5',
                                    fontWeight: 700, cursor: complete && !saving ? 'pointer' : 'not-allowed',
                                }}
                            >
                                {saving ? 'Saving…' : careNeed ? 'Save changes' : 'Save care need'}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

export default CareNeedForm;
