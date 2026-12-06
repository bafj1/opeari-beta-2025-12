import { handler as sharedSummaryHandler } from './shared-summary.js';

// Build #43: a shared summary link gets its OWN link preview.
//
// /shared-summary/:token is an SPA route, so a crawler (iMessage,
// Facebook, Slack…) only ever saw the static index.html — every
// summary unfurled as the generic homepage card (pear mascot +
// homepage tagline), no matter whose day it was. A _redirects rule
// now routes /shared-summary/* through this function, which returns
// the same app shell with the head tags rewritten for THIS summary:
//
//   og:title       — the keepsake's own title ("Kit's afternoon
//                    with Khamarie"), derived exactly as
//                    SummaryKeepsake.summaryTitle derives it.
//   og:description — one warm line composed from the same curated
//                    payload the page itself loads: the day, the
//                    tallies, and whether the sitter left a note.
//   og:image       — /og-summary.png, a designed brand card
//                    (served by the og-image function).
//                    Deliberately NOT one of the day's photos:
//                    platform preview caches must never hold a
//                    child's image.
//
// The payload comes from the build #39 handler, invoked in-process,
// so the curated field set — and its forbidden list (no address,
// health details, care notes, last names) — is inherited, not
// re-implemented. An unknown or revoked token falls back to the
// untouched shell with the generic tags, and the SPA renders its
// own "no longer available" state exactly as before. For a real
// browser nothing changes: same shell, same app, same route.

const htmlHeaders = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
};

