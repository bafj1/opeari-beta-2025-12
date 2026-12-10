import React, { useMemo, useState } from 'react';
import TimePicker from '../common/TimePicker';
import type { CareNeed } from '../../types/careNeed';
import {
    CO_PARENT_ACCESS_LEVELS,
    accessLevelDetail,
    accessLevelLabel,
    coParentAccessOf,
    formatTime12,
    rateWithBasisText,
    serviceKindChipStyle,
    type CoParentAccess,
} from '../../lib/sitHelpers';
import { bandsForKids } from '../../lib/playIdeas';
import { strings, useLang } from '../../lib/i18n';
import { isChildcareServiceType, type ServiceKind } from '../../lib/serviceKinds';

/**
 * The ONE care-need editor (round 3): the create flow and the Edit Care
 * Need modal both render this component, so the two can never drift
 * apart again. Fields: title, ONE kind picker (2026-12-06 dedupe —
 * the taxonomy kinds in two sections, everyday first and specialty
 * smaller below; the legacy Babysitter / Nanny / Mother's helper /
 * Au pair sub-picker is gone, so a need can never again carry two
 * disagreeing kind answers), Once-or-Recurring frequency with a
 * Google-Calendar-style cadence + end choice, compact 12-hour time
 * pickers, an Overnight stay modifier (build #49 — overnight is no
 * longer a kind; chunk 2 made its fee a separate field on top of the
 * hourly rate), children, the rate (the sitter's own when sending
 * directly to a sitter — no rate UI at all, set or unset; on an open
 * post, one optional family budget plus "caregivers may propose" —
 * Build #3), share-with, notes.
 *
 * Storage mapping (no schema change for frequency): Once → 'one-time',
 * legacy date-range rows → 'temporary', Recurring → 'regular' + the
 * new cadence / recur_count columns. Legacy stored values map in and
 * out without data loss. Legacy kind 'overnight' rows were folded
 * onto babysitter + the overnight flag by the build #49 migration;
 * needToDraft still maps any straggler the same way.
 */

export type EditorKind = 'babysitter' | 'nanny' | 'mothers_helper' | 'au_pair';
// The legacy childcare shapes. Since the 2026-12-06 picker dedupe the
// parent never picks one of these directly — the ONE kind picker sets
// the taxonomy kind (serviceKind below) and the shape is DERIVED from
// it (babysitting → babysitter, nanny / live-in nanny → nanny).
// 'mothers_helper' and 'au_pair' survive only as mappings for legacy
// stored rows (needToDraft): no new selection can produce them —
// mother's helper was never in the taxonomy, and an au pair is a J-1
// agency placement, not a kind a family hires directly.
export type EditorMode = 'once' | 'range' | 'recurring';
export type EditorCadence = 'weekly' | 'biweekly' | 'monthly' | 'custom';

export interface CareNeedDraft {
    title: string;
    // Caretaker-services (2026-12-05): the opening question — what
    // KIND of care is this need for (src/lib/serviceKinds.ts).
    // Babysitting / nanny are the childcare family and flow as
    // before; every other kind is concierge-only — the Opeari team
    // matches by hand and the need never posts publicly. `kind`
    // below is the DERIVED childcare shape (see EditorKind): it is
    // set from serviceKind, never picked on its own, and only the
    // childcare family renders shape-dependent sections for it.
    serviceKind: ServiceKind;
    kind: EditorKind;
    mode: EditorMode;
    cadence: EditorCadence;
    recurDays: string[]; // weekday codes for cadence 'custom'
    endMode: 'date' | 'count';
    recurCount: number;
    startDate: string; // YYYY-MM-DD
    endDate: string; // YYYY-MM-DD ('' = none)
    startTime: string; // HH:MM 24h
    endTime: string;
    selectedKids: string[]; // kid ids; [] = no specific children named
    playIdeas: string[]; // age-band activity ids the parent picked (build #22)
    overnight: boolean; // build #49: the overnight-stay modifier
    overnightRate: string; // chunk 2: the per-night overnight FEE (on top of the hourly rate)
    rate: string;
    // Build #3 (rates simplified): an open post carries ONE optional
    // budget (the rate field — the family's suggestion, never a term)
    // plus this flag: may caregivers propose their own rate instead?
    // Stored as care_needs.rate_mode — 'open' when proposals are
    // welcome (with or without a budget on the need), 'budget' when
    // they are not. The third stored mode, 'sitter', is contextual
    // (rateContext / directNoRate below): a direct send to one
    // sitter, where her rate — set or not — is the whole story and
    // this section renders no rate UI at all.
    allowProposals: boolean;
    rateBasis: 'hourly' | 'monthly'; // nanny framing (chunk 2)
    shareWithId: string; // '' = nobody
    shareAccess: CoParentAccess; // build #29: what the share allows
    notes: string;
}

export interface EditorKid {
    id: string;
    name: string;
    /** YYYY-MM-DD — drives ages and the play-idea age bands. */
    birthday?: string | null;
    /** "Kit, 2" — name + age, captured onto the need at save. */
    display?: string;
}

export interface EditorConnection {
    id: string;
    name: string;
    role: string | null;
    /** Build #29: shares a household with the person filling in the
     *  form — their default access level is 'full', not 'view'. */
    inHousehold?: boolean;
    /** Build #49: this parent has shared care with them before (a
     *  past need names them as its share) — the share picker keeps
     *  them one tap away instead of inside the full list. */
    sharedBefore?: boolean;
}

const DAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_LABELS: Record<string, string> = {
    // Two letters, never one: single letters repeat (T for Tuesday
    // AND Thursday, S for Saturday AND Sunday) and the rehearsal
    // mis-tap stored Thursday+Friday for Friday+Saturday
    // (golden-path rehearsal, 2026-12-09).
    mon: 'Mo', tue: 'Tu', wed: 'We', thu: 'Th', fri: 'Fr', sat: 'Sa', sun: 'Su',
};
const DAY_FULL: Record<string, string> = {
    mon: 'Mondays', tue: 'Tuesdays', wed: 'Wednesdays', thu: 'Thursdays',
    fri: 'Fridays', sat: 'Saturdays', sun: 'Sundays',
};

