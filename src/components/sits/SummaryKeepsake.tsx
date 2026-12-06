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
//
// Build #43: the print layout is its own compact design. The screen
// card printed at screen size and, on the long care page, the old
// visibility-only isolation left the whole page in the print flow —
// a one-card summary came out as seven pages. The print rules now
// (a) collapse the page around the keepsake (anything that is not
// the keepsake, inside it, or one of its ancestors leaves the flow),
// and (b) restyle the card for paper: compact band, smaller type,
// photos in a single capped-height row, highlights in two columns.
// A typical day prints on one page; a heavy day on two. The sk-*
// class names exist only as print hooks — screen styles are inline
// and unchanged.
//
// Build #44: an optional onPhotoClick makes the photos tappable —
// the in-app care page passes it (tap a photo to see it full size
// and save it); the public share page does not, so a shared summary
// stays view-only, exactly as before.
//
// Build #46: the public share page rendered SMALL on an Android
// phone (founder report, 2026-11-29). Diagnosis: there is no
// transform, zoom or viewport defect in the share path — the app
// shell carries width=device-width and the card is width:100% —
// but the keepsake's ONE type/padding scale is a desktop scale:
// 10.5px kind chips, 12px tallies, 12.5px times and captions, 14px
// body text, and 28px of card padding inside the page's own
// padding, so on a 360–412px phone the text column narrows to
// ~272px and the whole artifact reads shrunk. In-app the same card
// sits inside the care page's phone-native chrome, so it reads as
// a designed inset; on the bare share page the card IS the page,
// and its small scale becomes the page's scale. The shareLayout
// prop (public page only) adds the phone-first screen rules below:
// at <=640px the card's padding tightens and every text size steps
// up to a phone reading size. In-app rendering is untouched — the
// rules only match under .sk-share, which only the share page
// sets. (A phone browser in a wide-viewport/desktop mode shrinks
// any page the same way; no page code can override that setting,
// but at a correct scale the share page is now unmistakably
// phone-sized.)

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

// The overnight lead block (2026-12-05): for doula / overnight
// sessions, the summary opens with the night itself — sleep
// stretches and feeds as timed lines under their own headings —
// before the chronological record. Built by the host page from the
// session's own updates; absent (null) for childcare, whose card
// renders exactly as before.
export interface NightLead {
    title: string;
    groups: { heading: string; lines: string[] }[];
}

export interface CareSummaryData {
    title: string;
    childNames: string;
    sitterLabel: string;
    sitterFirstName: string;
    dateLabel: string;
    timeLabel: string;
    mood: string | null;
    nightLead?: NightLead | null;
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
    feed: { background: '#1E6B4E', color: '#fff' },
    sleep: { background: '#8BD7C7', color: '#17573F' },
    settled: { background: '#F8C3B3', color: '#17573F' },
    resting: { background: '#e8f5f0', color: '#17573F' },
};

const DOT_COLORS: Record<string, string> = {
    meal: '#1E6B4E',
    nap: '#8BD7C7',
    activity: '#F8C3B3',
    diaper: '#F8C3B3',
    photo: '#1E6B4E',
    note: '#8BD7C7',
    arrival: '#1E6B4E',
    feed: '#1E6B4E',
    sleep: '#8BD7C7',
    settled: '#F8C3B3',
    resting: '#8BD7C7',
};

