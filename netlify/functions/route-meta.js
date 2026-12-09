// Public-route link previews (SEO shell pass, 2026-12-03).
//
// Every SPA route used to serve the identical static index.html, so a
// pasted /terms, /waitlist, or /refer-a-caretaker link unfurled as the
// generic homepage card, and crawlers that don't run JS saw one title
// and description for the whole site. A set of _redirects rules now
// routes the public pages through this function, which returns the
// same app shell with the head tags rewritten for THIS page — the
// pattern build #43 established in shared-summary-meta.js.
//
// The titles and descriptions below mirror the pages' own
// react-helmet-async copy (and ROUTE_TITLES in src/App.tsx) verbatim
// where a page has one, so the static preview and the rendered page
// say the same words. /refer-a-caretaker has no Helmet of its own; its
// line is written from the page's own headline. Keep this map in step
// with ROUTE_META in src/App.tsx, which applies the same values in
// the browser on navigation.
//
// For a real browser nothing changes: same shell, same app, same
// route. Unknown paths fall back to the untouched shell.

const ROUTE_META = {
    '/': {
        title: 'Opeari - Every family needs a village. Opeari builds yours.',
        description:
            "Caregivers join through referrals from families they've cared for. Local families and caregivers are introduced through people who know them — and every session includes live Care Updates and an end-of-care summary.",
    },
    '/waitlist': {
        title: 'Opeari - Join the Waitlist',
        description:
            'Join the waitlist for Opeari — a private network for coordinating care with the sitters and families you already trust. Every request is reviewed personally.',
    },
    '/why-opeari': {
        title: 'Why Opeari | Every family needs a village',
        description:
            'Why Opeari exists: a calmer way to coordinate care with sitters you already know and trust — no agencies, no strangers, no marketplace.',
    },
    '/faq': {
        title: 'FAQ | Opeari',
        description:
            'Common questions about Opeari — how it works, trust and safety, and coordinating care with people you already know.',
    },
    '/how-it-works': {
        title: 'How It Works | Opeari',
        description:
            'Three steps: get invited by someone who knows you, confirm your care with secure care details, then follow the day with updates and photos — and a summary after.',
    },
    '/contact': {
        title: 'Opeari - Contact Us',
        description: "Contact Opeari support. We're here to help you build your childcare village.",
    },
    '/privacy': {
        title: 'Privacy Policy | Opeari',
        description: 'Privacy Policy for Opeari (Beta). How we collect, use, and protect your data.',
    },
    '/terms': {
        title: 'Terms of Use | Opeari',
        description: 'Terms of Use for Opeari (Beta). Read our guidelines for building a safe, trusted care network.',
    },
    '/refer-a-caretaker': {
        title: 'Refer a Caretaker | Opeari',
        description:
            'Refer a caretaker you trust to Opeari. It takes about 20 seconds: share their name and one way to reach them, and they decide whether to join.',
    },
    '/join-family': {
        title: "You've Been Referred | Opeari",
        description:
            'A caregiver who knows your family referred you to Opeari — a private network where local families and caregivers are introduced through people who know them.',
    },
    '/login': {
        title: 'Opeari - Login',
        description: 'Sign in to Opeari to coordinate care with sitters you already know and trust.',
    },
    '/guia': {
        title: 'Opeari en español | Opeari',
        description:
            'Cómo funciona Opeari y qué aceptas al unirte, explicado en español: la lista de espera, tu tarifa, el día del cuidado, la seguridad y tu privacidad.',
    },
};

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

function replaceMetaContent(html, attrName, key, value) {
    const re = new RegExp(`(<meta\\s+${attrName}="${key}"\\s+content=")[^"]*(")`);
    return html.replace(re, `$1${escapeAttr(value)}$2`);
}

function injectRouteMeta(html, { title, description, pageUrl }) {
    let out = html;
    out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeText(title)}</title>`);
    out = replaceMetaContent(out, 'property', 'og:title', title);
    out = replaceMetaContent(out, 'property', 'og:description', description);
    out = replaceMetaContent(out, 'property', 'og:url', pageUrl);
    out = replaceMetaContent(out, 'property', 'twitter:title', title);
    out = replaceMetaContent(out, 'property', 'twitter:description', description);
    out = replaceMetaContent(out, 'property', 'twitter:url', pageUrl);
    out = replaceMetaContent(out, 'name', 'description', description);
    out = out.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${escapeAttr(pageUrl)}$2`);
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

    // Normalize: strip a trailing slash (except root) so /waitlist/
    // and /waitlist share one entry.
    let path = event.path || '/';
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    const meta = ROUTE_META[path];

    // The app shell, fetched from the site's own static index.html —
    // the same bytes every other SPA route serves.
    let shell;
    try {
        const res = await fetch(`${origin}/index.html`);
        if (!res.ok) throw new Error(`shell fetch ${res.status}`);
        shell = await res.text();
        if (!shell.includes('id="root"')) throw new Error('shell fetch did not return the app index');
    } catch (err) {
        console.error('route-meta: could not load the app shell; sending the browser to the homepage instead.', err);
        return { statusCode: 302, headers: { Location: `${origin}/`, 'Cache-Control': 'no-store' }, body: '' };
    }

    if (!meta) {
        // Not a mapped public route: the generic shell, untouched.
        return { statusCode: 200, headers: htmlHeaders, body: shell };
    }

    const pageUrl = path === '/' ? `${origin}/` : `${origin}${path}`;
    const html = injectRouteMeta(shell, { title: meta.title, description: meta.description, pageUrl });

    return { statusCode: 200, headers: htmlHeaders, body: html };
};
