import type { CSSProperties, ReactNode } from 'react';

// Home facelift pilot (V2 Build B) — the shared visual chrome for the
// two home screens. One card treatment, one section heading, one hero
// band, used by BOTH dashboards and every section that renders on
// them, so the parent and caregiver homes cannot drift apart visually
// the way the old private headers and per-component card styles did.
// Everything here is the established token system: Primary Green
// #1E6B4E, green-dark #155A3E, Mint #8BD7C7, Coral #F8C3B3, Peach
// #F9E3D2, Warm White #FFFAF5 — warmth comes from green-tinted soft
// shadows, rounder corners and tint washes, never new colors.
//
// Visual facelift pilot (2026-11-29, round 10): the Build B chrome
// changed the homes' STRUCTURE but held the surface close to the old
// platform, and the founder's verdict was "they all look exactly the
// same." This pass carries the CARE SUMMARY KEEPSAKE's visual language
// (SummaryKeepsake — the one screen she called "SO much better")
// across the homes: the flat deep-green band with its soft mint and
// coral circles, the white pear disc, the mint eyebrow over a
// Comfortaa title, the keepsake's own card shadow, its tally chips
// (#e8f5f0 on #17573F), and its peach thank-you wash (#FFF3EC) for
// warm moments and empty states. Skin only — structure, behavior and
// copy are exactly the pilot's.

/** Soft warm wash at the top of the home page, fading into warm white. */
export const HOME_PAGE_BACKGROUND =
    'linear-gradient(180deg, rgba(139, 215, 199, 0.17) 0px, rgba(249, 227, 210, 0.15) 320px, #FFFAF5 600px)';

/** The standard home card: white, 24px radius, mint border, the keepsake's shadow. */
export const HOME_CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)',
    padding: 24,
};

/** Same warmth for smaller stacked cards (shared-with-you rows). */
export const HOME_CARD_SOFT: CSSProperties = {
    background: '#fff',
    borderRadius: 20,
    border: '1px solid #8BD7C7',
    boxShadow: '0 6px 20px rgba(30, 107, 78, 0.10), 0 1px 4px rgba(30, 107, 78, 0.05)',
};

/**
 * The pear disc — the keepsake band's brand moment: the Opeari pear
 * on a white disc. One per surface moment (hero, an empty state),
 * never a repeating bullet.
 */
export function PearDisc({ size = 44 }: { size?: number }) {
    return (
        <span
            aria-hidden="true"
            style={{
                background: '#fff', borderRadius: '50%', flexShrink: 0,
                width: size, height: size,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(30, 107, 78, 0.18)',
            }}
        >
            <img src="/logo.svg" alt="" style={{ width: Math.round(size * 0.74), height: Math.round(size * 0.74) }} />
        </span>
    );
}

/**
 * The empty-state pear — a full cast illustration where an empty
 * card needs a moment of warmth (no jobs yet, no connections yet,
 * all caught up). The PearDisc above stays the hero/brand mark;
 * empty states get a pear doing something, chosen per moment at
 * the call site from the existing cast files. Decorative: the
 * heading beside it carries the meaning.
 */
export function EmptyPear({ src, width }: { src: string; width: number }) {
    return (
        <img
            src={src}
            alt=""
            aria-hidden="true"
            style={{ width, height: width, objectFit: 'contain', display: 'block', flexShrink: 0 }}
        />
    );
}

/**
 * The keepsake's tally chip: pale green wash, deep-green Comfortaa
 * text — the "day at a glance" pill, reused for status facts on the
 * featured home card so a fact reads the same here as in a summary.
 */
export const TALLY_CHIP: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 5,
    background: '#e8f5f0', color: '#17573F',
    fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 50,
    fontFamily: 'Comfortaa, sans-serif',
};

/**
 * A keepsake band for the top of the featured card: flat deep green
 * with the summary band's soft circles (mint at 0.25, coral at 0.35),
 * or — for the completed/trophy state — the peach thank-you wash
 * with green text. The band carries the card's heading and its one
 * status pill; the card body below it rests on warm white (or, in the
 * trophy state, the soft peach gradient).
 */
export function CardBand({ tone = 'green', title, children }: { tone?: 'green' | 'peach'; title: ReactNode; children?: ReactNode }) {
    const peach = tone === 'peach';
    return (
        <div
            style={{
                position: 'relative', overflow: 'hidden',
                background: peach ? 'linear-gradient(165deg, #FFF3EC 0%, #FDEFE3 100%)' : '#1E6B4E',
                padding: '16px 24px',
                display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
            }}
        >
            <div aria-hidden="true" style={{ position: 'absolute', width: 110, height: 110, borderRadius: '50%', background: '#8BD7C7', opacity: peach ? 0.35 : 0.25, top: -58, right: -28 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 64, height: 64, borderRadius: '50%', background: '#F8C3B3', opacity: peach ? 0.5 : 0.35, bottom: -34, right: 58 }} />
            <span
                style={{
                    position: 'relative',
                    fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 17,
                    lineHeight: 1.3, letterSpacing: 0.2,
                    color: peach ? '#1E6B4E' : '#fff',
                }}
            >
                {title}
            </span>
            {children}
        </div>
    );
}

