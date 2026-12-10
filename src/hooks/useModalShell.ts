import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

// useModalShell — the shared modal focus behavior (A11Y-F1).
// See src/components/common/ModalShell.tsx for the full story.

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'textarea:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface ModalShellOptions {
    /** Set false while the surface is mounted but closed (e.g. the header drawer). Default true. */
    active?: boolean;
    /** Escape handler. Omit for gates that must not close on Escape.
     * Return false to decline the key: the event is then left alone
     * (not prevented, not stopped) so an inner control's own Escape
     * handler can run — e.g. MessageModal's edit field, where Escape
     * exits editing instead of closing. Any other return (including
     * undefined) means the key was consumed and is stopped here. */
    onEscape?: () => boolean | void;
    /** 'first' = first focusable element (default), 'container' = the dialog element itself, 'none' = leave focus management to the surface (autoFocus fields). */
    initialFocus?: 'first' | 'container' | 'none';
}

export function useModalShell<T extends HTMLElement>(
    ref: RefObject<T | null>,
    options: ModalShellOptions = {},
) {
    const optionsRef = useRef(options);
    // Keep the latest options in a ref (synced in an effect, per
    // the hooks lint) so inline onEscape closures don't re-run
    // the trap effect on every render.
    useEffect(() => {
        optionsRef.current = options;
    });
    const active = options.active !== false;

    useEffect(() => {
        if (!active) return;
        const dialog = ref.current;
        if (!dialog) return;
        // A surface can be mounted but not displayed (the header's
        // mobile drawer shares its open state with the desktop
        // profile menu and is display:none on wide screens) — a
        // hidden dialog must never trap or steal focus.
        if (dialog.getClientRects().length === 0) return;

        const opener = document.activeElement as HTMLElement | null;

        const mode = optionsRef.current.initialFocus ?? 'first';
        if (mode === 'container') {
            dialog.focus({ preventScroll: true });
        } else if (mode === 'first') {
            const first = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
            (first ?? dialog).focus({ preventScroll: true });
        }

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                const onEscape = optionsRef.current.onEscape;
                if (onEscape) {
                    // Ask the surface first: if it declines the key
                    // (returns false), do not prevent or stop the
                    // event — an inner handler may still need it.
                    const consumed = onEscape();
                    if (consumed !== false) {
                        e.preventDefault();
                        e.stopPropagation();
                    }
                }
                return;
            }
            if (e.key !== 'Tab') return;
            const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
                .filter(el => el.getClientRects().length > 0);
            if (items.length === 0) {
                e.preventDefault();
                dialog.focus({ preventScroll: true });
                return;
            }
            const firstEl = items[0];
            const lastEl = items[items.length - 1];
            if (!dialog.contains(document.activeElement)) {
                e.preventDefault();
                firstEl.focus({ preventScroll: true });
            } else if (document.activeElement === dialog) {
                // Initial focus can be the container itself
                // ('container' mode). contains() is true for it and
                // it is neither first nor last focusable, so without
                // this branch a first Shift+Tab would leak to the
                // page behind the modal. Treat the container as
                // sitting just before the first focusable:
                // Shift+Tab wraps to the last, Tab goes to the first
                // (which native order would also do, made explicit).
                e.preventDefault();
                (e.shiftKey ? lastEl : firstEl).focus({ preventScroll: true });
            } else if (e.shiftKey && document.activeElement === firstEl) {
                e.preventDefault();
                lastEl.focus({ preventScroll: true });
            } else if (!e.shiftKey && document.activeElement === lastEl) {
                e.preventDefault();
                firstEl.focus({ preventScroll: true });
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            if (opener && opener !== document.body && document.contains(opener)) {
                opener.focus({ preventScroll: true });
            }
        };
    }, [active, ref]);
}

