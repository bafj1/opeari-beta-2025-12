import { supabase } from './supabase';
import { childrenFromNotes, describeNeedSchedule, memberLabel, needTitle } from './sitHelpers';
import { sendCareEventEmail } from './notifications';

// ── Responding to a care request (shared) ──────────────────────────────
// One implementation for the caregiver home card, the family home card
// and the job detail page, so accepting behaves identically everywhere:
// the interest_requests row records the answer, accepting creates the
// sits row (idempotent) with the need's co-parent copied onto it, and
// BOTH parents (the requester and the co-parent they shared with) are
// notified in-app and by email. The in-app fan-out uses type
// 'village_update' on purpose: 'care_need' notifications are how
// requests arrive, and an accept notice must never render as a new
// request on anyone's home.

export async function respondToCareRequest(args: {
    need: any;
    caregiverId: string;
    status: 'accepted' | 'declined';
}): Promise<{ sitId: string | null }> {
    const { need, caregiverId, status } = args;

    const { error } = await supabase
        .from('interest_requests')
        .upsert(
            { request_id: need.id, caregiver_id: caregiverId, status },
            { onConflict: 'request_id,caregiver_id' }
        );
    if (error) throw error;

    if (status !== 'accepted') return { sitId: null };

    let sitId: string | null = null;
    const { data: existingSit } = await supabase
        .from('sits')
        .select('id')
        .eq('care_need_id', need.id)
        .eq('caregiver_member_id', caregiverId)
        .maybeSingle();

    if (existingSit) {
        sitId = existingSit.id;
    } else {
        const { data: newSit, error: sitError } = await supabase
            .from('sits')
            .insert({
                care_need_id: need.id,
                family_member_id: need.member_id,
                caregiver_member_id: caregiverId,
                co_parent_member_id: need.co_parent_member_id || null,
                status: 'confirmed',
                sit_date: need.start_date,
                start_time: need.start_time,
                end_time: need.end_time,
                children_names: childrenFromNotes(need.notes_for_caregiver),
            })
            .select('id')
            .single();
        if (sitError) {
            console.error('Error creating sit on accept:', sitError);
        } else {
            sitId = newSit?.id || null;
        }
    }

    // Fan out to both parents — in-app + email.
    try {
        const { data: me } = await supabase
            .from('members')
            .select('first_name, last_name')
            .eq('id', caregiverId)
            .single();
        const sitterName = me ? memberLabel(me) : 'Your sitter';
        const title = needTitle(need);
        const schedule = describeNeedSchedule(need);
        const kids = childrenFromNotes(need.notes_for_caregiver);
        const body = `${sitterName} accepted your request${title ? ` "${title}"` : ''}${kids ? ` for ${kids}` : ''} — ${schedule}.`;
        const parents = Array.from(new Set(
            [need.member_id, need.co_parent_member_id].filter(Boolean) as string[]
        ));
        for (const parentId of parents) {
            await supabase.from('notifications').insert({
                user_id: parentId,
                type: 'village_update',
                title: 'Care confirmed',
                body,
                from_user_id: caregiverId,
                care_need_id: need.id,
                link: sitId ? `/sits/${sitId}` : '/village',
            });
            sendCareEventEmail({
                recipientId: parentId,
                kind: 'sit_confirmed',
                senderName: sitterName,
                detailText: body,
                sitId: sitId || undefined,
            });
        }
    } catch (err) {
        console.error('Error notifying parents on accept:', err);
    }

    return { sitId };
}
