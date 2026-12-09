// Caregiver specialties (2026-12-08): the ONE canonical list of
// specific experience a caregiver can state on her profile —
// "here is the specific experience I bring" (sleep shaping,
// multiples, preemies, NICU time). Stored on
// caregiver_profiles.specialties as text[]: canonical picks are
// stored as the snake_case keys below; a free-text "Other" entry
// is stored exactly as she typed it.
//
// The taxonomy is Breada's approved draft of 2026-12-07 (5
// groups / 36 specialties, modeled on the Bornbir label
// universe). It deliberately EXCLUDES:
//   * languages — already a first-class profile field
//     (caregiver_profiles.languages), already displayed and
//     already a concierge matching signal; one fact, one control.
//   * a special-needs category — Breada's 2026-12-05 call: it
//     would imply vetted expertise Opeari cannot verify. (A
//     proof-gated "Special Needs Training" CERTIFICATION exists
//     in src/lib/certifications.ts — the right home for it.)
//   * clinical / therapy topics from the Bornbir list (mood
//     disorders, trauma recovery, menopause…) — Opeari's line
//     is care, never clinical status.
//   * the service kinds themselves — modeled one level up in
//     src/lib/serviceKinds.ts.
//
// Display rule (Breada, 2026-12-08): specialties are experience
// claims, not credentials. They display AS THE CAREGIVER STATES
// THEM (Bornbir-style) — no proof gate, no endorsement gate. The
// trust gates stay where they belong: kinds display via
// endorsements, certifications via proof on file.

import type { ServiceKind } from './serviceKinds';

export interface SpecialtyDef {
    key: string;
    label: string;
}

export interface SpecialtyGroup {
    key: string;
    label: string;
    // Which caregiver kinds see this group in their editor.
    // 'all' = every kind (Around the home). When a caregiver has
    // no kinds on file at all, the editor shows every group —
    // she has not told us anything yet, so nothing is hidden.
    appliesTo: ServiceKind[] | 'all';
    specialties: SpecialtyDef[];
}

export const SPECIALTY_GROUPS: SpecialtyGroup[] = [
    {
        key: 'newborn_care',
        label: 'Newborn care',
        appliesTo: ['postpartum_doula', 'night_nurse', 'nanny', 'babysitting', 'live_in_nanny'],
        specialties: [
            { key: 'overnight_newborn_care', label: 'Overnight newborn care' },
            // The draft's fuller label is "Sleep shaping (gentle
            // newborn sleep routines)"; the parenthetical is
            // dropped so the chip stays a chip.
            { key: 'sleep_shaping', label: 'Sleep shaping' },
            { key: 'sleep_coaching', label: 'Sleep coaching for babies and toddlers' },
            // Draft: "Feeding support — breast, bottle, or both";
            // shortened for the chip, same meaning.
            { key: 'feeding_support', label: 'Feeding support' },
            { key: 'pumping_and_bottle_feeding', label: 'Pumping and bottle-feeding support' },
            { key: 'twins_and_multiples', label: 'Twins and multiples' },
            { key: 'premature_babies', label: 'Premature babies' },
            { key: 'nicu_experience', label: 'NICU experience' },
            { key: 'babywearing', label: 'Babywearing' },
        ],
    },
    {
        key: 'birth_postpartum',
        label: 'Birth and postpartum support',
        appliesTo: ['birth_doula', 'postpartum_doula'],
        specialties: [
            { key: 'hospital_birth_support', label: 'Hospital birth support' },
            { key: 'home_birth_support', label: 'Home birth support' },
            { key: 'water_birth_support', label: 'Water birth support' },
            { key: 'vbac_support', label: 'VBAC support' },
            { key: 'high_risk_pregnancy_support', label: 'High-risk pregnancy support' },
            { key: 'c_section_recovery_support', label: 'C-section recovery support' },
            { key: 'childbirth_education', label: 'Childbirth education' },
            { key: 'belly_binding', label: 'Belly binding' },
            { key: 'placenta_encapsulation', label: 'Placenta encapsulation' },
            { key: 'pregnancy_infant_loss_support', label: 'Pregnancy and infant loss support' },
        ],
    },
    {
        key: 'childcare_experience',
        label: 'Childcare experience',
        appliesTo: ['babysitting', 'nanny', 'live_in_nanny'],
        specialties: [
            { key: 'infant_care', label: 'Infant care' },
            { key: 'potty_training_help', label: 'Potty training help' },
            { key: 'behavior_therapy_background', label: 'Behavior therapy background' },
            { key: 'homework_reading_practice', label: 'Homework and reading practice' },
            { key: 'driving_school_pickups', label: 'Driving and school pickups' },
            { key: 'sibling_care', label: 'Sibling care' },
            { key: 'welcoming_a_new_baby', label: 'Welcoming a new baby' },
            { key: 'overnight_care_for_children', label: 'Overnight care for children' },
        ],
    },
    {
        key: 'around_the_home',
        label: 'Around the home',
        appliesTo: 'all',
        specialties: [
            { key: 'meal_prep', label: 'Meal prep' },
            { key: 'kids_laundry', label: "Kids' laundry" },
            { key: 'tidying_play_areas', label: 'Tidying play areas' },
            { key: 'dishes_kitchen_reset', label: 'Dishes and kitchen reset' },
            { key: 'errands_grocery_runs', label: 'Errands and grocery runs' },
        ],
    },
    {
        key: 'pet_care',
        label: 'Pet care',
        appliesTo: ['pet_care'],
        specialties: [
            { key: 'dog_walking', label: 'Dog walking' },
            { key: 'cat_care', label: 'Cat care' },
            { key: 'overnight_pet_sitting', label: 'Overnight pet sitting' },
            { key: 'senior_pets_medication', label: 'Senior pets and medication' },
        ],
    },
];

