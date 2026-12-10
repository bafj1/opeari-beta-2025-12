import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquare, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { strings, useLang } from '../../lib/i18n';
import { acceptBetaAgreement, getBetaAgreement } from '../../lib/betaFeedback';
import ModalShell from '../common/ModalShell';
import FeedbackForm from './FeedbackForm';
import { emptyFeedbackDraft } from './feedbackDraft';
import type { FeedbackDraft } from './feedbackDraft';
import type { ConsentGateStatus } from '../auth/ConsentGate';

// ── Beta agreement + the Feedback button (2026-12-10) ────────────
// One component, mounted by AppLayout, with a strict sequence:
//
//   1. Consent first. Nothing here renders or even asks until the
//      ConsentGate reports 'current' — a member re-accepting the
//      Terms never meets a second gate stacked with the first.
//   2. A real, settled member. A narrow member read must find the
//      row, finished onboarding, and no password-change or deletion
//      gate waiting. (AuthContext already replaces the app for the
//      last two, but its checks fail open and race this one, so the
//      row is asked directly.) The dashboard walkthrough is
//      deliberately independent: it neither delays the agreement
//      nor hides the button.
//   3. The agreement. An RPC failure — an un-migrated database
//      included — hides the whole feature and leaves the app fully
//      usable. A member who has not accepted meets the blocking
//      beta welcome before normal use; a member who has carries
//      the Feedback pill on every app page.
//
// Settings and Profile ride AppLayout without RequireOnboarding-
// Complete, which is exactly why onboarding is checked here rather
// than assumed from the route.

type FeatureState = 'hidden' | 'needs_agreement' | 'accepted';

const BACKDROP_CLASS =
    'fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(21,90,62,0.48)] p-3 sm:p-6';
const CARD_CLASS =
    'max-h-[calc(100dvh-1.5rem)] w-full overflow-y-auto rounded-modal border border-opeari-mint bg-white p-6 shadow-[0_12px_40px_rgba(21,90,62,0.28)] focus:outline-none sm:p-7';

// Breada, 2026-12-10: let a few words stand out so members actually
// read them. Two phrases only — the ripening idea and where to
// send the note. The copy in i18n.ts is untouched:
// these are exact substrings of it, and a phrase that no longer matches
// simply renders as plain text rather than changing a word.
//
// The coral is a marker BEHIND the words, never the words themselves:
// #F8C3B3 as text on the white card is far too light to read. Bold
// deep green (#155a3e) on that coral is 5.25:1, and on the white card
// 8.19:1 — both clear WCAG AA for this text size.
type Emphasis = { phrase: string; marker?: boolean };

const AGREEMENT_EMPHASIS: Record<'en' | 'es', Emphasis[]> = {
    en: [
        { phrase: 'still ripening', marker: true },
        { phrase: 'feedback button anytime' },
    ],
    es: [
        { phrase: 'Todavía estamos madurando', marker: true },
        { phrase: 'botón de comentarios cuando quieras' },
    ],
};

function renderEmphasized(text: string, emphases: Emphasis[]) {
    const hits = emphases
        .map((e) => ({ ...e, at: text.indexOf(e.phrase) }))
        .filter((e) => e.at >= 0)
        .sort((a, b) => a.at - b.at);
    if (hits.length === 0) return text;
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const hit of hits) {
        if (hit.at < cursor) continue;
        if (hit.at > cursor) parts.push(text.slice(cursor, hit.at));
        parts.push(
            <strong
                key={hit.at}
                className={
                    hit.marker
                        ? 'rounded-[4px] bg-opeari-coral px-[3px] -mx-[2px] py-px font-bold text-opeari-green-dark'
                        : 'font-bold text-opeari-green-dark'
                }
            >
                {hit.phrase}
            </strong>,
        );
        cursor = hit.at + hit.phrase.length;
    }
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
}

