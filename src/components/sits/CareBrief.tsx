// ── Care brief components (care-page pilot, ported to production) ─────
// Built as a pilot on the preview branch; ported onto main in the
// 2026-11-30 facelift ship. The care page used to render every child's
// notes as one long prose
// block, with play ideas buried at the bottom of Care details. These
// components restructure that presentation without changing any data:
//   • SafetyStrip — every child's allergies up top, impossible to miss
//   • KidCareCard — one collapsible card per child, glance info outside
//   • PlayIdeasCard — the day's play ideas as a light card near the top
// Shared house info (address, WiFi, emergency contacts) stays OUTSIDE
// these components and renders once, in Care details, as before.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { CSSProperties, ReactNode } from 'react';
import { ageLabelFromKid, leavingHouseLabel, napLabel, weightLabel } from '../../lib/sitHelpers';
import type { Lang } from '../../lib/sitHelpers';
import { strings } from '../../lib/i18n';
import { ALLERGY_UNANSWERED, allergyState } from '../../lib/onboardingModel';
import { onboardingLang } from '../../lib/onboardingEsGate';
import type { AgeBand, PlayActivity } from '../../lib/playIdeas';

/** One structured allergy entry (kids.allergy_details, migration
 *  20261201001400). `allergen` matches the family's entry in
 *  allergies[] — a canonical list pick or their own words. The
 *  safe/avoid forms are the family's free text: rendered verbatim,
 *  never translated. severity 'severe' is the anaphylaxis flag. */
export interface AllergyDetail {
    allergen: string;
    severity?: 'mild' | 'moderate' | 'severe' | null;
    safe_forms?: string | null;
    avoid_forms?: string | null;
    // Item 12 (fix pass): the family's own emergency plan, in their
    // words. Opeari prompts for it and shows it verbatim — it never
    // authors medical steps of its own.
    watch_for?: string | null;
    action_steps?: string | null;
}

/** The subset of a kids row the care page reads. */
export interface CareKid {
    id?: string | null;
    first_name?: string | null;
    name?: string | null;
    birthday?: string | null;
    allergies?: string[] | null;
    allergy_notes?: string | null;
    allergies_answered_at?: string | null;
    allergy_details?: AllergyDetail[] | string | null;
    pediatrician_name?: string | null;
    pediatrician_phone?: string | null;
    medication_notes?: string | null;
    medication_location?: string | null;
    feeding_type?: string | null;
    feeding_notes?: string | null;
    special_needs?: string | null;
    favorite_foods?: string | null;
    nap_schedule?: string | null;
    bedtime?: string | null;
    daily_routines?: string | null;
    personality_notes?: string | null;
    weight_range?: string | null;
    leaving_house?: string | null;
}

export function kidName(kid: CareKid, lang: Lang = 'en'): string {
    return (kid.first_name || kid.name || '').trim() || strings(lang).careBrief.childFallback;
}

export function kidAllergies(kid: CareKid): string[] {
    return (kid.allergies || []).filter(Boolean);
}

/** The structured entries for one child. Tolerates the jsonb
 *  arriving as a parsed array or (from some drivers) a string;
 *  anything unparseable reads as "no structure" — the free-text
 *  surfaces carry the day exactly as before. */
export function kidAllergyDetails(kid: CareKid): AllergyDetail[] {
    let raw: unknown = kid.allergy_details;
    if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(raw)) return [];
    return raw.filter(
        (d): d is AllergyDetail =>
            !!d && typeof d === 'object' && typeof (d as AllergyDetail).allergen === 'string' && !!(d as AllergyDetail).allergen.trim(),
    );
}

/** The structured entry for one of the child's allergens, if the
 *  family has filled one in. */
export function allergyDetailFor(kid: CareKid, allergen: string): AllergyDetail | null {
    const want = allergen.trim().toLowerCase();
    return kidAllergyDetails(kid).find(d => d.allergen.trim().toLowerCase() === want) || null;
}

/** A canonical list pick renders its dictionary translation in
 *  Spanish; a family's own free-text allergen renders verbatim —
 *  their word for it is never silently rewritten (Build #9 rule). */
export function allergenLabel(allergen: string, lang: Lang = 'en'): string {
    if (lang === 'en') return allergen;
    return strings(lang).allergens[allergen] || allergen;
}

