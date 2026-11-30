-- Socials opt-in (facelift fix bundle, 2026-11-30): social links are
-- hidden by default and shared with connections only when the member
-- turns sharing on (Breada's 2026-11-30 refinement of the 2026-11-29
-- socials privacy rule).
--
-- PILOT ONLY — this file ships on the v1-rebuild branch as part of
-- the fix bundle and is NOT applied to the live database. It must
-- land together with the app code in the same bundle (Settings
-- toggle + 'privacy_show_socials' in the Settings save whitelist):
-- shipping the code without this migration would make Settings saves
-- fail on a missing column; shipping this without the code changes
-- nothing visible.
--
-- Timestamp: 20261130000200 — the 20261130000100 slot is held by
-- Build #53's migration on its open PR branch, so this file takes
-- the next slot and the two can never collide when both reach main.
--
-- What it does:
--   1. Adds members.privacy_show_socials (boolean, NOT NULL, DEFAULT
--      false — hidden by default), copying the privacy_show_* pattern.
--   2. Recreates members_connected from the Build #27 definition
--      with the three social handle columns nulled at the data layer
--      unless the member opted in:
--        instagram_handle, linkedin_url, facebook_url are returned
--        only when privacy_show_socials is on, or when the row is the
--        viewer's own (the owner always sees their own handles).
--      A plain view has no per-row column RLS, so the view is the
--      enforcement point. members_preview never carried social
--      columns at all — non-connections never receive handles,
--      regardless of this flag, and that stays true.
--   3. Carries privacy_show_socials in the view alongside the sibling
--      privacy flags so clients can read the member's current value.

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS privacy_show_socials boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.members.privacy_show_socials IS
  'Opt-in: share social handles (Instagram/LinkedIn/Facebook) with accepted connections. Default false (hidden). Enforced in members_connected; members_preview never carries handles.';

-- ── members_connected recreated (Build #27 definition + socials gate) ──
-- No view depends on members_connected (verified in Build #27: only
-- posts_with_author depends on a members view, off members_preview),
-- so a drop + recreate is safe. Grants and security_invoker=off are
-- re-asserted to match the Build #27 state being replaced.

drop view if exists public.members_connected;

create view public.members_connected
with (security_invoker = off) as
select
  id,
  first_name,
  last_name,
  zip_code,
  role,
  num_kids,
  kids_ages,
  care_types,
  schedule_preferences,
  bio,
  profile_complete,
  waitlist_entry_id,
  created_at,
  updated_at,
  also_open_to,
  situation,
  timeline,
  neighborhood,
  schedule_flexible,
  caregiver_work_types,
  ready_to_start,
  user_intent,
  vetting_required,
  vetting_status,
  vetting_types,
  vetting_fee_acknowledged,
  metadata,
  other_needs,
  schedule,
  onboarding_complete,
  availability_days,
  availability_blocks,
  special_availability,
  children_age_groups,
  budget_tiers,
  transportation_required,
  language_requirement,
  require_identity_verified,
  require_background_verified,
  languages,
  availability_detail,
  roles,
  avatar_url,
  comfortable_with_pets,
  smoke_free_required,
  willing_to_travel,
  available_overnight,
  privacy_show_full_name,
  privacy_show_location,
  privacy_show_phone,
  privacy_appear_in_search,
  privacy_show_socials,
  phone_verified,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.instagram_handle end as instagram_handle,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.linkedin_url end as linkedin_url,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.facebook_url end as facebook_url,
  care_need_options,
  care_offer_options,
  care_specific_needs,
  current_care_setup,
  hosting_interest,
  target_budget_range,
  target_budget,
  budget_tier,
  support_offered,
  support_needed,
  support_notes,
  weekly_schedule,
  available_to_help_schedule,
  notification_prefs,
  matching_prefs,
  village_prefs,
  schedule_notes,
  timezone,
  is_test
from public.members m
where (
  id = auth.uid()
  or exists (
    select 1
    from public.connections c
    where c.status = 'accepted'
      and ((c.requester_id = auth.uid() and c.recipient_id = m.id)
        or (c.requester_id = m.id and c.recipient_id = auth.uid()))
  )
);

grant select on public.members_connected to anon, authenticated, service_role;
