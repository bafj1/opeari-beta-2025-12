import type { BetaFeedbackCategory } from '../../lib/betaFeedback';

// The feedback draft, owned by whichever surface shows the form
// (the app-wide modal or the Settings panel) so closing or
// unmounting the form itself never loses the member's words.

export interface FeedbackDraft {
    category: BetaFeedbackCategory;
    message: string;
}

export function emptyFeedbackDraft(): FeedbackDraft {
    // 'bug' starts selected so the shortest path — type, send — is
    // never blocked on a classification; the other three are one
    // tap away and read in plain words.
    return { category: 'bug', message: '' };
}