export function severityLabel(severity: AllergyDetail['severity'], lang: Lang = 'en'): string | null {
    const S = strings(lang).careBrief;
    if (severity === 'mild') return S.severityMild;
    if (severity === 'moderate') return S.severityModerate;
    if (severity === 'severe') return S.severitySevere;
    return null;
}

/** The anaphylaxis flag: any structured entry at 'severe'. This is
 *  the one condition that raises the FARE panel — a mild allergy
 *  never does (no alarm furniture). */
export function kidHasSevereAllergy(kid: CareKid): boolean {
    return kidAllergyDetails(kid).some(d => d.severity === 'severe');
}

/** The under-2 feeding line: the type renders as a dictionary
 *  label; the family's notes (brand, amounts) stay verbatim. */
export function kidFeedingLine(kid: CareKid, lang: Lang = 'en'): string | null {
    const S = strings(lang).careBrief;
    const typeLabel =
        kid.feeding_type === 'breast_milk' ? S.feedingBreastMilk
        : kid.feeding_type === 'formula' ? S.feedingFormula
        : kid.feeding_type === 'whole_milk' ? S.feedingWholeMilk
        : kid.feeding_type === 'other' ? S.feedingOther
        : null;
    const parts = [typeLabel, (kid.feeding_notes || '').trim() || null].filter(Boolean);
    return parts.length > 0 ? parts.join(' — ') : null;
}

/** Nap at a glance: a stored window ("12:30–2:00 PM") wins over the code label. */
export function kidNapGlance(kid: CareKid, lang: Lang = 'en'): string | null {
    const raw = (kid.nap_schedule || '').trim();
    if (!raw) return null;
    if (raw.includes(':')) return raw;
    return napLabel(raw, lang) || raw;
}

/** The full label/value rows for one child — the same facts the care
 *  page has always shown, unchanged, just filed inside the card.
 *  Build #9: the LABELS render in the viewer's language; every VALUE
 *  is the family's own words and is never translated. */
export function kidDetailRows(kid: CareKid, lang: Lang = 'en'): { label: string; value: string }[] {
    const S = strings(lang).careBrief;
    const allergies = kidAllergies(kid);
    const rows: { label: string; value: string }[] = [];
    if (allergies.length > 0 || kid.allergy_notes) {
        rows.push({ label: S.allergies, value: [allergies.map(a => allergenLabel(a, lang)).join(', '), kid.allergy_notes].filter(Boolean).join(' — ') });
    } else {
        rows.push({ label: S.allergies, value: allergyState(kid) === 'none_known' ? S.noKnownAllergies : ALLERGY_UNANSWERED[onboardingLang(lang)] });
    }
    // Structured lines ride directly under the allergy row: the
    // label and severity translate; the safe/avoid words are the
    // family's own and stay verbatim.
    for (const a of allergies) {
        const d = allergyDetailFor(kid, a);
        if (!d) continue;
        const sev = severityLabel(d.severity, lang);
        const forms = [
            (d.avoid_forms || '').trim() ? `${S.avoidLabel}: ${(d.avoid_forms as string).trim()}` : null,
            (d.safe_forms || '').trim() ? `${S.safeLabel}: ${(d.safe_forms as string).trim()}` : null,
        ].filter(Boolean);
        if (!sev && forms.length === 0) continue;
        rows.push({
            label: allergenLabel(a, lang),
            value: [sev, ...forms].filter(Boolean).join(' · '),
        });
    }
    const feeding = kidFeedingLine(kid, lang);
    if (feeding) rows.push({ label: S.feeding, value: feeding });
    if ((kid.pediatrician_name || '').trim()) {
        rows.push({
            label: S.pediatrician,
            value: [(kid.pediatrician_name as string).trim(), (kid.pediatrician_phone || '').trim()].filter(Boolean).join(' · '),
        });
    }
    if ((kid.medication_notes || '').trim() || (kid.medication_location || '').trim()) {
        rows.push({
            label: S.medication,
            value: [(kid.medication_notes || '').trim(), (kid.medication_location || '').trim()].filter(Boolean).join(' — '),
        });
    }
    if (kid.nap_schedule) rows.push({ label: S.nap, value: kidNapGlance(kid, lang) || kid.nap_schedule });
    if (kid.leaving_house) rows.push({ label: S.leavingHouse, value: leavingHouseLabel(kid.leaving_house) });
    if (kid.favorite_foods) rows.push({ label: S.favoriteFoods, value: kid.favorite_foods });
    if (kid.daily_routines) rows.push({ label: S.routines, value: kid.daily_routines });
    if (kid.bedtime) rows.push({ label: S.bedtime, value: kid.bedtime });
    if (kid.weight_range) rows.push({ label: S.weight, value: weightLabel(kid.weight_range) });
    if (kid.special_needs) rows.push({ label: S.goodToKnow, value: kid.special_needs });
    if (kid.personality_notes) rows.push({ label: S.about, value: kid.personality_notes });
    return rows;
}

