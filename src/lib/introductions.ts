import { supabase } from './supabase';

// Introductions (2026-12-11): pilot-cohort only, operator-made,
// mutual-permission. All data + staged reveal are enforced in
// get_my_introductions_v2() (migration 20261211040000); this file
// only shapes it. Reads fail closed: un-migrated DB = not pilot.
// Spanish strings below are in-house and PENDING human review
// (same queue as lib/i18n.ts) before Spanish-first members rely on them.

export interface IntroCard {
    id: string;
    state: 'pending' | 'waiting' | 'mutual' | 'closed';
    my_role: 'caregiver' | 'family';
    my_response?: string;
    why_note?: string | null;
    care_need_summary?: string | null;
    availability_summary?: string | null;
    rate_hourly?: number | null;
    minimum_hours?: number | null;
    other?: {
        member_id: string; display_name: string; neighborhood: string | null;
        avatar_url: string | null; distance_band: string | null; bio: string | null;
        years_experience: string | null; age_groups: string[]; arrangement_types: string[];
        languages: string[]; child_count: number; child_age_groups: string[];
        recommendations: { kind: string; name: string | null; relationship: string | null; note: string | null }[];
    };
}
export interface IntroductionsData { pilot: boolean; session_ready: boolean; cards: IntroCard[] }

export async function fetchIntroductions(): Promise<IntroductionsData> {
    try {
        const { data, error } = await supabase.rpc('get_my_introductions_v2');
        if (error || !data) return { pilot: false, session_ready: false, cards: [] };
        return { pilot: !!data.pilot, session_ready: !!data.session_ready, cards: Array.isArray(data.cards) ? data.cards : [] };
    } catch { return { pilot: false, session_ready: false, cards: [] }; }
}

export async function fetchIntroductionsAccess(): Promise<boolean> {
    try {
        const { data, error } = await supabase.rpc('my_introductions_access');
        return !error && !!data?.pilot;
    } catch { return false; }
}

export async function respondToIntroduction(id: string, response: 'interested' | 'declined'): Promise<boolean> {
    const { data, error } = await supabase.rpc('respond_to_introduction', { p_id: id, p_response: response });
    return !error && !!data?.ok;
}

const EN = {
    title: 'Introductions',
    headline: 'Good pears meet good pears.',
    sub: "We have someone we'd love to introduce you to.",
    notPilot: 'Introductions are opening to a small founding group first. When there is someone we would love to introduce you to, you will find them here.',
    empty: 'No introductions yet. We introduce people personally, one thoughtful introduction at a time.',
    recommendedBy: 'Recommended by', aVillageFamily: 'a family in the village',
    experience: 'Experience', why: 'Why this introduction', careNeed: 'The care they are looking for',
    availability: 'Availability', languages: 'Languages', caresFor: 'Cares for', atHome: 'at home',
    perHour: '/hr', minimum: 'hour minimum', minimums: 'hour minimum',
    yes: "I'd love an introduction", no: 'Not quite the right fit',
    notBooking: 'This is an introduction, not a confirmed booking. Saying yes simply tells us you would like to meet. There is no pressure either way.',
    waiting: 'Thank you. We have your answer, and we will be in touch. Nothing is booked, and there is nothing else you need to do.',
    mutual: 'You both said yes.',
    mutualNext: 'We will help you plan the next step together. Nothing is booked yet, and you will never need to send a cold request to each other.',
    planCare: 'Plan care together',
    closed: 'This introduction has closed. Thank you for considering it. We will keep thinking of you when the right person comes to mind.',
    error: 'That did not save. Please try again.',
};
const ES: typeof EN = { // PENDING human review
    title: 'Presentaciones',
    headline: 'Las buenas peras conocen a buenas peras.',
    sub: 'Tenemos a alguien que nos encantaría presentarte.',
    notPilot: 'Las presentaciones se abren primero a un grupo fundador pequeño. Cuando tengamos a alguien para presentarte, lo encontrarás aquí.',
    empty: 'Aún no hay presentaciones. Presentamos a las personas de forma personal, una presentación a la vez.',
    recommendedBy: 'Recomendado por', aVillageFamily: 'una familia de la comunidad',
    experience: 'Experiencia', why: 'Por qué esta presentación', careNeed: 'El cuidado que buscan',
    availability: 'Disponibilidad', languages: 'Idiomas', caresFor: 'Cuida a', atHome: 'en casa',
    perHour: '/hora', minimum: 'hora mínima', minimums: 'horas mínimas',
    yes: 'Me encantaría la presentación', no: 'No es la opción ideal',
    notBooking: 'Esto es una presentación, no una reserva confirmada. Decir que sí solo nos indica que te gustaría conocerle. Sin presión, decidas lo que decidas.',
    waiting: 'Gracias. Tenemos tu respuesta y estaremos en contacto. Nada está reservado y no necesitas hacer nada más.',
    mutual: 'Ambos dijeron que sí.',
    mutualNext: 'Les ayudaremos a planear el siguiente paso juntos. Aún no hay nada reservado.',
    planCare: 'Planear el cuidado juntos',
    closed: 'Esta presentación se cerró. Gracias por considerarla. Seguiremos pensando en ti.',
    error: 'No se guardó. Inténtalo de nuevo.',
};
export const introStrings = (lang: string) => (lang === 'es' ? ES : EN);