export function todayStr(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function emptyDraft(kidIds: string[]): CareNeedDraft {
    return {
        title: '',
        serviceKind: 'babysitting',
        kind: 'babysitter',
        mode: 'once',
        cadence: 'weekly',
        recurDays: [],
        endMode: 'date',
        recurCount: 8,
        startDate: todayStr(),
        endDate: '',
        startTime: '09:00',
        endTime: '17:00',
        selectedKids: kidIds,
        playIdeas: [],
        overnight: false,
        overnightRate: '100',
        rate: '',
        allowProposals: true,
        rateBasis: 'hourly',
        shareWithId: '',
        shareAccess: 'view',
        notes: '',
    };
}

/** Map a stored care_needs row into the editor model. */
export function needToDraft(need: CareNeed, allKidIds: string[]): CareNeedDraft {
    const dt = (need.duration_type || 'one-time').toLowerCase();
    const mode: EditorMode = dt === 'temporary' || dt === 'short-term'
        ? 'range'
        : dt === 'regular' || dt === 'ongoing' || dt === 'backup'
            ? 'recurring'
            : 'once';
    const days = (need.days_needed || []).map((d) => String(d).toLowerCase().slice(0, 3));
    let cadence: EditorCadence = 'weekly';
    const stored = (need.cadence || '').toLowerCase();
    if (stored === 'weekly' || stored === 'biweekly' || stored === 'monthly' || stored === 'custom') {
        cadence = stored as EditorCadence;
    } else if (mode === 'recurring' && days.length > 1) {
        cadence = 'custom';
    }
    // care_type 'mothers-helper' was historically stored as a modifier
    // on 'babysitter'; both spellings map to the one chip. 'overnight'
    // was a peer kind until build #49 — it now maps to babysitter +
    // the overnight modifier (the migration folded stored rows the
    // same way; this covers any straggler).
    const ct = (need.care_type || '').toLowerCase();
    const legacyOvernight = need.kind === 'overnight' || ct === 'overnight';
    const kind: EditorKind = need.kind === 'mothers_helper' || ct === 'mothers-helper' || ct === 'mothers_helper'
        ? 'mothers_helper'
        : need.kind === 'au_pair' || ct === 'au_pair' || ct === 'aupair' || ct === 'au-pair'
            ? 'au_pair'
            : need.kind === 'nanny' || ct === 'nanny'
                ? 'nanny'
                : 'babysitter';
    const overnight = Boolean(need.overnight) || legacyOvernight;
    // The taxonomy value the row carries. 'childcare' (the stored
    // default, every pre-taxonomy row) and anything unrecognized
    // derive from the childcare shape mapped above; the four
    // concierge kinds carry through as themselves.
    const st = (need.service_type || '').toLowerCase();
    const serviceKind: ServiceKind =
        st === 'birth_doula' || st === 'postpartum_doula' || st === 'night_nurse' || st === 'pet_care'
            ? st
            : st === 'live_in_nanny'
                ? 'live_in_nanny'
                : st === 'nanny' || kind === 'nanny'
                    ? 'nanny'
                    : 'babysitting';
    // The legacy "Children: …" line inside notes is redundant with the
    // structured children selection — strip it for display.
    const notes = (need.notes_for_caregiver || '')
        .split('\n')
        .filter((line) => !/^Children:\s*/.test(line.trim()))
        .join('\n')
        .trim();
    return {
        title: need.name || '',
        serviceKind,
        kind,
        mode,
        cadence,
        recurDays: cadence === 'custom' ? days : [],
        endMode: need.recur_count ? 'count' : 'date',
        recurCount: need.recur_count || 8,
        startDate: need.start_date || todayStr(),
        endDate: need.end_date || '',
        startTime: (need.start_time || '09:00').slice(0, 5),
        endTime: (need.end_time || '17:00').slice(0, 5),
        selectedKids: allKidIds,
        playIdeas: Array.isArray((need as any).play_ideas) ? ((need as any).play_ideas as string[]) : [],
        overnight,
        overnightRate: need.overnight_rate != null ? String(need.overnight_rate) : '100',
        rate: need.hourly_rate != null ? String(need.hourly_rate) : '',
        allowProposals: need.rate_mode === 'open',
        rateBasis: need.rate_basis === 'monthly' ? 'monthly' : 'hourly',
        shareWithId: need.co_parent_member_id || '',
        shareAccess: coParentAccessOf(need),
        notes,
    };
}

/** Map the editor model back to a care_needs payload. */
export function draftToPayload(
    draft: CareNeedDraft,
    kidsById: Map<string, EditorKid>,
): Record<string, unknown> {
    const weekdayOfStart = (() => {
        const d = new Date(`${draft.startDate}T12:00:00`);
        return DAY_CODES[(d.getDay() + 6) % 7];
    })();
    let daysNeeded: string[] = [];
    let cadence: string | null = null;
    let recurCount: number | null = null;
    let endDate: string | null = null;
    let durationType = 'one-time';
    if (draft.mode === 'range') {
        durationType = 'temporary';
        endDate = draft.endDate || null;
    } else if (draft.mode === 'recurring') {
        durationType = 'regular';
        cadence = draft.cadence;
        if (draft.cadence === 'custom') daysNeeded = draft.recurDays;
        else if (draft.cadence === 'weekly' || draft.cadence === 'biweekly') daysNeeded = [weekdayOfStart];
        if (draft.endMode === 'count') recurCount = Math.max(1, draft.recurCount || 1);
        else endDate = draft.endDate || null;
    }
    const titleText = draft.title.trim() || null;
    // Names + ages ("Kit, 2") — the display string the loaders built
    // from the kids rows. Falls back to the bare name when a loader
    // didn't provide one.
    const childrenDisplay = draft.selectedKids
        .map((id) => {
            const kid = kidsById.get(id);
            return kid ? (kid.display || kid.name) : null;
        })
        .filter(Boolean)
        .join(', ');
    const rateNum = draft.rate.trim() === '' ? null : Number(draft.rate);
    const overnightNum = draft.overnightRate.trim() === '' ? null : Number(draft.overnightRate);
    // Concierge kinds (doula / overnight newborn / pet care) carry
    // none of the childcare-only payload: no children display, no
    // play ideas, no rate framing, no overnight-stay flag. Forcing
    // them empty here means a mid-form kind switch can never leak
    // childcare fields into a concierge need (or the reverse).
    const concierge = !isChildcareServiceType(draft.serviceKind);
    return {
        // Both title columns are written: different surfaces read
        // different ones (name on the editor/cards, title in
        // needTitle) — one value, no drift.
        name: titleText,
        title: titleText,
        kind: draft.kind,
        care_type: draft.kind === 'nanny' ? 'nanny' : draft.kind === 'au_pair' ? 'au_pair' : 'babysitter',
        // The taxonomy value (src/lib/serviceKinds.ts) — the same
        // stored vocabulary as the referral form and the profiles.
        service_type: draft.serviceKind,
        // The mothers-helper sub-role: kind carries it, and the
        // boolean column the cards/detail read is kept in step.
        mothers_helper: draft.kind === 'mothers_helper',
        duration_type: durationType,
        cadence,
        recur_count: recurCount,
        days_needed: daysNeeded,
        start_date: draft.startDate,
        end_date: endDate,
        start_time: draft.startTime,
        end_time: draft.endTime,
        // Rate shape (build #49, reworked chunk 2, simplified
        // Build #3): a legacy au pair row carries no hourly framing
        // at all (the shape is unreachable for new needs since the
        // 2026-12-06 dedupe — it survives here so a stored au pair
        // row saves back exactly as it was). An
        // overnight stay no longer replaces the hourly rate — the
        // hourly suggestion stands and the overnight fee rides on
        // top (both stored, read together as "$25/hr + $100/night").
        // The optional budget is stored in BOTH proposal shapes: a
        // budget with proposals welcome is a starting point a
        // caregiver may answer with her own rate; without proposals
        // it is the rate she accepts or declines. A direct send to a
        // sitter also stays NULL — her profile rate is the term
        // (build #26/#49); the create flow stamps rate_mode 'sitter'
        // on those.
        hourly_rate: concierge || draft.kind === 'au_pair'
            ? null
            : rateNum != null && !Number.isNaN(rateNum) ? rateNum : null,
        rate_mode: concierge || draft.kind === 'au_pair' ? null : draft.allowProposals ? 'open' : 'budget',
        rate_basis: concierge ? null : draft.kind === 'nanny' ? draft.rateBasis : 'hourly',
        overnight: !concierge && draft.overnight,
        overnight_rate: !concierge && draft.overnight && overnightNum != null && !Number.isNaN(overnightNum)
            ? overnightNum
            : null,
        children_display: concierge ? null : (childrenDisplay || null),
        play_ideas: concierge ? [] : draft.playIdeas,
        co_parent_member_id: draft.shareWithId || null,
        co_parent_access: draft.shareWithId ? draft.shareAccess : 'view',
        notes_for_caregiver: draft.notes.trim() || null,
    };
}

export interface DraftErrors {
    dateError: string | null;
    endError: string | null;
    durationError: string | null;
    leadError: string | null;
}

const ONE_HOUR_MS = 60 * 60 * 1000;

export function validateDraft(draft: CareNeedDraft): DraftErrors {
    const errors: DraftErrors = { dateError: null, endError: null, durationError: null, leadError: null };
    const today = todayStr();
    if (draft.startDate && draft.startDate < today) {
        errors.dateError = 'That date has already passed — pick a day coming up.';
    } else if (draft.startDate && isChildcareServiceType(draft.serviceKind)) {
        // The settled planning horizon (Breada, 2026-11-27): care
        // can be planned at most 60 days out. The rule was decided
        // then but never enforced here — the rebook path (batch 2)
        // names it as a submit validation, so the one validator
        // both flows share now carries it. Childcare only: a birth
        // doula is booked against a due date that is routinely
        // further out than 60 days, and the concierge kinds are
        // matched by hand, so the horizon does not apply to them.
        const max = new Date();
        max.setDate(max.getDate() + 60);
        const maxStr = `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, '0')}-${String(max.getDate()).padStart(2, '0')}`;
        if (draft.startDate > maxStr) {
            errors.dateError = 'Care can be planned up to 60 days ahead — pick a date within the next two months.';
        }
    }
    if ((draft.mode === 'range' || (draft.mode === 'recurring' && draft.endMode === 'date'))
        && draft.endDate && draft.endDate < draft.startDate) {
        errors.endError = 'The end date is before the start date.';
    }
    // Batch 2: an empty time is INCOMPLETE, not invalid — the
    // rebook form leaves both times blank for the parent to pick,
    // and a duration complaint about a time nobody chose would be
    // noise. (The create form's submit gate requires both times;
    // no other flow can produce an empty one.)
    const timesPicked = !!draft.startTime && !!draft.endTime;
    const [sh, sm] = draft.startTime.split(':').map(Number);
    const [eh, em] = draft.endTime.split(':').map(Number);
    const startMins = sh * 60 + sm;
    const endMins = eh * 60 + em;
    // Concierge kinds legitimately run past midnight (an overnight
    // newborn shift is 10 PM → 6 AM): there, an end at or before
    // the start reads as the next morning, not a too-short span.
    const effEndMins = timesPicked && !isChildcareServiceType(draft.serviceKind) && endMins <= startMins
        ? endMins + 24 * 60
        : endMins;
    if (timesPicked && effEndMins - startMins < 60) {
        errors.durationError = `Care needs to run at least 1 hour — right now that's ${formatTime12(draft.startTime)} to ${formatTime12(draft.endTime)}.`;
    }
    // The 1-hour lead rule (round 2): a same-day need can't start
    // within the hour — a sitter needs time to get there. The hour
    // is zero-padded before parsing (build #49): the draft holds
    // 12-hour strings like '9:00', and 'T9:00:00' is an Invalid Date
    // in Chromium — the rule silently never fired on Android/Chrome
    // for hours 1–9, while Safari accepted it and showed the notice.
    if (!errors.dateError && timesPicked && draft.startDate === today && isChildcareServiceType(draft.serviceKind)) {
        const [hh, mm] = draft.startTime.split(':');
        const startAt = new Date(`${draft.startDate}T${hh.padStart(2, '0')}:${mm}:00`);
        if (startAt.getTime() - Date.now() < ONE_HOUR_MS) {
            errors.leadError = 'Care needs at least an hour\u2019s notice — pick a start time at least an hour from now.';
        }
    }
    return errors;
}

export function draftIsComplete(draft: CareNeedDraft): boolean {
    const e = validateDraft(draft);
    return !e.dateError && !e.endError && !e.durationError && !e.leadError;
}

const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: '#5b6f63',
    margin: '0 0 8px',
};

