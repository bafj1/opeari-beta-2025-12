import { useState, useEffect, useCallback, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import type { CSSProperties, ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    STAR_COLOR, buildIcs, describeSitWhen, downloadIcs, formatDateLong,
    formatTime12, memberLabel, rateWithBasisText, sitStatusLabel,
} from '../lib/sitHelpers';
import { formatPhoneDisplay, localTodayStr } from '../lib/contactMasking';
import { activityById, bandsForKids } from '../lib/playIdeas';
import InvitePrompt from '../components/common/InvitePrompt';
import SitConfirmBar, { careStartDate } from '../components/sits/SitConfirmBar';
import ShareCareWith from '../components/sits/ShareCareWith';
import SummaryKeepsake, { firstChildName, summaryTitle, type CareSummaryData } from '../components/sits/SummaryKeepsake';
import SummaryReactions from '../components/sits/SummaryReactions';
import UpdateReaction, { type UpdateReactionRow } from '../components/sits/UpdateReaction';
import { KidCareCard, PlayIdeasCard, SafetyStrip } from '../components/sits/CareBrief';

// ── The care page ────────────────────────────────────────────────────────
// One route (/sits/:id), opened by both participants. Everything on it —
// header, updates feed, care details, summary — reads from the sits row
// and its sit_updates, so the family and the sitter are always looking
// at the same facts. What differs by role is only the actions: the
// sitter confirms arrival, posts updates and writes the summary; the
// family reads.
//
// Page structure (Dec 1 length pass): header, state banners, the
// pinned safety surface (allergies + emergency contacts), then
// Care updates — on the day, the feed is the page. Everything
// else is reference and folds away: Care details, Good to know
// and Play ideas are collapsible sections under the feed, and
// the booking’s management actions (share, cancel, no-show)
// live in a collapsed Manage section at the very bottom. A
// completed day still opens with its summary, above the safety
// surface — for a finished day, the summary is the point.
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
    { value: 'diaper', label: 'Diaper' },
    { value: 'photo', label: 'Photo' },
    { value: 'note', label: 'Note' },
];

const KIND_LABELS: Record<string, string> = {
    arrival: 'Arrival',
    photo: 'Photo',
    meal: 'Meal',
    nap: 'Nap',
    activity: 'Activity',
    diaper: 'Diaper',
    note: 'Note',
    summary: 'Summary',
    urgent: 'Needs attention now',
};

// Update types are color-coded so a parent scanning the feed can tell
// a meal from a nap at a glance. Brand palette only — no blue, no
// black; red stays reserved for the Expired treatment elsewhere.
const KIND_CHIP_STYLES: Record<string, CSSProperties> = {
    meal: { background: '#1E6B4E', color: '#fff' },
    nap: { background: '#8BD7C7', color: '#17573F' },
    activity: { background: '#F8C3B3', color: '#17573F' },
    diaper: { background: '#F9E3D2', color: '#17573F' },
    photo: { background: '#fff', color: '#1E6B4E', border: '1.5px solid #1E6B4E' },
    note: { background: '#EEF3F0', color: '#546E5C' },
    arrival: { background: '#d8f5e5', color: '#1E6B4E' },
    summary: { background: '#1E6B4E', color: '#fff' },
    // The one approved off-palette treatment: deep red is reserved
    // for urgent / expired semantics, nowhere else in the product.
    urgent: { background: '#B3261E', color: '#fff' },
};

const DIAPER_QUICK = ['Wet', 'Dry', 'BM'];

const MOODS = ['Great', 'Good', 'Tired', 'A little tough'];

