import React from 'react';

/**
 * Compact 12-hour time picker (round 3): hour select (1–12) + minute
 * select (00/15/30/45) + an AM/PM segmented toggle, sized to content —
 * replaces the old selects whose options were full strings like
 * "12:30 PM" (they stretched the form and read terribly on a phone).
 * Value in/out is 'HH:MM' 24-hour, matching care_needs.start_time /
 * end_time storage.
 */
interface TimePickerProps {
    id?: string;
    label?: string;
    className?: string;
    value: string; // 'HH:MM' 24h
    onChange: (value: string) => void;
}

const MINUTES = ['00', '15', '30', '45'];

function parse(value: string): { hour12: number; minute: string; meridiem: 'AM' | 'PM' } {
    const [hRaw, mRaw] = (value || '09:00').split(':');
    let h = parseInt(hRaw || '9', 10);
    if (Number.isNaN(h)) h = 9;
    const m = parseInt(mRaw || '0', 10);
    const minute = MINUTES.includes(String(m).padStart(2, '0'))
        ? String(m).padStart(2, '0')
        : String(Math.round(m / 15) * 15 % 60).padStart(2, '0');
    const meridiem: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    return { hour12, minute, meridiem };
}

function to24(hour12: number, minute: string, meridiem: 'AM' | 'PM'): string {
    let h = hour12 % 12;
    if (meridiem === 'PM') h += 12;
    return `${String(h).padStart(2, '0')}:${minute}`;
}

const selectStyle: React.CSSProperties = {
    padding: '9px 6px',
    borderRadius: 10,
    border: '1px solid #E8DDD3',
    fontSize: 15,
    color: '#234434',
    background: '#fff',
    width: 'auto',
};

const TimePicker: React.FC<TimePickerProps> = ({ id, label, className, value, onChange }) => {
    const { hour12, minute, meridiem } = parse(value);
    // Batch 2: an EMPTY value renders empty — the rebook form
    // leaves the time blank for the parent to pick fresh, and a
    // picker that quietly displays 9:00 AM would be lying. No
    // existing flow passes '' (every draft defaults a time), so
    // this state is reachable only where a form asks for it.
    const isEmpty = value === '';
    return (
        <div className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {label && (
                <span style={{ fontSize: 13, fontWeight: 600, color: '#546E5C', marginRight: 2 }}>{label}</span>
            )}
            <select
                id={id}
                aria-label="Hour"
                value={isEmpty ? '' : hour12}
                onChange={(e) => onChange(to24(parseInt(e.target.value, 10), minute, meridiem))}
                style={selectStyle}
            >
                {isEmpty && <option value="" disabled>–</option>}
                {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                    <option key={h} value={h}>{h}</option>
                ))}
            </select>
            <span aria-hidden="true" style={{ color: '#8a9a90', fontWeight: 700 }}>:</span>
            <select
                aria-label="Minutes"
                value={isEmpty ? '' : minute}
                onChange={(e) => onChange(to24(hour12, e.target.value, meridiem))}
                style={selectStyle}
            >
                {isEmpty && <option value="" disabled>––</option>}
                {MINUTES.map((m) => (
                    <option key={m} value={m}>{m}</option>
                ))}
            </select>
            <div
                role="group"
                aria-label="AM or PM"
                style={{
                    display: 'inline-flex',
                    border: '1px solid #E8DDD3',
                    borderRadius: 10,
                    overflow: 'hidden',
                }}
            >
                {(['AM', 'PM'] as const).map((ap) => {
                    const active = !isEmpty && meridiem === ap;
                    return (
                        <button
                            key={ap}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onChange(to24(hour12, minute, ap))}
                            style={{
                                padding: '9px 12px',
                                fontSize: 14,
                                fontWeight: 700,
                                border: 'none',
                                cursor: 'pointer',
                                background: active ? '#1E6B4E' : '#fff',
                                color: active ? '#FFFAF5' : '#5b6f63',
                            }}
                        >
                            {ap}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

export { TimePicker };
export default TimePicker;
