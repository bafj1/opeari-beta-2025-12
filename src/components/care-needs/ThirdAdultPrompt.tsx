import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

// ── Reachable third adult (Build #10, round 4 F4 / plan G-E) ────────
// Wave 2 built the second-emergency-contact FIELD; nothing ever
// asked for it. This is the ask, at the moment it matters — while a
// family is setting up care that takes BOTH parents out of reach:
// "if the sitter cannot reach either of you, who should they call?"
// The saved contact is the family's second emergency contact (the
// escalation rung), and it surfaces on the care page's emergency
// lines for the sitter, beside the first contact.
//
// Breada's settled completion-prompt pattern governs the shape: it
// appears at booking time, it is skippable, it never blocks the
// booking (it lives entirely outside the form's completeness), and
// anything skipped can be finished later in Settings, where the
// same fields already live (ProfilePanel). Skip lasts for this
// mount only — a family that still has no third adult hears the
// ask again on the next booking, which is the point of a prompt.
//
// Guarded like every wave-2 read: the columns arrive with the
// wave-2 migration, and until they land the read fails and the
// prompt simply never appears.

type Phase = 'loading' | 'hidden' | 'prompt' | 'editing' | 'saved';

function formatUSPhone(raw: string): string {
    const d = (raw || '').replace(/\D/g, '').slice(0, 10);
    if (d.length === 0) return '';
    if (d.length <= 3) return `(${d}`;
    if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
    return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

const cardStyle: React.CSSProperties = {
    background: '#FFFBF6',
    border: '1.5px solid #F8C3B3',
    borderRadius: 20,
    padding: '18px 20px',
    fontFamily: 'Inter, sans-serif',
};

const inputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    border: '2px solid #8BD7C7', borderRadius: 12,
    padding: '10px 12px', fontSize: 14, color: '#2F3E34',
    fontFamily: 'Inter, sans-serif', background: '#fff',
    outlineColor: '#1E6B4E',
};

const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: 12.5, fontWeight: 600, color: '#546E5C', margin: '0 0 5px',
};

export default function ThirdAdultPrompt() {
    const [phase, setPhase] = useState<Phase>('loading');
    const [name, setName] = useState('');
    const [relationship, setRelationship] = useState('');
    const [phoneDigits, setPhoneDigits] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [savedName, setSavedName] = useState('');

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (!user) { if (active) setPhase('hidden'); return; }
                const { data, error: readError } = await supabase
                    .from('members')
                    .select('emergency_contact_2_name, emergency_contact_2_phone')
                    .eq('id', user.id)
                    .maybeSingle();
                if (!active) return;
                if (readError || !data) { setPhase('hidden'); return; }
                const hasName = !!String((data as any).emergency_contact_2_name || '').trim();
                const hasPhone = !!String((data as any).emergency_contact_2_phone || '').trim();
                setPhase(hasName && hasPhone ? 'hidden' : 'prompt');
            } catch {
                if (active) setPhase('hidden');
            }
        })();
        return () => { active = false; };
    }, []);

    const save = async () => {
        if (saving) return;
        setSaving(true);
        setError(null);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('signed out');
            const { error: updateError } = await supabase
                .from('members')
                .update({
                    emergency_contact_2_name: name.trim(),
                    emergency_contact_2_phone: phoneDigits,
                    emergency_contact_2_relationship: relationship.trim() || null,
                })
                .eq('id', user.id);
            if (updateError) throw updateError;
            setSavedName(name.trim());
            setPhase('saved');
        } catch {
            setError('That could not be saved. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    if (phase === 'loading' || phase === 'hidden') return null;

    if (phase === 'saved') {
        return (
            <div style={cardStyle} role="status">
                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                    <strong style={{ color: '#1E6B4E' }}>Saved.</strong>{' '}
                    {savedName} is now in the emergency contacts for your care — the sitter will see them
                    on the care page. You can change this any time in Settings.
                </p>
            </div>
        );
    }

    if (phase === 'prompt') {
        return (
            <div style={cardStyle}>
                <h3 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                    One more person, just in case
                </h3>
                <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                    If the sitter cannot reach either parent during care, who should they call?
                    Add a nearby adult — a grandparent, a neighbor, a close friend — and they will
                    appear in the emergency contacts on the care page.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => setPhase('editing')}
                        style={{
                            background: '#1E6B4E', color: '#fff', border: 'none',
                            fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                        }}
                    >
                        Add a person
                    </button>
                    <button
                        type="button"
                        onClick={() => setPhase('hidden')}
                        style={{
                            background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                            fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                        }}
                    >
                        Skip for now
                    </button>
                </div>
                <p style={{ fontSize: 12, color: '#546E5C', lineHeight: 1.5, margin: '10px 0 0' }}>
                    You can also add this later in Settings.
                </p>
            </div>
        );
    }

    const canSave = name.trim().length > 0 && phoneDigits.length === 10;
    return (
        <div style={cardStyle}>
            <h3 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                One more person, just in case
            </h3>
            <p style={{ fontSize: 13.5, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                Someone the sitter can reach if neither parent answers.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                    <label htmlFor="third-adult-name" style={labelStyle}>Name</label>
                    <input
                        id="third-adult-name"
                        type="text"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="e.g. Grandma Rose"
                        style={inputStyle}
                    />
                </div>
                <div>
                    <label htmlFor="third-adult-relationship" style={labelStyle}>Relationship (optional)</label>
                    <input
                        id="third-adult-relationship"
                        type="text"
                        value={relationship}
                        onChange={e => setRelationship(e.target.value)}
                        placeholder="e.g. Grandmother"
                        style={inputStyle}
                    />
                </div>
                <div>
                    <label htmlFor="third-adult-phone" style={labelStyle}>Phone</label>
                    <input
                        id="third-adult-phone"
                        type="tel"
                        inputMode="tel"
                        value={formatUSPhone(phoneDigits)}
                        onChange={e => setPhoneDigits(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder="(555) 123-4567"
                        style={inputStyle}
                    />
                </div>
            </div>
            {error && (
                <p role="alert" style={{ fontSize: 13, color: '#B3261E', lineHeight: 1.5, margin: '12px 0 0' }}>{error}</p>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
                <button
                    type="button"
                    onClick={save}
                    disabled={!canSave || saving}
                    style={{
                        background: '#1E6B4E', color: '#fff', border: 'none',
                        fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                        cursor: !canSave || saving ? 'not-allowed' : 'pointer',
                        opacity: !canSave || saving ? 0.55 : 1,
                        fontFamily: 'Comfortaa, sans-serif',
                    }}
                >
                    {saving ? 'Saving…' : 'Save emergency contact'}
                </button>
                <button
                    type="button"
                    onClick={() => setPhase('prompt')}
                    disabled={saving}
                    style={{
                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                        fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                    }}
                >
                    Back
                </button>
            </div>
        </div>
    );
}
