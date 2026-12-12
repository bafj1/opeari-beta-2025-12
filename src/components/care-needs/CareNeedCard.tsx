import type { CareNeed } from '../../types/careNeed';
import { Link } from 'react-router-dom';
import { MoreHorizontal, Edit2, Trash2, Archive, Users, UserPlus, Copy, Check, RefreshCw } from 'lucide-react';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import {
    accessLevelDetail,
    accessLevelLabel,
    accessLevelSentence,
    childrenAgesOnly,
    childrenDisplay,
    combinedRateText,
    communityRadiusWords,
    coParentAccessOf,
    describeNeedSchedule,
    durationBadgeLabel,
    kindChipStyle,
    kindLabel,
    languagesText,
    memberLabel,
    needTitle,
    pickerChipLabel,
    rateWithBasisText,
    CO_PARENT_ACCESS_LEVELS,
    type CoParentAccess,
} from '../../lib/sitHelpers';
import { checkCareNeedSafety, resendCareRequestForNeed, sendCareRequestForNeed, type SafetyBlock } from '../../lib/careRequests';
import { SafetySendGate } from './SafetyMinimumPrompt';
import { strings, useLang } from '../../lib/i18n';
import { isChildcareServiceType, serviceKindLabel } from '../../lib/serviceKinds';
import { connectedThroughLabel, distanceWords } from '../../lib/distance';

interface CareNeedCardProps {
    careNeed: CareNeed;
    onEdit?: (careNeed: CareNeed) => void;
    onDelete?: (id: string) => void | Promise<void>;
    // Wave 1: when this need has a booking, Delete is replaced by
    // Archive (the booking and its care record must survive). Pages
    // pass this wherever they pass onDelete.
    onArchive?: (id: string) => void | Promise<void>;
    // Read mode (build #28): the co-parent's view of a shared request.
    // Everything about the posting is visible — schedule, children,
    // notes, rate, who it went to and their status — but editing,
    // deleting, sending and inviting stay with the creator, so those
    // controls are not rendered at all.
    readOnly?: boolean;
    // Build #29: when the viewer is the person this request was
    // shared with, their creator-chosen access level. 'view' is
    // build #28's read mode; 'edit' adds the detail editor and the
    // send panel; 'full' adds dismiss/restore and delete. Enforced
    // by RLS — the card only renders what the level allows.
    accessLevel?: CoParentAccess;
    // Creator side: fired after the creator changes the share's
    // level from this card, so the parent list can refresh its copy.
    onShareAccessChange?: (needId: string, level: CoParentAccess) => void;
}

interface Person {
    id: string;
    name: string;
    firstName: string;
    avatarUrl: string | null;
    role: string;
    isSitter: boolean;
    hourlyRate: string | null;
    rateBasis: number | null;
    languages: string[];
    neighborhood: string | null;
    hadSit: boolean;
    sent: boolean;
    confirmed: boolean;
}

// ── Invite contact detection (build #24) ─────────────────────────
// The invite form has ONE field for "phone number or email". The
// kind is detected as the parent types — the field says which one
// it recognised — and anything unrecognisable is stopped at submit
// with a plain-language explanation. The field previously accepted
// any text at all, so a mistyped contact silently produced a dead
// invite link.
type InviteContactKind = 'email' | 'phone';

function detectInviteContactKind(raw: string): InviteContactKind | null {
    const value = raw.trim();
    if (!value) return null;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return 'email';
    // Phone: digits and phone punctuation only; 7–15 digits once the
    // punctuation and a leading US country code are stripped.
    if (/^\+?[\d\s().-]+$/.test(value)) {
        let digits = value.replace(/\D/g, '');
        if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
        if (digits.length >= 7 && digits.length <= 15) return 'phone';
    }
    return null;
}

