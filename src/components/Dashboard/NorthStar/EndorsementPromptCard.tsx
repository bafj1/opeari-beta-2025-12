import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../../lib/supabase';
import { strings, useLang } from '../../../lib/i18n';

// ── Endorse the sitter who invited you (Batch 3) ───────────────────
// The closing half of the sitter-invites-family loop. A family who
// arrived through a sitter's invitation carries
// members.invited_by_member_id (stamped at approval); their home
// asks ONCE whether they'd like to endorse her. The endorsement
// itself is the platform's existing one — this card only walks
// them to the sitter's profile with the form open
// (/member/<id>?endorse=1), where the approval-created connection
// lets it open. "Not now" stamps endorsement_prompt_dismissed_at
// and the prompt never returns; a family who has already endorsed
// her never sees it either.
//
// Guarded like every post-chain read: until the batch-3 migration
// lands, the columns do not exist, the select errors, and the card
// renders nothing.

interface PromptState {
    sitterId: string;
    sitterFirstName: string;
}

export default function EndorsementPromptCard({ memberId }: { memberId: string | null | undefined }) {
    const lang = useLang();
    const S = strings(lang).endorsePrompt;
    const navigate = useNavigate();
    const [state, setState] = useState<PromptState | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [gone, setGone] = useState(false);

    useEffect(() => {
        if (!memberId) return;
        let active = true;
        (async () => {
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('invited_by_member_id, endorsement_prompt_dismissed_at')
                    .eq('id', memberId)
                    .maybeSingle();
                if (!active || error || !data) return;
                const sitterId = (data as any).invited_by_member_id as string | null;
                if (!sitterId || (data as any).endorsement_prompt_dismissed_at) return;

                // Already endorsed her? Then the loop is closed and
                // there is nothing to ask.
                const { data: existing } = await supabase
                    .from('endorsements')
                    .select('id')
                    .eq('endorser_id', memberId)
                    .eq('recipient_id', sitterId)
                    .limit(1);
                if (!active || (existing && existing.length > 0)) return;

                // Her name, the preview way: first name + last
                // initial until connected — and this family IS
                // connected (approval created the connection), so
                // the first name is what the card speaks with.
                const { data: preview } = await supabase
                    .from('members_preview')
                    .select('first_name')
                    .eq('id', sitterId)
                    .maybeSingle();
                if (!active) return;
                setState({ sitterId, sitterFirstName: (preview as any)?.first_name || '' });
            } catch { /* guarded — see header */ }
        })();
        return () => { active = false; };
    }, [memberId]);

    if (!memberId || !state || gone || !state.sitterFirstName) return null;

    const dismiss = async () => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        const { error } = await supabase
            .from('members')
            .update({ endorsement_prompt_dismissed_at: new Date().toISOString() })
            .eq('id', memberId);
        setBusy(false);
        if (error) { setFailed(true); return; }
        setGone(true);
    };

    const name = state.sitterFirstName;

    return (
        <section
            aria-label={S.title.replace('{name}', name)}
            style={{
                background: '#fff', borderRadius: 20, border: '1px solid #8BD7C7',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 20,
                fontFamily: 'Inter, sans-serif',
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                {S.title.replace('{name}', name)}
            </h2>
            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 14px' }}>
                {S.body.replace('{name}', name)}
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                    type="button"
                    onClick={() => navigate(`/member/${state.sitterId}?endorse=1`)}
                    style={{
                        background: '#1E6B4E', color: '#fff', border: 'none',
                        fontSize: 12.5, fontWeight: 700, padding: '10px 18px', borderRadius: 50,
                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                    }}
                >
                    {S.endorseButton.replace('{name}', name)}
                </button>
                <button
                    type="button"
                    onClick={dismiss}
                    disabled={busy}
                    style={{
                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                        fontSize: 12.5, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                        cursor: busy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                        opacity: busy ? 0.6 : 1,
                    }}
                >
                    {S.notNow}
                </button>
            </div>
            {failed && (
                <p role="alert" style={{ fontSize: 12, color: '#B3261E', margin: '10px 0 0' }}>{S.failed}</p>
            )}
        </section>
    );
}
