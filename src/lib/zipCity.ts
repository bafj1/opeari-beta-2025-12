// ZIP -> city (2026-12-11). zip_centroids holds only zip/lat/lng
// (GeoNames seed, build 45) — no city/state columns — so no RPC can
// answer this. Instead of bloating the bundle with a 41k-row dataset
// we reuse the geocoder the repo already calls (matches.ts:
// Nominatim by default, VITE_GEOCODER_URL to swap), with the small
// local table first. Only the 5-digit ZIP is sent. Result is always
// editable; failure means manual entry, never a blocked form.
import { lookupZip } from './zipLookup';
const URL_BASE = (import.meta as any).env?.VITE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';
const cache = new Map<string, string | null>();
export async function cityForZip(zip: string): Promise<string | null> {
    if (!/^\d{5}$/.test(zip)) return null;
    const local = lookupZip(zip)?.city; if (local) return local;
    if (cache.has(zip)) return cache.get(zip)!;
    let city: string | null = null;
    try {
        const r = await fetch(`${URL_BASE}?format=json&limit=1&addressdetails=1&countrycodes=us&postalcode=${zip}`,
            { headers: { Accept: 'application/json' } });
        if (r.ok) { const rows = await r.json(); const a = rows?.[0]?.address || {};
            city = a.city || a.town || a.village || a.municipality || a.hamlet || null; }
    } catch { city = null; }
    cache.set(zip, city); return city;
}
