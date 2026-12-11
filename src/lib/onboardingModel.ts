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

// ZIP is the matching truth; neighborhood is display. Small South Bay
// map only — no gazetteer. The match console mirrors this map to turn
// a section chip (or the ZIP) into its city for the existing
// preferred-city check; free text stays available everywhere and
// simply scores nothing there.
export const ZIP_NEIGHBORHOODS: Record<string, string[]> = {
    '90266': ['Sand Section', 'Tree Section', 'Hill Section', 'East Manhattan', 'Manhattan Beach'],
    '90267': ['Manhattan Beach'],
    '90254': ['North Hermosa', 'South Hermosa', 'Hermosa Beach'],
    '90277': ['South Redondo', 'Redondo Beach'],
    '90278': ['North Redondo', 'Redondo Beach'],
    '90245': ['El Segundo'],
    '90274': ['Palos Verdes Estates'],
    '90275': ['Rancho Palos Verdes'],
    '90501': ['Torrance'], '90502': ['Torrance'], '90503': ['Torrance'],
    '90504': ['Torrance'], '90505': ['Torrance'],
    '90250': ['Hawthorne'], '90249': ['Gardena'], '90260': ['Lawndale'],
    '90293': ['Playa del Rey'], '90045': ['Westchester'], '90717': ['Lomita'],
    '90731': ['San Pedro'],
};
export const neighborhoodsForZip = (zip: string): string[] =>
    ZIP_NEIGHBORHOODS[String(zip || '').trim().slice(0, 5)] || [];

/** Caregiver work areas: the canonical South Bay cities already used
 *  by caregiverPreferences (preferred_cities), re-stated here as the
 *  wizard's chip list via import at the call site to avoid a cycle. */

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const BLOCKS = ['morning', 'afternoon', 'evening', 'overnight'] as const;
export const AGE_GROUPS_ONB = ['infant', 'toddler', 'preschool', 'school_age', 'teen'] as const;
export const LANGUAGES_ONB = ['English', 'Spanish', 'Portuguese', 'French', 'Mandarin', 'Korean', 'Japanese', 'Tagalog', 'ASL'] as const;
export const YEARS_ONB = ['0-1', '1-3', '3-5', '5-10', '10+'] as const;

export const isZip = (v: string) => /^\d{5}$/.test(String(v || '').trim());
/** 10 digits, or 11 with a leading 1 (autofill +1). */
export function normalizePhone(v: string): string {
    const d = String(v || '').replace(/\D/g, '');
    return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}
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
        neighborhood: 'Your neighborhood', neighborhoodHint: 'This is the area people see. Your ZIP is what matching uses.',
        otherArea: 'Or write your area', areas: 'Areas you will work in', areasHint: 'Pick as many as apply.',
        interestsFamily: 'What kind of care might you need?', interestsCaregiver: 'What kind of care do you offer?',
        interestsHint: 'Optional. Pick as many as apply — you can change this anytime.',
        nannyShare: "Open to a nanny share someday? We're starting with one family at a time, but we'd love to know.",
        kidsTitle: 'Your children', kidsHint: 'Optional now. We will ask for the basics before you send a care request.',
        addChild: 'Add a child', childName: "Child's first name", birthMonth: 'Birth month', birthYear: 'Birth year', remove: 'Remove',
        experience: 'Your experience', ages: 'Ages you are comfortable with', years: 'Years of experience',
        bio: 'A little about you', bioHint: 'Families read this. A few warm, plain sentences are perfect.',
        rate: 'Hourly rate (optional)', languages: 'Languages you speak',
        daysTitle: 'When are you usually available?', days: 'Days', blocks: 'Times of day',
        daysHint: 'Optional, but real days are what matching can actually use.',
        later: 'Set up later', next: 'Next', back: 'Back', finish: 'Finish', saving: 'Saving…',
        needBasics: 'Add your first name and a 5-digit ZIP to continue, or set up later.',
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
        neighborhood: 'Tu vecindario', neighborhoodHint: 'Esta es la zona que la gente ve. Tu código postal es lo que usa la búsqueda de coincidencias.',
        otherArea: 'O escribe tu zona', areas: 'Zonas donde trabajarás', areasHint: 'Elige todas las que apliquen.',
        interestsFamily: '¿Qué tipo de cuidado podrías necesitar?', interestsCaregiver: '¿Qué tipo de cuidado ofreces?',
        interestsHint: 'Opcional. Elige todo lo que aplique; puedes cambiarlo cuando quieras.',
        nannyShare: '¿Te interesaría compartir el cuidado con otra familia algún día? Estamos empezando con una familia a la vez, pero nos gustaría saberlo.',
        kidsTitle: 'Tus hijos e hijas', kidsHint: 'Opcional por ahora. Te pediremos lo básico antes de enviar una solicitud de cuidado.',
        addChild: 'Agregar', childName: 'Nombre', birthMonth: 'Mes de nacimiento', birthYear: 'Año de nacimiento', remove: 'Quitar',
        experience: 'Tu experiencia', ages: 'Edades con las que te sientes cómoda o cómodo', years: 'Años de experiencia',
        bio: 'Un poco sobre ti', bioHint: 'Las familias leen esto. Unas frases cálidas y claras son perfectas.',
        rate: 'Tarifa por hora (opcional)', languages: 'Idiomas que hablas',
        daysTitle: '¿Cuándo sueles estar disponible?', days: 'Días', blocks: 'Momentos del día',
        daysHint: 'Opcional, pero los días reales son lo que la búsqueda de coincidencias puede usar.',
        later: 'Configurar después', next: 'Siguiente', back: 'Atrás', finish: 'Terminar', saving: 'Guardando…',
        needBasics: 'Agrega tu nombre y un código postal de 5 dígitos para continuar, o configúralo después.',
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
