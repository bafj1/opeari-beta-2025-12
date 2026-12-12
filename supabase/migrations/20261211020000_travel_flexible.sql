-- Flexible travel is an answer, not an absence (2026-12-11).
-- max_travel_miles NULL + travel_flexible=false = not set yet;
-- NULL + true = "Flexible / no preference". Additive; apply before
-- the app/console deploy naming it. Staging rehearsed only.
ALTER TABLE public.caregiver_profiles
  ADD COLUMN IF NOT EXISTS travel_flexible boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.caregiver_profiles.travel_flexible IS 'Explicit flexible/no-preference travel answer; distinct from unset.';
