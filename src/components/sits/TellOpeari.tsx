import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { strings } from '../../lib/i18n';
import type { Lang } from '../../lib/sitHelpers';

// ── Tell Opeari (Round 6, fix 4; Round 7 mirror) ────────────────────
// A private line to the Opeari team about a booking — Bambino's
// shape: private, company-reviewed, never a public score, and
// never, in any form, shown to the other side. Two doors per seat,
// one inbox per seat:
//   • the sitter's (submit_sitter_report → sitter_reports), and
//   • the family's (submit_family_report → family_reports, the
//     Round 7 mirror — family seat or co-parent; the sitter has
//     no read path to it at all).
// Doors: source 'end_of_care' (the block under the reflection on a
// completed booking, labeled with the other side's first name:
// "[Name] never sees this") and source 'contact' (the standing
// Contact Opeari door in the booking's Manage row, for mid-booking
// problems that can't wait for the end of care).
// "I need support from Opeari" is a distinct toggle, not a reason:
// it fires the concierge alert (in-app + email) on top of the
// report, and the operator reaches out to the reporter directly.

const REASONS = ['went_fine', 'felt_off', 'felt_unsafe', 'house_or_payment', 'other'] as const;
type ReportReason = (typeof REASONS)[number];

interface TellOpeariProps {
    sitId: string;
    counterpartFirstName: string;
    source: 'end_of_care' | 'contact';
    lang?: Lang;
    variant?: 'sitter' | 'family';
}

