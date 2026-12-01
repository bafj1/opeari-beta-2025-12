import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { accessLevelSentence, coParentAccessOf, describeNeedSchedule, memberLabel, needTitle } from '../../lib/sitHelpers';

// ── Shared with you ────────────────────────────────────────────────────
// Requests a partner shared with this parent via "Also share with".
// While one is still waiting for its sitter, it shows here so the
// co-parent sees the plan; the whole card taps through to the full
// posting on the care-needs page (read-only for the co-parent —
// build #28). Once the sitter accepts, the sit itself appears in
// "Upcoming care" (sits carry the co-parent too). Renders nothing
// when nothing is shared.

interface SharedRow {
    need: any;
    creatorName: string;
    sitterName: string | null;
}

export default function SharedWithYou() {
    const { viewer } = useViewer();
    const myId = viewer?.member?.id as string | undefined;
    const [rows, setRows] = useState<SharedRow[]>([]);

    useEffect(() => {
        if (!myId) return;
        let cancelled = false;
        (async () => {
            const { data: needs } = await supabase
                .from('care_needs')
                .select('*')
                .eq('co_parent_member_id', myId)
                .eq('status', 'open')
                .order('start_date', { ascending: true });
            if (cancelled || !needs || needs.length === 0) return;

            const out: SharedRow[] = [];
            for (const need of needs) {
                const [{ data: creator }, { data: notifs }] = await Promise.all([
                    supabase.from('members_preview').select('first_name, last_initial').eq('id', need.member_id).single(),
                    supabase.from('notifications').select('user_id').eq('type', 'care_need').eq('care_need_id', need.id),
                ]);
                let sitterName: string | null = null;
                const sitterId = notifs && notifs.length > 0 ? notifs[0].user_id : null;
                if (sitterId) {
                    const { data: sitter } = await supabase
                        .from('members_preview')
                        .select('first_name, last_initial')
                        .eq('id', sitterId)
                        .single();
                    if (sitter) sitterName = memberLabel(sitter);
                }
                out.push({
                    need,
                    creatorName: creator ? memberLabel(creator) : 'Your partner',
                    sitterName,
                });
            }
            if (!cancelled) setRows(out);
        })();
        return () => { cancelled = true; };
    }, [myId]);

    if (rows.length === 0) return null;

    return (
        <section style={{ marginTop: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: '#1E6B4E', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif' }}>
                Shared with you
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rows.map(row => (
                    <Link
                        key={row.need.id}
                        to={`/care-needs#need-${row.need.id}`}
                        aria-label={`View the full request ${row.creatorName} shared with you`}
                        style={{
                            display: 'block', textDecoration: 'none',
                            background: '#fff', borderRadius: 20, border: '1px solid #8BD7C7',
                            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: '16px 20px',
                            fontFamily: 'Inter, sans-serif',
                        }}
                    >
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                            <strong>{row.creatorName}</strong> shared a request with you
                            {needTitle(row.need) ? <> — <strong>{needTitle(row.need)}</strong></> : null}
                            {' · '}{describeNeedSchedule(row.need)}
                            {row.sitterName ? <> — waiting for {row.sitterName} to accept</> : null}
                            . You'll get the updates here once it's confirmed.
                            {' '}For this share, {accessLevelSentence(coParentAccessOf(row.need))}.
                        </p>
                        <p style={{
                            display: 'flex', alignItems: 'center', gap: 2,
                            fontSize: 13, fontWeight: 700, color: '#1E6B4E',
                            margin: '10px 0 0', fontFamily: 'Comfortaa, sans-serif',
                        }}>
                            View the full request
                            <ChevronRight className="w-4 h-4" />
                        </p>
                    </Link>
                ))}
            </div>
        </section>
    );
}
