-- Approved-mock onboarding (2026-12-11). Additive only, apply after
-- 20261210050000/060000 and BEFORE the app deploy naming these.
-- ZIP is matching truth; city derived/correctable display; neighborhood
-- free text display-only (members.neighborhood keeps carrying only the
-- chosen display label for existing readers). Care detail/explore slugs
-- are app-validated text[] like care_types/service_interests (no DB
-- check exists on those); legacy slugs are still written alongside.
ALTER TABLE public.members
    ADD COLUMN IF NOT EXISTS city text,
    ADD COLUMN IF NOT EXISTS neighborhood_name text,
    ADD COLUMN IF NOT EXISTS location_display text NOT NULL DEFAULT 'city'
        CHECK (location_display IN ('city','neighborhood')),
    ADD COLUMN IF NOT EXISTS onboarding_care_interests text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS explore_interests text[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.members.neighborhood_name IS 'Optional free-text neighborhood, display only, never a matching input.';
COMMENT ON COLUMN public.members.onboarding_care_interests IS 'Detail slugs: occasional_babysitting, backup_childcare, part_time_nanny, full_time_nanny, live_in_nanny, birth_doula, postpartum_doula, overnight_newborn. Legacy care_types/service_interests written alongside.';
COMMENT ON COLUMN public.members.explore_interests IS 'Not bookable: nanny_share, travel_vacation, pet_care. Operator-visible interest only.';
