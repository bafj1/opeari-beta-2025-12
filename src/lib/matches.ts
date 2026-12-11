import { supabase } from './supabase';

// ── Matches, Layer 1 (2026-12-08) ────────────────────────────
// The Matches tab shows the introductions the operator makes
// personally — there is no browsing and no self-matching in
// Layer 1. All member-facing data comes from the
// get_my_introductions() RPC (migrations 20261208050000 +
// 20261208060000, which added the connection path), which
// returns curated cards only: names stay first name + last
// initial until a pair is connected, and distance arrives as a
// BAND key, never a number. Raw miles and precise coordinates
// never cross to a member — that is the privacy boundary, and
// it is enforced in the database, not just in this file.
//
// Like every garnish in this codebase, reads fail soft: on an
// un-migrated database (RPC missing) the tab simply reads as
// "no introductions yet" instead of erroring.

export type ConnectorKind =
    | 'mutual'
    | 'referrer'
    | 'referred_other'
    | 'referred_by_other'
    | 'opeari';

export interface IntroductionCard {
    id: string;
    status: 'pending' | 'connected';
    why_note: string | null;
    created_at: string;
    connected_at: string | null;
    my_role: 'caregiver' | 'family';
    /** Who connects the pair — the middle of the Village Card
     *  path (migration 20261208060000). Absent on an un-migrated
     *  database; cardConnector() normalizes that to Opeari. */
    connector?: {
        kind: ConnectorKind;
        display_name: string | null;
    } | null;
    other: {
        member_id: string;
        display_name: string;
        neighborhood: string | null;
        // No zip_code: removed from get_my_introductions() 2026-12-11 (20261211030000).
        avatar_url: string | null;
        distance_band: string | null;
        age_groups: string[];
        arrangement_types: string[];
    };
}

export interface CardConnector {
    kind: ConnectorKind;
    displayName: string | null;
}

/** The connector for a card, normalized: anything missing or
 *  unrecognized reads as the Opeari path (You → Opeari → them),
 *  which is always honest — Opeari made every introduction. */
export function cardConnector(intro: IntroductionCard): CardConnector {
    const c = intro.connector;
    if (!c || !c.kind) return { kind: 'opeari', displayName: null };
    return { kind: c.kind, displayName: c.display_name ?? null };
}

export async function fetchMyIntroductions(): Promise<IntroductionCard[]> {
    try {
        const { data, error } = await supabase.rpc('get_my_introductions');
        if (error || !Array.isArray(data)) return [];
        return data as IntroductionCard[];
    } catch {
        return [];
    }
}

/** The distance band vocabulary (migration 20261208040000 §3).
 *  Bands are words on purpose — the same rule as lib/distance:
 *  a member sees how close, never how exactly. */
export const DISTANCE_BAND_LABELS: Record<string, string> = {
    under_1: 'Less than a mile away',
    under_2: 'Under 2 miles away',
    miles_2_5: '2–5 miles away',
    miles_5_10: '5–10 miles away',
    over_10: 'Over 10 miles away',
};

export function distanceBandLabel(band: string | null | undefined): string | null {
    if (!band) return null;
    return DISTANCE_BAND_LABELS[band] || null;
}

// ── Precise location (optional, private) ─────────────────────
// A member can offer a precise location so matching can use
// real distance instead of ZIP centroids. It is stored by
// set_my_precise_location() in member_locations_private — a
// table no member-facing query can read — and the only thing
// that ever comes back out is a distance band. The member's
// own state check returns whether a precise location is on
// file, never the coordinates.

export interface MyLocationState {
    hasPrecise: boolean;
    source: string | null;
}

export async function fetchMyLocationState(): Promise<MyLocationState> {
    try {
        const { data, error } = await supabase.rpc('get_my_location_state');
        if (error || !data) return { hasPrecise: false, source: null };
        return { hasPrecise: !!data.has_precise, source: data.source ?? null };
    } catch {
        return { hasPrecise: false, source: null };
    }
}

export async function saveMyPreciseLocation(input: {
    lat: number | null;
    lng: number | null;
    source: 'pin' | 'cross_streets' | 'zip';
    crossStreets?: string | null;
}): Promise<boolean> {
    try {
        const { data, error } = await supabase.rpc('set_my_precise_location', {
            p_lat: input.lat,
            p_lng: input.lng,
            p_source: input.source,
            p_cross_streets: input.crossStreets ?? null,
        });
        return !error && !!data?.ok;
    } catch {
        return false;
    }
}

// ── Geocoding (cross streets → coordinates, once) ────────────
// TODO(config): the default geocoder is OpenStreetMap Nominatim
// — free and keyless, suitable for the founding cohort's volume
// (one lookup per member, cached forever in
// member_locations_private). Before any public scale, swap this
// for the paid provider chosen at that point by setting
// VITE_GEOCODER_URL / VITE_GEOCODER_KEY; the rest of the flow
// does not change. When geocoding fails or is unavailable, the
// cross streets are still saved and matching falls back to the
// member's ZIP centroid server-side — the fallback is the
// design, not an error path.
const GEOCODER_URL =
    (import.meta as any).env?.VITE_GEOCODER_URL || 'https://nominatim.openstreetmap.org/search';

export async function geocodeCrossStreets(
    crossStreets: string,
    zip: string | null,
): Promise<{ lat: number; lng: number } | null> {
    const q = [crossStreets, zip].filter(Boolean).join(', ');
    if (!q) return null;
    try {
        const url = `${GEOCODER_URL}?format=json&limit=1&q=${encodeURIComponent(q)}`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) return null;
        const rows = await res.json();
        const first = Array.isArray(rows) ? rows[0] : null;
        if (!first) return null;
        const lat = parseFloat(first.lat);
        const lng = parseFloat(first.lon);
        if (!isFinite(lat) || !isFinite(lng)) return null;
        return { lat, lng };
    } catch {
        return null;
    }
}
