// Minimal onboarding + session safety minimum (2026-12-10 rebuild).
// One pure model shared by the wizard, the send-time safety prompt,
// the care brief and the harness, so the taxonomy, the allergy truth
// and the words cannot drift between surfaces.
//
// Spanish here is in-house, neutral Latin American Spanish, tú form.
// SAFETY strings (allergy answers, unanswered state, phone/child
// minimum) are PENDING HUMAN / NATIVE-SPEAKER REVIEW before a
// Spanish-first member relies on them — flagged in the PR body.
import { SERVICE_KINDS, type ServiceKind } from './serviceKinds';
import { usPhoneDigits } from './waitlistInput';

export type OnbLang = 'en' | 'es';
export { SERVICE_KINDS };
export type { ServiceKind };

/** Dec-5 taxonomy labels. Night nurse keeps the paired label on
 *  interest chips only (see serviceKinds). */
export const SERVICE_LABELS: Record<OnbLang, Record<ServiceKind, string>> = {
    en: {
        babysitting: 'Babysitting', nanny: 'Nanny', live_in_nanny: 'Live-in nanny',
        birth_doula: 'Birth doula', postpartum_doula: 'Postpartum doula',
        night_nurse: 'Night nurse / overnight newborn care', pet_care: 'Pet care',
    },
    es: {
        babysitting: 'Cuidado de niños por horas', nanny: 'Niñera o niñero',
        live_in_nanny: 'Cuidado de niños viviendo en casa', birth_doula: 'Doula de parto',
        postpartum_doula: 'Doula posparto',
        night_nurse: 'Cuidado nocturno del recién nacido', pet_care: 'Cuidado de mascotas',
    },
};

export function canonicalServices(values: unknown): ServiceKind[] {
    const arr = Array.isArray(values) ? values : [];
    return SERVICE_KINDS.filter(k => arr.includes(k));
}

// Location (2026-12-11, Breada): ZIP is the matching truth, city is
// derived where the existing lookup knows it and correctable where
// it does not, neighborhood is OPTIONAL free text, display-only and
// never a matching input. No curated neighborhood/city taxonomy:
// that does not scale past one town. Caregivers set one max travel
// distance (caregiver_profiles.max_travel_miles, the existing hard
// filter in the match console); the community board's own fixed
// 10mi/20mi-nanny RPC radius is unchanged in this PR and flagged.
export const CARE_DETAILS = ['occasional_babysitting','backup_childcare','part_time_nanny','full_time_nanny','live_in_nanny','birth_doula','postpartum_doula','overnight_newborn'] as const;
export type CareDetail = typeof CARE_DETAILS[number];
export const EXPLORE_INTERESTS = ['nanny_share','travel_vacation','pet_care'] as const;
/** Detail -> Dec-5 legacy slug, so every existing care_types /
 *  service_interests reader keeps working. Backup maps to
 *  babysitting (occasional cover); the detail column keeps the
 *  exact answer and the console reasons from it. */
export const DETAIL_LEGACY: Record<CareDetail, ServiceKind> = {
    occasional_babysitting:'babysitting', backup_childcare:'babysitting',
    part_time_nanny:'nanny', full_time_nanny:'nanny', live_in_nanny:'live_in_nanny',
    birth_doula:'birth_doula', postpartum_doula:'postpartum_doula', overnight_newborn:'night_nurse' };
export const legacyFromDetails = (d: string[]): ServiceKind[] =>
    [...new Set(CARE_DETAILS.filter(k=>d.includes(k)).map(k=>DETAIL_LEGACY[k]))];
/** Unambiguous legacy -> detail for prefill. 'nanny' (part or full?)
 *  and 'babysitting' (occasional or backup?) are NOT guessed: they
 *  ride along as visible, removable "already on file" values
 *  (ambiguousLegacy) and mergeLegacy keeps any the member did not
 *  remove, so mixed legacy can never lose a service silently.
 *  'pet_care' becomes an Explore interest here; a family pet-care
 *  NEED still exists as a personal concierge request elsewhere. */
export const ambiguousLegacy = (v: unknown): ServiceKind[] =>
    canonicalServices(v).filter(k => k === 'nanny' || k === 'babysitting');
export const mergeLegacy = (details: string[], preserved: string[]): ServiceKind[] =>
    SERVICE_KINDS.filter(k => legacyFromDetails(details).includes(k)
        || ((k === 'nanny' || k === 'babysitting') && preserved.includes(k)));
export function detailsFromLegacy(v: unknown): CareDetail[] {
    const l = canonicalServices(v); const out: CareDetail[] = [];
    if (l.includes('live_in_nanny')) out.push('live_in_nanny');
    if (l.includes('birth_doula')) out.push('birth_doula');
    if (l.includes('postpartum_doula')) out.push('postpartum_doula');
    if (l.includes('night_nurse')) out.push('overnight_newborn');
    return out;
}
/** The one care state every editor loads (verifier 2026-12-11).
 *  Stored details UNION unambiguous legacy, plus any arrangement
 *  details passed in — so a value another surface wrote is shown
 *  selected, never silently dropped by the next save. Ambiguous
 *  legacy (nanny/babysitting) rides along visible + removable
 *  whenever the selected details do not already explain it: a
 *  member who kept "nanny" and also picked birth doula keeps
 *  both, in onboarding and in Settings. */
export function careStateFrom(stored: unknown, legacy: unknown, extraDetails: string[] = []):
        { details: CareDetail[]; preserved: ServiceKind[] } {
    const kept = new Set<string>([...(Array.isArray(stored) ? stored : []),
        ...detailsFromLegacy(legacy), ...extraDetails]);
    const details = CARE_DETAILS.filter(k => kept.has(k));
    const explained = legacyFromDetails(details);
    return { details, preserved: ambiguousLegacy(legacy).filter(k => !explained.includes(k)) };
}
/** Sides from the role column UNION the roles array (both are in
 *  the wild and can disagree — Settings has judged by the union
 *  since 2026-12-02; verifier 2026-12-11: the dual guards must
 *  too). 'both' in either is both sides. */
