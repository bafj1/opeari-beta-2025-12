import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { STAR_COLOR } from '../../lib/sitHelpers';

// ── Ratings aggregate ──────────────────────────────────────────────────
// Per-session reflections stay blind until both sides are in (or 24h
// pass). An AGGREGATE is a different thing: it appears on a profile
// only once the member has 5+ completed sessions with reflections —
// enough sessions that one day can't define anyone — and it reads the
// same for families and sitters, because both sides get rated. Below
// five, profiles show nothing about scores at all. The numbers come
// from the member_rating_aggregate definer function (sits rows are
// visible to their participants only, so a plain query would read 0).

interface RatingAggregateProps {
    memberId: string;
    role?: string | null;
}

export default function RatingAggregate({ memberId, role }: RatingAggregateProps) {
    const [agg, setAgg] = useState<{
        caregiverSessions: number; caregiverAvg: number | null;
        familySessions: number; familyAvg: number | null;
    } | null>(null);

    useEffect(() => {
        let active = true;
        (async () => {
            const { data, error } = await supabase.rpc('member_rating_aggregate', { p_member_id: memberId });
            if (!active || error || !data || data.length === 0) return;
            const row = data[0];
            setAgg({
                caregiverSessions: row.caregiver_sessions ?? 0,
                caregiverAvg: row.caregiver_avg !== null && row.caregiver_avg !== undefined ? Number(row.caregiver_avg) : null,
                familySessions: row.family_sessions ?? 0,
                familyAvg: row.family_avg !== null && row.family_avg !== undefined ? Number(row.family_avg) : null,
            });
        })();
        return () => { active = false; };
    }, [memberId]);

    if (!agg) return null;

    const r = (role || '').toLowerCase();
    const lines: { avg: number; sessions: number; label: string }[] = [];
    if ((r === 'caregiver' || r === 'both') && agg.caregiverSessions >= 5 && agg.caregiverAvg !== null) {
        lines.push({ avg: agg.caregiverAvg, sessions: agg.caregiverSessions, label: 'as a sitter' });
    }
    if ((r === 'family' || r === 'parent' || r === 'both') && agg.familySessions >= 5 && agg.familyAvg !== null) {
        lines.push({ avg: agg.familyAvg, sessions: agg.familySessions, label: 'as a family' });
    }
    if (lines.length === 0) return null;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {lines.map(l => (
                <p key={l.label} style={{ fontSize: 13, color: '#546E5C', margin: 0, fontFamily: 'Inter, sans-serif', fontWeight: 600 }}>
                    <span style={{ color: STAR_COLOR, fontSize: 14 }}>★</span>{' '}
                    {l.avg.toFixed(1)} · {l.sessions} sessions{' '}
                    <span style={{ fontWeight: 400 }}>({l.label})</span>
                </p>
            ))}
        </div>
    );
}
