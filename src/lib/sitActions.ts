import { supabase } from './supabase';
import { childrenDisplay, childrenFromNotes, describeNeedSchedule, memberLabel, needTitle } from './sitHelpers';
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
//
// Build #22 lifecycle: responding RESOLVES the request — the original
// 'care_need' notifications to this caregiver for this need are marked
// read here, so no surface can keep presenting an answered request as
// new. A decline also tells the family (the plan form's confirmation
// copy promises an answer either way).
//
// children_names is minted from STRUCTURED data: the family's kids
// rows (readable through the member_kids_display view when the two
// are connected), then the need's captured children_display with the
// ages stripped, and only as a last resort the legacy "Children: …"
// line in the notes. (Both rehearsals proved the notes-only read
// loses the child entirely when the line isn't there.)

// "Kit, 2" / "Kit, 2, Sam, 4" → "Kit" / "Kit, Sam": the display line
// pairs each name with its age; the booking record stores names only.
function namesFromDisplay(display: string | null | undefined): string | null {
    if (!display) return null;
    const parts = display.split(',').map(s => s.trim()).filter(Boolean);
    const names: string[] = [];
    for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (/^\d+$/.test(p)) continue; // an age, not a name
        names.push(p.replace(/\s*\(\d+\s*(?:yrs?|years?|mos?\.?|months?)\)\s*$/i, '').trim());
    }
    return names.length > 0 ? names.join(', ') : null;
}

async function structuredChildNames(need: any): Promise<string | null> {
    try {
        const { data: kids } = await supabase
            .from('member_kids_display')
            .select('first_name, name')
            .eq('user_id', need.member_id);
        const names = (kids || [])
            .map((k: any) => (k.first_name || k.name || '').trim())
            .filter(Boolean);
        if (names.length > 0) return names.join(', ');
    } catch { /* view is gated — fall through to the captured line */ }
    return namesFromDisplay(need.children_display) || childrenFromNotes(need.notes_for_caregiver);
}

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

    // The request is answered — resolve its notifications for the
    // responder everywhere (bell, dropdowns, counts).
    try {
        await supabase
            .from('notifications')
            .update({ read: true, read_at: new Date().toISOString() })
            .eq('user_id', caregiverId)
            .eq('type', 'care_need')
            .eq('care_need_id', need.id)
            .eq('read', false);
    } catch { /* resolution is best-effort; the answer itself is saved */ }

    if (status !== 'accepted') {
        // Tell the family the answer was no — kindly, and with a next
        // step. (No email: a decline is not an email-grade event.)
        try {
            const { data: me } = await supabase
                .from('members')
                .select('first_name, last_name')
                .eq('id', caregiverId)
                .single();
            const sitterName = me ? memberLabel(me) : 'The sitter';
            const title = needTitle(need);
            const parents = Array.from(new Set(
                [need.member_id, need.co_parent_member_id].filter(Boolean) as string[]
            ));
            for (const parentId of parents) {
                if (parentId === caregiverId) continue;
                await supabase.from('notifications').insert({
                    user_id: parentId,
                    type: 'village_update',
                    title: 'Request declined',
                    body: `${sitterName} can't take ${title ? `"${title}"` : 'your childcare request'} — ${describeNeedSchedule(need)}. You can send it to someone else from your childcare needs.`,
                    from_user_id: caregiverId,
                    care_need_id: need.id,
                    link: '/care-needs',
                });
            }
        } catch (err) {
            console.error('Error notifying parents on decline:', err);
        }
        return { sitId: null };
    }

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
        const childNames = await structuredChildNames(need);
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
                children_names: childNames,
                play_ideas: Array.isArray(need.play_ideas) ? need.play_ideas : [],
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
        const kids = childrenDisplay(need);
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
