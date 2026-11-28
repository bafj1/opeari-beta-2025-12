import { useState, useEffect, type CSSProperties } from 'react';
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

function toISODate(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
    const [kids, setKids] = useState<KidOption[]>([]);
    const [selectedKids, setSelectedKids] = useState<string[]>([]);
    const [sitters, setSitters] = useState<SitterOption[]>([]);
    const [sitterId, setSitterId] = useState('');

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

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <div style={{ maxWidth: 560, margin: '0 auto', padding: '28px 20px 60px' }}>
                <Link
                    to="/village"
                    style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}
                >
                    Back to home
                </Link>

                <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1E6B4E', margin: '16px 0 8px' }}>
                    Plan an upcoming sit
                </h1>
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 24px', fontFamily: 'Inter, sans-serif' }}>
                    Pick a date within the next 60 days, the times, who it is for, and which sitter you have in mind.
                </p>

                <form
                    onSubmit={(e) => e.preventDefault()}
                    style={{
                        background: '#fff',
                        borderRadius: 20,
                        border: '1px solid #8BD7C7',
                        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                        padding: 24,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 18,
                    }}
                >
                    <div>
                        <label htmlFor="plan-date" style={labelStyle}>Date</label>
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

                    <div style={{ display: 'flex', gap: 12 }}>
                        <div style={{ flex: 1 }}>
                            <label htmlFor="plan-start" style={labelStyle}>Start time</label>
                            <input
                                id="plan-start"
                                type="time"
                                value={startTime}
                                onChange={(e) => setStartTime(e.target.value)}
                                style={inputStyle}
                            />
                        </div>
                        <div style={{ flex: 1 }}>
                            <label htmlFor="plan-end" style={labelStyle}>End time</label>
                            <input
                                id="plan-end"
                                type="time"
                                value={endTime}
                                onChange={(e) => setEndTime(e.target.value)}
                                style={inputStyle}
                            />
                        </div>
                    </div>

                    <div>
                        <span style={labelStyle}>Which children</span>
                        {kids.length === 0 ? (
                            <p style={{ fontSize: 13, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif' }}>
                                No children on your profile yet — add them in Settings.
                            </p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                                            checked={selectedKids.includes(kid.id)}
                                            onChange={() => toggleKid(kid.id)}
                                            style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
                                        />
                                        <span
                                            aria-hidden="true"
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
                        <button
                            type="submit"
                            disabled
                            style={{
                                width: '100%',
                                background: '#1E6B4E', color: '#fff',
                                fontSize: 14, fontWeight: 700,
                                padding: '14px 28px', borderRadius: 50,
                                boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
                                border: 'none', opacity: 0.55, cursor: 'not-allowed',
                                fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            Send invite
                        </button>
                        <p style={{ fontSize: 12, color: '#546E5C', textAlign: 'center', margin: '10px 0 0', fontFamily: 'Inter, sans-serif' }}>
                            Invites turn on with the next build step.
                        </p>
                    </div>
                </form>
            </div>
        </div>
    );
}
