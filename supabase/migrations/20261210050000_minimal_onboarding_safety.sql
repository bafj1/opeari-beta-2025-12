-- Minimal onboarding + session safety minimum (2026-12-10).
-- Additive only. No backfill: an absent stamp is the truth
-- (unanswered allergies, onboarding neither done nor skipped).
-- Apply BEFORE the app deploy that names these columns.

ALTER TABLE public.members
    ADD COLUMN IF NOT EXISTS onboarding_skipped_at timestamptz,
    ADD COLUMN IF NOT EXISTS nanny_share_interest boolean NOT NULL DEFAULT false;

ALTER TABLE public.kids
    ADD COLUMN IF NOT EXISTS allergies_answered_at timestamptz;

COMMENT ON COLUMN public.members.onboarding_skipped_at IS
    'Set when a member taps "Set up later". Separate from onboarding_complete so discovery/matching eligibility stays tied to real completion, never to skipping.';
COMMENT ON COLUMN public.members.nanny_share_interest IS
    'Optional onboarding answer: open to a nanny share someday. Operator-visible in the match console; no share is promised or built.';
COMMENT ON COLUMN public.kids.allergies_answered_at IS
    'When a parent explicitly answered the allergy question (none known, or a list). NULL with no allergies/notes = unanswered, which must never render as "no known allergies".';
