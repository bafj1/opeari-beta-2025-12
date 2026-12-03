import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useModalShell } from '../../hooks/useModalShell';

// ── The full-size photo viewer (build #7) ───────────────────────
// One lightbox for every photo in the app: the care updates feed,
// the end-of-care keepsake, and profile photos. It generalizes
// the keepsake's build-#44 viewer — same deep-green stage, same
// caption, counter, prev/next and Save photo — so a photo opens
// the same way wherever it was tapped.
//
// Close paths: the × button, the Close button, a tap on the
// backdrop, or Escape. Tapping the photo itself does not close
// (build #44's shipped behavior — Save and prev/next taps never
// dismiss the viewer by accident). Arrow keys move between
// photos on desktop.

export interface LightboxPhoto {
    url: string;
    caption: string | null;
}

const pillButton: CSSProperties = {
    background: '#1E6B4E', color: '#fff', border: 'none',
    fontSize: 13, fontWeight: 700, padding: '12px 24px', borderRadius: 50,
    boxShadow: '0 4px 12px rgba(30, 107, 78, 0.2)',
    fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
};

const roundButton: CSSProperties = {
    background: 'transparent', color: '#FFFAF5', border: '2px solid #8BD7C7',
    fontWeight: 700, borderRadius: 50,
    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
};

export default function PhotoLightbox({ photos, index, onClose, onNavigate, saveHrefFor }: {
    photos: LightboxPhoto[];
    index: number | null;
    onClose: () => void;
    onNavigate: (index: number) => void;
    saveHrefFor?: (photo: LightboxPhoto, index: number) => string;
}) {
    // A11Y-F1: trap Tab inside the viewer and land focus on the
    // Close button on open. Escape/arrows keep their own handler
    // below, so no onEscape is passed here.
    const dialogRef = useRef<HTMLDivElement>(null);
    useModalShell(dialogRef, { active: index !== null, initialFocus: 'first' });

    useEffect(() => {
        if (index === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
            if (photos.length > 1 && e.key === 'ArrowLeft') onNavigate((index - 1 + photos.length) % photos.length);
            if (photos.length > 1 && e.key === 'ArrowRight') onNavigate((index + 1) % photos.length);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [index, photos, onClose, onNavigate]);

    if (index === null || !photos[index]) return null;
    const photo = photos[index];

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Photo, full size"
            tabIndex={-1}
            onClick={onClose}
            style={{
                position: 'fixed', inset: 0, zIndex: 1000,
                background: 'rgba(23, 87, 63, 0.95)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                padding: 20, boxSizing: 'border-box',
            }}
        >
            <button
                type="button"
                aria-label="Close photo viewer"
                onClick={onClose}
                style={{
                    ...roundButton, position: 'absolute', top: 16, right: 16,
                    width: 44, height: 44, fontSize: 20, lineHeight: 1,
                }}
            >
                &times;
            </button>
            <img
                src={photo.url}
                alt={photo.caption || 'A photo from the day'}
                onClick={e => e.stopPropagation()}
                style={{
                    maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain',
                    borderRadius: 16, boxShadow: '0 18px 48px rgba(0, 0, 0, 0.35)',
                    background: '#FFFAF5',
                }}
            />
            {photo.caption && (
                <p style={{ color: '#FFFAF5', fontSize: 14, lineHeight: 1.6, margin: '16px 0 0', textAlign: 'center', fontFamily: 'Inter, sans-serif', maxWidth: 480 }}>
                    {photo.caption}
                </p>
            )}
            {photos.length > 1 && (
                <p style={{ color: '#8BD7C7', fontSize: 12.5, fontWeight: 700, margin: '10px 0 0', fontFamily: 'Comfortaa, sans-serif', letterSpacing: 0.4 }}>
                    {index + 1} of {photos.length}
                </p>
            )}
            <div
                onClick={e => e.stopPropagation()}
                style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 18 }}
            >
                {photos.length > 1 && (
                    <button
                        type="button"
                        aria-label="Previous photo"
                        onClick={() => onNavigate((index - 1 + photos.length) % photos.length)}
                        style={{ ...roundButton, fontSize: 15, width: 46, height: 46 }}
                    >
                        &larr;
                    </button>
                )}
                {saveHrefFor && (
                    <a
                        href={saveHrefFor(photo, index)}
                        download={`opeari-care-photo-${index + 1}.jpg`}
                        style={{
                            ...pillButton, textDecoration: 'none',
                            display: 'inline-flex', alignItems: 'center',
                            background: '#FFFAF5', color: '#1E6B4E',
                            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)',
                        }}
                    >
                        Save photo
                    </a>
                )}
                {photos.length > 1 && (
                    <button
                        type="button"
                        aria-label="Next photo"
                        onClick={() => onNavigate((index + 1) % photos.length)}
                        style={{ ...roundButton, fontSize: 15, width: 46, height: 46 }}
                    >
                        &rarr;
                    </button>
                )}
                <button
                    type="button"
                    onClick={onClose}
                    style={{ ...roundButton, fontSize: 13, padding: '12px 22px', borderRadius: 50 }}
                >
                    Close
                </button>
            </div>
        </div>
    );
}
