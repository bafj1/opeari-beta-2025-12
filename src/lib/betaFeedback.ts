import { supabase } from './supabase';
import type { Lang } from './sitHelpers';

// ── Beta agreement + feedback transport (2026-12-10) ─────────────
// The frontend half of the beta feedback pair, written against the
// backend contract in the same build:
//
//   get_beta_agreement(p_version text) returns boolean
//   accept_beta_agreement(p_version text) returns timestamptz
//   submit_beta_feedback(p_category, p_message, p_page_path,
//                        p_locale) returns uuid
//   POST /.netlify/functions/notify-beta-feedback { feedbackId }
//        with the member's Bearer JWT
//
// Privacy posture: the only context that travels with a note is a
// sanitized page path (below) and the interface language. No user
// agent, no viewport, no query string, no page contents. The stored
// row is the success: the notification email is fire-and-forget, and
// its failure never turns a saved note into an error on screen.

/** Bump only with new agreement copy and a deliberate re-ask — and
 * in the same change, bump the server-side allowlist literal in
 * BOTH get_beta_agreement and accept_beta_agreement (new migration);
 * the RPCs reject any other version. */
export const BETA_AGREEMENT_VERSION = '2026-12-10';

export const BETA_FEEDBACK_MAX_MESSAGE_LENGTH = 4000;

export type BetaFeedbackCategory =
    | 'bug'
    | 'idea'
    | 'something_felt_off'
    | 'thanks';

export type BetaFeedbackErrorCode =
    | 'beta_feedback_rate_limited'
    | 'beta_feedback_invalid'
    | 'beta_feedback_member_required'
    | 'unknown';

export class BetaFeedbackError extends Error {
    code: BetaFeedbackErrorCode;

    constructor(code: BetaFeedbackErrorCode) {
        super(code);
        this.name = 'BetaFeedbackError';
        this.code = code;
    }
}

const KNOWN_CODES: BetaFeedbackErrorCode[] = [
    'beta_feedback_rate_limited',
    'beta_feedback_invalid',
    'beta_feedback_member_required',
];

// The RPCs raise with the code in the error text; PostgREST may
// surface it in message, details, or hint, so read all three rather
// than trusting one field. Anything unrecognized (including the
// function not existing yet on an un-migrated database) is 'unknown'
// and the caller decides whether that hides the feature or shows a
// plain try-again line.
function toBetaFeedbackError(error: unknown): BetaFeedbackError {
    const parts: string[] = [];
    if (error && typeof error === 'object') {
        for (const key of ['message', 'details', 'hint', 'code'] as const) {
            const value = (error as Record<string, unknown>)[key];
            if (typeof value === 'string') parts.push(value);
        }
    } else if (typeof error === 'string') {
        parts.push(error);
    }
    const text = parts.join(' ');
    const code = KNOWN_CODES.find((known) => text.includes(known)) ?? 'unknown';
    return new BetaFeedbackError(code);
}

// ── Page-path sanitization ────────────────────────────────────────
// A note should tell us which surface wobbled, never whose. Route
// parameters are member, care-session, message, and need ids, so
// they are replaced before anything leaves the browser:
//   - pathname only: query and hash are cut even if a caller passes
//     a fuller string by mistake (tokens ride in query strings);
//   - the segment after a known id-bearing route becomes ':id';
//   - a UUID or other long id-shaped segment anywhere becomes ':id'
//     (invite and shared-summary tokens included, even though the
//     feedback button only mounts inside the signed-in app);
//   - the result always starts with '/', carries no '?' or '#', and
//     fits the backend's 500-character limit.
const ID_BEARING_SEGMENTS = new Set([
    'sits',
    'messages',
    'member',
    'jobs',
    'profile',
    // Token-bearing routes outside the app layout, redacted too so
    // this helper stays safe wherever it is reused.
    'invite',
    'shared-summary',
]);

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX_SEGMENT = /^[0-9a-f]{16,}$/i;
const LONG_NUMERIC_SEGMENT = /^\d{6,}$/;
// A long opaque token: 16+ url-safe characters with at least one
// digit. Ordinary route words ('caregiver-interest',
// 'refer-a-caretaker') carry no digit and pass through untouched.
const LONG_TOKEN_SEGMENT = /^(?=.*\d)[A-Za-z0-9_-]{16,}$/;

