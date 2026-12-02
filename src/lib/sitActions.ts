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
        // Build #3 — the booking REMEMBERS its rate. The agreed rate
        // is resolved ONCE, here, from the same facts both sides were
        // shown, and stamped onto the sits row: the need's own rate
        // when the need carries the agreed number (a budget the
        // sitter just accepted, or her confirmed proposal — the
        // confirm wrote it onto the need), else the sitter's own
        // profile rate (a direct send's term). The booking's basis is
        // copied only when the rate is HERS — her profile rate, or a
        // confirmed proposal of hers at the same number; a family
        // budget carries no basis and none is invented. From here on
        // the care page, the cancellation math and the session record
        // read the BOOKING's rate, so a profile edit tomorrow can
        // never rewrite yesterday's agreement. All best-effort: a
        // failed lookup leaves the stamp off (the care page keeps its
        // labelled fallbacks), never blocks the booking.
        let agreedRate: number | null = null;
        let agreedBasis: number | null = null;
        const needRate = need.hourly_rate != null && need.hourly_rate !== ''
            ? Number(need.hourly_rate)
            : NaN;
        if (isFinite(needRate) && needRate > 0 && (need.rate_basis || 'hourly') !== 'monthly') {
            agreedRate = needRate;
        }
        try {
            const { data: profile } = await supabase
                .from('caregiver_profiles')
                .select('hourly_rate, rate_basis_children')
                .eq('user_id', caregiverId)
                .maybeSingle();
            const profileRate = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
            const profileBasis = profile?.rate_basis_children != null
                ? Number(profile.rate_basis_children)
                : NaN;
            if (agreedRate === null && isFinite(profileRate) && profileRate > 0) {
                agreedRate = profileRate;
                if (isFinite(profileBasis) && profileBasis >= 1) agreedBasis = profileBasis;
            } else if (agreedRate !== null && isFinite(profileBasis) && profileBasis >= 1) {
                // The need's rate is hers only if it is her confirmed
                // proposal — check before borrowing her basis for it.
                const { data: confirmed } = await supabase
                    .from('care_need_rate_proposals')
                    .select('rate')
                    .eq('care_need_id', need.id)
                    .eq('caregiver_id', caregiverId)
                    .eq('status', 'confirmed')
                    .limit(1);
                if (confirmed && confirmed.length > 0 && Number(confirmed[0].rate) === agreedRate) {
                    agreedBasis = profileBasis;
                }
            }
        } catch { /* the stamp is best-effort — the booking is not */ }
        const agreedOvernight = need.overnight && need.overnight_rate != null && need.overnight_rate !== ''
            ? Number(need.overnight_rate)
            : NaN;

        const sitRow: Record<string, unknown> = {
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
            agreed_rate: agreedRate,
            agreed_rate_basis_children: agreedBasis,
            agreed_overnight_rate: isFinite(agreedOvernight) && agreedOvernight > 0 ? agreedOvernight : null,
        };
        let { data: newSit, error: sitError } = await supabase
            .from('sits')
            .insert(sitRow)
            .select('id')
            .single();
        if (sitError) {
            // Pre-migration database (the Build #3 columns not there
            // yet): retry without the stamp rather than lose the
            // booking — the same fail-soft the guarded reads use.
            const { agreed_rate: _ar, agreed_rate_basis_children: _ab, agreed_overnight_rate: _ao, ...unstamped } = sitRow;
            const retry = await supabase
                .from('sits')
                .insert(unstamped)
                .select('id')
                .single();
            newSit = retry.data;
            sitError = retry.error;
        }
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
