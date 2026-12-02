import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import type { Lang } from './sitHelpers';

export type { Lang };

// ── Build #9: the Spanish MVP pack ────────────────────────────────
// NOT full localization. A member's preferred language (Settings →
// members.preferred_language, migration 20261201001100) drives the
// sitter-critical surfaces only: caregiver home, job detail, care
// page essentials, auth essentials (sign-in, pending screen), and
// the transactional emails (server-side, same preference). Parent
// surfaces and marketing stay English in the MVP — Settings says so
// plainly.
//
// Spanish copy rules (frozen here, one dictionary):
//   - Neutral Latin American Spanish, tú form.
//   - Brand terms stay: Opeari, My Village.
//   - Care events are "cuidado" — never a calque of the English
//     booking word.
//   - SAFETY strings (allergy labels, the 911 line, emergency
//     contact labels) live in this dictionary and the care-page
//     section below and are changed deliberately, never ad hoc.
//     A family's own free-text notes are NEVER translated — only
//     the structured labels around them render in Spanish.
//   - Written in-house; flagged for a native-speaker review pass
//     before Spanish-first sitters rely on the safety copy.

const LANG_HINT_KEY = 'opeari_lang_hint';
export const LANG_CHANGED_EVENT = 'opeari-lang-changed';

export function getLangHint(): Lang {
    try {
        return window.localStorage.getItem(LANG_HINT_KEY) === 'es' ? 'es' : 'en';
    } catch {
        return 'en';
    }
}

export function setLangHint(lang: Lang): void {
    try {
        window.localStorage.setItem(LANG_HINT_KEY, lang);
    } catch { /* private mode — the in-memory state still applies */ }
    try {
        window.dispatchEvent(new CustomEvent(LANG_CHANGED_EVENT, { detail: lang }));
    } catch { /* older webviews */ }
}

// The signed-in member's language. Resolution order: the member
// row's stored preference (fetched by its own guarded query — the
// column may not exist on an un-migrated database, and a failed
// read must never break a page) → the device hint (set by the
// Settings picker, the sign-in toggle, or the pending screen) →
// English. Signed-out surfaces (sign-in, pending) use the hint via
// useLangHint. The auth session is read from supabase directly so
// this module never imports the auth context (which renders the
// pending screen from these same strings).
export function useLang(): Lang {
    const [lang, setLang] = useState<Lang>(() => getLangHint());
    const [userId, setUserId] = useState<string | null>(null);

    useEffect(() => {
        const onChange = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail === 'es' || detail === 'en') setLang(detail);
        };
        window.addEventListener(LANG_CHANGED_EVENT, onChange);
        return () => window.removeEventListener(LANG_CHANGED_EVENT, onChange);
    }, []);

    useEffect(() => {
        let cancelled = false;
        supabase.auth.getUser().then(({ data }) => {
            if (!cancelled) setUserId(data.user?.id ?? null);
        });
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
            setUserId(session?.user?.id ?? null);
        });
        return () => { cancelled = true; subscription.unsubscribe(); };
    }, []);

    useEffect(() => {
        if (!userId) return;
        let cancelled = false;
        (async () => {
            const { data, error } = await supabase
                .from('members')
                .select('preferred_language')
                .eq('auth_user_id', userId)
                .maybeSingle();
            if (cancelled || error || !data) return;
            const stored = (data as { preferred_language?: string | null }).preferred_language;
            if (stored === 'es' || stored === 'en') {
                setLang(stored);
                try { window.localStorage.setItem(LANG_HINT_KEY, stored); } catch { /* ignore */ }
            }
        })();
        return () => { cancelled = true; };
    }, [userId]);

    return lang;
}

// Hint-only language for surfaces with no member row yet (sign-in,
// the pending-approval screen).
export function useLangHint(): [Lang, (l: Lang) => void] {
    const [lang, setLangState] = useState<Lang>(() => getLangHint());
    const setLang = (l: Lang) => {
        setLangState(l);
        setLangHint(l);
    };
    return [lang, setLang];
}

// ── The dictionaries ──────────────────────────────────────────────
// English is the type source; Spanish must carry every key.

