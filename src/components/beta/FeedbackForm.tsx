import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { strings, useLang } from '../../lib/i18n';
import {
    BETA_FEEDBACK_MAX_MESSAGE_LENGTH,
    BetaFeedbackError,
    submitBetaFeedback,
} from '../../lib/betaFeedback';
import type { BetaFeedbackCategory } from '../../lib/betaFeedback';
import { emptyFeedbackDraft } from './feedbackDraft';
import type { FeedbackDraft } from './feedbackDraft';

// ── The one feedback form (2026-12-10) ───────────────────────────
// Shared by the Feedback button's modal and Settings, so a note is
// the same note wherever it starts: one category, one textarea, the
// sanitized page path added by the transport helper. The draft is
// owned by the caller, never by this component — closing the modal
// (Escape, backdrop, the close button) unmounts the form but keeps
// every word, and a refused or failed send keeps them too. Text is
// cleared only once the row is saved.
//
// No maxLength on the textarea on purpose: a long paste must meet a
// plain explanation, not silent truncation.

interface FeedbackFormProps {
    draft: FeedbackDraft;
    onDraftChange: (draft: FeedbackDraft) => void;
    /**
     * The page the note is about. The modal captures it when the
     * Feedback button is tapped, so a browser-back behind the modal
     * cannot re-attribute the note; Settings leaves it unset and
     * the current page is used.
     */
    pagePath?: string;
    /** Modal only: the success screen's Done button closes it. */
    onDone?: () => void;
    /** Lets the modal hold still while a send is in flight. */
    onBusyChange?: (busy: boolean) => void;
}