/**
 * A group heading as a keepsake band — flat deep green with the
 * band's soft circles, a white Comfortaa title. Settings facelift
 * (round 11): the Settings groups (Your account / Your care /
 * Notifications / Support) get the band treatment in the desktop
 * rail and the mobile stack alike, so a group heading in Settings
 * is the same object as a band on Home and Profile. Deliberately
 * separate from SectionHeading: the homes keep their gradient-bar
 * marker; this is the group-level band.
 */
export function GroupBandHeading({ children }: { children: ReactNode }) {
    return (
        <div
            style={{
                position: 'relative', overflow: 'hidden',
                background: '#1E6B4E', borderRadius: 16,
                padding: '10px 16px',
                display: 'flex', alignItems: 'center', gap: 8,
            }}
        >
            <div aria-hidden="true" style={{ position: 'absolute', width: 72, height: 72, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -40, right: -16 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 44, height: 44, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -24, right: 44 }} />
            <span
                style={{
                    position: 'relative',
                    fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 15,
                    lineHeight: 1.3, letterSpacing: 0.2, color: '#fff',
                }}
            >
                {children}
            </span>
        </div>
    );
}

/**
 * Section heading for home: a small mint-to-coral gradient bar beside
 * a Comfortaa green title — the same marker on every home section so
 * the page reads as one designed surface.
 */
export function SectionHeading({ children, sub }: { children: ReactNode; sub?: boolean }) {
    return (
        <h2
            style={{
                display: 'flex', alignItems: 'center', gap: 10,
                fontWeight: 700, fontSize: 17, color: '#1E6B4E',
                margin: sub ? '0 0 4px' : '0 0 10px',
                fontFamily: 'Comfortaa, sans-serif', lineHeight: 1.3,
            }}
        >
            <span
                aria-hidden="true"
                style={{
                    width: 5, height: 20, borderRadius: 50, flexShrink: 0,
                    background: 'linear-gradient(180deg, #8BD7C7 0%, #F8C3B3 100%)',
                    boxShadow: '0 2px 6px rgba(30, 107, 78, 0.18)',
                }}
            />
            {children}
        </h2>
    );
}

/**
 * Round 12 (whole-app facelift): the keepsake card treatments as
 * Tailwind class strings, for the surfaces that are class-styled
 * rather than inline-styled (Care Needs, My Village, Calendar,
 * Messages, Notifications, the front door). Same values as HOME_CARD
 * / HOME_CARD_SOFT / TALLY_CHIP above — one card system, two
 * spellings, so a class-styled page cannot drift from the homes.
 */
export const KEEPSAKE_CARD_CLASS =
    'bg-white rounded-[24px] border border-[#8BD7C7] shadow-[0_10px_32px_rgba(30,107,78,0.14)]';

export const KEEPSAKE_CARD_SOFT_CLASS =
    'bg-white rounded-[20px] border border-[#8BD7C7] shadow-[0_6px_20px_rgba(30,107,78,0.10),0_1px_4px_rgba(30,107,78,0.05)]';

export const TALLY_CHIP_CLASS = 'bg-[#e8f5f0] text-[#17573F]';

export const PEACH_CARD_CLASS =
    'rounded-[24px] border border-[#F8C3B3] shadow-[0_10px_32px_rgba(30,107,78,0.10)] bg-[linear-gradient(165deg,#FFF3EC_0%,#FDEFE3_100%)]';

export const PRIMARY_BUTTON_SHADOW_CLASS = 'shadow-[0_6px_16px_rgba(30,107,78,0.28)]';

/** Friendly date line for the hero eyebrow ("Sunday, November 29"). */
export function heroDateLine(now = new Date(), lang: 'en' | 'es' = 'en'): string {
    return now.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/**
 * The featured card treatment — a mint-to-coral gradient border over
 * a white fill. It marks the ONE primary card on a home: the parent's
 * next/most-recent care card, and the caregiver's incoming request
 * card when one is present. Defined once here so both homes carry the
 * identical treatment.
 */
export const FEATURED_CARD: CSSProperties = {
    border: '1.5px solid transparent',
    background: 'linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(100deg, #8BD7C7 0%, #F8C3B3 100%) border-box',
    boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)',
};

/**
 * Avatar with the soft mint halo used on featured cards: a mint ring
 * plus a pale green halo shadow. Falls back to the person's initial
 * on the pale mint disc when there is no photo.
 */
