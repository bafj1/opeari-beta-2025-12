-- Profile notation pilot (2026-11-30): the child basis of a
-- caregiver's hourly rate.
--
-- PILOT ONLY — this file ships on the v1-rebuild branch for
-- completeness and is NOT applied to the live database. Apply it
-- only when the profile notation pilot is approved for production.
--
-- Adds caregiver_profiles.rate_basis_children: the number of
-- children the caregiver's hourly_rate covers, as she states it
-- (1 = "$25/hr · for 1 child"). Nullable and deliberately without
-- a default: an unstated basis renders NO annotation on the
-- profile — the rate is never annotated with an assumed basis.
--
-- The profile read (MemberProfile) fetches this column in its own
-- best-effort query, so a database without the column yet simply
-- renders the bare rate; nothing else on the profile depends on it.
--
-- Follow-through when this ships for real:
--   1. Apply this ALTER.
--   2. Add the basis picker to the sitter's rate editor
--      (Settings → Caregiver Details, next to Hourly Rate) and add
--      'rate_basis_children' to that section's save payload — it is
--      deliberately absent until the column exists, so the editor
--      cannot imply a save that would fail in the meantime.
--   3. The shared Settings save (Settings.tsx caregiver update)
--      should carry it too, from the same form state.

ALTER TABLE public.caregiver_profiles
  ADD COLUMN IF NOT EXISTS rate_basis_children smallint;

ALTER TABLE public.caregiver_profiles
  DROP CONSTRAINT IF EXISTS caregiver_profiles_rate_basis_children_check;

ALTER TABLE public.caregiver_profiles
  ADD CONSTRAINT caregiver_profiles_rate_basis_children_check
  CHECK (rate_basis_children IS NULL OR rate_basis_children BETWEEN 1 AND 12);

COMMENT ON COLUMN public.caregiver_profiles.rate_basis_children IS
  'Number of children the caregiver''s hourly rate covers, as stated by the caregiver. NULL = basis not stated; the profile shows the bare rate with no annotation.';