export function memberSides(member?: { role?: string | null; roles?: string[] | null } | null):
        { family: boolean; caregiver: boolean } {
    const r = new Set<string>([...(Array.isArray(member?.roles) ? member.roles : []),
        ...(member?.role ? [member.role] : [])]);
    return { family: r.has('family') || r.has('parent') || r.has('both'),
             caregiver: r.has('caregiver') || r.has('nanny') || r.has('both') };
}
/** Dual-role guard (2026-12-11, verifier holes closed). A member
 *  is dual when the member role/roles union has both sides, the
 *  waitlist role is 'both', or a family journey finds an existing
 *  caregiver profile. Member 'both' maps to the family journey in
 *  useOnboarding (there is no role-split journey yet), and that
 *  journey must never be seeded from data whose side is ambiguous:
 *  the shared onboarding_care_interests column, members.care_types
 *  (which a past both-sides save may have unioned), or waitlist
 *  service_interests (caregiver hand-raises) — including the
 *  pet-care Explore hint those fed. A caregiver journey may still
 *  seed from the caregiver profile itself (service_interests /
 *  arrangement_types are side-specific), but never from the shared
 *  column. Single-role seeding is the pre-guard behavior.
 *  FAIL CLOSED: a failed caregiver-profile existence read on a
 *  non-caregiver journey is dual (unknown is not "no profile" —
 *  seeding/overwriting on that guess was the verifier hole), and
 *  a failed member read is dual + careUnknown (the stored members
 *  care/explore values are unknown, so no save may write them). */
export function onboardingCareSeed(args: {
        role: 'family' | 'caregiver' | null;
        member?: { role?: string | null; roles?: string[] | null; onboarding_care_interests?: unknown; care_types?: string[] | null } | null;
        waitlist?: { role?: string | null; service_interests?: string[] | null } | null;
        profile?: { service_interests?: string[] | null; service_type?: string | null; arrangement_types?: string[] | null } | null;
        profileReadFailed?: boolean; memberReadFailed?: boolean;
    }): { dual: boolean; careUnknown: boolean; details: CareDetail[]; preserved: ServiceKind[]; petExplore: boolean } {
    const { role, member, waitlist: wl, profile: prof } = args;
    const sides = memberSides(member);
    const careUnknown = !!args.memberReadFailed;
    const dual = careUnknown || (sides.family && sides.caregiver) || wl?.role === 'both'
        || (role !== 'caregiver' && (!!prof || !!args.profileReadFailed));
    if (dual && role !== 'caregiver') return { dual, careUnknown, details: [], preserved: [], petExplore: false };
    const legacy = role === 'caregiver'
        ? [...(prof?.service_interests || []), prof?.service_type].filter(Boolean)
        : (member?.care_types?.length ? member.care_types : wl?.service_interests);
    const care = careStateFrom(dual ? [] : member?.onboarding_care_interests, legacy,
        role === 'caregiver' ? prof?.arrangement_types || [] : []);
    const petSource = role === 'caregiver' ? prof?.service_interests
        : (member?.care_types?.length ? member.care_types : wl?.service_interests);
    return { dual, careUnknown, ...care, petExplore: canonicalServices(petSource).includes('pet_care') };
}
const unionStrings = (stored: unknown, added: string[]): string[] =>
    [...new Set([...(Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []), ...added])];
/** The members care columns an onboarding save may write. Dual
 *  never writes the shared detail column (its side is ambiguous,
 *  and a blank family journey must not erase stored data). A dual
 *  family pick is NON-DESTRUCTIVE (verifier 2026-12-11): the
 *  journey seeded blank, so the member never saw the stored
 *  care_types and one pick must not replace them — explicit picks
 *  UNION onto the stored values verbatim (older slugs included);
 *  removing a stored type is not possible here, by design, until
 *  a role-split editor shows both sides. A dual caregiver journey
 *  writes its caregiver profile elsewhere and no members care
 *  column here. careUnknown (member read failed) writes nothing.
 *  Single-role is unchanged (seeded visible, deselect drops). */
export function onboardingCareColumns(args: { dual: boolean; caregiver: boolean;
        details: string[]; preserved: string[]; storedCareTypes?: string[] | null;
        careUnknown?: boolean }): Record<string, unknown> {
    const { dual, caregiver, details, preserved } = args;
    if (args.careUnknown) return {};
    if (!dual) return { onboarding_care_interests: details,
        ...(caregiver ? {} : { care_types: mergeLegacy(details, preserved) }) };
    if (caregiver || (!details.length && !preserved.length)) return {};
    return { care_types: unionStrings(args.storedCareTypes, mergeLegacy(details, preserved)) };
}
/** Explore interests, same shape (verifier 2026-12-11): stored
 *  explore_interests is one shared, side-ambiguous column (pet
 *  care included), so a dual journey seeds none of it and a blank
 *  dual save omits the columns instead of erasing them; explicit
 *  dual picks union onto the stored values (the legacy
 *  nanny_share_interest flag counts as stored). Settings stays the
 *  explicit editor where a dual member sees and can remove them.
 *  Single-role seed/save are unchanged. */
