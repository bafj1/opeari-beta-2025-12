// Temporary caregiver availability (2026-12-11): dated
// "extra" / "away" exceptions on top of the weekly schedule
// (migration 20261211010000). This module is the one place the
// client decides what "today" and "a valid range" mean, so the
// settings panel and any future reader can never disagree.
//
// Timezone: America/Los_Angeles, the community's clock — the
// same date the migration's insert policy and the admin
// function compute. A row is current through the END of its
// end_date in Los Angeles, wherever the phone reading it is.
//
// Strings live here rather than lib/i18n.ts only to keep this
// held PR out of that file while other held PRs edit it; fold
// them into the dictionary at merge time if preferred. Spanish
// is in-house everyday-UI tier, pending the native-speaker
// batch review (no safety or money strings here).

export type TempAvailabilityKind = 'extra' | 'away'

export interface TempAvailabilityRow {
    id: string
    kind: TempAvailabilityKind
    start_date: string
    end_date: string
    note: string | null
}

export const MAX_RANGE_DAYS = 90
export const MAX_DAYS_AHEAD = 365
export const MAX_NOTE_LENGTH = 200

/** Today in Los Angeles as YYYY-MM-DD (en-CA formats that way). */
export function losAngelesToday(now: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now)
}

function parseYmd(ymd: string): number | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
    if (!m) return null
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    // Reject rollovers like 2026-02-31.
    return new Date(t).toISOString().slice(0, 10) === ymd ? t : null
}

export function addDays(ymd: string, days: number): string {
    const t = parseYmd(ymd)
    if (t === null) return ymd
    return new Date(t + days * 86400000).toISOString().slice(0, 10)
}

export type RangeError =
    | 'missing' | 'backwards' | 'alreadyOver' | 'tooLong'
    | 'tooFarAhead' | 'noteTooLong' | 'overlap'

/** Mirrors the migration's CHECKs, insert policy, and overlap
 *  trigger, so the caregiver hears about a bad range in words
 *  instead of a database error. The database still decides. */
export function validateRange(
    start: string, end: string, note: string,
    existing: Pick<TempAvailabilityRow, 'start_date' | 'end_date'>[],
    today: string = losAngelesToday(),
): RangeError | null {
    const s = parseYmd(start)
    const e = parseYmd(end)
    if (s === null || e === null) return 'missing'
    if (e < s) return 'backwards'
    if (end < today) return 'alreadyOver'
    if ((e - s) / 86400000 >= MAX_RANGE_DAYS) return 'tooLong'
    if (end > addDays(today, MAX_DAYS_AHEAD)) return 'tooFarAhead'
    if (note.trim().length > MAX_NOTE_LENGTH) return 'noteTooLong'
    if (existing.some(r => r.start_date <= end && start <= r.end_date)) return 'overlap'
    return null
}

/** Current = not yet expired in Los Angeles. Readers also
 *  filter in the query; this is the belt to that braces. */
export function isCurrent(row: Pick<TempAvailabilityRow, 'end_date'>, today: string = losAngelesToday()): boolean {
    return row.end_date >= today
}

export function formatRange(start: string, end: string, lang: 'en' | 'es'): string {
    const fmt = (ymd: string, withYear: boolean) => {
        const t = parseYmd(ymd)
        if (t === null) return ymd
        return new Intl.DateTimeFormat(lang === 'es' ? 'es' : 'en-US', {
            timeZone: 'UTC', month: 'short', day: 'numeric',
            ...(withYear ? { year: 'numeric' as const } : {}),
        }).format(new Date(t))
    }
    if (start === end) return fmt(start, true)
    const sameYear = start.slice(0, 4) === end.slice(0, 4)
    return `${fmt(start, !sameYear)} – ${fmt(end, true)}`
}

const EN = {
    heading: 'Temporary changes',
    intro: 'Your weekly schedule above stays your usual pattern. Add dated changes here — each one ends on its own, so nothing goes stale.',
    extraTitle: "Extra dates I'm available",
    extraBody: 'School breaks, holidays, or a stretch when you can take on more care than usual.',
    awayTitle: "Dates I'm away",
    awayBody: 'Travel or time off, so Opeari does not ask you about care on those dates.',
    from: 'From',
    to: 'To',
    note: 'Note (optional)',
    extraNotePlaceholder: 'e.g. School break — weekdays',
    awayNotePlaceholder: 'e.g. Visiting family',
    addExtra: 'Add extra dates',
    addAway: 'Add away dates',
    adding: 'Adding…',
    remove: 'Remove',
    noneExtra: 'No extra dates right now.',
    noneAway: 'No away dates right now.',
    expires: 'Ends on its own after the last date.',
    loadFailed: 'Your temporary changes could not load. Please refresh and try again.',
    saveFailed: 'That did not save. Please check the dates and try again.',
    removeFailed: 'That did not remove. Please try again.',
    errors: {
        missing: 'Choose both a start and an end date.',
        backwards: 'The end date is before the start date.',
        alreadyOver: 'Those dates are already over. Choose dates that end today or later.',
        tooLong: 'One change can cover up to 90 days. For longer, update your weekly schedule instead.',
        tooFarAhead: 'Dates can end up to a year from now.',
        noteTooLong: 'Keep the note to 200 characters or fewer.',
        overlap: 'Those dates overlap a change you already added. Remove that one first, or choose different dates.',
    } as Record<RangeError, string>,
}

const ES: typeof EN = {
    heading: 'Cambios temporales',
    intro: 'Tu horario semanal de arriba sigue siendo tu patrón habitual. Añade aquí cambios con fechas: cada uno termina solo, así nada queda desactualizado.',
    extraTitle: 'Fechas extra en las que estoy disponible',
    extraBody: 'Vacaciones escolares, días festivos o una temporada en la que puedes ofrecer más cuidado de lo habitual.',
    awayTitle: 'Fechas en las que no estoy',
    awayBody: 'Viajes o días libres, para que Opeari no te pregunte por cuidado en esas fechas.',
    from: 'Desde',
    to: 'Hasta',
    note: 'Nota (opcional)',
    extraNotePlaceholder: 'p. ej. Vacaciones escolares, entre semana',
    awayNotePlaceholder: 'p. ej. Visitando a mi familia',
    addExtra: 'Añadir fechas extra',
    addAway: 'Añadir fechas fuera',
    adding: 'Añadiendo…',
    remove: 'Quitar',
    noneExtra: 'No hay fechas extra por ahora.',
    noneAway: 'No hay fechas fuera por ahora.',
    expires: 'Termina solo después de la última fecha.',
    loadFailed: 'Tus cambios temporales no se pudieron cargar. Actualiza la página e inténtalo de nuevo.',
    saveFailed: 'Eso no se guardó. Revisa las fechas e inténtalo de nuevo.',
    removeFailed: 'Eso no se pudo quitar. Inténtalo de nuevo.',
    errors: {
        missing: 'Elige una fecha de inicio y una de fin.',
        backwards: 'La fecha de fin es anterior a la de inicio.',
        alreadyOver: 'Esas fechas ya pasaron. Elige fechas que terminen hoy o después.',
        tooLong: 'Un cambio puede cubrir hasta 90 días. Para más tiempo, actualiza tu horario semanal.',
        tooFarAhead: 'Las fechas pueden terminar hasta dentro de un año.',
        noteTooLong: 'La nota debe tener 200 caracteres o menos.',
        overlap: 'Esas fechas se cruzan con un cambio que ya añadiste. Quita ese primero o elige otras fechas.',
    },
}

export function tempAvailabilityStrings(lang: 'en' | 'es'): typeof EN {
    return lang === 'es' ? ES : EN
}