export const SPECIALTIES: (SpecialtyDef & { group: string })[] = SPECIALTY_GROUPS.flatMap(g =>
    g.specialties.map(s => ({ ...s, group: g.key })),
);

export const SPECIALTY_LABELS: Record<string, string> = Object.fromEntries(
    SPECIALTIES.map(s => [s.key, s.label]),
);

const CANONICAL_KEYS = new Set(SPECIALTIES.map(s => s.key));

/** Is this stored value one of the canonical keys? */
export function isCanonicalSpecialty(value: string | null | undefined): boolean {
    return !!value && CANONICAL_KEYS.has(value);
}

/** The canonical label for a stored key, or null when the value
 *  is a free-text "Other" entry (or unknown). */
export function specialtyLabel(value: string | null | undefined): string | null {
    if (!value) return null;
    return SPECIALTY_LABELS[value] ?? null;
}

/** What a profile chip says for one stored value: the canonical
 *  label for a canonical pick, the caregiver's own words for an
 *  "Other" entry — displayed as stated, per the display rule. */
export function specialtyDisplayLabel(value: string): string {
    return SPECIALTY_LABELS[value] ?? value;
}

/** The stored values that are NOT canonical keys — the free-text
 *  "Other" entries. These are the long tail the operator reviews
 *  (a genuinely new entry today is a candidate canonical label
 *  tomorrow). */
export function nonCanonicalSpecialties(values: string[] | null | undefined): string[] {
    if (!values) return [];
    return values.filter(v => !CANONICAL_KEYS.has(v));
}

/** The groups a caregiver's editor shows, given the kinds she
 *  has on file (primary service type + stated interests). No
 *  kinds on file → every group. */
export function specialtyGroupsForKinds(kinds: string[]): SpecialtyGroup[] {
    if (kinds.length === 0) return SPECIALTY_GROUPS;
    return SPECIALTY_GROUPS.filter(g =>
        g.appliesTo === 'all' || g.appliesTo.some(k => kinds.includes(k)),
    );
}

// --- "Did you mean …?" -------------------------------------------------
// A lightweight fuzzy match for the free-text "Other" field: no
// spell-check dependency, just normalization + token/bigram
// similarity against the canonical labels (and keys). It only
// ever SUGGESTS — the caregiver can always keep her own words,
// which are then stored as-is.

