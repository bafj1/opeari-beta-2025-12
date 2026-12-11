// ── Caregiver preference intake (2026-12-08) ─────────────────
// The standardized preferences behind concierge matching — the
// questions Breada was asking founding caregivers by email
// (cities, travel range, kinds of care, ages, rates by family
// size, ideal family) — as structured data on caregiver_profiles
// (migration 20261208020000), edited in Settings → Profile and
// nowhere else. One source of truth: the onboarding wizard, the
// dashboard walkthrough card and the public profile all read
// these same columns; nothing here forks them.
//
// What deliberately does NOT live here:
//   * Ages — the existing caregiver_profiles.age_groups column
//     and the AGE_GROUPS vocabulary in lib/constants/careConstants.
//   * Recurring availability — members.schedule /
//     availability_days, edited in the Settings Availability tab
//     (SchedulePanel). The intake links there; it never rebuilds it.
//   * Certifications — caregiver_profiles.certifications with the
//     proof-on-file rule, edited in Caregiver Details.

/** The South Bay cities a caregiver can pick. The app had no
 *  canonical city list before this build; these are the South
 *  Bay and launch-adjacent cities the ZIP database
 *  (lib/zipLookup) already names. Anything else she works in
 *  goes in as her own words (preferred_cities_custom). */
export const SOUTH_BAY_CITIES = [
    'Manhattan Beach',
    'Hermosa Beach',
    'Redondo Beach',
    'El Segundo',
    'Torrance',
    'Palos Verdes Estates',
    'Rancho Palos Verdes',
    'Rolling Hills Estates',
    'Playa del Rey',
    'Westchester',
    'Hawthorne',
    'Gardena',
    'Lawndale',
    'Lomita',
    'San Pedro',
    'Long Beach',
] as const;

/** Arrangement types — canonical values stored on
 *  caregiver_profiles.arrangement_types, validated at the app
 *  layer exactly like service_interests. */
export const ARRANGEMENT_TYPES = [
    { value: 'full_time_nanny', label: 'Full-time nanny' },
    { value: 'part_time_nanny', label: 'Part-time nanny' },
    { value: 'occasional_babysitting', label: 'Occasional babysitting' },
    { value: 'long_term', label: 'Long-term' },
    { value: 'flexible', label: 'Flexible / a mix' },
] as const;

export const ARRANGEMENT_VALUES: string[] = ARRANGEMENT_TYPES.map(t => t.value);

export function arrangementLabel(value: string): string {
    return ARRANGEMENT_TYPES.find(t => t.value === value)?.label || value.replace(/_/g, ' ');
}

/** The travel choices offered as chips; she can also type any
 *  whole number of miles. The stored pair is
 *  (max_travel_miles, max_travel_unit = 'miles'). */
export const TRAVEL_MILE_CHIPS = [5, 10, 15, 20, 30] as const;

/** The preference facts, as stored on caregiver_profiles. */
export interface CaregiverPreferences {
    preferredCities: string[];
    preferredCitiesCustom: string[];
    /** Null = not set yet. This is the hard filter: matching
     *  compares it against the family's distance from her home
     *  ZIP (zip_distance_miles) — she is only introduced to
     *  families inside the range she set. */
    maxTravelMiles: number | null;
    maxTravelUnit: string;
    arrangementTypes: string[];
    /** The 1-child rate is caregiver_profiles.hourly_rate — the
     *  column every surface already reads. These extend it. */
    hourlyRate2Children: number | null;
    hourlyRate3PlusChildren: number | null;
    idealFamily: string;
    /** Matching-team only: never served to other members (it is
     *  absent from get_caregiver_profile_facts by design). */
    preferNotToTakeOn: string;
}

export const EMPTY_PREFERENCES: CaregiverPreferences = {
    preferredCities: [],
    preferredCitiesCustom: [],
    maxTravelMiles: null,
    maxTravelUnit: 'miles',
    arrangementTypes: [],
    hourlyRate2Children: null,
    hourlyRate3PlusChildren: null,
    idealFamily: '',
    preferNotToTakeOn: '',
};

/** Map a caregiver_profiles row (any subset of columns) into the
 *  typed shape. Tolerant of an un-migrated database: absent
 *  columns read as empty, so a profile save never fails because
 *  the migration has not landed yet — the same garnish posture
 *  as service_interests / due_window in Caregiver Details. */
export function preferencesFromRow(row: Record<string, any> | null | undefined): CaregiverPreferences {
    if (!row) return { ...EMPTY_PREFERENCES };
    const num = (v: any): number | null => {
        if (v == null || v === '') return null;
        const n = Number(v);
        return Number.isNaN(n) ? null : n;
    };
    return {
        preferredCities: Array.isArray(row.preferred_cities) ? row.preferred_cities : [],
        preferredCitiesCustom: Array.isArray(row.preferred_cities_custom) ? row.preferred_cities_custom : [],
        maxTravelMiles: num(row.max_travel_miles),
        maxTravelUnit: typeof row.max_travel_unit === 'string' && row.max_travel_unit ? row.max_travel_unit : 'miles',
        arrangementTypes: (Array.isArray(row.arrangement_types) ? row.arrangement_types : [])
            .filter((v: string) => ARRANGEMENT_VALUES.includes(v)),
        hourlyRate2Children: num(row.hourly_rate_2_children),
        hourlyRate3PlusChildren: num(row.hourly_rate_3plus_children),
        idealFamily: row.ideal_family || '',
        preferNotToTakeOn: row.prefer_not_to_take_on || '',
    };
}

/** The upsert payload for the preference columns. */
export function preferencesPayload(p: CaregiverPreferences): Record<string, any> {
    return {
        preferred_cities: p.preferredCities,
        preferred_cities_custom: p.preferredCitiesCustom,
        // max_travel_miles/travel_flexible owned by PreferencesPanel (2026-12-11) — never overwritten here.
        // arrangement_types owned by PreferencesPanel care chips (2026-12-11) — never overwritten here.
        hourly_rate_2_children: p.hourlyRate2Children,
        hourly_rate_3plus_children: p.hourlyRate3PlusChildren,
        ideal_family: p.idealFamily.trim() || null,
        prefer_not_to_take_on: p.preferNotToTakeOn.trim() || null,
    };
}

/** Column names owned by this intake — the garnish list the
 *  Settings save retries without when the migration has not
 *  landed yet. */
export const PREFERENCE_COLUMNS = [
    'preferred_cities', 'preferred_cities_custom',
    'max_travel_miles', 'max_travel_unit', 'arrangement_types',
    'hourly_rate_2_children', 'hourly_rate_3plus_children',
    'ideal_family', 'prefer_not_to_take_on',
] as const;