const inputStyle: React.CSSProperties = {
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    padding: '10px 12px',
    borderRadius: 12,
    border: '1px solid #8BD7C7',
    fontSize: 15,
    color: '#234434',
    background: '#fff',
};

const errorStyle: React.CSSProperties = {
    margin: '6px 0 0',
    fontSize: 13,
    lineHeight: 1.45,
    color: '#9C4A1F',
};

// Build #49: guidance that is not an error (the hour's-notice rule)
// gets a calm mint info box instead of the alarm tone — the founder
// read the rust text as "you did something wrong".
const infoStyle: React.CSSProperties = {
    margin: '6px 0 0',
    fontSize: 13,
    lineHeight: 1.5,
    color: '#17573F',
    background: '#E9F6F0',
    border: '1px solid #8BD7C7',
    borderRadius: 12,
    padding: '9px 12px',
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
};

// A small moon, drawn not typed — no emoji in Opeari copy, ever.
const MoonCue: React.FC<{ size?: number }> = ({ size = 15 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path
            d="M20.6 14.5A8.5 8.5 0 1 1 9.5 3.4a7 7 0 1 0 11.1 11.1Z"
            fill="currentColor"
        />
    </svg>
);

const ClockCue: React.FC = () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }}>
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
        <path d="M12 7v5l3.5 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
);

