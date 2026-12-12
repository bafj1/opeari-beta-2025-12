import { useState, useEffect, useCallback, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import type { CSSProperties, ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import {
    buildIcs, describeSitWhen, downloadIcs, formatDateLong,
    formatTime12, memberLabel, rateWithBasisText, sitStatusLabel,
} from '../lib/sitHelpers';
import { formatPhoneDisplay, localTodayStr } from '../lib/contactMasking';
import { activityById, bandsForKids } from '../lib/playIdeas';
import { CARE_PHOTO_MAX_DIMENSION, preparePhoto, uploadPhotoVerified } from '../lib/photoUpload';
import InvitePrompt from '../components/common/InvitePrompt';
import PhotoLightbox from '../components/common/PhotoLightbox';
import SitConfirmBar, { careStartDate } from '../components/sits/SitConfirmBar';
import BriefConfirmBar from '../components/sits/BriefConfirmBar';
import ShareCareWith from '../components/sits/ShareCareWith';
import SummaryKeepsake, { firstChildName, summaryTitle, type CareSummaryData, type NightLead } from '../components/sits/SummaryKeepsake';
import SummaryReactions from '../components/sits/SummaryReactions';
import UpdateReaction, { type UpdateReactionRow } from '../components/sits/UpdateReaction';
import { FarePanel, KidCareCard, PlayIdeasCard, SafetyStrip, allergenLabel, kidName, kidNapGlance } from '../components/sits/CareBrief';
import TellOpeari from '../components/sits/TellOpeari';
import type { Lang } from '../lib/sitHelpers';
import { strings, useLang } from '../lib/i18n';

// ── The care page ────────────────────────────────────────────────────────
// One route (/sits/:id), opened by both participants. Everything on it —
// header, updates feed, care details, summary — reads from the sits row
// and its sit_updates, so the family and the sitter are always looking
// at the same facts. What differs by role is only the actions: the
// sitter confirms arrival, posts updates and writes the summary; the
// family reads.
//
// Page structure (Dec 1 length pass; Round 6, Dec 2): header,
// state banners, the pinned safety surface (allergies +
// emergency contacts), then Care updates — on the day, the feed
// is the page, and the composer now LEADS it so the urgent path
// never sinks (Round 6 fix 2). Everything else is reference and
// folds away: Care details, Good to know and Play ideas are
// collapsible sections under the feed, and the booking’s
// management actions (share, cancel, no-show, contact Opeari)
// live in a quiet row of text links at the very bottom (fix 7).
// While care is live, a slim safety strip pins under the app
// header once the safety card scrolls away (fix 1). A completed
// day still opens with its summary, above the safety surface —
// for a finished day, the summary is the point.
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

// Overnight / doula care (2026-12-05): a night with a newborn is not
// a day of childcare, so the composer offers the kinds that describe
// the night — feeds, diapers, sleep stretches, settling, and mom's
// rest — over the same photo + note paths. The stored kind values
// are admitted by the sit_updates kind CHECK (migration
// 20261205060000). Wording describes care, never medical status.
const OVERNIGHT_UPDATE_KINDS: { value: string; label: string }[] = [
    { value: 'feed', label: 'Feed' },
    { value: 'diaper', label: 'Diaper' },
    { value: 'sleep', label: 'Sleep stretch' },
    { value: 'settled', label: 'Settled in' },
    { value: 'resting', label: 'Resting (for mom)' },
    { value: 'photo', label: 'Photo' },
    { value: 'note', label: 'Note' },
];

// The session's kind of care: the sit's own service_type wins, then
// the booked need's — either may carry the stamp depending on the
// path that created the booking. Anything unrecognized (including
// the 'childcare' default and pet care, which has no care-day
// composer of its own yet) renders exactly as childcare does today.
const OVERNIGHT_SERVICE_TYPES = new Set(['birth_doula', 'postpartum_doula', 'night_nurse']);
function sessionServiceType(sitType: unknown, needType: unknown): string {
    for (const t of [sitType, needType]) {
        if (typeof t === 'string' && t && t !== 'childcare') return t;
    }
    return 'childcare';
}
function isOvernightServiceType(t: string): boolean {
    return OVERNIGHT_SERVICE_TYPES.has(t);
}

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
    feed: 'Feed',
    sleep: 'Sleep stretch',
    settled: 'Settled in',
    resting: 'Resting',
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
    // Overnight kinds wear the same palette as their daytime kin:
    // a feed reads like a meal, a sleep stretch like a nap.
    feed: { background: '#1E6B4E', color: '#fff' },
    sleep: { background: '#8BD7C7', color: '#17573F' },
    settled: { background: '#F8C3B3', color: '#17573F' },
    resting: { background: '#e8f5f0', color: '#17573F' },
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

// Batch 2: the booked end of a booking as an instant — its own
// date + end time read as local wall time, the same reading the
// rest of this page gives the stored times. Null when the booking
// carries no usable end.
function bookedEndMs(s: any): number | null {
    if (!s?.sit_date || !s?.end_time) return null;
    const dt = new Date(`${s.sit_date}T${String(s.end_time).slice(0, 5)}:00`);
    return isNaN(dt.getTime()) ? null : dt.getTime();
}

// Batch 2: ending more than this far past the booked end asks the
// family to confirm the leave time; inside it, her time stands.
const END_CONFIRM_GRACE_MS = 15 * 60 * 1000;

// An update's display time: when it happened (occurred_at, set when
// the sitter adjusts the time) over when it was posted.
function effectiveTime(u: any): string {
    return u.occurred_at || u.created_at;
}

// The end-of-care summary is composed FROM the day's updates — the
// feed is the record, so the summary writes itself and the sitter
// only edits. One line per kind that actually happened. Build #9:
// the frame lines compose in the SITTER's language (she reviews and
// sends the text); the update bodies inside them are her own words
// either way and are never translated.
function composeSummary(updates: any[], arrivedAt: string | null, lang: Lang = 'en', overnight = false): string {
    const S = strings(lang).carePage;
    const lines: string[] = [];
    const byKind = (kind: string) => updates.filter(u => u.kind === kind);
    const timed = (u: any) => formatUpdateTime(effectiveTime(u));
    // Round 5 F-M2: a body that already ends in '.' must not
    // gain a second one from the line's own closing period — the
    // summary is the shareable artifact; strip trailing periods
    // from bodies and let the line add exactly one.
    const stripDot = (t: string) => t.trim().replace(/\.+$/, '');
    const joined = (list: any[]) => list
        .map(u => stripDot(u.body || ''))
        .filter(Boolean)
        .join('; ');
    const timedBody = (u: any) => `${timed(u)}${u.body ? ` — ${stripDot(u.body)}` : ''}`;
    if (arrivedAt) lines.push(`${S.summaryArrived} ${formatUpdateTime(arrivedAt)}.`);
    // Urgent updates lead the record (wave 2): they were the moments
    // the family was emailed about mid-care, and the summary must
    // carry them as first-class events, not bury them in Notes.
    const urgents = byKind('urgent');
    if (urgents.length > 0) lines.push(`${S.summaryNeededAttention}: ${urgents.map(timedBody).join('; ')}.`);
    // Overnight / doula care (2026-12-05): the summary leads with
    // the night itself — the sleep stretches and the feeds are the
    // first thing a parent checks in the morning — then settling
    // and mom's rest, then the shared kinds below. Childcare
    // sessions never carry these kinds and never take this branch,
    // so their composed text is unchanged.
    if (overnight) {
        const sleeps = byKind('sleep');
        if (sleeps.length > 0) lines.push(`${S.summarySleep}: ${sleeps.map(timedBody).join('; ')}.`);
        const feeds = byKind('feed');
        if (feeds.length > 0) lines.push(`${S.summaryFeeds}: ${feeds.map(timedBody).join('; ')}.`);
        const settled = byKind('settled');
        if (settled.length > 0) lines.push(`${S.summarySettled}: ${settled.map(timedBody).join('; ')}.`);
        const resting = byKind('resting');
        if (resting.length > 0) lines.push(`${S.summaryResting}: ${resting.map(timedBody).join('; ')}.`);
    }
    const meals = byKind('meal');
    if (meals.length > 0) lines.push(`${S.summaryMeals}: ${meals.map(timedBody).join('; ')}.`);
    const naps = byKind('nap');
    if (naps.length > 0) lines.push(`${S.summaryNap}: ${naps.map(timedBody).join('; ')}.`);
    const activities = byKind('activity');
    if (activities.length > 0) {
        const text = joined(activities);
        const fallback = lang === 'es'
            ? `${activities.length} actividad${activities.length === 1 ? ' registrada' : 'es registradas'}.`
            : `${activities.length} activit${activities.length === 1 ? 'y' : 'ies'} logged.`;
        lines.push(`${S.summaryWhatWeDid}: ${text ? `${text}.` : fallback}`);
    }
    const diapers = byKind('diaper');
    if (diapers.length > 0) lines.push(`${S.summaryDiaper}: ${diapers.map(timedBody).join('; ')}.`);
    const notes = byKind('note');
    if (notes.length > 0) {
        const text = joined(notes);
        if (text) lines.push(`${S.summaryNotes}: ${text}.`);
    }
    const photoCount = updates.filter(u => u.photo_url).length;
    if (photoCount > 0) {
        lines.push(lang === 'es'
            ? `${photoCount} ${photoCount === 1 ? S.summaryPhotoOne : S.summaryPhotos}.`
            : `Photos shared: ${photoCount}.`);
    }
    return lines.join('\n');
}

// The overnight summary's lead block (2026-12-05): the night's
// sleep stretches and feeds as timed lines, grouped — the five-
// second answer for a parent reading at 6 AM. Built from the same
// feed the keepsake timeline shows; null when the night carried
// neither, so the card falls back to its usual shape.
function buildNightLead(updates: any[], S: { nightAtAGlance: string; summarySleep: string; summaryFeeds: string }): NightLead | null {
    const timed = (u: any) => {
        const body = String(u.body || '').trim().replace(/\.+$/, '');
        return `${formatUpdateTime(effectiveTime(u))}${body ? ` — ${body}` : ''}`;
    };
    const groups: NightLead['groups'] = [];
    const sleeps = updates.filter(u => u.kind === 'sleep');
    if (sleeps.length > 0) groups.push({ heading: S.summarySleep, lines: sleeps.map(timed) });
    const feeds = updates.filter(u => u.kind === 'feed');
    if (feeds.length > 0) groups.push({ heading: S.summaryFeeds, lines: feeds.map(timed) });
    if (groups.length === 0) return null;
    return { title: S.nightAtAGlance, groups };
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

// Photo upload lives in lib/photoUpload.ts (build #7): the
// build-#21 timeout-raced re-encode chain, standardized — care
// photos re-encode to at most 1024px, and the upload is verified
// in storage before the composer may call it posted.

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
    // Build #9: the care page's essentials — header, safety surface,
    // feed, composer, end-of-care — render in the viewer's language.
    const lang = useLang();
    const S = strings(lang).carePage;
    const CB = strings(lang).careBrief;

    const [authUserId, setAuthUserId] = useState<string | null>(null);
    const myId = viewer?.member?.id ?? authUserId;

    const [sit, setSit] = useState<any | null>(null);
    const [needTitleText, setNeedTitleText] = useState<string | null>(null);
    const [needServiceType, setNeedServiceType] = useState<string | null>(null);
    const [needRate, setNeedRate] = useState<number | null>(null);
    const [profileRate, setProfileRate] = useState<number | null>(null);
    const [needPlayIdeas, setNeedPlayIdeas] = useState<string[]>([]);
    // The co-parent's access level on the booking's request (build
    // #29: view / edit / full) — commitment actions like cancelling
    // check it, mirroring the confirm_care RPC's own test.
    const [needAccess, setNeedAccess] = useState<string | null>(null);
    // Build #10: WHOSE level that is. The need's co-parent can be a
    // different person from the booking's (the slots are written
    // independently), and a level only counts for the person it
    // names — the same person-match the build #10 RPCs apply.
    const [needCoParentId, setNeedCoParentId] = useState<string | null>(null);
    // The family's SECOND emergency contact (wave 2), fetched
    // guarded: its columns arrive with the wave-2 migration.
    const [familyContact2, setFamilyContact2] = useState<ParsedEmergencyContact | null>(null);
    // Walkthrough build: the family's home-awareness extras + the
    // approved outing addresses (migration 20261201001600) — a
    // separate guarded read, merged like the second contact above.
    const [familyHomeExtra, setFamilyHomeExtra] = useState<{
        has_steep_hill?: boolean | null;
        has_balcony_deck?: boolean | null;
        approved_outings?: { name?: string; address?: string }[] | null;
    } | null>(null);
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
    // Round 6 (fix 7): Manage is a quiet footer row of text links
    // now, not a card — each link opens its own block underneath.
    const [shareRowOpen, setShareRowOpen] = useState(false);
    const [contactOpen, setContactOpen] = useState(false);
    const [noShowOpen, setNoShowOpen] = useState(false);
    // Round 6 (fix 1): the pinned live safety strip — visible only
    // while the safety card itself has scrolled above the viewport
    // during a live session (the observer lives further down).
    const safetyCardRef = useRef<HTMLElement | null>(null);
    const [safetyPast, setSafetyPast] = useState(false);
    // The one gentle "everything okay?" banner (Part D.12) — once
    // dismissed it never nags again this session.
    const [gentleDismissed, setGentleDismissed] = useState(false);
    // End care with an empty feed asks once before completing (D.12).
    const [emptyFeedConfirmed, setEmptyFeedConfirmed] = useState(false);
    const [family, setFamily] = useState<any | null>(null);
    const [caregiver, setCaregiver] = useState<any | null>(null);
    // Build #10: the co-parent's member row — loaded so his name
    // renders where he acts (reaction attribution, "cancelled by",
    // the summary's name map) instead of the generic fallback, and
    // so the page can tell him when HE is the emergency contact.
    const [coParent, setCoParent] = useState<any | null>(null);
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

    // Batch 2 (care-flow completion): the end-of-care step's own
    // state — the leave time the sitter records (blank = the
    // moment she taps), the in-flight flags, and the family's
    // confirm/adjust and record-the-end inputs.
    const [endTimeInput, setEndTimeInput] = useState('');
    const [endingCare, setEndingCare] = useState(false);
    const [adjustOpen, setAdjustOpen] = useState(false);
    const [adjustTimeInput, setAdjustTimeInput] = useState('');
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [recordEndInput, setRecordEndInput] = useState('');
    const [recordingEnd, setRecordingEnd] = useState(false);

    // "How did it go" reflections (both sides, after care ends).
    // Round 6 (fix 3): no stars — an optional note plus the
    // one-tap "again" answer ('yes' | 'if_needed' | 'no').
    // Batch 2: feedback tags ride along — what went well, tapped
    // from the viewer's own side's set (the two sides notice
    // different things). Positive only: a concern has private
    // doors, never a chip.
    const [myAgain, setMyAgain] = useState('');
    const [myTags, setMyTags] = useState<string[]>([]);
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
    // read-only link to the keepsake summary. Hardening
    // (2026-12-02): the token no longer rides the booking row —
    // it lives in summary_share_links, and the family reads it
    // back through get_summary_share. Other participants get
    // only the state (summary_share_state): that a live link
    // exists, and when it closes — never the value.
    const [shareBusy, setShareBusy] = useState(false);
    const [shareNote, setShareNote] = useState<string | null>(null);
    const [shareLink, setShareLink] = useState<{ token: string | null; expires_at: string | null } | null>(null);

    // Photo saving (build #44): which keepsake photo is open in the
    // full-size viewer, if any. The day's photos are the family's to
    // keep — tapping one in the keepsake opens it here, with a save
    // action of its own.
    const [photoViewer, setPhotoViewer] = useState<number | null>(null);
    // Photo saving (build #7): the same full-size viewer, opened
    // from the live updates feed — its index runs over feedPhotos.
    const [feedViewer, setFeedViewer] = useState<number | null>(null);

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
        setNeedServiceType(null);
        setNeedRate(null);
        setProfileRate(null);
        setNeedPlayIdeas([]);
        setNeedAccess(null);
        setNeedCoParentId(null);
        setFamilyContact2(null);
        setCancelOpen(false);
        setCancelNote('');
        setCancelling(false);
        setReportingNoShow(false);
        setCodesRevealed(false);
        setCareDetailsOpen(null);
        setGoodToKnowOpen(false);
        setPlayIdeasOpen(false);
        setShareRowOpen(false);
        setContactOpen(false);
        setNoShowOpen(false);
        setSafetyPast(false);
        setGentleDismissed(false);
        setEmptyFeedConfirmed(false);
        setFamily(null);
        setCaregiver(null);
        setCoParent(null);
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
        setEndTimeInput('');
        setEndingCare(false);
        setAdjustOpen(false);
        setAdjustTimeInput('');
        setConfirmBusy(false);
        setRecordEndInput('');
        setRecordingEnd(false);
        setMyAgain('');
        setMyTags([]);
        setMyReflection('');
        setSavingReflection(false);
        setPhotoFile(null);
        setPhotoUrls({});
        setComposerNote(null);
        setShareBusy(false);
        setShareNote(null);
        setPhotoViewer(null);
        setFeedViewer(null);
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
                .select('title, hourly_rate, play_ideas, co_parent_access, co_parent_member_id, service_type')
                .eq('id', sitRow.care_need_id)
                .maybeSingle();
            setNeedServiceType(needRow?.service_type || null);
            setNeedAccess(needRow?.co_parent_access || null);
            setNeedCoParentId(needRow?.co_parent_member_id || null);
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

        // Participant rows (hardening, 2026-12-02): my own row
        // comes from members; everyone else's comes from the
        // members_counterpart projection, which is where the
        // staged-disclosure rules now live — the household
        // packet (address, home details, emergency contacts)
        // only exists on the row while a live booking joins
        // us, and the phone only while that person's
        // share-my-number-for-today is on for this booking.
        // The projection carries the second emergency contact
        // and the home-awareness extras too, so the guarded
        // reads those used to need are folded into this one.
        const participantSelect = 'id, first_name, last_name, address, neighborhood, zip_code, home_type, home_notes, home_terrain, has_pets, pet_types, pet_notes, has_stairs, has_pool, has_steep_hill, has_balcony_deck, approved_outings, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, emergency_contact_2_name, emergency_contact_2_phone, emergency_contact_2_relationship, phone, privacy_show_phone';
        const participantIds = [sitRow.family_member_id, sitRow.caregiver_member_id, sitRow.co_parent_member_id].filter(Boolean) as string[];
        // loadAll is memoized on [id] alone, so the myId it
        // captured can still be null on a cold deep-link load
        // (before the auth state resolves) — and the viewer's
        // own row can never arrive via members_counterpart,
        // which excludes the viewer by design. Without a fresh
        // id the viewer's own participant row is silently
        // skipped for the whole mount: a caregiver opening her
        // completed care from an email link saw the summary
        // keepsake collapse to "Care by A member" / "your
        // sitter". Resolve the id at load time instead.
        const { data: authNow } = await supabase.auth.getUser();
        const effectiveMyId = authNow?.user?.id ?? myId;
        const otherIds = participantIds.filter(id => id !== effectiveMyId);
        const memberRows: any[] = [];
        if (effectiveMyId && participantIds.includes(effectiveMyId)) {
            const { data: ownRow } = await supabase
                .from('members')
                .select(participantSelect)
                .eq('id', effectiveMyId)
                .maybeSingle();
            if (ownRow) memberRows.push(ownRow);
        }
        if (otherIds.length > 0) {
            const { data: counterpartRows } = await supabase
                .from('members_counterpart')
                .select(participantSelect)
                .in('id', otherIds);
            if (counterpartRows) memberRows.push(...counterpartRows);
        }
        const familyRow = memberRows.find(m => m.id === sitRow.family_member_id) || null;
        setFamily(familyRow);
        setCaregiver(memberRows.find(m => m.id === sitRow.caregiver_member_id) || null);
        setCoParent(sitRow.co_parent_member_id
            ? memberRows.find(m => m.id === sitRow.co_parent_member_id) || null
            : null);
        if (familyRow) {
            setFamilyContact2(parseEmergencyContactFields(
                familyRow.emergency_contact_2_name,
                familyRow.emergency_contact_2_relationship,
                familyRow.emergency_contact_2_phone,
            ));
            setFamilyHomeExtra({
                has_steep_hill: familyRow.has_steep_hill,
                has_balcony_deck: familyRow.has_balcony_deck,
                approved_outings: familyRow.approved_outings,
            });
        } else {
            setFamilyContact2(null);
            setFamilyHomeExtra(null);
        }

        const { data: kidRows } = await supabase
            .from('kids')
            .select('id, first_name, name, birthday, birth_year, allergies, allergy_notes, special_needs, favorite_foods, nap_schedule, bedtime, daily_routines, personality_notes, weight_range, leaving_house')
            .eq('user_id', sitRow.family_member_id)
            .order('created_at', { ascending: true });
        if (kidRows) {
            // Structured allergy + G-J + feeding fields (migration
            // 20261201001400) ride a SEPARATE guarded read, merged by
            // id — the same pattern as the second emergency contact
            // above. Until the migration lands the read finds
            // nothing and every surface renders exactly as before:
            // chips + the family's free-text note, no FARE panel.
            try {
                const { data: detailRows, error: detailError } = await supabase
                    .from('kids')
                    .select('id, allergies_answered_at, allergy_details, pediatrician_name, pediatrician_phone, medication_notes, medication_location, feeding_type, feeding_notes')
                    .eq('user_id', sitRow.family_member_id);
                if (!detailError && detailRows) {
                    const byId = new Map(detailRows.map(r => [r.id, r]));
                    setKids(kidRows.map(k => ({ ...k, ...(byId.get(k.id) || {}) })));
                } else {
                    setKids(kidRows);
                }
            } catch {
                setKids(kidRows);
            }
        }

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

    // The session's kind of care, from the sit's own stamp or the
    // booked need's — server-side data only, never anything the
    // viewer sends, so the composer's shape can't be spoofed.
    const serviceType = sit ? sessionServiceType(sit.service_type, needServiceType) : 'childcare';
    const overnightCare = isOvernightServiceType(serviceType);

    // Keep the end-of-care summary composed from the feed until the
    // sitter touches it — after that, her edit is the text.
    useEffect(() => {
        if (!sit || summaryEdited) return;
        if (sit.status !== 'confirmed' && sit.status !== 'in_progress') return;
        setSummaryDraft(composeSummary(updates, sit.arrived_at, lang, overnightCare));
    }, [updates, sit, summaryEdited, lang, overnightCare]);

    // Batch 2: once care has ended, the end-time field starts from
    // the recorded leave time, so fixing it is an edit, not a
    // retype. Runs when the ended booking loads; a value she is
    // already typing is never overwritten (the field only fills
    // while empty).
    useEffect(() => {
        if (!sit?.actual_end_at || endTimeInput) return;
        const dt = new Date(sit.actual_end_at);
        if (isNaN(dt.getTime())) return;
        const pad = (n: number) => String(n).padStart(2, '0');
        setEndTimeInput(`${pad(dt.getHours())}:${pad(dt.getMinutes())}`);
    }, [sit?.id, sit?.actual_end_at, endTimeInput]);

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

    // Round 6 (fix 1): the pinned safety strip appears only when
    // the safety card has scrolled fully above the viewport during
    // a live session — the moment a sitter mid-feed needs the
    // allergy, the call path and 911 back in reach. When the card
    // is on screen (or care is not live), the strip stays away.
    useEffect(() => {
        const el = safetyCardRef.current;
        if (!el || !sit || sit.status !== 'in_progress') {
            setSafetyPast(false);
            return;
        }
        const obs = new IntersectionObserver(entries => {
            const e = entries[0];
            setSafetyPast(!e.isIntersecting && e.boundingClientRect.top < 0);
        }, { threshold: 0 });
        obs.observe(el);
        return () => obs.disconnect();
    }, [sit, kids.length, loading]);

    // The full-size photo viewers (build #44, shared in build #7
    // as PhotoLightbox) own their Escape/arrow handling.

    const isCaregiver = !!sit && !!myId && sit.caregiver_member_id === myId;
    const isFamily = !!sit && !!myId && sit.family_member_id === myId;
    const isCoParent = !!sit && !!myId && sit.co_parent_member_id === myId;
    const isFamilySide = isFamily || isCoParent;

    // Share-link state (hardening): family seats read the token
    // back through get_summary_share; the caregiver gets only
    // the state. Declared with the other effects — this page's
    // first early return comes later in the body, and hooks
    // must not sit below it.
    const loadShareLink = useCallback(async () => {
        if (!sit) return;
        if (isFamilySide) {
            const { data } = await supabase.rpc('get_summary_share', { p_sit_id: sit.id });
            const row = Array.isArray(data) ? data[0] : data;
            setShareLink(row ? { token: row.token, expires_at: row.expires_at } : null);
        } else if (isCaregiver) {
            const { data } = await supabase.rpc('summary_share_state', { p_sit_id: sit.id });
            const row = Array.isArray(data) ? data[0] : data;
            setShareLink(row ? { token: null, expires_at: row.expires_at } : null);
        } else {
            setShareLink(null);
        }
    }, [sit, isFamilySide, isCaregiver]);

    useEffect(() => {
        loadShareLink();
    }, [loadShareLink]);

    const otherParty = isCaregiver ? family : caregiver;
    const otherLabel = isCaregiver ? S.familyWord : S.sitterWord;
    // Feed kind chips + composer kinds read in the viewer's language;
    // the stored kind values never change.
    const kindLabelFor = (kind: string): string => {
        switch (kind) {
            case 'meal': return S.kindMeal;
            case 'nap': return S.kindNap;
            case 'activity': return S.kindActivity;
            case 'diaper': return S.kindDiaper;
            case 'feed': return S.kindFeed;
            case 'sleep': return S.kindSleep;
            case 'settled': return S.kindSettled;
            case 'resting': return S.kindResting;
            case 'photo': return S.kindPhoto;
            case 'arrival': return S.kindArrival;
            case 'summary': return S.kindSummary;
            case 'urgent': return S.needsAttentionNow;
            default: return S.kindNote;
        }
    };
    const diaperLabelFor = (q: string): string => {
        if (q === 'Wet') return S.diaperWet;
        if (q === 'Dry') return S.diaperDry;
        if (q === 'BM') return S.diaperBm;
        return q;
    };
    const moodLabelFor = (m: string): string => {
        switch (m) {
            case 'Great': return S.moodGreat;
            case 'Good': return S.moodGood;
            case 'Tired': return S.moodTired;
            case 'A little tough': return S.moodTough;
            default: return m;
        }
    };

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
    // The OTHER side's share, from this viewer's seat: the caregiver
    // faces the family (family column); both parents face the
    // caregiver (caregiver column). Build #10 fix: the co-parent's
    // seat read the FAMILY column here, so the sitter's number lit
    // up as "shared" whenever the family member shared THEIRS — her
    // consent bypassed by a derivation error.
    const otherShareUntil = !sit ? null
        : isCaregiver ? sit.family_number_shared_until
        : sit.caregiver_number_shared_until;
    const nowMs = Date.now();
    const myNumberShared = !!myShareUntil && new Date(myShareUntil).getTime() > nowMs;
    const otherNumberShared = !!otherShareUntil && new Date(otherShareUntil).getTime() > nowMs
        && !!(otherParty?.phone || '').trim();
    // Build #10: the family side's share state, for the co-parent's
    // seat — he can SEE that the family shared their number for
    // today (build #5's design: visible, not toggleable by him).
    const familyNumberShared = !!sit?.family_number_shared_until
        && new Date(sit.family_number_shared_until).getTime() > nowMs;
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
            setNumberShareNote(S.shareFailed);
        } finally {
            setNumberShareBusy(false);
        }
    };

    // Fan-out: care events notify the other side — and when the sitter
    // acts, BOTH parents (creator + shared co-parent) hear about it.
    // Wave 2: urgent updates pass their own type ('care_urgent') so
    // the notification renders as the high-priority item it is.
    // Build #10 (round 4, F7): the fan-out finally reads the
    // recipient's care-day digest choice (notification_prefs.care_day,
    // set in Settings). 'key' quiets the play-by-play — routine
    // updates only; urgent updates and the summary always go through.
    // Unset, a co-parent defaults to 'key' (the conscript's deal:
    // the important things, not the drip) and everyone else to 'all'.
    // The email side needs no gate: routine updates never email, and
    // the urgent + summary emails are exactly the 'key' set already.
    const notifyOtherSide = async (title: string, body: string, type: string = 'village_update', priority: 'routine' | 'key' = 'routine') => {
        if (!sit || !myId) return;
        const recipients = isCaregiver
            ? [sit.family_member_id, sit.co_parent_member_id]
            : [sit.caregiver_member_id];
        const unique = [...new Set(recipients.filter(Boolean))] as string[];
        let targets = unique.filter(uid => uid !== myId);
        if (targets.length === 0) return;
        if (priority === 'routine' && type !== 'care_urgent') {
            try {
                const { data: prefRows } = await supabase
                    .from('members_counterpart')
                    .select('id, notification_prefs')
                    .in('id', targets);
                const modeOf = new Map<string, string>();
                for (const row of (prefRows as any[]) || []) {
                    const pref = (row?.notification_prefs as any)?.care_day;
                    if (pref === 'key' || pref === 'all') modeOf.set(row.id, pref);
                }
                targets = targets.filter(uid => {
                    const mode = modeOf.get(uid)
                        ?? (uid === sit.co_parent_member_id ? 'key' : 'all');
                    return mode === 'all';
                });
                if (targets.length === 0) return;
            } catch { /* a failed prefs read never swallows a notification */ }
        }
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
        // Round-2 verifier fix: once an end is recorded (e.g. the
        // family recorded it on a never-arrived booking), arrival
        // is no longer executable — the button is gated the same
        // way below, and sits_arrival_guard blocks a stale or
        // direct write in the database. No upper bound for a
        // long-past confirmed sit with no recorded end: that is a
        // product call, queued, not invented here.
        if (!sit || arriving || sit.care_ended_at) return;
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
            // Her own first update, in her own language (build #9).
            body: S.arrivedBody,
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
        // type, and uploadPhotoVerified confirms the object is in
        // storage before anything proceeds (lib/photoUpload.ts).
        // If either fails, NOTHING posts and the real error shows —
        // the composer keeps the photo and caption so one tap
        // retries.
        let photoPath: string | null = null;
        if (wantsPhoto && photoFile) {
            const prepared = await preparePhoto(photoFile, CARE_PHOTO_MAX_DIMENSION);
            const path = `${sit.id}/${Date.now()}-${prepared.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
            try {
                await uploadPhotoVerified('sit-photos', path, prepared.blob, prepared.contentType);
            } catch (uploadErr: any) {
                console.error('Error uploading photo:', uploadErr);
                setComposerNote(`That photo could not be uploaded (${uploadErr?.message || 'upload failed'}). Your photo and caption are still here — check your connection and tap Post update to try again.`);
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

    // Batch 2 — end care as its own act. The sitter records the
    // ACTUAL leave time (the field's value, or the moment of the
    // tap when she leaves it blank); the booking does NOT complete
    // here — it stays open while the 48-hour summary window runs.
    // A leave time past the booked end (+ grace) asks the family
    // to confirm it; inside the window, her time simply stands.
    // The row write is hers alone (the sits update policy), and
    // the new columns arrive with the batch-2 migration — on a
    // database without them the update errors and she is told,
    // never silently half-ended.
    const endCareNow = async (): Promise<string | false> => {
        if (!sit || endingCare) return false;
        if (sit.care_ended_at) return sit.actual_end_at || sit.care_ended_at;
        setEndingCare(true);
        setActionError(null);
        const endIso = endTimeInput && sit.sit_date
            ? occurredAtFor(endTimeInput)
            : new Date().toISOString();
        const booked = bookedEndMs(sit);
        const late = booked != null
            && new Date(endIso).getTime() > booked + END_CONFIRM_GRACE_MS;
        const nowIso = new Date().toISOString();
        const { error } = await supabase
            .from('sits')
            .update({
                care_ended_at: nowIso,
                actual_end_at: endIso,
                sitter_end_at: endIso,
                ended_at: endIso,
                end_confirm_state: late ? 'pending' : 'standing',
                updated_at: nowIso,
            })
            .eq('id', sit.id);
        setEndingCare(false);
        if (error) {
            console.error('Error ending care:', error);
            setActionError('Care could not be ended. Please try again.');
            return false;
        }
        if (late) {
            await notifyOtherSide(
                S.endLateNotifTitle,
                `${caregiver ? memberLabel(caregiver) : 'Your sitter'} ${S.endLateNotifBodyBefore} ${formatUpdateTime(endIso)} ${S.endLateNotifBodyAfter}`,
                'village_update',
                'key'
            );
        }
        return endIso;
    };

    // Batch 2 — the sitter corrects her leave time while it is
    // still unconfirmed; the confirm state recomputes from the
    // time she enters, exactly as at end-of-care.
    const fixEndTime = async () => {
        if (!sit || endingCare || !endTimeInput || !sit.sit_date) return;
        setEndingCare(true);
        setActionError(null);
        const endIso = occurredAtFor(endTimeInput);
        const booked = bookedEndMs(sit);
        const late = booked != null
            && new Date(endIso).getTime() > booked + END_CONFIRM_GRACE_MS;
        const { error } = await supabase
            .from('sits')
            .update({
                actual_end_at: endIso,
                sitter_end_at: endIso,
                ended_at: endIso,
                end_confirm_state: late ? 'pending' : 'standing',
                updated_at: new Date().toISOString(),
            })
            .eq('id', sit.id);
        setEndingCare(false);
        if (error) {
            console.error('Error fixing end time:', error);
            setActionError('That time could not be saved. Please try again.');
            return;
        }
        loadAll();
    };

    // Batch 2 — the family answers the end-time question (the
    // confirm_care_end_time RPC: their seat only, the sitter's
    // recorded time preserved server-side when they adjust).
    const confirmEndTime = async (adjustedIso: string | null) => {
        if (!sit || confirmBusy) return;
        setConfirmBusy(true);
        setActionError(null);
        const { error } = await supabase.rpc('confirm_care_end_time', {
            p_sit_id: sit.id,
            p_adjusted_end_at: adjustedIso,
        });
        setConfirmBusy(false);
        if (error) {
            console.error('Error confirming end time:', error);
            setActionError('That could not be saved. Please try again.');
            return;
        }
        setAdjustOpen(false);
        loadAll();
    };

    // Batch 2 — the family records the end themselves when the
    // sitter never did (the record_care_end_by_family RPC refuses
    // until the booked end has passed).
    const recordEndByFamily = async () => {
        if (!sit || recordingEnd) return;
        setRecordingEnd(true);
        setActionError(null);
        const booked = bookedEndMs(sit);
        const endIso = recordEndInput && sit.sit_date
            ? occurredAtFor(recordEndInput)
            : (booked != null ? new Date(booked).toISOString() : new Date().toISOString());
        const { error } = await supabase.rpc('record_care_end_by_family', {
            p_sit_id: sit.id,
            p_end_at: endIso,
        });
        setRecordingEnd(false);
        if (error) {
            console.error('Error recording end of care:', error);
            setActionError('The end of care could not be recorded. Please try again.');
            return;
        }
        loadAll();
    };

    const submitSummary = async () => {
        if (!sit || savingSummary) return;
        // Batch 2: sharing the summary from a still-open care day
        // ends care in the same tap — the one-shot path this button
        // has always promised. From inside the summary window it
        // simply completes the booking.
        let endIso: string | null = sit.actual_end_at || null;
        if (!sit.care_ended_at) {
            const ended = await endCareNow();
            if (ended === false) return;
            endIso = ended;
        }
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
                // Batch 2: the record's end is the confirmed leave
                // time, not the moment the summary happened to be
                // shared inside its window.
                ended_at: endIso || now,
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
            `${caregiver ? memberLabel(caregiver) : 'Your sitter'} shared the summary for ${sit.children_names || 'your care'} — ${describeSitWhen(sit)}.`,
            'village_update',
            'key'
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
        if (!sit || savingReflection || (!myAgain && !myReflection.trim() && myTags.length === 0)) return;
        setSavingReflection(true);
        const { error } = await supabase.rpc('save_care_reflection', {
            p_sit_id: sit.id,
            p_text: myReflection.trim() || null,
            p_again: myAgain || null,
            p_tags: myTags.length > 0 ? myTags : null,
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
    // Dec 10 golden path: care is live only once arrival is
    // confirmed (arrival opens 10 minutes before the start, and
    // confirming it is what sets in_progress — the header's End
    // care anchor already read it that way). A future confirmed
    // booking therefore offers no Care Update composer, no
    // play-idea completion and no end-of-care form. Late arrival
    // still opens everything (the arrival button stays after the
    // start), and an end the family recorded themselves still
    // leaves the summary form reachable below.
    const careStarted = canRunSit && (!!sit.arrived_at || sit.status === 'in_progress');
    // The Care Updates card itself waits for care to exist: a
    // confirmed booking with no arrival and no
    // updates has no feed to show either side. Any updates already
    // on the row stay readable.
    const showCareUpdates = sit.status !== 'confirmed' || !!sit.arrived_at
        || updates.length > 0;

    // Wave 2 — who may cancel / note a no-show from this page: the
    // two principals, or a co-parent at 'full' (a booking with no
    // linked request keeps the pre-#29 default of 'full', exactly
    // as confirm_care treats it). The RPC re-checks all of this
    // server-side; the page only decides what to offer.
    // Build #10: the level counts only when the need's share names
    // THIS viewer — the need's co-parent can be someone else, and
    // their level is not the viewer's to act on (the build #10 RPCs
    // apply the same person-match). A sit co-parent the need does
    // not name sits at 'view' here, as they do server-side.
    const myNeedAccess = !sit.care_need_id
        ? 'full'
        : needCoParentId === myId
            ? (needAccess || 'view')
            : 'view';
    const canActOnBooking = isCaregiver || isFamily
        || (isCoParent && myNeedAccess === 'full');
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
    // Batch 2 (care-flow completion): the end-of-care states. Care
    // is ENDED when care_ended_at is stamped; the summary window
    // runs from there to +48h or to the summary being shared
    // (status 'completed'), whichever comes first. The family
    // confirms a late leave time from the card under the header;
    // a family seat at 'full' may also record an end the sitter
    // never pressed, once the booked end has passed.
    const careEnded = !!sit.care_ended_at;
    const summaryPending = careEnded
        && sit.status !== 'completed' && sit.status !== 'cancelled';
    const bookedEndAt = (() => { const ms = bookedEndMs(sit); return ms != null ? new Date(ms) : null; })();
    const actualEndAt = sit.actual_end_at ? new Date(sit.actual_end_at) : null;
    const summaryDueAt = sit.care_ended_at
        ? new Date(new Date(sit.care_ended_at).getTime() + 48 * 3600 * 1000)
        : null;
    const endWasLate = !!actualEndAt && !!bookedEndAt
        && actualEndAt.getTime() > bookedEndAt.getTime() + END_CONFIRM_GRACE_MS;
    const familyCanActOnEnd = isFamily || (isCoParent && myNeedAccess === 'full');
    const canConfirmEnd = familyCanActOnEnd && sit.end_confirm_state === 'pending';
    const showEndSettledLine = (isFamilySide || isCaregiver)
        && (sit.end_confirm_state === 'confirmed' || sit.end_confirm_state === 'auto_confirmed')
        && endWasLate;
    const canRecordEnd = familyCanActOnEnd
        && !careEnded
        && !!bookedEndAt && Date.now() >= bookedEndAt.getTime()
        && (sit.status === 'confirmed' || sit.status === 'in_progress');
    const dueLabel = summaryDueAt
        ? summaryDueAt.toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';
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
    // Cancellation courtesy (reframed 2026-12-01): a family
    // cancelling within 24 hours of the start is RECOMMENDED to
    // send the sitter 1 hour at her rate, directly (Venmo/Zelle) —
    // a courtesy Opeari encourages but cannot enforce, never a
    // debt. The panel states it BEFORE anyone confirms — in
    // dollars when the booking's rate is known, as the bare rule
    // when it is not.
    // Build #3: the rate is the BOOKING's own (sits.agreed_rate,
    // stamped at acceptance) — a profile edit since the booking can
    // never change what this cancellation costs. Legacy bookings
    // without the stamp fall back to the need's rate, then the
    // sitter's profile rate, the resolution the header also uses.
    // A sitter cancelling carries no fee; the same panel tells her
    // what the family would be recommended to send in the mirror
    // case, so both sides read one policy.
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
                ? `This care starts within 24 hours. If you cancel now, we recommend sending the sitter 1 hour at her rate — ${rateDollarText} — as a courtesy, paid directly to her (for example by Venmo or Zelle). Opeari can't enforce it, but it's the kind thing for the time she held.`
                : `This care starts within 24 hours. If you cancel now, we recommend sending the sitter 1 hour at her rate as a courtesy, paid directly to her (for example by Venmo or Zelle). Opeari can't enforce it, but it's the kind thing for the time she held.`)
            : 'You are cancelling more than 24 hours before the start, so no courtesy payment is recommended.'
        : within24hOfStart
            ? (rateDollarText
                ? `Nothing is owed when you cancel. If the family cancelled within 24 hours of the start, we would recommend they send you 1 hour at your rate — ${rateDollarText} — as a courtesy; Opeari recommends it but can't enforce it.`
                : `Nothing is owed when you cancel. If the family cancelled within 24 hours of the start, we would recommend they send you 1 hour at your rate as a courtesy; Opeari recommends it but can't enforce it.`)
            : 'Nothing is owed when you cancel — and no courtesy would be recommended this far ahead either: the 1-hour courtesy only comes up when a family cancels within 24 hours of the start.';
    // A no-show can be noted once the scheduled start has passed
    // with no arrival confirmed. The start is read from the
    // booking's own date + start time (local wall time, as stored).
    // Who cancelled / reported, in this viewer's words.
    const memberNameFor = (memberId: string | null | undefined): string => {
        if (!memberId) return S.someoneWord;
        if (memberId === myId) return S.youWord;
        if (memberId === sit.caregiver_member_id) return caregiver ? memberLabel(caregiver) : S.yourSitterWord;
        if (memberId === sit.family_member_id) return family ? memberLabel(family) : S.theFamilyWord;
        if (memberId === sit.co_parent_member_id) return coParent ? memberLabel(coParent) : S.someoneWord;
        return S.someoneWord;
    };

    // Arrival opens 10 minutes before the start (round 3).
    const startAt = careStartDate(sit);
    const arrivalOpensAt = startAt ? new Date(startAt.getTime() - 10 * 60 * 1000) : null;
    const arrivalOpen = !arrivalOpensAt || Date.now() >= arrivalOpensAt.getTime();

    // Reflections: mine is on the booking; the other side's shows once
    // both are in, or 24 hours after care ended. Round 6 (fix 3):
    // a reflection is the note + the "again" answer — the star
    // columns are no longer read here (reflections recorded before
    // this build keep their stars in History, between the two
    // people who were there; nothing is deleted). Batch 2: the tags
    // ride the same rows and the same blind rule — mine always,
    // theirs only when otherReflectionVisible lets the note show.
    const myReflectionRow = isFamilySide
        ? { again: sit.family_again as string | null, text: sit.family_reflection, at: sit.family_reflection_at, tags: (sit.family_tags as string[] | null) || [] }
        : { again: sit.caregiver_again as string | null, text: sit.caregiver_reflection, at: sit.caregiver_reflection_at, tags: (sit.caregiver_tags as string[] | null) || [] };
    const otherReflectionRow = isFamilySide
        ? { again: sit.caregiver_again as string | null, text: sit.caregiver_reflection, at: sit.caregiver_reflection_at, tags: (sit.caregiver_tags as string[] | null) || [] }
        : { again: sit.family_again as string | null, text: sit.family_reflection, at: sit.family_reflection_at, tags: (sit.family_tags as string[] | null) || [] };
    const againLabelFor = (a: string | null | undefined): string | null => {
        if (a === 'yes') return S.againYes;
        if (a === 'if_needed') return S.againIfNeeded;
        if (a === 'no') return S.againNo;
        return null;
    };
    // Batch 2: the tag sets. A side's labels name what THAT side
    // received — the family's tags describe the sitter's care, the
    // sitter's tags describe the family's hosting — so one label
    // map serves both seats: whichever side wrote a tag, it reads
    // the same to whoever earned it.
    const tagLabelFor = (t: string): string | null => {
        switch (t) {
            case 'on_time': return S.tagOnTime;
            case 'great_updates': return S.tagGreatUpdates;
            case 'followed_plan': return S.tagFollowedPlan;
            case 'warm_with_kids': return S.tagWarmWithKids;
            case 'calm_under_pressure': return S.tagCalmUnderPressure;
            case 'left_tidy': return S.tagLeftTidy;
            case 'clear_instructions': return S.tagClearInstructions;
            case 'home_as_described': return S.tagHomeAsDescribed;
            case 'home_on_time': return S.tagHomeOnTime;
            case 'paid_promptly': return S.tagPaidPromptly;
            case 'easy_to_reach': return S.tagEasyToReach;
            default: return null;
        }
    };
    const myTagKeys: string[] = isCaregiver
        ? ['clear_instructions', 'home_as_described', 'home_on_time', 'paid_promptly', 'easy_to_reach']
        : ['on_time', 'great_updates', 'followed_plan', 'warm_with_kids', 'calm_under_pressure', 'left_tidy'];
    const toggleTag = (t: string) =>
        setMyTags(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
    const tagChips = (tags: string[]) => tags.length === 0 ? null : (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '2px 0 6px' }}>
            {tags.map(t => {
                const label = tagLabelFor(t);
                if (!label) return null;
                return (
                    <span key={t} style={{
                        background: '#FFF7F2', color: '#17573F', border: '1px solid #F8C3B3',
                        fontSize: 11.5, fontWeight: 700, padding: '3px 10px', borderRadius: 50,
                        fontFamily: 'Comfortaa, sans-serif',
                    }}>
                        {label}
                    </span>
                );
            })}
        </div>
    );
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
    // Home-awareness checklist (walkthrough build): the family's
    // own flags lead the house section as plain awareness lines —
    // what a sitter carrying a sleepy toddler needs to know before
    // she arrives. Labels are dictionary strings; nothing here is
    // phrased as a warning or a problem with the home.
    if (family?.has_stairs) houseLines.push(S.stairsLine);
    if (familyHomeExtra?.has_steep_hill) houseLines.push(S.steepLine);
    if (familyHomeExtra?.has_balcony_deck) houseLines.push(S.balconyLine);
    if (family?.has_pool) houseLines.push(S.poolLine);
    if (family?.home_terrain) houseLines.push(`Hills and terrain: ${family.home_terrain}`);
    if (family?.has_pets) {
        houseLines.push(`Pets: ${[family.pet_types, family.pet_notes].filter(Boolean).join(' — ') || 'There are pets at home.'}`);
    }
    const emergency = parseEmergencyContact(family);
    const emergency2 = familyContact2;
    // One source of truth for the children's names (Round 5, F-M3):
    // the header used to read sits.children_names — a snapshot
    // minted at booking time — while the safety strip read the kids
    // rows, and the two could diverge silently on the one surface
    // where the name sits beside the allergy line. When the kids
    // rows are loaded they ARE the names, for the header and the
    // strip alike; the booking snapshot remains only as the
    // fallback for states where the rows aren't readable yet.
    const displayChildNames = kids.length > 0
        ? kids.map(k => kidName(k, lang)).join(', ')
        : (sit.children_names || '');
    // G-J: children carrying a pediatrician or medication fact get
    // lines in the packet's emergency section, beside the contacts.
    // Names come from the same kids rows (kidName) — one source.
    const kidsWithMedical = kids.filter(k =>
        (k.pediatrician_name || '').trim() || (k.medication_notes || '').trim() || (k.medication_location || '').trim(),
    );
    // Round 6 (fix 6): during live care, the nap window is the
    // most-asked routine fact and it used to sit two dropdowns
    // deep. It now rides the safety card — one glance, no hunting.
    // Bedtime joins it on evening care (the booking ends at or
    // after 5 PM), when putting a child down is part of the job.
    const endHour = sit.end_time ? parseInt(String(sit.end_time).slice(0, 2), 10) : NaN;
    const isEveningCare = !isNaN(endHour) && endHour >= 17;
    const napLines: { name: string; label: string; value: string }[] = [];
    if (sit.status === 'in_progress') {
        for (const k of kids) {
            const nap = kidNapGlance(k, lang);
            if (nap) napLines.push({ name: kidName(k, lang), label: CB.nap, value: nap });
            const bed = (k.bedtime || '').trim();
            if (isEveningCare && bed) napLines.push({ name: kidName(k, lang), label: CB.bedtime, value: bed });
        }
    }
    // Round 6 (fix 1): the pinned strip's allergy chip — the first
    // allergy on the page, in the same words the safety card uses.
    // Overnight fix batch (2026-12-03): the chip renders through
    // allergenLabel, exactly like the brief below it — the raw
    // stored value is English, so in Spanish the strip used to
    // disagree with the brief ("Alergia: Eggs" over "Huevos").
    const stripKid = kids.find(k => (k.allergies || []).filter(Boolean).length > 0);
    const stripAllergy = stripKid ? (stripKid.allergies || []).filter(Boolean)[0] : null;
    const stripAllergyLabel = stripAllergy ? allergenLabel(stripAllergy, lang) : null;
    // Build #10 (round 4, F4): when the co-parent IS one of the
    // listed emergency contacts — the common shape, where the first
    // contact is the other parent — the care page says so to him
    // plainly, before the sitter ever has to call. Matched on phone
    // digits (last 10), the one identifier both records carry.
    const myPhoneDigits = (coParent?.phone || '').replace(/\D/g, '').slice(-10);
    const contactDigits = (c: ParsedEmergencyContact | null) =>
        (c?.phoneHref || '').replace(/\D/g, '').slice(-10);
    const iAmEmergencyContact = isCoParent && myPhoneDigits.length === 10
        && [emergency, emergency2].some(c => !!c && contactDigits(c) === myPhoneDigits);

    const packetSections: { key: string; title: string; lines: string[] }[] = [
        { key: 'arrival', title: S.packetArrival, lines: arrivalLines },
        { key: 'wifi', title: S.packetWifi, lines: wifiLines },
        { key: 'house', title: S.packetHouse, lines: houseLines },
    ].filter(s => s.lines.length > 0);

    // Approved outing addresses (walkthrough build): the family's
    // own list of places the sitter may take the children. An empty
    // list renders NO section — never a negative statement about
    // leaving the house.
    const outingLines = (Array.isArray(familyHomeExtra?.approved_outings) ? familyHomeExtra.approved_outings : [])
        .filter(o => !!o && typeof o.name === 'string' && o.name.trim())
        .map(o => [o.name!.trim(), (o.address || '').trim()].filter(Boolean).join(' — '));
    if (outingLines.length > 0) {
        packetSections.push({ key: 'outings', title: S.packetOutings, lines: outingLines });
    }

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
    // Round 6 (fix 10): the arrival nudge that used to sit inside
    // the feed is gone — Confirm arrival lives in the header
    // actions, beside End care, where a step belongs. Nothing in
    // the feed competes with it anymore.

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
        // Batch 2: once an actual end stands on the record, the
        // summary shows the day as it happened — booked start to
        // the confirmed leave time — not the booked end.
        timeLabel: sit.start_time && sit.actual_end_at
            ? `${formatTime12(sit.start_time)} – ${formatUpdateTime(sit.actual_end_at)}`
            : sit.start_time && sit.end_time
                ? `${formatTime12(sit.start_time)} – ${formatTime12(sit.end_time)}`
                : '',
        mood: sit.mood || null,
        nightLead: overnightCare ? buildNightLead(updates, S) : null,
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

    // The feed's photos, in feed order (build #7): the feed renders
    // each photo in a fixed frame and a tap opens it full size —
    // feedViewer indexes into this list. Captions ride along from
    // the update's own text, exactly as the keepsake's do.
    const feedPhotos: { url: string; caption: string | null }[] = [];
    const feedPhotoIndexByUpdateId: Record<string, number> = {};
    for (const u of updates) {
        if (!u.photo_url) continue;
        const url = u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url];
        if (!url) continue;
        feedPhotoIndexByUpdateId[u.id] = feedPhotos.length;
        feedPhotos.push({ url, caption: (u.body || '').trim() || null });
    }

    const shareUrl = shareLink?.token
        ? `${window.location.origin}/shared-summary/${shareLink.token}`
        : null;
    const shareActive = !!shareLink;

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
        await loadShareLink();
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
        await loadShareLink();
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

    // Summary-reflection build (2026-12-05): this section used to
    // render far below the summary, where both sides missed it
    // after the Nov 29 session (both reflections left blank). It
    // now renders INSIDE the summary block, right after the
    // summary content — the view both sides actually return to —
    // and falls back to its original position on any completed
    // day without a summary block. Same component, same state,
    // same save_care_reflection write: one entry point, moved.
                {/* ── HOW DID IT GO (reflections, after care ends) ─────
                    Round 6 (fix 3): the stars are GONE. A reflection
                    is a private note between the two people who were
                    there (blind until both share, or 24 hours) plus
                    one tap — "would you again?" — that only they and
                    the Opeari team ever see. Nothing is scored,
                    nothing is aggregated, nothing reaches a profile:
                    endorsements are the public word here, not reviews.
                    Batch 2: the "what went well" tags ride the same
                    blind rule, and a "No" answer quietly flags for
                    the operator (server-side, in save_care_reflection)
                    — neither party ever sees the flag. */}
    const reflectionSection = sit.status === 'completed' && (isFamilySide || isCaregiver) ? (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>{S.howDidItGo}</h2>
                        <div style={{ fontFamily: 'Inter, sans-serif', display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {myReflectionRow.at ? (
                                <div>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 4px', fontWeight: 600 }}>{S.yourReflection}</p>
                                    {againLabelFor(myReflectionRow.again) && (
                                        <p style={{ margin: '0 0 4px' }}>
                                            <span style={{
                                                background: '#E9F6F0', color: '#1E6B4E', fontSize: 12, fontWeight: 700,
                                                padding: '3px 11px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                            }}>
                                                {isCaregiver ? S.againQuestionSitter : `${S.againQuestionFamilyBefore} ${otherDisplayName} ${S.againQuestionFamilyAfter}`} — {againLabelFor(myReflectionRow.again)}
                                            </span>
                                        </p>
                                    )}
                                    {tagChips(myReflectionRow.tags)}
                                    {myReflectionRow.text && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{myReflectionRow.text}</p>
                                    )}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    <div>
                                        <p style={{ fontSize: 13, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>
                                            {isCaregiver ? S.againQuestionSitter : <>{S.againQuestionFamilyBefore} {otherDisplayName} {S.againQuestionFamilyAfter}</>}
                                        </p>
                                        <div role="group" aria-label={isCaregiver ? S.againQuestionSitter : `${S.againQuestionFamilyBefore} ${otherDisplayName} ${S.againQuestionFamilyAfter}`} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                            {(['yes', 'if_needed', 'no'] as const).map(a => (
                                                <button
                                                    key={a}
                                                    type="button"
                                                    aria-pressed={myAgain === a}
                                                    onClick={() => setMyAgain(myAgain === a ? '' : a)}
                                                    style={{
                                                        background: myAgain === a ? '#1E6B4E' : '#fff',
                                                        color: myAgain === a ? '#fff' : '#1E6B4E',
                                                        border: '2px solid #8BD7C7',
                                                        fontSize: 12, fontWeight: 700, padding: '10px 16px', borderRadius: 50,
                                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                    }}
                                                >
                                                    {againLabelFor(a)}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    {/* Batch 2: what went well, tapped.
                                        The viewer's own side's set — the
                                        family names the care, the sitter
                                        names the hosting. */}
                                    <div>
                                        <p style={{ fontSize: 13, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>
                                            {S.tagsPrompt}
                                        </p>
                                        <div role="group" aria-label={S.tagsPrompt} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                            {myTagKeys.map(t => {
                                                const active = myTags.includes(t);
                                                return (
                                                    <button
                                                        key={t}
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => toggleTag(t)}
                                                        style={{
                                                            background: active ? '#1E6B4E' : '#fff',
                                                            color: active ? '#fff' : '#1E6B4E',
                                                            border: '2px solid #8BD7C7',
                                                            fontSize: 12, fontWeight: 700, padding: '8px 14px', borderRadius: 50,
                                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                        }}
                                                    >
                                                        {tagLabelFor(t)}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <textarea
                                        value={myReflection}
                                        onChange={e => setMyReflection(e.target.value)}
                                        rows={3}
                                        aria-label={S.howDidItGo}
                                        placeholder={S.reflectionPlaceholder}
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
                                        disabled={savingReflection || (!myAgain && !myReflection.trim() && myTags.length === 0)}
                                        style={{
                                            ...pillButton, alignSelf: 'flex-start',
                                            opacity: savingReflection || (!myAgain && !myReflection.trim() && myTags.length === 0) ? 0.55 : 1,
                                            cursor: savingReflection ? 'wait' : 'pointer',
                                        }}
                                    >
                                        {S.saveReflection}
                                    </button>
                                    <p style={{ fontSize: 12, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                                        {S.reflectionPrivateBefore} {otherDisplayName} {S.reflectionPrivateAfter}
                                    </p>
                                </div>
                            )}
                            {otherReflectionVisible ? (
                                <div style={{ borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                                    <p style={{ fontSize: 13, color: '#546E5C', margin: '0 0 4px', fontWeight: 600 }}>{S.theirReflectionBefore} {otherDisplayName}{S.theirReflectionAfter}</p>
                                    {againLabelFor(otherReflectionRow.again) && (
                                        <p style={{ margin: '0 0 4px' }}>
                                            <span style={{
                                                background: '#E9F6F0', color: '#1E6B4E', fontSize: 12, fontWeight: 700,
                                                padding: '3px 11px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                            }}>
                                                {isCaregiver ? `${S.againQuestionFamilyBefore} ${otherDisplayName} ${S.againQuestionFamilyAfter}` : S.againQuestionSitter} — {againLabelFor(otherReflectionRow.again)}
                                            </span>
                                        </p>
                                    )}
                                    {tagChips(otherReflectionRow.tags)}
                                    {otherReflectionRow.text && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{otherReflectionRow.text}</p>
                                    )}
                                </div>
                            ) : otherReflectionRow.at ? (
                                <p style={{ fontSize: 12.5, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                                    {otherDisplayName} {S.otherSharedSuffix}
                                </p>
                            ) : null}
                        </div>
                    </section>
    ) : null;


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
                    isFamilyMember={isFamily}
                    isCaregiver={isCaregiver}
                    caregiverMemberId={sit.caregiver_member_id}
                    caregiverFirstName={caregiver?.first_name || 'your sitter'}
                    myFirstName={viewer?.member?.first_name || 'A parent'}
                    childFirstName={firstChildName(sit.children_names)}
                    whenLabel={describeSitWhen(sit)}
                    knownNames={{
                        ...(family ? { [sit.family_member_id]: memberLabel(family) } : {}),
                        ...(caregiver ? { [sit.caregiver_member_id]: memberLabel(caregiver) } : {}),
                        ...(coParent && sit.co_parent_member_id ? { [sit.co_parent_member_id]: memberLabel(coParent) } : {}),
                    }}
                />
            )}
            <section style={cardStyle} className="summary-no-print">
                <div style={{ fontFamily: 'Inter, sans-serif' }}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>Share this summary</h2>
                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 12px' }}>
                        {shareActive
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
                    {/* Build #8: the sitter's recognition signal.
                        Sharing being ON is itself the signal —
                        families pass along the summaries they love —
                        and guest answers land in the reactions card
                        above. Said plainly, with the honest clock:
                        the link closes on its own at the 90-day
                        expiry unless the family turns it off first. */}
                    {isCaregiver && shareActive && (
                        <p style={{ fontSize: 13, color: '#1E6B4E', lineHeight: 1.6, margin: '12px 0 0', fontWeight: 600 }}>
                            The family shared this summary — and anything a guest sends back will appear in your reactions above.
                            {shareLink?.expires_at
                                ? ` The link stays open until ${new Date(shareLink.expires_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} unless the family turns it off sooner.`
                                : ''}
                        </p>
                    )}
                    {/* Build #8: the growth loop's last step. The
                        summary is shared; now the invite. One quiet
                        block under the share controls, pointing at
                        the member's own referral door (build #6) —
                        no new machinery, just the prompt at the
                        moment the pride is warmest. */}
                    {isFamily && shareActive && (
                        <div style={{ borderTop: '1px solid #e8f5f0', marginTop: 16, paddingTop: 14 }}>
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '0 0 10px' }}>
                                Know a family who would love a summary like this at the end of the day? Invite them to Opeari — your invite carries your name, and every family still opens with a personal review from the Opeari team.
                            </p>
                            <Link
                                to="/invite-friends"
                                style={{
                                    display: 'inline-block', background: '#fff', color: '#1E6B4E',
                                    border: '2px solid #8BD7C7', fontSize: 13, fontWeight: 700,
                                    padding: '11px 22px', borderRadius: 50, textDecoration: 'none',
                                    fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                Invite a friend
                            </Link>
                        </div>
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
            {/* Summary-reflection build: the reflection prompt
                closes the summary block — after the keepsake, the
                reactions and the share card — for any participant
                who has not left theirs yet. Participant-only: this
                block never renders on the public share page. */}
            {reflectionSection}
        </div>
    ) : null;

    return (
        <div style={{ minHeight: '100vh', background: '#fffaf5', fontFamily: 'Comfortaa, sans-serif' }}>
            <Helmet>
                <title>{S.pageTitle} | Opeari</title>
            </Helmet>
            {/* ── PINNED LIVE SAFETY STRIP (Round 6, fix 1) ──────
                While care is live and the safety card has scrolled
                away, the essentials stay pinned under the app
                header: who this care is for, the allergy, the call
                path (same rule as the safety card — a shared number
                or the profile setting; otherwise Message), and 911.
                One glance, one hand, at hour three as at minute one. */}
            {sit.status === 'in_progress' && safetyPast && (isCaregiver || isFamilySide) && (
                <div
                    role="region"
                    aria-label={S.emergency911}
                    style={{
                        position: 'fixed', top: 64, left: 0, right: 0, zIndex: 40,
                        padding: '0 12px', pointerEvents: 'none',
                    }}
                >
                    <div style={{
                        maxWidth: 616, margin: '0 auto', pointerEvents: 'auto',
                        background: '#FFF6F0', border: '1.5px solid #F8C3B3', borderRadius: 50,
                        boxShadow: '0 6px 18px rgba(30, 107, 78, 0.16)',
                        padding: '7px 8px 7px 14px', display: 'flex', alignItems: 'center', gap: 8,
                        fontFamily: 'Inter, sans-serif', boxSizing: 'border-box',
                    }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: '#2F3E34', whiteSpace: 'nowrap', flexShrink: 0 }}>
                            {(displayChildNames || '').split(',')[0]}
                        </span>
                        {stripKid && stripAllergy && (
                            <span style={{
                                background: '#F8C3B3', color: '#7A3B24', fontSize: 11, fontWeight: 700,
                                padding: '2px 8px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                whiteSpace: 'nowrap', minWidth: 0, overflow: 'hidden',
                                display: 'inline-flex', alignItems: 'center',
                            }}>
                                {/* The allergen itself never truncates —
                                    the label word absorbs the squeeze
                                    (in Spanish it comes first, so an
                                    end-ellipsis would eat the allergen). */}
                                {lang === 'es' ? (
                                    <>
                                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{CB.allergySuffix}&nbsp;</span>
                                        <span style={{ flexShrink: 0 }}>{stripAllergyLabel}</span>
                                    </>
                                ) : (
                                    <>
                                        <span style={{ flexShrink: 0 }}>{stripAllergyLabel}</span>
                                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>&nbsp;{CB.allergySuffix}</span>
                                    </>
                                )}
                            </span>
                        )}
                        <span style={{ flex: 1 }} />
                        {otherParty && (otherNumberShared || otherParty.privacy_show_phone === true) && (otherParty.phone || '').trim() ? (
                            <a
                                href={`tel:${String(otherParty.phone).replace(/[^0-9+]/g, '')}`}
                                style={{
                                    background: '#1E6B4E', color: '#fff', fontSize: 12, fontWeight: 700,
                                    padding: '7px 12px', borderRadius: 50, textDecoration: 'none',
                                    fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                                }}
                            >
                                {isCaregiver ? S.callParent : S.callSitter}
                            </a>
                        ) : otherParty ? (
                            <Link
                                to={`/messages?to=${otherParty.id}`}
                                style={{
                                    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                    fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 50,
                                    textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                                }}
                            >
                                {isCaregiver ? S.messageParent : S.messageSitter}
                            </Link>
                        ) : null}
                        <a
                            href="tel:911"
                            style={{
                                color: '#B3261E', fontSize: 12, fontWeight: 700,
                                padding: '7px 6px', textDecoration: 'none',
                                fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap',
                            }}
                        >
                            {S.call911}
                        </a>
                    </div>
                </div>
            )}
            <div style={{ maxWidth: 640, margin: '0 auto', padding: '28px 20px 60px', display: 'flex', flexDirection: 'column', gap: 24, boxSizing: 'border-box' }}>
                <Link to="/village" style={{ fontSize: 12, color: '#1E6B4E', fontWeight: 600, textDecoration: 'none' }}>{S.backHome}</Link>

                {/* ── HEADER ─────────────────────────────────────────── */}
                <section style={cardStyle}>
                    {needTitleText && (
                        <p style={{ fontSize: 13, fontWeight: 700, color: '#546E5C', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.2 }}>
                            {needTitleText}
                        </p>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: 0, lineHeight: 1.35 }}>
                            {formatDateLong(sit.sit_date, lang)}
                        </h1>
                        <span style={{
                            background: sit.status === 'cancelled' ? '#FDECEA' : sit.status === 'completed' ? '#e8f5f0' : '#d8f5e5',
                            color: sit.status === 'cancelled' ? '#B3261E' : '#1E6B4E',
                            fontSize: 12, fontWeight: 700, padding: '5px 14px', borderRadius: 50,
                        }}>
                            {sitStatusLabel(sit.status, lang)}
                        </span>
                    </div>
                    <div style={{ fontFamily: 'Inter, sans-serif', marginTop: 10 }}>
                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                            {describeSitWhen(sit, lang)}
                        </p>
                        {displayChildNames && (
                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                                {S.forPrefix} {displayChildNames}
                            </p>
                        )}
                        <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                            {otherLabel}: {otherDisplayName}
                        </p>
                        {bookingRate != null ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                {S.agreedRate}: <strong style={{ color: '#1E6B4E' }}>{rateWithBasisText(bookingRate, sit.agreed_rate_basis_children, lang)}</strong>
                            </p>
                        ) : needRate != null && needRate > 0 ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                {S.agreedRate}: <strong style={{ color: '#1E6B4E' }}>${needRate}/hr</strong>
                            </p>
                        ) : profileRate != null && caregiver ? (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                {lang === 'es' ? `${S.rateOf} ${memberLabel(caregiver)}` : `${memberLabel(caregiver)}${S.rateOf}`}: <strong style={{ color: '#1E6B4E' }}>${profileRate}/hr</strong>
                            </p>
                        ) : null}
                        {sit.arrived_at && (
                            <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: '4px 0 0' }}>
                                {S.arrivedAt} {formatUpdateTime(sit.arrived_at)}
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
                                lang={lang}
                                familyConfirmBlocked={isCoParent && !!sit.care_need_id && myNeedAccess !== 'full'}
                            />
                            {/* Walkthrough build: the per-session
                                brief confirm — the DETAILS check,
                                beside the booking check above. Family
                                seat only; the sitter's read-back line
                                renders with Care details below. */}
                            {isFamilySide && (
                                <BriefConfirmBar
                                    sit={sit}
                                    seat="family"
                                    variant="page"
                                    lang={lang}
                                    canConfirm={!(isCoParent && !!sit.care_need_id && myNeedAccess !== 'full')}
                                    onChanged={loadAll}
                                />
                            )}
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16, alignItems: 'center' }}>
                        {isCaregiver && sit.status === 'confirmed' && !sit.arrived_at && !sit.care_ended_at && (
                            arrivalOpen ? (
                                <button type="button" onClick={confirmArrival} disabled={arriving} style={{ ...pillButton, cursor: arriving ? 'wait' : 'pointer' }}>
                                    {S.confirmArrival}
                                </button>
                            ) : (
                                <span style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif' }}>
                                    {S.arrivalOpensBefore} {arrivalOpensAt ? formatTime12(arrivalOpensAt.toTimeString().slice(0, 5)) : ''} {S.arrivalOpensAfter}
                                </span>
                            )
                        )}
                        {isCaregiver && sit.status === 'in_progress' && (
                            <a href="#end-care" style={{ ...pillButton, textDecoration: 'none', display: 'inline-block' }}>
                                {S.endCare}
                            </a>
                        )}
                        {/* Round 6 (fix 10): Add to calendar is a
                            before-the-day action — it keeps its
                            header slot on a confirmed booking and
                            leaves the header once care is live. */}
                        {sit.status === 'confirmed' && (
                            <button
                                type="button"
                                onClick={handleAddToCalendar}
                                style={{
                                    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                }}
                            >
                                {S.addToCalendar}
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
                            {S.cancelledTitle}
                        </p>
                        <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                            {S.cancelledBy} {memberNameFor(sit.cancelled_by)}
                            {sit.cancelled_at ? ` · ${new Date(sit.cancelled_at).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric' })}` : ''}
                            .
                        </p>
                        {sit.cancellation_note && (
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '6px 0 0' }}>
                                {sit.cancelled_by === myId ? S.yourNote : S.theirNote}: “{sit.cancellation_note}”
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
                            <strong>{S.noShowNoted}</strong> {lang === 'es' ? 'por' : 'by'} {memberNameFor(sit.no_show_reported_by)} · {new Date(sit.no_show_reported_at).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric' })}. {S.noShowTail}
                        </p>
                    </section>
                )}
                {/* ── END-OF-CARE RECONCILIATION (Batch 2) ──────
                    The leave-time conversation lives here, in the
                    headline slot: the family confirms (or adjusts)
                    a late end, records an end the sitter never
                    pressed, and — while the summary window runs —
                    reads that the summary is on its way. ─────────── */}
                {canConfirmEnd && actualEndAt && bookedEndAt && (
                    <section style={{ ...cardStyle, background: '#FFF7F2', border: '1.5px solid #F8C3B3' }}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>{S.endConfirmTitle}</h2>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: '0 0 12px' }}>
                            {caregiver ? memberLabel(caregiver) : S.yourSitterWord} {S.endConfirmBodyBefore} {formatUpdateTime(sit.actual_end_at)} {S.endConfirmBodyAfter} {formatUpdateTime(bookedEndAt.toISOString())}. {S.endConfirmQuestion}
                        </p>
                        {actionError && (
                            <p style={{ fontSize: 13, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '0 0 10px' }}>{actionError}</p>
                        )}
                        {!adjustOpen ? (
                            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={() => confirmEndTime(null)}
                                    disabled={confirmBusy}
                                    style={{ ...pillButton, cursor: confirmBusy ? 'wait' : 'pointer' }}
                                >
                                    {S.endConfirmYes}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setAdjustTimeInput(actualEndAt ? `${String(actualEndAt.getHours()).padStart(2, '0')}:${String(actualEndAt.getMinutes()).padStart(2, '0')}` : '');
                                        setAdjustOpen(true);
                                    }}
                                    style={{
                                        background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                        fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {S.endConfirmAdjust}
                                </button>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                <input
                                    type="time"
                                    aria-label={S.recordEndLabel}
                                    value={adjustTimeInput}
                                    onChange={e => setAdjustTimeInput(e.target.value)}
                                    style={{
                                        border: '2px solid #8BD7C7', borderRadius: 12, padding: '10px 12px',
                                        fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', background: '#fff',
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!adjustTimeInput || !sit.sit_date) return;
                                        confirmEndTime(occurredAtFor(adjustTimeInput));
                                    }}
                                    disabled={confirmBusy || !adjustTimeInput}
                                    style={{ ...pillButton, cursor: confirmBusy ? 'wait' : 'pointer' }}
                                >
                                    {S.endConfirmSave}
                                </button>
                            </div>
                        )}
                    </section>
                )}
                {showEndSettledLine && actualEndAt && (
                    <section style={{ ...cardStyle, padding: '14px 20px' }}>
                        <p style={{ fontSize: 13.5, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            <strong>{S.endConfirmedLineBefore}</strong>{' '}
                            {caregiver ? memberLabel(caregiver) : S.yourSitterWord} {S.endConfirmedLineAfter} {formatUpdateTime(sit.actual_end_at)}.
                            {sit.end_confirm_state === 'auto_confirmed' && <> {S.endAutoConfirmedNote}</>}
                        </p>
                    </section>
                )}
                {isCaregiver && careEnded && !sit.sitter_end_at && sit.end_confirm_state === 'confirmed' && actualEndAt && (
                    <section style={{ ...cardStyle, padding: '14px 20px' }}>
                        <p style={{ fontSize: 13.5, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            <strong>{S.endRecordedLineBefore} {formatUpdateTime(sit.actual_end_at)}.</strong>
                        </p>
                    </section>
                )}
                {canRecordEnd && (
                    <section style={{ ...cardStyle, background: '#FFF7F2', border: '1.5px solid #F8C3B3' }}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>{S.stillOpenTitle}</h2>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: '0 0 12px' }}>
                            {S.stillOpenBodyBefore} {caregiver ? memberLabel(caregiver) : S.yourSitterWord} {S.stillOpenBodyAfter}
                        </p>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600, color: '#546E5C', fontFamily: 'Inter, sans-serif' }}>
                                {S.recordEndLabel}
                                <input
                                    type="time"
                                    value={recordEndInput}
                                    onChange={e => setRecordEndInput(e.target.value)}
                                    style={{
                                        border: '2px solid #8BD7C7', borderRadius: 12, padding: '10px 12px',
                                        fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', background: '#fff',
                                    }}
                                />
                            </label>
                            <button
                                type="button"
                                onClick={recordEndByFamily}
                                disabled={recordingEnd}
                                style={{ ...pillButton, cursor: recordingEnd ? 'wait' : 'pointer', alignSelf: 'flex-end' }}
                            >
                                {S.recordEndButton}
                            </button>
                        </div>
                    </section>
                )}
                {summaryPending && isFamilySide && (
                    <section style={cardStyle}>
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>{S.summaryInProgressTitle}</h2>
                        <p style={{ fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {caregiver ? memberLabel(caregiver) : S.yourSitterWord} {S.summaryInProgressBodyBefore} {actualEndAt ? formatUpdateTime(sit.actual_end_at) : ''} {S.summaryInProgressBodyAfter}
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
                        ref={el => { safetyCardRef.current = el; }}
                        aria-label="Allergies and emergency contacts"
                        style={{
                            background: '#FFF6F0', border: '1.5px solid #F8C3B3', borderRadius: 16,
                            padding: '11px 14px', boxShadow: '0 2px 10px rgba(30, 107, 78, 0.05)',
                        }}
                    >
                        <SafetyStrip kids={kids} lang={lang} />
                        {/* Round 6 (fix 6): nap (and evening
                            bedtime) at a glance, on the card that
                            never collapses — the same facts Good
                            to know holds, promoted for live care. */}
                        {napLines.length > 0 && (
                            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 3 }}>
                                {napLines.map((l, i) => (
                                    <p key={i} style={{ fontSize: 12.5, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.45, margin: 0 }}>
                                        <strong>{l.name}</strong>
                                        <span style={{ color: '#546E5C' }}> · {l.label}: </span>{l.value}
                                    </p>
                                ))}
                            </div>
                        )}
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
                                            {isCaregiver ? S.callParent : S.callSitter} · {formatPhoneDisplay(otherParty.phone)}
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
                                            {isCaregiver ? S.callParent : S.callSitter}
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
                                        {isCaregiver ? S.messageParent : S.messageSitter}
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
                                                ? S.sharing
                                                : myNumberShared
                                                    ? S.numberSharedStop
                                                    : S.shareMyNumber}
                                        </button>
                                    )}
                                    {canToggleShare && !(myPhone || '').trim() && (
                                        <span style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', alignSelf: 'center' }}>
                                            {S.addPhoneNote}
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
                                            {S.callEmergencyBefore} {emergency.name} {S.callEmergencyAfter}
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
                                            {S.callEmergencyBefore} {emergency2.name} {S.callEmergencyAfter}
                                        </a>
                                    )}
                                </div>
                                <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '10px 0 0' }}>
                                    {S.emergency911}
                                </p>
                                {myNumberShared && (
                                    <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        {S.numberVisibleBefore} {(otherParty?.first_name || '').trim() || (isCaregiver ? S.theFamily : S.yourSitter)} {S.numberVisibleAfter}
                                    </p>
                                )}
                                {numberShareNote && (
                                    <p style={{ fontSize: 12, color: '#9A4A2F', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        {numberShareNote}
                                    </p>
                                )}
                                {/* Build #10: the co-parent sees the family
                                    side's share state (build #5: visible to
                                    him, never his toggle to flip). */}
                                {isCoParent && familyNumberShared && (
                                    <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        {(family?.first_name || '').trim() || S.theFamilyWord} {S.sharedNumberBefore} {(caregiver?.first_name || '').trim() || S.yourSitter} {S.sharedNumberAfter}
                                    </p>
                                )}
                                {/* Build #10 (F4): he learns he is the
                                    emergency contact from the product,
                                    not from the sitter's call. */}
                                {isCoParent && iAmEmergencyContact && (
                                    <p style={{ fontSize: 12, fontWeight: 600, color: '#9A4A2F', fontFamily: 'Inter, sans-serif', lineHeight: 1.5, margin: '6px 0 0' }}>
                                        {S.youAreEmergencyContact}
                                    </p>
                                )}
                            </>
                        )}
                    </section>
                )}

                {/* ── THE FAMILY'S ALLERGY PLAN (item 12) ──
                    Renders when a child on this booking has a
                    severe structured allergy, or any allergy the
                    family has written a plan for. The body is the
                    FAMILY's own words — Opeari authors nothing
                    medical here beyond the generic 911 footer. A
                    mild allergy never raises it; it stays a line
                    in the safety strip above. */}
                {(sit.status === 'confirmed' || sit.status === 'in_progress' || sit.status === 'completed') && (
                    <FarePanel kids={kids} lang={lang} viewerSeat={isFamilySide ? 'family' : 'caregiver'} />
                )}

                {/* ── CARE UPDATES (top — on the day, the feed is the page) ── */}
                {showCareUpdates && (
                <section style={cardStyle}>
                    <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 14px' }}>{S.careUpdates}</h2>
                    {/* ── Round 6 (fix 2): the composer LEADS the card now.
                        It used to sit under the feed, so every update
                        pushed it — and the urgent button with it — one
                        more scroll away. Above the feed, the urgent
                        path is one glance away at hour three exactly
                        as at minute one; the feed reads below it. ── */}
                    {careStarted && !!sit.care_ended_at && (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: '2px 0 16px', borderBottom: '1px solid #e8f5f0', paddingBottom: 16 }}>
                            {S.updatesClosedNote}
                        </p>
                    )}
                    {careStarted && !sit.care_ended_at && (
                        <div style={{ marginTop: 2, borderBottom: '1px solid #e8f5f0', paddingBottom: 16, marginBottom: 16 }}>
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
                                    {S.needsAttentionNow}
                                </button>
                                <span style={{ fontSize: 12, color: urgentMode ? '#B3261E' : '#546E5C', fontFamily: 'Inter, sans-serif', fontWeight: urgentMode ? 700 : 400 }}>
                                    {urgentMode
                                        ? S.urgentOn
                                        : S.urgentOff}
                                </span>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                {(overnightCare ? OVERNIGHT_UPDATE_KINDS : UPDATE_KINDS).map(k => {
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
                                        {kindLabelFor(k.value)}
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
                                            {diaperLabelFor(q)}
                                        </button>
                                    ))}
                                    <span style={{ fontSize: 12, color: '#546E5C', alignSelf: 'center' }}>
                                        {S.oneTapNote}
                                    </span>
                                </div>
                            )}
                            <textarea
                                value={draftText}
                                onChange={e => setDraftText(e.target.value)}
                                rows={3}
                                aria-label={S.writeUpdateAria}
                                placeholder={urgentMode
                                    ? S.urgentPlaceholder
                                    : draftKind === 'photo' ? S.photoCaptionPlaceholder : S.writePlaceholder}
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
                                    {S.timeLabel}{' '}
                                    <input
                                        type="time"
                                        value={draftTime}
                                        onChange={e => setDraftTime(e.target.value)}
                                        aria-label={S.timeAria}
                                        style={{
                                            border: '2px solid #8BD7C7', borderRadius: 10,
                                            padding: '7px 9px', fontSize: 13, color: '#2F3E34',
                                            fontFamily: 'Inter, sans-serif', background: '#fff',
                                        }}
                                    />
                                </label>
                                <span style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif' }}>
                                    {S.leaveBlankNote}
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
                                        {photoFile ? S.chooseDifferentPhoto : S.choosePhoto}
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
                                            {lang === 'es' ? `${photoFile.name}: ${S.photoSharedSuffix}` : `${photoFile.name} ${S.photoSharedSuffix}`}
                                        </p>
                                    )}
                                    <p style={{ fontSize: 12, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: '6px 0 0' }}>
                                        {S.photosPrivate}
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
                                {urgentMode ? S.sendUrgent : S.postUpdate}
                            </button>
                            {composerNote && (
                                <p role="alert" style={{ fontSize: 12, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: '10px 0 0' }}>
                                    {composerNote}
                                </p>
                            )}
                        </div>
                    )}
                    {updates.length === 0 ? (
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                            {sit.status === 'cancelled'
                                ? S.noUpdatesCancelled
                                : isCaregiver
                                    ? S.noUpdatesCaregiver
                                    : `${S.noUpdatesFamilyBefore} ${caregiver?.first_name || S.yourSitterFallback} ${S.noUpdatesFamilyAfter}`}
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
                                            {kindLabelFor(u.kind)}
                                        </span>
                                        <span style={{ fontSize: 12, color: '#546E5C' }}>{formatUpdateTime(effectiveTime(u))}</span>
                                        {u.edited_at && (
                                            <span style={{ fontSize: 11, color: '#8A9A90', fontStyle: 'italic' }}>{S.edited}</span>
                                        )}
                                        {loggedLater(u) && (
                                            <span style={{ fontSize: 11, color: '#8A9A90', fontStyle: 'italic' }}>{S.loggedLater}</span>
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
                                                {S.edit}
                                            </button>
                                        )}
                                    </div>
                                    {u.photo_url && (u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const idx = feedPhotoIndexByUpdateId[u.id];
                                                if (idx !== undefined) setFeedViewer(idx);
                                            }}
                                            aria-label="View this photo full size"
                                            style={{
                                                display: 'block', width: '100%', padding: 0, border: 'none',
                                                background: 'none', cursor: 'zoom-in', marginBottom: 6,
                                            }}
                                        >
                                            <span style={{
                                                display: 'block', width: '100%', aspectRatio: '4 / 3',
                                                borderRadius: 12, overflow: 'hidden', background: '#EEF3F0',
                                            }}>
                                                <img
                                                    src={u.photo_url.startsWith('http') ? u.photo_url : photoUrls[u.photo_url]}
                                                    alt="Photo shared by the sitter during the day"
                                                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                                />
                                            </span>
                                        </button>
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
                                                    {S.timeLabel}{' '}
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
                                                    {savingEdit ? S.saving : S.save}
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
                                                    {S.cancel}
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
                                                ...(coParent?.first_name && sit.co_parent_member_id ? { [sit.co_parent_member_id]: coParent.first_name } : {}),
                                            }}
                                            onChanged={loadUpdateReactions}
                                        />
                                    )}
                                </div>
                                );
                            })}
                        </div>
                    )}


                    {showGentleBanner && (
                        <div style={{ marginTop: 16, background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 12, padding: '12px 14px', fontFamily: 'Inter, sans-serif', display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between' }}>
                            <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: 0 }}>
                                {S.gentleBanner}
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

                </section>
                )}

                {/* Walkthrough build: the family's brief-confirm
                    stamp, read back to the sitter as one quiet line
                    above the details it covers. Renders nothing
                    until the family confirms. */}
                {isCaregiver && (
                    <BriefConfirmBar sit={sit} seat="caregiver" lang={lang} />
                )}

                {/* ── CARE DETAILS (collapsible, Dec 1 length pass) ──
                    The packet: arrival, codes, house notes, emergency
                    contacts. Expanded by default before care starts —
                    the sitter needs it at arrival — and collapsed once
                    care is underway; the safety strip above never
                    folds either way. */}
                <DisclosureSection
                    title={S.careDetails}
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
                        const masked = section.key === 'wifi' && sit.status === 'completed' && !codesRevealed;
                        return (
                        <div key={section.key} style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                {section.title}
                            </h3>
                            {masked ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                                    <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                                        {S.codesHidden}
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
                                        {S.show}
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

                    {(emergency || emergency2 || kidsWithMedical.length > 0) && (
                        <div style={{ fontFamily: 'Inter, sans-serif', marginTop: 18, borderTop: '1px solid #e8f5f0', paddingTop: 14 }}>
                            <h3 style={{ fontWeight: 700, fontSize: 13, color: '#546E5C', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 }}>
                                {S.emergency}
                            </h3>
                            <p style={{ fontSize: 13.5, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.6, margin: '0 0 8px' }}>
                                {S.emergency911}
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
                            {/* G-J lines: pediatrician + medication
                                location, per child, in the family's
                                own words — beside the contacts, where
                                a sitter looks on the worst day. */}
                            {kidsWithMedical.map(k => {
                                const pedPhone = (k.pediatrician_phone || '').replace(/[^0-9+]/g, '');
                                return (
                                    <div key={`medical-${k.id}`} style={{ marginTop: 12 }}>
                                        {(k.pediatrician_name || '').trim() && (
                                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 2px' }}>
                                                <span style={{ color: '#546E5C' }}>{kidName(k, lang)} · {CB.pediatrician}: </span>
                                                <strong>{(k.pediatrician_name as string).trim()}</strong>
                                                {pedPhone && (
                                                    <>
                                                        {' — '}
                                                        <a href={`tel:${pedPhone}`} style={{ color: '#1E6B4E', fontWeight: 700 }}>
                                                            {formatPhoneDisplay(k.pediatrician_phone)}
                                                        </a>
                                                    </>
                                                )}
                                            </p>
                                        )}
                                        {((k.medication_notes || '').trim() || (k.medication_location || '').trim()) && (
                                            <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                                                <span style={{ color: '#546E5C' }}>{kidName(k, lang)} · {CB.medication}: </span>
                                                {[(k.medication_notes || '').trim(), (k.medication_location || '').trim()].filter(Boolean).join(' — ')}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </DisclosureSection>

                {/* ── GOOD TO KNOW (collapsible) ───────────────────
                    Each child's notes as glance cards — everything
                    beyond the pinned allergies, one tap away. */}
                <DisclosureSection
                    title={S.goodToKnow}
                    open={goodToKnowOpen}
                    onToggle={() => setGoodToKnowOpen(o => !o)}
                >
                        {kids.length > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                {kids.map((kid, i) => (
                                    <KidCareCard key={kid.id} kid={kid} index={i} defaultOpen={kids.length === 1} lang={lang} />
                                ))}
                            </div>
                        ) : (
                            <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: 0 }}>
                                {displayChildNames ? `${S.childrenPrefix}: ${displayChildNames}` : S.childDetailsFallback}
                            </p>
                        )}
                </DisclosureSection>

                {/* ── PLAY IDEAS (collapsible) ─────────────────────
                    An offer, not a content block: folded away until
                    someone wants an idea. */}
                {(sit.status === 'confirmed' || sit.status === 'in_progress') && (chosenIdeas.length > 0 || kidBands.length > 0) && (
                    <DisclosureSection
                        title={S.playIdeas}
                        open={playIdeasOpen}
                        onToggle={() => setPlayIdeasOpen(o => !o)}
                    >
                        <PlayIdeasCard
                            chosenIdeas={chosenIdeas}
                            kidBands={kidBands}
                            doneActivityNames={doneActivityNames}
                            canMarkDone={careStarted && !sit.care_ended_at}
                            onMarkDone={idea => postActivityDone(idea.id)}
                            postingIdea={postingIdea}
                        />
                    </DisclosureSection>
                )}

                {/* ── END CARE (the summary itself renders under the header — build #42) ── */}
                {!hasSummary && canRunSit && (careStarted || !!sit.care_ended_at) ? (
                    <section style={cardStyle} id="end-care">
                        <h2 style={{ fontWeight: 700, fontSize: 16, color: '#1E6B4E', margin: '0 0 12px' }}>{S.endCareTitle}</h2>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontFamily: 'Inter, sans-serif' }}>
                            {/* Batch 2: the leave time is part of
                                ending care — hers to record, the
                                family's to confirm when it ran
                                late. Inside the window it can
                                still be corrected while unconfirmed. */}
                            {careEnded && actualEndAt && (
                                <p style={{ fontSize: 13, color: '#546E5C', lineHeight: 1.6, margin: 0 }}>
                                    {S.summaryWindowNoteBefore} {formatUpdateTime(sit.actual_end_at)}. {S.summaryWindowNoteAfter} {dueLabel}.
                                </p>
                            )}
                            <div>
                                <label htmlFor="end-time" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>
                                    {careEnded ? S.fixEndTime : S.endTimeLabel}
                                </label>
                                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                    <input
                                        id="end-time"
                                        type="time"
                                        value={endTimeInput}
                                        onChange={e => setEndTimeInput(e.target.value)}
                                        style={{
                                            border: '2px solid #8BD7C7', borderRadius: 12, padding: '10px 12px',
                                            fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', background: '#fff',
                                        }}
                                    />
                                    {careEnded && sit.end_confirm_state !== 'confirmed' && sit.end_confirm_state !== 'auto_confirmed' ? (
                                        <button
                                            type="button"
                                            onClick={fixEndTime}
                                            disabled={endingCare || !endTimeInput}
                                            style={{
                                                background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                                fontSize: 12, fontWeight: 700, padding: '9px 18px', borderRadius: 50,
                                                cursor: endingCare ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                            }}
                                        >
                                            {S.updateEndTime}
                                        </button>
                                    ) : !careEnded ? (
                                        <span style={{ fontSize: 12, color: '#546E5C' }}>{S.endTimeNowHint}</span>
                                    ) : null}
                                </div>
                            </div>
                            <div>
                                {/* Round 6 (fix 9): the mood step has
                                    its OWN heading — "How did it go?"
                                    belongs to the reflection below,
                                    and the two never share it again. */}
                                <p style={{ fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>{S.endCareMoodLabel}</p>
                                <div role="group" aria-label={S.endCareMoodLabel} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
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
                                            {moodLabelFor(m)}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div>
                                <label htmlFor="sum-composed" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>
                                    {S.summaryLabel}
                                </label>
                                <textarea
                                    id="sum-composed"
                                    value={summaryDraft}
                                    onChange={e => { setSummaryDraft(e.target.value); setSummaryEdited(true); }}
                                    rows={6}
                                    placeholder={S.summaryPlaceholder}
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
                                <label htmlFor="sum-extra" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#546E5C', margin: '0 0 6px' }}>{S.anythingElse}</label>
                                <textarea
                                    id="sum-extra"
                                    value={sumExtra}
                                    onChange={e => setSumExtra(e.target.value)}
                                    rows={2}
                                    placeholder={S.extraPlaceholder}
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
                                        {S.emptyFeedNote}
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
                                            {S.endCareAnyway}
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                careEnded ? (
                                    <button
                                        type="button"
                                        onClick={submitSummary}
                                        disabled={savingSummary}
                                        style={{ ...pillButton, alignSelf: 'flex-start', cursor: savingSummary ? 'wait' : 'pointer' }}
                                    >
                                        {S.shareSummaryOnly}
                                    </button>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
                                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                                            <button
                                                type="button"
                                                onClick={submitSummary}
                                                disabled={savingSummary || endingCare}
                                                style={{ ...pillButton, cursor: savingSummary || endingCare ? 'wait' : 'pointer' }}
                                            >
                                                {S.shareSummaryEnd}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={async () => { const ended = await endCareNow(); if (ended !== false) loadAll(); }}
                                                disabled={endingCare || savingSummary}
                                                style={{
                                                    background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7',
                                                    fontSize: 13, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                                    cursor: endingCare ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                }}
                                            >
                                                {S.endCareNow}
                                            </button>
                                        </div>
                                        <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: 0 }}>{S.endCareLaterNote}</p>
                                    </div>
                                )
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

                {/* ── BOOK AGAIN (Batch 2) ─────────────────────────
                    One-tap rebook for the family who had this care:
                    the create form arrives pre-filled from THIS
                    booking (children, details, the brief, the agreed
                    rate as their suggestion) with the date and time
                    left blank to pick fresh. The sitter is picked
                    there — the parent can always choose someone
                    else instead. */}
                {sit.status === 'completed' && isFamily && sit.caregiver_member_id && (
                    <section style={cardStyle}>
                        <Link
                            to={`/plan?sitter=${sit.caregiver_member_id}&fromSit=${sit.id}`}
                            style={{
                                display: 'inline-block', background: '#1E6B4E', color: '#fff',
                                fontSize: 14, fontWeight: 700, padding: '12px 22px', borderRadius: 50,
                                textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                            }}
                        >
                            {S.bookAgainBefore} {(caregiver?.preferred_name || caregiver?.first_name || '').trim() || S.yourSitterWord}{S.bookAgainAfter ? ` ${S.bookAgainAfter}` : ''}
                        </Link>
                        <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.6, margin: '10px 0 0' }}>
                            {S.bookAgainSub}
                        </p>
                    </section>
                )}

                {/* ── HOW DID IT GO (reflections) ─────────────
                    The section itself now lives in the summary
                    block above (see reflectionSection) — this is
                    its fallback seat for a completed day with no
                    summary block. */}
                {!hasSummary && reflectionSection}

                {/* ── TELL OPEARI (Round 6, fix 4; Round 7 mirror) ──
                    Each seat's private line to the Opeari team,
                    under the reflection and visually apart from it.
                    The sitter's reports live in sitter_reports, the
                    family's in family_reports — neither seat has any
                    read path to the other's table. */}
                {sit.status === 'completed' && isCaregiver && (
                    <TellOpeari
                        sitId={sit.id}
                        counterpartFirstName={(family?.first_name || '').trim() || S.theFamilyWord}
                        source="end_of_care"
                        lang={lang}
                    />
                )}
                {sit.status === 'completed' && isFamilySide && (
                    <TellOpeari
                        sitId={sit.id}
                        counterpartFirstName={(caregiver?.first_name || '').trim() || S.sitterWord}
                        source="end_of_care"
                        lang={lang}
                        variant="family"
                    />
                )}

                {/* ── THE MANAGE ROW (Round 6, fix 7) ──────────────
                    Demoted from a card to what it is: the least-used,
                    most consequential corner of the page. A quiet row
                    of muted text links at the very bottom — share,
                    cancel, no-show, contact — each opening its block
                    underneath. No card, no chevron, no heading (the
                    old title was hardcoded English on Spanish pages;
                    every string here is dictionary copy now). Red
                    lives only inside the cancel panel it opens. */}
                {showManage && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                        <nav
                            aria-label={S.contactOpeari}
                            style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', padding: '0 8px' }}
                        >
                            {([
                                (sit.status === 'confirmed' || sit.status === 'in_progress')
                                    ? { key: 'share', label: S.shareCareAccess, onClick: () => setShareRowOpen(o => !o) }
                                    : null,
                                canCancel && !cancelOpen
                                    ? { key: 'cancel', label: S.cancelThisCare, onClick: () => setCancelOpen(true) }
                                    : null,
                                canReportNoShow
                                    ? { key: 'noshow', label: S.noteNoShow, onClick: () => setNoShowOpen(o => !o) }
                                    : null,
                                (isCaregiver || isFamilySide)
                                    ? { key: 'contact', label: S.contactOpeari, onClick: () => setContactOpen(o => !o) }
                                    : null,
                            ] as ({ key: string; label: string; onClick: () => void } | null)[]).filter(Boolean).map((link, i) => (
                                <span key={link!.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                                    {i > 0 && <span aria-hidden="true" style={{ color: '#B9CFC2', fontSize: 12 }}>·</span>}
                                    <button
                                        type="button"
                                        onClick={link!.onClick}
                                        style={{
                                            background: 'none', border: 'none', padding: '4px 2px', cursor: 'pointer',
                                            fontSize: 12.5, fontWeight: 600, color: '#546E5C',
                                            fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {link!.label}
                                    </button>
                                </span>
                            ))}
                        </nav>

                        {shareRowOpen && (sit.status === 'confirmed' || sit.status === 'in_progress') && (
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

                        {/* The standing door (fix 4; Round 7 mirror):
                            a mid-booking problem that can't wait for
                            end-of-care reaches the Opeari team from
                            here — the other side never sees it. The
                            family's door used to be a mailto link;
                            now both seats get the structured report. */}
                        {contactOpen && isCaregiver && (
                            <TellOpeari
                                sitId={sit.id}
                                counterpartFirstName={(family?.first_name || '').trim() || S.theFamilyWord}
                                source="contact"
                                lang={lang}
                            />
                        )}
                        {contactOpen && isFamilySide && (
                            <TellOpeari
                                sitId={sit.id}
                                counterpartFirstName={(caregiver?.first_name || '').trim() || S.sitterWord}
                                source="contact"
                                lang={lang}
                                variant="family"
                            />
                        )}

                        {/* ── Cancel this care (wave 2) ── the
                            confirm panel says plainly what happens:
                            the other side is told right away, and
                            the booking stays on record. The panel
                            keeps its red — it is the one destructive
                            act on the page. */}
                        {canCancel && cancelOpen && (
                            <div style={{ background: '#FDECEA', border: '1.5px solid #B3261E', borderRadius: 12, padding: '14px 16px', fontFamily: 'Inter, sans-serif' }}>
                                <p style={{ fontSize: 14, fontWeight: 700, color: '#B3261E', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                                    {S.cancelTitle}
                                </p>
                                <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    {otherDisplayName} {S.cancelToldAfter}
                                </p>
                                <p style={{ fontSize: 13, fontWeight: 600, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    {cancelPolicyLine}
                                </p>
                                <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    {S.cancelEmailBefore} {otherDisplayName} {S.cancelEmailAfter}
                                </p>
                                <textarea
                                    value={cancelNote}
                                    onChange={e => setCancelNote(e.target.value)}
                                    rows={2}
                                    aria-label={`${S.cancelNoteAriaBefore} ${otherDisplayName} ${S.cancelNoteAriaAfter}`}
                                    placeholder={`${S.cancelNoteAriaBefore} ${otherDisplayName} ${S.cancelNotePlaceholderAfter}`}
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
                                        {cancelling ? S.cancelling : S.cancelConfirm}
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
                                        {S.keepCare}
                                    </button>
                                </div>
                            </div>
                        )}
                        {actionError && (
                            <p style={{ fontSize: 13, color: '#B3261E', fontFamily: 'Inter, sans-serif', margin: 0 }}>{actionError}</p>
                        )}

                        {canReportNoShow && noShowOpen && (
                            <section
                                aria-label={S.noteNoShow}
                                style={{
                                    background: '#FFF7F2', border: '1.5px solid #F8C3B3', borderRadius: 16,
                                    padding: '12px 16px', fontFamily: 'Inter, sans-serif',
                                }}
                            >
                                <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 10px' }}>
                                    {S.noShowBodyBefore} {sit.start_time ? formatTime12(sit.start_time) : S.noShowPlannedTime}{S.noShowBodyMiddle} {otherDisplayName} {S.noShowBodyMiddle2} {otherDisplayName} {S.noShowBodyAfter}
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
                                    {reportingNoShow ? S.noting : S.noteNoShow}
                                </button>
                            </section>
                        )}
                    </div>
                )}
            </div>

            {/* ── Full-size photo viewers (build #44; shared
                PhotoLightbox since build #7) ──────────────────
                The keepsake's viewer keeps its Save photo action —
                the guaranteed per-photo save path on any phone —
                and the feed's photos open in the same viewer. */}
            <PhotoLightbox
                photos={summaryData.photos}
                index={photoViewer}
                onClose={() => setPhotoViewer(null)}
                onNavigate={setPhotoViewer}
                saveHrefFor={(p, i) => photoDownloadHref(p.url, i)}
            />
            <PhotoLightbox
                photos={feedPhotos}
                index={feedViewer}
                onClose={() => setFeedViewer(null)}
                onNavigate={setFeedViewer}
                saveHrefFor={(p, i) => photoDownloadHref(p.url, i)}
            />
        </div>
    );
}
