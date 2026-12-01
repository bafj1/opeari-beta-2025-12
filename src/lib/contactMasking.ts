// Build #5 — contact hiding (the Bambino model), display layer.
//
// Phone numbers and emails are never displayed to another member.
// When someone types a number or an email into a message anyway, the
// RECIPIENT sees it masked; the sender always sees their own message
// exactly as typed. Masking happens on READ, in the render path only —
// the stored message text is never rewritten, so the sender's history
// and any future policy change stay truthful.
//
// Masking treatment (judgment call, flagged in the Build #5 report):
//   phone → (•••) •••-1234   (last 4 visible — enough to recognise a
//                             number you already know, useless to dial
//                             one you don't)
//   email → ••••@••••.com    (shape visible, address not)
//
// Detection is deliberately conservative: US numbers in the common
// shapes (parenthesised or bare area code, space/dot/dash separators,
// optional +1) or a bare 10/11-digit run. Prices, dates, times and
// ZIP+4s do not match the 3-3-4 grouping and pass through untouched.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// Grouped US number: (+1 / 1) (424) 373-1475 · 424-373-1475 ·
// 424.373.1475 · 4243731475 (bare run) · 14243731475 (bare run w/ 1).
const PHONE_RE =
    /(?<!\d)(?:\+?1[\s.\-]?)?(?:\(\d{3}\)|\d{3})[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)|(?<!\d)1\d{10}(?!\d)|(?<!\d)\d{10}(?!\d)/g;

function digitsOf(s: string): string {
    return s.replace(/\D/g, '');
}

function isPhoneCandidate(raw: string): boolean {
    const d = digitsOf(raw);
    return d.length === 10 || (d.length === 11 && d.startsWith('1'));
}

function maskPhone(raw: string): string {
    const d = digitsOf(raw);
    const last4 = d.slice(-4);
    return `(•••) •••-${last4}`;
}

function maskEmail(raw: string): string {
    const tld = raw.slice(raw.lastIndexOf('.') + 1);
    return `••••@••••.${tld}`;
}

/** True when the text contains something that looks like a phone
 *  number or an email address (drives the composer nudge). */
export function containsContactInfo(text: string): boolean {
    if (!text) return false;
    if (new RegExp(EMAIL_RE.source).test(text)) return true;
    const re = new RegExp(PHONE_RE.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (isPhoneCandidate(m[0])) return true;
    }
    return false;
}

/** Mask every phone number and email address in the text. Emails are
 *  masked first so a digit-run inside an address is never mistaken
 *  for a phone number. */
export function maskContactInfo(text: string): string {
    if (!text) return text;
    const emailsMasked = text.replace(EMAIL_RE, (m) => maskEmail(m));
    return emailsMasked.replace(PHONE_RE, (m) =>
        isPhoneCandidate(m) ? maskPhone(m) : m,
    );
}

/** (424) 373-1475 formatting for a number the viewer is ENTITLED to
 *  see (their own, or a booking counterpart's care-day share). Falls
 *  back to the raw string for anything that isn't a US number. */
export function formatPhoneDisplay(raw: string | null | undefined): string {
    const value = (raw || '').trim();
    if (!value) return '';
    const d = digitsOf(value);
    if (d.length === 10) {
        return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
    }
    if (d.length === 11 && d.startsWith('1')) {
        return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
    }
    return value;
}

/** Local YYYY-MM-DD for "today" (care-day comparisons). */
export function localTodayStr(now: Date = new Date()): string {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
