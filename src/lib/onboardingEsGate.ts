// English gate for the PR #148 onboarding/safety surfaces
// (Breada, 2026-12-11: "English-gate new onboarding for now").
//
// #148 adds 233 Spanish strings (62 safety/consent/money, including
// the dual-role note and the revised city hint) that have NOT had a
// human / native-speaker review. Standing rule: safety, consent and
// money strings are human-reviewed always, and no feature ships
// while its safety strings lag. So until that review lands, every
// #148-new surface renders English regardless of the member's
// stored preferred_language or device language hint:
//
//   - the onboarding wizard + its layout step text (OnboardingTypes)
//   - SafetyMinimumPrompt / SafetySendGate (allergy answers, phone)
//   - the new CareNeedForm / PlanSit safety strings
//   - Settings PreferencesPanel (new panel, dual note included)
//   - the Dashboard finish-setting-up card
//   - CareBrief ALLERGY_UNANSWERED (caregiver-facing)
//   - PASSWORD_SET_SIGN_IN (forced-password + Settings account)
//
// Existing live Spanish is NOT touched: surfaces that already
// rendered Spanish before #148 keep calling useLang()/strings()
// directly, and a Spanish-preference member still sees Spanish
// there. Only the strings above pass through onboardingLang().
//
// The #148-new Spanish strings above stay in the code, unreachable
// through this gate, so the review packet and the code cannot
// drift apart. NOT all Spanish is unreachable: pre-existing
// i18n/footer Spanish still renders, and the #147 welcome email's
// Spanish (23 strings, 7 safety/consent/money, temporary password
// included) was already live and ungated before #148 — this gate
// neither covers nor claims it away; it belongs in the same human
// review pass.
//
// TO FLIP after human review: land the reviewer's corrections in
// onboardingModel.ts (ONB/ONB2/CARE_CARDS/CARE_CARDS_CG/
// SERVICE_LABELS/ALLERGY_UNANSWERED/EXPECTING_TIMING_ES),
// OnboardingTypes.ts (textEs), changePassword.ts
// (PASSWORD_SET_SIGN_IN), and the inline ternaries in
// OnboardingWizard (x3), PreferencesPanel (x2) and Dashboard's
// resume card (x2) — scripts/test-onboarding-es-gate.mjs locates
// every one — then set ONBOARDING_ES_REVIEWED = true here and
// update that test, which hard-asserts the gate closed. No call
// site changes are needed. One pre-existing inconsistency the flip
// does NOT fix: UpdatePassword reads PASSWORD_SET_SIGN_IN.en
// directly and stays English until changed on purpose.
import type { Lang } from './sitHelpers';

export const ONBOARDING_ES_REVIEWED = false;

/** The language a #148-new surface may render in. English until
 *  the Spanish human review lands (see header). */
export function onboardingLang(lang: Lang): Lang {
    return ONBOARDING_ES_REVIEWED ? lang : 'en';
}
