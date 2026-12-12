import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import CareNeedEditor, {
    draftIsComplete,
    draftToPayload,
    emptyDraft,
    needToDraft,
    type CareNeedDraft,
    type EditorConnection,
    type EditorKid,
} from '../components/care-needs/CareNeedEditor';
import type { CareNeed } from '../types/careNeed';
import { accessLevelEmailLine, bookingTotalText, childrenNamesOnly, communityRadiusWords, describeNeedSchedule, memberLabel, moneyText, rateWithBasisText, sessionHours } from '../lib/sitHelpers';
import { fetchHouseholdCoMemberIds, offerHouseholdInvite } from '../lib/household';
import { sendCareEventEmail } from '../lib/notifications';
import { sendCareRequestForNeed } from '../lib/careRequests';
import { ageInMonths } from '../lib/playIdeas';
import { strings, useLang } from '../lib/i18n';
import { ONB } from '../lib/onboardingModel';
import { onboardingLang } from '../lib/onboardingEsGate';
import { isChildcareServiceType } from '../lib/serviceKinds';
import { HOME_PAGE_BACKGROUND } from '../components/Dashboard/homeChrome';
import ThirdAdultPrompt from '../components/care-needs/ThirdAdultPrompt';
import SafetyMinimumPrompt from '../components/care-needs/SafetyMinimumPrompt';

/**
 * "Add a childcare need" — the ONE create form (round 3 rebuild).
 * Step 1 is the shared CareNeedEditor (the same component the Edit
 * modal uses). Step 2 (build #49) asks the two questions a parent
 * actually has: "Have someone in mind?" — connected caregivers as
 * photo cards (friends only behind an explicit toggle), or inviting
 * someone new, which saves the need and lands on its card where the
 * invite is created — and "No one in mind?" — "Post to my
 * caregivers", where the need goes out to every connected caregiver
 * with one notification each and surfaces in their requests, or
 * "Post to caregivers near me" (build #45's community posting,
 * renamed chunk 2), where the need is written with visibility
 * 'community', nobody is notified, and approved caregivers near the
 * family discover it through the staged preview in their "Community
 * requests near you" section (the radius follows the kind of care,
 * build #49). Friends are never a posting audience by default
 * (chunk 2) — the "Also ask my friends" opt-in adds them.
 *
 * The insert writes children_display at creation (round-2 contract);
 * since chunk 2, pre-acceptance surfaces render only the count and
 * ages from it (childrenAgesOnly) — names unlock at acceptance.
 */

interface SitterOption {
    id: string;
    name: string;
    avatarUrl: string | null;
    role: string | null;
    isCaregiver: boolean;
    rate: number | null;
    rateBasis: number | null;
}

const initials = (name: string) =>
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

