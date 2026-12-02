import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
    CO_PARENT_ACCESS_LEVELS,
    accessLevelDetail,
    accessLevelEmailLine,
    accessLevelLabel,
    childrenNamesOnly,
    describeNeedSchedule,
    describeSitWhen,
    memberLabel,
    type CoParentAccess,
} from '../../lib/sitHelpers';
import { fetchHouseholdCoMemberIds, offerHouseholdInvite } from '../../lib/household';
import { sendCareEventEmail } from '../../lib/notifications';

// ── Share this care ────────────────────────────────────────────────────
// Adds a family/partner connection to a booking as its co-parent —
// including after the care is over, so a completed day lands in their
// History with its summary and updates. The write goes through the
// share_care_with definer function (sits UPDATE RLS is caregiver-only);
// it validates that the caller is on the booking and that the person
// being added is an accepted connection of the caller. People are
// grouped the way the request form groups them: family first.

interface Person {
    id: string;
    name: string;
    firstName: string;
    avatarUrl: string | null;
    role: string;
    /** Build #29: shares a household with the sharer — their default
     *  access level is 'full', not 'view'. */
    inHousehold: boolean;
}

interface ShareCareWithProps {
    sitId: string;
    familyMemberId: string | null;
    caregiverMemberId: string | null;
    coParentMemberId: string | null;
    onShared?: () => void;
    compact?: boolean;
}

