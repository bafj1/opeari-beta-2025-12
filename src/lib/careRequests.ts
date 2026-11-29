import { supabase } from './supabase';
import { childrenFromNotes, describeNeedSchedule, memberLabel, needTitle, rateText } from './sitHelpers';

// Event-first send flow: a family sends a request for an EXISTING care
// need to one of their people. This creates exactly the notification the
// Plan form creates (type 'care_need', link '/village') — it never
// inserts a new care_needs row. The receiving side (caregiver home, or a
// friend's "Requests for you" card) reads the same notification +
// care_needs path, so a request sent from here behaves identically to a
// form-sent one.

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
    title?: string | null;
    hourly_rate?: number | string | null;
}

export async function sendCareRequestForNeed(args: {
    familyId: string;
    familyName: { first_name?: string | null; last_name?: string | null };
    need: CareNeedLite;
    recipientId: string;
}): Promise<{ error: string | null }> {
    const kids = childrenFromNotes(args.need.notes_for_caregiver ?? null) || 'the kids';
    const schedule = describeNeedSchedule(args.need);
    const reqTitle = needTitle(args.need);
    const rate = rateText(args.need.hourly_rate);
    const { error } = await supabase.from('notifications').insert({
        user_id: args.recipientId,
        type: 'care_need',
        title: reqTitle ? `New childcare request: ${reqTitle}` : 'New childcare request',
        body: `${memberLabel(args.familyName)} sent you a childcare request for ${kids}${schedule ? ` — ${schedule}` : ''}${rate ? ` · ${rate}` : ''}.`,
        from_user_id: args.familyId,
        care_need_id: args.need.id,
        link: '/village',
    });
    return { error: error ? error.message : null };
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
