import { useState } from 'react';
import { strings, useLang } from '../../lib/i18n';
import FeedbackForm from '../beta/FeedbackForm';
import { emptyFeedbackDraft } from '../beta/feedbackDraft';
import type { FeedbackDraft } from '../beta/feedbackDraft';

// Settings → Feedback (2026-12-10). This panel used to be a mailto
// button and a decorative list; it now carries the same form as the
// Feedback button inside the app, in the member's language, so a
// note started here is stored and read exactly like one started
// anywhere else. The support address stays underneath as the
// fallback — for a member who prefers email, and for the day the
// form itself is the thing that wobbles.
//
// The draft lives in the panel: it survives a refused or failed
// send. Leaving Settings altogether does not keep it — the
// app-wide Feedback button is the surface that carries a draft
// around.
//
// INTENTIONAL EXCEPTION (decided 2026-12-10): this panel renders
// unconditionally — no beta-agreement or onboarding gate, unlike
// the app-wide pill — and submit_beta_feedback likewise requires
// only a members row (plus its rate limit). Onboarding problems
// are exactly what beta feedback should capture, so this door
// stays open before that sequence. Not a sequencing bug.

export default function FeedbackPanel() {
    const lang = useLang();
    const S = strings(lang).betaFeedback;
    const [draft, setDraft] = useState<FeedbackDraft>(emptyFeedbackDraft);

    return (
        <div className="max-w-[640px]">
            <div className="rounded-card border border-opeari-mint/30 bg-white p-6">
                <h3 className="font-display text-lg font-bold text-opeari-heading">
                    {S.settingsTitle}
                </h3>
                <p className="mb-5 mt-1 text-[13px] leading-relaxed text-opeari-text-secondary">
                    {S.settingsBody}
                </p>

                <FeedbackForm draft={draft} onDraftChange={setDraft} />

                <p className="mt-5 flex flex-wrap items-center gap-x-1.5 border-t border-opeari-mint/30 pt-3 text-[13px] text-opeari-text-secondary">
                    <span>{S.supportFallback}</span>
                    <a
                        href="mailto:support@opeari.com?subject=Opeari%20Feedback"
                        className="inline-flex min-h-[44px] items-center font-bold text-opeari-green underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-opeari-green"
                    >
                        support@opeari.com
                    </a>
                </p>
            </div>
        </div>
    );
}
