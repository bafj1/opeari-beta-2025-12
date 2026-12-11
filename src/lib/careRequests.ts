import { supabase } from './supabase';
import { childrenAgesOnly, combinedRateText, describeNeedSchedule, memberLabel, needTitle, rateText } from './sitHelpers';
import { sendCareEventEmail } from './notifications';
import { isChildcareServiceType } from './serviceKinds';

// Event-first send flow: a family sends a request for an EXISTING care
// need to one of their people. This is the ONE place a directed
// request is generated (build #22) — the plan form, the need card, the
// member profile and the family home's interest inbox all call it, so
// every request notification carries the same facts in the same words:
// structured children (count + ages from the need's captured display
// — chunk 2: names never appear before acceptance), the schedule,
// and the rate.
//
// Rate handling lives here too (build #49): the sitter sets her
// rate, so a directed send never writes a rate onto the need. When
// the need carries no rate of its own, the request the sitter sees
// states HER profile rate — looked up for display only, never
// persisted. The job page and care page render the same fallback
// (build #26), so the money fact reads identically everywhere while
// care_needs.hourly_rate stays the family's suggestion and nothing
// more.
//
// The notification deep-links to the job detail (/jobs/<needId>) —
// never to a home page — and the sitter also gets an email: discovery
// can't depend on her opening the app.
//
// Build #38: this choke point also guarantees the recipient can open
// what she was sent — the connection the job page's read policy
// requires is ensured server-side before the notification exists,
// and the (recipient, need) pair gets exactly one request
// notification no matter how many paths fire at once. The resend
// (resendCareRequestForNeed) is the one deliberate exception: it
// clears the pair's prior copy and writes one fresh notification.

export interface CareNeedLite {
    id: string;
    member_id: string;
    duration_type?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    days_needed?: string[] | null;
    start_time?: string | null;
    end_time?: string | null;
    notes_for_caregiver?: string | null;
    children_display?: string | null;
    title?: string | null;
    service_type?: string | null;
    hourly_rate?: number | string | null;
    overnight?: boolean | null;
    overnight_rate?: number | string | null;
    rate_mode?: string | null;
}

// Concierge containment (caretaker-services, 2026-12-05): a need
// whose kind the Opeari team matches by hand (birth doula,
// postpartum doula, overnight newborn care, pet care) is NEVER
// sent to a caregiver — not from the plan form, not from the need
// card, not from a member profile, not from anywhere. This
// generator is the one choke point every directed send flows
// through, so the refusal lives here. Callers that pass a lite
// need without the kind get it read back from the row: every
// legitimate sender can read their own need, and an unreadable
// row fails CLOSED rather than sending blind.
// Send-time safety minimum for an EXISTING need (2026-12-10,
// verifier round 2). The form gate only covers create and owner
// edit; an open childcare need could still be sent, resent or
// widened after the allergy answer or phone was cleared, and
// legacy needs never met the form gate at all. This is the one
// choke point every directed send flows through, so the check
// lives here, and the card's audience widen / repost / invite call
// the same exported check before they expose the need further.
// The database answers with a STATUS only (care_need_safety_status,
// owner or edit/full co-parent): a shared editor cannot read the
// owner's phone or children under RLS, and this must not become a
// way to. Needs store a children display line, not child ids, so
// the minimum is profile-wide — every child on the owner's profile
// named, aged and allergy-answered, plus a parent mobile phone —
// exactly what the inline prompt now asks in the forms too.
// Concierge and pet kinds are exempt in the function (directed
// sends of them are refused above regardless). Anything but a
// clear ready/exempt fails CLOSED: a check that could not run is
// never a send.
export type SafetyBlock = 'missing' | 'unavailable';
export async function checkCareNeedSafety(needId: string): Promise<SafetyBlock | null> {
    const { data, error } = await supabase.rpc('care_need_safety_status', { p_need_id: needId });
    if (error) return 'unavailable';
    if (data === 'ready' || data === 'exempt') return null;
    return data === 'missing' ? 'missing' : 'unavailable';
}
const safetyRefusal = (block: SafetyBlock) => ({
    error: block === 'missing'
        ? 'The safety basics are not on file yet, so nothing was sent.'
        : 'The safety basics could not be checked, so nothing was sent.',
    safetyBlock: block,
});

