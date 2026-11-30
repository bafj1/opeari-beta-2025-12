// Distance in words (build #45). Distances are computed server-side
// from zip-code centroids and are only ever expressed like this —
// "about 2 miles away" — never as a pin or a precise figure: the
// words are the privacy boundary as much as the rounding is.
export function distanceWords(miles: number | null | undefined): string | null {
    if (miles === null || miles === undefined || !isFinite(miles)) return null;
    if (miles < 0.95) return 'Less than a mile away';
    const rounded = Math.round(miles);
    if (rounded <= 1) return 'About a mile away';
    return `About ${rounded} miles away`;
}

// "Connected through Julia M." — the friends-of-friends path label,
// from the mutual connection's first name + last initial.
export function connectedThroughLabel(
    via: { first_name?: string | null; last_initial?: string | null } | null | undefined,
): string | null {
    if (!via || !via.first_name) return null;
    const last = (via.last_initial || '').trim();
    return `Connected through ${via.first_name}${last ? ` ${last}.` : ''}`;
}
