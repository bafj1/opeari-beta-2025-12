import { createClient } from '@supabase/supabase-js';

// Build #39: the public payload behind a shared care summary link
// (/shared-summary/:token). The token on the booking row is the only
// credential — a parent creates it with create_summary_share and can
// kill it with revoke_summary_share. This function validates the
// token with the service role and composes a CURATED payload: child
// first names, the sitter's first name + last initial, the date and
// times, the day's highlights, the stored summary fields, and
// short-lived signed URLs for the session's photos.
//
// What NEVER leaves through here: the home address, health or
// allergy details, care notes and packet text, last names, contact
// info, entry codes. The queries below select an explicit field list
// for exactly that reason — do not widen them to select('*').
//
// Build #8: the payload also names the SENDER — the family member
// who created the share link — as first name + last initial, the
// platform's standard display for a person. The recipient pass
// (sender frame on the public page) opens with "Shared by …", and
// a cold recipient should never have to guess who sent them a
// child's summary. The sender chose to share; naming them at the
// display tier every member already uses is the honest frame, not
// a widening of the payload.

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Cache-Control': 'no-store',
};

function formatTime12(time) {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatDateLong(iso) {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' };
    }
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
    }

    const token = (event.queryStringParameters || {}).token || '';
    if (!/^[0-9a-f]{64}$/.test(token)) {
        return { statusCode: 404, headers, body: JSON.stringify({ error: 'This shared summary is not available.' }) };
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('Missing env vars');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);

        // Hardening (2026-12-02): share tokens live in
        // summary_share_links now, not on the booking row (the
        // row is readable by every participant; the link is the
        // family's guest pass). Resolve token → booking id →
        // booking. Until the hardening migration is applied the
        // links table does not exist and the query errors — fall
        // back to the legacy row lookup so live links keep
        // working through the deploy window.
        const BOOKING_FIELDS = 'id, children_names, sit_date, start_time, end_time, mood, summary_text, meals_text, nap_text, caregiver_member_id, family_member_id, service_type, care_need_id';
        let booking = null;
        let linkExpiresAt = null;
        // Overnight fix batch (2026-12-03): create_summary_share
        // stamps the sitter's display label onto the link row at
        // creation time. The stored label wins over re-resolving
        // the member at view time — a guest opening the link long
        // after the care (or after the sitter's row changed) still
        // sees the name the family shared, never a placeholder.
        let storedSitterLabel = null;
        let linkRes = await supabase
            .from('summary_share_links')
            .select('sit_id, expires_at, sitter_label')
            .eq('token', token)
            .maybeSingle();
        if (linkRes.error) {
            // Deploy-window guard: if this function ships before
            // the migration that adds sitter_label, the select
            // above errors on the unknown column. Retry without
            // the label rather than dropping every link-based
            // share into the legacy lookup below, which cannot
            // find them and would 404 live links until the
            // migration lands.
            const retry = await supabase
                .from('summary_share_links')
                .select('sit_id, expires_at')
                .eq('token', token)
                .maybeSingle();
            if (!retry.error) linkRes = retry;
        }
        if (!linkRes.error) {
            if (linkRes.data) {
                linkExpiresAt = linkRes.data.expires_at;
                // wave2_member_label's own fallback is the literal
                // 'A member' (a member row with no first name) —
                // a stamp of the placeholder must never outrank
                // the live read below.
                const stamped = (linkRes.data.sitter_label || '').trim();
                storedSitterLabel = stamped && stamped !== 'A member' ? stamped : null;
                const byId = await supabase
                    .from('sits')
                    .select(BOOKING_FIELDS)
                    .eq('id', linkRes.data.sit_id)
                    .maybeSingle();
                booking = byId.data || null;
            }
        } else {
            let bookingRes = await supabase
                .from('sits')
                .select(`${BOOKING_FIELDS}, summary_share_expires_at`)
                .eq('summary_share_token', token)
                .maybeSingle();
            if (bookingRes.error && /summary_share_expires_at/.test(bookingRes.error.message || '')) {
                bookingRes = await supabase
                    .from('sits')
                    .select(BOOKING_FIELDS)
                    .eq('summary_share_token', token)
                    .maybeSingle();
            }
            booking = bookingRes.data || null;
            linkExpiresAt = booking?.summary_share_expires_at || null;
        }

        if (!booking) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'This shared summary is not available.' }) };
        }

        if (linkExpiresAt
            && new Date(linkExpiresAt).getTime() <= Date.now()) {
            // Build #8: an expired link is a different dead end from
            // a revoked or unknown one, and the page says so —
            // share links last 90 days, then close on their own.
            return { statusCode: 410, headers, body: JSON.stringify({ error: 'expired' }) };
        }

        const { data: caregiver } = await supabase
            .from('members')
            .select('first_name, last_name')
            .eq('id', booking.caregiver_member_id)
            .maybeSingle();

        const sitterFirstName = (caregiver?.first_name || '').trim() || 'Your sitter';
        const sitterInitial = (caregiver?.last_name || '').trim().charAt(0);
        const liveSitterLabel = sitterInitial ? `${sitterFirstName} ${sitterInitial}.` : sitterFirstName;
        const sitterLabel = storedSitterLabel || liveSitterLabel;

        // Build #8: the sender frame. First name + last initial —
        // the same display every member gets everywhere else.
        const { data: sender } = await supabase
            .from('members')
            .select('first_name, last_name')
            .eq('id', booking.family_member_id)
            .maybeSingle();

        const senderFirstName = (sender?.first_name || '').trim() || 'A parent';
        const senderInitial = (sender?.last_name || '').trim().charAt(0);
        const senderLabel = senderInitial ? `${senderFirstName} ${senderInitial}.` : senderFirstName;

        const { data: updateRows } = await supabase
            .from('sit_updates')
            .select('kind, body, photo_url, occurred_at, created_at')
            .eq('sit_id', booking.id)
            .order('created_at', { ascending: true });

        const updates = [...(updateRows || [])].sort((a, b) => {
            const ta = new Date(a.occurred_at || a.created_at).getTime();
            const tb = new Date(b.occurred_at || b.created_at).getTime();
            return ta - tb;
        });

        // Photos: resolve short-lived signed URLs for the private
        // bucket paths. The bucket stays private; only a holder of a
        // live share token receives URLs, and they expire.
        const paths = updates
            .map(u => u.photo_url)
            .filter(p => !!p && !p.startsWith('http'));
        const signedByPath = {};
        if (paths.length > 0) {
            const { data: signed } = await supabase.storage
                .from('sit-photos')
                .createSignedUrls(paths, 3600);
            if (signed) {
                for (const s of signed) {
                    if (s.path && s.signedUrl) signedByPath[s.path] = s.signedUrl;
                }
            }
        }

        const photos = updates
            .filter(u => !!u.photo_url)
            .map(u => ({
                url: u.photo_url.startsWith('http') ? u.photo_url : signedByPath[u.photo_url],
                caption: (u.body || '').trim() || null,
            }))
            .filter(p => !!p.url);

        const highlights = updates
            .filter(u => u.kind !== 'summary' && u.kind !== 'photo')
            .map(u => ({
                at: u.occurred_at || u.created_at,
                kind: u.kind,
                body: (u.body || '').trim(),
            }));

        // The sitter's closing note: whatever she added after the
        // composed summary text in the summary update.
        let closingNote = null;
        const summaryUpdate = updates.find(u => u.kind === 'summary');
        if (summaryUpdate?.body) {
            const body = summaryUpdate.body.trim();
            const composed = (booking.summary_text || '').trim();
            if (composed && body.startsWith(composed)) {
                closingNote = body.slice(composed.length).trim() || null;
            } else if (!composed) {
                closingNote = body || null;
            }
        }

        // The session's kind of care (2026-12-05): the sit's own
        // service_type wins, then the booked need's — the same
        // reading the care page makes, so the shared summary shapes
        // itself (overnight lead block) exactly as the in-app one
        // does. Server-side rows only; nothing in the share link
        // can influence it.
        let serviceType = booking.service_type || null;
        if ((!serviceType || serviceType === 'childcare') && booking.care_need_id) {
            const { data: needRow } = await supabase
                .from('care_needs')
                .select('service_type')
                .eq('id', booking.care_need_id)
                .maybeSingle();
            if (needRow?.service_type) serviceType = needRow.service_type;
        }

        const payload = {
            childNames: booking.children_names || '',
            senderFirstName,
            senderLabel,
            sitterFirstName,
            sitterLabel,
            serviceType,
            dateLabel: formatDateLong(booking.sit_date),
            timeLabel: booking.start_time && booking.end_time
                ? `${formatTime12(booking.start_time)} – ${formatTime12(booking.end_time)}`
                : '',
            startTime: booking.start_time || null,
            mood: booking.mood || null,
            summaryText: booking.summary_text || null,
            mealsText: booking.meals_text || null,
            napText: booking.nap_text || null,
            closingNote,
            highlights,
            photos,
        };

        return { statusCode: 200, headers, body: JSON.stringify(payload) };
    } catch (err) {
        console.error('shared-summary error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Something went wrong loading this summary.' }) };
    }
};