export function HaloAvatar({ src, name, size = 48 }: { src?: string | null; name: string; size?: number }) {
    if (src) {
        return (
            <img
                src={src}
                alt=""
                style={{
                    width: size, height: size, borderRadius: '50%', objectFit: 'cover',
                    border: '2px solid #8BD7C7', flexShrink: 0,
                    boxShadow: '0 0 0 4px #EAF3EE, 0 4px 10px rgba(30, 107, 78, 0.14)',
                }}
            />
        );
    }
    return (
        <span
            style={{
                width: size, height: size, borderRadius: '50%', flexShrink: 0,
                background: '#d8f5e5', color: '#1E6B4E',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 700, fontSize: Math.round(size * 0.375), fontFamily: 'Comfortaa, sans-serif',
                boxShadow: '0 0 0 4px #EAF3EE, 0 4px 10px rgba(30, 107, 78, 0.10)',
            }}
        >
            {(name || 'S').charAt(0)}
        </span>
    );
}

/**
 * Button hierarchy for the homes (Home v2 pilot, Round 8 item 9):
 * exactly ONE filled dark-green primary per screen — the screen's
 * main action. Everything inside a card (Read the summary, Book
 * again, View care details) uses the secondary mint style, so two
 * dark greens never compete on the same screen again.
 */
export const HOME_BUTTON_PRIMARY: CSSProperties = {
    display: 'inline-block',
    background: '#1E6B4E', color: '#fff',
    fontSize: 14, fontWeight: 700,
    padding: '13px 26px', borderRadius: 50,
    boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
    textDecoration: 'none',
    fontFamily: 'Comfortaa, sans-serif',
    textAlign: 'center',
};

export const HOME_BUTTON_SECONDARY: CSSProperties = {
    display: 'inline-block',
    background: '#e8f5f0', color: '#1E6B4E',
    border: '1px solid #8BD7C7',
    fontSize: 13.5, fontWeight: 700,
    padding: '12px 22px', borderRadius: 50,
    boxShadow: '0 2px 8px rgba(30, 107, 78, 0.08)',
    textDecoration: 'none',
    fontFamily: 'Comfortaa, sans-serif',
    textAlign: 'center',
};

/**
 * The slim hero (Home v2 pilot; visual facelift round 10): still a
 * greeting line and the date, not a billboard — but now in the
 * keepsake band's own treatment: FLAT deep green (the summary band
 * is flat, not a gradient), its exact soft circles (mint at 0.25,
 * coral at 0.35), the white pear disc, and the eyebrow — the date —
 * in mint Comfortaa caps OVER the greeting, the way the keepsake
 * sets "Care summary" over its title. A home should open with the
 * same band a family already loves at the end of a care day.
 */
export function HomeHeroSlim({ eyebrow, title }: { eyebrow: string; title: ReactNode }) {
    return (
        <section
            style={{
                position: 'relative', overflow: 'hidden',
                background: '#1E6B4E',
                borderRadius: 24,
                padding: '18px 20px',
                color: '#fff',
                boxShadow: '0 12px 30px rgba(30, 107, 78, 0.24)',
            }}
        >
            <div aria-hidden="true" style={{ position: 'absolute', width: 120, height: 120, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -64, right: -34 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 76, height: 76, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -40, right: 64 }} />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 13 }}>
                <PearDisc size={44} />
                <div style={{ minWidth: 0 }}>
                    <div style={{
                        fontSize: 10.5, fontWeight: 700, letterSpacing: 2.2, textTransform: 'uppercase',
                        color: '#8BD7C7', fontFamily: 'Comfortaa, sans-serif', marginBottom: 3,
                    }}>
                        {eyebrow}
                    </div>
                    <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25, fontFamily: 'Comfortaa, sans-serif' }}>
                        {title}
                    </div>
                </div>
            </div>
        </section>
    );
}

/**
 * The home hero band (visual facelift round 10): the keepsake band
 * at full size — flat deep green, the summary band's circles at its
 * own sizes and opacities, the pear disc beside a mint eyebrow, and
 * the large Comfortaa greeting under them, exactly the keepsake's
 * band-top → title order.
 */
export function HomeHero({ eyebrow, title }: { eyebrow: string; title: ReactNode }) {
    return (
        <section
            style={{
                position: 'relative', overflow: 'hidden',
                background: '#1E6B4E',
                borderRadius: 24,
                padding: '28px 28px 26px',
                color: '#fff',
                boxShadow: '0 12px 30px rgba(30, 107, 78, 0.24)',
            }}
        >
            <div aria-hidden="true" style={{ position: 'absolute', width: 150, height: 150, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -70, right: -40 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 90, height: 90, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -45, right: 70 }} />
            <div style={{ position: 'relative' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                    <PearDisc size={46} />
                    <span style={{
                        fontSize: 12, fontWeight: 700, letterSpacing: 2.4, textTransform: 'uppercase',
                        color: '#8BD7C7', fontFamily: 'Comfortaa, sans-serif',
                    }}>
                        {eyebrow}
                    </span>
                </div>
                <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.25, fontFamily: 'Comfortaa, sans-serif' }}>
                    {title}
                </div>
            </div>
        </section>
    );
}
