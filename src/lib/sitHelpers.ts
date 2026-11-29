// Shared helpers for the v1 sit flow.
//
// One copy of these, used by the parent home, the sitter home and the sit
// page, so a sit reads the same way on every surface. The facts always come
// from the sits row (the single source of truth once a sit is confirmed);
// these helpers only turn them into words.

export function formatTime12(time: string | null): string {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatDateShort(iso: string | null): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatDateLong(iso: string | null): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// "Carrie G." — first name + last initial, the way names appear until
// two members are connected.
export function memberLabel(m: { first_name?: string | null; last_name?: string | null } | null | undefined): string {
    if (!m) return 'A member';
    const first = (m.first_name || '').trim();
    const initial = (m.last_name || '').trim().charAt(0);
    if (first && initial) return `${first} ${initial}.`;
    return first || 'A member';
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

export function sitStatusLabel(status: string | null): string {
    switch (status) {
        case 'in_progress': return 'In progress';
        case 'completed': return 'Completed';
        case 'cancelled': return 'Cancelled';
        default: return 'Confirmed';
    }
}

// "Sun, Nov 29 • 12:15 PM – 4:45 PM"
export function describeSitWhen(sit: { sit_date?: string | null; start_time?: string | null; end_time?: string | null }): string {
    const date = formatDateShort(sit.sit_date ?? null);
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

export function careTypeLabel(slug: string | null | undefined): string {
    if (!slug) return 'Childcare';
    const key = slug.trim().toLowerCase();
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
export function durationBadgeLabel(durationType: string | null | undefined): string {
    switch ((durationType || '').toLowerCase()) {
        case 'one-time': return 'One-time';
        case 'temporary':
        case 'short-term': return 'Short-term';
        case 'regular':
        case 'ongoing': return 'Weekly';
        case 'backup': return 'Backup care';
        default: return 'One-time';
    }
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function dayIndex(name: string): number {
    const n = name.trim().toLowerCase();
    return DAY_NAMES.findIndex(d => d.toLowerCase() === n || d.toLowerCase().slice(0, 3) === n.slice(0, 3));
}

function formatDateBare(iso: string | null): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
}): string {
    const times = need.start_time && need.end_time
        ? `${formatTime12(need.start_time)} – ${formatTime12(need.end_time)}`
        : need.start_time
            ? formatTime12(need.start_time)
            : '';
    const type = (need.duration_type || 'one-time').toLowerCase();

    if (type === 'regular' || type === 'ongoing') {
        const days = (need.days_needed || [])
            .map(d => {
                const idx = dayIndex(d);
                return idx >= 0 ? `${DAY_NAMES[idx]}s` : null;
            })
            .filter(Boolean) as string[];
        const dayPart = days.length > 0 ? `Weekly · ${days.join(', ')}` : 'Weekly';
        return [dayPart, times].filter(Boolean).join(' • ');
    }
    if ((type === 'temporary' || type === 'short-term') && need.start_date && need.end_date && need.end_date !== need.start_date) {
        const range = `${formatDateBare(need.start_date)} – ${formatDateBare(need.end_date)}`;
        return [range, times].filter(Boolean).join(' • ');
    }
    const date = formatDateShort(need.start_date ?? null);
    return [date, times].filter(Boolean).join(' • ');
}

// The request kind (round-2 taxonomy): 'babysitter' for short-term,
// 'nanny' for longer-term. New requests store it in care_needs.kind;
// legacy rows fall back to their care_type through the same label map
// ('occasional' reads as "Babysitter"). "Mother's helper" is a modifier,
// never a kind.
export function kindLabel(need: { kind?: string | null; care_type?: string | null }): string {
    if (need.kind === 'nanny') return 'Nanny';
    if (need.kind === 'babysitter') return 'Babysitter';
    return careTypeLabel(need.care_type);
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

// "Spanish, English" from a languages array (readable, capitalized).
export function languagesText(languages: string[] | null | undefined): string {
    const langs = (languages || []).map(l => (l || '').trim()).filter(Boolean);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const l of langs) {
        const cap = l.charAt(0).toUpperCase() + l.slice(1);
        if (!seen.has(cap.toLowerCase())) { seen.add(cap.toLowerCase()); out.push(cap); }
    }
    return out.join(', ');
}

// "Speaks Spanish, English" — or '' when nothing is set.
export function speaksText(languages: string[] | null | undefined): string {
    const t = languagesText(languages);
    return t ? `Speaks ${t}` : '';
}

