import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';

// Build #8: a guest holding a shared summary link can answer it —
// some love, and/or one short note — without an account. This
// function is the ONLY writer of public.summary_guest_reactions
// (migration 20261201001000): the table grants nothing to
// anon/authenticated, so every guest reaction passes through here,
// where the share token is validated exactly as shared-summary.js
// validates it (same 64-hex shape, same 90-day expiry semantics).
//
// The credential is the token; the row stores only its SHA-256
// hash. One love + one note per token per booking, enforced by the
// table's partial unique indexes — a shared link can therefore
// produce at most two guest reactions, ever, which is the abuse
// ceiling this design claims. There is no IP rate limiting at this
// layer; none is needed for a surface whose total writable state
// per credential is two rows.
//
// Notifications ride the insert: on a NEW reaction the sender (the
// family member who shared) and the sitter are each notified once.
// An "already reacted" retry returns the current state and never
// re-notifies. The sitter's notification is the recognition half of
// the loop — a stranger the family chose to share with answered
// her summary.
//
//   GET  ?token=…            -> { loved, noted } for this token
//   POST { token, kind, note? } -> records one reaction
//        kind 'love' | 'note' (note text required for 'note',
//        trimmed, whitespace-collapsed, capped at 300 characters)

const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
};

const MAX_NOTE_CHARS = 300;

function tokenHash(token) {
    return createHash('sha256').update(token).digest('hex');
}

function sanitizeNote(raw) {
    if (typeof raw !== 'string') return '';
    // Strip control characters, collapse all whitespace runs to a
    // single space, trim, cap. A guest note is a kind sentence, not
    // a document.
    return raw
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_NOTE_CHARS);
}

function firstChildName(childrenNames) {
    const first = (childrenNames || '').split(',')[0].trim();
    return first.split(' ')[0] || 'your child';
}

async function loadBookingByToken(supabase, token) {
    // Mirrors shared-summary.js: tokens resolve through
    // summary_share_links (hardening, 2026-12-02); until that
    // migration lands the links query errors and the legacy
    // row lookup below carries live links through the window.
    const FIELDS = 'id, children_names, family_member_id, caregiver_member_id';
    const linkRes = await supabase
        .from('summary_share_links')
        .select('sit_id, expires_at')
        .eq('token', token)
        .maybeSingle();
    if (!linkRes.error) {
        if (!linkRes.data) return { status: 'missing' };
        const byId = await supabase
            .from('sits')
            .select(FIELDS)
            .eq('id', linkRes.data.sit_id)
            .maybeSingle();
        if (byId.error || !byId.data) return { status: 'missing' };
        if (linkRes.data.expires_at
            && new Date(linkRes.data.expires_at).getTime() <= Date.now()) {
            return { status: 'expired', booking: byId.data };
        }
        return { status: 'ok', booking: byId.data };
    }
    let res = await supabase
        .from('sits')
        .select(`${FIELDS}, summary_share_expires_at`)
        .eq('summary_share_token', token)
        .maybeSingle();
    if (res.error && /summary_share_expires_at/.test(res.error.message || '')) {
        res = await supabase
            .from('sits')
            .select(FIELDS)
            .eq('summary_share_token', token)
            .maybeSingle();
    }
    if (res.error || !res.data) return { status: 'missing' };
    const booking = res.data;
    if (booking.summary_share_expires_at
        && new Date(booking.summary_share_expires_at).getTime() <= Date.now()) {
        return { status: 'expired', booking };
    }
    return { status: 'ok', booking };
}

async function reactionState(supabase, sitId, hash) {
    const { data, error } = await supabase
        .from('summary_guest_reactions')
        .select('kind')
        .eq('sit_id', sitId)
        .eq('token_hash', hash);
    if (error) {
        // Pre-migration the table does not exist: report "nothing
        // yet" rather than failing the page's state read.
        if (/summary_guest_reactions/.test(error.message || '')) {
            return { loved: false, noted: false, tableMissing: true };
        }
        throw error;
    }
    return {
        loved: (data || []).some(r => r.kind === 'love'),
        noted: (data || []).some(r => r.kind === 'note'),
        tableMissing: false,
    };
}

async function memberFirstName(supabase, id) {
    if (!id) return '';
    const { data } = await supabase
        .from('members')
        .select('first_name')
        .eq('id', id)
        .maybeSingle();
    return (data?.first_name || '').trim();
}