export default function BetaFeedback({
    consentStatus,
}: {
    consentStatus: ConsentGateStatus;
}) {
    const { user, signOut } = useAuth();
    const { pathname } = useLocation();
    const lang = useLang();
    const S = strings(lang).betaFeedback;
    const [feature, setFeature] = useState<FeatureState>('hidden');
    const [accepting, setAccepting] = useState(false);
    const [agreementError, setAgreementError] = useState<string | null>(null);
    const [modalOpen, setModalOpen] = useState(false);
    const [modalPagePath, setModalPagePath] = useState(pathname);
    const [modalBusy, setModalBusy] = useState(false);
    // The draft lives here, above the modal, so Escape, the
    // backdrop, the close button, and moving around the app all
    // keep the member's words. It clears only on a saved note.
    const [draft, setDraft] = useState<FeedbackDraft>(emptyFeedbackDraft);
    const acceptingRef = useRef(false);

    const userId = user?.id;
    const metadataOnboardingComplete = user?.user_metadata?.onboarding_complete;

    useEffect(() => {
        if (consentStatus !== 'current' || !userId) {
            setFeature('hidden');
            setModalOpen(false);
            return;
        }
        let cancelled = false;
        setFeature('hidden');
        (async () => {
            try {
                const { data: member, error } = await supabase
                    .from('members')
                    .select(
                        'id, role, roles, onboarding_complete, must_change_password, deletion_requested_at',
                    )
                    .eq('id', userId)
                    .maybeSingle();
                if (cancelled) return;
                if (error || !member) return;
                // The exact RequireOnboardingComplete rule: auth
                // metadata first (the onboarding source of truth),
                // the member row as fallback, and only a real true
                // or the string 'true' counts as finished.
                const raw = metadataOnboardingComplete ?? member.onboarding_complete;
                const isComplete = raw === true || raw === 'true';
                if (
                    !isComplete ||
                    member.must_change_password ||
                    member.deletion_requested_at
                ) {
                    return;
                }
                const accepted = await getBetaAgreement();
                if (cancelled) return;
                setFeature(accepted ? 'accepted' : 'needs_agreement');
            } catch {
                // Un-migrated, unreachable, or refused: no agreement,
                // no button, no broken app. The next sign-in asks
                // again.
                if (!cancelled) setFeature('hidden');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [consentStatus, userId, metadataOnboardingComplete]);

    const handleAccept = async () => {
        if (acceptingRef.current) return;
        acceptingRef.current = true;
        setAccepting(true);
        setAgreementError(null);
        try {
            await acceptBetaAgreement();
            setFeature('accepted');
        } catch {
            // The member is positively known to owe this answer, so
            // the card stays with a plain error and the same button
            // as the retry — plus sign-out and support, never a
            // dead end.
            setAgreementError(S.agreementError);
        } finally {
            acceptingRef.current = false;
            setAccepting(false);
        }
    };

    const closeModal = () => {
        // A send in flight holds the modal still for its moment;
        // every other close keeps the draft exactly as written.
        if (!modalBusy) setModalOpen(false);
    };

    if (feature === 'hidden') return null;

    if (feature === 'needs_agreement') {
        return (
            <div className={BACKDROP_CLASS}>
                {/* No onEscape and no backdrop close: this is a gate,
                    and its ways out are the buttons on the card. */}
                <ModalShell
                    labelledBy="beta-agreement-title"
                    initialFocus="container"
                    className={`${CARD_CLASS} max-w-[440px]`}
                >
                    <img src="/icon.svg" alt="" className="mx-auto mb-4 h-14 w-14" />
                    <h1
                        id="beta-agreement-title"
                        className="text-center font-display text-xl font-bold leading-snug text-opeari-heading"
                    >
                        {S.agreementTitle}
                    </h1>
                    <p className="mt-4 text-sm leading-relaxed text-opeari-text-secondary">
                        {renderEmphasized(S.agreementBody1, AGREEMENT_EMPHASIS[lang])}
                    </p>
                    <p className="mt-3 text-sm leading-relaxed text-opeari-text-secondary">
                        {renderEmphasized(S.agreementBody2, AGREEMENT_EMPHASIS[lang])}
                    </p>
                    <p className="mt-3 text-sm leading-relaxed text-opeari-text-secondary">
                        {renderEmphasized(S.agreementBody3, AGREEMENT_EMPHASIS[lang])}
                    </p>
                    <p className="mt-3 text-sm leading-relaxed text-opeari-text-secondary">
                        {S.agreementClosing}
                    </p>

                    {agreementError && (
                        <p
                            role="alert"
                            className="mt-4 rounded-input bg-[#FBEAE8] px-4 py-3 text-sm leading-relaxed text-[#8C1D18]"
                        >
                            {agreementError}
                        </p>
                    )}

                    <button
                        type="button"
                        onClick={handleAccept}
                        disabled={accepting}
                        className="mt-6 min-h-[48px] w-full rounded-full bg-opeari-green px-6 py-3 font-display text-sm font-bold leading-snug text-white shadow-button transition-colors hover:bg-opeari-green-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green disabled:cursor-wait disabled:opacity-70"
                    >
                        {accepting ? S.agreementSaving : S.agreementAccept}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            void signOut();
                        }}
                        disabled={accepting}
                        className="mt-4 min-h-[44px] w-full rounded-full border-2 border-opeari-mint bg-white px-6 py-2.5 font-display text-sm font-bold text-opeari-green transition-colors hover:bg-opeari-mint/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green disabled:opacity-70"
                    >
                        {S.signOut}
                    </button>
                    {/* The overlay covers every app route, so the card
                        itself carries the support path. */}
                    <p className="mt-2 flex flex-wrap items-center justify-center gap-x-1.5 text-center text-[13px] text-opeari-text-secondary">
                        <span>{S.help}</span>
                        <a
                            href="mailto:support@opeari.com"
                            className="inline-flex min-h-[44px] items-center font-bold text-opeari-green underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green"
                        >
                            support@opeari.com
                        </a>
                    </p>
                </ModalShell>
            </div>
        );
    }

    return (
        <>
            {/* The pill stays mounted while the modal is open so the
                modal shell can hand focus back to it on close.
                Bottom-left, clear of the header (z-50) and the
                modal (z-60), lifted by the safe-area inset on
                phones with a home indicator. */}
            <button
                type="button"
                onClick={() => {
                    setModalPagePath(pathname);
                    setModalOpen(true);
                }}
                style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
                className="fixed left-4 z-40 flex min-h-[44px] items-center gap-2 rounded-full bg-opeari-green px-5 py-2.5 font-display text-sm font-bold text-white shadow-[0_6px_20px_rgba(21,90,62,0.35)] transition-colors hover:bg-opeari-green-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green"
            >
                <MessageSquare aria-hidden="true" className="h-[18px] w-[18px]" />
                {S.pill}
            </button>

            {modalOpen && (
                <div
                    className={BACKDROP_CLASS}
                    onClick={(e) => {
                        if (e.target === e.currentTarget) closeModal();
                    }}
                >
                    <ModalShell
                        labelledBy="beta-feedback-title"
                        initialFocus="container"
                        onEscape={closeModal}
                        className={`${CARD_CLASS} max-w-[520px]`}
                    >
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h2
                                    id="beta-feedback-title"
                                    className="font-display text-xl font-bold leading-snug text-opeari-heading"
                                >
                                    {S.modalTitle}
                                </h2>
                                <p className="mt-2 text-sm leading-relaxed text-opeari-text-secondary">
                                    {S.modalIntro}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={closeModal}
                                disabled={modalBusy}
                                aria-label={S.close}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-opeari-green transition-colors hover:bg-opeari-mint/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green disabled:opacity-50"
                            >
                                <X aria-hidden="true" className="h-5 w-5" />
                            </button>
                        </div>
                        <div className="mt-5">
                            <FeedbackForm
                                draft={draft}
                                onDraftChange={setDraft}
                                pagePath={modalPagePath}
                                onDone={closeModal}
                                onBusyChange={setModalBusy}
                            />
                        </div>
                    </ModalShell>
                </div>
            )}
        </>
    );
}