function escapeAttr(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeText(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ── Mirrors of SummaryKeepsake's title helpers ──────────────────
// The keepsake derives its title in the browser from the payload's
// childNames + startTime + sitterFirstName; the preview must say
// the same words, so the same three rules live here. Keep them in
// step with src/components/sits/SummaryKeepsake.tsx.
function firstChildName(childrenNames) {
    const first = (childrenNames || '').split(',')[0].trim();
    return first.split(' ')[0] || 'Your child';
}

function partOfDay(startTime) {
    if (!startTime) return 'day';
    const hour = parseInt(String(startTime).split(':')[0], 10);
    if (isNaN(hour)) return 'day';
    if (hour < 12) return 'morning';
    if (hour < 17) return 'afternoon';
    return 'evening';
}

function summaryTitle(childrenNames, startTime, sitterFirstName) {
    return `${firstChildName(childrenNames)}'s ${partOfDay(startTime)} with ${sitterFirstName}`;
}

// ── The description line ────────────────────────────────────────
// Build #8: the unfurl carries the sender frame too — the first
// five seconds a cold recipient gets happen here, in the text
// thread, before any tap. "Shared by Breada F. — Sunday,
// November 29 · 2 meals, a nap, 1 activity, 2 photos, and a note
// from the sitter. A peary sweet care summary by Opeari." The
// sender is first name + last initial from the curated payload
// (build #8); tallies follow the keepsake's own counting (feed
// highlights first, stored meal/nap text as the fallback) and stay
// inside the curated payload.
function buildDescription(payload) {
    const shortDate = (payload.dateLabel || '').replace(/, \d{4}$/, '');
    const kinds = (payload.highlights || []).map(h => h.kind);
    const count = (kind) => kinds.filter(k => k === kind).length;

    const parts = [];
    const meals = count('meal');
    if (meals > 0) parts.push(meals === 1 ? '1 meal' : `${meals} meals`);
    else if (payload.mealsText) parts.push('meals');
    const naps = count('nap');
    if (naps > 0) parts.push(naps === 1 ? 'a nap' : `${naps} naps`);
    else if (payload.napText) parts.push('a nap');
    // Overnight kinds (2026-12-05): counted only when the night
    // actually carried them — childcare payloads never do, so
    // their description line is unchanged.
    const feeds = count('feed');
    if (feeds > 0) parts.push(feeds === 1 ? '1 feed' : `${feeds} feeds`);
    const sleeps = count('sleep');
    if (sleeps > 0) parts.push(sleeps === 1 ? '1 sleep stretch' : `${sleeps} sleep stretches`);
    const activities = count('activity');
    if (activities > 0) parts.push(activities === 1 ? '1 activity' : `${activities} activities`);
    const diapers = count('diaper');
    if (diapers > 0) parts.push(diapers === 1 ? '1 diaper change' : `${diapers} diaper changes`);
    if ((payload.photos || []).length > 0) {
        parts.push(payload.photos.length === 1 ? '1 photo' : `${payload.photos.length} photos`);
    }
    if (payload.closingNote) parts.push('a note from the sitter');

    let list = '';
    if (parts.length === 1) list = parts[0];
    else if (parts.length === 2) list = parts.join(' and ');
    else if (parts.length > 2) list = `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;

    const sharedBy = payload.senderLabel ? `Shared by ${payload.senderLabel} — ` : '';
    if (shortDate && list) return `${sharedBy}${shortDate} · ${list}. A peary sweet care summary by Opeari.`;
    if (shortDate) return `${sharedBy}${shortDate}. A peary sweet care summary by Opeari.`;
    return `${sharedBy}A peary sweet care summary by Opeari.`;
}

function replaceMetaContent(html, attrName, key, value) {
    const re = new RegExp(`(<meta\\s+${attrName}="${key}"\\s+content=")[^"]*(")`);
    return html.replace(re, `$1${escapeAttr(value)}$2`);
}

function injectSummaryMeta(html, { title, description, shareUrl, imageUrl }) {
    let out = html;
    out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeText(title)} | Opeari</title>`);
    out = replaceMetaContent(out, 'property', 'og:title', title);
    out = replaceMetaContent(out, 'property', 'og:description', description);
    out = replaceMetaContent(out, 'property', 'og:image', imageUrl);
    out = replaceMetaContent(out, 'property', 'og:url', shareUrl);
    out = replaceMetaContent(out, 'property', 'twitter:title', title);
    out = replaceMetaContent(out, 'property', 'twitter:description', description);
    out = replaceMetaContent(out, 'property', 'twitter:image', imageUrl);
    out = replaceMetaContent(out, 'property', 'twitter:url', shareUrl);
    out = replaceMetaContent(out, 'name', 'description', description);
    out = out.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${escapeAttr(shareUrl)}$2`);
    return out;
}

export const handler = async (event) => {
    if (event.httpMethod !== 'GET') {
        return { statusCode: 405, headers: { 'Content-Type': 'text/plain' }, body: 'Method not allowed' };
    }

    let origin = 'https://opeari.com';
    try {
        origin = new URL(event.rawUrl).origin;
    } catch {
        if (event.headers?.host) origin = `https://${event.headers.host}`;
    }

    // The app shell, fetched from the site's own static index.html —
    // the same bytes every other SPA route serves.
    let shell;
    try {
        const res = await fetch(`${origin}/index.html`);
        if (!res.ok) throw new Error(`shell fetch ${res.status}`);
        shell = await res.text();
        if (!shell.includes('id="root"')) throw new Error('shell fetch did not return the app index');
    } catch (err) {
        console.error('shared-summary-meta: could not load the app shell; sending the browser to the homepage instead.', err);
        return { statusCode: 302, headers: { Location: `${origin}/`, 'Cache-Control': 'no-store' }, body: '' };
    }

    const segments = (event.path || '').split('/').filter(Boolean);
    const token = segments[segments.length - 1] || '';

    let payload = null;
    try {
        const res = await sharedSummaryHandler({
            httpMethod: 'GET',
            queryStringParameters: { token },
            headers: {},
        });
        if (res.statusCode === 200) payload = JSON.parse(res.body);
    } catch (err) {
        console.error('shared-summary-meta: payload lookup failed; serving generic preview.', err);
    }

    if (!payload) {
        // Unknown or revoked token: the generic shell, untouched.
        return { statusCode: 200, headers: htmlHeaders, body: shell };
    }

    const title = summaryTitle(payload.childNames, payload.startTime, payload.sitterFirstName);
    const description = buildDescription(payload);
    const html = injectSummaryMeta(shell, {
        title,
        description,
        shareUrl: `${origin}/shared-summary/${token}`,
        imageUrl: `${origin}/og-summary.png`,
    });

    return { statusCode: 200, headers: htmlHeaders, body: html };
};