// The specialty section's fold cue (2026-12-06 collapse) — drawn,
// not typed, same rule as the moon and clock above.
const ChevronCue: React.FC<{ open: boolean }> = ({ open }) => (
    <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
    >
        <path d="M5 9l7 7 7-7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
);

function chipRow<T extends string>(
    options: { value: T; label: string }[],
    value: T,
    onPick: (v: T) => void,
): React.ReactNode {
    return (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {options.map((opt) => {
                const active = opt.value === value;
                return (
                    <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onPick(opt.value)}
                        style={{
                            padding: '8px 14px',
                            borderRadius: 999,
                            border: active ? '1.5px solid #1E6B4E' : '1px solid #8BD7C7',
                            background: active ? '#1E6B4E' : '#fff',
                            color: active ? '#FFFAF5' : '#5b6f63',
                            fontSize: 14,
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        {opt.label}
                    </button>
                );
            })}
        </div>
    );
}

interface CareNeedEditorProps {
    draft: CareNeedDraft;
    onChange: (draft: CareNeedDraft) => void;
    kids: EditorKid[];
    connections: EditorConnection[];
    /** The legacy date-range mode only appears when editing a row that
     *  already stores it — new needs are Once or Recurring. */
    allowRange?: boolean;
    idPrefix?: string;
    /** Build #29: the share belongs to the person who created the
     *  request — a co-parent editing the details (at 'edit'/'full')
     *  never sees the share controls, and the stored share is left
     *  exactly as the creator set it. */
    hideShare?: boolean;
    /** Build #49: when the create flow is sending to ONE specific
     *  sitter who has a profile rate, the rate is settled — her rate,
     *  shown as text, no editable field (the sitter sets her rate).
     *  The create flow passes this once a sitter is picked; the edit
     *  modal never does, so editing keeps the suggestion field.
     *  Build #3: her stated basis rides along and renders with the
     *  rate ("$30/hr · for 1 child"). */
    rateContext?: { sitterFirstName: string; sitterRate: number; sitterRateBasis?: number | null } | null;
    /** Build #3: a direct send to ONE specific sitter who has NOT
     *  set a rate. Same rule as rateContext — no rate UI on a direct
     *  send — but the honest version: the section says she has no
     *  rate yet and the request can still go out; no number is
     *  invented and no budget field appears. */
    directNoRate?: { sitterFirstName: string } | null;
}

const CareNeedEditor: React.FC<CareNeedEditorProps> = ({
    draft,
    onChange,
    kids,
    connections,
    allowRange = false,
    idPrefix = 'cne',
    hideShare = false,
    rateContext = null,
    directNoRate = null,
}) => {
    const set = (patch: Partial<CareNeedDraft>) => onChange({ ...draft, ...patch });
    const errors = useMemo(() => validateDraft(draft), [draft]);
    const lang = useLang();
    const NK = strings(lang).needKind;
    const RF = strings(lang).referral;
    // Caretaker-services (2026-12-05): the ONE kind picker's kinds,
    // in two sections (2026-12-06 dedupe). Labels reuse the referral
    // section's svc* strings, except overnight newborn care, which
    // stands on its own here. The everyday section is what a parent
    // arranging regular childcare scans every time; the specialty
    // section renders smaller below it — doula and overnight-newborn
    // care are once-in-a-season asks, and pet care rides along there.
    const everydayOptions: { value: ServiceKind; label: string; description: string }[] = [
        { value: 'babysitting', label: RF.svcBabysitting, description: NK.babysittingDesc },
        { value: 'nanny', label: RF.svcNanny, description: NK.nannyDesc },
        { value: 'live_in_nanny', label: RF.svcLiveInNanny, description: NK.liveInDesc },
    ];
    const specialtyOptions: { value: ServiceKind; label: string; description: string }[] = [
        { value: 'birth_doula', label: RF.svcBirthDoula, description: NK.birthDoulaDesc },
        { value: 'postpartum_doula', label: RF.svcDoula, description: NK.postpartumDoulaDesc },
        { value: 'night_nurse', label: NK.overnightNewbornCare, description: NK.overnightDesc },
        { value: 'pet_care', label: RF.svcPetCare, description: NK.petCareDesc },
    ];
    const isConcierge = !isChildcareServiceType(draft.serviceKind);
    // Specialty collapse (2026-12-06): the specialty section folds
    // shut behind its header so the everyday kinds — the ones a
    // repeat parent scans on every need — end the picker. Two
    // protections ride with the fold: the collapsed header still
    // NAMES all four specialty kinds in a summary line (visible
    // seeds, not a hidden expander — the waitlist rule), and the
    // section is FORCED open whenever a specialty kind is the
    // current selection, so editing an existing specialty need can
    // never hide its own answer and the toggle never fights a
    // selection. First-need expansion (open by default for a member
    // with no prior needs) is deliberately NOT wired: neither parent
    // passes that signal and the editor does not fetch it — a named
    // deviation in the build's evidence packet, not plumbing
    // invented here.
    const specialtySelected = specialtyOptions.some((opt) => opt.value === draft.serviceKind);
    const [specialtyOpen, setSpecialtyOpen] = useState(false);
    const specialtyExpanded = specialtyOpen || specialtySelected;
    // Build #49: the share picker's search box (everyone beyond the
    // household + shared-before shortlist lives behind it).
    const [shareQuery, setShareQuery] = useState('');

    // Build #49 share picker: the full connections list never renders.
    // Household members and people this parent has shared with before
    // form the one-tap shortlist; everyone else lives behind search.
    const pickShare = (c: EditorConnection | null) => {
        // Build #29 default: someone in your household starts at Full
        // access, anyone else at View only — changeable right below.
        set({
            shareWithId: c ? c.id : '',
            shareAccess: c ? (c.inHousehold ? 'full' : 'view') : draft.shareAccess,
        });
    };
    const shareShortlist = connections.filter((c) => c.inHousehold || c.sharedBefore);
    const shareRest = connections.filter((c) => !c.inHousehold && !c.sharedBefore);
    const shareQueryText = shareQuery.trim().toLowerCase();
    const shareSearchResults = shareQueryText
        ? shareRest.filter((c) => c.name.toLowerCase().includes(shareQueryText))
        : [];
    const selectedShare = connections.find((c) => c.id === draft.shareWithId) || null;
    const shareRow = (c: EditorConnection, note?: string) => {
        const active = draft.shareWithId === c.id;
        return (
            <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => pickShare(c)}
                style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 12,
                    border: active ? '1.5px solid #1E6B4E' : '1px solid #E8DDD3',
                    background: active ? '#E9F6F0' : '#fff',
                    cursor: 'pointer',
                    width: '100%',
                    boxSizing: 'border-box',
                }}
            >
                <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: '#234434' }}>{c.name}</span>
                {note && (
                    <span style={{ display: 'block', fontSize: 12.5, color: '#5b6f63', marginTop: 1 }}>{note}</span>
                )}
            </button>
        );
    };

    // The ONE pick drives the form: picking a kind at the opening
    // question also derives the childcare shape, so the two can never
    // disagree (the 2026-12-06 dedupe removed the second picker that
    // used to ask again). A nanny is longer-term care, so the form
    // becomes Recurring with an end date asked up front — no separate
    // frequency decision to make. A legacy mother's-helper shape (it
    // is a babysitting-family modifier) survives a babysitting pick;
    // a legacy au pair shape converts to babysitter on an explicit
    // babysitting pick, and is otherwise left exactly as stored.
    // Concierge kinds leave the childcare shape untouched in the
    // draft; the payload builder empties the childcare-only fields
    // for them.
    const pickServiceKind = (serviceKind: ServiceKind) => {
        // A live-in nanny rides the nanny shape (recurring, rate
        // framing intact): she is a household employee, not an
        // au pair — the legacy au_pair shape suppresses the hourly
        // rate for the stipend model and does not apply here.
        if (serviceKind === 'nanny' || serviceKind === 'live_in_nanny') set({ serviceKind, kind: 'nanny', mode: 'recurring', endMode: 'date' });
        else if (serviceKind === 'babysitting') {
            set({
                serviceKind,
                kind: draft.kind === 'nanny' || draft.kind === 'au_pair' ? 'babysitter' : draft.kind,
            });
        } else set({ serviceKind });
    };
    // isAuPair can now only be true for a legacy stored row mapped in
    // by needToDraft — its framing below (whole months, no hourly
    // rate) renders for those rows exactly as before.
    const isNanny = !isConcierge && draft.kind === 'nanny';
    const isAuPair = !isConcierge && draft.kind === 'au_pair';

    const toggleRecurDay = (code: string) => {
        const has = draft.recurDays.includes(code);
        set({ recurDays: has ? draft.recurDays.filter((d) => d !== code) : [...draft.recurDays, code] });
    };

    const toggleKid = (id: string) => {
        const has = draft.selectedKids.includes(id);
        set({ selectedKids: has ? draft.selectedKids.filter((k) => k !== id) : [...draft.selectedKids, id] });
    };

    // Play ideas (build #22): age-band suggestions for the SELECTED
    // children. The parent includes up to 3; they travel with the
    // request and land on the care page as "Today's play ideas". The
    // prep line tells the parent what to set out in advance.
    const selectedKidRows = kids.filter((k) => draft.selectedKids.includes(k.id));
    const ideaBands = useMemo(() => bandsForKids(selectedKidRows), [selectedKidRows]);
    const ideaSuggestions = useMemo(() => {
        const seen = new Set<string>();
        return ideaBands.flatMap((b) => b.activities).filter((a) => {
            if (seen.has(a.id)) return false;
            seen.add(a.id);
            return true;
        });
    }, [ideaBands]);
    const chosenIdeas = ideaSuggestions.filter((a) => draft.playIdeas.includes(a.id));
    const prepItems = chosenIdeas.map((a) => a.setOut).filter(Boolean) as string[];
    const toggleIdea = (id: string) => {
        const has = draft.playIdeas.includes(id);
        if (has) set({ playIdeas: draft.playIdeas.filter((i) => i !== id) });
        else if (draft.playIdeas.length < 3) set({ playIdeas: [...draft.playIdeas, id] });
    };

    // Chunk 2: the overnight fee is its OWN field, rendered inside
    // whichever rate branch is showing — the hourly rate (or the
    // sitter's own rate) stays primary and the fee rides on top.
    const overnightFeeField = (
        <div style={{ marginTop: 14 }}>
            <label htmlFor={`${idPrefix}-overnight-rate`} style={labelStyle}>Overnight fee</label>
            <div style={{ position: 'relative', width: '100%' }}>
                <span aria-hidden="true" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 15, color: '#5b6f63', fontWeight: 700, pointerEvents: 'none' }}>$</span>
                <input
                    id={`${idPrefix}-overnight-rate`}
                    type="number"
                    min={0}
                    step="5"
                    inputMode="decimal"
                    value={draft.overnightRate}
                    onChange={(e) => set({ overnightRate: e.target.value })}
                    placeholder="100"
                    style={{ ...inputStyle, width: '100%', paddingLeft: 30, paddingRight: 58, boxSizing: 'border-box' }}
                />
                <span aria-hidden="true" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 14, color: '#5b6f63', pointerEvents: 'none' }}>/night</span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                A flat fee for the overnight hours, on top of the hourly rate — $100 a night is typical, usually assuming your sitter can sleep for most of the night.
            </p>
        </div>
    );

    // One card renderer for the unified picker: the legacy
    // sub-picker's card shape and colored selected tones
    // (serviceKindChipStyle), at two sizes — full for the everyday
    // kinds, smaller for the specialty section.
    const kindCard = (opt: { value: ServiceKind; label: string; description: string }, small = false) => {
        const active = draft.serviceKind === opt.value;
        const tones = serviceKindChipStyle(opt.value);
        return (
            <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => pickServiceKind(opt.value)}
                style={{
                    textAlign: 'left',
                    padding: small ? '9px 11px' : '11px 13px',
                    borderRadius: 14,
                    border: active ? '1.5px solid #1E6B4E' : '1px solid #8BD7C7',
                    background: active ? tones.background : '#fff',
                    cursor: 'pointer',
                    width: '100%',
                    boxSizing: 'border-box',
                }}
            >
                <span style={{ display: 'block', fontSize: small ? 13.5 : 14.5, fontWeight: 700, color: active ? tones.color : '#234434' }}>
                    {opt.label}
                </span>
                <span style={{ display: 'block', fontSize: small ? 12.5 : 13, color: active ? tones.color : '#5b6f63', lineHeight: 1.45, marginTop: 2 }}>
                    {opt.description}
                </span>
            </button>
        );
    };

    return (
        <div style={{ display: 'grid', gap: 16 }}>
            {/* The opening question (caretaker-services, 2026-12-05):
                what KIND of care is this need for? One tap decides
                the whole shape of the form — the childcare family
                (babysitting, nannying, live-in nannying) flows
                exactly as before; the other kinds are concierge-only
                and matched by hand. Since the 2026-12-06 dedupe this
                is the ONLY kind picker on the form: the everyday
                kinds at full size, the specialty kinds smaller below
                their own header, which folds shut when no specialty
                kind is selected (2026-12-06 collapse — the collapsed
                header still names all four kinds). */}
            <div>
                <span style={labelStyle}>{NK.question}</span>
                <div role="radiogroup" aria-label={NK.question} style={{ display: 'grid', gap: 8 }}>
                    {everydayOptions.map((opt) => kindCard(opt))}
                    <button
                        type="button"
                        aria-expanded={specialtyExpanded}
                        aria-controls={`${idPrefix}-specialty-kinds`}
                        onClick={() => { if (!specialtySelected) setSpecialtyOpen((v) => !v); }}
                        style={{
                            ...labelStyle,
                            fontSize: 11,
                            margin: '6px 0 0',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            width: '100%',
                            boxSizing: 'border-box',
                            background: 'none',
                            border: 'none',
                            padding: '2px 0',
                            cursor: specialtySelected ? 'default' : 'pointer',
                            textAlign: 'left',
                        }}
                    >
                        <span>{NK.specialtyLabel}</span>
                        <ChevronCue open={specialtyExpanded} />
                    </button>
                    {!specialtyExpanded && (
                        <span style={{ fontSize: 12.5, color: '#5b6f63', lineHeight: 1.5, marginTop: -4 }}>
                            {specialtyOptions.map((opt) => opt.label).join(' · ')}
                        </span>
                    )}
                    {specialtyExpanded && (
                        <div id={`${idPrefix}-specialty-kinds`} style={{ display: 'grid', gap: 8 }}>
                            {specialtyOptions.map((opt) => kindCard(opt, true))}
                        </div>
                    )}
                </div>
                {isConcierge && (
                    <p style={infoStyle}>
                        <span>{NK.conciergeNote}</span>
                    </p>
                )}
            </div>

            <div>
                <label htmlFor={`${idPrefix}-title`} style={labelStyle}>Title (optional)</label>
                <input
                    id={`${idPrefix}-title`}
                    type="text"
                    value={draft.title}
                    onChange={(e) => set({ title: e.target.value })}
                    placeholder="Date night, Summer nanny…"
                    style={inputStyle}
                />
            </div>

            {isNanny ? (
                <div>
                    <span style={labelStyle}>How often?</span>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5 }}>
                        Nanny care is regular and longer-term — set the repeating schedule, then the start and end dates below.
                    </p>
                </div>
            ) : isAuPair ? (
                <div>
                    <span style={labelStyle}>How often?</span>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5 }}>
                        Au pair care is a longer stay, counted in whole months — set the start date and how many months below.
                    </p>
                </div>
            ) : (
                <div>
                    <span style={labelStyle}>How often?</span>
                    {chipRow(
                        [
                            { value: 'once' as EditorMode, label: 'Once' },
                            ...(allowRange ? [{ value: 'range' as EditorMode, label: 'Date range' }] : []),
                            { value: 'recurring' as EditorMode, label: 'Recurring' },
                        ],
                        draft.mode,
                        (mode) => set({ mode }),
                    )}
                </div>
            )}

            {draft.mode === 'recurring' && (
                <>
                    <div>
                        <span style={labelStyle}>Repeats</span>
                        {isAuPair ? (
                            <p style={{ margin: 0, fontSize: 13.5, color: '#5b6f63', lineHeight: 1.5 }}>
                                Monthly — au pair care runs in whole months. Set how many months below.
                            </p>
                        ) : chipRow(
                            [
                                { value: 'weekly' as EditorCadence, label: 'Weekly' },
                                { value: 'biweekly' as EditorCadence, label: 'Every 2 weeks' },
                                { value: 'monthly' as EditorCadence, label: 'Monthly' },
                                { value: 'custom' as EditorCadence, label: 'Custom days' },
                            ],
                            draft.cadence,
                            (cadence) => set({ cadence }),
                        )}
                        {draft.cadence === 'weekly' && (
                            <p style={{ margin: '8px 0 0', fontSize: 13, color: '#5b6f63' }}>
                                Every week on {DAY_FULL[DAY_CODES[(new Date(`${draft.startDate}T12:00:00`).getDay() + 6) % 7]]}.
                            </p>
                        )}
                        {draft.cadence === 'custom' && (
                            <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                                {DAY_CODES.map((code) => {
                                    const active = draft.recurDays.includes(code);
                                    return (
                                        <button
                                            key={code}
                                            type="button"
                                            aria-pressed={active}
                                            aria-label={DAY_FULL[code]}
                                            onClick={() => toggleRecurDay(code)}
                                            style={{
                                                // 44px minimum tap target (the
                                                // bubbles were 36px with 6px gaps
                                                // and adjacent days were easy to
                                                // hit by mistake).
                                                width: 44,
                                                height: 44,
                                                minWidth: 44,
                                                borderRadius: '50%',
                                                border: active ? '2px solid #1E6B4E' : '1px solid #8BD7C7',
                                                background: active ? '#1E6B4E' : '#fff',
                                                color: active ? '#FFFAF5' : '#5b6f63',
                                                fontSize: 13,
                                                fontWeight: 700,
                                                cursor: 'pointer',
                                                boxShadow: active ? '0 0 0 2px #FFFAF5, 0 0 0 4px #1E6B4E' : 'none',
                                            }}
                                        >
                                            {DAY_LABELS[code]}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                    {!isNanny && (
                    <div>
                        <span style={labelStyle}>Ends</span>
                        {chipRow(
                            [
                                { value: 'date' as const, label: 'On a date' },
                                { value: 'count' as const, label: 'After a number of times' },
                            ],
                            draft.endMode,
                            (endMode) => set({ endMode }),
                        )}
                        {draft.endMode === 'count' && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                                <input
                                    type="number"
                                    min={1}
                                    max={52}
                                    value={draft.recurCount}
                                    onChange={(e) => set({ recurCount: parseInt(e.target.value || '1', 10) || 1 })}
                                    aria-label="Number of times"
                                    style={{ ...inputStyle, width: 90 }}
                                />
                                <span style={{ fontSize: 14, color: '#5b6f63' }}>{isAuPair ? 'months' : 'times'}</span>
                            </div>
                        )}
                    </div>
                    )}
                </>
            )}

            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
                    gap: 12,
                }}
            >
                <div style={{ minWidth: 0 }}>
                    <label htmlFor={`${idPrefix}-start`} style={labelStyle}>
                        {draft.mode === 'once' ? 'Date' : 'Start date'}
                    </label>
                    <input
                        id={`${idPrefix}-start`}
                        type="date"
                        value={draft.startDate}
                        onChange={(e) => set({ startDate: e.target.value })}
                        style={inputStyle}
                    />
                </div>
                {(draft.mode === 'range' || (draft.mode === 'recurring' && draft.endMode === 'date')) && (
                    <div style={{ minWidth: 0 }}>
                        <label htmlFor={`${idPrefix}-end`} style={labelStyle}>End date</label>
                        <input
                            id={`${idPrefix}-end`}
                            type="date"
                            value={draft.endDate}
                            onChange={(e) => set({ endDate: e.target.value })}
                            style={inputStyle}
                        />
                    </div>
                )}
            </div>
            {errors.dateError && <p role="alert" style={{ ...errorStyle, marginTop: -8 }}>{errors.dateError}</p>}
            {errors.endError && <p role="alert" style={{ ...errorStyle, marginTop: -8 }}>{errors.endError}</p>}

            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                <div>
                    <label htmlFor={`${idPrefix}-from`} style={labelStyle}>From</label>
                    <TimePicker id={`${idPrefix}-from`} value={draft.startTime} onChange={(v) => set({ startTime: v })} />
                </div>
                <div>
                    <label htmlFor={`${idPrefix}-to`} style={labelStyle}>To</label>
                    <TimePicker id={`${idPrefix}-to`} value={draft.endTime} onChange={(v) => set({ endTime: v })} />
                </div>
            </div>
            {errors.durationError && <p role="alert" style={{ ...errorStyle, marginTop: -8 }}>{errors.durationError}</p>}
            {errors.leadError && (
                <p style={{ ...infoStyle, marginTop: -8 }}>
                    <ClockCue />
                    <span>{errors.leadError}</span>
                </p>
            )}

            {/* Overnight stay (build #49): a modifier on the care, not
                a kind of its own. Chunk 2: on, it adds a separate
                per-night fee field to the rate section below — the
                hourly rate stays primary. Childcare only: an
                overnight NEWBORN need is its own kind above, not
                this modifier. */}
            {!isConcierge && (
            <div>
                <span style={labelStyle}>Overnight stay</span>
                <button
                    type="button"
                    role="switch"
                    aria-checked={draft.overnight}
                    onClick={() => set({ overnight: !draft.overnight })}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        width: '100%',
                        boxSizing: 'border-box',
                        textAlign: 'left',
                        padding: '11px 13px',
                        borderRadius: 14,
                        border: draft.overnight ? '1.5px solid #1E6B4E' : '1px solid #E8DDD3',
                        background: draft.overnight ? '#1E6B4E' : '#fff',
                        color: draft.overnight ? '#FFFAF5' : '#234434',
                        cursor: 'pointer',
                    }}
                >
                    <MoonCue />
                    <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 14.5, fontWeight: 700 }}>
                            {draft.overnight ? 'Overnight stay included' : 'Add an overnight stay'}
                        </span>
                        <span style={{ display: 'block', fontSize: 13, lineHeight: 1.45, marginTop: 2, color: draft.overnight ? '#d8f5e5' : '#5b6f63' }}>
                            Care runs through the night — your hourly rate still applies, plus a flat overnight fee you set below.
                        </span>                    </span>
                    <span
                        aria-hidden="true"
                        style={{
                            width: 40, height: 22, borderRadius: 999, flexShrink: 0,
                            background: draft.overnight ? '#8BD7C7' : '#E8DDD3',
                            position: 'relative',
                        }}
                    >
                        <span
                            aria-hidden="true"
                            style={{
                                position: 'absolute', top: 3, left: draft.overnight ? 21 : 3,
                                width: 16, height: 16, borderRadius: '50%',
                                background: draft.overnight ? '#1E6B4E' : '#fff',
                            }}
                        />
                    </span>
                </button>
            </div>
            )}

            {kids.length > 0 && !isConcierge && (
                <div>
                    <span style={labelStyle}>Which children?</span>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {kids.map((kid) => {
                            const active = draft.selectedKids.includes(kid.id);
                            return (
                                <button
                                    key={kid.id}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => toggleKid(kid.id)}
                                    style={{
                                        padding: '8px 14px',
                                        borderRadius: 999,
                                        border: active ? '1.5px solid #1E6B4E' : '1px solid #8BD7C7',
                                        background: active ? '#E9F6F0' : '#fff',
                                        color: '#234434',
                                        fontSize: 14,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {kid.name}
                                </button>
                            );
                        })}
                    </div>
                    {draft.selectedKids.length === 0 && (
                        <p role="alert" style={{ ...errorStyle }}>
                            Pick at least one child — your sitter needs to know who the care is for.
                        </p>
                    )}
                </div>
            )}

            {ideaSuggestions.length > 0 && !isConcierge && (
                <div>
                    <span style={labelStyle}>
                        Play ideas{ideaBands.length === 1 ? ` for ${ideaBands[0].label}` : ''} (optional)
                    </span>
                    <p style={{ margin: '0 0 8px', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                        Pick up to 3 — they go on the care page for your sitter, matched to your child's age.
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {ideaSuggestions.map((idea) => {
                            const active = draft.playIdeas.includes(idea.id);
                            return (
                                <button
                                    key={idea.id}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => toggleIdea(idea.id)}
                                    style={{
                                        padding: '8px 14px',
                                        borderRadius: 999,
                                        border: active ? '1.5px solid #1E6B4E' : '1px solid #8BD7C7',
                                        background: active ? '#F8C3B3' : '#fff',
                                        color: '#234434',
                                        fontSize: 13.5,
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {idea.name}
                                </button>
                            );
                        })}
                    </div>
                    {prepItems.length > 0 && (
                        <p style={{ margin: '8px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                            You might set out: {prepItems.join('; ')}.
                        </p>
                    )}
                </div>
            )}

            {!isConcierge && (isAuPair ? (
                <div>
                    <span style={labelStyle}>Rate</span>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#5b6f63', lineHeight: 1.55 }}>
                        Au pair arrangements are worked out together — there is no hourly rate to set here.
                    </p>
                </div>
            ) : rateContext ? (
                <div>
                    <span style={labelStyle}>Rate</span>
                    <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#234434' }}>
                        {rateContext.sitterFirstName}&rsquo;s rate: {rateWithBasisText(rateContext.sitterRate, rateContext.sitterRateBasis)}
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                        Set by {rateContext.sitterFirstName} on their profile — nothing to fill in here.
                    </p>
                    {draft.overnight && overnightFeeField}
                </div>
            ) : directNoRate ? (
                <div>
                    <span style={labelStyle}>Rate</span>
                    <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#234434' }}>
                        {directNoRate.sitterFirstName} hasn&rsquo;t set a rate yet
                    </p>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                        You can still send the request — the two of you agree the rate together. Nothing is charged or booked at a rate you haven&rsquo;t confirmed.
                    </p>
                    {draft.overnight && overnightFeeField}
                </div>
            ) : (
                <div>
                    <span style={labelStyle}>Rate for this job</span>
                    {/* Build #3 (rates simplified, replacing chunk 2's
                        mode chips): ONE optional budget — the family's
                        suggestion, never a term — plus the propose
                        checkbox. With proposals on, a caregiver may
                        answer the budget (or the empty field) with her
                        own rate; the family confirms it before
                        anything is booked. No free-form negotiation
                        either way. */}
                    <div>
                        {isNanny && (
                            <div style={{ marginBottom: 10 }}>
                                {chipRow(
                                    [
                                        { value: 'hourly' as const, label: 'Per hour' },
                                        { value: 'monthly' as const, label: 'Per month' },
                                    ],
                                    draft.rateBasis,
                                    (rateBasis) => set({ rateBasis }),
                                )}
                            </div>
                        )}
                        <div style={{ position: 'relative', width: '100%' }}>
                            <span aria-hidden="true" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 15, color: '#5b6f63', fontWeight: 700, pointerEvents: 'none' }}>$</span>
                            <input
                                id={`${idPrefix}-rate`}
                                type="number"
                                min={0}
                                step="0.50"
                                inputMode="decimal"
                                value={draft.rate}
                                onChange={(e) => set({ rate: e.target.value })}
                                placeholder="25"
                                aria-label="Your budget for this job (optional)"
                                style={{ ...inputStyle, width: '100%', paddingLeft: 30, paddingRight: 44, boxSizing: 'border-box' }}
                            />
                            <span aria-hidden="true" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 14, color: '#5b6f63', pointerEvents: 'none' }}>
                                {isNanny && draft.rateBasis === 'monthly' ? '/mo' : '/hr'}
                            </span>
                        </div>
                        <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                            {draft.kind === 'mothers_helper'
                                ? "Your budget (optional) — a starting point your helper sees before they accept. Most mother's helpers charge $10–20/hr, depending on your children's ages and their experience."
                                : 'Your budget (optional) — a starting point your sitter sees before they accept.'}
                        </p>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', marginTop: 14 }}>
                        <input
                            type="checkbox"
                            checked={draft.allowProposals}
                            onChange={(e) => set({ allowProposals: e.target.checked })}
                            style={{ width: 18, height: 18, marginTop: 2, accentColor: '#1E6B4E' }}
                        />
                        <span>
                            <span style={{ display: 'block', fontWeight: 700, color: '#234434', fontSize: 14.5 }}>
                                Caregivers may propose their rate
                            </span>
                            <span style={{ display: 'block', fontSize: 13, color: '#5b6f63', lineHeight: 1.5, marginTop: 2 }}>
                                A caregiver can propose a different rate — you confirm it before anything is booked.
                            </span>
                        </span>
                    </label>
                    {draft.overnight && overnightFeeField}
                </div>
            ))}

            {connections.length > 0 && !hideShare && (
                <div>
                    <span style={labelStyle}>Also share with (optional)</span>
                    <div role="radiogroup" aria-label="Also share with" style={{ display: 'grid', gap: 8 }}>
                        <button
                            type="button"
                            role="radio"
                            aria-checked={!draft.shareWithId}
                            onClick={() => pickShare(null)}
                            style={{
                                textAlign: 'left',
                                padding: '10px 12px',
                                borderRadius: 12,
                                border: !draft.shareWithId ? '1.5px solid #1E6B4E' : '1px solid #E8DDD3',
                                background: !draft.shareWithId ? '#E9F6F0' : '#fff',
                                cursor: 'pointer',
                                width: '100%',
                                boxSizing: 'border-box',
                            }}
                        >
                            <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: '#234434' }}>Just me</span>
                        </button>
                        {shareShortlist.map((c) => shareRow(c, c.inHousehold ? 'In your household' : 'Shared with before'))}
                        {selectedShare && !shareShortlist.some((c) => c.id === selectedShare.id)
                            && shareRow(selectedShare)}
                    </div>
                    {shareRest.length > 0 && (
                        <input
                            type="search"
                            value={shareQuery}
                            onChange={(e) => setShareQuery(e.target.value)}
                            placeholder="Find someone else…"
                            aria-label="Search your other connections to share with"
                            style={{ ...inputStyle, marginTop: 8 }}
                        />
                    )}
                    {shareQueryText && (
                        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                            {shareSearchResults.length === 0 ? (
                                <p style={{ margin: 0, fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                                    No one in your connections matches that name.
                                </p>
                            ) : (
                                shareSearchResults.map((c) => shareRow(c))
                            )}
                        </div>
                    )}
                    {!draft.shareWithId ? (
                        <p style={{ margin: '6px 0 0', fontSize: 13, color: '#5b6f63', lineHeight: 1.45 }}>
                            They see everything for this booking — the details, the updates, the summary.
                        </p>
                    ) : (
                        <div style={{ marginTop: 10 }}>
                            <span style={labelStyle}>What can they do?</span>
                            <div role="radiogroup" aria-label="Access level for the person you share with" style={{ display: 'grid', gap: 8 }}>
                                {CO_PARENT_ACCESS_LEVELS.map((level) => {
                                    const active = draft.shareAccess === level;
                                    return (
                                        <button
                                            key={level}
                                            type="button"
                                            role="radio"
                                            aria-checked={active}
                                            onClick={() => set({ shareAccess: level })}
                                            style={{
                                                textAlign: 'left',
                                                padding: '10px 12px',
                                                borderRadius: 12,
                                                border: active ? '1.5px solid #1E6B4E' : '1px solid #8BD7C7',
                                                background: active ? '#E9F6F0' : '#fff',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: '#234434' }}>
                                                {accessLevelLabel(level)}
                                            </span>
                                            <span style={{ display: 'block', fontSize: 13, color: '#5b6f63', lineHeight: 1.45, marginTop: 2 }}>
                                                {accessLevelDetail(level)}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}

            <div>
                <label htmlFor={`${idPrefix}-notes`} style={labelStyle}>{isConcierge ? NK.notesLabel : 'Anything your sitter should know? (optional)'}</label>
                <textarea
                    id={`${idPrefix}-notes`}
                    value={draft.notes}
                    onChange={(e) => set({ notes: e.target.value })}
                    rows={3}
                    placeholder={isConcierge ? NK.notesPlaceholder : 'Allergies, routines, house quirks — the full details unlock once they accept.'}
                    style={{ ...inputStyle, resize: 'vertical' }}
                />
            </div>
        </div>
    );
};

export default CareNeedEditor;
