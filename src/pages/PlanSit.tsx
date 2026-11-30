import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import CareNeedEditor, {
    draftIsComplete,
    draftToPayload,
    emptyDraft,
    type CareNeedDraft,
    type EditorConnection,
    type EditorKid,
} from '../components/care-needs/CareNeedEditor';
import { accessLevelEmailLine, childrenNamesOnly, describeNeedSchedule, memberLabel } from '../lib/sitHelpers';
import { fetchHouseholdCoMemberIds, offerHouseholdInvite } from '../lib/household';
import { sendCareEventEmail } from '../lib/notifications';
import { sendCareRequestForNeed } from '../lib/careRequests';
import { ageInMonths } from '../lib/playIdeas';

/**
 * "Add a childcare need" — the ONE create form (round 3 rebuild).
 * Step 1 is the shared CareNeedEditor (the same component the Edit
 * modal uses). Step 2 picks who it goes to: connected caregivers as
 * photo cards (friends only behind an explicit toggle), or "Post to my
 * village instead" — the need goes out to every connected caregiver
 * with one notification each and surfaces in their requests — or
 * "Post to the community instead" (build #45): the need is written
 * with visibility 'community', nobody is notified, and approved
 * caregivers near the family discover it through the staged preview
 * in their "Community requests near you" section.
 *
 * The insert writes children_display at creation (round-2 contract) so
 * the sitter sees names + ages BEFORE accepting, and a 'care_need'
 * notification whose body matches the request card.
 */

interface SitterOption {
    id: string;
    name: string;
    avatarUrl: string | null;
    role: string | null;
    isCaregiver: boolean;
    rate: number | null;
}

const initials = (name: string) =>
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

