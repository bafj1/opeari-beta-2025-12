import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { strings } from '../../lib/i18n';
import type { Lang } from '../../lib/sitHelpers';

// ── Appear in search — the opt-in prompt (Round 6, fix 8 / Q5) ──────
// Discovery defaults OFF (fix pass): the flag
// (members.privacy_appear_in_search) used to be reachable only
// through a Settings toggle most sitters never open, so "off" was
// an accident of silence rather than a choice. This prompt asks
// ONCE, in the sitter's own flow, with the plain facts — what
// families see, what they never see, and that Settings can undo
// it anytime. Either answer stamps
// members.search_prompt_answered_at and the asking never repeats;
// "Yes, show me" also sets the flag itself. Settings → Privacy
// stays the control of record: if she has already turned the flag
// on there, the prompt reads that as her answer and stays away.
//
// The read is guarded like every post-chain read in this codebase:
// until the round-6 migration lands, the answered-at column does
// not exist, the select errors, and both variants render nothing.

interface OptInState {
    flag: boolean;
    answeredAt: string | null;
    isCaregiver: boolean;
}

function useSearchOptIn(memberId: string | null | undefined) {
    const [state, setState] = useState<OptInState | null>(null);
    useEffect(() => {
        if (!memberId) return;
        let active = true;
        (async () => {
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('privacy_appear_in_search, search_prompt_answered_at, role')
                    .eq('id', memberId)
                    .maybeSingle();
                if (!active || error || !data) return;
                const role = String((data as any).role || '').toLowerCase();
                setState({
                    flag: !!(data as any).privacy_appear_in_search,
                    answeredAt: (data as any).search_prompt_answered_at ?? null,
                    isCaregiver: role === 'caregiver' || role === 'both',
                });
            } catch { /* guarded — see header */ }
        })();
        return () => { active = false; };
    }, [memberId]);
    return [state, setState] as const;
}

async function writeAnswer(memberId: string, show: boolean): Promise<boolean> {
    const patch: Record<string, unknown> = {
        search_prompt_answered_at: new Date().toISOString(),
    };
    if (show) patch.privacy_appear_in_search = true;
    const { error } = await supabase.from('members').update(patch).eq('id', memberId);
    return !error;
}

const yesButton: React.CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 12.5, fontWeight: 700, padding: '10px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};
const noButton: React.CSSProperties = {
    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
    fontSize: 12.5, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
};

// The Profile Strength checklist item: label + the plain line +
// the two answers, in place of a link row. Renders only while the
// question is genuinely open (caregiver, flag off, unanswered).
export function SearchOptInChecklist({ memberId, lang = 'en', onAnswered }: {
    memberId: string;
    lang?: Lang;
    onAnswered?: () => void;
}) {
    const S = strings(lang).searchOptIn;
    const [state, setState] = useSearchOptIn(memberId);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    if (!state || !state.isCaregiver || state.flag || state.answeredAt) return null;

    const answer = async (show: boolean) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        const ok = await writeAnswer(memberId, show);
        setBusy(false);
        if (!ok) { setFailed(true); return; }
        setState({ ...state, flag: show, answeredAt: new Date().toISOString() });
        onAnswered?.();
    };

    return (
        <div style={{ borderTop: '1px solid #E8F5F0', paddingTop: 12, marginTop: 4 }}>
            <p style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', margin: '0 0 4px', fontFamily: 'Inter, sans-serif' }}>
                {S.checklistLabel}
            </p>
            <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: '0 0 10px', fontFamily: 'Inter, sans-serif' }}>
                {S.explainer}
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => answer(true)} disabled={busy} style={{ ...yesButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {S.yesShowMe}
                </button>
                <button type="button" onClick={() => answer(false)} disabled={busy} style={{ ...noButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {S.notNow}
                </button>
            </div>
            {failed && (
                <p role="alert" style={{ fontSize: 12, color: '#B3261E', margin: '8px 0 0', fontFamily: 'Inter, sans-serif' }}>{S.failedNote}</p>
            )}
        </div>
    );
}

// The one-time card on the caregiver home, right after approval.
// Shown once: answering OR dismissing stamps the answer, and the
// card never comes back. (Dismissing is "Not now" — the checklist
// item reads the same stamp, so she is not asked twice.)
export function SearchOptInCard({ memberId, lang = 'en' }: { memberId: string | null | undefined; lang?: Lang }) {
    const S = strings(lang).searchOptIn;
    const [state, setState] = useSearchOptIn(memberId || null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    if (!memberId || !state || !state.isCaregiver || state.flag || state.answeredAt) return null;

    const answer = async (show: boolean) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        const ok = await writeAnswer(memberId, show);
        setBusy(false);
        if (!ok) { setFailed(true); return; }
        setState({ ...state, flag: show, answeredAt: new Date().toISOString() });
    };

    return (
        <section
            aria-label={S.cardTitle}
            style={{
                background: '#fff', borderRadius: 20, border: '1px solid #8BD7C7',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 20,
                fontFamily: 'Inter, sans-serif', position: 'relative',
            }}
        >
            <button
                type="button"
                onClick={() => answer(false)}
                aria-label={S.dismissAria}
                style={{
                    position: 'absolute', top: 10, right: 12, background: 'none', border: 'none',
                    fontSize: 18, lineHeight: 1, color: '#546E5C', cursor: 'pointer', padding: 4,
                }}
            >
                ×
            </button>
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif', paddingRight: 24 }}>
                {S.cardTitle}
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                {S.explainer}
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => answer(true)} disabled={busy} style={{ ...yesButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {S.yesShowMe}
                </button>
                <button type="button" onClick={() => answer(false)} disabled={busy} style={{ ...noButton, cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {S.notNow}
                </button>
            </div>
            {failed && (
                <p role="alert" style={{ fontSize: 12, color: '#B3261E', margin: '10px 0 0' }}>{S.failedNote}</p>
            )}
        </section>
    );
}
