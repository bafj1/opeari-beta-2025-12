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
import type { CSSProperties, ReactNode } from 'react';
import { ageLabelFromKid, leavingHouseLabel, napLabel, weightLabel } from '../../lib/sitHelpers';
import type { Lang } from '../../lib/sitHelpers';
import { strings } from '../../lib/i18n';
import type { AgeBand, PlayActivity } from '../../lib/playIdeas';

/** The subset of a kids row the care page reads. */
export interface CareKid {
    id?: string | null;
    first_name?: string | null;
    name?: string | null;
    birthday?: string | null;
    allergies?: string[] | null;
    allergy_notes?: string | null;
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
        rows.push({ label: S.allergies, value: [allergies.join(', '), kid.allergy_notes].filter(Boolean).join(' — ') });
    } else {
        rows.push({ label: S.allergies, value: S.noKnownAllergies });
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
// gets a line — the calm "none known" is itself safety information a
// caregiver should see confirmed.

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
                                    {lang === 'es' ? `${S.allergySuffix} ${a}` : `${a} ${S.allergySuffix}`}
                                </span>
                            )) : (
                                <span
                                    style={{
                                        background: '#E9F6F0', color: '#1E6B4E', fontSize: 11.5, fontWeight: 700,
                                        padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    {S.noKnownAllergies}
                                </span>
                            )}
                        </div>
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
                                {lang === 'es' ? `${S.allergySuffix} ${allergies.join(' + ')}` : `${allergies.join(' + ')} ${S.allergySuffix}`}
                            </span>
                        ) : (
                            <span style={{ background: '#E9F6F0', color: '#1E6B4E', fontSize: 11.5, fontWeight: 700, padding: '2px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {S.noKnownAllergies}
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
