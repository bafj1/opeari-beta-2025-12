import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { STAR_COLOR, formatDateShort, memberLabel, sitStatusLabel } from '../../lib/sitHelpers';
import ShareCareWith from './ShareCareWith';
import { HOME_CARD, SectionHeading } from '../Dashboard/homeChrome';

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
    const [hoods, setHoods] = useState<Record<string, string>>({});
    const [myId, setMyId] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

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
                sits.flatMap(s => [s.family_member_id, s.caregiver_member_id, s.co_parent_member_id])
                    .filter((id): id is string => !!id && id !== user.id)
            ));
            // Neighborhoods keyed by the FAMILY on each booking (mine
            // included) — where the care happened is part of the record
            // and of any reference that comes from it.
            const familyIds = Array.from(new Set(
                sits.map(s => s.family_member_id).filter((id): id is string => !!id)
            ));
            const lookupIds = Array.from(new Set([...otherIds, ...familyIds]));
            if (lookupIds.length > 0) {
                const { data: members } = await supabase
                    .from('members_preview')
                    .select('id, first_name, last_initial, neighborhood')
                    .in('id', lookupIds);
                if (!active) return;
                const map: Record<string, string> = {};
                const hoodMap: Record<string, string> = {};
                (members || []).forEach(m => {
                    map[m.id] = memberLabel(m);
                    if (m.neighborhood) hoodMap[m.id] = m.neighborhood;
                });
                setNames(map);
                setHoods(hoodMap);
            }
        })();
        return () => { active = false; };
    }, [reloadKey]);

    // Loading: a neutral skeleton in the section's own shape — never
    // absence-then-pop-in (build #22).
    if (rows === null) {
        return (
            <section
                aria-busy="true"
                style={{ ...HOME_CARD }}
            >
                <div style={{ height: 16, width: 140, borderRadius: 6, background: '#EAF3EE', marginBottom: 14 }} />
                <div style={{ height: 13, width: '70%', borderRadius: 6, background: '#F1EDE6' }} />
            </section>
        );
    }
    if (rows.length === 0 && hideWhenEmpty) return null;

    // The most recent completed entry gets the trophy treatment (soft
    // peach wash, coral Completed pill, larger stars, no muting) — a
    // finished day of care reads as a moment, not a list row. Later
    // entries keep the muted history treatment. Rows are newest-first,
    // so the first completed row is the most recent one.
    const trophyIndex = rows.findIndex(s => s.status === 'completed');

    const heading = role === 'caregiver' ? "Completed care" : 'Completed care';
    const emptyText = role === 'caregiver'
        ? 'No completed care yet. When you finish a day of care, it will be saved here — your record of the care you have given.'
        : 'No completed care yet. When a day of care is finished, it will be saved here with its summary.';

    return (
        <section
            style={{ ...HOME_CARD }}
        >
            <SectionHeading>{heading}</SectionHeading>
            {rows.length > 0 && (
                <p style={{ fontSize: 12, color: '#546E5C', margin: '0 0 4px', fontFamily: 'Inter, sans-serif', lineHeight: 1.6 }}>
                    Private — only you and the people on this care can see this.
                </p>
            )}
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
                        // "How did it go" reflections render in History
                        // under the same rule as the care page: your own
                        // always; theirs once both are in, or 24h after
                        // the care ended.
                        const myStars = iAmFamily ? sit.family_stars : sit.caregiver_stars;
                        const theirStars = iAmFamily ? sit.caregiver_stars : sit.family_stars;
                        const bothIn = !!sit.family_reflection_at && !!sit.caregiver_reflection_at;
                        const endedAt = sit.ended_at || sit.updated_at;
                        const dayLater = endedAt ? Date.now() - new Date(endedAt).getTime() > 24 * 60 * 60 * 1000 : false;
                        const showTheirs = !!theirStars && (bothIn || dayLater);
                        const starRow = (n: number) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
                        const hood = sit.family_member_id ? hoods[sit.family_member_id] : null;
                        const isCompleted = sit.status === 'completed';
                        const isTrophy = i === trophyIndex;
                        return (
                            <div
                                key={sit.id}
                                style={{
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                                    padding: isTrophy ? '14px 16px' : '12px 0',
                                    borderTop: isTrophy ? 'none' : (i === 0 ? 'none' : '1px solid #E8F5F0'),
                                    fontFamily: 'Inter, sans-serif',
                                    // History reads as history: muted and
                                    // desaturated next to the strong coral
                                    // accents on upcoming care. The trophy
                                    // entry is the exception — full color
                                    // on the soft peach wash.
                                    filter: isTrophy ? undefined : 'saturate(0.55)',
                                    opacity: isTrophy ? 1 : 0.88,
                                    ...(isTrophy ? {
                                        background: 'linear-gradient(165deg, #FFF8F1 0%, #FDEFE3 100%)',
                                        borderRadius: 18,
                                        marginTop: 8,
                                        marginBottom: 4,
                                        boxShadow: '0 8px 22px rgba(30, 107, 78, 0.10)',
                                    } : {}),
                                }}
                            >
                                <div>
                                    <p style={{ fontSize: 14, color: '#2F3E34', margin: '0 0 2px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                        <strong>{otherName}</strong>
                                        {sit.children_names ? <span>· {sit.children_names}</span> : null}
                                        <span
                                            style={{
                                                display: 'inline-flex', alignItems: 'center', gap: 4,
                                                fontSize: isTrophy ? 11.5 : 11, fontWeight: 700,
                                                padding: isTrophy ? '4px 12px' : '3px 9px', borderRadius: 50,
                                                background: isTrophy ? '#F8C3B3' : '#EEF3F0',
                                                color: isTrophy ? '#17573F' : '#546E5C',
                                                fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {isCompleted && <Check style={{ width: 12, height: 12 }} />}
                                            {isCompleted ? 'Completed' : sitStatusLabel(sit.status)}
                                        </span>
                                    </p>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: 0 }}>
                                        {formatDateShort(sit.sit_date)}{hood ? ` · ${hood}` : ''}
                                    </p>
                                    {(myStars || showTheirs) && (
                                        <p style={{ fontSize: 12.5, color: '#546E5C', margin: '3px 0 0' }}>
                                            {myStars ? (
                                                <span>You: <span style={{ color: STAR_COLOR, letterSpacing: isTrophy ? 2 : 1, fontSize: isTrophy ? 15 : undefined }}>{starRow(myStars)}</span></span>
                                            ) : null}
                                            {myStars && showTheirs ? ' · ' : ''}
                                            {showTheirs ? (
                                                <span>{(otherName || 'Them').split(/\s+/)[0]}: <span style={{ color: STAR_COLOR, letterSpacing: isTrophy ? 2 : 1, fontSize: isTrophy ? 15 : undefined }}>{starRow(theirStars)}</span></span>
                                            ) : null}
                                        </p>
                                    )}
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                                    <Link
                                        to={sit.status === 'completed' ? `/sits/${sit.id}#summary` : `/sits/${sit.id}`}
                                        style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                                    >
                                        {sit.status === 'completed' ? 'View summary' : 'View care details'}
                                    </Link>
                                    {/* Batch 2: one-tap rebook — the
                                        create form pre-filled from this
                                        booking, date and time blank. */}
                                    {isCompleted && iAmFamily && sit.caregiver_member_id && (
                                        <Link
                                            to={`/plan?sitter=${sit.caregiver_member_id}&fromSit=${sit.id}`}
                                            style={{ fontSize: 13, fontWeight: 700, color: '#1E6B4E', textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                                        >
                                            Book {(otherName || '').split(/\s+/)[0] || 'them'} again
                                        </Link>
                                    )}
                                    {isCompleted && (
                                        <ShareCareWith
                                            compact
                                            sitId={sit.id}
                                            familyMemberId={sit.family_member_id}
                                            caregiverMemberId={sit.caregiver_member_id}
                                            coParentMemberId={sit.co_parent_member_id}
                                            onShared={() => setReloadKey(k => k + 1)}
                                        />
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
