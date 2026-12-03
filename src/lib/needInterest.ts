import { supabase } from './supabase';
import { memberLabel } from './sitHelpers';
import { sendCareEventEmail } from './notifications';

// Expressing interest in a community care need — the one
// implementation behind every "I'm interested" surface (the
// caregiver home's community card and the Opportunities tab).
// Extracted 2026-12-03 from CommunityRequests so the two
// surfaces can never drift: the interest row is upserted, the
// family is notified in-app, and the email fan-out is
// best-effort exactly as before.
export async function expressNeedInterest(args: {
    needId: string;
    familyId: string;
    caregiverId: string;
    scheduleText: string;
}): Promise<void> {
    const { needId, familyId, caregiverId, scheduleText } = args;

    const { error } = await supabase
        .from('interest_requests')
        .upsert(
            { request_id: needId, caregiver_id: caregiverId, status: 'pending' },
            { onConflict: 'request_id,caregiver_id' }
        );
    if (error) throw error;

    const { data: me } = await supabase
        .from('members')
        .select('first_name, last_name')
        .eq('id', caregiverId)
        .single();

    await supabase.from('notifications').insert({
        user_id: familyId,
        type: 'care_need',
        title: 'Interest in your childcare need',
        body: `${me ? memberLabel(me) : 'A sitter'} is interested — ${scheduleText}.`,
        from_user_id: caregiverId,
        care_need_id: needId,
        link: `/care-needs#need-${needId}`,
    });

    sendCareEventEmail({
        kind: 'care_interest',
        recipientId: familyId,
        senderName: me ? memberLabel(me) : 'A sitter',
        detailText: scheduleText,
        needId,
    }).catch(() => { /* best-effort */ });
}
