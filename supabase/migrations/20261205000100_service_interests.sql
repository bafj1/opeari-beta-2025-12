-- ============================================================================
-- Service interests (2026-12-05, Breada's approval): hand-raising for
-- services Opeari does not offer yet.
-- ============================================================================
-- Two optional checkbox sets, one question, two audiences:
--
--   * WAITLIST form — "What else would you use Opeari for?"
--     (families and caregivers alike, before they have accounts).
--   * CAREGIVER PROFILE editor — "I also offer" (Settings →
--     Caregiver Details).
--
-- Both store into a service_interests text[] on the row, mirroring
-- the travel gauge's shape (fix pass §5: optional, stored on the
-- row, read by the operator). Canonical values, validated at the
-- app layer exactly like help_with / certifications:
--
--   'pet_care'
--
-- Pet care only to start (Breada's call, 2026-12-05 — house
-- sitting, senior companionship, and tutoring were cut from the
-- first version). The text[] shape leaves room to add services
-- later with no schema change.
--
-- INTEREST ONLY. A checked box counts a hand — it creates no
-- bookable offering, no public badge, and no Explore visibility.
-- The pet pilot is parked; these columns exist so the operator can
-- see demand and supply per service before anything is built.
-- Nothing reads these columns for discovery, matching, or display
-- to other members.
--
-- Out-of-band config: NONE.
-- ============================================================================

alter table public.waitlist
    add column if not exists service_interests text[] not null default '{}';

comment on column public.waitlist.service_interests is
    'Service interests (2026-12-05): the optional "What else would you use Opeari for?" checkboxes on the waitlist form. Canonical values: pet_care. INTEREST ONLY — counts hands for the operator; never an offering, never shown to other members.';

alter table public.caregiver_profiles
    add column if not exists service_interests text[] not null default '{}';

comment on column public.caregiver_profiles.service_interests is
    'Service interests (2026-12-05): the optional "I also offer" checkboxes in Settings → Caregiver Details. Canonical values: pet_care. INTEREST ONLY — creates no bookable offering, no public badge, no Explore visibility; read by the operator as a supply signal.';