function normalizeForMatch(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function bigrams(text: string): Set<string> {
    const out = new Set<string>();
    const padded = ` ${text} `;
    for (let i = 0; i < padded.length - 1; i++) out.add(padded.slice(i, i + 2));
    return out;
}

function diceCoefficient(a: string, b: string): number {
    const ba = bigrams(a);
    const bb = bigrams(b);
    if (ba.size === 0 || bb.size === 0) return 0;
    let shared = 0;
    for (const g of ba) if (bb.has(g)) shared++;
    return (2 * shared) / (ba.size + bb.size);
}

function tokenJaccard(a: string, b: string): number {
    const ta = new Set(a.split(' ').filter(Boolean));
    const tb = new Set(b.split(' ').filter(Boolean));
    if (ta.size === 0 || tb.size === 0) return 0;
    let shared = 0;
    for (const t of ta) if (tb.has(t)) shared++;
    return shared / (ta.size + tb.size - shared);
}

/** If the caregiver typed a canonical label (any casing /
 *  punctuation), return its key — an exact match is never an
 *  "Other" entry. */
export function canonicalKeyForText(text: string): string | null {
    const norm = normalizeForMatch(text);
    if (!norm) return null;
    for (const s of SPECIALTIES) {
        if (normalizeForMatch(s.label) === norm || normalizeForMatch(s.key) === norm) return s.key;
    }
    return null;
}

const MATCH_STOPWORDS = new Set(['and', 'or', 'for', 'with', 'the', 'a', 'an', 'of', 'to', 'help']);

function distinctiveTokens(normalized: string): Set<string> {
    return new Set(normalized.split(' ').filter(t => t && !MATCH_STOPWORDS.has(t)));
}

// How many canonical labels each word appears in. A word in
// many labels ("care", "support") discriminates nothing on its
// own; the subset rule below only fires on a word that appears
// in at most 3 labels ("homework", "twins", "babies").
const LABEL_TOKEN_FREQUENCY: Record<string, number> = (() => {
    const freq: Record<string, number> = {};
    for (const s of SPECIALTIES) {
        for (const t of distinctiveTokens(normalizeForMatch(s.label))) {
            freq[t] = (freq[t] || 0) + 1;
        }
    }
    return freq;
})();

/** The closest canonical specialty to a free-text entry, when
 *  one is plausibly what she meant (a typo'd or reworded label).
 *  Null when nothing is close — the entry is genuinely new. */
export function suggestSpecialty(text: string): SpecialtyDef | null {
    const norm = normalizeForMatch(text);
    if (!norm) return null;
    const inputTokens = distinctiveTokens(norm);
    // A single word that appears in many labels ("care",
    // "support") is too vague to mean any one of them — her
    // word stands as a genuinely new entry instead.
    if (inputTokens.size === 1) {
        const [only] = [...inputTokens];
        if ((LABEL_TOKEN_FREQUENCY[only] || 0) > 3) return null;
    }
    let best: SpecialtyDef | null = null;
    let bestScore = 0;
    for (const s of SPECIALTIES) {
        const labelNorm = normalizeForMatch(s.label);
        let score = Math.max(diceCoefficient(norm, labelNorm), tokenJaccard(norm, labelNorm));
        // Subset rule: every distinctive word she typed appears
        // in the label (or the label's words all appear in
        // hers) — "help with homework" for "Homework and
        // reading practice". Suggestion-grade, never automatic.
        if (inputTokens.size > 0) {
            const labelTokens = distinctiveTokens(labelNorm);
            const inputInLabel = [...inputTokens].every(t => labelTokens.has(t));
            const labelInInput = labelTokens.size > 0 && [...labelTokens].every(t => inputTokens.has(t));
            const sharesDistinctiveWord = [...inputTokens].some(
                t => labelTokens.has(t) && (LABEL_TOKEN_FREQUENCY[t] || 0) <= 3,
            );
            if ((inputInLabel || labelInInput) && sharesDistinctiveWord) score = Math.max(score, 0.6);
        }
        if (score > bestScore) {
            bestScore = score;
            best = s;
        }
    }
    // 0.5 on any measure is a strong family resemblance for
    // short phrases (a shared distinctive word, or most of the
    // characters in common). Below that, her words stand.
    return bestScore >= 0.5 ? best : null;
}