export function onboardingExploreSeed(args: { dual: boolean; petExplore: boolean;
        member?: { explore_interests?: string[] | null; nanny_share_interest?: boolean | null } | null }): string[] {
    if (args.dual) return [];
    const m = args.member;
    return m?.explore_interests?.length ? m.explore_interests
        : [...(m?.nanny_share_interest ? ['nanny_share'] : []), ...(args.petExplore ? ['pet_care'] : [])];
}
export function onboardingExploreColumns(args: { dual: boolean; explore: string[];
        storedExplore?: string[] | null; storedNannyShare?: boolean | null;
        careUnknown?: boolean }): Record<string, unknown> {
    if (args.careUnknown || (args.dual && !args.explore.length)) return {};
    const explore = args.dual
        ? unionStrings([...(args.storedExplore || []), ...(args.storedNannyShare ? ['nanny_share'] : [])], args.explore)
        : args.explore;
    return { explore_interests: explore, nanny_share_interest: explore.includes('nanny_share') };
}
/** On-device draft guard (verifier 2026-12-11). The draft restores
 *  whole, so without this a draft written before a flip to 'both'
 *  (or under the other journey, or with no stamp at all) would
 *  reintroduce ambiguous care/explore picks as if picked this
 *  session. Every draft this code writes carries _careContext
 *  {dual, intent}; careDetails/legacyPreserved/exploreInterests
 *  restore ONLY when that stamp matches the current dual state
 *  and journey, otherwise the DB seed stands (other draft fields
 *  — names, city, kids — still restore; intent is re-forced by
 *  the caller, and the other side's fields are never written by
 *  this journey's save). Restored picks are filtered to the known
 *  taxonomy. The v3 draft is #148-new, so no shipped draft loses
 *  picks to the missing stamp. */
export function sanitizeOnboardingDraft(draft: unknown, ctx: {
        dual: boolean; role: 'family' | 'caregiver' | null;
        seed: { careDetails: string[]; legacyPreserved: string[]; exploreInterests: string[] };
    }): Record<string, unknown> {
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return {};
    const d = { ...(draft as Record<string, unknown>) };
    const stamp = d._careContext as { dual?: unknown; intent?: unknown } | undefined;
    delete d._careContext;
    const intent = ctx.role ?? (typeof d.intent === 'string' ? d.intent : null);
    const trusted = !!stamp && stamp.dual === ctx.dual && stamp.intent === intent;
    if (!trusted) return { ...d, ...ctx.seed };
    const pick = (v: unknown, known: readonly string[]) =>
        Array.isArray(v) ? known.filter(k => v.includes(k)) : [];
    return { ...d, careDetails: pick(d.careDetails, CARE_DETAILS),
        legacyPreserved: pick(d.legacyPreserved, ['nanny', 'babysitting']),
        exploreInterests: pick(d.exploreInterests, EXPLORE_INTERESTS) };
}
/** Settings Preferences caregiver-profile write mode. A both-sides
 *  save may update an EXISTING profile's zip/travel, but must never
 *  create a caregiver profile for a dual member who has none
 *  (verifier 2026-12-11). Single-role caregiver keeps the upsert. */
export function preferencesCgWrite(args: { cg: boolean; fam: boolean; hasProfile: boolean }):
        'none' | 'update' | 'upsert' {
    if (!args.cg) return 'none';
    if (args.cg && args.fam) return args.hasProfile ? 'update' : 'none';
    return 'upsert';
}
/** Arrangement values the care cards own, and the two that are not
 *  care cards (kept editable beside them in Preferences). Readers
 *  of caregiver_profiles.arrangement_types are unchanged: every
 *  save rewrites it from this one state. */
export const ARRANGEMENT_DETAILS = ['occasional_babysitting', 'part_time_nanny', 'full_time_nanny'] as const;
export const ARRANGEMENT_EXTRAS = ['long_term', 'flexible'] as const;
export const arrangementTypesFrom = (details: string[], extras: string[]): string[] =>
    [...ARRANGEMENT_DETAILS.filter(k => details.includes(k)),
     ...ARRANGEMENT_EXTRAS.filter(k => extras.includes(k))];
export const CARE_CARDS: Record<OnbLang, Record<CareDetail,[string,string]>> = {
 en:{ occasional_babysitting:['Occasional babysitting','Date nights and occasional help.'],
  backup_childcare:['Backup childcare','When plans change.'],
  part_time_nanny:['Part-time nanny','Regular care, fewer hours.'],
  full_time_nanny:['Full-time nanny','Consistent, full-time care.'],
  live_in_nanny:['Live-in nanny','Childcare support at home.'],
  birth_doula:['Birth doula','Support before and during birth.'],
  postpartum_doula:['Postpartum doula','Support after your baby arrives.'],
  overnight_newborn:['Overnight newborn care','Extra hands through the night.'] },
 es:{ occasional_babysitting:['Cuidado ocasional','Salidas y ayuda de vez en cuando.'],
  backup_childcare:['Cuidado de respaldo','Cuando cambian los planes.'],
  part_time_nanny:['Tiempo parcial','Cuidado regular, menos horas.'],
  full_time_nanny:['Tiempo completo','Cuidado constante, tiempo completo.'],
  live_in_nanny:['Viviendo en casa','Apoyo de cuidado en casa.'],
  birth_doula:['Doula de parto','Apoyo antes y durante el parto.'],
  postpartum_doula:['Doula posparto','Apoyo después de que llegue tu bebé.'],
  overnight_newborn:['Cuidado nocturno del recién nacido','Manos extra durante la noche.'] } };

