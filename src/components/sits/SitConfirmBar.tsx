import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { Lang } from '../../lib/sitHelpers';
import { strings } from '../../lib/i18n';

/**
 * "Still good?" confirmations (round 3, P1.11). True push scheduling
 * isn't available, so this is check-on-open: when either side opens a
 * surface showing a confirmed booking inside the 48h window before its
 * start, a reminder notification is generated for the OTHER side (once
 * per side, deduped by an existing reminder for this booking), and the
 * bar lets each side confirm ("I'm still good"). Status reads
 * "Confirmed by both" or "Waiting on [first name]".
 *
 * KNOWN DEAD (Dec 10 verifier, NOT fixed in that batch): the
 * reminder notification below never sends — type 'care_update'
 * is not in notifications_type_check, its dedupe selects the
 * other person's own-only-RLS rows, and its tomorrow/two-days
 * wording is wrong for parts of the window. The bar UI itself
 * may appear; fixing the reminder needs all three together
 * with copy review. Do not naively fix the type alone.
 *
 * Confirmations write through the confirm_care RPC because sits UPDATE
 * RLS is caregiver-only — the family side cannot update the row
 * directly.
 */
export interface ConfirmableSit {
    id: string;
    status: string;
    sit_date?: string | null;
    start_time?: string | null;
    arrived_at?: string | null;
    family_member_id: string;
    caregiver_member_id: string;
    co_parent_member_id?: string | null;
    family_confirmed_at?: string | null;
    caregiver_confirmed_at?: string | null;
}

// The booking's start as a Date. sits stores the day in sit_date
// (there is no scheduled_date column — reading one made this an
// Invalid Date, so arrival never opened and the still-good window
// never matched; Dec 10 golden path). sit_date + start_time are
// local wall time as stored, the same reading every other care
// surface uses (SitPage's scheduledStart, bookedEndMs) — no zone
// conversion here, so no shift is introduced. Null when the row
// carries no usable date.
export function careStartDate(sit: { sit_date?: string | null; start_time?: string | null }): Date | null {
    if (!sit.sit_date) return null;
    const dt = new Date(`${String(sit.sit_date).slice(0, 10)}T${(sit.start_time || '09:00').slice(0, 5)}:00`);
    return isNaN(dt.getTime()) ? null : dt;
}

interface SitConfirmBarProps {
    sit: ConfirmableSit;
    myId: string;
    otherFirstName?: string;
    onChanged?: () => void;
    // Build #9: renders in the viewer's language when a localized
    // surface (caregiver home, care page) passes it.
    lang?: Lang;
    // Build #10: a co-parent whose access level on the booking's
    // request is below 'full' cannot confirm for the family — the
    // confirm_care RPC would silently no-op. The bar then shows the
    // status and says whose tap it is, instead of offering a button
    // that does nothing.
    familyConfirmBlocked?: boolean;
}

const WINDOW_START_MS = 48 * 60 * 60 * 1000;
const WINDOW_END_MS = 60 * 60 * 1000;

