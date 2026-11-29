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

/** Soft warm wash at the top of the home page, fading into warm white. */
export const HOME_PAGE_BACKGROUND =
    'linear-gradient(180deg, rgba(139, 215, 199, 0.13) 0px, rgba(249, 227, 210, 0.12) 300px, #FFFAF5 560px)';

/** The standard home card: white, 24px radius, mint border, warm shadow. */
export const HOME_CARD: CSSProperties = {
    background: '#fff',
    borderRadius: 24,
    border: '1px solid #8BD7C7',
    boxShadow: '0 12px 32px rgba(30, 107, 78, 0.09), 0 2px 8px rgba(30, 107, 78, 0.05)',
    padding: 24,
};

/** Same warmth for smaller stacked cards (shared-with-you rows). */
export const HOME_CARD_SOFT: CSSProperties = {
    background: '#fff',
    borderRadius: 20,
    border: '1px solid #8BD7C7',
    boxShadow: '0 6px 18px rgba(30, 107, 78, 0.07), 0 1px 4px rgba(30, 107, 78, 0.04)',
};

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
                }}
            />
            {children}
        </h2>
    );
}

/** Friendly date line for the hero eyebrow ("Sunday, November 29"). */
export function heroDateLine(now = new Date()): string {
    return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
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
 * The home hero band: deep green gradient (green-dark through the
 * brand green to the lighter green the old platform's hero used),
 * soft palette circles in the corners for the old platform's warmth,
 * a small date eyebrow over a large Comfortaa greeting.
 */
export function HomeHero({ eyebrow, title }: { eyebrow: string; title: ReactNode }) {
    return (
        <section
            style={{
                position: 'relative', overflow: 'hidden',
                background: 'linear-gradient(135deg, #155A3E 0%, #1E6B4E 48%, #3CA370 100%)',
                borderRadius: 24,
                padding: '30px 28px',
                color: '#fff',
                boxShadow: '0 14px 34px rgba(30, 107, 78, 0.22)',
            }}
        >
            <div aria-hidden="true" style={{ position: 'absolute', right: -46, top: -58, width: 178, height: 178, borderRadius: '50%', background: 'rgba(139, 215, 199, 0.28)' }} />
            <div aria-hidden="true" style={{ position: 'absolute', right: 64, bottom: -78, width: 132, height: 132, borderRadius: '50%', background: 'rgba(248, 195, 179, 0.24)' }} />
            <div aria-hidden="true" style={{ position: 'absolute', left: -34, bottom: -64, width: 112, height: 112, borderRadius: '50%', background: 'rgba(255, 255, 255, 0.09)' }} />
            <div style={{ position: 'relative' }}>
                <div style={{
                    fontSize: 11.5, fontWeight: 700, letterSpacing: 1.6, textTransform: 'uppercase',
                    color: 'rgba(255, 255, 255, 0.82)', marginBottom: 8, fontFamily: 'Comfortaa, sans-serif',
                }}>
                    {eyebrow}
                </div>
                <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.25, fontFamily: 'Comfortaa, sans-serif' }}>
                    {title}
                </div>
            </div>
        </section>
    );
}