const AVATAR_WASHES = ['#E9F6F0', '#FDEFE3', '#FFF3E4', '#EAF3EC'];

function KidAvatar({ name, index, size = 40 }: { name: string; index: number; size?: number }) {
    return (
        <span
            aria-hidden="true"
            style={{
                flexShrink: 0, width: size, height: size, borderRadius: '50%',
                background: AVATAR_WASHES[index % AVATAR_WASHES.length],
                border: '1.5px solid #8BD7C7', color: '#1E6B4E',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: size * 0.42,
            }}
        >
            {name.charAt(0).toUpperCase()}
        </span>
    );
}

// ── Safety strip ────────────────────────────────────────────────────────
// The allergy lines inside the care page's safety card (the card
// chrome — background, border, the emergency action row — lives in
// SitPage). Two lines per child: line 1 is the name and the allergy
// chips in warm coral; line 2 is the family's allergy note as a plain
// sentence of its own — no leading dash, no repeated allergen name —
// so the chips carry the "what" and the note reads as one clear
// instruction instead of fragments. A child with no allergies still
// gets a line — "none known" ONLY when a parent explicitly
// answered so (2026-12-10); unanswered says so, in amber.

export function SafetyStrip({ kids, lang = 'en' }: { kids: CareKid[]; lang?: Lang }) {
    const S = strings(lang).careBrief;
    if (kids.length === 0) return null;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {kids.map(kid => {
                const name = kidName(kid, lang);
                const allergies = kidAllergies(kid);
                return (
                    <div key={kid.id || name} style={{ fontFamily: 'Inter, sans-serif' }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: 13.5, fontWeight: 700, color: '#2F3E34' }}>{name}</span>
                            {allergies.length > 0 ? allergies.map(a => (
                                <span
                                    key={a}
                                    style={{
                                        background: '#F8C3B3', color: '#7A3B24', fontSize: 11.5, fontWeight: 700,
                                        padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {lang === 'es' ? `${S.allergySuffix} ${allergenLabel(a, lang)}` : `${a} ${S.allergySuffix}`}
                                </span>
                            )) : (
                                <span
                                    style={{
                                        background: allergyState(kid) === 'none_known' ? '#E9F6F0' : '#FFF3E4', color: allergyState(kid) === 'none_known' ? '#1E6B4E' : '#8A5A1D', fontSize: 11.5, fontWeight: 700,
                                        padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {allergyState(kid) === 'none_known' ? S.noKnownAllergies : ALLERGY_UNANSWERED[onboardingLang(lang)]}
                                </span>
                            )}
                        </div>
                        {/* Structured lines (additive): severity +
                            the family's safe/avoid words, one line
                            per structured allergen. A child with no
                            structured entries renders exactly as
                            before — chips, then the note verbatim. */}
                        {allergies.map(a => {
                            const d = allergyDetailFor(kid, a);
                            if (!d) return null;
                            const sev = severityLabel(d.severity, lang);
                            const forms = [
                                (d.avoid_forms || '').trim() ? `${S.avoidLabel}: ${(d.avoid_forms as string).trim()}` : null,
                                (d.safe_forms || '').trim() ? `${S.safeLabel}: ${(d.safe_forms as string).trim()}` : null,
                            ].filter(Boolean);
                            if (!sev && forms.length === 0) return null;
                            return (
                                <p key={`detail-${a}`} style={{ fontSize: 12.5, color: '#7A3B24', lineHeight: 1.45, margin: '3px 0 0' }}>
                                    <strong>{allergenLabel(a, lang)}</strong>
                                    {[sev, ...forms].filter(Boolean).map((part, i) => (
                                        <span key={i}> · {part}</span>
                                    ))}
                                </p>
                            );
                        })}
                        {kid.allergy_notes && (
                            <p style={{ fontSize: 12.5, color: '#7A3B24', lineHeight: 1.45, margin: '3px 0 0' }}>
                                {kid.allergy_notes}
                            </p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

// ── The family's allergy plan (item 12, fix pass) ──────────────────────
// Breada's call (Dec 1): the emergency plan for a child is written by
// the PARENTS, not by Opeari. This panel shows the family's own
// watch-for / do-this words, attributed to them, plus the medication
// location and ONE generic platform line — "In an emergency, call
// 911." Opeari's earlier authored symptom list and epinephrine steps
// are GONE: a family's pediatrician writes their FARE plan; Opeari
// carries it. The panel renders for a child with a severe allergy,
// or with any allergy the family has written a plan for. A severe
// allergy with NO plan yet gets an honest state instead: the family
// seat is prompted (skippable, G-E pattern — booking never blocks),
// the sitter seat is told to ask the family.

export function FarePanel({ kids, lang = 'en', viewerSeat = 'caregiver' }: { kids: CareKid[]; lang?: Lang; viewerSeat?: 'family' | 'caregiver' }) {
    const F = strings(lang).fare;
    const planKids = kids
        .map(kid => ({
            kid,
            entries: kidAllergyDetails(kid).filter(d =>
                d.severity === 'severe' || (d.watch_for || '').trim() || (d.action_steps || '').trim()),
        }))
        .filter(x => x.entries.length > 0);
    if (planKids.length === 0) return null;
    // Round 6 (fix 5): the ONE scoped red exception. A severe
    // allergy is the one standing fact on this page that can kill
    // a child, and it used to render identical to a moderate one —
    // so when any child in the panel carries a severe entry, the
    // panel's border goes deep red and each severe entry wears a
    // "Severe" flag. Border and flag only: no red wash over text,
    // and a moderate-only panel renders exactly as before.
    const anySevere = planKids.some(x => x.entries.some(d => d.severity === 'severe'));
    const labelStyle: CSSProperties = { fontSize: 12, fontWeight: 700, color: '#546E5C', margin: '8px 0 2px', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.3 };
    const bodyStyle: CSSProperties = { fontSize: 13.5, color: '#2F3E34', lineHeight: 1.55, margin: 0, whiteSpace: 'pre-wrap' };
    return (
        <section
            aria-label={`${F.titlePrefix}`}
            style={{
                background: '#FFFAF5', border: anySevere ? '2px solid #B3261E' : '2px solid #F8C3B3', borderRadius: 16,
                padding: '14px 16px', boxShadow: '0 2px 10px rgba(30, 107, 78, 0.05)',
                fontFamily: 'Inter, sans-serif',
            }}
        >
            {planKids.map(({ kid, entries }, ki) => {
                const name = kidName(kid, lang);
                const medName = (kid.medication_notes || '').trim();
                const medLoc = (kid.medication_location || '').trim();
                const hasPlan = entries.some(d => (d.watch_for || '').trim() || (d.action_steps || '').trim());
                const hasSevere = entries.some(d => d.severity === 'severe');
                return (
                    <div key={kid.id || name} style={{ marginTop: ki > 0 ? 14 : 0, borderTop: ki > 0 ? '1px solid #FDECEA' : 'none', paddingTop: ki > 0 ? 12 : 0 }}>
                        <h2 style={{ fontWeight: 700, fontSize: 15.5, color: '#7A3B24', margin: '0 0 6px', fontFamily: 'Comfortaa, sans-serif' }}>
                            {F.titlePrefix} {name}{F.titleSuffix}
                        </h2>
                        {entries.map((d, ei) => (
                            <div key={ei} style={{ marginBottom: 6 }}>
                                <p style={{ fontSize: 13.5, fontWeight: 700, color: '#2F3E34', margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                    {allergenLabel(d.allergen, lang)}
                                    {d.severity === 'severe' && (
                                        <span style={{
                                            background: '#B3261E', color: '#fff', fontSize: 11, fontWeight: 700,
                                            padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                            letterSpacing: 0.4, textTransform: 'uppercase',
                                        }}>
                                            {severityLabel('severe', lang)}
                                        </span>
                                    )}
                                </p>
                                {(d.watch_for || '').trim() && (
                                    <>
                                        <p style={labelStyle}>{F.watchFor}</p>
                                        <p style={bodyStyle}>{d.watch_for}</p>
                                    </>
                                )}
                                {(d.action_steps || '').trim() && (
                                    <>
                                        <p style={labelStyle}>{F.doThis}</p>
                                        <p style={bodyStyle}>{d.action_steps}</p>
                                    </>
                                )}
                            </div>
                        ))}
                        {(medName || medLoc) && (
                            <p style={{ fontSize: 13, fontWeight: 700, color: '#7A3B24', lineHeight: 1.55, margin: '6px 0 0' }}>
                                {medName.toLowerCase().includes('epipen') || medName.toLowerCase().includes('epinephrine')
                                    ? `${F.epipenLabel}: ${[medName, medLoc].filter(Boolean).join(' — ')}`
                                    : `${F.medicationLabel}: ${[medName, medLoc].filter(Boolean).join(' — ')}`}
                            </p>
                        )}
                        {!hasPlan && hasSevere && (
                            viewerSeat === 'family' ? (
                                <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: '8px 0 0' }}>
                                    {F.noPlanFamily}{' '}
                                    <Link to="/settings" style={{ color: '#1E6B4E', fontWeight: 700 }}>{F.addPlan}</Link>
                                </p>
                            ) : (
                                <p style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.55, margin: '8px 0 0' }}>
                                    {F.noPlanSitter}
                                </p>
                            )
                        )}
                    </div>
                );
            })}
            <p style={{ fontSize: 13, fontWeight: 700, color: '#7A3B24', lineHeight: 1.5, margin: '12px 0 0', borderTop: '1px solid #FDECEA', paddingTop: 10 }}>
                {F.emergencyLine}
            </p>
        </section>
    );
}

// ── One collapsible card per child ──────────────────────────────────────
// Glance row: avatar, name, age, allergy flag, nap window. Everything
// else lives one tap inside, so three children read as three tidy
// cards instead of a wall of text.

export function KidCareCard({ kid, index = 0, defaultOpen = false, lang = 'en' }: { kid: CareKid; index?: number; defaultOpen?: boolean; lang?: Lang }) {
    const S = strings(lang).careBrief;
    const [open, setOpen] = useState(defaultOpen);
    const name = kidName(kid, lang);
    const age = ageLabelFromKid(kid);
    const allergies = kidAllergies(kid);
    const nap = kidNapGlance(kid, lang);
    const rows = kidDetailRows(kid, lang);
    return (
        <div style={{ border: '1.5px solid #DDEEE5', borderRadius: 16, overflow: 'hidden', background: '#fff' }}>
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                    padding: '12px 14px', background: open ? '#F7FCF9' : '#fff',
                    border: 'none', cursor: 'pointer', textAlign: 'left', boxSizing: 'border-box',
                }}
            >
                <KidAvatar name={name} index={index} />
                <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 15, fontWeight: 700, color: '#2F3E34', fontFamily: 'Inter, sans-serif' }}>
                        {name}
                        {age ? <span style={{ fontWeight: 400, color: '#546E5C' }}> · {age}</span> : null}
                    </span>
                    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5 }}>
                        {allergies.length > 0 ? (
                            <span style={{ background: '#F8C3B3', color: '#7A3B24', fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {lang === 'es' ? `${S.allergySuffix} ${allergies.map(a => allergenLabel(a, lang)).join(' + ')}` : `${allergies.join(' + ')} ${S.allergySuffix}`}
                            </span>
                        ) : (
                            <span style={{ background: allergyState(kid) === 'none_known' ? '#E9F6F0' : '#FFF3E4', color: allergyState(kid) === 'none_known' ? '#1E6B4E' : '#8A5A1D', fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {allergyState(kid) === 'none_known' ? S.noKnownAllergies : ALLERGY_UNANSWERED[onboardingLang(lang)]}
                            </span>
                        )}
                        {nap && (
                            <span style={{ background: '#FFF3E4', color: '#8A5A1D', fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.nap}: {nap}
                            </span>
                        )}
                    </span>
                </span>
                <span aria-hidden="true" style={{ color: '#1E6B4E', fontSize: 15, fontWeight: 700, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                    ▾
                </span>
            </button>
            {open && (
                <div style={{ padding: '4px 14px 14px 64px', fontFamily: 'Inter, sans-serif' }}>
                    {rows.map(r => (
                        <p key={r.label} style={{ fontSize: 13, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 4px' }}>
                            <span style={{ color: '#546E5C', fontWeight: 600 }}>{r.label}: </span>{r.value}
                        </p>
                    ))}
                </div>
            )}
        </div>
    );
}

// ── Play ideas card ─────────────────────────────────────────────────────
// A light card near the top of the page. The family's picks lead; when
// none were picked, age-band suggestions fill in so the card is never
// empty. The children's own brief still outranks everything here —
// the card says so, as the full section used to.

export function PlayIdeasCard({
    chosenIdeas,
    kidBands,
    doneActivityNames,
    canMarkDone = false,
    onMarkDone,
    postingIdea = null,
}: {
    chosenIdeas: PlayActivity[];
    kidBands: AgeBand[];
    doneActivityNames?: Set<string>;
    canMarkDone?: boolean;
    onMarkDone?: (idea: PlayActivity) => void;
    postingIdea?: string | null;
}) {
    if (chosenIdeas.length === 0 && kidBands.length === 0) return null;
    const done = doneActivityNames || new Set<string>();
    const card: CSSProperties = {
        background: '#F2FAF6', border: '1.5px solid #8BD7C7', borderRadius: 20,
        padding: '16px 18px', boxShadow: '0 2px 10px rgba(30, 107, 78, 0.05)',
    };
    const ideaRow = (idea: PlayActivity): ReactNode => {
        const isDone = done.has(idea.name);
        return (
            <div key={idea.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <p style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.55, margin: 0 }}>
                    <strong>{idea.name}.</strong>{idea.detail ? ` ${idea.detail}` : ''}
                    {idea.setOut ? <span style={{ color: '#546E5C' }}> Set out: {idea.setOut}.</span> : null}
                </p>
                {canMarkDone && onMarkDone && !isDone && (
                    <button
                        type="button"
                        onClick={() => onMarkDone(idea)}
                        disabled={postingIdea === idea.id}
                        style={{
                            flexShrink: 0, background: '#F8C3B3', color: '#17573F', border: 'none',
                            fontSize: 12, fontWeight: 700, padding: '7px 14px', borderRadius: 50,
                            cursor: postingIdea === idea.id ? 'wait' : 'pointer', fontFamily: 'Comfortaa, sans-serif',
                        }}
                    >
                        We did this
                    </button>
                )}
                {isDone && (
                    <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 700, color: '#1E6B4E' }}>Done</span>
                )}
            </div>
        );
    };
    return (
        <section aria-label="Play ideas for today" style={card}>
            <h2 style={{ fontWeight: 700, fontSize: 15, color: '#1E6B4E', margin: '0 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                Today's play ideas
            </h2>
            <p style={{ fontSize: 12.5, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: '0 0 12px', lineHeight: 1.5 }}>
                {chosenIdeas.length > 0
                    ? 'Picked by the family for today.'
                    : 'Ideas for their ages — the family\u2019s own notes always come first.'}
            </p>
            {chosenIdeas.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontFamily: 'Inter, sans-serif' }}>
                    {chosenIdeas.map(ideaRow)}
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: 'Inter, sans-serif' }}>
                    {kidBands.map(band => (
                        <div key={band.id}>
                            <p style={{ fontSize: 12, fontWeight: 700, color: '#546E5C', margin: '0 0 6px' }}>
                                For {band.label}
                            </p>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {band.activities.slice(0, 3).map(ideaRow)}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {kidBands.length > 0 && (
                <div style={{ marginTop: 14, borderTop: '1px solid #DDEEE5', paddingTop: 10, fontFamily: 'Inter, sans-serif' }}>
                    <p style={{ fontSize: 12, fontWeight: 700, color: '#546E5C', margin: '0 0 4px' }}>
                        Good to know for this age
                    </p>
                    {kidBands.map(band => band.careNotes.map((note, i) => (
                        <p key={`${band.id}-${i}`} style={{ fontSize: 12.5, color: '#2F3E34', lineHeight: 1.55, margin: '0 0 3px' }}>
                            {note}
                        </p>
                    )))}
                </div>
            )}
        </section>
    );
}