async function notifyBoth(supabase, booking, kind, noteText) {
    const child = firstChildName(booking.children_names);
    const senderFirst = await memberFirstName(supabase, booking.family_member_id);
    const senderName = senderFirst || 'The parent';

    const rows = [];
    if (booking.family_member_id) {
        rows.push({
            user_id: booking.family_member_id,
            type: 'village_update',
            title: kind === 'love'
                ? 'A guest loved the summary you shared'
                : 'A guest sent a note about the summary you shared',
            body: kind === 'love'
                ? `Someone you shared ${child}'s care summary with sent some love back.`
                : `Someone you shared ${child}'s care summary with wrote: \u201C${noteText}\u201D`,
            link: `/sits/${booking.id}`,
        });
    }
    if (booking.caregiver_member_id) {
        rows.push({
            user_id: booking.caregiver_member_id,
            type: 'village_update',
            title: kind === 'love'
                ? 'A guest loved your care summary'
                : 'A guest sent a note about your care summary',
            body: kind === 'love'
                ? `Someone ${senderName} shared your summary for ${child} with sent some love back.`
                : `Someone ${senderName} shared your summary for ${child} with wrote: \u201C${noteText}\u201D`,
            link: `/sits/${booking.id}`,
        });
    }
    if (rows.length === 0) return;
    const { error } = await supabase.from('notifications').insert(rows);
    if (error) console.error('shared-summary-react: notification insert failed:', error.message);
}

export const handler = async (event) => {
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: '' };
    }
    if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
    }

    let token = '';
    let kind = '';
    let noteRaw = '';
    if (event.httpMethod === 'GET') {
        token = (event.queryStringParameters || {}).token || '';
    } else {
        try {
            const body = JSON.parse(event.body || '{}');
            token = typeof body.token === 'string' ? body.token : '';
            kind = typeof body.kind === 'string' ? body.kind : '';
            noteRaw = body.note;
        } catch {
            return { statusCode: 400, headers, body: JSON.stringify({ error: 'Bad request' }) };
        }
    }

    if (!/^[0-9a-f]{64}$/.test(token)) {
        return { statusCode: 404, headers, body: JSON.stringify({ error: 'not_available' }) };
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
        console.error('Missing env vars');
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Configuration error' }) };
    }

    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const found = await loadBookingByToken(supabase, token);
        if (found.status === 'missing') {
            return { statusCode: 404, headers, body: JSON.stringify({ error: 'not_available' }) };
        }
        if (found.status === 'expired') {
            return { statusCode: 410, headers, body: JSON.stringify({ error: 'expired' }) };
        }
        const booking = found.booking;
        const hash = tokenHash(token);

        if (event.httpMethod === 'GET') {
            const state = await reactionState(supabase, booking.id, hash);
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ loved: state.loved, noted: state.noted }),
            };
        }

        // POST: one reaction.
        if (kind !== 'love' && kind !== 'note') {
            return { statusCode: 400, headers, body: JSON.stringify({ error: 'Bad request' }) };
        }
        const noteText = kind === 'note' ? sanitizeNote(noteRaw) : null;
        if (kind === 'note' && !noteText) {
            return { statusCode: 400, headers, body: JSON.stringify({ error: 'A note needs some words.' }) };
        }

        const before = await reactionState(supabase, booking.id, hash);
        if (before.tableMissing) {
            return { statusCode: 503, headers, body: JSON.stringify({ error: 'Reactions are not available yet.' }) };
        }
        const already = kind === 'love' ? before.loved : before.noted;
        if (already) {
            return {
                statusCode: 200, headers,
                body: JSON.stringify({ state: 'already', loved: before.loved, noted: before.noted }),
            };
        }

        const { error: insertError } = await supabase
            .from('summary_guest_reactions')
            .insert({ sit_id: booking.id, token_hash: hash, kind, note: noteText });
        if (insertError) {
            // A unique violation means a twin request won the race —
            // that IS "already reacted", not an error.
            if (/duplicate key|unique/i.test(insertError.message || '')) {
                const now = await reactionState(supabase, booking.id, hash);
                return {
                    statusCode: 200, headers,
                    body: JSON.stringify({ state: 'already', loved: now.loved, noted: now.noted }),
                };
            }
            console.error('shared-summary-react: insert failed:', insertError.message);
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Your reaction could not be saved. Please try again.' }) };
        }

        await notifyBoth(supabase, booking, kind, noteText);

        const after = await reactionState(supabase, booking.id, hash);
        return {
            statusCode: 200, headers,
            body: JSON.stringify({ state: 'recorded', loved: after.loved, noted: after.noted }),
        };
    } catch (err) {
        console.error('shared-summary-react error:', err);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Something went wrong. Please try again.' }) };
    }
};
