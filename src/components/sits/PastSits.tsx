import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { formatDateShort, memberLabel, sitStatusLabel } from '../../lib/sitHelpers';

// Past sits — the member's own record, read from the same sits rows the
// sit page uses. Completed and cancelled sits, newest first. If the other
// party has since deleted their account, their side of the sit survives
// with the name snapshot the deletion purge left ('Former member').
interface PastSitsProps {
    role: 'family' | 'caregiver';
    hideWhenEmpty?: boolean;
}

export default function PastSits({ role, hideWhenEmpty = false }: PastSitsProps) {
    const [rows, setRows] = useState<any[] | null>(null);
    const [names, setNames] = useState<Record<string, string>>({});
    const [myId, setMyId] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        (async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) { if (active) setRows([]); return; }
            setMyId(user.id);
            const { data } = await supabase
                .from('sits')
                .select('*')
                .or(`family_member_id.eq.${user.id},caregiver_member_id.eq.${user.id},co_parent_member_id.eq.${user.id}`)
                .in('status', ['completed', 'cancelled'])
                .order('sit_date', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false })
                .limit(24);
            const sits = data || [];
            if (!active) return;
            setRows(sits);

            const otherIds = Array.from(new Set(
                sits.flatMap(s => [s.family_member_id, s.caregiver_member_id])
                    .filter((id): id is string => !!id && id !== user.id)
            ));
            if (otherIds.length > 0) {
                const { data: members } = await supabase
                    .from('members')
                    .select('id, first_name, last_name')
                    .in('id', otherIds);
                if (!active) return;
                const map: Record<string, string> = {};
                (members || []).forEach(m => { map[m.id] = memberLabel(m); });
                setNames(map);
            }
        })();
        return () => { active = false; };
    }, []);

    if (rows === null) return null;
    if (rows.length === 0 && hideWhenEmpty) return null;

    const heading = role === 'caregiver' ? "Sits you've completed" : 'Past sits';
    const emptyText = role === 'caregiver'
        ? 'No completed sits yet. When you finish a sit, it will be saved here — your record of the sits you have done.'
        : 'No past sits yet. When a sit is finished, it will be saved here with its summary.';

    return (
        <section
            style={{
                background: '#fff',
                borderRadius: 20,
                border: '1px solid #8BD7C7',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)',
                padding: 24,
            }}
        >
            <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif' }}>
                {heading}
            </h2>
            {rows.length === 0 ? (
                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>
                    {emptyText}
                </p>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {rows.map((sit, i) => {
                        const iAmFamily = sit.family_member_id === myId || sit.co_parent_member_id === myId;
                        const otherId = iAmFamily ? sit.caregiver_member_id : sit.family_member_id;
                        const snapshot = iAmFamily ? sit.caregiver_display_name : sit.family_display_name;
                        const otherName = (otherId && names[otherId]) || snapshot || 'Former member';
                        return (
                            <div
                                key={sit.id}
                                style={{
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                                    padding: '12px 0',
                                    borderTop: i === 0 ? 'none' : '1px solid #E8F5F0',
                                    fontFamily: 'Inter, sans-serif',
                                }}
                            >
                                <div>
                                    <p style={{ fontSize: 14, color: '#2F3E34', margin: '0 0 2px' }}>
                                        <strong>{otherName}</strong>
                                        {sit.children_names ? ` · ${sit.children_names}` : ''}
                                    </p>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: 0 }}>
                                        {formatDateShort(sit.sit_date)} · {sitStatusLabel(sit.status)}
                                    </p>
                                </div>
                                <Link
                                    to={`/sits/${sit.id}`}
                                    style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    {sit.status === 'completed' ? 'View summary' : 'View sit'}
                                </Link>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
