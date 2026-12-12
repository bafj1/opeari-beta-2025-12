// ZIP -> city, local table ONLY (2026-12-11 merge-readiness guard).
// The browser-direct Nominatim fallback is removed: it sent the
// 5-digit ZIP plus IP/user-agent/referrer to OpenStreetMap with no
// privacy disclosure, and Nominatim's policy frowns on client
// autocomplete-style use. Unknown ZIP resolves null and the caller
// leaves City blank for manual entry (city is required, editable,
// never a blocked form). Revisit only with a seeded ZIP->city table
// or a disclosed server proxy. NOTE: matches.ts cross-streets
// geocoding is a separate, pre-existing Nominatim call, not this one.
import { lookupZip } from './zipLookup';

export function cityForZip(zip: string): Promise<string | null> {
    if (!/^\d{5}$/.test(zip)) return Promise.resolve(null);
    return Promise.resolve(lookupZip(zip)?.city || null);
}