export function CareNeedCard({ careNeed, onEdit, onDelete, onArchive, readOnly = false, accessLevel, onShareAccessChange }: CareNeedCardProps) {
    const { viewer } = useViewer();
    const lang = useLang();
    const NK = strings(lang).needKind;
    const myId = viewer?.member?.id;
    // Build #29 capability split. No accessLevel (and not the legacy
    // readOnly flag) means the viewer created this request and holds
    // every control. A shared viewer gets exactly their level:
    // details + sends at 'edit', commitments at 'full'.
    const myAccess: CoParentAccess | null = accessLevel ?? (readOnly ? 'view' : null);
    const isSharedView = myAccess !== null;
    const canEdit = !isSharedView || myAccess === 'edit' || myAccess === 'full';
    const canFull = !isSharedView || myAccess === 'full';
    const canSend = canEdit;
    // The request's creator. The "Sent to" derivation reads the
    // notifications the CREATOR sent — for the creator that is myId,
    // for the co-parent in read mode it is the creator's id (build
    // #28; the matching RLS policy admits both readers).
    const ownerId = careNeed.member_id;
    const [showMenu, setShowMenu] = useState(false);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [deleteError, setDeleteError] = useState(false);
    const [deleting, setDeleting] = useState(false);
    // Wave 1: a need with any booking on it is never deletable from
    // this card — deleting the row would cascade-destroy the booking
    // and its care record. It archives instead.
    const [hasBooking, setHasBooking] = useState(false);
    const [confirmingArchive, setConfirmingArchive] = useState(false);
    const [archiveError, setArchiveError] = useState(false);
    const [archiving, setArchiving] = useState(false);
    // Build #6: repost — refresh this same need's visibility (the
    // community feed orders by coalesce(reposted_at, created_at)
    // within tier + schedule fit). Never a duplicate row, never a
    // new notification; the per-person resend stays the nudge.
    const [repostedAt, setRepostedAt] = useState<string | null>(careNeed.reposted_at ?? null);
    const [reposting, setReposting] = useState(false);
    const [repostError, setRepostError] = useState(false);
    const [justReposted, setJustReposted] = useState(false);

    // Interest rows on this need (round 3 breakout): every status is
    // kept so the parent can act on pending hands, and dismissed ones
    // stay restorable — dismiss is a soft state, never a hard delete.
    interface InterestRow {
        caregiverId: string;
        status: string;
        name: string;
        firstName: string;
        role: string;
        hourlyRate: string | null;
        rateBasis: number | null;
        // Priority context (build #45): connections first, then
        // friends-of-friends with the path in words, then community;
        // distance in words when both zips are known.
        tier: number;
        viaLabel: string | null;
        distance: number | null;
    }
    const [interests, setInterests] = useState<InterestRow[]>([]);
    // Chunk 2 engagement (the creator's card only): how many real
    // caregiver views this need has had — only the poster sees the
    // count — and any pending rate proposals on an open-rate need,
    // which the poster confirms or declines right here.
    const [viewCount, setViewCount] = useState<number | null>(null);
    const [proposals, setProposals] = useState<{ id: string; caregiverId: string; name: string; rate: number }[]>([]);
    const [proposalBusy, setProposalBusy] = useState<string | null>(null);
    const [proposalError, setProposalError] = useState<string | null>(null);
    // Resend (nudge) state for the Sent-to breakout (build #38).
    const [resendingId, setResendingId] = useState<string | null>(null);
    const [resentId, setResentId] = useState<string | null>(null);
    // Send-time safety minimum on an existing need (2026-12-10):
    // a refused send, resend, widen, repost or invite lands here and
    // renders the inline prompt (owner) or the honest truth (shared
    // editor) right on the card. Nothing went out.
    const [safetyBlock, setSafetyBlock] = useState<SafetyBlock | null>(null);

    // "Sent to" — direct recipients with their live status. canSee
    // (build #38) is whether that person can actually open the
    // request: the job page reads through the connection policy, so
    // a waiting recipient with no connection (and no open, visible
    // posting covering her) cannot — the card says so instead of
    // implying delivery. Only the creator's card judges (the
    // connection rows are only readable by their parties); other
    // viewers get null and the plain status they have always seen.
    const [sentTo, setSentTo] = useState<{ id: string; name: string; firstName: string; canSee: boolean | null; status: 'waiting' | 'confirmed' | 'declined' }[]>([]);

    // Event-first send flow ("Your people for this event")
    const [showPeople, setShowPeople] = useState(false);
    const [people, setPeople] = useState<Person[] | null>(null);
    const [peopleLoading, setPeopleLoading] = useState(false);
    const [sendingId, setSendingId] = useState<string | null>(null);

    // Invite someone who is not on Opeari yet, tied to this need.
    const [inviteOpen, setInviteOpen] = useState(false);
    const [inviteName, setInviteName] = useState('');
    const [inviteContact, setInviteContact] = useState('');
    const [inviteBusy, setInviteBusy] = useState(false);
    const [inviteError, setInviteError] = useState<string | null>(null);
    const [inviteLink, setInviteLink] = useState<string | null>(null);
    const [inviteCopied, setInviteCopied] = useState(false);
    const [inviteMessage, setInviteMessage] = useState('');
    const [inviteMessageCopied, setInviteMessageCopied] = useState(false);

    // Live "this looks like an Email / a Phone" read on the contact
    // field, shown once the value is recognisable (build #24).
    const inviteContactKind = detectInviteContactKind(inviteContact);
    const inviteFirstName = inviteName.trim().split(/\s+/)[0] || '';

    // The ready-to-send message the parent copies and sends herself —
    // Opeari never sends it (no SMS provider; email auto-send is out
    // of scope). Prefilled from the need's real details: the children
    // line, the shared schedule wording, the neighborhood. Short on
    // purpose (build #33, Breada's wording): the link, the basics,
    // what happens once they're in — no error warnings, no expiry
    // lecture. The parent can edit it in the panel before copying.
    const buildInviteMessage = (inviteeName: string, link: string): string => {
        const first = inviteeName.split(/\s+/)[0] || inviteeName;
        // Chunk 2 privacy: the invite goes out before acceptance —
        // count + ages, never names.
        const children = childrenAgesOnly(careNeed) || 'your child';
        const hood = (viewer?.member?.neighborhood || '').trim();
        const place = hood || 'our neighborhood';
        return `Hi ${first} — here's your link for today: ${link} It shows the basics — ${children}, ${describeNeedSchedule(careNeed)}, ${place} — and will ask you to set up a quick login. It works a lot like Procare: once you're in you'll see the care details, and you can send updates and photos during the day. I'll approve you right away. Text me if anything looks off!`;
    };

    const createEventInvite = async () => {
        if (!myId || inviteBusy) return;
        const name = inviteName.trim();
        const contact = inviteContact.trim();
        if (!name) {
            setInviteError('Add their name first.');
            return;
        }
        if (!detectInviteContactKind(contact)) {
            setInviteError('That does not look like an email or a phone number yet. Use an email like name@example.com, or a phone number with 7 to 15 digits.');
            return;
        }
        setInviteBusy(true);
        setInviteError(null);
        try {
            const block = await checkCareNeedSafety(careNeed.id);
            setSafetyBlock(block);
            if (block) return;
            const token = `${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`;
            const { error } = await supabase.from('event_invites').insert({
                care_need_id: careNeed.id,
                inviter_member_id: myId,
                invitee_name: name,
                contact,
                token,
                status: 'pending',
            });
            if (error) throw error;
            const link = `${window.location.origin}/invite/${token}`;
            setInviteLink(link);
            setInviteMessage(buildInviteMessage(name, link));
        } catch (err) {
            console.error('Error creating event invite:', err);
            setInviteError('That invite could not be created. Please try again.');
        } finally {
            setInviteBusy(false);
        }
    };

    const copyInviteLink = async () => {
        if (!inviteLink) return;
        try {
            await navigator.clipboard.writeText(inviteLink);
            setInviteCopied(true);
            setTimeout(() => setInviteCopied(false), 2500);
        } catch {
            // Clipboard unavailable — the link stays visible to copy by hand.
        }
    };

    const copyInviteMessage = async () => {
        if (!inviteMessage) return;
        try {
            // The message carries the invite link inside it, so one
            // copy is the whole send.
            await navigator.clipboard.writeText(inviteMessage);
            setInviteMessageCopied(true);
            setTimeout(() => setInviteMessageCopied(false), 2500);
        } catch {
            // Clipboard unavailable — the message stays visible to copy by hand.
        }
    };

    const handleDelete = async () => {
        if (!onDelete) return;
        setDeleting(true);
        setDeleteError(false);
        try {
            await onDelete(careNeed.id);
            setShowMenu(false);
            setConfirmingDelete(false);
        } catch (err) {
            console.error('Error deleting care need:', err);
            setDeleteError(true);
        } finally {
            setDeleting(false);
        }
    };

    const handleArchive = async () => {
        if (!onArchive) return;
        setArchiving(true);
        setArchiveError(false);
        try {
            await onArchive(careNeed.id);
            setShowMenu(false);
            setConfirmingArchive(false);
        } catch (err) {
            console.error('Error archiving care need:', err);
            setArchiveError(true);
        } finally {
            setArchiving(false);
        }
    };

    // Build #6: the repost goes through the definer RPC (owner-only,
    // open needs) and comes back with the new reposted_at — the one
    // timestamp the community feed's freshness order reads.
    const handleRepost = async () => {
        if (reposting) return;
        setReposting(true);
        setRepostError(false);
        try {
            const block = await checkCareNeedSafety(careNeed.id);
            setSafetyBlock(block);
            if (block) { setShowMenu(false); return; }
            const { data, error } = await supabase.rpc('repost_care_need', { p_need_id: careNeed.id });
            if (error) throw error;
            setRepostedAt(typeof data === 'string' ? data : new Date().toISOString());
            setJustReposted(true);
            setShowMenu(false);
        } catch (err) {
            console.error('Error reposting care need:', err);
            setRepostError(true);
        } finally {
            setReposting(false);
        }
    };

    // Does any booking hang off this need? The sits read is RLS-gated
    // to bookings the viewer is part of — for the creator that is
    // every booking on their need. Only checked when the destructive
    // menu can render at all.
    useEffect(() => {
        if (!canFull || !onDelete) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('sits')
                .select('id')
                .eq('care_need_id', careNeed.id)
                .limit(1);
            if (!cancelled && data && data.length > 0) setHasBooking(true);
        })();
        return () => { cancelled = true; };
    }, [canFull, onDelete, careNeed.id]);

    // Expired: the need's dates are entirely in the past.
    const todayLocal = (() => {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    })();
    const lastDate = careNeed.end_date || careNeed.start_date;
    // Filled is its own end state (build #22): a booking completed for
    // this need — it is NOT "expired" just because its date passed.
    const isFilled = (careNeed.status || '') === 'filled';
    const isExpired = !isFilled && !!lastDate && lastDate < todayLocal;
    const isOpen = (careNeed.status || 'open') === 'open' && careNeed.is_active !== false;
    // Caretaker-services (2026-12-05): concierge kinds (doula /
    // overnight newborn / pet care) are matched by the Opeari team
    // by hand — on this card that means no audience toggle, no
    // send/invite actions and no repost; the kind is labeled so the
    // need never reads as a babysitting request.
    const isConciergeNeed = !isChildcareServiceType(careNeed.service_type);
    const conciergeLabel = serviceKindLabel(careNeed.service_type);

    const fetchInterested = useCallback(async () => {
        const { data } = await supabase
            .from('interest_requests')
            .select('caregiver_id, status')
            .eq('request_id', careNeed.id);
        if (!data || data.length === 0) { setInterests([]); return; }
        const ids = data.map(i => i.caregiver_id);
        const [{ data: members }, { data: profiles }, { data: contexts }] = await Promise.all([
            supabase.from('members_preview').select('id, first_name, last_initial, role, is_test').in('id', ids),
            supabase.from('caregiver_profiles').select('user_id, hourly_rate, rate_basis_children').in('user_id', ids),
            // Priority context (build #45), computed server-side.
            supabase.rpc('interest_context_for_parent', { p_need_ids: [careNeed.id] }),
        ]);
        // Test accounts never surface to real members (build #22).
        const visibleMembers = (members || []).filter(m => !m.is_test);
        const byId = new Map(visibleMembers.map(m => [m.id, m]));
        const rateById = new Map((profiles || []).map(p => [p.user_id, p.hourly_rate]));
        const basisById = new Map((profiles || []).map(p => [p.user_id, p.rate_basis_children]));
        const contextByCaregiver = new Map(
            ((contexts as any[]) || []).map(c => [c.caregiver_id, c]),
        );
        const rows = data
            .map(i => {
                const m = byId.get(i.caregiver_id) as any;
                if (!m) return null;
                const ctx = contextByCaregiver.get(i.caregiver_id);
                return {
                    caregiverId: i.caregiver_id,
                    status: i.status,
                    name: memberLabel(m),
                    firstName: (m.first_name || '').trim(),
                    role: m.role || 'caregiver',
                    hourlyRate: rateById.get(i.caregiver_id) ? String(rateById.get(i.caregiver_id)) : null,
                    rateBasis: basisById.get(i.caregiver_id) != null ? Number(basisById.get(i.caregiver_id)) : null,
                    tier: ctx?.tier ?? 3,
                    viaLabel: connectedThroughLabel(ctx ? { first_name: ctx.via_first_name, last_initial: ctx.via_last_initial } : null),
                    distance: ctx?.distance_miles ?? null,
                } as InterestRow;
            })
            .filter(Boolean) as InterestRow[];
        // Pending hands in priority order: connections, then
        // friends-of-friends, then community — nearest first.
        rows.sort((a, b) =>
            ((a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1))
            || (a.tier - b.tier)
            || ((a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY)),
        );
        setInterests(rows);
    }, [careNeed.id]);

    useEffect(() => { fetchInterested(); }, [fetchInterested]);

    const fetchEngagement = useCallback(async () => {
        if (isSharedView || !myId) return;
        try {
            const { data: stats } = await supabase
                .from('care_need_view_stats')
                .select('view_count')
                .eq('care_need_id', careNeed.id)
                .maybeSingle();
            if (stats) setViewCount(Number(stats.view_count) || 0);
            const { data: props } = await supabase
                .from('care_need_rate_proposals')
                .select('id, caregiver_id, rate')
                .eq('care_need_id', careNeed.id)
                .eq('status', 'pending')
                .order('created_at', { ascending: true });
            if (props && props.length > 0) {
                const ids = [...new Set(props.map(p => p.caregiver_id))];
                const { data: people } = await supabase
                    .from('members_preview')
                    .select('id, first_name, last_initial')
                    .in('id', ids);
                const byId = new Map((people || []).map(p => [p.id, p]));
                setProposals(props.map(p => ({
                    id: p.id,
                    caregiverId: p.caregiver_id,
                    name: byId.has(p.caregiver_id) ? memberLabel(byId.get(p.caregiver_id) as any) : 'A sitter',
                    rate: Number(p.rate),
                })));
            } else {
                setProposals([]);
            }
        } catch {
            // Engagement is a nicety — the card works without it.
        }
    }, [careNeed.id, myId, isSharedView]);

    useEffect(() => { fetchEngagement(); }, [fetchEngagement]);

    // Confirm or decline a proposed rate (chunk 2's one-step
    // counter; Build #3 makes the answer atomic). Confirming writes
    // the rate onto the need and tells the caregiver she can accept
    // at it; declining leaves the need open for a different proposal.
    // The state change runs through respond_to_rate_proposal — ONE
    // database transaction (proposal + need + retiring the need's
    // other pending proposals). The pre-Build #3 client sequence
    // could confirm the proposal, fail the need write UNCHECKED, and
    // still notify "Your rate was confirmed" (delta audit FE-H2):
    // a misled caregiver and a need with no rate. Here the
    // notification is written only after the settled state is known,
    // and a failure keeps the proposal on the card with an error
    // line instead of vanishing silently.
    const respondToProposal = async (proposalId: string, caregiverId: string, rate: number, confirm: boolean) => {
        setProposalBusy(proposalId);
        setProposalError(null);
        try {
            const { error: rpcError } = await supabase.rpc('respond_to_rate_proposal', {
                p_proposal_id: proposalId,
                p_confirm: confirm,
            });
            if (rpcError) {
                // Pre-migration database (the RPC not there yet):
                // the legacy two-step writes, but with BOTH steps'
                // errors checked — the FE-H2 hole stays closed even
                // on the fallback path.
                if ((rpcError as { code?: string }).code !== 'PGRST202') throw rpcError;
                const { error: proposalError2 } = await supabase
                    .from('care_need_rate_proposals')
                    .update({ status: confirm ? 'confirmed' : 'declined', responded_at: new Date().toISOString() })
                    .eq('id', proposalId);
                if (proposalError2) throw proposalError2;
                if (confirm) {
                    const { error: needError } = await supabase
                        .from('care_needs')
                        .update({ hourly_rate: rate, rate_mode: 'budget' })
                        .eq('id', careNeed.id);
                    if (needError) throw needError;
                }
            }
            const me = viewer?.member;
            // 'village_update', never 'care_need' (Dec 10 golden
            // path): a care_need notification with a /jobs/ link IS
            // the directed request itself — one per (recipient,
            // need) by unique index, and what the incoming-request
            // cards render. Writing the rate answer as one collided
            // with the original request and was lost. This is the
            // same convention sitActions uses for accept/decline
            // notices; the request's duplicate protection is
            // untouched.
            const { error: notifError } = await supabase.from('notifications').insert({
                user_id: caregiverId,
                type: 'village_update',
                title: confirm ? 'Your rate was confirmed' : 'Your proposed rate was not confirmed',
                body: confirm
                    ? `${me ? memberLabel(me) : 'The family'} confirmed your rate of $${Number.isInteger(rate) ? rate : rate.toFixed(2)}/hr — you can accept the request now.`
                    : `${me ? memberLabel(me) : 'The family'} did not confirm $${Number.isInteger(rate) ? rate : rate.toFixed(2)}/hr for this request. You can propose a different rate on the request.`,
                from_user_id: myId,
                care_need_id: careNeed.id,
                link: `/jobs/${careNeed.id}`,
            });
            if (notifError) {
                // The rate answer itself is settled — only the
                // notification failed. Log it; the caregiver still
                // sees the settled rate on the job page.
                console.error('Rate proposal settled but notification failed:', notifError);
            }
            setProposals(prev => prev.filter(p => p.id !== proposalId));
        } catch (err) {
            console.error('Error responding to a rate proposal:', err);
            setProposalError('That didn\u2019t go through — the proposal is still waiting. Please try again.');
        } finally {
            setProposalBusy(null);
        }
    };

    const loadPeople = useCallback(async () => {
        if (!myId) return;
        setPeopleLoading(true);
        try {
            const { data: conns } = await supabase
                .from('connections')
                .select('requester_id, recipient_id')
                .eq('status', 'accepted')
                .or(`requester_id.eq.${myId},recipient_id.eq.${myId}`);
            const otherIds = Array.from(new Set(
                (conns || []).map(c => (c.requester_id === myId ? c.recipient_id : c.requester_id))
            ));
            if (otherIds.length === 0) { setPeople([]); return; }

            const [{ data: members }, { data: profiles }, { data: pastSits }, { data: sentNotifs }, { data: needSits }] = await Promise.all([
                supabase.from('members_connected').select('id, first_name, last_name, avatar_url, role, neighborhood, languages').in('id', otherIds),
                supabase.from('caregiver_profiles').select('user_id, hourly_rate, rate_basis_children, languages').in('user_id', otherIds),
                supabase.from('sits').select('caregiver_member_id').eq('family_member_id', myId).in('caregiver_member_id', otherIds),
                supabase.from('notifications').select('user_id').eq('from_user_id', myId).eq('type', 'care_need').eq('care_need_id', careNeed.id),
                supabase.from('sits').select('caregiver_member_id').eq('care_need_id', careNeed.id),
            ]);
            const profileById = new Map((profiles || []).map(p => [p.user_id, p]));
            const satBefore = new Set((pastSits || []).map(s => s.caregiver_member_id));
            const sentTo = new Set((sentNotifs || []).map(n => n.user_id));
            const confirmedWith = new Set((needSits || []).map(s => s.caregiver_member_id));

            const list: Person[] = (members || []).map(m => {
                const prof = profileById.get(m.id);
                const langs = Array.from(new Set([...(m.languages || []), ...((prof?.languages as string[] | undefined) || [])]));
                const isSitter = m.role === 'caregiver' || m.role === 'both';
                return {
                    id: m.id,
                    name: memberLabel(m),
                    firstName: (m.first_name || '').trim(),
                    avatarUrl: m.avatar_url || null,
                    role: m.role || 'parent',
                    isSitter,
                    hourlyRate: prof?.hourly_rate ? String(prof.hourly_rate) : null,
                    rateBasis: prof?.rate_basis_children != null ? Number(prof.rate_basis_children) : null,
                    languages: langs,
                    neighborhood: m.neighborhood || null,
                    hadSit: satBefore.has(m.id),
                    sent: sentTo.has(m.id),
                    confirmed: confirmedWith.has(m.id),
                };
            });
            // Past sits with this family first, then alphabetical by first name.
            list.sort((a, b) => {
                if (a.hadSit !== b.hadSit) return a.hadSit ? -1 : 1;
                return a.firstName.localeCompare(b.firstName);
            });
            setPeople(list);
        } finally {
            setPeopleLoading(false);
        }
    }, [myId, careNeed.id]);

    useEffect(() => {
        // Keep the "Sent to" breakout current even before the panel
        // opens: recipients from the care_need notifications, status
        // from the need's sits (confirmed) and declined interest rows.
        if (!myId) return;
        (async () => {
            const { data } = await supabase
                .from('notifications')
                .select('user_id')
                .eq('from_user_id', ownerId)
                .eq('type', 'care_need')
                .eq('care_need_id', careNeed.id);
            const ids = Array.from(new Set((data || []).map(n => n.user_id).filter(Boolean)));
            if (ids.length === 0) { setSentTo([]); return; }
            const [{ data: members }, { data: needSits }, { data: declined }, { data: conns }] = await Promise.all([
                supabase.from('members_preview').select('id, first_name, last_initial').in('id', ids),
                supabase.from('sits').select('caregiver_member_id').eq('care_need_id', careNeed.id),
                supabase.from('interest_requests').select('caregiver_id').eq('request_id', careNeed.id).eq('status', 'declined'),
                // Build #38: who of these recipients is connected to
                // the creator (the read policy's key)? Only asked on
                // the creator's own card — a shared viewer cannot read
                // someone else's connection rows, and their card keeps
                // the plain status (canSee stays null).
                myId === ownerId
                    ? supabase.from('connections').select('requester_id, recipient_id')
                        .eq('status', 'accepted')
                        .or(`and(requester_id.eq.${ownerId},recipient_id.in.(${ids.join(',')})),and(recipient_id.eq.${ownerId},requester_id.in.(${ids.join(',')}))`)
                    : Promise.resolve({ data: null }),
            ]);
            const byId = new Map((members || []).map(m => [m.id, m]));
            const confirmedIds = new Set((needSits || []).map(s => s.caregiver_member_id));
            const declinedIds = new Set((declined || []).map(d => d.caregiver_id));
            const connectedIds = new Set<string>();
            (conns || []).forEach(c => {
                connectedIds.add(c.requester_id === ownerId ? c.recipient_id : c.requester_id);
            });
            // The other doors into this request: she is the co-parent,
            // or the posting itself is open and visible to caregivers
            // (a community posting opens the staged preview to her).
            const openVisible = (careNeed.status || 'open') === 'open'
                && (careNeed.visibility === 'public' || careNeed.visibility === 'caregivers' || careNeed.visibility === 'community');
            setSentTo(
                ids
                    .map(id => {
                        const m = byId.get(id) as any;
                        if (!m) return null;
                        return {
                            id,
                            name: memberLabel(m),
                            firstName: (m.first_name || '').trim(),
                            canSee: myId === ownerId
                                ? (connectedIds.has(id) || id === careNeed.co_parent_member_id || openVisible)
                                : null,
                            status: confirmedIds.has(id) ? 'confirmed' as const : declinedIds.has(id) ? 'declined' as const : 'waiting' as const,
                        };
                    })
                    .filter(Boolean) as { id: string; name: string; firstName: string; canSee: boolean | null; status: 'waiting' | 'confirmed' | 'declined' }[]
            );
        })();
    }, [myId, ownerId, careNeed.id, careNeed.co_parent_member_id, careNeed.status, careNeed.visibility]);

    // Shared view only: once a booking exists for this request, the card
    // leads to the care page — the same successor state the co-parent
    // gets from "Upcoming care" on their home (build #28). The sits
    // read is RLS-gated to bookings the viewer is part of.
    const [confirmedSitId, setConfirmedSitId] = useState<string | null>(null);
    useEffect(() => {
        if (!isSharedView) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('sits')
                .select('id')
                .eq('care_need_id', careNeed.id)
                .limit(1);
            if (!cancelled && data && data.length > 0) setConfirmedSitId(data[0].id);
        })();
        return () => { cancelled = true; };
    }, [isSharedView, careNeed.id]);

    // Build #29: the two names the share lines need — the creator's,
    // for the shared viewer's "Breada F. shared this with you" line,
    // and the co-parent's, for the creator's "Shared with Christian
    // J." line. Both resolve through members_preview (build #27).
    const [creatorName, setCreatorName] = useState<string | null>(null);
    const [coParentName, setCoParentName] = useState<string | null>(null);
    useEffect(() => {
        if (!isSharedView) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('members_preview')
                .select('first_name, last_initial')
                .eq('id', ownerId)
                .maybeSingle();
            if (!cancelled && data) setCreatorName(memberLabel(data));
        })();
        return () => { cancelled = true; };
    }, [isSharedView, ownerId]);
    useEffect(() => {
        if (isSharedView || !careNeed.co_parent_member_id) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('members_preview')
                .select('first_name, last_initial')
                .eq('id', careNeed.co_parent_member_id)
                .maybeSingle();
            if (!cancelled && data) setCoParentName(memberLabel(data));
        })();
        return () => { cancelled = true; };
    }, [isSharedView, careNeed.co_parent_member_id]);

    // The creator changing the share's level from this card: a plain
    // update of the one column (the level-change notification is a
    // database trigger, so it fires whoever saves the change).
    const [shareAccess, setShareAccess] = useState<CoParentAccess>(() => coParentAccessOf(careNeed));
    const [shareChangeOpen, setShareChangeOpen] = useState(false);
    const [shareSaving, setShareSaving] = useState(false);
    const [shareError, setShareError] = useState(false);
    useEffect(() => { setShareAccess(coParentAccessOf(careNeed)); }, [careNeed.co_parent_access]);
    const changeShareAccess = async (level: CoParentAccess) => {
        if (shareSaving || level === shareAccess) { setShareChangeOpen(false); return; }
        setShareSaving(true);
        setShareError(false);
        const { error } = await supabase
            .from('care_needs')
            .update({ co_parent_access: level })
            .eq('id', careNeed.id);
        setShareSaving(false);
        if (error) {
            console.error('Error changing share access:', error);
            setShareError(true);
            return;
        }
        setShareAccess(level);
        setShareChangeOpen(false);
        onShareAccessChange?.(careNeed.id, level);
    };

    // Audience (build #45): who can discover this need. The creator
    // (or an edit/full co-parent) can widen an open need to the
    // community or pull it back to the village at any time — one
    // column, saved on tap, same pattern as the share level above.
    const [audience, setAudience] = useState<'village' | 'community'>(
        careNeed.visibility === 'community' ? 'community' : 'village',
    );
    const [audienceSaving, setAudienceSaving] = useState(false);
    const [audienceError, setAudienceError] = useState(false);
    useEffect(() => {
        setAudience(careNeed.visibility === 'community' ? 'community' : 'village');
    }, [careNeed.visibility]);
    const changeAudience = async (next: 'village' | 'community') => {
        if (next === audience || audienceSaving) return;
        setAudienceSaving(true);
        setAudienceError(false);
        // Widening to the community exposes the need further, so it
        // meets the same safety minimum as a send. Pulling it back
        // to the village never waits on anything.
        if (next === 'community') {
            const block = await checkCareNeedSafety(careNeed.id);
            setSafetyBlock(block);
            if (block) { setAudienceSaving(false); return; }
        }
        const { error } = await supabase
            .from('care_needs')
            .update({ visibility: next === 'community' ? 'community' : 'village_only' })
            .eq('id', careNeed.id);
        setAudienceSaving(false);
        if (error) {
            console.error('Error changing audience:', error);
            setAudienceError(true);
            return;
        }
        setAudience(next);
    };

    const handleSend = async (person: Person) => {
        if (!myId || sendingId) return;
        setSendingId(person.id);
        try {
            // Rate defaulting lives inside sendCareRequestForNeed now
            // (build #22) — the need is sent as written.
            const { error, safetyBlock: block } = await sendCareRequestForNeed({
                familyId: myId,
                familyName: { first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name },
                need: careNeed,
                recipientId: person.id,
            });
            setSafetyBlock(block ?? null);
            if (!error) {
                setPeople(prev => (prev || []).map(p => (p.id === person.id ? { ...p, sent: true } : p)));
                // canSee: the send ensures the connection before the
                // notification exists (build #38), so a just-sent
                // request is openable by construction.
                setSentTo(prev => (prev.some(p => p.id === person.id) ? prev : [...prev, { id: person.id, name: person.name, firstName: person.firstName, canSee: true, status: 'waiting' as const }]));
            }
        } finally {
            setSendingId(null);
        }
    };

    // Build #38: open the invite panel from anywhere on the card —
    // the same open sequence the buttons beside "Find sitters" use
    // (build #36): people section open, people loaded, panel open.
    const openInvitePanel = () => {
        setShowPeople(true);
        if (!people) loadPeople();
        setInviteOpen(true);
    };

    // Build #38: resend (nudge) a waiting request. One fresh
    // notification — the resend path clears the pair's prior copy
    // first, so repeated taps never stack — and the connection is
    // re-ensured, so a request that was sent before it could be read
    // is readable from this tap on.
    const handleResend = async (person: { id: string; name: string }) => {
        if (!myId || resendingId) return;
        setResendingId(person.id);
        try {
            const { error, safetyBlock: block } = await resendCareRequestForNeed({
                familyId: myId,
                familyName: { first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name },
                need: careNeed,
                recipientId: person.id,
            });
            setSafetyBlock(block ?? null);
            if (!error) {
                setSentTo(prev => prev.map(p => (p.id === person.id ? { ...p, canSee: true } : p)));
                setResentId(person.id);
                setTimeout(() => setResentId(cur => (cur === person.id ? null : cur)), 3000);
            }
        } finally {
            setResendingId(null);
        }
    };

    // Dismiss / restore an expressed interest (soft state only).
    const setInterestStatus = async (caregiverId: string, status: 'dismissed' | 'pending') => {
        await supabase
            .from('interest_requests')
            .update({ status })
            .eq('request_id', careNeed.id)
            .eq('caregiver_id', caregiverId);
        await fetchInterested();
    };

    // Send a direct request to someone who raised their hand.
    const sendToInterested = (row: InterestRow) => {
        handleSend({
            id: row.caregiverId,
            name: row.name,
            firstName: row.firstName,
            avatarUrl: null,
            role: row.role,
            isSitter: row.role === 'caregiver' || row.role === 'both',
            hourlyRate: row.hourlyRate,
            rateBasis: row.rateBasis,
            languages: [],
            neighborhood: null,
            hadSit: false,
            sent: false,
            confirmed: false,
        });
    };

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'covered': return '#1E6B4E';
            case 'filled': return '#1E6B4E';
            case 'open': return '#F8C3B3';
            case 'closed': return '#D1D5DB';
            case 'active': return '#F8C3B3';
            case 'seeking': return '#F8C3B3';
            case 'matched': return '#1E6B4E';
            case 'confirmed': return '#1E6B4E';
            case 'past': return '#D1D5DB';
            case 'completed': return '#D1D5DB';
            default: return '#F8C3B3';
        }
    };
    const statusBorderColor = getStatusColor(careNeed.status || 'open');

    const badgeClass = (type: string) => {
        switch (type) {
            case 'one-time': return 'bg-[#F9E3D2] text-[#1e6b4e]';
            case 'temporary':
            case 'short-term': return 'bg-[#F8C3B3]/60 text-[#1e6b4e]';
            default: return 'bg-[#d8f5e5] text-[#1e6b4e]';
        }
    };
    const durationType = careNeed.duration_type || 'one-time';
    // The money line (build #49, reworked chunk 2): the hourly
    // suggestion and the overnight fee read together ("$25/hr +
    // $100/night"); an open-rate need says so; a direct send to a
    // rated sitter leaves the rate NULL and her profile rate is the
    // term, shown on the job and care pages.
    const rateLabel = combinedRateText(careNeed);

    // Shared view (build #28): the posting's own details, the way the
    // family wrote them — children as captured on the request, and
    // the notes with the "Children:" line removed (it is the children
    // row above, as on the job page).
    const readChildren = isSharedView ? childrenDisplay(careNeed) : null;
    const readNotes = isSharedView
        ? (careNeed.notes_for_caregiver || '')
            .split('\n')
            .filter((line: string) => !/^Children:\s*/.test(line.trim()))
            .join('\n')
            .trim()
        : '';

    return (
        <div
            className="bg-white rounded-[24px] border-l-[4px] border-y border-r border-[#8BD7C7] p-5 shadow-[0_10px_32px_rgba(30,107,78,0.14)] relative group"
            style={{ borderLeftColor: statusBorderColor }}
        >
            <div className="flex justify-between items-start">
                <div className="flex gap-3 min-w-0">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <h2 className="font-bold text-[#1e6b4e] text-base">
                                {needTitle(careNeed) || (isConciergeNeed ? conciergeLabel : kindLabel(careNeed))}
                            </h2>
                            {needTitle(careNeed) && !isConciergeNeed && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium" style={kindChipStyle(careNeed.kind || careNeed.care_type)}>
                                    {kindLabel(careNeed)}
                                </span>
                            )}
                            {isConciergeNeed && conciergeLabel && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium" style={{ backgroundColor: '#E9F6F0', color: '#1E6B4E' }}>
                                    {conciergeLabel}
                                </span>
                            )}
                            {careNeed.mothers_helper && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium" style={kindChipStyle('mothers_helper')}>
                                    Mother's helper
                                </span>
                            )}
                            {careNeed.overnight && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium inline-flex items-center gap-1" style={{ backgroundColor: '#1E6B4E', color: '#FFFAF5' }}>
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                        <path d="M20.6 14.5A8.5 8.5 0 1 1 9.5 3.4a7 7 0 1 0 11.1 11.1Z" fill="currentColor" />
                                    </svg>
                                    Overnight stay
                                </span>
                            )}
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${badgeClass(durationType)}`}>
                                {durationBadgeLabel(durationType, careNeed.start_date, careNeed.end_date)}
                            </span>
                            {isFilled && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold" style={{ backgroundColor: '#E9F6F0', color: '#1E6B4E' }}>
                                    Filled
                                </span>
                            )}
                            {isExpired && (
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold" style={{ backgroundColor: '#FDECEA', color: '#B3261E' }}>
                                    Expired
                                </span>
                            )}
                        </div>

                        {/* The human schedule leads — never a raw enum word. */}
                        <p className="text-[15px] font-bold text-[#1E6B4E] leading-snug" style={{ fontFamily: 'Inter, sans-serif' }}>
                            {describeNeedSchedule(careNeed)}
                            {rateLabel && (
                                <span className="text-[#546E5C] font-semibold"> · {rateLabel}</span>
                            )}
                        </p>
                        <SafetySendGate block={safetyBlock} isOwner={!isSharedView} />

                        {/* Shared view (build #28, levels #29): who
                            shared this and what the share lets me do,
                            then the rest of the posting — children,
                            the family's notes, and the way through to
                            the care page once the care is confirmed. */}
                        {isSharedView && (
                            <div className="mt-2.5" style={{ fontFamily: 'Inter, sans-serif' }}>
                                <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                                    <strong>{creatorName || 'Your partner'}</strong> shared this with you — {accessLevelSentence(myAccess as CoParentAccess)}.
                                </p>
                                {readChildren && (
                                    <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                                        <span className="text-[#546E5C] font-semibold">Children: </span>{readChildren}
                                    </p>
                                )}
                                {readNotes && (
                                    <div className="mt-1.5">
                                        <p className="text-xs font-bold uppercase tracking-wide text-[#546E5C] m-0 mb-0.5">Notes from the family</p>
                                        <p className="text-sm text-[#2F3E34] m-0 leading-relaxed" style={{ whiteSpace: 'pre-wrap' }}>{readNotes}</p>
                                    </div>
                                )}
                                {confirmedSitId && (
                                    <p className="m-0 mt-2">
                                        <Link
                                            to={`/sits/${confirmedSitId}`}
                                            className="text-sm font-bold text-[#1E6B4E] underline focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded"
                                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                        >
                                            Care confirmed — view the care page
                                        </Link>
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Sent to / Interested breakout (round 3):
                            who has it, what state it's in, and the
                            hands raised on a posted need — actionable
                            right here. */}
                        {sentTo.length > 0 && (
                            <div className="mt-2.5" style={{ fontFamily: 'Inter, sans-serif' }}>
                                <p className="text-xs font-bold uppercase tracking-wide text-[#546E5C] m-0 mb-1">Sent to</p>
                                {sentTo.map(p => (
                                    <div key={p.id}>
                                        <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                                            {p.name}{' '}
                                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${p.status === 'confirmed' ? 'bg-[#e8f5f0] text-[#17573F]' : p.status === 'declined' ? 'bg-[#FDECEA] text-[#9C4A1F]' : 'bg-[#F9E3D2] text-[#17573F]'}`}>
                                                {p.status === 'confirmed' ? 'Confirmed' : p.status === 'declined' ? 'Declined' : 'Waiting'}
                                            </span>
                                            {p.status === 'waiting' && canSend && (
                                                resentId === p.id ? (
                                                    <span className="text-[12px] font-bold text-[#1E6B4E]"> · Request resent</span>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleResend(p)}
                                                        disabled={resendingId === p.id}
                                                        className="text-[12px] font-bold text-[#1E6B4E] underline focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded disabled:opacity-60"
                                                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                                    >
                                                        {resendingId === p.id ? 'Resending…' : 'Resend request'}
                                                    </button>
                                                )
                                            )}
                                        </p>
                                        {p.status === 'waiting' && p.canSee === false && (
                                            <p className="text-[13px] text-[#9C4A1F] m-0 leading-relaxed">
                                                {p.name} can’t see this yet — waiting for {p.firstName || 'them'} to tap your invite.{' '}
                                                <button
                                                    type="button"
                                                    onClick={openInvitePanel}
                                                    className="font-bold text-[#1E6B4E] underline focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded"
                                                    style={{ fontFamily: 'Comfortaa, sans-serif', fontSize: 13 }}
                                                >
                                                    Resend invite
                                                </button>
                                            </p>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                        {interests.filter(r => r.status === 'pending').length > 0 && (
                            <div className="mt-2.5" style={{ fontFamily: 'Inter, sans-serif' }}>
                                <p className="text-xs font-bold uppercase tracking-wide text-[#546E5C] m-0 mb-1">Interested</p>
                                {interests.filter(r => r.status === 'pending').map(row => (
                                    <div key={row.caregiverId} className="flex items-center gap-2 flex-wrap py-1">
                                        <span className="text-sm font-semibold text-[#2F3E34]">{row.name}</span>
                                        {(row.viaLabel || row.tier === 1 || distanceWords(row.distance)) && (
                                            <span className="text-xs font-semibold text-[#1E6B4E]">
                                                {[row.tier === 1 ? 'Your connection' : row.viaLabel, distanceWords(row.distance)].filter(Boolean).join(' · ')}
                                            </span>
                                        )}
                                        {!canSend ? (
                                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#F9E3D2] text-[#17573F]">
                                                Interested
                                            </span>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    disabled={sendingId === row.caregiverId}
                                                    onClick={() => sendToInterested(row)}
                                                    className="px-3 py-1.5 rounded-full bg-[#1E6B4E] text-white text-[11px] font-bold hover:bg-[#155a3e] transition-colors disabled:opacity-50"
                                                    style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                                >
                                                    {sendingId === row.caregiverId ? 'Sending…' : 'Send request'}
                                                </button>
                                                {canFull && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setInterestStatus(row.caregiverId, 'dismissed')}
                                                        className="px-3 py-1.5 rounded-full bg-white border border-[#8bd7c7] text-[#1e6b4e] text-[11px] font-bold hover:bg-[#e8f5f0] transition-colors"
                                                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                                    >
                                                        Dismiss
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                        {canFull && interests.filter(r => r.status === 'dismissed').length > 0 && (
                            <div className="mt-2" style={{ fontFamily: 'Inter, sans-serif' }}>
                                <p className="text-xs font-bold uppercase tracking-wide text-[#546E5C]/70 m-0 mb-1">Dismissed</p>
                                {interests.filter(r => r.status === 'dismissed').map(row => (
                                    <div key={row.caregiverId} className="flex items-center gap-2 flex-wrap py-0.5">
                                        <span className="text-sm text-[#546E5C]">{row.name}</span>
                                        <button
                                            type="button"
                                            onClick={() => setInterestStatus(row.caregiverId, 'pending')}
                                            className="text-[12px] font-bold text-[#1E6B4E] underline"
                                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                        >
                                            Restore
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Chunk 2 engagement: the poster's view count and
                    pending rate proposals (creator's card only). */}
                {!isSharedView && (viewCount !== null || proposals.length > 0) && (
                    <div className="mt-3" style={{ fontFamily: 'Inter, sans-serif' }}>
                        {viewCount !== null && (
                            <p className="text-[13px] text-[#546E5C] m-0">
                                {viewCount > 0 ? `Viewed ${viewCount} time${viewCount === 1 ? '' : 's'} by caregivers` : 'Not viewed by a caregiver yet'}
                            </p>
                        )}
                        {proposals.map(p => (
                            <div key={p.id} className="flex items-center gap-2 flex-wrap mt-2 bg-[#FFFAF5] border border-[#F8C3B3] rounded-xl px-3 py-2">
                                <span className="text-sm text-[#2F3E34]">
                                    <strong>{p.name}</strong> proposed <strong>${Number.isInteger(p.rate) ? p.rate : p.rate.toFixed(2)}/hr</strong>
                                </span>
                                <button
                                    type="button"
                                    disabled={proposalBusy === p.id}
                                    onClick={() => respondToProposal(p.id, p.caregiverId, p.rate, true)}
                                    className="px-3 py-1.5 rounded-full bg-[#1e6b4e] text-white text-[11px] font-bold hover:bg-[#17573f] transition-colors disabled:opacity-50"
                                    style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    Confirm rate
                                </button>
                                <button
                                    type="button"
                                    disabled={proposalBusy === p.id}
                                    onClick={() => respondToProposal(p.id, p.caregiverId, p.rate, false)}
                                    className="px-3 py-1.5 rounded-full bg-white border border-[#8bd7c7] text-[#1e6b4e] text-[11px] font-bold hover:bg-[#e8f5f0] transition-colors disabled:opacity-50"
                                    style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    Decline
                                </button>
                            </div>
                        ))}
                        {proposalError && (
                            <p role="alert" className="text-[13px] m-0 mt-2" style={{ color: '#9C4A1F' }}>
                                {proposalError}
                            </p>
                        )}
                    </div>
                )}

                {/* Actions — the creator holds all of these; a shared
                    viewer sees Edit at 'edit'/'full' and the delete
                    menu only at 'full' (build #29). */}
                {canEdit && (
                <div className="flex items-center gap-2 shrink-0">
                    <button
                        onClick={() => onEdit?.(careNeed)}
                        className="p-3 text-gray-400 hover:text-[#1e6b4e] hover:bg-[#d8f5e5] rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                        aria-label="Edit care need"
                    >
                        <Edit2 className="w-4 h-4" />
                    </button>

                    {canFull && onDelete && (
                        <div className="relative">
                            <button
                                onClick={() => setShowMenu(!showMenu)}
                                className="p-3 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                aria-label="More actions"
                                aria-haspopup="true"
                                aria-expanded={showMenu}
                            >
                                <MoreHorizontal className="w-4 h-4" />
                            </button>

                            {showMenu && (
                                <>
                                    <div
                                        className="fixed inset-0 z-10"
                                        onClick={() => {
                                            setShowMenu(false);
                                            setConfirmingDelete(false);
                                            setDeleteError(false);
                                            setConfirmingArchive(false);
                                            setArchiveError(false);
                                        }}
                                    />
                                    <div className="absolute right-0 top-full mt-1 w-56 bg-white rounded-2xl shadow-[0_10px_32px_rgba(30,107,78,0.18)] border border-[#8BD7C7] z-20 p-3">
                                        {confirmingDelete ? (
                                            <div>
                                                <p className="text-sm text-[#2F3E34] mb-1 font-semibold">Delete this care need?</p>
                                                <p className="text-xs text-[#546E5C] mb-3">This removes it for good.</p>
                                                {deleteError && (
                                                    <p className="text-xs mb-3" style={{ color: '#B3261E' }}>
                                                        It could not be deleted. Please try again.
                                                    </p>
                                                )}
                                                <div className="flex gap-2">
                                                    <button
                                                        onClick={handleDelete}
                                                        disabled={deleting}
                                                        className="px-3 py-2 rounded-full text-xs font-semibold text-white disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                                        style={{ backgroundColor: '#B3261E' }}
                                                    >
                                                        {deleting ? 'Deleting...' : 'Delete'}
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setConfirmingDelete(false);
                                                            setDeleteError(false);
                                                        }}
                                                        disabled={deleting}
                                                        className="px-3 py-2 rounded-full text-xs font-semibold border border-[#8bd7c7] text-[#1e6b4e] disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : confirmingArchive ? (
                                            <div>
                                                <p className="text-sm text-[#2F3E34] mb-1 font-semibold">Archive this care need?</p>
                                                <p className="text-xs text-[#546E5C] mb-3">The booking and its care record stay saved. The request simply leaves your active list — the sitter is not notified.</p>
                                                {archiveError && (
                                                    <p className="text-xs mb-3" style={{ color: '#B3261E' }}>
                                                        It could not be archived. Please try again.
                                                    </p>
                                                )}
                                                <div className="flex gap-2">
                                                    <button
                                                        onClick={handleArchive}
                                                        disabled={archiving}
                                                        className="px-3 py-2 rounded-full text-xs font-semibold text-white disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                                        style={{ backgroundColor: '#1E6B4E' }}
                                                    >
                                                        {archiving ? 'Archiving...' : 'Archive'}
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setConfirmingArchive(false);
                                                            setArchiveError(false);
                                                        }}
                                                        disabled={archiving}
                                                        className="px-3 py-2 rounded-full text-xs font-semibold border border-[#8bd7c7] text-[#1e6b4e] disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                                {/* Build #6: repost — the
                                                    owner's refresh. Same
                                                    row, same audience; the
                                                    feed just sees it fresh
                                                    again. Owner-only: a
                                                    shared viewer never
                                                    reposts someone else's
                                                    need. */}
                                                {!isSharedView && careNeed.status === 'open' && !isConciergeNeed && (
                                                    <div className="border-b border-[#E8F5F0] mb-1 pb-1">
                                                        <button
                                                            onClick={handleRepost}
                                                            disabled={reposting}
                                                            className="w-full text-left px-2 py-2.5 text-sm hover:bg-[#fffaf5] rounded flex items-center gap-2 text-[#2F3E34] disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
                                                        >
                                                            <RefreshCw className="w-3.5 h-3.5" />
                                                            {reposting ? 'Reposting...' : 'Repost to my village'}
                                                        </button>
                                                        <p className="px-2 pb-1.5 text-xs text-[#546E5C] leading-relaxed">
                                                            Shows this need fresh again to your village
                                                            {careNeed.visibility === 'community' ? ' and nearby approved caregivers' : ''} — no new post, no duplicate.
                                                        </p>
                                                        {repostError && (
                                                            <p className="px-2 pb-1.5 text-xs" style={{ color: '#B3261E' }}>
                                                                It could not be reposted. Please try again.
                                                            </p>
                                                        )}
                                                    </div>
                                                )}
                                                {hasBooking ? (
                                                    // Wave 1: a booked need is never
                                                    // deletable here — the delete
                                                    // would cascade-destroy the
                                                    // booking and its care record.
                                                    // Archive is the only action.
                                                    onArchive ? (
                                                        <button
                                                            onClick={() => setConfirmingArchive(true)}
                                                            className="w-full text-left px-2 py-2.5 text-sm hover:bg-[#fffaf5] rounded flex items-center gap-2 text-[#2F3E34] focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
                                                        >
                                                            <Archive className="w-3.5 h-3.5" />
                                                            Archive
                                                        </button>
                                                    ) : null
                                                ) : (
                                                    <button
                                                        onClick={() => setConfirmingDelete(true)}
                                                        className="w-full text-left px-2 py-2.5 text-sm hover:bg-[#fffaf5] rounded flex items-center gap-2 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
                                                        style={{ color: '#B3261E' }}
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                        Delete
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>
                )}
            </div>

            {/* Build #6: the repost receipt — the refresh is a fact
                on the row, and the card says when it last happened. */}
            {!isSharedView && !isConciergeNeed && (justReposted || repostedAt) && careNeed.status === 'open' && (
                <div className="mt-3 pt-3 border-t border-[#E8F5F0]" style={{ fontFamily: 'Inter, sans-serif' }}>
                    <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                        {justReposted
                            ? <>Reposted just now — fresh again for your village{careNeed.visibility === 'community' ? ' and nearby approved caregivers' : ''}.</>
                            : <>Reposted {new Date(repostedAt!).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} — still the same post, shown fresh again.</>}
                    </p>
                </div>
            )}

            {/* Reliability build: the auto-reopen receipt — when a
                sitter cancellation or no-show put this need back
                live, the card says so plainly. The family's in-app
                notice carries the same fact; this is the standing
                line on the need itself. */}
            {!isSharedView && careNeed.reopened_at && careNeed.status === 'open' && (
                <div className="mt-3 pt-3 border-t border-[#E8F5F0]" style={{ fontFamily: 'Inter, sans-serif' }}>
                    <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                        Reopened {new Date(careNeed.reopened_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} after a cancellation — this need is live again, and the Opeari team has been alerted.
                        {/* Batch 2: backups-first, stated plainly on
                            the family's own card — their past sitters
                            and connected caregivers were asked first;
                            the community opening time shows while the
                            head-start is still running. */}
                        {careNeed.backups_asked_at && (
                            <> We asked your backups first — your past sitters and connected caregivers got the first chance to help.
                                {careNeed.community_opens_at && new Date(careNeed.community_opens_at).getTime() > Date.now() && (
                                    <> It opens to nearby caregivers at {new Date(careNeed.community_opens_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.</>
                                )}
                            </>
                        )}
                    </p>
                </div>
            )}

            {/* The creator's share line (build #29): who holds the
                share, at what level, and the way to change it. The
                change writes the one column; a database trigger tells
                the other parent it happened. */}
            {!isSharedView && careNeed.co_parent_member_id && (
                <div className="mt-3 pt-3 border-t border-[#E8F5F0]" style={{ fontFamily: 'Inter, sans-serif' }}>
                    <p className="text-sm text-[#2F3E34] m-0 leading-relaxed">
                        Shared with <strong>{coParentName || 'your partner'}</strong> — {accessLevelLabel(shareAccess)}
                        {' · '}
                        <button
                            type="button"
                            onClick={() => { setShareChangeOpen(o => !o); setShareError(false); }}
                            aria-expanded={shareChangeOpen}
                            className="font-bold text-[#1E6B4E] underline focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded"
                            style={{ fontFamily: 'Comfortaa, sans-serif', fontSize: 13 }}
                        >
                            Change
                        </button>
                    </p>
                    {shareError && (
                        <p role="alert" className="text-[13px] m-0 mt-2 rounded-lg px-3 py-2 leading-relaxed" style={{ color: '#B3261E', backgroundColor: '#FDECEA' }}>
                            That change could not be saved. Please try again.
                        </p>
                    )}
                    {shareChangeOpen && (
                        <div role="radiogroup" aria-label="Access level for the person you shared with" className="grid gap-2 mt-2.5">
                            {CO_PARENT_ACCESS_LEVELS.map(level => {
                                const active = shareAccess === level;
                                return (
                                    <button
                                        key={level}
                                        type="button"
                                        role="radio"
                                        aria-checked={active}
                                        disabled={shareSaving}
                                        onClick={() => changeShareAccess(level)}
                                        className="text-left rounded-xl px-3 py-2.5 disabled:opacity-50"
                                        style={{
                                            border: active ? '1.5px solid #1E6B4E' : '1px solid #E8DDD3',
                                            background: active ? '#E9F6F0' : '#fff',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <span className="block text-sm font-bold text-[#234434]">{accessLevelLabel(level)}</span>
                                        <span className="block text-[13px] text-[#546E5C] leading-relaxed mt-0.5">
                                            {accessLevelDetail(level)}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* ── Concierge kinds: no audience, no sending — the
                Opeari team matches these by hand. ── */}
            {canSend && isOpen && !isExpired && isConciergeNeed && (
                <div className="mt-3">
                    <p className="text-[13px] text-[#546E5C] leading-relaxed m-0" style={{ fontFamily: 'Inter, sans-serif' }}>
                        {NK.cardLine}
                    </p>
                </div>
            )}

            {/* ── Find sitters / your people for this event ── */}
            {canSend && isOpen && !isExpired && !isConciergeNeed && (
                <div className="mt-3">
                    {/* Audience (build #45): village is the default;
                        community widens discovery to approved
                        caregivers nearby, through the staged preview
                        only. */}
                    <div className="mb-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-[#546E5C] m-0 mb-1.5" style={{ fontFamily: 'Inter, sans-serif' }}>
                            Who can find this request
                        </p>
                        <div className="flex gap-2 flex-wrap" role="radiogroup" aria-label="Who can find this request">
                            {([
                                { key: 'village', label: 'My village' },
                                { key: 'community', label: 'Community' },
                            ] as const).map(opt => {
                                const active = audience === opt.key;
                                return (
                                    <button
                                        key={opt.key}
                                        type="button"
                                        role="radio"
                                        aria-checked={active}
                                        disabled={audienceSaving}
                                        onClick={() => changeAudience(opt.key)}
                                        className="px-4 py-2 rounded-full text-[13px] font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1 disabled:opacity-50"
                                        style={{
                                            fontFamily: 'Comfortaa, sans-serif',
                                            background: active ? '#1E6B4E' : '#fff',
                                            color: active ? '#fff' : '#1E6B4E',
                                            border: active ? '2px solid #1E6B4E' : '2px solid #8BD7C7',
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                        <p className="text-[13px] text-[#546E5C] leading-relaxed mt-1.5 mb-0" style={{ fontFamily: 'Inter, sans-serif' }}>
                            {audience === 'community'
                                ? `Approved caregivers ${communityRadiusWords(careNeed.kind || careNeed.care_type)} can see it and say they are interested. They see the date, time, neighborhood, and your children\u2019s first names and ages \u2014 nothing else until you accept.`
                                : 'Only your village \u2014 the people you send it to and your connections \u2014 can see this request.'}
                        </p>
                        {audienceError && (
                            <p className="text-[13px] text-[#9C4A1F] mt-1 mb-0" style={{ fontFamily: 'Inter, sans-serif' }}>
                                That change could not be saved. Please try again.
                            </p>
                        )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <button
                            type="button"
                            onClick={() => {
                                const next = !showPeople;
                                setShowPeople(next);
                                if (next && people === null) loadPeople();
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border-2 border-[#8bd7c7] text-[#1e6b4e] text-[13px] font-bold hover:bg-[#e8f5f0] transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                            aria-expanded={showPeople}
                        >
                            <Users className="w-4 h-4" />
                            Find sitters
                        </button>

                        {/* Second entry point to the same invite flow that
                            lives at the bottom of the people list (build
                            #36): the two ways to fill a need — someone in
                            your village, someone new — read as peers at the
                            top of the card. It opens the people section if
                            needed, then sets the same inviteOpen state the
                            bottom dashed button sets; the invite form
                            itself is not duplicated. */}
                        <button
                            type="button"
                            onClick={() => {
                                if (!showPeople) {
                                    setShowPeople(true);
                                    if (people === null) loadPeople();
                                }
                                setInviteOpen(true);
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border-2 border-dashed border-[#8bd7c7] text-[#1e6b4e] text-[13px] font-bold hover:bg-[#e8f5f0] transition-colors focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                            style={{ fontFamily: 'Comfortaa, sans-serif' }}
                        >
                            <UserPlus className="w-4 h-4" />
                            Invite someone new
                        </button>
                    </div>

                    {showPeople && (
                        <div className="mt-3 pt-3 border-t border-[#E8F5F0]">
                            <h3 className="text-sm font-bold text-[#1E6B4E] mb-2" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                Your people for this event
                            </h3>
                            {peopleLoading || people === null ? (
                                <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif' }}>Loading your people…</p>
                            ) : people.length === 0 ? (
                                <p className="text-sm text-[#546E5C]" style={{ fontFamily: 'Inter, sans-serif' }}>
                                    No connections yet. When you connect with sitters and friends, they will show up here.
                                </p>
                            ) : (
                                <div className="flex flex-col">
                                    {people.map((person, i) => {
                                        const langs = languagesText(person.languages);
                                        return (
                                            <div
                                                key={person.id}
                                                className="flex flex-wrap items-center gap-3 py-2.5"
                                                style={{ borderTop: i === 0 ? 'none' : '1px solid #E8F5F0', fontFamily: 'Inter, sans-serif' }}
                                            >
                                                <Link to={`/member/${person.id}`} className="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1" aria-label={`View ${person.name}'s profile`}>
                                                    {person.avatarUrl ? (
                                                        <img src={person.avatarUrl} alt="" className="w-10 h-10 rounded-full object-cover" style={{ border: '2px solid #8BD7C7' }} />
                                                    ) : (
                                                        <span className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-[15px] text-[#1E6B4E] bg-[#d8f5e5]" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                                            {person.firstName.charAt(0) || 'M'}
                                                        </span>
                                                    )}
                                                </Link>
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-semibold text-[#2F3E34] flex items-center gap-2 flex-wrap">
                                                        <Link to={`/member/${person.id}`} className="hover:underline focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded">
                                                            {person.name}
                                                        </Link>
                                                        {/* Same relationship logic as My Village
                                                            (build #24): a family connection reads
                                                            "Family" here too, never "Friend". */}
                                                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${pickerChipLabel(person) === 'Friend' ? 'bg-[#F8C3B3]/70 text-[#17573F]' : 'bg-[#e8f5f0] text-[#17573F]'}`}>
                                                            {pickerChipLabel(person)}
                                                        </span>
                                                    </p>
                                                    <p className="text-xs text-[#546E5C] leading-relaxed">
                                                        {[
                                                            person.isSitter && person.hourlyRate ? rateWithBasisText(person.hourlyRate, person.rateBasis) : null,
                                                            langs ? `Speaks ${langs}` : null,
                                                            person.neighborhood,
                                                        ].filter(Boolean).join(' · ')}
                                                    </p>
                                                </div>
                                                {person.confirmed ? (
                                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-[#e8f5f0] text-[#17573F] whitespace-nowrap" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                                        Care confirmed
                                                    </span>
                                                ) : person.sent ? (
                                                    <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-[#F9E3D2] text-[#17573F] whitespace-nowrap" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                                        Request sent
                                                    </span>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        disabled={sendingId === person.id}
                                                        onClick={() => handleSend(person)}
                                                        className="px-4 py-2 rounded-full bg-[#1E6B4E] text-white text-xs font-bold hover:bg-[#155a3e] transition-colors disabled:opacity-50 whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                                                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                                    >
                                                        {sendingId === person.id ? 'Sending…' : 'Send request'}
                                                    </button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Invite someone who is not on Opeari yet —
                                the invite is tied to this need, and the
                                request waits for them once they are in. */}
                            <div className="mt-4 pt-3 border-t border-[#E8F5F0]" style={{ fontFamily: 'Inter, sans-serif' }}>
                                {inviteLink ? (
                                    <div>
                                        <p className="text-sm font-semibold text-[#1E6B4E] m-0 mb-1" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                            Invite ready for {inviteName.trim()}
                                        </p>
                                        <p className="text-[13px] text-[#546E5C] m-0 mb-2 leading-relaxed">
                                            Edit it if you like, then copy and send it to {inviteFirstName || 'them'} — nothing has been sent yet. Once they join Opeari and are approved, this request will be waiting for them.
                                        </p>
                                        <textarea
                                            value={inviteMessage}
                                            onChange={(e) => setInviteMessage(e.target.value)}
                                            rows={5}
                                            aria-label="Message to send with the invite link"
                                            className="w-full rounded-xl border border-[#8bd7c7]/60 bg-[#FFFAF5] px-3.5 py-3 text-sm text-[#2F3E34] leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] mb-2"
                                        />
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <button
                                                type="button"
                                                onClick={copyInviteMessage}
                                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1E6B4E] text-white text-xs font-bold hover:bg-[#155a3e] transition-colors whitespace-nowrap"
                                                style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                            >
                                                {inviteMessageCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                                {inviteMessageCopied ? 'Copied' : 'Copy message'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={copyInviteLink}
                                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white border border-[#8bd7c7] text-[#1e6b4e] text-xs font-bold hover:bg-[#e8f5f0] transition-colors whitespace-nowrap"
                                                style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                            >
                                                {inviteCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                                {inviteCopied ? 'Copied' : 'Copy link'}
                                            </button>
                                        </div>
                                        <code className="block text-xs bg-[#e8f5f0] border border-[#8bd7c7]/40 rounded-lg px-2.5 py-2 break-all mt-2">{inviteLink}</code>
                                    </div>
                                ) : inviteOpen ? (
                                    <div>
                                        <p className="text-sm font-semibold text-[#1E6B4E] m-0 mb-2" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                            Invite someone new to this request
                                        </p>
                                        <div className="flex flex-col gap-2">
                                            <input
                                                type="text"
                                                value={inviteName}
                                                onChange={(e) => setInviteName(e.target.value)}
                                                placeholder="Their name"
                                                aria-label="Invitee name"
                                                className="w-full rounded-xl border border-[#8bd7c7]/50 px-3.5 py-2.5 text-sm text-[#2F3E34] focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
                                            />
                                            <input
                                                type="text"
                                                value={inviteContact}
                                                onChange={(e) => { setInviteContact(e.target.value); if (inviteError) setInviteError(null); }}
                                                placeholder="Phone number or email"
                                                aria-label="Invitee phone number or email"
                                                className="w-full rounded-xl border border-[#8bd7c7]/50 px-3.5 py-2.5 text-sm text-[#2F3E34] focus:outline-none focus:ring-2 focus:ring-[#1e6b4e]"
                                            />
                                            {inviteContactKind && (
                                                <p className="m-0" aria-live="polite">
                                                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#e8f5f0] text-[#17573F] text-[11px] font-bold" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                                        {inviteContactKind === 'email' ? 'Email' : 'Phone'}
                                                    </span>
                                                </p>
                                            )}
                                        </div>
                                        {inviteError && (
                                            <p role="alert" className="text-[13px] m-0 mt-2 rounded-lg px-3 py-2 leading-relaxed" style={{ color: '#B3261E', backgroundColor: '#FDECEA' }}>{inviteError}</p>
                                        )}
                                        <div className="flex items-center gap-2 mt-3">
                                            <button
                                                type="button"
                                                disabled={inviteBusy}
                                                onClick={createEventInvite}
                                                className="px-4 py-2 rounded-full bg-[#1E6B4E] text-white text-xs font-bold hover:bg-[#155a3e] transition-colors disabled:opacity-50"
                                                style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                            >
                                                {inviteBusy ? 'Creating…' : 'Create invite link'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { setInviteOpen(false); setInviteError(null); }}
                                                className="px-4 py-2 rounded-full bg-white border border-[#8bd7c7] text-[#1e6b4e] text-xs font-bold hover:bg-[#e8f5f0] transition-colors"
                                                style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setInviteOpen(true)}
                                        className="inline-flex items-center gap-2 px-4 py-2 rounded-full border-2 border-dashed border-[#8bd7c7] text-[#1e6b4e] text-[13px] font-bold hover:bg-[#e8f5f0] transition-colors"
                                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                    >
                                        <UserPlus className="w-4 h-4" />
                                        Invite someone new
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
