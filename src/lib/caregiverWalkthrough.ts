import { supabase } from './supabase';

// ── "Complete your caregiver profile" (preference intake,
// 2026-12-08) ─────────────────────────────────────────────────
// The caregiver mirror of the family walkthrough (Dec 1): after
// approval she lands on her home, and this card walks her
// through the preference record section by section — add it or
// skip it, at her pace, resumable. Each row opens the EXISTING
// editor for that data (Settings → Profile for the preferences,
// Settings → Availability for her schedule); the card is the
// guide and the completion detection only.
//
// Completion is ALWAYS derived from the real records
// (caregiver_profiles, members.schedule) — never stored. The
// only thing stored is the skip record, in the same
// members.walkthrough_state JSONB the family walkthrough uses,
// under its own namespace (caregiver_skipped) so the two walks
// never read each other's skips. Skipping is a state, not a
// failure; finishing a section (the data appearing) outranks
// the skip everywhere.

export type CaregiverWalkthroughSectionKey =
    | 'availability'
    | 'where'
    | 'arrangements'
    | 'ages'
    | 'rates'
    | 'fit';

export type CaregiverSectionStatus = 'done' | 'skipped' | 'todo';

export interface CaregiverWalkthroughSection {
    key: CaregiverWalkthroughSectionKey;
    title: string;
    hint: string;
    /** The EXISTING editor for this data — the walkthrough is a
     *  guide, never a second set of forms. */
    settingsTab: string;
    status: CaregiverSectionStatus;
}

const SECTION_DEFS: { key: CaregiverWalkthroughSectionKey; title: string; hint: string; settingsTab: string }[] = [
    { key: 'availability', title: 'Your availability', hint: 'The days and hours you usually work.', settingsTab: 'schedule' },
    { key: 'where', title: 'Where you\'ll work', hint: 'The cities you cover, and how far you\'ll travel from home.', settingsTab: 'profile' },
    { key: 'arrangements', title: 'Kinds of care you want', hint: 'Full-time, part-time, occasional — or a mix.', settingsTab: 'profile' },
    { key: 'ages', title: 'Ages you love', hint: 'The ages you most enjoy caring for.', settingsTab: 'profile' },
    { key: 'rates', title: 'Your rates', hint: 'Your hourly rate for one child, two, and three or more.', settingsTab: 'profile' },
    { key: 'fit', title: 'Your ideal family', hint: 'What a great fit looks like for you, in your words.', settingsTab: 'profile' },
];

const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;
const hasAny = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

export interface CaregiverWalkthroughResult {
    sections: CaregiverWalkthroughSection[];
    doneCount: number;
    skippedCount: number;
    /** False when the underlying reads failed — the card hides
     *  rather than showing an invented 0 of 6. */
    ok: boolean;
}

export async function loadCaregiverWalkthrough(memberId: string): Promise<CaregiverWalkthroughResult> {
    const fail: CaregiverWalkthroughResult = { sections: [], doneCount: 0, skippedCount: 0, ok: false };
    try {
        // Her caregiver record: the preference columns ride their
        // own guarded read, so an un-migrated database reads as
        // "not answered yet" rather than failing the whole card.
        const { data: prof, error: profError } = await supabase
            .from('caregiver_profiles')
            .select('age_groups, hourly_rate')
            .eq('user_id', memberId)
            .maybeSingle();
        if (profError) return fail;

        let prefs: Record<string, any> = {};
        try {
            const { data: extra, error: extraError } = await supabase
                .from('caregiver_profiles')
                .select('preferred_cities, preferred_cities_custom, max_travel_miles, arrangement_types, ideal_family')
                .eq('user_id', memberId)
                .maybeSingle();
            if (!extraError && extra) prefs = extra as Record<string, any>;
        } catch { /* un-migrated: preferences read as unset */ }

        // Availability lives on the member row — the same store
        // the Settings Availability tab edits (members.schedule,
        // with availability_days as the older fallback).
        const { data: member } = await supabase
            .from('members')
            .select('schedule, availability_days')
            .eq('id', memberId)
            .maybeSingle();
        const scheduleDays = (member as any)?.schedule?.days;
        const availabilityDone = hasAny(scheduleDays) || hasAny((member as any)?.availability_days);

        // The skip record (best-effort read, same posture as the
        // family walkthrough's).
        let skipped: Record<string, string> = {};
        try {
            const { data: extra } = await supabase
                .from('members')
                .select('walkthrough_state')
                .eq('id', memberId)
                .maybeSingle();
            const state = (extra as any)?.walkthrough_state;
            const sk = state && typeof state === 'object' ? state.caregiver_skipped : null;
            if (sk && typeof sk === 'object') skipped = sk;
        } catch { /* no skip record yet */ }

        const done: Record<CaregiverWalkthroughSectionKey, boolean> = {
            availability: availabilityDone,
            where: hasAny(prefs.preferred_cities) || hasAny(prefs.preferred_cities_custom) || prefs.max_travel_miles != null,
            arrangements: hasAny(prefs.arrangement_types),
            ages: hasAny((prof as any)?.age_groups),
            rates: (prof as any)?.hourly_rate != null && (prof as any)?.hourly_rate !== '',
            fit: nonEmpty(prefs.ideal_family),
        };

        const sections = SECTION_DEFS.map(def => ({
            ...def,
            status: (done[def.key] ? 'done' : skipped[def.key] ? 'skipped' : 'todo') as CaregiverSectionStatus,
        }));
        return {
            sections,
            doneCount: sections.filter(s => s.status === 'done').length,
            skippedCount: sections.filter(s => s.status === 'skipped').length,
            ok: true,
        };
    } catch {
        return fail;
    }
}

/** Record a section as skipped, in the caregiver namespace of
 *  the shared walkthrough_state. Best-effort, exactly like the
 *  family walkthrough's skip: a failed write simply means the
 *  skip is re-offered next visit — it never blocks her flow. */
export async function skipCaregiverWalkthroughSection(
    memberId: string,
    key: CaregiverWalkthroughSectionKey,
): Promise<void> {
    try {
        const { data: extra } = await supabase
            .from('members')
            .select('walkthrough_state')
            .eq('id', memberId)
            .maybeSingle();
        const current = (extra as any)?.walkthrough_state;
        const state = (current && typeof current === 'object') ? { ...current } : {};
        const skipped = (state.caregiver_skipped && typeof state.caregiver_skipped === 'object')
            ? { ...state.caregiver_skipped } : {};
        skipped[key] = new Date().toISOString();
        state.caregiver_skipped = skipped;
        await supabase.from('members').update({ walkthrough_state: state }).eq('id', memberId);
    } catch { /* best-effort — see above */ }
}