/** Caregiver-seat subtitles: the work she offers, never "your baby". */
export const CARE_CARDS_CG: Record<OnbLang, Record<CareDetail,string>> = {
 en:{ occasional_babysitting:'Date nights and occasional help for families.', backup_childcare:'Step in when a family\u2019s plans change.',
  part_time_nanny:'Regular care, fewer hours.', full_time_nanny:'Consistent, full-time care.',
  live_in_nanny:'Live-in childcare support.', birth_doula:'Support a family before and during birth.',
  postpartum_doula:'Support a family after a baby arrives.', overnight_newborn:'Overnight care for a newborn.' },
 es:{ occasional_babysitting:'Salidas y ayuda ocasional para familias.', backup_childcare:'Apoyar cuando cambian los planes de una familia.',
  part_time_nanny:'Cuidado regular, menos horas.', full_time_nanny:'Cuidado constante, tiempo completo.',
  live_in_nanny:'Apoyo de cuidado viviendo en casa.', birth_doula:'Apoyar a una familia antes y durante el parto.',
  postpartum_doula:'Apoyar a una familia después de que llegue un bebé.', overnight_newborn:'Cuidado nocturno de un recién nacido.' } };

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const BLOCKS = ['morning', 'afternoon', 'evening', 'overnight'] as const;
export const AGE_GROUPS_ONB = ['infant', 'toddler', 'preschool', 'school_age', 'teen'] as const;
export const LANGUAGES_ONB = ['English', 'Spanish', 'Portuguese', 'French', 'Mandarin', 'Korean', 'Japanese', 'Tagalog', 'ASL'] as const;
/** Stored verbatim in members.expecting_timing; must match KidsPanel. */
export const EXPECTING_TIMING = ['Within the next few months','Later this year','Early next year','Just found out!'] as const;
export const EXPECTING_TIMING_ES: Record<string,string> = { 'Within the next few months':'En los próximos meses','Later this year':'Más adelante este año','Early next year':'A principios del próximo año','Just found out!':'¡Acabamos de saberlo!' };
export const YEARS_ONB = ['0-1', '1-3', '3-5', '5-10', '10+'] as const;

export const isZip = (v: string) => /^\d{5}$/.test(String(v || '').trim());
/** The ONE member-mobile rule (onboarding, Settings, send-time
 *  safety): a US 10-digit number via the waitlist helper — +1 /
 *  1- / parens / dots all fine. Extensions and non-US numbers are
 *  NOT accepted here (usPhoneDigits returns null), because the
 *  safety gate must be able to dial what onboarding accepted;
 *  callers show phoneError and never store a partial. */
export const normalizePhone = (v: string): string => usPhoneDigits(String(v || '')) ?? '';
export const isPhone = (v: string) => normalizePhone(v).length === 10;

// ── Allergy truth ────────────────────────────────────────────────────
// Unanswered is its own state. It must NEVER render as "no known
// allergies": that sentence is a parent's explicit answer, stored as
// kids.allergies_answered_at with an empty allergies list. A listed
// allergy or note is also an answer, stamp or not (legacy rows).
export interface AllergyKid {
    allergies?: string[] | null;
    allergy_notes?: string | null;
    allergies_answered_at?: string | null;
}
export type AllergyState = 'listed' | 'none_known' | 'unanswered';
export function allergyState(kid: AllergyKid): AllergyState {
    if ((kid.allergies || []).filter(Boolean).length > 0 || (kid.allergy_notes || '').trim()) return 'listed';
    return kid.allergies_answered_at ? 'none_known' : 'unanswered';
}
export const ALLERGY_UNANSWERED: Record<OnbLang, string> = {
    en: 'Allergies not added yet — ask the family',
    es: 'Alergias aún no agregadas — pregunta a la familia',
};

// ── Session safety minimum (send time, childcare only) ─────────────
export interface SafetyKid extends AllergyKid {
    id: string;
    first_name?: string | null; name?: string | null;
    birthday?: string | null; birth_year?: number | null; birth_month?: number | null;
}
export const kidHasAge = (k: SafetyKid) => !!(k.birth_year || k.birthday);
export const kidHasName = (k: SafetyKid) => !!((k.first_name || k.name || '').trim());
export interface SafetyGaps { noChild: boolean; phone: boolean; kidIds: string[] }
export function safetyGaps(kids: SafetyKid[], phone: string | null | undefined): SafetyGaps {
    return {
        noChild: kids.length === 0,
        phone: !isPhone(phone || ''),
        kidIds: kids.filter(k => !kidHasName(k) || !kidHasAge(k) || allergyState(k) === 'unanswered').map(k => k.id),
    };
}
export const safetyReady = (g: SafetyGaps) => !g.noChild && !g.phone && g.kidIds.length === 0;