function formatUpdateTime(iso: string): string {
    const dt = new Date(iso);
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// An update's display time: when it happened (occurred_at, set when
// the sitter adjusts the time) over when it was posted.
function effectiveTime(u: any): string {
    return u.occurred_at || u.created_at;
}

// The end-of-care summary is composed FROM the day's updates — the
// feed is the record, so the summary writes itself and the sitter
// only edits. One line per kind that actually happened.
function composeSummary(updates: any[], arrivedAt: string | null): string {
    const lines: string[] = [];
    const byKind = (kind: string) => updates.filter(u => u.kind === kind);
    const timed = (u: any) => formatUpdateTime(effectiveTime(u));
    const joined = (list: any[]) => list
        .map(u => (u.body || '').trim())
        .filter(Boolean)
        .join('; ');
    if (arrivedAt) lines.push(`Arrived ${formatUpdateTime(arrivedAt)}.`);
    // Urgent updates lead the record (wave 2): they were the moments
    // the family was emailed about mid-care, and the summary must
    // carry them as first-class events, not bury them in Notes.
    const urgents = byKind('urgent');
    if (urgents.length > 0) lines.push(`Needed attention: ${urgents.map(u => `${timed(u)}${u.body ? ` — ${u.body.trim()}` : ''}`).join('; ')}.`);
    const meals = byKind('meal');
    if (meals.length > 0) lines.push(`Meals: ${meals.map(u => `${timed(u)}${u.body ? ` — ${u.body.trim()}` : ''}`).join('; ')}.`);
    const naps = byKind('nap');
    if (naps.length > 0) lines.push(`Nap: ${naps.map(u => `${timed(u)}${u.body ? ` — ${u.body.trim()}` : ''}`).join('; ')}.`);
    const activities = byKind('activity');
    if (activities.length > 0) {
        const text = joined(activities);
        lines.push(`What we did: ${text ? `${text}.` : `${activities.length} activit${activities.length === 1 ? 'y' : 'ies'} logged.`}`);
    }
    const diapers = byKind('diaper');
    if (diapers.length > 0) lines.push(`Diaper: ${diapers.map(u => `${timed(u)}${u.body ? ` — ${u.body.trim()}` : ''}`).join('; ')}.`);
    const notes = byKind('note');
    if (notes.length > 0) {
        const text = joined(notes);
        if (text) lines.push(`Notes: ${text}.`);
    }
    const photoCount = updates.filter(u => u.photo_url).length;
    if (photoCount > 0) lines.push(`Photos shared: ${photoCount}.`);
    return lines.join('\n');
}

// Emergency contact data is stored as three loose fields, and real
// rows put the surname in the relationship field ("Christian" /
// "Jewett"). Parse defensively: a single word that is not a known
// relationship reads as the last name; a known relationship renders
// as the relationship.
const RELATIONSHIP_WORDS = new Set([
    'dad', 'father', 'mom', 'mother', 'husband', 'wife', 'partner', 'spouse',
    'grandma', 'grandmother', 'grandpa', 'grandfather', 'aunt', 'uncle',
    'sister', 'brother', 'friend', 'neighbor', 'neighbour', 'parent',
    'stepdad', 'stepmom', 'stepfather', 'stepmother', 'nana', 'papa',
    'grandparent', 'cousin', 'babysitter', 'nanny', 'guardian',
]);

type ParsedEmergencyContact = { name: string; relationship: string | null; phoneDisplay: string | null; phoneHref: string | null };

function parseEmergencyContactFields(rawNameIn: unknown, rawRelIn: unknown, rawPhoneIn: unknown): ParsedEmergencyContact | null {
    const rawName = String(rawNameIn || '').trim();
    const rawRel = String(rawRelIn || '').trim();
    const rawPhone = String(rawPhoneIn || '').trim();
    if (!rawName && !rawPhone) return null;
    let name = rawName;
    let relationship: string | null = null;
    if (rawRel) {
        const relLower = rawRel.toLowerCase().replace(/[^a-z]/g, '');
        if (RELATIONSHIP_WORDS.has(relLower)) {
            relationship = rawRel;
        } else if (rawName && !rawName.includes(' ') && /^[A-Za-z][A-Za-z'’-]*$/.test(rawRel)) {
            name = `${rawName} ${rawRel}`;
        } else {
            relationship = rawRel;
        }
    }
    let phoneDisplay: string | null = null;
    let phoneHref: string | null = null;
    if (rawPhone) {
        const digits = rawPhone.replace(/\D/g, '');
        if (digits.length === 10) {
            phoneDisplay = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
            phoneHref = `tel:+1${digits}`;
        } else if (digits.length === 11 && digits.startsWith('1')) {
            phoneDisplay = `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
            phoneHref = `tel:+${digits}`;
        } else {
            phoneDisplay = rawPhone;
            phoneHref = `tel:${digits || rawPhone}`;
        }
    }
    return { name: name || 'Emergency contact', relationship, phoneDisplay, phoneHref };
}

// The family's first emergency contact rides the member row the page
// already loads. The second contact (wave 2) is fetched separately
// and guarded — its columns arrive with the wave-2 migration, and
// until they land the packet simply stays one person deep.
function parseEmergencyContact(family: any): ParsedEmergencyContact | null {
    if (!family) return null;
    return parseEmergencyContactFields(
        family.emergency_contact_name,
        family.emergency_contact_relationship,
        family.emergency_contact_phone,
    );
}

// Photo upload (build #21 — the third failure report on this path).
//
// What the round-3 code did: decode the phone photo, re-encode it to
// JPEG through a canvas with NO timeout anywhere, and upload the blob
// labelled image/jpeg. On iPhone Chrome (CriOS — WebKit under the
// hood) that chain has three silent ways to die:
//   1. createImageBitmap with an options bag rejects or never settles
//      on some WebKit builds — the awaited promise hangs and the Post
//      button sits in its "posting" state forever. No error, no post.
//   2. Drawing a full-resolution HEIC frame to canvas can return a
//      null blob from toBlob on memory-constrained devices — again
//      unobserved in the old code path's fallbacks.
//   3. When re-encoding did fail, the original went up labelled
//      image/jpeg regardless of its real bytes.
// And the composer's failure note only ever appeared AFTER a storage
// error came back — a hang produced nothing at all.
//
// The build-21 chain: every step races a timeout; the re-encode tries
// createImageBitmap with resize options (far less memory than a
// full-size decode) and falls back to an <img> decode; if re-encoding
// fails for ANY reason the ORIGINAL file is uploaded with an explicit
// content type sniffed from the file (HEIC/HEIF are on the bucket's
// allowlist, so a phone original passes as itself); and postUpdate
// verifies the inserted row carries the photo path before it clears
// the composer or calls anything a success.
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(label)), ms)),
    ]);
}

function sniffImageType(file: File): string {
    if (file.type && file.type.startsWith('image/')) return file.type;
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.heic')) return 'image/heic';
    if (name.endsWith('.heif')) return 'image/heif';
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    if (name.endsWith('.gif')) return 'image/gif';
    return 'image/jpeg';
}

function extForType(contentType: string): string {
    switch (contentType) {
        case 'image/png': return 'png';
        case 'image/webp': return 'webp';
        case 'image/gif': return 'gif';
        case 'image/heic': return 'heic';
        case 'image/heif': return 'heif';
        default: return 'jpg';
    }
}

async function preparePhoto(file: File): Promise<{ blob: Blob; name: string; contentType: string; reencoded: boolean }> {
    try {
        let source: any = null;
        try {
            source = await withTimeout(
                (window as any).createImageBitmap(file, {
                    imageOrientation: 'from-image',
                    resizeWidth: 2048,
                    resizeQuality: 'high',
                }),
                8000,
                'photo decode timed out'
            );
        } catch { source = null; }
        if (!source) {
            source = await withTimeout(
                new Promise((resolve, reject) => {
                    const url = URL.createObjectURL(file);
                    const img = new Image();
                    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
                    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
                    img.src = url;
                }),
                8000,
                'photo decode timed out'
            );
        }
        const w = source.width;
        const h = source.height;
        if (!w || !h) throw new Error('no dimensions');
        const scale = Math.min(1, 2048 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas context');
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        if (typeof source.close === 'function') { try { source.close(); } catch { /* noop */ } }
        const blob = await withTimeout(
            new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.85)),
            8000,
            'photo encode timed out'
        );
        if (!blob) throw new Error('encode failed');
        return { blob, name: 'photo.jpg', contentType: 'image/jpeg', reencoded: true };
    } catch {
        const contentType = sniffImageType(file);
        return {
            blob: file,
            name: file.name && /\.[a-z0-9]+$/i.test(file.name) ? file.name : `photo.${extForType(contentType)}`,
            contentType,
            reencoded: false,
        };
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

// ── Collapsible section (Dec 1 length pass) ─────────────────────────
// A brand-styled disclosure row: the page's standard card with a
// Comfortaa heading and a chevron, so reference material (the care
// packet, each child's notes, play ideas, booking management) folds
// away and the live parts of the page — safety, then the updates
// feed — own the scroll. Open state lives with the caller and
// persists for as long as this page view does.
function DisclosureSection({ title, open, onToggle, children }: {
    title: string;
    open: boolean;
    onToggle: () => void;
    children: ReactNode;
}) {
    return (
        <section style={{ ...cardStyle, padding: 0, overflow: 'hidden' }} aria-label={title}>
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                    padding: '18px 24px', background: open ? '#F7FCF9' : '#fff',
                    border: 'none', cursor: 'pointer', textAlign: 'left', boxSizing: 'border-box',
                    fontFamily: 'Comfortaa, sans-serif',
                }}
            >
                <span style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E' }}>{title}</span>
                <span aria-hidden="true" style={{ color: '#1E6B4E', fontSize: 15, fontWeight: 700, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                    ▾
                </span>
            </button>
            {open && (
                <div style={{ padding: '2px 24px 24px' }}>
                    {children}
                </div>
            )}
        </section>
    );
}


export default function SitPage() {
    const { id } = useParams<{ id: string }>();
    const { viewer } = useViewer();

    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const myId = viewer?.member?.id ?? authUserId;

    const [sit, setSit] = useState<any | null>(null);
    const [needTitleText, setNeedTitleText] = useState<string | null>(null);
    const [needRate, setNeedRate] = useState<number | null>(null);
    const [profileRate, setProfileRate] = useState<number | null>(null);
    const [needPlayIdeas, setNeedPlayIdeas] = useState<string[]>([]);
    // The co-parent's access level on the booking's request (build
    // #29: view / edit / full) — commitment actions like cancelling
    // check it, mirroring the confirm_care RPC's own test.
    const [needAccess, setNeedAccess] = useState<string | null>(null);
    // The family's SECOND emergency contact (wave 2), fetched
    // guarded: its columns arrive with the wave-2 migration.
    const [familyContact2, setFamilyContact2] = useState<ParsedEmergencyContact | null>(null);
    // Cancel + no-show (wave 2): the confirm panel, its optional
    // note, and in-flight flags.
    const [cancelOpen, setCancelOpen] = useState(false);
    const [cancelNote, setCancelNote] = useState('');
    const [cancelling, setCancelling] = useState(false);
    const [reportingNoShow, setReportingNoShow] = useState(false);
    // Completed care: entry codes stay masked until a participant
    // deliberately reveals them (build #22, Part A.8).
    const [codesRevealed, setCodesRevealed] = useState(false);
    // Care-day number share (build #5): in-flight flag + a soft
    // failure note. The share state itself lives on the sit row
    // (family_number_shared_until / caregiver_number_shared_until,
    // build #5 migration) and arrives with the select('*') load.
    const [numberShareBusy, setNumberShareBusy] = useState(false);
    const [numberShareNote, setNumberShareNote] = useState<string | null>(null);
    // Collapsible sections (Dec 1 length pass): whether each one is
    // open. Care details is tri-state — null means the viewer has not
    // toggled it yet, so the status-derived default decides (expanded
    // before care starts, collapsed once care is underway).
    const [careDetailsOpen, setCareDetailsOpen] = useState<boolean | null>(null);
    const [goodToKnowOpen, setGoodToKnowOpen] = useState(false);
    const [playIdeasOpen, setPlayIdeasOpen] = useState(false);
    const [manageOpen, setManageOpen] = useState(false);
    // The one gentle "everything okay?" banner (Part D.12) — once
    // dismissed it never nags again this session.
    const [gentleDismissed, setGentleDismissed] = useState(false);
    // End care with an empty feed asks once before completing (D.12).
    const [emptyFeedConfirmed, setEmptyFeedConfirmed] = useState(false);
    const [family, setFamily] = useState<any | null>(null);
    const [caregiver, setCaregiver] = useState<any | null>(null);
    const [kids, setKids] = useState<any[]>([]);
    const [updates, setUpdates] = useState<any[]>([]);
    // Per-update hearts (build #50) — loaded for the whole booking at
    // once and grouped by update at render.
    const [updateReactions, setUpdateReactions] = useState<UpdateReactionRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);

    // Composer state (caregiver)
    const [draftKind, setDraftKind] = useState('note');
    // Urgent mode (wave 2): the composer's emergency gear — one tap
    // arms it, and the post then goes out as kind 'urgent' (immediate
    // email to both parents + a high-priority notification).
    const [urgentMode, setUrgentMode] = useState(false);
    const [draftText, setDraftText] = useState('');
    const [draftTime, setDraftTime] = useState('');
    const [posting, setPosting] = useState(false);
    const [arriving, setArriving] = useState(false);
    // Play-idea one-tap posting (build #22) — declared with the
    // rest of the composer state so the per-booking reset below
    // covers it too.
    const [postingIdea, setPostingIdea] = useState<string | null>(null);

    // Editing one of my own updates after posting (typos happen).
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editText, setEditText] = useState('');
    const [editTime, setEditTime] = useState('');
    const [savingEdit, setSavingEdit] = useState(false);

    // Summary form state (caregiver): the summary is composed from the
    // day's updates into ONE editable box; the form keeps the mood and
    // one optional extra note. (The old three free-text boxes —
    // What we did / Food / Nap — duplicated the feed and are gone.)
    const [summaryDraft, setSummaryDraft] = useState('');
    const [summaryEdited, setSummaryEdited] = useState(false);
    const [sumExtra, setSumExtra] = useState('');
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
    // Deep-link scroll guard (build #42) — declared here so the
    // per-booking reset below can re-arm it; the scroll effect
    // itself lives further down.
    const summaryScrolledRef = useRef(false);

    // Summary sharing (build #39): the parent can mint a public,
    // read-only link to the keepsake summary — the token rides the
    // booking row, so its state is just part of the loaded data.
    const [shareBusy, setShareBusy] = useState(false);
    const [shareNote, setShareNote] = useState<string | null>(null);

    // Photo saving (build #44): which keepsake photo is open in the
    // full-size viewer, if any. The day's photos are the family's to
    // keep — tapping one in the keepsake opens it here, with a save
    // action of its own.
    const [photoViewer, setPhotoViewer] = useState<number | null>(null);

    useEffect(() => {
        let active = true;
        (async () => {
            const { data } = await supabase.auth.getUser();
            if (active) setAuthUserId(data.user?.id ?? null);
        })();
        return () => { active = false; };
    }, []);

    // Per-booking state reset (delta audit blocker 7): React Router
    // reuses this component when the route moves from one booking
    // to another (/sits/A → /sits/B via a notification or a "last
    // session" link), and loadAll only replaces the loaded DATA —
    // every piece of local UI state above is per-booking too, and
    // none of it may travel: revealed entry codes must not stay
    // unmasked, a summary draft typed for one family must not sit
    // in another family's composer, a cancel note and an armed
    // urgent mode must never carry. authUserId is the viewer's own
    // identity, not the booking's, and is deliberately kept.
    useEffect(() => {
        setSit(null);
        setNeedTitleText(null);
        setNeedRate(null);
        setProfileRate(null);
        setNeedPlayIdeas([]);
        setNeedAccess(null);
        setFamilyContact2(null);
        setCancelOpen(false);
        setCancelNote('');
        setCancelling(false);
        setReportingNoShow(false);
        setCodesRevealed(false);
        setCareDetailsOpen(null);
        setGoodToKnowOpen(false);
        setPlayIdeasOpen(false);
        setManageOpen(false);
        setGentleDismissed(false);
        setEmptyFeedConfirmed(false);
        setFamily(null);
        setCaregiver(null);
        setKids([]);
        setUpdates([]);
        setUpdateReactions([]);
        setLoading(true);
        setNotFound(false);
        setDraftKind('note');
        setUrgentMode(false);
        setDraftText('');
        setDraftTime('');
        setPosting(false);
        setArriving(false);
        setPostingIdea(null);
        setEditingId(null);
        setEditText('');
        setEditTime('');
        setSavingEdit(false);
        setSummaryDraft('');
        setSummaryEdited(false);
        setSumExtra('');
        setSumMood('');
        setSavingSummary(false);
        setActionError(null);
        setMyStars(0);
        setMyReflection('');
        setSavingReflection(false);
        setPhotoFile(null);
        setPhotoUrls({});
        setComposerNote(null);
        setShareBusy(false);
        setShareNote(null);
        setPhotoViewer(null);
        summaryScrolledRef.current = false;
        if (photoInputRef.current) photoInputRef.current.value = '';
    }, [id]);

    const loadUpdateReactions = useCallback(async () => {
        if (!id) return;
        const { data } = await supabase
            .from('update_reactions')
            .select('id, sit_update_id, author_member_id, kind, created_at')
            .eq('sit_id', id)
            .order('created_at', { ascending: true });
        if (data) setUpdateReactions(data as UpdateReactionRow[]);
    }, [id]);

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
                // Build #22: the agreed rate and the parent's chosen
                // play ideas live on the need — the care page header
                // shows the rate, Care details shows the ideas.
                // Wave 2: the co-parent's access level rides along —
                // cancelling and no-show reporting check it.
                .select('title, hourly_rate, play_ideas, co_parent_access')
                .eq('id', sitRow.care_need_id)
                .maybeSingle();
            setNeedAccess(needRow?.co_parent_access || null);
            setNeedTitleText(needRow?.title?.trim() || null);
            setNeedRate(needRow?.hourly_rate != null ? Number(needRow.hourly_rate) : null);
            setNeedPlayIdeas(Array.isArray(needRow?.play_ideas) ? (needRow.play_ideas as string[]) : []);
            // Rate fallback (build #26, legacy since Build #3):
            // bookings made before the agreed-rate stamp carry no
            // rate of their own, and a posted or invite-path need may
            // never have had one back-filled — so without this, the
            // sitter's rate appears nowhere on the care page. Fall
            // back to the booking caregiver's own profile rate,
            // labelled as hers. Render-time only; nothing is written.
            // (Stamped bookings read sits.agreed_rate first and only
            // reach this when the need carries no rate either.)
            if (needRow?.hourly_rate == null) {
                const { data: profile } = await supabase
                    .from('caregiver_profiles')
                    .select('hourly_rate')
                    .eq('user_id', sitRow.caregiver_member_id)
                    .maybeSingle();
                const pr = profile?.hourly_rate != null ? Number(profile.hourly_rate) : NaN;
                setProfileRate(isFinite(pr) && pr > 0 ? pr : null);
            } else {
                setProfileRate(null);
            }
        }

        const { data: memberRows } = await supabase
            .from('members')
            // phone + privacy_show_phone ride along for the emergency
            // contact bar (build #22, Part D.10).
            .select('id, first_name, last_name, address, neighborhood, zip_code, home_type, home_notes, home_terrain, has_pets, pet_types, pet_notes, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, phone, privacy_show_phone')
            .in('id', [sitRow.family_member_id, sitRow.caregiver_member_id]);
        if (memberRows) {
            setFamily(memberRows.find(m => m.id === sitRow.family_member_id) || null);
            setCaregiver(memberRows.find(m => m.id === sitRow.caregiver_member_id) || null);
        }

        // The family's second emergency contact (wave 2) — a
        // separate, guarded read: the columns arrive with the wave-2
        // migration, and until they land this simply finds nothing
        // and the packet stays one person deep, exactly as before.
        try {
            const { data: contact2Row, error: contact2Error } = await supabase
                .from('members')
                .select('emergency_contact_2_name, emergency_contact_2_phone, emergency_contact_2_relationship')
                .eq('id', sitRow.family_member_id)
                .maybeSingle();
            if (!contact2Error && contact2Row) {
                setFamilyContact2(parseEmergencyContactFields(
                    contact2Row.emergency_contact_2_name,
                    contact2Row.emergency_contact_2_relationship,
                    contact2Row.emergency_contact_2_phone,
                ));
            } else {
                setFamilyContact2(null);
            }
        } catch {
            setFamilyContact2(null);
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
            // The feed reads in the order things HAPPENED — an update
            // logged late for an earlier time sits at its real time.
            const sorted = [...updateRows].sort(
                (a, b) => new Date(effectiveTime(a)).getTime() - new Date(effectiveTime(b)).getTime()
            );
            setUpdates(sorted);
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

        await loadUpdateReactions();

        setLoading(false);
    }, [id, loadUpdateReactions]);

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

    // Keep the end-of-care summary composed from the feed until the
    // sitter touches it — after that, her edit is the text.
    useEffect(() => {
        if (!sit || summaryEdited) return;
        if (sit.status !== 'confirmed' && sit.status !== 'in_progress') return;
        setSummaryDraft(composeSummary(updates, sit.arrived_at));
    }, [updates, sit, summaryEdited]);

    // Deep link to the summary (build #42): "Read the summary"
    // lands here with #summary in the URL, but the section only
    // exists once the booking has loaded — so scroll when it
    // first appears, and only once per booking view, so later data
    // refreshes never yank the reader back to the top.
    useEffect(() => {
        if (summaryScrolledRef.current) return;
        if (!sit || loading) return;
        if (window.location.hash !== '#summary') return;
        const el = document.getElementById('summary');
        if (!el) return;
        summaryScrolledRef.current = true;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [sit, loading]);

    // The full-size photo viewer (build #44) closes on Escape.
    useEffect(() => {
        if (photoViewer === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setPhotoViewer(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [photoViewer]);

    const isCaregiver = !!sit && !!myId && sit.caregiver_member_id === myId;
    const isFamily = !!sit && !!myId && sit.family_member_id === myId;
    const isCoParent = !!sit && !!myId && sit.co_parent_member_id === myId;
    const isFamilySide = isFamily || isCoParent;
    const otherParty = isCaregiver ? family : caregiver;
    const otherLabel = isCaregiver ? 'Family' : 'Sitter';

    // ── Care-day number share (build #5, Bambino model) ─────────────
    // Numbers stay private by default. On the care day, either side
    // can tap "Share my number for today": the booking counterpart
    // then sees the real number here and in the conversation, until
    // the end of the care day (the expiry the RPC stamps). Tapping
    // again stops sharing. The share columns arrive with the build #5
    // migration — until then they are absent from the sit row and the
    // whole control stays hidden.
    const shareColsPresent = !!sit
        && 'family_number_shared_until' in sit
        && 'caregiver_number_shared_until' in sit;
    const myShareUntil = !sit ? null
        : isFamily ? sit.family_number_shared_until
        : isCaregiver ? sit.caregiver_number_shared_until
        : null;
    const otherShareUntil = !sit ? null
        : isCaregiver || isCoParent ? sit.family_number_shared_until
        : sit.caregiver_number_shared_until;
    const nowMs = Date.now();
    const myNumberShared = !!myShareUntil && new Date(myShareUntil).getTime() > nowMs;
    const otherNumberShared = !!otherShareUntil && new Date(otherShareUntil).getTime() > nowMs
        && !!(otherParty?.phone || '').trim();
    const isCareDay = !!sit && (sit.status === 'in_progress'
        || (!!sit.sit_date && sit.sit_date <= localTodayStr()));
    const myPhone = (isCaregiver ? caregiver?.phone : family?.phone) || '';
    const canToggleShare = shareColsPresent && isCareDay
        && (sit.status === 'confirmed' || sit.status === 'in_progress')
        && (isFamily || isCaregiver) && !!otherParty;

    const toggleNumberShare = async () => {
        if (!sit || numberShareBusy) return;
        setNumberShareBusy(true);
        setNumberShareNote(null);
        try {
            const { data, error } = await supabase.rpc('set_sit_number_share', {
                p_sit_id: sit.id,
                p_share: !myNumberShared,
            });
            if (error) throw error;
            const until = (data as string | null) ?? null;
            setSit((prev: any) => prev ? {
                ...prev,
                ...(isFamily
                    ? { family_number_shared_until: until }
                    : { caregiver_number_shared_until: until }),
            } : prev);
        } catch {
            setNumberShareNote('Sharing did not go through — please try again.');
        } finally {
            setNumberShareBusy(false);
        }
    };

    // Fan-out: care events notify the other side — and when the sitter
    // acts, BOTH parents (creator + shared co-parent) hear about it.
    // Wave 2: urgent updates pass their own type ('care_urgent') so
    // the notification renders as the high-priority item it is.
    const notifyOtherSide = async (title: string, body: string, type: string = 'village_update') => {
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
                type,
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

    // The composer's optional time: the update happened at the chosen
    // time on the care date (default: now). Stored as occurred_at so
    // the feed can show — and sort by — the real time.
    const occurredAtFor = (hhmm: string): string => {
        if (hhmm && sit?.sit_date) {
            const dt = new Date(`${sit.sit_date}T${hhmm}:00`);
            if (!isNaN(dt.getTime())) return dt.toISOString();
        }
        return new Date().toISOString();
    };

    const postUpdate = async () => {
        if (!sit || posting) return;
        const text = draftText.trim();
        // Urgent mode (wave 2) overrides the kind chips entirely:
        // the post is text, it goes out as 'urgent', and a photo
        // never slows it down.
        const kindToPost = urgentMode ? 'urgent' : draftKind;
        const wantsPhoto = !urgentMode && draftKind === 'photo' && !!photoFile;
        if (!text && !wantsPhoto) return;
        setPosting(true);
        setActionError(null);
        setComposerNote(null);

        // A photo goes to the private sit-photos bucket first, under
        // {sit_id}/{filename}; the update row then stores the path.
        // preparePhoto never hangs and never lies about the content
        // type (see its comment). If the upload fails, NOTHING posts
        // and the real error shows — the composer keeps the photo and
        // caption so one tap retries.
        let photoPath: string | null = null;
        if (wantsPhoto && photoFile) {
            const prepared = await preparePhoto(photoFile);
            const path = `${sit.id}/${Date.now()}-${prepared.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
            const { error: uploadError } = await supabase.storage
                .from('sit-photos')
                .upload(path, prepared.blob, { contentType: prepared.contentType, upsert: false });
            if (uploadError) {
                console.error('Error uploading photo:', uploadError);
                setComposerNote(`That photo could not be uploaded (${uploadError.message || 'upload failed'}). Your photo and caption are still here — check your connection and tap Post update to try again.`);
                setPosting(false);
                return;
            }
            photoPath = path;
        }

        const { data: inserted, error } = await supabase
            .from('sit_updates')
            .insert({
                sit_id: sit.id,
                author_member_id: myId,
                kind: kindToPost,
                body: text || null,
                photo_url: photoPath,
                occurred_at: occurredAtFor(draftTime),
            })
            .select('id, photo_url')
            .single();
        if (error || !inserted || (photoPath && inserted.photo_url !== photoPath)) {
            // Success is only success when the row exists AND carries
            // the photo path. Anything else is an error the sitter sees.
            console.error('Error posting update:', error);
            if (photoPath) {
                await supabase.storage.from('sit-photos').remove([photoPath]);
            }
            setComposerNote(photoPath
                ? 'The photo uploaded but the update could not be saved. Please tap Post update to try again.'
                : 'That update could not be posted. Please try again.');
            setPosting(false);
            return;
        }

        setDraftText('');
        setDraftTime('');
        setDraftKind('note');
        setUrgentMode(false);
        setPhotoFile(null);
        if (photoInputRef.current) photoInputRef.current.value = '';
        if (kindToPost === 'urgent') {
            // The immediate email fires server-side off this insert
            // (wave-2 trigger → send-urgent-email, the build #41
            // pattern); here the parents get the high-priority
            // in-app notification, with the message itself in it.
            await notifyOtherSide(
                `Urgent — ${caregiver ? memberLabel(caregiver) : 'your sitter'} needs attention now`,
                `${text || 'No message was written.'} — ${describeSitWhen(sit)}.`,
                'care_urgent'
            );
        } else {
            await notifyOtherSide(
                'New care update',
                `${isCaregiver ? (caregiver ? memberLabel(caregiver) : 'Your sitter') : (family ? memberLabel(family) : 'The family')} posted an update — ${describeSitWhen(sit)}.`
            );
        }
        setPosting(false);
        loadAll();
    };

    // "We did this" (build #22, play ideas): one tap posts the
    // activity to the feed under its name — the summary's "What we
    // did" line then lists it, because the summary only ever
    // summarizes logged updates. (postingIdea state is declared
    // with the composer state above.)
    const postActivityDone = async (activityId: string) => {
        if (!sit || !myId || postingIdea) return;
        const activity = activityById(activityId);
        if (!activity) return;
        setPostingIdea(activityId);
        const { error } = await supabase.from('sit_updates').insert({
            sit_id: sit.id,
            author_member_id: myId,
            kind: 'activity',
            body: activity.name,
            occurred_at: new Date().toISOString(),
        });
        setPostingIdea(null);
        if (error) {
            console.error('Error posting activity:', error);
            setActionError('That could not be posted. Please try again.');
            return;
        }
        loadAll();
    };

    const startEdit = (u: any) => {
        setEditingId(u.id);
        setEditText(u.body || '');
        const dt = new Date(effectiveTime(u));
        const pad = (n: number) => String(n).padStart(2, '0');
        setEditTime(`${pad(dt.getHours())}:${pad(dt.getMinutes())}`);
        setActionError(null);
    };

    const saveEdit = async () => {
        if (!editingId || savingEdit) return;
        setSavingEdit(true);
        const { error } = await supabase
            .from('sit_updates')
            // edited_at stamps the edit — the feed shows an "Edited"
            // marker, so a changed update never silently rewrites the
            // day (build #22, anti-fabrication structure).
            .update({ body: editText.trim() || null, occurred_at: occurredAtFor(editTime), edited_at: new Date().toISOString() })
            .eq('id', editingId);
        setSavingEdit(false);
        if (error) {
            console.error('Error editing update:', error);
            setActionError('That edit could not be saved. Please try again.');
            return;
        }
        setEditingId(null);
        loadAll();
    };

    const submitSummary = async () => {
        if (!sit || savingSummary) return;
        setSavingSummary(true);
        setActionError(null);
        const now = new Date().toISOString();
        const composed = summaryDraft.trim();
        const extra = sumExtra.trim();
        const { error } = await supabase
            .from('sits')
            .update({
                summary_text: composed || null,
                // The day's detail lives in the one composed box now;
                // the legacy per-topic fields stay null for new care.
                meals_text: null,
                nap_text: null,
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
            body: [composed, extra].filter(Boolean).join('\n') || 'Care summary shared.',
            occurred_at: now,
        });
        // Completing the booking fulfills its need (build #22): the
        // need leaves "Upcoming childcare needs" for "Filled requests"
        // instead of flipping to Expired. The RPC no-ops unless this
        // sit is completed and the caller is on it.
        if (sit.care_need_id) {
            const { error: fulfillError } = await supabase.rpc('fulfill_care_need', { p_sit_id: sit.id });
            if (fulfillError) console.error('Error fulfilling care need:', fulfillError);
        }
        await notifyOtherSide(
            'Your care summary is ready',
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} shared the summary for ${sit.children_names || 'your care'} — ${describeSitWhen(sit)}.`
        );
        // The summary emails to both parents are sent server-side
        // (build #41): a database trigger on the completion
        // transition above calls the send-summary-email function,
        // which loads the booking on the service role. They used to
        // be fired from here, un-awaited, carrying the sitter's own
        // access token — dead on any stale session since build #27's
        // auth gate, which is how a full care day ended with the
        // summary stored and both parent emails silently lost.
        setSavingSummary(false);
        loadAll();
    };

    // ── Cancel + no-show (wave 2) ─────────────────────────────────
    // Both go through SECURITY DEFINER RPCs that mirror
    // confirm_care's access model (build #29): the family creator
    // and the caregiver act directly; a co-parent needs 'full' on
    // the booking's request. The RPCs also write the other side's
    // notification server-side, so the notice survives this client
    // closing. Cancelling never deletes the booking — its row stays
    // as the record, status 'cancelled'.
    const doCancel = async () => {
        if (!sit || cancelling) return;
        setCancelling(true);
        setActionError(null);
        const { error } = await supabase.rpc('cancel_care_booking', {
            p_sit_id: sit.id,
            p_note: cancelNote.trim() || null,
        });
        setCancelling(false);
        if (error) {
            console.error('Error cancelling care:', error);
            setActionError(
                /access level/i.test(error.message || '')
                    ? 'Your access to this care does not include cancelling it.'
                    : 'This care could not be cancelled. Please try again.'
            );
            return;
        }
        setCancelOpen(false);
        setCancelNote('');
        loadAll();
    };

    const doReportNoShow = async () => {
        if (!sit || reportingNoShow) return;
        setReportingNoShow(true);
        setActionError(null);
        const { error } = await supabase.rpc('report_care_no_show', {
            p_sit_id: sit.id,
        });
        setReportingNoShow(false);
        if (error) {
            console.error('Error reporting no-show:', error);
            setActionError('That could not be noted. Please try again.');
            return;
        }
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

    // Wave 2 — who may cancel / note a no-show from this page: the
    // two principals, or a co-parent at 'full' (a booking with no
    // linked request keeps the pre-#29 default of 'full', exactly
    // as confirm_care treats it). The RPC re-checks all of this
    // server-side; the page only decides what to offer.
    const canActOnBooking = isCaregiver || isFamily
        || (isCoParent && (needAccess === 'full' || !sit.care_need_id));
    const canCancel = canActOnBooking && sit.status === 'confirmed';
    const scheduledStart = sit.sit_date
        ? new Date(`${sit.sit_date}T${(sit.start_time || '09:00').slice(0, 5)}:00`)
        : null;
    const startHasPassed = !!scheduledStart && !isNaN(scheduledStart.getTime()) && Date.now() >= scheduledStart.getTime();
    const canReportNoShow = canActOnBooking
        && sit.status === 'confirmed'
        && !sit.arrived_at
        && !sit.no_show_reported_at
        && startHasPassed;
    // Care details' effective open state (Dec 1 length pass): the
    // viewer's toggle wins; until they touch it, a booking that has
    // not started yet shows the packet (the sitter needs it at
    // arrival) and anything underway or finished folds it away.
    const careDetailsExpanded = careDetailsOpen ?? (sit.status === 'confirmed');
    // The Manage section exists only while the booking is live:
    // sharing rides a confirmed or in-progress booking, cancelling a
    // confirmed one, and the no-show note a confirmed one whose
    // start has passed.
    const showManage = canCancel || canReportNoShow
        || sit.status === 'confirmed' || sit.status === 'in_progress';
    // Cancellation policy (decided 2026-12-01): a family cancelling
    // within 24 hours of the start owes the sitter 1 hour at her
    // rate; outside 24 hours, no fee. The panel states the
    // consequence BEFORE anyone confirms — in dollars when the
    // booking's rate is known, as the bare rule when it is not.
    // Build #3: the rate is the BOOKING's own (sits.agreed_rate,
    // stamped at acceptance) — a profile edit since the booking can
    // never change what this cancellation costs. Legacy bookings
    // without the stamp fall back to the need's rate, then the
    // sitter's profile rate, the resolution the header also uses.
    // A sitter cancelling owes no fee; the same panel tells her
    // what the family would owe her in the mirror case, so both
    // sides read one policy.
    const bookingRate = sit.agreed_rate != null && Number(sit.agreed_rate) > 0 ? Number(sit.agreed_rate) : null;
    const agreedRate = bookingRate != null ? bookingRate : needRate != null && needRate > 0 ? needRate : profileRate;
    const hoursUntilStart = scheduledStart
        ? (scheduledStart.getTime() - Date.now()) / 3600000
        : null;
    const within24hOfStart = hoursUntilStart != null && hoursUntilStart < 24;
    const rateDollarText = agreedRate != null
        ? `$${Number.isInteger(agreedRate) ? String(agreedRate) : agreedRate.toFixed(2)}`
        : null;
    const cancelPolicyLine = isFamilySide
        ? within24hOfStart
            ? (rateDollarText
                ? `This care starts within 24 hours, so cancelling now means 1 hour at the sitter's rate is owed to the sitter — ${rateDollarText}.`
                : `This care starts within 24 hours, so cancelling now means 1 hour at the sitter's rate is owed to the sitter.`)
            : 'You are cancelling more than 24 hours before the start, so no cancellation fee is owed.'
        : within24hOfStart
            ? (rateDollarText
                ? `No fee is owed when you cancel. If the family cancelled within 24 hours of the start, they would owe you 1 hour at your rate — ${rateDollarText}.`
                : `No fee is owed when you cancel. If the family cancelled within 24 hours of the start, they would owe you 1 hour at your rate.`)
            : 'No fee is owed when you cancel — and none would be owed to you this far ahead either: the 1-hour fee only applies to a family cancelling within 24 hours of the start.';
    // A no-show can be noted once the scheduled start has passed
    // with no arrival confirmed. The start is read from the
    // booking's own date + start time (local wall time, as stored).
    // Who cancelled / reported, in this viewer's words.
    const memberNameFor = (memberId: string | null | undefined): string => {
        if (!memberId) return 'Someone on this care';
        if (memberId === myId) return 'You';
        if (memberId === sit.caregiver_member_id) return caregiver ? memberLabel(caregiver) : 'Your sitter';
        if (memberId === sit.family_member_id) return family ? memberLabel(family) : 'The family';
        return 'Someone on this care';
    };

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
    const emergency = parseEmergencyContact(family);
    const emergency2 = familyContact2;

    const packetSections: { title: string; lines: string[] }[] = [
        { title: 'Arrival & getting in', lines: arrivalLines },
        { title: 'WiFi & codes', lines: wifiLines },
        { title: 'Around the house', lines: houseLines },
    ].filter(s => s.lines.length > 0);

    // Play ideas for the day (build #22): the parent's picks ride on
    // the sit (copied at accept) or the need; the age-band care notes
    // come from the children's birthdays. The children's own brief
    // ALWAYS outranks these — the PlayIdeasCard near the top of the
    // page labels them as general suggestions.
    const chosenIdeaIds: string[] = (Array.isArray(sit.play_ideas) && sit.play_ideas.length > 0)
        ? sit.play_ideas
        : needPlayIdeas;
    const chosenIdeas = chosenIdeaIds
        .map(activityById)
        .filter((a): a is NonNullable<typeof a> => !!a);
    const kidBands = bandsForKids(kids);
    const doneActivityNames = new Set(
        updates.filter(u => u.kind === 'activity').map(u => (u.body || '').trim()),
    );

    // Feed honesty markers (build #22): an update whose stated time
    // is more than 15 minutes from when it was actually posted was
    // logged later — the feed says so, quietly.
    const loggedLater = (u: any) => {
        if (!u.occurred_at || !u.created_at) return false;
        return Math.abs(new Date(u.created_at).getTime() - new Date(u.occurred_at).getTime()) > 15 * 60 * 1000;
    };

    // Sitter-new-to-apps support (build #22): arrival confirmed but
    // nothing posted for over an hour → ONE gentle banner. And the
    // arrival nudge: updates exist but arrival was never confirmed.
    const nonArrivalUpdates = updates.filter(u => u.kind !== 'arrival' && u.kind !== 'summary');
    const showGentleBanner = isCaregiver
        && sit.status === 'in_progress'
        && !!sit.arrived_at
        && nonArrivalUpdates.length === 0
        && !gentleDismissed
        && (Date.now() - new Date(sit.arrived_at).getTime() > 60 * 60 * 1000);
    const showArrivalNudge = isCaregiver
        && (sit.status === 'confirmed' || sit.status === 'in_progress')
        && !sit.arrived_at
        && nonArrivalUpdates.length > 0;

    // ── The keepsake summary (build #39) ────────────────────────────
    // The completed summary renders through the ONE shared keepsake
    // component — the same card the public share page shows — built
    // from the stored session data, so every completed day wears the
    // new look, including days that ended before this build.
    const summaryUpdate = updates.find(u => u.kind === 'summary');
    let summaryClosingNote: string | null = null;
    if (summaryUpdate?.body) {
        const body = String(summaryUpdate.body).trim();
        const composed = String(sit.summary_text || '').trim();
        if (composed && body.startsWith(composed)) {
            summaryClosingNote = body.slice(composed.length).trim() || null;
        } else if (!composed) {
            summaryClosingNote = body || null;
        }
    }
    const summaryData: CareSummaryData = {
        title: summaryTitle(sit.children_names, sit.start_time, caregiver?.first_name || 'your sitter'),
        childNames: sit.children_names || '',
        sitterLabel: memberLabel(caregiver),
        sitterFirstName: caregiver?.first_name || 'your sitter',
        dateLabel: formatDateLong(sit.sit_date),
        timeLabel: sit.start_time && sit.end_time
            ? `${formatTime12(sit.start_time)} – ${formatTime12(sit.end_time)}`
            : '',
        mood: sit.mood || null,
        summaryText: sit.summary_text || null,
        mealsText: sit.meals_text || null,
        napText: sit.nap_text || null,
        closingNote: summaryClosingNote,
        highlights: updates
            .filter(u => u.kind !== 'summary' && u.kind !== 'photo')
            .map(u => ({
                time: formatUpdateTime(effectiveTime(u)),
                kind: u.kind,
                label: KIND_LABELS[u.kind] || 'Note',
                body: (u.body || '').trim(),
            })),
        photos: updates
            .filter(u => !!u.photo_url)
            .map(u => ({
                url: (u.photo_url as string).startsWith('http') ? (u.photo_url as string) : (photoUrls[u.photo_url as string] || ''),
                caption: (u.body || '').trim() || null,
            }))
            .filter(p => !!p.url),
    };

    const shareUrl = sit.summary_share_token
        ? `${window.location.origin}/shared-summary/${sit.summary_share_token}`
        : null;

    const createShareLink = async () => {
        if (!sit || shareBusy) return;
        setShareBusy(true);
        setShareNote(null);
        const { error } = await supabase.rpc('create_summary_share', { p_sit_id: sit.id });
        if (error) {
            console.error('Error creating summary share link:', error);
            setShareNote('The share link could not be created. Please try again.');
        }
        setShareBusy(false);
        await loadAll();
    };

    const revokeShareLink = async () => {
        if (!sit || shareBusy) return;
        setShareBusy(true);
        setShareNote(null);
        const { error } = await supabase.rpc('revoke_summary_share', { p_sit_id: sit.id });
        if (error) {
            console.error('Error turning off summary sharing:', error);
            setShareNote('Sharing could not be turned off. Please try again.');
        } else {
            setShareNote('Sharing is off — the link no longer works.');
        }
        setShareBusy(false);
        await loadAll();
    };

    const copyShareLink = async () => {
        if (!shareUrl) return;
        try {
            await navigator.clipboard.writeText(shareUrl);
            setShareNote('Link copied — send it to anyone you would like to see this summary.');
        } catch {
            setShareNote('Copy the link above to share this summary.');
        }
    };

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

    // ── Save the day's photos (build #44) ─────────────────────
    // The storage URLs the page already loads carry the day's
    // photos; adding the download parameter asks storage to hand
    // the file over as a download (with a filename) instead of a
    // preview, and the anchor's own download attribute covers the
    // browsers that honor it directly.
    const photoDownloadHref = (url: string, index: number) => {
        const name = `opeari-care-photo-${index + 1}.jpg`;
        return url.includes('?') ? `${url}&download=${name}` : `${url}?download=${name}`;
    };
    // "Save photos" walks the day's photos one anchor click at a
    // time, spaced so the browser treats them as separate saves.
    // Honest limit: some mobile browsers (Safari especially) may
    // only honor the first programmatic download — which is why
    // every photo also opens full size with its own Save photo
    // action. That per-photo path is the guaranteed one.
    const saveAllPhotos = async () => {
        for (let i = 0; i < summaryData.photos.length; i++) {
            const a = document.createElement('a');
            a.href = photoDownloadHref(summaryData.photos[i].url, i);
            a.download = `opeari-care-photo-${i + 1}.jpg`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (i < summaryData.photos.length - 1) {
                await new Promise(resolve => setTimeout(resolve, 400));
            }
        }
    };

    // ── The summary block (build #42) ─────────────────────────
    // On a completed day the keepsake IS the headline: this block
    // renders directly under the page header (see the return
    // below), and the updates feed and care details follow as
    // the supporting record. It is also the deep-link target
    // for every "Read the summary" button — id="summary", with
    // scroll-margin-top clearing the sticky header. During
    // active care it renders nothing, so the live day keeps its
    // feed-first order exactly as before.
    const summarySection = hasSummary ? (
        <div id="summary" style={{ scrollMarginTop: 96, display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* The keepsake (build #39): the summary as a
                shareable card — the same component the
                public share page renders. In-app its photos are
                tappable (build #44): each opens full size with
                a save action. The public page passes no handler
                and stays view-only. */}
            <SummaryKeepsake data={summaryData} onPhotoClick={setPhotoViewer} />
            {/* React to the sitter (build #44): the summary's
                answer — a heart and a thank-you note from the
                family side, seen by the sitter right here. */}
            {sit.status === 'completed' && (
                <SummaryReactions
                    sitId={sit.id}
                    myId={myId}
                    isFamilySide={isFamilySide}
                    isCaregiver={isCaregiver}
                    caregiverMemberId={sit.caregiver_member_id}
                    caregiverFirstName={caregiver?.first_name || 'your sitter'}
                    myFirstName={viewer?.member?.first_name || 'A parent'}
                    childFirstName={firstChildName(sit.children_names)}
                    whenLabel={describeSitWhen(sit)}
                    knownNames={{
                        ...(family ? { [sit.family_member_id]: memberLabel(family) } : {}),
                        ...(caregiver ? { [sit.caregiver_member_id]: memberLabel(caregiver) } : {}),
                    }}
                />
            )}
            <section style={cardStyle} className="summary-no-print">
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>Share this summary</h2>
                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 12px' }}>
                        {shareUrl
                            ? 'Anyone with this link can see the summary above — the photos, the highlights, and the thank-you. Your address, care details, and contact information are never included.'
                            : 'Private — only you and the people on this care can see this. The parent can also create a link to share just this summary — the photos and highlights, never your address, care details, or contact information.'}
                    </p>
                    {isFamily && (
                        shareUrl ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <input
                                    type="text"
                                    readOnly
                                    value={shareUrl}
                                    aria-label="Share link for this summary"
                                    onFocus={e => e.target.select()}
                                    style={{
                                        width: '100%', boxSizing: 'border-box',
                                        border: '2px solid #8BD7C7', borderRadius: 12,
                                        padding: '10px 12px', fontSize: 12.5, color: '#2F3E34',
                                        fontFamily: 'Inter, sans-serif', background: '#FFFAF5',
                                    }}
                                />
                                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        onClick={copyShareLink}
                                        style={{ ...pillButton, cursor: 'pointer' }}
                                    >
                                        Copy link
                                    </button>
                                    <button
                                        type="button"
                                        onClick={revokeShareLink}
                                        disabled={shareBusy}
                                        style={{
                                            background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                            fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                            cursor: shareBusy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        Turn off sharing
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <button
                                type="button"
                                onClick={createShareLink}
                                disabled={shareBusy}
                                style={{ ...pillButton, cursor: shareBusy ? 'wait' : 'pointer' }}
                            >
                                Share this summary
                            </button>
                        )
                    )}
                    {shareNote && (
                        <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.6, margin: '10px 0 0' }}>{shareNote}</p>
                    )}
                    <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            onClick={() => window.print()}
                            style={{
                                background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            Save as PDF
                        </button>
                        {summaryData.photos.length >= 2 && (
                            <button
                                type="button"
                                onClick={saveAllPhotos}
                                style={{
                                    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                    fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Save photos
                            </button>
                        )}
                    </div>
                    {summaryData.photos.length >= 2 && (
                        <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.6, margin: '10px 0 0' }}>
                            Bulk saving works best on a computer — on a phone, tap a photo to save it.
                        </p>
                    )}
                </div>
                <div style={{ borderTop: '1px solid #e8f5f0', marginTop: 18, paddingTop: 16 }}>
                    <ShareCareWith
                        sitId={sit.id}
                        familyMemberId={sit.family_member_id}
                        caregiverMemberId={sit.caregiver_member_id}
                        coParentMemberId={sit.co_parent_member_id}
                        onShared={loadAll}
                    />
                </div>
            </section>
        </div>
    ) : null;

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
                            background: sit.status === 'cancelled' ? '#FDECEA' : sit.status === 'completed' ? '#e8f5f0' : '#d8f5e5',
                            color: sit.status === 'cancelled' ? '#B3261E' : '#1E6B4E',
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
                        {bookingRate != null ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                Agreed rate: <strong style={{ color: '#1E6B4E' }}>{rateWithBasisText(bookingRate, sit.agreed_rate_basis_children)}</strong>
                            </p>
                        ) : needRate != null && needRate > 0 ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                Agreed rate: <strong style={{ color: '#1E6B4E' }}>${needRate}/hr</strong>
                            </p>
                        ) : profileRate != null && caregiver ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                {memberLabel(caregiver)}'s rate: <strong style={{ color: '#1E6B4E' }}>${profileRate}/hr</strong>
                            </p>
                        ) : null}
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

                {/* ── CANCELLED BANNER (wave 2) ────────────────────
                    A cancelled booking keeps its page — the record
                    is the point — and says so plainly at the top:
                    who cancelled, when, and the note they left. */}
                {sit.status === 'cancelled' && (
                    <section
                        aria-label="This care was cancelled"
                        style={{
                            background: '#FDECEA', border: '1.5px solid #B3261E', borderRadius: 16,
                            padding: '14px 16px', fontFamily: 'Inter, sans-serif',
                        }}
                    >
                        <p style={{ fontSize: 14, fontWeight: 700, color: '#B3261E', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                            This care was cancelled
                        </p>
                        <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                            Cancelled by {memberNameFor(sit.cancelled_by)}
                            {sit.cancelled_at ? ` · ${new Date(sit.cancelled_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}
                            .
                        </p>
                        {sit.cancellation_note && (
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '6px 0 0' }}>
                                {sit.cancelled_by === myId ? 'Your note' : 'Their note'}: “{sit.cancellation_note}”
                            </p>
                        )}
                    </section>
                )}

                {/* ── NO-SHOW (wave 2) ─────────────────────────────
                    Once the start has passed with no arrival, either
                    side can put the no-show on the record. Before
                    this, a no-show left no trace anywhere. */}
                {sit.no_show_reported_at && sit.status !== 'cancelled' && (
                    <section
                        aria-label="No-show noted"
                        style={{
                            background: '#FFF7F2', border: '1.5px solid #F8C3B3', borderRadius: 16,
                            padding: '12px 16px', fontFamily: 'Inter, sans-serif',
                        }}
                    >
                        <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                            <strong>No-show noted</strong> by {memberNameFor(sit.no_show_reported_by)} · {new Date(sit.no_show_reported_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. It stays on this booking's record.
                        </p>
                    </section>
                )}
                {/* ── SUMMARY (build #42): a completed day opens with
                    its summary — the feed and care details below are
                    the supporting record. Nothing renders here
                    during active care. ─────────────────────────── */}
                {summarySection}

                {/* ── SAFETY SURFACE (compression pass, Dec 1) ─────
                    One slim card holding the whole surface: every
                    child's allergies as a single line (SafetyStrip),
                    then — during care — one row of compact buttons
                    to reach the other side. It compresses but never
                    collapses: the worst-day audit's line is that a
                    stressed sitter must never hunt through a dropdown
                    to reach a parent, so the line and the buttons stay
                    visible. The action row is the contacts' single
                    home (micro-fix, Dec 1: an earlier pass repeated
                    them as full details in an expander — duplication
                    removed); the 911 guidance is one small muted line
                    under the row, nothing more.
                    Wave 1 (privacy truth) still governs the Call
                    button: it shows only when the counterpart has a
                    phone number on their profile AND has chosen to
                    share it (privacy_show_phone); messaging is always
                    available. Build #5 adds the explicit care-day
                    share beside it: a side that taps "Share my number
                    for today" shows their real number to the booking
                    counterpart (here and in the conversation) until
                    the end of the care day — that deliberate tap
                    outranks the profile setting for this booking. */}
                {(kids.length > 0 || ((sit.status === 'confirmed' || sit.status === 'in_progress') && otherParty)) && (
                    <section
                        aria-label="Allergies and emergency contacts"
                        style={{
                            background: '#FFF6F0', border: '1.5px solid #F8C3B3', borderRadius: 16,
                            padding: '11px 14px', boxShadow: '0 2px 10px rgba(30, 107, 78, 0.05)',
                        }}
                    >
                        <SafetyStrip kids={kids} />
                        {(sit.status === 'confirmed' || sit.status === 'in_progress') && otherParty && (
                            <>
                                {kids.length > 0 && (
                                    <div style={{ borderTop: '1px solid #FDECEA', marginTop: 10 }} />
                                )}
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: kids.length > 0 ? 10 : 0 }}>
                                    {/* Build #5: when the other side has shared
                                        their number for today, the number itself
                                        is the call path (it replaces the plain
                                        Call button — one way to call, no hunting). */}
                                    {otherNumberShared ? (
                                        <a
                                            href={`tel:${String(otherParty.phone).replace(/[^0-9+]/g, '')}`}
                                            style={{
                                                background: '#1E6B4E', color: '#fff', fontSize: 12.5, fontWeight: 700,
                                                padding: '7px 12px', borderRadius: 50, textDecoration: 'none',
                                                fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            Call {isCaregiver ? 'parent' : 'sitter'} · {formatPhoneDisplay(otherParty.phone)}
                                        </a>
                                    ) : otherParty.privacy_show_phone === true && (otherParty.phone || '').trim() && (
                                        <a
                                            href={`tel:${String(otherParty.phone).replace(/[^0-9+]/g, '')}`}
                                            style={{
                                                background: '#1E6B4E', color: '#fff', fontSize: 12.5, fontWeight: 700,
                                                padding: '7px 12px', borderRadius: 50, textDecoration: 'none',
                                                fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            Call {isCaregiver ? 'parent' : 'sitter'}
                                        </a>
                                    )}
                                    <Link
                                        to={`/messages?to=${otherParty.id}`}
                                        style={{
                                            background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                            fontSize: 12.5, fontWeight: 700, padding: '7px 12px', borderRadius: 50,
                                            textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        Message {isCaregiver ? 'parent' : 'sitter'}
                                    </Link>
                                    {/* Build #5: my care-day number share toggle. */}
                                    {canToggleShare && (myPhone || '').trim() && (
                                        <button
                                            type="button"
                                            onClick={toggleNumberShare}
                                            disabled={numberShareBusy}
                                            style={{
                                                background: myNumberShared ? '#1E6B4E' : '#fff',
                                                color: myNumberShared ? '#fff' : '#1E6B4E',
                                                border: '2px solid #8BD7C7',
                                                fontSize: 12.5, fontWeight: 700, padding: '7px 12px', borderRadius: 50,
                                                cursor: numberShareBusy ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {numberShareBusy
                                                ? 'Sharing...'
                                                : myNumberShared
                                                    ? 'Your number is shared for today — tap to stop'
                                                    : 'Share my number for today'}
                                        </button>
                                    )}
                                    {canToggleShare && !(myPhone || '').trim() && (
                                        <span style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', alignSelf: 'center' }}>
                                            Add your phone number in Settings to share it on a care day.
                                        </span>
                                    )}
                                    {emergency?.phoneHref && (
                                        <a
                                            href={emergency.phoneHref}
                                            style={{
                                                background: '#fff', color: '#9A4A2F', border: '2px solid #F8C3B3',
                                                fontSize: 12.5, fontWeight: 700, padding: '7px 12px', borderRadius: 50,
                                                textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            Call {emergency.name} (emergency contact)
                                        </a>
                                    )}
                                    {emergency2?.phoneHref && (
                                        <a
                                            href={emergency2.phoneHref}
                                            style={{
                                                background: '#fff', color: '#9A4A2F', border: '2px solid #F8C3B3',
                                                fontSize: 12.5, fontWeight: 700, padding: '7px 12px', borderRadius: 50,
                                                textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            Call {emergency2.name} (emergency contact)
                                        </a>
                                    )}
                                </div>
                                <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '10px 0 0' }}>
                                    In an emergency, call 911 first — then the parents.
                                </p>
                                {myNumberShared && (
                                    <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        Your number is visible to {(otherParty?.first_name || '').trim() || (isCaregiver ? 'the family' : 'your sitter')} until the end of today.
                                    </p>
                                )}
                                {numberShareNote && (
                                    <p style={{ fontSize: 12, color: '#9A4A2F', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        {numberShareNote}
                                    </p>
                                )}
                            </>
                        )}
                    </section>
                )}

                {/* ── CARE UPDATES (top — on the day, the feed is the page) ── */}
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>Care updates</h2>
                    {updates.length === 0 ? (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {sit.status === 'cancelled'
                                ? 'No updates were posted for this care.'
                                : isCaregiver
                                    ? 'No updates yet. Post the first one below.'
                                    : `No updates yet — ${caregiver?.first_name || 'your sitter'} will post here during the day.`}
                        </p>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            {updates.map(u => {
                                const mine = !!myId && u.author_member_id === myId;
                                const editable = mine && u.kind !== 'arrival' && u.kind !== 'summary';
                                // Urgent updates (wave 2) render as their
                                // own unmistakable block — the deep-red
                                // treatment, so a parent scanning the
                                // feed can never mistake one for a note.
                                const isUrgent = u.kind === 'urgent';
                                return (
                                <div key={u.id} style={{
                                    fontFamily: 'Inter, sans-serif',
                                    ...(isUrgent ? {
                                        background: '#FDECEA', border: '1.5px solid #B3261E',
                                        borderRadius: 12, padding: '10px 12px',
                                    } : {}),
                                }}>
                                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 3, flexWrap: 'wrap' }}>
                                        <span style={{
                                            ...(KIND_CHIP_STYLES[u.kind] || KIND_CHIP_STYLES.note),
                                            fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 50,
                                            fontFamily: 'Comfortaa, sans-serif',
                                        }}>
                                            {KIND_LABELS[u.kind] || 'Note'}
                                        </span>
                                        <span style={{ fontSize: 12, color: '#546E5C' }}>{formatUpdateTime(effectiveTime(u))}</span>
                                        {u.edited_at && (
                                            <span style={{ fontSize: 11, color: '#8A9A90', fontStyle: 'italic' }}>Edited</span>
                                        )}
                                        {loggedLater(u) && (
                                            <span style={{ fontSize: 11, color: '#8A9A90', fontStyle: 'italic' }}>logged later</span>
                                        )}
                                        {editable && editingId !== u.id && (
                                            <button
                                                type="button"
                                                onClick={() => startEdit(u)}
                                                style={{
                                                    background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                                                    fontSize: 12, fontWeight: 700, color: '#1E6B4E',
                                                    fontFamily: 'Comfortaa, sans-serif', textDecoration: 'underline',
                                                }}
                                            >
                                                Edit
                                            </button>
                                        )}
                                    </div>
                                    {u.photo_url && (u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]) && (
                                        <img
                                            src={u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]}
                                            alt="Photo shared by the sitter during the day"
                                            style={{ maxWidth: '100%', borderRadius: 12, marginBottom: 6 }}
                                        />
                                    )}
                                    {editingId === u.id ? (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                                            <textarea
                                                value={editText}
                                                onChange={e => setEditText(e.target.value)}
                                                rows={2}
                                                aria-label="Edit this update"
                                                style={{
                                                    width: '100%', boxSizing: 'border-box',
                                                    border: '2px solid #8BD7C7', borderRadius: 12,
                                                    padding: '10px 12px', fontSize: 14, color: '#2F3E34',
                                                    fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                                    outlineColor: '#1E6B4E', background: '#fff',
                                                }}
                                            />
                                            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                                <label style={{ fontSize: 12, color: '#546E5C', fontWeight: 600 }}>
                                                    Time{' '}
                                                    <input
                                                        type="time"
                                                        value={editTime}
                                                        onChange={e => setEditTime(e.target.value)}
                                                        aria-label="Time this happened"
                                                        style={{
                                                            border: '2px solid #8BD7C7', borderRadius: 10,
                                                            padding: '6px 8px', fontSize: 13, color: '#2F3E34',
                                                            fontFamily: 'Inter, sans-serif', background: '#fff',
                                                        }}
                                                    />
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={saveEdit}
                                                    disabled={savingEdit}
                                                    style={{
                                                        background: '#1E6B4E', color: '#fff', border: 'none',
                                                        fontSize: 12, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                                        cursor: savingEdit ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                    }}
                                                >
                                                    {savingEdit ? 'Saving…' : 'Save'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setEditingId(null)}
                                                    style={{
                                                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                                        fontSize: 12, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                    }}
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    ) : u.body ? (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0, whiteSpace: 'pre-wrap' }}>{u.body}</p>
                                    ) : null}
                                    {(isFamilySide || isCaregiver) && myId && (
                                        <UpdateReaction
                                            sitId={sit.id}
                                            sitUpdateId={u.id}
                                            reactions={updateReactions.filter(r => r.sit_update_id === u.id)}
                                            myId={myId}
                                            canReact={isFamilySide}
                                            isCaregiver={isCaregiver}
                                            caregiverMemberId={sit.caregiver_member_id}
                                            myFirstName={viewer?.member?.first_name || 'A parent'}
                                            updateLabel={(KIND_LABELS[u.kind] || 'note').toLowerCase()}
                                            childFirstName={firstChildName(sit.children_names)}
                                            whenLabel={describeSitWhen(sit)}
                                            knownFirstNames={{
                                                ...(family?.first_name ? { [sit.family_member_id]: family.first_name } : {}),
                                                ...(caregiver?.first_name ? { [sit.caregiver_member_id]: caregiver.first_name } : {}),
                                            }}
                                            onChanged={loadUpdateReactions}
                                        />
                                    )}
                                </div>
                                );
                            })}
                        </div>
                    )}

                    {showArrivalNudge && arrivalOpen && (
                        <div style={{ marginTop: 16, background: '#FFF7F2', border: '1px solid #F8C3B3', borderRadius: 12, padding: '12px 14px', fontFamily: 'Inter, sans-serif' }}>
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: '0 0 8px' }}>
                                You've posted updates, but arrival isn't confirmed yet — tap below so the family knows you're here.
                            </p>
                            <button
                                type="button"
                                onClick={confirmArrival}
                                disabled={arriving}
                                style={{
                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                    fontSize: 12, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                    cursor: arriving ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Confirm arrival
                            </button>
                        </div>
                    )}

                    {showGentleBanner && (
                        <div style={{ marginTop: 16, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 12, padding: '12px 14px', fontFamily: 'Inter, sans-serif', display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between' }}>
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: 0 }}>
                                Everything okay? A quick update reassures the family.
                            </p>
                            <button
                                type="button"
                                onClick={() => setGentleDismissed(true)}
                                aria-label="Dismiss"
                                style={{ background: 'none', border: 'none', fontSize: 16, lineHeight: 1, color: '#546E5C', cursor: 'pointer', padding: 2 }}
                            >
                                ×
                            </button>
                        </div>
                    )}

                    {canRunSit && (
                        <div style={{ marginTop: 20, borderTop: '1px solid #e8f5f0', paddingTop: 16 }}>
                            {/* ── Urgent mode (wave 2) ─────────────
                                One tap arms it: the composer turns to
                                the urgent treatment, and posting sends
                                the update as 'urgent' — an immediate
                                email to both parents plus a
                                high-priority notification, instead of
                                a quiet row in this feed. It is placed ABOVE
                                the everyday kind chips so it never
                                reads as just another update type. */}
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
                                <button
                                    type="button"
                                    aria-pressed={urgentMode}
                                    onClick={() => setUrgentMode(m => !m)}
                                    style={{
                                        background: urgentMode ? '#B3261E' : '#FDECEA',
                                        color: urgentMode ? '#fff' : '#B3261E',
                                        border: '2px solid #B3261E',
                                        fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    Needs attention now
                                </button>
                                <span style={{ fontSize: 12, color: urgentMode ? '#B3261E' : '#546E5C', fontFamily: 'Inter, sans-serif', fontWeight: urgentMode ? 700 : 400 }}>
                                    {urgentMode
                                        ? 'Urgent: this emails the parents the moment you post.'
                                        : 'For illness, injury, or a problem at the house — emails the parents right away.'}
                                </span>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                {UPDATE_KINDS.map(k => {
                                    const selected = draftKind === k.value;
                                    const chip = KIND_CHIP_STYLES[k.value] || KIND_CHIP_STYLES.note;
                                    return (
                                    <button
                                        key={k.value}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() => {
                                            // Picking an everyday kind steps
                                            // back out of urgent mode.
                                            setUrgentMode(false);
                                            setDraftKind(k.value);
                                            if (k.value !== 'photo') setPhotoFile(null);
                                        }}
                                        style={{
                                            ...(selected ? chip : { background: '#fff', color: '#1E6B4E' }),
                                            border: '2px solid #8BD7C7',
                                            fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {k.label}
                                    </button>
                                    );
                                })}
                            </div>
                            {draftKind === 'diaper' && (
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                    {DIAPER_QUICK.map(q => (
                                        <button
                                            key={q}
                                            type="button"
                                            aria-pressed={draftText === q}
                                            onClick={() => setDraftText(q)}
                                            style={{
                                                background: draftText === q ? '#F9E3D2' : '#fff',
                                                color: '#17573F',
                                                border: draftText === q ? '2px solid #E8A87C' : '2px solid #F9E3D2',
                                                fontSize: 12, fontWeight: 700, padding: '8px 18px', borderRadius: 50,
                                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {q}
                                        </button>
                                    ))}
                                    <span style={{ fontSize: 12, color: '#546E5C', alignSelf: 'center' }}>
                                        One tap — or add a note below.
                                    </span>
                                </div>
                            )}
                            <textarea
                                value={draftText}
                                onChange={e => setDraftText(e.target.value)}
                                rows={3}
                                aria-label="Write an update for the family"
                                placeholder={urgentMode
                                    ? 'What needs attention? The parents are emailed as soon as you post…'
                                    : draftKind === 'photo' ? 'Add a caption for the photo (optional)…' : 'Write an update for the family…'}
                                style={{
                                    width: '100%', boxSizing: 'border-box',
                                    border: urgentMode ? '2px solid #B3261E' : '2px solid #8BD7C7', borderRadius: 12,
                                    padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                    fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                    outlineColor: urgentMode ? '#B3261E' : '#1E6B4E', background: '#fff',
                                }}
                            />
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
                                <label style={{ fontSize: 12.5, color: '#546E5C', fontWeight: 600, fontFamily: 'Inter, sans-serif' }}>
                                    Time{' '}
                                    <input
                                        type="time"
                                        value={draftTime}
                                        onChange={e => setDraftTime(e.target.value)}
                                        aria-label="Time this happened (leave blank for now)"
                                        style={{
                                            border: '2px solid #8BD7C7', borderRadius: 10,
                                            padding: '7px 9px', fontSize: 13, color: '#2F3E34',
                                            fontFamily: 'Inter, sans-serif', background: '#fff',
                                        }}
                                    />
                                </label>
                                <span style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif' }}>
                                    Leave blank for now — set it if you're logging something from earlier.
                                </span>
                            </div>
                            {!urgentMode && draftKind === 'photo' && (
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
                                disabled={posting || (urgentMode
                                    ? !draftText.trim()
                                    : (!draftText.trim() && !(draftKind === 'photo' && photoFile)))}
                                style={{
                                    ...pillButton, marginTop: 12,
                                    ...(urgentMode ? { background: '#B3261E' } : {}),
                                    opacity: posting || (urgentMode
                                        ? !draftText.trim()
                                        : (!draftText.trim() && !(draftKind === 'photo' && photoFile))) ? 0.55 : 1,
                                    cursor: posting ? 'wait' : 'pointer',
                                }}
                            >
                                {urgentMode ? 'Send urgent update' : 'Post update'}
                            </button>
                            {composerNote && (
                                <p role="alert" style={{ fontSize: 12, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '10px 0 0' }}>
                                    {composerNote}
                                </p>
                            )}
                        </div>
                    )}
                </section>

                {/* ── CARE DETAILS (collapsible, Dec 1 length pass) ──
                    The packet: arrival, codes, house notes, emergency
                    contacts. Expanded by default before care starts —
                    the sitter needs it at arrival — and collapsed once
                    care is underway; the safety strip above never
                    folds either way. */}
                <DisclosureSection
                    title="Care details"
                    open={careDetailsExpanded}
                    onToggle={() => setCareDetailsOpen(!careDetailsExpanded)}
                >

                    {/* Play ideas render further down, in their
                        own collapsible section (Dec 1 length pass). */}

                    {packetSections.map(section => {
                        // After care ends, entry codes and the WiFi
                        // password don't sit on screen forever (build
                        // #22): the WiFi & codes section is masked
                        // behind a deliberate reveal. The address stays
                        // visible for the participants' records.
                        const masked = section.title === 'WiFi & codes' && sit.status === 'completed' && !codesRevealed;
                        return (
                        <div key={section.title} style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                {section.title}
                            </h3>
                            {masked ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                                        Hidden now that care has ended.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => setCodesRevealed(true)}
                                        style={{
                                            background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                            fontSize: 12, fontWeight: 700, padding: '7px 16px', borderRadius: 50,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        Show
                                    </button>
                                </div>
                            ) : (
                                section.lines.map((line, idx) => (
                                    <p key={idx} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                        {line}
                                    </p>
                                ))
                            )}
                        </div>
                        );
                    })}

                    {(emergency || emergency2) && (
                        <div style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                Emergency
                            </h3>
                            <p style={{ fontSize: 13.5, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.6, margin: '0 0 8px' }}>
                                In an emergency, call 911 first — then the parents.
                            </p>
                            {[emergency, emergency2].filter((c): c is ParsedEmergencyContact => !!c).map((contact, ci) => (
                                <div key={ci} style={{ marginTop: ci > 0 ? 12 : 0 }}>
                                    <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 2px' }}>
                                        <strong>{contact.name}</strong>
                                        {contact.relationship && (
                                            <span style={{ color: '#546E5C' }}> · {contact.relationship}</span>
                                        )}
                                    </p>
                                    {contact.phoneDisplay && (
                                        <p style={{ fontSize: 14, margin: 0 }}>
                                            {contact.phoneHref ? (
                                                <a href={contact.phoneHref} style={{ color: '#1E6B4E', fontWeight: 700 }}>
                                                    {contact.phoneDisplay}
                                                </a>
                                            ) : contact.phoneDisplay}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </DisclosureSection>

                {/* ── GOOD TO KNOW (collapsible) ───────────────────
                    Each child's notes as glance cards — everything
                    beyond the pinned allergies, one tap away. */}
                <DisclosureSection
                    title="Good to know"
                    open={goodToKnowOpen}
                    onToggle={() => setGoodToKnowOpen(o => !o)}
                >
                        {kids.length > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                {kids.map((kid, i) => (
                                    <KidCareCard key={kid.id} kid={kid} index={i} defaultOpen={kids.length === 1} />
                                ))}
                            </div>
                        ) : (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                                {sit.children_names ? `Children: ${sit.children_names}` : 'Child details are in the family profile.'}
                            </p>
                        )}
                </DisclosureSection>

                {/* ── PLAY IDEAS (collapsible) ─────────────────────
                    An offer, not a content block: folded away until
                    someone wants an idea. */}
                {(sit.status === 'confirmed' || sit.status === 'in_progress') && (chosenIdeas.length > 0 || kidBands.length > 0) && (
                    <DisclosureSection
                        title="Play ideas"
                        open={playIdeasOpen}
                        onToggle={() => setPlayIdeasOpen(o => !o)}
                    >
                        <PlayIdeasCard
                            chosenIdeas={chosenIdeas}
                            kidBands={kidBands}
                            doneActivityNames={doneActivityNames}
                            canMarkDone={canRunSit}
                            onMarkDone={idea => postActivityDone(idea.id)}
                            postingIdea={postingIdea}
                        />
                    </DisclosureSection>
                )}

                {/* ── END CARE (the summary itself renders under the header — build #42) ── */}
                {!hasSummary && canRunSit ? (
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
                            <div>
                                <label htmlFor="sum-composed" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>
                                    The summary — written from today's updates. Edit anything before you share it.
                                </label>
                                <textarea
                                    id="sum-composed"
                                    value={summaryDraft}
                                    onChange={e => { setSummaryDraft(e.target.value); setSummaryEdited(true); }}
                                    rows={6}
                                    placeholder="As you post updates — meals, naps, activities — the summary writes itself here."
                                    style={{
                                        width: '100%', boxSizing: 'border-box',
                                        border: '2px solid #8BD7C7', borderRadius: 12,
                                        padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                        fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                        outlineColor: '#1E6B4E', background: '#fff',
                                        lineHeight: 1.6,
                                    }}
                                />
                            </div>
                            <div>
                                <label htmlFor="sum-extra" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>Anything else (optional)</label>
                                <textarea
                                    id="sum-extra"
                                    value={sumExtra}
                                    onChange={e => setSumExtra(e.target.value)}
                                    rows={2}
                                    placeholder="A note for the family that isn't in the updates…"
                                    style={{
                                        width: '100%', boxSizing: 'border-box',
                                        border: '2px solid #8BD7C7', borderRadius: 12,
                                        padding: '12px 14px', fontSize: 14, color: '#2F3E34',
                                        fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                        outlineColor: '#1E6B4E', background: '#fff',
                                    }}
                                />
                            </div>
                            {nonArrivalUpdates.length === 0 && !emptyFeedConfirmed ? (
                                <div style={{ background: '#FFF7F2', border: '1px solid #F8C3B3', borderRadius: 12, padding: '12px 14px' }}>
                                    <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: '0 0 10px' }}>
                                        No updates were logged today — add a quick note about the day above, or end care without one.
                                    </p>
                                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            onClick={() => setEmptyFeedConfirmed(true)}
                                            style={{
                                                background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                                fontSize: 12, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            End care anyway
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={submitSummary}
                                    disabled={savingSummary}
                                    style={{ ...pillButton, alignSelf: 'flex-start', cursor: savingSummary ? 'wait' : 'pointer' }}
                                >
                                    Share summary & end care
                                </button>
                            )}
                        </div>
                    </section>
                ) : null}

                {/* The shareable moment gets its OWN block (build
                    #22): the invite used to render nested inside the
                    summary card AND in the footer — one instance per
                    page, never nested. */}
                {hasSummary && (
                    <section style={cardStyle}>
                        <InvitePrompt compact />
                    </section>
                )}

                {/* ── HOW DID IT GO (reflections, after care ends) ───── */}
                {sit.status === 'completed' && (isFamilySide || isCaregiver) && (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>How did it go?</h2>
                        <div style={{ fontFamily: 'Inter, sans-serif', display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {myReflectionRow.at ? (
                                <div>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 4px', fontWeight: 600 }}>Your reflection</p>
                                    <p style={{ fontSize: 15, color: STAR_COLOR, margin: '0 0 4px', letterSpacing: 2 }} aria-label={`${myReflectionRow.stars} out of 5 stars`}>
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
                                    <p style={{ fontSize: 15, color: STAR_COLOR, margin: '0 0 4px', letterSpacing: 2 }} aria-label={`${otherReflectionRow.stars} out of 5 stars`}>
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

                {/* ── MANAGE THIS BOOKING (collapsible, bottom) ──
                    Sharing, cancelling and no-show noting live down
                    here, folded away: nothing destructive lives in
                    prime real estate, and everything is still two
                    taps away. (The cancelled banner up top is state,
                    not management, and stays up top.) */}
                {showManage && (
                    <DisclosureSection
                        title="Manage this booking"
                        open={manageOpen}
                        onToggle={() => setManageOpen(o => !o)}
                    >
                    {(sit.status === 'confirmed' || sit.status === 'in_progress') && (
                        <div>
                            <ShareCareWith
                                sitId={sit.id}
                                familyMemberId={sit.family_member_id}
                                caregiverMemberId={sit.caregiver_member_id}
                                coParentMemberId={sit.co_parent_member_id}
                                onShared={loadAll}
                            />
                        </div>
                    )}

                    {/* ── Cancel this care (wave 2; in Manage
                        since the Dec 1 length pass) ── the confirm
                        panel says plainly what happens: the other
                        side is told right away, and the booking
                        stays on record. */}
                    {canCancel && !cancelOpen && (
                        <div style={{ marginTop: 14 }}>
                            <button
                                type="button"
                                onClick={() => setCancelOpen(true)}
                                style={{
                                    background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                                    fontSize: 13, fontWeight: 700, color: '#B3261E',
                                    fontFamily: 'Comfortaa, sans-serif', textDecoration: 'underline',
                                }}
                            >
                                Cancel this care
                            </button>
                        </div>
                    )}
                    {canCancel && cancelOpen && (
                        <div style={{ marginTop: 14, background: '#FDECEA', border: '1.5px solid #B3261E', borderRadius: 12, padding: '14px 16px', fontFamily: 'Inter, sans-serif' }}>
                            <p style={{ fontSize: 14, fontWeight: 700, color: '#B3261E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                                Cancel this care?
                            </p>
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                {otherDisplayName} is told right away. The booking stays on record as cancelled — nothing is deleted.
                            </p>
                            <p style={{ fontSize: 13, fontWeight: 600, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                {cancelPolicyLine}
                            </p>
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                The email to {otherDisplayName} includes your phone number, so they can reach you about the change.
                            </p>
                            <textarea
                                value={cancelNote}
                                onChange={e => setCancelNote(e.target.value)}
                                rows={2}
                                aria-label={`A note for ${otherDisplayName} (optional)`}
                                placeholder={`A note for ${otherDisplayName} (optional)…`}
                                style={{
                                    width: '100%', boxSizing: 'border-box',
                                    border: '2px solid #B3261E', borderRadius: 12,
                                    padding: '10px 12px', fontSize: 14, color: '#2F3E34',
                                    fontFamily: 'Inter, sans-serif', resize: 'vertical',
                                    outlineColor: '#B3261E', background: '#fff', marginBottom: 10,
                                }}
                            />
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={doCancel}
                                    disabled={cancelling}
                                    style={{
                                        background: '#B3261E', color: '#fff', border: 'none',
                                        fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                        cursor: cancelling ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {cancelling ? 'Cancelling…' : 'Yes, cancel this care'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCancelOpen(false)}
                                    disabled={cancelling}
                                    style={{
                                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                        fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    Keep this care
                                </button>
                            </div>
                        </div>
                    )}
                    {actionError && (
                        <p style={{ fontSize: 13, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '12px 0 0' }}>{actionError}</p>
                    )}

                {canReportNoShow && (
                    <section
                        aria-label="Note a no-show"
                        style={{
                            background: '#FFF7F2', border: '1.5px solid #F8C3B3', borderRadius: 16,
                            padding: '12px 16px', fontFamily: 'Inter, sans-serif', marginTop: 16,
                        }}
                    >
                        <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                            This care was scheduled to start at {sit.start_time ? formatTime12(sit.start_time) : 'the planned time'}, and arrival was never confirmed. If {otherDisplayName} did not show up, you can note that here — {otherDisplayName} is told, and it stays on this booking's record.
                        </p>
                        <button
                            type="button"
                            onClick={doReportNoShow}
                            disabled={reportingNoShow}
                            style={{
                                background: '#fff', color: '#B3261E', border: '2px solid #B3261E',
                                fontSize: 13, fontWeight: 700, padding: '10px 20px', borderRadius: 50,
                                cursor: reportingNoShow ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            {reportingNoShow ? 'Noting…' : 'Note a no-show'}
                        </button>
                    </section>
                )}
                    </DisclosureSection>
                )}
            </div>

            {/* ── Full-size photo viewer (build #44) ─────────────
                A keepsake photo, opened: the photo itself, its
                caption, and its own Save photo action — the
                guaranteed per-photo save path on any phone. */}
            {photoViewer !== null && summaryData.photos[photoViewer] && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Photo from the day, full size"
                    onClick={() => setPhotoViewer(null)}
                    style={{
                        position: 'fixed', inset: 0, zIndex: 1000,
                        background: 'rgba(23, 87, 63, 0.95)',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                        padding: 20, boxSizing: 'border-box',
                    }}
                >
                    <img
                        src={summaryData.photos[photoViewer].url}
                        alt={summaryData.photos[photoViewer].caption || 'A photo from the day'}
                        onClick={e => e.stopPropagation()}
                        style={{
                            maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain',
                            borderRadius: 16, boxShadow: '0 18px 48px rgba(0, 0, 0, 0.35)',
                            background: '#FFFAF5',
                        }}
                    />
                    {summaryData.photos[photoViewer].caption && (
                        <p style={{ color: '#FFFAF5', fontSize: 14, lineHeight: 1.6, margin: '16px 0 0', textAlign: 'center', fontFamily: 'Inter, sans-serif', maxWidth: 480 }}>
                            {summaryData.photos[photoViewer].caption}
                        </p>
                    )}
                    <p style={{ color: '#8BD7C7', fontSize: 12.5, fontWeight: 700, margin: '10px 0 0', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.4 }}>
                        {photoViewer + 1} of {summaryData.photos.length}
                    </p>
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 18 }}
                    >
                        {summaryData.photos.length > 1 && (
                            <button
                                type="button"
                                aria-label="Previous photo"
                                onClick={() => setPhotoViewer((photoViewer - 1 + summaryData.photos.length) % summaryData.photos.length)}
                                style={{
                                    background: 'transparent', color: '#FFFAF5', border: '2px solid #8BD7C7',
                                    fontSize: 15, fontWeight: 700, width: 46, height: 46, borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                &larr;
                            </button>
                        )}
                        <a
                            href={photoDownloadHref(summaryData.photos[photoViewer].url, photoViewer)}
                            download={`opeari-care-photo-${photoViewer + 1}.jpg`}
                            style={{
                                ...pillButton, textDecoration: 'none',
                                display: 'inline-flex', alignItems: 'center',
                                background: '#FFFAF5', color: '#1E6B4E',
                                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
                            }}
                        >
                            Save photo
                        </a>
                        {summaryData.photos.length > 1 && (
                            <button
                                type="button"
                                aria-label="Next photo"
                                onClick={() => setPhotoViewer((photoViewer + 1) % summaryData.photos.length)}
                                style={{
                                    background: 'transparent', color: '#FFFAF5', border: '2px solid #8BD7C7',
                                    fontSize: 15, fontWeight: 700, width: 46, height: 46, borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                &rarr;
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setPhotoViewer(null)}
                            style={{
                                background: 'transparent', color: '#FFFAF5', border: '2px solid #8BD7C7',
                                fontSize: 13, fontWeight: 700, padding: '12px 22px', borderRadius: 50,
                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            Close
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