async function conciergeRefusal(need: CareNeedLite): Promise<string | null> {
    let serviceType = need.service_type;
    if (serviceType === undefined) {
        const { data } = await supabase
            .from('care_needs')
            .select('service_type')
            .eq('id', need.id)
            .maybeSingle();
        if (!data) return 'That request could not be found.';
        serviceType = (data as { service_type?: string | null }).service_type ?? null;
    }
    if (!isChildcareServiceType(serviceType)) {
        return 'This kind of care is matched personally by the Opeari team, so it can\u2019t be sent directly.';
    }
    return null;
}

export async function sendCareRequestForNeed(args: {
    familyId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
    need: CareNeedLite;
    recipientId: string;
}): Promise<{ error: string | null; safetyBlock?: SafetyBlock }> {
    let need = args.need;

    const refusal = await conciergeRefusal(need);
    if (refusal) return { error: refusal };
    const block = await checkCareNeedSafety(need.id);
    if (block) return safetyRefusal(block);

    // Readability guard (build #38): the job page reads the need
    // through the connection-gated policy, so a request sent to
    // someone the family is not connected to yet would land
    // somewhere she cannot open it. A directed request between
    // people who know each other is itself an introduction — the
    // server completes the connection (owner <-> recipient) before
    // the notification is written. If the connection cannot be
    // ensured, the send fails here instead of landing unreadable.
    const { error: ensureError } = await supabase.rpc('ensure_connection_for_care_send', {
        p_need_id: args.need.id,
        p_recipient_id: args.recipientId,
    });
    if (ensureError) return { error: ensureError.message };

    // One request per (recipient, need) (build #38): if this request
    // already waits for the recipient — written by an earlier send,
    // or by an invite claim firing in the same moment — the send is
    // already done. Don't stack a second copy or a second email.
    const { data: alreadySent } = await supabase
        .from('notifications')
        .select('id')
        .eq('user_id', args.recipientId)
        .eq('type', 'care_need')
        .eq('care_need_id', args.need.id)
        .eq('link', `/jobs/${args.need.id}`)
        .limit(1);
    if (alreadySent && alreadySent.length > 0) {
        return { error: null };
    }

    return writeCareRequestNotification(args, need);
}