const PRINT_CSS = `
@media print {
  @page { margin: 10mm; }
  body * { visibility: hidden; }
  #summary-keepsake, #summary-keepsake * { visibility: visible; }
  /* Collapse the page around the keepsake: an element prints only if
     it IS the keepsake, is INSIDE it, or CONTAINS it. Everything else
     leaves the flow entirely, so the printed length is the card's
     length — not the care page's. */
  body *:not(:has(#summary-keepsake)):not(#summary-keepsake):not(#summary-keepsake *) {
    display: none !important;
  }
  .summary-no-print { display: none !important; }
  #summary-keepsake {
    position: static !important;
    width: 100% !important;
    max-width: none !important;
    margin: 0 !important;
    box-shadow: none !important;
    border-radius: 12px !important;
  }
  #summary-keepsake * {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  /* ── Compact print layout (build #43) ─────────────────────── */
  #summary-keepsake .sk-band {
    padding: 14px 18px 12px !important;
    break-inside: avoid;
  }
  #summary-keepsake .sk-band-top { margin-bottom: 8px !important; }
  #summary-keepsake .sk-band-top > span:first-child { width: 34px !important; height: 34px !important; }
  #summary-keepsake .sk-band-top > span:first-child img { width: 25px !important; height: 25px !important; }
  #summary-keepsake .sk-eyebrow { font-size: 10.5px !important; }
  #summary-keepsake .sk-title {
    font-size: 20px !important;
    line-height: 1.2 !important;
    margin-bottom: 4px !important;
  }
  #summary-keepsake .sk-meta { font-size: 11px !important; line-height: 1.45 !important; }
  #summary-keepsake .sk-body { padding: 12px 18px 14px !important; }
  #summary-keepsake .sk-tallies { margin-bottom: 10px !important; gap: 6px !important; }
  #summary-keepsake .sk-tally { font-size: 10.5px !important; padding: 4px 9px !important; }
  #summary-keepsake .sk-nightlead { margin-bottom: 10px !important; padding: 10px 12px !important; break-inside: avoid; }
  #summary-keepsake .sk-nightlead-title { font-size: 12.5px !important; margin-bottom: 6px !important; }
  #summary-keepsake .sk-nightlead-heading { font-size: 9.5px !important; margin-bottom: 3px !important; }
  #summary-keepsake .sk-nightlead-line { font-size: 11.5px !important; line-height: 1.45 !important; }
  /* Photos: one row across the page, height capped — never the
     full-width screen hero. Every photo is a direct flex child of
     .sk-photos (the screen layout wraps the hero onto its own
     line), so the print row is a plain nowrap flex row. */
  #summary-keepsake .sk-photos {
    display: flex !important;
    flex-wrap: nowrap !important;
    gap: 8px !important;
    margin-bottom: 10px !important;
    break-inside: avoid;
  }
  #summary-keepsake .sk-photos > figure {
    flex: 1 1 0 !important;
    min-width: 0;
  }
  #summary-keepsake .sk-photos img {
    height: 40mm !important;
    width: 100% !important;
    aspect-ratio: auto !important;
    border-radius: 10px !important;
  }
  #summary-keepsake .sk-caption {
    font-size: 9px !important;
    line-height: 1.35 !important;
    margin-top: 3px !important;
  }
  #summary-keepsake .sk-mood { margin-bottom: 10px !important; }
  #summary-keepsake .sk-mood-chip { font-size: 11px !important; padding: 5px 11px !important; }
  /* Highlights: two columns, rows never split across them. */
  #summary-keepsake .sk-highlights {
    columns: 2;
    column-gap: 22px;
    margin-bottom: 2px !important;
  }
  #summary-keepsake .sk-highlight { break-inside: avoid; }
  #summary-keepsake .sk-highlight-body { padding-bottom: 8px !important; }
  #summary-keepsake .sk-hl-time { font-size: 11px !important; }
  #summary-keepsake .sk-hl-chip { font-size: 9.5px !important; padding: 2px 7px !important; }
  #summary-keepsake .sk-highlight-text {
    font-size: 11.5px !important;
    line-height: 1.45 !important;
  }
  #summary-keepsake .sk-stored {
    font-size: 11.5px !important;
    line-height: 1.5 !important;
  }
  #summary-keepsake .sk-quote {
    margin-top: 10px !important;
    padding: 10px 12px !important;
    break-inside: avoid;
  }
  #summary-keepsake .sk-quote-text { font-size: 12px !important; line-height: 1.5 !important; }
  #summary-keepsake .sk-quote-cite { font-size: 10.5px !important; margin-top: 4px !important; }
  #summary-keepsake .sk-thanks {
    margin-top: 12px !important;
    padding: 10px 14px !important;
    break-inside: avoid;
  }
  #summary-keepsake .sk-thanks-title { font-size: 15px !important; }
  #summary-keepsake .sk-thanks-sub { font-size: 10.5px !important; line-height: 1.45 !important; }
}
`;

