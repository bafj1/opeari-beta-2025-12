import { useState, useEffect, useCallback, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import type { CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    formatDateLong, memberLabel, sitStatusLabel, describeSitWhen,
} from '../lib/sitHelpers';
import { sendCareEventEmail } from '../lib/notifications';
import InvitePrompt from '../components/common/InvitePrompt';

// ── The sit page ─────────────────────────────────────────────────────────
// One route (/sits/:id), opened by both participants. Everything on it —
// header, packet, updates feed, summary — reads from the sits row and its
// sit_updates, so the family and the sitter are always looking at the same
// facts. What differs by role is only the actions: the sitter confirms
// arrival, posts updates and writes the summary; the family reads.
//
// The packet is staged by the sit itself: a sits row only exists after the
// sitter accepted, so home details (address, emergency contact) appear here
// and nowhere earlier. Kids rows are read through RLS — the family as the
// owner, the sitter through the sit-scoped kids policy.

const UPDATE_KINDS: { value: string; label: string }[] = [
    { value: 'meal', label: 'Meal' },
    { value: 'nap', label: 'Nap' },
    { value: 'activity', label: 'Activity' },
    { value: 'photo', label: 'Photo' },
    { value: 'note', label: 'Note' },
];

const KIND_LABELS: Record<string, string> = {
    arrival: 'Arrival',
    photo: 'Photo',
    meal: 'Meal',
    nap: 'Nap',
    activity: 'Activity',
    note: 'Note',
    summary: 'Summary',
};

const MOODS = ['Great', 'Good', 'Tired', 'A little tough'];

function childAgeLabel(kid: any): string {
    if (kid.birthday) {
        const dob = new Date(`${kid.birthday}T12:00:00`);
        const now = new Date();
        let months = (now.getFullYear() - dob.getFullYear()) * 12 + (now.getMonth() - dob.getMonth());
        if (now.getDate() < dob.getDate()) months -= 1;
        if (months < 0) return '';
        if (months < 36) return `${months} months old`;
        return `${Math.floor(months / 12)} years old`;
    }
    if (kid.birth_year) {
        const years = new Date().getFullYear() - kid.birth_year;
        if (years >= 0) return `${years} years old`;
    }
    return '';
}

function formatUpdateTime(iso: string): string {
    const dt = new Date(iso);
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

const cardStyle: CSSProperties = {
    background: '#fff', borderRadius: 20,
    border: '1px solid #8BD7C7',
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 24,
};

const pillButton: CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
    fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
};

export default function SitPage() {
    const { id } = useParams<{ id: string }>();
    const { viewer } = useViewer();

    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const myId = viewer?.member?.id ?? authUserId;

    const [sit, setSit] = useState<any | null>(null);
    const [needTitleText, setNeedTitleText] = useState<string | null>(null);
    const [family, setFamily] = useState<any | null>(null);
    const [caregiver, setCaregiver] = useState<any | null>(null);
    const [kids, setKids] = useState<any[]>([]);
    const [updates, setUpdates] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);

    // Composer state (caregiver)
    const [draftKind, setDraftKind] = useState('note');
    const [draftText, setDraftText] = useState('');
    const [posting, setPosting] = useState(false);
    const [arriving, setArriving] = useState(false);

    // Summary form state (caregiver)
    const [sumDid, setSumDid] = useState('');
    const [sumFood, setSumFood] = useState('');
    const [sumNap, setSumNap] = useState('');
    const [sumMood, setSumMood] = useState('');
    const [savingSummary, setSavingSummary] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    // Photo updates: the chosen file, signed URLs for feed photos, and a
    // note shown under the composer when a photo could not be uploaded.
    const [photoFile, setPhotoFile] = useState<File | null>(null);
    const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
    const [composerNote, setComposerNote] = useState<string | null>(null);
    const photoInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        let active = true;
        (async () => {
            const { data } = await supabase.auth.getUser();
            if (active) setAuthUserId(data.user?.id ?? null);
        })();
        return () => { active = false; };
    }, []);

    const loadAll = useCallback(async () => {
        if (!id) return;
        const { data: sitRow } = await supabase
            .from('sits')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (!sitRow) {
            setNotFound(true);
            setLoading(false);
            return;
        }
        setSit(sitRow);

        if (sitRow.care_need_id) {
            const { data: needRow } = await supabase
                .from('care_needs')
                .select('title')
                .eq('id', sitRow.care_need_id)
                .maybeSingle();
            setNeedTitleText(needRow?.title?.trim() || null);
        }

        const { data: memberRows } = await supabase
            .from('members')
            .select('id, first_name, last_name, address, neighborhood, zip_code, home_type, home_notes, has_pets, pet_types, pet_notes, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship')
            .in('id', [sitRow.family_member_id, sitRow.caregiver_member_id]);
        if (memberRows) {
            setFamily(memberRows.find(m => m.id === sitRow.family_member_id) || null);
            setCaregiver(memberRows.find(m => m.id === sitRow.caregiver_member_id) || null);
        }

        const { data: kidRows } = await supabase
            .from('kids')
            .select('id, first_name, name, birthday, birth_year, allergies, allergy_notes, special_needs, favorite_foods, nap_schedule, bedtime, daily_routines, personality_notes, weight_range')
            .eq('user_id', sitRow.family_member_id)
            .order('created_at', { ascending: true });
        if (kidRows) setKids(kidRows);

        const { data: updateRows } = await supabase
            .from('sit_updates')
            .select('*')
            .eq('sit_id', id)
            .order('created_at', { ascending: true });
        if (updateRows) {
            setUpdates(updateRows);
            // photo_url holds a storage path in the private sit-photos
            // bucket — resolve short-lived signed URLs for display. Both
            // participants can create them under the bucket's policies.
            const paths = updateRows
                .map(u => u.photo_url)
                .filter((p): p is string => !!p && !p.startsWith('http'));
            if (paths.length > 0) {
                const { data: signed } = await supabase.storage
                    .from('sit-photos')
                    .createSignedUrls(paths, 3600);
                if (signed) {
                    const map: Record<string, string> = {};
                    for (const s of signed) {
                        if (s.path && s.signedUrl) map[s.path] = s.signedUrl;
                    }
                    setPhotoUrls(map);
                }
            } else {
                setPhotoUrls({});
            }
        }

        setLoading(false);
    }, [id]);

    useEffect(() => {
        loadAll();
        const onFocus = () => loadAll();
        window.addEventListener('focus', onFocus);

        // Live updates follow the pattern the dashboards already use
        // (subscription + refetch on focus).
        const channel = supabase
            .channel(`sit_page_${id}`)
            .on('postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'sit_updates', filter: `sit_id=eq.${id}` },
                () => { loadAll(); })
            .on('postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'sits', filter: `id=eq.${id}` },
                () => { loadAll(); })
            .subscribe();

        return () => {
            window.removeEventListener('focus', onFocus);
            supabase.removeChannel(channel);
        };
    }, [id, loadAll]);

    const isCaregiver = !!sit && !!myId && sit.caregiver_member_id === myId;
    const isFamily = !!sit && !!myId && sit.family_member_id === myId;
    const isCoParent = !!sit && !!myId && sit.co_parent_member_id === myId;
    const otherParty = isCaregiver ? family : caregiver;
    const otherLabel = isCaregiver ? 'Family' : 'Sitter';

    // Fan-out: sit events notify the other side — and when the sitter
    // acts, BOTH parents (creator + shared co-parent) hear about it.
    const notifyOtherSide = async (title: string, body: string) => {
        if (!sit || !myId) return;
        const recipients = isCaregiver
            ? [sit.family_member_id, sit.co_parent_member_id]
            : [sit.caregiver_member_id];
        const unique = [...new Set(recipients.filter(Boolean))] as string[];
        const targets = unique.filter(uid => uid !== myId);
        if (targets.length === 0) return;
        await supabase.from('notifications').insert(
            targets.map(uid => ({
                user_id: uid,
                type: 'village_update',
                title,
                body,
                from_user_id: myId,
                link: `/sits/${sit.id}`,
            }))
        );
    };
    // If the other party has deleted their account, their member row is
    // gone and the purge left a name snapshot on the sit ('Former member').
    const otherDisplayName = otherParty
        ? memberLabel(otherParty)
        : ((isCaregiver ? sit?.family_display_name : sit?.caregiver_display_name) || 'Former member');

    const confirmArrival = async () => {
        if (!sit || arriving) return;
        setArriving(true);
        setActionError(null);
        const now = new Date().toISOString();
        const { error } = await supabase
            .from('sits')
            .update({ arrived_at: now, status: 'in_progress', updated_at: now })
            .eq('id', sit.id);
        if (error) {
            console.error('Error confirming arrival:', error);
            setActionError('Arrival could not be confirmed. Please try again.');
            setArriving(false);
            return;
        }
        await supabase.from('sit_updates').insert({
            sit_id: sit.id,
            author_member_id: myId,
            kind: 'arrival',
            body: 'Arrived.',
        });
        await notifyOtherSide(
            'Your sitter has arrived',
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} arrived for ${sit.children_names || 'the sit'} — ${describeSitWhen(sit)}.`
        );
        setArriving(false);
        loadAll();
    };

    const postUpdate = async () => {
        if (!sit || posting) return;
        const text = draftText.trim();
        const wantsPhoto = draftKind === 'photo' && !!photoFile;
        if (!text && !wantsPhoto) return;
        setPosting(true);
        setActionError(null);
        setComposerNote(null);

        // A photo goes to the private sit-photos bucket first, under
        // {sit_id}/{filename}; the update row then stores the path.
        let photoPath: string | null = null;
        let uploadFailed = false;
        if (wantsPhoto && photoFile) {
            const safeName = photoFile.name.replace(/[^a-zA-Z0-9._-]/g, '-');
            const path = `${sit.id}/${Date.now()}-${safeName}`;
            const { error: uploadError } = await supabase.storage
                .from('sit-photos')
                .upload(path, photoFile, { contentType: photoFile.type || undefined, upsert: false });
            if (uploadError) {
                console.error('Error uploading sit photo:', uploadError);
                uploadFailed = true;
            } else {
                photoPath = path;
            }
        }

        if (uploadFailed && !text) {
            setComposerNote('That photo could not be uploaded. Please check your connection and try again.');
            setPosting(false);
            return;
        }

        const { error } = await supabase.from('sit_updates').insert({
            sit_id: sit.id,
            author_member_id: myId,
            kind: draftKind,
            body: text || null,
            photo_url: photoPath,
        });
        if (error) {
            console.error('Error posting update:', error);
            if (photoPath) {
                // Do not leave an uploaded photo with no update pointing at it.
                await supabase.storage.from('sit-photos').remove([photoPath]);
            }
            setActionError('That update could not be posted. Please try again.');
        } else {
            setDraftText('');
            setDraftKind('note');
            setPhotoFile(null);
            if (photoInputRef.current) photoInputRef.current.value = '';
            if (uploadFailed) {
                setComposerNote('Your note was posted, but the photo itself could not be uploaded. Please try the photo again.');
            }
            await notifyOtherSide(
                'New update on your sit',
                `${isCaregiver ? (caregiver ? memberLabel(caregiver) : 'Your sitter') : (family ? memberLabel(family) : 'The family')} posted an update — ${describeSitWhen(sit)}.`
            );
        }
        setPosting(false);
        loadAll();
    };

    const submitSummary = async () => {
        if (!sit || savingSummary) return;
        setSavingSummary(true);
        setActionError(null);
        const now = new Date().toISOString();
        const { error } = await supabase
            .from('sits')
            .update({
                summary_text: sumDid.trim() || null,
                meals_text: sumFood.trim() || null,
                nap_text: sumNap.trim() || null,
                mood: sumMood || null,
                status: 'completed',
                updated_at: now,
            })
            .eq('id', sit.id);
        if (error) {
            console.error('Error saving summary:', error);
            setActionError('The summary could not be saved. Please try again.');
            setSavingSummary(false);
            return;
        }
        await supabase.from('sit_updates').insert({
            sit_id: sit.id,
            author_member_id: myId,
            kind: 'summary',
            body: sumDid.trim() || 'End-of-sit summary shared.',
        });
        await notifyOtherSide(
            'The end-of-sit summary is ready',
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} shared the summary for ${sit.children_names || 'the sit'} — ${describeSitWhen(sit)}.`
        );
        // Email both parents too (care-event mail via Resend).
        const sitterName = caregiver ? memberLabel(caregiver) : 'Your sitter';
        for (const parentId of [sit.family_member_id, sit.co_parent_member_id]) {
            if (parentId && parentId !== myId) {
                sendCareEventEmail({
                    recipientId: parentId,
                    kind: 'sit_summary',
                    senderName: sitterName,
                    detailText: `${describeSitWhen(sit)}${sit.children_names ? ` — for ${sit.children_names}` : ''}.`,
                    sitId: sit.id,
                });
            }
        }
        setSavingSummary(false);
        loadAll();
    };

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <p style={{ color: '#546E5C', fontFamily: 'Inter, sans-serif', fontSize: 14 }}>Loading the sit…</p>
            </div>
        );
    }

    if (notFound || !sit) {
        return (
            <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
                <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px' }}>
                    <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>Back to home</Link>
                    <section style={{ ...cardStyle, marginTop: 16 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            This sit could not be found.
                        </p>
                    </section>
                </div>
            </div>
        );
    }

    if (myId && !isCaregiver && !isFamily && !isCoParent) {
        return (
            <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
                <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px' }}>
                    <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>Back to home</Link>
                    <section style={{ ...cardStyle, marginTop: 16 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            This sit belongs to its family and sitter.
                        </p>
                    </section>
                </div>
            </div>
        );
    }

    const hasSummary = sit.status === 'completed' || sit.summary_text || sit.meals_text || sit.nap_text || sit.mood;
    const canRunSit = isCaregiver && (sit.status === 'confirmed' || sit.status === 'in_progress');

    const packetRows: { label: string; value: string }[] = [];
    if (family?.address) {
        packetRows.push({
            label: 'Address',
            value: [family.address, family.neighborhood, family.zip_code].filter(Boolean).join(' · '),
        });
    }
    if (family?.home_notes) packetRows.push({ label: 'Home notes', value: family.home_notes });
    if (family?.has_pets) {
        packetRows.push({
            label: 'Pets',
            value: [family.pet_types, family.pet_notes].filter(Boolean).join(' — ') || 'There are pets at home.',
        });
    }
    if (family?.emergency_contact_name) {
        packetRows.push({
            label: 'Emergency contact',
            value: [family.emergency_contact_name, family.emergency_contact_phone, family.emergency_contact_relationship].filter(Boolean).join(' · '),
        });
    }

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Sit Details | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24, boxSizing: 'border-box' }}>
                <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>Back to home</Link>

                {/* ── HEADER ─────────────────────────────────────────── */}
                <section style={cardStyle}>
                    {needTitleText && (
                        <p style={{ fontSize: 13, fontWeight: 700, color: '#546E5C', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.2 }}>
                            {needTitleText}
                        </p>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: 0, lineHeight: 1.35 }}>
                            {formatDateLong(sit.sit_date)}
                        </h1>
                        <span style={{
                            background: sit.status === 'completed' ? '#e8f5f0' : '#d8f5e5', color: '#1E6B4E',
                            fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                        }}>
                            {sitStatusLabel(sit.status)}
                        </span>
                    </div>
                    <div style={{ fontFamily: 'Inter, sans-serif', marginTop: 10 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                            {describeSitWhen(sit)}
                        </p>
                        {sit.children_names && (
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                For {sit.children_names}
                            </p>
                        )}
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                            {otherLabel}: {otherDisplayName}
                        </p>
                        {sit.arrived_at && (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                Arrived {formatUpdateTime(sit.arrived_at)}
                            </p>
                        )}
                    </div>
                    {isCaregiver && sit.status === 'confirmed' && !sit.arrived_at && (
                        <button type="button" onClick={confirmArrival} disabled={arriving} style={{ ...pillButton, marginTop: 16, cursor: arriving ? 'wait' : 'pointer' }}>
                            Confirm arrival
                        </button>
                    )}
                    {actionError && (
                        <p style={{ fontSize: 13, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '12px 0 0' }}>{actionError}</p>
                    )}
                </section>

                {/* ── PACKET ─────────────────────────────────────────── */}
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Care details</h2>

                    {kids.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                            {kids.map(kid => {
                                const name = (kid.first_name || kid.name || '').trim() || 'Child';
                                const age = childAgeLabel(kid);
                                const allergies = (kid.allergies || []).filter(Boolean);
                                const rows: { label: string; value: string }[] = [];
                                if (allergies.length > 0 || kid.allergy_notes) {
                                    rows.push({ label: 'Allergies', value: [allergies.join(', '), kid.allergy_notes].filter(Boolean).join(' — ') });
                                } else {
                                    rows.push({ label: 'Allergies', value: 'No known allergies' });
                                }
                                if (kid.nap_schedule) rows.push({ label: 'Nap', value: kid.nap_schedule });
                                if (kid.favorite_foods) rows.push({ label: 'Favorite foods', value: kid.favorite_foods });
                                if (kid.daily_routines) rows.push({ label: 'Routines', value: kid.daily_routines });
                                if (kid.bedtime) rows.push({ label: 'Bedtime', value: kid.bedtime });
                                if (kid.weight_range) rows.push({ label: 'Weight', value: kid.weight_range });
                                if (kid.special_needs) rows.push({ label: 'Good to know', value: kid.special_needs });
                                if (kid.personality_notes) rows.push({ label: 'About', value: kid.personality_notes });
                                return (
                                    <div key={kid.id} style={{ fontFamily: 'Inter, sans-serif' }}>
                                        <p style={{ fontSize: 15, fontWeight: 700, color: '#2F3E34', margin: '0 0 6px' }}>
                                            {name}{age ? <span style={{ fontWeight: 400, color: '#546E5C' }}> · {age}</span> : null}
                                        </p>
                                        {rows.map(r => (
                                            <p key={r.label} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 3px' }}>
                                                <span style={{ color: '#546E5C', fontWeight: 600 }}>{r.label}: </span>{r.value}
                                            </p>
                                        ))}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {sit.children_names ? `Children: ${sit.children_names}` : 'Child details are in the family profile.'}
                        </p>
                    )}

                    {packetRows.length > 0 && (
                        <div style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            {packetRows.map(r => (
                                <p key={r.label} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 3px' }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>{r.label}: </span>{r.value}
                                </p>
                            ))}
                        </div>
                    )}
                </section>

                {/* ── UPDATES FEED ───────────────────────────────────── */}
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Sit day updates</h2>
                    {updates.length === 0 ? (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {isCaregiver
                                ? 'No updates yet. Post the first one below.'
                                : `No updates yet — ${caregiver?.first_name || 'your sitter'} will post here during the sit.`}
                        </p>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            {updates.map(u => (
                                <div key={u.id} style={{ fontFamily: 'Inter, sans-serif' }}>
                                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 3 }}>
                                        <span style={{
                                            background: '#F8C3B3', color: '#17573F',
                                            fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 50,
                                            fontFamily: 'Comfortaa, sans-serif',
                                        }}>
                                            {KIND_LABELS[u.kind] || 'Note'}
                                        </span>
                                        <span style={{ fontSize: 12, color: '#546E5C' }}>{formatUpdateTime(u.created_at)}</span>
                                    </div>
                                    {u.photo_url && (u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]) && (
                                        <img
                                            src={u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]}
                                            alt="Photo shared by the sitter during the sit"
                                            style={{ maxWidth: '100%', borderRadius: 12, marginBottom: 6 }}
                                        />
                                    )}
                                    {u.body && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{u.body}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    {canRunSit && (
                        <div style={{ marginTop: 20, borderTop: '1px solid #e8f5f0', paddingTop: 16 }}>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                {UPDATE_KINDS.map(k => (
                                    <button
                                        key={k.value}
                                        type="button"
                                        aria-pressed={draftKind === k.value}
                                        onClick={() => {
                                            setDraftKind(k.value);
                                            if (k.value !== 'photo') setPhotoFile(null);
                                        }}
                                        style={{
                                            background: draftKind === k.value ? '#1E6B4E' : '#fff',
                                            color: draftKind === k.value ? '#fff' : '#1E6B4E',
                                            border: '2px solid #8BD7C7',
                                            fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {k.label}
                                    </button>
                                ))}
                            </div>
                            <textarea
                                value={draftText}
                                onChange={e => setDraftText(e.target.value)}
                                rows={3}
                                aria-label="Write an update for the family"
                                placeholder={draftKind === 'photo' ? 'Add a note to go with the photo (optional)…' : 'Write an update for the family…'}
                                style={{
                                    width: '100%', boxSizing: 'border-box',
                                    border: '2px solid #8BD7C7', borderRadius: 12,
                                    padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                    fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                    outlineColor: '#1E6B4E', background: '#fff',
                                }}
                            />
                            {draftKind === 'photo' && (
                                <div style={{ marginTop: 10 }}>
                                    <label
                                        htmlFor="sit-photo-file"
                                        style={{
                                            display: 'inline-block',
                                            background: '#fff', color: '#1E6B4E',
                                            border: '2px solid #8BD7C7',
                                            fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {photoFile ? 'Choose a different photo' : 'Choose a photo'}
                                    </label>
                                    <input
                                        id="sit-photo-file"
                                        ref={photoInputRef}
                                        type="file"
                                        accept="image/*"
                                        onChange={e => {
                                            setPhotoFile(e.target.files?.[0] ?? null);
                                            setComposerNote(null);
                                        }}
                                        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                                    />
                                    {photoFile && (
                                        <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: '8px 0 0' }}>
                                            {photoFile.name} — shared with the family when you post.
                                        </p>
                                    )}
                                    <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: '6px 0 0' }}>
                                        Photos are private to this sit — only you and the family can see them.
                                    </p>
                                </div>
                            )}
                            <button
                                type="button"
                                onClick={postUpdate}
                                disabled={posting || (!draftText.trim() && !(draftKind === 'photo' && photoFile))}
                                style={{
                                    ...pillButton, marginTop: 12,
                                    opacity: posting || (!draftText.trim() && !(draftKind === 'photo' && photoFile)) ? 0.55 : 1,
                                    cursor: posting ? 'wait' : 'pointer',
                                }}
                            >
                                Post update
                            </button>
                            {composerNote && (
                                <p role="alert" style={{ fontSize: 12, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '10px 0 0' }}>
                                    {composerNote}
                                </p>
                            )}
                        </div>
                    )}
                </section>

                {/* ── SUMMARY ────────────────────────────────────────── */}
                {hasSummary ? (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>End-of-sit summary</h2>
                        <div style={{ fontFamily: 'Inter, sans-serif' }}>
                            {sit.mood && (
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Mood: </span>{sit.mood}
                                </p>
                            )}
                            {sit.summary_text && (
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>What we did: </span>{sit.summary_text}
                                </p>
                            )}
                            {sit.meals_text && (
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Food: </span>{sit.meals_text}
                                </p>
                            )}
                            {sit.nap_text && (
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 6px' }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Nap: </span>{sit.nap_text}
                                </p>
                            )}
                        </div>
                        {/* The shareable moment: the summary just landed —
                            the invite lives right here. */}
                        <div style={{ marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 16 }}>
                            <InvitePrompt compact />
                        </div>
                    </section>
                ) : canRunSit ? (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>End the sit</h2>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontFamily: 'Inter, sans-serif' }}>
                            <div>
                                <p style={{ fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>How did it go?</p>
                                <div role="group" aria-label="How did it go?" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    {MOODS.map(m => (
                                        <button
                                            key={m}
                                            type="button"
                                            aria-pressed={sumMood === m}
                                            onClick={() => setSumMood(m)}
                                            style={{
                                                background: sumMood === m ? '#1E6B4E' : '#fff',
                                                color: sumMood === m ? '#fff' : '#1E6B4E',
                                                border: '2px solid #8BD7C7',
                                                fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {m}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            {([
                                { id: 'sum-did', label: 'What we did', value: sumDid, set: setSumDid, placeholder: 'Played, read, went outside…' },
                                { id: 'sum-food', label: 'Food', value: sumFood, set: setSumFood, placeholder: 'Lunch, snacks, drinks…' },
                                { id: 'sum-nap', label: 'Nap', value: sumNap, set: setSumNap, placeholder: 'Slept 12:30 – 2:00…' },
                            ] as const).map(f => (
                                <div key={f.label}>
                                    <label htmlFor={f.id} style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>{f.label}</label>
                                    <textarea
                                        id={f.id}
                                        value={f.value}
                                        onChange={e => f.set(e.target.value)}
                                        rows={2}
                                        placeholder={f.placeholder}
                                        style={{
                                            width: '100%', boxSizing: 'border-box',
                                            border: '2px solid #8BD7C7', borderRadius: 12,
                                            padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                            fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                            outlineColor: '#1E6B4E', background: '#fff',
                                        }}
                                    />
                                </div>
                            ))}
                            <button
                                type="button"
                                onClick={submitSummary}
                                disabled={savingSummary}
                                style={{ ...pillButton, alignSelf: 'flex-start', cursor: savingSummary ? 'wait' : 'pointer' }}
                            >
                                Share summary & end sit
                            </button>
                        </div>
                    </section>
                ) : null}
            </div>
        </div>
    );
}