export default function FeedbackForm({
    draft,
    onDraftChange,
    pagePath,
    onDone,
    onBusyChange,
}: FeedbackFormProps) {
    const lang = useLang();
    const S = strings(lang).betaFeedback;
    const { pathname } = useLocation();
    // The modal can open over the Settings form, so every id here is
    // per-instance rather than a shared constant.
    const baseId = useId().replace(/[^A-Za-z0-9_-]/g, '');
    const messageId = `${baseId}-message`;
    const hintId = `${baseId}-hint`;
    const errorId = `${baseId}-error`;

    const [submitting, setSubmitting] = useState(false);
    const [succeeded, setSucceeded] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [messageInvalid, setMessageInvalid] = useState(false);
    // The ref is the double-submit guard: state alone can lag a
    // fast double tap or an Enter-plus-click.
    const submittingRef = useRef(false);
    const messageRef = useRef<HTMLTextAreaElement>(null);
    const successRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        // The success screen replaces the form, so focus moves to it
        // instead of falling back to the page behind the modal.
        if (succeeded) successRef.current?.focus({ preventScroll: true });
    }, [succeeded]);

    const categories: { value: BetaFeedbackCategory; label: string }[] = [
        { value: 'bug', label: S.categoryBug },
        { value: 'idea', label: S.categoryIdea },
        { value: 'something_felt_off', label: S.categorySomethingFeltOff },
        { value: 'thanks', label: S.categoryThanks },
    ];

    const trimmedLength = draft.message.trim().length;
    const numberFormat = new Intl.NumberFormat(lang === 'es' ? 'es' : 'en-US');

    const failValidation = (text: string) => {
        setError(text);
        setMessageInvalid(true);
        messageRef.current?.focus();
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (submittingRef.current) return;
        const message = draft.message.trim();
        if (!message) {
            failValidation(S.emptyError);
            return;
        }
        if (message.length > BETA_FEEDBACK_MAX_MESSAGE_LENGTH) {
            failValidation(S.tooLongError);
            return;
        }
        submittingRef.current = true;
        setSubmitting(true);
        onBusyChange?.(true);
        setError(null);
        setMessageInvalid(false);
        try {
            await submitBetaFeedback({
                category: draft.category,
                message,
                pagePath: pagePath ?? pathname,
                locale: lang,
            });
            // Saved. The notification email rides along behind this
            // (fire-and-forget in the transport helper) and can never
            // turn this success back into an error.
            onDraftChange(emptyFeedbackDraft());
            setSucceeded(true);
        } catch (err) {
            const code = err instanceof BetaFeedbackError ? err.code : 'unknown';
            setError(
                code === 'beta_feedback_rate_limited'
                    ? S.rateLimitedError
                    : code === 'beta_feedback_invalid'
                        ? S.invalidError
                        : code === 'beta_feedback_member_required'
                            ? S.memberRequiredError
                            : S.genericError,
            );
            setMessageInvalid(code === 'beta_feedback_invalid');
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
            onBusyChange?.(false);
        }
    };

    if (succeeded) {
        return (
            <div>
                <div
                    ref={successRef}
                    role="status"
                    tabIndex={-1}
                    className="text-center focus:outline-none"
                >
                    <img src="/icon.svg" alt="" className="mx-auto mb-3 h-11 w-11" />
                    <h3 className="font-display text-lg font-bold text-opeari-heading">
                        {S.successTitle}
                    </h3>
                    <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-opeari-text-secondary">
                        {S.successBody}
                    </p>
                </div>
                <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                    {onDone && (
                        <button
                            type="button"
                            onClick={onDone}
                            className="min-h-[44px] rounded-full bg-opeari-green px-7 py-3 font-display text-sm font-bold text-white shadow-button transition-colors hover:bg-opeari-green-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green"
                        >
                            {S.done}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setSucceeded(false)}
                        className="min-h-[44px] rounded-full border-2 border-opeari-mint bg-white px-7 py-3 font-display text-sm font-bold text-opeari-green transition-colors hover:bg-opeari-mint/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green"
                    >
                        {S.sendAnother}
                    </button>
                </div>
            </div>
        );
    }

    return (
        <form onSubmit={handleSubmit} noValidate>
            <fieldset>
                <legend className="text-sm font-bold text-opeari-heading">
                    {S.categoryLabel}
                </legend>
                <div className="mt-3 flex flex-wrap gap-2">
                    {categories.map((category) => {
                        const selected = draft.category === category.value;
                        return (
                            <label key={category.value} className="cursor-pointer">
                                <input
                                    type="radio"
                                    name={`${baseId}-category`}
                                    value={category.value}
                                    checked={selected}
                                    disabled={submitting}
                                    onChange={() =>
                                        onDraftChange({ ...draft, category: category.value })
                                    }
                                    className="peer sr-only"
                                />
                                <span
                                    className={`flex min-h-[44px] items-center rounded-full border-2 px-4 py-2 text-sm font-bold transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-opeari-green ${
                                        selected
                                            ? 'border-opeari-green bg-opeari-green text-white'
                                            : 'border-opeari-mint bg-white text-opeari-green hover:bg-opeari-mint/15'
                                    }`}
                                >
                                    {category.label}
                                </span>
                            </label>
                        );
                    })}
                </div>
            </fieldset>

            <div className="mt-5">
                <label
                    htmlFor={messageId}
                    className="text-sm font-bold text-opeari-heading"
                >
                    {S.messageLabel}
                </label>
                <textarea
                    ref={messageRef}
                    id={messageId}
                    value={draft.message}
                    rows={5}
                    disabled={submitting}
                    placeholder={S.messagePlaceholder}
                    aria-invalid={messageInvalid || undefined}
                    aria-describedby={error ? `${hintId} ${errorId}` : hintId}
                    onChange={(e) => {
                        onDraftChange({ ...draft, message: e.target.value });
                        if (error) {
                            setError(null);
                            setMessageInvalid(false);
                        }
                    }}
                    className="mt-2 w-full resize-y rounded-input border-[1.5px] border-opeari-text-secondary bg-white p-3.5 text-sm leading-relaxed text-opeari-text-body placeholder:text-opeari-text-secondary focus:border-opeari-green focus:outline-none focus:ring-[3px] focus:ring-opeari-green/15 disabled:opacity-70"
                />
                <div className="mt-2 flex items-start justify-between gap-4">
                    <p id={hintId} className="text-xs leading-relaxed text-opeari-text-secondary">
                        {S.messageHint}
                    </p>
                    <p
                        aria-hidden="true"
                        className={`shrink-0 text-xs ${
                            trimmedLength > BETA_FEEDBACK_MAX_MESSAGE_LENGTH
                                ? 'font-bold text-[#B3261E]'
                                : 'text-opeari-text-secondary'
                        }`}
                    >
                        {numberFormat.format(trimmedLength)} /{' '}
                        {numberFormat.format(BETA_FEEDBACK_MAX_MESSAGE_LENGTH)}
                    </p>
                </div>
            </div>

            {error && (
                <p
                    id={errorId}
                    role="alert"
                    className="mt-4 rounded-input bg-[#FBEAE8] px-4 py-3 text-sm leading-relaxed text-[#8C1D18]"
                >
                    {error}
                </p>
            )}

            <button
                type="submit"
                disabled={submitting}
                className="mt-5 min-h-[44px] w-full rounded-full bg-opeari-green px-7 py-3 font-display text-sm font-bold text-white shadow-button transition-colors hover:bg-opeari-green-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green disabled:cursor-wait disabled:opacity-70 sm:w-auto"
            >
                {submitting ? S.sending : S.send}
            </button>

            <p className="mt-4 text-xs leading-relaxed text-opeari-text-secondary">
                {S.urgentLine}
            </p>
        </form>
    );
}