// ── Phone-first screen layout for the public share page (build
// #46) ───────────────────────────────────────────────────────────
// Screen-only and scoped to .sk-share (set only by the share page
// via the shareLayout prop), so the in-app card and the print
// layout are both untouched. Same hook pattern as the print rules:
// the sk-* classes exist so these overrides can reach the card's
// inline styles with !important.
const SHARE_LAYOUT_CSS = `
@media screen and (max-width: 640px) {
  #summary-keepsake.sk-share .sk-band { padding: 26px 20px 22px !important; }
  #summary-keepsake.sk-share .sk-body { padding: 20px 20px 24px !important; }
  #summary-keepsake.sk-share .sk-title { font-size: 29px !important; }
  #summary-keepsake.sk-share .sk-meta { font-size: 15px !important; line-height: 1.55 !important; }
  #summary-keepsake.sk-share .sk-tally { font-size: 13px !important; padding: 7px 13px !important; }
  #summary-keepsake.sk-share .sk-nightlead-title { font-size: 17px !important; }
  #summary-keepsake.sk-share .sk-nightlead-line { font-size: 15.5px !important; line-height: 1.6 !important; }
  #summary-keepsake.sk-share .sk-caption { font-size: 13px !important; }
  #summary-keepsake.sk-share .sk-mood-chip { font-size: 14px !important; padding: 8px 15px !important; }
  #summary-keepsake.sk-share .sk-hl-time { font-size: 13.5px !important; }
  #summary-keepsake.sk-share .sk-hl-chip { font-size: 12px !important; padding: 3px 10px !important; }
  #summary-keepsake.sk-share .sk-highlight-text { font-size: 15.5px !important; line-height: 1.65 !important; }
  #summary-keepsake.sk-share .sk-stored { font-size: 15.5px !important; }
  #summary-keepsake.sk-share .sk-quote { padding: 16px 18px !important; }
  #summary-keepsake.sk-share .sk-quote-text { font-size: 15.5px !important; line-height: 1.65 !important; }
  #summary-keepsake.sk-share .sk-quote-cite { font-size: 13px !important; }
  #summary-keepsake.sk-share .sk-thanks-title { font-size: 20px !important; }
  #summary-keepsake.sk-share .sk-thanks-sub { font-size: 14px !important; }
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

// One keepsake photo: the image itself, or — when the host page
// offers it (in-app only, build #44) — the image inside a quiet
// button that opens the full-size viewer. Screen geometry is the
// figure's, so the button adds no size of its own.
function KeepsakePhoto({ photo, index, onPhotoClick, imgClassName, imgStyle, alt }: {
    photo: SummaryPhoto;
    index: number;
    onPhotoClick?: (index: number) => void;
    imgClassName: string;
    imgStyle: CSSProperties;
    alt: string;
}) {
    const img = <img className={imgClassName} src={photo.url} alt={alt} style={imgStyle} />;
    if (!onPhotoClick) return img;
    return (
        <button
            type="button"
            onClick={() => onPhotoClick(index)}
            aria-label="View this photo full size"
            style={{ display: 'block', width: '100%', padding: 0, border: 'none', background: 'none', cursor: 'zoom-in' }}
        >
            {img}
        </button>
    );
}

export default function SummaryKeepsake({ data, onPhotoClick, shareLayout }: { data: CareSummaryData; onPhotoClick?: (index: number) => void; shareLayout?: boolean }) {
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
    // Overnight kinds tally in the same pattern; childcare days
    // never carry them, so their tally row is unchanged.
    const feedCount = countKind('feed');
    const sleepCount = countKind('sleep');
    const tallies: string[] = [];
    if (feedCount > 0) tallies.push(feedCount === 1 ? '1 feed' : `${feedCount} feeds`);
    if (sleepCount > 0) tallies.push(sleepCount === 1 ? '1 sleep stretch' : `${sleepCount} sleep stretches`);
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
        <article id="summary-keepsake" className={shareLayout ? 'summary-print sk-share' : 'summary-print'} style={cardStyle} aria-label="Care summary">
            <style>{PRINT_CSS}{SHARE_LAYOUT_CSS}</style>

            {/* ── Header band ─────────────────────────────────── */}
            <header className="sk-band" style={bandStyle}>
                <div aria-hidden="true" style={{ position: 'absolute', width: 150, height: 150, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -70, right: -40 }} />
                <div aria-hidden="true" style={{ position: 'absolute', width: 90, height: 90, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -45, right: 70 }} />
                <div className="sk-band-top" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                    <span style={{ background: '#fff', borderRadius: '50%', width: 46, height: 46, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <img src="/logo.svg" alt="Opeari" style={{ width: 34, height: 34 }} />
                    </span>
                    <span className="sk-eyebrow" style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 13, letterSpacing: 2.5, color: '#8BD7C7', textTransform: 'uppercase' }}>
                        Care summary
                    </span>
                </div>
                <h1 className="sk-title" style={{ position: 'relative', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 27, lineHeight: 1.25, color: '#fff', margin: '0 0 8px' }}>
                    {data.title}
                </h1>
                <p className="sk-meta" style={{ position: 'relative', fontSize: 14, color: '#d8f5e5', margin: 0, lineHeight: 1.6 }}>
                    {data.dateLabel}
                    {data.timeLabel ? <> &middot; {data.timeLabel}</> : null}
                    <br />
                    Care by {data.sitterLabel}
                </p>
            </header>

            <div className="sk-body" style={{ padding: '24px 28px 28px', background: '#FFFAF5' }}>
                {/* ── The night at a glance (2026-12-05) ──────────
                       Overnight / doula summaries only: sleep
                       stretches and feeds first, as timed lines —
                       the five-second answer at 6 AM — ahead of the
                       tallies, photos and the full record below. */}
                {data.nightLead && (
                    <section className="sk-nightlead" style={{ marginBottom: 20, background: '#fff', border: '1px solid #8BD7C7', borderRadius: 16, padding: '16px 18px' }} aria-label={data.nightLead.title}>
                        <h2 className="sk-nightlead-title" style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 15, color: '#1E6B4E', margin: '0 0 10px' }}>
                            {data.nightLead.title}
                        </h2>
                        {data.nightLead.groups.map(g => (
                            <div key={g.heading} style={{ marginBottom: 10 }}>
                                <p className="sk-nightlead-heading" style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase', color: '#546E5C', margin: '0 0 5px', fontFamily: 'Comfortaa, sans-serif' }}>
                                    {g.heading}
                                </p>
                                {g.lines.map((line, i) => (
                                    <p key={i} className="sk-nightlead-line" style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.55, margin: '0 0 3px' }}>
                                        {line}
                                    </p>
                                ))}
                            </div>
                        ))}
                    </section>
                )}

                {/* ── The day at a glance (build #42) ───────────── */}
                {tallies.length > 0 && (
                    <div className="sk-tallies" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20 }} aria-label="The day at a glance">
                        {tallies.map(t => (
                            <span key={t} className="sk-tally" style={{ background: '#e8f5f0', color: '#17573F', fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                {t}
                            </span>
                        ))}
                    </div>
                )}

                {/* ── Photos: the first one is the hero, the rest
                       ride in a row beneath it (build #42). One
                       wrapping flex row (build #43): the hero takes
                       the full first line, the rest share the next —
                       the same layout as separate blocks, but every
                       photo is a direct flex child, which is what
                       lets the print layout put them all in a
                       single capped-height row. ─────────────────── */}
                {heroPhoto && (
                    <div className="sk-photos" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 22 }}>
                        <figure style={{ margin: 0, flex: '0 0 100%' }}>
                            <KeepsakePhoto
                                photo={heroPhoto}
                                index={0}
                                onPhotoClick={onPhotoClick}
                                imgClassName="sk-hero-img"
                                imgStyle={{
                                    width: '100%',
                                    aspectRatio: '4 / 3',
                                    objectFit: 'cover',
                                    borderRadius: 18,
                                    display: 'block',
                                }}
                                alt={heroPhoto.caption || `A photo from the day with ${data.childNames}`}
                            />
                            {heroPhoto.caption && (
                                <figcaption className="sk-caption" style={{ fontSize: 12.5, color: '#546E5C', marginTop: 6, lineHeight: 1.5 }}>
                                    {heroPhoto.caption}
                                </figcaption>
                            )}
                        </figure>
                        {restPhotos.map((photo, i) => (
                            <figure key={i} style={{ margin: 0, flex: '1 1 0', minWidth: 0 }}>
                                <KeepsakePhoto
                                    photo={photo}
                                    index={i + 1}
                                    onPhotoClick={onPhotoClick}
                                    imgClassName="sk-rest-img"
                                    imgStyle={{
                                        width: '100%',
                                        aspectRatio: '1 / 1',
                                        objectFit: 'cover',
                                        borderRadius: 14,
                                        display: 'block',
                                    }}
                                    alt={photo.caption || `A photo from the day with ${data.childNames}`}
                                />
                                {photo.caption && (
                                    <figcaption className="sk-caption" style={{ fontSize: 12, color: '#546E5C', marginTop: 5, lineHeight: 1.45 }}>
                                        {photo.caption}
                                    </figcaption>
                                )}
                            </figure>
                        ))}
                    </div>
                )}

                {/* ── Mood ──────────────────────────────────────── */}
                {data.mood && (
                    <div className="sk-mood" style={{ marginBottom: 18 }}>
                        <span className="sk-mood-chip" style={{ display: 'inline-block', background: '#F8C3B3', color: '#17573F', fontSize: 12.5, fontWeight: 700, padding: '7px 14px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                            Mood: {data.mood}
                        </span>
                    </div>
                )}

                {/* ── Highlights timeline ───────────────────────── */}
                {data.highlights.length > 0 && (
                    <div className="sk-highlights" style={{ marginBottom: 6 }}>
                        {data.highlights.map((h, i) => (
                            <div key={i} className="sk-highlight" style={{ display: 'flex', gap: 12 }}>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, width: 12 }}>
                                    <span style={{ width: 11, height: 11, borderRadius: '50%', background: DOT_COLORS[h.kind] || '#8BD7C7', marginTop: 4, flexShrink: 0 }} />
                                    {i < data.highlights.length - 1 && (
                                        <span style={{ width: 2, flex: 1, background: '#d8f5e5', marginTop: 3 }} />
                                    )}
                                </div>
                                <div className="sk-highlight-body" style={{ paddingBottom: i < data.highlights.length - 1 ? 16 : 4, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 3 }}>
                                        <span className="sk-hl-time" style={{ fontSize: 12.5, fontWeight: 700, color: '#1E6B4E' }}>{h.time}</span>
                                        <span className="sk-hl-chip" style={{ ...(CHIP_STYLES[h.kind] || CHIP_STYLES.note), fontSize: 10.5, fontWeight: 700, padding: '3px 9px', borderRadius: 50, fontFamily: 'Comfortaa, sans-serif' }}>
                                            {h.label}
                                        </span>
                                    </div>
                                    {h.body && (
                                        <p className="sk-highlight-text" style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>{h.body}</p>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* ── Stored summary text (when there is no feed to
                       build a timeline from) ──────────────────── */}
                {data.highlights.length === 0 && data.summaryText && (
                    <p className="sk-stored" style={{ fontSize: 14.5, color: '#2F3E34', lineHeight: 1.7, margin: '0 0 14px', whiteSpace: 'pre-wrap' }}>
                        {data.summaryText}
                    </p>
                )}

                {/* ── Food / nap rows stored on the booking, when the
                       timeline does not already carry them ─────── */}
                {data.mealsText && !hasMealHighlight && (
                    <p className="sk-stored" style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 8px' }}>
                        <span style={{ color: '#546E5C', fontWeight: 600 }}>Food: </span>{data.mealsText}
                    </p>
                )}
                {data.napText && !hasNapHighlight && (
                    <p className="sk-stored" style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 8px' }}>
                        <span style={{ color: '#546E5C', fontWeight: 600 }}>Nap: </span>{data.napText}
                    </p>
                )}

                {/* ── The sitter's closing note ─────────────────── */}
                {data.closingNote && (
                    <blockquote className="sk-quote" style={{ margin: '16px 0 0', background: '#fff', border: '1px solid #F8C3B3', borderRadius: 16, padding: '14px 16px' }}>
                        <p className="sk-quote-text" style={{ fontSize: 14.5, color: '#2F3E34', lineHeight: 1.65, margin: 0 }}>
                            &ldquo;{data.closingNote}&rdquo;
                        </p>
                        <cite className="sk-quote-cite" style={{ display: 'block', fontStyle: 'normal', fontSize: 12.5, color: '#546E5C', marginTop: 6 }}>
                            — {data.sitterFirstName}
                        </cite>
                    </blockquote>
                )}

                {/* ── Thank-you ─────────────────────────────────── */}
                <div className="sk-thanks" style={{ marginTop: 22, background: '#FFF3EC', borderRadius: 16, padding: '18px 20px', textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
                    <div aria-hidden="true" style={{ position: 'absolute', width: 70, height: 70, borderRadius: '50%', background: '#8BD7C7', opacity: 0.3, top: -35, left: -20 }} />
                    <div aria-hidden="true" style={{ position: 'absolute', width: 54, height: 54, borderRadius: '50%', background: '#F8C3B3', opacity: 0.45, bottom: -27, right: -12 }} />
                    <p className="sk-thanks-title" style={{ position: 'relative', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 19, color: '#1E6B4E', margin: '0 0 4px' }}>
                        Thank you, {data.sitterFirstName}.
                    </p>
                    <p className="sk-thanks-sub" style={{ position: 'relative', fontSize: 13, color: '#546E5C', margin: 0, lineHeight: 1.6 }}>
                        For the updates, the photos, and a day so well cared for.
                    </p>
                </div>
            </div>
        </article>
    );
}
