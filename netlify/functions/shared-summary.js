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

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Cache-Control': 'no-store',
};

// Build #53: view tracking. A payload fetch counts as a view of
// the share link ONLY when a person plausibly opened it:
//   - the token resolved to a real booking (invalid or revoked
//     tokens return 404 above the counting call and count nothing);
//   - the call is NOT the link-preview path — shared-summary-meta
//     invokes this handler in-process to compose Open Graph tags
//     and tags its event with `opeariInternal`; an iMessage or
//     social unfurl is not a person reading the summary;
//   - the fetching user agent does not identify as a bot, crawler
//     or preview renderer (and a fetch with no user agent at all
//     is a script, not a browser).
// The count itself is one atomic increment through the
// record_summary_share_view RPC (service-role only). Nothing about
// the viewer is recorded — no IP, no user agent, no identity: the
// parents learn THAT the link was opened, never who opened it.
const BOT_UA_PATTERN = /(bot|crawler|spider|crawling|facebookexternalhit|slackbot|slack-imgproxy|whatsapp|discordbot|telegrambot|linkedinbot|pinterest|embedly|preview|headless|phantom|python-requests|python-urllib|curl|wget|go-http-client|okhttp|axios|node-fetch)/i;

function countsAsView(event) {
    if (event.opeariInternal) return false;
    const ua = (event.headers || {})['user-agent'] || (event.headers || {})['User-Agent'] || '';
    if (!ua) return false;
    return !BOT_UA_PATTERN.test(ua);
}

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

        const { data: booking, error: bookingError } = await supabase
            .from('sits')
            .select('id, children_names, sit_date, start_time, end_time, mood, summary_text, meals_text, nap_text, caregiver_member_id')
            .eq('summary_share_token', token)
            .maybeSingle();

        if (bookingError || !booking) {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'This shared summary is not available.' }) };
        }

        // Build #53: the token resolved to a real summary — record
        // the view for the parents (see countsAsView for what does
        // and does not count). A tracking failure must never break
        // the share page, so errors are logged and swallowed. The
        // payload below gains no new keys: the count never leaves
        // through this public path.
        if (countsAsView(event)) {
            const { error: viewError } = await supabase.rpc('record_summary_share_view', { p_sit_id: booking.id });
            if (viewError) console.error('shared-summary: view recording failed:', viewError);
        }

        const { data: caregiver } = await supabase
            .from('members')
            .select('first_name, last_name')
            .eq('id', booking.caregiver_member_id)
            .maybeSingle();

        const sitterFirstName = (caregiver?.first_name || '').trim() || 'Your sitter';
        const sitterInitial = (caregiver?.last_name || '').trim().charAt(0);
        const sitterLabel = sitterInitial ? `${sitterFirstName} ${sitterInitial}.` : sitterFirstName;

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

        const payload = {
            childNames: booking.children_names || '',
            sitterFirstName,
            sitterLabel,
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
