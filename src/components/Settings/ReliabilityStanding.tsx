import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { strings, useLang } from '../../lib/i18n';
import SettingsCard from './SettingsCard';
import { ShieldCheck } from 'lucide-react';

// ── Your reliability (reliability build) ─────────────────────────
// A member's OWN standing, from the one server path that exposes
// it (get_my_reliability — your counts and your review state,
// nothing about anyone else). Shown only when there is something
// to say: a clean record renders nothing at all, so most members
// never see this card. The copy is factual and kind — the numbers,
// the line, and what happens at the line — and it is private:
// this never appears on a profile or anywhere public.
//
// Fail-soft by design: on an un-migrated database the RPC does not
// exist, the fetch errors, and the card simply never renders.

interface ReliabilityData {
    sitter?: { cancels: number; no_shows: number; total: number; threshold: number };
    family?: { late_cancels: number; no_shows: number; total: number; threshold: number };
    sitter_state?: string;
    family_state?: string;
}

function countLine(
    before: string,
    parts: { n: number; one: string; many: string }[],
    andWord: string,
    inLast90: string,
): string {
    const named = parts
        .filter(p => p.n > 0)
        .map(p => `${p.n} ${p.n === 1 ? p.one : p.many}`);
    if (named.length === 0) return '';
    return `${before} ${named.join(` ${andWord} `)} ${inLast90}.`;
}

export default function ReliabilityStanding() {
    const { viewer } = useViewer();
    const lang = useLang();
    const R = strings(lang).reliability;
    const [data, setData] = useState<ReliabilityData | null>(null);
    const memberId = viewer?.member?.id;

    useEffect(() => {
        if (!memberId) return;
        let cancelled = false;
        (async () => {
            try {
                const { data: result, error } = await supabase.rpc('get_my_reliability');
                if (!cancelled && !error && result) setData(result as ReliabilityData);
            } catch { /* pre-migration database — the card stays hidden */ }
        })();
        return () => { cancelled = true; };
    }, [memberId]);

    if (!data) return null;

    const sitter = data.sitter;
    const family = data.family;
    const showSitter = !!sitter && (sitter.total > 0 || (data.sitter_state && data.sitter_state !== 'ok'));
    const showFamily = !!family && (family.total > 0 || (data.family_state && data.family_state !== 'ok'));
    if (!showSitter && !showFamily) return null;

    const bodyStyle: React.CSSProperties = {
        fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0,
        fontFamily: 'Inter, sans-serif',
    };

    return (
        <SettingsCard title={R.title} description={R.privateNote} icon={ShieldCheck}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {showSitter && sitter && (
                    <div>
                        <p style={bodyStyle}>
                            {countLine(R.sitterLineBefore, [
                                { n: sitter.cancels, one: R.cancellationOne, many: R.cancellationMany },
                                { n: sitter.no_shows, one: R.noShowOne, many: R.noShowMany },
                            ], R.andWord, R.inLast90)}
                        </p>
                        <p style={{ ...bodyStyle, marginTop: 4 }}>
                            {data.sitter_state === 'suspended'
                                ? R.sitterSuspended
                                : data.sitter_state === 'review'
                                    ? R.sitterReview
                                    : R.sitterLineAfter}
                        </p>
                    </div>
                )}
                {showFamily && family && (
                    <div>
                        <p style={bodyStyle}>
                            {countLine(R.familyLineBefore, [
                                { n: family.late_cancels, one: R.lateCancelOne, many: R.lateCancelMany },
                                { n: family.no_shows, one: R.noShowOne, many: R.noShowMany },
                            ], R.andWord, R.inLast90)}
                        </p>
                        <p style={{ ...bodyStyle, marginTop: 4 }}>
                            {data.family_state === 'review' ? R.familyReview : R.familyLineAfter}
                        </p>
                    </div>
                )}
            </div>
        </SettingsCard>
    );
}
