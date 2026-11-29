import { supabase } from './supabase';
import { childrenDisplay, describeNeedSchedule, memberLabel, needTitle, rateText } from './sitHelpers';
import { sendCareEventEmail } from './notifications';

// Event-first send flow: a family sends a request for an EXISTING care
// need to one of their people. This is the ONE place a directed
// request is generated (build #22) — the plan form, the need card, the
// member profile and the family home's interest inbox all call it, so
// every request notification carries the same facts in the same words:
// structured children (names + ages from the need's captured display,
// never a parse of the free-text notes), the schedule, and the rate.
//
// Rate defaulting lives here too: a need with no rate yet, sent to a
// sitter who has a profile rate, adopts that rate — it is written back
// onto the need (the sender owns the need, so the update is theirs to
// make) and stated in the request the sitter sees.
//
// The notification deep-links to the job detail (/jobs/<needId>) —
// never to a home page — and the sitter also gets an email: discovery
// can't depend on her opening the app.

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
    hourly_rate?: number | string | null;
}

export async function sendCareRequestForNeed(args: {
    familyId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
    need: CareNeedLite;
    recipientId: string;
}): Promise<{ error: string | null }> {
    let need = args.need;

    // Rate defaulting (single home — build #22). Only for recipients
    // with a caregiver profile; friends helping out don't carry a rate.
    if (need.hourly_rate === null || need.hourly_rate === undefined || need.hourly_rate === '') {
        try {
            const { data: profile } = await supabase
                .from('caregiver_profiles')
                .select('hourly_rate')
                .eq('user_id', args.recipientId)
                .maybeSingle();
            const profileRate = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
            if (isFinite(profileRate) && profileRate > 0) {
                await supabase
                    .from('care_needs')
                    .update({ hourly_rate: profileRate })
                    .eq('id', need.id);
                need = { ...need, hourly_rate: profileRate };
            }
        } catch {
            // Defaulting is a nicety — never block the send on it.
        }
    }

    const kids = childrenDisplay(need) || 'the kids';
    const schedule = describeNeedSchedule(need);
    const reqTitle = needTitle(need);
    const rate = rateText(need.hourly_rate);
    const body = `${memberLabel(args.familyName)} sent you a childcare request for ${kids}${schedule ? ` — ${schedule}` : ''}${rate ? ` · ${rate}` : ''}.`;
    const { error } = await supabase.from('notifications').insert({
        user_id: args.recipientId,
        type: 'care_need',
        title: reqTitle ? `New childcare request: ${reqTitle}` : 'New childcare request',
        body,
        from_user_id: args.familyId,
        care_need_id: args.need.id,
        link: `/jobs/${args.need.id}`,
    });
    if (error) return { error: error.message };

    // Email the sitter as well (care-event mail via Resend) — a
    // request that only exists inside the app is a request she may
    // never see. Fire-and-forget by design.
    sendCareEventEmail({
        recipientId: args.recipientId,
        kind: 'care_request',
        senderName: memberLabel(args.familyName),
        detailText: body,
        needId: args.need.id,
    });

    return { error: null };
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