// Compose, insert and email the one request notification for a
// (recipient, need) pair. Shared by the first send and the resend so
// the words are identical whichever path fires (build #38).
async function writeCareRequestNotification(
    args: { familyId: string; familyName: { first_name?: string | null; last_name?: string | null }; recipientId: string },
    need: CareNeedLite,
): Promise<{ error: string | null }> {
    // Chunk 2 privacy: the request a caregiver receives is a
    // pre-acceptance surface — count + ages only, never names.
    const kids = childrenAgesOnly(need) || 'the kids';
    const schedule = describeNeedSchedule(need);
    const reqTitle = needTitle(need);
    // The rate the sitter reads (build #49, reworked chunk 2): the
    // need's own money line — hourly and overnight fee together
    // ("$25/hr + $100/night"), or the open-rate label; when the need
    // carries neither, HER profile rate — display only, looked up
    // here and never written onto the need (the sitter sets her
    // rate; build #26 renders the same fallback on the job page).
    // An open-rate need never falls back: proposing is the point.
    let rate = combinedRateText(need);
    if (!rate && need.rate_mode !== 'open') {
        try {
            const { data: profile } = await supabase
                .from('caregiver_profiles')
                .select('hourly_rate')
                .eq('user_id', args.recipientId)
                .maybeSingle();
            const profileRate = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
            if (isFinite(profileRate) && profileRate > 0) rate = rateText(profileRate);
        } catch {
            // The rate line is a nicety — never block the send on it.
        }
    }
    const body = `${memberLabel(args.familyName)} sent you a childcare request for ${kids}${schedule ? ` — ${schedule}` : ''}${rate ? ` · ${rate}` : ''}.`;
    const { error } = await supabase.from('notifications').insert({
        user_id: args.recipientId,
        type: 'care_need',
        title: reqTitle ? `New childcare request: ${reqTitle}` : 'New childcare request',
        body,
        from_user_id: args.familyId,
        care_need_id: need.id,
        link: `/jobs/${need.id}`,
    });
    if (error) {
        // An invite claim raced this write and put the same request
        // there first — the unique index kept it to one copy. That
        // is a sent request, not a failed one (build #38).
        if ((error as { code?: string }).code === '23505') return { error: null };
        return { error: error.message };
    }

    // Email the sitter as well (care-event mail via Resend) — a
    // request that only exists inside the app is a request she may
    // never see. The email carries only the staged basics (build
    // #38): who sent it, which children, when, and the family's
    // neighborhood — the same set the invite preview shows before
    // acceptance. No rate, no address, no care details; those live
    // behind the job page's sign-in, which is where the email's
    // button leads. Awaited on purpose: this call used to float
    // un-awaited, and the Resend log shows request emails never
    // landed even though the handler's care_request case exists —
    // a floating fetch can be cut short before the function runs,
    // and its failure was invisible. Awaiting makes the send action
    // include the email, every time.
    const emailBase = `${memberLabel(args.familyName)} sent you a childcare request for ${kids}${schedule ? ` — ${schedule}` : ''}`;
    let emailDetailText = `${emailBase}.`;
    try {
        const { data: fam } = await supabase
            .from('members_preview')
            .select('neighborhood')
            .eq('id', need.member_id)
            .maybeSingle();
        const hood = (fam?.neighborhood || '').trim();
        if (hood) emailDetailText = `${emailBase} · ${hood}.`;
    } catch {
        // The basics without the neighborhood still say who and when.
    }
    await sendCareEventEmail({
        recipientId: args.recipientId,
        kind: 'care_request',
        senderName: memberLabel(args.familyName),
        detailText: emailDetailText,
        needId: need.id,
    });

    return { error: null };
}

// Resend (nudge) a request that is still waiting (build #38): the
// parent's recovery action on the request card. A deliberate resend
// is a NEW send action, so it notifies — but exactly once: the
// connection is re-ensured (which also repairs a request that was
// sent before it could be read), the prior request notification for
// the pair is cleared server-side, and one fresh copy is written.
// However many times Resend is tapped, the recipient holds one
// request notification for the need — the freshest.
export async function resendCareRequestForNeed(args: {
    familyId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
    need: CareNeedLite;
    recipientId: string;
}): Promise<{ error: string | null; safetyBlock?: SafetyBlock }> {
    const refusal = await conciergeRefusal(args.need);
    if (refusal) return { error: refusal };
    const block = await checkCareNeedSafety(args.need.id);
    if (block) return safetyRefusal(block);

    const { error: ensureError } = await supabase.rpc('ensure_connection_for_care_send', {
        p_need_id: args.need.id,
        p_recipient_id: args.recipientId,
    });
    if (ensureError) return { error: ensureError.message };

    const { error: clearError } = await supabase.rpc('clear_care_request_notifications', {
        p_need_id: args.need.id,
        p_recipient_id: args.recipientId,
    });
    if (clearError) return { error: clearError.message };

    return writeCareRequestNotification(args, args.need);
}

// Which of my open needs have I already sent to which people?
// Map: care_need_id -> Set of recipient member ids (no duplicate sends).
export async function fetchSentRequests(familyId: string): Promise<Map<string, Set<string>>> {
    const map = new Map<string, Set<string>>();
    const { data } = await supabase
        .from('notifications')
        .select('user_id, care_need_id')
        .eq('from_user_id', familyId)
        .eq('type', 'care_need')
        .not('care_need_id', 'is', null);
    (data || []).forEach(n => {
        if (!n.care_need_id || !n.user_id) return;
        if (!map.has(n.care_need_id)) map.set(n.care_need_id, new Set());
        map.get(n.care_need_id)!.add(n.user_id);
    });
    return map;
}
