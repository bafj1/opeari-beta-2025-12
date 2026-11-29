import { useState, useEffect, type CSSProperties, type FormEvent } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';

interface KidOption {
    id: string;
    name: string;
}

interface SitterOption {
    id: string;
    name: string;
}

type Frequency = 'one' | 'range' | 'recurring';

const WEEKDAYS = [
    { value: 'mon', label: 'Mon', plural: 'Mondays' },
    { value: 'tue', label: 'Tue', plural: 'Tuesdays' },
    { value: 'wed', label: 'Wed', plural: 'Wednesdays' },
    { value: 'thu', label: 'Thu', plural: 'Thursdays' },
    { value: 'fri', label: 'Fri', plural: 'Fridays' },
    { value: 'sat', label: 'Sat', plural: 'Saturdays' },
    { value: 'sun', label: 'Sun', plural: 'Sundays' },
];

function toISODate(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTime12(time: string): string {
    if (!time) return '';
    const [hStr, mStr] = time.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatDateLong(iso: string): string {
    if (!iso) return '';
    const [y, mo, d] = iso.split('-').map(Number);
    const dt = new Date(y, (mo || 1) - 1, d || 1);
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const labelStyle: CSSProperties = {
    display: 'block',
    fontSize: 13,
    fontWeight: 700,
    color: '#1E6B4E',
    marginBottom: 6,
    fontFamily: 'Comfortaa, sans-serif',
};

const inputStyle: CSSProperties = {
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    padding: '12px 14px',
    borderRadius: 12,
    border: '2px solid #8BD7C7',
    fontSize: 14,
    color: '#2F3E34',
    background: '#fff',
    fontFamily: 'Inter, sans-serif',
    accentColor: '#1E6B4E',
    outlineColor: '#1E6B4E',
};

export default function PlanSit() {
    const { viewer } = useViewer();
    const memberId = viewer?.member?.id as string | undefined;

    const today = new Date();
    const maxDate = new Date();
    maxDate.setDate(maxDate.getDate() + 60);
    const minStr = toISODate(today);
    const maxStr = toISODate(maxDate);

    const [date, setDate] = useState('');
    const [startTime, setStartTime] = useState('');
    const [endTime, setEndTime] = useState('');
    const [frequency, setFrequency] = useState<Frequency>('one');
    const [endDate, setEndDate] = useState('');
    const [recurDays, setRecurDays] = useState<string[]>([]);
    const [kids, setKids] = useState<KidOption[]>([]);
    const [selectedKids, setSelectedKids] = useState<string[]>([]);
    const [sitters, setSitters] = useState<SitterOption[]>([]);
    const [sitterId, setSitterId] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [sentTo, setSentTo] = useState<string | null>(null);

    // Children come from the family's real kids records; sitters from real accepted connections.
    useEffect(() => {
        if (!memberId) return;
        let active = true;
        (async () => {
            const { data: kidRows } = await supabase
                .from('kids')
                .select('id, name')
                .eq('user_id', memberId);
            if (active && kidRows) {
                setKids(kidRows.map((k: any) => ({ id: k.id, name: k.name || 'Child' })));
            }

            const { data: conns } = await supabase
                .from('connections')
                .select('requester_id, recipient_id')
                .or(`requester_id.eq.${memberId},recipient_id.eq.${memberId}`)
                .eq('status', 'accepted');
            const otherIds = (conns || [])
                .map((c: any) => (c.requester_id === memberId ? c.recipient_id : c.requester_id))
                .filter(Boolean);
            if (active && otherIds.length > 0) {
                const { data: members } = await supabase
                    .from('members')
                    .select('id, first_name, last_name')
                    .in('id', otherIds);
                if (active && members) {
                    setSitters(
                        members.map((m: any) => ({
                            id: m.id,
                            name: `${m.first_name || ''} ${(m.last_name || '').charAt(0)}.`.trim() || 'Connection',
                        }))
                    );
                }
            }
        })();
        return () => { active = false; };
    }, [memberId]);

    const toggleKid = (id: string) => {
        setSelectedKids(prev => (prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]));
    };

    const toggleDay = (day: string) => {
        setRecurDays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]));
    };

    const canSubmit =
        !!memberId &&
        !!date &&
        !!startTime &&
        !!endTime &&
        selectedKids.length > 0 &&
        !!sitterId &&
        (frequency !== 'range' || !!endDate) &&
        (frequency !== 'recurring' || recurDays.length > 0) &&
        !submitting;

    // Sends the request: a care_needs row for this family (the schema's request
    // record) plus a notification for the chosen sitter. The notification type
    // must be 'care_need' — the only request type the notifications type check
    // allows — and its care_need_id is how the sitter's home screen finds it.
    // Children travel in notes_for_caregiver ("Children: ...") because
    // care_needs has no child column and kids rows are owner-only under RLS.
    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!canSubmit || !memberId) return;
        setSubmitting(true);
        setErrorMsg(null);

        const kidNames = kids
            .filter(k => selectedKids.includes(k.id))
            .map(k => k.name);
        const sitter = sitters.find(s => s.id === sitterId);

        const durationType =
            frequency === 'one' ? 'one-time' : frequency === 'range' ? 'temporary' : 'regular';

        const payload: Record<string, any> = {
            member_id: memberId,
            care_type: 'occasional',
            area_bucket: 'local',
            visibility: 'village_only',
            status: 'open',
            is_active: true,
            duration_type: durationType,
            start_date: date,
            end_date: frequency === 'range' ? endDate : null,
            days_needed: frequency === 'recurring' ? recurDays : [],
            start_time: `${startTime}:00`,
            end_time: `${endTime}:00`,
            notes_for_caregiver: kidNames.length > 0 ? `Children: ${kidNames.join(', ')}` : null,
        };

        const { data: need, error: needError } = await supabase
            .from('care_needs')
            .insert(payload)
            .select('id')
            .single();

        if (needError || !need) {
            console.error('Error creating childcare request:', needError);
            setErrorMsg('Your request could not be sent. Please check your connection and try again.');
            setSubmitting(false);
            return;
        }

        const times = `${formatTime12(startTime)} – ${formatTime12(endTime)}`;
        let summary: string;
        if (frequency === 'recurring') {
            const dayNames = WEEKDAYS.filter(d => recurDays.includes(d.value)).map(d => d.plural).join(', ');
            summary = `${dayNames} starting ${formatDateLong(date)}, ${times}`;
        } else if (frequency === 'range') {
            summary = `${formatDateLong(date)} – ${formatDateLong(endDate)}, ${times}`;
        } else {
            summary = `${formatDateLong(date)}, ${times}`;
        }
        const familyName =
            `${viewer?.member?.first_name || ''} ${(viewer?.member?.last_name || '').charAt(0)}`.trim() || 'A family';
        const familyLabel = viewer?.member?.last_name ? `${familyName}.` : familyName;

        const { error: notifError } = await supabase.from('notifications').insert({
            user_id: sitterId,
            type: 'care_need',
            title: 'New childcare request',
            body: `${familyLabel} asked you to sit for ${kidNames.join(', ')} — ${summary}.`,
            from_user_id: memberId,
            care_need_id: need.id,
            link: '/village',
        });

        if (notifError) {
            console.error('Error notifying sitter:', notifError);
            setErrorMsg('Your request was saved, but the sitter could not be notified. It is saved in your Care Needs list.');
            setSubmitting(false);
            return;
        }

        setSentTo(sitter ? sitter.name : 'your sitter');
        setSubmitting(false);
    };

    const resetForm = () => {
        setSentTo(null);
        setErrorMsg(null);
        setDate('');
        setEndDate('');
        setStartTime('');
        setEndTime('');
        setFrequency('one');
        setRecurDays([]);
        setSelectedKids([]);
        setSitterId('');
    };

    const frequencyOptions: { value: Frequency; label: string }[] = [
        { value: 'one', label: 'One date' },
        { value: 'range', label: 'Multiple dates' },
        { value: 'recurring', label: 'Recurring weekly' },
    ];

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Add a Childcare Need | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 560, margin: '0 auto', padding: '28px 20px 60px', boxSizing: 'border-box' }}>
                <Link
                    to="/village"
                    style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}
                >
                    Back to home
                </Link>

                <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1E6B4E', margin: '16px 0 8px' }}>
                    Upcoming childcare needs
                </h1>
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 24px', fontFamily: 'Inter, sans-serif' }}>
                    Pick a date within the next 60 days, the times, who it is for, and which sitter you have in mind.
                </p>

                {sentTo ? (
                    <div
                        style={{
                            background: '#fff',
                            borderRadius: 20,
                            border: '1px solid #8BD7C7',
                            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                            padding: 24,
                            textAlign: 'center',
                        }}
                    >
                        <div
                            style={{
                                width: 52, height: 52, borderRadius: '50%',
                                background: '#d8f5e5', margin: '0 auto 14px',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}
                        >
                            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1E6B4E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 13l4 4L19 7" />
                            </svg>
                        </div>
                        <p style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', margin: '0 0 8px' }}>
                            Request sent to {sentTo}.
                        </p>
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
                            It is on their home screen now — they can accept or decline there.
                        </p>
                        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
                            <Link
                                to="/village"
                                style={{
                                    background: '#1E6B4E', color: '#fff', textDecoration: 'none',
                                    fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Back to home
                            </Link>
                            <button
                                type="button"
                                onClick={resetForm}
                                style={{
                                    background: '#fff', color: '#1E6B4E',
                                    border: '2px solid #8BD7C7',
                                    fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Add another need
                            </button>
                        </div>
                    </div>
                ) : (
                    <form
                        onSubmit={handleSubmit}
                        style={{
                            background: '#fff',
                            borderRadius: 20,
                            border: '1px solid #8BD7C7',
                            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                            padding: 24,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 18,
                            boxSizing: 'border-box',
                        }}
                    >
                        <div>
                            <span style={labelStyle}>How often</span>
                            <div role="group" aria-label="How often" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                {frequencyOptions.map(opt => (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        aria-pressed={frequency === opt.value}
                                        onClick={() => setFrequency(opt.value)}
                                        style={{
                                            padding: '9px 16px', borderRadius: 50,
                                            fontSize: 13, fontWeight: 700, cursor: 'pointer',
                                            fontFamily: 'Comfortaa, sans-serif',
                                            border: frequency === opt.value ? '2px solid #1E6B4E' : '2px solid #8BD7C7',
                                            background: frequency === opt.value ? '#e8f5f0' : '#fff',
                                            color: '#1E6B4E',
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div style={{ display: 'flex', gap: 12 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <label htmlFor="plan-date" style={labelStyle}>
                                    {frequency === 'one' ? 'Date' : 'Start date'}
                                </label>
                                <input
                                    id="plan-date"
                                    type="date"
                                    value={date}
                                    min={minStr}
                                    max={maxStr}
                                    onChange={(e) => setDate(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                            {frequency === 'range' && (
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <label htmlFor="plan-end-date" style={labelStyle}>End date</label>
                                    <input
                                        id="plan-end-date"
                                        type="date"
                                        value={endDate}
                                        min={date || minStr}
                                        max={maxStr}
                                        onChange={(e) => setEndDate(e.target.value)}
                                        style={inputStyle}
                                    />
                                </div>
                            )}
                        </div>

                        {frequency === 'recurring' && (
                            <div>
                                <span style={labelStyle}>Which days</span>
                                <div role="group" aria-label="Which days" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                    {WEEKDAYS.map(day => (
                                        <button
                                            key={day.value}
                                            type="button"
                                            aria-pressed={recurDays.includes(day.value)}
                                            aria-label={day.plural}
                                            onClick={() => toggleDay(day.value)}
                                            style={{
                                                width: 42, height: 42, borderRadius: '50%',
                                                fontSize: 12, fontWeight: 700, cursor: 'pointer',
                                                fontFamily: 'Comfortaa, sans-serif',
                                                border: recurDays.includes(day.value) ? '2px solid #1E6B4E' : '2px solid #8BD7C7',
                                                background: recurDays.includes(day.value) ? '#1E6B4E' : '#fff',
                                                color: recurDays.includes(day.value) ? '#fff' : '#546E5C',
                                            }}
                                        >
                                            {day.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ display: 'flex', gap: 12 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <label htmlFor="plan-start" style={labelStyle}>Start time</label>
                                <input
                                    id="plan-start"
                                    type="time"
                                    step={900}
                                    value={startTime}
                                    onChange={(e) => setStartTime(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <label htmlFor="plan-end" style={labelStyle}>End time</label>
                                <input
                                    id="plan-end"
                                    type="time"
                                    step={900}
                                    value={endTime}
                                    onChange={(e) => setEndTime(e.target.value)}
                                    style={inputStyle}
                                />
                            </div>
                        </div>

                        <div>
                            <span style={labelStyle} id="plan-children-label">Which children</span>
                            {kids.length === 0 ? (
                                <p style={{ fontSize: 13, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif' }}>
                                    No children on your profile yet — add them in Settings.
                                </p>
                            ) : (
                                <div role="group" aria-labelledby="plan-children-label" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {kids.map((kid) => (
                                        <label
                                            key={kid.id}
                                            style={{
                                                display: 'flex', alignItems: 'center', gap: 10, position: 'relative',
                                                fontSize: 14, color: '#2F3E34',
                                                fontFamily: 'Inter, sans-serif', cursor: 'pointer',
                                                padding: '10px 12px', borderRadius: 12,
                                                border: selectedKids.includes(kid.id) ? '1px solid #1E6B4E' : '1px solid #8BD7C7',
                                                background: selectedKids.includes(kid.id) ? '#e8f5f0' : '#fff',
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                className="peer"
                                                checked={selectedKids.includes(kid.id)}
                                                onChange={() => toggleKid(kid.id)}
                                                style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                                            />
                                            <span
                                                aria-hidden="true"
                                                className="peer-focus-visible:outline-2 peer-focus-visible:outline-[#1E6B4E] peer-focus-visible:outline-offset-2"
                                                style={{
                                                    width: 20, height: 20, flexShrink: 0,
                                                    borderRadius: 5,
                                                    border: selectedKids.includes(kid.id) ? '1px solid #1E6B4E' : '1px solid #8BD7C7',
                                                    background: selectedKids.includes(kid.id) ? '#1E6B4E' : '#fff',
                                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                                }}
                                            >
                                                {selectedKids.includes(kid.id) && (
                                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M5 13l4 4L19 7" />
                                                    </svg>
                                                )}
                                            </span>
                                            {kid.name}
                                        </label>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div>
                            <label htmlFor="plan-sitter" style={labelStyle}>Sitter</label>
                            <select
                                id="plan-sitter"
                                value={sitterId}
                                onChange={(e) => setSitterId(e.target.value)}
                                style={inputStyle}
                            >
                                <option value="">Choose a sitter</option>
                                {sitters.map((s) => (
                                    <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                            </select>
                            {sitters.length === 0 && (
                                <p style={{ fontSize: 12, color: '#546E5C', margin: '6px 0 0', fontFamily: 'Inter, sans-serif' }}>
                                    Sitters you are connected with will appear here.
                                </p>
                            )}
                        </div>

                        <div>
                            {errorMsg && (
                                <p
                                    role="alert"
                                    style={{
                                        fontSize: 13, color: '#B3261E', lineHeight: 1.6,
                                        background: '#FDECEA', borderRadius: 12,
                                        padding: '10px 14px', margin: '0 0 12px',
                                        fontFamily: 'Inter, sans-serif',
                                    }}
                                >
                                    {errorMsg}
                                </p>
                            )}
                            <button
                                type="submit"
                                disabled={!canSubmit}
                                style={{
                                    width: '100%',
                                    background: '#1E6B4E', color: '#fff',
                                    fontSize: 14, fontWeight: 700,
                                    padding: '14px 28px', borderRadius: 50,
                                    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                    border: 'none',
                                    opacity: canSubmit ? 1 : 0.55,
                                    cursor: canSubmit ? 'pointer' : 'not-allowed',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                {submitting ? 'Sending...' : 'Send request'}
                            </button>
                            {!canSubmit && !submitting && (
                                <p style={{ fontSize: 12, color: '#546E5C', textAlign: 'center', margin: '10px 0 0', fontFamily: 'Inter, sans-serif' }}>
                                    Choose a date, the times, at least one child, and a sitter to send.
                                </p>
                            )}
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
}