const SitConfirmBar: React.FC<SitConfirmBarProps> = ({ sit, myId, otherFirstName, onChanged, lang = 'en', familyConfirmBlocked = false }) => {
    const S = strings(lang).confirmBar;
    const [optimisticMine, setOptimisticMine] = useState(false);
    const [busy, setBusy] = useState(false);
    const remindedRef = useRef(false);

    const startAt = careStartDate(sit);
    const now = Date.now();
    const inWindow = !!startAt && startAt.getTime() - now <= WINDOW_START_MS && startAt.getTime() + WINDOW_END_MS >= now;
    const eligible = (sit.status === 'confirmed' || sit.status === 'in_progress') && !sit.arrived_at;

    const iAmFamily = sit.family_member_id === myId || sit.co_parent_member_id === myId;
    const myConfirmedAt = (iAmFamily ? sit.family_confirmed_at : sit.caregiver_confirmed_at) || (optimisticMine ? 'optimistic' : null);
    const otherConfirmedAt = iAmFamily ? sit.caregiver_confirmed_at : sit.family_confirmed_at;
    const otherId = iAmFamily ? sit.caregiver_member_id : sit.family_member_id;
    const otherName = (otherFirstName || 'them').split(/\s+/)[0];

    // Generate the other side's reminder once, when this side opens the
    // booking inside the window and hasn't confirmed yet.
    useEffect(() => {
        if (!eligible || !inWindow || !startAt || myConfirmedAt || remindedRef.current) return;
        remindedRef.current = true;
        (async () => {
            const { data: existing } = await supabase
                .from('notifications')
                .select('id')
                .eq('user_id', otherId)
                .eq('link', `/sits/${sit.id}`)
                .ilike('title', 'Still good%')
                .limit(1);
            if (existing && existing.length > 0) return;
            const when = startAt.getTime() - Date.now() <= 24 * 60 * 60 * 1000 ? 'tomorrow' : 'in two days';
            await supabase.from('notifications').insert({
                user_id: otherId,
                type: 'care_update',
                title: `Still good for ${when}?`,
                body: `Your care ${when} is coming up — open it to confirm you're still good.`,
                from_user_id: myId,
                link: `/sits/${sit.id}`,
            });
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [eligible, inWindow, myConfirmedAt, sit.id, otherId]);

    if (!eligible || !inWindow) return null;

    const confirm = async () => {
        setBusy(true);
        const { error } = await supabase.rpc('confirm_care', { p_sit_id: sit.id });
        if (!error) {
            setOptimisticMine(true);
            onChanged?.();
        }
        setBusy(false);
    };

    const barStyle: React.CSSProperties = {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
        background: '#FFF7EC',
        border: '1px solid #F3DFC2',
        borderRadius: 14,
        padding: '12px 14px',
        margin: '14px 0',
    };

    if (myConfirmedAt && otherConfirmedAt) {
        return (
            <div style={barStyle} role="status">
                <span style={{ fontWeight: 700, color: '#1E6B4E', fontSize: 14.5 }}>{S.confirmedByBoth}</span>
                <span style={{ fontSize: 13, color: '#5b6f63' }}>{S.bothStillGood}</span>
            </div>
        );
    }

    if (myConfirmedAt) {
        return (
            <div style={barStyle} role="status">
                <span style={{ fontWeight: 700, color: '#1E6B4E', fontSize: 14.5 }}>{S.youConfirmed}</span>
                <span style={{ fontSize: 13, color: '#5b6f63' }}>{S.waitingOn} {otherName}.</span>
            </div>
        );
    }

    if (iAmFamily && familyConfirmBlocked) {
        return (
            <div style={barStyle} role="status">
                <span style={{ fontSize: 14.5, color: '#234434' }}>
                    <strong>{S.stillGoodQuestion}</strong>
                    {otherConfirmedAt ? ` ${otherName} ${S.hasConfirmed}` : ''}
                </span>
                <span style={{ fontSize: 13, color: '#5b6f63' }}>{S.blockedNote}</span>
            </div>
        );
    }

    return (
        <div style={barStyle}>
            <span style={{ fontSize: 14.5, color: '#234434' }}>
                <strong>{S.stillGoodQuestion}</strong>
                {otherConfirmedAt ? ` ${otherName} ${S.hasConfirmed}` : ''}
            </span>
            <button
                type="button"
                onClick={confirm}
                disabled={busy}
                style={{
                    background: '#1E6B4E',
                    color: '#FFFAF5',
                    border: 'none',
                    borderRadius: 999,
                    padding: '9px 18px',
                    fontWeight: 700,
                    fontSize: 14,
                    cursor: busy ? 'wait' : 'pointer',
                }}
            >
                {busy ? S.confirming : S.imStillGood}
            </button>
        </div>
    );
};

export default SitConfirmBar;
