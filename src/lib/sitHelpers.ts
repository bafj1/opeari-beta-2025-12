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