export const ONB = {
    en: {
        confirmTitle: 'Is this right?', confirmBody: 'This is what you already told us. Fix anything that has changed.',
        familyRole: 'You are here to find care', caregiverRole: 'You are here to give care',
        roleNote: 'Your account type was set when you were approved. Email support@opeari.com if it is wrong.',
        firstName: 'First name', lastName: 'Last name', zip: 'ZIP code', phone: 'Mobile phone',
        phoneHint: 'Only shared as your privacy settings allow.',
        phoneError: 'Please enter a 10-digit US mobile number, without an extension.',
        neighborhood: 'Your neighborhood', neighborhoodHint: 'This is the area people see. Your ZIP is what matching uses.',
        otherArea: 'Or write your area', areas: 'Areas you will work in', areasHint: 'Pick as many as apply.',
        interestsFamily: 'What kind of care might you need?', interestsCaregiver: 'What kind of care do you offer?',
        interestsHint: 'Optional. Pick as many as apply — you can change this anytime.',
        nannyShare: "Open to a nanny share someday? We're starting with one family at a time, but we'd love to know.",
        kidsTitle: 'Your children', kidsHint: 'Optional now. We will ask for the basics before you send a care request.',
        addChild: 'Add a child', childName: "Child's first name", birthMonth: 'Birth month', birthYear: 'Birth year', remove: 'Remove',
        experience: 'Your experience', ages: "Ages you're willing to care for", years: 'Years of experience',
        bio: 'A little about you', bioHint: 'Families read this. A few warm, plain sentences are perfect.',
        rate: 'Hourly rate you have in mind (optional)', languages: 'Languages you speak',
        daysTitle: 'When are you usually available?', days: 'Days', blocks: 'Times of day',
        daysHint: 'Optional. Leave this blank if you do not have a usual week — you can update it anytime in Settings.',
        later: 'Save & exit', next: 'Next', back: 'Back', finish: 'Finish', saving: 'Saving…',
        needBasics: 'Add your first name, a 5-digit ZIP and your city to continue, or set up later.',
        saveFailed: 'That did not save. Nothing was marked complete — please try again.',
        loading: 'One moment…', stepOf: (a: number, b: number) => `Step ${a} of ${b}`,
        ageLabels: { infant: 'Infant (0–1)', toddler: 'Toddler (1–3)', preschool: 'Preschool (3–5)', school_age: 'School age (5–12)', teen: 'Teen (13+)' },
        dayLabels: { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' },
        blockLabels: { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', overnight: 'Overnight' },
        safetyTitle: 'Before you send: the safety basics',
        safetyBody: 'A caregiver should never receive an empty care packet. This saves to your profile, so we only ask once.',
        safetyPhone: 'Your mobile phone', safetyChild: 'Add your child',
        allergyQ: (n: string) => `Allergies for ${n}`,
        allergyNone: 'No known allergies', allergyList: 'Has allergies',
        allergyText: 'List them, separated by commas',
        safetySave: 'Save the basics', safetyDone: 'Safety basics are on file.',
        safetyFailed: 'That did not save. Please check the fields and try again.',
        safetyMissingAge: (n: string) => `${n} still needs a birth month and year.`,
        yourChild: 'your child',
        safetyMissingName: 'One child on your profile still needs a first name.',
        safetyLoadFailed: 'We could not load your children just now, so nothing can be sent yet. Please try again — adding a child here could create a duplicate.',
        retry: 'Try again',
        safetySendBlocked: 'Nothing was sent or widened yet. A name and age for each child on your profile, an allergy answer for each child, and your mobile phone need to be on file first. Finish them here, then try again.',
        safetySendOwnerOnly: 'Nothing was sent or widened yet. The family who created this need still has safety basics to finish on their profile, and only they can complete them.',
        safetySendUnavailable: 'We could not check the safety basics just now, so nothing was sent or widened. Please try again.',
        safetySendReady: 'The safety basics are on file now. Try that again when you are ready.',
        safetyKidsLoadFailed: 'We could not load your children just now, so this childcare need cannot be saved or sent yet. Please try again.',
        roleBlocked: 'We could not confirm your account type, so we will not guess it here. Email support@opeari.com and we will set it right.',
    },
    es: {
        confirmTitle: '¿Está bien esto?', confirmBody: 'Esto es lo que ya nos dijiste. Corrige lo que haya cambiado.',
        familyRole: 'Estás aquí para encontrar cuidado', caregiverRole: 'Estás aquí para ofrecer cuidado',
        roleNote: 'Tu tipo de cuenta se definió cuando te aprobaron. Escribe a support@opeari.com si no es correcto.',
        firstName: 'Nombre', lastName: 'Apellido', zip: 'Código postal', phone: 'Teléfono móvil',
        phoneHint: 'Solo se comparte según tus ajustes de privacidad.',
        phoneError: 'Escribe un número móvil de EE. UU. de 10 dígitos, sin extensión.',
        neighborhood: 'Tu vecindario', neighborhoodHint: 'Esta es la zona que la gente ve. Tu código postal es lo que usa la búsqueda de coincidencias.',
        otherArea: 'O escribe tu zona', areas: 'Zonas donde trabajarás', areasHint: 'Elige todas las que apliquen.',
        interestsFamily: '¿Qué tipo de cuidado podrías necesitar?', interestsCaregiver: '¿Qué tipo de cuidado ofreces?',
        interestsHint: 'Opcional. Elige todo lo que aplique; puedes cambiarlo cuando quieras.',
        nannyShare: '¿Te interesaría compartir el cuidado con otra familia algún día? Estamos empezando con una familia a la vez, pero nos gustaría saberlo.',
        kidsTitle: 'Tus hijos e hijas', kidsHint: 'Opcional por ahora. Te pediremos lo básico antes de enviar una solicitud de cuidado.',
        addChild: 'Agregar', childName: 'Nombre', birthMonth: 'Mes de nacimiento', birthYear: 'Año de nacimiento', remove: 'Quitar',
        experience: 'Tu experiencia', ages: 'Edades que estás dispuesta o dispuesto a cuidar', years: 'Años de experiencia',
        bio: 'Un poco sobre ti', bioHint: 'Las familias leen esto. Unas frases cálidas y claras son perfectas.',
        rate: 'Tarifa por hora que tienes en mente (opcional)', languages: 'Idiomas que hablas',
        daysTitle: '¿Cuándo sueles estar disponible?', days: 'Días', blocks: 'Momentos del día',
        daysHint: 'Opcional. Déjalo en blanco si no tienes una semana habitual; puedes actualizarlo cuando quieras en Ajustes.',
        later: 'Guardar y salir', next: 'Siguiente', back: 'Atrás', finish: 'Terminar', saving: 'Guardando…',
        needBasics: 'Agrega tu nombre, un código postal de 5 dígitos y tu ciudad para continuar, o configúralo después.',
        saveFailed: 'Eso no se guardó. Nada quedó marcado como completo; inténtalo de nuevo.',
        loading: 'Un momento…', stepOf: (a: number, b: number) => `Paso ${a} de ${b}`,
        ageLabels: { infant: 'Bebé (0–1)', toddler: 'Pequeños (1–3)', preschool: 'Preescolar (3–5)', school_age: 'Edad escolar (5–12)', teen: 'Adolescentes (13+)' },
        dayLabels: { mon: 'Lun', tue: 'Mar', wed: 'Mié', thu: 'Jue', fri: 'Vie', sat: 'Sáb', sun: 'Dom' },
        blockLabels: { morning: 'Mañana', afternoon: 'Tarde', evening: 'Noche', overnight: 'Toda la noche' },
        safetyTitle: 'Antes de enviar: lo básico de seguridad',
        safetyBody: 'Una persona cuidadora nunca debería recibir la información de cuidado vacía. Esto se guarda en tu perfil, así que solo lo pedimos una vez.',
        safetyPhone: 'Tu teléfono móvil', safetyChild: 'Agrega a tu hijo o hija',
        allergyQ: (n: string) => `Alergias de ${n}`,
        allergyNone: 'Sin alergias conocidas', allergyList: 'Tiene alergias',
        allergyText: 'Escríbelas separadas por comas',
        safetySave: 'Guardar lo básico', safetyDone: 'Lo básico de seguridad está guardado.',
        safetyFailed: 'Eso no se guardó. Revisa los campos e inténtalo de nuevo.',
        safetyMissingAge: (n: string) => `${n} aún necesita mes y año de nacimiento.`,
        yourChild: 'tu hijo o hija',
        safetyMissingName: 'A un niño o niña de tu perfil aún le falta el nombre.',
        safetyLoadFailed: 'No pudimos cargar a tus hijos e hijas ahora, así que aún no se puede enviar nada. Inténtalo de nuevo; agregar aquí podría crear un duplicado.',
        retry: 'Intentar de nuevo',
        safetySendBlocked: 'Todavía no se envió ni se amplió nada. Primero deben estar guardados el nombre y la edad de cada niño o niña de tu perfil, una respuesta sobre alergias para cada uno y tu teléfono móvil. Complétalos aquí y luego inténtalo de nuevo.',
        safetySendOwnerOnly: 'Todavía no se envió ni se amplió nada. A la familia que creó esta necesidad aún le falta completar lo básico de seguridad en su perfil, y solo esa familia puede hacerlo.',
        safetySendUnavailable: 'No pudimos revisar lo básico de seguridad ahora, así que no se envió ni se amplió nada. Inténtalo de nuevo.',
        safetySendReady: 'Lo básico de seguridad ya está guardado. Inténtalo de nuevo cuando quieras.',
        safetyKidsLoadFailed: 'No pudimos cargar a tus hijos e hijas ahora, así que esta necesidad de cuidado todavía no se puede guardar ni enviar. Inténtalo de nuevo.',
        roleBlocked: 'No pudimos confirmar tu tipo de cuenta, así que no lo vamos a adivinar aquí. Escribe a support@opeari.com y lo corregimos.',
    },
} as const;

// Dec 11 approved-mock copy. Spanish pending human review.
export const ONB2 = {
 en:{
  homeTitle:'Make yourself at home.', cgTitle:'Welcome to the village.',
  familyCard:"You're joining as a family.", familyCardSub:"Let's get your profile ready.",
  cgCard:"You're joining as a caregiver.", cgCardSub:"Your experience matters here. We're building a community around personal recommendations and meaningful connections.",
  roleWrong:'Something wrong? Email support@opeari.com.',
  villageQ:"Where's your village?", villageSub:'Let\'s start close to home. Your location helps us understand where you\'d like to find care.',
  cgWhere:'Where would you like to provide care?', cgWhereSub:'Tell us where you\'re based and how far you\'d be happy to travel.',
  city:'City', cityHint:'We fill this in for ZIPs we know — otherwise type your city, and fix it if it\'s not quite right.', dualCareNote:'You have both a family and a caregiver side, so care preferences are set with us directly for now — email support@opeari.com and we will update them. Nothing here overwrites either side.',
  hood:'Neighborhood (optional)', hoodHint:'Add your neighborhood if you\'d like to share a little more about where you\'re based.',
  showCity:'Show my city only', showHood:'Show my city and neighborhood',
  privacyLine:'You choose what home location shows on your profile. Your ZIP is used for distance, not shown on your profile; arrival details are only for a confirmed care session.',
  cgPrivacy:'You choose what home location shows on your profile. Your ZIP is used for distance, not shown on your profile.',
  travel:'How far are you comfortable traveling?', travelHint:'We use this when we review introductions for you. Community posts stay close to home — usually within about 10 miles, or 20 for nanny roles — so a wider choice here won\'t widen those.',
  miles:(n:number)=>`${n} miles`, notSet:'Not set yet',
  needsTitle:'What does your village need?', offerTitle:'What do you love to do?',
  needsHint:'Every family is different. Choose the kinds of care that would make life a little easier. Select as many as you like. Availability varies as our village grows.',
  offerHint:'Choose the kinds of care you love to provide. Select as many as you like. Family needs vary as our village grows.',
  explore:"Anything else you'd be interested in?", exploreHint:"We're exploring these for the future. Optional interest only — selecting these does not request or book care.",
  exploreCards:{ nanny_share:['Shared childcare / nanny share','Two families share a caregiver and the cost.'],
    travel_vacation:['Travel and vacation care','Trusted care when you are away or somewhere new.'],
    pet_care:['Pet care','For the four-legged members of the village.'] } as Record<string,[string,string]>,
  kidsSafety:'Before you can send a childcare request, we require a name and age for each child, an allergy answer for each child, and your mobile phone. Leaving allergies blank now never means "no known allergies". Emergency contacts and care details should be added in Settings before care — that send-time check does not verify them yet.',
  privacyTitle:'Discovery is your choice.', privacySub:'This setting controls whether you are listed in discovery. You can change it anytime in Settings.',
  hidden:'Leave discovery off', hiddenSub:'You will not be listed in discovery while this is off.',
  visible:'List me in discovery', visibleSub:'Approved families may find you in discovery, with only the location you chose above.',
  finishTitle:"You're in. Welcome to the village!", finishSub:'Thank you for helping us grow a community built around better care and meaningful connections.',
  laterTitle:'Saved for later.', laterSub:'You can finish from the reminder on your home screen. Before you can send a childcare request, a name and age for each child, an allergy answer for each child, and your mobile phone are required; emergency details should be added in Settings before care.',
  goVillage:'Go to your village', nextStepsFamily:[['Make yourself at home','Complete your family\u2019s profile and care preferences.','/settings'],['Have care coming up?','Get ready for your next session or tell us what kind of help you\u2019re looking for.','/care-needs'],['Good pears know good pears.','Recommend a wonderful caregiver and help our village grow.','/refer-a-caretaker']],
  nextStepsCg:[['Make your profile your own','Tell us about your experience, availability and the care you provide.','/settings'],['Care on your terms','Keep your availability up to date and choose the care opportunities that work for you.','/village'],['Good pears know good pears','Invite a family you\u2019ve cared for or recommend another wonderful caregiver. A caregiver you recommend still needs a family referral and our review.','/invite-friends']],
  continue:'Continue', of:(a:number,b:number)=>`${a} of ${b}`,
  onFile:'You told us this earlier — tap a card above to be more specific, or tap this to remove it.',
  draftDevice:'Your draft stays on this device; your profile basics are not saved until your name, ZIP and city are complete.',
  savedProfile:'What you entered is saved to your profile, and your draft stays on this device too.',
  exploreCg:{ nanny_share:['Shared childcare / nanny share','Two families share a caregiver and the cost.'],
    travel_vacation:['Travel & vacation care','Travel with a family, or care for one visiting your area.'],
    pet_care:['Pet care','For the four-legged members of the village.'] } as Record<string,[string,string]>,
  flexible:'Flexible / no preference', findingCity:'Finding your city…', cityError:'Please enter your city to continue.', zipError:'Please enter a 5-digit ZIP to continue.', nameError:'Please add your first name to continue.', optional:'Optional',
  daysNote:'You can update your availability anytime in Settings.',
  privacyNote:'Introductions and requests meant for you are separate from this setting.',
  showNone:'Don\'t show my location', hoodError:'Please add your neighborhood, or choose city only.',
  routeQ:'What would you like to do?', routeFind:'Find a caregiver', routeFindSub:'Tell us the kinds of care that would help.', routeBring:'Bring my caregiver', routeBringSub:'Recommend someone you already trust.', routeBringNote:'You can recommend your caregiver when you finish here — they still go through our normal review.', bringOnFile:'Care interests already selected — we will keep these unless you tap to remove them.',
  expecting:'A little pear on the way', expectingWhen:'When is baby arriving? (optional)', expectingNone:'Prefer not to say',
  rateHint:'Leave this blank if you would rather not state one yet. Families and caregivers discuss care together.',
  savedTitle:'What we saved', editSettings:'Edit in Settings', discoveryOff:'Discovery: off', discoveryOn:'Discovery: on',
  alsoOpen:'Also open to', arrangementExtras:{ long_term:'Long-term', flexible:'Flexible / a mix' } as Record<string,string>,
 },
 es:{
  homeTitle:'Siéntete como en casa.', cgTitle:'Bienvenido o bienvenida a la comunidad.',
  familyCard:'Te unes como familia.', familyCardSub:'Preparemos tu perfil.',
  cgCard:'Te unes como persona cuidadora.', cgCardSub:'Tu experiencia importa aquí. Estamos construyendo una comunidad basada en recomendaciones personales y conexiones significativas.',
  roleWrong:'¿Algo está mal? Escribe a support@opeari.com.',
  villageQ:'¿Dónde está tu comunidad?', villageSub:'Empecemos cerca de casa. Tu ubicación nos ayuda a entender dónde te gustaría encontrar cuidado.',
  cgWhere:'¿Dónde te gustaría ofrecer cuidado?', cgWhereSub:'Dinos dónde estás y hasta dónde te gustaría viajar.',
  city:'Ciudad', cityHint:'Lo completamos para los códigos postales que conocemos; si no, escribe tu ciudad y corrígela si no está bien.', dualCareNote:'Tienes un lado de familia y uno de cuidado, así que por ahora las preferencias de cuidado se ajustan directamente con nosotros: escribe a support@opeari.com y las actualizamos. Nada aquí sobrescribe ninguno de los dos lados.',
  hood:'Vecindario (opcional)', hoodHint:'Agrega tu vecindario si quieres compartir un poco más sobre dónde estás.',
  showCity:'Mostrar solo mi ciudad', showHood:'Mostrar mi ciudad y vecindario',
  privacyLine:'Tú eliges qué ubicación de casa se muestra en tu perfil. Tu código postal se usa para la distancia y no se muestra en tu perfil; los detalles de llegada son solo para una sesión de cuidado confirmada.',
  cgPrivacy:'Tú eliges qué ubicación de casa se muestra en tu perfil. Tu código postal se usa para la distancia y no se muestra en tu perfil.',
  travel:'¿Hasta dónde te sientes cómoda o cómodo viajando?', travelHint:'Lo usamos cuando revisamos presentaciones para ti. Las publicaciones de la comunidad se quedan cerca de casa — por lo general dentro de unas 10 millas, o 20 para trabajos de niñera o niñero — así que una elección más amplia aquí no las amplía.',
  miles:(n:number)=>`${n} millas`, notSet:'Aún no elegido',
  needsTitle:'¿Qué necesita tu comunidad?', offerTitle:'¿Qué te encanta hacer?',
  needsHint:'Cada familia es diferente. Elige los tipos de cuidado que harían la vida un poco más fácil. Elige todo lo que quieras. La disponibilidad varía a medida que crece nuestra comunidad.',
  offerHint:'Elige los tipos de cuidado que te encanta ofrecer. Elige todo lo que quieras. Las necesidades de las familias varían a medida que crece nuestra comunidad.',
  explore:'¿Te interesaría algo más?', exploreHint:'Estamos explorando esto para el futuro. Solo interés opcional; elegir esto no solicita ni reserva cuidado.',
  exploreCards:{ nanny_share:['Cuidado compartido','Dos familias comparten una persona cuidadora y el costo.'],
    travel_vacation:['Cuidado en viajes y vacaciones','Cuidado durante un viaje, o cuidado de confianza cuando estés fuera o en un lugar nuevo.'],
    pet_care:['Cuidado de mascotas','Para los miembros de cuatro patas de la comunidad.'] } as Record<string,[string,string]>,
  kidsSafety:'Antes de enviar una solicitud de cuidado, exigimos el nombre y la edad de cada niño o niña, una respuesta sobre alergias para cada uno y tu teléfono móvil. Dejar las alergias en blanco nunca significa "sin alergias conocidas". Los contactos de emergencia y detalles de cuidado deben agregarse en Ajustes antes del cuidado; esa revisión al enviar aún no los verifica.',
  privacyTitle:'Aparecer en búsquedas es tu elección.', privacySub:'Este ajuste controla si apareces en las búsquedas. Puedes cambiarlo cuando quieras en Ajustes.',
  hidden:'Dejar las búsquedas apagadas', hiddenSub:'No aparecerás en las búsquedas mientras esto esté apagado.',
  visible:'Mostrarme en las búsquedas', visibleSub:'Las familias aprobadas pueden encontrarte en las búsquedas, solo con la ubicación que elegiste arriba.',
  finishTitle:'Ya estás dentro. ¡Bienvenido o bienvenida a la comunidad!', finishSub:'Gracias por ayudarnos a hacer crecer una comunidad basada en un mejor cuidado y conexiones significativas.',
  laterTitle:'Guardado para después.', laterSub:'Puedes terminar desde el recordatorio en tu pantalla de inicio. Antes de enviar una solicitud de cuidado se exigen el nombre y la edad de cada niño o niña, una respuesta sobre alergias para cada uno y tu teléfono móvil; los detalles de emergencia deben agregarse en Ajustes antes del cuidado.',
  goVillage:'Ir a tu comunidad', nextStepsFamily:[['Siéntete como en casa','Completa el perfil y las preferencias de cuidado de tu familia.','/settings'],['¿Necesitas cuidado pronto?','Prepárate para tu próxima sesión o dinos qué tipo de ayuda buscas.','/care-needs'],['Las buenas personas conocen a buenas personas.','Recomienda a una persona cuidadora maravillosa y ayuda a que crezca nuestra comunidad.','/refer-a-caretaker']],
  nextStepsCg:[['Haz tu perfil tuyo','Cuéntanos tu experiencia, tu disponibilidad y el cuidado que ofreces.','/settings'],['Cuidado en tus términos','Mantén tu disponibilidad al día y elige las oportunidades que te funcionen.','/village'],['Las buenas personas conocen a buenas personas','Invita a una familia que hayas cuidado o recomienda a otra persona cuidadora. Esa persona aún necesita la recomendación de una familia y nuestra revisión.','/invite-friends']],
  continue:'Continuar', of:(a:number,b:number)=>`${a} de ${b}`,
  onFile:'Nos dijiste esto antes: elige una tarjeta arriba para ser más específico o específica, o tócalo para quitarlo.',
  draftDevice:'Tu borrador queda en este dispositivo; los datos básicos de tu perfil no se guardan hasta completar tu nombre, código postal y ciudad.',
  savedProfile:'Lo que escribiste se guardó en tu perfil, y tu borrador también queda en este dispositivo.',
  exploreCg:{ nanny_share:['Cuidado compartido','Dos familias comparten una persona cuidadora y el costo.'],
    travel_vacation:['Cuidado en viajes y vacaciones','Viajar con una familia, o cuidar a una que visita tu zona.'],
    pet_care:['Cuidado de mascotas','Para los miembros de cuatro patas de la comunidad.'] } as Record<string,[string,string]>,
  flexible:'Flexible / sin preferencia', findingCity:'Buscando tu ciudad…', cityError:'Escribe tu ciudad para continuar.', zipError:'Escribe un código postal de 5 dígitos para continuar.', nameError:'Agrega tu nombre para continuar.', optional:'Opcional',
  daysNote:'Puedes actualizar tu disponibilidad cuando quieras en Ajustes.',
  privacyNote:'Las presentaciones y solicitudes para ti son independientes de este ajuste.',
  showNone:'No mostrar mi ubicación', hoodError:'Agrega tu vecindario, o elige solo tu ciudad.',
  routeQ:'¿Qué te gustaría hacer?', routeFind:'Encontrar cuidado', routeFindSub:'Dinos qué tipos de cuidado te ayudarían.', routeBring:'Traer a mi persona cuidadora', routeBringSub:'Recomienda a alguien en quien ya confías.', routeBringNote:'Puedes recomendar a tu persona cuidadora al terminar aquí; aun así pasa por nuestra revisión normal.', bringOnFile:'Intereses de cuidado ya elegidos: los conservaremos a menos que toques para quitarlos.',
  expecting:'Un bebé en camino', expectingWhen:'¿Cuándo llega el bebé? (opcional)', expectingNone:'Prefiero no decirlo',
  rateHint:'Déjalo en blanco si prefieres no decir una todavía. Las familias y las personas cuidadoras hablan del cuidado juntas.',
  savedTitle:'Lo que guardamos', editSettings:'Editar en Ajustes', discoveryOff:'Búsquedas: apagadas', discoveryOn:'Búsquedas: encendidas',
  alsoOpen:'También te interesa', arrangementExtras:{ long_term:'A largo plazo', flexible:'Flexible / una mezcla' } as Record<string,string>,
 },
} as const;
