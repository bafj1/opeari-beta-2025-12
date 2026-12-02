import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { Lang } from '../../lib/sitHelpers';
import { strings } from '../../lib/i18n';

/**
 * Per-session brief confirmation (walkthrough build). The standing
 * care brief a sitter works from is the LIVE family profile — so
 * before a session, the parent checks it once: "Still accurate" or
 * "Something changed". Confirming stamps the booking through the
 * confirm_care_brief RPC (the brief columns are frozen for direct
 * writes; person-matched like confirm_care — the booking parent, or
 * the co-parent at 'full'). An edit routes to the profile editor and
 * writes back to the profile, so the next session inherits it —
 * one source of truth, never re-asked per booking.
 *
 * Distinct from SitConfirmBar: that one confirms the BOOKING
 * ("I'm still good"); this one confirms the DETAILS. An unconfirmed
 * brief never blocks care — the stamp is a trust signal, and the
 * sitter's care page reads it back as one quiet line.
 */
export interface BriefConfirmableSit {
    id: string;
    status: string;
    brief_confirmed_at?: string | null;
    brief_confirmed_by?: string | null;
}

interface BriefConfirmBarProps {
    sit: BriefConfirmableSit;
    seat: 'family' | 'caregiver';
    /** Family seat: the viewer's own person-matched right to confirm
     *  (false for a below-'full' co-parent — the RPC would no-op, so
     *  the bar explains instead of offering a dead button). */
    canConfirm?: boolean;
    /** 'page' on the care page (the brief is right there); 'card'
     *  on the home's upcoming-care card (summary lines ride along). */
    variant?: 'page' | 'card';
    summaryLines?: string[];
    lang?: Lang;
    onChanged?: () => void;
}

function confirmDate(iso: string, lang: Lang): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(lang === 'es' ? 'es' : 'en-US', { month: 'short', day: 'numeric' });
}

const BriefConfirmBar: React.FC<BriefConfirmBarProps> = ({
    sit, seat, canConfirm = true, variant = 'page', summaryLines, lang = 'en', onChanged,
}) => {
    const B = strings(lang).briefConfirm;
    const [optimisticAt, setOptimisticAt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const eligible = sit.status === 'confirmed' || sit.status === 'in_progress';
    const confirmedAt = sit.brief_confirmed_at || optimisticAt;

    if (!eligible) return null;

    // The sitter's seat: one quiet line, only when the family has
    // confirmed — no fanfare, and nothing at all before they do.
    if (seat === 'caregiver') {
        if (!confirmedAt) return null;
        return (
            <p
                role="status"
                style={{
                    display: 'flex', alignItems: 'center', gap: 7,
                    fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif',
                    lineHeight: 1.5, margin: '0 0 14px',
                }}
            >
                <Check style={{ width: 14, height: 14, color: '#1E6B4E', flexShrink: 0 }} />
                {B.confirmedByFamilyBefore} {confirmDate(confirmedAt, lang)}.
            </p>
        );
    }

    // Family seat, already confirmed: the same quiet line, theirs.
    if (confirmedAt) {
        return (
            <p
                role="status"
                style={{
                    display: 'flex', alignItems: 'center', gap: 7,
                    fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif',
                    lineHeight: 1.5, margin: '14px 0 0',
                }}
            >
                <Check style={{ width: 14, height: 14, color: '#1E6B4E', flexShrink: 0 }} />
                {B.confirmedFamilyBefore} {confirmDate(confirmedAt, lang)}.
            </p>
        );
    }

    const confirm = async () => {
        setBusy(true);
        const { error } = await supabase.rpc('confirm_care_brief', { p_sit_id: sit.id });
        if (!error) {
            setOptimisticAt(new Date().toISOString());
            onChanged?.();
        }
        setBusy(false);
    };

    return (
        <div
            style={{
                background: '#F2FAF6', border: '1px solid #8BD7C7', borderRadius: 14,
                padding: '13px 15px', margin: '14px 0 0', fontFamily: 'Inter, sans-serif',
            }}
        >
            <p style={{ fontSize: 14.5, fontWeight: 700, color: '#1E6B4E', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                {B.title}
            </p>
            <p style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.55, margin: '0 0 10px' }}>
                {variant === 'page' ? B.introPage : B.introCard}
            </p>
            {summaryLines && summaryLines.length > 0 && (
                <div style={{ margin: '0 0 10px' }}>
                    {summaryLines.map((line, i) => (
                        <p key={i} style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.55, margin: '0 0 2px' }}>
                            {line}
                        </p>
                    ))}
                </div>
            )}
            {canConfirm ? (
                <>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={confirm}
                            disabled={busy}
                            style={{
                                background: '#1E6B4E', color: '#FFFAF5', border: 'none', borderRadius: 999,
                                padding: '9px 18px', fontWeight: 700, fontSize: 14,
                                cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            {busy ? B.confirming : B.stillAccurate}
                        </button>
                        <Link
                            to="/settings?tab=children"
                            style={{
                                background: '#fff', color: '#1E6B4E', border: '1.5px solid #8BD7C7', borderRadius: 999,
                                padding: '8px 16px', fontWeight: 700, fontSize: 14, textDecoration: 'none',
                                fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            {B.somethingChanged}
                        </Link>
                    </div>
                    <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.5, margin: '10px 0 0' }}>
                        {B.editHint}
                    </p>
                </>
            ) : (
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.55, margin: 0 }}>
                    {B.blockedNote}
                </p>
            )}
        </div>
    );
};

export default BriefConfirmBar;
