import { supabase } from './supabase';
import { fetchMyHouseholds } from './household';

// ── "Complete your children & home info" (walkthrough build) ────────
// Breada's direction (Dec 1): after approval a parent lands on their
// home and completes the family record as a guided walk — section by
// section, add-or-skip, resumable — because the standing details
// (naps, diapers, feeding) change fast in the first two years and
// daycares re-confirm them constantly.
//
// Completion is ALWAYS derived from the real records (kids, the
// member's home/contact fields, the household row) — never stored.
// The only thing stored is the skip record (members.walkthrough_state,
// migration 20261201001600): { skipped: { <section>: <iso> } }.
// Skipping is a state, not a failure; a skipped section can be
// finished anytime, and finishing it (the data appearing) outranks
// the skip everywhere.

export type WalkthroughSectionKey =
    | 'children'
    | 'plans'
    | 'home'
    | 'contacts'
    | 'pediatrician'
    | 'preferences';

export type SectionStatus = 'done' | 'skipped' | 'todo';

export interface WalkthroughSection {
    key: WalkthroughSectionKey;
    title: string;
    hint: string;
    /** The EXISTING editor for this data — the walkthrough is a
     *  guide, never a second set of forms. */
    settingsTab: string;
    status: SectionStatus;
}

interface KidFacts {
    allergies?: string[] | null;
    allergy_notes?: string | null;
    allergy_details?: unknown;
    pediatrician_name?: string | null;
    nap_schedule?: string | null;
    bedtime?: string | null;
    daily_routines?: string | null;
    favorite_foods?: string | null;
    feeding_type?: string | null;
    feeding_notes?: string | null;
    notes?: string | null;
    special_needs?: string | null;
    personality_notes?: string | null;
    leaving_house?: string | null;
}

const SECTION_DEFS: { key: WalkthroughSectionKey; title: string; hint: string; settingsTab: string }[] = [
    { key: 'children', title: 'Your children', hint: "Each child's name and age.", settingsTab: 'children' },
    { key: 'plans', title: 'Allergies & care plans', hint: 'Allergies, and your own plan for each one — in your words.', settingsTab: 'children' },
    { key: 'home', title: 'Home details', hint: 'Your address, getting in, and what a sitter should know about the house.', settingsTab: 'home' },
    { key: 'contacts', title: 'Emergency contacts', hint: "Who we call if we can't reach you — plus one more reachable adult.", settingsTab: 'profile' },
    { key: 'pediatrician', title: 'Pediatrician & medications', hint: "Your pediatrician, and any medications and where they're kept.", settingsTab: 'children' },
    { key: 'preferences', title: 'Care preferences', hint: 'Naps, feeding, routines — the standing details for every session.', settingsTab: 'children' },
];

const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;

interface AllergyEntry {
    severity?: string | null;
    watch_for?: string | null;
    action_steps?: string | null;
}

function allergyEntries(kid: KidFacts): AllergyEntry[] {
    let raw: unknown = kid.allergy_details;
    if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(raw)) return [];
    return raw.filter((d): d is AllergyEntry => !!d && typeof d === 'object');
}

/** (b) Allergies & care plans — done when nothing a sitter would
 *  meet is unplanned: every structured moderate/severe allergy has
 *  the family's plan (watch-for or do-this, their words), and a
 *  child whose allergies are still free-text only carries the
 *  family's note (the prose plan of the pre-structure record — the
 *  care page's severe-no-plan prompt still guards the sharp edge
 *  at booking time). */
function plansDone(kids: KidFacts[]): boolean {
    if (kids.length === 0) return false;
    for (const kid of kids) {
        const entries = allergyEntries(kid);
        for (const e of entries) {
            if ((e.severity === 'moderate' || e.severity === 'severe')
                && !nonEmpty(e.watch_for) && !nonEmpty(e.action_steps)) {
                return false;
            }
        }
        const listed = (kid.allergies || []).filter(Boolean);
        if (listed.length > 0 && entries.length === 0 && !nonEmpty(kid.allergy_notes)) {
            return false;
        }
    }
    return true;
}

/** (f) Care preferences — the standing-details check reads a FIELD
 *  LIST, so future preference fields (the ones Breada is still
 *  weighing) slot in by appending a key here, nothing else. */