export default function ShareCareWith({
    sitId, familyMemberId, caregiverMemberId, coParentMemberId, onShared, compact = false,
}: ShareCareWithProps) {
    const [open, setOpen] = useState(false);
    const [people, setPeople] = useState<Person[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [sharedName, setSharedName] = useState<string | null>(null);
    const [coParentName, setCoParentName] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    // Build #29: picking a person opens the access-level selector for
    // them (defaulted by the household rule); Share confirms.
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [access, setAccess] = useState<CoParentAccess>('view');

    // Build #26: when the booking already has a co-parent (shared
    // earlier, or set when the request was created), name them —
    // "Shared with Christian J." — instead of the generic
    // "your partner". The generic stays only as a last-resort
    // fallback while the name is unresolved.
    useEffect(() => {
        if (!coParentMemberId || sharedName) return;
        let active = true;
        (async () => {
            const { data } = await supabase
                .from('members_preview')
                .select('first_name, last_initial')
                .eq('id', coParentMemberId)
                .maybeSingle();
            if (active && data) setCoParentName(memberLabel(data));
        })();
        return () => { active = false; };
    }, [coParentMemberId, sharedName]);

    const load = useCallback(async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setPeople([]); return; }
        const myId = user.id;
        const { data: conns } = await supabase
            .from('connections')
            .select('requester_id, recipient_id')
            .eq('status', 'accepted')
            .or(`requester_id.eq.${myId},recipient_id.eq.${myId}`);
        const otherIds = Array.from(new Set(
            (conns || []).map(c => (c.requester_id === myId ? c.recipient_id : c.requester_id))
        )).filter(id => id !== familyMemberId && id !== caregiverMemberId);
        if (otherIds.length === 0) { setPeople([]); return; }
        const [{ data: members }, householdIds] = await Promise.all([
            supabase
                .from('members_connected')
                .select('id, first_name, last_name, avatar_url, role')
                .in('id', otherIds),
            fetchHouseholdCoMemberIds(myId),
        ]);
        const list: Person[] = (members || []).map(m => ({
            id: m.id,
            name: memberLabel(m),
            firstName: (m.first_name || '').trim(),
            avatarUrl: m.avatar_url || null,
            role: m.role || '',
            inHousehold: householdIds.has(m.id),
        }));
        // Family first (the request form's grouping), then A–Z.
        list.sort((a, b) => {
            const af = (a.role || '').toLowerCase() === 'family' ? 0 : 1;
            const bf = (b.role || '').toLowerCase() === 'family' ? 0 : 1;
            if (af !== bf) return af - bf;
            return a.firstName.localeCompare(b.firstName);
        });
        setPeople(list);
    }, [familyMemberId, caregiverMemberId]);

    useEffect(() => { if (open && people === null) load(); }, [open, people, load]);

    const pick = (person: Person) => {
        if (selectedId === person.id) { setSelectedId(null); return; }
        setSelectedId(person.id);
        setAccess(person.inHousehold ? 'full' : 'view');
        setError(null);
    };

    const share = async (person: Person) => {
        if (busyId) return;
        setBusyId(person.id);
        setError(null);
        const { error: rpcError } = await supabase.rpc('share_care_with', {
            p_sit_id: sitId,
            p_member_id: person.id,
            p_access: access,
        });
        setBusyId(null);
        if (rpcError) {
            console.error('Error sharing care:', rpcError);
            setError('That share did not go through. Please try again.');
            return;
        }
        setSharedName(person.name);
        setOpen(false);
        onShared?.();

        // Build #30: the share also reaches them by EMAIL (until now
        // the RPC's in-app notice was the only word), and when they
        // are not in the sharer's household the share moment writes
        // their household invite, promoted inside that email. The
        // level written by the RPC is the one the email states.
        // Fire-and-forget — email never blocks a share.
        void (async () => {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (!user) return;
                const [{ data: me }, { data: sit }] = await Promise.all([
                    supabase.from('members_preview').select('first_name, last_initial').eq('id', user.id).maybeSingle(),
                    supabase.from('sits').select('care_need_id, sit_date, start_time, end_time, children_names').eq('id', sitId).maybeSingle(),
                ]);
                const sharerName = me ? memberLabel(me) : 'A member';
                let needId: string | undefined;
                let detailText: string;
                if (sit?.care_need_id) {
                    needId = sit.care_need_id;
                    const { data: need } = await supabase
                        .from('care_needs')
                        .select('*')
                        .eq('id', sit.care_need_id)
                        .maybeSingle();
                    const names = (need && childrenNamesOnly(need)) || sit.children_names || 'the children';
                    const when = need ? describeNeedSchedule(need) : describeSitWhen(sit);
                    detailText = `${sharerName} shared the care for ${names} with you — ${when}.`;
                } else {
                    const names = sit?.children_names || 'the children';
                    const when = sit ? describeSitWhen(sit) : '';
                    detailText = `${sharerName} shared the care for ${names} with you${when ? ` — ${when}` : ''}.`;
                }
                const offer = await offerHouseholdInvite(person.id);
                await sendCareEventEmail({
                    recipientId: person.id,
                    kind: 'care_shared',
                    senderName: sharerName,
                    detailText,
                    needId,
                    // Build #10: the booking always rides along —
                    // the email's button lands on the care page,
                    // not the request, when a day was shared.
                    sitId,
                    accessText: accessLevelEmailLine(access),
                    householdName: offer?.householdName ?? null,
                });
            } catch { /* the share already landed; email is a courtesy copy */ }
        })();
    };

    const buttonStyle: React.CSSProperties = compact
        ? {
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            fontSize: 13, fontWeight: 700, color: '#1E6B4E',
            fontFamily: 'Comfortaa, sans-serif', textDecoration: 'underline',
        }
        : {
            background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
            fontSize: 13, fontWeight: 700, padding: '10px 20px', borderRadius: 50,
            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
        };

    return (
        <div style={{ fontFamily: 'Inter, sans-serif' }}>
            {sharedName || coParentMemberId ? (
                <p style={{ fontSize: 13, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                    Shared with {sharedName || coParentName || 'your partner'} — it's in their History too.
                </p>
            ) : (
                <button type="button" onClick={() => setOpen(o => !o)} style={buttonStyle} aria-expanded={open}>
                    Share with…
                </button>
            )}
            {error && (
                <p role="alert" style={{ fontSize: 12.5, color: '#B3261E', margin: '8px 0 0' }}>{error}</p>
            )}
            {open && !sharedName && !coParentMemberId && (
                <div style={{ marginTop: 12, border: '1px solid #E8F5F0', borderRadius: 14, padding: '6px 14px', background: '#fff' }}>
                    {people === null ? (
                        <p style={{ fontSize: 13, color: '#546E5C', margin: '10px 0' }}>Loading your people…</p>
                    ) : people.length === 0 ? (
                        <p style={{ fontSize: 13, color: '#546E5C', margin: '10px 0', lineHeight: 1.6 }}>
                            No connections to share with yet. When you connect with family or a partner, they can be added here.
                        </p>
                    ) : (
                        people.map((person, i) => (
                            <div key={person.id} style={{ borderTop: i === 0 ? 'none' : '1px solid #E8F5F0' }}>
                                <div
                                    style={{
                                        display: 'flex', alignItems: 'center', gap: 10,
                                        padding: '9px 0',
                                    }}
                                >
                                    {person.avatarUrl ? (
                                        <img src={person.avatarUrl} alt="" style={{ width: 34, height: 34, borderRadius: '50%', objectFit: 'cover', border: '2px solid #8BD7C7' }} />
                                    ) : (
                                        <span style={{
                                            width: 34, height: 34, borderRadius: '50%', flexShrink: 0,
                                            background: '#d8f5e5', color: '#1E6B4E',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            fontWeight: 700, fontSize: 14, fontFamily: 'Comfortaa, sans-serif',
                                        }}>
                                            {person.firstName.charAt(0) || 'M'}
                                        </span>
                                    )}
                                    <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, color: '#2F3E34' }}>
                                        {person.name}
                                        {(person.role || '').toLowerCase() === 'family' && (
                                            <span style={{ fontSize: 11, fontWeight: 700, color: '#17573F', background: '#F8C3B3', padding: '2px 8px', borderRadius: 50, marginLeft: 8, fontFamily: 'Comfortaa, sans-serif' }}>
                                                Family
                                            </span>
                                        )}
                                    </span>
                                    <button
                                        type="button"
                                        aria-expanded={selectedId === person.id}
                                        onClick={() => pick(person)}
                                        style={{
                                            background: selectedId === person.id ? '#fff' : '#1E6B4E',
                                            color: selectedId === person.id ? '#1E6B4E' : '#fff',
                                            border: selectedId === person.id ? '2px solid #8BD7C7' : 'none',
                                            fontSize: 12, fontWeight: 700, padding: '8px 16px', borderRadius: 50,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {selectedId === person.id ? 'Close' : 'Share'}
                                    </button>
                                </div>
                                {selectedId === person.id && (
                                    <div style={{ padding: '2px 0 12px' }}>
                                        <p style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#5b6f63', margin: '0 0 8px' }}>
                                            What can they do?
                                        </p>
                                        <div role="radiogroup" aria-label={`Access level for ${person.name}`} style={{ display: 'grid', gap: 8 }}>
                                            {CO_PARENT_ACCESS_LEVELS.map(level => {
                                                const active = access === level;
                                                return (
                                                    <button
                                                        key={level}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={active}
                                                        onClick={() => setAccess(level)}
                                                        style={{
                                                            textAlign: 'left', padding: '9px 12px', borderRadius: 12,
                                                            border: active ? '1.5px solid #1E6B4E' : '1px solid #E8DDD3',
                                                            background: active ? '#E9F6F0' : '#fff', cursor: 'pointer',
                                                        }}
                                                    >
                                                        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: '#234434' }}>{accessLevelLabel(level)}</span>
                                                        <span style={{ display: 'block', fontSize: 12.5, color: '#546E5C', lineHeight: 1.45, marginTop: 2 }}>{accessLevelDetail(level)}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <button
                                            type="button"
                                            disabled={busyId === person.id}
                                            onClick={() => share(person)}
                                            style={{
                                                background: '#1E6B4E', color: '#fff', border: 'none', marginTop: 10,
                                                fontSize: 12.5, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                opacity: busyId === person.id ? 0.5 : 1,
                                            }}
                                        >
                                            {busyId === person.id ? 'Sharing…' : `Share with ${person.firstName || 'them'}`}
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                    <p style={{ fontSize: 12, color: '#546E5C', margin: '8px 0 10px', lineHeight: 1.6 }}>
                        They see everything for this care — the details, the updates, the summary.
                    </p>
                </div>
            )}
        </div>
    );
}
