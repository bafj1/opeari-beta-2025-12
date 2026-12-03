import { useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useModalShell } from '../../hooks/useModalShell';
import type { ModalShellOptions } from '../../hooks/useModalShell';

// ── ModalShell (A11Y-F1) ───────────────────────────────────────
// One shared focus-management pattern for every modal surface in
// the app. Before this, no modal trapped focus, most never moved
// focus inside on open, and Escape closed almost none of them —
// a keyboard user tabbed through the (visually covered) page
// behind the dialog, and `aria-modal="true"` promised assistive
// tech the background was inert when it was not.
//
// The behavior lives in useModalShell (src/hooks/useModalShell.ts):
// while a surface is active it remembers the opener, moves focus
// into the dialog, traps Tab/Shift+Tab, closes on Escape when an
// onEscape handler is given (ConsentGate and ForcePasswordChange
// pass none — those gates must not be Escapable), and restores
// focus to the opener on close.
//
// Surfaces whose dialog element is a plain container use this
// <ModalShell> component; surfaces whose root element already
// carries bespoke props/handlers (ConsentGate, CareNeedForm,
// PhotoLightbox, the header drawer, the password gate) apply
// useModalShell directly with a ref.

export type { ModalShellOptions };

interface ModalShellProps extends ModalShellOptions {
    labelledBy?: string;
    label?: string;
    className?: string;
    style?: CSSProperties;
    children: ReactNode;
}

/** Dialog container with the shared focus behavior built in. */
export default function ModalShell({
    labelledBy,
    label,
    className,
    style,
    children,
    active,
    onEscape,
    initialFocus,
}: ModalShellProps) {
    const ref = useRef<HTMLDivElement>(null);
    useModalShell(ref, { active, onEscape, initialFocus });
    return (
        <div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            aria-label={label}
            tabIndex={initialFocus === 'container' ? -1 : undefined}
            className={className}
            style={style}
        >
            {children}
        </div>
    );
}
