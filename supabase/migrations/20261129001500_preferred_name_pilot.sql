-- Profile pilot (2026-11-29): the "goes by" preferred name.
--
-- PILOT ONLY — this file ships on the v1-rebuild branch for
-- completeness and is NOT applied to the live database. Apply it
-- (with the view refresh below) only when the profile pilot is
-- approved for production.
--
-- Adds members.preferred_name: the name a member goes by (Khamarie
-- goes by "Marie"). When set, it headlines her profile in place of
-- first_name; the full first/last name stays on the record and
-- remains visible to connections alongside it. Optional, free text,
-- set by the member in Settings → Profile ("Goes By").
--
-- Follow-through when this ships for real:
--   1. Apply this ALTER.
--   2. Recreate the members_connected / members_preview views to
--      carry preferred_name (both views name their columns; the
--      preview tier should carry it too — the goes-by name is
--      public-tier information, like first_name).
--   3. Add 'preferred_name' to the Settings save whitelist
--      (dbSafeFields in src/pages/Settings.tsx) — it is deliberately
--      absent until the column exists, so profile saves cannot fail
--      on a missing column in the meantime.

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS preferred_name text;

COMMENT ON COLUMN public.members.preferred_name IS
  'The name this member goes by (optional). Headlines their profile when set; first_name/last_name stay on the record.';