const EN = {
    settings: {
        languageTitle: 'Language',
        preferredLanguage: 'Preferred language',
        languageNote: "Caregiver screens, your care-day pages, and Opeari's emails to you — in your language. More of Opeari in Spanish is coming; for now, some pages are still in English.",
        languageGuideLink: 'Read how Opeari works in Spanish',
        english: 'English',
        espanol: 'Español',
        saving: 'Saving…',
        saved: 'Saved',
        saveFailed: "Couldn't save — please try again.",
    },
    login: {
        welcomeBack: 'Welcome back',
        tagline: 'Coordinate care with the sitters and families you already trust.',
        bulletConfirm: 'Confirm care in a few taps',
        bulletFollow: 'Follow the day with updates and photos',
        bulletSummary: 'A summary after every care session',
        signIn: 'Sign in',
        signInSub: 'Enter your details to access your account',
        email: 'Email address',
        password: 'Password',
        passwordPlaceholder: 'Enter your password',
        rememberMe: 'Remember me',
        forgot: 'Forgot your password?',
        signingIn: 'Signing in...',
        invalidError: 'Invalid email or password',
        notConfirmedError: 'Please check your email to confirm your account',
        genericError: 'Something went wrong. Please try again.',
        joinWaitlist: 'Join Waitlist',
        noInvite: "Don't have an invite code?",
        joinTheWaitlist: 'Join the Waitlist',
        resetTitle: 'Forgot your password?',
        resetBody: "We'll email a temporary password to that address. You can change it in Settings once you're in.",
        resetSentTitle: 'Request received',
        resetSentBody: 'If an account matches that email, a temporary password is on its way to it.',
        resetError: "We couldn't take your request just now. Please try again, or email support@opeari.com and we'll reset it for you.",
        resetButton: 'Email me a temporary password',
        resetSending: 'Sending request...',
        backToSignIn: 'Back to sign in',
    },
    pending: {
        title: 'Your account is awaiting approval',
        body1: 'Opeari is a small, personal community, and we review every new member personally before accounts open. Yours is in the queue.',
        body2Before: 'There is nothing else you need to do — we will email you at',
        body2After: 'as soon as you are approved, with everything you need to sign in.',
        signOut: 'Sign out',
    },
    caregiverHome: {
        greeting: 'Welcome back',
        upcomingJobs: 'Upcoming jobs',
        requestsForYou: 'Requests for you',
        newRequests: 'New requests',
        newRequest: 'New request',
        sentYouRequest: 'sent you a request',
        careFor: 'Care for',
        seeFullJob: 'See the full job',
        accept: 'Accept',
        decline: 'Decline',
        confirmedCareSuffix: 'your confirmed care',
        yourCareSuffix: 'your care',
        viewCareDetails: 'View care details',
        addToCalendar: 'Add to calendar',
        confirmed: 'Confirmed',
        emptyJobs: 'When a family confirms care with you, it lives here — the brief, the updates, the summary.',
    },
    jobDetail: {
        backHome: 'Back to home',
        loading: 'Loading the job…',
        notFound: 'This job could not be found.',
        family: 'Family',
        aFamily: 'A family',
        children: 'Children',
        date: 'Date',
        time: 'Time',
        neighborhood: 'Neighborhood',
        distance: 'Distance',
        rate: 'Rate',
        total: 'Total',
        totalPerSession: 'Total per session',
        rateOf: "'s rate",
        notesFromFamily: 'Notes from the family',
        mothersHelper: "Mother's helper",
        newRequest: 'New request',
        message: 'Message',
        messageTheFamily: 'Message the family',
        unlockPreview: 'The family sees your interest and chooses who to send the full request to. The address and home details unlock on the care page once you accept.',
        unlockAccepted: 'The address and home details are on the care page.',
        unlockOnAccept: 'The address and home details are shared on the care page once you accept.',
        filledNote: 'This need has been filled — care was booked and completed.',
        yourRequest: 'This is your request.',
        manageInCareNeeds: 'Manage it in Care Needs',
        declinedNote: 'You declined this one. If that changes, the family can send it again.',
        confirmed: 'Confirmed',
        viewCareDetails: 'View care details',
        proposedWaitingBefore: 'You proposed',
        proposedWaitingAfter: '— waiting for the family to confirm. Once they do, you can accept here at that rate.',
        proposalDeclined: "The family didn't confirm that rate. You can propose a different one, or decline the request.",
        openRateIntro: 'This family left the rate open. Propose yours — they confirm it before anything is booked.',
        proposedRateLabel: 'Your proposed rate per hour',
        proposeRate: 'Propose rate',
        acceptAt: 'Accept at',
        accept: 'Accept',
        decline: 'Decline',
        interestSent: 'Interest sent',
        imInterested: "I'm interested",
    },
    careBrief: {
        allergies: 'Allergies',
        allergySuffix: 'allergy',
        noKnownAllergies: 'No known allergies',
        nap: 'Nap',
        leavingHouse: 'Leaving the house',
        favoriteFoods: 'Favorite foods',
        routines: 'Routines',
        bedtime: 'Bedtime',
        weight: 'Weight',
        goodToKnow: 'Good to know',
        about: 'About',
        childFallback: 'Child',
        // Structured allergies (2026-12-01): labels around the
        // family's own safe/avoid words — the words themselves are
        // free text and never translated.
        severityMild: 'Mild',
        severityModerate: 'Moderate',
        severitySevere: 'Severe',
        avoidLabel: 'Avoid',
        safeLabel: 'Safe',
        pediatrician: 'Pediatrician',
        medication: 'Medication',
        feeding: 'Feeding',
        feedingBreastMilk: 'Breast milk',
        feedingFormula: 'Formula',
        feedingWholeMilk: 'Whole milk',
        feedingOther: 'Other',
    },
    // The family's allergy plan (item 12, fix pass): Opeari does
    // NOT author medical guidance. The panel shows the parents'
    // own watch-for / do-this words, attributed to the family,
    // plus the medication location and one generic platform line
    // (the emergency footer). The family's plan TEXT is free text
    // and is never translated — only these labels are.
    fare: {
        titlePrefix: 'Allergy plan from',
        titleSuffix: "'s family",
        watchFor: 'Watch for',
        doThis: 'What to do',
        epipenLabel: 'EpiPen',
        medicationLabel: 'Medication',
        emergencyLine: 'In an emergency, call 911.',
        noPlanFamily: 'Add your allergy plan so your sitter knows exactly what to do.',
        noPlanSitter: 'The family has not added their allergy plan yet — ask them for it before care starts.',
        addPlan: 'Add the plan in Settings',
    },
    // Canonical allergen list picks (the KidsPanel list). In
    // Spanish these render translated; a family's own free-text
    // allergen is NOT a key here and always renders verbatim.
    allergens: {
        'Peanuts': 'Peanuts',
        'Tree Nuts': 'Tree nuts',
        'Dairy': 'Dairy',
        'Eggs': 'Eggs',
        'Wheat/Gluten': 'Wheat/gluten',
        'Soy': 'Soy',
        'Fish': 'Fish',
        'Shellfish': 'Shellfish',
        'Sesame': 'Sesame',
        'Strawberries': 'Strawberries',
        'Latex': 'Latex',
        'Bee Stings': 'Bee stings',
        'Medications': 'Medications',
    } as Record<string, string>,
    carePage: {
        pageTitle: 'Care Details',
        backHome: 'Back to home',
        forPrefix: 'For',
        agreedRate: 'Agreed rate',
        rateOf: "'s rate",
        arrivedAt: 'Arrived',
        confirmArrival: 'Confirm arrival',
        arrivalOpensBefore: 'Arrival opens at',
        arrivalOpensAfter: '— 10 minutes before the start.',
        endCare: 'End care',
        addToCalendar: 'Add to calendar',
        cancelledTitle: 'This care was cancelled',
        cancelledBy: 'Cancelled by',
        yourNote: 'Your note',
        theirNote: 'Their note',
        noShowNoted: 'No-show noted',
        noShowTail: "It stays on this booking's record.",
        callParent: 'Call parent',
        callSitter: 'Call sitter',
        messageParent: 'Message parent',
        messageSitter: 'Message sitter',
        callEmergencyBefore: 'Call',
        callEmergencyAfter: '(emergency contact)',
        sharing: 'Sharing...',
        numberSharedStop: 'Your number is shared for today — tap to stop',
        shareMyNumber: 'Share my number for today',
        addPhoneNote: 'Add your phone number in Settings to share it on a care day.',
        emergency911: 'In an emergency, call 911 first — then the parents.',
        numberVisibleBefore: 'Your number is visible to',
        numberVisibleAfter: 'until the end of today.',
        sharedNumberBefore: 'shared their number with',
        sharedNumberAfter: 'for today.',
        youAreEmergencyContact: "You're an emergency contact for this care — your sitter can reach you from this page.",
        theFamily: 'the family',
        yourSitter: 'your sitter',
        careUpdates: 'Care updates',
        noUpdatesCancelled: 'No updates were posted for this care.',
        noUpdatesCaregiver: 'No updates yet. Post the first one above.',
        noUpdatesFamilyBefore: 'No updates yet —',
        noUpdatesFamilyAfter: 'will post here during the day.',
        yourSitterFallback: 'your sitter',
        edited: 'Edited',
        loggedLater: 'logged later',
        edit: 'Edit',
        save: 'Save',
        saving: 'Saving…',
        cancel: 'Cancel',
        timeLabel: 'Time',
        needsAttentionNow: 'Needs attention now',
        urgentOn: 'Urgent: this emails the parents the moment you post.',
        urgentOff: 'For illness, injury, or a problem at the house — emails the parents right away.',
        oneTapNote: 'One tap — or add a note below.',
        writeUpdateAria: 'Write an update for the family',
        urgentPlaceholder: 'What needs attention? The parents are emailed as soon as you post…',
        photoCaptionPlaceholder: 'Add a caption for the photo (optional)…',
        writePlaceholder: 'Write an update for the family…',
        timeAria: "Time this happened (leave blank for now)",
        leaveBlankNote: "Leave blank for now — set it if you're logging something from earlier.",
        choosePhoto: 'Choose a photo',
        chooseDifferentPhoto: 'Choose a different photo',
        photoSharedSuffix: '— shared with the family when you post.',
        photosPrivate: 'Photos are private to this care session — only you and the family can see them.',
        sendUrgent: 'Send urgent update',
        postUpdate: 'Post update',
        arrivalNudge: "You've posted updates, but arrival isn't confirmed yet — tap below so the family knows you're here.",
        gentleBanner: 'Everything okay? A quick update reassures the family.',
        careDetails: 'Care details',
        goodToKnow: 'Good to know',
        playIdeas: 'Play ideas',
        emergency: 'Emergency',
        endCareTitle: 'End care',
        howDidItGo: 'How did it go?',
        summaryLabel: "The summary — written from today's updates. Edit anything before you share it.",
        summaryPlaceholder: 'As you post updates — meals, naps, activities — the summary writes itself here.',
        anythingElse: 'Anything else (optional)',
        extraPlaceholder: "A note for the family that isn't in the updates…",
        emptyFeedNote: 'No updates were logged today — add a quick note about the day above, or end care without one.',
        endCareAnyway: 'End care anyway',
        shareSummaryEnd: 'Share summary & end care',
        kindMeal: 'Meal',
        kindNap: 'Nap',
        kindActivity: 'Activity',
        kindDiaper: 'Diaper',
        kindPhoto: 'Photo',
        kindNote: 'Note',
        kindArrival: 'Arrival',
        kindSummary: 'Summary',
        diaperWet: 'Wet',
        diaperDry: 'Dry',
        diaperBm: 'BM',
        moodGreat: 'Great',
        moodGood: 'Good',
        moodTired: 'Tired',
        moodTough: 'A little tough',
        summaryArrived: 'Arrived at',
        summaryNeededAttention: 'Needed attention',
        summaryMeals: 'Meals',
        summaryNap: 'Nap',
        summaryWhatWeDid: 'What we did',
        summaryDiaper: 'Diaper',
        summaryNotes: 'Notes',
        summaryPhotos: 'photos shared',
        summaryPhotoOne: 'photo shared',
        arrivedBody: 'Arrived.',
        packetArrival: 'Arrival & getting in',
        packetWifi: 'WiFi & codes',
        packetHouse: 'Around the house',
        packetOutings: 'Places the family is happy for you to go',
        // Home-awareness checklist lines (walkthrough build): the
        // family's own flags, as plain awareness lines — never
        // warnings, never phrased as the home being a problem.
        stairsLine: 'Stairs inside the home',
        steepLine: 'Steep hill or driveway',
        balconyLine: 'Balcony or deck',
        poolLine: 'Pool or hot tub at home',
        codesHidden: 'Hidden now that care has ended.',
        show: 'Show',
        childrenPrefix: 'Children',
        childDetailsFallback: 'Child details are in the family profile.',
        shareFailed: 'Sharing did not go through — please try again.',
        familyWord: 'Family',
        sitterWord: 'Sitter',
        youWord: 'You',
        yourSitterWord: 'Your sitter',
        theFamilyWord: 'The family',
        someoneWord: 'Someone on this care',
        // Round 6: the pinned live strip's 911 action (the Call /
        // Message labels reuse callParent / messageParent above).
        call911: 'Call 911',
        // Round 6 (fix 9): the end-of-care MOOD step gets its own
        // heading — howDidItGo above now belongs to the reflection
        // alone, and the two never share words again.
        endCareMoodLabel: 'How did the day go?',
        // Round 6 (fix 3): reflections — no stars. An optional
        // private note (blind, as before) plus the one-tap "again"
        // answer, visible only to the two parties and the Opeari
        // team, never aggregated, never on a profile.
        yourReflection: 'Your reflection',
        theirReflectionBefore: '',
        theirReflectionAfter: "'s reflection",
        reflectionPlaceholder: 'Anything to note for next time — what worked, what to know…',
        againQuestionSitter: 'Would you care for this family again?',
        againQuestionFamilyBefore: 'Would you book',
        againQuestionFamilyAfter: 'again?',
        againYes: 'Yes',
        againIfNeeded: 'If needed',
        againNo: 'No',
        saveReflection: 'Save reflection',
        reflectionPrivateBefore: 'Private between you and',
        reflectionPrivateAfter: "— it appears in your History. You'll see theirs once you've both shared, or after 24 hours.",
        otherSharedSuffix: "has shared their reflection — it appears here once you've shared yours, or after 24 hours.",
        // Batch 2: feedback tags in the reflection — what went
        // well, tapped, never typed. Positive only, by design: a
        // concern has private doors (Tell Opeari, the operator
        // flag), never a chip. The two sets are different because
        // the two sides notice different things.
        tagsPrompt: 'What went well?',
        tagOnTime: 'On time',
        tagGreatUpdates: 'Great updates',
        tagFollowedPlan: 'Followed the care plan',
        tagWarmWithKids: 'Warm with the kids',
        tagCalmUnderPressure: 'Calm under pressure',
        tagLeftTidy: 'Left things tidy',
        tagClearInstructions: 'Clear instructions',
        tagHomeAsDescribed: 'Home as described',
        tagHomeOnTime: 'Home on time',
        tagPaidPromptly: 'Paid promptly',
        tagEasyToReach: 'Easy to reach',
        // Batch 2: one-tap rebook on the completed care page —
        // same children and details, a fresh date and time.
        bookAgainBefore: 'Book',
        bookAgainAfter: 'again',
        bookAgainSub: 'Same children and care details as last time — you just pick the new date and time.',
        // Round 6 (fix 7): the demoted Manage row — quiet text
        // links at the very bottom, and the panels they open. Red
        // lives only inside the cancel panel, as before.
        shareCareAccess: 'Share care access',
        cancelThisCare: 'Cancel this care',
        noteNoShow: 'Note a no-show',
        noting: 'Noting…',
        contactOpeari: 'Contact Opeari',
        cancelTitle: 'Cancel this care?',
        cancelToldAfter: 'is told right away. The booking stays on record as cancelled — nothing is deleted.',
        cancelEmailBefore: 'The email to',
        cancelEmailAfter: 'includes your phone number, so they can reach you about the change.',
        cancelNoteAriaBefore: 'A note for',
        cancelNoteAriaAfter: '(optional)',
        cancelNotePlaceholderAfter: '(optional)…',
        cancelConfirm: 'Yes, cancel this care',
        cancelling: 'Cancelling…',
        keepCare: 'Keep this care',
        noShowBodyBefore: 'This care was scheduled to start at',
        noShowBodyMiddle: ', and arrival was never confirmed. If',
        noShowBodyMiddle2: 'did not show up, you can note that here —',
        noShowBodyAfter: "is told, and it stays on this booking's record.",
        noShowPlannedTime: 'the planned time',
        // Round 6 (fix 4): Tell Opeari — the sitter's private line
        // to the Opeari team. The family never sees any of this:
        // not the note, not the flag, not that it exists.
        tellOpeariTitleBefore: 'Tell Opeari — private.',
        tellOpeariTitleAfter: 'never sees this.',
        tellOpeariIntro: 'Anything about this care you want the Opeari team to know. Only the Opeari team reads it.',
        reportFine: 'Went fine',
        reportOff: 'Something felt off',
        reportUnsafe: 'I felt unsafe',
        reportHousePayment: 'A problem with the house or payment',
        reportOther: 'Other',
        reportNotePlaceholder: 'Tell us what happened (optional)…',
        reportSupportToggle: 'I need support from Opeari',
        reportSupportNote: "We'll reach out to you directly — the family won't be told.",
        reportSend: 'Send to Opeari',
        reportSending: 'Sending…',
        reportSent: 'Thank you — the Opeari team has it. We read every note.',
        reportSentSupport: "Thank you — the Opeari team has it, and we'll be in touch with you soon.",
        reportAlreadySent: 'You already told the Opeari team about this care — thank you.',
        reportAlreadySupport: 'You asked for support — the Opeari team will be in touch with you directly.',
        reportFailed: 'That could not be sent. Please try again.',
        contactTitle: 'Contact Opeari — private',
        contactIntro: "For anything about this booking you'd rather tell us than the family. Only the Opeari team reads it, and the family never sees it.",
    },
    // Round 6 (fix 8, Q5): the search opt-in — asked once, in the
    // sitter's own flow, as a real choice. Discovery defaults OFF;
    // Settings stays the control of record for the flag itself.
    searchOptIn: {
        checklistLabel: 'Appear in search — let families nearby find you',
        explainer: 'Families see your first name and last initial, your neighborhood, and your rate — never your address or contact details. You can turn this off anytime in Settings.',
        yesShowMe: 'Yes, show me',
        notNow: 'Not now',
        cardTitle: "You're approved — want nearby families to find you?",
        shownNote: "You're appearing in search. You can turn this off anytime in Settings.",
        failedNote: 'That could not be saved. Please try again.',
        dismissAria: 'Dismiss',
    },
    // Batch 3: the sitter's invite-a-family card. The invitation
    // joins the same personal review as every arrival — the copy
    // says so plainly, because the sitter should never promise a
    // family instant access she cannot grant.
    inviteFamily: {
        cardTitle: "Invite a family you've cared for",
        intro: "Know a family who would love Opeari? Invite them here. They join the same personal review as everyone — your name travels with the invitation, and when they're approved, they'll be asked to endorse you.",
        inviteButton: 'Invite a family',
        firstName: 'Their first name',
        lastName: 'Last name',
        email: 'Email address',
        zip: 'ZIP code (optional)',
        send: 'Send the invitation',
        sending: 'Sending…',
        cancel: 'Cancel',
        success: "Thank you — they're in the review queue, invited by you. We'll email them when they're approved.",
        alreadyMember: "They're already a member of Opeari — no invitation needed.",
        alreadyWaitlisted: "They're already on the list — they'll be reviewed the same way.",
        invalid: 'Please check the name and email, and try again.',
        failed: 'That could not be sent. Please try again.',
    },
    // Batch 3: the one-time endorsement prompt on the family home,
    // shown only to a family who arrived through a sitter's
    // invitation and has not endorsed her yet.
    endorsePrompt: {
        title: 'Say thanks to {name}',
        body: "{name} invited you to Opeari because they've cared for your family. An endorsement from you helps other families trust them — it takes a minute.",
        endorseButton: 'Endorse {name}',
        notNow: 'Not now',
        failed: 'That could not be saved. Please try again.',
    },
    confirmBar: {
        confirmedByBoth: 'Confirmed by both',
        bothStillGood: 'You are both still good for this booking.',
        youConfirmed: 'You confirmed',
        waitingOn: 'Waiting on',
        stillGoodQuestion: 'Still good for this booking?',
        hasConfirmed: 'has confirmed.',
        confirming: 'Confirming…',
        imStillGood: "I'm still good",
        blockedNote: 'Confirming for the family is up to the parent who booked this care.',
    },
    // Per-session brief confirm (walkthrough build): the standing
    // care brief is the live family profile; before a session the
    // parent checks it once — naps, diapers and feeding change fast
    // in the first two years — and the sitter's page shows the
    // family's stamp. Distinct from confirmBar above: that one is
    // "I'm still good for this booking"; this one is "the DETAILS
    // are still right." The family's own brief text is never
    // translated; only these labels are.
    briefConfirm: {
        title: 'Your care details for this session',
        introPage: 'Naps, feeding and routines change fast. Take a quick look at the care details on this page — are they still right for this session?',
        introCard: 'Naps, feeding and routines change fast. Are the care details still right for this session?',
        stillAccurate: 'Still accurate',
        somethingChanged: 'Something changed',
        confirming: 'Confirming…',
        confirmedFamilyBefore: 'You confirmed these details on',
        confirmedByFamilyBefore: 'Confirmed by the family on',
        editHint: 'Changes save to your family profile, so the next session starts from the newest version.',
        blockedNote: 'Confirming the details is up to the parent who booked this care.',
    },
    // Reliability build: a member's OWN standing, shown only to
    // them in Settings. Factual and kind — the numbers, the line,
    // and what happens at the line. Never shown publicly, never
    // shown about anyone else.
    reliability: {
        title: 'Your reliability',
        privateNote: 'Only you and the Opeari team can see this.',
        inLast90: 'in the last 90 days',
        sitterLineBefore: 'You have',
        cancellationOne: 'cancellation',
        cancellationMany: 'cancellations',
        noShowOne: 'no-show',
        noShowMany: 'no-shows',
        andWord: 'and',
        sitterLineAfter: 'At 3, your account pauses while the Opeari team reviews it. A no-show is flagged for review right away.',
        sitterReview: 'Your account is flagged for review — the Opeari team has been alerted and will be in touch. Nothing about this is public.',
        sitterSuspended: 'Your account is paused for review — you reached 3 in the last 90 days. The Opeari team has been alerted and will be in touch.',
        familyLineBefore: 'Your family has',
        lateCancelOne: 'late cancellation',
        lateCancelMany: 'late cancellations',
        familyLineAfter: 'At 5, your account comes up for review with the Opeari team. For a late cancellation (within 24 hours of the start), we recommend sending your sitter 1 hour at her rate as a courtesy.',
        familyReview: 'Your account is flagged for review with the Opeari team — they have been alerted. Nothing about this is public.',
    },
};

