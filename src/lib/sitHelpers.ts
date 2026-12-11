// Shared helpers for the v1 sit flow.
//
// One copy of these, used by the parent home, the sitter home and the sit
// page, so a sit reads the same way on every surface. The facts always come
// from the sits row (the single source of truth once a sit is confirmed);
// these helpers only turn them into words.

// ── Language (Build #9, Spanish MVP) ─────────────────────────────
// Helpers that turn facts into words take an optional lang. The
// default is 'en' everywhere, so existing callers are untouched;
// Spanish-first surfaces pass 'es' explicitly. Dates ride Intl
// ('es-US' — US Spanish conventions); the sentence-shaped helpers
// carry their Spanish forms beside the English ones, in this file,
// so a fact reads ONE way per language on every surface.
export type Lang = 'en' | 'es';

export function formatTime12(time: string | null): string {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatDateShort(iso: string | null, lang: Lang = 'en'): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatDateLong(iso: string | null, lang: Lang = 'en'): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// The ONE star color (build #22): the amber the endorsement stars
// already used. Session reflections, history rows and profile
// aggregates all render in this — the old terracotta (#E07A5F) read
// as an error tint and disagreed with the endorsement stars.
export const STAR_COLOR = '#F59E0B';

// Where a notification takes you when tapped (build #22). Stored
// links are historical: directed-request notifications were written
// with link '/village' (and, from the old plan form, '/care-needs'),
// which dumped the sitter on a home page instead of the job. The
// care_need_id is the truth — a request addressed to you resolves to
// its job detail; once a booking exists the callers that know the
// sit id link there directly. Interest notifications were always
// written with their '/care-needs#need-…' link and keep it.
export function notificationTarget(n: {
    link?: string | null;
    type?: string | null;
    care_need_id?: string | null;
}): string | null {
    const link = (n.link || '').trim();
    if (n.type === 'care_need' && n.care_need_id) {
        if (link.startsWith('/care-needs#')) return link;
        return `/jobs/${n.care_need_id}`;
    }
    return link || null;
}

// "Carrie G." — first name + last initial, the way names appear until
// two members are connected.
export function memberLabel(m: { first_name?: string | null; last_name?: string | null; last_initial?: string | null } | null | undefined): string {
    if (!m) return 'A member';
    const first = (m.first_name || '').trim();
    const initial = (m.last_name || '').trim().charAt(0) || (m.last_initial || '').trim().charAt(0);
    if (first && initial) return `${first} ${initial}.`;
    return first || 'A member';
}

// ── Shared-care access levels (build #29) ────────────────────────
// The person who created a request chooses what sharing it lets the
// other parent do; the level is stored on the request
// (care_needs.co_parent_access) and enforced by RLS. These helpers
// are the ONE wording for the levels, so the picker, the creator's
// card and the co-parent's card can never describe the same level
// three different ways.
export type CoParentAccess = 'view' | 'edit' | 'full';

export const CO_PARENT_ACCESS_LEVELS: CoParentAccess[] = ['view', 'edit', 'full'];

/** The stored level of a request's share — 'view' when unset. */
export function coParentAccessOf(need: { co_parent_access?: string | null } | null | undefined): CoParentAccess {
    const v = (need?.co_parent_access || '').toLowerCase();
    return v === 'edit' || v === 'full' ? v : 'view';
}

/** Short label: "View only" / "Can edit" / "Full access". */
export function accessLevelLabel(level: CoParentAccess): string {
    switch (level) {
        case 'edit': return 'Can edit';
        case 'full': return 'Full access';
        default: return 'View only';
    }
}

/** The one-line explanation shown in the level picker. */
export function accessLevelDetail(level: CoParentAccess): string {
    switch (level) {
        case 'edit': return 'They can also change the details and send the request to more people.';
        case 'full': return 'They can also dismiss a sitter and cancel the request.';
        default: return 'They see the request, the care page, live updates and the summary.';
    }
}

/** The phrase for the shared person's card: "you can edit the
 *  details" / "you have full access" / "view only". */
export function accessLevelSentence(level: CoParentAccess): string {
    switch (level) {
        case 'edit': return 'you can edit the details';
        case 'full': return 'you have full access';
        default: return 'view only';
    }
}

/** The access line for the share email (build #30), stated as a
 *  promise to the person receiving it: "You can view the details." */
export function accessLevelEmailLine(level: CoParentAccess): string {
    switch (level) {
        case 'edit': return 'You can edit the details.';
        case 'full': return 'You have full access.';
        default: return 'You can view the details.';
    }
}

// ── Relationship labels ──────────────────────────────────────────
// ONE role test behind every connection label, so the same person
// is never "Family" on one surface and "Friend" on another
// (build #24). My Village's card chip is the canonical wording;
// the care-need people picker uses its own shorter vocabulary
// derived from the same test.
//   caregiver / both → a sitter
//   family           → family (e.g. a co-parent)
//   anything else    → a friend / fellow parent
export function villageRoleLabel(member: { role?: string | null } | null | undefined): string {
    const role = member?.role;
    if (role === 'caregiver') return 'Caregiver';
    if (role === 'both') return 'Parent & Caregiver';
    if (role === 'family') return 'Family';
    return 'Parent';
}

export function pickerChipLabel(person: { role?: string | null; isSitter?: boolean } | null | undefined): string {
    if (!person) return 'Friend';
    if (person.isSitter || person.role === 'caregiver' || person.role === 'both') return 'Sitter';
    if (person.role === 'family') return 'Family';
    return 'Friend';
}

// Children travel in care_needs.notes_for_caregiver ("Children: ...")
// because care_needs has no child column; at accept time the names are
// copied onto the sits row (children_names). This reads the need version.
export function childrenFromNotes(notes: string | null): string | null {
    if (!notes) return null;
    const m = notes.match(/^Children:\s*(.+)$/m);
    return m ? m[1].trim() : null;
}

// A member's availability days from ONE canonical derivation, used by
// every profile surface so My View and Public View can never disagree:
// the stored schedule object wins (it is what Settings ▸ Availability
// writes), falling back to the availability_days array — the exact
// precedence the settings panel itself loads with. Returns lowercase
// 3-letter day codes ('mon', 'tue', …).
export function availabilityDaysOf(member: { schedule?: any; availability_days?: string[] | null } | null | undefined): string[] {
    if (!member) return [];
    const fromSchedule = (member as any)?.schedule?.days;
    if (Array.isArray(fromSchedule) && fromSchedule.length > 0) {
        return fromSchedule.map((d: any) => String(d).toLowerCase());
    }
    return (member.availability_days || []).map((d: string) => String(d).toLowerCase());
}

// A member's availability as ONE human line — the days and, when
// the stored schedule carries them, the typical hours — for the
// profile's Availability section (the one place availability is
// stated in words; the day circles beside it are the same facts
// drawn, not a second statement). Reads every shape the schedule
// was ever written in: the Settings panel's { days, start_time,
// end_time, flexible }, the legacy per-day block grid
// ({ mon: ['Morning', ...] }) and onboarding's { grid } wrapper,
// falling back to availability_blocks. Hours come only from the
// { days, ... } shape — the grid shapes carry blocks, not times,
// and no hour is ever invented for them.
const AVAIL_DAY_LABELS: Record<string, string> = {
    mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun',
};
const AVAIL_DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function availabilitySummaryOf(member: {
    schedule?: any; availability_days?: string[] | null;
    availability_blocks?: string[] | null; schedule_flexible?: boolean | null;
} | null | undefined): string | null {
    if (!member) return null;
    const days = availabilityDaysOf(member);
    const sched: any = (member as any).schedule || null;

    const fmtTime = (t: string): string | null => {
        const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
        if (!m) return null;
        const h = Number(m[1]);
        const hour = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return `${hour}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
    };

    const daysLine = (() => {
        if (days.length === 0) return null;
        if (days.length === 7) return 'Every day';
        const ordered = AVAIL_DAY_ORDER.filter(d => days.includes(d));
        const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'];
        if (ordered.length === 5 && weekdays.every(d => days.includes(d))) return 'Weekdays';
        if (ordered.length === 2 && days.includes('sat') && days.includes('sun')) return 'Weekends';
        return ordered.map(d => AVAIL_DAY_LABELS[d] || d).join(', ');
    })();

    // Blocks from whichever shape carries them: the per-day grid's
    // union, onboarding's grid, or the flat availability_blocks.
    const blocksOf = (): string[] => {
        const found: string[] = [];
        const grid = sched && !Array.isArray(sched.days)
            ? (sched.grid && typeof sched.grid === 'object' ? sched.grid : sched)
            : null;
        if (grid && typeof grid === 'object') {
            for (const key of Object.keys(grid)) {
                const val = grid[key];
                const arr = Array.isArray(val) ? val : (val && Array.isArray(val.blocks) ? val.blocks : []);
                for (const b of arr) {
                    const label = String(b).trim();
                    if (label && !found.some(x => x.toLowerCase() === label.toLowerCase())) found.push(label);
                }
            }
        }
        if (found.length === 0) {
            for (const b of (member.availability_blocks || [])) {
                const label = String(b).trim();
                if (label && !found.some(x => x.toLowerCase() === label.toLowerCase())) found.push(label);
            }
        }
        return found;
    };

    let detail: string | null = null;
    if (sched && Array.isArray(sched.days) && sched.start_time && sched.end_time) {
        const start = fmtTime(sched.start_time);
        const end = fmtTime(sched.end_time);
        if (start && end) detail = `${start} – ${end}`;
    }
    if (!detail) {
        const blocks = blocksOf();
        if (blocks.length > 0) detail = blocks.map(b => b.charAt(0).toUpperCase() + b.slice(1).toLowerCase()).join(', ');
    }

    const flexible = !!(sched?.flexible ?? member.schedule_flexible);
    const parts = [daysLine, detail].filter(Boolean) as string[];
    if (parts.length === 0) return flexible ? 'Flexible schedule' : null;
    return parts.join(' · ') + (flexible ? ' · Flexible' : '');
}

// Per-day availability detail for the profile day bubbles — the ONE
// derivation every profile surface uses to label its bubbles, so the
// hours ride under the day they belong to and no second schedule
// statement (a summary sentence, a tag cluster) ever competes with
// the bubbles. Reads the same stored shapes as availabilitySummaryOf:
// the Settings panel's { days, start_time, end_time } (one time range
// for every day), the per-day block grid ({ mon: ['Morning', ...] },
// bare or under a { grid } wrapper — blocks can differ per day), and
// the flat availability_blocks as the last fallback. Labels are
// compact renderings of the stored data, never new facts: times drop
// their ":00" and AM/PM ("8–5", "8:30–5"), blocks shorten to
// Morn/Aft/Eve joined with "·", and a day carrying all three blocks
// reads "All day". byDayAria carries the same facts in plain words
// for accessible names ("8:00 AM – 5:00 PM", "Morning, Afternoon").
export function availabilityDetailOf(member: {
    schedule?: any; availability_days?: string[] | null;
    availability_blocks?: string[] | null; schedule_flexible?: boolean | null;
} | null | undefined): { byDay: Record<string, string>; byDayAria: Record<string, string>; flexible: boolean } {
    const byDay: Record<string, string> = {};
    const byDayAria: Record<string, string> = {};
    if (!member) return { byDay, byDayAria, flexible: false };
    const sched: any = (member as any).schedule || null;
    const flexible = !!(sched?.flexible ?? member.schedule_flexible);

    let days = availabilityDaysOf(member);

    const compactTime = (t: string): string | null => {
        const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
        if (!m) return null;
        const h = Number(m[1]);
        const hour = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return m[2] === '00' ? `${hour}` : `${hour}:${m[2]}`;
    };
    const longTime = (t: string): string | null => {
        const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
        if (!m) return null;
        const h = Number(m[1]);
        const hour = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return `${hour}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
    };

    const BLOCK_ORDER = ['Morning', 'Afternoon', 'Evening'];
    const BLOCK_SHORT: Record<string, string> = { Morning: 'Morn', Afternoon: 'Aft', Evening: 'Eve' };
    const compactBlocks = (raw: string[]): { label: string; aria: string } | null => {
        const canon: string[] = [];
        const others: string[] = [];
        for (const b of raw) {
            const label = String(b).trim();
            if (!label) continue;
            const match = BLOCK_ORDER.find(k => k.toLowerCase() === label.toLowerCase());
            if (match) { if (!canon.includes(match)) canon.push(match); }
            else if (!others.some(x => x.toLowerCase() === label.toLowerCase())) {
                others.push(label.charAt(0).toUpperCase() + label.slice(1));
            }
        }
        const ordered = BLOCK_ORDER.filter(k => canon.includes(k));
        if (ordered.length === 0 && others.length === 0) return null;
        if (ordered.length === 3 && others.length === 0) {
            return { label: 'All day', aria: 'Morning, Afternoon, Evening' };
        }
        const parts = [...ordered.map(k => BLOCK_SHORT[k]), ...others];
        const ariaParts = [...ordered, ...others];
        return { label: parts.join('·'), aria: ariaParts.join(', ') };
    };

    // Times shape: one stored range covers every available day.
    if (sched && Array.isArray(sched.days) && sched.start_time && sched.end_time) {
        const cs = compactTime(sched.start_time);
        const ce = compactTime(sched.end_time);
        const ls = longTime(sched.start_time);
        const le = longTime(sched.end_time);
        if (cs && ce && ls && le) {
            const label = `${cs}–${ce}`;
            const aria = `${ls} – ${le}`;
            for (const d of days) { byDay[d] = label; byDayAria[d] = aria; }
            return { byDay, byDayAria, flexible };
        }
    }

    // Block grid: blocks can differ per day, so label each day from
    // its own entry. The grid's keys are days too — if the flat day
    // list came back empty, the keys are the fallback day source.
    const grid = sched && !Array.isArray(sched.days)
        ? (sched.grid && typeof sched.grid === 'object' ? sched.grid : sched)
        : null;
    if (grid && typeof grid === 'object') {
        const gridDays = Object.keys(grid).map(k => k.toLowerCase())
            .filter(k => AVAIL_DAY_ORDER.includes(k));
        if (days.length === 0) days = gridDays;
        for (const d of days) {
            const key = Object.keys(grid).find(k => k.toLowerCase() === d);
            if (!key) continue;
            const val = grid[key];
            const arr = Array.isArray(val) ? val : (val && Array.isArray(val.blocks) ? val.blocks : []);
            const c = compactBlocks(arr.map(String));
            if (c) { byDay[d] = c.label; byDayAria[d] = c.aria; }
        }
        if (Object.keys(byDay).length > 0) return { byDay, byDayAria, flexible };
    }

    // Flat blocks: one block set for every available day.
    const flat = compactBlocks((member.availability_blocks || []).map(String));
    if (flat) {
        for (const d of days) { byDay[d] = flat.label; byDayAria[d] = flat.aria; }
    }
    return { byDay, byDayAria, flexible };
}

// The children line for a care need, as the sitter should see it BEFORE
// accepting: names + ages ("Kit, 2"), captured on the need itself at
// creation (care_needs.children_display) because kids rows are not
// readable pre-accept. Legacy needs without the captured line fall
// back to the names in the notes.
export function childrenDisplay(need: { children_display?: string | null; notes_for_caregiver?: string | null } | null | undefined): string | null {
    if (!need) return null;
    const captured = (need.children_display || '').trim();
    if (captured) return captured;
    return childrenFromNotes(need.notes_for_caregiver ?? null);
}

/** Names only from the children line ("Kit, 2, Sam, 4" → "Kit, Sam")
 *  — for sentences that name the children without their ages, like
 *  the share email (build #30). The display line pairs each name
 *  with its age; this keeps the names and drops the ages. */
export function childrenNamesOnly(need: { children_display?: string | null; notes_for_caregiver?: string | null } | null | undefined): string | null {
    const display = childrenDisplay(need);
    if (!display) return null;
    const parts = display.split(',').map(s => s.trim()).filter(Boolean);
    const names: string[] = [];
    for (const p of parts) {
        if (/^\d+\s*(?:mo|mos|yr|yrs|year|years)?\.?$/i.test(p)) continue; // an age (incl. infant '8 mo'), not a name
        names.push(p.replace(/\s*\(\d+\s*(?:yrs?|years?|mos?\.?|months?)\)\s*$/i, '').trim());
    }
    return names.length > 0 ? names.join(', ') : null;
}

// ── Children's privacy (chunk 2, 2026-11-30) ─────────────────────
// Before a caregiver accepts, no surface shows a child's NAME —
// only how many children there are and their ages ("1 child ·
// age 2", "2 children · ages 2 and 4"). Ages are job-fit
// information; names are not, and they unlock with everything else
// when the caregiver accepts (the care page, the kids rows). This
// derives the ages-only line from the need's captured display
// string ("Kit, 2, Sam, 4" / "Kit, 8 mo") — the names are parsed
// out, never rendered. The family's own surfaces keep the full
// display line.
export function childrenAgesOnly(need: { children_display?: string | null; notes_for_caregiver?: string | null } | null | undefined, lang: Lang = 'en'): string | null {
    const display = childrenDisplay(need);
    if (!display) return null;
    const ages: string[] = [];
    let count = 0;
    // The community/invite RPCs already reduce the line server-side
    // (children_ages_only: "1 child · age 3", "2 children · ages 2
    // and 4") — names never leave the server. Re-parsing that as a
    // name list counted it as one nameless child and dropped the
    // ages (Dec 10 golden path), so recognize it and re-render it
    // in the viewer's language instead.
    const server = /^(\d+)\s+(?:child|children)(?:\s*·\s*ages?\s+(.+))?$/.exec(display);
    if (server) {
        count = Number(server[1]);
        for (const a of (server[2] || '').split(/,|\s+and\s+/).map(s => s.trim()).filter(Boolean)) {
            ages.push(lang === 'es' && /mo/i.test(a) ? `${a.replace(/\D/g, '')} meses` : a);
        }
    }
    const parts = server ? [] : display.split(',').map(s => s.trim()).filter(Boolean);
    for (const p of parts) {
        if (/^\d+\s*(?:mo|mos|yr|yrs|year|years)?\.?$/i.test(p)) {
            // Months stay explicit in Spanish ("8 meses") — a bare
            // number beside "edad" would read as years.
            if (lang === 'es' && /mo/i.test(p)) {
                ages.push(`${p.replace(/\D/g, '')} meses`);
            } else {
                ages.push(p.replace(/\s*(yr|yrs|year|years)\.?$/i, '').trim());
            }
        } else if (!/^\(.*\)$/.test(p)) {
            count += 1;
        }
    }
    if (count === 0) return null;
    if (lang === 'es') {
        const ageList = ages.length === 0
            ? ''
            : ages.length === 1
                ? ` · edad ${ages[0]}`
                : ` · edades ${ages.slice(0, -1).join(', ')} y ${ages[ages.length - 1]}`;
        return `${count} ${count === 1 ? 'niño' : 'niños'}${ageList}`;
    }
    const ageList = ages.length === 0
        ? ''
        : ages.length === 1
            ? ` · age ${ages[0]}`
            : ` · ages ${ages.slice(0, -1).join(', ')} and ${ages[ages.length - 1]}`;
    return `${count} ${count === 1 ? 'child' : 'children'}${ageList}`;
}

// The money line for a need (chunk 2): the hourly rate and the
// overnight fee are SEPARATE facts and read together —
// "$25/hr + $100/night". An open-rate need (the caregiver proposes)
// says so instead of showing a number the family never set.
export function combinedRateText(need: {
    hourly_rate?: number | string | null;
    overnight?: boolean | null;
    overnight_rate?: number | string | null;
    rate_mode?: string | null;
} | null | undefined, lang: Lang = 'en'): string | null {
    if (!need) return null;
    const parts: string[] = [];
    const hourly = rateText(need.hourly_rate);
    if (hourly) parts.push(hourly);
    if (need.overnight) {
        const on = need.overnight_rate != null && need.overnight_rate !== ''
            ? Number(need.overnight_rate)
            : NaN;
        if (isFinite(on) && on > 0) parts.push(`$${Number.isInteger(on) ? on : on.toFixed(2)}/${lang === 'es' ? 'noche' : 'night'}`);
    }
    if (parts.length > 0) return parts.join(' + ');
    if ((need.rate_mode || '') === 'open') return lang === 'es' ? 'Tarifa abierta: la cuidadora propone' : 'Rate open — caregiver proposes';
    return null;
}

export function sitStatusLabel(status: string | null, lang: Lang = 'en'): string {
    if (lang === 'es') {
        switch (status) {
            case 'in_progress': return 'En curso';
            case 'completed': return 'Completado';
            case 'cancelled': return 'Cancelado';
            default: return 'Confirmado';
        }
    }
    switch (status) {
        case 'in_progress': return 'In progress';
        case 'completed': return 'Completed';
        case 'cancelled': return 'Cancelled';
        default: return 'Confirmed';
    }
}

// "Sun, Nov 29 • 12:15 PM – 4:45 PM"
export function describeSitWhen(sit: { sit_date?: string | null; start_time?: string | null; end_time?: string | null }, lang: Lang = 'en'): string {
    const date = formatDateShort(sit.sit_date ?? null, lang);
    const times = sit.start_time && sit.end_time
        ? `${formatTime12(sit.start_time)} – ${formatTime12(sit.end_time)}`
        : '';
    return [date, times].filter(Boolean).join(' • ');
}

// ============================================================
// Human labels for care needs (display only — stored values
// never change). ONE mapping, used by every surface, so a need
// reads identically to the family, the sitter and a friend.
// Raw enum words ('temporary', 'regular', 'occasional', slugs
// like 'trusted-babysitter') must never reach the screen.
// ============================================================

const CARE_TYPE_LABELS: Record<string, string> = {
    'trusted-babysitter': 'Trusted babysitter',
    'trusted_babysitter': 'Trusted babysitter',
    'mothers-helper': "Mother's helper",
    'mothers_helper': "Mother's helper",
    'au_pair': 'Au pair',
    'aupair': 'Au pair',
    'au-pair': 'Au pair',
    'overnight': 'Overnight care',
    'nanny-share': 'Nanny share',
    'nanny_share': 'Nanny share',
    'backup-care': 'Backup care',
    'backup_care': 'Backup care',
    'after-school': 'After-school care',
    'after_school': 'After-school care',
    'date-night': 'Date night sitter',
    'date_night': 'Date night sitter',
    'occasional': 'Babysitter',
    'full-time': 'Full-time care',
    'full_time': 'Full-time care',
    'part-time': 'Part-time care',
    'part_time': 'Part-time care',
    'part-time-nanny': 'Part-time nanny',
    'household-help': 'Household help',
    'co-share': 'Nanny share',
    'nanny': 'Nanny',
    'carpool': 'Carpool help',
    'babysitter': 'Babysitter',
    'tutoring': 'Tutoring',
    'pet-care': 'Pet care',
    'travel': 'Travel help',
};

// Spanish forms for the same slugs (Build #9). Only the kinds a
// sitter meets on the job surfaces are carried; an unmapped slug
// falls back to the English label rather than a raw slug.
const CARE_TYPE_LABELS_ES: Record<string, string> = {
    'trusted-babysitter': 'Niñera de confianza',
    'trusted_babysitter': 'Niñera de confianza',
    'mothers-helper': 'Ayudante de mamá',
    'mothers_helper': 'Ayudante de mamá',
    'au_pair': 'Au pair',
    'aupair': 'Au pair',
    'au-pair': 'Au pair',
    'overnight': 'Cuidado nocturno',
    'nanny-share': 'Niñera compartida',
    'nanny_share': 'Niñera compartida',
    'co-share': 'Niñera compartida',
    'backup-care': 'Cuidado de respaldo',
    'backup_care': 'Cuidado de respaldo',
    'after-school': 'Cuidado después de la escuela',
    'after_school': 'Cuidado después de la escuela',
    'date-night': 'Niñera para una salida',
    'date_night': 'Niñera para una salida',
    'occasional': 'Niñera',
    'full-time': 'Cuidado de tiempo completo',
    'full_time': 'Cuidado de tiempo completo',
    'part-time': 'Cuidado de medio tiempo',
    'part_time': 'Cuidado de medio tiempo',
    'part-time-nanny': 'Niñera de medio tiempo',
    'household-help': 'Ayuda en el hogar',
    'nanny': 'Niñera',
    'babysitter': 'Niñera',
};

export function careTypeLabel(slug: string | null | undefined, lang: Lang = 'en'): string {
    if (!slug) return lang === 'es' ? 'Cuidado de niños' : 'Childcare';
    const key = slug.trim().toLowerCase();
    if (lang === 'es' && CARE_TYPE_LABELS_ES[key]) return CARE_TYPE_LABELS_ES[key];
    if (CARE_TYPE_LABELS[key]) return CARE_TYPE_LABELS[key];
    // Last-resort humanize: never show a raw slug with hyphens/underscores.
    const words = key.replace(/[-_]+/g, ' ').trim();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Childcare';
}

// Article form for prose like "Looking for a trusted babysitter".
const CARE_TYPE_PHRASES: Record<string, string> = {
    'trusted-babysitter': 'a trusted babysitter',
    'mothers-helper': "a mother's helper",
    'nanny-share': 'a nanny share',
    'backup-care': 'backup care',
    'after-school': 'after-school care',
    'date-night': 'a date night sitter',
    'date_night': 'a date night sitter',
    'occasional': 'a babysitter',
    'full-time': 'full-time care',
    'part-time': 'part-time care',
    'part-time-nanny': 'a part-time nanny',
    'household-help': 'household help',
    'nanny': 'a nanny',
    'carpool': 'carpool help',
};

export function careTypePhrase(slug: string | null | undefined): string {
    if (!slug) return 'childcare';
    const key = slug.trim().toLowerCase();
    if (CARE_TYPE_PHRASES[key]) return CARE_TYPE_PHRASES[key];
    return careTypeLabel(slug).toLowerCase();
}

// Short badge word for a need's duration_type — human, never the enum.
// A date-range need reads as its actual dates ("Nov 29 – Dec 3"), not
// a category word; the dates win whenever they are known.
export function durationBadgeLabel(
    durationType: string | null | undefined,
    startDate?: string | null,
    endDate?: string | null,
    lang: Lang = 'en',
): string {
    switch ((durationType || '').toLowerCase()) {
        case 'one-time': return lang === 'es' ? 'Una vez' : 'One-time';
        case 'temporary':
        case 'short-term': {
            const start = formatDateBare(startDate ?? null, lang);
            const end = formatDateBare(endDate ?? null, lang);
            if (start && end && endDate !== startDate) return `${start} – ${end}`;
            if (start) return start;
            return lang === 'es' ? 'Temporal' : 'Short-term';
        }
        case 'regular':
        case 'ongoing': return lang === 'es' ? 'Recurrente' : 'Recurring';
        case 'backup': return lang === 'es' ? 'Cuidado de respaldo' : 'Backup care';
        default: return lang === 'es' ? 'Una vez' : 'One-time';
    }
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function dayIndex(name: string): number {
    const n = name.trim().toLowerCase();
    return DAY_NAMES.findIndex(d => d.toLowerCase() === n || d.toLowerCase().slice(0, 3) === n.slice(0, 3));
}

function formatDateBare(iso: string | null, lang: Lang = 'en'): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric' });
}

// The human schedule for a care need — leads with the schedule itself,
// never a category word:
//   one-time  → "Sun, Nov 29 • 12:15 PM – 4:45 PM"
//   temporary → "Nov 29 – Dec 3 • 12:15 PM – 4:45 PM"
//   regular   → "Weekly · Sundays • 12:15 PM – 4:45 PM"
export function describeNeedSchedule(need: {
    duration_type?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    days_needed?: string[] | null;
    start_time?: string | null;
    end_time?: string | null;
    cadence?: string | null;
    recur_count?: number | null;
}, lang: Lang = 'en'): string {
    const times = need.start_time && need.end_time
        ? `${formatTime12(need.start_time)} – ${formatTime12(need.end_time)}`
        : need.start_time
            ? formatTime12(need.start_time)
            : '';
    const type = (need.duration_type || 'one-time').toLowerCase();
    const es = lang === 'es';

    if (type === 'regular' || type === 'ongoing') {
        const days = (need.days_needed || [])
            .map(d => {
                const idx = dayIndex(d);
                if (idx < 0) return null;
                if (es) return DAY_NAMES_ES[idx].endsWith('s') ? DAY_NAMES_ES[idx] : `${DAY_NAMES_ES[idx]}s`;
                return `${DAY_NAMES[idx]}s`;
            })
            .filter(Boolean) as string[];
        // The stored cadence (round 3) is honored: monthly reads as
        // "Monthly · on the 29th", every-2-weeks as "Every 2 weeks ·
        // Sundays"; legacy rows without a cadence stay "Weekly · …".
        const cadence = (need.cadence || '').toLowerCase();
        let dayPart: string;
        if (cadence === 'monthly' && need.start_date) {
            const dom = Number(need.start_date.split('-')[2]) || 1;
            dayPart = es ? `Mensual · el día ${dom}` : `Monthly · on the ${dom}${ordinalSuffix(dom)}`;
        } else if (cadence === 'biweekly') {
            dayPart = es
                ? (days.length > 0 ? `Cada 2 semanas · ${days.join(', ')}` : 'Cada 2 semanas')
                : (days.length > 0 ? `Every 2 weeks · ${days.join(', ')}` : 'Every 2 weeks');
        } else {
            dayPart = es
                ? (days.length > 0 ? `Semanal · ${days.join(', ')}` : 'Semanal')
                : (days.length > 0 ? `Weekly · ${days.join(', ')}` : 'Weekly');
        }
        const tail = need.recur_count
            ? (es ? `${need.recur_count} veces` : `${need.recur_count} times`)
            : need.end_date
                ? (es ? `hasta el ${formatDateBare(need.end_date, lang)}` : `until ${formatDateBare(need.end_date)}`)
                : '';
        return [dayPart, tail, times].filter(Boolean).join(' • ');
    }
    if ((type === 'temporary' || type === 'short-term') && need.start_date && need.end_date && need.end_date !== need.start_date) {
        const range = `${formatDateBare(need.start_date, lang)} – ${formatDateBare(need.end_date, lang)}`;
        return [range, times].filter(Boolean).join(' • ');
    }
    const date = formatDateShort(need.start_date ?? null, lang);
    return [date, times].filter(Boolean).join(' • ');
}

// The request kind (round-2 taxonomy): 'babysitter' for short-term,
// 'nanny' for longer-term. New requests store it in care_needs.kind;
// legacy rows fall back to their care_type through the same label map
// ('occasional' reads as "Babysitter"). "Mother's helper" is a modifier,
// never a kind.
export function kindLabel(need: { kind?: string | null; care_type?: string | null }, lang: Lang = 'en'): string {
    if (need.kind === 'nanny') return lang === 'es' ? 'Niñera' : 'Nanny';
    if (need.kind === 'au_pair') return 'Au pair';
    if (need.kind === 'babysitter') return lang === 'es' ? 'Niñera' : 'Babysitter';
    return careTypeLabel(need.care_type, lang);
}

// The parent's own label for the request ("Date night", "Elf concert"),
// or null when they didn't set one. Leads on cards and the job detail.
export function needTitle(need: { title?: string | null }): string | null {
    const t = (need.title || '').trim();
    return t ? t : null;
}

// "$25/hr" for a stored hourly rate, or null.
export function rateText(rate: number | string | null | undefined): string | null {
    if (rate === null || rate === undefined || rate === '') return null;
    const n = Number(rate);
    if (!isFinite(n) || n <= 0) return null;
    return `$${Number.isInteger(n) ? n : n.toFixed(2)}/hr`;
}

// ── Rate basis (Build #3, gap G-G) ─────────────────────────────────
// A sitter's rate always renders WITH the basis she stated for it —
// how many children the rate covers (caregiver_profiles.
// rate_basis_children, set by the sitter herself in Settings). The
// picker offers 1 / 2 / 3+, stored as 1 / 2 / 3. An unstated basis
// renders NO annotation (the rate-basis pilot's rule): a basis is
// the sitter's own statement, never an assumption, so nothing here
// ever invents one — and a family's budget never carries one.
export function rateBasisSuffix(basisChildren: number | string | null | undefined, lang: Lang = 'en'): string | null {
    if (basisChildren === null || basisChildren === undefined || basisChildren === '') return null;
    const n = Number(basisChildren);
    if (!isFinite(n) || n < 1) return null;
    if (lang === 'es') {
        if (n === 1) return ' · para 1 niño';
        if (n === 2) return ' · para 2 niños';
        return ' · para 3+ niños';
    }
    if (n === 1) return ' · for 1 child';
    if (n === 2) return ' · for 2 children';
    return ' · for 3+ children';
}

/** "$25/hr · for 1 child" — a sitter's rate with her stated basis,
 *  or the bare "$25/hr" when she hasn't stated one. Null when there
 *  is no usable rate at all. */
export function rateWithBasisText(
    rate: number | string | null | undefined,
    basisChildren: number | string | null | undefined,
    lang: Lang = 'en',
): string | null {
    const base = rateText(rate);
    if (!base) return null;
    return base + (rateBasisSuffix(basisChildren, lang) || '');
}

// --- Booking money math (Build #2 story pass) -----------------------
// ONE source for the rate × hours = total line, shared by the family
// send screen (PlanSit) and the caregiver accept screen (JobDetail)
// so the two sides of a booking always read the same numbers.

export function moneyText(n: number): string {
    return `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

/** Session length in hours from "HH:MM" start/end; null when the
 *  pair is missing or runs under an hour (the editor's own rule). */
export function sessionHours(startTime?: string | null, endTime?: string | null): number | null {
    if (!startTime || !endTime) return null;
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    if ([sh, sm, eh, em].some((v) => !isFinite(v))) return null;
    const mins = (eh * 60 + em) - (sh * 60 + sm);
    if (mins < 60) return null;
    return mins / 60;
}

export function hoursText(hours: number, lang: Lang = 'en'): string {
    const h = Number.isInteger(hours) ? String(hours) : String(Math.round(hours * 100) / 100);
    if (lang === 'es') return `${h} hora${hours === 1 ? '' : 's'}`;
    return `${h} hour${hours === 1 ? '' : 's'}`;
}

/** "$30/hr × 4.5 hours = $135" — plus the overnight fee folded in
 *  when one applies ("… + $100 overnight fee = $235"). When the
 *  rate is a sitter's own and she has stated its basis, the basis
 *  rides on the rate segment ("$30/hr · for 1 child × 4.5 hours =
 *  $135") — callers pass basisChildren only for a sitter-sourced
 *  rate, never for a family's budget. Null when there is no usable
 *  rate or no complete time pair. */
export function bookingTotalText(opts: {
    rate?: number | string | null;
    startTime?: string | null;
    endTime?: string | null;
    overnightRate?: number | string | null;
    basisChildren?: number | string | null;
    lang?: Lang;
}): string | null {
    const rate = opts.rate != null && opts.rate !== '' ? Number(opts.rate) : NaN;
    if (!isFinite(rate) || rate <= 0) return null;
    const hours = sessionHours(opts.startTime, opts.endTime);
    if (hours === null) return null;
    const base = rate * hours;
    const lang = opts.lang || 'en';
    let text = `${rateWithBasisText(rate, opts.basisChildren, lang)} × ${hoursText(hours, lang)} = ${moneyText(base)}`;
    const on = opts.overnightRate != null && opts.overnightRate !== '' ? Number(opts.overnightRate) : NaN;
    if (isFinite(on) && on > 0) {
        text += lang === 'es'
            ? ` + ${moneyText(on)} tarifa por noche = ${moneyText(base + on)}`
            : ` + ${moneyText(on)} overnight fee = ${moneyText(base + on)}`;
    }
    return text;
}

// Language names in Spanish (Build #9) — the languages a sitter
// speaks are stored in English ("Spanish", "Tagalog"); a Spanish
// surface names them in Spanish, lowercase as Spanish writes them.
const LANGUAGE_NAMES_ES: Record<string, string> = {
    'spanish': 'español',
    'english': 'inglés',
    'french': 'francés',
    'mandarin': 'mandarín',
    'mandarin chinese': 'mandarín',
    'cantonese': 'cantonés',
    'korean': 'coreano',
    'tagalog': 'tagalo',
    'vietnamese': 'vietnamita',
    'portuguese': 'portugués',
    'german': 'alemán',
    'italian': 'italiano',
    'japanese': 'japonés',
    'hindi': 'hindi',
    'arabic': 'árabe',
    'russian': 'ruso',
    'asl': 'lengua de señas',
    'american sign language': 'lengua de señas',
    'sign language': 'lengua de señas',
};

// "Spanish, English" from a languages array (readable, capitalized).
export function languagesText(languages: string[] | null | undefined, lang: Lang = 'en'): string {
    const langs = (languages || []).map(l => (l || '').trim()).filter(Boolean);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const l of langs) {
        const display = lang === 'es'
            ? (LANGUAGE_NAMES_ES[l.toLowerCase()] || l)
            : (l.charAt(0).toUpperCase() + l.slice(1));
        if (!seen.has(display.toLowerCase())) { seen.add(display.toLowerCase()); out.push(display); }
    }
    return out.join(', ');
}

// "Speaks Spanish, English" — or '' when nothing is set.
export function speaksText(languages: string[] | null | undefined, lang: Lang = 'en'): string {
    const t = languagesText(languages, lang);
    if (!t) return '';
    return lang === 'es' ? `Habla ${t}` : `Speaks ${t}`;
}


// ── Round-3 helpers ──────────────────────────────────────────────────

export function ordinalSuffix(n: number): string {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
}

// Nap codes → human: "1_nap" → "1 nap", "2_naps" → "2 naps",
// "no_nap" → "No nap". Unknown codes get their underscores spaced.
export function napLabel(code: string | null | undefined, lang: Lang = 'en'): string {
    if (!code) return '';
    const key = code.trim().toLowerCase();
    if (key === '1_nap') return lang === 'es' ? '1 siesta' : '1 nap';
    if (key === '2_naps') return lang === 'es' ? '2 siestas' : '2 naps';
    if (key === 'no_nap' || key === 'no_naps') return lang === 'es' ? 'Sin siesta' : 'No nap';
    const spaced = key.replace(/_/g, ' ').trim();
    return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : '';
}

// Weight bands render with units: "15-30" → "15–30 lbs".
// The open-ended bands read as words, not fragments: "under-10"
// → "Under 10 lbs" (the old code produced "under–10 lbs").
export function weightLabel(range: string | null | undefined): string {
    if (!range) return '';
    const t = range.trim();
    if (!t) return '';
    if (/lb/i.test(t)) return t;
    const under = /^under-(\d+)$/i.exec(t);
    if (under) return `Under ${under[1]} lbs`;
    const over = /^over-(\d+)$/i.exec(t);
    if (over) return `Over ${over[1]} lbs`;
    return `${t.replace(/\s*-\s*/, '–')} lbs`;
}

// Age for display: months ONLY under 12 months ("8 months old"),
// otherwise whole years ("2 years old", "1 year old"). Computed from
// the birthday so it never goes stale the way a stored string does.
export function ageLabelFromKid(kid: { birthday?: string | null }): string | null {
    if (!kid.birthday) return null;
    const birth = new Date(`${kid.birthday}T12:00:00`);
    if (Number.isNaN(birth.getTime())) return null;
    const now = new Date();
    let months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
    if (now.getDate() < birth.getDate()) months -= 1;
    if (months < 0) return null;
    if (months < 12) return months === 1 ? '1 month old' : `${months} months old`;
    const years = Math.floor(months / 12);
    return years === 1 ? '1 year old' : `${years} years old`;
}

// "Leaving the house" — the family brief's outing scope (round 3).
export const LEAVING_HOUSE_OPTIONS: { value: string; label: string }[] = [
    { value: 'stay_home', label: 'Stay home' },
    { value: 'walks_nearby', label: 'Walks nearby' },
    { value: 'park_beach', label: 'Park or beach' },
    { value: 'driving_ok', label: 'Driving OK' },
];

export function leavingHouseLabel(value: string | null | undefined): string {
    if (!value) return '';
    const found = LEAVING_HOUSE_OPTIONS.find(o => o.value === value);
    return found ? found.label : '';
}

// Kind chip tones (round 3): Babysitter green, Nanny coral with dark
// green text, Mother's helper warm neutral. Au pair (build #49) takes
// the solid mint. 'overnight' keeps the warm tone for legacy rows —
// from build #49 overnight is a modifier flag, not a kind.
export function kindChipStyle(kind: string | null | undefined): { background: string; color: string } {
    const key = (kind || '').toLowerCase();
    if (key === 'nanny') return { background: '#F8C3B3', color: '#17573F' };
    if (key === 'au_pair' || key === 'aupair' || key === 'au-pair') return { background: '#8BD7C7', color: '#17573F' };
    if (key === 'mothers_helper' || key === 'mothers-helper' || key === 'overnight') return { background: '#F9E3D2', color: '#17573F' };
    // Travel (chunk 2): the gold tint — the one warm accent beyond
    // the core palette, from the gold pear. Blue and purple stay
    // off-palette, permanently.
    if (key === 'travel') return { background: '#F7E3AC', color: '#17573F' };
    return { background: '#e8f5f0', color: '#17573F' };
}

// Selected-state tones for the ONE unified kind picker in the care-need
// editor (2026-12-06 dedupe): the everyday kinds keep the legacy
// sub-picker's tones — babysitting the pale green, nanny the coral,
// live-in nanny the solid mint the au pair card used (live-in is its
// successor in the taxonomy) — and the specialty kinds share the warm
// neutral, so the smaller specialty section reads as one group.
export function serviceKindChipStyle(kind: string | null | undefined): { background: string; color: string } {
    const key = (kind || '').toLowerCase();
    if (key === 'nanny') return { background: '#F8C3B3', color: '#17573F' };
    if (key === 'live_in_nanny') return { background: '#8BD7C7', color: '#17573F' };
    if (key === 'birth_doula' || key === 'postpartum_doula' || key === 'night_nurse' || key === 'pet_care') {
        return { background: '#F9E3D2', color: '#17573F' };
    }
    return { background: '#e8f5f0', color: '#17573F' };
}

// "$100 for the night" — the overnight modifier's flat rate (build
// #49), or null when no flat rate was suggested.
export function overnightRateText(rate: number | string | null | undefined): string | null {
    if (rate === null || rate === undefined || rate === '') return null;
    const n = Number(rate);
    if (!isFinite(n) || n <= 0) return null;
    return `$${Number.isInteger(n) ? n : n.toFixed(2)} for the night`;
}

// Community radius by kind (build #49) — the client mirror of the
// database's community_radius_miles_for(), used only for copy. The
// RPCs enforce the real gate server-side.
export function communityRadiusMiles(kind: string | null | undefined): number | null {
    const key = (kind || '').toLowerCase();
    if (key === 'au_pair' || key === 'aupair' || key === 'au-pair') return null; // no practical radius
    if (key === 'nanny') return 20;
    return 10;
}

// The radius in words for posting copy: "within about 10 miles", or
// the au-pair phrasing when distance is not the gate.
export function communityRadiusWords(kind: string | null | undefined): string {
    const miles = communityRadiusMiles(kind);
    if (miles === null) return 'wherever they live — live-in care is matched on fit, not distance';
    return `within about ${miles} miles`;
}

// First child named on a need ("Kit" from "Kit, 2" / "Kit (2 yrs)").
// Falls back to the "Children: ..." line in the notes for needs whose
// captured children_display is NULL — otherwise the heading degrades
// to the bare kind word.
export function firstChildName(need: { children_display?: string | null; notes_for_caregiver?: string | null }): string | null {
    const fromDisplay = (need.children_display || '').split(',')[0]?.trim();
    const fromNotes = (childrenFromNotes(need.notes_for_caregiver ?? null) || '').split(',')[0]?.trim();
    const display = fromDisplay || fromNotes;
    if (!display) return null;
    const name = display.replace(/\s*\(.*\)\s*$/, '').trim().split(/\s+/)[0];
    return name || null;
}

// Card/detail heading: the family's title, else "Babysitter for Kit",
// else the kind alone. Never the bare schedule.
export function jobHeading(need: {
    title?: string | null;
    name?: string | null;
    kind?: string | null;
    care_type?: string | null;
    children_display?: string | null;
    notes_for_caregiver?: string | null;
}, lang: Lang = 'en'): string {
    // A family's own title is their words — never translated.
    const title = (need.title || need.name || '').trim();
    if (title) return title;
    const child = firstChildName(need);
    const kind = kindLabel(need, lang);
    return child ? `${kind} ${lang === 'es' ? 'para' : 'for'} ${child}` : kind;
}

// ── Add to calendar (.ics) ───────────────────────────────────────────

function icsStamp(date: string, time: string): string {
    const d = date.replace(/-/g, '');
    const t = `${time.slice(0, 5).replace(':', '')}00`;
    return `${d}T${t}`;
}

function icsEscape(text: string): string {
    return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function buildIcs(opts: {
    uid?: string;
    title: string;
    date: string; // YYYY-MM-DD
    startTime: string; // HH:MM
    endTime: string; // HH:MM
    location?: string | null;
    description?: string | null;
}): string {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Opeari//Care//EN',
        'BEGIN:VEVENT',
        `UID:${opts.uid ? `${opts.uid}@opeari.com` : `${Date.now()}-${Math.random().toString(36).slice(2)}@opeari.com`}`,
        `DTSTAMP:${icsStamp(new Date().toISOString().slice(0, 10), new Date().toTimeString().slice(0, 5))}`,
        `DTSTART:${icsStamp(opts.date, opts.startTime)}`,
        `DTEND:${icsStamp(opts.date, opts.endTime)}`,
        `SUMMARY:${icsEscape(opts.title)}`,
    ];
    if (opts.location) lines.push(`LOCATION:${icsEscape(opts.location)}`);
    if (opts.description) lines.push(`DESCRIPTION:${icsEscape(opts.description)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
}

export function downloadIcs(filename: string, ics: string): void {
    if (typeof document === 'undefined') return;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