const PlanSit: React.FC = () => {
    const { user } = useAuth();
    const [draft, setDraft] = useState<CareNeedDraft>(() => emptyDraft([]));
    const [kids, setKids] = useState<EditorKid[]>([]);
    const [connections, setConnections] = useState<EditorConnection[]>([]);
    const [sitters, setSitters] = useState<SitterOption[]>([]);
    const [chosenId, setChosenId] = useState<string | null>(null);
    const [includeFriends, setIncludeFriends] = useState(false);
    const [postToVillage, setPostToVillage] = useState(false);
    const [postToCommunity, setPostToCommunity] = useState(false);
    const [sending, setSending] = useState(false);
    const [sentTo, setSentTo] = useState<string | null>(null);
    const [posted, setPosted] = useState(false);
    const [postedCommunity, setPostedCommunity] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!user?.id) return;
        let cancelled = false;
        (async () => {
            // Build #22: all three of these queries pointed at columns
            // that don't exist (kids.family_id, connections.member_id /
            // connected_member_id, caregiver_profiles.member_id) — every
            // one silently errored, so the form ran with no children,
            // no connections and no rates. The real keys: kids.user_id,
            // connections.requester_id / recipient_id,
            // caregiver_profiles.user_id.
            const [kidsRes, connRes] = await Promise.all([
                supabase.from('kids').select('id, first_name, name, birthday').eq('user_id', user.id).order('created_at'),
                supabase
                    .from('connections')
                    .select('requester_id, recipient_id')
                    .or(`requester_id.eq.${user.id},recipient_id.eq.${user.id}`)
                    .eq('status', 'accepted'),
            ]);
            if (cancelled) return;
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
            setDraft((d) => (d.selectedKids.length === 0 ? { ...d, selectedKids: kidRows.map((k) => k.id) } : d));

            const otherIds = Array.from(new Set(
                ((connRes.data as Record<string, unknown>[]) || []).map((r) =>
                    r.requester_id === user.id ? String(r.recipient_id) : String(r.requester_id)),
            ));
            if (otherIds.length === 0) return;
            const [memberRes, cgRes, householdIds] = await Promise.all([
                supabase.from('members_connected').select('id, first_name, last_name, avatar_url, role').in('id', otherIds),
                supabase.from('caregiver_profiles').select('user_id, hourly_rate').in('user_id', otherIds),
                // Build #29: household co-members default to Full
                // access in the share picker.
                fetchHouseholdCoMemberIds(user.id),
            ]);
            if (cancelled) return;
            const rateById = new Map(
                ((cgRes.data as Record<string, unknown>[]) || []).map((r) => [String(r.user_id), r.hourly_rate as number | null]),
            );
            const memberRows = (memberRes.data as Record<string, unknown>[]) || [];
            setConnections(memberRows.map((m) => ({
                id: String(m.id),
                name: memberLabel(m as never),
                role: (m.role as string) || null,
                inHousehold: householdIds.has(String(m.id)),
            })));
            setSitters(memberRows.map((m) => {
                const role = String(m.role || '');
                const isCaregiver = role === 'caregiver' || role === 'both' || rateById.has(String(m.id));
                return {
                    id: String(m.id),
                    name: memberLabel(m as never),
                    avatarUrl: (m.avatar_url as string) || null,
                    role: (m.role as string) || null,
                    isCaregiver,
                    rate: rateById.get(String(m.id)) ?? null,
                };
            }));
        })();
        return () => { cancelled = true; };
    }, [user?.id]);

    const visibleSitters = useMemo(
        () => sitters.filter((s) => s.isCaregiver || includeFriends),
        [sitters, includeFriends],
    );
    const friendCount = useMemo(() => sitters.filter((s) => !s.isCaregiver).length, [sitters]);

    const chosen = sitters.find((s) => s.id === chosenId) || null;

    // Rate defaulting is NOT done here anymore (build #22): it lives
    // inside sendCareRequestForNeed, so every send path — this form,
    // the need card, the interest inbox — defaults the same way.

    const handleDraft = (next: CareNeedDraft) => {
        setDraft(next);
    };

    const complete = draftIsComplete(draft) && (kids.length === 0 || draft.selectedKids.length > 0);
    const canSubmit = complete && !sending && (postToVillage || postToCommunity || !!chosenId);

    const handleSubmit = async () => {
        if (!user?.id || !canSubmit) return;
        setSending(true);
        setError(null);
        try {
            const kidsById = new Map(kids.map((k) => [k.id, k]));
            const payload = draftToPayload(draft, kidsById);
            const { data: need, error: insertError } = await supabase
                .from('care_needs')
                .insert({
                    ...payload,
                    member_id: user.id,
                    status: 'open',
                    is_active: true,
                    area_bucket: 'local',
                    // Audience (build #45): a community posting is
                    // discoverable by approved caregivers nearby
                    // through the staged preview only; everything
                    // else stays village_only, as before.
                    visibility: postToCommunity ? 'community' : 'village_only',
                })
                .select('id')
                .single();
            if (insertError || !need) throw insertError || new Error('Could not save the need.');

            const myName = 'A family in your village';
            const { data: me } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', user.id)
                .maybeSingle();
            const senderName = me ? memberLabel(me as never) : myName;
            const childrenText = String(payload.children_display || 'your children');

            // Every request goes out through the ONE shared generator
            // (build #22) — same facts, same words, job-detail link,
            // rate defaulting and the sitter email included. This form
            // used to write its own thinner notifications (no schedule,
            // no rate, a link to a list page).
            const { data: fullNeed } = await supabase
                .from('care_needs')
                .select('*')
                .eq('id', need.id)
                .single();

            if (postToCommunity) {
                // Community posting (build #45): nobody is notified.
                // The need is discoverable in eligible caregivers'
                // "Community requests near you" browsing, and hands
                // come back through the interest flow.
                setPostedCommunity(true);
            } else if (postToVillage) {
                const caregivers = sitters.filter((s) => s.isCaregiver);
                for (const c of caregivers) {
                    await sendCareRequestForNeed({
                        familyId: user.id,
                        familyName: { first_name: me?.first_name, last_name: me?.last_name },
                        need: fullNeed,
                        recipientId: c.id,
                    });
                }
                setPosted(true);
            } else if (chosen) {
                await sendCareRequestForNeed({
                    familyId: user.id,
                    familyName: { first_name: me?.first_name, last_name: me?.last_name },
                    need: fullNeed,
                    recipientId: chosen.id,
                });
                // Co-parent heads-up (round 2): the shared-with person
                // sees the booking from the start.
                if (draft.shareWithId) {
                    await supabase.from('notifications').insert({
                        user_id: draft.shareWithId,
                        type: 'village_update',
                        title: 'Childcare shared with you',
                        body: `${senderName} shared a childcare booking with you — ${childrenText}. It will appear on your home screen.`,
                        from_user_id: user.id,
                        care_need_id: need.id,
                        link: '/village',
                    });
                }
                setSentTo(chosen.name);
            }

            // Build #30: the shared-with person also gets an EMAIL —
            // until now the share reached them only in-app. When they
            // are not yet in the creator's household, the same share
            // moment writes their household invite and the email
            // promotes joining the shared family record. Best-effort:
            // neither step may fail the request that was just sent.
            if (draft.shareWithId) {
                const emailNeed = fullNeed || { ...payload, id: need.id };
                const offer = await offerHouseholdInvite(draft.shareWithId);
                void sendCareEventEmail({
                    recipientId: draft.shareWithId,
                    kind: 'care_shared',
                    senderName,
                    detailText: `${senderName} shared the care for ${childrenNamesOnly(emailNeed) || childrenText} with you — ${describeNeedSchedule(emailNeed)}.`,
                    needId: need.id,
                    accessText: accessLevelEmailLine(draft.shareAccess),
                    householdName: offer?.householdName ?? null,
                });
            }
        } catch (err) {
            console.error('Error creating care need:', err);
            setError('Something went wrong saving that. Please try again.');
        } finally {
            setSending(false);
        }
    };

    if (sentTo || posted || postedCommunity) {
        return (
            <div className="min-h-screen" style={{ background: 'var(--color-warm-white, #FFFAF5)' }}>
                <div style={{ maxWidth: 560, margin: '0 auto', padding: '48px 20px', textAlign: 'center' }}>
                    <div style={{ fontSize: 44 }} aria-hidden="true">✓</div>
                    <h1 className="font-display" style={{ color: '#1E6B4E', fontSize: 26, margin: '12px 0 8px' }}>
                        {postedCommunity ? 'Posted to the community' : posted ? 'Posted to your village' : `Request sent to ${sentTo}`}
                    </h1>
                    <p style={{ color: '#5b6f63', lineHeight: 1.6, margin: '0 0 24px' }}>
                        {postedCommunity
                            ? 'Approved caregivers near you can see it and let you know they are interested. You will get a notification when someone raises a hand, and you choose who to send the request to.'
                            : posted
                                ? 'Your connected caregivers can see it in their requests and let you know if they can help.'
                                : 'They will see it in their requests and can accept or decline. You will get a notification either way.'}
                    </p>
                    <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                        <Link
                            to="/care-needs"
                            style={{
                                background: '#1E6B4E', color: '#FFFAF5', padding: '12px 22px',
                                borderRadius: 999, fontWeight: 700, textDecoration: 'none',
                            }}
                        >
                            View my childcare needs
                        </Link>
                        <Link
                            to="/village"
                            style={{
                                background: '#fff', color: '#1E6B4E', padding: '12px 22px',
                                borderRadius: 999, fontWeight: 700, textDecoration: 'none',
                                border: '1px solid #E8DDD3',
                            }}
                        >
                            Back home
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen" style={{ background: 'var(--color-warm-white, #FFFAF5)' }}>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 16px 64px' }}>
                <h1 className="font-display" style={{ color: '#1E6B4E', fontSize: 28, margin: '0 0 6px' }}>
                    Add a childcare need
                </h1>
                <p style={{ color: '#5b6f63', margin: '0 0 22px', lineHeight: 1.55 }}>
                    Tell us what you need — then choose who it goes to.
                </p>

                <div style={{ background: '#fff', border: '1px solid #F0E7DC', borderRadius: 20, padding: 20, marginBottom: 18 }}>
                    <CareNeedEditor
                        draft={draft}
                        onChange={handleDraft}
                        kids={kids}
                        connections={connections}
                        idPrefix="plan"
                    />
                </div>

                <div style={{ background: '#fff', border: '1px solid #F0E7DC', borderRadius: 20, padding: 20 }}>
                    <h2 className="font-display" style={{ color: '#1E6B4E', fontSize: 19, margin: '0 0 4px' }}>
                        Who should this go to?
                    </h2>
                    <p style={{ color: '#5b6f63', fontSize: 14, margin: '0 0 14px', lineHeight: 1.5 }}>
                        Pick one of your caregivers — or post it and let them come to you.
                    </p>

                    {sitters.length === 0 ? (
                        <>
                            <p style={{ color: '#5b6f63', fontSize: 14, lineHeight: 1.55, margin: '0 0 14px' }}>
                                You have no connections yet. Once you connect with a caregiver, they will appear here — or post this to the community now.
                            </p>
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={postToCommunity}
                                    onChange={(e) => setPostToCommunity(e.target.checked)}
                                    style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                />
                                <span>
                                    <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                        Post to the community
                                    </span>
                                    <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                        Approved caregivers near you can say they are interested. They see the date, time, neighborhood, and your children&apos;s first names and ages — nothing else until you accept.
                                    </span>
                                </span>
                            </label>
                        </>
                    ) : (
                        <>
                            {!sitters.some((s) => s.isCaregiver) && (
                                <p style={{ color: '#5b6f63', fontSize: 14, lineHeight: 1.55, margin: '0 0 14px' }}>
                                    None of your connections are caregivers yet — you can still post this to your village.
                                </p>
                            )}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 10 }}>
                                {visibleSitters.map((s) => {
                                    const active = chosenId === s.id && !postToVillage;
                                    return (
                                        <button
                                            key={s.id}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => { setChosenId(s.id); setPostToVillage(false); setPostToCommunity(false); }}
                                            style={{
                                                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7,
                                                padding: '14px 8px 12px', borderRadius: 16, cursor: 'pointer',
                                                border: active ? '2px solid #1E6B4E' : '1px solid #E8DDD3',
                                                background: active ? '#E9F6F0' : '#fff',
                                            }}
                                        >
                                            {s.avatarUrl ? (
                                                <img src={s.avatarUrl} alt="" style={{ width: 52, height: 52, borderRadius: '50%', objectFit: 'cover' }} />
                                            ) : (
                                                <span style={{
                                                    width: 52, height: 52, borderRadius: '50%', background: '#8BD7C7',
                                                    color: '#17573F', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                    fontWeight: 800, fontSize: 17,
                                                }}>
                                                    {initials(s.name)}
                                                </span>
                                            )}
                                            <span style={{ fontSize: 13.5, fontWeight: 700, color: '#234434', textAlign: 'center', lineHeight: 1.25 }}>
                                                {s.name}
                                            </span>
                                            {s.rate != null && (
                                                <span style={{ fontSize: 12, color: '#5b6f63' }}>${s.rate}/hr</span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>

                            {friendCount > 0 && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, cursor: 'pointer', fontSize: 14, color: '#234434' }}>
                                    <input
                                        type="checkbox"
                                        checked={includeFriends}
                                        onChange={(e) => setIncludeFriends(e.target.checked)}
                                        style={{ width: 17, height: 17, accentColor: '#1E6B4E' }}
                                    />
                                    Include friends who can help
                                </label>
                            )}

                            <div style={{ borderTop: '1px solid #F0E7DC', marginTop: 16, paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
                                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={postToVillage}
                                        onChange={(e) => { setPostToVillage(e.target.checked); if (e.target.checked) { setChosenId(null); setPostToCommunity(false); } }}
                                        style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                    />
                                    <span>
                                        <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                            Post to my village instead
                                        </span>
                                        <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                            No one person in mind — every caregiver you are connected with gets notified and can let you know they are interested.
                                        </span>
                                    </span>
                                </label>
                                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={postToCommunity}
                                        onChange={(e) => { setPostToCommunity(e.target.checked); if (e.target.checked) { setChosenId(null); setPostToVillage(false); } }}
                                        style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                    />
                                    <span>
                                        <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                            Post to the community instead
                                        </span>
                                        <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                            Approved caregivers near you can say they are interested. They see the date, time, neighborhood, and your children&apos;s first names and ages — nothing else until you accept.
                                        </span>
                                    </span>
                                </label>
                            </div>
                        </>
                    )}

                    {error && (
                        <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: '16px 0 0' }}>{error}</p>
                    )}

                    <button
                        type="button"
                        onClick={handleSubmit}
                        disabled={!canSubmit}
                        style={{
                            marginTop: 20, width: '100%', padding: '14px 20px', borderRadius: 999, border: 'none',
                            background: canSubmit ? '#1E6B4E' : '#CFC8BE', color: '#FFFAF5',
                            fontSize: 16, fontWeight: 700, cursor: canSubmit ? 'pointer' : 'not-allowed',
                        }}
                    >
                        {sending ? 'Sending…' : postToCommunity ? 'Post to the community' : postToVillage ? 'Post to my village' : chosen ? `Send request to ${chosen.name}` : 'Choose who this goes to'}
                    </button>
                    {!complete && (
                        <p style={{ fontSize: 13, color: '#8a9a90', margin: '10px 0 0', textAlign: 'center' }}>
                            Fix the highlighted date or time above to send.
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
};

export default PlanSit;