const ES: typeof EN = {
    settings: {
        languageTitle: 'Idioma',
        preferredLanguage: 'Idioma preferido',
        languageNote: 'Las pantallas de cuidadora, tus páginas del día de cuidado y los correos de Opeari, en tu idioma. Pronto habrá más de Opeari en español; por ahora, algunas páginas siguen en inglés.',
        languageGuideLink: 'Lee cómo funciona Opeari en español',
        english: 'English',
        espanol: 'Español',
        saving: 'Guardando…',
        saved: 'Guardado',
        saveFailed: 'No se pudo guardar. Inténtalo de nuevo.',
    },
    login: {
        welcomeBack: 'Hola de nuevo',
        tagline: 'Coordina el cuidado con las niñeras y familias en las que ya confías.',
        bulletConfirm: 'Confirma el cuidado en unos toques',
        bulletFollow: 'Sigue el día con novedades y fotos',
        bulletSummary: 'Un resumen después de cada sesión de cuidado',
        signIn: 'Iniciar sesión',
        signInSub: 'Ingresa tus datos para entrar a tu cuenta',
        email: 'Correo electrónico',
        password: 'Contraseña',
        passwordPlaceholder: 'Ingresa tu contraseña',
        rememberMe: 'Recuérdame',
        forgot: '¿Olvidaste tu contraseña?',
        signingIn: 'Entrando...',
        invalidError: 'Correo o contraseña incorrectos',
        notConfirmedError: 'Revisa tu correo para confirmar tu cuenta',
        genericError: 'Algo salió mal. Inténtalo de nuevo.',
        joinWaitlist: 'Unirme a la lista de espera',
        noInvite: '¿No tienes un código de invitación?',
        joinTheWaitlist: 'Únete a la lista de espera',
        resetTitle: '¿Olvidaste tu contraseña?',
        resetBody: 'Te enviaremos una contraseña temporal a ese correo. Podrás cambiarla en Ajustes cuando entres.',
        resetSentTitle: 'Solicitud recibida',
        resetSentBody: 'Si hay una cuenta con ese correo, una contraseña temporal va en camino.',
        resetError: 'No pudimos recibir tu solicitud. Inténtalo de nuevo o escribe a support@opeari.com y te la restablecemos.',
        resetButton: 'Enviarme una contraseña temporal',
        resetSending: 'Enviando la solicitud...',
        backToSignIn: 'Volver a iniciar sesión',
    },
    pending: {
        title: 'Tu cuenta está en espera de aprobación',
        body1: 'Opeari es una comunidad pequeña y personal, y revisamos a cada miembro nuevo en persona antes de abrir las cuentas. La tuya está en la lista.',
        body2Before: 'No necesitas hacer nada más: te escribiremos a',
        body2After: 'en cuanto tu cuenta sea aprobada, con todo lo que necesitas para entrar.',
        signOut: 'Cerrar sesión',
    },
    caregiverHome: {
        greeting: 'Hola de nuevo',
        upcomingJobs: 'Próximos trabajos',
        requestsForYou: 'Solicitudes para ti',
        newRequests: 'Solicitudes nuevas',
        newRequest: 'Solicitud nueva',
        sentYouRequest: 'te envió una solicitud',
        careFor: 'Cuidado de',
        seeFullJob: 'Ver el trabajo completo',
        accept: 'Aceptar',
        decline: 'Rechazar',
        confirmedCareSuffix: 'tu cuidado confirmado',
        yourCareSuffix: 'tu cuidado',
        viewCareDetails: 'Ver los detalles del cuidado',
        addToCalendar: 'Agregar al calendario',
        confirmed: 'Confirmado',
        emptyJobs: 'Cuando una familia confirme un cuidado contigo, aparecerá aquí: la información, las novedades y el resumen.',
    },
    jobDetail: {
        backHome: 'Volver al inicio',
        loading: 'Cargando el trabajo…',
        notFound: 'No se encontró este trabajo.',
        family: 'Familia',
        aFamily: 'Una familia',
        children: 'Niños',
        date: 'Fecha',
        time: 'Hora',
        neighborhood: 'Vecindario',
        distance: 'Distancia',
        rate: 'Tarifa',
        total: 'Total',
        totalPerSession: 'Total por sesión',
        rateOf: 'Tarifa de',
        notesFromFamily: 'Notas de la familia',
        mothersHelper: 'Ayudante de mamá',
        newRequest: 'Solicitud nueva',
        message: 'Enviar mensaje a',
        messageTheFamily: 'Enviar mensaje a la familia',
        unlockPreview: 'La familia ve tu interés y elige a quién enviarle la solicitud completa. La dirección y los detalles de la casa se desbloquean en la página del cuidado cuando aceptes.',
        unlockAccepted: 'La dirección y los detalles de la casa están en la página del cuidado.',
        unlockOnAccept: 'La dirección y los detalles de la casa se comparten en la página del cuidado cuando aceptes.',
        filledNote: 'Esta solicitud ya se cubrió: el cuidado se reservó y se completó.',
        yourRequest: 'Esta es tu solicitud.',
        manageInCareNeeds: 'Gestionarla en Solicitudes de cuidado',
        declinedNote: 'Rechazaste esta solicitud. Si cambias de opinión, la familia puede enviarla de nuevo.',
        confirmed: 'Confirmado',
        viewCareDetails: 'Ver los detalles del cuidado',
        proposedWaitingBefore: 'Propusiste',
        proposedWaitingAfter: '. Estás esperando la confirmación de la familia. Cuando la confirmen, podrás aceptar aquí a esa tarifa.',
        proposalDeclined: 'La familia no confirmó esa tarifa. Puedes proponer otra o rechazar la solicitud.',
        openRateIntro: 'Esta familia dejó la tarifa abierta. Propón la tuya: ellos la confirman antes de que se reserve algo.',
        proposedRateLabel: 'Tu tarifa propuesta por hora',
        proposeRate: 'Proponer tarifa',
        acceptAt: 'Aceptar a',
        accept: 'Aceptar',
        decline: 'Rechazar',
        interestSent: 'Interés enviado',
        imInterested: 'Me interesa',
    },
    careBrief: {
        allergies: 'Alergias',
        allergySuffix: 'Alergia:',
        noKnownAllergies: 'Sin alergias conocidas',
        nap: 'Siesta',
        leavingHouse: 'Salir de casa',
        favoriteFoods: 'Comidas favoritas',
        routines: 'Rutinas',
        bedtime: 'Hora de dormir',
        weight: 'Peso',
        goodToKnow: 'Bueno saber',
        about: 'Más información',
        childFallback: 'Niño',
        severityMild: 'Leve',
        severityModerate: 'Moderada',
        severitySevere: 'Grave',
        avoidLabel: 'Evitar',
        safeLabel: 'Seguro',
        pediatrician: 'Pediatra',
        medication: 'Medicamento',
        feeding: 'Alimentación',
        feedingBreastMilk: 'Leche materna',
        feedingFormula: 'Fórmula',
        feedingWholeMilk: 'Leche entera',
        feedingOther: 'Otra',
    },
    fare: {
        titlePrefix: 'Plan de alergias de la familia de',
        titleSuffix: '',
        watchFor: 'Qué observar',
        doThis: 'Qué hacer',
        epipenLabel: 'EpiPen',
        medicationLabel: 'Medicamento',
        emergencyLine: 'En una emergencia, llama al 911.',
        noPlanFamily: 'Agrega tu plan de alergias para que tu cuidadora sepa exactamente qué hacer.',
        noPlanSitter: 'La familia aún no ha agregado su plan de alergias — pídeselo antes de que empiece el cuidado.',
        addPlan: 'Agregar el plan en Ajustes',
    },
    allergens: {
        'Peanuts': 'Cacahuates',
        'Tree Nuts': 'Frutos secos de árbol',
        'Dairy': 'Lácteos',
        'Eggs': 'Huevos',
        'Wheat/Gluten': 'Trigo/gluten',
        'Soy': 'Soya',
        'Fish': 'Pescado',
        'Shellfish': 'Mariscos',
        'Sesame': 'Ajonjolí',
        'Strawberries': 'Fresas',
        'Latex': 'Látex',
        'Bee Stings': 'Picaduras de abeja',
        'Medications': 'Medicamentos',
    } as Record<string, string>,
    carePage: {
        pageTitle: 'Detalles del cuidado',
        backHome: 'Volver al inicio',
        forPrefix: 'Para',
        agreedRate: 'Tarifa acordada',
        rateOf: 'Tarifa de',
        arrivedAt: 'Llegó a las',
        confirmArrival: 'Confirmar llegada',
        arrivalOpensBefore: 'La confirmación de llegada se abre a las',
        arrivalOpensAfter: '— 10 minutos antes del inicio.',
        endCare: 'Terminar el cuidado',
        addToCalendar: 'Agregar al calendario',
        cancelledTitle: 'Este cuidado se canceló',
        cancelledBy: 'Cancelado por',
        yourNote: 'Tu nota',
        theirNote: 'Su nota',
        noShowNoted: 'Inasistencia registrada',
        noShowTail: 'Queda en el registro de esta reserva.',
        callParent: 'Llamar a la familia',
        callSitter: 'Llamar a la cuidadora',
        messageParent: 'Enviar mensaje a la familia',
        messageSitter: 'Enviar mensaje a la cuidadora',
        callEmergencyBefore: 'Llamar a',
        callEmergencyAfter: '(contacto de emergencia)',
        sharing: 'Compartiendo...',
        numberSharedStop: 'Tu número está compartido por hoy. Toca para dejar de compartirlo',
        shareMyNumber: 'Compartir mi número por hoy',
        addPhoneNote: 'Agrega tu número de teléfono en Ajustes para compartirlo el día del cuidado.',
        emergency911: 'En una emergencia, llama primero al 911 y después a los padres.',
        numberVisibleBefore: 'Tu número es visible para',
        numberVisibleAfter: 'hasta el final de hoy.',
        sharedNumberBefore: 'compartió su número con',
        sharedNumberAfter: 'por hoy.',
        youAreEmergencyContact: 'Eres un contacto de emergencia para este cuidado — tu cuidadora puede comunicarse contigo desde esta página.',
        theFamily: 'la familia',
        yourSitter: 'tu cuidadora',
        careUpdates: 'Actualizaciones del cuidado',
        noUpdatesCancelled: 'No se publicaron novedades de este cuidado.',
        noUpdatesCaregiver: 'Todavía no hay novedades. Publica la primera arriba.',
        noUpdatesFamilyBefore: 'Todavía no hay novedades:',
        noUpdatesFamilyAfter: 'publicará aquí durante el día.',
        yourSitterFallback: 'tu cuidadora',
        edited: 'Editado',
        loggedLater: 'registrado después',
        edit: 'Editar',
        save: 'Guardar',
        saving: 'Guardando…',
        cancel: 'Cancelar',
        timeLabel: 'Hora',
        needsAttentionNow: 'Necesita atención ahora',
        urgentOn: 'Urgente: esto envía un correo a los padres en cuanto lo publiques.',
        urgentOff: 'Para una enfermedad, una lesión o un problema en la casa: envía un correo a los padres de inmediato.',
        oneTapNote: 'Un toque, o agrega una nota abajo.',
        writeUpdateAria: 'Escribe una novedad para la familia',
        urgentPlaceholder: '¿Qué necesita atención? Los padres reciben un correo en cuanto lo publiques…',
        photoCaptionPlaceholder: 'Agrega un texto para la foto (opcional)…',
        writePlaceholder: 'Escribe una novedad para la familia…',
        timeAria: 'Hora en que pasó (déjala en blanco si es ahora)',
        leaveBlankNote: 'Déjala en blanco si es ahora. Pon la hora si estás registrando algo de antes.',
        choosePhoto: 'Elegir una foto',
        chooseDifferentPhoto: 'Elegir otra foto',
        photoSharedSuffix: 'se compartirá con la familia cuando lo publiques.',
        photosPrivate: 'Las fotos son privadas de esta sesión de cuidado: solo tú y la familia pueden verlas.',
        sendUrgent: 'Enviar aviso urgente',
        postUpdate: 'Publicar novedad',
        arrivalNudge: 'Ya publicaste novedades, pero la llegada aún no está confirmada. Toca abajo para que la familia sepa que ya llegaste.',
        gentleBanner: '¿Todo bien? Una novedad rápida tranquiliza a la familia.',
        careDetails: 'Detalles del cuidado',
        goodToKnow: 'Bueno saber',
        playIdeas: 'Ideas para jugar',
        emergency: 'Emergencia',
        endCareTitle: 'Terminar el cuidado',
        howDidItGo: '¿Cómo fue todo?',
        summaryLabel: 'El resumen, escrito a partir de las novedades de hoy. Edita lo que quieras antes de compartirlo.',
        summaryPlaceholder: 'A medida que publiques novedades (comidas, siestas, actividades), el resumen se irá escribiendo aquí.',
        anythingElse: 'Algo más (opcional)',
        extraPlaceholder: 'Una nota para la familia que no esté en las novedades…',
        emptyFeedNote: 'Hoy no se registró ninguna novedad. Agrega una nota rápida sobre el día arriba, o termina el cuidado sin ella.',
        endCareAnyway: 'Terminar de todos modos',
        shareSummaryEnd: 'Compartir el resumen y terminar',
        kindMeal: 'Comida',
        kindNap: 'Siesta',
        kindActivity: 'Actividad',
        kindDiaper: 'Pañal',
        kindPhoto: 'Foto',
        kindNote: 'Nota',
        kindArrival: 'Llegada',
        kindSummary: 'Resumen',
        diaperWet: 'Mojado',
        diaperDry: 'Seco',
        diaperBm: 'Popó',
        moodGreat: 'Excelente',
        moodGood: 'Bien',
        moodTired: 'Con cansancio',
        moodTough: 'Un poco difícil',
        summaryArrived: 'Llegó a las',
        summaryNeededAttention: 'Necesitó atención',
        summaryMeals: 'Comidas',
        summaryNap: 'Siesta',
        summaryWhatWeDid: 'Lo que hicimos',
        summaryDiaper: 'Pañal',
        summaryNotes: 'Notas',
        summaryPhotos: 'fotos compartidas',
        summaryPhotoOne: 'foto compartida',
        arrivedBody: 'Llegué.',
        packetArrival: 'Llegada y entrada',
        packetWifi: 'WiFi y códigos',
        packetHouse: 'En la casa',
        packetOutings: 'Lugares a los que la familia está feliz de que vayan',
        stairsLine: 'Escaleras dentro de la casa',
        steepLine: 'Colina o entrada empinada',
        balconyLine: 'Balcón o terraza',
        poolLine: 'Piscina o jacuzzi en casa',
        codesHidden: 'Oculto ahora que el cuidado terminó.',
        show: 'Mostrar',
        childrenPrefix: 'Niños',
        childDetailsFallback: 'Los detalles de los niños están en el perfil de la familia.',
        shareFailed: 'No se pudo compartir. Inténtalo de nuevo.',
        familyWord: 'Familia',
        sitterWord: 'Cuidadora',
        youWord: 'ti',
        yourSitterWord: 'Tu cuidadora',
        theFamilyWord: 'La familia',
        someoneWord: 'Alguien de este cuidado',
        call911: 'Llamar al 911',
        endCareMoodLabel: '¿Cómo fue el día?',
        yourReflection: 'Tu reflexión',
        theirReflectionBefore: 'Reflexión de',
        theirReflectionAfter: '',
        reflectionPlaceholder: 'Algo que anotar para la próxima vez: qué funcionó, qué hay que saber…',
        againQuestionSitter: '¿Cuidarías otra vez a esta familia?',
        againQuestionFamilyBefore: '¿Volverías a reservar a',
        againQuestionFamilyAfter: '?',
        againYes: 'Sí',
        againIfNeeded: 'Si hace falta',
        againNo: 'No',
        saveReflection: 'Guardar reflexión',
        reflectionPrivateBefore: 'Privado entre tú y',
        reflectionPrivateAfter: '— aparece en tu Historial. Verás el suyo cuando ambas partes lo hayan compartido, o después de 24 horas.',
        otherSharedSuffix: 'ya compartió su reflexión — aparecerá aquí cuando compartas la tuya, o después de 24 horas.',
        tagsPrompt: '¿Qué salió bien?',
        tagOnTime: 'Puntual',
        tagGreatUpdates: 'Me mantuvo al tanto',
        tagFollowedPlan: 'Siguió el plan de cuidado',
        tagWarmWithKids: 'Excelente con los niños',
        tagCalmUnderPressure: 'Calma bajo presión',
        tagLeftTidy: 'Dejó todo ordenado',
        tagClearInstructions: 'Instrucciones claras',
        tagHomeAsDescribed: 'La casa tal como se describió',
        tagHomeOnTime: 'Volvió a tiempo',
        tagPaidPromptly: 'Pagó a tiempo',
        tagEasyToReach: 'Fácil de contactar',
        bookAgainBefore: 'Volver a reservar a',
        bookAgainAfter: '',
        bookAgainSub: 'Los mismos niños y detalles de cuidado que la última vez: solo eliges la nueva fecha y la nueva hora.',
        shareCareAccess: 'Compartir el acceso al cuidado',
        cancelThisCare: 'Cancelar este cuidado',
        noteNoShow: 'Registrar una ausencia',
        noting: 'Registrando…',
        contactOpeari: 'Contactar a Opeari',
        cancelTitle: '¿Cancelar este cuidado?',
        cancelToldAfter: 'recibe el aviso de inmediato. La reserva queda registrada como cancelada: no se borra nada.',
        cancelEmailBefore: 'El correo para',
        cancelEmailAfter: 'incluye tu número de teléfono, para que pueda comunicarse contigo sobre el cambio.',
        cancelNoteAriaBefore: 'Una nota para',
        cancelNoteAriaAfter: '(opcional)',
        cancelNotePlaceholderAfter: '(opcional)…',
        cancelConfirm: 'Sí, cancelar este cuidado',
        cancelling: 'Cancelando…',
        keepCare: 'Mantener este cuidado',
        noShowBodyBefore: 'Este cuidado estaba programado para empezar a las',
        noShowBodyMiddle: ', y la llegada nunca se confirmó. Si',
        noShowBodyMiddle2: 'no se presentó, puedes registrarlo aquí:',
        noShowBodyAfter: 'recibe el aviso y queda en el registro de esta reserva.',
        noShowPlannedTime: 'la hora prevista',
        tellOpeariTitleBefore: 'Cuéntale a Opeari — privado.',
        tellOpeariTitleAfter: 'nunca ve esto.',
        tellOpeariIntro: 'Lo que quieras que sepa el equipo de Opeari sobre este cuidado. Solo lo lee el equipo de Opeari.',
        reportFine: 'Todo salió bien',
        reportOff: 'Algo no se sintió bien',
        reportUnsafe: 'No me sentí segura',
        reportHousePayment: 'Un problema con la casa o el pago',
        reportOther: 'Otro',
        reportNotePlaceholder: 'Cuéntanos qué pasó (opcional)…',
        reportSupportToggle: 'Necesito apoyo de Opeari',
        reportSupportNote: 'Nos pondremos en contacto contigo directamente — la familia no recibirá ningún aviso.',
        reportSend: 'Enviar a Opeari',
        reportSending: 'Enviando…',
        reportSent: 'Gracias — el equipo de Opeari ya lo tiene. Leemos cada nota.',
        reportSentSupport: 'Gracias — el equipo de Opeari ya lo tiene y pronto se pondrá en contacto contigo.',
        reportAlreadySent: 'Ya le contaste al equipo de Opeari sobre este cuidado — gracias.',
        reportAlreadySupport: 'Pediste apoyo — el equipo de Opeari se pondrá en contacto contigo directamente.',
        reportFailed: 'No se pudo enviar. Inténtalo de nuevo.',
        contactTitle: 'Contactar a Opeari — privado',
        contactIntro: 'Para lo que prefieras contarnos a nosotros antes que a la familia sobre esta reserva. Solo lo lee el equipo de Opeari, y la familia nunca lo ve.',
    },
    searchOptIn: {
        checklistLabel: 'Aparecer en las búsquedas — deja que las familias cercanas te encuentren',
        explainer: 'Las familias ven tu nombre y la inicial de tu apellido, tu vecindario y tu tarifa — nunca tu dirección ni tus datos de contacto. Puedes desactivarlo cuando quieras en Ajustes.',
        yesShowMe: 'Sí, quiero aparecer',
        notNow: 'Ahora no',
        cardTitle: 'Ya estás aprobada — ¿quieres que las familias cercanas te encuentren?',
        shownNote: 'Estás apareciendo en las búsquedas. Puedes desactivarlo cuando quieras en Ajustes.',
        failedNote: 'No se pudo guardar. Inténtalo de nuevo.',
        dismissAria: 'Descartar',
    },
    inviteFamily: {
        cardTitle: 'Invita a una familia a la que hayas cuidado',
        intro: '¿Conoces una familia a la que le encantaría Opeari? Invítala aquí. Pasa por la misma revisión personal que todas las personas — tu nombre viaja con la invitación, y cuando la aprueben, le pediremos que te respalde.',
        inviteButton: 'Invitar a una familia',
        firstName: 'Su nombre',
        lastName: 'Apellido',
        email: 'Correo electrónico',
        zip: 'Código postal (opcional)',
        send: 'Enviar la invitación',
        sending: 'Enviando…',
        cancel: 'Cancelar',
        success: 'Gracias — ya está en la lista de revisión, con tu invitación. Le escribiremos cuando esté aprobada.',
        alreadyMember: 'Ya es miembro de Opeari — no necesita invitación.',
        alreadyWaitlisted: 'Ya está en la lista — pasará por la misma revisión.',
        invalid: 'Revisa el nombre y el correo, e inténtalo de nuevo.',
        failed: 'No se pudo enviar. Inténtalo de nuevo.',
    },
    endorsePrompt: {
        title: 'Dale las gracias a {name}',
        body: '{name} te invitó a Opeari porque ha cuidado a tu familia. Un respaldo tuyo ayuda a que otras familias confíen en ella — toma un minuto.',
        endorseButton: 'Respaldar a {name}',
        notNow: 'Ahora no',
        failed: 'No se pudo guardar. Inténtalo de nuevo.',
    },
    confirmBar: {
        confirmedByBoth: 'Confirmado por ambas partes',
        bothStillGood: 'Ambas partes siguen disponibles para esta reserva.',
        youConfirmed: 'Ya confirmaste',
        waitingOn: 'En espera de',
        stillGoodQuestion: '¿Sigues disponible para esta reserva?',
        hasConfirmed: 'ya confirmó.',
        confirming: 'Confirmando…',
        imStillGood: 'Sí, sigo disponible',
        blockedNote: 'Confirmar por la familia le corresponde a quien reservó este cuidado.',
    },
    briefConfirm: {
        title: 'Los detalles de cuidado para esta sesión',
        introPage: 'Las siestas, la alimentación y las rutinas cambian rápido. Échale un vistazo a los detalles de cuidado en esta página: ¿siguen siendo correctos para esta sesión?',
        introCard: 'Las siestas, la alimentación y las rutinas cambian rápido. ¿Los detalles de cuidado siguen siendo correctos para esta sesión?',
        stillAccurate: 'Sigue igual',
        somethingChanged: 'Algo cambió',
        confirming: 'Confirmando…',
        confirmedFamilyBefore: 'Confirmaste estos detalles el',
        confirmedByFamilyBefore: 'Confirmado por la familia el',
        editHint: 'Los cambios se guardan en el perfil de tu familia, así que la próxima sesión empezará con la versión más reciente.',
        blockedNote: 'Confirmar los detalles le corresponde a quien reservó este cuidado.',
    },
    reliability: {
        title: 'Tu confiabilidad',
        privateNote: 'Solo tú y el equipo de Opeari pueden ver esto.',
        inLast90: 'en los últimos 90 días',
        sitterLineBefore: 'Tienes',
        cancellationOne: 'cancelación',
        cancellationMany: 'cancelaciones',
        noShowOne: 'ausencia',
        noShowMany: 'ausencias',
        andWord: 'y',
        sitterLineAfter: 'A las 3, tu cuenta se pausa mientras el equipo de Opeari la revisa. Una ausencia sin aviso se marca para revisión de inmediato.',
        sitterReview: 'Tu cuenta está marcada para revisión — el equipo de Opeari ya fue avisado y se pondrá en contacto. Nada de esto es público.',
        sitterSuspended: 'Tu cuenta está pausada para revisión — llegaste a 3 en los últimos 90 días. El equipo de Opeari ya fue avisado y se pondrá en contacto.',
        familyLineBefore: 'Tu familia tiene',
        lateCancelOne: 'cancelación tardía',
        lateCancelMany: 'cancelaciones tardías',
        familyLineAfter: 'A las 5, tu cuenta pasa a revisión con el equipo de Opeari. Para una cancelación tardía (dentro de las 24 horas previas), recomendamos enviarle a tu cuidadora 1 hora a su tarifa como cortesía.',
        familyReview: 'Tu cuenta está marcada para una revisión con el equipo de Opeari — ya fue avisado. Nada de esto es público.',
    },
};

export const STRINGS: Record<Lang, typeof EN> = { en: EN, es: ES };

export function strings(lang: Lang): typeof EN {
    return STRINGS[lang] || EN;
}
