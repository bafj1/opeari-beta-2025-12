// ZIP -> city (2026-12-11). zip_centroids holds only zip/lat/lng
// (GeoNames seed, build 45) — no city/state columns — so no RPC can
// answer this. Instead of bloating the bundle with a 41k-row dataset
// we reuse the geocoder the repo already calls (matches.ts:
// Nominatim by default, VITE_GEOCODER_URL to swap), with the small
// local table first. Result is always editable; failure means manual
// entry, never a blocked form.
//
// OPEN CALL FOR BREADA (verifier 2026-12-11, in the PR body): the
// remote call is browser-direct, so OpenStreetMap sees the 5-digit
// ZIP plus the member's IP / user agent / referrer origin, and no
// privacy copy discloses a geocoder yet. Nominatim's usage policy
// also frowns on client autocomplete-style use. The clean fix is a
// seeded ZIP->city table (or server proxy) + a privacy disclosure;
// that is a product/policy decision, not built unprompted here.
// Mitigations in this file: complete ZIPs only, local table first,
// remote calls debounced and superseded calls dropped, 4s timeout,
// successes cached only (a transient failure retries next time),
// and callers ignore a response once the city was edited by hand or
// the ZIP changed, and never look up a seeded ZIP whose city is
// already known.
import { lookupZip } from './zipLookup';
const URL_BASE = (import.meta as any).env?.VITE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const cache = new Map<string, string>();
let pending: { zip: string; resolve: (c: string | null) => void; timer: ReturnType<typeof setTimeout> } | null = null;

async function fetchCity(zip: string): Promise<string | null> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
        const r = await fetch(`${URL_BASE}?format=json&limit=1&addressdetails=1&countrycodes=us&postalcode=${zip}`,
            { headers: { Accept: 'application/json' }, signal: ctl.signal });
        if (!r.ok) return null;
        const rows = await r.json(); const a = rows?.[0]?.address || {};
        return a.city || a.town || a.village || a.municipality || a.hamlet || null;
    } catch { return null; } finally { clearTimeout(t); }
}

export function cityForZip(zip: string): Promise<string | null> {
    if (!/^\d{5}$/.test(zip)) return Promise.resolve(null);
    const local = lookupZip(zip)?.city; if (local) return Promise.resolve(local);
    if (cache.has(zip)) return Promise.resolve(cache.get(zip)!);
    // Debounce: only a complete ZIP that stays put for 500ms is sent;
    // a newer ZIP supersedes (resolves null) the one still waiting.
    if (pending) { clearTimeout(pending.timer); pending.resolve(null); pending = null; }
    return new Promise(resolve => {
        const timer = setTimeout(async () => {
            pending = null;
            const city = await fetchCity(zip);
            if (city) cache.set(zip, city); // negatives never cached
            resolve(city);
        }, 500);
        pending = { zip, resolve, timer };
    });
}
