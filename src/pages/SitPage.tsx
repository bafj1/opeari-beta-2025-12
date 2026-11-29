import { useState, useEffect, useCallback, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import type { CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    ageLabelFromKid, buildIcs, describeSitWhen, downloadIcs, formatDateLong,
    formatTime12, leavingHouseLabel, memberLabel, napLabel, sitStatusLabel, weightLabel,
} from '../lib/sitHelpers';
import { sendCareEventEmail } from '../lib/notifications';
import InvitePrompt from '../components/common/InvitePrompt';
import SitConfirmBar, { careStartDate } from '../components/sits/SitConfirmBar';

// ── The care page ────────────────────────────────────────────────────────
// One route (/sits/:id), opened by both participants. Everything on it —
// header, updates feed, care details, summary — reads from the sits row
// and its sit_updates, so the family and the sitter are always looking
// at the same facts. What differs by role is only the actions: the
// sitter confirms arrival, posts updates and writes the summary; the
// family reads.
//
// Care updates sit at the TOP (round 3): on the day, the feed is the
// page — the details packet is reference and lives below it.
//
// The details are staged by the booking itself: a sits row only exists
// after the sitter accepted, so home details (address, emergency
// contact) appear here and nowhere earlier. Kids rows are read through
// RLS — the family as the owner, the sitter through the sit-scoped
// kids policy.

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

function formatUpdateTime(iso: string): string {
    const dt = new Date(iso);
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// Photo normalization (the round-3 upload fix): the sit-photos bucket
// only accepts a fixed list of image types, and a raw phone photo can
// arrive with a type outside that list (or none at all) — the upload
// was rejected and the update posted without its photo. Re-encoding
// through a canvas first guarantees a JPEG (always accepted), applies
// the phone's orientation, and shrinks multi-megabyte originals. If
// re-encoding fails for any reason, the original file goes up as-is.
async function normalizePhoto(file: File): Promise<{ blob: Blob; name: string }> {
    try {
        let source: any = null;
        try {
            source = await (window as any).createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch { source = null; }
        if (!source) {
            source = await new Promise((resolve, reject) => {
                const url = URL.createObjectURL(file);
                const img = new Image();
                img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
                img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
                img.src = url;
            });
        }
        const w = source.width;
        const h = source.height;
        if (!w || !h) throw new Error('no dimensions');
        const scale = Math.min(1, 2048 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas context');
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.85));
        if (!blob) throw new Error('encode failed');
        return { blob, name: 'photo.jpg' };
    } catch {
        return { blob: file, name: file.name || 'photo.jpg' };
    }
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

function StarInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
    return (
        <div role="radiogroup" aria-label="How did it go, out of 5 stars" style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3, 4, 5].map(n => (
                <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={value === n}
                    aria-label={`${n} star${n === 1 ? '' : 's'}`}
                    onClick={() => onChange(n)}
                    style={{
                        width: 40, height: 40, borderRadius: '50%',
                        border: value >= n ? '2px solid #1E6B4E' : '2px solid #8BD7C7',
                        background: value >= n ? '#F8C3B3' : '#fff',
                        color: '#1E6B4E', fontSize: 17, fontWeight: 700,
                        cursor: 'pointer', lineHeight: 1,
                    }}
                >
                    ★
                </button>
            ))}
        </div>
    );
}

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

    // "How did it go" reflections (both sides, after care ends)
    const [myStars, setMyStars] = useState(0);
    const [myReflection, setMyReflection] = useState('');
    const [savingReflection, setSavingReflection] = useState(false);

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
            .select('id, first_name, last_name, address, neighborhood, zip_code, home_type, home_notes, home_terrain, has_pets, pet_types, pet_notes, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship')
            .in('id', [sitRow.family_member_id, sitRow.caregiver_member_id]);
        if (memberRows) {
            setFamily(memberRows.find(m => m.id === sitRow.family_member_id) || null);
            setCaregiver(memberRows.find(m => m.id === sitRow.caregiver_member_id) || null);
        }

        const { data: kidRows } = await supabase
            .from('kids')
            .select('id, first_name, name, birthday, birth_year, allergies, allergy_notes, special_needs, favorite_foods, nap_schedule, bedtime, daily_routines, personality_notes, weight_range, leaving_house')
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
            // bucket — resolve short-lived signed URLs for display.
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
    const isFamilySide = isFamily || isCoParent;
    const otherParty = isCaregiver ? family : caregiver;
    const otherLabel = isCaregiver ? 'Family' : 'Sitter';

    // Fan-out: care events notify the other side — and when the sitter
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
    // gone and the purge left a name snapshot on the booking.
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
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} arrived for ${sit.children_names || 'your care'} — ${describeSitWhen(sit)}.`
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
        // {sit_id}/{filename}; the update row then stores the path. The
        // photo is normalized to JPEG before upload (see normalizePhoto)
        // — and if the upload still fails, its real error is surfaced
        // instead of silently posting a photo-less update.
        let photoPath: string | null = null;
        let uploadErrorMessage: string | null = null;
        if (wantsPhoto && photoFile) {
            const prepared = await normalizePhoto(photoFile);
            const path = `${sit.id}/${Date.now()}-${prepared.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
            const { error: uploadError } = await supabase.storage
                .from('sit-photos')
                .upload(path, prepared.blob, { contentType: 'image/jpeg', upsert: false });
            if (uploadError) {
                console.error('Error uploading photo:', uploadError);
                uploadErrorMessage = uploadError.message || 'upload failed';
            } else {
                photoPath = path;
            }
        }

        if (uploadErrorMessage && !text) {
            setComposerNote(`That photo could not be uploaded (${uploadErrorMessage}). Please check your connection and try again.`);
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
            if (uploadErrorMessage) {
                setComposerNote(`Your note was posted, but the photo itself could not be uploaded (${uploadErrorMessage}). Please try the photo again.`);
            }
            await notifyOtherSide(
                'New care update',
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
                ended_at: now,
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
            body: sumDid.trim() || 'Care summary shared.',
        });
        await notifyOtherSide(
            'Your care summary is ready',
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} shared the summary for ${sit.children_names || 'your care'} — ${describeSitWhen(sit)}.`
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

    const saveReflection = async () => {
        if (!sit || savingReflection || myStars === 0) return;
        setSavingReflection(true);
        const { error } = await supabase.rpc('save_care_reflection', {
            p_sit_id: sit.id,
            p_stars: myStars,
            p_text: myReflection.trim() || null,
        });
        if (error) {
            console.error('Error saving reflection:', error);
            setActionError('Your reflection could not be saved. Please try again.');
        }
        setSavingReflection(false);
        if (!error) loadAll();
    };

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <p style={{ color: '#546E5C', fontFamily: 'Inter, sans-serif', fontSize: 14 }}>Loading…</p>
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
                            This care session could not be found.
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
                            This page belongs to its family and sitter.
                        </p>
                    </section>
                </div>
            </div>
        );
    }

    const hasSummary = sit.status === 'completed' || sit.summary_text || sit.meals_text || sit.nap_text || sit.mood;
    const canRunSit = isCaregiver && (sit.status === 'confirmed' || sit.status === 'in_progress');

    // Arrival opens 10 minutes before the start (round 3).
    const startAt = careStartDate(sit);
    const arrivalOpensAt = startAt ? new Date(startAt.getTime() - 10 * 60 * 1000) : null;
    const arrivalOpen = !arrivalOpensAt || Date.now() >= arrivalOpensAt.getTime();

    // Reflections: mine is on the booking; the other side's shows once
    // both are in, or 24 hours after care ended.
    const myReflectionRow = isFamilySide
        ? { stars: sit.family_stars, text: sit.family_reflection, at: sit.family_reflection_at }
        : { stars: sit.caregiver_stars, text: sit.caregiver_reflection, at: sit.caregiver_reflection_at };
    const otherReflectionRow = isFamilySide
        ? { stars: sit.caregiver_stars, text: sit.caregiver_reflection, at: sit.caregiver_reflection_at }
        : { stars: sit.family_stars, text: sit.family_reflection, at: sit.family_reflection_at };
    const endedAtMs = sit.ended_at ? new Date(sit.ended_at).getTime() : (sit.updated_at ? new Date(sit.updated_at).getTime() : 0);
    const otherReflectionVisible = !!otherReflectionRow.at && (!!myReflectionRow.at || Date.now() > endedAtMs + 24 * 60 * 60 * 1000);

    // Care details are grouped under titled sections so a sitter can
    // find the one thing they need mid-care. The family's home notes
    // are one stored blob; its fragments are filed under the heading
    // they belong to (WiFi/codes, arrival/parking), and anything that
    // does not classify lands in "Around the house" — no text is ever
    // dropped, and the stored data does not change.
    const noteFragments = String(family?.home_notes || '')
        .split(/(?<=[.;])\s+|;\s*|\n+/)
        .map(s => s.trim())
        .filter(Boolean);
    const wifiLines: string[] = [];
    const arrivalLines: string[] = [];
    const houseLines: string[] = [];
    for (const frag of noteFragments) {
        const low = frag.toLowerCase();
        if (/wi-?fi|password|entry code|door code|gate code|code is|code:/.test(low)) wifiLines.push(frag);
        else if (/entrance|parking|garage|arrive|arrival|driveway/.test(low)) arrivalLines.push(frag);
        else houseLines.push(frag);
    }
    if (family?.address) {
        arrivalLines.unshift([family.address, family.neighborhood, family.zip_code].filter(Boolean).join(' · '));
    }
    if (family?.home_terrain) houseLines.push(`Hills and terrain: ${family.home_terrain}`);
    if (family?.has_pets) {
        houseLines.push(`Pets: ${[family.pet_types, family.pet_notes].filter(Boolean).join(' — ') || 'There are pets at home.'}`);
    }
    const emergencyLine = family?.emergency_contact_name
        ? [family.emergency_contact_name, family.emergency_contact_phone, family.emergency_contact_relationship].filter(Boolean).join(' · ')
        : null;

    const packetSections: { title: string; lines: string[] }[] = [
        { title: 'Arrival & getting in', lines: arrivalLines },
        { title: 'WiFi & codes', lines: wifiLines },
        { title: 'Around the house', lines: houseLines },
        ...(emergencyLine ? [{ title: 'Emergency', lines: [emergencyLine] }] : []),
    ].filter(s => s.lines.length > 0);

    const handleAddToCalendar = () => {
        const firstChild = (sit.children_names || '').split(',')[0].trim();
        downloadIcs(`opeari-care-${sit.id}.ics`, buildIcs({
            uid: sit.id,
            title: needTitleText || (firstChild ? `Childcare — ${firstChild}` : 'Childcare'),
            date: sit.sit_date,
            startTime: sit.start_time,
            endTime: sit.end_time,
            location: family?.neighborhood || null,
            description: describeSitWhen(sit),
        }));
    };

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>Care Details | Opeari</title>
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

                    {(sit.status === 'confirmed' || sit.status === 'in_progress') && myId && (
                        <div style={{ marginTop: 16 }}>
                            <SitConfirmBar
                                sit={sit}
                                myId={myId}
                                otherFirstName={(otherParty?.first_name || '').trim() || undefined}
                                onChanged={loadAll}
                            />
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16, alignItems: 'center' }}>
                        {isCaregiver && sit.status === 'confirmed' && !sit.arrived_at && (
                            arrivalOpen ? (
                                <button type="button" onClick={confirmArrival} disabled={arriving} style={{ ...pillButton, cursor: arriving ? 'wait' : 'pointer' }}>
                                    Confirm arrival
                                </button>
                            ) : (
                                <span style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif' }}>
                                    Arrival opens at {arrivalOpensAt ? formatTime12(arrivalOpensAt.toTimeString().slice(0, 5)) : ''} — 10 minutes before the start.
                                </span>
                            )
                        )}
                        {isCaregiver && sit.status === 'in_progress' && (
                            <a href="#end-care" style={{ ...pillButton, textDecoration: 'none', display: 'inline-block' }}>
                                End care
                            </a>
                        )}
                        {(sit.status === 'confirmed' || sit.status === 'in_progress') && (
                            <button
                                type="button"
                                onClick={handleAddToCalendar}
                                style={{
                                    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Add to calendar
                            </button>
                        )}
                    </div>
                    {actionError && (
                        <p style={{ fontSize: 13, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '12px 0 0' }}>{actionError}</p>
                    )}
                </section>

                {/* ── CARE UPDATES (top — on the day, the feed is the page) ── */}
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Care updates</h2>
                    {updates.length === 0 ? (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {isCaregiver
                                ? 'No updates yet. Post the first one below.'
                                : `No updates yet — ${caregiver?.first_name || 'your sitter'} will post here during the day.`}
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
                                            alt="Photo shared by the sitter during the day"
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
                                        htmlFor="care-photo-file"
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
                                        id="care-photo-file"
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
                                        Photos are private to this care session — only you and the family can see them.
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

                {/* ── CARE DETAILS ───────────────────────────────────── */}
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Care details</h2>

                    {kids.length > 0 && (
                        <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 10px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>Care notes</h3>
                    )}
                    {kids.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                            {kids.map(kid => {
                                const name = (kid.first_name || kid.name || '').trim() || 'Child';
                                const age = ageLabelFromKid(kid);
                                const allergies = (kid.allergies || []).filter(Boolean);
                                const rows: { label: string; value: string }[] = [];
                                if (allergies.length > 0 || kid.allergy_notes) {
                                    rows.push({ label: 'Allergies', value: [allergies.join(', '), kid.allergy_notes].filter(Boolean).join(' — ') });
                                } else {
                                    rows.push({ label: 'Allergies', value: 'No known allergies' });
                                }
                                if (kid.nap_schedule) rows.push({ label: 'Nap', value: napLabel(kid.nap_schedule) });
                                if (kid.leaving_house) rows.push({ label: 'Leaving the house', value: leavingHouseLabel(kid.leaving_house) });
                                if (kid.favorite_foods) rows.push({ label: 'Favorite foods', value: kid.favorite_foods });
                                if (kid.daily_routines) rows.push({ label: 'Routines', value: kid.daily_routines });
                                if (kid.bedtime) rows.push({ label: 'Bedtime', value: kid.bedtime });
                                if (kid.weight_range) rows.push({ label: 'Weight', value: weightLabel(kid.weight_range) });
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

                    {packetSections.map(section => (
                        <div key={section.title} style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                {section.title}
                            </h3>
                            {section.lines.map((line, idx) => (
                                <p key={idx} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                    {line}
                                </p>
                            ))}
                        </div>
                    ))}
                </section>

                {/* ── SUMMARY / END CARE ─────────────────────────────── */}
                {hasSummary ? (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>Care summary</h2>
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
                    <section style={cardStyle} id="end-care">
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>End care</h2>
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
                                Share summary & end care
                            </button>
                        </div>
                    </section>
                ) : null}

                {/* ── HOW DID IT GO (reflections, after care ends) ───── */}
                {sit.status === 'completed' && (isFamilySide || isCaregiver) && (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>How did it go?</h2>
                        <div style={{ fontFamily: 'Inter, sans-serif', display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {myReflectionRow.at ? (
                                <div>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 4px', fontWeight: 600 }}>Your reflection</p>
                                    <p style={{ fontSize: 15, color: '#E07A5F', margin: '0 0 4px', letterSpacing: 2 }} aria-label={`${myReflectionRow.stars} out of 5 stars`}>
                                        {'★'.repeat(myReflectionRow.stars || 0)}{'☆'.repeat(5 - (myReflectionRow.stars || 0))}
                                    </p>
                                    {myReflectionRow.text && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{myReflectionRow.text}</p>
                                    )}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    <StarInput value={myStars} onChange={setMyStars} />
                                    <textarea
                                        value={myReflection}
                                        onChange={e => setMyReflection(e.target.value)}
                                        rows={3}
                                        aria-label="How did it go?"
                                        placeholder={isFamilySide ? 'Anything to note for next time — what worked, what to know…' : 'Anything to note for next time — what worked, what to know…'}
                                        style={{
                                            width: '100%', boxSizing: 'border-box',
                                            border: '2px solid #8BD7C7', borderRadius: 12,
                                            padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                            fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                            outlineColor: '#1E6B4E', background: '#fff',
                                        }}
                                    />
                                    <button
                                        type="button"
                                        onClick={saveReflection}
                                        disabled={savingReflection || myStars === 0}
                                        style={{
                                            ...pillButton, alignSelf: 'flex-start',
                                            opacity: savingReflection || myStars === 0 ? 0.55 : 1,
                                            cursor: savingReflection ? 'wait' : 'pointer',
                                        }}
                                    >
                                        Save reflection
                                    </button>
                                    <p style={{ fontSize: 12, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                                        Private between you and {otherDisplayName} — it appears in your History. You'll see theirs once you've both shared, or after 24 hours.
                                    </p>
                                </div>
                            )}
                            {otherReflectionVisible ? (
                                <div style={{ borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 4px', fontWeight: 600 }}>{otherDisplayName}'s reflection</p>
                                    <p style={{ fontSize: 15, color: '#E07A5F', margin: '0 0 4px', letterSpacing: 2 }} aria-label={`${otherReflectionRow.stars} out of 5 stars`}>
                                        {'★'.repeat(otherReflectionRow.stars || 0)}{'☆'.repeat(5 - (otherReflectionRow.stars || 0))}
                                    </p>
                                    {otherReflectionRow.text && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{otherReflectionRow.text}</p>
                                    )}
                                </div>
                            ) : otherReflectionRow.at ? (
                                <p style={{ fontSize: 12.5, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                                    {otherDisplayName} has shared their reflection — it appears here once you've shared yours, or after 24 hours.
                                </p>
                            ) : null}
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}