const PlanSit: React.FC = () => {
    const { user } = useAuth();
    const navigate = useNavigate();
    // Home v2 pilot: "Book {sitter} again" on the home's most-recent
    // card lands here as /plan?sitter=<memberId>. Once the sitter
    // list loads, that sitter's card is preselected below — the
    // parent still fills in the new date and time, and can tap a
    // different card to change their mind. Applied once, on arrival.
    const [searchParams] = useSearchParams();
    const preselectSitterId = searchParams.get('sitter');
    const preselectApplied = useRef(false);
    const [fromBookAgain, setFromBookAgain] = useState(false);
    // Batch 2 (one-tap rebook): the completed care page and History
    // land here as /plan?sitter=<memberId>&fromSit=<sitId>. Once the
    // base data loads, the draft is pre-filled from that booking's
    // need — children, details, the brief, the agreed rate as the
    // suggestion — with the date and time left EMPTY to pick fresh.
    const fromSitId = searchParams.get('fromSit');
    const rebookApplied = useRef(false);
    const [isRebook, setIsRebook] = useState(false);
    const [kidsLoaded, setKidsLoaded] = useState(false);
    const [draft, setDraft] = useState<CareNeedDraft>(() => emptyDraft([]));
    const [kids, setKids] = useState<EditorKid[]>([]);
    const [connections, setConnections] = useState<EditorConnection[]>([]);
    const [sitters, setSitters] = useState<SitterOption[]>([]);
    const [chosenId, setChosenId] = useState<string | null>(null);
    const [includeFriends, setIncludeFriends] = useState(false);
    const [postToVillage, setPostToVillage] = useState(false);
    const [postToCommunity, setPostToCommunity] = useState(false);
    // Chunk 2 audience model: posting goes to CAREGIVERS by default.
    // Friends are a separate, explicit opt-in — a parent may not
    // want friends knowing she is looking for care at all.
    const [askFriends, setAskFriends] = useState(false);
    // Chunk 2 send picker: the family's most recent completed
    // booking per caregiver — "Last booked Nov 29" on the card, and
    // the sort that puts recent sitters first.
    const [lastBooked, setLastBooked] = useState<Map<string, { date: string; sitId: string }>>(new Map());
    // Build #49: "invite someone new" — the invite itself is created
    // on the saved need's card (the flow that already exists), so
    // this mode just saves the need and lands there.
    const [inviteNew, setInviteNew] = useState(false);
    const [sending, setSending] = useState(false);
    const [sentTo, setSentTo] = useState<string | null>(null);
    const [posted, setPosted] = useState(false);
    const [postedCommunity, setPostedCommunity] = useState(false);
    // Caretaker-services (2026-12-05): a concierge kind (doula /
    // overnight newborn / pet care) was saved for hand-matching.
    const [sentConcierge, setSentConcierge] = useState(false);
    const lang = useLang();
    const NK = strings(lang).needKind;
    const [error, setError] = useState<string | null>(null);
    const [safetyOk, setSafetyOk] = useState(false);
    const [kidsLoadFailed, setKidsLoadFailed] = useState(false);
    const [kidsReloads, setKidsReloads] = useState(0);
    const safetyT = ONB[onboardingLang(lang)]; // #148 safety strings gated; existing PlanSit Spanish keeps lang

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
            // A failed kids read is not "no children" (verifier round
            // 2): childcare stays blocked with a retry instead of a
            // picker-less dead end. Concierge kinds name no child.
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
            setKidsLoaded(true);
            setDraft((d) => (d.selectedKids.length === 0 ? { ...d, selectedKids: kidRows.map((k) => k.id) } : d));

            // Chunk 2: completed bookings with each caregiver, for
            // the picker's "Last booked" line and sort. Best-effort —
            // the picker works without it.
            try {
                const { data: doneSits } = await supabase
                    .from('sits')
                    .select('id, caregiver_member_id, sit_date')
                    .eq('family_member_id', user.id)
                    .eq('status', 'completed')
                    .order('sit_date', { ascending: false });
                if (!cancelled && doneSits) {
                    const map = new Map<string, { date: string; sitId: string }>();
                    for (const s of doneSits as Record<string, unknown>[]) {
                        const cid = String(s.caregiver_member_id);
                        if (!map.has(cid) && s.sit_date) {
                            map.set(cid, { date: String(s.sit_date), sitId: String(s.id) });
                        }
                    }
                    setLastBooked(map);
                }
            } catch { /* picker nicety only */ }

            const otherIds = Array.from(new Set(
                ((connRes.data as Record<string, unknown>[]) || []).map((r) =>
                    r.requester_id === user.id ? String(r.recipient_id) : String(r.requester_id)),
            ));
            if (otherIds.length === 0) return;
            const [memberRes, cgRes, householdIds, pastSharesRes] = await Promise.all([
                supabase.from('members_connected').select('id, first_name, last_name, avatar_url, role').in('id', otherIds),
                supabase.from('caregiver_profiles').select('user_id, hourly_rate, rate_basis_children').in('user_id', otherIds),
                // Build #29: household co-members default to Full
                // access in the share picker.
                fetchHouseholdCoMemberIds(user.id),
                // Build #49: people this parent has shared care with
                // before — the share picker's one-tap shortlist.
                supabase
                    .from('care_needs')
                    .select('co_parent_member_id')
                    .eq('member_id', user.id)
                    .not('co_parent_member_id', 'is', null),
            ]);
            if (cancelled) return;
            const sharedBeforeIds = new Set(
                ((pastSharesRes.data as Record<string, unknown>[]) || []).map((r) => String(r.co_parent_member_id)),
            );
            const rateById = new Map(
                ((cgRes.data as Record<string, unknown>[]) || []).map((r) => [String(r.user_id), r.hourly_rate as number | null]),
            );
            const basisById = new Map(
                ((cgRes.data as Record<string, unknown>[]) || []).map((r) => [String(r.user_id), r.rate_basis_children as number | null]),
            );
            const memberRows = (memberRes.data as Record<string, unknown>[]) || [];
            setConnections(memberRows.map((m) => ({
                id: String(m.id),
                name: memberLabel(m as never),
                role: (m.role as string) || null,
                inHousehold: householdIds.has(String(m.id)),
                sharedBefore: sharedBeforeIds.has(String(m.id)),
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
                    rateBasis: basisById.get(String(m.id)) ?? null,
                };
            }));
        })();
        return () => { cancelled = true; };
    }, [user?.id, kidsReloads]);

    // Apply the "Book again" preselection exactly once, when the
    // sitter list first contains the requested sitter. If that sitter
    // is a friend rather than a caregiver, open the friends toggle too
    // so the preselected card is actually visible.
    useEffect(() => {
        if (preselectApplied.current || !preselectSitterId || sitters.length === 0) return;
        const match = sitters.find((s) => s.id === preselectSitterId);
        if (!match) return;
        preselectApplied.current = true;
        if (!match.isCaregiver) setIncludeFriends(true);
        setChosenId(match.id);
        setPostToVillage(false);
        setFromBookAgain(true);
    }, [preselectSitterId, sitters]);

    // Batch 2: apply the rebook pre-fill exactly once, after the
    // kids load (the draft's children are matched against them).
    // The booking must be the viewer's own completed care — any
    // other row (someone else's, a stale link) simply leaves the
    // plain form standing. The home and address are NOT copied:
    // they live on the family's profile, the packet's one source,
    // and the sitter reads them there at booking time as always.
    useEffect(() => {
        if (!fromSitId || !user?.id || !kidsLoaded || rebookApplied.current) return;
        rebookApplied.current = true;
        (async () => {
            const { data: sit } = await supabase
                .from('sits')
                .select('id, family_member_id, caregiver_member_id, care_need_id, agreed_rate')
                .eq('id', fromSitId)
                .maybeSingle();
            if (!sit || sit.family_member_id !== user.id) return;
            let next: CareNeedDraft | null = null;
            if (sit.care_need_id) {
                const { data: need } = await supabase
                    .from('care_needs')
                    .select('*')
                    .eq('id', sit.care_need_id)
                    .maybeSingle();
                if (need) {
                    next = needToDraft(need as unknown as CareNeed, kids.map((k) => k.id));
                    // The source need's own children, matched back
                    // to today's kid rows by first name (the need
                    // stores the display line, not ids). No match
                    // keeps needToDraft's all-kids default.
                    const tokens = String((need as Record<string, unknown>).children_display || '')
                        .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
                    const matched = kids.filter((k) =>
                        tokens.includes((k.name || '').split(/\s+/)[0].toLowerCase()));
                    if (matched.length > 0) next.selectedKids = matched.map((k) => k.id);
                }
            }
            if (!next) next = emptyDraft(kids.map((k) => k.id));
            // Date and time start EMPTY — the parent picks them
            // fresh (the settled validations apply at submit:
            // at least an hour's notice, within 60 days).
            next.startDate = '';
            next.endDate = '';
            next.startTime = '';
            next.endTime = '';
            // The rate: last time's agreed rate, carried as the
            // family's SUGGESTION — the budget field's own framing
            // ("a starting point your sitter sees before they
            // accept"), proposals open so she can answer with her
            // own rate and the family confirms before anything is
            // booked. Her profile rate is never written anywhere.
            if (sit.agreed_rate != null && Number(sit.agreed_rate) > 0) {
                next.rate = String(sit.agreed_rate);
            }
            next.allowProposals = true;
            setDraft(next);
            setIsRebook(true);
        })();
    }, [fromSitId, user?.id, kidsLoaded, kids]);

    const visibleSitters = useMemo(() => {
        const filtered = sitters.filter((s) => s.isCaregiver || includeFriends);
        // Chunk 2: caregivers the family has actually booked come
        // first, most recent booking first — recognition beats
        // alphabet when a parent is rebooking.
        return [...filtered].sort((a, b) => {
            const da = lastBooked.get(a.id)?.date || '';
            const db = lastBooked.get(b.id)?.date || '';
            if (da && db) return db.localeCompare(da);
            if (da) return -1;
            if (db) return 1;
            return 0;
        });
    }, [sitters, includeFriends, lastBooked]);
    const friendCount = useMemo(() => sitters.filter((s) => !s.isCaregiver).length, [sitters]);

    const chosen = sitters.find((s) => s.id === chosenId) || null;

    // Build #49, completed by Build #3: a DIRECT send — one specific
    // person picked, not a posting, not an invite — never shows rate
    // UI. A sitter with a profile rate settles the editor's rate
    // section to her rate as text (rateContext); a person with no
    // rate on file gets the honest no-rate state instead (directNoRate)
    // — the send proceeds and no number is invented. Posting keeps
    // the budget + propose editor.
    const directTarget = chosen && !postToVillage && !postToCommunity && !inviteNew ? chosen : null;
    const chosenRateNum = directTarget ? Number(directTarget.rate) : NaN;
    const chosenHasRate = isFinite(chosenRateNum) && chosenRateNum > 0;
    // Batch 2: a REBOOK is the one directed send that carries a
    // family number — last time's agreed rate, pre-filled as the
    // suggestion the budget field exists for. So in rebook mode
    // the rate section stays the editor's own (budget + proposals),
    // and neither contextual state applies: what is shown — the
    // suggestion, editable — is what gets saved (build #3's
    // honesty rule, honored the other way).
    const rateContext = !isRebook && directTarget && chosenHasRate
        ? {
            sitterFirstName: directTarget.name.split(/\s+/)[0] || directTarget.name,
            sitterRate: chosenRateNum,
            sitterRateBasis: directTarget.rateBasis,
        }
        : null;
    const directNoRate = !isRebook && directTarget && !chosenHasRate
        ? { sitterFirstName: directTarget.name.split(/\s+/)[0] || directTarget.name }
        : null;

    // Build #2 (story pass): the money summary the family sees BEFORE
    // sending — rate × hours = total from the shared helper (the same
    // math the caregiver's accept screen shows), who gets paid, and
    // the settled cancellation term. Au pair care has no hourly rate
    // (the editor says so) and monthly nanny rates don't multiply by
    // session hours, so both degrade to a plain line.
    const moneySummary = ((): { main: string; sub?: string; cancel?: string } | null => {
        if (draft.kind === 'au_pair') return null;
        const perSession = draft.mode !== 'once' ? ' per session' : '';
        const overnightRate = draft.overnight ? draft.overnightRate : null;
        const cancelGeneric = 'If you cancel within 24 hours of the start, we recommend sending your sitter 1 hour at the agreed rate as a courtesy. Cancelling earlier costs nothing.';
        if (rateContext) {
            const total = bookingTotalText({
                rate: rateContext.sitterRate, startTime: draft.startTime, endTime: draft.endTime, overnightRate,
                basisChildren: rateContext.sitterRateBasis,
            });
            return {
                main: total
                    ? `${rateContext.sitterFirstName}'s rate: ${total}${perSession}`
                    : `${rateContext.sitterFirstName}'s rate: ${rateWithBasisText(rateContext.sitterRate, rateContext.sitterRateBasis)}`,
                sub: `You pay ${rateContext.sitterFirstName} directly — Opeari takes no cut of care pay.`,
                cancel: `If you cancel within 24 hours of the start, we recommend sending ${rateContext.sitterFirstName} 1 hour at her rate (${moneyText(rateContext.sitterRate)}) as a courtesy. Cancelling earlier costs nothing.`,
            };
        }
        if (directNoRate) {
            // Build #3: a direct send to someone with no rate on file
            // — no total exists and none is invented. The pay-directly
            // fact and the cancellation rule still get stated.
            return {
                main: `${directNoRate.sitterFirstName} hasn't set a rate yet — no total to show.`,
                sub: `You pay ${directNoRate.sitterFirstName} directly — Opeari takes no cut of care pay.`,
                cancel: cancelGeneric,
            };
        }
        if (draft.rateBasis === 'monthly') {
            const r = draft.rate.trim() === '' ? NaN : Number(draft.rate);
            if (!isFinite(r) || r <= 0) return null;
            return {
                main: `Monthly rate: ${moneyText(r)}`,
                sub: 'You and your caregiver work out the schedule together. Families pay caregivers directly — Opeari takes no cut of care pay.',
            };
        }
        if (draft.allowProposals && !(draft.rate.trim() !== '' && Number(draft.rate) > 0)) {
            return {
                main: 'No rate set — caregivers propose their rate, and you confirm it before anything is booked.',
                cancel: cancelGeneric,
            };
        }
        const budget = draft.rate.trim() === '' ? NaN : Number(draft.rate);
        if (!isFinite(budget) || budget <= 0 || sessionHours(draft.startTime, draft.endTime) === null) {
            // Build #3: no budget stated and proposals off — the
            // money box still says the true thing (nothing is set;
            // the rate is agreed between the family and the
            // caregiver) instead of disappearing.
            if (!draft.allowProposals) {
                return {
                    main: 'No rate set — you and your caregiver agree the rate between you.',
                    cancel: cancelGeneric,
                };
            }
            return null;
        }
        const total = bookingTotalText({
            rate: budget, startTime: draft.startTime, endTime: draft.endTime, overnightRate,
        });
        if (!total) return null;
        return {
            main: `Your suggested budget: ${total}${perSession}`,
            sub: draft.allowProposals
                ? 'A caregiver can accept it or propose a different rate — you confirm the final rate before anything is booked.'
                : 'Your caregiver accepts at this budget or declines — the rate is settled before anything is booked.',
            cancel: cancelGeneric,
        };
    })();

    // Rate defaulting is NOT done here (build #22, reworked #49):
    // a direct send to a rated sitter leaves the need's rate NULL —
    // her profile rate is the term, stated in the request and
    // rendered by the job/care pages (build #26). If the parent
    // typed a suggestion before picking her, it is set aside here
    // so what was shown ("her rate, nothing to fill in") is what
    // gets saved.

    const handleDraft = (next: CareNeedDraft) => {
        setDraft(next);
    };

    // Batch 2: a date and both times must actually be picked —
    // draftIsComplete treats an empty field as incomplete-but-not-
    // invalid (the rebook form starts with all three blank), and
    // an un-picked schedule must never reach the insert.
    const schedulePicked = !!draft.startDate && !!draft.startTime && !!draft.endTime;
    // Concierge kinds name no child (a pet-care need has none; a
    // postpartum need is about the parent), so the children gate
    // does not apply to them — and there is no audience to pick:
    // the need goes to the Opeari team, full stop.
    const isConcierge = !isChildcareServiceType(draft.serviceKind);
    const complete = draftIsComplete(draft) && schedulePicked && (isConcierge || (!kidsLoadFailed && safetyOk && draft.selectedKids.length > 0)); // 2026-12-10 safety minimum: zero children no longer passes
    const canSubmit = complete && !sending && (isConcierge || postToVillage || postToCommunity || inviteNew || !!chosenId);

    const handleSubmit = async () => {
        if (!user?.id || !canSubmit) return;
        setSending(true);
        setError(null);
        try {
            const kidsById = new Map(kids.map((k) => [k.id, k]));
            const payload = draftToPayload(draft, kidsById);
            if (directTarget && !isRebook && !isConcierge) {
                payload.hourly_rate = null;
                // Chunk 2, completed by Build #3: EVERY direct send
                // stamps the mode, rated or not, so every surface can
                // tell "her rate is the term" from "a budget was
                // set". A direct send never carries a family number —
                // if the parent typed a suggestion before picking her,
                // it is set aside here (the editor showed none).
                // Batch 2's rebook is the single exception, and it
                // is not one in spirit: the editor SHOWED the number
                // (last time's agreed rate in the budget field), so
                // what was shown is what gets saved — the payload
                // keeps draftToPayload's suggestion + 'open' mode.
                payload.rate_mode = 'sitter';
            }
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
                    visibility: !isConcierge && postToCommunity ? 'community' : 'village_only',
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

            let goInvite = false;
            // Build #10 (F3): whether the co-parent's in-app share
            // notice already went out — the direct-send branch below
            // sends its own; every other branch gets it beside the
            // share email, so no path shares silently in-app.
            let shareNoticeSent = false;
            if (isConcierge) {
                // Concierge kinds: the need is saved village_only
                // and flagged by its service_type; the Opeari team
                // matches by hand from the operator view. Nobody is
                // notified and nothing is posted — the co-parent
                // share below still runs (sharing with a partner is
                // the family's own business, not an audience).
                setSentConcierge(true);
            } else if (postToCommunity) {
                // Community posting (build #45): nobody is notified.
                // The need is discoverable in eligible caregivers'
                // "Community requests near you" browsing, and hands
                // come back through the interest flow. Chunk 2: if
                // the parent opted friends in, her friend connections
                // still get the request directly — they can help or
                // pass it to someone they trust.
                if (askFriends) {
                    for (const f of sitters.filter((s) => !s.isCaregiver)) {
                        await sendCareRequestForNeed({
                            familyId: user.id,
                            familyName: { first_name: me?.first_name, last_name: me?.last_name },
                            need: fullNeed,
                            recipientId: f.id,
                        });
                    }
                }
                setPostedCommunity(true);
            } else if (postToVillage) {
                // Chunk 2: a village post goes to connected
                // CAREGIVERS — friends join only via the opt-in.
                const recipients = sitters.filter((s) => s.isCaregiver || askFriends);
                for (const c of recipients) {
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
                    shareNoticeSent = true;
                }
                setSentTo(chosen.name);
            } else if (inviteNew) {
                // Build #49: nothing is sent yet — the need is saved
                // and the parent lands on its card, where the invite
                // is created and tied to this request.
                goInvite = true;
            }

            // Build #30: the shared-with person also gets an EMAIL —
            // until now the share reached them only in-app. When they
            // are not yet in the creator's household, the same share
            // moment writes their household invite and the email
            // promotes joining the shared family record. Best-effort:
            // neither step may fail the request that was just sent.
            if (draft.shareWithId) {
                const emailNeed = fullNeed || { ...payload, id: need.id };
                // Build #10 (F3): the posted branches (village /
                // community / invite) never sent the in-app share
                // notice — only the email below. The co-parent who
                // lives in the app gets the notice on every path.
                if (!shareNoticeSent) {
                    await supabase.from('notifications').insert({
                        user_id: draft.shareWithId,
                        type: 'village_update',
                        title: 'Childcare shared with you',
                        body: `${senderName} shared a childcare booking with you — ${childrenText}. It will appear on your home screen.`,
                        from_user_id: user.id,
                        care_need_id: need.id,
                        link: `/care-needs#need-${need.id}`,
                    });
                }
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

            if (goInvite) {
                navigate(`/care-needs#need-${need.id}`);
                return;
            }
        } catch (err) {
            console.error('Error creating care need:', err);
            setError('Something went wrong saving that. Please try again.');
        } finally {
            setSending(false);
        }
    };

    if (sentTo || posted || postedCommunity || sentConcierge) {
        return (
            <div className="min-h-screen" style={{ background: HOME_PAGE_BACKGROUND }}>
                <div style={{ maxWidth: 560, margin: '0 auto', padding: '48px 20px', textAlign: 'center' }}>
                    <div style={{ fontSize: 44 }} aria-hidden="true">✓</div>
                    <h1 className="font-display" style={{ color: '#1E6B4E', fontSize: 26, margin: '12px 0 8px' }}>
                        {sentConcierge ? NK.doneTitle : postedCommunity ? 'Posted to caregivers near you' : posted ? 'Posted to your caregivers' : `Request sent to ${sentTo}`}
                    </h1>
                    <p style={{ color: '#5b6f63', lineHeight: 1.6, margin: '0 0 24px' }}>
                        {sentConcierge
                            ? NK.doneBody
                            : postedCommunity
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
                            {sentConcierge ? 'View my care needs' : 'View my childcare needs'}
                        </Link>
                        <Link
                            to="/village"
                            style={{
                                background: '#fff', color: '#1E6B4E', padding: '12px 22px',
                                borderRadius: 999, fontWeight: 700, textDecoration: 'none',
                                border: '1px solid #8BD7C7',
                            }}
                        >
                            Back home
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    // Build #49: the "invite someone new" choice in the
    // "Have someone in mind?" path — a toggle like the posting
    // choices: picking it clears the other targets, and submitting
    // saves the need and lands on its card to create the invite.
    const inviteNewButton = (
        <div style={{ marginTop: 14 }}>
            <button
                type="button"
                aria-pressed={inviteNew}
                onClick={() => {
                    if (!inviteNew) { setChosenId(null); setPostToVillage(false); setPostToCommunity(false); }
                    setInviteNew(!inviteNew);
                }}
                style={{
                    display: 'inline-flex', alignItems: 'center', gap: 8,
                    padding: '10px 16px', borderRadius: 999, cursor: 'pointer',
                    border: inviteNew ? '2px solid #1E6B4E' : '2px dashed #8BD7C7',
                    background: inviteNew ? '#E9F6F0' : '#fff',
                    color: '#1E6B4E', fontSize: 14, fontWeight: 700,
                }}
            >
                Invite someone new
            </button>
            {inviteNew && (
                <p style={{ color: '#5b6f63', fontSize: 13.5, lineHeight: 1.5, margin: '8px 0 0' }}>
                    We will save this need and take you to its card, where you create the invite — the request waits for them there.
                </p>
            )}
        </div>
    );

    return (
        <div className="min-h-screen" style={{ background: HOME_PAGE_BACKGROUND }}>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 16px 64px' }}>
                <h1 className="font-display" style={{ color: '#1E6B4E', fontSize: 28, margin: '0 0 6px' }}>
                    {isConcierge ? 'Add a care need' : 'Add a childcare need'}
                </h1>
                <p style={{ color: '#5b6f63', margin: '0 0 22px', lineHeight: 1.55 }}>
                    {isConcierge ? 'Tell us what you need — our team will take it from there.' : 'Tell us what you need — then choose who it goes to.'}
                </p>

                <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 24, padding: 20, marginBottom: 18, boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                    <CareNeedEditor
                        draft={draft}
                        onChange={handleDraft}
                        kids={kids}
                        connections={connections}
                        idPrefix="plan"
                        rateContext={rateContext}
                        directNoRate={directNoRate}
                    />
                </div>

                <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 24, padding: 20, boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                    {isConcierge ? (
                    <>
                    <h2 className="font-display" style={{ color: '#1E6B4E', fontSize: 19, margin: '0 0 4px' }}>
                        {NK.planHeading}
                    </h2>
                    <p style={{ color: '#5b6f63', fontSize: 14, margin: '0 0 14px', lineHeight: 1.5 }}>
                        {NK.planBody}
                    </p>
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
                        {sending ? 'Sending…' : NK.planSend}
                    </button>
                    {!complete && (
                        <p style={{ fontSize: 13, color: '#8a9a90', margin: '10px 0 0', textAlign: 'center' }}>
                            Fix the highlighted date or time above to send.
                        </p>
                    )}
                    </>
                    ) : (
                    <>
                    <h2 className="font-display" style={{ color: '#1E6B4E', fontSize: 19, margin: '0 0 4px' }}>
                        Have someone in mind?
                    </h2>
                    <p style={{ color: '#5b6f63', fontSize: 14, margin: '0 0 14px', lineHeight: 1.5 }}>
                        Send it straight to one of your caregivers — or invite someone new. Caregivers you have booked before come first.
                    </p>

                    {fromBookAgain && chosen && (
                        <p style={{ background: '#E9F6F0', border: '1px solid #8BD7C7', color: '#17573F', fontSize: 13.5, fontWeight: 600, borderRadius: 12, padding: '10px 14px', margin: '0 0 14px', lineHeight: 1.5 }}>
                            {isRebook
                                ? <>Booking again with {chosen.name} — we filled in the details from your last care together, including last time&rsquo;s rate as your suggestion. Just pick the new date and time above; everything can still be changed.</>
                                : <>Booking again with {chosen.name} — their card is picked below. Add the new date and time above, or tap someone else to change it.</>}
                        </p>
                    )}

                    {sitters.length === 0 ? (
                        <>
                            <p style={{ color: '#5b6f63', fontSize: 14, lineHeight: 1.55, margin: 0 }}>
                                You have no connections yet. Once you connect with a caregiver, they will appear here — or invite someone new, or post it below.
                            </p>
                            {inviteNewButton}
                        </>
                    ) : (
                        <>
                            {!sitters.some((s) => s.isCaregiver) && (
                                <p style={{ color: '#5b6f63', fontSize: 14, lineHeight: 1.55, margin: '0 0 14px' }}>
                                    None of your connections are caregivers yet — you can still post it to caregivers near you below.
                                </p>
                            )}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: 10 }}>
                                {visibleSitters.map((s) => {
                                    const active = chosenId === s.id && !postToVillage;
                                    const last = lastBooked.get(s.id);
                                    const lastLabel = last
                                        ? new Date(`${last.date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                                        : null;
                                    return (
                                        <div
                                            key={s.id}
                                            role="button"
                                            tabIndex={0}
                                            aria-pressed={active}
                                            onClick={() => { setChosenId(s.id); setPostToVillage(false); setPostToCommunity(false); setInviteNew(false); }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    setChosenId(s.id); setPostToVillage(false); setPostToCommunity(false); setInviteNew(false);
                                                }
                                            }}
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
                                                <span style={{ fontSize: 12, color: '#5b6f63' }}>{rateWithBasisText(s.rate, s.rateBasis)}</span>
                                            )}
                                            {lastLabel && (
                                                <span style={{ fontSize: 11.5, color: '#5b6f63' }}>Last booked {lastLabel}</span>
                                            )}
                                            <span style={{ display: 'flex', gap: 10, fontSize: 11.5, fontWeight: 700 }}>
                                                <Link
                                                    to={`/member/${s.id}`}
                                                    onClick={(e) => e.stopPropagation()}
                                                    style={{ color: '#1E6B4E', textDecoration: 'underline' }}
                                                >
                                                    Profile
                                                </Link>
                                                {last && (
                                                    <Link
                                                        to={`/sits/${last.sitId}`}
                                                        onClick={(e) => e.stopPropagation()}
                                                        style={{ color: '#1E6B4E', textDecoration: 'underline' }}
                                                    >
                                                        Last session
                                                    </Link>
                                                )}
                                            </span>
                                        </div>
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

                            {inviteNewButton}
                        </>
                    )}

                    <div style={{ borderTop: '1px solid #F0E7DC', marginTop: 18, paddingTop: 16 }}>
                        <h2 className="font-display" style={{ color: '#1E6B4E', fontSize: 19, margin: '0 0 4px' }}>
                            No one in mind?
                        </h2>
                        <p style={{ color: '#5b6f63', fontSize: 14, margin: '0 0 14px', lineHeight: 1.5 }}>
                            Post it instead — to your own caregivers, or to approved caregivers near you. Posting never goes to friends unless you ask it to, below.
                        </p>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={postToVillage}
                                    onChange={(e) => { setPostToVillage(e.target.checked); if (e.target.checked) { setChosenId(null); setPostToCommunity(false); setInviteNew(false); } }}
                                    style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                />
                                <span>
                                    <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                        Post to my caregivers
                                    </span>
                                    <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                        No one person in mind — every caregiver you are connected with gets notified and can let you know they are interested. Friends are not included.
                                    </span>
                                </span>
                            </label>
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    checked={postToCommunity}
                                    onChange={(e) => { setPostToCommunity(e.target.checked); if (e.target.checked) { setChosenId(null); setPostToVillage(false); setInviteNew(false); } }}
                                    style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                />
                                <span>
                                    <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                        Post to caregivers near me
                                    </span>
                                    <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                        Approved caregivers {communityRadiusWords(draft.kind)} can say they are interested. They see the date, time, neighborhood, and how many children you have and their ages — never their names, and nothing else until you accept.
                                    </span>
                                </span>
                            </label>
                            {(postToVillage || postToCommunity) && friendCount > 0 && (
                                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={askFriends}
                                        onChange={(e) => setAskFriends(e.target.checked)}
                                        style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                                    />
                                    <span>
                                        <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 15 }}>
                                            Also ask my friends
                                        </span>
                                        <span style={{ display: 'block', fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                            Optional — your friend connections get the request too. They can help themselves, or pass it to a caregiver they trust.
                                        </span>
                                    </span>
                                </label>
                            )}
                        </div>
                    </div>

                    {error && (
                        <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: '16px 0 0' }}>{error}</p>
                    )}

                    {moneySummary && (
                        <div style={{ marginTop: 18, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 16, padding: '14px 16px' }}>
                            <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#17573F', lineHeight: 1.5 }}>
                                {moneySummary.main}
                            </p>
                            {moneySummary.sub && (
                                <p style={{ margin: '6px 0 0', fontSize: 13.5, color: '#41604e', lineHeight: 1.55 }}>
                                    {moneySummary.sub}
                                </p>
                            )}
                            {moneySummary.cancel && (
                                <p style={{ margin: '6px 0 0', fontSize: 13.5, color: '#41604e', lineHeight: 1.55 }}>
                                    {moneySummary.cancel}
                                </p>
                            )}
                        </div>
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
                        {sending ? 'Sending…' : postToCommunity ? 'Post to caregivers near me' : postToVillage ? 'Post to my caregivers' : inviteNew ? 'Save and invite someone new' : chosen ? `Send request to ${chosen.name}` : 'Choose who this goes to'}
                    </button>
                    {!complete && (
                        <p style={{ fontSize: 13, color: '#8a9a90', margin: '10px 0 0', textAlign: 'center' }}>
                            Fix the highlighted date or time above to send.
                        </p>
                    )}
                    </>
                    )}
                </div>

                {/* Build #10 (G-E): the reachable-third-adult prompt —
                    booking time is when both parents going out is
                    concrete. Skippable, never blocks the send above,
                    and silent forever once a second emergency contact
                    is on file. */}
                {kidsLoadFailed && !isConcierge && (
                    <div style={{ marginTop: 18 }}>
                        <p role="alert" style={{ color: '#9C4A1F', fontSize: 14, margin: 0, lineHeight: 1.5 }}>{safetyT.safetyKidsLoadFailed}</p>
                        <button type="button" onClick={() => setKidsReloads(n => n + 1)} style={{ marginTop: 10, padding: '10px 20px', borderRadius: 999, border: 'none', background: '#1E6B4E', color: '#FFFAF5', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>{safetyT.retry}</button>
                    </div>
                )}
                {/* Profile-wide, not selected-only: a need stores
                        a children display line, not child ids, so the
                        existing-need send check judges the whole
                        profile. Same set here, or a saved need could
                        be unsendable. */}
                {!isConcierge && (
                    <SafetyMinimumPrompt selectedKidIds={[]} onReady={setSafetyOk}
                        onKidAdded={(k) => { setKids(prev => [...prev, k]); setDraft(d => ({ ...d, selectedKids: [...d.selectedKids, k.id] })); }} />
                )}
                <div style={{ marginTop: 18 }}>
                    <ThirdAdultPrompt />
                </div>
            </div>
        </div>
    );
};

export default PlanSit;
