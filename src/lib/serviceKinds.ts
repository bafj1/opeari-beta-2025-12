// Caretaker-services taxonomy (2026-12-05): the ONE list of kinds
// of care a family can ask for or a caretaker can be referred for.
// The same values live in pending_referrals.caretaker_services
// (refer-a-caretaker), caregiver_profiles.service_type /
// service_interests, and care_needs.service_type, so reporting
// lines up across the funnel later.
//
// Babysitting, nannying, and live-in nannying are the childcare
// family: needs of those kinds flow through the usual posting paths
// (village, community). A live-in nanny is a regular household
// employment arrangement — NOT the J-1 au pair program, which stays
// excluded from the taxonomy (a former au pair is referred as a
// nanny).
// Every other kind is CONCIERGE-ONLY for now: the need is saved,
// the Opeari team matches by hand, and the need never posts to the
// open caregiver board (enforced in the form, the card, the
// connections feed, and — as a backstop — the board RPCs and the
// connections RLS policy; see migration 20261205040000).

export type ServiceKind =
    | 'babysitting'
    | 'nanny'
    | 'live_in_nanny'
    | 'birth_doula'
    | 'postpartum_doula'
    | 'night_nurse'
    | 'pet_care';

export const SERVICE_KINDS: ServiceKind[] = [
    'babysitting',
    'nanny',
    'live_in_nanny',
    'birth_doula',
    'postpartum_doula',
    'night_nurse',
    'pet_care',
];

export const CONCIERGE_SERVICE_KINDS: ServiceKind[] = [
    'birth_doula',
    'postpartum_doula',
    'night_nurse',
    'pet_care',
];

/**
 * Is a stored care_needs.service_type in the childcare family?
 * 'childcare' is the historical default (every pre-2026-12-05 row,
 * plus au-pair-shaped needs, whose granularity lives in `kind`), so
 * it — and a missing value — read as childcare.
 */
export function isChildcareServiceType(value: string | null | undefined): boolean {
    if (!value) return true;
    return value === 'childcare' || value === 'babysitting' || value === 'nanny' || value === 'live_in_nanny';
}

/** The EN display label for a kind (operator + card surfaces). */
export const SERVICE_KIND_LABELS: Record<ServiceKind, string> = {
    babysitting: 'Babysitting',
    nanny: 'Nanny',
    live_in_nanny: 'Live-in nanny',
    birth_doula: 'Birth doula',
    postpartum_doula: 'Postpartum doula',
    // On parent- and member-facing surfaces the overnight kind is
    // always "Overnight newborn care" — never "night nurse" alone
    // (most overnight newborn specialists are not licensed nurses;
    // the paired label lives only on interest/referral chips).
    night_nurse: 'Overnight newborn care',
    pet_care: 'Pet care',
};

export function serviceKindLabel(value: string | null | undefined): string | null {
    if (!value) return null;
    return (SERVICE_KIND_LABELS as Record<string, string>)[value] ?? null;
}
