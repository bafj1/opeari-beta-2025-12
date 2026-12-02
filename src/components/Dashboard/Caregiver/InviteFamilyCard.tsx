import { useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { strings } from '../../../lib/i18n';
import type { Lang } from '../../../lib/sitHelpers';

// ── Invite a family you've cared for (Batch 3) ─────────────────────
// The supply-side door, in the sitter's own home: she names a family
// she has cared for, and the invitation becomes a waitlist row
// through invite_family_as_sitter — the RPC stamps HER as the
// referrer server-side, flags the row as a sitter invitation, and
// dedupes against members and the pending list. The family joins
// the SAME personal review as every arrival; nothing here approves
// anyone, and the copy says so. When the family is approved, the
// approval stamps the invitation onto their member row and their
// home asks them to endorse her (EndorsementPromptCard) — the loop
// this card opens is closed there, not here.

const primaryButton: React.CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 12.5, fontWeight: 700, padding: '10px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};
const ghostButton: React.CSSProperties = {
    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
    fontSize: 12.5, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};
const inputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box', fontSize: 13.5, color: '#2F3E34',
    border: '1.5px solid #8BD7C7', borderRadius: 12, padding: '10px 12px',
    fontFamily: 'Inter, sans-serif', background: '#FFFAF5',
};
const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: 12, fontWeight: 700, color: '#1E6B4E',
    margin: '0 0 5px', fontFamily: 'Inter, sans-serif',
};

type Outcome = 'idle' | 'success' | 'already_member' | 'already_waitlisted' | 'invalid' | 'failed';

export default function InviteFamilyCard({ lang = 'en' }: { lang?: Lang }) {
    const S = strings(lang).inviteFamily;
    const [open, setOpen] = useState(false);
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [email, setEmail] = useState('');
    const [zip, setZip] = useState('');
    const [busy, setBusy] = useState(false);
    const [outcome, setOutcome] = useState<Outcome>('idle');

    const submit = async () => {
        if (busy) return;
        setBusy(true);
        setOutcome('idle');
        try {
            const { data, error } = await supabase.rpc('invite_family_as_sitter', {
                p_first_name: firstName.trim(),
                p_last_name: lastName.trim(),
                p_email: email.trim(),
                p_zip_code: zip.trim(),
            });
            if (error) throw error;
            const result = (data || {}) as { ok?: boolean; reason?: string };
            if (result.ok) {
                setOutcome('success');
                setFirstName(''); setLastName(''); setEmail(''); setZip('');
                setOpen(false);
            } else if (result.reason === 'already_member') {
                setOutcome('already_member');
            } else if (result.reason === 'already_waitlisted') {
                setOutcome('already_waitlisted');
            } else if (result.reason === 'invalid_email') {
                setOutcome('invalid');
            } else {
                setOutcome('failed');
            }
        } catch {
            setOutcome('failed');
        }
        setBusy(false);
    };

    const note = outcome === 'success' ? S.success
        : outcome === 'already_member' ? S.alreadyMember
        : outcome === 'already_waitlisted' ? S.alreadyWaitlisted
        : outcome === 'invalid' ? S.invalid
        : outcome === 'failed' ? S.failed
        : null;
    const noteIsError = outcome === 'invalid' || outcome === 'failed';

    return (
        <section
            aria-label={S.cardTitle}
            style={{
                background: '#fff', borderRadius: 20, border: '1px solid #8BD7C7',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 20,
                fontFamily: 'Inter, sans-serif',
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                {S.cardTitle}
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                {S.intro}
            </p>

            {!open && (
                <button type="button" onClick={() => { setOpen(true); setOutcome('idle'); }} style={primaryButton}>
                    {S.inviteButton}
                </button>
            )}

            {open && (
                <div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                        <div>
                            <label style={labelStyle} htmlFor="invite-first-name">{S.firstName}</label>
                            <input id="invite-first-name" style={inputStyle} value={firstName}
                                onChange={e => setFirstName(e.target.value)} autoComplete="off" />
                        </div>
                        <div>
                            <label style={labelStyle} htmlFor="invite-last-name">{S.lastName}</label>
                            <input id="invite-last-name" style={inputStyle} value={lastName}
                                onChange={e => setLastName(e.target.value)} autoComplete="off" />
                        </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
                        <div>
                            <label style={labelStyle} htmlFor="invite-email">{S.email}</label>
                            <input id="invite-email" style={inputStyle} value={email} type="email"
                                onChange={e => setEmail(e.target.value)} autoComplete="off" />
                        </div>
                        <div>
                            <label style={labelStyle} htmlFor="invite-zip">{S.zip}</label>
                            <input id="invite-zip" style={inputStyle} value={zip} inputMode="numeric"
                                onChange={e => setZip(e.target.value)} autoComplete="off" />
                        </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button type="button" onClick={submit} disabled={busy}
                            style={{ ...primaryButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                            {busy ? S.sending : S.send}
                        </button>
                        <button type="button" onClick={() => { setOpen(false); setOutcome('idle'); }} disabled={busy} style={ghostButton}>
                            {S.cancel}
                        </button>
                    </div>
                </div>
            )}

            {note && (
                <p role={noteIsError ? 'alert' : undefined}
                    style={{ fontSize: 12.5, color: noteIsError ? '#B3261E' : '#1E6B4E', lineHeight: 1.55, margin: '12px 0 0' }}>
                    {note}
                </p>
            )}
        </section>
    );
}