export default function TellOpeari({ sitId, counterpartFirstName, source, lang = 'en', variant = 'sitter' }: TellOpeariProps) {
    const isFamilyVariant = variant === 'family';
    const S = strings(lang).carePage;
    const [reason, setReason] = useState<ReportReason | null>(null);
    const [note, setNote] = useState('');
    const [needsSupport, setNeedsSupport] = useState(false);
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState(false);
    // null = form; otherwise what the sitter already sent (this
    // session, or an earlier end-of-care report read back through
    // my_sitter_report — her own words are the only ones the RPC
    // will ever hand this seat).
    const [sent, setSent] = useState<{ support: boolean } | null>(null);
    const [alreadySent, setAlreadySent] = useState<{ support: boolean } | null>(null);

    useEffect(() => {
        if (source !== 'end_of_care') return;
        let active = true;
        (async () => {
            try {
                const { data, error } = await supabase.rpc(isFamilyVariant ? 'my_family_report' : 'my_sitter_report', { p_sit_id: sitId });
                if (!active || error || !data) return;
                setAlreadySent({ support: !!(data as any).needs_support });
            } catch { /* guarded: an un-migrated database simply shows the form */ }
        })();
        return () => { active = false; };
    }, [sitId, source, isFamilyVariant]);

    const reasonLabel = (r: ReportReason): string => {
        switch (r) {
            case 'went_fine': return S.reportFine;
            case 'felt_off': return S.reportOff;
            case 'felt_unsafe': return isFamilyVariant ? S.famReportUnsafe : S.reportUnsafe;
            case 'house_or_payment': return isFamilyVariant ? S.famReportCarePayment : S.reportHousePayment;
            default: return S.reportOther;
        }
    };

    const submit = async () => {
        if (!reason || sending) return;
        setSending(true);
        setFailed(false);
        const { error } = await supabase.rpc(isFamilyVariant ? 'submit_family_report' : 'submit_sitter_report', {
            p_sit_id: sitId,
            p_reason: reason,
            p_note: note.trim() || null,
            p_needs_support: needsSupport,
            p_source: source,
        });
        setSending(false);
        if (error) {
            console.error('Error sending sitter report:', error);
            setFailed(true);
            return;
        }
        setSent({ support: needsSupport });
    };

    const shown = sent ?? alreadySent;
    if (shown) {
        return (
            <section
                aria-label={S.contactOpeari}
                style={{
                    background: '#F7FCF9', border: '1.5px solid #8BD7C7', borderRadius: 16,
                    padding: '14px 16px', fontFamily: 'Inter, sans-serif',
                }}
            >
                <p style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                    <strong style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E' }}>
                        {source === 'end_of_care' ? S.reportAlreadySent : S.reportSent}
                    </strong>
                    {shown.support && (
                        <span style={{ display: 'block', marginTop: 4 }}>{S.reportAlreadySupport}</span>
                    )}
                </p>
            </section>
        );
    }

    return (
        <section
            aria-label={S.contactOpeari}
            style={{
                background: '#F7FCF9', border: '1.5px solid #8BD7C7', borderRadius: 16,
                padding: '14px 16px', fontFamily: 'Inter, sans-serif',
            }}
        >
            <h3 style={{ fontWeight: 700, fontSize: 14.5, color: '#1E6B4E', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                {source === 'end_of_care'
                    ? <>{S.tellOpeariTitleBefore} {counterpartFirstName} {S.tellOpeariTitleAfter}</>
                    : S.contactTitle}
            </h3>
            <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: '0 0 12px' }}>
                {source === 'end_of_care' ? S.tellOpeariIntro : isFamilyVariant ? S.famContactIntro : S.contactIntro}
            </p>
            <div role="group" aria-label={S.contactOpeari} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {REASONS.map(r => (
                    <button
                        key={r}
                        type="button"
                        aria-pressed={reason === r}
                        onClick={() => setReason(r)}
                        style={{
                            background: reason === r ? '#1E6B4E' : '#fff',
                            color: reason === r ? '#fff' : '#1E6B4E',
                            border: '2px solid #8BD7C7',
                            fontSize: 12, fontWeight: 700, padding: '9px 14px', borderRadius: 50,
                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                        }}
                    >
                        {reasonLabel(r)}
                    </button>
                ))}
            </div>
            <textarea
                value={note}
                onChange={e => setNote(e.target.value)}
                rows={3}
                maxLength={2000}
                aria-label={S.reportNotePlaceholder}
                placeholder={S.reportNotePlaceholder}
                style={{
                    width: '100%', boxSizing: 'border-box',
                    border: '2px solid #8BD7C7', borderRadius: 12,
                    padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                    fontFamily: 'Inter, sans-serif', resize: 'vertical',
                    outlineColor: '#1E6B4E', background: '#fff',
                }}
            />
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 12 }}>
                <button
                    type="button"
                    role="switch"
                    aria-checked={needsSupport}
                    aria-label={S.reportSupportToggle}
                    onClick={() => setNeedsSupport(v => !v)}
                    style={{
                        position: 'relative', width: 44, height: 24, borderRadius: 12, flexShrink: 0,
                        background: needsSupport ? '#1E6B4E' : '#D8E2DC', border: 'none',
                        cursor: 'pointer', transition: 'background 0.2s', marginTop: 1,
                    }}
                >
                    <span style={{
                        position: 'absolute', top: 2, left: needsSupport ? 22 : 2,
                        width: 20, height: 20, borderRadius: '50%', background: '#fff',
                        transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                    }} />
                </button>
                <div>
                    <p style={{ fontSize: 13, fontWeight: 700, color: '#2F3E34', margin: 0 }}>{S.reportSupportToggle}</p>
                    <p style={{ fontSize: 12, color: '#546E5C', lineHeight: 1.5, margin: '2px 0 0' }}>{isFamilyVariant ? S.famReportSupportNote : S.reportSupportNote}</p>
                </div>
            </div>
            <button
                type="button"
                onClick={submit}
                disabled={sending || !reason}
                style={{
                    background: '#1E6B4E', color: '#fff', border: 'none',
                    fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                    cursor: sending ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                    marginTop: 14, opacity: sending || !reason ? 0.55 : 1,
                }}
            >
                {sending ? S.reportSending : S.reportSend}
            </button>
            {failed && (
                <p role="alert" style={{ fontSize: 12.5, color: '#B3261E', lineHeight: 1.5, margin: '10px 0 0' }}>
                    {S.reportFailed}
                </p>
            )}
        </section>
    );
}
