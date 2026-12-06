-- ============================================================================
-- Refer a caretaker (2026-12-05, Breada's approval): the public referral
-- form stops assuming every referred caretaker is a nanny.
-- ============================================================================
-- One additive column:
--
--   pending_referrals.caretaker_services text[] not null default '{}'
--
-- The referral form's new question — "What kind of care do they
-- provide?" — stores the referrer's multi-select here. Canonical
-- values, validated at the app layer exactly like children_ages /
-- strength_tags on the same table:
--
--   'childcare'         Babysitting / nanny (the original case)
--   'postpartum_doula'  Postpartum doula
--   'night_nurse'       Night nurse
--   'pet_care'          Pet care (mirrors the service_interests value
--                       from migration 20261205000100)
--
-- An empty array is a pre-change referral (or a referrer who skipped
-- the question) and reads as childcare, the historical default —
-- every consumer treats '{}' as "not specified", never as "none".
--
-- On approval, approve-waitlist-user carries the selection into the
-- caregiver's profile using the fields that already exist
-- (caregiver_profiles.service_type from 20261205020000, and
-- service_interests from 20261205000100): a single non-childcare
-- type becomes the profile's service_type; any further types land
-- in service_interests. No new profile fields.
--
-- Additive only. No grants change: pending_referrals stays
-- service-role-only, exactly as the Batch 4 guards left it.
--
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-05.
-- ============================================================================

alter table public.pending_referrals
    add column if not exists caretaker_services text[] not null default '{}';

comment on column public.pending_referrals.caretaker_services is
    'Refer a caretaker (2026-12-05): the kinds of care the referred caretaker provides, picked on the referral form. Canonical values: childcare, postpartum_doula, night_nurse, pet_care. Empty = not specified (reads as childcare). Carried into caregiver_profiles.service_type / service_interests on approval.';
