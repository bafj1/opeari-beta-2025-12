import type { CSSProperties } from 'react';

// ── The end-of-care keepsake (build #39) ─────────────────────────────
// The summary, restyled from a report into a keepsake card: one tall,
// screenshot-friendly card with the day's photos first, the highlights
// as a gentle timeline, and a thank-you to the sitter at the bottom.
// ONE component renders it everywhere it appears — the care page for
// the two participants, and the public share page a parent sends to
// friends — so the artifact a friend sees is the artifact the family
// saw. It renders only the curated CareSummaryData shape: child first
// names, sitter first name + last initial, the day's highlights and
// photos. Address, health details and care notes never enter this
// shape, so they can never leak through a share.
//
// Print: "Save as PDF" is window.print() with the print rules below —
// only the keepsake prints, brand colors preserved.

export interface SummaryHighlight {
    time: string;
    kind: string;
    label: string;
    body: string;
}

export interface SummaryPhoto {
    url: string;
    caption: string | null;
}

export interface CareSummaryData {
    title: string;
    childNames: string;
    sitterLabel: string;
    sitterFirstName: string;
    dateLabel: string;
    timeLabel: string;
    mood: string | null;
    summaryText: string | null;
    mealsText: string | null;
    napText: string | null;
    closingNote: string | null;
    highlights: SummaryHighlight[];
    photos: SummaryPhoto[];
}

export function firstChildName(childrenNames: string | null | undefined): string {
    const first = (childrenNames || '').split(',')[0].trim();
    return first.split(' ')[0] || 'Your child';
}

export function partOfDay(startTime: string | null | undefined): string {
    if (!startTime) return 'day';
    const hour = parseInt(startTime.split(':')[0], 10);
    if (isNaN(hour)) return 'day';
    if (hour < 12) return 'morning';
    if (hour < 17) return 'afternoon';
    return 'evening';
}

export function summaryTitle(childrenNames: string | null | undefined, startTime: string | null | undefined, sitterFirstName: string): string {
    return `${firstChildName(childrenNames)}'s ${partOfDay(startTime)} with ${sitterFirstName}`;
}

export function formatSummaryTime(iso: string): string {
    const dt = new Date(iso);
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// Kind chips: the care feed's palette, so a meal reads as a meal here
// too. Brand colors only.
const CHIP_STYLES: Record<string, CSSProperties> = {
    meal: { background: '#1E6B4E', color: '#fff' },
    nap: { background: '#8BD7C7', color: '#17573F' },
    activity: { background: '#F8C3B3', color: '#17573F' },
    diaper: { background: '#F9E3D2', color: '#17573F' },
    photo: { background: '#fff', color: '#1E6B4E', border: '1.5px solid #1E6B4E' },
    note: { background: '#EEF3F0', color: '#546E5C' },
    arrival: { background: '#d8f5e5', color: '#1E6B4E' },
};

const DOT_COLORS: Record<string, string> = {
    meal: '#1E6B4E',
    nap: '#8BD7C7',
    activity: '#F8C3B3',
    diaper: '#F8C3B3',
    photo: '#1E6B4E',
    note: '#8BD7C7',
    arrival: '#1E6B4E',
};

const PRINT_CSS = `
@media print {
  @page { margin: 10mm; }
  body * { visibility: hidden; }
  #summary-keepsake, #summary-keepsake * { visibility: visible; }
  #summary-keepsake {
    position: absolute !important;
    left: 0; top: 0;
    width: 100% !important;
    max-width: none !important;
    margin: 0 !important;
    box-shadow: none !important;
  }
  .summary-no-print { display: none !important; }
  #summary-keepsake * {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}
`;

const cardStyle: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)',
    overflow: 'hidden',
    width: '100%',
    maxWidth: 560,
    margin: '0 auto',
    fontFamily: 'Inter, sans-serif',
};

const bandStyle: CSSProperties = {
    position: 'relative',
    background: '#1E6B4E',
    padding: '30px 28px 26px',
    overflow: 'hidden',
};

