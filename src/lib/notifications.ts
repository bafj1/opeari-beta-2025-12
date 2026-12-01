import { supabase } from './supabase';

interface CreateNotificationParams {
    userId: string;
    type: 'mention' | 'like' | 'comment' | 'reply' | 'connection_request' | 'connection_accepted' | 'care_need' | 'match' | 'message' | 'village_update';
    title: string;
    body?: string;
    postId?: string;
    commentId?: string;
    fromUserId?: string;
    careNeedId?: string;
    link?: string;
}

export async function createNotification(params: CreateNotificationParams) {
    const { userId, type, title, body, postId, commentId, fromUserId, careNeedId, link } = params;

    // Don't notify yourself
    if (fromUserId && userId === fromUserId) {
        return;
    }

    try {
        // 1. Create in-app notification
        await supabase.from('notifications').insert({
            user_id: userId,
            type,
            title,
            body: body || null,
            post_id: postId || null,
            comment_id: commentId || null,
            from_user_id: fromUserId || null,
            care_need_id: careNeedId || null,
            link: link || null,
        });

        // 2. Send email notification for key event types
        const emailTypes = ['connection_request', 'connection_accepted', 'message'];
        if (emailTypes.includes(type)) {
            // Get sender name for the email
            let senderName = '';
            let senderFirstName = '';
            if (fromUserId) {
                const { data: sender } = await supabase
                    .from('members')
                    .select('first_name, role')
                    .eq('id', fromUserId)
                    .single();

                if (sender) {
                    senderFirstName = sender.first_name || '';
                    senderName = sender.role === 'caregiver'
                        ? `${sender.first_name}`
                        : `${sender.first_name}'s Family`;
                }
            }

            // Fire and forget — don't block the UI on email delivery.
            // Build #27: the function requires a valid user JWT — send
            // the current session's access token with the request.
            const { data: { session } } = await supabase.auth.getSession();
            fetch('/.netlify/functions/send-notification-email', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                },
                body: JSON.stringify({
                    recipientId: userId,
                    type,
                    senderName,
                    senderFirstName,
                    messagePreview: type === 'message' ? body : undefined,
                }),
            }).catch(err => {
                console.error('Email notification failed (non-blocking):', err);
            });
        }
    } catch (err) {
        console.error('Error creating notification:', err);
    }
}

// Care-event emails (request, interest, accept, care summary) ride the
// same Resend function as connection/message alerts. These are the
// emails people actually wait for, so they are not gated by the
// connection-alerts preference. Fire-and-forget: email must never
// block the care flow.
export async function sendCareEventEmail(args: {
    recipientId: string;
    kind: 'sit_confirmed' | 'sit_summary' | 'endorsement_request' | 'care_request' | 'care_interest' | 'care_shared';
    senderName: string;
    detailText?: string;
    sitId?: string;
    needId?: string;
    /** Build #30 ('care_shared'): the recipient's access, in plain
     *  words ("You can edit the details."), and — when the share also
     *  carried a household invitation — the household's name, which
     *  switches on the join-the-household section of the email. */
    accessText?: string;
    householdName?: string | null;
}) {
    try {
        // Build #27: the function requires a valid user JWT.
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch('/.netlify/functions/send-notification-email', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            },
            body: JSON.stringify({
                recipientId: args.recipientId,
                type: args.kind,
                senderName: args.senderName,
                detailText: args.detailText,
                sitId: args.sitId,
                needId: args.needId,
                accessText: args.accessText,
                householdName: args.householdName || undefined,
            }),
        });
        // Build #38: a rejected send (401/404/500) used to pass
        // silently — the request emails that never landed left no
        // trace anywhere. Surface it in the console at least.
        if (!res.ok) {
            console.error(`Care event email was not accepted (status ${res.status}, kind ${args.kind}).`);
        }
    } catch (err) {
        console.error('Care event email failed (non-blocking):', err);
    }
}