function isIdShaped(segment: string): boolean {
    return (
        UUID_SEGMENT.test(segment) ||
        LONG_HEX_SEGMENT.test(segment) ||
        LONG_NUMERIC_SEGMENT.test(segment) ||
        LONG_TOKEN_SEGMENT.test(segment) ||
        segment.includes('@') ||
        /%40/i.test(segment)
    );
}

export function sanitizeBetaFeedbackPath(pathname: string): string {
    const pathOnly = (pathname || '/').split(/[?#]/)[0] || '/';
    const withLeadingSlash = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
    const segments = withLeadingSlash.split('/');
    const sanitized = segments.map((segment, index) => {
        if (!segment) return segment;
        const previous = segments[index - 1]?.toLowerCase();
        if (previous && ID_BEARING_SEGMENTS.has(previous)) return ':id';
        if (isIdShaped(segment)) return ':id';
        return segment;
    });
    const joined = sanitized.join('/') || '/';
    return joined.length > 500 ? joined.slice(0, 500) : joined;
}

// ── Agreement ─────────────────────────────────────────────────────

/**
 * True when this member has accepted the current agreement version.
 * Throws on any RPC failure — including an un-migrated database —
 * so the caller can hide the whole feature and leave the app usable
 * rather than guessing.
 */
export async function getBetaAgreement(): Promise<boolean> {
    const { data, error } = await supabase.rpc('get_beta_agreement', {
        p_version: BETA_AGREEMENT_VERSION,
    });
    if (error) throw toBetaFeedbackError(error);
    if (typeof data !== 'boolean') throw new BetaFeedbackError('unknown');
    return data;
}

/** Records acceptance of the current version; returns its timestamp. */
export async function acceptBetaAgreement(): Promise<string> {
    const { data, error } = await supabase.rpc('accept_beta_agreement', {
        p_version: BETA_AGREEMENT_VERSION,
    });
    if (error) throw toBetaFeedbackError(error);
    // Success only on a real stored timestamp — a no-error reply
    // without one is a failure, not an acceptance.
    if (typeof data !== 'string' || Number.isNaN(Date.parse(data))) {
        throw new BetaFeedbackError('unknown');
    }
    return data;
}

// ── Feedback ──────────────────────────────────────────────────────

// Fire-and-forget notification, the same posture as the care-event
// emails in notifications.ts: the row is already saved, so a failed
// or slow email must never reach the member's screen. The session is
// read fresh here, at send time, rather than reusing a token some
// component captured earlier.
async function notifyBetaFeedback(feedbackId: string): Promise<void> {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch('/.netlify/functions/notify-beta-feedback', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ feedbackId }),
        });
        if (!res.ok) {
            console.error(`Beta feedback notification was not accepted (status ${res.status}).`);
        }
    } catch {
        console.error('Beta feedback notification failed (non-blocking).');
    }
}

export interface SubmitBetaFeedbackArgs {
    category: BetaFeedbackCategory;
    message: string;
    /** Raw router pathname; sanitized here before it travels. */
    pagePath: string;
    locale: Lang;
}

/**
 * Saves one feedback note and kicks off the notification email
 * without waiting for it. Resolves with the new row's id as soon as
 * the row exists; throws a BetaFeedbackError with a typed code when
 * the RPC refuses (rate limit, invalid note, member required).
 */
export async function submitBetaFeedback(
    args: SubmitBetaFeedbackArgs,
): Promise<string> {
    const { data, error } = await supabase.rpc('submit_beta_feedback', {
        p_category: args.category,
        p_message: args.message.trim(),
        p_page_path: sanitizeBetaFeedbackPath(args.pagePath),
        p_locale: args.locale,
    });
    if (error) throw toBetaFeedbackError(error);
    // Success only on a saved row's id — a no-error reply without
    // one must not show "We have it" (the draft stays, generic error).
    if (typeof data !== 'string' || data.length === 0) {
        throw new BetaFeedbackError('unknown');
    }
    void notifyBetaFeedback(data);
    return data;
}