const PREFERENCE_FIELDS: (keyof KidFacts)[] = [
    'nap_schedule', 'bedtime', 'daily_routines', 'favorite_foods',
    'feeding_type', 'feeding_notes', 'notes', 'special_needs',
    'personality_notes', 'leaving_house',
];

function preferencesDone(kids: KidFacts[]): boolean {
    return kids.some(kid => PREFERENCE_FIELDS.some(f => nonEmpty(kid[f])));
}

export interface WalkthroughResult {
    sections: WalkthroughSection[];
    doneCount: number;
    skippedCount: number;
    /** False when the underlying reads failed — the card hides
     *  rather than showing an invented 0 of 6. */
    ok: boolean;
}

export async function loadWalkthrough(memberId: string): Promise<WalkthroughResult> {
    const fail: WalkthroughResult = { sections: [], doneCount: 0, skippedCount: 0, ok: false };
    try {
        // The family's children: the household's rows when a
        // household links them (both parents then see the same
        // truth), merged with the viewer's own rows by id.
        const kidById = new Map<string, KidFacts & { id: string }>();
        const { households } = await fetchMyHouseholds(memberId).catch(() => ({ households: [] as any[] }));
        const household = (households as any[])[0] ?? null;
        if (household) {
            const { data: hKids } = await supabase
                .from('kids')
                .select('*')
                .eq('household_id', household.id);
            for (const k of (hKids as any[]) || []) kidById.set(k.id, k);
        }
        const { data: ownKids, error: kidsError } = await supabase
            .from('kids')
            .select('*')
            .eq('user_id', memberId)
            .order('created_at', { ascending: true });
        if (kidsError) return fail;
        for (const k of (ownKids as any[]) || []) kidById.set(k.id, k);
        const kids = [...kidById.values()];

        // The member's own home/contact facts (baseline columns).
        const { data: member } = await supabase
            .from('members')
            .select('address, emergency_contact_name, emergency_contact_phone')
            .eq('id', memberId)
            .maybeSingle();

        // Guarded extras: the second contact (wave 2) and the skip
        // record (this build's migration) ride their own reads, so
        // an un-migrated database simply reads as "not skipped yet"
        // and one contact deep — exactly as before.
        let skipped: Record<string, string> = {};
        try {
            const { data: extra, error: extraError } = await supabase
                .from('members')
                .select('walkthrough_state')
                .eq('id', memberId)
                .maybeSingle();
            if (!extraError && extra && typeof (extra as any).walkthrough_state === 'object') {
                const sk = (extra as any).walkthrough_state?.skipped;
                if (sk && typeof sk === 'object') skipped = sk;
            }
        } catch { /* un-migrated: no skip record yet */ }

        const address = (member as any)?.address || household?.address || null;
        const contactName = (member as any)?.emergency_contact_name || household?.emergency_contact_name || null;
        const contactPhone = (member as any)?.emergency_contact_phone || household?.emergency_contact_phone || null;

        const done: Record<WalkthroughSectionKey, boolean> = {
            children: kids.length > 0,
            plans: plansDone(kids),
            home: nonEmpty(address),
            contacts: nonEmpty(contactName) && nonEmpty(contactPhone),
            pediatrician: kids.length > 0 && kids.every(k => nonEmpty(k.pediatrician_name)),
            preferences: preferencesDone(kids),
        };

        const sections = SECTION_DEFS.map(def => ({
            ...def,
            status: (done[def.key] ? 'done' : skipped[def.key] ? 'skipped' : 'todo') as SectionStatus,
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

/** Record a section as skipped. Best-effort until the migration
 *  lands: the caller keeps the local state either way, and a failed
 *  write simply means the skip is re-offered next visit — it never
 *  blocks or errors the parent's flow. */
export async function skipWalkthroughSection(
    memberId: string,
    key: WalkthroughSectionKey,
): Promise<void> {
    try {
        const { data: extra } = await supabase
            .from('members')
            .select('walkthrough_state')
            .eq('id', memberId)
            .maybeSingle();
        const current = (extra as any)?.walkthrough_state;
        const state = (current && typeof current === 'object') ? { ...current } : {};
        const skipped = (state.skipped && typeof state.skipped === 'object') ? { ...state.skipped } : {};
        skipped[key] = new Date().toISOString();
        state.skipped = skipped;
        await supabase.from('members').update({ walkthrough_state: state }).eq('id', memberId);
    } catch { /* best-effort — see above */ }
}