export default function SummaryKeepsake({ data }: { data: CareSummaryData }) {
    const hasMealHighlight = data.highlights.some(h => h.kind === 'meal');
    const hasNapHighlight = data.highlights.some(h => h.kind === 'nap');

    // ── The day at a glance (build #42) ─────────────────────────
    // Report-card tallies, borrowed from the daily-report apps:
    // friendly counts derived from the day's own updates, so a
    // parent gets the shape of the day before reading a word.
    // Stored meal/nap text stands in when the feed carries no
    // highlight of that kind (the same fallback the rows below use).
    const countKind = (kind: string) => data.highlights.filter(h => h.kind === kind).length;
    const mealCount = countKind('meal');
    const napCount = countKind('nap');
    const activityCount = countKind('activity');
    const diaperCount = countKind('diaper');
    const tallies: string[] = [];
    if (mealCount > 0) tallies.push(mealCount === 1 ? '1 meal' : `${mealCount} meals`);
    else if (data.mealsText) tallies.push('Meals');
    if (napCount > 0) tallies.push(napCount === 1 ? 'Nap' : `${napCount} naps`);
    else if (data.napText) tallies.push('Nap');
    if (activityCount > 0) tallies.push(activityCount === 1 ? '1 activity' : `${activityCount} activities`);
    if (diaperCount > 0) tallies.push(diaperCount === 1 ? '1 diaper change' : `${diaperCount} diaper changes`);
    if (data.photos.length > 0) tallies.push(data.photos.length === 1 ? '1 photo' : `${data.photos.length} photos`);

    const heroPhoto = data.photos[0] || null;
    const restPhotos = data.photos.slice(1);

    return (
        <article id="summary-keepsake" style={cardStyle} aria-label="Care summary">
            <style>{PRINT_CSS}</style>

            {/* ── Header band ─────────────────────────────────── */}
            <header style={bandStyle}>
                <div aria-hidden="true" style={{ position: 'absolute', width: 150, height: 150, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -70, right: -40 }} />
                <div aria-hidden="true" style={{ position: 'absolute', width: 90, height: 90, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -45, right: 70 }} />
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                    <span style={{ background: '#fff', borderRadius: '50%', width: 46, height: 46, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <img src="/logo.svg" alt="Opeari" style={{ width: 34, height: 34 }} />
                    </span>
                    <span style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 13, letterSpacing: 2.5, color: '#8BD7C7', textTransform: 'uppercase' }}>
                        Care summary
                    </span>
                </div>
                <h1 style={{ position: 'relative', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 27, lineHeight: 1.25, color: '#fff', margin: '0 0 8px' }}>
                    {data.title}
                </h1>
                <p style={{ position: 'relative', fontSize: 14, color: '#d8f5e5', margin: 0, lineHeight: 1.6 }}>
                    {data.dateLabel}
                    {data.timeLabel ? <> &middot; {data.timeLabel}</> : null}
                    <br />
                    Care by {data.sitterLabel}
                </p>
            </header>

            <div style={{ padding: '24px 28px 28px', background: '#FFFAF5' }}>
                {/* ── The day at a glance (build #42) ───────────── */}
                {tallies.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20 }} aria-label="The day at a glance">
                        {tallies.map(t => (
                            <span key={t} style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {t}
                            </span>
                        ))}
                    </div>
                )}

                {/* ── Photos: the first one is the hero, the rest
                       ride in a row beneath it (build #42) ─────── */}
                {heroPhoto && (
                    <div style={{ marginBottom: 22 }}>
                        <figure style={{ margin: 0 }}>
                            <img
                                src={heroPhoto.url}
                                alt={heroPhoto.caption || `A photo from the day with ${data.childNames}`}
                                style={{
                                    width: '100%',
                                    aspectRatio: '4 / 3',
                                    objectFit: 'cover',
                                    borderRadius: 18,
                                    display: 'block',
                                }}
                            />
                            {heroPhoto.caption && (
                                <figcaption style={{ fontSize: 12.5, color: '#546E5C', marginTop: 6, lineHeight: 1.5 }}>
                                    {heroPhoto.caption}
                                </figcaption>
                            )}
                        </figure>
                        {restPhotos.length > 0 && (
                            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                                {restPhotos.map((photo, i) => (
                                    <figure key={i} style={{ margin: 0, flex: '1 1 0', minWidth: 0 }}>
                                        <img
                                            src={photo.url}
                                            alt={photo.caption || `A photo from the day with ${data.childNames}`}
                                            style={{
                                                width: '100%',
                                                aspectRatio: '1 / 1',
                                                objectFit: 'cover',
                                                borderRadius: 14,
                                                display: 'block',
                                            }}
                                        />
                                        {photo.caption && (
                                            <figcaption style={{ fontSize: 12, color: '#546E5C', marginTop: 5, lineHeight: 1.45 }}>
                                                {photo.caption}
                                            </figcaption>
                                        )}
                                    </figure>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* ── Mood ──────────────────────────────────────── */}
                {data.mood && (
                    <div style={{ marginBottom: 18 }}>
                        <span style={{ display: 'inline-block', background: '#F8C3B3', color: '#17573F', fontSize: 12.5, fontWeight: 700, padding: '7px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                            Mood: {data.mood}
                        </span>
                    </div>
                )}

                {/* ── Highlights timeline ───────────────────────── */}
                {data.highlights.length > 0 && (
                    <div style={{ marginBottom: 6 }}>
                        {data.highlights.map((h, i) => (
                            <div key={i} style={{ display: 'flex', gap: 12 }}>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, width: 12 }}>
                                    <span style={{ width: 11, height: 11, borderRadius: '50%', background: DOT_COLORS[h.kind] || '#8BD7C7', marginTop: 4, flexShrink: 0 }} />
                                    {i < data.highlights.length - 1 && (
                                        <span style={{ width: 2, flex: 1, background: '#d8f5e5', marginTop: 3 }} />
                                    )}
                                </div>
                                <div style={{ paddingBottom: i < data.highlights.length - 1 ? 16 : 4, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 3 }}>
                                        <span style={{ fontSize: 12.5, fontWeight: 700, color: '#1E6B4E' }}>{h.time}</span>
                                        <span style={{ ...(CHIP_STYLES[h.kind] || CHIP_STYLES.note), fontSize: 10.5, fontWeight: 700, padding: '3px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                            {h.label}
                                        </span>
                                    </div>
                                    {h.body && (
                                        <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{h.body}</p>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* ── Stored summary text (when there is no feed to
                       build a timeline from) ──────────────────── */}
                {data.highlights.length === 0 && data.summaryText && (
                    <p style={{ fontSize: 14.5, color: '#2F3E34', lineHeight: 1.7, margin: '0 0 14px', whiteSpace: 'pre-wrap' }}>
                        {data.summaryText}
                    </p>
                )}

                {/* ── Food / nap rows stored on the booking, when the
                       timeline does not already carry them ─────── */}
                {data.mealsText && !hasMealHighlight && (
                    <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 8px' }}>
                        <span style={{ color: '#546E5C', fontWeight: 600 }}>Food: </span>{data.mealsText}
                    </p>
                )}
                {data.napText && !hasNapHighlight && (
                    <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 8px' }}>
                        <span style={{ color: '#546E5C', fontWeight: 600 }}>Nap: </span>{data.napText}
                    </p>
                )}

                {/* ── The sitter's closing note ─────────────────── */}
                {data.closingNote && (
                    <blockquote style={{ margin: '16px 0 0', background: '#fff', border: '1px solid #F8C3B3', borderRadius: 16, padding: '14px 16px' }}>
                        <p style={{ fontSize: 14.5, color: '#2F3E34', lineHeight: 1.65, margin: 0 }}>
                            &ldquo;{data.closingNote}&rdquo;
                        </p>
                        <cite style={{ display: 'block', fontStyle: 'normal', fontSize: 12.5, color: '#546E5C', marginTop: 6 }}>
                            — {data.sitterFirstName}
                        </cite>
                    </blockquote>
                )}

                {/* ── Thank-you ─────────────────────────────────── */}
                <div style={{ marginTop: 22, background: '#FFF3EC', borderRadius: 16, padding: '18px 20px', textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
                    <div aria-hidden="true" style={{ position: 'absolute', width: 70, height: 70, borderRadius: '50%', background: '#8BD7C7', opacity: 0.3, top: -35, left: -20 }} />
                    <div aria-hidden="true" style={{ position: 'absolute', width: 54, height: 54, borderRadius: '50%', background: '#F8C3B3', opacity: 0.45, bottom: -27, right: -12 }} />
                    <p style={{ position: 'relative', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 19, color: '#1E6B4E', margin: '0 0 4px' }}>
                        Thank you, {data.sitterFirstName}.
                    </p>
                    <p style={{ position: 'relative', fontSize: 13, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                        For the updates, the photos, and a day so well cared for.
                    </p>
                </div>
            </div>
        </article>
    );
}
